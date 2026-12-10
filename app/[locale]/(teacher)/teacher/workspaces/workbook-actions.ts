"use server";

import { getLocale } from "next-intl/server";
import { revalidatePath } from "next/cache";

import type { TypeAheadResult } from "@/components/center/type-ahead-search";
import { getCurrentUser } from "@/lib/auth/session";
import { prisma } from "@/lib/db/client";
import { resolveWorkspaceAccess } from "@/lib/db/workspaces";
import {
  isWorkspaceClassBuyer,
  searchWorkspaceBuyers,
  workspaceAddCodes,
  workspaceCreateWorkbook,
  workspaceDeleteWorkbook,
  workspaceLinkSessionWorkbook,
  workspaceRecordStock,
  workspaceRemoveCodes,
  workspaceSellWorkbook,
  workspaceUpdateWorkbook,
  workspaceVoidWorkbookSale,
} from "@/lib/db/workspace-workbooks";
import type { WorkspaceActor } from "@/lib/db/workspace-attendance";
import { ROUTES } from "@/lib/routes";
import { parseActionArgs, workspaceSearchArgs, workspaceWorkbookBuyerArgs } from "@/lib/validation/action-args";
import { fieldErrorsFrom } from "@/lib/validation/form";
import { parseCodeBatch } from "@/lib/workbook-codes";
import {
  CODE_ID_FIELD,
  workspaceSessionWorkbookLinkSchema,
  workspaceWorkbookCodesAddSchema,
  workspaceWorkbookCodesRemoveSchema,
  workspaceWorkbookCreateSchema,
  workspaceWorkbookDeleteSchema,
  workspaceWorkbookSaleSchema,
  workspaceWorkbookSaleVoidSchema,
  workspaceWorkbookStockSchema,
  workspaceWorkbookUpdateSchema,
  type WorkbookActionState,
} from "@/lib/validation/workbooks";
import { codeLineValues, configRefusal, saleRefusal, stockRefusal } from "./workbook-refusals";
import { displayName } from "@/lib/person-name";

/**
 * Teacher → Workspaces → Workbooks and Codes, and a session's workbooks (Z8,
 * D-Z08). Every action takes the actor from the session — never a posted
 * user — as both actor and teacher, and hands the posted workspace id to
 * `lib/db/workspace-workbooks.ts`, which re-resolves it for that owner inside
 * the write's transaction, decides `workspaceCan`
 * (`workspace.workbooks.manage`, or `workspace.payments.manage` for a sale
 * and its void), adds premium and "not archived", and calls the unchanged
 * workbook writers with the forced 0 cut, the owner as teacher and the hidden
 * Cash. No cut, teacher or method is ever posted. Nothing here is the boundary.
 */

const FORBIDDEN: WorkbookActionState = { error: "forbidden" };

// The signed-in user (each action resolves it itself, SEC-44) as both actor and teacher.
function ownerActor(user: { id: string }): WorkspaceActor {
  return { actorUserId: user.id, teacherUserId: user.id };
}

function revalidateProducts(locale: string, workspaceId: string, workbookId?: string): void {
  revalidatePath(`/${locale}${ROUTES.teacherWorkspaceWorkbooks(workspaceId)}`);
  revalidatePath(`/${locale}${ROUTES.teacherWorkspaceCodes(workspaceId)}`);
  if (workbookId) {
    revalidatePath(`/${locale}${ROUTES.teacherWorkspaceWorkbook(workspaceId, workbookId)}`);
    revalidatePath(`/${locale}${ROUTES.teacherWorkspaceCode(workspaceId, workbookId)}`);
  }
}

function revalidateSession(locale: string, workspaceId: string, sessionId: string | null | undefined): void {
  if (!sessionId) return;
  revalidatePath(`/${locale}${ROUTES.teacherWorkspaceSession(workspaceId, sessionId)}`);
}

export async function workspaceCreateWorkbookAction(
  _state: WorkbookActionState,
  formData: FormData,
): Promise<WorkbookActionState> {
  const user = await getCurrentUser();
  if (!user) return FORBIDDEN;
  const actor = ownerActor(user);
  const parsed = workspaceWorkbookCreateSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: fieldErrorsFrom(parsed.error) };
  const { locale, workspaceId, ...input } = parsed.data;
  const result = await workspaceCreateWorkbook(prisma, actor, workspaceId, input);
  if (!result.ok) return configRefusal(result.error);
  revalidateProducts(locale, workspaceId);
  return { status: "created", workbookId: result.workbookId };
}

