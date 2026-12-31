import type {
  EnrollmentStatus,
  Prisma,
  PrismaClient,
  SessionBooking,
  SessionBookingCancelReason,
  SessionBookingMode,
  SessionBookingStatus,
} from "@prisma/client";
// Relative imports on purpose — `npm run check:student-portal`,
// `check:approvals` and `check:enrollment` exercise this module directly,
// outside the Next.js runtime (same reasoning as lib/db/reservations.ts).
import { bookingSeatError, bookingSeatStatus, type SeatStatus } from "../capacity.ts";
import { classSeatLimit, effectiveCapacity, revisionSeatLimit } from "../rooms.ts";
import { DEFAULT_TIMEZONE, centreTimeZone, earliestTodayAnywhere, hasSessionStarted, todayInTimezone } from "../scheduling.ts";
import { LIMITS, limitValue } from "../limits.ts";
import { closedByOption } from "../joining-options.ts";
import { writeAuditRow } from "./audit-row.ts";
import { notifyBookingResolved } from "./notifications.ts";
import { ACCESSIBLE_CENTER } from "./platform.ts";
import { giveOwnNumber, numberGoesToo } from "./private-ends.ts";
import { teacherOfSession } from "./record-part.ts";
import { ensureStudentProfile, isBlockedFromClass, lockClassRow, lockSelfService } from "./reservations.ts";
import { classRoomSetFrom, ROOM_SET_SELECT } from "./room-sets.ts";
import {
  BOOKABLE_NOW_SELECT,
  BOOKABLE_SESSION,
  isBookableNow,
  lockSessionRow,
  revisionSeatUsage,
  sessionSeatUsage,
  sessionsSeatUsage,
} from "./session-seats.ts";
import { scopedData, scopedWhere } from "./tenant-scope.ts";
import { OPTIONAL_SESSION, isOptionalSession } from "../session-kinds.ts";

/**
 * Single-session booking (F6, docs/00-master-product-spec.md §5.1
 * "Single-session booking"): a student who is not enrolled asks to attend one
 * session of a class. The **only** writer of `SessionBooking` rows (request,
 * confirm, reject, student cancel, staff cancel, cancel-with-session).
 *
 * - **Which classes:** `ClassGroup.sessionBookingMode` — OFF (no booking, the
 *   default and every pre-F6 class), INSTANT (CONFIRMED at once) or APPROVAL
 *   (PENDING in the branch's `/approvals` and the class teacher's own queue).
 * - **Which sessions:** a class session that is SCHEDULED, not closed,
 *   cancelled or rescheduled, and has not started in its own timezone.
 *   Booking closes at start time; a PENDING booking whose session has started
 *   reads as **expired** (nothing is written) and can no longer be confirmed.
 * - **Seats:** the class's seat limit (its room set); used = active
 *   enrolments + CONFIRMED bookings + walk-ins (`lib/capacity.ts`). Checked
 *   when a seat is taken — at request (INSTANT) and at confirm (APPROVAL) —
 *   under the class row lock and then the session row lock (the order every
 *   enrolment takes them), so two last-seat requests cannot both win.
 * - **Same checks as reservations:** accessible centre, active class that
 *   accepts new students, both `StudentBlock` scopes at request and at
 *   confirm, not enrolled, not already booked; at most
 *   the `openBookings` limit of open bookings per account (Z11: `lib/limits.ts`) (serialized per
 *   account, D-18); no cooling-off.
 * - **Closing booking:** setting a class's mode to OFF stops new requests and
 *   the confirming of pending ones (`bookingOff`); bookings already CONFIRMED
 *   stand, and a pending one can still be rejected.
 * - **No money.** A booking records nothing financial; the student pays at
 *   the desk, where check-in links `sessionAttendeeId` (`createAttendance`).
 *   A booked no-show writes nothing.
 *
 * **Revisions (Y16, D-Y16)** book through the same functions with the
 * session's own settings instead of its class's: `Session.bookingMode` (Off /
 * Instant / Needs approval), seats = `Session.seatLimit`
 * or the session's room set (`revisionSeatLimit`), used = CONFIRMED bookings +
 * everyone checked in without one (enrolment takes no seat in a revision). A
 * one-time revision is bookable (it has no class); a class revision needs its
 * class active but not "accepting new students", and an enrolled student may
 * book it too. Blocks: the session's teacher and its class (and a class
 * revision's own class teacher). Only the session row is locked.
 *
 * Every function takes `centerId` explicitly and scopes through it (rule 1);
 * the caller's transaction is used throughout, and the confirm/reject audit
 * rows commit with the change (`writeAuditRow(tx, …)`).
 */

type Db = PrismaClient | Prisma.TransactionClient;

/**
 * Z11 (D-Z11): the **default**, from the registry (`lib/limits.ts`, key
 * `openBookings`); `requestBooking` reads the value in force, which a platform
 * admin may change on `/admin/limits`. Kept for the gates.
 */
export const BOOKING_CAPS = {
  /** PENDING + upcoming CONFIRMED bookings one account may hold, across every branch. */
  openBookings: LIMITS.openBookings.default,
} as const;

/**
 * How many upcoming sessions a class page lists — the next 3 (Y15, D-Y15; was
 * 10). Read fresh on every request from the branch's today, so as one starts
 * the next one takes its place.
 */
export const UPCOMING_SESSIONS_SHOWN = 3;

const PENDING: SessionBookingStatus = "PENDING";
const CONFIRMED: SessionBookingStatus = "CONFIRMED";
const OPEN_STATUSES: SessionBookingStatus[] = ["PENDING", "CONFIRMED"];
const EXISTING_ENROLLMENT_STATUSES: EnrollmentStatus[] = ["ACTIVE", "BLOCKED"];

