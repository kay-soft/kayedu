import { ArrowRight, BadgePercent, Banknote, GraduationCap, NotebookText, TrendingDown, TrendingUp, UserPlus, Users, Wallet } from "lucide-react";
import { getLocale, getTranslations } from "next-intl/server";

import { MethodMoneyTable } from "@/app/[locale]/(center)/analytics/method-money-table";
import { BranchRevenueTable } from "@/app/[locale]/(center)/analytics/branch-revenue-table";
import { TeacherFilter } from "@/app/[locale]/(center)/analytics/teacher-filter";
import { TeacherRevenueTable } from "@/app/[locale]/(center)/analytics/teacher-revenue-table";
import { DateFilter } from "@/components/shared/date-filter";
import { FilterBar } from "@/components/shared/filter-bar";
import { PageHeader } from "@/components/shared/page-header";
import { PageSection } from "@/components/shared/page-section";
import { StatCard } from "@/components/shared/stat-card";
import { StatGrid } from "@/components/shared/stat-grid";
import { LinkButton } from "@/components/shared/link-button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import {
  ctxCan,
  getOwnerOrgGroups,
  getTenantContext,
  getUserCenterRelations,
  requirePermission,
} from "@/lib/auth/tenant";
import { can } from "@/lib/auth/permissions";
import { roleForExperience } from "@/lib/auth/relations";
import { orgGroupName } from "@/lib/branch-name";
import { loadPermissionGrants } from "@/lib/db/permissions";
import {
  discountTotals,
  expenseTotals,
  methodCorrectionCount,
  moneyByMethod,
  revenueByTeacher,
  revenueTotals,
  studentCounts,
  teacherCounts,
  workbookSalesTotals,
} from "@/lib/db/analytics";
import { prisma } from "@/lib/db/client";
import { fastAttendanceTotals } from "@/lib/db/fast-attendance";
import {
  discountTotalsRollup,
  expenseTotalsRollup,
  fastAttendanceTotalsRollup,
  methodCorrectionCountRollup,
  moneyByMethodRollup,
  revenueByBranch,
  revenueTotalsRollup,
  studentCountsRollup,
  teacherCountsRollup,
  workbookSalesTotalsRollup,
} from "@/lib/db/organizations";
import { scoped } from "@/lib/db/scoped";
import {
  clampRangeToVisibility,
  teacherVisibilityWindowFloor,
  visibilityWindowFloor,
} from "@/lib/db/visibility";
import { formatDayRange, formatMoney, formatNumber } from "@/lib/format";
import {
  centreTimeZone,
  dateKey,
  resolveSharedDateFilter,
  todayInTimezone,
} from "@/lib/scheduling";
import { analyticsFilterSchema } from "@/lib/validation/analytics";
import { toSharedDateFilterInput } from "@/lib/validation/date-filter";
import { ROUTES } from "@/lib/routes";
import { centerSettingsFor } from "@/lib/db/platform";
import { ResultsRegion } from "@/components/shared/results-region";
import { localDisplayName } from "@/lib/person-name";

/**
 * Analytics (M6, spec §4.1 item 5): the shared date filter (M18, day/week/
 * month/specific date/range) + by-teacher breakdown, all read from the frozen
 * `Payment` snapshots via `lib/db/analytics.ts` (docs/01 §3 — never
 * recomputed from the class's current price/cut). Gated behind
 * `analytics.center.view`, OWNER/MANAGER only — a receptionist has no path to
 * this screen at all, by UI or by URL (spec §7 acceptance criterion 9).
 */
