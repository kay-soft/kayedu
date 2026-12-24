import type { Prisma, PrismaClient, SupportSession } from "@prisma/client";

// Relative imports only: `npm run check:admin` runs these readers and writers
// outside Next, against the real database.
import { SUPPORT_REASON_MAX, SUPPORT_SESSION_MINUTES } from "../support-mode.ts";
import { addDays, centreTimeZone, todayInTimezone } from "../scheduling.ts";
import { revenueTotals } from "./analytics.ts";
import { writeAuditRow } from "./audit-row.ts";
import { isPlatformAdminUser } from "./catalog-admin.ts";
import { moneyNumber } from "./money-sums.ts";
import { PERSONAL_ONLY } from "./center-kind.ts";
import { runInTransaction } from "./session-lifecycle.ts";
import { closeOpenSessions, databaseNow, isSupportSessionLive } from "./support-sessions.ts";
import { scopedWhere } from "./tenant-scope.ts";

/**
 * **KayEdu's read-only view of a teacher's workspaces** (AA10, T37,
 * D-AA10-10 … D-AA10-13; docs/02 §18 "Support").
 *
 * - **Reached only through a teacher.** The list is a teacher's own PERSONAL
 *   workspaces (`adminTeacherWorkspaces`, by the teacher's user id) — from
 *   Admin → Teachers and the user page. No centre list, count or KPI ever
 *   gains a workspace (CLAUDE.md rule 13: `BRANCH_ONLY` is untouched).
 * - **Opening one is a support session.** "Open" takes a required reason and
 *   writes a `SupportSession` for the workspace's `centerId` (60 minutes,
 *   closing any other open session of this admin, as support mode does), with
 *   `platform.workspace.view` audited on the same transaction as a
 *   PLATFORM_SUPPORT row (`support: { sessionId }`). That row is KayEdu's:
 *   `/admin/audit` reads it; no branch's trail and no teacher's page does (a
 *   workspace has no trail, and the branches' trails read USER rows only).
 *   The reason lives on the session, never in the row (D-20).
 * - **It grants nothing.** A workspace's support session is never a tenant
 *   relation: `liveSupportSession` (the tenant resolver's) reads accessible
 *   **branches** only, so the admin cannot reach the teacher's own pages, and
 *   no writer here exists. The view is these reads, each gated on a live view
 *   session by this admin for this workspace; money is summed, never written —
 *   and the support-mode money refusal (the `AuditLog_support_mode` trigger)
 *   would refuse any money row this admin wrote there anyway.
 * - **The teacher is not told.** No notice is written, and nothing a teacher
 *   reads shows a support session.
 * - **What it shows** (D-AA10-12): classes, sessions, students (names, codes,
 *   linked or not — no phone, no email), exams and homework (titles, types,
 *   states and windows — never a question, an option or an answer, rule 11),
 *   workbooks and codes, and money totals. Every read is `centerId`-scoped.
 */

type Db = PrismaClient | Prisma.TransactionClient;

export const WORKSPACE_VIEW_AUDIT_ACTION = "platform.workspace.view";

/** How many rows of each list the view shows — a support look, not an export. */
export const WORKSPACE_VIEW_LIMIT = 100;

/** The workspaces a teacher owns — any lifecycle but deleted (an archived one too). */
function teacherWorkspaceWhere(teacherUserId: string): Prisma.CenterWhereInput {
  return { ...PERSONAL_ONLY, deletedAt: null, organization: { ownerUserId: teacherUserId } };
}

export type AdminWorkspaceRow = {
  id: string;
  name: string;
  color: string | null;
  archivedAt: Date | null;
  createdAt: Date;
  activeClasses: number;
  students: number;
};

/** A teacher's own workspaces, for KayEdu — platform admin only (re-checked here). */
export async function adminTeacherWorkspaces(
  db: Db,
  input: { actorUserId: string; teacherUserId: string },
): Promise<{ ok: true; rows: AdminWorkspaceRow[] } | { ok: false; error: "forbidden" }> {
  if (!(await isPlatformAdminUser(db, input.actorUserId))) return { ok: false, error: "forbidden" };
  const rows = await db.center.findMany({
    where: teacherWorkspaceWhere(input.teacherUserId),
    select: {
      id: true,
      name: true,
      color: true,
      archivedAt: true,
      createdAt: true,
      _count: { select: { classGroups: { where: { active: true } }, studentProfiles: true } },
    },
    orderBy: [{ archivedAt: { sort: "asc", nulls: "first" } }, { name: "asc" }],
  });
  return {
    ok: true,
    rows: rows.map((row) => ({
      id: row.id,
      name: row.name,
      color: row.color,
      archivedAt: row.archivedAt,
      createdAt: row.createdAt,
      activeClasses: row._count.classGroups,
      students: row._count.studentProfiles,
    })),
  };
}

