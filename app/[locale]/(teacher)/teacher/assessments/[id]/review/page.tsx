import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";

import { assessmentBranches, requireAssessmentSources } from "@/app/[locale]/(teacher)/teacher/assessments/scope";
import { PageHeader } from "@/components/shared/page-header";
import { GradingQueueBody } from "@/components/teacher/assessments/grading-queue-body";
import { Badge } from "@/components/ui/badge";
import { getTeacherWorkspaceScope } from "@/lib/auth/teacher-scope";
import { branchName } from "@/lib/branch-name";
import { readGradingQueue } from "@/lib/db/assessment-results";
import { prisma } from "@/lib/db/client";
import { redirect } from "@/lib/i18n/navigation";
import { formatNumber } from "@/lib/format";
import { ROUTES, TEACHER_SURFACE } from "@/lib/routes";
import { sessionDisplayName } from "@/lib/session-label";

/**
 * Review — the essay-marking queue of one published exam or homework (AA11,
 * T46, D-AA11-5; docs/04 §11.35). The results authority and window, read at the
 * branch or workspace that holds the row (a read per place; the id alone
 * decides, U7). A draft opens its builder; one with no essay its results.
 */
export default async function AssessmentReviewPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const scope = await getTeacherWorkspaceScope();
  const { id } = await params;
  const query = await searchParams;
  const locale = await getLocale();

  const now = new Date();
  const branches = await assessmentBranches(scope.inView);
  await requireAssessmentSources(scope, branches);
  const reads = await Promise.all(
    branches.map(async (branch) => ({
      branch,
      read: await readGradingQueue(prisma, { userId: scope.user.id }, branch.teacher, id, now, locale),
    })),
  );
  if (reads.some(({ read }) => !read.ok && read.error === "draft")) {
    return redirect({ href: ROUTES.teacherAssessment(id), locale });
  }
  if (reads.some(({ read }) => !read.ok && read.error === "noEssay")) {
    return redirect({ href: ROUTES.teacherAssessmentResults(id), locale });
  }
  const hit = reads.find(({ read }) => read.ok);
  if (!hit?.read.ok) notFound();
  const { queue } = hit.read;

  const t = await getTranslations("TeacherAssessments");
  const g = await getTranslations("TeacherAssessments.grading");
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={g("title")}
        description={[queue.title, sessionDisplayName(locale, { classGroup: queue.classGroup }), branchName(hit.branch.ctx.center, locale)]
          .filter(Boolean)
          .join(" · ")}
        back={{ href: ROUTES.teacherAssessmentResults(queue.id), label: g("backToResults") }}
        meta={
          <div className="flex flex-wrap gap-2">
            <Badge variant="neutral">{t(`type.${queue.type}`)}</Badge>
            {queue.pending.length > 0 ? <Badge variant="warning">{g("toGradeBadge", { countText: formatNumber(queue.pending.length, locale) })}</Badge> : null}
          </div>
        }
      />
      <GradingQueueBody queue={queue} surface={TEACHER_SURFACE} justGraded={query.graded === "1"} />
    </div>
  );
}
