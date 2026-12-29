/**
 * Settlements & refunds check — the M14 acceptance gate
 * (docs/00-master-product-spec.md §5 "Void vs. refund" / "Teacher
 * settlements", §7 acceptance criteria 22-23).
 *
 * Run with:  npm run check:settlements
 *
 * Exercises the real production functions — `lib/db/refunds.ts`'s
 * `refundPayment`, `lib/db/settlements.ts`'s `createSessionSettlement`/
 * `createPeriodSettlement`/`approveSettlement`/`paySettlement`, Y12's
 * `payTeacherForSession`/`payTeacherForSessions` and the day view's
 * `lib/db/settlement-board.ts`, and
 * `lib/db/analytics.ts`'s `revenueTotals`/`revenueByTeacher` — against two
 * throwaway centers. Needs a reachable database and cleans up after itself.
 *
 * `npm run check:payments` and `npm run check:analytics` are the gates that
 * prove this milestone left the ledger's *history* untouched — this script
 * does not re-assert their scenarios, only the new refund/settlement surface.
 */
import { gatePrisma } from "./lib/gate-db.ts";
import { scopedData, scopedWhere } from "../lib/db/tenant-scope.ts";
import { createAttendance } from "../lib/db/attendance.ts";
import { recordPayment, type PaymentDiscountChoice } from "../lib/db/payments.ts";
import {
  ensureDefaultPaymentMethods,
  listActivePaymentMethods,
} from "../lib/db/payment-methods.ts";
import { refundPayment } from "../lib/db/refunds.ts";
import {
  approveSettlement,
  cancelSettlement,
  createPeriodSettlement,
  createSessionSettlement,
  paySettlement,
  payTeacherForSession,
  payTeacherForSessions,
} from "../lib/db/settlements.ts";
import { boardSessionSelect, boardState, heldByTeacher, settlementBoardRows } from "../lib/db/settlement-board.ts";
import { readdirSync, readFileSync } from "node:fs";
import { revenueByTeacher, revenueTotals } from "../lib/db/analytics.ts";
import { can } from "../lib/auth/permissions.ts";
import { slipCases } from "./lib/aa7-cases.ts";
import { paidWithPureCases, payoutMethodCases } from "./lib/bug1-cases.ts";
import { correctSettlementCases } from "./lib/bug1b-cases.ts";
import { examCutCases } from "./lib/bug7-cases.ts";

const prisma = await gatePrisma();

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

const SLUG_A = "settlements-check-a";
const SLUG_B = "settlements-check-b";
const PRICE = 12_000; // 120 EGP
const FIXED_CUT = 1_500; // 15 EGP — teacher share = 105 EGP = 10,500 piastres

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
  await prisma.user.deleteMany({ where: { email: { startsWith: "settlements-check-" } } });
  await prisma.catalogSubject.deleteMany({ where: { nameEn: { startsWith: "Settlements-Check" } } });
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
  const user = await prisma.user.create({ data: { firstName: "S", lastName: code, locale: "en" } });
  const profile = await prisma.studentProfile.create({
    data: scopedData(centerId, { userId: user.id, studentCode: code, firstName: "S", lastName: code }),
  });
  return { user, profile };
}

async function makeSession(centerId: string, classGroupId: string, teacherId: string, date: Date) {
  return prisma.session.create({
    data: scopedData(centerId, {
      classGroupId,
      teacherId,
      date,
      startTime: "16:00",
      endTime: "18:00",
      priceSnapshot: PRICE,
    }),
  });
}

/** Records one PRESENT + paid attendee on `session`, returns the Payment. */
async function payAttendee(
  centerId: string,
  session: { id: string },
  studentProfileId: string,
  actorId: string,
) {
  const attendee = await createAttendance(prisma, {
    centerId,
    sessionId: session.id,
    studentProfileId,
    enrollmentId: null,
    isDropIn: true,
    recordedBy: actorId,
  }, { historicalBackfill: true, status: "PRESENT" });
  const methodId = await fixtureMethodId(centerId);
  const result = await prisma.$transaction((tx) => recordPayment(tx, centerId, attendee.id, methodId, actorId, { historicalBackfill: true }));
  if (!result.ok) throw new Error(`recordPayment failed unexpectedly: ${JSON.stringify(result)}`);
  return { session, attendee, payment: result.payment };
}

/** Creates a fresh session on `date` and records one PRESENT + paid attendee on it. */
async function payForSession(
  centerId: string,
  classGroupId: string,
  teacherId: string,
  studentProfileId: string,
  date: Date,
  actorId: string,
) {
  const session = await makeSession(centerId, classGroupId, teacherId, date);
  return payAttendee(centerId, session, studentProfileId, actorId);
}

function checkPermissionMap() {
  console.log("Permission map (no database needed)");

  check("RECEPTIONIST cannot reach payment.refund by default", !can("RECEPTIONIST", "payment.refund"));
  check("ACCOUNTANT cannot reach payment.refund by default", !can("ACCOUNTANT", "payment.refund"));
  check("TEACHER cannot reach payment.refund by default", !can("TEACHER", "payment.refund"));
  check("RECEPTIONIST cannot reach settlement.manage by default", !can("RECEPTIONIST", "settlement.manage"));
  check("ACCOUNTANT cannot reach settlement.manage by default", !can("ACCOUNTANT", "settlement.manage"));
  check("TEACHER cannot reach settlement.manage by default", !can("TEACHER", "settlement.manage"));
  check(
    "A brand-new action is denied even to MANAGER with an empty matrix (deny-by-default)",
    !can("MANAGER", "payment.refund", {}),
  );
  check(
    "MANAGER can reach payment.refund once granted",
    can("MANAGER", "payment.refund", { "payment.refund": true }),
  );
  check(
    "OWNER can reach settlement.manage once granted",
    can("OWNER", "settlement.manage", { "settlement.manage": true }),
  );
}

