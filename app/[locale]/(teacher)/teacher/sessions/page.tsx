import { CalendarSearch } from "lucide-react";
import { getLocale, getTranslations } from "next-intl/server";

import {
  SessionRequestDialog,
  type RequestBranchOption,
} from "@/app/[locale]/(teacher)/teacher/sessions/session-request-form";
import { Pagination } from "@/components/center/pagination";
import { BottomActionBar } from "@/components/shared/bottom-action-bar";
import { PageHeader } from "@/components/shared/page-header";
import { QueueTabs } from "@/components/shared/queue-tabs";
import { SessionKindBadge } from "@/components/shared/session-kind-badge";
import { WorkspaceDot } from "@/components/shared/workspace-dot";
import { SessionPlaceFilters } from "@/components/teacher/session-place-filters";
import { SessionRequests } from "@/components/teacher/session-requests";
import { Badge } from "@/components/ui/badge";
import { ctxCan, type TenantContext } from "@/lib/auth/tenant";
import { getTeacherWorkspaceScope } from "@/lib/auth/teacher-scope";
import { getWorkspaceContext } from "@/lib/auth/workspace-context";
import { branchName } from "@/lib/branch-name";
import { catalogLabel } from "@/lib/catalog";
import { listCatalogEducationSystems, listCatalogGrades } from "@/lib/db/catalog";
import { countWaitingSessionRequests, ownSessionRequests } from "@/lib/db/own-requests";
import { expireOwnOffers } from "@/lib/db/request-offers";
import { listOwnedWorkspaces } from "@/lib/db/workspaces";
import { scoped } from "@/lib/db/scoped";
import { listRequestBranches } from "@/lib/db/teacher-requests";
import {
  branchRequestCatalog,
  branchRequestExtras,
  globalRequestCatalog,
  ownClassOptions,
  requestContactFor,
} from "@/lib/teacher-request-options";
import { deriveSessionDisplayStatus } from "@/lib/db/sessions";
import { sessionDisplayName, sessionKind } from "@/lib/session-label";
import { teacherPortalHistoryFloor, teacherSessionListWhere } from "@/lib/db/teacher-portal";
import { formatDate, formatDay, formatTime, formatTimeRange } from "@/lib/format";
import { Link } from "@/lib/i18n/navigation";
import { ROUTES } from "@/lib/routes";
import { requestsAllowed } from "@/lib/teacher-requests";
import { addDays, centreTimeZone, todayInTimezone } from "@/lib/scheduling";
import { closeEndedSessions } from "@/lib/db/session-lifecycle";
import { prisma } from "@/lib/db/client";
import { DEFAULT_PAGE_SIZE, parsePageParam } from "@/lib/validation/people";
import {
  ALL_WORKSPACES_PLACE,
  TEACHER_SESSION_TABS,
  TEACHER_UPCOMING_DAYS,
  teacherSessionTabSchema,
  type TeacherSessionTab,
} from "@/lib/validation/teacher";
import { EmptyState } from "@/components/shared/empty-state";
import { ResultsRegion } from "@/components/shared/results-region";
import { cn } from "@/lib/utils";
import { workspaceStripeClass } from "@/lib/workspace-colors";

const STATUS_BADGE = {
  SCHEDULED: "info",
  LIVE: "success",
  COMPLETED: "neutral",
  CANCELLED: "danger",
  RESCHEDULED: "warning",
} as const;

/** The earliest date a session can have — Past's start when the history preference is "all" (U6). */
const BEGINNING = new Date("2000-01-01T00:00:00.000Z");

