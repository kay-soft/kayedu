"use client";

import { useLocale, useTranslations } from "next-intl";

import { completeStudentProfileAction } from "@/app/[locale]/(student)/student/profile/actions";
import { ContactFields, type ContactValues } from "@/components/center/contact-fields";
import { PersonFields, type PersonValues } from "@/components/center/person-fields";
import {
  StudentFields,
  type GradeOption,
  type StudentValues,
} from "@/components/center/student-fields";
import { AnswerMessage } from "@/components/shared/answer-message";
import { SubmitButton } from "@/components/shared/submit-button";
import { IDLE_STUDENT_STATE } from "@/lib/validation/student";
import { useActionFeedback, useGuardedActionState } from "@/lib/ui/action-feedback";
import { DraftNote } from "@/components/shared/draft-note";
import { FormDraft, useDraftSaved } from "@/lib/client/form-draft";

/**
 * The one-time profile-completion form (M18, spec §4.3 item 4): the
 * `(student)` layout renders this in place of every page's own content
 * until the student's auto-seeded profile (`ensureStudentProfile`,
 * `lib/db/reservations.ts` — name/email/phone/altPhone only, no grade, no
 * parent contact) is filled out, exactly once. Reuses the same field
 * components the receptionist's add-student dialog uses — the same fields,
 * filled in by the student themselves, not a second, thinner form.
 */
function ProfileCompletionFormFields({
  centerId,
  studentProfileId,
  centerName,
  name,
  contact,
  student,
  grades,
  systems,
  noneLabel,
}: {
  centerId: string;
  studentProfileId: string;
  centerName: string;
  name: PersonValues;
  contact: ContactValues;
  student: StudentValues;
  grades: GradeOption[];
  /** AA4 — the education systems this branch offers. */
  systems: GradeOption[];
  noneLabel: string;
}) {
  const t = useTranslations("StudentProfile");
  const tErrors = useTranslations("People.errors");
  const locale = useLocale();

  const [state, formAction] = useGuardedActionState(
    completeStudentProfileAction,
    IDLE_STUDENT_STATE,
  );
  const tToast = useTranslations("Toasts");
  useActionFeedback(state, { success: () => tToast("saved"), redirected: () => tToast("saved") });
  useDraftSaved(state.status ? state : null);

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-6 py-8">
      <div className="flex flex-col gap-1.5">
        <h1 className="text-2xl font-bold text-text-primary">{t("title")}</h1>
        <p className="text-sm text-text-secondary">
          {t("description", { center: centerName })}
        </p>
      </div>

      <form action={formAction} className="flex flex-col gap-5">
        <DraftNote />
        <input type="hidden" name="locale" value={locale} />
        <input type="hidden" name="centerId" value={centerId} />
        <input type="hidden" name="studentProfileId" value={studentProfileId} />

        <PersonFields idPrefix="profile" values={name} fieldErrors={state.fieldErrors} ownProfile />
        <ContactFields idPrefix="profile" values={contact} fieldErrors={state.fieldErrors} ownProfile />
        <StudentFields
          idPrefix="profile"
          values={student}
          grades={grades}
          systems={systems}
          fieldErrors={state.fieldErrors}
          noneLabel={noneLabel}
        />

        {state.error ? <AnswerMessage answer={state}>{tErrors(state.error)}</AnswerMessage> : null}
        <SubmitButton className="w-full sm:w-auto">{t("submit")}</SubmitButton>
      </form>
    </div>
  );
}

/** AA3: what is typed here survives a language switch (docs/02 §8). */
export function ProfileCompletionForm(props: Parameters<typeof ProfileCompletionFormFields>[0]) {
  return (
    <FormDraft form="profile-completion">
      <ProfileCompletionFormFields {...props} />
    </FormDraft>
  );
}
