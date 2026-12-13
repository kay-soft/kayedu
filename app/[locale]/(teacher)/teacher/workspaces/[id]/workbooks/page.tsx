import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { WorkbookListView } from "@/app/[locale]/(center)/workbooks/workbook-list-view";
import { WorkspaceWorkbookScope } from "@/components/teacher/workspaces/workspace-workbook-scope";
import { getWorkspaceContext, workspaceOffersWrites } from "@/lib/auth/workspace-context";
import { workspaceCan } from "@/lib/db/workspaces";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Workbooks");
  return { title: t("title") };
}

/**
 * A workspace's **Workbooks** (Z8, D-Z08 item 2; docs/04 §11.37): the owner's
 * own workbooks, the branch list's view (`WorkbookListView`) in its workspace
 * mode — no teacher, no cut, no position — under the workspace's context
 * (`getWorkspaceContext`, the owner only; anyone else is not-found). New
 * workbook only while the workspace takes writes (premium, not archived) and
 * the owner holds `workspace.workbooks.manage`; the server decides anyway.
 * Never listed at a branch (CLAUDE.md rule 13): it reads this workspace's
 * `centerId` only.
 */
export default async function WorkspaceWorkbooksPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const { id } = await params;
  const ctx = await getWorkspaceContext(id);
  if (!ctx) notFound();
  const writable = workspaceOffersWrites(ctx) && workspaceCan(ctx, "workspace.workbooks.manage");
  return (
    <WorkspaceWorkbookScope workspaceId={ctx.center.id}>
      <WorkbookListView ctx={ctx} kind="WORKBOOK" rawParams={await searchParams} workspace={{ id: ctx.center.id, writable }} />
    </WorkspaceWorkbookScope>
  );
}
