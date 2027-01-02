import { Prisma } from "@prisma/client";
import type {
  AttendanceStatus,
  Payment,
  PrismaClient,
  SessionAttendanceChange,
  SessionAttendee,
} from "@prisma/client";
// Relative imports on purpose — gates and the seed import this module
// directly, outside the Next.js runtime (docs/02 §5).
import {
  DEFAULT_TIMEZONE,
  checkInStatus,
  isSessionDayOver,
  resolveLateThreshold,
  sessionOpenDay,
} from "../scheduling.ts";
import { absencesInARow, EXCLUDE_DROP_IN_NO_SHOWS } from "../attendance-rules.ts";
import { applyAttendanceChange } from "./attendance-change.ts";
import { writeAuditRow } from "./audit-row.ts";
import { branchPauseRefusal } from "./branch-pauses.ts";
import { voidPaymentRow } from "./payments.ts";
import {
  closeSessionIfDayOver,
  ensureSessionOpenOrAutoClose,
  loadGateSession,
  lockAttendeeRow,
  runInTransaction,
  SessionClosedError,
  type SessionClosedReason,
  type SessionWriteOptions,
} from "./session-lifecycle.ts";
import type { AdjustedSettlement } from "./settlements.ts";

/**
 * Roster / attendance writes (M5, spec §5 "Attendance"). Split out from
 * `lib/db/sessions.ts` (which owns session *metadata* — the dashboard, one
 * session's cancel/reschedule) because this module is specifically the write path CLAUDE.md
 * rule 7 requires an audit trail for: a first-time mark is "record", a
 * changed mark on an already-marked row is "correct" and must be audited.
 *
 * Every function here takes `centerId` explicitly and a Prisma client/tx
 * rather than going through `ScopedDb`, exactly like `lib/db/students.ts`'s
 * `claimStudentCode` — the money-adjacent write path (`recordPayment` in
 * `lib/db/payments.ts`) needs the same shape to share a transaction, and the
 * Server Action is what decides record-vs-correct permission *before*
 * calling in, using `findAttendee` below.
 */

type Db = PrismaClient | Prisma.TransactionClient;

/** Existing roster row for (session, student), or null if never marked. */
export function findAttendee(
  db: Db,
  centerId: string,
  sessionId: string,
  studentProfileId: string,
): Promise<SessionAttendee | null> {
  return db.sessionAttendee.findFirst({
    where: { centerId, sessionId, studentProfileId },
  });
}

/**
 * Is this student blocked from the session — by its **teacher** (scope
 * TEACHER, `refId` = the teacher's User id) or, for a class session, by its
 * **class** (scope CLASS)? One centre-scoped query; a one-time session (R5)
 * has no class, so only the teacher's block can apply. The single owner of
 * the rule: the session roster's add paths and the reception check-in both
 * ask here, so the two scopes cannot drift apart (R7).
 */
export async function isStudentBlockedFromSession(
  db: Db,
  centerId: string,
  session: { classGroupId: string | null; teacherId: string },
  studentUserId: string,
): Promise<boolean> {
  const count = await db.studentBlock.count({
    where: {
      centerId,
      blockedUserId: studentUserId,
      OR: [
        { scope: "TEACHER", refId: session.teacherId },
        ...(session.classGroupId ? [{ scope: "CLASS" as const, refId: session.classGroupId }] : []),
      ],
    },
  });
  return count > 0;
}

// The closed-session error and the guard live in lib/db/session-lifecycle.ts
// (R2) — the single owner of that rule. Re-exported so the M15 import path
// every Server Action already uses keeps working.
export { SessionClosedError } from "./session-lifecycle.ts";

export type CreateAttendanceOptions =
  | {
      now?: Date;
      historicalBackfill?: undefined;
      status?: undefined;
      /**
       * AA5 (D-AA5-4) — staff ticked "Arrived late". Used only on a backdated
       * session, where the clock cannot tell; ignored on every other one.
       */
      arrivedLate?: boolean;
    }
  | { now?: Date; historicalBackfill: true; status: AttendanceStatus; arrivedLate?: undefined };

/**
 * A check-in's status: the clock's (`checkInStatus`), except that on a
 * backdated session — always PRESENT by the clock — staff may say LATE.
 */
