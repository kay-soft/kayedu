import { randomUUID } from "node:crypto";
import { join } from "node:path";

import { Prisma, type PrismaClient, type Role } from "@prisma/client";

import { can, DEFAULT_ROLE_GRANTS, editableActionsFor, PERMISSIONS, type Permission } from "../../lib/auth/permissions.ts";
import {
  correctedMoneyInPeriod,
  expenseTotals,
  methodCorrectionCount,
  moneyByMethod,
  refundTotals,
  revenueTotals,
  workbookSalesTotals,
  type DateRange,
} from "../../lib/db/analytics.ts";
import { recordExpense } from "../../lib/db/expenses.ts";
import { correctPaymentMethod, methodCorrectionsOf, moneyRow, moneySubjects, wasMethodCorrected } from "../../lib/db/method-corrections.ts";
import { methodCorrectionCountRollup, moneyByMethodRollup } from "../../lib/db/organizations.ts";
import { deletePaymentMethod, renamePaymentMethod, setPaymentMethodActive } from "../../lib/db/payment-methods.ts";
import { sessionReceiptStudents, sessionReceiptTotals, voidPayment } from "../../lib/db/payments.ts";
import { loadPermissionGrants } from "../../lib/db/permissions.ts";
import { refundPayment } from "../../lib/db/refunds.ts";
import { changeSessionHours } from "../../lib/db/session-hours.ts";
import { closeSession } from "../../lib/db/session-lifecycle.ts";
import { boardSessionSelect, settlementBoardRows, settlementSlip } from "../../lib/db/settlement-board.ts";
import { approveSettlement, createSessionSettlement, payTeacherForSession } from "../../lib/db/settlements.ts";
import { createWorkbook, payWorkbookTeacher, recordStockMovement, sellWorkbook, voidWorkbookSale } from "../../lib/db/workbooks.ts";
import { workspaceCorrectMethod, workspaceMethodChange, type WorkspaceActor, type WorkspaceMoneyKind } from "../../lib/db/workspace-attendance.ts";
import { CORRECT_METHOD, mayCorrectMethod, MONEY_ROW_KINDS, type MethodCorrectionView, type MoneyRowKind } from "../../lib/method-correction.ts";
import type { PaidWithInput } from "../../lib/money.ts";
import { dayMarker } from "../../lib/scheduling.ts";
import { methodCorrectionSchema, methodCorrectionState, workspaceMethodCorrectionSchema } from "../../lib/validation/method-correction.ts";
import { paidWithValue } from "../../lib/validation/paid-with.ts";
import { casesAt, withCleanup } from "./aa7-cases.ts";
import { ALL, DAYS, dayRange, LATER, lines, moneyHistory, moneyWorld, type MoneyWorld, type ReadColumn } from "./bug1-cases.ts";
import { readSource } from "./source.ts";

/**
 * **BUG1B — a wrong payment method is corrected, and its history kept
 * (D-BUG1B).** Every case runs the production writer and readers, on BUG1's
 * branch and days. `check:session-lifecycle` runs each kind of money before and
 * after closing, `check:payments` the refusals, two people at once and the
 * database's own guards, `check:settlements` a teacher's pay,
 * `check:payment-methods` money that went out, `check:workbooks` a sale,
 * `check:analytics` and `check:export` what the owner reads, `check:permissions`
 * who may, `check:isolation` another branch, `check:workspaces` a private
 * workspace.
 */

type Check = (name: string, passed: boolean, detail?: string) => void;
type Outcome<T> = Extract<T, { ok: true }>;

const TZ = "Africa/Cairo";
const ROOT = join(import.meta.dirname, "..", "..");
const REASON = "Paid another way";
const json = (value: unknown) => JSON.stringify(value);
/** The database keeps a JSON object's keys in its own order. */
const sorted = (value: unknown): string =>
  JSON.stringify(value, (_key, item) => (item && typeof item === "object" && !Array.isArray(item) ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a.localeCompare(b))) : item));
const TRANSACTION = { maxWait: 10_000, timeout: 60_000 };

/** Runs a write that must succeed. */
const run = <T extends { ok: boolean; error?: string }>(prisma: PrismaClient, write: (tx: Prisma.TransactionClient) => Promise<T>) =>
  prisma.$transaction(write, TRANSACTION).then((result) => {
    if (!result.ok) throw new Error(result.error);
    return result as Outcome<T>;
  });

/** Why the database refused a hand-made write; "" when it took it. */
const refusal = (prisma: PrismaClient, write: (tx: Prisma.TransactionClient) => Promise<unknown>) =>
  prisma.$transaction(write, TRANSACTION).then(() => "", (error: Error) => error.message.split("\n").at(-1)?.trim() || "refused");

type CorrectionOptions = { seen?: number; reason?: string; formId?: string; centerId?: string; visibleFrom?: Date | null };

/** The production write, as the action calls it. A list of [method, amount] is a split. */
function corrector(prisma: PrismaClient, world: { centerId: string; actorId: string }) {
  return (kind: MoneyRowKind, id: string, method: string | [string, number][], options: CorrectionOptions = {}) => {
    const paidWith: PaidWithInput[] =
      typeof method === "string" ? [{ paymentMethodId: method, amount: null }] : method.map(([paymentMethodId, amount]) => ({ paymentMethodId, amount }));
    return prisma.$transaction(
      (tx) =>
        correctPaymentMethod(tx, {
          centerId: options.centerId ?? world.centerId,
          kind,
          id,
          seen: options.seen ?? 0,
          paidWith,
          reason: options.reason ?? REASON,
          formId: options.formId ?? randomUUID(),
          actorUserId: world.actorId,
          visibleFrom: options.visibleFrom ?? null,
        }),
      TRANSACTION,
    );
  };
}

const errorOf = (result: { ok: boolean; error?: string }) => (result.ok ? "ok" : result.error);
const shown = (parts: readonly { methodLabelSnapshot: string; amount: number }[]) =>
  parts.length === 0 ? "Not recorded" : parts.map((part) => `${part.methodLabelSnapshot} ${part.amount}`).join(" + ");
const story = (corrections: readonly MethodCorrectionView[] | undefined) => (corrections ?? []).map((row) => `${shown(row.from)} -> ${shown(row.to)}`).join("; ");
const now = async (prisma: PrismaClient, centerId: string, kind: MoneyRowKind, id: string) => shown((await moneyRow(prisma, centerId, kind, id, null))?.parts ?? []);

/** What may move: the method, and the database's own "last touched" stamp, which nothing shows. */
const MOVES = new Set(["paymentMethodId", "methodLabelSnapshot", "updatedAt"]);

/** Everything a branch's money rows say except the method: amounts, shares, discounts, dates, people, states, claims. */
async function allButTheMethod(prisma: PrismaClient, centerId: string): Promise<string> {
  const query = { where: { centerId }, orderBy: { id: "asc" } } as const;
  const [payments, sales, refunds, expenses, payouts, settlements, claims, attendees, sessions, stock] = await Promise.all([
    prisma.payment.findMany(query),
    prisma.workbookSale.findMany(query),
    prisma.refund.findMany(query),
    prisma.expense.findMany(query),
    prisma.workbookTeacherPayment.findMany(query),
    prisma.settlement.findMany(query),
    prisma.settlementClaim.findMany(query),
    prisma.sessionAttendee.findMany(query),
    prisma.session.findMany(query),
    prisma.workbookStockMovement.findMany(query),
  ]);
  const without = (rows: readonly object[]) =>
    rows.map((row) => Object.fromEntries(Object.entries(row).filter(([key]) => !MOVES.has(key))));
  const parts = await prisma.settlementPart.groupBy({ by: ["settlementId"], where: { centerId }, _sum: { amount: true }, orderBy: { settlementId: "asc" } });
  return json([payments, sales, refunds, expenses, payouts].map(without).concat([settlements, claims, attendees, sessions, stock, parts]));
}

/** A workbook with 20 copies: 50 EGP, the branch keeps a fifth. */
async function workbook(prisma: PrismaClient, w: MoneyWorld): Promise<string> {
  const { centerId, actorId } = w;
  const book = await run(prisma, (tx) =>
    createWorkbook(tx, { centerId, teacherId: w.teacher.user.id, classGroupId: null, title: "BUG1B book", price: 5_000, centerShareType: "PERCENTAGE", centerShareValue: 20, actorUserId: actorId }),
  );
  await run(prisma, (tx) => recordStockMovement(tx, { centerId, workbookId: book.workbookId, kind: "RECEIVED", quantity: 20, note: null, actorUserId: actorId }));
  return book.workbookId;
}

// ── check:session-lifecycle ─────────────────────────────────────────────────

/**
 * OLD -> NEW (listed, BUG1B): "a closed session refuses every change to its
 * payments and sales" -> "every change except the method".
 */
