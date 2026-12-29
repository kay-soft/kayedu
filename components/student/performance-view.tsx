import { ArrowDown, ArrowUp, CalendarCheck, FileQuestion, Minus, NotebookPen } from "lucide-react";
import { getLocale, getTranslations } from "next-intl/server";
import type { ReactNode } from "react";

import { EmptyState } from "@/components/shared/empty-state";
import { ScoreDisplay } from "@/components/shared/score-display";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import type { Performance, PerformancePlace, PerformanceResult } from "@/lib/db/performance";
import { formatDate, formatDateTime, formatNumber, formatTime } from "@/lib/format";
import type { Comparison } from "@/lib/performance";
import { sessionDisplayName } from "@/lib/session-label";
import { cn } from "@/lib/utils";

const STATUS_BADGE = { PRESENT: "success", LATE: "warning", ABSENT: "danger" } as const;

/**
 * AA12 (T51, D-AA12-12): the Performance tab — the student's own, and the
 * parent's per child (the same view). Three cards: the last 10 sessions with
 * the attendance rate against the 10 before; the last 5 exams and the last 5
 * homework with their average against the 5 before. Every row names its place
 * (a branch, or a workspace tagged "Private class"). No money.
 */
export async function PerformanceView({ performance, privateLabel }: { performance: Performance; privateLabel: string }) {
  const t = await getTranslations("Performance");
  const tAttendance = await getTranslations("Sessions.attendance");
  const locale = await getLocale();

  const place = (row: { place: PerformancePlace }) => (
    <span className="flex flex-wrap items-center gap-2">
      <span dir="auto">{row.place.name}</span>
      {row.place.workspace ? <Badge variant="neutral">{privateLabel}</Badge> : null}
    </span>
  );

  const resultList = (rows: PerformanceResult[]) => (
    <ul className="flex flex-col gap-2">
      {rows.map((row) => (
        <li key={row.id} className="flex items-start justify-between gap-3 rounded-xl border border-border p-3 sm:items-center">
          <div className="min-w-0">
            <p dir="auto" className="break-words text-sm font-medium text-text-primary">{row.title}</p>
            <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-text-secondary">
              <span>{sessionDisplayName(locale, row.about)}</span>
              <span>{formatDateTime(row.closesAt, locale, row.place.zone)}</span>
              {place(row)}
            </p>
          </div>
          <ScoreDisplay score={row.score} maxScore={row.maxScore} size="sm" mode={row.mode} align="end" className="shrink-0 whitespace-nowrap" />
        </li>
      ))}
    </ul>
  );

  return (
    <div className="flex flex-col gap-6" data-performance>
      <Card>
        <CardHeader>
          <CardTitle>{t("sessionsTitle")}</CardTitle>
          <CardDescription>{t("sessionsHint")}</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {performance.sessions.comparison ? (
            <Headline label={t("attendanceRate")} comparison={performance.sessions.comparison} locale={locale} t={t} />
          ) : null}
          {performance.sessions.last.length === 0 ? (
            <EmptyState compact icon={<CalendarCheck />} title={t("noSessions")} />
          ) : (
            <ul className="grid gap-2 xl:grid-cols-2">
              {performance.sessions.last.map((row) => (
                <li key={row.sessionId} className="flex items-start justify-between gap-3 rounded-xl border border-border p-3 sm:items-center">
                  <div className="min-w-0">
                    <p className="break-words text-sm font-medium text-text-primary">{sessionDisplayName(locale, row.session)}</p>
                    <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-text-secondary">
                      <span>{formatDate(row.date, locale)}</span>
                      <span>{formatTime(row.startTime, locale)}</span>
                      {place(row)}
                    </p>
                  </div>
                  <Badge variant={STATUS_BADGE[row.status]}>{tAttendance(row.status)}</Badge>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      {/* ADD1 (D-ADD1-9): one line, apart from the scores — a tick is no mark. */}
      {performance.notebook ? (
        <Card data-performance-notebook>
          <CardContent className="flex items-start gap-3">
            <NotebookPen className="mt-0.5 size-4 shrink-0 text-text-muted" aria-hidden />
            <div className="min-w-0">
              <p className="text-sm font-medium text-text-primary">
                {t("notebook", {
                  done: formatNumber(performance.notebook.done, locale),
                  checked: formatNumber(performance.notebook.checked, locale),
                  partly: performance.notebook.partly,
                  partlyText: formatNumber(performance.notebook.partly, locale),
                })}
              </p>
              <p className="mt-1 text-xs text-text-secondary">{t("notebookHint")}</p>
            </div>
          </CardContent>
        </Card>
      ) : null}

      <div className="grid gap-6 xl:grid-cols-2 xl:items-start">
        <Card>
          <CardHeader>
            <CardTitle>{t("examsTitle")}</CardTitle>
            <CardDescription>{t("resultsHint")}</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            {performance.exams.comparison ? (
              <Headline label={t("average")} comparison={performance.exams.comparison} locale={locale} t={t} />
            ) : null}
            {performance.exams.last.length === 0 ? (
              <EmptyState compact icon={<FileQuestion />} title={t("noExams")} />
            ) : (
              resultList(performance.exams.last)
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>{t("homeworkTitle")}</CardTitle>
            <CardDescription>{t("resultsHint")}</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            {performance.homework.comparison ? (
              <Headline label={t("average")} comparison={performance.homework.comparison} locale={locale} t={t} />
            ) : null}
            {performance.homework.last.length === 0 ? (
              <EmptyState compact icon={<NotebookPen />} title={t("noHomework")} />
            ) : (
              resultList(performance.homework.last)
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

/** The headline figure and its arrow against the window before (green up, red down — rule 8's semantic colours). */
function Headline({
  label,
  comparison,
  locale,
  t,
}: {
  label: string;
  comparison: Comparison;
  locale: string;
  t: Awaited<ReturnType<typeof getTranslations<"Performance">>>;
}): ReactNode {
  const percent = (value: number) => t("percent", { value: formatNumber(value, locale) });
  const delta = comparison.delta === null ? null : formatNumber(Math.abs(comparison.delta), locale);
  return (
    <div className="flex flex-wrap items-end justify-between gap-3 rounded-xl border border-border bg-surface-subtle p-4" data-performance-headline>
      <div>
        <p className="text-xs text-text-secondary">{label}</p>
        <p className="text-2xl font-semibold tabular-nums text-text-primary">{percent(comparison.current)}</p>
      </div>
      {comparison.trend === null ? (
        <p className="text-xs text-text-muted">{t("noBefore")}</p>
      ) : (
        <p
          className={cn(
            "inline-flex items-center gap-1 text-sm font-medium",
            comparison.trend === "up" && "text-success-fg",
            comparison.trend === "down" && "text-danger-fg",
            comparison.trend === "same" && "text-text-secondary",
          )}
          data-trend={comparison.trend}
        >
          {comparison.trend === "up" ? <ArrowUp className="size-4" aria-hidden /> : comparison.trend === "down" ? <ArrowDown className="size-4" aria-hidden /> : <Minus className="size-4" aria-hidden />}
          {comparison.trend === "same"
            ? t("same", { before: percent(comparison.previous!) })
            : t(comparison.trend === "up" ? "up" : "down", { delta: delta!, before: percent(comparison.previous!) })}
        </p>
      )}
    </div>
  );
}
