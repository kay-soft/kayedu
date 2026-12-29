import { NotebookPen } from "lucide-react";
import { getLocale, getTranslations } from "next-intl/server";

import { HomeworkTicks } from "@/components/shared/homework-ticks";
import { NotebookGiveForm } from "@/components/shared/notebook-give-form";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import type { GivenHomework, HomeworkToCheck } from "@/lib/db/notebook-homework";
import { formatDay, formatNumber } from "@/lib/format";
import type { NotebookMark } from "@/lib/notebook-homework";
import { displayName } from "@/lib/person-name";
import type { CheckHomeworkState, GiveHomeworkState } from "@/lib/validation/notebook-homework";

/**
 * ADD1 (D-ADD1) — the two notebook-homework cards of a class session's page:
 * **Homework for next time** (the teacher and their assistant) and **Homework
 * from last time** (they, and branch staff with "Check homework"). The page
 * decides who sees which; every action decides again on the server.
 */

/** Tick colours, with the word always beside them. */
export const NOTEBOOK_BADGE = { DONE: "success", PARTLY: "warning", NOT_DONE: "danger" } as const satisfies Record<NotebookMark, string>;

export function HomeworkText({ text }: { text: string }) {
  return (
    <p dir="auto" className="flex items-start gap-2 text-sm whitespace-pre-line break-words text-text-primary">
      <NotebookPen className="mt-0.5 size-4 shrink-0 text-text-muted" aria-hidden />
      <span className="min-w-0">{text}</span>
    </p>
  );
}

type GiveProps = {
  given: GivenHomework;
  action: (state: GiveHomeworkState, formData: FormData) => Promise<GiveHomeworkState>;
  hidden: Record<string, string>;
  /** False: read-only for this viewer (an archived workspace). */
  canWrite?: boolean;
};

/** Nothing to say: it can no longer be written, and nothing was. */
export const givesNothing = ({ given, canWrite = true }: Pick<GiveProps, "given" | "canWrite">) => given.text === null && (given.lock !== null || !canWrite);

/** The inside of the card, and of the assistant's folded row. */
export async function GiveHomeworkBody({ given, action, hidden, canWrite = true }: GiveProps) {
  const t = await getTranslations("NotebookHomework.give");
  const locale = await getLocale();
  const open = canWrite && given.lock === null;
  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-text-secondary">
        {open
          ? t(given.begun ? "hintBegun" : "hintAhead", { date: formatDay(given.lastDay, locale) })
          : given.lock
            ? t(`locked.${given.lock}`)
            : t("readOnly")}
      </p>
      {open ? <NotebookGiveForm action={action} hidden={hidden} text={given.text ?? ""} /> : given.text ? <HomeworkText text={given.text} /> : null}
    </div>
  );
}

export async function GiveHomeworkCard(props: GiveProps) {
  if (givesNothing(props)) return null;
  const t = await getTranslations("NotebookHomework.give");
  return (
    <Card data-notebook-give>
      <CardHeader>
        <CardTitle>{t("title")}</CardTitle>
      </CardHeader>
      <CardContent>
        <GiveHomeworkBody {...props} />
      </CardContent>
    </Card>
  );
}

type CheckProps = {
  check: HomeworkToCheck;
  action: (state: CheckHomeworkState, formData: FormData) => Promise<CheckHomeworkState>;
  hidden: Record<string, string>;
  canWrite?: boolean;
};

export async function CheckHomeworkBody({ check, action, hidden, canWrite = true }: CheckProps) {
  const t = await getTranslations("NotebookHomework.check");
  const tMark = await getTranslations("NotebookHomework.marks");
  const locale = await getLocale();
  // The roster's own order: by name, in the reader's language.
  const students = check.students
    .map((student) => ({ id: student.studentProfileId, name: displayName(student, locale), wasAbsent: student.wasAbsent, mark: student.mark }))
    .sort((a, b) => a.name.localeCompare(b.name));
  const open = canWrite && check.state === "open";

  return (
    <div className="flex flex-col gap-4">
      <HomeworkText text={check.text} />
      {students.length === 0 ? (
        <p className="text-sm text-text-muted">{t("nobody")}</p>
      ) : check.state === "tooEarly" ? (
        <p className="text-sm text-text-secondary">{t("tooEarly", { date: formatDay(check.opensOn, locale) })}</p>
      ) : open ? (
        <HomeworkTicks action={action} hidden={hidden} homeworkId={check.homeworkId} students={students} />
      ) : (
        <details className="text-sm">
          <summary className="flex min-h-11 cursor-pointer items-center font-medium text-text-primary focus-ring">
            {t("counts", {
              checked: formatNumber(check.counts.checked, locale),
              all: formatNumber(students.length, locale),
              done: formatNumber(check.counts.done, locale),
              partly: formatNumber(check.counts.partly, locale),
              notDone: formatNumber(check.counts.notDone, locale),
            })}
          </summary>
          <ul className="flex flex-col divide-y divide-border">
            {students.map((student) => (
              <li key={student.id} className="flex min-h-11 items-center justify-between gap-3 py-2">
                <span className="min-w-0 break-words text-text-primary">
                  <bdi>{student.name}</bdi>
                  {student.wasAbsent ? <span className="ms-2 text-xs text-text-secondary">{t("wasAbsent")}</span> : null}
                </span>
                <Badge variant={student.mark ? NOTEBOOK_BADGE[student.mark] : "neutral"}>{student.mark ? tMark(student.mark) : tMark("none")}</Badge>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

export async function CheckHomeworkCard(props: CheckProps) {
  const t = await getTranslations("NotebookHomework.check");
  const locale = await getLocale();
  return (
    // Not clipped: Save sticks to the bottom of the screen inside it.
    <Card id="homework-check" className="scroll-mt-24 overflow-visible" data-notebook-check>
      <CardHeader>
        <CardTitle>{t("title")}</CardTitle>
        <CardDescription>{t("given", { date: formatDay(props.check.given.date, locale) })}</CardDescription>
      </CardHeader>
      <CardContent>
        <CheckHomeworkBody {...props} />
      </CardContent>
    </Card>
  );
}
