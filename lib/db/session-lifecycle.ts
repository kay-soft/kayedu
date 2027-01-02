import { Prisma } from "@prisma/client";
import type {
  AttendanceStatus,
  PrismaClient,
  Session,
  SessionCloseMode,
  SessionKind,
  SessionStatus,
  ShareType,
} from "@prisma/client";
// Relative imports on purpose: `npm run check:session-lifecycle` (and every
// other gate/seed that writes attendance or money) exercises this module
// directly, outside the Next.js runtime — the same reason lib/db/payments.ts
// and lib/db/attendance.ts are written this way (docs/02 §5).
import {
  DEFAULT_TIMEZONE,
  dateKey,
  endOfSessionDay,
  isSessionDayOver,
  centreTimeZone as safeZone,
  parseTimeToMinutes,
  sessionOpenDay,
  todayInTimezone,
  zonedClock,
} from "../scheduling.ts";
import { expectedEnrolmentWhere, sessionStartsAt } from "../expected-at.ts";
import { writeAuditRow } from "./audit-row.ts";
import { notifyChildrenAbsent } from "./parent-notices.ts";
import { notifyRequiredEntryClosed, stampNotLetIn } from "./required-entry.ts";
import { localPersonName, type PersonNameValues } from "../person-name.ts";
import { CUT_CHANGED_REASON } from "../session-hours.ts";
import { isOptionalSession } from "../session-kinds.ts";

/**
 * Session lifecycle (R2, docs/00-master-product-spec.md §5.1 "Session
 * lifecycle", docs/02-architecture.md §11). **The single owner of the
 * closed-session rule** — nothing else decides whether a session still
 * accepts a write.
 *
 * - A session is **closed** once `closedAt` is set (MANUAL: staff pressed
 *   "End session"), or once its calendar day has ended in the centre's
 *   timezone (AUTO). A closed session is an immutable record: no attendance,
 *   payment, void, refund, cancel, reschedule or cut override is accepted.
 *   There is no reopen path anywhere.
 * - There is no cron. The end-of-day close happens **lazily**: the next
 *   read or write that touches the session stamps `closedAt`/`closeMode:
 *   AUTO`/`status: COMPLETED` and materializes enrolled no-shows as ABSENT
 *   (`materializeAbsences`) in the same transaction. A write that triggered
 *   it is then refused — the close commits, the write does not happen.
 * - CANCELLED and rescheduled sessions are terminal states of their own: they
 *   refuse every new write, void and refund included (M15's guard, extended by
 *   SEC-2b D-07 — a cancel or reschedule is refused while the session holds an
 *   active payment, so nothing is left there to undo), and since SEC-2b they
 *   **also close at the end of their day** like any other session (`closedAt`
 *   stamped, `status` kept, no absences — the class did not meet), so their
 *   record locks with the day.
 * - "The end of the day" is the session's **own frozen timezone**
 *   (`Session.timezone`, set at creation — SEC-2b D-14), so editing the
 *   centre's timezone never reopens, or closes early, a session already made.
 * - **A backdated session** (AA5, D-AA5-2 — staff added it after its own date,
 *   `Session.backdatedAt`) is open on the day it was **added**: it closes when
 *   staff end it, or at the end of that day. `sessionOpenDay`
 *   (lib/scheduling.ts) is the one place that says so; every rule here asks it.
 *
 * Every write path calls `ensureSessionOpenOrAutoClose` first:
 * `changeAttendanceStatus`/`updateAttendanceStatus` (lib/db/attendance.ts),
 * `recordPayment`/`voidPayment` (lib/db/payments.ts),
 * `refundPayment` (lib/db/refunds.ts), `cancelSession`/`rescheduleSession`/
 * `updateSessionShareOverride` (lib/db/sessions.ts), `changeSessionHours`
 * (lib/db/session-hours.ts). `createAttendance`
 * makes the same decision with the same helpers, then inserts in one
 * statement that is atomic with the closure check. Settlement creation
 * (lib/db/settlements.ts) uses `closeSessionIfDayOver`/`closeEndedSessionsInRange`
 * the other way round — it requires closure rather than refusing it.
 *
 * `historicalBackfill: true` is a narrow escape hatch for **scripts only**
 * (prisma/seed.ts and the `check:*` gates write history against past-dated
 * sessions): it skips the closure check and the lazy close, never the
 * cancelled/rescheduled refusal. `npm run check:session-lifecycle` asserts
 * statically that no file under `app/` ever passes it.
 */

type Db = PrismaClient | Prisma.TransactionClient;

/** `recordedBy` on ABSENT rows the close materializes — no human recorded them. */
export const SYSTEM_ACTOR_ID = "system";

export type SessionClosedReason = "sessionCancelled" | "sessionRescheduled" | "sessionClosed";

/**
 * What `SessionClosedError` can carry: the session's own state, or (U5)
 * `branchPaused` — not a state of the session but of its branch: a platform
 * admin's pause covers today, so `createAttendance` refuses every check-in
 * (lib/db/branch-pauses.ts). The session gate below never returns it. UP2:
 * nor `studentInactive`, a student the branch has deactivated.
 */
export type CheckInRefusalReason = SessionClosedReason | "branchPaused" | "studentInactive";

/**
 * Thrown by the attendance write path when a session no longer accepts a
 * write: CANCELLED, already rescheduled (M15), or closed (R2). The M15 class,
 * moved here and extended with `sessionClosed` — there is exactly one
 * closed-session error in the codebase. A thrown error rather than a result
 * union so the legacy-shaped `createAttendance`/`updateAttendanceStatus`
 * keep returning a plain `SessionAttendee` (the same shape `PermissionError`
 * uses in lib/auth/permissions.ts); the money functions return the same
 * reasons as `{ ok: false, error }` instead.
 */
