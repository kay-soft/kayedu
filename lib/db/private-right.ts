import { Prisma, type PrismaClient } from "@prisma/client";

// Relative imports on purpose — `check:private-students` and `check:approvals`
// call this module directly, outside the Next.js runtime.
import { isPremium } from "../auth/premium.ts";
import { can } from "../auth/permissions.ts";
import { writeAuditRow } from "./audit-row.ts";
import { notifyRequestAnswered } from "./notifications.ts";
import { ACCESSIBLE_CENTER, ACCESSIBLE_LIFECYCLE_STATES } from "./platform.ts";
import { WRITE_TRANSACTION_OPTIONS } from "./session-lifecycle.ts";
import { requestRefusal, teacherRequestStanding, type RequestRefusal } from "./teacher-requests.ts";
import { scopedData, scopedWhere } from "./tenant-scope.ts";

/**
 * ADD6 (D-ADD6-1, -2) — **may this teacher bring their own private students to
 * this branch?** Two things at once: the branch lets them
 * (`Membership.bringsPrivateStudents`, off for everybody at first) and they have
 * premium **now**. Worked out on every read, stored nowhere, no job:
 *
 * - `on` — both;
 * - `hold` — the branch lets them and their premium has ended. Nothing can be
 *   added and their links stop; the branch's answer is kept, so a renewal brings
 *   everything back without asking again;
 * - `off` — the branch does not (or no longer) let them.
 *
 * `bringRight` is the one function that answers it, and **every write asks it
 * inside its own transaction** with `lock`, which holds the membership: a branch
 * that switches the right off waits for the add that is running, or the add sees
 * it off. `student.manage.own` (BUG5) is needed on top.
 *
 * The students already there never depend on it: they stay private, are checked
 * in, pay and are settled as before, whatever happens to the right (D-ADD6-2).
 *
 * This file holds no contact and may be read by the branch.
 */

type Db = PrismaClient | Prisma.TransactionClient;
type Tx = Prisma.TransactionClient;

export type BringState = "on" | "hold" | "off";
export type BringRefusal = "notAllowed" | "premiumRequired" | "forbidden";

export type BringRight = {
  state: BringState;
  premium: boolean;
  /** Null: they may add private students now. */
  refusal: BringRefusal | null;
};

const NOBODY: BringRight = { state: "off", premium: false, refusal: "notAllowed" };

type RightRow = {
  allowed: boolean;
  premiumFrom: Date | null;
  premiumUntil: Date | null;
  mayManage: boolean;
};

/** The one answer (see above). `lock` inside a write's own transaction. */
export async function bringRight(
  db: Db,
  input: { centerId: string; teacherUserId: string; now?: Date; lock?: boolean },
): Promise<BringRight> {
  const { centerId, teacherUserId, now = new Date() } = input;
  const states: string[] = [...ACCESSIBLE_LIFECYCLE_STATES];
  // One read: it runs at the start of every add, and once for each row of an import.
  const rows = await db.$queryRaw<RightRow[]>`
    SELECT m."bringsPrivateStudents" AS "allowed", u."premiumFrom", u."premiumUntil",
           EXISTS (SELECT 1 FROM "PermissionGrant" g WHERE g."centerId" = m."centerId" AND g."role" = 'TEACHER'
                     AND g."action" = 'student.manage.own' AND g."allowed") AS "mayManage"
    FROM "Membership" m JOIN "User" u ON u."id" = m."userId" JOIN "Center" c ON c."id" = m."centerId"
    WHERE m."centerId" = ${centerId} AND m."userId" = ${teacherUserId} AND m."role" = 'TEACHER' AND m."active"
      AND c."kind" = 'BRANCH' AND c."deletedAt" IS NULL AND c."lifecycleState"::text = ANY(${states})
    ${input.lock ? Prisma.sql`FOR SHARE OF m` : Prisma.empty}`;
  const row = rows[0];
  if (!row) return NOBODY;
  const premium = isPremium(row, now);
  const state: BringState = !row.allowed ? "off" : premium ? "on" : "hold";
  // The matrix's own rule, ceiling included, on the cell just read.
  const mayManage = can("TEACHER", "student.manage.own", { "student.manage.own": row.mayManage });
  const refusal: BringRefusal | null =
    state === "off" ? "notAllowed" : state === "hold" ? "premiumRequired" : mayManage ? null : "forbidden";
  return { state, premium, refusal };
}

