import type {
  AssessmentType,
  EnrollmentStatus,
  Prisma,
  PrismaClient,
  ReservationStatus,
  SessionBookingStatus,
  SessionKind,
  SessionStatus,
} from "@prisma/client";
// Relative imports on purpose — `npm run check:student-portal` exercises this
// module directly, outside the Next.js runtime (same reasoning as
// lib/db/teacher-portal.ts and lib/db/discover.ts).
import { EXCLUDE_DROP_IN_NO_SHOWS, attendanceDisplay } from "../attendance-rules.ts";
import { CATALOG_OVERRIDE_SELECT, type CatalogNameOverride } from "../catalog.ts";
import {
  DEFAULT_TIMEZONE,
  addDays,
  dateKey,
  earliestTodayAnywhere,
  parseTimeToMinutes,
  startOfUtcDay,
  todayInTimezone,
  zonedDateTimeToUtc,
} from "../scheduling.ts";
import { calendarMonthRange, parseCalendarMonth } from "../calendar.ts";
import { expectedAt, sessionStartsAt } from "../expected-at.ts";
import { ACCESSIBLE_CENTER, LIVE_WORKSPACE, discoverableBy } from "./platform.ts";
import { classPart, sessionPart, type RecordPart } from "./record-part.ts";
import { BOOKABLE_NOW_SELECT, isBookableNow } from "./session-seats.ts";
import { NOT_MOVED_SESSION } from "./slot-conflicts.ts";
import { scopedWhere } from "./tenant-scope.ts";
import type { SessionLabelSource } from "../session-label.ts";

/** Typed so a spread into a Prisma `where` keeps the enum, not `string`. */
const CANCELLED_STATUS: SessionStatus = "CANCELLED";
const ACTIVE_ENROLLMENT: EnrollmentStatus = "ACTIVE";
const PENDING_RESERVATION: ReservationStatus = "PENDING";

/**
 * Cross-center read helpers for the student's own data (M8, mirroring
 * `lib/db/teacher-portal.ts`'s doc-comment almost exactly): a student's
 * blocks, reservations and enrollments legitimately span every center they
 * have ever touched — including a center where a `Reservation` exists but no
 * `StudentProfile` has been created yet (a PENDING request before it is
 * confirmed). That is a different shape than the teacher portal's "one
 * `TenantContext` per center, unioned by the caller": there is no per-center
 * context to loop over here until a `StudentProfile` exists, so these three
 * lookups are filtered by `studentUserId` — the caller's own, server-resolved
 * identity — directly, exactly like `lib/auth/tenant.ts`'s
 * `getUserCenterRelations` already does for `Membership`/`StudentProfile`.
 * That is identity-scoping, not a missing center scope: it can only ever
 * return rows that belong to this one person, across however many centers,
 * never another student's data (docs/02-architecture.md §5).
 */

type Db = PrismaClient | Prisma.TransactionClient;

/** Every block against this student, grouped by the center it was placed at. */
export async function studentBlockedRefsByCenter(
  db: Db,
  studentUserId: string,
): Promise<Map<string, { teacherIds: Set<string>; classGroupIds: Set<string> }>> {
  const rows = await db.studentBlock.findMany({ where: { blockedUserId: studentUserId } });

  const byCenter = new Map<string, { teacherIds: Set<string>; classGroupIds: Set<string> }>();
  for (const row of rows) {
    const entry = byCenter.get(row.centerId) ?? { teacherIds: new Set(), classGroupIds: new Set() };
    if (row.scope === "TEACHER") entry.teacherIds.add(row.refId);
    else entry.classGroupIds.add(row.refId);
    byCenter.set(row.centerId, entry);
  }
  return byCenter;
}

/** This student's reservation status per class, across every center. */
export async function studentReservationStatusByClass(
  db: Db,
  studentUserId: string,
): Promise<Map<string, "PENDING" | "CONFIRMED" | "REJECTED" | "CANCELLED">> {
  const rows = await db.reservation.findMany({
    where: { studentId: studentUserId },
    select: { classGroupId: true, status: true },
  });
  return new Map(rows.map((row) => [row.classGroupId, row.status]));
}

/** This student's own PENDING request for one class at one centre, or null (U8: cancel on the class page). */
export async function studentPendingReservationId(
  db: Db,
  centerId: string,
  studentUserId: string,
  classGroupId: string,
): Promise<string | null> {
  const row = await db.reservation.findFirst({
    where: scopedWhere(centerId, { classGroupId, studentId: studentUserId, status: PENDING_RESERVATION }),
    select: { id: true },
  });
  return row?.id ?? null;
}

/** Every class this student is actively enrolled in, across every center. */
export async function studentActiveEnrollmentClassIds(
  db: Db,
  studentUserId: string,
): Promise<Set<string>> {
  const rows = await db.enrollment.findMany({
    where: { status: "ACTIVE", studentProfile: { userId: studentUserId } },
    select: { classGroupId: true },
  });
  return new Set(rows.map((row) => row.classGroupId));
}