export function methodAfterCloseCases(prisma: PrismaClient, check: Check): Promise<void> {
  return withCleanup(prisma, "BUG1B — each kind of money, before and after its session is closed", async () => {
    const w = await moneyWorld(prisma, "close");
    const { centerId, actorId, cash, instapay, vodafone, sessions } = w;
    const correct = corrector(prisma, w);
    const day = casesAt(DAYS[0], 12);
    const paid = await w.paysOn(0, cash.id);
    const given = await w.paysOn(0, cash.id);
    const refunded = await run(prisma, (tx) => refundPayment(tx, centerId, given.id, "Left", actorId, { now: day, paymentMethodId: cash.id }));
    const workbookId = await workbook(prisma, w);
    const sold = await run(prisma, (tx) =>
      sellWorkbook(tx, { centerId, workbookId, quantity: 2, paymentMethodId: cash.id, buyer: { kind: "student", studentProfileId: paid.studentProfileId! }, sessionId: sessions[0].id, actorUserId: actorId, now: day }),
    );
    const spent = await run(prisma, (tx) =>
      recordExpense(tx, { centerId, categoryId: null, amount: 4_000, date: dayMarker(DAYS[0]), note: "Paper", actorUserId: actorId, mutationId: randomUUID(), paymentMethodId: cash.id }),
    );
    const payout = await run(prisma, (tx) =>
      payWorkbookTeacher(tx, { centerId, workbookId, kind: "ADVANCE", amount: 3_000, note: null, actorUserId: actorId, mutationId: randomUUID(), paymentMethodId: cash.id }),
    );
    const rows: [MoneyRowKind, string, number][] = [
      ["payment", paid.id, 12_000],
      ["payment", given.id, 12_000],
      ["workbookSale", sold.sale.id, 10_000],
      ["refund", refunded.refund.id, 12_000],
      ["expense", spent.expenseId, 4_000],
      ["workbookTeacherPayment", payout.paymentId, 3_000],
    ];

    const open = await allButTheMethod(prisma, centerId);
    const before = await Promise.all(rows.map(([kind, id]) => correct(kind, id, instapay.id)));
    const methods = async () => (await Promise.all(rows.map(([kind, id]) => now(prisma, centerId, kind, id)))).join(", ");
    check(
      "Open session: a payment, a refunded payment, a workbook sale, a refund, an expense and a workbook payout each take the right method",
      before.every((result) => result.ok) && (await methods()) === rows.map(([, , amount]) => `InstaPay ${amount}`).join(", "),
      json([before.map(errorOf), await methods()]),
    );
    check("…and every amount, share, discount, date, person, state and mark is what it was", (await allButTheMethod(prisma, centerId)) === open);

    const closed = await closeSession(prisma, centerId, sessions[0].id, { closedBy: actorId, now: casesAt(DAYS[0], 14) });
    const atClose = await allButTheMethod(prisma, centerId);
    const others = [
      await prisma.$transaction((tx) => voidPayment(tx, centerId, paid.id, "Mistake", actorId, { now: casesAt(DAYS[0], 15) })),
      await prisma.$transaction((tx) => refundPayment(tx, centerId, paid.id, "Left", actorId, { now: casesAt(DAYS[0], 15), paymentMethodId: cash.id })),
    ];
    check(
      "Closed session: a payment's void and its refund are refused as before (sessionClosed)",
      closed.ok && others.every((result) => errorOf(result) === "sessionClosed") && (await allButTheMethod(prisma, centerId)) === atClose,
      json(others.map(errorOf)),
    );
    const after = await Promise.all(rows.map(([kind, id]) => correct(kind, id, vodafone.id, { seen: 1 })));
    check(
      "…but each of the six still takes the right method",
      after.every((result) => result.ok) && (await methods()) === rows.map(([, , amount]) => `Vodafone Cash ${amount}`).join(", "),
      json([after.map(errorOf), await methods()]),
    );

    // The teacher is paid only once the session is closed.
    const pay = await run(prisma, (tx) => payTeacherForSession(tx, centerId, sessions[0].id, actorId, { now: LATER, paidWith: [{ paymentMethodId: cash.id, amount: null }] }));
    const settled = await allButTheMethod(prisma, centerId);
    const teacher = await correct("settlement", pay.settlement.id, instapay.id);
    const again = await correct("payment", paid.id, cash.id, { seen: 2 });
    check(
      "After the teacher is paid too: their pay, and a payment that pay counts, both take the right method",
      teacher.ok && again.ok && (await now(prisma, centerId, "settlement", pay.settlement.id)) === `InstaPay ${pay.settlement.totalAmount}` && (await now(prisma, centerId, "payment", paid.id)) === "Cash 12000",
      json([errorOf(teacher), errorOf(again)]),
    );
    check("…with the settlement, its claims and every amount as they were", (await allButTheMethod(prisma, centerId)) === settled);
    const history = await methodCorrectionsOf(prisma, centerId, "payment", [paid.id]);
    check(
      "What the row said first stays readable for good, beside each change, who made it and why",
      story(history.get(paid.id)) === "Cash 12000 -> InstaPay 12000; InstaPay 12000 -> Vodafone Cash 12000; Vodafone Cash 12000 -> Cash 12000" &&
        history.get(paid.id)!.every((row) => row.reason === REASON && row.by?.lastName === w.desk.membership.lastName && !Number.isNaN(Date.parse(row.at))),
      json(history.get(paid.id)),
    );
  });
}

// ── check:payments ──────────────────────────────────────────────────────────