/** Everything a booking decision reads about its session and class. */
const SESSION_FOR_BOOKING = {
  id: true,
  ...BOOKABLE_NOW_SELECT,
  endTime: true,
  // Y16 (D-Y16) — a revision's own teacher, settings and room set.
  teacherId: true,
  seatLimit: true,
  bookingMode: true,
  room: { select: { capacity: true } },
  extraRooms: { select: { room: { select: { capacity: true } } } },
  classGroup: {
    select: {
      id: true,
      teacherId: true,
      active: true,
      acceptsNewStudents: true,
      sessionBookingMode: true,
      ...ROOM_SET_SELECT,
    },
  },
} satisfies Prisma.SessionSelect;

type SessionForBooking = Prisma.SessionGetPayload<{ select: typeof SESSION_FOR_BOOKING }>;
/** A booking's class — on every class session; a one-time session has none (bookable only as a revision). */
type ClassForBooking = NonNullable<SessionForBooking["classGroup"]>;

/**
 * What a booking decision follows (Y16, D-Y16): a class session's class
 * settings, or a revision's own ("revision" in this file means an exam session
 * too — BUG7, `isOptionalSession`). Null when the session is not bookable at all
 * (a one-time REGULAR session, or a session of an inactive class).
 */
type BookingTarget = {
  revision: boolean;
  mode: SessionBookingMode;
  /** The class (a class session, or a class revision's class); null for a one-time revision. */
  classGroup: ClassForBooking | null;
};

function bookingTarget(session: SessionForBooking): BookingTarget | null {
  const classGroup = session.classGroup;
  if (classGroup && !classGroup.active) return null;
  if (isOptionalSession(session)) {
    return {
      revision: true,
      mode: session.bookingMode ?? "OFF",
      classGroup,
    };
  }
  if (!classGroup) return null;
  return {
    revision: false,
    mode: classGroup.sessionBookingMode,
    classGroup,
  };
}

/** Y16 — a revision's seats: its own limit, else its room set (0 = uncapped). */
export function revisionSeatsOf(session: {
  seatLimit: number | null;
  room: { capacity: number } | null;
  extraRooms: { room: { capacity: number } }[];
}): number {
  const rooms = session.room ? [session.room, ...session.extraRooms.map((extra) => extra.room)] : [];
  return revisionSeatLimit(session.seatLimit, effectiveCapacity(rooms));
}

/**
 * Both `StudentBlock` scopes for this booking: a class session's class and its
 * teacher (as F6); a revision's own teacher, its class, and a class revision's
 * own class teacher.
 */
async function isBlockedFromBooking(
  db: Db,
  centerId: string,
  session: SessionForBooking,
  target: BookingTarget,
  studentUserId: string,
): Promise<boolean> {
  if (!target.revision) return isBlockedFromClass(db, centerId, target.classGroup!, studentUserId);
  const teacherIds = [...new Set([session.teacherId, ...(target.classGroup ? [target.classGroup.teacherId] : [])])];
  const count = await db.studentBlock.count({
    where: scopedWhere(centerId, {
      blockedUserId: studentUserId,
      OR: [
        { scope: "TEACHER" as const, refId: { in: teacherIds } },
        ...(target.classGroup ? [{ scope: "CLASS" as const, refId: target.classGroup.id }] : []),
      ],
    }),
  });
  return count > 0;
}

/**
 * The teacher queue's pin (`reservation.manage.own`): a class session's class
 * teacher, or a revision's own teacher.
 */
function taughtBy(teacherId: string): Prisma.SessionWhereInput {
  return {
    OR: [
      { kind: "REGULAR", classGroup: { teacherId } },
      { ...OPTIONAL_SESSION, teacherId },
    ],
  };
}

function loadSession(db: Db, centerId: string, sessionId: string, accessibleOnly: boolean) {
  return db.session.findFirst({
    where: scopedWhere(centerId, {
      id: sessionId,
      ...(accessibleOnly ? { center: ACCESSIBLE_CENTER } : {}),
    }),
    select: SESSION_FOR_BOOKING,
  });
}

/** The student's existing enrolment or check-in here, if any — either means "don't book". */
async function enrolledOrCheckedIn(
  db: Db,
  centerId: string,
  session: { id: string; classGroupId: string | null; kind: string },
  profileId: string,
): Promise<"alreadyEnrolled" | "alreadyCheckedIn" | null> {
  const [enrollment, attendee] = await Promise.all([
    // Y16: an enrolled student may book a revision of their own class.
    session.classGroupId && !isOptionalSession(session)
      ? db.enrollment.findFirst({
          where: scopedWhere(centerId, {
            classGroupId: session.classGroupId,
            studentProfileId: profileId,
            status: { in: EXISTING_ENROLLMENT_STATUSES },
          }),
          select: { id: true },
        })
      : null,
    db.sessionAttendee.findFirst({
      where: scopedWhere(centerId, { sessionId: session.id, studentProfileId: profileId }),
      select: { id: true },
    }),
  ]);
  if (enrollment) return "alreadyEnrolled";
  if (attendee) return "alreadyCheckedIn";
  return null;
}

/**
 * One account's open bookings, across every branch (identity-scoped, like
 * D-18's caps): PENDING or CONFIRMED, not yet checked in, whose session has
 * not started. An expired PENDING one no longer counts.
 */
export async function openBookingCount(db: Db, studentUserId: string, now: Date): Promise<number> {
  const rows = await db.sessionBooking.findMany({
    where: {
      studentId: studentUserId,
      status: { in: OPEN_STATUSES },
      sessionAttendeeId: null,
      // Across every branch, so no one centre's day: a floor safe in any
      // frozen zone, then each row is judged exactly in its own.
      session: { ...BOOKABLE_SESSION, date: { gte: earliestTodayAnywhere(now) } },
    },
    select: { session: { select: BOOKABLE_NOW_SELECT } },
  });
  return rows.filter((row) => isBookableNow(row.session, now)).length;
}

