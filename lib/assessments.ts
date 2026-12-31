/**
 * The assessment rules (W2, D-W01–D-W06, D-W30) — pure, no database, so
 * `check:assessments` runs them directly. Relative imports on purpose (the
 * lib/money.ts discipline). Data access lives in lib/db/assessments.ts.
 *
 * Also the ONE student-facing shape of an assessment (`toStudentAssessment`,
 * D-W09): it never carries `isCorrect` or any per-option correctness. The
 * student reads in lib/db/assessment-attempts.ts all go through it.
 *
 * W3a adds what an attempt derives and never stores (D-W31): its end, when it
 * is due, the student-facing state, the reveal moment, grading and the seeded
 * shuffle.
 */
import type { AssessmentFinalisedBy, AssessmentType } from "@prisma/client";

import { dateKey, parseTimeToMinutes, zonedDateTimeToUtc } from "./scheduling.ts";
import { ESSAY_MAX_CHARS, countWords } from "./word-count.ts";

export { countWords };

// ── Limits (D-W04, the W2 prompt's validation list) ────────────────────────

export const ASSESSMENT_LIMITS = {
  minOptions: 2,
  maxOptions: 5,
  /** A new question starts with this many empty options. */
  defaultOptions: 4,
  minPoints: 1,
  maxPoints: 100,
  defaultPoints: 1,
  maxQuestions: 200,
  questionText: 2_000,
  optionText: 500,
  title: 200,
  instructions: 2_000,
  minDuration: 1,
  maxDuration: 600,
  /** AA11 (D-AA11-3): one word limit for every essay answer of an assessment. */
  minWordLimit: 1,
  maxWordLimit: 2_000,
  defaultWordLimit: 200,
  /** AA11: an essay answer's characters, whatever its words (a CHECK backs it). */
  essayChars: ESSAY_MAX_CHARS,
  /** AA11: a mark's feedback (a CHECK backs it). */
  feedback: 1_000,
} as const;

// ── Question kinds and how a result is shown (AA11, T46) ───────────────────

/** D-AA11-1: multiple choice (graded at finalisation) or an essay (marked by the teacher). */
export const QUESTION_KINDS = ["MULTIPLE_CHOICE", "ESSAY"] as const;
export type QuestionKind = (typeof QUESTION_KINDS)[number];

/** D-AA11-2: "78 %" or "39 / 50" — a display choice; the stored score is points either way. */
export const SCORE_MODES = ["PERCENT", "POINTS"] as const;
export type ScoreMode = (typeof SCORE_MODES)[number];

/** A question with no `kind` (every row before AA11, and the W2 drafts) is multiple choice. */
export function questionKind(question: { kind?: QuestionKind | null }): QuestionKind {
  return question.kind ?? "MULTIPLE_CHOICE";
}

export function isEssay(question: { kind?: QuestionKind | null }): boolean {
  return questionKind(question) === "ESSAY";
}

export function hasEssay(questions: readonly { kind?: QuestionKind | null }[]): boolean {
  return questions.some(isEssay);
}

/** Why an essay answer cannot be saved, or null: over the word limit, or over the character cap. */
export function essayTextRefusal(text: string, wordLimit: number): "tooManyWords" | "tooLong" | null {
  if (text.length > ASSESSMENT_LIMITS.essayChars) return "tooLong";
  return countWords(text) > wordLimit ? "tooManyWords" : null;
}

export const EXAM_DEFAULT_DURATION_MINUTES = 30;
/** D-W03: the default deadline is the next session's start minus this. */
export const HOMEWORK_DEADLINE_LEAD_MINUTES = 30;
/** D-W03: with no next session, the homework session's end plus this. */
export const HOMEWORK_FALLBACK_DAYS = 7;

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;

// ── Defaults per type (D-W02, D-W03, D-W05, D-W06) ─────────────────────────

