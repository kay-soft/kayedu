"use server";

import { revalidatePath } from "next/cache";

import { teacherBranchContext } from "@/lib/auth/teacher-scope";
import { getWorkspaceContext } from "@/lib/auth/workspace-context";
import { gradeAttempt } from "@/lib/db/assessment-grading";
import { nextPendingAttempt } from "@/lib/db/assessment-results";
import { resolveAssessmentTeacher } from "@/lib/db/assessments";
import { prisma } from "@/lib/db/client";
import { redirect } from "@/lib/i18n/navigation";
import { ROUTES } from "@/lib/routes";
import { assessmentGradeSchema, marksFromForm, type GradeActionState } from "@/lib/validation/assessments";

/**
 * Marking one attempt's essays (AA11, T46, D-AA11-5) — the teacher's own.
 * Re-resolves the posted branch through the actor's own relations
 * (`teacherBranchContext`, or a PERSONAL workspace they own — never trusted,
 * U7), then the owning teacher there (`resolveAssessmentTeacher`). The authority,
 * the row being theirs, the attempt being final and every limit are the data
 * layer's (`gradeAttempt`, which re-reads them in its own transaction). "Finish
 * grading" moves on to the next attempt waiting for a mark, else back to Review.
 */
export async function gradeAttemptAction(_state: GradeActionState, formData: FormData): Promise<GradeActionState> {
  const parsed = assessmentGradeSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success || !parsed.data.centerId) return { error: "notFound" };
  const marks = marksFromForm(formData);
  if (!marks) return { error: "invalid" };
  const { locale, centerId, assessmentId, attemptId, intent } = parsed.data;

  const ctx = (await teacherBranchContext(centerId)) ?? (await getWorkspaceContext(centerId));
  if (!ctx) return { error: "forbidden" };
  const teacher = await resolveAssessmentTeacher(prisma, ctx);
  if (!teacher) return { error: "forbidden" };

  const result = await gradeAttempt(prisma, { userId: ctx.user.id }, teacher, {
    assessmentId,
    attemptId,
    marks,
    finish: intent === "finish",
  });
  if (!result.ok) return { error: result.error, markErrors: result.errors };

  revalidatePath(`/${locale}${ROUTES.teacherAssessments}`);
  revalidatePath(`/${locale}${ROUTES.teacherAssessmentResults(assessmentId)}`, "layout");
  revalidatePath(`/${locale}${ROUTES.teacherAssessmentReview(assessmentId)}`);
  if (result.status === "graded") {
    const next = await nextPendingAttempt(prisma, teacher, assessmentId, attemptId);
    redirect({
      href: next ? `${ROUTES.teacherAssessmentAttempt(assessmentId, next)}?graded=1` : `${ROUTES.teacherAssessmentReview(assessmentId)}?graded=1`,
      locale,
    });
  }
  return { status: result.status, savedAt: Date.now() };
}