/**
 * "My reservations" (spec §4.3): every request this student has ever made.
 *
 * This is the one catalog-display read in this module that genuinely can't
 * push a `selections: { where: { centerId } }` filter into the query itself
 * (M13): it's identity-scoped across every centre the student ever
 * reserved at, so there is no single `centerId` to filter the nested
 * include by. Instead it batch-resolves the distinct (centre, catalog id)
 * pairs actually present in the result — one extra query, not one per row —
 * and attaches a `selections` array to each subject/grade matching the same
 * shape a single-centre nested include would have produced, so
 * `lib/catalog.ts`'s `catalogLabelWithSelection` reads it back identically.
 */
export async function listReservationsForStudent(db: Db, studentUserId: string) {
  const rows = await db.reservation.findMany({
    // U5: a branch a platform admin deleted takes its requests with it.
    where: { studentId: studentUserId, center: { deletedAt: null } },
    orderBy: [{ requestedAt: "desc" }, { id: "desc" }],
    include: {
      center: { select: { id: true, name: true, nameEn: true, logoPath: true, themeColor: true } },
      classGroup: { select: CROSS_CENTRE_CLASS_LABEL_SELECT },
    },
  });
  const labelled = await withCentreCatalogNames(db, rows.map((row) => row.classGroup));
  return rows.map((row, index) => ({ ...row, classGroup: labelled[index] }));
}

/** A class's catalog labels as an identity-scoped (cross-centre) read selects them. */
const CROSS_CENTRE_CLASS_LABEL_SELECT = {
  id: true,
  centerId: true,
  subjectId: true,
  gradeId: true,
  educationSystemId: true,
  subject: { select: { nameAr: true, nameEn: true } },
  grade: { select: { nameAr: true, nameEn: true } },
  educationSystem: { select: { nameAr: true, nameEn: true } },
} satisfies Prisma.ClassGroupSelect;

type CrossCentreClassLabel = Prisma.ClassGroupGetPayload<{ select: typeof CROSS_CENTRE_CLASS_LABEL_SELECT }>;

/**
 * The centre-local display names for classes read across centres (M13): one
 * batched query over the distinct (centre, catalog id) pairs present, attached
 * as a `selections` array in the shape a single-centre nested include has, so
 * `lib/catalog.ts`'s `catalogLabelWithSelection` reads it back identically.
 */
async function withCentreCatalogNames(db: Db, classes: CrossCentreClassLabel[]) {
  type Pair = { kind: "SUBJECT" | "GRADE" | "EDUCATION_SYSTEM"; centerId: string; catalogId: string };
  const pairsByKey = new Map<string, Pair>();
  for (const row of classes) {
    const named = [
      ["SUBJECT", row.subjectId],
      ["GRADE", row.gradeId],
      ["EDUCATION_SYSTEM", row.educationSystemId],
    ] as const;
    for (const [kind, catalogId] of named) {
      if (catalogId) pairsByKey.set(`${kind}:${row.centerId}:${catalogId}`, { kind, centerId: row.centerId, catalogId });
    }
  }
  const pairs = [...pairsByKey.values()];

  const selections = pairs.length
    ? await db.centerCatalogSelection.findMany({
        where: {
          OR: pairs.map((pair) =>
            pair.kind === "SUBJECT"
              ? { kind: "SUBJECT" as const, centerId: pair.centerId, subjectId: pair.catalogId }
              : pair.kind === "GRADE"
                ? { kind: "GRADE" as const, centerId: pair.centerId, gradeId: pair.catalogId }
                : { kind: "EDUCATION_SYSTEM" as const, centerId: pair.centerId, educationSystemId: pair.catalogId },
          ),
        },
        select: {
          centerId: true,
          kind: true,
          subjectId: true,
          gradeId: true,
          educationSystemId: true,
          ...CATALOG_OVERRIDE_SELECT,
        },
      })
    : [];

  const overrideByKey = new Map<string, CatalogNameOverride>();
  for (const selection of selections) {
    const catalogId = selection.subjectId ?? selection.gradeId ?? selection.educationSystemId;
    if (catalogId) {
      overrideByKey.set(`${selection.kind}:${selection.centerId}:${catalogId}`, {
        displayNameAr: selection.displayNameAr,
        displayNameEn: selection.displayNameEn,
      });
    }
  }

  const withDisplayName = (
    kind: "SUBJECT" | "GRADE" | "EDUCATION_SYSTEM",
    centerId: string,
    catalogId: string | null,
  ): CatalogNameOverride[] => {
    const override = catalogId ? overrideByKey.get(`${kind}:${centerId}:${catalogId}`) : undefined;
    return [override ?? { displayNameAr: null, displayNameEn: null }];
  };

  return classes.map((row) => ({
    ...row,
    subject: row.subject
      ? { ...row.subject, selections: withDisplayName("SUBJECT", row.centerId, row.subjectId) }
      : null,
    grade: row.grade
      ? { ...row.grade, selections: withDisplayName("GRADE", row.centerId, row.gradeId) }
      : null,
    educationSystem: row.educationSystem
      ? { ...row.educationSystem, selections: withDisplayName("EDUCATION_SYSTEM", row.centerId, row.educationSystemId) }
      : null,
  }));
}