export type AssessmentSettings = {
  durationMinutes: number | null;
  oneSitting: boolean;
  shuffle: boolean;
  showScore: boolean;
  showCorrectAnswers: boolean;
  /** AA11 (D-AA11-2): Percent for both types. */
  scoreMode: ScoreMode;
  /** AA11 (D-AA11-3): 200 words for both types. */
  essayWordLimit: number;
  /** ADD5 (D-ADD5-1): "Required to enter the next session". Off at first; never on an exam session's exam. */
  requiredToEnter: boolean;
};

export function assessmentDefaults(type: AssessmentType): AssessmentSettings {
  const essays = { scoreMode: "PERCENT" as const, essayWordLimit: ASSESSMENT_LIMITS.defaultWordLimit, requiredToEnter: false };
  return type === "EXAM"
    ? { durationMinutes: EXAM_DEFAULT_DURATION_MINUTES, oneSitting: false, shuffle: true, showScore: false, showCorrectAnswers: false, ...essays }
    : { durationMinutes: null, oneSitting: false, shuffle: false, showScore: true, showCorrectAnswers: true, ...essays };
}

// ── The default homework deadline (D-W03) ──────────────────────────────────

export type SessionSlot = { date: Date; startTime: string; endTime: string };

/** A session's start or end as a UTC instant, in its own frozen timezone (D-14). */
export function sessionInstant(slot: SessionSlot, edge: "start" | "end", timeZone: string): Date {
  const minutes = parseTimeToMinutes(edge === "start" ? slot.startTime : slot.endTime);
  return zonedDateTimeToUtc(dateKey(slot.date), minutes, timeZone);
}

export type NextSessionCandidate = {
  status: string;
  rescheduledToId: string | null;
  start: Date;
};

/**
 * The class's next session after `after`: SCHEDULED (never cancelled, live or
 * held) and not moved away. The earliest start wins.
 */
export function pickNextSessionStart(candidates: readonly NextSessionCandidate[], after: Date): Date | null {
  let best: Date | null = null;
  for (const candidate of candidates) {
    if (candidate.status !== "SCHEDULED" || candidate.rescheduledToId !== null) continue;
    if (candidate.start.getTime() <= after.getTime()) continue;
    if (!best || candidate.start.getTime() < best.getTime()) best = candidate.start;
  }
  return best;
}

export type HomeworkDeadlineBasis = "nextSession" | "fallback";

/** D-W03: the next session's start − 30 minutes, else this session's end + 7 days. */
export function defaultHomeworkDeadline(input: {
  sessionEnd: Date;
  nextSessionStart: Date | null;
}): { deadline: Date; basis: HomeworkDeadlineBasis } {
  if (input.nextSessionStart) {
    return {
      deadline: new Date(input.nextSessionStart.getTime() - HOMEWORK_DEADLINE_LEAD_MINUTES * MINUTE_MS),
      basis: "nextSession",
    };
  }
  return { deadline: new Date(input.sessionEnd.getTime() + HOMEWORK_FALLBACK_DAYS * DAY_MS), basis: "fallback" };
}

// ── A draft and its validation (saved on every "Save draft") ───────────────

export type DraftOption = { text: string; isCorrect: boolean };
/** AA11: `kind` absent = multiple choice (`questionKind`). An essay has no options. */
export type DraftQuestion = { kind?: QuestionKind; text: string; points: number; options: DraftOption[] };

export type AssessmentDraft = AssessmentSettings & {
  title: string;
  instructions: string | null;
  windowStart: Date | null;
  windowEnd: Date | null;
  deadline: Date | null;
  questions: DraftQuestion[];
};

export function newDraftQuestion(kind: QuestionKind = "MULTIPLE_CHOICE"): DraftQuestion {
  if (kind === "ESSAY") return { kind, text: "", points: ASSESSMENT_LIMITS.defaultPoints, options: [] };
  return {
    kind,
    text: "",
    points: ASSESSMENT_LIMITS.defaultPoints,
    options: Array.from({ length: ASSESSMENT_LIMITS.defaultOptions }, () => ({ text: "", isCorrect: false })),
  };
}

