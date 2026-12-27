"use server";

import { revalidatePath } from "next/cache";
import type { Prisma, Settlement } from "@prisma/client";

import { PICK_BRANCH, isPickBranch, requireBranchScope, type PickBranch } from "@/lib/auth/branch-scope";
import { ctxCan, getTenantContext, type TenantContext } from "@/lib/auth/tenant";
import { SUPPORT_READ_ONLY_MONEY, moneyReadOnly } from "@/lib/auth/support";
import { writeAuditLog } from "@/lib/db/audit";
import { prisma } from "@/lib/db/client";
import { scoped } from "@/lib/db/scoped";
import { WRITE_TRANSACTION_OPTIONS } from "@/lib/db/session-lifecycle";
import {
  approveSettlement,
  cancelSettlement,
  createPeriodSettlement,
  paySettlement,
  payTeacherForSession,
  payTeacherForSessions,
  type SettlementActor,
  type SettlementWriteError,
} from "@/lib/db/settlements";
import { ROUTES } from "@/lib/routes";
import { fieldErrorsFrom } from "@/lib/validation/form";
import {
  createPeriodSettlementSchema,
  createSessionSettlementSchema,
  payAllForTeacherSchema,
  payoutFormError,
  paySettlementSchema,
  settlementIdSchema,
  type SettlementActionState,
} from "@/lib/validation/settlements";

/**
 * Settlement creation and transitions (M14, spec §5 "Teacher settlements").
 * Every action follows docs/02 §7: getTenantContext() → permission check →
 * zod → scoped write → audit → revalidate. Creation and every transition go
 * through `lib/db/settlements.ts` with `centerId` directly, the same shape
 * `lib/db/payments.ts`'s `recordPayment`/`voidPayment` already use; the
 * `AuditLog` row is written on the same transaction (SEC-60), ids and amounts
 * only (D-20).
 *
 * SEC-2b: a settlement **claims** the payments it counts (D-05); a DRAFT may
 * be cancelled, releasing them (D-16); and a non-OWNER may not approve or pay
 * a settlement they created (D-12) — an OWNER may, and that row is audited
 * `selfApproved: true`.
 *
 * Y12 (D-Y12): settling is **Pay teacher** — one closed session, already PAID,
 * in one step (`createSessionSettlementAction`), or "Pay all for <teacher>"
 * (`payAllForTeacherAction`). Approve / pay / cancel remain for the legacy
 * DRAFT and APPROVED rows the Older settlements panel lists, with D-12 as
 * before; a new period settlement is refused.
 */

const FORBIDDEN: SettlementActionState = { error: "forbidden" };

async function settlementScope(): Promise<TenantContext | PickBranch | null> {
  const ctx = await getTenantContext("center");
  if (requireBranchScope(ctx)) return PICK_BRANCH;
  if (!ctxCan(ctx, "settlement.manage")) return null;
  return ctx;
}

function revalidateSettlements(locale: string): void {
  revalidatePath(`/${locale}${ROUTES.centerSettlements}`);
  revalidatePath(`/${locale}${ROUTES.teacherSettlements}`);
}

/** The acting user, and whether they are an OWNER of this centre (D-12). */
function actorOf(ctx: TenantContext): SettlementActor {
  return { userId: ctx.user.id, isOwner: ctx.roles.includes("OWNER") };
}

/** A claim race the advisory lock should make impossible — never a 500. */
function isUniqueViolation(error: unknown): boolean {
  return error instanceof Object && "code" in error && (error as { code?: string }).code === "P2002";
}

/**
 * **Pay teacher (Y12, D-Y12 item 2)** — one closed session's teacher share,
 * settled already PAID in one step: the settlement (approved and paid by the
 * actor, now), its claims and its `settlement.pay` audit row (ids and the
 * amount, D-20) in one transaction. Kept under its M14 name, which the
 * session page and the gates know: it still creates the session's
 * settlement. `expectedTotal` is what the confirm showed. `paidWith` (BUG1) is
 * how it was paid: checked against this session's own total and frozen on the
 * same transaction. The audit row is unchanged, the method being the record's.
 */
export async function createSessionSettlementAction(
  _state: SettlementActionState,
  formData: FormData,
): Promise<SettlementActionState> {
  const ctx = await settlementScope();
  if (isPickBranch(ctx)) return ctx;
  if (!ctx) return FORBIDDEN;
  if (moneyReadOnly(ctx)) return SUPPORT_READ_ONLY_MONEY;

  const parsed = createSessionSettlementSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: payoutFormError(parsed.error) };
  const { locale, sessionId, expectedTotal, paidWith } = parsed.data;

  // Rule 9: a session outside the data-visibility window is not this
  // screen's to pay — the same "not found" a direct URL gets.
  if (!(await scoped(ctx).sessions.findById(sessionId))) return { error: "sessionNotFound" };

  let result: Awaited<ReturnType<typeof payTeacherForSession>>;
  try {
    result = await prisma.$transaction(async (tx) => {
      const paid = await payTeacherForSession(tx, ctx.center.id, sessionId, ctx.user.id, {
        expectedTotal,
        paidWith,
      });
      if (paid.ok) await auditOneStepPay(tx, ctx, paid.settlement, paid.claimedPayments);
      return paid;
    }, WRITE_TRANSACTION_OPTIONS);
  } catch (error) {
    if (isUniqueViolation(error)) return { error: "sessionAlreadySettled" };
    throw error;
  }
  if (!result.ok) return { error: result.error };

  revalidateSettlements(locale);
  revalidatePath(`/${locale}${ROUTES.centerSession(sessionId)}`);
  return {
    status: "paid",
    paid: { sessionId, sessions: 1, total: result.settlement.totalAmount },
  };
}

