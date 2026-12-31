"use client";

import { useEffect, useRef } from "react";
import { DoorOpen } from "lucide-react";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import type { EntryQuestion } from "@/lib/required-entry";

/**
 * ADD5 (D-ADD5-6, docs/04 §14.5) — "Sara did not do the required homework:
 * Kinematics.", in the check-in window's place for warnings, wherever a student
 * is checked in: the desk, the session's page, a private workspace, its
 * assistant. A warning, never a lock: **Cancel** (nothing happens) · **Not let
 * in** (no attendance, no payment) · **Let in anyway** (the check-in, and the
 * payment, as always). An amber notice; on a phone the buttons stack full width
 * with the primary last.
 *
 * It is given a title and nothing else (D-ADD5-11). `asSubmit`: the host's
 * `<form action>` is the check-in, so the answers are submit buttons carrying
 * `name="entryAnswer"`.
 */
export function EntryQuestionStep({
  name,
  question,
  pending,
  onCancel,
  onAnswer,
  asSubmit = false,
  takeFocus = false,
}: {
  name: string;
  question: EntryQuestion;
  pending: boolean;
  onCancel: () => void;
  onAnswer?: (answer: "letIn" | "notLetIn") => void;
  asSubmit?: boolean;
  /** Put the keyboard on Cancel — never at the desk, where the next card is scanned into the search field. */
  takeFocus?: boolean;
}) {
  const t = useTranslations("RequiredEntry");
  const stepRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!takeFocus) return;
    stepRef.current?.scrollIntoView({ block: "nearest" });
    stepRef.current?.querySelector("button")?.focus({ preventScroll: true });
  }, [takeFocus, question]);
  const answer = (value: "letIn" | "notLetIn") =>
    asSubmit ? ({ type: "submit", name: "entryAnswer", value } as const) : ({ type: "button", onClick: () => onAnswer?.(value) } as const);

  return (
    <div
      ref={stepRef}
      role="alertdialog"
      aria-labelledby="entry-question-title"
      aria-describedby="entry-question-lines"
      data-entry-question
      className="flex flex-col gap-3 rounded-xl border border-warning/40 bg-warning-bg p-4"
    >
      <p id="entry-question-title" className="flex items-center gap-2 text-sm font-semibold text-text-primary">
        <DoorOpen className="size-4 shrink-0 text-warning-fg" aria-hidden />
        {t("title")}
      </p>
      <div id="entry-question-lines" className="flex flex-col gap-1 text-sm text-text-primary">
        {question.missing.map((item) => (
          <p key={item.id} className="break-words">
            {t.rich(question.noAccount ? "itemNoAccount" : "notDone", {
              name,
              type: item.type,
              title: item.title,
              b: (chunks) => <bdi className="font-medium">{chunks}</bdi>,
            })}
          </p>
        ))}
        {question.noAccount ? <p>{t("noAccount")}</p> : null}
      </div>
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:flex-wrap sm:justify-end">
        <Button type="button" variant="outline" className="h-11 w-full px-4 sm:w-auto" onClick={onCancel} disabled={pending}>
          {t("cancel")}
        </Button>
        <Button {...answer("notLetIn")} variant="outline" className="h-11 w-full px-4 sm:w-auto" disabled={pending}>
          {t("notLetIn")}
        </Button>
        <Button {...answer("letIn")} className="h-11 w-full px-4 sm:w-auto" disabled={pending}>
          {pending ? <Spinner /> : null}
          {t("letIn")}
        </Button>
      </div>
    </div>
  );
}
