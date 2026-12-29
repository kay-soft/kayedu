"use server";

import { revalidatePath } from "next/cache";

import type { AdminActionState } from "@/app/[locale]/(admin)/admin/centers/action-state";
import { requirePlatformAdmin } from "@/lib/auth/tenant";
import { prisma } from "@/lib/db/client";
import { cancelOwnerChange, renewOwnerChangeLink, startOwnerChange } from "@/lib/db/owner-change";
import { updateOrganizationBranchLimit } from "@/lib/db/platform";
import type { OwnerChangeError } from "@/lib/owner-change";
import { ROUTES } from "@/lib/routes";
import { fieldErrorsFrom, type ActionState } from "@/lib/validation/form";
import { organizationBranchLimitSchema, ownerChangeIdSchema, ownerChangeSchema } from "@/lib/validation/admin";

/**
 * The branch-limit editor (F1, OD-12): `requirePlatformAdmin()` → zod → the
 * real `lib/db/platform.ts` function, which re-validates the number, writes it
 * and audits `platform.organization.limit.update` in one transaction →
 * `revalidatePath`. Only a platform admin ever changes an organization's limit
 * — no centre role, Owner included, has an action that writes it.
 */
export async function updateOrganizationBranchLimitAction(
  _prevState: AdminActionState,
  formData: FormData,
): Promise<AdminActionState> {
  const admin = await requirePlatformAdmin();

  const parsed = organizationBranchLimitSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: fieldErrorsFrom(parsed.error) };
  const { locale, id, maxBranches } = parsed.data;

  const result = await updateOrganizationBranchLimit(prisma, {
    organizationId: id,
    maxBranches,
    actorUserId: admin.id,
  });
  if (!result.ok) {
    return result.error === "invalidLimit"
      ? { fieldErrors: { maxBranches: "invalidLimit" } }
      : { error: "organizationNotFound" };
  }

  revalidatePath(`/${locale}${ROUTES.adminOrganizations}`);
  revalidatePath(`/${locale}${ROUTES.adminOrganization(id)}`);
  return { status: "saved" };
}

/** Which field of the form a refusal is about; the others are said above it. */
const OWNER_CHANGE_FIELD: Partial<Record<OwnerChangeError, string>> = {
  alreadyOwner: "email",
  pickOwner: "currentOwnerUserId",
  ownerGone: "currentOwnerUserId",
  pickOutcome: "outcome",
  pickRole: "role",
  pickBranch: "centerIds",
};

function ownerChangeRefused(error: OwnerChangeError): ActionState {
  const field = OWNER_CHANGE_FIELD[error];
  return field ? { fieldErrors: { [field]: error } } : { error };
}

/**
 * BUG4 (note 20, D-BUG4-5): start a change of Owner. It makes the link and
 * changes nobody's access — that waits for the new Owner (`applyOwnerChange`).
 * The link is not returned: the page shows it, for as long as it waits.
 */
export async function startOwnerChangeAction(_state: ActionState, formData: FormData): Promise<ActionState> {
  const admin = await requirePlatformAdmin();
  const parsed = ownerChangeSchema.safeParse({
    ...Object.fromEntries(formData),
    centerIds: formData.getAll("centerIds"),
  });
  if (!parsed.success) return { fieldErrors: fieldErrorsFrom(parsed.error) };
  const { locale, id, email, reason, currentOwnerUserId, outcome, role, centerIds } = parsed.data;
  const result = await startOwnerChange(prisma, {
    organizationId: id,
    actorUserId: admin.id,
    email,
    reason,
    currentOwnerUserId,
    outcome,
    role,
    centerIds,
  });
  if (!result.ok) return ownerChangeRefused(result.error);
  revalidatePath(`/${locale}${ROUTES.adminOrganization(id)}`);
  return { status: "created" };
}

export async function renewOwnerChangeLinkAction(_state: ActionState, formData: FormData): Promise<ActionState> {
  const admin = await requirePlatformAdmin();
  const parsed = ownerChangeIdSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: "changeGone" };
  const { locale, id, ownerChangeId } = parsed.data;
  const result = await renewOwnerChangeLink(prisma, { organizationId: id, ownerChangeId, actorUserId: admin.id });
  revalidatePath(`/${locale}${ROUTES.adminOrganization(id)}`);
  return result.ok ? { status: "saved" } : { error: result.error };
}

export async function cancelOwnerChangeAction(_state: ActionState, formData: FormData): Promise<ActionState> {
  const admin = await requirePlatformAdmin();
  const parsed = ownerChangeIdSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: "changeGone" };
  const { locale, id, ownerChangeId } = parsed.data;
  const result = await cancelOwnerChange(prisma, { organizationId: id, ownerChangeId, actorUserId: admin.id });
  revalidatePath(`/${locale}${ROUTES.adminOrganization(id)}`);
  return result.ok ? { status: "deleted" } : { error: result.error };
}