/**
 * "My requests → Session bookings" (F6): every single-session booking this
 * student has made, across every branch — read by their own `studentId`,
 * like the reservations above. Carries the replacement session's date for one
 * a reschedule cancelled ("moved to <date> — book again").
 */
export async function listBookingsForStudent(db: Db, studentUserId: string) {
  const rows = await db.sessionBooking.findMany({
    where: { studentId: studentUserId, center: { deletedAt: null } },
    orderBy: [{ requestedAt: "desc" }, { id: "desc" }],
    take: 100,
    select: {
      id: true,
      centerId: true,
      status: true,
      resolvedBy: true,
      cancelReason: true,
      requestedAt: true,
      sessionAttendeeId: true,
      center: {
        select: {
          id: true,
          name: true,
          nameEn: true,
          // BUG4 (D-BUG4-10): "Book again" opens the class in Discover, which may not
          // show them this branch. Counted inside this read, so the page asks nothing more.
          _count: { select: { classGroups: { where: { center: discoverableBy(studentUserId) } } } },
        },
      },
      session: {
        select: {
          id: true,
          classGroupId: true,
          // Y16 — a revision (a one-time one has no class: its own title names it).
          kind: true,
          title: true,
          status: true,
          closedAt: true,
          rescheduledToId: true,
          date: true,
          startTime: true,
          endTime: true,
          timezone: true,
          rescheduledTo: { select: { date: true, startTime: true } },
          classGroup: { select: CROSS_CENTRE_CLASS_LABEL_SELECT },
        },
      },
    },
  });
  const classes = rows.flatMap((row) => (row.session.classGroup ? [row.session.classGroup] : []));
  const labelled = new Map((await withCentreCatalogNames(db, classes)).map((row) => [row.id, row]));
  return rows.map(({ center: { _count, ...center }, ...row }) => ({
    ...row,
    center,
    /** Its class can be opened in Discover: the branch is listed, or they are its student. */
    listed: _count.classGroups > 0,
    session: {
      ...row.session,
      classGroup: row.session.classGroup ? labelled.get(row.session.classGroup.id)! : null,
    },
  }));
}

// ── Schedule: one center's slice, unioned by the caller (getStudentContexts) ─

/**
 * Fields a schedule card renders — never a full include. A function of
 * `centerId`, not a static object (M13): `subject`/`grade` each carry a
 * nested, centre-scoped `selections` lookup so a student sees this centre's
 * own rename when it has one.
 */
function studentUpcomingSessionInclude(centerId: string) {
  const withSelection = { include: { selections: { where: { centerId } } } } as const;
  return {
    classGroup: { include: { subject: withSelection, grade: withSelection, educationSystem: withSelection, room: true } },
    // R5 — a one-time session's own subject/grade (no class).
    subject: withSelection,
    grade: withSelection,
    educationSystem: withSelection,
    room: true,
    // U2 — "Moved from <date, time>" on a replacement.
    rescheduledFrom: { select: { date: true, startTime: true } },
  } satisfies Prisma.SessionInclude;
}

/**
 * Every future, non-cancelled session for this student's active enrollments
 * at one center. R4: never a deactivated class's — its enrolments stay
 * ACTIVE so reactivating restores it, but it is off every forward-looking
 * list meanwhile.
 *
 * U7: the calendar reads one month — `toDate` bounds it, and
 * `includeCancelled` keeps that month's cancelled sessions (shown struck
 * through). Every other rule is the schedule's own.
 *
 * Z4 (D-Z04): only the sessions the student is **expected** at
 * (`expectedAt`, lib/expected-at.ts — the one rule): each enrolment from its
 * own `activeSince` on, so a session of the class that started before they
 * joined (or rejoined) is not theirs. The database narrows by day (one day of
 * slack for the timezone), the rule decides to the minute.
 */
export async function studentUpcomingSessions(
  db: Db,
  centerId: string,
  studentProfileId: string,
  fromDate: Date,
  options: { toDate?: Date; includeCancelled?: boolean; known?: ScheduleBasis; part?: RecordPart } = {},
) {
  const { enrolments, centreZone } = options.known ?? (await scheduleBasis(db, centerId, studentProfileId, options.part));
  if (enrolments.length === 0) return [];
  const byClass = new Map(enrolments.map((row) => [row.classGroupId, row]));
  const rows = await db.session.findMany({
    where: scopedWhere(centerId, {
      date: options.toDate ? { gte: fromDate, lte: options.toDate } : { gte: fromDate },
      ...(options.includeCancelled ? {} : { status: { not: CANCELLED_STATUS } }),
      // U2 — a session rescheduled away is off the schedule; its replacement is on it.
      ...NOT_MOVED_SESSION,
      classGroup: { active: true },
      AND: sessionPart(options.part),
      OR: enrolments.map((row) => ({
        classGroupId: row.classGroupId,
        date: { gte: addDays(startOfUtcDay(row.activeSince), -1) },
      })),
    }),
    include: studentUpcomingSessionInclude(centerId),
    orderBy: [{ date: "asc" }, { startTime: "asc" }],
    take: 100,
  });
  return rows.filter((session) => {
    const enrolment = session.classGroupId ? byClass.get(session.classGroupId) : undefined;
    return enrolment !== undefined && expectedAt(enrolment, session, session.timezone ?? centreZone);
  });
}

