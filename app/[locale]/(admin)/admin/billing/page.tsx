import type { Metadata } from "next";
import { ChevronLeft, ChevronRight, ExternalLink, Gift, ReceiptText, SearchX, Sparkles } from "lucide-react";
import { getLocale, getTranslations } from "next-intl/server";

import { searchBillingAction } from "@/app/[locale]/(admin)/admin/billing/actions";
import {
  RecordOrganizationPaymentButton,
  RecordPremiumPaymentButton,
  SuspendOrganizationButton,
} from "@/app/[locale]/(admin)/admin/billing/billing-dialogs";
import { BillingStatusBadge, DueDistance, billingDayLabel } from "@/app/[locale]/(admin)/admin/billing/billing-parts";
import { loadAllPayerWords } from "@/app/[locale]/(admin)/admin/billing/payer-words";
import { EditPricesButton } from "@/app/[locale]/(admin)/admin/billing/plan-prices";
import { RemindCenter, RemindTeacher } from "@/app/[locale]/(admin)/admin/billing/remind";
import { TypeAheadSearch } from "@/components/center/type-ahead-search";
import { EmptyState } from "@/components/shared/empty-state";
import { LinkButton } from "@/components/shared/link-button";
import { ListHeader, ListTable } from "@/components/shared/list-header";
import { Ltr } from "@/components/shared/ltr";
import { PageHeader } from "@/components/shared/page-header";
import { PageSection } from "@/components/shared/page-section";
import { PlanPrice } from "@/components/shared/plan-price";
import { QueueTabs } from "@/components/shared/queue-tabs";
import { ResultsRegion } from "@/components/shared/results-region";
import { StatCard } from "@/components/shared/stat-card";
import { StatGrid } from "@/components/shared/stat-grid";
import { Card, CardContent } from "@/components/ui/card";
import { requirePlatformAdmin } from "@/lib/auth/tenant";
import { addMonthsToDay, billingToday, cycleMonths, trialEndDay } from "@/lib/billing";
import { branchName } from "@/lib/branch-name";
import { BILLING_STATUS_FILTERS, billingContacts, billingOverview, suspendable, type OrganizationBillingRow } from "@/lib/db/billing";
import { prisma } from "@/lib/db/client";
import { loadPlans } from "@/lib/db/plan-prices";
import { formatMoney, formatMonthYear } from "@/lib/format";
import { Link } from "@/lib/i18n/navigation";
import { mediaUploadsEnabled } from "@/lib/media";
import { PLAN_AUDIENCES, planMonthPrice, plansFor } from "@/lib/plans";
import { ROUTES } from "@/lib/routes";
import { dayMarker } from "@/lib/scheduling";
import { storageConfigured } from "@/lib/storage";
import { billingListParamsSchema } from "@/lib/validation/billing";
import { displayName } from "@/lib/person-name";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("AdminBilling");
  return { title: t("title") };
}

/**
 * Billing (Y21, D-Y21): what each centre organization and each premium
 * teacher pays KayEdu — plan, paid through, status, next due and its amount —
 * with Record payment, the history per payer, the premium price and the
 * month's collected total. Statuses are worked out on this request; nothing
 * here suspends anyone by itself (the Suspend shortcut on an overdue row is
 * the admin's own action). Platform admin only (layout, page, and every
 * `lib/db/billing.ts` function again).
 */
