import { Printer, Users } from "lucide-react";
import { getTranslations } from "next-intl/server";

import { childPlaces } from "@/app/[locale]/(parent)/parent/child-places";
import { ChildHeading, selectedChild } from "@/app/[locale]/(parent)/parent/child-heading";
import { EmptyState } from "@/components/shared/empty-state";
import { LinkButton } from "@/components/shared/link-button";
import { PageHeader } from "@/components/shared/page-header";
import { PerformanceView } from "@/components/student/performance-view";
import { requireParentUser } from "@/lib/auth/tenant";
import { prisma } from "@/lib/db/client";
import { loadPerformance } from "@/lib/db/performance";
import { ROUTES } from "@/lib/routes";

/**
 * Performance for the selected child (AA12, T51, D-AA12-12) — the student's own
 * tab, read through the child's profile at each of their branches and
 * workspaces (`childPlaces`, from the parent's own options), so it holds
 * exactly what the child sees: graded, visible results only (rule 11), and no
 * money. Read-only.
 *
 * ADD4 (D-ADD4-8): **Print this month** opens the child's report, one for each
 * place this parent opens.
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
  const tReport = await getTranslations("StudentReport");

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
      {/* ADD4 (D-ADD4-8): the report on paper, one place at a time, as each place makes its own. */}
      {places.length > 0 ? (
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
          {places.map(({ option }) => (
            <LinkButton
              key={option.studentProfileId}
              href={`${ROUTES.parentReport}?child=${option.studentProfileId}`}
              className="h-auto min-h-11 w-full py-2 whitespace-normal sm:w-auto md:dense:h-auto"
            >
              <Printer className="size-4 shrink-0" aria-hidden />
              {places.length > 1 ? tReport("parentOpenAt", { place: option.centerName }) : tReport("parentOpen")}
            </LinkButton>
          ))}
        </div>
      ) : null}
      <PerformanceView performance={performance} privateLabel={tPrivate("privateClass")} />
    </div>
  );
}