type SeatCheck = "sessionFull" | null;

/**
 * The rows a booking is decided under: the class row, then the session row, the
 * order enrolment takes them. Y16: enrolment takes no seat in a revision, so
 * only its session row.
 */
async function lockBookingTarget(
  tx: Prisma.TransactionClient,
  centerId: string,
  sessionId: string,
  target: BookingTarget,
): Promise<void> {
  if (!target.revision) await lockClassRow(tx, centerId, target.classGroup!.id);
  await lockSessionRow(tx, centerId, sessionId);
}

/**
 * Take the locks a seat needs (`lockBookingTarget`) and answer whether one more CONFIRMED booking
 * fits. Fresh counts after the locks.
 */
async function lockAndCheckSeat(
  tx: Prisma.TransactionClient,
  centerId: string,
  session: SessionForBooking,
  target: BookingTarget,
): Promise<SeatCheck> {
  await lockBookingTarget(tx, centerId, session.id, target);
  if (target.revision) {
    const usage = await revisionSeatUsage(tx, centerId, session.id);
    return bookingSeatError(usage, revisionSeatsOf(session));
  }
  const classGroup = target.classGroup!;
  const usage = await sessionSeatUsage(tx, centerId, session.id, classGroup.id);
  const cap = classSeatLimit(classRoomSetFrom(classGroup).capacity, classGroup);
  return bookingSeatError(usage, cap);
}

// ── Request ─────────────────────────────────────────────────────────────────

export type RequestBookingError =
  | "notFound"
  | "notAcceptingStudents"
  | "bookingOff"
  | "sessionUnavailable"
  | "studentBlocked"
  | "alreadyEnrolled"
  | "alreadyCheckedIn"
  | "alreadyBooked"
  | "bookingLimit"
  | "sessionFull"
  // ADD7 — another teacher's session: the student's number goes with it, and they were not told yet.
  | "numberAsk";

export type RequestBookingResult =
  | { ok: true; kind: "confirmed" | "pending"; booking: SessionBooking }
  | { ok: false; error: RequestBookingError };

/**
 * A student asks to attend one session (the student portal's "Attend this
 * session only"). INSTANT takes the seat now — the `StudentProfile` is made
 * only then, as instant enrolment does; APPROVAL writes a PENDING row and
 * leaves the seat check to `confirmBooking`. A cancelled or rejected row for
 * this (session, student) is reused, never a second insert.
 */
export async function requestBooking(tx: Prisma.TransactionClient, params: BookingRequest): Promise<RequestBookingResult> {
  const result = await requestBookingHere(tx, params);
  // ADD7 (D-ADD7-15): asked and accepted, so the student's own number goes with it.
  if (result.ok && params.numberOk) {
    const { centerId, sessionId, studentUserId } = params;
    const session = await tx.session.findFirstOrThrow({
      where: scopedWhere(centerId, { id: sessionId }),
      select: { teacherId: true, classGroup: { select: { teacherId: true } } },
    });
    await giveOwnNumber(tx, { centerId, studentUserId, teacherUserId: teacherOfSession(session) });
  }
  return result;
}

/** `numberOk`: a teacher's private student saw that the branch gets their own number with this request. */
type BookingRequest = { centerId: string; sessionId: string; studentUserId: string; numberOk?: boolean; now?: Date };

async function requestBookingHere(tx: Prisma.TransactionClient, params: BookingRequest): Promise<RequestBookingResult> {
  const { centerId, sessionId, studentUserId } = params;
  const now = params.now ?? new Date();

  const session = await loadSession(tx, centerId, sessionId, true);
  const target = session ? bookingTarget(session) : null;
  if (!session || !target) return { ok: false, error: "notFound" };
  // A revision is open to anyone: its class need not accept new students.
  if (!target.revision && !target.classGroup!.acceptsNewStudents) {
    return { ok: false, error: "notAcceptingStudents" };
  }
  if (target.mode === "OFF") return { ok: false, error: "bookingOff" };
  if (!isBookableNow(session, now)) return { ok: false, error: "sessionUnavailable" };

  if (await isBlockedFromBooking(tx, centerId, session, target, studentUserId)) {
    return { ok: false, error: "studentBlocked" };
  }
  const profile = await tx.studentProfile.findFirst({
    where: { userId: studentUserId, centerId },
    select: { id: true, active: true },
  });
  // A student this branch deactivated cannot book themselves back in.
  if (profile && !profile.active) return { ok: false, error: "studentBlocked" };
  if (profile) {
    const already = await enrolledOrCheckedIn(tx, centerId, session, profile.id);
    if (already) return { ok: false, error: already };
  }

  const existing = await tx.sessionBooking.findFirst({
    where: scopedWhere(centerId, { sessionId, studentId: studentUserId }),
  });
  if (existing && OPEN_STATUSES.includes(existing.status)) return { ok: false, error: "alreadyBooked" };

  // ADD7 (D-ADD7-15): nothing is written before the student knows what goes with it.
  const goes = !params.numberOk && (await numberGoesToo(tx, { centerId, studentUserId, teacherUserId: teacherOfSession(session) }));
  if (goes) return { ok: false, error: "numberAsk" };

  // The per-account cap, after every per-session refusal, serialized per
  // account with the same lock D-18's reservation caps use.
  await lockSelfService(tx, studentUserId);
  if ((await openBookingCount(tx, studentUserId, now)) >= (await limitValue("openBookings"))) {
    return { ok: false, error: "bookingLimit" };
  }

  const instant = target.mode === "INSTANT";
  if (instant) {
    const seat = await lockAndCheckSeat(tx, centerId, session, target);
    if (seat) return { ok: false, error: seat };
    const user = await tx.user.findUniqueOrThrow({ where: { id: studentUserId } });
    await ensureStudentProfile(tx, centerId, user);
  } else {
    // BUG2 (note 3): staff may be changing the option at this moment, and they
    // answer every request they can see. Under the same lock the option is read
    // again, so no request is left waiting for an approval nobody gives any more.
    await lockBookingTarget(tx, centerId, sessionId, target);
    const fresh = await loadSession(tx, centerId, sessionId, true);
    const current = fresh ? bookingTarget(fresh) : null;
    if (current?.mode !== target.mode || current.classGroup?.acceptsNewStudents !== target.classGroup?.acceptsNewStudents) {
      return requestBookingHere(tx, params);
    }
  }

  const status = instant ? CONFIRMED : PENDING;
  const fields = {
    status,
    requestedAt: now,
    resolvedAt: instant ? now : null,
    resolvedBy: null,
    cancelledAt: null,
    cancelReason: null,
    sessionAttendeeId: null,
  };
  const booking = existing
    ? await tx.sessionBooking.update({ where: { id: existing.id }, data: fields })
    : await tx.sessionBooking.create({
        data: scopedData(centerId, { sessionId, studentId: studentUserId, ...fields }),
      });
  return { ok: true, kind: instant ? "confirmed" : "pending", booking };
}

