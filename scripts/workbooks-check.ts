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
 * 10. what a session offers (its class's — AA8: unless sessions-only, then
 *     only linked sessions — and attached ones) and the attach
 *     rules; the check-in's payment and its workbook sales on ONE
 *     transaction that rolls back together; out of stock refuses only that
 *     workbook (the payment and the other sale stand); stock and money
 *     reconcile (the receipt's Workbooks totals, the attendance money
 *     unchanged); voiding the payment leaves the sale; a session not today or
 *     closed sells nothing; the three callers sell on the payment's own
 *     transaction (static).
 * Z6 (D-Z06) adds section 11 — stock, buyers and deleting:
 * 11. a workbook created with copies (one RECEIVED movement at its price;
 *     AA8: 0 receives nothing); restock at a new price (later sales only;
 *     the movement records it); out of stock at 0 by a sale, a return or an
 *     adjustment, active again by receiving or a void; AA8 (D-AA8-1) who can
 *     buy — Anyone, or Students of this teacher (an ACTIVE enrolment in any
 *     of their classes here, a roster row of any status at any session of
 *     theirs, or this session's roster; never a walk-in; no class needed),
 *     the DEPRECATED rules refused; at a session too; AA8 (D-AA8-3) Sell at —
 *     every session of the class or chosen ones, its refusals and audit row;
 *     a workbook that ran out is still reported out of stock at a session;
 *     delete only when empty and settled — a soft delete that leaves every
 *     list, refuses every write, and keeps every analytics figure; the CHECKs
 *     and the Z6 and AA8 migrations (static).
 * Z7 (D-Z07) adds section 12 — codes; AA8 (D-AA8-4, D-AA8-5) re-decided it:
 * 12. a CODE product's stock is a quantity like a workbook (the quantity
 *     received at creation, received / returned / written off); no
 *     WorkbookCode is written and a sale writes no code; six parallel sales
 *     of 3 cards sell 3; a void returns cards to on hand and leaves an old
 *     sale's code row untouched; never attached, offered or sold at a
 *     session; the kind and guard triggers stay; no code in any audit row;
 *     analytics by kind; settle and delete; no screen shows a code (static).
 * Z8 (D-Z08) adds section 13 — a PERSONAL workspace's own products:
 * 13. a workspace product (the forced 0 cut, the owner as teacher) is never
 *     listed, found, sold or voided through a branch's centerId; a sale in
 *     the workspace moves no branch figure (Analytics' block, the teacher's
 *     branch line); the cut and teacher payments are refused there (writer
 *     and triggers).
 * AA8 (T48) adds section 14 — the teacher's global Workbooks:
 * 14. per place (a branch, the teacher's workspace) the products with on
 *     hand, the period's sales, revenue and share, and the position — a
 *     workspace product always settled at a 0 cut; the period (30 days,
 *     custom); the Sales tab's buyers (the teacher's students named, others
 *     not, a branch walk-in's typed name never); no settlement read.
 * Needs a reachable (staging or local) database; cleans up after itself.
 */
import { readFileSync, readdirSync } from "node:fs";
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
  setWorkbookSellAt,
  workbookOffers,
} from "../lib/db/session-workbooks.ts";
import { forbiddenAuditKey } from "../lib/db/audit-row.ts";
import { provisionCenterBaseline } from "../lib/db/provision.ts";
import { scopedWith } from "../lib/db/scoped.ts";
import { scopedData } from "../lib/db/tenant-scope.ts";
import { createWorkspace } from "../lib/db/workspaces.ts";
import { mergeTeacherSales, sumPlaces, teacherProductsAt, teacherSalesAt } from "../lib/db/teacher-workbooks.ts";
import {
  createWorkbook,
  deleteBlocker,
  deleteWorkbook,
  isTeacherStudent,
  payWorkbookTeacher,
  recordStockMovement,
  sellWorkbook,
  updateWorkbook,
  voidWorkbookSale,
  workbookFiguresFor,
} from "../lib/db/workbooks.ts";
import { workbookSaleSplit } from "../lib/money.ts";
import { DEFAULT_TIMEZONE, addDays, dateKey, todayInTimezone } from "../lib/scheduling.ts";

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
  const teacherLoader = readFileSync(join(ROOT, "app", "[locale]", "(teacher)", "teacher", "workbooks", "load-products.ts"), "utf8");
  check(
    "AA8 (T48): the teacher's Workbooks reads only branches that grant workbook.own.view and the teacher's own workspaces, pinned to teacherId = the signed-in teacher; without the permission or a workspace the page refuses (static)",
    /scope\.inView\.filter\(\(ctx\) => ctxCan\(ctx, "workbook\.own\.view"\)\)/.test(teacherLoader) &&
      /ownedWorkspaceSources\(prisma, user\.id,/.test(teacherLoader) &&
      /getTeacherWorkspaceScope\(\)/.test(teacherPage) &&
      /if \(!ctxCan\(ctx, "workbook\.own\.view"\) && !\(await ownsAnyWorkspace\(prisma, scope\.user\.id\)\)\) \{\s*await requirePermission\(ctx, "workbook\.own\.view"\);/.test(teacherPage) &&
      /teacherProductsAt\(prisma, place, user\.id,/.test(teacherLoader) && /teacherSalesAt\(prisma, place, user\.id,/.test(teacherLoader) &&
      !/Action\(/.test(teacherLoader),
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
  await teacherViewSection({ centerA, manager, desk, teacher, ownClass, methodA, buyer });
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
    "A session offers its class's active workbooks (AA8: unless sold at chosen sessions only — section 11), not an unlinked one",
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
  // AA8 (T28): the quantity received is optional — 0 receives nothing; a negative or fractional one is refused.
  const zeroCopies = await create({ title: `${TITLE} z6 zero`, initialCopies: 0 });
  const badCopies = await create({ title: `${TITLE} z6 bad`, initialCopies: -1 });
  check(
    "AA8: a starting quantity of 0 creates the workbook with no movement; a negative one is refused and nothing is written",
    zeroCopies.ok && (await prisma.workbookStockMovement.count({ where: { centerId: A, workbookId: zeroCopies.workbookId } })) === 0 &&
      !badCopies.ok && badCopies.error === "invalidQuantity" &&
      (await prisma.workbook.count({ where: { centerId: A, title: `${TITLE} z6 bad` } })) === 0,
  );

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

  // Who can buy (AA8, D-AA8-1): Anyone, or Students of this teacher.
  const today = todayInTimezone(DEFAULT_TIMEZONE);
  const enrolled = await student(A, "WBC-Z6-E");
  await prisma.enrollment.create({ data: scopedData(A, { classGroupId: f.ownClass.id, studentProfileId: enrolled.id }) });
  // A student who was on a roster of this teacher's long ago (any status: Absent here).
  const pastAttendee = await student(A, "WBC-AA8-P");
  const pastSession = await prisma.session.create({
    data: {
      centerId: A, classGroupId: null, teacherId: f.teacher.id, date: addDays(today, -40), startTime: "10:00", endTime: "11:00",
      priceSnapshot: 10_000, timezone: DEFAULT_TIMEZONE, title: "WBC aa8 past", centerShareType: "PERCENTAGE", centerShareValue: 20,
    },
  });
  await prisma.sessionAttendee.create({
    data: scopedData(A, { sessionId: pastSession.id, studentProfileId: pastAttendee.id, attendanceStatus: "ABSENT", isDropIn: true, recordedBy: f.desk.id }),
  });
  // A student of this branch who was never the teacher's (f.buyer was: section 10 checked them in at the teacher's session).
  const neverTheirs = await student(A, "WBC-AA8-S");
  // A session of somebody else's, with a student of this branch on its roster who was never the teacher's.
  const rosterOnly = await student(A, "WBC-AA8-R");
  const foreignSession = await prisma.session.create({
    data: {
      centerId: A, classGroupId: null, teacherId: f.manager.id, date: today, startTime: "00:00", endTime: "23:59",
      priceSnapshot: 10_000, timezone: DEFAULT_TIMEZONE, title: "WBC aa8 other teacher", centerShareType: "PERCENTAGE", centerShareValue: 20,
    },
  });
  const rosterOnlyRow = await prisma.sessionAttendee.create({
    data: scopedData(A, { sessionId: foreignSession.id, studentProfileId: rosterOnly.id, isDropIn: true, recordedBy: f.desk.id }),
  });

  const deprecated = await create({ title: `${TITLE} z6 deprecated`, buyerRule: "CLASS_WARN" });
  check(
    "AA8: a DEPRECATED class rule is refused by the writer (invalidBuyerRule) and nothing is written",
    !deprecated.ok && deprecated.error === "invalidBuyerRule" &&
      (await prisma.workbook.count({ where: { centerId: A, title: `${TITLE} z6 deprecated` } })) === 0,
  );
  // The rule needs no class any more.
  const only = await create({ title: `${TITLE} z6 only`, buyerRule: "TEACHER_STUDENTS", initialCopies: 20 });
  if (!only.ok) throw new Error(`z6 only: ${only.error}`);
  const onlyId = only.workbookId;
  const [walkInOnly, strangerOnly, enrolledBuys, pastBuys] = [
    await sell(onlyId, { expectedUnitPrice: 5_000 }),
    await sell(onlyId, { buyer: { kind: "student", studentProfileId: neverTheirs.id } }),
    await sell(onlyId, { buyer: { kind: "student", studentProfileId: enrolled.id } }),
    await sell(onlyId, { buyer: { kind: "student", studentProfileId: pastAttendee.id } }),
  ];
  check(
    "AA8: Students of this teacher needs no class; it refuses a walk-in and a student who was never the teacher's (notForThisBuyer), and sells to one enrolled in any of the teacher's classes and to one who attended (even Absent) a session of theirs long ago",
    !walkInOnly.ok && walkInOnly.error === "notForThisBuyer" && !strangerOnly.ok && strangerOnly.error === "notForThisBuyer" &&
      enrolledBuys.ok && pastBuys.ok,
  );
  const [rosterNoSession, rosterAtSession] = [
    await sell(onlyId, { buyer: { kind: "student", studentProfileId: rosterOnly.id } }),
    await sell(onlyId, { buyer: { kind: "student", studentProfileId: rosterOnly.id }, sessionId: foreignSession.id, sessionAttendeeId: rosterOnlyRow.id }),
  ];
  check(
    "AA8: on the roster of the session it is sold at counts too — the same student is refused with no session and sells there",
    !rosterNoSession.ok && rosterNoSession.error === "notForThisBuyer" && rosterAtSession.ok,
  );
  check(
    "AA8: isTeacherStudent reads the teacher's enrolments and rosters at this branch only (any status), and this session's roster",
    (await isTeacherStudent(prisma, A, f.teacher.id, enrolled.id)) && (await isTeacherStudent(prisma, A, f.teacher.id, pastAttendee.id)) &&
      !(await isTeacherStudent(prisma, A, f.teacher.id, neverTheirs.id)) && !(await isTeacherStudent(prisma, A, f.teacher.id, rosterOnly.id)) &&
      (await isTeacherStudent(prisma, A, f.teacher.id, f.buyer.id)) &&
      (await isTeacherStudent(prisma, A, f.teacher.id, rosterOnly.id, foreignSession.id)) &&
      !(await isTeacherStudent(prisma, A, f.manager.id, enrolled.id)),
  );
  const toAnyone = await tx((t) =>
    updateWorkbook(t, {
      centerId: A, workbookId: onlyId, actorUserId: f.manager.id, title: `${TITLE} z6 only`, classGroupId: null,
      price: 5_000, centerShareType: "PERCENTAGE", centerShareValue: 20, active: true, buyerRule: "ANYONE",
    }),
  );
  const ruleAudit = await prisma.auditLog.findFirst({ where: { centerId: A, action: "workbook.update", entityId: onlyId }, orderBy: { createdAt: "desc" } });
  const anyoneWalkIn = await sell(onlyId, { expectedUnitPrice: 5_000 });
  check(
    "AA8: back to Anyone a walk-in buys; the edit's audit row carries the rule before → after",
    toAnyone.ok && anyoneWalkIn.ok &&
      (ruleAudit?.before as Record<string, unknown> | null)?.buyerRule === "TEACHER_STUDENTS" &&
      (ruleAudit?.after as Record<string, unknown> | null)?.buyerRule === "ANYONE",
  );
  const backToDeprecated = await tx((t) =>
    updateWorkbook(t, {
      centerId: A, workbookId: onlyId, actorUserId: f.manager.id, title: `${TITLE} z6 only`, classGroupId: null,
      price: 5_000, centerShareType: "PERCENTAGE", centerShareValue: 20, active: true, buyerRule: "CLASS_ONLY",
    }),
  );
  check("AA8: an edit to a DEPRECATED rule is refused (invalidBuyerRule)", !backToDeprecated.ok && backToDeprecated.error === "invalidBuyerRule");
  await tx((t) =>
    updateWorkbook(t, {
      centerId: A, workbookId: onlyId, actorUserId: f.manager.id, title: `${TITLE} z6 only`, classGroupId: null,
      price: 5_000, centerShareType: "PERCENTAGE", centerShareValue: 20, active: true, buyerRule: "TEACHER_STUDENTS",
    }),
  );

  // At a session (the desk's check-in, the roster): everyone sold to is on its roster.
  const classSession = await prisma.session.create({
    data: {
      centerId: A, classGroupId: f.ownClass.id, teacherId: f.teacher.id, date: today, startTime: "00:01", endTime: "23:59",
      priceSnapshot: 10_000, timezone: DEFAULT_TIMEZONE,
    },
  });
  await tx((t) => attachSessionWorkbook(t, { centerId: A, sessionId: classSession.id, workbookId: onlyId, actorUserId: f.manager.id }));
  const ranOut = await create({ title: `${TITLE} z6 ran-out`, classGroupId: f.ownClass.id, initialCopies: 1 });
  if (!ranOut.ok) throw new Error(`z6 ran-out: ${ranOut.error}`);
  await sell(ranOut.workbookId);
  const offers = workbookOffers(await offeredWorkbooks(prisma, A, classSession));
  check(
    "The class's session offers a workbook that ran out (inactive, 0 on hand) as a row, and the linked one; a row carries no buyer rule (AA8)",
    offers.some((row) => row.id === ranOut.workbookId && row.onHand === 0) && offers.some((row) => row.id === onlyId) &&
      offers.every((row) => Object.keys(row).sort().join() === "id,onHand,price,title"),
  );
  const strangerRow = await prisma.sessionAttendee.create({
    data: scopedData(A, { sessionId: classSession.id, studentProfileId: f.buyer.id, isDropIn: true, recordedBy: f.desk.id }),
  });
  const deskSale = (buyerId: string, attendeeId: string | null, purchases: Parameters<typeof sellSessionWorkbooksOrThrow>[1]["purchases"]) =>
    tx((t) =>
      sellSessionWorkbooksOrThrow(t, {
        centerId: A, sessionId: classSession.id, purchases, paymentMethodId: f.methodA.id,
        buyer: { kind: "student", studentProfileId: buyerId }, sessionAttendeeId: attendeeId, actorUserId: f.desk.id,
      }),
    ).then((outcome) => ({ ok: true as const, outcome }), (error: unknown) => {
      if (error instanceof SessionWorkbookRefusal) return { ok: false as const, error: error.error };
      throw error;
    });
  const salesBefore = await prisma.workbookSale.count({ where: { centerId: A, sessionId: classSession.id } });
  const offRoster = await deskSale(rosterOnly.id, null, [{ workbookId: onlyId, quantity: 1, expectedUnitPrice: 5_000 }]);
  const onRoster = await deskSale(f.buyer.id, strangerRow.id, [{ workbookId: onlyId, quantity: 1, expectedUnitPrice: 5_000 }]);
  const outRow = await deskSale(f.buyer.id, strangerRow.id, [{ workbookId: ranOut.workbookId, quantity: 1, expectedUnitPrice: 5_000 }]);
  check(
    "At a session: a student not on its roster and never the teacher's is refused (notForThisBuyer, nothing sold); one on its roster buys; a workbook that ran out is reported out of stock, not \"no longer offered\"",
    !offRoster.ok && offRoster.error === "notForThisBuyer" && onRoster.ok && onRoster.outcome.sales.length === 1 &&
      outRow.ok && outRow.outcome.outOfStock.length === 1 && outRow.outcome.outOfStock[0].onHand === 0 &&
      (await prisma.workbookSale.count({ where: { centerId: A, sessionId: classSession.id } })) === salesBefore + 1,
  );

  // Sell at (AA8, D-AA8-3): every session of the class, or chosen sessions.
  const nextSession = await prisma.session.create({
    data: {
      centerId: A, classGroupId: f.ownClass.id, teacherId: f.teacher.id, date: addDays(today, 1), startTime: "10:00", endTime: "11:00",
      priceSnapshot: 10_000, timezone: DEFAULT_TIMEZONE,
    },
  });
  const chosen = await create({ title: `${TITLE} aa8 chosen`, classGroupId: f.ownClass.id, initialCopies: 5 });
  if (!chosen.ok) throw new Error(`aa8 chosen: ${chosen.error}`);
  const chosenId = chosen.workbookId;
  const offersAt = async (session: { id: string; classGroupId: string | null }) =>
    (await offeredWorkbooks(prisma, A, session)).filter((row) => row.id === chosenId);
  const beforeChoice = [await offersAt(classSession), await offersAt(nextSession)];
  const attachEvery = await tx((t) => attachSessionWorkbook(t, { centerId: A, sessionId: nextSession.id, workbookId: chosenId, actorUserId: f.manager.id }));
  const sellAt = (sessionsOnly: boolean, sessionIds: string[], workbookId = chosenId) =>
    tx((t) => setWorkbookSellAt(t, { centerId: A, workbookId, sessionsOnly, sessionIds, actorUserId: f.manager.id }));
  const pick = await sellAt(true, [nextSession.id]);
  const afterChoice = [await offersAt(classSession), await offersAt(nextSession)];
  const sellAtAudit = await prisma.auditLog.findFirst({ where: { centerId: A, action: "workbook.update", entityId: chosenId }, orderBy: { createdAt: "desc" } });
  check(
    "AA8 Sell at: by default every session of the class offers the workbook (attaching it to one is alreadyOffered); with Chosen sessions only the linked one does, as a session row",
    beforeChoice[0].length === 1 && beforeChoice[0][0].source === "class" && beforeChoice[1].length === 1 &&
      !attachEvery.ok && attachEvery.error === "alreadyOffered" &&
      pick.ok && pick.attached === 1 && afterChoice[0].length === 0 && afterChoice[1].length === 1 && afterChoice[1][0].source === "session" &&
      (await prisma.workbook.findUniqueOrThrow({ where: { id: chosenId } })).sessionsOnly,
  );
  check(
    "AA8 Sell at: one workbook.update row (source sellAt) with ids and counts only",
    sellAtAudit !== null && forbiddenAuditKey(sellAtAudit.before) === null && forbiddenAuditKey(sellAtAudit.after) === null &&
      (sellAtAudit.after as Record<string, unknown>).source === "sellAt" &&
      JSON.stringify((sellAtAudit.after as Record<string, unknown>).attachedSessionIds) === JSON.stringify([nextSession.id]) &&
      !JSON.stringify([sellAtAudit.before, sellAtAudit.after]).includes(TITLE),
  );
  const notChosen = await deskSale(f.buyer.id, strangerRow.id, [{ workbookId: chosenId, quantity: 1, expectedUnitPrice: 5_000 }]);
  const linkThis = await tx((t) => attachSessionWorkbook(t, { centerId: A, sessionId: classSession.id, workbookId: chosenId, actorUserId: f.manager.id }));
  check(
    "AA8 Sell at: a session of the class it wasn't chosen for sells nothing of it (notOffered); attaching it there is allowed (a sessions-only workbook)",
    !notChosen.ok && notChosen.error === "notOffered" && linkThis.ok && (await offersAt(classSession)).length === 1,
  );
  const [none, otherClassSession, wrongKind, noClassBook] = [
    await sellAt(true, []),
    await sellAt(true, [pastSession.id]),
    await (async () => {
      const cards = await create({ title: `${TITLE} aa8 cards-sellat`, kind: "CODE", initialCopies: 2 });
      return cards.ok ? sellAt(true, [nextSession.id], cards.workbookId) : null;
    })(),
    await sellAt(true, [nextSession.id], onlyId),
  ];
  check(
    "AA8 Sell at refuses no session (sessionsRequired), a session that isn't the class's open one (sessionNotFound), a codes product (codesNotAtSessions) and a workbook with no class (noClass)",
    !none.ok && none.error === "sessionsRequired" && !otherClassSession.ok && otherClassSession.error === "sessionNotFound" &&
      wrongKind !== null && !wrongKind.ok && wrongKind.error === "codesNotAtSessions" && !noClassBook.ok && noClassBook.error === "noClass",
  );
  const back2Every = await sellAt(false, []);
  check(
    "AA8 Sell at: back to Every session unlinks the class's open sessions and every session of the class offers it again",
    back2Every.ok && back2Every.detached === 2 && !(await prisma.workbook.findUniqueOrThrow({ where: { id: chosenId } })).sessionsOnly &&
      (await offersAt(classSession))[0]?.source === "class" && (await offersAt(nextSession))[0]?.source === "class",
  );
  await sellAt(true, [nextSession.id]);
  const classChange = await tx((t) =>
    updateWorkbook(t, {
      centerId: A, workbookId: chosenId, actorUserId: f.manager.id, title: `${TITLE} aa8 chosen`, classGroupId: null,
      price: 5_000, centerShareType: "PERCENTAGE", centerShareValue: 20, active: true,
    }),
  );
  check(
    "AA8 Sell at: clearing the class sets it back to every session (the CHECK's rule: sessions-only needs a class)",
    classChange.ok && !(await prisma.workbook.findUniqueOrThrow({ where: { id: chosenId } })).sessionsOnly,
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
  // AA8 (D-AA8-1, D-AA8-4): the database refuses a DEPRECATED rule and a codes product tied to a class or to chosen sessions.
  check(
    "AA8: the database refuses a DEPRECATED buyer rule (Workbook_buyer_rule_current), sessions-only with no class, and a codes product with a class (Workbook_code_no_class)",
    (await refused(() => prisma.workbook.update({ where: { id: onlyId }, data: { buyerRule: "CLASS_WARN" } }))) &&
      (await refused(() => prisma.workbook.update({ where: { id: onlyId }, data: { buyerRule: "CLASS_ONLY" } }))) &&
      (await refused(() => prisma.workbook.update({ where: { id: onlyId }, data: { sessionsOnly: true } }))) &&
      (await refused(() =>
        prisma.workbook.create({
          data: {
            centerId: A, teacherId: f.teacher.id, classGroupId: f.ownClass.id, title: `${TITLE} aa8 db-code`, price: 100,
            centerShareType: "PERCENTAGE", centerShareValue: 0, kind: "CODE", createdBy: f.manager.id,
          },
        }),
      )),
  );
  const aa8Dirs = readdirSync(join(ROOT, "prisma", "migrations")).filter((dir) => /_aa8_workbooks_/.test(dir)).sort();
  const aa8 = aa8Dirs
    .map((dir) => readFileSync(join(ROOT, "prisma", "migrations", dir, "migration.sql"), "utf8"))
    .join("\n")
    .split("\n")
    .filter((line) => !line.trimStart().startsWith("--"))
    .join("\n");
  check(
    "AA8 migrations: the new value is added in its own migration, the old rules are mapped (CLASS_WARN → ANYONE, CLASS_ONLY → TEACHER_STUDENTS), the two CHECKs, sessionsOnly, and nothing dropped (static)",
    aa8Dirs.length === 2 && /ADD VALUE 'TEACHER_STUDENTS'/.test(readFileSync(join(ROOT, "prisma", "migrations", aa8Dirs[0], "migration.sql"), "utf8")) &&
      /SET "buyerRule" = 'ANYONE' WHERE "buyerRule" = 'CLASS_WARN'/.test(aa8) &&
      /SET "buyerRule" = 'TEACHER_STUDENTS' WHERE "buyerRule" = 'CLASS_ONLY'/.test(aa8) &&
      /"Workbook_buyer_rule_current"/.test(aa8) && /"Workbook_code_no_class"/.test(aa8) && /"sessionsOnly" BOOLEAN NOT NULL DEFAULT false/.test(aa8) &&
      !/DROP (INDEX|TABLE|COLUMN|TYPE)/i.test(aa8),
  );
  const actions = readFileSync(join(ROOT, "app", "[locale]", "(center)", "workbooks", "actions.ts"), "utf8");
  check(
    "Delete is under workbook.manage and no new permission exists (static)",
    actions.slice(actions.indexOf("export async function deleteWorkbookAction(")).match(/actionScope\("([^"]+)"\)/)?.[1] === "workbook.manage" &&
      !(PERMISSIONS as readonly string[]).includes("workbook.delete"),
  );
}

// ── 12. Z7 / AA8 — code cards: a quantity like a workbook ─────────────────────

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
  console.log("\n12. Z7 / AA8 — code cards: received, sold and voided as a quantity; no code text; never at a session");
  const A = f.centerA.id;
  const tx = <T,>(fn: (t: Parameters<Parameters<typeof prisma.$transaction>[0]>[0]) => Promise<T>) => prisma.$transaction(fn);
  const ledger = async (workbookId: string) => (await workbookFiguresFor(prisma, A, workbookId)).onHand;
  const newCodes = (input: Partial<Parameters<typeof createWorkbook>[1]> = {}) =>
    tx((t) =>
      createWorkbook(t, {
        centerId: A, teacherId: f.teacher.id, classGroupId: null, title: TITLE, price: 15_000,
        centerShareType: "PERCENTAGE", centerShareValue: 20, kind: "CODE", actorUserId: f.manager.id, ...input,
      }),
    );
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
  const move = (workbookId: string, kind: "RECEIVED" | "RETURNED" | "ADJUSTMENT", quantity: number, note: string | null = null) =>
    tx((t) => recordStockMovement(t, { centerId: A, workbookId, kind, quantity, note, actorUserId: f.manager.id }));
  const codeRowsBefore = await prisma.workbookCode.count({ where: { centerId: A } });

  // T28 — "New code product" takes the quantity received; a codes product has no class (D-AA8-4).
  const withClass = await newCodes({ classGroupId: f.ownClass.id, initialCopies: 5 });
  check("AA8: a codes product with a class is refused (codeNoClass)", !withClass.ok && withClass.error === "codeNoClass");
  const made = await newCodes({ initialCopies: 5 });
  if (!made.ok) throw new Error(`createWorkbook CODE: ${made.error}`);
  const codeId = made.workbookId;
  const firstMoves = await prisma.workbookStockMovement.findMany({ where: { centerId: A, workbookId: codeId } });
  check(
    "AA8 (T28): New code product with \"Quantity received\": one RECEIVED movement of 5 at its price, 5 on hand, its audit row",
    firstMoves.length === 1 && firstMoves[0].kind === "RECEIVED" && firstMoves[0].quantity === 5 && firstMoves[0].unitPrice === 15_000 &&
      (await ledger(codeId)) === 5 &&
      (await prisma.auditLog.count({ where: { centerId: A, action: "workbook.stock.received", entityId: firstMoves[0].id } })) === 1,
  );
  check(
    "The product is CODE, listed by kind, and its creation audit row carries the kind",
    (await prisma.workbook.findUniqueOrThrow({ where: { id: codeId } })).kind === "CODE" &&
      (await scopedWith(prisma, ctxFor(A, "MANAGER")).workbooks.list({ kind: "CODE" })).some((row) => row.id === codeId) &&
      !(await scopedWith(prisma, ctxFor(A, "MANAGER")).workbooks.list({ kind: "WORKBOOK" })).some((row) => row.id === codeId) &&
      JSON.stringify((await prisma.auditLog.findFirstOrThrow({ where: { action: "workbook.create", entityId: codeId } })).after).includes('"kind":"CODE"'),
  );

  // Stock is a quantity (D-AA8-5): received, returned, written off like copies.
  const [received, returned, writtenOff, noReason] = [
    await move(codeId, "RECEIVED", 3),
    await move(codeId, "RETURNED", 1),
    await move(codeId, "ADJUSTMENT", 1, NOTE),
    await move(codeId, "ADJUSTMENT", 1),
  ];
  check(
    "AA8: a codes product's cards are received, returned and written off as a quantity (a reason for a write-off), and no code row is written",
    received.ok && returned.ok && writtenOff.ok && !noReason.ok && noReason.error === "reasonRequired" && (await ledger(codeId)) === 6 &&
      (await prisma.workbookCode.count({ where: { centerId: A } })) === codeRowsBefore,
  );

  // Sales are counts; the money is the workbook's.
  const sale1 = await sellOne(codeId, 2);
  check(
    "AA8: a sale of 2 cards takes 2 off on hand and hands out no code (the result has none)",
    sale1.ok && !("codes" in sale1) && (await ledger(codeId)) === 4 &&
      (await prisma.workbookCode.count({ where: { saleId: sale1.ok ? sale1.sale.id : "" } })) === 0,
  );
  check(
    "The sale's money is the workbook's: EGP 300, branch 60, teacher 240 (frozen, lib/money.ts)",
    sale1.ok && sale1.sale.amount === 30_000 && sale1.sale.centerShareSnapshot === 6_000 && sale1.sale.teacherShareSnapshot === 24_000,
  );

  // Never two sales of the last card: parallel sales under the row lock.
  const race = await newCodes({ initialCopies: 3 });
  if (!race.ok) throw new Error("race product");
  const results = await Promise.all(Array.from({ length: 6 }, () => sellOne(race.workbookId)));
  check(
    "Six parallel one-card sales of 3 cards: exactly 3 succeed, the rest are refused out of stock, and it goes inactive at 0",
    results.filter((r) => r.ok).length === 3 && results.filter((r) => !r.ok && r.error === "notEnoughStock").length === 3 &&
      (await ledger(race.workbookId)) === 0 && (await prisma.workbook.findUniqueOrThrow({ where: { id: race.workbookId } })).active === false,
    JSON.stringify(results.map((r) => (r.ok ? "ok" : r.error))),
  );

  // A void puts the cards back on hand.
  if (!sale1.ok) throw new Error("sale1");
  const voidBack = await tx((t) => voidWorkbookSale(t, { centerId: A, saleId: sale1.sale.id, reason: VOID_REASON, actorUserId: f.desk.id }));
  check("AA8: a void of a card sale puts its cards back on hand", voidBack.ok && (await ledger(codeId)) === 6);

  // An old Z7 sale keeps its code row (DEPRECATED, unread): a void leaves the row as it was.
  const legacy = await newCodes({ initialCopies: 2 });
  if (!legacy.ok) throw new Error("legacy product");
  const legacySale = await sellOne(legacy.workbookId);
  if (!legacySale.ok) throw new Error("legacy sale");
  const legacyMove = await prisma.workbookStockMovement.findFirstOrThrow({ where: { workbookId: legacy.workbookId, kind: "RECEIVED" } });
  const legacyCode = await prisma.workbookCode.create({
    data: {
      centerId: A, workbookId: legacy.workbookId, code: `${CODE_SECRET}-legacy`, addedMovementId: legacyMove.id, batchLine: 1,
      addedBy: f.manager.id, saleId: legacySale.sale.id,
    },
  });
  const legacyVoid = await tx((t) => voidWorkbookSale(t, { centerId: A, saleId: legacySale.sale.id, reason: VOID_REASON, actorUserId: f.desk.id }));
  const legacyAfter = await prisma.workbookCode.findUniqueOrThrow({ where: { id: legacyCode.id } });
  check(
    "AA8: an old sale's code row is never touched (a void returns the card to on hand, the row keeps its sale)",
    legacyVoid.ok && legacyAfter.saleId === legacySale.sale.id && !legacyAfter.voidedBack && legacyAfter.outMovementId === null &&
      (await ledger(legacy.workbookId)) === 2,
  );

  // Not tied to sessions (D-AA8-4): never offered, attached or sold at one.
  const session = await prisma.session.create({
    data: {
      centerId: A, classGroupId: f.ownClass.id, teacherId: f.teacher.id, date: todayInTimezone(DEFAULT_TIMEZONE), startTime: "00:02",
      endTime: "23:59", priceSnapshot: 10_000, timezone: DEFAULT_TIMEZONE,
    },
  });
  const attach = await tx((t) => attachSessionWorkbook(t, { centerId: A, sessionId: session.id, workbookId: codeId, actorUserId: f.manager.id }));
  // A link written around the writer (an old Z6/Z7 row) is never read either.
  await prisma.sessionWorkbook.create({ data: { centerId: A, sessionId: session.id, workbookId: codeId, createdBy: f.manager.id } });
  const offered = await offeredWorkbooks(prisma, A, { id: session.id, classGroupId: f.ownClass.id });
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
  ).then(() => null, (error: unknown) => (error instanceof SessionWorkbookRefusal ? error.error : "threw"));
  check(
    "AA8: a codes product is never attached to a session (codesNotAtSessions), offered there (even with an old link) or sold there (notOffered)",
    !attach.ok && attach.error === "codesNotAtSessions" && !offered.some((row) => row.id === codeId) && atSession === "notOffered",
  );

  // The database's own rules (the triggers stay; nothing writes a code any more).
  const trigger = async (fn: () => Promise<unknown>) => {
    try {
      await fn();
      return false;
    } catch {
      return true;
    }
  };
  const plainBook = await tx((t) =>
    createWorkbook(t, { centerId: A, teacherId: f.teacher.id, classGroupId: null, title: TITLE, price: 5_000, centerShareType: "PERCENTAGE", centerShareValue: 10, initialCopies: 2, actorUserId: f.manager.id }),
  );
  if (!plainBook.ok) throw new Error("plain workbook");
  const plainMove = await prisma.workbookStockMovement.findFirstOrThrow({ where: { workbookId: plainBook.workbookId, kind: "RECEIVED" } });
  check(
    "The guard trigger still refuses a code on a workbook (not a codes product)",
    await trigger(() =>
      prisma.workbookCode.create({
        data: { centerId: A, workbookId: plainBook.workbookId, code: "NOPE-1", addedMovementId: plainMove.id, batchLine: 1, addedBy: f.manager.id },
      }),
    ),
  );
  check(
    "A product's kind never changes (trigger Workbook_kind_fixed)",
    await trigger(() => prisma.workbook.updateMany({ where: { id: codeId }, data: { kind: "WORKBOOK" } })),
  );
  check(
    "Tenant isolation: another branch's scoped read never finds the product",
    (await scopedWith(prisma, ctxFor(f.centerB.id, "MANAGER")).workbooks.findById(codeId)) === null,
  );

  // A code never goes into an audit row, and AA8's writes count nothing of codes.
  const audits = await prisma.auditLog.findMany({ where: { centerId: A } });
  const auditText = JSON.stringify(audits.map((row) => [row.before, row.after]));
  check(
    "No audit row carries a code, and no AA8 write records a code count",
    !auditText.includes(CODE_SECRET) && !/"codeCount"|"codesReturned"|"codesWrittenOff"/.test(auditText),
  );

  // Analytics: each kind's line, adding up to the block.
  const block = await workbookSalesTotals(prisma, A, { from: null, to: null }, DEFAULT_TIMEZONE);
  check(
    "Analytics: the block's totals are the WORKBOOK line + the CODE line",
    block.total === block.byKind.WORKBOOK.total + block.byKind.CODE.total &&
      block.copies === block.byKind.WORKBOOK.copies + block.byKind.CODE.copies &&
      // Live card sales: the race's 3 (the other two were voided).
      block.byKind.CODE.copies === 3 && block.byKind.CODE.total === 45_000,
    JSON.stringify(block.byKind),
  );
  const line = await teacherWorkbookLine(prisma, A, f.teacher.id, { from: null, to: null }, DEFAULT_TIMEZONE);
  check("The teacher's line counts card sales apart (codes ≤ copies)", line.codes === 3 && line.copies >= line.codes, JSON.stringify(line));

  // Settle and delete, like a workbook.
  const raceFigures = await workbookFiguresFor(prisma, A, race.workbookId);
  if (raceFigures.position > 0) {
    await tx((t) => payWorkbookTeacher(t, { centerId: A, workbookId: race.workbookId, kind: "PAYOUT", amount: raceFigures.position, note: null, actorUserId: f.manager.id }));
  }
  const deleted = await tx((t) => deleteWorkbook(t, { centerId: A, workbookId: race.workbookId, actorUserId: f.manager.id }));
  check("A sold-out, settled codes product is deleted like a workbook (soft)", deleted.ok);

  // The code-text UI is gone (static).
  const read = (...parts: string[]) => readFileSync(join(ROOT, ...parts), "utf8");
  const view = read("app", "[locale]", "(center)", "workbooks", "workbook-detail-view.tsx");
  const receipt = read("app", "[locale]", "(print)", "workbooks", "[id]", "sales", "[saleId]", "receipt", "page.tsx");
  const wsReceipt = read("app", "[locale]", "(print)", "teacher", "workspaces", "[id]", "workbooks", "[bookId]", "sales", "[saleId]", "receipt", "page.tsx");
  const dialogs = read("components", "workbooks", "workbook-dialogs.tsx");
  const teacherView = read("app", "[locale]", "(teacher)", "teacher", "workbooks", "teacher-products-view.tsx");
  const writer = read("lib", "db", "workbooks.ts");
  check(
    "AA8: no screen adds, lists, masks or reveals a code — the product page, both receipts and the dialogs read no WorkbookCode (static)",
    ![view, receipt, wsReceipt, dialogs].some((source) => /AddCodes|CodesInStock|SoldCodesList|saleCodes|codesInStock|maskCode|parseCodeBatch/.test(source)) &&
      !/workbookCode\.(create|update|upsert|delete)/.test(writer),
  );
  check(
    "The teacher's portal never reads a code, and the writer never logs one (static)",
    !/workbookCode|WorkbookCode|saleCodes|codesInStock/.test(teacherView) && !/console\.(log|info|warn|error)/.test(writer),
  );
  const z7 = read("prisma", "migrations", "20261209180000_z7_access_codes", "migration.sql")
    .split("\n")
    .filter((sqlLine) => !sqlLine.trimStart().startsWith("--"))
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
      !/addWorkbookCodesAction|removeWorkbookCodesAction/.test(read("app", "[locale]", "(center)", "workbooks", "actions.ts")),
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

// ── 14. AA8 (T48) — the teacher's Workbooks, everywhere ───────────────────────

async function teacherViewSection(f: { centerA: Row; manager: Row; desk: Row; teacher: Row; ownClass: Row; methodA: Row; buyer: Row }) {
  console.log("\n14. AA8 — the teacher's global Workbooks: every branch and workspace, the period, the sales and who is named");
  const A = f.centerA.id;
  const tx = <T,>(fn: (t: Parameters<Parameters<typeof prisma.$transaction>[0]>[0]) => Promise<T>) => prisma.$transaction(fn);
  const now = new Date();
  const choice30 = { period: "30d", invalid: false } as const;
  // The teacher owns a premium workspace too.
  await prisma.user.update({ where: { id: f.teacher.id }, data: { premiumUntil: new Date(Date.now() + 30 * 86_400_000) } });
  const ws = await createWorkspace(prisma, f.teacher.id, { name: "WBC teacher workspace" });
  if (!ws.ok) {
    check("Setup: the teacher's own workspace", false, JSON.stringify(ws));
    return;
  }
  const W = ws.workspaceId;
  const branchPlace = { kind: "BRANCH" as const, centerId: A, name: "Branch A", timeZone: DEFAULT_TIMEZONE, floor: null, withSettlements: false };
  const wsPlace = { kind: "WORKSPACE" as const, centerId: W, name: "WBC teacher workspace", timeZone: DEFAULT_TIMEZONE, floor: null, withSettlements: false };

  // At the branch: a workbook with sales to a walk-in (a typed name), a stranger, the teacher's student, and one 60 days back.
  const own = await student(A, "WBC-AA8-T");
  const notOwn = await student(A, "WBC-AA8-N");
  await prisma.enrollment.create({ data: scopedData(A, { classGroupId: f.ownClass.id, studentProfileId: own.id }) });
  const book = await tx((t) =>
    createWorkbook(t, {
      centerId: A, teacherId: f.teacher.id, classGroupId: null, title: `${TITLE} aa8 global`, price: 5_000,
      centerShareType: "PERCENTAGE", centerShareValue: 20, initialCopies: 10, actorUserId: f.manager.id,
    }),
  );
  if (!book.ok) throw new Error(`aa8 global: ${book.error}`);
  const sellAt = (buyer: Parameters<typeof sellWorkbook>[1]["buyer"], at?: Date) =>
    tx((t) =>
      sellWorkbook(t, {
        centerId: A, workbookId: book.workbookId, quantity: 1, paymentMethodId: f.methodA.id, buyer, actorUserId: f.desk.id,
        ...(at ? { now: at } : {}),
      }),
    );
  const walkIn = await sellAt({ kind: "walkIn", name: WALK_IN });
  const stranger = await sellAt({ kind: "student", studentProfileId: notOwn.id });
  const mine = await sellAt({ kind: "student", studentProfileId: own.id });
  const old = await sellAt({ kind: "walkIn", name: null }, new Date(now.getTime() - 60 * 86_400_000));
  // In the workspace: a product at the forced 0 cut and a sale to a typed walk-in.
  const wsBook = await tx((t) =>
    createWorkbook(t, {
      centerId: W, teacherId: f.teacher.id, actorUserId: f.teacher.id, title: "WBC teacher own notes", price: 4_000,
      centerShareType: "PERCENTAGE", centerShareValue: 0, classGroupId: null, initialCopies: 4,
    }),
  );
  if (!wsBook.ok) throw new Error(`aa8 workspace book: ${wsBook.error}`);
  const [cash] = await prisma.centerPaymentMethod.findMany({ where: { centerId: W } });
  const wsSale = await tx((t) =>
    sellWorkbook(t, { centerId: W, workbookId: wsBook.workbookId, quantity: 2, paymentMethodId: cash.id, buyer: { kind: "walkIn", name: "WBC ws buyer" }, actorUserId: f.teacher.id }),
  );
  check("Setup: the branch and workspace sales", walkIn.ok && stranger.ok && mine.ok && old.ok && wsBook.ok && wsSale.ok);

  const [atBranch, atWorkspace] = [
    await teacherProductsAt(prisma, branchPlace, f.teacher.id, choice30, {}, now),
    await teacherProductsAt(prisma, wsPlace, f.teacher.id, choice30, {}, now),
  ];
  const branchLine = atBranch.products.find((row) => row.id === book.workbookId);
  const wsLine = atWorkspace.products.find((row) => row.id === wsBook.workbookId);
  check(
    "AA8 (T48): the branch line — on hand now, and in the last 30 days 3 sold, EGP 150 revenue, the teacher's EGP 120; the sale 60 days back is outside the period",
    branchLine !== undefined && branchLine.onHand === 6 && branchLine.sold === 3 && branchLine.revenue === 15_000 && branchLine.share === 12_000 &&
      branchLine.position === (await workbookFiguresFor(prisma, A, book.workbookId)).position && branchLine.position > 0,
    JSON.stringify(branchLine),
  );
  check(
    "AA8 (T48): a workspace product is listed with its sales, the teacher keeps 100% (cut 0), and it is always settled (position 0)",
    wsLine !== undefined && wsLine.sold === 2 && wsLine.revenue === 8_000 && wsLine.share === 8_000 && wsLine.position === 0 &&
      atWorkspace.totals.owed === 0 && atWorkspace.totals.paidAhead === 0,
    JSON.stringify(wsLine),
  );
  check(
    "AA8 (T48): each place reads only its own products — the branch never lists the workspace's, nor the workspace the branch's",
    !atBranch.products.some((row) => row.id === wsBook.workbookId) && !atWorkspace.products.some((row) => row.id === book.workbookId),
  );
  const total = sumPlaces([atBranch, atWorkspace]);
  check(
    "AA8 (T48): the overall totals are the places' sums",
    total.revenue === atBranch.totals.revenue + atWorkspace.totals.revenue && total.share === atBranch.totals.share + atWorkspace.totals.share &&
      total.owed === atBranch.totals.owed,
  );
  const custom = await teacherProductsAt(
    prisma, branchPlace, f.teacher.id,
    { period: "custom", from: dateKey(addDays(todayInTimezone(DEFAULT_TIMEZONE), -70)), to: dateKey(todayInTimezone(DEFAULT_TIMEZONE)), invalid: false },
    {}, now,
  );
  check(
    "AA8 (T48): a custom range of 70 days counts the old sale too",
    custom.products.find((row) => row.id === book.workbookId)?.sold === 4,
  );
  const sales = mergeTeacherSales([
    await teacherSalesAt(prisma, branchPlace, f.teacher.id, choice30, {}, now),
    await teacherSalesAt(prisma, wsPlace, f.teacher.id, choice30, {}, now),
  ]);
  const saleOf = (id: string | undefined) => sales.rows.find((row) => row.id === id);
  check(
    "AA8 (T48, D-AA8-9): branch buyers — the teacher's student named, any other student \"a student\", a walk-in never by its typed name; in the workspace the typed name shows",
    saleOf(mine.ok ? mine.sale.id : undefined)?.buyer.kind === "student" &&
      saleOf(stranger.ok ? stranger.sale.id : undefined)?.buyer.kind === "otherStudent" &&
      JSON.stringify(saleOf(walkIn.ok ? walkIn.sale.id : undefined)?.buyer) === JSON.stringify({ kind: "walkIn", name: null }) &&
      JSON.stringify(saleOf(wsSale.ok ? wsSale.sale.id : undefined)?.buyer) === JSON.stringify({ kind: "walkIn", name: "WBC ws buyer" }) &&
      !saleOf(old.ok ? old.sale.id : undefined),
  );
  check(
    "AA8 (T48): the sales of both places merge newest first, with their own share (the workspace sale's share is its amount)",
    sales.rows.every((row, index) => index === 0 || sales.rows[index - 1].soldAt.getTime() >= row.soldAt.getTime()) &&
      saleOf(wsSale.ok ? wsSale.sale.id : undefined)?.share === 8_000,
  );
  const reader = readFileSync(join(ROOT, "lib", "db", "teacher-workbooks.ts"), "utf8").replace(/\/\*\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
  check(
    "AA8 (T48): the teacher's reader pins every query to the place's centerId and teacherId = me, reads no settlement and no contact (static)",
    (reader.match(/centerId: place\.centerId,\s*\n\s*teacherId,/g) ?? []).length === 2 && /s\."centerId" = \$\{centerId\} AND s\."teacherId" = \$\{teacherId\}/.test(reader) &&
      !/settlement|phone|email/i.test(reader),
  );
  check(
    "AA8 (rule 15): the workspace sale reaches no settlement — no claim, and a 0 centre share",
    wsSale.ok && wsSale.sale.centerShareSnapshot === 0 && (await prisma.settlementClaim.count({ where: { centerId: W } })) === 0,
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
      console.error(`\n${failures} check(s) failed.`);
      process.exit(1);
    }
    console.log("\nAll workbook checks passed.");
  });