/** What every schedule read asks first. `studentScheduleAt` asks once and reads twice with it (ADD1). */
type ScheduleBasis = { enrolments: { classGroupId: string; status: EnrollmentStatus; activeSince: Date }[]; centreZone: string };

const activeEnrolments = (db: Db, centerId: string, studentProfileId: string, part: RecordPart | undefined) =>
  db.enrollment.findMany({
    where: scopedWhere(centerId, { studentProfileId, status: ACTIVE_ENROLLMENT, classGroup: { active: true, ...classPart(part) } }),
    select: { classGroupId: true, status: true, activeSince: true },
  });

async function scheduleBasis(db: Db, centerId: string, studentProfileId: string, part: RecordPart | undefined): Promise<ScheduleBasis> {
  const [enrolments, settings] = await Promise.all([
    activeEnrolments(db, centerId, studentProfileId, part),
    db.centerSettings.findUnique({ where: { centerId }, select: { timezone: true } }),
  ]);
  return { enrolments, centreZone: settings?.timezone ?? DEFAULT_TIMEZONE };
}

/** A booking that still holds (or asks for) a seat — the only ones a schedule shows. */
const SCHEDULE_BOOKING_STATUSES: SessionBookingStatus[] = ["PENDING", "CONFIRMED"];

export type BookedUpcomingSession = {
  bookingId: string;
  /** CONFIRMED reads "Booked", PENDING reads "Requested". */
  bookingStatus: "PENDING" | "CONFIRMED";
  centerId: string;
  centerName: string;
  centerNameEn: string | null;
  session: Prisma.SessionGetPayload<{ include: ReturnType<typeof studentUpcomingSessionInclude> }>;
};

/**
 * F6 follow-up (T7): the upcoming sessions a student has **booked** (single
 * session, not enrolled) — read-only, no write path. A CONFIRMED booking is
 * "Booked"; a PENDING one is "Requested" for as long as its session can still
 * be booked (once it has started it reads as expired and drops out, as on My
 * requests). Cancelled, rejected, expired, moved (rescheduled) and cancelled
 * sessions never appear, and neither does a closed session.
 *
 * `bookingWhere` is the one place a caller scopes the read: the student's own
 * id (identity-scoped, like `listBookingsForStudent` — a PENDING booking can
 * sit at a branch where no `StudentProfile` exists yet) or one branch's child
 * (`childBookedUpcoming`). Each branch's session rows are then fetched with
 * that branch's own `centerId` filter and its own catalog renames.
 *
 * FIX1 (D-FIX1-1): the room of a teacher's private class is internal (D-W38),
 * so it is dropped **here**: no reader of a booking, the student's or the
 * parent's, has one to show or to send.
 */
async function bookedUpcoming(
  db: Db,
  bookingWhere: Prisma.SessionBookingWhereInput,
  now: Date,
  part?: RecordPart,
): Promise<BookedUpcomingSession[]> {
  const rows = await db.sessionBooking.findMany({
    where: {
      ...bookingWhere,
      status: { in: SCHEDULE_BOOKING_STATUSES },
      // AA10 (D-AA10-6): a booking made through a workspace's registration
      // link shows too, in a live workspace. A one-time session counts at both:
      // a link books one there, and a teacher adds a student to one at a branch
      // (BUG5, D-BUG5-4). A PENDING one still answers to `isBookableNow` below.
      OR: [{ center: ACCESSIBLE_CENTER }, { center: LIVE_WORKSPACE }],
      // Bookings across branches: a floor safe in any frozen zone; each row
      // is then judged in its own session's zone below.
      session: { status: "SCHEDULED", closedAt: null, rescheduledToId: null, date: { gte: earliestTodayAnywhere(now) }, AND: sessionPart(part) },
    },
    orderBy: [{ session: { date: "asc" } }, { session: { startTime: "asc" } }],
    take: 100,
    select: {
      id: true,
      centerId: true,
      status: true,
      center: { select: { name: true, nameEn: true, kind: true } },
      session: {
        select: { id: true, ...BOOKABLE_NOW_SELECT },
      },
    },
  });

  const shown = rows.filter((row) =>
    row.status === "PENDING"
      ? isBookableNow(row.session, now)
      : row.session.date.getTime() >= todayInTimezone(row.session.timezone ?? DEFAULT_TIMEZONE, now).getTime(),
  );

  const idsByCenter = new Map<string, string[]>();
  for (const row of shown) idsByCenter.set(row.centerId, [...(idsByCenter.get(row.centerId) ?? []), row.session.id]);
  const sessions = new Map<string, Awaited<ReturnType<typeof loadBookedSessions>>[number]>();
  for (const [centerId, ids] of idsByCenter) {
    for (const session of await loadBookedSessions(db, centerId, ids)) sessions.set(session.id, session);
  }

  return shown.flatMap((row) => {
    const found = sessions.get(row.session.id);
    const session = found && row.center.kind === "PERSONAL" ? withoutRoom(found) : found;
    return session
      ? [{ bookingId: row.id, bookingStatus: row.status as "PENDING" | "CONFIRMED", centerId: row.centerId, centerName: row.center.name, centerNameEn: row.center.nameEn, session }]
      : [];
  });
}

