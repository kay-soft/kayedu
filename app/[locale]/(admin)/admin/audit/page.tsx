import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { AuditView } from "@/app/[locale]/(admin)/admin/audit/audit-view";
import { PageHeader } from "@/components/shared/page-header";
import { requirePlatformAdmin } from "@/lib/auth/tenant";
import { ROUTES } from "@/lib/routes";
import { DEFAULT_TIMEZONE } from "@/lib/scheduling";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("AdminSupport.audit");
  return { title: t("platformTitle") };
}

/**
 * KayEdu's audit (Y20, D-Y20): every `platform.*` row and every row written
 * in support mode, at any branch, newest first — filters person, branch,
 * category, action and a date-and-time range (Cairo; Z10). Platform admin only (the layout, this page, and
 * `listPlatformAudit` again). Never the visibility window (spec §4.4).
 */
export default async function AdminAuditPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const admin = await requirePlatformAdmin();
  const raw = await searchParams;
  const t = await getTranslations("AdminSupport.audit");
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={t("platformTitle")} description={t("platformSubtitle")} />
      <AuditView adminUserId={admin.id} scope="platform" rawParams={raw} basePath={ROUTES.adminAudit} timeZone={DEFAULT_TIMEZONE} />
    </div>
  );
}
