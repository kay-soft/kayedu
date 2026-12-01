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
 * Needs a reachable (staging or local) database; cleans up after itself.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { gatePrisma } from "./lib/gate-db.ts";
import { DEFAULT_ROLE_GRANTS, PERMISSIONS, can, editableActionsFor } from "../lib/auth/permissions.ts";
import { workbookSalesTotals } from "../lib/db/analytics.ts";
import { forbiddenAuditKey } from "../lib/db/audit-row.ts";
import { provisionCenterBaseline } from "../lib/db/provision.ts";
import { scopedWith } from "../lib/db/scoped.ts";
import { scopedData } from "../lib/db/tenant-scope.ts";
import {
  createWorkbook,
  payWorkbookTeacher,
  recordStockMovement,
  sellWorkbook,
  updateWorkbook,
  voidWorkbookSale,
  workbookFiguresFor,
} from "../lib/db/workbooks.ts";
import { workbookSaleSplit } from "../lib/money.ts";
import { DEFAULT_TIMEZONE } from "../lib/scheduling.ts";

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
