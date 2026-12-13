import { BranchWorkbookScope } from "@/app/[locale]/(center)/workbooks/branch-workbook-scope";
import { WorkbookDetailView } from "@/app/[locale]/(center)/workbooks/workbook-detail-view";
import { PickBranchScreen } from "@/components/shell/pick-branch-screen";
import { requireBranchScope } from "@/lib/auth/branch-scope";
import { getTenantContext, requirePermission } from "@/lib/auth/tenant";

/**
 * **One workbook (Y13, D-Y13 item 3; docs/04 §11.44).** `workbook.view`; the
 * page itself is `WorkbookDetailView` (Z7: shared with a codes product —
 * a codes product opened here is redirected to `/codes/[id]`).
 */
export default async function WorkbookPage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await getTenantContext("center");
  if (requireBranchScope(ctx)) return <PickBranchScreen ctx={ctx} />;
  await requirePermission(ctx, "workbook.view");
  const { id } = await params;
  return (
    <BranchWorkbookScope>
      <WorkbookDetailView ctx={ctx} kind="WORKBOOK" id={id} />
    </BranchWorkbookScope>
  );
}
