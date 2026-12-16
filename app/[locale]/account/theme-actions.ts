"use server";

import { getCurrentUser } from "@/lib/auth/session";
import { saveUserTheme } from "@/lib/db/account";
import { prisma } from "@/lib/db/client";
import { themeSchema } from "@/lib/validation/auth";

/**
 * The light/dark toggle saves the pick to the signed-in person's own
 * `User.theme` (AA3, D-AA3-8), as `saveOwnLocaleAction` does for the language:
 * own row only — the id comes from the session, never the client — and no audit
 * (a preference). A guest, or a value that is not a theme, does nothing: the
 * `kayedu_theme` cookie already carries the pick.
 */
export async function saveOwnThemeAction(theme: string): Promise<{ saved: boolean }> {
  const parsed = themeSchema.safeParse(theme);
  if (!parsed.success) return { saved: false };
  const user = await getCurrentUser();
  if (!user) return { saved: false };
  await saveUserTheme(prisma, user.id, parsed.data);
  return { saved: true };
}