export default async function AnalyticsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const ctx = await getTenantContext("center");
  await requirePermission(ctx, "analytics.center.view");
  const showProfit = ctxCan(ctx, "center.profit.view");

  const rawParams = await searchParams;
  const parsedFilters = analyticsFilterSchema.safeParse(rawParams);
  const filters = parsedFilters.success
    ? parsedFilters.data
    : { range: "day" as const, date: null, from: null, to: null, teacherId: null };

  // R7b: "today" is the active centre's calendar day. The "Whole Management"
  // rollup below shares this one `range` across every branch (a single
  // combined value is unavoidable there), so it is resolved once against the
  // *active* branch's timezone — the viewing context's own rule — and applied
  // to each branch's scoped query unchanged. Branches are Egyptian centres on
  // one timezone in practice; `check:timezone` pins the rule.
  const now = new Date();
  const timeZone = centreTimeZone(ctx.settings);
  // Clamped to the data-visibility window (M19, docs/01 §7) before it ever
  // reaches a query. U6: with a teacher selected the **whole page** reads
  // under the teacher window (1–30 days) — net is that teacher's centre share
  // minus branch-wide expenses, so mixing two periods on one page would make
  // it meaningless. Unfiltered, the page reads under the centre window.
  const requested = resolveSharedDateFilter(toSharedDateFilterInput(filters), timeZone, now);
  const teacherSelected = filters.teacherId !== null;
  const { start: from, end: to } = clampRangeToVisibility(
    requested,
    teacherSelected ? teacherVisibilityWindowFloor(ctx, now) : visibilityWindowFloor(ctx, now),
  );
  // The by-teacher breakdown is a read about individual teachers, so it is
  // clamped to the teacher window even on the unfiltered page — its own
  // period line says which days it covers.
  const { start: breakdownFrom, end: breakdownTo } = clampRangeToVisibility(
    requested,
    teacherVisibilityWindowFloor(ctx, now),
  );

  const t = await getTranslations("Analytics");
  const locale = await getLocale();
  const centerId = ctx.center.id;
  const range = { from, to };

  // "Whole Management" (M11): an Owner viewing every branch under their
  // organization instead of just the active one. `ctx.rollupOrganizationId`
  // is set by `getTenantContext()` when the active-selection cookie named an
  // Organization rather than a branch (lib/auth/active-center.ts) — the same
  // single cookie/flow `/select-center` always used, just resolving to two
  // different kinds of id. This never widens centerId-scoping — it is a
  // union of independent per-branch scoped queries summed in memory
  // (lib/db/organizations.ts), exactly like the teacher portal's combined
  // dashboard (docs/01-data-model.md §4).
  const orgGroups = ctx.rollupOrganizationId
    ? await getOwnerOrgGroups(ctx.user.id)
    : [];
  const orgGroup = orgGroups.find(
    (group) => group.organizationId === ctx.rollupOrganizationId,
  );

  // SEC-48: every branch in the roll-up is read under **its own** rules —
  // the viewer must hold `analytics.center.view` at that branch, and its rows
  // are clamped to that branch's own data-visibility window (its own
  // settings, read one branch at a time — never a cross-centre query).
  const rollupBranches = orgGroup
    ? (
        await Promise.all(
          orgGroup.branches.map(async (branch) => {
            const relation = (await getUserCenterRelations(ctx.user.id)).find(
              (item) => item.center.id === branch.id,
            );
            const role = relation ? roleForExperience(relation, "center") : null;
            if (!role || role === "STUDENT") return null;
            const grants = await loadPermissionGrants(prisma, branch.id, role);
            if (!can(role, "analytics.center.view", grants)) return null;
            const settings = await centerSettingsFor(prisma, branch.id);
            const { start, end } = clampRangeToVisibility(
              requested,
              teacherSelected
                ? teacherVisibilityWindowFloor({ isPlatformAdmin: ctx.isPlatformAdmin, settings }, now)
                : visibilityWindowFloor({ isPlatformAdmin: ctx.isPlatformAdmin, settings }, now),
            );
            return { branch, range: { from: start, to: end }, timeZone: centreTimeZone(settings) };
          }),
        )
      ).filter((row): row is NonNullable<typeof row> => row !== null)
    : null;
  const rollupBranchIds = rollupBranches?.map((row) => row.branch.id) ?? null;
  const rollupRanges = new Map(rollupBranches?.map((row) => [row.branch.id, row.range]) ?? []);

  const [revenue, expenses, students, teachers, byTeacher, teacherMemberships, byBranch, discounts, workbooks, byMethod, correctedMethods, fast] =
    await Promise.all([
      rollupBranchIds
        ? revenueTotalsRollup(prisma, rollupBranchIds, rollupRanges, filters.teacherId)
        : revenueTotals(prisma, centerId, range, filters.teacherId),
      rollupBranchIds
        ? expenseTotalsRollup(prisma, rollupBranchIds, rollupRanges)
        : expenseTotals(prisma, centerId, range),
      rollupBranchIds
        ? studentCountsRollup(prisma, rollupBranchIds, rollupRanges)
        : studentCounts(prisma, centerId, range),
      rollupBranchIds
        ? teacherCountsRollup(prisma, rollupBranchIds, rollupRanges)
        : teacherCounts(prisma, centerId, range),
      filters.teacherId || rollupBranchIds
        ? Promise.resolve([])
        : revenueByTeacher(prisma, centerId, { from: breakdownFrom, to: breakdownTo }),
      scoped(ctx).teachers.list({ active: true }),
      rollupBranchIds
        ? revenueByBranch(prisma, rollupBranches!.map((row) => row.branch), rollupRanges)
        : Promise.resolve([]),
      // Y11 (D-Y11 item 8) — the Discounts summary, from the frozen columns.
      // Z5 (D-Z05 item 2): who gave them and the rest live on /analytics/discounts.
      rollupBranchIds
        ? discountTotalsRollup(prisma, rollupBranchIds, rollupRanges, filters.teacherId)
        : discountTotals(prisma, centerId, range, filters.teacherId),
      // Y13 (D-Y13 item 5) — workbook sales from their frozen snapshots, each
      // branch on its own calendar day; the branch share is branch revenue.
      rollupBranches
        ? workbookSalesTotalsRollup(
            prisma,
            rollupBranches.map((row) => ({ id: row.branch.id, timeZone: row.timeZone })),
            rollupRanges,
            filters.teacherId,
          )
        : workbookSalesTotals(prisma, centerId, range, timeZone, filters.teacherId),
      // BUG1 (D-BUG1-6) — the same money by its frozen method, for whoever sees
      // profit. Not read at all for anyone else.
      !showProfit
        ? Promise.resolve(null)
        : rollupBranches
          ? moneyByMethodRollup(
              prisma,
              rollupBranches.map((row) => ({ id: row.branch.id, timeZone: row.timeZone })),
              rollupRanges,
              filters.teacherId,
            )
          : moneyByMethod(prisma, centerId, range, timeZone, filters.teacherId),
      // BUG1B (D-BUG1B-8) — how much of that money had its method corrected.
      !showProfit
        ? Promise.resolve(0)
        : rollupBranches
          ? methodCorrectionCountRollup(
              prisma,
              rollupBranches.map((row) => ({ id: row.branch.id, timeZone: row.timeZone })),
              rollupRanges,
              filters.teacherId,
            )
          : methodCorrectionCount(prisma, centerId, range, timeZone, filters.teacherId),
      // ADD8 (D-ADD8-9) — who came by a name alone. Their money is in Collected already.
      rollupBranchIds
        ? fastAttendanceTotalsRollup(prisma, rollupBranchIds, rollupRanges, filters.teacherId)
        : fastAttendanceTotals(prisma, centerId, range, filters.teacherId),
    ]);
  // The same period on a page of its own (Discounts; the corrections, with the teacher too).
  const samePeriod = (href: string, keys: readonly ("range" | "date" | "from" | "to" | "teacherId")[]) => {
    const params = new URLSearchParams();
    for (const key of keys) {
      const value = filters[key];
      if (value) params.set(key, String(value));
    }
    const query = params.toString();
    return query ? `${href}?${query}` : href;
  };
  const discountsHref = samePeriod(ROUTES.centerAnalyticsDiscounts, ["range", "date", "from", "to"]);
  const correctionsHref = samePeriod(ROUTES.centerAnalyticsMethodCorrections, ["range", "date", "from", "to", "teacherId"]);

  // Net: the branch's share of sessions and of workbook sales, less expenses (D-Y13 item 5).
  const net = revenue.centerShare + workbooks.branchShare - expenses.total;
  const daysInRange =
    from && to ? Math.max(1, Math.round((to.getTime() - from.getTime()) / 86_400_000) + 1) : null;
  const avgPerPayment = revenue.paymentCount > 0 ? Math.round(revenue.collected / revenue.paymentCount) : 0;
  const avgPerDay = daysInRange ? Math.round(revenue.collected / daysInRange) : null;

  // "Nothing was collected in this range" is a different answer from
  // "something is broken", and a wall of bold EGP 0 says the second one
  // (docs/04 §5 "KPI / stat card").
  const noRevenue = revenue.paymentCount === 0;
  // The second revenue row's card count, so `StatGrid` can pick a column
  // arrangement that divides evenly instead of leaving an orphan tile.
  const secondaryCount = (showProfit ? 2 : 0) + 1 + (avgPerDay !== null ? 1 : 0);

  const teacherNameByUserId = new Map(
    teacherMemberships.map((teacher) => [teacher.userId, localDisplayName(teacher, teacher.user, locale)]),
  );
  const teacherOptions = teacherMemberships.map((teacher) => ({
    value: teacher.userId,
    label: localDisplayName(teacher, teacher.user, locale),
  }));
  const breakdownRows = byTeacher.map((row) => ({
    ...row,
    teacherName: teacherNameByUserId.get(row.teacherId) ?? t("byTeacher.unknown"),
  }));

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={t("title")}
        description={t("subtitle")}
        action={
          orgGroup || ctxCan(ctx, "audit.view") ? (
            <div className="flex flex-wrap items-center gap-2">
              {orgGroup ? (
                <Badge variant="brand">
                  {t("rollup.badge", { organization: orgGroupName(orgGroup, locale) })}
                </Badge>
              ) : null}
              {/* SEC-2b (D-06): voids, refunds and unpaid check-ins live here. */}
              {ctxCan(ctx, "audit.view") ? (
                <LinkButton href={ROUTES.centerAudit}>{t("auditLink")}</LinkButton>
              ) : null}
            </div>
          ) : undefined
        }
      />

      {/* One filter row (docs/04 §5 "Filter row"): the date control and the
          teacher select are labelled fields on one baseline. The date control
          is the page's only date affordance (§11.7). */}
      <Card>
        <CardContent>
          <FilterBar>
            <DateFilter
              value={{
                range: filters.range,
                date: filters.date ?? "",
                from: filters.from ?? "",
                to: filters.to ?? "",
              }}
              todayIso={dateKey(todayInTimezone(timeZone, now))}
              resetHref={ROUTES.centerAnalytics}
            />
            <TeacherFilter teacherId={filters.teacherId ?? ""} teachers={teacherOptions} />
          </FilterBar>
        </CardContent>
      </Card>

      {/* Two rows, split by meaning: what came in, then what it left behind.
          Seven cards in one four-wide grid left an orphan row of three
          (docs/04 §5 "KPI grid"). `StatGrid` picks the columns from the
          count, so neither row can wrap into an orphan at any breakpoint. */}
      {/* The period in words under the heading (docs/04 §14.4) — a highlighted
          preset alone does not say which days are counted. */}
      <ResultsRegion className="flex flex-col gap-6">
        <PageSection title={t("revenue.title")} description={formatDayRange(from, to, locale)}>
        <StatGrid count={showProfit ? 3 : 1}>
          <StatCard
            label={t("revenue.collected")}
            value={formatMoney(revenue.collected, locale)}
            icon={<Wallet className="size-4" />}
            zero={noRevenue}
            zeroLabel={t("zeroHint")}
          />
          {showProfit ? (
            <>
              <StatCard
                label={t("revenue.centerShare")}
                value={formatMoney(revenue.centerShare, locale)}
                zero={noRevenue}
                zeroLabel={t("zeroHint")}
              />
              <StatCard
                label={t("revenue.teacherShare")}
                value={formatMoney(revenue.teacherShare, locale)}
                zero={noRevenue}
                zeroLabel={t("zeroHint")}
              />
            </>
          ) : null}
        </StatGrid>

        <StatGrid count={secondaryCount}>
          {showProfit ? (
            <>
              {/* With a teacher selected, revenue narrows but expenses cannot —
                  they are not split by teacher — so the two cards say so. */}
              <StatCard
                label={t("revenue.expenses")}
                value={formatMoney(expenses.total, locale)}
                zero={expenses.total === 0}
                zeroLabel={t("zeroHint")}
                hint={filters.teacherId ? t("revenue.branchWide") : undefined}
              />
              <StatCard
                label={t("revenue.net")}
                value={formatMoney(net, locale)}
                icon={net < 0 ? <TrendingDown className="size-4" /> : <TrendingUp className="size-4" />}
                zero={noRevenue && expenses.total === 0 && workbooks.sales === 0}
                zeroLabel={t("zeroHint")}
                hint={
                  filters.teacherId
                    ? t("revenue.branchWide")
                    : workbooks.branchShare > 0
                      ? t("revenue.netWithWorkbooks")
                      : undefined
                }
              />
            </>
          ) : null}
          <StatCard
            label={t("revenue.avgPerPayment")}
            value={formatMoney(avgPerPayment, locale)}
            icon={<Banknote className="size-4" />}
            zero={noRevenue}
            zeroLabel={t("zeroHint")}
          />
          {avgPerDay !== null ? (
            <StatCard
              label={t("revenue.avgPerDay")}
              value={formatMoney(avgPerDay, locale)}
              zero={noRevenue}
              zeroLabel={t("zeroHint")}
            />
          ) : null}
        </StatGrid>
        {/* ADD8 — one line, never a card: the figures above already hold it. */}
        {fast.people > 0 || fast.collected > 0 ? (
          <p data-fast-attendance className="text-sm text-text-secondary">
            {t("fastAttendance", { count: fast.people, amount: formatMoney(fast.collected, locale) })}
          </p>
        ) : null}
        </PageSection>

        {/* Y11 — discounts given in the period: the total and who bore them.
            Z5 (D-Z05 item 2): one summary card here; who gave them, by
            teacher and by session are on the Discounts page. Only when there
            is one. */}
        {discounts.count > 0 ? (
          <PageSection
            title={t("discounts.title")}
            description={t("discounts.description", { count: discounts.count })}
            action={
              <LinkButton href={discountsHref} variant="ghost" className="w-full sm:w-auto">
                {t("discounts.seeDetails")}
                <ArrowRight className="size-4 rtl:rotate-180" aria-hidden />
              </LinkButton>
            }
          >
            <StatGrid count={3}>
              <StatCard
                label={t("discounts.total")}
                value={formatMoney(discounts.total, locale)}
                hint={t("discounts.gross", { amount: formatMoney(discounts.gross, locale) })}
                icon={<BadgePercent className="size-4" />}
              />
              <StatCard label={t("discounts.branch")} value={formatMoney(discounts.centerPart, locale)} />
              <StatCard label={t("discounts.teacher")} value={formatMoney(discounts.teacherPart, locale)} />
            </StatGrid>
          </PageSection>
        ) : null}

        {/* Y13 — workbook sales in the period: the total and, for whoever
            sees profit, the two frozen shares. Only when there is one.
            Z7 (D-Z07 item 7): "Workbooks and codes" — the totals, then each
            kind's line (copies or codes, the total, and the shares). */}
        {workbooks.sales > 0 ? (
          <PageSection
            title={t("workbooks.title")}
            description={t("workbooks.description", {
              count: workbooks.copies,
              countLabel: formatNumber(workbooks.copies, locale),
            })}
          >
            <StatGrid count={showProfit ? 3 : 1}>
              <StatCard
                label={t("workbooks.total")}
                value={formatMoney(workbooks.total, locale)}
                icon={<NotebookText className="size-4" />}
              />
              {showProfit ? (
                <>
                  <StatCard label={t("workbooks.branchShare")} value={formatMoney(workbooks.branchShare, locale)} />
                  <StatCard label={t("workbooks.teacherShare")} value={formatMoney(workbooks.teacherShare, locale)} />
                </>
              ) : null}
            </StatGrid>
            <ul className="mt-3 flex flex-col divide-y divide-border-subtle rounded-xl border border-border bg-surface px-3" data-workbook-kinds>
              {(["WORKBOOK", "CODE"] as const).map((kind) => {
                const line = workbooks.byKind[kind];
                return (
                  <li key={kind} className="flex flex-col gap-1 py-2 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
                    <span className="text-sm font-medium text-text-primary">
                      {t(`workbooks.kind.${kind}`, { count: line.copies, countLabel: formatNumber(line.copies, locale) })}
                    </span>
                    <span className="text-sm tabular-nums text-text-secondary">
                      {showProfit
                        ? t("workbooks.lineProfit", {
                            total: formatMoney(line.total, locale),
                            branch: formatMoney(line.branchShare, locale),
                            teacher: formatMoney(line.teacherShare, locale),
                          })
                        : formatMoney(line.total, locale)}
                    </span>
                  </li>
                );
              })}
            </ul>
          </PageSection>
        ) : null}

        {/* BUG1 — "where is my money": what came in, went out and is left, by method. */}
        {byMethod ? (
          <PageSection title={t("byMethod.title")} description={t("byMethod.note")}>
            <Card>
              <CardContent className="flex flex-col gap-4">
                <MethodMoneyTable money={byMethod} locale={locale} />
                {byMethod.rows.length > 0 ? (
                  <div className="flex flex-col gap-1 text-xs text-text-secondary">
                    <p>{t("byMethod.check", { collected: formatMoney(revenue.collected, locale) })}</p>
                    <p>{t("byMethod.basis")}</p>
                    {filters.teacherId ? <p>{t("byMethod.branchWide")}</p> : null}
                    <p data-method-corrections-count={correctedMethods}>
                      {correctedMethods === 0 ? t("byMethod.correctionsNone") : t("byMethod.corrections", { count: correctedMethods })}
                    </p>
                    {correctedMethods > 0 ? (
                      <LinkButton href={correctionsHref} className="mt-1 w-full sm:w-fit">
                        {t("byMethod.correctionsOpen")}
                        <ArrowRight className="size-4 rtl:rotate-180" aria-hidden />
                      </LinkButton>
                    ) : null}
                  </div>
                ) : null}
              </CardContent>
            </Card>
          </PageSection>
        ) : null}

        {/* Two cards about students, three about teachers — five in one
            four-wide grid stranded a single tile on its own row. */}
        <PageSection title={t("users.title")}>
        <StatGrid count={2} dense>
          <StatCard
            label={t("users.totalStudents")}
            value={formatNumber(students.total, locale)}
            icon={<Users className="size-4" />}
          />
          <StatCard
            label={t("users.newStudents")}
            value={formatNumber(students.new, locale)}
            icon={<UserPlus className="size-4" />}
            zero={students.new === 0}
            zeroLabel={t("zeroHint")}
          />
        </StatGrid>
        <StatGrid count={3} dense>
          <StatCard
            label={t("users.totalTeachers")}
            value={formatNumber(teachers.total, locale)}
            icon={<GraduationCap className="size-4" />}
          />
          <StatCard label={t("users.activeTeachers")} value={formatNumber(teachers.active, locale)} />
          <StatCard
            label={t("users.newTeachers")}
            value={formatNumber(teachers.new, locale)}
            zero={teachers.new === 0}
            zeroLabel={t("zeroHint")}
          />
        </StatGrid>

        </PageSection>

        {orgGroup ? (
          <PageSection title={t("byBranch.title")} description={t("byBranch.description")}>
            <Card>
              <CardContent>
                <BranchRevenueTable rows={byBranch} showProfit={showProfit} locale={locale} />
              </CardContent>
            </Card>
          </PageSection>
        ) : null}

        {!filters.teacherId && !orgGroup ? (
          <PageSection
            title={t("byTeacher.title")}
            description={t("byTeacher.description", { period: formatDayRange(breakdownFrom, breakdownTo, locale) })}
          >
            <Card>
              <CardContent>
                <TeacherRevenueTable rows={breakdownRows} showProfit={showProfit} locale={locale} />
              </CardContent>
            </Card>
          </PageSection>
        ) : null}
      </ResultsRegion>
    </div>
  );
}
