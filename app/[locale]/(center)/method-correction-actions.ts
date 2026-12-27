"use server";

import { revalidatePath } from "next/cache";

import { PICK_BRANCH, requireBranchScope } from "@/lib/auth/branch-scope";
import { SUPPORT_READ_ONLY_MONEY, moneyReadOnly } from "@/lib/auth/support";
import { ctxCan, getTenantContext } from "@/lib/auth/tenant";
import { prisma } from "@/lib/db/client";
import { correctPaymentMethod } from "@/lib/db/method-corrections";
import { WRITE_TRANSACTION_OPTIONS } from "@/lib/db/session-lifecycle";
import { visibilityWindowFloor } from "@/lib/db/visibility";
import { CORRECT_METHOD, mayCorrectMethod } from "@/lib/method-correction";
import {
  methodCorrectionSchema,
  methodCorrectionState,
  type MethodCorrectionActionState,
} from "@/lib/validation/method-correction";

/**
 * **Change payment method** at a branch (BUG1B, D-BUG1B) — one action for the six
 * kinds of money, on whichever screen the row is. Who: `payment.method.correct`,
 * the right to record that kind of money and to open its screen
 * (`mayCorrectMethod`), and only a row inside the branch's data window (rule 9).
 * Refused in support mode. The rest is decided in `correctPaymentMethod`.
 */
export async function correctPaymentMethodAction(
  _state: MethodCorrectionActionState,
  formData: FormData,
): Promise<MethodCorrectionActionState> {
  const ctx = await getTenantContext("center");
  if (requireBranchScope(ctx)) return PICK_BRANCH;
  if (!ctxCan(ctx, CORRECT_METHOD)) return { error: "forbidden" };
  if (moneyReadOnly(ctx)) return SUPPORT_READ_ONLY_MONEY;
  const parsed = methodCorrectionSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return methodCorrectionState(parsed.error);
  const { locale, kind, id, seen, mutationId, paidWith, reason } = parsed.data;
  if (!mayCorrectMethod(kind, (permission) => ctxCan(ctx, permission))) return { error: "forbidden" };
  if (!mutationId) return { error: "formOutdated" };

  const result = await prisma.$transaction(
    (tx) =>
      correctPaymentMethod(tx, {
        centerId: ctx.center.id,
        kind,
        id,
        seen,
        paidWith,
        reason,
        formId: mutationId,
        actorUserId: ctx.user.id,
        visibleFrom: visibilityWindowFloor(ctx),
      }),
    WRITE_TRANSACTION_OPTIONS,
  );
  // The row may be on several screens (a sale: its workbook, its session, Analytics).
  if (result.ok) revalidatePath(`/${locale}`, "layout");
  return methodCorrectionState(result);
}
