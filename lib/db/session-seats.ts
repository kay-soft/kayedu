import { Prisma, type AttendanceStatus, type EnrollmentStatus, type PrismaClient, type SessionBookingStatus } from "@prisma/client";
// Relative imports on purpose — `npm run check:enrollment` and
// `check:student-portal` exercise this module directly, outside Next.
import { enrolmentOverflowsSession, type SessionSeatUsage } from "../capacity.ts";
import { DEFAULT_TIMEZONE, earliestTodayAnywhere, hasSessionStarted } from "../scheduling.ts";
import { scopedWhere } from "./tenant-scope.ts";
import { isOptionalSession } from "../session-kinds.ts";

/**
 * Who holds a seat in one session (F6, docs/00 §5.1 "Single-session
 * booking"). Read by the booking writes (`lib/db/session-bookings.ts`), by
 * enrolment (`claimClassSeat` — an enrolment takes a seat in every future
 * session) and by the student's class page. Kept apart from both writers so
 * neither imports the other. Every read is `centerId`-scoped (rule 1).
 */

type Db = PrismaClient | Prisma.TransactionClient;

const CONFIRMED: SessionBookingStatus = "CONFIRMED";
const ACTIVE: EnrollmentStatus = "ACTIVE";
const PRESENT_OR_LATE: AttendanceStatus[] = ["PRESENT", "LATE"];

/**
 * A session that can still take a booking: a class session or (Y16, D-Y16) a
 * revision — a one-time revision has no class — SCHEDULED, not closed,
 * cancelled or rescheduled. "Not started yet" is a clock rule on top
 * (`isBookableNow`), in the session's own frozen timezone.
 */
export const BOOKABLE_SESSION = {
  // "Not a one-time REGULAR session" — one key, so a caller's own OR/AND stays its own.
  NOT: { classGroupId: null, kind: "REGULAR" },
  status: "SCHEDULED",
  closedAt: null,
  rescheduledToId: null,
} satisfies Prisma.SessionWhereInput;

/** The columns `isBookableNow` reads — select them wherever it is called. */
export const BOOKABLE_NOW_SELECT = {
  classGroupId: true,
  kind: true,
  status: true,
  closedAt: true,
  rescheduledToId: true,
  date: true,
  startTime: true,
  timezone: true,
} satisfies Prisma.SessionSelect;

export function isBookableNow(
  session: {
    classGroupId: string | null;
    /** Y16 — a one-time session is bookable only as a REVISION. */
    kind: string;
    status: string;
    closedAt: Date | null;
    rescheduledToId: string | null;
    date: Date;
    startTime: string;
    timezone: string | null;
  },
  now: Date,
): boolean {
  return (
    (session.classGroupId !== null || isOptionalSession(session)) &&
    session.status === "SCHEDULED" &&
    session.closedAt === null &&
    session.rescheduledToId === null &&
    !hasSessionStarted(session, now, session.timezone ?? DEFAULT_TIMEZONE)
  );
}

/**
 * `SELECT … FOR UPDATE` on one session row, centre-scoped — every booking
 * that takes a seat, and every enrolment that checks this session, holds it,
 * so two last-seat requests serialize and the second one counts the first.
 */
