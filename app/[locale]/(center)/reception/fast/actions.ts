"use server";

import { revalidatePath } from "next/cache";

import { PICK_BRANCH, requireBranchScope } from "@/lib/auth/branch-scope";
import { moneyReadOnly, SUPPORT_READ_ONLY_MONEY } from "@/lib/auth/support";
import { ctxCan, getTenantContext, type TenantContext } from "@/lib/auth/tenant";
import { prisma } from "@/lib/db/client";
import { addFastNames, removeFastName, renameFastName } from "@/lib/db/fast-attendance";
import { validateReceptionSession, type ReceptionSessionRefusal } from "@/lib/db/reception";
import { ROUTES } from "@/lib/routes";
import { centreTimeZone } from "@/lib/scheduling";
import {
  addFastNamesInput,
  addFastNamesSchema,
  removeFastNameSchema,
  renameFastNameSchema,
  type FastNameActionState,
} from "@/lib/validation/fast-attendance";

/**
 * **Fast attendance** (ADD8, D-ADD8): names only, on a session the desk may
 * attend now. No permission of its own: whoever checks students in and takes a
 * payment at the desk (`reception.use`, `attendance.record`, `payment.record`)
 * adds and corrects a name, and whoever corrects attendance
 * (`attendance.correct`) removes one. The money is the desk's: `addFastNames`
 * records each payment through `recordPayment`, and a void, a refund or another
 * method is the roster's own action.
 */

const FORBIDDEN: FastNameActionState = { error: "forbidden" };
const NOT_FOUND: FastNameActionState = { error: "notFound" };

/** A refused session → the words the desk's own check-in uses. */
const SESSION_REFUSAL: Record<ReceptionSessionRefusal, string> = {
  notFound: "notFound",
  inactive: "notFound",
  notToday: "sessionNotToday",
  cancelled: "sessionCancelled",
  rescheduled: "sessionRescheduled",
  closed: "sessionClosed",
  branchPaused: "branchPaused",
};

function canAdd(ctx: TenantContext): boolean {
  return ctxCan(ctx, "reception.use") && ctxCan(ctx, "attendance.record") && ctxCan(ctx, "payment.record");
}

function revalidate(locale: string, sessionId: string): void {
  revalidatePath(`/${locale}${ROUTES.centerFastAttendance}`);
  revalidatePath(`/${locale}${ROUTES.centerReception}`);
  revalidatePath(`/${locale}${ROUTES.centerSession(sessionId)}`);
  revalidatePath(`/${locale}${ROUTES.centerSessions}`);
}

export async function addFastNamesAction(_state: FastNameActionState, formData: FormData): Promise<FastNameActionState> {
  const ctx = await getTenantContext("center");
  if (requireBranchScope(ctx)) return PICK_BRANCH;
  if (!canAdd(ctx)) return FORBIDDEN;
  const parsed = addFastNamesSchema.safeParse(addFastNamesInput(formData));
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return issue?.path[0] === "names" ? { error: issue.message } : NOT_FOUND;
  }
  const { locale, sessionId, formId, names, paymentMethodId, discountStamp, sameNameOk } = parsed.data;
  // A form with no number cannot be told from itself sent again, so it records nothing.
  if (!formId) return { error: "formOutdated" };
  // Y20: with a payment it is money — refused in support mode before anything is written.
  if (paymentMethodId && moneyReadOnly(ctx)) return SUPPORT_READ_ONLY_MONEY;

  const now = new Date();
  const check = await validateReceptionSession(prisma, {
    centerId: ctx.center.id,
    sessionId,
    timeZone: centreTimeZone(ctx.settings),
    now,
  });
  if (!check.ok) return { error: SESSION_REFUSAL[check.reason] };

  const result = await addFastNames(
    prisma,
    { centerId: ctx.center.id, sessionId, formId, names, paymentMethodId, discountStamp, sameNameOk, actorUserId: ctx.user.id },
    { now },
  );
  revalidate(locale, sessionId);
  if (!result.ok) return result.error === "sameName" ? { error: result.error, sameNames: result.names } : { error: result.error };
  return { status: "added", added: result.added, paid: result.paid };
}

export async function renameFastNameAction(_state: FastNameActionState, formData: FormData): Promise<FastNameActionState> {
  const ctx = await getTenantContext("center");
  if (requireBranchScope(ctx)) return PICK_BRANCH;
  if (!canAdd(ctx)) return FORBIDDEN;
  const parsed = renameFastNameSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return issue?.path[0] === "name" ? { error: issue.message } : NOT_FOUND;
  }
  const { locale, fastNameId, name, sameNameOk } = parsed.data;
  const result = await renameFastName(prisma, {
    centerId: ctx.center.id,
    fastNameId,
    name,
    sameNameOk,
    actorUserId: ctx.user.id,
  });
  if (!result.ok) return result.error === "sameName" ? { error: result.error, sameNames: result.names } : { error: result.error };
  revalidate(locale, result.sessionId);
  return { status: "renamed" };
}

export async function removeFastNameAction(_state: FastNameActionState, formData: FormData): Promise<FastNameActionState> {
  const ctx = await getTenantContext("center");
  if (requireBranchScope(ctx)) return PICK_BRANCH;
  if (!ctxCan(ctx, "attendance.correct")) return FORBIDDEN;
  const parsed = removeFastNameSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return NOT_FOUND;
  const { locale, fastNameId, reason } = parsed.data;
  const result = await removeFastName(prisma, { centerId: ctx.center.id, fastNameId, reason, actorUserId: ctx.user.id });
  if (!result.ok) return { error: result.error };
  revalidate(locale, result.sessionId);
  return { status: "removed" };
}
