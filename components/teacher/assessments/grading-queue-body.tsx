import { CheckCheck, PenLine } from "lucide-react";
import { getLocale, getTranslations } from "next-intl/server";

import { EmptyState } from "@/components/shared/empty-state";
import { LinkButton } from "@/components/shared/link-button";
import { ScoreDisplay } from "@/components/shared/score-display";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import type { GradingQueue, GradingQueueEntry } from "@/lib/db/assessment-results";
import { formatDateTime, formatNumber } from "@/lib/format";
import { assessmentRoutes, type AssessmentSurface } from "@/lib/routes";

/**
 * "Review" — the essay-marking queue of one published exam or homework (AA11,
 * T46, D-AA11-5; docs/04 §11.35), shared by the teacher's page and the
 * assistant's. Waiting for marks first, the oldest submission first, each with
 * **Mark**; then the marked ones, the latest first, each with **Open** to
 * correct it. Stacked rows at every width — a name, two facts and a button.
 */
export async function GradingQueueBody({
  queue,
  surface,
  justGraded = false,
}: {
  queue: GradingQueue;
  surface: AssessmentSurface;
  /** Arrived from "Finish grading" on the last one waiting. */
  justGraded?: boolean;
}) {
  const g = await getTranslations("TeacherAssessments.grading");
  const r = await getTranslations("TeacherAssessments.results");
  const locale = await getLocale();
  const routes = assessmentRoutes(surface);
  const n = (value: number) => formatNumber(value, locale);

  const row = (entry: GradingQueueEntry, action: { label: string; primary: boolean }) => (
    <li
      key={entry.attemptId}
      data-grading-row={entry.gradingStatus}
      className="flex flex-col gap-3 rounded-xl border border-border p-4 sm:flex-row sm:items-center sm:justify-between"
    >
      <div className="flex min-w-0 flex-col gap-1">
        <p className="min-w-0 break-words text-sm font-semibold text-text-primary"><bdi>{entry.name}</bdi></p>
        <p className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-text-secondary">
          <span>{g("submittedAt", { date: formatDateTime(entry.submittedAt, locale, queue.zone) })}</span>
          {entry.finalisedBy ? <span>{r(`ended.${entry.finalisedBy}`)}</span> : null}
          {entry.gradedAt ? <span>{g("markedAt", { date: formatDateTime(entry.gradedAt, locale, queue.zone) })}</span> : null}
        </p>
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-3">
        {entry.score !== null && entry.maxScore !== null ? (
          <ScoreDisplay score={entry.score} maxScore={entry.maxScore} size="sm" align="end" mode={queue.scoreMode} className="max-sm:items-start max-sm:text-start" />
        ) : (
          <Badge variant="warning">{g("notMarked")}</Badge>
        )}
        <LinkButton
          variant={action.primary ? "default" : "outline"}
          href={routes.attempt(queue.id, entry.attemptId)}
          className="w-full sm:w-fit"
        >
          {action.label}
        </LinkButton>
      </div>
    </li>
  );

  return (
    <>
      {justGraded ? (
        <p className="rounded-xl border border-success/30 bg-success-bg p-3 text-sm text-success-fg">{g("allDone")}</p>
      ) : null}
      <Card>
        <CardHeader>
          <CardTitle>{g("pendingTitle", { count: n(queue.pending.length) })}</CardTitle>
          <CardDescription>{g("pendingHint", { count: queue.essayCount, countText: n(queue.essayCount) })}</CardDescription>
        </CardHeader>
        <CardContent>
          {queue.pending.length === 0 ? (
            <EmptyState icon={<CheckCheck />} title={g("emptyPending")} description={g("emptyPendingHint")} />
          ) : (
            <ul className="flex flex-col gap-3" data-grading-queue>
              {queue.pending.map((entry) => row(entry, { label: g("mark"), primary: true }))}
            </ul>
          )}
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>{g("gradedTitle", { count: n(queue.graded.length) })}</CardTitle>
          <CardDescription>{g("gradedHint")}</CardDescription>
        </CardHeader>
        <CardContent>
          {queue.graded.length === 0 ? (
            <EmptyState icon={<PenLine />} title={g("emptyGraded")} />
          ) : (
            <ul className="flex flex-col gap-3">
              {queue.graded.map((entry) => row(entry, { label: g("open"), primary: false }))}
            </ul>
          )}
        </CardContent>
      </Card>
    </>
  );
}
