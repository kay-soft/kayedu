"use client";

import { startTransition, useEffect, useState, type FormEvent } from "react";
import { UserRound, Users } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import {
  createStudentAction,
  lookupPersonByPhoneAction,
} from "@/app/[locale]/(center)/students/actions";
import { ContactFields } from "@/components/center/contact-fields";
import { MatchPanel } from "@/components/center/match-panel";
import { GradeWarningStep } from "@/components/center/grade-warning-step";
import { PersonFields } from "@/components/center/person-fields";
import { PhoneLookupField } from "@/components/center/phone-lookup-field";
import {
  EducationSystemField,
  GradeField,
  ParentFields,
  type GradeOption,
} from "@/components/center/student-fields";
import { DialogSections, DialogShell, FormSection } from "@/components/shared/dialog-shell";
import { ErrorSummary } from "@/components/shared/error-summary";
import { FormMessage } from "@/components/shared/form-message";
import { IDLE_PEOPLE_STATE, type MatchCandidate, studentCreateSchema } from "@/lib/validation/people";
import { useActionFeedback, useGuardedActionState } from "@/lib/ui/action-feedback";
import { useDraftSeed, useDraftState } from "@/lib/client/form-draft";
import { offeredValue, type NewStudentPrefill, type NewStudentStudy } from "@/lib/new-student-prefill";
import { useClientValidation } from "@/lib/ui/client-validation";

/**
 * Register a student (spec §4.1 item 4) — the body of the "Add student"
 * dialog, laid out in the shared `DialogShell` (R10b, docs/04 §11.19): the
 * dialog's header and footer stay put, the sections scroll between them.
 *
 * A student is registered **once** on the platform and connected to this
 * center. If the phone or email already belongs to someone, the action stops
 * and returns the match; the match panel sits directly under the phone field,
 * and confirming it attaches a new `StudentProfile` to that existing person
 * instead of creating a duplicate (spec §5). While a match waits, the
 * dialog's own "Register student" is held back — the panel's **Use this
 * person** is the one forward action.
 *
 * The form submits through `startTransition`, not a `<form action>`, which
 * React 19 resets once the action returns — a refused or "match found" submit
 * keeps everything typed.
 *
 * BUG3 (note 7): opened from a search that found nobody it starts with what was
 * typed there (`prefill`), and from a class or a session with that one's grade
 * and system (`study`). With `classGroupId` it registers and enrols together,
 * and asks first when the grade or system differs.
 */