// ── Staff booking (Y8) ──────────────────────────────────────────────────────

export type StaffBookingError =
  | "notFound"
  | "sessionUnavailable"
  | "studentBlocked"
  | "alreadyEnrolled"
  | "alreadyCheckedIn"
  | "alreadyBooked"
  | "sessionFull";

/** Staff's booking and (BUG5) a teacher's, on their own session. */
export type StaffBookingResult =
  | { ok: true; booking: SessionBooking }
  | { ok: false; error: StaffBookingError };

/**
 * Y8 (D-Y08) — staff book **one future session** for a student who is not
 * enrolled ("This session only" on the session page). CONFIRMED at once and
 * stamped `createdByStaffId`; **allowed whatever the class's booking mode**
 * (staff decide — OFF included) and whether or not it accepts new students,
 * but every F6 seat rule applies (`lockAndCheckSeat`: the class's seat
 * limit, under the class then session row locks). A class
 * session that has not started; both `StudentBlock` scopes; an active student
 * of this branch, not enrolled, not checked in, no open booking for it. No
 * money and no per-account cap (D-18 limits self-service only). A cancelled
 * or rejected row for the pair is reused. Audited `sessionBooking.staffCreate`
 * (ids and statuses only) on the caller's transaction. It then reads exactly
 * like any CONFIRMED booking: "Booked — not arrived", the desk's "Booked",
 * and staff can cancel it (T7, `cancelBookingByStaff`).
 */
export async function staffBookSession(
  tx: Prisma.TransactionClient,
  params: { centerId: string; sessionId: string; studentProfileId: string; staffUserId: string; now?: Date },
): Promise<StaffBookingResult> {
  const { centerId, sessionId, studentProfileId, staffUserId } = params;
  const now = params.now ?? new Date();

  const session = await loadSession(tx, centerId, sessionId, false);
  const target = session ? bookingTarget(session) : null;
  if (!session || !target) return { ok: false, error: "notFound" };
  if (!isBookableNow(session, now)) return { ok: false, error: "sessionUnavailable" };

  const profile = await tx.studentProfile.findFirst({
    where: scopedWhere(centerId, { id: studentProfileId }),
    select: { id: true, userId: true, active: true },
  });
  if (!profile) return { ok: false, error: "notFound" };
  if (!profile.active) return { ok: false, error: "studentBlocked" };
  if (await isBlockedFromBooking(tx, centerId, session, target, profile.userId)) {
    return { ok: false, error: "studentBlocked" };
  }
  const already = await enrolledOrCheckedIn(tx, centerId, session, profile.id);
  if (already) return { ok: false, error: already };

  const existing = await tx.sessionBooking.findFirst({
    where: scopedWhere(centerId, { sessionId, studentId: profile.userId }),
  });
  if (existing && OPEN_STATUSES.includes(existing.status)) return { ok: false, error: "alreadyBooked" };

  const seat = await lockAndCheckSeat(tx, centerId, session, target);
  if (seat) return { ok: false, error: seat };

  const fields = {
    status: CONFIRMED,
    requestedAt: now,
    resolvedAt: now,
    resolvedBy: staffUserId,
    createdByStaffId: staffUserId,
    cancelledAt: null,
    cancelReason: null,
    sessionAttendeeId: null,
  };
  const booking = existing
    ? await tx.sessionBooking.update({ where: { id: existing.id }, data: fields })
    : await tx.sessionBooking.create({
        data: scopedData(centerId, { sessionId, studentId: profile.userId, ...fields }),
      });

  await writeAuditRow(tx, {
    centerId,
    actorUserId: staffUserId,
    action: "sessionBooking.staffCreate",
    entityType: "SessionBooking",
    entityId: booking.id,
    before: existing ? { status: existing.status } : null,
    after: { status: CONFIRMED, sessionId },
  });
  return { ok: true, booking };
}

/**
 * BUG5 (D-BUG5-4) — a teacher books a student of the branch into **their own**
 * session ("Add a student" on the session page). The same booking as staff's —
 * CONFIRMED at once, the same blocks and seats under the same locks, audited
 * `sessionBooking.staffCreate` (`via: "teacher"`) — with two differences:
 *
 * - **Until the session ends**, not only until it starts: a student who walks in
 *   is added while the lesson is on. Staff check walk-ins in at the desk; a
 *   teacher records neither attendance nor money, so the booking is all there is
 *   until the desk checks the student in.
 * - **A one-time session too**, against its own seats (as `linkBookSession`).
 *
 * Nothing is paid: the student shows as booked, and only the branch takes the
 * money, at check-in. Called by `lib/db/teacher-students.ts` only, which has
 * checked whose session it is and which students this teacher may reach.
 */
