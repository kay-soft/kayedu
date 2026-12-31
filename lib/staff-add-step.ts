import { ctxCan, type TenantContext } from "@/lib/auth/tenant";
import { addClashes, type AddPlace } from "@/lib/db/add-clashes";
import { prisma } from "@/lib/db/client";
import { numberToAskFor, type NumberToAsk } from "@/lib/db/private-ends";
import {
  changeStudentGradeHere,
  describeClashWarning,
  describeGradeWarning,
  planGradeMove,
  studentStudyCheck,
  type GradeMovePlan,
} from "@/lib/db/staff-add";
import type { GradeChanged, GradeDecision, GradeWarning, StudyPair } from "@/lib/grade-warning";
import { centreTimeZone } from "@/lib/scheduling";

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
 *
 * BUG3 (D-BUG3-1): the target is the class's or session's grade **and**
 * education system. A system that differs asks the same question, with Cancel
 * and Continue; "change" and "move" stay about the grade.
 *
 * Z4 (D-Z04) — "move": for a class of a **higher** grade than the grade here,
 * "Move them to <grade>: leave their <grade here> classes and continue". The
 * step writes nothing for it: it checks `class.manage` and `student.promote`
 * and that the classes are still exactly the ones the confirmation named
 * (`moveClassIds`), and hands back the plan — the caller runs the move and
 * the add as ONE transaction (the move-then-add writer in `lib/db/staff-add.ts`, or `enrolAndCheckIn`'s `move` —
 * this module writes nothing and names no writer, which `check:enrollment` asserts),
 * so a refused add moves nothing.
 *
 * FIX1 (D-FIX1-7): the same step says what the student already has at this
 * branch at that time (`addClashes`), beside the grade or alone — then with
 * Cancel and Continue. One answer, whichever it is, goes for both.
 */
export type GradeStepResult =
  | { proceed: true; changed: GradeChanged | null; move: GradeStepMove | null }
  | {
      proceed: false;
      error: "gradeMismatch" | "gradeHasClasses" | "gradeNotOffered" | "gradeMoveChanged" | "forbidden" | "notFound";
      gradeWarning?: GradeWarning;
    };

/** A move the caller must run, with the add, in one transaction. */
export type GradeStepMove = { plan: GradeMovePlan; name: string };

export async function runGradeStep(
  ctx: TenantContext,
  params: {
    studentProfileId: string;
    /** The class's grade and education system, or a one-time session's own. */
    target: StudyPair;
    targetKind: GradeWarning["targetKind"];
    /** FIX1 — what they are being added to: the whole class, or this one session. */
    place: AddPlace;
    decision: GradeDecision | undefined;
    /** Z4 — the classes the move's confirmation named (posted back with "move"). */
    moveClassIds?: string[];
    locale: string;
  },
): Promise<GradeStepResult> {
  const { studentProfileId, target, targetKind, place, decision, locale } = params;
  const centerId = ctx.center.id;
  const layers = await studentStudyCheck(prisma, centerId, studentProfileId, target, locale);
  const clashesHere = () =>
    addClashes(prisma, { centerId, studentProfileId, place, reader: "branch", timeZone: centreTimeZone(ctx.settings), locale });
  if (!layers) {
    const clashes = decision ? null : await clashesHere();
    const gradeWarning = clashes && (await describeClashWarning(prisma, { centerId, locale, studentProfileId, targetKind, clashes }));
    return gradeWarning ? { proceed: false, error: "gradeMismatch", gradeWarning } : { proceed: true, changed: null, move: null };
  }
  const targetGradeId = layers.differs.grade ? target.gradeId : null;

  // "Change their grade here" only with `student.promote` (the student page's
  // own gate), and only when the branch's grade is the one that differs.
  const canChange = ctxCan(ctx, "student.promote") && targetGradeId !== null && layers.branchGradeId !== targetGradeId;
  // Z4 — the move ends enrolments (`class.manage`) and changes the grade (`student.promote`).
  const canMove = ctxCan(ctx, "class.manage") && ctxCan(ctx, "student.promote");
  const describe = async (blockingClassIds?: string[]): Promise<GradeWarning> => {
    const [warning, clashes] = await Promise.all([
      describeGradeWarning(prisma, {
        centerId,
        locale,
        studentProfileId,
        target,
        targetKind,
        layers,
        canChange,
        canMove,
        blockingClassIds,
      }),
      clashesHere(),
    ]);
    return { ...warning, ...(clashes ? { clashes } : {}) };
  };

  if (!decision) return { proceed: false, error: "gradeMismatch", gradeWarning: await describe() };
  if (decision === "continue") return { proceed: true, changed: null, move: null };
  // Only a grade can be changed from here; one that matches has nothing to change to.
  if (!targetGradeId) return { proceed: false, error: "gradeMismatch", gradeWarning: await describe() };

  if (decision === "move") {
    if (!canMove) return { proceed: false, error: "forbidden" };
    const plan =
      targetKind === "class"
        ? await planGradeMove(prisma, centerId, studentProfileId, layers.branchGradeId, targetGradeId)
        : null;
    const named = new Set(params.moveClassIds ?? []);
    const same =
      plan !== null &&
      plan.classGroupIds.length === named.size &&
      plan.classGroupIds.every((id) => named.has(id));
    // Nothing to move any more, or not what the confirmation named: show the step again.
    if (!same) return { proceed: false, error: "gradeMoveChanged", gradeWarning: await describe() };
    return { proceed: true, changed: null, move: { plan, name: layers.firstName } };
  }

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
    move: null,
    changed: result.changed
      ? { name: layers.firstName, askAccount: result.accountGradeId !== targetGradeId }
      : null,
  };
}

/**
 * ADD7 (D-ADD7-15) — after staff enrolled somebody: whether to ask for a number now. Only
 * for a teacher's private student in a class of another teacher, and only of staff who may
 * write it down. The enrolment itself gives the branch no number.
 */
export async function askNumberAfter(ctx: TenantContext, params: { studentProfileId: string; classGroupId: string; locale: string }): Promise<{ askNumber?: NumberToAsk }> {
  if (!ctxCan(ctx, "student.manage")) return {};
  const askNumber = await numberToAskFor(prisma, { centerId: ctx.center.id, ...params });
  return askNumber ? { askNumber } : {};
}

/** Z4 — after a move committed with its add: the same hint as a change, plus how many classes they left. */
export function movedNote(move: GradeStepMove, done: { left: number; accountGradeId: string | null }): GradeChanged {
  return { name: move.name, askAccount: done.accountGradeId !== move.plan.toGradeId, leftClasses: done.left };
}