function arrivalStatus(
  session: Parameters<typeof checkInStatus>[0] & { classLateThresholdMinutes: number | null; defaultLateThreshold: number | null },
  now: Date,
  timeZone: string,
  arrivedLate: boolean | undefined,
): AttendanceStatus {
  if (session.backdatedAt && arrivedLate) return "LATE";
  return checkInStatus(
    session,
    resolveLateThreshold(session.classLateThresholdMinutes, session.defaultLateThreshold),
    now,
    timeZone,
  );
}

/**
 * First-time mark — a check-in (`attendance.record`). `enrollmentId`/
 * `isDropIn` are resolved by the caller from the class's active enrollments
 * (docs/01 §1 principle 4 — the roster is decoupled from enrollment; drop-in
 * is simply `enrollmentId: null, isDropIn: true`).
 *
 * **The status is decided here, not by the caller (R2).** `checkInStatus`
 * (lib/scheduling.ts) compares now — in the centre's timezone — against the
 * session's start plus the class's `lateThresholdMinutes` (the centre's
 * `defaultLateThreshold` if the class has none): within it PRESENT, beyond it
 * LATE. No check-in surface offers a status picker; staff correct a wrong
 * mark afterwards from the roster, while the session is live. ABSENT is never
 * a check-in — it is what closing the session writes for enrolled no-shows.
 * The one exception (AA5, D-AA5-4): a session added after its date is PRESENT
 * for everyone, and staff may say `arrivedLate` — the clock cannot know.
 *
 * Refused (`SessionClosedError`) on a CANCELLED, rescheduled or closed
 * session; a session whose day ended is auto-closed by this very call first
 * (lib/db/session-lifecycle.ts). `historicalBackfill` — scripts only —
 * skips the closure check and takes an explicit status instead.
 */
