import { Fragment, type ReactNode } from "react";
import { BookOpen, BriefcaseBusiness, Building2, CalendarCheck, Coins, Undo2 } from "lucide-react";
import { getLocale, getTranslations } from "next-intl/server";

import { DateFilter } from "@/components/shared/date-filter";
import { EmptyState } from "@/components/shared/empty-state";
import { FilterBar } from "@/components/shared/filter-bar";
import { FormMessage } from "@/components/shared/form-message";
import { PageSection } from "@/components/shared/page-section";
import { ResultsRegion } from "@/components/shared/results-region";
import { SoftLink } from "@/components/shared/soft-link";
import { StatCard } from "@/components/shared/stat-card";
import { StatGrid } from "@/components/shared/stat-grid";
import { WorkbookPositionBadge } from "@/components/shared/workbook-position";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { TeacherWorkbookLine } from "@/lib/db/analytics";
import type { EarningsParts, EarningsSource, EarningsSummary, SourceEarnings } from "@/lib/db/teacher-earnings";
import { Link } from "@/lib/i18n/navigation";
import type { MethodMoney } from "@/lib/method-money";
import { ROUTES } from "@/lib/routes";
import { formatDate, formatDayRange, formatMoney, formatNumber } from "@/lib/format";
import { cn } from "@/lib/utils";
import { EARNINGS_PRESETS, earningsFilterValue, type EarningsPart, type EarningsPeriodChoice } from "@/lib/validation/earnings";

/**
 * The Earnings page's body (W8d — D-W29, D-W41; BUG8, note 38, D-BUG8-9; docs/04
 * §11.38), shared by the teacher's page and the assistant's (Full only).
 * Server-rendered from already-scoped per-source results
 * (`lib/db/teacher-earnings.ts`): it sums nothing itself, and it names sources and
 * classes only — never a student (item 7).
 *
 * - **One filter row**: the shared date filter (§11.7) with the page's own
 *   presets — last 7, 30 and 90 days, this month — and its calendar range.
 * - **The parts**, each a link with its total, refunds already taken off: All
 *   together, Classes and sessions at centers, Private classes, Workbooks and
 *   codes. The three add up to All. Under them, the chosen one.
 * - **All together**: refunds, paid sessions and attendance counts, what each
 *   place brought, and one small trend — a list by week, of sessions only.
 * - **At centers**: per branch, your share, refunds, collected after refunds, and
 *   — for the teacher — paid out and not yet paid out (item 3).
 *   **Private classes**: collected only, never in "not yet paid out", and — for
 *   the teacher — by payment method. **By class** inside each, stacked rows at
 *   every width (§6: no horizontal scroll).
 * - **Workbooks and codes** (Z6, Z8): per place, copies sold, earned and — at a
 *   branch — paid in the period and owed now (a balance).
 */
