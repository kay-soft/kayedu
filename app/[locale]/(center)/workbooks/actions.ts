"use server";

import { getLocale } from "next-intl/server";
import { revalidatePath } from "next/cache";

import type { TypeAheadResult } from "@/components/center/type-ahead-search";

import { PICK_BRANCH, requireBranchScope } from "@/lib/auth/branch-scope";
import { ctxCan, getTenantContext, type TenantContext } from "@/lib/auth/tenant";
import { SUPPORT_READ_ONLY_MONEY, moneyReadOnly } from "@/lib/auth/support";
import type { Permission } from "@/lib/auth/permissions";
import { prisma } from "@/lib/db/client";
import { scoped } from "@/lib/db/scoped";
import { ROUTES } from "@/lib/routes";
import { parseActionArgs, searchArgs, sessionBuyersArgs, workbookBuyerArgs } from "@/lib/validation/action-args";
import { sessionBuyers } from "@/lib/db/session-buyers";
import { runInTransaction } from "@/lib/db/session-lifecycle";
import type { SessionBuyer } from "@/lib/session-buyers";
import {
  createWorkbook,
  deleteWorkbook,
  isTeacherStudent,
  payWorkbookTeacher,
  recordStockMovement,
  sellWorkbook,
  updateWorkbook,
  voidWorkbookSale,
} from "@/lib/db/workbooks";
import {
  attachSessionWorkbook,
  detachSessionWorkbook,
  sellSessionWorkbooksOrThrow,
  SessionWorkbookRefusal,
  setWorkbookSellAt,
} from "@/lib/db/session-workbooks";
import { fieldErrorsFrom } from "@/lib/validation/form";
import {
  SELL_AT_SESSION_FIELD,
  sessionWorkbookLinkSchema,
  workbookCreateSchema,
  workbookDeleteSchema,
  workbookSaleSchema,
  workbookSaleVoidSchema,
  workbookStockSchema,
  workbookSellAtSchema,
  workbookTeacherPaySchema,
  workbookUpdateSchema,
  type WorkbookActionState,
} from "@/lib/validation/workbooks";
import { localDisplayName } from "@/lib/person-name";

/**
 * Workbooks (Y13, D-Y13). Every action follows docs/02 §7:
 * getTenantContext() → permission → zod → the one writer
 * (`lib/db/workbooks.ts`, which re-checks the branch, the stock and the
 * money under the workbook's row lock) on one transaction with its audit
 * row → revalidate.
 *
 * - `workbook.manage`: create, edit, stock in/out, pay the teacher; Y14:
 *   attach a workbook to one session, or detach it; Z6 (D-Z06): delete a
 *   settled workbook with nothing on hand (a soft delete — no new action).
 * - `workbook.sell`: a sale and its void; Y14: "Sell workbook" on a session
 *   page (the sale carries the session, through lib/db/session-workbooks.ts).
 *
 * A roll-up ("Whole Management") context is refused (`pickBranch`): a
 * workbook belongs to one branch.
 *
 * Z7 (D-Z07) / AA8 (D-AA8-5): codes products use the same actions and the
 * same permissions (no new matrix action). Since AA8 their stock is a
 * quantity, received, returned and adjusted like copies; no code text is
 * typed, stored or shown. AA8 (D-AA8-3): "Sell at" — every session of the
 * class, or chosen sessions — is `workbook.manage`.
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
  // Z7: a product is listed under Workbooks or Codes by its kind; both lists show figures.
  revalidatePath(`/${locale}${ROUTES.centerWorkbooks}`);
  revalidatePath(`/${locale}${ROUTES.centerCodes}`);
  if (workbookId) {
    revalidatePath(`/${locale}${ROUTES.centerWorkbook(workbookId)}`);
    revalidatePath(`/${locale}${ROUTES.centerCode(workbookId)}`);
  }
}

/** Y14 — a session's page shows its workbook sales (the receipt, the roster). */
function revalidateSession(locale: string, sessionId: string | null | undefined): void {
  if (!sessionId) return;
  revalidatePath(`/${locale}${ROUTES.centerSession(sessionId)}`);
  revalidatePath(`/${locale}${ROUTES.centerReception}`);
}

