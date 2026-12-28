/**
 * Analytics & Expenses check — the M6 acceptance gate (docs/03-build-order.md
 * M6 "Done when": "analytics numbers reconcile exactly with the underlying
 * payment snapshots for any date range, and a receptionist cannot reach
 * profit by UI or URL").
 *
 * Run with:  npm run check:analytics
 *
 * Exercises the real production functions — `lib/db/analytics.ts` (the same
 * module `/dashboard` and `/analytics` both call, docs/02 §14) and
 * `lib/db/payments.ts`/`lib/db/attendance.ts` — against two throwaway
 * centers. Needs a reachable database and cleans up after itself.
 */
import { gatePrisma } from "./lib/gate-db.ts";
import { scopedData, scopedFindById, scopedWhere } from "../lib/db/tenant-scope.ts";
import { createAttendance } from "../lib/db/attendance.ts";
import { recordPayment, voidPayment, type PaymentDiscountChoice } from "../lib/db/payments.ts";
import { refundPayment } from "../lib/db/refunds.ts";
import {
  ensureDefaultPaymentMethods,
  listActivePaymentMethods,
} from "../lib/db/payment-methods.ts";
import {
  attendanceStatusCounts,
  discountSessionLabels,
  discountsBySession,
  discountsByStaff,
  discountsByTeacher,
  discountTotals,
  sessionWideDiscounts,
  expenseTotals,
  refundTotals,
  revenueByTeacher,
  revenueTotals,
  studentCounts,
  teacherCounts,
  workbookSalesTotals,
  teacherWorkbookLine,
} from "../lib/db/analytics.ts";
import { workbookSalesTotalsRollup } from "../lib/db/organizations.ts";
import { setSessionDiscount } from "../lib/db/discounts.ts";
import {
  createWorkbook,
  deleteWorkbook,
  payWorkbookTeacher,
  recordStockMovement,
  sellWorkbook,
  voidWorkbookSale,
} from "../lib/db/workbooks.ts";
import { readSource } from "./lib/source.ts";
import { join } from "node:path";
import { can } from "../lib/auth/permissions.ts";
import { expenseCategoryLabel } from "../lib/expense-category.ts";
import { expenseCategorySchema } from "../lib/validation/analytics.ts";
import { refundedDiscountCases } from "./lib/aa7-cases.ts";
import { moneyByMethodCases } from "./lib/bug1-cases.ts";
import { correctedAnalyticsCases } from "./lib/bug1b-cases.ts";
import { earningsPartCases } from "./lib/bug8-cases.ts";
import { expenseFormCases } from "./lib/ui1-form-cases.ts";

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

const SLUG_A = "analytics-check-a";
const SLUG_B = "analytics-check-b";
// Y11 — the Discounts line's own centre.
const SLUG_C = "analytics-check-c";
// Y13 — the Workbooks block's own centre.
const SLUG_D = "analytics-check-d";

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
  // Y13: a workbook sale's method FK is RESTRICT; remove the sales before the centre cascade.
  await prisma.workbookSale.deleteMany({ where: { center: { slug: SLUG_D } } });
  await prisma.center.deleteMany({ where: { slug: { in: [SLUG_A, SLUG_B, SLUG_C, SLUG_D] } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: "analytics-check-" } } });
  // Global catalog rows (M13) don't cascade away with the centers above.
  await prisma.catalogSubject.deleteMany({ where: { nameEn: { startsWith: "Analytics-Check" } } });
  await prisma.catalogGrade.deleteMany({ where: { nameEn: { startsWith: "Analytics-Check" } } });
}

async function makeTeacher(centerId: string, email: string, createdAt: Date) {
  const user = await prisma.user.create({
    data: { firstName: "T", lastName: email, email, locale: "en", createdAt },
  });
  const membership = await prisma.membership.create({
    data: scopedData(centerId, {
      userId: user.id,
      role: "TEACHER",
      firstName: "T",
      lastName: email,
      email,
      joinedAt: createdAt,
      createdAt,
    }),
  });
  return { user, membership };
}

