import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { loadContactAction } from "@/app/[locale]/(center)/contact-actions";
import { PickBranchScreen } from "@/components/shell/pick-branch-screen";
import { ContactWindowProvider } from "@/components/student-contact/contact-window";
import { StudentReportPage } from "@/components/student-report/report-views";
import { requireBranchScope } from "@/lib/auth/branch-scope";
import { getTenantContext, requirePermission } from "@/lib/auth/tenant";
import { centreReadFloor, parentReportFloor } from "@/lib/db/visibility";
import { ROUTES } from "@/lib/routes";
import { centreTimeZone } from "@/lib/scheduling";

/**
 * **Report for the parent** (ADD4, D-ADD4-1): one student at this branch, for
 * whoever may manage students, inside the branch's data window. It is the one
 * page where branch staff meet a score, and only one the parent could see
 * (D-W11). Never from KayEdu's support mode: KayEdu hands no paper to a parent.
 */
export default async function BranchStudentReportPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const ctx = await getTenantContext("center");
  if (requireBranchScope(ctx)) return <div className="mx-auto w-full max-w-2xl p-4 sm:p-8"><PickBranchScreen ctx={ctx} /></div>;
  await requirePermission(ctx, "student.manage");
  if (ctx.support) notFound();

  const [{ id }, search, t] = await Promise.all([params, searchParams, getTranslations("StudentReport")]);
  return (
    <ContactWindowProvider load={loadContactAction} studentsPath={ROUTES.centerStudents}>
      <StudentReportPage
        centerId={ctx.center.id}
        floor={parentReportFloor(centreReadFloor(ctx), ctx.settings)}
        zone={centreTimeZone(ctx.settings)}
        search={search}
        path={ROUTES.centerStudentReport(id)}
        backHref={ROUTES.centerStudent(id)}
        backLabel={t("backToStudent")}
        studentProfileId={id}
        forStaff={{ actorUserId: ctx.user.id }}
      />
    </ContactWindowProvider>
  );
}