export class SessionClosedError extends Error {
  reason: CheckInRefusalReason;

  constructor(reason: CheckInRefusalReason) {
    super(`Session is ${reason}.`);
    this.name = "SessionClosedError";
    this.reason = reason;
  }
}

/**
 * Options every guarded write accepts. `now` is the injectable clock (the
 * gate tests the end-of-day edge with it). `historicalBackfill` — scripts
 * only, see the module comment.
 */
export type SessionWriteOptions = {
  now?: Date;
  historicalBackfill?: true;
  /**
   * W8d (D-W18, D-W41): the teacher an assistant acted for, stamped on every
   * audit row the write produces (`AuditLog.onBehalfOfUserId`). Set only by
   * lib/db/workspace-attendance.ts on an assistant's write; absent (null) on
   * every other caller's, so a branch write is exactly as before.
   */
  onBehalfOfUserId?: string | null;
};

/**
 * The acquire/run budget for every session write transaction — the ones this
 * module opens itself and the money transactions the Server Actions open
 * around `recordPayment`/`voidPayment`/`refundPayment`/settlements. A rush of
 * check-ins queues for pooled connections (docs/02 §14); Prisma's 2-second
 * default acquire wait (`maxWait`) turns that queue into failed check-ins
 * long before the database is actually struggling, and the R2 closure guard
 * (a row lock per write) makes each transaction a little longer than before.
 */
export const WRITE_TRANSACTION_OPTIONS = { maxWait: 10_000, timeout: 20_000 } as const;

/** Runs `fn` in a transaction — or inside the caller's, when given one. */
export async function runInTransaction<T>(
  db: Db,
  fn: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  if ("$transaction" in db) return (db as PrismaClient).$transaction(fn, WRITE_TRANSACTION_OPTIONS);
  return fn(db);
}

/**
 * The centre's configured timezone (`CenterSettings.timezone`) — the centre's
 * "today" for lists and for new sessions. A session's own lifecycle reads the
 * timezone frozen on it instead (`sessionTimeZone`, D-14).
 */
export async function centerTimeZone(db: Db, centerId: string): Promise<string> {
  const settings = await db.centerSettings.findUnique({
    where: { centerId },
    select: { timezone: true },
  });
  return settings?.timezone ?? DEFAULT_TIMEZONE;
}

/**
 * The timezone a session's lifecycle runs in: its own frozen one (D-14), else
 * — only for a row selected without it — the centre's.
 */
export function sessionTimeZone(
  session: { timezone?: string | null },
  centreZone: string | null | undefined,
): string {
  return safeZone({ timezone: session.timezone ?? centreZone });
}

/**
 * Closed = `closedAt` set, or the session's day has ended in its own frozen
 * timezone (it will be stamped AUTO on its next touch). Since SEC-2b (D-07)
 * that holds for CANCELLED and rescheduled sessions too.
 */
export function isSessionClosed(
  session: {
    closedAt: Date | null;
    date: Date;
    backdatedAt?: Date | null;
    timezone?: string | null;
  },
  now: Date,
  centreZone: string,
): boolean {
  if (session.closedAt) return true;
  const timeZone = sessionTimeZone(session, centreZone);
  return isSessionDayOver(sessionOpenDay(session, timeZone), now, timeZone);
}

/**
 * Everything the closure guard — and the check-in and payment paths right
 * behind it — read about a session: the session's own columns, its class's
 * late threshold and cut, and the centre's timezone and default threshold.
 * One joined row, one round trip (`loadGateSession`); Prisma's nested
 * `select` would split this into four queries, and on the reception desk's
 * hot path every round trip is felt (docs/02 §14, `check:performance`).
 */
export type GateSession = {
  id: string;
  centerId: string;
  /** Null for a one-time session (R5) — every `class*` column below is then null too. */
  classGroupId: string | null;
  /** Y16 (D-Y16) — a REVISION writes no Absent at close. */
  kind: SessionKind;
  teacherId: string;
  date: Date;
  /** AA5 — when staff added it after its own date; null for every other session. */
  backdatedAt: Date | null;
  startTime: string;
  endTime: string;
  status: SessionStatus;
  rescheduledToId: string | null;
  closedAt: Date | null;
  closedBy: string | null;
  closeMode: SessionCloseMode | null;
  priceSnapshot: number;
  centerShareType: ShareType | null;
  centerShareValue: number | null;
  classLateThresholdMinutes: number | null;
  classCenterShareType: ShareType | null;
  classCenterShareValue: number | null;
  /** The session's own frozen timezone (D-14); the centre's only for a legacy null. */
  timezone: string | null;
  defaultLateThreshold: number | null;
};

const GATE_COLUMNS = Prisma.sql`s."id", s."centerId", s."classGroupId", s."kind", s."teacherId", s."date",
  s."backdatedAt", s."startTime", s."endTime", s."status", s."rescheduledToId", s."closedAt", s."closedBy",
  s."closeMode", s."priceSnapshot", s."centerShareType", s."centerShareValue",
  cg."lateThresholdMinutes" AS "classLateThresholdMinutes",
  cg."centerShareType" AS "classCenterShareType",
  cg."centerShareValue" AS "classCenterShareValue",
  COALESCE(s."timezone", cs."timezone") AS "timezone", cs."defaultLateThreshold"`;

// LEFT JOIN since R5: a one-time session has no class, and an inner join
// would make it look "missing" to every write path. Its late threshold then
// falls back to the centre's default (`resolveLateThreshold`) and its cut is
// its own (`recordPayment`).
const GATE_FROM = Prisma.sql`"Session" s
  LEFT JOIN "ClassGroup" cg ON cg."id" = s."classGroupId"
  LEFT JOIN "CenterSettings" cs ON cs."centerId" = s."centerId"`;

