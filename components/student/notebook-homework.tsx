import { NotebookPen } from "lucide-react";
import { getLocale, getTranslations } from "next-intl/server";

import { NOTEBOOK_BADGE } from "@/components/shared/notebook-cards";
import { CappedList } from "@/components/shared/capped-list";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import type { NotebookItem } from "@/lib/db/notebook-homework";
import { formatDay } from "@/lib/format";
import { sessionDisplayName } from "@/lib/session-label";

/**
 * ADD1 (D-ADD1-8) — a student's notebook homework, on their own pages and (the
 * same components) on a parent's: the text, when it is checked, and **their own
 * tick**. Nothing about anyone else, no count, and not who ticked it. Without a
 * tick it says "Not checked", never "Not done".
 */

/** Their tick. While the session that checks it has not begun there is nothing to say yet. */
async function OwnTick({ item }: { item: NotebookItem }) {
  if (!item.mark && !item.due?.begun) return null;
  const t = await getTranslations("NotebookHomework.marks");
  return <Badge variant={item.mark ? NOTEBOOK_BADGE[item.mark] : "neutral"}>{t(item.mark ?? "none")}</Badge>;
}

/** On a schedule row and a session's page: the homework to have ready for this session, and the one given in it. */
export async function SessionNotebook({ items, sessionId }: { items: readonly NotebookItem[]; sessionId: string }) {
  if (items.length === 0) return null;
  const t = await getTranslations("NotebookHomework.student");
  const locale = await getLocale();
  return (
    <ul className="mt-2 flex flex-col gap-2" data-session-notebook>
      {items.map((item) => (
        <li key={item.homeworkId} className="flex items-start gap-2 text-sm">
          <NotebookPen className="mt-0.5 size-4 shrink-0 text-text-muted" aria-hidden />
          <div className="min-w-0">
            <p className="flex flex-wrap items-center gap-2 text-xs text-text-secondary">
              {item.sessionId !== sessionId
                ? t("forThis")
                : item.due
                  ? t("givenDue", { date: formatDay(item.due.date, locale) })
                  : t("given")}
              <OwnTick item={item} />
            </p>
            <p dir="auto" className="break-words whitespace-pre-line text-text-primary">
              {item.text}
            </p>
          </div>
        </li>
      ))}
    </ul>
  );
}

export type NotebookRow = NotebookItem & { place: string; privateLabel: string | null };

/** **In your notebook** — a part of its own in Homework & exams, beside the online ones. */
export async function NotebookSection({ rows, reader }: { rows: NotebookRow[]; reader: "student" | "parent" }) {
  if (rows.length === 0) return null;
  const t = await getTranslations("NotebookHomework.student");
  const locale = await getLocale();
  return (
    <Card data-in-your-notebook>
      <CardHeader>
        <CardTitle>{t(reader === "student" ? "title" : "titleParent")}</CardTitle>
        <CardDescription>{t(reader === "student" ? "hint" : "hintParent")}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-2">
        <CappedList
          items={rows}
          moreLabel={(hidden) => t("more", { count: hidden })}
          render={(row) => (
            <div key={row.homeworkId} className="flex flex-col gap-1 rounded-xl border border-border p-3">
              <div className="flex items-start justify-between gap-3">
                <p dir="auto" className="min-w-0 font-medium break-words whitespace-pre-line text-text-primary">
                  {row.text}
                </p>
                <OwnTick item={row} />
              </div>
              <p className="text-sm text-text-secondary">{sessionDisplayName(locale, row.about)}</p>
              <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-text-muted">
                <span>{t("givenOn", { date: formatDay(row.date, locale) })}</span>
                <span>{row.due ? t("dueOn", { date: formatDay(row.due.date, locale) }) : t("noNext")}</span>
                <span dir="auto">{row.place}</span>
                {row.privateLabel ? <Badge variant="neutral">{row.privateLabel}</Badge> : null}
              </p>
            </div>
          )}
        />
      </CardContent>
    </Card>
  );
}
