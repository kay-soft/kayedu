import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";

import { DiscoverCardGrid } from "@/app/[locale]/(student)/student/discover/discover-card-grid";
import { loadDiscoverTeacherProfile } from "@/app/[locale]/(student)/student/discover/discover-data";
import { DiscoverRevisionGrid } from "@/app/[locale]/(student)/student/discover/discover-revision-grid";
import {
  distinctLabels,
  TeacherProfileAbout,
  TeacherProfileEmpty,
  TeacherProfilePreviewNote,
} from "@/components/explore/teacher-profile-header";
import { PageHeader } from "@/components/shared/page-header";
import { PersonAvatar } from "@/components/shared/person-avatar";
import { Badge } from "@/components/ui/badge";
import { requireStudentUser } from "@/lib/auth/tenant";
import { formatRating } from "@/lib/format";
import { Link } from "@/lib/i18n/navigation";
import { ROUTES } from "@/lib/routes";

/**
 * A teacher's profile on Discover (Y16, D-Y16): the account's own name, the
 * chosen photo, the bio, what they teach, the rating average (no count), and
 * their open classes and upcoming revisions grouped by branch — every listed
 * branch and the student's own, their blocks applied. BUG4 (note 23): with nothing open it
 * says so; a hidden profile is a 404, except for its own teacher.
 */
export default async function StudentDiscoverTeacherPage({
  params,
}: {
  params: Promise<{ teacherUserId: string }>;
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

      {profile.branches.length === 0 ? <TeacherProfileEmpty /> : null}
      {profile.branches.map((branch) => (
        <section key={branch.id} aria-labelledby={`teacher-branch-${branch.id}`} className="flex flex-col gap-4">
          <h2 id={`teacher-branch-${branch.id}`} className="text-lg font-semibold text-text-primary">
            <Link
              href={ROUTES.studentDiscoverBranch(branch.id)}
              className="rounded-sm focus-ring hover:text-brand hover:underline"
            >
              {branch.name}
            </Link>
          </h2>
          {branch.cards.length > 0 ? (
            <div className="flex flex-col gap-3">
              <h3 className="text-sm font-medium text-text-secondary">{t("classesTitle")}</h3>
              <DiscoverCardGrid cards={branch.cards} />
            </div>
          ) : null}
          {branch.revisions.length > 0 ? (
            <div className="flex flex-col gap-3">
              <h3 className="text-sm font-medium text-text-secondary">{t("revisionsTitle")}</h3>
              <DiscoverRevisionGrid revisions={branch.revisions} />
            </div>
          ) : null}
        </section>
      ))}
    </div>
  );
}
