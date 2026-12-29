/**
 * Payments check — the M5 acceptance gate (spec §7 acceptance criteria 3-5, 8):
 * "record a payment; change the class's center-cut; confirm the old
 *  payment's numbers are unchanged and the new session uses the new cut" /
 * "a class with FIXED 15 EGP and a class with PERCENTAGE 15% both compute
 *  center/teacher shares correctly on a 120 EGP session" / "add a
 *  non-enrolled student to a session once; attendance + payment recorded
 *  with no enrollment created."
 *
 * Run with:  npm run check:payments
 *
 * Exercises `lib/money.ts`'s `splitShare` with no database at all, then the
 * real production write path — `lib/db/attendance.ts` and
 * `lib/db/payments.ts` (the same functions
 * `app/[locale]/(center)/sessions/actions.ts` and `.../reception/actions.ts`
 * call) — against two throwaway centers. Needs a reachable database and
 * cleans up after itself.
 */
import { gatePrisma } from "./lib/gate-db.ts";
import { scopedData, scopedFindById, scopedWhere } from "../lib/db/tenant-scope.ts";
import {
  createAttendance,
  consecutiveAbsenceCount,
  updateAttendanceStatus,
} from "../lib/db/attendance.ts";
import type { Prisma } from "@prisma/client";
import {
  recordPayment,
  sessionReceiptLines,
  sessionReceiptTotals,
  voidPayment,
  writePaymentRecordAudit,
  type PaymentDiscountChoice,
} from "../lib/db/payments.ts";
import { refundPayment } from "../lib/db/refunds.ts";
import { previewSessionDiscount, sessionDiscountStamp, sessionDiscountView, setSessionDiscount } from "../lib/db/discounts.ts";
import { writeAuditRow } from "../lib/db/audit-row.ts";
import { discountedSplit, discountPartPercents, splitShare } from "../lib/money.ts";
import { discountInputFrom } from "../lib/validation/discounts.ts";
import { cutResplitCases } from "./lib/aa6-cases.ts";
import { receiptShortPureCases } from "./lib/aa7-cases.ts";
import { purchaseLinePureCases } from "./lib/bug1-cases.ts";
import { correctPaymentCases } from "./lib/bug1b-cases.ts";

const prisma = await gatePrisma();

const SLUG_A = "payments-check-a";
const SLUG_B = "payments-check-b";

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
  await prisma.center.deleteMany({ where: { slug: { in: [SLUG_A, SLUG_B] } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: "payments-check-" } } });
  // Global catalog rows (M13) don't cascade away with the centers above.
  await prisma.catalogSubject.deleteMany({ where: { nameEn: { startsWith: "Payments-Check" } } });
  await prisma.catalogGrade.deleteMany({ where: { nameEn: { startsWith: "Payments-Check" } } });
}

async function makeTeacher(centerId: string, email: string) {
  const user = await prisma.user.create({
    data: { firstName: "T", lastName: email, email, locale: "en" },
  });
  await prisma.membership.create({
    data: scopedData(centerId, {
      userId: user.id,
      role: "TEACHER",
      firstName: "T",
      lastName: email,
      email,
      joinedAt: new Date(),
    }),
  });
  return user;
}

async function makeStudent(centerId: string, code: string) {
  const user = await prisma.user.create({
    data: { firstName: "S", lastName: code, locale: "en" },
  });
  const profile = await prisma.studentProfile.create({
    data: scopedData(centerId, {
      userId: user.id,
      studentCode: code,
      firstName: "S",
      lastName: code,
    }),
  });
  return { user, profile };
}

async function makeSession(
  centerId: string,
  classGroupId: string,
  teacherId: string,
  priceSnapshot: number,
  date: Date,
) {
  return prisma.session.create({
    data: scopedData(centerId, {
      classGroupId,
      teacherId,
      date,
      startTime: "16:00",
      endTime: "18:00",
      priceSnapshot,
    }),
  });
}

function checkPureSplitShare() {
  console.log("Pure share-split primitive (lib/money.ts)");

  const fixed = splitShare(12_000, "FIXED", 1_500); // 120 EGP session, 15 EGP fixed cut
  check(
    "FIXED 15 EGP on a 120 EGP session: center=15 EGP, teacher=105 EGP",
    fixed.centerShare === 1_500 && fixed.teacherShare === 10_500,
    JSON.stringify(fixed),
  );

  const percentage = splitShare(12_000, "PERCENTAGE", 15); // 120 EGP session, 15%
  check(
    "PERCENTAGE 15% on a 120 EGP session: center=18 EGP, teacher=102 EGP",
    percentage.centerShare === 1_800 && percentage.teacherShare === 10_200,
    JSON.stringify(percentage),
  );

  const rounded = splitShare(999, "PERCENTAGE", 15); // 999 * 0.15 = 149.85
  check(
    "PERCENTAGE rounds to the nearest piastre",
    rounded.centerShare === 150,
    JSON.stringify(rounded),
  );
}