export async function teacherBookSession(
  tx: Prisma.TransactionClient,
  params: { centerId: string; sessionId: string; studentProfileId: string; teacherUserId: string; now: Date },
): Promise<StaffBookingResult> {
  const { centerId, sessionId, studentProfileId, teacherUserId, now } = params;
  const session = await loadSession(tx, centerId, sessionId, false);
  if (!session || session.teacherId !== teacherUserId) return { ok: false, error: "notFound" };
  if (session.classGroup && !session.classGroup.active) return { ok: false, error: "sessionUnavailable" };
  const over =
    session.status !== "SCHEDULED" ||
    session.closedAt !== null ||
    session.rescheduledToId !== null ||
    hasSessionStarted({ date: session.date, startTime: session.endTime }, now, session.timezone ?? DEFAULT_TIMEZONE);
  if (over) return { ok: false, error: "sessionUnavailable" };

  const profile = await tx.studentProfile.findFirst({
    where: scopedWhere(centerId, { id: studentProfileId }),
    select: { id: true, userId: true, active: true },
  });
  if (!profile) return { ok: false, error: "notFound" };
  if (!profile.active) return { ok: false, error: "studentBlocked" };
  // A class session takes the class's seats; a revision or a one-time session its own.
  const seatClass = !isOptionalSession(session) ? session.classGroup : null;
  const target: BookingTarget = seatClass
    ? { revision: false, mode: "INSTANT", classGroup: seatClass }
    : { revision: true, mode: "INSTANT", classGroup: session.classGroup };
  if (await isBlockedFromBooking(tx, centerId, session, target, profile.userId)) return { ok: false, error: "studentBlocked" };

  // Under the seat's locks, so of two sends at the same moment the second one
  // sees the first one's booking.
  const seat = await lockAndCheckSeat(tx, centerId, session, target);
  const already = await enrolledOrCheckedIn(tx, centerId, session, profile.id);
  if (already) return { ok: false, error: already };
  const existing = await tx.sessionBooking.findFirst({ where: scopedWhere(centerId, { sessionId, studentId: profile.userId }) });
  if (existing && OPEN_STATUSES.includes(existing.status)) return { ok: false, error: "alreadyBooked" };
  if (seat) return { ok: false, error: seat };

  const fields = {
    status: CONFIRMED,
    requestedAt: now,
    resolvedAt: now,
    resolvedBy: teacherUserId,
    createdByStaffId: teacherUserId,
    cancelledAt: null,
    cancelReason: null,
    sessionAttendeeId: null,
  };
  const booking = existing
    ? await tx.sessionBooking.update({ where: { id: existing.id }, data: fields })
    : await tx.sessionBooking.create({ data: scopedData(centerId, { sessionId, studentId: profile.userId, ...fields }) });
  await writeAuditRow(tx, {
    centerId,
    actorUserId: teacherUserId,
    action: "sessionBooking.staffCreate",
    entityType: "SessionBooking",
    entityId: booking.id,
    before: existing ? { status: existing.status } : null,
    after: { status: CONFIRMED, sessionId, via: "teacher" },
  });
  return { ok: true, booking };
}

// ── A workspace registration link (AA10) ───────────────────────────────────

export type LinkBookingError =
  | "notFound"
  | "sessionUnavailable"
  | "alreadyEnrolled"
  | "alreadyCheckedIn"
  | "alreadyBooked"
  | "sessionFull";

export type LinkBookingResult = { ok: true; booking: SessionBooking } | { ok: false; error: LinkBookingError };

/**
 * AA10 (T33, D-AA10-6) — "Register" through a PERSONAL workspace's link: one
 * CONFIRMED booking for the joining account on one workspace session — a
 * class session, or a one-time session (which no other path books: it has no
 * class, so it is booked like a revision, against its own seats). Called by
 * `lib/db/workspace-join-links.ts` only, inside its transaction, after the
 * link, the account, the workspace and both `StudentBlock` scopes were
 * checked there. **The class's booking mode is not read**: the teacher handed
 * out the link, which is the decision (like Y8's staff booking). The session
 * must not have started (its own frozen zone); the student must not be
 * enrolled in its class, checked in, or already booked; the seats are the
 * F6/Y16 seats, under the same row locks (a workspace's hidden room has no
 * cap, so this refuses only a session given its own seat limit). No money and
 * no per-account cap — the student pays at the session (D-AA10-6). A
 * cancelled or rejected row for the pair is reused, never a second insert.
 * Never written at a branch: the caller resolves a PERSONAL centre only.
 */
export async function linkBookSession(
  tx: Prisma.TransactionClient,
  params: { centerId: string; sessionId: string; studentProfileId: string; studentUserId: string; now?: Date },
): Promise<LinkBookingResult> {
  const { centerId, sessionId, studentProfileId, studentUserId } = params;
  const now = params.now ?? new Date();
  const session = await loadSession(tx, centerId, sessionId, false);
  if (!session) return { ok: false, error: "notFound" };
  if (session.classGroup && !session.classGroup.active) return { ok: false, error: "sessionUnavailable" };
  const open =
    session.status === "SCHEDULED" &&
    session.closedAt === null &&
    session.rescheduledToId === null &&
    !hasSessionStarted(session, now, session.timezone ?? DEFAULT_TIMEZONE);
  if (!open) return { ok: false, error: "sessionUnavailable" };

  const already = await enrolledOrCheckedIn(tx, centerId, session, studentProfileId);
  if (already) return { ok: false, error: already };
  const existing = await tx.sessionBooking.findFirst({ where: scopedWhere(centerId, { sessionId, studentId: studentUserId }) });
  if (existing && OPEN_STATUSES.includes(existing.status)) return { ok: false, error: "alreadyBooked" };

  // A class session takes the class's seats; a one-time session its own (Y16's revision rule).
  const seatClass = !isOptionalSession(session) ? session.classGroup : null;
  const target: BookingTarget = seatClass
    ? { revision: false, mode: "INSTANT", classGroup: seatClass }
    : { revision: true, mode: "INSTANT", classGroup: session.classGroup };
  const seat = await lockAndCheckSeat(tx, centerId, session, target);
  if (seat) return { ok: false, error: seat };

  const fields = {
    status: CONFIRMED,
    requestedAt: now,
    resolvedAt: now,
    resolvedBy: null,
    cancelledAt: null,
    cancelReason: null,
    sessionAttendeeId: null,
  };
  const booking = existing
    ? await tx.sessionBooking.update({ where: { id: existing.id }, data: fields })
    : await tx.sessionBooking.create({ data: scopedData(centerId, { sessionId, studentId: studentUserId, ...fields }) });
  return { ok: true, booking };
}