/** One session's `GateSession` row, scoped to `centerId` — unlocked. */
export async function loadGateSession(
  db: Db,
  centerId: string,
  sessionId: string,
): Promise<GateSession | null> {
  const rows = await db.$queryRaw<GateSession[]>`
    SELECT ${GATE_COLUMNS} FROM ${GATE_FROM}
    WHERE s."id" = ${sessionId} AND s."centerId" = ${centerId}`;
  return rows[0] ?? null;
}

/** The `GateSession` of a roster row's session, scoped to `centerId` — unlocked. */
export async function loadGateSessionForAttendee(
  db: Db,
  centerId: string,
  attendeeId: string,
): Promise<GateSession | null> {
  const rows = await db.$queryRaw<GateSession[]>`
    SELECT ${GATE_COLUMNS}
    FROM "SessionAttendee" a
    JOIN "Session" s ON s."id" = a."sessionId"
    LEFT JOIN "ClassGroup" cg ON cg."id" = s."classGroupId"
    LEFT JOIN "CenterSettings" cs ON cs."centerId" = s."centerId"
    WHERE a."id" = ${attendeeId} AND a."centerId" = ${centerId} AND s."centerId" = ${centerId}`;
  return rows[0] ?? null;
}

export type SessionGate =
  | { status: "open"; session: GateSession; timeZone: string }
  | { status: "missing" }
  | { status: "refused"; reason: SessionClosedReason; autoClosed: boolean };

export function gateTimeZone(session: GateSession): string {
  return safeZone({ timezone: session.timezone });
}

/**
 * Row-locks the session so a close and a write on the same session
 * serialize — whichever commits second sees the other's effect:
 *
 * - `"share"` (`FOR SHARE`) — an ordinary write (check-in, correction,
 *   payment, void, refund). Writers share it, so a rush of check-ins on one
 *   session still runs concurrently (`npm run check:performance`); it only
 *   conflicts with an exclusive lock.
 * - `"update"` (`FOR UPDATE`) — closing the session, or a write that changes
 *   the session row itself (cancel, reschedule, cut override). It waits for
 *   every in-flight writer to commit, and every writer that arrives after it
 *   waits for it and then sees `closedAt`.
 *
 * A no-op outside a transaction, which is why every caller goes through
 * `runInTransaction` (or the caller's own transaction) first.
 */
async function lockAndLoadSession(
  tx: Db,
  centerId: string,
  sessionId: string,
  mode: "share" | "update",
  peeked?: GateSession,
): Promise<GateSession | null> {
  type LockedRow = {
    status: SessionStatus;
    rescheduledToId: string | null;
    closedAt: Date | null;
    closedBy: string | null;
    closeMode: SessionCloseMode | null;
  };
  // The lock query itself returns the columns a concurrent write can change,
  // so a session already read moments earlier needs no third round trip.
  const rows =
    mode === "share"
      ? await tx.$queryRaw<LockedRow[]>`SELECT "status", "rescheduledToId", "closedAt", "closedBy", "closeMode" FROM "Session" WHERE "id" = ${sessionId} AND "centerId" = ${centerId} FOR SHARE`
      : await tx.$queryRaw<LockedRow[]>`SELECT "status", "rescheduledToId", "closedAt", "closedBy", "closeMode" FROM "Session" WHERE "id" = ${sessionId} AND "centerId" = ${centerId} FOR UPDATE`;
  const locked = rows[0];
  if (!locked) return null;
  const base = peeked ?? (await loadGateSession(tx, centerId, sessionId));
  if (!base) return null;
  return { ...base, ...locked };
}

/**
 * `SELECT … FOR UPDATE` on one roster row. Taken after the session's shared
 * lock by `changeAttendanceStatus`, `recordPayment`, `recheckInAttendee` and
 * (T5) `voidPayment`/`refundPayment` — before their payment-row lock, so the
 * order is always session → attendee → payment — so two writes on the
 * same student serialize (no payment slips in for a student being switched
 * to Absent; no second active payment) while different students in the same
 * session still proceed concurrently.
 *
 * **Two statements, on purpose (SEC-05).** Under READ COMMITTED a statement's
 * snapshot is taken when it *starts*: a waiter blocked on this row lock used
 * to evaluate "is there an active payment?" against the state from before the
 * first desk committed (that desk only INSERTs a payment and never updates
 * this row, so Postgres had nothing to re-check). The lock is taken first, and
 * the payment fact is read by a **fresh statement** once it is held — it sees
 * every commit made while waiting. The partial unique index
 * `Payment_one_active_per_attendee` is the database's backstop behind it.
 *
 * Scoped by `centerId` in the SQL itself (SEC-63, tenant rule 1): an attendee
 * of another centre locks nothing and returns null, even if a caller ever
 * forgot to pre-scope the id.
 */
