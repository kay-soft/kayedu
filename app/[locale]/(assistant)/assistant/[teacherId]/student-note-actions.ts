"use server";

import { revalidatePath } from "next/cache";

import { assistantActionScope, scopeCan, type AssistantScope } from "@/lib/auth/assistant-context";
import { prisma } from "@/lib/db/client";
import { checkNotebookHomework, setNotebookHomework, type NotebookActor } from "@/lib/db/notebook-homework";
import { setSessionStudentNote } from "@/lib/db/session-notes";
import { ROUTES } from "@/lib/routes";
import {
  assistantCheckHomeworkSchema,
  assistantGiveHomeworkSchema,
  type CheckHomeworkState,
  type GiveHomeworkState,
} from "@/lib/validation/notebook-homework";
import { assistantStudentNoteSchema, type StudentNoteState } from "@/lib/validation/session-notes";

const FORBIDDEN = { error: "forbidden" } as const;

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

/**
 * ADD1 (D-ADD1) — a co-teacher assistant gives and checks the teacher's
 * notebook homework, under `assessments.manage`. The teacher is re-resolved
 * with the session's user, and the posted place is accepted only when it is one
 * of **that teacher's** where the grant holds; the writers ask it all again in
 * their transaction, and audit actor = the assistant, onBehalfOf = the teacher
 * (rule 14).
 */
function assistantPlace(scope: AssistantScope, centerId: string) {
  const place =
    scope.branches.find((branch) => branch.centerId === centerId) ?? scope.workspaces.find((workspace) => workspace.centerId === centerId);
  if (!place || !scopeCan(scope, "assessments.manage", place.centerId)) return null;
  const teacherUserId = scope.acting.teacherUserId;
  const actor = { kind: "ASSISTANT", userId: scope.user.id, teacherUserId, floor: place.floor } satisfies NotebookActor;
  return { centerId: place.centerId, teacherUserId, actor };
}

export async function assistantGiveHomeworkAction(_state: GiveHomeworkState, formData: FormData): Promise<GiveHomeworkState> {
  const parsed = assistantGiveHomeworkSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: parsed.error.issues.some((issue) => issue.message === "tooLong") ? "tooLong" : "notFound" };
  const { locale, teacherId, centerId, sessionId, text } = parsed.data;
  const scope = await assistantActionScope(teacherId);
  if (!scope) return FORBIDDEN;
  const place = assistantPlace(scope, centerId);
  if (!place) return FORBIDDEN;

  const result = await setNotebookHomework(prisma, { centerId: place.centerId, sessionId, actor: place.actor, text });
  if (!result.ok) return { error: result.error };
  revalidatePath(`/${locale}${ROUTES.assistantHome(place.teacherUserId)}`, "layout");
  return { status: result.changed ? "saved" : "unchanged" };
}

export async function assistantCheckHomeworkAction(_state: CheckHomeworkState, formData: FormData): Promise<CheckHomeworkState> {
  const parsed = assistantCheckHomeworkSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: "notFound" };
  const { locale, teacherId, centerId, sessionId, homeworkId, changes } = parsed.data;
  const scope = await assistantActionScope(teacherId);
  if (!scope) return FORBIDDEN;
  const place = assistantPlace(scope, centerId);
  if (!place) return FORBIDDEN;

  const result = await checkNotebookHomework(prisma, { centerId: place.centerId, sessionId, homeworkId, actor: place.actor, changes });
  if (!result.ok) return { error: result.error };
  revalidatePath(`/${locale}${ROUTES.assistantHome(place.teacherUserId)}`, "layout");
  return { status: "saved", conflicts: result.conflicts, marks: result.marks };
}
