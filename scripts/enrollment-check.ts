/**
 * Enrollment check — the M15 acceptance gate (docs/03-build-order.md M15
 * "Done when"): both `StudentBlock` scopes refused at request *and* approval
 * time; a rejected re-request refused (and explained) inside 7 days;
 * enrolment hard-capped by room capacity while attendance past that cap
 * still succeeds; a reschedule target free at the start but busy before the
 * window ends is refused; a cancelled (and an already-rescheduled) session
 * refuses attendance and payment by direct call, not just in the UI; and a
 * zero-membership teacher's onboarding request goes through the same
 * `ChangeRequest`/approvals machinery as any other. Y8 adds the staff
 * enrolment (`lib/db/staff-add.ts`): seat, blocks, reactivation, the desk's
 * enrol and check in as one transaction, and the grade change refusal.
 *
 * Run with:  npm run check:enrollment
 *
 * Exercises the real production functions — `lib/db/reservations.ts`
 * (`reserveOrEnroll`/`confirmReservation`/`rejectReservation`),
 * `lib/capacity.ts`, `lib/db/sessions.ts` (`rescheduleSession`),
 * `lib/db/attendance.ts` (`createAttendance`/`updateAttendanceStatus`,
 * M15's `SessionClosedError`), `lib/db/payments.ts` (`recordPayment`) and
 * `lib/db/approvals.ts` (`resolveChangeRequest`), `lib/db/request-offers.ts`
 * (`answerClassRequest`, `acceptOffer` — AA14) — against a throwaway
 * center. Needs a reachable database and cleans up after itself.
 */
import { joiningEnrolmentCases } from "./lib/bug2-cases.ts";
import { staffStudyCases } from "./lib/bug3-cases.ts";
import { sameJson } from "./lib/same-json.ts";
import { readSource } from "./lib/source.ts";
import { readFileSync } from "node:fs";
import { gatePrisma } from "./lib/gate-db.ts";
import { type BlockScope } from "@prisma/client";
import { scopedData } from "../lib/db/tenant-scope.ts";
import {
  claimClassSeat,
  confirmReservation,
  rejectReservation,
  reserveOrEnroll,
} from "../lib/db/reservations.ts";
import { enrollmentCap, isAtCapacity, isInCooldown, cooldownUntil } from "../lib/capacity.ts";
import { classSeatLimit, classSeatSettingsError, isOverRoomCapacity } from "../lib/rooms.ts";
import {
  createAttendance,
  updateAttendanceStatus,
  SessionClosedError,
} from "../lib/db/attendance.ts";
import { recordPayment } from "../lib/db/payments.ts";
import {
  ensureDefaultPaymentMethods,
  listActivePaymentMethods,
} from "../lib/db/payment-methods.ts";
import { cancelSession, rescheduleSession } from "../lib/db/sessions.ts";
import { cancelBookingByStaff, requestBooking } from "../lib/db/session-bookings.ts";
import { resolveChangeRequest } from "../lib/db/approvals.ts";
import { acceptOffer, answerClassRequest } from "../lib/db/request-offers.ts";
import { readClassRequest } from "../lib/teacher-requests.ts";
import {
  changeStudentGradeHere,
  describeGradeWarning,
  enrolAndCheckIn,
  enrolStudent,
  moveThenAdd,
  planGradeMove,
  studentStudyCheck,
} from "../lib/db/staff-add.ts";
import { gradeMismatches, isHigherGrade } from "../lib/grade-warning.ts";
import { DEFAULT_TIMEZONE, addDays, todayInTimezone } from "../lib/scheduling.ts";
import { teacherSeatCases } from "./lib/bug5-cases.ts";
import { addClashCases } from "./lib/fix1-cases.ts";

const prisma = await gatePrisma();

// R2 fixture clock: the cancel/reschedule fixtures below are hard-dated
// December 2026 sessions. Pinning "now" before them keeps them open (not
// closed by the end-of-day rule) on any date the gate runs.
const LIFECYCLE_NOW = new Date("2026-11-30T08:00:00.000Z");

/** R1 fixture shape: a centre's first active payment method, created on demand. */
const fixtureMethodIds = new Map<string, string>();
async function fixtureMethodId(centerId: string): Promise<string> {
  const cached = fixtureMethodIds.get(centerId);
  if (cached) return cached;
  await ensureDefaultPaymentMethods(prisma, centerId);
  const [method] = await listActivePaymentMethods(prisma, centerId);
  fixtureMethodIds.set(centerId, method.id);
  return method.id;
}

const SLUG = "enrollment-check";
/** Y8 — throwaway catalog grades, cleaned up by name. */
const GRADE_PREFIX = "Enrollment-Check Y8";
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
  await prisma.center.deleteMany({ where: { slug: SLUG } });
  await prisma.user.deleteMany({ where: { email: { startsWith: "enrollment-check-" } } });
  await prisma.catalogGrade.deleteMany({ where: { nameEn: { startsWith: GRADE_PREFIX } } });
}

async function makeTeacher(centerId: string, tag: string) {
  const user = await prisma.user.create({
    data: { firstName: "T", lastName: tag, email: `enrollment-check-${tag}@kayedu.test`, locale: "en" },
  });
  await prisma.membership.create({
    data: scopedData(centerId, { userId: user.id, role: "TEACHER", firstName: "T", lastName: tag, joinedAt: new Date() }),
  });
  return user;
}

async function makeStudentUser(tag: string) {
  return prisma.user.create({
    data: { firstName: "S", lastName: tag, email: `enrollment-check-${tag}@kayedu.test`, locale: "en" },
  });
}

async function makeStudentProfile(centerId: string, tag: string) {
  const user = await makeStudentUser(tag);
  const profile = await prisma.studentProfile.create({
    data: scopedData(centerId, { userId: user.id, studentCode: `EC-${tag}`, firstName: "S", lastName: tag }),
  });
  return { user, profile };
}

async function makeClass(
  centerId: string,
  teacherId: string,
  opts: {
    roomId?: string | null;
    requiresConfirmation?: boolean;
  } = {},
) {
  return prisma.classGroup.create({
    data: scopedData(centerId, {
      startDate: new Date("2026-01-01"), endDate: new Date("2027-12-31"), // R4 fixture shape: a class period is required
      teacherId,
      roomId: opts.roomId ?? null,
      price: 10_000,
      requiresConfirmation: opts.requiresConfirmation ?? false,
    }),
  });
}

async function makeSession(
  centerId: string,
  classGroupId: string,
  teacherId: string,
  roomId: string | null,
  date: Date,
  startTime: string,
  endTime: string,
) {
  return prisma.session.create({
    data: scopedData(centerId, {
      classGroupId,
      teacherId,
      roomId,
      date,
      startTime,
      endTime,
      priceSnapshot: 10_000,
    }),
  });
}

