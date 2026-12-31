import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Printer } from "lucide-react";
import { getLocale, getTranslations } from "next-intl/server";

import {
  AddSlotForm,
  ClassActiveControl,
  DeleteClassButton,
  RemoveSlotButton,
} from "@/components/teacher/workspaces/workspace-class-controls";
import { LinkedAssessments } from "@/app/[locale]/(teacher)/teacher/assessments/linked-assessments";
import { WorkspaceClassButton } from "@/components/teacher/workspaces/workspace-class-dialog";
import { NewWorkspaceSessionButton } from "@/components/teacher/workspaces/workspace-session-controls";
import { WorkspaceSessions } from "@/components/teacher/workspaces/workspace-session-list";
import { LinkedBadge } from "@/components/teacher/workspaces/linked-badge";
import { EnrolStudentForm, RemoveEnrollmentButton } from "@/components/teacher/workspaces/workspace-student-controls";
import { workspaceCatalogPicker, workspaceClassLabel } from "@/components/teacher/workspaces/labels";
import { BackLink } from "@/components/shared/back-link";
import { RowActions } from "@/components/shared/action-bar";
import { DetailRow } from "@/components/shared/field";
import { LinkButton } from "@/components/shared/link-button";
import { PageSection } from "@/components/shared/page-section";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { getWorkspaceContext, workspaceOffersWrites } from "@/lib/auth/workspace-context";
import { listCatalogEducationSystems, listCatalogGrades, listCatalogSubjects } from "@/lib/db/catalog";
import { prisma } from "@/lib/db/client";
import { teacherPortalHistoryFloor } from "@/lib/db/teacher-portal";
import { workspaceClass } from "@/lib/db/workspaces";
import { workspaceSessionList } from "@/lib/db/workspace-session-list";
import { workspaceClassRoster } from "@/lib/db/workspace-students";
import { activeJoinLinks } from "@/lib/db/workspace-join-links";
import { WorkspaceJoinLinkCard } from "@/components/teacher/workspaces/workspace-join-link-card";
import { catalogLabel } from "@/lib/catalog";
import { formatDayRange, formatMoney, formatNumber, formatTimeRange } from "@/lib/format";
import { Link } from "@/lib/i18n/navigation";
import { piastresToInputValue } from "@/lib/money";
import { ROUTES } from "@/lib/routes";
import { DEFAULT_CENTER_VISIBILITY_DAYS } from "@/lib/db/visibility";
import { centreTimeZone, dateKey, earliestBackdate, todayInTimezone } from "@/lib/scheduling";
import { displayName } from "@/lib/person-name";
import { CLASS_SESSIONS_AROUND } from "@/lib/validation/session-list";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Workspaces.classes");
  return { title: t("classTitle") };
}

/**
 * One workspace class (W8a, D-W38 item 7): its facts, Edit (period, price,
 * late threshold, catalogue), its weekly slots, deactivate / reactivate and
 * delete — each the class engine's own rule — and its sessions with the
 * session verbs. The class id is looked up inside this workspace only, so an
 * id from anywhere else is not-found.
 *
 * W8b (D-W39 item 11): its Students — the ACTIVE roster with Linked / Not
 * linked, Enrol (one of the workspace's own profiles; no approval, no seat
 * cap) and Remove, both offered only while the workspace takes writes.
 *
 * BUG8 (note 36, D-BUG8-7, -8): its sessions are the last finished one and the
 * next 3, or the ones between two days; the registration link stands above
 * the Students it brings.
 */
