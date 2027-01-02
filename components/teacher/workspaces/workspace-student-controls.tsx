"use client";

import { startTransition, type ReactNode } from "react";
import { Pencil, Plus, UserMinus, UserPlus, Users } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import {
  addWorkspaceStudentAction,
  copyWorkspaceStudentAction,
  enrolWorkspaceStudentAction,
  removeWorkspaceEnrollmentAction,
  updateWorkspaceStudentAction,
} from "@/app/[locale]/(teacher)/teacher/workspaces/student-actions";
import { WhoseNumber } from "@/components/center/whose-number";
import { ConfirmAction } from "@/components/shared/confirm-action";
import { NamePairFields, type NamePairValues } from "@/components/shared/name-pair-fields";
import { ParentFields, type StudentValues } from "@/components/center/student-fields";
import { DialogLauncher, DialogShell } from "@/components/shared/dialog-shell";
import { Field, FieldGrid } from "@/components/shared/field";
import { AnswerMessage } from "@/components/shared/answer-message";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { PHONE_INPUT_MAX, formatPhone } from "@/lib/phone";
import { useActionFeedback, useGuardedActionState } from "@/lib/ui/action-feedback";
import { useClientValidation } from "@/lib/ui/client-validation";
import { IDLE_WORKSPACE_STUDENT_STATE, workspaceStudentUpdateSchema } from "@/lib/validation/workspace-students";

/**
 * Teacher → Workspaces → Students, a student's own page and a class's roster
 * (W8b, D-W39; docs/04 §11.37). Add student, Add from my other workspaces,
 * Edit (BUG8), and Enrol / Remove on a class. The server looks nobody up by the
 * number, so it has nothing to say about whether it has an account.
 */

/** One translator: the W8b refusals first, then the workspace's, then the generic line. */
export function useWorkspaceStudentMessage() {
  const t = useTranslations("WorkspaceStudents.errors");
  const tWorkspace = useTranslations("Workspaces.errors");
  return (key: string | undefined): string | undefined => {
    if (!key) return undefined;
    if (t.has(key)) return t(key);
    if (tWorkspace.has(key)) return tWorkspace(key);
    return tWorkspace("generic");
  };
}

export type GradeOption = { id: string; label: string };
export type CopyableGroupOption = {
  workspaceId: string;
  workspaceName: string;
  students: { id: string; label: string }[];
};

/** "Add student" — the D-W39 item 1 form. */
export function AddWorkspaceStudentButton({
  workspaceId,
  grades,
  systems,
  asksOwner,
}: {
  workspaceId: string;
  grades: GradeOption[];
  /** AA4 — every active education system (a workspace picks none). */
  systems: GradeOption[];
  /** Whether "Is this you?" is on (`SIGNUP_PHONE_AUTOLINK`): the window promises only what happens. */
  asksOwner: boolean;
}) {
  const t = useTranslations("WorkspaceStudents.add");
  return (
    <DialogLauncher
      draft="new-student"
      button={(open) => (
        <Button type="button" onClick={open} className="h-11 w-full px-4 sm:w-fit">
          <UserPlus className="size-4" aria-hidden />
          {t("button")}
        </Button>
      )}
      render={(dialog) => <AddStudentDialog {...dialog} workspaceId={workspaceId} grades={grades} systems={systems} asksOwner={asksOwner} />}
    />
  );
}

