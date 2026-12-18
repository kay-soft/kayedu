import { KeyRound, NotebookText } from "lucide-react";
import { getLocale, getTranslations } from "next-intl/server";

import { PlaceFilter, type PlaceOption } from "@/app/[locale]/(teacher)/teacher/workbooks/place-filter";
import { DateFilter } from "@/components/shared/date-filter";
import { EmptyState } from "@/components/shared/empty-state";
import { FilterBar } from "@/components/shared/filter-bar";
import { FormMessage } from "@/components/shared/form-message";
import { PageHeader } from "@/components/shared/page-header";
import { QueueTabs } from "@/components/shared/queue-tabs";
import { ResultsRegion } from "@/components/shared/results-region";
import { StatCard } from "@/components/shared/stat-card";
import { StatGrid } from "@/components/shared/stat-grid";
import { WorkbookPositionBadge } from "@/components/shared/workbook-position";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { sumPlaces, type PlaceProducts, type TeacherSaleLine } from "@/lib/db/teacher-workbooks";
import { formatDate, formatDateTime, formatMoney, formatNumber } from "@/lib/format";
import { localDisplayName } from "@/lib/person-name";
import { earningsFilterValue, type EarningsPeriodChoice } from "@/lib/validation/earnings";
import { TEACHER_WORKBOOK_PRESETS, type TeacherWorkbookTab } from "@/lib/validation/teacher-workbooks";

/**
 * **The teacher's Workbooks, everywhere (AA8, T48, D-AA8-8, D-AA8-9; docs/04
 * §11.44).** One view for Teacher → Workbooks (every product) and Teacher →
 * Codes (code cards only): the page resolves the places — the branches in
 * view that grant `workbook.own.view` and the PERSONAL workspaces the teacher
 * owns — reads each one pinned to its `centerId` and `teacherId = me`
 * (`lib/db/teacher-workbooks.ts`), and this renders. Read-only.
 *
 * - **Filters:** the period (this month, the last 30 days, or a custom range
 *   — the shared date filter) and, with more than one place, the place.
 * - **Products** (the default tab): the totals overall, then a card per
 *   place with its totals — sold, revenue and your share in the period, on
 *   hand now, and at a branch what is owed to you or paid ahead — and each
 *   product's line. A workspace product is always **Settled**: the cut is 0
 *   and nothing is paid out there (CLAUDE.md rule 15).
 * - **Sales:** the period's sales, newest first, as stacked rows at every
 *   width (no horizontal scroll). A branch buyer is named only when they are
 *   your student there; never a contact.
 */
