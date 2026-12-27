import { getTranslations } from "next-intl/server";

import { DataExportForm } from "@/app/[locale]/(center)/settings/export/export-form";
import { FormMessage } from "@/components/shared/form-message";
import { SectionHeader } from "@/components/shared/section-header";
import { PickBranchScreen } from "@/components/shell/pick-branch-screen";
import { requireBranchScope } from "@/lib/auth/branch-scope";
import { moneyReadOnly } from "@/lib/auth/support";
import { getTenantContext, requirePermission } from "@/lib/auth/tenant";
import { centreTimeZone, dateKey, todayInTimezone } from "@/lib/scheduling";

/**
 * Settings → Data export (GO4, OD-4): the Owner's copy of this branch's data,
 * as one Excel file. The page only explains and asks for the password; the
 * route (`/api/center-export`) decides.
 */
export default async function DataExportPage() {
  const ctx = await getTenantContext("center");
  if (requireBranchScope(ctx)) return <PickBranchScreen ctx={ctx} />;
  const t = await getTranslations("DataExport");
  if (moneyReadOnly(ctx)) {
    return (
      <div className="flex flex-col gap-6">
        <SectionHeader title={t("title")} />
        <FormMessage tone="info">{t("errors.supportNoExport")}</FormMessage>
      </div>
    );
  }
  await requirePermission(ctx, "center.data.export");

  return (
    <div className="flex flex-col gap-6">
      <SectionHeader title={t("title")} description={t("description")} />
      <DataExportForm todayIso={dateKey(todayInTimezone(centreTimeZone(ctx.settings)))} />
    </div>
  );
}
