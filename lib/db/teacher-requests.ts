import type { Prisma, PrismaClient, Role } from "@prisma/client";

// Relative imports on purpose: `check:approvals` and `check:teacher-portal`
// exercise this module outside the Next.js runtime.
import { ACCESSIBLE_CENTER } from "./platform.ts";
import { teacherRatingAverages } from "./ratings.ts";
import { writeAuditRow } from "./audit-row.ts";
import { scopedData, scopedWhere } from "./tenant-scope.ts";
import { displayName, localPersonName } from "../person-name.ts";
import { openToTeacherRequests, pastRequestRefusal, type PastRequestRefusal } from "../teacher-requests.ts";
import { centerTimeZone } from "./session-lifecycle.ts";

/**
 * Y9 (D-Y09) — **who may send a branch a class or session request**, the
 * branch's block list, and what staff see about a requester.
 *
 * The rule (one place, every request writer calls it):
 * - a **member** — an active `TEACHER` membership here — always requests while
 *   the branch is open to any teacher (AA2, D-AA2-1); while it is not, the
 *   per-teacher switch decides (`Membership.isTrustedTeacher`, default on).
 *   The gate of a member's own forms is the same rule (`requestsAllowed`);
 * - **anyone else** with a teacher account requests only while the branch is
 *   open to it (`CenterSettings.openToTeacherRequests`, default on) and has not
 *   blocked them (`TeacherRequestBlock`).
 *
 * A branch is only ever an accessible BRANCH (`ACCESSIBLE_CENTER` carries
 * `BRANCH_ONLY` — a PERSONAL workspace takes no requests, D-W20).
 */

type Db = PrismaClient | Prisma.TransactionClient;

const TEACHER: Role = "TEACHER";

export type RequestStanding = {
  center: { id: string; name: string; nameEn: string | null };
  /** An active TEACHER membership here. */
  member: boolean;
  /** The member's own switch (false for a non-member). */
  trusted: boolean;
  /** The branch-wide "Any teacher can send class and session requests". */
  open: boolean;
  /** This branch blocked the account's requests. */
  blocked: boolean;
};

export type RequestRefusal = "notFound" | "notTrusted" | "closed" | "blocked";

/** Where one account stands at one branch — null when the branch is not an accessible branch. */
export async function teacherRequestStanding(
  db: Db,
  centerId: string,
  userId: string,
): Promise<RequestStanding | null> {
  const center = await db.center.findFirst({
    where: { id: centerId, ...ACCESSIBLE_CENTER },
    select: { id: true, name: true, nameEn: true, settings: { select: { openToTeacherRequests: true } } },
  });
  if (!center) return null;
  const [membership, block] = await Promise.all([
    db.membership.findFirst({
      where: scopedWhere(centerId, { userId, role: TEACHER, active: true }),
      select: { isTrustedTeacher: true },
    }),
    db.teacherRequestBlock.findFirst({ where: scopedWhere(centerId, { userId }), select: { id: true } }),
  ]);
  return {
    center: { id: center.id, name: center.name, nameEn: center.nameEn },
    member: Boolean(membership),
    trusted: membership?.isTrustedTeacher ?? false,
    // A branch provisioned without a settings row is open — the column's default.
    open: openToTeacherRequests(center.settings),
    blocked: Boolean(block),
  };
}

/** The one rule — null means the account may request here. */
export function requestRefusal(standing: RequestStanding | null): RequestRefusal | null {
  if (!standing) return "notFound";
  if (standing.member) return standing.trusted || standing.open ? null : "notTrusted";
  if (!standing.open) return "closed";
  if (standing.blocked) return "blocked";
  return null;
}

/**
 * AA5 (T53, D-AA5-5) — a `NEW_SESSION` or `NEW_CLASS` request dated in the
 * branch's past is refused (`pastRequestRefusal`, the one rule). Every path
 * that files one asks here: the teacher's own forms, "teach here" and an
 * assistant. A class request with no period proposed has nothing to check.
 */
