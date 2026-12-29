import { Prisma, type BillingCycle, type CenterLifecycleState, type PlatformPaymentMethod, type PrismaClient } from "@prisma/client";

// Relative imports on purpose: `check:admin`, `check:notifications` and the
// seed exercise this module directly, outside the Next.js runtime.
import {
  BILLING_LIMITS,
  BILLING_STATUSES,
  addMonthsToDay,
  billingMonthRange,
  billingStatus,
  PREMIUM_REMINDER_LOOKBACK_DAYS,
  TRIAL_DAYS,
  billingToday,
  defaultOrganizationPeriod,
  isBillingDay,
  isPremiumPaymentMonths,
  organizationDue,
  organizationSubscription,
  planMonthlyValue,
  premiumBilling,
  premiumPaymentPeriod,
  type BillingPlan,
  type BillingStanding,
  type BillingStatus,
  type OrganizationDue,
  type PremiumBilling,
} from "../billing.ts";
import { confirmedPhoneWhere } from "../auth/phone-verification.ts";
import { YEARLY_PLAN_MONTHS, isPlanKey, planAudience, planByKey, planMonthPrice, type PlanKey } from "../plans.ts";
import { dateKey, dayMarker } from "../scheduling.ts";
import { foldSearchText, matchesPerson } from "../search.ts";
import { writeAuditRow } from "./audit-row.ts";
import { isPlatformAdminUser } from "./catalog-admin.ts";
import { moneyNumber, sumMoney } from "./money-sums.ts";
import { loadPlans } from "./plan-prices.ts";
import { ACCESSIBLE_CENTER, isValidLifecycleTransition, PLATFORM_CENTER, PLATFORM_ORGANIZATION, recordLifecycleChange } from "./platform.ts";
import { extendPremium, grantPremium, type PremiumWriteError } from "./premium.ts";
import { runInTransaction } from "./session-lifecycle.ts";

/**
 * **KayEdu's billing (Y21, D-Y21)** — the one module that writes
 * `OrganizationBilling` and `PlatformPayment`, and reads
 * them for `/admin/billing`. The rules (paid through, next due, the four
 * statuses) are `lib/billing.ts`'s, worked out on every read — nothing is
 * stored, nothing runs on a timer (rule 12), and nothing here ever changes a
 * centre's lifecycle state on its own.
 *
 * Every function starts by re-reading the actor and refusing `forbidden`
 * unless they are a platform admin, whatever the caller checked first (the
 * `lib/db/premium.ts` shape). Every write is one transaction with its audit
 * row, ids and amounts only (D-20 — never the notes, a reference or a void
 * reason, which live on their records):
 *  - `platform.billing.plan.set` — an organization's plan (until BUG6 also the
 *    premium price; a package's price is `lib/db/plan-prices.ts` now);
 *  - `platform.payment.record` / `platform.payment.void`.
 * A premium payment also extends `premiumUntil` **through the W6 writer**
 * (`grantPremium` / `extendPremium`, still the only writer of that column),
 * which writes its own `platform.premium.*` row — "audited both".
 *
 * Billing is KayEdu's, global: no `centerId` on any of these rows, and only
 * centre organizations (`PLATFORM_ORGANIZATION`) carry a plan — never a
 * teacher's personal one (rule 13).
 */

type Db = PrismaClient | Prisma.TransactionClient;

export const BILLING_AUDIT_ACTIONS = {
  planSet: "platform.billing.plan.set",
  paymentRecord: "platform.payment.record",
  paymentVoid: "platform.payment.void",
} as const;

/** The most rows one list reads; a platform has far fewer organizations or premium teachers. */
const LIST_CAP = 500;
/** The longest period one payment may cover. */
const MAX_PERIOD_MONTHS = BILLING_LIMITS.monthsMax;

export type BillingWriteError =
  | "forbidden"
  | "organizationNotFound"
  | "accountNotFound"
  | "paymentNotFound"
  | "noPlan"
  | "invalidPlan"
  | "invalidAmount"
  | "invalidDate"
  | "invalidMonths"
  | "paidInFuture"
  | "periodBeforeStart"
  | "periodTooLong"
  | "periodOverlap"
  | "alreadyVoided"
  | "invalidReason"
  | "invalidPackage"
  | "trialOnlyNew"
  | "stale"
  | PremiumWriteError;

export type BillingWriteResult<T = { id: string }> = ({ ok: true } & T) | { ok: false; error: BillingWriteError };

/** Thrown inside a transaction to roll it back with a typed refusal. */
class BillingAbort extends Error {
  // A declared field, not a constructor parameter property: Node's type
  // stripping (the seed and the gates run .ts directly) refuses those.
  readonly code: BillingWriteError;
  constructor(code: BillingWriteError) {
    super(code);
    this.code = code;
    this.name = "BillingAbort";
  }
}

async function guarded<T>(fn: () => Promise<BillingWriteResult<T>>): Promise<BillingWriteResult<T>> {
  try {
    return await fn();
  } catch (error) {
    if (error instanceof BillingAbort) return { ok: false, error: error.code };
    throw error;
  }
}

const day = (value: Date) => dateKey(value);

function toPlan(row: {
  monthlyPrice: number;
  periodPrice: number | null;
  cycle: BillingCycle;
  customMonths: number | null;
  billingDay: number;
  startDate: Date;
  trialFrom: Date | null;
  upfrontMonths: number | null;
  graceDays: number;
}): BillingPlan {
  return {
    monthlyPrice: row.monthlyPrice,
    periodPrice: row.periodPrice,
    cycle: row.cycle,
    customMonths: row.customMonths,
    billingDay: row.billingDay,
    startDate: day(row.startDate),
    trialFrom: row.trialFrom ? day(row.trialFrom) : null,
    upfrontMonths: row.upfrontMonths,
    graceDays: row.graceDays,
  };
}