export type StartWorkspaceViewResult =
  | { ok: true; session: SupportSession }
  | { ok: false; error: "forbidden" | "notFound" | "reasonRequired" | "reasonTooLong" };

/**
 * "Open" a workspace (D-AA10-11): a 60-minute support session for it, any
 * open one of this admin's closed first (REPLACED), and
 * `platform.workspace.view` on the same transaction — a PLATFORM_SUPPORT row
 * naming the session, with the teacher's id and the end only.
 */
export async function startWorkspaceView(
  db: Db,
  input: { actorUserId: string; workspaceId: string; reason: string; now?: Date },
): Promise<StartWorkspaceViewResult> {
  if (!(await isPlatformAdminUser(db, input.actorUserId))) return { ok: false, error: "forbidden" };
  const reason = input.reason.trim();
  if (reason.length === 0) return { ok: false, error: "reasonRequired" };
  if (reason.length > SUPPORT_REASON_MAX) return { ok: false, error: "reasonTooLong" };
  const workspace = await db.center.findFirst({
    where: { id: input.workspaceId, ...PERSONAL_ONLY, deletedAt: null },
    select: { id: true, organization: { select: { ownerUserId: true } } },
  });
  if (!workspace || !workspace.organization.ownerUserId) return { ok: false, error: "notFound" };

  return runInTransaction(db, async (tx) => {
    // The database's instant, as support mode's own start (AA13, D-AA13-4).
    const now = input.now ?? (await databaseNow(tx));
    await closeOpenSessions(tx, input.actorUserId, "REPLACED", now);
    const session = await tx.supportSession.create({
      data: {
        adminUserId: input.actorUserId,
        centerId: workspace.id,
        reason,
        startedAt: now,
        endsAt: new Date(now.getTime() + SUPPORT_SESSION_MINUTES * 60_000),
      },
    });
    await writeAuditRow(tx, {
      centerId: workspace.id,
      actorUserId: input.actorUserId,
      support: { sessionId: session.id },
      action: WORKSPACE_VIEW_AUDIT_ACTION,
      entityType: "SupportSession",
      entityId: session.id,
      after: { teacherUserId: workspace.organization.ownerUserId, endsAt: session.endsAt.toISOString() },
    });
    return { ok: true as const, session };
  });
}

/** This admin's live view session for this workspace, or null (none, ended, run out, or another workspace). */
export async function liveWorkspaceView(db: Db, adminUserId: string, workspaceId: string, now: Date = new Date()) {
  const row = await db.supportSession.findFirst({
    where: { adminUserId, centerId: workspaceId, endedAt: null, center: { ...PERSONAL_ONLY, deletedAt: null } },
    orderBy: { startedAt: "desc" },
  });
  return row && isSupportSessionLive(row, now) ? row : null;
}

const LABEL = { select: { nameAr: true, nameEn: true } } as const;

/**
 * Everything the read-only view shows, for one workspace — only to a platform
 * admin holding a live view session for it (else `forbidden` / `noSession`).
 * Every read is scoped by the workspace's `centerId`. Nothing is written.
 */
