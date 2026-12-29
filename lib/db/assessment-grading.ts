import type { Prisma, PrismaClient } from "@prisma/client";

// Relative imports on purpose — `npm run check:assessments` calls this module
// directly, outside Next (the lib/db/assessments.ts discipline).
import { markErrors, markedScore, type EssayMark, type MarkError } from "../assessments.ts";
import { finaliseIfDue } from "./assessment-attempts.ts";
import { holdsResultsAuthority } from "./assessment-results.ts";
import { onBehalfOf } from "./assistant-acting.ts";
import { workspaceWriteGate, type AssessmentActor, type AssessmentTeacher } from "./assessments.ts";
import { writeAuditRow } from "./audit-row.ts";
import { notifyAssessmentGraded } from "./notifications.ts";
import { WRITE_TRANSACTION_OPTIONS } from "./session-lifecycle.ts";
import { scopedWhere } from "./tenant-scope.ts";

/**
 * Marking essays (AA11, T46, D-AA11-4, D-AA11-5, D-AA11-9) — **the one writer**
 * of an essay's mark (`AssessmentAnswer.gradedPoints`, `feedback`, `gradedBy`,
 * `gradedAt`) and of a marked score (`AssessmentAttempt.score` once PENDING).
 *
 * **Who.** The results authority, re-read inside the write's transaction
 * (`holdsResultsAuthority`): the owning teacher, or their assistant with
 * `assessments.review` (Manage covers it) — the key that already opens Results
 * and an attempt's answers (D-W17, D-W37). The membership is still an ACTIVE
 * TEACHER one, and the branch still grants `assessment.manage.own` (in a
 * workspace, the owner's fixed capability). In a PERSONAL workspace the
 * write also passes `workspaceWriteGate` (not archived), whoever acts. Marking
 * needs no premium (BUG6, D-BUG6-3): a teacher finishes what was handed in
 * after premium ends. Their assistant's link needs it, so then only the teacher.
 *
 * **What.** One attempt at a time, all of its essays in one post:
 * - **Save marks** — while PENDING; any mark may still be empty. The score
 *   stays null.
 * - **Finish grading** — every essay marked; `score = autoScore + Σ gradedPoints`
 *   and GRADED, in one transaction. The student is told now if the score is
 *   already visible to them, else when it becomes so (computed on read).
 * - **A correction** — a GRADED attempt's marks or feedback changed; every
 *   essay stays marked, and the score is set again the same way.
 * Every write is audited `attempt.grade` — ids and numbers only (the points
 * before and after, by question id), never an answer or a feedback text
 * (D-20) — with the assistant as actor and the teacher on behalf (rule 14).
 *
 * A multiple-choice answer is never touched here: its points froze at
 * finalisation (D-W09); so did `autoScore` and `maxScore`.
 */

export type GradeAttemptError =
  | "forbidden"
  | "notFound"
  /** The attempt is still in progress. */
  | "notFinal"
  /** The assessment has no essay: nothing to mark (NOT_NEEDED). */
  | "notNeeded"
  | "invalid"
  | "premiumRequired"
  | "workspaceArchived";

export type GradeAttemptResult =
  | { ok: true; status: "saved" | "graded" | "corrected" | "unchanged"; score: number | null }
  | { ok: false; error: GradeAttemptError; errors?: MarkError[] };

/** Locks the attempt row so two markers, or a mark and a finalisation, take turns. */
async function lockAttemptRow(tx: Prisma.TransactionClient, centerId: string, attemptId: string) {
  await tx.$queryRaw`SELECT "id" FROM "AssessmentAttempt" WHERE "id" = ${attemptId} AND "centerId" = ${centerId} FOR UPDATE`;
}

function normalFeedback(feedback: string | null | undefined): string | null {
  const trimmed = (feedback ?? "").trim();
  return trimmed === "" ? null : trimmed;
}