export type DraftErrorCode =
  | "titleRequired"
  | "titleTooLong"
  | "instructionsTooLong"
  | "tooManyQuestions"
  | "questionTooLong"
  | "pointsRange"
  | "optionCount"
  | "optionTooLong"
  | "multipleCorrect"
  | "durationRange"
  | "windowOrder"
  | "durationLongerThanWindow"
  | "deadlineRequired"
  | "fieldsForType"
  /** AA11: an essay question has no options. */
  | "essayOptions"
  /** AA11: the essay word limit is a whole number from 1 to 2,000. */
  | "wordLimitRange"
  /** AA11: Percent or Points. */
  | "scoreMode";

/** `path` is "title", "durationMinutes", "questions.3", "questions.3.options.1" … */
export type DraftError = { path: string; code: DraftErrorCode };

/**
 * Every limit a draft must meet to be saved at all. Publishing has its own,
 * stricter list (`readiness`, enforced in W3). An empty array = savable.
 */
export function draftErrors(type: AssessmentType, draft: AssessmentDraft): DraftError[] {
  const errors: DraftError[] = [];
  const L = ASSESSMENT_LIMITS;

  if (draft.title.trim() === "") errors.push({ path: "title", code: "titleRequired" });
  else if (draft.title.length > L.title) errors.push({ path: "title", code: "titleTooLong" });
  if ((draft.instructions ?? "").length > L.instructions) errors.push({ path: "instructions", code: "instructionsTooLong" });

  // AA11 (D-AA11-2, D-AA11-3): the result's display and the one essay word limit.
  if (!(SCORE_MODES as readonly string[]).includes(draft.scoreMode)) errors.push({ path: "scoreMode", code: "scoreMode" });
  if (
    !Number.isInteger(draft.essayWordLimit) ||
    draft.essayWordLimit < L.minWordLimit ||
    draft.essayWordLimit > L.maxWordLimit
  ) {
    errors.push({ path: "essayWordLimit", code: "wordLimitRange" });
  }

  if (draft.durationMinutes !== null) {
    const d = draft.durationMinutes;
    if (!Number.isInteger(d) || d < L.minDuration || d > L.maxDuration) {
      errors.push({ path: "durationMinutes", code: "durationRange" });
    }
  }

  if (type === "EXAM") {
    if (draft.deadline !== null) errors.push({ path: "deadline", code: "fieldsForType" });
    const { windowStart, windowEnd } = draft;
    if (windowStart && windowEnd) {
      if (windowEnd.getTime() <= windowStart.getTime()) {
        errors.push({ path: "windowEnd", code: "windowOrder" });
      } else if (
        draft.durationMinutes !== null &&
        draft.durationMinutes * MINUTE_MS > windowEnd.getTime() - windowStart.getTime()
      ) {
        errors.push({ path: "durationMinutes", code: "durationLongerThanWindow" });
      }
    }
  } else {
    if (draft.windowStart !== null || draft.windowEnd !== null || draft.oneSitting) {
      errors.push({ path: "windowStart", code: "fieldsForType" });
    }
    if (draft.deadline === null) errors.push({ path: "deadline", code: "deadlineRequired" });
  }

  if (draft.questions.length > L.maxQuestions) errors.push({ path: "questions", code: "tooManyQuestions" });
  draft.questions.forEach((question, q) => {
    const at = `questions.${q}`;
    if (question.text.length > L.questionText) errors.push({ path: at, code: "questionTooLong" });
    if (!Number.isInteger(question.points) || question.points < L.minPoints || question.points > L.maxPoints) {
      errors.push({ path: `${at}.points`, code: "pointsRange" });
    }
    // AA11: an essay is its text and points — no option, so no correct one either.
    if (isEssay(question)) {
      if (question.options.length > 0) errors.push({ path: `${at}.options`, code: "essayOptions" });
      return;
    }
    if (question.options.length < L.minOptions || question.options.length > L.maxOptions) {
      errors.push({ path: `${at}.options`, code: "optionCount" });
    }
    if (question.options.filter((option) => option.isCorrect).length > 1) {
      errors.push({ path: `${at}.options`, code: "multipleCorrect" });
    }
    question.options.forEach((option, o) => {
      if (option.text.length > L.optionText) errors.push({ path: `${at}.options.${o}`, code: "optionTooLong" });
    });
  });
  return errors;
}

