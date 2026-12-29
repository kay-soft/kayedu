"use server";

import { getLocale } from "next-intl/server";
import { revalidatePath } from "next/cache";

import type { TypeAheadResult } from "@/components/center/type-ahead-search";
import { getCurrentUser } from "@/lib/auth/session";
import { prisma } from "@/lib/db/client";
import { resolveWorkspaceAccess } from "@/lib/db/workspaces";
import {
  isWorkspaceTeacherStudent,
  searchWorkspaceBuyers,
  workspaceCreateWorkbook,
  workspaceDeleteWorkbook,
  workspaceLinkSessionWorkbook,
  workspaceRecordStock,
  workspaceSellWorkbook,
  workspaceSetSellAt,
  workspaceUpdateWorkbook,
  workspaceVoidWorkbookSale,
} from "@/lib/db/workspace-workbooks";
import type { WorkspaceActor } from "@/lib/db/workspace-attendance";
import { ROUTES } from "@/lib/routes";
import { sessionBuyers } from "@/lib/db/session-buyers";
import type { SessionBuyer } from "@/lib/session-buyers";
import {
  parseActionArgs,
  workspaceSearchArgs,
  workspaceSessionBuyersArgs,
  workspaceWorkbookBuyerArgs,
} from "@/lib/validation/action-args";
import { fieldErrorsFrom } from "@/lib/validation/form";
import {
  SELL_AT_SESSION_FIELD,
  workspaceSessionWorkbookLinkSchema,
  workspaceWorkbookCreateSchema,
  workspaceWorkbookDeleteSchema,
  workspaceWorkbookSaleSchema,
  workspaceWorkbookSaleVoidSchema,
  workspaceWorkbookSellAtSchema,
  workspaceWorkbookStockSchema,
  workspaceWorkbookUpdateSchema,
  type WorkbookActionState,
} from "@/lib/validation/workbooks";
import { configRefusal, saleRefusal, stockRefusal } from "./workbook-refusals";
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
  // One form, one movement (UI1, docs/05 entry 82).
  if (!input.mutationId) return { error: "formOutdated" };
  const result = await workspaceRecordStock(prisma, actor, workspaceId, input);
  if (!result.ok) return stockRefusal(result);
  revalidateProducts(locale, workspaceId, input.workbookId);
  return { status: "recorded" };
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
  const { locale, workspaceId, workbookId, quantity, buyerKind, studentProfileId, buyerName, expectedUnitPrice, sessionId, mutationId } =
    parsed.data;
  // One form, one sale (docs/10 §5.7): never sold without the form's number.
  if (!mutationId) return { error: "formOutdated" };
  const result = await workspaceSellWorkbook(prisma, actor, workspaceId, {
    workbookId,
    quantity,
    buyer: buyerKind === "student" && studentProfileId ? { kind: "student", studentProfileId } : { kind: "walkIn", name: buyerName },
    expectedUnitPrice,
    sessionId,
    mutationId,
  });
  if (!result.ok) return saleRefusal(result);
  revalidateProducts(locale, workspaceId, workbookId);
  revalidateSession(locale, workspaceId, sessionId);
  return { status: "sold", saleId: result.sale.id, workbookId };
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
  const { locale, workspaceId, saleId, reason } = parsed.data;
  const result = await workspaceVoidWorkbookSale(prisma, actor, workspaceId, { saleId, reason });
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
 * AA8 (D-AA8-3) — "Sell at" on a workspace workbook's page: every session of
 * its class, or chosen sessions. The owner only (`workspace.workbooks.manage`).
 */
export async function workspaceSetSellAtAction(
  _state: WorkbookActionState,
  formData: FormData,
): Promise<WorkbookActionState> {
  const user = await getCurrentUser();
  if (!user) return FORBIDDEN;
  const actor = ownerActor(user);
  const parsed = workspaceWorkbookSellAtSchema.safeParse({
    ...Object.fromEntries(formData),
    sessionIds: [...new Set(formData.getAll(SELL_AT_SESSION_FIELD).map((value) => String(value)))],
  });
  if (!parsed.success) return { fieldErrors: fieldErrorsFrom(parsed.error) };
  const { locale, workspaceId, workbookId, sellAt, sessionIds } = parsed.data;
  const result = await workspaceSetSellAt(prisma, actor, workspaceId, { workbookId, sessionsOnly: sellAt === "sessions", sessionIds });
  if (!result.ok) {
    if (result.error === "sessionsRequired") return { fieldErrors: { sessionIds: "sessionsRequired" } };
    return { error: result.error };
  }
  revalidateProducts(locale, workspaceId, workbookId);
  revalidatePath(`/${locale}${ROUTES.teacherWorkspaceSessions(workspaceId)}`, "layout");
  return { status: "saved" };
}

/**
 * The Sell dialog's "may this student buy it?" (D-AA8-1), in the owner's
 * workspace. A boolean only; the sale re-checks under the lock.
 */
export async function workspaceCheckWorkbookBuyerAction(
  workspaceId: string,
  workbookId: string,
  studentProfileId: string,
  sessionId: string | null = null,
): Promise<boolean | null> {
  const args = parseActionArgs(workspaceWorkbookBuyerArgs, [workspaceId, workbookId, studentProfileId, sessionId]);
  if (!args) return null;
  const user = await getCurrentUser();
  if (!user) return null;
  const access = await resolveWorkspaceAccess(prisma, user.id, args[0]);
  if (!access) return null;
  return isWorkspaceTeacherStudent(prisma, access.centerId, args[1], args[2], args[3]);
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
  const rows = await searchWorkspaceBuyers(prisma, access.centerId, args[1], locale);
  return rows.map((row) => ({
    id: row.id,
    primary: displayName(row, locale),
    secondary: row.studentCode,
    href: ROUTES.teacherWorkspaceStudents(access.centerId),
  }));
}

/** BUG3 (D-BUG3-13) — the students of the session a sale is made at, in the owner's workspace. */
export async function workspaceSessionWorkbookBuyersAction(workspaceId: string, sessionId: string): Promise<SessionBuyer[]> {
  const locale = await getLocale();
  const args = parseActionArgs(workspaceSessionBuyersArgs, [workspaceId, sessionId]);
  if (!args) return [];
  const user = await getCurrentUser();
  if (!user) return [];
  const access = await resolveWorkspaceAccess(prisma, user.id, args[0]);
  if (!access) return [];
  return (await sessionBuyers(prisma, access.centerId, args[1], { locale, ownNamesOnly: true })) ?? [];
}