export async function lockSessionRow(
  tx: Prisma.TransactionClient,
  centerId: string,
  sessionId: string,
): Promise<boolean> {
  const locked = await tx.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "Session" WHERE "id" = ${sessionId} AND "centerId" = ${centerId} FOR UPDATE`;
  return locked.length > 0;
}

/**
 * `lockSessionRow` for several sessions in one statement (`FOR UPDATE`,
 * centre-scoped, in id order) — the enrolment's future-session check (F6),
 * whose statement count must not grow with the class's term.
 */
export async function lockSessionRows(
  tx: Prisma.TransactionClient,
  centerId: string,
  sessionIds: string[],
): Promise<void> {
  if (sessionIds.length === 0) return;
  await tx.$queryRaw`
    SELECT "id" FROM "Session"
    WHERE "id" IN (${Prisma.join(sessionIds)}) AND "centerId" = ${centerId}
    ORDER BY "id" FOR UPDATE`;
}

/** Walk-ins: drop-ins checked in Present/Late with no booking behind them. */
function walkInWhere(centerId: string, sessionIds: string[]): Prisma.SessionAttendeeWhereInput {
  return scopedWhere(centerId, {
    sessionId: { in: sessionIds },
    isDropIn: true,
    attendanceStatus: { in: PRESENT_OR_LATE },
    booking: { is: null },
  });
}

/** Everyone checked in to a revision or an exam session without a booking. */
function arrivedWhere(centerId: string, sessionIds: string[]): Prisma.SessionAttendeeWhereInput {
  return scopedWhere(centerId, {
    sessionId: { in: sessionIds },
    attendanceStatus: { in: PRESENT_OR_LATE },
    booking: { is: null },
  });
}

/**
 * Y16 (D-Y16) — a revision's seat usage. Enrolment takes no seat in a revision
 * (enrolled students are not expected), so used = CONFIRMED bookings + everyone
 * checked in Present/Late without a booking (a walk-in, or an enrolled student
 * of a class revision who came without booking). Fresh statements, like
 * `sessionSeatUsage`, so a caller holding the session row lock reads the truth.
 */
export async function revisionSeatUsage(db: Db, centerId: string, sessionId: string): Promise<SessionSeatUsage> {
  const usage = await revisionsSeatUsage(db, centerId, [sessionId]);
  return usage.get(sessionId)!;
}

/** `revisionSeatUsage` for several revisions at once (a listing). */
export async function revisionsSeatUsage(
  db: Db,
  centerId: string,
  sessionIds: string[],
): Promise<Map<string, SessionSeatUsage>> {
  if (sessionIds.length === 0) return new Map();
  const [bookings, arrived] = await Promise.all([
    db.sessionBooking.groupBy({
      by: ["sessionId"],
      where: scopedWhere(centerId, { sessionId: { in: sessionIds }, status: CONFIRMED }),
      _count: { _all: true },
    }),
    db.sessionAttendee.groupBy({
      by: ["sessionId"],
      where: arrivedWhere(centerId, sessionIds),
      _count: { _all: true },
    }),
  ]);
  const bookingsBy = new Map(bookings.map((row) => [row.sessionId, row._count._all]));
  const arrivedBy = new Map(arrived.map((row) => [row.sessionId, row._count._all]));
  return new Map(
    sessionIds.map((id) => [
      id,
      { activeEnrollments: 0, confirmedBookings: bookingsBy.get(id) ?? 0, walkIns: arrivedBy.get(id) ?? 0 },
    ]),
  );
}

/** One session's seat usage — fresh statements, so a caller holding the row lock reads the truth. */
export async function sessionSeatUsage(
  db: Db,
  centerId: string,
  sessionId: string,
  classGroupId: string,
): Promise<SessionSeatUsage> {
  const [activeEnrollments, confirmedBookings, walkIns] = await Promise.all([
    db.enrollment.count({ where: scopedWhere(centerId, { classGroupId, status: ACTIVE }) }),
    db.sessionBooking.count({ where: scopedWhere(centerId, { sessionId, status: CONFIRMED }) }),
    db.sessionAttendee.count({ where: walkInWhere(centerId, [sessionId]) }),
  ]);
  return { activeEnrollments, confirmedBookings, walkIns };
}

/** The same usage for several sessions of one class, batched (the class page). */
export async function sessionsSeatUsage(
  db: Db,
  centerId: string,
  classGroupId: string,
  sessionIds: string[],
): Promise<Map<string, SessionSeatUsage>> {
  if (sessionIds.length === 0) return new Map();
  const [activeEnrollments, bookings, walkIns] = await Promise.all([
    db.enrollment.count({ where: scopedWhere(centerId, { classGroupId, status: ACTIVE }) }),
    db.sessionBooking.groupBy({
      by: ["sessionId"],
      where: scopedWhere(centerId, { sessionId: { in: sessionIds }, status: CONFIRMED }),
      _count: { _all: true },
    }),
    db.sessionAttendee.groupBy({
      by: ["sessionId"],
      where: walkInWhere(centerId, sessionIds),
      _count: { _all: true },
    }),
  ]);
  const bookingsBy = new Map(bookings.map((row) => [row.sessionId, row._count._all]));
  const walkInsBy = new Map(walkIns.map((row) => [row.sessionId, row._count._all]));
  return new Map(
    sessionIds.map((id) => [
      id,
      { activeEnrollments, confirmedBookings: bookingsBy.get(id) ?? 0, walkIns: walkInsBy.get(id) ?? 0 },
    ]),
  );
}

/**
 * BUG10 (D-BUG10-7) — the seat usage of a mixed list of sessions (the Schedule's
 * nine days): each by its own rule above — a class session as
 * `sessionsSeatUsage`, a revision or an exam as `revisionsSeatUsage`, a
 * one-time session by its bookings and who came. Four grouped counts whatever
 * the number of sessions, classes or days.
 */
export async function seatUsageOfSessions(
  db: Db,
  centerId: string,
  sessions: readonly { id: string; classGroupId: string | null; kind: string }[],
): Promise<Map<string, SessionSeatUsage>> {
  const ids = sessions.map((session) => session.id);
  const optionalIds = sessions.filter(isOptionalSession).map((session) => session.id);
  const regularIds = sessions.filter((session) => !isOptionalSession(session)).map((session) => session.id);
  const classIds = [
    ...new Set(sessions.flatMap((session) => (session.classGroupId && !isOptionalSession(session) ? [session.classGroupId] : []))),
  ];
  const [enrolled, booked, walkIns, arrived] = await Promise.all([
    db.enrollment.groupBy({
      by: ["classGroupId"],
      where: scopedWhere(centerId, { classGroupId: { in: classIds }, status: ACTIVE }),
      _count: { _all: true },
    }),
    db.sessionBooking.groupBy({
      by: ["sessionId"],
      where: scopedWhere(centerId, { sessionId: { in: ids }, status: CONFIRMED }),
      _count: { _all: true },
    }),
    db.sessionAttendee.groupBy({ by: ["sessionId"], where: walkInWhere(centerId, regularIds), _count: { _all: true } }),
    db.sessionAttendee.groupBy({ by: ["sessionId"], where: arrivedWhere(centerId, optionalIds), _count: { _all: true } }),
  ]);
  const enrolledBy = new Map(enrolled.map((row) => [row.classGroupId, row._count._all]));
  const bookedBy = new Map(booked.map((row) => [row.sessionId, row._count._all]));
  const cameBy = new Map([...walkIns, ...arrived].map((row) => [row.sessionId, row._count._all]));
  return new Map(
    sessions.map((session) => [
      session.id,
      {
        activeEnrollments: session.classGroupId && !isOptionalSession(session) ? (enrolledBy.get(session.classGroupId) ?? 0) : 0,
        confirmedBookings: bookedBy.get(session.id) ?? 0,
        walkIns: cameBy.get(session.id) ?? 0,
      },
    ]),
  );
}

/**
 * Enrolment against the future (F6): the first not-yet-started open session
 * of the class that one more enrolment would overflow, counting the class's
 * active enrolments and **that session's** CONFIRMED bookings — or null.
 * The enrolling student's own bookings are not counted against them (their
 * seat is already one of those). Only sessions holding a confirmed booking can
 * overflow beyond the class's own cap, so only those are read.
 *
 * Set-based (G1): one read of the candidate sessions, one statement locking
 * them all, one grouped count of their bookings after the locks — three
 * statements however long the term, where it used to be two per booked
 * session. The caller already holds the class row lock (`claimClassSeat`), so
 * the order stays class → sessions, the order every booking takes them.
 */
export async function firstOverflowingSession(
  tx: Prisma.TransactionClient,
  params: {
    centerId: string;
    classGroupId: string;
    cap: number;
    activeEnrollments: number;
    studentUserId: string;
    now?: Date;
  },
): Promise<{ sessionId: string; date: Date } | null> {
  const { centerId, classGroupId, cap, activeEnrollments, studentUserId } = params;
  if (cap <= 0) return null;
  const now = params.now ?? new Date();

  const sessions = await tx.session.findMany({
    where: scopedWhere(centerId, {
      ...BOOKABLE_SESSION,
      classGroupId,
      // Y16: enrolment takes no seat in a revision.
      kind: "REGULAR" as const,
      // A SQL floor safe in any frozen zone; "not started" below is exact, per session.
      date: { gte: earliestTodayAnywhere(now) },
      bookings: { some: { status: CONFIRMED } },
    }),
    select: { id: true, ...BOOKABLE_NOW_SELECT },
    orderBy: [{ date: "asc" }, { startTime: "asc" }],
  });
  const upcoming = sessions.filter((session) => isBookableNow(session, now));
  if (upcoming.length === 0) return null;

  const ids = upcoming.map((session) => session.id);
  await lockSessionRows(tx, centerId, ids);
  const others = await tx.sessionBooking.groupBy({
    by: ["sessionId"],
    where: scopedWhere(centerId, { sessionId: { in: ids }, status: CONFIRMED, studentId: { not: studentUserId } }),
    _count: { _all: true },
  });
  const othersBy = new Map(others.map((row) => [row.sessionId, row._count._all]));
  // Date order, so the refusal names the first full day.
  const full = upcoming.find((session) => enrolmentOverflowsSession(activeEnrollments, othersBy.get(session.id) ?? 0, cap));
  return full ? { sessionId: full.id, date: full.date } : null;
}
