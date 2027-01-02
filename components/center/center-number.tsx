"use client";

import { createContext, startTransition, useCallback, useContext, useEffect, useState, type FormEvent, type ReactNode } from "react";
import { PhoneCall } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { giveContactAction } from "@/app/[locale]/(center)/students/actions";
import { ContactFields } from "@/components/center/contact-fields";
import { ParentFields } from "@/components/center/student-fields";
import { DialogLauncher, DialogSections, DialogShell, FormSection } from "@/components/shared/dialog-shell";
import { ErrorSummary } from "@/components/shared/error-summary";
import { AnswerMessage } from "@/components/shared/answer-message";
import { FormMessage } from "@/components/shared/form-message";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { useActionFeedback, useGuardedActionState } from "@/lib/ui/action-feedback";
import { useClientValidation } from "@/lib/ui/client-validation";
import { IDLE_PEOPLE_STATE, giveContactSchema } from "@/lib/validation/people";

/**
 * ADD7 (D-ADD7-13, docs/04 §31): **a number of the center's own** for a teacher's private
 * student. Staff type what the student or a parent gave them and confirm that; the student
 * is the branch's from then on. The window opens empty: KayEdu never brings the teacher's
 * contact here and never says whether the typed number is the same one.
 *
 * It opens from the student's page, and by itself after staff put a private student in a
 * class of another teacher (`CenterNumberProvider`, in the area's layout: the row that
 * asked may be gone by then). There it can be skipped.
 */
export type NumberAsked = { studentProfileId: string; name: string };

function CenterNumberDialog({
  student,
  enrolled = false,
  open,
  onOpenChange,
}: {
  student: NumberAsked;
  /** Opened after an enrolment: says why it is asked, and "Skip" instead of "Cancel". */
  enrolled?: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useTranslations("PrivateStudent.number");
  const tSections = useTranslations("Students.addSections");
  const tCommon = useTranslations("Settings.common");
  const tErrors = useTranslations("People.errors");
  const locale = useLocale();
  const [state, formAction, pending] = useGuardedActionState(giveContactAction, IDLE_PEOPLE_STATE);
  const { clientErrors, check } = useClientValidation(giveContactSchema);
  const fieldErrors = clientErrors ?? state.fieldErrors;
  useActionFeedback(state, { success: t("saved", { name: student.name }) });
  useEffect(() => {
    if (state.status === "saved") onOpenChange(false);
    // Once for each answer.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    if (!check(event.currentTarget, formData)) return;
    startTransition(() => formAction(formData));
  }

  const idPrefix = "center-number";
  return (
    <DialogShell
      open={open}
      onOpenChange={onOpenChange}
      keepOnBackdrop
      title={t("title", { name: student.name })}
      description={enrolled ? t("afterEnrol", { name: student.name }) : t("description")}
      formProps={{ onSubmit, noValidate: true }}
      cancelLabel={enrolled ? t("skip") : tCommon("cancel")}
      submitLabel={tCommon("save")}
      submitPending={pending}
    >
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="studentProfileId" value={student.studentProfileId} />
      <div className="flex flex-col gap-4">
        {state.error ? <AnswerMessage answer={state}>{tErrors(state.error)}</AnswerMessage> : null}
        <ErrorSummary fieldErrors={fieldErrors} />
        <FormMessage tone="info">{t("note")}</FormMessage>
        <DialogSections>
          <FormSection title={t("student")} icon={<PhoneCall />}>
            <ContactFields idPrefix={idPrefix} fieldErrors={fieldErrors} />
          </FormSection>
          <FormSection title={tSections("parent")} description={tSections("parentHint")}>
            <ParentFields idPrefix={idPrefix} fieldErrors={fieldErrors} />
          </FormSection>
        </DialogSections>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${idPrefix}-given`} className="flex min-h-11 items-center gap-3 text-sm font-medium text-text-primary">
            <Checkbox id={`${idPrefix}-given`} name="given" aria-invalid={fieldErrors?.given ? true : undefined} />
            {t("given")}
          </Label>
          {fieldErrors?.given ? (
            <p role="alert" className="text-sm text-danger-fg">
              {tErrors(fieldErrors.given)}
            </p>
          ) : null}
        </div>
      </div>
    </DialogShell>
  );
}

/** On the student's page, where every other student has Contact. */
export function CenterNumberButton({ student, className }: { student: NumberAsked; className?: string }) {
  const t = useTranslations("PrivateStudent.number");
  return (
    <DialogLauncher
      draft="center-number"
      button={(open) => (
        <Button type="button" variant="outline" onClick={open} className={className}>
          <PhoneCall className="size-4" aria-hidden />
          {t("button")}
        </Button>
      )}
      render={(dialog) => <CenterNumberDialog student={student} {...dialog} />}
    />
  );
}

const CenterNumberContext = createContext<((student: NumberAsked) => void) | null>(null);

export function CenterNumberProvider({ children }: { children: ReactNode }) {
  const [shown, setShown] = useState<(NumberAsked & { key: number }) | null>(null);
  const [open, setOpen] = useState(false);
  const show = useCallback((student: NumberAsked) => {
    setShown((last) => ({ ...student, key: (last?.key ?? 0) + 1 }));
    setOpen(false);
    // One frame later, so it enters like every dialog (Z16).
    requestAnimationFrame(() => setOpen(true));
  }, []);
  return (
    <CenterNumberContext value={show}>
      {children}
      {shown ? <CenterNumberDialog key={shown.key} student={shown} enrolled open={open} onOpenChange={setOpen} /> : null}
    </CenterNumberContext>
  );
}

/** Asks for the number when the answer of a staff enrolment says there is one to ask for. */
export function useAskNumber(): (result: { askNumber?: NumberAsked }) => void {
  const show = useContext(CenterNumberContext);
  return useCallback((result) => (result.askNumber ? show?.(result.askNumber) : undefined), [show]);
}
