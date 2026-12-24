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
import { ClassCard, ClassCardGrid } from "@/components/explore/class-card";
import { EnrolAction, seatBadge } from "@/components/explore/enrol-action";
import { exploreTeacherHref, ExploreRevisionGrid } from "@/components/explore/explore-revisions";
import { BrandAvatar } from "@/components/shared/brand-avatar";
import { EmptyState } from "@/components/shared/empty-state";
import { PageHeader } from "@/components/shared/page-header";
import { ResultsRegion } from "@/components/shared/results-region";
import { getCurrentUser } from "@/lib/auth/session";
import { branchName } from "@/lib/branch-name";
import { catalogLabelWithSelection } from "@/lib/catalog";
import { prisma } from "@/lib/db/client";
import {
  EXPLORE_CLASS_PAGE_SIZE,
  hiddenPublicProfiles,
  publicBranchBySlug,
  publicBranchHours,
  publicClassesForBranch,
  publicRevisionsForBranch,
  publicTeachersOf,
} from "@/lib/db/public-catalog";
import { ROUTES } from "@/lib/routes";
import { parsePageParam } from "@/lib/validation/people";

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

  const now = new Date();
  const [hours, classes, revisions, user] = await Promise.all([
    publicBranchHours(prisma, branch, now),
    publicClassesForBranch(prisma, branch, now, {}, locale),
    // Y16 (D-Y16): the branch's upcoming revisions, under its classes.
    publicRevisionsForBranch(prisma, branch, now, {}, locale),
    getCurrentUser(),
  ]);
  const teachers = publicTeachersOf(classes);
  const hidden = await hiddenPublicProfiles(prisma, [
    ...new Set([...classes.map((item) => item.teacherUserId), ...revisions.map((item) => item.teacherUserId)]),
  ]);
  const name = branchName(branch, locale);

  const total = classes.length;
  const pageEntries = classes.slice((page - 1) * EXPLORE_CLASS_PAGE_SIZE, page * EXPLORE_CLASS_PAGE_SIZE);
  const buildHref = (target: number) =>
    target > 1 ? `${ROUTES.exploreBranch(branch.slug)}?page=${target}` : ROUTES.exploreBranch(branch.slug);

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

      <section aria-labelledby="branch-classes" className="flex flex-col gap-4">
        <h2 id="branch-classes" className="text-lg font-semibold text-text-primary">
          {t("branch.classesTitle")}
        </h2>
        <ResultsRegion className="flex flex-col gap-6">
          {pageEntries.length === 0 ? (
            <EmptyState icon={<SearchX />} title={t("branch.classesEmpty")} />
          ) : (
            <ClassCardGrid>
              {await Promise.all(
                pageEntries.map(async (item) => {
                  const href = ROUTES.exploreClass(branch.slug, item.id);
                  return (
                    <ClassCard
                      key={item.id}
                      href={href}
                      subjectName={catalogLabelWithSelection(locale, item.subject)}
                      branchName={name}
                      pausedUntil={branch.pausedUntil}
                      teacherName={item.teacherName}
                      teacherHref={exploreTeacherHref(branch.slug, item.teacherUserId, hidden)}
                      imageUrl={item.imageUrl}
                      teacherRating={item.teacherRating}
                      gradeName={catalogLabelWithSelection(locale, item.grade)}
                      systemName={catalogLabelWithSelection(locale, item.educationSystem)}
                      schedules={item.schedules}
                      price={item.price}
                      badge={await seatBadge(item.seats)}
                      action={
                        <EnrolAction
                          signedIn={Boolean(user)}
                          centerId={branch.id}
                          classId={item.id}
                          requiresConfirmation={item.requiresConfirmation}
                          seats={item.seats}
                          returnPath={href}
                          item={item}
                          branchLabel={name}
                        />
                      }
                    />
                  );
                }),
              )}
            </ClassCardGrid>
          )}
          <Pagination page={page} pageSize={EXPLORE_CLASS_PAGE_SIZE} total={total} buildHref={buildHref} />
        </ResultsRegion>
      </section>

      {revisions.length > 0 ? (
        <section aria-labelledby="branch-revisions" className="flex flex-col gap-4">
          <h2 id="branch-revisions" className="text-lg font-semibold text-text-primary">
            {tRevisions("branchTitle")}
          </h2>
          <ExploreRevisionGrid
            revisions={revisions.map((item) => ({ ...item, branch }))}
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

