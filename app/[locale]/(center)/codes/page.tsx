import { BranchWorkbookScope } from "@/app/[locale]/(center)/workbooks/branch-workbook-scope";
import { WorkbookListView } from "@/app/[locale]/(center)/workbooks/workbook-list-view";
import { PickBranchScreen } from "@/components/shell/pick-branch-screen";
import { requireBranchScope } from "@/lib/auth/branch-scope";
import { getTenantContext, requirePermission } from "@/lib/auth/tenant";

/**
 * **Codes (Z7, D-Z07 item 5; docs/04 §11.54).** The branch's codes products —
 * access codes for a teacher's online sessions, sold one code per copy on the
 * workbook ledger. `workbook.view` (no new matrix action, D-Z07 item 6); the
 * list is Workbooks' own (`WorkbookListView`, CODE kind only). No code is
 * shown on the list.
 */
export default async function CodesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const ctx = await getTenantContext("center");
  if (requireBranchScope(ctx)) return <PickBranchScreen ctx={ctx} />;
  await requirePermission(ctx, "workbook.view");
  return (
    <BranchWorkbookScope>
      <WorkbookListView ctx={ctx} kind="CODE" rawParams={await searchParams} />
    </BranchWorkbookScope>
  );
}
