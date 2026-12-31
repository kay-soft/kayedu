import { randomUUID } from "node:crypto";

import { Prisma, type PrismaClient } from "@prisma/client";

import { groupPurchases } from "../../lib/session-receipt.ts";
import { MethodMoneyBook, type MethodMoney } from "../../lib/method-money.ts";
import { MAX_PAID_WITH_PARTS, paidWithParts, shareOutParts, type PaidWithInput } from "../../lib/money.ts";
import { dayMarker } from "../../lib/scheduling.ts";
import { expenseTotals, moneyByMethod, refundTotals, revenueTotals, workbookSalesTotals, type DateRange } from "../../lib/db/analytics.ts";
import { createAttendance } from "../../lib/db/attendance.ts";
import { recordExpense } from "../../lib/db/expenses.ts";
import { expenseTotalsRollup, moneyByMethodRollup, revenueTotalsRollup } from "../../lib/db/organizations.ts";
import { deletePaymentMethod, listActivePaymentMethods, renamePaymentMethod, setPaymentMethodActive } from "../../lib/db/payment-methods.ts";
import { recordPayment, sessionReceiptStudents, voidPayment } from "../../lib/db/payments.ts";
import { refundPayment } from "../../lib/db/refunds.ts";
import { boardSessionSelect, settlementBoardRows, settlementSlip } from "../../lib/db/settlement-board.ts";
import { approveSettlement, createSessionSettlement, paySettlement, payTeacherForSession, payTeacherForSessions } from "../../lib/db/settlements.ts";
import { scopedData } from "../../lib/db/tenant-scope.ts";
import { createWorkbook, payWorkbookTeacher, recordStockMovement, sellWorkbook, voidWorkbookSale } from "../../lib/db/workbooks.ts";
import { expenseCreateSchema } from "../../lib/validation/analytics.ts";
import { defaultPayoutMethodId, paidWithField, paidWithValue } from "../../lib/validation/paid-with.ts";
import { refundPaymentSchema } from "../../lib/validation/sessions.ts";
import { createSessionSettlementSchema, payAllForTeacherSchema, payoutFormError, paySettlementSchema } from "../../lib/validation/settlements.ts";
import { workbookTeacherPaySchema } from "../../lib/validation/workbooks.ts";
import { casesAt, makeWorld, withCleanup } from "./aa7-cases.ts";
import { readSource } from "./source.ts";

/**
 * **BUG1 — where the money is, by payment method.** Every case runs the
 * production writers and readers. `check:settlements` runs the payouts,
 * `check:payment-methods` the other money that goes out, `check:analytics` the
 * table by method, `check:export` the same table in the owner's file,
 * `check:payments` the receipt's lines.
 */

type Check = (name: string, passed: boolean, detail?: string) => void;
type World = Awaited<ReturnType<typeof makeWorld>>;
/** BUG1B's cases use this branch, its days and its clock. */
export type MoneyWorld = Awaited<ReturnType<typeof moneyWorld>>;

const TZ = "Africa/Cairo";
/** The world's class meets on Wednesdays, 11:00 to 13:00. */
export const DAYS = ["2027-03-10", "2027-03-17", "2027-03-24", "2027-03-31"] as const;
export const LATER = casesAt("2027-04-02", 12);
const json = (value: unknown) => JSON.stringify(value);

/** The world, with students who pay by any method on any of its days. */
export async function moneyWorld(prisma: PrismaClient, tag: string) {
  const world = await makeWorld(prisma, tag);
  const { centerId, desk } = world;
  const [cash, instapay, vodafone] = await listActivePaymentMethods(prisma, centerId);
  const sessions = await prisma.session.findMany({ where: { centerId, date: { in: DAYS.map(dayMarker) } }, orderBy: { date: "asc" } });
  let made = 0;
  const paysOn = async (day: number, methodId: string) => {
    made += 1;
    const now = casesAt(DAYS[day], 12);
    const user = await prisma.user.create({ data: { firstName: "U", lastName: `${tag}${made}`, email: `aa7-cases-${tag}-${made}@kayedu.test`, locale: "en" } });
    const profile = await prisma.studentProfile.create({ data: scopedData(centerId, { userId: user.id, studentCode: `B1-${made}`, firstName: "S", lastName: `${made}` }) });
    const attendee = await createAttendance(
      prisma,
      { centerId, sessionId: sessions[day].id, studentProfileId: profile.id, enrollmentId: null, isDropIn: true, recordedBy: desk.user.id },
      { now },
    );
    const paid = await prisma.$transaction((tx) => recordPayment(tx, centerId, attendee.id, methodId, desk.user.id, { now }));
    if (!paid.ok) throw new Error(paid.error);
    return { ...paid.payment, now };
  };
  return { ...world, cash, instapay, vodafone, sessions, paysOn, actorId: desk.user.id };
}

const rollback = <T extends { ok: boolean; error?: string }>(prisma: PrismaClient, run: (tx: Prisma.TransactionClient) => Promise<T>) =>
  prisma
    .$transaction(
      async (tx) => {
        const result = await run(tx);
        if (!result.ok) throw new Error(`refused:${result.error}`);
        return result;
      },
      { maxWait: 10_000, timeout: 60_000 },
    )
    .catch((error: Error) => ({ ok: false as const, error: error.message }));

// ── check:settlements ───────────────────────────────────────────────────────

