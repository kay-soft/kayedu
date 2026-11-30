/**
 * Y8 (D-Y08) — the grade check before staff add a student to a class or a
 * session (docs/00 §5.1 "Grade has two layers"). Pure: no Prisma, no React,
 * so the data layer, the Server Actions, the client step and the gates share
 * the one rule.
 *
 * A student has two grades: the branch's grade on file
 * (`StudentProfile.gradeId`) and their own account grade (`User.gradeId`).
 * Adding them to a class or a session with a grade warns first when **either
 * graded layer differs** from it. A layer with no grade is not a difference,
 * and a class or session with no grade is never checked.
 */
export function gradeMismatches(
  targetGradeId: string | null,
  branchGradeId: string | null,
  accountGradeId: string | null,
): boolean {
  if (!targetGradeId) return false;
  return (
    (branchGradeId !== null && branchGradeId !== targetGradeId) ||
    (accountGradeId !== null && accountGradeId !== targetGradeId)
  );
}

/** What staff answered on the warning step; absent until they have seen it. */
export type GradeDecision = "continue" | "change";

export const GRADE_DECISIONS = ["continue", "change"] as const;

/**
 * The warning step's content, already named for the viewer's language. Sent
 * back by the writer that refused to write without an answer.
 */
export type GradeWarning = {
  studentProfileId: string;
  /** The branch's own first name for the student (the relationship's record). */
  name: string;
  branchGrade: string | null;
  accountGrade: string | null;
  targetGrade: string;
  /** Whether the grade belongs to a class (enrol, a class session) or a one-time session. */
  targetKind: "class" | "session";
  /** `student.promote` — "Change their grade here" is offered only with it. */
  canChange: boolean;
  /** Set when "Change their grade here" was refused: the classes of the current grade. */
  blockingClasses?: string[];
};

/** After a grade change: remind staff the account grade is the student's to change. */
export type GradeChanged = { name: string; askAccount: boolean };