/** What is refused, two people at once, the same form twice, a new cut, and what the database refuses by itself. */
export function correctPaymentCases(prisma: PrismaClient, check: Check): Promise<void> {
  return withCleanup(prisma, "BUG1B — correcting a payment's method", async () => {
    const w = await moneyWorld(prisma, "correct");
    const other = await moneyWorld(prisma, "correct2");
    const { centerId, actorId, cash, instapay, vodafone, sessions } = w;
    const correct = corrector(prisma, w);
    const row = await w.paysOn(0, cash.id);
    const theirs = await other.paysOn(0, other.cash.id);
    const count = () => prisma.methodCorrection.count({ where: { centerId } });
    const method = () => now(prisma, centerId, "payment", row.id);

    // ── Refused ──
    const mistake = await w.paysOn(0, cash.id);
    await run(prisma, (tx) => voidPayment(tx, centerId, mistake.id, "Mistake", actorId, { now: mistake.now }));
    await setPaymentMethodActive(prisma, centerId, vodafone.id, false);
    const start = await allButTheMethod(prisma, centerId);
    const refused: [string, Awaited<ReturnType<typeof correct>>, string][] = [
      ["a voided row", await correct("payment", mistake.id, instapay.id), "voided"],
      ["another branch's row", await correct("payment", theirs.id, instapay.id), "notFound"],
      ["another branch's method", await correct("payment", row.id, other.instapay.id), "invalidMethod"],
      ["an inactive method", await correct("payment", row.id, vodafone.id), "invalidMethod"],
      ["a method that does not exist", await correct("payment", row.id, "no-such-method"), "invalidMethod"],
      ["the method it already has", await correct("payment", row.id, cash.id), "sameMethod"],
      ["no reason", await correct("payment", row.id, instapay.id, { reason: "   " }), "reasonRequired"],
      ["a reason of 201 letters", await correct("payment", row.id, instapay.id, { reason: "x".repeat(201) }), "reasonRequired"],
      ["two methods on a student's payment", await correct("payment", row.id, [[cash.id, 6_000], [instapay.id, 6_000]]), "invalidParts"],
      ["an amount one piastre off", await correct("payment", row.id, [[instapay.id, 11_999]]), "partsMismatch"],
      ["a row older than the branch's data window", await correct("payment", row.id, instapay.id, { visibleFrom: dayMarker(DAYS[1]) }), "notFound"],
      ["a refund asked for by a payment's id", await correct("refund", row.id, instapay.id), "notFound"],
    ];
    const wrong = refused.filter(([, result, error]) => errorOf(result) !== error);
    check(`Refused, and nothing is written: ${refused.map(([what]) => what).join(", ")}`, wrong.length === 0 && (await count()) === 0 && (await method()) === "Cash 12000" && (await allButTheMethod(prisma, centerId)) === start, json(wrong));

    // ── The same form twice ──
    const form = randomUUID();
    const sent = await Promise.all(Array.from({ length: 4 }, () => correct("payment", row.id, instapay.id, { formId: form })));
    const late = await correct("payment", row.id, instapay.id, { formId: form });
    check(
      "The same form sent four times at one moment, and once more later, corrects once and always answers yes",
      sent.every((result) => result.ok) && sent.filter((result) => result.ok && !result.already).length === 1 && late.ok && late.already && (await count()) === 1 && (await method()) === "InstaPay 12000",
      json([sent.map(errorOf), await count()]),
    );
    const second = await w.paysOn(0, cash.id);
    const reused = [
      await correct("payment", row.id, cash.id, { formId: form, seen: 1 }),
      await correct("payment", row.id, instapay.id, { formId: form, reason: "Another reason" }),
      await correct("payment", second.id, instapay.id, { formId: form }),
      await corrector(prisma, other)("payment", theirs.id, other.instapay.id, { formId: form }),
    ];
    check("That form's number with another method, reason, row or branch is refused (formAlreadyUsed)", reused.every((result) => errorOf(result) === "formAlreadyUsed") && (await count()) === 1, json(reused.map(errorOf)));

    // ── Two people at one moment ──
    await setPaymentMethodActive(prisma, centerId, vodafone.id, true);
    const race = await Promise.all([correct("payment", row.id, cash.id, { seen: 1 }), correct("payment", row.id, vodafone.id, { seen: 1 })]);
    const [won, lost] = [race.find((result) => result.ok), race.find((result) => !result.ok)];
    const stands = await method();
    check(
      "Two people correct one row at the same moment: one is written, the other is refused and told the method it has now",
      won !== undefined && lost !== undefined && !lost.ok && lost.error === "changedMeanwhile" && shown(lost.now ?? []) === stands && stands !== "InstaPay 12000" && (await count()) === 2,
      json([race.map(errorOf), stands]),
    );
    check(
      "…and the form shows it: the words of the refusal come with the current method, and no id",
      lost !== undefined && json(methodCorrectionState(lost)) === json({ error: "changedMeanwhile", now: [{ methodLabelSnapshot: stands.replace(" 12000", ""), amount: 12_000 }] }),
      json(lost && methodCorrectionState(lost)),
    );
    const voiding = await w.paysOn(0, cash.id);
    const crossed = await Promise.all([
      correct("payment", voiding.id, instapay.id),
      prisma.$transaction((tx) => voidPayment(tx, centerId, voiding.id, "Mistake", actorId, { now: voiding.now }), TRANSACTION),
    ]);
    const voidedNow = await prisma.payment.findUniqueOrThrow({ where: { id: voiding.id } });
    check(
      "A void at the same moment always goes through; the correction is made before it or refused after it",
      crossed[1].ok && voidedNow.voided && voidedNow.amount === 12_000 && (crossed[0].ok ? voidedNow.methodLabelSnapshot === "InstaPay" : crossed[0].error === "voided" && voidedNow.methodLabelSnapshot === "Cash"),
      json(crossed.map(errorOf)),
    );

    // ── The receipt and the audit ──
    const student = (await sessionReceiptStudents(prisma, centerId, sessions[0].id, false)).find((line) => line.methodCorrected);
    check("The session's receipt shows the method it has now, marked as corrected, and only on that student", student?.method === stands.replace(" 12000", "") && (await sessionReceiptStudents(prisma, centerId, sessions[0].id, false)).filter((line) => line.methodCorrected).length === 1);
    const audits = await prisma.auditLog.findMany({ where: { centerId, action: "payment.method.correct" }, orderBy: { createdAt: "asc" } });
    const first = audits[0];
    const correction = await prisma.methodCorrection.findFirstOrThrow({ where: { centerId, paymentId: row.id, number: 1 } });
    check(
      "One audit row per correction, on the record, with ids and amounts only: no reason, no method's name",
      audits.length === (await count()) && first.entityType === "Payment" && first.entityId === row.id && first.actorUserId === actorId &&
        sorted(first.before) === sorted({ parts: [{ paymentMethodId: cash.id, amount: 12_000 }] }) &&
        sorted(first.after) === sorted({ correctionId: correction.id, number: 1, amount: 12_000, sessionId: sessions[0].id, parts: [{ paymentMethodId: instapay.id, amount: 12_000 }] }) &&
        !new RegExp(`${REASON}|Cash|InstaPay|Label`, "i").test(json(audits)),
      json(first),
    );
    await renamePaymentMethod(prisma, centerId, instapay.id, "InstaPay (new phone)");
    check("Renaming a method later changes no line of the history", story((await methodCorrectionsOf(prisma, centerId, "payment", [row.id])).get(row.id)).startsWith("Cash 12000 -> InstaPay 12000; InstaPay 12000 -> "));

    // ── AA6: a new cut voids the payment and records it again ──
    const cutRow = await w.paysOn(1, cash.id);
    const untouched = await w.paysOn(1, cash.id);
    await correct("payment", cutRow.id, vodafone.id);
    await correct("payment", cutRow.id, instapay.id, { seen: 1, reason: "It was InstaPay after all" });
    const collected = await sessionReceiptTotals(prisma, centerId, sessions[1].id);
    const cut = await changeSessionHours(
      prisma, { centerId, actorUserId: actorId, mayVoidPayments: true }, sessions[1].id,
      { startTime: "11:00", endTime: "13:00", cut: { type: "FIXED", value: 4_000 } }, { confirmConflicts: false, locale: "en", now: casesAt(DAYS[1], 12, 30) },
    );
    const standing = await prisma.payment.findMany({ where: { centerId, sessionId: sessions[1].id, voided: false }, orderBy: { recordedAt: "asc" } });
    const again = standing.find((payment) => payment.sessionAttendeeId === cutRow.sessionAttendeeId)!;
    const plain = standing.find((payment) => payment.sessionAttendeeId === untouched.sessionAttendeeId)!;
    const both = await methodCorrectionsOf(prisma, centerId, "payment", [cutRow.id, again.id, plain.id]);
    const told = (id: string) => json((both.get(id) ?? []).map(({ from, to, by, at, reason }) => ({ from, to, by, at, reason })));
    check(
      "A session's new cut keeps a corrected payment's method and its whole history, on the new row and on the voided one",
      cut.ok && standing.length === 2 && again.id !== cutRow.id && again.centerShareSnapshot === 4_000 && again.paymentMethodId === instapay.id &&
        both.get(again.id)?.length === 2 && told(again.id) === told(cutRow.id) && both.get(plain.id) === undefined && plain.methodLabelSnapshot === "Cash",
      json([errorOf(cut), told(again.id)]),
    );
    const collectedAfter = await sessionReceiptTotals(prisma, centerId, sessions[1].id);
    check("…and the session collected the same", collectedAfter.collected === collected.collected && collectedAfter.paidCount === collected.paidCount);

    // ── The database itself ──
    const target = { centerId, paymentId: row.id, reason: "By hand", correctedBy: actorId };
    const part = (correctionId: string, paymentMethodId: string, more: Partial<Prisma.MethodCorrectionPartUncheckedCreateInput> = {}) =>
      ({ centerId, correctionId, side: "NEW" as const, paymentMethodId, methodLabelSnapshot: "By hand", amount: 12_000, position: 0, ...more });
    const steady = await allButTheMethod(prisma, centerId);
    const byHand = { paymentMethodId: cash.id, methodLabelSnapshot: "By hand" };
    const guards: [string, string][] = [
      ["a method changed with no correction", await refusal(prisma, (tx) => tx.payment.update({ where: { id: second.id }, data: { paymentMethodId: instapay.id, methodLabelSnapshot: "InstaPay" } }))],
      ["only the method's name", await refusal(prisma, (tx) => tx.payment.update({ where: { id: second.id }, data: { methodLabelSnapshot: "InstaPay" } }))],
      ["a method its last correction does not say", await refusal(prisma, (tx) => tx.payment.update({ where: { id: row.id }, data: byHand }))],
      ["a correction that is not made on the row", await refusal(prisma, async (tx) => {
        const made = await tx.methodCorrection.create({ data: { ...target, number: 3 } });
        await tx.methodCorrectionPart.create({ data: part(made.id, cash.id) });
      })],
      ["a correction with no new method", await refusal(prisma, (tx) => tx.methodCorrection.create({ data: { ...target, number: 3 } }))],
      ["a number out of order", await refusal(prisma, async (tx) => {
        const made = await tx.methodCorrection.create({ data: { ...target, number: 9 } });
        await tx.methodCorrectionPart.create({ data: part(made.id, cash.id) });
        await tx.payment.update({ where: { id: row.id }, data: byHand });
      })],
      ["one piastre less than the row", await refusal(prisma, async (tx) => {
        const made = await tx.methodCorrection.create({ data: { ...target, number: 3 } });
        await tx.methodCorrectionPart.create({ data: part(made.id, cash.id, { amount: 11_999 }) });
        await tx.payment.update({ where: { id: row.id }, data: byHand });
      })],
      ["an old method typed by hand", await refusal(prisma, (tx) => tx.methodCorrectionPart.create({ data: part(correction.id, vodafone.id, { side: "OLD" }) }))],
      ["another branch's method", await refusal(prisma, async (tx) => {
        const made = await tx.methodCorrection.create({ data: { ...target, number: 3 } });
        await tx.methodCorrectionPart.create({ data: part(made.id, other.cash.id) });
        await tx.payment.update({ where: { id: row.id }, data: { ...byHand, paymentMethodId: other.cash.id } });
      })],
      ["a correction of nothing", await refusal(prisma, (tx) => tx.methodCorrection.create({ data: { ...target, paymentId: null, number: 1 } }))],
      ["an empty reason", await refusal(prisma, (tx) => tx.methodCorrection.create({ data: { ...target, reason: "  ", number: 3 } }))],
      ["a correction changed", await refusal(prisma, (tx) => tx.methodCorrection.update({ where: { id: correction.id }, data: { reason: "Rewritten" } }))],
      ["a correction deleted", await refusal(prisma, (tx) => tx.methodCorrection.delete({ where: { id: correction.id } }))],
      ["a line of it changed", await refusal(prisma, (tx) => tx.methodCorrectionPart.updateMany({ where: { correctionId: correction.id }, data: { methodLabelSnapshot: "Rewritten" } }))],
      ["a line of it deleted", await refusal(prisma, (tx) => tx.methodCorrectionPart.deleteMany({ where: { correctionId: correction.id } }))],
      ["an amount", await refusal(prisma, (tx) => tx.payment.update({ where: { id: row.id }, data: { amount: 11_999 } }))],
      ["the shares, even with the same sum", await refusal(prisma, (tx) => tx.payment.update({ where: { id: row.id }, data: { centerShareSnapshot: { increment: 1 }, teacherShareSnapshot: { decrement: 1 } } }))],
    ];
    const taken = guards.filter(([, message]) => message === "").map(([what]) => what);
    check(`The database refuses by itself: ${guards.map(([what]) => what).join(", ")}`, taken.length === 0 && (await method()) === stands && (await allButTheMethod(prisma, centerId)) === steady, taken.join(", "));

    // ── The form ──
    const good = { locale: "en", kind: "payment", id: row.id, seen: "2", mutationId: randomUUID(), paidWith: paidWithValue([{ method: cash.id, amount: null }]), reason: " Typo " };
    const parsed = methodCorrectionSchema.safeParse(good);
    const answers = [{ reason: " " }, { paidWith: "[]" }, { kind: "session" }, { seen: "x" }].map((change) => {
      const result = methodCorrectionSchema.safeParse({ ...good, ...change });
      return result.success ? "accepted" : json(methodCorrectionState(result.error));
    });
    check(
      "The form: a reason and a method are required, each refused at its own field; another kind of record is \"not found\"",
      parsed.success && parsed.data.reason === "Typo" && parsed.data.seen === 2 &&
        answers.join() === '{"fieldErrors":{"reason":"reasonRequired"}},{"fieldErrors":{"paidWith":"methodRequired"}},{"error":"notFound"},{"error":"formOutdated"}',
      answers.join(),
    );
  });
}