/** The two rules of a split, and the form's shape. No database. */
export function paidWithPureCases(check: Check): void {
  console.log("\nBUG1 — how a payout was paid (no database)");
  const part = (paymentMethodId: string, amount: number | null): PaidWithInput => ({ paymentMethodId, amount });
  const answer = (input: PaidWithInput[], total: number) => {
    const result = paidWithParts(input, total);
    return result.ok ? result.parts.map((row) => `${row.paymentMethodId}${row.amount}`).join("+") : result.error;
  };
  check("One method and no amount pays all of it", answer([part("a", null)], 3_000_000) === "a3000000");
  check("A split that makes the exact amount is taken as typed", answer([part("a", 1_000_000), part("b", 2_000_000)], 3_000_000) === "a1000000+b2000000");
  check(
    "Parts one piastre short or one piastre over are refused, never adjusted",
    answer([part("a", 1_000_000), part("b", 1_999_999)], 3_000_000) === "partsMismatch" &&
      answer([part("a", 1_000_000), part("b", 2_000_001)], 3_000_000) === "partsMismatch" &&
      answer([part("a", 2_999_999)], 3_000_000) === "partsMismatch",
  );
  const bad: [string, PaidWithInput[], number][] = [
    ["no method at all", [], 100],
    ["the same method twice", [part("a", 50), part("a", 50)], 100],
    ["a part of 0", [part("a", 100), part("b", 0)], 100],
    ["a part below 0", [part("a", 150), part("b", -50)], 100],
    ["half a piastre", [part("a", 50.5), part("b", 49.5)], 100],
    ["\"all of it\" beside another part", [part("a", null), part("b", 50)], 100],
    ["more than ten methods", Array.from({ length: MAX_PAID_WITH_PARTS + 1 }, (_, i) => part(`m${i}`, 10)), 110],
    ["a payout of nothing", [part("a", null)], 0],
  ];
  const taken = bad.filter(([, input, total]) => answer(input, total) !== "invalidParts").map(([why]) => why);
  check("Refused whatever the sum: no method, a repeated one, a part of 0 or less, half a piastre, more than ten", taken.length === 0, taken.join(", "));

  // Pay all: a repeatable spread of awkward figures, not a lucky one.
  let seed = 20_270_310;
  const next = (max: number) => (seed = (seed * 48_271) % 2_147_483_647) % max;
  const broken: string[] = [];
  for (let round = 0; round < 500; round += 1) {
    const totals = Array.from({ length: 1 + next(12) }, () => 1 + next(900_000));
    const sum = totals.reduce((a, b) => a + b, 0);
    const parts: { paymentMethodId: string; amount: number }[] = [];
    for (let left = sum, i = 0; left > 0; i += 1) {
      const amount = i === 4 ? left : Math.min(left, 1 + next(sum));
      parts.push({ paymentMethodId: `m${i}`, amount });
      left -= amount;
    }
    const shared = shareOutParts(parts, totals);
    const eachPayout = shared.every((own, i) => own.reduce((a, row) => a + row.amount, 0) === totals[i] && own.every((row) => row.amount > 0));
    const eachMethod = parts.every(
      (row) => shared.flat().filter((own) => own.paymentMethodId === row.paymentMethodId).reduce((a, own) => a + own.amount, 0) === row.amount,
    );
    const inOrder = shared.flat().every((row, i, all) => i === 0 || Number(all[i - 1].paymentMethodId.slice(1)) <= Number(row.paymentMethodId.slice(1)));
    if (!eachPayout || !eachMethod || !inOrder) broken.push(json([parts, totals]));
  }
  check("Pay all shares one split over the sessions to the piastre: every session's parts make its total, every method's parts make what was typed, in order (500 lists)", broken.length === 0, broken[0]);
  const throws = (totals: number[]) => {
    try {
      shareOutParts([{ paymentMethodId: "a", amount: 100 }], totals);
      return false;
    } catch (error) {
      return error instanceof RangeError;
    }
  };
  check("A split that does not make the sessions' sum is never shared out", throws([99]) && throws([101]));

  const typed = (value: unknown) => {
    const result = paidWithField.safeParse(value);
    return result.success ? json(result.data) : result.error.issues[0].message;
  };
  check(
    "The form's field: amounts as typed (250.50) become piastres, a lone method may leave the amount out",
    typed(paidWithValue([{ method: "a", amount: "250.50" }, { method: "b", amount: "1000" }])) === '[{"paymentMethodId":"a","amount":25050},{"paymentMethodId":"b","amount":100000}]' &&
      typed(paidWithValue([{ method: "a", amount: null }])) === '[{"paymentMethodId":"a","amount":null}]',
  );
  const refusals = [undefined, "", "nonsense", "{}", "[]", '[{"method":"a"}]', '[{"method":"","amount":null}]', paidWithValue([{ method: "a", amount: "1.005" }]), paidWithValue([{ method: "a", amount: "-5" }]), paidWithValue([{ method: "a", amount: null }, { method: "b", amount: "5" }])].map(typed);
  check("…and anything else is refused with a reason", refusals.every((reason) => reason === "methodRequired" || reason === "invalidParts"), refusals.join());

  const base = { locale: "en", id: "s", sessionId: "s", teacherId: "t", sessionIds: "s", expectedTotal: "100" };
  const without = [createSessionSettlementSchema, payAllForTeacherSchema, paySettlementSchema].map((schema) => {
    const result = schema.safeParse(base);
    return result.success ? "accepted" : payoutFormError(result.error);
  });
  check("Pay teacher, Pay all and Mark paid each refuse a form that does not say how it was paid", without.join() === "methodRequired,methodRequired,methodRequired", without.join());
  const lost = createSessionSettlementSchema.safeParse({ locale: "en" });
  check("…and a form with no session is still \"not found\", as before", !lost.success && payoutFormError(lost.error) === "notFound");
  check(
    "A money-out form starts on Cash by name, whatever its case or place; with Cash renamed, on the oldest; with none, on nothing",
    defaultPayoutMethodId([{ id: "1", name: "InstaPay" }, { id: "2", name: "CASH " }]) === "2" &&
      defaultPayoutMethodId([{ id: "1", name: "Front desk" }, { id: "2", name: "InstaPay" }]) === "1" &&
      defaultPayoutMethodId([]) === "",
  );
}

