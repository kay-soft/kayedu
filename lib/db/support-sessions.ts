import type { AuditActorKind, Center, Prisma, PrismaClient, SupportSession, SupportSessionEnd } from "@prisma/client";

// Relative imports only: `npm run check:admin`, `check:permissions` and
// `check:isolation` run these readers and writers outside Next, against the
// real database.
import { DEFAULT_TIMEZONE, addDays, dateKey, dayMarker, zonedDateTimeToUtc } from "../scheduling.ts";
import { SUPPORT_REASON_MAX, SUPPORT_SESSION_MINUTES } from "../support-mode.ts";
import { writeAuditRow } from "./audit-row.ts";
import { isPlatformAdminUser } from "./catalog-admin.ts";
import { ACCESSIBLE_CENTER, PLATFORM_CENTER } from "./platform.ts";
import { runInTransaction } from "./session-lifecycle.ts";

/**
 * **Support mode (Y20, D-Y20)** — KayEdu opening one branch to fix a problem
 * with the branch's own screens.
 *
 * - A platform admin starts a `SupportSession` from `/admin/centers/[id]` with
 *   a required reason. For 60 minutes their **only** relation is that branch,
 *   as an OWNER-equivalent (`lib/auth/tenant.ts` — `getUserCenterRelations`
 *   and `buildContext`). `centerId` isolation is unchanged: the relation names
 *   one real branch and every query keeps scoping on it; no other branch
 *   resolves.
 * - It ends on Exit, when the admin signs out, or at `endsAt` — computed on
 *   every request (no cron, rule 12): past `endsAt` the relation is simply not
 *   there any more.
 * - **Money is read-only.** The money actions refuse `supportReadOnlyMoney`
 *   before writing anything, and the database refuses it whatever the caller:
 *   every money write commits its audit row on its own transaction (SEC-60),
 *   and the BEFORE INSERT trigger `AuditLog_support_mode` raises on a money
 *   action from an admin in a live support session at that branch — so the
 *   money rolls back with it. The list is `SUPPORT_READ_ONLY_MONEY_ACTIONS`
 *   below; `check:admin` compares it with the migration.
 * - **Audit.** The same trigger marks every other row the admin writes there
 *   `actorKind = PLATFORM_SUPPORT` with the session's id. The branch's own
 *   Audit trail reads USER rows only (`lib/db/audit-feed.ts`); KayEdu reads
 *   them on `/admin/audit` and `/admin/centers/[id]/audit` (below). The
 *   reason lives on the session, never in a row (D-20).
 *
 * Every function here that a page or action reaches loads the acting user
 * fresh and refuses `forbidden` unless they are a platform admin (the
 * `lib/db/admin-users.ts` shape), whatever the caller checked first.
 */

type Db = PrismaClient | Prisma.TransactionClient;

export { SUPPORT_REASON_MAX, SUPPORT_SESSION_MINUTES };

export const SUPPORT_AUDIT_ACTIONS = {
  start: "platform.support.start",
  end: "platform.support.end",
} as const;

/**
 * The money writes support mode refuses — each one's audit action. The
 * database trigger `AuditLog_support_mode` (migration
 * `20261202140000_y20_support_mode`) holds the same list; `check:admin`
 * asserts they match. Every `settlement.*` action is refused too.
 */
export const SUPPORT_READ_ONLY_MONEY_ACTIONS = [
  "payment.record",
  "payment.void",
  "payment.refund",
  "payment.discount",
  "session.discount.set",
  "session.discount.clear",
  "expense.create",
  "expense.void",
  "workbook.sale",
  "workbook.sale.void",
  "workbook.teacher.pay",
] as const;
export const SUPPORT_READ_ONLY_MONEY_PREFIX = "settlement.";

export function isSupportReadOnlyMoneyAction(action: string): boolean {
  return (
    (SUPPORT_READ_ONLY_MONEY_ACTIONS as readonly string[]).includes(action) ||
    action.startsWith(SUPPORT_READ_ONLY_MONEY_PREFIX)
  );
}

/** The database's refusal, recognised in a thrown error (the trigger's message). */
export function isSupportReadOnlyMoneyError(error: unknown): boolean {
  return error instanceof Error && error.message.includes("supportReadOnlyMoney");
}

/** Live = not closed and not past its end. */
export function isSupportSessionLive(row: Pick<SupportSession, "endedAt" | "startedAt" | "endsAt">, now: Date): boolean {
  return row.endedAt === null && row.startedAt <= now && row.endsAt > now;
}

export type LiveSupportSession = SupportSession & { center: Center };

/**
 * This admin's live support session, with its branch — `null` when there is
 * none, it has ended or run out, or the branch is no longer accessible
 * (paused-out lifecycle states, deleted, a workspace). One indexed read; the
 * tenant resolver asks only for a platform admin.
 */
