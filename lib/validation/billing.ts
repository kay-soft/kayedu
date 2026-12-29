import { z } from "zod";

// Relative imports on purpose — `check:admin` parses through the real schemas
// outside the Next.js runtime (the lib/validation/admin.ts reasoning).
import { localeSchema } from "./auth.ts";
import { BILLING_CYCLES, BILLING_LIMITS, PLATFORM_PAYMENT_METHODS, TRIAL_DAYS, isBillingDay, isBillingMonth, isPremiumPaymentMonths } from "../billing.ts";
import { PLAN_PACKAGES, isPlanKey, planAudience, type PlanKey } from "../plans.ts";
import { MAX_PIASTRES, MAX_PRICE_PIASTRES, parseEgpToPiastres } from "../money.ts";

/**
 * The billing page's inputs (Y21, D-Y21). Messages are keys under
 * `AdminBilling.errors`. Money is typed in EGP and parsed once into integer
 * piastres (`lib/money.ts`, rule 2). The writers in `lib/db/billing.ts`
 * re-check every rule; these only answer the form early.
 */

const id = z.string().trim().min(1, "notFound").max(64, "notFound");

const egp = (max: number) =>
  z
    .string()
    .trim()
    .min(1, "required")
    .transform((value, ctx) => {
      const piastres = parseEgpToPiastres(value, max);
      if (piastres === null || piastres <= 0) {
        ctx.addIssue({ code: "custom", message: "invalidAmount" });
        return z.NEVER;
      }
      return piastres;
    });

const day = z.string().trim().min(1, "required").refine(isBillingDay, "invalidDate");

const wholeNumber = (min: number, max: number) =>
  z
    .string()
    .trim()
    .min(1, "required")
    .regex(/^\d{1,3}$/, "invalidNumber")
    .transform(Number)
    .refine((value) => value >= min && value <= max, "invalidNumber");

const optionalWholeNumber = (min: number, max: number) =>
  z
    .string()
    .trim()
    .default("")
    .transform((value, ctx) => {
      if (value === "") return null;
      const parsed = /^\d{1,3}$/.test(value) ? Number(value) : NaN;
      if (!(parsed >= min && parsed <= max)) {
        ctx.addIssue({ code: "custom", message: "invalidNumber" });
        return z.NEVER;
      }
      return parsed;
    });

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, "tooLong")
    .default("")
    .transform((value) => (value.length > 0 ? value : null));

export const billingPlanSchema = z
  .object({
    locale: localeSchema,
    organizationId: id,
    monthlyPrice: egp(MAX_PRICE_PIASTRES),
    // Empty = the monthly price × the months. A monthly plan has none.
    periodPrice: z
      .string()
      .trim()
      .default("")
      .transform((value, ctx) => {
        if (value === "") return null;
        const piastres = parseEgpToPiastres(value, MAX_PRICE_PIASTRES * 10);
        if (piastres === null || piastres <= 0) {
          ctx.addIssue({ code: "custom", message: "invalidAmount" });
          return z.NEVER;
        }
        return piastres;
      }),
    cycle: z.enum(BILLING_CYCLES, { error: "required" }),
    customMonths: optionalWholeNumber(1, BILLING_LIMITS.monthsMax),
    billingDay: wholeNumber(1, BILLING_LIMITS.billingDayMax),
    startDate: day,
    upfrontMonths: optionalWholeNumber(1, BILLING_LIMITS.monthsMax),
    graceDays: wholeNumber(0, BILLING_LIMITS.graceDaysMax),
    notes: optionalText(BILLING_LIMITS.notesMax),
  })
  .superRefine((value, ctx) => {
    if (value.cycle === "CUSTOM" && value.customMonths === null) {
      ctx.addIssue({ code: "custom", path: ["customMonths"], message: "required" });
    }
  })
  .transform((value) => ({
    ...value,
    customMonths: value.cycle === "CUSTOM" ? value.customMonths : null,
    periodPrice: value.cycle === "MONTHLY" ? null : value.periodPrice,
  }));

