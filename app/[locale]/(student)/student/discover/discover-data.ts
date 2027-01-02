import { getLocale } from "next-intl/server";
import type { SessionBookingMode, SessionBookingStatus } from "@prisma/client";

import type { DiscoverCardStatus } from "@/app/[locale]/(student)/student/discover/card-status";
import { discoverCardStatus } from "@/app/[locale]/(student)/student/discover/card-status";
import { branchName } from "@/lib/branch-name";
import { isAtCapacity, type SeatStatus } from "@/lib/capacity";
import { catalogLabelWithSelection } from "@/lib/catalog";
import { mapWithConcurrency } from "@/lib/concurrency";
import { currentBranchPause } from "@/lib/db/branch-pauses";
import type { StudyTarget } from "@/lib/db/account-study";
import { prisma } from "@/lib/db/client";
import {
  discoverCenterLocation,
  discoverClassesForCenter,
  teacherDisplayNames,
  teacherPhotoKeys,
  type DiscoverClassRow,
} from "@/lib/db/discover";
import { discoverableBy, listListedBranches } from "@/lib/db/platform";
import { teacherRatingAverage, teacherRatingAverages } from "@/lib/db/ratings";
import { branchTimeZone, revisionBlocked, upcomingRevisionsAt } from "@/lib/db/revisions";
import { studentBookingsBySession } from "@/lib/db/session-bookings";
import {
  hiddenTeacherProfiles,
  pickProfilePhoto,
  teacherAccountName,
  teacherBranchIds,
  teacherMembershipAt,
  teacherProfileSettings,
  type ProfilePreviewReason,
} from "@/lib/db/teacher-profiles";
import { classRoomSetFrom } from "@/lib/db/room-sets";
import {
  studentActiveEnrollmentClassIds,
  studentBlockedRefsByCenter,
  studentReservationStatusByClass,
} from "@/lib/db/student-portal";
import type { Listed, ListedStudy } from "@/lib/listed-filters";
import { cleanAddress, safeMapUrl } from "@/lib/map-url";
import { classSeatLimit } from "@/lib/rooms";
import { ROUTES } from "@/lib/routes";
import type { OptionalSessionKind } from "@/lib/session-kinds";
import { sessionDisplayName, sessionLabelParts } from "@/lib/session-label";
import { centerLogoSrc, classImageSrc, teacherPhotoSrc } from "@/lib/storage-paths";

/**
 * Discover's one read (M8, F5; Y15 split it out so the Classes tab, the
 * Branches tab and a Discover branch page share it): every listed branch, and the
 * student's own (`listListedBranches` — `discoverableBy`, so never a PERSONAL
 * workspace; BUG4, D-BUG4-10), each read on its own through the `centerId`-scoped
 * helpers in lib/db/discover.ts and unioned here in memory (rule 1), with the
 * student's blocks, enrolments and requests applied. Names are each branch's
 * own (lib/catalog.ts, the active locale); filters stay on the global ids.
 */