/** The same session with no room: neither its own nor its class's. */
function withoutRoom(session: BookedUpcomingSession["session"]): BookedUpcomingSession["session"] {
  return { ...session, room: null, classGroup: session.classGroup && { ...session.classGroup, room: null } };
}

function loadBookedSessions(db: Db, centerId: string, sessionIds: string[]) {
  return db.session.findMany({
    where: scopedWhere(centerId, { id: { in: sessionIds } }),
    include: studentUpcomingSessionInclude(centerId),
  });
}

/** Every upcoming session this student has booked or requested, across every branch. */
export function studentBookedUpcoming(db: Db, studentUserId: string, now: Date = new Date()) {
  return bookedUpcoming(db, { studentId: studentUserId }, now);
}

/** The same read for one child at one branch — the parent portal's mirror, of the part the parent may see. */
export function childBookedUpcoming(db: Db, centerId: string, studentProfileId: string, now: Date, part: RecordPart) {
  return bookedUpcoming(
    db,
    scopedWhere(centerId, { student: { studentProfiles: { some: { id: studentProfileId, centerId } } } }),
    now,
    part,
  );
}

/**
 * Past attendance for this student at one center — read from `SessionAttendee`
 * rather than the enrollment's schedule, because "past" must show what
 * actually happened (attended/absent/paid), not just what was scheduled.
 * Covers drop-in sessions too, since a `SessionAttendee` row exists for those
 * as well (docs/01 §1 principle 4).
 */
export function studentPastAttendance(
  db: Db,
  centerId: string,
  studentProfileId: string,
  uptoDate: Date,
  // U7: the calendar's month start — a bounded read of the same rows.
  options: { fromDate?: Date; part?: RecordPart } = {},
) {
  return db.sessionAttendee.findMany({
    where: scopedWhere(centerId, {
      studentProfileId,
      session: { date: options.fromDate ? { gte: options.fromDate, lt: uptoDate } : { lt: uptoDate }, AND: sessionPart(options.part) },
      // T5 — a drop-in's ABSENT row is a "never really came" record, not a
      // past session (lib/attendance-rules.ts).
      ...EXCLUDE_DROP_IN_NO_SHOWS,
    }),
    include: {
      // AA12: the same session shape the upcoming rows read (a one-time
      // session's own subject/grade, R5; the class's room; the note for students).
      session: { include: studentUpcomingSessionInclude(centerId) },
      payments: { where: { voided: false }, orderBy: [{ recordedAt: "desc" }, { id: "desc" }], take: 1 },
    },
    orderBy: { session: { date: "desc" } },
    take: 100,
  });
}

// ── Calendar (U7): one branch's month, from the schedule's own reads ────────

export type StudentCalendarStatus = "PRESENT" | "LATE" | "ABSENT" | "UPCOMING" | "BOOKED" | "REQUESTED" | "CANCELLED";

export type StudentCalendarEntry = {
  sessionId: string;
  centerId: string;
  date: Date;
  startTime: string;
  endTime: string;
  status: StudentCalendarStatus;
  /** BUG7 — a revision or an exam session is tagged. */
  kind: SessionKind;
  /** The session as `sessionLabelParts` reads it. */
  session: SessionLabelSource;
  roomName: string | null;
  /** U8 — the class an enrolled session belongs to (the student's "Leave class"). */
  classGroupId: string | null;
  /** W8b — who teaches it, for a workspace row's teacher name (`teacherDisplayNames`). */
  teacherId: string;
  /** U8 — a booked or requested session's booking, and whether it can still be cancelled. */
  bookingId?: string;
  canCancel?: boolean;
};

type CalendarSessionRow = SessionLabelSource & {
  id: string;
  kind: SessionKind;
  classGroupId: string | null;
  teacherId: string;
  date: Date;
  startTime: string;
  endTime: string;
  room: { name: string } | null;
  classGroup: (SessionLabelSource["classGroup"] & { room?: { name: string } | null }) | null;
};