export default async function AdminBillingPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const admin = await requirePlatformAdmin();
  const raw = await searchParams;
  const single = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);
  const params = billingListParamsSchema.parse({ status: single(raw.status) || undefined, month: single(raw.month) || undefined, q: single(raw.q) || undefined });

  const now = new Date();
  const todayIso = billingToday(now);
  const currentMonth = todayIso.slice(0, 7);
  const month = params.month ?? currentMonth;
  const query = params.q ?? "";
  const [locale, t, tCycle, tStatus, plans] = await Promise.all([
    getLocale(),
    getTranslations("AdminBilling"),
    getTranslations("AdminBilling.cycles"),
    getTranslations("AdminBilling.status"),
    loadPlans(prisma),
  ]);
  const result = await billingOverview(prisma, { actorUserId: admin.id, status: params.status ?? null, month, query, now });
  if (!result.ok) return null;
  const { organizations, teachers, counts, collected } = result.overview;
  const [words, contacts] = await Promise.all([
    loadAllPayerWords(),
    billingContacts(prisma, {
      actorUserId: admin.id,
      organizationIds: organizations.flatMap((row) => (row.standing && row.standing.status !== "PAID_UP" ? [row.organizationId] : [])),
      userIds: teachers.flatMap((row) => (row.premium && row.premium.status !== "PAID_UP" ? [row.userId] : [])),
    }),
  ]);
  const pictures = mediaUploadsEnabled() && storageConfigured();
  const trialOf = (row: OrganizationBillingRow) => (row.plan ? trialEndDay(row.plan, todayIso) : null);

  const href = (state: { status?: string | null; month?: string }) => {
    const search = new URLSearchParams();
    const status = state.status === undefined ? params.status : state.status;
    const target = state.month ?? month;
    if (status) search.set("status", status);
    if (target !== currentMonth) search.set("month", target);
    if (query) search.set("q", query);
    const qs = search.toString();
    return qs ? `${ROUTES.adminBilling}?${qs}` : ROUTES.adminBilling;
  };
  const shiftMonth = (by: number) => addMonthsToDay(`${month}-01`, by).slice(0, 7);
  const monthLabel = formatMonthYear(dayMarker(`${month}-01`), locale);
  const Prev = locale === "ar" ? ChevronRight : ChevronLeft;
  const Next = locale === "ar" ? ChevronLeft : ChevronRight;

  const planLine = (row: OrganizationBillingRow) =>
    trialOf(row)
      ? t("trialUntil", { date: billingDayLabel(trialOf(row)!, locale) })
      : row.plan?.periodPrice
      ? t("planLinePeriod", { price: formatMoney(row.plan.periodPrice, locale), months: cycleMonths(row.plan.cycle, row.plan.customMonths) })
      : row.plan
      ? t("planLine", {
          price: formatMoney(row.plan.monthlyPrice, locale),
          cycle: tCycle(row.plan.cycle),
          months: cycleMonths(row.plan.cycle, row.plan.customMonths),
        })
      : t("noPlan");

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={t("title")}
        description={t("subtitle")}
        action={
          <LinkButton href={ROUTES.adminBillingNew} variant="default" className="w-full sm:w-auto">
            <Gift className="size-4" aria-hidden />
            {t("give.open")}
          </LinkButton>
        }
      />

      <PageSection
        title={t("collected.title", { month: monthLabel })}
        description={t("collected.description")}
        action={
          <div className="flex items-center gap-2">
            <LinkButton href={href({ month: shiftMonth(-1) })} soft size="sm" aria-label={t("collected.previous")}>
              <Prev className="size-4" aria-hidden />
            </LinkButton>
            {month !== currentMonth ? (
              <LinkButton href={href({ month: currentMonth })} soft size="sm">
                {t("collected.thisMonth")}
              </LinkButton>
            ) : null}
            <LinkButton
              href={href({ month: shiftMonth(1) })}
              soft
              size="sm"
              aria-label={t("collected.next")}
              aria-disabled={month >= currentMonth || undefined}
              className={month >= currentMonth ? "pointer-events-none opacity-50" : undefined}
              tabIndex={month >= currentMonth ? -1 : undefined}
            >
              <Next className="size-4" aria-hidden />
            </LinkButton>
          </div>
        }
      >
        <StatGrid count={3}>
          <StatCard
            label={t("collected.total")}
            value={formatMoney(collected.total, locale)}
            hint={t("collected.count", { count: collected.count })}
            icon={<ReceiptText />}
            zero={collected.total === 0}
            zeroLabel={t("collected.none")}
          />
          <StatCard label={t("collected.organizations")} value={formatMoney(collected.organizations, locale)} zero={collected.organizations === 0} />
          <StatCard label={t("collected.premium")} value={formatMoney(collected.premium, locale)} icon={<Sparkles />} zero={collected.premium === 0} />
        </StatGrid>
      </PageSection>

      <PageSection
        title={t("prices.title")}
        description={t("prices.description")}
        action={
          <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row">
            <LinkButton href={ROUTES.plans} className="w-full sm:w-auto md:h-10">
              <ExternalLink className="size-4" aria-hidden />
              {t("prices.open")}
            </LinkButton>
            <EditPricesButton plans={plans} />
          </div>
        }
      >
        <Card>
          <CardContent className="grid gap-6 lg:grid-cols-[2fr_3fr]">
            {PLAN_AUDIENCES.map((audience) => (
              <div key={audience} className="flex min-w-0 flex-col gap-3" data-price-list={audience}>
                <h3 className="text-sm font-semibold text-text-primary">{t(`prices.${audience}`)}</h3>
                <ul className="flex flex-col gap-3 sm:flex-row sm:flex-wrap">
                  {plansFor(plans, audience).map((plan) => (
                    <li key={plan.key} className="flex-1 rounded-xl border border-border p-3 sm:min-w-40">
                      <PlanPrice plan={plan} plans={plans} size="sm" />
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </CardContent>
        </Card>
      </PageSection>

      <div className="flex flex-col gap-4">
        <TypeAheadSearch
          value={query}
          label={t("search.label")}
          placeholder={t("search.placeholder")}
          submitLabel={t("search.submit")}
          keep={{ status: params.status, month: month === currentMonth ? undefined : month }}
          search={searchBillingAction}
        />
        <QueueTabs
          tabs={[
            { key: "all", label: t("tabs.all"), count: BILLING_STATUS_FILTERS.reduce((sum, status) => sum + counts[status], 0) },
            ...BILLING_STATUS_FILTERS.map((status) => ({ key: status, label: tStatus(status), count: counts[status] })),
          ]}
          active={params.status ?? "all"}
          basePath={ROUTES.adminBilling}
          param="status"
          label={t("tabs.label")}
          selectLabel={t("tabs.label")}
          keep={{ month: month === currentMonth ? null : month, q: query }}
        />
      </div>

      <ResultsRegion className="flex flex-col gap-6">
        <PageSection title={t("organizations.title")} description={t("organizations.description")}>
          <Card>
            <CardContent>
              {organizations.length === 0 ? (
                <EmptyState icon={<SearchX />} title={params.status || query ? t("noMatches") : t("organizations.empty")} />
              ) : (
                <ListTable>
                  <ListHeader>
                    <span className="min-w-0 flex-[1.3]">{t("columns.organization")}</span>
                    <span className="min-w-0 flex-1">{t("columns.paidThrough")}</span>
                    <span className="min-w-0 flex-1">{t("columns.nextDue")}</span>
                    <span className="w-28 shrink-0">{t("columns.status")}</span>
                    <span className="w-72 shrink-0 text-end">{t("columns.actions")}</span>
                  </ListHeader>
                  {organizations.map((row) => {
                    const name = branchName(row, locale);
                    return (
                      <li
                        key={row.organizationId}
                        className="grid grid-cols-2 gap-x-4 gap-y-2 rounded-xl border border-border p-3 tbl:flex tbl:items-center tbl:gap-4 tbl:rounded-none tbl:border-0 tbl:border-b tbl:px-2 tbl:py-3"
                      >
                        <div className="col-span-2 flex min-w-0 flex-col tbl:col-span-1 tbl:flex-[1.3]">
                          <Link
                            href={ROUTES.adminBillingOrganization(row.organizationId)}
                            className="break-words rounded-sm text-base font-semibold text-brand focus-ring hover:underline tbl:text-sm tbl:font-medium"
                          >
                            {name}
                          </Link>
                          <span className="text-xs text-text-muted">
                            {planLine(row)} · {t("branches", { count: row.branches.length })}
                          </span>
                        </div>
                        <div className="flex min-w-0 flex-col tbl:flex-1">
                          <span className="text-xs text-text-secondary tbl:sr-only">{t("columns.paidThrough")}</span>
                          <span className="text-sm text-text-primary">{row.due?.paidThrough ? billingDayLabel(row.due.paidThrough, locale) : "—"}</span>
                        </div>
                        <div className="flex min-w-0 flex-col tbl:flex-1">
                          <span className="text-xs text-text-secondary tbl:sr-only">{t("columns.nextDue")}</span>
                          {row.due && row.standing && row.next ? (
                            <>
                              <span className="text-sm text-text-primary">
                                {billingDayLabel(row.due.nextDue, locale)} · <span className="tabular-nums">{formatMoney(row.next.amount, locale)}</span>
                              </span>
                              <DueDistance standing={row.standing} />
                            </>
                          ) : (
                            <span className="text-sm text-text-muted">—</span>
                          )}
                        </div>
                        <div className="col-span-2 flex items-center tbl:col-span-1 tbl:w-28 tbl:shrink-0">
                          <BillingStatusBadge standing={row.standing} trial={trialOf(row) !== null} />
                        </div>
                        <div className="col-span-2 flex flex-col gap-2 tbl:col-span-1 tbl:w-72 tbl:shrink-0 tbl:flex-row tbl:flex-wrap tbl:justify-end">
                          {row.next ? (
                            <RecordOrganizationPaymentButton organizationId={row.organizationId} organizationName={name} next={row.next} todayIso={todayIso} pictures={pictures} compact />
                          ) : (
                            <LinkButton href={ROUTES.adminBillingNewCenter(row.organizationId)} className="w-full md:h-10 md:w-auto">
                              <Gift className="size-4" aria-hidden />
                              {t("give.open")}
                            </LinkButton>
                          )}
                          <RemindCenter row={row} contact={contacts.get(row.organizationId)} words={words} todayIso={todayIso} className="md:h-10" />
                          {row.standing?.status === "OVERDUE" ? (
                            <SuspendOrganizationButton
                              organizationId={row.organizationId}
                              organizationName={name}
                              branches={row.branches.map((branch) => ({ id: branch.id, name: branchName(branch, locale), suspendable: suspendable(branch) }))}
                              compact
                            />
                          ) : null}
                        </div>
                      </li>
                    );
                  })}
                </ListTable>
              )}
            </CardContent>
          </Card>
        </PageSection>

        <PageSection title={t("teachers.title")} description={t("teachers.description")}>
          <Card>
            <CardContent>
              {teachers.length === 0 ? (
                <EmptyState icon={<SearchX />} title={params.status || query ? t("noMatches") : t("teachers.empty")} />
              ) : (
                <ListTable>
                  <ListHeader>
                    <span className="min-w-0 flex-[1.3]">{t("columns.teacher")}</span>
                    <span className="min-w-0 flex-1">{t("columns.premiumUntil")}</span>
                    <span className="min-w-0 flex-1">{t("columns.paidThrough")}</span>
                    <span className="w-28 shrink-0">{t("columns.status")}</span>
                    <span className="w-72 shrink-0 text-end">{t("columns.actions")}</span>
                  </ListHeader>
                  {teachers.map((row) => {
                    const name = displayName(row, locale);
                    return (
                      <li
                        key={row.userId}
                        className="grid grid-cols-2 gap-x-4 gap-y-2 rounded-xl border border-border p-3 tbl:flex tbl:items-center tbl:gap-4 tbl:rounded-none tbl:border-0 tbl:border-b tbl:px-2 tbl:py-3"
                      >
                        <div className="col-span-2 flex min-w-0 flex-col tbl:col-span-1 tbl:flex-[1.3]">
                          <Link
                            href={ROUTES.adminBillingTeacher(row.userId)}
                            className="break-words rounded-sm text-base font-semibold text-brand focus-ring hover:underline tbl:text-sm tbl:font-medium"
                          >
                            {name}
                          </Link>
                          {row.email ? (
                            <span className="truncate text-xs text-text-muted">
                              <Ltr>{row.email}</Ltr>
                            </span>
                          ) : null}
                        </div>
                        <div className="flex min-w-0 flex-col tbl:flex-1">
                          <span className="text-xs text-text-secondary tbl:sr-only">{t("columns.premiumUntil")}</span>
                          {row.premium ? (
                            <>
                              <span className="text-sm text-text-primary">{billingDayLabel(row.premium.endDay, locale)}</span>
                              <DueDistance standing={row.premium} />
                            </>
                          ) : (
                            <span className="text-sm text-text-muted">{t("teachers.notPremium")}</span>
                          )}
                        </div>
                        <div className="flex min-w-0 flex-col tbl:flex-1">
                          <span className="text-xs text-text-secondary tbl:sr-only">{t("columns.paidThrough")}</span>
                          <span className="text-sm text-text-primary">{row.paidThrough ? billingDayLabel(row.paidThrough, locale) : t("teachers.noPayment")}</span>
                        </div>
                        <div className="col-span-2 flex items-center tbl:col-span-1 tbl:w-28 tbl:shrink-0">
                          <BillingStatusBadge standing={row.premium} />
                        </div>
                        <div className="col-span-2 flex flex-col gap-2 tbl:col-span-1 tbl:w-72 tbl:shrink-0 tbl:flex-row tbl:flex-wrap tbl:justify-end">
                          <RecordPremiumPaymentButton
                            userId={row.userId}
                            teacherName={name}
                            premiumUntilIso={row.premiumUntil?.toISOString() ?? null}
                            todayIso={todayIso}
                            plans={plans}
                            pictures={pictures}
                            compact
                          />
                          <RemindTeacher row={row} contact={contacts.get(row.userId)} words={words} monthPrice={planMonthPrice(plans, "premium")} className="md:h-10" />
                        </div>
                      </li>
                    );
                  })}
                </ListTable>
              )}
              <p className="mt-4 text-xs text-text-muted">{t("teachers.addHint")}</p>
            </CardContent>
          </Card>
        </PageSection>
      </ResultsRegion>
    </div>
  );
}