// ── check:settlements ───────────────────────────────────────────────────────

/**
 * OLD -> NEW (listed, BUG1B): "a paid settlement's parts are final" -> "its
 * amount, sessions and claims are final; its method can be corrected, with a
 * correction row".
 */
export function correctSettlementCases(prisma: PrismaClient, check: Check): Promise<void> {
  return withCleanup(prisma, "BUG1B — correcting how a teacher was paid", async () => {
    const w = await moneyWorld(prisma, "teach");
    const { centerId, actorId, cash, instapay, vodafone, sessions } = w;
    const correct = corrector(prisma, w);
    for (const day of [0, 0, 0, 1, 2]) await w.paysOn(day, cash.id);
    const pay = (session: number, paidWith?: PaidWithInput[]) => run(prisma, (tx) => payTeacherForSession(tx, centerId, sessions[session].id, actorId, { now: LATER, paidWith }));
    // Three students at 90 for the teacher: 270 EGP, in two methods.
    const { settlement } = await pay(0, [{ paymentMethodId: cash.id, amount: 10_000 }, { paymentMethodId: instapay.id, amount: 17_000 }]);
    const parts = (id = settlement.id) => now(prisma, centerId, "settlement", id);
    const start = await allButTheMethod(prisma, centerId);

    const off = [
      await correct("settlement", settlement.id, [[cash.id, 10_000], [vodafone.id, 16_999]]),
      await correct("settlement", settlement.id, [[cash.id, 10_000], [vodafone.id, 17_001]]),
      await correct("settlement", settlement.id, [[cash.id, 26_999]]),
    ];
    check("New parts one piastre short or over are refused (partsMismatch), and the old ones stand", off.every((result) => errorOf(result) === "partsMismatch") && (await parts()) === "Cash 10000 + InstaPay 17000" && (await prisma.methodCorrection.count({ where: { centerId } })) === 0, json(off.map(errorOf)));
    const bad = [
      await correct("settlement", settlement.id, [[cash.id, 13_500], [cash.id, 13_500]]),
      await correct("settlement", settlement.id, [[cash.id, 27_000], [instapay.id, 0]]),
      await correct("settlement", settlement.id, [[instapay.id, 17_000], [cash.id, 10_000]]),
    ];
    check("BUG1's rules hold: a method twice and a part of 0 are refused, and the same parts in another order are no change", bad.map(errorOf).join() === "invalidParts,invalidParts,sameMethod", json(bad.map(errorOf)));

    const one = await correct("settlement", settlement.id, instapay.id);
    const single = await parts();
    const back = await correct("settlement", settlement.id, [[cash.id, 10_000], [instapay.id, 17_000]], { seen: 1 });
    check("A split teacher pay becomes one method, and a split again", one.ok && single === "InstaPay 27000" && back.ok && (await parts()) === "Cash 10000 + InstaPay 17000", json([errorOf(one), single, errorOf(back)]));
    const moved = await correct("settlement", settlement.id, [[cash.id, 10_001], [instapay.id, 16_999]], { seen: 2 });
    check("One piastre moved from one method to the other is a correction like any other", moved.ok && (await parts()) === "Cash 10001 + InstaPay 16999");
    check("Through all three, the settlement, its total, its date, who paid it and its claims are untouched", (await allButTheMethod(prisma, centerId)) === start);
    const history = (await methodCorrectionsOf(prisma, centerId, "settlement", [settlement.id])).get(settlement.id);
    check(
      "The history keeps every split, oldest first",
      story(history) === "Cash 10000 + InstaPay 17000 -> InstaPay 27000; InstaPay 27000 -> Cash 10000 + InstaPay 17000; Cash 10000 + InstaPay 17000 -> Cash 10001 + InstaPay 16999",
      story(history),
    );

    // ── The board and the slip ──
    const board = async (session: number) => {
      const row = await prisma.session.findFirstOrThrow({ where: { centerId, id: sessions[session].id }, select: boardSessionSelect(centerId) });
      return { view: (await settlementBoardRows(prisma, centerId, [row]))[0], slip: await settlementSlip(prisma, centerId, row) };
    };
    const old = await pay(1);
    const [first, unrecorded] = [await board(0), await board(1)];
    check(
      "The day's list and the slip (the teacher's too) show the parts now; only a corrected slip says so",
      shown(first.view.settlement?.parts ?? []) === "Cash 10001 + InstaPay 16999" && shown(first.slip?.settlement.parts ?? []) === "Cash 10001 + InstaPay 16999" &&
        first.slip?.methodCorrected === true && unrecorded.slip?.methodCorrected === false,
    );

    // ── "Not recorded" ──
    const given = await correct("settlement", old.settlement.id, [[cash.id, 4_000], [vodafone.id, 5_000]]);
    check(
      "A payout that says \"Not recorded\" is given its method the same way, and its history says what it was",
      unrecorded.view.settlement?.parts.length === 0 && given.ok && (await parts(old.settlement.id)) === "Cash 4000 + Vodafone Cash 5000" &&
        story((await methodCorrectionsOf(prisma, centerId, "settlement", [old.settlement.id])).get(old.settlement.id)) === "Not recorded -> Cash 4000 + Vodafone Cash 5000",
      json(errorOf(given)),
    );
    const period = await prisma.settlement.create({
      data: { centerId, teacherId: w.teacher.user.id, periodFrom: dayMarker(DAYS[0]), periodTo: dayMarker(DAYS[1]), createdBy: actorId, status: "PAID", totalAmount: 5_000, paidBy: actorId, paidAt: LATER },
    });
    const legacy = await correct("settlement", period.id, cash.id);
    check("…an old settlement for a period too", legacy.ok && (await parts(period.id)) === "Cash 5000", json(errorOf(legacy)));

    // ── Not paid yet, and two people at once ──
    const draft = await run(prisma, (tx) => createSessionSettlement(tx, centerId, sessions[2].id, actorId, { now: LATER }));
    const notPaid = [await correct("settlement", draft.settlement.id, cash.id)];
    await prisma.$transaction((tx) => approveSettlement(tx, centerId, draft.settlement.id, { userId: actorId, isOwner: true }));
    notPaid.push(await correct("settlement", draft.settlement.id, cash.id));
    check("A settlement that is not paid yet has no method to correct (notPaid)", notPaid.every((result) => errorOf(result) === "notPaid"), json(notPaid.map(errorOf)));
    const race = await Promise.all([correct("settlement", settlement.id, cash.id, { seen: 3 }), correct("settlement", settlement.id, vodafone.id, { seen: 3 })]);
    const lost = race.find((result) => !result.ok);
    check("Two people at one moment: one change, and the other is told how it is paid now", race.filter((result) => result.ok).length === 1 && lost !== undefined && !lost.ok && lost.error === "changedMeanwhile" && shown(lost.now ?? []) === (await parts()), json(race.map(errorOf)));

    // ── The database itself ──
    const stands = await parts();
    const steady = await allButTheMethod(prisma, centerId);
    const claim = await prisma.settlementClaim.findFirstOrThrow({ where: { centerId, settlementId: settlement.id } });
    const replace = async (tx: Prisma.TransactionClient, amount: number) => {
      await tx.settlementPart.deleteMany({ where: { settlementId: settlement.id } });
      await tx.settlementPart.create({ data: { centerId, settlementId: settlement.id, paymentMethodId: instapay.id, methodLabelSnapshot: "InstaPay", amount, position: 0 } });
    };
    const guards: [string, string][] = [
      ["parts replaced with no correction", await refusal(prisma, (tx) => replace(tx, 27_000))],
      ["parts deleted", await refusal(prisma, (tx) => tx.settlementPart.deleteMany({ where: { settlementId: settlement.id } }))],
      ["a paid settlement's total", await refusal(prisma, (tx) => tx.settlement.update({ where: { id: settlement.id }, data: { totalAmount: 26_999 } }))],
      ["its status", await refusal(prisma, (tx) => tx.settlement.update({ where: { id: settlement.id }, data: { status: "APPROVED" } }))],
      ["who paid it", await refusal(prisma, (tx) => tx.settlement.update({ where: { id: settlement.id }, data: { paidBy: w.teacher.user.id } }))],
      ["a claim's share", await refusal(prisma, (tx) => tx.settlementClaim.update({ where: { id: claim.id }, data: { teacherShare: { increment: 1 } } }))],
      ["a correction one piastre off", await refusal(prisma, async (tx) => {
        const made = await tx.methodCorrection.create({ data: { centerId, settlementId: settlement.id, number: 5, reason: "By hand", correctedBy: actorId } });
        await tx.methodCorrectionPart.create({ data: { centerId, correctionId: made.id, side: "NEW", paymentMethodId: instapay.id, methodLabelSnapshot: "InstaPay", amount: 26_999, position: 0 } });
        await replace(tx, 26_999);
      })],
    ];
    const taken = guards.filter(([, message]) => message === "").map(([what]) => what);
    check(`The database refuses by itself: ${guards.map(([what]) => what).join(", ")}`, taken.length === 0 && (await parts()) === stands && (await allButTheMethod(prisma, centerId)) === steady, taken.join(", "));
  });
}