/**
 * One branch's month for a student's (or, through the parent portal, a
 * child's) calendar — built only from the schedule's own reads and rules:
 * - an enrolled session from the branch's `today` on is **Upcoming**, and a
 *   cancelled one in the month is **Cancelled** (`studentUpcomingSessions`,
 *   bounded to the month, cancelled kept);
 * - what happened is the attendance row (`studentPastAttendance`, bounded):
 *   **Present / Late / Absent** — `attendanceDisplay` with the session's own
 *   closed state, so a live session's "not arrived" stays Upcoming for an
 *   enrolled student and a drop-in who never came (T5) shows nothing;
 * - a moved original (U2) never appears — both reads already leave it out
 *   or it is skipped here — and a cancelled session never reads as attended.
 * Single sessions booked or requested are the caller's (`studentBookedUpcoming`
 * / `childBookedUpcoming`): an enrolled session wins over a booking.
 */
export async function studentCalendarMonth(
  db: Db,
  centerId: string,
  studentProfileId: string,
  range: { start: Date; end: Date },
  today: Date,
  part?: RecordPart,
): Promise<StudentCalendarEntry[]> {
  const [enrolled, attended] = await Promise.all([
    studentUpcomingSessions(db, centerId, studentProfileId, range.start, { toDate: range.end, includeCancelled: true, part }),
    studentPastAttendance(db, centerId, studentProfileId, addDays(range.end, 1), { fromDate: range.start, part }),
  ]);

  const bySession = new Map<string, StudentCalendarEntry>();
  const entry = (session: CalendarSessionRow, status: StudentCalendarStatus): StudentCalendarEntry => ({
    sessionId: session.id,
    centerId,
    date: session.date,
    startTime: session.startTime,
    endTime: session.endTime,
    status,
    kind: session.kind,
    session,
    roomName: session.room?.name ?? session.classGroup?.room?.name ?? null,
    classGroupId: session.classGroupId,
    teacherId: session.teacherId,
  });

  for (const session of enrolled) {
    if (session.status === CANCELLED_STATUS) bySession.set(session.id, entry(session, "CANCELLED"));
    else if (session.date.getTime() >= today.getTime()) bySession.set(session.id, entry(session, "UPCOMING"));
  }
  for (const row of attended) {
    if (row.session.rescheduledToId !== null || row.session.status === CANCELLED_STATUS) continue;
    const shown = attendanceDisplay(row, row.session.closedAt !== null);
    if (shown === "NOT_ARRIVED") continue;
    bySession.set(row.session.id, entry(row.session, shown));
  }
  return [...bySession.values()];
}

/** A booked or requested single session as a calendar entry — unless the student is enrolled in it. */
export function bookedCalendarEntries(
  booked: BookedUpcomingSession[],
  range: { start: Date; end: Date },
  enrolledSessionIds: Set<string>,
  now: Date = new Date(),
): StudentCalendarEntry[] {
  return booked
    .filter(
      (entry) =>
        !enrolledSessionIds.has(entry.session.id) &&
        entry.session.date.getTime() >= range.start.getTime() &&
        entry.session.date.getTime() <= range.end.getTime(),
    )
    .map((entry) => ({
      sessionId: entry.session.id,
      centerId: entry.centerId,
      date: entry.session.date,
      startTime: entry.session.startTime,
      endTime: entry.session.endTime,
      status: entry.bookingStatus === "CONFIRMED" ? "BOOKED" : "REQUESTED",
      kind: entry.session.kind,
      session: entry.session,
      roomName: entry.session.room?.name ?? entry.session.classGroup?.room?.name ?? null,
      classGroupId: entry.session.classGroupId,
      teacherId: entry.session.teacherId,
      bookingId: entry.bookingId,
      // Until the session starts — the same rule `cancelBookingByStudent` re-checks.
      canCancel: isBookableNow(entry.session, now),
    }));
}

// ── AA12 (T51): Now and Past — a session that has started is never lost ─────

/**
 * How many days back a schedule lists (UP1, D-UP1-6): what happened, and an
 * enrolled session with no attendance row yet ("Not marked yet"). Everything
 * before it is under "Earlier sessions", a month at a time (`studentEarlierSessions`).
 */
export const SCHEDULE_PAST_DAYS = 7;

/** The first day a schedule lists; the day before it is "earlier". */
export const schedulePastStart = (today: Date): Date => addDays(today, -SCHEDULE_PAST_DAYS);

/** Where a session is in its own day: not started, running (start ≤ now < end), or over (past its end, or closed). */
export type SessionPhase = "UPCOMING" | "LIVE" | "ENDED";

/**
 * AA12 (T51, D-AA12-8): the one rule for a schedule's three lists. Closed
 * (ended early, or the day's close) is ENDED; otherwise the session's start
 * and end in its own frozen timezone (D-14) decide — so a session closed
 * before its end time, or past its end time and not closed yet, is ENDED.
 * Pure: the gates call it with a pinned `now`.
 */
export function sessionPhase(
  session: { date: Date; startTime: string; endTime: string; closedAt: Date | null; timezone?: string | null },
  centreZone: string,
  now: Date,
): SessionPhase {
  if (session.closedAt) return "ENDED";
  const zone = session.timezone ?? centreZone;
  if (now.getTime() < sessionStartsAt(session, zone).getTime()) return "UPCOMING";
  const end = zonedDateTimeToUtc(dateKey(session.date), parseTimeToMinutes(session.endTime), zone);
  return now.getTime() < end.getTime() ? "LIVE" : "ENDED";
}

