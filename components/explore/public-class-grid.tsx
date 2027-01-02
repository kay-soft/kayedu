import { getLocale } from "next-intl/server";

import { ClassCard, ClassCardGrid } from "@/components/explore/class-card";
import { EnrolAction, seatBadge } from "@/components/explore/enrol-action";
import { exploreTeacherHref } from "@/components/explore/explore-revisions";
import { branchName } from "@/lib/branch-name";
import { catalogLabelWithSelection } from "@/lib/catalog";
import type { PublicClassWithBranch } from "@/lib/db/public-catalog";
import { ROUTES } from "@/lib/routes";

/**
 * Explore's class cards, one renderer for its four pages (UP2). A name leads to
 * its page unless that is the page being read: `branchLink` off on a branch's
 * own page, `hidden` left out on a teacher's.
 */
export async function PublicClassGrid({
  classes,
  hidden,
  signedIn,
  branchLink = true,
}: {
  classes: readonly PublicClassWithBranch[];
  /** Teachers who hid their profile. Left out: the teacher's name is no link. */
  hidden?: Set<string>;
  signedIn: boolean;
  branchLink?: boolean;
}) {
  const locale = await getLocale();
  return (
    <ClassCardGrid>
      {await Promise.all(
        classes.map(async (item) => {
          const href = ROUTES.exploreClass(item.branch.slug, item.id);
          const name = branchName(item.branch, locale);
          return (
            <ClassCard
              key={`${item.branch.slug}:${item.id}`}
              href={href}
              subjectName={catalogLabelWithSelection(locale, item.subject)}
              branchName={name}
              branchHref={branchLink ? ROUTES.exploreBranch(item.branch.slug) : null}
              pausedUntil={item.branch.pausedUntil}
              teacherName={item.teacherName}
              teacherHref={hidden ? exploreTeacherHref(item.branch.slug, item.teacherUserId, hidden) : null}
              imageUrl={item.imageUrl}
              teacherRating={item.teacherRating}
              gradeName={catalogLabelWithSelection(locale, item.grade)}
              systemName={catalogLabelWithSelection(locale, item.educationSystem)}
              schedules={item.schedules}
              price={item.price}
              badge={await seatBadge(item.seats)}
              action={
                <EnrolAction
                  signedIn={signedIn}
                  centerId={item.branch.id}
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
  );
}
