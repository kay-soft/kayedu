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
import { keepPaymentProof, removePaymentProof, type ProofImage } from "@/lib/db/payment-proofs";
import { setPlanPrices } from "@/lib/db/plan-prices";
import { readPaymentProof } from "@/lib/db/storage";
import { mediaUploadsEnabled } from "@/lib/media";
import { displayName } from "@/lib/person-name";
import { ROUTES } from "@/lib/routes";
import { storageConfigured } from "@/lib/storage";
import { logBestEffort } from "@/lib/log";
import { localeSchema } from "@/lib/validation/auth";
import { parseActionArgs, searchArgs } from "@/lib/validation/action-args";
import { fieldErrorsFrom } from "@/lib/validation/form";
import {
  billingOrganizationPaymentSchema,
  billingPlanSchema,
  billingPremiumPaymentSchema,
  billingProofAddSchema,
  billingProofRemoveSchema,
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
  const { locale, kind, payerId, price, startDay, paid, trialDays, method, reference, paidAt, proofNote } = parsed.data;
  const proof = await readProof(formData, paid === "yes");
  if (!proof.ok) return proof.state;
  const payment = paid === "yes" ? { method: method!, reference, paidAt: paidAt! } : null;
  const given = { actorUserId: admin.id, package: parsed.data.package, price, payment };
  const result =
    kind === "center"
      ? await giveOrganizationSubscription(prisma, { ...given, organizationId: payerId, startDay, trialDays })
      : await givePremiumSubscription(prisma, { ...given, userId: payerId });
  if (!result.ok) {
    const field = SUBSCRIPTION_FIELD_OF[result.error];
    return field ? { fieldErrors: { [field]: result.error } } : { error: result.error };
  }
  const payer = kind === "center" ? ROUTES.adminBillingOrganization(payerId) : ROUTES.adminBillingTeacher(payerId);
  const href = payment ? await keptPaymentHref(admin.id, result.id, proof.image, proofNote) : payer;
  refresh(locale, payer, ...(kind === "teacher" ? [ROUTES.adminTeachers, ROUTES.adminUser(payerId)] : []));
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

/**
 * The picture sent with a payment, read by its bytes before anything is
 * recorded (D-SUB-8): a wrong file refuses the form and nothing is written.
 */
async function readProof(formData: FormData, wanted = true): Promise<{ ok: true; image: ProofImage | null } | { ok: false; state: BillingActionState }> {
  const file = formData.get("proof");
  if (!wanted || !(file instanceof File) || file.size === 0) return { ok: true, image: null };
  const refuse = (error: string) => ({ ok: false as const, state: { fieldErrors: { proof: error } } });
  if (!mediaUploadsEnabled() || !storageConfigured()) return refuse("proofOff");
  const image = await readPaymentProof(file);
  if (!image.ok) return refuse(image.error === "photoTooLarge" ? "proofTooLarge" : "proofType");
  return { ok: true, image };
}

/**
 * Keeps what came with a payment already recorded, and answers its page. The
 * payment stands whatever happens to the picture: the page then says to attach
 * it again.
 */
async function keptPaymentHref(adminId: string, paymentId: string, image: ProofImage | null, note: string | null): Promise<string> {
  const href = ROUTES.adminBillingPayment(paymentId);
  if (!image && !note) return href;
  const kept = await keepPaymentProof(prisma, { actorUserId: adminId, paymentId, image, note }).catch(logBestEffort("payment proof"));
  return kept?.ok ? href : `${href}?proof=failed`;
}

/** Adds a picture, a note, or both to a payment already recorded (D-SUB-8). */
export async function addPaymentProofAction(_state: BillingActionState, formData: FormData): Promise<BillingActionState> {
  const admin = await requirePlatformAdmin();
  const parsed = billingProofAddSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: fieldErrorsFrom(parsed.error) };
  const { locale, paymentId, proofNote } = parsed.data;
  const proof = await readProof(formData);
  if (!proof.ok) return proof.state;
  const kept = await keepPaymentProof(prisma, { actorUserId: admin.id, paymentId, image: proof.image, note: proofNote });
  if (!kept.ok) return { error: kept.error };
  revalidatePath(`/${locale}${ROUTES.adminBilling}`, "layout");
  return { status: "kept" };
}

export async function removePaymentProofAction(_state: BillingActionState, formData: FormData): Promise<BillingActionState> {
  const admin = await requirePlatformAdmin();
  const parsed = billingProofRemoveSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: "proofNotFound" };
  const removed = await removePaymentProof(prisma, { actorUserId: admin.id, proofId: parsed.data.proofId });
  if (!removed.ok) return { error: removed.error };
  revalidatePath(`/${parsed.data.locale}${ROUTES.adminBilling}`, "layout");
  return { status: "removed" };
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
  const { locale, organizationId, proofNote, ...payment } = parsed.data;
  const proof = await readProof(formData);
  if (!proof.ok) return proof.state;
  const result = await recordOrganizationPayment(prisma, { actorUserId: admin.id, organizationId, payment });
  if (!result.ok) return refused(result.error);
  const href = await keptPaymentHref(admin.id, result.id, proof.image, proofNote);
  refresh(locale, ROUTES.adminBillingOrganization(organizationId));
  return { status: "recorded", href };
}

export async function recordPremiumPaymentAction(_state: BillingActionState, formData: FormData): Promise<BillingActionState> {
  const admin = await requirePlatformAdmin();
  const parsed = billingPremiumPaymentSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: fieldErrorsFrom(parsed.error) };
  const { locale, userId, proofNote, ...payment } = parsed.data;
  const proof = await readProof(formData);
  if (!proof.ok) return proof.state;
  const result = await recordPremiumPayment(prisma, { actorUserId: admin.id, userId, payment });
  if (!result.ok) return refused(result.error);
  const href = await keptPaymentHref(admin.id, result.id, proof.image, proofNote);
  refresh(locale, ROUTES.adminBillingTeacher(userId), ROUTES.adminTeachers, ROUTES.adminUser(userId));
  return { status: "recorded", href };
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
