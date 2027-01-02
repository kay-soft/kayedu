"use client";

import { useState } from "react";
import { CalendarClock, DoorOpen, Undo2 } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import {
  extendAssessmentAction,
  setRequiredAction,
  unpublishAssessmentAction,
} from "@/app/[locale]/(teacher)/teacher/assessments/publish-actions";
import {
  assistantExtendAssessmentAction,
  assistantSetRequiredAction,
  assistantUnpublishAssessmentAction,
} from "@/app/[locale]/(assistant)/assistant/[teacherId]/assessments/actions";
import { ConfirmAction } from "@/components/shared/confirm-action";
import { AnswerMessage } from "@/components/shared/answer-message";
import { SubmitButton } from "@/components/shared/submit-button";
import { DatePicker } from "@/components/ui/date-picker";
import { Label } from "@/components/ui/label";
import { TimePicker } from "@/components/ui/time-picker";
import { useActionFeedback, useGuardedActionState } from "@/lib/ui/action-feedback";
import { TEACHER_SURFACE, surfaceFields, type AssessmentSurface } from "@/lib/routes";
import { IDLE_ASSESSMENT_STATE } from "@/lib/validation/assessments";

/** W7b: `surface` (default the teacher) picks the teacher's action or the assistant's. */
type Identity = { centerId: string; assessmentId: string; surface?: AssessmentSurface };

/** Back to a draft, only while no student has started. */
export function UnpublishAssessment({ centerId, assessmentId, surface = TEACHER_SURFACE }: Identity) {
  const t = useTranslations("TeacherAssessments.unpublish");
  const tErrors = useTranslations("TeacherAssessments.errors");
  const locale = useLocale();
  const [state, action] = useGuardedActionState(
    surface.kind === "assistant" ? assistantUnpublishAssessmentAction : unpublishAssessmentAction,
    IDLE_ASSESSMENT_STATE,
  );
  useActionFeedback(state, { success: () => t("done") });

  return (
    <div className="flex flex-col gap-2">
      <ConfirmAction
        label={t("label")}
        icon={<Undo2 className="size-4" aria-hidden />}
        variant="outline"
        tone="default"
        triggerClassName="self-start"
        title={t("title")}
        description={t("body")}
        action={action}
        fields={{ locale, centerId, assessmentId, ...surfaceFields(surface) }}
      />
      {state.error ? <AnswerMessage answer={state} className="text-xs">{tErrors(state.error)}</AnswerMessage> : null}
    </div>
  );
}

/**
 * ADD5 (D-ADD5-1): "Required to enter the next session" on a published one. One
 * button that says what it will do; the card around it says what is true now.
 */
export function RequiredSwitch({ centerId, assessmentId, on, surface = TEACHER_SURFACE }: Identity & { on: boolean }) {
  const t = useTranslations("TeacherAssessments.required");
  const tErrors = useTranslations("TeacherAssessments.errors");
  const locale = useLocale();
  const [state, action] = useGuardedActionState(
    surface.kind === "assistant" ? assistantSetRequiredAction : setRequiredAction,
    IDLE_ASSESSMENT_STATE,
  );
  useActionFeedback(state, { success: (status) => t(status === "requiredOn" ? "doneOn" : "doneOff") });

  return (
    <form action={action} className="flex flex-col gap-2">
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="centerId" value={centerId} />
      <input type="hidden" name="assessmentId" value={assessmentId} />
      <input type="hidden" name="required" value={on ? "off" : "on"} />
      {Object.entries(surfaceFields(surface)).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
      <SubmitButton variant="outline" className="self-start">
        <DoorOpen className="size-4" aria-hidden />
        {t(on ? "turnOff" : "turnOn")}
      </SubmitButton>
      {state.error ? <AnswerMessage answer={state} className="text-xs">{tErrors(state.error)}</AnswerMessage> : null}
    </form>
  );
}

/** A later closing time or deadline: with `RequiredSwitch`, the only change allowed once students have started (D-W08). */
export function ExtendAssessment({
  centerId,
  assessmentId,
  zone,
  todayIso,
  current,
  surface = TEACHER_SURFACE,
}: Identity & { zone: string; todayIso: string; current: { date: string; time: string } }) {
  const t = useTranslations("TeacherAssessments.extend");
  const tErrors = useTranslations("TeacherAssessments.errors");
  const locale = useLocale();
  const [state, action] = useGuardedActionState(
    surface.kind === "assistant" ? assistantExtendAssessmentAction : extendAssessmentAction,
    IDLE_ASSESSMENT_STATE,
  );
  useActionFeedback(state, { success: () => t("done") });
  const [time, setTime] = useState(current.time);

  return (
    <form action={action} className="flex flex-col gap-3">
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="centerId" value={centerId} />
      <input type="hidden" name="assessmentId" value={assessmentId} />
      {Object.entries(surfaceFields(surface)).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
      <p className="text-xs text-text-muted">{t("zone", { zone })}</p>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-1">
          <Label htmlFor="extend-date" className="text-xs text-text-secondary">{t("date")}</Label>
          <DatePicker id="extend-date" name="date" defaultValue={current.date} todayIso={todayIso} />
        </div>
        <div className="flex min-w-0 flex-col gap-1">
          <Label htmlFor="extend-time" className="text-xs text-text-secondary">{t("time")}</Label>
          <TimePicker id="extend-time" name="time" value={time} onValueChange={setTime} />
        </div>
      </div>
      {state.error ? <AnswerMessage answer={state} className="text-xs">{tErrors(state.error)}</AnswerMessage> : null}
      <SubmitButton variant="outline" className="self-start" pendingLabel={t("saving")}>
        <CalendarClock className="size-4" aria-hidden />
        {t("label")}
      </SubmitButton>
    </form>
  );
}
