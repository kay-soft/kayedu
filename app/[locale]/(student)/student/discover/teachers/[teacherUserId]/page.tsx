import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";

import { DiscoverCardGrid } from "@/app/[locale]/(student)/student/discover/discover-card-grid";
import { listedOf, loadDiscoverTeacherProfile } from "@/app/[locale]/(student)/student/discover/discover-data";
import { DiscoverRevisionGrid } from "@/app/[locale]/(student)/student/discover/discover-revision-grid";
import {
  distinctLabels,
  TeacherProfileAbout,
  TeacherProfileEmpty,
  TeacherProfileList,
  TeacherProfilePreviewNote,
} from "@/components/explore/teacher-profile-header";
import { ListedFiltersBar } from "@/components/explore/listed-filters-bar";
import { PageHeader } from "@/components/shared/page-header";
import { PersonAvatar } from "@/components/shared/person-avatar";
import { Badge } from "@/components/ui/badge";
import { requireStudentUser } from "@/lib/auth/tenant";
import { formatRating } from "@/lib/format";
import { listedFilters, type ListedParam } from "@/lib/listed-filters";
import { ROUTES } from "@/lib/routes";

const PARAMS: readonly ListedParam[] = ["branch", "grade", "system", "subject"];

/**
 * A teacher's profile on Discover (Y16, D-Y16): the account's own name, the
 * chosen photo, the bio, what they teach, the rating average (no count), and
 * their open classes and upcoming revisions — at every listed branch and the
 * student's own, their blocks applied; each card names its branch, and UP2
 * (D-UP2-5) filters them by what this teacher really has. BUG4 (note 23): with nothing open it
 * says so; a hidden profile is a 404, except for its own teacher.
 */
export default async function StudentDiscoverTeacherPage({
  params,
  searchParams,
}: {
  params: Promise<{ teacherUserId: string }>;
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const session = await requireStudentUser();
  const { teacherUserId } = await params;
  const locale = await getLocale();
  const profile = await loadDiscoverTeacherProfile({
    userId: session.user.id,
    locale,
    teacherUserId: decodeURIComponent(teacherUserId),
  });
  if (!profile) notFound();

  const t = await getTranslations("TeacherPublicProfile");
  const tCard = await getTranslations("Explore.card");
  const cards = profile.branches.flatMap((branch) => branch.cards);
  const revisions = profile.branches.flatMap((branch) => branch.revisions).sort((a, b) => a.date.getTime() - b.date.getTime() || a.startTime.localeCompare(b.startTime));
  const { view, matches } = listedFilters({ ...(await searchParams), q: undefined }, [...cards, ...revisions].map(listedOf), { locale, params: PARAMS });
  const shownCards = cards.filter((card) => matches(listedOf(card)));
  const shownRevisions = revisions.filter((revision) => matches(listedOf(revision)));

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={profile.name}
        description={t("subtitle")}
        back={{ href: ROUTES.studentDiscover, label: t("backToDiscover") }}
        leading={<PersonAvatar name={profile.name} photoUrl={profile.photoUrl} size="md" tone="brand" />}
        meta={
          profile.rating !== null ? (
            <Badge variant="neutral">{tCard("rating", { value: formatRating(profile.rating, locale) })}</Badge>
          ) : undefined
        }
      />

      {profile.preview ? <TeacherProfilePreviewNote why={profile.preview} /> : null}

      <TeacherProfileAbout
        bio={profile.bio}
        subjects={distinctLabels(cards.map((card) => card.subjectName))}
        grades={distinctLabels(cards.map((card) => card.gradeName))}
      />

      {profile.branches.length === 0 ? (
        <TeacherProfileEmpty />
      ) : (
        <ListedFiltersBar view={view} path={ROUTES.studentDiscoverTeacher(profile.teacherUserId)} search={false} />
      )}
      <TeacherProfileList id="teacher-classes" title={t("classesTitle")} count={shownCards.length}>
        <DiscoverCardGrid cards={shownCards} />
      </TeacherProfileList>
      <TeacherProfileList id="teacher-revisions" title={t("revisionsTitle")} count={shownRevisions.length}>
        <DiscoverRevisionGrid revisions={shownRevisions} />
      </TeacherProfileList>
    </div>
  );
}