// ── check:payment-methods ───────────────────────────────────────────────────

/** Refunds, expenses and workbook payouts, with and without a method; and a method that is only in the history. */
export function correctMoneyOutCases(prisma: PrismaClient, check: Check): Promise<void> {
  return withCleanup(prisma, "BUG1B — correcting how money went out", async () => {
    const w = await moneyWorld(prisma, "outfix");
    const { centerId, actorId, cash, instapay } = w;
    const correct = corrector(prisma, w);
    const workbookId = await workbook(prisma, w);
    const make: Record<"refund" | "expense" | "workbookTeacherPayment", (paymentMethodId?: string) => Promise<string>> = {
      refund: async (paymentMethodId) => {
        const paid = await w.paysOn(0, instapay.id);
        return (await run(prisma, (tx) => refundPayment(tx, centerId, paid.id, "Left", actorId, { now: paid.now, paymentMethodId }))).refund.id;
      },
      expense: async (paymentMethodId) =>
        (await run(prisma, (tx) => recordExpense(tx, { centerId, categoryId: null, amount: 700, date: dayMarker(DAYS[0]), note: "Tea", actorUserId: actorId, mutationId: randomUUID(), paymentMethodId }))).expenseId,
      workbookTeacherPayment: async (paymentMethodId) =>
        (await run(prisma, (tx) => payWorkbookTeacher(tx, { centerId, workbookId, kind: "ADVANCE", amount: 900, note: null, actorUserId: actorId, mutationId: randomUUID(), paymentMethodId }))).paymentId,
    };
    for (const kind of ["refund", "expense", "workbookTeacherPayment"] as const) {
      const [recorded, old] = [await make[kind](cash.id), await make[kind]()];
      const start = await allButTheMethod(prisma, centerId);
      const was = [await now(prisma, centerId, kind, recorded), await now(prisma, centerId, kind, old)];
      const fixed = [await correct(kind, recorded, instapay.id), await correct(kind, old, cash.id)];
      const amount = was[0].replace("Cash ", "");
      const corrections = await methodCorrectionsOf(prisma, centerId, kind, [recorded, old]);
      check(
        `${kind}: Cash becomes InstaPay, "Not recorded" becomes Cash, each with its line, and no amount moves`,
        fixed.every((result) => result.ok) && was[1] === "Not recorded" && (await now(prisma, centerId, kind, recorded)) === `InstaPay ${amount}` && (await now(prisma, centerId, kind, old)) === `Cash ${amount}` &&
          story(corrections.get(recorded)) === `Cash ${amount} -> InstaPay ${amount}` && story(corrections.get(old)) === `Not recorded -> Cash ${amount}` && (await allButTheMethod(prisma, centerId)) === start,
        json([fixed.map(errorOf), was]),
      );
    }
    const guards: [string, string][] = [];
    for (const [table, id] of [["refund", await make.refund(cash.id)], ["expense", await make.expense(cash.id)], ["workbookTeacherPayment", await make.workbookTeacherPayment(cash.id)]] as const) {
      const update = (data: { amount?: { increment: number }; paymentMethodId?: string; methodLabelSnapshot?: string }) =>
        refusal(prisma, (tx) => (table === "refund" ? tx.refund.update({ where: { id }, data }) : table === "expense" ? tx.expense.update({ where: { id }, data }) : tx.workbookTeacherPayment.update({ where: { id }, data })));
      guards.push([`${table} amount`, await update({ amount: { increment: 1 } })], [`${table} method`, await update({ paymentMethodId: instapay.id, methodLabelSnapshot: "InstaPay" })]);
    }
    check("The database refuses a refund's, an expense's and a payout's amount changed, and their method with no correction", guards.every(([, message]) => message !== ""), json(guards));

    const voided = await make.expense(cash.id);
    await prisma.expense.update({ where: { id: voided }, data: { voided: true, voidedAt: LATER, voidedBy: actorId, voidReason: "Twice" } });
    check("A voided expense keeps the method it had (voided)", errorOf(await correct("expense", voided, instapay.id)) === "voided");

    // ── A method only the history names ──
    const mistaken = await prisma.centerPaymentMethod.create({ data: { centerId, name: "Card" } });
    const row = await make.expense(mistaken.id);
    await correct("expense", row, cash.id);
    const deleted = await deletePaymentMethod(prisma, centerId, mistaken.id);
    check(
      "A method that is left only in the history is deactivated, never deleted, and the line still names it",
      deleted.ok && deleted.outcome === "deactivated" && story((await methodCorrectionsOf(prisma, centerId, "expense", [row])).get(row)) === "Card 700 -> Cash 700",
      json(deleted),
    );
    check("…and once inactive it cannot be chosen again", errorOf(await correct("expense", row, mistaken.id, { seen: 1 })) === "invalidMethod");
  });
}

// ── check:workbooks ─────────────────────────────────────────────────────────

/** A sale at the desk and one at a session: the method moves, the stock and the teacher's part do not. */
export function correctSaleCases(prisma: PrismaClient, check: Check): Promise<void> {
  return withCleanup(prisma, "BUG1B — correcting a sale's payment method", async () => {
    const w = await moneyWorld(prisma, "sale");
    const { centerId, actorId, cash, instapay, sessions } = w;
    const correct = corrector(prisma, w);
    const workbookId = await workbook(prisma, w);
    const student = await w.paysOn(0, cash.id);
    const day = casesAt(DAYS[0], 12);
    const sell = (buyer: Parameters<typeof sellWorkbook>[1]["buyer"], sessionId: string | null) =>
      run(prisma, (tx) => sellWorkbook(tx, { centerId, workbookId, quantity: 3, paymentMethodId: cash.id, buyer, sessionId, actorUserId: actorId, now: day }));
    const [desk, atSession, mistake] = [
      await sell({ kind: "walkIn", name: "Walk in" }, null),
      await sell({ kind: "student", studentProfileId: student.studentProfileId! }, sessions[0].id),
      await sell({ kind: "walkIn", name: null }, null),
    ];
    await run(prisma, (tx) => voidWorkbookSale(tx, { centerId, saleId: mistake.sale.id, reason: "Mistake", actorUserId: actorId }));
    const totals = () => workbookSalesTotals(prisma, centerId, ALL, TZ).then(json);
    const [start, sums] = [await allButTheMethod(prisma, centerId), await totals()];
    const fixed = [await correct("workbookSale", desk.sale.id, instapay.id), await correct("workbookSale", atSession.sale.id, instapay.id)];
    check(
      "A walk-in's sale and a session's sale each take the right method; the copies, the stock, the shares and the workbook's totals are the same",
      fixed.every((result) => result.ok) && (await now(prisma, centerId, "workbookSale", desk.sale.id)) === "InstaPay 15000" && (await now(prisma, centerId, "workbookSale", atSession.sale.id)) === "InstaPay 15000" &&
        (await allButTheMethod(prisma, centerId)) === start && (await totals()) === sums,
      json(fixed.map(errorOf)),
    );
    check("Its receipt says \"Corrected\"; one never corrected does not", (await wasMethodCorrected(prisma, centerId, "workbookSale", desk.sale.id)) && !(await wasMethodCorrected(prisma, centerId, "workbookSale", mistake.sale.id)));
    check("A voided sale keeps the method it had (voided)", errorOf(await correct("workbookSale", mistake.sale.id, instapay.id)) === "voided");
    const guards = [
      await refusal(prisma, (tx) => tx.workbookSale.update({ where: { id: desk.sale.id }, data: { quantity: 2 } })),
      await refusal(prisma, (tx) => tx.workbookSale.update({ where: { id: desk.sale.id }, data: { amount: 14_999 } })),
      await refusal(prisma, (tx) => tx.workbookSale.update({ where: { id: desk.sale.id }, data: { paymentMethodId: cash.id, methodLabelSnapshot: "Cash" } })),
    ];
    check("The database refuses a sale's copies or amount changed, and its method with no correction", guards.every((message) => message !== ""), json(guards));
    const later = await run(prisma, (tx) => voidWorkbookSale(tx, { centerId, saleId: desk.sale.id, reason: "Returned", actorUserId: actorId }));
    check("A corrected sale can still be voided, and its history stays", later.ok && story((await methodCorrectionsOf(prisma, centerId, "workbookSale", [desk.sale.id])).get(desk.sale.id)) === "Cash 15000 -> InstaPay 15000");
  });
}

// ── check:analytics ─────────────────────────────────────────────────────────

