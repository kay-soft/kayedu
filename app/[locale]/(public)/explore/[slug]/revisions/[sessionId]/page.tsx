import { cache } from "react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";

import { exploreTeacherHref, publicRevisionName, RevisionBookingLink } from "@/components/explore/explore-revisions";
import { seatBadge } from "@/components/explore/enrol-action";
import { RevisionDetail } from "@/components/explore/revision-detail";
import { PageHeader } from "@/components/shared/page-header";
import { SessionKindBadge } from "@/components/shared/session-kind-badge";
import { getCurrentUser } from "@/lib/auth/session";
import { branchName } from "@/lib/branch-name";
import { catalogLabelWithSelection } from "@/lib/catalog";
import { prisma } from "@/lib/db/client";
import { hiddenPublicProfiles, publicBranchBySlug, publicRevisionById } from "@/lib/db/public-catalog";
import { ROUTES } from "@/lib/routes";
import { optionalKind, sessionLabelParts } from "@/lib/session-label";

type Params = { params: Promise<{ slug: string; sessionId: string }> };

/** Once per request — the metadata and the page share it. */
const load = cache(async (slug: string, sessionId: string) => {
  const branch = await publicBranchBySlug(prisma, decodeURIComponent(slug));
  if (!branch) return null;
  const revision = await publicRevisionById(prisma, branch, decodeURIComponent(sessionId), new Date(), await getLocale());
  return revision ? { branch, revision } : null;
});

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { slug, sessionId } = await params;
  const found = await load(slug, sessionId);
  if (!found) return {};
  const locale = await getLocale();
  return { title: `${publicRevisionName(locale, found.revision)} · ${branchName(found.branch, locale)}` };
}

/**
 * An upcoming revision at a listed branch (Y16, D-Y16): the day and time, the
 * subject and grade (the branch's names), the teacher, the price and the seats
 * as a status. **Book** goes to the signed-in revision page (a guest signs in
 * first and comes back there). Anything not upcoming, or not at a listed
 * branch, is a 404.
 */
export default async function ExploreRevisionPage({ params }: Params) {
  const { slug, sessionId } = await params;
  const found = await load(slug, sessionId);
  if (!found) notFound();
  const { branch, revision } = found;

  const locale = await getLocale();
  const t = await getTranslations("Revisions");
  const user = await getCurrentUser();
  const name = branchName(branch, locale);
  const hidden = await hiddenPublicProfiles(prisma, [revision.teacherUserId]);

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={publicRevisionName(locale, revision)}
        description={name}
        back={{ href: ROUTES.exploreRevisions, label: t("backToRevisions") }}
        meta={<SessionKindBadge kind={optionalKind(revision)} />}
      />
      <RevisionDetail
        branch={{
          name,
          href: ROUTES.exploreBranch(branch.slug),
          logoUrl: branch.logoUrl,
          themeColor: branch.themeColor,
          pausedUntil: branch.pausedUntil,
        }}
        teacher={{
          name: revision.teacherName,
          href: exploreTeacherHref(branch.slug, revision.teacherUserId, hidden),
          rating: null,
        }}
        subjectName={catalogLabelWithSelection(locale, revision.subject)}
        gradeName={sessionLabelParts(locale, revision).gradeName}
        date={revision.date}
        startTime={revision.startTime}
        endTime={revision.endTime}
        price={revision.price}
        bookingMode={revision.bookingMode}
        badge={await seatBadge(revision.seats)}
        action={<RevisionBookingLink revision={revision} branchId={branch.id} signedIn={Boolean(user)} />}
      />
    </div>
  );
}
