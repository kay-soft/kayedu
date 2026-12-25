import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ClipboardList } from "lucide-react";
import { getLocale, getTranslations } from "next-intl/server";

import { assistantWithdrawRequestAction } from "@/app/[locale]/(assistant)/assistant/[teacherId]/requests/actions";
import { ClassRequestForm } from "@/app/[locale]/(teacher)/teacher/classes/class-request-form";
import { WithdrawRequestButton } from "@/components/teacher/withdraw-request-button";
import { scheduleRequestTargets } from "@/lib/db/schedule-requests";
import { summarizeScheduleRequest } from "@/lib/schedule-request-view";
import { SessionRequestForm } from "@/app/[locale]/(teacher)/teacher/sessions/session-request-form";
import { EmptyState } from "@/components/shared/empty-state";
import { PageHeader } from "@/components/shared/page-header";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { getAssistantScope, scopeBranches } from "@/lib/auth/assistant-context";
import { buildCatalogPicker } from "@/lib/catalog-picker";
import { listTeacherRequestsAt } from "@/lib/db/assistant-requests";
import { prisma } from "@/lib/db/client";
import { scoped } from "@/lib/db/scoped";
import { formatDate, formatDay, formatMoney, formatTimeRange } from "@/lib/format";
import { isScheduleRequestType, readClassRequest, readSessionRequest, scheduleRequestTarget } from "@/lib/teacher-requests";
import { REQUEST_STATUS_BADGE, requestStatusKey } from "@/lib/request-offers";
import { branchRequestExtras } from "@/lib/teacher-request-options";
import { classDisplayName } from "@/lib/session-label";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Assistants.work.requests");
  return { title: t("title") };
}

/**
 * Requests for the teacher, by their assistant (W7b, D-W37 item 5; docs/04
 * §11.36) — `requests.manage`, only at branches where the teacher may request
 * (their `changeRequest.create` cell and trusted flag) and that allow
 * assistants: the teacher's own "Request new session" and "Request a new
 * class" forms, filed as the teacher's, then every request of the teacher's
 * there with its status, within the assistant's window. Approving and
 * declining are the centre's. Y10 (D-Y10): the list also shows the teacher's
 * schedule requests (reschedule, cancel, end a class — filed from the class
 * page), and a pending request can be **withdrawn** (backlog 51 delivered).
 * AA14 (U4): one the branch changed reads "Waiting for the teacher" — only the
 * teacher answers it.
 */