/** The plan rule the migration's CHECK holds, before the database sees it. */
export function billingPlanError(plan: BillingPlan): "invalidPlan" | null {
  const int = (value: number) => Number.isInteger(value);
  if (!int(plan.monthlyPrice) || plan.monthlyPrice < 1 || plan.monthlyPrice > 10_000_000) return "invalidPlan";
  if (!int(plan.billingDay) || plan.billingDay < 1 || plan.billingDay > BILLING_LIMITS.billingDayMax) return "invalidPlan";
  if (!int(plan.graceDays) || plan.graceDays < 0 || plan.graceDays > BILLING_LIMITS.graceDaysMax) return "invalidPlan";
  if (plan.upfrontMonths !== null && (!int(plan.upfrontMonths) || plan.upfrontMonths < 1 || plan.upfrontMonths > BILLING_LIMITS.monthsMax)) {
    return "invalidPlan";
  }
  if ((plan.cycle === "CUSTOM") !== (plan.customMonths !== null)) return "invalidPlan";
  if (plan.customMonths !== null && (!int(plan.customMonths) || plan.customMonths < 1 || plan.customMonths > BILLING_LIMITS.monthsMax)) {
    return "invalidPlan";
  }
  if (plan.periodPrice != null && (plan.cycle === "MONTHLY" || !int(plan.periodPrice) || plan.periodPrice < 1 || plan.periodPrice > 100_000_000)) {
    return "invalidPlan";
  }
  if (!isBillingDay(plan.startDate)) return "invalidPlan";
  if (plan.trialFrom != null && (!isBillingDay(plan.trialFrom) || plan.trialFrom >= plan.startDate)) return "invalidPlan";
  return null;
}

/** A payment's period and day, checked before anything is written. */
export function paymentPeriodError(
  input: { periodFrom: string; periodTo: string; paidAt: string },
  today: string,
): BillingWriteError | null {
  if (!isBillingDay(input.periodFrom) || !isBillingDay(input.periodTo) || !isBillingDay(input.paidAt)) return "invalidDate";
  if (input.periodTo < input.periodFrom) return "invalidDate";
  if (input.paidAt > today) return "paidInFuture";
  if (input.periodTo >= addMonthsToDay(input.periodFrom, MAX_PERIOD_MONTHS)) return "periodTooLong";
  return null;
}

function amountError(amount: number): "invalidAmount" | null {
  return Number.isSafeInteger(amount) && amount >= 1 && amount <= 1_000_000_000 ? null : "invalidAmount";
}

// ── An organization's plan ─────────────────────────────────────────────────

export type BillingPlanInput = BillingPlan & { notes: string | null };

/**
 * Creates or replaces an organization's billing plan. A centre organization
 * only (`PLATFORM_ORGANIZATION`). The audit row carries the plan's numbers and
 * dates — never the notes. An unchanged plan writes nothing.
 *
 * A plan given with no `trialFrom` keeps the center's free trial (D-SUB-11):
 * moving the start date moves the trial's end, and a start on or before its
 * first day ends it.
 */
export function setOrganizationBillingPlan(
  db: Db,
  input: { actorUserId: string | null | undefined; organizationId: string; plan: BillingPlanInput },
): Promise<BillingWriteResult> {
  return guarded(() =>
    runInTransaction(db, async (tx): Promise<BillingWriteResult> => {
      if (!(await isPlatformAdminUser(tx, input.actorUserId))) return { ok: false, error: "forbidden" };
      const { notes, ...given } = input.plan;
      if (billingPlanError(given)) return { ok: false, error: "invalidPlan" };
      if (notes !== null && notes.length > BILLING_LIMITS.notesMax) return { ok: false, error: "invalidPlan" };
      const organization = await tx.organization.findFirst({
        where: { id: input.organizationId, ...PLATFORM_ORGANIZATION },
        select: { id: true, billing: true },
      });
      if (!organization) return { ok: false, error: "organizationNotFound" };
      const previous = organization.billing ? toPlan(organization.billing) : null;
      const trialFrom = given.trialFrom === undefined ? (previous?.trialFrom ?? null) : given.trialFrom;
      const plan = { ...given, periodPrice: given.periodPrice ?? null, trialFrom: trialFrom !== null && trialFrom < given.startDate ? trialFrom : null };

      const data = {
        monthlyPrice: plan.monthlyPrice,
        periodPrice: plan.periodPrice,
        cycle: plan.cycle,
        customMonths: plan.customMonths,
        billingDay: plan.billingDay,
        startDate: dayMarker(plan.startDate),
        trialFrom: plan.trialFrom ? dayMarker(plan.trialFrom) : null,
        upfrontMonths: plan.upfrontMonths,
        graceDays: plan.graceDays,
      };
      const same =
        previous !== null &&
        (Object.keys(previous) as (keyof BillingPlan)[]).every((key) => previous[key] === plan[key]) &&
        (organization.billing?.notes ?? null) === notes;
      if (same) return { ok: true, id: organization.billing!.id };

      const row = await tx.organizationBilling.upsert({
        where: { organizationId: organization.id },
        create: { organizationId: organization.id, ...data, notes, updatedById: input.actorUserId ?? null },
        update: { ...data, notes, updatedById: input.actorUserId ?? null },
        select: { id: true },
      });
      await writeAuditRow(tx, {
        centerId: null,
        actorUserId: input.actorUserId ?? null,
        action: BILLING_AUDIT_ACTIONS.planSet,
        entityType: "Organization",
        entityId: organization.id,
        before: previous,
        after: plan,
      });
      return { ok: true, id: row.id };
    }),
  );
}

// ── Payments ───────────────────────────────────────────────────────────────

export type PaymentInput = {
  amount: number;
  /** "YYYY-MM-DD", inclusive. */
  periodFrom: string;
  periodTo: string;
  method: PlatformPaymentMethod;
  reference: string | null;
  /** The day the money arrived, "YYYY-MM-DD" — today or earlier. */
  paidAt: string;
};

type Payer = { organizationId: string } | { teacherUserId: string };

/** A non-voided payment of the same payer whose period shares a day with this one. */
async function overlaps(tx: Prisma.TransactionClient, payer: Payer, from: string, to: string): Promise<boolean> {
  const found = await tx.platformPayment.findFirst({
    where: { ...payer, voidedAt: null, periodFrom: { lte: dayMarker(to) }, periodTo: { gte: dayMarker(from) } },
    select: { id: true },
  });
  return found !== null;
}

