import { FileQuestion, Users } from "lucide-react";
import { getLocale, getTranslations } from "next-intl/server";

import { childPlaces } from "@/app/[locale]/(parent)/parent/child-places";
import { ChildHeading, selectedChild } from "@/app/[locale]/(parent)/parent/child-heading";
import { EmptyState } from "@/components/shared/empty-state";
import { LinkButton } from "@/components/shared/link-button";
import { PageHeader } from "@/components/shared/page-header";
import { ScoreDisplay } from "@/components/shared/score-display";
import { NotebookSection, type NotebookRow } from "@/components/student/notebook-homework";
import { RequiredToEnter } from "@/components/student/required-to-enter";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { requireParentUser } from "@/lib/auth/tenant";
import {
  CHILD_STATUS_BADGE,
  STUDENT_STATE_ORDER,
  childAssessmentStatus,
  listStudentAssessments,
  type StudentAssessmentListItem,
} from "@/lib/db/assessment-attempts";
import { prisma } from "@/lib/db/client";
import { notebookOf, studentNotebook } from "@/lib/db/notebook-homework";
import { workspaceTeacherNames } from "@/lib/db/notifications";
import { requiredForItems } from "@/lib/db/required-entry";
import { formatDateTime } from "@/lib/format";
import { Link } from "@/lib/i18n/navigation";
import { ROUTES } from "@/lib/routes";
import { sessionDisplayName } from "@/lib/session-label";

/**
 * Homework & exams for the selected child (AA12, T50 — re-decides D-W11 for
 * parents; docs/04 §11.34). Every published assessment of the child's classes
 * at each of their branches and workspaces — the **child's own list**
 * (`listStudentAssessments`, through the child's profile at each place), so it
 * holds exactly what the child sees: type, title, class, the window or
 * deadline, the child's status, and a score only when the child is shown one.
 * Read-only: no Start, no action, no form. `?session=` narrows to one session's
 * homework (the schedule's link). The child comes from the parent's own options
 * (`selectedChild`), never from the URL on trust.
 */
