"use client";

import { startTransition, useEffect, useState, type FormEvent } from "react";
import { Search, UserPlus } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import {
  addOwnStudentAction,
  findOwnStudentAction,
  registerOwnStudentAction,
} from "@/app/[locale]/(teacher)/teacher/students/manage-actions";
import { GradeWarningStep } from "@/components/center/grade-warning-step";
import { PlaceRefusal } from "@/components/center/place-refusal";
import { EducationSystemField, GradeField, type GradeOption } from "@/components/center/student-fields";
import { AnswerMessage } from "@/components/shared/answer-message";
import { DialogLauncher, DialogShell } from "@/components/shared/dialog-shell";
import { ErrorSummary } from "@/components/shared/error-summary";
import { Field, FieldGrid } from "@/components/shared/field";
import { FormMessage } from "@/components/shared/form-message";
import { ToggleRow } from "@/components/settings/toggle-row";
import { MutationIdField } from "@/components/shared/mutation-id-field";
import { NamePairFields } from "@/components/shared/name-pair-fields";
import { SubmitButton } from "@/components/shared/submit-button";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useDraftForm, useDraftState } from "@/lib/client/form-draft";
import type { BringState } from "@/lib/db/private-right";
import type { TeacherFoundStudent } from "@/lib/db/teacher-students";
import { offeredValue, prefillFromQuery, type NewStudentPrefill, type NewStudentStudy } from "@/lib/new-student-prefill";
import { PHONE_INPUT_MAX } from "@/lib/phone";
import { useActionFeedback, useGuardedActionState } from "@/lib/ui/action-feedback";
import { useClientValidation } from "@/lib/ui/client-validation";
import { cn } from "@/lib/utils";
import { SEARCH_QUERY_MAX } from "@/lib/validation/action-args";
import {
  IDLE_TEACHER_STUDENT_STATE,
  teacherRegisterStudentSchema,
  type TeacherStudentState,
} from "@/lib/validation/teacher-students";

/** The class or session being added to, with this branch's grades and systems for a new student. */
export type AddOwnStudentProps = {
  centerId: string;
  place: { kind: "class" | "session"; id: string };
  grades: GradeOption[];
  systems: GradeOption[];
  study: NewStudentStudy;
  /** ADD6: whether this teacher may add private students here. "off": the window says nothing about them. */
  bring: BringState;
};

const FIND_INPUT_ID = "own-student-query";

/** The posted fields every form here carries. */
function PlaceFields({ centerId, place }: Pick<AddOwnStudentProps, "centerId" | "place">) {
  const locale = useLocale();
  return (
    <>
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="centerId" value={centerId} />
      <input type="hidden" name="placeKind" value={place.kind} />
      <input type="hidden" name="placeId" value={place.id} />
    </>
  );
}

/** Sent through a transition, never a `<form action>`: React empties one when it answers. */
function sendWith(action: (formData: FormData) => void) {
  return (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const formData = new FormData(event.currentTarget, (event.nativeEvent as SubmitEvent).submitter);
    startTransition(() => action(formData));
  };
}

function useErrorText() {
  const t = useTranslations("TeacherAddStudent.errors");
  return (state: TeacherStudentState) => {
    if (!state.error || state.gradeWarning) return null;
    if (state.error === "sessionFull" && state.errorDate) return t("sessionFullOn", { date: state.errorDate });
    return t.has(state.error) ? t(state.error) : t("failed");
  };
}

/**
 * **Add a student** (BUG5, note 25; docs/04 §25.1) on a teacher's own class or
 * session page: find one by the whole code or phone — or by name, among the
 * students they already teach here — or register a new student of the branch.
 * The student shows as not paid; nothing here takes money.
 *
 * One dialog with two faces. A new student whose phone is on a student of this
 * branch already registers nobody: the dialog goes back to the search, showing
 * that student.
 */
