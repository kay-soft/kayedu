import { getLocale, getTranslations } from "next-intl/server";

import { BookSessionButton, MyBookingSlot } from "@/app/[locale]/(student)/student/discover/book-session-button";
import type { DiscoverRevision } from "@/app/[locale]/(student)/student/discover/discover-data";
import { joinClashes } from "@/app/[locale]/(student)/student/classes/clashes";
import { ClassCardGrid } from "@/components/explore/class-card";
import { seatBadge } from "@/components/explore/enrol-action";
import { RevisionCard } from "@/components/explore/revision-card";
import { buildJoinSummary, sessionWhen } from "@/lib/join-summary";
import { ROUTES } from "@/lib/routes";
import { joinNumber } from "@/lib/student-number";
import { joinStudy } from "@/lib/student-study";

/**
 * A revision's action slot for the signed-in student (Y16, D-Y16): their own
 * open booking (Booked / Requested, with Cancel), else **Book** when the
 * revision takes online bookings and has a seat, else a short note (booking
 * is at the branch's desk). The booking itself is F6's path
 * (`bookSessionAction` → `requestBooking`) with the revision's own settings.
 */
export async function RevisionAction({ revision }: { revision: DiscoverRevision }) {
  const locale = await getLocale();
  const t = await getTranslations("Revisions");
  if (revision.myBooking) {
    return (
      <MyBookingSlot
        centerId={revision.centerId}
        bookingId={revision.myBooking.id}
        status={revision.myBooking.status as "PENDING" | "CONFIRMED"}
      />
    );
  }
  if (revision.bookingMode === "OFF") return <p className="text-xs text-text-muted">{t("bookingOffNote")}</p>;
  if (revision.seats === "full") return null;
  const summary = await buildJoinSummary({
    locale,
    subjectName: revision.name,
    gradeName: null,
    branch: revision.centerName,
    teacher: revision.teacherName,
    price: revision.price,
  });
  // Y17 (D-Y17 item 3): the student's own schedule on that day.
  const clashes = await joinClashes({
    kind: "session",
    centerId: revision.centerId,
    sessionId: revision.id,
    classGroupId: revision.classGroupId,
    date: revision.date,
    startTime: revision.startTime,
    endTime: revision.endTime,
  });
  return (
    <BookSessionButton
      centerId={revision.centerId}
      sessionId={revision.id}
      mode={revision.bookingMode}
      label={t("book")}
      summary={{
        ...summary,
        when: sessionWhen(locale, revision),
        clashes,
        // BUG3 (note 12): another grade or system than the student's.
        study: await joinStudy(revision.centerId, revision.study, "session"),
        number: await joinNumber(revision.centerId, revision.teacherUserId),
      }}
    />
  );
}

/** Discover's revision cards (Y16): the shared `RevisionCard`, each with the student's own action. */
export async function DiscoverRevisionGrid({ revisions, branchLink = true }: { revisions: DiscoverRevision[]; branchLink?: boolean }) {
  return (
    <ClassCardGrid>
      {await Promise.all(
        revisions.map(async (revision) => (
          <RevisionCard
            key={`${revision.centerId}:${revision.id}`}
            href={ROUTES.studentDiscoverRevision(revision.centerId, revision.id)}
            kind={revision.kind}
            name={revision.name}
            subjectName={revision.subjectName}
            gradeName={revision.gradeName}
            branchName={revision.centerName}
            branchHref={branchLink ? ROUTES.studentDiscoverBranch(revision.centerId) : null}
            teacherName={revision.teacherName}
            teacherHref={revision.teacherHref}
            date={revision.date}
            startTime={revision.startTime}
            endTime={revision.endTime}
            price={revision.price}
            badge={await seatBadge(revision.seats)}
            pausedUntil={revision.pausedUntil}
            action={<RevisionAction revision={revision} />}
          />
        )),
      )}
    </ClassCardGrid>
  );
}
