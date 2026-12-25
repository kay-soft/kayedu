import { cache } from "react";
import { getLocale } from "next-intl/server";
import type { User as AuthUser } from "@supabase/supabase-js";
import type { User } from "@prisma/client";
import { saveAccountDay } from "@/lib/db/account";
import { prisma } from "@/lib/db/client";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { supabaseEnv } from "@/lib/supabase/env";
import { resolveAppIdentity, type AppIdentity } from "@/lib/auth/identity-link";
import { isSessionCutOff, readSessionClaims, type SessionClaims } from "@/lib/auth/session-cutoff";
import { accountRestriction, restrictedPath } from "@/lib/auth/account-status";
import { redirect } from "@/lib/i18n/navigation";
import { logBestEffort } from "@/lib/log";
import { ROUTES } from "@/lib/routes";

type VerifiedAuth = {
  user: AuthUser | null;
  /** The claims of the token the auth server just verified (Y2) — read locally, no second call. */
  claims: SessionClaims;
};

const NO_CLAIMS: SessionClaims = { sessionId: null, signedInAt: null };

/**
 * Leaves a cut-off session (Y2, D-Y02): the session-ended route signs it out
 * (scope "local"), clears its cookies and lands on `/login?reason=<key>`. A
 * Server Component cannot clear a cookie, so this is always a redirect there.
 */
async function leaveCutOffSession(): Promise<never> {
  redirect({ href: ROUTES.sessionEnded, locale: await getLocale() });
  throw new Error("redirect failed");
}

/**
 * The request's login, verified by the auth server (`getUser(token)`), and the
 * claims of that very token. The session is read first (refreshed once if it
 * has expired) and that one token is what is verified, so the claims are the
 * verified token's own.
 *
 * Y2: a session the auth server refuses (Supabase already revoked it) is the
 * proxy's to label — it still has the cookie (`endedByCutoff`).
 */
const getVerifiedAuth = cache(async (): Promise<VerifiedAuth> => {
  if (!supabaseEnv()) return { user: null, claims: NO_CLAIMS };
  const supabase = await createSupabaseServerClient();
  const { data: sessionData } = await supabase.auth.getSession();
  const token = sessionData.session?.access_token;
  if (!token) return { user: null, claims: NO_CLAIMS };

  const claims = readSessionClaims(token);
  const { data, error } = await supabase.auth.getUser(token);
  // A session Supabase already ended never reaches here with its reason: the
  // proxy answered that request (`endedByCutoff`, lib/supabase/proxy.ts).
  if (!error && data.user) return { user: data.user, claims };
  return { user: null, claims: NO_CLAIMS };
});

/** The Supabase auth user for this request, or null when signed out. */
export const getAuthUser = cache(async (): Promise<AuthUser | null> => (await getVerifiedAuth()).user);

/** The verified session's id and sign-in time (Y2) — what a cut-off keeps or compares. */
export const getSessionClaims = cache(async (): Promise<SessionClaims> => (await getVerifiedAuth()).claims);

/**
 * Mirrors a Supabase login into our `User` table (docs/02 §3). The linking
 * rules live in `lib/auth/identity-link.ts` and `lib/db/account-link.ts`
 * (Z13, D-Z13): a new login is linked at once to a person a branch created
 * whose phone — then email — equals its own, never to one who has a login.
 */
export function syncUserFromAuth(authUser: AuthUser): Promise<AppIdentity> {
  return resolveAppIdentity(prisma, authUser);
}

/**
 * What this request's login resolves to — see `AppIdentity`. Null when signed out.
 *
 * **The session cut-off lives here (Y2, D-Y02)** — the one path every
 * experience, gate, Server Action and route handler resolves its user through
 * (`getCurrentUser`, `getTenantContext`, the `require*User` gates). The `User`
 * row is already loaded, so an account with no cut-off pays nothing; one with
 * a cut-off compares it with the verified token's claims, and a session past
 * it never reaches a page.
 *
 * Y19 (D-Y19): **the account-status gate lives here too**, right after the
 * cut-off — a banned account is sent to "Your account is suspended", one with
 * a temporary password to the forced change, from every page, Server Action
 * and route handler alike (`lib/auth/account-status.ts`). The `User` row is
 * already loaded, so it costs nothing.
 *
 * GO2 (D-GO2): a request that gets past both is a signed-in visit, so the day
 * is saved here — the first one of the day only.
 */
export const getAppIdentity = cache(async (): Promise<AppIdentity | null> => {
  const identity = await getCutOffCheckedIdentity();
  if (identity?.kind === "user") {
    const restriction = accountRestriction(identity.user);
    if (restriction) {
      redirect({ href: restrictedPath(restriction), locale: await getLocale() });
      throw new Error("redirect failed");
    }
    await saveAccountDay(prisma, identity.user).catch(logBestEffort("account day"));
  }
  return identity;
});

/**
 * The login's `User`, after Y2's cut-off (D-Y02) — the shared first half of
 * `getAppIdentity` and `getRestrictedAccountUser`. A session past the cut-off
 * never gets further than this.
 */
const getCutOffCheckedIdentity = cache(async (): Promise<AppIdentity | null> => {
  const { user: authUser, claims } = await getVerifiedAuth();
  if (!authUser) return null;
  const identity = await syncUserFromAuth(authUser);
  if (identity.kind === "user" && isSessionCutOff(identity.user, claims)) await leaveCutOffSession();
  return identity;
});

/**
 * Y19 (D-Y19): the signed-in `User` **without** the account-status gate (the
 * cut-off still applies) — only for the suspended page, the forced-change page
 * and its action, which are where that gate sends a restricted account. Never
 * a page or action anyone else reaches: `check:security` lists its callers.
 */
export const getRestrictedAccountUser = cache(async (): Promise<User | null> => {
  const identity = await getCutOffCheckedIdentity();
  return identity?.kind === "user" ? identity.user : null;
});

/**
 * The app-side User for this request. Null when signed out — and also while a
 * login has no app user yet (an unconfirmed email under
 * REQUIRE_EMAIL_CONFIRMATION, or an email another account holds): such a
 * login reaches nothing that needs a `User`.
 */
export const getCurrentUser = cache(async (): Promise<User | null> => {
  const identity = await getAppIdentity();
  return identity?.kind === "user" ? identity.user : null;
});
