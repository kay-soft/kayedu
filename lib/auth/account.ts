import type { Prisma, PrismaClient, User } from "@prisma/client";

// Relative imports only: `npm run check:security` runs these flows outside
// Next with a fake `AccountAuthPort`, so the gate exercises the REAL refusal
// order (rate limit → current password → collisions), not a copy of it.
import { writeAuditRow } from "../db/audit-row.ts";
import { notify } from "../db/notifications.ts";
import { WRITE_TRANSACTION_OPTIONS } from "../db/session-lifecycle.ts";
import { normalizeEmail } from "../identity.ts";
import { dedupeKeys } from "../notifications/kinds.ts";
import { checkRateLimits } from "../rate-limit.ts";
import { emailChangeMode } from "./auth-config.ts";
import { resolveAppIdentity, type AuthIdentity } from "./identity-link.ts";
import { setSessionCutoff } from "./session-cutoff.ts";

type Db = PrismaClient | Prisma.TransactionClient;
type Env = Record<string, string | undefined>;

/** What a Supabase call answered, reduced to what the account page can say. */
export type AuthPortResult = { ok: true } | { ok: false; code: "emailTaken" | "weakPassword" | "failed" };

/**
 * The Supabase operations Account settings needs (F2). The app wires the real
 * one (`app/[locale]/account/actions.ts`); the gate passes a fake. Nothing
 * here touches a cookie.
 */
export type AccountAuthPort = {
  /** True when `password` signs `email` in — on a throwaway client, never this session. */
  verifyPassword(email: string, password: string): Promise<boolean>;
  /** Sets the password of this session's login. */
  setPassword(password: string): Promise<AuthPortResult>;
  /** Ends every other session of this login; the current one stays. */
  signOutOthers(): Promise<boolean>;
  /** `direct` mode: the admin API sets the email, already confirmed. */
  setEmailConfirmed(email: string): Promise<AuthPortResult & { identity?: AuthIdentity }>;
  /** `confirm` mode: Supabase's email-change flow mails a link to the new address. */
  requestEmailChange(email: string): Promise<AuthPortResult>;
};

export type AccountCaller = {
  user: User;
  /** The login's email as Supabase holds it now — what the current password signs in with. */
  authEmail: string | null;
  /** For the per-IP rate-limit key only (SEC-27). */
  ip: string;
  /**
   * Y2 (D-Y02): this request's verified `session_id` — the session a cut-off
   * keeps ("this device stays signed in"). Null when it cannot be read; the
   * cut-off then keeps none, so even this device signs in again.
   */
  sessionId: string | null;
};

/** Runs `fn` in a transaction — or in the caller's, when `db` already is one. */
function inTransaction<T>(db: Db, fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  return "$transaction" in db ? db.$transaction(fn, WRITE_TRANSACTION_OPTIONS) : fn(db);
}

/** Message keys under `Account.errors`. */
export type AccountResult =
  | {
      ok: true;
      status:
        | "passwordChanged"
        | "emailChanged"
        | "emailChangeRequested"
        | "otherSessionsEnded";
    }
  | { ok: false; error?: string; fieldErrors?: Record<string, string> };

/**
 * The gate every credential change passes (F2): rate-limited per account and
 * per client IP **before** Supabase is asked — a wrong guess counts like any
 * other — then the current password, checked by a real password sign-in. Since
 * GO4 an Owner's data export passes it too (`app/api/center-export/route.ts`).
 */
export async function verifyCurrentPassword(
  port: Pick<AccountAuthPort, "verifyPassword">,
  caller: Pick<AccountCaller, "authEmail" | "ip"> & { user: { id: string } },
  password: string,
): Promise<AccountResult | null> {
  const allowed = await checkRateLimits([
    { name: "accountVerifyPerUser", key: caller.user.id },
    { name: "accountVerifyPerIp", key: caller.ip },
  ]);
  if (!allowed) return { ok: false, error: "rateLimited" };
  if (!caller.authEmail) return { ok: false, error: "failed" };
  if (!(await port.verifyPassword(caller.authEmail, password))) {
    return { ok: false, fieldErrors: { currentPassword: "wrongPassword" } };
  }
  return null;
}