/** Pay teacher, Pay all and Mark paid with their parts, and what the database refuses. */
export function payoutMethodCases(prisma: PrismaClient, check: Check): Promise<void> {
  return withCleanup(prisma, "BUG1 — a payout keeps how it was paid", async () => {
    const w = await moneyWorld(prisma, "payout");
    const other = await moneyWorld(prisma, "payout2");
    const { centerId, actorId, cash, instapay, vodafone, sessions } = w;
    // The branch takes 30 of each 120: a teacher share of 90 a student.
    for (const day of [0, 0, 0, 1, 2, 2, 3]) await w.paysOn(day, cash.id);
    await other.paysOn(0, other.cash.id);
    const pay = (session: { id: string }, paidWith?: PaidWithInput[]) =>
      prisma.$transaction((tx) => payTeacherForSession(tx, centerId, session.id, actorId, { now: LATER, paidWith }));
    const parts = (sessionId: string) =>
      prisma.settlementPart.findMany({ where: { centerId, settlement: { sessionId } }, orderBy: { position: "asc" } });
    const shown = (rows: { methodLabelSnapshot: string; amount: number }[]) => rows.map((row) => `${row.methodLabelSnapshot} ${row.amount}`).join(" + ");
    const written = async () => json([await prisma.settlement.count({ where: { centerId } }), await prisma.settlementClaim.count({ where: { centerId } }), await prisma.settlementPart.count({ where: { centerId } })]);

    // ── One session ──
    const split = (first: number, second: number, by = [cash.id, instapay.id]): PaidWithInput[] => [
      { paymentMethodId: by[0], amount: first },
      { paymentMethodId: by[1], amount: second },
    ];
    const short = await pay(sessions[0], split(10_000, 16_999));
    const over = await pay(sessions[0], split(10_000, 17_001));
    check(
      "Pay teacher with parts one piastre off is refused (partsMismatch): no settlement, no claim, no part",
      !short.ok && short.error === "partsMismatch" && !over.ok && over.error === "partsMismatch" && (await written()) === "[0,0,0]",
      json([short, over]),
    );
    await setPaymentMethodActive(prisma, centerId, vodafone.id, false);
    const wrong = [
      await pay(sessions[0], split(10_000, 17_000, [cash.id, other.instapay.id])),
      await pay(sessions[0], split(10_000, 17_000, [cash.id, vodafone.id])),
      await pay(sessions[0], [{ paymentMethodId: "no-such-method", amount: null }]),
    ];
    check(
      "Another branch's method, an inactive one and a made-up one are refused (invalidMethod), and nothing is written",
      wrong.every((result) => !result.ok && result.error === "invalidMethod") && (await written()) === "[0,0,0]",
      json(wrong),
    );
    const paid = await pay(sessions[0], split(10_000, 17_000));
    check(
      "The right split pays: the settlement is PAID at once and holds each part, in the order typed, with the method's name",
      paid.ok && paid.settlement.status === "PAID" && paid.settlement.totalAmount === 27_000 && shown(await parts(sessions[0].id)) === "Cash 10000 + InstaPay 17000",
      shown(await parts(sessions[0].id)),
    );
    await renamePaymentMethod(prisma, centerId, instapay.id, "InstaPay (new phone)");
    check("Renaming a method later changes no recorded part", shown(await parts(sessions[0].id)) === "Cash 10000 + InstaPay 17000");

    // ── The same form, several times ──
    const again = await pay(sessions[0], split(10_000, 17_000));
    const together = await Promise.all(Array.from({ length: 4 }, () => pay(sessions[1], [{ paymentMethodId: cash.id, amount: null }]).catch((error: Error) => ({ ok: false as const, error: error.message }))));
    check(
      "The same Pay teacher form sent twice, or four times at the same moment, pays once",
      !again.ok && again.error === "sessionAlreadySettled" && together.filter((result) => result.ok).length === 1 &&
        shown(await parts(sessions[1].id)) === "Cash 9000" && (await parts(sessions[0].id)).length === 2,
      json(together),
    );

    // ── Pay all ──
    const rest = [sessions[3].id, sessions[2].id];
    const payAll = (paidWith: PaidWithInput[]) =>
      rollback(prisma, (tx) => payTeacherForSessions(tx, centerId, w.teacher.user.id, rest, actorId, { now: LATER, expectedTotal: 27_000, paidWith }));
    const before = await written();
    const offByOne = await payAll(split(18_001, 9_000));
    check("Pay all with parts one piastre off pays nothing at all", !offByOne.ok && offByOne.error === "refused:partsMismatch" && (await written()) === before, json(offByOne));
    const all = await payAll(split(18_001, 8_999));
    check(
      "Pay all shares one split over the sessions, oldest first: 180.00 + 90.00 paid with 180.01 and 89.99",
      all.ok && shown(await parts(sessions[2].id)) === "Cash 18000" && shown(await parts(sessions[3].id)) === "Cash 1 + InstaPay (new phone) 8999",
      json([await parts(sessions[2].id), await parts(sessions[3].id)]),
    );
    const allAgain = await payAll(split(18_001, 8_999));
    check("The same Pay all form sent twice pays once", !allAgain.ok && allAgain.error === "refused:sessionAlreadySettled", json(allAgain));

    // ── What the readers show ──
    const board = async (centre: World, session: { id: string }) => {
      const row = await prisma.session.findFirstOrThrow({ where: { centerId: centre.centerId, id: session.id }, select: boardSessionSelect(centre.centerId) });
      return { row, view: (await settlementBoardRows(prisma, centre.centerId, [row]))[0] };
    };
    const { row, view } = await board(w, sessions[0]);
    const slip = await settlementSlip(prisma, centerId, row);
    check(
      "The day view and the slip (the branch's and the teacher's are one sheet) read the same parts",
      shown(view.settlement?.parts ?? []) === "Cash 10000 + InstaPay 17000" && shown(slip?.settlement.parts ?? []) === "Cash 10000 + InstaPay 17000",
    );
    const old = await prisma.$transaction((tx) => payTeacherForSession(tx, other.centerId, other.sessions[0].id, other.actorId, { now: LATER }));
    const oldView = await board(other, other.sessions[0]);
    check("A payout from before BUG1 has no part, so it reads \"Not recorded\"; nothing is guessed", old.ok && oldView.view.state === "settled" && oldView.view.settlement?.parts.length === 0);
    const sheet = readSource("components/shared/settlement-slip-sheet.tsx");
    const words = readSource("components/shared/paid-with-text.tsx");
    check("The slip prints them, and no part is written as \"Not recorded\" (static)", /<PaidWithText parts=\{settlement\.parts\} \/>/.test(sheet) && /parts\.length === 0\) return <>\{t\("notRecorded"\)\}<\/>/.test(words));

    // ── An older settlement, finished with Mark paid ──
    await other.paysOn(1, other.cash.id);
    const owner = { userId: other.actorId, isOwner: true };
    const draft = await prisma.$transaction((tx) => createSessionSettlement(tx, other.centerId, other.sessions[1].id, other.actorId, { now: LATER }));
    if (!draft.ok) throw new Error(draft.error);
    await prisma.$transaction((tx) => approveSettlement(tx, other.centerId, draft.settlement.id, owner));
    const markPaid = (amount: number) =>
      prisma.$transaction((tx) => paySettlement(tx, other.centerId, draft.settlement.id, owner, { paidWith: [{ paymentMethodId: other.cash.id, amount: 1_000 }, { paymentMethodId: other.instapay.id, amount }] }));
    const status = async () => (await prisma.settlement.findUniqueOrThrow({ where: { id: draft.settlement.id }, include: { parts: { orderBy: { position: "asc" } } } }));
    const refused = await markPaid(7_999);
    const still = await status();
    const done = await markPaid(8_000);
    const twice = await markPaid(8_000);
    const after = await status();
    check(
      "Mark paid on an older settlement asks too: a piastre off leaves it approved, the exact split pays it once",
      !refused.ok && refused.error === "partsMismatch" && still.status === "APPROVED" && still.parts.length === 0 &&
        done.ok && !twice.ok && twice.error === "notApproved" && after.status === "PAID" && shown(after.parts) === "Cash 1000 + InstaPay 8000",
      json([refused, twice, after]),
    );

    // ── The database itself ──
    const [first] = await parts(sessions[0].id);
    const refusedBy = async (run: (tx: Prisma.TransactionClient) => Promise<unknown>) =>
      prisma.$transaction(run).then(() => "", (error: Error) => error.message.split("\n").at(-1) ?? "refused");
    const extra = { settlementId: first.settlementId, paymentMethodId: vodafone.id, methodLabelSnapshot: "Vodafone Cash", amount: 1, position: 2 };
    const guards = [
      await refusedBy((tx) => tx.settlementPart.create({ data: { ...extra, centerId } })),
      await refusedBy((tx) => tx.settlementPart.delete({ where: { id: first.id } })),
      await refusedBy((tx) => tx.settlementPart.update({ where: { id: first.id }, data: { amount: 9_999 } })),
      await refusedBy((tx) => tx.settlementPart.update({ where: { id: first.id }, data: { methodLabelSnapshot: "InstaPay" } })),
      await refusedBy(async (tx) => {
        await tx.settlementPart.deleteMany({ where: { settlementId: first.settlementId } });
        await tx.settlementPart.create({ data: { ...extra, centerId, paymentMethodId: other.cash.id, amount: 27_000 } });
      }),
      await refusedBy((tx) => tx.settlementPart.create({ data: { ...extra, centerId: other.centerId } })),
      await refusedBy((tx) => tx.settlementPart.create({ data: { ...extra, centerId, amount: 0 } })),
      await refusedBy((tx) => tx.settlementPart.create({ data: { ...extra, centerId, paymentMethodId: cash.id } })),
    ];
    check(
      "The database refuses it by hand too: a part added, removed or changed after payment, another branch's method or part, a part of 0, a method twice",
      guards.every((message) => message !== "") && shown(await parts(sessions[0].id)) === "Cash 10000 + InstaPay 17000",
      json(guards),
    );
    const unpaid = await prisma.settlement.create({ data: { centerId, teacherId: w.teacher.user.id, periodFrom: dayMarker(DAYS[0]), periodTo: dayMarker(DAYS[0]), totalAmount: 1, createdBy: actorId } });
    check("…and parts on a settlement that is not paid", (await refusedBy((tx) => tx.settlementPart.create({ data: { ...extra, centerId, settlementId: unpaid.id } }))) !== "");
    const audits = await prisma.auditLog.findMany({ where: { centerId } });
    check("The part and its method's name are the record's own: no audit row carries them", !/InstaPay|Cash|paidWith/.test(json(audits)));
  });
}

