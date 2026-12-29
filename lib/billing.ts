// Relative imports on purpose: `check:admin`, `check:notifications` and the
// seed run this module directly, outside the Next.js runtime.
import { hasPremiumPeriod, premiumEndDay } from "./auth/premium.ts";
import { PREMIUM_PACKAGE_MONTHS } from "./plans.ts";
import { DEFAULT_TIMEZONE, addDays, addMonthsToDay, dateKey, dayMarker, daysBetween, todayInTimezone } from "./scheduling.ts";

export { addMonthsToDay };

/**
 * **KayEdu's own billing (Y21, D-Y21)** — pure rules, no database.
 *
 * An organization may have a billing plan (`OrganizationBilling`) — for
 * invoicing and reminders **only**: nothing here, or anywhere, switches a
 * feature on or off for it (module entitlements stay rejected, docs/00 §8).
 * KayEdu records what it was paid (`PlatformPayment`), and every status is
 * worked out on read from the plan, the payments and Cairo's today — no
 * stored status, no job (rule 12). A status never changes a centre's
 * lifecycle state: suspending stays the admin's own action.
 *
 * Days are "YYYY-MM-DD" keys, Cairo calendar days (the platform's zone, as
 * premium's).
 *
 * - **Paid through** = the latest `periodTo` of the payer's non-voided
 *   payments; with none, the end of the months paid upfront at the start
 *   (the day before the first due day), or nothing.
 * - **Next due** = the day after "paid through"; with nothing paid at all,
 *   the first billing day on or after the start (+ the upfront months).
 * - **Status** (`billingStatus`): Paid up (more than 7 days to the due day) ·
 *   Due soon (1–7 days) · Due (the due day, and through the grace days) ·
 *   Overdue (past due plus grace).
 *
 * A premium teacher reads the same four statuses from `premiumUntil`: the
 * "due day" is the first day without premium (the day after its last day),
 * with a fixed 7-day grace for the label only — the entitlement itself still
 * ends at `premiumUntil` (D-W15, unchanged).
 */

export const BILLING_TIMEZONE = DEFAULT_TIMEZONE;

export const BILLING_CYCLES = ["MONTHLY", "QUARTERLY", "YEARLY", "CUSTOM"] as const;
export type BillingCycleValue = (typeof BILLING_CYCLES)[number];

export const PLATFORM_PAYMENT_METHODS = ["INSTAPAY", "MOBILE_WALLET", "CASH", "BANK_TRANSFER", "CHEQUE", "OTHER"] as const;
export type PlatformPaymentMethodValue = (typeof PLATFORM_PAYMENT_METHODS)[number];

/** How long a center's free trial may be (D-SUB-11). The admin can move its end by editing the plan's start date. */
export const TRIAL_DAYS = [7, 14, 30] as const;
export const DEFAULT_TRIAL_DAYS = 14;

export const BILLING_STATUSES = ["PAID_UP", "DUE_SOON", "DUE", "OVERDUE"] as const;
export type BillingStatus = (typeof BILLING_STATUSES)[number];

/** "Due soon" = the due day is this many days away or fewer (and not yet reached). */
export const BILLING_DUE_SOON_DAYS = 7;
/** An organization's grace days when the plan does not say otherwise. */
export const BILLING_DEFAULT_GRACE_DAYS = 7;
/** A premium teacher's grace, for the status label only (premium itself ends at `premiumUntil`). */
export const PREMIUM_BILLING_GRACE_DAYS = 7;
/**
 * A premium that ended longer ago than this rings no bell any more — neither
 * the teacher's "Premium ended" nor the admin's "overdue". It stays on the
 * billing page with its status; the bell is for what is current.
 */
export const PREMIUM_REMINDER_LOOKBACK_DAYS = 30;

/** The bounds the migration's CHECKs hold. */
export const BILLING_LIMITS = {
  billingDayMax: 28,
  graceDaysMax: 90,
  monthsMax: 36,
  notesMax: 2000,
  referenceMax: 200,
  voidReasonMax: 500,
  /** Pictures and notes kept with one payment (D-SUB-8). */
  proofsMax: 6,
  proofNoteMax: 500,
} as const;

export type BillingPlan = {
  monthlyPrice: number;
  /** One price for the whole period, when it is not the monthly price × the months (D-SUB-3). Never on a MONTHLY plan. */
  periodPrice?: number | null;
  cycle: BillingCycleValue;
  customMonths: number | null;
  billingDay: number;
  /** "YYYY-MM-DD": the first paid day. */
  startDate: string;
  /** A free trial's first day (D-SUB-11); it runs to the day before `startDate`. */
  trialFrom?: string | null;
  upfrontMonths: number | null;
  graceDays: number;
};

/** Months one billing period covers. */
export function cycleMonths(cycle: BillingCycleValue, customMonths: number | null): number {
  switch (cycle) {
    case "MONTHLY":
      return 1;
    case "QUARTERLY":
      return 3;
    case "YEARLY":
      return 12;
    case "CUSTOM":
      return customMonths ?? 1;
  }
}

