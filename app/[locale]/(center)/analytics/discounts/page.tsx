import { BadgePercent } from "lucide-react";
import { getLocale, getTranslations } from "next-intl/server";

import { BranchFilter } from "@/app/[locale]/(center)/analytics/discounts/branch-filter";
import { resolveAnalyticsRollup } from "@/app/[locale]/(center)/analytics/rollup-scope";
import { DateFilter } from "@/components/shared/date-filter";
import { EmptyState } from "@/components/shared/empty-state";
import { FilterBar } from "@/components/shared/filter-bar";
import { PageHeader } from "@/components/shared/page-header";
import { PageSection } from "@/components/shared/page-section";
import { ResultsRegion } from "@/components/shared/results-region";
import { SoftLink } from "@/components/shared/soft-link";
import { StatCard } from "@/components/shared/stat-card";
import { StatGrid } from "@/components/shared/stat-grid";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { getTenantContext, requirePermission } from "@/lib/auth/tenant";
import { branchName, orgGroupName } from "@/lib/branch-name";
import {
  discountSessionLabels,
  discountsBySession,
  discountsByStaff,
  discountsByTeacher,
  discountTotals,
  sessionWideDiscounts,
  TOP_DISCOUNT_SESSIONS,
  type DiscountTotals,
  type SessionWideDiscountRow,
} from "@/lib/db/analytics";
import { prisma } from "@/lib/db/client";
import { actorNames } from "@/lib/db/payments";
import {
  clampRangeToVisibility,
  teacherVisibilityWindowFloor,
  visibilityWindowFloor,
} from "@/lib/db/visibility";
import { formatDay, formatDayRange, formatMoney, formatNumber, formatPercent, formatTime } from "@/lib/format";
import { ROUTES } from "@/lib/routes";
import { centreTimeZone, dateKey, resolveSharedDateFilter, todayInTimezone } from "@/lib/scheduling";
import { sessionDisplayName } from "@/lib/session-label";
import { discountsFilterSchema } from "@/lib/validation/analytics";
import { toSharedDateFilterInput } from "@/lib/validation/date-filter";
import { displayName } from "@/lib/person-name";

/** One branch this page reads: the active one, or one branch of the roll-up. */
type BranchScope = {
  centerId: string;
  /** Shown beside each row under the roll-up; null on a single branch. */
  branchName: string | null;
  range: { from: Date; to: Date };
  teacherRange: { from: Date; to: Date };
};

type PartsRow = { key: string; name: string; branchName: string | null; count: number; total: number; centerPart: number; teacherPart: number };

/**
 * Discounts (Z5, D-Z05 item 2) — who gave discounts and who bore them, for a
 * period: the totals by bearer, by the staff member who recorded them, by
 * teacher (what the branch and the teacher bore on their sessions), the
 * sessions with the most discount (each linking to it), and the session-wide
 * discounts on the period's sessions.
 *
 * The same permission and window as Analytics: `analytics.center.view`, the
 * centre window — the by-teacher section, a read about individual teachers,
 * under the teacher window with its own period line (U6, as on Analytics).
 * Everything is read off the frozen `Payment` columns (lib/db/analytics.ts),
 * never recomputed. Under the organization roll-up every branch is read on
 * its own, under its own rules, and summed in memory (rollup-scope.ts,
 * CLAUDE.md rule 1); a branch filter narrows it to one.
 */
