/**
 * Student portal check — the M8 acceptance gate (docs/03-build-order.md M8
 * "Done when": "a student reserves a class, the center/teacher confirms per
 * the rule, and the class appears in the student's personal schedule").
 *
 * Run with:  npm run check:student-portal
 *
 * Exercises the real production functions — `lib/db/reservations.ts` (the
 * module Discover's Server Action and a future Approvals screen both call),
 * `lib/db/discover.ts`/`lib/db/student-portal.ts` (the cross-center read
 * helpers Discover/Schedule/My Reservations call) and the tenant-scoping
 * primitives (`lib/db/tenant-scope.ts`) — against two throwaway centers.
 * Needs a reachable database and cleans up after itself.
 */
import { gatePrisma } from "./lib/gate-db.ts";
import { readdirSync, readFileSync } from "node:fs";
import { classGroupSchema, classGroupUpdateSchema } from "../lib/validation/classes.ts";
import { DEFAULT_SESSION_BOOKING_MODE } from "../lib/db/class-sessions.ts";
import { type BlockScope } from "@prisma/client";
import { scopedData, scopedFindById, scopedWhere } from "../lib/db/tenant-scope.ts";
import {
  cancelReservation,
  confirmReservation,
  leaveClass,
  rejectReservation,
  reserveOrEnroll,
} from "../lib/db/reservations.ts";
import { resolveCenterRelations } from "../lib/auth/relations.ts";
import {
  BOOKING_CAPS,
  bookingDisplayStatus,
  cancelBookingByStaff,
  cancelBookingByStudent,
  confirmBooking,
  rejectBooking,
  requestBooking,
  staffBookSession,
  upcomingBookableSessions,
  UPCOMING_SESSIONS_SHOWN,
} from "../lib/db/session-bookings.ts";
import { generateFamilyCode, hashFamilyCode } from "../lib/db/parents.ts";
import { deleteAuditRows } from "./lib/audit-maintenance.ts";
import { dateKey, dayMarker, zonedDateTimeToUtc } from "../lib/scheduling.ts";
import { calendarGrid, calendarMonthRange, parseCalendarDay, parseCalendarMonth } from "../lib/calendar.ts";
import { forbiddenAuditKey } from "../lib/db/audit-row.ts";
import { closedByOption } from "../lib/joining-options.ts";
import { readSource } from "./lib/source.ts";
import { studentStudyCases } from "./lib/bug3-cases.ts";
import { listingCases, ownStudentListingCases, teacherProfileCases } from "./lib/bug4-cases.ts";
import {
  bookedCalendarEntries,
  childBookedUpcoming,
  studentCalendarMonth,
  studentActiveEnrollmentClassIds,
  studentBlockedRefsByCenter,
  studentBookedUpcoming,
  studentReservationStatusByClass,
  studentUpcomingSessions,
  scheduleStatus,
  sessionPhase,
  splitBookedSessions,
  studentScheduleAt,
} from "../lib/db/student-portal.ts";
import { hasStudentNote, normalizeStudentNote, setSessionStudentNote, studentNoteLock, STUDENT_NOTE_MAX } from "../lib/db/session-notes.ts";
import {
  listPublicBranches,
  publicBranchBySlug,
  publicBranchLogo,
  publicClassById,
  publicClassImage,
  publicClassesForBranch,
  publicTeacherAt,
  publicBranchOptions,
  searchPublicClasses,
  EXPLORE_BRANCH_PAGE_SIZE,
  hiddenPublicProfiles,
  publicRevisionById,
  publicTeacherProfile,
  searchPublicRevisions,
} from "../lib/db/public-catalog.ts";
import { saveTeacherPublicProfile } from "../lib/db/teacher-profiles.ts";
import { discoverCenter, discoverCenterLocation } from "../lib/db/discover.ts";
import { parseMapUrl, safeMapUrl } from "../lib/map-url.ts";
import { generalSettingsSchema } from "../lib/validation/settings.ts";
import { parseExploreFilters } from "../lib/validation/explore.ts";
import { classAttendanceSummary, nextClassSessions, studentActiveClass, studentActiveClasses } from "../lib/db/student-classes.ts";
import { findStudentClashes, type BusyBooking, type BusyClass } from "../lib/student-clashes.ts";
import { sessionNoteReaderCases, studentSessionCases } from "./lib/bug5-cases.ts";
import { studentRoomCases } from "./lib/fix1-cases.ts";
import { examScreenCases, examStudentPageCases } from "./lib/bug7-cases.ts";
import { earlierSessionCases } from "./lib/up1-cases.ts";
import { listedPageCases } from "./lib/up2-cases.ts";

const prisma = await gatePrisma();

const SLUG_A = "student-portal-check-a";
const SLUG_B = "student-portal-check-b";
/** F5 — one branch per listing case. */
const PUBLIC_SLUGS = {
  listed: "student-portal-check-pub-listed",
  grace: "student-portal-check-pub-grace",
  unlisted: "student-portal-check-pub-unlisted",
  onboarding: "student-portal-check-pub-onboarding",
  suspended: "student-portal-check-pub-suspended",
  archived: "student-portal-check-pub-archived",
} as const;
/** Typed so a spread into a Prisma `where` keeps the enum, not `string`. */
const TEACHER_SCOPE: BlockScope = "TEACHER";
const CLASS_SCOPE: BlockScope = "CLASS";

let failures = 0;

