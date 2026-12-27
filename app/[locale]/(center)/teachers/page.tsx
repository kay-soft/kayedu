import { getLocale, getTranslations } from "next-intl/server";

import { AddTeacherDialog } from "@/app/[locale]/(center)/teachers/add-teacher-dialog";
import { GraduationCap, SearchX } from "lucide-react";
import { searchTeachersTypeAheadAction } from "@/app/[locale]/(center)/teachers/actions";
import { TeacherFilters } from "@/app/[locale]/(center)/teachers/teacher-filters";
import {
  TeacherRow,
  type TeacherRowData,
} from "@/app/[locale]/(center)/teachers/teacher-row";
import { ListHeader, ListTable } from "@/components/shared/list-header";
import { Pagination } from "@/components/center/pagination";
import { TypeAheadSearch } from "@/components/center/type-ahead-search";
import { BottomActionBar } from "@/components/shared/bottom-action-bar";
import { PageHeader } from "@/components/shared/page-header";
import { PeopleImportButton } from "@/components/center/people-import-dialog";
import { EmptyState } from "@/components/shared/empty-state";
import { LinkButton } from "@/components/shared/link-button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { PickBranchScreen } from "@/components/shell/pick-branch-screen";
import { requireBranchScope } from "@/lib/auth/branch-scope";
import { branchesWithPermission, ctxCan, getTenantContext, requirePermission } from "@/lib/auth/tenant";
import { parseListStatus, teacherListFilterWhere } from "@/lib/db/people-filters";
import { scoped } from "@/lib/db/scoped";
import { teacherSearchWhere } from "@/lib/search";
import { ROUTES } from "@/lib/routes";
import { centreTimeZone, todayInTimezone } from "@/lib/scheduling";
import { DEFAULT_PAGE_SIZE, parsePageParam } from "@/lib/validation/people";
import { ResultsRegion } from "@/components/shared/results-region";
import { localDisplayName } from "@/lib/person-name";

/**
 * Teachers (spec §4.1 item 2) — a dashboard first: search and a paginated
 * table. A teacher here is a Membership with role TEACHER — the person is a
 * global User who may teach at several centers, and only this center's
 * relationship is managed on this screen. "Add teacher" opens a dialog
 * (docs/04 §5) instead of a form embedded in the page.
 *
 * Y7 (D-Y07): filters in the URL (T4) — Status (Active by default), Subject
 * and Grade "taught at this branch, ever", and Current only — in the filter
 * row, a sheet on a phone. Every class read is this branch's (`centerId`).
 */