/** `settlement.pay` for a one-step payout — ids and the amount only (D-20). */
async function auditOneStepPay(
  tx: Prisma.TransactionClient,
  ctx: TenantContext,
  settlement: Settlement,
  claimedPayments: number,
): Promise<void> {
  await writeAuditLog(
    {
      centerId: ctx.center.id,
      actorUserId: ctx.user.id,
      action: "settlement.pay",
      entityType: "Settlement",
      entityId: settlement.id,
      after: {
        status: "PAID",
        oneStep: true,
        teacherId: settlement.teacherId,
        sessionId: settlement.sessionId,
        totalAmount: settlement.totalAmount,
        claimedPayments,
      },
    },
    tx,
  );
}

/** Rolls a "Pay all" back when one session of it is refused. A plain field, no parameter property (CP1). */
class PayAllRefused extends Error {
  failure: { error: SettlementWriteError; sessionId: string | null };
  constructor(failure: { error: SettlementWriteError; sessionId: string | null }) {
    super(failure.error);
    this.failure = failure;
  }
}

/**
 * **"Pay all for <teacher>" (Y12, D-Y12 item 4)** — every session the "Not
 * settled only" list showed for one teacher, one PAID settlement each, in
 * **one transaction**: all of them are paid, or none (a refusal or a total
 * different from the one the confirm showed rolls everything back). One split
 * for the total is shared out over the sessions, oldest first (BUG1, D-BUG1-3).
 */
export async function payAllForTeacherAction(
  _state: SettlementActionState,
  formData: FormData,
): Promise<SettlementActionState> {
  const ctx = await settlementScope();
  if (isPickBranch(ctx)) return ctx;
  if (!ctx) return FORBIDDEN;
  if (moneyReadOnly(ctx)) return SUPPORT_READ_ONLY_MONEY;

  const parsed = payAllForTeacherSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: payoutFormError(parsed.error) };
  const { locale, teacherId, sessionIds, expectedTotal, paidWith } = parsed.data;

  // SEC-46's shape: a teacher of this centre, and sessions in the window.
  const db = scoped(ctx);
  if (!(await db.teachers.findByUserId(teacherId))) return { error: "notFound" };
  const visible = await db.sessions.count({ id: { in: sessionIds }, teacherId });
  if (visible !== new Set(sessionIds).size) return { error: "sessionNotFound" };

  let paid: { sessions: number; total: number };
  try {
    paid = await prisma.$transaction(async (tx) => {
      const result = await payTeacherForSessions(tx, ctx.center.id, teacherId, sessionIds, ctx.user.id, {
        expectedTotal,
        paidWith,
      });
      if (!result.ok) throw new PayAllRefused(result);
      for (const { settlement, claimedPayments } of result.settlements) {
        await auditOneStepPay(tx, ctx, settlement, claimedPayments);
      }
      return { sessions: result.settlements.length, total: result.total };
    }, { ...WRITE_TRANSACTION_OPTIONS, timeout: 60_000 });
  } catch (error) {
    if (error instanceof PayAllRefused) {
      // A session already settled or not payable any more means the list was stale.
      const code = error.failure.error;
      return { error: code === "sessionAlreadySettled" || code === "nothingToPay" ? "listChanged" : code };
    }
    if (isUniqueViolation(error)) return { error: "listChanged" };
    throw error;
  }

  revalidateSettlements(locale);
  return { status: "paid", paid: { sessionId: null, ...paid } };
}

/**
 * The date-range roll-up shape — **retired by Y12** (D-Y12 item 5). No screen
 * posts it any more; it stays so a tab still open on the old form gets a
 * clear answer: `createPeriodSettlement` refuses every new period
 * (`periodSettlementsRetired`). The guards before it are unchanged.
 */