async function main() {
  await cleanup();
  await joiningEnrolmentCases(prisma, check);
  await staffStudyCases(prisma, check);
  await teacherSeatCases(prisma, check);
  await addClashCases(prisma, check);

  console.log("Pure capacity/cooldown primitives (lib/capacity.ts)");

  // R3 reverses M15's min(class, room): the cap is the room set's capacity only.
  check("enrollmentCap: room set of 20 → cap is 20", enrollmentCap(20) === 20);
  check("enrollmentCap: room set 0 (no room / no capacity set) → unlimited (0)", enrollmentCap(0) === 0);
  check("enrollmentCap: no room set at all → unlimited (0)", enrollmentCap(null) === 0);
  check("isAtCapacity: cap 0 (unlimited) is never at capacity", !isAtCapacity(1_000_000, 0));
  check("isAtCapacity: active === cap is at capacity", isAtCapacity(5, 5));

  const rejectedNow = new Date();
  check(
    "isInCooldown: true the instant a rejection lands",
    isInCooldown(rejectedNow, rejectedNow),
  );
  const eightDaysLater = new Date(rejectedNow);
  eightDaysLater.setUTCDate(eightDaysLater.getUTCDate() + 8);
  check(
    "isInCooldown: false once 7 days have passed",
    !isInCooldown(rejectedNow, eightDaysLater),
  );
  check(
    "cooldownUntil: exactly 7 days after the rejection",
    cooldownUntil(rejectedNow).getTime() - rejectedNow.getTime() === 7 * 24 * 60 * 60 * 1000,
  );

  console.log("\nDatabase-backed checks");

  const center = await prisma.center.create({
    data: { slug: SLUG, name: "Enrollment Check", organization: { create: { name: "Enrollment Check" } } },
  });
  const centerId = center.id;
  const teacher = await makeTeacher(centerId, "teacher");
  const managerId = (await makeTeacher(centerId, "manager")).id; // stands in for an acting staff id — no role check here

  // ── 1. Both StudentBlock scopes, refused at REQUEST time ──────────────────
  const classForTeacherBlockReq = await makeClass(centerId, teacher.id);
  const classForClassBlockReq = await makeClass(centerId, teacher.id);
  const blockedAtRequest = await makeStudentUser("blockedAtRequestTeacher");
  await prisma.studentBlock.create({
    data: scopedData(centerId, { scope: TEACHER_SCOPE, refId: teacher.id, blockedUserId: blockedAtRequest.id }),
  });
  const teacherBlockAtRequest = await prisma.$transaction((tx) =>
    reserveOrEnroll(tx, { centerId, classGroupId: classForTeacherBlockReq.id, studentUserId: blockedAtRequest.id }),
  );
  check(
    "TEACHER-scope block refuses the request itself, not just approval",
    !teacherBlockAtRequest.ok && teacherBlockAtRequest.error === "studentBlocked",
    JSON.stringify(teacherBlockAtRequest),
  );

  const blockedAtRequestClass = await makeStudentUser("blockedAtRequestClass");
  await prisma.studentBlock.create({
    data: scopedData(centerId, { scope: CLASS_SCOPE, refId: classForClassBlockReq.id, blockedUserId: blockedAtRequestClass.id }),
  });
  const classBlockAtRequest = await prisma.$transaction((tx) =>
    reserveOrEnroll(tx, { centerId, classGroupId: classForClassBlockReq.id, studentUserId: blockedAtRequestClass.id }),
  );
  check(
    "CLASS-scope block refuses the request itself, not just approval",
    !classBlockAtRequest.ok && classBlockAtRequest.error === "studentBlocked",
    JSON.stringify(classBlockAtRequest),
  );

  // ── 2. Both StudentBlock scopes, refused at APPROVAL time (block placed
  // *after* an unblocked request was already accepted into the queue) ──────
  const classForTeacherBlockApprove = await makeClass(centerId, teacher.id, { requiresConfirmation: true });
  const studentBlockedLaterTeacher = await makeStudentUser("blockedLaterTeacher");
  const requestBeforeTeacherBlock = await prisma.$transaction((tx) =>
    reserveOrEnroll(tx, { centerId, classGroupId: classForTeacherBlockApprove.id, studentUserId: studentBlockedLaterTeacher.id }),
  );
  check(
    "An unblocked student's request is accepted into the queue",
    requestBeforeTeacherBlock.ok && requestBeforeTeacherBlock.kind === "pending",
    JSON.stringify(requestBeforeTeacherBlock),
  );
  await prisma.studentBlock.create({
    data: scopedData(centerId, { scope: TEACHER_SCOPE, refId: teacher.id, blockedUserId: studentBlockedLaterTeacher.id }),
  });
  const teacherBlockAtApproval =
    requestBeforeTeacherBlock.ok && requestBeforeTeacherBlock.kind === "pending"
      ? await prisma.$transaction((tx) => confirmReservation(tx, centerId, requestBeforeTeacherBlock.reservationId, managerId))
      : null;
  check(
    "A TEACHER-scope block placed between request and approval refuses the approval",
    teacherBlockAtApproval !== null && !teacherBlockAtApproval.ok && teacherBlockAtApproval.error === "studentBlocked",
    JSON.stringify(teacherBlockAtApproval),
  );

  const classForClassBlockApprove = await makeClass(centerId, teacher.id, { requiresConfirmation: true });
  const studentBlockedLaterClass = await makeStudentUser("blockedLaterClass");
  const requestBeforeClassBlock = await prisma.$transaction((tx) =>
    reserveOrEnroll(tx, { centerId, classGroupId: classForClassBlockApprove.id, studentUserId: studentBlockedLaterClass.id }),
  );
  await prisma.studentBlock.create({
    data: scopedData(centerId, { scope: CLASS_SCOPE, refId: classForClassBlockApprove.id, blockedUserId: studentBlockedLaterClass.id }),
  });
  const classBlockAtApproval =
    requestBeforeClassBlock.ok && requestBeforeClassBlock.kind === "pending"
      ? await prisma.$transaction((tx) => confirmReservation(tx, centerId, requestBeforeClassBlock.reservationId, managerId))
      : null;
  check(
    "A CLASS-scope block placed between request and approval refuses the approval",
    classBlockAtApproval !== null && !classBlockAtApproval.ok && classBlockAtApproval.error === "studentBlocked",
    JSON.stringify(classBlockAtApproval),
  );

  // ── 3. The 7-day cooling-off, explained rather than silent ───────────────
  const classCooldown = await makeClass(centerId, teacher.id, { requiresConfirmation: true });
  const studentCooldown = await makeStudentUser("cooldown");
  const cooldownRequest = await prisma.$transaction((tx) =>
    reserveOrEnroll(tx, { centerId, classGroupId: classCooldown.id, studentUserId: studentCooldown.id }),
  );
  const cooldownReservationId =
    cooldownRequest.ok && cooldownRequest.kind === "pending" ? cooldownRequest.reservationId : "";
  const cooldownRejected = await rejectReservation(prisma, centerId, cooldownReservationId, managerId);
  check(
    "rejectReservation stamps rejectedAt",
    cooldownRejected.ok && cooldownRejected.reservation.rejectedAt !== null,
    JSON.stringify(cooldownRejected),
  );

  const immediateRetry = await prisma.$transaction((tx) =>
    reserveOrEnroll(tx, { centerId, classGroupId: classCooldown.id, studentUserId: studentCooldown.id }),
  );
  check(
    "Re-requesting the same class right after a rejection is refused as coolingOff, with the retry date attached",
    !immediateRetry.ok && immediateRetry.error === "coolingOff" && "cooldownUntil" in immediateRetry,
    JSON.stringify(immediateRetry),
  );

  // Simulate the cooldown having already elapsed.
  const eightDaysAgo = new Date();
  eightDaysAgo.setUTCDate(eightDaysAgo.getUTCDate() - 8);
  await prisma.reservation.update({
    where: { id: cooldownReservationId },
    data: { rejectedAt: eightDaysAgo },
  });
  const retryAfterCooldown = await prisma.$transaction((tx) =>
    reserveOrEnroll(tx, { centerId, classGroupId: classCooldown.id, studentUserId: studentCooldown.id }),
  );
  check(
    "Once 7 days have passed, the same student can re-request the same class, reusing the same row",
    retryAfterCooldown.ok &&
      retryAfterCooldown.kind === "pending" &&
      retryAfterCooldown.reservationId === cooldownReservationId,
    JSON.stringify(retryAfterCooldown),
  );
  check(
    "Exactly one Reservation row exists across the whole reject → cooldown → re-request lifecycle",
    (await prisma.reservation.count({ where: { classGroupId: classCooldown.id, studentId: studentCooldown.id } })) === 1,
  );

  // ── 4. Capacity: hard-capped by the ROOM, not the class's own target ─────
  const roomSmall = await prisma.room.create({ data: scopedData(centerId, { name: "Small Room", capacity: 2 }) });
  const classCapacityInstant = await makeClass(centerId, teacher.id, { roomId: roomSmall.id });
  const cap1User = await makeStudentUser("cap1");
  const cap2User = await makeStudentUser("cap2");
  const cap3User = await makeStudentUser("cap3");
  const enroll1 = await prisma.$transaction((tx) =>
    reserveOrEnroll(tx, { centerId, classGroupId: classCapacityInstant.id, studentUserId: cap1User.id }),
  );
  const enroll2 = await prisma.$transaction((tx) =>
    reserveOrEnroll(tx, { centerId, classGroupId: classCapacityInstant.id, studentUserId: cap2User.id }),
  );
  check(
    "The first two instant-enrolls into a room-capacity-2 class both succeed",
    enroll1.ok && enroll1.kind === "enrolled" && enroll2.ok && enroll2.kind === "enrolled",
    JSON.stringify([enroll1, enroll2]),
  );
  const enroll3 = await prisma.$transaction((tx) =>
    reserveOrEnroll(tx, { centerId, classGroupId: classCapacityInstant.id, studentUserId: cap3User.id }),
  );
  check(
    "A third instant-enroll is refused as classFull — the ROOM's capacity is the hard cap",
    !enroll3.ok && enroll3.error === "classFull",
    JSON.stringify(enroll3),
  );

  const classCapacityConfirm = await makeClass(centerId, teacher.id, { roomId: roomSmall.id, requiresConfirmation: true });
  const confirmStudents = await Promise.all(
    ["conf1", "conf2", "conf3"].map((tag) => makeStudentUser(tag)),
  );
  const confirmRequests = await Promise.all(
    confirmStudents.map((user) =>
      prisma.$transaction((tx) => reserveOrEnroll(tx, { centerId, classGroupId: classCapacityConfirm.id, studentUserId: user.id })),
    ),
  );
  check(
    "A student may still request a class that will turn out to be full — all three requests are accepted",
    confirmRequests.every((r) => r.ok && r.kind === "pending"),
    JSON.stringify(confirmRequests),
  );
  const confirm1 = await prisma.$transaction((tx) =>
    confirmReservation(
      tx,
      centerId,
      confirmRequests[0].ok && confirmRequests[0].kind === "pending" ? confirmRequests[0].reservationId : "",
      managerId,
    ),
  );
  const confirm2 = await prisma.$transaction((tx) =>
    confirmReservation(
      tx,
      centerId,
      confirmRequests[1].ok && confirmRequests[1].kind === "pending" ? confirmRequests[1].reservationId : "",
      managerId,
    ),
  );
  check(
    "Confirming the first two requests fills the room-capacity-2 class",
    confirm1.ok && confirm2.ok,
    JSON.stringify([confirm1, confirm2]),
  );
  const confirm3 = await prisma.$transaction((tx) =>
    confirmReservation(
      tx,
      centerId,
      confirmRequests[2].ok && confirmRequests[2].kind === "pending" ? confirmRequests[2].reservationId : "",
      managerId,
    ),
  );
  check(
    "Staff cannot approve past the cap — the third confirm is refused as classFull, request or no request",
    !confirm3.ok && confirm3.error === "classFull",
    JSON.stringify(confirm3),
  );

  // Attendance on that same over-subscribed room is never capacity-gated —
  // provable in the same run as the enrolment refusals above.
  const capacitySession = await makeSession(
    centerId,
    classCapacityInstant.id,
    teacher.id,
    roomSmall.id,
    new Date("2026-12-01T00:00:00.000Z"),
    "09:00",
    "10:00",
  );
  const attendanceProfiles = await Promise.all(
    ["walkin1", "walkin2", "walkin3", "walkin4"].map((tag) => makeStudentProfile(centerId, tag)),
  );
  const attendanceWrites = await Promise.all(
    attendanceProfiles.map(({ profile }) =>
      createAttendance(prisma, {
        centerId,
        sessionId: capacitySession.id,
        studentProfileId: profile.id,
        enrollmentId: null,
        isDropIn: true,
        recordedBy: managerId,
      }, { historicalBackfill: true, status: "PRESENT" }),
    ),
  );
  check(
    "4 walk-ins mark PRESENT on a session in a 2-seat room — attendance is never capacity-gated (spec §5.1 'Capacity')",
    attendanceWrites.every((row) => row.attendanceStatus === "PRESENT"),
    JSON.stringify(attendanceWrites.map((r) => r.id)),
  );

  // ── 5. Reschedule: free at the start, busy before the window ends ────────
  const roomShared = await prisma.room.create({ data: scopedData(centerId, { name: "Shared Room" }) });
  const teacherOther = await makeTeacher(centerId, "teacherOther");
  const classFixed = await makeClass(centerId, teacher.id, { roomId: roomShared.id });
  const classToReschedule = await makeClass(centerId, teacherOther.id, { roomId: roomShared.id });
  const rescheduleDate = new Date("2026-12-10T00:00:00.000Z");
  await makeSession(centerId, classFixed.id, teacher.id, roomShared.id, rescheduleDate, "16:30", "17:30");
  const sessionToMoveDeny = await makeSession(
    centerId,
    classToReschedule.id,
    teacherOther.id,
    roomShared.id,
    new Date("2026-12-11T00:00:00.000Z"),
    "09:00",
    "10:00",
  );

  const denyResult = await rescheduleSession(
    prisma,
    centerId,
    sessionToMoveDeny.id,
    { date: rescheduleDate, startTime: "16:00", endTime: "17:00" },
    "DENY",
    "en",
    { now: LIFECYCLE_NOW, confirmConflicts: false },
  );
  check(
    "A target free at 16:00 but with the room busy from 16:30 (inside the 16:00–17:00 window) is refused until confirmed (Z3: a DENY policy reads as WARN)",
    !denyResult.ok && denyResult.error === "conflictsNeedConfirmation",
    JSON.stringify(denyResult),
  );

  const sessionToMoveWarn = await makeSession(
    centerId,
    classToReschedule.id,
    teacherOther.id,
    roomShared.id,
    new Date("2026-12-12T00:00:00.000Z"),
    "09:00",
    "10:00",
  );
  const warnResult = await rescheduleSession(
    prisma,
    centerId,
    sessionToMoveWarn.id,
    { date: rescheduleDate, startTime: "16:00", endTime: "17:00" },
    "WARN",
    "en",
    { now: LIFECYCLE_NOW, confirmConflicts: true },
  );
  check(
    "The identical target succeeds under WARN, flagged with the same whole-window conflict",
    warnResult.ok && warnResult.conflicts.length > 0,
    JSON.stringify(warnResult),
  );

  // ── 6. Cancelled session: refused by direct call, roster preserved ───────
  const classCancel = await makeClass(centerId, teacher.id);
  const sessionCancel = await makeSession(
    centerId,
    classCancel.id,
    teacher.id,
    null,
    new Date("2026-12-15T00:00:00.000Z"),
    "10:00",
    "11:00",
  );
  const { profile: cancelProfile1 } = await makeStudentProfile(centerId, "cancel1");
  const { profile: cancelProfile2 } = await makeStudentProfile(centerId, "cancel2");
  const attendeeBeforeCancel = await createAttendance(prisma, {
    centerId,
    sessionId: sessionCancel.id,
    studentProfileId: cancelProfile1.id,
    enrollmentId: null,
    isDropIn: true,
    recordedBy: managerId,
  }, { historicalBackfill: true, status: "PRESENT" });
  const cancelled = await cancelSession(prisma, centerId, sessionCancel.id, { now: LIFECYCLE_NOW });
  check("cancelSession succeeds", cancelled.ok, JSON.stringify(cancelled));

  let newAttendanceRefused = false;
  let newAttendanceReason: string | null = null;
  try {
    await createAttendance(prisma, {
      centerId,
      sessionId: sessionCancel.id,
      studentProfileId: cancelProfile2.id,
      enrollmentId: null,
      isDropIn: true,
      recordedBy: managerId,
    }, { historicalBackfill: true, status: "PRESENT" });
  } catch (error) {
    if (error instanceof SessionClosedError) {
      newAttendanceRefused = true;
      newAttendanceReason = error.reason;
    }
  }
  check(
    "New attendance on a CANCELLED session is refused by direct call to createAttendance, not just hidden in the UI",
    newAttendanceRefused && newAttendanceReason === "sessionCancelled",
  );

  let correctionRefused = false;
  try {
    await updateAttendanceStatus(prisma, attendeeBeforeCancel, "ABSENT", managerId, { historicalBackfill: true });
  } catch (error) {
    correctionRefused = error instanceof SessionClosedError && error.reason === "sessionCancelled";
  }
  check(
    "Correcting an already-recorded attendee's status on a CANCELLED session is refused too",
    correctionRefused,
  );

  const methodId = await fixtureMethodId(centerId);
  const paymentOnCancelled = await prisma.$transaction((tx) =>
    recordPayment(tx, centerId, attendeeBeforeCancel.id, methodId, managerId, { historicalBackfill: true }),
  );
  check(
    "Recording a payment on a CANCELLED session's attendee is refused by direct call to recordPayment",
    !paymentOnCancelled.ok && paymentOnCancelled.error === "sessionCancelled",
    JSON.stringify(paymentOnCancelled),
  );
  const untouchedAttendee = await prisma.sessionAttendee.findUnique({ where: { id: attendeeBeforeCancel.id } });
  check(
    "The attendee recorded before cancellation is preserved exactly as it was — a cancel never deletes roster history",
    untouchedAttendee?.attendanceStatus === "PRESENT",
  );

  // ── 7. Already-rescheduled session: the same refusal applies to the
  // original slot, while the replacement session is open as normal ────────
  const classResched = await makeClass(centerId, teacher.id);
  const sessionOriginal = await makeSession(
    centerId,
    classResched.id,
    teacher.id,
    null,
    new Date("2026-12-20T00:00:00.000Z"),
    "10:00",
    "11:00",
  );
  const { profile: reschedProfile1 } = await makeStudentProfile(centerId, "resched1");
  const { profile: reschedProfile2 } = await makeStudentProfile(centerId, "resched2");
  const attendeeBeforeReschedule = await createAttendance(prisma, {
    centerId,
    sessionId: sessionOriginal.id,
    studentProfileId: reschedProfile1.id,
    enrollmentId: null,
    isDropIn: true,
    recordedBy: managerId,
  }, { historicalBackfill: true, status: "PRESENT" });
  const reschedule = await rescheduleSession(
    prisma,
    centerId,
    sessionOriginal.id,
    { date: new Date("2026-12-21T00:00:00.000Z"), startTime: "10:00", endTime: "11:00" },
    "WARN",
    "en",
    { now: LIFECYCLE_NOW, confirmConflicts: true },
  );
  check("rescheduleSession succeeds", reschedule.ok, JSON.stringify(reschedule));

  let reschedAttendanceRefused = false;
  try {
    await createAttendance(prisma, {
      centerId,
      sessionId: sessionOriginal.id,
      studentProfileId: reschedProfile2.id,
      enrollmentId: null,
      isDropIn: true,
      recordedBy: managerId,
    }, { historicalBackfill: true, status: "PRESENT" });
  } catch (error) {
    reschedAttendanceRefused = error instanceof SessionClosedError && error.reason === "sessionRescheduled";
  }
  check(
    "New attendance on the original, now-superseded session is refused as sessionRescheduled",
    reschedAttendanceRefused,
  );

  const methodId2 = await fixtureMethodId(centerId);
  const paymentOnRescheduled = await prisma.$transaction((tx) =>
    recordPayment(tx, centerId, attendeeBeforeReschedule.id, methodId2, managerId, { historicalBackfill: true }),
  );
  check(
    "A payment on the original session's pre-existing attendee is refused as sessionRescheduled",
    !paymentOnRescheduled.ok && paymentOnRescheduled.error === "sessionRescheduled",
    JSON.stringify(paymentOnRescheduled),
  );

  const newSessionId = reschedule.ok ? reschedule.session.id : "";
  const attendanceOnReplacement = await createAttendance(prisma, {
    centerId,
    sessionId: newSessionId,
    studentProfileId: reschedProfile2.id,
    enrollmentId: null,
    isDropIn: true,
    recordedBy: managerId,
  }, { historicalBackfill: true, status: "PRESENT" });
  check(
    "The replacement session (the reschedule target) accepts attendance normally",
    attendanceOnReplacement.attendanceStatus === "PRESENT",
  );

  // ── 8. Teacher centre-directory onboarding: same machinery, no shortcuts ──
  const wanderingTeacher = await makeStudentUser("wandering");
  check(
    "The onboarding requester holds no Membership anywhere — this is genuinely a zero-centre teacher",
    (await prisma.membership.count({ where: { userId: wanderingTeacher.id } })) === 0,
  );
  const onboardingRequest = await prisma.changeRequest.create({
    data: scopedData(centerId, {
      type: "NEW_CLASS",
      requestedBy: wanderingTeacher.id,
      payload: { dayOfWeek: 2, startTime: "10:00", endTime: "11:00", capacity: 5, lateThresholdMinutes: 5 },
    }),
  });
  check(
    "A zero-centre teacher's onboarding request is a plain PENDING NEW_CLASS ChangeRequest — no parallel table",
    onboardingRequest.status === "PENDING" && onboardingRequest.requestedBy === wanderingTeacher.id,
  );
  // Y9 (D-Y09), OLD -> NEW: approving a NEW_CLASS request creates its class
  // and, for a requester who is not a member, their membership — one
  // transaction. A plain status flip refuses (needsClass).
  const plainFlip = await resolveChangeRequest(prisma, centerId, onboardingRequest.id, "APPROVED", managerId);
  check(
    "A plain status flip no longer approves an onboarding request (needsClass) — it stays PENDING",
    !plainFlip.ok && plainFlip.error === "needsClass",
    JSON.stringify(plainFlip),
  );
  const onboardingRoom = await prisma.room.create({ data: scopedData(centerId, { name: "Onboarding room", capacity: 12 }) });
  const onboardingStart = addDays(todayInTimezone(DEFAULT_TIMEZONE), 3);
  // AA14 (U4), OLD -> NEW: approving creates it at once only when nothing
  // changed. This pre-Y9 request names no price, so the branch's is a change:
  // the teacher accepts it first.
  const onboardingOffer = await answerClassRequest(
    prisma,
    centerId,
    onboardingRequest.id,
    {
      subjectId: null,
      gradeId: null,
      educationSystemId: null,
      roomId: onboardingRoom.id,
      extraRoomIds: [],
      price: 10_000,
      centerShareType: "PERCENTAGE",
      centerShareValue: 10,
      lateThresholdMinutes: 5,
      acceptsNewStudents: true,
      requiresConfirmation: false,
      startDate: onboardingStart,
      endDate: addDays(onboardingStart, 21),
      // The old payload reads as its one weekly row (Y9 readers).
      slots: readClassRequest(onboardingRequest.payload).slots,
    },
    { actorUserId: managerId, confirmConflicts: true, can: () => true },
  );
  check(
    "The branch's price goes back to the requester to confirm: no class and no membership yet",
    onboardingOffer.ok && "offered" in onboardingOffer &&
      (await prisma.changeRequest.findUniqueOrThrow({ where: { id: onboardingRequest.id } })).status === "AWAITING_TEACHER" &&
      (await prisma.membership.count({ where: { centerId, userId: wanderingTeacher.id } })) === 0,
    JSON.stringify(onboardingOffer),
  );
  const onboardingApproved = await acceptOffer(prisma, { centerId, requestId: onboardingRequest.id, teacherUserId: wanderingTeacher.id, locale: "en" });
  check(
    "The teacher accepts it — the same path any other NEW_CLASS request uses",
    onboardingApproved.ok &&
      (await prisma.changeRequest.findUniqueOrThrow({ where: { id: onboardingRequest.id } })).status === "APPROVED",
    JSON.stringify(onboardingApproved),
  );
  check(
    "Accepting it creates the requester's own Membership here (trusted) and the class, with no second User",
    onboardingApproved.ok && onboardingApproved.membershipAdded &&
      (await prisma.membership.count({ where: { centerId, userId: wanderingTeacher.id, role: "TEACHER", active: true, isTrustedTeacher: true } })) === 1 &&
      (await prisma.classGroup.count({ where: { centerId, teacherId: wanderingTeacher.id } })) === 1,
  );

  await checkBookingSeats(centerId, teacher.id, managerId);
  await checkOverCapacity(centerId, teacher.id, managerId);
  await checkDeskEnrol(centerId, teacher.id, managerId);
}

