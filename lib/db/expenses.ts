import type { Prisma, PrismaClient } from "@prisma/client";

// Relative imports on purpose — `npm run check:analytics` exercises this
// module directly, outside the Next.js runtime (the lib/db/payments.ts rule).
import { dateKey } from "../scheduling.ts";
import { writeAuditRow } from "./audit-row.ts";
import { beginRecord, earlierRecord, storeRecord } from "./offline-mutations.ts";
import { frozenMethod } from "./payment-methods.ts";
import { scopedData, scopedWhere } from "./tenant-scope.ts";

type Tx = Prisma.TransactionClient;

export type ExpenseInput = {
  centerId: string;
  categoryId: string | null;
  amount: number;
  date: Date;
  note: string | null;
  /** BUG1 (D-BUG1-1): how it was paid. The form always sends one; absent (a gate's older fixture) = "Not recorded". */
  paymentMethodId?: string | null;
  /** The number of the form this expense comes from (docs/10 §5.7). */
  mutationId: string;
};

const expenseForm = (input: ExpenseInput) => ({
  kind: "EXPENSE" as const,
  centerId: input.centerId,
  mutationId: input.mutationId,
  content: [input.categoryId, input.amount, dateKey(input.date), input.note, input.paymentMethodId ?? null],
});

/** What this Add expense form already recorded — asked before its date is checked: a Retry after midnight is that expense. */
export function earlierExpense(db: Tx | PrismaClient, input: ExpenseInput): Promise<{ expenseId: string } | "formAlreadyUsed" | null> {
  return earlierRecord(db, expenseForm(input));
}

/**
 * Records one expense and its audit row on the caller's transaction (SEC-60).
 * One form, one expense (UI1, docs/05 entry 82): the same form sent again
 * answers with the expense it already recorded, voided since or not. The
 * caller checked `expense.manage` and the date (`expenseDateError`).
 */
export async function recordExpense(
  tx: Tx,
  input: ExpenseInput & { actorUserId: string },
): Promise<{ ok: true; expenseId: string } | { ok: false; error: "notFound" | "formAlreadyUsed" | "invalidMethod" }> {
  const { centerId, categoryId, amount, date, note, paymentMethodId, actorUserId } = input;
  const form = expenseForm(input);
  const earlier = await beginRecord(tx, form);
  if (earlier === "formAlreadyUsed") return { ok: false, error: "formAlreadyUsed" };
  if (earlier) return { ok: true, expenseId: earlier.expenseId };
  if (categoryId && !(await tx.expenseCategory.findFirst({ where: scopedWhere(centerId, { id: categoryId }), select: { id: true } }))) {
    return { ok: false, error: "notFound" };
  }
  const method = paymentMethodId ? await frozenMethod(tx, centerId, paymentMethodId) : null;
  if (paymentMethodId && !method) return { ok: false, error: "invalidMethod" };
  const expense = await tx.expense.create({ data: scopedData(centerId, { categoryId, amount, date, note, ...method, recordedBy: actorUserId }) });
  await writeAuditRow(tx, {
    centerId,
    actorUserId,
    action: "expense.create",
    entityType: "Expense",
    entityId: expense.id,
    after: { categoryId, amount, date: dateKey(date) },
  });
  await storeRecord(tx, form, actorUserId, { expenseId: expense.id });
  return { ok: true, expenseId: expense.id };
}
