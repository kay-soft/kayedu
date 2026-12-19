"use server";

import { revalidatePath } from "next/cache";

import { assistantActionScope, scopeCan } from "@/lib/auth/assistant-context";
import { prisma } from "@/lib/db/client";
import { setSessionStudentNote } from "@/lib/db/session-notes";
import { ROUTES } from "@/lib/routes";
import { assistantStudentNoteSchema, type StudentNoteState } from "@/lib/validation/session-notes";

const FORBIDDEN: StudentNoteState = { error: "forbidden" };

/**
 * AA12 (T36, OD-19 decided — D-AA12-2): an assistant writes the "Note for
 * students" on the teacher's session, on the teacher's behalf. The teacher is
 * re-resolved with the session's user (`assistantActionScope`); the posted
 * place is accepted only when it is one of **that teacher's** branches or
 * workspaces in the scope where `assessments.manage` holds (`scopeCan`). The
 * writer then re-runs the whole decision in its transaction — the link and
 * `assistantCan` (`assistantMayAt`), the session the teacher's own, not
 * started, a workspace's premium and "not archived" — and audits with actor =
 * the assistant and onBehalfOf = the teacher (rule 14).
 */
export async function saveAssistantStudentNoteAction(_state: StudentNoteState, formData: FormData): Promise<StudentNoteState> {
  const parsed = assistantStudentNoteSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: parsed.error.issues.some((issue) => issue.message === "tooLong") ? "tooLong" : "notFound" };
  const { locale, teacherId, centerId, sessionId, note } = parsed.data;

  const scope = await assistantActionScope(teacherId);
  if (!scope) return FORBIDDEN;
  const place =
    scope.branches.find((branch) => branch.centerId === centerId) ?? scope.workspaces.find((workspace) => workspace.centerId === centerId);
  if (!place || !scopeCan(scope, "assessments.manage", place.centerId)) return FORBIDDEN;

  const result = await setSessionStudentNote(prisma, {
    centerId: place.centerId,
    sessionId,
    actor: { kind: "ASSISTANT", userId: scope.user.id, teacherUserId: scope.acting.teacherUserId },
    note,
  });
  if (!result.ok) return { error: result.error };
  revalidatePath(`/${locale}${ROUTES.assistantHome(scope.acting.teacherUserId)}`, "layout");
  return { status: result.changed ? "saved" : "unchanged" };
}