export async function workspaceUpdateWorkbookAction(
  _state: WorkbookActionState,
  formData: FormData,
): Promise<WorkbookActionState> {
  const user = await getCurrentUser();
  if (!user) return FORBIDDEN;
  const actor = ownerActor(user);
  const parsed = workspaceWorkbookUpdateSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: fieldErrorsFrom(parsed.error) };
  const { locale, workspaceId, id, ...input } = parsed.data;
  const result = await workspaceUpdateWorkbook(prisma, actor, workspaceId, { ...input, workbookId: id });
  if (!result.ok) return configRefusal(result.error);
  revalidateProducts(locale, workspaceId, id);
  return { status: "saved" };
}

export async function workspaceRecordStockAction(
  _state: WorkbookActionState,
  formData: FormData,
): Promise<WorkbookActionState> {
  const user = await getCurrentUser();
  if (!user) return FORBIDDEN;
  const actor = ownerActor(user);
  const parsed = workspaceWorkbookStockSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: fieldErrorsFrom(parsed.error) };
  const { locale, workspaceId, ...input } = parsed.data;
  const result = await workspaceRecordStock(prisma, actor, workspaceId, input);
  if (!result.ok) return stockRefusal(result);
  revalidateProducts(locale, workspaceId, input.workbookId);
  return { status: "recorded" };
}

export async function workspaceAddCodesAction(
  _state: WorkbookActionState,
  formData: FormData,
): Promise<WorkbookActionState> {
  const user = await getCurrentUser();
  if (!user) return FORBIDDEN;
  const actor = ownerActor(user);
  const parsed = workspaceWorkbookCodesAddSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: fieldErrorsFrom(parsed.error) };
  const { locale, workspaceId, workbookId, codes: text, note, restock } = parsed.data;
  const batch = parseCodeBatch(text);
  if (!batch.ok) {
    if (batch.error === "codesRequired") return { fieldErrors: { codes: "codesRequired" } };
    if (batch.error === "tooManyCodes") return { fieldErrors: { codes: "tooManyCodes" }, errorValues: { count: batch.count } };
    return { fieldErrors: { codes: "badCodeLines" }, errorValues: codeLineValues(batch) };
  }
  const result = await workspaceAddCodes(prisma, actor, workspaceId, { workbookId, codes: batch.codes, note, restock });
  if (!result.ok) return stockRefusal(result);
  revalidateProducts(locale, workspaceId, workbookId);
  return { status: "recorded", codeCount: batch.codes.length };
}

export async function workspaceRemoveCodesAction(
  _state: WorkbookActionState,
  formData: FormData,
): Promise<WorkbookActionState> {
  const user = await getCurrentUser();
  if (!user) return FORBIDDEN;
  const actor = ownerActor(user);
  const parsed = workspaceWorkbookCodesRemoveSchema.safeParse({
    ...Object.fromEntries(formData),
    codeIds: [...new Set(formData.getAll(CODE_ID_FIELD).map((value) => String(value)))],
  });
  if (!parsed.success) return { fieldErrors: fieldErrorsFrom(parsed.error) };
  const { locale, workspaceId, ...input } = parsed.data;
  const result = await workspaceRemoveCodes(prisma, actor, workspaceId, input);
  if (!result.ok) return stockRefusal(result);
  revalidateProducts(locale, workspaceId, input.workbookId);
  return { status: "recorded", codeCount: input.codeIds.length };
}

export async function workspaceSellWorkbookAction(
  _state: WorkbookActionState,
  formData: FormData,
): Promise<WorkbookActionState> {
  const user = await getCurrentUser();
  if (!user) return FORBIDDEN;
  const actor = ownerActor(user);
  const parsed = workspaceWorkbookSaleSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: fieldErrorsFrom(parsed.error) };
  const { locale, workspaceId, workbookId, quantity, buyerKind, studentProfileId, buyerName, expectedUnitPrice, sessionId, outsideBuyerConfirmed } =
    parsed.data;
  const result = await workspaceSellWorkbook(prisma, actor, workspaceId, {
    workbookId,
    quantity,
    buyer: buyerKind === "student" && studentProfileId ? { kind: "student", studentProfileId } : { kind: "walkIn", name: buyerName },
    expectedUnitPrice,
    sessionId,
    outsideBuyerConfirmed,
  });
  if (!result.ok) return saleRefusal(result);
  revalidateProducts(locale, workspaceId, workbookId);
  revalidateSession(locale, workspaceId, sessionId);
  // Z7: the codes go back to the seller once, for the done screen.
  return { status: "sold", saleId: result.sale.id, workbookId, ...(result.codes.length > 0 ? { codes: result.codes } : {}) };
}