function AddStudentDialog({
  open,
  onOpenChange,
  workspaceId,
  grades,
  systems,
  asksOwner,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  workspaceId: string;
  grades: GradeOption[];
  systems: GradeOption[];
  asksOwner: boolean;
}) {
  const t = useTranslations("WorkspaceStudents.add");
  const message = useWorkspaceStudentMessage();
  const locale = useLocale();
  const [state, formAction, pending] = useGuardedActionState(addWorkspaceStudentAction, IDLE_WORKSPACE_STUDENT_STATE);
  useActionFeedback(state, {
    success: () => {
      onOpenChange(false);
      return t("added");
    },
  });
  const errors = state.fieldErrors ?? {};
  return (
    <DialogShell
      open={open}
      onOpenChange={onOpenChange}
      size="narrow"
      title={t("title")}
      description={t(asksOwner ? "description" : "descriptionPlain")}
      cancelLabel={t("cancel")}
      submitLabel={t("submit")}
      submitPending={pending}
      formProps={{ action: formAction, noValidate: true }}
    >
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="workspaceId" value={workspaceId} />
      <div className="flex flex-col gap-3">
        {state.error ? <AnswerMessage answer={state}>{message(state.error)}</AnswerMessage> : null}
        <StudentRecordFields idPrefix="ws-student" grades={grades} systems={systems} errors={errors} phoneHint={t("phoneHint")} />
      </div>
    </DialogShell>
  );
}

/** What of a workspace student's record a form starts from. */
export type WorkspaceStudentValues = NamePairValues & Omit<StudentValues, "studentCode"> & { phone?: string | null };

/** The record's own fields, the same for Add student and for Edit. */
function StudentRecordFields({
  idPrefix,
  values,
  grades,
  systems,
  errors,
  phoneHint,
  phoneError,
  belowPhone,
}: {
  idPrefix: string;
  values?: WorkspaceStudentValues;
  grades: GradeOption[];
  systems: GradeOption[];
  errors: Record<string, string>;
  phoneHint: string;
  /** A refusal already in words: one that carries a value ("… in 24 minutes"). */
  phoneError?: string;
  belowPhone?: ReactNode;
}) {
  const t = useTranslations("WorkspaceStudents.add");
  const tPeople = useTranslations("People.fields");
  const message = useWorkspaceStudentMessage();
  const choice = (field: "gradeId" | "educationSystemId", label: string, options: GradeOption[]) => (
    <Field id={`${idPrefix}-${field}`} label={label} error={message(errors[field])}>
      <Select id={`${idPrefix}-${field}`} name={field} defaultValue={values?.[field] ?? ""}>
        <option value="">{t("noGrade")}</option>
        {options.map((option) => (
          <option key={option.id} value={option.id}>
            {option.label}
          </option>
        ))}
      </Select>
    </Field>
  );
  return (
    <>
      {/* Z12 (D-Z12): the student's name in English and in Arabic, both required. */}
      <NamePairFields idPrefix={idPrefix} values={values} error={(field) => errors[field]} translateOther={(key) => message(key) ?? ""} />
      <FieldGrid>
        <Field id={`${idPrefix}-phone`} label={tPeople("phone")} hint={phoneHint} error={phoneError ?? message(errors.phone)}>
          <Input
            id={`${idPrefix}-phone`}
            name="phone"
            type="tel"
            inputMode="tel"
            dir="ltr"
            required
            defaultValue={formatPhone(values?.phone)}
            maxLength={PHONE_INPUT_MAX}
            autoComplete="off"
            aria-invalid={phoneError || errors.phone ? true : undefined}
          />
        </Field>
        {belowPhone ? <div className="col-span-full">{belowPhone}</div> : null}
        {choice("gradeId", t("grade"), grades)}
        {choice("educationSystemId", t("system"), systems)}
      </FieldGrid>
      {/* AA9 (T49): the optional parent block — a parent phone that belongs to
          a KayEdu account links that parent, to this workspace alone (T8). */}
      <div className="flex flex-col gap-2 border-t border-border pt-3">
        <p className="text-sm font-medium text-text-primary">{t("parentTitle")}</p>
        <p className="text-xs text-text-secondary">{t("parentHint")}</p>
        <ParentFields idPrefix={idPrefix} values={values} fieldErrors={errors} />
      </div>
    </>
  );
}

type EditProps = {
  workspaceId: string;
  studentProfileId: string;
  values: WorkspaceStudentValues;
  grades: GradeOption[];
  systems: GradeOption[];
};

