/**
 * Support mode's refusal for money (Y20, D-Y20). A centre money action
 * returns it, before writing anything, when the request's context is a
 * support session (`ctx.support`): recording, voiding or refunding payments,
 * discounts, settlements, expenses, workbook sales and workbook teacher
 * payments. The database refuses the same writes whatever the caller
 * (`AuditLog_support_mode`, `lib/db/support-sessions.ts`); this is what lets
 * the screen say why. The message is `errors.supportReadOnlyMoney` in the
 * Sessions, Settlements, Expenses and Workbooks namespaces.
 */
export const SUPPORT_READ_ONLY_MONEY = { error: "supportReadOnlyMoney" } as const;

/** True when the context is KayEdu in support mode — money is read-only. */
export function moneyReadOnly(ctx: { support: unknown }): boolean {
  return ctx.support !== null && ctx.support !== undefined;
}
