import type { AssessmentFinalisedBy, Prisma, PrismaClient } from "@prisma/client";

// Relative imports on purpose — `npm run check:assessments` calls this module
// directly, outside Next (the lib/db/assessments.ts discipline).
import {
  STUDENT_ASSESSMENT_SELECT,
  assessmentClosesAt,
  attemptEnd,
  attemptOrder,
  awaitingMark,
  essayMarksVisible,
  essayTextRefusal,
  finalisationDue,
  gradeAnswers,
  hasEssay,
  joinedAfterClose,
  percentage,
  revealAllowed,
  startRefusal,
  studentAssessmentState,
  studentScoreVisible,
  toStudentAssessment,
  totalPoints,
  type AssessmentTiming,
  type GradingStatus,
  type ScoreMode,
  type StudentAssessmentState,
  type StudentQuestion,
} from "../assessments.ts";
import { assessmentPlaceLabel, sessionLabelSelect, type SessionLabelSource } from "../session-label.ts";
import { audienceWhere, examSessionLabelSelect, inAudience } from "./assessment-audience.ts";
import { writeAuditRow } from "./audit-row.ts";
import { assessmentPart, type RecordPart } from "./record-part.ts";
import { WRITE_TRANSACTION_OPTIONS } from "./session-lifecycle.ts";
import { scopedData, scopedWhere } from "./tenant-scope.ts";

/**
 * A student's side of an exam or homework (W3a, D-W02, D-W05–D-W11, D-W31) —
 * every read and write that touches an attempt, per branch: each function takes
 * one `AssessmentStudent` (one branch's profile) and a student page or action
 * unions them across the person's profiles (U7, rule 1).
 *
 * **Correct answers never leave the server before reveal (rule 11).** Exactly two
 * places here read correctness: `finaliseAttemptTx`, to grade, and `revealOf`,
 * behind `revealAllowed`. Every other read uses `STUDENT_ASSESSMENT_SELECT` /
 * `toStudentAssessment` and selects `AssessmentAnswer.questionId` and `.optionId`
 * only. `check:assessments` asserts it by direct call and statically.
 *
 * **Essays (AA11, D-AA11-4–D-AA11-8).** An essay is answered as `text` (autosave
 * overwrites it; the word limit is counted here), never graded at finalisation:
 * the attempt freezes `autoScore` (its multiple-choice points) and waits as
 * PENDING with no score until the teacher marks it (lib/db/assessment-grading.ts).
 * A student reads their own text always, and its mark and feedback only through
 * `readEssayAnswers`, behind `essayMarksVisible` — never `gradedBy`, never
 * another student's text.
 *
 * **Who may open it is one rule, on every step (BUG7, D-BUG7-4):**
 * `./assessment-audience.ts`. An exam attached to an exam session opens only for
 * a student checked in to it now: the reads below ask it in their `where`, and
 * each writer again in its own transaction (`studentTouch`, `startAttempt`,
 * `submitAttempt`). To anyone else it does not exist.
 *
 * **Time is the server's (D-W09).** Every function takes `now`, the attempt's end
 * is derived from `startedAt`, and nothing the client sends moves it.
 *
 * **Lazy finalisation (D-W10).** `finaliseIfDue` is called by every read and write
 * that touches an attempt. No job, timer route or polling exists.
 */

type Db = PrismaClient | Prisma.TransactionClient;
type Tx = Prisma.TransactionClient;

/** One branch's student: the profile that owns the attempt, and who is acting. */
export type AssessmentStudent = {
  centerId: string;
  studentProfileId: string;
  userId: string;
  /** ADD7: read by a parent who may see only these teachers' exams and homework of the record. */
  onlyTeachers?: RecordPart;
};

function inTransaction<T>(db: Db, fn: (tx: Tx) => Promise<T>): Promise<T> {
  if ("$transaction" in db) return (db as PrismaClient).$transaction(fn, WRITE_TRANSACTION_OPTIONS);
  return fn(db);
}

/**
 * The student at this branch, or null: an ACTIVE profile of this person, re-read
 * here rather than trusted. Staff and parents have none, so they get nothing.
 */
export async function resolveAssessmentStudent(db: Db, centerId: string, userId: string): Promise<AssessmentStudent | null> {
  const profile = await db.studentProfile.findFirst({
    where: scopedWhere(centerId, { userId, active: true }),
    select: { id: true },
  });
  return profile ? { centerId, studentProfileId: profile.id, userId } : null;
}

/**
 * AA12 (T50, D-AA12-10): the child's student at one branch or workspace, for a
 * parent's **read-only** view — the child's own ACTIVE profile there, re-read
 * (never trusted). The caller takes `centerId` and `studentProfileId` from the
 * parent's own options (`requireParentUser`: ACTIVE family links only). The
 * result is handed only to the reads below (`listStudentAssessments`,
 * `readStudentAssessment` with `readOnly`, `readAttemptReveal`,
 * `readEssayAnswers`) — so the parent sees exactly what the child may see,
 * under the child's reveal rules (rule 11). No attempt writer takes it: every
 * attempt action resolves the signed-in person's own profile
 * (`resolveAssessmentStudent`), which a parent does not have.
 */
export async function resolveChildAssessmentStudent(db: Db, centerId: string, studentProfileId: string, onlyTeachers: RecordPart): Promise<AssessmentStudent | null> {
  const profile = await db.studentProfile.findFirst({
    where: scopedWhere(centerId, { id: studentProfileId, active: true }),
    select: { id: true, userId: true },
  });
  return profile ? { centerId, studentProfileId: profile.id, userId: profile.userId, ...(onlyTeachers ? { onlyTeachers } : {}) } : null;
}

const TIMING_SELECT = {
  type: true,
  windowStart: true,
  windowEnd: true,
  deadline: true,
  durationMinutes: true,
  oneSitting: true,
} as const;

