"use client";

import { Undo2 } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { ConfirmAction } from "@/components/shared/confirm-action";
import { notify } from "@/components/ui/toast";
import { useGuardedActionState } from "@/lib/ui/action-feedback";
import { IDLE_APPROVALS_STATE, type ApprovalsActionState } from "@/lib/validation/approvals";

/** AA14 (U4) — the branch takes back what it offered a teacher: the request is pending again, as they sent it. */
export function WithdrawOfferButton({
  id,
  action,
}: {
  id: string;
  action: (state: ApprovalsActionState, formData: FormData) => Promise<ApprovalsActionState>;
}) {
  const t = useTranslations("RequestOffers");
  const locale = useLocale();
  // A toast, sent from here: the refreshed page has moved the row away.
  const [, withdraw, pending] = useGuardedActionState(async (previous: ApprovalsActionState, formData: FormData) => {
    const next = await action(previous, formData);
    if (next.status === "offerWithdrawn") notify("success", t("withdrawn"));
    else if (next.error) notify("error", t.has(`errors.${next.error}`) ? t(`errors.${next.error}`) : t("errors.failed"));
    return next;
  }, IDLE_APPROVALS_STATE);

  return (
    <ConfirmAction
      label={t("withdraw")}
      icon={<Undo2 className="size-4" aria-hidden />}
      variant="outline"
      triggerClassName="h-11 w-full shrink-0 sm:w-auto md:h-10"
      title={t("withdrawTitle")}
      description={t("withdrawBody")}
      action={withdraw}
      fields={{ locale, id }}
      disabled={pending}
    />
  );
}