export async function createAttendance(
  db: Db,
  params: {
    centerId: string;
    sessionId: string;
    studentProfileId: string;
    enrollmentId: string | null;
    isDropIn: boolean;
    recordedBy: string;
  },
  options: CreateAttendanceOptions = {},
): Promise<SessionAttendee> {
  const now = options.now ?? new Date();
  const session = await loadGateSession(db, params.centerId, params.sessionId);
  if (!session) throw new Error("createAttendance: session not found in this centre.");

  if (session.status === "CANCELLED") throw new SessionClosedError("sessionCancelled");
  if (session.rescheduledToId) throw new SessionClosedError("sessionRescheduled");
  // U5: no check-in at all while a branch pause covers today — every desk,
  // the session page and a drop-in registration all write through here.
  if (!options.historicalBackfill && (await branchPauseRefusal(db, params.centerId, { whilePausedToday: true, now }))) {
    throw new SessionClosedError("branchPaused");
  }

  let status: AttendanceStatus;
  if (options.historicalBackfill) {
    status = options.status;
  } else {
    if (session.closedAt) throw new SessionClosedError("sessionClosed");
    const tz = session.timezone ?? DEFAULT_TIMEZONE;
    if (isSessionDayOver(sessionOpenDay(session, tz), now, tz)) {
      // The day ended and nobody closed it: this touch closes it (AUTO,
      // absences materialized, committed) and the check-in is refused.
      await closeSessionIfDayOver(db, params.centerId, params.sessionId, now);
      throw new SessionClosedError("sessionClosed");
    }
    status = arrivalStatus(session, now, tz, options.arrivedLate);
  }

  // One statement, atomic with the closure check: the row is inserted only
  // if the session is — at the moment the row lock is granted — still not
  // cancelled, rescheduled or (unless backfilling) closed. `FOR SHARE` makes
  // a concurrent "End session" (`FOR UPDATE`) and this insert serialize, and
  // Postgres re-evaluates the WHERE against the closed row if it had to wait,
  // so nothing slips in after a close. No interactive transaction: a rush of
  // check-ins holds a pooled connection for one statement each
  // (docs/02 §14, `npm run check:performance`).
  //
  // F6: the same statement links the student's CONFIRMED booking for this
  // session, if they have one (`SessionBooking.sessionAttendeeId`) — a
  // data-modifying CTE, so the roster row and the link commit together or not
  // at all, still in one round trip. A booking changes nothing else: the row
  // is a drop-in exactly as before, at the same price.
  //
  // ADD5 (D-ADD5-7): and it stamps an earlier "Not let in" as over, the same way.
  //
  // UP2 (D-UP2-2): and only for an active student, asked under a lock of their
  // record: a deactivation at the same moment comes before or after, never between.
  const activeOnly = options.historicalBackfill ? Prisma.empty : Prisma.sql`AND who."active"`;
  const openOnly = options.historicalBackfill ? Prisma.empty : Prisma.sql`AND s."closedAt" IS NULL`;
  const inserted = await db.$queryRaw<SessionAttendee[]>`
    WITH ins AS (
      INSERT INTO "SessionAttendee"
        ("id", "centerId", "sessionId", "studentProfileId", "enrollmentId",
         "attendanceStatus", "isDropIn", "recordedBy", "recordedAt", "updatedAt")
      SELECT gen_random_uuid()::text, s."centerId", s."id", ${params.studentProfileId},
         ${params.enrollmentId}, ${status}::"AttendanceStatus", ${params.isDropIn},
         ${params.recordedBy}, now(), now()
      FROM "Session" s
      JOIN "StudentProfile" who ON who."id" = ${params.studentProfileId} AND who."centerId" = s."centerId"
      WHERE s."id" = ${params.sessionId} AND s."centerId" = ${params.centerId}
        AND s."status" <> 'CANCELLED' AND s."rescheduledToId" IS NULL ${openOnly} ${activeOnly}
      FOR SHARE OF s, who
      RETURNING *
    ), linked AS (
      UPDATE "SessionBooking" b
      SET "sessionAttendeeId" = ins."id"
      FROM ins JOIN "StudentProfile" sp ON sp."id" = ins."studentProfileId"
      WHERE b."centerId" = ins."centerId" AND b."sessionId" = ins."sessionId"
        AND b."studentId" = sp."userId" AND b."status" = 'CONFIRMED'
        AND b."sessionAttendeeId" IS NULL
      RETURNING b."id"
    ), came AS (
      UPDATE "SessionEntryDecision" d
      SET "cameInAt" = CURRENT_TIMESTAMP
      FROM ins
      WHERE d."centerId" = ins."centerId" AND d."sessionId" = ins."sessionId"
        AND d."studentProfileId" = ins."studentProfileId" AND d."cameInAt" IS NULL
      RETURNING d."id"
    )
    SELECT * FROM ins`;
  if (inserted[0]) return inserted[0];

  // Lost a race with a cancel, reschedule or close between the read above
  // and the insert — report which one, in the M15 precedence; then the student.
  const [after, student] = await Promise.all([
    db.session.findFirst({
      where: { id: params.sessionId, centerId: params.centerId },
      select: { status: true, rescheduledToId: true, closedAt: true },
    }),
    db.studentProfile.findFirst({ where: { id: params.studentProfileId, centerId: params.centerId }, select: { active: true } }),
  ]);
  if (after?.status === "CANCELLED") throw new SessionClosedError("sessionCancelled");
  if (after?.rescheduledToId) throw new SessionClosedError("sessionRescheduled");
  if (after && !after.closedAt && student && !student.active) throw new SessionClosedError("studentInactive");
  throw new SessionClosedError("sessionClosed");
}

export type ChangeAttendanceResult =
  | {
      ok: true;
      attendee: SessionAttendee;
      /** Null when the status did not actually change (nothing was written). */
      change: SessionAttendanceChange | null;
      /** The payment voided in this same transaction (PRESENT/LATE → ABSENT on a paid student). */
      voidedPayment: Payment | null;
      /** DRAFT/APPROVED settlements whose total that void live-adjusted (pre-R2 settlements only). */
      adjustedSettlements: AdjustedSettlement[];
    }
  | { ok: false; error: SessionClosedReason | "notFound" | "voidNotPermitted" | "reasonRequired" };