/** One correction of each kind on BUG1's two days of money. Returns what the two owner's readers are compared with. */
async function correctedHistory(prisma: PrismaClient, tag: string) {
  const w = await moneyHistory(prisma, tag);
  const { centerId, actorId, cash, instapay, sessions } = w;
  const correct = corrector(prisma, w);
  const row = {
    payment: await prisma.payment.findFirstOrThrow({ where: { centerId, sessionId: sessions[0].id, voided: false, refunded: false, methodLabelSnapshot: "Cash" }, orderBy: { id: "asc" } }),
    voided: await prisma.payment.findFirstOrThrow({ where: { centerId, voided: true } }),
    sale: await prisma.workbookSale.findFirstOrThrow({ where: { centerId, voided: false, quantity: 3 } }),
    split: await prisma.settlement.findFirstOrThrow({ where: { centerId, sessionId: sessions[0].id } }),
    old: await prisma.settlement.findFirstOrThrow({ where: { centerId, sessionId: sessions[1].id } }),
    refund: await prisma.refund.findFirstOrThrow({ where: { centerId, paymentMethodId: null } }),
    expense: await prisma.expense.findFirstOrThrow({ where: { centerId, amount: 333 } }),
    payout: await prisma.workbookTeacherPayment.findFirstOrThrow({ where: { centerId } }),
  };
  const apply = async () => {
    const made = [
      await correct("payment", row.payment.id, instapay.id),
      await correct("workbookSale", row.sale.id, cash.id),
      await correct("settlement", row.split.id, cash.id),
      await correct("settlement", row.old.id, [[cash.id, 1], [instapay.id, 8_999]]),
      await correct("refund", row.refund.id, instapay.id),
      await correct("expense", row.expense.id, instapay.id),
      await correct("workbookTeacherPayment", row.payout.id, cash.id),
    ];
    if (!made.every((result) => result.ok)) throw new Error(json(made.map(errorOf)));
  };
  return { ...w, row, correct, apply, actorId };
}