// ── "Ready to publish" (computed; enforced at publish, W3a) ────────────────

export type ReadinessKey = "hasQuestions" | "allTextFilled" | "oneCorrectEach" | "windowSet" | "windowEndInFuture" | "deadlineInFuture";
export type ReadinessItem = { key: ReadinessKey; ok: boolean };

export function readiness(
  type: AssessmentType,
  draft: Pick<AssessmentDraft, "windowStart" | "windowEnd" | "deadline" | "questions">,
  now: Date,
): ReadinessItem[] {
  const questions = draft.questions;
  const items: ReadinessItem[] = [
    { key: "hasQuestions", ok: questions.length > 0 },
    {
      key: "allTextFilled",
      ok:
        questions.length > 0 &&
        questions.every((q) => q.text.trim() !== "" && (isEssay(q) || q.options.every((o) => o.text.trim() !== ""))),
    },
    // AA11 (D-AA11-1): every multiple-choice question still needs exactly one
    // correct option; an essay needs only its text and points.
    {
      key: "oneCorrectEach",
      ok: questions.length > 0 && questions.every((q) => isEssay(q) || q.options.filter((o) => o.isCorrect).length === 1),
    },
  ];
  if (type === "EXAM") {
    items.push({ key: "windowSet", ok: draft.windowStart !== null && draft.windowEnd !== null });
    // An exam may be published while its window is already open, never after it closed.
    items.push({ key: "windowEndInFuture", ok: draft.windowEnd !== null && draft.windowEnd.getTime() > now.getTime() });
  } else items.push({ key: "deadlineInFuture", ok: draft.deadline !== null && draft.deadline.getTime() > now.getTime() });
  return items;
}

export function isReady(items: readonly ReadinessItem[]): boolean {
  return items.every((item) => item.ok);
}

/**
 * Z3 (D-Z03 item 5) — "Publish" straight from the builder saves and publishes
 * in one action, so the checks publish makes anyway (every draft limit, then
 * "Ready to publish") run **before anything is written**: null = clear to save
 * and publish. `publishAssessment` re-reads the saved row and stays the
 * authority.
 */
export function publishBlocker(
  type: AssessmentType,
  draft: AssessmentDraft,
  now: Date,
): { error: "invalid"; errors: DraftError[] } | { error: "notReady" } | null {
  const errors = draftErrors(type, draft);
  if (errors.length > 0) return { error: "invalid", errors };
  if (!isReady(readiness(type, draft, now))) return { error: "notReady" };
  return null;
}

export function totalPoints(questions: readonly { points: number }[]): number {
  return questions.reduce((sum, question) => sum + question.points, 0);
}

// ── The student-facing shape (D-W09) ───────────────────────────────────────

/**
 * The only select a student-reachable read may use. It never names
 * `isCorrect` (`check:assessments` asserts it, and that the serializer below
 * strips it from a row that carries it anyway).
 */
export const STUDENT_ASSESSMENT_SELECT = {
  id: true,
  type: true,
  title: true,
  instructions: true,
  windowStart: true,
  windowEnd: true,
  deadline: true,
  durationMinutes: true,
  oneSitting: true,
  shuffle: true,
  essayWordLimit: true,
  questions: {
    orderBy: { position: "asc" },
    select: {
      id: true,
      position: true,
      kind: true,
      text: true,
      points: true,
      options: { orderBy: { position: "asc" }, select: { id: true, position: true, text: true } },
    },
  },
} as const;

export type StudentOption = { id: string; text: string };
/** AA11: an essay has `kind` ESSAY and no options. */
export type StudentQuestion = { id: string; kind: QuestionKind; text: string; points: number; options: StudentOption[] };
export type StudentAssessment = {
  id: string;
  type: AssessmentType;
  title: string;
  instructions: string | null;
  windowStart: Date | null;
  windowEnd: Date | null;
  deadline: Date | null;
  durationMinutes: number | null;
  oneSitting: boolean;
  /** AA11 (D-AA11-3): every essay answer's word limit. */
  essayWordLimit: number;
  totalPoints: number;
  questions: StudentQuestion[];
};

