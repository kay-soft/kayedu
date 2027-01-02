"use client";

import { useEffect, useMemo, useState } from "react";
import { CheckCheck } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { AnswerMessage } from "@/components/shared/answer-message";
import { FormMessage } from "@/components/shared/form-message";
import { SubmitButton } from "@/components/shared/submit-button";
import { Button } from "@/components/ui/button";
import { useDraftOwner, useOnClient } from "@/lib/client/form-draft";
import { afterSave, pressTick, readTicks, tickEveryone, ticksKey, writeTicks, type Ticks } from "@/lib/client/homework-ticks";
import { formatNumber } from "@/lib/format";
import { NOTEBOOK_MARKS, notebookCounts, type NotebookMark } from "@/lib/notebook-homework";
import { useActionFeedback, useGuardedActionState } from "@/lib/ui/action-feedback";
import { cn } from "@/lib/utils";
import { IDLE_CHECK_HOMEWORK, type CheckHomeworkState } from "@/lib/validation/notebook-homework";

export type TickStudent = { id: string; name: string; wasAbsent: boolean; mark: NotebookMark | null };

type Props = {
  /** The page's own Server Action: the teacher's, the assistant's or the branch staff's. */
  action: (state: CheckHomeworkState, formData: FormData) => Promise<CheckHomeworkState>;
  /** Hints the action re-resolves (the place, an assistant's teacher) — never trusted. */
  hidden: Record<string, string>;
  homeworkId: string;
  students: TickStudent[];
};

/** docs/04 §1: done = green, partly = amber, not done = red — always with the word. */
const CHOSEN: Record<NotebookMark, string> = {
  DONE: "border-success bg-success-bg text-success-fg",
  PARTLY: "border-warning bg-warning-bg text-warning-fg",
  NOT_DONE: "border-danger bg-danger-bg text-danger-fg",
};

/**
 * ADD1 (D-ADD1-6) — who did the notebook homework: one row for each student,
 * three answers a thumb can hit, one save for the whole list. Nothing is chosen
 * until somebody presses, and what is not saved yet stays in this tab
 * (`lib/client/homework-ticks.ts`) through a lost connection or a reload.
 */
export function HomeworkTicks(props: Props) {
  const onClient = useOnClient();
  const key = ticksKey(useDraftOwner(), props.homeworkId);
  // Read once, after hydration: the server cannot know what this tab kept.
  const kept = useMemo(
    () => (onClient ? readTicks(window.sessionStorage, key, new Set(props.students.map((student) => student.id))) : {}),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a refreshed list must not bring back what was saved
    [onClient, key],
  );
  return <TickList key={Object.keys(kept).length > 0 ? `kept-${key}` : key} storageKey={key} kept={kept} {...props} />;
}

