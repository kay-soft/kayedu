"use client";

import { Check, X } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { ConfirmAction } from "@/components/shared/confirm-action";
import { AnswerMessage } from "@/components/shared/answer-message";
import { SubmitButton } from "@/components/shared/submit-button";
import { Badge } from "@/components/ui/badge";
import { IDLE_APPROVALS_STATE, type ApprovalsActionState } from "@/lib/validation/approvals";
import { useActionFeedback, useGuardedActionState } from "@/lib/ui/action-feedback";
import { newestAnswer } from "@/lib/ui/answers";

type DecisionAction = (state: ApprovalsActionState, formData: FormData) => Promise<ApprovalsActionState>;

/**
 * Accept / decline on one pending single-session booking (F6) — the branch's
 * `/approvals` and the teacher's own queue pass their own Server Actions, so
 * each keeps its own gate and pin; this only draws the same two buttons the
 * reservation cards use (docs/04 §11.3). A decline asks first (§14.6).
 */
export function BookingActions({
  id,
  centerId,
  approveAction,
  declineAction,
}: {
  id: string;
  /** U7: the teacher's queue names the booking's branch; the action re-resolves it. */
  centerId?: string;
  approveAction: DecisionAction;
  declineAction: DecisionAction;
}) {
  const t = useTranslations("Approvals");
  const tErrors = useTranslations("Approvals.bookings.errors");
  const locale = useLocale();

  const [approveState, approve] = useGuardedActionState(approveAction, IDLE_APPROVALS_STATE);
  const tToast = useTranslations("Toasts");
  useActionFeedback(approveState, { success: () => tToast("bookingApproved") });
  const [declineState, decline] = useGuardedActionState(declineAction, IDLE_APPROVALS_STATE);
  useActionFeedback(declineState, { success: () => tToast("bookingDeclined") });

  if (approveState.status === "approved") {
    return <Badge variant="success">{t("bookings.approved")}</Badge>;
  }
  if (declineState.status === "declined") {
    return <Badge variant="danger">{t("bookings.declined")}</Badge>;
  }

  const answer = newestAnswer(approveState, declineState);
  const error = answer.error;

  return (
    <div className="flex flex-col items-stretch gap-2 lg:items-end">
      {error ? <AnswerMessage answer={answer} className="text-xs">{tErrors(error)}</AnswerMessage> : null}
      <div className="grid grid-cols-2 gap-2 lg:w-64">
        <ConfirmAction
          label={t("decline")}
          icon={<X className="size-4" aria-hidden />}
          variant="outline"
          triggerClassName="w-full"
          title={t("bookings.declineConfirm.title")}
          description={t("bookings.declineConfirm.body")}
          action={decline}
          fields={centerId ? { locale, id, centerId } : { locale, id }}
        />
        <form action={approve}>
          <input type="hidden" name="locale" value={locale} />
          <input type="hidden" name="id" value={id} />
          {centerId ? <input type="hidden" name="centerId" value={centerId} /> : null}
          <SubmitButton className="w-full">
            <Check className="size-4" />
            {t("approve")}
          </SubmitButton>
        </form>
      </div>
    </div>
  );
}
