"use client";

import { useTranslations } from "next-intl";

import { notify } from "@/components/ui/toast";

/**
 * AA14 (U4) — wraps an approve dialog's action: when staff changed what the
 * teacher asked for, the request went back to them, so a toast says so and
 * until when. Sent from here, not from an effect: the refreshed page no longer
 * has the card (or its dialog) to say it.
 */
export function useOfferToast(onSent?: () => void) {
  const t = useTranslations("RequestOffers");
  return <State extends { status?: string; offerDeadline?: string }>(
      action: (state: State, formData: FormData) => Promise<State>,
    ) =>
    async (previous: State, formData: FormData): Promise<State> => {
      const next = await action(previous, formData);
      if (next.status === "offered") {
        notify("success", t("sentToTeacher", { deadline: next.offerDeadline ?? "" }));
        onSent?.();
      }
      return next;
    };
}
