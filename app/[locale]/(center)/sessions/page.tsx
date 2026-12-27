import { CalendarClock, CalendarSearch, ClipboardCheck, Radio, Wallet } from "lucide-react";
import { getLocale, getTranslations } from "next-intl/server";
import { buildCatalogFilter, buildCatalogPicker } from "@/lib/catalog-picker";

import {
  NewSessionDialog,
  type NewSessionClassOption,
} from "@/app/[locale]/(center)/sessions/new-session-dialog";
import { SessionFilters } from "@/app/[locale]/(center)/sessions/session-filters";
import { SESSION_COLUMNS } from "@/app/[locale]/(center)/sessions/session-columns";
import { SessionRow, type SessionRowData } from "@/app/[locale]/(center)/sessions/session-row";
import { ListHeader, ListTable } from "@/components/shared/list-header";
import { cn } from "@/lib/utils";
import { Pagination } from "@/components/center/pagination";
import { BottomActionBar } from "@/components/shared/bottom-action-bar";
import { PageHeader } from "@/components/shared/page-header";
import { EmptyState } from "@/components/shared/empty-state";
import { LinkButton } from "@/components/shared/link-button";
import { StatCard } from "@/components/shared/stat-card";
import { StatGrid } from "@/components/shared/stat-grid";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { PickBranchScreen } from "@/components/shell/pick-branch-screen";
import { requireBranchScope } from "@/lib/auth/branch-scope";
import { ctxCan, getTenantContext, requirePermission } from "@/lib/auth/tenant";
import { systemDefaultsById } from "@/lib/catalog";
import { revenueTotals } from "@/lib/db/analytics";
import { prisma } from "@/lib/db/client";
import { scoped } from "@/lib/db/scoped";
import { deriveSessionDisplayStatus, expectedCountsForSessions, sessionListWhere } from "@/lib/db/sessions";
import { classDisplayName, sessionDisplayName, sessionKind } from "@/lib/session-label";
import { DEFAULT_CENTER_VISIBILITY_DAYS, clampRangeToVisibility, visibilityWindowFloor } from "@/lib/db/visibility";
import { formatDay, formatMoney, formatNumber, formatTime } from "@/lib/format";
import { ROUTES } from "@/lib/routes";
import {
  centreTimeZone,
  dateKey,
  resolveSharedDateFilter,
  earliestBackdate,
  todayInTimezone,
} from "@/lib/scheduling";
import { closeEndedSessions } from "@/lib/db/session-lifecycle";
import { DEFAULT_PAGE_SIZE, parsePageParam } from "@/lib/validation/people";
import { sessionListFilterSchema } from "@/lib/validation/sessions";
import { dateFilterSchema, toSharedDateFilterInput } from "@/lib/validation/date-filter";
import { ResultsRegion } from "@/components/shared/results-region";
import { localDisplayName, localPersonName, otherLanguageName } from "@/lib/person-name";
import { teacherDefaultSubject } from "@/lib/teacher-subject";

/**
 * Today's Sessions dashboard (spec §4.1 item 7): a KPI row, filters (date/
 * week/month, teacher, subject, class, status) and a data table. The status
 * filter is derived from the clock (`deriveSessionDisplayStatus`), not a
 * stored column, so — unlike Students/Teachers/Classes — this list is
 * filtered and paginated in memory after one date-bounded query rather than
 * with `take`/`skip` in the database; the date range keeps that query small
 * (one center's day/week/month, never the whole table).
 */
