/**
 * **KayEdu's packages (BUG6, D-BUG6-1)** — the one place a price is written.
 * Amounts are integer piastres (rule 2). To change a price, change it here:
 * the Plans section, the contact form, "Record premium payment" and the admin
 * dashboard all read this file, and no price is typed anywhere else.
 *
 * A package is what KayEdu asks for; a payment keeps the amount that was
 * really paid (`PlatformPayment.amount`), so a new price never changes an old
 * payment. Pure and safe in the browser: the prices are public.
 */

/** Who a package is for. */
export const PLAN_AUDIENCES = ["center", "premium"] as const;
export type PlanAudience = (typeof PLAN_AUDIENCES)[number];

export type PlanPackage = {
  /** The key a link carries (`/contact?plan=…`). Never shown to a person. */
  key: string;
  audience: PlanAudience;
  months: number;
  /** Piastres for the whole period. */
  price: number;
};

export const PLAN_PACKAGES = [
  { key: "center-1", audience: "center", months: 1, price: 100_000 },
  { key: "center-6", audience: "center", months: 6, price: 500_000 },
  { key: "premium-1", audience: "premium", months: 1, price: 18_000 },
  { key: "premium-6", audience: "premium", months: 6, price: 80_000 },
  { key: "premium-12", audience: "premium", months: 12, price: 150_000 },
] as const satisfies readonly PlanPackage[];

export type PlanKey = (typeof PLAN_PACKAGES)[number]["key"];

/** Months KayEdu gives free at the start. A center's first month; nothing for a teacher. */
export const FREE_MONTHS: Record<PlanAudience, number> = { center: 1, premium: 0 };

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

export function planByKey(key: PlanKey): PlanPackage {
  return PLAN_PACKAGES.find((plan) => plan.key === key)!;
}

export function plansFor(audience: PlanAudience): (PlanPackage & { key: PlanKey })[] {
  return PLAN_PACKAGES.filter((plan) => plan.audience === audience);
}

/** The months a premium payment may cover: one of the packages, nothing between. */
export const PREMIUM_PACKAGE_MONTHS: readonly number[] = plansFor("premium").map((plan) => plan.months);

/** A premium package's price for its whole period, or null when no package has that many months. */
export function premiumPackagePrice(months: number): number | null {
  return plansFor("premium").find((plan) => plan.months === months)?.price ?? null;
}

/**
 * What one premium account is expected to bring in a month, for the admin
 * dashboard's estimate only: a yearly plan at a twelfth of its package, any
 * other at the one-month price.
 */
export function premiumMonthlyValue(yearly: boolean): number {
  if (!yearly) return premiumPackagePrice(1)!;
  return Math.round(premiumPackagePrice(YEARLY_PLAN_MONTHS)! / YEARLY_PLAN_MONTHS);
}
