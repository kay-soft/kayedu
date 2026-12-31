"use server";

import { after } from "next/server";

import { keepBrowserId } from "@/lib/auth/browser-cookie";
import { requestPasswordReset, resetPasswordByCode, resetPasswordByLink, type PasswordResetPort } from "@/lib/auth/password-reset";
import { isDeveloperMachine } from "@/lib/auth/phone-verification";
import { clientIp } from "@/lib/auth/request-ip";
import { getCurrentUser, getSessionClaims } from "@/lib/auth/session";
import { TURNSTILE_FIELD, checkTurnstile } from "@/lib/auth/turnstile";
import { prisma } from "@/lib/db/client";
import { redirect } from "@/lib/i18n/navigation";
import { logBestEffort } from "@/lib/log";
import { codeWaitOf } from "@/lib/phone-code/wait";
import { ROUTES, authConfirmUrl } from "@/lib/routes";
import { setPasswordAfterCode } from "@/lib/supabase/reset-auth";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { fieldErrorsFrom } from "@/lib/validation/form";
import {
  codeResetSchema,
  linkResetSchema,
  requestResetSchema,
  type NewPasswordState,
  type RequestResetState,
} from "@/lib/validation/phone-code";

/**
 * "Forgot password?" (GO2, D-GO2): the pages' side of
 * `lib/auth/password-reset.ts`, which holds every rule. Nobody is signed in
 * here except by the emailed link.
 */

/** How long an answer about an email takes, whatever Supabase does with the address meanwhile. */
const EMAIL_ANSWER_MS = 900;

/** The real Supabase side. The link comes back to `/reset-password`, signed in. */
function supabasePort(locale: "ar" | "en"): PasswordResetPort {
  return {
    async sendResetLink(email) {
      const supabase = await createSupabaseServerClient();
      const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo: authConfirmUrl(locale, ROUTES.resetPassword) });
      if (error) logBestEffort("password reset email")(error);
      return !error;
    },
    setPasswordOf: setPasswordAfterCode,
  };
}

export async function requestResetAction(_prev: RequestResetState, formData: FormData): Promise<RequestResetState> {
  const parsed = requestResetSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: fieldErrorsFrom(parsed.error) };
  const { contact, locale } = parsed.data;
  const bot = await checkTurnstile(formData.get(TURNSTILE_FIELD), "reset");
  if (bot !== "ok") return { error: bot === "failed" ? "botCheckFailed" : "botCheckUnavailable" };

  const kind = contact.includes("@") ? "email" : "phone";
  const request = await requestPasswordReset(prisma, supabasePort(locale), {
    contact: { kind, value: contact },
    locale,
    ip: await clientIp(),
    browser: kind === "phone" ? await keepBrowserId() : null,
  });
  if (!request.ok) {
    if (request.error === "refused") return { phone: contact, wait: codeWaitOf(request) };
    if (request.error === "unavailable") return { error: "codeUnavailable" };
    return request.error === "resetOff"
      ? { fieldErrors: { contact: kind === "phone" ? "resetNeedsEmail" : "resetNeedsPhone" } }
      : { error: request.error };
  }

  if (kind === "email") {
    // Started now — the browser's half of the link is a cookie on this answer —
    // and answered after the same moment whether or not the address is anyone's.
    const sending = request.send().catch(logBestEffort("password reset email"));
    after(() => sending);
    await new Promise((resolve) => setTimeout(resolve, EMAIL_ANSWER_MS));
    return { status: "emailAsked" };
  }
  const wait = codeWaitOf({ reason: null, until: request.nextAt });
  if (isDeveloperMachine()) {
    // Test mode on a developer's machine only: the code comes back to the page.
    const sent = await request.send();
    return { status: "codeAsked", phone: contact, wait, onScreen: sent.onScreen };
  }
  // After the answer: how long finding and messaging an account takes says nothing.
  after(() => request.send().catch(logBestEffort("password reset code")));
  return { status: "codeAsked", phone: contact, wait };
}

export async function resetByCodeAction(_prev: NewPasswordState, formData: FormData): Promise<NewPasswordState> {
  const parsed = codeResetSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: fieldErrorsFrom(parsed.error) };
  const { phone, code, password, locale } = parsed.data;
  const result = await resetPasswordByCode(prisma, supabasePort(locale), { phone, code, password, ip: await clientIp() });
  if (!result.ok) return { error: result.error, fieldErrors: result.fieldErrors };
  if (result.status === "emailToo") return { status: "emailToo" };
  redirect({ href: `${ROUTES.login}?reset=done`, locale });
  return {};
}

export async function resetByLinkAction(_prev: NewPasswordState, formData: FormData): Promise<NewPasswordState> {
  const parsed = linkResetSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: fieldErrorsFrom(parsed.error) };
  const { password, locale } = parsed.data;
  const user = await getCurrentUser();
  if (!user) return { error: "resetLinkEnded" };

  const supabase = await createSupabaseServerClient();
  const result = await resetPasswordByLink(
    prisma,
    {
      async setPassword(newPassword) {
        const { error } = await supabase.auth.updateUser({ password: newPassword });
        // The password it already had: hers again, and the rest of a reset still happens.
        if (!error || error.code === "same_password") return { ok: true };
        return { ok: false, code: error.code === "weak_password" ? "weakPassword" : "failed" };
      },
    },
    { user, claims: await getSessionClaims() },
    { password },
  );
  if (!result.ok) return { error: result.error, fieldErrors: result.fieldErrors };
  redirect({ href: "/", locale });
  return {};
}