export default async function WorkspaceClassPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string; classId: string }>;
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const [{ id, classId }, query] = await Promise.all([params, searchParams]);
  const ctx = await getWorkspaceContext(id);
  if (!ctx) notFound();
  const timeZone = centreTimeZone(ctx.settings);
  const today = todayInTimezone(timeZone);
  const row = await workspaceClass(prisma, ctx.center.id, classId, today);
  if (!row) notFound();

  const [t, tReport, tClasses, tFields, tSchedule, tCommon, tRoster, locale] = await Promise.all([
    getTranslations("Workspaces.classes"),
    getTranslations("StudentReport"),
    getTranslations("Classes"),
    getTranslations("Classes.fields"),
    getTranslations("Classes.schedule"),
    getTranslations("Settings.common"),
    getTranslations("WorkspaceStudents.roster"),
    getLocale(),
  ]);
  const writable = workspaceOffersWrites(ctx);
  const floor = teacherPortalHistoryFloor(ctx);
  const [sessions, roster, systems, grades, subjects, joinLinks] = await Promise.all([
    workspaceSessionList(prisma, ctx.center.id, { query, size: CLASS_SESSIONS_AROUND, floor, timeZone, classId: row.id }),
    workspaceClassRoster(prisma, ctx.center.id, row.id),
    writable ? listCatalogEducationSystems(prisma, false) : Promise.resolve([]),
    writable ? listCatalogGrades(prisma, false) : Promise.resolve([]),
    writable ? listCatalogSubjects(prisma, false) : Promise.resolve([]),
    // AA10 (T33): the class's registration links that still work.
    activeJoinLinks(prisma, ctx.center.id, { classGroupId: row.id }),
  ]);
  // A link can be made while the class runs (the server re-checks).
  const canShareLink = writable && row.active && row.endDate.getTime() >= today.getTime();
  const dayNames = tClasses.raw("dayNames") as string[];
  const catalog = workspaceCatalogPicker(
    locale,
    {
      systems: systems.filter((entry) => entry.active || entry.id === row.educationSystemId),
      grades: grades.filter((entry) => entry.active || entry.id === row.gradeId),
      subjects: subjects.filter((entry) => entry.active || entry.id === row.subjectId),
    },
    (name) => `${name} · ${tCommon("inactive")}`,
    row,
  );
  const label = workspaceClassLabel(locale, row, t("untitled"));

  return (
    <div className="flex flex-col gap-6">
      <BackLink href={ROUTES.teacherWorkspace(ctx.center.id)} label={t("back")} />
      <Card>
        <CardContent className="flex flex-col gap-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div className="flex min-w-0 flex-col gap-2">
              <h2 className="break-words text-lg font-semibold text-text-primary">{label}</h2>
              <Badge variant={row.active ? "success" : "neutral"} className="w-fit">
                {row.active ? t("active") : t("inactive")}
              </Badge>
            </div>
            {writable ? (
              <RowActions className="sm:justify-end">
                <WorkspaceClassButton
                  workspaceId={ctx.center.id}
                  catalog={catalog}
                  noneLabel={tCommon("none")}
                  defaults={{
                    classId: row.id,
                    educationSystemId: row.educationSystemId ?? "",
                    gradeId: row.gradeId ?? "",
                    subjectId: row.subjectId ?? "",
                    price: piastresToInputValue(row.price),
                    lateThresholdMinutes: String(row.lateThresholdMinutes),
                    startDate: dateKey(row.startDate),
                    endDate: dateKey(row.endDate),
                  }}
                />
                <ClassActiveControl workspaceId={ctx.center.id} classId={row.id} active={row.active} />
                <DeleteClassButton workspaceId={ctx.center.id} classId={row.id} />
              </RowActions>
            ) : null}
          </div>
          <dl className="grid gap-3 sm:grid-cols-2">
            <DetailRow label={tFields("educationSystem")} value={row.educationSystem ? catalogLabel(locale, row.educationSystem) : tCommon("none")} />
            <DetailRow label={t("period")} value={formatDayRange(row.startDate, row.endDate, locale)} />
            <DetailRow label={tFields("price")} value={formatMoney(row.price, locale)} />
            <DetailRow label={tFields("lateThreshold")} value={formatNumber(row.lateThresholdMinutes, locale)} />
          </dl>
          <p className="text-xs text-text-secondary">{t("cutNote")}</p>
        </CardContent>
      </Card>

      <PageSection title={tSchedule("title")} description={t("slotsDescription")}>
        <div className="flex flex-col gap-4">
          {row.schedules.length === 0 ? (
            <p className="text-sm text-text-secondary">{tSchedule("empty")}</p>
          ) : (
            <ul className="flex flex-col gap-2">
              {row.schedules.map((slot) => {
                const text = `${dayNames[slot.dayOfWeek] ?? ""} · ${formatTimeRange(slot.startTime, slot.endTime, locale)}`;
                return (
                  <li key={slot.id} className="flex min-h-11 items-center justify-between gap-3 rounded-lg border border-border px-3">
                    <span className="text-sm text-text-primary">{text}</span>
                    {writable ? <RemoveSlotButton workspaceId={ctx.center.id} scheduleId={slot.id} label={tSchedule("remove")} /> : null}
                  </li>
                );
              })}
            </ul>
          )}
          {writable ? <AddSlotForm workspaceId={ctx.center.id} classId={row.id} /> : null}
        </div>
      </PageSection>

      {/* AA10 (T33, D-AA10-5): a registration link to this class — enroll, or one session. BUG8: above the students it brings. */}
      {canShareLink || joinLinks.length > 0 ? (
        <PageSection title={t("joinLinkTitle")}>
          <Card>
            <CardContent>
              <WorkspaceJoinLinkCard
                workspaceId={ctx.center.id}
                target={{ classId: row.id }}
                links={joinLinks.map((link) => ({ id: link.id, createdAt: link.createdAt.toISOString(), expiresAt: link.expiresAt.toISOString() }))}
                canShare={canShareLink}
                timeZone={timeZone}
              />
            </CardContent>
          </Card>
        </PageSection>
      ) : null}

      <PageSection
        title={tRoster("title")}
        description={tRoster("description", { count: roster.roster.length })}
        action={
          // ADD4 (D-ADD4-6): a page for each student's parent. It reads, so it stays without premium.
          roster.roster.length > 0 ? (
            <LinkButton href={ROUTES.teacherWorkspaceClassReport(ctx.center.id, row.id)} prefetch={false}>
              <Printer className="size-4" aria-hidden />
              {tReport("classOpen")}
            </LinkButton>
          ) : undefined
        }
      >
        <div className="flex flex-col gap-4">
          {roster.roster.length === 0 ? (
            <p className="text-sm text-text-secondary">{tRoster("empty")}</p>
          ) : (
            <ul className="flex flex-col gap-2">
              {roster.roster.map(({ enrollmentId, student }) => (
                <li key={enrollmentId} className="flex min-h-11 items-center justify-between gap-3 rounded-lg border border-border px-3 py-2">
                  <Link href={ROUTES.teacherWorkspaceStudent(ctx.center.id, student.id)} className="min-w-0 py-1 text-sm break-words text-brand hover:underline">
                    {displayName(student, locale)}
                  </Link>
                  <span className="flex shrink-0 items-center gap-2">
                    <LinkedBadge linked={student.linked} />
                    {writable ? (
                      <RemoveEnrollmentButton
                        workspaceId={ctx.center.id}
                        classId={row.id}
                        enrollmentId={enrollmentId}
                        studentName={displayName(student, locale)}
                      />
                    ) : null}
                  </span>
                </li>
              ))}
            </ul>
          )}
          {writable && row.active ? (
            <EnrolStudentForm
              workspaceId={ctx.center.id}
              classId={row.id}
              students={roster.enrollable.map((student) => ({ id: student.id, label: displayName(student, locale) }))}
            />
          ) : null}
        </div>
      </PageSection>

      <PageSection
        title={t("sessionsTitle")}
        description={t("sessionsHint", { count: row._count.sessions })}
        action={
          writable && row.active ? (
            <NewWorkspaceSessionButton
              workspaceId={ctx.center.id}
              classes={[{ id: row.id, label }]}
              catalog={catalog}
              noneLabel={tCommon("none")}
              todayIso={dateKey(today)}
              earliestIso={dateKey(earliestBackdate(today, ctx.settings?.centerDataVisibilityDays ?? DEFAULT_CENTER_VISIBILITY_DAYS))}
              defaultClassId={row.id}
            />
          ) : undefined
        }
      >
        <WorkspaceSessions
          workspaceId={ctx.center.id}
          list={sessions}
          basePath={ROUTES.teacherWorkspaceClass(ctx.center.id, row.id)}
          floor={floor}
          todayIso={dateKey(today)}
          writable={writable}
        />
      </PageSection>

      {/* W9 (D-W42 item 7): the class's exams, as on a branch class page; none created while read-only. */}
      <LinkedAssessments ctx={ctx} kind="class" classGroupId={row.id} canCreate={writable && row.active} />
    </div>
  );
}