async function main() {
  await cleanup();
  checkPureSplitShare();

  console.log("\nDatabase-backed checks");

  const centerA = await prisma.center.create({
    data: { slug: SLUG_A, name: "Payments A", organization: { create: { name: "Payments A" } } },
  });
  const centerB = await prisma.center.create({
    data: { slug: SLUG_B, name: "Payments B", organization: { create: { name: "Payments B" } } },
  });

  // R1: methods are per-centre rows now (fixture shape only — the assertions
  // below are unchanged). `check:payment-methods` covers the method rules.
  const [cashA, instapayA, walletA, cashB] = await Promise.all([
    prisma.centerPaymentMethod.create({ data: { centerId: centerA.id, name: "Cash" } }),
    prisma.centerPaymentMethod.create({ data: { centerId: centerA.id, name: "InstaPay" } }),
    prisma.centerPaymentMethod.create({ data: { centerId: centerA.id, name: "Wallet" } }),
    prisma.centerPaymentMethod.create({ data: { centerId: centerB.id, name: "Cash" } }),
  ]);

  const teacherA = await makeTeacher(centerA.id, "payments-check-teacher-a@kayedu.test");
  const actorId = teacherA.id; // stands in for a recording staff member's userId

  // Global catalog rows (M13) — no centerId; ClassGroup references them directly.
  const subjectA = await prisma.catalogSubject.create({
    data: { nameAr: "Payments-Check Math", nameEn: "Payments-Check Math" },
  });
  const gradeA = await prisma.catalogGrade.create({
    data: { nameAr: "Payments-Check Grade 10", nameEn: "Payments-Check Grade 10" },
  });

  const PRICE = 12_000; // 120 EGP

  // ── 1. FIXED vs PERCENTAGE, both correct on a 120 EGP session ───────────
  const classFixed = await prisma.classGroup.create({
    data: scopedData(centerA.id, {
      startDate: new Date("2026-01-01"), endDate: new Date("2027-12-31"), // R4 fixture shape: a class period is required
      teacherId: teacherA.id,
      subjectId: subjectA.id,
      gradeId: gradeA.id,
      price: PRICE,
      centerShareType: "FIXED",
      centerShareValue: 1_500, // 15 EGP
    }),
  });
  const classPercentage = await prisma.classGroup.create({
    data: scopedData(centerA.id, {
      startDate: new Date("2026-01-01"), endDate: new Date("2027-12-31"), // R4 fixture shape: a class period is required
      teacherId: teacherA.id,
      subjectId: subjectA.id,
      gradeId: gradeA.id,
      price: PRICE,
      centerShareType: "PERCENTAGE",
      centerShareValue: 15,
    }),
  });

  const student1 = await makeStudent(centerA.id, "P001");

  const sessionFixed = await makeSession(
    centerA.id,
    classFixed.id,
    teacherA.id,
    PRICE,
    new Date("2026-02-02T00:00:00Z"),
  );
  const attendeeFixed = await createAttendance(prisma, {
    centerId: centerA.id,
    sessionId: sessionFixed.id,
    studentProfileId: student1.profile.id,
    enrollmentId: null,
    isDropIn: true,
    recordedBy: actorId,
  }, { historicalBackfill: true, status: "PRESENT" });
  const paymentFixedResult = await prisma.$transaction((tx) =>
    recordPayment(tx, centerA.id, attendeeFixed.id, cashA.id, actorId, { historicalBackfill: true }),
  );
  check(
    "FIXED class: recordPayment freezes centerShareSnapshot=15 EGP, teacherShareSnapshot=105 EGP",
    paymentFixedResult.ok &&
      paymentFixedResult.payment.centerShareSnapshot === 1_500 &&
      paymentFixedResult.payment.teacherShareSnapshot === 10_500,
    JSON.stringify(paymentFixedResult),
  );

  const sessionPercentage = await makeSession(
    centerA.id,
    classPercentage.id,
    teacherA.id,
    PRICE,
    new Date("2026-02-02T00:00:00Z"),
  );
  const attendeePercentage = await createAttendance(prisma, {
    centerId: centerA.id,
    sessionId: sessionPercentage.id,
    studentProfileId: student1.profile.id,
    enrollmentId: null,
    isDropIn: true,
    recordedBy: actorId,
  }, { historicalBackfill: true, status: "PRESENT" });
  const paymentPercentageResult = await prisma.$transaction((tx) =>
    recordPayment(tx, centerA.id, attendeePercentage.id, cashA.id, actorId, { historicalBackfill: true }),
  );
  check(
    "PERCENTAGE class: recordPayment freezes centerShareSnapshot=18 EGP, teacherShareSnapshot=102 EGP",
    paymentPercentageResult.ok &&
      paymentPercentageResult.payment.centerShareSnapshot === 1_800 &&
      paymentPercentageResult.payment.teacherShareSnapshot === 10_200,
    JSON.stringify(paymentPercentageResult),
  );

  // ── 2. Snapshot immutability after a later config change ────────────────
  if (!paymentFixedResult.ok) throw new Error("paymentFixedResult was not ok");
  await prisma.classGroup.update({
    where: { id: classFixed.id },
    data: { centerShareValue: 3_000 }, // the center raises its fixed cut to 30 EGP
  });

  const reloadedOldPayment = await prisma.payment.findUniqueOrThrow({
    where: { id: paymentFixedResult.payment.id },
  });
  check(
    "An already-recorded payment keeps its old centerShareSnapshot after the class's cut changes",
    reloadedOldPayment.centerShareSnapshot === 1_500 && reloadedOldPayment.teacherShareSnapshot === 10_500,
    JSON.stringify(reloadedOldPayment),
  );

  const student2 = await makeStudent(centerA.id, "P002");
  const sessionFixedAfterChange = await makeSession(
    centerA.id,
    classFixed.id,
    teacherA.id,
    PRICE,
    new Date("2026-02-09T00:00:00Z"),
  );
  const attendeeAfterChange = await createAttendance(prisma, {
    centerId: centerA.id,
    sessionId: sessionFixedAfterChange.id,
    studentProfileId: student2.profile.id,
    enrollmentId: null,
    isDropIn: true,
    recordedBy: actorId,
  }, { historicalBackfill: true, status: "PRESENT" });
  const paymentAfterChange = await prisma.$transaction((tx) =>
    recordPayment(tx, centerA.id, attendeeAfterChange.id, cashA.id, actorId, { historicalBackfill: true }),
  );
  check(
    "A new payment recorded after the config change uses the new cut (30 EGP)",
    paymentAfterChange.ok && paymentAfterChange.payment.centerShareSnapshot === 3_000,
    JSON.stringify(paymentAfterChange),
  );

  // ── 3. Drop-in: attendance + payment recorded, no Enrollment created ────
  const enrollmentCountForStudent1 = await prisma.enrollment.count({
    where: scopedWhere(centerA.id, {
      studentProfileId: student1.profile.id,
      classGroupId: { in: [classFixed.id, classPercentage.id] },
    }),
  });
  check(
    "A drop-in attendee has zero Enrollment rows for the class they attended",
    enrollmentCountForStudent1 === 0,
    `found ${enrollmentCountForStudent1}`,
  );
  check(
    "The drop-in's SessionAttendee is flagged isDropIn with no enrollmentId",
    attendeeFixed.isDropIn === true && attendeeFixed.enrollmentId === null,
  );
  check(
    "The drop-in still gets attendance recorded",
    attendeeFixed.attendanceStatus === "PRESENT",
  );
  check(
    "The drop-in still gets a payment recorded (no enrollment required)",
    paymentFixedResult.ok,
  );

  // ── 4. Attempting a second active payment for the same attendee fails ───
  const secondAttempt = await prisma.$transaction((tx) =>
    recordPayment(tx, centerA.id, attendeeFixed.id, instapayA.id, actorId, { historicalBackfill: true }),
  );
  check(
    "recordPayment refuses a second active payment for the same attendee",
    !secondAttempt.ok && secondAttempt.error === "alreadyPaid",
    JSON.stringify(secondAttempt),
  );

  // ── 5. Void-then-recreate leaves history intact ──────────────────────────
  const voidResult = await prisma.$transaction((tx) =>
    voidPayment(tx, centerA.id, paymentFixedResult.payment.id, "Paid by mistake", actorId, { historicalBackfill: true }),
  );
  check(
    "voidPayment marks the row voided without touching its money fields",
    voidResult.ok &&
      voidResult.payment.voided === true &&
      voidResult.payment.voidReason === "Paid by mistake" &&
      voidResult.payment.voidedBy === actorId &&
      voidResult.payment.amount === PRICE &&
      voidResult.payment.centerShareSnapshot === 1_500,
    JSON.stringify(voidResult),
  );

  const recreated = await prisma.$transaction((tx) =>
    recordPayment(tx, centerA.id, attendeeFixed.id, walletA.id, actorId, { historicalBackfill: true }),
  );
  check(
    "A corrected payment can be recorded for the same attendee once the old one is voided",
    recreated.ok && !recreated.payment.voided,
    JSON.stringify(recreated),
  );

  const historyForAttendee = await prisma.payment.findMany({
    where: scopedWhere(centerA.id, { sessionAttendeeId: attendeeFixed.id }),
    orderBy: { recordedAt: "asc" },
  });
  check(
    "The void did not delete the original row — both payments exist for that attendee",
    historyForAttendee.length === 2,
    `found ${historyForAttendee.length}`,
  );
  check(
    "The original (voided) row still has its original snapshot",
    historyForAttendee[0].voided === true && historyForAttendee[0].centerShareSnapshot === 1_500,
  );
  check(
    "Exactly one of the two rows is active (non-voided)",
    historyForAttendee.filter((row) => !row.voided).length === 1,
  );

  const doubleVoid = await prisma.$transaction((tx) =>
    voidPayment(tx, centerA.id, paymentFixedResult.payment.id, "again", actorId, { historicalBackfill: true }),
  );
  check(
    "Voiding an already-voided payment is refused, not silently repeated",
    !doubleVoid.ok && doubleVoid.error === "alreadyVoided",
  );

  // ── 6. Attendance-status gating: only PRESENT/LATE are payable ──────────
  const student3 = await makeStudent(centerA.id, "P003");
  const sessionAbsentPay = await makeSession(
    centerA.id,
    classFixed.id,
    teacherA.id,
    PRICE,
    new Date("2026-02-16T00:00:00Z"),
  );
  const absentAttendee = await createAttendance(prisma, {
    centerId: centerA.id,
    sessionId: sessionAbsentPay.id,
    studentProfileId: student3.profile.id,
    enrollmentId: null,
    isDropIn: false,
    recordedBy: actorId,
  }, { historicalBackfill: true, status: "ABSENT" });
  const absentPaymentAttempt = await prisma.$transaction((tx) =>
    recordPayment(tx, centerA.id, absentAttendee.id, cashA.id, actorId, { historicalBackfill: true }),
  );
  check(
    "\"Attend = pay, or not counted\": an ABSENT attendee cannot have a payment recorded",
    !absentPaymentAttempt.ok && absentPaymentAttempt.error === "attendanceNotPayable",
    JSON.stringify(absentPaymentAttempt),
  );

  // ── 7. Consecutive-absence counting (spec §7 acceptance criterion 13) ───
  const studentAbsentee = await makeStudent(centerA.id, "P004");
  const absenceDates = [
    new Date("2026-03-02T00:00:00Z"),
    new Date("2026-03-09T00:00:00Z"),
    new Date("2026-03-16T00:00:00Z"),
  ];
  let lastSession;
  for (const date of absenceDates) {
    const session = await makeSession(centerA.id, classFixed.id, teacherA.id, PRICE, date);
    await createAttendance(prisma, {
      centerId: centerA.id,
      sessionId: session.id,
      studentProfileId: studentAbsentee.profile.id,
      enrollmentId: null,
      isDropIn: false,
      recordedBy: actorId,
    }, { historicalBackfill: true, status: "ABSENT" });
    lastSession = session;
  }
  const threeInARow = await consecutiveAbsenceCount(
    prisma,
    centerA.id,
    classFixed.id,
    studentAbsentee.profile.id,
    lastSession!.date,
  );
  check(
    "Marking a student absent 3 sessions in a row counts as 3",
    threeInARow === 3,
    `got ${threeInARow}`,
  );

  const presentDate = new Date("2026-03-23T00:00:00Z");
  const presentSession = await makeSession(centerA.id, classFixed.id, teacherA.id, PRICE, presentDate);
  await createAttendance(prisma, {
    centerId: centerA.id,
    sessionId: presentSession.id,
    studentProfileId: studentAbsentee.profile.id,
    enrollmentId: null,
    isDropIn: false,
    recordedBy: actorId,
  }, { historicalBackfill: true, status: "PRESENT" });
  const resetToZero = await consecutiveAbsenceCount(
    prisma,
    centerA.id,
    classFixed.id,
    studentAbsentee.profile.id,
    presentDate,
  );
  check("A PRESENT mark resets the consecutive-absence streak to 0", resetToZero === 0);

  const nextAbsentDate = new Date("2026-03-30T00:00:00Z");
  const nextAbsentSession = await makeSession(
    centerA.id,
    classFixed.id,
    teacherA.id,
    PRICE,
    nextAbsentDate,
  );
  await createAttendance(prisma, {
    centerId: centerA.id,
    sessionId: nextAbsentSession.id,
    studentProfileId: studentAbsentee.profile.id,
    enrollmentId: null,
    isDropIn: false,
    recordedBy: actorId,
  }, { historicalBackfill: true, status: "ABSENT" });
  const startsOverAtOne = await consecutiveAbsenceCount(
    prisma,
    centerA.id,
    classFixed.id,
    studentAbsentee.profile.id,
    nextAbsentDate,
  );
  check(
    "A new absence after a present streaks from 1, not 4",
    startsOverAtOne === 1,
    `got ${startsOverAtOne}`,
  );

  // ── 8. Attendance correction is audited (spec §7 acceptance criterion 8) ─
  // `updateAttendanceStatus` itself only changes the row (`lib/db/attendance.ts`
  // deliberately has no audit call of its own — see its module comment); the
  // Server Action (`setAttendanceAction`) is what writes the AuditLog row
  // right after, exactly like `approvals-check.ts`'s audit assertion. This
  // reproduces that same write and checks its shape and center scoping.
  const beforeCorrectionStatus = await prisma.sessionAttendee.findFirst({
    where: { centerId: centerA.id, sessionId: nextAbsentSession.id, studentProfileId: studentAbsentee.profile.id },
  });
  check("A roster row exists to correct", beforeCorrectionStatus !== null);
  const corrected = await updateAttendanceStatus(prisma, beforeCorrectionStatus!, "PRESENT", actorId, { historicalBackfill: true });
  check(
    "attendance.correct changes the recorded status",
    corrected.attendanceStatus === "PRESENT",
  );
  const correctionAuditRow = await prisma.auditLog.create({
    data: {
      centerId: centerA.id,
      actorUserId: actorId,
      action: "attendance.correct",
      entityType: "SessionAttendee",
      entityId: corrected.id,
      before: { attendanceStatus: "ABSENT" },
      after: { attendanceStatus: "PRESENT" },
    },
  });
  check(
    "The attendance.correct AuditLog row is scoped to the acting center with the expected shape",
    correctionAuditRow.centerId === centerA.id &&
      correctionAuditRow.action === "attendance.correct" &&
      correctionAuditRow.entityType === "SessionAttendee" &&
      correctionAuditRow.entityId === corrected.id,
  );
  const correctionAuditInCenterB = await prisma.auditLog.findMany({
    where: { centerId: centerB.id, entityId: corrected.id },
  });
  check(
    "Center B's audit log never sees Center A's attendance correction",
    correctionAuditInCenterB.length === 0,
  );

  // ── 9. Cross-center isolation on Payment/SessionAttendee ────────────────
  check(
    "Center B cannot resolve Center A's SessionAttendee by id",
    (await scopedFindById(prisma.sessionAttendee, centerB.id, attendeeFixed.id)) === null,
  );
  check(
    "Center B cannot resolve Center A's Payment by id",
    (await scopedFindById(prisma.payment, centerB.id, recreated.ok ? recreated.payment.id : "")) === null,
  );
  const crossCenterPaymentAttempt = await prisma.$transaction((tx) =>
    recordPayment(tx, centerB.id, attendeePercentage.id, cashB.id, actorId, { historicalBackfill: true }),
  );
  check(
    "Center B cannot record a payment against Center A's SessionAttendee",
    !crossCenterPaymentAttempt.ok && crossCenterPaymentAttempt.error === "notFound",
    JSON.stringify(crossCenterPaymentAttempt),
  );
  const crossCenterVoidAttempt = await prisma.$transaction((tx) =>
    voidPayment(tx, centerB.id, paymentPercentageResult.ok ? paymentPercentageResult.payment.id : "", "x", actorId, { historicalBackfill: true }),
  );
  check(
    "Center B cannot void Center A's Payment",
    !crossCenterVoidAttempt.ok && crossCenterVoidAttempt.error === "notFound",
    JSON.stringify(crossCenterVoidAttempt),
  );
  const paymentsInB = await prisma.payment.findMany({ where: scopedWhere(centerB.id) });
  check("A scoped payment list for Center B contains none of Center A's payments", paymentsInB.length === 0);

  // Y11 — the discount block (below). Everything above is unchanged.
  checkPureDiscounts();
  await checkDiscounts({
    centerId: centerA.id,
    otherCenterId: centerB.id,
    methodId: cashA.id,
    teacherId: teacherA.id,
    actorId,
    subjectId: subjectA.id,
    gradeId: gradeA.id,
  });

  // Z5 — the percent split (below). Everything above is unchanged.
  checkPurePercentSplit();
  await checkPercentSplit({
    centerId: centerA.id,
    otherCenterId: centerB.id,
    methodId: cashA.id,
    teacherId: teacherA.id,
    actorId,
    subjectId: subjectA.id,
    gradeId: gradeA.id,
  });

  // AA6 — a new branch cut re-records what was paid (below). Everything above is unchanged.
  await cutResplitCases(prisma, check);
  await correctPaymentCases(prisma, check);

  // AA7 — what the one-page receipt says happened.
  receiptShortPureCases(check);

  // BUG1 — "Physics booklet (3)", once.
  purchaseLinePureCases(check);
}