export async function lockAttendeeRow(
  tx: Db,
  attendeeId: string,
  centerId: string,
): Promise<{
  attendanceStatus: AttendanceStatus;
  /** Whose row it is: a student's, or — ADD8 — a fast name's. Exactly one is set. */
  studentProfileId: string | null;
  fastNameId: string | null;
  /** A payment neither voided nor refunded (T5 — a refund frees the slot, like a void). */
  hasActivePayment: boolean;
  /**
   * The session's `priceSnapshot`, read by the same fresh statement — the
   * price a payment freezes. A class price edit reprices open sessions under
   * the session's exclusive lock (SYS, `repriceClassSessions`), and the
   * caller already holds the session's shared lock here, so this is the
   * price as of the payment, never one read before a concurrent reprice.
   */
  sessionPrice: number;
  /**
   * AA6 — the session's own cut and its class's, read by the same fresh
   * statement. A cut change holds the session's exclusive lock while it
   * re-records what was already paid (`changeSessionHours`), so a payment that
   * waited behind it must freeze the new cut, never the one it peeked at.
   */
  centerShareType: ShareType | null;
  centerShareValue: number | null;
  classCenterShareType: ShareType | null;
  classCenterShareValue: number | null;
} | null> {
  const locked = await tx.$queryRaw<
    { attendanceStatus: AttendanceStatus; studentProfileId: string | null; fastNameId: string | null }[]
  >`SELECT a."attendanceStatus", a."studentProfileId", a."fastNameId"
    FROM "SessionAttendee" a
    WHERE a."id" = ${attendeeId} AND a."centerId" = ${centerId}
    FOR UPDATE OF a`;
  const row = locked[0];
  if (!row) return null;
  // A NEW statement, after the lock is held (see above).
  const active = await tx.$queryRaw<
    {
      hasActivePayment: boolean;
      sessionPrice: number;
      centerShareType: ShareType | null;
      centerShareValue: number | null;
      classCenterShareType: ShareType | null;
      classCenterShareValue: number | null;
    }[]
  >`
    SELECT EXISTS (
      SELECT 1 FROM "Payment" p
      WHERE p."sessionAttendeeId" = ${attendeeId} AND p."centerId" = ${centerId}
        AND p."voided" = false AND p."refunded" = false
    ) AS "hasActivePayment",
    s."priceSnapshot" AS "sessionPrice", s."centerShareType", s."centerShareValue",
    cg."centerShareType" AS "classCenterShareType", cg."centerShareValue" AS "classCenterShareValue"
    FROM "SessionAttendee" a
    JOIN "Session" s ON s."id" = a."sessionId"
    LEFT JOIN "ClassGroup" cg ON cg."id" = s."classGroupId"
    WHERE a."id" = ${attendeeId} AND a."centerId" = ${centerId}`;
  const fresh = active[0];
  return {
    ...row,
    hasActivePayment: Boolean(fresh?.hasActivePayment),
    sessionPrice: Number(fresh?.sessionPrice ?? 0),
    centerShareType: fresh?.centerShareType ?? null,
    centerShareValue: fresh?.centerShareValue ?? null,
    classCenterShareType: fresh?.classCenterShareType ?? null,
    classCenterShareValue: fresh?.classCenterShareValue ?? null,
  };
}

/**
 * The closure guard every write path calls first (R2). Must run inside the
 * write's own transaction.
 *
 * - `allowTerminal` — for a caller that handles a CANCELLED or rescheduled
 *   session itself: cancel, reschedule, the cut override and room edits
 *   (which report `alreadyCancelled`/`alreadyRescheduled`), settlement
 *   creation and the read path's lazy close. **Void and refund no longer pass
 *   it (SEC-2b, D-07):** a cancel or reschedule is refused while the session
 *   holds active money, so a terminal session has nothing to undo and refuses
 *   them like every other write.
 * - `exclusive` — the caller is about to update the session row itself
 *   (cancel/reschedule/cut override), so it takes the exclusive lock up front
 *   rather than upgrading a shared one (two upgraders deadlock).
 * - A session whose day has ended but has no `closedAt` is closed right here
 *   (AUTO, with absences materialized) and the write is refused. The close is
 *   returned as a value, not thrown, so the caller's transaction commits it.
 *   Whether that is due is decided from one unlocked read and the single
 *   `now`, *before* locking, so the guard knows up front which lock to take —
 *   the day being over is monotonic, so the decision cannot go stale.
 */
export async function ensureSessionOpenOrAutoClose(
  tx: Db,
  sessionId: string,
  centerId: string,
  now: Date = new Date(),
  options: {
    allowTerminal?: boolean;
    historicalBackfill?: true;
    exclusive?: boolean;
    /**
     * The session as the caller already read it (`loadGateSession`),
     * unlocked — saves a round trip. Only the columns a concurrent write can
     * change are trusted, and those are re-read by the lock query itself.
     */
    peeked?: GateSession;
  } = {},
): Promise<SessionGate> {
  const peek = options.peeked ?? (await loadGateSession(tx, centerId, sessionId));
  if (!peek || peek.id !== sessionId || peek.centerId !== centerId) return { status: "missing" };

  const timeZone = gateTimeZone(peek);
  // SEC-2b (D-07): a terminal session closes at the end of its day too.
  const dueForAutoClose =
    !options.historicalBackfill &&
    !peek.closedAt &&
    isSessionDayOver(sessionOpenDay(peek, timeZone), now, timeZone);

  const session = await lockAndLoadSession(
    tx,
    centerId,
    sessionId,
    dueForAutoClose || options.exclusive ? "update" : "share",
    peek,
  );
  if (!session) return { status: "missing" };

  if (!options.allowTerminal) {
    if (session.status === "CANCELLED") {
      return { status: "refused", reason: "sessionCancelled", autoClosed: false };
    }
    if (session.rescheduledToId) {
      return { status: "refused", reason: "sessionRescheduled", autoClosed: false };
    }
  }

  if (options.historicalBackfill) return { status: "open", session, timeZone };

  if (session.closedAt) return { status: "refused", reason: "sessionClosed", autoClosed: false };

  if (dueForAutoClose) {
    const { closed } = await closeLockedSession(tx, session, {
      mode: "AUTO",
      closedBy: null,
      closedAt: endOfSessionDay(sessionOpenDay(session, timeZone), timeZone),
    });
    return { status: "refused", reason: "sessionClosed", autoClosed: closed };
  }

  // A terminal session still inside its day reaches here only for an
  // `allowTerminal` caller, which reports the terminal state itself.
  return { status: "open", session, timeZone };
}

