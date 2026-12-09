"use client";

import { createContext, useContext, type ReactNode } from "react";

import {
  addWorkbookCodesAction,
  checkWorkbookBuyerAction,
  createWorkbookAction,
  deleteWorkbookAction,
  payWorkbookTeacherAction,
  recordWorkbookStockAction,
  removeWorkbookCodesAction,
  searchWorkbookBuyersAction,
  sellWorkbookAction,
  sessionWorkbookLinkAction,
  updateWorkbookAction,
  voidWorkbookSaleAction,
} from "@/app/[locale]/(center)/workbooks/actions";
import type { TypeAheadResult } from "@/components/center/type-ahead-search";
import { ROUTES } from "@/lib/routes";
import type { WorkbookActionState, WorkbookKindValue } from "@/lib/validation/workbooks";

export type WorkbookFormAction = (state: WorkbookActionState, formData: FormData) => Promise<WorkbookActionState>;

/**
 * **Where the workbook dialogs post (Z8, D-Z08 item 2).** The Y13–Z7 dialogs
 * and the session's Workbooks card are one set of components for a branch
 * and for a PERSONAL workspace; this says which Server Actions they call,
 * which hidden fields every form carries (the workspace id, an assistant's
 * route teacher), and where their links go. The default is the branch's —
 * every branch screen renders exactly as before Z8.
 *
 * In a workspace (`workspace: true`) the dialogs post no teacher, no cut and
 * no payment method (the owner, the forced 0 and the hidden Cash are set on
 * the server) and validate with the workspace schemas. Display only: every
 * action re-decides on the server.
 */
export type WorkbookScope = {
  workspace: boolean;
  create: WorkbookFormAction;
  update: WorkbookFormAction;
  stock: WorkbookFormAction;
  addCodes: WorkbookFormAction;
  removeCodes: WorkbookFormAction;
  sell: WorkbookFormAction;
  voidSale: WorkbookFormAction;
  deleteProduct: WorkbookFormAction;
  payTeacher: WorkbookFormAction;
  link: WorkbookFormAction;
  checkBuyer: (workbookId: string, studentProfileId: string) => Promise<boolean | null>;
  searchBuyers: (query: string) => Promise<TypeAheadResult[]>;
  /** Hidden fields every form posts besides its own. */
  hidden: Record<string, string>;
  /** A sale's receipt, or null where this viewer has none (an assistant). */
  receiptHref: ((workbookId: string, saleId: string) => string) | null;
  /** A product's page, or null where this viewer has none (an assistant). */
  productHref: ((kind: WorkbookKindValue, workbookId: string) => string) | null;
  listHref: (kind: WorkbookKindValue) => string;
};

export const BRANCH_WORKBOOK_SCOPE: WorkbookScope = {
  workspace: false,
  create: createWorkbookAction,
  update: updateWorkbookAction,
  stock: recordWorkbookStockAction,
  addCodes: addWorkbookCodesAction,
  removeCodes: removeWorkbookCodesAction,
  sell: sellWorkbookAction,
  voidSale: voidWorkbookSaleAction,
  deleteProduct: deleteWorkbookAction,
  payTeacher: payWorkbookTeacherAction,
  link: sessionWorkbookLinkAction,
  checkBuyer: checkWorkbookBuyerAction,
  searchBuyers: searchWorkbookBuyersAction,
  hidden: {},
  receiptHref: (workbookId, saleId) => ROUTES.centerWorkbookReceipt(workbookId, saleId),
  productHref: (kind, workbookId) => (kind === "CODE" ? ROUTES.centerCode(workbookId) : ROUTES.centerWorkbook(workbookId)),
  listHref: (kind) => (kind === "CODE" ? ROUTES.centerCodes : ROUTES.centerWorkbooks),
};

const WorkbookScopeContext = createContext<WorkbookScope>(BRANCH_WORKBOOK_SCOPE);

export function WorkbookScopeProvider({ scope, children }: { scope: WorkbookScope; children: ReactNode }) {
  return <WorkbookScopeContext.Provider value={scope}>{children}</WorkbookScopeContext.Provider>;
}

export function useWorkbookScope(): WorkbookScope {
  return useContext(WorkbookScopeContext);
}

/** The scope's hidden fields, inside a form. */
export function WorkbookScopeFields() {
  const { hidden } = useWorkbookScope();
  return (
    <>
      {Object.entries(hidden).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
    </>
  );
}

/** An action a scope does not offer (never rendered there; refused if reached). */
export const NOT_OFFERED: WorkbookFormAction = async () => ({ error: "forbidden" });
