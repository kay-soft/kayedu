import { getTranslations } from "next-intl/server";

import { LoginForm } from "@/app/[locale]/(auth)/login/login-form";
import { LegalLinks } from "@/components/legal/legal-links";
import { AboutKayEduLink } from "@/components/shared/about-kayedu-link";
import { AuthCard } from "@/components/shared/auth-card";
import { FormMessage } from "@/components/shared/form-message";
import { isSessionEndReason } from "@/lib/auth/session-cutoff";
import { safeNextPath } from "@/lib/routes";

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; reason?: string }>;
}) {
  const { next, reason } = await searchParams;
  const t = await getTranslations("Auth.login");
  const tEnded = await getTranslations("Auth.sessionEnded");

  return (
    <>
      <AuthCard title={t("title")} description={t("subtitle")}>
        {/* Y2 (D-Y02): why this device was signed out — one line, from a closed list. */}
        {isSessionEndReason(reason) ? (
          <FormMessage tone="info" className="mb-4">
            {tEnded(reason)}
          </FormMessage>
        ) : null}
        <LoginForm next={safeNextPath(next) ?? undefined} />
      </AuthCard>
      {/* Z14 (D-Z14): for someone who came from an ad and has not decided yet. */}
      <AboutKayEduLink />
      <LegalLinks />
    </>
  );
}
