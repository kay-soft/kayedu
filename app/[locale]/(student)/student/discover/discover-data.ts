import type { DiscoverCardStatus } from "@/app/[locale]/(student)/student/discover/card-status";
import { discoverCardStatus } from "@/app/[locale]/(student)/student/discover/card-status";
import { branchName } from "@/lib/branch-name";
import { isAtCapacity } from "@/lib/capacity";
import { catalogLabelWithSelection } from "@/lib/catalog";
import { mapWithConcurrency } from "@/lib/concurrency";
import { currentBranchPause } from "@/lib/db/branch-pauses";
import { prisma } from "@/lib/db/client";
import {
  discoverCenterLocation,
  discoverClassesForCenter,
  teacherDisplayNames,
  teacherPhotoKeys,
  type DiscoverClassRow,
} from "@/lib/db/discover";
import { listAccessibleCenters } from "@/lib/db/platform";
import { teacherRatingAverages } from "@/lib/db/ratings";
import { classRoomSetFrom } from "@/lib/db/room-sets";
import {
  studentActiveEnrollmentClassIds,
  studentBlockedRefsByCenter,
  studentReservationStatusByClass,
} from "@/lib/db/student-portal";
import { cleanAddress, safeMapUrl } from "@/lib/map-url";
import { classSeatLimit } from "@/lib/rooms";
import { centerLogoSrc, classImageSrc } from "@/lib/storage-paths";

/**
 * Discover's one read (M8, F5; Y15 split it out so the Classes tab, the
 * Branches tab and a Discover branch page share it): every accessible branch
 * (`listAccessibleCenters` — `ACCESSIBLE_CENTER`, so `BRANCH_ONLY`, never a
 * PERSONAL workspace), each read on its own through the `centerId`-scoped
 * helpers in lib/db/discover.ts and unioned here in memory (rule 1), with the
 * student's blocks, enrolments and requests applied. Names are each branch's
 * own (lib/catalog.ts, the active locale); filters stay on the global ids.
 */

export type DiscoverCard = {
  centerId: string;
  centerName: string;
  classGroupId: string;
  subjectName: string | null;
  gradeName: string | null;
  /** Y15 — the branch's own name for the grade's education system. */
  systemName: string | null;
  teacherUserId: string;
  teacherName: string;
  imageUrl: string | null;
  /** Average out of 5, platform-wide (M17) — never a count. */
  teacherRating: number | null;
  price: number;
  requiresConfirmation: boolean;
  schedules: DiscoverClassRow["schedules"];
  /** U8 — the class period, for the join confirmation. */
  startDate: Date;
  endDate: Date;
  status: DiscoverCardStatus;
  /** U5 — a platform admin's pause covers the branch's today (enrolment stays open). */
  pausedUntil: Date | null;
};

export type DiscoverBranch = {
  id: string;
  /** In the active locale (`branchName`). */
  name: string;
  logoUrl: string | null;
  themeColor: string;
  pausedUntil: Date | null;
  address: string | null;
  mapUrl: string | null;
  /** The classes this student would see there (open to new students, not blocked). */
  openClasses: number;
};

/** Centres whose classes load in parallel on one Discover page load (SEC-32). */
const DISCOVER_CENTER_CONCURRENCY = 5;

export async function loadDiscover({
  userId,
  locale,
  subjectId,
  gradeId,
  centerId,
}: {
  userId: string;
  locale: string;
  subjectId?: string;
  gradeId?: string;
  /** Y15 — one branch only (the Branch filter, or a Discover branch page). */
  centerId?: string;
}): Promise<{ cards: DiscoverCard[]; branches: DiscoverBranch[]; allBranches: { id: string; name: string }[] }> {
  const [allCenters, blockedByCenter, reservationByClass, enrolledClassIds] = await Promise.all([
    listAccessibleCenters(prisma),
    studentBlockedRefsByCenter(prisma, userId),
    studentReservationStatusByClass(prisma, userId),
    studentActiveEnrollmentClassIds(prisma, userId),
  ]);
  const centers = centerId ? allCenters.filter((center) => center.id === centerId) : allCenters;

  // SEC-32: at most DISCOVER_CENTER_CONCURRENCY centres in flight at once.
  const perCenter = await mapWithConcurrency(centers, DISCOVER_CENTER_CONCURRENCY, async (center) => {
    const classes = await discoverClassesForCenter(prisma, center.id, { subjectId, gradeId });
    const teacherIds = [...new Set(classes.map((row) => row.teacherId))];
    const [teacherNames, photoKeys, pause, location] = await Promise.all([
      teacherDisplayNames(prisma, center.id, teacherIds),
      teacherPhotoKeys(prisma, center.id, teacherIds),
      currentBranchPause(prisma, center.id),
      discoverCenterLocation(prisma, center.id),
    ]);
    return { center, classes, teacherNames, photoKeys, pausedUntil: pause?.endDate ?? null, location };
  });

  // Ratings are platform-wide by teacherId (M17) — one batched lookup.
  const allTeacherIds = [...new Set(perCenter.flatMap(({ classes }) => classes.map((row) => row.teacherId)))];
  const teacherRatings = await teacherRatingAverages(prisma, allTeacherIds);

  const cards: DiscoverCard[] = [];
  const branches: DiscoverBranch[] = [];

  for (const { center, classes, teacherNames, photoKeys, pausedUntil, location } of perCenter) {
    const blocked = blockedByCenter.get(center.id);
    const name = branchName(locale, center);
    let openClasses = 0;
    for (const row of classes) {
      if (blocked?.teacherIds.has(row.teacherId)) continue;
      if (blocked?.classGroupIds.has(row.id)) continue;
      openClasses += 1;

      const isEnrolled = enrolledClassIds.has(row.id);
      const isFull =
        !isEnrolled &&
        !row.requiresConfirmation &&
        isAtCapacity(row._count.enrollments, classSeatLimit(classRoomSetFrom(row).capacity, row));

      cards.push({
        pausedUntil,
        centerId: center.id,
        centerName: name,
        classGroupId: row.id,
        subjectName: catalogLabelWithSelection(locale, row.subject),
        gradeName: catalogLabelWithSelection(locale, row.grade),
        systemName: catalogLabelWithSelection(locale, row.grade?.educationSystem),
        teacherUserId: row.teacherId,
        teacherName: teacherNames.get(row.teacherId) ?? "—",
        // U9 — cover, else the teacher's photo at this branch, else null (generated look).
        imageUrl: classImageSrc(center.id, row.id, {
          coverKey: row.coverKey,
          teacherPhotoKey: photoKeys.get(row.teacherId),
        }),
        teacherRating: teacherRatings.get(row.teacherId) ?? null,
        price: row.price,
        requiresConfirmation: row.requiresConfirmation,
        schedules: row.schedules,
        startDate: row.startDate,
        endDate: row.endDate,
        status: discoverCardStatus({
          isEnrolled,
          reservationStatus: reservationByClass.get(row.id),
          isFull,
          requiresConfirmation: row.requiresConfirmation,
        }),
      });
    }
    branches.push({
      id: center.id,
      name,
      logoUrl: centerLogoSrc(center),
      themeColor: center.themeColor,
      pausedUntil,
      address: cleanAddress(location.address),
      mapUrl: safeMapUrl(location.mapUrl),
      openClasses,
    });
  }

  return {
    cards,
    branches,
    allBranches: allCenters
      .map((center) => ({ id: center.id, name: branchName(locale, center) }))
      .sort((a, b) => a.name.localeCompare(b.name, locale)),
  };
}