/** The list's groups, in reading order (docs/04 §11.34). */
export const STUDENT_STATE_ORDER: readonly StudentAssessmentState[] = ["IN_PROGRESS", "OPEN", "UPCOMING", "SUBMITTED", "MISSED", "CLOSED"];

/** Semantic colours (rule 8): upcoming blue, in progress amber, submitted green, missed red. */
export const STUDENT_STATE_BADGE = {
  UPCOMING: "info",
  OPEN: "brand",
  IN_PROGRESS: "warning",
  SUBMITTED: "success",
  MISSED: "danger",
  CLOSED: "neutral",
} as const satisfies Record<StudentAssessmentState, "info" | "brand" | "warning" | "success" | "danger" | "neutral">;

export { ONE_SITTING_HEARTBEAT_SECONDS } from "../assessments.ts";

// ── Finalisation (D-W09, D-W10) ────────────────────────────────────────────

/**
 * Finalises one attempt in the caller's transaction. The conditional update is
 * the claim: it takes the row lock, so a saved answer committed before it is
 * graded and one arriving after it finds the attempt final; a second finaliser
 * matches nothing. Grading reads the saved answers after the claim, and score,
 * maxScore, isCorrect and pointsAwarded freeze in the same transaction — nobody
 * can read a final attempt without its score. Returns false if already final.
 */
async function finaliseAttemptTx(
  tx: Tx,
  centerId: string,
  attemptId: string,
  decision: { finalisedBy: AssessmentFinalisedBy; submittedAt: Date },
  actorUserId: string | null,
): Promise<boolean> {
  const claimed = await tx.assessmentAttempt.updateMany({
    where: scopedWhere(centerId, { id: attemptId, submittedAt: null }),
    data: { submittedAt: decision.submittedAt, finalisedBy: decision.finalisedBy },
  });
  if (claimed.count === 0) return false;

  const attempt = await tx.assessmentAttempt.findFirstOrThrow({
    where: scopedWhere(centerId, { id: attemptId }),
    select: { assessmentId: true, studentProfileId: true },
  });
  const questions = await tx.assessmentQuestion.findMany({
    where: scopedWhere(centerId, { assessmentId: attempt.assessmentId }),
    select: { id: true, kind: true, points: true, options: { select: { id: true, isCorrect: true } } },
  });
  const saved = await tx.assessmentAnswer.findMany({
    where: scopedWhere(centerId, { attemptId }),
    select: { questionId: true, optionId: true },
  });
  // AA11: only the multiple-choice questions are graded; an essay waits for its mark.
  const graded = gradeAnswers(questions, saved);

  // An unanswered question gets its row too, so the frozen record is complete.
  const savedIds = new Set(saved.map((answer) => answer.questionId));
  const missing = graded.answers.filter((answer) => !savedIds.has(answer.questionId));
  if (missing.length > 0) {
    await tx.assessmentAnswer.createMany({
      data: missing.map((answer) =>
        scopedData(centerId, { attemptId, questionId: answer.questionId, optionId: null, isCorrect: false, pointsAwarded: 0 }),
      ),
      skipDuplicates: true,
    });
  }
  // AA11: an essay left empty gets its row too (no text, no mark yet), so marking finds every essay.
  const emptyEssays = questions.filter((question) => question.kind === "ESSAY" && !savedIds.has(question.id));
  if (emptyEssays.length > 0) {
    await tx.assessmentAnswer.createMany({
      data: emptyEssays.map((question) => scopedData(centerId, { attemptId, questionId: question.id, optionId: null })),
      skipDuplicates: true,
    });
  }
  // One write per distinct outcome: every wrong answer, then each points value.
  const wrong = graded.answers.filter((answer) => !answer.isCorrect).map((answer) => answer.questionId);
  if (wrong.length > 0) {
    await tx.assessmentAnswer.updateMany({
      where: scopedWhere(centerId, { attemptId, questionId: { in: wrong } }),
      data: { isCorrect: false, pointsAwarded: 0 },
    });
  }
  const rightByPoints = new Map<number, string[]>();
  for (const answer of graded.answers) {
    if (!answer.isCorrect) continue;
    rightByPoints.set(answer.pointsAwarded, [...(rightByPoints.get(answer.pointsAwarded) ?? []), answer.questionId]);
  }
  for (const [pointsAwarded, ids] of rightByPoints) {
    await tx.assessmentAnswer.updateMany({
      where: scopedWhere(centerId, { attemptId, questionId: { in: ids } }),
      data: { isCorrect: true, pointsAwarded },
    });
  }
  // AA11 (D-AA11-4): the multiple-choice points freeze as autoScore on every
  // attempt. With no essay the score freezes with them, exactly as before
  // (NOT_NEEDED). With an essay the score stays null until marked (PENDING);
  // maxScore — every question's points — freezes either way.
  const pending = graded.hasEssay;
  await tx.assessmentAttempt.updateMany({
    where: scopedWhere(centerId, { id: attemptId }),
    data: {
      score: pending ? null : graded.score,
      maxScore: graded.maxScore,
      autoScore: graded.score,
      gradingStatus: pending ? "PENDING" : "NOT_NEEDED",
    },
  });

  // A deadline or gap finalisation may be triggered by anyone's read, so it has
  // no actor: the attempt's finalisedBy is the record of how it ended.
  await writeAuditRow(tx, {
    centerId,
    actorUserId,
    action: "attempt.submit",
    entityType: "AssessmentAttempt",
    entityId: attemptId,
    after: {
      assessmentId: attempt.assessmentId,
      studentProfileId: attempt.studentProfileId,
      finalisedBy: decision.finalisedBy,
      score: pending ? null : graded.score,
      maxScore: graded.maxScore,
      autoScore: graded.score,
      gradingStatus: pending ? "PENDING" : "NOT_NEEDED",
    },
  });
  return true;
}