export async function gradeAttempt(
  db: PrismaClient,
  actor: AssessmentActor,
  teacher: AssessmentTeacher,
  input: { assessmentId: string; attemptId: string; marks: EssayMark[]; finish: boolean },
  now: Date = new Date(),
): Promise<GradeAttemptResult> {
  const { centerId } = teacher;
  const { assessmentId, attemptId } = input;
  return db.$transaction(async (tx): Promise<GradeAttemptResult> => {
    if (!(await holdsResultsAuthority(tx, actor, teacher))) return { ok: false, error: "forbidden" };
    const gate = await workspaceWriteGate(tx, teacher, now, { needsPremium: false });
    if (gate) return { ok: false, error: gate };

    const assessment = await tx.assessment.findFirst({
      where: scopedWhere(centerId, { id: assessmentId, teacherMembershipId: teacher.membershipId, status: "PUBLISHED" as const }),
      select: { id: true, type: true, windowEnd: true, deadline: true, showScore: true },
    });
    if (!assessment) return { ok: false, error: "notFound" };
    const found = await tx.assessmentAttempt.findFirst({
      where: scopedWhere(centerId, { id: attemptId, assessmentId }),
      select: { id: true },
    });
    if (!found) return { ok: false, error: "notFound" };

    // An attempt past its end is final before it is marked (D-W10).
    await finaliseIfDue(tx, centerId, attemptId, now);
    await lockAttemptRow(tx, centerId, attemptId);
    const attempt = await tx.assessmentAttempt.findFirstOrThrow({
      where: scopedWhere(centerId, { id: attemptId, assessmentId }),
      select: { id: true, studentProfileId: true, submittedAt: true, gradingStatus: true, autoScore: true, score: true, maxScore: true },
    });
    if (attempt.submittedAt === null) return { ok: false, error: "notFinal" };
    if (attempt.gradingStatus === "NOT_NEEDED") return { ok: false, error: "notNeeded" };

    const essays = await tx.assessmentQuestion.findMany({
      where: scopedWhere(centerId, { assessmentId, kind: "ESSAY" as const }),
      orderBy: { position: "asc" },
      select: { id: true, points: true },
    });
    const graded = attempt.gradingStatus === "GRADED";
    const complete = input.finish || graded;
    const errors = markErrors(essays, input.marks, complete);
    if (errors.length > 0) return { ok: false, error: "invalid", errors };

    const stored = await tx.assessmentAnswer.findMany({
      where: scopedWhere(centerId, { attemptId, questionId: { in: essays.map((essay) => essay.id) } }),
      select: { id: true, questionId: true, gradedPoints: true, feedback: true },
    });
    const storedBy = new Map(stored.map((row) => [row.questionId, row]));
    const given = new Map(input.marks.map((mark) => [mark.questionId, mark]));

    const before: Record<string, number | null> = {};
    const after: Record<string, number | null> = {};
    let pointsChanged = 0;
    let feedbackChanged = 0;
    for (const essay of essays) {
      const row = storedBy.get(essay.id);
      const mark = given.get(essay.id);
      const oldPoints = row?.gradedPoints ?? null;
      const oldFeedback = row?.feedback ?? null;
      // An essay the post did not name keeps what it had.
      const newPoints = mark ? mark.points : oldPoints;
      const newFeedback = mark ? normalFeedback(mark.feedback) : oldFeedback;
      before[essay.id] = oldPoints;
      after[essay.id] = newPoints;
      const changedPoints = newPoints !== oldPoints;
      const changedFeedback = newFeedback !== oldFeedback;
      if (!changedPoints && !changedFeedback) continue;
      if (changedPoints) pointsChanged += 1;
      if (changedFeedback) feedbackChanged += 1;
      const data = {
        gradedPoints: newPoints,
        feedback: newFeedback,
        gradedBy: newPoints === null ? null : actor.userId,
        gradedAt: newPoints === null ? null : now,
      };
      if (row) {
        await tx.assessmentAnswer.updateMany({ where: scopedWhere(centerId, { id: row.id, attemptId }), data });
      } else {
        // Finalisation writes every essay's row; this only covers an attempt that predates it.
        await tx.assessmentAnswer.create({ data: { centerId, attemptId, questionId: essay.id, optionId: null, ...data } });
      }
    }

    const allMarked = essays.every((essay) => after[essay.id] !== null);
    const finishing = !graded && input.finish;
    const nothingChanged = pointsChanged === 0 && feedbackChanged === 0;
    if (nothingChanged && !finishing) return { ok: true, status: "unchanged", score: attempt.score };
    if (complete && !allMarked) return { ok: false, error: "invalid", errors: essays.filter((essay) => after[essay.id] === null).map((essay) => ({ questionId: essay.id, code: "unmarked" as const })) };

    let score: number | null = attempt.score;
    if (complete) {
      score = markedScore(attempt.autoScore ?? 0, essays.map((essay) => after[essay.id] as number));
      // The conditional write is the claim: a second "Finish" finds it GRADED already.
      const updated = await tx.assessmentAttempt.updateMany({
        where: scopedWhere(centerId, { id: attemptId, gradingStatus: graded ? ("GRADED" as const) : ("PENDING" as const) }),
        data: { score, gradingStatus: "GRADED", gradedAt: now, gradedBy: actor.userId },
      });
      if (updated.count === 0) return { ok: false, error: "notFound" };
    }

    await writeAuditRow(tx, {
      centerId,
      actorUserId: actor.userId,
      onBehalfOfUserId: onBehalfOf(actor.userId, teacher.userId),
      action: "attempt.grade",
      entityType: "AssessmentAttempt",
      entityId: attemptId,
      before: {
        gradingStatus: attempt.gradingStatus,
        score: attempt.score,
        points: before,
      },
      after: {
        assessmentId,
        studentProfileId: attempt.studentProfileId,
        gradingStatus: complete ? "GRADED" : "PENDING",
        autoScore: attempt.autoScore,
        score,
        maxScore: attempt.maxScore,
        points: after,
        correction: graded,
        pointsChanged,
        feedbackChanged,
      },
    });

    if (finishing) {
      await notifyAssessmentGraded(
        tx,
        {
          assessment: { ...assessment, centerId },
          attempt: { studentProfileId: attempt.studentProfileId, submittedAt: attempt.submittedAt, score, maxScore: attempt.maxScore },
        },
        now,
      );
    }
    return { ok: true, status: finishing ? "graded" : graded ? "corrected" : "saved", score };
  }, WRITE_TRANSACTION_OPTIONS);
}
