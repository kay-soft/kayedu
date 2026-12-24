"use server";

import { revalidatePath } from "next/cache";

import { getCurrentUser } from "@/lib/auth/session";
import { prisma } from "@/lib/db/client";
import { acceptOffer, declineOffer } from "@/lib/db/request-offers";
import { requestOfferSchema, type TeacherActionState } from "@/lib/validation/teacher";

/**
 * The teacher answers a request the branch changed (AA14, U4). The authority is
 * the request itself: only the account that sent it can answer — a teacher at
 * the branch or one who asked to teach there, never their assistant. The data
 * layer checks it on the locked row, with the branch, the deadline and (on
 * Accept) the rooms and times again.
 */
async function answer(
  formData: FormData,
  run: (input: { centerId: string; requestId: string; teacherUserId: string; locale: string }) => Promise<{ ok: boolean; error?: string }>,
  done: "accepted" | "declined",
): Promise<TeacherActionState> {
  const user = await getCurrentUser();
  if (!user) return { error: "notFound" };
  const parsed = requestOfferSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: "notFound" };
  const { locale, centerId, id } = parsed.data;
  const result = await run({ centerId, requestId: id, teacherUserId: user.id, locale });
  // Whatever came of it, the lists have changed — and a new teacher's whole portal has.
  revalidatePath(`/${locale}`, "layout");
  return result.ok ? { status: done } : { error: result.error };
}

export async function acceptOfferAction(_state: TeacherActionState, formData: FormData): Promise<TeacherActionState> {
  return answer(formData, (input) => acceptOffer(prisma, input), "accepted");
}

export async function declineOfferAction(_state: TeacherActionState, formData: FormData): Promise<TeacherActionState> {
  return answer(formData, (input) => declineOffer(prisma, input), "declined");
}