// ── check:payment-methods ───────────────────────────────────────────────────

/** Refunds, expenses and workbook payouts: one method each, frozen, and never lost. */
export function moneyOutMethodCases(prisma: PrismaClient, check: Check): Promise<void> {
  return withCleanup(prisma, "BUG1 — refunds, expenses and workbook payouts say how they were paid", async () => {
    const w = await moneyWorld(prisma, "out");
    const other = await moneyWorld(prisma, "out2");
    const { centerId, actorId, cash, instapay, vodafone } = w;

    // ── Refund ──
    const paid = await w.paysOn(0, instapay.id);
    await w.paysOn(0, vodafone.id);
    const refund = (paymentMethodId?: string) =>
      prisma.$transaction((tx) => refundPayment(tx, centerId, paid.id, "Left early", actorId, { now: paid.now, paymentMethodId }));
    const foreign = await refund(other.cash.id);
    check("A refund by another branch's method is refused (invalidMethod): the payment still stands", !foreign.ok && foreign.error === "invalidMethod" && !(await prisma.payment.findUniqueOrThrow({ where: { id: paid.id } })).refunded);
    const students = async () =>
      (await sessionReceiptStudents(prisma, centerId, w.sessions[0].id, false)).sort((a, b) => String(a.method).localeCompare(String(b.method))).map((row) => `${row.paid} ${row.method}`).join(", ");
    check("The session's receipt has each student's method beside what they paid", (await students()) === "12000 InstaPay, 12000 Vodafone Cash", await students());
    const refunded = await refund(cash.id);
    const paymentAfter = await prisma.payment.findUniqueOrThrow({ where: { id: paid.id } });
    check(
      "Paid by InstaPay and given back in cash: the refund keeps Cash, the payment keeps InstaPay",
      refunded.ok && refunded.refund.paymentMethodId === cash.id && refunded.refund.methodLabelSnapshot === "Cash" && paymentAfter.methodLabelSnapshot === "InstaPay" && paymentAfter.amount === 12_000,
    );
    await renamePaymentMethod(prisma, centerId, vodafone.id, "Vodafone (shop)");
    check("…and the receipt then shows no method for them; a rename changes nobody's line", (await students()) === "null null, 12000 Vodafone Cash", await students());

    // ── Expense and workbook payout: one form, one record, its method in it ──
    const made = await prisma.$transaction((tx) =>
      createWorkbook(tx, { centerId, teacherId: w.teacher.user.id, classGroupId: null, title: "BUG1 book", price: 5_000, centerShareType: "PERCENTAGE", centerShareValue: 20, actorUserId: actorId }),
    );
    if (!made.ok) throw new Error(made.error);
    const forms = {
      expense: (mutationId: string, paymentMethodId: string | null) =>
        prisma.$transaction((tx) => recordExpense(tx, { centerId, categoryId: null, amount: 4_000, date: dayMarker(DAYS[0]), note: "BUG1", actorUserId: actorId, mutationId, paymentMethodId })),
      payout: (mutationId: string, paymentMethodId: string | null) =>
        prisma.$transaction((tx) => payWorkbookTeacher(tx, { centerId, workbookId: made.workbookId, kind: "ADVANCE", amount: 3_000, note: "BUG1", actorUserId: actorId, mutationId, paymentMethodId })),
    };
    const rowsOf = { expense: () => prisma.expense.findMany({ where: { centerId } }), payout: () => prisma.workbookTeacherPayment.findMany({ where: { centerId } }) };
    for (const kind of ["expense", "payout"] as const) {
      const [form, refusedForm] = [randomUUID(), randomUUID()];
      const refusal = await forms[kind](refusedForm, other.cash.id);
      const nothing = (await rowsOf[kind]()).length;
      const sent = [await forms[kind](form, instapay.id), await forms[kind](form, instapay.id)];
      const changed = await forms[kind](form, cash.id);
      const rows = await rowsOf[kind]();
      check(
        `${kind === "expense" ? "Add expense" : "Pay teacher on a workbook"}: another branch's method is refused, the same form sent twice is one record with its method frozen, and the same form with another method is formAlreadyUsed`,
        !refusal.ok && refusal.error === "invalidMethod" && nothing === 0 && sent.every((result) => result.ok) && !changed.ok && changed.error === "formAlreadyUsed" &&
          rows.length === 1 && rows[0].paymentMethodId === instapay.id && rows[0].methodLabelSnapshot === "InstaPay",
        json([refusal, sent, changed, rows]),
      );
    }
    const half = await prisma.expense.create({ data: { centerId, amount: 1, date: dayMarker(DAYS[0]), recordedBy: actorId, methodLabelSnapshot: "Cash" } }).then(() => "saved", () => "refused");
    check("The database refuses a method's name with no method behind it", half === "refused");

    // ── A method with recorded money is never deleted ──
    const uses: [string, (methodId: string) => Promise<unknown>][] = [
      ["a teacher's payout", async (id) => {
        await other.paysOn(0, other.cash.id);
        return prisma.$transaction((tx) => payTeacherForSession(tx, other.centerId, other.sessions[0].id, other.actorId, { now: LATER, paidWith: [{ paymentMethodId: id, amount: null }] }));
      }],
      ["a refund", async (id) => {
        const row = await other.paysOn(1, other.cash.id);
        return prisma.$transaction((tx) => refundPayment(tx, other.centerId, row.id, "BUG1", other.actorId, { now: row.now, paymentMethodId: id }));
      }],
      ["an expense", (id) => prisma.$transaction((tx) => recordExpense(tx, { centerId: other.centerId, categoryId: null, amount: 1, date: dayMarker(DAYS[0]), note: null, actorUserId: other.actorId, mutationId: randomUUID(), paymentMethodId: id }))],
      ["a workbook payout", async (id) => {
        const book = await prisma.$transaction((tx) => createWorkbook(tx, { centerId: other.centerId, teacherId: other.teacher.user.id, classGroupId: null, title: "BUG1 other", price: 5_000, centerShareType: "PERCENTAGE", centerShareValue: 20, actorUserId: other.actorId }));
        if (!book.ok) throw new Error(book.error);
        return prisma.$transaction((tx) => payWorkbookTeacher(tx, { centerId: other.centerId, workbookId: book.workbookId, kind: "ADVANCE", amount: 1, note: null, actorUserId: other.actorId, mutationId: randomUUID(), paymentMethodId: id }));
      }],
    ];
    for (const [what, use] of uses) {
      const method = await prisma.centerPaymentMethod.create({ data: { centerId: other.centerId, name: `Only ${what}` } });
      const spare = await prisma.centerPaymentMethod.create({ data: { centerId: other.centerId, name: `Spare ${what}` } });
      const used = (await use(method.id)) as { ok: boolean };
      const [deleted, unused] = [await deletePaymentMethod(prisma, other.centerId, method.id), await deletePaymentMethod(prisma, other.centerId, spare.id)];
      check(
        `A method used only for ${what} is deactivated, not deleted; one nothing used is deleted`,
        used.ok && deleted.ok && deleted.outcome === "deactivated" && unused.ok && unused.outcome === "deleted",
        json([used, deleted, unused]),
      );
    }

    // ── Every form that pays money out asks ──
    const reasons = [
      expenseCreateSchema.safeParse({ locale: "en", amount: "10", date: "2027-03-10" }),
      refundPaymentSchema.safeParse({ locale: "en", paymentId: "p", reason: "x" }),
      workbookTeacherPaySchema.safeParse({ locale: "en", workbookId: "w", kind: "ADVANCE", amount: "10" }),
    ].map((result) => (result.success ? "accepted" : result.error.issues.map((issue) => `${issue.path.join()}:${issue.message}`).join()));
    check("Add expense, Refund and Pay teacher on a workbook each refuse a form with no method", reasons.every((reason) => reason === "paymentMethodId:methodRequired"), reasons.join(" | "));
    const expenses = readSource("app/[locale]/(center)/expenses/actions.ts");
    const session = readSource("app/[locale]/(center)/sessions/actions.ts");
    const books = readSource("app/[locale]/(center)/workbooks/actions.ts");
    const settlements = readSource("app/[locale]/(center)/settlements/actions.ts");
    check(
      "…and every action hands what was chosen to its writer, never a method of its own (static)",
      /note, paymentMethodId, mutationId \};/.test(expenses) && /refundPayment\(tx, ctx\.center\.id, paymentId, reason, ctx\.user\.id, \{ paymentMethodId \}\)/.test(session) &&
        /amount,\s*paymentMethodId,\s*note,/.test(books) && (settlements.match(/expectedTotal,\s*paidWith,\s*\}\)/g) ?? []).length === 2 && /actorOf\(ctx\), \{ paidWith \}\)/.test(settlements) &&
        ![expenses, session, books, settlements].some((source) => /defaultPayoutMethodId/.test(source)),
    );
  });
}

