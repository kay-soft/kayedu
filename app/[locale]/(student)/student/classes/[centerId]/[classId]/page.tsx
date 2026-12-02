import type { ReactNode } from "react";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { FileQuestion, NotebookPen } from "lucide-react";

import { loadMyClass, type MyClassAssessment } from "@/app/[locale]/(student)/student/classes/data";
import { LeaveClassButton } from "@/app/[locale]/(student)/student/reservations/leave-class-button";
import {
  MyClassOverview,
  MyClassRowLink,
  MyClassSessionsCard,
  classTitle,
} from "@/components/student/my-classes";
import { EmptyState } from "@/components/shared/empty-state";
import { PageHeader } from "@/components/shared/page-header";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { requireStudentUser } from "@/lib/auth/tenant";
import { STUDENT_STATE_BADGE } from "@/lib/db/assessment-attempts";
import { formatDateTime } from "@/lib/format";
import { ROUTES } from "@/lib/routes";
import { dateKey } from "@/lib/scheduling";

/**
 * One of the student's classes (Y17, D-Y17 item 2): its facts and attendance
 * counts, then three columns from `lg` (stacked below) — the next 3 sessions,
 * the exams still open or to come, the homework still due. Each item links to
 * its existing page: a session to the schedule on its day, an exam or homework
 * to its own page. Titles and times only — no score, no answer (rule 11).
 * A class the student is not ACTIVE in (another's, another branch's, one they
 * left) is a 404.
 */
export default async function StudentClassPage({
  params,
}: {
  params: Promise<{ centerId: string; classId: string }>;
}) {
  const session = await requireStudentUser();
  const { centerId, classId } = await params;
  const locale = await getLocale();
  const t = await getTranslations("StudentClasses");
  const tAssessments = await getTranslations("StudentAssessments");

  const data = await loadMyClass(session.user.id, centerId, classId, new Date(), locale);
  if (!data) notFound();
  const { detail, exams, homework } = data;

  const assessmentTime = (item: MyClassAssessment): string => {
    if (item.type === "HOMEWORK") {
      return item.deadline ? tAssessments("dueOn", { date: formatDateTime(item.deadline, locale, item.timeZone) }) : "";
    }
    if (!item.windowStart || !item.windowEnd) return "";
    return t("examWindow", {
      start: formatDateTime(item.windowStart, locale, item.timeZone),
      end: formatDateTime(item.windowEnd, locale, item.timeZone),
    });
  };

  const assessmentColumn = (title: string, hint: string, items: MyClassAssessment[], empty: string, icon: ReactNode) => (
    <Card className="h-full">
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        <CardDescription>{hint}</CardDescription>
      </CardHeader>
      <CardContent>
        {items.length === 0 ? (
          <EmptyState compact icon={icon} title={empty} />
        ) : (
          <ul className="flex flex-col gap-2">
            {items.map((item) => (
              <li key={item.id}>
                <MyClassRowLink href={ROUTES.studentAssessment(item.id)}>
                  <span className="flex flex-wrap items-center justify-between gap-2">
                    <span dir="auto" className="min-w-0 break-words font-medium text-text-primary">
                      {item.title}
                    </span>
                    <Badge variant={STUDENT_STATE_BADGE[item.state]}>{tAssessments(`state.${item.state}`)}</Badge>
                  </span>
                  <span className="text-xs text-text-muted">{assessmentTime(item)}</span>
                </MyClassRowLink>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={classTitle(detail, t("untitled"))}
        description={t("placeLine", {
          place: detail.privateClass ? t("privateWith", { name: detail.centerName }) : detail.centerName,
          teacher: detail.teacherName,
        })}
        back={{ href: ROUTES.studentClasses, label: t("back") }}
        meta={detail.privateClass ? <Badge variant="neutral">{t("privateClass")}</Badge> : undefined}
        action={<LeaveClassButton centerId={detail.centerId} classGroupId={detail.classGroupId} afterLeaveHref={ROUTES.studentClasses} />}
      />

      <MyClassOverview detail={detail} />

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <MyClassSessionsCard
          sessions={detail.upcoming}
          sessionHref={(row) => `${ROUTES.studentSchedule}?date=${dateKey(row.date)}`}
        />
        {assessmentColumn(t("upcomingExams"), t("upcomingExamsHint"), exams, t("noExams"), <FileQuestion />)}
        {assessmentColumn(t("upcomingHomework"), t("upcomingHomeworkHint"), homework, t("noHomework"), <NotebookPen />)}
      </div>
    </div>
  );
}
