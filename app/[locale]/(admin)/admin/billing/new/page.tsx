import type { Metadata } from "next";
import { getLocale, getTranslations } from "next-intl/server";

import { GiveSubscription, type SubscriptionCenter, type SubscriptionTeacher } from "@/app/[locale]/(admin)/admin/billing/new/give-subscription";
import { PageHeader } from "@/components/shared/page-header";
import { requirePlatformAdmin } from "@/lib/auth/tenant";
import { billingToday } from "@/lib/billing";
import { branchName } from "@/lib/branch-name";
import { billingOverview, teacherBillingDetail } from "@/lib/db/billing";
import { prisma } from "@/lib/db/client";
import { loadPlans } from "@/lib/db/plan-prices";
import { mediaUploadsEnabled } from "@/lib/media";
import { displayName } from "@/lib/person-name";
import { ROUTES } from "@/lib/routes";
import { storageConfigured } from "@/lib/storage";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("AdminBilling");
  return { title: t("give.title") };
}

/**
 * Give a subscription (D-SUB-4): one page for a center and for a teacher — who,
 * which package, whether it was paid — with a summary that says what will
 * happen before it does. `?center=` or `?teacher=` arrives with the choice made.
 * Platform admin only (layout, page, action and writer).
 */
export default async function GiveSubscriptionPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const admin = await requirePlatformAdmin();
  const raw = await searchParams;
  const single = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value)?.slice(0, 64) || null;
  const [centerId, teacherId] = [single(raw.center), single(raw.teacher)];
  const kind = teacherId || (!centerId && single(raw.kind) === "teacher") ? "teacher" : "center";

  const now = new Date();
  const todayIso = billingToday(now);
  const [locale, t, plans] = await Promise.all([getLocale(), getTranslations("AdminBilling"), loadPlans(prisma)]);

  let centers: SubscriptionCenter[] = [];
  let teacher: SubscriptionTeacher | null = null;
  if (kind === "center") {
    const found = await billingOverview(prisma, { actorUserId: admin.id, status: null, month: todayIso.slice(0, 7), now });
    if (found.ok) {
      centers = found.overview.organizations
        .map((row) => ({
          id: row.organizationId,
          name: branchName(row, locale),
          otherName: locale === "ar" ? row.nameEn : row.name,
          plan: row.plan,
          paidThrough: row.due?.paidThrough ?? null,
        }))
        .sort((a, b) => a.name.localeCompare(b.name, locale));
    }
  } else if (teacherId) {
    const found = await teacherBillingDetail(prisma, { actorUserId: admin.id, userId: teacherId, now });
    if (found.ok && found.detail) {
      const { row } = found.detail;
      teacher = { id: row.userId, name: displayName(row, locale), email: row.email, premiumUntilIso: row.premiumUntil?.toISOString() ?? null };
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={t("give.title")} description={t("give.description")} back={{ href: ROUTES.adminBilling, label: t("back") }} />
      <GiveSubscription
        key={`${kind}-${teacher?.id ?? ""}`}
        kind={kind}
        centers={centers}
        centerId={centers.some((row) => row.id === centerId) ? centerId! : ""}
        teacher={teacher}
        plans={plans}
        todayIso={todayIso}
        pictures={mediaUploadsEnabled() && storageConfigured()}
      />
    </div>
  );
}
