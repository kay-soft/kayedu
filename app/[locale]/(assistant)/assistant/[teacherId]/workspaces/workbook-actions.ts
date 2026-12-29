"use server";

import { getLocale } from "next-intl/server";
import { revalidatePath } from "next/cache";

import type { TypeAheadResult } from "@/components/center/type-ahead-search";
import { assistantActionScope, scopeCan, scopeWorkspace, type AssistantScope } from "@/lib/auth/assistant-context";
import { prisma } from "@/lib/db/client";
import { workspaceCorrectMethod, type WorkspaceActor } from "@/lib/db/workspace-attendance";
import {
  isWorkspaceTeacherStudent,
  searchWorkspaceBuyers,
  workspaceSellWorkbook,
  workspaceVoidWorkbookSale,
} from "@/lib/db/workspace-workbooks";
import { ROUTES } from "@/lib/routes";
import { sessionBuyers } from "@/lib/db/session-buyers";
import type { SessionBuyer } from "@/lib/session-buyers";
import {
  parseActionArgs,
  workspaceSearchArgs,
  workspaceSessionBuyersArgs,
  workspaceWorkbookBuyerArgs,
} from "@/lib/validation/action-args";
import { assistantTeacherRefSchema } from "@/lib/validation/assistants";
import { fieldErrorsFrom } from "@/lib/validation/form";
import {
  methodCorrectionState,
  workspaceMethodCorrectionSchema,
  type MethodCorrectionActionState,
} from "@/lib/validation/method-correction";
import {
  workspaceWorkbookSaleSchema,
  workspaceWorkbookSaleVoidSchema,
  type WorkbookActionState,
} from "@/lib/validation/workbooks";
import { saleRefusal } from "@/app/[locale]/(teacher)/teacher/workspaces/workbook-refusals";
import { displayName } from "@/lib/person-name";

/**
 * An assistant selling the teacher's workbooks and codes in the teacher's
 * PERSONAL workspace (Z8, D-Z08 item 4): **Sell workbook** on a session page
 * and **Void** of a sale made at a session, under `payments.workspace`.
 * The teacher comes from the posted route teacher, re-resolved with the
 * session's user (`assistantActionScope`); the workspace is accepted only
 * among the teacher's own in that scope (`scopeWorkspace`). The writer
 * (`lib/db/workspace-workbooks.ts`) then decides it all again inside its
 * transaction — the link, `assistantCan`, the teacher's capability, premium,
 * not archived, the assistant's window, a session on every sale and void —
 * and records actor = the assistant, onBehalfOf = the teacher on every audit
 * row (D-W18). Managing products (create, stock, delete, attach, Sell at) has
 * no assistant action at all. Nothing here is the boundary.
 *
 * BUG1B (D-BUG1B-4): and **Change payment method** of a sale, a payment or a
 * refund of a session they can open, resolved and decided the same way.
 */

const FORBIDDEN = { error: "forbidden" };
const NOT_FOUND = { error: "notFound" };

function actorOf(scope: AssistantScope): WorkspaceActor {
  return { actorUserId: scope.user.id, teacherUserId: scope.acting.teacherUserId };
}

function revalidateSession(locale: string, teacherId: string, workspaceId: string, sessionId: string | null): void {
  if (!sessionId) return;
  revalidatePath(`/${locale}${ROUTES.assistantWorkspaceSession(teacherId, workspaceId, sessionId)}`);
}

export async function assistantWorkspaceSellWorkbookAction(
  _state: WorkbookActionState,
  formData: FormData,
): Promise<WorkbookActionState> {
  const entries = Object.fromEntries(formData);
  const who = assistantTeacherRefSchema.safeParse(entries);
  if (!who.success) return NOT_FOUND;
  const parsed = workspaceWorkbookSaleSchema.safeParse(entries);
  if (!parsed.success) return { fieldErrors: fieldErrorsFrom(parsed.error) };
  const { teacherId } = who.data;
  const { locale, workspaceId, workbookId, quantity, buyerKind, studentProfileId, buyerName, expectedUnitPrice, sessionId, mutationId } =
    parsed.data;
  if (!sessionId) return FORBIDDEN;
  // One form, one sale (docs/10 §5.7): never sold without the form's number.
  if (!mutationId) return { error: "formOutdated" };

  const scope = await assistantActionScope(teacherId);
  if (!scope) return FORBIDDEN;
  const workspace = scopeWorkspace(scope, workspaceId);
  if (!workspace) return NOT_FOUND;
  const result = await workspaceSellWorkbook(prisma, actorOf(scope), workspace.centerId, {
    workbookId,
    quantity,
    buyer: buyerKind === "student" && studentProfileId ? { kind: "student", studentProfileId } : { kind: "walkIn", name: buyerName },
    expectedUnitPrice,
    sessionId,
    mutationId,
  });
  if (!result.ok) return saleRefusal(result);
  revalidateSession(locale, teacherId, workspace.centerId, sessionId);
  return { status: "sold", saleId: result.sale.id, workbookId };
}

