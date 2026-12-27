"use client";

import { useLocale, useTranslations } from "next-intl";
import { ShieldCheck } from "lucide-react";

import { confirmChildConsentAction } from "@/app/[locale]/(parent)/parent/consent-actions";
import { ConfirmAction } from "@/components/shared/confirm-action";
import { LinkButton } from "@/components/shared/link-button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ROUTES } from "@/lib/routes";
import { useActionFeedback, useGuardedActionState } from "@/lib/ui/action-feedback";
import { IDLE_PARENT_CONSENT_STATE } from "@/lib/validation/guardian-consent";

/**
 * "Your consent is needed" (GO1, D-GO1-9) — shown only while the child's branch
 * waits for a guardian's consent. The portal's one button that writes anything.
 */
export function ChildConsentRequest({
  studentProfileId,
  child,
  branch,
}: {
  studentProfileId: string;
  child: string;
  branch: string;
}) {
  const t = useTranslations("ParentPortal.consent");
  const tErrors = useTranslations("ParentPortal.consent.errors");
  const locale = useLocale();
  const [state, formAction] = useGuardedActionState(confirmChildConsentAction, IDLE_PARENT_CONSENT_STATE);
  useActionFeedback(state, {
    success: t("saved"),
    error: (key) => (tErrors.has(key) ? tErrors(key) : tErrors("failed")),
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("title")}</CardTitle>
        <CardDescription>{t("body", { child, branch })}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-2 sm:flex-row">
        <ConfirmAction
          label={t("confirm")}
          icon={<ShieldCheck className="size-4" aria-hidden />}
          variant="default"
          triggerClassName="w-full sm:w-auto"
          title={t("confirmTitle")}
          description={t("confirmBody", { child, branch })}
          action={formAction}
          fields={{ locale, studentProfileId }}
          tone="default"
        />
        <LinkButton href={ROUTES.privacy} variant="outline" className="w-full sm:w-auto">
          {t("read")}
        </LinkButton>
      </CardContent>
    </Card>
  );
}
