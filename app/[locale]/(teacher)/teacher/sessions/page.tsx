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
import { BranchFilter } from "@/components/teacher/branch-filter";
import { Badge } from "@/components/ui/badge";
import { ctxCan } from "@/lib/auth/tenant";
import { branchesInView, getTeacherScope, showsBranches } from "@/lib/auth/teacher-scope";
import { branchName } from "@/lib/branch-name";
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
  TEACHER_SESSION_TABS,
  TEACHER_UPCOMING_DAYS,
  teacherSessionTabSchema,
  type TeacherSessionTab,
} from "@/lib/validation/teacher";
import { EmptyState } from "@/components/shared/empty-state";
import { ResultsRegion } from "@/components/shared/results-region";
import { cn } from "@/lib/utils";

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
 */
export default async function TeacherSessionsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const scope = await getTeacherScope();
  const rawParams = await searchParams;
  const { tab } = teacherSessionTabSchema.parse(rawParams);
  const branches = branchesInView(scope, rawParams.branch);
  const withBranch = showsBranches(scope);
  const branchFilter = withBranch && branches.length === 1 ? branches[0].center.id : null;
  const page = parsePageParam(rawParams.page);
  const pageSize = DEFAULT_PAGE_SIZE;

  const t = await getTranslations("TeacherSessions");
  const tCommon = await getTranslations("Settings.common");
  const tStatus = await getTranslations("Sessions.status");
  const tSessions = await getTranslations("Sessions");
  const locale = await getLocale();
  const now = new Date();

  const perBranch = await Promise.all(
    branches.map(async (ctx) => {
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
        teacherSessionListWhere({ teacherId: ctx.user.id, ...ranges[key] });

      // R2's lazy end-of-day close for the Past rows about to be shown (a
      // write, bounded to this teacher's ended days in view).
      if (tab === "past") {
        await closeEndedSessions(prisma, ctx.center.id, now, { ...ranges.past, teacherId: ctx.user.id });
      }

      const db = scoped(ctx);
      const [counts, rows] = await Promise.all([
        Promise.all(TEACHER_SESSION_TABS.map((key) => db.sessions.countListed(whereFor(key)))),
        tab === "past"
          ? db.sessions.searchLatest({ where: whereFor("past"), take: page * pageSize })
          : db.sessions.search({ where: whereFor(tab) }),
      ]);
      return {
        counts: Object.fromEntries(TEACHER_SESSION_TABS.map((key, index) => [key, counts[index]])) as Record<TeacherSessionTab, number>,
        rows: rows.map((row) => ({
          row,
          branch: ctx.center,
          displayStatus: deriveSessionDisplayStatus(row, now, timeZone),
        })),
      };
    }),
  );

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
        const { rooms, todayIso } = await branchRequestExtras(ctx.center.id);
        return {
          id: ctx.center.id,
          name: branchName(ctx.center, locale),
          member: true,
          classes: await ownClassOptions(ctx, locale, tCommon("none")),
          catalog: await branchRequestCatalog(ctx, tCommon("inactive")),
          rooms,
          todayIso,
        };
      }),
    )),
    ...(await Promise.all(
      others.map(async (branch) => {
        const { rooms, todayIso } = await branchRequestExtras(branch.id);
        return { id: branch.id, name: branchName(branch, locale), member: false, classes: [], catalog: globalCatalog!, rooms, todayIso };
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
        branchName(a.branch, locale).localeCompare(branchName(b.branch, locale), locale),
    );
  // Today and Next 30 days are read whole (bounded); Past is the merge of
  // each branch's newest page × size rows, so its total is the counted one.
  const total = tab === "past" ? counts.past : merged.length;
  const pageEntries = merged.slice((page - 1) * pageSize, page * pageSize);

  const buildHref = (targetPage: number) => {
    const params = new URLSearchParams();
    if (tab !== "today") params.set("tab", tab);
    if (branchFilter) params.set("branch", branchFilter);
    if (targetPage > 1) params.set("page", String(targetPage));
    const qs = params.toString();
    return qs ? `${ROUTES.teacherSessions}?${qs}` : ROUTES.teacherSessions;
  };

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
        tabs={TEACHER_SESSION_TABS.map((key) => ({ key, label: t(`tabs.${key}`), count: counts[key] }))}
        active={tab}
        basePath={ROUTES.teacherSessions}
        label={t("tabs.label")}
        selectLabel={t("tabs.selectLabel")}
        allKey="today"
        param="tab"
        keep={{ branch: branchFilter }}
      />

      {withBranch ? (
        <BranchFilter
          branches={scope.inView.map((ctx) => ({ id: ctx.center.id, name: branchName(ctx.center, locale) }))}
          value={branchFilter ?? ""}
        />
      ) : null}

      <ResultsRegion className="flex flex-col gap-4">
        {pageEntries.length === 0 ? (
          <EmptyState icon={<CalendarSearch />} title={t(`tabs.empty.${tab}`)} description={t(`tabs.emptyHint.${tab}`)} />
        ) : (
          <ul className="stagger-in flex flex-col gap-3">
            {pageEntries.map(({ row, branch, displayStatus }) => {
              const live = displayStatus === "LIVE";
              return (
                <li key={row.id}>
                  <Link
                    href={ROUTES.teacherSession(row.id)}
                    className={cn(
                      "flex min-h-11 flex-col gap-2 rounded-xl border p-4 transition-ui hover:shadow-card-hover focus-ring sm:flex-row sm:items-center sm:justify-between",
                      // Z9: a Live session is highlighted (present = green, docs/04 semantic colours).
                      live ? "border-success bg-success-bg" : "border-border bg-surface hover:border-border-strong",
                    )}
                  >
                    <div className="min-w-0">
                      <p className="flex min-w-0 flex-wrap items-center gap-2 text-sm font-semibold text-text-primary">
                        <span className="min-w-0 truncate">{sessionDisplayName(locale, row)}</span>
                        <SessionKindBadge kind={sessionKind(row)} />
                      </p>
                      <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-text-muted">
                        {withBranch ? <span className="font-medium text-text-secondary">{branchName(branch, locale)}</span> : null}
                        {tab === "today" ? null : <span>{formatDate(row.date, locale)}</span>}
                        <span className="tabular-nums">{formatTimeRange(row.startTime, row.endTime, locale)}</span>
                        <span>{row.room?.name ?? tCommon("none")}</span>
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
