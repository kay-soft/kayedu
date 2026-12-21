import { cookies } from "next/headers";

import { saveUserTheme } from "@/lib/db/account";
import { prisma } from "@/lib/db/client";
import { logBestEffort } from "@/lib/log";
import { THEME_COOKIE, THEME_COOKIE_MAX_AGE, THEME_LEFT_COOKIE, parseTheme } from "@/lib/theme";

const OPTIONS = { path: "/", maxAge: THEME_COOKIE_MAX_AGE, sameSite: "lax" } as const;

/**
 * Signing in (AA3, D-AA3-8, D-AA3-12): the person's own pick comes with them to
 * this device. An account with none takes a pick made here while signed out (the
 * sign-in page has the toggle too), but never one the last signed-in person left
 * behind: it starts light. Server Actions and Route Handlers only.
 */
export async function adoptTheme(user: { id: string; theme: string | null }): Promise<void> {
  const store = await cookies();
  const own = parseTheme(user.theme);
  const left = store.has(THEME_LEFT_COOKIE);
  if (left) store.delete(THEME_LEFT_COOKIE);
  if (own) {
    store.set(THEME_COOKIE, own, OPTIONS);
    return;
  }
  if (left) {
    store.delete(THEME_COOKIE);
    return;
  }
  const picked = parseTheme(store.get(THEME_COOKIE)?.value);
  // Best effort: a preference never stands between someone and their sign-in.
  if (picked) await saveUserTheme(prisma, user.id, picked).catch(logBestEffort("theme preference"));
}

/** Signing out: the screen stays as it was left, like the language, but belongs to nobody. */
export async function leaveTheme(): Promise<void> {
  (await cookies()).set(THEME_LEFT_COOKIE, "1", OPTIONS);
}