async function insertPayment(
  tx: Prisma.TransactionClient,
  actorUserId: string,
  payer: Payer,
  payment: PaymentInput,
): Promise<string> {
  if (await overlaps(tx, payer, payment.periodFrom, payment.periodTo)) throw new BillingAbort("periodOverlap");
  const row = await tx.platformPayment.create({
    data: {
      ...payer,
      amount: payment.amount,
      periodFrom: dayMarker(payment.periodFrom),
      periodTo: dayMarker(payment.periodTo),
      method: payment.method,
      reference: payment.reference,
      paidAt: dayMarker(payment.paidAt),
      recordedById: actorUserId,
    },
    select: { id: true },
  });
  await writeAuditRow(tx, {
    centerId: null,
    actorUserId,
    action: BILLING_AUDIT_ACTIONS.paymentRecord,
    entityType: "PlatformPayment",
    entityId: row.id,
    after: {
      ...payer,
      amount: payment.amount,
      periodFrom: payment.periodFrom,
      periodTo: payment.periodTo,
      method: payment.method,
      paidAt: payment.paidAt,
    },
  });
  return row.id;
}

/**
 * Records an organization's payment. It needs a plan (`noPlan`), a period that
 * starts no earlier than the plan's start and overlaps none of its live
 * payments (`periodOverlap`, under a row lock on the organization), and a day
 * paid that is not in the future. It moves the organization's "paid through"
 * date — and nothing else: no lifecycle state changes.
 */
export function recordOrganizationPayment(
  db: Db,
  input: { actorUserId: string | null | undefined; organizationId: string; payment: PaymentInput; now?: Date },
): Promise<BillingWriteResult> {
  const today = billingToday(input.now ?? new Date());
  return guarded(() =>
    runInTransaction(db, async (tx): Promise<BillingWriteResult> => {
      if (!(await isPlatformAdminUser(tx, input.actorUserId))) return { ok: false, error: "forbidden" };
      const amount = amountError(input.payment.amount);
      if (amount) return { ok: false, error: amount };
      const period = paymentPeriodError(input.payment, today);
      if (period) return { ok: false, error: period };

      // One writer at a time per organization, so two tabs can't record overlapping periods.
      await tx.$queryRaw`SELECT 1 FROM "Organization" WHERE "id" = ${input.organizationId} FOR UPDATE`;
      const organization = await tx.organization.findFirst({
        where: { id: input.organizationId, ...PLATFORM_ORGANIZATION },
        select: { id: true, billing: { select: { startDate: true } } },
      });
      if (!organization) return { ok: false, error: "organizationNotFound" };
      if (!organization.billing) return { ok: false, error: "noPlan" };
      if (input.payment.periodFrom < day(organization.billing.startDate)) return { ok: false, error: "periodBeforeStart" };

      const id = await insertPayment(tx, input.actorUserId!, { organizationId: organization.id }, input.payment);
      return { ok: true, id };
    }),
  );
}

export type PremiumPaymentInput = Omit<PaymentInput, "periodFrom" | "periodTo"> & { months: number };

/**
 * "Record premium payment" (D-Y21 item 3; BUG6): one of the packages in
 * `lib/plans.ts` — 1, 6 or 12 months, at the amount really paid — covers from the day after the current premium's last
 * day (or today, when not premium) for `months` months, and premium is moved
 * to that period's last day **through the W6 writer** — `extendPremium` when
 * a period has not ended (running, or starting later), `grantPremium` otherwise — which re-checks the admin, the date
 * (at most a yearly plan and one more: `dateTooFar`, D-BUG6-8) and the state, and audits
 * `platform.premium.*`. A 12-month payment makes the premium a yearly plan to
 * its last day (D-BUG6-2). Then the payment and `platform.payment.record`, on the
 * same transaction: a refusal anywhere writes nothing.
 */
export function recordPremiumPayment(
  db: Db,
  input: { actorUserId: string | null | undefined; userId: string; payment: PremiumPaymentInput; now?: Date },
): Promise<BillingWriteResult<{ id: string; premiumUntil: Date | null; periodTo: string }>> {
  const now = input.now ?? new Date();
  const today = billingToday(now);
  return guarded(() =>
    runInTransaction(db, async (tx): Promise<BillingWriteResult<{ id: string; premiumUntil: Date | null; periodTo: string }>> => {
      if (!(await isPlatformAdminUser(tx, input.actorUserId))) return { ok: false, error: "forbidden" };
      const { months, ...rest } = input.payment;
      if (!isPremiumPaymentMonths(months)) return { ok: false, error: "invalidMonths" };
      const amount = amountError(rest.amount);
      if (amount) return { ok: false, error: amount };

      await tx.$queryRaw`SELECT 1 FROM "User" WHERE "id" = ${input.userId} FOR UPDATE`;
      const user = await tx.user.findUnique({ where: { id: input.userId }, select: { premiumUntil: true } });
      if (!user) return { ok: false, error: "accountNotFound" };

      const period = premiumPaymentPeriod(user.premiumUntil, months, now);
      const payment: PaymentInput = { ...rest, periodFrom: period.from, periodTo: period.to };
      const periodError = paymentPeriodError(payment, today);
      if (periodError) return { ok: false, error: periodError };

      // The W6 writer — the only code that writes premiumUntil — on this transaction.
      const premium = {
        actorUserId: input.actorUserId,
        userId: input.userId,
        endDay: period.to,
        yearly: months === YEARLY_PLAN_MONTHS,
        now,
      };
      const write = period.extend ? await extendPremium(tx, premium) : await grantPremium(tx, premium);
      if (!write.ok) throw new BillingAbort(write.error);

      const id = await insertPayment(tx, input.actorUserId!, { teacherUserId: input.userId }, payment);
      return { ok: true, id, premiumUntil: write.account.premiumUntil, periodTo: period.to };
    }),
  );
}

// ── Giving a subscription (D-SUB-4) ─────────────────────────────────────────

/** What was paid with it, or null: nothing was paid now. */
export type SubscriptionPayment = Pick<PaymentInput, "method" | "reference" | "paidAt">;

/**
 * Gives a center one of its packages: its plan is set to the package, and —
 * when it was paid — the payment that covers it is recorded, both or neither.
 * `price` is what this center pays for the whole package: the package's own, or
 * a special one, which its renewals keep. Not paid: the plan alone, and the
 * reminders ask for it from its first due day.
 */
