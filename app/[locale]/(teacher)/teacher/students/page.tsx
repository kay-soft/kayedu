import { getLocale, getTranslations } from "next-intl/server";
import { SearchX, Users } from "lucide-react";

import { searchTaughtStudentsTypeAheadAction } from "@/app/[locale]/(teacher)/teacher/students/actions";
import { TeacherStudentFilters, type FilterOption } from "@/app/[locale]/(teacher)/teacher/students/student-filters";
import { Pagination } from "@/components/center/pagination";
import { TypeAheadSearch } from "@/components/center/type-ahead-search";
import { LinkButton } from "@/components/shared/link-button";
import { PageHeader } from "@/components/shared/page-header";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { branchesInView, getTeacherScope, showsBranches } from "@/lib/auth/teacher-scope";
import { getWorkspaceContext } from "@/lib/auth/workspace-context";
import type { TenantContext } from "@/lib/auth/tenant";
import { branchName, type BilingualName } from "@/lib/branch-name";
import { catalogLabelWithSelection, type CatalogWithSelection } from "@/lib/catalog";
import { assistantClassList, type AssistantClassListRow } from "@/lib/db/assistant-reads";
import { prisma } from "@/lib/db/client";
import { scoped } from "@/lib/db/scoped";
import { rankStudents } from "@/lib/db/people-search";
import { enrolledInClassWhere, enrolledWithTeacherWhere, teacherPortalHistoryFloor, teacherStudentProfileIds } from "@/lib/db/teacher-portal";
import { ownContactPlaces } from "@/lib/db/private-contacts";
import { listOwnedWorkspaces } from "@/lib/db/workspaces";
import { formatTimeRange } from "@/lib/format";
import { Link } from "@/lib/i18n/navigation";
import { ROUTES } from "@/lib/routes";
import { DEFAULT_PAGE_SIZE, parsePageParam } from "@/lib/validation/people";
import { EmptyState } from "@/components/shared/empty-state";
import { ResultsRegion } from "@/components/shared/results-region";
import { displayName, localDisplayName } from "@/lib/person-name";
import { sessionDisplayName, sessionLabelParts } from "@/lib/session-label";

/** One class the Class filter offers, with where it is. */
type ClassChoice = { row: AssistantClassListRow; ctx: TenantContext; workspace: boolean };

/**
 * Every student this teacher has ever taught (spec §4.2 item 3) — never a
 * branch's full student list. `teacherStudentProfileIds` is the roster each
 * branch narrows to; search then runs inside that set.
 *
 * U7: across the branches in view, a union of per-branch scoped reads. A
 * student is a profile **at a branch**, so one who studies with this teacher
 * at two branches is listed once per branch, each naming its branch. Paging
 * runs over the branches in order (branch name): a per-branch count places
 * the page window, then only the rows on the page are read — never every
 * branch's whole roster at once. AA14 (U1): a typed search is ordered across
 * the branches instead (exact code, code prefix, phone, name), each branch's
 * matches read as light rows.
 *
 * AA2 (T39): filters **Branch**, **Grade** and **Class** in the URL (the shared
 * `ListFilters`). Class offers the teacher's own active classes at the branches
 * in view and in their workspaces, each naming its place; choosing one shows
 * **exactly** the students with an ACTIVE enrolment in it — whether or not they
 * have come yet — instead of the taught list, and is the only way a workspace's
 * students appear here. A class or grade that is not on offer filters nothing.
 * A workspace's student shows the workspace's own record (never the account
 * behind it, W8b) and opens its Students tab.
 */
