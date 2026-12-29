import { getLocale, getTranslations } from "next-intl/server";

import {
  SessionRequestDialog,
  type RequestBranchOption,
} from "@/app/[locale]/(teacher)/teacher/sessions/session-request-form";
import { Pagination } from "@/components/center/pagination";
import { SessionDateFilter, SessionListGroups } from "@/components/teacher/session-list-groups";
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
import { joinSessionLists, sessionListAt } from "@/lib/db/session-overview";
import { classDisplayName, sessionDisplayName, sessionKind } from "@/lib/session-label";
import { ownClassFilterOptions, teacherPortalHistoryFloor, teacherSessionListWhere } from "@/lib/db/teacher-portal";
import { formatDate, formatDay, formatTime, formatTimeRange } from "@/lib/format";
import { Link } from "@/lib/i18n/navigation";
import { ROUTES } from "@/lib/routes";
import { requestsAllowed } from "@/lib/teacher-requests";
import { addDays, centreTimeZone, commonTimeZone, dateKey, todayInTimezone } from "@/lib/scheduling";
import { closeEndedSessions } from "@/lib/db/session-lifecycle";
import { prisma } from "@/lib/db/client";
import { DEFAULT_PAGE_SIZE, parsePageParam } from "@/lib/validation/people";
import { SESSIONS_AROUND, parseSessionDates, sessionDatesRange, sessionDatesValue, sessionListHref } from "@/lib/validation/session-list";
import { ALL_WORKSPACES_PLACE, TEACHER_SESSION_TABS, teacherSessionTabSchema } from "@/lib/validation/teacher";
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

/** The earliest date a session can have — where the end-of-day close starts when the history preference is "all" (U6). */
const BEGINNING = new Date("2000-01-01T00:00:00.000Z");