/** Locks the attempt and reads it, so a decision cannot race a heartbeat or an autosave. */
async function lockAttempt(tx: Tx, centerId: string, attemptId: string) {
  await tx.$queryRaw`SELECT "id" FROM "AssessmentAttempt" WHERE "id" = ${attemptId} AND "centerId" = ${centerId} FOR UPDATE`;
  return tx.assessmentAttempt.findFirst({
    where: scopedWhere(centerId, { id: attemptId }),
    select: {
      id: true,
      assessmentId: true,
      studentProfileId: true,
      startedAt: true,
      lastSeenAt: true,
      submittedAt: true,
      assessment: { select: { ...TIMING_SELECT, classGroupId: true, examSessionId: true, classGroup: { select: { active: true } } } },
    },
  });
}

/**
 * BUG7 (D-BUG7-4): false when this attempt's exam is attached to an exam session
 * the student is not checked in to now. An attempt on any other exam is never
 * asked: it stays its owner's, enrolled or not, as before.
 */
async function stillOpenTo(
  tx: Tx,
  student: AssessmentStudent,
  assessment: { classGroupId: string | null; examSessionId: string | null },
): Promise<boolean> {
  return assessment.examSessionId === null || inAudience(tx, student.centerId, assessment, student.studentProfileId);
}

/**
 * D-W10: the one lazy finaliser. If the attempt is past its end or was left, it
 * is finalised and graded with what was saved; otherwise nothing changes.
 * Idempotent and race-safe, so any reader may call it: true = this call
 * finalised it. Writes no actor (see `finaliseAttemptTx`).
 */
export async function finaliseIfDue(db: Db, centerId: string, attemptId: string, now: Date): Promise<boolean> {
  return inTransaction(db, async (tx) => {
    const attempt = await lockAttempt(tx, centerId, attemptId);
    if (!attempt || attempt.submittedAt) return false;
    const due = finalisationDue(attempt.assessment, attempt, now);
    return due ? finaliseAttemptTx(tx, centerId, attemptId, due, null) : false;
  });
}

/** Every attempt on one assessment that is due, in the caller's transaction. */
export async function finaliseDueAttempts(tx: Tx, centerId: string, assessmentId: string, now: Date): Promise<number> {
  const open = await tx.assessmentAttempt.findMany({
    where: scopedWhere(centerId, { assessmentId, submittedAt: null }),
    select: { id: true },
  });
  let finalised = 0;
  for (const attempt of open) {
    if (await finaliseIfDue(tx, centerId, attempt.id, now)) finalised += 1;
  }
  return finalised;
}

/**
 * One student request on one attempt: finalise it if it is due, otherwise record
 * that the student is still there. Null when the attempt is not this student's,
 * or its exam no longer opens for them (BUG7: not checked in); `final` when it
 * can no longer be written to.
 */
async function studentTouch(tx: Tx, student: AssessmentStudent, attemptId: string, now: Date) {
  const attempt = await lockAttempt(tx, student.centerId, attemptId);
  if (!attempt || attempt.studentProfileId !== student.studentProfileId) return null;
  const open = await stillOpenTo(tx, student, attempt.assessment);
  if (attempt.submittedAt) return open ? { attempt, final: true } : null;
  const due = finalisationDue(attempt.assessment, attempt, now);
  if (due) {
    await finaliseAttemptTx(tx, student.centerId, attemptId, due, null);
    return open ? { attempt, final: true } : null;
  }
  if (!open) return null;
  await tx.assessmentAttempt.updateMany({
    where: scopedWhere(student.centerId, { id: attemptId, submittedAt: null }),
    data: { lastSeenAt: now },
  });
  return { attempt, final: false };
}

// ── Eligibility and start (D-W07) ──────────────────────────────────────────

/**
 * W9 (D-W42 item 3): true at a branch (unchanged), and in a PERSONAL workspace
 * only when the profile's `User` holds a login (`authId`) — the W8b "Linked".
 * Read at start only, beside the ACTIVE-enrolment check.
 */
async function linkedWhereRequired(tx: Tx, centerId: string, studentProfileId: string): Promise<boolean> {
  const centre = await tx.center.findUnique({ where: { id: centerId }, select: { kind: true } });
  if (!centre) return false;
  if (centre.kind !== "PERSONAL") return true;
  const profile = await tx.studentProfile.findFirst({
    where: scopedWhere(centerId, { id: studentProfileId, user: { authId: { not: null } } }),
    select: { id: true },
  });
  return profile !== null;
}

export type StartAttemptResult =
  | { ok: true; attemptId: string; resumed: boolean }
  | { ok: false; error: "notFound" | "notEligible" | "notOpenYet" | "closed" | "submitted" };

/**
 * Starts this student's one attempt, or resumes it. Eligibility is checked here
 * and only here: published, the class active, and in the audience now — an ACTIVE
 * enrolment, or (BUG7) a check-in to the exam session it is attached to.
 * `FOR SHARE` holds the row against an unpublish or delete mid-start, and the
 * unique index with `ON CONFLICT DO NOTHING` makes two tabs or a double tap one
 * row. Audited `attempt.start` once, by whichever call created it.
 */
