"use server";

import { keepBrowserId } from "@/lib/auth/browser-cookie";
import { accountPhone, phoneToConfirm } from "@/lib/auth/phone-verification";
import { clientIp } from "@/lib/auth/request-ip";
import { getCurrentUser } from "@/lib/auth/session";
import { TURNSTILE_FIELD, checkTurnstile } from "@/lib/auth/turnstile";
import { confirmAccountPhone } from "@/lib/db/account-link";
import { prisma } from "@/lib/db/client";
import { codeWait } from "@/lib/db/phone-code-gate";
import { sendPhoneCode } from "@/lib/db/phone-codes";
import { openRecordQuestions } from "@/lib/db/phone-questions";
import { shareAsk } from "@/lib/db/student-phone";
import { redirect } from "@/lib/i18n/navigation";
import { codeWaitOf } from "@/lib/phone-code/wait";
import { checkRateLimits } from "@/lib/rate-limit";
import { ROUTES, phoneRecordsPath, safeNextPath } from "@/lib/routes";
import { fieldErrorsFrom } from "@/lib/validation/form";
import { confirmPhoneSchema, sendPhoneCodeSchema, type ConfirmPhoneState, type SendPhoneCodeState } from "@/lib/validation/phone-code";

/**
 * "Confirm your phone" (GO2, D-GO2). The number is always the signed-in
 * account's own, read here — the form never sends one. Since FIX2 each request,
 * "Send a new code" too, passes the robot check first; when Cloudflare cannot be
 * reached nothing is sent. The waits and limits are `sendPhoneCode`'s own.
 */
export async function sendPhoneCodeAction(_prev: SendPhoneCodeState, formData: FormData): Promise<SendPhoneCodeState> {
  const values = Object.fromEntries(formData);
  const parsed = sendPhoneCodeSchema.safeParse(values);
  const locale = parsed.success ? parsed.data.locale : "en";
  const user = await getCurrentUser();
  if (!user) {
    redirect({ href: ROUTES.login, locale });
    return {};
  }
  const phone = phoneToConfirm(user);
  if (!phone) return { error: "nothingToConfirm" };
  const bot = await checkTurnstile(values[TURNSTILE_FIELD], "phone_code");
  if (bot !== "ok") return { error: bot === "failed" ? "botCheckFailed" : "botCheckUnavailable" };
  const [ip, browser] = await Promise.all([clientIp(), keepBrowserId()]);
  const asker = { phone, userId: user.id, purpose: "CONFIRM" as const, ip, browser };
  const sent = await sendPhoneCode(prisma, { ...asker, locale });
  if (!sent.ok) {
    if (sent.error === "refused") return { wait: codeWaitOf(sent) };
    if (sent.error === "unavailable") return { error: "codeUnavailable" };
    // The message did not go out: how long until another may be tried.
    const again = await codeWait(prisma, asker);
    return { error: "codeNotSent", wait: again?.error === "refused" ? codeWaitOf(again) : undefined };
  }
  return { status: "sent", onScreen: sent.onScreen, wait: codeWaitOf({ reason: null, until: sent.nextAt }) };
}

/**
 * GO3 (D-GO3-2, -9): the confirmed number is what "is this you?" and "send it to
 * your centers?" are asked about, so they come next — each can wait — and then `href`.
 */
async function afterConfirming(userId: string, href: string): Promise<string> {
  const [questions, share] = await Promise.all([openRecordQuestions(prisma, userId), shareAsk(prisma, userId)]);
  return questions.length > 0 || share ? phoneRecordsPath(href) : href;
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
  if (result.ok) return { status: "confirmed", href: await afterConfirming(user.id, safeNextPath(next) ?? "/") };
  if (result.error === "codeInvalid") return { fieldErrors: { code: "codeInvalid" } };
  // Confirmed meanwhile (a second tab): nothing is left to do.
  if (result.error === "nothingToConfirm" && accountPhone(user)) return { status: "confirmed", href: safeNextPath(next) ?? "/" };
  return { error: result.error };
}
