import { cache } from "react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";

import { ExploreRevisionGrid } from "@/components/explore/explore-revisions";
import { ListedFiltersBar } from "@/components/explore/listed-filters-bar";
import { PublicClassGrid } from "@/components/explore/public-class-grid";
import {
  distinctLabels,
  TeacherProfileAbout,
  TeacherProfileEmpty,
  TeacherProfileList,
  TeacherProfilePreviewNote,
} from "@/components/explore/teacher-profile-header";
import { PageHeader } from "@/components/shared/page-header";
import { PersonAvatar } from "@/components/shared/person-avatar";
import { Badge } from "@/components/ui/badge";
import { getCurrentUser } from "@/lib/auth/session";
import { branchName } from "@/lib/branch-name";
import { catalogLabelWithSelection } from "@/lib/catalog";
import { prisma } from "@/lib/db/client";
import { ownTeacherProfilePreview, publicTeacherProfile } from "@/lib/db/public-catalog";
import { formatRating } from "@/lib/format";
import { listedFilters, type ListedParam } from "@/lib/listed-filters";
import { ROUTES } from "@/lib/routes";

const PARAMS: readonly ListedParam[] = ["branch", "grade", "system", "subject"];

type Params = { params: Promise<{ teacherUserId: string }> };

/**
 * Once per request — the metadata and the page share it. BUG4 (note 23): when
 * nobody else can open it, its own teacher gets it as a preview (`why`).
 */
const load = cache(async (rawId: string) => {
  const teacherUserId = decodeURIComponent(rawId);
  const [now, locale] = [new Date(), await getLocale()];
  const profile = await publicTeacherProfile(prisma, teacherUserId, now, locale);
  if (profile) return { profile, why: null };
  const reader = await getCurrentUser();
  return reader?.id === teacherUserId ? ownTeacherProfilePreview(prisma, reader.id, now, locale) : null;
});

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { teacherUserId } = await params;
  const loaded = await load(teacherUserId);
  return loaded ? { title: loaded.profile.name } : {};
}

/**
 * A teacher's public profile (Y16, D-Y16): the account's own name, the chosen
 * photo, the bio, what they teach (the subjects and grades of their open
 * classes, each branch's names), the rating average (no count), and their
 * open classes and upcoming revisions at **listed** branches, filtered by what
 * they really have (UP2, D-UP2-5). Never a
 * phone, an email, a student, money other than prices, or a PERSONAL
 * workspace. BUG4 (note 23): with nothing open it says so. A hidden profile, or
 * a teacher active at no listed branch, is a 404 — except for that teacher, who
 * sees a preview that says why nobody else can.
 */
export default async function ExploreTeacherProfilePage({ params, searchParams }: Params & { searchParams: Promise<Record<string, string | undefined>> }) {
  const { teacherUserId } = await params;
  const loaded = await load(teacherUserId);
  if (!loaded) notFound();
  const { profile, why } = loaded;

  const locale = await getLocale();
  const t = await getTranslations("TeacherPublicProfile");
  const tCard = await getTranslations("Explore.card");
  const user = await getCurrentUser();
  const classes = profile.branches.flatMap(({ branch, classes: rows }) => rows.map((row) => ({ ...row, branch })));
  const revisions = profile.branches
    .flatMap(({ branch, revisions: rows }) => rows.map((row) => ({ ...row, branch })))
    .sort((a, b) => a.date.getTime() - b.date.getTime() || a.startTime.localeCompare(b.startTime));
  const listed = <T extends (typeof classes)[number] | (typeof revisions)[number]>(item: T) => ({ ...item, branchId: item.branch.slug, branchName: branchName(item.branch, locale) });
  const { view, matches } = listedFilters({ ...(await searchParams), q: undefined }, [...classes, ...revisions].map(listed), { locale, params: PARAMS });
  const shownClasses = classes.filter((item) => matches(listed(item)));
  const shownRevisions = revisions.filter((item) => matches(listed(item)));

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={profile.name}
        description={t("subtitle")}
        back={{ href: ROUTES.explore, label: t("backToExplore") }}
        leading={<PersonAvatar name={profile.name} photoUrl={profile.photoUrl} size="md" tone="brand" />}
        meta={
          profile.rating !== null ? (
            <Badge variant="neutral">{tCard("rating", { value: formatRating(profile.rating, locale) })}</Badge>
          ) : undefined
        }
      />

      {why ? <TeacherProfilePreviewNote why={why} /> : null}

      <TeacherProfileAbout
        bio={profile.bio}
        subjects={distinctLabels(classes.map((item) => catalogLabelWithSelection(locale, item.subject)))}
        grades={distinctLabels(classes.map((item) => catalogLabelWithSelection(locale, item.grade)))}
      />

      {profile.branches.length === 0 ? (
        <TeacherProfileEmpty />
      ) : (
        <ListedFiltersBar view={view} path={ROUTES.exploreTeacherProfile(profile.teacherUserId)} search={false} />
      )}
      <TeacherProfileList id="teacher-classes" title={t("classesTitle")} count={shownClasses.length}>
        <PublicClassGrid classes={shownClasses} signedIn={Boolean(user)} />
      </TeacherProfileList>
      <TeacherProfileList id="teacher-revisions" title={t("revisionsTitle")} count={shownRevisions.length}>
        <ExploreRevisionGrid revisions={shownRevisions} signedIn={Boolean(user)} />
      </TeacherProfileList>
    </div>
  );
}
