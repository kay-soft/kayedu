import type { Prisma, PrismaClient } from "@prisma/client";

// Relative imports on purpose: `check:admin` runs this outside the Next.js runtime.
import { PLAN_PACKAGES, planByKey, planPriceErrors, plansWith, type PlanKey, type PlanPriceError, type Plans } from "../plans.ts";
import { writeAuditRow } from "./audit-row.ts";
import { isPlatformAdminUser } from "./catalog-admin.ts";
import { runInTransaction } from "./session-lifecycle.ts";

/**
 * **What KayEdu's packages cost (D-SUB-1)** — the one reader and the one writer
 * of `PlanPrice`, the platform admin's prices over the defaults of
 * `lib/plans.ts`.
 *
 * - All the prices are saved together, because a longer package is checked
 *   against the one-month price (`planPriceErrors`): one refused, none saved.
 * - A price set back to its default deletes the row (the `PlatformLimit` rule).
 * - Each price that changed writes `platform.billing.price.set` on the same
 *   transaction: the package's key and the two amounts.
 * - It changes nothing already recorded: a payment keeps its amount, and a
 *   center's subscription the price it was given at.
 */

type Db = PrismaClient | Prisma.TransactionClient;

export const PLAN_PRICE_AUDIT_ACTION = "platform.billing.price.set";

/** Every package at the price in force. The prices are public: no actor is asked. */
export async function loadPlans(db: Db): Promise<Plans> {
  const rows = await db.planPrice.findMany({ select: { key: true, price: true } });
  return plansWith(Object.fromEntries(rows.map((row) => [row.key, row.price])));
}

export type SetPlanPricesResult =
  | { ok: true; changed: PlanKey[] }
  | { ok: false; error: "forbidden" }
  | { ok: false; error: "invalidPrices"; prices: Partial<Record<PlanKey, PlanPriceError>> };

export function setPlanPrices(
  db: Db,
  input: { actorUserId: string | null | undefined; prices: Readonly<Record<PlanKey, number>> },
): Promise<SetPlanPricesResult> {
  return runInTransaction(db, async (tx): Promise<SetPlanPricesResult> => {
    if (!(await isPlatformAdminUser(tx, input.actorUserId))) return { ok: false, error: "forbidden" };
    const next: Plans = PLAN_PACKAGES.map((plan) => ({ ...plan, price: input.prices[plan.key] }));
    const errors = planPriceErrors(next);
    if (Object.keys(errors).length > 0) return { ok: false, error: "invalidPrices", prices: errors };

    // Two admins saving at once: the second reads what the first wrote.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('plan-prices'))`;
    const before = await loadPlans(tx);
    const changed: PlanKey[] = [];
    for (const plan of next) {
      const old = planByKey(before, plan.key).price;
      if (old === plan.price) continue;
      if (plan.price === planByKey(PLAN_PACKAGES, plan.key).price) {
        await tx.planPrice.deleteMany({ where: { key: plan.key } });
      } else {
        const data = { price: plan.price, updatedById: input.actorUserId! };
        await tx.planPrice.upsert({ where: { key: plan.key }, create: { key: plan.key, ...data }, update: data });
      }
      await writeAuditRow(tx, {
        centerId: null,
        actorUserId: input.actorUserId ?? null,
        action: PLAN_PRICE_AUDIT_ACTION,
        entityType: "PlanPrice",
        entityId: plan.key,
        before: { price: old },
        after: { price: plan.price },
      });
      changed.push(plan.key);
    }
    return { ok: true, changed };
  });
}