function check(name: string, passed: boolean, detail = "") {
  if (passed) {
    console.log(`  PASS  ${name}`);
  } else {
    failures += 1;
    console.error(`  FAIL  ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

async function cleanup() {
  await prisma.center.deleteMany({
    where: { slug: { in: [SLUG_A, SLUG_B, ...Object.values(PUBLIC_SLUGS), "student-portal-check-pub-personal"] } },
  });
  // The PERSONAL fixture's organization names its teacher as owner (ON DELETE RESTRICT): it goes first.
  await prisma.organization.deleteMany({ where: { name: "student-portal-check-pub-personal" } });
  await prisma.user.deleteMany({ where: { email: { startsWith: "student-portal-check-" } } });
  // F4 fixture grades are global catalog rows — they do not cascade away with the centres.
  await prisma.catalogGrade.deleteMany({ where: { nameEn: { startsWith: "Student-Portal-Check" } } });
  await prisma.catalogEducationSystem.deleteMany({ where: { nameEn: { startsWith: "Student-Portal-Check" } } });
}

async function makeTeacher(centerId: string, tag: string) {
  const user = await prisma.user.create({
    data: { firstName: "T", lastName: tag, email: `student-portal-check-${tag}@kayedu.test`, locale: "en" },
  });
  await prisma.membership.create({
    data: scopedData(centerId, { userId: user.id, role: "TEACHER", firstName: "T", lastName: tag, joinedAt: new Date() }),
  });
  return user;
}

async function makeStudentUser(tag: string) {
  return prisma.user.create({
    data: { firstName: "S", lastName: tag, email: `student-portal-check-${tag}@kayedu.test`, locale: "en" },
  });
}

async function makeClass(
  centerId: string,
  teacherId: string,
  opts: { requiresConfirmation?: boolean; capacity?: number; acceptsNewStudents?: boolean } = {},
) {
  // R3 fixture shape: a class's seats come from its room set, so a
  // "capacity-N class" is a class on a capacity-N room.
  const room = opts.capacity
    ? await prisma.room.create({
        data: scopedData(centerId, { name: `SP room ${Math.random()}`, capacity: opts.capacity }),
      })
    : null;
  return prisma.classGroup.create({
    data: scopedData(centerId, {
      startDate: new Date("2026-01-01"), endDate: new Date("2027-12-31"), // R4 fixture shape: a class period is required
      teacherId,
      roomId: room?.id ?? null,
      price: 10_000,
      requiresConfirmation: opts.requiresConfirmation ?? false,
      acceptsNewStudents: opts.acceptsNewStudents ?? true,
    }),
  });
}

async function main() {
  await cleanup();

  console.log("Database-backed checks");

  const centerA = await prisma.center.create({
    data: { slug: SLUG_A, name: "Student Portal A", organization: { create: { name: "Student Portal A" } } },
  });
  const centerB = await prisma.center.create({
    data: { slug: SLUG_B, name: "Student Portal B", organization: { create: { name: "Student Portal B" } } },
  });

  const teacherA = await makeTeacher(centerA.id, "teacherA");
  const teacherB = await makeTeacher(centerB.id, "teacherB");

  const classInstant = await makeClass(centerA.id, teacherA.id, { capacity: 1 });
  const classConfirm = await makeClass(centerA.id, teacherA.id, { requiresConfirmation: true });
  const classReRequest = await makeClass(centerA.id, teacherA.id, { requiresConfirmation: true });
  const classBlockedTeacher = await makeClass(centerA.id, teacherA.id);
  const classBlockedClass = await makeClass(centerA.id, teacherA.id);
  const classNotAccepting = await makeClass(centerA.id, teacherA.id, { acceptsNewStudents: false });
  const classB = await makeClass(centerB.id, teacherB.id);

  const studentX = await makeStudentUser("studentX");
  const studentY = await makeStudentUser("studentY");
  const studentBlocked = await makeStudentUser("studentBlocked");
  const isolationStudent = await makeStudentUser("isolation");

  // ── 1. Instant enroll (requiresConfirmation = false) ─────────────────────
  const instantResult = await prisma.$transaction((tx) =>
    reserveOrEnroll(tx, { centerId: centerA.id, classGroupId: classInstant.id, studentUserId: studentX.id }),
  );
  check(
    "Instant enroll writes an ACTIVE Enrollment directly, no Reservation row",
    instantResult.ok && instantResult.kind === "enrolled",
    JSON.stringify(instantResult),
  );
  const reservationForInstant = await prisma.reservation.findFirst({
    where: { classGroupId: classInstant.id, studentId: studentX.id },
  });
  check("Instant enroll never creates a Reservation row", reservationForInstant === null);
  const profileX = await prisma.studentProfile.findFirst({ where: { userId: studentX.id, centerId: centerA.id } });
  check("Instant enroll creates the StudentProfile at that center", profileX !== null);

  // ── 2. Capacity enforcement ───────────────────────────────────────────────
  const capacityResult = await prisma.$transaction((tx) =>
    reserveOrEnroll(tx, { centerId: centerA.id, classGroupId: classInstant.id, studentUserId: studentY.id }),
  );
  check(
    "A capacity-1 class's second instant-enroll is refused as classFull",
    !capacityResult.ok && capacityResult.error === "classFull",
    JSON.stringify(capacityResult),
  );

  // ── 3. Duplicate-enrollment prevention ────────────────────────────────────
  const duplicateEnroll = await prisma.$transaction((tx) =>
    reserveOrEnroll(tx, { centerId: centerA.id, classGroupId: classInstant.id, studentUserId: studentX.id }),
  );
  check(
    "Re-submitting an instant enroll for the same student/class is refused as alreadyEnrolled",
    !duplicateEnroll.ok && duplicateEnroll.error === "alreadyEnrolled",
    JSON.stringify(duplicateEnroll),
  );

  // ── 4. Requires confirmation → PENDING Reservation, no profile yet ───────
  const pendingResult = await prisma.$transaction((tx) =>
    reserveOrEnroll(tx, { centerId: centerA.id, classGroupId: classConfirm.id, studentUserId: studentY.id }),
  );
  check(
    "requiresConfirmation writes a PENDING Reservation",
    pendingResult.ok && pendingResult.kind === "pending",
    JSON.stringify(pendingResult),
  );
  const profileYBeforeConfirm = await prisma.studentProfile.findFirst({
    where: { userId: studentY.id, centerId: centerA.id },
  });
  check(
    "A pending request alone does not create a StudentProfile",
    profileYBeforeConfirm === null,
  );

  // ── 5. Duplicate-reservation prevention ───────────────────────────────────
  const duplicatePending = await prisma.$transaction((tx) =>
    reserveOrEnroll(tx, { centerId: centerA.id, classGroupId: classConfirm.id, studentUserId: studentY.id }),
  );
  check(
    "A second request for the same PENDING class/student is refused as alreadyRequested",
    !duplicatePending.ok && duplicatePending.error === "alreadyRequested",
    JSON.stringify(duplicatePending),
  );

  // ── 6. Blocked-student denial — both StudentBlock scopes ─────────────────
  await prisma.studentBlock.create({
    data: scopedData(centerA.id, { scope: TEACHER_SCOPE, refId: teacherA.id, blockedUserId: studentBlocked.id }),
  });
  const blockedByTeacher = await prisma.$transaction((tx) =>
    reserveOrEnroll(tx, { centerId: centerA.id, classGroupId: classBlockedTeacher.id, studentUserId: studentBlocked.id }),
  );
  check(
    "A student blocked from the teacher (scope TEACHER) is denied",
    !blockedByTeacher.ok && blockedByTeacher.error === "studentBlocked",
    JSON.stringify(blockedByTeacher),
  );

  await prisma.studentBlock.create({
    data: scopedData(centerA.id, { scope: CLASS_SCOPE, refId: classBlockedClass.id, blockedUserId: studentX.id }),
  });
  const blockedByClass = await prisma.$transaction((tx) =>
    reserveOrEnroll(tx, { centerId: centerA.id, classGroupId: classBlockedClass.id, studentUserId: studentX.id }),
  );
  check(
    "A student blocked from the class (scope CLASS) is denied",
    !blockedByClass.ok && blockedByClass.error === "studentBlocked",
    JSON.stringify(blockedByClass),
  );

  // ── 7. acceptsNewStudents = false ─────────────────────────────────────────
  const notAccepting = await prisma.$transaction((tx) =>
    reserveOrEnroll(tx, { centerId: centerA.id, classGroupId: classNotAccepting.id, studentUserId: studentX.id }),
  );
  check(
    "A class with acceptsNewStudents=false refuses new requests",
    !notAccepting.ok && notAccepting.error === "notAcceptingStudents",
    JSON.stringify(notAccepting),
  );

  // ── 8. A spoofed centerId/classGroupId pair resolves to notFound ─────────
  const spoofed = await prisma.$transaction((tx) =>
    reserveOrEnroll(tx, { centerId: centerB.id, classGroupId: classInstant.id, studentUserId: studentX.id }),
  );
  check(
    "A classGroupId that does not belong to the given centerId resolves to notFound",
    !spoofed.ok && spoofed.error === "notFound",
    JSON.stringify(spoofed),
  );

  // ── 9. Confirming a PENDING reservation creates the Enrollment ───────────
  const confirmed = await prisma.$transaction((tx) =>
    confirmReservation(tx, centerA.id, pendingResult.ok && pendingResult.kind === "pending" ? pendingResult.reservationId : "", teacherA.id),
  );
  check(
    "confirmReservation creates an ACTIVE Enrollment and marks the Reservation CONFIRMED",
    confirmed.ok && confirmed.reservation.status === "CONFIRMED" && confirmed.enrollment?.status === "ACTIVE",
    JSON.stringify(confirmed),
  );
  const profileYAfterConfirm = await prisma.studentProfile.findFirst({
    where: { userId: studentY.id, centerId: centerA.id },
  });
  check("Confirming a reservation creates the StudentProfile at that center", profileYAfterConfirm !== null);

  // ── 10. Reject → re-request reuses the same Reservation row ──────────────
  // (M15, spec §5.1 "Approvals & enrolment": a rejected student cannot
  // re-request the same class for 7 days — full coverage of that cooling-off
  // lives in `npm run check:enrollment`; this just confirms the pre-existing
  // "same row reused" guarantee still holds once the cooldown has elapsed.)
  const firstRequest = await prisma.$transaction((tx) =>
    reserveOrEnroll(tx, { centerId: centerA.id, classGroupId: classReRequest.id, studentUserId: studentX.id }),
  );
  const firstReservationId = firstRequest.ok && firstRequest.kind === "pending" ? firstRequest.reservationId : "";
  const rejected = await rejectReservation(prisma, centerA.id, firstReservationId, teacherA.id);
  check("rejectReservation marks a PENDING request REJECTED", rejected.ok && rejected.reservation.status === "REJECTED");

  const immediateRetry = await prisma.$transaction((tx) =>
    reserveOrEnroll(tx, { centerId: centerA.id, classGroupId: classReRequest.id, studentUserId: studentX.id }),
  );
  check(
    "Re-requesting immediately after REJECTED is refused as coolingOff (M15)",
    !immediateRetry.ok && immediateRetry.error === "coolingOff",
    JSON.stringify(immediateRetry),
  );

  const eightDaysAgo = new Date();
  eightDaysAgo.setUTCDate(eightDaysAgo.getUTCDate() - 8);
  await prisma.reservation.update({ where: { id: firstReservationId }, data: { rejectedAt: eightDaysAgo } });

  const secondRequest = await prisma.$transaction((tx) =>
    reserveOrEnroll(tx, { centerId: centerA.id, classGroupId: classReRequest.id, studentUserId: studentX.id }),
  );
  check(
    "Once the cooling-off has elapsed, re-requesting after REJECTED succeeds and reuses the same row (the (classGroupId, studentId) unique constraint)",
    secondRequest.ok &&
      secondRequest.kind === "pending" &&
      secondRequest.reservationId === firstReservationId,
    JSON.stringify(secondRequest),
  );
  const reservationRowCount = await prisma.reservation.count({
    where: { classGroupId: classReRequest.id, studentId: studentX.id },
  });
  check("Exactly one Reservation row exists across the whole reject/re-request lifecycle", reservationRowCount === 1);

  // ── 11. A student cancelling their own PENDING reservation ───────────────
  const cancelled = await cancelReservation(prisma, centerA.id, firstReservationId, studentX.id);
  check("cancelReservation marks the student's own PENDING request CANCELLED", cancelled.ok && cancelled.reservation.status === "CANCELLED");

  const cancelSomeoneElses = await cancelReservation(prisma, centerA.id, firstReservationId, studentY.id);
  check(
    "A student cannot cancel a reservation that isn't theirs",
    !cancelSomeoneElses.ok && cancelSomeoneElses.error === "notFound",
  );

  const cancelAlreadyResolved = await cancelReservation(prisma, centerA.id, firstReservationId, studentX.id);
  check(
    "Cancelling an already-resolved (CANCELLED) reservation is refused",
    !cancelAlreadyResolved.ok && cancelAlreadyResolved.error === "notPending",
  );

  // ── 12. Cross-center isolation on a student's own reservations/enrollments ─
  await prisma.$transaction((tx) =>
    reserveOrEnroll(tx, { centerId: centerA.id, classGroupId: classBlockedTeacher.id, studentUserId: isolationStudent.id }),
  );
  await prisma.$transaction((tx) =>
    reserveOrEnroll(tx, { centerId: centerB.id, classGroupId: classB.id, studentUserId: isolationStudent.id }),
  );

  const enrolledClassIds = await studentActiveEnrollmentClassIds(prisma, isolationStudent.id);
  check(
    "A student's own active-enrollment union spans exactly the centers they actually joined — Center A's class and Center B's class, nothing else",
    enrolledClassIds.has(classBlockedTeacher.id) &&
      enrolledClassIds.has(classB.id) &&
      enrolledClassIds.size === 2,
    JSON.stringify([...enrolledClassIds]),
  );

  const blockedRefs = await studentBlockedRefsByCenter(prisma, studentBlocked.id);
  check(
    "A block placed at Center A does not appear under Center B in the per-center block map (M3 regression)",
    blockedRefs.get(centerA.id)?.teacherIds.has(teacherA.id) === true &&
      !blockedRefs.has(centerB.id),
    JSON.stringify([...blockedRefs.entries()].map(([id, v]) => [id, [...v.teacherIds]])),
  );

  const reservationStatusMap = await studentReservationStatusByClass(prisma, studentY.id);
  check(
    "A student's own reservation-status map is keyed correctly across every center they requested at",
    reservationStatusMap.get(classConfirm.id) === "CONFIRMED",
    JSON.stringify([...reservationStatusMap.entries()]),
  );

  check(
    "Center B cannot resolve Center A's Reservation by id",
    (await scopedFindById(
      prisma.reservation,
      centerB.id,
      (await prisma.reservation.findFirstOrThrow({ where: { classGroupId: classConfirm.id, studentId: studentY.id } })).id,
    )) === null,
  );
  check(
    "Center B cannot resolve Center A's StudentProfile by id",
    (await scopedFindById(prisma.studentProfile, centerB.id, profileX!.id)) === null,
  );
  check(
    "Center B cannot resolve Center A's Enrollment by id",
    (await scopedFindById(
      prisma.enrollment,
      centerB.id,
      (await prisma.enrollment.findFirstOrThrow({ where: { classGroupId: classInstant.id, studentProfileId: profileX!.id } })).id,
    )) === null,
  );

  // A direct scoped query for Center A's data must never surface Center B's rows.
  const centerAReservations = await prisma.reservation.findMany({ where: scopedWhere(centerA.id, {}) });
  check(
    "A centerId-scoped Reservation query returns only that center's rows",
    centerAReservations.every((row) => row.centerId === centerA.id),
  );

  await checkAccountSeeding(centerA, centerB, teacherA, teacherB);
  await checkPublicCatalog();
  await checkSessionBookings(centerA, centerB, teacherA);
  await checkCalendar(centerA, centerB, teacherA);
  await checkMyClasses(centerA, centerB, teacherA, teacherB);
  await checkStudentNotesAndLiveSchedule(centerA, centerB, teacherA);
}

/**
 * AA12 (T36, T51; D-AA12-1, D-AA12-3, D-AA12-5, D-AA12-8) — the note for
 * students (written until the start, read-only after, audited with no text)
 * and the schedule's split: a session that is live or has ended (closed
 * early, or past its end time) is under Past with its status, never missing
 * from both lists, and a live one is "Now". `now` is pinned, so the clock
 * of the run never decides a result.
 */
async function checkStudentNotesAndLiveSchedule(
  centerA: { id: string },
  centerB: { id: string },
  teacherA: { id: string },
): Promise<void> {
  console.log("\nAA12 — the note for students, and live sessions on the schedule");
  const ZONE = "Africa/Cairo";
  const DAY = 24 * 60 * 60 * 1000;
  const utcDay = (offset: number) => {
    const d = new Date(Date.now() + offset * DAY);
    return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  };
  const day = utcDay(1);
  const at = (minutes: number) => zonedDateTimeToUtc(dateKey(day), minutes, ZONE);
  const NOW = at(10 * 60 + 30); // 10:30 Cairo, tomorrow

  // ── Pure rules ─────────────────────────────────────────────────────────
  const shape = { date: day, startTime: "10:00", endTime: "11:00", closedAt: null, timezone: ZONE };
  check(
    "sessionPhase: before the start UPCOMING, start ≤ now < end LIVE, past the end ENDED, closed early ENDED",
    sessionPhase(shape, ZONE, at(9 * 60)) === "UPCOMING" &&
      sessionPhase(shape, ZONE, at(10 * 60)) === "LIVE" &&
      sessionPhase(shape, ZONE, at(11 * 60 + 1)) === "ENDED" &&
      sessionPhase({ ...shape, closedAt: at(10 * 60 + 15) }, ZONE, NOW) === "ENDED",
  );
  check(
    "scheduleStatus: nothing recorded, or a live session's ABSENT row, is Not marked yet; a closed absence is Absent; a drop-in's ABSENT never is",
    scheduleStatus(null, false) === "NOT_MARKED" &&
      scheduleStatus({ isDropIn: false, attendanceStatus: "ABSENT" }, false) === "NOT_MARKED" &&
      scheduleStatus({ isDropIn: false, attendanceStatus: "ABSENT" }, true) === "ABSENT" &&
      scheduleStatus({ isDropIn: true, attendanceStatus: "ABSENT" }, true) === "NOT_MARKED" &&
      scheduleStatus({ isDropIn: false, attendanceStatus: "LATE" }, false) === "LATE",
  );
  const lockShape = { ...shape, status: "SCHEDULED", rescheduledToId: null };
  check(
    "studentNoteLock: open before the start; started from the start (its own zone); cancelled, moved or closed is notEditable",
    studentNoteLock(lockShape, "UTC", at(9 * 60 + 59)) === null &&
      studentNoteLock(lockShape, "UTC", at(10 * 60)) === "started" &&
      studentNoteLock({ ...lockShape, status: "CANCELLED" }, ZONE, at(9 * 60)) === "notEditable" &&
      studentNoteLock({ ...lockShape, rescheduledToId: "x" }, ZONE, at(9 * 60)) === "notEditable" &&
      studentNoteLock({ ...lockShape, closedAt: at(8 * 60) }, ZONE, at(9 * 60)) === "notEditable",
  );
  const trimmed = normalizeStudentNote("  Bring a calculator  ");
  const emptied = normalizeStudentNote("   ");
  check(
    "A note is trimmed, empty clears it, 500 is the limit (501 tooLong)",
    trimmed.ok && trimmed.note === "Bring a calculator" && emptied.ok && emptied.note === null &&
      normalizeStudentNote("x".repeat(STUDENT_NOTE_MAX)).ok && !normalizeStudentNote("x".repeat(STUDENT_NOTE_MAX + 1)).ok,
  );

  // ── Fixture: one class, one enrolled student, sessions around NOW ──────
  const klass = await makeClass(centerA.id, teacherA.id);
  const otherTeacher = await makeTeacher(centerA.id, "aa12-other-teacher");
  const student = await makeStudentUser("aa12-schedule");
  const enrolled = await prisma.$transaction((tx) => reserveOrEnroll(tx, { centerId: centerA.id, classGroupId: klass.id, studentUserId: student.id }));
  check("fixture: the AA12 student is enrolled", enrolled.ok);
  const profile = await prisma.studentProfile.findFirstOrThrow({ where: { centerId: centerA.id, userId: student.id } });
  await prisma.enrollment.updateMany({
    where: { centerId: centerA.id, studentProfileId: profile.id, classGroupId: klass.id },
    data: { enrolledAt: utcDay(-10), activeSince: utcDay(-10) },
  });
  const make = (date: Date, startTime: string, endTime: string, extra: { closedAt?: Date } = {}) =>
    prisma.session.create({
      data: scopedData(centerA.id, { classGroupId: klass.id, teacherId: teacherA.id, date, startTime, endTime, priceSnapshot: 10_000, timezone: ZONE, ...extra }),
    });
  const attend = (sessionId: string, attendanceStatus: "PRESENT" | "LATE" | "ABSENT") =>
    prisma.sessionAttendee.create({ data: scopedData(centerA.id, { sessionId, studentProfileId: profile.id, attendanceStatus, isDropIn: false, recordedBy: teacherA.id }) });
  const later = await make(day, "15:00", "16:00");
  const live = await make(day, "10:00", "11:00");
  const endedEarly = await make(day, "08:00", "12:00", { closedAt: at(9 * 60) });
  await attend(endedEarly.id, "PRESENT");
  const pastEnd = await make(day, "07:00", "08:00");
  await attend(pastEnd.id, "ABSENT");
  const yesterdayUnmarked = await make(utcDay(0), "09:00", "10:00");

  // ── The note ───────────────────────────────────────────────────────────
  const before = at(14 * 60);
  const written = await setSessionStudentNote(prisma, {
    centerId: centerA.id,
    sessionId: later.id,
    actor: { kind: "TEACHER", userId: teacherA.id },
    note: "  Exam next session — bring a calculator  ",
    now: before,
  });
  const stored = await prisma.session.findUniqueOrThrow({ where: { id: later.id } });
  check(
    "The session's teacher writes the note before the start: stored trimmed, with who and when",
    written.ok && written.changed && stored.studentNote === "Exam next session — bring a calculator" && stored.studentNoteBy === teacherA.id && stored.studentNoteAt?.getTime() === before.getTime(),
  );
  check("The branch's internal note (description) is untouched", stored.description === null);
  const audit = await prisma.auditLog.findMany({ where: { centerId: centerA.id, action: "session.studentNote.update", entityId: later.id } });
  check(
    "Audited session.studentNote.update — ids, a flag and a length, never the text (D-20)",
    audit.length === 1 &&
      audit[0].actorUserId === teacherA.id &&
      audit[0].onBehalfOfUserId === null &&
      !JSON.stringify([audit[0].before, audit[0].after]).includes("calculator") &&
      forbiddenAuditKey(audit[0].after) === null &&
      (audit[0].after as { hasNote?: boolean }).hasNote === true,
  );
  const again = await setSessionStudentNote(prisma, { centerId: centerA.id, sessionId: later.id, actor: { kind: "TEACHER", userId: teacherA.id }, note: "Exam next session — bring a calculator", now: before });
  check(
    "The same note again writes nothing and audits nothing",
    again.ok && !again.changed && (await prisma.auditLog.count({ where: { centerId: centerA.id, action: "session.studentNote.update", entityId: later.id } })) === 1,
  );
  const foreign = await setSessionStudentNote(prisma, { centerId: centerA.id, sessionId: later.id, actor: { kind: "TEACHER", userId: otherTeacher.id }, note: "x", now: before });
  check("Another teacher at the branch: notFound (only the session's own teacher)", !foreign.ok && foreign.error === "notFound");
  const elsewhere = await setSessionStudentNote(prisma, { centerId: centerB.id, sessionId: later.id, actor: { kind: "TEACHER", userId: teacherA.id }, note: "x", now: before });
  check("Another branch's id finds nothing (centerId-scoped)", !elsewhere.ok && elsewhere.error === "notFound");
  const tooLong = await setSessionStudentNote(prisma, { centerId: centerA.id, sessionId: later.id, actor: { kind: "TEACHER", userId: teacherA.id }, note: "x".repeat(501), now: before });
  check("501 characters: tooLong, nothing written", !tooLong.ok && tooLong.error === "tooLong");
  const started = await setSessionStudentNote(prisma, { centerId: centerA.id, sessionId: live.id, actor: { kind: "TEACHER", userId: teacherA.id }, note: "late note", now: NOW });
  check(
    "Read-only after the start, for the session's own teacher too: started",
    !started.ok && started.error === "started" &&
      (await prisma.session.findUniqueOrThrow({ where: { id: live.id } })).studentNote === null,
  );
  let checkFailed = false;
  try {
    await prisma.$executeRaw`UPDATE "Session" SET "studentNote" = ${"x".repeat(501)} WHERE "id" = ${later.id}`;
  } catch {
    checkFailed = true;
  }
  check("The database CHECK refuses a note over 500 characters", checkFailed);

  // ── The split ──────────────────────────────────────────────────────────
  const schedule = await studentScheduleAt(prisma, centerA.id, profile.id, ZONE, NOW);
  const upcomingIds = new Set(schedule.upcoming.map((row) => row.id));
  const startedById = new Map(schedule.started.map((entry) => [entry.session.id, entry]));
  check(
    "A session still to start is Upcoming only, with its note (the dot)",
    upcomingIds.has(later.id) && !startedById.has(later.id) && hasStudentNote(schedule.upcoming.find((row) => row.id === later.id)!),
  );
  check(
    "A live session is under Past and flagged for Now, Not marked yet (nothing recorded)",
    !upcomingIds.has(live.id) && startedById.get(live.id)?.live === true && startedById.get(live.id)?.status === "NOT_MARKED",
  );
  check(
    "A session closed before its end time is under Past with its status (Present), not live",
    !upcomingIds.has(endedEarly.id) && startedById.get(endedEarly.id)?.status === "PRESENT" && startedById.get(endedEarly.id)?.live === false,
  );
  check(
    "A session past its end time and not closed is under Past; its ABSENT row reads Not marked yet until the close (T5)",
    !upcomingIds.has(pastEnd.id) && startedById.get(pastEnd.id)?.status === "NOT_MARKED",
  );
  check(
    "Yesterday's session with no attendance row yet is under Past, Not marked yet — never missing from both lists",
    startedById.get(yesterdayUnmarked.id)?.status === "NOT_MARKED" && !upcomingIds.has(yesterdayUnmarked.id),
  );
  check(
    "Every session of the fixture is in exactly one list",
    [later, live, endedEarly, pastEnd, yesterdayUnmarked].every((row) => Number(upcomingIds.has(row.id)) + Number(startedById.has(row.id)) === 1),
  );
  check("Another branch's read of this profile returns nothing", (await studentScheduleAt(prisma, centerB.id, profile.id, ZONE, NOW)).started.length === 0);

  const booking = (row: typeof live, bookingStatus: "PENDING" | "CONFIRMED") => ({
    bookingId: `b-${row.id}-${bookingStatus}`,
    bookingStatus,
    centerId: centerA.id,
    centerName: "Student Portal A",
    centerNameEn: null,
    session: { ...row, classGroup: null, subject: null, grade: null, educationSystem: null, room: null, rescheduledFrom: null },
  });
  const split = splitBookedSessions([booking(later, "CONFIRMED"), booking(live, "CONFIRMED"), booking(live, "PENDING")], NOW);
  check(
    "A booked session moves to Past (and Now) once it starts; a request never confirmed drops off",
    split.upcoming.length === 1 && split.upcoming[0].session.id === later.id &&
      split.started.length === 1 && split.started[0].session.id === live.id && split.started[0].live === true,
  );

  // ── Statics ────────────────────────────────────────────────────────────
  const studentPage = readFileSync("app/[locale]/(student)/student/schedule/page.tsx", "utf8");
  const parentPage = readFileSync("app/[locale]/(parent)/parent/page.tsx", "utf8");
  const noteDetail = readFileSync("components/student/session-note-detail.tsx", "utf8");
  check(
    "The student's and the parent's schedules read the one split (studentScheduleAt) and show Now and the note's dot",
    [studentPage, parentPage].every((source) => /studentScheduleAt\(prisma,/.test(source) && /<ScheduleNow rows=\{nowRows\}/.test(source) && /<SessionNoteDetail note=\{row\.note\}/.test(source)),
  );
  check(
    "Students and parents are shown studentNote only — never the branch's internal note (description)",
    [studentPage, parentPage, noteDetail].every((source) => !/\.description\b/.test(source)) && /note: row\.studentNote/.test(studentPage) && /note: row\.studentNote/.test(parentPage),
  );
  const writers = ["lib", "app", "components"].flatMap((dir) => walkSources(dir)).filter((file) => /\bstudentNote(By|At)?:(?!\s*true\b)/.test(stripCode(readFileSync(file, "utf8"))));
  check(
    "Only lib/db/session-notes.ts writes the note (and the reschedule copies it to the replacement)",
    writers.sort().join() === ["lib/db/session-notes.ts", "lib/db/sessions.ts"].join(),
    writers.join(", "),
  );

  await deleteAuditRows(prisma, { centerId: centerA.id, action: "session.studentNote.update" });
}

/** Every .ts/.tsx file under `dir`, relative to the repository root, with forward slashes. */
function walkSources(dir: string): string[] {
  const out: string[] = [];
  const stack = [dir];
  while (stack.length > 0) {
    const current = stack.pop()!;
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      if (entry.name === "node_modules" || entry.name.startsWith(".")) continue;
      const full = `${current}/${entry.name}`;
      if (entry.isDirectory()) stack.push(full);
      else if (/\.tsx?$/.test(entry.name)) out.push(full);
    }
  }
  return out;
}

/** Comments out, so a doc comment naming a column is not a write. */
function stripCode(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
}

/**
 * Y17 (D-Y17) — My classes and the student's own clash check. The reads
 * (`lib/db/student-classes.ts`) return only this profile's ACTIVE enrolments
 * at this branch, the next REGULAR sessions still to come and its attendance
 * counts; the overlap rule (`lib/student-clashes.ts`) warns on the student's
 * own enrolments and confirmed bookings and never refuses; and the pages read
 * only the student's own profiles — nothing staff-side imports any of it.
 */
async function checkMyClasses(
  centerA: { id: string },
  centerB: { id: string },
  teacherA: { id: string },
  teacherB: { id: string },
): Promise<void> {
  console.log("\nY17 — My classes and the student's own clash check");

  // ── The overlap rule (pure) ────────────────────────────────────────────
  const busyClass = (over: Partial<BusyClass> = {}): BusyClass => ({
    kind: "class",
    centerId: "c1",
    classGroupId: "held",
    label: "English · Grade 10",
    place: "Downtown",
    privateClass: false,
    teacherName: null,
    slots: [{ dayOfWeek: 0, startTime: "16:00", endTime: "18:00" }],
    startDate: dayMarker("2026-09-01"),
    endDate: dayMarker("2027-06-30"),
    ...over,
  });
  const booking = (over: Partial<BusyBooking> = {}): BusyBooking => ({
    kind: "booking",
    centerId: "c2",
    sessionId: "booked",
    classGroupId: null,
    label: "Physics revision",
    place: "Nasr City",
    date: dayMarker("2026-12-06"), // a Sunday
    startTime: "10:00",
    endTime: "12:00",
    ...over,
  });
  const candidateClass = (slots: { dayOfWeek: number; startTime: string; endTime: string }[], over: { startDate?: string; endDate?: string; classGroupId?: string } = {}) => ({
    kind: "class" as const,
    centerId: "c3",
    classGroupId: over.classGroupId ?? "new",
    slots,
    startDate: dayMarker(over.startDate ?? "2026-10-01"),
    endDate: dayMarker(over.endDate ?? "2027-05-31"),
  });
  const candidateSession = (date: string, startTime: string, endTime: string, classGroupId: string | null = null, sessionId = "s-new") => ({
    kind: "session" as const,
    centerId: "c3",
    sessionId,
    classGroupId,
    date: dayMarker(date),
    startTime,
    endTime,
  });
  const busy = { classes: [busyClass()], bookings: [booking()] };

  const sameSlot = findStudentClashes(busy, candidateClass([{ dayOfWeek: 0, startTime: "17:00", endTime: "19:00" }]));
  check(
    "A class meeting on the same weekday at an overlapping time is a clash, naming the overlapped slot",
    sameSlot.length === 1 && sameSlot[0].kind === "class" && sameSlot[0].slots.length === 1 && sameSlot[0].slots[0].startTime === "16:00",
    JSON.stringify(sameSlot),
  );
  check(
    "Back-to-back is not a clash (16:00–18:00 then 18:00–20:00)",
    findStudentClashes(busy, candidateClass([{ dayOfWeek: 0, startTime: "18:00", endTime: "20:00" }])).length === 0,
  );
  check(
    "Another weekday is not a clash",
    findStudentClashes(busy, candidateClass([{ dayOfWeek: 1, startTime: "16:00", endTime: "18:00" }])).length === 0,
  );
  check(
    "Periods that do not overlap are not a clash",
    findStudentClashes(busy, candidateClass([{ dayOfWeek: 0, startTime: "16:00", endTime: "18:00" }], { startDate: "2027-07-01", endDate: "2027-09-30" })).length === 0,
  );
  check(
    "A class is never a clash with itself",
    findStudentClashes(busy, candidateClass([{ dayOfWeek: 0, startTime: "16:00", endTime: "18:00" }], { classGroupId: "held" })).length === 0,
  );
  const classOverBooking = findStudentClashes(busy, candidateClass([{ dayOfWeek: 0, startTime: "11:00", endTime: "13:00" }]));
  check(
    "A class whose weekly slot falls on a confirmed booking's day and time is a clash with that booking",
    classOverBooking.length === 1 && classOverBooking[0].kind === "booking" && classOverBooking[0].item.sessionId === "booked",
    JSON.stringify(classOverBooking),
  );
  const sessionOverClass = findStudentClashes(busy, candidateSession("2026-12-13", "15:00", "16:30"));
  check(
    "One session on a day the student's class meets, at an overlapping time, is a clash",
    sessionOverClass.length === 1 && sessionOverClass[0].kind === "class",
  );
  check(
    "One session outside the class's period is not a clash",
    findStudentClashes(busy, candidateSession("2027-07-04", "16:00", "18:00")).length === 0,
  );
  check(
    "One session overlapping a confirmed booking on the same day is a clash; on another day it is not",
    findStudentClashes(busy, candidateSession("2026-12-06", "11:30", "12:30")).some((clash) => clash.kind === "booking") &&
      !findStudentClashes(busy, candidateSession("2026-12-07", "11:30", "12:30")).some((clash) => clash.kind === "booking"),
  );
  check(
    "A session is never a clash with its own booking, nor a revision with the student's own class",
    findStudentClashes(busy, candidateSession("2026-12-06", "10:00", "12:00", null, "booked")).length === 0 &&
      findStudentClashes(busy, candidateSession("2026-12-13", "16:00", "18:00", "held")).length === 0,
  );
  check("Nothing busy, nothing to warn about", findStudentClashes({ classes: [], bookings: [] }, candidateClass([{ dayOfWeek: 0, startTime: "16:00", endTime: "18:00" }])).length === 0);

  // ── The reads (database) ───────────────────────────────────────────────
  const DAY = 24 * 60 * 60 * 1000;
  const utcDay = (offset: number) => {
    const d = new Date(Date.now() + offset * DAY);
    return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  };
  const today = utcDay(0);
  const now = new Date();

  const mine = await makeClass(centerA.id, teacherA.id);
  const left = await makeClass(centerA.id, teacherA.id);
  const inactive = await makeClass(centerA.id, teacherA.id);
  const ended = await makeClass(centerA.id, teacherA.id);
  const notMine = await makeClass(centerA.id, teacherA.id);
  const atB = await makeClass(centerB.id, teacherB.id);
  const student = await makeStudentUser("y17-classes");
  const other = await makeStudentUser("y17-other");
  for (const klass of [mine, left, inactive, ended]) {
    const result = await prisma.$transaction((tx) => reserveOrEnroll(tx, { centerId: centerA.id, classGroupId: klass.id, studentUserId: student.id }));
    check(`fixture: enrolled in ${klass.id === mine.id ? "the class" : "a fixture class"}`, result.ok);
  }
  const atBResult = await prisma.$transaction((tx) => reserveOrEnroll(tx, { centerId: centerB.id, classGroupId: atB.id, studentUserId: student.id }));
  check("fixture: enrolled at the other branch too", atBResult.ok);
  await prisma.$transaction((tx) => reserveOrEnroll(tx, { centerId: centerA.id, classGroupId: notMine.id, studentUserId: other.id }));
  await prisma.$transaction((tx) => leaveClass(tx, { centerId: centerA.id, classGroupId: left.id, studentUserId: student.id }));
  await prisma.classGroup.update({ where: { id: inactive.id }, data: { active: false } });
  await prisma.classGroup.update({ where: { id: ended.id }, data: { endDate: utcDay(-1) } });
  const profileA = await prisma.studentProfile.findFirstOrThrow({ where: { centerId: centerA.id, userId: student.id } });
  const profileB = await prisma.studentProfile.findFirstOrThrow({ where: { centerId: centerB.id, userId: student.id } });

  const listedA = (await studentActiveClasses(prisma, centerA.id, profileA.id, today)).map((row) => row.classGroup.id);
  check(
    "My classes at a branch: only this profile's ACTIVE enrolments in active, running classes (not one left, deactivated, ended or another student's)",
    listedA.length === 1 && listedA[0] === mine.id,
    JSON.stringify(listedA),
  );
  check(
    "My classes is per branch: branch A's read never returns branch B's class, and B's profile read at A returns nothing",
    !listedA.includes(atB.id) && (await studentActiveClasses(prisma, centerA.id, profileB.id, today)).length === 0,
  );
  check(
    "A class page answers only for the profile's own ACTIVE class (another student's, a left one, another branch's → null)",
    (await studentActiveClass(prisma, centerA.id, profileA.id, mine.id, today)) !== null &&
      (await studentActiveClass(prisma, centerA.id, profileA.id, notMine.id, today)) === null &&
      (await studentActiveClass(prisma, centerA.id, profileA.id, left.id, today)) === null &&
      (await studentActiveClass(prisma, centerA.id, profileA.id, atB.id, today)) === null,
  );

  let hour = 6;
  const session = (offset: number, extra: { status?: "CANCELLED"; kind?: "REVISION"; startTime?: string; endTime?: string; closedAt?: Date } = {}) => {
    hour += 1;
    const { startTime, endTime, ...rest } = extra;
    return prisma.session.create({
      data: scopedData(centerA.id, {
        classGroupId: mine.id,
        teacherId: teacherA.id,
        date: utcDay(offset),
        startTime: startTime ?? `${String(hour).padStart(2, "0")}:00`,
        endTime: endTime ?? `${String(hour).padStart(2, "0")}:45`,
        priceSnapshot: 10_000,
        timezone: "UTC",
        ...(rest.kind === "REVISION" ? { seatLimit: 10, bookingMode: "INSTANT" as const } : {}),
        ...rest,
      }),
    });
  };
  const endedToday = await session(0, { startTime: "00:00", endTime: "00:01" });
  const cancelled = await session(1, { status: "CANCELLED" });
  const revision = await session(2, { kind: "REVISION" });
  const next1 = await session(3);
  const next2 = await session(4);
  const next3 = await session(5);
  const next4 = await session(6);
  const upcoming = await nextClassSessions(prisma, centerA.id, mine.id, today, now, 3, "UTC");
  check(
    "The next 3 sessions: REGULAR only, never cancelled, never one that already ended today, soonest first",
    upcoming.map((row) => row.id).join() === [next1.id, next2.id, next3.id].join() &&
      ![endedToday.id, cancelled.id, revision.id, next4.id].some((id) => upcoming.some((row) => row.id === id)),
    JSON.stringify(upcoming.map((row) => row.id)),
  );
  check(
    "As one passes, the next appears (read again after the first has ended)",
    (await nextClassSessions(prisma, centerA.id, mine.id, utcDay(3), new Date(utcDay(4).getTime() - 60_000), 3, "UTC"))
      .map((row) => row.id)
      .join() === [next2.id, next3.id, next4.id].join(),
  );

  const past = (offset: number) => session(offset, { closedAt: new Date() });
  const attend = async (offset: number, attendanceStatus: "PRESENT" | "LATE" | "ABSENT", isDropIn = false) => {
    const row = await past(offset);
    await prisma.sessionAttendee.create({
      data: scopedData(centerA.id, { sessionId: row.id, studentProfileId: profileA.id, attendanceStatus, isDropIn, recordedBy: teacherA.id }),
    });
  };
  await attend(-5, "PRESENT");
  await attend(-4, "PRESENT");
  await attend(-3, "LATE");
  await attend(-2, "ABSENT");
  await attend(-1, "ABSENT", true); // a drop-in's "never came" row is not a session (T5)
  const summary = await classAttendanceSummary(prisma, centerA.id, profileA.id, mine.id);
  check(
    "The attendance summary counts this profile's Present, Late and Absent in this class (a drop-in no-show left out)",
    summary.present === 2 && summary.late === 1 && summary.absent === 1,
    JSON.stringify(summary),
  );
  check(
    "The attendance summary is per branch: branch B reads nothing for branch A's class",
    JSON.stringify(await classAttendanceSummary(prisma, centerB.id, profileA.id, mine.id)) === JSON.stringify({ present: 0, late: 0, absent: 0 }),
  );

  // ── Statics: the student's own reads only; staff never warn ────────────
  const source = (path: string) => readFileSync(path, "utf8");
  const studentData = source("app/[locale]/(student)/student/classes/data.ts");
  const clashSource = source("app/[locale]/(student)/student/classes/clashes.ts");
  check(
    "My classes reads the student's own profiles only (studentBranches), never a centre context or a staff helper",
    /studentBranches\(userId\)/.test(studentData) &&
      !/getTenantContext|getStudentContexts\(|scoped\(|requireExperience|getTeacherContexts/.test(studentData + clashSource),
  );
  check(
    "The clash check reads the signed-in student's own classes and own bookings (loadMyClasses, studentBookedUpcoming(prisma, user.id …))",
    /loadMyClasses\(user\.id/.test(clashSource) && /studentBookedUpcoming\(prisma, user\.id/.test(clashSource) && /getCurrentUser\(\)/.test(clashSource),
  );
  check(
    "The clash check only warns: lib/student-clashes.ts refuses nothing and no write imports it",
    !/throw |error:|refus/.test(source("lib/student-clashes.ts").replace(/\/\*\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "")) &&
      !/student-clashes|classes\/clashes/.test(source("lib/db/reservations.ts") + source("lib/db/session-bookings.ts")),
  );
  const staffFiles = ["app/[locale]/(center)", "app/[locale]/(teacher)", "app/[locale]/(admin)", "app/[locale]/(assistant)"];
  const { readdirSync, statSync } = await import("node:fs");
  const walkTree = (dir: string): string[] => {
    try {
      return readdirSync(dir).flatMap((name) => {
        const full = `${dir}/${name}`;
        return statSync(full).isDirectory() ? walkTree(full) : /\.(ts|tsx)$/.test(name) ? [full] : [];
      });
    } catch {
      return [];
    }
  };
  const staffOffenders = staffFiles.flatMap(walkTree).filter((file) => /student-clashes|classes\/clashes|lib\/my-classes|db\/student-classes/.test(source(file)));
  check("No staff, teacher, assistant or admin file reads My classes or the clash check", staffOffenders.length === 0, staffOffenders.join(", "));
  check(
    "My classes and the clash check select no money (no price, payment or share in the reads)",
    !/\b(price|priceSnapshot|payments?|centerShare\w*|teacherShare\w*)\b/.test(source("lib/db/student-classes.ts").replace(/\/\*\*[\s\S]*?\*\//g, "")),
  );

  // The fixture's leave wrote an `enrollment.leave` row; the log is append-only, so the gate removes its own.
  await deleteAuditRows(prisma, { centerId: { in: [centerA.id, centerB.id] } });
}

/**
 * U8 - "Leave class": a student ends only their own ACTIVE enrolment, at their
 * own branch; the row is REMOVED and marked as the student's doing, audited
 * with ids only; the schedule drops it; and rejoining goes through the normal
 * join (instant, or a fresh request that staff confirm), with no cooling-off.
 */
async function checkLeaveClass(
  centerA: { id: string },
  centerB: { id: string },
  teacherA: { id: string },
): Promise<void> {
  console.log("\nU8 - leave a class");

  const instant = await makeClass(centerA.id, teacherA.id);
  const approval = await makeClass(centerA.id, teacherA.id, { requiresConfirmation: true });
  const leaver = await makeStudentUser("u8-leaver");
  const mate = await makeStudentUser("u8-mate");
  const outsider = await makeStudentUser("u8-outsider");
  const removedByStaff = await makeStudentUser("u8-staff-removed");

  const join = (classGroupId: string, studentUserId: string) =>
    prisma.$transaction((tx) => reserveOrEnroll(tx, { centerId: centerA.id, classGroupId, studentUserId }));
  const leave = (centerId: string, classGroupId: string, studentUserId: string) =>
    prisma.$transaction((tx) => leaveClass(tx, { centerId, classGroupId, studentUserId }));
  const enrollmentOf = (studentUserId: string, classGroupId: string) =>
    prisma.enrollment.findFirstOrThrow({ where: { classGroupId, studentProfile: { userId: studentUserId } } });

  await join(instant.id, leaver.id);
  await join(instant.id, mate.id);
  const session = await prisma.session.create({
    data: scopedData(centerA.id, {
      classGroupId: instant.id,
      teacherId: teacherA.id,
      date: dayMarker("2027-06-15"),
      startTime: "16:00",
      endTime: "17:00",
      timezone: "Africa/Cairo",
      priceSnapshot: 10_000,
    }),
  });
  const leaverProfile = await prisma.studentProfile.findFirstOrThrow({ where: { userId: leaver.id, centerId: centerA.id } });
  const mateProfile = await prisma.studentProfile.findFirstOrThrow({ where: { userId: mate.id, centerId: centerA.id } });
  const today = dayMarker("2026-11-01");
  const range = calendarMonthRange(parseCalendarMonth("2027-06", today));

  const calendarBefore = await studentCalendarMonth(prisma, centerA.id, leaverProfile.id, range, today);
  check(
    "The calendar entry of an enrolled session names its class (the day list's Leave class)",
    calendarBefore.some((row) => row.sessionId === session.id && row.status === "UPCOMING" && row.classGroupId === instant.id),
    JSON.stringify(calendarBefore.map((row) => [row.status, row.classGroupId])),
  );

  // Only the student's own ACTIVE enrolment, at their own branch.
  const byOutsider = await leave(centerA.id, instant.id, outsider.id);
  check("A student with no enrolment in the class cannot end anyone's (notFound)", !byOutsider.ok && byOutsider.error === "notFound", JSON.stringify(byOutsider));
  const wrongBranch = await leave(centerB.id, instant.id, leaver.id);
  check("Another branch's centre id finds no enrolment to end (notFound)", !wrongBranch.ok && wrongBranch.error === "notFound", JSON.stringify(wrongBranch));
  check(
    "Both enrolments are untouched by the refusals",
    (await enrollmentOf(leaver.id, instant.id)).status === "ACTIVE" && (await enrollmentOf(mate.id, instant.id)).status === "ACTIVE",
  );

  // Staff-ended and blocked rows are not the student's to end.
  await join(instant.id, removedByStaff.id);
  const staffRow = await enrollmentOf(removedByStaff.id, instant.id);
  await prisma.enrollment.update({ where: { id: staffRow.id }, data: { status: "REMOVED" } });
  const onRemoved = await leave(centerA.id, instant.id, removedByStaff.id);
  await prisma.enrollment.update({ where: { id: staffRow.id }, data: { status: "BLOCKED" } });
  const onBlocked = await leave(centerA.id, instant.id, removedByStaff.id);
  const staffRowAfter = await enrollmentOf(removedByStaff.id, instant.id);
  check(
    "A removed or blocked enrolment cannot be 'left' (notFound) and is not marked as the student's doing",
    !onRemoved.ok && !onBlocked.ok && staffRowAfter.status === "BLOCKED" && staffRowAfter.leftByStudentAt === null,
  );

  // Leaving.
  const left = await leave(centerA.id, instant.id, leaver.id);
  const leaverRow = await enrollmentOf(leaver.id, instant.id);
  check(
    "Leaving ends the student's own enrolment: REMOVED, marked as left by the student",
    left.ok && leaverRow.status === "REMOVED" && leaverRow.leftByStudentAt !== null,
    JSON.stringify(leaverRow),
  );
  check("...and leaves the classmate's enrolment alone", (await enrollmentOf(mate.id, instant.id)).status === "ACTIVE");
  const again = await leave(centerA.id, instant.id, leaver.id);
  check("Leaving twice is refused (notFound)", !again.ok && again.error === "notFound", JSON.stringify(again));

  const audit = await prisma.auditLog.findMany({ where: { centerId: centerA.id, action: "enrollment.leave" } });
  check(
    "Exactly one enrollment.leave audit row, by the student, with ids and statuses only",
    audit.length === 1 &&
      audit[0].actorUserId === leaver.id &&
      audit[0].entityType === "Enrollment" &&
      audit[0].entityId === leaverRow.id &&
      forbiddenAuditKey(audit[0].before) === null &&
      forbiddenAuditKey(audit[0].after) === null,
    JSON.stringify(audit),
  );

  const enrolledIds = await studentActiveEnrollmentClassIds(prisma, leaver.id);
  const leaverSchedule = await studentUpcomingSessions(prisma, centerA.id, leaverProfile.id, today);
  const mateSchedule = await studentUpcomingSessions(prisma, centerA.id, mateProfile.id, today);
  const calendarAfter = await studentCalendarMonth(prisma, centerA.id, leaverProfile.id, range, today);
  check(
    "The class leaves the student's enrolled set, schedule and calendar; the classmate's stay",
    !enrolledIds.has(instant.id) &&
      !leaverSchedule.some((row) => row.id === session.id) &&
      !calendarAfter.some((row) => row.sessionId === session.id) &&
      mateSchedule.some((row) => row.id === session.id),
  );

  // Rejoin: the normal join, no cooling-off.
  const rejoined = await join(instant.id, leaver.id);
  const rejoinedRow = await enrollmentOf(leaver.id, instant.id);
  check(
    "Rejoining an instant class works at once: ACTIVE again, no longer marked as left, enrolled from now",
    rejoined.ok &&
      rejoined.kind === "enrolled" &&
      rejoinedRow.status === "ACTIVE" &&
      rejoinedRow.leftByStudentAt === null &&
      rejoinedRow.enrolledAt.getTime() >= (leaverRow.leftByStudentAt?.getTime() ?? Infinity),
    JSON.stringify(rejoined),
  );
  check(
    "Z4: the rejoin starts a new period — activeSince is the rejoin, after the moment they left",
    rejoinedRow.activeSince.getTime() >= (leaverRow.leftByStudentAt?.getTime() ?? Infinity) &&
      rejoinedRow.activeSince.getTime() > leaverRow.activeSince.getTime(),
    JSON.stringify({ left: leaverRow.leftByStudentAt, activeSince: rejoinedRow.activeSince }),
  );

  // A class that needs approval: the old CONFIRMED request is finished, so a
  // fresh request is allowed and is confirmed like any other.
  const asked = await join(approval.id, leaver.id);
  const confirmedFirst = await prisma.$transaction((tx) =>
    confirmReservation(tx, centerA.id, asked.ok && asked.kind === "pending" ? asked.reservationId : "", teacherA.id),
  );
  const leftApproval = await leave(centerA.id, approval.id, leaver.id);
  const askedAgain = await join(approval.id, leaver.id);
  check(
    "After leaving an approval class a new request is allowed (not alreadyEnrolled) and reuses the request row",
    confirmedFirst.ok &&
      leftApproval.ok &&
      askedAgain.ok &&
      askedAgain.kind === "pending" &&
      asked.ok &&
      asked.kind === "pending" &&
      askedAgain.reservationId === asked.reservationId,
    JSON.stringify(askedAgain),
  );
  const confirmedAgain = await prisma.$transaction((tx) =>
    confirmReservation(tx, centerA.id, askedAgain.ok && askedAgain.kind === "pending" ? askedAgain.reservationId : "", teacherA.id),
  );
  const approvalRow = await enrollmentOf(leaver.id, approval.id);
  check(
    "...and confirming it reactivates the same enrolment, no longer marked as left",
    confirmedAgain.ok && approvalRow.status === "ACTIVE" && approvalRow.leftByStudentAt === null,
    JSON.stringify(confirmedAgain),
  );
}

/**
 * U7 — the student (and parent) calendar: the month rules, and every status
 * `studentCalendarMonth` reads from the schedule's own data — attended,
 * absent, a drop-in who never came, cancelled, upcoming, a live session not
 * yet arrived, a moved original — plus "an enrolled session wins over a
 * booking" and branch isolation.
 */
async function checkCalendar(
  centerA: { id: string },
  centerB: { id: string },
  teacherA: { id: string },
): Promise<void> {
  console.log("\nU7 — the calendar");

  check(
    "?month=YYYY-MM parses; a malformed month falls back to today's",
    dateKey(parseCalendarMonth("2026-05", dayMarker("2026-10-31"))) === "2026-05-01" &&
      dateKey(parseCalendarMonth("2026-13", dayMarker("2026-10-31"))) === "2026-10-01",
  );
  const november = calendarGrid(dayMarker("2026-11-01"), 6);
  check(
    "The grid holds whole weeks opening on the week start (Saturday in Arabic, Sunday in English)",
    november[0].getUTCDay() === 6 &&
      november.length % 7 === 0 &&
      november.some((day) => dateKey(day) === "2026-11-30") &&
      calendarGrid(dayMarker("2026-11-01"), 0)[0].getUTCDay() === 0,
  );
  check(
    "?day= must be inside the month shown; else today when today is in it, else none",
    parseCalendarDay("2026-11-20", dayMarker("2026-11-01"), dayMarker("2026-11-15")) === "2026-11-20" &&
      parseCalendarDay("2026-12-01", dayMarker("2026-11-01"), dayMarker("2026-11-15")) === "2026-11-15" &&
      parseCalendarDay("2026-11-31", dayMarker("2026-11-01"), dayMarker("2026-10-15")) === null,
  );

  const DAY = 24 * 60 * 60 * 1000;
  const utcDay = (offset: number) => {
    const d = new Date(Date.now() + offset * DAY);
    return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  };
  const today = utcDay(0);
  const range = { start: utcDay(-10), end: utcDay(10) };

  const enrolledClass = await makeClass(centerA.id, teacherA.id);
  const otherClass = await makeClass(centerA.id, teacherA.id);
  const student = await makeStudentUser("u7-calendar");
  const enrol = await prisma.$transaction((tx) =>
    reserveOrEnroll(tx, { centerId: centerA.id, classGroupId: enrolledClass.id, studentUserId: student.id }),
  );
  check("fixture: the calendar student is enrolled", enrol.ok);
  const profile = await prisma.studentProfile.findFirstOrThrow({ where: { centerId: centerA.id, userId: student.id } });
  // Z4 (D-Z04): the enrolment's period begins four days ago, so today's live
  // session (whatever the clock says) is theirs and a session before it is not.
  await prisma.enrollment.updateMany({
    where: { centerId: centerA.id, studentProfileId: profile.id, classGroupId: enrolledClass.id },
    data: { enrolledAt: utcDay(-4), activeSince: utcDay(-4) },
  });

  let hour = 7;
  const session = (classGroupId: string, offset: number, extra: { status?: "CANCELLED"; closedAt?: Date; rescheduledToId?: string } = {}) => {
    hour += 1;
    return prisma.session.create({
      data: scopedData(centerA.id, {
        classGroupId,
        teacherId: teacherA.id,
        date: utcDay(offset),
        startTime: `${String(hour).padStart(2, "0")}:00`,
        endTime: `${String(hour).padStart(2, "0")}:45`,
        priceSnapshot: 10_000,
        ...extra,
      }),
    });
  };
  const attend = (sessionId: string, attendanceStatus: "PRESENT" | "LATE" | "ABSENT", isDropIn = false) =>
    prisma.sessionAttendee.create({
      data: scopedData(centerA.id, { sessionId, studentProfileId: profile.id, attendanceStatus, isDropIn, recordedBy: teacherA.id }),
    });

  const closed = new Date();
  const present = await session(enrolledClass.id, -3, { closedAt: closed });
  await attend(present.id, "PRESENT");
  const late = await session(enrolledClass.id, -2, { closedAt: closed });
  await attend(late.id, "LATE");
  const absent = await session(enrolledClass.id, -1, { closedAt: closed });
  await attend(absent.id, "ABSENT");
  const dropInCame = await session(otherClass.id, -2, { closedAt: closed });
  await attend(dropInCame.id, "PRESENT", true);
  const dropInNoShow = await session(otherClass.id, -1, { closedAt: closed });
  await attend(dropInNoShow.id, "ABSENT", true);
  const live = await session(enrolledClass.id, 0);
  await attend(live.id, "ABSENT");
  const cancelled = await session(enrolledClass.id, 2, { status: "CANCELLED" });
  const upcoming = await session(enrolledClass.id, 3);
  const replacement = await session(enrolledClass.id, 5);
  const moved = await session(enrolledClass.id, 4, { rescheduledToId: replacement.id });
  // Z4 — a session of the class from before their period began (cancelled, so
  // the schedule's own read would otherwise list it in the month).
  const beforeJoining = await session(enrolledClass.id, -6, { status: "CANCELLED" });

  const entries = await studentCalendarMonth(prisma, centerA.id, profile.id, range, today);
  const status = new Map(entries.map((entry) => [entry.sessionId, entry.status]));
  check("A past session attended is Present; a late one Late", status.get(present.id) === "PRESENT" && status.get(late.id) === "LATE");
  check("An enrolled student's closed absence is Absent", status.get(absent.id) === "ABSENT");
  check("A drop-in who came shows Present; a drop-in who never came shows nothing (T5)", status.get(dropInCame.id) === "PRESENT" && !status.has(dropInNoShow.id));
  check("A live session the enrolled student has not arrived at is still Upcoming", status.get(live.id) === "UPCOMING");
  check("A cancelled session is Cancelled; a future one Upcoming", status.get(cancelled.id) === "CANCELLED" && status.get(upcoming.id) === "UPCOMING");
  check("A moved original never shows; its replacement does (U2)", !status.has(moved.id) && status.get(replacement.id) === "UPCOMING");
  check(
    "Z4: a session of the class from before the student joined is not on their calendar or schedule",
    !status.has(beforeJoining.id) &&
      !(await studentUpcomingSessions(prisma, centerA.id, profile.id, utcDay(-10), { includeCancelled: true })).some((row) => row.id === beforeJoining.id),
  );
  check("Every entry names its own branch", entries.every((entry) => entry.centerId === centerA.id));
  check(
    "Another branch's read of this profile returns nothing (centerId-scoped)",
    (await studentCalendarMonth(prisma, centerB.id, profile.id, range, today)).length === 0,
  );

  const enrolledIds = new Set(entries.map((entry) => entry.sessionId));
  const fakeBooking = (sessionRow: typeof upcoming, bookingStatus: "PENDING" | "CONFIRMED") => ({
    bookingId: `b-${sessionRow.id}`,
    bookingStatus,
    centerId: centerA.id,
    centerName: "Student Portal A",
    centerNameEn: null,
    session: { ...sessionRow, classGroup: null, subject: null, grade: null, educationSystem: null, room: null, rescheduledFrom: null },
  });
  const otherFuture = await session(otherClass.id, 6);
  const booked = bookedCalendarEntries(
    [fakeBooking(upcoming, "CONFIRMED"), fakeBooking(otherFuture, "CONFIRMED"), fakeBooking(otherFuture, "PENDING")],
    range,
    enrolledIds,
  );
  check(
    "A booking reads Booked (CONFIRMED) or Requested (PENDING); an enrolled session wins over a booking",
    booked.length === 2 &&
      booked.every((entry) => entry.sessionId === otherFuture.id) &&
      booked.some((entry) => entry.status === "BOOKED") &&
      booked.some((entry) => entry.status === "REQUESTED"),
  );
}

/**
 * F5 — the public catalog (lib/db/public-catalog.ts) lists only ONBOARDING,
 * ACTIVE or GRACE branches (BUG4) with `publicListing`, only active, accepting, not-ended classes,
 * keeps every read branch-scoped, and lets no count leave: seats are a
 * status, and a teacher page is a name, an average and classes.
 */
async function checkPublicCatalog() {
  console.log("\nF5 — public catalog");
  const now = new Date();

  const makeBranch = (
    slug: string,
    lifecycleState: "ACTIVE" | "GRACE" | "ONBOARDING" | "SUSPENDED" | "ARCHIVED",
    publicListing = true,
  ) =>
    prisma.center.create({
      data: {
        slug,
        name: slug,
        lifecycleState,
        organization: { create: { name: slug } },
        settings: { create: { publicListing } },
      },
    });

  const listed = await makeBranch(PUBLIC_SLUGS.listed, "ACTIVE");
  const grace = await makeBranch(PUBLIC_SLUGS.grace, "GRACE");
  const unlisted = await makeBranch(PUBLIC_SLUGS.unlisted, "ACTIVE", false);
  const onboarding = await makeBranch(PUBLIC_SLUGS.onboarding, "ONBOARDING");
  const suspended = await makeBranch(PUBLIC_SLUGS.suspended, "SUSPENDED");
  const archived = await makeBranch(PUBLIC_SLUGS.archived, "ARCHIVED");

  // Branches: listed, GRACE and ONBOARDING resolve; everything else is null (a 404).
  check("a listed ACTIVE branch resolves by slug", (await publicBranchBySlug(prisma, PUBLIC_SLUGS.listed)) !== null);
  check("a listed GRACE branch resolves by slug", (await publicBranchBySlug(prisma, PUBLIC_SLUGS.grace)) !== null);
  // BUG4 (note 22), OLD -> NEW 1 (given): ONBOARDING is hidden from Explore -> shown when the listing is on.
  check("a listed ONBOARDING branch resolves by slug", (await publicBranchBySlug(prisma, PUBLIC_SLUGS.onboarding)) !== null);
  const hiddenCases: [string, string][] = [
    ["an unlisted (publicListing off)", PUBLIC_SLUGS.unlisted],
    ["a SUSPENDED", PUBLIC_SLUGS.suspended],
    ["an ARCHIVED", PUBLIC_SLUGS.archived],
  ];
  for (const [label, slug] of hiddenCases) {
    check(`${label} branch is hidden (null, so 404)`, (await publicBranchBySlug(prisma, slug)) === null);
  }

  const listedSlugs = new Set<string>();
  for (let page = 1; ; page += 1) {
    const { branches, total } = await listPublicBranches(prisma, page);
    branches.forEach((branch) => listedSlugs.add(branch.slug));
    if (page * EXPLORE_BRANCH_PAGE_SIZE >= total) break;
  }
  check(
    "the branch list shows listed, GRACE and ONBOARDING, never unlisted / SUSPENDED / ARCHIVED",
    listedSlugs.has(PUBLIC_SLUGS.listed) &&
      listedSlugs.has(PUBLIC_SLUGS.grace) &&
      listedSlugs.has(PUBLIC_SLUGS.onboarding) &&
      ![PUBLIC_SLUGS.unlisted, PUBLIC_SLUGS.suspended, PUBLIC_SLUGS.archived].some((slug) =>
        listedSlugs.has(slug),
      ),
  );
  check(
    "a guest gets no logo key for an unlisted, SUSPENDED or ARCHIVED branch",
    (await publicBranchLogo(prisma, unlisted.id)) === null &&
      (await publicBranchLogo(prisma, suspended.id)) === null &&
      (await publicBranchLogo(prisma, archived.id)) === null,
  );

  // Classes at the listed branch.
  const teacher = await makeTeacher(listed.id, "pubTeacher");
  const idleTeacher = await makeTeacher(listed.id, "pubIdleTeacher");
  const hiddenTeacher = await makeTeacher(unlisted.id, "pubHiddenTeacher");
  const open = await makeClass(listed.id, teacher.id);
  const full = await makeClass(listed.id, teacher.id, { capacity: 1 });
  const few = await makeClass(listed.id, teacher.id, { capacity: 4 });
  const inactive = await prisma.classGroup.update({
    where: { id: (await makeClass(listed.id, teacher.id)).id },
    data: { active: false },
  });
  const ended = await prisma.classGroup.update({
    where: { id: (await makeClass(listed.id, teacher.id)).id },
    data: { startDate: new Date("2020-01-01"), endDate: new Date("2020-06-30") },
  });
  const closed = await makeClass(listed.id, teacher.id, { acceptsNewStudents: false });
  await prisma.classGroup.update({
    where: { id: (await makeClass(listed.id, idleTeacher.id)).id },
    data: { active: false },
  });
  const unlistedClass = await makeClass(unlisted.id, hiddenTeacher.id);

  const enrolFixtures: [string, string][] = [
    ["pubFull", full.id],
    ["pubFew", few.id],
  ];
  for (const [tag, classGroupId] of enrolFixtures) {
    const student = await makeStudentUser(tag);
    const result = await prisma.$transaction((tx) =>
      reserveOrEnroll(tx, { centerId: listed.id, classGroupId, studentUserId: student.id }),
    );
    check(`fixture: ${tag} student enrolled`, result.ok);
  }

  const listedBranch = (await publicBranchBySlug(prisma, PUBLIC_SLUGS.listed))!;
  const graceBranch = (await publicBranchBySlug(prisma, PUBLIC_SLUGS.grace))!;
  const classes = await publicClassesForBranch(prisma, listedBranch, now);
  const ids = new Set(classes.map((item) => item.id));
  check("an active, accepting, running class is listed", ids.has(open.id) && ids.has(full.id) && ids.has(few.id));
  check("an inactive class is hidden", !ids.has(inactive.id));
  check("an ended class is hidden", !ids.has(ended.id));
  check("a class not accepting new students is hidden", !ids.has(closed.id));
  check("an ended class page is null (404)", (await publicClassById(prisma, listedBranch, ended.id, now)) === null);
  check("an inactive class page is null (404)", (await publicClassById(prisma, listedBranch, inactive.id, now)) === null);
  check(
    "a class id read through another branch is null (branch-scoped)",
    (await publicClassById(prisma, graceBranch, open.id, now)) === null,
  );

  const seatsOf = (id: string) => classes.find((item) => item.id === id)?.seats;
  check("a class at capacity shows Full", seatsOf(full.id) === "full", String(seatsOf(full.id)));
  check("a class with 3 or fewer seats left shows Few seats left", seatsOf(few.id) === "few", String(seatsOf(few.id)));
  check("an uncapped class shows Open", seatsOf(open.id) === "open", String(seatsOf(open.id)));

  const ALLOWED_CLASS_KEYS = [
    // G2 (OD-14): F6's sessionBookingMode (OFF / INSTANT / APPROVAL) is the one booking field a public class carries (docs/02).
    // U9: imageUrl is the class card's signing-route path (cover, else the teacher's photo) — never a storage key.
    // AA4: the education system is part of the class's name (D-AA4-4); approved at AA13 (items 20, 21).
    "educationSystem", "endDate", "grade", "id", "imageUrl", "price", "requiresConfirmation", "schedules", "seats",
    "sessionBookingMode", "startDate", "subject", "teacherName", "teacherRating", "teacherUserId",
  ].join(",");
  check(
    "a public class carries exactly the allowlisted fields (no count, room, student, or money but price)",
    classes.every((item) => Object.keys(item).sort().join(",") === ALLOWED_CLASS_KEYS),
    Object.keys(classes[0] ?? {}).sort().join(","),
  );

  // U9: the card's image is null until a cover or the teacher's photo exists, then a path under /api — never the key.
  check("a class with no cover and no teacher photo has no image", classes.every((item) => item.imageUrl === null));
  await prisma.classGroup.update({ where: { id: open.id }, data: { coverKey: `${listedBranch.id}/cover.${open.id}.v1.png` } });
  const withCover = (await publicClassesForBranch(prisma, listedBranch, now)).find((item) => item.id === open.id);
  check(
    "a class with a cover gets the signing-route path, not the storage key",
    withCover?.imageUrl === `/api/class-images/${listedBranch.id}/${open.id}?v=cover.${open.id}.v1.png` && !JSON.stringify(withCover).includes(`${listedBranch.id}/cover`),
    String(withCover?.imageUrl),
  );
  check(
    "a guest's image lookup resolves for a listed class and refuses an unlisted branch's class",
    (await publicClassImage(prisma, listedBranch.id, open.id, now))?.kind === "cover" &&
      (await publicClassImage(prisma, unlisted.id, unlistedClass.id, now)) === null,
  );
  await prisma.classGroup.update({ where: { id: open.id }, data: { coverKey: null } });

  const search = await searchPublicClasses(prisma, now, {});
  check("the class search never returns an unlisted branch class", !search.some((item) => item.id === unlistedClass.id));
  check(
    "the class search never returns an inactive, ended or closed class",
    !search.some((item) => [inactive.id, ended.id, closed.id].includes(item.id)),
  );

  // The teacher page: a name, an average and classes — no count anywhere.
  const teacherPage = await publicTeacherAt(prisma, listedBranch, teacher.id, now);
  check("a teacher with listed classes has a page", teacherPage !== null);
  check(
    "the teacher page exposes exactly teacherUserId, name, rating and classes",
    teacherPage !== null && Object.keys(teacherPage).sort().join(",") === "classes,name,rating,teacherUserId",
    Object.keys(teacherPage ?? {}).join(","),
  );
  check("the teacher page exposes no count", !/count|capacity|enrolled|"ratings"/i.test(JSON.stringify(teacherPage)));
  check(
    "the teacher page rating is an average or null, never an object",
    teacherPage !== null && (teacherPage.rating === null || typeof teacherPage.rating === "number"),
  );
  check(
    "a teacher with nothing listed at the branch has no page",
    (await publicTeacherAt(prisma, listedBranch, idleTeacher.id, now)) === null,
  );
  check(
    "a teacher of an unlisted branch has no page",
    (await publicTeacherAt(prisma, listedBranch, hiddenTeacher.id, now)) === null,
  );

  // ── Y15 (D-Y15): location, the public branch shape, the Branch filter ──
  const Y15_ADDRESS = "12 Example Street, Downtown, Cairo";
  const Y15_MAP = "https://maps.app.goo.gl/y15StudentPortalCheck";
  await prisma.centerSettings.update({ where: { centerId: listed.id }, data: { address: Y15_ADDRESS, mapUrl: Y15_MAP } });
  await prisma.centerSettings.update({
    where: { centerId: unlisted.id },
    data: { address: "Unlisted street", mapUrl: "https://maps.app.goo.gl/y15Unlisted" },
  });
  const y15Listed = await publicBranchBySlug(prisma, PUBLIC_SLUGS.listed);
  // OLD -> NEW (Y15): the public branch shape gains `address` and `mapUrl` — a
  // listed branch's own choice to publish them (publicListing). Nothing else.
  const ALLOWED_BRANCH_KEYS = [
    "address", "id", "logoUrl", "mapUrl", "name", "nameEn", "pausedUntil", "slug", "themeColor", "timeZone",
  ].join(",");
  check(
    "Y15: a public branch carries exactly the allowlisted fields (address and map link added, no phone or email)",
    y15Listed !== null && Object.keys(y15Listed).sort().join(",") === ALLOWED_BRANCH_KEYS,
    Object.keys(y15Listed ?? {}).sort().join(","),
  );
  check(
    "Y15: a listed branch's page shows its address and map link",
    y15Listed?.address === Y15_ADDRESS && y15Listed?.mapUrl === Y15_MAP,
    JSON.stringify({ address: y15Listed?.address, mapUrl: y15Listed?.mapUrl }),
  );
  check(
    "Y15: an unlisted branch's address never reaches a guest (the branch itself is null)",
    (await publicBranchBySlug(prisma, PUBLIC_SLUGS.unlisted)) === null &&
      !(await listPublicBranches(prisma, 1)).branches.some((branch) => branch.address === "Unlisted street"),
  );
  await prisma.$executeRaw`UPDATE "CenterSettings" SET "mapUrl" = 'https://evil.example/maps' WHERE "centerId" = ${listed.id}`;
  check(
    "Y15: a stored link that is not Google Maps is never rendered (mapUrl null)",
    (await publicBranchBySlug(prisma, PUBLIC_SLUGS.listed))?.mapUrl === null,
  );
  await prisma.centerSettings.update({ where: { centerId: listed.id }, data: { mapUrl: Y15_MAP } });
  let y15HttpRefused = false;
  try {
    await prisma.$executeRaw`UPDATE "CenterSettings" SET "mapUrl" = 'http://maps.google.com/x' WHERE "centerId" = ${listed.id}`;
  } catch {
    y15HttpRefused = true;
  }
  let y15LongRefused = false;
  try {
    await prisma.centerSettings.update({ where: { centerId: listed.id }, data: { address: "x".repeat(201) } });
  } catch {
    y15LongRefused = true;
  }
  check("Y15: the database refuses an http map link and a 201-character address (CHECKs)", y15HttpRefused && y15LongRefused);

  const y15OneBranch = await searchPublicClasses(prisma, now, { branch: PUBLIC_SLUGS.listed });
  check(
    "Y15: Explore's Branch filter returns that listed branch's classes only",
    y15OneBranch.length > 0 && y15OneBranch.every((item) => item.branch.slug === PUBLIC_SLUGS.listed),
  );
  check(
    "Y15: the Branch filter on an unlisted branch returns nothing",
    (await searchPublicClasses(prisma, now, { branch: PUBLIC_SLUGS.unlisted })).length === 0,
  );
  const y15Options = new Set((await publicBranchOptions(prisma)).map((option) => option.slug));
  check(
    "Y15: the Branch filter lists the listed, GRACE and ONBOARDING branches, never unlisted / SUSPENDED / ARCHIVED",
    y15Options.has(PUBLIC_SLUGS.listed) &&
      y15Options.has(PUBLIC_SLUGS.grace) &&
      y15Options.has(PUBLIC_SLUGS.onboarding) &&
      ![PUBLIC_SLUGS.unlisted, PUBLIC_SLUGS.suspended, PUBLIC_SLUGS.archived].some((slug) => y15Options.has(slug)),
  );
  check(
    "Y15: the Explore branch param accepts a slug and drops anything else",
    parseExploreFilters({ branch: "Downtown-1" }).branch === "downtown-1" &&
      parseExploreFilters({ branch: "../x" }).branch === undefined &&
      parseExploreFilters({ branch: "" }).branch === undefined,
  );

  // BUG4 (note 22: "one rule for both"), OLD -> NEW: Discover read any accessible branch, listed
  // or not -> it reads the branches Explore shows, no others.
  const y15Discover = await discoverCenter(prisma, listed.id);
  check(
    "Y15: Discover's branch page reads a listed branch's location, and nothing of an unlisted one",
    y15Discover?.settings?.address === Y15_ADDRESS &&
      (await discoverCenterLocation(prisma, listed.id)).address === Y15_ADDRESS &&
      (await discoverCenter(prisma, unlisted.id)) === null &&
      (await discoverCenterLocation(prisma, unlisted.id)).address === null,
  );
  check(
    "Y15: Discover's branch page is null for an ARCHIVED or SUSPENDED branch",
    (await discoverCenter(prisma, archived.id)) === null &&
      (await discoverCenter(prisma, suspended.id)) === null &&
      (await discoverCenterLocation(prisma, archived.id)).address === null,
  );
  const discoverSource = readFileSync("lib/db/discover.ts", "utf8");
  const publicSource = readFileSync("lib/db/public-catalog.ts", "utf8");
  check(
    "Y15: branch pages read BRANCH_ONLY branches only (Discover through ACCESSIBLE_CENTER, Explore through publicBranchWhere)",
    /export function discoverCenter\([\s\S]*?\.\.\.ACCESSIBLE_CENTER/.test(discoverSource) &&
      /export async function discoverCenterLocation[\s\S]*?center: ACCESSIBLE_CENTER/.test(discoverSource) &&
      /function publicBranchWhere[\s\S]*?\.\.\.BRANCH_ONLY/.test(publicSource) &&
      /export async function publicBranchOptions[\s\S]*?publicBranchWhere\(\)/.test(publicSource),
  );

  // The one map-link rule (lib/map-url.ts) and the settings form's schema.
  const y15Accepts = [
    "https://maps.google.com/?q=30.04,31.23",
    "https://www.google.com/maps/place/Cairo",
    "https://maps.app.goo.gl/AbC123",
    "https://goo.gl/maps/AbC123",
  ];
  const y15Refuses = [
    "http://maps.google.com/?q=1",
    "https://maps.google.com.evil.io/x",
    "https://evil.io/maps",
    "https://www.google.com/search?q=maps",
    "https://user:pw@maps.google.com/",
    "javascript:alert(1)",
    "maps.app.goo.gl/AbC",
  ];
  check(
    "Y15: a map link must be https on a Google Maps host",
    y15Accepts.every((url) => parseMapUrl(url).ok) && y15Refuses.every((url) => !parseMapUrl(url).ok) && safeMapUrl("https://evil.io/maps") === null,
    JSON.stringify([...y15Accepts.filter((url) => !parseMapUrl(url).ok), ...y15Refuses.filter((url) => parseMapUrl(url).ok)]),
  );
  const y15Form = {
    locale: "en", defaultLateThreshold: "10", timezone: "Africa/Cairo",
    centerDataVisibilityDays: "30", teacherDataVisibilityDays: "30",
  };
  const y15Ok = generalSettingsSchema.safeParse({ ...y15Form, address: "  1  Nile St  ", mapUrl: Y15_MAP });
  const y15Blank = generalSettingsSchema.safeParse({ ...y15Form, address: "", mapUrl: "" });
  const y15BadHost = generalSettingsSchema.safeParse({ ...y15Form, mapUrl: "https://evil.io/maps" });
  const y15TooLong = generalSettingsSchema.safeParse({ ...y15Form, address: "x".repeat(201) });
  check(
    "Y15: Settings → General keeps a tidy address and a Google Maps link, stores blanks as null, refuses another host and 201 characters",
    y15Ok.success && y15Ok.data.address === "1 Nile St" && y15Ok.data.mapUrl === Y15_MAP &&
      y15Blank.success && y15Blank.data.address === null && y15Blank.data.mapUrl === null &&
      !y15BadHost.success && y15BadHost.error.issues.some((issue) => issue.message === "mapUrlHost") &&
      !y15TooLong.success && y15TooLong.error.issues.some((issue) => issue.message === "addressTooLong"),
  );

  // ── Y16 (D-Y16): revisions and teacher profiles on Explore ──────────────
  const y16Day = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 5));
  const makeRevision = (centerId: string, teacherId: string, title: string) =>
    prisma.session.create({
      data: scopedData(centerId, {
        classGroupId: null,
        kind: "REVISION" as const,
        title,
        teacherId,
        date: y16Day,
        startTime: "10:00",
        endTime: "12:00",
        priceSnapshot: 8_000,
        centerShareType: "PERCENTAGE" as const,
        centerShareValue: 15,
        isManual: true,
        seatLimit: 60,
        bookingMode: "INSTANT" as const,
      }),
    });
  const listedRevision = await makeRevision(listed.id, teacher.id, "Y16 listed revision");
  const unlistedRevision = await makeRevision(unlisted.id, hiddenTeacher.id, "Y16 unlisted revision");
  // A teacher's own PERSONAL workspace (W8a) with a revision of theirs: never on a profile.
  const personal = await prisma.center.create({
    data: {
      slug: "student-portal-check-pub-personal",
      name: "student-portal-check-pub-personal",
      kind: "PERSONAL",
      lifecycleState: "ACTIVE",
      // A PERSONAL centre belongs to its teacher's personal organization (W8a CHECK).
      organization: { create: { name: "student-portal-check-pub-personal", ownerUserId: teacher.id } },
      settings: { create: { publicListing: true } },
    },
  });
  await prisma.membership.create({
    data: scopedData(personal.id, { userId: teacher.id, role: "TEACHER", firstName: "Local", lastName: "Name", joinedAt: new Date() }),
  });
  const personalRevision = await makeRevision(personal.id, teacher.id, "Y16 personal revision");

  const y16Search = await searchPublicRevisions(prisma, now, {});
  const y16Ids = new Set(y16Search.map((item) => item.id));
  check(
    "Y16: Explore's Revisions lists a listed branch's upcoming revision, never an unlisted branch's or a PERSONAL workspace's",
    y16Ids.has(listedRevision.id) && !y16Ids.has(unlistedRevision.id) && !y16Ids.has(personalRevision.id),
  );
  const ALLOWED_REVISION_KEYS = [
    // BUG7 (note 33): and which it is, a revision or an exam ("kind").
    "bookingMode", "date", "educationSystem", "endTime", "grade", "id", "kind", "price", "seats", "startTime", "subject", "teacherName",
    "teacherUserId", "title",
  ].join(",");
  const y16Listed = y16Search.find((item) => item.id === listedRevision.id);
  check(
    "Y16: a public revision carries exactly the allowlisted fields (seats a status, no count, no cut, no student)",
    y16Listed !== undefined &&
      Object.keys(y16Listed).filter((key) => key !== "branch").sort().join(",") === ALLOWED_REVISION_KEYS &&
      ["open", "few", "full"].includes(y16Listed.seats),
    Object.keys(y16Listed ?? {}).sort().join(","),
  );
  check(
    "Y16: a revision page resolves at its listed branch and is null through another branch",
    (await publicRevisionById(prisma, listedBranch, listedRevision.id, now)) !== null &&
      (await publicRevisionById(prisma, graceBranch, listedRevision.id, now)) === null,
  );

  const y16Profile = await publicTeacherProfile(prisma, teacher.id, now);
  const ALLOWED_PROFILE_KEYS = ["bio", "branches", "name", "photoUrl", "rating", "teacherUserId"].join(",");
  check(
    "Y16: a public teacher profile carries exactly the allowlisted fields (no phone, email, student or count)",
    y16Profile !== null && Object.keys(y16Profile).sort().join(",") === ALLOWED_PROFILE_KEYS,
    Object.keys(y16Profile ?? {}).sort().join(","),
  );
  check(
    "Y16: the profile shows the account's own name, not a branch's local record",
    y16Profile?.name === `${teacher.firstName} ${teacher.lastName}`,
    y16Profile?.name,
  );
  check(
    "Y16: the profile lists listed branches only (BRANCH_ONLY — never the teacher's PERSONAL workspace)",
    y16Profile !== null &&
      y16Profile.branches.every((entry) => entry.branch.slug === PUBLIC_SLUGS.listed) &&
      y16Profile.branches.some((entry) => entry.revisions.some((item) => item.id === listedRevision.id)) &&
      y16Profile.branches.some((entry) => entry.classes.some((item) => item.id === open.id)),
  );
  check(
    "Y16: a teacher with nothing listed has no public profile (unlisted branch only → null)",
    (await publicTeacherProfile(prisma, hiddenTeacher.id, now)) === null,
  );
  const otherMembership = await prisma.membership.findFirstOrThrow({ where: { userId: hiddenTeacher.id, role: "TEACHER" } });
  const pickOther = await saveTeacherPublicProfile(prisma, teacher.id, { visible: true, bio: "Y16", photoMembershipId: otherMembership.id });
  check("Y16: a teacher cannot pick another teacher's photo (photoNotFound)", !pickOther.ok && pickOther.error === "photoNotFound");
  const personalMembership = await prisma.membership.findFirstOrThrow({ where: { userId: teacher.id, centerId: personal.id } });
  const pickPersonal = await saveTeacherPublicProfile(prisma, teacher.id, { visible: true, bio: "Y16", photoMembershipId: personalMembership.id });
  check("Y16: …nor a PERSONAL workspace's (photoNotFound)", !pickPersonal.ok && pickPersonal.error === "photoNotFound");
  const longBio = await saveTeacherPublicProfile(prisma, teacher.id, { visible: true, bio: "x".repeat(301), photoMembershipId: null });
  const longBioDb = await prisma.teacherPublicProfile
    .upsert({ where: { userId: teacher.id }, create: { userId: teacher.id, bio: "x".repeat(301) }, update: { bio: "x".repeat(301) } })
    .then(() => "written")
    .catch(() => "refused");
  check("Y16: a bio over 300 characters is refused (the writer and the CHECK)", !longBio.ok && longBio.error === "bioTooLong" && longBioDb === "refused");
  const hide = await saveTeacherPublicProfile(prisma, teacher.id, { visible: false, bio: "A short bio.", photoMembershipId: null });
  check(
    "Y16: a hidden profile is null (404) and its links fall back to the per-branch page",
    hide.ok &&
      (await publicTeacherProfile(prisma, teacher.id, now)) === null &&
      (await hiddenPublicProfiles(prisma, [teacher.id])).has(teacher.id) &&
      (await publicTeacherAt(prisma, listedBranch, teacher.id, now)) !== null,
  );
  const profileSource = readFileSync("lib/db/teacher-profiles.ts", "utf8");
  const revisionSource = readFileSync("lib/db/revisions.ts", "utf8");
  check(
    "Y16: profiles list branches through BRANCH_ONLY and read each branch scoped; revisions read one branch through scopedWhere",
    /export async function teacherBranchIds[\s\S]*?\.\.\.BRANCH_ONLY/.test(profileSource) &&
      /export function teacherMembershipAt[\s\S]*?scopedWhere\(centerId/.test(profileSource) &&
      /function revisionWhere[\s\S]*?return scopedWhere\(centerId/.test(revisionSource),
  );
  check(
    "Y16: neither module selects a phone, an email or a student",
    ![/\bphone\b/i, /\bemail\b/i, /\bstudentId\s*:/, /\bstudentProfiles?\s*:/].some(
      (pattern) => pattern.test(profileSource.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "")) ||
        pattern.test(revisionSource.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "")),
    ),
  );
  await prisma.center.delete({ where: { id: personal.id } });
  await prisma.teacherPublicProfile.deleteMany({ where: { userId: teacher.id } });

  await deleteAuditRows(prisma, {
    centerId: { in: [listed.id, grace.id, unlisted.id, onboarding.id, suspended.id, archived.id] },
  });
}

/**
 * F4 — a NEW branch profile is seeded from the student's own account (the
 * grade they say they are in, when the branch offers it, and the parent they
 * declared); an existing profile is never overwritten; and a sign-up intent
 * grants nothing. Runs the REAL `ensureStudentProfile` (through
 * `reserveOrEnroll`).
 */
async function checkAccountSeeding(
  centerA: { id: string },
  centerB: { id: string },
  teacherA: { id: string },
  teacherB: { id: string },
): Promise<void> {
  console.log("\nF4 - account grade and declared parent seed a new branch profile");

  const gSeed = await prisma.catalogGrade.create({ data: { nameAr: "Student-Portal-Check Seed", nameEn: "Student-Portal-Check Seed" } });
  const gOther = await prisma.catalogGrade.create({ data: { nameAr: "Student-Portal-Check Other", nameEn: "Student-Portal-Check Other" } });
  const gNotOffered = await prisma.catalogGrade.create({ data: { nameAr: "Student-Portal-Check Unoffered", nameEn: "Student-Portal-Check Unoffered" } });
  for (const centerId of [centerA.id, centerB.id]) {
    for (const grade of [gSeed, gOther]) {
      await prisma.centerCatalogSelection.create({ data: { centerId, kind: "GRADE", gradeId: grade.id } });
    }
  }

  // AA4 (D-AA4-8): the education system is seeded exactly as the grade is.
  const [sSeed, sNotOffered] = await Promise.all(
    ["Seed", "Unoffered"].map((tag) =>
      prisma.catalogEducationSystem.create({ data: { nameAr: `Student-Portal-Check ${tag}`, nameEn: `Student-Portal-Check ${tag}` } }),
    ),
  );
  await prisma.centerCatalogSelection.create({ data: { centerId: centerA.id, kind: "EDUCATION_SYSTEM", educationSystemId: sSeed.id } });

  const user = (tag: string, data: { gradeId?: string; educationSystemId?: string; signupIntent?: "STUDENT" | "PARENT" | "TEACHER" } = {}) =>
    prisma.user.create({
      data: { firstName: "F4", lastName: tag, email: `student-portal-check-f4-${tag}@kayedu.test`, locale: "en", ...data },
    });
  const invite = (studentUserId: string, phone: string, status: "PENDING" | "ACCEPTED" | "REVOKED", createdAt: Date, first = "Pat") =>
    prisma.familyInvitation.create({
      data: {
        studentUserId,
        codeHash: hashFamilyCode(generateFamilyCode()),
        codeHint: "ab",
        source: "STUDENT_INVITE",
        createdBy: studentUserId,
        declaredParentFirstName: first,
        declaredParentLastName: "Parent",
        declaredParentPhone: phone,
        status,
        createdAt,
      },
    });
  const classA = await makeClass(centerA.id, teacherA.id);
  const classA2 = await makeClass(centerA.id, teacherA.id);
  const classB = await makeClass(centerB.id, teacherB.id);
  const join = (centerId: string, classGroupId: string, studentUserId: string) =>
    prisma.$transaction((tx) => reserveOrEnroll(tx, { centerId, classGroupId, studentUserId }));
  const profileAt = (centerId: string, userId: string) => prisma.studentProfile.findFirst({ where: { centerId, userId } });
  const day = 24 * 60 * 60 * 1000;

  // a. grade + declared parent -> seeded, and whole: no second form.
  const u1 = await user("whole", { gradeId: gSeed.id, educationSystemId: sSeed.id });
  await invite(u1.id, "+201000000001", "ACCEPTED", new Date(Date.now() - 2 * day), "Older");
  await invite(u1.id, "+201000000002", "PENDING", new Date(Date.now() - day), "Newer");
  await join(centerA.id, classA.id, u1.id);
  const whole = await profileAt(centerA.id, u1.id);
  check(
    "A new profile takes the account grade and the latest declared parent, and is stamped complete",
    whole?.gradeId === gSeed.id && whole.parentPhone === "+201000000002" && whole.parentFirstName === "Newer" &&
      whole.parentLastName === "Parent" && whole.profileCompletedAt !== null,
    JSON.stringify(whole),
  );

  check("AA4: …and the account's education system, as this branch offers it", whole?.educationSystemId === sSeed.id);

  // b. grade only -> the form stays.
  const u2 = await user("grade-only", { gradeId: gSeed.id, educationSystemId: sNotOffered.id });
  await join(centerA.id, classA.id, u2.id);
  const gradeOnly = await profileAt(centerA.id, u2.id);
  check("AA4: a system this branch does not offer is left empty, and holds nothing else back", gradeOnly?.educationSystemId === null && gradeOnly.gradeId === gSeed.id);
  check("Grade without a parent: seeded, but the one-time form still stands", gradeOnly?.gradeId === gSeed.id && gradeOnly.parentPhone === null && gradeOnly.profileCompletedAt === null);

  // c. parent only -> the form stays.
  const u3 = await user("parent-only");
  await invite(u3.id, "+201000000003", "PENDING", new Date());
  await join(centerA.id, classA.id, u3.id);
  const parentOnly = await profileAt(centerA.id, u3.id);
  check("Parent without a grade: seeded, but the one-time form still stands", parentOnly?.gradeId === null && parentOnly.parentPhone === "+201000000003" && parentOnly.profileCompletedAt === null);

  // d. a grade this branch does not offer is not seeded (SEC-49).
  const u4 = await user("unoffered", { gradeId: gNotOffered.id });
  await invite(u4.id, "+201000000004", "PENDING", new Date());
  await join(centerA.id, classA.id, u4.id);
  const unoffered = await profileAt(centerA.id, u4.id);
  check("A grade the branch does not offer is left empty, so the form stays", unoffered?.gradeId === null && unoffered.profileCompletedAt === null);

  // e. a cancelled invitation declares nobody.
  const u5 = await user("cancelled", { gradeId: gSeed.id });
  await invite(u5.id, "+201000000005", "REVOKED", new Date());
  await join(centerA.id, classA.id, u5.id);
  const cancelled = await profileAt(centerA.id, u5.id);
  check("A cancelled invitation seeds no parent", cancelled?.parentPhone === null && cancelled.profileCompletedAt === null);

  // f. an existing profile is never overwritten; the account never reaches into a branch.
  const before = await profileAt(centerA.id, u1.id);
  await prisma.user.update({ where: { id: u1.id }, data: { gradeId: gOther.id, educationSystemId: sNotOffered.id } });
  await join(centerA.id, classA2.id, u1.id);
  const after = await profileAt(centerA.id, u1.id);
  check(
    "Changing the account grade changes no existing branch record (and joining a second class re-seeds nothing)",
    before !== null && after !== null && after.gradeId === gSeed.id && after.updatedAt.getTime() === before.updatedAt.getTime(),
  );
  check("AA4: changing the account's education system leaves the branch's record alone too", after?.educationSystemId === sSeed.id);
  await join(centerB.id, classB.id, u1.id);
  const atB = await profileAt(centerB.id, u1.id);
  check("A second branch seeds from the account as it is now, independently of the first", atB?.gradeId === gOther.id && atB.parentPhone === "+201000000002");

  // g. a sign-up intent grants nothing.
  for (const intent of ["STUDENT", "PARENT", "TEACHER"] as const) {
    const declared = await user(`intent-${intent.toLowerCase()}`, { signupIntent: intent });
    const relations = await resolveCenterRelations(prisma, declared.id);
    const reads = await Promise.all([
      prisma.membership.count({ where: { userId: declared.id } }),
      prisma.studentProfile.count({ where: { userId: declared.id } }),
      prisma.familyLink.count({ where: { OR: [{ parentUserId: declared.id }, { studentUserId: declared.id }] } }),
    ]);
    check(
      `A ${intent} sign-up intent creates and grants nothing: no relation, membership, profile or family link`,
      relations.length === 0 && reads.every((count) => count === 0),
    );
  }
  await checkLeaveClass(centerA, centerB, teacherA);
  await deleteAuditRows(prisma, { centerId: { in: [centerA.id, centerB.id] } });
}

/**
 * F6 — single-session booking, through the REAL `lib/db/session-bookings.ts`:
 * OFF refuses; INSTANT confirms at once (and only then makes the profile);
 * APPROVAL waits and confirm makes the profile; the last seat cannot be taken
 * twice by two concurrent requests; an old `maxBookingSeats` limits nothing
 * (BUG2); both blocks refuse at request and at confirm; the per-account
 * cap of 10 open bookings; a started session takes no booking and a pending
 * one expires (nothing written); a student cancels only until start; seats
 * leave as a status; and another branch cannot resolve this branch's booking.
 */
async function checkSessionBookings(
  centerA: { id: string },
  centerB: { id: string },
  teacherA: { id: string },
): Promise<void> {
  console.log("\nF6 — single-session booking");

  const DAY = 24 * 60 * 60 * 1000;
  const utcDay = (offset: number) => {
    const d = new Date(Date.now() + offset * DAY);
    return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  };
  let slot = 0;
  const session = (classGroupId: string, dayOffset = 3) =>
    prisma.session.create({
      data: scopedData(centerA.id, {
        classGroupId,
        teacherId: teacherA.id,
        date: utcDay(dayOffset),
        // Distinct start times keep the (class, date, start) unique happy.
        startTime: `${String(8 + (slot % 12)).padStart(2, "0")}:${String((slot++ * 5) % 60).padStart(2, "0")}`,
        endTime: "22:00",
        priceSnapshot: 10_000,
      }),
    });
  const bookingClass = async (
    mode: "OFF" | "INSTANT" | "APPROVAL",
    opts: { capacity?: number; maxBookingSeats?: number } = {},
  ) => {
    const row = await makeClass(centerA.id, teacherA.id, { capacity: opts.capacity });
    return prisma.classGroup.update({
      where: { id: row.id },
      data: { sessionBookingMode: mode, maxBookingSeats: opts.maxBookingSeats ?? null },
    });
  };
  const book = (sessionId: string, studentUserId: string, centerId = centerA.id) =>
    prisma.$transaction((tx) => requestBooking(tx, { centerId, sessionId, studentUserId }));

  // Y6 (D-Y06): a NEW class takes single-session bookings Instantly unless its
  // writer says otherwise; existing classes keep theirs (OLD -> NEW: the
  // default for a newly created class was OFF).
  const y6Default = await makeClass(centerA.id, teacherA.id);
  check("Y6: a class created without a booking mode is INSTANT (the column default)", y6Default.sessionBookingMode === "INSTANT");
  const y6Base = {
    locale: "en", teacherId: "t", educationSystemId: "sys", roomId: "r", price: "100", centerShareType: "PERCENTAGE", shareValue: "10",
    startDate: "2026-12-01", endDate: "2027-01-01",
  };
  const y6Create = classGroupSchema.safeParse(y6Base);
  const y6Update = classGroupUpdateSchema.safeParse({ ...y6Base, id: "c" });
  check(
    "Y6: the New class schema defaults to INSTANT; the Edit schema leaves an unposted mode unchanged (undefined)",
    y6Create.success && y6Create.data.sessionBookingMode === "INSTANT" && y6Update.success && y6Update.data.sessionBookingMode === undefined,
  );
  const y6Migration = readFileSync("prisma/migrations/20261130100000_y6_holiday_tags_over_capacity/migration.sql", "utf8");
  check(
    "Y6: the migration changes the column default only — no existing class's mode is rewritten",
    /ALTER COLUMN "sessionBookingMode" SET DEFAULT 'INSTANT'/.test(y6Migration) && !/UPDATE\s+"ClassGroup"/i.test(y6Migration),
  );
  check(
    "Y6: the engine's and the New class form's default is INSTANT",
    DEFAULT_SESSION_BOOKING_MODE === "INSTANT" &&
      /sessionBookingMode: "INSTANT"/.test(readFileSync("app/[locale]/(center)/classes/class-form.tsx", "utf8")),
  );

  // OFF — every pre-F6 class.
  const off = await bookingClass("OFF");
  const offSession = await session(off.id);
  const s1 = await makeStudentUser("f6-s1");
  const offResult = await book(offSession.id, s1.id);
  check("A class with booking OFF refuses a booking (bookingOff)", !offResult.ok && offResult.error === "bookingOff");

  // INSTANT — confirmed at once; the profile is made then.
  const instant = await bookingClass("INSTANT");
  const instantSession = await session(instant.id);
  const instantResult = await book(instantSession.id, s1.id);
  const s1Profile = await prisma.studentProfile.findFirst({ where: { centerId: centerA.id, userId: s1.id } });
  check(
    "INSTANT: the booking is CONFIRMED at once and the StudentProfile is created then",
    instantResult.ok && instantResult.kind === "confirmed" && instantResult.booking.status === "CONFIRMED" && s1Profile !== null,
    JSON.stringify(instantResult),
  );
  const again = await book(instantSession.id, s1.id);
  check("A second booking of the same session is alreadyBooked", !again.ok && again.error === "alreadyBooked");

  // APPROVAL — pending, no profile until confirmed.
  const approval = await bookingClass("APPROVAL");
  const approvalSession = await session(approval.id);
  const s2 = await makeStudentUser("f6-s2");
  const pending = await book(approvalSession.id, s2.id);
  const s2ProfileBefore = await prisma.studentProfile.count({ where: { centerId: centerA.id, userId: s2.id } });
  check(
    "APPROVAL: the booking is PENDING and no StudentProfile exists yet",
    pending.ok && pending.kind === "pending" && s2ProfileBefore === 0,
  );
  const crossCentre = pending.ok
    ? await prisma.$transaction((tx) => confirmBooking(tx, centerB.id, pending.booking.id, teacherA.id))
    : null;
  check("Another branch cannot confirm this branch's booking (notFound)", crossCentre?.ok === false && crossCentre.error === "notFound");
  const confirmed = pending.ok
    ? await prisma.$transaction((tx) => confirmBooking(tx, centerA.id, pending.booking.id, teacherA.id))
    : null;
  const s2ProfileAfter = await prisma.studentProfile.count({ where: { centerId: centerA.id, userId: s2.id } });
  const confirmAudit = pending.ok
    ? await prisma.auditLog.count({ where: { centerId: centerA.id, action: "sessionBooking.confirm", entityId: pending.booking.id } })
    : 0;
  check(
    "Confirming makes it CONFIRMED, creates the profile, and writes one sessionBooking.confirm audit row",
    confirmed?.ok === true && confirmed.booking.status === "CONFIRMED" && s2ProfileAfter === 1 && confirmAudit === 1,
  );
  const reconfirm = pending.ok
    ? await prisma.$transaction((tx) => confirmBooking(tx, centerA.id, pending.booking.id, teacherA.id))
    : null;
  check("A resolved booking cannot be resolved again (notPending)", reconfirm?.ok === false && reconfirm.error === "notPending");

  // Enrolled students do not book.
  const enrolledUser = await makeStudentUser("f6-enrolled");
  await prisma.$transaction((tx) =>
    reserveOrEnroll(tx, { centerId: centerA.id, classGroupId: instant.id, studentUserId: enrolledUser.id }),
  );
  const enrolledBook = await book(instantSession.id, enrolledUser.id);
  check(
    "A student enrolled in the class cannot book one of its sessions (alreadyEnrolled)",
    !enrolledBook.ok && enrolledBook.error === "alreadyEnrolled",
  );

  // The last seat, two concurrent requests → exactly one.
  const tiny = await bookingClass("INSTANT", { capacity: 1 });
  const tinySession = await session(tiny.id);
  const racerA = await makeStudentUser("f6-race-a");
  const racerB = await makeStudentUser("f6-race-b");
  const race = await Promise.all([book(tinySession.id, racerA.id), book(tinySession.id, racerB.id)]);
  const winners = race.filter((result) => result.ok).length;
  const losers = race.filter((result) => !result.ok && result.error === "sessionFull").length;
  const confirmedTiny = await prisma.sessionBooking.count({ where: { sessionId: tinySession.id, status: "CONFIRMED" } });
  check(
    "Two concurrent requests for the last seat: exactly one wins, the other is sessionFull",
    winners === 1 && losers === 1 && confirmedTiny === 1,
    JSON.stringify(race.map((result) => (result.ok ? "ok" : result.error))),
  );
  const tinyRoom = tiny.roomId
    ? await prisma.room.findFirst({ where: { id: tiny.roomId }, select: { id: true, name: true, capacity: true } })
    : null;
  const tinySeats = await upcomingBookableSessions(prisma, centerA.id, { ...tiny, room: tinyRoom, extraRooms: [] });
  check(
    "The class page shows the full session as a status, never a count",
    tinySeats.find((row) => row.id === tinySession.id)?.seats === "full" &&
      tinySeats.every((row) => Object.keys(row).sort().join(",") === "date,endTime,id,seats,startTime"),
  );

  // Y15 (D-Y15): the class page lists the next 3 sessions only, earliest first.
  const y15Many = await bookingClass("INSTANT", { capacity: 10 });
  const y15Sessions = [];
  for (const offset of [6, 2, 5, 3, 4]) y15Sessions.push(await session(y15Many.id, offset));
  const y15Room = y15Many.roomId
    ? await prisma.room.findFirst({ where: { id: y15Many.roomId }, select: { id: true, name: true, capacity: true } })
    : null;
  const y15Upcoming = await upcomingBookableSessions(prisma, centerA.id, { ...y15Many, room: y15Room, extraRooms: [] });
  const y15Expected = [...y15Sessions].sort((a, b) => a.date.getTime() - b.date.getTime()).slice(0, 3).map((row) => row.id);
  check(
    "Y15: the class page lists the next 3 upcoming sessions only, earliest first",
    UPCOMING_SESSIONS_SHOWN === 3 && y15Upcoming.map((row) => row.id).join(",") === y15Expected.join(","),
    JSON.stringify(y15Upcoming.map((row) => row.date)),
  );

  // BUG2 (D-BUG2-8), OLD -> NEW (listed): "a booking is refused when the booking
  // cap is reached" -> "only the seats limit it". The old cap is still stored.
  const capped = await bookingClass("INSTANT", { capacity: 2, maxBookingSeats: 1 });
  const cappedSession = await session(capped.id);
  const c1 = await book(cappedSession.id, (await makeStudentUser("f6-cap-1")).id);
  const c2 = await book(cappedSession.id, (await makeStudentUser("f6-cap-2")).id);
  const c3 = await book(cappedSession.id, (await makeStudentUser("f6-cap-3")).id);
  check(
    "BUG2: a class's old booking cap of 1 is not read — both of its 2 seats book, and only the seats refuse the third (sessionFull)",
    c1.ok && c2.ok && !c3.ok && c3.error === "sessionFull",
  );

  // Both blocks, at request and at confirm.
  const blockClass = await bookingClass("APPROVAL");
  const blockSession = await session(blockClass.id);
  const teacherBlocked = await makeStudentUser("f6-block-teacher");
  await prisma.studentBlock.create({
    data: scopedData(centerA.id, { scope: TEACHER_SCOPE, refId: teacherA.id, blockedUserId: teacherBlocked.id }),
  });
  const atRequest = await book(blockSession.id, teacherBlocked.id);
  check(
    "A TEACHER-scope block refuses the booking at request (studentBlocked)",
    !atRequest.ok && atRequest.error === "studentBlocked",
  );
  const lateBlocked = await makeStudentUser("f6-block-class");
  const waiting = await book(blockSession.id, lateBlocked.id);
  await prisma.studentBlock.create({
    data: scopedData(centerA.id, { scope: CLASS_SCOPE, refId: blockClass.id, blockedUserId: lateBlocked.id }),
  });
  const atConfirm = waiting.ok
    ? await prisma.$transaction((tx) => confirmBooking(tx, centerA.id, waiting.booking.id, teacherA.id))
    : null;
  check(
    "A CLASS-scope block placed after the request refuses the confirm (studentBlocked)",
    waiting.ok && atConfirm?.ok === false && atConfirm.error === "studentBlocked",
  );

  // The per-account cap: 10 open bookings, the 11th refused.
  const many = await bookingClass("INSTANT");
  const manySessions = [];
  for (let i = 0; i < BOOKING_CAPS.openBookings + 1; i += 1) manySessions.push(await session(many.id, 4 + i));
  const heavy = await makeStudentUser("f6-cap-account");
  const manyResults = [];
  for (const row of manySessions) manyResults.push(await book(row.id, heavy.id));
  const last = manyResults.at(-1)!;
  check(
    `One account holds at most ${BOOKING_CAPS.openBookings} open bookings; the next is bookingLimit`,
    BOOKING_CAPS.openBookings === 10 &&
      manyResults.slice(0, -1).every((result) => result.ok) &&
      !last.ok && last.error === "bookingLimit",
  );

  // Z11 (D-Z11): the cap is the registry's value in force. Raised to 12 (a
  // PlatformLimit row), the 11th and 12th bookings work and the 13th is
  // refused; with the row gone (Reset) the default 10 applies again.
  const keptLimit = await prisma.platformLimit.findUnique({ where: { key: "openBookings" } });
  try {
    await prisma.platformLimit.upsert({
      where: { key: "openBookings" },
      create: { key: "openBookings", value: 12, updatedById: heavy.id },
      update: { value: 12, updatedById: heavy.id },
    });
    const raisedSessions = [];
    for (let i = 0; i < 3; i += 1) raisedSessions.push(await session(many.id, 4 + BOOKING_CAPS.openBookings + 1 + i));
    const eleventh = await book(manySessions.at(-1)!.id, heavy.id);
    const twelfth = await book(raisedSessions[0].id, heavy.id);
    const thirteenth = await book(raisedSessions[1].id, heavy.id);
    check(
      "Raised to 12 on /admin/limits: the 11th and 12th bookings work, the 13th is bookingLimit",
      eleventh.ok && twelfth.ok && !thirteenth.ok && thirteenth.error === "bookingLimit",
    );
    await prisma.platformLimit.deleteMany({ where: { key: "openBookings" } });
    const afterReset = await book(raisedSessions[2].id, heavy.id);
    check("Reset to the default: holding 12, the next is bookingLimit again", !afterReset.ok && afterReset.error === "bookingLimit");
  } finally {
    await prisma.platformLimit.deleteMany({ where: { key: "openBookings" } });
    if (keptLimit) await prisma.platformLimit.create({ data: { key: keptLimit.key, value: keptLimit.value, updatedById: keptLimit.updatedById } });
  }

  // A started session takes no booking; a pending one expires and cannot be confirmed.
  const past = await session(instant.id, -1);
  const lateBook = await book(past.id, (await makeStudentUser("f6-late")).id);
  check(
    "A session that has started takes no booking (sessionUnavailable)",
    !lateBook.ok && lateBook.error === "sessionUnavailable",
  );
  const expiring = await session(approval.id, 2);
  const expiringBooking = await book(expiring.id, (await makeStudentUser("f6-expiring")).id);
  const afterStart = new Date(Date.now() + 4 * DAY);
  const expiredConfirm = expiringBooking.ok
    ? await prisma.$transaction((tx) =>
        confirmBooking(tx, centerA.id, expiringBooking.booking.id, teacherA.id, { now: afterStart }),
      )
    : null;
  const expiredReject = expiringBooking.ok
    ? await prisma.$transaction((tx) =>
        rejectBooking(tx, centerA.id, expiringBooking.booking.id, teacherA.id, { now: afterStart }),
      )
    : null;
  const stillPending = expiringBooking.ok
    ? await prisma.sessionBooking.findUniqueOrThrow({ where: { id: expiringBooking.booking.id } })
    : null;
  check(
    "A pending booking whose session started is expired: confirm and reject are refused, nothing is written",
    expiredConfirm?.ok === false && expiredConfirm.error === "expired" &&
      expiredReject?.ok === false && expiredReject.error === "expired" &&
      stillPending?.status === "PENDING" && stillPending.resolvedAt === null,
  );

  // The student cancels their own booking, until the session starts.
  const cancellable = await session(instant.id, 5);
  const canceller = await makeStudentUser("f6-canceller");
  const toCancel = await book(cancellable.id, canceller.id);
  const someoneElse = toCancel.ok
    ? await cancelBookingByStudent(prisma, centerA.id, toCancel.booking.id, s1.id)
    : null;
  check("Another student cannot cancel this booking (notFound)", someoneElse?.ok === false && someoneElse.error === "notFound");
  const tooLate = toCancel.ok
    ? await cancelBookingByStudent(prisma, centerA.id, toCancel.booking.id, canceller.id, new Date(Date.now() + 6 * DAY))
    : null;
  check("After the session starts, a booking can no longer be cancelled (tooLate)", tooLate?.ok === false && tooLate.error === "tooLate");
  const cancelled = toCancel.ok
    ? await cancelBookingByStudent(prisma, centerA.id, toCancel.booking.id, canceller.id)
    : null;
  check(
    "Before the start, the student cancels it (CANCELLED, reason STUDENT)",
    cancelled?.ok === true && cancelled.booking.status === "CANCELLED" && cancelled.booking.cancelReason === "STUDENT",
  );
  const rebook = await book(cancellable.id, canceller.id);
  check(
    "A cancelled booking can be booked again (the same row is reused)",
    rebook.ok && toCancel.ok && rebook.booking.id === toCancel.booking.id,
  );

  // ── Y16 (D-Y16) — a revision books with its own settings ─────────────────
  const revisionSession = (seatLimit: number | null, bookingMode: "OFF" | "INSTANT" | "APPROVAL", classGroupId: string | null = null) =>
    prisma.session.create({
      data: scopedData(centerA.id, {
        classGroupId,
        kind: "REVISION" as const,
        title: classGroupId ? null : "Y16 booking revision",
        teacherId: teacherA.id,
        date: utcDay(4),
        startTime: `${String(8 + (slot % 12)).padStart(2, "0")}:${String((slot++ * 5) % 60).padStart(2, "0")}`,
        endTime: "22:00",
        priceSnapshot: 10_000,
        centerShareType: "PERCENTAGE" as const,
        centerShareValue: 10,
        isManual: true,
        seatLimit,
        bookingMode,
      }),
    });
  const y16LastSeat = await revisionSession(1, "INSTANT");
  const [y16RaceA, y16RaceB] = await Promise.all([
    book(y16LastSeat.id, (await makeStudentUser("y16-race-a")).id),
    book(y16LastSeat.id, (await makeStudentUser("y16-race-b")).id),
  ]);
  check(
    "Y16: two requests for a revision's last seat — exactly one wins (the session row lock), the other is sessionFull",
    [y16RaceA, y16RaceB].filter((row) => row.ok).length === 1 &&
      [y16RaceA, y16RaceB].some((row) => !row.ok && row.error === "sessionFull") &&
      (await prisma.sessionBooking.count({ where: { sessionId: y16LastSeat.id, status: "CONFIRMED" } })) === 1,
  );
  // A class revision of a class that does not accept new students, with 60 seats over a 1-seat room.
  const y16Closed = await makeClass(centerA.id, teacherA.id, { capacity: 1, acceptsNewStudents: false });
  const y16Hall = await revisionSession(60, "INSTANT", y16Closed.id);
  const y16Enrolled = await makeStudentUser("y16-enrolled");
  await prisma.classGroup.update({ where: { id: y16Closed.id }, data: { acceptsNewStudents: true } });
  check(
    "fixture: y16 enrolled student",
    (await prisma.$transaction((tx) => reserveOrEnroll(tx, { centerId: centerA.id, classGroupId: y16Closed.id, studentUserId: y16Enrolled.id }))).ok,
  );
  await prisma.classGroup.update({ where: { id: y16Closed.id }, data: { acceptsNewStudents: false } });
  const y16HallResults = [
    await book(y16Hall.id, y16Enrolled.id),
    await book(y16Hall.id, (await makeStudentUser("y16-hall-1")).id),
    await book(y16Hall.id, (await makeStudentUser("y16-hall-2")).id),
  ];
  check(
    "Y16: a class revision takes bookings past the room (its own 60 seats), from an enrolled student and from people who are not enrolled, even when the class takes no new students",
    y16HallResults.every((row) => row.ok && row.kind === "confirmed"),
    JSON.stringify(y16HallResults.map((row) => (row.ok ? row.kind : row.error))),
  );
  const y16Approval = await revisionSession(null, "APPROVAL");
  const y16Pending = await book(y16Approval.id, (await makeStudentUser("y16-approval")).id);
  const y16Queue = await prisma.sessionBooking.findMany({
    where: { centerId: centerA.id, status: "PENDING", session: { kind: "REVISION", id: y16Approval.id } },
  });
  check(
    "Y16: a Needs-approval revision waits PENDING (its own mode, not a class's)",
    y16Pending.ok && y16Pending.kind === "pending" && y16Queue.length === 1,
  );
  const y16Confirm = y16Pending.ok
    ? await prisma.$transaction((tx) => confirmBooking(tx, centerA.id, y16Pending.booking.id, teacherA.id, { teacherId: teacherA.id }))
    : null;
  check("Y16: the revision's own teacher confirms it from their queue", y16Confirm !== null && y16Confirm.ok, JSON.stringify(y16Confirm));
  const y16Blocked = await makeStudentUser("y16-blocked");
  await prisma.studentBlock.create({
    data: scopedData(centerA.id, { scope: TEACHER_SCOPE, refId: teacherA.id, blockedUserId: y16Blocked.id }),
  });
  const y16BlockedResult = await book(y16LastSeat.id, y16Blocked.id);
  check(
    "Y16: a TEACHER block reaches a revision taught by that teacher (studentBlocked before seats)",
    !y16BlockedResult.ok && y16BlockedResult.error === "studentBlocked",
    JSON.stringify(y16BlockedResult),
  );

  // ── T7 — bookings on the schedule, staff cancel, confirm after OFF ────────
  console.log("\nT7 — bookings on the schedule, staff cancel, confirm after OFF");

  // (a) The schedule shows confirmed and pending bookings, nothing else.
  const t7Class = await bookingClass("APPROVAL", { capacity: 6 });
  const t7Session = await session(t7Class.id, 6);
  const t7Confirmed = await makeStudentUser("t7-confirmed");
  const t7Pending = await makeStudentUser("t7-pending");
  const t7Rejected = await makeStudentUser("t7-rejected");
  const t7Withdrew = await makeStudentUser("t7-withdrew");
  const t7Bookings = {
    confirmed: await book(t7Session.id, t7Confirmed.id),
    pending: await book(t7Session.id, t7Pending.id),
    rejected: await book(t7Session.id, t7Rejected.id),
    withdrew: await book(t7Session.id, t7Withdrew.id),
  };
  const t7Ids = Object.fromEntries(
    Object.entries(t7Bookings).map(([key, result]) => [key, result.ok ? result.booking.id : ""]),
  ) as Record<keyof typeof t7Bookings, string>;
  await prisma.$transaction((tx) => confirmBooking(tx, centerA.id, t7Ids.confirmed, teacherA.id));
  await prisma.$transaction((tx) => rejectBooking(tx, centerA.id, t7Ids.rejected, teacherA.id));
  await cancelBookingByStudent(prisma, centerA.id, t7Ids.withdrew, t7Withdrew.id);

  const scheduleOf = (userId: string, now?: Date) => studentBookedUpcoming(prisma, userId, now);
  const confirmedRows = await scheduleOf(t7Confirmed.id);
  check(
    "A CONFIRMED booking is on the student schedule as Booked, with its branch",
    confirmedRows.length === 1 &&
      confirmedRows[0].bookingStatus === "CONFIRMED" &&
      confirmedRows[0].session.id === t7Session.id &&
      confirmedRows[0].centerId === centerA.id,
  );
  const pendingRows = await scheduleOf(t7Pending.id);
  const pendingProfiles = await prisma.studentProfile.count({ where: { centerId: centerA.id, userId: t7Pending.id } });
  check(
    "A PENDING booking is on the schedule as Requested, even before any StudentProfile exists",
    pendingRows.length === 1 && pendingRows[0].bookingStatus === "PENDING" && pendingProfiles === 0,
  );
  check(
    "A rejected booking and a cancelled one are not on the schedule",
    (await scheduleOf(t7Rejected.id)).length === 0 && (await scheduleOf(t7Withdrew.id)).length === 0,
  );
  check(
    "A pending booking whose session has started is expired and drops off the schedule",
    (await scheduleOf(t7Pending.id, new Date(Date.now() + 10 * DAY))).length === 0,
  );
  check(
    "A schedule never carries another student booking",
    confirmedRows.every((row) => row.session.id === t7Session.id) &&
      (await scheduleOf((await makeStudentUser("t7-nobody")).id)).length === 0,
  );
  const t7Profile = await prisma.studentProfile.findFirstOrThrow({ where: { centerId: centerA.id, userId: t7Confirmed.id } });
  const childRows = await childBookedUpcoming(prisma, centerA.id, t7Profile.id, new Date(), null);
  const childFromB = await childBookedUpcoming(prisma, centerB.id, t7Profile.id, new Date(), null);
  check(
    "The parent portal reads the same bookings for that child at that branch, and nothing through another branch",
    childRows.length === 1 && childRows[0].bookingStatus === "CONFIRMED" && childFromB.length === 0,
  );

  // (b) Staff cancel frees the seat and is audited (ids only, same transaction).
  const t7Tiny = await bookingClass("INSTANT", { capacity: 1 });
  const t7TinySession = await session(t7Tiny.id, 7);
  const holder = await makeStudentUser("t7-holder");
  const waiter = await makeStudentUser("t7-waiter");
  const held = await book(t7TinySession.id, holder.id);
  const fullNow = await book(t7TinySession.id, waiter.id);
  check("Setup: the only seat is taken (sessionFull)", held.ok && !fullNow.ok && fullNow.error === "sessionFull");
  const heldId = held.ok ? held.booking.id : "";

  const rolledBack = await prisma
    .$transaction(async (tx) => {
      await cancelBookingByStaff(tx, centerA.id, heldId, teacherA.id);
      throw new Error("force rollback");
    })
    .catch(() => "rolled back");
  const afterRollback = await prisma.sessionBooking.findUniqueOrThrow({ where: { id: heldId } });
  const rollbackAudit = await prisma.auditLog.count({
    where: { centerId: centerA.id, action: "sessionBooking.cancel", entityId: heldId },
  });
  check(
    "The cancel and its audit row are one transaction: a rolled-back cancel leaves the booking CONFIRMED and writes no row",
    rolledBack === "rolled back" && afterRollback.status === "CONFIRMED" && rollbackAudit === 0,
  );

  const fromB = await prisma.$transaction((tx) => cancelBookingByStaff(tx, centerB.id, heldId, teacherA.id));
  check("Another branch cannot cancel this branch booking (notFound)", !fromB.ok && fromB.error === "notFound");

  const staffCancelled = await prisma.$transaction((tx) => cancelBookingByStaff(tx, centerA.id, heldId, teacherA.id));
  check(
    "Staff cancel: CANCELLED with reason STAFF",
    staffCancelled.ok && staffCancelled.booking.status === "CANCELLED" && staffCancelled.booking.cancelReason === "STAFF",
  );
  const freed = await book(t7TinySession.id, waiter.id);
  check("...and the seat is free at once: the waiting student now books it", freed.ok && freed.kind === "confirmed");
  const cancelAudit = await prisma.auditLog.findMany({
    where: { centerId: centerA.id, action: "sessionBooking.cancel", entityId: heldId },
  });
  const auditPayload = JSON.stringify(cancelAudit[0] ?? {});
  check(
    "...and exactly one sessionBooking.cancel audit row, attributed to the actor, with ids and statuses only",
    cancelAudit.length === 1 &&
      cancelAudit[0].actorUserId === teacherA.id &&
      auditPayload.includes('"cancelReason":"STAFF"') &&
      !/"(name|firstName|lastName|email|phone|reason|note)"/.test(auditPayload),
    auditPayload,
  );
  const heldRow = await prisma.sessionBooking.findFirstOrThrow({
    where: { id: heldId },
    include: {
      session: {
        select: {
          classGroupId: true,
          kind: true,
          status: true,
          closedAt: true,
          rescheduledToId: true,
          date: true,
          startTime: true,
          timezone: true,
        },
      },
    },
  });
  check(
    "The student sees it as Cancelled by the branch (its own display status, not the student own cancel)",
    bookingDisplayStatus(heldRow, new Date()) === "CANCELLED_BY_BRANCH" &&
      bookingDisplayStatus({ ...heldRow, cancelReason: "STUDENT" }, new Date()) === "CANCELLED",
  );
  const cancelAgain = await prisma.$transaction((tx) => cancelBookingByStaff(tx, centerA.id, heldId, teacherA.id));
  check("A cancelled booking cannot be cancelled again (notOpen)", !cancelAgain.ok && cancelAgain.error === "notOpen");
  const pendingCancel = await prisma.$transaction((tx) => cancelBookingByStaff(tx, centerA.id, t7Ids.pending, teacherA.id));
  check("A PENDING booking is rejected, not cancelled (notOpen)", !pendingCancel.ok && pendingCancel.error === "notOpen");
  const closedSession = await session(t7Class.id, 8);
  const closedBooking = await book(closedSession.id, (await makeStudentUser("t7-closed")).id);
  if (closedBooking.ok) {
    await prisma.$transaction((tx) => confirmBooking(tx, centerA.id, closedBooking.booking.id, teacherA.id));
  }
  await prisma.session.update({ where: { id: closedSession.id }, data: { closedAt: new Date() } });
  const onClosed = closedBooking.ok
    ? await prisma.$transaction((tx) => cancelBookingByStaff(tx, centerA.id, closedBooking.booking.id, teacherA.id))
    : null;
  check(
    "A booking on a closed session cannot be cancelled (sessionClosed)",
    onClosed?.ok === false && onClosed.error === "sessionClosed",
  );

  // A teacher cancels only bookings on their own classes.
  const otherTeacher = await makeTeacher(centerA.id, "t7-other-teacher");
  const pinnedClass = await bookingClass("INSTANT", { capacity: 4 });
  const pinnedSession = await session(pinnedClass.id, 9);
  const pinnedBooking = await book(pinnedSession.id, (await makeStudentUser("t7-pinned")).id);
  const pinnedId = pinnedBooking.ok ? pinnedBooking.booking.id : "";
  const byOther = await prisma.$transaction((tx) =>
    cancelBookingByStaff(tx, centerA.id, pinnedId, otherTeacher.id, { teacherId: otherTeacher.id, via: "teacher" }),
  );
  const stillConfirmed = await prisma.sessionBooking.findUniqueOrThrow({ where: { id: pinnedId } });
  check(
    "A teacher cannot cancel a booking on another teacher class (notFound, nothing written)",
    !byOther.ok &&
      byOther.error === "notFound" &&
      stillConfirmed.status === "CONFIRMED" &&
      (await prisma.auditLog.count({ where: { centerId: centerA.id, action: "sessionBooking.cancel", entityId: pinnedId } })) === 0,
  );
  const byOwner = await prisma.$transaction((tx) =>
    cancelBookingByStaff(tx, centerA.id, pinnedId, teacherA.id, { teacherId: teacherA.id, via: "teacher" }),
  );
  const ownerAudit = await prisma.auditLog.findFirst({
    where: { centerId: centerA.id, action: "sessionBooking.cancel", entityId: pinnedId },
  });
  check(
    "...while the class own teacher can, and the audit row records it was a teacher",
    byOwner.ok &&
      byOwner.booking.cancelReason === "STAFF" &&
      JSON.stringify(ownerAudit?.after ?? {}).includes('"via":"teacher"'),
  );

  // (c) Confirm is refused once the class booking mode is OFF; confirmed ones stand.
  const offLater = await bookingClass("APPROVAL", { capacity: 6 });
  const offLaterSession = await session(offLater.id, 10);
  const waitingUser = await makeStudentUser("t7-waiting");
  const standingUser = await makeStudentUser("t7-standing");
  const waitingBooking = await book(offLaterSession.id, waitingUser.id);
  const standingBooking = await book(offLaterSession.id, standingUser.id);
  if (standingBooking.ok) {
    await prisma.$transaction((tx) => confirmBooking(tx, centerA.id, standingBooking.booking.id, teacherA.id));
  }
  await prisma.classGroup.update({ where: { id: offLater.id }, data: { sessionBookingMode: "OFF" } });
  const waitingId = waitingBooking.ok ? waitingBooking.booking.id : "";
  const refusedWhenOff = await prisma.$transaction((tx) => confirmBooking(tx, centerA.id, waitingId, teacherA.id));
  const waitingAfter = await prisma.sessionBooking.findUniqueOrThrow({ where: { id: waitingId } });
  check(
    "Confirm after the class booking is switched OFF is refused (bookingOff); the booking stays PENDING, with no profile and no audit row",
    !refusedWhenOff.ok &&
      refusedWhenOff.error === "bookingOff" &&
      waitingAfter.status === "PENDING" &&
      (await prisma.studentProfile.count({ where: { centerId: centerA.id, userId: waitingUser.id } })) === 0 &&
      (await prisma.auditLog.count({ where: { centerId: centerA.id, action: "sessionBooking.confirm", entityId: waitingId } })) === 0,
  );
  const rejectedWhenOff = await prisma.$transaction((tx) => rejectBooking(tx, centerA.id, waitingId, teacherA.id));
  check("...a pending booking can still be rejected while the class is OFF", rejectedWhenOff.ok);
  // D-BUG2-9: My requests tells a person's decline from an option that was switched off.
  const myRequests = readSource("app/[locale]/(student)/student/reservations/page.tsx");
  check(
    "BUG2: My requests says Declined for a person's answer, and Requests closed when staff switched the option off — for a booking and for a class request",
    bookingDisplayStatus({ ...heldRow, status: "REJECTED", cancelReason: null, resolvedBy: teacherA.id }, new Date()) === "REJECTED" &&
      bookingDisplayStatus({ ...heldRow, status: "REJECTED", cancelReason: null, resolvedBy: null }, new Date()) === "CLOSED" &&
      closedByOption({ status: "REJECTED", resolvedBy: null }) &&
      !closedByOption({ status: "REJECTED", resolvedBy: teacherA.id }) &&
      !closedByOption({ status: "PENDING", resolvedBy: null }) &&
      /closedByOption\(reservation\) \? "CLOSED" : reservation\.status/.test(myRequests),
  );
  const standing = standingBooking.ok
    ? await prisma.sessionBooking.findUniqueOrThrow({ where: { id: standingBooking.booking.id } })
    : null;
  check(
    "...and a booking confirmed before the switch is unaffected (still CONFIRMED, still on the schedule)",
    standing?.status === "CONFIRMED" && (await scheduleOf(standingUser.id)).length === 1,
  );

  // ── Y8 — staff book one future session for a student (D-Y08) ─────────────
  console.log(`
Y8 — a staff-made booking: seats, no money, any booking mode, staff cancel`);
  const y8Profile = async (tag: string) => {
    const user = await makeStudentUser(tag);
    const profile = await prisma.studentProfile.create({
      data: scopedData(centerA.id, { userId: user.id, studentCode: `Y8-${tag}`, firstName: "S", lastName: tag }),
    });
    return { user, profile };
  };
  const staffBook = (sessionId: string, studentProfileId: string, centerId = centerA.id) =>
    prisma.$transaction((tx) => staffBookSession(tx, { centerId, sessionId, studentProfileId, staffUserId: teacherA.id }));

  // Allowed whatever the class's booking mode — staff decide (OFF included).
  const y8Off = await bookingClass("OFF", { capacity: 2 });
  const y8Session = await session(y8Off.id, 5);
  const y8A = await y8Profile("y8-a");
  const paymentsBefore = await prisma.payment.count({ where: { centerId: centerA.id } });
  const y8Booked = await staffBook(y8Session.id, y8A.profile.id);
  check(
    "Y8: staff book a session of a class with booking OFF — CONFIRMED at once, stamped createdByStaffId",
    y8Booked.ok &&
      y8Booked.booking.status === "CONFIRMED" &&
      y8Booked.booking.createdByStaffId === teacherA.id &&
      y8Booked.booking.studentId === y8A.user.id,
    JSON.stringify(y8Booked),
  );
  check(
    "Y8: a staff booking records no money (no payment row anywhere)",
    (await prisma.payment.count({ where: { centerId: centerA.id } })) === paymentsBefore,
  );
  const y8BookedId = y8Booked.ok ? y8Booked.booking.id : "";
  const y8Audit = await prisma.auditLog.findFirst({
    where: { centerId: centerA.id, action: "sessionBooking.staffCreate", entityId: y8BookedId },
  });
  check(
    "Y8: audited sessionBooking.staffCreate on the same transaction — status and session id only (D-20)",
    y8Audit !== null &&
      y8Audit.actorUserId === teacherA.id &&
      JSON.stringify(y8Audit.after) === JSON.stringify({ status: "CONFIRMED", sessionId: y8Session.id }) &&
      forbiddenAuditKey(y8Audit.after) === null,
  );
  check(
    "Y8: it reads like any CONFIRMED booking — on the student's schedule",
    (await scheduleOf(y8A.user.id)).some((row) => row.session.id === y8Session.id),
  );
  check("Y8: booking the same student twice is refused (alreadyBooked)", !(await staffBook(y8Session.id, y8A.profile.id)).ok);

  // F6's seat rule: the class's seat limit (room of 2) — enrolments + confirmed bookings.
  const y8B = await y8Profile("y8-b");
  const y8C = await y8Profile("y8-c");
  const y8SecondSeat = await staffBook(y8Session.id, y8B.profile.id);
  const y8NoSeat = await staffBook(y8Session.id, y8C.profile.id);
  check(
    "Y8: F6's seats apply — the second seat books, the third is refused (sessionFull)",
    y8SecondSeat.ok && !y8NoSeat.ok && y8NoSeat.error === "sessionFull",
    JSON.stringify(y8NoSeat),
  );
  const y8Capped = await bookingClass("INSTANT", { capacity: 2, maxBookingSeats: 1 });
  const y8CappedSession = await session(y8Capped.id, 5);
  await staffBook(y8CappedSession.id, (await y8Profile("y8-cap-1")).profile.id);
  const y8CapPassed = await staffBook(y8CappedSession.id, (await y8Profile("y8-cap-2")).profile.id);
  const y8Third = await staffBook(y8CappedSession.id, (await y8Profile("y8-cap-3")).profile.id);
  check(
    "Y8, BUG2: …and an old booking cap of 1 limits staff no more — only the 2 seats do (sessionFull)",
    y8CapPassed.ok && !y8Third.ok && y8Third.error === "sessionFull",
  );

  // Staff cancel (T7) frees the seat.
  const y8Cancelled = await prisma.$transaction((tx) => cancelBookingByStaff(tx, centerA.id, y8BookedId, teacherA.id));
  const y8AfterCancel = await staffBook(y8Session.id, y8C.profile.id);
  check(
    "Y8: staff can cancel a staff-made booking (T7: STAFF, audited) and the seat is free again",
    y8Cancelled.ok &&
      y8Cancelled.booking.cancelReason === "STAFF" &&
      (await prisma.auditLog.count({ where: { centerId: centerA.id, action: "sessionBooking.cancel", entityId: y8BookedId } })) === 1 &&
      y8AfterCancel.ok,
    JSON.stringify(y8AfterCancel),
  );

  // Refusals: enrolled, blocked, started, another branch.
  const y8Enrolled = await y8Profile("y8-enrolled");
  await prisma.enrollment.create({
    data: scopedData(centerA.id, { classGroupId: y8Off.id, studentProfileId: y8Enrolled.profile.id, status: "ACTIVE" }),
  });
  const y8EnrolledResult = await staffBook(y8Session.id, y8Enrolled.profile.id);
  check("Y8: an enrolled student is not booked (alreadyEnrolled)", !y8EnrolledResult.ok && y8EnrolledResult.error === "alreadyEnrolled");
  const y8Blocked = await y8Profile("y8-blocked");
  await prisma.studentBlock.create({
    data: scopedData(centerA.id, { scope: "CLASS", refId: y8Off.id, blockedUserId: y8Blocked.user.id }),
  });
  const y8BlockedResult = await staffBook(y8Session.id, y8Blocked.profile.id);
  check("Y8: a blocked student is refused (studentBlocked)", !y8BlockedResult.ok && y8BlockedResult.error === "studentBlocked");
  const y8Past = await session(y8Off.id, -2);
  const y8PastResult = await staffBook(y8Past.id, (await y8Profile("y8-past")).profile.id);
  check("Y8: a session that has started is not bookable (sessionUnavailable)", !y8PastResult.ok && y8PastResult.error === "sessionUnavailable");
  const y8Foreign = await staffBook(y8Session.id, (await y8Profile("y8-foreign")).profile.id, centerB.id);
  check("Y8: another branch cannot book this branch's session (notFound)", !y8Foreign.ok && y8Foreign.error === "notFound");

  // The column itself: additive, no backfill.
  const y8Migration = readFileSync("prisma/migrations/20261130140000_y8_staff_session_booking/migration.sql", "utf8");
  check(
    "Y8: the migration adds SessionBooking.createdByStaffId only — no table, column or row is dropped or rewritten",
    /ADD COLUMN\s+"createdByStaffId" TEXT/.test(y8Migration) && !/DROP|UPDATE\s+"SessionBooking"/i.test(y8Migration),
  );

  // ── G1 — "today" is the centre's day, not the UTC day ─────────────────────
  // At 00:30 Cairo the UTC clock still reads yesterday. A session later the
  // same Cairo day has not started: it takes a booking, is on the class page's
  // upcoming list, and is on the student's schedule.
  console.log(`
G1 — the centre's day at 00:30 Cairo`);
  const g1Day = "2027-01-14";
  const g1Now = zonedDateTimeToUtc(g1Day, 30, "Africa/Cairo");
  const g1Class = await bookingClass("INSTANT", { capacity: 6 });
  const g1Session = await prisma.session.create({
    data: scopedData(centerA.id, {
      classGroupId: g1Class.id,
      teacherId: teacherA.id,
      date: dayMarker(g1Day),
      startTime: "18:00",
      endTime: "19:30",
      timezone: "Africa/Cairo",
      priceSnapshot: 10_000,
    }),
  });
  const g1Student = await makeStudentUser("g1-midnight");
  const g1Upcoming = await upcomingBookableSessions(prisma, centerA.id, { ...g1Class, room: null, extraRooms: [] }, g1Now);
  const g1Booked = await prisma.$transaction((tx) =>
    requestBooking(tx, { centerId: centerA.id, sessionId: g1Session.id, studentUserId: g1Student.id, now: g1Now }),
  );
  const g1Schedule = await scheduleOf(g1Student.id, g1Now);
  check(
    "At 00:30 Cairo, today's later session is bookable and shows as upcoming (class page and student schedule)",
    g1Now.toISOString() === "2027-01-13T22:30:00.000Z" &&
      g1Upcoming.some((row) => row.id === g1Session.id) &&
      g1Booked.ok && g1Booked.kind === "confirmed" &&
      g1Schedule.some((row) => row.session.id === g1Session.id),
    JSON.stringify({ upcoming: g1Upcoming.length, booked: g1Booked.ok || g1Booked.error, schedule: g1Schedule.length }),
  );

  await studentStudyCases(prisma, check);
  await listingCases(prisma, check);
  await ownStudentListingCases(prisma, check);
  await teacherProfileCases(prisma, check);
  await studentSessionCases(prisma, check);
  await earlierSessionCases(prisma, check);
  await listedPageCases(prisma, check);
  await studentRoomCases(prisma, check);
  sessionNoteReaderCases(check);
  await examStudentPageCases(prisma, check);
  examScreenCases(check);
  await deleteAuditRows(prisma, { centerId: { in: [centerA.id, centerB.id] } });
}

main()
  .catch((error) => {
    console.error(error);
    failures += 1;
  })
  .finally(async () => {
    await cleanup();
    await prisma.$disconnect();
    if (failures > 0) {
      console.error(`\n${failures} student-portal check(s) failed.`);
      process.exit(1);
    }
    console.log("\nAll student-portal checks passed.");
  });
