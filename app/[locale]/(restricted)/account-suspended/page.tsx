import type { Metadata } from "next";
import { Ban } from "lucide-react";
import { getLocale, getTranslations } from "next-intl/server";

import { signOutAction } from "@/app/[locale]/(auth)/actions";
import { AuthCard } from "@/components/shared/auth-card";
import { SubmitButton } from "@/components/shared/submit-button";
import { accountRestriction, restrictedPath } from "@/lib/auth/account-status";
import { getRestrictedAccountUser } from "@/lib/auth/session";
import { redirect } from "@/lib/i18n/navigation";
import { ROUTES } from "@/lib/routes";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Auth.suspended");
  return { title: t("title") };
}

/**
 * "Your account is suspended" (Y19, D-Y19) — where every request of a banned
 * account lands (`getAppIdentity` and the proxy). The reason the admin wrote,
 * "Contact KayEdu", and Sign out: no data, no other action. An account that is
 * not banned is sent on (its own restricted page, or the app).
 */
export default async function AccountSuspendedPage() {
  const locale = await getLocale();
  const user = await getRestrictedAccountUser();
  if (!user) redirect({ href: ROUTES.login, locale });
  const restriction = accountRestriction(user!);
  if (restriction !== "suspended") redirect({ href: restriction ? restrictedPath(restriction) : "/", locale });

  const t = await getTranslations("Auth.suspended");
  return (
    <AuthCard title={t("title")} description={t("description")}>
      <div className="flex flex-col gap-4">
        <div className="flex items-start gap-3 rounded-xl border border-danger/30 bg-danger-bg/60 p-4">
          <Ban className="mt-0.5 size-5 shrink-0 text-danger-fg" aria-hidden />
          <div className="flex min-w-0 flex-col gap-1">
            <p className="text-xs font-medium text-text-secondary">{t("reasonLabel")}</p>
            <p className="text-sm break-words whitespace-pre-line text-text-primary"><bdi>{user!.bannedReason}</bdi></p>
          </div>
        </div>
        <p className="text-sm text-text-secondary">{t("contact")}</p>
        <form action={signOutAction}>
          <input type="hidden" name="locale" value={locale} />
          <SubmitButton variant="outline" className="h-11 w-full">
            {t("signOut")}
          </SubmitButton>
        </form>
      </div>
    </AuthCard>
  );
}
