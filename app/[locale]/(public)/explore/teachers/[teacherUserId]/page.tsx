import { cache } from "react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";

import { ClassCard, ClassCardGrid } from "@/components/explore/class-card";
import { EnrolAction, seatBadge } from "@/components/explore/enrol-action";
import { ExploreRevisionGrid } from "@/components/explore/explore-revisions";
import { distinctLabels, TeacherProfileAbout } from "@/components/explore/teacher-profile-header";
import { PageHeader } from "@/components/shared/page-header";
import { PersonAvatar } from "@/components/shared/person-avatar";
import { Badge } from "@/components/ui/badge";
import { getCurrentUser } from "@/lib/auth/session";
import { branchName } from "@/lib/branch-name";
import { catalogLabelWithSelection } from "@/lib/catalog";
import { prisma } from "@/lib/db/client";
import { publicTeacherProfile } from "@/lib/db/public-catalog";
import { formatRating } from "@/lib/format";
import { Link } from "@/lib/i18n/navigation";
import { ROUTES } from "@/lib/routes";

type Params = { params: Promise<{ teacherUserId: string }> };

/** Once per request — the metadata and the page share it. */
const load = cache(async (teacherUserId: string) =>
  publicTeacherProfile(prisma, decodeURIComponent(teacherUserId), new Date(), await getLocale()),
);

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { teacherUserId } = await params;
  const profile = await load(teacherUserId);
  return profile ? { title: profile.name } : {};
}

/**
 * A teacher's public profile (Y16, D-Y16): the account's own name, the chosen
 * photo, the bio, what they teach (the subjects and grades of their open
 * classes, each branch's names), the rating average (no count), and their
 * open classes and upcoming revisions grouped by **listed** branch. Never a
 * phone, an email, a student, money other than prices, or a PERSONAL
 * workspace. A hidden profile, or one with nothing listed, is a 404.
 */
export default async function ExploreTeacherProfilePage({ params }: Params) {
  const { teacherUserId } = await params;
  const profile = await load(teacherUserId);
  if (!profile) notFound();

  const locale = await getLocale();
  const t = await getTranslations("TeacherPublicProfile");
  const tCard = await getTranslations("Explore.card");
  const user = await getCurrentUser();
  const classes = profile.branches.flatMap((entry) => entry.classes);
  const self = new Set<string>();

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

      <TeacherProfileAbout
        bio={profile.bio}
        subjects={distinctLabels(classes.map((item) => catalogLabelWithSelection(locale, item.subject)))}
        grades={distinctLabels(classes.map((item) => catalogLabelWithSelection(locale, item.grade)))}
      />

      {await Promise.all(
        profile.branches.map(async ({ branch, classes: branchClasses, revisions }) => {
          const name = branchName(locale, branch);
          return (
            <section key={branch.slug} aria-labelledby={`teacher-branch-${branch.slug}`} className="flex flex-col gap-4">
              <h2 id={`teacher-branch-${branch.slug}`} className="text-lg font-semibold text-text-primary">
                <Link href={ROUTES.exploreBranch(branch.slug)} className="rounded-sm focus-ring hover:text-brand hover:underline">
                  {name}
                </Link>
              </h2>
              {branchClasses.length > 0 ? (
                <div className="flex flex-col gap-3">
                  <h3 className="text-sm font-medium text-text-secondary">{t("classesTitle")}</h3>
                  <ClassCardGrid>
                    {await Promise.all(
                      branchClasses.map(async (item) => {
                        const href = ROUTES.exploreClass(branch.slug, item.id);
                        return (
                          <ClassCard
                            key={item.id}
                            href={href}
                            subjectName={catalogLabelWithSelection(locale, item.subject)}
                            branchName={name}
                            pausedUntil={branch.pausedUntil}
                            teacherName={item.teacherName}
                            imageUrl={item.imageUrl}
                            teacherRating={item.teacherRating}
                            gradeName={catalogLabelWithSelection(locale, item.grade)}
                            systemName={catalogLabelWithSelection(locale, item.grade?.educationSystem)}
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
                </div>
              ) : null}
              {revisions.length > 0 ? (
                <div className="flex flex-col gap-3">
                  <h3 className="text-sm font-medium text-text-secondary">{t("revisionsTitle")}</h3>
                  <ExploreRevisionGrid
                    revisions={revisions.map((item) => ({ ...item, branch }))}
                    hidden={self}
                    signedIn={Boolean(user)}
                  />
                </div>
              ) : null}
            </section>
          );
        }),
      )}
    </div>
  );
}
