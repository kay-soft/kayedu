import type { Prisma, PrismaClient } from "@prisma/client";

// Relative imports on purpose: `check:people` runs this module outside Next.
import { formatDay, formatTime } from "../format.ts";
import { dedupeKeys } from "../notifications/kinds.ts";
import { classDisplayName, sessionDisplayName, sessionLabelSelect } from "../session-label.ts";
import { DEFAULT_TIMEZONE, todayInTimezone } from "../scheduling.ts";
import type { StudentHistory, StudentLeavingPlan } from "../validation/student-leaving.ts";
import { auditRowData, writeAuditRows } from "./audit-row.ts";
import { notifyBookingResolved, notifyReservationResolved } from "./notifications.ts";
import { notify } from "./notify.ts";
import { WRITE_TRANSACTION_OPTIONS } from "./session-lifecycle.ts";
import { scopedWhere } from "./tenant-scope.ts";

/**
 * UP2 (D-UP2-2): **a deactivated student is out of everything at this branch**,
 * and this is the one place that does it, for one student and for many. On one
 * transaction: the record goes off, every ACTIVE place in a class ends the way
 * staff's Remove ends one, upcoming bookings are cancelled (their seats are
 * free), and waiting requests are declined with no 7-day wait. What was recorded
 * stays. Other branches are never read or touched. Each teacher whose class lost
 * somebody gets one notice.
 *
 * `leavingPlan` is the same rule as a question, for the confirmation.
 */

type Db = PrismaClient | Prisma.TransactionClient;
type Tx = Prisma.TransactionClient;

const ACTIVE = "ACTIVE" as const;
const PENDING = "PENDING" as const;

/** A booking that can still be used: nobody checked in on it, and its session is not over or off. */
function openBookingWhere(centerId: string, userIds: readonly string[], today: Date): Prisma.SessionBookingWhereInput {
  return scopedWhere(centerId, {
    studentId: { in: [...userIds] },
    status: { in: [PENDING, "CONFIRMED" as const] },
    sessionAttendeeId: null,
    session: { date: { gte: today }, status: { not: "CANCELLED" as const }, closedAt: null, rescheduledToId: null },
  });
}

/** Classes that still run. A place in a finished one ends too, but it is not news to anybody. */
const running = (today: Date) => ({ active: true, endDate: { gte: today } });

async function branchToday(db: Db, centerId: string, now: Date): Promise<Date> {
  const settings = await db.centerSettings.findFirst({ where: { centerId }, select: { timezone: true } });
  return todayInTimezone(settings?.timezone ?? DEFAULT_TIMEZONE, now);
}

/**
 * Holds these records of the branch and answers which are there. Their waiting
 * requests come first: a request's answer takes them in that order too.
 */
