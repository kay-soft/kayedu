// Pure, and relative imports only: the start-up guard, the linking rules and
// the gates all read the same answer outside Next.
import { appOrigin } from "../app-origin.ts";
import { allowAutoConfirmDemo, isProductionDeployment, requireEmailConfirmation } from "./auth-config.ts";
import { turnstileSiteKey } from "./turnstile.ts";

/**
 * **Is a phone number proved here, and who sends the code? (GO2, D-GO2)**
 *
 * One switchboard, read by sign-in, sign-up, Account, password reset, the
 * linking rules and the start-up guard. Verification is **on** exactly when a
 * sender is chosen; with nothing set it is off and the app behaves as it did
 * before GO2.
 *
 * - `meta` — WhatsApp Cloud API, when both keys are set
 *   (`WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`) — and, since FIX2, both
 *   Turnstile keys with them: without the robot check a script could spend our
 *   messages, so it is a refused setting.
 * - `console` — `PHONE_CODE_CONSOLE=yes`: the code is printed in the terminal
 *   of a developer's machine. Refused on any deployment.
 * - `screen` — `PHONE_CODE_ON_SCREEN=yes`: **test mode**, nothing is sent and
 *   the code is shown on the page. On a deployment it works only while
 *   `ALLOW_AUTO_CONFIRM_DEMO` is on; never beside WhatsApp keys or confirmed
 *   emails. Temporary: how to delete it is in docs/14-whatsapp-setup.md.
 *
 * A setting that is refused also counts as **off** here, so a start-up guard
 * that did not run still opens nothing.
 */

type Env = Record<string, string | undefined>;

export type PhoneCodeSenderName = "meta" | "console" | "screen";

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/**
 * A developer's own machine: not Vercel, not a production deployment. A
 * production build (`next start`) counts only when the app says it lives on
 * localhost, so a server hosted elsewhere that forgot `KAYEDU_ENV` does not pass.
 */
export function isDeveloperMachine(env: Env = process.env): boolean {
  if (env.VERCEL || env.VERCEL_ENV || isProductionDeployment(env)) return false;
  if (env.NODE_ENV !== "production") return true;
  const origin = appOrigin(env);
  return origin !== null && LOCAL_HOSTS.has(new URL(origin).hostname);
}

const set = (value: string | undefined): boolean => Boolean(value?.trim());

export const whatsAppKeysSet = (env: Env = process.env): boolean =>
  set(env.WHATSAPP_ACCESS_TOKEN) && set(env.WHATSAPP_PHONE_NUMBER_ID);

export const codeOnScreenRequested = (env: Env = process.env): boolean => env.PHONE_CODE_ON_SCREEN === "yes";
export const codeInConsoleRequested = (env: Env = process.env): boolean => env.PHONE_CODE_CONSOLE === "yes";

/** Settings that must not run together, in plain words. Empty = fine. */
export function phoneCodeProblems(env: Env = process.env): string[] {
  const problems: string[] = [];
  if (codeInConsoleRequested(env) && !isDeveloperMachine(env)) {
    problems.push("PHONE_CODE_CONSOLE=yes prints codes in a terminal and works on a developer's machine only (unset it here)");
  }
  if (whatsAppKeysSet(env) && !turnstileSiteKey(env)) {
    problems.push("the WhatsApp keys are set without the robot check: set TURNSTILE_SITE_KEY and TURNSTILE_SECRET_KEY too (docs/16-go-live.md)");
  }
  if (codeOnScreenRequested(env)) {
    if (set(env.WHATSAPP_ACCESS_TOKEN) || set(env.WHATSAPP_PHONE_NUMBER_ID)) {
      problems.push("PHONE_CODE_ON_SCREEN=yes (test mode) is set beside WhatsApp keys: remove one of them");
    }
    if (requireEmailConfirmation(env)) {
      problems.push('PHONE_CODE_ON_SCREEN=yes (test mode) is set while REQUIRE_EMAIL_CONFIRMATION="true": remove test mode');
    }
    if (!isDeveloperMachine(env) && !allowAutoConfirmDemo(env)) {
      problems.push("PHONE_CODE_ON_SCREEN=yes (test mode) works on a deployment only while ALLOW_AUTO_CONFIRM_DEMO=yes: remove test mode");
    }
  }
  return problems;
}

/** Who sends the code, or null while verification is off. */
export function phoneCodeSender(env: Env = process.env): PhoneCodeSenderName | null {
  if (phoneCodeProblems(env).length > 0) return null;
  if (codeOnScreenRequested(env)) return "screen";
  if (codeInConsoleRequested(env)) return "console";
  return whatsAppKeysSet(env) ? "meta" : null;
}

/** Whether phone numbers are proved with a code on this deployment. */
export function phoneVerificationOn(env: Env = process.env): boolean {
  return phoneCodeSender(env) !== null;
}

/**
 * The ways "Forgot password?" can work here. Email: only when email really
 * works. Phone: only while verification is on — and never in test mode on a
 * deployment, where anyone could read the code for another person's number.
 */
export type ResetWays = { email: boolean; phone: boolean };

export function resetWays(env: Env = process.env): ResetWays {
  const sender = phoneCodeSender(env);
  return {
    email: requireEmailConfirmation(env),
    phone: sender !== null && (sender !== "screen" || isDeveloperMachine(env)),
  };
}

/** The start-up half: refuses to serve with a dangerous mix, and says what is on. Never prints a key. */
export function enforcePhoneCodeSettings(env: Env = process.env): void {
  const problems = phoneCodeProblems(env);
  if (problems.length > 0) throw new Error(`KayEdu phone codes are misconfigured: ${problems.join("; ")}`);
  if (phoneCodeSender(env) === "screen") {
    console.warn(
      "\n!!! KayEdu: PHONE_CODE_ON_SCREEN=yes — test mode. Phone codes are SHOWN ON THE PAGE and nothing is sent. " +
        "Anyone can confirm any number. Remove it before a real centre (docs/14-whatsapp-setup.md). !!!\n",
    );
  }
  if (set(env.WHATSAPP_ACCESS_TOKEN) !== set(env.WHATSAPP_PHONE_NUMBER_ID)) {
    console.warn("[kayedu] Only one of the two WhatsApp keys is set, so phone verification is off (docs/14-whatsapp-setup.md).");
  }
}

/** The phone columns of an account that these rules read. */
export type AccountPhoneFields = { phone: string | null; pendingPhone: string | null; phoneConfirmedAt: Date | null };

/**
 * The number an account shows as its own: while verification is on, the one it
 * is waiting to confirm, else `phone`. While it is off, `phone` alone.
 */
export function accountPhone(user: AccountPhoneFields, env: Env = process.env): string | null {
  return phoneVerificationOn(env) ? (user.pendingPhone ?? user.phone) : user.phone;
}

/** The number this account still has to confirm, or null (verification off, no number, already confirmed). */
export function phoneToConfirm(user: AccountPhoneFields, env: Env = process.env): string | null {
  if (!phoneVerificationOn(env)) return null;
  return user.pendingPhone ?? (user.phoneConfirmedAt ? null : user.phone);
}

/**
 * The extra test a stored `User.phone` must pass before it may sign in, link or
 * address anything: confirmed, while verification is on. While it is off
 * nothing can be confirmed, so there is no extra test (before GO2).
 */
export function confirmedPhoneWhere(env: Env = process.env): { phoneConfirmedAt?: { not: null } } {
  return phoneVerificationOn(env) ? { phoneConfirmedAt: { not: null } } : {};
}
