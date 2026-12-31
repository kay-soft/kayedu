import type { ReactNode } from "react";
import { Check, Eye } from "lucide-react";
import { getLocale, getTranslations } from "next-intl/server";

import { AssessmentBuilder } from "@/app/[locale]/(teacher)/teacher/assessments/builder";
import { DeleteAssessment } from "@/app/[locale]/(teacher)/teacher/assessments/delete-assessment";
import { payloadFromRow } from "@/app/[locale]/(teacher)/teacher/assessments/initial";
import { namedEntrySessions } from "@/app/[locale]/(teacher)/teacher/assessments/entry-sessions";
import { AttachExamForm, DetachExam } from "@/app/[locale]/(teacher)/teacher/assessments/exam-session-form";
import {
  ExtendAssessment,
  RequiredSwitch,
  UnpublishAssessment,
} from "@/app/[locale]/(teacher)/teacher/assessments/publish-controls";
import { FormMessage } from "@/components/shared/form-message";
import { LinkButton } from "@/components/shared/link-button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { assessmentClosesAt, hasClosed, totalPoints } from "@/lib/assessments";
import type { TeacherAssessment } from "@/lib/db/assessments";
import { prisma } from "@/lib/db/client";
import { entryTarget } from "@/lib/db/required-entry";
import { entryDay } from "@/lib/entry-day";
import { formatDateTime, formatNumber, formatTime } from "@/lib/format";
import { assessmentRoutes, type AssessmentSurface } from "@/lib/routes";
import { dateKey, todayInTimezone } from "@/lib/scheduling";
import { fieldsFromInstant } from "@/lib/validation/assessments";

/**
 * One exam or homework's body under its page header (W2, W3a; docs/04 §11.33),
 * shared by the teacher's page and the assistant's (W7b, D-W37): a draft in the
 * builder with Publish and Delete beneath it; a published row read-only with its
 * questions, Extend, Preview, and Unpublish and Delete while nobody has started.
 * `surface` picks the links and the actions; the page found the row first.
 *
 * BUG7 (D-BUG7-3): an exam attached to an exam session says that only the
 * students checked in there can open it; a draft one can be moved or taken off.
 *
 * W9 (D-W42 item 5), BUG6: `readOnly` — the teacher is not premium now, or the
 * workspace is archived — shows the reason and every row read-only:
 * no builder, Publish, Extend, Unpublish or Delete (each writer refuses them
 * anyway). Preview and Results stay. `withoutPremium` — the only thing missing is
 * premium — keeps two of them: Extend on a published one that is still open, and
 * Delete on a draft (D-BUG6-9, D-BUG6-10).
 *
 * ADD5 (D-ADD5-1): a published one of a class has "Required to enter the next
 * session" too — on until it closes, off until that session starts, whether or
 * not students have started, and off without premium as well.
 */