export function StudentForm({
  open,
  onOpenChange,
  grades,
  systems,
  noneLabel,
  prefill,
  study,
  classGroupId,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  grades: GradeOption[];
  systems: GradeOption[];
  noneLabel: string;
  prefill?: NewStudentPrefill;
  study?: NewStudentStudy;
  /** The class page: register and enrol in this class. */
  classGroupId?: string;
  /** The desk: go on with the student just registered. */
  onCreated?: (studentProfileId: string) => void;
}) {
  const t = useTranslations("Students");
  const tSections = useTranslations("Students.addSections");
  const tCommon = useTranslations("Settings.common");
  const tErrors = useTranslations("People.errors");
  const locale = useLocale();

  const [state, formAction, pending] = useGuardedActionState(
    createStudentAction,
    IDLE_PEOPLE_STATE,
  );
  // The action's own schema, run before the round trip (docs/04 §14.2).
  const { clientErrors, check } = useClientValidation(studentCreateSchema);
  const fieldErrors = clientErrors ?? state.fieldErrors;
  const [dismissedMatch, setDismissedMatch] = useState<string | null>(null);
  const [linkedMatch, setLinkedMatch] = useDraftState<MatchCandidate | null>("linkedMatch", null);

  const start = useDraftSeed("prefill", prefill ?? {});
  const [dismissedWarning, setDismissedWarning] = useState<object | null>(null);

  const tToast = useTranslations("Toasts");
  useActionFeedback(state, { success: classGroupId ? tToast("enrolled") : t("registered") });
  useEffect(() => {
    if (state.status !== "created") return;
    onOpenChange(false);
    if (state.studentProfileId) onCreated?.(state.studentProfileId);
    // Once for each answer, whatever the page passes in on its next render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);

  const match =
    state.status === "matchFound" &&
    state.match &&
    state.match.userId !== dismissedMatch
      ? state.match
      : null;

  const warning = state.gradeWarning && dismissedWarning !== state ? state.gradeWarning : null;
  // The warning's answer goes with the person already confirmed, or the match would be asked again.
  const linkUserId = linkedMatch?.userId ?? match?.userId ?? (warning ? state.match?.userId : null) ?? null;

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    // With the button that sent it: the warning's answer is that button's own value.
    const formData = new FormData(event.currentTarget, (event.nativeEvent as SubmitEvent).submitter);
    if (!check(event.currentTarget, formData)) return;
    startTransition(() => formAction(formData));
  }

  return (
    <DialogShell
      open={open}
      onOpenChange={onOpenChange}
      title={t("addTitle")}
      description={classGroupId ? t("addToClassDescription") : t("addDescription")}
      formProps={{ onSubmit, noValidate: true }}
      cancelLabel={tCommon("cancel")}
      submitLabel={classGroupId ? t("addToClassSubmit") : t("add")}
      submitPending={pending}
      submitDisabled={match !== null || warning !== null}
    >
      <input type="hidden" name="locale" value={locale} />
      {linkUserId ? (
        <input type="hidden" name="linkUserId" value={linkUserId} />
      ) : null}
      {classGroupId ? <input type="hidden" name="classGroupId" value={classGroupId} /> : null}

      <div className="flex flex-col gap-3">
        {warning ? (
          <GradeWarningStep warning={warning} pending={pending} asSubmit takeFocus onCancel={() => setDismissedWarning(state)} />
        ) : null}
        {state.error && !state.gradeWarning ? (
          <FormMessage>{tErrors(state.error, state.errorDate ? { date: state.errorDate } : undefined)}</FormMessage>
        ) : null}
        <ErrorSummary fieldErrors={fieldErrors} />

        {/* Y4 (docs/04 §15): a section card holds three or more fields — the grade
            sits beside the email in Person, and the parent's four fields are the
            second card. AA9 (T7): no photo note — students have no photo. */}
        {/* While the question is open the fields wait for its answer; Cancel gives them back. */}
        <div inert={warning !== null} className="inert:opacity-60">
        <DialogSections>
          <FormSection
            title={tSections("person")}
            description={tSections("personHint")}
            icon={<UserRound />}
          >
            {!linkedMatch ? (
              <PhoneLookupField lookup={lookupPersonByPhoneAction} onMatch={setLinkedMatch} />
            ) : null}
            <PersonFields
              key={`person-${linkedMatch?.userId ?? "new"}`}
              idPrefix="student-create"
              values={
                linkedMatch?.name
                  ? { firstName: linkedMatch.name.split(" ")[0], lastName: linkedMatch.name.split(" ").slice(1).join(" ") }
                  : start
              }
              fieldErrors={fieldErrors}
            />
            <ContactFields
              key={`contact-${linkedMatch?.userId ?? "new"}`}
              idPrefix="student-create"
              values={linkedMatch ? { phone: linkedMatch.phone ?? "", email: linkedMatch.email ?? "" } : start}
              fieldErrors={fieldErrors}
              afterEmail={
                <>
                  <GradeField
                    idPrefix="student-create"
                    gradeId={offeredValue(grades, study?.gradeId)}
                    grades={grades}
                    fieldErrors={fieldErrors}
                    noneLabel={noneLabel}
                  />
                  <EducationSystemField
                    idPrefix="student-create"
                    educationSystemId={offeredValue(systems, study?.educationSystemId)}
                    systems={systems}
                    fieldErrors={fieldErrors}
                    noneLabel={noneLabel}
                  />
                </>
              }
              belowPhone={
                match ? (
                  <MatchPanel
                    match={match}
                    linkLabel={t("linkAsStudent")}
                    blocked={match.existingHere === "student"}
                    onCancel={() => setDismissedMatch(match.userId)}
                    pending={pending}
                  />
                ) : null
              }
            />
          </FormSection>

          <FormSection
            title={tSections("parent")}
            description={tSections("parentHint")}
            icon={<Users />}
          >
            <ParentFields idPrefix="student-create" fieldErrors={fieldErrors} />
          </FormSection>
        </DialogSections>
        </div>

      </div>
    </DialogShell>
  );
}
