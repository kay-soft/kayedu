import { getLocale, getTranslations } from "next-intl/server";
import { SearchX } from "lucide-react";

import { DiscoverFilters } from "@/app/[locale]/(student)/student/discover/discover-filters";
import { DiscoverAction } from "@/app/[locale]/(student)/student/discover/discover-action";
import { Pagination } from "@/components/center/pagination";
import { PageHeader } from "@/components/shared/page-header";
import { ClassCard, ClassCardGrid } from "@/components/explore/class-card";
import {
  DISCOVER_STATUS_BADGE,
  discoverCardStatus,
  type DiscoverCardStatus,
} from "@/app/[locale]/(student)/student/discover/card-status";
import { requireStudentUser } from "@/lib/auth/tenant";
import { listCatalogGrades, listCatalogSubjects } from "@/lib/db/catalog";
import { prisma } from "@/lib/db/client";
import {
  discoverClassesForCenter,
  teacherDisplayNames,
  teacherPhotoKeys,
  type DiscoverClassRow,
} from "@/lib/db/discover";
import { teacherRatingAverages } from "@/lib/db/ratings";
import {
  studentActiveEnrollmentClassIds,
  studentBlockedRefsByCenter,
  studentReservationStatusByClass,
} from "@/lib/db/student-portal";
import { isAtCapacity } from "@/lib/capacity";
import { classSeatLimit } from "@/lib/rooms";
import { classRoomSetFrom } from "@/lib/db/room-sets";
import { catalogLabel, catalogLabelWithSelection } from "@/lib/catalog";
import { mapWithConcurrency } from "@/lib/concurrency";
import { buildJoinSummary } from "@/lib/join-summary";
import { ROUTES } from "@/lib/routes";
import { classImageSrc } from "@/lib/storage-paths";
import { DEFAULT_PAGE_SIZE, parsePageParam } from "@/lib/validation/people";
import { EmptyState } from "@/components/shared/empty-state";
import { listAccessibleCenters } from "@/lib/db/platform";
import { currentBranchPause } from "@/lib/db/branch-pauses";
import { ResultsRegion } from "@/components/shared/results-region";