// ── Y11 (D-Y11) — discounts ─────────────────────────────────────────────────
//
// Added by Y11; every assertion above is untouched (undiscounted payments read
// exactly as before). Pure `discountedSplit` first, then the real writers:
// each bearer, the refusals, the CHECKs, a refund of a discounted payment,
// the session-wide default with a per-student override, the stamp, frozen
// after the session discount changes, the audit rows and the receipt.

function checkPureDiscounts() {
  console.log("\nDiscounts — pure (lib/money.ts discountedSplit)");
  // 120 EGP, 25 % cut: base centre 30 EGP, base teacher 90 EGP.
  const none = discountedSplit(12_000, "PERCENTAGE", 25, null);
  const base = splitShare(12_000, "PERCENTAGE", 25);
  check(
    "No discount is exactly splitShare on the full price",
    none.ok && none.split.centerShare === base.centerShare && none.split.teacherShare === base.teacherShare &&
      none.split.amount === 12_000 && none.split.discount === 0,
    JSON.stringify(none),
  );
  const branch = discountedSplit(12_000, "PERCENTAGE", 25, { kind: "PERCENT", value: 10, bearer: "BRANCH" });
  check(
    "Branch bears 10 %: D=12, centre 30−12=18, teacher 90, collected 108 EGP",
    branch.ok && branch.split.discount === 1_200 && branch.split.centerShare === 1_800 &&
      branch.split.teacherShare === 9_000 && branch.split.amount === 10_800 &&
      branch.split.centerPart === 1_200 && branch.split.teacherPart === 0,
    JSON.stringify(branch),
  );
  const teacher = discountedSplit(12_000, "PERCENTAGE", 25, { kind: "FIXED", value: 2_000, bearer: "TEACHER" });
  check(
    "Teacher bears 20 EGP: centre 30, teacher 70, collected 100 EGP",
    teacher.ok && teacher.split.centerShare === 3_000 && teacher.split.teacherShare === 7_000 &&
      teacher.split.amount === 10_000 && teacher.split.teacherPart === 2_000,
    JSON.stringify(teacher),
  );
  const split = discountedSplit(12_000, "PERCENTAGE", 25, { kind: "FIXED", value: 3_000, bearer: "SPLIT", branchPart: 1_000 });
  check(
    "Split 30 EGP (branch 10): centre 20, teacher 70, collected 90 EGP",
    split.ok && split.split.centerShare === 2_000 && split.split.teacherShare === 7_000 &&
      split.split.amount === 9_000 && split.split.centerPart === 1_000 && split.split.teacherPart === 2_000,
    JSON.stringify(split),
  );
  const every = [branch, teacher, split].every(
    (r) => r.ok && r.split.centerShare + r.split.teacherShare === r.split.amount && r.split.amount === 12_000 - r.split.discount,
  );
  check("centerShare + teacherShare = amount = P − D for every bearer", every);
  const exceeds = discountedSplit(12_000, "PERCENTAGE", 25, { kind: "FIXED", value: 3_500, bearer: "BRANCH" });
  check("A part larger than its side's base share is refused (discountExceedsShare), never clamped", !exceeds.ok && exceeds.error === "discountExceedsShare", JSON.stringify(exceeds));
  const allTeacher = discountedSplit(12_000, "PERCENTAGE", 25, { kind: "PERCENT", value: 100, bearer: "TEACHER" });
  check("100 % borne by the teacher alone exceeds the teacher's 90 EGP: refused", !allTeacher.ok && allTeacher.error === "discountExceedsShare");
  const overPrice = discountedSplit(12_000, "PERCENTAGE", 25, { kind: "FIXED", value: 12_001, bearer: "SPLIT", branchPart: 0 });
  check("A discount above the price is refused (discountExceedsPrice)", !overPrice.ok && overPrice.error === "discountExceedsPrice");
  const badSplit = discountedSplit(12_000, "PERCENTAGE", 25, { kind: "FIXED", value: 3_000, bearer: "SPLIT", branchPart: 4_000 });
  check("A branch part above the discount is refused (invalidSplit)", !badSplit.ok && badSplit.error === "invalidSplit");
  const zero = discountedSplit(12_000, "PERCENTAGE", 25, { kind: "PERCENT", value: 0, bearer: "BRANCH" });
  const over = discountedSplit(12_000, "PERCENTAGE", 25, { kind: "PERCENT", value: 101, bearer: "BRANCH" });
  const freeSession = discountedSplit(0, "PERCENTAGE", 25, { kind: "PERCENT", value: 10, bearer: "BRANCH" });
  check(
    "0 %, 101 % and a discount on a free session are refused (invalidDiscount)",
    !zero.ok && zero.error === "invalidDiscount" && !over.ok && over.error === "invalidDiscount" &&
      !freeSession.ok && freeSession.error === "invalidDiscount",
  );
  const rounded = discountedSplit(999, "PERCENTAGE", 0, { kind: "PERCENT", value: 15, bearer: "TEACHER" });
  check("A percent discount rounds to the nearest piastre (15 % of 9.99 = 1.50)", rounded.ok && rounded.split.discount === 150, JSON.stringify(rounded));
}

