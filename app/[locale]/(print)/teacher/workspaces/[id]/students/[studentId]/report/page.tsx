import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { loadWorkspaceContactAction } from "@/app/[locale]/(teacher)/teacher/workspaces/contact-actions";
import { ContactWindowProvider } from "@/components/student-contact/contact-window";
import { StudentReportPage } from "@/components/student-report/report-views";
import { getWorkspaceContext } from "@/lib/auth/workspace-context";
import { teacherPortalHistoryFloor } from "@/lib/db/teacher-portal";
import { parentReportFloor } from "@/lib/db/visibility";
import { ROUTES } from "@/lib/routes";
import { centreTimeZone } from "@/lib/scheduling";

/**
 * **Report for the parent** of a private student (ADD4, D-ADD4-1): for the
 * teacher whose class it is, and nobody else, an assistant included. The paper
 * carries the teacher's name. It reads, so it opens without premium and in an
 * archived workspace too.
 */
export default async function WorkspaceStudentReportPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string; studentId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { id, studentId } = await params;
  const ctx = await getWorkspaceContext(id);
  if (!ctx) notFound();

  const [search, t] = await Promise.all([searchParams, getTranslations("StudentReport")]);
  return (
    <ContactWindowProvider load={loadWorkspaceContactAction.bind(null, ctx.center.id)} studentsPath={ROUTES.teacherWorkspaceStudents(ctx.center.id)}>
      <StudentReportPage
        centerId={ctx.center.id}
        floor={parentReportFloor(teacherPortalHistoryFloor(ctx), ctx.settings)}
        zone={centreTimeZone(ctx.settings)}
        search={search}
        path={ROUTES.teacherWorkspaceStudentReport(ctx.center.id, studentId)}
        backHref={ROUTES.teacherWorkspaceStudent(ctx.center.id, studentId)}
        backLabel={t("backToStudent")}
        studentProfileId={studentId}
        forStaff={{ actorUserId: ctx.user.id }}
      />
    </ContactWindowProvider>
  );
}
