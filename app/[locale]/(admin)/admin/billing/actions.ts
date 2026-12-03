"use server";

import { revalidatePath } from "next/cache";

import type { BillingActionState } from "@/app/[locale]/(admin)/admin/billing/action-state";
import { requirePlatformAdmin } from "@/lib/auth/tenant";
import {
  recordOrganizationPayment,
  recordPremiumPayment,
  setOrganizationBillingPlan,
  setPremiumMonthlyPrice,
  suspendOrganizationBranches,
  voidPlatformPayment,
  type BillingWriteError,
} from "@/lib/db/billing";
import { prisma } from "@/lib/db/client";
import { ROUTES } from "@/lib/routes";
import { fieldErrorsFrom } from "@/lib/validation/form";
import {
  billingOrganizationPaymentSchema,
  billingPlanSchema,
  billingPremiumPaymentSchema,
  billingPremiumPriceSchema,
  billingSuspendSchema,
  billingVoidSchema,
} from "@/lib/validation/billing";

/**
 * KayEdu's billing page (Y21, D-Y21): `requirePlatformAdmin()` → zod → the
 * real `lib/db/billing.ts`, which re-checks the admin and every rule, writes,
 * and audits `platform.billing.plan.set` / `platform.payment.record` /
 * `platform.payment.void` on the change's own transaction (a premium payment
 * also `platform.premium.*`, through the W6 writer). Nothing here changes a
 * branch's lifecycle state except the explicit Suspend shortcut.
 */

/** Refusals that belong under a field rather than at the top of the form. */
const FIELD_OF: Partial<Record<BillingWriteError, string>> = {
  invalidAmount: "amount",
  paidInFuture: "paidAt",
  periodBeforeStart: "periodFrom",
  periodTooLong: "periodTo",
  periodOverlap: "periodFrom",
  invalidReason: "reason",
  dateTooFar: "months",
};

function refused(error: BillingWriteError): BillingActionState {
  const field = FIELD_OF[error];
  return field ? { fieldErrors: { [field]: error } } : { error };
}

function refresh(locale: string, ...paths: string[]) {
  revalidatePath(`/${locale}${ROUTES.adminBilling}`);
  for (const path of paths) revalidatePath(`/${locale}${path}`);
}

export async function setPremiumPriceAction(_state: BillingActionState, formData: FormData): Promise<BillingActionState> {
  const admin = await requirePlatformAdmin();
  const parsed = billingPremiumPriceSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: fieldErrorsFrom(parsed.error) };
  const result = await setPremiumMonthlyPrice(prisma, { actorUserId: admin.id, price: parsed.data.price });
  if (!result.ok) return refused(result.error);
  refresh(parsed.data.locale);
  return { status: "saved" };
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
