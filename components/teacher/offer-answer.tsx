"use client";

import { startTransition, useState, type FormEvent } from "react";
import { Check, X } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { acceptOfferAction, declineOfferAction } from "@/app/[locale]/(teacher)/teacher/approvals/offer-actions";
import { ConfirmAction } from "@/components/shared/confirm-action";
import { DialogShell } from "@/components/shared/dialog-shell";
import { FormMessage } from "@/components/shared/form-message";
import { RequestOfferDiff } from "@/components/shared/request-offer-diff";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { OfferView } from "@/lib/request-offer-view";
import { notify } from "@/components/ui/toast";
import { useGuardedActionState } from "@/lib/ui/action-feedback";
import { IDLE_TEACHER_STATE, type TeacherActionState } from "@/lib/validation/teacher";

/**
 * AA14 (U4) — the teacher's answer to a request the branch changed. "See the
 * changes" opens the two versions side by side; **Accept** creates the class or
 * session at once, **Decline** ends the request. If the time or room has gone
 * meanwhile, nothing is created and the teacher is told the branch will look
 * again. The answer is a toast: the refreshed page no longer has this row.
 */
export function OfferAnswer({ centerId, view, headline }: { centerId: string; view: OfferView; headline: string }) {
  const t = useTranslations("RequestOffers");
  const tShared = useTranslations("Shared");
  const locale = useLocale();
  const [open, setOpen] = useState(false);
  const errorText = (error: string) => (t.has(`errors.${error}`) ? t(`errors.${error}`) : t("errors.failed"));
  const told = (send: typeof acceptOfferAction) => async (previous: TeacherActionState, formData: FormData) => {
    const next = await send(previous, formData);
    if (next.status === "accepted" || next.status === "declined") notify("success", t(next.status));
    else if (next.error) notify("error", errorText(next.error));
    return next;
  };
  const [accepted, accept, accepting] = useGuardedActionState(told(acceptOfferAction), IDLE_TEACHER_STATE);
  const [declined, decline, declining] = useGuardedActionState(told(declineOfferAction), IDLE_TEACHER_STATE);

  if (accepted.status === "accepted") return <Badge variant="success">{t("accepted")}</Badge>;
  if (declined.status === "declined") return <Badge variant="neutral">{t("declined")}</Badge>;
  const error = accepted.error ?? declined.error;

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    // Decline's own confirmation is a form inside this dialog: its submit bubbles here and is not an Accept.
    if (event.target !== event.currentTarget) return;
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    startTransition(() => accept(formData));
  }

  return (
    <DialogShell
      open={open}
      onOpenChange={setOpen}
      trigger={
        <Button type="button" className="h-11 w-full px-4 sm:w-auto">
          {t("see")}
        </Button>
      }
      title={t("title")}
      description={headline}
      formProps={{ onSubmit }}
      cancelLabel={tShared("close")}
      submitLabel={t("accept")}
      submitPending={accepting}
      submitDisabled={declining}
      footerExtra={
        <ConfirmAction
          label={t("decline")}
          icon={<X className="size-4" aria-hidden />}
          variant="outline"
          triggerClassName="h-11 w-full px-4 sm:w-auto"
          title={t("declineTitle")}
          description={t("declineBody")}
          action={decline}
          fields={{ locale, centerId, id: view.id }}
          disabled={accepting || declining}
        />
      }
    >
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="centerId" value={centerId} />
      <input type="hidden" name="id" value={view.id} />
      <div className="flex flex-col gap-4">
        {error ? (
          <FormMessage>{errorText(error)}</FormMessage>
        ) : (
          <FormMessage tone="info">{t("answerBy", { deadline: view.deadline })}</FormMessage>
        )}
        <RequestOfferDiff rows={view.rows} money={view.money} reader="teacher" />
        <p className="flex items-start gap-2 text-xs text-text-secondary">
          <Check className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          {t("acceptHint")}
        </p>
      </div>
    </DialogShell>
  );
}
