import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { SearchX } from "lucide-react";

import { DiscoverCardGrid } from "@/app/[locale]/(student)/student/discover/discover-card-grid";
import { loadDiscover, loadDiscoverRevisions } from "@/app/[locale]/(student)/student/discover/discover-data";
import { DiscoverRevisionGrid } from "@/app/[locale]/(student)/student/discover/discover-revision-grid";
import { Pagination } from "@/components/center/pagination";
import { BranchHours } from "@/components/explore/branch-hours";
import { BranchLocation } from "@/components/explore/branch-location";
import { BranchTeachers, type BranchTeacher } from "@/components/explore/branch-teachers";
import { PausedNote } from "@/components/explore/paused-note";
import { BrandAvatar } from "@/components/shared/brand-avatar";
import { EmptyState } from "@/components/shared/empty-state";
import { PageHeader } from "@/components/shared/page-header";
import { ResultsRegion } from "@/components/shared/results-region";
import { requireStudentUser } from "@/lib/auth/tenant";
import { branchHoursView } from "@/lib/db/branch-hours";
import { prisma } from "@/lib/db/client";
import { ROUTES } from "@/lib/routes";
import { DEFAULT_PAGE_SIZE, parsePageParam } from "@/lib/validation/people";

/**
 * A branch on Discover (Y15, D-Y15) — the signed-in twin of Explore's branch
 * page: name, logo, address and "Open in Maps", the classes this student can
 * join there (the same cards, blocks applied), and its teachers. A branch that
 * Explore lists, or one of the student's own (BUG4, `discoverableBy`, so never
 * a PERSONAL workspace); anything else is a 404. Y16 (D-Y16): the branch's
 * upcoming revisions under its classes, and each teacher linked to their
 * profile (none when they hid it — Discover has no per-branch teacher page).
 */
export default async function StudentDiscoverBranchPage({
  params,
  searchParams,
}: {
  params: Promise<{ centerId: string }>;
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const session = await requireStudentUser();
  const { centerId } = await params;
  const raw = await searchParams;
  const locale = await getLocale();
  const t = await getTranslations("StudentDiscover");
  const tExplore = await getTranslations("Explore");
  const tRevisions = await getTranslations("Revisions");

  const { cards, branches } = await loadDiscover({ userId: session.user.id, locale, centerId });
  const branch = branches[0];
  if (!branch) notFound();
  const [revisions, hours] = await Promise.all([
    loadDiscoverRevisions({ userId: session.user.id, locale, centerId: branch.id }),
    // AA14 (U2): the branch is one Discover may show, resolved just above.
    branchHoursView(prisma, branch.id),
  ]);

  const page = parsePageParam(raw.page);
  const pageSize = DEFAULT_PAGE_SIZE;
  const pageEntries = cards.slice((page - 1) * pageSize, page * pageSize);
  const buildHref = (target: number) =>
    target > 1 ? `${ROUTES.studentDiscoverBranch(branch.id)}?page=${target}` : ROUTES.studentDiscoverBranch(branch.id);

  // The teachers of the classes shown here — never staff, never a teacher with nothing open.
  const teachers = new Map<string, BranchTeacher>();
  for (const card of cards) {
    if (!teachers.has(card.teacherUserId)) {
      teachers.set(card.teacherUserId, {
        teacherUserId: card.teacherUserId,
        name: card.teacherName,
        rating: card.teacherRating,
        href: card.teacherHref ?? undefined,
      });
    }
  }
  const teacherList = [...teachers.values()].sort((a, b) => a.name.localeCompare(b.name, locale));

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={branch.name}
        description={t("branchPage.subtitle")}
        back={{ href: ROUTES.studentDiscoverBranches, label: tExplore("backToDiscover") }}
        leading={<BrandAvatar name={branch.name} logoUrl={branch.logoUrl} themeColor={branch.themeColor} size="lg" />}
        meta={branch.pausedUntil ? <PausedNote until={branch.pausedUntil} /> : undefined}
      />

      <BranchLocation address={branch.address} mapUrl={branch.mapUrl} />
      <BranchHours hours={hours} />

      <section aria-labelledby="branch-classes" className="flex flex-col gap-4">
        <h2 id="branch-classes" className="text-lg font-semibold text-text-primary">
          {tExplore("branch.classesTitle")}
        </h2>
        <ResultsRegion className="flex flex-col gap-6">
          {pageEntries.length === 0 ? (
            <EmptyState icon={<SearchX />} title={tExplore("branch.classesEmpty")} />
          ) : (
            <DiscoverCardGrid cards={pageEntries} />
          )}
          <Pagination page={page} pageSize={pageSize} total={cards.length} buildHref={buildHref} />
        </ResultsRegion>
      </section>

      {revisions.length > 0 ? (
        <section aria-labelledby="branch-revisions" className="flex flex-col gap-4">
          <h2 id="branch-revisions" className="text-lg font-semibold text-text-primary">
            {tRevisions("branchTitle")}
          </h2>
          <DiscoverRevisionGrid revisions={revisions} />
        </section>
      ) : null}

      <BranchTeachers teachers={teacherList} />
    </div>
  );
}