/**
 * F6 — bookings and the seat rule, through the REAL production functions:
 * an enrolment takes a seat in every future session, so it is refused
 * (`sessionFull`, naming the first full date) when a future session is full
 * of CONFIRMED bookings — at instant enrol (`reserveOrEnroll`) and at confirm
 * (`confirmReservation`) — and allowed when a seat is left; and cancelling or
 * rescheduling a session cancels its open bookings in the same transaction
 * (`SESSION_CANCELLED` / `SESSION_RESCHEDULED`), leaving a checked-in one as
 * history. Dated relative to the real clock: the seat rule reads "now".
 */
async function checkBookingSeats(centerId: string, teacherId: string, managerId: string): Promise<void> {
  console.log("\nF6 — bookings take seats; session cancel / reschedule cancels bookings");

  const DAY = 24 * 60 * 60 * 1000;
  const utcDay = (offset: number) => {
    const d = new Date(Date.now() + offset * DAY);
    return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  };
  const room = await prisma.room.create({ data: scopedData(centerId, { name: "F6 two-seat room", capacity: 2 }) });
  const bookedUp = await prisma.classGroup.update({
    where: { id: (await makeClass(centerId, teacherId, { roomId: room.id })).id },
    data: { sessionBookingMode: "INSTANT" },
  });
  const soon = await makeSession(centerId, bookedUp.id, teacherId, room.id, utcDay(3), "16:00", "18:00");
  const later = await makeSession(centerId, bookedUp.id, teacherId, room.id, utcDay(10), "16:00", "18:00");
  const confirmBookingRow = async (sessionId: string, tag: string) =>
    prisma.sessionBooking.create({
      data: scopedData(centerId, {
        sessionId,
        studentId: (await makeStudentUser(tag)).id,
        status: "CONFIRMED",
        resolvedAt: new Date(),
      }),
    });

  // One confirmed booking on the later session: 0 enrolled + 1 + 1 = 2 seats — fits.
  const laterBooking = await confirmBookingRow(later.id, "f6-seat-1");
  const fits = await prisma.$transaction(async (tx) =>
    reserveOrEnroll(tx, { centerId, classGroupId: bookedUp.id, studentUserId: (await makeStudentUser("f6-enrol-1")).id }),
  );
  check("An enrolment that still fits every future session (with its bookings) succeeds", fits.ok && fits.kind === "enrolled");

  // Now the later session has 1 enrolled + 1 booked = 2 of 2: one more enrolment overflows it.
  const refused = await prisma.$transaction(async (tx) =>
    reserveOrEnroll(tx, { centerId, classGroupId: bookedUp.id, studentUserId: (await makeStudentUser("f6-enrol-2")).id }),
  );
  check(
    "Instant enrolment is refused when a future session is full of bookings, naming its date (sessionFull)",
    // The earlier session has seats left; the refusal names the later one.
    !refused.ok && refused.error === "sessionFull" && "date" in refused &&
      refused.date.getTime() === later.date.getTime() && refused.date.getTime() !== soon.date.getTime(),
    JSON.stringify(refused),
  );
  check(
    "…and no StudentProfile was made for the refused enrolment",
    (await prisma.studentProfile.count({ where: { centerId, user: { email: "enrollment-check-f6-enrol-2@kayedu.test" } } })) === 0,
  );

  // T7: a staff cancel frees the booked seat, so the same enrolment now fits.
  const staffCancel = await prisma.$transaction((tx) => cancelBookingByStaff(tx, centerId, laterBooking.id, managerId));
  const refit = await prisma.$transaction(async (tx) =>
    reserveOrEnroll(tx, { centerId, classGroupId: bookedUp.id, studentUserId: (await makeStudentUser("f6-enrol-3")).id }),
  );
  check(
    "A staff-cancelled booking frees its seat: the enrolment that was sessionFull now succeeds",
    staffCancel.ok && staffCancel.booking.cancelReason === "STAFF" && refit.ok && refit.kind === "enrolled",
    JSON.stringify({ staffCancel, refit }),
  );

  // The same rule at confirm.
  const approvalClass = await makeClass(centerId, teacherId, { roomId: room.id, requiresConfirmation: true });
  const approvalSession = await makeSession(centerId, approvalClass.id, teacherId, room.id, utcDay(4), "09:00", "10:00");
  await confirmBookingRow(approvalSession.id, "f6-seat-2");
  await confirmBookingRow(approvalSession.id, "f6-seat-3");
  const request = await prisma.$transaction(async (tx) =>
    reserveOrEnroll(tx, { centerId, classGroupId: approvalClass.id, studentUserId: (await makeStudentUser("f6-request")).id }),
  );
  const confirm =
    request.ok && request.kind === "pending"
      ? await prisma.$transaction((tx) => confirmReservation(tx, centerId, request.reservationId, managerId))
      : null;
  check(
    "Confirming a reservation is refused when a future session is full of bookings (sessionFull)",
    confirm?.ok === false && confirm.error === "sessionFull",
    JSON.stringify(confirm),
  );

  // Cancelling a session cancels its open bookings — a checked-in one stays.
  const cancelClass = await makeClass(centerId, teacherId);
  const toCancel = await makeSession(centerId, cancelClass.id, teacherId, null, utcDay(5), "12:00", "13:00");
  const pendingOne = await prisma.sessionBooking.create({
    data: scopedData(centerId, { sessionId: toCancel.id, studentId: (await makeStudentUser("f6-cancel-p")).id }),
  });
  const confirmedOne = await confirmBookingRow(toCancel.id, "f6-cancel-c");
  const cancelled = await cancelSession(prisma, centerId, toCancel.id);
  const afterCancel = await prisma.sessionBooking.findMany({ where: { id: { in: [pendingOne.id, confirmedOne.id] } } });
  check(
    "Cancelling a session cancels its pending and confirmed bookings (SESSION_CANCELLED), in the same transaction",
    cancelled.ok &&
      afterCancel.length === 2 &&
      afterCancel.every((row) => row.status === "CANCELLED" && row.cancelReason === "SESSION_CANCELLED" && row.cancelledAt !== null),
    JSON.stringify(afterCancel.map((row) => [row.status, row.cancelReason])),
  );

  // Rescheduling cancels them too (SESSION_RESCHEDULED); the replacement starts with none.
  const moveClass = await makeClass(centerId, teacherId);
  const toMove = await makeSession(centerId, moveClass.id, teacherId, null, utcDay(6), "12:00", "13:00");
  const movedBooking = await confirmBookingRow(toMove.id, "f6-move");
  const moved = await rescheduleSession(
    prisma,
    centerId,
    toMove.id,
    { date: utcDay(7), startTime: "12:00", endTime: "13:00" },
    "WARN",
    "en",
    { confirmConflicts: true },
  );
  const afterMove = await prisma.sessionBooking.findUniqueOrThrow({ where: { id: movedBooking.id } });
  check(
    "Rescheduling a session cancels its bookings (SESSION_RESCHEDULED); the replacement carries none",
    moved.ok &&
      afterMove.status === "CANCELLED" &&
      afterMove.cancelReason === "SESSION_RESCHEDULED" &&
      (await prisma.sessionBooking.count({ where: { sessionId: moved.ok ? moved.session.id : "" } })) === 0,
    JSON.stringify({ moved: moved.ok, status: afterMove.status, reason: afterMove.cancelReason }),
  );
}


