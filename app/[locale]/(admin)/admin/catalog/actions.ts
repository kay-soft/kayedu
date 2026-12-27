"use server";

import { revalidatePath } from "next/cache";

import { requirePlatformAdmin } from "@/lib/auth/tenant";
import { prisma } from "@/lib/db/client";
import {
  createCatalogEntry,
  deleteCatalogEntry,
  moveCatalogGrade,
  setCatalogEntryActive,
  updateCatalogEntry,
  type CatalogWriteError,
} from "@/lib/db/catalog-admin";
import { answerCatalogRequest } from "@/lib/db/catalog-requests";
import { ROUTES } from "@/lib/routes";
import { fieldErrorsFrom, type ActionState } from "@/lib/validation/form";
import {
  catalogRequestAnswerSchema,
  catalogEntryCreateSchema,
  catalogEntryDeleteSchema,
  catalogEntryToggleSchema,
  catalogEntryUpdateSchema,
  catalogGradeMoveSchema,
} from "@/lib/validation/admin";
import type { CatalogAdminActionState } from "@/app/[locale]/(admin)/admin/catalog/action-state";

/**
 * The platform admin's write path to the global academic catalog (R8,
 * docs/00-master-product-spec.md §4.4): add, edit, deactivate, reactivate and
 * delete an education system, grade or subject, and (Y7) move a grade up or
 * down the one shared list. Every action is
 * `requirePlatformAdmin()` → zod → `lib/db/catalog-admin.ts` (which re-checks
 * the acting user is a platform admin, enforces the rules, and writes the
 * `platform.catalog.*` audit row in the same transaction) → `revalidatePath`.
 * No centre role can reach any of this: the route group redirects them, and the
 * data layer refuses them even on a direct call.
 */

function catalogPath(locale: string) {
  return `/${locale}${ROUTES.adminCatalog}`;
}

/** Which form field a refusal belongs to, if any (the rest show above the form). */
function refusal(error: CatalogWriteError): CatalogAdminActionState {
  switch (error) {
    case "nameArRequired":
    case "nameArTooLong":
    case "duplicateNameAr":
      return { fieldErrors: { nameAr: error } };
    case "nameEnRequired":
    case "nameEnTooLong":
    case "duplicateNameEn":
      return { fieldErrors: { nameEn: error } };
    case "invalidShare":
      return { fieldErrors: { defaultFixedCenterShare: error } };
    case "invalidYearEnd":
      return { fieldErrors: { yearEndDay: error } };
    default:
      return { error };
  }
}

export async function createCatalogEntryAction(
  _prevState: CatalogAdminActionState,
  formData: FormData,
): Promise<CatalogAdminActionState> {
  const admin = await requirePlatformAdmin();

  const parsed = catalogEntryCreateSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: fieldErrorsFrom(parsed.error) };
  const { locale, kind, ...input } = parsed.data;

  const result = await createCatalogEntry(prisma, admin.id, kind, input);
  if (!result.ok) return refusal(result.error);

  revalidatePath(catalogPath(locale));
  return { status: "created" };
}

export async function updateCatalogEntryAction(
  _prevState: CatalogAdminActionState,
  formData: FormData,
): Promise<CatalogAdminActionState> {
  const admin = await requirePlatformAdmin();

  const parsed = catalogEntryUpdateSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: fieldErrorsFrom(parsed.error) };
  const { locale, kind, id, ...input } = parsed.data;

  const result = await updateCatalogEntry(prisma, admin.id, kind, id, input);
  if (!result.ok) return refusal(result.error);

  revalidatePath(catalogPath(locale));
  return { status: "saved" };
}

/** Deactivate or reactivate — the safe alternative to deleting an entry something still uses. */
export async function toggleCatalogEntryAction(
  _prevState: CatalogAdminActionState,
  formData: FormData,
): Promise<CatalogAdminActionState> {
  const admin = await requirePlatformAdmin();

  const parsed = catalogEntryToggleSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: "notFound" };
  const { locale, kind, id, active } = parsed.data;

  const result = await setCatalogEntryActive(prisma, admin.id, kind, id, active);
  if (!result.ok) return refusal(result.error);

  revalidatePath(catalogPath(locale));
  return { status: active ? "reactivated" : "deactivated" };
}

export async function deleteCatalogEntryAction(
  _prevState: CatalogAdminActionState,
  formData: FormData,
): Promise<CatalogAdminActionState> {
  const admin = await requirePlatformAdmin();

  const parsed = catalogEntryDeleteSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: "notFound" };
  const { locale, kind, id } = parsed.data;

  const result = await deleteCatalogEntry(prisma, admin.id, kind, id);
  if (!result.ok) {
    return result.error === "inUse" ? { error: "inUse", usage: result.usage } : refusal(result.error);
  }

  revalidatePath(catalogPath(locale));
  return { status: "deleted" };
}

/** Y7 (D-Y07) — move a grade one place up or down the list. */
export async function moveCatalogGradeAction(
  _prevState: CatalogAdminActionState,
  formData: FormData,
): Promise<CatalogAdminActionState> {
  const admin = await requirePlatformAdmin();

  const parsed = catalogGradeMoveSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: "notFound" };
  const { locale, id, direction } = parsed.data;

  const result = await moveCatalogGrade(prisma, admin.id, id, direction);
  if (!result.ok) return refusal(result.error);

  revalidatePath(catalogPath(locale));
  return { status: "moved" };
}

/** BUG4 (note 18, D-BUG4-3) — Added, Ask for changes or Reject on a branch's request; it adds nothing to the catalog itself. */
export async function answerCatalogRequestAction(_prevState: ActionState, formData: FormData): Promise<ActionState> {
  const admin = await requirePlatformAdmin();

  const parsed = catalogRequestAnswerSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: "notFound" };
  const { locale, requestId, answer, message } = parsed.data;

  const result = await answerCatalogRequest(prisma, { actorUserId: admin.id, requestId, answer, message });
  if (!result.ok) {
    return result.error === "messageRequired" || result.error === "tooLong"
      ? { fieldErrors: { message: result.error } }
      : { error: result.error };
  }

  revalidatePath(catalogPath(locale));
  return { status: "saved" };
}