export default async function TeachersPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; page?: string; status?: string; subject?: string; grade?: string; system?: string; current?: string }>;
}) {
  const locale = await getLocale();
  const ctx = await getTenantContext("center");
  if (requireBranchScope(ctx)) return <PickBranchScreen ctx={ctx} />;
  await requirePermission(ctx, "teacher.manage");

  const {
    q,
    page: pageParam,
    status: statusParam,
    subject: subjectParam,
    grade: gradeParam,
    system: systemParam,
    current: currentParam,
  } = await searchParams;
  const status = parseListStatus(statusParam);
  const current = currentParam === "on";
  const query = (q ?? "").trim();
  const page = parsePageParam(pageParam);
  const pageSize = DEFAULT_PAGE_SIZE;

  const db = scoped(ctx);
  const t = await getTranslations("Teachers");
  const tCommon = await getTranslations("Settings.common");

  // The filter options: only what a class at this branch has ever had.
  const [taught, branchSystems, branchSubjects, branchGrades] = await Promise.all([
    db.teachers.taughtSubjectAndGradeIds(),
    db.educationSystems.list(),
    db.subjects.list(),
    db.grades.list(),
  ]);
  const subjectOptions = branchSubjects
    .filter((row) => taught.subjectIds.has(row.id))
    .map((row) => ({ value: row.id, label: row.name }));
  const gradeOptions = branchGrades
    .filter((row) => taught.gradeIds.has(row.id))
    .map((row) => ({ value: row.id, label: row.name }));
  const systemOptions = branchSystems
    .filter((row) => taught.systemIds.has(row.id))
    .map((row) => ({ value: row.id, label: row.name }));
  // A stale or foreign id filters nothing.
  const system = systemOptions.some((option) => option.value === systemParam) ? systemParam! : "";
  const subject = subjectOptions.some((option) => option.value === subjectParam) ? subjectParam! : "";
  const grade = gradeOptions.some((option) => option.value === gradeParam) ? gradeParam! : "";

  const filterWhere = teacherListFilterWhere(ctx.center.id, {
    status,
    subjectId: subject || null,
    gradeId: grade || null,
    educationSystemId: system || null,
    currentOnly: current,
    today: todayInTimezone(centreTimeZone(ctx.settings)),
  });
  const searchWhere = query.length > 0 ? teacherSearchWhere(query) : undefined;
  const where = { AND: [filterWhere, ...(searchWhere ? [searchWhere] : [])] };
  const filtered = query.length > 0 || status !== "active" || subject !== "" || grade !== "" || system !== "" || current;

  const [teachers, total, addBranches] = await Promise.all([
    db.teachers.search({
      query,
      where: filterWhere,
      take: pageSize,
      skip: (page - 1) * pageSize,
    }),
    db.teachers.count(where),
    // F1: every branch where this actor may add a teacher.
    branchesWithPermission("teacher.manage"),
  ]);
  const addTeacher = (
    <AddTeacherDialog
      branches={addBranches}
      activeBranchId={ctx.center.id}
      subjects={branchSubjects.filter((row) => row.active && row.catalogActive).map((row) => ({ value: row.id, label: row.name }))}
    />
  );

  // Block counts only for the teachers on this page — never the whole table.
  const blockCounts = await db.studentBlocks.countByRef(
    "TEACHER",
    teachers.map((teacher) => teacher.userId),
  );

  const rows: TeacherRowData[] = teachers.map((teacher) => ({
    membershipId: teacher.id,
    name: localDisplayName(teacher, teacher.user, locale),
    email: teacher.email,
    phone: teacher.phone,
    active: teacher.active,
    blockCount: blockCounts.get(teacher.userId) ?? 0,
  }));

  const canManage = ctxCan(ctx, "teacher.manage");

  const listHref = (state: { filters: boolean; page?: number }) => {
    const params = new URLSearchParams();
    if (query) params.set("q", query);
    if (state.filters) {
      if (status !== "active") params.set("status", status);
      if (subject) params.set("subject", subject);
      if (grade) params.set("grade", grade);
      if (system) params.set("system", system);
      if (current) params.set("current", "on");
    }
    if (state.page && state.page > 1) params.set("page", String(state.page));
    const qs = params.toString();
    return qs ? `${ROUTES.centerTeachers}?${qs}` : ROUTES.centerTeachers;
  };
  const buildHref = (targetPage: number) => listHref({ filters: true, page: targetPage });
  // Reset clears the filters and keeps the search.
  const resetHref = listHref({ filters: false });

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={t("title")}
        description={t("subtitle")}
        // Z17 (D-Z17): the page's one main action — at the thumb on a phone.
        action={
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            {/* AA9 (T3): Import from Excel — teacher.manage at this branch. */}
            {ctxCan(ctx, "teacher.manage") ? <PeopleImportButton kind="teachers" /> : null}
            <BottomActionBar>{addTeacher}</BottomActionBar>
          </div>
        }
      />

      <Card>
        <CardHeader>
          <CardTitle>{t("listTitle")}</CardTitle>
          <CardDescription>{t("listDescription")}</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <TypeAheadSearch
            value={query}
            label={t("searchLabel")}
            placeholder={t("searchPlaceholder")}
            submitLabel={t("searchSubmit")}
            search={searchTeachersTypeAheadAction}
          />

          <TeacherFilters
            status={status}
            subject={subject}
            grade={grade}
            system={system}
            systems={systemOptions}
            current={current}
            subjects={subjectOptions}
            grades={gradeOptions}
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
                    <LinkButton href={ROUTES.centerTeachers} size="sm" soft>
                      {query ? t("clearSearch") : t("clearFilters")}
                    </LinkButton>
                  }
                />
              ) : (
                <EmptyState
                  icon={<GraduationCap />}
                  title={t("empty")}
                  description={t("emptyHint")}
                  action={addTeacher}
                />
              )
            ) : (
              <ListTable>
                <ListHeader>
                  <span className="min-w-0 flex-1">{t("columns.name")}</span>
                  <span className="min-w-0 flex-1">{t("columns.contact")}</span>
                  <span className="min-w-0 flex-1">{t("columns.blocked")}</span>
                  <span className="w-24 shrink-0">{tCommon("status")}</span>
                  <span className="w-36 shrink-0 text-end">
                    {tCommon("actions")}
                  </span>
                </ListHeader>

                {rows.map((teacher) => (
                  <TeacherRow
                    key={teacher.membershipId}
                    teacher={teacher}
                    canManage={canManage}
                  />
                ))}
              </ListTable>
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