export async function workspaceViewData(db: Db, input: { actorUserId: string; workspaceId: string; now?: Date }) {
  const now = input.now ?? new Date();
  if (!(await isPlatformAdminUser(db, input.actorUserId))) return { ok: false as const, error: "forbidden" as const };
  const session = await liveWorkspaceView(db, input.actorUserId, input.workspaceId, now);
  if (!session) return { ok: false as const, error: "noSession" as const };
  const centerId = session.centerId;
  const workspace = await db.center.findFirstOrThrow({
    where: { id: centerId, ...PERSONAL_ONLY },
    select: {
      id: true,
      name: true,
      color: true,
      archivedAt: true,
      createdAt: true,
      settings: { select: { timezone: true } },
      organization: { select: { owner: { select: { id: true, firstName: true, lastName: true, firstNameAr: true, lastNameAr: true } } } },
    },
  });
  const zone = centreTimeZone(workspace.settings);
  const today = todayInTimezone(zone, now);
  const where = <T extends object>(extra: T) => scopedWhere(centerId, extra);

  const [classes, sessions, students, assessments, workbooks, revenue, monthRevenue, sales] = await Promise.all([
    db.classGroup.findMany({
      where: where({}),
      select: {
        id: true,
        active: true,
        price: true,
        startDate: true,
        endDate: true,
        subject: LABEL,
        grade: LABEL,
        educationSystem: LABEL,
        _count: { select: { enrollments: { where: { status: "ACTIVE" as const } } } },
      },
      orderBy: [{ active: "desc" }, { startDate: "desc" }],
      take: WORKSPACE_VIEW_LIMIT,
    }),
    // The last 30 days and the next 30 — a support look at what is going on.
    db.session.findMany({
      where: where({ date: { gte: addDays(today, -30), lte: addDays(today, 30) }, rescheduledToId: null }),
      select: {
        id: true,
        date: true,
        startTime: true,
        endTime: true,
        status: true,
        closedAt: true,
        title: true,
        subject: LABEL,
        grade: LABEL,
        educationSystem: LABEL,
        classGroup: { select: { subject: LABEL, grade: LABEL, educationSystem: LABEL } },
        _count: { select: { attendees: true } },
      },
      orderBy: [{ date: "desc" }, { startTime: "desc" }],
      take: WORKSPACE_VIEW_LIMIT,
    }),
    // Names and codes, and linked or not — never a phone or an email.
    db.studentProfile.findMany({
      where: where({}),
      select: {
        id: true,
        studentCode: true,
        active: true,
        firstName: true,
        lastName: true,
        firstNameAr: true,
        lastNameAr: true,
        user: { select: { authId: true } },
      },
      orderBy: [{ firstName: "asc" }, { lastName: "asc" }],
      take: WORKSPACE_VIEW_LIMIT,
    }),
    // Titles, types, states and windows — never a question, option or answer (rule 11).
    db.assessment.findMany({
      where: where({}),
      select: {
        id: true,
        type: true,
        status: true,
        title: true,
        windowStart: true,
        windowEnd: true,
        deadline: true,
        classGroup: { select: { subject: LABEL, grade: LABEL, educationSystem: LABEL } },
        _count: { select: { questions: true, attempts: true } },
      },
      orderBy: { createdAt: "desc" },
      take: WORKSPACE_VIEW_LIMIT,
    }),
    db.workbook.findMany({
      where: where({ deletedAt: null }),
      select: { id: true, title: true, kind: true, price: true, active: true },
      orderBy: { title: "asc" },
      take: WORKSPACE_VIEW_LIMIT,
    }),
    revenueTotals(db, centerId, { from: null, to: null }),
    revenueTotals(db, centerId, { from: new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1)), to: today }),
    // Money sums are 64-bit (D-17, SEC-24): SUM(...)::bigint, never a Prisma _sum.
    db.$queryRaw<{ workbookId: string; amount: bigint; copies: bigint }[]>`
      SELECT s."workbookId",
             COALESCE(SUM(s."amount"), 0)::bigint AS "amount",
             COALESCE(SUM(s."quantity"), 0)::bigint AS "copies"
      FROM "WorkbookSale" s
      WHERE s."centerId" = ${centerId} AND s."voided" = false
      GROUP BY s."workbookId"`,
  ]);
  const salesByBook = new Map(sales.map((row) => [row.workbookId, { amount: moneyNumber(row.amount), copies: Number(row.copies) }]));
  return {
    ok: true as const,
    session,
    workspace: {
      id: workspace.id,
      name: workspace.name,
      color: workspace.color,
      archivedAt: workspace.archivedAt,
      createdAt: workspace.createdAt,
      timeZone: zone,
      owner: workspace.organization.owner,
    },
    classes,
    sessions,
    students: students.map(({ user, ...profile }) => ({ ...profile, linked: user.authId !== null })),
    assessments,
    workbooks: workbooks.map((book) => ({ ...book, sold: salesByBook.get(book.id) ?? { amount: 0, copies: 0 } })),
    money: {
      allTime: revenue,
      thisMonth: monthRevenue,
      workbookSales: [...salesByBook.values()].reduce((sum, row) => sum + row.amount, 0),
    },
  };
}

export type WorkspaceViewData = Extract<Awaited<ReturnType<typeof workspaceViewData>>, { ok: true }>;

/**
 * The workspace's name, colour and teacher — what the view page shows before
 * a view session is open (its Open button) — platform admin only. A branch id
 * or a deleted workspace is not found.
 */
export async function adminWorkspaceHeader(db: Db, input: { actorUserId: string; workspaceId: string }) {
  if (!(await isPlatformAdminUser(db, input.actorUserId))) return null;
  const row = await db.center.findFirst({
    where: { id: input.workspaceId, ...PERSONAL_ONLY, deletedAt: null },
    select: { id: true, name: true, color: true, organization: { select: { ownerUserId: true } } },
  });
  return row && row.organization.ownerUserId ? { id: row.id, name: row.name, color: row.color, teacherUserId: row.organization.ownerUserId } : null;
}