type DiscountFixtures = {
  centerId: string;
  otherCenterId: string;
  methodId: string;
  teacherId: string;
  actorId: string;
  subjectId: string;
  gradeId: string;
};

async function checkDiscounts(fx: DiscountFixtures) {
  console.log("\nDiscounts — the ledger (lib/db/payments.ts, lib/db/discounts.ts)");
  const PRICE = 12_000;
  const discountClass = await prisma.classGroup.create({
    data: scopedData(fx.centerId, {
      startDate: new Date("2026-01-01"), endDate: new Date("2027-12-31"),
      teacherId: fx.teacherId,
      subjectId: fx.subjectId,
      gradeId: fx.gradeId,
      price: PRICE,
      centerShareType: "PERCENTAGE",
      centerShareValue: 25,
    }),
  });
  let code = 100;
  const attendeeIn = async (sessionId: string) => {
    code += 1;
    const student = await makeStudent(fx.centerId, `PD${code}`);
    return createAttendance(prisma, {
      centerId: fx.centerId,
      sessionId,
      studentProfileId: student.profile.id,
      enrollmentId: null,
      isDropIn: true,
      recordedBy: fx.actorId,
    }, { historicalBackfill: true, status: "PRESENT" });
  };
  const pay = (attendeeId: string, discount?: PaymentDiscountChoice) =>
    prisma.$transaction((tx) =>
      recordPayment(tx, fx.centerId, attendeeId, fx.methodId, fx.actorId, { historicalBackfill: true, discount }),
    );

  // ── Each bearer, through the one writer ──
  const sessionOne = await makeSession(fx.centerId, discountClass.id, fx.teacherId, PRICE, new Date("2026-03-02T00:00:00Z"));
  const branchPaid = await pay((await attendeeIn(sessionOne.id)).id, {
    mode: "custom",
    input: { kind: "PERCENT", value: 10, bearer: "BRANCH" },
    reason: "Sibling discount",
  });
  check(
    "Branch bears: price 120 frozen, collected 108, centre 18, teacher 90, parts 12/0, kind/value/source/reason as entered",
    branchPaid.ok && branchPaid.payment.priceSnapshot === 12_000 && branchPaid.payment.amount === 10_800 &&
      branchPaid.payment.centerShareSnapshot === 1_800 && branchPaid.payment.teacherShareSnapshot === 9_000 &&
      branchPaid.payment.discountSnapshot === 1_200 && branchPaid.payment.discountCenterPartSnapshot === 1_200 &&
      branchPaid.payment.discountTeacherPartSnapshot === 0 && branchPaid.payment.discountKind === "PERCENT" &&
      branchPaid.payment.discountValue === 10 && branchPaid.payment.discountSource === "STUDENT" &&
      branchPaid.payment.discountReason === "Sibling discount",
    JSON.stringify(branchPaid),
  );
  const teacherPaid = await pay((await attendeeIn(sessionOne.id)).id, {
    mode: "custom",
    input: { kind: "FIXED", value: 2_000, bearer: "TEACHER" },
    reason: "Teacher's own student",
  });
  check(
    "Teacher bears 20 EGP: collected 100, centre 30, teacher 70",
    teacherPaid.ok && teacherPaid.payment.amount === 10_000 && teacherPaid.payment.centerShareSnapshot === 3_000 &&
      teacherPaid.payment.teacherShareSnapshot === 7_000 && teacherPaid.payment.discountTeacherPartSnapshot === 2_000 &&
      teacherPaid.payment.discountKind === "FIXED" && teacherPaid.payment.discountValue === 2_000,
    JSON.stringify(teacherPaid),
  );
  const splitPaid = await pay((await attendeeIn(sessionOne.id)).id, {
    mode: "custom",
    input: { kind: "FIXED", value: 3_000, bearer: "SPLIT", branchPart: 1_000 },
    reason: "Hardship",
  });
  check(
    "Split 30 EGP, branch 10: collected 90, centre 20, teacher 70, parts 10/20",
    splitPaid.ok && splitPaid.payment.amount === 9_000 && splitPaid.payment.centerShareSnapshot === 2_000 &&
      splitPaid.payment.teacherShareSnapshot === 7_000 && splitPaid.payment.discountCenterPartSnapshot === 1_000 &&
      splitPaid.payment.discountTeacherPartSnapshot === 2_000,
    JSON.stringify(splitPaid),
  );

  // ── Refusals write nothing ──
  const refusedAttendee = await attendeeIn(sessionOne.id);
  const refused = await pay(refusedAttendee.id, {
    mode: "custom",
    input: { kind: "FIXED", value: 3_500, bearer: "BRANCH" },
    reason: "Too much for the branch",
  });
  const refusedRows = await prisma.payment.count({ where: { sessionAttendeeId: refusedAttendee.id } });
  check(
    "A discount larger than the bearer's share is refused (discountExceedsShare) and writes no payment",
    !refused.ok && refused.error === "discountExceedsShare" && refusedRows === 0,
    JSON.stringify(refused),
  );
  const noReason = await pay(refusedAttendee.id, {
    mode: "custom",
    input: { kind: "PERCENT", value: 5, bearer: "BRANCH" },
    reason: "   ",
  });
  check("A discount without a reason is refused", !noReason.ok && noReason.error === "invalidDiscount", JSON.stringify(noReason));

  // ── The CHECKs: the database refuses an inconsistent row itself ──
  if (!branchPaid.ok) throw new Error("branchPaid was not ok");
  const probeSession = await makeSession(fx.centerId, discountClass.id, fx.teacherId, PRICE, new Date("2026-03-03T00:00:00Z"));
  const probeAttendee = await attendeeIn(probeSession.id);
  // Voided rows, so only a CHECK (never the one-active-payment index) can refuse them.
  const probe = (data: Partial<Prisma.PaymentUncheckedCreateInput>) =>
    prisma.payment
      .create({
        data: {
          centerId: fx.centerId, sessionId: probeSession.id, teacherId: fx.teacherId,
          sessionAttendeeId: probeAttendee.id, studentProfileId: probeAttendee.studentProfileId!,
          paymentMethodId: fx.methodId, methodLabelSnapshot: "Cash", recordedBy: fx.actorId,
          voided: true, voidReason: "probe", voidedAt: new Date(), voidedBy: fx.actorId,
          amount: 10_800, priceSnapshot: 12_000, centerShareSnapshot: 1_800, teacherShareSnapshot: 9_000,
          discountSnapshot: 1_200, discountCenterPartSnapshot: 1_200, discountTeacherPartSnapshot: 0,
          discountKind: "PERCENT", discountValue: 10, discountSource: "STUDENT", discountReason: "probe",
          ...data,
        },
      })
      .then(() => "accepted" as const, () => "refused" as const);
  check("Control: a consistent discounted row is accepted", (await probe({})) === "accepted");
  check("CHECK: shares not summing to amount are refused", (await probe({ teacherShareSnapshot: 9_100 })) === "refused");
  check("CHECK: amount other than price − discount is refused", (await probe({ amount: 12_000, teacherShareSnapshot: 10_200 })) === "refused");
  check("CHECK: parts not summing to the discount are refused", (await probe({ discountTeacherPartSnapshot: 100 })) === "refused");
  check(
    "CHECK: a negative part is refused",
    (await probe({ discountCenterPartSnapshot: 1_300, discountTeacherPartSnapshot: -100 })) === "refused",
  );
  check(
    "CHECK: a discount without its kind, value, source and reason is refused",
    (await probe({ discountReason: null })) === "refused",
  );
  check(
    "CHECK: an undiscounted row carrying discount fields is refused",
    (await probe({
      amount: 12_000, centerShareSnapshot: 3_000, teacherShareSnapshot: 9_000,
      discountSnapshot: 0, discountCenterPartSnapshot: 0, discountTeacherPartSnapshot: 0,
    })) === "refused",
  );

  // ── A refund reverses exactly what was collected (P − D) ──
  const refund = await prisma.$transaction((tx) =>
    refundPayment(tx, fx.centerId, branchPaid.payment.id, "Left early", fx.actorId, { historicalBackfill: true }),
  );
  check(
    "Refunding a discounted payment reverses amount 108, centre 18, teacher 90 — the frozen snapshots",
    refund.ok && refund.refund.amount === 10_800 && refund.refund.centerShareReversed === 1_800 &&
      refund.refund.teacherShareReversed === 9_000,
    JSON.stringify(refund),
  );

  // ── The receipt reconciles from the snapshots ──
  const receipt = await sessionReceiptTotals(prisma, fx.centerId, sessionOne.id);
  // AA7 OLD → NEW (given, D-AA7-1): discounts given are over payments neither
  // voided nor refunded — was branch 22 / teacher 40 over three, the refunded
  // one's 12 included.
  check(
    "Receipt: discounts branch 10 / teacher 40 over two payments (the refunded one's is not given), refunded 108, collected 190",
    receipt.discountCenter === 1_000 && receipt.discountTeacher === 4_000 && receipt.discountCount === 2 &&
      receipt.refundedAmount === 10_800 && receipt.collected === 19_000 &&
      receipt.centerShare + receipt.teacherShare === receipt.collected,
    JSON.stringify(receipt),
  );
  // AA7 (D-AA7-1), OLD → NEW approved at AA13 (item 8): was gross 360, less refunds too.
  check(
    "Receipt: gross 240 (the refunded payment's price is out with it), and gross − discounts = collected",
    receipt.gross === 24_000 && receipt.gross - receipt.discountCenter - receipt.discountTeacher === receipt.collected,
    JSON.stringify(receipt),
  );
  const lines = await sessionReceiptLines(prisma, fx.centerId, sessionOne.id);
  check(
    "Receipt lines: each discounted payment with price, discount, parts and collected (the refunded one marked)",
    lines.discounts.length === 3 &&
      lines.discounts.every((line) => line.price - line.discount === line.amount && line.centerPart + line.teacherPart === line.discount) &&
      lines.discounts.filter((line) => line.refunded).length === 1,
    JSON.stringify(lines.discounts),
  );

  // ── Session-wide discount: default, override, removal, stamp ──
  const sessionTwo = await makeSession(fx.centerId, discountClass.id, fx.teacherId, PRICE, new Date("2026-03-09T00:00:00Z"));
  const set = await setSessionDiscount(
    prisma, fx.centerId, sessionTwo.id,
    { input: { kind: "PERCENT", value: 20, bearer: "BRANCH" }, reason: "Exam week" },
    fx.actorId, { historicalBackfill: true },
  );
  check("A session-wide discount is set (20 %, branch bears)", set.ok && set.changed && set.session.discountValue === 20 && set.session.discountSetAt !== null, JSON.stringify(set));
  if (!set.ok) throw new Error("setSessionDiscount failed");
  const stamp = sessionDiscountStamp(set.session);

  const defaultPaid = await pay((await attendeeIn(sessionTwo.id)).id);
  check(
    "A payment with no choice takes the session's discount: source SESSION, D 24, centre 6, teacher 90, the session's reason",
    defaultPaid.ok && defaultPaid.payment.discountSource === "SESSION" && defaultPaid.payment.discountSnapshot === 2_400 &&
      defaultPaid.payment.centerShareSnapshot === 600 && defaultPaid.payment.teacherShareSnapshot === 9_000 &&
      defaultPaid.payment.discountReason === "Exam week",
    JSON.stringify(defaultPaid),
  );
  const stampedPaid = await pay((await attendeeIn(sessionTwo.id)).id, { mode: "session", stamp });
  check("A pre-filled payment with the current stamp is recorded with it", stampedPaid.ok && stampedPaid.payment.discountSnapshot === 2_400);
  const staleAttendee = await attendeeIn(sessionTwo.id);
  const stale = await pay(staleAttendee.id, { mode: "session", stamp: "" });
  check(
    "A desk that saw no discount is refused (sessionDiscountChanged), nothing written",
    !stale.ok && stale.error === "sessionDiscountChanged" &&
      (await prisma.payment.count({ where: { sessionAttendeeId: staleAttendee.id } })) === 0,
    JSON.stringify(stale),
  );
  const overridden = await pay(staleAttendee.id, {
    mode: "custom",
    input: { kind: "FIXED", value: 1_000, bearer: "TEACHER" },
    reason: "Override for one student",
  });
  check(
    "Overridden for one student: their own discount, source STUDENT",
    overridden.ok && overridden.payment.discountSource === "STUDENT" && overridden.payment.discountSnapshot === 1_000 &&
      overridden.payment.discountTeacherPartSnapshot === 1_000,
    JSON.stringify(overridden),
  );
  const removed = await pay((await attendeeIn(sessionTwo.id)).id, { mode: "none" });
  check(
    "Removed for one student: full price, no discount fields",
    removed.ok && removed.payment.amount === PRICE && removed.payment.discountSnapshot === 0 &&
      removed.payment.discountKind === null && removed.payment.discountSource === null,
    JSON.stringify(removed),
  );

  // ── Frozen: changing or clearing the session discount touches no recorded payment ──
  if (!defaultPaid.ok) throw new Error("defaultPaid was not ok");
  const before = await prisma.payment.findUniqueOrThrow({ where: { id: defaultPaid.payment.id } });
  const changed = await setSessionDiscount(
    prisma, fx.centerId, sessionTwo.id,
    { input: { kind: "FIXED", value: 3_000, bearer: "TEACHER" }, reason: "Changed" },
    fx.actorId, { historicalBackfill: true },
  );
  const afterChange = await prisma.payment.findUniqueOrThrow({ where: { id: defaultPaid.payment.id } });
  const staleAfterChange = await pay((await attendeeIn(sessionTwo.id)).id, { mode: "session", stamp });
  const cleared = await setSessionDiscount(prisma, fx.centerId, sessionTwo.id, null, fx.actorId, { historicalBackfill: true });
  const afterClear = await prisma.payment.findUniqueOrThrow({ where: { id: defaultPaid.payment.id } });
  const sameMoney = (a: typeof before, b: typeof before) =>
    a.amount === b.amount && a.priceSnapshot === b.priceSnapshot && a.centerShareSnapshot === b.centerShareSnapshot &&
    a.teacherShareSnapshot === b.teacherShareSnapshot && a.discountSnapshot === b.discountSnapshot &&
    a.discountCenterPartSnapshot === b.discountCenterPartSnapshot && a.discountTeacherPartSnapshot === b.discountTeacherPartSnapshot;
  check(
    "Changing, then clearing, the session discount leaves a recorded payment's snapshots exactly as they were",
    changed.ok && cleared.ok && cleared.changed && sameMoney(before, afterChange) && sameMoney(before, afterClear),
  );
  check(
    "The old stamp is refused after a change (sessionDiscountChanged)",
    !staleAfterChange.ok && staleAfterChange.error === "sessionDiscountChanged",
  );
  const afterClearPaid = await pay((await attendeeIn(sessionTwo.id)).id);
  check("After the clear a new payment carries no discount", afterClearPaid.ok && afterClearPaid.payment.discountSnapshot === 0);
  const sessionShape = await setSessionDiscount(
    prisma, fx.centerId, sessionTwo.id,
    { input: { kind: "FIXED", value: 20_000, bearer: "BRANCH" }, reason: "More than the price" },
    fx.actorId, { historicalBackfill: true },
  );
  check("A session discount above the price is refused when set", !sessionShape.ok && sessionShape.error === "discountExceedsPrice");
  const crossCenter = await setSessionDiscount(
    prisma, fx.otherCenterId, sessionTwo.id,
    { input: { kind: "PERCENT", value: 10, bearer: "BRANCH" }, reason: "Other centre" },
    fx.actorId, { historicalBackfill: true },
  );
  check("Another centre cannot set this session's discount (notFound)", !crossCenter.ok && crossCenter.error === "notFound");

  // ── Audit: ids and amounts only, never the reason ──
  if (!splitPaid.ok) throw new Error("splitPaid was not ok");
  await prisma.$transaction((tx) => writePaymentRecordAudit(tx, fx.centerId, fx.actorId, splitPaid.payment));
  const discountRow = await prisma.auditLog.findFirst({
    where: { centerId: fx.centerId, action: "payment.discount", entityId: splitPaid.payment.id },
  });
  const after = (discountRow?.after ?? {}) as Record<string, unknown>;
  check(
    "payment.discount audit row: D, both parts and the kind, no reason",
    discountRow !== null && after.discountSnapshot === 3_000 && after.discountCenterPartSnapshot === 1_000 &&
      after.discountTeacherPartSnapshot === 2_000 && after.discountKind === "FIXED" &&
      !("discountReason" in after) && !("reason" in after),
    JSON.stringify(discountRow),
  );
  const sessionRows = await prisma.auditLog.findMany({
    where: { centerId: fx.centerId, entityId: sessionTwo.id, action: { startsWith: "session.discount." } },
  });
  check(
    "session.discount.set (twice) and session.discount.clear, none carrying the reason",
    sessionRows.filter((row) => row.action === "session.discount.set").length === 2 &&
      sessionRows.filter((row) => row.action === "session.discount.clear").length === 1 &&
      sessionRows.every((row) => !JSON.stringify(row.before ?? {}).includes("Exam week") && !JSON.stringify(row.after ?? {}).includes("Exam week")),
    JSON.stringify(sessionRows),
  );
  let refusedReasonInAudit = false;
  try {
    await prisma.$transaction((tx) =>
      writeAuditRow(tx, {
        centerId: fx.centerId, actorUserId: fx.actorId, action: "payment.discount",
        entityType: "Payment", entityId: splitPaid.payment.id, after: { discountReason: "text" },
      }),
    );
  } catch {
    refusedReasonInAudit = true;
  }
  check("An audit row carrying discountReason is refused (D-20)", refusedReasonInAudit);
}

