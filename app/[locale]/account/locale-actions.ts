"use server";

import { getCurrentUser } from "@/lib/auth/session";
import { saveUserLocale } from "@/lib/db/account";
import { prisma } from "@/lib/db/client";
import { localeSchema } from "@/lib/validation/auth";

/**
 * The language toggle saves the chosen language to the signed-in person's own
 * `User.locale` (Y1, D-Y01), so the next sign-in lands in the language they
 * last used. Own row only — the id comes from the session, never the client —
 * and no audit (a preference). A guest, or a value that is not a locale, does
 * nothing: the `NEXT_LOCALE` cookie already carries a guest's choice.
 */
export async function saveOwnLocaleAction(locale: string): Promise<{ saved: boolean }> {
  const parsed = localeSchema.safeParse(locale);
  if (!parsed.success) return { saved: false };
  const user = await getCurrentUser();
  if (!user) return { saved: false };
  await saveUserLocale(prisma, user.id, parsed.data);
  return { saved: true };
}