export async function startAttempt(db: Db, student: AssessmentStudent, assessmentId: string, now: Date): Promise<StartAttemptResult> {
  const { centerId, studentProfileId } = student;
  return inTransaction(db, async (tx): Promise<StartAttemptResult> => {
    await tx.$queryRaw`SELECT "id" FROM "Assessment" WHERE "id" = ${assessmentId} AND "centerId" = ${centerId} FOR SHARE`;
    const assessment = await tx.assessment.findFirst({
      where: scopedWhere(centerId, { id: assessmentId, status: "PUBLISHED" as const }),
      select: { id: true, classGroupId: true, examSessionId: true, classGroup: { select: { active: true } }, ...TIMING_SELECT },
    });
    if (!assessment || assessment.classGroup?.active === false) return { ok: false, error: "notFound" };
    // BUG7: to a student who is not checked in, an attached exam does not exist — enrolled or not, resumed or new.
    if (!(await stillOpenTo(tx, student, assessment))) return { ok: false, error: "notFound" };

    const existing = await tx.assessmentAttempt.findFirst({
      where: scopedWhere(centerId, { assessmentId, studentProfileId }),
      select: { id: true },
    });
    if (existing) {
      const touched = await studentTouch(tx, student, existing.id, now);
      if (!touched || touched.final) return { ok: false, error: "submitted" };
      return { ok: true, attemptId: existing.id, resumed: true };
    }

    // An attached exam was asked above; any other needs an ACTIVE enrolment to start.
    const enrolled = assessment.examSessionId !== null || (await inAudience(tx, centerId, assessment, studentProfileId));
    if (!enrolled) return { ok: false, error: "notEligible" };
    // W9 (D-W42 item 3): in a PERSONAL workspace only a linked profile — one whose
    // `User` holds a login — may start. An unlinked one sits on a placeholder.
    if (!(await linkedWhereRequired(tx, centerId, studentProfileId))) return { ok: false, error: "notEligible" };
    const refusal = startRefusal(assessment, now);
    if (refusal) return { ok: false, error: refusal };

    const created = await tx.assessmentAttempt.createMany({
      data: [scopedData(centerId, { assessmentId, studentProfileId, startedAt: now, lastSeenAt: now })],
      skipDuplicates: true,
    });
    const row = await tx.assessmentAttempt.findFirstOrThrow({
      where: scopedWhere(centerId, { assessmentId, studentProfileId }),
      select: { id: true },
    });
    if (created.count === 0) return { ok: true, attemptId: row.id, resumed: true };
    await writeAuditRow(tx, {
      centerId,
      actorUserId: student.userId,
      action: "attempt.start",
      entityType: "AssessmentAttempt",
      entityId: row.id,
      after: { assessmentId, studentProfileId },
    });
    return { ok: true, attemptId: row.id, resumed: false };
  });
}

// ── Autosave, heartbeat, submit ────────────────────────────────────────────

export type SaveAnswerResult =
  | { ok: true }
  | { ok: false; error: "notFound" | "submitted" | "invalidOption" | "tooManyWords" | "tooLong" };

/** A multiple-choice pick (null clears it), or — AA11 — an essay's whole text ("" clears it). */
export type AnswerInput = { questionId: string; optionId: string | null } | { questionId: string; text: string };

/**
 * Saves one answer (D-W09). The option must belong to that question and the
 * question to this attempt's assessment; null clears it. Refused with
 * "submitted" once the attempt is final or due — and if due, finalised. The
 * result says nothing about correctness: `isCorrect` is set only at finalisation.
 *
 * AA11 (D-AA11-6): an essay's answer is its whole text, overwritten on every
 * autosave. It must be an ESSAY question (and a pick a MULTIPLE_CHOICE one —
 * else "invalidOption"), within the assessment's word limit, counted here
 * ("tooManyWords"), and 20,000 characters ("tooLong").
 */
export async function saveAnswer(
  db: Db,
  student: AssessmentStudent,
  attemptId: string,
  input: AnswerInput,
  now: Date,
): Promise<SaveAnswerResult> {
  const { centerId } = student;
  return inTransaction(db, async (tx): Promise<SaveAnswerResult> => {
    const touched = await studentTouch(tx, student, attemptId, now);
    if (!touched) return { ok: false, error: "notFound" };
    if (touched.final) return { ok: false, error: "submitted" };
    if (touched.attempt.assessment.classGroup?.active === false) return { ok: false, error: "notFound" };

    const question = await tx.assessmentQuestion.findFirst({
      where: scopedWhere(centerId, { id: input.questionId, assessmentId: touched.attempt.assessmentId }),
      select: { id: true, kind: true, assessment: { select: { essayWordLimit: true } } },
    });
    if (!question) return { ok: false, error: "invalidOption" };
    if ("text" in input) {
      if (question.kind !== "ESSAY") return { ok: false, error: "invalidOption" };
      const refused = essayTextRefusal(input.text, question.assessment.essayWordLimit);
      if (refused) return { ok: false, error: refused };
      const text = input.text.trim() === "" ? null : input.text;
      await tx.assessmentAnswer.upsert({
        where: { attemptId_questionId: { attemptId, questionId: question.id } },
        create: scopedData(centerId, { attemptId, questionId: question.id, optionId: null, text }),
        update: { text },
      });
      return { ok: true };
    }
    if (question.kind === "ESSAY") return { ok: false, error: "invalidOption" };
    if (input.optionId !== null) {
      const option = await tx.assessmentOption.findFirst({
        where: scopedWhere(centerId, { id: input.optionId, questionId: question.id }),
        select: { id: true },
      });
      if (!option) return { ok: false, error: "invalidOption" };
    }
    await tx.assessmentAnswer.upsert({
      where: { attemptId_questionId: { attemptId, questionId: question.id } },
      create: scopedData(centerId, { attemptId, questionId: question.id, optionId: input.optionId }),
      update: { optionId: input.optionId },
    });
    return { ok: true };
  });
}

export type AttemptClock = { endsAtMs: number; serverNowMs: number };
export type HeartbeatResult = ({ ok: true } & AttemptClock) | { ok: false; error: "notFound" | "submitted" };

/** "Still here": refreshes `lastSeenAt` (or finds the attempt over) and answers the server's clock. */
export async function attemptHeartbeat(db: Db, student: AssessmentStudent, attemptId: string, now: Date): Promise<HeartbeatResult> {
  return inTransaction(db, async (tx): Promise<HeartbeatResult> => {
    const touched = await studentTouch(tx, student, attemptId, now);
    if (!touched) return { ok: false, error: "notFound" };
    if (touched.final) return { ok: false, error: "submitted" };
    return {
      ok: true,
      endsAtMs: attemptEnd(touched.attempt.assessment, touched.attempt.startedAt).getTime(),
      serverNowMs: now.getTime(),
    };
  });
}

