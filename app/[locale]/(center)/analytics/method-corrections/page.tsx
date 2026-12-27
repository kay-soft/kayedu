import { ArrowLeftRight } from "lucide-react";
import { getLocale, getTranslations } from "next-intl/server";

import { BranchFilter } from "@/app/[locale]/(center)/analytics/discounts/branch-filter";
import { resolveAnalyticsRollup } from "@/app/[locale]/(center)/analytics/rollup-scope";
import { TeacherFilter } from "@/app/[locale]/(center)/analytics/teacher-filter";
import { Pagination } from "@/components/center/pagination";
import { DateFilter } from "@/components/shared/date-filter";
import { EmptyState } from "@/components/shared/empty-state";
import { FilterBar } from "@/components/shared/filter-bar";
import { MethodCorrections } from "@/components/shared/method-corrections";
import { PageHeader } from "@/components/shared/page-header";
import { PageSection } from "@/components/shared/page-section";
import { ResultsRegion } from "@/components/shared/results-region";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { getTenantContext, requirePermission } from "@/lib/auth/tenant";
import { branchName, orgGroupName } from "@/lib/branch-name";
import { correctedMoneyInPeriod } from "@/lib/db/analytics";
import { prisma } from "@/lib/db/client";
import { methodCorrectionViews, moneySubjects } from "@/lib/db/method-corrections";
import { scoped } from "@/lib/db/scoped";
import { clampRangeToVisibility, teacherVisibilityWindowFloor, visibilityWindowFloor } from "@/lib/db/visibility";
import { expenseCategoryLabel } from "@/lib/expense-category";
import { formatDate, formatDayRange, formatMoney } from "@/lib/format";
import { Link } from "@/lib/i18n/navigation";
import { displayName, localDisplayName } from "@/lib/person-name";
import { ROUTES } from "@/lib/routes";
import { centreTimeZone, dateKey, resolveSharedDateFilter, todayInTimezone } from "@/lib/scheduling";
import { methodCorrectionsFilterSchema } from "@/lib/validation/analytics";
import { toSharedDateFilterInput } from "@/lib/validation/date-filter";
import { DEFAULT_PAGE_SIZE, parsePageParam } from "@/lib/validation/people";

/**
 * **Corrected payment methods (BUG1B, D-BUG1B-8)** — the list behind the line
 * under Analytics' "Money by payment method": every correction of the money
 * that table counts for the period, whenever the correction was made, newest
 * first. The same readers' rights as that table (`analytics.center.view` and
 * `center.profit.view`), the same windows and the same teacher filter, so the
 * number there is the number here. Under the organization roll-up each branch
 * is read on its own, under its own rules (rollup-scope.ts, CLAUDE.md rule 1).
 */
