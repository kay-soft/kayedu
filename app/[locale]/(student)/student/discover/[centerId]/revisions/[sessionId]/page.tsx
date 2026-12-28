import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";

import { loadDiscoverRevisions } from "@/app/[locale]/(student)/student/discover/discover-data";
import { RevisionAction } from "@/app/[locale]/(student)/student/discover/discover-revision-grid";
import { seatBadge } from "@/components/explore/enrol-action";
import { RevisionDetail } from "@/components/explore/revision-detail";
import { PageHeader } from "@/components/shared/page-header";
import { SessionKindBadge } from "@/components/shared/session-kind-badge";
import { requireStudentUser } from "@/lib/auth/tenant";
import { prisma } from "@/lib/db/client";
import { discoverCenter } from "@/lib/db/discover";
import { teacherRatingAverage } from "@/lib/db/ratings";
import { ROUTES } from "@/lib/routes";
import { optionalKind } from "@/lib/session-label";
import { centerLogoSrc } from "@/lib/storage-paths";

/**
 * A revision for the signed-in student (Y16, D-Y16): a listed branch or one of
 * their own (`discoverCenter` — `discoverableBy`, never a PERSONAL workspace), an
 * upcoming REVISION there, hidden when a block applies (`loadDiscoverRevisions`
 * applies them). **Book** is F6's path with the revision's own settings — an
 * enrolled student may book too; nobody needs to be enrolled.
 */
export default async function StudentDiscoverRevisionPage({
  params,
}: {
  params: Promise<{ centerId: string; sessionId: string }>;
}) {
  const session = await requireStudentUser();
  const { centerId, sessionId } = await params;
  const center = await discoverCenter(prisma, centerId, session.user.id);
  if (!center) notFound();

  const locale = await getLocale();
  const [revision] = await loadDiscoverRevisions({ userId: session.user.id, locale, centerId: center.id, sessionId });
  if (!revision) notFound();

  const t = await getTranslations("Revisions");
  const rating = await teacherRatingAverage(prisma, revision.teacherUserId);

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={revision.name}
        description={revision.centerName}
        back={{ href: ROUTES.studentDiscoverRevisions, label: t("backToRevisions") }}
        meta={<SessionKindBadge kind={optionalKind(revision)} />}
      />
      <RevisionDetail
        branch={{
          name: revision.centerName,
          href: ROUTES.studentDiscoverBranch(center.id),
          logoUrl: centerLogoSrc(center),
          themeColor: center.themeColor,
          pausedUntil: revision.pausedUntil,
        }}
        teacher={{ name: revision.teacherName, href: revision.teacherHref, rating: rating.average }}
        subjectName={revision.subjectName}
        gradeName={revision.gradeName}
        date={revision.date}
        startTime={revision.startTime}
        endTime={revision.endTime}
        price={revision.price}
        bookingMode={revision.bookingMode}
        badge={await seatBadge(revision.seats)}
        action={<RevisionAction revision={revision} />}
      />
    </div>
  );
}