// ── check:analytics ─────────────────────────────────────────────────────────

export const lines = (money: MethodMoney) =>
  money.rows.map((row) => `${row.label ?? "-"}: in ${row.sessions}+${row.workbooks} out ${row.teachers}+${row.refunds}+${row.expenses} left ${row.left}`);

/** Two days of a branch's money, in and out, with a method, without one, voided and given back. */
export async function moneyHistory(prisma: PrismaClient, tag: string) {
  const w = await moneyWorld(prisma, tag);
  const { centerId, actorId, cash, instapay, sessions } = w;
  const teacherId = w.teacher.user.id;
  const run = <T extends { ok: boolean; error?: string }>(write: (tx: Prisma.TransactionClient) => Promise<T>) =>
    prisma.$transaction(write).then((result) => {
      if (!result.ok) throw new Error(result.error);
      return result as Extract<T, { ok: true }>;
    });

  // Day 0: 2 in cash, 1 on InstaPay, one more voided, and one InstaPay payment given back in cash.
  await w.paysOn(0, cash.id);
  await w.paysOn(0, cash.id);
  await w.paysOn(0, instapay.id);
  const back = await w.paysOn(0, instapay.id);
  await run((tx) => refundPayment(tx, centerId, back.id, "Left", actorId, { now: back.now, paymentMethodId: cash.id }));
  const mistake = await w.paysOn(0, instapay.id);
  await run((tx) => voidPayment(tx, centerId, mistake.id, "Mistake", actorId, { now: mistake.now }));
  // Day 1: 1 on InstaPay, and a refund from before BUG1, with no method.
  const oldRefund = await w.paysOn(1, instapay.id);
  await run((tx) => refundPayment(tx, centerId, oldRefund.id, "Before BUG1", actorId, { now: oldRefund.now }));
  await w.paysOn(1, instapay.id);
  // The teacher: day 0's 270 split 70 + 200; day 1's 90 before BUG1.
  await run((tx) => payTeacherForSession(tx, centerId, sessions[0].id, actorId, { now: LATER, paidWith: [{ paymentMethodId: cash.id, amount: 7_000 }, { paymentMethodId: instapay.id, amount: 20_000 }] }));
  await run((tx) => payTeacherForSession(tx, centerId, sessions[1].id, actorId, { now: LATER }));
  // Expenses: one in cash and one with no method on day 0, one in cash on day 1, and a voided one.
  const spend = (day: number, amount: number, paymentMethodId?: string) =>
    run((tx) => recordExpense(tx, { centerId, categoryId: null, amount, date: dayMarker(DAYS[day]), note: null, actorUserId: actorId, mutationId: randomUUID(), paymentMethodId }));
  await spend(0, 1_500, cash.id);
  await spend(0, 333, undefined);
  await spend(1, 2_000, cash.id);
  const wrong = await spend(0, 9_999, cash.id);
  await prisma.expense.update({ where: { id: wrong.expenseId }, data: { voided: true, voidedAt: LATER, voidedBy: actorId, voidReason: "Twice" } });
  // Workbooks: 3 copies on InstaPay late on day 0 in Cairo (22:30 UTC is already day 0 + 1 there), 1 in cash on day 0, one voided.
  const book = await run((tx) => createWorkbook(tx, { centerId, teacherId, classGroupId: null, title: "BUG1 money", price: 5_000, centerShareType: "PERCENTAGE", centerShareValue: 20, actorUserId: actorId }));
  await run((tx) => recordStockMovement(tx, { centerId, workbookId: book.workbookId, kind: "RECEIVED", quantity: 20, note: null, actorUserId: actorId }));
  const sell = (quantity: number, paymentMethodId: string, now: Date) =>
    run((tx) => sellWorkbook(tx, { centerId, workbookId: book.workbookId, quantity, paymentMethodId, buyer: { kind: "walkIn", name: null }, actorUserId: actorId, now }));
  await sell(1, cash.id, casesAt(DAYS[0], 23, 59));
  await sell(3, instapay.id, casesAt("2027-03-11", 0, 1));
  const voidSale = await sell(2, cash.id, casesAt(DAYS[0], 12));
  await run((tx) => voidWorkbookSale(tx, { centerId, saleId: voidSale.sale.id, reason: "Mistake", actorUserId: actorId }));
  const paidBook = await run((tx) => payWorkbookTeacher(tx, { centerId, workbookId: book.workbookId, kind: "ADVANCE", amount: 1_000, note: null, actorUserId: actorId, mutationId: randomUUID(), paymentMethodId: instapay.id }));
  await prisma.workbookTeacherPayment.update({ where: { id: paidBook.paymentId }, data: { paidAt: casesAt(DAYS[0], 20) } });
  return { ...w, teacherId };
}

