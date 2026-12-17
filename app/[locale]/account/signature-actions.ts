"use server";

import { revalidatePath } from "next/cache";

import { getCurrentUser } from "@/lib/auth/session";
import { getTenantContextForBranch } from "@/lib/auth/tenant";
import { prisma } from "@/lib/db/client";
import { clearMembershipSignature, ownSignatureRows, setMembershipSignature, type SignatureActor } from "@/lib/db/signatures";
import { mediaUploadsEnabled } from "@/lib/media";
import { ROUTES } from "@/lib/routes";
import type { ActionState } from "@/lib/validation/form";
import { signatureSchema } from "@/lib/validation/media";

/**
 * Account → Signature (AA7, T29): the signed-in person's **own**, at one of
 * their branches. The membership must be one of their own active staff rows,
 * and its branch is re-resolved as a branch they still reach — the posted id
 * is never trusted. Here nobody changes anyone else's, an Owner included: the
 * actor is given no permission at all (`can` answers no).
 */
async function ownActor(membershipId: string): Promise<SignatureActor | null> {
  const user = await getCurrentUser();
  if (!user) return null;
  const row = (await ownSignatureRows(prisma, user.id)).find((item) => item.membershipId === membershipId);
  if (!row) return null;
  const ctx = await getTenantContextForBranch(row.centerId, "center");
  if (!ctx) return null;
  return { centerId: ctx.center.id, actorUserId: user.id, can: () => false, support: ctx.support !== null };
}

export async function saveOwnSignatureAction(_state: ActionState, formData: FormData): Promise<ActionState> {
  const parsed = signatureSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: "notFound" };
  const actor = await ownActor(parsed.data.membershipId);
  if (!actor) return { error: "notFound" };
  if (!mediaUploadsEnabled()) return { error: "mediaNotConnected" };
  const file = formData.get("signature");
  if (!(file instanceof File) || file.size === 0) return { error: "signatureMissing" };

  const result = await setMembershipSignature(prisma, actor, parsed.data.membershipId, file);
  if (!result.ok) return { error: result.error };
  revalidatePath(`/${parsed.data.locale}${ROUTES.account}`);
  return { status: "saved" };
}

export async function removeOwnSignatureAction(_state: ActionState, formData: FormData): Promise<ActionState> {
  const parsed = signatureSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: "notFound" };
  const actor = await ownActor(parsed.data.membershipId);
  if (!actor) return { error: "notFound" };

  const result = await clearMembershipSignature(prisma, actor, parsed.data.membershipId);
  if (!result.ok) return { error: result.error };
  revalidatePath(`/${parsed.data.locale}${ROUTES.account}`);
  return { status: "deleted" };
}
