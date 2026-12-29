"use server";

import { revalidatePath } from "next/cache";
import { getLocale } from "next-intl/server";

import type { BillingActionState } from "@/app/[locale]/(admin)/admin/billing/action-state";
import type { TypeAheadResult } from "@/components/center/type-ahead-search";
import { requirePlatformAdmin } from "@/lib/auth/tenant";
import { billingToday } from "@/lib/billing";
import { branchName } from "@/lib/branch-name";
import {
  billingOverview,
  giveOrganizationSubscription,
  givePremiumSubscription,
  recordOrganizationPayment,
  recordPremiumPayment,
  setOrganizationBillingPlan,
  suspendOrganizationBranches,
  voidPlatformPayment,
  type BillingWriteError,
} from "@/lib/db/billing";
import { prisma } from "@/lib/db/client";
import { setPlanPrices } from "@/lib/db/plan-prices";
import { displayName } from "@/lib/person-name";
import { ROUTES } from "@/lib/routes";
import { localeSchema } from "@/lib/validation/auth";
import { parseActionArgs, searchArgs } from "@/lib/validation/action-args";
import { fieldErrorsFrom } from "@/lib/validation/form";
import {
  billingOrganizationPaymentSchema,
  billingPlanSchema,
  billingPremiumPaymentSchema,
  billingSubscriptionSchema,
  billingSuspendSchema,
  billingVoidSchema,
  planPricesSchema,
} from "@/lib/validation/billing";

/**
 * KayEdu's billing page (Y21, D-Y21): `requirePlatformAdmin()` → zod → the
 * real `lib/db/billing.ts`, which re-checks the admin and every rule, writes,
 * and audits `platform.billing.plan.set` / `platform.payment.record` /
 * `platform.payment.void` on the change's own transaction (a premium payment
 * also `platform.premium.*`, through the W6 writer). Nothing here changes a
 * branch's lifecycle state except the explicit Suspend shortcut.
 */

/** The type-ahead over the page: up to 8 centers and teachers, each opening its billing page. */
export async function searchBillingAction(query: string): Promise<TypeAheadResult[]> {
  const admin = await requirePlatformAdmin();
  const args = parseActionArgs(searchArgs, [query]);
  if (!args || args[0].trim().length < 2) return [];
  const locale = await getLocale();
  const found = await billingOverview(prisma, { actorUserId: admin.id, status: null, month: billingToday().slice(0, 7), query: args[0] });
  if (!found.ok) return [];
  return [
    ...found.overview.organizations.map((row) => ({ id: row.organizationId, primary: branchName(row, locale), href: ROUTES.adminBillingOrganization(row.organizationId) })),
    ...found.overview.teachers.map((row) => ({ id: row.userId, primary: displayName(row, locale), secondary: row.email ?? undefined, href: ROUTES.adminBillingTeacher(row.userId) })),
  ].slice(0, 8);
}

/**
 * Gives a center or a teacher a package (D-SUB-4): the plan or the premium, and
 * the payment when it was paid, in one transaction.
 */
export async function giveSubscriptionAction(_state: BillingActionState, formData: FormData): Promise<BillingActionState> {
  const admin = await requirePlatformAdmin();
  const parsed = billingSubscriptionSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: fieldErrorsFrom(parsed.error) };
  const { locale, kind, payerId, price, startDay, paid, method, reference, paidAt } = parsed.data;
  const payment = paid === "yes" ? { method: method!, reference, paidAt: paidAt! } : null;
  const given = { actorUserId: admin.id, package: parsed.data.package, price, payment };
  const result =
    kind === "center"
      ? await giveOrganizationSubscription(prisma, { ...given, organizationId: payerId, startDay })
      : await givePremiumSubscription(prisma, { ...given, userId: payerId });
  if (!result.ok) {
    const field = SUBSCRIPTION_FIELD_OF[result.error];
    return field ? { fieldErrors: { [field]: result.error } } : { error: result.error };
  }
  const href = kind === "center" ? ROUTES.adminBillingOrganization(payerId) : ROUTES.adminBillingTeacher(payerId);
  refresh(locale, href, ...(kind === "teacher" ? [ROUTES.adminTeachers, ROUTES.adminUser(payerId)] : []));
  return { status: "given", href };
}

