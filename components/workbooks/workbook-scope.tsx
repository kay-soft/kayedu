"use client";

import { createContext, useContext, type ReactNode } from "react";

import type { TypeAheadResult } from "@/components/center/type-ahead-search";
import type { SessionBuyer } from "@/lib/session-buyers";
import type { WorkbookActionState, WorkbookKindValue } from "@/lib/validation/workbooks";

export type WorkbookFormAction = (state: WorkbookActionState, formData: FormData) => Promise<WorkbookActionState>;

/**
 * **Where the workbook dialogs post (Z8, D-Z08 item 2; neutral since Z-FIX2,
 * D-Z-FIX2).** The Y13–Z7 dialogs and the session's Workbooks card are one
 * set of components for a branch, a PERSONAL workspace's owner and an
 * assistant; this says which Server Actions they call, which hidden fields
 * every form carries (the workspace id, an assistant's route teacher), and
 * where their links go.
 *
 * This module imports no Server Action and has **no default scope**: every
 * page that renders the dialogs wraps them in its own — the branch's
 * `BranchWorkbookScope` (`app/[locale]/(center)/workbooks/branch-workbook-scope.tsx`),
 * the owner's `WorkspaceWorkbookScope`, the assistant's `AssistantWorkbookScope`.
 * A dialog outside a scope throws rather than post somewhere unintended, and
 * an assistant's page never pulls in a branch action through it.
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
  /** AA8 (D-AA8-3) — "Sell at": every session of the class, or chosen sessions. */
  sellAt: WorkbookFormAction;
  sell: WorkbookFormAction;
  voidSale: WorkbookFormAction;
  deleteProduct: WorkbookFormAction;
  payTeacher: WorkbookFormAction;
  link: WorkbookFormAction;
  /** AA8 (D-AA8-1) — may this student buy it ("Students of this teacher"), at this session if any. */
  checkBuyer: (workbookId: string, studentProfileId: string, sessionId: string | null) => Promise<boolean | null>;
  searchBuyers: (query: string) => Promise<TypeAheadResult[]>;
  /** BUG3 — the students of the session the sale is made at: who attended first, then the others, by name. */
  sessionBuyers: (sessionId: string) => Promise<SessionBuyer[]>;
  /** Hidden fields every form posts besides its own. */
  hidden: Record<string, string>;
  /** A sale's receipt, or null where this viewer has none (an assistant). */
  receiptHref: ((workbookId: string, saleId: string) => string) | null;
  /** A product's page, or null where this viewer has none (an assistant). */
  productHref: ((kind: WorkbookKindValue, workbookId: string) => string) | null;
  listHref: (kind: WorkbookKindValue) => string;
};

const WorkbookScopeContext = createContext<WorkbookScope | null>(null);

export function WorkbookScopeProvider({ scope, children }: { scope: WorkbookScope; children: ReactNode }) {
  return <WorkbookScopeContext.Provider value={scope}>{children}</WorkbookScopeContext.Provider>;
}

export function useWorkbookScope(): WorkbookScope {
  const scope = useContext(WorkbookScopeContext);
  if (!scope) throw new Error("A workbook dialog was rendered outside a WorkbookScopeProvider.");
  return scope;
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