// ── Resolve (the two approvals queues) ──────────────────────────────────────

export type ResolveBookingError =
  | "notFound"
  | "notPending"
  | "expired"
  | "bookingOff"
  | "studentBlocked"
  | "alreadyEnrolled"
  | "alreadyCheckedIn"
  | "sessionFull";

export type ResolveBookingResult =
  | { ok: true; booking: SessionBooking }
  | { ok: false; error: ResolveBookingError };

type ResolveOptions = {
  /** The teacher queue: the booking's class must be taught by this user. */
  teacherId?: string;
  /**
   * Recorded in the audit row: "teacher" on the teacher queue, "joiningOption"
   * when a changed joining option answered it (BUG2, `lib/db/joining-options.ts`).
   */
  via?: "teacher" | "joiningOption";
  now?: Date;
};

async function loadPendingForResolve(
  tx: Prisma.TransactionClient,
  centerId: string,
  bookingId: string,
  options: ResolveOptions,
) {
  const booking = await tx.sessionBooking.findFirst({
    where: scopedWhere(centerId, {
      id: bookingId,
      ...(options.teacherId ? { session: taughtBy(options.teacherId) } : {}),
    }),
  });
  if (!booking) return { ok: false as const, error: "notFound" as const };
  if (booking.status !== PENDING) return { ok: false as const, error: "notPending" as const };
  const session = await loadSession(tx, centerId, booking.sessionId, false);
  // A one-time REGULAR session is never bookable: "not found", never a crash.
  const target = session ? bookingTarget(session) : null;
  if (!session || !target) return { ok: false as const, error: "notFound" as const };
  // Booking closes at start: a pending one is expired from then on, and
  // nothing is written for it — not even a rejection.
  if (!isBookableNow(session, options.now ?? new Date())) return { ok: false as const, error: "expired" as const };
  return { ok: true as const, booking, session, target };
}

/**
 * Confirms a PENDING booking — the branch's `/approvals` (approvals.manage)
 * or the class teacher's own queue (reservation.manage.own, pinned by
 * `teacherId`). Refuses when the class's `sessionBookingMode` is OFF now
 * (`bookingOff`). Re-checks both blocks, enrolment, and the seats under the
 * locks; makes the `StudentProfile` only now. Audited `sessionBooking.confirm`
 * in the same transaction.
 */
export async function confirmBooking(
  tx: Prisma.TransactionClient,
  centerId: string,
  bookingId: string,
  resolvedBy: string,
  options: ResolveOptions = {},
): Promise<ResolveBookingResult> {
  const loaded = await loadPendingForResolve(tx, centerId, bookingId, options);
  if (!loaded.ok) return loaded;
  const { booking, session, target } = loaded;

  // The branch closed single-session booking after this one was requested: a
  // pending booking can no longer be confirmed (it can still be rejected), and
  // already-CONFIRMED ones are untouched — this only guards the PENDING → CONFIRMED step.
  // Y16: a revision follows its own mode.
  if (target.mode === "OFF") return { ok: false, error: "bookingOff" };

  if (await isBlockedFromBooking(tx, centerId, session, target, booking.studentId)) {
    return { ok: false, error: "studentBlocked" };
  }
  const profile = await tx.studentProfile.findFirst({
    where: { userId: booking.studentId, centerId },
    select: { id: true, active: true },
  });
  if (profile && !profile.active) return { ok: false, error: "studentBlocked" };
  if (profile) {
    const already = await enrolledOrCheckedIn(tx, centerId, session, profile.id);
    if (already) return { ok: false, error: already };
  }

  const seat = await lockAndCheckSeat(tx, centerId, session, target);
  if (seat) return { ok: false, error: seat };

  const user = await tx.user.findUniqueOrThrow({ where: { id: booking.studentId } });
  await ensureStudentProfile(tx, centerId, user);

  const now = options.now ?? new Date();
  // Conditional on still PENDING: a concurrent resolve of the same row loses.
  const updated = await tx.sessionBooking.updateMany({
    where: scopedWhere(centerId, { id: booking.id, status: PENDING }),
    data: { status: CONFIRMED, resolvedAt: now, resolvedBy },
  });
  if (updated.count === 0) return { ok: false, error: "notPending" };

  await writeAuditRow(tx, {
    centerId,
    actorUserId: resolvedBy,
    action: "sessionBooking.confirm",
    entityType: "SessionBooking",
    entityId: booking.id,
    before: { status: PENDING },
    after: { status: CONFIRMED, sessionId: booking.sessionId, ...(options.via ? { via: options.via } : {}) },
  });
  // W1: the student's notice commits with the approval (D-W12).
  await notifyBookingResolved(tx, booking, "approved");
  return { ok: true, booking: await tx.sessionBooking.findUniqueOrThrow({ where: { id: booking.id } }) };
}

