import createMiddleware from "next-intl/middleware";
import type { NextRequest, NextResponse } from "next/server";
import { contentSecurityPolicy, isStaticPage } from "@/lib/csp";
import { routing } from "@/lib/i18n/routing";
import { logBestEffort } from "@/lib/log";
import { refreshSupabaseSession } from "@/lib/supabase/proxy";

const handleI18n = createMiddleware(routing);

/**
 * Runs on every page request: resolve the locale first, then refresh the
 * Supabase session onto that same response so its rewrite/redirect survives.
 *
 * Z1 (D-Z01): fail safe, never closed for everyone. The proxy runs on the
 * Node.js runtime (Next 16), so its Prisma reads (Y2 access notices, Y19
 * account status) are supported on Vercel and each already fails open; this
 * catch covers the rest — the auth client, a cookie write. A failure here
 * logs and lets the request through to the page, where `getAppIdentity`
 * holds the same rules (the ban, the forced change, the session cut-off).
 */
export async function proxy(request: NextRequest) {
  // English is the default for everyone who has not picked (D-AA3-12): the
  // device's language is not a pick, so next-intl never sees it. The
  // `NEXT_LOCALE` cookie, which is one, still counts.
  request.headers.delete("accept-language");
  const policy = pagePolicy(request);
  // Next reads the nonce from the request's own copy and puts it on every
  // inline script it writes (GO4, lib/csp.ts).
  if (policy) request.headers.set(CSP, policy);
  else request.headers.delete(CSP);
  const response = handleI18n(request);
  try {
    return withPolicy(await refreshSupabaseSession(request, response), policy);
  } catch (error) {
    logBestEffort("proxy session refresh")(error);
    return withPolicy(response, policy);
  }
}

const CSP = "content-security-policy";

/** The page's own policy, with a number made for this request; null for a page made ahead of time. */
function pagePolicy(request: NextRequest): string | null {
  const [, , ...rest] = request.nextUrl.pathname.split("/");
  if (isStaticPage(`/${rest.join("/")}`)) return null;
  return contentSecurityPolicy(Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString("base64"));
}

function withPolicy(response: NextResponse, policy: string | null): NextResponse {
  if (policy) response.headers.set(CSP, policy);
  return response;
}

export const config = {
  matcher: ["/((?!api|_next|_vercel|.*\\..*).*)"],
};