// ── Asking ──────────────────────────────────────────────────────────────────

export type AskToBringError = Exclude<RequestRefusal, "notFound"> | "forbidden" | "premiumRequired" | "alreadyAllowed" | "alreadyRequested";
export type AskToBringResult = { ok: true; id: string } | { ok: false; error: AskToBringError };

/** The payload is the note alone: nothing about any student. */
export type BringRequestDetails = { note: string | null };

export function readBringRequest(payload: unknown): BringRequestDetails {
  const note = payload !== null && typeof payload === "object" ? (payload as { note?: unknown }).note : null;
  return { note: typeof note === "string" && note.trim().length > 0 ? note : null };
}

/**
 * **Bring my own students** — the teacher asks this branch (D-ADD6-2). Only a
 * teacher of the branch who may send it requests at all, with premium now; one
 * waiting request for each branch. The caller has checked `changeRequest.create`.
 */
export async function askToBringStudents(
  db: PrismaClient,
  input: { centerId: string; teacherUserId: string; note: string | null; now?: Date },
): Promise<AskToBringResult> {
  const { centerId, teacherUserId, note } = input;
  const now = input.now ?? new Date();
  return db.$transaction(async (tx): Promise<AskToBringResult> => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`bring-students:${centerId}:${teacherUserId}`}, 0))`;
    const standing = await teacherRequestStanding(tx, centerId, teacherUserId);
    if (!standing?.member) return { ok: false, error: "forbidden" };
    const refusal = requestRefusal(standing);
    if (refusal) return { ok: false, error: refusal === "notFound" ? "forbidden" : refusal };
    const right = await bringRight(tx, { centerId, teacherUserId, now, lock: true });
    if (right.state !== "off") return { ok: false, error: "alreadyAllowed" };
    if (!right.premium) return { ok: false, error: "premiumRequired" };
    if (await waitingRequest(tx, centerId, teacherUserId)) return { ok: false, error: "alreadyRequested" };
    const created = await tx.changeRequest.create({
      data: scopedData(centerId, { type: "BRING_STUDENTS" as const, requestedBy: teacherUserId, payload: { v: 1, note } }),
      select: { id: true },
    });
    return { ok: true, id: created.id };
  }, WRITE_TRANSACTION_OPTIONS);
}

function waitingRequest(db: Db, centerId: string, teacherUserId: string) {
  return db.changeRequest.findFirst({
    where: scopedWhere(centerId, { type: "BRING_STUDENTS" as const, status: "PENDING" as const, requestedBy: teacherUserId }),
    select: { id: true, createdAt: true },
  });
}

// ── Switching it ────────────────────────────────────────────────────────────

/** Who switched it, for the audit row: ids and fixed words only. */
export type BringSwitchedBy = "request" | "staff" | "teacher";
export type SwitchBringError = "notFound" | "notActive" | "premiumRequired";

export const PRIVATE_STUDENTS_AUDIT = {
  /** The branch lets a teacher bring private students, or stops. */
  allow: "teacher.privateStudents",
} as const;

/**
 * The one writer of the branch's answer, on the caller's transaction. On: an
 * active teacher with premium now. Off: anybody who has it, premium or not.
 * Nothing about the students who are there changes either way.
 */
export async function setBringRight(
  tx: Tx,
  input: { centerId: string; teacherUserId: string; on: boolean; by: BringSwitchedBy; actorUserId: string; now: Date },
): Promise<{ ok: true; changed: boolean } | { ok: false; error: SwitchBringError }> {
  const { centerId, teacherUserId, on } = input;
  const rows = await tx.$queryRaw<{ id: string; active: boolean; allowed: boolean }[]>`
    SELECT "id", "active", "bringsPrivateStudents" AS "allowed" FROM "Membership"
    WHERE "centerId" = ${centerId} AND "userId" = ${teacherUserId} AND "role" = 'TEACHER' FOR UPDATE`;
  const membership = rows[0];
  if (!membership) return { ok: false, error: "notFound" };
  if (on) {
    if (!membership.active) return { ok: false, error: "notActive" };
    const teacher = await tx.user.findUnique({ where: { id: teacherUserId }, select: { premiumFrom: true, premiumUntil: true } });
    if (!isPremium(teacher, input.now)) return { ok: false, error: "premiumRequired" };
  }
  if (membership.allowed === on) return { ok: true, changed: false };
  await tx.membership.updateMany({ where: scopedWhere(centerId, { id: membership.id }), data: { bringsPrivateStudents: on } });
  await writeAuditRow(tx, {
    centerId,
    actorUserId: input.actorUserId,
    action: PRIVATE_STUDENTS_AUDIT.allow,
    entityType: "Membership",
    entityId: membership.id,
    before: { privateStudents: !on },
    after: { privateStudents: on, via: input.by, userId: teacherUserId },
  });
  return { ok: true, changed: true };
}

/**
 * Staff's own switch on the teacher's page (`teacher.manage`, checked by the
 * caller). Switched on, a request that waits is answered with it: the teacher
 * asked, and is told.
 */
export async function switchBringRightByStaff(
  db: PrismaClient,
  input: { centerId: string; membershipId: string; on: boolean; actorUserId: string; now?: Date },
): Promise<{ ok: true; changed: boolean } | { ok: false; error: SwitchBringError }> {
  const { centerId, membershipId, on, actorUserId } = input;
  const now = input.now ?? new Date();
  return db.$transaction(async (tx) => {
    const membership = await tx.membership.findFirst({
      where: scopedWhere(centerId, { id: membershipId, role: "TEACHER" as const }),
      select: { userId: true },
    });
    if (!membership) return { ok: false as const, error: "notFound" as const };
    const teacherUserId = membership.userId;
    // The same lock as asking: a request sent at this moment is answered here, or comes after.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`bring-students:${centerId}:${teacherUserId}`}, 0))`;
    const result = await setBringRight(tx, { centerId, teacherUserId, on, by: "staff", actorUserId, now });
    if (!result.ok || !on) return result;
    const waiting = await waitingRequest(tx, centerId, teacherUserId);
    if (waiting) {
      const answered = await tx.changeRequest.updateMany({
        where: scopedWhere(centerId, { id: waiting.id, status: "PENDING" as const }),
        data: { status: "APPROVED", resolvedBy: actorUserId, resolvedAt: now },
      });
      if (answered.count === 1) await notifyRequestAnswered(tx, { id: waiting.id, centerId, requestedBy: teacherUserId }, "approved", now);
    }
    return result;
  }, WRITE_TRANSACTION_OPTIONS);
}

