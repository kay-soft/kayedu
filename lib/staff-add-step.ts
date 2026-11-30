import { ctxCan, type TenantContext } from "@/lib/auth/tenant";
import { prisma } from "@/lib/db/client";
import {
  changeStudentGradeHere,
  describeGradeWarning,
  studentGradeCheck,
} from "@/lib/db/staff-add";
import type { GradeChanged, GradeDecision, GradeWarning } from "@/lib/grade-warning";

/**
 * Y8 (D-Y08) — the grade warning step every staff add runs **before anything
 * is written** (the desk, the session page, the class page's Enrol, the
 * student page's Enrol). With no answer yet and a mismatch, it refuses with
 * `gradeMismatch` and the step's content; "continue" goes on; "change" first
 * moves this branch's grade on file to the class's or session's grade
 * (`student.promote`, audited, refused while classes of the current grade are
 * active) and then goes on. The grade change commits on its own: if the add
 * is refused afterwards, the grade stays changed (the warning would not come
 * back for the branch layer) and the step says so through `gradeChanged`.
 */
export type GradeStepResult =
  | { proceed: true; changed: GradeChanged | null }
  | {
      proceed: false;
      error: "gradeMismatch" | "gradeHasClasses" | "gradeNotOffered" | "forbidden" | "notFound";
      gradeWarning?: GradeWarning;
    };

export async function runGradeStep(
  ctx: TenantContext,
  params: {
    studentProfileId: string;
    targetGradeId: string | null;
    targetKind: GradeWarning["targetKind"];
    decision: GradeDecision | undefined;
    locale: string;
  },
): Promise<GradeStepResult> {
  const { studentProfileId, targetGradeId, targetKind, decision, locale } = params;
  const centerId = ctx.center.id;
  const layers = await studentGradeCheck(prisma, centerId, studentProfileId, targetGradeId);
  if (!layers || !targetGradeId) return { proceed: true, changed: null };

  // "Change their grade here" only with `student.promote` (the student page's
  // own gate), and only when the branch's grade is the one that differs.
  const canChange = ctxCan(ctx, "student.promote") && layers.branchGradeId !== targetGradeId;
  const describe = (blockingClassIds?: string[]) =>
    describeGradeWarning(prisma, {
      centerId,
      locale,
      studentProfileId,
      targetGradeId,
      targetKind,
      layers,
      canChange,
      blockingClassIds,
    });

  if (!decision) return { proceed: false, error: "gradeMismatch", gradeWarning: await describe() };
  if (decision === "continue") return { proceed: true, changed: null };

  if (!ctxCan(ctx, "student.promote")) return { proceed: false, error: "forbidden" };
  const result = await changeStudentGradeHere(prisma, {
    centerId,
    studentProfileId,
    toGradeId: targetGradeId,
    actorUserId: ctx.user.id,
  });
  if (!result.ok) {
    if (result.error === "notFound") return { proceed: false, error: "notFound" };
    if (result.error === "gradeHasClasses") {
      return { proceed: false, error: "gradeHasClasses", gradeWarning: await describe(result.classGroupIds) };
    }
    return { proceed: false, error: "gradeNotOffered", gradeWarning: await describe() };
  }
  return {
    proceed: true,
    changed: result.changed
      ? { name: layers.firstName, askAccount: result.accountGradeId !== targetGradeId }
      : null,
  };
}