function TickList({ action, hidden, homeworkId, students, storageKey, kept }: Props & { storageKey: string; kept: Ticks }) {
  const t = useTranslations("NotebookHomework.check");
  const tMark = useTranslations("NotebookHomework.marks");
  const locale = useLocale();
  const [ticks, setTicks] = useState<Ticks>(kept);
  // The answer's own marks, until the page's fresh list arrives.
  const [answered, setAnswered] = useState<{ marks: Record<string, NotebookMark>; list: TickStudent[] } | null>(null);
  const savedOf = (student: TickStudent) => (answered?.list === students ? (answered.marks[student.id] ?? null) : student.mark);
  const shownOf = (student: TickStudent) => (ticks[student.id] ? ticks[student.id].mark : savedOf(student));

  useEffect(() => {
    // Untouched: the list drawn before this tab's storage was read must not clear it.
    if (ticks !== kept) writeTicks(window.sessionStorage, storageKey, ticks);
  }, [kept, storageKey, ticks]);

  const [state, formAction] = useGuardedActionState(async (previous: CheckHomeworkState, formData: FormData) => {
    const answer = await action(previous, formData);
    if (answer.marks) {
      const { marks } = answer;
      const sent = Object.fromEntries(
        (JSON.parse(String(formData.get("changes"))) as { studentProfileId: string; mark: NotebookMark | null; was: NotebookMark | null }[]).map(
          ({ studentProfileId, mark, was }) => [studentProfileId, { mark, was }],
        ),
      );
      setAnswered({ marks, list: students });
      setTicks((current) => afterSave(current, sent, marks));
    }
    return answer;
  }, IDLE_CHECK_HOMEWORK);
  useActionFeedback(state, { success: () => t("saved") });

  const counts = notebookCounts(students.map(shownOf));
  const unsaved = Object.keys(ticks).length;
  const conflicts = students.filter((student) => state.conflicts?.includes(student.id)).map((student) => student.name);
  const changes = JSON.stringify(Object.entries(ticks).map(([studentProfileId, tick]) => ({ studentProfileId, ...tick })));
  const number = (value: number) => formatNumber(value, locale);

  return (
    // It keeps itself, so the language switch has nothing to ask about it.
    <form action={formAction} className="flex flex-col gap-3" data-homework-ticks data-draft-scope>
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="homeworkId" value={homeworkId} />
      <input type="hidden" name="changes" value={changes} />
      {Object.entries(hidden).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-sm text-text-secondary" aria-live="polite">
          {t("counts", {
            checked: number(counts.checked),
            all: number(students.length),
            done: number(counts.done),
            partly: number(counts.partly),
            notDone: number(counts.notDone),
          })}
        </p>
        <Button
          type="button"
          variant="outline"
          className="h-11 w-full sm:w-fit"
          disabled={counts.checked === students.length}
          onClick={() => setTicks((current) => tickEveryone(current, students.map((student) => ({ id: student.id, saved: savedOf(student) }))))}
        >
          <CheckCheck className="size-4" aria-hidden />
          {t("everyone")}
        </Button>
      </div>

      <ul className="flex flex-col divide-y divide-border">
        {students.map((student) => {
          const shown = shownOf(student);
          const nameId = `homework-${homeworkId}-${student.id}`;
          return (
            <li key={student.id} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between">
              <p id={nameId} className="flex min-w-0 flex-wrap items-center gap-x-2 text-sm font-medium break-words text-text-primary">
                <bdi>{student.name}</bdi>
                {student.wasAbsent ? <span className="text-xs font-normal text-text-secondary">{t("wasAbsent")}</span> : null}
              </p>
              <div role="group" aria-labelledby={nameId} className="grid shrink-0 grid-cols-3 gap-2 sm:w-80">
                {NOTEBOOK_MARKS.map((mark) => (
                  <button
                    key={mark}
                    type="button"
                    aria-pressed={shown === mark}
                    onClick={() => setTicks((current) => pressTick(current, student.id, savedOf(student), mark))}
                    className={cn(
                      "flex min-h-11 items-center justify-center rounded-lg border px-2 text-center text-sm font-medium transition-ui focus-ring",
                      shown === mark ? CHOSEN[mark] : "border-border bg-surface text-text-secondary hover:bg-surface-hover active:bg-surface-active",
                    )}
                  >
                    {tMark(mark)}
                  </button>
                ))}
              </div>
            </li>
          );
        })}
      </ul>

      {conflicts.length > 0 ? <FormMessage tone="warning">{t("conflicts", { names: conflicts.join(locale === "ar" ? "، " : ", ") })}</FormMessage> : null}

      {state.error ? <AnswerMessage answer={state}>{t(`errors.${state.error}`)}</AnswerMessage> : null}
      {unsaved > 0 ? (
        // One save for all, under the thumb however long the list is.
        <div data-bottom-bar="" className="sticky bottom-0 z-10 short:static -mx-1 flex items-center justify-between gap-3 border-t border-border bg-surface px-1 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
          <p className="min-w-0 text-sm text-text-secondary">{t("unsaved", { count: unsaved, countText: number(unsaved) })}</p>
          <SubmitButton className="shrink-0">{t("save")}</SubmitButton>
        </div>
      ) : null}
    </form>
  );
}
