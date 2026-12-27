"use client";

import { useMemo, type ReactNode } from "react";

import {
  assistantWorkspaceCheckBuyerAction,
  assistantWorkspaceSearchBuyersAction,
  assistantWorkspaceSellWorkbookAction,
  assistantWorkspaceSessionBuyersAction,
  assistantWorkspaceVoidWorkbookSaleAction,
} from "@/app/[locale]/(assistant)/assistant/[teacherId]/workspaces/workbook-actions";
import { NOT_OFFERED, WorkbookScopeProvider, type WorkbookScope } from "@/components/workbooks/workbook-scope";
import { ROUTES } from "@/lib/routes";

/**
 * The workbook dialogs on an assistant's workspace session page (Z8, D-Z08
 * item 4): **Sell workbook** and **Void** only (`payments.workspace`), posting
 * the route teacher and the workspace id. Managing products is the teacher's
 * alone, so every other action is `NOT_OFFERED`; an assistant has no product
 * page and no receipt page, so neither is linked.
 */
export function AssistantWorkbookScope({
  teacherId,
  workspaceId,
  children,
}: {
  teacherId: string;
  workspaceId: string;
  children: ReactNode;
}) {
  const scope = useMemo<WorkbookScope>(
    () => ({
      workspace: true,
      create: NOT_OFFERED,
      update: NOT_OFFERED,
      stock: NOT_OFFERED,
      sellAt: NOT_OFFERED,
      sell: assistantWorkspaceSellWorkbookAction,
      voidSale: assistantWorkspaceVoidWorkbookSaleAction,
      deleteProduct: NOT_OFFERED,
      payTeacher: NOT_OFFERED,
      link: NOT_OFFERED,
      checkBuyer: (workbookId, studentProfileId, sessionId) =>
        assistantWorkspaceCheckBuyerAction(teacherId, workspaceId, workbookId, studentProfileId, sessionId),
      searchBuyers: (query) => assistantWorkspaceSearchBuyersAction(teacherId, workspaceId, query),
      sessionBuyers: (sessionId) => assistantWorkspaceSessionBuyersAction(teacherId, workspaceId, sessionId),
      hidden: { workspaceId, teacherId },
      receiptHref: null,
      productHref: null,
      listHref: () => ROUTES.assistantWorkspaceSessions(teacherId, workspaceId),
    }),
    [teacherId, workspaceId],
  );
  return <WorkbookScopeProvider scope={scope}>{children}</WorkbookScopeProvider>;
}