export default async function DiscountsAnalyticsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const ctx = await getTenantContext("center");
  await requirePermission(ctx, "analytics.center.view");

  const parsed = discountsFilterSchema.safeParse(await searchParams);
  const filters = parsed.success
    ? parsed.data
    : { range: "day" as const, date: null, from: null, to: null, branch: null };

  const now = new Date();
  const timeZone = centreTimeZone(ctx.settings);
  const requested = resolveSharedDateFilter(toSharedDateFilterInput(filters), timeZone, now);
  const t = await getTranslations("Analytics.discountsPage");
  const tDiscounts = await getTranslations("Discounts");
  const locale = await getLocale();

  const rollup = await resolveAnalyticsRollup(ctx, requested, now);
  let scopes: BranchScope[];
  if (rollup) {
    const all = rollup.branches.map((row) => ({
      centerId: row.branch.id,
      branchName: branchName(row.branch, locale),
      range: row.range,
      teacherRange: row.teacherRange,
    }));
    const picked = filters.branch ? all.filter((scope) => scope.centerId === filters.branch) : [];
    scopes = picked.length > 0 ? picked : all;
  } else {
    const centre = clampRangeToVisibility(requested, visibilityWindowFloor(ctx, now));
    const teacher = clampRangeToVisibility(requested, teacherVisibilityWindowFloor(ctx, now));
    scopes = [
      {
        centerId: ctx.center.id,
        branchName: null,
        range: { from: centre.start, to: centre.end },
        teacherRange: { from: teacher.start, to: teacher.end },
      },
    ];
  }
  // The period lines: the active branch's (a roll-up shares one requested period).
  const period = scopes[0]?.range ?? { from: requested.start, to: requested.end };
  const teacherPeriod = scopes[0]?.teacherRange ?? period;

  // One scoped read per branch, then summed or merged in memory.
  const perBranch = await Promise.all(
    scopes.map(async (scope) => {
      const [totals, byStaff, byTeacher, bySession, sessionWide] = await Promise.all([
        discountTotals(prisma, scope.centerId, scope.range),
        discountsByStaff(prisma, scope.centerId, scope.range),
        discountsByTeacher(prisma, scope.centerId, scope.teacherRange),
        discountsBySession(prisma, scope.centerId, scope.range),
        sessionWideDiscounts(prisma, scope.centerId, scope.range),
      ]);
      const sessionIds = [...new Set([...bySession.rows.map((row) => row.sessionId), ...sessionWide.map((row) => row.sessionId)])];
      const labels = await discountSessionLabels(prisma, scope.centerId, sessionIds);
      // Staff, teachers and whoever set a session discount: this branch's local names (CLAUDE.md rule 4).
      const people = await actorNames(prisma, scope.centerId, [
        ...new Set([
          ...byStaff.map((row) => row.userId),
          ...byTeacher.map((row) => row.teacherId),
          ...labels.map((row) => row.teacherId),
          ...sessionWide.flatMap((row) => (row.setBy ? [row.setBy] : [])),
        ]),
      ]);
      return { scope, totals, byStaff, byTeacher, bySession, sessionWide, labels: new Map(labels.map((row) => [row.id, row])), people };
    }),
  );

  const totals = perBranch.reduce<DiscountTotals>(
    (sum, branch) => ({
      gross: sum.gross + branch.totals.gross,
      total: sum.total + branch.totals.total,
      centerPart: sum.centerPart + branch.totals.centerPart,
      teacherPart: sum.teacherPart + branch.totals.teacherPart,
      count: sum.count + branch.totals.count,
    }),
    { gross: 0, total: 0, centerPart: 0, teacherPart: 0, count: 0 },
  );
  const personName = (people: Map<string, { firstName: string; lastName: string }>, id: string, fallback: string) => {
    const name = people.get(id);
    return name ? displayName(name, locale) : fallback;
  };
  const byLargest = (a: PartsRow, b: PartsRow) => b.total - a.total || a.name.localeCompare(b.name, locale);

  const staffRows: PartsRow[] = perBranch
    .flatMap(({ scope, byStaff, people }) =>
      byStaff.map((row) => ({
        key: `${scope.centerId}:${row.userId}`,
        name: personName(people, row.userId, t("unknownStaff")),
        branchName: scope.branchName,
        ...row,
      })),
    )
    .sort(byLargest);
  const teacherRows: PartsRow[] = perBranch
    .flatMap(({ scope, byTeacher, people }) =>
      byTeacher.map((row) => ({
        key: `${scope.centerId}:${row.teacherId}`,
        name: personName(people, row.teacherId, t("unknownTeacher")),
        branchName: scope.branchName,
        ...row,
      })),
    )
    .sort(byLargest);
  const sessionCount = perBranch.reduce((sum, branch) => sum + branch.bySession.sessionCount, 0);
  const sessionRows = perBranch
    .flatMap(({ scope, bySession, labels, people }) =>
      bySession.rows.flatMap((row) => {
        const label = labels.get(row.sessionId);
        if (!label) return [];
        return [
          {
            ...row,
            key: `${scope.centerId}:${row.sessionId}`,
            // A session page is one branch's: linked on a single branch only.
            href: rollup ? null : ROUTES.centerSession(row.sessionId),
            branchName: scope.branchName,
            title: sessionDisplayName(locale, label),
            when: t("sessionWhen", { day: formatDay(label.date, locale), time: formatTime(label.startTime, locale) }),
            teacher: personName(people, label.teacherId, t("unknownTeacher")),
          },
        ];
      }),
    )
    .sort((a, b) => b.total - a.total || a.key.localeCompare(b.key))
    .slice(0, TOP_DISCOUNT_SESSIONS);
  const sessionWideRows = perBranch.flatMap(({ scope, sessionWide, labels, people }) =>
    sessionWide.flatMap((row) => {
      const label = labels.get(row.sessionId);
      if (!label) return [];
      return [
        {
          ...row,
          key: `${scope.centerId}:${row.sessionId}`,
          href: rollup ? null : ROUTES.centerSession(row.sessionId),
          branchName: scope.branchName,
          title: sessionDisplayName(locale, label),
          when: t("sessionWhen", { day: formatDay(label.date, locale), time: formatTime(label.startTime, locale) }),
          setBy: row.setBy ? personName(people, row.setBy, t("unknownStaff")) : t("unknownStaff"),
        },
      ];
    }),
  );

  const valueLabel = (row: Pick<SessionWideDiscountRow, "kind" | "value">) =>
    row.kind === "PERCENT" ? formatPercent(row.value, locale) : formatMoney(row.value, locale);
  const bearerLabel = (row: Pick<SessionWideDiscountRow, "bearer" | "branchPart" | "branchPercent">) =>
    row.bearer !== "SPLIT"
      ? tDiscounts(`bearerShort.${row.bearer}`)
      : row.branchPercent !== null
        ? tDiscounts("bearerSplitPercent", { percent: formatPercent(row.branchPercent, locale) })
        : row.branchPart !== null
          ? tDiscounts("bearerSplitAmount", { amount: formatMoney(row.branchPart, locale) })
          : tDiscounts("bearerShort.SPLIT");
  const parts = (row: { centerPart: number; teacherPart: number }) =>
    t("parts", { branch: formatMoney(row.centerPart, locale), teacher: formatMoney(row.teacherPart, locale) });

  const branchOptions = rollup?.branches.map((row) => ({ value: row.branch.id, label: branchName(row.branch, locale) })) ?? [];

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={t("title")}
        description={t("subtitle")}
        back={{ href: ROUTES.centerAnalytics, label: t("back") }}
        action={
          rollup ? (
            <Badge variant="brand">{t("rollupBadge", { organization: orgGroupName(rollup.orgGroup, locale) })}</Badge>
          ) : undefined
        }
      />

      <Card>
        <CardContent>
          <FilterBar>
            <DateFilter
              value={{ range: filters.range, date: filters.date ?? "", from: filters.from ?? "", to: filters.to ?? "" }}
              todayIso={dateKey(todayInTimezone(timeZone, now))}
              resetHref={ROUTES.centerAnalyticsDiscounts}
            />
            {rollup ? <BranchFilter branch={filters.branch ?? ""} branches={branchOptions} /> : null}
          </FilterBar>
        </CardContent>
      </Card>

      <ResultsRegion className="flex flex-col gap-6">
        {totals.count === 0 ? (
          <EmptyState
            icon={<BadgePercent className="size-6" aria-hidden />}
            title={t("emptyTitle")}
            description={t("emptyDescription", { period: formatDayRange(period.from, period.to, locale) })}
          />
        ) : (
          <>
            {/* Totals, and who bore them — reconciles with Analytics' summary card. */}
            <PageSection
              title={t("totals.title")}
              description={t("totals.description", {
                count: totals.count,
                period: formatDayRange(period.from, period.to, locale),
              })}
            >
              <StatGrid count={3}>
                <StatCard
                  label={t("totals.total")}
                  value={formatMoney(totals.total, locale)}
                  hint={t("totals.gross", { amount: formatMoney(totals.gross, locale) })}
                  icon={<BadgePercent className="size-4" />}
                />
                <StatCard label={t("totals.branch")} value={formatMoney(totals.centerPart, locale)} />
                <StatCard label={t("totals.teacher")} value={formatMoney(totals.teacherPart, locale)} />
              </StatGrid>
            </PageSection>

            {/* Who gave them: the staff member who recorded each discounted payment. */}
            {/* UI1: short lists sit side by side from xl. */}
            <div className="grid gap-6 xl:grid-cols-2 xl:items-start">
            <PageSection title={t("byStaff.title")} description={t("byStaff.description")}>
              <PartsList rows={staffRows} locale={locale} countLabel={(count) => t("payments", { count })} parts={parts} />
            </PageSection>

            {/* By teacher: the discounts on their sessions, under the teacher window. */}
            <PageSection
              title={t("byTeacher.title")}
              description={t("byTeacher.description", {
                period: formatDayRange(teacherPeriod.from, teacherPeriod.to, locale),
              })}
            >
              {teacherRows.length > 0 ? (
                <PartsList rows={teacherRows} locale={locale} countLabel={(count) => t("payments", { count })} parts={parts} />
              ) : (
                <EmptyState compact title={t("byTeacher.empty")} />
              )}
            </PageSection>
            </div>

            {/* The sessions with the most discount, each linking to it. */}
            <PageSection
              title={t("bySession.title")}
              description={t("bySession.description", {
                shown: formatNumber(sessionRows.length, locale),
                count: sessionCount,
                total: formatNumber(sessionCount, locale),
              })}
            >
              <Card>
                <CardContent>
                  <ul className="flex flex-col divide-y divide-border-subtle" data-discount-sessions>
                    {sessionRows.map((row) => (
                      <li key={row.key} className="flex flex-col gap-1 py-2.5 text-sm">
                        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                          {row.href ? (
                            <SoftLink
                              href={row.href}
                              className="min-w-0 break-words font-medium text-text-primary underline-offset-4 hover:underline focus-ring"
                            >
                              {row.title}
                            </SoftLink>
                          ) : (
                            <span className="min-w-0 break-words font-medium text-text-primary">{row.title}</span>
                          )}
                          <span className="font-semibold tabular-nums text-text-primary">{formatMoney(row.total, locale)}</span>
                        </div>
                        <p className="text-xs break-words text-text-secondary">
                          {[row.branchName, row.when, row.teacher, t("payments", { count: row.count })]
                            .filter(Boolean)
                            .join(" · ")}
                        </p>
                        <p className="text-xs text-text-muted">{parts(row)}</p>
                      </li>
                    ))}
                  </ul>
                </CardContent>
              </Card>
            </PageSection>
          </>
        )}

        {/* The session-wide discounts on the period's sessions (they can exist before any payment uses them). */}
        {sessionWideRows.length > 0 ? (
          <PageSection title={t("sessionWide.title")} description={t("sessionWide.description")}>
            <Card>
              <CardContent>
                <ul className="flex flex-col divide-y divide-border-subtle" data-session-wide-discounts>
                  {sessionWideRows.map((row) => (
                    <li key={row.key} className="flex flex-col gap-1 py-2.5 text-sm">
                      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                        {row.href ? (
                          <SoftLink
                            href={row.href}
                            className="min-w-0 break-words font-medium text-text-primary underline-offset-4 hover:underline focus-ring"
                          >
                            {row.title}
                          </SoftLink>
                        ) : (
                          <span className="min-w-0 break-words font-medium text-text-primary">{row.title}</span>
                        )}
                        <Badge variant="success">{valueLabel(row)}</Badge>
                      </div>
                      <p className="text-xs break-words text-text-secondary">
                        {[row.branchName, row.when, bearerLabel(row)].filter(Boolean).join(" · ")}
                      </p>
                      <p className="text-xs break-words text-text-muted">
                        {t("sessionWide.meta", {
                          name: row.setBy,
                          count: row.paymentCount,
                          amount: formatMoney(row.total, locale),
                        })}
                      </p>
                    </li>
                  ))}
                </ul>
              </CardContent>
            </Card>
          </PageSection>
        ) : null}
      </ResultsRegion>
    </div>
  );
}

/** A who-and-how-much list: stacked rows at every width (docs/04 §6 — never a sideways scroll). */
function PartsList({
  rows,
  locale,
  countLabel,
  parts,
}: {
  rows: PartsRow[];
  locale: string;
  countLabel: (count: number) => string;
  parts: (row: PartsRow) => string;
}) {
  return (
    <Card>
      <CardContent>
        <ul className="flex flex-col divide-y divide-border-subtle">
          {rows.map((row) => (
            <li key={row.key} className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 py-2.5 text-sm">
              <span className="min-w-0 break-words font-medium text-text-primary">
                {row.name}
                {row.branchName ? <span className="ms-2 text-xs font-normal text-text-muted">{row.branchName}</span> : null}
              </span>
              <span className="flex flex-wrap items-baseline gap-x-3 text-text-secondary">
                <span>{countLabel(row.count)}</span>
                <span className="font-semibold tabular-nums text-text-primary">{formatMoney(row.total, locale)}</span>
              </span>
              <span className="basis-full text-xs text-text-muted">{parts(row)}</span>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}