/** Saves the packages' prices (D-SUB-1), and makes the two public pages that show them again at once. */
export async function setPlanPricesAction(_state: BillingActionState, formData: FormData): Promise<BillingActionState> {
  const admin = await requirePlatformAdmin();
  const parsed = planPricesSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: fieldErrorsFrom(parsed.error) };
  const { locale, ...prices } = parsed.data;
  const result = await setPlanPrices(prisma, { actorUserId: admin.id, prices });
  if (!result.ok) return result.error === "invalidPrices" ? { fieldErrors: { ...result.prices } } : { error: result.error };
  refresh(locale, ROUTES.adminPlatform);
  for (const each of localeSchema.options) for (const page of [ROUTES.kayedu, ROUTES.contact]) revalidatePath(`/${each}${page}`);
  return { status: "pricesSaved" };
}

/** Refusals that belong under a field rather than at the top of the form. */
const FIELD_OF: Partial<Record<BillingWriteError, string>> = {
  invalidAmount: "amount",
  paidInFuture: "paidAt",
  periodBeforeStart: "periodFrom",
  periodTooLong: "periodTo",
  periodOverlap: "periodFrom",
  invalidReason: "reason",
  dateTooFar: "months",
  invalidMonths: "months",
};

/** The same for Give a subscription, whose period is worked out and has no field. */
const SUBSCRIPTION_FIELD_OF: Partial<Record<BillingWriteError, string>> = {
  invalidPackage: "package",
  dateTooFar: "package",
  invalidAmount: "price",
  invalidPlan: "price",
  invalidDate: "startDay",
  paidInFuture: "paidAt",
};

function refused(error: BillingWriteError): BillingActionState {
  const field = FIELD_OF[error];
  return field ? { fieldErrors: { [field]: error } } : { error };
}

function refresh(locale: string, ...paths: string[]) {
  revalidatePath(`/${locale}${ROUTES.adminBilling}`);
  for (const path of paths) revalidatePath(`/${locale}${path}`);
}

export async function setBillingPlanAction(_state: BillingActionState, formData: FormData): Promise<BillingActionState> {
  const admin = await requirePlatformAdmin();
  const parsed = billingPlanSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: fieldErrorsFrom(parsed.error) };
  const { locale, organizationId, ...plan } = parsed.data;
  const result = await setOrganizationBillingPlan(prisma, { actorUserId: admin.id, organizationId, plan });
  if (!result.ok) return refused(result.error);
  refresh(locale, ROUTES.adminBillingOrganization(organizationId));
  return { status: "saved" };
}

export async function recordOrganizationPaymentAction(_state: BillingActionState, formData: FormData): Promise<BillingActionState> {
  const admin = await requirePlatformAdmin();
  const parsed = billingOrganizationPaymentSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: fieldErrorsFrom(parsed.error) };
  const { locale, organizationId, ...payment } = parsed.data;
  const result = await recordOrganizationPayment(prisma, { actorUserId: admin.id, organizationId, payment });
  if (!result.ok) return refused(result.error);
  refresh(locale, ROUTES.adminBillingOrganization(organizationId));
  return { status: "recorded" };
}

export async function recordPremiumPaymentAction(_state: BillingActionState, formData: FormData): Promise<BillingActionState> {
  const admin = await requirePlatformAdmin();
  const parsed = billingPremiumPaymentSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: fieldErrorsFrom(parsed.error) };
  const { locale, userId, ...payment } = parsed.data;
  const result = await recordPremiumPayment(prisma, { actorUserId: admin.id, userId, payment });
  if (!result.ok) return refused(result.error);
  refresh(locale, ROUTES.adminBillingTeacher(userId), ROUTES.adminTeachers, ROUTES.adminUser(userId));
  return { status: "recorded" };
}

export async function voidPlatformPaymentAction(_state: BillingActionState, formData: FormData): Promise<BillingActionState> {
  const admin = await requirePlatformAdmin();
  const parsed = billingVoidSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: fieldErrorsFrom(parsed.error) };
  const { locale, paymentId, reason } = parsed.data;
  const result = await voidPlatformPayment(prisma, { actorUserId: admin.id, paymentId, reason });
  if (!result.ok) return refused(result.error);
  // The payer's own history page is under one of two paths; refresh the whole billing subtree.
  revalidatePath(`/${locale}${ROUTES.adminBilling}`, "layout");
  return { status: "voided" };
}

export async function suspendOrganizationAction(_state: BillingActionState, formData: FormData): Promise<BillingActionState> {
  const admin = await requirePlatformAdmin();
  const parsed = billingSuspendSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: "organizationNotFound" };
  const { locale, organizationId } = parsed.data;
  const result = await suspendOrganizationBranches(prisma, { actorUserId: admin.id, organizationId });
  if (!result.ok) return refused(result.error);
  refresh(locale, ROUTES.adminBillingOrganization(organizationId), ROUTES.adminOrganization(organizationId), ROUTES.adminCenters);
  return { status: "suspended", suspended: result.suspended };
}