/** Field-level refusals the writers return, routed to the field they are about. */
const CONFIG_FIELD: Record<string, string> = {
  teacherNotFound: "teacherId",
  classNotFound: "classGroupId",
  invalidPrice: "price",
  invalidPercent: "shareValue",
  invalidAmount: "shareValue",
  fixedAbovePrice: "shareValue",
  // Z6 (D-Z06)
  invalidQuantity: "initialCopies",
  // AA8 (D-AA8-1, D-AA8-4)
  invalidBuyerRule: "buyerRule",
  codeNoClass: "classGroupId",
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
  const { locale, workbookId, kind, quantity, note, restock, mutationId } = parsed.data;
  // One form, one movement (UI1, docs/05 entry 82).
  if (!mutationId) return { error: "formOutdated" };

  const result = await runInTransaction(prisma, (tx) =>
    recordStockMovement(tx, {
      centerId: scope.center.id,
      workbookId,
      kind,
      quantity,
      note,
      restock,
      actorUserId: scope.user.id,
      mutationId,
    }),
  );
  if (!result.ok) {
    if (result.error === "notEnoughStock") {
      return { fieldErrors: { quantity: "notEnoughStock" }, errorValues: { onHand: result.onHand ?? 0 } };
    }
    if (result.error === "reasonRequired") return { fieldErrors: { note: "reasonRequired" } };
    if (result.error === "invalidQuantity") return { fieldErrors: { quantity: "invalidQuantity" } };
    if (result.error === "invalidPrice") return { fieldErrors: { price: "invalidPrice" } };
    if (result.error === "invalidPercent" || result.error === "invalidAmount" || result.error === "fixedAbovePrice") {
      return { fieldErrors: { shareValue: result.error } };
    }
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
  if (moneyReadOnly(scope)) return SUPPORT_READ_ONLY_MONEY;
  const parsed = workbookSaleSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: fieldErrorsFrom(parsed.error) };
  const {
    locale,
    workbookId,
    quantity,
    paymentMethodId,
    buyerKind,
    studentProfileId,
    buyerName,
    expectedUnitPrice,
    sessionId,
    mutationId,
  } = parsed.data;
  // One form, one sale (docs/10 §5.7): never sold without the form's number.
  if (!mutationId) return { error: "formOutdated" };

  if (sessionId) return sellAtSession(scope, { ...parsed.data, sessionId, mutationId });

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
      mutationId,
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

/**
 * Y14 (D-Y14 item 3) — "Sell workbook" on a session page: buying without
 * attending. The session is read through the scoped helper first (the data
 * window), then sold through the session path — open, today, a workbook the
 * session offers — with the sale linked to the session, and to the buyer's
 * roster row when they have one.
 */
async function sellAtSession(
  scope: TenantContext,
  input: {
    locale: string;
    workbookId: string;
    quantity: number;
    paymentMethodId: string;
    buyerKind: "student" | "walkIn";
    studentProfileId: string | null;
    buyerName: string | null;
    expectedUnitPrice: number;
    sessionId: string;
    mutationId: string;
  },
): Promise<WorkbookActionState> {
  const centerId = scope.center.id;
  if (!(await scoped(scope).sessions.findById(input.sessionId))) return { error: "sessionNotFound" };
  const student = input.buyerKind === "student" ? input.studentProfileId : null;
  if (input.buyerKind === "student" && !student) return { fieldErrors: { studentProfileId: "studentRequired" } };
  try {
    const outcome = await runInTransaction(prisma, async (tx) => {
      const attendee = student
        ? await tx.sessionAttendee.findFirst({
            where: { centerId, sessionId: input.sessionId, studentProfileId: student },
            select: { id: true },
          })
        : null;
      return sellSessionWorkbooksOrThrow(tx, {
        centerId,
        sessionId: input.sessionId,
        purchases: [
          {
            workbookId: input.workbookId,
            quantity: input.quantity,
            expectedUnitPrice: input.expectedUnitPrice,
          },
        ],
        paymentMethodId: input.paymentMethodId,
        buyer: student ? { kind: "student", studentProfileId: student } : { kind: "walkIn", name: input.buyerName },
        sessionAttendeeId: attendee?.id ?? null,
        actorUserId: scope.user.id,
        mutationId: input.mutationId,
      });
    });
    const short = outcome.outOfStock[0];
    if (short) return { fieldErrors: { quantity: "notEnoughStock" }, errorValues: { onHand: short.onHand } };
    const sale = outcome.sales[0];
    if (!sale) return { error: "failed" };
    revalidateWorkbooks(input.locale, input.workbookId);
    revalidateSession(input.locale, input.sessionId);
    return { status: "sold", saleId: sale.id, workbookId: input.workbookId };
  } catch (error) {
    if (!(error instanceof SessionWorkbookRefusal)) throw error;
    if (error.error === "invalidQuantity") return { fieldErrors: { quantity: "invalidQuantity" } };
    if (error.error === "invalidMethod") return { fieldErrors: { paymentMethodId: "invalidMethod" } };
    if (error.error === "studentNotFound") return { fieldErrors: { studentProfileId: "studentNotFound" } };
    return { error: error.error };
  }
}

/**
 * Y14 (D-Y14 item 1) — attach a workbook to one session (a one-time or
 * revision session), or detach it. `workbook.manage`. The session is read
 * through the scoped helper first (the data window).
 */
export async function sessionWorkbookLinkAction(
  _state: WorkbookActionState,
  formData: FormData,
): Promise<WorkbookActionState> {
  const scope = await actionScope("workbook.manage");
  if (!isContext(scope)) return scope;
  const parsed = sessionWorkbookLinkSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: fieldErrorsFrom(parsed.error) };
  const { locale, sessionId, workbookId, intent } = parsed.data;
  if (!(await scoped(scope).sessions.findById(sessionId))) return { error: "sessionNotFound" };

  const input = { centerId: scope.center.id, sessionId, workbookId, actorUserId: scope.user.id };
  const result = await runInTransaction(prisma, (tx) =>
    intent === "attach" ? attachSessionWorkbook(tx, input) : detachSessionWorkbook(tx, input),
  );
  if (!result.ok) return { error: result.error };
  revalidateSession(locale, sessionId);
  return { status: intent === "attach" ? "attached" : "detached" };
}

