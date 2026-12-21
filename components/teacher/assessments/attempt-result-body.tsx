import { Check, Hourglass, X } from "lucide-react";
import { getLocale, getTranslations } from "next-intl/server";

import { elapsedFormatter } from "@/app/[locale]/(teacher)/teacher/assessments/[id]/results/elapsed";
import { ScoreDisplay } from "@/components/shared/score-display";
import { EssayGradingForm, EssayMarkFields } from "@/components/teacher/assessments/essay-grading";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ANSWER_OUTCOME_BADGE } from "@/lib/assessment-results";
import type { AttemptResult } from "@/lib/db/assessment-results";
import { formatDateTime, formatNumber } from "@/lib/format";
import { TEACHER_SURFACE, type AssessmentSurface } from "@/lib/routes";

/**
 * One student's attempt under its page header (W4, D-W33; docs/04 §11.35),
 * shared by the teacher's page and the assistant's (W7b): the facts, then each
 * question with what they chose and the correct option — or, in progress, the
 * time left and no answers (the read returns none).
 *
 * AA11 (T46, D-AA11-5): an essay shows the student's text, and — on a final
 * attempt that has essays — the questions sit inside the marking form, each
 * essay with its points and feedback fields. While it waits for marks the
 * score card says so, with the multiple-choice points already frozen.
 */
