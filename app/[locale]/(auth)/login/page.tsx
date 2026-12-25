import { getTranslations } from "next-intl/server";

import { LoginForm } from "@/app/[locale]/(auth)/login/login-form";
import { LegalLinks } from "@/components/legal/legal-links";
import { AboutKayEduLink } from "@/components/shared/about-kayedu-link";
import { AuthCard } from "@/components/shared/auth-card";
import { FormMessage } from "@/components/shared/form-message";
import { phoneVerificationOn, resetWays } from "@/lib/auth/phone-verification";
import { isSessionEndReason } from "@/lib/auth/session-cutoff";
import { turnstileSiteKey } from "@/lib/auth/turnstile";
import { safeNextPath } from "@/lib/routes";

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; reason?: string; reset?: string }>;
}) {
  const { next, reason, reset } = await searchParams;
  const ways = resetWays();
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
        {/* GO2 (D-GO2): back from "Forgot password?" by phone code. */}
        {reset === "done" ? (
          <FormMessage tone="success" className="mb-4">
            {t("resetDone")}
          </FormMessage>
        ) : null}
        <LoginForm
          next={safeNextPath(next) ?? undefined}
          phoneToo={phoneVerificationOn()}
          canReset={ways.email || ways.phone}
          turnstileKey={turnstileSiteKey()}
        />
      </AuthCard>
      {/* Z14 (D-Z14): for someone who came from an ad and has not decided yet. */}
      <AboutKayEduLink />
      <LegalLinks />
    </>
  );
}
