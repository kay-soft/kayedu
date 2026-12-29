import type { Metadata } from "next";
import { Gift } from "lucide-react";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";

import { RecordPremiumPaymentButton } from "@/app/[locale]/(admin)/admin/billing/billing-dialogs";
import { BillingStatusBadge, DueDistance, PaymentHistory, billingDayLabel } from "@/app/[locale]/(admin)/admin/billing/billing-parts";
import { loadAllPayerWords } from "@/app/[locale]/(admin)/admin/billing/payer-words";
import { RemindTeacher } from "@/app/[locale]/(admin)/admin/billing/remind";
import { LinkButton } from "@/components/shared/link-button";
import { Ltr } from "@/components/shared/ltr";
import { RowActions } from "@/components/shared/action-bar";
import { PageHeader } from "@/components/shared/page-header";
import { PageSection } from "@/components/shared/page-section";
import { PremiumStatusBadge } from "@/components/shared/premium-status-badge";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { isYearlyPremium, premiumStatus } from "@/lib/auth/premium";
import { requirePlatformAdmin } from "@/lib/auth/tenant";
import { billingToday } from "@/lib/billing";
import { billingContacts, teacherBillingDetail } from "@/lib/db/billing";
import { prisma } from "@/lib/db/client";
import { loadPlans } from "@/lib/db/plan-prices";
import { mediaUploadsEnabled } from "@/lib/media";
import { ROUTES } from "@/lib/routes";
import { storageConfigured } from "@/lib/storage";
import { displayName } from "@/lib/person-name";
import { planMonthPrice } from "@/lib/plans";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("AdminBilling");
  return { title: t("title") };
}

/**
 * One account's premium billing (Y21, D-Y21): premium today, paid through,
 * Record premium payment (a package at its price in force, which extends premium
 * through the W6 writer), and every premium payment — voided ones kept and
 * marked. Platform admin only.
 */
export default async function AdminBillingTeacherPage({ params }: { params: Promise<{ id: string }> }) {
  const admin = await requirePlatformAdmin();
  const { id } = await params;
  const now = new Date();
  const todayIso = billingToday(now);
  const result = await teacherBillingDetail(prisma, { actorUserId: admin.id, userId: id, now });
  if (!result.ok || !result.detail) notFound();
  const { row, payments } = result.detail;
  const [locale, t, plans, words, contacts] = await Promise.all([
    getLocale(),
    getTranslations("AdminBilling"),
    loadPlans(prisma),
    loadAllPayerWords(),
    billingContacts(prisma, { actorUserId: admin.id, organizationIds: [], userIds: [row.userId] }),
  ]);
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
            <LinkButton href={ROUTES.adminBillingNewTeacher(row.userId)} className="w-full sm:w-auto">
              <Gift className="size-4" aria-hidden />
              {t("give.open")}
            </LinkButton>
            <RecordPremiumPaymentButton
              userId={row.userId}
              teacherName={name}
              premiumUntilIso={row.premiumUntil?.toISOString() ?? null}
              todayIso={todayIso}
              plans={plans}
              pictures={mediaUploadsEnabled() && storageConfigured()}
            />
            <RemindTeacher row={row} contact={contacts.get(row.userId)} words={words} monthPrice={planMonthPrice(plans, "premium")} className="sm:w-auto" />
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
              <dd className="flex flex-wrap items-center gap-2">
                <PremiumStatusBadge status={premiumStatus(row, now)} />
                {isYearlyPremium(row, now) ? <Badge variant="brand">{t("teacherPage.yearly")}</Badge> : null}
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
          <p className="text-xs text-text-muted">{t("teacherPage.changeOnTeachers")}</p>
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