export function giveOrganizationSubscription(
  db: Db,
  input: {
    actorUserId: string | null | undefined;
    organizationId: string;
    package: string;
    price: number;
    /** The first day, for a center with no plan yet. One that has a plan goes on from it. */
    startDay: string;
    /** A free trial first (D-SUB-11): one of `TRIAL_DAYS`, for a center with no plan, and nothing paid now. */
    trialDays?: number | null;
    payment: SubscriptionPayment | null;
    now?: Date;
  },
): Promise<BillingWriteResult<{ id: string; periodTo: string | null }>> {
  const now = input.now ?? new Date();
  return guarded(() =>
    runInTransaction(db, async (tx): Promise<BillingWriteResult<{ id: string; periodTo: string | null }>> => {
      if (!(await isPlatformAdminUser(tx, input.actorUserId))) return { ok: false, error: "forbidden" };
      if (!isPlanKey(input.package) || planAudience(input.package) !== "center") return { ok: false, error: "invalidPackage" };
      const amount = amountError(input.price);
      if (amount) return { ok: false, error: amount };
      if (!isBillingDay(input.startDay)) return { ok: false, error: "invalidDate" };
      const trialDays = input.trialDays ?? null;
      if (trialDays !== null && !(TRIAL_DAYS as readonly number[]).includes(trialDays)) return { ok: false, error: "invalidPlan" };

      // The same lock a payment takes, before the plan and the payments are read.
      await tx.$queryRaw`SELECT 1 FROM "Organization" WHERE "id" = ${input.organizationId} FOR UPDATE`;
      const organization = await tx.organization.findFirst({
        where: { id: input.organizationId, ...PLATFORM_ORGANIZATION },
        select: { id: true, billing: true },
      });
      if (!organization) return { ok: false, error: "organizationNotFound" };
      if (trialDays !== null && (organization.billing || input.payment)) return { ok: false, error: "trialOnlyNew" };
      const latest = await tx.platformPayment.aggregate({ where: { organizationId: organization.id, voidedAt: null }, _max: { periodTo: true } });

      const plans = await loadPlans(tx);
      const next = organizationSubscription({
        months: planByKey(plans, input.package).months,
        price: input.price,
        monthPrice: planMonthPrice(plans, "center"),
        startDay: input.startDay,
        trialDays,
        current: organization.billing
          ? { plan: toPlan(organization.billing), latestPeriodTo: latest._max.periodTo ? day(latest._max.periodTo) : null }
          : null,
      });
      const plan = await setOrganizationBillingPlan(tx, {
        actorUserId: input.actorUserId,
        organizationId: organization.id,
        plan: { ...next.plan, notes: organization.billing?.notes ?? null },
      });
      if (!plan.ok) throw new BillingAbort(plan.error);
      if (!input.payment) return { ok: true, id: plan.id, periodTo: null };

      const paid = await recordOrganizationPayment(tx, {
        actorUserId: input.actorUserId,
        organizationId: organization.id,
        payment: { ...input.payment, amount: input.price, periodFrom: next.from, periodTo: next.to },
        now,
      });
      if (!paid.ok) throw new BillingAbort(paid.error);
      return { ok: true, id: paid.id, periodTo: next.to };
    }),
  );
}

/**
 * Gives a teacher one of the premium packages. Paid: `recordPremiumPayment`,
 * unchanged. Free of charge (`payment: null`): the same days, through the W6
 * writer alone, with no payment on record.
 */
export function givePremiumSubscription(
  db: Db,
  input: { actorUserId: string | null | undefined; userId: string; package: string; price: number; payment: SubscriptionPayment | null; now?: Date },
): Promise<BillingWriteResult<{ id: string; periodTo: string | null }>> {
  const now = input.now ?? new Date();
  return guarded(() =>
    runInTransaction(db, async (tx): Promise<BillingWriteResult<{ id: string; periodTo: string | null }>> => {
      if (!(await isPlatformAdminUser(tx, input.actorUserId))) return { ok: false, error: "forbidden" };
      if (!isPlanKey(input.package) || planAudience(input.package) !== "premium") return { ok: false, error: "invalidPackage" };
      const { months } = planByKey(await loadPlans(tx), input.package as PlanKey);
      if (input.payment) {
        return recordPremiumPayment(tx, { actorUserId: input.actorUserId, userId: input.userId, payment: { ...input.payment, amount: input.price, months }, now });
      }
      await tx.$queryRaw`SELECT 1 FROM "User" WHERE "id" = ${input.userId} FOR UPDATE`;
      const user = await tx.user.findUnique({ where: { id: input.userId }, select: { premiumUntil: true } });
      if (!user) return { ok: false, error: "accountNotFound" };
      const period = premiumPaymentPeriod(user.premiumUntil, months, now);
      const premium = { actorUserId: input.actorUserId, userId: input.userId, endDay: period.to, yearly: months === YEARLY_PLAN_MONTHS, now };
      const write = period.extend ? await extendPremium(tx, premium) : await grantPremium(tx, premium);
      if (!write.ok) return { ok: false, error: write.error };
      return { ok: true, id: input.userId, periodTo: period.to };
    }),
  );
}

/**
 * Voids a payment — never deletes or edits it (a trigger holds both). The
 * reason lives on the payment, never in the audit row. A voided organization
 * payment stops counting toward "paid through" at once. A voided premium
 * payment does **not** move `premiumUntil` (decision 7): premium is changed
 * only on Teachers, through the W6 writer.
 */
export function voidPlatformPayment(
  db: Db,
  input: { actorUserId: string | null | undefined; paymentId: string; reason: string; now?: Date },
): Promise<BillingWriteResult> {
  const now = input.now ?? new Date();
  return guarded(() =>
    runInTransaction(db, async (tx): Promise<BillingWriteResult> => {
      if (!(await isPlatformAdminUser(tx, input.actorUserId))) return { ok: false, error: "forbidden" };
      const reason = input.reason.trim();
      if (reason.length < 1 || reason.length > BILLING_LIMITS.voidReasonMax) return { ok: false, error: "invalidReason" };
      const payment = await tx.platformPayment.findUnique({
        where: { id: input.paymentId },
        select: { id: true, amount: true, voidedAt: true, organizationId: true, teacherUserId: true },
      });
      if (!payment) return { ok: false, error: "paymentNotFound" };
      if (payment.voidedAt) return { ok: false, error: "alreadyVoided" };
      const { count } = await tx.platformPayment.updateMany({
        where: { id: payment.id, voidedAt: null },
        data: { voidedAt: now, voidReason: reason, voidedById: input.actorUserId! },
      });
      if (count !== 1) return { ok: false, error: "alreadyVoided" };
      await writeAuditRow(tx, {
        centerId: null,
        actorUserId: input.actorUserId ?? null,
        action: BILLING_AUDIT_ACTIONS.paymentVoid,
        entityType: "PlatformPayment",
        entityId: payment.id,
        before: { voidedAt: null },
        after: {
          organizationId: payment.organizationId,
          teacherUserId: payment.teacherUserId,
          amount: payment.amount,
          voidedAt: now.toISOString(),
        },
      });
      return { ok: true, id: payment.id };
    }),
  );
}

