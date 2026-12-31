import { DoorOpen, ListChecks, MessageSquareText, NotebookPen, Zap } from "lucide-react";
import { FastNameList } from "@/components/shared/fast-name-list";
import { fastNamesBySession } from "@/lib/db/fast-attendance";
import { RequiredBody, requiredCountLine } from "@/components/teacher/required-card";
import { requiredAtSessions, type RequiredAtSession } from "@/lib/db/required-entry";
import { CheckHomeworkBody, GiveHomeworkBody, givesNothing } from "@/components/shared/notebook-cards";
import { givenHomeworkBySession, homeworkToCheck } from "@/lib/db/notebook-homework";
import { hasNotebook, notebookCheckState } from "@/lib/notebook-homework";
import { assistantCheckHomeworkAction, assistantGiveHomeworkAction, saveAssistantStudentNoteAction } from "@/app/[locale]/(assistant)/assistant/[teacherId]/student-note-actions";
import { StudentNoteForm } from "@/components/shared/student-note-form";
import { studentNoteLock } from "@/lib/db/session-notes";
import { notFound } from "next/navigation";
import { CalendarDays, Plus, Users } from "lucide-react";
import { getLocale, getTranslations } from "next-intl/server";

import {
  assistantFileScheduleRequestAction,
  assistantWithdrawRequestAction,
} from "@/app/[locale]/(assistant)/assistant/[teacherId]/requests/actions";
import { RowActions } from "@/components/shared/action-bar";
import { EmptyState } from "@/components/shared/empty-state";
import { OwnContactButton, OwnPhone } from "@/components/teacher/own-phone";
import { TellStudentsCard } from "@/components/teacher/tell-students-card";
import { ScheduleRequestDialog } from "@/components/teacher/schedule-request-dialog";
import { WithdrawRequestButton } from "@/components/teacher/withdraw-request-button";
import { pendingScheduleRequestsFor } from "@/lib/db/schedule-requests";
import { dateKey, todayInTimezone } from "@/lib/scheduling";
import { readEndClassRequest, readRescheduleRequest } from "@/lib/teacher-requests";
import { LinkButton } from "@/components/shared/link-button";
import { PageHeader } from "@/components/shared/page-header";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { findAtBranches, getAssistantScope, scopeBranches, scopeCan } from "@/lib/auth/assistant-context";
import { assistantClassDetail } from "@/lib/db/assistant-reads";
import { prisma } from "@/lib/db/client";
import { ownStudentsToTell } from "@/lib/db/private-contact-card";
import { ownPhonesOf } from "@/lib/db/private-contacts";
import { deriveSessionDisplayStatus } from "@/lib/db/sessions";
import { formatDay, formatDayRange, formatTimeRange } from "@/lib/format";
import { ROUTES, assessmentRoutes } from "@/lib/routes";
import { sessionDisplayName } from "@/lib/session-label";
import { displayName } from "@/lib/person-name";

const STATUS_BADGE = {
  SCHEDULED: "info",
  LIVE: "success",
  COMPLETED: "neutral",
  CANCELLED: "danger",
  RESCHEDULED: "warning",
} as const;

/**
 * One of the teacher's classes, for their assistant (W7b, D-W37 item 4) —
 * read-only: its schedule and period, the teacher's own sessions of it inside
 * the assistant's window (D-W19), and the roster's **names only** — ADD6: with
 * `students.phones`, also a number the teacher has themselves, from the
 * teacher's own copy (`lib/db/private-contacts.ts` asks for the permission). Found at
 * the branch that holds it among those granting `classes.view`; another
 * teacher's class, or one at a branch with assistants off, is a 404. With
 * `assessments.manage` there it also offers New exam and, per session, Add
 * homework — links into the assessment builder, which re-checks everything.
 * Y10 (D-Y10): with `requests.manage` there, the teacher's schedule requests —
 * **Ask to end the class**, and **Reschedule** / **Cancel** on each upcoming
 * session — filed as the teacher's (D-W37), and a waiting one's **Withdraw**.
 */
