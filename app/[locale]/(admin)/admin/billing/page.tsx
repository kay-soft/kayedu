import type { Metadata } from "next";
import { ChevronLeft, ChevronRight, ReceiptText, SearchX, Sparkles } from "lucide-react";
import { getLocale, getTranslations } from "next-intl/server";

import { BillingFilters } from "@/app/[locale]/(admin)/admin/billing/billing-filters";
import {
  BillingPlanButton,
  RecordOrganizationPaymentButton,
  RecordPremiumPaymentButton,
  SuspendOrganizationButton,
} from "@/app/[locale]/(admin)/admin/billing/billing-dialogs";
import { BillingStatusBadge, DueDistance, billingDayLabel } from "@/app/[locale]/(admin)/admin/billing/billing-parts";
import { EmptyState } from "@/components/shared/empty-state";
import { LinkButton } from "@/components/shared/link-button";
import { ListHeader, ListTable } from "@/components/shared/list-header";
import { Ltr } from "@/components/shared/ltr";
import { PageHeader } from "@/components/shared/page-header";
import { PageSection } from "@/components/shared/page-section";
import { ResultsRegion } from "@/components/shared/results-region";
import { StatCard } from "@/components/shared/stat-card";
import { StatGrid } from "@/components/shared/stat-grid";
import { Card, CardContent } from "@/components/ui/card";
import { requirePlatformAdmin } from "@/lib/auth/tenant";
import { addMonthsToDay, billingToday, cycleMonths } from "@/lib/billing";
import { branchName } from "@/lib/branch-name";
import { billingOverview, suspendable, type OrganizationBillingRow } from "@/lib/db/billing";
import { prisma } from "@/lib/db/client";
import { formatMoney, formatMonthYear, formatNumber } from "@/lib/format";
import { Link } from "@/lib/i18n/navigation";
import { plansFor } from "@/lib/plans";
import { ROUTES } from "@/lib/routes";
import { dayMarker } from "@/lib/scheduling";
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
  const params = billingListParamsSchema.parse({ status: single(raw.status) || undefined, month: single(raw.month) || undefined });

  const now = new Date();
  const todayIso = billingToday(now);
  const currentMonth = todayIso.slice(0, 7);
  const month = params.month ?? currentMonth;
  const [locale, t, tCycle] = await Promise.all([getLocale(), getTranslations("AdminBilling"), getTranslations("AdminBilling.cycles")]);
  const result = await billingOverview(prisma, { actorUserId: admin.id, status: params.status ?? null, month, now });
  if (!result.ok) return null;
  const { organizations, teachers, collected } = result.overview;

  const href = (state: { status?: string | null; month?: string }) => {
    const query = new URLSearchParams();
    const status = state.status === undefined ? params.status : state.status;
    const target = state.month ?? month;
    if (status) query.set("status", status);
    if (target !== currentMonth) query.set("month", target);
    const qs = query.toString();
    return qs ? `${ROUTES.adminBilling}?${qs}` : ROUTES.adminBilling;
  };
  const shiftMonth = (by: number) => addMonthsToDay(`${month}-01`, by).slice(0, 7);
  const monthLabel = formatMonthYear(dayMarker(`${month}-01`), locale);
  const Prev = locale === "ar" ? ChevronRight : ChevronLeft;
  const Next = locale === "ar" ? ChevronLeft : ChevronRight;

  const planLine = (row: OrganizationBillingRow) =>
    row.plan
      ? t("planLine", {
          price: formatMoney(row.plan.monthlyPrice, locale),
          cycle: tCycle(row.plan.cycle),
          months: cycleMonths(row.plan.cycle, row.plan.customMonths),
        })
      : t("noPlan");

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={t("title")} description={t("subtitle")} />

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

      <Card>
        <CardContent className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-col gap-1">
            <p className="text-sm font-medium text-text-primary">{t("packages.label")}</p>
            <p className="text-sm text-text-secondary">
              {plansFor("premium")
                .map((plan) => t("packages.item", { count: plan.months, formatted: formatNumber(plan.months, locale), price: formatMoney(plan.price, locale) }))
                .join(" · ")}
            </p>
          </div>
          <LinkButton href={ROUTES.plans} className="w-full sm:w-auto md:h-10">
            {t("packages.open")}
          </LinkButton>
        </CardContent>
      </Card>

      <BillingFilters status={params.status ?? ""} month={month === currentMonth ? "" : month} resetHref={href({ status: null })} />

      <ResultsRegion className="flex flex-col gap-6">
        <PageSection title={t("organizations.title")} description={t("organizations.description")}>
          <Card>
            <CardContent>
              {organizations.length === 0 ? (
                <EmptyState icon={<SearchX />} title={params.status ? t("noMatches") : t("organizations.empty")} />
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
                          <BillingStatusBadge standing={row.standing} />
                        </div>
                        <div className="col-span-2 flex flex-col gap-2 tbl:col-span-1 tbl:w-72 tbl:shrink-0 tbl:flex-row tbl:flex-wrap tbl:justify-end">
                          {row.next ? (
                            <RecordOrganizationPaymentButton organizationId={row.organizationId} organizationName={name} next={row.next} todayIso={todayIso} compact />
                          ) : (
                            <BillingPlanButton organizationId={row.organizationId} organizationName={name} plan={null} notes={null} todayIso={todayIso} compact />
                          )}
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
                <EmptyState icon={<SearchX />} title={params.status ? t("noMatches") : t("teachers.empty")} />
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
                        <div className="col-span-2 flex flex-col gap-2 tbl:col-span-1 tbl:w-72 tbl:shrink-0 tbl:flex-row tbl:justify-end">
                          <RecordPremiumPaymentButton
                            userId={row.userId}
                            teacherName={name}
                            premiumUntilIso={row.premiumUntil?.toISOString() ?? null}
                            todayIso={todayIso}
                            compact
                          />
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
