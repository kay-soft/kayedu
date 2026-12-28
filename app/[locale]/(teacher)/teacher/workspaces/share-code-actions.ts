"use server";

import { revalidatePath } from "next/cache";

import { getCurrentUser } from "@/lib/auth/session";
import { prisma } from "@/lib/db/client";
import { revokeWorkspaceShareCode } from "@/lib/db/workspace-share-codes";
import { ROUTES } from "@/lib/routes";
import type { WorkspaceShareCodeActionState } from "@/lib/validation/workspace-share-codes";
import { workspaceStudentRecordSchema } from "@/lib/validation/workspace-students";

/**
 * A workspace student's page: "Revoke code", while a share code the teacher
 * handed over still works (W10, D-W43). Since BUG8 no code is made any more:
 * the student's own phone does it (D-BUG8-1). The actor is the session's —
 * never a posted user — and `lib/db/workspace-share-codes.ts` re-resolves the
 * workspace for that owner and decides `workspaceCan`. Nothing here is the
 * boundary. Error keys resolve under `WorkspaceStudents.errors`, then
 * `Workspaces.errors`.
 */

/** "Revoke code": reducing access, so no premium, and archived alike. */
export async function revokeWorkspaceShareCodeAction(
  _state: WorkspaceShareCodeActionState,
  formData: FormData,
): Promise<WorkspaceShareCodeActionState> {
  const user = await getCurrentUser();
  if (!user) return { error: "forbidden" };
  const parsed = workspaceStudentRecordSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: "notFound" };
  const { locale, workspaceId, studentProfileId } = parsed.data;
  const result = await revokeWorkspaceShareCode(prisma, user.id, workspaceId, studentProfileId);
  if (!result.ok) return { error: result.error === "notFound" ? "codeGone" : result.error };
  revalidatePath(`/${locale}${ROUTES.teacherWorkspaceStudent(workspaceId, studentProfileId)}`);
  return { status: "revoked" };
}