export async function newRequestPastRefusal(
  db: Db,
  centerId: string,
  details: { date: string; startTime: string } | { startDate: string | null },
  now: Date = new Date(),
): Promise<PastRequestRefusal | null> {
  const when =
    "date" in details
      ? { day: details.date, startTime: details.startTime }
      : details.startDate
        ? { day: details.startDate, startTime: null }
        : null;
  return when ? pastRequestRefusal(when, now, await centerTimeZone(db, centerId)) : null;
}

export type RequestBranch = {
  id: string;
  /** Both names — shown through `branchName` (lib/branch-name.ts). */
  name: string;
  nameEn: string | null;
  logoPath: string | null;
  themeColor: string;
  member: boolean;
  trusted: boolean;
  /** `requestRefusal` is null — the forms list it. */
  canRequest: boolean;
};

/**
 * Every accessible branch with where this account stands at it (the centre
 * directory and the request forms' Branch lists, Y9). The branch list is the
 * public directory list; the membership and block reads are the account's own
 * rows (`userId`), the shape `resolveCenterRelations` already reads — never
 * another person's data at any branch.
 */
export async function listRequestBranches(db: Db, userId: string): Promise<RequestBranch[]> {
  const [centers, memberships, blocks] = await Promise.all([
    db.center.findMany({
      where: ACCESSIBLE_CENTER,
      select: {
        id: true,
        name: true,
        nameEn: true,
        logoPath: true,
        themeColor: true,
        settings: { select: { openToTeacherRequests: true } },
      },
      orderBy: { name: "asc" },
    }),
    db.membership.findMany({
      where: { userId, role: TEACHER, active: true },
      select: { centerId: true, isTrustedTeacher: true },
    }),
    db.teacherRequestBlock.findMany({ where: { userId }, select: { centerId: true } }),
  ]);
  const membershipByCenter = new Map(memberships.map((row) => [row.centerId, row]));
  const blocked = new Set(blocks.map((row) => row.centerId));
  return centers.map((center) => {
    const membership = membershipByCenter.get(center.id);
    const standing: RequestStanding = {
      center: { id: center.id, name: center.name, nameEn: center.nameEn },
      member: Boolean(membership),
      trusted: membership?.isTrustedTeacher ?? false,
      open: openToTeacherRequests(center.settings),
      blocked: blocked.has(center.id),
    };
    return {
      id: center.id,
      name: center.name,
      nameEn: center.nameEn,
      logoPath: center.logoPath,
      themeColor: center.themeColor,
      member: standing.member,
      trusted: standing.trusted,
      canRequest: requestRefusal(standing) === null,
    };
  });
}

// ── The block list ─────────────────────────────────────────────────────────

/**
 * "Block requests from this teacher" (Decline's option for a non-member).
 * Idempotent: a second block of the same account writes nothing. Audited
 * `teacherRequestBlock.create` (ids only, CLAUDE.md rule 7) on the caller's
 * transaction, so it commits with the decline that made it.
 */
export async function blockTeacherRequests(
  tx: Prisma.TransactionClient,
  centerId: string,
  userId: string,
  actorUserId: string,
): Promise<{ blockId: string; created: boolean }> {
  const existing = await tx.teacherRequestBlock.findFirst({
    where: scopedWhere(centerId, { userId }),
    select: { id: true },
  });
  if (existing) return { blockId: existing.id, created: false };
  const row = await tx.teacherRequestBlock.create({
    data: scopedData(centerId, { userId, createdBy: actorUserId }),
  });
  await writeAuditRow(tx, {
    centerId,
    actorUserId,
    action: "teacherRequestBlock.create",
    entityType: "TeacherRequestBlock",
    entityId: row.id,
    after: { userId },
  });
  return { blockId: row.id, created: true };
}

/** Settings → General's Remove: lifts one block of this branch. Audited. */
export async function removeTeacherRequestBlock(
  db: PrismaClient,
  centerId: string,
  blockId: string,
  actorUserId: string,
): Promise<{ ok: true } | { ok: false; error: "notFound" }> {
  return db.$transaction(async (tx) => {
    const row = await tx.teacherRequestBlock.findFirst({ where: scopedWhere(centerId, { id: blockId }) });
    if (!row) return { ok: false as const, error: "notFound" as const };
    await tx.teacherRequestBlock.deleteMany({ where: scopedWhere(centerId, { id: blockId }) });
    await writeAuditRow(tx, {
      centerId,
      actorUserId,
      action: "teacherRequestBlock.delete",
      entityType: "TeacherRequestBlock",
      entityId: row.id,
      before: { userId: row.userId },
    });
    return { ok: true as const };
  });
}

