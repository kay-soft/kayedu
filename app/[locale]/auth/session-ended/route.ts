import { cookies } from "next/headers";
import { NextResponse, type NextRequest } from "next/server";

import { clearActiveCenterId, setTeacherBranchId } from "@/lib/auth/active-center";
import { isSessionCutOff, latestSessionEndReason, readSessionClaims } from "@/lib/auth/session-cutoff";
import { prisma } from "@/lib/db/client";
import { ROUTES } from "@/lib/routes";
import { createSupabaseServerClient } from "@/lib/supabase/server";

/**
 * Where a session past its cut-off lands (Y2, D-Y02) — sent here by
 * `getAppIdentity` (lib/auth/session.ts), the one place the cut-off is checked.
 * A route handler because only here can the session's cookies be cleared.
 *
 * It decides again rather than trusting the link: only a session the cut-off
 * really covers is signed out — Supabase scope "local", this session alone
 * (another device that is still allowed keeps going) — and the login page
 * says why (`?reason=`). Anything else is sent back to the app root, so a
 * link to this route cannot sign anybody out.
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ locale: string }> },
) {
  const { locale: rawLocale } = await params;
  const locale = /^[a-z]{2}$/.test(rawLocale) ? rawLocale : "";
  const prefix = locale ? `/${locale}` : "";
  const origin = new URL(request.url).origin;

  const supabase = await createSupabaseServerClient();
  const { data } = await supabase.auth.getSession();
  const session = data.session;
  if (!session) return NextResponse.redirect(new URL(`${prefix}${ROUTES.login}`, origin));

  // The stored token is not verified here, and need not be: all it can do is
  // sign its own holder out.
  const claims = readSessionClaims(session.access_token);
  if (!claims.subject) return NextResponse.redirect(new URL(`${prefix}${ROUTES.login}`, origin));
  const user = await prisma.user.findUnique({
    where: { authId: claims.subject },
    select: { id: true, sessionCutoffAt: true, sessionCutoffKeepId: true },
  });
  if (!user || !isSessionCutOff(user, claims)) return NextResponse.redirect(new URL(prefix || "/", origin));

  const reason = await latestSessionEndReason(prisma, user.id);
  // A session Supabase already revoked answers an error here; the cookies go
  // either way (signOut removes them unless the call itself failed).
  await supabase.auth.signOut({ scope: "local" });
  // Belt and braces: if that call failed, the auth cookies still go, so the
  // login page never sees this session again.
  const store = await cookies();
  for (const cookie of store.getAll()) {
    if (/^sb-.+-auth-token(\.\d+)?$/.test(cookie.name)) store.delete(cookie.name);
  }
  await clearActiveCenterId();
  await setTeacherBranchId(null);
  return NextResponse.redirect(new URL(`${prefix}${ROUTES.login}?reason=${reason}`, origin));
}
