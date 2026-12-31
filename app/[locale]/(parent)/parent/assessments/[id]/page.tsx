import { notFound } from "next/navigation";
import { Check, Hourglass, X } from "lucide-react";
import { getLocale, getTranslations } from "next-intl/server";

import { childPlaces } from "@/app/[locale]/(parent)/parent/child-places";
import { selectedChild } from "@/app/[locale]/(parent)/parent/child-heading";
import { FormMessage } from "@/components/shared/form-message";
import { PageHeader } from "@/components/shared/page-header";
import { ScoreDisplay } from "@/components/shared/score-display";
import { RequiredToEnter } from "@/components/student/required-to-enter";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { requireParentUser } from "@/lib/auth/tenant";
import {
  STUDENT_STATE_BADGE,
  readAttemptReveal,
  readEssayAnswers,
  readStudentAssessment,
} from "@/lib/db/assessment-attempts";
import { prisma } from "@/lib/db/client";
import { workspaceTeacherNames } from "@/lib/db/notifications";
import { requiredForItems } from "@/lib/db/required-entry";
import { formatDateTime, formatNumber } from "@/lib/format";
import { ROUTES } from "@/lib/routes";
import { sessionDisplayName } from "@/lib/session-label";
import { cn } from "@/lib/utils";

/**
 * One of the selected child's exams or homework, for their parent (AA12, T50,
 * D-AA12-10) — **read-only, and exactly what the child may see**: the same
 * reads the child's own page uses, through the child's profile
 * (`readStudentAssessment` with `readOnly`, `readAttemptReveal`,
 * `readEssayAnswers`), so every reveal rule is the child's (rule 11): a score
 * only when the child is shown one, the child's answers with correctness only
 * once `revealAllowed`, an essay's mark and feedback only once
 * `essayMarksVisible`. Never the questions of an attempt in progress, never
 * Start; there is no form or action on this page. Found at the place whose
 * child profile can see it; otherwise a 404 (another child's, another parent's,
 * an unlinked child's all land there).
 */
