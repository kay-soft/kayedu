import { moneyReadOnly } from "@/lib/auth/support";
import { ctxCan, type TenantContext } from "@/lib/auth/tenant";
import { mayCorrectMethod, type MoneyRowKind } from "@/lib/method-correction";

/** Does this screen offer "Change payment method" on that kind of money (BUG1B)? The action checks it again. */
export function offersMethodChange(ctx: TenantContext, kind: MoneyRowKind): boolean {
  return !moneyReadOnly(ctx) && mayCorrectMethod(kind, (permission) => ctxCan(ctx, permission));
}