/**
 * The teacher's own session list (spec §4.2 item 2). Z9 (D-Z09 item 1): it
 * opens on the teacher's sessions with **nothing to set** — three tabs in the
 * URL (`?tab=`): **Today** (the default, a Live session highlighted), then
 * **Next 30 days** (`upcoming`: tomorrow through today + 30, AA2), then **Past** (newest
 * first, under the teacher's own U6 history preference — never a centre
 * window). Each tab shows its count. The Branch filter stays (All branches by
 * default); the old date, range, status, grade and student-search filters are
 * gone from this page. Paged when long.
 *
 * U7: across every branch in view as a **union of per-branch scoped reads**
 * (`scoped(ctx).sessions.*` per branch, merged and paged in memory), never one
 * query spanning branches. Each branch resolves its own "today" (R7b) and its
 * own history floor (U6); each row names its branch under All branches. Past
 * reads each branch's newest `page × size` rows (`searchLatest`) and pages the
 * merge, so a deep page never loads a whole history.
 *
 * AA10 (T32, D-AA10-2): the union also takes the teacher's own PERSONAL
 * workspaces — each read under its own context (`getWorkspaceContext`, the
 * owner's), the same search, close and history floor, exactly as the
 * calendar does (W8d) — so **All** lists branch and workspace sessions
 * together, each row tagged with its place (a branch's name, or the
 * workspace's name and colour dot). Filters: **Place** (All · each branch ·
 * My workspaces · each workspace), **Grade**, **System**. A workspace-only
 * teacher reaches the page too (`getTeacherWorkspaceScope`). Every filter
 * value is re-checked against what the teacher holds; workspaces never join
 * the branch scope (`inView`).
 *
 * BUG5 (note 30): a fourth tab, **Requested** (`?tab=requested`) — the sessions
 * they asked for, with each one's state (`components/teacher/session-requests.tsx`),
 * at every branch they asked, or the one the Place filter names. A workspace
 * takes no requests. Its count is what still waits.
 */