/** What a started session shows for this student: the attendance, or "not marked yet" (T5: never "Absent" before the close). */
export type ScheduleStatus = "PRESENT" | "LATE" | "ABSENT" | "NOT_MARKED";

export function scheduleStatus(
  row: { isDropIn: boolean; attendanceStatus: "PRESENT" | "LATE" | "ABSENT" } | null,
  sessionClosed: boolean,
): ScheduleStatus {
  if (!row) return "NOT_MARKED";
  const shown = attendanceDisplay(row, sessionClosed);
  return shown === "NOT_ARRIVED" ? "NOT_MARKED" : shown;
}

export type ScheduleSessionRow = Prisma.SessionGetPayload<{ include: ReturnType<typeof studentUpcomingSessionInclude> }>;

/** A session that has started (or ended), with this student's attendance in it. */
export type StartedScheduleEntry = {
  session: ScheduleSessionRow;
  /** The student's own row — null when nothing is recorded yet. */
  attendeeId: string | null;
  isDropIn: boolean;
  status: ScheduleStatus;
  /** ADD5 (D-ADD5-8): absent because they came and were not let in — what it was about. */
  notLetIn: AssessmentType | null;
  /** Running now: start ≤ now < end, not closed — it is also in "Now". */
  live: boolean;
  /** The latest non-voided payment on the row (a branch shows it; a workspace never does). */
  payments: { amount: number }[];
};

/**
 * AA12 (T51, D-AA12-8): one branch's (or workspace's) schedule for a student,
 * split by `sessionPhase` — the student's page and the parent's mirror both
 * read it, so the two can never differ:
 * - **upcoming**: the sessions they are expected at (`studentUpcomingSessions`)
 *   that have not started;
 * - **started**: everything that has started — each enrolled session from
 *   today, and every enrolled session and attendance row of the last
 *   `SCHEDULE_PAST_DAYS` days (today's included; UP1) — with its
 *   status: Present / Late / Absent, or **Not marked yet** while nothing is
 *   recorded (or only a live session's "not arrived"). A live one is flagged
 *   for "Now". Never missing from both lists.
 * Booked single sessions are the caller's (`splitBookedSessions`).
 *
 * ADD7: `part` is a parent's, when they may see only one teacher's classes and
 * sessions of the record (lib/db/record-part.ts); the student's own page has none.
 */
export async function studentScheduleAt(
  db: Db,
  centerId: string,
  studentProfileId: string,
  centreZone: string,
  now: Date,
  part?: RecordPart,
): Promise<{ upcoming: ScheduleSessionRow[]; started: StartedScheduleEntry[] }> {
  const today = todayInTimezone(centreZone, now);
  const known = { enrolments: await activeEnrolments(db, centerId, studentProfileId, part), centreZone };
  // Two bounded reads, so the lookback never eats into the upcoming list's 100 rows.
  const [recent, fromToday, history] = await Promise.all([
    studentUpcomingSessions(db, centerId, studentProfileId, schedulePastStart(today), { toDate: addDays(today, -1), known, part }),
    studentUpcomingSessions(db, centerId, studentProfileId, today, { known, part }),
    studentPastAttendance(db, centerId, studentProfileId, addDays(today, 1), { fromDate: schedulePastStart(today), part }),
  ]);
  const enrolled = [...recent, ...fromToday];
  const rowBySession = new Map(history.map((row) => [row.sessionId, row]));
  const upcoming: ScheduleSessionRow[] = [];
  const started = new Map<string, StartedScheduleEntry>();

  for (const session of enrolled) {
    const phase = sessionPhase(session, centreZone, now);
    if (phase === "UPCOMING") {
      upcoming.push(session);
      continue;
    }
    const row = rowBySession.get(session.id) ?? null;
    started.set(session.id, {
      session,
      attendeeId: row?.id ?? null,
      isDropIn: row?.isDropIn ?? false,
      status: scheduleStatus(row, session.closedAt !== null),
      notLetIn: row?.notLetIn ?? null,
      live: phase === "LIVE",
      payments: row?.payments ?? [],
    });
  }
  for (const row of history) {
    if (started.has(row.sessionId)) continue;
    const entry = recordedEntry(row, centreZone, now);
    if (entry) started.set(row.sessionId, entry);
  }
  return { upcoming, started: [...started.values()] };
}

/** One attendance row as a schedule shows it; null when it is not one to show. */
function recordedEntry(
  row: Awaited<ReturnType<typeof studentPastAttendance>>[number],
  centreZone: string,
  now: Date,
): StartedScheduleEntry | null {
  // U2 — a moved original never shows; a cancelled one is never "attended".
  if (row.session.rescheduledToId !== null || row.session.status === CANCELLED_STATUS) return null;
  const phase = sessionPhase(row.session, centreZone, now);
  // Checked in before the start: still Upcoming (an enrolled one is listed there already).
  if (phase === "UPCOMING") return null;
  return {
    session: row.session,
    attendeeId: row.id,
    isDropIn: row.isDropIn,
    status: scheduleStatus(row, row.session.closedAt !== null),
    notLetIn: row.notLetIn,
    live: phase === "LIVE",
    payments: row.payments,
  };
}