/** Anything at least as wide as the student select — a teacher row included. */
export type StudentAssessmentSource = {
  id: string;
  type: AssessmentType;
  title: string;
  instructions: string | null;
  windowStart: Date | null;
  windowEnd: Date | null;
  deadline: Date | null;
  durationMinutes: number | null;
  oneSitting: boolean;
  /** AA11: absent = the default (200). */
  essayWordLimit?: number;
  questions: readonly {
    id: string;
    position: number;
    /** AA11: absent = multiple choice. */
    kind?: QuestionKind;
    text: string;
    points: number;
    options: readonly { id: string; position: number; text: string }[];
  }[];
};

/**
 * Builds the student view field by field — never a spread — so a correctness
 * flag on the source row cannot ride along. `order` (an attempt's seeded
 * order, D-W05; the preview: a fresh draw) lists question ids and, per
 * question, option ids; omitted = stored order.
 */
export function toStudentAssessment(
  source: StudentAssessmentSource,
  order?: { questions: string[]; options: Record<string, string[]> },
): StudentAssessment {
  const byPosition = <T extends { position: number }>(rows: readonly T[]) => [...rows].sort((a, b) => a.position - b.position);
  const arrange = <T extends { id: string }>(rows: T[], ids: string[] | undefined): T[] => {
    if (!ids) return rows;
    const index = new Map(ids.map((id, i) => [id, i]));
    return [...rows].sort((a, b) => (index.get(a.id) ?? 0) - (index.get(b.id) ?? 0));
  };
  const questions = arrange(byPosition(source.questions), order?.questions).map((question) => ({
    id: question.id,
    kind: questionKind(question),
    text: question.text,
    points: question.points,
    options: arrange(byPosition(question.options), order?.options[question.id]).map((option) => ({
      id: option.id,
      text: option.text,
    })),
  }));
  return {
    id: source.id,
    type: source.type,
    title: source.title,
    instructions: source.instructions,
    windowStart: source.windowStart,
    windowEnd: source.windowEnd,
    deadline: source.deadline,
    durationMinutes: source.durationMinutes,
    oneSitting: source.oneSitting,
    essayWordLimit: source.essayWordLimit ?? ASSESSMENT_LIMITS.defaultWordLimit,
    totalPoints: totalPoints(questions),
    questions,
  };
}

/**
 * A shuffled order of questions and of each question's options (D-W05) —
 * Fisher–Yates with an injected `random`, so a gate can pin it. An attempt
 * derives its order from its own id (`attemptOrder`); the preview draws a
 * fresh one per view.
 */
export function drawOrder(
  source: Pick<StudentAssessmentSource, "questions">,
  random: () => number = Math.random,
): { questions: string[]; options: Record<string, string[]> } {
  const shuffled = <T>(items: readonly T[]): T[] => {
    const out = [...items];
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
  };
  return {
    questions: shuffled(source.questions.map((question) => question.id)),
    options: Object.fromEntries(
      source.questions.map((question) => [question.id, shuffled(question.options.map((option) => option.id))]),
    ),
  };
}

// ── An attempt's time (D-W02, D-W03, D-W09, D-W10, D-W31) ──────────────────

/** One constant: a one-sitting attempt silent for longer than this was left (D-W31). */
export const ONE_SITTING_GRACE_SECONDS = 120;
/** How often an open one-sitting exam tells the server it is still there. */
export const ONE_SITTING_HEARTBEAT_SECONDS = 15;

/** The fields every time rule reads — never a question, never a correct mark. */
export type AssessmentTiming = {
  type: AssessmentType;
  windowStart: Date | null;
  windowEnd: Date | null;
  deadline: Date | null;
  durationMinutes: number | null;
  oneSitting: boolean;
};

/** When the assessment itself closes: an exam's window end, a homework's deadline. */
export function assessmentClosesAt(assessment: Pick<AssessmentTiming, "type" | "windowEnd" | "deadline">): Date | null {
  return assessment.type === "EXAM" ? assessment.windowEnd : assessment.deadline;
}