export type SubmitAttemptResult =
  | { ok: true; finalisedBy: AssessmentFinalisedBy }
  | { ok: false; error: "notFound" | "notOneSitting" };

/**
 * The student's submit, and the best-effort submit on page close
 * (`onlyOneSitting`: a default exam or homework simply stays open for re-entry).
 * An attempt already over is not rewritten, and a submit after the end finalises
 * it at its end, as DEADLINE or ONE_SITTING_GAP, so a late submit gains nothing.
 * Idempotent.
 */
export async function submitAttempt(
  db: Db,
  student: AssessmentStudent,
  attemptId: string,
  now: Date,
  options: { onlyOneSitting?: boolean } = {},
): Promise<SubmitAttemptResult> {
  const { centerId } = student;
  return inTransaction(db, async (tx): Promise<SubmitAttemptResult> => {
    const attempt = await lockAttempt(tx, centerId, attemptId);
    if (!attempt || attempt.studentProfileId !== student.studentProfileId) return { ok: false, error: "notFound" };
    if (options.onlyOneSitting && !attempt.assessment.oneSitting) return { ok: false, error: "notOneSitting" };
    const open = await stillOpenTo(tx, student, attempt.assessment);
    if (!attempt.submittedAt) {
      const due = finalisationDue(attempt.assessment, attempt, now);
      if (due) await finaliseAttemptTx(tx, centerId, attemptId, due, null);
      else if (!open) return { ok: false, error: "notFound" };
      else await finaliseAttemptTx(tx, centerId, attemptId, { finalisedBy: "STUDENT", submittedAt: now }, student.userId);
    }
    if (!open) return { ok: false, error: "notFound" };
    const final = await tx.assessmentAttempt.findFirstOrThrow({
      where: scopedWhere(centerId, { id: attemptId }),
      select: { finalisedBy: true },
    });
    return { ok: true, finalisedBy: final.finalisedBy! };
  });
}

// ── The student's list (per branch; the page unions them) ──────────────────

const classLabelSelect = (centerId: string) => {
  const catalog = sessionLabelSelect(centerId).classGroup.select.subject;
  return { subject: catalog, grade: catalog, educationSystem: catalog } as const;
};

/** What a student can see of the row: published, the class active, and theirs (enrolled, already started, or — attached — checked in). */
function visibleTo(student: AssessmentStudent, extra: Prisma.AssessmentWhereInput) {
  return scopedWhere(student.centerId, {
    status: "PUBLISHED" as const,
    AND: [extra, assessmentPart(student.onlyTeachers), audienceWhere({ studentProfileId: student.studentProfileId }, { orStarted: true })],
  });
}

export type StudentScore = {
  score: number;
  maxScore: number;
  percentage: number;
  /** AA11 (D-AA11-2): how the teacher chose to show it — "78 %" or "39 / 50". */
  mode: ScoreMode;
};

export type StudentAssessmentListItem = {
  id: string;
  type: AssessmentTiming["type"];
  title: string;
  state: StudentAssessmentState;
  /** What it is about, for `sessionDisplayName`: its class, or (BUG7) the one-time exam session it belongs to. */
  about: SessionLabelSource;
  windowStart: Date | null;
  windowEnd: Date | null;
  deadline: Date | null;
  /** The session's frozen timezone; null = the branch's (an exam with no session). */
  timeZone: string | null;
  /** Null unless the attempt is final and the teacher left showScore on (AA11: and, with an essay, marked and closed). */
  score: StudentScore | null;
  /** AA11: final, showScore on, and an essay still waiting for the teacher's mark. */
  awaitingMark: boolean;
  /** AA12 (T50): the session a homework is set from (an exam's linked one), else null — a schedule row's link. */
  sessionId: string | null;
  /** AA12 (T50): whether an attempt exists, and whether it is final — the parent's status, nothing more. */
  attempt: "NONE" | "OPEN" | "FINAL";
  /** ADD5 (D-ADD5-10): the teacher's switch. Which session, and whether of this student, is `requiredForOf`'s to say. */
  requiredToEnter: boolean;
};

/**
 * The score a student may see, or null (`studentScoreVisible`, D-AA11-7): with no
 * essay, as before; with an essay, only once marked, with showScore on, after it closed.
 */
function shownScore(
  assessment: Pick<AssessmentTiming, "type" | "windowEnd" | "deadline"> & { showScore: boolean; scoreMode: ScoreMode },
  attempt: { submittedAt: Date | null; score: number | null; maxScore: number | null; gradingStatus: GradingStatus } | null,
  now: Date,
): StudentScore | null {
  if (!attempt || !studentScoreVisible(assessment, attempt, now)) return null;
  const score = attempt.score!;
  const maxScore = attempt.maxScore!;
  return { score, maxScore, percentage: percentage(score, maxScore), mode: assessment.scoreMode };
}

/**
 * One branch's assessments for this student. Finalises what is due first (D-W10).
 * `within` is the calendar's range (W3b): an exam by when it opens, a homework by
 * its deadline. The rest of the rules are the list's own.
 */
