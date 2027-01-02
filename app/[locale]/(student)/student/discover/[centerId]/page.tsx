import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { SearchX } from "lucide-react";

import { DiscoverCardGrid } from "@/app/[locale]/(student)/student/discover/discover-card-grid";
import { listedOf, loadDiscover, loadDiscoverRevisions } from "@/app/[locale]/(student)/student/discover/discover-data";
import { DiscoverRevisionGrid } from "@/app/[locale]/(student)/student/discover/discover-revision-grid";
import { Pagination } from "@/components/center/pagination";
import { BranchHours } from "@/components/explore/branch-hours";
import { BranchLocation } from "@/components/explore/branch-location";
import { BranchTeachers, type BranchTeacher } from "@/components/explore/branch-teachers";
import { ListedFiltersBar } from "@/components/explore/listed-filters-bar";
import { PausedNote } from "@/components/explore/paused-note";
import { BrandAvatar } from "@/components/shared/brand-avatar";
import { LinkButton } from "@/components/shared/link-button";
import { EmptyState } from "@/components/shared/empty-state";
import { PageHeader } from "@/components/shared/page-header";
import { ResultsRegion } from "@/components/shared/results-region";
import { requireStudentUser } from "@/lib/auth/tenant";
import { branchHoursView } from "@/lib/db/branch-hours";
import { prisma } from "@/lib/db/client";
import { teacherDisplayNames } from "@/lib/db/discover";
import { listedFilters, listedPageHref, withListedParams, type ListedParam } from "@/lib/listed-filters";
import { ROUTES } from "@/lib/routes";
import { DEFAULT_PAGE_SIZE, parsePageParam } from "@/lib/validation/people";

const PARAMS: readonly ListedParam[] = ["teacher", "subject", "grade", "system"];

/**
 * A branch on Discover (Y15, D-Y15) — the signed-in twin of Explore's branch
 * page: name, logo, address and "Open in Maps", the classes this student can
 * join there (the same cards, blocks applied), and its teachers. A branch that
 * Explore lists, or one of the student's own (BUG4, `discoverableBy`, so never
 * a PERSONAL workspace); anything else is a 404. Y16 (D-Y16): the branch's
 * upcoming revisions under its classes, and each teacher linked to their
 * profile (none when they hid it — Discover has no per-branch teacher page).
 * UP2 (D-UP2-5): a search and filters over all three, from what this page
 * shows; they start on the student's own grade and system, as on Discover.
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
  const tFilters = await getTranslations("ListedFilters");

  const { cards, branches } = await loadDiscover({ userId: session.user.id, locale, centerId });
  const branch = branches[0];
  if (!branch) notFound();
  const [revisions, hours] = await Promise.all([
    loadDiscoverRevisions({ userId: session.user.id, locale, centerId: branch.id }),
    // AA14 (U2): the branch is one Discover may show, resolved just above.
    branchHoursView(prisma, branch.id),
  ]);

  const path = ROUTES.studentDiscoverBranch(branch.id);
  const listed = [...cards, ...revisions].map(listedOf);
  const { view, matches } = listedFilters(raw, listed, {
    locale,
    params: PARAMS,
    own: { gradeId: session.user.gradeId, educationSystemId: session.user.educationSystemId },
    // A teacher is found by either of their names.
    alsoNamed: raw.q?.trim()
      ? await teacherDisplayNames(prisma, branch.id, [...new Set(listed.map((item) => item.teacherUserId))], locale === "ar" ? "en" : "ar")
      : undefined,
  });
  const shownCards = cards.filter((card) => matches(listedOf(card)));
  const shownRevisions = revisions.filter((revision) => matches(listedOf(revision)));
  const narrowed = view.activeCount > 0 || view.query !== "";
  const clear = (
    <LinkButton href={withListedParams(path, view.cleared)} size="sm" soft>
      {tFilters("clear")}
    </LinkButton>
  );

  const page = parsePageParam(raw.page);
  const pageSize = DEFAULT_PAGE_SIZE;
  const pageEntries = shownCards.slice((page - 1) * pageSize, page * pageSize);
  const buildHref = (target: number) => listedPageHref(path, raw, PARAMS, target);

  // The teachers of what is shown here — never staff, never a teacher with nothing open.
  const teachers = new Map<string, BranchTeacher>();
  for (const card of shownCards) {
    if (!teachers.has(card.teacherUserId)) {
      teachers.set(card.teacherUserId, {
        teacherUserId: card.teacherUserId,
        name: card.teacherName,
        rating: card.teacherRating,
        href: card.teacherHref ?? undefined,
      });
    }
  }
  for (const revision of shownRevisions) {
    if (!teachers.has(revision.teacherUserId)) {
      teachers.set(revision.teacherUserId, { teacherUserId: revision.teacherUserId, name: revision.teacherName, rating: null, href: revision.teacherHref ?? undefined });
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

      {listed.length > 0 ? <ListedFiltersBar view={view} path={path} /> : null}

      <section aria-labelledby="branch-classes" className="flex flex-col gap-4">
        <h2 id="branch-classes" className="text-lg font-semibold text-text-primary">
          {tExplore("branch.classesTitle")}
        </h2>
        <ResultsRegion className="flex flex-col gap-6">
          {pageEntries.length === 0 ? (
            narrowed && cards.length > 0 ? (
              <EmptyState icon={<SearchX />} tone="warning" title={tFilters("noClasses")} action={clear} />
            ) : (
              <EmptyState icon={<SearchX />} title={tExplore("branch.classesEmpty")} />
            )
          ) : (
            <DiscoverCardGrid cards={pageEntries} branchLink={false} />
          )}
          <Pagination page={page} pageSize={pageSize} total={shownCards.length} buildHref={buildHref} />
        </ResultsRegion>
      </section>

      {shownRevisions.length > 0 ? (
        <section aria-labelledby="branch-revisions" className="flex flex-col gap-4">
          <h2 id="branch-revisions" className="text-lg font-semibold text-text-primary">
            {tRevisions("branchTitle")}
          </h2>
          <DiscoverRevisionGrid revisions={shownRevisions} branchLink={false} />
        </section>
      ) : null}

      <BranchTeachers teachers={teacherList} />
    </div>
  );
}