export type DiscoverCard = {
  centerId: string;
  centerName: string;
  classGroupId: string;
  subjectName: string | null;
  /** UP2 — for the filters inside a branch. */
  subject: DiscoverClassRow["subject"];
  gradeName: string | null;
  /** Y15, AA4 — the branch's own name for the class's education system. */
  systemName: string | null;
  /** BUG3 — what the class is for, to ask a student of another grade or system. */
  study: StudyTarget;
  teacherUserId: string;
  teacherName: string;
  /** Y16 — the teacher's profile, or null when they hid it. */
  teacherHref: string | null;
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
  educationSystemId,
  centerId,
}: {
  userId: string;
  locale: string;
  subjectId?: string;
  gradeId?: string;
  /** AA4 */
  educationSystemId?: string;
  /** Y15 — one branch only (the Branch filter, or a Discover branch page). */
  centerId?: string;
}): Promise<{ cards: DiscoverCard[]; branches: DiscoverBranch[]; allBranches: { id: string; name: string }[] }> {
  const [allCenters, blockedByCenter, reservationByClass, enrolledClassIds] = await Promise.all([
    listListedBranches(prisma, userId),
    studentBlockedRefsByCenter(prisma, userId),
    studentReservationStatusByClass(prisma, userId),
    studentActiveEnrollmentClassIds(prisma, userId),
  ]);
  const centers = centerId ? allCenters.filter((center) => center.id === centerId) : allCenters;

  // SEC-32: at most DISCOVER_CENTER_CONCURRENCY centres in flight at once.
  const perCenter = await mapWithConcurrency(centers, DISCOVER_CENTER_CONCURRENCY, async (center) => {
    const classes = await discoverClassesForCenter(prisma, center.id, { subjectId, gradeId, educationSystemId });
    const teacherIds = [...new Set(classes.map((row) => row.teacherId))];
    const [teacherNames, photoKeys, pause, location] = await Promise.all([
      teacherDisplayNames(prisma, center.id, teacherIds, await getLocale()),
      teacherPhotoKeys(prisma, center.id, teacherIds),
      currentBranchPause(prisma, center.id),
      discoverCenterLocation(prisma, center.id, userId),
    ]);
    return { center, classes, teacherNames, photoKeys, pausedUntil: pause?.endDate ?? null, location };
  });

  // Ratings are platform-wide by teacherId (M17) — one batched lookup.
  const allTeacherIds = [...new Set(perCenter.flatMap(({ classes }) => classes.map((row) => row.teacherId)))];
  const [teacherRatings, hiddenProfiles] = await Promise.all([
    teacherRatingAverages(prisma, allTeacherIds),
    // Y16 (D-Y16): a teacher who hid their profile is not linked.
    hiddenTeacherProfiles(prisma, allTeacherIds),
  ]);

  const cards: DiscoverCard[] = [];
  const branches: DiscoverBranch[] = [];

  for (const { center, classes, teacherNames, photoKeys, pausedUntil, location } of perCenter) {
    const blocked = blockedByCenter.get(center.id);
    const name = branchName(center, locale);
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
        subject: row.subject,
        gradeName: catalogLabelWithSelection(locale, row.grade),
        systemName: catalogLabelWithSelection(locale, row.educationSystem),
        study: { grade: row.grade, educationSystem: row.educationSystem },
        teacherUserId: row.teacherId,
        teacherName: teacherNames.get(row.teacherId) ?? "—",
        teacherHref: hiddenProfiles.has(row.teacherId) ? null : ROUTES.studentDiscoverTeacher(row.teacherId),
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
      .map((center) => ({ id: center.id, name: branchName(center, locale) }))
      .sort((a, b) => a.name.localeCompare(b.name, locale)),
  };
}

/** UP2 — a card or a revision, as the filters read it. */
export const listedOf = (item: DiscoverCard | DiscoverRevision): Listed => ({
  branchId: item.centerId,
  branchName: item.centerName,
  teacherUserId: item.teacherUserId,
  teacherName: item.teacherName,
  subject: item.subject,
  grade: item.study.grade,
  educationSystem: item.study.educationSystem,
  title: "name" in item ? item.name : null,
});

// ── Revisions (Y16, D-Y16) ──────────────────────────────────────────────────

