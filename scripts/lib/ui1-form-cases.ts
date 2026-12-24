import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import type { PrismaClient } from "@prisma/client";

import { recordExpense } from "../../lib/db/expenses.ts";
import { payWorkbookTeacher, recordStockMovement, workbookFiguresFor } from "../../lib/db/workbooks.ts";
import { workspaceRecordStock } from "../../lib/db/workspace-workbooks.ts";

/**
 * UI1 (docs/05 entry 82, D-UI1-6) — **one form, one record** on the three other
 * forms that record cash or stock: Pay teacher on a workbook, a workbook's
 * stock (received, returned, lost), and Add expense. `check:workbooks` runs the
 * first two, `check:analytics` the third. The same form sent again, and several
 * times at the same moment, is one record and one audit row, and every answer
 * is that record; a newly opened form is a new record; the same number with
 * other content, or at another branch, is `formAlreadyUsed`; a refusal leaves
 * the number free.
 */

type Check = (name: string, passed: boolean, detail?: string) => void;
type Row = { id: string };
type Outcome = { ok: boolean; error?: string };

const ROOT = join(import.meta.dirname, "..", "..");
const read = (path: string) => readFileSync(join(ROOT, path), "utf8").replace(/\r\n?/g, "\n");

const ALREADY_USED = JSON.stringify({ ok: false, error: "formAlreadyUsed" });
const allRefused = (results: Outcome[]) => results.every((result) => JSON.stringify(result) === ALREADY_USED);
/** The one record every answer names, or the answers that broke the rule. */
const answersOf = (results: Outcome[], idOf: (result: never) => string) =>
  new Set(results.map((result) => (result.ok ? idOf(result as never) : `refused: ${result.error}`)));

