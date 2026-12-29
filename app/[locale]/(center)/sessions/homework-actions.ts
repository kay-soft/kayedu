"use server";

import { revalidatePath } from "next/cache";

import { PICK_BRANCH, requireBranchScope } from "@/lib/auth/branch-scope";
import { ctxCan, getTenantContext } from "@/lib/auth/tenant";
import { prisma } from "@/lib/db/client";
import { checkNotebookHomework } from "@/lib/db/notebook-homework";
import { centreReadFloor } from "@/lib/db/visibility";
import { ROUTES } from "@/lib/routes";
import { staffCheckHomeworkSchema, type CheckHomeworkState } from "@/lib/validation/notebook-homework";

/**
 * ADD1 (D-ADD1-4) — branch staff tick the notebook homework of the session
 * before, with `homework.check`, inside the branch's own data window (rule 9).
 * Staff never write the homework itself: there is no action for it here.
 */
export async function checkHomeworkAsStaffAction(_state: CheckHomeworkState, formData: FormData): Promise<CheckHomeworkState> {
  const ctx = await getTenantContext("center");
  if (requireBranchScope(ctx)) return PICK_BRANCH;
  if (!ctxCan(ctx, "homework.check")) return { error: "forbidden" };

  const parsed = staffCheckHomeworkSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: "notFound" };
  const { locale, sessionId, homeworkId, changes } = parsed.data;

  const result = await checkNotebookHomework(prisma, {
    centerId: ctx.center.id,
    sessionId,
    homeworkId,
    actor: { kind: "STAFF", userId: ctx.user.id, floor: centreReadFloor(ctx) },
    changes,
  });
  if (!result.ok) return { error: result.error };
  revalidatePath(`/${locale}${ROUTES.centerSession(sessionId)}`);
  return { status: "saved", conflicts: result.conflicts, marks: result.marks };
}