/** What is kept to remember a payment by (D-SUB-8); its picture is a file, read by the action. */
const proofNote = z
  .string()
  .trim()
  .max(BILLING_LIMITS.proofNoteMax, "proofNoteTooLong")
  .default("")
  .transform((value) => (value.length > 0 ? value : null));

const paymentFields = {
  locale: localeSchema,
  proofNote,
  amount: egp(MAX_PIASTRES),
  method: z.enum(PLATFORM_PAYMENT_METHODS, { error: "required" }),
  reference: optionalText(BILLING_LIMITS.referenceMax),
  paidAt: day,
};

export const billingOrganizationPaymentSchema = z
  .object({
    ...paymentFields,
    organizationId: id,
    periodFrom: day,
    periodTo: day,
  })
  .superRefine((value, ctx) => {
    if (value.periodTo < value.periodFrom) ctx.addIssue({ code: "custom", path: ["periodTo"], message: "endBeforeStart" });
  });

export const billingPremiumPaymentSchema = z.object({
  ...paymentFields,
  userId: id,
  // One of the packages (lib/plans.ts): 1, 6 or 12.
  months: wholeNumber(1, 12).refine(isPremiumPaymentMonths, "invalidMonths"),
});

/** Give a subscription (D-SUB-4): who, which package, its price, and what was paid now. */
export const billingSubscriptionSchema = z
  .object({
    locale: localeSchema,
    kind: z.enum(["center", "teacher"], { error: "required" }),
    payerId: z.string().trim().min(1, "payerRequired").max(64, "notFound"),
    package: z.string().refine(isPlanKey, "invalidPackage"),
    price: egp(MAX_PRICE_PIASTRES),
    startDay: day,
    paid: z.enum(["yes", "no"], { error: "required" }),
    // A free trial first (D-SUB-11); empty = none.
    trialDays: z
      .enum(["", ...TRIAL_DAYS.map(String)], { error: "invalidPlan" })
      .default("")
      .transform((value) => (value ? Number(value) : null)),
    proofNote,
    method: z.enum(PLATFORM_PAYMENT_METHODS, { error: "required" }).optional(),
    reference: optionalText(BILLING_LIMITS.referenceMax),
    paidAt: day.optional(),
  })
  .superRefine((value, ctx) => {
    const audience = value.kind === "center" ? "center" : "premium";
    if (isPlanKey(value.package) && planAudience(value.package) !== audience) ctx.addIssue({ code: "custom", path: ["package"], message: "invalidPackage" });
    if (value.paid === "yes" && !value.method) ctx.addIssue({ code: "custom", path: ["method"], message: "required" });
    if (value.paid === "yes" && !value.paidAt) ctx.addIssue({ code: "custom", path: ["paidAt"], message: "required" });
  });

/** A picture or a note added to a payment later (D-SUB-8). */
export const billingProofAddSchema = z.object({ locale: localeSchema, paymentId: id, proofNote });
export const billingProofRemoveSchema = z.object({ locale: localeSchema, proofId: id });

/** Every package's price, saved together: one field for each, named by its key. */
export const planPricesSchema = z.object({
  locale: localeSchema,
  ...(Object.fromEntries(PLAN_PACKAGES.map((plan) => [plan.key, egp(MAX_PRICE_PIASTRES)])) as Record<PlanKey, ReturnType<typeof egp>>),
});

export const billingVoidSchema = z.object({
  locale: localeSchema,
  paymentId: id,
  reason: z.string().trim().min(1, "required").max(BILLING_LIMITS.voidReasonMax, "tooLong"),
});

export const billingSuspendSchema = z.object({
  locale: localeSchema,
  organizationId: id,
});

/** The page's URL: a status filter and the month the collected total reads. */
export const billingListParamsSchema = z.object({
  q: z.string().trim().max(100).optional().catch(undefined),
  status: z.enum(["PAID_UP", "DUE_SOON", "DUE", "OVERDUE", "NO_PLAN"]).optional().catch(undefined),
  month: z
    .string()
    .optional()
    .catch(undefined)
    .transform((value) => (value && isBillingMonth(value) ? value : undefined)),
});