export async function EarningsView({
  audience,
  choice,
  todayIso,
  basePath,
  part,
  parts,
  totals,
  places,
  sources,
  summary,
  classLabels,
  workbooks = {},
  methods = null,
}: {
  audience: "teacher" | "assistant";
  choice: EarningsPeriodChoice;
  todayIso: string;
  /** The page itself: where its filters and parts point. */
  basePath: string;
  part: EarningsPart;
  /** The parts this reader has, in order. */
  parts: readonly EarningsPart[];
  totals: EarningsParts;
  /** Every place, whatever the part. */
  places: SourceEarnings[];
  /** The chosen part's places, and their summary. */
  sources: SourceEarnings[];
  summary: EarningsSummary;
  /** `${centerId}:${classGroupId}` → the class's name at that source. */
  classLabels: Record<string, string>;
  /** Z6 — the teacher's workbook line per branch (centerId → line); Z8 — and per owned workspace. The teacher's page only. */
  workbooks?: Record<string, TeacherWorkbookLine>;
  /** Private classes by payment method — the teacher's page only. */
  methods?: MethodMoney | null;
}) {
  const [t, tPaidWith, locale] = await Promise.all([getTranslations("Earnings"), getTranslations("PaidWith"), getLocale()]);
  const money = (value: number) => formatMoney(value, locale);
  const count = (value: number) => formatNumber(value, locale);
  // Y11 — already out of the share above; shown so the teacher sees why.
  // UI1: an assistant reads about the teacher's share, never "your share".
  const forTeacher = audience === "teacher";
  const discountsLabel = forTeacher ? t("branches.discountsYouBore") : t("branches.discountsTeacherBore");
  const presets = EARNINGS_PRESETS.map((kind) => ({ kind, label: t(`presets.${kind}`) }));
  const filter = earningsFilterValue(choice);
  const ranges = places.map((entry) => entry.range).filter((range): range is { start: Date; end: Date } => range !== null);
  const periodStart = ranges.length > 0 ? new Date(Math.min(...ranges.map((range) => range.start.getTime()))) : null;
  const periodEnd = ranges.length > 0 ? new Date(Math.max(...ranges.map((range) => range.end.getTime()))) : null;
  const clamps = places.map((entry) => entry.clampedFrom).filter((floor): floor is Date => floor !== null);
  const clampedFrom = clamps.length > 0 ? new Date(Math.max(...clamps.map((floor) => floor.getTime()))) : null;

  const partHref = (key: EarningsPart) => {
    const query = new URLSearchParams();
    if (key !== "all") query.set("part", key);
    if (choice.period === "custom") for (const [name, value] of Object.entries(filter)) if (value) query.set(name, value);
    if (choice.period !== "custom" && !choice.invalid) query.set("range", choice.period);
    const search = query.toString();
    return search ? `${basePath}?${search}` : basePath;
  };

  const moneyRow = (label: ReactNode, value: number, tone?: "muted" | "total") => (
    <div className={cn("flex items-baseline justify-between gap-3", tone === "total" && "border-t border-border pt-2")}>
      <dt className={cn("min-w-0 text-sm break-words", tone === "muted" ? "text-text-secondary" : "text-text-primary", tone === "total" && "font-semibold")}>
        {label}
      </dt>
      <dd className={cn("shrink-0 text-sm tabular-nums text-text-primary", tone === "total" ? "font-semibold" : "font-medium")}>{money(value)}</dd>
    </div>
  );

  const placeTitle = (source: EarningsSource) => (
    <CardTitle as="h3" className="flex min-w-0 flex-wrap items-center gap-2">
      {source.kind === "BRANCH" ? (
        <Building2 className="size-4 shrink-0 text-text-muted" aria-hidden />
      ) : (
        <BriefcaseBusiness className="size-4 shrink-0 text-text-muted" aria-hidden />
      )}
      <span className="min-w-0 truncate">{source.name}</span>
      {source.kind === "WORKSPACE" ? <Badge variant="neutral">{t("workspaces.private")}</Badge> : null}
    </CardTitle>
  );
  const placeGrid = (children: ReactNode) => (
    <div className="grid gap-4 lg:grid-cols-2 lg:[&>*:last-child:nth-child(odd)]:col-span-2">{children}</div>
  );

  const classLines = (entry: SourceEarnings) => (
    <div className="flex flex-col gap-2">
      <h4 className="text-xs font-medium text-text-secondary">{t("classes.title")}</h4>
      {entry.classes.length === 0 ? (
        <p className="text-sm text-text-muted">{t("classes.empty")}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {entry.classes.map((line) => {
            const label =
              line.classGroupId === null
                ? t("classes.oneOff")
                : (classLabels[`${entry.source.centerId}:${line.classGroupId}`] ?? t("classes.unnamed"));
            return (
              <li
                key={line.classGroupId ?? "one-off"}
                className="flex flex-col gap-1 rounded-lg border border-border-subtle px-3 py-2 sm:flex-row sm:items-center sm:justify-between sm:gap-4"
              >
                <div className="min-w-0">
                  <p className="break-words text-sm font-medium text-text-primary">{label}</p>
                  <p className="text-xs text-text-secondary">
                    {t("classes.line", {
                      paid: count(line.paidSessions),
                      present: count(line.attendance.present),
                      late: count(line.attendance.late),
                      absent: count(line.attendance.absent),
                    })}
                  </p>
                </div>
                <div className="flex shrink-0 flex-col gap-0.5 text-sm tabular-nums sm:items-end">
                  <span className="font-medium text-text-primary">{money(line.net)}</span>
                  {line.refunds > 0 ? (
                    <span className="text-xs text-text-secondary">{t("classes.refunded", { amount: money(line.refunds) })}</span>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );

  const figures = (
    <>
      <StatGrid count={2}>
        <StatCard
          label={t("stats.refunded")}
          value={money(summary.branches.refunds + summary.workspaces.refunds)}
          hint={t("stats.refundedHint")}
          icon={<Undo2 className="size-4" />}
        />
        <StatCard label={t("stats.paidSessions")} value={count(summary.paidSessions)} icon={<CalendarCheck className="size-4" />} />
      </StatGrid>
      <StatGrid count={3} dense>
        <StatCard compact label={t("stats.present")} value={count(summary.attendance.present)} />
        <StatCard compact label={t("stats.late")} value={count(summary.attendance.late)} />
        <StatCard compact label={t("stats.absent")} value={count(summary.attendance.absent)} />
      </StatGrid>
    </>
  );

  const byWeek = (
    <PageSection title={t("trend.title")} description={t(forTeacher ? "trend.description" : "trend.descriptionAssistant")}>
      <Card>
        <CardContent>
          {summary.trend.length === 0 ? (
            <p className="text-sm text-text-muted">{t("trend.empty")}</p>
          ) : (
            <ul className="flex flex-col divide-y divide-border-subtle">
              {summary.trend.map((row) => (
                <li key={row.weekStart} className="flex flex-col gap-0.5 py-2 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
                  <span className="text-sm text-text-primary">
                    {t("trend.week", { date: formatDate(new Date(`${row.weekStart}T00:00:00.000Z`), locale) })}
                  </span>
                  <span className="flex flex-wrap gap-x-4 gap-y-0.5 text-sm tabular-nums">
                    <span className="font-medium text-text-primary">{t(forTeacher ? "trend.collected" : "trend.collectedAssistant", { amount: money(row.teacherShare) })}</span>
                    {row.refunds > 0 ? (
                      <span className="text-text-secondary">{t("trend.refunded", { amount: money(row.refunds) })}</span>
                    ) : null}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </PageSection>
  );

  const allTogether = (
    <>
      {figures}
      <PageSection title={t("places.title")} description={t("places.description")}>
        <Card>
          <CardContent>
            <ul className="flex flex-col divide-y divide-border-subtle">
              {places.map(({ source, net }) => {
                const line = workbooks[source.centerId];
                return (
                  <li key={source.centerId} className="flex flex-col gap-0.5 py-2 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
                    <span className="flex min-w-0 flex-wrap items-center gap-2 text-sm font-medium text-text-primary">
                      <span className="min-w-0 break-words">{source.name}</span>
                      {source.kind === "WORKSPACE" ? <Badge variant="neutral">{t("workspaces.private")}</Badge> : null}
                    </span>
                    <span className="flex flex-col gap-0.5 text-sm tabular-nums sm:items-end">
                      <span className="font-medium text-text-primary">{money(net + (line?.earned ?? 0))}</span>
                      {line?.any ? (
                        <span className="text-xs text-text-secondary">
                          {t("places.split", { sessions: money(net), workbooks: money(line.earned) })}
                        </span>
                      ) : null}
                    </span>
                  </li>
                );
              })}
            </ul>
          </CardContent>
        </Card>
      </PageSection>
      {byWeek}
    </>
  );

  const atCenters = (
    <>
      {figures}
      <PageSection title={t("branches.title")} description={t(forTeacher ? "branches.description" : "branches.descriptionAssistant")}>
        {/* UI1: with one branch the total was that branch's own card a second time. */}
        {sources.length > 1 && summary.branches.paidOut !== null && summary.branches.notPaidOut !== null ? (
          <Card>
            <CardContent>
              <dl className="flex flex-col gap-2">
                {moneyRow(t(forTeacher ? "branches.teacherShare" : "branches.teacherShareAssistant"), summary.branches.teacherShare)}
                {moneyRow(t("branches.refunds"), summary.branches.refunds, "muted")}
                {moneyRow(t("branches.net"), summary.branches.net)}
                {summary.branches.discountsBorne > 0 ? moneyRow(discountsLabel, summary.branches.discountsBorne, "muted") : null}
                {moneyRow(t("branches.paidOut"), summary.branches.paidOut)}
                {moneyRow(t("branches.notPaidOut"), summary.branches.notPaidOut)}
              </dl>
              <p className="mt-3 text-xs text-text-muted">{t("branches.paidOutHint")}</p>
            </CardContent>
          </Card>
        ) : null}
        {placeGrid(
          sources.map((entry) => (
            <Card key={entry.source.centerId}>
              <CardHeader>{placeTitle(entry.source)}</CardHeader>
              <CardContent className="flex flex-col gap-4">
                <dl className="flex flex-col gap-2">
                  {moneyRow(t(forTeacher ? "branches.teacherShare" : "branches.teacherShareAssistant"), entry.teacherShare)}
                  {moneyRow(t("branches.refunds"), entry.refunds, "muted")}
                  {moneyRow(t("branches.net"), entry.net)}
                  {entry.discountsBorne > 0 ? moneyRow(discountsLabel, entry.discountsBorne, "muted") : null}
                  {entry.settlement ? moneyRow(t("branches.paidOut"), entry.settlement.paidOut) : null}
                  {entry.settlement ? moneyRow(t("branches.notPaidOut"), entry.settlement.notPaidOut) : null}
                </dl>
                {sources.length === 1 && entry.settlement ? <p className="text-xs text-text-muted">{t("branches.paidOutHint")}</p> : null}
                {classLines(entry)}
              </CardContent>
            </Card>
          )),
        )}
      </PageSection>
      {byWeek}
    </>
  );

  const privateClasses = (
    <>
      {figures}
      {methods ? (
        <PageSection title={t("methods.title")} description={t("methods.description")}>
          <Card>
            <CardContent>
              {methods.rows.length === 0 ? (
                <p className="text-sm text-text-muted">{t("methods.empty")}</p>
              ) : (
                <dl data-private-by-method className="flex flex-col gap-2">
                  {methods.rows.map((row) => (
                    <Fragment key={row.label ?? ""}>
                      {moneyRow(
                        <>
                          {row.label === null ? tPaidWith("notRecorded") : <bdi>{row.label}</bdi>}
                          {row.refunds > 0 ? (
                            <span className="block text-xs tabular-nums text-text-secondary">
                              {t("methods.split", { paid: money(row.sessions), refunded: money(row.refunds) })}
                            </span>
                          ) : null}
                        </>,
                        row.left,
                      )}
                    </Fragment>
                  ))}
                  {moneyRow(t("methods.total"), methods.total.left, "total")}
                </dl>
              )}
            </CardContent>
          </Card>
        </PageSection>
      ) : null}
      <PageSection title={t("workspaces.title")} description={t(forTeacher ? "workspaces.description" : "workspaces.descriptionAssistant")}>
        {placeGrid(
          sources.map((entry) => (
            <Card key={entry.source.centerId}>
              <CardHeader>{placeTitle(entry.source)}</CardHeader>
              <CardContent className="flex flex-col gap-4">
                <dl className="flex flex-col gap-2">
                  {moneyRow(t("workspaces.teacherShare"), entry.teacherShare)}
                  {moneyRow(t("branches.refunds"), entry.refunds, "muted")}
                  {moneyRow(t("workspaces.net"), entry.net)}
                </dl>
                <p className="text-xs text-text-muted">{t("workspaces.collectedOnly")}</p>
                {classLines(entry)}
              </CardContent>
            </Card>
          )),
        )}
      </PageSection>
      {byWeek}
    </>
  );

  // Z6, Z7, Z8: codes apart from workbook copies; a workspace has no position (nothing is paid out there).
  const workbookPlaces = places.flatMap(({ source }) => (workbooks[source.centerId]?.any ? [{ source, line: workbooks[source.centerId] }] : []));
  const workbookCopies = (line: TeacherWorkbookLine) => ({
    copies: line.copies - line.codes,
    copiesLabel: count(line.copies - line.codes),
    codes: line.codes,
    codesLabel: count(line.codes),
    earned: money(line.earned),
    paid: money(line.paid),
  });
  const workbooksAndCodes = (
    <PageSection title={t("workbooks.title")} description={t("workbooks.description")}>
      {placeGrid(
        workbookPlaces.map(({ source, line }) => (
          <Card key={source.centerId}>
            <CardHeader>{placeTitle(source)}</CardHeader>
            <CardContent className="flex flex-col gap-2">
              {source.kind === "BRANCH" ? (
                <>
                  <p className="text-sm text-text-primary">{t(line.codes > 0 ? "workbooks.lineWithCodes" : "workbooks.line", workbookCopies(line))}</p>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs text-text-secondary">{t("workbooks.now")}</span>
                    <WorkbookPositionBadge position={line.owed} perspective="teacher" />
                  </div>
                </>
              ) : (
                <>
                  <p className="text-sm text-text-primary">{t("workbooks.workspaceLine", workbookCopies(line))}</p>
                  <p className="text-xs text-text-muted">{t("workbooks.workspaceNote")}</p>
                </>
              )}
              <Link
                href={source.kind === "BRANCH" ? ROUTES.teacherWorkbooks : ROUTES.teacherWorkspaceWorkbooks(source.centerId)}
                className="inline-flex min-h-11 w-fit items-center rounded-sm text-sm font-medium text-brand focus-ring hover:underline"
              >
                {t("workbooks.open")}
              </Link>
            </CardContent>
          </Card>
        )),
      )}
    </PageSection>
  );

  const nothing = (title: string, description: string, icon: ReactNode) => (
    <Card>
      <CardContent>
        <EmptyState icon={icon} title={title} description={description} />
      </CardContent>
    </Card>
  );
  const body = () => {
    if (part === "workbooks") {
      return workbookPlaces.length > 0 ? workbooksAndCodes : nothing(t("empty.workbooks"), t("empty.workbooksHint"), <BookOpen />);
    }
    if (part === "centers") return sources.length > 0 ? atCenters : nothing(t("empty.centers"), t("empty.centersHint"), <Building2 />);
    if (part === "private") return sources.length > 0 ? privateClasses : nothing(t("empty.private"), t("empty.privateHint"), <BriefcaseBusiness />);
    return allTogether;
  };

  return (
    <div className="flex flex-col gap-6">
      <Card>
        <CardContent>
          <FilterBar>
            <DateFilter
              value={filter}
              todayIso={todayIso}
              resetHref={part === "all" ? basePath : `${basePath}?part=${part}`}
              presets={presets}
            />
          </FilterBar>
        </CardContent>
      </Card>

      <ResultsRegion className="flex flex-col gap-6">
        {choice.invalid ? <FormMessage tone="warning">{t("invalidPeriod")}</FormMessage> : null}
        {clampedFrom ? (
          <FormMessage tone="info">{t(forTeacher ? "clampedTeacher" : "clampedAssistant", { date: formatDate(clampedFrom, locale) })}</FormMessage>
        ) : null}
        {periodStart && periodEnd ? (
          <p className="text-sm text-text-secondary">{t("periodLine", { range: formatDayRange(periodStart, periodEnd, locale) })}</p>
        ) : null}

        {places.length === 0 ? (
          nothing(t("noSources"), t(forTeacher ? "noSourcesTeacher" : "noSourcesAssistant"), <Coins />)
        ) : (
          <>
            <div className="flex flex-col gap-2">
              <nav aria-label={t("parts.label")} className="grid grid-cols-2 gap-3 xl:grid-cols-4">
                {parts.map((key) => {
                  const total = totals[key];
                  const selected = key === part;
                  return (
                    <SoftLink
                      key={key}
                      href={partHref(key)}
                      aria-current={selected ? "page" : undefined}
                      data-earnings-part={key}
                      className={cn(
                        "flex min-h-11 min-w-0 flex-col justify-between gap-1 rounded-xl border p-3 transition-ui focus-ring sm:p-4",
                        selected ? "border-brand bg-brand/10" : "border-border bg-surface shadow-card hover:border-border-strong hover:shadow-card-hover",
                      )}
                    >
                      <span className={cn("text-xs font-medium", selected ? "text-brand" : "text-text-secondary")}>{t(`parts.${key}`)}</span>
                      <span className={cn("text-base font-bold tabular-nums sm:text-xl", total === null ? "text-text-muted" : "text-text-primary")}>
                        {total === null ? t("parts.none") : money(total)}
                      </span>
                    </SoftLink>
                  );
                })}
              </nav>
              <p className="text-xs text-text-muted">{t("parts.hint")}</p>
            </div>
            {body()}
          </>
        )}
      </ResultsRegion>
    </div>
  );
}