export async function listStudentAssessments(
  db: Db,
  student: AssessmentStudent,
  now: Date,
  // Y17 (D-Y17 item 2): `classGroupId` narrows the list to one class — My classes' class page.
  options: { within?: { from: Date; to: Date }; classGroupId?: string } = {},
): Promise<StudentAssessmentListItem[]> {
  const { within, classGroupId } = options;
  const { centerId, studentProfileId } = student;
  const open = await db.assessmentAttempt.findMany({
    where: scopedWhere(centerId, { studentProfileId, submittedAt: null }),
    select: { id: true },
  });
  for (const attempt of open) await finaliseIfDue(db, centerId, attempt.id, now);

  const rows = await db.assessment.findMany({
    where: visibleTo(
      student,
      within
        ? {
            ...(classGroupId ? { classGroupId } : {}),
            OR: [
              { type: "EXAM" as const, windowStart: { gte: within.from, lte: within.to } },
              { type: "HOMEWORK" as const, deadline: { gte: within.from, lte: within.to } },
            ],
          }
        : classGroupId
          ? { classGroupId }
          : {},
    ),
    select: {
      id: true,
      title: true,
      showScore: true,
      scoreMode: true,
      sessionId: true,
      requiredToEnter: true,
      ...TIMING_SELECT,
      session: { select: { timezone: true } },
      classGroup: {
        select: {
          ...classLabelSelect(centerId),
          enrollments: { where: { studentProfileId, status: "ACTIVE" as const }, select: { enrolledAt: true } },
        },
      },
      // BUG7: read only for the rows that are attached to an exam session.
      examSession: {
        select: { ...examSessionLabelSelect(centerId), attendees: { where: { studentProfileId }, select: { recordedAt: true } } },
      },
      attempts: { where: { studentProfileId }, select: { submittedAt: true, score: true, maxScore: true, gradingStatus: true } },
    },
    orderBy: [{ windowEnd: "asc" }, { deadline: "asc" }],
  });

  const items: StudentAssessmentListItem[] = [];
  for (const row of rows) {
    const attempt = row.attempts[0] ?? null;
    const closes = assessmentClosesAt(row);
    const joinedAt = row.examSession ? row.examSession.attendees[0]?.recordedAt : row.classGroup?.enrollments[0]?.enrolledAt;
    // Joining a class later does not make its past exams "missed" — nor does a check-in after the exam closed.
    if (!attempt && joinedAt && joinedAfterClose(joinedAt, closes)) continue;
    items.push({
      id: row.id,
      type: row.type,
      title: row.title,
      state: studentAssessmentState(row, attempt, now),
      about: labelOf(row),
      windowStart: row.windowStart,
      windowEnd: row.windowEnd,
      deadline: row.deadline,
      timeZone: row.session?.timezone ?? null,
      score: shownScore(row, attempt, now),
      awaitingMark: awaitingMark(row, attempt),
      sessionId: row.sessionId,
      attempt: attempt === null ? "NONE" : attempt.submittedAt === null ? "OPEN" : "FINAL",
      requiredToEnter: row.requiredToEnter,
    });
  }
  return items;
}

/** The row's own label parts only: never the enrolment or the check-in read beside them. */
function labelOf(row: Parameters<typeof assessmentPlaceLabel>[0]): SessionLabelSource {
  const { classGroup, ...own } = assessmentPlaceLabel(row);
  const parts = (from: SessionLabelSource) => ({ subject: from.subject, grade: from.grade, educationSystem: from.educationSystem });
  return classGroup ? { classGroup: parts(classGroup) } : { title: own.title, ...parts(own) };
}

// ── One assessment: the page's read ────────────────────────────────────────

export type StudentTaking = {
  attemptId: string;
  questions: StudentQuestion[];
  /** questionId → the saved option id. Never whether it is right. */
  answers: Record<string, string | null>;
  /** AA11: questionId → the student's own saved essay text. */
  texts: Record<string, string>;
  /** AA11 (D-AA11-3): every essay answer's word limit. */
  wordLimit: number;
  clock: AttemptClock;
};

export type StudentAssessmentView = {
  id: string;
  type: AssessmentTiming["type"];
  title: string;
  instructions: string | null;
  about: SessionLabelSource;
  windowStart: Date | null;
  windowEnd: Date | null;
  deadline: Date | null;
  durationMinutes: number | null;
  oneSitting: boolean;
  questionCount: number;
  totalPoints: number;
  timeZone: string | null;
  /** ADD5 (D-ADD5-10): as on the list. */
  requiredToEnter: boolean;
  state: StudentAssessmentState;
  /** Open, no attempt yet, and an ACTIVE enrolment now (BUG7: attached — checked in, which seeing it already says). */
  canStart: boolean;
  /** Set only while in progress. The questions are sent to nobody before that. */
  taking: StudentTaking | null;
  /** Set only once final. */
  finished: {
    attemptId: string;
    finalisedBy: AssessmentFinalisedBy;
    submittedAt: Date;
    score: StudentScore | null;
    showCorrectAnswers: boolean;
    /** AA11: the assessment has an essay question. */
    hasEssay: boolean;
    /** AA11: the assessment has a multiple-choice question (something for showCorrectAnswers to reveal). */
    hasChoice: boolean;
    /** AA11: showScore on and an essay still waiting for its mark ("Waiting for your teacher's mark"). */
    awaitingMark: boolean;
    /** AA11: marked, but the score shows only once it closes (D-AA11-7). */
    markedShowsLater: boolean;
  } | null;
};

/**
 * The assessment page's read. Touches the attempt first (finalise, or "still
 * here"), then shapes the answer through the student serializer. Null when this
 * student cannot see it, which the page turns into a 404.
 */