/**
 * Rejects a PENDING booking (no cooling-off). Audited `sessionBooking.reject`.
 * Switched off by a joining option rather than declined by a person
 * (D-BUG2-9): no `resolvedBy`, and the notice says requests are closed for now.
 */
export async function rejectBooking(
  tx: Prisma.TransactionClient,
  centerId: string,
  bookingId: string,
  resolvedBy: string,
  options: ResolveOptions = {},
): Promise<ResolveBookingResult> {
  const loaded = await loadPendingForResolve(tx, centerId, bookingId, options);
  if (!loaded.ok) return loaded;
  const { booking } = loaded;

  const closed = options.via === "joiningOption";
  const updated = await tx.sessionBooking.updateMany({
    where: scopedWhere(centerId, { id: booking.id, status: PENDING }),
    data: { status: "REJECTED", resolvedAt: options.now ?? new Date(), resolvedBy: closed ? null : resolvedBy },
  });
  if (updated.count === 0) return { ok: false, error: "notPending" };

  await writeAuditRow(tx, {
    centerId,
    actorUserId: resolvedBy,
    action: "sessionBooking.reject",
    entityType: "SessionBooking",
    entityId: booking.id,
    before: { status: PENDING },
    after: { status: "REJECTED", sessionId: booking.sessionId, ...(options.via ? { via: options.via } : {}) },
  });
  await notifyBookingResolved(tx, booking, closed ? "closed" : "declined");
  return { ok: true, booking: await tx.sessionBooking.findUniqueOrThrow({ where: { id: booking.id } }) };
}

// ── Cancel ──────────────────────────────────────────────────────────────────

export type CancelBookingResult =
  | { ok: true; booking: SessionBooking }
  | { ok: false; error: "notFound" | "notOpen" | "tooLate" };

/**
 * A student withdrawing their own PENDING or CONFIRMED booking, until the
 * session starts. Pinned to `studentId` as well as `centerId`, so a guessed
 * id of someone else's booking is "not found".
 */
export async function cancelBookingByStudent(
  db: Db,
  centerId: string,
  bookingId: string,
  studentUserId: string,
  now: Date = new Date(),
): Promise<CancelBookingResult> {
  const booking = await db.sessionBooking.findFirst({
    where: scopedWhere(centerId, { id: bookingId, studentId: studentUserId }),
    include: { session: { select: BOOKABLE_NOW_SELECT } },
  });
  if (!booking) return { ok: false, error: "notFound" };
  if (!OPEN_STATUSES.includes(booking.status) || booking.sessionAttendeeId) return { ok: false, error: "notOpen" };
  // AA10: a workspace one-time session booked through its link may be cancelled
  // too, until it starts — the same rule as every other booking.
  const s = booking.session;
  const open = s.status === "SCHEDULED" && s.closedAt === null && s.rescheduledToId === null && !hasSessionStarted(s, now, s.timezone ?? DEFAULT_TIMEZONE);
  if (!open) return { ok: false, error: "tooLate" };

  const updated = await db.sessionBooking.updateMany({
    where: scopedWhere(centerId, { id: booking.id, status: { in: OPEN_STATUSES }, sessionAttendeeId: null }),
    data: { status: "CANCELLED", cancelledAt: now, cancelReason: "STUDENT" },
  });
  if (updated.count === 0) return { ok: false, error: "notOpen" };
  return { ok: true, booking: await db.sessionBooking.findUniqueOrThrow({ where: { id: booking.id } }) };
}

export type StaffCancelBookingResult =
  | { ok: true; booking: SessionBooking }
  | { ok: false; error: "notFound" | "notOpen" | "sessionClosed" };

/**
 * Staff cancelling a CONFIRMED booking that has not arrived — the session
 * page's "Booked — not arrived" list (T7). `cancelReason` STAFF; the seat is
 * freed by the same write (seats are derived from CONFIRMED bookings,
 * `lib/capacity.ts`), and the `sessionBooking.cancel` audit row (ids and
 * statuses only — D-20) commits in the caller's transaction.
 *
 * Gate: the caller checks `approvals.manage`, or — for a teacher —
 * `reservation.manage.own` and passes `teacherId`, which pins the booking to a
 * class that teacher teaches (another teacher's booking at the same branch is
 * "not found", exactly as on the approvals queues). BUG5: a teacher also takes
 * back a booking **they made themselves** on their own session, with
 * `student.manage.own`; `ownOnly` narrows it to those. A PENDING booking is
 * rejected, not cancelled; a booking already checked in, or on a closed
 * session, is history and refused. Unlike the student's own cancel there is no
 * "until the session starts" limit: a booked no-show can be cleared mid-session.
 */
export async function cancelBookingByStaff(
  tx: Prisma.TransactionClient,
  centerId: string,
  bookingId: string,
  cancelledBy: string,
  options: { teacherId?: string; ownOnly?: boolean; via?: "teacher"; now?: Date } = {},
): Promise<StaffCancelBookingResult> {
  const { teacherId } = options;
  const booking = await tx.sessionBooking.findFirst({
    where: scopedWhere(centerId, {
      id: bookingId,
      ...(teacherId
        ? {
            OR: [
              { createdByStaffId: teacherId, session: { teacherId } },
              ...(options.ownOnly ? [] : [{ session: taughtBy(teacherId) }]),
            ],
          }
        : {}),
    }),
    include: { session: { select: { closedAt: true } } },
  });
  if (!booking) return { ok: false, error: "notFound" };
  if (booking.status !== CONFIRMED || booking.sessionAttendeeId) return { ok: false, error: "notOpen" };
  if (booking.session.closedAt) return { ok: false, error: "sessionClosed" };

  const now = options.now ?? new Date();
  // Conditional on still CONFIRMED and not arrived: a check-in that links the
  // booking first wins, and this becomes "not open".
  const updated = await tx.sessionBooking.updateMany({
    where: scopedWhere(centerId, { id: booking.id, status: CONFIRMED, sessionAttendeeId: null }),
    data: { status: "CANCELLED", cancelledAt: now, cancelReason: "STAFF" },
  });
  if (updated.count === 0) return { ok: false, error: "notOpen" };

  await writeAuditRow(tx, {
    centerId,
    actorUserId: cancelledBy,
    action: "sessionBooking.cancel",
    entityType: "SessionBooking",
    entityId: booking.id,
    before: { status: CONFIRMED },
    after: {
      status: "CANCELLED",
      cancelReason: "STAFF",
      sessionId: booking.sessionId,
      ...(options.via ? { via: options.via } : {}),
    },
  });
  return { ok: true, booking: await tx.sessionBooking.findUniqueOrThrow({ where: { id: booking.id } }) };
}

