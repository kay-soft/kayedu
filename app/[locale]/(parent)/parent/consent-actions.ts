"use server";

import { revalidatePath } from "next/cache";

import { requireParentUser } from "@/lib/auth/tenant";
import { prisma } from "@/lib/db/client";
import { confirmConsentAsParent } from "@/lib/db/guardian-consent";
import { ROUTES } from "@/lib/routes";
import { confirmChildConsentSchema, type ParentConsentState } from "@/lib/validation/guardian-consent";

/**
 * **The parent portal's only write (GO1, D-GO1-9):** a linked parent agrees for
 * one child at one branch. The parent is the session's, never a form field; the
 * child is looked up on that parent's own active links inside
 * `confirmConsentAsParent`, which writes and audits it. `check:parent` fails on
 * any second Server Action under `app/[locale]/(parent)/`.
 */
export async function confirmChildConsentAction(
  _state: ParentConsentState,
  formData: FormData,
): Promise<ParentConsentState> {
  const { user } = await requireParentUser();
  const parsed = confirmChildConsentSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: "failed" };
  const { locale, studentProfileId } = parsed.data;
  const result = await confirmConsentAsParent(prisma, { parentUserId: user.id, studentProfileId });
  revalidatePath(`/${locale}${ROUTES.parentHome}`);
  if (!result.ok) return { error: result.error };
  return { status: "saved" };
}
