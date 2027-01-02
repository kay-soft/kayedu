"use client";

import { createContext, useContext, useState, type ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";

import { assistantGradeAttemptAction } from "@/app/[locale]/(assistant)/assistant/[teacherId]/assessments/actions";
import { gradeAttemptAction } from "@/app/[locale]/(teacher)/teacher/assessments/grading-actions";
import { DraftNote } from "@/components/shared/draft-note";
import { AnswerMessage } from "@/components/shared/answer-message";
import { FormMessage } from "@/components/shared/form-message";
import { SubmitButton } from "@/components/shared/submit-button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { ASSESSMENT_LIMITS, type MarkError } from "@/lib/assessments";
import { FormDraft, useDraftSaved } from "@/lib/client/form-draft";
import { formatNumber } from "@/lib/format";
import { surfaceFields, type AssessmentSurface } from "@/lib/routes";
import { useActionFeedback, useGuardedActionState } from "@/lib/ui/action-feedback";
import { IDLE_GRADE_STATE, markFieldName, type GradeActionState } from "@/lib/validation/assessments";

type GradingContextValue = { errors: MarkError[]; pending: boolean; disabled: boolean };

const GradingContext = createContext<GradingContextValue>({ errors: [], pending: false, disabled: true });

/**
 * Marking one attempt's essays (AA11, T46, D-AA11-5; docs/04 §11.35). The
 * attempt's questions — server-rendered — are this form's children, so each
 * essay's mark fields sit under its own answer; one post carries every mark.
 * **Save marks** keeps the attempt waiting; **Finish grading** needs every
 * essay marked, sets the score and moves on to the next one waiting. On a
 * marked attempt the one button is **Save correction** (audited). The server
 * re-checks everything (`gradeAttempt`). What is typed survives a language
 * switch (`FormDraft`).
 */
function EssayGradingFormFields({
  surface,
  branchId,
  assessmentId,
  attemptId,
  status,
  readOnly,
  children,
}: {
  surface: AssessmentSurface;
  /** The row's branch, posted as `centerId` for the teacher's action, which re-resolves it. */
  branchId: string;
  assessmentId: string;
  attemptId: string;
  status: "PENDING" | "GRADED";
  /** Why no mark can be written here now (a lapsed or archived workspace), or null. */
  readOnly: string | null;
  children: ReactNode;
}) {
  const t = useTranslations("TeacherAssessments.grading");
  const locale = useLocale();
  const [state, formAction, pending] = useGuardedActionState<GradeActionState>(
    surface.kind === "assistant" ? assistantGradeAttemptAction : gradeAttemptAction,
    IDLE_GRADE_STATE,
  );
  useDraftSaved(state.savedAt ?? null);
  useActionFeedback(state, {
    success: (result) => (result === "unchanged" ? t("unchanged") : result === "corrected" ? t("corrected") : t("saved")),
  });
  const disabled = readOnly !== null;
  // Which of the two buttons was pressed, so only it shows "Saving…".
  const [pressed, setPressed] = useState<"save" | "finish">("save");
  const unmarked = (state.markErrors ?? []).filter((error) => error.code === "unmarked").length;

  return (
    <GradingContext.Provider value={{ errors: state.markErrors ?? [], pending, disabled }}>
      <form action={formAction} className="flex flex-col gap-4" data-grading-form={status}>
        <DraftNote />
        <input type="hidden" name="locale" value={locale} />
        <input type="hidden" name="centerId" value={branchId} />
        <input type="hidden" name="assessmentId" value={assessmentId} />
        <input type="hidden" name="attemptId" value={attemptId} />
        {Object.entries(surfaceFields(surface)).map(([name, value]) => (
          <input key={name} type="hidden" name={name} value={value} />
        ))}
        {readOnly !== null ? <FormMessage tone="warning">{readOnly}</FormMessage> : null}

        {children}

        <div data-bottom-bar="" className="sticky bottom-0 z-10 short:static -mx-4 flex flex-col gap-2 border-t border-border bg-surface px-4 py-3 shadow-card sm:-mx-6 sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <div className="flex min-w-0 flex-col" aria-live="polite">
            <span className="text-sm font-medium text-text-primary">
              {t(status === "GRADED" ? "barGraded" : "barPending")}
            </span>
            {state.error ? (
              <AnswerMessage answer={state} className="text-xs">
                {unmarked > 0 ? t("errors.unmarked", { count: unmarked, countText: formatNumber(unmarked, locale) }) : t(`errors.${state.error}`)}
              </AnswerMessage>
            ) : null}
          </div>
          {disabled ? null : (
            <div className="flex flex-wrap items-center gap-2">
              {status === "PENDING" ? (
                <>
                  <SubmitButton
                    name="intent"
                    value="save"
                    variant="outline"
                    disabled={pending}
                    pending={pending && pressed === "save"}
                    pendingLabel={t("saving")}
                    onClick={() => setPressed("save")}
                  >
                    {t("saveMarks")}
                  </SubmitButton>
                  <SubmitButton
                    name="intent"
                    value="finish"
                    disabled={pending}
                    pending={pending && pressed === "finish"}
                    pendingLabel={t("saving")}
                    onClick={() => setPressed("finish")}
                  >
                    {t("finish")}
                  </SubmitButton>
                </>
              ) : (
                <SubmitButton name="intent" value="save" disabled={pending} pendingLabel={t("saving")}>
                  {t("saveCorrection")}
                </SubmitButton>
              )}
            </div>
          )}
        </div>
      </form>
    </GradingContext.Provider>
  );
}

export function EssayGradingForm(props: Parameters<typeof EssayGradingFormFields>[0]) {
  return (
    <FormDraft form={`grade-${props.attemptId}`}>
      <EssayGradingFormFields {...props} />
    </FormDraft>
  );
}

/**
 * One essay's mark: whole points from 0 to the question's points, and optional
 * feedback the student reads once the result shows. Inside `EssayGradingForm`.
 */
export function EssayMarkFields({
  questionId,
  points,
  gradedPoints,
  feedback,
  n,
}: {
  questionId: string;
  points: number;
  gradedPoints: number | null;
  feedback: string | null;
  n: number;
}) {
  const t = useTranslations("TeacherAssessments.grading");
  const locale = useLocale();
  const { errors, disabled } = useContext(GradingContext);
  const mine = errors.filter((error) => error.questionId === questionId);
  const pointsError = mine.find((error) => error.code === "pointsRange" || error.code === "unmarked");
  const feedbackError = mine.find((error) => error.code === "feedbackTooLong");
  const pointsId = `mark-${questionId}`;
  const feedbackId = `feedback-${questionId}`;

  return (
    <div className="flex flex-col gap-3 rounded-xl border border-border p-3" data-essay-mark={n}>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={pointsId}>{t("points", { n })}</Label>
        <div className="flex items-center gap-2">
          <Input
            id={pointsId}
            name={markFieldName.points(questionId)}
            dir="ltr"
            inputMode="numeric"
            maxLength={3}
            className="w-24"
            defaultValue={gradedPoints === null ? "" : String(gradedPoints)}
            disabled={disabled}
            aria-describedby={`${pointsId}-max`}
            aria-invalid={pointsError ? true : undefined}
          />
          <span id={`${pointsId}-max`} className="text-sm tabular-nums text-text-secondary">
            {t("outOf", { max: formatNumber(points, locale) })}
          </span>
        </div>
        {pointsError ? (
          <FormMessage className="text-xs">
            {t(pointsError.code === "unmarked" ? "errors.markThis" : "errors.pointsRange", { max: formatNumber(points, locale) })}
          </FormMessage>
        ) : null}
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={feedbackId}>
          {t("feedback")} <span className="font-normal text-text-muted">{t("optional")}</span>
        </Label>
        <Textarea
          id={feedbackId}
          name={markFieldName.feedback(questionId)}
          dir="auto"
          rows={3}
          maxLength={ASSESSMENT_LIMITS.feedback}
          defaultValue={feedback ?? ""}
          disabled={disabled}
          aria-describedby={`${feedbackId}-hint`}
          aria-invalid={feedbackError ? true : undefined}
        />
        <p id={`${feedbackId}-hint`} className="text-xs text-text-secondary">{t("feedbackHint")}</p>
        {feedbackError ? <FormMessage className="text-xs">{t("errors.feedbackTooLong")}</FormMessage> : null}
      </div>
    </div>
  );
}