/**
 * Cancelling or rescheduling a session cancels its open bookings, in the
 * caller's transaction (`cancelSession`, `rescheduleSession`). A booking the
 * student already checked in on stays as it is — it is history.
 */
export async function cancelSessionBookings(
  tx: Prisma.TransactionClient,
  centerId: string,
  sessionId: string,
  reason: Extract<SessionBookingCancelReason, "SESSION_CANCELLED" | "SESSION_RESCHEDULED">,
  now: Date = new Date(),
): Promise<number> {
  const result = await tx.sessionBooking.updateMany({
    where: scopedWhere(centerId, { sessionId, status: { in: OPEN_STATUSES }, sessionAttendeeId: null }),
    data: { status: "CANCELLED", cancelledAt: now, cancelReason: reason },
  });
  return result.count;
}

// ── Reads ───────────────────────────────────────────────────────────────────

export type UpcomingSession = {
  id: string;
  date: Date;
  startTime: string;
  endTime: string;
  seats: SeatStatus;
};

/**
 * A class page's "Upcoming sessions": the next sessions that can still be
 * booked (not started, in each session's own timezone), each with its seats
 * as a status — never a count. Scoped to one branch. The read starts at the
 * branch's own today, so already-past days never use up the page's rows.
 */
export async function upcomingBookableSessions(
  db: Db,
  centerId: string,
  classGroup: {
    id: string;
    /** Y6 — the seat limit's over-capacity settings (`classSeatLimit`). */
    overCapacityEnabled: boolean;
    maxStudents: number | null;
    roomId: string | null;
    room: { id: string; name: string; capacity: number } | null;
    extraRooms: { room: { id: string; name: string; capacity: number } }[];
  },
  now: Date = new Date(),
): Promise<UpcomingSession[]> {
  const settings = await db.centerSettings.findUnique({ where: { centerId }, select: { timezone: true } });
  const rows = await db.session.findMany({
    where: scopedWhere(centerId, {
      ...BOOKABLE_SESSION,
      classGroupId: classGroup.id,
      // Y16: a class revision has its own booking settings and its own page
      // (the Revisions tab); the class page lists the class's own sessions.
      kind: "REGULAR" as const,
      date: { gte: todayInTimezone(centreTimeZone(settings), now) },
    }),
    select: { id: true, ...BOOKABLE_NOW_SELECT, endTime: true },
    orderBy: [{ date: "asc" }, { startTime: "asc" }],
    take: UPCOMING_SESSIONS_SHOWN + 4,
  });
  const upcoming = rows.filter((row) => isBookableNow(row, now)).slice(0, UPCOMING_SESSIONS_SHOWN);
  const usage = await sessionsSeatUsage(db, centerId, classGroup.id, upcoming.map((row) => row.id));
  const cap = classSeatLimit(classRoomSetFrom(classGroup).capacity, classGroup);
  return upcoming.map((row) => ({
    id: row.id,
    date: row.date,
    startTime: row.startTime,
    endTime: row.endTime,
    seats: bookingSeatStatus(usage.get(row.id)!, cap),
  }));
}

/** This student's own bookings on the given sessions (id and status by session id). */
export async function studentBookingsBySession(
  db: Db,
  centerId: string,
  studentUserId: string,
  sessionIds: string[],
): Promise<Map<string, { id: string; status: SessionBookingStatus }>> {
  if (sessionIds.length === 0) return new Map();
  const rows = await db.sessionBooking.findMany({
    where: scopedWhere(centerId, { studentId: studentUserId, sessionId: { in: sessionIds } }),
    select: { id: true, sessionId: true, status: true },
  });
  return new Map(rows.map((row) => [row.sessionId, { id: row.id, status: row.status }]));
}

/** What a student-facing booking row reads as, given the clock. */
export type BookingDisplayStatus =
  | "PENDING"
  | "CONFIRMED"
  | "ATTENDED"
  | "EXPIRED"
  | "REJECTED"
  | "CLOSED"
  | "CANCELLED"
  | "CANCELLED_BY_BRANCH"
  | "MOVED";

export function bookingDisplayStatus(
  booking: {
    status: SessionBookingStatus;
    resolvedBy: string | null;
    cancelReason: SessionBookingCancelReason | null;
    sessionAttendeeId: string | null;
    session: Parameters<typeof isBookableNow>[0];
  },
  now: Date,
): BookingDisplayStatus {
  if (booking.sessionAttendeeId) return "ATTENDED";
  if (booking.status === "CANCELLED") {
    if (booking.cancelReason === "SESSION_RESCHEDULED") return "MOVED";
    return booking.cancelReason === "STAFF" ? "CANCELLED_BY_BRANCH" : "CANCELLED";
  }
  if (booking.status === "REJECTED") return closedByOption(booking) ? "CLOSED" : "REJECTED";
  // An open booking whose session started: a pending one expired; a
  // confirmed one simply happened (a no-show writes nothing).
  if (booking.status === "PENDING" && !isBookableNow(booking.session, now)) return "EXPIRED";
  return booking.status;
}