// ── Z5 (D-Z05 item 1) — a Split entered as a percent of the discount ───────
//
// Added by Z5; every assertion above is untouched (a Split typed as an amount
// is Y11's, and still passes unchanged). centerPart = round(D × q / 100) —
// one rounding, piastres — teacherPart = D − centerPart; the exceeds-share
// refusal is the same. Then the real writers: a payment, the session-wide
// default, the CHECK, the audit rows.

function checkPurePercentSplit() {
  console.log("\nDiscounts — the percent split (lib/money.ts discountedSplit, Z5)");
  // 120 EGP, 25 % cut: base centre 30, base teacher 90. 20 % off: D = 24 EGP.
  const split = discountedSplit(12_000, "PERCENTAGE", 25, { kind: "PERCENT", value: 20, bearer: "SPLIT", branchPercent: 25 });
  check(
    "20 % off, branch bears 25 % of it: D 24, branch part 6, teacher part 18, centre 24, teacher 72, collected 96 EGP",
    split.ok && split.split.discount === 2_400 && split.split.centerPart === 600 && split.split.teacherPart === 1_800 &&
      split.split.centerShare === 2_400 && split.split.teacherShare === 7_200 && split.split.amount === 9_600 &&
      split.split.splitKind === "PERCENT" && split.split.splitValue === 25,
    JSON.stringify(split),
  );
  check(
    "Percent split: centerShare + teacherShare = amount = P − D, and the parts sum to D",
    split.ok && split.split.centerShare + split.split.teacherShare === split.split.amount &&
      split.split.amount === 12_000 - split.split.discount && split.split.centerPart + split.split.teacherPart === split.split.discount,
  );
  // One rounding, half up: 15 % of 9.99 = 1.50; 33 % of that = 0.495 → 0.50 (Math.round), teacher the rest 1.00.
  const rounded = discountedSplit(999, "PERCENTAGE", 50, { kind: "PERCENT", value: 15, bearer: "SPLIT", branchPercent: 33 });
  check(
    "Percent split rounds once, to the nearest piastre (33 % of 1.50 = 0.50, teacher 1.00)",
    rounded.ok && rounded.split.discount === 150 && rounded.split.centerPart === 50 && rounded.split.teacherPart === 100,
    JSON.stringify(rounded),
  );
  const half = discountedSplit(10, "PERCENTAGE", 50, { kind: "PERCENT", value: 10, bearer: "SPLIT", branchPercent: 50 });
  check(
    "A half piastre rounds up to the branch (50 % of 1 piastre = 1 / 0)",
    half.ok && half.split.discount === 1 && half.split.centerPart === 1 && half.split.teacherPart === 0,
    JSON.stringify(half),
  );
  const edges = [0, 100].map((q) =>
    discountedSplit(12_000, "PERCENTAGE", 50, { kind: "PERCENT", value: 10, bearer: "SPLIT", branchPercent: q }),
  );
  check(
    "0 % and 100 % are allowed: all teacher / all branch",
    edges[0].ok && edges[0].split.centerPart === 0 && edges[0].split.teacherPart === 1_200 &&
      edges[1].ok && edges[1].split.centerPart === 1_200 && edges[1].split.teacherPart === 0,
    JSON.stringify(edges),
  );
  const fixedByPercent = discountedSplit(12_000, "PERCENTAGE", 25, { kind: "FIXED", value: 3_000, bearer: "SPLIT", branchPercent: 40 });
  check(
    "An amount discount split by percent (the toggle): 30 EGP, branch 40 % = 12, teacher 18",
    fixedByPercent.ok && fixedByPercent.split.centerPart === 1_200 && fixedByPercent.split.teacherPart === 1_800 &&
      fixedByPercent.split.splitKind === "PERCENT",
    JSON.stringify(fixedByPercent),
  );
  const percentByAmount = discountedSplit(12_000, "PERCENTAGE", 25, { kind: "PERCENT", value: 20, bearer: "SPLIT", branchPart: 500 });
  check(
    "A percent discount split by amount (the toggle): branch 5, teacher 19, split kind AMOUNT",
    percentByAmount.ok && percentByAmount.split.centerPart === 500 && percentByAmount.split.teacherPart === 1_900 &&
      percentByAmount.split.splitKind === "AMOUNT" && percentByAmount.split.splitValue === 500,
    JSON.stringify(percentByAmount),
  );
  const exceedsBranch = discountedSplit(12_000, "PERCENTAGE", 25, { kind: "PERCENT", value: 50, bearer: "SPLIT", branchPercent: 75 });
  const exceedsTeacher = discountedSplit(12_000, "PERCENTAGE", 25, { kind: "PERCENT", value: 100, bearer: "SPLIT", branchPercent: 0 });
  check(
    "Percent split: a part above its side's base share is refused (discountExceedsShare), never clamped — both sides",
    !exceedsBranch.ok && exceedsBranch.error === "discountExceedsShare" &&
      !exceedsTeacher.ok && exceedsTeacher.error === "discountExceedsShare",
    JSON.stringify([exceedsBranch, exceedsTeacher]),
  );
  const invalid = [
    { branchPercent: 101 },
    { branchPercent: -1 },
    { branchPercent: 2.5 },
    { branchPercent: 25, branchPart: 500 },
    {},
  ].map((extra) => discountedSplit(12_000, "PERCENTAGE", 25, { kind: "PERCENT", value: 20, bearer: "SPLIT", ...extra }));
  check(
    "Percent split: 101, −1, 2.5, both a percent and an amount, or neither, are refused (invalidSplit)",
    invalid.every((result) => !result.ok && result.error === "invalidSplit"),
    JSON.stringify(invalid),
  );
  const branchOnly = discountedSplit(12_000, "PERCENTAGE", 25, { kind: "PERCENT", value: 10, bearer: "BRANCH" });
  check(
    "Branch / Teacher carry no split kind or value",
    branchOnly.ok && branchOnly.split.splitKind === null && branchOnly.split.splitValue === null,
  );
  const shown = split.ok ? discountPartPercents(split.split) : null;
  const shownAmount = percentByAmount.ok ? discountPartPercents(percentByAmount.split) : null;
  check(
    "The preview's percents: as entered for a percent split (25 / 75), rounded for an amount (21 / 79), always summing to 100",
    shown?.center === 25 && shown.teacher === 75 && shownAmount?.center === 21 && shownAmount.teacher === 79,
    JSON.stringify([shown, shownAmount]),
  );

  // The form parser: what staff typed → the input (no money math).
  const parsed = discountInputFrom({
    discountKind: "PERCENT", discountValue: "20", discountBearer: "SPLIT", discountSplitKind: "PERCENT", discountBranchPart: "٢٥",
  });
  const parsedLegacy = discountInputFrom({
    discountKind: "FIXED", discountValue: "30", discountBearer: "SPLIT", discountBranchPart: "10",
  });
  const parsedBad = discountInputFrom({
    discountKind: "PERCENT", discountValue: "20", discountBearer: "SPLIT", discountSplitKind: "PERCENT", discountBranchPart: "101",
  });
  check(
    "The form: a percent split reads the branch part as a percent (Arabic digits too); with no split kind it is EGP (Y11's form); 101 % is refused",
    parsed.ok && parsed.input.branchPercent === 25 && parsed.input.branchPart === undefined &&
      parsedLegacy.ok && parsedLegacy.input.branchPart === 1_000 && parsedLegacy.input.branchPercent === undefined &&
      !parsedBad.ok && parsedBad.field === "discountBranchPart" && parsedBad.error === "invalidSplit",
    JSON.stringify([parsed, parsedLegacy, parsedBad]),
  );
}