// ── Standing, worked out on read ────────────────────────────────────────────

export type OrganizationStanding = {
  organizationId: string;
  plan: BillingPlan;
  due: OrganizationDue;
  standing: BillingStanding;
};

/**
 * Each organization's plan, paid through, next due and status today — one
 * read of the plans and one grouped read of the latest live period end. The
 * caller passes the ids it may know about (`null` = every centre organization).
 */
export async function organizationStandings(
  db: Db,
  organizationIds: readonly string[] | null,
  now: Date = new Date(),
): Promise<Map<string, OrganizationStanding>> {
  if (organizationIds !== null && organizationIds.length === 0) return new Map();
  const idFilter = organizationIds === null ? {} : { organizationId: { in: [...organizationIds] } };
  const plans = await db.organizationBilling.findMany({
    where: { ...idFilter, organization: PLATFORM_ORGANIZATION },
    take: LIST_CAP,
  });
  if (plans.length === 0) return new Map();
  const latest = await db.platformPayment.groupBy({
    by: ["organizationId"],
    where: { organizationId: { in: plans.map((row) => row.organizationId) }, voidedAt: null },
    _max: { periodTo: true },
  });
  const latestById = new Map(latest.map((row) => [row.organizationId, row._max.periodTo ? day(row._max.periodTo) : null]));
  const today = billingToday(now);
  return new Map(
    plans.map((row) => {
      const plan = toPlan(row);
      const due = organizationDue(plan, latestById.get(row.organizationId) ?? null);
      return [row.organizationId, { organizationId: row.organizationId, plan, due, standing: billingStatus(due.nextDue, today, plan.graceDays) }];
    }),
  );
}

/**
 * Y22 (D-Y22): the active plans' monthly total for the admin dashboard — every
 * centre organization's plan whose organization still has a live branch
 * (`ACCESSIBLE_CENTER`) and is not on a free trial (D-SUB-11), at what it brings in a month (`planMonthlyValue`:
 * the monthly price, or the period's own price over its months). Read here so this module stays the only reader of a plan.
 */
export async function activePlansMonthly(db: Db, now: Date = new Date()): Promise<{ total: number; plans: number }> {
  const plans = await db.organizationBilling.findMany({
    where: {
      organization: { ...PLATFORM_ORGANIZATION, centers: { some: ACCESSIBLE_CENTER } },
      NOT: { trialFrom: { not: null }, startDate: { gt: dayMarker(billingToday(now)) } },
    },
    select: { monthlyPrice: true, periodPrice: true, cycle: true, customMonths: true },
  });
  return { total: sumMoney(plans.map(planMonthlyValue)), plans: plans.length };
}

// ── /admin/billing ─────────────────────────────────────────────────────────

export type BillingStatusFilter = BillingStatus | "NO_PLAN";
export const BILLING_STATUS_FILTERS: readonly BillingStatusFilter[] = [...BILLING_STATUSES, "NO_PLAN"];

export type BillingBranch = { id: string; name: string; nameEn: string | null; lifecycleState: CenterLifecycleState };

/** Would the Suspend shortcut move this branch (the lifecycle table's own rule)? */
export const suspendable = (branch: { lifecycleState: CenterLifecycleState }) => isValidLifecycleTransition(branch.lifecycleState, "SUSPENDED");

export type OrganizationBillingRow = {
  organizationId: string;
  name: string;
  nameEn: string | null;
  /** The organization's live branches with their state — the Suspend shortcut's list. */
  branches: BillingBranch[];
  plan: BillingPlan | null;
  due: OrganizationDue | null;
  standing: BillingStanding | null;
  /** The default next payment: one billing period at the plan's price. */
  next: { from: string; to: string; months: number; amount: number } | null;
};

export type TeacherBillingRow = {
  userId: string;
  firstName: string;
  lastName: string;
  /** Z12 (D-Z12): the Arabic name pair (null when none yet). */
  firstNameAr: string | null;
  lastNameAr: string | null;
  email: string | null;
  premiumFrom: Date | null;
  premiumUntil: Date | null;
  /** BUG6: how far the premium is a yearly plan (`isYearlyPremium`). */
  premiumYearlyUntil: Date | null;
  premium: PremiumBilling | null;
  /** The latest period end of the teacher's live premium payments. */
  paidThrough: string | null;
};

export type BillingOverview = {
  organizations: OrganizationBillingRow[];
  teachers: TeacherBillingRow[];
  /** How many of the centers and teachers the search found stand at each status, whatever the status filter. */
  counts: Record<BillingStatusFilter, number>;
  collected: { month: string; total: number; organizations: number; premium: number; count: number };
};

const STATUS_ORDER: Record<BillingStatusFilter, number> = { OVERDUE: 0, DUE: 1, DUE_SOON: 2, PAID_UP: 3, NO_PLAN: 4 };

const statusOf = (standing: BillingStanding | null | undefined): BillingStatusFilter => standing?.status ?? "NO_PLAN";

/** The month's collected total — non-voided payments paid that Cairo month, a 64-bit sum. */
async function collectedInMonth(db: Db, month: string): Promise<BillingOverview["collected"]> {
  const { from, to } = billingMonthRange(month);
  const rows = await db.$queryRaw<{ organizations: bigint | null; premium: bigint | null; count: bigint }[]>(Prisma.sql`
    SELECT
      SUM("amount") FILTER (WHERE "organizationId" IS NOT NULL)::bigint AS "organizations",
      SUM("amount") FILTER (WHERE "teacherUserId" IS NOT NULL)::bigint AS "premium",
      COUNT(*)::bigint AS "count"
    FROM "PlatformPayment"
    WHERE "voidedAt" IS NULL AND "paidAt" >= ${dayMarker(from)}::date AND "paidAt" <= ${dayMarker(to)}::date
  `);
  const organizations = moneyNumber(rows[0]?.organizations);
  const premium = moneyNumber(rows[0]?.premium);
  return { month, organizations, premium, total: organizations + premium, count: Number(rows[0]?.count ?? 0) };
}

