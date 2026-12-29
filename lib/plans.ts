/**
 * **KayEdu's packages (BUG6, D-BUG6-1; D-SUB-1)** — which packages there are,
 * and what each costs until a platform admin changes it on `/admin/billing`.
 * Amounts are integer piastres (rule 2).
 *
 * The price **in force** is this default, or the admin's own (`PlanPrice`):
 * `loadPlans` (`lib/db/plan-prices.ts`) puts the two together, and every
 * function here that answers with money takes that list, so none can show a
 * default by mistake. No price is typed anywhere else.
 *
 * A package is what KayEdu asks for. A payment keeps the amount that was really
 * paid, and a center's subscription the price it was given at, so a new price
 * never changes either. Pure and safe in the browser: the prices are public.
 */

/** Who a package is for. */
export const PLAN_AUDIENCES = ["center", "premium"] as const;
export type PlanAudience = (typeof PLAN_AUDIENCES)[number];

/** The packages and their default prices. The months are fixed; a price is what the admin edits. */
export const PLAN_PACKAGES = [
  { key: "center-1", audience: "center", months: 1, price: 100_000 },
  { key: "center-6", audience: "center", months: 6, price: 500_000 },
  { key: "premium-1", audience: "premium", months: 1, price: 18_000 },
  { key: "premium-6", audience: "premium", months: 6, price: 80_000 },
  { key: "premium-12", audience: "premium", months: 12, price: 150_000 },
] as const;

export type PlanKey = (typeof PLAN_PACKAGES)[number]["key"];

export type PlanPackage = {
  /** The key a link carries (`/contact?plan=…`). Never shown to a person. */
  key: PlanKey;
  audience: PlanAudience;
  months: number;
  /** Piastres for the whole period. */
  price: number;
};

/** Every package at the price in force. */
export type Plans = readonly PlanPackage[];

/** What a package may cost, in piastres (the migration's CHECK holds the same). */
export const PLAN_PRICE_LIMITS = { min: 1, max: 10_000_000 } as const;

/** The packages with the admin's own prices over the defaults. A price out of range is not trusted. */
export function plansWith(prices: Readonly<Partial<Record<string, number>>>): Plans {
  return PLAN_PACKAGES.map((plan) => {
    const own = prices[plan.key];
    const valid = own !== undefined && Number.isInteger(own) && own >= PLAN_PRICE_LIMITS.min && own <= PLAN_PRICE_LIMITS.max;
    return { ...plan, price: valid ? own : plan.price };
  });
}

/**
 * How many active workspaces premium allows, and a yearly plan (note 41): the
 * defaults of the two limits in `lib/limits.ts`, and what the Plans section says.
 */
export const PREMIUM_WORKSPACES = { standard: 25, yearly: 100 } as const;

/** The package a "contact KayEdu for Premium" link opens. */
export const DEFAULT_PREMIUM_PLAN: PlanKey = "premium-1";
/** The package that makes a premium yearly (note 41). */
export const YEARLY_PREMIUM_PLAN: PlanKey = "premium-12";
/** A premium payment of this many months is a yearly plan. */
export const YEARLY_PLAN_MONTHS = 12;

export function isPlanKey(value: string | null | undefined): value is PlanKey {
  return PLAN_PACKAGES.some((plan) => plan.key === value);
}

/** Who a package is for: fixed, so it needs no price. */
export function planAudience(key: PlanKey): PlanAudience {
  return PLAN_PACKAGES.find((plan) => plan.key === key)!.audience;
}

export function planByKey(plans: Plans, key: PlanKey): PlanPackage {
  return plans.find((plan) => plan.key === key)!;
}

export function plansFor(plans: Plans, audience: PlanAudience): PlanPackage[] {
  return plans.filter((plan) => plan.audience === audience);
}

/** An audience's one-month price. */
export function planMonthPrice(plans: Plans, audience: PlanAudience): number {
  return plansFor(plans, audience).find((plan) => plan.months === 1)!.price;
}

export type PlanOffer = {
  /** What the same months cost one at a time: the one-month price × the months. */
  full: number;
  /** What paying them at once saves; 0 when it saves nothing. */
  saving: number;
  /** The saving in whole free months, or 0 when it is not a whole number of them. */
  freeMonths: number;
};

/** What a price for `months` months saves against paying month by month (D-SUB-2). Worked out, never typed. */
export function planOffer(plans: Plans, audience: PlanAudience, months: number, price: number): PlanOffer {
  const month = planMonthPrice(plans, audience);
  const full = month * months;
  const saving = Math.max(0, full - price);
  return { full, saving, freeMonths: saving % month === 0 ? saving / month : 0 };
}

export type PlanPriceError = "invalidAmount" | "aboveMonthly";

/** What is wrong with a set of prices, by package. A longer package never costs more than its months one by one. */
export function planPriceErrors(plans: Plans): Partial<Record<PlanKey, PlanPriceError>> {
  const errors: Partial<Record<PlanKey, PlanPriceError>> = {};
  for (const plan of plans) {
    if (!Number.isInteger(plan.price) || plan.price < PLAN_PRICE_LIMITS.min || plan.price > PLAN_PRICE_LIMITS.max) errors[plan.key] = "invalidAmount";
    else if (plan.price > planMonthPrice(plans, plan.audience) * plan.months) errors[plan.key] = "aboveMonthly";
  }
  return errors;
}

/** The months a premium payment may cover: one of the packages, nothing between. */
export const PREMIUM_PACKAGE_MONTHS: readonly number[] = plansFor(PLAN_PACKAGES, "premium").map((plan) => plan.months);

/** A premium package's price for its whole period, or null when no package has that many months. */
export function premiumPackagePrice(plans: Plans, months: number): number | null {
  return plansFor(plans, "premium").find((plan) => plan.months === months)?.price ?? null;
}

/**
 * What one premium account is expected to bring in a month, for the admin
 * dashboard's estimate only: a yearly plan at a twelfth of its package, any
 * other at the one-month price.
 */
export function premiumMonthlyValue(plans: Plans, yearly: boolean): number {
  if (!yearly) return premiumPackagePrice(plans, 1)!;
  return Math.round(premiumPackagePrice(plans, YEARLY_PLAN_MONTHS)! / YEARLY_PLAN_MONTHS);
}
