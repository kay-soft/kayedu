import type { Prisma, PrismaClient, SignupIntent, User } from "@prisma/client";
import { z } from "zod";

// Relative imports only: this is the pure half of `lib/auth/session.ts` —
// "which app `User` is this login?" — kept loadable outside Next so
// `npm run check:security` runs the REAL linking rule, not a copy of it.
import { normalizeEmail } from "../identity.ts";
import { knownTermsVersion } from "../legal.ts";
import { PHONE_INPUT_MAX, normalizePhone } from "../phone.ts";
import { writeAuditRow } from "../db/audit-row.ts";
import { findLinkTarget, linkLoginToPerson, phonePlace, takeFromRecord } from "../db/account-link.ts";
import { linkChildrenOfAccount } from "../db/family-auto-link.ts";
import { phoneVerificationOn } from "./phone-verification.ts";
import { checkRateLimits } from "../rate-limit.ts";
import { WRITE_TRANSACTION_OPTIONS } from "../db/session-lifecycle.ts";
import {
  AuthMisconfiguredError,
  allowAutoConfirmDemo,
  isProductionDeployment,
  requireEmailConfirmation,
} from "./auth-config.ts";

type Db = PrismaClient | Prisma.TransactionClient;
type Env = Record<string, string | undefined>;

/** The slice of a Supabase auth user this module reads. */
export type AuthIdentity = {
  id: string;
  email?: string | null;
  email_confirmed_at?: string | null;
  /** When Supabase created the login — the auth server's own clock (GO1). */
  created_at?: string | null;
  user_metadata?: Record<string, unknown> | null;
};

/**
 * What a login resolves to (SEC-2a; Z13, D-Z13):
 * - `user` — the app `User` this login is linked to: on first sight, a
 *   person a branch created whose email equals the login's
 *   (`lib/db/account-link.ts`), else a new `User`;
 * - `unconfirmed` — `REQUIRE_EMAIL_CONFIRMATION=true` and Supabase has not
 *   confirmed the email: no app `User` at all, nothing created or linked;
 * - `blocked` — the email is already held by a different login's user.
 *
 * Z13 removed `claimPending`: no claim is ever opened.
 */
export type AppIdentity =
  | { kind: "user"; user: User }
  | { kind: "unconfirmed" }
  | { kind: "blocked" };

/**
 * Sign-up metadata is client-controlled (a direct GoTrue sign-up skips the
 * app's form), so it is parsed, trimmed and capped like any other input
 * (SEC-41). Z13 (D-Z13): the phone typed at sign-up rides here too — the
 * account's phone, normalized through lib/phone.ts (anything else is dropped).
 * It is not verified here: a WhatsApp code confirms it afterwards, while
 * verification is on (GO2, lib/auth/phone-verification.ts).
 */
const capped = (max: number) =>
  z
    .string()
    .catch("")
    .transform((value) => value.trim().slice(0, max));
const metadataSchema = z.object({
  first_name: capped(60).optional(),
  last_name: capped(60).optional(),
  full_name: capped(121).optional(),
  // Z12 (D-Z12): the Arabic name, typed on the sign-up form beside the English one.
  first_name_ar: capped(60).optional(),
  last_name_ar: capped(60).optional(),
  locale: z.enum(["ar", "en"]).catch("en").optional(),
  // F4: client-controlled like the rest — anything but one of the three
  // values is dropped. It routes onboarding and authorises nothing.
  signup_intent: z.enum(["STUDENT", "PARENT", "TEACHER"]).optional().catch(undefined),
  phone: capped(PHONE_INPUT_MAX).optional(),
  // AA4 (T35): a teacher's default subject, picked on the sign-up form — checked
  // against the catalog before it is stored, and dropped when it is not on offer.
  default_subject: z.string().trim().max(64).optional().catch(undefined),
  // GO1 (D-GO1-4): the version agreed to at sign-up — kept only when it is one
  // this app showed (lib/legal.ts) — and a student's "Are you under 15?".
  terms_version: z.string().max(40).optional().catch(undefined),
  under_15: z.boolean().optional().catch(undefined),
});

export function profileFromMetadata(identity: AuthIdentity): {
  firstName: string;
  lastName: string;
  firstNameAr: string | null;
  lastNameAr: string | null;
  locale: "ar" | "en";
  signupIntent: SignupIntent | null;
  /** Z13: E.164 (lib/phone.ts), or null when absent or not an Egyptian mobile. */
  phone: string | null;
  /** AA4: a catalog subject id as sent — never trusted; only with the TEACHER intent. */
  defaultSubjectId: string | null;
  /** GO1: a version this app really showed, or null. */
  termsVersion: string | null;
  /** GO1: only with the STUDENT intent; null = not asked. */
  declaredUnder15: boolean | null;
} {
  const parsed = metadataSchema.safeParse(identity.user_metadata ?? {});
  const meta = parsed.success ? parsed.data : {};
  const locale = meta.locale ?? "en";
  const signupIntent = meta.signup_intent ?? null;
  // Z12: the Arabic pair rides alongside, only when the form sent it.
  // Z13: so does the account's phone.
  const ar = {
    firstNameAr: meta.first_name_ar || null,
    lastNameAr: meta.last_name_ar || null,
    phone: normalizePhone(meta.phone),
    defaultSubjectId: (signupIntent === "TEACHER" && meta.default_subject) || null,
    termsVersion: knownTermsVersion(meta.terms_version),
    declaredUnder15: signupIntent === "STUDENT" ? (meta.under_15 ?? null) : null,
  };
  const first = meta.first_name ?? "";
  const last = meta.last_name ?? "";
  if (first || last) return { firstName: first || "-", lastName: last || "-", ...ar, locale, signupIntent };

  const full = meta.full_name ?? "";
  if (full) {
    const [head, ...rest] = full.split(/\s+/);
    return { firstName: head.slice(0, 60), lastName: rest.join(" ").slice(0, 60) || "-", ...ar, locale, signupIntent };
  }

  const local = (identity.email?.split("@")[0] ?? "user").slice(0, 60);
  return { firstName: local || "user", lastName: "-", ...ar, locale, signupIntent };
}

