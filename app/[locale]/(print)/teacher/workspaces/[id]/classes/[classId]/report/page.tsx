import { notFound } from "next/navigation";

import { ClassReportsPage } from "@/components/student-report/report-views";
import { getWorkspaceContext } from "@/lib/auth/workspace-context";
import { teacherPortalHistoryFloor } from "@/lib/db/teacher-portal";
import { parentReportFloor } from "@/lib/db/visibility";
import { ROUTES } from "@/lib/routes";
import { centreTimeZone } from "@/lib/scheduling";

/** **Print all** for a private class (ADD4, D-ADD4-6): its teacher only, as with one student. */
export default async function WorkspaceClassReportsPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string; classId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [{ id, classId }, search] = await Promise.all([params, searchParams]);
  const ctx = await getWorkspaceContext(id);
  if (!ctx) notFound();
  return (
    <ClassReportsPage
      centerId={ctx.center.id}
      floor={parentReportFloor(teacherPortalHistoryFloor(ctx), ctx.settings)}
      zone={centreTimeZone(ctx.settings)}
      search={search}
      path={ROUTES.teacherWorkspaceClassReport(ctx.center.id, classId)}
      backHref={ROUTES.teacherWorkspaceClass(ctx.center.id, classId)}
      classGroupId={classId}
      actorUserId={ctx.user.id}
    />
  );
}
