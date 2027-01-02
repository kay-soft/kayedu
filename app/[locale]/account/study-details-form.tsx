"use client";

import { useLocale, useTranslations } from "next-intl";

import { saveStudyDetailsAction } from "@/app/[locale]/account/study-actions";
import { AnswerMessage } from "@/components/shared/answer-message";
import { SubmitButton } from "@/components/shared/submit-button";
import { GradeBlockers } from "@/components/student/grade-blockers";
import { StudyPicker } from "@/components/student/study-picker";
import { useActionFeedback, useGuardedActionState } from "@/lib/ui/action-feedback";
import type { StudyPickerData } from "@/lib/student-grade-options";
import { IDLE_STUDY_STATE } from "@/lib/validation/account";
import { DraftNote } from "@/components/shared/draft-note";
import { FormDraft } from "@/lib/client/form-draft";

/**
 * Account → Study details (F4, AA4, docs/04 §11.23): the student's own grade
 * and education system. They are the student's statement, not a branch's
 * record — the note under the picker says so, and saving writes the account's
 * two columns only.
 */
function StudyDetailsFormFields({
  data,
  gradeId,
  educationSystemId,
}: {
  data: StudyPickerData;
  gradeId: string;
  educationSystemId: string;
}) {
  const t = useTranslations("Account.study");
  const tErrors = useTranslations("Account.errors");
  const locale = useLocale();
  const [state, formAction] = useGuardedActionState(saveStudyDetailsAction, IDLE_STUDY_STATE);
  useActionFeedback(state, { success: t("saved") });
  const errorText = (key: string | undefined) =>
    key ? (tErrors.has(key) ? tErrors(key) : tErrors("failed")) : undefined;

  return (
    <form action={formAction} className="flex flex-col gap-3" noValidate>
      <DraftNote />
      <input type="hidden" name="locale" value={locale} />
      {/* Y18 (D-Y18): a change refused while classes of the current grade are running — each with Leave class. */}

      <StudyPicker
        data={data}
        defaultGradeId={gradeId}
        defaultSystemId={educationSystemId}
        optional
        idPrefix="study"
        errors={{
          gradeId: errorText(state.fieldErrors?.gradeId),
          educationSystemId: errorText(state.fieldErrors?.educationSystemId),
        }}
      />

      <p className="text-xs text-text-secondary">{t("branchNote")}</p>

      {state.error === "classesRunning" && state.blockers ? (
        <GradeBlockers blockers={state.blockers} />
      ) : state.error ? (
        <AnswerMessage answer={state}>{errorText(state.error)}</AnswerMessage>
      ) : null}
      <SubmitButton className="w-full sm:w-fit" pendingLabel={t("saving")}>
        {t("save")}
      </SubmitButton>
    </form>
  );
}

/** AA3: what is typed here survives a language switch (docs/02 §8). */
export function StudyDetailsForm(props: Parameters<typeof StudyDetailsFormFields>[0]) {
  return (
    <FormDraft form="study-details">
      <StudyDetailsFormFields {...props} />
    </FormDraft>
  );
}
