import { getLocale, getTranslations } from "next-intl/server";

import { LogoForm } from "@/app/[locale]/(center)/settings/branding/logo-form";
import { SectionHeader } from "@/components/shared/section-header";
import { PickBranchScreen } from "@/components/shell/pick-branch-screen";
import { requireBranchScope } from "@/lib/auth/branch-scope";
import { getTenantContext, requirePermission } from "@/lib/auth/tenant";
import { branchName } from "@/lib/branch-name";
import { mediaUploadsEnabled } from "@/lib/media";
import { centerLogoSrc } from "@/lib/storage-paths";

export default async function BrandingPage() {
  const ctx = await getTenantContext("center");
  if (requireBranchScope(ctx)) return <PickBranchScreen ctx={ctx} />;
  await requirePermission(ctx, "center.settings.edit");
  const t = await getTranslations("Settings.branding");
  const locale = await getLocale();

  return (
    <div className="flex flex-col gap-6">
      <SectionHeader title={t("title")} description={t("description")} />
      <LogoForm
        branchName={branchName(ctx.center, locale)}
        themeColor={ctx.center.themeColor}
        logoSrc={centerLogoSrc(ctx.center)}
        uploadsEnabled={mediaUploadsEnabled()}
      />
    </div>
  );
}
