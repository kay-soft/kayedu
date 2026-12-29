"use server";

import { revalidatePath } from "next/cache";

import { getCurrentUser } from "@/lib/auth/session";
import { prisma } from "@/lib/db/client";
import { createWorkspaceJoinLink, revokeWorkspaceJoinLink } from "@/lib/db/workspace-join-links";
import { ROUTES } from "@/lib/routes";
import {
  workspaceJoinLinkCreateSchema,
  workspaceJoinLinkRevokeSchema,
  type WorkspaceJoinLinkActionState,
} from "@/lib/validation/workspace-join-links";

/**
 * Teacher → Workspaces → a class or a session: "Share registration link" and
 * "Revoke" (AA10, T33, D-AA10-5). Every action takes the actor from the
 * session — never a posted user — and hands the posted workspace and target to
 * `lib/db/workspace-join-links.ts`, which re-resolves the workspace for that
 * owner, decides `workspaceCan`, and (for Share) adds premium and "not
 * archived". Nothing here is the boundary. Error keys resolve under
 * `WorkspaceJoinLinks.errors`.
 */

function revalidateTarget(locale: string, workspaceId: string, target: { classId?: string; sessionId?: string }): void {
  if (target.classId) revalidatePath(`/${locale}${ROUTES.teacherWorkspaceClass(workspaceId, target.classId)}`);
  if (target.sessionId) revalidatePath(`/${locale}${ROUTES.teacherWorkspaceSession(workspaceId, target.sessionId)}`);
}

/** "Share registration link": the token comes back **once**, in this answer only (it is stored hashed). */
export async function createWorkspaceJoinLinkAction(
  _state: WorkspaceJoinLinkActionState,
  formData: FormData,
): Promise<WorkspaceJoinLinkActionState> {
  const user = await getCurrentUser();
  if (!user) return { error: "forbidden" };
  const parsed = workspaceJoinLinkCreateSchema.safeParse(Object.fromEntries(formData));
  // A page opened before BUG8 can still post the old "until it ends".
  if (!parsed.success) return { error: parsed.error.issues.some((issue) => issue.path[0] === "duration") ? "duration" : "notFound" };
  const { locale, workspaceId, classId, sessionId, duration } = parsed.data;
  const result = await createWorkspaceJoinLink(
    prisma,
    user.id,
    workspaceId,
    classId ? { classGroupId: classId } : { sessionId: sessionId! },
    { duration },
  );
  if (!result.ok) return { error: result.error };
  revalidateTarget(locale, workspaceId, { classId, sessionId });
  return { status: "created", token: result.token, expiresAt: result.expiresAt.toISOString() };
}

/** "Revoke": reducing access, so no premium, and archived alike. */
export async function revokeWorkspaceJoinLinkAction(
  _state: WorkspaceJoinLinkActionState,
  formData: FormData,
): Promise<WorkspaceJoinLinkActionState> {
  const user = await getCurrentUser();
  if (!user) return { error: "forbidden" };
  const parsed = workspaceJoinLinkRevokeSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: "notFound" };
  const { locale, workspaceId, linkId, classId, sessionId } = parsed.data;
  const result = await revokeWorkspaceJoinLink(prisma, user.id, workspaceId, linkId);
  if (!result.ok) return { error: result.error === "notFound" ? "linkGone" : result.error };
  revalidateTarget(locale, workspaceId, { classId, sessionId });
  return { status: "revoked" };
}