/**
 * Y6 (D-Y06) — "Allow more students than the room holds". The class's seat
 * limit is one function (`lib/rooms.ts`'s `classSeatLimit`): the room set's
 * capacity when off; `maxStudents` when on (0 = no limit), never below the
 * room. Every seat check uses it — instant enrol, confirm, the staff claim
 * and a booking — and the class row lock still serialises the last seats.
 */
async function checkOverCapacity(centerId: string, teacherId: string, managerId: string): Promise<void> {
  console.log("\nY6 — over capacity: the seat limit is the class's maximum when the switch is on");

  // Pure — the one rule.
  const off = { overCapacityEnabled: false, maxStudents: null };
  check("classSeatLimit: off → the room set's capacity (20)", classSeatLimit(20, off) === 20);
  check("classSeatLimit: off, a room with no capacity set → no limit (0)", classSeatLimit(0, off) === 0);
  check("classSeatLimit: on, maximum 30 in a 20-seat room → 30", classSeatLimit(20, { overCapacityEnabled: true, maxStudents: 30 }) === 30);
  check("classSeatLimit: on, maximum 0 → no limit (0)", classSeatLimit(20, { overCapacityEnabled: true, maxStudents: 0 }) === 0);
  check("classSeatLimit: on, no maximum stored → no limit (0)", classSeatLimit(20, { overCapacityEnabled: true, maxStudents: null }) === 0);
  check(
    "classSeatLimit: on never gives FEWER seats than the room (a maximum below a since-enlarged room → the room)",
    classSeatLimit(25, { overCapacityEnabled: true, maxStudents: 22 }) === 25,
  );
  check("classSeatLimit: on, with an uncapped room set → stays uncapped", classSeatLimit(0, { overCapacityEnabled: true, maxStudents: 30 }) === 0);
  check(
    "classSeatSettingsError: a maximum below the room set is refused; 0 and ≥ room pass; off is never checked",
    classSeatSettingsError(20, { overCapacityEnabled: true, maxStudents: 15 }) === "maxStudentsBelowRoom" &&
      classSeatSettingsError(20, { overCapacityEnabled: true, maxStudents: 0 }) === null &&
      classSeatSettingsError(20, { overCapacityEnabled: true, maxStudents: 20 }) === null &&
      classSeatSettingsError(20, { overCapacityEnabled: true, maxStudents: null }) === "invalidMaxStudents" &&
      classSeatSettingsError(20, { overCapacityEnabled: false, maxStudents: 5 }) === null,
  );
  check("isOverRoomCapacity: 22 of 20 is over, 20 of 20 is not, an uncapped room never is", isOverRoomCapacity(22, 20) && !isOverRoomCapacity(20, 20) && !isOverRoomCapacity(500, 0));
  check(
    "The over-capacity CHECK exists in the migration (maxStudents null or ≥ 0)",
    /ClassGroup_maxStudents_check[\s\S]*"maxStudents" IS NULL OR "maxStudents" >= 0/.test(
      readFileSync("prisma/migrations/20261130100000_y6_holiday_tags_over_capacity/migration.sql", "utf8"),
    ),
  );
  let checkRefused = false;
  try {
    await prisma.$executeRaw`UPDATE "ClassGroup" SET "maxStudents" = -1 WHERE "centerId" = ${centerId}`;
  } catch {
    checkRefused = true;
  }
  check("…and the database refuses a negative maximum", checkRefused);

  const room = await prisma.room.create({ data: scopedData(centerId, { name: "Y6 two-seat room", capacity: 2 }) });
  const overClass = async (maxStudents: number | null, extra: { requiresConfirmation?: boolean } = {}) =>
    prisma.classGroup.update({
      where: { id: (await makeClass(centerId, teacherId, { roomId: room.id, ...extra })).id },
      data: { overCapacityEnabled: true, maxStudents },
    });
  const enrol = async (classGroupId: string, tag: string) =>
    prisma.$transaction(async (tx) =>
      reserveOrEnroll(tx, { centerId, classGroupId, studentUserId: (await makeStudentUser(tag)).id }),
    );

  // On, maximum 3, in a 2-seat room: three instant enrolments, the fourth is full.
  const three = await overClass(3);
  const first3 = [await enrol(three.id, "y6-a1"), await enrol(three.id, "y6-a2"), await enrol(three.id, "y6-a3")];
  const fourth = await enrol(three.id, "y6-a4");
  check(
    "On (max 3, room 2): the third instant enrolment — past the room — succeeds; the fourth is refused classFull",
    first3.every((result) => result.ok && result.kind === "enrolled") && !fourth.ok && fourth.error === "classFull",
    JSON.stringify({ first3, fourth }),
  );
  const staffProfile = await makeStudentProfile(centerId, "y6-staff");
  const staffClaim = await prisma.$transaction((tx) => claimClassSeat(tx, centerId, three.id, staffProfile.profile.id));
  check("…the staff Enrol claim honours the same maximum (classFull)", !staffClaim.ok && staffClaim.error === "classFull");

  // On, maximum 0: no limit at all.
  const unlimited = await overClass(0);
  const many = [];
  for (const tag of ["y6-u1", "y6-u2", "y6-u3", "y6-u4", "y6-u5"]) many.push(await enrol(unlimited.id, tag));
  check("On with maximum 0: no limit — five enrolments in a 2-seat room all succeed", many.every((result) => result.ok && result.kind === "enrolled"), JSON.stringify(many));

  // Off: the room's capacity, as before.
  const roomOnly = await makeClass(centerId, teacherId, { roomId: room.id });
  const roomOnlyResults = [await enrol(roomOnly.id, "y6-o1"), await enrol(roomOnly.id, "y6-o2"), await enrol(roomOnly.id, "y6-o3")];
  check(
    "Off: the room's capacity is the limit — the third enrolment is refused classFull",
    roomOnlyResults[0].ok && roomOnlyResults[1].ok && !roomOnlyResults[2].ok && roomOnlyResults[2].error === "classFull",
    JSON.stringify(roomOnlyResults),
  );

  // Confirm: staff may approve up to the maximum, not past it.
  const approvals = await overClass(3, { requiresConfirmation: true });
  const requests = [];
  for (const tag of ["y6-r1", "y6-r2", "y6-r3", "y6-r4"]) requests.push(await enrol(approvals.id, tag));
  const confirms = [];
  for (const request of requests) {
    confirms.push(
      await prisma.$transaction((tx) =>
        confirmReservation(tx, centerId, request.ok && request.kind === "pending" ? request.reservationId : "", managerId),
      ),
    );
  }
  check(
    "Confirm: three approvals into the 2-seat room succeed (max 3); the fourth is refused classFull",
    confirms.slice(0, 3).every((result) => result.ok) && !confirms[3].ok && confirms[3].error === "classFull",
    JSON.stringify(confirms.map((result) => (result.ok ? "ok" : result.error))),
  );

  // Booking: a session's seats are the class's maximum too.
  const DAY = 24 * 60 * 60 * 1000;
  const bookingDay = (() => {
    const d = new Date(Date.now() + 5 * DAY);
    return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  })();
  const bookable = await prisma.classGroup.update({ where: { id: (await overClass(3)).id }, data: { sessionBookingMode: "INSTANT" } });
  const bookableSession = await makeSession(centerId, bookable.id, teacherId, room.id, bookingDay, "16:00", "18:00");
  await enrol(bookable.id, "y6-b-enrolled-1");
  await enrol(bookable.id, "y6-b-enrolled-2");
  const book = async (tag: string) =>
    prisma.$transaction(async (tx) =>
      requestBooking(tx, { centerId, sessionId: bookableSession.id, studentUserId: (await makeStudentUser(tag)).id }),
    );
  const firstBooking = await book("y6-b1");
  const secondBooking = await book("y6-b2");
  check(
    "Booking: 2 enrolled in a 2-seat room with max 3 — one booking fits (the room is passed), the next is sessionFull",
    firstBooking.ok && firstBooking.kind === "confirmed" && !secondBooking.ok && secondBooking.error === "sessionFull",
    JSON.stringify({ firstBooking, secondBooking }),
  );

  // The class row lock still serialises the last seats: five at once into max 3.
  const race = await overClass(3);
  const racers = await Promise.all(["y6-x1", "y6-x2", "y6-x3", "y6-x4", "y6-x5"].map((tag) => makeStudentUser(tag)));
  const raced = await Promise.all(
    racers.map((user) =>
      prisma.$transaction((tx) => reserveOrEnroll(tx, { centerId, classGroupId: race.id, studentUserId: user.id }), {
        timeout: 60_000,
        maxWait: 30_000,
      }),
    ),
  );
  const raceActive = await prisma.enrollment.count({ where: { classGroupId: race.id, status: "ACTIVE" } });
  check(
    "Five concurrent enrolments into max 3: exactly 3 enrolled, 2 classFull (the lock serialises them)",
    raceActive === 3 && raced.filter((result) => !result.ok && result.error === "classFull").length === 2,
    JSON.stringify(raced.map((result) => (result.ok ? result.kind : result.error))),
  );
}

