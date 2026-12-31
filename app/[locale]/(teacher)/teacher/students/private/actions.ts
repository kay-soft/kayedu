"use server";

import { revalidatePath } from "next/cache";

import { getCurrentUser } from "@/lib/auth/session";
import { prisma } from "@/lib/db/client";
import { deleteOwnContact, editOwnContact } from "@/lib/db/private-contact-edit";
import { limitValue } from "@/lib/limits";
import { checkRateLimits } from "@/lib/rate-limit";
import { ROUTES } from "@/lib/routes";
import { fieldErrorsFrom } from "@/lib/validation/form";
import { ownContactDeleteSchema, ownContactEditSchema, type OwnContactState } from "@/lib/validation/own-contacts";

/**
 * ADD7 (D-ADD7-8, -20) — the teacher's own copies: corrected and deleted. The teacher is
 * always the session's, and a copy is found among theirs only. Neither needs a branch's
 * permission, so both work after the teacher left the branch; whether anything changes
 * at the branch is the writer's to decide, and is never in the answer.
 */
async function spend(userId: string): Promise<boolean> {
  return checkRateLimits([{ name: "teacherStudentChangePerUser", key: userId }]);
}

export async function editOwnContactAction(_state: OwnContactState, formData: FormData): Promise<OwnContactState> {
  const user = await getCurrentUser();
  if (!user) return { error: "notFound" };
  const parsed = ownContactEditSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: fieldErrorsFrom(parsed.error) };
  if (!(await spend(user.id))) return { error: "rateLimited" };
  const { locale, contactId, phoneChange, ...contact } = parsed.data;
  const result = await editOwnContact(prisma, {
    teacherUserId: user.id,
    id: contactId,
    contact,
    choice: phoneChange ?? null,
    perHour: await limitValue("studentPhoneChangePerStudent"),
  });
  if (!result.ok) {
    if (result.error === "askWhose") return { status: "askWhose" };
    if (result.error === "tooManyPhoneChanges") return { fieldErrors: { phone: result.error }, minutes: result.minutes };
    return { error: result.error };
  }
  revalidatePath(`/${locale}${ROUTES.teacherStudents}`, "layout");
  return { status: "saved" };
}

export async function deleteOwnContactAction(_state: OwnContactState, formData: FormData): Promise<OwnContactState> {
  const user = await getCurrentUser();
  if (!user) return { error: "notFound" };
  const parsed = ownContactDeleteSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: "notFound" };
  if (!(await spend(user.id))) return { error: "rateLimited" };
  const { locale, contactId } = parsed.data;
  const result = await deleteOwnContact(prisma, { teacherUserId: user.id, id: contactId });
  if (!result.ok) return { error: result.error };
  revalidatePath(`/${locale}${ROUTES.teacherStudents}`, "layout");
  return { status: "deleted" };
}