/** BUG8 (note 37): "Edit" on the student's own page. */
export function EditWorkspaceStudentButton(props: EditProps) {
  const t = useTranslations("WorkspaceStudents.edit");
  return (
    <DialogLauncher
      draft="workspace-student"
      button={(open) => (
        <Button type="button" variant="outline" onClick={open} className="h-11 w-full px-4 sm:w-fit">
          <Pencil className="size-4" aria-hidden />
          {t("button")}
        </Button>
      )}
      render={(dialog) => <EditStudentDialog {...dialog} {...props} />}
    />
  );
}

/**
 * Submits through `onSubmit` (docs/04 §11.15): the server may answer with a
 * question, "Whose is the new number?", and what was typed stays in place.
 */
function EditStudentDialog({
  open,
  onOpenChange,
  workspaceId,
  studentProfileId,
  values,
  grades,
  systems,
}: EditProps & { open: boolean; onOpenChange: (open: boolean) => void }) {
  const t = useTranslations("WorkspaceStudents.edit");
  const tPeople = useTranslations("People.errors");
  const tPhone = useTranslations("Students.phoneChange");
  const message = useWorkspaceStudentMessage();
  const locale = useLocale();
  const [state, formAction, pending] = useGuardedActionState(updateWorkspaceStudentAction, IDLE_WORKSPACE_STUDENT_STATE);
  const { clientErrors, check } = useClientValidation(workspaceStudentUpdateSchema);
  useActionFeedback(state, {
    success: (status) => {
      if (status !== "saved") return null;
      onOpenChange(false);
      return t("saved");
    },
  });
  const errors = clientErrors ?? state.fieldErrors ?? {};
  return (
    <DialogShell
      open={open}
      onOpenChange={onOpenChange}
      size="narrow"
      title={t("title")}
      description={t("description")}
      cancelLabel={t("cancel")}
      submitLabel={t("submit")}
      submitPending={pending}
      formProps={{
        noValidate: true,
        onSubmit: (event) => {
          event.preventDefault();
          const formData = new FormData(event.currentTarget);
          if (check(event.currentTarget, formData)) startTransition(() => formAction(formData));
        },
      }}
    >
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="workspaceId" value={workspaceId} />
      <input type="hidden" name="studentProfileId" value={studentProfileId} />
      <div className="flex flex-col gap-3">
        {state.error ? <AnswerMessage answer={state}>{message(state.error)}</AnswerMessage> : null}
        <StudentRecordFields
          idPrefix={`ws-edit-${studentProfileId}`}
          values={values}
          grades={grades}
          systems={systems}
          errors={errors}
          phoneHint={tPhone("hint")}
          phoneError={errors.phone === "tooManyPhoneChanges" ? tPeople("tooManyPhoneChanges", { minutes: state.minutes ?? 60 }) : undefined}
          belowPhone={state.status === "askWhose" ? <WhoseNumber /> : undefined}
        />
      </div>
    </DialogShell>
  );
}

/** "Add from my other workspaces" — the teacher's own profiles elsewhere, copied (D-W39 item 2). */
export function CopyWorkspaceStudentButton({ workspaceId, groups }: { workspaceId: string; groups: CopyableGroupOption[] }) {
  const t = useTranslations("WorkspaceStudents.copy");
  if (groups.length === 0) return null;
  return (
    <DialogLauncher
      button={(open) => (
        <Button type="button" variant="outline" onClick={open} className="h-11 w-full px-4 sm:w-fit">
          <Users className="size-4" aria-hidden />
          {t("button")}
        </Button>
      )}
      render={(dialog) => <CopyStudentDialog {...dialog} workspaceId={workspaceId} groups={groups} />}
    />
  );
}

