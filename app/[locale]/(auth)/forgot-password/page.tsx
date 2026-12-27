import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { ForgotPasswordForm } from "@/app/[locale]/(auth)/forgot-password/forgot-password-form";
import { AuthCard } from "@/components/shared/auth-card";
import { FormMessage } from "@/components/shared/form-message";
import { LinkButton } from "@/components/shared/link-button";
import { resetWays } from "@/lib/auth/phone-verification";
import { turnstileSiteKey } from "@/lib/auth/turnstile";
import { ROUTES } from "@/lib/routes";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Auth.forgot");
  return { title: t("title") };
}

/**
 * "Forgot password?" (GO2, D-GO2): by a link to the account's email, by a
 * WhatsApp code to its confirmed phone, or by whichever of the two works on this
 * deployment. With neither, it says who can help — staff never set a password.
 */
export default async function ForgotPasswordPage() {
  const t = await getTranslations("Auth.forgot");
  const ways = resetWays();
  const way = ways.email && ways.phone ? "both" : ways.email ? "email" : ways.phone ? "phone" : null;

  return (
    <AuthCard title={t("title")} description={way ? t(`subtitle.${way}`) : undefined}>
      {way ? <ForgotPasswordForm way={way} turnstileKey={turnstileSiteKey()} /> : <FormMessage tone="info">{t("off")}</FormMessage>}
      <LinkButton href={ROUTES.login} variant="ghost" className="w-full">
        {t("backToLogin")}
      </LinkButton>
    </AuthCard>
  );
}