/**
 * A changed mark on an already-marked row — the audited "correction"
 * (`attendance.correct`), allowed only while the session is live (R2).
 *
 * Every real change writes a `SessionAttendanceChange` row (the receipt's
 * "Changes during session" section). Switching a student who holds an
 * active (non-voided, non-refunded) payment to ABSENT **voids that payment
 * in this same transaction** (void, not refund — the payment should never
 * have stood, CLAUDE.md rule 7). **That change needs a reason** (SEC-2b,
 * D-13 — reversing R2's "optional"): without one it is refused
 * (`reasonRequired`) before anything is written; the reason lands on both
 * the void and the change row. A status change that voids nothing keeps the
 * reason optional. If the void fails, nothing is written: the status stays
 * as it was. Moving ABSENT → PRESENT/LATE creates no payment — staff record
 * one through the normal flow. No money is created or recomputed by a status
 * change; lib/money.ts is not involved.
 *
 * `mayVoidPayment` is the caller's `payment.void` permission, re-checked here
 * under the row lock: a status change can never void money its actor could
 * not void directly. The change row and its audit rows (`attendance.correct`,
 * plus `payment.void` and any `settlement.adjust` when a payment was voided)
 * are written here, in the same transaction — all of it lands, or none of it.
 */
export async function changeAttendanceStatus(
  db: Db,
  params: {
    centerId: string;
    attendeeId: string;
    status: AttendanceStatus;
    changedBy: string;
    reason?: string | null;
    mayVoidPayment: boolean;
  },
  options: SessionWriteOptions = {},
): Promise<ChangeAttendanceResult> {
  const now = options.now ?? new Date();
  return runInTransaction(db, async (tx): Promise<ChangeAttendanceResult> => {
    const current = await tx.sessionAttendee.findFirst({
      where: { centerId: params.centerId, id: params.attendeeId },
    });
    if (!current || !current.studentProfileId) return { ok: false, error: "notFound" };

    const gate = await ensureSessionOpenOrAutoClose(tx, current.sessionId, params.centerId, now, {
      historicalBackfill: options.historicalBackfill,
    });
    if (gate.status === "missing") return { ok: false, error: "notFound" };
    if (gate.status === "refused") return { ok: false, error: gate.reason };

    // Row-lock this attendee (session share-lock first, then the attendee —
    // the order every attendee/payment write uses), then re-read: a
    // concurrent correction or payment on the same student serializes here.
    await lockAttendeeRow(tx, current.id, params.centerId);
    const attendee = await tx.sessionAttendee.findUniqueOrThrow({ where: { id: current.id } });
    const fromStatus = attendee.attendanceStatus;
    if (fromStatus === params.status) {
      return { ok: true, attendee, change: null, voidedPayment: null, adjustedSettlements: [] };
    }

    const reason = params.reason?.trim() ? params.reason.trim() : null;
    let voidedPayment: Payment | null = null;
    let adjustedSettlements: AdjustedSettlement[] = [];
    if (params.status === "ABSENT") {
      const active = await tx.payment.findFirst({
        where: {
          centerId: params.centerId,
          sessionAttendeeId: attendee.id,
          voided: false,
          refunded: false,
        },
      });
      if (active) {
        if (!params.mayVoidPayment) return { ok: false, error: "voidNotPermitted" };
        if (!reason) return { ok: false, error: "reasonRequired" };
        const voided = await voidPaymentRow(tx, params.centerId, active.id, reason, params.changedBy);
        // Anything but a clean void aborts the whole change (the throw rolls
        // the transaction back): the status never moves without its void.
        if (!voided.ok) throw new Error(`Void-on-absent failed: ${voided.error}`);
        voidedPayment = voided.payment;
        adjustedSettlements = voided.adjustedSettlements;
      }
    }

    // The status, its change row and the `attendance.correct` audit row — the
    // one writer every live status change shares (lib/db/attendance-change.ts).
    // Then, in the same transaction (CLAUDE.md rule 7), `payment.void` and one
    // `settlement.adjust` per live-adjusted settlement when a payment was
    // voided. Ids and amounts only (D-20) — the reason lives on the change
    // row and the payment. `SessionAttendanceChange` is the receipt's data
    // source; `AuditLog` stays the audit trail.
    const { attendee: updated, change } = await applyAttendanceChange(tx, {
      centerId: params.centerId,
      attendee: { ...attendee, studentProfileId: current.studentProfileId },
      toStatus: params.status,
      changedBy: params.changedBy,
      reason,
      voidedPaymentId: voidedPayment?.id ?? null,
      now,
      onBehalfOfUserId: options.onBehalfOfUserId ?? null,
    });
    if (voidedPayment) {
      await writeAuditRow(tx, {
        centerId: params.centerId,
        actorUserId: params.changedBy,
        onBehalfOfUserId: options.onBehalfOfUserId ?? null,
        action: "payment.void",
        entityType: "Payment",
        entityId: voidedPayment.id,
        before: { amount: voidedPayment.amount, voided: false },
        after: {
          voided: true,
          trigger: "attendance.absent",
          sessionId: voidedPayment.sessionId,
          changeId: change.id,
        },
      });
      for (const { settlement, previousTotal } of adjustedSettlements) {
        await writeAuditRow(tx, {
          centerId: params.centerId,
          actorUserId: params.changedBy,
          onBehalfOfUserId: options.onBehalfOfUserId ?? null,
          action: "settlement.adjust",
          entityType: "Settlement",
          entityId: settlement.id,
          before: { totalAmount: previousTotal },
          after: {
            totalAmount: settlement.totalAmount,
            trigger: "payment.void",
            paymentId: voidedPayment.id,
          },
        });
      }
    }

    return { ok: true, attendee: updated, change, voidedPayment, adjustedSettlements };
  });
}

