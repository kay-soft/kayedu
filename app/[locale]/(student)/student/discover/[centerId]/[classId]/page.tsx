import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";

import { DiscoverAction } from "@/app/[locale]/(student)/student/discover/discover-action";
import { DISCOVER_STATUS_BADGE, discoverCardStatus } from "@/app/[locale]/(student)/student/discover/card-status";
import { UpcomingSessions } from "@/app/[locale]/(student)/student/discover/upcoming-sessions";
import { joinClashes } from "@/app/[locale]/(student)/student/classes/clashes";
import { ClassDetail } from "@/components/explore/class-detail";
import { PageHeader } from "@/components/shared/page-header";
import { requireStudentUser } from "@/lib/auth/tenant";
import { branchName } from "@/lib/branch-name";
import { isAtCapacity } from "@/lib/capacity";
import { classSeatLimit } from "@/lib/rooms";
import { catalogLabelWithSelection } from "@/lib/catalog";
import { currentBranchPause } from "@/lib/db/branch-pauses";
import { prisma } from "@/lib/db/client";
import { discoverCenter, discoverClassById, teacherDisplayNames, teacherPhotoKeys } from "@/lib/db/discover";
import { teacherRatingAverage } from "@/lib/db/ratings";
import { hiddenTeacherProfiles } from "@/lib/db/teacher-profiles";
import { buildJoinSummary } from "@/lib/join-summary";
import { classRoomSetFrom } from "@/lib/db/room-sets";
import { studentBookingsBySession, upcomingBookableSessions } from "@/lib/db/session-bookings";
import {
  studentActiveEnrollmentClassIds,
  studentBlockedRefsByCenter,
  studentPendingReservationId,
  studentReservationStatusByClass,
} from "@/lib/db/student-portal";
import { centerLogoSrc, classImageSrc } from "@/lib/storage-paths";
import { ROUTES } from "@/lib/routes";
import { joinNumber } from "@/lib/student-number";
import { joinStudy } from "@/lib/student-study";

/**
 * A Discover class for the signed-in student (F5): the same class page
 * component as Explore (`ClassDetail`), under Discover's own rules — a
 * listed branch or one of their own (BUG4, `discoverableBy`), active and accepting new
 * students, hidden when a block applies, with this student's own status.
 */