export type EarlierSessionsRead = {
  entries: StartedScheduleEntry[];
  /** The nearest day with a session before what was asked for, and the nearest after it (still "earlier"). */
  older: Date | null;
  newer: Date | null;
};

/**
 * UP1 (D-UP1-6): what this student did at one place before the days the schedule
 * lists — the days asked for (a month, or the one day of the date filter), never
 * reaching into those the schedule has. `null` asks only whether there is any.
 * The attendance rows and their rules are the schedule's own, and `part` is a
 * parent's, as everywhere.
 */
export async function studentEarlierSessions(
  db: Db,
  centerId: string,
  studentProfileId: string,
  centreZone: string,
  now: Date,
  days: { start: Date; end: Date } | null,
  part?: RecordPart,
): Promise<EarlierSessionsRead> {
  const listedFrom = schedulePastStart(todayInTimezone(centreZone, now));
  const nearest = (date: Prisma.DateTimeFilter, order: "asc" | "desc") =>
    db.sessionAttendee
      .findFirst({
        where: scopedWhere(centerId, {
          studentProfileId,
          session: { date, status: { not: CANCELLED_STATUS }, ...NOT_MOVED_SESSION, AND: sessionPart(part) },
          ...EXCLUDE_DROP_IN_NO_SHOWS,
        }),
        orderBy: { session: { date: order } },
        select: { session: { select: { date: true } } },
      })
      .then((row) => row?.session.date ?? null);
  if (!days) return { entries: [], older: await nearest({ lt: listedFrom }, "desc"), newer: null };

  const after = addDays(days.end, 1);
  const until = after < listedFrom ? after : listedFrom;
  const [rows, older, newer] = await Promise.all([
    days.start < until ? studentPastAttendance(db, centerId, studentProfileId, until, { fromDate: days.start, part }) : [],
    nearest({ lt: days.start < listedFrom ? days.start : listedFrom }, "desc"),
    after < listedFrom ? nearest({ gte: after, lt: listedFrom }, "asc") : null,
  ]);
  return { entries: rows.flatMap((row) => recordedEntry(row, centreZone, now) ?? []), older, newer };
}

/** A day typed in an address ("YYYY-MM-DD"), or null. */
export function scheduleDay(raw: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return null;
  const day = new Date(`${raw}T00:00:00.000Z`);
  return !Number.isNaN(day.getTime()) && dateKey(day) === raw ? day : null;
}

/**
 * What a schedule page asks of the earlier days: the open month (`?earlier=`),
 * or the one day of the date filter, which the page then shows under Past.
 */
export function earlierAsked(params: { earlier?: string; date?: string }, today: Date): { month: Date | null; days: { start: Date; end: Date } | null } {
  if (params.date?.trim()) {
    const day = scheduleDay(params.date.trim());
    return { month: null, days: day ? { start: day, end: day } : null };
  }
  if (!params.earlier?.trim()) return { month: null, days: null };
  const month = parseCalendarMonth(params.earlier, today);
  return { month, days: calendarMonthRange(month) };
}

/** The same answer from several places: every row, and the nearest day of any of them. */
export function joinEarlier(reads: readonly { older: Date | null; newer: Date | null }[]): { older: Date | null; newer: Date | null } {
  const times = (key: "older" | "newer") => reads.flatMap((read) => read[key]?.getTime() ?? []);
  const older = times("older");
  const newer = times("newer");
  return {
    older: older.length > 0 ? new Date(Math.max(...older)) : null,
    newer: newer.length > 0 ? new Date(Math.min(...newer)) : null,
  };
}

/**
 * AA12 (T51): the single sessions a student booked, split the same way — a
 * booking whose session has started moves from Upcoming to Past ("Not marked
 * yet" until it is recorded) and, while it runs, to "Now". `started` sessions
 * already listed (an attendance row, an enrolment) are the caller's to drop.
 */
export function splitBookedSessions(
  booked: BookedUpcomingSession[],
  now: Date,
): { upcoming: BookedUpcomingSession[]; started: (BookedUpcomingSession & { live: boolean })[] } {
  const upcoming: BookedUpcomingSession[] = [];
  const started: (BookedUpcomingSession & { live: boolean })[] = [];
  for (const entry of booked) {
    const phase = sessionPhase(entry.session, entry.session.timezone ?? DEFAULT_TIMEZONE, now);
    if (phase === "UPCOMING") upcoming.push(entry);
    // A request (PENDING) that was never confirmed is not a session they are booked for.
    else if (entry.bookingStatus === "CONFIRMED") started.push({ ...entry, live: phase === "LIVE" });
  }
  return { upcoming, started };
}