export async function AssessmentDetailBody({
  row,
  zone,
  centerId,
  surface,
  readOnly = null,
  withoutPremium = false,
  preview = true,
  examSessions = [],
}: {
  row: TeacherAssessment;
  /** The session's frozen timezone, else the branch's. */
  zone: string;
  /** The row's branch, posted for the teacher's actions (re-resolved there); an assistant's ignore it. */
  centerId: string;
  surface: AssessmentSurface;
  /** Why it takes no changes now: a translated sentence, or a notice of its own; null = it does. */
  readOnly?: ReactNode;
  /** It takes no changes only because the teacher has no premium now. */
  withoutPremium?: boolean;
  /** False where the reader cannot open the preview (an assistant after the teacher's premium ended). */
  preview?: boolean;
  /** BUG7: the teacher's exam sessions this draft exam may still be put on. */
  examSessions?: { id: string; name: string; when: string }[];
}) {
  const t = await getTranslations("TeacherAssessments");
  const locale = await getLocale();
  const now = new Date();
  const routes = assessmentRoutes(surface);
  const published = row.status === "PUBLISHED";
  const attempts = row._count.attempts;
  const closes = assessmentClosesAt(row);

  const writable = readOnly === null;
  const deleteDraft = (
    <Card>
      <CardHeader>
        <CardTitle>{t("builder.delete.sectionTitle")}</CardTitle>
        <CardDescription>{t("builder.delete.sectionHint")}</CardDescription>
      </CardHeader>
      <CardContent>
        <DeleteAssessment centerId={centerId} assessmentId={row.id} surface={surface} />
      </CardContent>
    </Card>
  );

  // BUG7 (D-BUG7-3): a draft exam can be put on an exam session, moved to another, or taken off.
  const attached = row.examSessionId !== null;
  // ADD5: only a class's own; an exam session's exam is already for who is checked in.
  const forClass = row.classGroupId !== null && !attached;
  const closed = hasClosed(row, now);
  const target = published && row.requiredToEnter ? await entryTarget(prisma, centerId, row.id) : null;
  const targetStarted = target !== null && target.start <= now;
  const today = todayInTimezone(zone, now);
  const canRequire = row.requiredToEnter ? (writable || withoutPremium) && !targetStarted : writable && !closed;
  const required =
    published && forClass && (row.requiredToEnter || canRequire) ? (
      <Card data-required-to-enter={row.requiredToEnter ? "on" : "off"}>
        <CardHeader>
          <CardTitle>{t("builder.requiredToEnter")}</CardTitle>
          <CardDescription>
            {!row.requiredToEnter
              ? t("builder.requiredToEnterHint")
              : target
                ? t("builder.neededFor", { day: entryDay(target.date, today, locale), time: formatTime(target.startTime, locale) })
                : t("builder.neededForNext")}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {canRequire ? (
            <RequiredSwitch centerId={centerId} assessmentId={row.id} on={row.requiredToEnter} surface={surface} />
          ) : targetStarted ? (
            <p className="text-sm text-text-secondary">{t("required.started")}</p>
          ) : null}
        </CardContent>
      </Card>
    ) : null;
  const examSession =
    row.type === "EXAM" && (attached || examSessions.length > 0) ? (
      <Card data-exam-session={attached ? "attached" : "open"}>
        <CardHeader>
          <CardTitle>{t("examSession.title")}</CardTitle>
          <CardDescription>
            {t(attached ? (row.classGroupId ? "examSession.onlyCheckedIn" : "examSession.onlyHere") : "examSession.attachHint")}
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {examSessions.length > 0 ? (
            <AttachExamForm
              centerId={centerId}
              surface={surface}
              pick="sessionId"
              fixed={{ assessmentId: row.id }}
              moving={attached}
              label={t(attached ? "examSession.moveTo" : "examSession.session")}
              options={examSessions.map((session) => ({ value: session.id, label: `${session.name} · ${session.when}` }))}
            />
          ) : null}
          {attached && row.classGroupId ? <DetachExam centerId={centerId} assessmentId={row.id} surface={surface} /> : null}
        </CardContent>
      </Card>
    ) : null;

  return (
    <>
      {typeof readOnly === "string" ? <FormMessage tone="warning">{readOnly}</FormMessage> : readOnly}
      {published || !writable ? (
        <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
          <div className="flex min-w-0 flex-col gap-6">
            <Card>
              <CardHeader>
                <CardTitle dir="auto" className="break-words">{row.title}</CardTitle>
                {published ? <CardDescription>{t("published.lockedHint")}</CardDescription> : null}
              </CardHeader>
              <CardContent className="flex flex-col gap-3 text-sm">
                {row.instructions ? (
                  <p dir="auto" className="whitespace-pre-line break-words text-text-secondary">{row.instructions}</p>
                ) : null}
                <dl className="flex flex-col gap-2">
                  {attached ? (
                    <div className="flex justify-between gap-3" data-only-checked-in>
                      <dt className="shrink-0 text-text-secondary">{t("examSession.openTo")}</dt>
                      <dd className="text-end font-medium text-text-primary">{t("examSession.openToValue")}</dd>
                    </div>
                  ) : null}
                  {row.windowStart ? (
                    <div className="flex justify-between gap-3">
                      <dt className="text-text-secondary">{t("preview.opens")}</dt>
                      <dd className="text-end font-medium text-text-primary">{formatDateTime(row.windowStart, locale, zone)}</dd>
                    </div>
                  ) : null}
                  {closes ? (
                    <div className="flex justify-between gap-3">
                      <dt className="text-text-secondary">{row.type === "EXAM" ? t("preview.closes") : t("preview.due")}</dt>
                      <dd className="text-end font-medium text-text-primary">{formatDateTime(closes, locale, zone)}</dd>
                    </div>
                  ) : null}
                  <div className="flex justify-between gap-3">
                    <dt className="text-text-secondary">{t("preview.timer")}</dt>
                    <dd className="text-end font-medium text-text-primary">
                      {row.durationMinutes === null ? t("preview.untimed") : t("published.minutes", { count: row.durationMinutes })}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-3">
                    <dt className="text-text-secondary">{t("preview.points")}</dt>
                    <dd className="font-medium tabular-nums text-text-primary">{formatNumber(totalPoints(row.questions), locale)}</dd>
                  </div>
                  {/* AA11 (D-AA11-2, D-AA11-3): how the result shows, and the essays' word limit. */}
                  <div className="flex justify-between gap-3">
                    <dt className="text-text-secondary">{t("builder.scoreMode")}</dt>
                    <dd className="text-end font-medium text-text-primary">{t(`builder.scoreModes.${row.scoreMode}.label`)}</dd>
                  </div>
                  {row.questions.some((question) => question.kind === "ESSAY") ? (
                    <div className="flex justify-between gap-3">
                      <dt className="text-text-secondary">{t("builder.wordLimit")}</dt>
                      <dd className="font-medium tabular-nums text-text-primary">{formatNumber(row.essayWordLimit, locale)}</dd>
                    </div>
                  ) : null}
                  <div className="flex justify-between gap-3">
                    <dt className="text-text-secondary">{t("published.started")}</dt>
                    <dd className="font-medium tabular-nums text-text-primary">{formatNumber(attempts, locale)}</dd>
                  </div>
                </dl>
              </CardContent>
            </Card>

            <ol className="flex flex-col gap-4">
              {row.questions.map((question, index) => (
                <li key={question.id}>
                  <Card>
                    <CardContent className="flex flex-col gap-3">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-text-muted">
                        <span className="flex flex-wrap items-center gap-2">
                          {t("builder.questionNumber", { n: index + 1 })}
                          {question.kind === "ESSAY" ? <Badge variant="neutral">{t("builder.kindEssay")}</Badge> : null}
                        </span>
                        <span>{t("preview.pointsLabel", { count: question.points })}</span>
                      </div>
                      <p dir="auto" className="whitespace-pre-line break-words font-medium text-text-primary">{question.text}</p>
                      {question.kind === "ESSAY" ? (
                        <p className="text-xs text-text-secondary">{t("builder.essayHint", { limit: formatNumber(row.essayWordLimit, locale) })}</p>
                      ) : null}
                      <ul className="flex flex-col gap-2">
                        {question.options.map((option) => (
                          <li key={option.id} className="flex items-start gap-2 text-sm">
                            {option.isCorrect ? (
                              <Check className="mt-0.5 size-4 shrink-0 text-success-fg" aria-hidden />
                            ) : (
                              <span className="size-4 shrink-0" aria-hidden />
                            )}
                            <span dir="auto" className="min-w-0 break-words text-text-primary">{option.text}</span>
                            {option.isCorrect ? <span className="shrink-0 text-xs text-success-fg">{t("builder.correct")}</span> : null}
                          </li>
                        ))}
                      </ul>
                    </CardContent>
                  </Card>
                </li>
              ))}
            </ol>
          </div>

          <aside className="flex min-w-0 flex-col gap-6">
            {published && (writable || withoutPremium) ? (
              <Card>
                <CardHeader>
                  <CardTitle>{t("extend.sectionTitle")}</CardTitle>
                  <CardDescription>
                    {hasClosed(row, now) ? t("extend.passedHint") : t("extend.sectionHint")}
                  </CardDescription>
                </CardHeader>
                {hasClosed(row, now) ? null : (
                  <CardContent>
                    <ExtendAssessment
                      surface={surface}
                      centerId={centerId}
                      assessmentId={row.id}
                      zone={zone}
                      todayIso={dateKey(todayInTimezone(zone, now))}
                      current={fieldsFromInstant(closes, zone)}
                    />
                  </CardContent>
                )}
              </Card>
            ) : null}
            {required}
            {preview ? (
              <LinkButton href={routes.preview(row.id)} className="w-full">
                <Eye className="size-4" aria-hidden />
                {t("builder.preview")}
              </LinkButton>
            ) : null}
            {!published && withoutPremium ? deleteDraft : null}
            {published && writable && attempts === 0 ? (
              <Card>
                <CardHeader>
                  <CardTitle>{t("published.manageTitle")}</CardTitle>
                  <CardDescription>{t("published.manageHint")}</CardDescription>
                </CardHeader>
                <CardContent className="flex flex-col gap-3">
                  <UnpublishAssessment centerId={centerId} assessmentId={row.id} surface={surface} />
                  <DeleteAssessment centerId={centerId} assessmentId={row.id} published surface={surface} />
                </CardContent>
              </Card>
            ) : null}
          </aside>
        </div>
      ) : (
        <>
          <AssessmentBuilder
            mode="edit"
            centerId={centerId}
            assessmentId={row.id}
            type={row.type}
            zone={zone}
            nowMs={now.getTime()}
            todayIso={dateKey(todayInTimezone(zone, now))}
            initial={payloadFromRow(row, zone)}
            entrySessions={forClass ? await namedEntrySessions(centerId, row.classGroupId!, zone, locale, now) : undefined}
            surface={surface}
          />
          {examSession}
          {deleteDraft}
        </>
      )}
    </>
  );
}
