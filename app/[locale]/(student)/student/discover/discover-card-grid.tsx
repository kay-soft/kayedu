import { getLocale, getTranslations } from "next-intl/server";

import { DISCOVER_STATUS_BADGE } from "@/app/[locale]/(student)/student/discover/card-status";
import { DiscoverAction } from "@/app/[locale]/(student)/student/discover/discover-action";
import type { DiscoverCard } from "@/app/[locale]/(student)/student/discover/discover-data";
import { joinClashes } from "@/app/[locale]/(student)/student/classes/clashes";
import { ClassCard, ClassCardGrid } from "@/components/explore/class-card";
import { buildJoinSummary } from "@/lib/join-summary";
import { ROUTES } from "@/lib/routes";
import { joinNumber } from "@/lib/student-number";
import { joinStudy } from "@/lib/student-study";

/**
 * Discover's class cards (docs/04 §10): the shared `ClassCard`, each with the
 * student's own status badge and action. One renderer for the Classes tab and
 * a Discover branch page (Y15).
 */
export async function DiscoverCardGrid({ cards, branchLink = true }: { cards: DiscoverCard[]; /** Off on the branch's own page. */ branchLink?: boolean }) {
  const locale = await getLocale();
  const t = await getTranslations("StudentDiscover");

  return (
    <ClassCardGrid>
      {await Promise.all(
        cards.map(async (card) => {
          // U8 — what Enrol / Request to join confirms.
          const summary = await buildJoinSummary({
            locale,
            subjectName: card.subjectName,
            gradeName: [card.gradeName, card.systemName].filter(Boolean).join(" · ") || null,
            branch: card.centerName,
            teacher: card.teacherName,
            price: card.price,
            schedules: card.schedules,
            startDate: card.startDate,
            endDate: card.endDate,
          });
          // Y17 (D-Y17 item 3): only a card that still offers Enrol / Request to join warns.
          const joinable = card.status !== "enrolled" && card.status !== "pending" && card.status !== "full";
          const clashes = joinable
            ? await joinClashes({
                kind: "class",
                centerId: card.centerId,
                classGroupId: card.classGroupId,
                slots: card.schedules,
                startDate: card.startDate,
                endDate: card.endDate,
              })
            : [];
          // BUG3 (note 12): another grade or system than the student's.
          const study = joinable ? await joinStudy(card.centerId, card.study, "class") : [];
          // ADD7: a teacher's private student gives the branch their own number with this one.
          const number = joinable ? await joinNumber(card.centerId, card.teacherUserId) : undefined;
          return (
            <ClassCard
              key={`${card.centerId}:${card.classGroupId}`}
              href={ROUTES.studentDiscoverClass(card.centerId, card.classGroupId)}
              subjectName={card.subjectName}
              branchName={card.centerName}
              branchHref={branchLink ? ROUTES.studentDiscoverBranch(card.centerId) : null}
              pausedUntil={card.pausedUntil}
              teacherName={card.teacherName}
              teacherHref={card.teacherHref}
              imageUrl={card.imageUrl}
              teacherRating={card.teacherRating}
              gradeName={card.gradeName}
              systemName={card.systemName}
              schedules={card.schedules}
              price={card.price}
              badge={{ variant: DISCOVER_STATUS_BADGE[card.status], label: t(`status.${card.status}`) }}
              action={
                <DiscoverAction
                  status={card.status}
                  centerId={card.centerId}
                  classGroupId={card.classGroupId}
                  requiresConfirmation={card.requiresConfirmation}
                  labels={{ enrolled: t("card.enrolled"), pending: t("card.pending"), full: t("card.full") }}
                  summary={{ ...summary, clashes, study, number }}
                />
              }
            />
          );
        }),
      )}
    </ClassCardGrid>
  );
}
