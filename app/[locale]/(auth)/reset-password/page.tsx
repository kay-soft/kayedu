import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { ResetPasswordForm } from "@/app/[locale]/(auth)/reset-password/reset-password-form";
import { AuthCard } from "@/components/shared/auth-card";
import { FormMessage } from "@/components/shared/form-message";
import { LinkButton } from "@/components/shared/link-button";
import { resetVisitOpen } from "@/lib/auth/password-reset";
import { getCurrentUser, getSessionClaims } from "@/lib/auth/session";
import { ROUTES } from "@/lib/routes";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Auth.reset");
  return { title: t("title") };
}

/**
 * Where the emailed reset link ends (GO2, D-GO2): a new password, chosen by the
 * visit that link opened (`resetVisitOpen` — an hour, once). Any other visit,
 * signed in or not, is told to ask for a new link.
 */
export default async function ResetPasswordPage() {
  const t = await getTranslations("Auth.reset");
  const [user, claims] = await Promise.all([getCurrentUser(), getSessionClaims()]);
  if (!user || !resetVisitOpen(user, claims)) {
    return (
      <AuthCard title={t("endedTitle")}>
        <FormMessage tone="warning">{t("ended")}</FormMessage>
        <LinkButton href={ROUTES.forgotPassword} className="w-full">
          {t("askAgain")}
        </LinkButton>
      </AuthCard>
    );
  }
  return (
    <AuthCard title={t("title")} description={t("description")}>
      <ResetPasswordForm />
    </AuthCard>
  );
}
