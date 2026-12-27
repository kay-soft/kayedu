import { getLocale, getTranslations } from "next-intl/server";
import { Building2, CalendarSearch, SearchX } from "lucide-react";

import { DiscoverCardGrid } from "@/app/[locale]/(student)/student/discover/discover-card-grid";
import { loadDiscover, loadDiscoverRevisions } from "@/app/[locale]/(student)/student/discover/discover-data";
import { DiscoverFilters } from "@/app/[locale]/(student)/student/discover/discover-filters";
import { DiscoverRevisionGrid } from "@/app/[locale]/(student)/student/discover/discover-revision-grid";
import { RevisionFilters } from "@/components/explore/revision-filters";
import { Pagination } from "@/components/center/pagination";
import { BranchCard, BranchCardGrid } from "@/components/explore/branch-card";
import { ViewTabs } from "@/components/explore/view-tabs";
import { EmptyState } from "@/components/shared/empty-state";
import { PhoneQuestionsNotice } from "@/components/phone-records/phone-questions-notice";
import { PageHeader } from "@/components/shared/page-header";
import { ResultsRegion } from "@/components/shared/results-region";
import { requireStudentUser } from "@/lib/auth/tenant";
import { branchName } from "@/lib/branch-name";
import { catalogFilterOptions } from "@/lib/catalog-picker";
import {
  centerSubjectScopes,
  listCatalogEducationSystems,
  listCatalogGrades,
  listCatalogSubjects,
} from "@/lib/db/catalog";
import { prisma } from "@/lib/db/client";
import { listListedBranches } from "@/lib/db/platform";
import { clearedStudyParams, ownStudyFilter } from "@/lib/own-study-filter";
import { ROUTES } from "@/lib/routes";
import { DEFAULT_TIMEZONE, dateKey, dayMarker, todayInTimezone } from "@/lib/scheduling";
import { parseRevisionFilters } from "@/lib/validation/explore";
import { DEFAULT_PAGE_SIZE, parsePageParam } from "@/lib/validation/people";

/** Discover's tabs (Y15, D-Y15; Y16 adds Revisions): Classes · Revisions · Branches. */
const DISCOVER_VIEWS = ["classes", "revisions", "branches"] as const;
type DiscoverView = (typeof DISCOVER_VIEWS)[number];

const ID_PATTERN = /^[A-Za-z0-9-]{1,64}$/;

/** A list's address with these filters set. */
function withParams(href: string, params: [string, string][]): string {
  if (params.length === 0) return href;
  return `${href}${href.includes("?") ? "&" : "?"}${new URLSearchParams(params)}`;
}

export default async function StudentDiscoverPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const session = await requireStudentUser();
  const rawParams = await searchParams;
  const view: DiscoverView =
    rawParams.view === "branches" ? "branches" : rawParams.view === "revisions" ? "revisions" : "classes";

  const t = await getTranslations("StudentDiscover");
  const locale = await getLocale();

  const viewHref = (target: DiscoverView) =>
    target === "branches"
      ? ROUTES.studentDiscoverBranches
      : target === "revisions"
        ? ROUTES.studentDiscoverRevisions
        : ROUTES.studentDiscover;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={t("title")} description={t("pageSubtitle")} />
      {/* GO3 (D-GO3-2): home for a student with no centre yet. */}
      <PhoneQuestionsNotice userId={session.user.id} next="/" />

      <ViewTabs
        label={t("viewsLabel")}
        tabs={DISCOVER_VIEWS.map((key) => ({
          key,
          href: viewHref(key),
          label: t(`views.${key}`),
          current: key === view,
        }))}
      />

      {view === "branches" ? (
        <BranchesTab userId={session.user.id} locale={locale} />
      ) : view === "revisions" ? (
        <RevisionsTab
          userId={session.user.id}
          accountGradeId={session.user.gradeId}
          accountSystemId={session.user.educationSystemId}
          rawParams={rawParams}
          locale={locale}
        />
      ) : (
        <ClassesTab
          userId={session.user.id}
          accountGradeId={session.user.gradeId}
          accountSystemId={session.user.educationSystemId}
          rawParams={rawParams}
          locale={locale}
        />
      )}
    </div>
  );
}

