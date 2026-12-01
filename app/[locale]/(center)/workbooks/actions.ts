"use server";

import { revalidatePath } from "next/cache";

import type { TypeAheadResult } from "@/components/center/type-ahead-search";

import { PICK_BRANCH, requireBranchScope } from "@/lib/auth/branch-scope";
import { ctxCan, getTenantContext, type TenantContext } from "@/lib/auth/tenant";
import type { Permission } from "@/lib/auth/permissions";
import { prisma } from "@/lib/db/client";
import { scoped } from "@/lib/db/scoped";
import { studentSearchWhere } from "@/lib/db/students";
import { fullName, localName } from "@/lib/identity";
import { ROUTES } from "@/lib/routes";
import { parseActionArgs, searchArgs } from "@/lib/validation/action-args";
import { runInTransaction } from "@/lib/db/session-lifecycle";
import {
  createWorkbook,
  payWorkbookTeacher,
  recordStockMovement,
  sellWorkbook,
  updateWorkbook,
  voidWorkbookSale,
} from "@/lib/db/workbooks";
import { fieldErrorsFrom } from "@/lib/validation/form";
import {
  workbookCreateSchema,
  workbookSaleSchema,
  workbookSaleVoidSchema,
  workbookStockSchema,
  workbookTeacherPaySchema,
  workbookUpdateSchema,
  type WorkbookActionState,
} from "@/lib/validation/workbooks";

/**
 * Workbooks (Y13, D-Y13). Every action follows docs/02 §7:
 * getTenantContext() → permission → zod → the one writer
 * (`lib/db/workbooks.ts`, which re-checks the branch, the stock and the
 * money under the workbook's row lock) on one transaction with its audit
 * row → revalidate.
 *
 * - `workbook.manage`: create, edit, stock in/out, pay the teacher.
 * - `workbook.sell`: a sale and its void.
 *
 * A roll-up ("Whole Management") context is refused (`pickBranch`): a
 * workbook belongs to one branch.
 */

const FORBIDDEN: WorkbookActionState = { error: "forbidden" };

async function actionScope(permission: Permission): Promise<TenantContext | WorkbookActionState> {
  const ctx = await getTenantContext("center");
  if (requireBranchScope(ctx)) return PICK_BRANCH;
  if (!ctxCan(ctx, permission)) return FORBIDDEN;
  return ctx;
}

function isContext(value: TenantContext | WorkbookActionState): value is TenantContext {
  return "center" in value;
}

function revalidateWorkbooks(locale: string, workbookId?: string): void {
  revalidatePath(`/${locale}/workbooks`);
  if (workbookId) revalidatePath(`/${locale}/workbooks/${workbookId}`);
}

/** Field-level refusals the writers return, routed to the field they are about. */
const CONFIG_FIELD: Record<string, string> = {
  teacherNotFound: "teacherId",
  classNotFound: "classGroupId",
  invalidPrice: "price",
  invalidPercent: "shareValue",
  invalidAmount: "shareValue",
  fixedAbovePrice: "shareValue",
};

function configRefusal(error: string): WorkbookActionState {
  const field = CONFIG_FIELD[error];
  return field ? { fieldErrors: { [field]: error } } : { error };
}

export async function createWorkbookAction(
  _state: WorkbookActionState,
  formData: FormData,
): Promise<WorkbookActionState> {
  const scope = await actionScope("workbook.manage");
  if (!isContext(scope)) return scope;
  const parsed = workbookCreateSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: fieldErrorsFrom(parsed.error) };
  const { locale, ...input } = parsed.data;

  const result = await runInTransaction(prisma, (tx) =>
    createWorkbook(tx, { ...input, centerId: scope.center.id, actorUserId: scope.user.id }),
  );
  if (!result.ok) return configRefusal(result.error);
  revalidateWorkbooks(locale);
  return { status: "created", workbookId: result.workbookId };
}

export async function updateWorkbookAction(
  _state: WorkbookActionState,
  formData: FormData,
): Promise<WorkbookActionState> {
  const scope = await actionScope("workbook.manage");
  if (!isContext(scope)) return scope;
  const parsed = workbookUpdateSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: fieldErrorsFrom(parsed.error) };
  const { locale, id, ...input } = parsed.data;

  const result = await runInTransaction(prisma, (tx) =>
    updateWorkbook(tx, { ...input, workbookId: id, centerId: scope.center.id, actorUserId: scope.user.id }),
  );
  if (!result.ok) return configRefusal(result.error);
  revalidateWorkbooks(locale, id);
  return { status: "saved" };
}

