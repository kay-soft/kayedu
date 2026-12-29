"use client";

import type { ReactNode } from "react";

import {
  checkWorkbookBuyerAction,
  createWorkbookAction,
  deleteWorkbookAction,
  payWorkbookTeacherAction,
  recordWorkbookStockAction,
  searchWorkbookBuyersAction,
  sellWorkbookAction,
  sessionWorkbookBuyersAction,
  sessionWorkbookLinkAction,
  setWorkbookSellAtAction,
  updateWorkbookAction,
  voidWorkbookSaleAction,
} from "@/app/[locale]/(center)/workbooks/actions";
import { WorkbookScopeProvider, type WorkbookScope } from "@/components/workbooks/workbook-scope";
import { ROUTES } from "@/lib/routes";

/**
 * The branch's workbook scope (Y13–Z7; Z-FIX2, D-Z-FIX2): the branch's own
 * workbook actions and routes — what the dialogs posted to by default before
 * the scope moved to `components/workbooks/`. Each branch page that renders
 * the dialogs (Workbooks, Codes, a product's page, a session's page) wraps
 * its content in `BranchWorkbookScope`; every action re-decides on the
 * server exactly as before.
 */
const BRANCH_WORKBOOK_SCOPE: WorkbookScope = {
  workspace: false,
  create: createWorkbookAction,
  update: updateWorkbookAction,
  stock: recordWorkbookStockAction,
  sellAt: setWorkbookSellAtAction,
  sell: sellWorkbookAction,
  voidSale: voidWorkbookSaleAction,
  deleteProduct: deleteWorkbookAction,
  payTeacher: payWorkbookTeacherAction,
  link: sessionWorkbookLinkAction,
  checkBuyer: checkWorkbookBuyerAction,
  searchBuyers: searchWorkbookBuyersAction,
  sessionBuyers: sessionWorkbookBuyersAction,
  hidden: {},
  receiptHref: (workbookId, saleId) => ROUTES.centerWorkbookReceipt(workbookId, saleId),
  productHref: (kind, workbookId) => (kind === "CODE" ? ROUTES.centerCode(workbookId) : ROUTES.centerWorkbook(workbookId)),
  listHref: (kind) => (kind === "CODE" ? ROUTES.centerCodes : ROUTES.centerWorkbooks),
};

export function BranchWorkbookScope({ children }: { children: ReactNode }) {
  return <WorkbookScopeProvider scope={BRANCH_WORKBOOK_SCOPE}>{children}</WorkbookScopeProvider>;
}
