import createMiddleware from "next-intl/middleware";
import type { NextRequest } from "next/server";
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
  const response = handleI18n(request);
  try {
    return await refreshSupabaseSession(request, response);
  } catch (error) {
    logBestEffort("proxy session refresh")(error);
    return response;
  }
}

export const config = {
  matcher: ["/((?!api|_next|_vercel|.*\\..*).*)"],
};
