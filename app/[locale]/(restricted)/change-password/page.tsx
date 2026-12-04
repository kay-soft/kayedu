import type { Metadata } from "next";
import { getLocale, getTranslations } from "next-intl/server";

import { ForcedPasswordForm } from "@/app/[locale]/(restricted)/change-password/forced-password-form";
import { signOutAction } from "@/app/[locale]/(auth)/actions";
import { AuthCard } from "@/components/shared/auth-card";
import { SubmitButton } from "@/components/shared/submit-button";
import { accountRestriction, restrictedPath } from "@/lib/auth/account-status";
import { getRestrictedAccountUser } from "@/lib/auth/session";
import { redirect } from "@/lib/i18n/navigation";
import { ROUTES } from "@/lib/routes";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Auth.forcedPassword");
  return { title: t("title") };
}

/**
 * The forced password change (Y19, D-Y19) — where every request of an account
 * with a temporary password lands until a new one is chosen. Nothing else is
 * reachable from here but Sign out.
 */
export default async function ChangePasswordPage() {
  const locale = await getLocale();
  const user = await getRestrictedAccountUser();
  if (!user) redirect({ href: ROUTES.login, locale });
  const restriction = accountRestriction(user!);
  if (restriction !== "mustChangePassword") redirect({ href: restriction ? restrictedPath(restriction) : "/", locale });

  const t = await getTranslations("Auth.forcedPassword");
  return (
    <AuthCard title={t("title")} description={t("description")}>
      <div className="flex flex-col gap-4">
        <ForcedPasswordForm />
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
