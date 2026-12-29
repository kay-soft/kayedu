import { CircleCheck } from "lucide-react";
import { getLocale, getTranslations } from "next-intl/server";

import { BillingStatusBadge, DueDistance, billingDayLabel } from "@/app/[locale]/(admin)/admin/billing/billing-status";
import { loadAllPayerWords } from "@/app/[locale]/(admin)/admin/billing/payer-words";
import { RemindCenter, RemindTeacher } from "@/app/[locale]/(admin)/admin/billing/remind";
import { EmptyState } from "@/components/shared/empty-state";
import { LinkButton } from "@/components/shared/link-button";
import { PageSection } from "@/components/shared/page-section";
import { Card, CardContent } from "@/components/ui/card";
import { BILLING_DUE_SOON_DAYS, billingToday, trialEndDay } from "@/lib/billing";
import { branchName } from "@/lib/branch-name";
import { billingAttention, billingContacts } from "@/lib/db/billing";
import { prisma } from "@/lib/db/client";
import { loadPlans } from "@/lib/db/plan-prices";
import { formatMoney } from "@/lib/format";
import { Link } from "@/lib/i18n/navigation";
import { displayName } from "@/lib/person-name";
import { planMonthPrice } from "@/lib/plans";
import { ROUTES } from "@/lib/routes";

/** How many the dashboard shows; the rest are on the billing page. */
const SHOWN = 8;

/**
 * **Whom to call now (D-SUB-10)**, at the top of the admin's dashboard: centers
 * and premium teachers that fall due within 7 days or are already past it, the
 * latest first, each with Remind on WhatsApp.
 */
export async function EndingSoon({ adminId }: { adminId: string }) {
  const now = new Date();
  const [locale, t, plans, words, found] = await Promise.all([
    getLocale(),
    getTranslations("AdminBilling"),
    loadPlans(prisma),
    loadAllPayerWords(),
    billingAttention(prisma, { actorUserId: adminId, now }),
  ]);
  if (!found.ok) return null;
  const rows = found.rows.slice(0, SHOWN);
  const contacts = await billingContacts(prisma, {
    actorUserId: adminId,
    organizationIds: rows.flatMap((row) => (row.kind === "center" ? [row.organizationId] : [])),
    userIds: rows.flatMap((row) => (row.kind === "teacher" ? [row.userId] : [])),
  });
  const todayIso = billingToday(now);
  const monthPrice = planMonthPrice(plans, "premium");

  return (
    <PageSection
      title={t("ending.title")}
      description={t("ending.description", { days: BILLING_DUE_SOON_DAYS })}
      action={
        found.rows.length > SHOWN ? (
          <LinkButton href={ROUTES.adminBilling} className="w-full sm:w-auto">
            {t("ending.all", { count: found.rows.length })}
          </LinkButton>
        ) : undefined
      }
    >
      {rows.length === 0 ? (
        <EmptyState icon={<CircleCheck />} title={t("ending.empty", { days: BILLING_DUE_SOON_DAYS })} />
      ) : (
        <Card>
          <CardContent>
            <ul className="flex flex-col divide-y divide-border">
              {rows.map((row) => {
                const center = row.kind === "center";
                const id = center ? row.organizationId : row.userId;
                const standing = center ? row.standing : row.premium;
                const trial = center && row.plan ? trialEndDay(row.plan, todayIso) : null;
                return (
                  <li key={id} className="flex flex-col gap-3 py-3 md:flex-row md:items-center md:gap-4">
                    <div className="flex min-w-0 flex-col gap-0.5 md:flex-1">
                      <Link
                        href={center ? ROUTES.adminBillingOrganization(id) : ROUTES.adminBillingTeacher(id)}
                        className="inline-flex min-h-11 items-center rounded-sm text-sm font-semibold break-words text-brand focus-ring hover:underline md:min-h-0"
                      >
                        {center ? branchName(row, locale) : displayName(row, locale)}
                      </Link>
                      <span className="text-xs text-text-secondary">
                        {center
                          ? trial
                            ? t("trialUntil", { date: billingDayLabel(trial, locale) })
                            : t("ending.center", { date: billingDayLabel(row.due.nextDue, locale), amount: formatMoney(row.next.amount, locale) })
                          : t("ending.teacher", { date: billingDayLabel(row.premium.endDay, locale) })}
                      </span>
                    </div>
                    <div className="flex items-center gap-2 md:w-52 md:shrink-0">
                      <BillingStatusBadge standing={standing} />
                      <DueDistance standing={standing} />
                    </div>
                    {center ? (
                      <RemindCenter row={row} contact={contacts.get(id)} words={words} todayIso={todayIso} />
                    ) : (
                      <RemindTeacher row={row} contact={contacts.get(id)} words={words} monthPrice={monthPrice} />
                    )}
                  </li>
                );
              })}
            </ul>
          </CardContent>
        </Card>
      )}
    </PageSection>
  );
}
