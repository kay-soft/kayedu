import { prisma } from "@/lib/db/client";
import { loadPlans } from "@/lib/db/plan-prices";
import { logBestEffort } from "@/lib/log";
import { PLAN_PACKAGES, type Plans } from "@/lib/plans";

/**
 * The prices on the pages made ahead of time (`/kayedu`, `/contact`; D-SUB-1).
 * **The one thing those pages may read:** public prices, nothing about anybody.
 *
 * Saving a price makes both pages again at once (`setPlanPricesAction`). While
 * the app is being built the database may be out of reach, so the default
 * prices are used until the page is next made. Afterwards a failed read is
 * thrown: Next then keeps the page it already has, never one with a wrong price.
 */
export async function publicPlans(): Promise<Plans> {
  try {
    return await loadPlans(prisma);
  } catch (error) {
    if (process.env.NEXT_PHASE !== "phase-production-build") throw error;
    logBestEffort("plans.public")(error);
    return PLAN_PACKAGES;
  }
}
