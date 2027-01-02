"use client";

import { useId } from "react";
import { Link2, Unlink } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { assistantSetExamSessionAction } from "@/app/[locale]/(assistant)/assistant/[teacherId]/assessments/actions";
import { setExamSessionAction } from "@/app/[locale]/(teacher)/teacher/assessments/exam-session-actions";
import { ConfirmAction } from "@/components/shared/confirm-action";
import { AnswerMessage } from "@/components/shared/answer-message";
import { SubmitButton } from "@/components/shared/submit-button";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { TEACHER_SURFACE, surfaceFields, type AssessmentSurface } from "@/lib/routes";
import { useActionFeedback, useGuardedActionState } from "@/lib/ui/action-feedback";
import { IDLE_ASSESSMENT_STATE } from "@/lib/validation/assessments";

/**
 * One draft exam and one exam session put together (BUG7, D-BUG7-3). It is asked
 * from both sides: on the exam's page the session is chosen (`pick: "sessionId"`),
 * on the session's page the draft is (`pick: "assessmentId"`); the other id is
 * `fixed`. The first choice is selected, so nothing is ever posted empty.
 */
export function AttachExamForm({
  centerId,
  pick,
  fixed,
  label,
  options,
  moving = false,
  surface = TEACHER_SURFACE,
}: {
  centerId: string;
  pick: "sessionId" | "assessmentId";
  fixed: { assessmentId: string } | { sessionId: string };
  label: string;
  options: { value: string; label: string }[];
  /** It is on an exam session already: the button says Move. */
  moving?: boolean;
  surface?: AssessmentSurface;
}) {
  const t = useTranslations("TeacherAssessments.examSession");
  const tErrors = useTranslations("TeacherAssessments.errors");
  const locale = useLocale();
  const id = useId();
  const [state, action] = useGuardedActionState(
    surface.kind === "assistant" ? assistantSetExamSessionAction : setExamSessionAction,
    IDLE_ASSESSMENT_STATE,
  );
  useActionFeedback(state, { success: () => t("attached") });

  return (
    <form action={action} className="flex flex-col gap-3" data-attach-exam>
      {Object.entries({ locale, centerId, intent: "attach", ...fixed, ...surfaceFields(surface) }).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
      <div className="flex min-w-0 flex-col gap-1">
        <Label htmlFor={id} className="text-xs text-text-secondary">{label}</Label>
        {/* Keyed by the list: after a move the chosen session has left it. */}
        <Select key={options.map((option) => option.value).join()} id={id} name={pick} defaultValue={options[0]?.value} options={options} />
      </div>
      {state.error ? <AnswerMessage answer={state} className="text-xs">{tErrors(state.error)}</AnswerMessage> : null}
      <SubmitButton variant="outline" className="w-full sm:w-fit" pendingLabel={t("attaching")}>
        <Link2 className="size-4" aria-hidden />
        {t(moving ? "move" : "attach")}
      </SubmitButton>
    </form>
  );
}

/** Takes a draft off its exam session, after a confirmation: it is its class's exam again. */
export function DetachExam({
  centerId,
  assessmentId,
  surface = TEACHER_SURFACE,
}: {
  centerId: string;
  assessmentId: string;
  surface?: AssessmentSurface;
}) {
  const t = useTranslations("TeacherAssessments.examSession");
  const tErrors = useTranslations("TeacherAssessments.errors");
  const locale = useLocale();
  const [state, action] = useGuardedActionState(
    surface.kind === "assistant" ? assistantSetExamSessionAction : setExamSessionAction,
    IDLE_ASSESSMENT_STATE,
  );
  useActionFeedback(state, { success: () => t("detached") });

  return (
    <div className="flex flex-col gap-2">
      <ConfirmAction
        label={t("detach")}
        icon={<Unlink className="size-4" aria-hidden />}
        variant="outline"
        tone="default"
        triggerClassName="self-start"
        title={t("detachTitle")}
        description={t("detachBody")}
        action={action}
        fields={{ locale, centerId, assessmentId, intent: "detach", ...surfaceFields(surface) }}
      />
      {state.error ? <AnswerMessage answer={state} className="text-xs">{tErrors(state.error)}</AnswerMessage> : null}
    </div>
  );
}