/** Every premium teacher's standing: anyone with a premium end, or a premium payment on record. */
async function teacherRows(db: Db, today: string): Promise<TeacherBillingRow[]> {
  const users = await db.user.findMany({
    where: { OR: [{ premiumUntil: { not: null } }, { platformPayments: { some: {} } }] },
    select: { id: true, firstName: true, lastName: true, firstNameAr: true, lastNameAr: true, email: true, premiumFrom: true, premiumUntil: true, premiumYearlyUntil: true },
    orderBy: [{ premiumUntil: "asc" }, { id: "asc" }],
    take: LIST_CAP,
  });
  if (users.length === 0) return [];
  const latest = await db.platformPayment.groupBy({
    by: ["teacherUserId"],
    where: { teacherUserId: { in: users.map((row) => row.id) }, voidedAt: null },
    _max: { periodTo: true },
  });
  const paid = new Map(latest.map((row) => [row.teacherUserId, row._max.periodTo ? day(row._max.periodTo) : null]));
  return users.map((user) => ({
    userId: user.id,
    firstName: user.firstName,
    lastName: user.lastName,
    firstNameAr: user.firstNameAr,
    lastNameAr: user.lastNameAr,
    email: user.email,
    premiumFrom: user.premiumFrom,
    premiumUntil: user.premiumUntil,
    premiumYearlyUntil: user.premiumYearlyUntil,
    premium: premiumBilling(user.premiumUntil, today),
    paidThrough: paid.get(user.id) ?? null,
  }));
}

/**
 * The billing page: every centre organization (with or without a plan) and
 * every premium teacher, each with its status, filtered by `status` and by
 * `query` (a center's name; a teacher through `lib/search.ts`); most
 * urgent first (Overdue, Due, Due soon, Paid up, No plan), then by due day.
 */
export async function billingOverview(
  db: Db,
  input: { actorUserId: string | null | undefined; status: BillingStatusFilter | null; month: string; query?: string; now?: Date },
): Promise<{ ok: true; overview: BillingOverview } | { ok: false; error: "forbidden" }> {
  if (!(await isPlatformAdminUser(db, input.actorUserId))) return { ok: false, error: "forbidden" };
  const now = input.now ?? new Date();
  const today = billingToday(now);
  const [organizations, standings, teachers, collected] = await Promise.all([
    db.organization.findMany({
      where: PLATFORM_ORGANIZATION,
      select: {
        id: true,
        name: true,
        nameEn: true,
        centers: {
          where: PLATFORM_CENTER,
          select: { id: true, name: true, nameEn: true, lifecycleState: true },
          orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        },
      },
      orderBy: [{ name: "asc" }, { id: "asc" }],
      take: LIST_CAP,
    }),
    organizationStandings(db, null, now),
    teacherRows(db, today),
    collectedInMonth(db, input.month),
  ]);

  const query = input.query?.trim() ?? "";
  const words = foldSearchText(query).split(" ").filter(Boolean);
  const named = (row: { name: string; nameEn: string | null }) => {
    const names = [row.name, row.nameEn ?? ""].map((name) => ` ${foldSearchText(name)}`);
    return words.every((word) => names.some((name) => name.includes(` ${word}`)));
  };
  const foundTeachers = teachers.filter((row) =>
    matchesPerson(query, { names: [`${row.firstName} ${row.lastName}`, `${row.firstNameAr ?? ""} ${row.lastNameAr ?? ""}`], email: row.email }),
  );
  const orgRows: OrganizationBillingRow[] = organizations.filter(named).map((organization) => {
    const found = standings.get(organization.id);
    return {
      organizationId: organization.id,
      name: organization.name,
      nameEn: organization.nameEn,
      branches: organization.centers,
      plan: found?.plan ?? null,
      due: found?.due ?? null,
      standing: found?.standing ?? null,
      next: found ? defaultOrganizationPeriod(found.plan, found.due) : null,
    };
  });
  const counts: Record<BillingStatusFilter, number> = { OVERDUE: 0, DUE: 0, DUE_SOON: 0, PAID_UP: 0, NO_PLAN: 0 };
  for (const standing of [...orgRows.map((row) => row.standing), ...foundTeachers.map((row) => row.premium)]) counts[statusOf(standing)] += 1;
  const keep = <T,>(rows: T[], standingOf: (row: T) => BillingStanding | null) =>
    input.status === null ? rows : rows.filter((row) => statusOf(standingOf(row)) === input.status);
  const urgency = (standing: BillingStanding | null, dueDay: string | null) =>
    [STATUS_ORDER[statusOf(standing)], dueDay ?? "9999-12-31"] as const;
  const byUrgency = <T,>(standingOf: (row: T) => BillingStanding | null, dueOf: (row: T) => string | null) => (a: T, b: T) => {
    const [sa, da] = urgency(standingOf(a), dueOf(a));
    const [sb, db_] = urgency(standingOf(b), dueOf(b));
    return sa - sb || da.localeCompare(db_);
  };

  return {
    ok: true,
    overview: {
      organizations: keep(orgRows, (row) => row.standing).sort(byUrgency((row) => row.standing, (row) => row.due?.nextDue ?? null)),
      teachers: keep(foundTeachers, (row) => row.premium).sort(byUrgency((row) => row.premium, (row) => row.premium?.nextDue ?? null)),
      counts,
      collected,
    },
  };
}

// ── Ending soon (D-SUB-10) ─────────────────────────────────────────────────

export type BillingAttentionRow =
  | ({ kind: "center" } & OrganizationBillingRow & { due: OrganizationDue; standing: BillingStanding; next: NonNullable<OrganizationBillingRow["next"]> })
  | ({ kind: "teacher" } & TeacherBillingRow & { premium: PremiumBilling });

/**
 * Whom to call now: every center and premium teacher whose status is Due soon,
 * Due or Overdue, by the day it falls due, the latest first in line. A center
 * whose every branch is archived is left out, and so is a premium that ended
 * more than 30 days ago (the bell's own rule).
 */