export async function TeacherProductsView({
  places,
  sales,
  tab,
  choice,
  todayIso,
  basePath,
  placeOptions,
  placeFilter,
  codesOnly,
}: {
  places: PlaceProducts[];
  /** The Sales tab's rows (null on the Products tab, which does not read them). */
  sales: { rows: TeacherSaleLine[]; capped: boolean } | null;
  tab: TeacherWorkbookTab;
  choice: EarningsPeriodChoice;
  todayIso: string;
  basePath: string;
  placeOptions: PlaceOption[];
  placeFilter: string | null;
  codesOnly: boolean;
}) {
  const [tBase, tCodes, locale] = await Promise.all([
    getTranslations("Workbooks.teacher"),
    getTranslations("Codes.teacher"),
    getLocale(),
  ]);
  // The Codes page's own words where it has them.
  const t = (key: string, values?: Record<string, string | number>) =>
    codesOnly && tCodes.has(key) ? tCodes(key, values) : tBase(key, values);
  const Icon = codesOnly ? KeyRound : NotebookText;
  const money = (value: number) => formatMoney(value, locale);
  const count = (value: number) => formatNumber(value, locale);
  const total = sumPlaces(places);
  const withProducts = places.filter((entry) => entry.products.length > 0);
  const productCount = withProducts.reduce((sum, entry) => sum + entry.products.length, 0);
  const clamps = places.map((entry) => entry.clampedFrom).filter((value): value is Date => value !== null);
  const clampedFrom = clamps.length > 0 ? new Date(Math.max(...clamps.map((value) => value.getTime()))) : null;
  const presets = TEACHER_WORKBOOK_PRESETS.map((kind) => ({ kind, label: tBase(`presets.${kind}`) }));
  const filterValue = earningsFilterValue(choice);
  const keep = { place: placeFilter, ...filterValue };

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={t("title")} description={t("subtitle")} />

      <Card>
        <CardContent>
          <FilterBar>
            <DateFilter value={filterValue} todayIso={todayIso} resetHref={basePath} presets={presets} />
            {placeOptions.length > 1 ? <PlaceFilter places={placeOptions} value={placeFilter ?? ""} /> : null}
          </FilterBar>
        </CardContent>
      </Card>

      <QueueTabs
        tabs={[
          { key: "products", label: tBase("tabs.products"), count: productCount },
          { key: "sales", label: tBase("tabs.sales"), count: sales?.rows.length ?? total.sold },
        ]}
        active={tab}
        basePath={basePath}
        label={tBase("tabs.label")}
        selectLabel={tBase("tabs.label")}
        allKey="products"
        param="tab"
        keep={keep}
      />

      <ResultsRegion className="flex flex-col gap-6">
        {choice.invalid ? <FormMessage tone="warning">{tBase("invalidPeriod")}</FormMessage> : null}
        {clampedFrom ? <FormMessage tone="info">{tBase("clamped", { date: formatDate(clampedFrom, locale) })}</FormMessage> : null}

        {tab === "products" ? (
          withProducts.length === 0 ? (
            <Card>
              <CardContent>
                <EmptyState icon={<Icon />} title={t("empty")} description={t("emptyHint")} />
              </CardContent>
            </Card>
          ) : (
            <>
              <StatGrid count={4}>
                <StatCard label={t("stats.sold")} value={count(total.sold)} icon={<Icon className="size-4" />} />
                <StatCard label={tBase("stats.revenue")} value={money(total.revenue)} />
                <StatCard label={tBase("stats.share")} value={money(total.share)} hint={tBase("stats.shareHint")} />
                <StatCard
                  label={tBase("stats.owed")}
                  value={money(total.owed)}
                  hint={total.paidAhead > 0 ? tBase("stats.paidAhead", { amount: money(total.paidAhead) }) : tBase("stats.owedHint")}
                />
              </StatGrid>

              {withProducts.map(({ place, products, totals }) => {
                const workspace = place.kind === "WORKSPACE";
                return (
                  <Card key={place.centerId}>
                    <CardHeader>
                      <div className="flex flex-wrap items-center gap-2">
                        <CardTitle className="break-words">{place.name}</CardTitle>
                        {workspace ? <Badge variant="neutral">{tBase("workspaceBadge")}</Badge> : null}
                      </div>
                      <CardDescription>
                        {tBase("placeTotals", {
                          sold: count(totals.sold),
                          revenue: money(totals.revenue),
                          share: money(totals.share),
                          onHand: count(totals.onHand),
                        })}
                      </CardDescription>
                    </CardHeader>
                    <CardContent className="flex flex-col gap-3">
                      <div className="flex flex-wrap justify-end gap-2">
                        {workspace ? (
                          <Badge variant="neutral">{tBase("workspaceSettled")}</Badge>
                        ) : (
                          <WorkbookPositionBadge position={totals.owed - totals.paidAhead} perspective="teacher" />
                        )}
                      </div>
                      <ul className="flex flex-col gap-3">
                        {products.map((line) => {
                          // A codes product's own words (cards on hand, a card).
                          const tk = (key: string, values?: Record<string, string>) =>
                            line.kind === "CODE" && tCodes.has(key) ? tCodes(key, values) : tBase(key, values);
                          return (
                            <li key={line.id} className="flex flex-col gap-3 rounded-xl border border-border p-3">
                              <div className="flex flex-wrap items-start justify-between gap-2">
                                <div className="min-w-0">
                                  <p className="break-words text-sm font-semibold text-text-primary">{line.title}</p>
                                  <p className="text-xs text-text-secondary">{tk("price", { price: money(line.price) })}</p>
                                </div>
                                <div className="flex flex-wrap items-center gap-2">
                                  {line.kind === "CODE" && !codesOnly ? <Badge variant="neutral">{tCodes("badge")}</Badge> : null}
                                  {line.deleted ? (
                                    <Badge variant="neutral">{tBase("deleted")}</Badge>
                                  ) : !line.active ? (
                                    <Badge variant="neutral">{tBase("inactive")}</Badge>
                                  ) : null}
                                  {workspace ? (
                                    <Badge variant="neutral">{tBase("workspaceSettled")}</Badge>
                                  ) : (
                                    <WorkbookPositionBadge position={line.position} perspective="teacher" />
                                  )}
                                </div>
                              </div>
                              <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
                                <Figure label={tk("onHand")} value={count(line.onHand)} />
                                <Figure label={tk("soldInPeriod")} value={count(line.sold)} />
                                <Figure label={tBase("revenue")} value={money(line.revenue)} />
                                <Figure label={tBase("yourShare")} value={money(line.share)} />
                              </dl>
                            </li>
                          );
                        })}
                      </ul>
                    </CardContent>
                  </Card>
                );
              })}
            </>
          )
        ) : (
          <SalesList sales={sales ?? { rows: [], capped: false }} codesOnly={codesOnly} />
        )}
      </ResultsRegion>
    </div>
  );
}

