import { notFound } from "next/navigation";

import { PickBranchScreen } from "@/components/shell/pick-branch-screen";
import { ClassReportsPage } from "@/components/student-report/report-views";
import { requireBranchScope } from "@/lib/auth/branch-scope";
import { getTenantContext, requirePermission } from "@/lib/auth/tenant";
import { centreReadFloor, parentReportFloor } from "@/lib/db/visibility";
import { ROUTES } from "@/lib/routes";
import { centreTimeZone } from "@/lib/scheduling";

/**
 * **Print all** (ADD4, D-ADD4-6): a page for each student of the class, the very
 * report of the student's own page, without comments. For whoever may open the
 * class and manage students; never from KayEdu's support mode.
 */
export default async function BranchClassReportsPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const ctx = await getTenantContext("center");
  if (requireBranchScope(ctx)) return <div className="mx-auto w-full max-w-2xl p-4 sm:p-8"><PickBranchScreen ctx={ctx} /></div>;
  await requirePermission(ctx, "class.manage");
  await requirePermission(ctx, "student.manage");
  if (ctx.support) notFound();

  const [{ id }, search] = await Promise.all([params, searchParams]);
  return (
    <ClassReportsPage
      centerId={ctx.center.id}
      floor={parentReportFloor(centreReadFloor(ctx), ctx.settings)}
      zone={centreTimeZone(ctx.settings)}
      search={search}
      path={ROUTES.centerClassReport(id)}
      backHref={ROUTES.centerClass(id)}
      classGroupId={id}
      actorUserId={ctx.user.id}
    />
  );
}
