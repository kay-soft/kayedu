import { notFound } from "next/navigation";
import { CalendarDays, Users } from "lucide-react";
import { getLocale, getTranslations } from "next-intl/server";

import { LinkedAssessments } from "@/app/[locale]/(teacher)/teacher/assessments/linked-assessments";
import {
  fileScheduleRequestAction,
  withdrawRequestAction,
} from "@/app/[locale]/(teacher)/teacher/classes/schedule-request-actions";
import { EmptyState } from "@/components/shared/empty-state";
import { LinkButton } from "@/components/shared/link-button";
import { PageHeader } from "@/components/shared/page-header";
import { AddOwnStudent } from "@/components/teacher/add-own-student";
import { OwnContactButton, OwnPhone } from "@/components/teacher/own-phone";
import { ScheduleRequestDialog } from "@/components/teacher/schedule-request-dialog";
import { WithdrawRequestButton } from "@/components/teacher/withdraw-request-button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ctxCan } from "@/lib/auth/tenant";
import { findInBranches, getTeacherScope, showsBranches } from "@/lib/auth/teacher-scope";
import { branchName } from "@/lib/branch-name";
import { assistantClassDetail } from "@/lib/db/assistant-reads";
import { prisma } from "@/lib/db/client";
import { ownPhonesOf } from "@/lib/db/private-contacts";
import { bringRight } from "@/lib/db/private-right";
import { pendingScheduleRequestsFor } from "@/lib/db/schedule-requests";
import { scoped } from "@/lib/db/scoped";
import { deriveSessionDisplayStatus } from "@/lib/db/sessions";
import { formatDay, formatDayRange, formatNumber, formatTimeRange } from "@/lib/format";
import { Link } from "@/lib/i18n/navigation";
import { newStudentOptions } from "@/lib/new-student-prefill";
import { ROUTES } from "@/lib/routes";
import { centreTimeZone, dateKey, todayInTimezone } from "@/lib/scheduling";
import { sessionDisplayName } from "@/lib/session-label";
import { readEndClassRequest, readRescheduleRequest, requestsAllowed } from "@/lib/teacher-requests";
import { displayName } from "@/lib/person-name";

const STATUS_BADGE = {
  SCHEDULED: "info",
  LIVE: "success",
  COMPLETED: "neutral",
  CANCELLED: "danger",
  RESCHEDULED: "warning",
} as const;

/** How many upcoming sessions the page lists — the next few weeks, never a wall. */
const SHOWN_SESSIONS = 12;

/**
 * One class the teacher teaches (W2; Y10, D-Y10): its name, branch, weekly
 * slots and period, its **next sessions** and its **roster names** (no phone of
 * the branch's — ADD6: only a number the teacher has themselves, from their own
 * copy; BUG5: each opens the student's page, and **Add a student**
 * where the branch grants `student.manage.own`), its exams with "New exam"
 * (docs/04 §11.33), and its requests: **Ask to end the class** and, on each upcoming session,
 * **Reschedule** / **Cancel** requests — where the branch grants
 * `changeRequest.create` and trusts the teacher. A request already waiting
 * shows instead, with **Withdraw**.
 *
 * The class is found by the same scoped lookup at each branch in view
 * (`findInBranches`, U7) and must be this teacher's own (`teacherId`) —
 * another teacher's class, or one from a branch outside the scope, is a 404
 * exactly like a foreign id. Owning the row is the authority (U9).
 */