/**
 * Every student **expected** at the session (Z4, D-Z04: an ACTIVE enrolment
 * whose `activeSince` ≤ the session's start — `lib/expected-at.ts`, the one
 * rule) with no roster row gets an ABSENT row (`isDropIn: false`,
 * `enrollmentId` set, `recordedBy: "system"`). Idempotent:
 * `createMany({ skipDuplicates: true })` against the
 * `(sessionId, studentProfileId)` unique index, so closing twice — or two
 * closes racing — never duplicates a row. A student who enrolled after the
 * session started, or whose enrolment has ended, is not absent from it.
 * A student never enrolled and never checked in gets nothing — which is
 * everyone at a one-time session (R5): it has no class, so nobody is enrolled
 * and nobody is marked absent.
 */
export async function materializeAbsences(
  tx: Db,
  session: { id: string; centerId: string; classGroupId: string | null; kind: SessionKind; date: Date; startTime: string },
  recordedAt: Date,
  timeZone: string,
): Promise<number> {
  if (session.classGroupId === null) return 0;
  // Y16 (D-Y16): a revision is optional — enrolled students are not expected,
  // so nobody is marked Absent from one (and it never feeds an absence streak).
  if (isOptionalSession(session)) return 0;
  const enrollments = await tx.enrollment.findMany({
    where: {
      centerId: session.centerId,
      classGroupId: session.classGroupId,
      ...expectedEnrolmentWhere(sessionStartsAt(session, timeZone)),
    },
    select: { id: true, studentProfileId: true },
  });
  if (enrollments.length === 0) return 0;

  const absent: AttendanceStatus = "ABSENT";
  const result = await tx.sessionAttendee.createMany({
    data: enrollments.map((enrollment) => ({
      centerId: session.centerId,
      sessionId: session.id,
      studentProfileId: enrollment.studentProfileId,
      enrollmentId: enrollment.id,
      isDropIn: false,
      attendanceStatus: absent,
      recordedBy: SYSTEM_ACTOR_ID,
      recordedAt,
    })),
    skipDuplicates: true,
  });
  return result.count;
}

/**
 * Stamps the close and materializes absences, on a session row the caller
 * already holds the lock for. `updateMany … where closedAt: null` makes the
 * stamp itself idempotent; returns whether this call was the one that closed it.
 *
 * A CANCELLED or rescheduled session (SEC-2b, D-07) keeps its status and gets
 * no absences — the class never met in that slot; `closedAt` only locks it.
 *
 * ADD2 (D-ADD2-4): the parents of whoever was absent are told here, in the same
 * transaction — by hand or at the end of the day, a session closes once. ADD5
 * (D-ADD5-8, -9): so is the teacher, when something was required to enter.
 */
async function closeLockedSession(
  tx: Db,
  session: GateSession,
  params: { mode: SessionCloseMode; closedBy: string | null; closedAt: Date },
): Promise<{ closed: boolean; absentCreated: number }> {
  const completed: SessionStatus = "COMPLETED";
  const terminal = session.status === "CANCELLED" || Boolean(session.rescheduledToId);
  const stamped = await tx.session.updateMany({
    where: { id: session.id, centerId: session.centerId, closedAt: null },
    data: {
      closedAt: params.closedAt,
      closedBy: params.closedBy,
      closeMode: params.mode,
      ...(terminal ? {} : { status: completed }),
    },
  });
  if (stamped.count === 0) return { closed: false, absentCreated: 0 };

  const absentCreated = terminal
    ? 0
    : await materializeAbsences(tx, session, params.closedAt, gateTimeZone(session));
  if (!terminal) {
    // ADD5 (D-ADD5-8): who of them came and was not let in — before the parents are told.
    await stampNotLetIn(tx, session);
    await notifyChildrenAbsent(tx, session, gateTimeZone(session));
    await notifyRequiredEntryClosed(tx as Prisma.TransactionClient, session, params.closedAt);
  }

  // A MANUAL close is audited by the Server Action that performed it
  // (`endSessionAction`, the docs/02 §7 shape). An AUTO close has no action
  // and no human actor, so its `session.close` row is written here, in the
  // same transaction, with `actorUserId: null`.
  if (params.mode === "AUTO") {
    await writeAuditRow(tx, {
      centerId: session.centerId,
      actorUserId: null,
      action: "session.close",
      entityType: "Session",
      entityId: session.id,
      before: { status: session.status, closedAt: null },
      after: {
        status: terminal ? session.status : completed,
        closeMode: "AUTO",
        closedAt: params.closedAt,
        absentCreated,
      },
    });
  }
  return { closed: true, absentCreated };
}

export type CloseSessionResult =
  | { ok: true; session: Session; absentCreated: number }
  | {
      ok: false;
      error: "notFound" | "sessionCancelled" | "sessionRescheduled" | "alreadyClosed" | "notStarted";
    };

/**
 * "End session" (R2) — a MANUAL close by staff. Refuses a CANCELLED or
 * rescheduled session, an already-closed one, and one that has not started
 * yet (closing is irreversible, and a session closed before it began would
 * mark every enrolled student absent from a class that never ran). A session
 * whose day already ended closes AUTO here instead — it was due anyway — and
 * reports `alreadyClosed`. The caller audits `session.close`.
 */