async function makeStudent(centerId: string, code: string, createdAt: Date) {
  const user = await prisma.user.create({
    data: { firstName: "S", lastName: code, locale: "en", createdAt },
  });
  const profile = await prisma.studentProfile.create({
    data: scopedData(centerId, {
      userId: user.id,
      studentCode: code,
      firstName: "S",
      lastName: code,
      createdAt,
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

async function payFor(
  centerId: string,
  sessionId: string,
  studentProfileId: string,
  actorId: string,
) {
  const attendee = await createAttendance(prisma, {
    centerId,
    sessionId,
    studentProfileId,
    enrollmentId: null,
    isDropIn: true,
    recordedBy: actorId,
  }, { historicalBackfill: true, status: "PRESENT" });
  const methodId = await fixtureMethodId(centerId);
  const result = await prisma.$transaction((tx) =>
    recordPayment(tx, centerId, attendee.id, methodId, actorId, { historicalBackfill: true }),
  );
  if (!result.ok) throw new Error(`recordPayment failed: ${result.error}`);
  return result.payment;
}

const IN_RANGE_FROM = new Date("2026-02-01T00:00:00Z");
const IN_RANGE_TO = new Date("2026-02-28T00:00:00Z");
const BEFORE_RANGE = new Date("2026-01-15T00:00:00Z");
const IN_RANGE_1 = new Date("2026-02-05T00:00:00Z");
const IN_RANGE_2 = new Date("2026-02-20T00:00:00Z");
const AFTER_RANGE = new Date("2026-03-05T00:00:00Z");
const PRICE = 12_000; // 120 EGP

async function main() {
  await cleanup();

  console.log("Permission map (no database needed)");
  check(
    "RECEPTIONIST cannot view analytics.center.view — no path to /analytics at all",
    !can("RECEPTIONIST", "analytics.center.view"),
  );
  check(
    "RECEPTIONIST cannot view center.profit.view by default (no grants)",
    !can("RECEPTIONIST", "center.profit.view"),
  );
  check(
    "RECEPTIONIST cannot manage expenses — no path to /expenses at all",
    !can("RECEPTIONIST", "expense.manage"),
  );
  check(
    "A centre CAN now grant RECEPTIONIST analytics.center.view via the matrix (M12 opens this beyond the old narrow allowlist)",
    can("RECEPTIONIST", "analytics.center.view", { "analytics.center.view": true }),
  );
  check(
    "OWNER can view analytics and expenses (seeded baseline grants)",
    can("OWNER", "analytics.center.view", { "analytics.center.view": true }) &&
      can("OWNER", "expense.manage", { "expense.manage": true }),
  );

  console.log("\nDatabase-backed checks");

  const centerA = await prisma.center.create({
    data: { slug: SLUG_A, name: "Analytics A", organization: { create: { name: "Analytics A" } } },
  });
  const centerB = await prisma.center.create({
    data: { slug: SLUG_B, name: "Analytics B", organization: { create: { name: "Analytics B" } } },
  });

  const { user: teacher1, membership: membership1 } = await makeTeacher(
    centerA.id,
    "analytics-check-teacher-1@kayedu.test",
    BEFORE_RANGE,
  );
  const { user: teacher2 } = await makeTeacher(
    centerA.id,
    "analytics-check-teacher-2@kayedu.test",
    IN_RANGE_1, // "new" within the Feb range
  );
  // An inactive teacher — proves teacherCounts.active differs from .total.
  const { membership: inactiveMembership } = await makeTeacher(
    centerA.id,
    "analytics-check-teacher-3@kayedu.test",
    BEFORE_RANGE,
  );
  await prisma.membership.update({ where: { id: inactiveMembership.id }, data: { active: false } });

  const actorId = teacher1.id;
  // Global catalog rows (M13) — no centerId; ClassGroup references them directly.
  const subjectA = await prisma.catalogSubject.create({
    data: { nameAr: "Analytics-Check Math", nameEn: "Analytics-Check Math" },
  });
  const gradeA = await prisma.catalogGrade.create({
    data: { nameAr: "Analytics-Check Grade 10", nameEn: "Analytics-Check Grade 10" },
  });

  const class1 = await prisma.classGroup.create({
    data: scopedData(centerA.id, {
      startDate: new Date("2026-01-01"), endDate: new Date("2027-12-31"), // R4 fixture shape: a class period is required
      teacherId: teacher1.id,
      subjectId: subjectA.id,
      gradeId: gradeA.id,
      price: PRICE,
      centerShareType: "FIXED",
      centerShareValue: 1_500, // 15 EGP
    }),
  });
  const class2 = await prisma.classGroup.create({
    data: scopedData(centerA.id, {
      startDate: new Date("2026-01-01"), endDate: new Date("2027-12-31"), // R4 fixture shape: a class period is required
      teacherId: teacher2.id,
      subjectId: subjectA.id,
      gradeId: gradeA.id,
      price: PRICE,
      centerShareType: "PERCENTAGE",
      centerShareValue: 15,
    }),
  });

  const studentInRange = await makeStudent(centerA.id, "AN001", IN_RANGE_1);
  const studentBefore = await makeStudent(centerA.id, "AN002", BEFORE_RANGE);

  // ── Payments: two for teacher1 inside the range, one for teacher2 inside,
  // one for teacher1 before the range, one after — only the in-range ones
  // for the queried window should ever be summed.
  const sessionT1InRange1 = await makeSession(centerA.id, class1.id, teacher1.id, PRICE, IN_RANGE_1);
  const paymentT1a = await payFor(centerA.id, sessionT1InRange1.id, studentInRange.profile.id, actorId);

  const sessionT1InRange2 = await makeSession(centerA.id, class1.id, teacher1.id, PRICE, IN_RANGE_2);
  const paymentT1b = await payFor(centerA.id, sessionT1InRange2.id, studentBefore.profile.id, actorId);

  const sessionT2InRange = await makeSession(centerA.id, class2.id, teacher2.id, PRICE, IN_RANGE_1);
  const paymentT2 = await payFor(centerA.id, sessionT2InRange.id, studentInRange.profile.id, actorId);

  const sessionBeforeRange = await makeSession(centerA.id, class1.id, teacher1.id, PRICE, BEFORE_RANGE);
  await payFor(centerA.id, sessionBeforeRange.id, studentBefore.profile.id, actorId);

  const sessionAfterRange = await makeSession(centerA.id, class1.id, teacher1.id, PRICE, AFTER_RANGE);
  await payFor(centerA.id, sessionAfterRange.id, studentInRange.profile.id, actorId);

  check(
    "Every recorded payment carries the session's teacherId snapshot",
    paymentT1a.teacherId === teacher1.id && paymentT2.teacherId === teacher2.id,
  );

  // ── Expenses: one in range, one before it.
  const category = await prisma.expenseCategory.create({
    data: scopedData(centerA.id, { name: "Rent" }),
  });
  await prisma.expense.create({
    data: scopedData(centerA.id, {
      categoryId: category.id,
      amount: 5_000_00, // 5,000 EGP
      date: IN_RANGE_1,
      recordedBy: actorId,
    }),
  });
  await prisma.expense.create({
    data: scopedData(centerA.id, {
      categoryId: category.id,
      amount: 1_000_00,
      date: BEFORE_RANGE,
      recordedBy: actorId,
    }),
  });

  const range = { from: IN_RANGE_FROM, to: IN_RANGE_TO };

  // ── 1. Revenue totals reconcile exactly with the in-range payments ───────
  const expectedCollected = paymentT1a.amount + paymentT1b.amount + paymentT2.amount;
  const expectedCenterShare =
    paymentT1a.centerShareSnapshot + paymentT1b.centerShareSnapshot + paymentT2.centerShareSnapshot;
  const totals = await revenueTotals(prisma, centerA.id, range);
  check(
    "revenueTotals sums exactly the 3 in-range payments — not the out-of-range ones",
    totals.collected === expectedCollected &&
      totals.centerShare === expectedCenterShare &&
      totals.paymentCount === 3,
    JSON.stringify({ totals, expectedCollected, expectedCenterShare }),
  );

  const totalsAllTime = await revenueTotals(prisma, centerA.id, { from: null, to: null });
  check(
    "revenueTotals with null bounds ('all time') includes every payment, in and out of range",
    totalsAllTime.paymentCount === 5,
    `got ${totalsAllTime.paymentCount}`,
  );

  const totalsForTeacher2 = await revenueTotals(prisma, centerA.id, range, teacher2.id);
  check(
    "revenueTotals narrows to one teacher when teacherId is passed",
    totalsForTeacher2.paymentCount === 1 && totalsForTeacher2.collected === paymentT2.amount,
    JSON.stringify(totalsForTeacher2),
  );

  // ── 2. By-teacher breakdown reconciles per teacher ───────────────────────
  const byTeacher = await revenueByTeacher(prisma, centerA.id, range);
  const t1Row = byTeacher.find((row) => row.teacherId === teacher1.id);
  const t2Row = byTeacher.find((row) => row.teacherId === teacher2.id);
  check(
    "revenueByTeacher groups teacher1's 2 in-range payments correctly",
    t1Row?.paymentCount === 2 && t1Row.collected === paymentT1a.amount + paymentT1b.amount,
    JSON.stringify(t1Row),
  );
  check(
    "revenueByTeacher groups teacher2's 1 in-range payment correctly",
    t2Row?.paymentCount === 1 && t2Row.collected === paymentT2.amount,
    JSON.stringify(t2Row),
  );

  // ── 3. Expenses reconcile, and feed the net figure ───────────────────────
  const expTotals = await expenseTotals(prisma, centerA.id, range);
  check(
    "expenseTotals sums only the in-range expense",
    expTotals.total === 5_000_00 && expTotals.count === 1,
    JSON.stringify(expTotals),
  );
  const net = totals.centerShare - expTotals.total;
  check(
    "Analytics' net figure is centerShare minus expenses for the same range",
    net === expectedCenterShare - 5_000_00,
    `net=${net}`,
  );

  // ── 4. Attendance status counts (Dashboard "today"-style summary) ───────
  const statusCounts = await attendanceStatusCounts(prisma, centerA.id, range);
  check(
    "attendanceStatusCounts counts every PRESENT attendee in range (3 paid attendees)",
    statusCounts.PRESENT === 3,
    JSON.stringify(statusCounts),
  );

  // ── 5. User counts: total/active/new ─────────────────────────────────────
  const sCounts = await studentCounts(prisma, centerA.id, range);
  check(
    "studentCounts: 2 active students total, 1 new within the range",
    sCounts.total === 2 && sCounts.new === 1,
    JSON.stringify(sCounts),
  );
  const tCounts = await teacherCounts(prisma, centerA.id, range);
  check(
    "teacherCounts: 3 total, 2 active (one deactivated), 1 new within the range",
    tCounts.total === 3 && tCounts.active === 2 && tCounts.new === 1,
    JSON.stringify(tCounts),
  );

  // ── 6. Cross-center isolation ────────────────────────────────────────────
  const centerBTotals = await revenueTotals(prisma, centerB.id, { from: null, to: null });
  check(
    "Center B's revenueTotals sees none of Center A's payments",
    centerBTotals.paymentCount === 0 && centerBTotals.collected === 0,
    JSON.stringify(centerBTotals),
  );
  // ── UI1 (docs/05 entry 82): one Add expense form, one expense ────────────
  await expenseFormCases(prisma, check, { centerId: centerA.id, otherCenterId: centerB.id, categoryId: category.id, actorUserId: actorId, date: IN_RANGE_1 });
  // ── AA1 (D-AA1): a category's two names, and the one that shows ───────────
  check(
    "A category shows its Arabic name in ar and its English one in en, each falling back, then to the old single name",
    expenseCategoryLabel({ name: "Rent", nameEn: "Rent", nameAr: "الإيجار" }, "ar") === "الإيجار" &&
      expenseCategoryLabel({ name: "Rent", nameEn: "Rent", nameAr: "الإيجار" }, "en") === "Rent" &&
      expenseCategoryLabel({ name: "Rent", nameEn: null, nameAr: "الإيجار" }, "en") === "الإيجار" &&
      expenseCategoryLabel({ name: "Rent", nameEn: null, nameAr: null }, "ar") === "Rent",
  );
  check(
    "A category needs both names, in either script (no person-name rule)",
    expenseCategorySchema.safeParse({ locale: "en", nameEn: "إيجار 2", nameAr: "Rent 2" }).success &&
      !expenseCategorySchema.safeParse({ locale: "en", nameEn: "Rent", nameAr: " " }).success &&
      !expenseCategorySchema.safeParse({ locale: "en", nameEn: "", nameAr: "إيجار" }).success,
  );

  const centerBExpenses = await expenseTotals(prisma, centerB.id, { from: null, to: null });
  check(
    "Center B's expenseTotals sees none of Center A's expenses",
    centerBExpenses.total === 0 && centerBExpenses.count === 0,
  );
  const centerBByTeacher = await revenueByTeacher(prisma, centerB.id, { from: null, to: null });
  check("Center B's revenueByTeacher is empty", centerBByTeacher.length === 0);
  check(
    "Center B cannot resolve Center A's ExpenseCategory by id",
    (await scopedFindById(prisma.expenseCategory, centerB.id, category.id)) === null,
  );
  const expenseInA = await prisma.expense.findFirstOrThrow({
    where: scopedWhere(centerA.id, { categoryId: category.id, date: IN_RANGE_1 }),
  });
  check(
    "Center B cannot resolve Center A's Expense by id",
    (await scopedFindById(prisma.expense, centerB.id, expenseInA.id)) === null,
  );
  check(
    "Center A's membership id does not resolve for a Center B TenantContext-style lookup",
    (await scopedFindById(prisma.membership, centerB.id, membership1.id)) === null,
  );

  await checkDiscountLine();
  await checkWorkbookBlock();
  // AA7 (T22) — a refunded payment's discount leaves every reader at once.
  await refundedDiscountCases(prisma, check);

  // BUG1 — money by payment method.
  await moneyByMethodCases(prisma, check);
  await correctedAnalyticsCases(prisma, check);
  // BUG8 — a teacher's earnings in parts.
  await earningsPartCases(prisma, check);
}

// ── Y11 (D-Y11 item 8): the Discounts line reconciles from snapshots ─────────
//
// Its own centre (SLUG_C), so no fixture or count the checks above rely on
// changes. Each bearer, one refunded discounted payment and one voided one.
async function checkDiscountLine() {
  console.log("\nY11 — Discounts line");
  const center = await prisma.center.create({
    data: { slug: SLUG_C, name: "Analytics C", organization: { create: { name: "Analytics C" } } },
  });
  const { user: teacher } = await makeTeacher(center.id, "analytics-check-teacher-c1@kayedu.test", BEFORE_RANGE);
  const { user: staff1 } = await makeTeacher(center.id, "analytics-check-staff-c1@kayedu.test", BEFORE_RANGE);
  const { user: staff2 } = await makeTeacher(center.id, "analytics-check-staff-c2@kayedu.test", BEFORE_RANGE);
  const subject = await prisma.catalogSubject.create({ data: { nameAr: "Analytics-Check C", nameEn: "Analytics-Check C" } });
  const grade = await prisma.catalogGrade.create({ data: { nameAr: "Analytics-Check C", nameEn: "Analytics-Check C" } });
  const klass = await prisma.classGroup.create({
    data: scopedData(center.id, {
      startDate: new Date("2026-01-01"), endDate: new Date("2027-12-31"),
      teacherId: teacher.id, subjectId: subject.id, gradeId: grade.id,
      price: PRICE, centerShareType: "PERCENTAGE", centerShareValue: 25,
    }),
  });
  const session = await makeSession(center.id, klass.id, teacher.id, PRICE, IN_RANGE_1);
  const methodId = await fixtureMethodId(center.id);
  let code = 0;
  const pay = async (actorId: string, discount?: PaymentDiscountChoice) => {
    code += 1;
    const { profile } = await makeStudent(center.id, `AC${code}`, BEFORE_RANGE);
    const attendee = await createAttendance(prisma, {
      centerId: center.id, sessionId: session.id, studentProfileId: profile.id,
      enrollmentId: null, isDropIn: true, recordedBy: actorId,
    }, { historicalBackfill: true, status: "PRESENT" });
    const result = await prisma.$transaction((tx) =>
      recordPayment(tx, center.id, attendee.id, methodId, actorId, { historicalBackfill: true, discount }),
    );
    if (!result.ok) throw new Error(`recordPayment failed: ${result.error}`);
    return result.payment;
  };
  const reason = "Analytics check";
  await pay(staff1.id); // undiscounted: 120
  await pay(staff1.id, { mode: "custom", input: { kind: "PERCENT", value: 10, bearer: "BRANCH" }, reason }); // −12 branch
  const refunded = await pay(staff1.id, { mode: "custom", input: { kind: "FIXED", value: 2_000, bearer: "TEACHER" }, reason }); // −20 teacher
  await pay(staff2.id, { mode: "custom", input: { kind: "FIXED", value: 3_000, bearer: "SPLIT", branchPart: 1_000 }, reason }); // −10/−20
  const voided = await pay(staff2.id, { mode: "custom", input: { kind: "PERCENT", value: 10, bearer: "BRANCH" }, reason });
  await prisma.$transaction((tx) => refundPayment(tx, center.id, refunded.id, "Gone", staff1.id, { historicalBackfill: true }));
  await prisma.$transaction((tx) => voidPayment(tx, center.id, voided.id, "Mistake", staff2.id, { historicalBackfill: true }));

  const range = { from: IN_RANGE_FROM, to: IN_RANGE_TO };
  const [discounts, revenue, refunds] = await Promise.all([
    discountTotals(prisma, center.id, range),
    revenueTotals(prisma, center.id, range),
    refundTotals(prisma, center.id, range),
  ]);
  // AA7 OLD → NEW (given, D-AA7-1): discounts given are over payments neither
  // voided nor refunded. The refunded one (−20, the teacher's) was counted: 3
  // payments, 62 EGP, teachers 40.
  check(
    "Discounts: 2 discounted payments (neither the voided nor the refunded one counts), total 42 EGP = branch 22 + teachers 20",
    discounts.count === 2 && discounts.total === 4_200 && discounts.centerPart === 2_200 && discounts.teacherPart === 2_000,
    JSON.stringify(discounts),
  );
  // AA7 (D-AA7-1), OLD → NEW approved at AA13 (item 9): was gross 480, less refunds too.
  check(
    "gross − discounts = collected, read off the frozen columns",
    discounts.gross === 36_000 && discounts.gross - discounts.total === revenue.collected,
    JSON.stringify({ discounts, revenue, refunds }),
  );
  check(
    "The shares are already net: centre + teacher = collected",
    revenue.centerShare + revenue.teacherShare === revenue.collected,
    JSON.stringify(revenue),
  );
  const byStaff = await discountsByStaff(prisma, center.id, range);
  const one = byStaff.find((row) => row.userId === staff1.id);
  const two = byStaff.find((row) => row.userId === staff2.id);
  check(
    "By the staff member who gave them: 30 EGP over 1 payment, then 12 EGP over 1 (a voided or refunded one never counts)",
    byStaff.length === 2 && one?.total === 1_200 && one.count === 1 && two?.total === 3_000 && two.count === 1 &&
      byStaff.reduce((sum, row) => sum + row.total, 0) === discounts.total,
    JSON.stringify(byStaff),
  );
  const forTeacher = await discountTotals(prisma, center.id, range, teacher.id);
  check("A teacher filter reads the same rows (their sessions)", forTeacher.total === discounts.total);
  const outside = await discountTotals(prisma, center.id, { from: AFTER_RANGE, to: AFTER_RANGE });
  check("Outside the range: nothing", outside.count === 0 && outside.total === 0);
  const centerA = await prisma.center.findFirstOrThrow({ where: { slug: SLUG_A } });
  const other = await discountTotals(prisma, centerA.id, { from: null, to: null });
  check("Another centre's Discounts line sees none of these", other.total === 0, JSON.stringify(other));

  await checkDiscountsPage({ centerId: center.id, centerAId: centerA.id, classId: klass.id, teacherId: teacher.id, staff1Id: staff1.id, methodId, range });
}

// ── Z5 (D-Z05 item 2): the Discounts page reconciles from snapshots ──────────
//
// OLD → NEW (allowed by the Z5 prompt): the by-staff list left the main
// Analytics page for /analytics/discounts — same figures, same reader
// (`discountsByStaff`, asserted above unchanged). Added: a second session
// with a session-wide percent split (20 %, the branch bears 25 % of it) and
// one payment taking it; then every grouping on the page adds up to
// `discountTotals` over the same range.
async function checkDiscountsPage(fx: {
  centerId: string;
  centerAId: string;
  classId: string;
  teacherId: string;
  staff1Id: string;
  methodId: string;
  range: { from: Date; to: Date };
}) {
  console.log("\nZ5 — the Discounts page");
  const second = await makeSession(fx.centerId, fx.classId, fx.teacherId, PRICE, IN_RANGE_2);
  const set = await setSessionDiscount(
    prisma, fx.centerId, second.id,
    { input: { kind: "PERCENT", value: 20, bearer: "SPLIT", branchPercent: 25 }, reason: "Analytics check" },
    fx.staff1Id, { historicalBackfill: true },
  );
  if (!set.ok) throw new Error(`setSessionDiscount failed: ${set.error}`);
  const { profile } = await makeStudent(fx.centerId, "AC-Z5", BEFORE_RANGE);
  const attendee = await createAttendance(prisma, {
    centerId: fx.centerId, sessionId: second.id, studentProfileId: profile.id,
    enrollmentId: null, isDropIn: true, recordedBy: fx.staff1Id,
  }, { historicalBackfill: true, status: "PRESENT" });
  const paid = await prisma.$transaction((tx) =>
    recordPayment(tx, fx.centerId, attendee.id, fx.methodId, fx.staff1Id, { historicalBackfill: true }),
  );
  check(
    "The session-wide percent split freezes D 24 = branch 6 + teacher 18 on the payment",
    paid.ok && paid.payment.discountSource === "SESSION" && paid.payment.discountSnapshot === 2_400 &&
      paid.payment.discountCenterPartSnapshot === 600 && paid.payment.discountTeacherPartSnapshot === 1_800 &&
      paid.payment.discountSplitKind === "PERCENT" && paid.payment.discountSplitValue === 25,
    JSON.stringify(paid),
  );

  const [totals, byStaff, byTeacher, bySession, sessionWide] = await Promise.all([
    discountTotals(prisma, fx.centerId, fx.range),
    discountsByStaff(prisma, fx.centerId, fx.range),
    discountsByTeacher(prisma, fx.centerId, fx.range),
    discountsBySession(prisma, fx.centerId, fx.range),
    sessionWideDiscounts(prisma, fx.centerId, fx.range),
  ]);
  check(
    "Totals: 3 discounted payments, 66 EGP = branch 28 + teachers 38",
    totals.count === 3 && totals.total === 6_600 && totals.centerPart === 2_800 && totals.teacherPart === 3_800,
    JSON.stringify(totals),
  );
  const sum = (rows: { total: number; centerPart: number; teacherPart: number; count: number }[]) =>
    rows.reduce(
      (acc, row) => ({
        total: acc.total + row.total,
        centerPart: acc.centerPart + row.centerPart,
        teacherPart: acc.teacherPart + row.teacherPart,
        count: acc.count + row.count,
      }),
      { total: 0, centerPart: 0, teacherPart: 0, count: 0 },
    );
  const reconciles = (rows: Parameters<typeof sum>[0]) => {
    const s = sum(rows);
    return s.total === totals.total && s.centerPart === totals.centerPart && s.teacherPart === totals.teacherPart && s.count === totals.count;
  };
  check("By who gave them: the rows add up to the totals (total, both parts, count)", reconciles(byStaff), JSON.stringify(byStaff));
  check(
    "By teacher: one teacher, the branch bore 28 and the teacher 38 on their sessions — the totals",
    byTeacher.length === 1 && byTeacher[0]?.teacherId === fx.teacherId && reconciles(byTeacher),
    JSON.stringify(byTeacher),
  );
  check(
    "By session: two sessions, the larger first (42 then 24), adding up to the totals",
    bySession.sessionCount === 2 && bySession.rows.length === 2 && bySession.rows[0]?.total === 4_200 &&
      bySession.rows[1]?.sessionId === second.id && bySession.rows[1]?.total === 2_400 && reconciles(bySession.rows),
    JSON.stringify(bySession),
  );
  const top = await discountsBySession(prisma, fx.centerId, fx.range, 1);
  check("The session list is capped, and still says how many sessions had a discount", top.rows.length === 1 && top.sessionCount === 2, JSON.stringify(top));
  check(
    "Session-wide: the second session's discount, PERCENT split 25, set by who set it, one payment used it for 24 EGP",
    sessionWide.length === 1 && sessionWide[0]?.sessionId === second.id && sessionWide[0].branchPercent === 25 &&
      sessionWide[0].branchPart === null && sessionWide[0].setBy === fx.staff1Id && sessionWide[0].paymentCount === 1 &&
      sessionWide[0].total === 2_400,
    JSON.stringify(sessionWide),
  );
  const labels = await discountSessionLabels(prisma, fx.centerId, bySession.rows.map((row) => row.sessionId));
  check("Each listed session resolves its label in this centre", labels.length === 2, JSON.stringify(labels.map((row) => row.id)));
  const outside = await discountsBySession(prisma, fx.centerId, { from: AFTER_RANGE, to: AFTER_RANGE });
  check("Outside the range: no session, no session-wide discount", outside.sessionCount === 0 && (await sessionWideDiscounts(prisma, fx.centerId, { from: AFTER_RANGE, to: AFTER_RANGE })).length === 0);
  const [otherTeacher, otherSessions, otherWide, otherLabels] = await Promise.all([
    discountsByTeacher(prisma, fx.centerAId, { from: null, to: null }),
    discountsBySession(prisma, fx.centerAId, { from: null, to: null }),
    sessionWideDiscounts(prisma, fx.centerAId, { from: null, to: null }),
    discountSessionLabels(prisma, fx.centerAId, [second.id]),
  ]);
  check(
    "Another centre sees none of these (by teacher, by session, session-wide, labels)",
    !otherTeacher.some((row) => row.teacherId === fx.teacherId) &&
      !otherSessions.rows.some((row) => row.sessionId === second.id) &&
      !otherWide.some((row) => row.sessionId === second.id) && otherLabels.length === 0,
  );

  // Static: where the figures are shown, and under which rules.
  const root = join(import.meta.dirname, "..");
  const main = readSource(join(root, "app", "[locale]", "(center)", "analytics", "page.tsx"));
  const page = readSource(join(root, "app", "[locale]", "(center)", "analytics", "discounts", "page.tsx"));
  const scope = readSource(join(root, "app", "[locale]", "(center)", "analytics", "rollup-scope.ts"));
  check(
    "Analytics keeps one Discounts summary (discountTotals) with a link to the Discounts page, and no by-staff list (static)",
    /discountTotals\(prisma, centerId, range, filters\.teacherId\)/.test(main) && !/discountsByStaff/.test(main) &&
      /ROUTES\.centerAnalyticsDiscounts/.test(main),
  );
  check(
    "The Discounts page: analytics.center.view, the centre window, the teacher window for by-teacher (static)",
    /requirePermission\(ctx, "analytics\.center\.view"\)/.test(page) &&
      /clampRangeToVisibility\(requested, visibilityWindowFloor\(ctx, now\)\)/.test(page) &&
      /clampRangeToVisibility\(requested, teacherVisibilityWindowFloor\(ctx, now\)\)/.test(page) &&
      /discountsByTeacher\(prisma, scope\.centerId, scope\.teacherRange\)/.test(page) &&
      /discountsByStaff\(prisma, scope\.centerId, scope\.range\)/.test(page),
  );
  check(
    "The Discounts page's roll-up reads each branch under its own permission and windows (static)",
    /can\(role, "analytics\.center\.view", grants\)/.test(scope) &&
      /visibilityWindowFloor\(scope, now\)/.test(scope) && /teacherVisibilityWindowFloor\(scope, now\)/.test(scope),
  );
}

// ── Y13 (D-Y13 item 5): the Workbooks block reconciles from snapshots ────────
//
// Its own centre (SLUG_D). Three sales inside the range (one voided), one
// after it; the block reads the frozen sale snapshots, non-voided only, on
// the branch's own calendar day.
async function checkWorkbookBlock() {
  console.log("\nY13 — Workbooks block");
  const center = await prisma.center.create({
    data: { slug: SLUG_D, name: "Analytics D", organization: { create: { name: "Analytics D" } } },
  });
  const { user: teacher } = await makeTeacher(center.id, "analytics-check-teacher-d1@kayedu.test", BEFORE_RANGE);
  const { user: other } = await makeTeacher(center.id, "analytics-check-teacher-d2@kayedu.test", BEFORE_RANGE);
  const methodId = await fixtureMethodId(center.id);
  const make = async (teacherId: string, price: number, type: "FIXED" | "PERCENTAGE", value: number) => {
    const created = await prisma.$transaction((tx) =>
      createWorkbook(tx, { centerId: center.id, teacherId, classGroupId: null, title: "Analytics-Check book", price, centerShareType: type, centerShareValue: value, actorUserId: teacherId }),
    );
    if (!created.ok) throw new Error(`createWorkbook: ${created.error}`);
    await prisma.$transaction((tx) =>
      recordStockMovement(tx, { centerId: center.id, workbookId: created.workbookId, kind: "RECEIVED", quantity: 50, note: null, actorUserId: teacherId }),
    );
    return created.workbookId;
  };
  const fixed = await make(teacher.id, 10_000, "FIXED", 2_500); // 25 EGP a copy to the branch
  const percent = await make(other.id, 7_000, "PERCENTAGE", 15); // 10.50 EGP a copy
  const midday = (day: Date) => new Date(day.getTime() + 12 * 3_600_000);
  const sell = async (workbookId: string, quantity: number, at: Date) => {
    const sold = await prisma.$transaction((tx) =>
      sellWorkbook(tx, { centerId: center.id, workbookId, quantity, paymentMethodId: methodId, buyer: { kind: "walkIn", name: null }, actorUserId: teacher.id, now: at }),
    );
    if (!sold.ok) throw new Error(`sellWorkbook: ${sold.error}`);
    return sold.sale;
  };
  await sell(fixed, 2, midday(IN_RANGE_1)); // 200: branch 50, teacher 150
  await sell(percent, 3, midday(IN_RANGE_2)); // 210: branch 31.50, teacher 178.50
  const voided = await sell(fixed, 1, midday(IN_RANGE_2));
  await prisma.$transaction((tx) => voidWorkbookSale(tx, { centerId: center.id, saleId: voided.id, reason: "Analytics check", actorUserId: teacher.id }));
  await sell(fixed, 4, midday(AFTER_RANGE));

  const range = { from: IN_RANGE_FROM, to: IN_RANGE_TO };
  const block = await workbookSalesTotals(prisma, center.id, range, "Africa/Cairo");
  check(
    "Workbooks: 2 sales in the range (the voided one never counts) — total 410 EGP = branch 81.50 + teachers 328.50, 5 copies",
    block.sales === 2 && block.copies === 5 && block.total === 41_000 && block.branchShare === 8_150 && block.teacherShare === 32_850,
    JSON.stringify(block),
  );
  check("The two frozen shares add up to the total", block.branchShare + block.teacherShare === block.total);
  const oneTeacher = await workbookSalesTotals(prisma, center.id, range, "Africa/Cairo", teacher.id);
  check("A teacher filter reads only that teacher's workbooks' sales", oneTeacher.total === 20_000 && oneTeacher.branchShare === 5_000);
  const after = await workbookSalesTotals(prisma, center.id, { from: AFTER_RANGE, to: AFTER_RANGE }, "Africa/Cairo");
  check("A sale counts on the branch's own calendar day (the day after the range: 1 sale, 400 EGP)", after.sales === 1 && after.total === 40_000);
  const rollup = await workbookSalesTotalsRollup(prisma, [{ id: center.id, timeZone: "Africa/Cairo" }], range);
  check("The roll-up equals the branch's own figure (one branch at a time, summed in memory)", rollup.total === block.total && rollup.branchShare === block.branchShare);
  const centerA = await prisma.center.findFirstOrThrow({ where: { slug: SLUG_A } });
  const elsewhere = await workbookSalesTotals(prisma, centerA.id, { from: null, to: null }, "Africa/Cairo");
  check("Another centre's Workbooks block sees none of these", elsewhere.sales === 0 && elsewhere.total === 0);
  const page = readSource(join(import.meta.dirname, "..", "app", "[locale]", "(center)", "analytics", "page.tsx"));
  check(
    "The branch share counts as branch revenue: Net = sessions' centre share + workbook branch share − expenses (static)",
    /const net = revenue\.centerShare \+ workbooks\.branchShare - expenses\.total;/.test(page),
  );

  // Z6 (D-Z06 items 6–7) — a deleted workbook keeps counting. Settle the
  // percent workbook (pay what is owed, return the rest), delete it, and
  // read every figure again: nothing moves.
  const owedNow = 3 * (7_000 - Math.round((7_000 * 15) / 100));
  await prisma.$transaction((tx) =>
    payWorkbookTeacher(tx, { centerId: center.id, workbookId: percent, kind: "PAYOUT", amount: owedNow, note: null, actorUserId: teacher.id }),
  );
  await prisma.$transaction((tx) =>
    recordStockMovement(tx, { centerId: center.id, workbookId: percent, kind: "RETURNED", quantity: 47, note: null, actorUserId: teacher.id }),
  );
  const lineBefore = await teacherWorkbookLine(prisma, center.id, other.id, { from: null, to: null }, "Africa/Cairo");
  const removed = await prisma.$transaction((tx) => deleteWorkbook(tx, { centerId: center.id, workbookId: percent, actorUserId: teacher.id }));
  const blockAfter = await workbookSalesTotals(prisma, center.id, range, "Africa/Cairo");
  const otherAfter = await workbookSalesTotals(prisma, center.id, range, "Africa/Cairo", other.id);
  const rollupAfter = await workbookSalesTotalsRollup(prisma, [{ id: center.id, timeZone: "Africa/Cairo" }], range);
  const lineAfter = await teacherWorkbookLine(prisma, center.id, other.id, { from: null, to: null }, "Africa/Cairo");
  check(
    "Z6: a deleted workbook keeps counting — the Workbooks block, its teacher filter and the roll-up are unchanged after the delete",
    removed.ok &&
      JSON.stringify(blockAfter) === JSON.stringify(block) &&
      otherAfter.total === 21_000 && otherAfter.copies === 3 &&
      rollupAfter.total === block.total && rollupAfter.branchShare === block.branchShare,
    JSON.stringify([removed, blockAfter, otherAfter]),
  );
  check(
    "Z6: the teacher's Workbooks line (Earnings, the teacher page) still counts the deleted workbook: 3 copies, earned = paid, owed 0",
    JSON.stringify(lineAfter) === JSON.stringify(lineBefore) &&
      lineAfter.any && lineAfter.copies === 3 && lineAfter.earned === owedNow && lineAfter.paid === owedNow && lineAfter.owed === 0,
    JSON.stringify(lineAfter),
  );

  // Z7 (D-Z07 item 7) — "Workbooks and codes": each kind's line. Before any
  // code sale the CODE line is empty and the WORKBOOK line is the whole
  // block; then a codes product (EGP 150 a code, 20 %) sells 2 codes in the
  // range and 1 after it — the block grows by exactly the CODE line.
  check(
    "Z7: before any code sale the CODE line is empty and the WORKBOOK line is the whole block",
    block.byKind.CODE.sales === 0 && block.byKind.CODE.total === 0 &&
      block.byKind.WORKBOOK.total === block.total && block.byKind.WORKBOOK.copies === block.copies,
    JSON.stringify(block.byKind),
  );
  const codesProduct = await prisma.$transaction((tx) =>
    createWorkbook(tx, { centerId: center.id, teacherId: other.id, classGroupId: null, title: "Analytics-Check codes", price: 15_000, centerShareType: "PERCENTAGE", centerShareValue: 20, kind: "CODE", actorUserId: other.id }),
  );
  if (!codesProduct.ok) throw new Error(`createWorkbook CODE: ${codesProduct.error}`);
  // AA8 (D-AA8-5): code cards are a quantity — four received, no code text.
  await prisma.$transaction((tx) =>
    recordStockMovement(tx, { centerId: center.id, workbookId: codesProduct.workbookId, kind: "RECEIVED", quantity: 4, note: null, actorUserId: other.id }),
  );
  await sell(codesProduct.workbookId, 2, midday(IN_RANGE_2)); // 300: branch 60, teacher 240
  await sell(codesProduct.workbookId, 1, midday(AFTER_RANGE));
  const withCodes = await workbookSalesTotals(prisma, center.id, range, "Africa/Cairo");
  check(
    "Z7: the CODE line is the 2 codes sold in the range (EGP 300 = branch 60 + teacher 240); the WORKBOOK line is unchanged",
    withCodes.byKind.CODE.sales === 1 && withCodes.byKind.CODE.copies === 2 && withCodes.byKind.CODE.total === 30_000 &&
      withCodes.byKind.CODE.branchShare === 6_000 && withCodes.byKind.CODE.teacherShare === 24_000 &&
      JSON.stringify(withCodes.byKind.WORKBOOK) === JSON.stringify(block.byKind.WORKBOOK),
    JSON.stringify(withCodes.byKind),
  );
  check(
    "Z7: the block's totals are the two lines' sums (total, shares, copies and codes, sales)",
    withCodes.total === block.total + 30_000 && withCodes.branchShare === block.branchShare + 6_000 &&
      withCodes.teacherShare === block.teacherShare + 24_000 && withCodes.copies === block.copies + 2 && withCodes.sales === block.sales + 1,
  );
  const rollupCodes = await workbookSalesTotalsRollup(prisma, [{ id: center.id, timeZone: "Africa/Cairo" }], range);
  check(
    "Z7: the roll-up sums each kind's line as the branch reads it",
    JSON.stringify(rollupCodes.byKind) === JSON.stringify(withCodes.byKind) && rollupCodes.total === withCodes.total,
  );
  const codeLine = await teacherWorkbookLine(prisma, center.id, other.id, { from: null, to: null }, "Africa/Cairo");
  check(
    "Z7: the teacher's line counts codes apart — 3 codes of 6 sold (copies include them); earned grows by their teacher share",
    codeLine.codes === 3 && codeLine.copies === 6 && codeLine.earned === owedNow + 3 * 12_000 && codeLine.owed === 3 * 12_000,
    JSON.stringify(codeLine),
  );
  check(
    "Z7: Analytics titles the block \"Workbooks and codes\" and shows each kind's line (static)",
    /workbooks\.byKind\[kind\]/.test(page) && /\(\["WORKBOOK", "CODE"\] as const\)/.test(page),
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
      console.error(`\n${failures} analytics check(s) failed.`);
      process.exit(1);
    }
    console.log("\nAll analytics checks passed.");
  });