export function AddOwnStudent(props: AddOwnStudentProps) {
  const t = useTranslations("TeacherAddStudent");
  return (
    <DialogLauncher
      draft="add-own-student"
      button={(openDialog) => (
        <Button variant="outline" className="h-11 w-full px-4 sm:w-auto" onClick={openDialog}>
          <UserPlus className="size-4" aria-hidden />
          {t("button")}
        </Button>
      )}
      render={(dialog) => <AddOwnStudentDialog {...props} {...dialog} />}
    />
  );
}

function AddOwnStudentDialog({
  centerId,
  place,
  grades,
  systems,
  study,
  bring,
  open,
  onOpenChange,
}: AddOwnStudentProps & { open: boolean; onOpenChange: (open: boolean) => void }) {
  const t = useTranslations("TeacherAddStudent");
  const tCommon = useTranslations("Settings.common");
  const tAdded = useTranslations("Students.addedNotPlaced");
  const errorText = useErrorText();
  const [found, find, finding] = useGuardedActionState(findOwnStudentAction, IDLE_TEACHER_STUDENT_STATE);
  useActionFeedback(found, { error: (_key, answer) => errorText(answer) });
  const [registered, register, registering] = useGuardedActionState(registerOwnStudentAction, IDLE_TEACHER_STUDENT_STATE);
  /** Set while a new student is typed in; null is the search. */
  const [prefill, setPrefill] = useDraftState<NewStudentPrefill | null>("newStudent", null);
  // A later search, or the form opened again, puts the "already here" answer away.
  const [leftHere, setLeftHere] = useState<TeacherStudentState | null>(null);
  const here = registered.phoneHere && leftHere !== registered ? registered : null;
  const mode = prefill && !here ? "new" : "find";

  useActionFeedback(registered, {
    success: (status, answer) => (status === "created" ? t(answer.privateStudent ? "privateStudent.created" : "created") : null),
  });
  useEffect(() => {
    if (registered.status === "created") onOpenChange(false);
    // Once for each answer.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [registered]);
  // Registered already: a language switch must not bring the typed fields back as a new form.
  const draft = useDraftForm()?.session ?? null;
  useEffect(() => {
    if (registered.registeredOnly) draft?.saved();
  }, [registered, draft]);

  const { clientErrors, check } = useClientValidation(teacherRegisterStudentSchema);
  const [dismissed, setDismissed] = useState<TeacherStudentState | null>(null);
  const warning = registered.gradeWarning && dismissed !== registered ? registered.gradeWarning : null;
  const placeless = registered.registeredOnly ?? null;

  if (mode === "new") {
    const fieldErrors = clientErrors ?? registered.fieldErrors;
    const refusal = errorText(registered);
    return (
      <DialogShell
        open={open}
        onOpenChange={onOpenChange}
        title={t("new.title")}
        description={t(`new.description.${place.kind}`)}
        formProps={{
          noValidate: true,
          onSubmit: (event) => {
            event.preventDefault();
            const formData = new FormData(event.currentTarget, (event.nativeEvent as SubmitEvent).submitter);
            if (check(event.currentTarget, formData)) startTransition(() => register(formData));
          },
        }}
        cancelLabel={placeless ? tAdded("close") : tCommon("cancel")}
        submitLabel={placeless ? tAdded("tryAgain") : t("new.submit")}
        submitPending={registering}
        submitDisabled={warning !== null}
        footerExtra={
          placeless ? undefined : (
            <Button type="button" variant="ghost" className="h-11 w-full px-3 sm:w-auto md:h-10" onClick={() => setPrefill(null)}>
              <Search className="size-4" aria-hidden />
              {t("new.back")}
            </Button>
          )
        }
      >
        <PlaceFields centerId={centerId} place={place} />
        <MutationIdField />
        <div className="flex flex-col gap-4">
          {warning ? (
            <GradeWarningStep warning={warning} pending={registering} asSubmit takeFocus onCancel={() => setDismissed(registered)} />
          ) : null}
          {refusal ? (
            <PlaceRefusal answer={registered} registered={placeless !== null} place={place.kind}>
              {refusal}
            </PlaceRefusal>
          ) : null}
          <ErrorSummary fieldErrors={fieldErrors} />
          {/* Registered: what was typed is saved. Hidden, not unmounted — it is sent with the next try. */}
          <div inert={warning !== null} className={cn("flex flex-col gap-4 inert:opacity-60", placeless && "hidden")}>
            <NewStudentFields prefill={prefill ?? {}} grades={grades} systems={systems} study={study} bring={bring} fieldErrors={fieldErrors} />
          </div>
        </div>
      </DialogShell>
    );
  }

  const answer = here ?? found;
  const results = answer.students ?? null;
  const findError = errorText(found);
  const openNew = () => {
    const field = document.getElementById(FIND_INPUT_ID);
    setLeftHere(registered);
    setPrefill(prefillFromQuery(field instanceof HTMLInputElement ? field.value.trim() : ""));
  };
  return (
    <DialogShell
      open={open}
      onOpenChange={onOpenChange}
      size="narrow"
      title={t("title")}
      description={t(`description.${place.kind}`)}
      cancelLabel={tAdded("close")}
    >
      <div className="flex flex-col gap-4">
        <form
          noValidate
          onSubmit={(event) => {
            setLeftHere(registered);
            sendWith(find)(event);
          }}
          className="flex flex-col gap-2 sm:flex-row sm:items-start"
        >
          <PlaceFields centerId={centerId} place={place} />
          <Field
            id={FIND_INPUT_ID}
            label={t("find.label")}
            hint={t("find.hint")}
            error={found.fieldErrors?.query ? t(`errors.${found.fieldErrors.query}`) : undefined}
            className="flex-1"
          >
            <Input
              id={FIND_INPUT_ID}
              name="query"
              type="search"
              autoComplete="off"
              dir="auto"
              maxLength={SEARCH_QUERY_MAX}
            />
          </Field>
          <SubmitButton pending={finding} className="w-full sm:mt-7 sm:w-auto">
            {t("find.submit")}
          </SubmitButton>
        </form>

        <div aria-live="polite" className="flex flex-col gap-3">
          {here ? <FormMessage tone="info">{t("find.phoneHere")}</FormMessage> : findError ? <AnswerMessage answer={found}>{findError}</AnswerMessage> : null}
          {results === null ? null : results.length === 0 ? (
            <p className="text-sm text-text-secondary">{t("find.none")}</p>
          ) : (
            <ul className="flex flex-col gap-2">
              {results.map((student) => (
                <FoundStudent key={student.id} student={student} query={answer.query ?? ""} centerId={centerId} place={place} />
              ))}
            </ul>
          )}
        </div>

        <Button type="button" variant="outline" className="h-11 w-full border-dashed px-4 sm:w-fit" onClick={openNew}>
          <UserPlus className="size-4" aria-hidden />
          {t("registerNew")}
        </Button>
      </div>
    </DialogShell>
  );
}

/** One student found: their name, code, grade and system — never a phone — and Add, or why there is none. */
function FoundStudent({
  student,
  query,
  centerId,
  place,
}: Pick<AddOwnStudentProps, "centerId" | "place"> & { student: TeacherFoundStudent; query: string }) {
  const t = useTranslations("TeacherAddStudent");
  const errorText = useErrorText();
  const [state, add, pending] = useGuardedActionState(addOwnStudentAction, IDLE_TEACHER_STUDENT_STATE);
  const [dismissed, setDismissed] = useState<TeacherStudentState | null>(null);
  useActionFeedback(state, { success: t(`addedToast.${place.kind}`) });

  const warning = state.gradeWarning && dismissed !== state ? state.gradeWarning : null;
  const error = errorText(state);
  const added = state.status === "added";
  return (
    <li className="rounded-xl border border-border p-3">
      <form onSubmit={sendWith(add)} className="flex flex-col gap-3">
        <PlaceFields centerId={centerId} place={place} />
        <input type="hidden" name="studentProfileId" value={student.id} />
        <input type="hidden" name="query" value={query} />
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <p dir="auto" className="text-sm font-medium break-words text-text-primary">
              {student.name}
            </p>
            <p className="flex flex-wrap gap-x-2 text-xs text-text-muted">
              <span dir="ltr">{student.studentCode}</span>
              {student.study ? <span>{student.study}</span> : null}
            </p>
          </div>
          {added || student.state ? (
            <Badge variant={added ? "success" : "neutral"} className="self-start sm:self-auto">
              {added ? t("added") : t(`state.${student.state!}`)}
            </Badge>
          ) : warning ? null : (
            <SubmitButton pending={pending} className="w-full sm:w-auto">
              {t("add")}
            </SubmitButton>
          )}
        </div>
        {warning ? (
          <GradeWarningStep warning={warning} pending={pending} asSubmit takeFocus onCancel={() => setDismissed(state)} />
        ) : null}
        {error ? <AnswerMessage answer={state}>{error}</AnswerMessage> : null}
      </form>
    </li>
  );
}

function NewStudentFields({
  prefill,
  grades,
  systems,
  study,
  bring,
  fieldErrors,
}: Pick<AddOwnStudentProps, "grades" | "systems" | "study" | "bring"> & {
  prefill: NewStudentPrefill;
  fieldErrors?: Record<string, string> | null;
}) {
  const t = useTranslations("TeacherAddStudent");
  const tPeople = useTranslations("People.fields");
  const tErrors = useTranslations("People.errors");
  const errors = fieldErrors ?? undefined;
  // ADD6: on at first for a teacher who may bring their own; nobody else sees it.
  const [privately, setPrivately] = useDraftState("privateStudent", bring === "on");
  const isPrivate = bring === "on" && privately;
  return (
    <>
      {bring === "on" ? (
        <ToggleRow
          name="privateStudent"
          label={t("privateStudent.label")}
          description={t(isPrivate ? "privateStudent.on" : "privateStudent.off")}
          checked={privately}
          onCheckedChange={setPrivately}
        />
      ) : bring === "hold" ? (
        <FormMessage tone="warning">{t("privateStudent.hold")}</FormMessage>
      ) : null}
      {/* ADD7 (D-ADD7-24): what the wall does and what it does not, where the contact is typed. */}
      {isPrivate ? <p className="text-xs text-text-secondary">{t("privateStudent.honest")}</p> : null}
      <NamePairFields
        idPrefix="own-student"
        values={prefill}
        error={(field) => errors?.[field]}
        translateOther={(key) => tErrors(key)}
        autoFocus
      />
      <FieldGrid>
        <Field
          id="own-student-phone"
          label={tPeople("phone")}
          hint={tPeople("phoneHint")}
          error={errors?.phone ? tErrors(errors.phone) : undefined}
          className="col-span-full"
        >
          <Input
            id="own-student-phone"
            name="phone"
            type="tel"
            inputMode="tel"
            autoComplete="off"
            dir="ltr"
            defaultValue={prefill.phone ?? ""}
            maxLength={PHONE_INPUT_MAX}
            placeholder={tPeople("phonePlaceholder")}
          />
        </Field>
        <GradeField
          idPrefix="own-student"
          gradeId={offeredValue(grades, study.gradeId)}
          grades={grades}
          fieldErrors={errors}
          noneLabel={t("new.choose")}
          required
        />
        <EducationSystemField
          idPrefix="own-student"
          educationSystemId={offeredValue(systems, study.educationSystemId)}
          systems={systems}
          fieldErrors={errors}
          noneLabel={t("new.choose")}
          required
        />
        {isPrivate ? (
          <Field
            id="own-student-parentPhone"
            label={t("privateStudent.parentPhone")}
            hint={t("privateStudent.parentPhoneHint")}
            error={errors?.parentPhone ? tErrors(errors.parentPhone) : undefined}
            className="col-span-full"
          >
            <Input
              id="own-student-parentPhone"
              name="parentPhone"
              type="tel"
              inputMode="tel"
              autoComplete="off"
              dir="ltr"
              maxLength={PHONE_INPUT_MAX}
              placeholder={tPeople("phonePlaceholder")}
            />
          </Field>
        ) : null}
      </FieldGrid>
    </>
  );
}