async function checkPercentSplit(fx: DiscountFixtures) {
  console.log("\nDiscounts — the percent split, through the writers (Z5)");
  const PRICE = 12_000;
  const splitClass = await prisma.classGroup.create({
    data: scopedData(fx.centerId, {
      startDate: new Date("2026-01-01"), endDate: new Date("2027-12-31"),
      teacherId: fx.teacherId,
      subjectId: fx.subjectId,
      gradeId: fx.gradeId,
      price: PRICE,
      centerShareType: "PERCENTAGE",
      centerShareValue: 25,
    }),
  });
  let code = 500;
  const attendeeIn = async (sessionId: string) => {
    code += 1;
    const student = await makeStudent(fx.centerId, `PZ${code}`);
    return createAttendance(prisma, {
      centerId: fx.centerId,
      sessionId,
      studentProfileId: student.profile.id,
      enrollmentId: null,
      isDropIn: true,
      recordedBy: fx.actorId,
    }, { historicalBackfill: true, status: "PRESENT" });
  };
  const pay = (attendeeId: string, discount?: PaymentDiscountChoice) =>
    prisma.$transaction((tx) =>
      recordPayment(tx, fx.centerId, attendeeId, fx.methodId, fx.actorId, { historicalBackfill: true, discount }),
    );

  // ── One payment: 20 % off, branch bears 25 % of it ──
  const session = await makeSession(fx.centerId, splitClass.id, fx.teacherId, PRICE, new Date("2026-04-06T00:00:00Z"));
  const paid = await pay((await attendeeIn(session.id)).id, {
    mode: "custom",
    input: { kind: "PERCENT", value: 20, bearer: "SPLIT", branchPercent: 25 },
    reason: "Split by percent",
  });
  check(
    "Recorded: collected 96, centre 24, teacher 72, parts 6 / 18, split PERCENT 25 frozen beside them",
    paid.ok && paid.payment.amount === 9_600 && paid.payment.priceSnapshot === PRICE &&
      paid.payment.centerShareSnapshot === 2_400 && paid.payment.teacherShareSnapshot === 7_200 &&
      paid.payment.discountSnapshot === 2_400 && paid.payment.discountCenterPartSnapshot === 600 &&
      paid.payment.discountTeacherPartSnapshot === 1_800 && paid.payment.discountSplitKind === "PERCENT" &&
      paid.payment.discountSplitValue === 25,
    JSON.stringify(paid),
  );
  const amountSplit = await pay((await attendeeIn(session.id)).id, {
    mode: "custom",
    input: { kind: "FIXED", value: 3_000, bearer: "SPLIT", branchPart: 1_000 },
    reason: "Split by amount",
  });
  const branchBorne = await pay((await attendeeIn(session.id)).id, {
    mode: "custom",
    input: { kind: "PERCENT", value: 10, bearer: "BRANCH" },
    reason: "Branch",
  });
  check(
    "An amount split freezes AMOUNT with the branch's piastres; Branch / Teacher freeze no split",
    amountSplit.ok && amountSplit.payment.discountSplitKind === "AMOUNT" && amountSplit.payment.discountSplitValue === 1_000 &&
      branchBorne.ok && branchBorne.payment.discountSplitKind === null && branchBorne.payment.discountSplitValue === null,
    JSON.stringify([amountSplit, branchBorne]),
  );
  const refusedAttendee = await attendeeIn(session.id);
  const refused = await pay(refusedAttendee.id, {
    mode: "custom",
    input: { kind: "PERCENT", value: 50, bearer: "SPLIT", branchPercent: 75 },
    reason: "Too much for the branch",
  });
  check(
    "A percent split above the branch's share is refused (discountExceedsShare), nothing written",
    !refused.ok && refused.error === "discountExceedsShare" &&
      (await prisma.payment.count({ where: { sessionAttendeeId: refusedAttendee.id } })) === 0,
    JSON.stringify(refused),
  );

  // ── The CHECK: the split as entered agrees with the frozen part ──
  const probeSession = await makeSession(fx.centerId, splitClass.id, fx.teacherId, PRICE, new Date("2026-04-07T00:00:00Z"));
  const probeAttendee = await attendeeIn(probeSession.id);
  const probe = (data: Partial<Prisma.PaymentUncheckedCreateInput>) =>
    prisma.payment
      .create({
        data: {
          centerId: fx.centerId, sessionId: probeSession.id, teacherId: fx.teacherId,
          sessionAttendeeId: probeAttendee.id, studentProfileId: probeAttendee.studentProfileId!,
          paymentMethodId: fx.methodId, methodLabelSnapshot: "Cash", recordedBy: fx.actorId,
          voided: true, voidReason: "probe", voidedAt: new Date(), voidedBy: fx.actorId,
          amount: 9_600, priceSnapshot: 12_000, centerShareSnapshot: 2_400, teacherShareSnapshot: 7_200,
          discountSnapshot: 2_400, discountCenterPartSnapshot: 600, discountTeacherPartSnapshot: 1_800,
          discountKind: "PERCENT", discountValue: 20, discountSource: "STUDENT", discountReason: "probe",
          discountSplitKind: "PERCENT", discountSplitValue: 25,
          ...data,
        },
      })
      .then(() => "accepted" as const, () => "refused" as const);
  check("Control: a consistent percent-split row is accepted", (await probe({})) === "accepted");
  check(
    "CHECK: a percent that does not produce the stored branch part is refused",
    (await probe({ discountSplitValue: 30 })) === "refused",
  );
  check("CHECK: a percent above 100 is refused", (await probe({ discountSplitValue: 101 })) === "refused");
  check("CHECK: a split kind without its value is refused", (await probe({ discountSplitValue: null })) === "refused");
  check(
    "CHECK: an AMOUNT split must equal the branch part",
    (await probe({ discountSplitKind: "AMOUNT", discountSplitValue: 600 })) === "accepted" &&
      (await probe({ discountSplitKind: "AMOUNT", discountSplitValue: 700 })) === "refused",
  );
  check(
    "CHECK: an undiscounted row carries no split",
    (await probe({
      amount: 12_000, centerShareSnapshot: 3_000, teacherShareSnapshot: 9_000,
      discountSnapshot: 0, discountCenterPartSnapshot: 0, discountTeacherPartSnapshot: 0,
      discountKind: null, discountValue: null, discountSource: null, discountReason: null,
    })) === "refused",
  );

  // ── Session-wide: a percent split, applied per payment at its own price ──
  const sessionTwo = await makeSession(fx.centerId, splitClass.id, fx.teacherId, PRICE, new Date("2026-04-13T00:00:00Z"));
  const set = await setSessionDiscount(
    prisma, fx.centerId, sessionTwo.id,
    { input: { kind: "PERCENT", value: 20, bearer: "SPLIT", branchPercent: 25 }, reason: "Exam week split" },
    fx.actorId, { historicalBackfill: true },
  );
  check(
    "A session-wide percent split is stored as PERCENT 25 with no fixed part",
    set.ok && set.session.discountBearer === "SPLIT" && set.session.discountSplitKind === "PERCENT" &&
      set.session.discountSplitValue === 25 && set.session.discountBranchPart === null,
    JSON.stringify(set),
  );
  if (!set.ok) throw new Error("setSessionDiscount (percent split) failed");
  const view = sessionDiscountView(set.session);
  check("The page reads it back as a percent split", view?.branchPercent === 25 && view.branchPart === null, JSON.stringify(view));
  const preview = await previewSessionDiscount(prisma, fx.centerId, sessionTwo.id, {
    kind: "PERCENT", value: 20, bearer: "SPLIT", branchPercent: 25,
  });
  check(
    "The preview computes the same parts on the server (6 / 18)",
    preview.ok && preview.split.centerPart === 600 && preview.split.teacherPart === 1_800,
    JSON.stringify(preview),
  );
  const defaultPaid = await pay((await attendeeIn(sessionTwo.id)).id, { mode: "session", stamp: sessionDiscountStamp(set.session) });
  check(
    "A payment taking the session's percent split: source SESSION, parts 6 / 18, split PERCENT 25",
    defaultPaid.ok && defaultPaid.payment.discountSource === "SESSION" &&
      defaultPaid.payment.discountCenterPartSnapshot === 600 && defaultPaid.payment.discountTeacherPartSnapshot === 1_800 &&
      defaultPaid.payment.discountSplitKind === "PERCENT" && defaultPaid.payment.discountSplitValue === 25,
    JSON.stringify(defaultPaid),
  );
  const amountSet = await setSessionDiscount(
    prisma, fx.centerId, sessionTwo.id,
    { input: { kind: "FIXED", value: 3_000, bearer: "SPLIT", branchPart: 1_000 }, reason: "Amount split" },
    fx.actorId, { historicalBackfill: true },
  );
  check(
    "A session-wide amount split stores AMOUNT with the part in both columns",
    amountSet.ok && amountSet.session.discountSplitKind === "AMOUNT" && amountSet.session.discountSplitValue === 1_000 &&
      amountSet.session.discountBranchPart === 1_000,
    JSON.stringify(amountSet),
  );
  const sessionProbe = (data: Prisma.SessionUncheckedUpdateInput) =>
    prisma.session.update({ where: { id: sessionTwo.id }, data }).then(() => "accepted" as const, () => "refused" as const);
  check(
    "Session CHECK: a percent split with a fixed part, or a split on a Branch discount, is refused",
    (await sessionProbe({ discountSplitKind: "PERCENT", discountSplitValue: 25 })) === "refused" &&
      (await sessionProbe({ discountBearer: "BRANCH", discountBranchPart: null })) === "refused",
  );
  check(
    "Session CHECK: a SPLIT with a part and no split kind (one set before Z5) is still accepted",
    (await sessionProbe({ discountSplitKind: null, discountSplitValue: null })) === "accepted",
  );

  // ── Audit: the split kind and value, amounts and enums only ──
  if (!paid.ok) throw new Error("percent-split payment was not ok");
  await prisma.$transaction((tx) => writePaymentRecordAudit(tx, fx.centerId, fx.actorId, paid.payment));
  const paymentRow = await prisma.auditLog.findFirst({
    where: { centerId: fx.centerId, action: "payment.discount", entityId: paid.payment.id },
  });
  const after = (paymentRow?.after ?? {}) as Record<string, unknown>;
  check(
    "payment.discount carries discountSplitKind PERCENT and discountSplitValue 25, no reason",
    after.discountSplitKind === "PERCENT" && after.discountSplitValue === 25 &&
      after.discountCenterPartSnapshot === 600 && !("discountReason" in after),
    JSON.stringify(paymentRow),
  );
  const setRows = await prisma.auditLog.findMany({
    where: { centerId: fx.centerId, entityId: sessionTwo.id, action: "session.discount.set" },
    orderBy: { createdAt: "asc" },
  });
  const firstAfter = (setRows[0]?.after ?? {}) as Record<string, unknown>;
  const secondAfter = (setRows[1]?.after ?? {}) as Record<string, unknown>;
  check(
    "session.discount.set carries the split kind and value (PERCENT 25, then AMOUNT 1000)",
    setRows.length === 2 && firstAfter.discountSplitKind === "PERCENT" && firstAfter.discountSplitValue === 25 &&
      secondAfter.discountSplitKind === "AMOUNT" && secondAfter.discountSplitValue === 1_000 &&
      setRows.every((row) => !JSON.stringify(row.after ?? {}).includes("Exam week split")),
    JSON.stringify(setRows),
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
      console.error(`\n${failures} payments check(s) failed.`);
      process.exit(1);
    }
    console.log("\nAll payments checks passed.");
  });