/** The teacher gives it up themselves. Only off: switching it on is the branch's. */
export async function giveUpBringRight(
  db: PrismaClient,
  input: { centerId: string; teacherUserId: string; now?: Date },
): Promise<{ ok: true; changed: boolean } | { ok: false; error: SwitchBringError }> {
  const now = input.now ?? new Date();
  return db.$transaction(
    (tx) => setBringRight(tx, { ...input, on: false, by: "teacher", actorUserId: input.teacherUserId, now }),
    WRITE_TRANSACTION_OPTIONS,
  );
}

// ── The teacher's Branches page ─────────────────────────────────────────────

export type BranchBringStanding = {
  centerId: string;
  state: BringState;
  /** Their waiting request at this branch. */
  request: { id: string; createdAt: Date } | null;
  /** Whether this branch takes requests from them at all. */
  canAsk: boolean;
};

/** Where this teacher stands at each branch they teach at — their own rows only, one branch at a time (rule 1). */
export async function bringStandings(db: Db, teacherUserId: string, now: Date = new Date()): Promise<BranchBringStanding[]> {
  const memberships = await db.membership.findMany({
    where: { userId: teacherUserId, role: "TEACHER", active: true, center: ACCESSIBLE_CENTER },
    select: { centerId: true },
  });
  return Promise.all(
    memberships.map(async ({ centerId }) => {
      const [right, request, standing] = await Promise.all([
        bringRight(db, { centerId, teacherUserId, now }),
        waitingRequest(db, centerId, teacherUserId),
        teacherRequestStanding(db, centerId, teacherUserId),
      ]);
      return { centerId, state: right.state, request, canAsk: requestRefusal(standing) === null };
    }),
  );
}