/**
 * The M5-shaped correction call: the same choke point as
 * `changeAttendanceStatus` (it *is* that call, with the actor allowed to
 * void), returning the updated row and throwing `SessionClosedError` on a
 * cancelled/rescheduled/closed session. Scripts and gates use this shape.
 */
export async function updateAttendanceStatus(
  db: Db,
  existing: Pick<SessionAttendee, "id" | "centerId">,
  status: AttendanceStatus,
  recordedBy: string,
  options: SessionWriteOptions & { reason?: string | null } = {},
): Promise<SessionAttendee> {
  const result = await changeAttendanceStatus(
    db,
    {
      centerId: existing.centerId,
      attendeeId: existing.id,
      status,
      changedBy: recordedBy,
      reason: options.reason,
      mayVoidPayment: true,
    },
    options,
  );
  if (result.ok) return result.attendee;
  if (result.error === "notFound" || result.error === "voidNotPermitted" || result.error === "reasonRequired") {
    throw new Error(`updateAttendanceStatus: ${result.error}`);
  }
  throw new SessionClosedError(result.error);
}

export type RecheckInResult =
  | { ok: true; attendee: SessionAttendee; change: SessionAttendanceChange }
  | { ok: false; error: SessionClosedReason | "branchPaused" | "notFound" | "alreadyCheckedIn" };

/**
 * T5 — checks a "Not arrived" student in again: a live session's ABSENT row
 * (any origin — reset by a void or refund, corrected to Absent, or a drop-in
 * who never came) becomes PRESENT or LATE, **decided here from the time of
 * this arrival** (R2, `checkInStatus` — the same rule as a first check-in),
 * with `recordedAt` = now, one ABSENT → PRESENT/LATE change row and its
 * `attendance.correct` audit row (trigger `attendance.recheckIn`). The row is
 * the same row — never a second one. A PRESENT/LATE row is refused
 * (`alreadyCheckedIn`); a closed, cancelled or rescheduled session is refused
 * by the shared guard. No payment here: the caller records a NEW one through
 * `recordPayment`, with snapshots frozen at that moment.
 *
 * F6: a reset never unlinked the student's booking; if the booking was never
 * linked (or is linked to nothing), this links it to this same row — the
 * statement only fills a NULL link, so it can never conflict with the
 * field's unique index.
 *
 * One transaction: session shared lock → attendee row lock → re-read, so a
 * re-check-in racing a void, a second desk or a correction serializes, and
 * the loser sees the winner's result.
 */