export async function AttemptResultBody({
  attempt,
  surface = TEACHER_SURFACE,
  branchId = "",
  readOnly = null,
  graded = false,
}: {
  attempt: AttemptResult;
  /** W7b / AA11: whose marking action the form posts to. */
  surface?: AssessmentSurface;
  /** The row's branch (found from the row), posted for the teacher's action and re-resolved there; an assistant's ignores it. */
  branchId?: string;
  /** AA11: why no mark can be written now (a lapsed or archived workspace), or null. */
  readOnly?: string | null;
  /** AA11: arrived here from "Finish grading" on the previous attempt. */
  graded?: boolean;
}) {
  const locale = await getLocale();
  const r = await getTranslations("TeacherAssessments.results");
  const g = await getTranslations("TeacherAssessments.grading");
  const elapsed = await elapsedFormatter();
  const n = (value: number) => formatNumber(value, locale);
  const pending = attempt.gradingStatus === "PENDING";
  const markable = attempt.answers !== null && (attempt.gradingStatus === "PENDING" || attempt.gradingStatus === "GRADED");

  const facts: [string, string][] = attempt.answers
    ? [
        [r("columns.timeTaken"), attempt.timeTakenMs !== null ? elapsed(attempt.timeTakenMs) : r("none")],
        [r("columns.ended"), attempt.finalisedBy ? r(`ended.${attempt.finalisedBy}`) : r("none")],
        [r("columns.startedAt"), formatDateTime(attempt.startedAt, locale, attempt.zone)],
        [r("columns.submittedAt"), attempt.submittedAt ? formatDateTime(attempt.submittedAt, locale, attempt.zone) : r("none")],
      ]
    : [
        [r("answers.timeLeft"), elapsed(attempt.timeLeftMs ?? 0)],
        [r("columns.startedAt"), formatDateTime(attempt.startedAt, locale, attempt.zone)],
      ];

  const questions = attempt.answers ? (
    <ol className="flex flex-col gap-4">
      {attempt.answers.map((question, index) => (
        <li key={question.id} data-answer-question={index + 1}>
          <Card>
            <CardHeader>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <CardTitle className="flex flex-wrap items-center gap-2 text-sm">
                  {r("analysis.question", { n: n(index + 1) })}
                  {question.essay ? <Badge variant="neutral">{g("essayTag")}</Badge> : null}
                </CardTitle>
                <div className="flex flex-wrap items-center gap-2">
                  {question.essay ? (
                    question.essay.gradedPoints !== null ? (
                      <span className="text-xs tabular-nums text-text-secondary">
                        {r("answers.points", { awarded: n(question.essay.gradedPoints), points: n(question.points) })}
                      </span>
                    ) : (
                      <Badge variant="warning">{g("notMarked")}</Badge>
                    )
                  ) : (
                    <>
                      <span className="text-xs tabular-nums text-text-secondary">
                        {r("answers.points", { awarded: n(question.pointsAwarded), points: n(question.points) })}
                      </span>
                      <Badge variant={ANSWER_OUTCOME_BADGE[question.outcome]}>{r(`answers.outcome.${question.outcome}`)}</Badge>
                    </>
                  )}
                </div>
              </div>
            </CardHeader>
            <CardContent className="flex flex-col gap-3">
              <p dir="auto" className="whitespace-pre-line break-words text-sm font-medium text-text-primary">{question.text}</p>
              {question.essay ? (
                <>
                  <div className="rounded-xl border border-border bg-surface-subtle p-3" data-essay-answer={index + 1}>
                    <p className="text-xs text-text-secondary">{g("studentAnswer")}</p>
                    {question.essay.answer ? (
                      <p dir="auto" className="mt-1 whitespace-pre-line break-words text-sm text-text-primary">{question.essay.answer}</p>
                    ) : (
                      <p className="mt-1 text-sm text-text-muted">{g("noAnswer")}</p>
                    )}
                  </div>
                  {markable ? (
                    <EssayMarkFields
                      questionId={question.id}
                      points={question.points}
                      gradedPoints={question.essay.gradedPoints}
                      feedback={question.essay.feedback}
                      n={index + 1}
                    />
                  ) : null}
                </>
              ) : (
                <ul className="flex flex-col gap-2">
                  {question.options.map((option) => {
                    const correct = option.id === question.correctOptionId;
                    const chosen = option.id === question.chosenOptionId;
                    return (
                      <li
                        key={option.id}
                        className={
                          chosen || correct
                            ? "flex min-w-0 items-start gap-2 rounded-lg border border-border-strong p-3 text-sm"
                            : "flex min-w-0 items-start gap-2 rounded-lg border border-border p-3 text-sm"
                        }
                      >
                        {correct ? (
                          <Check className="mt-0.5 size-4 shrink-0 text-success-fg" aria-hidden />
                        ) : chosen ? (
                          <X className="mt-0.5 size-4 shrink-0 text-danger-fg" aria-hidden />
                        ) : (
                          <span className="size-4 shrink-0" aria-hidden />
                        )}
                        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                          <span dir="auto" className="min-w-0 break-words text-text-primary">{option.text}</span>
                          {chosen || correct ? (
                            <div className="flex flex-wrap gap-1.5">
                              {chosen ? <Badge variant="neutral">{r("answers.chosen")}</Badge> : null}
                              {correct ? <Badge variant="success">{r("answers.correct")}</Badge> : null}
                            </div>
                          ) : null}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </CardContent>
          </Card>
        </li>
      ))}
    </ol>
  ) : null;

  return (
    <>
      {graded ? <p className="rounded-xl border border-success/30 bg-success-bg p-3 text-sm text-success-fg">{g("nextAfterGraded")}</p> : null}
      <Card>
        <CardContent className="flex flex-col gap-4">
          {/* Z3 (D-Z03 item 7): the final score — the percentage first and large (AA11: or the points, per the mode). */}
          {attempt.answers && attempt.score !== null && attempt.maxScore !== null ? (
            <ScoreDisplay score={attempt.score} maxScore={attempt.maxScore} mode={attempt.scoreMode} />
          ) : null}
          {attempt.answers && pending ? (
            <div className="flex flex-col gap-1" data-awaiting-marks>
              <p className="inline-flex items-center gap-2 text-sm font-medium text-warning-fg">
                <Hourglass className="size-4 shrink-0" aria-hidden />
                {g("waiting")}
              </p>
              {attempt.autoScore !== null ? (
                <p className="text-xs text-text-secondary">{g("autoScoreLine", { points: n(attempt.autoScore) })}</p>
              ) : null}
            </div>
          ) : null}
          <dl className="grid grid-cols-1 gap-3 text-sm sm:grid-cols-2 lg:grid-cols-3">
            {facts.map(([label, value]) => (
              <div key={label} className="min-w-0">
                <dt className="text-xs text-text-secondary">{label}</dt>
                <dd className="font-medium tabular-nums break-words text-text-primary">{value}</dd>
              </div>
            ))}
          </dl>
        </CardContent>
      </Card>

      {questions === null ? (
        <p className="rounded-xl border border-border bg-surface p-4 text-sm text-text-secondary">{r("answers.inProgressHint")}</p>
      ) : markable ? (
        <EssayGradingForm
          surface={surface}
          branchId={branchId}
          assessmentId={attempt.assessmentId}
          attemptId={attempt.attemptId}
          status={attempt.gradingStatus === "GRADED" ? "GRADED" : "PENDING"}
          readOnly={readOnly}
        >
          {questions}
        </EssayGradingForm>
      ) : (
        questions
      )}
    </>
  );
}
