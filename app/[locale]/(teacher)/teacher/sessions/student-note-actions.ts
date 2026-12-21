"use server";

import { revalidatePath } from "next/cache";

import { getCurrentUser } from "@/lib/auth/session";
import { teacherBranchContext } from "@/lib/auth/teacher-scope";
import { prisma } from "@/lib/db/client";
import { setSessionStudentNote } from "@/lib/db/session-notes";
import { resolveWorkspaceAccess } from "@/lib/db/workspaces";
import { ROUTES } from "@/lib/routes";
import { studentNoteSchema, type StudentNoteState } from "@/lib/validation/session-notes";

/**
 * AA12 (T36, D-AA12-1) — the teacher's "Note for students", on their branch
 * session page or their workspace session page. The posted `centerId` is only
 * a hint: it is re-resolved through the teacher's own relations — an ACTIVE
 * TEACHER role at that branch (`teacherBranchContext`), else one of their own
 * PERSONAL workspaces (`resolveWorkspaceAccess`). The writer then finds the
 * session at that place only, re-checks it is this teacher's, that it has not
 * started, and (in a workspace) premium and "not archived", and audits.
 */
export async function saveTeacherStudentNoteAction(_state: StudentNoteState, formData: FormData): Promise<StudentNoteState> {
  const user = await getCurrentUser();
  if (!user) return { error: "forbidden" };
  const parsed = studentNoteSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: parsed.error.issues.some((issue) => issue.message === "tooLong") ? "tooLong" : "notFound" };
  const { locale, centerId, sessionId, note } = parsed.data;

  const branch = await teacherBranchContext(centerId);
  const placeId = branch?.center.id ?? (await resolveWorkspaceAccess(prisma, user.id, centerId))?.centerId ?? null;
  if (!placeId) return { error: "forbidden" };

  const result = await setSessionStudentNote(prisma, {
    centerId: placeId,
    sessionId,
    actor: { kind: "TEACHER", userId: user.id },
    note,
  });
  if (!result.ok) return { error: result.error };
  if (branch) revalidatePath(`/${locale}${ROUTES.teacherSession(sessionId)}`);
  else revalidatePath(`/${locale}${ROUTES.teacherWorkspaceSession(placeId, sessionId)}`);
  return { status: result.changed ? "saved" : "unchanged" };
}
