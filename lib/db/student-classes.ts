import type { AttendanceStatus, EnrollmentStatus, Prisma, PrismaClient, SessionKind, SessionStatus } from "@prisma/client";
// Relative imports on purpose — `npm run check:student-portal` and
// `check:parent` exercise this module directly, outside the Next.js runtime
// (same reasoning as lib/db/student-portal.ts).
import { EXCLUDE_DROP_IN_NO_SHOWS } from "../attendance-rules.ts";
import { CATALOG_OVERRIDE_SELECT } from "../catalog.ts";
import { DEFAULT_TIMEZONE, parseTimeToMinutes, zonedClock, dateKey } from "../scheduling.ts";
import { classPart, type RecordPart } from "./record-part.ts";
import { NOT_MOVED_SESSION } from "./slot-conflicts.ts";
import { scopedWhere } from "./tenant-scope.ts";

/**
 * **My classes (Y17, D-Y17)** — the reads behind the student's "My classes"
 * and its per-class page, and the parent's read-only mirror of both for one
 * selected child. Every function takes one `centerId` and one
 * `studentProfileId` and filters by both (rule 1): the student's page calls
 * it once per profile the student holds (their own, through the opt-in
 * resolver), the parent's once for the selected child's own branch profile.
 * Read-only; no money (no price, no payment), no assessment (the student's
 * exams and homework are read in the student's own page through
 * `listStudentAssessments` — a parent reads none, D-W11).
 */

type Db = PrismaClient | Prisma.TransactionClient;

const ACTIVE_ENROLLMENT: EnrollmentStatus = "ACTIVE";
const CANCELLED_STATUS: SessionStatus = "CANCELLED";
const COMPLETED_STATUS: SessionStatus = "COMPLETED";
const REGULAR_KIND: SessionKind = "REGULAR";

function catalogSelect(centerId: string) {
  return {
    select: {
      nameAr: true,
      nameEn: true,
      selections: { where: { centerId }, select: CATALOG_OVERRIDE_SELECT, take: 1 },
    },
  } as const;
}

function classSelect(centerId: string) {
  const scheduleOrder: Prisma.ClassScheduleOrderByWithRelationInput[] = [{ dayOfWeek: "asc" }, { startTime: "asc" }];
  return {
    id: true,
    teacherId: true,
    startDate: true,
    endDate: true,
    subject: catalogSelect(centerId),
    grade: catalogSelect(centerId),
    educationSystem: catalogSelect(centerId),
    schedules: {
      select: { dayOfWeek: true, startTime: true, endTime: true },
      orderBy: scheduleOrder,
    },
  } as const;
}

/**
 * Every class this profile is ACTIVE in at this centre and still running: the
 * class is active (R4 — a deactivated class is off every forward-looking list)
 * and has not ended before `today` (the centre's own day).
 */
export function studentActiveClasses(db: Db, centerId: string, studentProfileId: string, today: Date, part?: RecordPart) {
  return db.enrollment.findMany({
    where: scopedWhere(centerId, {
      studentProfileId,
      status: ACTIVE_ENROLLMENT,
      classGroup: { active: true, endDate: { gte: today }, ...classPart(part) },
    }),
    select: { enrolledAt: true, classGroup: { select: classSelect(centerId) } },
    orderBy: { enrolledAt: "asc" },
  });
}

export type StudentActiveClass = Awaited<ReturnType<typeof studentActiveClasses>>[number]["classGroup"];

/** One class, only while this profile is ACTIVE in it (else null: not theirs to read). */
export async function studentActiveClass(
  db: Db,
  centerId: string,
  studentProfileId: string,
  classGroupId: string,
  today: Date,
  part?: RecordPart,
): Promise<StudentActiveClass | null> {
  const row = await db.enrollment.findFirst({
    where: scopedWhere(centerId, {
      studentProfileId,
      classGroupId,
      status: ACTIVE_ENROLLMENT,
      classGroup: { active: true, endDate: { gte: today }, ...classPart(part) },
    }),
    select: { classGroup: { select: classSelect(centerId) } },
  });
  return row?.classGroup ?? null;
}

/** Whether a session has already ended at `now`, in its own frozen zone (else the centre's). */
function hasEnded(session: { date: Date; endTime: string; timezone: string | null }, now: Date, centreZone: string): boolean {
  const clock = zonedClock(now, session.timezone ?? centreZone);
  const key = dateKey(session.date);
  if (key !== clock.dayKey) return key < clock.dayKey;
  return parseTimeToMinutes(session.endTime) <= clock.minutes;
}

/**
 * The next `count` sessions of one class still to come: REGULAR sessions (a
 * revision is optional — D-Y16 item 8), not cancelled, not moved away (U2),
 * not closed, from the centre's `today`; a session today that has already
 * ended drops out, so as one passes the next appears.
 */
export async function nextClassSessions(
  db: Db,
  centerId: string,
  classGroupId: string,
  today: Date,
  now: Date,
  count: number,
  centreZone: string = DEFAULT_TIMEZONE,
) {
  const rows = await db.session.findMany({
    where: scopedWhere(centerId, {
      classGroupId,
      kind: REGULAR_KIND,
      date: { gte: today },
      status: { notIn: [CANCELLED_STATUS, COMPLETED_STATUS] },
      ...NOT_MOVED_SESSION,
    }),
    select: { id: true, date: true, startTime: true, endTime: true, timezone: true },
    orderBy: [{ date: "asc" }, { startTime: "asc" }],
    // A few spare rows: today's already-ended sessions are dropped below.
    take: count + 4,
  });
  return rows.filter((row) => !hasEnded(row, now, centreZone)).slice(0, count);
}

export type AttendanceSummary = { present: number; late: number; absent: number };

/**
 * This profile's attendance in one class at this centre: Present, Late and
 * Absent counts (a drop-in's "never came" row is not a session — T5).
 */
export async function classAttendanceSummary(
  db: Db,
  centerId: string,
  studentProfileId: string,
  classGroupId: string,
): Promise<AttendanceSummary> {
  const rows = await db.sessionAttendee.groupBy({
    by: ["attendanceStatus"],
    where: scopedWhere(centerId, {
      studentProfileId,
      session: { classGroupId },
      ...EXCLUDE_DROP_IN_NO_SHOWS,
    }),
    _count: { _all: true },
  });
  const of = (status: AttendanceStatus) => rows.find((row) => row.attendanceStatus === status)?._count._all ?? 0;
  return { present: of("PRESENT"), late: of("LATE"), absent: of("ABSENT") };
}