/** What one billing period of a plan costs: its own price, else the monthly price × its months. */
export function periodAmount(plan: Pick<BillingPlan, "monthlyPrice" | "periodPrice" | "cycle" | "customMonths">): number {
  return plan.periodPrice ?? plan.monthlyPrice * cycleMonths(plan.cycle, plan.customMonths);
}

/** What a plan brings in a month, for the dashboard's estimate only. */
export function planMonthlyValue(plan: Pick<BillingPlan, "monthlyPrice" | "periodPrice" | "cycle" | "customMonths">): number {
  return Math.round(periodAmount(plan) / cycleMonths(plan.cycle, plan.customMonths));
}

/** A real calendar day "YYYY-MM-DD" (rejects 2026-02-30). */
export function isBillingDay(day: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return false;
  return dateKey(dayMarker(day)) === day;
}

/** `day` moved by whole days. */
export function shiftDay(day: string, days: number): string {
  return dateKey(addDays(dayMarker(day), days));
}

/** Whole days from `from` to `to` (negative when `to` is earlier). */
export function daysFromTo(from: string, to: string): number {
  return daysBetween(dayMarker(from), dayMarker(to));
}

/** Cairo's today, "YYYY-MM-DD". */
export function billingToday(now: Date = new Date()): string {
  return dateKey(todayInTimezone(BILLING_TIMEZONE, now));
}

/** The last day of a center's free trial, or null when it has none or it is over (D-SUB-11). */
export function trialEndDay(plan: Pick<BillingPlan, "startDate" | "trialFrom">, today: string): string | null {
  return plan.trialFrom && today < plan.startDate ? shiftDay(plan.startDate, -1) : null;
}

/** A receipt's number as people read it: `KE-000123` (D-SUB-7). */
export function receiptNumber(receiptNo: number): string {
  return `KE-${String(receiptNo).padStart(6, "0")}`;
}

/** The first day on or after `day` whose day of the month is `billingDay` (1–28, so every month has it). */
export function nextBillingDayOnOrAfter(day: string, billingDay: number): string {
  const [year, month, date] = day.split("-").map(Number);
  if (date <= billingDay) return dateKey(new Date(Date.UTC(year, month - 1, billingDay)));
  return dateKey(new Date(Date.UTC(year, month, billingDay)));
}

/** The first due day of a plan with nothing paid: the first billing day on or after the start plus its upfront months. */
export function firstDueDay(plan: Pick<BillingPlan, "startDate" | "upfrontMonths" | "billingDay">): string {
  const coveredFrom = plan.upfrontMonths ? addMonthsToDay(plan.startDate, plan.upfrontMonths) : plan.startDate;
  return nextBillingDayOnOrAfter(coveredFrom, plan.billingDay);
}

export type OrganizationDue = {
  /** The last covered day, or null when nothing is paid or prepaid. */
  paidThrough: string | null;
  /** The first unpaid day — the day the next payment is due. */
  nextDue: string;
};

/**
 * Paid through and next due for an organization: `latestPeriodTo` is the
 * latest `periodTo` of its non-voided payments (null when it has none).
 */
export function organizationDue(plan: BillingPlan, latestPeriodTo: string | null): OrganizationDue {
  const first = firstDueDay(plan);
  const prepaidThrough = plan.upfrontMonths ? shiftDay(first, -1) : null;
  const candidates = [latestPeriodTo, prepaidThrough].filter((day): day is string => day !== null);
  if (candidates.length === 0) return { paidThrough: null, nextDue: first };
  const paidThrough = candidates.sort().at(-1)!;
  // A payment that ended before the first due day leaves the first due day standing.
  const afterPaid = shiftDay(paidThrough, 1);
  return { paidThrough, nextDue: afterPaid > first ? afterPaid : first };
}

export type BillingStanding = {
  status: BillingStatus;
  /** Days from today to the due day: positive ahead, 0 on it, negative past it. */
  daysUntilDue: number;
};

/**
 * The one status rule (D-Y21 item 2), at its boundaries: more than 7 days
 * ahead → Paid up; 1–7 days ahead → Due soon; from the due day through
 * `graceDays` days after it → Due; later → Overdue.
 */
export function billingStatus(nextDue: string, today: string, graceDays: number): BillingStanding {
  const daysUntilDue = daysFromTo(today, nextDue);
  if (daysUntilDue > BILLING_DUE_SOON_DAYS) return { status: "PAID_UP", daysUntilDue };
  if (daysUntilDue >= 1) return { status: "DUE_SOON", daysUntilDue };
  if (-daysUntilDue <= graceDays) return { status: "DUE", daysUntilDue };
  return { status: "OVERDUE", daysUntilDue };
}

export type PremiumBilling = {
  /** The last premium day (Cairo). */
  endDay: string;
  /** The first day without premium — its "due day". */
  nextDue: string;
} & BillingStanding;