export async function recordWorkbookStockAction(
  _state: WorkbookActionState,
  formData: FormData,
): Promise<WorkbookActionState> {
  const scope = await actionScope("workbook.manage");
  if (!isContext(scope)) return scope;
  const parsed = workbookStockSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: fieldErrorsFrom(parsed.error) };
  const { locale, workbookId, kind, quantity, note } = parsed.data;

  const result = await runInTransaction(prisma, (tx) =>
    recordStockMovement(tx, { centerId: scope.center.id, workbookId, kind, quantity, note, actorUserId: scope.user.id }),
  );
  if (!result.ok) {
    if (result.error === "notEnoughStock") {
      return { fieldErrors: { quantity: "notEnoughStock" }, errorValues: { onHand: result.onHand ?? 0 } };
    }
    if (result.error === "reasonRequired") return { fieldErrors: { note: "reasonRequired" } };
    if (result.error === "invalidQuantity") return { fieldErrors: { quantity: "invalidQuantity" } };
    return { error: result.error };
  }
  revalidateWorkbooks(locale, workbookId);
  return { status: "recorded" };
}

export async function sellWorkbookAction(
  _state: WorkbookActionState,
  formData: FormData,
): Promise<WorkbookActionState> {
  const scope = await actionScope("workbook.sell");
  if (!isContext(scope)) return scope;
  const parsed = workbookSaleSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: fieldErrorsFrom(parsed.error) };
  const { locale, workbookId, quantity, paymentMethodId, buyerKind, studentProfileId, buyerName, expectedUnitPrice } =
    parsed.data;

  const result = await runInTransaction(prisma, (tx) =>
    sellWorkbook(tx, {
      centerId: scope.center.id,
      workbookId,
      quantity,
      paymentMethodId,
      buyer:
        buyerKind === "student" && studentProfileId
          ? { kind: "student", studentProfileId }
          : { kind: "walkIn", name: buyerName },
      expectedUnitPrice,
      actorUserId: scope.user.id,
    }),
  );
  if (!result.ok) {
    if (result.error === "notEnoughStock") {
      return { fieldErrors: { quantity: "notEnoughStock" }, errorValues: { onHand: result.onHand ?? 0 } };
    }
    if (result.error === "invalidQuantity") return { fieldErrors: { quantity: "invalidQuantity" } };
    if (result.error === "invalidMethod") return { fieldErrors: { paymentMethodId: "invalidMethod" } };
    if (result.error === "studentNotFound") return { fieldErrors: { studentProfileId: "studentNotFound" } };
    return { error: result.error };
  }
  revalidateWorkbooks(locale, workbookId);
  return { status: "sold", saleId: result.sale.id, workbookId };
}

export async function voidWorkbookSaleAction(
  _state: WorkbookActionState,
  formData: FormData,
): Promise<WorkbookActionState> {
  const scope = await actionScope("workbook.sell");
  if (!isContext(scope)) return scope;
  const parsed = workbookSaleVoidSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: fieldErrorsFrom(parsed.error) };
  const { locale, saleId, reason } = parsed.data;

  // Rule 9: a sale older than the data window is not visible here, so it is
  // not voidable from here either.
  if (!(await scoped(scope).workbookSales.findById(saleId))) return { error: "notFound" };

  const result = await runInTransaction(prisma, (tx) =>
    voidWorkbookSale(tx, { centerId: scope.center.id, saleId, reason, actorUserId: scope.user.id }),
  );
  if (!result.ok) {
    if (result.error === "reasonRequired") return { fieldErrors: { reason: "required" } };
    return { error: result.error };
  }
  revalidateWorkbooks(locale, result.workbookId);
  return { status: "voided" };
}

export async function payWorkbookTeacherAction(
  _state: WorkbookActionState,
  formData: FormData,
): Promise<WorkbookActionState> {
  const scope = await actionScope("workbook.manage");
  if (!isContext(scope)) return scope;
  const parsed = workbookTeacherPaySchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: fieldErrorsFrom(parsed.error) };
  const { locale, workbookId, kind, amount, note } = parsed.data;

  const result = await runInTransaction(prisma, (tx) =>
    payWorkbookTeacher(tx, { centerId: scope.center.id, workbookId, kind, amount, note, actorUserId: scope.user.id }),
  );
  if (!result.ok) {
    if (result.error === "payoutExceedsOwed") {
      return { fieldErrors: { amount: "payoutExceedsOwed" }, errorValues: { owed: result.owed ?? 0 } };
    }
    if (result.error === "invalidAmount") return { fieldErrors: { amount: "invalidAmount" } };
    return { error: result.error };
  }
  revalidateWorkbooks(locale, workbookId);
  return { status: "paid" };
}

/**
 * The Sell dialog's buyer search (docs/04 §11.8): this branch's students by
 * the same rule the Students list searches with, bounded for a dropdown.
 * Re-checks `workbook.sell` itself; a pick is re-checked against the branch
 * by `sellWorkbook` under the lock.
 */
export async function searchWorkbookBuyersAction(query: string): Promise<TypeAheadResult[]> {
  const scope = await actionScope("workbook.sell");
  if (!isContext(scope)) return [];
  const args = parseActionArgs(searchArgs, [query]);
  if (!args) return [];
  const [trimmed] = args;
  if (trimmed.length < 2) return [];
  const rows = await scoped(scope).students.search({ where: studentSearchWhere(trimmed), take: 8 });
  return rows.map((row) => ({
    id: row.id,
    primary: fullName(localName(row, row.user)),
    secondary: row.studentCode,
    href: ROUTES.centerStudent(row.id),
  }));
}
