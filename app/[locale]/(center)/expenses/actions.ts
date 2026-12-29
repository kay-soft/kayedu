"use server";

import { Prisma } from "@prisma/client";
import { revalidatePath } from "next/cache";

import { PICK_BRANCH, isPickBranch, requireBranchScope, type PickBranch } from "@/lib/auth/branch-scope";
import { ctxCan, getTenantContext, type TenantContext } from "@/lib/auth/tenant";
import { SUPPORT_READ_ONLY_MONEY, moneyReadOnly } from "@/lib/auth/support";
import { writeAuditLog } from "@/lib/db/audit";
import { prisma } from "@/lib/db/client";
import { scoped, scopedIgnoringVisibilityWindow, type ScopedDb } from "@/lib/db/scoped";
import { earlierExpense, recordExpense } from "@/lib/db/expenses";
import { expenseDateError } from "@/lib/db/visibility";
import { fieldErrorsFrom, type ActionState } from "@/lib/validation/form";
import {
  expenseCategoryDeleteSchema,
  expenseCategorySchema,
  expenseCategoryToggleSchema,
  expenseCategoryUpdateSchema,
  expenseCreateSchema,
  expenseVoidSchema,
} from "@/lib/validation/analytics";
import { nameClashes } from "@/lib/like";
import { runInTransaction } from "@/lib/db/session-lifecycle";

/**
 * Expenses (M6, spec §4.1 item 6): category CRUD + append-and-audit expense
 * entries. Every action follows docs/02 §7: getTenantContext() → permission
 * check → zod → scoped write → audit → revalidate. `expense.manage` is
 * OWNER/MANAGER only (lib/auth/permissions.ts) — a receptionist has no path
 * to this module at all, matching the profit-denial pattern (spec §3).
 *
 * SEC-2b (D-24, SEC-51): an expense may be **backdated within the centre's
 * visibility window** (never into a closed-off month the centre can no longer
 * see, never into the future), and is **voided — never deleted** — with who,
 * when and why kept on the row. Category create/rename/toggle/delete are
 * audited like every other money-adjacent change. Audit rows carry ids and
 * amounts only (D-20); the note and the void reason stay on the row.
 */

const FORBIDDEN: ActionState = { error: "forbidden" };
const NOT_FOUND: ActionState = { error: "notFound" };

type Scope = { ctx: TenantContext; db: ScopedDb };

async function editorScope(): Promise<Scope | PickBranch | null> {
  const ctx = await getTenantContext("center");
  if (requireBranchScope(ctx)) return PICK_BRANCH;
  if (!ctxCan(ctx, "expense.manage")) return null;
  return { ctx, db: scoped(ctx) };
}

function revalidateExpenses(locale: string): void {
  revalidatePath(`/${locale}/expenses`);
}

/** Which of the two names another category here already has, as field errors — null when neither (AA1). */
async function namesTaken(
  db: ScopedDb,
  names: { nameEn: string; nameAr: string },
  exceptId?: string,
): Promise<Record<string, string> | null> {
  // SEC-61: compared by the one name key, never with an (I)LIKE.
  const others = await db.expenseCategories.list(exceptId ? { NOT: { id: exceptId } } : undefined);
  const errors: Record<string, string> = {};
  if (nameClashes(names.nameEn, others.map((row) => ({ name: row.nameEn ?? row.name })))) errors.nameEn = "duplicateName";
  if (nameClashes(names.nameAr, others.map((row) => ({ name: row.nameAr ?? row.name })))) errors.nameAr = "duplicateName";
  return Object.keys(errors).length > 0 ? errors : null;
}

// ── Expense categories ──────────────────────────────────────────────────────

export async function createExpenseCategoryAction(
  _state: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const scope = await editorScope();
  if (isPickBranch(scope)) return scope;
  if (!scope) return FORBIDDEN;

  const parsed = expenseCategorySchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: fieldErrorsFrom(parsed.error) };

  const { nameEn, nameAr, locale } = parsed.data;
  const taken = await namesTaken(scope.db, { nameEn, nameAr });
  if (taken) return { fieldErrors: taken };

  // `name` is deprecated (AA1) and still written, with the English name.
  const category = await scope.db.expenseCategories.create({ name: nameEn, nameEn, nameAr });
  await writeAuditLog({
    centerId: scope.ctx.center.id,
    actorUserId: scope.ctx.user.id,
    action: "expenseCategory.create",
    entityType: "ExpenseCategory",
    entityId: category.id,
    after: { active: true },
  });
  revalidateExpenses(locale);
  return { status: "created" };
}

export async function updateExpenseCategoryAction(
  _state: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const scope = await editorScope();
  if (isPickBranch(scope)) return scope;
  if (!scope) return FORBIDDEN;

  const parsed = expenseCategoryUpdateSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: fieldErrorsFrom(parsed.error) };

  const { id, nameEn, nameAr, locale } = parsed.data;
  if (!(await scope.db.expenseCategories.findById(id))) return NOT_FOUND;
  const taken = await namesTaken(scope.db, { nameEn, nameAr }, id);
  if (taken) return { fieldErrors: taken };

  await scope.db.expenseCategories.update(id, { name: nameEn, nameEn, nameAr });
  await writeAuditLog({
    centerId: scope.ctx.center.id,
    actorUserId: scope.ctx.user.id,
    action: "expenseCategory.rename",
    entityType: "ExpenseCategory",
    entityId: id,
  });
  revalidateExpenses(locale);
  return { status: "saved" };
}

