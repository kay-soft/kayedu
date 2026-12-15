import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";

import { AuditView } from "@/app/[locale]/(admin)/admin/audit/audit-view";
import { PageHeader } from "@/components/shared/page-header";
import { requirePlatformAdmin } from "@/lib/auth/tenant";
import { branchName } from "@/lib/branch-name";
import { prisma } from "@/lib/db/client";
import { centerSettingsFor, platformCenterById } from "@/lib/db/platform";
import { ROUTES } from "@/lib/routes";
import { centreTimeZone } from "@/lib/scheduling";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("AdminSupport.audit");
  return { title: t("branchTitle") };
}

/**
 * One branch's whole audit trail for KayEdu (Y20, D-Y20) — everything at the
 * branch, the support rows its own Audit trail leaves out included and
 * marked. Platform admin only; never the visibility window (spec §4.4).
 * Times and the range filter are in the branch's own timezone (Z10).
 */
export default async function AdminCenterAuditPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const admin = await requirePlatformAdmin();
  const { id } = await params;
  const center = await platformCenterById(prisma, id);
  if (!center) notFound();
  const [raw, settings] = await Promise.all([searchParams, centerSettingsFor(prisma, center.id)]);
  const t = await getTranslations("AdminSupport.audit");
  const locale = await getLocale();
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={t("branchTitle")}
        description={t("branchSubtitle", { branch: branchName(center, locale) })}
        back={{ href: ROUTES.adminCenter(center.id), label: t("backToBranch") }}
      />
      <AuditView
        adminUserId={admin.id}
        scope={{ centerId: center.id }}
        rawParams={raw}
        basePath={ROUTES.adminCenterAudit(center.id)}
        timeZone={centreTimeZone(settings)}
      />
    </div>
  );
}