export async function readStudentAssessment(
  db: Db,
  student: AssessmentStudent,
  assessmentId: string,
  now: Date,
  /**
   * AA12 (T50, D-AA12-10): the parent's read — it never records "still here"
   * (only the lazy finaliser runs, as any reader's may), never sends the
   * questions of an attempt in progress, and never offers Start.
   */
  options: { readOnly?: boolean } = {},
): Promise<StudentAssessmentView | null> {
  const readOnly = options.readOnly === true;
  const { centerId, studentProfileId } = student;
  const row = await db.assessment.findFirst({
    where: visibleTo(student, { id: assessmentId }),
    select: {
      ...STUDENT_ASSESSMENT_SELECT,
      showScore: true,
      showCorrectAnswers: true,
      scoreMode: true,
      requiredToEnter: true,
      session: { select: { timezone: true } },
      classGroup: {
        select: {
          ...classLabelSelect(centerId),
          enrollments: { where: { studentProfileId, status: "ACTIVE" as const }, select: { id: true } },
        },
      },
      examSessionId: true,
      examSession: { select: examSessionLabelSelect(centerId) },
    },
  });
  if (!row) return null;

  const found = await db.assessmentAttempt.findFirst({
    where: scopedWhere(centerId, { assessmentId, studentProfileId }),
    select: { id: true, submittedAt: true },
  });
  if (found && !found.submittedAt) {
    if (readOnly) await finaliseIfDue(db, centerId, found.id, now);
    else await inTransaction(db, (tx) => studentTouch(tx, student, found.id, now));
  }
  const attempt = found
    ? await db.assessmentAttempt.findFirstOrThrow({
        where: scopedWhere(centerId, { id: found.id }),
        select: { id: true, startedAt: true, submittedAt: true, finalisedBy: true, score: true, maxScore: true, gradingStatus: true },
      })
    : null;

  const state = studentAssessmentState(row, attempt, now);
  let taking: StudentTaking | null = null;
  if (attempt && !attempt.submittedAt && !readOnly) {
    const saved = await db.assessmentAnswer.findMany({
      where: scopedWhere(centerId, { attemptId: attempt.id }),
      select: { questionId: true, optionId: true, text: true },
    });
    taking = {
      attemptId: attempt.id,
      questions: toStudentAssessment(row, row.shuffle ? attemptOrder(attempt.id, row) : undefined).questions,
      answers: Object.fromEntries(saved.map((answer) => [answer.questionId, answer.optionId])),
      texts: Object.fromEntries(saved.flatMap((answer) => (answer.text !== null ? [[answer.questionId, answer.text]] : []))),
      wordLimit: row.essayWordLimit,
      clock: { endsAtMs: attemptEnd(row, attempt.startedAt).getTime(), serverNowMs: now.getTime() },
    };
  }

  return {
    id: row.id,
    type: row.type,
    title: row.title,
    instructions: row.instructions,
    about: labelOf(row),
    windowStart: row.windowStart,
    windowEnd: row.windowEnd,
    deadline: row.deadline,
    durationMinutes: row.durationMinutes,
    oneSitting: row.oneSitting,
    questionCount: row.questions.length,
    totalPoints: totalPoints(row.questions),
    timeZone: row.session?.timezone ?? null,
    requiredToEnter: row.requiredToEnter,
    state,
    canStart: !readOnly && !attempt && state === "OPEN" && (row.examSessionId !== null || (row.classGroup?.enrollments.length ?? 0) > 0),
    taking,
    finished:
      attempt?.submittedAt && attempt.finalisedBy
        ? {
            attemptId: attempt.id,
            finalisedBy: attempt.finalisedBy,
            submittedAt: attempt.submittedAt,
            score: shownScore(row, attempt, now),
            showCorrectAnswers: row.showCorrectAnswers,
            hasEssay: hasEssay(row.questions),
            hasChoice: row.questions.some((question) => question.kind !== "ESSAY"),
            awaitingMark: awaitingMark(row, attempt),
            markedShowsLater: row.showScore && attempt.gradingStatus === "GRADED" && !studentScoreVisible(row, attempt, now),
          }
        : null,
  };
}

// ── The reveal (D-W06, rule 11) ────────────────────────────────────────────

/** An assessment this student is in — and, read by a parent, in the part of the record they may see (ADD7). */
const theirOwn = (student: AssessmentStudent): Prisma.AssessmentWhereInput => ({
  AND: [audienceWhere({ studentProfileId: student.studentProfileId }, { orStarted: true }), assessmentPart(student.onlyTeachers)],
});

export type RevealedQuestion = {
  id: string;
  text: string;
  points: number;
  pointsAwarded: number;
  chosenOptionId: string | null;
  correctOptionId: string | null;
  isCorrect: boolean;
  options: { id: string; text: string }[];
};

/**
 * The only student read that carries correctness, and only when `revealAllowed`
 * says so: the attempt is final, the assessment has closed, and
 * showCorrectAnswers is on. Otherwise null, with nothing selected.
 * AA11: multiple-choice questions only — an essay has no correct answer, and
 * its mark is `readEssayAnswers`'s, under its own rule.
 */
export async function readAttemptReveal(
  db: Db,
  student: AssessmentStudent,
  attemptId: string,
  now: Date,
): Promise<RevealedQuestion[] | null> {
  const { centerId, studentProfileId } = student;
  await finaliseIfDue(db, centerId, attemptId, now);
  const attempt = await db.assessmentAttempt.findFirst({
    where: scopedWhere(centerId, { id: attemptId, studentProfileId, assessment: theirOwn(student) }),
    select: {
      id: true,
      submittedAt: true,
      assessment: { select: { id: true, type: true, windowEnd: true, deadline: true, showCorrectAnswers: true, shuffle: true } },
    },
  });
  if (!attempt || !revealAllowed(attempt.assessment, attempt, now)) return null;
  return revealOf(db, centerId, attempt.id, attempt.assessment.id, attempt.assessment.shuffle);
}