export async function toggleExpenseCategoryAction(
  _state: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const scope = await editorScope();
  if (isPickBranch(scope)) return scope;
  if (!scope) return FORBIDDEN;

  const parsed = expenseCategoryToggleSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return NOT_FOUND;

  const row = await scope.db.expenseCategories.findById(parsed.data.id);
  if (!row) return NOT_FOUND;

  await scope.db.expenseCategories.update(row.id, { active: parsed.data.active });
  await writeAuditLog({
    centerId: scope.ctx.center.id,
    actorUserId: scope.ctx.user.id,
    action: parsed.data.active ? "expenseCategory.activate" : "expenseCategory.deactivate",
    entityType: "ExpenseCategory",
    entityId: row.id,
    before: { active: row.active },
    after: { active: parsed.data.active },
  });
  revalidateExpenses(parsed.data.locale);
  return { status: "saved" };
}

export async function deleteExpenseCategoryAction(
  _state: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const scope = await editorScope();
  if (isPickBranch(scope)) return scope;
  if (!scope) return FORBIDDEN;

  const parsed = expenseCategoryDeleteSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return NOT_FOUND;

  const row = await scope.db.expenseCategories.findById(parsed.data.id);
  if (!row) return NOT_FOUND;

  // A voided expense still references its category — it is a record, so the
  // category stays (deactivate it instead).
  // However old the expense (SEC-62's "integrity" opt-out).
  const inUse = await scopedIgnoringVisibilityWindow(scope.ctx, "integrity").expenses.count({ categoryId: row.id });
  if (inUse > 0) return { error: "inUse" };

  try {
    await scope.db.expenseCategories.remove(row.id);
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2003") {
      return { error: "inUse" };
    }
    throw error;
  }
  await writeAuditLog({
    centerId: scope.ctx.center.id,
    actorUserId: scope.ctx.user.id,
    action: "expenseCategory.delete",
    entityType: "ExpenseCategory",
    entityId: row.id,
    before: { active: row.active },
  });

  revalidateExpenses(parsed.data.locale);
  return { status: "deleted" };
}

// ── Expenses ─────────────────────────────────────────────────────────────

export async function createExpenseAction(
  _state: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const scope = await editorScope();
  if (isPickBranch(scope)) return scope;
  if (!scope) return FORBIDDEN;
  if (moneyReadOnly(scope.ctx)) return SUPPORT_READ_ONLY_MONEY;

  const parsed = expenseCreateSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: fieldErrorsFrom(parsed.error) };

  const { categoryId, amount, date, note, paymentMethodId, locale, mutationId } = parsed.data;
  // One form, one expense (UI1, docs/05 entry 82): what this form already
  // recorded is the answer, before the date or the category is looked at.
  if (!mutationId) return { error: "formOutdated" };
  const input = { centerId: scope.ctx.center.id, categoryId, amount, date, note, paymentMethodId, mutationId };
  const earlier = await earlierExpense(prisma, input);
  if (earlier === "formAlreadyUsed") return { error: earlier };
  if (earlier) {
    revalidateExpenses(locale);
    return { status: "created" };
  }
  const dateError = expenseDateError(scope.ctx, date);
  if (dateError) return { fieldErrors: { date: dateError } };

  // A financial change — audited (CLAUDE.md rule 7) in the same transaction
  // as the row (SEC-60), even though Expense carries no snapshot machinery.
  const result = await runInTransaction(prisma, (tx) => recordExpense(tx, { ...input, actorUserId: scope.ctx.user.id }));
  if (!result.ok) {
    if (result.error === "notFound") return { fieldErrors: { categoryId: "notFound" } };
    if (result.error === "invalidMethod") return { fieldErrors: { paymentMethodId: "invalidMethod" } };
    return { error: result.error };
  }

  revalidateExpenses(locale);
  return { status: "created" };
}

/**
 * Voids an expense (D-24): it stays on the list, struck through, with who,
 * when and why — and leaves every total. Never a delete.
 */
export async function voidExpenseAction(
  _state: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const scope = await editorScope();
  if (isPickBranch(scope)) return scope;
  if (!scope) return FORBIDDEN;
  if (moneyReadOnly(scope.ctx)) return SUPPORT_READ_ONLY_MONEY;

  const parsed = expenseVoidSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: fieldErrorsFrom(parsed.error) };
  const { id, reason, locale } = parsed.data;

  const row = await scope.db.expenses.findById(id);
  if (!row) return NOT_FOUND;
  if (row.voided) return { error: "alreadyVoided" };

  const voided = await runInTransaction(prisma, async (tx) => {
    const changed = await tx.expense.updateMany({
      where: { id, centerId: scope.ctx.center.id, voided: false },
      data: { voided: true, voidReason: reason, voidedAt: new Date(), voidedBy: scope.ctx.user.id },
    });
    if (changed.count !== 1) return false;
    await writeAuditLog(
      {
        centerId: scope.ctx.center.id,
        actorUserId: scope.ctx.user.id,
        action: "expense.void",
        entityType: "Expense",
        entityId: id,
        before: { amount: row.amount, voided: false },
        after: { voided: true },
      },
      tx,
    );
    return true;
  });
  if (!voided) return { error: "alreadyVoided" };

  revalidateExpenses(locale);
  return { status: "voided" };
}
