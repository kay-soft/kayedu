import type { AssessmentType } from "@prisma/client";

import { assessmentDefaults } from "@/lib/assessments";
import type { TeacherAssessment } from "@/lib/db/assessments";
import { fieldsFromInstant, type AssessmentPayload } from "@/lib/validation/assessments";

/**
 * The builder's starting point for a new draft: the per-type defaults
 * (D-W02–D-W06). BUG7: an exam for an exam session starts with that session's
 * own times, which the teacher may change.
 */
export function newPayload(
  type: AssessmentType,
  deadline: Date | null,
  zone: string,
  window: { start: Date; end: Date } | null = null,
): AssessmentPayload {
  const defaults = assessmentDefaults(type);
  return {
    title: "",
    instructions: "",
    windowStart: fieldsFromInstant(window?.start ?? null, zone),
    windowEnd: fieldsFromInstant(window?.end ?? null, zone),
    deadline: fieldsFromInstant(deadline, zone),
    durationMinutes: defaults.durationMinutes === null ? "" : String(defaults.durationMinutes),
    oneSitting: defaults.oneSitting,
    shuffle: defaults.shuffle,
    showScore: defaults.showScore,
    showCorrectAnswers: defaults.showCorrectAnswers,
    scoreMode: defaults.scoreMode,
    essayWordLimit: String(defaults.essayWordLimit),
    requiredToEnter: defaults.requiredToEnter,
    questions: [],
  };
}

/** A saved draft as the builder edits it, its times shown in `zone`. */
export function payloadFromRow(row: TeacherAssessment, zone: string): AssessmentPayload {
  return {
    title: row.title,
    instructions: row.instructions ?? "",
    windowStart: fieldsFromInstant(row.windowStart, zone),
    windowEnd: fieldsFromInstant(row.windowEnd, zone),
    deadline: fieldsFromInstant(row.deadline, zone),
    durationMinutes: row.durationMinutes === null ? "" : String(row.durationMinutes),
    oneSitting: row.oneSitting,
    shuffle: row.shuffle,
    showScore: row.showScore,
    showCorrectAnswers: row.showCorrectAnswers,
    scoreMode: row.scoreMode,
    essayWordLimit: String(row.essayWordLimit),
    requiredToEnter: row.requiredToEnter,
    questions: row.questions.map((question) => ({
      kind: question.kind,
      text: question.text,
      points: question.points,
      options: question.options.map((option) => ({ text: option.text, isCorrect: option.isCorrect })),
    })),
  };
}