export async function billingAttention(
  db: Db,
  input: { actorUserId: string | null | undefined; now?: Date },
): Promise<{ ok: true; rows: BillingAttentionRow[] } | { ok: false; error: "forbidden" }> {
  const now = input.now ?? new Date();
  const found = await billingOverview(db, { ...input, status: null, month: billingToday(now).slice(0, 7), now });
  if (!found.ok) return found;
  const rows: BillingAttentionRow[] = [];
  for (const row of found.overview.organizations) {
    const { due, standing, next } = row;
    if (!due || !standing || !next || standing.status === "PAID_UP" || row.branches.every((branch) => branch.lifecycleState === "ARCHIVED")) continue;
    rows.push({ kind: "center", ...row, due, standing, next });
  }
  for (const row of found.overview.teachers) {
    const { premium } = row;
    if (!premium || premium.status === "PAID_UP" || -premium.daysUntilDue > PREMIUM_REMINDER_LOOKBACK_DAYS) continue;
    rows.push({ kind: "teacher", ...row, premium });
  }
  const dueDay = (row: BillingAttentionRow) => (row.kind === "center" ? row.due.nextDue : row.premium.nextDue);
  return { ok: true, rows: rows.sort((a, b) => dueDay(a).localeCompare(dueDay(b))) };
}

// ── Whom to write to (D-SUB-9) ─────────────────────────────────────────────

/** The phone a message about a payment goes to, when there is one, and the language it is written in. */
export type BillingContact = { phone: string | null; locale: "ar" | "en" };

/**
 * A center's contact is its Owner's: the phone on the Owner's own record at a
 * branch, else their account's phone; a teacher's is their account's. An
 * account's phone counts only when it may address its person
 * (`confirmedPhoneWhere`). Nobody found = no phone: WhatsApp then asks whom to
 * send it to. For the platform admin's screens only.
 */
export async function billingContacts(
  db: Db,
  input: { actorUserId: string | null | undefined; organizationIds: readonly string[]; userIds: readonly string[] },
): Promise<Map<string, BillingContact>> {
  const contacts = new Map<string, BillingContact>();
  if (!(await isPlatformAdminUser(db, input.actorUserId))) return contacts;
  const owners = input.organizationIds.length
    ? await db.membership.findMany({
        where: { role: "OWNER", active: true, center: { ...PLATFORM_CENTER, organizationId: { in: [...input.organizationIds] } } },
        select: { userId: true, phone: true, center: { select: { organizationId: true } } },
        orderBy: [{ joinedAt: "asc" }, { id: "asc" }],
      })
    : [];
  const userIds = [...new Set([...input.userIds, ...owners.map((row) => row.userId)])];
  const users = userIds.length ? await db.user.findMany({ where: { id: { in: userIds } }, select: { id: true, locale: true } }) : [];
  const phones = userIds.length ? await db.user.findMany({ where: { id: { in: userIds }, ...confirmedPhoneWhere() }, select: { id: true, phone: true } }) : [];
  const localeOf = new Map(users.map((row) => [row.id, row.locale === "ar" ? ("ar" as const) : ("en" as const)]));
  const phoneOf = new Map(phones.map((row) => [row.id, row.phone]));
  for (const owner of owners) {
    const id = owner.center.organizationId;
    const phone = owner.phone ?? phoneOf.get(owner.userId) ?? null;
    const before = contacts.get(id);
    if (!before || (!before.phone && phone)) contacts.set(id, { phone, locale: localeOf.get(owner.userId) ?? "ar" });
  }
  for (const id of input.userIds) contacts.set(id, { phone: phoneOf.get(id) ?? null, locale: localeOf.get(id) ?? "ar" });
  return contacts;
}

// ── One payment, and its history ───────────────────────────────────────────

export type PlatformPaymentRow = {
  id: string;
  /** The number on its receipt (`receiptNumber`). */
  receiptNo: number;
  /** How many pictures and notes are kept with it. */
  proofs: number;
  amount: number;
  periodFrom: string;
  periodTo: string;
  method: PlatformPaymentMethod;
  reference: string | null;
  paidAt: string;
  createdAt: Date;
  recordedBy: { firstName: string; lastName: string };
  voidedAt: Date | null;
  voidReason: string | null;
  voidedBy: { firstName: string; lastName: string } | null;
};

const PAYMENT_SELECT = {
  id: true,
  receiptNo: true,
  _count: { select: { proofs: true } },
  amount: true,
  periodFrom: true,
  periodTo: true,
  method: true,
  reference: true,
  paidAt: true,
  createdAt: true,
  voidedAt: true,
  voidReason: true,
  recordedBy: { select: { firstName: true, lastName: true, firstNameAr: true, lastNameAr: true } },
  voidedBy: { select: { firstName: true, lastName: true, firstNameAr: true, lastNameAr: true } },
} as const;

function toPaymentRow(row: Prisma.PlatformPaymentGetPayload<{ select: typeof PAYMENT_SELECT }>): PlatformPaymentRow {
  return {
    id: row.id,
    receiptNo: row.receiptNo,
    proofs: row._count.proofs,
    amount: row.amount,
    periodFrom: day(row.periodFrom),
    periodTo: day(row.periodTo),
    method: row.method,
    reference: row.reference,
    paidAt: day(row.paidAt),
    createdAt: row.createdAt,
    recordedBy: row.recordedBy,
    voidedAt: row.voidedAt,
    voidReason: row.voidReason,
    voidedBy: row.voidedBy,
  };
}

export type PlatformPaymentDetail = {
  payment: PlatformPaymentRow;
  payer:
    | { kind: "center"; id: string; name: string; nameEn: string | null }
    | { kind: "teacher"; id: string; firstName: string; lastName: string; firstNameAr: string | null; lastNameAr: string | null };
  /** KayEdu's own, newest last: never on the receipt. */
  kept: { id: string; hasImage: boolean; note: string | null; createdAt: Date }[];
};

/** One payment with who paid it and what is kept with it: its page and its receipt. */
export async function platformPaymentDetail(
  db: Db,
  input: { actorUserId: string | null | undefined; paymentId: string },
): Promise<{ ok: true; detail: PlatformPaymentDetail | null } | { ok: false; error: "forbidden" }> {
  if (!(await isPlatformAdminUser(db, input.actorUserId))) return { ok: false, error: "forbidden" };
  const row = await db.platformPayment.findUnique({
    where: { id: input.paymentId },
    select: {
      ...PAYMENT_SELECT,
      organization: { select: { id: true, name: true, nameEn: true } },
      teacher: { select: { id: true, firstName: true, lastName: true, firstNameAr: true, lastNameAr: true } },
      proofs: { select: { id: true, imageKey: true, note: true, createdAt: true }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] },
    },
  });
  if (!row) return { ok: true, detail: null };
  return {
    ok: true,
    detail: {
      payment: toPaymentRow(row),
      payer: row.organization ? { kind: "center", ...row.organization } : { kind: "teacher", ...row.teacher! },
      kept: row.proofs.map((proof) => ({ id: proof.id, hasImage: proof.imageKey !== null, note: proof.note, createdAt: proof.createdAt })),
    },
  };
}