export async function recheckInAttendee(
  db: Db,
  params: { centerId: string; attendeeId: string; recordedBy: string },
  // W8d (D-W18): `onBehalfOfUserId` only on an assistant's re-check-in in a workspace.
  // AA5: `arrivedLate` as in `createAttendance` — a backdated session only.
  options: { now?: Date; onBehalfOfUserId?: string | null; arrivedLate?: boolean } = {},
): Promise<RecheckInResult> {
  const now = options.now ?? new Date();
  return runInTransaction(db, async (tx): Promise<RecheckInResult> => {
    const current = await tx.sessionAttendee.findFirst({
      where: { centerId: params.centerId, id: params.attendeeId },
    });
    if (!current || !current.studentProfileId) return { ok: false, error: "notFound" };

    const gate = await ensureSessionOpenOrAutoClose(tx, current.sessionId, params.centerId, now);
    if (gate.status === "missing") return { ok: false, error: "notFound" };
    if (gate.status === "refused") return { ok: false, error: gate.reason };
    // U5: re-checking in a "Not arrived" student is a check-in too.
    if (await branchPauseRefusal(tx, params.centerId, { whilePausedToday: true, now })) {
      return { ok: false, error: "branchPaused" };
    }

    await lockAttendeeRow(tx, current.id, params.centerId);
    const attendee = await tx.sessionAttendee.findUniqueOrThrow({ where: { id: current.id } });
    if (attendee.attendanceStatus !== "ABSENT") return { ok: false, error: "alreadyCheckedIn" };

    const status = arrivalStatus(gate.session, now, gate.timeZone, options.arrivedLate);
    const result = await applyAttendanceChange(tx, {
      centerId: params.centerId,
      attendee: { ...attendee, studentProfileId: current.studentProfileId },
      toStatus: status,
      changedBy: params.recordedBy,
      reason: null,
      trigger: "attendance.recheckIn",
      now,
      onBehalfOfUserId: options.onBehalfOfUserId ?? null,
    });
    await tx.$executeRaw`
      UPDATE "SessionBooking" b
      SET "sessionAttendeeId" = ${attendee.id}
      FROM "StudentProfile" sp
      WHERE sp."id" = ${current.studentProfileId} AND sp."centerId" = ${params.centerId}
        AND b."centerId" = ${params.centerId} AND b."sessionId" = ${attendee.sessionId}
        AND b."studentId" = sp."userId" AND b."status" = 'CONFIRMED'
        AND b."sessionAttendeeId" IS NULL`;
    return { ok: true, attendee: result.attendee, change: result.change };
  });
}

/**
 * How many of a student's most recent sessions *in this class*, counting
 * backwards from (and including) `uptoDate`, were marked ABSENT with no
 * PRESENT/LATE break in between (spec §7 acceptance criterion 13). With the
 * three statuses (R1) every non-ABSENT mark breaks the streak. A drop-in's
 * ABSENT row (T5, lib/attendance-rules.ts) is no absence and no attendance
 * either — it is skipped, neither counted nor breaking the streak.
 * Capped at 50 rows — a real "in a row" alert never needs more, and this
 * keeps the query bounded without an unnecessary second round-trip to count.
 */
export async function consecutiveAbsenceCount(
  db: Db,
  centerId: string,
  classGroupId: string,
  studentProfileId: string,
  uptoDate: Date,
  /**
   * SEC-62 — the data-visibility window floor for a centre-side reader
   * (`scoped(ctx).attendees.absenceStreak` passes it): the streak counts back
   * no further than the window. `null`/omitted = unbounded (teacher portal).
   */
  fromDate: Date | null = null,
): Promise<number> {
  // Z4 (D-Z04): the streak counts only the enrolment's current period — the
  // sessions from its `activeSince` on. A rejoin starts a fresh streak;
  // absences from before the gap stay on record but are not "in a row" with the
  // new ones. The rule is `absencesInARow`, the Follow up page's too (ADD3).
  const [enrolment, settings] = await Promise.all([
    db.enrollment.findFirst({
      where: { centerId, classGroupId, studentProfileId },
      select: { activeSince: true },
    }),
    db.centerSettings.findUnique({ where: { centerId }, select: { timezone: true } }),
  ]);
  // ADD5 (D-ADD5-8): they came and were not let in — neither absent nor present here.
  const rows = await db.sessionAttendee.findMany({
    where: {
      centerId,
      studentProfileId,
      notLetIn: null,
      session: { classGroupId, date: { lte: uptoDate, ...(fromDate ? { gte: fromDate } : {}) } },
      ...EXCLUDE_DROP_IN_NO_SHOWS,
    },
    orderBy: [{ session: { date: "desc" } }, { session: { startTime: "desc" } }],
    select: { attendanceStatus: true, session: { select: { date: true, startTime: true, timezone: true } } },
    take: 50,
  });
  return absencesInARow(rows, enrolment?.activeSince ?? null, settings?.timezone ?? DEFAULT_TIMEZONE);
}