async function ClassesTab({
  userId,
  accountGradeId,
  accountSystemId,
  rawParams,
  locale,
}: {
  userId: string;
  accountGradeId: string | null;
  accountSystemId: string | null;
  rawParams: Record<string, string | undefined>;
  locale: string;
}) {
  const t = await getTranslations("StudentDiscover");
  const tClasses = await getTranslations("Classes");
  const dayNames = tClasses.raw("dayNames") as string[];

  const subjectFilter = rawParams.subject?.trim() || "";
  const dayFilter = rawParams.day?.trim() || "";
  // Y15: one branch (an accessible one — `loadDiscover` reads only those).
  const branchParam = rawParams.branch?.trim() || "";
  const branchFilter = ID_PATTERN.test(branchParam) ? branchParam : "";

  // The full global catalog (M13) — filter options come from here, not from
  // whatever is in the current result set, so every pill stays available.
  const [allSystems, allSubjects, allGrades] = await Promise.all([
    listCatalogEducationSystems(prisma),
    listCatalogSubjects(prisma),
    listCatalogGrades(prisma),
  ]);

  // F4, AA4: the student's own account grade and education system pre-select
  // their filters until they choose otherwise (lib/own-study-filter.ts).
  const grade = ownStudyFilter(rawParams.grade, accountGradeId, allGrades);
  const system = ownStudyFilter(rawParams.system, accountSystemId, allSystems);

  // Global catalog ids (M13) mean the same thing at every centre, so the
  // subject/grade filter is a real scoped `where` per centre (docs/02 §14).
  const { cards, allBranches } = await loadDiscover({
    userId,
    locale,
    subjectId: subjectFilter || undefined,
    gradeId: grade.id || undefined,
    educationSystemId: system.id || undefined,
    centerId: branchFilter || undefined,
  });
  // AA4: with a branch chosen, a subject it limits is offered only where it teaches it.
  const scopes = allBranches.some((branch) => branch.id === branchFilter)
    ? await centerSubjectScopes(prisma, branchFilter)
    : null;

  // The day filter (a child-row check) runs here, in memory, after the union.
  const filtered = dayFilter
    ? cards.filter((card) => card.schedules.some((slot) => slot.dayOfWeek === Number(dayFilter)))
    : cards;

  const page = parsePageParam(rawParams.page);
  const pageSize = DEFAULT_PAGE_SIZE;
  const total = filtered.length;
  const pageEntries = filtered.slice((page - 1) * pageSize, page * pageSize);

  const buildHref = (targetPage: number) => {
    const params = new URLSearchParams();
    if (branchFilter) params.set("branch", branchFilter);
    if (subjectFilter) params.set("subject", subjectFilter);
    if (rawParams.grade) params.set("grade", rawParams.grade);
    if (rawParams.system) params.set("system", rawParams.system);
    if (dayFilter) params.set("day", dayFilter);
    if (targetPage > 1) params.set("page", String(targetPage));
    const qs = params.toString();
    return qs ? `${ROUTES.studentDiscover}?${qs}` : ROUTES.studentDiscover;
  };

  return (
    <>
      <DiscoverFilters
        branch={branchFilter}
        branches={allBranches.map((branch) => ({ value: branch.id, label: branch.name }))}
        subject={subjectFilter}
        grade={grade.selected}
        system={system.selected}
        allGradesValue={grade.allValue}
        allSystemsValue={system.allValue}
        day={dayFilter}
        catalog={catalogFilterOptions(locale, {
          systems: allSystems,
          grades: allGrades,
          subjects: allSubjects.map((subject) => ({ ...subject, scopes: scopes?.get(subject.id) ?? [] })),
        })}
        dayNames={dayNames}
        allLabel={t("filters.all")}
        // BUG3 (note 12): the account's own grade and system are filters like the others — counted, and cleared by Reset.
        activeCount={[branchFilter, subjectFilter, grade.id, system.id, dayFilter].filter(Boolean).length}
        resetHref={withParams(ROUTES.studentDiscover, clearedStudyParams(grade, system))}
      />

      <ResultsRegion className="flex flex-col gap-6">
        <p className="text-sm text-text-muted">{t("subtitle", { count: total })}</p>
        {pageEntries.length === 0 ? (
          <EmptyState icon={<SearchX />} tone="warning" title={t("empty")} description={t("emptyHint")} />
        ) : (
          <DiscoverCardGrid cards={pageEntries} />
        )}
        <Pagination page={page} pageSize={pageSize} total={total} buildHref={buildHref} />
      </ResultsRegion>
    </>
  );
}