export function hasClosed(assessment: Pick<AssessmentTiming, "type" | "windowEnd" | "deadline">, now: Date): boolean {
  const closes = assessmentClosesAt(assessment);
  return closes !== null && now.getTime() >= closes.getTime();
}

/**
 * What a teacher without premium can still do something with (BUG6, D-BUG6-9,
 * D-BUG6-10): a draft, to delete it, and a published one that is still open, to
 * give it more time. For what a page lists or offers; the writers decide again.
 */
export function changeableWithoutPremium(
  assessment: Pick<AssessmentTiming, "type" | "windowEnd" | "deadline"> & { status: "DRAFT" | "PUBLISHED" },
  now: Date,
): boolean {
  return assessment.status === "DRAFT" || !hasClosed(assessment, now);
}

/**
 * Joined the class after it closed: they could never have taken it, so it is not
 * shown to them and not counted against them (D-W31, D-W33).
 */
export function joinedAfterClose(enrolledAt: Date, closes: Date | null): boolean {
  return closes !== null && enrolledAt.getTime() > closes.getTime();
}

/**
 * The attempt's end — derived, never stored. EXAM: min(startedAt + duration,
 * windowEnd). HOMEWORK: the deadline when untimed, else min(startedAt +
 * duration, deadline). A published row always has its window or deadline
 * (`readiness`); were one missing, the attempt ends at once rather than never.
 */
export function attemptEnd(assessment: AssessmentTiming, startedAt: Date): Date {
  const closes = assessmentClosesAt(assessment) ?? startedAt;
  if (assessment.durationMinutes === null) return closes;
  const timed = startedAt.getTime() + assessment.durationMinutes * MINUTE_MS;
  return new Date(Math.min(timed, closes.getTime()));
}

export type DueDecision = { finalisedBy: Extract<AssessmentFinalisedBy, "DEADLINE" | "ONE_SITTING_GAP">; submittedAt: Date };

/**
 * Is this open attempt already over, and how? A one-sitting attempt silent for
 * longer than the grace ended when it was last seen — unless the student was
 * still there within the grace of its end, which is an ordinary deadline. Any
 * other attempt past its end stops at its end, not at this read, so the time
 * taken is capped (D-W10).
 */
export function finalisationDue(
  assessment: AssessmentTiming,
  attempt: { startedAt: Date; lastSeenAt: Date },
  now: Date,
): DueDecision | null {
  const end = attemptEnd(assessment, attempt.startedAt);
  if (assessment.oneSitting) {
    const silentUntil = attempt.lastSeenAt.getTime() + ONE_SITTING_GRACE_SECONDS * 1_000;
    if (silentUntil < Math.min(now.getTime(), end.getTime())) {
      return { finalisedBy: "ONE_SITTING_GAP", submittedAt: attempt.lastSeenAt };
    }
  }
  if (now.getTime() >= end.getTime()) return { finalisedBy: "DEADLINE", submittedAt: end };
  return null;
}

export type StartRefusal = "notOpenYet" | "closed";

/** Start is refused before an exam's window, and after the window or deadline. */
export function startRefusal(assessment: AssessmentTiming, now: Date): StartRefusal | null {
  if (hasClosed(assessment, now)) return "closed";
  if (assessment.type === "EXAM" && assessment.windowStart && now.getTime() < assessment.windowStart.getTime()) {
    return "notOpenYet";
  }
  return null;
}

/**
 * Upcoming: an exam before its window. Open: startable. In progress: an attempt
 * not yet final. Submitted: final while the assessment is still open. Closed:
 * final and the assessment has closed, which is when a reveal can follow.
 * Missed: closed with no attempt.
 */
export type StudentAssessmentState = "UPCOMING" | "OPEN" | "IN_PROGRESS" | "SUBMITTED" | "MISSED" | "CLOSED";

