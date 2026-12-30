import type { Metadata } from "next";
import { getLocale, getTranslations } from "next-intl/server";

import { ConfirmPhoneForm } from "@/app/[locale]/(auth)/confirm-phone/confirm-phone-form";
import { AuthCard } from "@/components/shared/auth-card";
import { browserId } from "@/lib/auth/browser-cookie";
import { phoneToConfirm } from "@/lib/auth/phone-verification";
import { clientIp } from "@/lib/auth/request-ip";
import { getCurrentUser } from "@/lib/auth/session";
import { turnstileSiteKey } from "@/lib/auth/turnstile";
import { prisma } from "@/lib/db/client";
import { codeWait } from "@/lib/db/phone-code-gate";
import { phoneCodeWaiting } from "@/lib/db/phone-codes";
import { redirect } from "@/lib/i18n/navigation";
import { codeWaitOf } from "@/lib/phone-code/wait";
import { ROUTES, confirmPhonePath, safeNextPath } from "@/lib/routes";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("PhoneCode");
  return { title: t("title") };
}

/**
 * "Confirm your phone" (GO2, D-GO2): after sign-up, where it can be skipped, and
 * from Account. The number is the account's own; it is never in the address. With
 * nothing to confirm (verification off, or done already) it goes straight on.
 * FIX2: opened again, it shows the time still to wait and the field for a code
 * that was already sent. Opening it counts nothing.
 */
export default async function ConfirmPhonePage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const locale = await getLocale();
  const { next } = await searchParams;
  const target = safeNextPath(next) ?? "/";
  const user = await getCurrentUser();
  if (!user) redirect({ href: `${ROUTES.login}?next=${encodeURIComponent(confirmPhonePath(target))}`, locale });
  const phone = phoneToConfirm(user!);
  if (!phone) redirect({ href: target, locale });

  const asker = { phone: phone!, userId: user!.id, purpose: "CONFIRM" as const };
  const [ip, browser] = await Promise.all([clientIp(), browserId()]);
  const [t, refused, codeWaiting] = await Promise.all([
    getTranslations("PhoneCode"),
    codeWait(prisma, { ...asker, ip, browser }),
    phoneCodeWaiting(prisma, asker),
  ]);
  return (
    <AuthCard title={t("title")} description={t("description")}>
      <ConfirmPhoneForm
        phone={phone!}
        next={target}
        fromAccount={target.startsWith(ROUTES.account)}
        codeWaiting={codeWaiting}
        startWait={refused?.error === "refused" ? codeWaitOf(refused) : undefined}
        turnstileKey={turnstileSiteKey()}
      />
    </AuthCard>
  );
}
