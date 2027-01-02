"use client";

import { Undo2 } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { ConfirmAction } from "@/components/shared/confirm-action";
import { AnswerMessage } from "@/components/shared/answer-message";
import { Badge } from "@/components/ui/badge";
import { useActionFeedback, useGuardedActionState } from "@/lib/ui/action-feedback";
import { IDLE_TEACHER_STATE, type TeacherActionState } from "@/lib/validation/teacher";

type WithdrawAction = (state: TeacherActionState, formData: FormData) => Promise<TeacherActionState>;

/**
 * **Withdraw** on one of the teacher's own PENDING requests (Y10, D-Y10;
 * docs/04 §11.41) — asks first (§14.6), then the request is CANCELLED and
 * leaves the branch's queue. The teacher's pages and the assistant's pass
 * their own Server Action; this only draws the button and the outcome.
 */
export function WithdrawRequestButton({
  id,
  centerId,
  teacherId,
  action,
}: {
  id: string;
  centerId: string;
  /** The assistant's pages only. */
  teacherId?: string;
  action: WithdrawAction;
}) {
  const t = useTranslations("ScheduleRequests.withdraw");
  const tErrors = useTranslations("ScheduleRequests.errors");
  const locale = useLocale();
  const [state, withdraw] = useGuardedActionState(action, IDLE_TEACHER_STATE);
  const tToast = useTranslations("Toasts");
  useActionFeedback(state, { success: () => tToast("requestWithdrawn") });

  if (state.status === "withdrawn") return <Badge variant="neutral">{t("done")}</Badge>;

  return (
    <div className="flex flex-col items-stretch gap-2 sm:items-end">
      {state.error ? (
        <AnswerMessage answer={state} className="text-xs">
          {tErrors.has(state.error) ? tErrors(state.error) : tErrors("failed")}
        </AnswerMessage>
      ) : null}
      <ConfirmAction
        label={t("label")}
        icon={<Undo2 className="size-4" aria-hidden />}
        variant="outline"
        triggerClassName="h-11 w-full sm:w-auto md:h-9"
        title={t("title")}
        description={t("body")}
        action={withdraw}
        fields={teacherId ? { locale, id, centerId, teacherId } : { locale, id, centerId }}
      />
    </div>
  );
}
