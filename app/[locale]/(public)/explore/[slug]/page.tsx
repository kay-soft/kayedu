import { cache } from "react";
import type { Metadata } from "next";
import { PausedNote } from "@/components/explore/paused-note";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { SearchX } from "lucide-react";

import { Pagination } from "@/components/center/pagination";
import { BranchHours } from "@/components/explore/branch-hours";
import { BranchLocation } from "@/components/explore/branch-location";
import { BranchTeachers } from "@/components/explore/branch-teachers";
import { exploreTeacherHref, ExploreRevisionGrid } from "@/components/explore/explore-revisions";
import { ListedFiltersBar } from "@/components/explore/listed-filters-bar";
import { PublicClassGrid } from "@/components/explore/public-class-grid";
import { BrandAvatar } from "@/components/shared/brand-avatar";
import { LinkButton } from "@/components/shared/link-button";
import { EmptyState } from "@/components/shared/empty-state";
import { PageHeader } from "@/components/shared/page-header";
import { ResultsRegion } from "@/components/shared/results-region";
import { getCurrentUser } from "@/lib/auth/session";
import { branchName } from "@/lib/branch-name";
import { prisma } from "@/lib/db/client";
import {
  EXPLORE_CLASS_PAGE_SIZE,
  hiddenPublicProfiles,
  publicBranchBySlug,
  publicBranchHours,
  publicClassesForBranch,
  publicRevisionsForBranch,
  publicTeacherNames,
  publicTeachersOf,
} from "@/lib/db/public-catalog";
import { listedFilters, listedPageHref, withListedParams, type ListedParam } from "@/lib/listed-filters";
import { ROUTES } from "@/lib/routes";
import { parsePageParam } from "@/lib/validation/people";

const PARAMS: readonly ListedParam[] = ["teacher", "subject", "grade", "system"];

type Params = { params: Promise<{ slug: string }> };

/** Once per request — the metadata and the page share it. */
const loadBranch = cache((slug: string) => publicBranchBySlug(prisma, decodeURIComponent(slug)));

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { slug } = await params;
  const branch = await loadBranch(slug);
  if (!branch) return {};
  return { title: branchName(branch, await getLocale()) };
}

/**
 * A listed branch (F5): its name and logo, (Y15) its address and "Open in
 * Maps", its listed classes, and the teachers of those classes. An unlisted, ONBOARDING, SUSPENDED or ARCHIVED
 * branch is a 404.
 */
export default async function ExploreBranchPage({
  params,
  searchParams,
}: Params & { searchParams: Promise<Record<string, string | undefined>> }) {
  const { slug } = await params;
  const branch = await loadBranch(slug);
  if (!branch) notFound();

  const raw = await searchParams;
  const page = parsePageParam(raw.page);
  const locale = await getLocale();
  const t = await getTranslations("Explore");
  const tRevisions = await getTranslations("Revisions");
  const tFilters = await getTranslations("ListedFilters");

  const now = new Date();
  const [hours, classes, revisions, user] = await Promise.all([
    publicBranchHours(prisma, branch, now),
    publicClassesForBranch(prisma, branch, now, {}, locale),
    // Y16 (D-Y16): the branch's upcoming revisions, under its classes.
    publicRevisionsForBranch(prisma, branch, now, {}, locale),
    getCurrentUser(),
  ]);
  const hidden = await hiddenPublicProfiles(prisma, [
    ...new Set([...classes.map((item) => item.teacherUserId), ...revisions.map((item) => item.teacherUserId)]),
  ]);
  const name = branchName(branch, locale);

  // UP2 (D-UP2-5): a search and filters over its classes, sessions and teachers, from what this page shows.
  const path = ROUTES.exploreBranch(branch.slug);
  const listed = <T extends (typeof classes)[number] | (typeof revisions)[number]>(item: T) => ({ ...item, branchId: branch.slug, branchName: name });
  const all = [...classes, ...revisions].map(listed);
  const { view, matches } = listedFilters(raw, all, {
    locale,
    params: PARAMS,
    alsoNamed: raw.q?.trim()
      ? await publicTeacherNames(prisma, branch, [...new Set(all.map((item) => item.teacherUserId))], locale === "ar" ? "en" : "ar")
      : undefined,
  });
  const shownClasses = classes.filter((item) => matches(listed(item)));
  const shownRevisions = revisions.filter((item) => matches(listed(item)));
  const narrowed = view.activeCount > 0 || view.query !== "";
  const teachers = publicTeachersOf([...shownClasses, ...shownRevisions.map((item) => ({ ...item, teacherRating: null }))]);

  const total = shownClasses.length;
  const pageEntries = shownClasses.slice((page - 1) * EXPLORE_CLASS_PAGE_SIZE, page * EXPLORE_CLASS_PAGE_SIZE);
  const buildHref = (target: number) => listedPageHref(path, raw, PARAMS, target);

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={name}
        description={t("branch.subtitle")}
        back={{ href: ROUTES.explore, label: t("backToExplore") }}
        leading={<BrandAvatar name={name} logoUrl={branch.logoUrl} themeColor={branch.themeColor} size="lg" />}
        meta={branch.pausedUntil ? <PausedNote until={branch.pausedUntil} /> : undefined}
      />

      <BranchLocation address={branch.address} mapUrl={branch.mapUrl} />
      <BranchHours hours={hours} />

      {all.length > 0 ? <ListedFiltersBar view={view} path={path} /> : null}

      <section aria-labelledby="branch-classes" className="flex flex-col gap-4">
        <h2 id="branch-classes" className="text-lg font-semibold text-text-primary">
          {t("branch.classesTitle")}
        </h2>
        <ResultsRegion className="flex flex-col gap-6">
          {pageEntries.length === 0 ? (
            narrowed && classes.length > 0 ? (
              <EmptyState
                icon={<SearchX />}
                tone="warning"
                title={tFilters("noClasses")}
                action={
                  <LinkButton href={withListedParams(path, view.cleared)} size="sm" soft>
                    {tFilters("clear")}
                  </LinkButton>
                }
              />
            ) : (
              <EmptyState icon={<SearchX />} title={t("branch.classesEmpty")} />
            )
          ) : (
            <PublicClassGrid classes={pageEntries.map((item) => ({ ...item, branch }))} hidden={hidden} signedIn={Boolean(user)} branchLink={false} />
          )}
          <Pagination page={page} pageSize={EXPLORE_CLASS_PAGE_SIZE} total={total} buildHref={buildHref} />
        </ResultsRegion>
      </section>

      {shownRevisions.length > 0 ? (
        <section aria-labelledby="branch-revisions" className="flex flex-col gap-4">
          <h2 id="branch-revisions" className="text-lg font-semibold text-text-primary">
            {tRevisions("branchTitle")}
          </h2>
          <ExploreRevisionGrid
            branchLink={false}
            revisions={shownRevisions.map((item) => ({ ...item, branch }))}
            hidden={hidden}
            signedIn={Boolean(user)}
          />
        </section>
      ) : null}

      <BranchTeachers
        teachers={teachers.map((teacher) => ({
          ...teacher,
          // Y16: the profile, or (hidden) the teacher's page at this branch as before.
          href: exploreTeacherHref(branch.slug, teacher.teacherUserId, hidden),
        }))}
      />
    </div>
  );
}