/** How many payments a history shows (newest period first); a decade of monthly payments fits. */
const HISTORY_CAP = 200;

export type OrganizationBillingDetail = {
  row: OrganizationBillingRow;
  notes: string | null;
  payments: PlatformPaymentRow[];
};

/** One organization's plan, standing, branches and payment history (voided ones included, marked). */
export async function organizationBillingDetail(
  db: Db,
  input: { actorUserId: string | null | undefined; organizationId: string; now?: Date },
): Promise<{ ok: true; detail: OrganizationBillingDetail | null } | { ok: false; error: "forbidden" }> {
  if (!(await isPlatformAdminUser(db, input.actorUserId))) return { ok: false, error: "forbidden" };
  const now = input.now ?? new Date();
  const organization = await db.organization.findFirst({
    where: { id: input.organizationId, ...PLATFORM_ORGANIZATION },
    select: {
      id: true,
      name: true,
      nameEn: true,
      billing: { select: { notes: true } },
      centers: {
        where: PLATFORM_CENTER,
        select: { id: true, name: true, nameEn: true, lifecycleState: true },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      },
    },
  });
  if (!organization) return { ok: true, detail: null };
  const [standings, payments] = await Promise.all([
    organizationStandings(db, [organization.id], now),
    db.platformPayment.findMany({
      where: { organizationId: organization.id },
      select: PAYMENT_SELECT,
      orderBy: [{ periodTo: "desc" }, { createdAt: "desc" }],
      take: HISTORY_CAP,
    }),
  ]);
  const found = standings.get(organization.id);
  return {
    ok: true,
    detail: {
      row: {
        organizationId: organization.id,
        name: organization.name,
        nameEn: organization.nameEn,
        branches: organization.centers,
        plan: found?.plan ?? null,
        due: found?.due ?? null,
        standing: found?.standing ?? null,
        next: found ? defaultOrganizationPeriod(found.plan, found.due) : null,
      },
      notes: organization.billing?.notes ?? null,
      payments: payments.map(toPaymentRow),
    },
  };
}

export type TeacherBillingDetail = { row: TeacherBillingRow; payments: PlatformPaymentRow[] };

/** One account's premium standing and premium payment history. */
export async function teacherBillingDetail(
  db: Db,
  input: { actorUserId: string | null | undefined; userId: string; now?: Date },
): Promise<{ ok: true; detail: TeacherBillingDetail | null } | { ok: false; error: "forbidden" }> {
  if (!(await isPlatformAdminUser(db, input.actorUserId))) return { ok: false, error: "forbidden" };
  const now = input.now ?? new Date();
  const user = await db.user.findUnique({
    where: { id: input.userId },
    select: { id: true, firstName: true, lastName: true, firstNameAr: true, lastNameAr: true, email: true, premiumFrom: true, premiumUntil: true, premiumYearlyUntil: true },
  });
  if (!user) return { ok: true, detail: null };
  const payments = await db.platformPayment.findMany({
    where: { teacherUserId: user.id },
    select: PAYMENT_SELECT,
    orderBy: [{ periodTo: "desc" }, { createdAt: "desc" }],
    take: HISTORY_CAP,
  });
  const live = payments.filter((row) => row.voidedAt === null).map((row) => day(row.periodTo)).sort();
  return {
    ok: true,
    detail: {
      row: {
        userId: user.id,
        firstName: user.firstName,
        lastName: user.lastName,
        firstNameAr: user.firstNameAr,
        lastNameAr: user.lastNameAr,
        email: user.email,
        premiumFrom: user.premiumFrom,
        premiumUntil: user.premiumUntil,
        premiumYearlyUntil: user.premiumYearlyUntil,
        premium: premiumBilling(user.premiumUntil, billingToday(now)),
        paidThrough: live.at(-1) ?? null,
      },
      payments: payments.map(toPaymentRow),
    },
  };
}

// ── The Suspend shortcut ────────────────────────────────────────────────────

/**
 * "Suspend" on an overdue organization (D-Y21 item 2): the admin's own,
 * deliberate action — never automatic. Each live branch that may move to
 * SUSPENDED (`isValidLifecycleTransition`) does, with the same
 * `platform.center.lifecycle.transition` row the branch page's control writes,
 * on one transaction; a branch already suspended or archived is left alone.
 */
export function suspendOrganizationBranches(
  db: Db,
  input: { actorUserId: string | null | undefined; organizationId: string },
): Promise<BillingWriteResult<{ id: string; suspended: number }>> {
  return guarded(() =>
    runInTransaction(db, async (tx): Promise<BillingWriteResult<{ id: string; suspended: number }>> => {
      if (!(await isPlatformAdminUser(tx, input.actorUserId))) return { ok: false, error: "forbidden" };
      const organization = await tx.organization.findFirst({
        where: { id: input.organizationId, ...PLATFORM_ORGANIZATION },
        select: { id: true, centers: { where: PLATFORM_CENTER, select: { id: true, lifecycleState: true } } },
      });
      if (!organization) return { ok: false, error: "organizationNotFound" };
      let suspended = 0;
      for (const center of organization.centers) {
        if (!isValidLifecycleTransition(center.lifecycleState, "SUSPENDED")) continue;
        const { count } = await tx.center.updateMany({
          where: { id: center.id, lifecycleState: center.lifecycleState },
          data: { lifecycleState: "SUSPENDED" },
        });
        if (count !== 1) throw new BillingAbort("stale");
        // BUG4: the same record and audit row the branch page writes; Billing asks no reason, it is one.
        await recordLifecycleChange(tx, {
          centerId: center.id,
          from: center.lifecycleState,
          to: "SUSPENDED",
          actorUserId: input.actorUserId!,
          reason: null,
          fromBilling: true,
        });
        suspended += 1;
      }
      return { ok: true, id: organization.id, suspended };
    }),
  );
}
