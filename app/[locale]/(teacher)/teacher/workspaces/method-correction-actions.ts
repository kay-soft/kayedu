"use server";

import { revalidatePath } from "next/cache";

import { getCurrentUser } from "@/lib/auth/session";
import { prisma } from "@/lib/db/client";
import { workspaceCorrectMethod } from "@/lib/db/workspace-attendance";
import {
  methodCorrectionState,
  workspaceMethodCorrectionSchema,
  type MethodCorrectionActionState,
} from "@/lib/validation/method-correction";

/**
 * Change payment method in the teacher's own workspace (BUG1B, D-BUG1B-4): on a
 * session's roster and on a product's page. The actor is the session's user;
 * `workspaceCorrectMethod` resolves the posted workspace for them and decides.
 */
export async function workspaceCorrectMethodAction(
  _state: MethodCorrectionActionState,
  formData: FormData,
): Promise<MethodCorrectionActionState> {
  const user = await getCurrentUser();
  if (!user) return { error: "forbidden" };
  const parsed = workspaceMethodCorrectionSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return methodCorrectionState(parsed.error);
  const { locale, workspaceId, mutationId, ...correction } = parsed.data;
  if (!mutationId) return { error: "formOutdated" };
  const result = await workspaceCorrectMethod(prisma, { actorUserId: user.id, teacherUserId: user.id }, workspaceId, {
    ...correction,
    formId: mutationId,
  });
  if (result.ok) revalidatePath(`/${locale}`, "layout");
  return methodCorrectionState(result);
}