/** A premium account's standing, or null for an account that has never had premium (or had it revoked). */
export function premiumBilling(premiumUntil: Date | null, today: string): PremiumBilling | null {
  if (!premiumUntil) return null;
  const endDay = premiumEndDay(premiumUntil);
  const nextDue = shiftDay(endDay, 1);
  const standing = billingStatus(nextDue, today, PREMIUM_BILLING_GRACE_DAYS);
  // D-Y21 (7): premium is "ending soon" from 7 days before its LAST day — one
  // day earlier than the due-day count gives (the due day is the day after).
  if (standing.status === "PAID_UP" && daysFromTo(today, endDay) <= BILLING_DUE_SOON_DAYS) {
    return { endDay, nextDue, status: "DUE_SOON", daysUntilDue: standing.daysUntilDue };
  }
  return { endDay, nextDue, ...standing };
}

/**
 * What a new organization payment covers by default: from the next due day,
 * one billing period (the cycle's months), at the period's price (`periodAmount`).
 * The admin may change every part of it.
 */
export function defaultOrganizationPeriod(plan: BillingPlan, due: OrganizationDue): { from: string; to: string; months: number; amount: number } {
  const months = cycleMonths(plan.cycle, plan.customMonths);
  const from = due.nextDue;
  return { from, to: shiftDay(addMonthsToDay(from, months), -1), months, amount: periodAmount(plan) };
}

/**
 * The plan a center has once it is given a package (D-SUB-3), and what a
 * payment for it covers. A center that has a plan keeps its start, billing day,
 * grace days and upfront months, and pays from its next due day; a new one
 * starts on `startDay` and pays from there, or from the day its free trial
 * ends (`trialDays`, D-SUB-11; never for one that has a plan). The browser's
 * summary and the writer both read this, so they cannot disagree.
 */
export function organizationSubscription(input: {
  months: number;
  /** What the center pays for the whole package. */
  price: number;
  /** The one-month price in force: what the plan calls its monthly price when the package is longer. */
  monthPrice: number;
  startDay: string;
  trialDays?: number | null;
  current: { plan: BillingPlan; latestPeriodTo: string | null } | null;
}): { plan: BillingPlan; from: string; to: string; firstDue: string } {
  const { months, price, current } = input;
  const single = months === 1;
  const trialDays = current ? null : (input.trialDays ?? null);
  const startDate = current?.plan.startDate ?? (trialDays ? shiftDay(input.startDay, trialDays) : input.startDay);
  const plan: BillingPlan = {
    monthlyPrice: single ? price : input.monthPrice,
    periodPrice: single ? null : price,
    cycle: single ? "MONTHLY" : "CUSTOM",
    customMonths: single ? null : months,
    billingDay: current?.plan.billingDay ?? Math.min(Number(startDate.slice(8)), BILLING_LIMITS.billingDayMax),
    startDate,
    trialFrom: current ? (current.plan.trialFrom ?? null) : trialDays ? input.startDay : null,
    upfrontMonths: current?.plan.upfrontMonths ?? null,
    graceDays: current?.plan.graceDays ?? BILLING_DEFAULT_GRACE_DAYS,
  };
  const firstDue = organizationDue(plan, current?.latestPeriodTo ?? null).nextDue;
  const from = current ? firstDue : startDate;
  return { plan, from, to: shiftDay(addMonthsToDay(from, months), -1), firstDue };
}

/**
 * What a premium payment of `months` covers: from the day after the current
 * period's last day when it has not ended (running, or — AA2 — granted and
 * starting later), otherwise from today; to the
 * day before the same date `months` later. Its `to` is the new last premium
 * day the W6 writer is asked for (`grantPremium` / `extendPremium`).
 */
export function premiumPaymentPeriod(
  premiumUntil: Date | null,
  months: number,
  now: Date = new Date(),
): { from: string; to: string; extend: boolean } {
  const today = billingToday(now);
  // The one premium module (lib/auth/premium.ts) — never a second comparison here.
  const active = hasPremiumPeriod({ premiumUntil }, now);
  const from = active ? shiftDay(premiumEndDay(premiumUntil!), 1) : today;
  return { from, to: shiftDay(addMonthsToDay(from, months), -1), extend: active };
}

/** The months a premium payment may cover (BUG6): one of the packages in `lib/plans.ts`. */
export function isPremiumPaymentMonths(months: number): boolean {
  return PREMIUM_PACKAGE_MONTHS.includes(months);
}

/** The Cairo month "YYYY-MM" containing `day`, and its first and last days. */
export function billingMonthRange(month: string): { from: string; to: string } {
  const from = `${month}-01`;
  return { from, to: shiftDay(addMonthsToDay(from, 1), -1) };
}

/** A month key "YYYY-MM" that is a real month. */
export function isBillingMonth(month: string): boolean {
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(month);
}

/**
 * Y22 (D-Y22): what an organization owes today — every billing period that
 * has started since its next due day and is still unpaid, at the plan's price
 * (the dashboard's overdue total). One period started → its amount; a plan
 * three months behind on a monthly cycle → three months. Zero when the next
 * due day is still ahead. Capped at 120 periods.
 */
export function owedThrough(plan: BillingPlan, due: OrganizationDue, today: string): { periods: number; amount: number } {
  const months = cycleMonths(plan.cycle, plan.customMonths);
  let periods = 0;
  while (periods < 120 && addMonthsToDay(due.nextDue, months * periods) <= today) periods += 1;
  return { periods, amount: periods * periodAmount(plan) };
}