export type TeacherRequestBlockRow = {
  id: string;
  userId: string;
  name: string;
  email: string | null;
  createdAt: Date;
};

/** This branch's blocks, newest first, with the account's own name and email. */
export async function listTeacherRequestBlocks(
  db: Db,
  centerId: string,
  /** Z12: the reader's page language. */
  locale: string,
): Promise<TeacherRequestBlockRow[]> {
  const rows = await db.teacherRequestBlock.findMany({
    where: scopedWhere(centerId),
    orderBy: { createdAt: "desc" },
    take: 200,
  });
  if (rows.length === 0) return [];
  const users = await db.user.findMany({
    where: { id: { in: rows.map((row) => row.userId) } },
    select: { id: true, firstName: true, lastName: true, firstNameAr: true, lastNameAr: true, email: true },
  });
  const byId = new Map(users.map((user) => [user.id, user]));
  return rows.map((row) => {
    const user = byId.get(row.userId);
    return {
      id: row.id,
      userId: row.userId,
      name: user ? displayName(user, locale) : "",
      email: user?.email ?? null,
      createdAt: row.createdAt,
    };
  });
}

// ── What staff see about a requester (Y9 decision 5) ───────────────────────

export type RequesterProfile = {
  userId: string;
  firstName: string;
  lastName: string;
  /** Z12 (D-Z12): the Arabic name ("" when none). */
  firstNameAr: string;
  lastNameAr: string;
  /** A member's local email here; else the account's own. */
  email: string | null;
  /** A member's local phone here; a non-member's is the one their request gave. */
  phone: string | null;
  member: boolean;
  trusted: boolean;
  /** Platform-wide average, never a count (spec §5 "Teacher ratings"). */
  ratingAverage: number | null;
  /** Classes this teacher has at THIS branch (any state) — never another centre's (M12). */
  classesHere: number;
};

/**
 * The requester facts on an Approvals card and in the approve dialog. Every
 * read about the teacher's work is this branch's own (`centerId` on the class
 * itself — the M12 leak rule): another centre's classes, memberships or names
 * are never read. The rating is the one published, average-only aggregate.
 */
export async function requesterProfiles(
  db: Db,
  centerId: string,
  userIds: string[],
): Promise<Map<string, RequesterProfile>> {
  const ids = [...new Set(userIds)];
  if (ids.length === 0) return new Map();
  const [users, memberships, classCounts, ratings] = await Promise.all([
    db.user.findMany({
      where: { id: { in: ids } },
      select: { id: true, firstName: true, lastName: true, firstNameAr: true, lastNameAr: true, email: true },
    }),
    db.membership.findMany({
      where: scopedWhere(centerId, { userId: { in: ids }, role: TEACHER }),
      select: { userId: true, active: true, isTrustedTeacher: true, firstName: true, lastName: true, firstNameAr: true, lastNameAr: true, email: true, phone: true },
    }),
    db.classGroup.groupBy({
      by: ["teacherId"],
      where: scopedWhere(centerId, { teacherId: { in: ids } }),
      _count: { _all: true },
    }),
    teacherRatingAverages(db as PrismaClient, ids),
  ]);
  const membershipByUser = new Map(memberships.map((row) => [row.userId, row]));
  const classesByTeacher = new Map(classCounts.map((row) => [row.teacherId, row._count._all]));
  const profiles = new Map<string, RequesterProfile>();
  for (const user of users) {
    const membership = membershipByUser.get(user.id);
    const member = Boolean(membership?.active);
    profiles.set(user.id, {
      userId: user.id,
      // Z12: the branch's name pair over the account's, as a pair.
      ...localPersonName(membership, user),
      email: membership?.email ?? user.email,
      phone: member ? (membership?.phone ?? null) : null,
      member,
      trusted: member ? (membership?.isTrustedTeacher ?? false) : false,
      ratingAverage: ratings.get(user.id) ?? null,
      classesHere: classesByTeacher.get(user.id) ?? 0,
    });
  }
  return profiles;
}