/** Reads correctness. Called only behind `revealAllowed`. */
async function revealOf(db: Db, centerId: string, attemptId: string, assessmentId: string, shuffle: boolean): Promise<RevealedQuestion[]> {
  const [questions, answers] = await Promise.all([
    db.assessmentQuestion.findMany({
      where: scopedWhere(centerId, { assessmentId }),
      orderBy: { position: "asc" },
      select: {
        id: true,
        position: true,
        kind: true,
        text: true,
        points: true,
        options: { orderBy: { position: "asc" }, select: { id: true, position: true, text: true, isCorrect: true } },
      },
    }),
    db.assessmentAnswer.findMany({
      where: scopedWhere(centerId, { attemptId }),
      select: { questionId: true, optionId: true, isCorrect: true, pointsAwarded: true },
    }),
  ]);
  const byQuestion = new Map(answers.map((answer) => [answer.questionId, answer]));
  const correctByQuestion = new Map(
    questions.map((question) => [question.id, question.options.find((option) => option.isCorrect)?.id ?? null]),
  );
  const order = shuffle ? attemptOrder(attemptId, { questions }) : undefined;
  const shaped = toStudentAssessment(
    {
      id: assessmentId,
      type: "EXAM",
      title: "",
      instructions: null,
      windowStart: null,
      windowEnd: null,
      deadline: null,
      durationMinutes: null,
      oneSitting: false,
      questions,
    },
    order,
  );
  // AA11: the order is drawn over every question (as the student took it); an
  // essay is then left out — it has no correct answer to reveal.
  return shaped.questions.filter((question) => question.kind !== "ESSAY").map((question) => {
    const answer = byQuestion.get(question.id);
    return {
      id: question.id,
      text: question.text,
      points: question.points,
      pointsAwarded: answer?.pointsAwarded ?? 0,
      chosenOptionId: answer?.optionId ?? null,
      correctOptionId: correctByQuestion.get(question.id) ?? null,
      isCorrect: answer?.isCorrect ?? false,
      options: question.options,
    };
  });
}

// ── The student's own essays (AA11, D-AA11-7) ──────────────────────────────

export type StudentEssayAnswer = {
  /** The question's id. */
  id: string;
  /** The question. */
  text: string;
  points: number;
  /** The student's own answer; null when they left it empty. */
  answer: string | null;
  /** Null until `essayMarksVisible`: marked, showScore on, and closed. Never who marked it. */
  mark: { points: number; feedback: string | null } | null;
};

/**
 * The student's own essay answers on their own final attempt, in the
 * assessment's order — their text always, the mark and feedback only when
 * `essayMarksVisible` holds (the marks are not even selected otherwise). Null
 * when it is not this student's final attempt. It never selects `gradedBy`,
 * and it reads one attempt of one profile, so never another student's text.
 */
export async function readEssayAnswers(
  db: Db,
  student: AssessmentStudent,
  attemptId: string,
  now: Date,
): Promise<StudentEssayAnswer[] | null> {
  const { centerId, studentProfileId } = student;
  await finaliseIfDue(db, centerId, attemptId, now);
  const attempt = await db.assessmentAttempt.findFirst({
    where: scopedWhere(centerId, { id: attemptId, studentProfileId, assessment: theirOwn(student) }),
    select: {
      id: true,
      submittedAt: true,
      gradingStatus: true,
      assessment: { select: { id: true, type: true, windowEnd: true, deadline: true, showScore: true } },
    },
  });
  if (!attempt || attempt.submittedAt === null) return null;
  const marksShown = essayMarksVisible(attempt.assessment, attempt, now);
  const [questions, answers] = await Promise.all([
    db.assessmentQuestion.findMany({
      where: scopedWhere(centerId, { assessmentId: attempt.assessment.id, kind: "ESSAY" as const }),
      orderBy: { position: "asc" },
      select: { id: true, text: true, points: true },
    }),
    marksShown
      ? db.assessmentAnswer.findMany({
          where: scopedWhere(centerId, { attemptId, question: { kind: "ESSAY" as const } }),
          select: { questionId: true, text: true, gradedPoints: true, feedback: true },
        })
      : db.assessmentAnswer
          .findMany({
            where: scopedWhere(centerId, { attemptId, question: { kind: "ESSAY" as const } }),
            select: { questionId: true, text: true },
          })
          .then((rows) => rows.map((row) => ({ ...row, gradedPoints: null, feedback: null }))),
  ]);
  const byQuestion = new Map(answers.map((answer) => [answer.questionId, answer]));
  return questions.map((question) => {
    const answer = byQuestion.get(question.id);
    return {
      id: question.id,
      text: question.text,
      points: question.points,
      answer: answer?.text ?? null,
      mark:
        marksShown && answer && answer.gradedPoints !== null
          ? { points: answer.gradedPoints, feedback: answer.feedback }
          : null,
    };
  });
}

// ── The parent's view (AA12, T50, D-AA12-10) ───────────────────────────────

/** What a parent reads about the child's work on one assessment. */
export type ChildAssessmentStatus = "NOT_STARTED" | "IN_PROGRESS" | "SUBMITTED" | "WAITING_FOR_MARKS" | "GRADED";

/** Semantic colours (rule 8): in progress / waiting amber, graded green, not started neutral. */
export const CHILD_STATUS_BADGE = {
  NOT_STARTED: "neutral",
  IN_PROGRESS: "warning",
  SUBMITTED: "info",
  WAITING_FOR_MARKS: "warning",
  GRADED: "success",
} as const satisfies Record<ChildAssessmentStatus, "neutral" | "warning" | "info" | "success">;

/**
 * The child's status, from the child's own list item and nothing else — so a
 * parent learns no more than the child: "Graded" only when the score is shown
 * to the child (`studentScoreVisible`), "Waiting for marks" only when the child
 * is told so (`awaitingMark`), otherwise "Submitted".
 */
export function childAssessmentStatus(item: Pick<StudentAssessmentListItem, "attempt" | "score" | "awaitingMark">): ChildAssessmentStatus {
  if (item.attempt === "NONE") return "NOT_STARTED";
  if (item.attempt === "OPEN") return "IN_PROGRESS";
  if (item.score) return "GRADED";
  if (item.awaitingMark) return "WAITING_FOR_MARKS";
  return "SUBMITTED";
}
