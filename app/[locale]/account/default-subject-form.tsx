"use client";

import { useLocale, useTranslations } from "next-intl";

import { saveDefaultSubjectAction } from "@/app/[locale]/account/default-subject-actions";
import { DraftNote } from "@/components/shared/draft-note";
import { Field } from "@/components/shared/field";
import { AnswerMessage } from "@/components/shared/answer-message";
import { SubmitButton } from "@/components/shared/submit-button";
import { Select } from "@/components/ui/select";
import { FormDraft } from "@/lib/client/form-draft";
import { useActionFeedback, useGuardedActionState } from "@/lib/ui/action-feedback";
import { IDLE_DEFAULT_SUBJECT_STATE } from "@/lib/validation/account";

/**
 * Account → "My subject" (AA4, T35): the subject a teacher usually teaches. It
 * is filled in on every class and session form they open — and on the branch's
 * New class once they are the chosen teacher — and can always be changed there.
 */
function DefaultSubjectFormFields({
  subjects,
  defaultSubjectId,
}: {
  subjects: { value: string; label: string }[];
  defaultSubjectId: string;
}) {
  const t = useTranslations("Account.defaultSubject");
  const tErrors = useTranslations("Account.errors");
  const locale = useLocale();
  const [state, formAction] = useGuardedActionState(saveDefaultSubjectAction, IDLE_DEFAULT_SUBJECT_STATE);
  useActionFeedback(state, { success: t("saved") });

  return (
    <form action={formAction} className="flex flex-col gap-3" noValidate>
      <DraftNote />
      <input type="hidden" name="locale" value={locale} />
      <Field id="account-default-subject" label={t("label")} hint={t("hint")} optional>
        <Select id="account-default-subject" name="defaultSubjectId" defaultValue={defaultSubjectId}>
          <option value="">{t("none")}</option>
          {subjects.map((subject) => (
            <option key={subject.value} value={subject.value}>
              {subject.label}
            </option>
          ))}
        </Select>
      </Field>
      {state.error ? <AnswerMessage answer={state}>{tErrors.has(state.error) ? tErrors(state.error) : tErrors("failed")}</AnswerMessage> : null}
      <SubmitButton className="w-full sm:w-fit" pendingLabel={t("saving")}>
        {t("save")}
      </SubmitButton>
    </form>
  );
}

/** AA3: what is typed here survives a language switch (docs/02 §8). */
export function DefaultSubjectForm(props: Parameters<typeof DefaultSubjectFormFields>[0]) {
  return (
    <FormDraft form="default-subject">
      <DefaultSubjectFormFields {...props} />
    </FormDraft>
  );
}
