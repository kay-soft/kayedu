"use server";

import { accountPhone, phoneToConfirm } from "@/lib/auth/phone-verification";
import { clientIp } from "@/lib/auth/request-ip";
import { getCurrentUser } from "@/lib/auth/session";
import { confirmAccountPhone } from "@/lib/db/account-link";
import { prisma } from "@/lib/db/client";
import { sendPhoneCode } from "@/lib/db/phone-codes";
import { redirect } from "@/lib/i18n/navigation";
import { checkRateLimits } from "@/lib/rate-limit";
import { ROUTES, safeNextPath } from "@/lib/routes";
import { fieldErrorsFrom } from "@/lib/validation/form";
import { confirmPhoneSchema, sendPhoneCodeSchema, type ConfirmPhoneState, type SendPhoneCodeState } from "@/lib/validation/phone-code";

/**
 * "Confirm your phone" (GO2, D-GO2). The number is always the signed-in
 * account's own, read here — the form never sends one.
 */
export async function sendPhoneCodeAction(_prev: SendPhoneCodeState, formData: FormData): Promise<SendPhoneCodeState> {
  const parsed = sendPhoneCodeSchema.safeParse(Object.fromEntries(formData));
  const locale = parsed.success ? parsed.data.locale : "en";
  const user = await getCurrentUser();
  if (!user) {
    redirect({ href: ROUTES.login, locale });
    return {};
  }
  const phone = phoneToConfirm(user);
  if (!phone) return { error: "nothingToConfirm" };
  const sent = await sendPhoneCode(prisma, { phone, userId: user.id, purpose: "CONFIRM", locale, ip: await clientIp() });
  if (!sent.ok) return { error: sent.error === "rateLimited" ? "codeRateLimited" : "codeNotSent" };
  return { status: "sent", onScreen: sent.onScreen };
}

export async function confirmPhoneAction(_prev: ConfirmPhoneState, formData: FormData): Promise<ConfirmPhoneState> {
  const parsed = confirmPhoneSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: fieldErrorsFrom(parsed.error) };
  const { code, locale, next } = parsed.data;
  const user = await getCurrentUser();
  if (!user) {
    redirect({ href: ROUTES.login, locale });
    return {};
  }
  const allowed = await checkRateLimits([{ name: "phoneCodeTryPerIp", key: await clientIp() }]);
  if (!allowed) return { error: "rateLimited" };
  const result = await confirmAccountPhone(prisma, { userId: user.id, code });
  // Linked to a branch's record just now: the root decides again where she lands.
  if (result.ok) return { status: "confirmed", href: (result.linked ? null : safeNextPath(next)) ?? "/" };
  if (result.error === "codeInvalid") return { fieldErrors: { code: "codeInvalid" } };
  // Confirmed meanwhile (a second tab): nothing is left to do.
  if (result.error === "nothingToConfirm" && accountPhone(user)) return { status: "confirmed", href: safeNextPath(next) ?? "/" };
  return { error: result.error };
}
