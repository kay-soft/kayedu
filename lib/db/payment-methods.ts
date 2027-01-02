import type {
  CenterPaymentMethod,
  Prisma,
  PrismaClient,
} from "@prisma/client";
import { nameClashes } from "../like.ts";
import { paidWithParts, type PaidWithInput, type PaidWithPart } from "../money.ts";
import { CASH_METHOD_NAME } from "../validation/paid-with.ts";

/**
 * A centre's configurable payment methods (R1, docs/01-data-model.md §3 and
 * "Config layer"). Every rule that decides whether a method may change state
 * lives here, so a Server Action and `npm run check:payment-methods` exercise
 * the exact same code — no `@/` imports, for the same reason as
 * `lib/db/payments.ts`.
 *
 * The two invariants:
 * - **At least one active method per centre, always.** Deactivating or
 *   deleting the last active one is refused (`lastActiveMethod`). Each
 *   state change locks the centre's method rows first (`SELECT … FOR UPDATE`)
 *   so two concurrent deactivations can't each see "another one is still
 *   active" and together leave none.
 * - **History is never orphaned.** A method that recorded money references — a
 *   payment, a workbook sale or, since BUG1, a teacher's payout, a refund, an
 *   expense or a workbook payment, and since BUG1B any correction of one — is
 *   deactivated instead of deleted (the M18 hard-delete-only-when-unreferenced
 *   convention); the FK is `RESTRICT` as a backstop. A recorded payment shows
 *   its own frozen `methodLabelSnapshot`, so neither a rename nor a
 *   deactivation ever changes what history displays.
 *
 * `centerId` is taken explicitly (like `recordPayment`) — the caller resolves
 * it from `getTenantContext()`, never from the client.
 */

type Db = PrismaClient | Prisma.TransactionClient;

/** What a brand-new centre starts with (R1), in this order. */
export const DEFAULT_PAYMENT_METHOD_NAMES = [CASH_METHOD_NAME, "InstaPay", "Vodafone Cash"] as const;

/**
 * The branch's own order (UP1, D-UP1-4): as Settings → Payment methods shows it,
 * then whatever was added since, oldest first (Postgres puts a null last). The
 * first is what every money form starts on.
 */
export const PAYMENT_METHOD_ORDER: Prisma.CenterPaymentMethodOrderByWithRelationInput[] = [
  { position: "asc" },
  { createdAt: "asc" },
  { id: "asc" },
];

/**
 * Rows for a nested `paymentMethods: { create: … }`, with `createdAt`
 * staggered by a millisecond so the defaults keep their stated order even
 * though they are written in one statement.
 */
export function defaultPaymentMethodRows(now: Date = new Date()): { name: string; createdAt: Date }[] {
  return DEFAULT_PAYMENT_METHOD_NAMES.map((name, index) => ({
    name,
    createdAt: new Date(now.getTime() + index),
  }));
}

/**
 * Gives a centre the default methods if it has none at all — idempotent, for
 * the seed and any configure path that may run twice. A centre that already
 * has methods (even only inactive ones) is left exactly as it is.
 */
export async function ensureDefaultPaymentMethods(db: Db, centerId: string): Promise<void> {
  const existing = await db.centerPaymentMethod.count({ where: { centerId } });
  if (existing > 0) return;
  await db.centerPaymentMethod.createMany({
    data: defaultPaymentMethodRows().map((row) => ({ ...row, centerId })),
  });
}

/** The methods a picker may offer — active only, in picker order. */
export function listActivePaymentMethods(db: Db, centerId: string): Promise<CenterPaymentMethod[]> {
  return db.centerPaymentMethod.findMany({
    where: { centerId, active: true },
    orderBy: PAYMENT_METHOD_ORDER,
  });
}

/**
 * The one lookup `recordPayment` trusts: this centre's row, and only if it
 * is active. Another centre's id, an inactive id and a made-up id all come
 * back `null` alike.
 */
export function findActivePaymentMethod(
  db: Db,
  centerId: string,
  paymentMethodId: string,
): Promise<CenterPaymentMethod | null> {
  return db.centerPaymentMethod.findFirst({
    where: { centerId, id: paymentMethodId, active: true },
  });
}

