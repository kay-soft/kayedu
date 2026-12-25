import type { Metadata } from "next";
import { getLocale, getTranslations } from "next-intl/server";

import { ConfirmPhoneForm } from "@/app/[locale]/(auth)/confirm-phone/confirm-phone-form";
import { AuthCard } from "@/components/shared/auth-card";
import { phoneToConfirm } from "@/lib/auth/phone-verification";
import { getCurrentUser } from "@/lib/auth/session";
import { redirect } from "@/lib/i18n/navigation";
import { ROUTES, confirmPhonePath, safeNextPath } from "@/lib/routes";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("PhoneCode");
  return { title: t("title") };
}

/**
 * "Confirm your phone" (GO2, D-GO2): after sign-up, where it can be skipped, and
 * from Account. The number is the account's own; it is never in the address. With
 * nothing to confirm (verification off, or done already) it goes straight on.
 */
export default async function ConfirmPhonePage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const locale = await getLocale();
  const { next } = await searchParams;
  const target = safeNextPath(next) ?? "/";
  const user = await getCurrentUser();
  if (!user) redirect({ href: `${ROUTES.login}?next=${encodeURIComponent(confirmPhonePath(target))}`, locale });
  const phone = phoneToConfirm(user!);
  if (!phone) redirect({ href: target, locale });

  const t = await getTranslations("PhoneCode");
  return (
    <AuthCard title={t("title")} description={t("description")}>
      <ConfirmPhoneForm phone={phone!} next={target} fromAccount={target.startsWith(ROUTES.account)} />
    </AuthCard>
  );
}