function confirmedAt(identity: AuthIdentity): Date | null {
  if (!identity.email_confirmed_at) return null;
  const date = new Date(identity.email_confirmed_at);
  return Number.isNaN(date.getTime()) ? null : date;
}

/**
 * When the person agreed (GO1): the moment the auth server created the login,
 * which is the moment the ticked form was sent — never a time the browser
 * gave. The server's own clock when that is missing or lies ahead.
 */
function agreedAt(identity: AuthIdentity, now: Date): Date {
  const created = identity.created_at ? new Date(identity.created_at) : null;
  return created && !Number.isNaN(created.getTime()) && created <= now ? created : now;
}

function isUniqueViolation(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as { code?: string }).code === "P2002";
}

/**
 * Resolves a Supabase login to its app identity (docs/02 §3, SEC-2a).
 *
 * Linking rules — the order lives here, the matching in
 * `lib/db/account-link.ts`:
 * 1. A login already linked (`User.authId`) is that user. Its email is synced
 *    only when (under REQUIRE_EMAIL_CONFIRMATION) the new email is confirmed
 *    and no other person holds it; `emailVerifiedAt` mirrors Supabase. The
 *    change is audited `account.email.change` (F2) in the same transaction.
 *    A phone or email never moves a login that is already someone.
 * 2. Z13 (D-Z13, reversing D-01; re-decided at UI2, D-UI2-1, and GO3): a new
 *    login whose **email** equals that of a person a branch created who has no
 *    login is **linked to that person at once**, in one transaction (audited
 *    `account.link`, the person told). One on a branch's record counts only
 *    while the person is nobody else's, and a login that joined as PARENT never
 *    becomes a person with a student record (D-GO3-8). Ambiguous matches link
 *    nobody. Rate-limited with the identity-lookup limit (D-08): a limit hit
 *    makes a normal account. Nobody linked: a normal account, and nothing says
 *    why. **The phone links nobody (GO3):** each branch that wrote it on a
 *    record is a question for its owner (`lib/db/phone-questions.ts`).
 * 3. Otherwise a new `User` is created for the login — with the sign-up's
 *    phone when no one holds it (`phonePlace`; GO3: a person with no login gives
 *    it up). GO2: while verification is on, a number someone else holds
 *    unconfirmed waits on `pendingPhone` until she confirms it.
 * 4. AA9 (T8, D-AA9): either way, the account's phone then links it as the
 *    parent of every child whose parent phone equals it
 *    (`lib/db/family-auto-link.ts`, behind PARENT_PHONE_AUTOLINK), on the
 *    same transaction. An email that only an unlinked person holds
 *    globally moves to the new account (it is its sign-in); one an account
 *    holds is `blocked`.
 */