function CopyStudentDialog({
  open,
  onOpenChange,
  workspaceId,
  groups,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  workspaceId: string;
  groups: CopyableGroupOption[];
}) {
  const t = useTranslations("WorkspaceStudents.copy");
  const message = useWorkspaceStudentMessage();
  const locale = useLocale();
  const [state, formAction, pending] = useGuardedActionState(copyWorkspaceStudentAction, IDLE_WORKSPACE_STUDENT_STATE);
  useActionFeedback(state, {
    success: () => {
      onOpenChange(false);
      return t("added");
    },
  });
  return (
    <DialogShell
      open={open}
      onOpenChange={onOpenChange}
      size="narrow"
      title={t("title")}
      description={t("description")}
      cancelLabel={t("cancel")}
      submitLabel={t("submit")}
      submitPending={pending}
      formProps={{ action: formAction }}
    >
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="workspaceId" value={workspaceId} />
      <div className="flex flex-col gap-3">
        {state.error ? <AnswerMessage answer={state}>{message(state.error)}</AnswerMessage> : null}
        <Field id="ws-student-source" label={t("student")} error={message(state.fieldErrors?.source)}>
          <Select id="ws-student-source" name="source" defaultValue="" required>
            <option value="" disabled>
              {t("pick")}
            </option>
            {/* The product's Select reads plain <option> children only (no groups): each names its workspace. */}
            {groups.flatMap((group) =>
              group.students.map((student) => (
                <option key={`${group.workspaceId}:${student.id}`} value={`${group.workspaceId}:${student.id}`}>
                  {`${student.label} · ${group.workspaceName}`}
                </option>
              )),
            )}
          </Select>
        </Field>
      </div>
    </DialogShell>
  );
}

/** A class page's "Enrol student" — one of the workspace's own active profiles (D-W39 item 11). */
export function EnrolStudentForm({
  workspaceId,
  classId,
  students,
}: {
  workspaceId: string;
  classId: string;
  students: { id: string; label: string }[];
}) {
  const t = useTranslations("WorkspaceStudents.roster");
  const message = useWorkspaceStudentMessage();
  const locale = useLocale();
  const [state, formAction, pending] = useGuardedActionState(enrolWorkspaceStudentAction, IDLE_WORKSPACE_STUDENT_STATE);
  useActionFeedback(state, { success: t("enrolled") });
  if (students.length === 0) return <p className="text-sm text-text-secondary">{t("nobodyToEnrol")}</p>;
  return (
    <form action={formAction} className="flex flex-col gap-3 rounded-xl border border-border p-3 sm:flex-row sm:items-end sm:p-4">
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="workspaceId" value={workspaceId} />
      <input type="hidden" name="classId" value={classId} />
      <div className="min-w-0 flex-1">
        {state.error ? <AnswerMessage answer={state}>{message(state.error)}</AnswerMessage> : null}
        <Field id={`ws-enrol-${classId}`} label={t("student")} error={message(state.fieldErrors?.studentProfileId)}>
          <Select id={`ws-enrol-${classId}`} name="studentProfileId" defaultValue="">
            <option value="" disabled>
              {t("pick")}
            </option>
            {students.map((student) => (
              <option key={student.id} value={student.id}>
                {student.label}
              </option>
            ))}
          </Select>
        </Field>
      </div>
      <Button type="submit" disabled={pending} className="h-11 w-full px-4 sm:w-fit">
        <Plus className="size-4" aria-hidden />
        {t("enrol")}
      </Button>
    </form>
  );
}

/** Remove from the class (confirmed) — the staff removal's effect. */
export function RemoveEnrollmentButton({
  workspaceId,
  classId,
  enrollmentId,
  studentName,
}: {
  workspaceId: string;
  classId: string;
  enrollmentId: string;
  studentName: string;
}) {
  const t = useTranslations("WorkspaceStudents.roster");
  const message = useWorkspaceStudentMessage();
  const locale = useLocale();
  const [state, formAction] = useGuardedActionState(removeWorkspaceEnrollmentAction, IDLE_WORKSPACE_STUDENT_STATE);
  useActionFeedback(state, { success: t("removed"), error: (key) => message(key) ?? null });
  return (
    <ConfirmAction
      label={t("remove", { name: studentName })}
      icon={<UserMinus className="size-4" aria-hidden />}
      iconOnly
      triggerClassName="size-11"
      title={t("removeTitle")}
      description={t("removeDescription")}
      confirmLabel={t("removeConfirm")}
      action={formAction}
      fields={{ locale, workspaceId, classId, enrollmentId }}
    />
  );
}