export default async function AssistantRequestsPage({ params }: { params: Promise<{ teacherId: string }> }) {
  const { teacherId } = await params;
  const scope = await getAssistantScope(teacherId);
  if (!scope) notFound();
  const branches = scopeBranches(scope, "requests.manage");
  if (branches.length === 0) notFound();

  const t = await getTranslations("Assistants.work.requests");
  const tClasses = await getTranslations("TeacherClasses");
  const tSessions = await getTranslations("TeacherSessions");
  const tCommon = await getTranslations("Settings.common");
  const tDays = await getTranslations("Classes");
  const tRequests = await getTranslations("ScheduleRequests");
  const locale = await getLocale();
  const dayNames = tDays.raw("dayNames") as string[];
  const several = branches.length > 1;

  const perBranch = await Promise.all(
    branches.map(async (branch) => {
      const db = scoped(branch.ctx);
      const [systems, subjects, grades, classes, requests] = await Promise.all([
        db.educationSystems.list(),
        db.subjects.list(),
        db.grades.list(),
        db.classGroups.list({ teacherId, active: true }),
        listTeacherRequestsAt(prisma, { centerId: branch.centerId, teacherUserId: teacherId, floor: branch.floor }),
      ]);
      const extras = await branchRequestExtras(branch.centerId);
      // Y10: the sessions and classes the schedule requests name — this branch's own rows.
      const ids = { sessionIds: [] as string[], classGroupIds: [] as string[] };
      for (const request of requests) {
        if (!isScheduleRequestType(request.type)) continue;
        const target = scheduleRequestTarget(request.type, request.payload);
        if (target.sessionId) ids.sessionIds.push(target.sessionId);
        if (target.classGroupId) ids.classGroupIds.push(target.classGroupId);
      }
      const targets = await scheduleRequestTargets(prisma, branch.centerId, ids);
      return {
        targets,
        branch,
        catalog: buildCatalogPicker({ systems, grades, subjects }, (name) => `${name} · ${tCommon("inactive")}`),
        subjectNameById: new Map(subjects.map((subject) => [subject.id, subject.name])),
        gradeNameById: new Map(grades.map((grade) => [grade.id, grade.name])),
        systemNameById: new Map(systems.map((system) => [system.id, system.name])),
        classes: classes.map((classGroup) => ({
          value: classGroup.id,
          label: classDisplayName(locale, classGroup, tCommon("none")),
          price: formatMoney(classGroup.price, locale),
        })),
        requests,
        extras,
      };
    }),
  );
  const classLabelById = new Map(perBranch.flatMap((entry) => entry.classes.map((option) => [option.value, option.label] as const)));
  const requests = perBranch
    .flatMap((entry) => entry.requests.map((request) => ({ request, entry })))
    .sort((a, b) => b.request.createdAt.getTime() - a.request.createdAt.getTime());

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={t("title")} description={t("subtitle", { teacher: scope.link.teacherName })} />

      {/* UI1: the short form and the teacher's requests share one column, so the long form leaves no hole beside it. */}
      <div className="grid gap-6 lg:grid-cols-2 lg:grid-rows-[auto_1fr] lg:items-start">
        <Card>
          <CardHeader>
            <CardTitle as="h2">{tSessions("request.title")}</CardTitle>
            <CardDescription>{tSessions("request.description")}</CardDescription>
          </CardHeader>
          <CardContent>
            <SessionRequestForm
              teacherId={teacherId}
              branches={perBranch.map((entry) => ({
                id: entry.branch.centerId,
                name: entry.branch.centerName,
                member: true,
                classes: entry.classes,
                catalog: entry.catalog,
                todayIso: entry.extras.todayIso,
              }))}
            />
          </CardContent>
        </Card>
        <Card className="lg:col-start-2 lg:row-span-2 lg:row-start-1">
          <CardHeader>
            <CardTitle as="h2">{tClasses("request.title")}</CardTitle>
            <CardDescription>{tClasses("request.description")}</CardDescription>
          </CardHeader>
          <CardContent>
            <ClassRequestForm
              teacherId={teacherId}
              branches={perBranch.map((entry) => ({
                id: entry.branch.centerId,
                name: entry.branch.centerName,
                member: true,
                catalog: entry.catalog,
                terms: entry.extras.terms,
                todayIso: entry.extras.todayIso,
              }))}
            />
          </CardContent>
        </Card>

      <Card>
        <CardHeader>
          <CardTitle as="h2">{t("listTitle")}</CardTitle>
          <CardDescription>{t("listHint")}</CardDescription>
        </CardHeader>
        <CardContent>
          {requests.length === 0 ? (
            <EmptyState icon={<ClipboardList />} title={t("empty")} />
          ) : (
            <ul className="flex flex-col gap-2">
              {requests.map(({ request, entry }) => {
                // Y9: the one payload reader — a pre-Y9 request still reads.
                const session = request.type === "NEW_SESSION" ? readSessionRequest(request.payload) : null;
                const klass = request.type === "NEW_CLASS" ? readClassRequest(request.payload) : null;
                const schedule = isScheduleRequestType(request.type)
                  ? summarizeScheduleRequest(locale, { type: request.type, payload: request.payload }, entry.targets)
                  : null;
                const headline = schedule
                  ? schedule.target ?? tRequests("targetGone")
                  : session
                  ? (session.classGroupId ? classLabelById.get(session.classGroupId) : session.title) ?? tCommon("none")
                  : [
                      klass?.subjectId ? entry.subjectNameById.get(klass.subjectId) : undefined,
                      klass?.gradeId ? entry.gradeNameById.get(klass.gradeId) : undefined,
                      klass?.educationSystemId ? entry.systemNameById.get(klass.educationSystemId) : undefined,
                    ]
                      .filter(Boolean)
                      .join(" · ") || tCommon("none");
                const times = session
                  ? [{ key: "session", when: session.date ? formatDay(new Date(`${session.date}T00:00:00.000Z`), locale) : null, start: session.startTime, end: session.endTime }]
                  : (klass?.slots ?? []).map((slot) => ({ key: `${slot.dayOfWeek}-${slot.startTime}`, when: dayNames[slot.dayOfWeek], start: slot.startTime, end: slot.endTime }));
                const status = requestStatusKey(request);
                return (
                  <li
                    key={request.id}
                    className="flex flex-col gap-2 rounded-xl border border-border p-3 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0">
                      <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-text-primary">
                        <span>{headline}</span>
                        <Badge variant="neutral">{tRequests(`type.${request.type}`)}</Badge>
                        {request.viaAssistant ? <Badge variant="neutral">{t("viaAssistant")}</Badge> : null}
                      </p>
                      <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-text-muted">
                        {several ? <span className="font-medium text-text-secondary">{entry.branch.centerName}</span> : null}
                        {times.map((slot) => (
                          <span key={slot.key}>
                            {slot.when ? `${slot.when} ` : null}
                            <span dir="ltr">{formatTimeRange(slot.start, slot.end, locale)}</span>
                          </span>
                        ))}
                        {schedule?.current ? <span>{schedule.current}</span> : null}
                        {schedule?.proposed ? <span>{tRequests("proposedLine", { slot: schedule.proposed })}</span> : null}
                        {schedule?.lastDate ? <span>{tRequests("lastDateLine", { date: schedule.lastDate })}</span> : null}
                        <span>{t("filedOn", { date: formatDate(request.createdAt, locale) })}</span>
                      </p>
                      {schedule?.reason ? <p className="mt-1 text-xs text-text-secondary">{schedule.reason}</p> : null}
                    </div>
                    <div className="flex shrink-0 flex-col items-stretch gap-2 sm:flex-row sm:items-center">
                      <Badge variant={REQUEST_STATUS_BADGE[status]}>
                        {status === "AWAITING_TEACHER" ? t("waitingForTeacher") : tClasses(`status.${status}`)}
                      </Badge>
                      {status === "PENDING" || status === "AWAITING_TEACHER" ? (
                        <WithdrawRequestButton
                          id={request.id}
                          centerId={entry.branch.centerId}
                          teacherId={teacherId}
                          action={assistantWithdrawRequestAction}
                        />
                      ) : null}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </CardContent>
      </Card>
      </div>
    </div>
  );
}