export default async function ParentAssessmentPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const session = await requireParentUser();
  const { id } = await params;
  const query = await searchParams;
  const selected = selectedChild(session.children, query.child);
  if (!selected) notFound();
  const now = new Date();

  const places = await childPlaces(session.children, selected!);
  const reads = await Promise.all(
    places.map(async (place) => ({ place, view: await readStudentAssessment(prisma, place.student, id, now, { readOnly: true }) })),
  );
  const hit = reads.find((read) => read.view !== null);
  if (!hit?.view) notFound();
  const { view, place } = hit;

  const t = await getTranslations("ParentAssessments");
  const tStudent = await getTranslations("StudentAssessments");
  const tPrivate = await getTranslations("WorkspaceStudents.student");
  const locale = await getLocale();
  const zone = view.timeZone ?? place.zone;
  const classLabel = sessionDisplayName(locale, view.about);
  const teacher = place.option.workspace
    ? ((await workspaceTeacherNames(prisma, [place.option.centerId], locale)).get(place.option.centerId) ?? null)
    : null;
  const closes = view.type === "EXAM" ? view.windowEnd : view.deadline;
  const closesValue = closes ? formatDateTime(closes, locale, zone) : "";
  const windowLabel = tStudent(view.type === "EXAM" ? "windowLabel" : "deadlineLabel");
  const windowValue =
    view.type === "EXAM" && view.windowStart
      ? tStudent("windowLine", { start: formatDateTime(view.windowStart, locale, zone), end: closesValue })
      : closesValue;
  const durationLine = view.durationMinutes === null ? tStudent("noTimer") : tStudent("minutes", { count: view.durationMinutes });

  // The child's own reveal rules, read through the child's profile (rule 11).
  const neededFor = (await requiredForItems(prisma, place.student, [view], now)).get(view.id);
  const reveal = view.finished ? await readAttemptReveal(prisma, place.student, view.finished.attemptId, now) : null;
  const revealLater = view.finished?.showCorrectAnswers && view.state === "SUBMITTED" && view.finished.hasChoice;
  const essays = view.finished?.hasEssay ? await readEssayAnswers(prisma, place.student, view.finished.attemptId, now) : null;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={view.title}
        description={[selected!.childName, classLabel, place.option.centerName, ...(teacher !== null ? [teacher] : [])].join(" · ")}
        back={{ href: `${ROUTES.parentAssessments}?child=${encodeURIComponent(selected!.studentProfileId)}`, label: t("title") }}
        meta={
          <div className="flex flex-wrap gap-2">
            <Badge variant="neutral">{tStudent(`type.${view.type}`)}</Badge>
            <Badge variant={STUDENT_STATE_BADGE[view.state]}>{tStudent(`state.${view.state}`)}</Badge>
            {place.option.workspace ? <Badge variant="neutral">{tPrivate("privateClass")}</Badge> : null}
          </div>
        }
      />
      <div className="flex w-full max-w-2xl flex-col gap-4" data-parent-assessment>
        <FormMessage tone="info">{t("readOnly")}</FormMessage>
        <Card>
          <CardContent className="flex flex-col gap-3 text-sm">
            {view.instructions ? (
              <p dir="auto" className="whitespace-pre-line break-words text-text-secondary">{view.instructions}</p>
            ) : null}
            <dl className="flex flex-col gap-2">
              <div className="flex justify-between gap-3">
                <dt className="text-text-secondary">{windowLabel}</dt>
                <dd className="text-end font-medium text-text-primary">{windowValue}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-text-secondary">{tStudent("durationLabel")}</dt>
                <dd className="text-end font-medium text-text-primary">{durationLine}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-text-secondary">{tStudent("questionsLabel")}</dt>
                <dd className="font-medium tabular-nums text-text-primary">{formatNumber(view.questionCount, locale)}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-text-secondary">{tStudent("pointsLabel")}</dt>
                <dd className="font-medium tabular-nums text-text-primary">{formatNumber(view.totalPoints, locale)}</dd>
              </div>
            </dl>
            <RequiredToEnter session={neededFor} timeZone={zone} now={now} />
            {view.finished ? null : view.state === "IN_PROGRESS" ? (
              <FormMessage tone="warning">{t("inProgress")}</FormMessage>
            ) : view.state === "MISSED" ? (
              <FormMessage tone="error">{t("missed")}</FormMessage>
            ) : view.state === "OPEN" ? (
              <FormMessage tone="info">{t("notStartedOpen")}</FormMessage>
            ) : view.state === "UPCOMING" ? (
              <FormMessage tone="info">{t("notOpenYet")}</FormMessage>
            ) : null}
          </CardContent>
        </Card>

        {view.finished ? (
          <Card>
            <CardHeader>
              <CardTitle>{tStudent("result.title")}</CardTitle>
              <CardDescription>{t(`by.${view.finished.finalisedBy}`)}</CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-3 text-sm">
              {view.finished.score ? (
                <ScoreDisplay score={view.finished.score.score} maxScore={view.finished.score.maxScore} mode={view.finished.score.mode} />
              ) : view.finished.awaitingMark ? (
                <p className="inline-flex items-center gap-2 font-medium text-warning-fg">
                  <Hourglass className="size-4 shrink-0" aria-hidden />
                  {t("awaitingMark")}
                </p>
              ) : view.finished.markedShowsLater ? (
                <p className="font-medium text-text-primary">{t("markedLater", { date: closesValue })}</p>
              ) : (
                <p className="font-medium text-text-primary">{t("submitted")}</p>
              )}
              <p className="text-xs text-text-muted">
                {tStudent("result.at", { date: formatDateTime(view.finished.submittedAt, locale, zone) })}
              </p>
              {revealLater ? <FormMessage tone="info">{t("revealLater", { date: closesValue })}</FormMessage> : null}
            </CardContent>
          </Card>
        ) : null}

        {essays && essays.length > 0 ? (
          <section aria-labelledby="essays-heading" className="flex flex-col gap-3">
            <h2 id="essays-heading" className="text-base font-semibold text-text-primary">{t("essaysTitle")}</h2>
            <ol className="flex flex-col gap-4">
              {essays.map((essay, index) => (
                <li key={essay.id}>
                  <Card>
                    <CardContent className="flex flex-col gap-3">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-text-muted">
                        <span>{tStudent("essays.number", { n: index + 1 })}</span>
                        {essay.mark ? (
                          <Badge variant="neutral">
                            {tStudent("essays.mark", { points: formatNumber(essay.mark.points, locale), max: formatNumber(essay.points, locale) })}
                          </Badge>
                        ) : (
                          <span>{tStudent("essays.outOf", { max: formatNumber(essay.points, locale) })}</span>
                        )}
                      </div>
                      <p dir="auto" className="whitespace-pre-line break-words font-medium text-text-primary">{essay.text}</p>
                      <div className="rounded-xl border border-border bg-surface-subtle p-3">
                        <p className="text-xs text-text-secondary">{t("childAnswer")}</p>
                        {essay.answer ? (
                          <p dir="auto" className="mt-1 whitespace-pre-line break-words text-sm text-text-primary">{essay.answer}</p>
                        ) : (
                          <p className="mt-1 text-sm text-text-muted">{tStudent("essays.empty")}</p>
                        )}
                      </div>
                      {essay.mark?.feedback ? (
                        <div className="flex flex-col gap-1">
                          <p className="text-xs text-text-secondary">{tStudent("essays.feedback")}</p>
                          <p dir="auto" className="whitespace-pre-line break-words text-sm text-text-primary">{essay.mark.feedback}</p>
                        </div>
                      ) : null}
                    </CardContent>
                  </Card>
                </li>
              ))}
            </ol>
          </section>
        ) : null}

        {reveal ? (
          <ol className="flex flex-col gap-4">
            {reveal.map((question, index) => (
              <li key={question.id}>
                <Card>
                  <CardContent className="flex flex-col gap-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-text-muted">
                      <span>{tStudent("questionOf", { n: index + 1, total: reveal.length })}</span>
                      <Badge variant={question.isCorrect ? "success" : "danger"}>
                        {tStudent(question.isCorrect ? "reveal.right" : question.chosenOptionId ? "reveal.wrong" : "reveal.unanswered")}
                      </Badge>
                    </div>
                    <p dir="auto" className="whitespace-pre-line break-words font-medium text-text-primary">{question.text}</p>
                    <ul className="flex flex-col gap-2">
                      {question.options.map((option) => {
                        const correct = option.id === question.correctOptionId;
                        const chosen = option.id === question.chosenOptionId;
                        return (
                          <li
                            key={option.id}
                            className={cn(
                              "flex min-h-11 items-start gap-2 rounded-xl border border-border px-3 py-2 text-sm",
                              correct && "border-success/30 bg-success-bg",
                              chosen && !correct && "border-danger/30 bg-danger-bg",
                            )}
                          >
                            {correct ? <Check className="mt-0.5 size-4 shrink-0 text-success-fg" aria-hidden /> : null}
                            {chosen && !correct ? <X className="mt-0.5 size-4 shrink-0 text-danger-fg" aria-hidden /> : null}
                            <span dir="auto" className="min-w-0 flex-1 break-words text-text-primary">{option.text}</span>
                            {correct ? <span className="shrink-0 text-xs text-success-fg">{tStudent("reveal.correct")}</span> : null}
                            {chosen ? <span className="shrink-0 text-xs text-text-secondary">{t("childChoice")}</span> : null}
                          </li>
                        );
                      })}
                    </ul>
                    <p className="text-xs text-text-muted">
                      {tStudent("reveal.points", {
                        awarded: formatNumber(question.pointsAwarded, locale),
                        points: formatNumber(question.points, locale),
                      })}
                    </p>
                  </CardContent>
                </Card>
              </li>
            ))}
          </ol>
        ) : null}
      </div>
    </div>
  );
}