export async function voidWorkbookSaleAction(
  _state: WorkbookActionState,
  formData: FormData,
): Promise<WorkbookActionState> {
  const scope = await actionScope("workbook.sell");
  if (!isContext(scope)) return scope;
  if (moneyReadOnly(scope)) return SUPPORT_READ_ONLY_MONEY;
  const parsed = workbookSaleVoidSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: fieldErrorsFrom(parsed.error) };
  const { locale, saleId, reason } = parsed.data;

  // Rule 9: a sale older than the data window is not visible here, so it is
  // not voidable from here either.
  const visible = await scoped(scope).workbookSales.findById(saleId);
  if (!visible) return { error: "notFound" };

  const result = await runInTransaction(prisma, (tx) =>
    voidWorkbookSale(tx, { centerId: scope.center.id, saleId, reason, actorUserId: scope.user.id }),
  );
  if (!result.ok) {
    if (result.error === "reasonRequired") return { fieldErrors: { reason: "required" } };
    return { error: result.error };
  }
  revalidateWorkbooks(locale, result.workbookId);
  // Y14 — a sale made at a session leaves that session's receipt and roster too.
  revalidateSession(locale, visible.sessionId);
  return { status: "voided" };
}

export async function payWorkbookTeacherAction(
  _state: WorkbookActionState,
  formData: FormData,
): Promise<WorkbookActionState> {
  const scope = await actionScope("workbook.manage");
  if (!isContext(scope)) return scope;
  if (moneyReadOnly(scope)) return SUPPORT_READ_ONLY_MONEY;
  const parsed = workbookTeacherPaySchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: fieldErrorsFrom(parsed.error) };
  const { locale, workbookId, kind, amount, paymentMethodId, note, mutationId } = parsed.data;
  // One form, one payment (UI1, docs/05 entry 82): it has no void.
  if (!mutationId) return { error: "formOutdated" };

  const result = await runInTransaction(prisma, (tx) =>
    payWorkbookTeacher(tx, {
      centerId: scope.center.id,
      workbookId,
      kind,
      amount,
      paymentMethodId,
      note,
      actorUserId: scope.user.id,
      mutationId,
    }),
  );
  if (!result.ok) {
    if (result.error === "payoutExceedsOwed") {
      return { fieldErrors: { amount: "payoutExceedsOwed" }, errorValues: { owed: result.owed ?? 0 } };
    }
    if (result.error === "invalidAmount") return { fieldErrors: { amount: "invalidAmount" } };
    if (result.error === "invalidMethod") return { fieldErrors: { paymentMethodId: "invalidMethod" } };
    return { error: result.error };
  }
  revalidateWorkbooks(locale, workbookId);
  return { status: "paid" };
}

/**
 * Z6 (D-Z06 item 6) — deletes a workbook: offered only when nothing is on
 * hand and the teacher's position is exactly settled; `deleteWorkbook`
 * re-checks both under the workbook's lock. A soft delete (`deletedAt`),
 * audited `workbook.delete`; the sales, movements and payments stay and
 * keep counting. `workbook.manage` — no new action.
 */
export async function deleteWorkbookAction(
  _state: WorkbookActionState,
  formData: FormData,
): Promise<WorkbookActionState> {
  const scope = await actionScope("workbook.manage");
  if (!isContext(scope)) return scope;
  const parsed = workbookDeleteSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: fieldErrorsFrom(parsed.error) };
  const { locale, workbookId } = parsed.data;

  const result = await runInTransaction(prisma, (tx) =>
    deleteWorkbook(tx, { centerId: scope.center.id, workbookId, actorUserId: scope.user.id }),
  );
  if (!result.ok) {
    return { error: result.error, errorValues: { onHand: result.onHand ?? 0, owed: result.position ?? 0 } };
  }
  revalidateWorkbooks(locale, workbookId);
  return { status: "deleted", workbookId };
}