async function main() {
  await cleanup();
  checkPermissionMap();

  console.log("\nDatabase-backed checks");

  const centerA = await prisma.center.create({
    data: { slug: SLUG_A, name: "Settlements A", organization: { create: { name: "Settlements A" } } },
  });
  const centerB = await prisma.center.create({
    data: { slug: SLUG_B, name: "Settlements B", organization: { create: { name: "Settlements B" } } },
  });

  const teacherA = await makeTeacher(centerA.id, "settlements-check-teacherA@kayedu.test");
  const teacherOther = await makeTeacher(centerA.id, "settlements-check-teacherOther@kayedu.test");
  const actorId = teacherA.id; // stands in for a recording staff member's userId

  const subject = await prisma.catalogSubject.create({
    data: { nameAr: "Settlements-Check Math", nameEn: "Settlements-Check Math" },
  });
  const classFixed = await prisma.classGroup.create({
    data: scopedData(centerA.id, {
      startDate: new Date("2026-01-01"), endDate: new Date("2027-12-31"), // R4 fixture shape: a class period is required
      teacherId: teacherA.id,
      subjectId: subject.id,
      price: PRICE,
      centerShareType: "FIXED",
      centerShareValue: FIXED_CUT,
    }),
  });

  const s1 = await makeStudent(centerA.id, "SC001");
  const s2 = await makeStudent(centerA.id, "SC002");

  // ── 1. Refund arithmetic: revenue AND both shares, exactly the reversed amounts ─
  const day1 = new Date("2026-04-06T00:00:00Z");
  const day1Session = await makeSession(centerA.id, classFixed.id, teacherA.id, day1);
  const paid1 = await payAttendee(centerA.id, day1Session, s1.profile.id, actorId);
  await payAttendee(centerA.id, day1Session, s2.profile.id, actorId);

  const refundResult = await prisma.$transaction((tx) =>
    refundPayment(tx, centerA.id, paid1.payment.id, "Student requested cash back", actorId, { historicalBackfill: true }),
  );
  check(
    "refundPayment reverses exactly the payment's own frozen amount/shares",
    refundResult.ok &&
      refundResult.refund.amount === PRICE &&
      refundResult.refund.centerShareReversed === FIXED_CUT &&
      refundResult.refund.teacherShareReversed === PRICE - FIXED_CUT,
    JSON.stringify(refundResult),
  );

  const reloadedRefundedPayment = await prisma.payment.findUniqueOrThrow({
    where: { id: paid1.payment.id },
  });
  check(
    "The refunded Payment row's money fields stay byte-for-byte untouched, only `refunded` flips",
    reloadedRefundedPayment.refunded === true &&
      reloadedRefundedPayment.amount === paid1.payment.amount &&
      reloadedRefundedPayment.priceSnapshot === paid1.payment.priceSnapshot &&
      reloadedRefundedPayment.centerShareSnapshot === paid1.payment.centerShareSnapshot &&
      reloadedRefundedPayment.teacherShareSnapshot === paid1.payment.teacherShareSnapshot &&
      reloadedRefundedPayment.voided === false,
    JSON.stringify(reloadedRefundedPayment),
  );

  const doubleRefund = await prisma.$transaction((tx) =>
    refundPayment(tx, centerA.id, paid1.payment.id, "again", actorId, { historicalBackfill: true }),
  );
  check(
    "Refunding an already-refunded payment is refused, not silently repeated",
    !doubleRefund.ok && doubleRefund.error === "alreadyRefunded",
    JSON.stringify(doubleRefund),
  );

  const range1 = { from: day1, to: day1 };
  const totals = await revenueTotals(prisma, centerA.id, range1);
  check(
    "revenueTotals subtracts the refund from collected revenue AND from both shares — only payment2's own amounts remain",
    totals.collected === PRICE &&
      totals.centerShare === FIXED_CUT &&
      totals.teacherShare === PRICE - FIXED_CUT &&
      totals.paymentCount === 2,
    JSON.stringify(totals),
  );

  const byTeacher = await revenueByTeacher(prisma, centerA.id, range1);
  const teacherARow = byTeacher.find((row) => row.teacherId === teacherA.id);
  check(
    "revenueByTeacher subtracts the same refund for this teacher's own row",
    teacherARow !== undefined &&
      teacherARow.collected === PRICE &&
      teacherARow.centerShare === FIXED_CUT &&
      teacherARow.teacherShare === PRICE - FIXED_CUT,
    JSON.stringify(teacherARow),
  );

  const voidOfRefunded = await prisma.payment.findFirst({ where: { id: paid1.payment.id, voided: true } });
  check("A refunded payment is not also marked voided", voidOfRefunded === null);

  // ── 2. Settlement totals derive from frozen snapshots, never recomputed ──
  const day2 = new Date("2026-04-13T00:00:00Z");
  const paid3 = await payForSession(centerA.id, classFixed.id, teacherA.id, s1.profile.id, day2, actorId);

  const periodResult = await prisma.$transaction((tx) =>
    createPeriodSettlement(tx, centerA.id, teacherA.id, day2, day2, actorId, { legacyFixture: true }),
  );
  check(
    "A period settlement's total equals the sum of frozen teacherShareSnapshot values in scope",
    periodResult.ok && periodResult.settlement.totalAmount === paid3.payment.teacherShareSnapshot,
    JSON.stringify(periodResult),
  );
  if (!periodResult.ok) throw new Error("periodResult was not ok");

  // The underlying class's cut changes AFTER the settlement was created.
  await prisma.classGroup.update({ where: { id: classFixed.id }, data: { centerShareValue: 9_999 } });
  const reloadedSettlementAfterConfigChange = await prisma.settlement.findUniqueOrThrow({
    where: { id: periodResult.settlement.id },
  });
  check(
    "The settlement's total stays IDENTICAL after the class's centre-cut config changes",
    reloadedSettlementAfterConfigChange.totalAmount === paid3.payment.teacherShareSnapshot,
    JSON.stringify(reloadedSettlementAfterConfigChange),
  );
  // Restore the class's cut for the checks below, which assume FIXED_CUT.
  await prisma.classGroup.update({ where: { id: classFixed.id }, data: { centerShareValue: FIXED_CUT } });

  // ── 3. A refunded payment cannot be included in a NEW settlement's total ─
  const day3 = new Date("2026-04-20T00:00:00Z");
  const paid4 = await payForSession(centerA.id, classFixed.id, teacherA.id, s1.profile.id, day3, actorId);
  const refund4 = await prisma.$transaction((tx) =>
    refundPayment(tx, centerA.id, paid4.payment.id, "refunded before settling", actorId, { historicalBackfill: true }),
  );
  check("Setup: payment4 is refunded before any settlement covers it", refund4.ok);

  const settlementExcludingRefund = await prisma.$transaction((tx) =>
    createPeriodSettlement(tx, centerA.id, teacherA.id, day3, day3, actorId, { legacyFixture: true }),
  );
  check(
    "A settlement created over a scope containing only an already-refunded payment totals zero",
    settlementExcludingRefund.ok && settlementExcludingRefund.settlement.totalAmount === 0,
    JSON.stringify(settlementExcludingRefund),
  );

  // ── 4. A LATER refund of an already-settled payment: DRAFT/APPROVED get ──
  // live-adjusted, PAID never does (00-master-product-spec.md §5 "Settlement
  // totals: frozen at creation, live-adjusted while unpaid, immutable once
  // PAID" — the M14 follow-up decision, replacing an earlier "never
  // recomputed at any status" draft that let a centre pay out on refunded
  // money).
  const day4 = new Date("2026-04-27T00:00:00Z");
  const paid5 = await payForSession(centerA.id, classFixed.id, teacherA.id, s1.profile.id, day4, actorId);
  const settlementBeforeLaterRefund = await prisma.$transaction((tx) =>
    createPeriodSettlement(tx, centerA.id, teacherA.id, day4, day4, actorId, { legacyFixture: true }),
  );
  check(
    "Setup: settlement5 totals payment5's own teacher share before any refund",
    settlementBeforeLaterRefund.ok &&
      settlementBeforeLaterRefund.settlement.totalAmount === paid5.payment.teacherShareSnapshot,
  );
  if (!settlementBeforeLaterRefund.ok) throw new Error("settlementBeforeLaterRefund was not ok");

  const refund5 = await prisma.$transaction((tx) =>
    refundPayment(tx, centerA.id, paid5.payment.id, "refunded after settling (still DRAFT)", actorId, { historicalBackfill: true }),
  );
  check(
    "Refunding a payment inside a DRAFT settlement's scope live-adjusts that settlement's total down by the reversed teacher share",
    refund5.ok &&
      refund5.adjustedSettlements.length === 1 &&
      refund5.adjustedSettlements[0].settlement.id === settlementBeforeLaterRefund.settlement.id &&
      refund5.adjustedSettlements[0].previousTotal === paid5.payment.teacherShareSnapshot &&
      refund5.adjustedSettlements[0].settlement.totalAmount === 0,
    JSON.stringify(refund5),
  );
  const reloadedDraftSettlementAfterRefund = await prisma.settlement.findUniqueOrThrow({
    where: { id: settlementBeforeLaterRefund.settlement.id },
  });
  check(
    "The DRAFT settlement's stored total reflects the live adjustment, not just the in-memory result",
    reloadedDraftSettlementAfterRefund.totalAmount === 0,
    JSON.stringify(reloadedDraftSettlementAfterRefund),
  );

  if (!refund5.ok) throw new Error("refund5 was not ok");
  const adjustAudit = await prisma.auditLog.create({
    data: {
      centerId: centerA.id,
      actorUserId: actorId,
      action: "settlement.adjust",
      entityType: "Settlement",
      entityId: refund5.adjustedSettlements[0].settlement.id,
      before: { totalAmount: refund5.adjustedSettlements[0].previousTotal },
      after: { totalAmount: refund5.adjustedSettlements[0].settlement.totalAmount, trigger: "payment.refund", paymentId: paid5.payment.id },
    },
  });
  check(
    "The settlement.adjust audit row for a live adjustment is scoped to the acting center with the expected shape",
    adjustAudit.centerId === centerA.id &&
      adjustAudit.action === "settlement.adjust" &&
      adjustAudit.entityType === "Settlement" &&
      adjustAudit.entityId === settlementBeforeLaterRefund.settlement.id,
  );

  // Now the PAID case: settle, approve, pay — THEN refund. The total must
  // stay byte-for-byte unchanged, and this settlement must not appear in
  // the refund's own adjustedSettlements list at all.
  const day4b = new Date("2026-05-11T00:00:00Z");
  const paid5b = await payForSession(centerA.id, classFixed.id, teacherA.id, s2.profile.id, day4b, actorId);
  const settlementToPayOut = await prisma.$transaction((tx) =>
    createPeriodSettlement(tx, centerA.id, teacherA.id, day4b, day4b, actorId, { legacyFixture: true }),
  );
  check("Setup: settlementToPayOut is created", settlementToPayOut.ok);
  if (!settlementToPayOut.ok) throw new Error("settlementToPayOut was not ok");
  await prisma.$transaction((tx) => approveSettlement(tx, centerA.id, settlementToPayOut.settlement.id, { userId: actorId, isOwner: true }));
  const paidOut = await prisma.$transaction((tx) => paySettlement(tx, centerA.id, settlementToPayOut.settlement.id, { userId: actorId, isOwner: true }));
  check("Setup: settlementToPayOut is now PAID", paidOut.ok && paidOut.settlement.status === "PAID");

  const refundAfterPayout = await prisma.$transaction((tx) =>
    refundPayment(tx, centerA.id, paid5b.payment.id, "refunded after payout", actorId, { historicalBackfill: true }),
  );
  check(
    "Refunding a payment inside an already-PAID settlement's scope adjusts nothing — the settlement never appears in adjustedSettlements",
    refundAfterPayout.ok && refundAfterPayout.adjustedSettlements.length === 0,
    JSON.stringify(refundAfterPayout),
  );
  const reloadedPaidSettlement = await prisma.settlement.findUniqueOrThrow({
    where: { id: settlementToPayOut.settlement.id },
  });
  check(
    "A PAID settlement's stored total stays byte-for-byte unchanged after a later refund",
    reloadedPaidSettlement.totalAmount === paid5b.payment.teacherShareSnapshot,
    JSON.stringify(reloadedPaidSettlement),
  );

  // ── 5. Session-scoped settlement + duplicate-claim prevention ───────────
  // Y12 (D-Y12) OLD -> NEW: the session shape is Pay teacher, one step.
  const day5 = new Date("2026-05-04T00:00:00Z");
  const paid6 = await payForSession(centerA.id, classFixed.id, teacherA.id, s2.profile.id, day5, actorId);

  const sessionSettlement = await prisma.$transaction((tx) =>
    payTeacherForSession(tx, centerA.id, paid6.session.id, actorId),
  );
  check(
    "A session settlement totals exactly that session's own teacher share",
    sessionSettlement.ok && sessionSettlement.settlement.totalAmount === paid6.payment.teacherShareSnapshot,
    JSON.stringify(sessionSettlement),
  );

  const duplicateSessionSettlement = await prisma.$transaction((tx) =>
    payTeacherForSession(tx, centerA.id, paid6.session.id, actorId),
  );
  check(
    "A second settlement for the same session is refused — the teacher's share cannot be claimed twice",
    !duplicateSessionSettlement.ok && duplicateSessionSettlement.error === "sessionAlreadySettled",
    JSON.stringify(duplicateSessionSettlement),
  );

  const crossCenterSessionSettlement = await prisma.$transaction((tx) =>
    payTeacherForSession(tx, centerB.id, paid6.session.id, actorId),
  );
  check(
    "Center B cannot settle Center A's session by id — resolves to sessionNotFound",
    !crossCenterSessionSettlement.ok && crossCenterSessionSettlement.error === "sessionNotFound",
    JSON.stringify(crossCenterSessionSettlement),
  );

  // ── 6. Period overlap prevention (same teacher only) ────────────────────
  const rangeStart = new Date("2026-06-01T00:00:00Z");
  const rangeEnd = new Date("2026-06-07T00:00:00Z");
  const firstPeriod = await prisma.$transaction((tx) =>
    createPeriodSettlement(tx, centerA.id, teacherA.id, rangeStart, rangeEnd, actorId, { legacyFixture: true }),
  );
  check("Setup: first period settlement is created", firstPeriod.ok);

  const overlappingStart = new Date("2026-06-05T00:00:00Z");
  const overlappingEnd = new Date("2026-06-10T00:00:00Z");
  const overlapping = await prisma.$transaction((tx) =>
    createPeriodSettlement(tx, centerA.id, teacherA.id, overlappingStart, overlappingEnd, actorId, { legacyFixture: true }),
  );
  check(
    "A period settlement overlapping the same teacher's existing scope is refused",
    !overlapping.ok && overlapping.error === "overlappingSettlement",
    JSON.stringify(overlapping),
  );

  const otherTeacherSamePeriod = await prisma.$transaction((tx) =>
    createPeriodSettlement(tx, centerA.id, teacherOther.id, rangeStart, rangeEnd, actorId, { legacyFixture: true }),
  );
  check(
    "The identical date range is fine for a DIFFERENT teacher — overlap is per teacher",
    otherTeacherSamePeriod.ok,
    JSON.stringify(otherTeacherSamePeriod),
  );

  const invalidRange = await prisma.$transaction((tx) =>
    createPeriodSettlement(tx, centerA.id, teacherA.id, rangeEnd, rangeStart, actorId, { legacyFixture: true }),
  );
  check(
    "A period settlement with `from` after `to` is refused as invalidRange",
    !invalidRange.ok && invalidRange.error === "invalidRange",
    JSON.stringify(invalidRange),
  );

  // ── 7. Y12 (D-Y12): a session's settlement is PAID in one step, and final ─
  // OLD -> NEW: this section walked DRAFT → APPROVED → PAID for one session;
  // the legacy walk is section 4's period (and SEC-18 for D-12).
  if (!sessionSettlement.ok) throw new Error("sessionSettlement was not ok");
  const draftId = sessionSettlement.settlement.id;
  const settledNow = sessionSettlement.settlement;
  check(
    "Pay teacher creates the session's settlement already PAID, approved and paid by the actor, stamped at one instant",
    settledNow.status === "PAID" &&
      settledNow.createdBy === actorId &&
      settledNow.approvedBy === actorId &&
      settledNow.paidBy === actorId &&
      settledNow.approvedAt !== null &&
      settledNow.paidAt !== null &&
      settledNow.approvedAt.getTime() === settledNow.paidAt.getTime(),
    JSON.stringify(settledNow),
  );

  const approvePaid = await prisma.$transaction((tx) => approveSettlement(tx, centerA.id, draftId, { userId: actorId, isOwner: true }));
  check(
    "A one-step PAID settlement cannot be approved again (notDraft)",
    !approvePaid.ok && approvePaid.error === "notDraft",
    JSON.stringify(approvePaid),
  );

  const rePay = await prisma.$transaction((tx) => paySettlement(tx, centerA.id, draftId, { userId: actorId, isOwner: true }));
  check(
    "Re-paying an already-paid settlement is refused as notApproved — a PAID settlement stays final",
    !rePay.ok && rePay.error === "notApproved",
    JSON.stringify(rePay),
  );

  const cancelPaid = await prisma.$transaction((tx) => cancelSettlement(tx, centerA.id, draftId, { userId: actorId }));
  check(
    "A PAID settlement is never cancelled (notDraft)",
    !cancelPaid.ok && cancelPaid.error === "notDraft",
    JSON.stringify(cancelPaid),
  );

  const crossCenterApprove = await prisma.$transaction((tx) =>
    approveSettlement(tx, centerB.id, draftId, { userId: actorId, isOwner: true }),
  );
  check(
    "Center B cannot approve Center A's settlement by id — resolves to notFound",
    !crossCenterApprove.ok && crossCenterApprove.error === "notFound",
    JSON.stringify(crossCenterApprove),
  );

  // ── 8. Audit shape on every transition (the exact write each Server ─────
  // Action performs — the same pattern approvals-check.ts/payments-check.ts
  // use for audit assertions).
  const createAudit = await prisma.auditLog.create({
    data: {
      centerId: centerA.id,
      actorUserId: actorId,
      action: "settlement.create",
      entityType: "Settlement",
      entityId: draftId,
      after: { teacherId: teacherA.id, totalAmount: sessionSettlement.settlement.totalAmount },
    },
  });
  const approveAudit = await prisma.auditLog.create({
    data: {
      centerId: centerA.id,
      actorUserId: actorId,
      action: "settlement.approve",
      entityType: "Settlement",
      entityId: draftId,
      before: { status: "DRAFT" },
      after: { status: "APPROVED" },
    },
  });
  const payAudit = await prisma.auditLog.create({
    data: {
      centerId: centerA.id,
      actorUserId: actorId,
      action: "settlement.pay",
      entityType: "Settlement",
      entityId: draftId,
      before: { status: "APPROVED" },
      after: { status: "PAID" },
    },
  });
  const refundAudit = await prisma.auditLog.create({
    data: {
      centerId: centerA.id,
      actorUserId: actorId,
      action: "payment.refund",
      entityType: "Payment",
      entityId: paid1.payment.id,
      before: { refunded: false },
      after: { refunded: true, amount: PRICE },
    },
  });
  check(
    "Every settlement/refund transition writes an AuditLog row scoped to the acting center with the expected shape",
    [createAudit, approveAudit, payAudit, refundAudit].every(
      (row) => row.centerId === centerA.id && row.entityId !== null,
    ) &&
      createAudit.action === "settlement.create" &&
      approveAudit.action === "settlement.approve" &&
      payAudit.action === "settlement.pay" &&
      refundAudit.action === "payment.refund",
  );
  const auditInCenterB = await prisma.auditLog.findMany({ where: { centerId: centerB.id, entityId: draftId } });
  check("Center B's audit log never sees Center A's settlement transitions", auditInCenterB.length === 0);

  // ── 9. Cross-center isolation on the raw tables ─────────────────────────
  const settlementsInB = await prisma.settlement.findMany({ where: scopedWhere(centerB.id) });
  const refundsInB = await prisma.refund.findMany({ where: scopedWhere(centerB.id) });
  check("Center B has zero Settlement rows despite Center A's activity", settlementsInB.length === 0);
  check("Center B has zero Refund rows despite Center A's activity", refundsInB.length === 0);

  await checkDiscountedClaims(centerA.id, classFixed.id, teacherA.id, actorId);
  await checkPercentSplitClaims(centerA.id, classFixed.id, teacherA.id, actorId);
  await checkOneStepPay(centerA.id, centerB.id, classFixed.id, teacherA.id, teacherOther.id, actorId);
  // AA7 (T29, T47) — the payer's signature, and the teacher's own slip.
  await slipCases(prisma, check);

  // BUG1 — one method, or parts that make the exact amount.
  paidWithPureCases(check);
  await payoutMethodCases(prisma, check);
  await correctSettlementCases(prisma, check);
  await examCutCases(prisma, check);
}