export default async function MethodCorrectionsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const ctx = await getTenantContext("center");
  await requirePermission(ctx, "analytics.center.view");
  await requirePermission(ctx, "center.profit.view");

  const raw = await searchParams;
  const parsed = methodCorrectionsFilterSchema.safeParse(raw);
  const filters = parsed.success
    ? parsed.data
    : { range: "day" as const, date: null, from: null, to: null, teacherId: null, branch: null };

  const now = new Date();
  const timeZone = centreTimeZone(ctx.settings);
  const requested = resolveSharedDateFilter(toSharedDateFilterInput(filters), timeZone, now);
  const [t, tMethod, tAnalytics, tDiscounts, locale] = await Promise.all([
    getTranslations("Analytics.correctionsPage"),
    getTranslations("MethodCorrection"),
    getTranslations("Analytics"),
    getTranslations("Analytics.discountsPage"),
    getLocale(),
  ]);

  // As on Analytics: one teacher's money is read under the teacher window.
  const byTeacher = filters.teacherId !== null;
  const [rollup, teachers] = await Promise.all([
    resolveAnalyticsRollup(ctx, requested, now),
    scoped(ctx).teachers.list({ active: true }),
  ]);
  const own = clampRangeToVisibility(requested, byTeacher ? teacherVisibilityWindowFloor(ctx, now) : visibilityWindowFloor(ctx, now));
  const all = rollup
    ? rollup.branches.map((row) => ({
        centerId: row.branch.id,
        branchName: branchName(row.branch, locale),
        range: byTeacher ? row.teacherRange : row.range,
        timeZone: row.timeZone,
      }))
    : [{ centerId: ctx.center.id, branchName: null, range: { from: own.start, to: own.end }, timeZone }];
  const picked = filters.branch ? all.filter((scope) => scope.centerId === filters.branch) : [];
  const scopes = picked.length > 0 ? picked : all;
  const period = scopes[0]?.range ?? { from: requested.start, to: requested.end };

  const found = (
    await Promise.all(
      scopes.map(async (scope) =>
        (await correctedMoneyInPeriod(prisma, scope.centerId, scope.range, scope.timeZone, filters.teacherId)).map((row) => ({ ...row, scope })),
      ),
    )
  )
    .flat()
    .sort((a, b) => b.correctedAt.getTime() - a.correctedAt.getTime() || a.correctionId.localeCompare(b.correctionId));
  const page = parsePageParam(raw.page);
  const listed = found.slice((page - 1) * DEFAULT_PAGE_SIZE, page * DEFAULT_PAGE_SIZE);

  // Who, why and whose money: only for the rows on this page, one branch at a time.
  const details = await Promise.all(
    scopes.map(async (scope) => {
      const rows = listed.filter((row) => row.scope === scope);
      return Promise.all([
        methodCorrectionViews(prisma, scope.centerId, rows.map((row) => row.correctionId)),
        moneySubjects(prisma, scope.centerId, rows),
      ]);
    }),
  );
  const views = new Map(details.flatMap(([byId]) => [...byId]));
  const subjects = new Map(details.flatMap(([, byRow]) => [...byRow]));

  const buildHref = (target: number) => {
    const params = new URLSearchParams();
    for (const key of ["range", "date", "from", "to", "teacherId", "branch"] as const) {
      const value = filters[key];
      if (value) params.set(key, value);
    }
    if (target > 1) params.set("page", String(target));
    return `${ROUTES.centerAnalyticsMethodCorrections}?${params}`;
  };
  const periodText = formatDayRange(period.from, period.to, locale);

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={t("title")}
        description={t("subtitle")}
        back={{ href: ROUTES.centerAnalytics, label: tDiscounts("back") }}
        action={
          rollup ? (
            <Badge variant="brand">{tAnalytics("rollup.badge", { organization: orgGroupName(rollup.orgGroup, locale) })}</Badge>
          ) : undefined
        }
      />

      <Card>
        <CardContent>
          <FilterBar>
            <DateFilter
              value={{ range: filters.range, date: filters.date ?? "", from: filters.from ?? "", to: filters.to ?? "" }}
              todayIso={dateKey(todayInTimezone(timeZone, now))}
              resetHref={ROUTES.centerAnalyticsMethodCorrections}
            />
            <TeacherFilter
              teacherId={filters.teacherId ?? ""}
              teachers={teachers.map((teacher) => ({ value: teacher.userId, label: localDisplayName(teacher, teacher.user, locale) }))}
            />
            {rollup ? (
              <BranchFilter
                branch={filters.branch ?? ""}
                branches={rollup.branches.map((row) => ({ value: row.branch.id, label: branchName(row.branch, locale) }))}
              />
            ) : null}
          </FilterBar>
        </CardContent>
      </Card>

      <ResultsRegion className="flex flex-col gap-6">
        {found.length === 0 ? (
          <EmptyState
            icon={<ArrowLeftRight className="size-6" aria-hidden />}
            title={t("emptyTitle")}
            description={t("emptyDescription", { period: periodText })}
          />
        ) : (
          <PageSection title={t("count", { count: found.length })} description={t("periodNote", { period: periodText })}>
            <Card>
              <CardContent className="flex flex-col gap-4">
                <ul className="flex flex-col divide-y divide-border-subtle" data-method-correction-list>
                  {listed.map((row) => {
                    const view = views.get(row.correctionId);
                    const subject = subjects.get(row.rowId);
                    const about = subject?.person
                      ? displayName(subject.person, locale)
                      : subject?.category
                        ? expenseCategoryLabel(subject.category, locale)
                        : (subject?.text ?? null);
                    return (
                      <li key={row.correctionId} className="flex flex-col gap-1 py-3 text-sm">
                        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                          <span className="min-w-0 font-medium break-words text-text-primary">
                            {[tMethod(`kind.${row.kind}`), about].filter(Boolean).join(" · ")}
                          </span>
                          <span className="font-semibold whitespace-nowrap tabular-nums text-text-primary">
                            {formatMoney(row.amount, locale)}
                          </span>
                        </div>
                        <p className="text-xs break-words text-text-secondary">
                          {[row.scope.branchName, formatDate(row.day, locale)].filter(Boolean).join(" · ")}
                        </p>
                        <MethodCorrections corrections={view ? [view] : []} timeZone={row.scope.timeZone} />
                        {/* A session page is one branch's: linked on a single branch only. */}
                        {row.sessionId && !rollup ? (
                          <Link
                            href={ROUTES.centerSession(row.sessionId)}
                            className="inline-flex min-h-11 w-fit items-center rounded-sm text-sm font-medium text-brand focus-ring hover:underline md:min-h-8"
                          >
                            {t("openSession")}
                          </Link>
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
                <Pagination page={page} pageSize={DEFAULT_PAGE_SIZE} total={found.length} buildHref={buildHref} />
              </CardContent>
            </Card>
          </PageSection>
        )}
      </ResultsRegion>
    </div>
  );
}
