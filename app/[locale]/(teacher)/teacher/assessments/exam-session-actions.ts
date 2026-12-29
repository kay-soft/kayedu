"use server";

import { revalidatePath } from "next/cache";

import { teacherBranchContext } from "@/lib/auth/teacher-scope";
import { findTeacherAssessment, resolveAssessmentTeacher, setExamSession } from "@/lib/db/assessments";
import { prisma } from "@/lib/db/client";
import { ROUTES } from "@/lib/routes";
import { examSessionSchema, type AssessmentActionState } from "@/lib/validation/assessments";

/**
 * BUG7 (note 33, D-BUG7-3): puts a draft exam on one of the teacher's exam
 * sessions, moves it to another, or takes it off. The rules — the teacher's own
 * session, one exam for each, a draft nobody has started, premium — are
 * `setExamSession`'s. A workspace has no exam sessions, so only a branch is asked.
 */
export async function setExamSessionAction(
  _state: AssessmentActionState,
  formData: FormData,
): Promise<AssessmentActionState> {
  const parsed = examSessionSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: "notFound" };
  const { locale, centerId, assessmentId, sessionId, intent } = parsed.data;
  if (intent === "attach" && !sessionId) return { error: "notFound" };

  const ctx = await teacherBranchContext(centerId);
  if (!ctx) return { error: "forbidden" };
  const teacher = await resolveAssessmentTeacher(prisma, ctx);
  if (!teacher) return { error: "forbidden" };

  const current = await findTeacherAssessment(prisma, teacher, assessmentId);
  if (!current) return { error: "notFound" };
  const result = await setExamSession(prisma, { userId: ctx.user.id }, teacher, assessmentId, intent === "attach" ? sessionId : null);
  if (!result.ok) return { error: result.error };
  revalidatePath(`/${locale}${ROUTES.teacherAssessments}`);
  revalidatePath(`/${locale}${ROUTES.teacherAssessment(assessmentId)}`);
  if (current.classGroupId) revalidatePath(`/${locale}${ROUTES.teacherClass(current.classGroupId)}`);
  // The session it was on, and the one it is on now.
  for (const id of new Set([current.sessionId, sessionId])) if (id) revalidatePath(`/${locale}${ROUTES.teacherSession(id)}`);
  return { status: intent === "attach" ? "attached" : "detached" };
}
