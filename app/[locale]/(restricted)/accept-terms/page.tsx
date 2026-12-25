import type { Metadata } from "next";
import { getLocale, getTranslations } from "next-intl/server";

import { AcceptTermsForm } from "@/app/[locale]/(restricted)/accept-terms/accept-terms-form";
import { signOutAction } from "@/app/[locale]/(auth)/actions";
import { AuthCard } from "@/components/shared/auth-card";
import { SubmitButton } from "@/components/shared/submit-button";
import { getCurrentUser } from "@/lib/auth/session";
import { redirect } from "@/lib/i18n/navigation";
import { LEGAL, mustAcceptTerms } from "@/lib/legal";
import { ROUTES, safeNextPath } from "@/lib/routes";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Auth.acceptTerms");
  return { title: t("title") };
}

/**
 * "Our terms have changed" (GO1, D-GO1-5) — where the proxy sends a person's
 * next page visit when a new **final** version of the Terms and the Privacy
 * Policy is published, once per version. While the text is a draft this page
 * sends everyone on: nobody with an account is interrupted.
 */
export default async function AcceptTermsPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const locale = await getLocale();
  const next = safeNextPath((await searchParams).next) ?? undefined;
  const user = await getCurrentUser();
  if (!user) redirect({ href: ROUTES.login, locale });
  if (!mustAcceptTerms(user)) redirect({ href: next ?? "/", locale });

  const t = await getTranslations("Auth.acceptTerms");
  return (
    <AuthCard title={t("title")} description={t("description")}>
      <div className="flex flex-col gap-4">
        <AcceptTermsForm version={LEGAL.version} next={next} />
        <form action={signOutAction}>
          <input type="hidden" name="locale" value={locale} />
          <SubmitButton variant="ghost" className="h-11 w-full">
            {t("signOut")}
          </SubmitButton>
        </form>
      </div>
    </AuthCard>
  );
}
