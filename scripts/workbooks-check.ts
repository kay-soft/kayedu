/**
 * Workbooks check — the Y13 gate (docs/03-build-order.md "Y13", D-Y13).
 *
 * Run with:  KAYEDU_ENV=staging npm run check:workbooks
 *
 * Exercises the real production code — `lib/db/workbooks.ts` (the one writer
 * every workbook Server Action calls, on the same kind of transaction),
 * `lib/money.ts`'s `workbookSaleSplit`, `scopedWith(…).workbooks*` (the reads
 * the pages use), the analytics read and the permission catalogue — against
 * throwaway centres, and asserts:
 *  1. creation rules: the teacher is an ACTIVE TEACHER here, a class is that
 *     teacher's, the cut is valid for the price;
 *  2. stock never goes negative — out-movements and sales beyond stock are
 *     refused, also under parallel sales of the last copies;
 *  3. snapshots are frozen: a price or cut change moves no recorded sale, and
 *     a stale form's price is refused;
 *  4. a void restores stock and leaves every total;
 *  5. the teacher's position math with advances and payouts;
 *  6. a sale (or void, or read) at another branch is refused;
 *  7. a teacher sees only their own workbooks, and the ceilings hold;
 *  8. audit rows carry ids, quantities and amounts only — no text;
 *  9. the database's own CHECKs.
 * Y14 (D-Y14) adds section 10 — workbooks bought at a session:
 * 10. what a session offers (its class's, attached ones) and the attach
 *     rules; the check-in's payment and its workbook sales on ONE
 *     transaction that rolls back together; out of stock refuses only that
 *     workbook (the payment and the other sale stand); stock and money
 *     reconcile (the receipt's Workbooks totals, the attendance money
 *     unchanged); voiding the payment leaves the sale; a session not today or
 *     closed sells nothing; the three callers sell on the payment's own
 *     transaction (static).
 * Z6 (D-Z06) adds section 11 — stock, buyers and deleting:
 * 11. a workbook created with copies (one RECEIVED movement at its price);
 *     restock at a new price (later sales only; the movement records it);
 *     out of stock at 0 by a sale, a return or an adjustment, active again
 *     by receiving or a void; the three buyer rules (the class's enrolment,
 *     an attached session's roster, the warning's tick, no walk-in for
 *     "only"), at the desk too; a workbook that ran out is still reported
 *     out of stock at a session; delete only when empty and settled — a soft
 *     delete that leaves every list, refuses every write, and keeps every
 *     analytics figure; the CHECKs and the migration (static).
 * Z7 (D-Z07) adds section 12 — access codes:
 * 12. the batch parser (trim, blank / repeated / over-long lines by number,
 *     1,000 at most) and the mask; a CODE product (no copies at creation,
 *     listed by kind); Add codes (one RECEIVED movement; codes the product
 *     holds refused by line); sales take codes oldest first — six parallel
 *     sales of 3 codes hand out 3 distinct codes and refuse 3; a void
 *     returns codes, "already used" writes them off; return / write off
 *     chosen codes; a session sale returns its code; the guard and kind
 *     triggers, the CHECK and the unique key; no code in any audit row;
 *     analytics by kind; settle and delete; masking and the migration
 *     (static).
 * Z8 (D-Z08) adds section 13 — a PERSONAL workspace's own products:
 * 13. a workspace product (the forced 0 cut, the owner as teacher) is never
 *     listed, found, sold or voided through a branch's centerId; a sale in
 *     the workspace moves no branch figure (Analytics' block, the teacher's
 *     branch line); the cut and teacher payments are refused there (writer
 *     and triggers).
 * Needs a reachable (staging or local) database; cleans up after itself.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { gatePrisma } from "./lib/gate-db.ts";
import { DEFAULT_ROLE_GRANTS, PERMISSIONS, can, editableActionsFor } from "../lib/auth/permissions.ts";
import { teacherWorkbookLine, workbookSalesTotals } from "../lib/db/analytics.ts";
import { createAttendance } from "../lib/db/attendance.ts";
import { recordPayment, sessionReceiptTotals, voidPayment, writePaymentRecordAudit } from "../lib/db/payments.ts";
import { closeSession } from "../lib/db/session-lifecycle.ts";
import {
  attachSessionWorkbook,
  detachSessionWorkbook,
  offeredWorkbooks,
  sellSessionWorkbooksOrThrow,
  sessionWorkbookTotals,
  SessionWorkbookRefusal,
  workbookOffers,
} from "../lib/db/session-workbooks.ts";
import { forbiddenAuditKey } from "../lib/db/audit-row.ts";
import { provisionCenterBaseline } from "../lib/db/provision.ts";
import { scopedWith } from "../lib/db/scoped.ts";
import { scopedData } from "../lib/db/tenant-scope.ts";
import { createWorkspace } from "../lib/db/workspaces.ts";
import {
  addWorkbookCodes,
  createWorkbook,
  deleteBlocker,
  deleteWorkbook,
  isClassBuyer,
  payWorkbookTeacher,
  recordStockMovement,
  removeWorkbookCodes,
  sellWorkbook,
  updateWorkbook,
  voidWorkbookSale,
  workbookFiguresFor,
} from "../lib/db/workbooks.ts";
import { workbookSaleSplit } from "../lib/money.ts";
import { CODE_MASK, MAX_CODES_PER_BATCH, maskCode, parseCodeBatch } from "../lib/workbook-codes.ts";
import { DEFAULT_TIMEZONE, addDays, todayInTimezone } from "../lib/scheduling.ts";

const prisma = await gatePrisma();
const ROOT = join(import.meta.dirname, "..");

const SLUG_A = "workbooks-check-a";
const SLUG_B = "workbooks-check-b";
const EMAIL = "workbooks-check-";
const TITLE = "Workbooks-Check secret title";
const WALK_IN = "Workbooks-Check walk-in name";
const NOTE = "Workbooks-Check lost in the rain";
const VOID_REASON = "Workbooks-Check returned copy";

let failures = 0;

function check(name: string, passed: boolean, detail = "") {
  if (passed) console.log(`  PASS  ${name}`);
  else {
    failures += 1;
    console.error(`  FAIL  ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

async function cleanup() {
  // A sale's method FK is RESTRICT (like Payment's), and the centre cascade
  // can reach the methods before the sales: remove the sales first.
  await prisma.workbookSale.deleteMany({ where: { center: { slug: { in: [SLUG_A, SLUG_B] } } } });
  await prisma.center.deleteMany({ where: { slug: { in: [SLUG_A, SLUG_B] } } });
  // Z8: the gate's PERSONAL workspace (under its owner's personal organization).
  const owners = await prisma.user.findMany({ where: { email: { startsWith: EMAIL } }, select: { id: true } });
  const personal = await prisma.organization.findMany({ where: { ownerUserId: { in: owners.map((row) => row.id) } }, select: { id: true } });
  const personalIds = personal.map((row) => row.id);
  if (personalIds.length > 0) {
    await prisma.workbookSale.deleteMany({ where: { center: { organizationId: { in: personalIds } } } });
    await prisma.center.deleteMany({ where: { organizationId: { in: personalIds } } });
    await prisma.organization.deleteMany({ where: { id: { in: personalIds } } });
  }
  await prisma.user.deleteMany({ where: { email: { startsWith: EMAIL } } });
}

async function makeCenter(slug: string) {
  const center = await prisma.center.create({
    data: { slug, name: slug, organization: { create: { name: slug } } },
  });
  await prisma.$transaction((tx) => provisionCenterBaseline(tx, center.id));
  return center;
}

async function member(centerId: string, tag: string, role: "MANAGER" | "TEACHER" | "RECEPTIONIST") {
  const email = `${EMAIL}${tag}@kayedu.test`;
  const user = await prisma.user.create({ data: { firstName: tag, lastName: "WBC", email, locale: "en" } });
  await prisma.membership.create({
    data: scopedData(centerId, { userId: user.id, role, joinedAt: new Date(), firstName: tag, lastName: "WBC" }),
  });
  return user;
}

async function student(centerId: string, code: string) {
  const user = await prisma.user.create({ data: { firstName: "S", lastName: code, email: `${EMAIL}${code}@kayedu.test`, locale: "en" } });
  return prisma.studentProfile.create({
    data: scopedData(centerId, { userId: user.id, studentCode: code, firstName: "S", lastName: code }),
  });
}

function ctxFor(centerId: string, role: string) {
  return { center: { id: centerId }, user: { locale: "en" }, role, isPlatformAdmin: false, settings: null };
}

async function main() {
  await cleanup();
  console.log("Workbooks — Y13 (D-Y13)");
  const centerA = await makeCenter(SLUG_A);
  const centerB = await makeCenter(SLUG_B);
  const manager = await member(centerA.id, "manager", "MANAGER");
  const desk = await member(centerA.id, "desk", "RECEPTIONIST");
  const teacher = await member(centerA.id, "teacher", "TEACHER");
  const otherTeacher = await member(centerA.id, "teacher2", "TEACHER");
  const teacherB = await member(centerB.id, "teacher-b", "TEACHER");
  const buyer = await student(centerA.id, "WBC-A1");
  const buyerB = await student(centerB.id, "WBC-B1");
  const [methodA] = await prisma.centerPaymentMethod.findMany({ where: { centerId: centerA.id, active: true }, orderBy: { createdAt: "asc" } });
  const [methodB] = await prisma.centerPaymentMethod.findMany({ where: { centerId: centerB.id, active: true }, orderBy: { createdAt: "asc" } });
  const otherClass = await prisma.classGroup.create({
    data: scopedData(centerA.id, {
      teacherId: otherTeacher.id,
      price: 10_000,
      startDate: new Date("2026-01-01"),
      endDate: new Date("2027-12-31"),
    }),
  });
  const ownClass = await prisma.classGroup.create({
    data: scopedData(centerA.id, {
      teacherId: teacher.id,
      price: 10_000,
      startDate: new Date("2026-01-01"),
      endDate: new Date("2027-12-31"),
    }),
  });

  // ── 1. Creation rules ─────────────────────────────────────────────────────
  console.log("\n1. Creating a workbook");
  const base = { centerId: centerA.id, actorUserId: manager.id, title: TITLE, classGroupId: null as string | null };
  const aboveFixed = await prisma.$transaction((t) =>
    createWorkbook(t, { ...base, teacherId: teacher.id, price: 10_000, centerShareType: "FIXED", centerShareValue: 10_001 }),
  );
  check("A FIXED cut above the price is refused (the class rule)", !aboveFixed.ok && aboveFixed.error === "fixedAbovePrice");
  const badPercent = await prisma.$transaction((t) =>
    createWorkbook(t, { ...base, teacherId: teacher.id, price: 10_000, centerShareType: "PERCENTAGE", centerShareValue: 101 }),
  );
  check("A percent above 100 is refused", !badPercent.ok && badPercent.error === "invalidPercent");
  const foreignTeacher = await prisma.$transaction((t) =>
    createWorkbook(t, { ...base, teacherId: teacherB.id, price: 10_000, centerShareType: "PERCENTAGE", centerShareValue: 20 }),
  );
  check("A teacher of another branch is refused (teacherNotFound)", !foreignTeacher.ok && foreignTeacher.error === "teacherNotFound");
  const wrongClass = await prisma.$transaction((t) =>
    createWorkbook(t, { ...base, teacherId: teacher.id, classGroupId: otherClass.id, price: 10_000, centerShareType: "PERCENTAGE", centerShareValue: 20 }),
  );
  check("Another teacher's class is refused (classNotFound)", !wrongClass.ok && wrongClass.error === "classNotFound");

  // Book 1: EGP 100 a copy, FIXED EGP 15 a copy.
  const created = await prisma.$transaction((t) =>
    createWorkbook(t, { ...base, teacherId: teacher.id, classGroupId: ownClass.id, price: 10_000, centerShareType: "FIXED", centerShareValue: 1_500 }),
  );
  if (!created.ok) throw new Error(`createWorkbook: ${created.error}`);
  const bookId = created.workbookId;
  check("A valid workbook is created, with its workbook.create audit row", (await prisma.auditLog.count({ where: { action: "workbook.create", entityId: bookId } })) === 1);

  // ── 2. Stock ─────────────────────────────────────────────────────────────
  console.log("\n2. Stock never goes negative");
  const stock = (kind: "RECEIVED" | "RETURNED" | "ADJUSTMENT", quantity: number, note: string | null = null) =>
    prisma.$transaction((t) => recordStockMovement(t, { centerId: centerA.id, workbookId: bookId, kind, quantity, note, actorUserId: manager.id }));
  const received = await stock("RECEIVED", 5);
  check("Receiving 5 copies puts 5 on hand", received.ok && received.onHand === 5);
  const overReturn = await stock("RETURNED", 6);
  check("Returning more than on hand is refused (notEnoughStock, 5 on hand)", !overReturn.ok && overReturn.error === "notEnoughStock" && overReturn.onHand === 5);
  const noReason = await stock("ADJUSTMENT", 1, "  ");
  check("An adjustment without a reason is refused", !noReason.ok && noReason.error === "reasonRequired");
  const zero = await stock("RECEIVED", 0);
  check("A zero quantity is refused", !zero.ok && zero.error === "invalidQuantity");
  const adjusted = await stock("ADJUSTMENT", 1, NOTE);
  check("An adjustment of 1 with its reason leaves 4 on hand", adjusted.ok && adjusted.onHand === 4);

  const sell = (input: Partial<Parameters<typeof sellWorkbook>[1]> & { quantity: number }) =>
    prisma.$transaction((t) =>
      sellWorkbook(t, {
        centerId: centerA.id,
        workbookId: bookId,
        paymentMethodId: methodA.id,
        buyer: { kind: "student", studentProfileId: buyer.id },
        actorUserId: desk.id,
        ...input,
      }),
    );
  const overSale = await sell({ quantity: 5 });
  check("A sale beyond the copies on hand is refused (notEnoughStock)", !overSale.ok && overSale.error === "notEnoughStock" && overSale.onHand === 4);

  // Six parallel sales of one copy each against 4 on hand.
  const race = await Promise.all(Array.from({ length: 6 }, () => sell({ quantity: 1 })));
  const raceOk = race.filter((result) => result.ok).length;
  const raceRefused = race.filter((result) => !result.ok && result.error === "notEnoughStock").length;
  const afterRace = await workbookFiguresFor(prisma, centerA.id, bookId);
  check(
    "Under six parallel one-copy sales of 4 on hand, exactly 4 succeed and 2 are refused; 0 left, never below",
    raceOk === 4 && raceRefused === 2 && afterRace.onHand === 0 && afterRace.sold === 4,
    `ok ${raceOk}, refused ${raceRefused}, on hand ${afterRace.onHand}`,
  );

  // ── 3. Frozen snapshots ───────────────────────────────────────────────────
  console.log("\n3. Snapshots frozen after a price or cut change");
  await stock("RECEIVED", 10);
  const first = await sell({ quantity: 2, expectedUnitPrice: 10_000 });
  if (!first.ok) throw new Error(`first sale: ${first.error}`);
  const split1 = workbookSaleSplit(10_000, 2, "FIXED", 1_500);
  check(
    "A sale freezes unit price, amount and both shares from lib/money.ts's per-copy split",
    first.sale.unitPriceSnapshot === 10_000 &&
      first.sale.amount === 20_000 &&
      first.sale.centerShareSnapshot === split1.centerShare &&
      first.sale.teacherShareSnapshot === split1.teacherShare &&
      split1.centerShare === 3_000 &&
      first.sale.methodLabelSnapshot === methodA.name &&
      first.sale.teacherId === teacher.id,
  );
  const edited = await prisma.$transaction((t) =>
    updateWorkbook(t, {
      centerId: centerA.id,
      workbookId: bookId,
      actorUserId: manager.id,
      title: TITLE,
      classGroupId: ownClass.id,
      price: 12_345,
      centerShareType: "PERCENTAGE",
      centerShareValue: 33,
      active: true,
    }),
  );
  check("Editing the price and the cut succeeds, with a workbook.update row", edited.ok && (await prisma.auditLog.count({ where: { action: "workbook.update", entityId: bookId } })) === 1);
  const reread = await prisma.workbookSale.findUniqueOrThrow({ where: { id: first.sale.id } });
  check(
    "The recorded sale keeps every frozen figure after the price and cut changed",
    reread.unitPriceSnapshot === 10_000 && reread.amount === 20_000 && reread.centerShareSnapshot === 3_000 && reread.teacherShareSnapshot === 17_000,
  );
  const stale = await sell({ quantity: 1, expectedUnitPrice: 10_000 });
  check("A form that still shows the old price is refused (priceChanged)", !stale.ok && stale.error === "priceChanged");
  const second = await sell({ quantity: 3, expectedUnitPrice: 12_345 });
  const split2 = workbookSaleSplit(12_345, 3, "PERCENTAGE", 33);
  check(
    "A later sale uses the new price and cut (per copy, rounded, × 3)",
    second.ok &&
      second.sale.amount === 37_035 &&
      second.sale.centerShareSnapshot === split2.centerShare &&
      split2.centerPerCopy === Math.round((12_345 * 33) / 100) &&
      second.sale.centerShareSnapshot + second.sale.teacherShareSnapshot === second.sale.amount,
  );

  // ── 4. Void ───────────────────────────────────────────────────────────────
  console.log("\n4. A void restores stock");
  const beforeVoid = await workbookFiguresFor(prisma, centerA.id, bookId);
  const voidNoReason = await prisma.$transaction((t) => voidWorkbookSale(t, { centerId: centerA.id, saleId: first.sale.id, reason: " ", actorUserId: desk.id }));
  check("A void without a reason is refused", !voidNoReason.ok && voidNoReason.error === "reasonRequired");
  const voided = await prisma.$transaction((t) => voidWorkbookSale(t, { centerId: centerA.id, saleId: first.sale.id, reason: VOID_REASON, actorUserId: desk.id }));
  const afterVoid = await workbookFiguresFor(prisma, centerA.id, bookId);
  check(
    "Voiding a 2-copy sale puts 2 back on hand and takes it out of sales and both shares",
    voided.ok &&
      afterVoid.onHand === beforeVoid.onHand + 2 &&
      afterVoid.sold === beforeVoid.sold - 2 &&
      afterVoid.salesTotal === beforeVoid.salesTotal - 20_000 &&
      afterVoid.teacherShare === beforeVoid.teacherShare - 17_000 &&
      afterVoid.branchShare === beforeVoid.branchShare - 3_000,
  );
  const voidedRow = await prisma.workbookSale.findUniqueOrThrow({ where: { id: first.sale.id } });
  check(
    "The voided sale keeps its row and its money; who, when and why are set",
    voidedRow.voided && voidedRow.amount === 20_000 && voidedRow.voidedBy === desk.id && voidedRow.voidedAt !== null && voidedRow.voidReason === VOID_REASON,
  );
  const again = await prisma.$transaction((t) => voidWorkbookSale(t, { centerId: centerA.id, saleId: first.sale.id, reason: VOID_REASON, actorUserId: desk.id }));
  check("Voiding it again is refused (alreadyVoided)", !again.ok && again.error === "alreadyVoided");

  // ── 5. Position math ──────────────────────────────────────────────────────
  console.log("\n5. The teacher's position with advances and payouts");
  const book2 = await prisma.$transaction((t) =>
    createWorkbook(t, { ...base, teacherId: teacher.id, price: 5_000, centerShareType: "PERCENTAGE", centerShareValue: 20 }),
  );
  if (!book2.ok) throw new Error(`book2: ${book2.error}`);
  const pay = (kind: "ADVANCE" | "PAYOUT", amount: number) =>
    prisma.$transaction((t) => payWorkbookTeacher(t, { centerId: centerA.id, workbookId: book2.workbookId, kind, amount, note: NOTE, actorUserId: manager.id }));
  const advance = await pay("ADVANCE", 10_000);
  check("An advance before any sale leaves the teacher paid ahead (−10000)", advance.ok && advance.position === -10_000);
  const earlyPayout = await pay("PAYOUT", 1);
  check("A payout with nothing owed is refused (nothingOwed)", !earlyPayout.ok && earlyPayout.error === "nothingOwed");
  await prisma.$transaction((t) => recordStockMovement(t, { centerId: centerA.id, workbookId: book2.workbookId, kind: "RECEIVED", quantity: 10, note: null, actorUserId: manager.id }));
  const sale4 = await prisma.$transaction((t) =>
    sellWorkbook(t, { centerId: centerA.id, workbookId: book2.workbookId, quantity: 4, paymentMethodId: methodA.id, buyer: { kind: "walkIn", name: WALK_IN }, actorUserId: desk.id }),
  );
  // 4 × (5000 − 1000) = 16000 earned; 16000 − 10000 = 6000 owed.
  const owedNow = await workbookFiguresFor(prisma, centerA.id, book2.workbookId);
  check(
    "After 4 copies sold: earned 16000, paid 10000, owed 6000 (nothing recovered automatically)",
    sale4.ok && owedNow.teacherShare === 16_000 && owedNow.paid === 10_000 && owedNow.advances === 10_000 && owedNow.position === 6_000,
    JSON.stringify(owedNow),
  );
  const overPayout = await pay("PAYOUT", 6_001);
  check("A payout above what is owed is refused (payoutExceedsOwed, owed 6000)", !overPayout.ok && overPayout.error === "payoutExceedsOwed" && overPayout.owed === 6_000);
  const payout = await pay("PAYOUT", 6_000);
  const settledNow = await workbookFiguresFor(prisma, centerA.id, book2.workbookId);
  check("Paying out exactly what is owed leaves the position at 0", payout.ok && payout.position === 0 && settledNow.position === 0 && settledNow.payouts === 6_000);
  const walkInRow = sale4.ok ? await prisma.workbookSale.findUniqueOrThrow({ where: { id: sale4.sale.id } }) : null;
  check("A walk-in sale keeps the typed name on the record and no student", walkInRow?.buyerName === WALK_IN && walkInRow?.studentProfileId === null);

  // ── 6. Another branch ─────────────────────────────────────────────────────
  console.log("\n6. Another branch is refused");
  const crossSell = await prisma.$transaction((t) =>
    sellWorkbook(t, { centerId: centerB.id, workbookId: bookId, quantity: 1, paymentMethodId: methodB.id, buyer: { kind: "walkIn", name: null }, actorUserId: teacherB.id }),
  );
  check("Selling A's workbook under branch B's scope is refused (notFound)", !crossSell.ok && crossSell.error === "notFound");
  const foreignMethod = await sell({ quantity: 1, paymentMethodId: methodB.id });
  check("A payment method of branch B is refused on A's sale (invalidMethod)", !foreignMethod.ok && foreignMethod.error === "invalidMethod");
  const foreignStudent = await sell({ quantity: 1, buyer: { kind: "student", studentProfileId: buyerB.id } });
  check("A student of branch B is refused as the buyer (studentNotFound)", !foreignStudent.ok && foreignStudent.error === "studentNotFound");
  const crossVoid = second.ok
    ? await prisma.$transaction((t) => voidWorkbookSale(t, { centerId: centerB.id, saleId: second.sale.id, reason: VOID_REASON, actorUserId: teacherB.id }))
    : null;
  check("Voiding A's sale under branch B's scope is refused (notFound)", crossVoid !== null && !crossVoid.ok && crossVoid.error === "notFound");
  const crossStock = await prisma.$transaction((t) =>
    recordStockMovement(t, { centerId: centerB.id, workbookId: bookId, kind: "RECEIVED", quantity: 1, note: null, actorUserId: teacherB.id }),
  );
  const crossPay = await prisma.$transaction((t) =>
    payWorkbookTeacher(t, { centerId: centerB.id, workbookId: bookId, kind: "ADVANCE", amount: 100, note: null, actorUserId: teacherB.id }),
  );
  check("Stock and teacher payments on A's workbook under B's scope are refused", !crossStock.ok && crossStock.error === "notFound" && !crossPay.ok && crossPay.error === "notFound");
  const dbB = scopedWith(prisma, ctxFor(centerB.id, "MANAGER"));
  check(
    "Branch B's scoped reads never see A's workbook, its sales or its payments",
    (await dbB.workbooks.findById(bookId)) === null &&
      (await dbB.workbookSales.listForWorkbook(bookId)).length === 0 &&
      (await dbB.workbookTeacherPayments.listForWorkbook(book2.workbookId)).length === 0 &&
      (second.ok ? (await dbB.workbookSales.findById(second.sale.id)) === null : false),
  );

  // ── 7. Teachers and the ceilings ──────────────────────────────────────────
  console.log("\n7. A teacher sees only their own");
  const other = await prisma.$transaction((t) =>
    createWorkbook(t, { ...base, teacherId: otherTeacher.id, price: 3_000, centerShareType: "PERCENTAGE", centerShareValue: 10 }),
  );
  const teacherDb = scopedWith(prisma, ctxFor(centerA.id, "TEACHER"));
  const mine = await teacherDb.workbooks.list({ teacherId: teacher.id });
  check(
    "The teacher's read (pinned to teacherId = me) lists their two workbooks and never another teacher's",
    other.ok && mine.length === 2 && mine.every((book) => book.teacherId === teacher.id),
  );
  const teacherPage = readFileSync(join(ROOT, "app", "[locale]", "(teacher)", "teacher", "workbooks", "page.tsx"), "utf8");
  check(
    "The teacher page asserts workbook.own.view and reads only teacherId = the signed-in teacher (static)",
    /requirePermission\(ctx, "workbook\.own\.view"\)/.test(teacherPage) &&
      /workbooks\.list\(\{ teacherId: branch\.user\.id \}\)/.test(teacherPage) &&
      !/Action\(/.test(teacherPage),
  );
  const allOpen = Object.fromEntries(PERMISSIONS.map((permission) => [permission, true]));
  check(
    "TEACHER can never hold workbook.view, .manage or .sell, even with every cell stored",
    !can("TEACHER", "workbook.view", allOpen) && !can("TEACHER", "workbook.manage", allOpen) && !can("TEACHER", "workbook.sell", allOpen),
  );
  check(
    "workbook.own.view: in TEACHER's baseline, Owner-switchable, never a staff role's",
    DEFAULT_ROLE_GRANTS.TEACHER.includes("workbook.own.view") &&
      editableActionsFor("TEACHER").includes("workbook.own.view") &&
      !can("TEACHER", "workbook.own.view", {}) &&
      (["MANAGER", "RECEPTIONIST", "ACCOUNTANT"] as const).every((role) => !can(role, "workbook.own.view", allOpen)),
  );
  check(
    "Baselines: view for all four staff roles; manage for OWNER/MANAGER (ACCOUNTANT grantable); sell for OWNER/MANAGER/RECEPTIONIST",
    (["OWNER", "MANAGER", "RECEPTIONIST", "ACCOUNTANT"] as const).every((role) => DEFAULT_ROLE_GRANTS[role].includes("workbook.view")) &&
      (["OWNER", "MANAGER"] as const).every((role) => DEFAULT_ROLE_GRANTS[role].includes("workbook.manage") && DEFAULT_ROLE_GRANTS[role].includes("workbook.sell")) &&
      DEFAULT_ROLE_GRANTS.RECEPTIONIST.includes("workbook.sell") &&
      !DEFAULT_ROLE_GRANTS.RECEPTIONIST.includes("workbook.manage") &&
      !DEFAULT_ROLE_GRANTS.ACCOUNTANT.includes("workbook.manage") &&
      editableActionsFor("ACCOUNTANT").includes("workbook.manage") &&
      can("ACCOUNTANT", "workbook.manage", { "workbook.manage": true }),
  );
  const actions = readFileSync(join(ROOT, "app", "[locale]", "(center)", "workbooks", "actions.ts"), "utf8");
  const gateOf = (name: string) => actions.slice(actions.indexOf(`export async function ${name}(`)).match(/actionScope\("([^"]+)"\)/)?.[1];
  check(
    "Every centre action checks its own action server-side (static)",
    gateOf("createWorkbookAction") === "workbook.manage" &&
      gateOf("updateWorkbookAction") === "workbook.manage" &&
      gateOf("recordWorkbookStockAction") === "workbook.manage" &&
      gateOf("payWorkbookTeacherAction") === "workbook.manage" &&
      gateOf("sellWorkbookAction") === "workbook.sell" &&
      gateOf("voidWorkbookSaleAction") === "workbook.sell" &&
      gateOf("searchWorkbookBuyersAction") === "workbook.sell",
  );

  // ── 8. Audit rows ─────────────────────────────────────────────────────────
  console.log("\n8. Audit rows carry ids, quantities and amounts only");
  const audits = await prisma.auditLog.findMany({ where: { centerId: centerA.id, action: { startsWith: "workbook." } } });
  const actionsSeen = new Set(audits.map((row) => row.action));
  check(
    "Every workbook action wrote its row: create, update, stock.received/adjustment, sale, sale.void, teacher.pay",
    ["workbook.create", "workbook.update", "workbook.stock.received", "workbook.stock.adjustment", "workbook.sale", "workbook.sale.void", "workbook.teacher.pay"].every((action) => actionsSeen.has(action)),
    [...actionsSeen].join(", "),
  );
  const text = JSON.stringify(audits.map((row) => [row.before, row.after]));
  check(
    "No workbook audit row carries a forbidden key, the title, a buyer's name, a note or a reason",
    audits.every((row) => forbiddenAuditKey(row.before) === null && forbiddenAuditKey(row.after) === null) &&
      ![TITLE, WALK_IN, NOTE, VOID_REASON].some((value) => text.includes(value)),
  );
  const saleRows = await prisma.workbookSale.count({ where: { centerId: centerA.id } });
  check("One workbook.sale row per recorded sale", audits.filter((row) => row.action === "workbook.sale").length === saleRows);

  // ── 9. Analytics and the database's own rules ─────────────────────────────
  console.log("\n9. Analytics and the database CHECKs");
  const totals = await workbookSalesTotals(prisma, centerA.id, { from: null, to: null }, DEFAULT_TIMEZONE);
  const raw = (await prisma.$queryRaw<{ amount: bigint; center: bigint; teacher: bigint }[]>`
    SELECT COALESCE(SUM("amount"), 0)::bigint AS amount, COALESCE(SUM("centerShareSnapshot"), 0)::bigint AS center,
           COALESCE(SUM("teacherShareSnapshot"), 0)::bigint AS teacher
    FROM "WorkbookSale" WHERE "centerId" = ${centerA.id} AND NOT "voided"`)[0];
  check(
    "The analytics block reconciles from the frozen snapshots (voids excluded): branch + teacher = total",
    totals.total === Number(raw.amount) &&
      totals.branchShare === Number(raw.center) &&
      totals.teacherShare === Number(raw.teacher) &&
      totals.branchShare + totals.teacherShare === totals.total,
    JSON.stringify(totals),
  );
  const refused = async (fn: () => Promise<unknown>) => fn().then(() => false, () => true);
  check(
    "The database refuses a sale whose shares don't sum to the amount",
    await refused(() =>
      prisma.workbookSale.create({
        data: {
          centerId: centerA.id, workbookId: bookId, teacherId: teacher.id, quantity: 1, unitPriceSnapshot: 100, amount: 100,
          centerShareSnapshot: 50, teacherShareSnapshot: 49, paymentMethodId: methodA.id, methodLabelSnapshot: "x", recordedBy: desk.id,
        },
      }),
    ),
  );
  check(
    "The database refuses a half-set void and a zero quantity",
    (await refused(() => prisma.workbookSale.update({ where: { id: second.ok ? second.sale.id : "" }, data: { voided: true } }))) &&
      (await refused(() =>
        prisma.workbookStockMovement.create({ data: { centerId: centerA.id, workbookId: bookId, kind: "RECEIVED", quantity: 0, recordedBy: manager.id } }),
      )),
  );
  check(
    "The database refuses an adjustment without a reason and a non-positive teacher payment",
    (await refused(() =>
      prisma.workbookStockMovement.create({ data: { centerId: centerA.id, workbookId: bookId, kind: "ADJUSTMENT", quantity: 1, recordedBy: manager.id } }),
    )) &&
      (await refused(() =>
        prisma.workbookTeacherPayment.create({ data: { centerId: centerA.id, workbookId: bookId, teacherId: teacher.id, kind: "ADVANCE", amount: 0, paidBy: manager.id } }),
      )),
  );
  const migration = readFileSync(join(ROOT, "prisma", "migrations", "20261201120000_y13_workbooks", "migration.sql"), "utf8");
  check(
    "The Y13 migration enables RLS on the four tables and backfills the baseline rows on BRANCH centres only (static)",
    ["Workbook", "WorkbookStockMovement", "WorkbookSale", "WorkbookTeacherPayment"].every((table) =>
      migration.includes(`ALTER TABLE "${table}" ENABLE ROW LEVEL SECURITY;`),
    ) &&
      /c\."kind" = 'BRANCH'/.test(migration) &&
      /ON CONFLICT \("centerId", "role", "action"\) DO NOTHING/.test(migration) &&
      /\('TEACHER', 'workbook\.own\.view'\)/.test(migration),
  );

  await sessionSection({ centerA, centerB, manager, desk, teacher, ownClass, methodA, buyer, buyerB });
  await z6Section({ centerA, manager, desk, teacher, ownClass, methodA, buyer });
  await z7Section({ centerA, centerB, manager, desk, teacher, ownClass, methodA, buyer });
  await z8Section({ centerA });
}

// ── 10. Y14 — workbooks bought at a session ──────────────────────────────────

type Row = { id: string };

async function sessionSection(f: {
  centerA: Row;
  centerB: Row;
  manager: Row;
  desk: Row;
  teacher: Row;
  ownClass: Row;
  methodA: Row;
  buyer: Row;
  buyerB: Row;
}) {
  console.log("\n10. Y14 — workbooks bought at a session");
  const A = f.centerA.id;
  const today = todayInTimezone(DEFAULT_TIMEZONE);
  const newSession = (centerId: string, classGroupId: string | null, date: Date) =>
    prisma.session.create({
      data: {
        centerId,
        classGroupId,
        teacherId: f.teacher.id,
        date,
        startTime: "00:00",
        endTime: "23:59",
        priceSnapshot: 10_000,
        timezone: DEFAULT_TIMEZONE,
        ...(classGroupId ? {} : { title: "WBC one-off", centerShareType: "PERCENTAGE" as const, centerShareValue: 20 }),
      },
    });
  const live = await newSession(A, f.ownClass.id, today);
  const later = await newSession(A, f.ownClass.id, addDays(today, 2));
  const other = await newSession(f.centerB.id, null, today);

  const make = async (title: string, price: number, type: "FIXED" | "PERCENTAGE", value: number, classGroupId: string | null, copies: number) => {
    const created = await prisma.$transaction((t) =>
      createWorkbook(t, {
        centerId: A, actorUserId: f.manager.id, teacherId: f.teacher.id, title, price,
        centerShareType: type, centerShareValue: value, classGroupId,
      }),
    );
    if (!created.ok) throw new Error(`fixture ${title}: ${created.error}`);
    await prisma.$transaction((t) =>
      recordStockMovement(t, { centerId: A, workbookId: created.workbookId, kind: "RECEIVED", quantity: copies, note: null, actorUserId: f.manager.id }),
    );
    return created.workbookId;
  };
  const classBook = await make(`${TITLE} class`, 5_000, "PERCENTAGE", 20, f.ownClass.id, 5);
  const looseBook = await make(`${TITLE} loose`, 3_000, "FIXED", 1_000, null, 1);
  const unofferedBook = await make(`${TITLE} unoffered`, 2_000, "PERCENTAGE", 10, null, 3);

  // What the session offers, and attaching.
  const offered = await offeredWorkbooks(prisma, A, live);
  check(
    "A session offers its class's active workbooks, not an unlinked one",
    offered.some((row) => row.id === classBook && row.source === "class" && row.onHand === 5) &&
      !offered.some((row) => row.id === looseBook),
  );
  const attach = (sessionId: string, workbookId: string, centerId = A) =>
    prisma.$transaction((t) => attachSessionWorkbook(t, { centerId, sessionId, workbookId, actorUserId: f.manager.id }));
  const attached = await attach(live.id, looseBook);
  const offeredAfter = await offeredWorkbooks(prisma, A, live);
  check(
    "Attaching a workbook to one session offers it there (source: this session), and nowhere else",
    attached.ok &&
      offeredAfter.some((row) => row.id === looseBook && row.source === "session") &&
      !(await offeredWorkbooks(prisma, A, later)).some((row) => row.id === looseBook),
  );
  const [again, classAgain, crossSession, crossBook] = await Promise.all([
    attach(live.id, looseBook),
    attach(live.id, classBook),
    attach(other.id, looseBook),
    attach(live.id, looseBook, f.centerB.id),
  ]);
  check(
    "Attach refuses a workbook already offered (attached, or the class's own) and another branch's session or workbook",
    !again.ok && again.error === "alreadyOffered" &&
      !classAgain.ok && classAgain.error === "alreadyOffered" &&
      !crossSession.ok && crossSession.error === "sessionNotFound" &&
      !crossBook.ok && crossBook.error === "sessionNotFound",
    JSON.stringify([again, classAgain, crossSession, crossBook]),
  );
  const attachAudit = attached.ok
    ? await prisma.auditLog.findFirst({ where: { centerId: A, action: "session.workbook.attach", entityId: attached.linkId } })
    : null;
  check(
    "The attach is audited with ids only",
    attachAudit !== null && JSON.stringify(attachAudit.after) === JSON.stringify({ sessionId: live.id, workbookId: looseBook }),
  );
  const refusedInsert = await prisma.sessionWorkbook
    .create({ data: { centerId: A, sessionId: other.id, workbookId: unofferedBook, createdBy: f.manager.id } })
    .then(() => false, () => true);
  check("The database refuses a link whose session is on another branch (trigger)", refusedInsert);

  // One transaction: the payment and the sales roll back together.
  const attendee = await createAttendance(prisma, {
    centerId: A, sessionId: live.id, studentProfileId: f.buyer.id, enrollmentId: null, isDropIn: true, recordedBy: f.desk.id,
  });
  const checkInMoney = (purchases: { workbookId: string; quantity: number; expectedUnitPrice: number }[]) =>
    prisma
      .$transaction(async (tx) => {
        const recorded = await recordPayment(tx, A, attendee.id, f.methodA.id, f.desk.id);
        if (recorded.ok) await writePaymentRecordAudit(tx, A, f.desk.id, recorded.payment);
        const sold =
          recorded.ok || recorded.error === "alreadyPaid"
            ? await sellSessionWorkbooksOrThrow(tx, {
                centerId: A, sessionId: live.id, purchases, paymentMethodId: f.methodA.id,
                buyer: { kind: "student", studentProfileId: f.buyer.id }, sessionAttendeeId: attendee.id, actorUserId: f.desk.id,
              })
            : null;
        return { recorded, sold };
      })
      .then(
        (value) => ({ ok: true as const, ...value }),
        (error: unknown) => {
          if (error instanceof SessionWorkbookRefusal) return { ok: false as const, error: error.error };
          throw error;
        },
      );
  const paymentsOf = () => prisma.payment.count({ where: { centerId: A, sessionAttendeeId: attendee.id } });
  const salesOf = () => prisma.workbookSale.count({ where: { centerId: A, sessionId: live.id } });
  const stale = await checkInMoney([{ workbookId: classBook, quantity: 1, expectedUnitPrice: 4_999 }]);
  check(
    "A refused workbook (price moved) rolls the attendance payment back with it: no payment, no sale, stock untouched",
    !stale.ok && stale.error === "priceChanged" && (await paymentsOf()) === 0 && (await salesOf()) === 0 &&
      (await workbookFiguresFor(prisma, A, classBook)).onHand === 5,
    JSON.stringify(stale),
  );
  const notOffered = await checkInMoney([{ workbookId: unofferedBook, quantity: 1, expectedUnitPrice: 2_000 }]);
  check(
    "A workbook the session doesn't offer is refused, and the payment rolls back",
    !notOffered.ok && notOffered.error === "notOffered" && (await paymentsOf()) === 0 && (await salesOf()) === 0,
  );

  // Out of stock refuses that workbook only.
  const mixed = await checkInMoney([
    { workbookId: classBook, quantity: 2, expectedUnitPrice: 5_000 },
    { workbookId: looseBook, quantity: 2, expectedUnitPrice: 3_000 },
  ]);
  const payment = await prisma.payment.findFirst({ where: { centerId: A, sessionAttendeeId: attendee.id, voided: false } });
  const sales = await prisma.workbookSale.findMany({ where: { centerId: A, sessionId: live.id } });
  check(
    "Out of stock refuses only that workbook: the payment and the other sale are recorded, the short one is reported",
    mixed.ok && mixed.recorded.ok && payment !== null &&
      mixed.sold?.sales.length === 1 && mixed.sold.outOfStock.length === 1 &&
      mixed.sold.outOfStock[0].workbookId === looseBook && mixed.sold.outOfStock[0].onHand === 1 &&
      sales.length === 1 && sales[0].workbookId === classBook && sales[0].quantity === 2 &&
      sales[0].sessionAttendeeId === attendee.id && sales[0].studentProfileId === f.buyer.id &&
      (await workbookFiguresFor(prisma, A, looseBook)).onHand === 1,
    JSON.stringify(mixed),
  );

  // Stock and money reconcile.
  const split = workbookSaleSplit(5_000, 2, "PERCENTAGE", 20);
  const wbTotals = await sessionWorkbookTotals(prisma, A, live.id);
  const receipt = await sessionReceiptTotals(prisma, A, live.id);
  check(
    "Stock and money reconcile: on hand 5 − 2, the sale's frozen split, the receipt's Workbooks totals",
    (await workbookFiguresFor(prisma, A, classBook)).onHand === 3 &&
      sales[0]?.amount === split.amount && sales[0]?.centerShareSnapshot === split.centerShare &&
      wbTotals.amount === split.amount && wbTotals.copies === 2 &&
      wbTotals.centerShare + wbTotals.teacherShare === wbTotals.amount && wbTotals.centerShare === split.centerShare,
    JSON.stringify(wbTotals),
  );
  check(
    "The attendance money is unchanged by the sale: collected = the payment's amount only",
    payment !== null && receipt.collected === payment.amount && receipt.paidCount === 1,
    JSON.stringify(receipt),
  );
  const saleAudits = await prisma.auditLog.count({ where: { centerId: A, action: "workbook.sale", entityId: { in: sales.map((sale) => sale.id) } } });
  check("Each sale at check-in wrote its workbook.sale audit row on the transaction", saleAudits === sales.length);

  // Separate records.
  if (payment) {
    await prisma.$transaction((tx) => voidPayment(tx, A, payment.id, "WBC wrong student", f.desk.id));
  }
  const saleAfterVoid = await prisma.workbookSale.findFirst({ where: { id: sales[0]?.id ?? "" } });
  check(
    "Voiding the attendance payment never voids the workbook sale",
    saleAfterVoid !== null && !saleAfterVoid.voided && (await sessionWorkbookTotals(prisma, A, live.id)).amount === split.amount,
  );

  // Not today, closed.
  const sellStandalone = (sessionId: string) =>
    prisma
      .$transaction((tx) =>
        sellSessionWorkbooksOrThrow(tx, {
          centerId: A, sessionId, purchases: [{ workbookId: classBook, quantity: 1, expectedUnitPrice: 5_000 }],
          paymentMethodId: f.methodA.id, buyer: { kind: "walkIn", name: null }, sessionAttendeeId: null, actorUserId: f.desk.id,
        }),
      )
      .then(() => "sold", (error: unknown) => (error instanceof SessionWorkbookRefusal ? error.error : "threw"));
  check("A session on a later day sells nothing yet (sessionNotToday)", (await sellStandalone(later.id)) === "sessionNotToday");
  const walkIn = await sellStandalone(live.id);
  check("Selling without attending on today's session works (a walk-in)", walkIn === "sold");

  const detached = await prisma.$transaction((t) =>
    detachSessionWorkbook(t, { centerId: A, sessionId: live.id, workbookId: looseBook, actorUserId: f.manager.id }),
  );
  const detachedAgain = await prisma.$transaction((t) =>
    detachSessionWorkbook(t, { centerId: A, sessionId: live.id, workbookId: looseBook, actorUserId: f.manager.id }),
  );
  check(
    "Detach removes an attached workbook; a second detach is refused (notAttached)",
    detached.ok && !detachedAgain.ok && detachedAgain.error === "notAttached" &&
      !(await offeredWorkbooks(prisma, A, live)).some((row) => row.id === looseBook),
  );
  await closeSession(prisma, A, live.id, { closedBy: f.manager.id });
  check("A closed session sells nothing (sessionClosed)", (await sellStandalone(live.id)) === "sessionClosed");
  const closedAttach = await attach(live.id, looseBook);
  check("A closed session takes no new link", !closedAttach.ok && closedAttach.error === "sessionClosed");

  // Static: the three callers sell on the payment's own transaction.
  const read = (path: string) => readFileSync(join(ROOT, path), "utf8");
  const reception = read("app/[locale]/(center)/reception/actions.ts");
  const staffAdd = read("lib/db/staff-add.ts");
  const sessionsActions = read("app/[locale]/(center)/sessions/actions.ts");
  const recordBody = sessionsActions.slice(
    sessionsActions.indexOf("export async function recordPaymentAction("),
    sessionsActions.indexOf("export async function previewDiscountAction("),
  );
  const sameTx = /\$transaction\(async \(tx\) => \{[\s\S]*?recordPayment\(tx,[\s\S]*?sellSessionWorkbooksOrThrow\(tx,/;
  check(
    "Reception, the desk enrolment and Record payment sell the workbooks on the payment's own transaction (static)",
    sameTx.test(reception) && sameTx.test(recordBody) &&
      /recordPayment\(tx,[\s\S]*?sellSessionWorkbooksOrThrow\(tx,[\s\S]*?throw new RollBack/.test(staffAdd),
  );
  check(
    "Buying at check-in needs workbook.sell as well as payment.record (static)",
    /ctxCan\(ctx, "workbook\.sell"\) \|\| !ctxCan\(ctx, "payment\.record"\)/.test(reception) &&
      /purchases\.length > 0 && !ctxCan\(ctx, "workbook\.sell"\)/.test(recordBody),
  );
  const workbookActions = read("app/[locale]/(center)/workbooks/actions.ts");
  const linkGate = workbookActions
    .slice(workbookActions.indexOf("export async function sessionWorkbookLinkAction("))
    .match(/actionScope\("([^"]+)"\)/)?.[1];
  check(
    "Attach / detach checks workbook.manage, and a session page sale reads the session through the scoped helper first (static)",
    linkGate === "workbook.manage" &&
      /async function sellAtSession[\s\S]*?scoped\(scope\)\.sessions\.findById\(input\.sessionId\)[\s\S]*?sellSessionWorkbooksOrThrow\(tx,/.test(workbookActions),
  );
  check(
    "Settlements cover attendance money only: the settlement modules never read a workbook sale (static)",
    !/workbookSale|WorkbookSale/.test(read("lib/db/settlements.ts")) && !/workbookSale|WorkbookSale/.test(read("lib/db/settlement-board.ts")),
  );
  const y14 = read("prisma/migrations/20261201140000_y14_session_workbooks/migration.sql");
  check(
    "The Y14 migration enables RLS on SessionWorkbook and adds the same-branch trigger (static)",
    y14.includes(`ALTER TABLE "SessionWorkbook" ENABLE ROW LEVEL SECURITY;`) && /CREATE TRIGGER "SessionWorkbook_same_center"/.test(y14),
  );
}

// ── 11. Z6 — stock, buyers and deleting ─────────────────────────────────────

async function z6Section(f: { centerA: Row; manager: Row; desk: Row; teacher: Row; ownClass: Row; methodA: Row; buyer: Row }) {
  console.log("\n11. Z6 — stock at creation, restock at a price, out of stock, who can buy, delete");
  const A = f.centerA.id;
  const tx = <T,>(fn: (t: Parameters<Parameters<typeof prisma.$transaction>[0]>[0]) => Promise<T>) => prisma.$transaction(fn);
  const isActive = async (id: string) => (await prisma.workbook.findUniqueOrThrow({ where: { id } })).active;
  const onHand = async (id: string) => (await workbookFiguresFor(prisma, A, id)).onHand;
  const create = (input: Partial<Parameters<typeof createWorkbook>[1]> & { title: string }) =>
    tx((t) =>
      createWorkbook(t, {
        centerId: A, actorUserId: f.manager.id, teacherId: f.teacher.id, price: 5_000,
        centerShareType: "PERCENTAGE", centerShareValue: 20, classGroupId: null, ...input,
      }),
    );
  const sell = (workbookId: string, input: Partial<Parameters<typeof sellWorkbook>[1]> = {}) =>
    tx((t) =>
      sellWorkbook(t, {
        centerId: A, workbookId, quantity: 1, paymentMethodId: f.methodA.id,
        buyer: { kind: "walkIn", name: null }, actorUserId: f.desk.id, ...input,
      }),
    );
  const stock = (workbookId: string, kind: "RECEIVED" | "RETURNED" | "ADJUSTMENT", quantity: number, extra: Partial<Parameters<typeof recordStockMovement>[1]> = {}) =>
    tx((t) =>
      recordStockMovement(t, {
        centerId: A, workbookId, kind, quantity, note: kind === "ADJUSTMENT" ? NOTE : null, actorUserId: f.manager.id, ...extra,
      }),
    );

  // Starting stock (D-Z06 item 1).
  const withStock = await create({ title: `${TITLE} z6 stock`, initialCopies: 2 });
  if (!withStock.ok) throw new Error(`z6 create: ${withStock.error}`);
  const bookId = withStock.workbookId;
  const firstMoves = await prisma.workbookStockMovement.findMany({ where: { centerId: A, workbookId: bookId } });
  check(
    "New workbook with \"Copies received now\": one RECEIVED movement at its price, on hand 2, its own audit row beside workbook.create",
    firstMoves.length === 1 && firstMoves[0].kind === "RECEIVED" && firstMoves[0].quantity === 2 && firstMoves[0].unitPrice === 5_000 &&
      (await onHand(bookId)) === 2 &&
      (await prisma.auditLog.count({ where: { centerId: A, action: "workbook.stock.received", entityId: firstMoves[0].id } })) === 1,
  );
  const badCopies = await create({ title: `${TITLE} z6 bad`, initialCopies: 0 });
  check("A starting quantity of 0 is refused, and no workbook is written", !badCopies.ok && badCopies.error === "invalidQuantity");

  // Restock at a price (D-Z06 item 2).
  const early = await sell(bookId, { expectedUnitPrice: 5_000 });
  const updatesBefore = await prisma.auditLog.count({ where: { centerId: A, action: "workbook.update", entityId: bookId } });
  const restocked = await stock(bookId, "RECEIVED", 3, { restock: { price: 6_000, centerShareType: "PERCENTAGE", centerShareValue: 25 } });
  const restockMove = restocked.ok ? await prisma.workbookStockMovement.findUniqueOrThrow({ where: { id: restocked.movementId } }) : null;
  const book = await prisma.workbook.findUniqueOrThrow({ where: { id: bookId } });
  const earlyRow = early.ok ? await prisma.workbookSale.findUniqueOrThrow({ where: { id: early.sale.id } }) : null;
  check(
    "Receive copies at a new price: the workbook's price and cut change, the movement records 6000, a workbook.update row (source restock), the earlier sale keeps 5000",
    restocked.ok && restockMove?.unitPrice === 6_000 && book.price === 6_000 && book.centerShareValue === 25 &&
      (await prisma.auditLog.count({ where: { centerId: A, action: "workbook.update", entityId: bookId } })) === updatesBefore + 1 &&
      earlyRow?.unitPriceSnapshot === 5_000 && earlyRow?.amount === 5_000,
  );
  const stalePrice = await sell(bookId, { expectedUnitPrice: 5_000 });
  const later = await sell(bookId, { expectedUnitPrice: 6_000 });
  check(
    "After the restock a stale form's old price is refused, and a later sale freezes the new price and cut (25% of 6000)",
    !stalePrice.ok && stalePrice.error === "priceChanged" &&
      later.ok && later.sale.unitPriceSnapshot === 6_000 && later.sale.centerShareSnapshot === workbookSaleSplit(6_000, 1, "PERCENTAGE", 25).centerShare,
  );
  const same = await stock(bookId, "RECEIVED", 1, { restock: { price: 6_000, centerShareType: "PERCENTAGE", centerShareValue: 25 } });
  check(
    "Receiving at the unchanged price writes no workbook.update row",
    same.ok && (await prisma.auditLog.count({ where: { centerId: A, action: "workbook.update", entityId: bookId } })) === updatesBefore + 1,
  );
  const badRestock = await stock(bookId, "RECEIVED", 1, { restock: { price: 1_000, centerShareType: "FIXED", centerShareValue: 1_001 } });
  check("A restock cut above the new price is refused (the class rule), nothing received", !badRestock.ok && badRestock.error === "fixedAbovePrice");

  // Out of stock at 0 (D-Z06 item 3).
  const left = await onHand(bookId);
  const last = await sell(bookId, { quantity: left, expectedUnitPrice: 6_000 });
  const lastAudit = last.ok ? await prisma.auditLog.findFirst({ where: { centerId: A, action: "workbook.sale", entityId: last.sale.id } }) : null;
  check(
    "Selling the last copies makes the workbook inactive on the same transaction (the sale's audit row says so)",
    last.ok && !(await isActive(bookId)) && (await onHand(bookId)) === 0 &&
      (lastAudit?.after as Record<string, unknown> | null)?.activeAfter === false,
  );
  const emptySale = await sell(bookId, { expectedUnitPrice: 6_000 });
  check("A sale of a workbook that ran out answers notEnoughStock with 0 (not inactive)", !emptySale.ok && emptySale.error === "notEnoughStock" && emptySale.onHand === 0);
  const back = last.ok ? await tx((t) => voidWorkbookSale(t, { centerId: A, saleId: last.sale.id, reason: VOID_REASON, actorUserId: f.desk.id })) : null;
  check("Voiding that sale brings the copies back and makes it active again", back !== null && back.ok && (await isActive(bookId)) && (await onHand(bookId)) === left);
  await stock(bookId, "ADJUSTMENT", left);
  const afterAdjust = await isActive(bookId);
  await stock(bookId, "RECEIVED", 2);
  const afterReceive = await isActive(bookId);
  await stock(bookId, "RETURNED", 2);
  check(
    "An adjustment to 0 and a return to 0 make it inactive; receiving copies makes it active again",
    !afterAdjust && afterReceive && !(await isActive(bookId)) && (await onHand(bookId)) === 0,
  );
  await prisma.workbook.update({ where: { id: bookId }, data: { active: false } });
  const handOff = await stock(bookId, "RECEIVED", 1);
  check("Receiving copies on a workbook deactivated by hand makes it active again", handOff.ok && handOff.active && (await isActive(bookId)));

  // Who can buy (D-Z06 item 4).
  const enrolled = await student(A, "WBC-Z6-E");
  await prisma.enrollment.create({ data: scopedData(A, { classGroupId: f.ownClass.id, studentProfileId: enrolled.id }) });
  const noClassRule = await create({ title: `${TITLE} z6 rule-no-class`, buyerRule: "CLASS_WARN" });
  check("A rule other than Anyone without a class (or a session) is refused (buyerRuleNeedsClass)", !noClassRule.ok && noClassRule.error === "buyerRuleNeedsClass");
  const only = await create({ title: `${TITLE} z6 only`, classGroupId: f.ownClass.id, buyerRule: "CLASS_ONLY", initialCopies: 10 });
  if (!only.ok) throw new Error(`z6 only: ${only.error}`);
  const onlyId = only.workbookId;
  const [walkInOnly, outsiderOnly, memberOnly] = [
    await sell(onlyId, { expectedUnitPrice: 5_000 }),
    await sell(onlyId, { buyer: { kind: "student", studentProfileId: f.buyer.id }, outsideBuyerConfirmed: true }),
    await sell(onlyId, { buyer: { kind: "student", studentProfileId: enrolled.id } }),
  ];
  check(
    "\"This class's students only\": a walk-in and a student outside the class are refused (notForThisBuyer, even with the tick); an enrolled student buys",
    !walkInOnly.ok && walkInOnly.error === "notForThisBuyer" && !outsiderOnly.ok && outsiderOnly.error === "notForThisBuyer" && memberOnly.ok,
  );
  const toWarn = await tx((t) =>
    updateWorkbook(t, {
      centerId: A, workbookId: onlyId, actorUserId: f.manager.id, title: `${TITLE} z6 only`, classGroupId: f.ownClass.id,
      price: 5_000, centerShareType: "PERCENTAGE", centerShareValue: 20, active: true, buyerRule: "CLASS_WARN",
    }),
  );
  const ruleAudit = await prisma.auditLog.findFirst({ where: { centerId: A, action: "workbook.update", entityId: onlyId }, orderBy: { createdAt: "desc" } });
  const [outsiderNoTick, outsiderTick, walkInTick] = [
    await sell(onlyId, { buyer: { kind: "student", studentProfileId: f.buyer.id } }),
    await sell(onlyId, { buyer: { kind: "student", studentProfileId: f.buyer.id }, outsideBuyerConfirmed: true }),
    await sell(onlyId, { outsideBuyerConfirmed: true }),
  ];
  check(
    "\"This class's students\" (warn): outside the class needs the tick (notClassStudent without it); with it a student or a walk-in buys; the edit's audit row carries the rule before → after",
    toWarn.ok && !outsiderNoTick.ok && outsiderNoTick.error === "notClassStudent" && outsiderTick.ok && walkInTick.ok &&
      (ruleAudit?.before as Record<string, unknown> | null)?.buyerRule === "CLASS_ONLY" &&
      (ruleAudit?.after as Record<string, unknown> | null)?.buyerRule === "CLASS_WARN",
  );
  const dropClass = await tx((t) =>
    updateWorkbook(t, {
      centerId: A, workbookId: onlyId, actorUserId: f.manager.id, title: `${TITLE} z6 only`, classGroupId: null,
      price: 5_000, centerShareType: "PERCENTAGE", centerShareValue: 20, active: true,
    }),
  );
  check("Clearing the class of a limited workbook with no session is refused (buyerRuleNeedsClass)", !dropClass.ok && dropClass.error === "buyerRuleNeedsClass");

  // "The class" includes the sessions it is attached to.
  const today = todayInTimezone(DEFAULT_TIMEZONE);
  const oneOff = await prisma.session.create({
    data: {
      centerId: A, classGroupId: null, teacherId: f.teacher.id, date: today, startTime: "00:00", endTime: "23:59",
      priceSnapshot: 10_000, timezone: DEFAULT_TIMEZONE, title: "WBC z6 revision", centerShareType: "PERCENTAGE", centerShareValue: 20,
    },
  });
  const loose = await create({ title: `${TITLE} z6 loose`, initialCopies: 5 });
  if (!loose.ok) throw new Error(`z6 loose: ${loose.error}`);
  await tx((t) => attachSessionWorkbook(t, { centerId: A, sessionId: oneOff.id, workbookId: loose.workbookId, actorUserId: f.manager.id }));
  const looseOnly = await tx((t) =>
    updateWorkbook(t, {
      centerId: A, workbookId: loose.workbookId, actorUserId: f.manager.id, title: `${TITLE} z6 loose`, classGroupId: null,
      price: 5_000, centerShareType: "PERCENTAGE", centerShareValue: 20, active: true, buyerRule: "CLASS_ONLY",
    }),
  );
  const attendee = await student(A, "WBC-Z6-R");
  const rosterRow = await createAttendance(prisma, {
    centerId: A, sessionId: oneOff.id, studentProfileId: attendee.id, enrollmentId: null, isDropIn: true, recordedBy: f.desk.id,
  });
  const looseBook = { id: loose.workbookId, classGroupId: null };
  const [rosterBuys, strangerBuys] = [
    await sell(loose.workbookId, { buyer: { kind: "student", studentProfileId: attendee.id }, sessionId: oneOff.id, sessionAttendeeId: rosterRow.id }),
    await sell(loose.workbookId, { buyer: { kind: "student", studentProfileId: f.buyer.id } }),
  ];
  check(
    "A workbook with no class but an attached session may be limited; that session's roster counts as the class (isClassBuyer), anyone else is refused",
    looseOnly.ok && (await isClassBuyer(prisma, A, looseBook, attendee.id)) && !(await isClassBuyer(prisma, A, looseBook, f.buyer.id)) &&
      rosterBuys.ok && !strangerBuys.ok && strangerBuys.error === "notForThisBuyer",
  );
  const lastLink = await tx((t) => detachSessionWorkbook(t, { centerId: A, sessionId: oneOff.id, workbookId: loose.workbookId, actorUserId: f.manager.id }));
  check("Detaching its last session is refused while the rule needs it (buyerRuleNeedsClass)", !lastLink.ok && lastLink.error === "buyerRuleNeedsClass");

  // At the desk: the warning refuses the confirm unless ticked; a workbook that ran out is still "out of stock".
  const classSession = await prisma.session.create({
    data: {
      centerId: A, classGroupId: f.ownClass.id, teacherId: f.teacher.id, date: today, startTime: "00:01", endTime: "23:59",
      priceSnapshot: 10_000, timezone: DEFAULT_TIMEZONE,
    },
  });
  const ranOut = await create({ title: `${TITLE} z6 ran-out`, classGroupId: f.ownClass.id, initialCopies: 1 });
  if (!ranOut.ok) throw new Error(`z6 ran-out: ${ranOut.error}`);
  await sell(ranOut.workbookId);
  const offered = await offeredWorkbooks(prisma, A, classSession);
  const offers = workbookOffers(offered, "en");
  const warnOffer = offers.find((row) => row.id === onlyId);
  check(
    "The class's session offers a workbook that ran out (inactive, 0 on hand) as a row, and the limited one with its rule and the class's students",
    offers.some((row) => row.id === ranOut.workbookId && row.onHand === 0) &&
      warnOffer?.buyerRule === "CLASS_WARN" && (warnOffer.classBuyers ?? []).includes(enrolled.id) && !(warnOffer.classBuyers ?? []).includes(f.buyer.id) &&
      warnOffer.className !== null,
  );
  const deskSale = (purchases: Parameters<typeof sellSessionWorkbooksOrThrow>[1]["purchases"]) =>
    tx((t) =>
      sellSessionWorkbooksOrThrow(t, {
        centerId: A, sessionId: classSession.id, purchases, paymentMethodId: f.methodA.id,
        buyer: { kind: "student", studentProfileId: f.buyer.id }, sessionAttendeeId: null, actorUserId: f.desk.id,
      }),
    ).then((outcome) => ({ ok: true as const, outcome }), (error: unknown) => {
      if (error instanceof SessionWorkbookRefusal) return { ok: false as const, error: error.error };
      throw error;
    });
  const salesBefore = await prisma.workbookSale.count({ where: { centerId: A, sessionId: classSession.id } });
  const unticked = await deskSale([{ workbookId: onlyId, quantity: 1, expectedUnitPrice: 5_000 }]);
  const ticked = await deskSale([{ workbookId: onlyId, quantity: 1, expectedUnitPrice: 5_000, outsideConfirmed: true }]);
  const outRow = await deskSale([{ workbookId: ranOut.workbookId, quantity: 1, expectedUnitPrice: 5_000 }]);
  check(
    "At the desk: a buyer outside the class without \"Sell anyway\" refuses the workbook part (notClassStudent, nothing sold); with it, it sells; a workbook that ran out is reported out of stock, not \"no longer offered\"",
    !unticked.ok && unticked.error === "notClassStudent" && ticked.ok && ticked.outcome.sales.length === 1 &&
      outRow.ok && outRow.outcome.outOfStock.length === 1 && outRow.outcome.outOfStock[0].onHand === 0 &&
      (await prisma.workbookSale.count({ where: { centerId: A, sessionId: classSession.id } })) === salesBefore + 1,
  );

  // Delete (D-Z06 item 6).
  const del = await create({ title: `${TITLE} z6 delete`, price: 2_000, centerShareType: "FIXED", centerShareValue: 500, initialCopies: 3 });
  if (!del.ok) throw new Error(`z6 delete: ${del.error}`);
  const delId = del.workbookId;
  await sell(delId, { quantity: 2 });
  const remove = () => tx((t) => deleteWorkbook(t, { centerId: A, workbookId: delId, actorUserId: f.manager.id }));
  const withCopies = await remove();
  await stock(delId, "RETURNED", 1);
  const owed = await remove();
  await tx((t) => payWorkbookTeacher(t, { centerId: A, workbookId: delId, kind: "PAYOUT", amount: 3_000, note: null, actorUserId: f.manager.id }));
  const figuresBefore = await workbookFiguresFor(prisma, A, delId);
  const analyticsBefore = await workbookSalesTotals(prisma, A, { from: null, to: null }, DEFAULT_TIMEZONE);
  const lineBefore = await teacherWorkbookLine(prisma, A, f.teacher.id, { from: null, to: null }, DEFAULT_TIMEZONE);
  check(
    "Delete is refused with copies on hand (copiesOnHand) and while the teacher is owed (notSettled); deleteBlocker agrees",
    !withCopies.ok && withCopies.error === "copiesOnHand" && !owed.ok && owed.error === "notSettled" && owed.position === 3_000 &&
      deleteBlocker(figuresBefore) === null,
  );
  const deleted = await remove();
  const row = await prisma.workbook.findUniqueOrThrow({ where: { id: delId } });
  const dbA = scopedWith(prisma, ctxFor(A, "MANAGER"));
  check(
    "Empty and settled: the delete is soft (deletedAt, deletedBy, inactive) and the workbook leaves the scoped list, its page and the count",
    deleted.ok && row.deletedAt !== null && row.deletedBy === f.manager.id && !row.active &&
      (await dbA.workbooks.findById(delId)) === null && !(await dbA.workbooks.list()).some((book) => book.id === delId) &&
      (await dbA.workbooks.count({ id: delId })) === 0,
  );
  const analyticsAfter = await workbookSalesTotals(prisma, A, { from: null, to: null }, DEFAULT_TIMEZONE);
  const lineAfter = await teacherWorkbookLine(prisma, A, f.teacher.id, { from: null, to: null }, DEFAULT_TIMEZONE);
  check(
    "Its sales, movements and payments stay, and every figure keeps counting them (Analytics' block, the teacher's line)",
    (await prisma.workbookSale.count({ where: { centerId: A, workbookId: delId } })) === 1 &&
      (await prisma.workbookStockMovement.count({ where: { centerId: A, workbookId: delId } })) === 2 &&
      (await prisma.workbookTeacherPayment.count({ where: { centerId: A, workbookId: delId } })) === 1 &&
      JSON.stringify(analyticsAfter) === JSON.stringify(analyticsBefore) && JSON.stringify(lineAfter) === JSON.stringify(lineBefore) &&
      lineAfter.any && lineAfter.copies > 0,
    JSON.stringify([analyticsBefore, analyticsAfter, lineBefore, lineAfter]),
  );
  const delSale = await prisma.workbookSale.findFirstOrThrow({ where: { centerId: A, workbookId: delId } });
  const [afterSell, afterStock, afterPay, afterVoid, again] = [
    await sell(delId),
    await stock(delId, "RECEIVED", 1),
    await tx((t) => payWorkbookTeacher(t, { centerId: A, workbookId: delId, kind: "ADVANCE", amount: 100, note: null, actorUserId: f.manager.id })),
    await tx((t) => voidWorkbookSale(t, { centerId: A, saleId: delSale.id, reason: VOID_REASON, actorUserId: f.desk.id })),
    await remove(),
  ];
  check(
    "A deleted workbook takes no sale, stock or payment (notFound), its sales can't be voided (workbookDeleted), and a second delete is notFound",
    !afterSell.ok && afterSell.error === "notFound" && !afterStock.ok && afterStock.error === "notFound" &&
      !afterPay.ok && afterPay.error === "notFound" && !afterVoid.ok && afterVoid.error === "workbookDeleted" &&
      !again.ok && again.error === "notFound",
  );
  const deleteAudit = await prisma.auditLog.findFirst({ where: { centerId: A, action: "workbook.delete", entityId: delId } });
  check(
    "workbook.delete is audited with ids and numbers only",
    deleteAudit !== null && forbiddenAuditKey(deleteAudit.before) === null && forbiddenAuditKey(deleteAudit.after) === null &&
      (deleteAudit.after as Record<string, unknown>).copiesSold === 2 && (deleteAudit.before as Record<string, unknown>).position === 0 &&
      !JSON.stringify([deleteAudit.before, deleteAudit.after]).includes(TITLE),
  );

  // The database's own rules, and the migration.
  const refused = async (fn: () => Promise<unknown>) => fn().then(() => false, () => true);
  check(
    "The database refuses a half-set delete and a deleted workbook that is active",
    (await refused(() => prisma.workbook.update({ where: { id: onlyId }, data: { deletedAt: new Date() } }))) &&
      (await refused(() => prisma.workbook.update({ where: { id: onlyId }, data: { deletedAt: new Date(), deletedBy: f.manager.id, active: true } }))),
  );
  check(
    "The database refuses a price on a movement that isn't RECEIVED, and a non-positive price",
    (await refused(() =>
      prisma.workbookStockMovement.create({ data: { centerId: A, workbookId: onlyId, kind: "RETURNED", quantity: 1, unitPrice: 100, recordedBy: f.manager.id } }),
    )) &&
      (await refused(() =>
        prisma.workbookStockMovement.create({ data: { centerId: A, workbookId: onlyId, kind: "RECEIVED", quantity: 1, unitPrice: 0, recordedBy: f.manager.id } }),
      )),
  );
  // The SQL itself, without its `--` comments (they name what the diff did not hold).
  const z6 = readFileSync(join(ROOT, "prisma", "migrations", "20261209160000_z6_workbook_stock_buyers_delete", "migration.sql"), "utf8")
    .split("\n")
    .filter((line) => !line.trimStart().startsWith("--"))
    .join("\n");
  check(
    "The Z6 migration adds the CHECKs and the out-of-stock backfill, and drops nothing (static)",
    /"Workbook_deleted_pair"/.test(z6) && /"Workbook_deleted_inactive"/.test(z6) && /"WorkbookStockMovement_unit_price"/.test(z6) &&
      /UPDATE "Workbook" w SET "active" = false/.test(z6) && !/DROP (INDEX|TABLE|COLUMN)/i.test(z6),
  );
  const actions = readFileSync(join(ROOT, "app", "[locale]", "(center)", "workbooks", "actions.ts"), "utf8");
  check(
    "Delete is under workbook.manage and no new permission exists (static)",
    actions.slice(actions.indexOf("export async function deleteWorkbookAction(")).match(/actionScope\("([^"]+)"\)/)?.[1] === "workbook.manage" &&
      !(PERMISSIONS as readonly string[]).includes("workbook.delete"),
  );
}

// ── 12. Z7 — access codes ────────────────────────────────────────────────────

const CODE_SECRET = "WBC-SECRET-CODE";

async function z7Section(f: {
  centerA: Row;
  centerB: Row;
  manager: Row;
  desk: Row;
  teacher: Row;
  ownClass: Row;
  methodA: Row;
  buyer: Row;
}) {
  console.log("\n12. Z7 — access codes (one code per copy, on the workbook ledger)");
  const A = f.centerA.id;
  const tx = <T,>(fn: (t: Parameters<Parameters<typeof prisma.$transaction>[0]>[0]) => Promise<T>) => prisma.$transaction(fn);
  const codesOf = (n: number, tag: string) => Array.from({ length: n }, (_, i) => `${CODE_SECRET}-${tag}-${String(i + 1).padStart(3, "0")}`);
  const inStock = (workbookId: string) =>
    prisma.workbookCode.count({ where: { centerId: A, workbookId, saleId: null, outMovementId: null } });
  const ledger = async (workbookId: string) => (await workbookFiguresFor(prisma, A, workbookId)).onHand;
  const sellOne = (workbookId: string, quantity = 1, price = 15_000) =>
    tx((t) =>
      sellWorkbook(t, {
        centerId: A,
        workbookId,
        quantity,
        paymentMethodId: f.methodA.id,
        buyer: { kind: "walkIn", name: null },
        expectedUnitPrice: price,
        actorUserId: f.desk.id,
      }),
    );

  // The pure rules (lib/workbook-codes.ts).
  const pasted = parseCodeBatch("\uFEFF AAA-1 \r\n\"BBB-2\"\nCCC-3\n\n\n");
  check(
    "A batch is trimmed (BOM, spaces, one pair of quotes) and trailing blank lines are ignored",
    pasted.ok && JSON.stringify(pasted.codes) === JSON.stringify(["AAA-1", "BBB-2", "CCC-3"]),
    JSON.stringify(pasted),
  );
  const bad = parseCodeBatch(`AAA\n\nBBB\nAAA\n${"x".repeat(101)}\nCCC`);
  check(
    "Blank, repeated and over-long lines refuse the batch, by line number",
    !bad.ok && bad.error === "badCodeLines" &&
      JSON.stringify([bad.blank, bad.duplicate, bad.tooLong]) === JSON.stringify([[2], [4], [5]]),
    JSON.stringify(bad),
  );
  const tooMany = parseCodeBatch(Array.from({ length: MAX_CODES_PER_BATCH + 1 }, (_, i) => `C${i}`).join("\n"));
  check("More than 1,000 codes in one batch is refused", !tooMany.ok && tooMany.error === "tooManyCodes");
  check("An empty paste is refused", (() => { const r = parseCodeBatch(" \n \n"); return !r.ok && r.error === "codesRequired"; })());
  check(
    "A code is masked to its last 4 characters (a short one shows less)",
    maskCode("ABCD-1234-WXYZ") === `${CODE_MASK}WXYZ` && maskCode("AB12") === `${CODE_MASK}12` && maskCode("A") === CODE_MASK,
  );

  // A codes product: EGP 150 a code, 20 %.
  const made = await tx((t) =>
    createWorkbook(t, {
      centerId: A,
      teacherId: f.teacher.id,
      classGroupId: f.ownClass.id,
      title: TITLE,
      price: 15_000,
      centerShareType: "PERCENTAGE",
      centerShareValue: 20,
      kind: "CODE",
      actorUserId: f.manager.id,
    }),
  );
  if (!made.ok) throw new Error(`createWorkbook CODE: ${made.error}`);
  const codeId = made.workbookId;
  const withCopies = await tx((t) =>
    createWorkbook(t, {
      centerId: A, teacherId: f.teacher.id, classGroupId: null, title: TITLE, price: 15_000, centerShareType: "PERCENTAGE",
      centerShareValue: 20, kind: "CODE", initialCopies: 5, actorUserId: f.manager.id,
    }),
  );
  check("A codes product takes no \"copies received now\" (its stock is its codes)", !withCopies.ok && withCopies.error === "invalidQuantity");
  check(
    "The product is CODE, listed by kind, and its creation audit row carries the kind",
    (await prisma.workbook.findUniqueOrThrow({ where: { id: codeId } })).kind === "CODE" &&
      (await scopedWith(prisma, ctxFor(A, "MANAGER")).workbooks.list({ kind: "CODE" })).some((row) => row.id === codeId) &&
      !(await scopedWith(prisma, ctxFor(A, "MANAGER")).workbooks.list({ kind: "WORKBOOK" })).some((row) => row.id === codeId) &&
      JSON.stringify((await prisma.auditLog.findFirstOrThrow({ where: { action: "workbook.create", entityId: codeId } })).after).includes('"kind":"CODE"'),
  );

  // Stock only through codes.
  const bareReceive = await tx((t) =>
    recordStockMovement(t, { centerId: A, workbookId: codeId, kind: "RECEIVED", quantity: 3, note: null, actorUserId: f.manager.id }),
  );
  check("Receiving copies on a codes product is refused (codesRequired)", !bareReceive.ok && bareReceive.error === "codesRequired");
  const batch1 = codesOf(5, "a");
  const added = await tx((t) => addWorkbookCodes(t, { centerId: A, workbookId: codeId, codes: batch1, note: null, actorUserId: f.manager.id }));
  check(
    "Add codes: one RECEIVED movement of 5 at the price in force, 5 codes in stock, active",
    added.ok && added.onHand === 5 && (await inStock(codeId)) === 5 && (await ledger(codeId)) === 5 &&
      (await prisma.workbookStockMovement.count({ where: { workbookId: codeId, kind: "RECEIVED", quantity: 5, unitPrice: 15_000 } })) === 1,
    JSON.stringify(added),
  );
  const again = await tx((t) =>
    addWorkbookCodes(t, { centerId: A, workbookId: codeId, codes: ["FRESH-1", batch1[1], "FRESH-2", batch1[4]], note: null, actorUserId: f.manager.id }),
  );
  check(
    "Codes the product already holds refuse the whole batch, by line number (2 and 4), and nothing is written",
    !again.ok && again.error === "existingCodes" && JSON.stringify(again.lines) === "[2,4]" &&
      (await prisma.workbookCode.count({ where: { workbookId: codeId } })) === 5,
    JSON.stringify(again),
  );
  const batch2 = codesOf(3, "b");
  await tx((t) => addWorkbookCodes(t, { centerId: A, workbookId: codeId, codes: batch2, note: null, actorUserId: f.manager.id }));

  // A workbook takes no codes; codes take no workbook.
  const plainBook = await tx((t) =>
    createWorkbook(t, { centerId: A, teacherId: f.teacher.id, classGroupId: null, title: TITLE, price: 5_000, centerShareType: "PERCENTAGE", centerShareValue: 10, initialCopies: 2, actorUserId: f.manager.id }),
  );
  if (!plainBook.ok) throw new Error("plain workbook");
  const codesOnBook = await tx((t) => addWorkbookCodes(t, { centerId: A, workbookId: plainBook.workbookId, codes: ["X-1"], note: null, actorUserId: f.manager.id }));
  check("Adding codes to a workbook is refused (notCodes)", !codesOnBook.ok && codesOnBook.error === "notCodes");

  // Sales take codes oldest first, one per copy.
  const sale1 = await sellOne(codeId, 2);
  check(
    "A sale of 2 takes the 2 oldest codes (batch order), linked to the sale, and returns them",
    sale1.ok && JSON.stringify(sale1.codes) === JSON.stringify(batch1.slice(0, 2)) &&
      (await prisma.workbookCode.count({ where: { saleId: sale1.ok ? sale1.sale.id : "" } })) === 2 &&
      (await inStock(codeId)) === 6 && (await ledger(codeId)) === 6,
    JSON.stringify(sale1.ok ? sale1.codes.length : sale1),
  );
  check(
    "The sale's money is the workbook's: EGP 300, branch 60, teacher 240 (frozen, lib/money.ts)",
    sale1.ok && sale1.sale.amount === 30_000 && sale1.sale.centerShareSnapshot === 6_000 && sale1.sale.teacherShareSnapshot === 24_000,
  );

  // No two buyers ever get one code: parallel sales of the last codes.
  const race = await tx((t) =>
    createWorkbook(t, { centerId: A, teacherId: f.teacher.id, classGroupId: null, title: TITLE, price: 15_000, centerShareType: "PERCENTAGE", centerShareValue: 20, kind: "CODE", actorUserId: f.manager.id }),
  );
  if (!race.ok) throw new Error("race product");
  await tx((t) => addWorkbookCodes(t, { centerId: A, workbookId: race.workbookId, codes: codesOf(3, "race"), note: null, actorUserId: f.manager.id }));
  const results = await Promise.all(Array.from({ length: 6 }, () => sellOne(race.workbookId)));
  const won = results.filter((r): r is Extract<typeof r, { ok: true }> => r.ok);
  const handed = won.flatMap((r) => r.codes);
  check(
    "Six parallel one-code sales of 3 codes: exactly 3 succeed, each with its own code; the rest are refused out of stock",
    won.length === 3 && new Set(handed).size === 3 &&
      results.filter((r) => !r.ok && r.error === "notEnoughStock").length === 3 &&
      (await inStock(race.workbookId)) === 0 && (await ledger(race.workbookId)) === 0 &&
      (await prisma.workbook.findUniqueOrThrow({ where: { id: race.workbookId } })).active === false,
    JSON.stringify(results.map((r) => (r.ok ? r.codes : r.error))),
  );
  const shared = await prisma.$queryRaw<{ n: bigint }[]>`
    SELECT COUNT(*)::bigint AS n FROM "WorkbookCode" c
    WHERE c."workbookId" = ${race.workbookId} AND c."saleId" IS NOT NULL
    GROUP BY c."saleId" HAVING COUNT(*) <> 1`;
  check("Every race sale holds exactly one code (one code per copy)", shared.length === 0);

  // A void returns the codes.
  if (!sale1.ok) throw new Error("sale1");
  const voidBack = await tx((t) => voidWorkbookSale(t, { centerId: A, saleId: sale1.sale.id, reason: VOID_REASON, actorUserId: f.desk.id }));
  const returned = await prisma.workbookCode.findMany({ where: { workbookId: codeId, code: { in: batch1.slice(0, 2) } } });
  check(
    "A void puts the sale's codes back in stock, marked back from a void, and stock reconciles",
    voidBack.ok && returned.every((row) => row.saleId === null && row.outMovementId === null && row.voidedBack) &&
      (await inStock(codeId)) === 8 && (await ledger(codeId)) === 8,
  );
  const resold = await sellOne(codeId, 1);
  check(
    "A returned code sells again first (it is still the oldest)",
    resold.ok && resold.codes[0] === batch1[0],
    JSON.stringify(resold.ok ? resold.codes : resold),
  );

  // A used code is written off, not returned.
  if (!resold.ok) throw new Error("resold");
  const usedVoid = await tx((t) =>
    voidWorkbookSale(t, { centerId: A, saleId: resold.sale.id, reason: VOID_REASON, codesUsed: true, actorUserId: f.desk.id }),
  );
  const usedRow = await prisma.workbookCode.findFirstOrThrow({ where: { workbookId: codeId, code: batch1[0] } });
  const writeOff = usedRow.outMovementId
    ? await prisma.workbookStockMovement.findUnique({ where: { id: usedRow.outMovementId } })
    : null;
  check(
    "\"This code was already used\": the void writes the code off (an ADJUSTMENT of 1 with the reason), never back in stock",
    usedVoid.ok && usedRow.saleId === resold.sale.id && writeOff?.kind === "ADJUSTMENT" && writeOff.quantity === 1 &&
      writeOff.note === VOID_REASON && (await inStock(codeId)) === 7 && (await ledger(codeId)) === 7,
    JSON.stringify({ usedVoid, writeOff }),
  );
  const usedOnBook = await (async () => {
    const s = await tx((t) =>
      sellWorkbook(t, { centerId: A, workbookId: plainBook.workbookId, quantity: 1, paymentMethodId: f.methodA.id, buyer: { kind: "walkIn", name: null }, actorUserId: f.desk.id }),
    );
    if (!s.ok) return null;
    return tx((t) => voidWorkbookSale(t, { centerId: A, saleId: s.sale.id, reason: VOID_REASON, codesUsed: true, actorUserId: f.desk.id }));
  })();
  check("\"Already used\" on a workbook's sale is refused (notCodes), and nothing is voided", usedOnBook !== null && !usedOnBook.ok && usedOnBook.error === "notCodes");

  // Return and write off chosen codes in stock.
  const stockRows = await prisma.workbookCode.findMany({
    where: { workbookId: codeId, saleId: null, outMovementId: null },
    orderBy: [{ addedAt: "desc" }, { batchLine: "desc" }],
  });
  const [lastOne, secondLast] = stockRows;
  // Both sales so far were voided: no code of this product is on a live sale.
  const soldRow = await prisma.workbookCode.findFirst({ where: { workbookId: codeId, saleId: { not: null }, outMovementId: null } });
  const takeSold = await tx((t) =>
    removeWorkbookCodes(t, { centerId: A, workbookId: codeId, kind: "RETURNED", codeIds: [lastOne.id, usedRow.id], note: null, actorUserId: f.manager.id }),
  );
  check("Returning a code that is not in stock is refused (codesUnavailable), nothing moves", !takeSold.ok && takeSold.error === "codesUnavailable" && (await inStock(codeId)) === 7);
  const returnOne = await tx((t) =>
    removeWorkbookCodes(t, { centerId: A, workbookId: codeId, kind: "RETURNED", codeIds: [lastOne.id], note: null, actorUserId: f.manager.id }),
  );
  const writeOne = await tx((t) =>
    removeWorkbookCodes(t, { centerId: A, workbookId: codeId, kind: "ADJUSTMENT", codeIds: [secondLast.id], note: NOTE, actorUserId: f.manager.id }),
  );
  const noReason = await tx((t) =>
    removeWorkbookCodes(t, { centerId: A, workbookId: codeId, kind: "ADJUSTMENT", codeIds: [stockRows[2].id], note: null, actorUserId: f.manager.id }),
  );
  check(
    "Chosen codes are returned to the teacher or written off (a reason required), each out for good",
    returnOne.ok && writeOne.ok && !noReason.ok && noReason.error === "reasonRequired" &&
      (await inStock(codeId)) === 5 && (await ledger(codeId)) === 5 && soldRow === null,
  );

  // At a session: a codes product is offered and sold like a workbook.
  const session = await prisma.session.create({
    data: {
      centerId: A, classGroupId: f.ownClass.id, teacherId: f.teacher.id, date: todayInTimezone(DEFAULT_TIMEZONE), startTime: "00:02",
      endTime: "23:59", priceSnapshot: 10_000, timezone: DEFAULT_TIMEZONE,
    },
  });
  const offered = await offeredWorkbooks(prisma, A, { id: session.id, classGroupId: f.ownClass.id });
  const offer = offered.find((row) => row.id === codeId);
  check("A class's codes product is offered at its session, with its kind", offer?.kind === "CODE" && offer.onHand === 5 && workbookOffers(offered, "en").some((row) => row.id === codeId && row.kind === "CODE"));
  const atSession = await tx((t) =>
    sellSessionWorkbooksOrThrow(t, {
      centerId: A,
      sessionId: session.id,
      purchases: [{ workbookId: codeId, quantity: 1, expectedUnitPrice: 15_000 }],
      paymentMethodId: f.methodA.id,
      buyer: { kind: "student", studentProfileId: f.buyer.id },
      sessionAttendeeId: null,
      actorUserId: f.desk.id,
    }),
  );
  const atSessionSale = atSession.sales[0];
  check(
    "A session sale of a codes product carries its code back for the panel's confirmation",
    atSessionSale !== undefined && (atSession.codes[atSessionSale.id] ?? []).length === 1 && (await inStock(codeId)) === 4,
    JSON.stringify(Object.values(atSession.codes).map((list) => list.length)),
  );

  // The database's own rules.
  const trigger = async (fn: () => Promise<unknown>) => {
    try {
      await fn();
      return false;
    } catch {
      return true;
    }
  };
  const movement = await prisma.workbookStockMovement.findFirstOrThrow({ where: { workbookId: codeId, kind: "RECEIVED" } });
  check(
    "The guard trigger refuses a code on a workbook (not a codes product)",
    await trigger(() =>
      prisma.workbookCode.create({
        data: { centerId: A, workbookId: plainBook.workbookId, code: "NOPE-1", addedMovementId: movement.id, batchLine: 1, addedBy: f.manager.id },
      }),
    ),
  );
  check(
    "The guard trigger refuses linking a code to another product's sale",
    await trigger(() =>
      prisma.workbookCode.updateMany({ where: { workbookId: codeId, saleId: null, outMovementId: null }, data: { saleId: won[0]?.sale.id ?? "x" } }),
    ),
  );
  check(
    "The guard trigger refuses changing a code's text",
    await trigger(() => prisma.workbookCode.updateMany({ where: { workbookId: codeId, code: batch2[0] }, data: { code: "CHANGED" } })),
  );
  check(
    "A product's kind never changes (trigger Workbook_kind_fixed)",
    await trigger(() => prisma.workbook.updateMany({ where: { id: codeId }, data: { kind: "WORKBOOK" } })),
  );
  check(
    "CHECK WorkbookCode_code_shape refuses an untrimmed code",
    await trigger(() =>
      prisma.workbookCode.create({
        data: { centerId: A, workbookId: codeId, code: " padded ", addedMovementId: movement.id, batchLine: 999, addedBy: f.manager.id },
      }),
    ),
  );
  check(
    "A code is unique per product (WorkbookCode_workbookId_code_key)",
    await trigger(() =>
      prisma.workbookCode.create({
        data: { centerId: A, workbookId: codeId, code: batch2[0], addedMovementId: movement.id, batchLine: 998, addedBy: f.manager.id },
      }),
    ),
  );
  check(
    "Tenant isolation: another branch's scoped read never finds the product",
    (await scopedWith(prisma, ctxFor(f.centerB.id, "MANAGER")).workbooks.findById(codeId)) === null,
  );

  // Codes never go into an audit row.
  const allCodes = (await prisma.workbookCode.findMany({ where: { centerId: A }, select: { code: true } })).map((row) => row.code);
  const audits = await prisma.auditLog.findMany({ where: { centerId: A } });
  const auditText = JSON.stringify(audits.map((row) => [row.before, row.after]));
  check(
    "No audit row carries a code — only counts and ids (codeCount, codesReturned, codesWrittenOff)",
    allCodes.length > 0 && !allCodes.some((code) => auditText.includes(code)) && !auditText.includes(CODE_SECRET) &&
      audits.some((row) => JSON.stringify(row.after).includes('"codeCount"')) &&
      audits.some((row) => JSON.stringify(row.after).includes('"codesReturned"')) &&
      audits.some((row) => JSON.stringify(row.after).includes('"codesWrittenOff"')),
  );

  // Analytics: each kind's line, adding up to the block.
  const block = await workbookSalesTotals(prisma, A, { from: null, to: null }, DEFAULT_TIMEZONE);
  check(
    "Analytics: the block's totals are the WORKBOOK line + the CODE line",
    block.total === block.byKind.WORKBOOK.total + block.byKind.CODE.total &&
      block.copies === block.byKind.WORKBOOK.copies + block.byKind.CODE.copies &&
      // Live code sales: the race's 3 and the session's 1 (the other two were voided).
      block.byKind.CODE.copies === 4 && block.byKind.CODE.total === 60_000,
    JSON.stringify(block.byKind),
  );
  const line = await teacherWorkbookLine(prisma, A, f.teacher.id, { from: null, to: null }, DEFAULT_TIMEZONE);
  check("The teacher's line counts codes apart (codes ≤ copies)", line.codes === 4 && line.copies >= line.codes, JSON.stringify(line));

  // Settle and delete, like a workbook.
  const leftovers = await prisma.workbookCode.findMany({ where: { workbookId: race.workbookId, saleId: null, outMovementId: null } });
  const raceFigures = await workbookFiguresFor(prisma, A, race.workbookId);
  if (raceFigures.position > 0) {
    await tx((t) => payWorkbookTeacher(t, { centerId: A, workbookId: race.workbookId, kind: "PAYOUT", amount: raceFigures.position, note: null, actorUserId: f.manager.id }));
  }
  const deleted = await tx((t) => deleteWorkbook(t, { centerId: A, workbookId: race.workbookId, actorUserId: f.manager.id }));
  check("A sold-out, settled codes product is deleted like a workbook (soft)", leftovers.length === 0 && deleted.ok);

  // Who sees a code (static — the pages decide, the readers never log).
  const view = readFileSync(join(ROOT, "app", "[locale]", "(center)", "workbooks", "workbook-detail-view.tsx"), "utf8");
  const receipt = readFileSync(join(ROOT, "app", "[locale]", "(print)", "workbooks", "[id]", "sales", "[saleId]", "receipt", "page.tsx"), "utf8");
  const teacherView = readFileSync(join(ROOT, "app", "[locale]", "(teacher)", "teacher", "workbooks", "teacher-products-view.tsx"), "utf8");
  const writer = readFileSync(join(ROOT, "lib", "db", "workbooks.ts"), "utf8");
  check(
    "Masking: an unsold code reaches the client in full only for workbook.manage; a sold one only for workbook.sell / .manage (static)",
    /code: canManage \? row\.code : null/.test(view) && /masked: maskCode\(row\.code\)/.test(view) &&
      /const seeSoldCodes = canSell \|\| canManage;/.test(view) && /full=\{seeSoldCodes\}/.test(view) &&
      /const fullCodes = ctxCan\(ctx, "workbook\.sell"\) \|\| ctxCan\(ctx, "workbook\.manage"\);/.test(receipt),
  );
  check(
    "The teacher's portal never reads a code, and the writer never logs one (static)",
    !/workbookCode|WorkbookCode|saleCodes|codesInStock/.test(teacherView) && !/console\.(log|info|warn|error)/.test(writer),
  );
  const z7 = readFileSync(join(ROOT, "prisma", "migrations", "20261209180000_z7_access_codes", "migration.sql"), "utf8")
    .split("\n")
    .filter((line) => !line.trimStart().startsWith("--"))
    .join("\n");
  check(
    "The Z7 migration: RLS on WorkbookCode, its CHECKs, both triggers with the REVOKE block, and nothing dropped (static)",
    z7.includes(`ALTER TABLE "WorkbookCode" ENABLE ROW LEVEL SECURITY;`) && /"WorkbookCode_code_shape"/.test(z7) &&
      /CREATE TRIGGER "WorkbookCode_guard"/.test(z7) && /CREATE TRIGGER "Workbook_kind_fixed"/.test(z7) &&
      /REVOKE ALL ON FUNCTION/.test(z7) && !/DROP (INDEX|TABLE|COLUMN|TYPE)/i.test(z7),
  );
  check(
    "Codes add no matrix action: they use workbook.view / .manage / .sell / .own.view (static)",
    !(PERMISSIONS as readonly string[]).some((action) => action.startsWith("code")) &&
      /addWorkbookCodesAction[\s\S]*?actionScope\("workbook\.manage"\)/.test(readFileSync(join(ROOT, "app", "[locale]", "(center)", "workbooks", "actions.ts"), "utf8")) &&
      /removeWorkbookCodesAction[\s\S]*?actionScope\("workbook\.manage"\)/.test(readFileSync(join(ROOT, "app", "[locale]", "(center)", "workbooks", "actions.ts"), "utf8")),
  );
}

// ── 13. Z8 — a workspace's own products never reach a branch ──────────────────

async function z8Section(f: { centerA: Row }) {
  console.log("\n13. Z8 — a PERSONAL workspace's workbooks: a 0 cut, no teacher payment, never on a branch read");
  const A = f.centerA.id;
  const tx = <T,>(fn: (t: Parameters<Parameters<typeof prisma.$transaction>[0]>[0]) => Promise<T>) => prisma.$transaction(fn);
  const owner = await prisma.user.create({
    data: { firstName: "Z8", lastName: "WBC", email: `${EMAIL}ws-owner@kayedu.test`, locale: "en", premiumUntil: new Date(Date.now() + 30 * 86_400_000) },
  });
  const ws = await createWorkspace(prisma, owner.id, { name: "WBC workspace" });
  check("A premium teacher's workspace for the branch-isolation checks", ws.ok);
  if (!ws.ok) return;
  const W = ws.workspaceId;
  const branchTotals = JSON.stringify(await workbookSalesTotals(prisma, A, { from: null, to: null }, DEFAULT_TIMEZONE));
  const branchLine = JSON.stringify(await teacherWorkbookLine(prisma, A, owner.id, { from: null, to: null }, DEFAULT_TIMEZONE));
  const book = await tx((t) =>
    createWorkbook(t, {
      centerId: W,
      teacherId: owner.id,
      actorUserId: owner.id,
      title: "WBC own notes",
      price: 3_000,
      centerShareType: "PERCENTAGE",
      centerShareValue: 0,
      classGroupId: null,
      initialCopies: 5,
    }),
  );
  const cut = await tx((t) =>
    createWorkbook(t, { centerId: W, teacherId: owner.id, actorUserId: owner.id, title: "Cut", price: 3_000, centerShareType: "PERCENTAGE", centerShareValue: 20, classGroupId: null }),
  );
  check("A workspace keeps workbooks at the forced 0 cut, and refuses any other (workspaceCutFixed)", book.ok && !cut.ok && cut.error === "workspaceCutFixed");
  if (!book.ok) return;
  const [cash] = await prisma.centerPaymentMethod.findMany({ where: { centerId: W } });
  const sale = await tx((t) =>
    sellWorkbook(t, { centerId: W, workbookId: book.workbookId, quantity: 2, paymentMethodId: cash.id, buyer: { kind: "walkIn", name: null }, actorUserId: owner.id }),
  );
  check("A workspace sale freezes a 0 centre share: the teacher keeps 100%", sale.ok && sale.sale.centerShareSnapshot === 0 && sale.sale.teacherShareSnapshot === 6_000);
  const managerA = scopedWith(prisma, ctxFor(A, "MANAGER"));
  const listed = await managerA.workbooks.list({});
  const fromBranch = await tx((t) =>
    sellWorkbook(t, { centerId: A, workbookId: book.workbookId, quantity: 1, paymentMethodId: cash.id, buyer: { kind: "walkIn", name: null }, actorUserId: owner.id }),
  );
  const voidFromBranch = sale.ok ? await tx((t) => voidWorkbookSale(t, { centerId: A, saleId: sale.sale.id, reason: "x", actorUserId: owner.id })) : null;
  check(
    "A workspace product is never listed, found, sold or voided through a branch's centerId",
    !listed.some((row) => row.id === book.workbookId) && (await managerA.workbooks.findById(book.workbookId)) === null &&
      !fromBranch.ok && fromBranch.error === "notFound" && voidFromBranch !== null && !voidFromBranch.ok && voidFromBranch.error === "notFound",
  );
  check(
    "A workspace sale moves no branch figure: Analytics' Workbooks block and the teacher's branch line are unchanged",
    JSON.stringify(await workbookSalesTotals(prisma, A, { from: null, to: null }, DEFAULT_TIMEZONE)) === branchTotals &&
      JSON.stringify(await teacherWorkbookLine(prisma, A, owner.id, { from: null, to: null }, DEFAULT_TIMEZONE)) === branchLine,
  );
  const pay = await tx((t) =>
    payWorkbookTeacher(t, { centerId: W, workbookId: book.workbookId, kind: "PAYOUT", amount: 1_000, note: null, actorUserId: owner.id }),
  );
  const raw = await prisma.workbookTeacherPayment
    .create({ data: { centerId: W, workbookId: book.workbookId, teacherId: owner.id, kind: "ADVANCE", amount: 100, paidBy: owner.id } })
    .then(() => "ok", () => "refused");
  check("No teacher payment in a workspace: the writer (workspaceNotSettled) and the trigger refuse it", !pay.ok && pay.error === "workspaceNotSettled" && raw === "refused");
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
      console.error(`\n${failures} check(s) failed.`);
      process.exit(1);
    }
    console.log("\nAll workbook checks passed.");
  });
