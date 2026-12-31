import type { ComponentProps } from "react";
import { getLocale, getTranslations } from "next-intl/server";

import { AddStudentDialog } from "@/app/[locale]/(center)/students/add-student-dialog";
import { ArrowUpRight, SearchX, Users } from "lucide-react";
import { searchStudentsTypeAheadAction } from "@/app/[locale]/(center)/students/actions";
import { UndoPromotionButton } from "@/app/[locale]/(center)/students/promote/undo-promotion-button";
import { StudentBulk } from "@/app/[locale]/(center)/students/student-bulk";
import { StudentFilters } from "@/app/[locale]/(center)/students/student-filters";
import {
  StudentRow,
  type StudentRowData,
} from "@/app/[locale]/(center)/students/student-row";
import { ListHeader, ListTable } from "@/components/shared/list-header";
import { Pagination } from "@/components/center/pagination";
import { STUDENTS_SEARCH_INPUT_ID } from "@/components/center/search-input-ids";
import { TypeAheadSearch } from "@/components/center/type-ahead-search";
import { BottomActionBar } from "@/components/shared/bottom-action-bar";
import { HeaderActions, PageHeader } from "@/components/shared/page-header";
import { PeopleImportButton } from "@/components/center/people-import-dialog";
import { SoftLink } from "@/components/shared/soft-link";
import { EmptyState } from "@/components/shared/empty-state";
import { LinkButton } from "@/components/shared/link-button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { PickBranchScreen } from "@/components/shell/pick-branch-screen";
import { requireBranchScope } from "@/lib/auth/branch-scope";
import { ctxCan, getTenantContext, requirePermission } from "@/lib/auth/tenant";
import { catalogLabelWithSelection } from "@/lib/catalog";
import { formatDate, formatNumber } from "@/lib/format";
import { isWithinUndoWindow, undoDeadline } from "@/lib/promotion";
import { prisma } from "@/lib/db/client";
import { teacherDisplayNames } from "@/lib/db/discover";
import { parseListStatus, studentListFilterWhere } from "@/lib/db/people-filters";
import { privateLabels, sameNameAmong } from "@/lib/db/private-label";
import { scoped } from "@/lib/db/scoped";
import { newStudentOptions } from "@/lib/new-student-prefill";
import { studentSearchWhere } from "@/lib/search";
import { ROUTES } from "@/lib/routes";
import { DEFAULT_PAGE_SIZE, parsePageParam } from "@/lib/validation/people";
import { ResultsRegion } from "@/components/shared/results-region";
import { localDisplayName } from "@/lib/person-name";
import { classDisplayName, sessionLabelParts } from "@/lib/session-label";
import { studentContact } from "@/lib/student-facts";
import { STUDENT_BULK_MAX, type StudentBulkAct } from "@/lib/validation/student-bulk";

/**
 * Students (spec §4.1 item 4) — a dashboard first: search, filter and a
 * paginated table. "Add student" opens a dialog (docs/04 §5) rather than
 * embedding a registration form in the page, so the list is what a
 * receptionist actually lands on and a center with thousands of students
 * never loads them all at once (docs/02-architecture.md §14).
 *
 * Y7 (D-Y07): filters in the URL (T4) — `?status=` (Active by default,
 * Inactive, All), `?grade=` and (AA4) `?system=` (what this branch has on file) in the
 * filter row, with (GO1) `?consent=missing`; a sheet on a phone; "Grade differs from account" is a toggle
 * chip in the header beside Promote students, with its count.
 *
 * ADD7 (decision 8): `?teacher=`, `?class=` and `?private=1`, alone or together;
 * with one of them on, many students can be ticked and removed from the class,
 * deactivated or deleted at once (`student-bulk.tsx`).
 */