export async function closeSession(
  db: Db,
  centerId: string,
  sessionId: string,
  params: { closedBy: string; now?: Date },
): Promise<CloseSessionResult> {
  const now = params.now ?? new Date();
  return runInTransaction(db, async (tx) => {
    const session = await lockAndLoadSession(tx, centerId, sessionId, "update");
    if (!session) return { ok: false, error: "notFound" };
    if (session.status === "CANCELLED") return { ok: false, error: "sessionCancelled" };
    if (session.rescheduledToId) return { ok: false, error: "sessionRescheduled" };
    if (session.closedAt) return { ok: false, error: "alreadyClosed" };

    const timeZone = gateTimeZone(session);
    const openDay = sessionOpenDay(session, timeZone);
    if (isSessionDayOver(openDay, now, timeZone)) {
      await closeLockedSession(tx, session, {
        mode: "AUTO",
        closedBy: null,
        closedAt: endOfSessionDay(openDay, timeZone),
      });
      return { ok: false, error: "alreadyClosed" };
    }

    const clock = zonedClock(now, timeZone);
    const beforeDay = clock.dayKey < dateKey(session.date);
    // A backdated session's start is days behind, whatever the hour now.
    const beforeStart = !session.backdatedAt && clock.minutes < parseTimeToMinutes(session.startTime);
    if (beforeDay || beforeStart) {
      return { ok: false, error: "notStarted" };
    }

    const { absentCreated } = await closeLockedSession(tx, session, {
      mode: "MANUAL",
      closedBy: params.closedBy,
      closedAt: now,
    });
    const closed = await tx.session.findUniqueOrThrow({ where: { id: session.id } });
    return { ok: true, session: closed, absentCreated };
  });
}

/**
 * The lazy close for a **read** path (session detail, print, receipt): if
 * this one session's day has ended and nobody closed it, close it now.
 * Returns true when this call closed it.
 */
export async function closeSessionIfDayOver(
  db: Db,
  centerId: string,
  sessionId: string,
  now: Date = new Date(),
): Promise<boolean> {
  return runInTransaction(db, async (tx) => {
    const gate = await ensureSessionOpenOrAutoClose(tx, sessionId, centerId, now, {
      allowTerminal: true,
    });
    return gate.status === "refused" && gate.autoClosed;
  });
}

const ENDED_SWEEP_LIMIT = 200;

/**
 * The zone whose calendar day is furthest ahead (UTC+14). No session's day can
 * be over unless its date is before *this* zone's today, so it bounds the
 * candidate query without knowing each session's frozen timezone up front.
 */
const FURTHEST_AHEAD_TIMEZONE = "Pacific/Kiritimati";

export type EndedSessionScope = { from?: Date; to?: Date; teacherId?: string; classGroupId?: string };

/**
 * Every un-closed session of this centre whose day has ended **in its own
 * frozen timezone** (D-14; a backdated one's is the day it was added, AA5) —
 * CANCELLED and rescheduled ones included (D-07) — oldest first, optionally narrowed to an inclusive date range, a teacher or a
 * class. One indexed query; whether a day is over is decided by
 * `isSessionDayOver` (lib/scheduling.ts), the one owner of "today".
 */
export async function sessionsDueForAutoClose(
  db: Db,
  centerId: string,
  now: Date,
  scope: EndedSessionScope = {},
  take: number = ENDED_SWEEP_LIMIT,
): Promise<string[]> {
  const dateFilter: Prisma.DateTimeFilter = { lt: todayInTimezone(FURTHEST_AHEAD_TIMEZONE, now) };
  if (scope.from) dateFilter.gte = scope.from;
  if (scope.to) dateFilter.lte = scope.to;
  const candidates = await db.session.findMany({
    where: {
      centerId,
      closedAt: null,
      date: dateFilter,
      ...(scope.teacherId ? { teacherId: scope.teacherId } : {}),
      ...(scope.classGroupId ? { classGroupId: scope.classGroupId } : {}),
    },
    select: { id: true, date: true, backdatedAt: true, timezone: true },
    orderBy: { date: "asc" },
    take,
  });
  if (candidates.length === 0) return [];
  const centreZone = candidates.some((row) => !row.timezone)
    ? await centerTimeZone(db, centerId)
    : DEFAULT_TIMEZONE;
  return candidates
    .filter((row) => {
      const timeZone = sessionTimeZone(row, centreZone);
      return isSessionDayOver(sessionOpenDay(row, timeZone), now, timeZone);
    })
    .map((row) => row.id);
}

/**
 * The lazy close for list/dashboard reads: every un-closed session of this
 * centre whose day has ended (optionally narrowed to a date range and/or one
 * teacher) is closed AUTO, each in its own short transaction. One indexed
 * query when there is nothing to close — which, after the first touch of the
 * day, is the normal case. Bounded per call.
 */
export async function closeEndedSessions(
  db: PrismaClient,
  centerId: string,
  now: Date = new Date(),
  scope: EndedSessionScope = {},
): Promise<number> {
  let closed = 0;
  for (const id of await sessionsDueForAutoClose(db, centerId, now, scope)) {
    if (await closeSessionIfDayOver(db, centerId, id, now)) closed++;
  }
  return closed;
}

// ── Receipt data (R2: closed time/mode + "Changes during session") ─────────

// Z12 (D-Z12): a name pair (English + Arabic), shown through `displayName`.
type PersonName = PersonNameValues;

export type SessionAttendanceChangeRow = {
  id: string;
  studentProfileId: string;
  studentName: PersonName;
  fromStatus: AttendanceStatus;
  toStatus: AttendanceStatus;
  changedAt: Date;
  changedBy: string;
  changedByName: PersonName | null;
  reason: string | null;
  voidedPaymentId: string | null;
  /** T5 — the refunded payment that caused this reset (a refund, not a void). */
  refundedPaymentId: string | null;
};