export default async function TeacherClassPage({ params }: { params: Promise<{ id: string }> }) {
  const scope = await getTeacherScope();
  const { id } = await params;

  const hit = await findInBranches(scope.inView, async (branch) => {
    const row = await scoped(branch).classGroups.findDetailById(id);
    return row && row.teacherId === branch.user.id ? row : null;
  });
  if (!hit) notFound();
  const { ctx, found: classGroup } = hit!;

  const t = await getTranslations("TeacherClass");
  const tRequests = await getTranslations("ScheduleRequests");
  const tStatus = await getTranslations("Sessions.status");
  const tDays = await getTranslations("Classes");
  const locale = await getLocale();
  const dayNames = tDays.raw("dayNames") as string[];
  const canRequest = ctxCan(ctx, "changeRequest.create") && requestsAllowed(ctx.membership?.isTrustedTeacher, ctx.settings);

  const zone = centreTimeZone(ctx.settings);
  const now = new Date();
  const today = todayInTimezone(zone, now);
  const todayIso = dateKey(today);
  const ended = dateKey(classGroup.endDate) < todayIso;
  // BUG5 (note 25): their own class, while it runs.
  const canAdd = ctxCan(ctx, "student.manage.own") && classGroup.active && !ended;
  const [detail, pending, grades, systems, tCommon, tMany, right] = await Promise.all([
    // The next sessions start today: the names-only reads the assistant's class page uses.
    assistantClassDetail(prisma, { centerId: ctx.center.id, teacherUserId: ctx.user.id, classGroupId: classGroup.id, floor: today }),
    canRequest ? pendingScheduleRequestsFor(prisma, { centerId: ctx.center.id, teacherUserId: ctx.user.id }) : [],
    canAdd ? scoped(ctx).grades.list() : [],
    canAdd ? scoped(ctx).educationSystems.list() : [],
    getTranslations("Settings.common"),
    getTranslations("BringMany"),
    // ADD6: may they bring private students here, now?
    canAdd ? bringRight(prisma, { centerId: ctx.center.id, teacherUserId: ctx.user.id }) : null,
  ]);
  const ownPhones = await ownPhonesOf(prisma, { teacherUserId: ctx.user.id }, { centerId: ctx.center.id, studentProfileIds: (detail?.roster ?? []).map((student) => student.id) });
  const sessions = (detail?.sessions ?? []).slice(0, SHOWN_SESSIONS);
  const roster = (detail?.roster ?? []).map((student) => ({ id: student.id, name: displayName(student, locale) })).sort((a, b) => a.name.localeCompare(b.name));
  const pendingBySession = new Map(pending.filter((row) => row.target.sessionId).map((row) => [row.target.sessionId!, row]));
  const pendingEnd = pending.find((row) => row.type === "END_CLASS" && row.target.classGroupId === classGroup.id);
  const className = sessionDisplayName(locale, { classGroup });
  const newStudent = newStudentOptions(grades, systems, { inactive: tCommon("inactive"), none: tCommon("none") });

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={className}
        description={showsBranches(scope) ? branchName(ctx.center, locale) : undefined}
        back={{ href: ROUTES.teacherClasses, label: t("backToClasses") }}
        meta={classGroup.active ? (ended ? <Badge variant="neutral">{t("ended")}</Badge> : null) : <Badge variant="neutral">{t("inactive")}</Badge>}
        action={
          canRequest && classGroup.active && !ended && !pendingEnd ? (
            <ScheduleRequestDialog
              target={{ kind: "endClass", classGroupId: classGroup.id, endDateLabel: formatDay(classGroup.endDate, locale) }}
              centerId={ctx.center.id}
              todayIso={todayIso}
              context={className}
              action={fileScheduleRequestAction}
            />
          ) : undefined
        }
      />

      {pendingEnd ? (
        <Card>
          <CardContent className="flex flex-col gap-3 pt-6 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0 text-sm">
              <p className="flex flex-wrap items-center gap-2 font-medium text-text-primary">
                <Badge variant="warning">{tRequests("waiting")}</Badge>
                {tRequests("endPendingLine", { date: formatDay(new Date(`${readEndClassRequest(pendingEnd.payload).lastDate}T00:00:00.000Z`), locale) })}
              </p>
              <p className="mt-1 text-xs text-text-secondary">{tRequests("branchDecides")}</p>
            </div>
            <WithdrawRequestButton id={pendingEnd.id} centerId={ctx.center.id} action={withdrawRequestAction} />
          </CardContent>
        </Card>
      ) : null}

      <div className="grid gap-6 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] xl:items-start">
        <div className="flex min-w-0 flex-col gap-6">
          <Card>
            <CardHeader>
              <CardTitle as="h2">{t("nextSessions")}</CardTitle>
              <CardDescription>{canRequest ? t("nextSessionsHintRequest") : t("nextSessionsHint")}</CardDescription>
            </CardHeader>
            <CardContent>
              {sessions.length === 0 ? (
                <EmptyState compact icon={<CalendarDays />} title={t("noNextSessions")} />
              ) : (
                <ul className="flex flex-col gap-2">
                  {sessions.map((session) => {
                    const display = deriveSessionDisplayStatus(session, now, zone);
                    const open = display === "SCHEDULED" || display === "LIVE";
                    const waiting = pendingBySession.get(session.id);
                    const slot = `${formatDay(session.date, locale)} · ${formatTimeRange(session.startTime, session.endTime, locale)}`;
                    return (
                      <li key={session.id} className="flex flex-col gap-3 rounded-xl border border-border p-3 md:flex-row md:items-center md:justify-between">
                        <div className="min-w-0 text-sm md:w-40 md:shrink-0">
                          <Link
                            href={ROUTES.teacherSession(session.id)}
                            className="font-medium text-text-primary underline-offset-4 hover:underline focus-ring"
                          >
                            {formatDay(session.date, locale)}
                          </Link>
                          <p className="text-xs text-text-muted" dir="ltr">
                            {formatTimeRange(session.startTime, session.endTime, locale)}
                          </p>
                          {waiting ? (
                            <p className="mt-1 text-xs text-text-secondary">
                              {waiting.type === "RESCHEDULE_SESSION"
                                ? tRequests("reschedulePendingLine", {
                                    slot: (() => {
                                      const next = readRescheduleRequest(waiting.payload);
                                      return `${formatDay(new Date(`${next.date}T00:00:00.000Z`), locale)} · ${formatTimeRange(next.startTime, next.endTime, locale)}`;
                                    })(),
                                  })
                                : tRequests("cancelPendingLine")}
                            </p>
                          ) : null}
                        </div>
                        {/* Z17 (D-Z17): the actions take the rest of the row and wrap — as `shrink-0` they crushed the date into a column and pushed the last button past the card's edge (the assistant's four verbs at 1440). */}
                        <div className="grid min-w-0 grid-cols-2 gap-2 max-sm:[&>[data-slot=badge]]:col-span-2 sm:flex sm:flex-wrap sm:items-center md:flex-1 md:justify-end">
                          {waiting ? (
                            <>
                              <Badge variant="warning">
                                {tRequests(waiting.status === "AWAITING_TEACHER" ? "waitingForYou" : "waiting")}
                              </Badge>
                              {/* AA14 (U4): the branch offered something else — the answer is on Approvals. */}
                              {waiting.status === "AWAITING_TEACHER" ? (
                                <LinkButton href={ROUTES.teacherApprovals} variant="outline">
                                  {tRequests("seeOffer")}
                                </LinkButton>
                              ) : null}
                              <WithdrawRequestButton id={waiting.id} centerId={ctx.center.id} action={withdrawRequestAction} />
                            </>
                          ) : (
                            <Badge variant={STATUS_BADGE[display]}>{tStatus(display)}</Badge>
                          )}
                          {canRequest && open && !waiting && !session.closedAt ? (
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
                                centerId={ctx.center.id}
                                todayIso={todayIso}
                                context={`${className} — ${slot}`}
                                action={fileScheduleRequestAction}
                              />
                              <ScheduleRequestDialog
                                compact
                                target={{ kind: "cancel", sessionId: session.id }}
                                centerId={ctx.center.id}
                                todayIso={todayIso}
                                context={`${className} — ${slot}`}
                                action={fileScheduleRequestAction}
                              />
                            </>
                          ) : null}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </CardContent>
          </Card>
          <LinkedAssessments ctx={ctx} kind="class" classGroupId={classGroup.id} canCreate={classGroup.active} />
        </div>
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
              <CardTitle as="h2">{t("rosterTitle", { count: formatNumber(roster.length, locale) })}</CardTitle>
              <CardDescription>{t("rosterHint")}</CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
              {canAdd ? (
                <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
                  <AddOwnStudent
                    centerId={ctx.center.id}
                    place={{ kind: "class", id: classGroup.id }}
                    grades={newStudent.grades}
                    systems={newStudent.systems}
                    study={{ gradeId: classGroup.gradeId, educationSystemId: classGroup.educationSystemId }}
                    bring={right?.state ?? "off"}
                  />
                  {right?.state === "on" ? (
                    <LinkButton href={ROUTES.teacherBringStudents({ kind: "class", id: classGroup.id })} variant="outline">
                      {tMany("openClass")}
                    </LinkButton>
                  ) : null}
                </div>
              ) : null}
              {roster.length === 0 ? (
                <EmptyState compact icon={<Users />} title={t("rosterEmpty")} />
              ) : (
                <ul className="flex flex-col divide-y divide-border">
                  {roster.map((student) => (
                    <li key={student.id} className="flex flex-wrap items-center justify-between gap-x-3">
                      <Link
                        href={ROUTES.teacherStudent(student.id)}
                        className="flex min-h-11 min-w-0 items-center gap-2 rounded-sm text-sm text-text-primary underline-offset-4 hover:underline focus-ring"
                      >
                        <span dir="auto" className="min-w-0 break-words">
                          {student.name}
                        </span>
                      </Link>
                      <span className="inline-flex items-center gap-1">
                        <OwnPhone phone={ownPhones.get(student.id)?.phone} />
                        <OwnContactButton own={ownPhones.get(student.id)} studentProfileId={student.id} name={student.name} place={{ kind: "class", classGroupId: classGroup.id }} />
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
