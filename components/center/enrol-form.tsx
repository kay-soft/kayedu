"use client";

import { useEffect, useRef, useState } from "react";
import { UserPlus } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { enrollStudentAction } from "@/app/[locale]/(center)/classes/actions";
import { useAskNumber } from "@/components/center/center-number";
import { GradeWarningStep, useGradeChangedText } from "@/components/center/grade-warning-step";
import { AnswerMessage } from "@/components/shared/answer-message";
import { SlotQuestionField, useSlotAnswer } from "@/components/shared/slot-question";
import { SubmitButton } from "@/components/shared/submit-button";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { notify } from "@/components/ui/toast";
import { useActionFeedback, useGuardedActionState } from "@/lib/ui/action-feedback";
import { cn } from "@/lib/utils";
import { IDLE_CLASS_STATE, type ClassActionState } from "@/lib/validation/classes";

/**
 * Y8 (D-Y08) — one staff "Enrol" with the grade check in front of it: the
 * class page's candidate rows (`source="class"`, the class fixed) and the
 * student page's "Enrol in a class" (`source="student"`, a class picked from
 * this branch's active classes). Enrolment only — no session choice here. The
 * form posts `enrollStudentAction`; a grade mismatch comes back as the warning
 * step, drawn inside the same form, whose answer buttons submit it again with
 * `gradeDecision` (everything else as it was). Errors show beside the form.
 */
export function EnrolForm({
  studentProfileId,
  source,
  classGroupId,
  classes,
  className,
}: {
  studentProfileId: string;
  source: "class" | "student";
  /** The class page: the class is fixed. */
  classGroupId?: string;
  /** The student page: the classes to choose from (already this branch's, active, not joined). */
  classes?: { id: string; label: string }[];
  className?: string;
}) {
  const t = useTranslations("Classes.roster");
  const tStudent = useTranslations("Students.enrol");
  const tErrors = useTranslations("Classes.errors");
  const tToast = useTranslations("Toasts");
  const gradeChangedText = useGradeChangedText();
  const askNumber = useAskNumber();
  const locale = useLocale();

  // BUG3: on the class page the student leaves the results as they are enrolled,
  // and this form with them, so its answer is said as it arrives.
  const leaves = source === "class";
  const [state, formAction] = useGuardedActionState<ClassActionState>(async (previous, formData) => {
    const result = await enrollStudentAction(previous, formData);
    if (leaves && result.status) notify("success", tToast("enrolled"));
    if (leaves && result.gradeChanged) notify("info", gradeChangedText(result.gradeChanged));
    askNumber(result);
    return result;
  }, IDLE_CLASS_STATE);
  const [picked, setPicked] = useState(classGroupId ?? "");
  const [dismissed, setDismissed] = useState<object | null>(null);
  useActionFeedback(state, { success: leaves ? undefined : tToast("enrolled") });

  // BUG2 (note 4) — "full" or a grade warning is about the class it was asked for.
  const { answer, question } = useSlotAnswer(state, { classGroupId: picked });
  const warning = answer.gradeWarning && dismissed !== state ? answer.gradeWarning : null;
  const refusal =
    answer.error === "gradeHasClasses" || answer.error === "gradeNotOffered" || answer.error === "gradeMoveChanged"
      ? answer.error
      : null;
  // After a grade change here: the account grade is the student's to change.
  const noted = useRef<object | null>(null);
  useEffect(() => {
    if (leaves || !state.gradeChanged || noted.current === state) return;
    noted.current = state;
    notify("info", gradeChangedText(state.gradeChanged));
  }, [state, gradeChangedText, leaves]);

  return (
    <form action={formAction} className={cn("flex flex-col gap-3", className)}>
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="studentProfileId" value={studentProfileId} />
      <input type="hidden" name="source" value={source} />
      {classes ? null : <input type="hidden" name="classGroupId" value={classGroupId} />}
      <SlotQuestionField question={question} />

      {warning ? (
        <GradeWarningStep
          warning={warning}
          refusal={refusal}
          pending={false}
          asSubmit
          onCancel={() => setDismissed(state)}
        />
      ) : null}

      <div className={cn("flex flex-col gap-2 sm:flex-row sm:items-end", warning && "hidden")}>
        {classes ? (
          <div className="flex min-w-0 flex-1 flex-col gap-1.5">
            <Label htmlFor={`enrol-class-${studentProfileId}`}>{tStudent("classLabel")}</Label>
            <Select
              id={`enrol-class-${studentProfileId}`}
              name="classGroupId"
              value={picked}
              onValueChange={setPicked}
            >
              <option value="" disabled>
                {tStudent("placeholder")}
              </option>
              {classes.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.label}
                </option>
              ))}
            </Select>
          </div>
        ) : null}
        <SubmitButton className="w-full sm:w-auto" disabled={picked === ""}>
          <UserPlus className="size-4" aria-hidden />
          {classes ? tStudent("submit") : t("enroll")}
        </SubmitButton>
      </div>

      {answer.error && !warning ? (
        <AnswerMessage answer={answer}>
          {answer.error === "sessionFull" && answer.errorDate
            ? tErrors("sessionFull", { date: answer.errorDate })
            : tErrors(answer.error)}
        </AnswerMessage>
      ) : null}
    </form>
  );
}
