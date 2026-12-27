"use client";

import { startTransition, useState, type FormEvent } from "react";
import { useLocale, useTranslations } from "next-intl";

import { updateStudentAction } from "@/app/[locale]/(center)/students/actions";
import { ContactFields, type ContactValues } from "@/components/center/contact-fields";
import { PersonFields, type PersonValues } from "@/components/center/person-fields";
import {
  EducationSystemField,
  GradeField,
  ParentFields,
  StudentCodeField,
  type GradeOption,
  type StudentValues,
} from "@/components/center/student-fields";
import { FormGroup } from "@/components/shared/field";
import { FormMessage } from "@/components/shared/form-message";
import { SubmitButton } from "@/components/shared/submit-button";
import { Radio } from "@/components/ui/radio";
import { useClientValidation } from "@/lib/ui/client-validation";
import { IDLE_PEOPLE_STATE, studentUpdateSchema } from "@/lib/validation/people";
import { useGuardedActionState } from "@/lib/ui/action-feedback";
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
}: {
  studentProfileId: string;
  name: PersonValues;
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

      {state.error ? <FormMessage>{tErrors(state.error)}</FormMessage> : null}
      {state.status === "saved" ? (
        <FormMessage tone="success">{tCommon("saved")}</FormMessage>
      ) : null}

      <FormGroup
        title={tSections("person")}
        description={t("centerSectionDescription")}
      >
        <PersonFields
          idPrefix={idPrefix}
          values={name}
          fieldErrors={fieldErrors}
        />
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

      <FormGroup title={tSections("parent")} description={tSections("parentHint")}>
        <ParentFields
          idPrefix={idPrefix}
          values={student}
          fieldErrors={fieldErrors}
        />
      </FormGroup>

      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <SubmitButton pending={pending} className="w-full sm:w-auto">
          {tCommon("save")}
        </SubmitButton>
      </div>
    </form>
  );
}

/** "Whose is the new number?" — the two answers, each saying what it does. */
function WhoseNumber() {
  const t = useTranslations("Students.phoneChange");
  const [choice, setChoice] = useState<"sameStudent" | "wrongPerson" | null>(null);

  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-1 text-sm font-medium text-text-primary">{t("question")}</legend>
      <div className="grid gap-2 sm:grid-cols-2">
        {(["sameStudent", "wrongPerson"] as const).map((answer) => (
          <label
            key={answer}
            className="flex min-h-11 cursor-pointer items-start gap-3 rounded-xl border border-border bg-surface p-3 transition-ui hover:border-border-strong hover:bg-surface-hover has-checked:border-brand has-checked:bg-brand/5"
          >
            <Radio
              name="phoneChange"
              value={answer}
              checked={choice === answer}
              onChange={() => setChoice(answer)}
              className="mt-0.5 size-4 shrink-0 accent-brand"
            />
            <span className="flex flex-col gap-0.5">
              <span className="text-sm font-medium text-text-primary">{t(answer)}</span>
              <span className="text-xs text-text-secondary">{t(`${answer}Hint`)}</span>
            </span>
          </label>
        ))}
      </div>
      <FormMessage tone="warning">{t("pickOne")}</FormMessage>
    </fieldset>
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
