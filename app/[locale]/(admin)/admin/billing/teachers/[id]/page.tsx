import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";

import { RecordPremiumPaymentButton } from "@/app/[locale]/(admin)/admin/billing/billing-dialogs";
import { BillingStatusBadge, DueDistance, PaymentHistory, billingDayLabel } from "@/app/[locale]/(admin)/admin/billing/billing-parts";
import { LinkButton } from "@/components/shared/link-button";
import { Ltr } from "@/components/shared/ltr";
import { RowActions } from "@/components/shared/action-bar";
import { PageHeader } from "@/components/shared/page-header";
import { PageSection } from "@/components/shared/page-section";
import { PremiumStatusBadge } from "@/components/shared/premium-status-badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { premiumStatus } from "@/lib/auth/premium";
import { requirePlatformAdmin } from "@/lib/auth/tenant";
import { billingToday } from "@/lib/billing";
import { premiumMonthlyPrice, teacherBillingDetail } from "@/lib/db/billing";
import { prisma } from "@/lib/db/client";
import { formatMoney } from "@/lib/format";
import { ROUTES } from "@/lib/routes";
import { displayName } from "@/lib/person-name";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("AdminBilling");
  return { title: t("title") };
}

/**
 * One account's premium billing (Y21, D-Y21): premium today, paid through,
 * Record premium payment (months × the premium price, which extends premium
 * through the W6 writer), and every premium payment — voided ones kept and
 * marked. Platform admin only.
 */
export default async function AdminBillingTeacherPage({ params }: { params: Promise<{ id: string }> }) {
  const admin = await requirePlatformAdmin();
  const { id } = await params;
  const now = new Date();
  const todayIso = billingToday(now);
  const [result, price] = await Promise.all([
    teacherBillingDetail(prisma, { actorUserId: admin.id, userId: id, now }),
    premiumMonthlyPrice(prisma),
  ]);
  if (!result.ok || !result.detail) notFound();
  const { row, payments } = result.detail;
  const [locale, t] = await Promise.all([getLocale(), getTranslations("AdminBilling")]);
  const name = displayName(row, locale);

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={name}
        description={t("teacherPage.description")}
        back={{ href: ROUTES.adminBilling, label: t("back") }}
        meta={
          row.email ? (
            <span className="text-sm text-text-secondary">
              <Ltr>{row.email}</Ltr>
            </span>
          ) : null
        }
        action={
          <RowActions>
            <RecordPremiumPaymentButton
              userId={row.userId}
              teacherName={name}
              premiumUntilIso={row.premiumUntil?.toISOString() ?? null}
              price={price}
              todayIso={todayIso}
            />
            <LinkButton href={ROUTES.adminUser(row.userId)} className="w-full sm:w-auto">
              {t("teacherPage.openUser")}
            </LinkButton>
          </RowActions>
        }
      />

      <Card>
        <CardHeader>
          <CardTitle as="h2" className="flex flex-wrap items-center gap-2">
            <span>{t("teacherPage.standing")}</span>
            <BillingStatusBadge standing={row.premium} />
          </CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <dl className="grid gap-3 sm:grid-cols-3">
            <div className="flex flex-col gap-1">
              <dt className="text-xs text-text-secondary">{t("teacherPage.premium")}</dt>
              <dd>
                <PremiumStatusBadge status={premiumStatus(row, now)} />
              </dd>
            </div>
            <div className="flex flex-col gap-0.5">
              <dt className="text-xs text-text-secondary">{t("columns.premiumUntil")}</dt>
              <dd className="flex flex-col text-sm font-medium text-text-primary">
                {row.premium ? (
                  <>
                    <span>{billingDayLabel(row.premium.endDay, locale)}</span>
                    <DueDistance standing={row.premium} />
                  </>
                ) : (
                  "—"
                )}
              </dd>
            </div>
            <div className="flex flex-col gap-0.5">
              <dt className="text-xs text-text-secondary">{t("columns.paidThrough")}</dt>
              <dd className="text-sm font-medium text-text-primary">{row.paidThrough ? billingDayLabel(row.paidThrough, locale) : t("teachers.noPayment")}</dd>
            </div>
          </dl>
          <p className="text-xs text-text-muted">
            {price === null ? t("premiumPrice.notSet") : t("premiumPrice.value", { price: formatMoney(price, locale) })} · {t("teacherPage.changeOnTeachers")}
          </p>
        </CardContent>
      </Card>

      <PageSection title={t("history.title")} description={t("history.descriptionPremium")}>
        <Card>
          <CardContent>
            <PaymentHistory payments={payments} premium />
          </CardContent>
        </Card>
      </PageSection>
    </div>
  );
}
