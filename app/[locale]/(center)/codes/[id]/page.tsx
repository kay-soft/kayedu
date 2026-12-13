import { BranchWorkbookScope } from "@/app/[locale]/(center)/workbooks/branch-workbook-scope";
import { WorkbookDetailView } from "@/app/[locale]/(center)/workbooks/workbook-detail-view";
import { PickBranchScreen } from "@/components/shell/pick-branch-screen";
import { requireBranchScope } from "@/lib/auth/branch-scope";
import { getTenantContext, requirePermission } from "@/lib/auth/tenant";

/**
 * **One codes product (Z7, D-Z07; docs/04 §11.54).** `workbook.view` (no new
 * matrix action, D-Z07 item 6); the page is Workbooks' own
 * (`WorkbookDetailView`) with Add codes, the codes in stock and each sale's
 * codes. A workbook opened here is redirected to `/workbooks/[id]`.
 */
export default async function CodePage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await getTenantContext("center");
  if (requireBranchScope(ctx)) return <PickBranchScreen ctx={ctx} />;
  await requirePermission(ctx, "workbook.view");
  const { id } = await params;
  return (
    <BranchWorkbookScope>
      <WorkbookDetailView ctx={ctx} kind="CODE" id={id} />
    </BranchWorkbookScope>
  );
}