export async function createPeriodSettlementAction(
  _state: SettlementActionState,
  formData: FormData,
): Promise<SettlementActionState> {
  const ctx = await settlementScope();
  if (isPickBranch(ctx)) return ctx;
  if (!ctx) return FORBIDDEN;
  if (moneyReadOnly(ctx)) return SUPPORT_READ_ONLY_MONEY;

  const parsed = createPeriodSettlementSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: fieldErrorsFrom(parsed.error) };
  const { locale, teacherId, from, to } = parsed.data;

  // SEC-46: the teacher must be a teacher **of this centre** — a foreign or
  // made-up id is refused before anything is written, never a junk row.
  if (!(await scoped(ctx).teachers.findByUserId(teacherId))) return { error: "notFound" };

  // R2: creating a period settlement first closes every ended session in
  // range (lib/db/settlements.ts), so it gets a longer transaction budget
  // than a single-row write.
  let result: Awaited<ReturnType<typeof createPeriodSettlement>>;
  try {
    result = await prisma.$transaction(async (tx) => {
      const created = await createPeriodSettlement(tx, ctx.center.id, teacherId, from, to, ctx.user.id);
      if (created.ok) {
        await writeAuditLog(
          {
            centerId: ctx.center.id,
            actorUserId: ctx.user.id,
            action: "settlement.create",
            entityType: "Settlement",
            entityId: created.settlement.id,
            after: {
              teacherId: created.settlement.teacherId,
              periodFrom: created.settlement.periodFrom,
              periodTo: created.settlement.periodTo,
              totalAmount: created.settlement.totalAmount,
              claimedPayments: created.claimedPayments,
            },
          },
          tx,
        );
      }
      return created;
    }, { ...WRITE_TRANSACTION_OPTIONS, timeout: 30_000 });
  } catch (error) {
    if (isUniqueViolation(error)) return { error: "overlappingSettlement" };
    throw error;
  }
  if (!result.ok) {
    if (result.error === "futureRange" || result.error === "rangeTooLong" || result.error === "invalidRange") {
      return { fieldErrors: { to: result.error } };
    }
    return { error: result.error };
  }

  revalidateSettlements(locale);
  return { status: "created" };
}

export async function approveSettlementAction(
  _state: SettlementActionState,
  formData: FormData,
): Promise<SettlementActionState> {
  const ctx = await settlementScope();
  if (isPickBranch(ctx)) return ctx;
  if (!ctx) return FORBIDDEN;
  if (moneyReadOnly(ctx)) return SUPPORT_READ_ONLY_MONEY;

  const parsed = settlementIdSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: "notFound" };
  const { locale, id } = parsed.data;

  const result = await prisma.$transaction(async (tx) => {
    const approved = await approveSettlement(tx, ctx.center.id, id, actorOf(ctx));
    if (approved.ok) {
      await writeAuditLog(
        {
          centerId: ctx.center.id,
          actorUserId: ctx.user.id,
          action: "settlement.approve",
          entityType: "Settlement",
          entityId: id,
          before: { status: "DRAFT" },
          after: { status: "APPROVED", totalAmount: approved.settlement.totalAmount, selfApproved: approved.selfApproved },
        },
        tx,
      );
    }
    return approved;
  }, WRITE_TRANSACTION_OPTIONS);
  if (!result.ok) return { error: result.error };

  revalidateSettlements(locale);
  return { status: "approved" };
}

export async function paySettlementAction(
  _state: SettlementActionState,
  formData: FormData,
): Promise<SettlementActionState> {
  const ctx = await settlementScope();
  if (isPickBranch(ctx)) return ctx;
  if (!ctx) return FORBIDDEN;
  if (moneyReadOnly(ctx)) return SUPPORT_READ_ONLY_MONEY;

  const parsed = paySettlementSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: payoutFormError(parsed.error) };
  const { locale, id, paidWith } = parsed.data;

  const result = await prisma.$transaction(async (tx) => {
    const paid = await paySettlement(tx, ctx.center.id, id, actorOf(ctx), { paidWith });
    if (paid.ok) {
      await writeAuditLog(
        {
          centerId: ctx.center.id,
          actorUserId: ctx.user.id,
          action: "settlement.pay",
          entityType: "Settlement",
          entityId: id,
          before: { status: "APPROVED" },
          after: { status: "PAID", totalAmount: paid.settlement.totalAmount, selfApproved: paid.selfApproved },
        },
        tx,
      );
    }
    return paid;
  }, WRITE_TRANSACTION_OPTIONS);
  if (!result.ok) return { error: result.error };

  revalidateSettlements(locale);
  return { status: "paid" };
}

/** DRAFT → CANCELLED (D-16): the draft is kept as a record; its payments are released. */
export async function cancelSettlementAction(
  _state: SettlementActionState,
  formData: FormData,
): Promise<SettlementActionState> {
  const ctx = await settlementScope();
  if (isPickBranch(ctx)) return ctx;
  if (!ctx) return FORBIDDEN;
  if (moneyReadOnly(ctx)) return SUPPORT_READ_ONLY_MONEY;

  const parsed = settlementIdSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: "notFound" };
  const { locale, id } = parsed.data;

  const result = await prisma.$transaction(async (tx) => {
    const cancelled = await cancelSettlement(tx, ctx.center.id, id, { userId: ctx.user.id });
    if (cancelled.ok) {
      await writeAuditLog(
        {
          centerId: ctx.center.id,
          actorUserId: ctx.user.id,
          action: "settlement.cancel",
          entityType: "Settlement",
          entityId: id,
          before: { status: "DRAFT", totalAmount: cancelled.settlement.totalAmount },
          after: { status: "CANCELLED", releasedClaims: cancelled.releasedClaims },
        },
        tx,
      );
    }
    return cancelled;
  }, WRITE_TRANSACTION_OPTIONS);
  if (!result.ok) return { error: result.error };

  revalidateSettlements(locale);
  return { status: "cancelled" };
}