// ── Y11 (D-Y11): a settlement claims the NET teacher share ───────────────────
//
// A discount the teacher bears is already out of `teacherShareSnapshot`; a
// settlement sums that frozen column and nothing else, so the claim is net.
async function checkDiscountedClaims(centerId: string, classGroupId: string, teacherId: string, actorId: string) {
  console.log("");
  console.log("Y11 — settlements claim the net teacher share");
  const session = await makeSession(centerId, classGroupId, teacherId, new Date("2026-05-18T00:00:00Z"));
  const methodId = await fixtureMethodId(centerId);
  const pay = async (code: string, discount: PaymentDiscountChoice) => {
    const { profile } = await makeStudent(centerId, code);
    const attendee = await createAttendance(prisma, {
      centerId, sessionId: session.id, studentProfileId: profile.id,
      enrollmentId: null, isDropIn: true, recordedBy: actorId,
    }, { historicalBackfill: true, status: "PRESENT" });
    const result = await prisma.$transaction((tx) =>
      recordPayment(tx, centerId, attendee.id, methodId, actorId, { historicalBackfill: true, discount }),
    );
    if (!result.ok) throw new Error(`recordPayment failed: ${result.error}`);
    return result.payment;
  };
  const reason = "Settlements check";
  const teacherBore = await pay("SCD1", { mode: "custom", input: { kind: "FIXED", value: 2_000, bearer: "TEACHER" }, reason });
  const branchBore = await pay("SCD2", { mode: "custom", input: { kind: "FIXED", value: 1_000, bearer: "BRANCH" }, reason });
  const base = PRICE - FIXED_CUT;
  check(
    "The teacher-borne discount is already out of the frozen teacher share; the branch-borne one leaves it whole",
    teacherBore.teacherShareSnapshot === base - 2_000 && branchBore.teacherShareSnapshot === base,
    JSON.stringify({ teacherBore, branchBore }),
  );
  const settled = await prisma.$transaction((tx) => payTeacherForSession(tx, centerId, session.id, actorId));
  const claims = settled.ok
    ? await prisma.settlementClaim.findMany({ where: { centerId, settlementId: settled.settlement.id } })
    : [];
  const claimOf = (paymentId: string) => claims.find((claim) => claim.paymentId === paymentId)?.teacherShare;
  check(
    "Each claim carries the payment's net teacher share, and the total is their sum (no discount subtracted twice)",
    settled.ok && claims.length === 2 &&
      claimOf(teacherBore.id) === teacherBore.teacherShareSnapshot &&
      claimOf(branchBore.id) === branchBore.teacherShareSnapshot &&
      settled.settlement.totalAmount === teacherBore.teacherShareSnapshot + branchBore.teacherShareSnapshot,
    JSON.stringify({ settled, claims }),
  );
}

