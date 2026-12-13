import { BranchWorkbookScope } from "@/app/[locale]/(center)/workbooks/branch-workbook-scope";
import { WorkbookListView } from "@/app/[locale]/(center)/workbooks/workbook-list-view";
import { PickBranchScreen } from "@/components/shell/pick-branch-screen";
import { requireBranchScope } from "@/lib/auth/branch-scope";
import { getTenantContext, requirePermission } from "@/lib/auth/tenant";

/**
 * **Workbooks (Y13, D-Y13 item 3; docs/04 §11.44).** The branch's workbooks
 * — `workbook.view`; the list itself is `WorkbookListView` (Z7: shared with
 * Codes, this page lists the WORKBOOK kind only).
 */
export default async function WorkbooksPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const ctx = await getTenantContext("center");
  if (requireBranchScope(ctx)) return <PickBranchScreen ctx={ctx} />;
  await requirePermission(ctx, "workbook.view");
  return (
    <BranchWorkbookScope>
      <WorkbookListView ctx={ctx} kind="WORKBOOK" rawParams={await searchParams} />
    </BranchWorkbookScope>
  );
}