export async function liveSupportSession(db: Db, adminUserId: string, now: Date = new Date()): Promise<LiveSupportSession | null> {
  return db.supportSession.findFirst({
    where: {
      adminUserId,
      endedAt: null,
      startedAt: { lte: now },
      endsAt: { gt: now },
      center: ACCESSIBLE_CENTER,
    },
    include: { center: true },
    orderBy: { startedAt: "desc" },
  });
}

export type StartSupportResult =
  | { ok: true; session: SupportSession }
  | { ok: false; error: "forbidden" | "notFound" | "reasonRequired" | "reasonTooLong" | "branchUnavailable" };

/**
 * "Open as support": closes this admin's open session (if any — REPLACED, or
 * EXPIRED when it had already run out), then opens a new one for 60 minutes,
 * with `platform.support.start` on the same transaction. Only an accessible
 * BRANCH (ONBOARDING, ACTIVE or GRACE, not deleted — never a workspace) may be
 * opened: support works through the branch's own screens, which a suspended,
 * archived or deleted branch's own Owner cannot reach either.
 */
export async function startSupportSession(
  db: Db,
  input: { actorUserId: string; centerId: string; reason: string; now?: Date },
): Promise<StartSupportResult> {
  if (!(await isPlatformAdminUser(db, input.actorUserId))) return { ok: false, error: "forbidden" };
  const reason = input.reason.trim();
  if (reason.length === 0) return { ok: false, error: "reasonRequired" };
  if (reason.length > SUPPORT_REASON_MAX) return { ok: false, error: "reasonTooLong" };
  const now = input.now ?? new Date();

  const center = await db.center.findFirst({ where: { id: input.centerId, ...PLATFORM_CENTER }, select: { id: true } });
  if (!center) return { ok: false, error: "notFound" };
  const accessible = await db.center.findFirst({ where: { id: input.centerId, ...ACCESSIBLE_CENTER }, select: { id: true } });
  if (!accessible) return { ok: false, error: "branchUnavailable" };

  return runInTransaction(db, async (tx) => {
    await closeOpenSessions(tx, input.actorUserId, "REPLACED", now);
    const session = await tx.supportSession.create({
      data: {
        adminUserId: input.actorUserId,
        centerId: center.id,
        reason,
        startedAt: now,
        endsAt: new Date(now.getTime() + SUPPORT_SESSION_MINUTES * 60_000),
      },
    });
    await writeAuditRow(tx, {
      centerId: center.id,
      actorUserId: input.actorUserId,
      support: { sessionId: session.id },
      action: SUPPORT_AUDIT_ACTIONS.start,
      entityType: "SupportSession",
      entityId: session.id,
      after: { startedAt: session.startedAt.toISOString(), endsAt: session.endsAt.toISOString() },
    });
    return { ok: true as const, session };
  });
}

/**
 * Closes every open session of this admin (there is at most one — the
 * partial unique index `SupportSession_one_open_per_admin`), each with a
 * `platform.support.end` row. One already past its end is recorded EXPIRED at
 * its own `endsAt`; the others take `reason` now. Returns what was closed.
 */
async function closeOpenSessions(
  tx: Prisma.TransactionClient,
  adminUserId: string,
  reason: Exclude<SupportSessionEnd, "EXPIRED">,
  now: Date,
): Promise<SupportSession[]> {
  const open = await tx.supportSession.findMany({ where: { adminUserId, endedAt: null } });
  const closed: SupportSession[] = [];
  for (const row of open) {
    const expired = row.endsAt <= now;
    const endReason: SupportSessionEnd = expired ? "EXPIRED" : reason;
    const endedAt = expired ? row.endsAt : now < row.startedAt ? row.startedAt : now;
    const updated = await tx.supportSession.update({ where: { id: row.id }, data: { endedAt, endReason } });
    await writeAuditRow(tx, {
      centerId: row.centerId,
      actorUserId: adminUserId,
      support: { sessionId: row.id },
      action: SUPPORT_AUDIT_ACTIONS.end,
      entityType: "SupportSession",
      entityId: row.id,
      after: { endReason, endedAt: endedAt.toISOString() },
    });
    closed.push(updated);
  }
  return closed;
}

/**
 * Exit, or signing out: closes this admin's open support session (none is
 * fine — `closed` is then empty). Needs no platform-admin check: it only ever
 * ends the caller's own session, which takes access away.
 */
export async function endSupportSession(
  db: Db,
  input: { actorUserId: string; reason: "EXIT" | "SIGN_OUT"; now?: Date },
): Promise<{ closed: SupportSession[] }> {
  const now = input.now ?? new Date();
  const open = await db.supportSession.count({ where: { adminUserId: input.actorUserId, endedAt: null } });
  if (open === 0) return { closed: [] };
  const closed = await runInTransaction(db, (tx) => closeOpenSessions(tx, input.actorUserId, input.reason, now));
  return { closed };
}

// ── KayEdu's audit pages (/admin/audit, /admin/centers/[id]/audit) ─────────

export const PLATFORM_AUDIT_PAGE_SIZE = 50;