export async function workspaceVoidWorkbookSaleAction(
  _state: WorkbookActionState,
  formData: FormData,
): Promise<WorkbookActionState> {
  const user = await getCurrentUser();
  if (!user) return FORBIDDEN;
  const actor = ownerActor(user);
  const parsed = workspaceWorkbookSaleVoidSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: fieldErrorsFrom(parsed.error) };
  const { locale, workspaceId, saleId, reason, codesUsed } = parsed.data;
  const result = await workspaceVoidWorkbookSale(prisma, actor, workspaceId, { saleId, reason, codesUsed });
  if (!result.ok) return result.error === "reasonRequired" ? { fieldErrors: { reason: "required" } } : { error: result.error };
  revalidateProducts(locale, workspaceId, result.workbookId);
  revalidateSession(locale, workspaceId, result.sessionId);
  return { status: "voided" };
}

export async function workspaceDeleteWorkbookAction(
  _state: WorkbookActionState,
  formData: FormData,
): Promise<WorkbookActionState> {
  const user = await getCurrentUser();
  if (!user) return FORBIDDEN;
  const actor = ownerActor(user);
  const parsed = workspaceWorkbookDeleteSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: fieldErrorsFrom(parsed.error) };
  const { locale, workspaceId, workbookId } = parsed.data;
  const result = await workspaceDeleteWorkbook(prisma, actor, workspaceId, { workbookId });
  if (!result.ok) {
    return { error: result.error, errorValues: "onHand" in result ? { onHand: result.onHand ?? 0 } : undefined };
  }
  revalidateProducts(locale, workspaceId, workbookId);
  return { status: "deleted", workbookId };
}

export async function workspaceSessionWorkbookLinkAction(
  _state: WorkbookActionState,
  formData: FormData,
): Promise<WorkbookActionState> {
  const user = await getCurrentUser();
  if (!user) return FORBIDDEN;
  const actor = ownerActor(user);
  const parsed = workspaceSessionWorkbookLinkSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: fieldErrorsFrom(parsed.error) };
  const { locale, workspaceId, sessionId, workbookId, intent } = parsed.data;
  const result = await workspaceLinkSessionWorkbook(prisma, actor, workspaceId, { sessionId, workbookId, intent });
  if (!result.ok) return { error: result.error };
  revalidateSession(locale, workspaceId, sessionId);
  return { status: intent === "attach" ? "attached" : "detached" };
}

/**
 * The Sell dialog's "is this one of the class's students?" (D-Z06 item 4), in
 * the owner's workspace. A boolean only; the sale re-checks under the lock.
 */
export async function workspaceCheckWorkbookBuyerAction(
  workspaceId: string,
  workbookId: string,
  studentProfileId: string,
): Promise<boolean | null> {
  const args = parseActionArgs(workspaceWorkbookBuyerArgs, [workspaceId, workbookId, studentProfileId]);
  if (!args) return null;
  const user = await getCurrentUser();
  if (!user) return null;
  const access = await resolveWorkspaceAccess(prisma, user.id, args[0]);
  if (!access) return null;
  return isWorkspaceClassBuyer(prisma, access.centerId, args[1], args[2]);
}

/** The Sell dialog's buyer search: the owner's workspace students by name or code (never a phone). */
export async function workspaceSearchWorkbookBuyersAction(workspaceId: string, query: string): Promise<TypeAheadResult[]> {
  const locale = await getLocale();
  const args = parseActionArgs(workspaceSearchArgs, [workspaceId, query]);
  if (!args || args[1].length < 2) return [];
  const user = await getCurrentUser();
  if (!user) return [];
  const access = await resolveWorkspaceAccess(prisma, user.id, args[0]);
  if (!access) return [];
  const rows = await searchWorkspaceBuyers(prisma, access.centerId, args[1]);
  return rows.map((row) => ({
    id: row.id,
    primary: displayName(row, locale),
    secondary: row.studentCode,
    href: ROUTES.teacherWorkspaceStudents(access.centerId),
  }));
}
