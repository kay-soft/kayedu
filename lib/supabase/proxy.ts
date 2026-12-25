import { NextResponse, type NextRequest } from "next/server";
import { createServerClient } from "@supabase/ssr";
import { supabaseCookieOptions, supabaseEnv } from "@/lib/supabase/env";
import { storedAccessToken } from "@/lib/supabase/stored-session";
import { isSessionCutOff, latestSessionEndReason, readSessionClaims } from "@/lib/auth/session-cutoff";
import { accountRestriction, isRestrictionExempt, restrictedPath, termsQuestionPath } from "@/lib/auth/account-status";
import { routing } from "@/lib/i18n/routing";
import { ROUTES } from "@/lib/routes";
import { prisma } from "@/lib/db/client";
import { logBestEffort } from "@/lib/log";
import {
  ACCESS_NOTICE_FLASH_COOKIE,
  ACCESS_NOTICE_MAX,
  ACCESS_NOTICE_SEEN_COOKIE,
} from "@/lib/ui/access-notice-cookie";

const FLASH_MAX_AGE = 60 * 5; // five minutes: only until the next navigation
const SEEN_MAX_AGE = 60 * 60 * 24 * 90;

/** A prefetch is no click: it must not use up a notice nobody sees yet. */
function isPrefetch(request: NextRequest): boolean {
  return (
    request.headers.get("next-router-prefetch") === "1" ||
    request.headers.get("purpose") === "prefetch" ||
    request.headers.get("sec-purpose")?.includes("prefetch") === true
  );
}

/**
 * Y2 (D-Y02): flags the access notices this browser has not shown yet. A role
 * or access change already applies on the next request (M12); this is how
 * the next click also *says* so, whatever page it lands on — the shells'
 * layouts do not re-render on a client navigation, the proxy runs on every
 * one. One indexed read per page request of a signed-in person: their own
 * `ACCESS_CHANGED` rows newer than both this session's sign-in and the last
 * one flagged here. Best effort: a failed read flags nothing.
 */
async function flagAccessNotices(
  request: NextRequest,
  response: NextResponse,
  authId: string,
  signedInAt: number | null,
): Promise<void> {
  const seen = Number(request.cookies.get(ACCESS_NOTICE_SEEN_COOKIE)?.value ?? 0);
  const since = Math.max(Number.isFinite(seen) ? seen : 0, signedInAt ? signedInAt * 1000 : 0);
  try {
    const rows = await prisma.notification.findMany({
      where: { kind: "ACCESS_CHANGED", createdAt: { gt: new Date(since) }, dismissedAt: null, user: { authId } },
      orderBy: { createdAt: "asc" },
      select: { id: true, createdAt: true },
      take: ACCESS_NOTICE_MAX,
    });
    if (rows.length === 0) return;
    const secure = process.env.NODE_ENV === "production";
    response.cookies.set(ACCESS_NOTICE_FLASH_COOKIE, rows.map((row) => row.id).join("."), {
      path: "/",
      sameSite: "lax",
      secure,
      httpOnly: false,
      maxAge: FLASH_MAX_AGE,
    });
    response.cookies.set(ACCESS_NOTICE_SEEN_COOKIE, String(rows[rows.length - 1].createdAt.getTime()), {
      path: "/",
      sameSite: "lax",
      secure,
      httpOnly: true,
      maxAge: SEEN_MAX_AGE,
    });
  } catch (error) {
    // A notice is information; a request is never refused over it.
    logBestEffort("access notice flag")(error);
  }
}

/**
 * Y2 (D-Y02): a session **Supabase has already ended** — "Sign out other
 * devices" revokes the others (scope "others"), and a revoked session's
 * refresh is refused after its access token expires — is cleared by the auth
 * client before any page runs, so no page could say why. Here, while the
 * request still carries the old cookie, the stored token's claims and the
 * `User` row answer whether a cut-off ended it (one read, only on that
 * refusal); if so the browser goes straight to sign-in with the reason and
 * its auth cookies deleted. A *live* session past the cut-off is not this
 * case: `getAppIdentity` signs that one out (lib/auth/session.ts). A Server
 * Action post is left to the action (a redirect would break its fetch).
 */
