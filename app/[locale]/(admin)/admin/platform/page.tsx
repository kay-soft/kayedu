import { getLocale, getTranslations } from "next-intl/server";
import {
  AlertTriangle,
  Building2,
  CalendarClock,
  GraduationCap,
  HeartHandshake,
  MessageCircle,
  ReceiptText,
  TrendingUp,
  Users,
} from "lucide-react";
import { notFound } from "next/navigation";

import { EndingSoon } from "@/app/[locale]/(admin)/admin/billing/ending-soon";
import { LinkButton } from "@/components/shared/link-button";
import { EmptyState } from "@/components/shared/empty-state";
import { PageHeader } from "@/components/shared/page-header";
import { PageSection } from "@/components/shared/page-section";
import { StatCard } from "@/components/shared/stat-card";
import { StatGrid } from "@/components/shared/stat-grid";
import { Card, CardContent } from "@/components/ui/card";
import { phoneCodeSender } from "@/lib/auth/phone-verification";
import { requirePlatformAdmin } from "@/lib/auth/tenant";
import { branchName } from "@/lib/branch-name";
import { prisma } from "@/lib/db/client";
import { platformAdoptionTrend } from "@/lib/db/platform";
import { ORGANIZATION_STATES, platformDashboard } from "@/lib/db/platform-dashboard";
import { formatDay, formatMoney, formatMonthYear, formatNumber } from "@/lib/format";
import { Link } from "@/lib/i18n/navigation";
import { ROUTES } from "@/lib/routes";
import { dayMarker } from "@/lib/scheduling";

const TREND_MONTHS = 6;

type Bar = { key: string; label: string; value: number; display: string };

/** One proportional bar per row (docs/04 §14.4) — the M9 adoption pattern, shared by every series here. */
function BarList({ rows }: { rows: readonly Bar[] }) {
  const peak = Math.max(1, ...rows.map((row) => row.value));
  return (
    <ul className="flex flex-col divide-y divide-border">
      {rows.map((row) => (
        <li key={row.key} className="grid grid-cols-[7rem_minmax(0,1fr)_auto] items-center gap-3 py-3 sm:grid-cols-[9rem_minmax(0,1fr)_auto]">
          <span className="text-sm text-text-secondary">{row.label}</span>
          <span aria-hidden className="h-2 overflow-hidden rounded-full bg-surface-hover">
            <span className="block h-full rounded-full bg-brand/60" style={{ width: `${(row.value / peak) * 100}%` }} />
          </span>
          <span className="text-end text-sm font-medium whitespace-nowrap tabular-nums text-text-primary">{row.display}</span>
        </li>
      ))}
    </ul>
  );
}

/**
 * **The admin dashboard** (`/admin/platform`, Y22, D-Y22 — M9's KPI page,
 * widened): KayEdu's money (collected by month, expected per month, overdue),
 * who is on the platform (organizations by state, branches, teachers with
 * premium, students, parents, sign-ups per week), what happens on it (sessions
 * held and payments recorded per month, the most active branches) and the
 * adoption trend. Every figure is a count or a sum (`lib/db/platform-dashboard.ts`,
 * branches only — rule 13) and names no person. The one list, at the top, is
 * whom to call about a subscription (`EndingSoon`, D-SUB-10).
 */