/**
 * AA8 (D-AA8-1) — the Sell dialog asks, once a student is picked, whether
 * they may buy a "Students of this teacher" product (at the session the
 * dialog sells at, if any — its roster counts), to block before the sale.
 * `workbook.sell`; the answer is a boolean only. The sale itself re-checks
 * under the lock (`sellWorkbook`).
 */
export async function checkWorkbookBuyerAction(
  workbookId: string,
  studentProfileId: string,
  sessionId: string | null = null,
): Promise<boolean | null> {
  const args = parseActionArgs(workbookBuyerArgs, [workbookId, studentProfileId, sessionId]);
  if (!args) return null;
  const scope = await actionScope("workbook.sell");
  if (!isContext(scope)) return null;
  const [bookId, profileId, atSession] = args;
  const book = await scoped(scope).workbooks.findById(bookId);
  if (!book) return null;
  if (book.buyerRule === "ANYONE") return true;
  return isTeacherStudent(prisma, scope.center.id, book.teacherId, profileId, atSession);
}

/**
 * AA8 (D-AA8-3) — "Sell at" on a workbook's page (`workbook.manage`): every
 * session of its class, or the ticked sessions (`sessionId`, repeated).
 * The writer re-checks each is an open session of the workbook's class
 * under the workbook's lock and brings the links in line, audited.
 */
export async function setWorkbookSellAtAction(
  _state: WorkbookActionState,
  formData: FormData,
): Promise<WorkbookActionState> {
  const scope = await actionScope("workbook.manage");
  if (!isContext(scope)) return scope;
  const parsed = workbookSellAtSchema.safeParse({
    ...Object.fromEntries(formData),
    sessionIds: [...new Set(formData.getAll(SELL_AT_SESSION_FIELD).map((value) => String(value)))],
  });
  if (!parsed.success) return { fieldErrors: fieldErrorsFrom(parsed.error) };
  const { locale, workbookId, sellAt, sessionIds } = parsed.data;

  const result = await runInTransaction(prisma, (tx) =>
    setWorkbookSellAt(tx, {
      centerId: scope.center.id,
      workbookId,
      sessionsOnly: sellAt === "sessions",
      sessionIds,
      actorUserId: scope.user.id,
    }),
  );
  if (!result.ok) {
    if (result.error === "sessionsRequired") return { fieldErrors: { sessionIds: "sessionsRequired" } };
    return { error: result.error };
  }
  revalidateWorkbooks(locale, workbookId);
  revalidatePath(`/${locale}${ROUTES.centerSessions}`, "layout");
  revalidatePath(`/${locale}${ROUTES.centerReception}`);
  return { status: "saved" };
}

/**
 * The Sell dialog's buyer search (docs/04 §11.8): this branch's students by
 * the same rule the Students list searches with, bounded for a dropdown.
 * Re-checks `workbook.sell` itself; a pick is re-checked against the branch
 * by `sellWorkbook` under the lock.
 */
export async function searchWorkbookBuyersAction(query: string): Promise<TypeAheadResult[]> {
  const locale = await getLocale();
  const scope = await actionScope("workbook.sell");
  if (!isContext(scope)) return [];
  const args = parseActionArgs(searchArgs, [query]);
  if (!args) return [];
  const [trimmed] = args;
  if (trimmed.length < 2) return [];
  const rows = await scoped(scope).students.search({ query: trimmed, take: 8 });
  return rows.map((row) => ({
    id: row.id,
    primary: localDisplayName(row, row.user, locale),
    secondary: row.studentCode,
    href: ROUTES.centerStudent(row.id),
  }));
}

/**
 * BUG3 (D-BUG3-13) — the students of the session a sale is made at, for the
 * Sell dialog's list. `workbook.sell`; the session is read through the scoped
 * helper first (this branch, inside the data window), as the sale does.
 */
export async function sessionWorkbookBuyersAction(sessionId: string): Promise<SessionBuyer[]> {
  const locale = await getLocale();
  const scope = await actionScope("workbook.sell");
  if (!isContext(scope)) return [];
  const args = parseActionArgs(sessionBuyersArgs, [sessionId]);
  if (!args || !(await scoped(scope).sessions.findById(args[0]))) return [];
  return (await sessionBuyers(prisma, scope.center.id, args[0], { locale })) ?? [];
}