async function endedByCutoff(request: NextRequest, storedToken: string): Promise<NextResponse | null> {
  if (request.headers.has("next-action") || isPrefetch(request)) return null;
  const claims = readSessionClaims(storedToken);
  if (!claims.subject) return null;
  try {
    const user = await prisma.user.findUnique({
      where: { authId: claims.subject },
      select: { id: true, sessionCutoffAt: true, sessionCutoffKeepId: true },
    });
    if (!user || !isSessionCutOff(user, claims)) return null;
    const reason = await latestSessionEndReason(prisma, user.id);
    const segment = request.nextUrl.pathname.split("/")[1] ?? "";
    const locale = (routing.locales as readonly string[]).includes(segment) ? segment : routing.defaultLocale;
    const redirect = NextResponse.redirect(new URL(`/${locale}${ROUTES.login}?reason=${reason}`, request.url));
    for (const cookie of request.cookies.getAll()) {
      if (/^sb-.+-auth-token(\.\d+)?$/.test(cookie.name)) redirect.cookies.delete(cookie.name);
    }
    return redirect;
  } catch (error) {
    logBestEffort("session cut-off notice")(error);
    return null;
  }
}

/** The request's locale segment and the locale-less rest of its path. */
function splitLocale(request: NextRequest): { locale: string; path: string } {
  const segments = request.nextUrl.pathname.split("/");
  const segment = segments[1] ?? "";
  if ((routing.locales as readonly string[]).includes(segment)) {
    return { locale: segment, path: `/${segments.slice(2).join("/")}`.replace(/\/+$/, "") || "/" };
  }
  return { locale: routing.defaultLocale, path: request.nextUrl.pathname.replace(/\/+$/, "") || "/" };
}

/**
 * Y19 (D-Y19): a banned account, or one that must change a temporary
 * password, is sent from **every page** — public Explore pages included — to
 * its one page (`lib/auth/account-status.ts`). One indexed read of the
 * person's own `User` row per signed-in page request. `getAppIdentity` holds
 * the same rule for every Server Action and route handler, so an action post
 * is left to it here (a redirect would break its fetch). Fails open on a read
 * error: the server-side gate still refuses everything.
 */
async function restrictedRedirect(request: NextRequest, authId: string): Promise<NextResponse | null | "restricted"> {
  if (request.headers.has("next-action")) return null;
  try {
    const user = await prisma.user.findUnique({
      where: { authId },
      select: { bannedAt: true, mustChangePassword: true, termsVersion: true },
    });
    const restriction = accountRestriction(user);
    const { locale, path } = splitLocale(request);
    if (!restriction) {
      // GO1 (D-GO1-5): a new final version of the legal pages is asked about
      // once, on the next page opened — then back to where they were going.
      const question = isPrefetch(request) ? null : termsQuestionPath(user, path);
      if (!question) return null;
      const target = new URL(`/${locale}${question}`, request.url);
      target.searchParams.set("next", `${path}${request.nextUrl.search}`);
      return NextResponse.redirect(target);
    }
    if (isRestrictionExempt(path, restriction)) return "restricted";
    return NextResponse.redirect(new URL(`/${locale}${restrictedPath(restriction)}`, request.url));
  } catch (error) {
    logBestEffort("account status check")(error);
    return null;
  }
}

/**
 * Refreshes the Supabase auth session and writes any rotated cookies onto the
 * response the i18n proxy already produced (so its rewrite/redirect survives).
 *
 * No-ops when Supabase env is absent so the app still boots locally.
 */
export async function refreshSupabaseSession(
  request: NextRequest,
  response: NextResponse,
): Promise<NextResponse> {
  const env = supabaseEnv();
  if (!env) return response;

  const supabase = createServerClient(env.url, env.anonKey, {
    cookieOptions: supabaseCookieOptions(),
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet) {
        for (const { name, value, options } of cookiesToSet) {
          response.cookies.set(name, value, options);
        }
      },
    },
  });

  // Y2: what the cookie held before the client touched it (see `endedByCutoff`).
  const stored = storedAccessToken(request.cookies.getAll());

  // Reading the session is what triggers the token refresh; verifying that
  // token is what the old bare `getUser()` did.
  const { data: sessionData } = await supabase.auth.getSession();
  const token = sessionData.session?.access_token;
  const verified = token ? await supabase.auth.getUser(token) : null;
  if (!verified || verified.error || !verified.data.user) {
    return (stored ? await endedByCutoff(request, stored) : null) ?? response;
  }
  const { data } = verified;

  // Y19: a restricted account goes to its one page and is flagged nothing.
  const restricted = await restrictedRedirect(request, data.user.id);
  if (restricted === "restricted") return response;
  if (restricted) {
    for (const cookie of response.cookies.getAll()) restricted.cookies.set(cookie);
    return restricted;
  }

  if (isPrefetch(request)) return response;

  await flagAccessNotices(request, response, data.user.id, readSessionClaims(token).signedInAt);
  return response;
}