export async function lockRecords(tx: Tx, centerId: string, ids: readonly string[]): Promise<string[]> {
  await tx.$queryRaw`
    SELECT r."id" FROM "Reservation" r JOIN "StudentProfile" p ON p."userId" = r."studentId" AND p."centerId" = r."centerId"
    WHERE r."centerId" = ${centerId} AND p."id" = ANY(${[...ids]}) AND r."status" = 'PENDING' ORDER BY r."id" FOR UPDATE OF r`;
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "StudentProfile" WHERE "centerId" = ${centerId} AND "id" = ANY(${[...ids]}) ORDER BY "id" FOR UPDATE`;
  return rows.map((row) => row.id);
}

export type StudentsLeft = { deactivated: number; classGroupIds: string[]; sessionIds: string[] };

/** Whoever is inactive already is left as they are, so a second press changes nothing. */
export async function deactivateStudents(
  tx: Tx,
  input: { centerId: string; actorUserId: string; ids: readonly string[]; now?: Date },
): Promise<StudentsLeft> {
  const { centerId, actorUserId } = input;
  const now = input.now ?? new Date();
  if (input.ids.length === 0) return { deactivated: 0, classGroupIds: [], sessionIds: [] };
  await lockRecords(tx, centerId, input.ids);

  const off = await tx.studentProfile.updateManyAndReturn({
    where: scopedWhere(centerId, { id: { in: [...input.ids] }, active: true }),
    data: { active: false },
    select: { id: true, userId: true },
  });
  if (off.length === 0) return { deactivated: 0, classGroupIds: [], sessionIds: [] };
  const userIds = off.map((row) => row.userId);
  const today = await branchToday(tx, centerId, now);

  const places = await tx.enrollment.updateManyAndReturn({
    where: scopedWhere(centerId, { studentProfileId: { in: off.map((row) => row.id) }, status: ACTIVE }),
    data: { status: "REMOVED" },
    select: { studentProfileId: true, classGroupId: true },
  });

  const openBookings = openBookingWhere(centerId, userIds, today);
  const cancelled = await tx.sessionBooking.updateManyAndReturn({
    where: { AND: [openBookings, { status: "CONFIRMED" }] },
    data: { status: "CANCELLED", cancelledAt: now, cancelReason: "STAFF" },
    select: { studentId: true, sessionId: true },
  });
  const declinedBookings = await tx.sessionBooking.updateManyAndReturn({
    where: { AND: [openBookings, { status: PENDING }] },
    data: { status: "REJECTED", resolvedAt: now, resolvedBy: actorUserId },
    select: { id: true, centerId: true, sessionId: true, studentId: true, requestedAt: true },
  });
  // No `rejectedAt`: nobody judged the request itself, so no wait starts (D-BUG2-9).
  const declined = await tx.reservation.updateManyAndReturn({
    where: scopedWhere(centerId, { studentId: { in: userIds }, status: PENDING }),
    data: { status: "REJECTED", resolvedAt: now, resolvedBy: actorUserId },
    select: { id: true, centerId: true, classGroupId: true, studentId: true, requestedAt: true },
  });

  await writeAuditRows(
    tx,
    off.map((row) => {
      const classGroupIds = places.filter((place) => place.studentProfileId === row.id).map((place) => place.classGroupId).sort();
      const bookingsCancelled = cancelled.filter((booking) => booking.studentId === row.userId).length;
      const requestsDeclined = [...declined, ...declinedBookings].filter((request) => request.studentId === row.userId).length;
      return auditRowData({
        centerId,
        actorUserId,
        action: "student.deactivate",
        entityType: "StudentProfile",
        entityId: row.id,
        ...(classGroupIds.length + bookingsCancelled + requestsDeclined > 0
          ? {
              after: {
                ...(classGroupIds.length > 0 ? { classGroupIds } : {}),
                ...(bookingsCancelled > 0 ? { bookingsCancelled } : {}),
                ...(requestsDeclined > 0 ? { requestsDeclined } : {}),
              },
            }
          : {}),
      });
    }),
  );

  for (const reservation of declined) await notifyReservationResolved(tx, reservation, "declined");
  for (const booking of declinedBookings) await notifyBookingResolved(tx, booking, "declined");
  await tellTeachers(tx, { centerId, actorUserId, places, today, now });

  return {
    deactivated: off.length,
    classGroupIds: [...new Set(places.map((place) => place.classGroupId))],
    sessionIds: [...new Set([...cancelled, ...declinedBookings].map((booking) => booking.sessionId))],
  };
}

/** One notice for each teacher, whatever the number of classes and students: one student is named, several are not. */
async function tellTeachers(
  tx: Tx,
  input: { centerId: string; actorUserId: string; places: readonly { studentProfileId: string; classGroupId: string }[]; today: Date; now: Date },
): Promise<void> {
  const { centerId, places, today, now } = input;
  if (places.length === 0) return;
  const classes = await tx.classGroup.findMany({
    where: scopedWhere(centerId, { id: { in: [...new Set(places.map((place) => place.classGroupId))] }, ...running(today) }),
    select: { id: true, teacherId: true },
    orderBy: { id: "asc" },
  });
  const teacherOf = new Map(classes.map((row) => [row.id, row.teacherId]));
  const lost = new Map<string, { students: Set<string>; classGroupId: string }>();
  for (const place of places) {
    const teacherId = teacherOf.get(place.classGroupId);
    if (!teacherId || teacherId === input.actorUserId) continue;
    const entry = lost.get(teacherId) ?? { students: new Set<string>(), classGroupId: place.classGroupId };
    entry.students.add(place.studentProfileId);
    lost.set(teacherId, entry);
  }
  await notify(
    tx,
    [...lost].map(([userId, { students, classGroupId }]) => {
      const [only] = students;
      return {
        userId,
        kind: "STUDENTS_LEFT_BRANCH" as const,
        centerId,
        payload: (students.size === 1 ? { studentProfileId: only! } : { classGroupId }) as Record<string, string>,
        dedupeKey: dedupeKeys.studentsLeftBranch(students.size === 1 ? only! : classGroupId, now),
      };
    }),
  );
}

// ── Out of some classes ──────────────────────────────────────────────────────

/** The classes a student can be taken out of now: an active place in a class that still runs. */
export async function currentClasses(db: Db, input: { centerId: string; studentProfileId: string; locale: string; now?: Date }): Promise<{ enrollmentId: string; name: string }[]> {
  const { centerId, studentProfileId, locale } = input;
  const today = await branchToday(db, centerId, input.now ?? new Date());
  const label = sessionLabelSelect(centerId).classGroup.select;
  const rows = await db.enrollment.findMany({
    where: scopedWhere(centerId, { studentProfileId, status: ACTIVE, classGroup: running(today) }),
    select: { id: true, classGroup: { select: label } },
    orderBy: [{ enrolledAt: "asc" }, { id: "asc" }],
  });
  return rows.map((row) => ({ enrollmentId: row.id, name: classDisplayName(locale, row.classGroup) }));
}

/**
 * UP2 (D-UP2-4): staff's Remove, for the classes ticked in the Contact window.
 * Each place is asked again on its locked row: one whose class ended in the
 * meantime, or that is no longer there, is left as it is and counted in `ended`.
 */
export async function removeFromClasses(
  db: PrismaClient,
  input: { centerId: string; studentProfileId: string; enrollmentIds: readonly string[]; now?: Date },
): Promise<{ classGroupIds: string[]; ended: number }> {
  const { centerId, studentProfileId } = input;
  const ids = [...new Set(input.enrollmentIds)];
  return db.$transaction(async (tx) => {
    const today = await branchToday(tx, centerId, input.now ?? new Date());
    const rows = await tx.$queryRaw<{ id: string; classGroupId: string }[]>`
      SELECT e."id", e."classGroupId" FROM "Enrollment" e
      JOIN "ClassGroup" c ON c."id" = e."classGroupId" AND c."centerId" = e."centerId" AND c."active" AND c."endDate" >= ${today}
      WHERE e."centerId" = ${centerId} AND e."studentProfileId" = ${studentProfileId} AND e."id" = ANY(${ids}) AND e."status" = 'ACTIVE'
      ORDER BY e."id" FOR UPDATE OF e`;
    await tx.enrollment.updateMany({ where: scopedWhere(centerId, { id: { in: rows.map((row) => row.id) } }), data: { status: "REMOVED" } });
    return { classGroupIds: rows.map((row) => row.classGroupId), ended: ids.length - rows.length };
  }, WRITE_TRANSACTION_OPTIONS);
}

// ── What the confirmation says ──────────────────────────────────────────────

/** How many of these students leave something, in numbers: for many at once. */
export async function leavingCounts(
  db: Db,
  centerId: string,
  studentProfileIds: readonly string[],
  now: Date = new Date(),
): Promise<{ classes: number; sessions: number; requests: number }> {
  if (studentProfileIds.length === 0) return { classes: 0, sessions: 0, requests: 0 };
  const today = await branchToday(db, centerId, now);
  const people = await db.studentProfile.findMany({ where: scopedWhere(centerId, { id: { in: [...studentProfileIds] } }), select: { userId: true } });
  const userIds = people.map((row) => row.userId);
  const open = openBookingWhere(centerId, userIds, today);
  const [classes, sessions, waitingBookings, waiting] = await Promise.all([
    db.enrollment.count({ where: scopedWhere(centerId, { studentProfileId: { in: [...studentProfileIds] }, status: ACTIVE, classGroup: running(today) }) }),
    db.sessionBooking.count({ where: { AND: [open, { status: "CONFIRMED" }] } }),
    db.sessionBooking.count({ where: { AND: [open, { status: PENDING }] } }),
    db.reservation.count({ where: scopedWhere(centerId, { studentId: { in: userIds }, status: PENDING }) }),
  ]);
  return { classes, sessions, requests: waitingBookings + waiting };
}

/** One student: the classes and sessions by name, and what is recorded about them here, whatever its age. */
export async function leavingPlan(
  db: Db,
  input: { centerId: string; studentProfileId: string; locale: string; now?: Date },
): Promise<StudentLeavingPlan | null> {
  const { centerId, studentProfileId, locale } = input;
  const student = await db.studentProfile.findFirst({
    where: scopedWhere(centerId, { id: studentProfileId }),
    select: { userId: true, active: true },
  });
  if (!student) return null;
  const today = await branchToday(db, centerId, input.now ?? new Date());
  const open = openBookingWhere(centerId, [student.userId], today);
  const label = sessionLabelSelect(centerId);
  const [classes, bookings, waiting, history] = await Promise.all([
    db.enrollment.findMany({
      where: scopedWhere(centerId, { studentProfileId, status: ACTIVE, classGroup: running(today) }),
      orderBy: { enrolledAt: "asc" },
      select: { classGroup: label.classGroup },
    }),
    db.sessionBooking.findMany({
      where: open,
      orderBy: [{ session: { date: "asc" } }, { session: { startTime: "asc" } }],
      select: { status: true, session: { select: { ...label, date: true, startTime: true } } },
    }),
    db.reservation.count({ where: scopedWhere(centerId, { studentId: student.userId, status: PENDING }) }),
    studentHistory(db, centerId, { studentProfileId, userId: student.userId }),
  ]);
  return {
    active: student.active,
    classes: classes.map((row) => classDisplayName(locale, row.classGroup)),
    sessions: bookings
      .filter((row) => row.status === "CONFIRMED")
      .map((row) => `${sessionDisplayName(locale, row.session)} · ${formatDay(row.session.date, locale)}, ${formatTime(row.session.startTime, locale)}`),
    requests: waiting + bookings.filter((row) => row.status === PENDING).length,
    history,
  };
}

/**
 * What a delete would take away, by kind: the numbers beside `withHistory`'s
 * yes or no (lib/db/student-bulk.ts), which stays the rule. Homework and exams
 * are said without a number: staff read nothing about them (D-W11).
 */
async function studentHistory(db: Db, centerId: string, who: { studentProfileId: string; userId: string }): Promise<StudentHistory> {
  const mine = scopedWhere(centerId, { studentProfileId: who.studentProfileId });
  const [attendance, payments, workbooks, bookings, changes, decisions, attempts, ticks] = await Promise.all([
    db.sessionAttendee.count({ where: mine }),
    db.payment.count({ where: mine }),
    db.workbookSale.count({ where: mine }),
    db.sessionBooking.count({ where: scopedWhere(centerId, { studentId: who.userId }) }),
    db.sessionAttendanceChange.count({ where: mine }),
    db.sessionEntryDecision.count({ where: mine }),
    db.assessmentAttempt.findFirst({ where: mine, select: { id: true } }),
    db.notebookHomeworkMark.findFirst({ where: mine, select: { id: true } }),
  ]);
  return { attendance, payments, workbooks, bookings, work: Boolean(attempts ?? ticks), other: attendance === 0 && changes + decisions > 0 };
}