export async function resolveAppIdentity(
  db: Db,
  identity: AuthIdentity,
  env: Env = process.env,
): Promise<AppIdentity> {
  const mustConfirm = requireEmailConfirmation(env);
  if (isProductionDeployment(env) && !mustConfirm && !allowAutoConfirmDemo(env)) {
    throw new AuthMisconfiguredError('REQUIRE_EMAIL_CONFIRMATION is not "true"');
  }

  const email = normalizeEmail(identity.email);
  const confirmed = confirmedAt(identity);
  if (mustConfirm && !confirmed) return { kind: "unconfirmed" };

  const linked = await db.user.findUnique({ where: { authId: identity.id } });
  if (linked) return { kind: "user", user: await syncLinkedUser(db, linked, email, confirmed) };

  const holder = email ? await db.user.findUnique({ where: { email }, select: { id: true, authId: true } }) : null;
  if (holder?.authId) return { kind: "blocked" };

  const profile = profileFromMetadata(identity);
  const terms = profile.termsVersion ? { version: profile.termsVersion, at: agreedAt(identity, new Date()) } : null;
  // Rule 2's lookup budget is the staff lookup's (D-08), per login — checked
  // before the transaction; a spent budget makes a normal account, never an error.
  const mayLook = await checkRateLimits([{ name: "identityLookupPerUser", key: `signup-link:${identity.id}` }]);
  try {
    const run = async (tx: Prisma.TransactionClient): Promise<User> => {
      // AA4 (T35): an unknown or deactivated subject is simply not kept — a
      // preference never stands between a person and their account.
      const subject = profile.defaultSubjectId
        ? await tx.catalogSubject.findFirst({ where: { id: profile.defaultSubjectId, active: true }, select: { id: true } })
        : null;
      // Rule 2: the automatic link.
      const target = mayLook ? await findLinkTarget(tx, { email, signupIntent: profile.signupIntent }) : null;
      if (target) {
        const linked = await linkLoginToPerson(tx, {
          authId: identity.id,
          email,
          emailConfirmedAt: confirmed,
          phone: profile.phone,
          firstNameAr: profile.firstNameAr,
          lastNameAr: profile.lastNameAr,
          locale: profile.locale,
          signupIntent: profile.signupIntent,
          terms,
          declaredUnder15: profile.declaredUnder15,
        }, target, new Date(), env);
        if (linked) {
          const person =
            subject && !linked.defaultSubjectId
              ? await tx.user.update({ where: { id: linked.id }, data: { defaultSubjectId: subject.id } })
              : linked;
          // AA9 (T8): a parent phone on a child's record equal to this account's phone links them.
          await linkChildrenOfAccount(tx, { userId: person.id, via: "signup" }, env);
          return person;
        }
      }

      // Rule 3: a new account. An email only an unlinked person held globally
      // is detached from them (their branch records keep it).
      const emailHolder = email ? await tx.user.findUnique({ where: { email }, select: { id: true, authId: true } }) : null;
      if (emailHolder && !emailHolder.authId) {
        await tx.user.update({ where: { id: emailHolder.id }, data: { email: null, emailVerifiedAt: null } });
      }
      const place = profile.phone ? await phonePlace(tx, profile.phone, null, env) : "free";
      if (profile.phone && place === "takes") await takeFromRecord(tx, profile.phone);
      const phoneTaken = place === "waits" || place === "taken";
      const created = await tx.user.create({
        data: {
          authId: identity.id,
          email: emailHolder?.authId ? null : email,
          emailVerifiedAt: confirmed,
          phone: phoneTaken ? null : profile.phone,
          pendingPhone: place === "waits" ? profile.phone : null,
          firstName: profile.firstName,
          lastName: profile.lastName,
          firstNameAr: profile.firstNameAr,
          lastNameAr: profile.lastNameAr,
          locale: profile.locale,
          signupIntent: profile.signupIntent,
          defaultSubjectId: subject?.id ?? null,
          termsVersion: terms?.version ?? null,
          termsAcceptedAt: terms?.at ?? null,
          declaredUnder15: profile.declaredUnder15,
        },
      });
      // AA9 (T8, D-AA9): every unlinked child whose parent phone is this
      // account's phone is linked to it (lib/db/family-auto-link.ts) — the
      // account's signupIntent is not changed. While phones are verified (GO2)
      // a new account has confirmed nothing yet, so there is nothing to link:
      // it happens when the code is right (`confirmAccountPhone`).
      if (!phoneVerificationOn(env)) await linkChildrenOfAccount(tx, { userId: created.id, via: "signup" });
      return created;
    };
    // The link reads and writes a dozen rows (audit and notices per branch):
    // the shared write budget, not the 5-second default.
    const user = "$transaction" in db ? await db.$transaction(run, WRITE_TRANSACTION_OPTIONS) : await run(db);
    return { kind: "user", user };
  } catch (error) {
    // Two first requests of the same login racing: the other one created it.
    if (!isUniqueViolation(error)) throw error;
    const winner = await db.user.findUnique({ where: { authId: identity.id } });
    if (winner) return { kind: "user", user: winner };
    return { kind: "blocked" };
  }
}

async function syncLinkedUser(
  db: Db,
  user: User,
  email: string | null,
  confirmed: Date | null,
): Promise<User> {
  const data: Prisma.UserUpdateInput = {};
  if (email && user.email !== email) {
    const taken = await db.user.findUnique({ where: { email }, select: { id: true } });
    if (!taken) {
      data.email = email;
      data.emailVerifiedAt = confirmed;
    }
  } else if (email && user.email === email) {
    const current = user.emailVerifiedAt?.getTime() ?? null;
    if ((confirmed?.getTime() ?? null) !== current) data.emailVerifiedAt = confirmed;
  }
  if (Object.keys(data).length === 0) return user;
  if (!data.email) return db.user.update({ where: { id: user.id }, data });

  // F2: an email change is audited with the write that makes it — whichever
  // path changed the login's address (Account settings' direct override, or
  // Supabase's confirmed email-change link). Ids only, never the address (D-20).
  const write = async (tx: Prisma.TransactionClient) => {
    const updated = await tx.user.update({ where: { id: user.id }, data });
    await writeAuditRow(tx, {
      centerId: null,
      actorUserId: user.id,
      action: "account.email.change",
      entityType: "User",
      entityId: user.id,
      after: { verified: confirmed !== null },
    });
    return updated;
  };
  return "$transaction" in db ? db.$transaction(write) : write(db);
}