/** A class or session with this grade and no education system. */
const gradeOnly = (gradeId: string | null) => ({ gradeId, educationSystemId: null });

/**
 * Y8 (D-Y08) — staff adding a student who isn't enrolled, through the REAL
 * writers in `lib/db/staff-add.ts`: the one staff enrolment (`enrolStudent` —
 * the seat through `claimClassSeat`, both block scopes, a REMOVED row
 * reactivated with `leftByStudentAt` cleared, the `enrollment.create` audit
 * row with its source); the desk's enrol and check in in ONE transaction (an
 * enrolled attendee, not a drop-in, and the payment; a payment refusal or a
 * full class rolls everything back); and the grade check — the pure rule, and
 * "Change their grade here" refused while a class of the current grade is
 * active, otherwise this branch's grade only (never the account's), audited
 * `student.promote`.
 */
async function checkDeskEnrol(centerId: string, teacherId: string, managerId: string): Promise<void> {
  console.log("\nY8 — staff enrol, enrol and check in in one transaction, the grade check");

  // Pure — the grade rule.
  check(
    "gradeMismatches: no target grade → never; a layer with no grade is no difference; either graded layer differing → yes",
    !gradeMismatches(null, "a", "b") &&
      !gradeMismatches("t", null, null) &&
      !gradeMismatches("t", "t", null) &&
      !gradeMismatches("t", null, "t") &&
      gradeMismatches("t", "a", null) &&
      gradeMismatches("t", null, "a") &&
      gradeMismatches("t", "t", "a") &&
      gradeMismatches("t", "a", "t"),
  );

  const room = await prisma.room.create({ data: scopedData(centerId, { name: "Y8 one-seat room", capacity: 1 }) });
  const today = todayInTimezone(DEFAULT_TIMEZONE);
  const openClass = async (roomId: string | null = null) => makeClass(centerId, teacherId, { roomId });
  const todaySession = (classGroupId: string, roomId: string | null = null) =>
    makeSession(centerId, classGroupId, teacherId, roomId, today, "00:00", "23:59");
  const enrol = (classGroupId: string, studentProfileId: string, source: "class" | "desk" = "class") =>
    prisma.$transaction((tx) => enrolStudent(tx, { centerId, classGroupId, studentProfileId, actorUserId: managerId, source }));

  // enrolStudent — seat, blocks, reactivation, audit.
  const seatClass = await openClass(room.id);
  const first = await makeStudentProfile(centerId, "y8-seat-1");
  const second = await makeStudentProfile(centerId, "y8-seat-2");
  const firstEnrol = await enrol(seatClass.id, first.profile.id);
  const secondEnrol = await enrol(seatClass.id, second.profile.id);
  check(
    "enrolStudent: the one-seat class takes the first student and refuses the second (classFull) — the seat is claimClassSeat's",
    firstEnrol.ok && !secondEnrol.ok && secondEnrol.error === "classFull",
    JSON.stringify(secondEnrol),
  );
  const audit = firstEnrol.ok
    ? await prisma.auditLog.findFirst({ where: { centerId, action: "enrollment.create", entityId: firstEnrol.enrollment.id } })
    : null;
  check(
    "…audited enrollment.create on the same transaction: ids, status and source only (D-20)",
    audit !== null &&
      audit.actorUserId === managerId &&
      sameJson(audit.after, { status: "ACTIVE", classGroupId: seatClass.id, studentProfileId: first.profile.id, source: "class" }),
    JSON.stringify(audit?.after),
  );
  check("…a second enrolment of the same student is refused (alreadyEnrolled)", !(await enrol(seatClass.id, first.profile.id)).ok);

  const blockedClass = await openClass();
  const blocked = await makeStudentProfile(centerId, "y8-blocked");
  await prisma.studentBlock.create({
    data: scopedData(centerId, { scope: TEACHER_SCOPE, refId: teacherId, blockedUserId: blocked.user.id }),
  });
  const blockedResult = await enrol(blockedClass.id, blocked.profile.id);
  check(
    "enrolStudent: a student blocked by the class's teacher is refused (studentBlocked) and nothing is written",
    !blockedResult.ok &&
      blockedResult.error === "studentBlocked" &&
      (await prisma.enrollment.count({ where: { classGroupId: blockedClass.id } })) === 0,
  );

  const backClass = await openClass();
  const back = await makeStudentProfile(centerId, "y8-back");
  const left = await prisma.enrollment.create({
    data: scopedData(centerId, {
      classGroupId: backClass.id,
      studentProfileId: back.profile.id,
      status: "REMOVED",
      leftByStudentAt: new Date("2026-10-01T10:00:00Z"),
    }),
  });
  const backResult = await enrol(backClass.id, back.profile.id, "desk");
  const reactivated = await prisma.enrollment.findUniqueOrThrow({ where: { id: left.id } });
  check(
    "enrolStudent: a REMOVED enrolment is reactivated in place (same row, ACTIVE, leftByStudentAt cleared), audited with before { status: REMOVED }",
    backResult.ok &&
      backResult.reactivated &&
      backResult.enrollment.id === left.id &&
      reactivated.status === "ACTIVE" &&
      reactivated.leftByStudentAt === null &&
      (await prisma.enrollment.count({ where: { classGroupId: backClass.id, studentProfileId: back.profile.id } })) === 1 &&
      (await prisma.auditLog.count({
        where: { action: "enrollment.create", entityId: left.id, before: { equals: { status: "REMOVED" } } },
      })) === 1,
  );

  // enrolAndCheckIn — one transaction.
  const methodId = await fixtureMethodId(centerId);
  const deskClass = await openClass();
  const deskSession = await todaySession(deskClass.id);
  const walkIn = await makeStudentProfile(centerId, "y8-desk");
  const desk = await enrolAndCheckIn(prisma, {
    centerId,
    session: { id: deskSession.id, classGroupId: deskClass.id },
    studentProfileId: walkIn.profile.id,
    actorUserId: managerId,
    paymentMethodId: methodId,
  });
  const deskEnrolment = await prisma.enrollment.findFirst({ where: { classGroupId: deskClass.id, studentProfileId: walkIn.profile.id } });
  check(
    "enrolAndCheckIn: an ACTIVE enrolment, the check-in as an ENROLLED attendee (not a drop-in) and the payment, together",
    desk.ok &&
      deskEnrolment?.status === "ACTIVE" &&
      desk.attendee.isDropIn === false &&
      desk.attendee.enrollmentId === deskEnrolment.id &&
      desk.payment !== null &&
      desk.payment.sessionAttendeeId === desk.attendee.id,
    JSON.stringify(desk),
  );
  check(
    "…audited enrollment.create (source desk, the session) and payment.record",
    deskEnrolment !== null &&
      (await prisma.auditLog.count({
        where: {
          action: "enrollment.create",
          entityId: deskEnrolment.id,
          after: { equals: { status: "ACTIVE", classGroupId: deskClass.id, studentProfileId: walkIn.profile.id, source: "desk", sessionId: deskSession.id } },
        },
      })) === 1 &&
      desk.ok &&
      desk.payment !== null &&
      (await prisma.auditLog.count({ where: { action: "payment.record", entityId: desk.payment.id } })) === 1,
  );

  const rollClass = await openClass();
  const rollSession = await todaySession(rollClass.id);
  const roll = await makeStudentProfile(centerId, "y8-roll");
  const rolled = await enrolAndCheckIn(prisma, {
    centerId,
    session: { id: rollSession.id, classGroupId: rollClass.id },
    studentProfileId: roll.profile.id,
    actorUserId: managerId,
    paymentMethodId: "not-a-method",
  });
  check(
    "enrolAndCheckIn is ONE transaction: a refused payment rolls back the enrolment, the roster row and their audit rows",
    !rolled.ok &&
      rolled.error === "payment" &&
      (await prisma.enrollment.count({ where: { classGroupId: rollClass.id } })) === 0 &&
      (await prisma.sessionAttendee.count({ where: { sessionId: rollSession.id } })) === 0 &&
      (await prisma.auditLog.count({ where: { centerId, action: "enrollment.create", after: { path: ["classGroupId"], equals: rollClass.id } } })) === 0,
    JSON.stringify(rolled),
  );

  const fullClass = await openClass(room.id);
  await enrol(fullClass.id, (await makeStudentProfile(centerId, "y8-full-1")).profile.id);
  const fullSession = await todaySession(fullClass.id, room.id);
  const late = await makeStudentProfile(centerId, "y8-full-2");
  const fullResult = await enrolAndCheckIn(prisma, {
    centerId,
    session: { id: fullSession.id, classGroupId: fullClass.id },
    studentProfileId: late.profile.id,
    actorUserId: managerId,
    paymentMethodId: methodId,
  });
  check(
    "enrolAndCheckIn on a full class: classFull, and no roster row (a drop-in stays possible — attendance is uncapped)",
    !fullResult.ok && fullResult.error === "classFull" && (await prisma.sessionAttendee.count({ where: { sessionId: fullSession.id } })) === 0,
  );
  const blockedDesk = await enrolAndCheckIn(prisma, {
    centerId,
    session: { id: (await todaySession(blockedClass.id)).id, classGroupId: blockedClass.id },
    studentProfileId: blocked.profile.id,
    actorUserId: managerId,
    paymentMethodId: methodId,
  });
  check("enrolAndCheckIn: a blocked student is refused (studentBlocked)", !blockedDesk.ok && blockedDesk.error === "studentBlocked");

  // The grade check and "Change their grade here".
  const [gradeFrom, gradeTo] = await Promise.all(
    ["From", "To"].map((tag) =>
      prisma.catalogGrade.create({ data: { nameAr: `${GRADE_PREFIX} ${tag}`, nameEn: `${GRADE_PREFIX} ${tag}` } }),
    ),
  );
  for (const grade of [gradeFrom, gradeTo]) {
    await prisma.centerCatalogSelection.create({ data: scopedData(centerId, { kind: "GRADE", gradeId: grade.id }) });
  }
  const graded = await makeStudentProfile(centerId, "y8-graded");
  await prisma.studentProfile.update({ where: { id: graded.profile.id }, data: { gradeId: gradeFrom.id } });
  await prisma.user.update({ where: { id: graded.user.id }, data: { gradeId: gradeFrom.id } });
  const layers = await studentStudyCheck(prisma, centerId, graded.profile.id, gradeOnly(gradeTo.id));
  check(
    "studentStudyCheck: both layers differ from the class's grade → the two grades; the same grade or none → no check",
    layers?.branchGradeId === gradeFrom.id &&
      layers.accountGradeId === gradeFrom.id &&
      (await studentStudyCheck(prisma, centerId, graded.profile.id, gradeOnly(gradeFrom.id))) === null &&
      (await studentStudyCheck(prisma, centerId, graded.profile.id, gradeOnly(null))) === null,
  );

  const fromClass = await prisma.classGroup.update({ where: { id: (await openClass()).id }, data: { gradeId: gradeFrom.id } });
  await enrol(fromClass.id, graded.profile.id);
  const refusedChange = await changeStudentGradeHere(prisma, {
    centerId,
    studentProfileId: graded.profile.id,
    toGradeId: gradeTo.id,
    actorUserId: managerId,
  });
  check(
    "changeStudentGradeHere: refused (gradeHasClasses, naming the class) while an active class of the current grade holds the student — nothing written",
    !refusedChange.ok &&
      refusedChange.error === "gradeHasClasses" &&
      refusedChange.classGroupIds.includes(fromClass.id) &&
      (await prisma.studentProfile.findUniqueOrThrow({ where: { id: graded.profile.id } })).gradeId === gradeFrom.id,
    JSON.stringify(refusedChange),
  );
  await prisma.enrollment.updateMany({ where: { classGroupId: fromClass.id }, data: { status: "REMOVED" } });
  const changed = await changeStudentGradeHere(prisma, {
    centerId,
    studentProfileId: graded.profile.id,
    toGradeId: gradeTo.id,
    actorUserId: managerId,
  });
  const afterProfile = await prisma.studentProfile.findUniqueOrThrow({ where: { id: graded.profile.id } });
  const afterUser = await prisma.user.findUniqueOrThrow({ where: { id: graded.user.id } });
  check(
    "…once those classes are left: this branch's grade moves, the ACCOUNT grade is untouched (the student's own)",
    changed.ok && changed.changed && afterProfile.gradeId === gradeTo.id && afterUser.gradeId === gradeFrom.id,
    JSON.stringify(changed),
  );
  check(
    "…audited student.promote with the student page's own payload ({ gradeId } before and after)",
    (await prisma.auditLog.count({
      where: {
        action: "student.promote",
        entityId: graded.profile.id,
        before: { equals: { gradeId: gradeFrom.id } },
        after: { equals: { gradeId: gradeTo.id } },
      },
    })) === 1,
  );
  const unoffered = await prisma.catalogGrade.create({ data: { nameAr: `${GRADE_PREFIX} Off`, nameEn: `${GRADE_PREFIX} Off` } });
  const notOffered = await changeStudentGradeHere(prisma, {
    centerId,
    studentProfileId: graded.profile.id,
    toGradeId: unoffered.id,
    actorUserId: managerId,
  });
  check("changeStudentGradeHere: a grade this branch doesn't offer is refused (gradeNotOffered)", !notOffered.ok && notOffered.error === "gradeNotOffered");

  // ── Z4 (D-Z04) — "Move them to <grade>": leave, change, add — one transaction ──
  const stamp = new Date("2026-01-01T00:00:00.000Z");
  const [g5, g6] = await Promise.all(
    [5, 6].map((order) =>
      prisma.catalogGrade.create({
        data: { nameAr: `${GRADE_PREFIX} Z4-${order}`, nameEn: `${GRADE_PREFIX} Z4-${order}`, sortOrder: order, createdAt: stamp },
      }),
    ),
  );
  for (const grade of [g5, g6]) {
    await prisma.centerCatalogSelection.create({ data: scopedData(centerId, { kind: "GRADE", gradeId: grade.id }) });
  }
  check(
    // AA4 (D-AA4-1), OLD -> NEW (listed): grades are one shared list, so the order is the whole rule.
    "isHigherGrade: later in the shared order is higher; earlier or the same grade is not",
    isHigherGrade(g6, g5) && !isHigherGrade(g5, g6) && !isHigherGrade(g5, g5),
  );
  const mover = await makeStudentProfile(centerId, "z4-mover");
  await prisma.studentProfile.update({ where: { id: mover.profile.id }, data: { gradeId: g5.id } });
  await prisma.user.update({ where: { id: mover.user.id }, data: { gradeId: g5.id } });
  const [old1, old2] = await Promise.all([openClass(), openClass()]);
  for (const klass of [old1, old2]) await prisma.classGroup.update({ where: { id: klass.id }, data: { gradeId: g5.id } });
  await enrol(old1.id, mover.profile.id);
  await enrol(old2.id, mover.profile.id);
  const newClass = await prisma.classGroup.update({ where: { id: (await openClass()).id }, data: { gradeId: g6.id } });

  const plan = await planGradeMove(prisma, centerId, mover.profile.id, g5.id, g6.id);
  check(
    "planGradeMove: a higher class grade with classes of the grade here → the move names exactly those classes",
    plan !== null && plan.fromGradeId === g5.id && plan.toGradeId === g6.id && plan.classGroupIds.slice().sort().join() === [old1.id, old2.id].sort().join(),
    JSON.stringify(plan),
  );
  check(
    "planGradeMove: a lower grade, no grade here, or the same grade → no move",
    (await planGradeMove(prisma, centerId, mover.profile.id, g6.id, g5.id)) === null &&
      (await planGradeMove(prisma, centerId, mover.profile.id, null, g6.id)) === null &&
      (await planGradeMove(prisma, centerId, mover.profile.id, g5.id, g5.id)) === null,
  );
  const moverLayers = await studentStudyCheck(prisma, centerId, mover.profile.id, gradeOnly(g6.id));
  const described = moverLayers
    ? await describeGradeWarning(prisma, {
        centerId,
        locale: "en",
        studentProfileId: mover.profile.id,
        target: gradeOnly(g6.id),
        targetKind: "class",
        layers: moverLayers,
        canChange: true,
        canMove: false,
      })
    : null;
  check(
    "The warning lists the classes of the grade here (Change refused over them) and offers the move — disabled without class.manage + student.promote",
    described !== null &&
      described.currentClasses?.length === 2 &&
      described.move !== undefined &&
      described.move.allowed === false,
    JSON.stringify(described),
  );
  const sessionWarning = moverLayers
    ? await describeGradeWarning(prisma, {
        centerId,
        locale: "en",
        studentProfileId: mover.profile.id,
        target: gradeOnly(g6.id),
        targetKind: "session",
        layers: moverLayers,
        canChange: true,
        canMove: true,
      })
    : null;
  check("…a one-time or revision session's grade never offers the move", sessionWarning !== null && sessionWarning.move === undefined);

  // A refused add rolls the whole move back: the new class is full.
  await prisma.classGroup.update({
    where: { id: newClass.id },
    data: { roomId: (await prisma.room.create({ data: scopedData(centerId, { name: "Z4 full room", capacity: 1 }) })).id },
  });
  const filler = await makeStudentProfile(centerId, "z4-filler");
  await enrol(newClass.id, filler.profile.id);
  const auditBefore = await prisma.auditLog.count({ where: { centerId, entityId: mover.profile.id, action: "student.promote" } });
  const refusedMove = await moveThenAdd(prisma, { centerId, studentProfileId: mover.profile.id, actorUserId: managerId, plan: plan! }, (tx) =>
    enrolStudent(tx, { centerId, classGroupId: newClass.id, studentProfileId: mover.profile.id, actorUserId: managerId, source: "class" }),
  );
  const stillThere = await prisma.enrollment.findMany({ where: { studentProfileId: mover.profile.id, status: "ACTIVE" } });
  check(
    "moveThenAdd: a refused add (classFull) rolls everything back — both old classes ACTIVE, the grade here unchanged, no audit row",
    !refusedMove.ok &&
      refusedMove.refused === "add" &&
      refusedMove.result.error === "classFull" &&
      stillThere.length === 2 &&
      (await prisma.studentProfile.findUniqueOrThrow({ where: { id: mover.profile.id } })).gradeId === g5.id &&
      (await prisma.auditLog.count({ where: { centerId, entityId: mover.profile.id, action: "student.promote" } })) === auditBefore,
    JSON.stringify(refusedMove),
  );

  // A stale confirmation (a class it did not name) moves nothing.
  const staleMove = await moveThenAdd(
    prisma,
    { centerId, studentProfileId: mover.profile.id, actorUserId: managerId, plan: { ...plan!, classGroupIds: [old1.id] } },
    (tx) => enrolStudent(tx, { centerId, classGroupId: newClass.id, studentProfileId: mover.profile.id, actorUserId: managerId, source: "class" }),
  );
  check(
    "moveThenAdd: classes that are no longer exactly the ones the confirmation named → gradeMoveChanged, nothing written",
    !staleMove.ok && staleMove.refused === "move" && staleMove.error === "gradeMoveChanged" &&
      (await prisma.enrollment.count({ where: { studentProfileId: mover.profile.id, status: "ACTIVE" } })) === 2,
  );

  // Room for one more: the move goes through in one step.
  await prisma.enrollment.updateMany({ where: { classGroupId: newClass.id, studentProfileId: filler.profile.id }, data: { status: "REMOVED" } });
  const movedOk = await moveThenAdd(prisma, { centerId, studentProfileId: mover.profile.id, actorUserId: managerId, plan: plan! }, (tx) =>
    enrolStudent(tx, { centerId, classGroupId: newClass.id, studentProfileId: mover.profile.id, actorUserId: managerId, source: "class" }),
  );
  const moverRows = await prisma.enrollment.findMany({ where: { studentProfileId: mover.profile.id } });
  const statusOf = (classGroupId: string) => moverRows.find((row) => row.classGroupId === classGroupId)?.status;
  check(
    "moveThenAdd: both old classes REMOVED (like staff Remove — not marked as the student's own leave), the new one ACTIVE",
    movedOk.ok &&
      movedOk.move.left === 2 &&
      statusOf(old1.id) === "REMOVED" &&
      statusOf(old2.id) === "REMOVED" &&
      statusOf(newClass.id) === "ACTIVE" &&
      moverRows.every((row) => row.leftByStudentAt === null),
    JSON.stringify(moverRows.map((row) => [row.classGroupId, row.status])),
  );
  const moverAfter = await prisma.studentProfile.findUniqueOrThrow({ where: { id: mover.profile.id }, include: { user: true } });
  check(
    "…the grade here is the class's, the ACCOUNT grade untouched (askAccount: the student updates it)",
    moverAfter.gradeId === g6.id && moverAfter.user.gradeId === g5.id && movedOk.ok && movedOk.move.accountGradeId === g5.id,
  );
  const moveAudits = await prisma.auditLog.findMany({
    where: { centerId, OR: [{ entityId: mover.profile.id, action: "student.promote" }, { action: "enrollment.remove", after: { path: ["studentProfileId"], equals: mover.profile.id } }] },
  });
  check(
    "…audited: student.promote ({ gradeId } before/after) and one enrollment.remove per class left (ids, source gradeMove), on the same transaction",
    moveAudits.filter((row) => row.action === "student.promote" && sameJson(row.after, { gradeId: g6.id })).length === 1 &&
      moveAudits.filter((row) => row.action === "enrollment.remove" && (row.after as { source?: string } | null)?.source === "gradeMove").length === 2 &&
      moveAudits.every((row) => row.actorUserId === managerId),
    JSON.stringify(moveAudits.map((row) => [row.action, row.after])),
  );

  // The desk path: the move rides enrolAndCheckIn's own transaction.
  const deskMover = await makeStudentProfile(centerId, "z4-desk");
  await prisma.studentProfile.update({ where: { id: deskMover.profile.id }, data: { gradeId: g5.id } });
  const deskOld = await prisma.classGroup.update({ where: { id: (await openClass()).id }, data: { gradeId: g5.id } });
  await enrol(deskOld.id, deskMover.profile.id);
  const deskNew = await prisma.classGroup.update({ where: { id: (await openClass()).id }, data: { gradeId: g6.id } });
  const deskMoveSession = await todaySession(deskNew.id);
  const deskPlan = await planGradeMove(prisma, centerId, deskMover.profile.id, g5.id, g6.id);
  const deskMoved = await enrolAndCheckIn(prisma, {
    centerId,
    session: { id: deskMoveSession.id, classGroupId: deskNew.id },
    studentProfileId: deskMover.profile.id,
    actorUserId: managerId,
    paymentMethodId: null,
    move: deskPlan!,
  });
  check(
    "enrolAndCheckIn with a move: the old class REMOVED, the grade changed, enrolled and checked in — one transaction",
    deskMoved.ok &&
      deskMoved.moved?.left === 1 &&
      (await prisma.enrollment.findFirstOrThrow({ where: { classGroupId: deskOld.id, studentProfileId: deskMover.profile.id } })).status === "REMOVED" &&
      (await prisma.studentProfile.findUniqueOrThrow({ where: { id: deskMover.profile.id } })).gradeId === g6.id,
    JSON.stringify(deskMoved),
  );

  // Permissions and the one-transaction wiring (static: the step and the actions are Next modules).
  const step = readSource("lib/staff-add-step.ts");
  check(
    "runGradeStep: \"move\" needs class.manage AND student.promote, re-plans and compares the posted moveClassIds, writes nothing itself",
    /const canMove = ctxCan\(ctx, "class\.manage"\) && ctxCan\(ctx, "student\.promote"\);/.test(step) &&
      /if \(decision === "move"\) \{\s*if \(!canMove\) return \{ proceed: false, error: "forbidden" \};/.test(step) &&
      /gradeMoveChanged/.test(step) &&
      !/applyGradeMove|moveThenAdd/.test(step),
  );
  const callers = ["app/[locale]/(center)/classes/actions.ts", "app/[locale]/(center)/sessions/actions.ts", "app/[locale]/(center)/reception/actions.ts"].map(readSource);
  check(
    "Every add that runs the grade step posts moveClassIds and runs a move with its add in one transaction (moveThenAdd, or enrolAndCheckIn's move)",
    callers.every((source) => /moveClassIds,/.test(source)) &&
      /moveThenAdd\(/.test(callers[0]) &&
      (callers[1].match(/moveThenAdd\(prisma, mover,/g) ?? []).length === 2 &&
      /moveThenAdd\(/.test(callers[2]) &&
      /move: enrolMove\.plan/.test(callers[2]),
  );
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
      console.error(`\n${failures} enrollment check(s) failed.`);
      process.exit(1);
    }
    console.log("\nAll enrollment checks passed.");
  });