export type DiscoverRevision = {
  /** The session id. */
  id: string;
  /** BUG7 — a revision or an exam. */
  kind: OptionalSessionKind;
  centerId: string;
  centerName: string;
  /** Y17: a class revision's class (null: one-time) — the clash check skips the student's own class. */
  classGroupId: string | null;
  date: Date;
  startTime: string;
  endTime: string;
  /** A one-time revision's title, else its subject · grade (the branch's own names). */
  name: string;
  subjectName: string | null;
  subject: ListedStudy | null;
  gradeName: string | null;
  /** BUG3 — the revision's own grade and system, or its class's. */
  study: StudyTarget;
  teacherUserId: string;
  /** The branch's own name for the teacher (rule 4). */
  teacherName: string;
  /** Their profile, or null when they hid it (Discover has no per-branch teacher page). */
  teacherHref: string | null;
  /** Piastres — the revision's own price. */
  price: number;
  bookingMode: SessionBookingMode;
  seats: SeatStatus;
  /** This student's own open booking on it, if any. */
  myBooking: { id: string; status: SessionBookingStatus } | null;
  pausedUntil: Date | null;
};

/**
 * Discover's revisions (Y16): every branch Discover shows this student
 * (`discoverableBy`, so `BRANCH_ONLY`) — or one — each read on its own (`upcomingRevisionsAt`,
 * centre-scoped) and unioned in memory, soonest first, with the student's
 * blocks applied and their own bookings attached.
 */
export async function loadDiscoverRevisions({
  userId,
  locale,
  centerId,
  subjectId,
  gradeId,
  educationSystemId,
  date,
  teacherId,
  sessionId,
}: {
  userId: string;
  locale: string;
  centerId?: string;
  subjectId?: string;
  gradeId?: string;
  educationSystemId?: string;
  date?: Date;
  teacherId?: string;
  sessionId?: string;
}): Promise<DiscoverRevision[]> {
  const now = new Date();
  const [allCenters, blockedByCenter] = await Promise.all([
    listListedBranches(prisma, userId),
    studentBlockedRefsByCenter(prisma, userId),
  ]);
  const centers = centerId ? allCenters.filter((center) => center.id === centerId) : allCenters;

  const perCenter = await mapWithConcurrency(centers, DISCOVER_CENTER_CONCURRENCY, async (center) => {
    const timeZone = await branchTimeZone(prisma, center.id);
    const blocked = blockedByCenter.get(center.id);
    const rows = (
      await upcomingRevisionsAt(prisma, center.id, timeZone, now, { subjectId, gradeId, educationSystemId, date, teacherId, sessionId })
    ).filter((row) => !revisionBlocked(row, blocked));
    const [names, mine, pause] = await Promise.all([
      teacherDisplayNames(prisma, center.id, [...new Set(rows.map((row) => row.teacherUserId))], await getLocale()),
      studentBookingsBySession(
        prisma,
        center.id,
        userId,
        rows.map((row) => row.id),
      ),
      currentBranchPause(prisma, center.id),
    ]);
    return { center, rows, names, mine, pausedUntil: pause?.endDate ?? null };
  });

  const hidden = await hiddenTeacherProfiles(prisma, [
    ...new Set(perCenter.flatMap(({ rows }) => rows.map((row) => row.teacherUserId))),
  ]);

  return perCenter
    .flatMap(({ center, rows, names, mine, pausedUntil }) =>
      rows.map((row): DiscoverRevision => {
        const subjectName = catalogLabelWithSelection(locale, row.subject);
        // With its education system (AA4): "Grade 10 · IGCSE".
        const { gradeName } = sessionLabelParts(locale, { grade: row.grade, educationSystem: row.educationSystem });
        const booking = mine.get(row.id);
        return {
          id: row.id,
          kind: row.kind,
          centerId: center.id,
          centerName: branchName(center, locale),
          classGroupId: row.classGroupId,
          date: row.date,
          startTime: row.startTime,
          endTime: row.endTime,
          name: sessionDisplayName(locale, row),
          subjectName,
          subject: row.subject,
          gradeName,
          study: { grade: row.grade, educationSystem: row.educationSystem },
          teacherUserId: row.teacherUserId,
          teacherName: names.get(row.teacherUserId) ?? "—",
          teacherHref: hidden.has(row.teacherUserId) ? null : ROUTES.studentDiscoverTeacher(row.teacherUserId),
          price: row.price,
          bookingMode: row.bookingMode,
          seats: row.seats,
          myBooking:
            booking && (booking.status === "PENDING" || booking.status === "CONFIRMED") ? booking : null,
          pausedUntil,
        };
      }),
    )
    .sort((a, b) => a.date.getTime() - b.date.getTime() || a.startTime.localeCompare(b.startTime));
}