export default async function ParentAssessmentsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const session = await requireParentUser();
  const params = await searchParams;
  const t = await getTranslations("ParentAssessments");
  const tStudent = await getTranslations("StudentAssessments");
  const tPrivate = await getTranslations("WorkspaceStudents.student");
  const locale = await getLocale();
  const now = new Date();

  const selected = selectedChild(session.children, params.child);
  if (!selected) {
    return (
      <div className="flex flex-col gap-6">
        <PageHeader title={t("title")} description={t("subtitle")} />
        <EmptyState icon={<Users />} tone="info" title={t("noChild")} />
      </div>
    );
  }

  const places = await childPlaces(session.children, selected);
  const workspaceIds = places.filter((place) => place.option.workspace).map((place) => place.option.centerId);
  const teachers = workspaceIds.length > 0 ? await workspaceTeacherNames(prisma, workspaceIds, locale) : new Map<string, string>();
  const sessionFilter = params.session?.trim() || null;
  const perPlace = await Promise.all(
    places.map(async (place) => {
      const items = (await listStudentAssessments(prisma, place.student, now)).filter((item) => !sessionFilter || item.sessionId === sessionFilter);
      // ADD5 (D-ADD5-10): which of them a session needs — asked only when one carries the switch.
      return { place, items, required: await requiredForItems(prisma, place.student, items, now) };
    }),
  );
  // ADD1 (D-ADD1-8): the child's notebook homework and own tick, at the places open to this parent (GO3B).
  const notebook = (
    await Promise.all(
      places.map(async ({ option, student }) => {
        const items = await studentNotebook(prisma, option.centerId, student.studentProfileId, { now, part: option.onlyTeachers });
        return (sessionFilter ? notebookOf(items, sessionFilter) : items).map(
          (item): NotebookRow => ({ ...item, place: option.centerName, privateLabel: option.workspace ? tPrivate("privateClass") : null }),
        );
      }),
    )
  )
    .flat()
    .sort((a, b) => b.date.getTime() - a.date.getTime() || b.startTime.localeCompare(a.startTime));
  const total = perPlace.reduce((sum, entry) => sum + entry.items.length, 0);

  const timeLine = (item: StudentAssessmentListItem, zone: string): string => {
    const shownZone = item.timeZone ?? zone;
    if (item.type === "HOMEWORK") return item.deadline ? tStudent("dueOn", { date: formatDateTime(item.deadline, locale, shownZone) }) : "";
    if (!item.windowStart || !item.windowEnd) return "";
    return tStudent("windowLine", {
      start: formatDateTime(item.windowStart, locale, shownZone),
      end: formatDateTime(item.windowEnd, locale, shownZone),
    });
  };
  const childQuery = `child=${encodeURIComponent(selected.studentProfileId)}`;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={t("title")} description={t("subtitle")} />
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <ChildHeading options={session.children} selected={selected} perChild />
        {sessionFilter ? (
          <LinkButton href={`${ROUTES.parentAssessments}?${childQuery}`} variant="ghost" className="w-full sm:w-fit">
            {t("allOfThem")}
          </LinkButton>
        ) : null}
      </div>
      {sessionFilter ? <p className="text-sm text-text-secondary">{t("sessionOnly")}</p> : null}

      <NotebookSection rows={notebook} reader="parent" />
      {total === 0 && notebook.length > 0 ? null : total === 0 ? (
        <Card>
          <CardContent>
            <EmptyState icon={<FileQuestion />} title={sessionFilter ? t("emptySession") : t("empty")} description={sessionFilter ? undefined : t("emptyHint")} />
          </CardContent>
        </Card>
      ) : (
        STUDENT_STATE_ORDER.map((state) => {
          const rows = perPlace.flatMap(({ place, items, required }) =>
            items.filter((item) => item.state === state).map((item) => ({ place, item, neededFor: required.get(item.id) })),
          );
          if (rows.length === 0) return null;
          return (
            <Card key={state}>
              <CardHeader>
                <CardTitle>{tStudent(`state.${state}`)}</CardTitle>
              </CardHeader>
              <CardContent>
                <ul className="flex flex-col gap-2" data-child-assessments>
                  {rows.map(({ place, item, neededFor }) => {
                    const status = childAssessmentStatus(item);
                    const teacher = place.option.workspace ? (teachers.get(place.option.centerId) ?? null) : null;
                    return (
                      <li key={item.id}>
                        <Link
                          href={`${ROUTES.parentAssessment(item.id)}?${childQuery}`}
                          className="flex min-h-11 flex-col gap-1 rounded-xl border border-border p-3 hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                        >
                          <span className="flex flex-wrap items-center justify-between gap-2">
                            <span dir="auto" className="min-w-0 break-words font-medium text-text-primary">
                              {item.title}
                            </span>
                            <Badge variant={CHILD_STATUS_BADGE[status]} data-child-status={status}>
                              {t(`status.${status}`)}
                            </Badge>
                          </span>
                          <span className="text-sm text-text-secondary">
                            {tStudent(`type.${item.type}`)} · {sessionDisplayName(locale, item.about)}
                          </span>
                          <span className="flex flex-wrap items-center gap-2 text-xs text-text-muted">
                            <span dir="auto">{place.option.centerName}</span>
                            {teacher !== null ? <span dir="auto">{teacher}</span> : null}
                            {place.option.workspace ? <Badge variant="neutral">{tPrivate("privateClass")}</Badge> : null}
                          </span>
                          <span className="text-xs text-text-muted">{timeLine(item, place.zone)}</span>
                          <RequiredToEnter session={neededFor} timeZone={place.zone} now={now} />
                          {item.score ? (
                            <ScoreDisplay score={item.score.score} maxScore={item.score.maxScore} size="sm" mode={item.score.mode} className="mt-1" />
                          ) : null}
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              </CardContent>
            </Card>
          );
        })
      )}
    </div>
  );
}