export type PlatformAuditFilters = {
  /** The acting account (an admin, on /admin/audit). */
  actorUserId: string | null;
  /** /admin/audit only — the branch page is its own branch. */
  centerId: string | null;
  /** An action, or its start ("payment", "platform.support"). */
  action: string | null;
  /** Cairo days, inclusive. */
  from: string | null;
  to: string | null;
};

export type PlatformAuditRow = {
  id: string;
  createdAt: Date;
  action: string;
  entityType: string;
  entityId: string;
  actorKind: AuditActorKind;
  actor: { id: string; firstName: string; lastName: string } | null;
  center: { id: string; name: string } | null;
  /** On a support row: the session, with its reason (KayEdu's own record). */
  support: { id: string; reason: string; startedAt: Date; endsAt: Date; endedAt: Date | null } | null;
  before: Prisma.JsonValue | null;
  after: Prisma.JsonValue | null;
};

function cairoDayStart(day: string): Date {
  return zonedDateTimeToUtc(day, 0, DEFAULT_TIMEZONE);
}

/**
 * One page of audit rows, newest first. `scope: "platform"` = every
 * `platform.*` row and every support-mode row, at any branch or none
 * (/admin/audit); `{ centerId }` = everything at that branch, support rows
 * included and marked (/admin/centers/[id]/audit). Never the visibility window
 * — a platform admin bypasses it (spec §4.4) — and not `centerId`-scoped on
 * /admin/audit by design (a platform read, like the KPIs).
 */
export async function listPlatformAudit(
  db: Db,
  input: {
    actorUserId: string;
    scope: "platform" | { centerId: string };
    filters: PlatformAuditFilters;
    page: number;
  },
): Promise<{ ok: true; rows: PlatformAuditRow[]; total: number } | { ok: false; error: "forbidden" }> {
  if (!(await isPlatformAdminUser(db, input.actorUserId))) return { ok: false, error: "forbidden" };
  const { filters } = input;
  const parts: Prisma.AuditLogWhereInput[] = [];
  if (input.scope === "platform") {
    parts.push({ OR: [{ action: { startsWith: "platform." } }, { actorKind: "PLATFORM_SUPPORT" }] });
    if (filters.centerId) parts.push({ centerId: filters.centerId });
  } else {
    parts.push({ centerId: input.scope.centerId });
  }
  if (filters.actorUserId) parts.push({ actorUserId: filters.actorUserId });
  if (filters.action) parts.push({ action: { startsWith: filters.action } });
  if (filters.from) parts.push({ createdAt: { gte: cairoDayStart(filters.from) } });
  if (filters.to) parts.push({ createdAt: { lt: cairoDayStart(dateKey(addDays(dayMarker(filters.to), 1))) } });
  const where: Prisma.AuditLogWhereInput = { AND: parts };

  const page = Math.max(1, input.page);
  const [rows, total] = await Promise.all([
    db.auditLog.findMany({
      where,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: PLATFORM_AUDIT_PAGE_SIZE,
      skip: (page - 1) * PLATFORM_AUDIT_PAGE_SIZE,
      include: {
        actor: { select: { id: true, firstName: true, lastName: true } },
        center: { select: { id: true, name: true } },
      },
    }),
    db.auditLog.count({ where }),
  ]);
  const sessionIds = [...new Set(rows.map((row) => row.supportSessionId).filter((id): id is string => Boolean(id)))];
  const sessions = sessionIds.length
    ? await db.supportSession.findMany({
        where: { id: { in: sessionIds } },
        select: { id: true, reason: true, startedAt: true, endsAt: true, endedAt: true },
      })
    : [];
  const sessionById = new Map(sessions.map((row) => [row.id, row]));
  return {
    ok: true,
    total,
    rows: rows.map((row) => ({
      id: row.id,
      createdAt: row.createdAt,
      action: row.action,
      entityType: row.entityType,
      entityId: row.entityId,
      actorKind: row.actorKind,
      actor: row.actor,
      center: row.center,
      support: row.supportSessionId ? (sessionById.get(row.supportSessionId) ?? null) : null,
      before: row.before,
      after: row.after,
    })),
  };
}

/** The filters' choices: every platform admin, and (on /admin/audit) every branch. */
export async function platformAuditFilterOptions(db: Db, input: { actorUserId: string; withBranches: boolean }) {
  if (!(await isPlatformAdminUser(db, input.actorUserId))) return { admins: [], branches: [] };
  const [admins, branches] = await Promise.all([
    db.user.findMany({
      where: { isPlatformAdmin: true },
      select: { id: true, firstName: true, lastName: true },
      orderBy: [{ firstName: "asc" }, { lastName: "asc" }],
    }),
    input.withBranches
      ? db.center.findMany({ where: PLATFORM_CENTER, select: { id: true, name: true }, orderBy: { name: "asc" } })
      : Promise.resolve([]),
  ]);
  return { admins, branches };
}