/** Staff names at this centre: the local `Membership` name over the global one (CLAUDE.md rule 4). */
async function staffNames(db: Db, centerId: string, userIds: string[]): Promise<Map<string, PersonName>> {
  if (userIds.length === 0) return new Map();
  const [users, memberships] = await Promise.all([
    db.user.findMany({
      where: { id: { in: userIds } },
      select: { id: true, firstName: true, lastName: true, firstNameAr: true, lastNameAr: true },
    }),
    db.membership.findMany({
      where: { centerId, userId: { in: userIds } },
      select: { userId: true, firstName: true, lastName: true, firstNameAr: true, lastNameAr: true },
    }),
  ]);
  const membershipByUserId = new Map(memberships.map((m) => [m.userId, m]));
  return new Map(
    users.map((user) => {
      const membership = membershipByUserId.get(user.id);
      return [
        user.id,
        localPersonName(membership, user),
      ];
    }),
  );
}

/**
 * Every live-session status change on this session, oldest first. Names
 * resolve the same way every other screen resolves them (CLAUDE.md rule 4):
 * the student's centre-local name over their global default, and the actor's
 * centre-local `Membership` name over theirs. The receipt reads it through
 * `sessionChangeLog` below.
 */
export async function listSessionAttendanceChanges(
  db: Db,
  centerId: string,
  sessionId: string,
): Promise<SessionAttendanceChangeRow[]> {
  const rows = await db.sessionAttendanceChange.findMany({
    where: { centerId, sessionId },
    orderBy: [{ changedAt: "asc" }, { id: "asc" }],
    include: { studentProfile: { include: { user: true } } },
  });
  if (rows.length === 0) return [];

  const names = await staffNames(db, centerId, [...new Set(rows.map((row) => row.changedBy))]);
  return rows.map((row) => ({
    id: row.id,
    studentProfileId: row.studentProfileId,
    studentName: localPersonName(row.studentProfile, row.studentProfile.user),
    fromStatus: row.fromStatus,
    toStatus: row.toStatus,
    changedAt: row.changedAt,
    changedBy: row.changedBy,
    changedByName: names.get(row.changedBy) ?? null,
    reason: row.reason,
    voidedPaymentId: row.voidedPaymentId,
    refundedPaymentId: row.refundedPaymentId,
  }));
}

// ── The change log (T5): one timeline per changed student ─────────────────

/** One line of a student's "Changes during session" timeline. */
export type ChangeLogEvent =
  | { kind: "checkIn"; at: Date; status: AttendanceStatus }
  | { kind: "payment"; at: Date; paymentId: string; amount: number; byName: PersonName | null }
  | {
      kind: "reversal";
      at: Date;
      reversal: "void" | "refund";
      paymentId: string;
      amount: number;
      reason: string | null;
      byName: PersonName | null;
    }
  | {
      kind: "change";
      at: Date;
      changeId: string;
      fromStatus: AttendanceStatus;
      toStatus: AttendanceStatus;
      /** Null when the reversal line just above already carries it. */
      reason: string | null;
      byName: PersonName | null;
    };

export type ChangeLogEntry = {
  studentProfileId: string;
  studentName: PersonName;
  events: ChangeLogEvent[];
};

export type ChangeLogInput = {
  checkedInAt: Date;
  changes: {
    id: string;
    changedAt: Date;
    fromStatus: AttendanceStatus;
    toStatus: AttendanceStatus;
    reason: string | null;
    byName: PersonName | null;
    cause: { reversal: "void" | "refund"; paymentId: string } | null;
  }[];
  payments: { id: string; recordedAt: Date; amount: number; byName: PersonName | null }[];
};

/**
 * One student's timeline, in the order things happened: checked in → paid →
 * payment voided/refunded (amount, reason) → reset to Not arrived → checked in
 * again → paid again. Pure, so `check:session-lifecycle` runs it directly.
 *
 * Changes are stamped by the app's clock and payments by the database's, so
 * the order is **causal**, not a plain sort by time: changes keep their own
 * order; a payment that caused a change sits before that change; a payment
 * recorded after one that was reversed sits after that reversal; and no
 * payment ever sits where the student was not checked in — `recordPayment`
 * refuses an ABSENT row, so every payment belongs to a Present/Late stretch.
 */
export function orderChangeLog(input: ChangeLogInput): ChangeLogEvent[] {
  const changes = [...input.changes].sort((a, b) => a.changedAt.getTime() - b.changedAt.getTime());
  const payments = [...input.payments].sort((a, b) => a.recordedAt.getTime() - b.recordedAt.getTime());
  // Stretch k = after the k-th change (0 = from the first check-in).
  const stretchStatus = (k: number): AttendanceStatus =>
    k === 0 ? (changes[0]?.fromStatus ?? "PRESENT") : changes[k - 1].toStatus;
  const checkedIn = (k: number) => stretchStatus(k) !== "ABSENT";
  const causeIndex = new Map(
    changes.flatMap((change, index) => (change.cause ? [[change.cause.paymentId, index] as const] : [])),
  );

  const byStretch = new Map<number, typeof payments>();
  // A payment recorded after a reversed one comes after that reversal.
  let earliest = 0;
  for (const payment of payments) {
    const caused = causeIndex.get(payment.id);
    let k: number;
    if (caused !== undefined) {
      // Recorded before the change it caused — in the last checked-in stretch before it.
      k = caused;
      while (k > 0 && !checkedIn(k)) k--;
      earliest = Math.max(earliest, caused + 1);
    } else {
      k = Math.max(
        earliest,
        changes.filter((change) => change.changedAt.getTime() <= payment.recordedAt.getTime()).length,
      );
      let next = k;
      while (next <= changes.length && !checkedIn(next)) next++;
      k = next <= changes.length ? next : k;
    }
    byStretch.set(k, [...(byStretch.get(k) ?? []), payment]);
  }

  const amountOf = new Map(payments.map((payment) => [payment.id, payment.amount]));
  const events: ChangeLogEvent[] = [{ kind: "checkIn", at: input.checkedInAt, status: stretchStatus(0) }];
  for (let k = 0; k <= changes.length; k++) {
    if (k > 0) {
      const change = changes[k - 1];
      if (change.cause) {
        events.push({
          kind: "reversal",
          at: change.changedAt,
          reversal: change.cause.reversal,
          paymentId: change.cause.paymentId,
          amount: amountOf.get(change.cause.paymentId) ?? 0,
          reason: change.reason,
          byName: change.byName,
        });
      }
      events.push({
        kind: "change",
        at: change.changedAt,
        changeId: change.id,
        fromStatus: change.fromStatus,
        toStatus: change.toStatus,
        reason: change.cause ? null : change.reason,
        byName: change.byName,
      });
    }
    for (const payment of byStretch.get(k) ?? []) {
      events.push({
        kind: "payment",
        at: payment.recordedAt,
        paymentId: payment.id,
        amount: payment.amount,
        byName: payment.byName,
      });
    }
  }
  return events;
}