export function studentAssessmentState(
  assessment: AssessmentTiming,
  attempt: { submittedAt: Date | null } | null,
  now: Date,
): StudentAssessmentState {
  if (attempt) {
    if (attempt.submittedAt === null) return "IN_PROGRESS";
    return hasClosed(assessment, now) ? "CLOSED" : "SUBMITTED";
  }
  const refusal = startRefusal(assessment, now);
  if (refusal === "closed") return "MISSED";
  return refusal === "notOpenYet" ? "UPCOMING" : "OPEN";
}

// ── The reveal moment (D-W06, CLAUDE.md rule 11) ───────────────────────────

/**
 * Correctness may leave the server only when ALL hold: the attempt is final,
 * the assessment has closed, and the teacher left showCorrectAnswers on. An
 * extension moves the close, so it moves this too.
 */
export function revealAllowed(
  assessment: Pick<AssessmentTiming, "type" | "windowEnd" | "deadline"> & { showCorrectAnswers: boolean },
  attempt: { submittedAt: Date | null },
  now: Date,
): boolean {
  return attempt.submittedAt !== null && hasClosed(assessment, now) && assessment.showCorrectAnswers;
}

/** The percentage is always derived from the frozen points, never stored (D-W04). */
export function percentage(score: number, maxScore: number): number {
  return maxScore > 0 ? Math.round((score * 100) / maxScore) : 0;
}

// ── Marking and what a student sees of it (AA11, D-AA11-4–D-AA11-8) ────────

/** A final attempt's marking: no essay, an essay waiting for its mark, or marked. */
export type GradingStatus = "NOT_NEEDED" | "PENDING" | "GRADED";

type RevealClock = Pick<AssessmentTiming, "type" | "windowEnd" | "deadline"> & { showScore: boolean };

/**
 * D-AA11-7 (rule 11): when a student or parent may read the score. With no
 * essay (NOT_NEEDED) nothing changes: the frozen score shows on submit when
 * showScore is on (D-W06). With an essay the score exists only once GRADED,
 * and shows only when showScore is on **and** the assessment has closed — the
 * same moment the essay marks and feedback show (`essayMarksVisible`).
 */
export function studentScoreVisible(
  assessment: RevealClock,
  attempt: { submittedAt: Date | null; score: number | null; maxScore: number | null; gradingStatus?: GradingStatus | null },
  now: Date,
): boolean {
  if (!assessment.showScore || attempt.submittedAt === null || attempt.score === null || attempt.maxScore === null) return false;
  const status = attempt.gradingStatus ?? "NOT_NEEDED";
  if (status === "NOT_NEEDED") return true;
  return status === "GRADED" && hasClosed(assessment, now);
}

/**
 * D-AA11-7: an essay's mark and feedback reach the student only when ALL hold —
 * the attempt is final and GRADED, showScore is on, and the assessment has
 * closed (an extension moves it). Never who marked it. showCorrectAnswers plays
 * no part: an essay has no correct answer.
 */
export function essayMarksVisible(
  assessment: RevealClock,
  attempt: { submittedAt: Date | null; gradingStatus: GradingStatus | null },
  now: Date,
): boolean {
  return attempt.submittedAt !== null && attempt.gradingStatus === "GRADED" && assessment.showScore && hasClosed(assessment, now);
}

/** "Waiting for your teacher's mark": a final attempt still PENDING, on an assessment whose score the student will see. */
export function awaitingMark(
  assessment: { showScore: boolean },
  attempt: { submittedAt: Date | null; gradingStatus: GradingStatus | null } | null,
): boolean {
  return assessment.showScore && attempt !== null && attempt.submittedAt !== null && attempt.gradingStatus === "PENDING";
}

export type EssayMark = { questionId: string; points: number | null; feedback: string | null };
export type MarkErrorCode = "pointsRange" | "feedbackTooLong" | "unmarked" | "unknownQuestion";
export type MarkError = { questionId: string; code: MarkErrorCode };

/**
 * D-AA11-5: the marks typed for one attempt's essays. Each is a whole number
 * from 0 to the question's points (empty = not marked yet), feedback up to
 * 1,000 characters. `complete` ("Finish grading", or a correction of a graded
 * attempt) needs every essay marked. Empty array = savable.
 */