export default async function TeacherSessionsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const scope = await getTeacherWorkspaceScope();
  const rawParams = await searchParams;
  const { tab } = teacherSessionTabSchema.parse(rawParams);
  const requested = rawParams.tab === "requested";
  const owned = await listOwnedWorkspaces(prisma, scope.user.id);
  // `?branch=` (U7's link) still works: it is a place.
  const rawPlace = rawParams.place ?? rawParams.branch ?? "";
  const placeIsBranch = scope.inView.some((ctx) => ctx.center.id === rawPlace);
  const placeIsWorkspace = owned.some((workspace) => workspace.id === rawPlace);
  const place = placeIsBranch || placeIsWorkspace || (rawPlace === ALL_WORKSPACES_PLACE && owned.length > 0) ? rawPlace : "";
  const branches: TenantContext[] = placeIsBranch
    ? scope.inView.filter((ctx) => ctx.center.id === place)
    : place === "" ? scope.inView : [];
  const workspacesShown = placeIsWorkspace
    ? owned.filter((workspace) => workspace.id === place)
    : place === "" || place === ALL_WORKSPACES_PLACE ? owned : [];
  // A row names its place whenever the teacher has more than one.
  const withPlace = scope.inView.length + owned.length > 1;
  const [grades, systems] = await Promise.all([listCatalogGrades(prisma, false), listCatalogEducationSystems(prisma, false)]);
  const gradeId = grades.some((grade) => grade.id === rawParams.grade) ? rawParams.grade! : null;
  const systemId = systems.some((system) => system.id === rawParams.system) ? rawParams.system! : null;
  const page = parsePageParam(rawParams.page);
  const pageSize = DEFAULT_PAGE_SIZE;

  const t = await getTranslations("TeacherSessions");
  const tCommon = await getTranslations("Settings.common");
  const tStatus = await getTranslations("Sessions.status");
  const tSessions = await getTranslations("Sessions");
  const locale = await getLocale();
  const now = new Date();

  const workspaceContexts = (
    await Promise.all(workspacesShown.map(async (workspace) => ({ workspace, ctx: await getWorkspaceContext(workspace.id) })))
  ).flatMap((entry) => (entry.ctx ? [{ workspace: entry.workspace, ctx: entry.ctx }] : []));
  const places: { ctx: TenantContext; workspace: (typeof owned)[number] | null }[] = [
    ...branches.map((ctx) => ({ ctx, workspace: null })),
    ...workspaceContexts.map(({ workspace, ctx }) => ({ ctx: ctx as TenantContext, workspace })),
  ];

  const perBranch = await Promise.all(
    places.map(async ({ ctx, workspace }) => {
      // R7b: each branch's own calendar day — the same "today" its own
      // sessions list and reception desk use.
      const timeZone = centreTimeZone(ctx.settings);
      const today = todayInTimezone(timeZone, now);
      const yesterday = addDays(today, -1);
      // U6: the teacher's own history preference (0 = all history, the
      // default) is Past's only limit — never a centre window. A floor after
      // yesterday reads as empty (start after end).
      const floor = teacherPortalHistoryFloor(ctx, now);
      const ranges: Record<TeacherSessionTab, { from: Date; to: Date }> = {
        today: { from: today, to: today },
        upcoming: { from: addDays(today, 1), to: addDays(today, TEACHER_UPCOMING_DAYS) },
        past: { from: floor && floor > BEGINNING ? floor : BEGINNING, to: yesterday },
      };
      const whereFor = (key: TeacherSessionTab) =>
        teacherSessionListWhere({ teacherId: ctx.user.id, ...ranges[key], gradeId, educationSystemId: systemId });

      // R2's lazy end-of-day close for the Past rows about to be shown (a
      // write, bounded to this teacher's ended days in view).
      if (tab === "past") {
        await closeEndedSessions(prisma, ctx.center.id, now, { ...ranges.past, teacherId: ctx.user.id });
      }

      const db = scoped(ctx);
      const [counts, rows] = await Promise.all([
        Promise.all(TEACHER_SESSION_TABS.map((key) => db.sessions.countListed(whereFor(key)))),
        requested
          ? []
          : tab === "past"
            ? db.sessions.searchLatest({ where: whereFor("past"), take: page * pageSize })
            : db.sessions.search({ where: whereFor(tab) }),
      ]);
      return {
        counts: Object.fromEntries(TEACHER_SESSION_TABS.map((key, index) => [key, counts[index]])) as Record<TeacherSessionTab, number>,
        rows: rows.map((row) => ({
          row,
          branch: ctx.center,
          workspace,
          displayStatus: deriveSessionDisplayStatus(row, now, timeZone),
        })),
      };
    }),
  );

  // The requests: the ones an open offer ran out on are moved first (AA14, rule 12).
  const requestsAt = placeIsBranch ? place : undefined;
  const takesRequests = place === "" || placeIsBranch;
  await expireOwnOffers(prisma, scope.user.id, now);
  const [waitingRequests, requests] = await Promise.all([
    takesRequests ? countWaitingSessionRequests(prisma, scope.user.id, requestsAt) : 0,
    requested && takesRequests ? ownSessionRequests(prisma, scope.user.id, requestsAt) : [],
  ]);

  // "Request a session" goes to one branch (U7). Y9 (D-Y09): the branches this
  // teacher teaches at that grant `changeRequest.create` and take their
  // requests (`requestsAllowed`: trusted, or open to any teacher — AA2), each with its own classes, picks and rooms; and every other branch open to
  // requests (a one-time session only, the global catalog). The action
  // re-resolves the branch it is sent.
  const requestBranches = scope.inView.filter(
    (ctx) => ctxCan(ctx, "changeRequest.create") && requestsAllowed(ctx.membership?.isTrustedTeacher, ctx.settings),
  );
  const memberIds = new Set(scope.contexts.map((branch) => branch.center.id));
  const others = (await listRequestBranches(prisma, scope.user.id)).filter(
    (branch) => branch.canRequest && !branch.member && !memberIds.has(branch.id),
  );
  const globalCatalog = others.length > 0 ? await globalRequestCatalog(locale) : null;
  const requestOptions: RequestBranchOption[] = [
    ...(await Promise.all(
      requestBranches.map(async (ctx) => {
        const { todayIso } = await branchRequestExtras(ctx.center.id);
        return {
          id: ctx.center.id,
          name: branchName(ctx.center, locale),
          member: true,
          classes: await ownClassOptions(ctx, locale, tCommon("none")),
          catalog: await branchRequestCatalog(ctx, tCommon("inactive")),
          todayIso,
        };
      }),
    )),
    ...(await Promise.all(
      others.map(async (branch) => {
        const { todayIso } = await branchRequestExtras(branch.id);
        return { id: branch.id, name: branchName(branch, locale), member: false, classes: [], catalog: globalCatalog!, todayIso };
      }),
    )),
  ];
  const contact = others.length > 0 ? await requestContactFor(scope.user.id, locale) : undefined;

  const counts = Object.fromEntries(
    TEACHER_SESSION_TABS.map((key) => [key, perBranch.reduce((sum, entry) => sum + entry.counts[key], 0)]),
  ) as Record<TeacherSessionTab, number>;
  const direction = tab === "past" ? -1 : 1;
  const merged = perBranch
    .flatMap((entry) => entry.rows)
    .sort(
      (a, b) =>
        direction * (a.row.date.getTime() - b.row.date.getTime()) ||
        direction * a.row.startTime.localeCompare(b.row.startTime) ||
        placeName(a).localeCompare(placeName(b), locale),
    );
  // Today and Next 30 days are read whole (bounded); Past is the merge of
  // each branch's newest page × size rows, so its total is the counted one.
  const total = requested ? requests.length : tab === "past" ? counts.past : merged.length;
  const onPage = <T,>(rows: T[]) => rows.slice((page - 1) * pageSize, page * pageSize);
  const pageEntries = onPage(merged);

  const placeName = (entry: { branch: { name: string; nameEn: string | null }; workspace: { name: string } | null }) =>
    entry.workspace ? entry.workspace.name : branchName(entry.branch, locale);
  const buildHref = (targetPage: number) => {
    const params = new URLSearchParams();
    if (requested) params.set("tab", "requested");
    else if (tab !== "today") params.set("tab", tab);
    if (place) params.set("place", place);
    if (gradeId) params.set("grade", gradeId);
    if (systemId) params.set("system", systemId);
    if (targetPage > 1) params.set("page", String(targetPage));
    const qs = params.toString();
    return qs ? `${ROUTES.teacherSessions}?${qs}` : ROUTES.teacherSessions;
  };

  return (
    <div className="flex flex-col gap-6">
      {/* Z3 (D-Z03 item 6): a request is occasional — a header button opens the form in a dialog. */}
      <PageHeader
        title={t("title")}
        description={t(`tabs.description.${requested ? "requested" : tab}`)}
        action={
          requestOptions.length > 0 ? (
            // Z17 (D-Z17): the page's one main action — at the thumb on a phone.
            <BottomActionBar>
            <SessionRequestDialog
              label={t("request.button")}
              title={t("request.title")}
              description={t("request.description")}
              cancelLabel={tCommon("cancel")}
              branches={requestOptions}
              defaultSubjectId={scope.user.defaultSubjectId}
              contact={contact}
            />
            </BottomActionBar>
          ) : undefined
        }
      />

      <QueueTabs
        tabs={[
          ...TEACHER_SESSION_TABS.map((key) => ({ key, label: t(`tabs.${key}`), count: counts[key] })),
          { key: "requested", label: t("tabs.requested"), count: waitingRequests },
        ]}
        active={requested ? "requested" : tab}
        basePath={ROUTES.teacherSessions}
        label={t("tabs.label")}
        selectLabel={t("tabs.selectLabel")}
        allKey="today"
        param="tab"
        keep={{ place: place || null, grade: gradeId, system: systemId }}
      />

      <SessionPlaceFilters
        branches={scope.inView.map((ctx) => ({ id: ctx.center.id, name: branchName(ctx.center, locale) }))}
        workspaces={owned.map((workspace) => ({ id: workspace.id, name: workspace.name, color: workspace.color }))}
        grades={requested ? [] : grades.map((grade) => ({ id: grade.id, name: catalogLabel(locale, grade) }))}
        systems={requested ? [] : systems.map((system) => ({ id: system.id, name: catalogLabel(locale, system) }))}
        place={place}
        gradeId={gradeId ?? ""}
        systemId={systemId ?? ""}
      />

      <ResultsRegion className="flex flex-col gap-4">
        {requested ? (
          <SessionRequests requests={onPage(requests)} now={now} />
        ) : pageEntries.length === 0 ? (
          <EmptyState icon={<CalendarSearch />} title={t(`tabs.empty.${tab}`)} description={t(`tabs.emptyHint.${tab}`)} />
        ) : (
          <ul className="stagger-in flex flex-col gap-3">
            {pageEntries.map(({ row, branch, workspace, displayStatus }) => {
              const live = displayStatus === "LIVE";
              return (
                <li key={row.id}>
                  <Link
                    href={workspace ? ROUTES.teacherWorkspaceSession(workspace.id, row.id) : ROUTES.teacherSession(row.id)}
                    className={cn(
                      "flex min-h-11 flex-col gap-2 rounded-xl border p-4 transition-ui hover:shadow-card-hover focus-ring sm:flex-row sm:items-center sm:justify-between",
                      // Z9: a Live session is highlighted (present = green, docs/04 semantic colours).
                      live ? "border-success bg-success-bg" : "border-border bg-surface hover:border-border-strong",
                      // AA10 (T32): a workspace session carries its colour as a stripe on the start edge.
                      workspace ? cn("border-s-4", workspaceStripeClass(workspace.color)) : null,
                    )}
                  >
                    <div className="min-w-0">
                      <p className="flex min-w-0 flex-wrap items-center gap-2 text-sm font-semibold text-text-primary">
                        <span className="min-w-0 truncate">{sessionDisplayName(locale, row)}</span>
                        <SessionKindBadge kind={sessionKind(row)} />
                      </p>
                      <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-text-muted">
                        {withPlace ? (
                          <span className="inline-flex items-center gap-1.5 font-medium text-text-secondary">
                            {workspace ? <WorkspaceDot color={workspace.color} /> : null}
                            {placeName({ branch, workspace })}
                          </span>
                        ) : null}
                        {workspace ? <Badge variant="neutral">{t("privateTag")}</Badge> : null}
                        {tab === "today" ? null : <span>{formatDate(row.date, locale)}</span>}
                        <span className="tabular-nums">{formatTimeRange(row.startTime, row.endTime, locale)}</span>
                        {workspace ? null : <span>{row.room?.name ?? tCommon("none")}</span>}
                      </p>
                      {/* U2 — a replacement says where it came from; the original is not listed. */}
                      {row.rescheduledFrom ? (
                        <p className="mt-1 text-xs text-text-secondary">
                          {tSessions("movedFrom", {
                            date: formatDay(row.rescheduledFrom.date, locale),
                            time: formatTime(row.rescheduledFrom.startTime, locale),
                          })}
                        </p>
                      ) : null}
                    </div>
                    <div className="flex shrink-0 items-center gap-3">
                      <span className="text-xs text-text-muted">
                        {t("columns.marked", { count: row._count.attendees })}
                      </span>
                      <Badge variant={STATUS_BADGE[displayStatus]}>{tStatus(displayStatus)}</Badge>
                    </div>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}

        <Pagination page={page} pageSize={pageSize} total={total} buildHref={buildHref} />
      </ResultsRegion>
    </div>
  );
}
