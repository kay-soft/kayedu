import { FileQuestion } from "lucide-react";
import { getLocale, getTranslations } from "next-intl/server";

import { privateTeacherNames, studentReadPlaces } from "@/app/[locale]/(student)/student/assessments/scope";
import { EmptyState } from "@/components/shared/empty-state";
import { PageHeader } from "@/components/shared/page-header";
import { ScoreDisplay } from "@/components/shared/score-display";
import { NotebookSection, type NotebookRow } from "@/components/student/notebook-homework";
import { RequiredToEnter } from "@/components/student/required-to-enter";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { requireStudentUser } from "@/lib/auth/tenant";
import { branchName } from "@/lib/branch-name";
import {
  STUDENT_STATE_BADGE,
  STUDENT_STATE_ORDER,
  listStudentAssessments,
  type StudentAssessmentListItem,
} from "@/lib/db/assessment-attempts";
import { prisma } from "@/lib/db/client";
import { studentNotebook } from "@/lib/db/notebook-homework";
import { requiredForItems } from "@/lib/db/required-entry";
import { formatDateTime } from "@/lib/format";
import { Link } from "@/lib/i18n/navigation";
import { ROUTES } from "@/lib/routes";
import { centreTimeZone } from "@/lib/scheduling";
import { sessionDisplayName } from "@/lib/session-label";

/**
 * Exams & homework (W3a, docs/04 §11.34): every published assessment this student
 * can see, across every branch, grouped by state and then by branch. One
 * `listStudentAssessments` per profile, unioned in memory (U7, rule 1). Each row's
 * times are in its session's frozen timezone, else its branch's.
 *
 * W9 (D-W42 item 4): a linked PERSONAL workspace is one more group, headed by
 * the workspace's name and the teacher's, tagged "Private class", its times in
 * the workspace's timezone.
 */
export default async function StudentAssessmentsPage() {
  const session = await requireStudentUser();
  const t = await getTranslations("StudentAssessments");
  const tPrivate = await getTranslations("WorkspaceStudents.student");
  const locale = await getLocale();
  const now = new Date();

  const branches = await studentReadPlaces(session.user.id);
  const teachers = await privateTeacherNames(branches);
  const perBranch = await Promise.all(
    branches.map(async ({ ctx, student }) => {
      const items = await listStudentAssessments(prisma, student, now);
      return {
        centerId: ctx.center.id,
        branch: branchName(ctx.center, locale),
        teacher: teachers.get(ctx.center.id) ?? null,
        zone: centreTimeZone(ctx.settings),
        items,
        // ADD5 (D-ADD5-10): which of them a session needs — asked only when one carries the switch.
        required: await requiredForItems(prisma, student, items, now),
      };
    }),
  );
  // ADD1 (D-ADD1-8): notebook homework, in a part of its own — one read for each place.
  const notebook = (
    await Promise.all(
      branches.map(async ({ ctx, student }) =>
        (await studentNotebook(prisma, ctx.center.id, student.studentProfileId, { now })).map(
          (item): NotebookRow => ({
            ...item,
            place: branchName(ctx.center, locale),
            privateLabel: ctx.center.kind === "PERSONAL" ? tPrivate("privateClass") : null,
          }),
        ),
      ),
    )
  )
    .flat()
    .sort((a, b) => b.date.getTime() - a.date.getTime() || b.startTime.localeCompare(a.startTime));
  const total = perBranch.reduce((sum, branch) => sum + branch.items.length, 0);

  const timeLine = (item: StudentAssessmentListItem, branchZone: string): string => {
    const zone = item.timeZone ?? branchZone;
    if (item.type === "HOMEWORK") return item.deadline ? t("dueOn", { date: formatDateTime(item.deadline, locale, zone) }) : "";
    if (!item.windowStart || !item.windowEnd) return "";
    return t("windowLine", {
      start: formatDateTime(item.windowStart, locale, zone),
      end: formatDateTime(item.windowEnd, locale, zone),
    });
  };

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={t("title")} description={t("subtitle")} />
      <NotebookSection rows={notebook} reader="student" />
      {total === 0 && notebook.length > 0 ? null : total === 0 ? (
        <Card>
          <CardContent>
            <EmptyState icon={<FileQuestion />} title={t("empty")} description={t("emptyHint")} />
          </CardContent>
        </Card>
      ) : (
        STUDENT_STATE_ORDER.map((state) => {
          const groups = perBranch
            .map((branch) => ({ ...branch, items: branch.items.filter((item) => item.state === state) }))
            .filter((branch) => branch.items.length > 0);
          if (groups.length === 0) return null;
          return (
            <Card key={state}>
              <CardHeader>
                <CardTitle>{t(`state.${state}`)}</CardTitle>
              </CardHeader>
              <CardContent className="flex flex-col gap-4">
                {groups.map((group) => (
                  <section key={group.centerId} className="flex flex-col gap-2">
                    <h3 className="flex flex-wrap items-center gap-2 text-xs font-medium text-text-secondary">
                      <span dir="auto">{group.branch}</span>
                      {group.teacher !== null ? (
                        <>
                          <span dir="auto">{group.teacher}</span>
                          <Badge variant="neutral">{tPrivate("privateClass")}</Badge>
                        </>
                      ) : null}
                    </h3>
                    <ul className="flex flex-col gap-2">
                      {group.items.map((item) => (
                        <li key={item.id}>
                          <Link
                            href={ROUTES.studentAssessment(item.id)}
                            className="flex min-h-11 flex-col gap-1 rounded-xl border border-border p-3 hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                          >
                            <span className="flex flex-wrap items-center justify-between gap-2">
                              <span dir="auto" className="min-w-0 break-words font-medium text-text-primary">{item.title}</span>
                              <Badge variant={STUDENT_STATE_BADGE[item.state]}>{t(`state.${item.state}`)}</Badge>
                            </span>
                            <span className="text-sm text-text-secondary">
                              {t(`type.${item.type}`)} · {sessionDisplayName(locale, item.about)}
                            </span>
                            <span className="text-xs text-text-muted">{timeLine(item, group.zone)}</span>
                            <RequiredToEnter session={group.required.get(item.id)} timeZone={group.zone} now={now} />
                            {item.score ? (
                              <ScoreDisplay score={item.score.score} maxScore={item.score.maxScore} size="sm" mode={item.score.mode} className="mt-1" />
                            ) : item.awaitingMark ? (
                              // AA11 (D-AA11-7): an essay waits for the teacher's mark.
                              <span className="text-xs font-medium text-warning-fg">{t("result.awaitingMark")}</span>
                            ) : null}
                          </Link>
                        </li>
                      ))}
                    </ul>
                  </section>
                ))}
              </CardContent>
            </Card>
          );
        })
      )}
    </div>
  );
}
