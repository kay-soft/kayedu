import type { PrismaClient, User } from "@prisma/client";

// Relative imports only: `npm run check:phone-verification` runs these flows
// outside Next with a fake port, so the gate exercises the real order of checks.
import { accountByConfirmedPhone, utcDay } from "../db/account.ts";
import { checkPhoneCode, forgetPhoneCode, returnPhoneCode, sendPhoneCode, spendPhoneCode } from "../db/phone-codes.ts";
import { PASSWORD_RESET_PHONE_ONLY_DAYS, PASSWORD_RESET_VISIT_MINUTES } from "../limits.ts";
import type { PhoneCodeSender } from "../phone-code/index.ts";
import { checkRateLimits } from "../rate-limit.ts";
import { recordPasswordReset, type AuthPortResult } from "./account.ts";
import { resetWays } from "./phone-verification.ts";
import type { SessionClaims } from "./session-cutoff.ts";

/**
 * **"Forgot password?" (GO2, D-GO2)** — by a link to the account's email, or by
 * a WhatsApp code to its confirmed phone (`resetWays` says which exist here).
 *
 * - **The answer never says whether an account exists.** Asking always gets the
 *   same sentence, after a time that does not depend on it: a phone is looked up
 *   after the answer (`send`), an email only by Supabase. A wrong code gets the
 *   same words, and costs the same work, with and without an account.
 * - **The 60-day rule.** A phone number can pass to a stranger. The code alone
 *   is enough only while the account was open in the last
 *   `PASSWORD_RESET_PHONE_ONLY_DAYS` days (`User.lastUsedOn`; unknown counts as
 *   not used). Otherwise — and always for a KayEdu admin — a right code only
 *   sends a link to the account's email, which must be opened too. Where email
 *   does not work yet, it is refused: ask KayEdu.
 * - A suspended account gets the same answer; no code is sent, and a link opens
 *   only its "suspended" page.
 * - Every reset ends the person's other sessions, is audited and told
 *   (`recordPasswordReset`).
 *
 * Asking for a reset, or a wrong code, is never "use" (`saveAccountDay`).
 */

type Env = Record<string, string | undefined>;

/** The Supabase calls a reset needs — the app wires the real ones, the gate a fake. */
export type PasswordResetPort = {
  /** Mails a reset link. Whoever asks by email is never told whether it was sent. */
  sendResetLink(email: string): Promise<boolean>;
  /** Sets a login's password by its id — for a reset by phone code, which has no session. */
  setPasswordOf(authId: string, password: string): Promise<AuthPortResult>;
};

export type ResetContact = { kind: "email" | "phone"; value: string };

export type ResetRequest =
  | { ok: false; error: "rateLimited" | "resetOff" }
  /** `send` does the rest — after the answer, so its time says nothing. `onScreen` in test mode only. */
  | { ok: true; send: () => Promise<{ onScreen?: string }> };

/** Asks for a link or a code. Counted per contact and per address before anything is looked up. */
export async function requestPasswordReset(
  db: PrismaClient,
  port: Pick<PasswordResetPort, "sendResetLink">,
  input: { contact: ResetContact; locale: "ar" | "en"; ip: string },
  env: Env = process.env,
  options: { sender?: PhoneCodeSender | null; now?: Date } = {},
): Promise<ResetRequest> {
  const { contact } = input;
  if (!resetWays(env)[contact.kind]) return { ok: false, error: "resetOff" };
  const allowed = await checkRateLimits([
    { name: "resetPerIp", key: input.ip },
    { name: contact.kind === "email" ? "resetPerEmail" : "resetPerPhone", key: contact.value },
  ]);
  if (!allowed) return { ok: false, error: "rateLimited" };

  return {
    ok: true,
    send: async () => {
      if (contact.kind === "email") {
        await port.sendResetLink(contact.value);
        return {};
      }
      const account = await accountByConfirmedPhone(db, contact.value, env);
      if (!account || account.bannedAt) return {};
      const sent = await sendPhoneCode(
        db,
        { phone: contact.value, userId: account.id, purpose: "RESET", locale: input.locale, ip: input.ip },
        env,
        options.sender,
        options.now,
      );
      return sent.ok && sent.onScreen ? { onScreen: sent.onScreen } : {};
    },
  };
}