export async function changePassword(
  db: Db,
  port: AccountAuthPort,
  caller: AccountCaller,
  input: { currentPassword: string; newPassword: string; signOutOthers: boolean },
): Promise<AccountResult> {
  const refused = await verifyCurrentPassword(port, caller, input.currentPassword);
  if (refused) return refused;
  if (input.newPassword === input.currentPassword) {
    return { ok: false, fieldErrors: { newPassword: "samePassword" } };
  }

  const set = await port.setPassword(input.newPassword);
  if (!set.ok) {
    return set.code === "weakPassword"
      ? { ok: false, fieldErrors: { newPassword: "weakPassword" } }
      : { ok: false, error: "failed" };
  }

  const othersSignedOut = input.signOutOthers ? await port.signOutOthers() : false;
  // Y2 (D-Y02): with the box ticked, the cut-off is what guarantees it — a
  // session Supabase failed to revoke is still signed out on its next request.
  // It commits with the password change's audit row; this session is kept.
  await inTransaction(db, async (tx) => {
    if (input.signOutOthers) {
      await setSessionCutoff(tx, {
        userId: caller.user.id,
        actorUserId: caller.user.id,
        keepSessionId: caller.sessionId,
        reason: "passwordChanged",
      });
    }
    await writeAuditRow(tx, {
      centerId: null,
      actorUserId: caller.user.id,
      action: "account.password.change",
      entityType: "User",
      entityId: caller.user.id,
      after: { signOutOthers: input.signOutOthers, othersSignedOut },
    });
  });
  // Y2: no "others kept" answer any more — the cut-off signs them out on
  // their next request even when Supabase's revocation failed.
  return { ok: true, status: "passwordChanged" };
}

/**
 * **The forced change after a temporary password (Y19, D-Y19).** Only for an
 * account whose `mustChangePassword` is set (`notRequired` otherwise); no
 * current password is asked — setting the temporary password cut every
 * session, so the only session that can reach here signed in with it.
 * Rate-limited like every credential change, then Supabase sets the new
 * password for this session's login, then — on one transaction — the flag is
 * cleared (only if still set) and `account.password.change` is audited with
 * `{ forced: true }`.
 */
export async function completeForcedPasswordChange(
  db: Db,
  port: Pick<AccountAuthPort, "setPassword">,
  caller: Pick<AccountCaller, "user" | "ip">,
  input: { newPassword: string },
): Promise<AccountResult> {
  if (!caller.user.mustChangePassword) return { ok: false, error: "notRequired" };
  const allowed = await checkRateLimits([
    { name: "accountVerifyPerUser", key: caller.user.id },
    { name: "accountVerifyPerIp", key: caller.ip },
  ]);
  if (!allowed) return { ok: false, error: "rateLimited" };

  const set = await port.setPassword(input.newPassword);
  if (!set.ok) {
    return set.code === "weakPassword"
      ? { ok: false, fieldErrors: { newPassword: "weakPassword" } }
      : { ok: false, error: "failed" };
  }
  await inTransaction(db, async (tx) => {
    await tx.user.updateMany({ where: { id: caller.user.id, mustChangePassword: true }, data: { mustChangePassword: false } });
    await writeAuditRow(tx, {
      centerId: null,
      actorUserId: caller.user.id,
      action: "account.password.change",
      entityType: "User",
      entityId: caller.user.id,
      after: { forced: true },
    });
  });
  return { ok: true, status: "passwordChanged" };
}

/**
 * **What a password reset leaves behind (GO2, D-GO2)** — after Supabase took the
 * new password, on one transaction: every other session of this person ends
 * (the cut-off; `keepSessionId` is the visit the emailed link opened, or null
 * after a phone code), a pending temporary-password change is done with, the
 * reset is audited (`via` only) and the person told.
 */
export async function recordPasswordReset(
  db: Db,
  input: { userId: string; via: "email" | "phone"; keepSessionId: string | null; now?: Date },
): Promise<void> {
  const now = input.now ?? new Date();
  await inTransaction(db, async (tx) => {
    await setSessionCutoff(tx, {
      userId: input.userId,
      actorUserId: input.userId,
      keepSessionId: input.keepSessionId,
      reason: "passwordChanged",
      now,
    });
    await tx.user.updateMany({ where: { id: input.userId, mustChangePassword: true }, data: { mustChangePassword: false } });
    await writeAuditRow(tx, {
      centerId: null,
      actorUserId: input.userId,
      action: "account.password.reset",
      entityType: "User",
      entityId: input.userId,
      after: { via: input.via },
    });
    await notify(tx, [
      { userId: input.userId, kind: "PASSWORD_RESET", centerId: null, payload: {}, dedupeKey: dedupeKeys.passwordReset(now) },
    ]);
  });
}

