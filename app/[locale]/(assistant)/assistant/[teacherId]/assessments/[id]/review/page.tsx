import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";

import { assistantAssessmentBranches } from "@/app/[locale]/(assistant)/assistant/[teacherId]/assessments/scope";
import { PageHeader } from "@/components/shared/page-header";
import { GradingQueueBody } from "@/components/teacher/assessments/grading-queue-body";
import { Badge } from "@/components/ui/badge";
import { getAssistantScope, scopeBranches, scopeWorkspaces } from "@/lib/auth/assistant-context";
import { readGradingQueue } from "@/lib/db/assessment-results";
import { prisma } from "@/lib/db/client";
import { redirect } from "@/lib/i18n/navigation";
import { formatNumber } from "@/lib/format";
import { assessmentRoutes, type AssessmentSurface } from "@/lib/routes";
import { sessionDisplayName } from "@/lib/session-label";

/**
 * Review, for the teacher's assistant (AA11, T46, D-AA11-5): the same queue
 * under the key that opens Results — `assessments.review` (Manage covers it).
 * The read re-checks the assistant and applies the assistant's window (D-W19).
 */
export default async function AssistantAssessmentReviewPage({
  params,
  searchParams,
}: {
  params: Promise<{ teacherId: string; id: string }>;
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const { teacherId, id } = await params;
  const scope = await getAssistantScope(teacherId);
  if (!scope) notFound();
  const query = await searchParams;
  const locale = await getLocale();
  const surface: AssessmentSurface = { kind: "assistant", teacherId };
  const routes = assessmentRoutes(surface);

  const now = new Date();
  const branches = await assistantAssessmentBranches(scope, "assessments.review");
  const reads = await Promise.all(
    branches.map(async (entry) => ({
      entry,
      read: await readGradingQueue(prisma, { userId: scope.user.id }, entry.teacher, id, now, locale),
    })),
  );
  if (reads.some(({ read }) => !read.ok && read.error === "draft")) {
    if (scopeBranches(scope, "assessments.manage").length === 0 && scopeWorkspaces(scope, "assessments.manage").length === 0) notFound();
    return redirect({ href: routes.detail(id), locale });
  }
  if (reads.some(({ read }) => !read.ok && read.error === "noEssay")) {
    return redirect({ href: routes.results(id), locale });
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
        description={[queue.title, sessionDisplayName(locale, { classGroup: queue.classGroup }), hit.entry.branch.centerName]
          .filter(Boolean)
          .join(" · ")}
        back={{ href: routes.results(queue.id), label: g("backToResults") }}
        meta={
          <div className="flex flex-wrap gap-2">
            <Badge variant="neutral">{t(`type.${queue.type}`)}</Badge>
            {queue.pending.length > 0 ? <Badge variant="warning">{g("toGradeBadge", { countText: formatNumber(queue.pending.length, locale) })}</Badge> : null}
          </div>
        }
      />
      <GradingQueueBody queue={queue} surface={surface} justGraded={query.graded === "1"} />
    </div>
  );
}