export async function assistantWorkspaceVoidWorkbookSaleAction(
  _state: WorkbookActionState,
  formData: FormData,
): Promise<WorkbookActionState> {
  const entries = Object.fromEntries(formData);
  const who = assistantTeacherRefSchema.safeParse(entries);
  if (!who.success) return NOT_FOUND;
  const parsed = workspaceWorkbookSaleVoidSchema.safeParse(entries);
  if (!parsed.success) return { fieldErrors: fieldErrorsFrom(parsed.error) };
  const { teacherId } = who.data;
  const { locale, workspaceId, saleId, reason } = parsed.data;

  const scope = await assistantActionScope(teacherId);
  if (!scope) return FORBIDDEN;
  const workspace = scopeWorkspace(scope, workspaceId);
  if (!workspace) return NOT_FOUND;
  const result = await workspaceVoidWorkbookSale(prisma, actorOf(scope), workspace.centerId, { saleId, reason });
  if (!result.ok) return result.error === "reasonRequired" ? { fieldErrors: { reason: "required" } } : { error: result.error };
  revalidateSession(locale, teacherId, workspace.centerId, result.sessionId);
  return { status: "voided" };
}

/** The Sell dialog's "may this student buy it?" (D-AA8-1) — `payments.workspace` only; a boolean. */
export async function assistantWorkspaceCheckBuyerAction(
  teacherId: string,
  workspaceId: string,
  workbookId: string,
  studentProfileId: string,
  sessionId: string | null = null,
): Promise<boolean | null> {
  const args = parseActionArgs(workspaceWorkbookBuyerArgs, [workspaceId, workbookId, studentProfileId, sessionId]);
  if (!args) return null;
  const scope = await assistantActionScope(teacherId);
  if (!scope) return null;
  const workspace = scopeWorkspace(scope, args[0]);
  if (!workspace || !scopeCan(scope, "payments.workspace", workspace.centerId)) return null;
  return isWorkspaceTeacherStudent(prisma, workspace.centerId, args[1], args[2], args[3]);
}

/** The Sell dialog's buyer search — the workspace's students by name or code, never a phone. */
export async function assistantWorkspaceSearchBuyersAction(
  teacherId: string,
  workspaceId: string,
  query: string,
): Promise<TypeAheadResult[]> {
  const locale = await getLocale();
  const args = parseActionArgs(workspaceSearchArgs, [workspaceId, query]);
  if (!args || args[1].length < 2) return [];
  const scope = await assistantActionScope(teacherId);
  if (!scope) return [];
  const workspace = scopeWorkspace(scope, args[0]);
  if (!workspace || !scopeCan(scope, "payments.workspace", workspace.centerId)) return [];
  const rows = await searchWorkspaceBuyers(prisma, workspace.centerId, args[1], locale);
  return rows.map((row) => ({
    id: row.id,
    primary: displayName(row, locale),
    secondary: row.studentCode,
    href: ROUTES.assistantWorkspace(teacherId, workspace.centerId),
  }));
}

/**
 * BUG3 (D-BUG3-13) — the students of the session a sale is made at.
 * `payments.workspace` only, and only a session within the assistant's floor:
 * the ones they can sell at.
 */
export async function assistantWorkspaceSessionBuyersAction(
  teacherId: string,
  workspaceId: string,
  sessionId: string,
): Promise<SessionBuyer[]> {
  const locale = await getLocale();
  const args = parseActionArgs(workspaceSessionBuyersArgs, [workspaceId, sessionId]);
  if (!args) return [];
  const scope = await assistantActionScope(teacherId);
  if (!scope) return [];
  const workspace = scopeWorkspace(scope, args[0]);
  if (!workspace || !scopeCan(scope, "payments.workspace", workspace.centerId)) return [];
  return (await sessionBuyers(prisma, workspace.centerId, args[1], { locale, from: workspace.floor, ownNamesOnly: true })) ?? [];
}

export async function assistantWorkspaceCorrectMethodAction(
  _state: MethodCorrectionActionState,
  formData: FormData,
): Promise<MethodCorrectionActionState> {
  const entries = Object.fromEntries(formData);
  const who = assistantTeacherRefSchema.safeParse(entries);
  if (!who.success) return NOT_FOUND;
  const parsed = workspaceMethodCorrectionSchema.safeParse(entries);
  if (!parsed.success) return methodCorrectionState(parsed.error);
  const { teacherId } = who.data;
  const { locale, workspaceId, mutationId, ...correction } = parsed.data;
  if (!mutationId) return { error: "formOutdated" };

  const scope = await assistantActionScope(teacherId);
  if (!scope) return FORBIDDEN;
  const workspace = scopeWorkspace(scope, workspaceId);
  if (!workspace) return NOT_FOUND;
  const result = await workspaceCorrectMethod(prisma, actorOf(scope), workspace.centerId, { ...correction, formId: mutationId });
  // The method is on the session, its product and the teacher's Earnings.
  if (result.ok) revalidatePath(`/${locale}`, "layout");
  return methodCorrectionState(result);
}
