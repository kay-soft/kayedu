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
import { compareGradeOrder, type GradeOrderKey } from "./catalog.ts";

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

/**
 * Z4 (D-Z04) — whether `target` is a **higher** grade than `current`: the same
 * education system, later in its order (`compareGradeOrder`, the one
 * ordering). Grades of different systems are never higher or lower.
 */
export function isHigherGrade(target: GradeOrderKey, current: GradeOrderKey): boolean {
  return target.educationSystemId === current.educationSystemId && compareGradeOrder(target, current) > 0;
}

/**
 * What staff answered on the warning step; absent until they have seen it.
 * Z4: "move" — leave the classes of the grade here, change it, then the add,
 * all in one transaction.
 */
export type GradeDecision = "continue" | "change" | "move";

export const GRADE_DECISIONS = ["continue", "change", "move"] as const;

/** Z4 — the most classes one move may leave (a student's whole grade, with room to spare). */
export const MAX_MOVE_CLASSES = 50;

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
  /**
   * Z4 — the classes of the student's current grade here they are ACTIVE in
   * (active classes only). While there are any, "Change their grade here" is
   * refused, so the step shows it disabled with the reason.
   */
  currentClasses?: { id: string; label: string }[];
  /**
   * Z4 — "Move them to <target>: leave their <current> classes and continue":
   * offered when the target (a class's grade) is higher than the grade here
   * and the student holds classes of the grade here. `allowed` needs both
   * `class.manage` and `student.promote`; without them it shows disabled.
   */
  move?: { fromGrade: string; allowed: boolean };
};

/** After a grade change (or a move): remind staff the account grade is the student's to change. */
export type GradeChanged = {
  name: string;
  askAccount: boolean;
  /** Z4 — after a move: how many classes of the old grade they left. */
  leftClasses?: number;
};