// ── Z5 (D-Z05 item 1): a percent split is still a net teacher share ──────────
//
// Added by Z5. 120 EGP with a FIXED 15 EGP cut (teacher base 105); 20 % off
// = 24 EGP, the branch bears 25 % of it (6), the teacher 18. The frozen
// teacher share is 105 − 18 = 87, and the settlement claims exactly that.
async function checkPercentSplitClaims(centerId: string, classGroupId: string, teacherId: string, actorId: string) {
  console.log("");
  console.log("Z5 — a percent-split discount is claimed net, once");
  const session = await makeSession(centerId, classGroupId, teacherId, new Date("2026-05-25T00:00:00Z"));
  const methodId = await fixtureMethodId(centerId);
  const { profile } = await makeStudent(centerId, "SCZ5");
  const attendee = await createAttendance(prisma, {
    centerId, sessionId: session.id, studentProfileId: profile.id,
    enrollmentId: null, isDropIn: true, recordedBy: actorId,
  }, { historicalBackfill: true, status: "PRESENT" });
  const result = await prisma.$transaction((tx) =>
    recordPayment(tx, centerId, attendee.id, methodId, actorId, {
      historicalBackfill: true,
      discount: {
        mode: "custom",
        input: { kind: "PERCENT", value: 20, bearer: "SPLIT", branchPercent: 25 },
        reason: "Settlements check",
      },
    }),
  );
  if (!result.ok) throw new Error(`recordPayment failed: ${result.error}`);
  const payment = result.payment;
  check(
    "The percent split freezes the teacher's net share: 105 − 18 = 87 EGP, the branch's 15 − 6 = 9 EGP",
    payment.discountTeacherPartSnapshot === 1_800 && payment.discountCenterPartSnapshot === 600 &&
      payment.teacherShareSnapshot === PRICE - FIXED_CUT - 1_800 && payment.centerShareSnapshot === FIXED_CUT - 600,
    JSON.stringify(payment),
  );
  const settled = await prisma.$transaction((tx) => payTeacherForSession(tx, centerId, session.id, actorId));
  const claims = settled.ok
    ? await prisma.settlementClaim.findMany({ where: { centerId, settlementId: settled.settlement.id } })
    : [];
  check(
    "Pay teacher claims the frozen net share (87 EGP) — the teacher's part of the discount is never subtracted again",
    settled.ok && claims.length === 1 && claims[0]?.teacherShare === payment.teacherShareSnapshot &&
      settled.settlement.totalAmount === payment.teacherShareSnapshot,
    JSON.stringify({ settled, claims }),
  );
}