/** A method and its name frozen at this moment — what a money-out row stores (BUG1, D-BUG1-1). */
export type FrozenMethod = { paymentMethodId: string; methodLabelSnapshot: string };

/**
 * The frozen pair of one method for a refund, an expense or a workbook payment:
 * this branch's own active method, else null (`invalidMethod`).
 */
export async function frozenMethod(db: Db, centerId: string, paymentMethodId: string): Promise<FrozenMethod | null> {
  const method = await findActivePaymentMethod(db, centerId, paymentMethodId);
  return method ? { paymentMethodId: method.id, methodLabelSnapshot: method.name } : null;
}

export type FrozenPart = PaidWithPart & FrozenMethod;
export type PaidWithError = "invalidMethod" | "invalidParts" | "partsMismatch";

/**
 * How one payout of `total` was paid, checked and frozen (D-BUG1-2): every
 * method is this branch's own and active, and the parts make `total` exactly
 * (`paidWithParts`, lib/money.ts). Nothing is written here.
 */
export async function frozenParts(
  db: Db,
  centerId: string,
  input: readonly PaidWithInput[],
  total: number,
): Promise<{ ok: true; parts: FrozenPart[] } | { ok: false; error: PaidWithError }> {
  const split = paidWithParts(input, total);
  if (!split.ok) return split;
  const methods = await db.centerPaymentMethod.findMany({
    where: { centerId, active: true, id: { in: split.parts.map((part) => part.paymentMethodId) } },
    select: { id: true, name: true },
  });
  const names = new Map(methods.map((method) => [method.id, method.name]));
  const parts: FrozenPart[] = [];
  for (const part of split.parts) {
    const name = names.get(part.paymentMethodId);
    if (name === undefined) return { ok: false, error: "invalidMethod" };
    parts.push({ ...part, methodLabelSnapshot: name });
  }
  return { ok: true, parts };
}

/** Everything recorded with this method, on every table that points at it. */
async function methodReferences(tx: Prisma.TransactionClient, centerId: string, paymentMethodId: string): Promise<number> {
  const where = { centerId, paymentMethodId };
  const counts = [
    await tx.payment.count({ where }),
    await tx.workbookSale.count({ where }),
    await tx.settlementPart.count({ where }),
    await tx.refund.count({ where }),
    await tx.expense.count({ where }),
    await tx.workbookTeacherPayment.count({ where }),
    // BUG1B: a method a row was corrected away from is still in its history.
    await tx.methodCorrectionPart.count({ where }),
  ];
  return counts.reduce((sum, count) => sum + count, 0);
}

export type PaymentMethodChangeResult =
  | { ok: true; before: CenterPaymentMethod; after: CenterPaymentMethod | null }
  | { ok: false; error: "notFound" | "lastActiveMethod" | "duplicateName" };

async function lockCenterMethods(tx: Prisma.TransactionClient, centerId: string): Promise<void> {
  await tx.$queryRaw`SELECT "id" FROM "CenterPaymentMethod" WHERE "centerId" = ${centerId} FOR UPDATE`;
}

async function nameTaken(
  db: Db,
  centerId: string,
  name: string,
  exceptId?: string,
): Promise<boolean> {
  // SEC-61: compared by the one name key, never with an (I)LIKE.
  const others = await db.centerPaymentMethod.findMany({
    where: { centerId, ...(exceptId ? { NOT: { id: exceptId } } : {}) },
    select: { name: true },
  });
  return nameClashes(name, others);
}

export async function createPaymentMethod(
  db: Db,
  centerId: string,
  name: string,
): Promise<{ ok: true; method: CenterPaymentMethod } | { ok: false; error: "duplicateName" }> {
  if (await nameTaken(db, centerId, name)) return { ok: false, error: "duplicateName" };
  const method = await db.centerPaymentMethod.create({ data: { centerId, name } });
  return { ok: true, method };
}

/**
 * Renames a method. Recorded payments keep their own `methodLabelSnapshot`,
 * so this changes only what future payments are labelled.
 */