/**
 * The teacher's own session list (spec §4.2 item 2). BUG8 (note 36, D-BUG8-7):
 * it opens on **the next 6 sessions** — a Live one first, highlighted — and
 * **the last 3** that ended or were cancelled, with nothing to set. With a date
 * filter it shows every session between two days instead, oldest first and
 * paged; a **Class** filter narrows either. Every filter stays in the address.
 * Never older than the teacher's own U6 history preference, and never a centre
 * window. (Z9's Today, Next 30 days and Past tabs are gone; an old `?tab=` link
 * opens the default view.)
 *
 * U7: across every branch in view as a **union of per-branch scoped reads**
 * (`scoped(ctx).sessions.*` per branch, merged and cut in memory —
 * `lib/db/session-overview.ts`), never one query spanning branches. Each branch
 * resolves its own "today" (R7b) and its own history floor (U6); each row names
 * its branch under All branches.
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
 * BUG5 (note 30): a second tab, **Requested** (`?tab=requested`) — the sessions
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
  const requested = tab === "requested";
  const dates = parseSessionDates(rawParams);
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

  const placeName = (entry: { branch: { name: string; nameEn: string | null }; workspace: { name: string } | null }) =>
    entry.workspace ? entry.workspace.name : branchName(entry.branch, locale);
  // BUG8: the Class filter — the teacher's own classes at each place shown; a
  // class belongs to one place, so its name carries it when there are several.
  const classes = requested
    ? []
    : (
        await Promise.all(
          places.map(async ({ ctx, workspace }) =>
            (await ownClassFilterOptions(prisma, ctx.center.id, ctx.user.id)).map((row) => ({
              id: row.id,
              name: [
                classDisplayName(locale, row, tCommon("none")),
                ...(withPlace && place !== ctx.center.id ? [placeName({ branch: ctx.center, workspace })] : []),
                ...(row.active ? [] : [tCommon("inactive")]),
              ].join(" · "),
            })),
          ),
        )
      ).flat();
  const classId = classes.some((row) => row.id === rawParams.class) ? rawParams.class! : null;

  const perPlace = requested ? [] : await Promise.all(
    places.map(async ({ ctx, workspace }) => {
      // R7b: each branch's own calendar day — the same "today" its own
      // sessions list and reception desk use.
      const timeZone = centreTimeZone(ctx.settings);
      const today = todayInTimezone(timeZone, now);
      // U6: the teacher's own history preference (0 = all history, the
      // default) is the only limit — never a centre window.
      const floor = teacherPortalHistoryFloor(ctx, now);
      // R2's lazy end-of-day close for the days that are over (a write, bounded
      // to this teacher's own ended days).
      await closeEndedSessions(prisma, ctx.center.id, now, {
        from: floor && floor > BEGINNING ? floor : BEGINNING,
        to: addDays(today, -1),
        teacherId: ctx.user.id,
      });

      const db = scoped(ctx);
      const own = teacherSessionListWhere({ teacherId: ctx.user.id, classGroupId: classId, gradeId, educationSystemId: systemId });
      const part = await sessionListAt(
        {
          read: ({ where, order, take }) =>
            order === "asc" ? db.sessions.search({ where: { AND: [own, where] }, take }) : db.sessions.searchLatest({ where: { AND: [own, where] }, take }),
          count: (where) => db.sessions.countListed({ AND: [own, where] }),
        },
        { dates, size: SESSIONS_AROUND, floor, timeZone, now, take: page * pageSize },
      );
      const named = (entries: typeof part.next) => entries.map((entry) => ({ ...entry, branch: ctx.center, workspace }));
      return {
        range: sessionDatesRange(dates, today, floor),
        part: { next: named(part.next), past: named(part.past), between: named(part.between), total: part.total },
      };
    }),
  );
  const list = joinSessionLists(perPlace.map((entry) => entry.part), { size: SESSIONS_AROUND, page, pageSize });
  // The days the list covers, over every place's own today and history floor.
  const ranges = perPlace.flatMap(({ range }) => (range && range.from <= range.to ? [range] : []));
  const shownRange =
    ranges.length > 0
      ? {
          from: new Date(Math.min(...ranges.map((range) => range.from.getTime()))),
          to: new Date(Math.max(...ranges.map((range) => range.to.getTime()))),
        }
      : null;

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

  const kept = { place, class: classId, grade: gradeId, system: systemId };
  const buildHref = (targetPage: number) =>
    sessionListHref(ROUTES.teacherSessions, dates, { tab: requested ? "requested" : null, ...kept }, targetPage);
  const todayIso = dateKey(todayInTimezone(commonTimeZone(places.map(({ ctx }) => centreTimeZone(ctx.settings))), now));

  return (
    <div className="flex flex-col gap-6">
      {/* Z3 (D-Z03 item 6): a request is occasional — a header button opens the form in a dialog. */}
      <PageHeader
        title={t("title")}
        description={t(`tabs.description.${tab}`)}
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
          ...TEACHER_SESSION_TABS.map((key) => ({ key, label: t(`tabs.${key}`), count: key === "requested" ? waitingRequests : undefined })),
        ]}
        active={tab}
        basePath={ROUTES.teacherSessions}
        label={t("tabs.label")}
        selectLabel={t("tabs.selectLabel")}
        allKey="sessions"
        param="tab"
        keep={{ ...kept, ...sessionDatesValue(dates) }}
      />

      <SessionPlaceFilters
        branches={scope.inView.map((ctx) => ({ id: ctx.center.id, name: branchName(ctx.center, locale) }))}
        workspaces={owned.map((workspace) => ({ id: workspace.id, name: workspace.name, color: workspace.color }))}
        classes={classes}
        dates={requested ? null : <SessionDateFilter dates={dates} todayIso={todayIso} resetHref={ROUTES.teacherSessions} />}
        grades={requested ? [] : grades.map((grade) => ({ id: grade.id, name: catalogLabel(locale, grade) }))}
        systems={requested ? [] : systems.map((system) => ({ id: system.id, name: catalogLabel(locale, system) }))}
        place={place}
        classId={classId ?? ""}
        gradeId={gradeId ?? ""}
        systemId={systemId ?? ""}
      />

      <ResultsRegion className="flex flex-col gap-4">
        {requested ? (
          <>
            <SessionRequests requests={requests.slice((page - 1) * pageSize, page * pageSize)} now={now} />
            <Pagination page={page} pageSize={pageSize} total={requests.length} buildHref={buildHref} />
          </>
        ) : (
          <SessionListGroups
            list={list}
            dates={dates}
            page={page}
            pageSize={pageSize}
            range={shownRange}
            buildHref={buildHref}
            render={(entries) => (
              <ul className="stagger-in flex flex-col gap-3">
                {entries.map(({ row, branch, workspace, displayStatus }) => {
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
                            <span>{formatDate(row.date, locale)}</span>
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
          />
        )}
      </ResultsRegion>
    </div>
  );
}
