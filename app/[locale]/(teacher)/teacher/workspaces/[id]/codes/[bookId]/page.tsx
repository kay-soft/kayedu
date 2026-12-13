import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { WorkbookDetailView } from "@/app/[locale]/(center)/workbooks/workbook-detail-view";
import { WorkspaceWorkbookScope } from "@/components/teacher/workspaces/workspace-workbook-scope";
import { getWorkspaceContext, workspaceOffersWrites } from "@/lib/auth/workspace-context";
import { workspaceCan } from "@/lib/db/workspaces";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Codes");
  return { title: t("title") };
}

/**
 * One codes product in a workspace (Z8, D-Z08 items 1–2): the branch page's view
 * (`WorkbookDetailView`) in its workspace mode — stock, sales and Settlement,
 * which reads Settled (the teacher keeps every sale). Writes while the
 * workspace takes them (premium, not archived), read-only otherwise. The
 * owner only (`getWorkspaceContext`); a workbook opened here is
 * redirected to the workspace's Workbooks.
 */
export default async function WorkspaceCodePage({ params }: { params: Promise<{ id: string; bookId: string }> }) {
  const { id, bookId } = await params;
  const ctx = await getWorkspaceContext(id);
  if (!ctx) notFound();
  const writable = workspaceOffersWrites(ctx) && workspaceCan(ctx, "workspace.workbooks.manage");
  return (
    <WorkspaceWorkbookScope workspaceId={ctx.center.id}>
      <WorkbookDetailView ctx={ctx} kind="CODE" id={bookId} workspace={{ id: ctx.center.id, writable }} />
    </WorkspaceWorkbookScope>
  );
}