export const ALL: DateRange = { from: null, to: null };
export const dayRange = (day: number): DateRange => ({ from: dayMarker(DAYS[day]), to: dayMarker(DAYS[day]) });

/** Money by payment method: hand-counted, and equal to the page's other figures. */
export function moneyByMethodCases(prisma: PrismaClient, check: Check): Promise<void> {
  return withCleanup(prisma, "BUG1 — money by payment method", async () => {
    const w = await moneyHistory(prisma, "money");
    const { centerId, actorId, teacherId } = w;
    const read = (range: DateRange, teacher?: string) => moneyByMethod(prisma, centerId, range, TZ, teacher);
    const DAY0 = dayRange(0);
    const all = await read(ALL);
    const day0 = await read(DAY0);
    check(
      "Each method: in from sessions and workbooks, out to teachers, refunds and expenses, and what is left. Voided rows count nowhere",
      lines(all).join("; ") ===
        "InstaPay: in 48000+15000 out 21000+0+0 left 42000; Cash: in 24000+5000 out 7000+12000+3500 left 6500; -: in 0+0 out 9000+12000+333 left -21333",
      lines(all).join("; "),
    );
    check(
      "One day only: the session's day, the expense's day, and the branch's own calendar day for a workbook",
      lines(day0).join("; ") === "Cash: in 24000+5000 out 7000+12000+1500 left 8500; InstaPay: in 24000+0 out 21000+0+0 left 3000; -: in 0+0 out 0+0+333 left -333",
      lines(day0).join("; "),
    );
    check("Money from before BUG1 is its own line, \"Not recorded\" (no label), always last", all.rows.at(-1)?.label === null && all.rows.filter((row) => row.label === null).length === 1);

    for (const [name, range, money] of [["the whole history", ALL, all], ["one day", DAY0, day0]] as const) {
      const [revenue, refunds, expenses, workbooks] = await Promise.all([
        revenueTotals(prisma, centerId, range),
        refundTotals(prisma, centerId, range),
        expenseTotals(prisma, centerId, range),
        workbookSalesTotals(prisma, centerId, range, TZ),
      ]);
      const { total } = money;
      const added = money.rows.reduce((sum, row) => sum + row.left, 0);
      check(
        `The total equals the page's own figures (${name}): sessions less refunds is Collected, workbooks and expenses are their cards, and the lines add up to it`,
        total.sessions - total.refunds === revenue.collected && total.refunds === refunds.amount && total.workbooks === workbooks.total && total.expenses === expenses.total &&
          total.left === total.in - total.out && added === total.left && total.in === total.sessions + total.workbooks,
        json([total, revenue, refunds, expenses, workbooks]),
      );
    }
    const settled = await prisma.settlement.aggregate({ where: { centerId, status: "PAID" }, _sum: { totalAmount: true } });
    check("…and what the teachers got is every paid settlement plus the workbook payouts", all.total.teachers === settled._sum.totalAmount! + 1_000, json(all.total));

    const nobody = await read(ALL, actorId);
    check("For another teacher only the branch's expenses are left, as on the page", nobody.total.in === 0 && nobody.total.teachers === 0 && nobody.total.refunds === 0 && nobody.total.expenses === 3_833);
    check("For this teacher it is all of it", json(await read(ALL, teacherId)) === json(all));

    // ── An old settlement for a period, and a draft ──
    const period = { centerId, teacherId, periodFrom: dayMarker(DAYS[0]), periodTo: dayMarker(DAYS[1]), createdBy: actorId };
    await prisma.settlement.create({ data: { ...period, status: "PAID", totalAmount: 5_000, paidBy: actorId, paidAt: LATER } });
    await prisma.settlement.create({ data: { ...period, status: "APPROVED", totalAmount: 6_000 } });
    const teachers = async (range: DateRange) => (await read(range)).total.teachers;
    const DAY1 = dayRange(1);
    check(
      "An old period's settlement counts once, on the period's last day; one not paid yet counts nowhere",
      (await teachers(DAY0)) === day0.total.teachers && (await teachers(DAY1)) === 9_000 + 5_000 && (await teachers(ALL)) === all.total.teachers + 5_000,
      json([await teachers(DAY0), await teachers(DAY1), await teachers(ALL)]),
    );

    // ── Two branches ──
    const second = await moneyWorld(prisma, "money2");
    await second.paysOn(0, second.cash.id);
    check("Another branch's money is never read", (await read(ALL)).total.in === all.total.in && (await moneyByMethod(prisma, second.centerId, ALL, TZ)).total.in === 12_000);
    const branches = [{ id: centerId, timeZone: TZ }, { id: second.centerId, timeZone: TZ }];
    const rolled = await moneyByMethodRollup(prisma, branches, ALL);
    const [revenue, expenses] = [await revenueTotalsRollup(prisma, branches.map((row) => row.id), ALL), await expenseTotalsRollup(prisma, branches.map((row) => row.id), ALL)];
    check(
      "Whole Management adds the branches up under each method's name, and equals its own cards",
      rolled.rows.length === 3 && rolled.rows.find((row) => row.label === "Cash")?.sessions === 36_000 &&
        rolled.total.sessions - rolled.total.refunds === revenue.collected && rolled.total.expenses === expenses.total,
      lines(rolled).join("; "),
    );

    const book2 = new MethodMoneyBook();
    book2.add({ flow: "sessions", label: "Cash", amount: 100 });
    book2.add({ flow: "expenses", label: " cash ", amount: 30 });
    check("A method's name is compared as the branch's list compares it: \"Cash\" and \"cash\" are one line", lines(book2.result()).join() === "Cash: in 100+0 out 0+0+30 left 70");
    const page = readSource("app/[locale]/(center)/analytics/page.tsx");
    check(
      "Only who sees profit gets the section: nobody else's page even reads it (static)",
      /!showProfit\s*\? Promise\.resolve\(null\)\s*: rollupBranches\s*\? moneyByMethodRollup\(/.test(page) && (page.match(/moneyByMethod\(/g) ?? []).length === 1,
    );
  });
}

// ── check:export ────────────────────────────────────────────────────────────

/** One column of a sheet of the English file, by the message keys of both. */
export type ReadColumn = (sheet: string, column: string) => unknown[];

/** The owner's file: each payout's method and parts, and Analytics' own table. */
export function exportMethodCases(
  prisma: PrismaClient,
  check: Check,
  exportOf: (centerId: string, range: DateRange) => Promise<{ column: ReadColumn; totals: { settlementsPaid: number; workbookTeacherPaid: number } }>,
): Promise<void> {
  return withCleanup(prisma, "BUG1 — the export says how money was paid", async () => {
    const w = await moneyHistory(prisma, "export");
    const { centerId, teacherId, actorId } = w;
    const period = { centerId, teacherId, periodFrom: dayMarker(DAYS[0]), periodTo: dayMarker(DAYS[1]), createdBy: actorId };
    await prisma.settlement.create({ data: { ...period, status: "PAID", totalAmount: 5_000, paidBy: actorId, paidAt: LATER } });
    await prisma.settlement.create({ data: { ...period, status: "APPROVED", totalAmount: 6_000 } });
    const flows = { sessionsIn: "sessions", workbooksIn: "workbooks", teachersOut: "teachers", refundsOut: "refunds", expensesOut: "expenses", left: "left" } as const;

    for (const [name, range] of [["the whole history", ALL], ["its first day", dayRange(0)], ["its second day", dayRange(1)]] as const) {
      const [file, screen] = [await exportOf(centerId, range), await moneyByMethod(prisma, centerId, range, TZ)];
      const expected = [...screen.rows.map((row) => ({ ...row, label: row.label ?? "Not recorded" })), { ...screen.total, label: "All methods" }];
      const names = file.column("moneyByMethod", "method");
      const wrong = Object.entries(flows).filter(
        ([column, flow]) => json(file.column("moneyByMethod", column).map((value) => Math.round(Number(value) * 100))) !== json(expected.map((row) => row[flow])),
      );
      check(`The file's "Money by method" is Analytics', line by line (${name})`, json(names) === json(expected.map((row) => row.label)) && wrong.length === 0 && screen.rows.length > 1, json([names, wrong, expected]));
    }

    const file = await exportOf(centerId, ALL);
    const sorted = (sheet: string, column: string) => file.column(sheet, column).map(String).sort().join(" | ");
    check(
      "Each settlement shows its method, a split with each part's amount, an old one \"Not recorded\", and one not paid nothing",
      sorted("settlements", "paidWith") === "Cash 70.00 + InstaPay 200.00 | Not recorded | Not recorded | null",
      sorted("settlements", "paidWith"),
    );
    check("Each expense shows its method", sorted("expenses", "paidWith") === "Cash | Cash | Cash | Not recorded", sorted("expenses", "paidWith"));
    const refunds = file.column("payments", "refundMethod").filter((value) => value !== null).sort();
    check("Each refund shows how the money went back, beside how it came in", json(refunds) === '["Cash","Not recorded"]', json(refunds));
    check(
      "What a teacher was paid for a workbook has its own sheet, with its method, and is in the totals",
      sorted("workbookPayments", "paidWith") === "InstaPay" && sorted("workbookPayments", "amount") === "10" && sorted("workbookPayments", "paymentKind") === "Advance" && file.totals.workbookTeacherPaid === 1_000,
      json(file.totals),
    );
  });
}

// ── check:payments ──────────────────────────────────────────────────────────

/** Note 6 — "Physics booklet (3)", not its name three times. No database. */
export function purchaseLinePureCases(check: Check): void {
  console.log("\nBUG1 — what someone bought, said once");
  const sale = (saleId: string, workbookId: string, quantity = 1, unitPrice = 5_000, more: { voided?: boolean; buyer?: string } = {}) => ({
    saleId, workbookId, title: workbookId, quantity, unitPrice, amount: quantity * unitPrice, voided: false, buyer: "s1", ...more,
  });
  const grouped = (sales: ReturnType<typeof sale>[]) =>
    groupPurchases(sales, (row) => row.buyer).map((row) => `${row.title}x${row.quantity}=${row.amount}${row.priced ? "@" + row.unitPrice : ""}${row.voided ? "!" : ""}`).join(" ");
  check("Three sales of one booklet are one line of 3, their amounts added up", grouped([sale("1", "Physics"), sale("2", "Physics"), sale("3", "Physics")]) === "Physicsx3=15000");
  check("One sale of three is the same line", grouped([sale("1", "Physics", 3)]) === "Physicsx3=15000");
  check("The same booklet at two prices stays two lines, and each says its price", grouped([sale("1", "Physics", 2), sale("2", "Physics", 1, 4_000)]) === "Physicsx2=10000@5000 Physicsx1=4000@4000");
  check("Another booklet is another line, in the order bought, with no price to say", grouped([sale("1", "Physics"), sale("2", "Maths"), sale("3", "Physics")]) === "Physicsx2=10000 Mathsx1=5000");
  check("A voided sale is never added to one that stands", grouped([sale("1", "Physics"), sale("2", "Physics", 1, 5_000, { voided: true })]) === "Physicsx1=5000 Physicsx1=5000!");
  check("Two buyers are two lines", grouped([sale("1", "Physics"), sale("2", "Physics", 1, 5_000, { buyer: "s2" })]) === "Physicsx1=5000 Physicsx1=5000");
  const input = [sale("1", "Physics"), sale("2", "Physics")];
  groupPurchases(input);
  check("The sales themselves are not changed by it", input.every((row) => row.quantity === 1 && row.amount === 5_000));
  const short = readSource("app/[locale]/(center)/sessions/[id]/session-receipt-short.tsx");
  const long = readSource("app/[locale]/(center)/sessions/[id]/session-receipt.tsx");
  const print = readSource("components/shared/session-print-sheet.tsx");
  check(
    "The receipt, its Details and the printed one all read it, and the printed one shows each student's method (static)",
    /groupPurchases\(standing/.test(short) && /groupPurchases\(workbooks\.lines/.test(long) && /<SessionReceiptShort/.test(print) && /\{line\.method\}/.test(short) && /<Paid line=\{student\}/.test(short),
  );
}
