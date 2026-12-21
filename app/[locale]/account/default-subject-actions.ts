"use server";

import { revalidatePath } from "next/cache";

import { getCurrentUser } from "@/lib/auth/session";
import { setDefaultSubject } from "@/lib/db/account";
import { prisma } from "@/lib/db/client";
import { ROUTES } from "@/lib/routes";
import { defaultSubjectSchema, type DefaultSubjectState } from "@/lib/validation/account";

/**
 * AA4 (T35): the signed-in teacher's default subject — always their own row,
 * never a form field. A preference: not audited, and it decides nothing (every
 * form re-checks the subject it posts).
 */
export async function saveDefaultSubjectAction(
  _state: DefaultSubjectState,
  formData: FormData,
): Promise<DefaultSubjectState> {
  const user = await getCurrentUser();
  if (!user) return { error: "failed" };
  const parsed = defaultSubjectSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: "failed" };
  const result = await setDefaultSubject(prisma, user.id, parsed.data.defaultSubjectId);
  if (!result.ok) return { error: "failed" };
  revalidatePath(`/${parsed.data.locale}${ROUTES.account}`);
  return { status: "saved" };
}
