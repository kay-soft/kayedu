"use client";

import { useMemo, type ReactNode } from "react";

import { WorkbookScopeProvider, type WorkbookScope } from "@/app/[locale]/(center)/workbooks/workbook-scope";
import {
  workspaceAddCodesAction,
  workspaceCheckWorkbookBuyerAction,
  workspaceCreateWorkbookAction,
  workspaceDeleteWorkbookAction,
  workspaceRecordStockAction,
  workspaceRemoveCodesAction,
  workspaceSearchWorkbookBuyersAction,
  workspaceSellWorkbookAction,
  workspaceSessionWorkbookLinkAction,
  workspaceUpdateWorkbookAction,
  workspaceVoidWorkbookSaleAction,
} from "@/app/[locale]/(teacher)/teacher/workspaces/workbook-actions";
import { ROUTES } from "@/lib/routes";

/**
 * The workbook dialogs inside the owner's PERSONAL workspace (Z8, D-Z08
 * item 2): the teacher's workspace actions, the workspace id on every form,
 * and the workspace's own routes. No "Pay the teacher" — a workspace pays
 * nobody (D-Z08 item 1).
 */
export function WorkspaceWorkbookScope({ workspaceId, children }: { workspaceId: string; children: ReactNode }) {
  const scope = useMemo<WorkbookScope>(
    () => ({
      workspace: true,
      create: workspaceCreateWorkbookAction,
      update: workspaceUpdateWorkbookAction,
      stock: workspaceRecordStockAction,
      addCodes: workspaceAddCodesAction,
      removeCodes: workspaceRemoveCodesAction,
      sell: workspaceSellWorkbookAction,
      voidSale: workspaceVoidWorkbookSaleAction,
      deleteProduct: workspaceDeleteWorkbookAction,
      payTeacher: async () => ({ error: "workspaceNotSettled" }),
      link: workspaceSessionWorkbookLinkAction,
      checkBuyer: (workbookId, studentProfileId) => workspaceCheckWorkbookBuyerAction(workspaceId, workbookId, studentProfileId),
      searchBuyers: (query) => workspaceSearchWorkbookBuyersAction(workspaceId, query),
      hidden: { workspaceId },
      receiptHref: (workbookId, saleId) => ROUTES.teacherWorkspaceWorkbookReceipt(workspaceId, workbookId, saleId),
      productHref: (kind, workbookId) =>
        kind === "CODE" ? ROUTES.teacherWorkspaceCode(workspaceId, workbookId) : ROUTES.teacherWorkspaceWorkbook(workspaceId, workbookId),
      listHref: (kind) => (kind === "CODE" ? ROUTES.teacherWorkspaceCodes(workspaceId) : ROUTES.teacherWorkspaceWorkbooks(workspaceId)),
    }),
    [workspaceId],
  );
  return <WorkbookScopeProvider scope={scope}>{children}</WorkbookScopeProvider>;
}