type CardViewModel = {
  centerId: string;
  centerName: string;
  classGroupId: string;
  subjectName: string | null;
  gradeName: string | null;
  teacherName: string;
  imageUrl: string | null;
  /** Average out of 5, platform-wide, across every centre this teacher works
   * at (M17) — never a count alongside it (spec §5 "Teacher ratings"). */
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

/** Centres whose classes load in parallel on one Discover page load (SEC-32). */
const DISCOVER_CENTER_CONCURRENCY = 5;

export default async function StudentDiscoverPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const session = await requireStudentUser();
  const rawParams = await searchParams;
  const subjectFilter = rawParams.subject?.trim() || "";
  // F4: the student's own account grade pre-selects the grade filter until they
  // choose otherwise. An empty param can never mean "all" (the URL helper drops
  // empty values), so choosing "All grades" is the explicit `grade=all`.
  const gradeParam = rawParams.grade?.trim() || "";
  const accountGradeId = session.user.gradeId;
  const dayFilter = rawParams.day?.trim() || "";

  const t = await getTranslations("StudentDiscover");
  const tClasses = await getTranslations("Classes");
  const locale = await getLocale();
  const dayNames = tClasses.raw("dayNames") as string[];

  const [centers, blockedByCenter, reservationByClass, enrolledClassIds, allSubjects, allGrades] =
    await Promise.all([
      listAccessibleCenters(prisma),
      studentBlockedRefsByCenter(prisma, session.user.id),
      studentReservationStatusByClass(prisma, session.user.id),
      studentActiveEnrollmentClassIds(prisma, session.user.id),
      // The full global catalog (M13) — filter options come from here, not
      // from whatever happens to be in the current result set, so every
      // pill stays available even while a filter narrows the cards shown.
      listCatalogSubjects(prisma),
      listCatalogGrades(prisma),
    ]);

  // F4: only an active grade can pre-select (it is also what the picker lists).
  const accountGradeActive = accountGradeId !== null && allGrades.some((grade) => grade.id === accountGradeId);
  const gradeFilter =
    gradeParam === "all" ? "" : gradeParam || (accountGradeActive ? accountGradeId : "");

  // Global catalog ids (M13) mean the same thing at every centre, so the
  // subject/grade filter is a real scoped `where` per centre now — never the
  // pre-M13 in-memory name match (docs/02-architecture.md §14).
  // SEC-32: at most DISCOVER_CENTER_CONCURRENCY centres in flight at once — a
  // page load never holds one pool connection per centre on the platform.
  const perCenter = await mapWithConcurrency(
    centers,
    DISCOVER_CENTER_CONCURRENCY,
    async (center) => {
      const classes = await discoverClassesForCenter(prisma, center.id, {
        subjectId: subjectFilter || undefined,
        gradeId: gradeFilter || undefined,
      });
      const teacherIds = [...new Set(classes.map((row) => row.teacherId))];
      const [teacherNames, photoKeys, pause] = await Promise.all([
        teacherDisplayNames(prisma, center.id, teacherIds),
        teacherPhotoKeys(prisma, center.id, teacherIds),
        classes.length > 0 ? currentBranchPause(prisma, center.id) : null,
      ]);
      return { center, classes, teacherNames, photoKeys, pausedUntil: pause?.endDate ?? null };
    },
  );

  // Ratings are platform-wide by teacherId, never per-centre (M17, spec §5
  // "Teacher ratings" — "follows the teacher across centres") — one batched
  // lookup across every centre's classes combined, not one per centre.
  const allTeacherIds = [...new Set(perCenter.flatMap(({ classes }) => classes.map((row) => row.teacherId)))];
  const teacherRatings = await teacherRatingAverages(prisma, allTeacherIds);

  const blockedEverywhere = blockedByCenter;
  const cards: CardViewModel[] = [];

  for (const { center, classes, teacherNames, photoKeys, pausedUntil } of perCenter) {
    const blocked = blockedEverywhere.get(center.id);
    for (const row of classes) {
      if (blocked?.teacherIds.has(row.teacherId)) continue;
      if (blocked?.classGroupIds.has(row.id)) continue;

      const isEnrolled = enrolledClassIds.has(row.id);
      const reservationStatus = reservationByClass.get(row.id);
      const isFull =
        !isEnrolled &&
        !row.requiresConfirmation &&
        isAtCapacity(row._count.enrollments, classSeatLimit(classRoomSetFrom(row).capacity, row));

      const status = discoverCardStatus({
        isEnrolled,
        reservationStatus,
        isFull,
        requiresConfirmation: row.requiresConfirmation,
      });

      cards.push({
        pausedUntil,
        centerId: center.id,
        centerName: center.name,
        classGroupId: row.id,
        subjectName: catalogLabelWithSelection(locale, row.subject),
        gradeName: catalogLabelWithSelection(locale, row.grade),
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
        status,
      });
    }
  }

  const subjectOptions = allSubjects
    .map((subject) => ({ value: subject.id, label: catalogLabel(locale, subject), gradeIds: subject.gradeIds }))
    .sort((a, b) => a.label.localeCompare(b.label));
  const gradeOptions = allGrades
    .map((grade) => ({ value: grade.id, label: catalogLabel(locale, grade) }))
    .sort((a, b) => a.label.localeCompare(b.label));

  // Subject/grade are already applied in each centre's own query above; only
  // the day filter (a child-row check) still happens here, in memory, after
  // the per-centre results are combined.
  const filtered = cards.filter((card) => {
    if (dayFilter) {
      const day = Number(dayFilter);
      if (!card.schedules.some((slot) => slot.dayOfWeek === day)) return false;
    }
    return true;
  });

  const page = parsePageParam(rawParams.page);
  const pageSize = DEFAULT_PAGE_SIZE;
  const total = filtered.length;
  const pageEntries = filtered.slice((page - 1) * pageSize, page * pageSize);

  const buildHref = (targetPage: number) => {
    const params = new URLSearchParams();
    if (subjectFilter) params.set("subject", subjectFilter);
    if (gradeParam) params.set("grade", gradeParam);
    if (dayFilter) params.set("day", dayFilter);
    if (targetPage > 1) params.set("page", String(targetPage));
    const qs = params.toString();
    return qs ? `${ROUTES.studentDiscover}?${qs}` : ROUTES.studentDiscover;
  };

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={t("title")} description={t("subtitle", { count: total })} />

      <DiscoverFilters
        subject={subjectFilter}
        grade={gradeParam === "all" ? "all" : gradeFilter}
        allGradesValue={accountGradeActive ? "all" : ""}
        day={dayFilter}
        subjects={subjectOptions}
        grades={gradeOptions}
        dayNames={dayNames}
        allLabel={t("filters.all")}
      />

      <ResultsRegion className="flex flex-col gap-6">
        {pageEntries.length === 0 ? (
          <EmptyState icon={<SearchX />} tone="warning" title={t("empty")} description={t("emptyHint")} />
        ) : (
          <ClassCardGrid>
            {await Promise.all(
              pageEntries.map(async (card) => {
                // U8 — what Enrol / Request to join confirms.
                const summary = await buildJoinSummary({
                  locale,
                  subjectName: card.subjectName,
                  gradeName: card.gradeName,
                  branch: card.centerName,
                  teacher: card.teacherName,
                  price: card.price,
                  schedules: card.schedules,
                  startDate: card.startDate,
                  endDate: card.endDate,
                });
                return (
                  <ClassCard
                    key={`${card.centerId}:${card.classGroupId}`}
                    href={ROUTES.studentDiscoverClass(card.centerId, card.classGroupId)}
                    subjectName={card.subjectName}
                    branchName={card.centerName}
                    pausedUntil={card.pausedUntil}
                    teacherName={card.teacherName}
                    imageUrl={card.imageUrl}
                    teacherRating={card.teacherRating}
                    gradeName={card.gradeName}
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
                        summary={summary}
                      />
                    }
                  />
                );
              }),
            )}
          </ClassCardGrid>
        )}

        <Pagination page={page} pageSize={pageSize} total={total} buildHref={buildHref} />
      </ResultsRegion>
    </div>
  );
}