/** Money moves from one method to another; no total of the page moves. */
export function correctedAnalyticsCases(prisma: PrismaClient, check: Check): Promise<void> {
  return withCleanup(prisma, "BUG1B — Analytics after a payment method is corrected", async () => {
    const w = await correctedHistory(prisma, "moved");
    const { centerId, teacherId, actorId, cash, row, correct } = w;
    const read = (range: DateRange = ALL, teacher?: string) => moneyByMethod(prisma, centerId, range, TZ, teacher);
    const cards = async (range: DateRange) =>
      json(await Promise.all([
        revenueTotals(prisma, centerId, range), refundTotals(prisma, centerId, range), expenseTotals(prisma, centerId, range),
        workbookSalesTotals(prisma, centerId, range, TZ),
      ]));
    const ranges: [string, DateRange][] = [["the whole history", ALL], ["the first day", dayRange(0)], ["the second day", dayRange(1)]];
    const before = await Promise.all(ranges.map(async ([, range]) => ({ money: await read(range), cards: await cards(range) })));
    check("Before any correction the count is 0", (await methodCorrectionCount(prisma, centerId, ALL, TZ)) === 0);
    await w.apply();
    const after = await Promise.all(ranges.map(async ([, range]) => ({ money: await read(range), cards: await cards(range) })));
    const moved = ranges.filter((_, i) => json(after[i].money.total) !== json(before[i].money.total) || after[i].cards !== before[i].cards).map(([name]) => name);
    check("No total of the page moves: the table's own (teachers' pay with it), Collected, refunds, expenses and workbooks, on each day and on both", moved.length === 0, moved.join(", "));
    // Cash was in 24000+5000, out 7000+12000+3500; InstaPay in 48000+15000, out 21000. Nothing is left under "Not recorded".
    check(
      "The money moved between the methods by exactly what was corrected, and \"Not recorded\" emptied into the methods given",
      lines(after[0].money).join("; ") === "InstaPay: in 60000+0 out 8999+12000+333 left 38668; Cash: in 12000+20000 out 28001+12000+3500 left -11501",
      lines(after[0].money).join("; "),
    );

    // ── The count and its list ──
    const list = (range: DateRange = ALL, teacher?: string) => correctedMoneyInPeriod(prisma, centerId, range, TZ, teacher);
    const counts = await Promise.all(ranges.map(async ([, range]) => [await methodCorrectionCount(prisma, centerId, range, TZ), (await list(range)).length]));
    // Day 0: the payment, the split, the expense and the workbook payout; day 1: the old payout and the refund. The 3 copies were sold just after midnight, on neither.
    check("The count of a period is its list's length: 7 in all, and each correction on the day its money counts", json(counts) === "[[7,7],[4,4],[2,2]]", json(counts));
    const rows = await list();
    check(
      "The list names each kind of money once, with the row's own amount",
      json(rows.map((entry) => [entry.kind, entry.amount]).sort()) ===
        json([["expense", 333], ["payment", 12_000], ["refund", 12_000], ["settlement", 27_000], ["settlement", 9_000], ["workbookSale", 15_000], ["workbookTeacherPayment", 1_000]].sort()),
      json(rows.map((entry) => [entry.kind, entry.amount])),
    );
    const subjects = await moneySubjects(prisma, centerId, rows);
    check(
      "…and whose it is: the student, the teacher, or an expense's note",
      rows.every((entry) => {
        const subject = subjects.get(entry.rowId);
        return entry.kind === "expense" || (entry.kind === "workbookSale" && subject?.person === null) ? subject !== undefined : subject?.person != null;
      }),
      json([...subjects]),
    );
    check("With a teacher selected: their money's corrections, and the branch's expense, as in the table", (await methodCorrectionCount(prisma, centerId, ALL, TZ, teacherId)) === 7 && (await methodCorrectionCount(prisma, centerId, ALL, TZ, actorId)) === 1 && (await list(ALL, actorId)).length === 1);

    // ── Twice, voided, another branch ──
    await correct("payment", row.payment.id, cash.id, { seen: 1 });
    check("A row corrected twice counts twice, and its money is under one method", (await methodCorrectionCount(prisma, centerId, ALL, TZ)) === 8 && (await read()).total.sessions === before[0].money.total.sessions);
    check("A voided payment's method cannot be corrected, and the table does not move", errorOf(await correct("payment", row.voided.id, cash.id)) === "voided" && json((await read()).total) === json(before[0].money.total));
    await prisma.expense.update({ where: { id: row.expense.id }, data: { voided: true, voidedAt: LATER, voidedBy: actorId, voidReason: "Twice" } });
    check("A correction of money voided afterwards leaves the count with the money", (await methodCorrectionCount(prisma, centerId, ALL, TZ)) === 7 && (await list()).length === 7);
    const second = await moneyWorld(prisma, "moved2");
    const theirs = await second.paysOn(0, second.cash.id);
    await corrector(prisma, second)("payment", theirs.id, second.instapay.id);
    const branches = [{ id: centerId, timeZone: TZ }, { id: second.centerId, timeZone: TZ }];
    check(
      "Another branch's corrections are not counted here; Whole Management adds the branches up",
      (await methodCorrectionCount(prisma, centerId, ALL, TZ)) === 7 && (await methodCorrectionCountRollup(prisma, branches, ALL)) === 8 && (await moneyByMethodRollup(prisma, branches, ALL)).total.sessions === before[0].money.total.sessions + 12_000,
    );
    const page = readSource("app/[locale]/(center)/analytics/page.tsx");
    const listPage = readSource("app/[locale]/(center)/analytics/method-corrections/page.tsx");
    check(
      "The line and its list are for who sees profit, as the table is (static)",
      /data-method-corrections-count/.test(page) && /requirePermission\(ctx, "center\.profit\.view"\)/.test(listPage) && /correctedMoneyInPeriod\(/.test(listPage),
    );
  });
}

// ── check:export ────────────────────────────────────────────────────────────

/** The owner's file after the same corrections: it still equals Analytics, and lists each one. */
export function correctedExportCases(
  prisma: PrismaClient,
  check: Check,
  exportOf: (centerId: string, range: DateRange) => Promise<{ column: ReadColumn; totals: object }>,
): Promise<void> {
  return withCleanup(prisma, "BUG1B — the export after a payment method is corrected", async () => {
    const w = await correctedHistory(prisma, "filed");
    const { centerId, row, cash } = w;
    const before = await exportOf(centerId, ALL);
    await w.apply();
    const after = await exportOf(centerId, ALL);
    check("No total of the file moves", json(after.totals) === json(before.totals), json([before.totals, after.totals]));
    const flows = { sessionsIn: "sessions", workbooksIn: "workbooks", teachersOut: "teachers", refundsOut: "refunds", expensesOut: "expenses", left: "left" } as const;
    for (const [name, range] of [["the whole history", ALL], ["its first day", dayRange(0)], ["its second day", dayRange(1)]] as const) {
      const [file, screen] = [await exportOf(centerId, range), await moneyByMethod(prisma, centerId, range, TZ)];
      const expected = [...screen.rows.map((line) => ({ ...line, label: line.label ?? "Not recorded" })), { ...screen.total, label: "All methods" }];
      const wrong = Object.entries(flows).filter(([column, flow]) => json(file.column("moneyByMethod", column).map((value) => Math.round(Number(value) * 100))) !== json(expected.map((line) => line[flow])));
      check(
        `The file and Analytics still agree, line by line, and on the number of corrections (${name})`,
        json(file.column("moneyByMethod", "method")) === json(expected.map((line) => line.label)) && wrong.length === 0 &&
          file.column("methodCorrections", "rowRef").length === (await methodCorrectionCount(prisma, centerId, range, TZ)),
        json([wrong, file.column("methodCorrections", "rowRef").length]),
      );
    }
    const at = (id: string, column: string) => after.column("methodCorrections", column)[after.column("methodCorrections", "rowRef").indexOf(id)];
    check(
      "\"Corrected payment methods\" says what each row said before and says now, a split with its amounts, with the reason and who",
      at(row.payment.id, "methodBefore") === "Cash" && at(row.payment.id, "methodAfter") === "InstaPay" && at(row.payment.id, "amount") === 120 && at(row.payment.id, "correctionReason") === REASON &&
        at(row.split.id, "methodBefore") === "Cash 70.00 + InstaPay 200.00" && at(row.split.id, "methodAfter") === "Cash" &&
        at(row.old.id, "methodBefore") === "Not recorded" && at(row.old.id, "methodAfter") === "Cash 0.01 + InstaPay 89.99" &&
        after.column("methodCorrections", "correctedBy").every((name) => typeof name === "string" && name.includes(w.desk.membership.lastName!)),
      json(["methodBefore", "methodAfter", "amount", "correctionReason", "correctedBy"].map((column) => after.column("methodCorrections", column))),
    );
    check(
      "The sheets of the money show the method now",
      json(after.column("settlements", "paidWith").map(String).sort()) === json(["Cash", "Cash 0.01 + InstaPay 89.99"]) && after.column("workbookPayments", "paidWith").join() === "Cash" && !after.column("expenses", "paidWith").includes("Not recorded"),
      json([after.column("settlements", "paidWith"), after.column("workbookPayments", "paidWith"), after.column("expenses", "paidWith")]),
    );
    check("Its name today is not read back into the history", (await renamePaymentMethod(prisma, centerId, cash.id, "Drawer")).ok && (await exportOf(centerId, ALL)).column("methodCorrections", "methodBefore").includes("Cash"));
  });
}

// ── check:permissions ───────────────────────────────────────────────────────

/** The new permission: who holds it, what else it needs, and a receptionist with it switched off. */
export function correctMethodPermissionCases(prisma: PrismaClient, check: Check): Promise<void> {
  return withCleanup(prisma, "BUG1B — Correct a payment method", async () => {
    const roles = Object.keys(DEFAULT_ROLE_GRANTS) as Role[];
    const holders = roles.filter((role) => DEFAULT_ROLE_GRANTS[role].includes(CORRECT_METHOD)).sort();
    check("On by default for Owner, Manager, Accountant and Receptionist", PERMISSIONS.includes(CORRECT_METHOD) && holders.join() === "ACCOUNTANT,MANAGER,OWNER,RECEPTIONIST", holders.join());
    check("A teacher never holds it at a branch, even with a stray stored row, and it is not offered for them", !can("TEACHER", CORRECT_METHOD, { [CORRECT_METHOD]: true }) && !editableActionsFor("TEACHER").includes(CORRECT_METHOD));
    check("The Owner can switch it off for the other three", (["MANAGER", "ACCOUNTANT", "RECEPTIONIST"] as const).every((role) => editableActionsFor(role).includes(CORRECT_METHOD) && !can(role, CORRECT_METHOD, { [CORRECT_METHOD]: false })));

    // Existing branches: the migration adds the rows and never changes one an Owner saved.
    const migration = readSource(join(ROOT, "prisma", "migrations", "20261230120000_bug1b_method_corrections", "migration.sql"));
    check(
      "The migration adds it for the four roles at every BRANCH center and keeps a center's own row (static)",
      /'payment\.method\.correct', true/.test(migration) && /\('OWNER'\), \('MANAGER'\), \('RECEPTIONIST'\), \('ACCOUNTANT'\)/.test(migration) && /c\."kind" = 'BRANCH'/.test(migration) &&
        /ON CONFLICT \("centerId", "role", "action"\) DO NOTHING/.test(migration) && !/UPDATE "PermissionGrant"|DELETE FROM "PermissionGrant"/.test(migration),
    );

    // By a branch's own stored rows, as a request loads them.
    const w = await moneyWorld(prisma, "who");
    const kindsFor = async (role: Role) => {
      const grants = await loadPermissionGrants(prisma, w.centerId, role);
      return MONEY_ROW_KINDS.filter((kind) => mayCorrectMethod(kind, (permission) => can(role, permission, grants)));
    };
    const store = async (role: Role, off: Permission[] = []) => {
      const rows = DEFAULT_ROLE_GRANTS[role].map((action) => ({ centerId: w.centerId, role, action, allowed: !off.includes(action) }));
      await prisma.permissionGrant.deleteMany({ where: { centerId: w.centerId, role } });
      await prisma.permissionGrant.createMany({ data: rows });
    };
    for (const role of roles) await store(role);
    const got = Object.fromEntries(await Promise.all(roles.map(async (role) => [role, (await kindsFor(role)).join()])));
    const recordable = (role: Role) => (["payment.record", "workbook.sell", "settlement.manage", "payment.refund", "expense.manage", "workbook.manage"] as const).map((action, i) => (DEFAULT_ROLE_GRANTS[role].includes(action) ? MONEY_ROW_KINDS[i] : null)).filter(Boolean).join();
    check("Each role corrects only the kinds of money it may record: Owner all six, Teacher none", got.OWNER === MONEY_ROW_KINDS.join() && got.TEACHER === "" && (["MANAGER", "RECEPTIONIST", "ACCOUNTANT"] as const).every((role) => got[role] === recordable(role)), json(got));
    check("A receptionist by default: a student's payment and a sale, not a teacher's pay, a refund or an expense", got.RECEPTIONIST === "payment,workbookSale", got.RECEPTIONIST);
    await store("RECEPTIONIST", [CORRECT_METHOD]);
    check("With the permission switched off for them, a receptionist corrects nothing", (await kindsFor("RECEPTIONIST")).length === 0);
    await store("RECEPTIONIST", ["payment.record"]);
    check("With it on but without the right to record payments, they correct sales only", (await kindsFor("RECEPTIONIST")).join() === "workbookSale");

    // By page and by direct call: the same answer, and the action asks before anything else.
    const read = (...path: string[]) => readSource(join(ROOT, ...path));
    const action = read("app", "[locale]", "(center)", "method-correction-actions.ts");
    const order = [/getTenantContext\("center"\)/, /if \(!ctxCan\(ctx, CORRECT_METHOD\)\) return \{ error: "forbidden" \};/, /if \(moneyReadOnly\(ctx\)\) return SUPPORT_READ_ONLY_MONEY;/, /safeParse\(/, /if \(!mayCorrectMethod\(kind, \(permission\) => ctxCan\(ctx, permission\)\)\) return \{ error: "forbidden" \};/, /prisma\.\$transaction\(/, /visibleFrom: visibilityWindowFloor\(ctx\)/].map((step) => action.search(step));
    check("By direct call: the permission, then support mode, then the right to that kind of money, all before the first read (static)", order.every((at, i) => at > (i === 0 ? 0 : order[i - 1])), order.join());
    const offers = read("lib", "auth", "method-correction.ts");
    const pages: [string[], string[]][] = [
      [["app", "[locale]", "(center)", "sessions", "[id]", "page.tsx"], ["payment", "workbookSale", "settlement"]],
      [["app", "[locale]", "(center)", "refunds", "page.tsx"], ["refund", "payment"]],
      [["app", "[locale]", "(center)", "expenses", "page.tsx"], ["expense"]],
      [["app", "[locale]", "(center)", "settlements", "page.tsx"], ["settlement"]],
      [["app", "[locale]", "(center)", "workbooks", "workbook-detail-view.tsx"], ["workbookSale", "workbookTeacherPayment"]],
    ];
    const missing = pages.flatMap(([path, kinds]) => kinds.filter((kind) => !read(...path).includes(`offersMethodChange(ctx, "${kind}")`)).map((kind) => `${path.at(-2)}:${kind}`));
    check("By page: every screen offers it by that one answer, and never in support mode (static)", missing.length === 0 && /!moneyReadOnly\(ctx\) && mayCorrectMethod\(kind, \(permission\) => ctxCan\(ctx, permission\)\)/.test(offers), missing.join(", "));
    for (const locale of ["en", "ar"]) {
      const messages = JSON.parse(read("messages", `${locale}.json`)) as { Settings: { permissions: { actions: Record<string, string> } } };
      check(`The matrix names it in ${locale}`, Boolean(messages.Settings.permissions.actions.payment_method_correct));
    }
  });
}

// ── check:isolation ─────────────────────────────────────────────────────────

/** Another branch's rows, methods and corrections. */
export function correctionIsolationCases(prisma: PrismaClient, check: Check): Promise<void> {
  return withCleanup(prisma, "BUG1B — a correction stays in its branch", async () => {
    const a = await correctedHistory(prisma, "isoa");
    const b = await moneyWorld(prisma, "isob");
    await a.apply();
    const targets: [MoneyRowKind, string][] = [
      ["payment", a.row.payment.id], ["workbookSale", a.row.sale.id], ["settlement", a.row.split.id],
      ["refund", a.row.refund.id], ["expense", a.row.expense.id], ["workbookTeacherPayment", a.row.payout.id],
    ];
    const start = await allButTheMethod(prisma, a.centerId);
    const fromB = await Promise.all(targets.map(([kind, id]) => corrector(prisma, b)(kind, id, b.cash.id, { seen: 1 })));
    check("Branch B reaches none of A's six kinds of money: each is not found, and nothing moves", fromB.every((result) => errorOf(result) === "notFound") && (await allButTheMethod(prisma, a.centerId)) === start && (await prisma.methodCorrection.count({ where: { centerId: b.centerId } })) === 0, json(fromB.map(errorOf)));
    const withB = await Promise.all(targets.map(([kind, id]) => a.correct(kind, id, b.cash.id, { seen: 1 })));
    check("…and A cannot use B's method on any of them (invalidMethod)", withB.every((result) => errorOf(result) === "invalidMethod"), json(withB.map(errorOf)));
    const reads = await Promise.all(targets.map(async ([kind, id]) => [await moneyRow(prisma, b.centerId, kind, id, null), (await methodCorrectionsOf(prisma, b.centerId, kind, [id])).size, await wasMethodCorrected(prisma, b.centerId, kind, id)]));
    const people = await moneySubjects(prisma, b.centerId, targets.map(([kind, rowId]) => ({ kind, rowId })));
    check("B reads neither the rows, their corrections, nor whose they are", json(reads) === json(targets.map(() => [null, 0, false])) && people.size === 0, json([reads, people.size]));
    const byHand = await refusal(prisma, async (tx) => {
      const made = await tx.methodCorrection.create({ data: { centerId: b.centerId, paymentId: a.row.payment.id, number: 2, reason: "By hand", correctedBy: b.actorId } });
      await tx.methodCorrectionPart.create({ data: { centerId: b.centerId, correctionId: made.id, side: "NEW", paymentMethodId: b.cash.id, methodLabelSnapshot: "Cash", amount: 12_000, position: 0 } });
      await tx.payment.update({ where: { id: a.row.payment.id }, data: { paymentMethodId: b.cash.id, methodLabelSnapshot: "Cash" } });
    });
    check("The database refuses a correction that names one branch and a row of another", byHand !== "", byHand);
  });
}

// ── check:workspaces ────────────────────────────────────────────────────────

type Person = { id: string };

/**
 * A private workspace: its owner, and an assistant who may record payments. It
 * has one method, the hidden Cash, so only money that says "Not recorded" has
 * anything to correct. The caller's workspace, session and links.
 */
export async function workspaceCorrectionCases(
  prisma: PrismaClient,
  check: Check,
  fx: {
    workspaceId: string;
    teacher: Person;
    otherTeacher: Person;
    /** `payments.workspace`; and one who holds no money key. */
    payer: Person;
    grader: Person;
    /** A payment that stands, of a session of today. */
    paymentId: string;
    /** Ten days ago, outside a window of 7 days. */
    oldSessionId: string;
    branchMethodId: string;
    at: Date;
  },
): Promise<void> {
  console.log("\nBUG1B — a workspace's owner and assistant correct a payment method");
  const { workspaceId, teacher, payer } = fx;
  const own = { actorUserId: teacher.id, teacherUserId: teacher.id };
  const helping = { actorUserId: payer.id, teacherUserId: teacher.id };
  const correct = (actor: WorkspaceActor, kind: WorkspaceMoneyKind, id: string, paymentMethodId: string, seen = 0, target = workspaceId) =>
    workspaceCorrectMethod(prisma, actor, target, { kind, id, seen, paidWith: [{ paymentMethodId, amount: null }], reason: REASON, formId: randomUUID() }, fx.at);
  const [cash] = (await workspaceMethodChange(prisma, workspaceId, [], true)).methods;
  // Given back before BUG1 asked how: "Not recorded".
  const { refund } = await run(prisma, (tx) => refundPayment(tx, workspaceId, fx.paymentId, "Before BUG1", teacher.id, { now: fx.at }));
  const start = await allButTheMethod(prisma, workspaceId);

  const refused: [string, string | undefined, string][] = [
    ["an assistant with no money key", errorOf(await correct({ ...helping, actorUserId: fx.grader.id }, "refund", refund.id, cash.id)), "forbidden"],
    ["another teacher", errorOf(await correct({ actorUserId: fx.otherTeacher.id, teacherUserId: fx.otherTeacher.id }, "refund", refund.id, cash.id)), "notFound"],
    ["the assistant in their own name", errorOf(await correct({ actorUserId: payer.id, teacherUserId: payer.id }, "refund", refund.id, cash.id)), "notFound"],
    ["a branch's method", errorOf(await correct(own, "refund", refund.id, fx.branchMethodId)), "invalidMethod"],
    ["the one method a payment already has", errorOf(await correct(own, "payment", fx.paymentId, cash.id)), "sameMethod"],
  ];
  await prisma.center.update({ where: { id: workspaceId }, data: { archivedAt: new Date(), archivedByUserId: teacher.id } });
  refused.push(["the owner of an archived workspace", errorOf(await correct(own, "refund", refund.id, cash.id)), "workspaceArchived"]);
  await prisma.center.update({ where: { id: workspaceId }, data: { archivedAt: null, archivedByUserId: null } });
  const wrong = refused.filter(([, got, wanted]) => got !== wanted);
  check(`Refused, and nothing moves: ${refused.map(([who]) => who).join(", ")}`, wrong.length === 0 && (await now(prisma, workspaceId, "refund", refund.id)) === "Not recorded" && (await allButTheMethod(prisma, workspaceId)) === start, json(wrong));

  const given = await correct(helping, "refund", refund.id, cash.id);
  const audit = await prisma.auditLog.findFirst({ where: { centerId: workspaceId, action: "payment.method.correct", entityId: refund.id } });
  check(
    "The assistant gives an old refund its method: audited as the assistant for the teacher, and no amount moves",
    given.ok && (await now(prisma, workspaceId, "refund", refund.id)) === `${cash.name} ${refund.amount}` && audit?.actorUserId === payer.id && audit.onBehalfOfUserId === teacher.id && (await allButTheMethod(prisma, workspaceId)) === start,
    json(errorOf(given)),
  );

  // ── The assistant's window, and money of no session ──
  const attendee = await prisma.sessionAttendee.findFirstOrThrow({ where: { centerId: workspaceId, payments: { some: { id: fx.paymentId } } } });
  const studentProfileId = attendee.studentProfileId!;
  const past = await prisma.sessionAttendee.create({ data: { centerId: workspaceId, sessionId: fx.oldSessionId, studentProfileId, attendanceStatus: "PRESENT", isDropIn: true, recordedBy: teacher.id } });
  const oldPayment = await prisma.payment.create({
    data: {
      centerId: workspaceId, sessionId: fx.oldSessionId, teacherId: teacher.id, sessionAttendeeId: past.id, studentProfileId,
      amount: 5_000, priceSnapshot: 5_000, centerShareSnapshot: 0, teacherShareSnapshot: 5_000, paymentMethodId: cash.id, methodLabelSnapshot: cash.name, recordedBy: teacher.id, refunded: true,
    },
  });
  const oldRefund = await prisma.refund.create({
    data: { centerId: workspaceId, paymentId: oldPayment.id, teacherId: teacher.id, amount: 5_000, centerShareReversed: 0, teacherShareReversed: 5_000, reason: "Old", refundedBy: teacher.id },
  });
  await prisma.user.update({ where: { id: teacher.id }, data: { teacherHistoryDays: 7 } });
  const beyond = [await correct(helping, "refund", oldRefund.id, cash.id), await correct(own, "refund", oldRefund.id, cash.id)];
  await prisma.user.update({ where: { id: teacher.id }, data: { teacherHistoryDays: 0 } });
  check("Money of a session before the assistant's window is not found for them; its owner still corrects it", errorOf(beyond[0]) === "notFound" && beyond[1].ok, json(beyond.map(errorOf)));
  const book = await run(prisma, (tx) => createWorkbook(tx, { centerId: workspaceId, teacherId: teacher.id, classGroupId: null, title: "BUG1B own", price: 5_000, centerShareType: "PERCENTAGE", centerShareValue: 0, actorUserId: teacher.id }));
  await run(prisma, (tx) => recordStockMovement(tx, { centerId: workspaceId, workbookId: book.workbookId, kind: "RECEIVED", quantity: 5, note: null, actorUserId: teacher.id }));
  const { sale } = await run(prisma, (tx) => sellWorkbook(tx, { centerId: workspaceId, workbookId: book.workbookId, quantity: 1, paymentMethodId: cash.id, buyer: { kind: "student", studentProfileId }, actorUserId: teacher.id, now: fx.at }));
  check(
    "A sale made at no session is on no page of the assistant's, so it is not found; the owner reaches it",
    errorOf(await correct(helping, "workbookSale", sale.id, cash.id)) === "notFound" && errorOf(await correct(own, "workbookSale", sale.id, cash.id)) === "sameMethod",
  );

  // ── What is offered, and what a form may name ──
  const offers = await workspaceMethodChange(prisma, workspaceId, [], false);
  const kinds = MONEY_ROW_KINDS.filter((kind) =>
    workspaceMethodCorrectionSchema.safeParse({ locale: "en", kind, id: "x", seen: "0", workspaceId, mutationId: randomUUID(), reason: "x", paidWith: paidWithValue([{ method: cash.id, amount: null }]) }).success);
  check("Who may not change it is given no method to choose; a workspace's form names only a student's money", offers.methods.length === 0 && kinds.join() === "payment,workbookSale,refund", json([offers.methods, kinds]));
}