export function markErrors(
  essays: readonly { id: string; points: number }[],
  marks: readonly EssayMark[],
  complete: boolean,
): MarkError[] {
  const errors: MarkError[] = [];
  const byId = new Map(essays.map((essay) => [essay.id, essay]));
  const given = new Map(marks.map((mark) => [mark.questionId, mark]));
  for (const mark of marks) {
    const essay = byId.get(mark.questionId);
    if (!essay) {
      errors.push({ questionId: mark.questionId, code: "unknownQuestion" });
      continue;
    }
    if (mark.points !== null && (!Number.isInteger(mark.points) || mark.points < 0 || mark.points > essay.points)) {
      errors.push({ questionId: mark.questionId, code: "pointsRange" });
    }
    if ((mark.feedback ?? "").length > ASSESSMENT_LIMITS.feedback) errors.push({ questionId: mark.questionId, code: "feedbackTooLong" });
  }
  if (complete) {
    for (const essay of essays) {
      const mark = given.get(essay.id);
      if (!mark || mark.points === null) errors.push({ questionId: essay.id, code: "unmarked" });
    }
  }
  return errors;
}

/** D-AA11-5: the marked score — the frozen multiple-choice points plus every essay's mark. */
export function markedScore(autoScore: number, essayPoints: readonly number[]): number {
  return essayPoints.reduce((sum, points) => sum + points, autoScore);
}

// ── Grading (D-W09) ────────────────────────────────────────────────────────

export type GradableQuestion = {
  id: string;
  /** AA11: absent = multiple choice. */
  kind?: QuestionKind;
  points: number;
  options: readonly { id: string; isCorrect: boolean }[];
};
export type GradedAnswer = { questionId: string; optionId: string | null; isCorrect: boolean; pointsAwarded: number };

/**
 * Grades the saved answers. A question with no saved option scores 0.
 *
 * AA11 (D-AA11-4): only the multiple-choice questions are graded here — `score`
 * is their points (the attempt's `autoScore`) and `answers` holds them alone;
 * an essay is never marked right or wrong. `maxScore` is every question's
 * points, essays included. `hasEssay` says whether the attempt waits for marks.
 */
export function gradeAnswers(
  questions: readonly GradableQuestion[],
  saved: readonly { questionId: string; optionId: string | null }[],
): { score: number; maxScore: number; answers: GradedAnswer[]; hasEssay: boolean } {
  const chosen = new Map(saved.map((answer) => [answer.questionId, answer.optionId]));
  const answers = questions.filter((question) => !isEssay(question)).map((question): GradedAnswer => {
    const optionId = chosen.get(question.id) ?? null;
    const isCorrect = optionId !== null && question.options.some((option) => option.id === optionId && option.isCorrect);
    return { questionId: question.id, optionId, isCorrect, pointsAwarded: isCorrect ? question.points : 0 };
  });
  return {
    score: answers.reduce((sum, answer) => sum + answer.pointsAwarded, 0),
    maxScore: totalPoints(questions),
    answers,
    hasEssay: hasEssay(questions),
  };
}

// ── The shuffled order of one attempt (D-W05) ──────────────────────────────

/** A small seeded generator (FNV-1a into mulberry32): the same seed, the same sequence. */
function seededRandom(seed: string): () => number {
  let state = 0x811c9dc5;
  for (let i = 0; i < seed.length; i++) {
    state ^= seed.charCodeAt(i);
    state = Math.imul(state, 0x01000193);
  }
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  };
}

/**
 * An attempt's order, computed on the server from its own id and stored
 * nowhere: stable on refresh, because the questions are locked from the first
 * attempt (D-W08), and different from another attempt's.
 */
export function attemptOrder(
  attemptId: string,
  source: Pick<StudentAssessmentSource, "questions">,
): { questions: string[]; options: Record<string, string[]> } {
  const byPosition = <T extends { position: number }>(rows: readonly T[]) => [...rows].sort((a, b) => a.position - b.position);
  return drawOrder(
    { questions: byPosition(source.questions).map((question) => ({ ...question, options: byPosition(question.options) })) },
    seededRandom(attemptId),
  );
}
