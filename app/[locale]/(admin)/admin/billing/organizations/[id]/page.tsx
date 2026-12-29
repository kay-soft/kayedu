import type { Metadata } from "next";
import { Gift } from "lucide-react";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";

import {
  BillingPlanButton,
  RecordOrganizationPaymentButton,
  SuspendOrganizationButton,
} from "@/app/[locale]/(admin)/admin/billing/billing-dialogs";
import { BillingStatusBadge, DueDistance, PaymentHistory, billingDayLabel } from "@/app/[locale]/(admin)/admin/billing/billing-parts";
import { loadAllPayerWords } from "@/app/[locale]/(admin)/admin/billing/payer-words";
import { RemindCenter } from "@/app/[locale]/(admin)/admin/billing/remind";
import { LIFECYCLE_BADGE_VARIANT } from "@/app/[locale]/(admin)/admin/centers/lifecycle-badge";
import { LinkButton } from "@/components/shared/link-button";
import { RowActions } from "@/components/shared/action-bar";
import { PageHeader } from "@/components/shared/page-header";
import { PageSection } from "@/components/shared/page-section";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { requirePlatformAdmin } from "@/lib/auth/tenant";
import { billingToday, cycleMonths, trialEndDay } from "@/lib/billing";
import { branchName } from "@/lib/branch-name";
import { billingContacts, organizationBillingDetail, suspendable } from "@/lib/db/billing";
import { prisma } from "@/lib/db/client";
import { formatMoney, formatNumber } from "@/lib/format";
import { mediaUploadsEnabled } from "@/lib/media";
import { ROUTES } from "@/lib/routes";
import { storageConfigured } from "@/lib/storage";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("AdminBilling");
  return { title: t("title") };
}

/**
 * One organization's billing (Y21, D-Y21): its plan (set or edit), its
 * standing today, Record payment, the Suspend shortcut when overdue, and every
 * payment ever recorded — voided ones kept and marked. Platform admin only.
 */