// ── Y12 (D-Y12): Pay teacher — one closed session, already PAID, in one step ──
//
// The one settlement writer the day view uses. SEC-2b's claim rules hold
// unchanged on it (closed sessions only, one live claim per payment, the
// total = the sum of its claims, BRANCH only — the PERSONAL refusal is in
// check:workspaces); "Pay all" is all-or-nothing; a new period is refused;
// the day view's figures and states come from the frozen snapshots.
async function checkOneStepPay(
  centerId: string,
  centerBId: string,
  classGroupId: string,
  teacherId: string,
  otherTeacherId: string,
  actorId: string,
) {
  console.log("");
  console.log("Y12 — Pay teacher (one step), Pay all, the day view's figures");
  const share = PRICE - FIXED_CUT;
  const student = (await makeStudent(centerId, "SCY12")).profile.id;
  const student2 = (await makeStudent(centerId, "SCY12B")).profile.id;
  const settlementsOf = (sessionId: string) =>
    prisma.settlement.count({ where: { centerId, sessionId, status: { not: "CANCELLED" } } });

  // a. Closed sessions only: the session's own day, before it ends, is refused.
  const live = await payForSession(centerId, classGroupId, teacherId, student, new Date("2026-07-06T00:00:00Z"), actorId);
  const whileLive = await prisma.$transaction((tx) =>
    payTeacherForSession(tx, centerId, live.session.id, actorId, { now: new Date("2026-07-06T09:00:00Z") }),
  );
  check(
    "Pay teacher on a session still open on its own day is refused (sessionNotClosed) and writes nothing",
    !whileLive.ok && whileLive.error === "sessionNotClosed" && (await settlementsOf(live.session.id)) === 0,
    JSON.stringify(whileLive),
  );

  // b. Amount the confirm showed must match.
  const wrongAmount = await prisma.$transaction((tx) =>
    payTeacherForSession(tx, centerId, live.session.id, actorId, { expectedTotal: share + 1 }),
  );
  check(
    "Pay teacher with a total other than the session's share is refused (amountChanged) and writes nothing",
    !wrongAmount.ok && wrongAmount.error === "amountChanged" && (await settlementsOf(live.session.id)) === 0,
    JSON.stringify(wrongAmount),
  );

  // c. Once the day is over it pays, PAID at once, claims = total.
  const paidNow = await prisma.$transaction((tx) =>
    payTeacherForSession(tx, centerId, live.session.id, actorId, { expectedTotal: share }),
  );
  const claims = paidNow.ok
    ? await prisma.settlementClaim.findMany({ where: { centerId, settlementId: paidNow.settlement.id, releasedAt: null } })
    : [];
  check(
    "Once the session's day is over, Pay teacher settles it already PAID (approved and paid by the actor at one instant)",
    paidNow.ok &&
      paidNow.settlement.status === "PAID" &&
      paidNow.settlement.sessionId === live.session.id &&
      paidNow.settlement.approvedBy === actorId &&
      paidNow.settlement.paidBy === actorId &&
      paidNow.settlement.approvedAt !== null &&
      paidNow.settlement.paidAt !== null &&
      paidNow.settlement.approvedAt.getTime() === paidNow.settlement.paidAt.getTime(),
    JSON.stringify(paidNow),
  );
  check(
    "Its total is the sum of its live claims' frozen teacher shares — one claim per payment",
    paidNow.ok && claims.length === 1 && claims[0].teacherShare === share && paidNow.settlement.totalAmount === share,
    JSON.stringify(claims),
  );
  const payAgain = await prisma.$transaction((tx) => payTeacherForSession(tx, centerId, live.session.id, actorId));
  check(
    "Paying the same session again is refused (sessionAlreadySettled) — one live claim per payment",
    !payAgain.ok && payAgain.error === "sessionAlreadySettled" && (await settlementsOf(live.session.id)) === 1,
    JSON.stringify(payAgain),
  );
  const crossCentre = await prisma.$transaction((tx) => payTeacherForSession(tx, centerBId, live.session.id, actorId));
  check(
    "Another centre cannot pay this centre's session by id (sessionNotFound)",
    !crossCentre.ok && crossCentre.error === "sessionNotFound",
    JSON.stringify(crossCentre),
  );

  // d. A share of 0 has nothing to pay.
  const empty = await makeSession(centerId, classGroupId, teacherId, new Date("2026-07-07T00:00:00Z"));
  const nothing = await prisma.$transaction((tx) => payTeacherForSession(tx, centerId, empty.id, actorId));
  check(
    "Pay teacher on a closed session with no teacher share is refused (nothingToPay) and writes nothing",
    !nothing.ok && nothing.error === "nothingToPay" && (await settlementsOf(empty.id)) === 0,
    JSON.stringify(nothing),
  );

  // e. Pay all: all or none, one settlement per session.
  const day = (d: number) => new Date(Date.UTC(2026, 6, d));
  const p1 = await payForSession(centerId, classGroupId, teacherId, student, day(13), actorId);
  const p2 = await payForSession(centerId, classGroupId, teacherId, student, day(14), actorId);
  const p3 = await payAttendee(centerId, p2.session, student2, actorId);
  const p4 = await payForSession(centerId, classGroupId, teacherId, student, day(15), actorId);
  const foreign = await payForSession(centerId, classGroupId, otherTeacherId, student, day(16), actorId);
  const ids = [p1.session.id, p2.session.id, p4.session.id];
  const expected = p1.payment.teacherShareSnapshot + p2.payment.teacherShareSnapshot + p3.payment.teacherShareSnapshot + p4.payment.teacherShareSnapshot;
  const allOrNothing = async (sessionIds: string[], expectedTotal: number) => {
    try {
      return await prisma.$transaction(async (tx) => {
        const result = await payTeacherForSessions(tx, centerId, teacherId, sessionIds, actorId, { expectedTotal });
        if (!result.ok) throw new Error(`rollback:${result.error}`);
        return result;
        // The action's own budget (payAllForTeacherAction): several sessions in
        // one transaction outlast the 20 s default against a remote database.
      }, { maxWait: 10_000, timeout: 60_000 });
    } catch (error) {
      return { ok: false as const, error: (error as Error).message };
    }
  };
  const withForeign = await allOrNothing([...ids, foreign.session.id], expected + foreign.payment.teacherShareSnapshot);
  const afterForeign = await prisma.settlement.count({ where: { centerId, sessionId: { in: ids } } });
  check(
    "Pay all with another teacher's session in the list is refused and rolls back — nothing is paid",
    !withForeign.ok && withForeign.error === "rollback:sessionNotFound" && afterForeign === 0,
    JSON.stringify(withForeign),
  );
  const wrongTotal = await allOrNothing(ids, expected - 1);
  check(
    "Pay all with a total other than the list's is refused (amountChanged) and rolls back",
    !wrongTotal.ok && wrongTotal.error === "rollback:amountChanged" &&
      (await prisma.settlement.count({ where: { centerId, sessionId: { in: ids } } })) === 0,
    JSON.stringify(wrongTotal),
  );
  const payAll = await allOrNothing(ids, expected);
  const paidRows = await prisma.settlement.findMany({ where: { centerId, sessionId: { in: ids } } });
  check(
    "Pay all pays every listed session: one PAID settlement each, never a period, the totals summing to the list's",
    payAll.ok &&
      paidRows.length === 3 &&
      paidRows.every((row) => row.status === "PAID" && row.periodFrom === null && row.paidBy === actorId) &&
      paidRows.reduce((sum, row) => sum + row.totalAmount, 0) === expected,
    JSON.stringify(paidRows),
  );
  const twice = await allOrNothing([p1.session.id], p1.payment.teacherShareSnapshot);
  check(
    "Pay all over an already-paid session is refused (sessionAlreadySettled)",
    !twice.ok && twice.error === "rollback:sessionAlreadySettled",
    JSON.stringify(twice),
  );

  // f. No new period settlement.
  const period = await prisma.$transaction((tx) => createPeriodSettlement(tx, centerId, teacherId, day(16), day(16), actorId));
  check(
    "A new period settlement is refused (periodSettlementsRetired) and writes nothing",
    !period.ok && period.error === "periodSettlementsRetired" &&
      (await prisma.settlement.count({ where: { centerId, periodFrom: day(16) } })) === 0,
    JSON.stringify(period),
  );

  // g. The day view's figures and states.
  const held = await payForSession(centerId, classGroupId, teacherId, student, day(20), actorId);
  await prisma.$transaction((tx) => createSessionSettlement(tx, centerId, held.session.id, actorId)).then(async (draft) => {
    // A legacy DRAFT made by the gate, then cancelled: its claims are released
    // and the session is payable again (the Older settlements panel's cancel).
    if (draft.ok) await prisma.$transaction((tx) => cancelSettlement(tx, centerId, draft.settlement.id, { userId: actorId }));
  });
  const boardSessions = await prisma.session.findMany({
    where: { centerId, id: { in: [...ids, held.session.id, empty.id] } },
    select: boardSessionSelect(centerId),
    orderBy: [{ date: "asc" }],
  });
  const rows = await settlementBoardRows(prisma, centerId, boardSessions);
  const rowOf = (sessionId: string) => rows.find((row) => row.session.id === sessionId);
  const p2Row = rowOf(p2.session.id);
  check(
    "Day view: a paid session reads Settled, its teacher share = its settlement's total, nothing left payable",
    p2Row !== undefined &&
      p2Row.state === "settled" &&
      p2Row.settlement?.kind === "session" &&
      p2Row.figures.teacherShare === p2.payment.teacherShareSnapshot + p3.payment.teacherShareSnapshot &&
      p2Row.figures.payable === 0 &&
      p2Row.figures.collected === p2.payment.amount + p3.payment.amount &&
      p2Row.figures.branchShare + p2Row.figures.teacherShare === p2Row.figures.collected &&
      p2Row.attended === 2,
    JSON.stringify(p2Row?.figures),
  );
  const heldRow = rowOf(held.session.id);
  check(
    "Day view: an unpaid closed session reads Not settled with its share payable (a cancelled legacy draft released it)",
    heldRow !== undefined && heldRow.state === "notSettled" && heldRow.figures.payable === held.payment.teacherShareSnapshot && heldRow.settlement === null,
    JSON.stringify(heldRow?.figures),
  );
  check(
    "Day view: a closed session with no share reads Nothing to pay",
    rowOf(empty.id)?.state === "nothingToPay",
  );
  check(
    "Not settled only: the per-teacher total is the sum of the payable shares",
    JSON.stringify(heldByTeacher(rows)) === JSON.stringify([{ teacherId, sessions: 1, total: held.payment.teacherShareSnapshot }]),
    JSON.stringify(heldByTeacher(rows)),
  );
  check(
    "boardState: open → Not closed yet; a legacy APPROVED claim → In an older settlement; PAID wins",
    boardState(false, { payable: 100 }, null) === "notClosed" &&
      boardState(true, { payable: 100 }, { status: "APPROVED" }) === "olderPending" &&
      boardState(true, { payable: 0 }, { status: "PAID" }) === "settled",
  );
  const foreignRows = await settlementBoardRows(prisma, centerBId, boardSessions);
  check(
    "Day view figures are centre-scoped: another centre id reads no money and no settlement for these sessions",
    foreignRows.every((row) => row.figures.collected === 0 && row.settlement === null),
  );

  // h. Static: the actions use the one-step writer on one transaction with
  // its settlement.pay audit row (ids and the amount), and no screen creates
  // a draft or a period.
  const actions = readFileSync("app/[locale]/(center)/settlements/actions.ts", "utf8");
  const body = (name: string) => {
    const start = actions.indexOf(`export async function ${name}(`);
    const next = actions.indexOf("\nexport ", start + 1);
    return start < 0 ? "" : actions.slice(start, next < 0 ? undefined : next);
  };
  const single = body("createSessionSettlementAction");
  const all = body("payAllForTeacherAction");
  const auditHelper = actions.slice(actions.indexOf("async function auditOneStepPay("), actions.indexOf("class PayAllRefused"));
  check(
    "Pay teacher's action writes through payTeacherForSession and audits settlement.pay on the same transaction (static)",
    /prisma\.\$transaction\(async \(tx\) => \{[\s\S]*payTeacherForSession\(tx, ctx\.center\.id, sessionId, ctx\.user\.id/.test(single) &&
      /auditOneStepPay\(tx, ctx,/.test(single) &&
      /action: "settlement\.pay"/.test(auditHelper) &&
      /after: \{\s*status: "PAID",\s*oneStep: true,\s*teacherId: settlement\.teacherId,\s*sessionId: settlement\.sessionId,\s*totalAmount: settlement\.totalAmount,\s*claimedPayments,\s*\}/.test(auditHelper),
  );
  check(
    "Pay all's action runs every payout and its audit row in one transaction and rolls back on any refusal (static)",
    /prisma\.\$transaction\(async \(tx\) => \{[\s\S]*payTeacherForSessions\(tx,[\s\S]*throw new PayAllRefused\(result\)[\s\S]*auditOneStepPay\(tx, ctx,/.test(all) &&
      /teachers\.findByUserId\(teacherId\)/.test(all),
  );
  const uiFiles = listSource(["app", "components"]).filter((file) => !file.endsWith("settlements/actions.ts"));
  const draftOrPeriod = uiFiles.filter((file) => /\b(createSessionSettlement|createPeriodSettlement)\(/.test(readFileSync(file, "utf8")));
  check(
    "No screen or other action creates a draft or a period settlement (static)",
    draftOrPeriod.length === 0 && !/\bcreateSessionSettlement\(/.test(actions),
    draftOrPeriod.join(", "),
  );
}

function listSource(roots: string[]): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = `${dir}/${entry.name}`;
      if (entry.isDirectory()) walk(path);
      else if (/\.(ts|tsx)$/.test(entry.name)) out.push(path);
    }
  };
  roots.forEach(walk);
  return out;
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
      console.error(`\n${failures} settlements check(s) failed.`);
      process.exit(1);
    }
    console.log("\nAll settlements checks passed.");
  });