export async function renamePaymentMethod(
  db: Db,
  centerId: string,
  id: string,
  name: string,
): Promise<PaymentMethodChangeResult> {
  const before = await db.centerPaymentMethod.findFirst({ where: { centerId, id } });
  if (!before) return { ok: false, error: "notFound" };
  if (await nameTaken(db, centerId, name, id)) return { ok: false, error: "duplicateName" };
  const after = await db.centerPaymentMethod.update({ where: { id: before.id }, data: { name } });
  return { ok: true, before, after };
}

/**
 * One step up or down in the branch's own order (UP1, D-UP1-4), among the active
 * ones: an inactive one is in no picker, so it holds no place. The whole branch is
 * numbered under the same lock, so two people moving at once both count. At the
 * end of the list already: nothing changes.
 */
export function movePaymentMethod(
  prisma: PrismaClient,
  centerId: string,
  id: string,
  direction: "up" | "down",
): Promise<{ ok: true; from: number; to: number } | { ok: false; error: "notFound" }> {
  return prisma.$transaction(async (tx) => {
    await lockCenterMethods(tx, centerId);
    const rows = await tx.centerPaymentMethod.findMany({ where: { centerId }, orderBy: PAYMENT_METHOD_ORDER, select: { id: true, active: true } });
    const active = rows.filter((row) => row.active);
    const from = active.findIndex((row) => row.id === id);
    if (from < 0) return { ok: false, error: "notFound" };
    const to = Math.min(active.length - 1, Math.max(0, from + (direction === "up" ? -1 : 1)));
    if (to === from) return { ok: true, from: from + 1, to: to + 1 };
    const [moved] = active.splice(from, 1);
    active.splice(to, 0, moved);
    for (const [position, row] of [...active, ...rows.filter((other) => !other.active)].entries()) {
      await tx.centerPaymentMethod.updateMany({ where: { centerId, id: row.id }, data: { position } });
    }
    return { ok: true, from: from + 1, to: to + 1 };
  });
}

/** Activates or deactivates; refuses to deactivate the last active method. */
export function setPaymentMethodActive(
  prisma: PrismaClient,
  centerId: string,
  id: string,
  active: boolean,
): Promise<PaymentMethodChangeResult> {
  return prisma.$transaction(async (tx) => {
    await lockCenterMethods(tx, centerId);
    const before = await tx.centerPaymentMethod.findFirst({ where: { centerId, id } });
    if (!before) return { ok: false, error: "notFound" };
    if (before.active === active) return { ok: true, before, after: before };

    if (!active) {
      const otherActive = await tx.centerPaymentMethod.count({
        where: { centerId, active: true, NOT: { id } },
      });
      if (otherActive === 0) return { ok: false, error: "lastActiveMethod" };
    }

    const after = await tx.centerPaymentMethod.update({ where: { id }, data: { active } });
    return { ok: true, before, after };
  });
}

export type DeletePaymentMethodResult =
  | { ok: true; outcome: "deleted"; before: CenterPaymentMethod }
  | { ok: true; outcome: "deactivated"; before: CenterPaymentMethod; after: CenterPaymentMethod }
  | { ok: false; error: "notFound" | "lastActiveMethod" };

/**
 * Hard-deletes a method no recorded money references; deactivates one that is
 * referenced (M18 convention — history keeps pointing at a real row). Either
 * way, the last active method is refused: deleting it or deactivating it
 * would leave the centre unable to record a payment at all.
 */
export function deletePaymentMethod(
  prisma: PrismaClient,
  centerId: string,
  id: string,
): Promise<DeletePaymentMethodResult> {
  return prisma.$transaction(async (tx) => {
    await lockCenterMethods(tx, centerId);
    const before = await tx.centerPaymentMethod.findFirst({ where: { centerId, id } });
    if (!before) return { ok: false, error: "notFound" };

    if (before.active) {
      const otherActive = await tx.centerPaymentMethod.count({
        where: { centerId, active: true, NOT: { id } },
      });
      if (otherActive === 0) return { ok: false, error: "lastActiveMethod" };
    }

    const references = await methodReferences(tx, centerId, id);
    if (references > 0) {
      const after = before.active
        ? await tx.centerPaymentMethod.update({ where: { id }, data: { active: false } })
        : before;
      return { ok: true, outcome: "deactivated", before, after };
    }

    await tx.centerPaymentMethod.delete({ where: { id } });
    return { ok: true, outcome: "deleted", before };
  });
}