export default async function AdminBillingOrganizationPage({ params }: { params: Promise<{ id: string }> }) {
  const admin = await requirePlatformAdmin();
  const { id } = await params;
  const now = new Date();
  const todayIso = billingToday(now);
  const result = await organizationBillingDetail(prisma, { actorUserId: admin.id, organizationId: id, now });
  if (!result.ok || !result.detail) notFound();
  const { row, notes, payments } = result.detail;

  const [locale, t, tCycle, tLifecycle, words, contacts] = await Promise.all([
    getLocale(),
    getTranslations("AdminBilling"),
    getTranslations("AdminBilling.cycles"),
    getTranslations("AdminCenters.lifecycle"),
    loadAllPayerWords(),
    billingContacts(prisma, { actorUserId: admin.id, organizationIds: [row.organizationId], userIds: [] }),
  ]);
  const trialEnd = row.plan ? trialEndDay(row.plan, todayIso) : null;
  const name = branchName(row, locale);

  const facts: { label: string; value: string }[] = row.plan
    ? [
        { label: t("plan.monthlyPrice"), value: formatMoney(row.plan.monthlyPrice, locale) },
        ...(row.plan.periodPrice ? [{ label: t("plan.periodPrice"), value: formatMoney(row.plan.periodPrice, locale) }] : []),
        {
          label: t("plan.cycle"),
          value: `${tCycle(row.plan.cycle)} · ${t("monthsCount", { count: cycleMonths(row.plan.cycle, row.plan.customMonths) })}`,
        },
        { label: t("plan.billingDay"), value: formatNumber(row.plan.billingDay, locale) },
        ...(trialEnd ? [{ label: t("status.TRIAL"), value: t("trialUntil", { date: billingDayLabel(trialEnd, locale) }) }] : []),
        { label: t("plan.startDate"), value: billingDayLabel(row.plan.startDate, locale) },
        { label: t("plan.upfrontMonths"), value: row.plan.upfrontMonths ? t("monthsCount", { count: row.plan.upfrontMonths }) : "—" },
        { label: t("plan.graceDays"), value: t("daysCount", { count: row.plan.graceDays }) },
      ]
    : [];

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={name}
        description={t("organizationPage.description")}
        back={{ href: ROUTES.adminBilling, label: t("back") }}
        action={
          <RowActions>
            <LinkButton href={ROUTES.adminBillingNewCenter(row.organizationId)} className="w-full sm:w-auto">
              <Gift className="size-4" aria-hidden />
              {row.plan ? t("give.renew") : t("give.open")}
            </LinkButton>
            {row.next ? <RecordOrganizationPaymentButton organizationId={row.organizationId} organizationName={name} next={row.next} todayIso={todayIso} pictures={mediaUploadsEnabled() && storageConfigured()} /> : null}
            <RemindCenter row={row} contact={contacts.get(row.organizationId)} words={words} todayIso={todayIso} className="sm:w-auto" />
            <BillingPlanButton organizationId={row.organizationId} organizationName={name} plan={row.plan} notes={notes} todayIso={todayIso} />
            {row.standing?.status === "OVERDUE" ? (
              <SuspendOrganizationButton
                organizationId={row.organizationId}
                organizationName={name}
                branches={row.branches.map((branch) => ({ id: branch.id, name: branchName(branch, locale), suspendable: suspendable(branch) }))}
              />
            ) : null}
          </RowActions>
        }
      />

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle as="h2" className="flex flex-wrap items-center gap-2">
              <span>{t("organizationPage.standing")}</span>
              <BillingStatusBadge standing={row.standing} trial={trialEnd !== null} />
            </CardTitle>
          </CardHeader>
          <CardContent>
            {row.due && row.standing && row.next ? (
              <dl className="grid gap-3 sm:grid-cols-2">
                <div className="flex flex-col gap-0.5">
                  <dt className="text-xs text-text-secondary">{t("columns.paidThrough")}</dt>
                  <dd className="text-sm font-medium text-text-primary">{row.due.paidThrough ? billingDayLabel(row.due.paidThrough, locale) : t("nothingPaid")}</dd>
                </div>
                <div className="flex flex-col gap-0.5">
                  <dt className="text-xs text-text-secondary">{t("columns.nextDue")}</dt>
                  <dd className="flex flex-col text-sm font-medium text-text-primary">
                    <span>
                      {billingDayLabel(row.due.nextDue, locale)} · <span className="tabular-nums">{formatMoney(row.next.amount, locale)}</span>
                    </span>
                    <DueDistance standing={row.standing} />
                  </dd>
                </div>
              </dl>
            ) : (
              <p className="text-sm text-text-secondary">{t("organizationPage.noPlan")}</p>
            )}
            <p className="mt-4 text-xs text-text-muted">{t("organizationPage.noAutoSuspend")}</p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle as="h2">{t("organizationPage.plan")}</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            {facts.length > 0 ? (
              <dl className="grid gap-3 sm:grid-cols-2">
                {facts.map((fact) => (
                  <div key={fact.label} className="flex flex-col gap-0.5">
                    <dt className="text-xs text-text-secondary">{fact.label}</dt>
                    <dd className="text-sm font-medium text-text-primary">{fact.value}</dd>
                  </div>
                ))}
              </dl>
            ) : (
              <p className="text-sm text-text-secondary">{t("noPlan")}</p>
            )}
            {notes ? (
              <div className="flex flex-col gap-1 rounded-lg bg-surface-hover p-3">
                <p className="text-xs font-medium text-text-secondary">{t("plan.notes")}</p>
                <p className="text-sm break-words whitespace-pre-line text-text-primary"><bdi>{notes}</bdi></p>
              </div>
            ) : null}
            <p className="text-xs text-text-muted">{t("organizationPage.planOnly")}</p>
          </CardContent>
        </Card>
      </div>

      <PageSection title={t("organizationPage.branches")}>
        <Card>
          <CardContent className="flex flex-col gap-3">
            <ul className="flex flex-col gap-2">
              {row.branches.map((branch) => (
                <li key={branch.id} className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-sm text-text-primary">{branchName(branch, locale)}</span>
                  <Badge variant={LIFECYCLE_BADGE_VARIANT[branch.lifecycleState]}>{tLifecycle(branch.lifecycleState)}</Badge>
                </li>
              ))}
            </ul>
            <LinkButton href={ROUTES.adminOrganization(row.organizationId)} soft size="sm" className="w-full sm:w-fit">
              {t("organizationPage.openOrganization")}
            </LinkButton>
          </CardContent>
        </Card>
      </PageSection>

      <PageSection title={t("history.title")} description={t("history.description")}>
        <Card>
          <CardContent>
            <PaymentHistory payments={payments} premium={false} />
          </CardContent>
        </Card>
      </PageSection>
    </div>
  );
}
