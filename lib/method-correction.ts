import type { Permission } from "./auth/permissions.ts";
import type { PersonNameValues } from "./person-name.ts";

/**
 * **Changing the payment method of a recorded amount (BUG1B, D-BUG1B)** — the
 * words and the rights, pure. The writer and the readers are
 * `lib/db/method-corrections.ts`.
 */

/** The six kinds of recorded money whose method can be corrected. */
export const MONEY_ROW_KINDS = [
  "payment",
  "workbookSale",
  "settlement",
  "refund",
  "expense",
  "workbookTeacherPayment",
] as const;
export type MoneyRowKind = (typeof MONEY_ROW_KINDS)[number];

/** The audit row's entity, one per kind. */
export const MONEY_ROW_ENTITY: Record<MoneyRowKind, string> = {
  payment: "Payment",
  workbookSale: "WorkbookSale",
  settlement: "Settlement",
  refund: "Refund",
  expense: "Expense",
  workbookTeacherPayment: "WorkbookTeacherPayment",
};

export const CORRECT_METHOD: Permission = "payment.method.correct";

/**
 * D-BUG1B-4 — beside `payment.method.correct`: the right to record that kind of
 * money, and the right to open the screen it is on (any one of `opens`).
 */
const NEEDS: Record<MoneyRowKind, { records: Permission; opens: readonly Permission[] }> = {
  payment: { records: "payment.record", opens: ["session.view"] },
  // A sale is on its workbook's page and on its session's.
  workbookSale: { records: "workbook.sell", opens: ["workbook.view", "session.view"] },
  settlement: { records: "settlement.manage", opens: ["settlement.manage"] },
  refund: { records: "payment.refund", opens: ["payment.refund"] },
  expense: { records: "expense.manage", opens: ["expense.manage"] },
  workbookTeacherPayment: { records: "workbook.manage", opens: ["workbook.view"] },
};

/** May this person correct that kind of money at the branch? `holds` answers one permission for them. */
export function mayCorrectMethod(kind: MoneyRowKind, holds: (permission: Permission) => boolean): boolean {
  const { records, opens } = NEEDS[kind];
  return holds(CORRECT_METHOD) && holds(records) && opens.some(holds);
}

export const METHOD_REASON_MAX = 200;

/** One method of an amount, by the name frozen on it. */
export type MethodPart = { methodLabelSnapshot: string; amount: number };

/** One correction, as staff see it. No `from` = the row said "Not recorded". */
export type MethodCorrectionView = {
  id: string;
  from: MethodPart[];
  to: MethodPart[];
  by: PersonNameValues | null;
  /** ISO, so a client component takes it as it is. */
  at: string;
  reason: string;
};

/** How a row is paid now, with the method's id: what the dialog opens on. */
export type CurrentMethodPart = MethodPart & { paymentMethodId: string };

/** One recorded amount, as "Change payment method" needs it. */
export type CorrectableRow = {
  kind: MoneyRowKind;
  id: string;
  /** Piastres. */
  total: number;
  /** How it is paid now; none = "Not recorded". */
  parts: CurrentMethodPart[];
  /** How many corrections it has: what the server compares. */
  seen: number;
};

/** A row's method on its screen: what it was before, and what the dialog needs — null for who may not change it. */
export type RowMethod = { corrections: MethodCorrectionView[]; change: CorrectableRow | null };

/** The one method frozen on a row, as parts; none when it is "Not recorded". */
export function singleMethod(row: { amount: number; paymentMethodId: string | null; methodLabelSnapshot: string | null }): CurrentMethodPart[] {
  return row.paymentMethodId && row.methodLabelSnapshot
    ? [{ paymentMethodId: row.paymentMethodId, methodLabelSnapshot: row.methodLabelSnapshot, amount: row.amount }]
    : [];
}

/** `may`: this person may correct it, and the row is not voided. */
export function rowMethod(
  row: Omit<CorrectableRow, "seen">,
  corrections: MethodCorrectionView[] | undefined,
  may: boolean,
): RowMethod {
  const list = corrections ?? [];
  return { corrections: list, change: may ? { ...row, seen: list.length } : null };
}