/** Pay teacher and stock, at a branch: `check:workbooks` section 16. */
export async function workbookFormCases(
  prisma: PrismaClient,
  check: Check,
  f: { centerId: string; otherCenterId: string; manager: Row; makeBook: (title: string, price: number, copies: number) => Promise<string>; sell: (workbookId: string, quantity: number) => Promise<unknown> },
) {
  const { centerId, otherCenterId, manager } = f;

  // ── Pay teacher ──
  const paidBook = await f.makeBook("pay form", 10_000, 20);
  await f.sell(paidBook, 5);
  const owed = (await workbookFiguresFor(prisma, centerId, paidBook)).position;
  type Pay = Partial<Parameters<typeof payWorkbookTeacher>[1]>;
  const pay = (mutationId: string, more: Pay = {}) =>
    prisma.$transaction((tx) =>
      payWorkbookTeacher(tx, { centerId, workbookId: paidBook, kind: "PAYOUT", amount: 1_000, note: "first part", actorUserId: manager.id, mutationId, ...more }),
    );
  const payments = () => prisma.workbookTeacherPayment.findMany({ where: { centerId, workbookId: paidBook } });
  const payAudits = async () =>
    prisma.auditLog.count({ where: { centerId, action: "workbook.teacher.pay", entityId: { in: (await payments()).map((row) => row.id) } } });
  const paymentIds = (results: Outcome[]) => answersOf(results, (result: { paymentId: string }) => result.paymentId);

  const payout = randomUUID();
  const inTurn = [await pay(payout), await pay(payout)];
  check(
    "Pay teacher sent again (the first answer was lost): ONE payment, one audit row, and the earlier payment is the answer",
    paymentIds(inTurn).size === 1 && inTurn.every((result) => result.ok) && (await payments()).length === 1 && (await payAudits()) === 1,
    `${(await payments()).length} payment(s)`,
  );
  const before = (await payments()).length;
  const advance = randomUUID();
  const together = await Promise.all(Array.from({ length: 5 }, () => pay(advance, { kind: "ADVANCE", amount: 500 })));
  check(
    "Pay teacher sent five times at the same moment: ONE payment, and every answer is that payment",
    paymentIds(together).size === 1 && together.every((result) => result.ok) && (await payments()).length === before + 1,
    `${(await payments()).length - before} payment(s)`,
  );
  const opened = await pay(randomUUID());
  check("Pay teacher opened again is a real second payment", opened.ok && !paymentIds(inTurn).has(opened.paymentId) && (await payments()).length === before + 2);
  const otherContent = [
    await pay(payout, { amount: 1_001 }),
    await pay(payout, { kind: "ADVANCE" }),
    await pay(payout, { note: "something else" }),
    await pay(payout, { centerId: otherCenterId }),
  ];
  check(
    "Pay teacher's number with another amount, kind or note, or at another branch, is formAlreadyUsed with no detail, and nothing is written",
    allRefused(otherContent) && (await payments()).length === before + 2,
    JSON.stringify(otherContent),
  );
  const tooMuch = randomUUID();
  const refused = await pay(tooMuch, { amount: owed + 1 });
  const storedRefusal = await prisma.offlineMutation.count({ where: { id: tooMuch } });
  const corrected = await pay(tooMuch, { amount: 700 });
  check(
    "A refused Pay teacher stores no number: corrected and sent again, it is recorded once",
    !refused.ok && refused.error === "payoutExceedsOwed" && storedRefusal === 0 && corrected.ok && (await payments()).length === before + 3,
  );
  // The rest is paid, so nothing is owed: the first form's Retry is still its payment.
  const left = (await workbookFiguresFor(prisma, centerId, paidBook)).position;
  await pay(randomUUID(), { amount: left });
  const late = await pay(payout);
  check("Pay teacher's Retry after everything was paid is that payment, not \"nothing is owed\"", late.ok && paymentIds(inTurn).has(late.paymentId), JSON.stringify(late));

  // ── Stock ──
  const stockBook = await f.makeBook("stock form", 4_000, 10);
  type Stock = Partial<Parameters<typeof recordStockMovement>[1]>;
  const stock = (mutationId: string, kind: "RECEIVED" | "RETURNED" | "ADJUSTMENT", quantity: number, more: Stock = {}) =>
    prisma.$transaction((tx) =>
      recordStockMovement(tx, { centerId, workbookId: stockBook, kind, quantity, note: kind === "ADJUSTMENT" ? "lost" : null, actorUserId: manager.id, mutationId, ...more }),
    );
  const onHand = async () => (await workbookFiguresFor(prisma, centerId, stockBook)).onHand;
  const movements = () => prisma.workbookStockMovement.count({ where: { centerId, workbookId: stockBook } });
  const movementIds = (results: Outcome[]) => answersOf(results, (result: { movementId: string }) => result.movementId);

  for (const [kind, quantity, expected] of [["RECEIVED", 5, 15], ["RETURNED", 2, 13], ["ADJUSTMENT", 1, 12]] as const) {
    const form = randomUUID();
    const rows = await movements();
    const answers = [await stock(form, kind, quantity), await stock(form, kind, quantity), ...(await Promise.all([1, 2, 3].map(() => stock(form, kind, quantity))))];
    check(
      `Stock ${kind} sent again, and three times at the same moment: ONE movement, and every answer is that movement`,
      movementIds(answers).size === 1 && answers.every((result) => result.ok) && (await movements()) === rows + 1 && (await onHand()) === expected,
      `${(await movements()) - rows} movement(s), on hand ${await onHand()}`,
    );
  }
  const all = randomUUID();
  const emptied = [await stock(all, "RETURNED", 12), await stock(all, "RETURNED", 12)];
  check(
    "Returning the last copies, sent again, is that return, not \"only 0 on hand\"",
    movementIds(emptied).size === 1 && emptied.every((result) => result.ok) && (await onHand()) === 0,
    JSON.stringify(emptied),
  );
  const restock = { price: 4_500, centerShareType: "PERCENTAGE" as const, centerShareValue: 20 };
  const priced = randomUUID();
  const pricedTwice = [await stock(priced, "RECEIVED", 3, { restock }), await stock(priced, "RECEIVED", 3, { restock })];
  const rowsNow = await movements();
  const otherStock = [
    await stock(priced, "RECEIVED", 4, { restock }),
    await stock(priced, "RECEIVED", 3, { restock: { ...restock, price: 4_600 } }),
    await stock(priced, "RETURNED", 3),
    await stock(priced, "RECEIVED", 3, { restock, centerId: otherCenterId }),
  ];
  const openedStock = await stock(randomUUID(), "RECEIVED", 3);
  check(
    "Received at a new price, sent again: one movement and one price change; another quantity, price, kind or branch is formAlreadyUsed; a new form is a new movement",
    movementIds(pricedTwice).size === 1 && allRefused(otherStock) && openedStock.ok && (await movements()) === rowsNow + 1 && (await onHand()) === 6 &&
      (await prisma.auditLog.count({ where: { centerId, action: "workbook.update", entityId: stockBook } })) === 1,
    JSON.stringify([...pricedTwice, ...otherStock]),
  );
  const over = randomUUID();
  const refusedStock = await stock(over, "RETURNED", 100);
  const correctedStock = await stock(over, "RETURNED", 1);
  check("A refused stock form stores no number: corrected and sent again, it is recorded once", !refusedStock.ok && refusedStock.error === "notEnoughStock" && correctedStock.ok && (await onHand()) === 5);

  // ── What is kept, and the forms ──
  const kept = await prisma.offlineMutation.findMany({ where: { id: { in: [payout, priced] } }, select: { kind: true, result: true } });
  check(
    "The number's row holds ids and counts only: no amount, price, cut or note",
    kept.length === 2 && !/first part|1000|4500|amount|price|share|note/i.test(JSON.stringify(kept)),
    JSON.stringify(kept),
  );
  const dialogs = read("components/workbooks/workbook-dialogs.tsx");
  const part = (name: string) => dialogs.slice(dialogs.indexOf(`function ${name}(`), dialogs.indexOf("\n}\n", dialogs.indexOf(`function ${name}(`)));
  const actions = read("app/[locale]/(center)/workbooks/actions.ts");
  const workspaceActions = read("app/[locale]/(teacher)/teacher/workspaces/workbook-actions.ts");
  const action = (source: string, name: string) => source.slice(source.indexOf(`export async function ${name}(`), source.indexOf("\n}\n", source.indexOf(`export async function ${name}(`)));
  const needsNumber = (body: string) => /if \(!(?:input\.)?mutationId\) return \{ error: "formOutdated" \};/.test(body);
  check(
    "The Pay teacher and stock dialogs carry a number, and their actions refuse a form without one (static)",
    /<MutationIdField \/>/.test(part("PayTeacherDialog")) && /<MutationIdField \/>/.test(part("StockDialog")) &&
      needsNumber(action(actions, "payWorkbookTeacherAction")) && needsNumber(action(actions, "recordWorkbookStockAction")) &&
      needsNumber(action(workspaceActions, "workspaceRecordStockAction")),
  );
}