/**
 * AA6 (D-AA6-3) — a payment voided only because the branch cut changed, and
 * the one recorded in its place, are **one** payment on a student's timeline:
 * the voided row is left out, and the one that stands keeps the time and the
 * person of the first. Pure, oldest first; one student's payments at a time
 * (a replacement is always the next payment after the one it replaces).
 */
export function collapseResplitPayments<T extends { recordedAt: Date; recordedBy: string; voidReason: string | null }>(
  payments: readonly T[],
): T[] {
  const ordered = [...payments].sort((a, b) => a.recordedAt.getTime() - b.recordedAt.getTime());
  const shown: T[] = [];
  let first: T | null = null;
  for (const payment of ordered) {
    if (payment.voidReason === CUT_CHANGED_REASON) {
      first ??= payment;
      continue;
    }
    shown.push(first ? { ...payment, recordedAt: first.recordedAt, recordedBy: first.recordedBy } : payment);
    first = null;
  }
  return shown;
}

/**
 * The receipt's "Changes during session" (R2, T5): for every student with at
 * least one live status change, their timeline (`orderChangeLog`) — the first
 * check-in (the roster row's `createdAt`, never rewritten), every payment on
 * this session, each void/refund that reset them with its amount and reason
 * (`voidedPaymentId`/`refundedPaymentId` on the change row), each change.
 */
export async function sessionChangeLog(
  db: Db,
  centerId: string,
  sessionId: string,
): Promise<ChangeLogEntry[]> {
  const changes = await listSessionAttendanceChanges(db, centerId, sessionId);
  if (changes.length === 0) return [];
  const studentIds = [...new Set(changes.map((change) => change.studentProfileId))];
  const [attendees, payments] = await Promise.all([
    db.sessionAttendee.findMany({
      where: { centerId, sessionId, studentProfileId: { in: studentIds } },
      select: { studentProfileId: true, createdAt: true },
    }),
    db.payment.findMany({
      where: { centerId, sessionId, studentProfileId: { in: studentIds } },
      select: { id: true, studentProfileId: true, amount: true, recordedAt: true, recordedBy: true, voidReason: true },
    }),
  ]);
  const names = await staffNames(db, centerId, [...new Set(payments.map((payment) => payment.recordedBy))]);
  const checkedInAt = new Map(attendees.map((row) => [row.studentProfileId, row.createdAt]));

  return studentIds.map((studentProfileId) => {
    const own = changes.filter((change) => change.studentProfileId === studentProfileId);
    return {
      studentProfileId,
      studentName: own[0].studentName,
      events: orderChangeLog({
        checkedInAt: checkedInAt.get(studentProfileId) ?? own[0].changedAt,
        changes: own.map((change) => ({
          id: change.id,
          changedAt: change.changedAt,
          fromStatus: change.fromStatus,
          toStatus: change.toStatus,
          reason: change.reason,
          byName: change.changedByName,
          cause: change.refundedPaymentId
            ? { reversal: "refund" as const, paymentId: change.refundedPaymentId }
            : change.voidedPaymentId
              ? { reversal: "void" as const, paymentId: change.voidedPaymentId }
              : null,
        })),
        payments: collapseResplitPayments(payments.filter((payment) => payment.studentProfileId === studentProfileId))
          .map((payment) => ({
            id: payment.id,
            recordedAt: payment.recordedAt,
            amount: payment.amount,
            byName: names.get(payment.recordedBy) ?? null,
          })),
      }),
    };
  });
}

export type SessionClosure = {
  closedAt: Date;
  closeMode: SessionCloseMode;
  closedByName: { firstName: string; lastName: string } | null;
} | null;

/** Who closed the session and how — the closed banner and the receipt. */
export async function sessionClosure(
  db: Db,
  centerId: string,
  session: { closedAt: Date | null; closeMode: SessionCloseMode | null; closedBy: string | null },
): Promise<SessionClosure> {
  if (!session.closedAt || !session.closeMode) return null;
  if (!session.closedBy) {
    return { closedAt: session.closedAt, closeMode: session.closeMode, closedByName: null };
  }
  const [user, membership] = await Promise.all([
    db.user.findUnique({
      where: { id: session.closedBy },
      select: { firstName: true, lastName: true, firstNameAr: true, lastNameAr: true },
    }),
    db.membership.findFirst({
      where: { centerId, userId: session.closedBy },
      select: { firstName: true, lastName: true, firstNameAr: true, lastNameAr: true },
    }),
  ]);
  return {
    closedAt: session.closedAt,
    closeMode: session.closeMode,
    closedByName: user
      ? localPersonName(membership, user)
      : null,
  };
}
