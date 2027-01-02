"use client";

import { startTransition } from "react";
import { useLocale, useTranslations } from "next-intl";

import { decideYearAction } from "@/app/[locale]/account/year-actions";
import { GradeBlockers } from "@/components/student/grade-blockers";
import { AnswerMessage } from "@/components/shared/answer-message";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { useActionFeedback, useGuardedActionState } from "@/lib/ui/action-feedback";
import { IDLE_YEAR_DECISION_STATE } from "@/lib/validation/school-year";

/** The prompt as the page shows it — names already in the reader's language. */
export type YearPromptView = {
  systemId: string;
  /** Four digits, posted back as is; the server re-derives it and must agree. */
  yearKey: string;
  /** "2025/26". */
  year: string;
  fromGrade: string;
  toGrade: string;
};

/**
 * Y18 (D-Y18): Move to <next> · Stay in <grade>, and — in the dialog only —
 * Remind me later (`later`, which the dialog handles: it writes nothing).
 * Used by the sign-in dialog and by Account → Study details. A refused Move
 * shows the classes that block it, each with Leave class. Once decided it
 * shows what happened (Stay: "You can change your grade any time in Account →
 * Study details") and `done` — the dialog's Done button.
 */
export function YearEndChoice({
  prompt,
  later,
  done,
  fromDialog = false,
}: {
  prompt: YearPromptView;
  later?: React.ReactNode;
  done?: React.ReactNode;
  fromDialog?: boolean;
}) {
  const t = useTranslations("YearEnd");
  const locale = useLocale();
  const [state, formAction, pending] = useGuardedActionState(decideYearAction, IDLE_YEAR_DECISION_STATE);
  useActionFeedback(state, {
    success: (status) => (status === "moved" ? t("moved.title", { grade: prompt.toGrade }) : status === "stayed" ? t("stayed.title", { grade: prompt.fromGrade }) : null),
  });

  if (state.status) {
    const grade = state.status === "moved" ? prompt.toGrade : prompt.fromGrade;
    return (
      <div className="flex flex-col gap-3">
        <p className="text-sm font-medium text-text-primary">{t(`${state.status}.title`, { grade })}</p>
        <p className="text-sm text-text-secondary">{t(`${state.status}.body`, { grade })}</p>
        {done}
      </div>
    );
  }

  const decide = (decision: "MOVE" | "STAY") => {
    const formData = new FormData();
    formData.set("locale", locale);
    formData.set("systemId", prompt.systemId);
    formData.set("yearKey", prompt.yearKey);
    formData.set("decision", decision);
    startTransition(() => formAction(formData));
  };

  return (
    <div className="flex flex-col gap-3">
      {state.error === "classesRunning" && state.blockers ? (
        <GradeBlockers blockers={state.blockers} fromDialog={fromDialog} />
      ) : state.error ? (
        <AnswerMessage answer={state}>{t(`errors.${state.error}`)}</AnswerMessage>
      ) : null}
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
        <Button
          type="button"
          className="h-11 w-full px-4 sm:w-auto md:dense:h-10"
          disabled={pending}
          onClick={() => decide("MOVE")}
        >
          {pending ? <Spinner /> : null}
          {t("move", { grade: prompt.toGrade })}
        </Button>
        <Button
          type="button"
          variant="outline"
          className="h-11 w-full px-4 sm:w-auto md:dense:h-10"
          disabled={pending}
          onClick={() => decide("STAY")}
        >
          {t("stay", { grade: prompt.fromGrade })}
        </Button>
        {later}
      </div>
    </div>
  );
}
