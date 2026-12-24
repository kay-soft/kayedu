import { getTranslations } from "next-intl/server";

import { BranchHoursEditor } from "@/app/[locale]/(center)/settings/hours/hours-editor";
import { SpecialDays } from "@/app/[locale]/(center)/settings/hours/special-days";
import { SectionHeader } from "@/components/shared/section-header";
import { PickBranchScreen } from "@/components/shell/pick-branch-screen";
import { requireBranchScope } from "@/lib/auth/branch-scope";
import { getTenantContext, requirePermission } from "@/lib/auth/tenant";
import { branchHoursSettings } from "@/lib/db/branch-hours";
import { prisma } from "@/lib/db/client";

/**
 * Settings → Opening hours (AA14, U2; docs/04 §18): the branch's week, one row a
 * day, and its special days. No hours set = no restriction. Teachers are
 * refused outside them; branch staff are only warned; nothing here cancels a
 * session (a holiday does — Classes → Holidays).
 */
export default async function OpeningHoursPage() {
  const ctx = await getTenantContext("center");
  if (requireBranchScope(ctx)) return <PickBranchScreen ctx={ctx} />;
  await requirePermission(ctx, "center.settings.edit");

  const [t, hours] = await Promise.all([getTranslations("Settings.hours"), branchHoursSettings(prisma, ctx.center.id)]);

  return (
    <div className="flex flex-col gap-6">
      <SectionHeader title={t("title")} description={t("description")} />
      {/* Rebuilt from the saved week after every save, so the editor never shows an older one. */}
      <BranchHoursEditor key={JSON.stringify(hours.weekly)} weekly={hours.weekly} />
      <SpecialDays today={hours.today} upcoming={hours.upcoming} past={hours.past} />
    </div>
  );
}