export default async function StudentDiscoverClassPage({
  params,
}: {
  params: Promise<{ centerId: string; classId: string }>;
}) {
  const session = await requireStudentUser();
  const { centerId, classId } = await params;

  const center = await discoverCenter(prisma, centerId, session.user.id);
  if (!center) notFound();
  const row = await discoverClassById(prisma, center.id, classId);
  if (!row) notFound();

  const [blockedByCenter, reservationByClass, enrolledClassIds, names, photoKeys, rating, upcoming, pendingReservationId] =
    await Promise.all([
    studentBlockedRefsByCenter(prisma, session.user.id),
    studentReservationStatusByClass(prisma, session.user.id),
    studentActiveEnrollmentClassIds(prisma, session.user.id),
    teacherDisplayNames(prisma, center.id, [row.teacherId], await getLocale()),
    teacherPhotoKeys(prisma, center.id, [row.teacherId]),
    teacherRatingAverage(prisma, row.teacherId),
    // F6 — the next sessions still open for booking, seats as a status.
    upcomingBookableSessions(prisma, center.id, row),
    // U8 — the request's own cancel, on the class page.
    studentPendingReservationId(prisma, center.id, session.user.id, row.id),
  ]);
  // Y16 (D-Y16): the teacher's name links to their profile unless they hid it.
  const hiddenProfile = (await hiddenTeacherProfiles(prisma, [row.teacherId])).has(row.teacherId);
  const myBookings = await studentBookingsBySession(
    prisma,
    center.id,
    session.user.id,
    upcoming.map((item) => item.id),
  );

  const blocked = blockedByCenter.get(center.id);
  if (blocked?.teacherIds.has(row.teacherId) || blocked?.classGroupIds.has(row.id)) notFound();

  const locale = await getLocale();
  const t = await getTranslations("StudentDiscover");
  const tExplore = await getTranslations("Explore");

  const isEnrolled = enrolledClassIds.has(row.id);
  const status = discoverCardStatus({
    isEnrolled,
    reservationStatus: reservationByClass.get(row.id),
    isFull: !isEnrolled && isAtCapacity(row._count.enrollments, classSeatLimit(classRoomSetFrom(row).capacity, row)),
    requiresConfirmation: row.requiresConfirmation,
  });
  const name = branchName(center, locale);
  // U5: "Paused until <date>" — enrolment stays open while it is paused.
  const pause = await currentBranchPause(prisma, center.id);
  const subject = catalogLabelWithSelection(locale, row.subject) ?? tExplore("class.untitled");
  // U8 — what the join dialogs confirm. Sessions state the class facts plus
  // their own date and time (UpcomingSessions adds `when`).
  const summary = await buildJoinSummary({
    locale,
    subjectName: catalogLabelWithSelection(locale, row.subject),
    gradeName: catalogLabelWithSelection(locale, row.grade),
    branch: name,
    teacher: names.get(row.teacherId) ?? "—",
    price: row.price,
    schedules: row.schedules,
    startDate: row.startDate,
    endDate: row.endDate,
  });
  // Y17 (D-Y17 item 3): Enrol / Request to join warns about the student's own schedule.
  const classClashes =
    status === "enrolled" || status === "pending" || status === "full"
      ? []
      : await joinClashes({
          kind: "class",
          centerId: center.id,
          classGroupId: row.id,
          slots: row.schedules,
          startDate: row.startDate,
          endDate: row.endDate,
        });
  // BUG3 (note 12): the class, and so each of its sessions, is for another grade or system.
  const study = isEnrolled ? [] : await joinStudy(center.id, row, "class");
  // ADD7: a teacher's private student gives the branch their own number with a class or session of another teacher.
  const number = isEnrolled ? undefined : await joinNumber(center.id, row.teacherId);

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={subject}
        description={name}
        back={{ href: ROUTES.studentDiscover, label: tExplore("backToDiscover") }}
      />

      <ClassDetail
        imageUrl={classImageSrc(center.id, row.id, { coverKey: row.coverKey, teacherPhotoKey: photoKeys.get(row.teacherId) })}
        gradeName={catalogLabelWithSelection(locale, row.grade)}
        systemName={catalogLabelWithSelection(locale, row.educationSystem)}
        branch={{ name, href: ROUTES.studentDiscoverBranch(center.id), logoUrl: centerLogoSrc(center), themeColor: center.themeColor, pausedUntil: pause?.endDate ?? null }}
        teacher={{
          name: names.get(row.teacherId) ?? "—",
          rating: rating.average,
          href: hiddenProfile ? undefined : ROUTES.studentDiscoverTeacher(row.teacherId),
        }}
        schedules={row.schedules}
        startDate={row.startDate}
        endDate={row.endDate}
        price={row.price}
        requiresConfirmation={row.requiresConfirmation}
        badge={{ variant: DISCOVER_STATUS_BADGE[status], label: t(`status.${status}`) }}
        action={
          <DiscoverAction
            status={status}
            centerId={center.id}
            classGroupId={row.id}
            requiresConfirmation={row.requiresConfirmation}
            labels={{ enrolled: t("card.enrolled"), pending: t("card.pending"), full: t("card.full") }}
            summary={{ ...summary, clashes: classClashes, study, number }}
            canLeave={isEnrolled}
            pendingReservationId={pendingReservationId}
          />
        }
      />

      <UpcomingSessions
        centerId={center.id}
        classGroupId={row.id}
        sessions={upcoming}
        mode={row.sessionBookingMode}
        enrolled={isEnrolled}
        myBookings={myBookings}
        summary={{ ...summary, schedule: undefined, period: undefined, study, number }}
      />
    </div>
  );
}