export default async function StudentsPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; page?: string; gradeDiffers?: string; status?: string; grade?: string; system?: string; consent?: string; teacher?: string; class?: string; private?: string }>;
}) {
  const ctx = await getTenantContext("center");
  if (requireBranchScope(ctx)) return <PickBranchScreen ctx={ctx} />;
  await requirePermission(ctx, "student.manage");

  const {
    q,
    page: pageParam,
    gradeDiffers: gradeDiffersParam,
    status: statusParam,
    grade: gradeParam,
    system: systemParam,
    consent: consentParam,
    teacher: teacherParam,
    class: classParam,
    private: privateParam,
  } = await searchParams;
  const status = parseListStatus(statusParam);
  // F4: "Grade differs from account" - students whose own account grade is set and unlike this branch's.
  const gradeDiffers = gradeDiffersParam === "1";
  const query = (q ?? "").trim();
  const page = parsePageParam(pageParam);
  const pageSize = DEFAULT_PAGE_SIZE;

  const db = scoped(ctx);
  const t = await getTranslations("Students");
  const tCommon = await getTranslations("Settings.common");
  const locale = await getLocale();

  const [grades, systems, differingIds, allClasses, privateCount] = await Promise.all([
    db.grades.list(),
    db.educationSystems.list(),
    db.students.idsGradeDiffersFromAccount(),
    db.classGroups.listForFilter(),
    db.students.count({ privateAt: { not: null } }),
  ]);
  const teacherNames = await teacherDisplayNames(prisma, ctx.center.id, [...new Set(allClasses.map((row) => row.teacherId))], locale);
  // Only a grade this branch has on its list filters anything; a stale id is ignored.
  const grade = grades.some((row) => row.id === gradeParam) ? gradeParam! : "";
  const system = systems.some((row) => row.id === systemParam) ? systemParam! : "";
  // GO1 (D-GO1-7): a guardian's consent is needed here and not received.
  const consentMissing = consentParam === "missing";
  // ADD7: a teacher with a class here, and one of their classes. A stale or foreign id filters nothing.
  const teacher = teacherNames.has(teacherParam ?? "") ? teacherParam! : "";
  const classes = teacher ? allClasses.filter((row) => row.teacherId === teacher) : allClasses;
  const chosenClass = classes.find((row) => row.id === classParam) ?? null;
  const classGroup = chosenClass?.id ?? "";
  const privateOnly = privateParam === "1";
  const filterWhere = studentListFilterWhere({
    status,
    gradeId: grade || null,
    educationSystemId: system || null,
    consentMissing,
    place: { centerId: ctx.center.id, teacherUserId: teacher || null, classGroupId: classGroup || null },
    privateOnly,
  });
  const searchWhere = query.length > 0 ? studentSearchWhere(query) : undefined;
  const listWhere = { AND: [filterWhere, ...(gradeDiffers ? [{ id: { in: differingIds } }] : [])] };
  const where = searchWhere ? { AND: [listWhere, searchWhere] } : listWhere;

  // ADD7 (decision 8): with one of the three on, many can be ticked. Each act asks what its one-student button asks.
  const acts: StudentBulkAct[] = teacher || classGroup || privateOnly
    ? [
        ...((teacher || classGroup) && ctxCan(ctx, "class.manage") ? (["remove"] as const) : []),
        "deactivate",
        ...(ctxCan(ctx, "student.delete") ? (["delete"] as const) : []),
      ]
    : [];

  const [students, total, differingCount, latestOpen, bulkIds] = await Promise.all([
    db.students.search({
      query,
      where: listWhere,
      take: pageSize,
      skip: (page - 1) * pageSize,
    }),
    db.students.count(where),
    // The chip's count: students whose account grade differs, under the current Status filter.
    db.students.count({ AND: [studentListFilterWhere({ status }), { id: { in: differingIds } }] }),
    ctxCan(ctx, "student.promote") ? db.gradePromotions.latestOpen() : null,
    acts.length > 0 ? db.students.idsOf(where, STUDENT_BULK_MAX) : [],
  ]);

  // ADD6 (D-ADD6-4): whose private student, and two who may be one person.
  const [privateOf, sameName] = await Promise.all([
    privateLabels(prisma, ctx.center.id, students, locale),
    sameNameAmong(prisma, ctx.center.id, students.map((student) => student.id)),
  ]);
  const rows: StudentRowData[] = students.map((student) => ({
    studentProfileId: student.id,
    name: localDisplayName(student, student.user, locale),
    studentCode: student.studentCode,
    // "Grade 10 · IGCSE" — both as this branch has them on file (AA4).
    gradeName: sessionLabelParts(locale, student).gradeName,
    ...studentContact(student),
    privateOf: privateOf.get(student.id)?.teachers,
    sameName: sameName.has(student.id),
    active: student.active,
  }));

  // `grades` comes from `scoped(ctx).grades.list()`, which already resolves
  // `.name` to this centre's own display-name override or the catalog
  // entry's bilingual name.
  const toOption = (row: { id: string; name: string; active: boolean }) => ({
    value: row.id,
    label: row.active ? row.name : `${row.name} · ${tCommon("inactive")}`,
  });
  // New students are placed only in a grade still on offer (R8). Promotion
  // keeps every grade selectable as the source — students may still sit in a
  // grade the platform has since deactivated — and the action refuses a
  // deactivated destination.
  const newStudent = newStudentOptions(grades, systems, { inactive: tCommon("inactive"), none: tCommon("none") });

  const canPromote = ctxCan(ctx, "student.promote");
  // F4: the latest promotion, while it can still be undone (14 days).
  const now = new Date();
  const undoableBatch =
    latestOpen && isWithinUndoWindow(latestOpen.createdAt, now) ? latestOpen : null;

  // Every href keeps the list's state; the page resets to 1 whenever a filter changes.
  type ListState = {
    gradeDiffers?: boolean;
    status?: string;
    grade?: string;
    system?: string;
    consentMissing?: boolean;
    teacher?: string;
    classGroup?: string;
    privateOnly?: boolean;
    page?: number;
  };
  const listHref = (state: ListState) => {
    const params = new URLSearchParams();
    if (query) params.set("q", query);
    if (state.gradeDiffers) params.set("gradeDiffers", "1");
    if (state.status && state.status !== "active") params.set("status", state.status);
    if (state.grade) params.set("grade", state.grade);
    if (state.system) params.set("system", state.system);
    if (state.consentMissing) params.set("consent", "missing");
    if (state.teacher) params.set("teacher", state.teacher);
    if (state.classGroup) params.set("class", state.classGroup);
    if (state.privateOnly) params.set("private", "1");
    if (state.page && state.page > 1) params.set("page", String(state.page));
    const qs = params.toString();
    return qs ? `${ROUTES.centerStudents}?${qs}` : ROUTES.centerStudents;
  };
  const inUse: ListState = { gradeDiffers, status, grade, system, consentMissing, teacher, classGroup, privateOnly };
  const buildHref = (targetPage: number) => listHref({ ...inUse, page: targetPage });
  // The chip toggles its own param and keeps the search and the filters.
  const gradeDiffersHref = listHref({ ...inUse, gradeDiffers: !gradeDiffers });
  // Reset clears the filter row; the search and the chip stay.
  const resetHref = listHref({ gradeDiffers });
  const filtered = query.length > 0 || gradeDiffers || status !== "active" || grade !== "" || system !== "" || consentMissing || teacher !== "" || classGroup !== "" || privateOnly;
  const className = (row: (typeof allClasses)[number]) => classDisplayName(locale, row);

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={t("title")}
        // With a search, the count is the matches — say so, rather than claim
        // the branch has that many students (docs/04 §14.6).
        description={
          query
            ? t("subtitleFiltered", { count: total, query })
            : filtered
              ? t("subtitleFilters", { count: total })
              : t("subtitle", { count: total })
        }
        action={
          <HeaderActions>
            <SoftLink
              href={gradeDiffersHref}
              aria-pressed={gradeDiffers}
              className={cn(
                "inline-flex min-h-11 items-center justify-center gap-2 rounded-full max-sm:col-span-2 border px-4 text-sm font-medium transition-ui-fast",
                gradeDiffers
                  ? "border-brand bg-brand text-brand-foreground"
                  : "border-border bg-surface text-text-secondary hover:border-brand hover:text-text-primary",
              )}
            >
              {t("gradeDiffersChip")}
              <span className={cn("tabular-nums", gradeDiffers ? "text-brand-foreground/80" : "text-text-muted")}>
                {formatNumber(differingCount, locale)}
              </span>
            </SoftLink>
            {canPromote ? (
              <LinkButton href={ROUTES.centerStudentsPromote} className="w-full sm:w-auto">
                <ArrowUpRight className="size-4" aria-hidden />
                {t("promote.open")}
              </LinkButton>
            ) : null}
            {/* AA9 (T3): Import from Excel — the page's own student.manage. */}
            <PeopleImportButton kind="students" />
            {/* Z17 (D-Z17): the page's one main action — at the thumb on a phone. */}
            <BottomActionBar>
              <AddStudentDialog {...newStudent} query={query} searchInputId={STUDENTS_SEARCH_INPUT_ID} />
            </BottomActionBar>
          </HeaderActions>
        }
      />

      {canPromote && undoableBatch ? (
        <PromotionBanner
          title={t("promote.bannerTitle", {
            date: formatDate(undoableBatch.createdAt, locale),
            from: catalogLabelWithSelection(locale, undoableBatch.fromGrade) ?? "",
            to: catalogLabelWithSelection(locale, undoableBatch.toGrade) ?? "",
            count: undoableBatch._count.items,
          })}
          hint={t("promote.bannerHint", { date: formatDate(undoDeadline(undoableBatch.createdAt), locale) })}
        >
          <UndoPromotionButton
            batchId={undoableBatch.id}
            fromLabel={catalogLabelWithSelection(locale, undoableBatch.fromGrade) ?? ""}
            toLabel={catalogLabelWithSelection(locale, undoableBatch.toGrade) ?? ""}
          />
        </PromotionBanner>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle>{t("listTitle")}</CardTitle>
          <CardDescription>{t("listDescription")}</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <TypeAheadSearch
            inputId={STUDENTS_SEARCH_INPUT_ID}
            value={query}
            label={t("searchLabel")}
            placeholder={t("searchPlaceholder")}
            submitLabel={t("searchSubmit")}
            search={searchStudentsTypeAheadAction}
          />

          <StudentFilters
            status={status}
            grade={grade}
            grades={grades.map(toOption)}
            system={system}
            systems={systems.map(toOption)}
            consentMissing={consentMissing}
            teacher={teacher}
            teachers={[...teacherNames].map(([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label, locale))}
            classGroup={classGroup}
            classes={classes.map((row) => toOption({ id: row.id, name: className(row), active: row.active }))}
            privateOnly={privateOnly}
            hasPrivate={privateCount > 0}
            resetHref={resetHref}
          />

          <ResultsRegion className="flex flex-col gap-4">
            {rows.length === 0 ? (
              filtered ? (
                <EmptyState
                  icon={<SearchX />}
                  tone="warning"
                  title={query ? t("noMatches") : t("noFilterMatches")}
                  description={query ? t("noMatchesHint") : t("noFilterMatchesHint")}
                  action={
                    <div className="flex flex-wrap items-center justify-center gap-2">
                      <LinkButton href={ROUTES.centerStudents} size="sm" soft>
                        {query ? t("clearSearch") : t("clearFilters")}
                      </LinkButton>
                      {/* BUG3 (note 7) — nobody by that name or phone: register them with it. */}
                      {query ? (
                        <AddStudentDialog {...newStudent} query={query} variant="outline" draft="new-student-from-search" />
                      ) : null}
                    </div>
                  }
                />
              ) : (
                <EmptyState
                  icon={<Users />}
                  title={t("empty")}
                  description={t("emptyHint")}
                  action={
                    <AddStudentDialog {...newStudent} draft="new-student-first" />
                  }
                />
              )
            ) : (
              <WithBulk
                // The ticks are of this filter: another filter starts with none.
                key={listHref(inUse)}
                acts={acts}
                ids={bulkIds}
                total={total}
                teacherUserId={teacher}
                classGroupId={classGroup}
                place={
                  chosenClass
                    ? { kind: "class", name: className(chosenClass) }
                    : teacher
                      ? { kind: "teacher", name: teacherNames.get(teacher)! }
                      : null
                }
              >
                <ListTable>
                  <ListHeader>
                    <span className="w-24 shrink-0">{t("columns.code")}</span>
                    <span className="min-w-0 flex-1">{t("columns.name")}</span>
                    <span className="min-w-0 flex-1">{t("columns.grade")}</span>
                    <span className="min-w-0 flex-1">{t("columns.contact")}</span>
                    <span className="w-24 shrink-0">{tCommon("status")}</span>
                    <span className="w-44 shrink-0 text-end">
                      {tCommon("actions")}
                    </span>
                  </ListHeader>

                  {rows.map((student) => (
                    <StudentRow
                      key={student.studentProfileId}
                      student={student}
                      canManage={ctxCan(ctx, "student.manage")}
                    />
                  ))}
                </ListTable>
              </WithBulk>
            )}

            <Pagination
              page={page}
              pageSize={pageSize}
              total={total}
              buildHref={buildHref}
            />
          </ResultsRegion>
        </CardContent>
      </Card>
    </div>
  );
}

/** The list with its ticks, or the plain list where there is nothing to do with many. */
function WithBulk({ acts, children, ...bulk }: ComponentProps<typeof StudentBulk>) {
  return acts.length > 0 ? (
    <StudentBulk acts={acts} {...bulk}>
      {children}
    </StudentBulk>
  ) : (
    children
  );
}

/** The "latest promotion - undo it until ..." strip (F4): amber for a pending action, with the verb beside the facts. */
function PromotionBanner({
  title,
  hint,
  children,
}: {
  title: string;
  hint: string;
  children: React.ReactNode;
}) {
  return (
    <div
      role="status"
      className="flex flex-col gap-3 rounded-xl border border-warning/30 bg-warning-bg p-4 text-warning-fg sm:flex-row sm:items-center sm:justify-between"
    >
      <div className="flex min-w-0 flex-col gap-0.5">
        <p className="text-sm font-semibold break-words">{title}</p>
        <p className="text-xs">{hint}</p>
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}
