import { Users } from "lucide-react";
import { getTranslations } from "next-intl/server";

import { childPlaces } from "@/app/[locale]/(parent)/parent/child-places";
import { ChildHeading, selectedChild } from "@/app/[locale]/(parent)/parent/child-heading";
import { EmptyState } from "@/components/shared/empty-state";
import { PageHeader } from "@/components/shared/page-header";
import { PerformanceView } from "@/components/student/performance-view";
import { requireParentUser } from "@/lib/auth/tenant";
import { prisma } from "@/lib/db/client";
import { loadPerformance } from "@/lib/db/performance";

/**
 * Performance for the selected child (AA12, T51, D-AA12-12) — the student's own
 * tab, read through the child's profile at each of their branches and
 * workspaces (`childPlaces`, from the parent's own options), so it holds
 * exactly what the child sees: graded, visible results only (rule 11), and no
 * money. Read-only.
 */
export default async function ParentPerformancePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const session = await requireParentUser();
  const params = await searchParams;
  const t = await getTranslations("Performance");
  const tParent = await getTranslations("ParentAssessments");
  const tPrivate = await getTranslations("WorkspaceStudents.student");

  const selected = selectedChild(session.children, params.child);
  if (!selected) {
    return (
      <div className="flex flex-col gap-6">
        <PageHeader title={t("title")} description={t("subtitleParent")} />
        <EmptyState icon={<Users />} tone="info" title={tParent("noChild")} />
      </div>
    );
  }
  const places = await childPlaces(session.children, selected);
  const performance = await loadPerformance(
    prisma,
    places.map((place) => ({
      centerId: place.option.centerId,
      student: place.student,
      zone: place.zone,
      name: place.option.centerName,
      workspace: place.option.workspace,
    })),
    new Date(),
  );

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={t("title")} description={t("subtitleParent")} />
      <ChildHeading options={session.children} selected={selected} perChild />
      <PerformanceView performance={performance} privateLabel={tPrivate("privateClass")} />
    </div>
  );
}
