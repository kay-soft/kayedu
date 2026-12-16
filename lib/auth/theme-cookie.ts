import { cookies } from "next/headers";

import { saveUserTheme } from "@/lib/db/account";
import { prisma } from "@/lib/db/client";
import { logBestEffort } from "@/lib/log";
import { THEME_COOKIE, THEME_COOKIE_MAX_AGE, parseTheme } from "@/lib/theme";

/**
 * Signing in (AA3, D-AA3-8): the person's own pick comes with them to this
 * device. An account with none takes the pick made here while signed out — the
 * sign-in page has the toggle too. Server Actions and Route Handlers only.
 */
export async function adoptTheme(user: { id: string; theme: string | null }): Promise<void> {
  const store = await cookies();
  const own = parseTheme(user.theme);
  if (own !== "system") {
    store.set(THEME_COOKIE, own, { path: "/", maxAge: THEME_COOKIE_MAX_AGE, sameSite: "lax" });
    return;
  }
  const picked = parseTheme(store.get(THEME_COOKIE)?.value);
  // Best effort: a preference never stands between someone and their sign-in.
  if (picked !== "system") await saveUserTheme(prisma, user.id, picked).catch(logBestEffort("theme preference"));
}

/** Signing out: the next person on this device starts from the device's own setting. */
export async function forgetTheme(): Promise<void> {
  (await cookies()).delete(THEME_COOKIE);
}
