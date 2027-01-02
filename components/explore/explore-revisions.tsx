import { CalendarCheck } from "lucide-react";
import { getLocale, getTranslations } from "next-intl/server";

import { ClassCardGrid } from "@/components/explore/class-card";
import { seatBadge } from "@/components/explore/enrol-action";
import { RevisionCard } from "@/components/explore/revision-card";
import { LinkButton } from "@/components/shared/link-button";
import { branchName } from "@/lib/branch-name";
import { catalogLabelWithSelection } from "@/lib/catalog";
import type { PublicBranch, PublicRevision } from "@/lib/db/public-catalog";
import { ROUTES } from "@/lib/routes";
import { sessionDisplayName, sessionLabelParts } from "@/lib/session-label";

/**
 * Where a teacher's name links on Explore (Y16, D-Y16): their profile, or —
 * when they hid it — their page at this branch, as before Y16.
 */
export function exploreTeacherHref(slug: string, teacherUserId: string, hidden: Set<string>): string {
  return hidden.has(teacherUserId) ? ROUTES.exploreTeacher(slug, teacherUserId) : ROUTES.exploreTeacherProfile(teacherUserId);
}

/** A public revision's display name: a one-time revision's title, else subject · grade (the branch's names). */
export function publicRevisionName(locale: string, revision: PublicRevision): string {
  return sessionDisplayName(locale, revision);
}

/**
 * "Book" on a public revision (Y16): the public catalog reads no booking, so
 * this links to the signed-in revision page — through sign-in for a guest, who
 * comes back there (`?next=`), the F6 pattern. Booking Off: a note (book at
 * the branch's desk); full: nothing.
 */
export async function RevisionBookingLink({
  revision,
  branchId,
  signedIn,
}: {
  revision: Pick<PublicRevision, "id" | "bookingMode" | "seats">;
  branchId: string;
  signedIn: boolean;
}) {
  const t = await getTranslations("Revisions");
  if (revision.bookingMode === "OFF") return <p className="text-xs text-text-muted">{t("bookingOffNote")}</p>;
  if (revision.seats === "full") return null;
  const target = ROUTES.studentDiscoverRevision(branchId, revision.id);
  return (
    <LinkButton
      href={signedIn ? target : `${ROUTES.login}?next=${encodeURIComponent(target)}`}
      variant="outline"
      className="h-11 w-full border-brand/50 text-brand hover:border-brand hover:bg-brand/10 hover:text-brand sm:w-auto"
    >
      <CalendarCheck className="size-4" aria-hidden />
      {signedIn ? t("book") : t("signInToBook")}
    </LinkButton>
  );
}

/** Explore's revision cards (Y16): one per revision, each with its branch's own names. */
export async function ExploreRevisionGrid({
  revisions,
  hidden,
  signedIn,
  branchLink = true,
}: {
  revisions: (PublicRevision & { branch: PublicBranch })[];
  /** Teachers who hid their profile. Left out: the teacher's name is no link (their own page). */
  hidden?: Set<string>;
  signedIn: boolean;
  /** Off on the branch's own page. */
  branchLink?: boolean;
}) {
  const locale = await getLocale();
  return (
    <ClassCardGrid>
      {await Promise.all(
        revisions.map(async (revision) => (
          <RevisionCard
            key={`${revision.branch.slug}:${revision.id}`}
            href={ROUTES.exploreRevision(revision.branch.slug, revision.id)}
            kind={revision.kind}
            name={publicRevisionName(locale, revision)}
            subjectName={catalogLabelWithSelection(locale, revision.subject)}
            gradeName={sessionLabelParts(locale, revision).gradeName}
            branchName={branchName(revision.branch, locale)}
            branchHref={branchLink ? ROUTES.exploreBranch(revision.branch.slug) : null}
            teacherName={revision.teacherName}
            teacherHref={hidden ? exploreTeacherHref(revision.branch.slug, revision.teacherUserId, hidden) : null}
            date={revision.date}
            startTime={revision.startTime}
            endTime={revision.endTime}
            price={revision.price}
            badge={await seatBadge(revision.seats)}
            pausedUntil={revision.branch.pausedUntil}
            action={<RevisionBookingLink revision={revision} branchId={revision.branch.id} signedIn={signedIn} />}
          />
        )),
      )}
    </ClassCardGrid>
  );
}
