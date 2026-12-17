"use server";

import { revalidatePath } from "next/cache";

import { PICK_BRANCH, requireBranchScope } from "@/lib/auth/branch-scope";
import { ctxCan, getTenantContext } from "@/lib/auth/tenant";
import { prisma } from "@/lib/db/client";
import { clearMembershipSignature, setMembershipSignature } from "@/lib/db/signatures";
import { mediaUploadsEnabled } from "@/lib/media";
import { ROUTES } from "@/lib/routes";
import type { ActionState } from "@/lib/validation/form";
import { signatureSchema } from "@/lib/validation/media";

/**
 * Users & Roles → a member's signature at this branch (AA7, T29). Who may, the
 * audit row and the file are `lib/db/signatures.ts`'s: one's own, or anyone's
 * for an OWNER of the branch; never in support mode. These resolve the branch
 * and hand over the actor's own permission check.
 */

export async function saveMemberSignatureAction(_state: ActionState, formData: FormData): Promise<ActionState> {
  const ctx = await getTenantContext("center");
  if (requireBranchScope(ctx)) return PICK_BRANCH;
  const parsed = signatureSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: "notFound" };
  if (!mediaUploadsEnabled()) return { error: "mediaNotConnected" };
  const file = formData.get("signature");
  if (!(file instanceof File) || file.size === 0) return { error: "signatureMissing" };

  const result = await setMembershipSignature(
    prisma,
    { centerId: ctx.center.id, actorUserId: ctx.user.id, can: (permission) => ctxCan(ctx, permission), support: ctx.support !== null },
    parsed.data.membershipId,
    file,
  );
  if (!result.ok) return { error: result.error };
  revalidatePath(`/${parsed.data.locale}${ROUTES.centerStaff}`);
  return { status: "saved" };
}

export async function removeMemberSignatureAction(_state: ActionState, formData: FormData): Promise<ActionState> {
  const ctx = await getTenantContext("center");
  if (requireBranchScope(ctx)) return PICK_BRANCH;
  const parsed = signatureSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: "notFound" };

  const result = await clearMembershipSignature(
    prisma,
    { centerId: ctx.center.id, actorUserId: ctx.user.id, can: (permission) => ctxCan(ctx, permission), support: ctx.support !== null },
    parsed.data.membershipId,
  );
  if (!result.ok) return { error: result.error };
  revalidatePath(`/${parsed.data.locale}${ROUTES.centerStaff}`);
  return { status: "deleted" };
}