/** The same rule for stock in a PERSONAL workspace. */
export async function workspaceStockFormCase(
  prisma: PrismaClient,
  check: Check,
  f: { workspaceId: string; actor: { actorUserId: string; teacherUserId: string }; workbookId: string },
) {
  const form = randomUUID();
  const receive = (mutationId: string, quantity = 4) =>
    workspaceRecordStock(prisma, f.actor, f.workspaceId, { workbookId: f.workbookId, kind: "RECEIVED", quantity, note: null, restock: null, mutationId });
  const before = await prisma.workbookStockMovement.count({ where: { centerId: f.workspaceId, workbookId: f.workbookId } });
  const answers = [await receive(form), await receive(form), ...(await Promise.all([receive(form), receive(form)]))];
  const other = await receive(form, 5);
  check(
    "A workspace's Receive copies sent again is ONE movement; with another quantity it is formAlreadyUsed",
    answersOf(answers, (result: { movementId: string }) => result.movementId).size === 1 && answers.every((result) => result.ok) && allRefused([other]) &&
      (await prisma.workbookStockMovement.count({ where: { centerId: f.workspaceId, workbookId: f.workbookId } })) === before + 1,
    JSON.stringify([...answers, other]),
  );
}

/** Add expense: `check:analytics`. Voids what it records, so no later total moves. */
export async function expenseFormCases(
  prisma: PrismaClient,
  check: Check,
  f: { centerId: string; otherCenterId: string; categoryId: string; actorUserId: string; date: Date },
) {
  const NOTE = "Analytics-Check form case";
  type Input = Partial<Parameters<typeof recordExpense>[1]>;
  const add = (mutationId: string, more: Input = {}) =>
    prisma.$transaction((tx) =>
      recordExpense(tx, { centerId: f.centerId, categoryId: f.categoryId, amount: 12_300, date: f.date, note: NOTE, actorUserId: f.actorUserId, mutationId, ...more }),
    );
  const rows = () => prisma.expense.findMany({ where: { centerId: f.centerId, note: { startsWith: NOTE } } });
  const ids = (results: Outcome[]) => answersOf(results, (result: { expenseId: string }) => result.expenseId);
  const audits = async () => prisma.auditLog.count({ where: { centerId: f.centerId, action: "expense.create", entityId: { in: (await rows()).map((row) => row.id) } } });

  const form = randomUUID();
  const inTurn = [await add(form), await add(form)];
  check(
    "Add expense sent again (the first answer was lost): ONE expense, one audit row, and the earlier expense is the answer",
    ids(inTurn).size === 1 && inTurn.every((result) => result.ok) && (await rows()).length === 1 && (await audits()) === 1,
    `${(await rows()).length} expense(s)`,
  );
  const before = (await rows()).length;
  const form2 = randomUUID();
  const together = await Promise.all(Array.from({ length: 5 }, () => add(form2, { amount: 400 })));
  check(
    "Add expense sent five times at the same moment: ONE expense, and every answer is that expense",
    ids(together).size === 1 && together.every((result) => result.ok) && (await rows()).length === before + 1,
    `${(await rows()).length - before} expense(s)`,
  );
  const second = await add(randomUUID());
  check("A newly opened Add expense with the same content is a real second expense", second.ok && !ids(inTurn).has(second.expenseId) && (await rows()).length === before + 2);
  const other = [
    await add(form, { amount: 12_301 }),
    await add(form, { categoryId: null }),
    await add(form, { note: `${NOTE} two` }),
    await add(form, { date: new Date(f.date.getTime() - 86_400_000) }),
    await add(form, { centerId: f.otherCenterId, categoryId: null }),
  ];
  check(
    "Add expense's number with another amount, category, note, date or branch is formAlreadyUsed with no detail, and nothing is written",
    allRefused(other) && (await rows()).length === before + 2,
    JSON.stringify(other),
  );
  const form3 = randomUUID();
  const refused = await add(form3, { categoryId: "no-such-category" });
  const stored = await prisma.offlineMutation.count({ where: { id: form3 } });
  const corrected = await add(form3);
  check("A refused Add expense stores no number: corrected and sent again, it is recorded once", !refused.ok && refused.error === "notFound" && stored === 0 && corrected.ok && (await rows()).length === before + 3);
  const kept = await prisma.offlineMutation.findMany({ where: { id: form }, select: { kind: true, result: true } });
  check("An expense's number holds its id only: no amount and no note", kept.length === 1 && !/12300|amount|note|Analytics/i.test(JSON.stringify(kept)), JSON.stringify(kept));

  const action = read("app/[locale]/(center)/expenses/actions.ts");
  const body = action.slice(action.indexOf("export async function createExpenseAction("), action.indexOf("\n}\n", action.indexOf("export async function createExpenseAction(")));
  const page = read("app/[locale]/(center)/expenses/expense-form.tsx");
  const looked = body.indexOf("await earlierExpense(");
  check(
    "Add expense carries a number, a saved form gets a new one, and the action looks it up before it checks the date (static)",
    /<MutationIdField \/>/.test(page) && /key=\{`expense-\$\{rowCount\}-\$\{saved\}`\}/.test(page) &&
      /if \(!mutationId\) return \{ error: "formOutdated" \};/.test(body) && looked > 0 && looked < body.indexOf("expenseDateError("),
  );
  await prisma.expense.updateMany({
    where: { centerId: f.centerId, note: { startsWith: NOTE } },
    data: { voided: true, voidedAt: new Date(), voidedBy: f.actorUserId, voidReason: "gate case" },
  });
}