export default async function AssistantClassPage({ params }: { params: Promise<{ teacherId: string; id: string }> }) {
  const { teacherId, id } = await params;
  const scope = await getAssistantScope(teacherId);
  if (!scope) notFound();

  const hit = await findAtBranches(scopeBranches(scope, "classes.view"), (branch) =>
    assistantClassDetail(prisma, { centerId: branch.centerId, teacherUserId: teacherId, classGroupId: id, floor: branch.floor }),
  );
  if (!hit) notFound();
  const { branch, found } = hit!;
  const { classGroup, sessions, roster } = found;

  const t = await getTranslations("Assistants.work.classes");
  const tDays = await getTranslations("Classes");
  const tStatus = await getTranslations("Sessions.status");
  const tAssess = await getTranslations("TeacherAssessments");
  const tNote = await getTranslations("StudentNote");
  const locale = await getLocale();
  const dayNames = tDays.raw("dayNames") as string[];
  const now = new Date();
  // ADD6: the numbers the teacher has themselves; empty without `students.phones`.
  const ownPhones = await ownPhonesOf(
    prisma,
    { teacherUserId: teacherId, assistantUserId: scope.user.id },
    { centerId: branch.centerId, studentProfileIds: roster.map((student) => student.id), now },
  );
  const canManage = scopeCan(scope, "assessments.manage", branch.centerId);
  const routes = assessmentRoutes({ kind: "assistant", teacherId });
  const canRequest = scopeCan(scope, "requests.manage", branch.centerId);
  const tRequests = await getTranslations("ScheduleRequests");
  const todayIso = dateKey(todayInTimezone(branch.zone, now));
  const pending = canRequest ? await pendingScheduleRequestsFor(prisma, { centerId: branch.centerId, teacherUserId: teacherId }) : [];
  const pendingBySession = new Map(pending.filter((row) => row.target.sessionId).map((row) => [row.target.sessionId!, row]));
  const pendingEnd = pending.find((row) => row.type === "END_CLASS" && row.target.classGroupId === classGroup.id);
  const className = sessionDisplayName(locale, { classGroup });
  const ended = dateKey(classGroup.endDate) < todayIso;
  const canEnd = canRequest && classGroup.active && !ended && !pendingEnd;
  // ADD1 (D-ADD1-4): the teacher's notebook homework, for a co-teacher assistant only — what each
  // session gives, and the ticks of the ones that can be ticked now (the last week's).
  const tHomework = await getTranslations("NotebookHomework");
  const given = canManage ? await givenHomeworkBySession(prisma, branch.centerId, sessions.map((session) => session.id), now) : new Map();
  const [fastNames, tFast] = await Promise.all([
    fastNamesBySession(prisma, branch.centerId, sessions.map((session) => session.id)),
    getTranslations("FastAttendance.list"),
  ]);
  const checks = new Map(
    canManage
      ? await Promise.all(
          sessions
            .filter((session) => hasNotebook(session) && notebookCheckState(session, branch.zone, now) === "open")
            .map(async (session) => [session.id, await homeworkToCheck(prisma, branch.centerId, session.id, { floor: branch.floor, now })] as const),
        )
      : [],
  );
  // ADD5 (D-ADD5-9): what each session requires and who did not do it, for a co-teacher assistant — one read for the page.
  const required = canManage
    ? await requiredAtSessions(prisma, branch.centerId, sessions.map((session) => session.id), now)
    : new Map<string, RequiredAtSession>();
  const requiredLines = new Map(
    await Promise.all([...required].map(async ([sessionId, { counts }]) => [sessionId, await requiredCountLine(counts)] as const)),
  );
  // ADD7 (D-ADD7-12): of the sessions cancelled or moved and still ahead, whom to tell — the teacher's own students only.
  const toTell =
    ownPhones.size > 0
      ? (
          await Promise.all(
            sessions
              .filter((session) => ["CANCELLED", "RESCHEDULED"].includes(deriveSessionDisplayStatus(session, now, branch.zone)) || session.scheduledStartTime !== null)
              .map((session) =>
                ownStudentsToTell(prisma, { viewer: { teacherUserId: teacherId, assistantUserId: scope.user.id }, centerId: branch.centerId, sessionId: session.id, locale, now }),
              ),
          )
        ).filter((tell) => tell !== null)
      : [];
  const slotOf = (date: string, start: string, end: string) =>
    `${formatDay(new Date(`${date}T00:00:00.000Z`), locale)} · ${formatTimeRange(start, end, locale)}`;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={sessionDisplayName(locale, { classGroup })}
        description={scope.branches.length > 1 ? branch.centerName : undefined}
        back={{ href: ROUTES.assistantClasses(teacherId), label: t("back") }}
        meta={classGroup.active ? null : <Badge variant="neutral">{t("inactive")}</Badge>}
        action={
          (canManage && classGroup.active) || canEnd ? (
            <RowActions>
              {canEnd ? (
                <ScheduleRequestDialog
                  target={{ kind: "endClass", classGroupId: classGroup.id, endDateLabel: formatDay(classGroup.endDate, locale) }}
                  centerId={branch.centerId}
                  teacherId={teacherId}
                  todayIso={todayIso}
                  context={className}
                  action={assistantFileScheduleRequestAction}
                />
              ) : null}
              {canManage && classGroup.active ? (
                <LinkButton href={`${routes.newBase}?type=EXAM&class=${encodeURIComponent(classGroup.id)}`}>
                  <Plus className="size-4" aria-hidden />
                  {tAssess("newExam")}
                </LinkButton>
              ) : null}
            </RowActions>
          ) : undefined
        }
      />
      {pendingEnd ? (
        <Card>
          <CardContent className="flex flex-col gap-3 pt-6 sm:flex-row sm:items-center sm:justify-between">
            <p className="flex min-w-0 flex-wrap items-center gap-2 text-sm font-medium text-text-primary">
              <Badge variant="warning">{tRequests("waiting")}</Badge>
              {tRequests("endPendingLine", {
                date: formatDay(new Date(`${readEndClassRequest(pendingEnd.payload).lastDate}T00:00:00.000Z`), locale),
              })}
            </p>
            <WithdrawRequestButton
              id={pendingEnd.id}
              centerId={branch.centerId}
              teacherId={teacherId}
              action={assistantWithdrawRequestAction}
            />
          </CardContent>
        </Card>
      ) : null}
      {toTell.map((tell) => (
        <TellStudentsCard key={tell.sessionId} tell={tell} studentHref={null} />
      ))}
      <div className="grid gap-6 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] xl:items-start">
        {/* Not clipped: Save sticks to the bottom of the screen inside it (ADD1). */}
        <Card className="overflow-visible">
          <CardHeader>
            <CardTitle as="h2">{t("sessionsTitle")}</CardTitle>
            <CardDescription>{t("sessionsHint")}</CardDescription>
          </CardHeader>
          <CardContent>
            {sessions.length === 0 ? (
              <EmptyState compact icon={<CalendarDays />} title={t("noSessions")} />
            ) : (
              <ul className="flex flex-col gap-2">
                {sessions.map((session) => {
                  const display = deriveSessionDisplayStatus(session, now, branch.zone);
                  const open = display !== "CANCELLED" && display !== "RESCHEDULED";
                  const waiting = pendingBySession.get(session.id);
                  const homework = given.get(session.id);
                  const names = fastNames.get(session.id);
                  const check = checks.get(session.id);
                  const entry = required.get(session.id);
                  const homeworkPlace = { teacherId, centerId: branch.centerId, sessionId: session.id };
                  const requestable =
                    canRequest &&
                    !waiting &&
                    !session.closedAt &&
                    (display === "SCHEDULED" || display === "LIVE") &&
                    dateKey(session.date) >= todayIso;
                  const context = `${className} — ${slotOf(dateKey(session.date), session.startTime, session.endTime)}`;
                  return (
                    <li key={session.id} className="flex flex-col gap-2 rounded-xl border border-border p-3">
                      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                      <div className="min-w-0 text-sm sm:w-40 sm:shrink-0">
                        <p className="font-medium text-text-primary">{formatDay(session.date, locale)}</p>
                        <p className="text-xs text-text-muted" dir="ltr">
                          {formatTimeRange(session.startTime, session.endTime, locale)}
                        </p>
                        {waiting ? (
                          <p className="mt-1 text-xs text-text-secondary">
                            {waiting.type === "RESCHEDULE_SESSION"
                              ? tRequests("reschedulePendingLine", {
                                  slot: (() => {
                                    const next = readRescheduleRequest(waiting.payload);
                                    return slotOf(next.date, next.startTime, next.endTime);
                                  })(),
                                })
                              : tRequests("cancelPendingLine")}
                          </p>
                        ) : null}
                      </div>
                      {/* Z17 (D-Z17): the actions take the rest of the row and wrap — as `shrink-0` they crushed the date into a column and pushed the last button past the card's edge (the assistant's four verbs at 1440). */}
                      <div className="flex min-w-0 flex-col items-start gap-2 sm:flex-1 sm:flex-row sm:flex-wrap sm:items-center sm:justify-end">
                        {waiting ? (
                          <>
                            <Badge variant="warning">
                              {tRequests(waiting.status === "AWAITING_TEACHER" ? "waitingForTeacher" : "waiting")}
                            </Badge>
                          </>
                        ) : (
                          <Badge variant={STATUS_BADGE[display]}>{tStatus(display)}</Badge>
                        )}
                        {/* UI1: two across on a phone; from sm the buttons flow on after the badge. */}
                        <RowActions className="empty:hidden sm:contents">
                        {waiting ? (
                          <WithdrawRequestButton
                            id={waiting.id}
                            centerId={branch.centerId}
                            teacherId={teacherId}
                            action={assistantWithdrawRequestAction}
                          />
                        ) : null}
                        {requestable ? (
                          <>
                            <ScheduleRequestDialog
                              compact
                              target={{
                                kind: "reschedule",
                                sessionId: session.id,
                                date: dateKey(session.date),
                                startTime: session.startTime,
                                endTime: session.endTime,
                              }}
                              centerId={branch.centerId}
                              teacherId={teacherId}
                              todayIso={todayIso}
                              context={context}
                              action={assistantFileScheduleRequestAction}
                            />
                            <ScheduleRequestDialog
                              compact
                              target={{ kind: "cancel", sessionId: session.id }}
                              centerId={branch.centerId}
                              teacherId={teacherId}
                              todayIso={todayIso}
                              context={context}
                              action={assistantFileScheduleRequestAction}
                            />
                          </>
                        ) : null}
                        {canManage && open && classGroup.active ? (
                          <>
                            <LinkButton href={`${routes.newBase}?type=HOMEWORK&session=${encodeURIComponent(session.id)}`}>
                              <Plus className="size-4" aria-hidden />
                              {t("addHomework")}
                            </LinkButton>
                            {/* Z9 (D-Z09 item 4): an exam linked to this session, under the same grant. */}
                            <LinkButton
                              href={`${routes.newBase}?type=EXAM&class=${encodeURIComponent(classGroup.id)}&session=${encodeURIComponent(session.id)}`}
                            >
                              <Plus className="size-4" aria-hidden />
                              {t("addSessionExam")}
                            </LinkButton>
                          </>
                        ) : null}
                        </RowActions>
                      </div>
                      </div>
                      {entry ? (
                        <details className="rounded-lg border border-border px-3 text-sm" data-assistant-required>
                          <summary className="flex min-h-11 cursor-pointer items-center gap-2 font-medium text-text-primary focus-ring">
                            <DoorOpen className="size-4 shrink-0 text-text-muted" aria-hidden />
                            {requiredLines.get(session.id)}
                          </summary>
                          <div className="pb-3">
                            <RequiredBody required={entry} />
                          </div>
                        </details>
                      ) : null}
                      {check ? (
                        <details className="rounded-lg border border-border px-3 text-sm" data-assistant-homework-check>
                          <summary className="flex min-h-11 cursor-pointer items-center gap-2 font-medium text-text-primary focus-ring">
                            <ListChecks className="size-4 shrink-0 text-text-muted" aria-hidden />
                            {tHomework("check.title")}
                          </summary>
                          <div className="pb-3">
                            <CheckHomeworkBody check={check} action={assistantCheckHomeworkAction} hidden={homeworkPlace} />
                          </div>
                        </details>
                      ) : null}
                      {homework && !givesNothing({ given: homework }) ? (
                        <details className="rounded-lg border border-border px-3 text-sm" data-assistant-homework-give>
                          <summary className="flex min-h-11 cursor-pointer items-center gap-2 font-medium text-text-primary focus-ring">
                            <NotebookPen className="size-4 shrink-0 text-text-muted" aria-hidden />
                            {tHomework("give.title")}
                            {homework.text ? <span className="size-2 rounded-full bg-brand" role="img" aria-label={tHomework("give.has")} /> : null}
                          </summary>
                          <div className="pb-3">
                            <GiveHomeworkBody given={homework} action={assistantGiveHomeworkAction} hidden={homeworkPlace} />
                          </div>
                        </details>
                      ) : null}
                      {/* ADD8 (D-ADD8-10): names only, like the class's own roster here. */}
                      {names ? (
                        <details className="rounded-lg border border-border px-3 text-sm" data-assistant-fast-names>
                          <summary className="flex min-h-11 cursor-pointer items-center gap-2 font-medium text-text-primary">
                            <Zap className="size-4 shrink-0 text-text-muted" aria-hidden />
                            {tFast("title", { count: names.length })}
                          </summary>
                          <div className="pb-3">
                            <FastNameList names={names} />
                          </div>
                        </details>
                      ) : null}
                      {/* AA12 (T36, OD-19 → D-AA12-2): the note for students, under assessments.manage, until the session starts. */}
                      {canManage && studentNoteLock(session, branch.zone, now) === null ? (
                        <details className="rounded-lg border border-border px-3 text-sm" data-assistant-student-note>
                          <summary className="flex min-h-11 cursor-pointer items-center gap-2 font-medium text-text-primary">
                            <MessageSquareText className="size-4 shrink-0 text-text-muted" aria-hidden />
                            {tNote("title")}
                            {session.studentNote ? <span className="size-2 rounded-full bg-brand" aria-label={tNote("hasNote")} /> : null}
                          </summary>
                          <div className="pb-3">
                            <StudentNoteForm
                              action={saveAssistantStudentNoteAction}
                              hidden={{ teacherId, centerId: branch.centerId, sessionId: session.id }}
                              note={session.studentNote ?? ""}
                            />
                          </div>
                        </details>
                      ) : session.studentNote ? (
                        <p dir="auto" className="flex items-start gap-2 whitespace-pre-line break-words text-xs text-text-secondary">
                          <MessageSquareText className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                          <span>{session.studentNote}</span>
                        </p>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            )}
          </CardContent>
        </Card>
        <div className="flex min-w-0 flex-col gap-6">
          <Card>
            <CardHeader>
              <CardTitle as="h2">{t("schedule")}</CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col gap-2 text-sm">
              {classGroup.schedules.map((slot) => (
                <div key={slot.id} className="flex justify-between gap-3">
                  <span className="text-text-secondary">{dayNames[slot.dayOfWeek]}</span>
                  <span className="font-medium tabular-nums text-text-primary" dir="ltr">
                    {formatTimeRange(slot.startTime, slot.endTime, locale)}
                  </span>
                </div>
              ))}
              <div className="flex justify-between gap-3">
                <span className="text-text-secondary">{t("period")}</span>
                <span className="min-w-0 text-end font-medium text-text-primary">
                  {formatDayRange(classGroup.startDate, classGroup.endDate, locale)}
                </span>
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle as="h2">{t("rosterTitle")}</CardTitle>
              <CardDescription>{t(ownPhones.size > 0 ? "rosterHintOwn" : "rosterHint")}</CardDescription>
            </CardHeader>
            <CardContent>
              {roster.length === 0 ? (
                <EmptyState compact icon={<Users />} title={t("rosterEmpty")} />
              ) : (
                <ul className="flex flex-col divide-y divide-border">
                  {roster.map((student) => (
                    <li key={student.id} className="flex min-h-11 flex-wrap items-center justify-between gap-x-3 text-sm text-text-primary">
                      <span dir="auto" className="min-w-0 break-words">
                        {displayName(student, locale)}
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <OwnPhone phone={ownPhones.get(student.id)?.phone} />
                        <OwnContactButton own={ownPhones.get(student.id)} studentProfileId={student.id} name={displayName(student, locale)} place={{ kind: "class", classGroupId: classGroup.id }} />
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
