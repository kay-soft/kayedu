"use client";

import { startTransition, type FormEvent } from "react";
import { useLocale, useTranslations } from "next-intl";

import { updateStudentAction } from "@/app/[locale]/(center)/students/actions";
import { ContactFields, type ContactValues } from "@/components/center/contact-fields";
import { PersonFields, type PersonValues } from "@/components/center/person-fields";
import { PrivateContactNote } from "@/components/center/private-student";
import { WhoseNumber } from "@/components/center/whose-number";
import {
  EducationSystemField,
  GradeField,
  ParentFields,
  StudentCodeField,
  type GradeOption,
  type StudentValues,
} from "@/components/center/student-fields";
import { FormGroup } from "@/components/shared/field";
import { AnswerMessage } from "@/components/shared/answer-message";
import { SubmitButton } from "@/components/shared/submit-button";
import { useClientValidation } from "@/lib/ui/client-validation";
import { IDLE_PEOPLE_STATE, studentUpdateSchema } from "@/lib/validation/people";
import { useActionFeedback, useGuardedActionState } from "@/lib/ui/action-feedback";
import { DraftNote } from "@/components/shared/draft-note";
import { FormDraft, useDraftSaved } from "@/lib/client/form-draft";

/**
 * Edit one student.
 *
 * Name, contact details, grade and parent info are all this **center's own
 * local record** (docs/01-data-model.md §6) — seeded from the global `User`
 * when this center registered the student, then always editable here,
 * independently of any other center, with no lock of any kind. The student
 * code is never edited here — it was assigned once, at registration.
 *
 * R10b: three titled groups (person, grade, parent contact) instead of one
 * run of fields, and Delete lives in the page's danger zone
 * (`DeleteRecordCard`), not beside Save.
 *
 * GO3 (D-GO3-5): a new phone on a record that belongs to an account is asked
 * about before anything is saved — *Same student, new number* or *Wrong person*
 * — so the form submits through `onSubmit` (docs/04 §11.15) and keeps what was
 * typed when the server answers with that question or with a refusal.
 */
function StudentProfileFormFields({
  studentProfileId,
  name,
  contact,
  student,
  grades,
  systems,
  noneLabel,
  privateOf,
}: {
  studentProfileId: string;
  name: PersonValues;
  /** ADD6 (D-ADD6-4): a teacher's private student: the names, grade and system are the branch's to correct; the rest is the teacher's. */
  privateOf?: string[];
  contact: ContactValues;
  student: StudentValues;
  grades: GradeOption[];
  systems: GradeOption[];
  noneLabel: string;
}) {
  const t = useTranslations("Students");
  const tSections = useTranslations("Students.addSections");
  const tCommon = useTranslations("Settings.common");
  const tErrors = useTranslations("People.errors");
  const locale = useLocale();

  const [state, formAction, pending] = useGuardedActionState(
    updateStudentAction,
    IDLE_PEOPLE_STATE,
  );
  useActionFeedback(state, { success: (status) => (status === "saved" ? tCommon("saved") : null) });
  useDraftSaved(state.status === "saved" ? state : null);
  const { clientErrors, check } = useClientValidation(studentUpdateSchema);
  const fieldErrors = clientErrors ?? state.fieldErrors;
  const idPrefix = `student-${studentProfileId}`;

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    if (!check(event.currentTarget, formData)) return;
    startTransition(() => formAction(formData));
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-5" noValidate>
      <DraftNote />
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="studentProfileId" value={studentProfileId} />
      {privateOf ? <input type="hidden" name="contactHidden" value="true" /> : null}

      <FormGroup
        title={tSections("person")}
        description={privateOf ? undefined : t("centerSectionDescription")}
      >
        <PersonFields
          idPrefix={idPrefix}
          values={name}
          fieldErrors={fieldErrors}
        />
        {privateOf ? (
          <p className="text-sm text-text-secondary">
            <PrivateContactNote teachers={privateOf} />
          </p>
        ) : (
          <ContactFields
            idPrefix={idPrefix}
            values={contact}
            fieldErrors={fieldErrors}
            phoneHint={t("phoneChange.hint")}
            phoneError={
              fieldErrors?.phone === "tooManyPhoneChanges"
                ? tErrors("tooManyPhoneChanges", { minutes: state.minutes ?? 60 })
                : undefined
            }
            belowPhone={state.status === "askWhose" ? <WhoseNumber /> : undefined}
          />
        )}
      </FormGroup>

      <FormGroup title={tSections("grade")}>
        <div className="grid gap-4 sm:grid-cols-2">
          {student.studentCode ? (
            <StudentCodeField idPrefix={idPrefix} studentCode={student.studentCode} />
          ) : null}
          <GradeField
            idPrefix={idPrefix}
            gradeId={student.gradeId}
            grades={grades}
            fieldErrors={fieldErrors}
            noneLabel={noneLabel}
          />
          <EducationSystemField
            idPrefix={idPrefix}
            educationSystemId={student.educationSystemId}
            systems={systems}
            fieldErrors={fieldErrors}
            noneLabel={noneLabel}
          />
        </div>
      </FormGroup>

      {privateOf ? null : (
        <FormGroup title={tSections("parent")} description={tSections("parentHint")}>
          <ParentFields
            idPrefix={idPrefix}
            values={student}
            fieldErrors={fieldErrors}
          />
        </FormGroup>
      )}

      {state.error ? <AnswerMessage answer={state}>{tErrors(state.error)}</AnswerMessage> : null}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <SubmitButton pending={pending} className="w-full sm:w-auto">
          {tCommon("save")}
        </SubmitButton>
      </div>
    </form>
  );
}

/** AA3: what is typed here survives a language switch (docs/02 §8). */
export function StudentProfileForm(props: Parameters<typeof StudentProfileFormFields>[0]) {
  return (
    <FormDraft form="student-profile">
      <StudentProfileFormFields {...props} />
    </FormDraft>
  );
}