// ── A teacher's profile (Y16, D-Y16) ────────────────────────────────────────

export type DiscoverTeacherProfile = {
  teacherUserId: string;
  /** The account's own name (the platform-wide default the teacher set). */
  name: string;
  bio: string | null;
  photoUrl: string | null;
  /** Average out of 5 — never a count. */
  rating: number | null;
  /** Set only for the teacher themselves, while a guest cannot open the page. */
  preview: ProfilePreviewReason | null;
  branches: { id: string; name: string; cards: DiscoverCard[]; revisions: DiscoverRevision[] }[];
};

/**
 * A teacher's profile on Discover, under Explore's rules (BUG4, note 23): it
 * opens while the teacher is active at a branch Discover shows this student and
 * has not hidden it, and names the branches where this student can see an open class or an upcoming
 * revision of theirs — the same cards and revisions the rest of Discover shows,
 * blocks applied. With none, the page says so. Its own teacher, when nobody else
 * can open it, gets it with `preview`: why.
 */
export async function loadDiscoverTeacherProfile({
  userId,
  locale,
  teacherUserId,
}: {
  userId: string;
  locale: string;
  teacherUserId: string;
}): Promise<DiscoverTeacherProfile | null> {
  if (!teacherUserId || teacherUserId.length > 64) return null;
  const own = teacherUserId === userId;
  const settings = await teacherProfileSettings(prisma, teacherUserId);
  if (!settings.visible && !own) return null;
  const centerIds = await teacherBranchIds(prisma, teacherUserId, discoverableBy(userId));
  if (centerIds.length === 0 && (!own || (await teacherBranchIds(prisma, teacherUserId, {})).length === 0)) return null;
  const preview: ProfilePreviewReason | null = !settings.visible ? "hidden" : centerIds.length === 0 ? "notListed" : null;

  const perBranch = await mapWithConcurrency(centerIds, DISCOVER_CENTER_CONCURRENCY, async (centerId) => {
    const [discover, revisions, membership] = await Promise.all([
      loadDiscover({ userId, locale, centerId }),
      loadDiscoverRevisions({ userId, locale, centerId, teacherId: teacherUserId }),
      teacherMembershipAt(prisma, centerId, teacherUserId),
    ]);
    const branch = discover.branches[0];
    const cards = discover.cards.filter((card) => card.teacherUserId === teacherUserId);
    return branch ? { id: branch.id, name: branch.name, cards, revisions, membership } : null;
  });
  const listed = perBranch.filter((entry): entry is NonNullable<typeof entry> => entry !== null);
  const branches = listed
    .filter((entry) => entry.cards.length > 0 || entry.revisions.length > 0)
    .sort((a, b) => a.name.localeCompare(b.name, locale));

  const photo = pickProfilePhoto(
    listed.flatMap((entry) =>
      entry.membership
        ? [{ centerId: entry.id, membershipId: entry.membership.id, photoKey: entry.membership.photoKey }]
        : [],
    ),
    settings.photoMembershipId,
  );
  const [name, rating] = await Promise.all([
    teacherAccountName(prisma, teacherUserId, await getLocale()),
    teacherRatingAverage(prisma, teacherUserId),
  ]);
  if (!name) return null;
  return {
    teacherUserId,
    name,
    bio: settings.bio,
    photoUrl: photo ? teacherPhotoSrc(photo.centerId, teacherUserId, photo.photoKey) : null,
    rating: rating.average,
    preview,
    branches: branches.map(({ id, name: branchLabel, cards, revisions }) => ({ id, name: branchLabel, cards, revisions })),
  };
}