/** The Sales tab: one stacked row per sale at every width (docs/04 §6 — no horizontal scroll). */
async function SalesList({ sales, codesOnly }: { sales: { rows: TeacherSaleLine[]; capped: boolean }; codesOnly: boolean }) {
  const [t, tCodes, locale] = await Promise.all([
    getTranslations("Workbooks.teacher"),
    getTranslations("Codes.teacher"),
    getLocale(),
  ]);
  if (sales.rows.length === 0) {
    return (
      <Card>
        <CardContent>
          <EmptyState
            icon={codesOnly ? <KeyRound /> : <NotebookText />}
            title={t("sales.empty")}
            description={t("sales.emptyHint")}
          />
        </CardContent>
      </Card>
    );
  }
  const buyerOf = (row: TeacherSaleLine) => {
    switch (row.buyer.kind) {
      case "student":
        return localDisplayName(row.buyer.name, row.buyer.name.user, locale);
      case "otherStudent":
        return t("sales.aStudent");
      case "walkIn":
        return row.buyer.name ? t("sales.walkInNamed", { name: row.buyer.name }) : t("sales.walkIn");
    }
  };
  return (
    <Card>
      <CardContent className="flex flex-col gap-3">
        {sales.capped ? <FormMessage tone="info">{t("sales.capped")}</FormMessage> : null}
        <ul className="flex flex-col gap-3 md:gap-0">
          {sales.rows.map((row) => {
            const struck = row.voided ? "line-through text-text-secondary" : "";
            return (
              <li
                key={row.id}
                className="flex flex-col gap-2 rounded-xl border border-border p-3 md:flex-row md:flex-wrap md:items-center md:gap-4 md:rounded-none md:border-0 md:border-b md:px-2 md:py-3"
              >
                <div className="flex min-w-0 flex-col md:flex-1">
                  <span className={`break-words text-sm font-medium text-text-primary ${struck}`}>{row.title}</span>
                  <span className="text-xs text-text-secondary">
                    {[row.placeName, buyerOf(row), formatDateTime(row.soldAt, locale, row.timeZone)].join(" · ")}
                  </span>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-3 md:justify-end">
                  {row.kind === "CODE" && !codesOnly ? <Badge variant="neutral">{tCodes("badge")}</Badge> : null}
                  {row.placeKind === "WORKSPACE" ? <Badge variant="neutral">{t("workspaceBadge")}</Badge> : null}
                  <span className={`text-sm tabular-nums text-text-secondary ${struck}`}>
                    {t("sales.quantity", { count: row.quantity, countLabel: formatNumber(row.quantity, locale) })}
                  </span>
                  <span className={`text-sm font-semibold tabular-nums text-text-primary ${struck}`}>
                    {formatMoney(row.amount, locale)}
                  </span>
                  <span className={`text-xs tabular-nums text-text-secondary ${struck}`}>
                    {t("sales.yourShare", { amount: formatMoney(row.share, locale) })}
                  </span>
                  {row.voided ? <Badge variant="danger">{t("sales.voided")}</Badge> : null}
                </div>
              </li>
            );
          })}
        </ul>
      </CardContent>
    </Card>
  );
}

function Figure({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex min-w-0 flex-col">
      <dt className="text-xs text-text-secondary">{label}</dt>
      <dd className="font-medium tabular-nums text-text-primary">{value}</dd>
    </div>
  );
}