export default async function AdminPlatformPage() {
  const admin = await requirePlatformAdmin();

  const [locale, t] = await Promise.all([getLocale(), getTranslations("AdminPlatform")]);
  const [found, trend] = await Promise.all([
    platformDashboard(prisma, { actorUserId: admin.id }),
    platformAdoptionTrend(prisma, TREND_MONTHS),
  ]);
  if (!found.ok) notFound();
  const dashboard = found.dashboard;

  const money = (value: number) => formatMoney(value, locale);
  const count = (value: number) => formatNumber(value, locale);
  const monthLabel = (month: string) => formatMonthYear(new Date(`${month}-01T00:00:00Z`), locale);
  const thisMonth = dashboard.revenue[dashboard.revenue.length - 1];
  const { expectedMonthly, overdue, branches } = dashboard;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={t("title")} description={t("subtitle")} />

      <EndingSoon adminId={admin.id} />

      <PageSection title={t("money.title")} description={t("money.description")}>
        <div className="flex flex-col gap-4">
          <StatGrid count={3} dense>
            <StatCard
              label={t("money.collected", { month: monthLabel(thisMonth.month) })}
              value={money(thisMonth.total)}
              hint={t("money.collectedHint", { count: count(thisMonth.count) })}
              icon={<ReceiptText className="size-4" />}
            />
            <StatCard
              label={t("money.expected")}
              value={money(expectedMonthly.total)}
              hint={t("money.expectedHint", {
                plans: count(expectedMonthly.plans),
                premium: count(expectedMonthly.premiumAccounts),
                yearly: count(expectedMonthly.premiumYearly),
              })}
              icon={<TrendingUp className="size-4" />}
            />
            <StatCard
              label={t("money.overdue")}
              value={money(overdue.total)}
              hint={t("money.overdueHint", { count: count(overdue.organizations) })}
              icon={<AlertTriangle className="size-4" />}
            />
          </StatGrid>
          <Card>
            <CardContent>
              <h3 className="text-sm font-semibold text-text-primary">{t("money.byMonth")}</h3>
              <BarList
                rows={dashboard.revenue.map((row) => ({ key: row.month, label: monthLabel(row.month), value: row.total, display: money(row.total) }))}
              />
            </CardContent>
          </Card>
          <div className="flex justify-end">
            <LinkButton href={ROUTES.adminBilling} variant="outline" className="w-full sm:w-auto">
              {t("money.openBilling")}
            </LinkButton>
          </div>
        </div>
      </PageSection>

      {/* GO2: what the WhatsApp codes cost to track — shown once they are paid for, never a number. */}
      {phoneCodeSender() === "meta" || dashboard.phoneCodes.month > 0 || dashboard.phoneCodes.failedMonth > 0 ? (
        <PageSection title={t("phoneCodes.title")} description={t("phoneCodes.description")}>
          <StatGrid count={2} dense>
            <StatCard label={t("phoneCodes.today")} value={count(dashboard.phoneCodes.today)} icon={<MessageCircle className="size-4" />} />
            <StatCard
              label={t("phoneCodes.month")}
              value={count(dashboard.phoneCodes.month)}
              hint={t("phoneCodes.failed", { count: count(dashboard.phoneCodes.failedMonth) })}
              icon={<MessageCircle className="size-4" />}
            />
          </StatGrid>
        </PageSection>
      ) : null}

      <PageSection title={t("people.title")} description={t("people.description")}>
        <div className="flex flex-col gap-4">
          <StatGrid count={4} dense>
            <StatCard
              label={t("people.branches")}
              value={count(branches.operational)}
              hint={t("people.branchesHint", { count: count(branches.byState.SUSPENDED + branches.byState.ARCHIVED) })}
              icon={<Building2 className="size-4" />}
            />
            <StatCard
              label={t("people.teachers")}
              value={count(dashboard.teachers.total)}
              hint={t("people.teachersHint", { count: count(dashboard.teachers.premium) })}
              icon={<GraduationCap className="size-4" />}
            />
            <StatCard label={t("people.students")} value={count(dashboard.students)} hint={t("people.studentsHint")} icon={<Users className="size-4" />} />
            <StatCard label={t("people.parents")} value={count(dashboard.parents)} icon={<HeartHandshake className="size-4" />} />
          </StatGrid>
          <Card>
            <CardContent className="flex flex-col gap-3">
              <h3 className="text-sm font-semibold text-text-primary">
                {t("people.organizations", { count: count(dashboard.organizations.total) })}
              </h3>
              <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
                {ORGANIZATION_STATES.map((state) => (
                  <div key={state} className="flex flex-col gap-0.5 rounded-lg bg-surface-hover px-3 py-2">
                    <dt className="text-xs text-text-secondary">{t(`organizationStates.${state}`)}</dt>
                    <dd className="text-lg font-semibold tabular-nums text-text-primary">{count(dashboard.organizations.byState[state])}</dd>
                  </div>
                ))}
              </dl>
            </CardContent>
          </Card>
          <Card>
            <CardContent>
              <h3 className="text-sm font-semibold text-text-primary">{t("people.signups")}</h3>
              <BarList
                rows={dashboard.signups.map((row) => ({
                  key: row.weekStart,
                  label: t("people.weekOf", { date: formatDay(dayMarker(row.weekStart), locale) }),
                  value: row.count,
                  display: count(row.count),
                }))}
              />
            </CardContent>
          </Card>
        </div>
      </PageSection>

      <PageSection title={t("activity.title")} description={t("activity.description")}>
        <Card>
          <CardContent>
            {/* A table from md; a stacked card per month below it (rule 4). */}
            <div className="hidden grid-cols-[minmax(0,1.4fr)_repeat(3,minmax(0,1fr))] gap-3 border-b border-border pb-2 text-xs font-medium text-text-secondary md:grid">
              <span>{t("activity.columns.month")}</span>
              <span className="text-end">{t("activity.columns.sessions")}</span>
              <span className="text-end">{t("activity.columns.payments")}</span>
              <span className="text-end">{t("activity.columns.total")}</span>
            </div>
            <ul className="flex flex-col divide-y divide-border">
              {[...dashboard.activity].reverse().map((row) => (
                <li key={row.month} className="grid grid-cols-2 gap-x-3 gap-y-1 py-3 md:grid-cols-[minmax(0,1.4fr)_repeat(3,minmax(0,1fr))] md:items-center">
                  <span className="col-span-2 text-sm font-medium text-text-primary md:col-span-1">{monthLabel(row.month)}</span>
                  <span className="text-sm text-text-secondary md:text-end md:text-text-primary">
                    <span className="md:sr-only">{t("activity.columns.sessions")}: </span>
                    <span className="tabular-nums">{count(row.sessionsHeld)}</span>
                  </span>
                  <span className="text-sm text-text-secondary md:text-end md:text-text-primary">
                    <span className="md:sr-only">{t("activity.columns.payments")}: </span>
                    <span className="tabular-nums">{count(row.payments)}</span>
                  </span>
                  <span className="col-span-2 text-sm text-text-secondary md:col-span-1 md:text-end md:text-text-primary">
                    <span className="md:sr-only">{t("activity.columns.total")}: </span>
                    <span className="tabular-nums">{money(row.paymentsTotal)}</span>
                  </span>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      </PageSection>

      {/* Y23 (D-Y23): the ranking and the adoption bars are two short cards — side by side from xl. */}
      <div className="grid items-start gap-6 xl:grid-cols-2">
      <PageSection title={t("mostActive.title")} description={t("mostActive.description")}>
        {dashboard.mostActive.length === 0 ? (
          <EmptyState icon={<CalendarClock />} tone="info" title={t("mostActive.empty")} />
        ) : (
          <Card>
            <CardContent>
              <ol className="flex flex-col divide-y divide-border">
                {dashboard.mostActive.map((row, index) => (
                  <li key={row.centerId} className="flex items-center gap-3 py-3">
                    <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-brand/10 text-sm font-semibold text-brand tabular-nums">
                      {count(index + 1)}
                    </span>
                    <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <Link
                        href={ROUTES.adminCenter(row.centerId)}
                        className="inline-flex min-h-11 items-center truncate text-sm font-medium text-text-primary hover:underline md:min-h-0"
                      >
                        {branchName(row, locale)}
                      </Link>
                      <span className="text-xs text-text-secondary">
                        {t("mostActive.figures", { sessions: count(row.sessionsHeld), payments: count(row.payments) })}
                      </span>
                    </div>
                  </li>
                ))}
              </ol>
            </CardContent>
          </Card>
        )}
      </PageSection>

      <PageSection title={t("adoption.title")} description={t("adoption.description")}>
        <Card>
          <CardContent>
            <BarList
              rows={trend.map((point) => ({
                key: point.monthKey,
                label: formatMonthYear(new Date(`${point.monthKey}-01T00:00:00Z`), locale),
                value: point.count,
                display: t("adoption.newCenters", { count: count(point.count) }),
              }))}
            />
          </CardContent>
        </Card>
      </PageSection>
      </div>
    </div>
  );
}