export default async function TeacherStudentsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const scope = await getTeacherScope();
  const rawParams = await searchParams;
  const query = (rawParams.q ?? "").trim();
  const page = parsePageParam(rawParams.page);
  const pageSize = DEFAULT_PAGE_SIZE;
  const branches = branchesInView(scope, rawParams.branch);
  const withBranch = showsBranches(scope);
  const branchFilter = withBranch && branches.length === 1 ? branches[0].center.id : null;

  const t = await getTranslations("TeacherStudents");
  const tCommon = await getTranslations("Settings.common");
  const tDays = await getTranslations("Classes");
  const locale = await getLocale();
  const dayNames = tDays.raw("dayNames") as string[];
  const [tOwn, own] = await Promise.all([getTranslations("OwnStudents"), ownContactPlaces(prisma, scope.user.id)]);

  // Every place the Class filter lists: the branches in view and, unless one
  // branch is picked, the teacher's workspaces — each read on its own (rule 1).
  const workspaceContexts =
    scope.selected || branchFilter
      ? []
      : (await Promise.all((await listOwnedWorkspaces(prisma, scope.user.id)).map((row) => getWorkspaceContext(row.id)))).filter(
          (ctx) => ctx !== null,
        );
  const choices: ClassChoice[] = (
    await Promise.all(
      [...branches.map((ctx) => ({ ctx, workspace: false })), ...workspaceContexts.map((ctx) => ({ ctx, workspace: true }))].map(
        async (place) =>
          (await assistantClassList(prisma, { centerId: place.ctx.center.id, teacherUserId: scope.user.id }))
            .filter((row) => row.active)
            .map((row) => ({ row, ...place })),
      ),
    )
  ).flat();
  const chosen = choices.find((choice) => choice.row.id === rawParams.class) ?? null;

  const perBranch = await Promise.all(
    branches.map(async (ctx) => {
      // U6: within the teacher's own history preference (all history by default).
      const studentIds = await teacherStudentProfileIds(prisma, ctx.center.id, ctx.user.id, teacherPortalHistoryFloor(ctx));
      return { ctx, studentIds };
    }),
  );
  const rosterSize = perBranch.reduce((sum, entry) => sum + entry.studentIds.length, 0);

  // The grades on offer: those of everyone this page can show — the students
  // taught, and the ones enrolled in a class the filter lists.
  const gradeRows = await Promise.all([
    ...perBranch.map(({ ctx, studentIds }) =>
      scoped(ctx).students.gradesOf({ OR: [{ id: { in: studentIds } }, enrolledWithTeacherWhere(ctx.center.id, scope.user.id)] }),
    ),
    ...workspaceContexts.map((ctx) => scoped(ctx).students.gradesOf(enrolledWithTeacherWhere(ctx.center.id, scope.user.id))),
  ]);
  const optionsOf = (rows: (CatalogWithSelection & { id: string })[]): FilterOption[] => {
    const names = new Map<string, string>();
    for (const row of rows) {
      const label = catalogLabelWithSelection(locale, row);
      if (label && !names.has(row.id)) names.set(row.id, label);
    }
    return [...names].map(([value, label]) => ({ value, label }));
  };
  // Grades in their own order, shared by every branch (AA4).
  const gradeOptions = optionsOf(gradeRows.flat().sort((a, b) => a.sortOrder - b.sortOrder));
  const grade = gradeOptions.some((option) => option.value === rawParams.grade) ? rawParams.grade! : "";
  // AA4: and the education systems those same students are in.
  const systemRows = await Promise.all([
    ...perBranch.map(({ ctx, studentIds }) =>
      scoped(ctx).students.systemsOf({ OR: [{ id: { in: studentIds } }, enrolledWithTeacherWhere(ctx.center.id, scope.user.id)] }),
    ),
    ...workspaceContexts.map((ctx) => scoped(ctx).students.systemsOf(enrolledWithTeacherWhere(ctx.center.id, scope.user.id))),
  ]);
  const systemOptions = optionsOf(systemRows.flat()).sort((a, b) => a.label.localeCompare(b.label, locale));
  const system = systemOptions.some((option) => option.value === rawParams.system) ? rawParams.system! : "";

  const gradeWhere = { ...(grade ? { gradeId: grade } : {}), ...(system ? { educationSystemId: system } : {}) };
  const sources = await Promise.all(
    (chosen
      ? [{ ctx: chosen.ctx, workspace: chosen.workspace, base: enrolledInClassWhere(chosen.ctx.center.id, chosen.row.id) }]
      : perBranch.map(({ ctx, studentIds }) => ({ ctx, workspace: false, base: { id: { in: studentIds } } }))
    ).map(async ({ ctx, workspace, base }) => {
      const where = { AND: [base, gradeWhere] };
      const db = scoped(ctx).students;
      // A workspace's teacher never learns the account behind a linked student (W8b).
      const matches = query ? await db.matches({ query, where, options: { account: !workspace, email: false } }) : null;
      return { ctx, workspace, where, matches, count: matches ? matches.length : await db.count(where) };
    }),
  );
  const total = sources.reduce((sum, entry) => sum + entry.count, 0);

  // The page window, placed across the branches in order.
  const rows: { row: Awaited<ReturnType<ReturnType<typeof scoped>["students"]["search"]>>[number]; branch: BilingualName & { id: string }; workspace: boolean }[] = [];
  let skip = (page - 1) * pageSize;
  let take = pageSize;
  if (query) {
    const matched = sources.flatMap((entry) => (entry.matches ?? []).map((match) => ({ ...match, entry })));
    const onPage = rankStudents(query, matched, locale).slice(skip, skip + take);
    const read = await Promise.all(
      sources.map(async (entry) => {
        const ids = onPage.filter((match) => match.entry === entry).map((match) => match.id);
        return ids.length > 0 ? scoped(entry.ctx).students.search({ where: { id: { in: ids } }, take: ids.length }) : [];
      }),
    );
    const byId = new Map(read.flat().map((row) => [row.id, row]));
    for (const { id, entry } of onPage) {
      const row = byId.get(id);
      if (row) rows.push({ row, branch: entry.ctx.center, workspace: entry.workspace });
    }
    take = 0;
  }
  for (const entry of sources) {
    if (take <= 0) break;
    if (skip >= entry.count) {
      skip -= entry.count;
      continue;
    }
    const found = await scoped(entry.ctx).students.search({ where: entry.where, take: Math.min(take, entry.count - skip), skip });
    rows.push(...found.map((row) => ({ row, branch: entry.ctx.center, workspace: entry.workspace })));
    take -= found.length;
    skip = 0;
  }

  const listHref = (state: { filters: boolean; page?: number }) => {
    const params = new URLSearchParams();
    if (query) params.set("q", query);
    if (state.filters) {
      if (branchFilter) params.set("branch", branchFilter);
      if (grade) params.set("grade", grade);
      if (system) params.set("system", system);
      if (chosen) params.set("class", chosen.row.id);
    }
    if (state.page && state.page > 1) params.set("page", String(state.page));
    const qs = params.toString();
    return qs ? `${ROUTES.teacherStudents}?${qs}` : ROUTES.teacherStudents;
  };
  const buildHref = (targetPage: number) => listHref({ filters: true, page: targetPage });

  // "Class · Branch" / "Class · Workspace"; two classes that would read the same
  // at one place also say when they meet.
  const classLabel = ({ row, ctx }: ClassChoice) => {
    const name = sessionDisplayName(locale, { classGroup: row });
    const place = branchName(ctx.center, locale);
    const twins = choices.filter((other) => other.ctx === ctx && sessionDisplayName(locale, { classGroup: other.row }) === name);
    const when = row.schedules.map((slot) => `${dayNames[slot.dayOfWeek]} ${formatTimeRange(slot.startTime, slot.endTime, locale)}`).join(locale === "ar" ? "، " : ", ");
    return [name, twins.length > 1 && when ? when : null, place].filter(Boolean).join(" · ");
  };
  const filtered = query !== "" || grade !== "" || system !== "" || chosen !== null;
  const showPlace = withBranch || (chosen?.workspace ?? false);

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={t("title")}
        description={withBranch ? t("subtitleAll", { count: rosterSize }) : t("subtitle", { count: rosterSize })}
        // ADD7: their own private students, with the contacts. Drawn once they have one.
        action={own.centerIds.length > 0 || own.gone ? <LinkButton href={ROUTES.teacherPrivateStudents()}>{tOwn("open")}</LinkButton> : undefined}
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
            search={searchTaughtStudentsTypeAheadAction}
          />

          <TeacherStudentFilters
            branch={branchFilter ?? ""}
            branches={withBranch ? scope.inView.map((ctx) => ({ value: ctx.center.id, label: branchName(ctx.center, locale) })) : []}
            grade={grade}
            grades={gradeOptions}
            system={system}
            systems={systemOptions}
            classId={chosen?.row.id ?? ""}
            classes={choices.map((choice) => ({ value: choice.row.id, label: classLabel(choice) }))}
            resetHref={listHref({ filters: false })}
          />

          <ResultsRegion className="flex flex-col gap-4">
            {rows.length === 0 ? (
              filtered ? (
                <EmptyState
                  icon={<SearchX />}
                  tone="warning"
                  title={query ? t("noMatches") : t("noFilterMatches")}
                  description={query ? t("noMatchesHint") : t("noFilterMatchesHint")}
                />
              ) : (
                <EmptyState
                  icon={<Users />}
                  title={t("empty")}
                  description={t("emptyHint")}
                />
              )
            ) : (
              <ul className="grid gap-2 md:grid-cols-2 3xl:grid-cols-3 4xl:grid-cols-4">
                {rows.map(({ row, branch, workspace }) => (
                  <li key={row.id}>
                    <Link
                      href={workspace ? ROUTES.teacherWorkspaceStudents(branch.id) : ROUTES.teacherStudent(row.id)}
                      className="flex flex-col gap-1 rounded-xl border border-border p-3 transition-ui hover:border-border-strong hover:shadow-card-hover sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="min-w-0">
                        <p className="break-words text-sm font-medium text-text-primary">
                          {workspace ? displayName(row, locale) : localDisplayName(row, row.user, locale)}
                        </p>
                        <p className="mt-1 flex flex-wrap items-center gap-x-2 text-xs text-text-muted">
                          {showPlace ? <span className="font-medium text-text-secondary">{branchName(branch, locale)}</span> : null}
                          <span dir="ltr">{row.studentCode}</span>
                          <span>{sessionLabelParts(locale, row).gradeName ?? tCommon("none")}</span>
                        </p>
                      </div>
                    </Link>
                  </li>
                ))}
              </ul>
            )}

            <Pagination page={page} pageSize={pageSize} total={total} buildHref={buildHref} />
          </ResultsRegion>
        </CardContent>
      </Card>
    </div>
  );
}
