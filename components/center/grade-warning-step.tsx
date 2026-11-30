"use client";

import { AlertTriangle, Loader2 } from "lucide-react";
import { useTranslations } from "next-intl";

import { FormMessage } from "@/components/shared/form-message";
import { Button } from "@/components/ui/button";
import type { GradeChanged, GradeWarning } from "@/lib/grade-warning";

/**
 * Y8 (D-Y08, docs/04 §14.5) — "Is this the right student?", the step that
 * comes before anything is written when the student's grade (here, or on
 * their account) differs from the class's or session's. Three answers:
 * **Cancel** · **Continue anyway** · **Change their grade here to X and
 * continue** (only with `student.promote`, and only when this branch's grade
 * is the one that differs). A refused change lists the classes of the current
 * grade and leaves Cancel / Continue anyway. An amber notice (pending/warning
 * semantics, docs/04 §2); on a phone the buttons stack full width with the
 * primary last.
 *
 * Two ways to answer: `onContinue` / `onChange` (a host that sends the form
 * itself — the confirm panel), or `asSubmit` (a host whose `<form action>` is
 * the action: the answer buttons are submit buttons carrying
 * `name="gradeDecision"`, so the form's other fields go with them).
 */
export function GradeWarningStep({
  warning,
  refusal,
  pending,
  onCancel,
  onContinue,
  onChange,
  asSubmit = false,
}: {
  warning: GradeWarning;
  /** The server's refusal of "Change their grade here", if that was the last answer. */
  refusal?: "gradeHasClasses" | "gradeNotOffered" | null;
  pending: boolean;
  onCancel: () => void;
  onContinue?: () => void;
  onChange?: () => void;
  asSubmit?: boolean;
}) {
  const t = useTranslations("Reception.gradeWarning");
  const changeOffered = warning.canChange && !refusal;
  const answer = (decision: "continue" | "change", run?: () => void) =>
    asSubmit
      ? ({ type: "submit", name: "gradeDecision", value: decision } as const)
      : ({ type: "button", onClick: run } as const);

  return (
    <div
      role="alertdialog"
      aria-labelledby="grade-warning-title"
      className="flex flex-col gap-3 rounded-xl border border-warning/40 bg-warning-bg p-4"
    >
      <p id="grade-warning-title" className="flex items-center gap-2 text-sm font-semibold text-text-primary">
        <AlertTriangle className="size-4 shrink-0 text-warning" aria-hidden />
        {t("title")}
      </p>
      <p className="text-sm text-text-primary">
        {t("body", {
          name: warning.name,
          hasBranch: warning.branchGrade ? "yes" : "no",
          branch: warning.branchGrade ?? "",
          hasAccount: warning.accountGrade ? "yes" : "no",
          account: warning.accountGrade ?? "",
          kind: warning.targetKind,
          target: warning.targetGrade,
        })}
      </p>

      {refusal === "gradeHasClasses" ? (
        // A div, not FormMessage: the classes are a list, which a <p> cannot hold.
        <div
          role="alert"
          className="flex flex-col gap-1 rounded-lg border border-danger/30 bg-danger-bg px-3 py-2 text-sm text-danger-fg"
        >
          <p>{t("hasClasses", { name: warning.name })}</p>
          {warning.blockingClasses && warning.blockingClasses.length > 0 ? (
            <ul className="list-disc ps-5">
              {warning.blockingClasses.map((label, index) => (
                <li key={`${label}-${index}`}>{label}</li>
              ))}
            </ul>
          ) : null}
          <p>{t("hasClassesHint")}</p>
        </div>
      ) : null}
      {refusal === "gradeNotOffered" ? <FormMessage>{t("notOffered", { grade: warning.targetGrade })}</FormMessage> : null}

      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:flex-wrap sm:justify-end">
        <Button type="button" variant="outline" className="h-11 w-full px-4 sm:w-auto" onClick={onCancel} disabled={pending}>
          {t("cancel")}
        </Button>
        <Button
          {...answer("continue", onContinue)}
          variant={changeOffered ? "outline" : "default"}
          className="h-11 w-full px-4 sm:w-auto"
          disabled={pending}
        >
          {pending && !changeOffered ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null}
          {t("continue")}
        </Button>
        {changeOffered ? (
          <Button
            {...answer("change", onChange)}
            className="h-auto min-h-11 w-full px-4 whitespace-normal sm:w-auto"
            disabled={pending}
          >
            {pending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null}
            {t("change", { grade: warning.targetGrade })}
          </Button>
        ) : null}
      </div>
    </div>
  );
}

/** "Ask Mariam to update her own grade in Account → Study details." — after a change here. */
export function GradeChangedNote({ changed }: { changed: GradeChanged }) {
  const t = useTranslations("Reception.gradeWarning");
  return (
    <FormMessage tone="info">
      {changed.askAccount ? t("changedAskAccount", { name: changed.name }) : t("changed", { name: changed.name })}
    </FormMessage>
  );
}