async function BranchesTab({ userId, locale }: { userId: string; locale: string }) {
  const t = await getTranslations("StudentDiscover");
  const { branches } = await loadDiscover({ userId, locale });
  const sorted = [...branches].sort((a, b) => a.name.localeCompare(b.name, locale));

  return (
    <ResultsRegion className="flex flex-col gap-6">
      {sorted.length === 0 ? (
        <EmptyState icon={<Building2 />} title={t("branches.empty")} description={t("branches.emptyHint")} />
      ) : (
        <BranchCardGrid>
          {sorted.map((branch) => (
            <li key={branch.id} className="min-w-0">
              <BranchCard
                href={ROUTES.studentDiscoverBranch(branch.id)}
                name={branch.name}
                logoUrl={branch.logoUrl}
                themeColor={branch.themeColor}
                address={branch.address}
                pausedUntil={branch.pausedUntil}
                hint={t("branches.openClasses", { count: branch.openClasses })}
              />
            </li>
          ))}
        </BranchCardGrid>
      )}
    </ResultsRegion>
  );
}

/**
 * Y16 (D-Y16) — upcoming revisions at every accessible branch: date, time,
 * subject and grade (the branch's names), teacher, branch, price and a seat
 * status, filtered by branch, grade, subject and day. A card opens the
 * revision page; Book works from the card too.
 */
async function RevisionsTab({
  userId,
  accountGradeId,
  accountSystemId,
  rawParams,
  locale,
}: {
  userId: string;
  accountGradeId: string | null;
  accountSystemId: string | null;
  rawParams: Record<string, string | undefined>;
  locale: string;
}) {
  const t = await getTranslations("Revisions");
  const tDiscover = await getTranslations("StudentDiscover");
  const filters = parseRevisionFilters(rawParams);

  const [allSystems, allSubjects, allGrades, centers] = await Promise.all([
    listCatalogEducationSystems(prisma),
    listCatalogSubjects(prisma),
    listCatalogGrades(prisma),
    listListedBranches(prisma, userId),
  ]);
  // BUG3 (note 12): opened on the student's own grade and system, like the Classes tab.
  const grade = ownStudyFilter(filters.gradeId ?? rawParams.grade, accountGradeId, allGrades);
  const system = ownStudyFilter(filters.educationSystemId ?? rawParams.system, accountSystemId, allSystems);
  // Only a branch they are shown narrows the read (`loadDiscoverRevisions` reads only those).
  const branchId = filters.branchId && centers.some((center) => center.id === filters.branchId) ? filters.branchId : "";
  const scopes = branchId ? await centerSubjectScopes(prisma, branchId) : null;
  const revisions = await loadDiscoverRevisions({
    userId,
    locale,
    centerId: branchId || undefined,
    subjectId: filters.subjectId,
    gradeId: grade.id || undefined,
    educationSystemId: system.id || undefined,
    date: filters.date ? dayMarker(filters.date) : undefined,
  });

  const page = parsePageParam(rawParams.page);
  const pageSize = DEFAULT_PAGE_SIZE;
  const pageEntries = revisions.slice((page - 1) * pageSize, page * pageSize);
  const buildHref = (targetPage: number) => {
    const params = new URLSearchParams({ view: "revisions" });
    if (branchId) params.set("branch", branchId);
    if (filters.subjectId) params.set("subject", filters.subjectId);
    if (rawParams.grade) params.set("grade", rawParams.grade);
    if (rawParams.system) params.set("system", rawParams.system);
    if (filters.date) params.set("date", filters.date);
    if (targetPage > 1) params.set("page", String(targetPage));
    return `${ROUTES.studentDiscover}?${params.toString()}`;
  };

  return (
    <>
      <RevisionFilters
        branch={branchId}
        branches={centers
          .map((center) => ({ value: center.id, label: branchName(center, locale) }))
          .sort((a, b) => a.label.localeCompare(b.label, locale))}
        grade={grade.selected}
        subject={filters.subjectId ?? ""}
        system={system.selected}
        allGradesValue={grade.allValue}
        allSystemsValue={system.allValue}
        date={filters.date ?? ""}
        catalog={catalogFilterOptions(locale, {
          systems: allSystems,
          grades: allGrades,
          subjects: allSubjects.map((subject) => ({ ...subject, scopes: scopes?.get(subject.id) ?? [] })),
        })}
        allLabel={tDiscover("filters.all")}
        todayIso={dateKey(todayInTimezone(DEFAULT_TIMEZONE))}
        resetHref={withParams(ROUTES.studentDiscoverRevisions, clearedStudyParams(grade, system))}
      />

      <ResultsRegion className="flex flex-col gap-6">
        <p className="text-sm text-text-muted">{t("found", { count: revisions.length })}</p>
        {pageEntries.length === 0 ? (
          <EmptyState icon={<CalendarSearch />} title={t("empty")} description={t("emptyHint")} />
        ) : (
          <DiscoverRevisionGrid revisions={pageEntries} />
        )}
        <Pagination page={page} pageSize={pageSize} total={revisions.length} buildHref={buildHref} />
      </ResultsRegion>
    </>
  );
}