/** Whether the phone code alone is enough for this account (the 60-day rule). */
export function phoneAloneIsEnough(user: Pick<User, "isPlatformAdmin" | "lastUsedOn">, now: Date = new Date()): boolean {
  if (user.isPlatformAdmin || !user.lastUsedOn) return false;
  const days = (utcDay(now).getTime() - utcDay(user.lastUsedOn).getTime()) / (24 * 60 * 60 * 1000);
  return days <= PASSWORD_RESET_PHONE_ONLY_DAYS;
}

export type CodeResetResult =
  /** `done` — the new password works. `emailToo` — a link went to the account's email; it must be opened. */
  | { ok: true; status: "done" | "emailToo" }
  | { ok: false; error?: "rateLimited" | "resetOff" | "failed" | "resetAskKayEdu"; fieldErrors?: { code?: "codeInvalid"; password?: "weakPassword" } };

/** The second half by phone: the code, and the new password. */
export async function resetPasswordByCode(
  db: PrismaClient,
  port: PasswordResetPort,
  input: { phone: string; code: string; password: string; ip: string },
  env: Env = process.env,
  now: Date = new Date(),
): Promise<CodeResetResult> {
  const ways = resetWays(env);
  if (!ways.phone) return { ok: false, error: "resetOff" };
  if (!(await checkRateLimits([{ name: "phoneCodeTryPerIp", key: input.ip }]))) return { ok: false, error: "rateLimited" };

  const found = await accountByConfirmedPhone(db, input.phone, env);
  const account = found && !found.bannedAt ? found : null;
  const live = await checkPhoneCode(db, { phone: input.phone, userId: account?.id ?? null, purpose: "RESET", code: input.code }, now);
  if (!account?.authId || !live || !(await spendPhoneCode(db, live, now))) return { ok: false, fieldErrors: { code: "codeInvalid" } };

  if (!phoneAloneIsEnough(account, now)) {
    const emailed = ways.email && account.email !== null && (await port.sendResetLink(account.email));
    if (emailed || !ways.email || !account.email) {
      await forgetPhoneCode(db, live);
      return emailed ? { ok: true, status: "emailToo" } : { ok: false, error: "resetAskKayEdu" };
    }
    await returnPhoneCode(db, live);
    return { ok: false, error: "failed" };
  }

  const set = await port.setPasswordOf(account.authId, input.password);
  if (!set.ok) {
    // The password was refused, so the code is still hers to use.
    await returnPhoneCode(db, live);
    return set.code === "weakPassword" ? { ok: false, fieldErrors: { password: "weakPassword" } } : { ok: false, error: "failed" };
  }
  await recordPasswordReset(db, { userId: account.id, via: "phone", keepSessionId: null, now });
  await forgetPhoneCode(db, live);
  return { ok: true, status: "done" };
}

/**
 * Whether this visit may choose a new password without the current one: it was
 * opened by an emailed link less than `PASSWORD_RESET_VISIT_MINUTES` ago, and
 * has not done so already — a reset keeps this session alone
 * (`sessionCutoffKeepId`), which closes it. One link, one new password.
 */
export function resetVisitOpen(user: Pick<User, "sessionCutoffKeepId">, claims: SessionClaims, now: Date = new Date()): boolean {
  if (!claims.sessionId || !claims.openedByLinkAt) return false;
  if (user.sessionCutoffKeepId === claims.sessionId) return false;
  return now.getTime() / 1000 - claims.openedByLinkAt <= PASSWORD_RESET_VISIT_MINUTES * 60;
}

/** The second half by email: the visit the link opened chooses the new password. */
export async function resetPasswordByLink(
  db: PrismaClient,
  port: { setPassword(password: string): Promise<AuthPortResult> },
  caller: { user: User; claims: SessionClaims },
  input: { password: string },
  now: Date = new Date(),
): Promise<{ ok: true } | { ok: false; error?: "resetLinkEnded" | "failed"; fieldErrors?: { password: "weakPassword" } }> {
  if (!resetVisitOpen(caller.user, caller.claims, now)) return { ok: false, error: "resetLinkEnded" };
  const set = await port.setPassword(input.password);
  if (!set.ok) {
    return set.code === "weakPassword" ? { ok: false, fieldErrors: { password: "weakPassword" } } : { ok: false, error: "failed" };
  }
  await recordPasswordReset(db, { userId: caller.user.id, via: "email", keepSessionId: caller.claims.sessionId, now });
  return { ok: true };
}