/**
 * Account → Sign-in & security → "Sign out of all other devices" (Y2, D-Y02).
 * No password: it only ever takes access away, from this person's own other
 * sessions. The cut-off (this session kept) commits first — it is the
 * guarantee; Supabase's scope "others" then revokes the other refresh tokens
 * as well, best effort. Rate-limited like the other account changes.
 */
export async function signOutOtherDevices(
  db: Db,
  port: Pick<AccountAuthPort, "signOutOthers">,
  caller: AccountCaller,
): Promise<AccountResult> {
  const allowed = await checkRateLimits([
    { name: "accountVerifyPerUser", key: caller.user.id },
    { name: "accountVerifyPerIp", key: caller.ip },
  ]);
  if (!allowed) return { ok: false, error: "rateLimited" };
  if (!caller.sessionId) return { ok: false, error: "failed" };

  await inTransaction(db, (tx) =>
    setSessionCutoff(tx, {
      userId: caller.user.id,
      actorUserId: caller.user.id,
      keepSessionId: caller.sessionId,
      reason: "signedOutEverywhere",
    }),
  );
  await port.signOutOthers();
  return { ok: true, status: "otherSessionsEnded" };
}

/**
 * Changes the login's email (F2). Refused, in this order: no mode (neither
 * confirmation nor the override is on), the same address, the rate limit, a
 * wrong current password — and only then, so the answer is no oracle for a
 * stranger, an address someone else holds:
 * - another login's `User`, or another Supabase login (Supabase refuses it);
 * - a person a branch created who has never signed in. Settings **never**
 *   links an account to a person (Z13, D-Z13: only a new sign-up links itself,
 *   by phone then email, and staff link by hand) — here the answer is "ask
 *   that branch".
 *
 * `User.email` itself changes only in `syncUserFromAuth` (`resolveAppIdentity`
 * → `syncLinkedUser`), which audits `account.email.change` with the write.
 */
export async function changeEmail(
  db: Db,
  port: AccountAuthPort,
  caller: AccountCaller,
  input: { newEmail: string; currentPassword: string },
  env: Env = process.env,
): Promise<AccountResult> {
  const mode = emailChangeMode(env);
  if (mode === "off") return { ok: false, error: "emailChangeDisabled" };

  const email = normalizeEmail(input.newEmail);
  if (!email) return { ok: false, fieldErrors: { newEmail: "required" } };
  if (email === normalizeEmail(caller.authEmail) || email === caller.user.email) {
    return { ok: false, fieldErrors: { newEmail: "sameEmail" } };
  }

  const refused = await verifyCurrentPassword(port, caller, input.currentPassword);
  if (refused) return refused;

  const holder = await db.user.findUnique({ where: { email }, select: { id: true, authId: true } });
  if (holder && holder.id !== caller.user.id) {
    return { ok: false, fieldErrors: { newEmail: holder.authId ? "emailTaken" : "emailOnBranchRecord" } };
  }

  if (mode === "confirm") {
    const requested = await port.requestEmailChange(email);
    if (!requested.ok) {
      return requested.code === "emailTaken"
        ? { ok: false, fieldErrors: { newEmail: "emailTaken" } }
        : { ok: false, error: "failed" };
    }
    return { ok: true, status: "emailChangeRequested" };
  }

  const set = await port.setEmailConfirmed(email);
  if (!set.ok || !set.identity) {
    return !set.ok && set.code === "emailTaken"
      ? { ok: false, fieldErrors: { newEmail: "emailTaken" } }
      : { ok: false, error: "failed" };
  }
  const synced = await resolveAppIdentity(db, set.identity, env);
  if (synced.kind !== "user" || synced.user.email !== email) {
    // Someone took the address between the check and the sync: the app User
    // kept the old email, so the login goes back to it too.
    if (caller.authEmail) await port.setEmailConfirmed(caller.authEmail);
    return { ok: false, fieldErrors: { newEmail: "emailTaken" } };
  }
  return { ok: true, status: "emailChanged" };
}
