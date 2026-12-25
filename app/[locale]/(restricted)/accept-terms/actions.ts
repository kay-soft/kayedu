"use server";

import { getCurrentUser } from "@/lib/auth/session";
import { prisma } from "@/lib/db/client";
import { acceptCurrentTerms } from "@/lib/db/terms-acceptance";
import { redirect } from "@/lib/i18n/navigation";
import { LEGAL } from "@/lib/legal";
import { ROUTES, safeNextPath } from "@/lib/routes";
import { acceptTermsSchema, type AcceptTermsState } from "@/lib/validation/auth";
import { fieldErrorsFrom } from "@/lib/validation/form";

/**
 * The person agrees to the version in force (GO1, D-GO1-5), for themselves:
 * the only account written is the signed-in one, whatever is posted. In
 * support mode that is the KayEdu admin's own account, never the branch's.
 */
export async function acceptTermsAction(_prev: AcceptTermsState, formData: FormData): Promise<AcceptTermsState> {
  const parsed = acceptTermsSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: fieldErrorsFrom(parsed.error) };
  const { version, locale, next } = parsed.data;
  const user = await getCurrentUser();
  if (!user) {
    redirect({ href: ROUTES.login, locale });
    return {};
  }
  // A newer text was published after this page opened: show it first.
  if (version !== LEGAL.version) {
    redirect({ href: ROUTES.acceptTerms, locale });
    return {};
  }
  await acceptCurrentTerms(prisma, user.id);
  redirect({ href: safeNextPath(next) ?? "/", locale });
  return {};
}
