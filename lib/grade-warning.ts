/**
 * Y8 (D-Y08) — the check before a student is added to a class or a session
 * (docs/00 §5.1 "Grade has two layers"). Pure: no Prisma, no React, so the
 * data layer, the Server Actions, the client step and the gates share the one
 * rule. **BUG3 (D-BUG3-1): the education system is checked the same way as the
 * grade**, and a student is asked too (`studentStudyDifference`). It warns and
 * never blocks. **FIX1 (D-FIX1-7): the same step also says what the student
 * already has at that time**, at this branch; one answer goes for both.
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

/** A grade and an education system: what a class or session has, or one layer of a student's own. */
export type StudyPair = { gradeId: string | null; educationSystemId: string | null };

/** Neither: nothing to compare with. FIX1: also a student whose grade was asked about already. */
export const NO_STUDY: StudyPair = { gradeId: null, educationSystemId: null };

/** Which half differs. */
export type StudyDiffers = { grade: boolean; system: boolean };

/** The staff check: each half on its own, by the one rule above. Null when neither differs. */
export function studyMismatch(target: StudyPair, branch: StudyPair, account: StudyPair): StudyDiffers | null {
  const grade = gradeMismatches(target.gradeId, branch.gradeId, account.gradeId);
  const system = gradeMismatches(target.educationSystemId, branch.educationSystemId, account.educationSystemId);
  return grade || system ? { grade, system } : null;
}

/**
 * The student's own check (BUG3, Discover and Explore): what they say
 * themselves decides; the centre's record only where they say nothing — a
 * centre's old grade never argues with the student.
 */
export function studentStudyDifference(target: StudyPair, own: StudyPair, record: StudyPair | null): (StudyDiffers & { mine: StudyPair }) | null {
  const mine: StudyPair = {
    gradeId: own.gradeId ?? record?.gradeId ?? null,
    educationSystemId: own.educationSystemId ?? record?.educationSystemId ?? null,
  };
  const differs = studyMismatch(target, NO_STUDY, mine);
  return differs ? { ...differs, mine } : null;
}

/**
 * Z4 (D-Z04) — whether `target` is a **higher** grade than `current`: later in
 * the one shared list (`compareGradeOrder`, the one ordering — AA4).
 */
export function isHigherGrade(target: GradeOrderKey, current: GradeOrderKey): boolean {
  return compareGradeOrder(target, current) > 0;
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
 * FIX1 (D-FIX1-7): what the student already has at **this branch** at the time
 * of the class or session (`lib/db/add-clashes.ts`). A class once: the first
 * time it clashes, and how many more there are. `unnamed`: there is another
 * teacher's too, which a teacher is told without its name.
 */
export type AddClashes = {
  named: { label: string; day: string; time: string; more: number }[];
  unnamed: boolean;
};

/**
 * The warning step's content, already named for the viewer's language. Sent
 * back by the writer that refused to write without an answer.
 */
export type GradeWarning = {
  studentProfileId: string;
  /** The branch's own first name for the student (the relationship's record). */
  name: string;
  /** BUG3: which half differs — the step names each one that does. */
  differs: StudyDiffers;
  branchGrade: string | null;
  accountGrade: string | null;
  /** Empty when the class or session has no grade (then only the system differs). */
  targetGrade: string;
  /** BUG3: the education systems, when they differ. */
  system: { branch: string | null; account: string | null; target: string } | null;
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
  /** FIX1 — what they have at the same time. With neither half of `differs`, it is the whole question. */
  clashes?: AddClashes;
};

/** After a grade change (or a move): remind staff the account grade is the student's to change. */
export type GradeChanged = {
  name: string;
  askAccount: boolean;
  /** Z4 — after a move: how many classes of the old grade they left. */
  leftClasses?: number;
};
