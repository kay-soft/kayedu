"use server";

import { revalidatePath } from "next/cache";

import { getCurrentUser } from "@/lib/auth/session";
import { clientIp } from "@/lib/auth/request-ip";
import { branchName } from "@/lib/branch-name";
import { prisma } from "@/lib/db/client";
import {
  acceptFamilyCode,
  issueStudentInvitation,
  regenerateStudentInvitation,
  revokeFamilyLink,
  revokeStudentInvitation,
} from "@/lib/db/parents";
import { answerMyChild } from "@/lib/db/phone-questions";
import { setParentTopics } from "@/lib/db/account";
import { checkRateLimits } from "@/lib/rate-limit";
import { ROUTES } from "@/lib/routes";
import { fieldErrorsFrom } from "@/lib/validation/form";
import {
  acceptFamilyCodeSchema,
  inviteParentSchema,
  parentTopicsSchema,
  studentInvitationSchema,
  unlinkChildSchema,
  type FamilyActionState,
} from "@/lib/validation/parents";
import { phoneRecordSchema, type PhoneRecordsState } from "@/lib/validation/phone-records";

/**
 * Family links from the person's own side (F3): Account → Family and
 * `/family/join`. The acting user is always the session's — never a form
 * field — and every rule (slots, refusals, single use, rate limit, audit) is
 * in `lib/db/parents.ts`. Error keys resolve under `Family.errors`.
 *
 * None of these lives under `app/[locale]/(parent)/`: the parent portal has
 * one write of its own, a guardian consent (GO1; `check:parent` allows only it).
 */

function revalidateFamily(locale: string) {
  revalidatePath(`/${locale}${ROUTES.account}`);
  revalidatePath(`/${locale}${ROUTES.parentHome}`);
}

/**
 * What the signed-in person is told about their children (ADD2, D-ADD2-3): the
 * four switches of their own account. No audit row, like the theme and the
 * language, and no other row is read or written.
 */
export async function saveParentTopicsAction(_state: FamilyActionState, formData: FormData): Promise<FamilyActionState> {
  const user = await getCurrentUser();
  if (!user) return { error: "signInRequired" };
  const parsed = parentTopicsSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: "notFound" };
  const { locale, ...on } = parsed.data;
  await setParentTopics(prisma, user.id, on);
  revalidatePath(`/${locale}${ROUTES.account}`);
  return { status: "saved" };
}

/** The student invites a parent: the code is in this answer, and nowhere else. */
export async function inviteParentAction(
  _state: FamilyActionState,
  formData: FormData,
): Promise<FamilyActionState> {
  const user = await getCurrentUser();
  if (!user) return { error: "signInRequired" };
  const parsed = inviteParentSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: fieldErrorsFrom(parsed.error) };

  const result = await issueStudentInvitation(prisma, {
    studentUserId: user.id,
    declaredParentFirstName: parsed.data.parentFirstName,
    declaredParentLastName: parsed.data.parentLastName,
    declaredParentFirstNameAr: parsed.data.parentFirstNameAr,
    declaredParentLastNameAr: parsed.data.parentLastNameAr,
    declaredParentPhone: parsed.data.parentPhone,
  });
  if (!result.ok) return { error: result.error };
  revalidateFamily(parsed.data.locale);
  return { status: "issued", code: result.code };
}

/** "New code" on the student's own pending invitation — the old code stops working. */
export async function regenerateInvitationAction(
  _state: FamilyActionState,
  formData: FormData,
): Promise<FamilyActionState> {
  const user = await getCurrentUser();
  if (!user) return { error: "signInRequired" };
  const parsed = studentInvitationSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: "notFound" };

  const result = await regenerateStudentInvitation(prisma, {
    studentUserId: user.id,
    invitationId: parsed.data.invitationId,
  });
  if (!result.ok) return { error: result.error };
  revalidateFamily(parsed.data.locale);
  return { status: "issued", code: result.code };
}

/** The student cancels their own pending invitation (never an active parent). */
export async function cancelInvitationAction(
  _state: FamilyActionState,
  formData: FormData,
): Promise<FamilyActionState> {
  const user = await getCurrentUser();
  if (!user) return { error: "signInRequired" };
  const parsed = studentInvitationSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: "notFound" };

  const result = await revokeStudentInvitation(prisma, {
    studentUserId: user.id,
    invitationId: parsed.data.invitationId,
  });
  if (!result.ok) return { error: result.error };
  revalidateFamily(parsed.data.locale);
  return { status: "revoked" };
}

/**
 * Accept a code — from `/family/join` (the code came in the URL fragment)
 * or Account → Family "Link another child". The answer names the branch a
 * branch's code opened, and no other (GO3B, D-GO3B-3).
 */
export async function acceptFamilyCodeAction(
  _state: FamilyActionState,
  formData: FormData,
): Promise<FamilyActionState> {
  const user = await getCurrentUser();
  if (!user) return { error: "signInRequired" };
  const parsed = acceptFamilyCodeSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: fieldErrorsFrom(parsed.error) };

  const result = await acceptFamilyCode(prisma, {
    acceptorUserId: user.id,
    code: parsed.data.code,
    ip: await clientIp(),
  });
  if (!result.ok) return { error: result.error };
  revalidateFamily(parsed.data.locale);
  return { status: "linked", ...(result.branch ? { branch: branchName(result.branch, parsed.data.locale) } : {}) };
}

/**
 * GO3B (D-GO3B-10): "Is this your child?" — **My child**. The record is looked
 * up among the questions open for this account only (`answerMyChild`), and opens
 * for her as a parent, at that branch alone. The other answers of the same
 * question are `phone-record-actions.ts`'s.
 */
export async function myChildAction(_state: PhoneRecordsState, formData: FormData): Promise<PhoneRecordsState> {
  const user = await getCurrentUser();
  const parsed = phoneRecordSchema.safeParse(Object.fromEntries(formData));
  if (!user || !parsed.success) return { error: "gone" };
  const allowed = await checkRateLimits([
    { name: "phoneAnswerPerUser", key: user.id },
    { name: "phoneAnswerPerIp", key: await clientIp() },
  ]);
  if (!allowed) return { error: "rateLimited" };
  const result = await answerMyChild(prisma, { userId: user.id, recordId: parsed.data.recordId });
  // A first child changes everywhere she goes: her portals, the switcher, the bell.
  revalidatePath(`/${parsed.data.locale}`, "layout");
  return result.ok ? { status: "child" } : { error: result.error };
}

/** The parent unlinks a child — final; relinking needs a new code. */
export async function unlinkChildAction(
  _state: FamilyActionState,
  formData: FormData,
): Promise<FamilyActionState> {
  const user = await getCurrentUser();
  if (!user) return { error: "signInRequired" };
  const parsed = unlinkChildSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: "notFound" };

  const result = await revokeFamilyLink(prisma, { by: "parent", linkId: parsed.data.linkId, actorUserId: user.id });
  if (!result.ok) return { error: result.error };
  revalidateFamily(parsed.data.locale);
  return { status: "revoked" };
}
