import { getLocale, getTranslations } from "next-intl/server";

import { studentReadPlaces } from "@/app/[locale]/(student)/student/assessments/scope";
import { PageHeader } from "@/components/shared/page-header";
import { PerformanceView } from "@/components/student/performance-view";
import { requireStudentUser } from "@/lib/auth/tenant";
import { branchName } from "@/lib/branch-name";
import { prisma } from "@/lib/db/client";
import { loadPerformance } from "@/lib/db/performance";
import { centreTimeZone } from "@/lib/scheduling";

/**
 * Performance (AA12, T51, D-AA12-12): the student's last 10 sessions and their
 * attendance rate against the 10 before, and their last 5 exams and 5 homework
 * with the average against the 5 before — every branch and private class
 * together, each row tagged with its place. Read through the student's own
 * profiles (`studentReadPlaces`, the assessments' scope: the opt-in resolver, a
 * linked workspace profile included) and the student's own readers, so only
 * graded results the student is shown count (rule 11). No money.
 */
export default async function StudentPerformancePage() {
  const session = await requireStudentUser();
  const t = await getTranslations("Performance");
  const tPrivate = await getTranslations("WorkspaceStudents.student");
  const locale = await getLocale();

  const branches = await studentReadPlaces(session.user.id);
  const performance = await loadPerformance(
    prisma,
    branches.map(({ ctx, student }) => ({
      centerId: ctx.center.id,
      student,
      zone: centreTimeZone(ctx.settings),
      name: branchName(ctx.center, locale),
      workspace: ctx.center.kind === "PERSONAL",
    })),
    new Date(),
  );

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={t("title")} description={t("subtitle")} />
      <PerformanceView performance={performance} privateLabel={tPrivate("privateClass")} />
    </div>
  );
}