export default async function SessionsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const ctx = await getTenantContext("center");
  if (requireBranchScope(ctx)) return <PickBranchScreen ctx={ctx} />;
  await requirePermission(ctx, "session.view");

  const rawParams = await searchParams;
  const parsedFilters = sessionListFilterSchema.safeParse(rawParams);
  // The date part is parsed on its own as well, so a rejected *sibling*
  // filter can never discard a date range the user just picked. Coupling the
  // two is what turned one over-strict enum into "the range resets to today":
  // a single bad field failed the whole object, and the fallback below then
  // silently replaced every filter, dates included.
  const parsedDates = dateFilterSchema.safeParse(rawParams);
  const dates = parsedDates.success
    ? parsedDates.data
    : { range: "day" as const, date: null, from: null, to: null };
  const filters = parsedFilters.success
    ? parsedFilters.data
    : {
        ...dates,
        teacherId: null,
        subjectId: null,
        gradeId: null,
        educationSystemId: null,
        classGroupId: null,
        status: null,
      };

  // R7b: the filter's "today", the visibility floor and the picker's today
  // marker are all the centre's calendar day (`todayInTimezone`).
  const now = new Date();
  const timeZone = centreTimeZone(ctx.settings);
  const todayIso = dateKey(todayInTimezone(timeZone, now));
  // Clamped to the data-visibility window (M19, docs/01 §7): a receptionist
  // (etc.) manipulating `?from=` cannot read further back than their centre's
  // window, regardless of what the shared date filter itself would allow.
  const { start: from, end: to } = clampRangeToVisibility(
    resolveSharedDateFilter(toSharedDateFilterInput(filters), timeZone, now),
    visibilityWindowFloor(ctx, now),
  );

  // R2's lazy end-of-day close for every session in view (one indexed query
  // when there is nothing to close), so the list shows closed records as such.
  await closeEndedSessions(prisma, ctx.center.id, now, { from, to });

  const db = scoped(ctx);
  const t = await getTranslations("Sessions");
  const tCommon = await getTranslations("Settings.common");
  const locale = await getLocale();

  const where = sessionListWhere({
    from,
    to,
    teacherId: filters.teacherId,
    subjectId: filters.subjectId,
    gradeId: filters.gradeId,
    educationSystemId: filters.educationSystemId,
    classGroupId: filters.classGroupId,
  });

  // R5 — "New session" (an extra session on a class, or a one-time one).
  // Only loaded for who may create one; the action re-checks regardless. Its
  // reads go out with the list's own, not after them (docs/08 §4.6.2).
  const canCreate = ctxCan(ctx, "session.manage");

  const [rows, teachers, systems, grades, subjects, classes, revenue, newSession] = await Promise.all([
    // AA1 (D-AA1): moved sessions are always listed, greyed, with their
    // "Rescheduled" badge; an old link's `?moved=` is simply ignored.
    db.sessions.search({ where, includeMoved: true }),
    db.teachers.list({ active: true }),
    db.educationSystems.list(),
    db.grades.list(),
    db.subjects.list(),
    db.classGroups.list(),
    // A 64-bit sum, net of refunds — the same figure the receipt and
    // Analytics show (SEC-2b: SEC-19, SEC-24).
    revenueTotals(prisma, ctx.center.id, { from, to }),
    canCreate
      ? Promise.all([
            db.classGroups.listForNewSession(),
            db.rooms.list(),
            db.roomLinks.list(),
          ]).then(([activeClasses, rooms, roomLinks]) => ({
            classes: activeClasses.map((classGroup): NewSessionClassOption => {
              const label = sessionDisplayName(locale, { classGroup });
              return {
                id: classGroup.id,
                label: label === "—" ? t("columns.untitled") : label,
                teacherId: classGroup.teacherId,
                roomId: classGroup.roomId ?? "",
                extraRoomIds: classGroup.roomId ? classGroup.extraRooms.map((extra) => extra.roomId) : [],
                slots: classGroup.schedules,
              };
            }),
            rooms: rooms.map((room) => ({
              id: room.id,
              name: room.name,
              capacity: room.capacity,
              active: room.active,
            })),
            roomLinks,
          }))
      : null,
  ]);

  const withStatus = rows.map((row) => ({
    row,
    displayStatus: deriveSessionDisplayStatus(row, now, timeZone),
  }));
  const filtered = filters.status
    ? withStatus.filter((entry) => entry.displayStatus === filters.status)
    : withStatus;

  const page = parsePageParam(rawParams.page);
  const pageSize = DEFAULT_PAGE_SIZE;
  const total = filtered.length;
  const pageEntries = filtered.slice((page - 1) * pageSize, page * pageSize);

  const teacherByUserId = new Map(
    teachers.map((teacher) => [teacher.userId, localDisplayName(teacher, teacher.user, locale)]),
  );

  const slotLabel = (slot: { date: Date; startTime: string }) => ({
    date: formatDay(slot.date, locale),
    time: formatTime(slot.startTime, locale),
  });

  // Z4 (D-Z04) — each row's expected count: who is expected at that session
  // (enrolled by its start, still enrolled). One query for the page.
  const expectedBySession = await expectedCountsForSessions(
    prisma,
    ctx.center.id,
    pageEntries.map(({ row }) => row),
    timeZone,
  );

  const tableRows: SessionRowData[] = pageEntries.map(({ row, displayStatus }) => ({
    sessionId: row.id,
    className: sessionDisplayName(locale, row),
    kind: sessionKind(row),
    teacherName: teacherByUserId.get(row.teacherId) ?? tCommon("none"),
    roomName: row.room?.name ?? null,
    date: row.date,
    startTime: row.startTime,
    endTime: row.endTime,
    price: row.priceSnapshot,
    attendeeCount: row._count.attendees,
    // A one-time session (R5) has no class, so nobody is expected at it.
    enrolledCount: expectedBySession.get(row.id) ?? 0,
    displayStatus,
    // U2 — "Moved to …" on a moved original (greyed), "Moved from …" on its replacement.
    movedTo: row.rescheduledTo ? slotLabel(row.rescheduledTo) : null,
    movedFrom: row.rescheduledFrom ? slotLabel(row.rescheduledFrom) : null,
  }));

  // A moved original and its replacement are one session: the headline count
  // takes the replacement only, as it did before moved ones were listed (AA1).
  const sessionCount = filtered.filter(({ row }) => row.rescheduledToId === null).length;
  const liveCount = filtered.filter((entry) => entry.displayStatus === "LIVE").length;
  const markedCount = filtered.reduce((sum, entry) => sum + entry.row._count.attendees, 0);

  const teacherOptions = teachers.map((teacher) => ({
    value: teacher.userId,
    label: localDisplayName(teacher, teacher.user, locale),
    altLabel: otherLanguageName(localPersonName(teacher, teacher.user), locale),
    // The centre's own phone for them (docs/01 §6) — what the picker searches,
    // sent only to who may open the Teachers page (UI2, D-UI2-5).
    phone: ctxCan(ctx, "teacher.manage") ? teacher.phone : null,
    defaultSubjectId: teacherDefaultSubject(teacher),
  }));
  // `scoped(ctx)`'s catalog lists already resolve `.name` to this centre's own
  // display-name override or the catalog entry's bilingual name. The filter
  // lists every pick; New session only what is on offer here.
  const inactiveLabel = (name: string) => `${name} · ${tCommon("inactive")}`;
  const filterCatalog = buildCatalogFilter({ systems, grades, subjects }, inactiveLabel);
  const classOptions = classes.map((classGroup) => ({
    value: classGroup.id,
    label: classDisplayName(locale, classGroup, t("columns.untitled")),
  }));

  const buildHref = (targetPage: number) => {
    const params = new URLSearchParams();
    if (filters.range !== "day") params.set("range", filters.range);
    if (filters.date) params.set("date", filters.date);
    if (filters.from) params.set("from", filters.from);
    if (filters.to) params.set("to", filters.to);
    if (filters.teacherId) params.set("teacherId", filters.teacherId);
    if (filters.subjectId) params.set("subjectId", filters.subjectId);
    if (filters.gradeId) params.set("gradeId", filters.gradeId);
    if (filters.educationSystemId) params.set("educationSystemId", filters.educationSystemId);
    if (filters.classGroupId) params.set("classGroupId", filters.classGroupId);
    if (filters.status) params.set("status", filters.status);
    if (targetPage > 1) params.set("page", String(targetPage));
    const qs = params.toString();
    return qs ? `${ROUTES.centerSessions}?${qs}` : ROUTES.centerSessions;
  };

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={t("title")}
        description={t("subtitle", { count: sessionCount })}
        action={
          newSession ? (
            // Z17 (D-Z17): the page's one main action — at the thumb on a phone.
            <BottomActionBar>
            <NewSessionDialog
              classes={newSession.classes}
              teachers={teacherOptions}
              catalog={buildCatalogPicker({ systems, grades, subjects }, inactiveLabel)}
              systemDefaults={systemDefaultsById(systems)}
              rooms={newSession.rooms}
              roomLinks={newSession.roomLinks}
              todayIso={todayIso}
              earliestIso={dateKey(
                earliestBackdate(
                  todayInTimezone(timeZone, now),
                  ctx.settings?.centerDataVisibilityDays ?? DEFAULT_CENTER_VISIBILITY_DAYS,
                ),
              )}
              noneLabel={tCommon("none")}
            />
            </BottomActionBar>
          ) : undefined
        }
      />

      {/* Z17 (D-Z17): three counts and one short sum — two up on a phone, not four screen-wide tiles. */}
      <StatGrid count={4} dense>
        <StatCard
          label={t("stats.total")}
          value={formatNumber(sessionCount, locale)}
          icon={<CalendarClock className="size-4" />}
        />
        <StatCard
          label={t("stats.live")}
          value={formatNumber(liveCount, locale)}
          icon={<Radio className="size-4" />}
        />
        <StatCard
          label={t("stats.marked")}
          value={formatNumber(markedCount, locale)}
          icon={<ClipboardCheck className="size-4" />}
        />
        <StatCard
          label={t("stats.collected")}
          value={formatMoney(revenue.collected, locale)}
          icon={<Wallet className="size-4" />}
          zero={revenue.collected === 0}
          zeroLabel={t("zeroHint")}
        />
      </StatGrid>

      <Card>
        <CardHeader>
          <CardTitle>{t("listTitle")}</CardTitle>
          <CardDescription>{t("listDescription")}</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <SessionFilters
            dateFilter={{
              range: filters.range,
              date: filters.date ?? "",
              from: filters.from ?? "",
              to: filters.to ?? "",
            }}
            todayIso={todayIso}
            resetHref={ROUTES.centerSessions}
            teacherId={filters.teacherId ?? ""}
            subjectId={filters.subjectId ?? ""}
            gradeId={filters.gradeId ?? ""}
            educationSystemId={filters.educationSystemId ?? ""}
            classGroupId={filters.classGroupId ?? ""}
            status={filters.status ?? ""}
            teachers={teacherOptions}
            catalog={filterCatalog}
            classes={classOptions}
            allLabel={t("filters.all")}
          />

          <ResultsRegion className="flex flex-col gap-4">
            {tableRows.length === 0 ? (
              <EmptyState
                icon={<CalendarSearch />}
                tone="warning"
                title={t("empty")}
                description={t("emptyHint")}
                action={
                  <LinkButton href={ROUTES.centerSessions} size="sm" soft>
                    {t("clearFilters")}
                  </LinkButton>
                }
              />
            ) : (
              <ListTable>
                <ListHeader>
                  <span className={SESSION_COLUMNS.when}>{t("columns.when")}</span>
                  <span className={SESSION_COLUMNS.name}>{t("columns.class")}</span>
                  <span className={SESSION_COLUMNS.teacher}>{t("columns.teacher")}</span>
                  <span className={SESSION_COLUMNS.room}>{t("columns.room")}</span>
                  <span className={SESSION_COLUMNS.marked}>{t("columns.marked")}</span>
                  <span className={SESSION_COLUMNS.price}>{t("columns.price")}</span>
                  <span className={SESSION_COLUMNS.status}>{tCommon("status")}</span>
                </ListHeader>

                {tableRows.map((row) => (
                  <SessionRow key={row.sessionId} session={row} locale={locale} />
                ))}
              </ListTable>
            )}

            <Pagination page={page} pageSize={pageSize} total={total} buildHref={buildHref} />
          </ResultsRegion>
        </CardContent>
      </Card>
    </div>
  );
}
