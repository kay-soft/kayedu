/**
 * BUG2 (note 4) — **an answer belongs to the question it was given for.**
 *
 * A form that warns about a day, a time, a room or a teacher shows what the
 * last submit answered. Once any of those changes, that answer is about
 * something no longer on the screen: it goes at once, and the form asks again.
 *
 * Pure, so `scripts/lib/bug2-cases.ts` can test it: the form posts its question
 * in one hidden field (`SlotQuestionField`), `useGuardedActionState` remembers
 * which question each answer was for, and `currentAnswer` reads it.
 */

/** The hidden field a slot form posts its question in. Every action's validation drops it. */
export const SLOT_QUESTION_FIELD = "slotQuestion";

const questionOf = new WeakMap<object, string>();
const withoutWarnings = new WeakMap<object, object>();

/** One form's question as text: the same day, times, rooms and teacher read the same. */
export function slotQuestion(parts: unknown): string {
  return JSON.stringify(parts ?? null);
}

/** Pairs an answer with the question that was posted, whatever the form shows by the time it arrives. */
export function rememberQuestion(answer: unknown, formData: Pick<FormData, "get">): void {
  if (typeof answer !== "object" || answer === null) return;
  const question = formData.get(SLOT_QUESTION_FIELD);
  if (typeof question === "string") questionOf.set(answer, question);
}

/** What a changed day, time, length, room, teacher — or class — makes out of date. */
const WARNINGS = [
  "error",
  "errorDate",
  "conflicts",
  "conflictPolicy",
  "ownOverlaps",
  "ownOverlapTotal",
  "branchHours",
  "gradeWarning",
] as const;
/** A refusal about the session itself, whatever its new day or time: a paid session is not moved. */
const STANDING_ERRORS: ReadonlySet<unknown> = new Set(["hasPayments"]);
const SLOT_FIELDS: ReadonlySet<string> = new Set([
  "date",
  "startTime",
  "endTime",
  "dayOfWeek",
  "slots",
  "startDate",
  "endDate",
  "lastDate",
  "roomId",
  "extraRoomIds",
  "preferredRoomId",
  "preferredExtraRoomIds",
  "teacherId",
  "seatLimit",
  "maxStudents",
]);

/**
 * The answer as it still counts for `question`. The same object while the
 * question is the one it was given for; otherwise a copy without its warnings,
 * keeping a success, the errors of fields the question does not hold (a fee, a
 * name) and what was refused about a new teacher's own details. The copy is the
 * same object each time, so a hook that compares answers does not see a new one.
 */
export function currentAnswer<S extends object>(answer: S, question: string): S {
  const asked = questionOf.get(answer);
  if (asked === undefined || asked === question || (answer as { part?: unknown }).part === "teacher") return answer;
  const known = withoutWarnings.get(answer);
  if (known) return known as S;
  const kept: Record<string, unknown> = { ...(answer as Record<string, unknown>) };
  for (const key of WARNINGS) if (key !== "error" || !STANDING_ERRORS.has(kept.error)) delete kept[key];
  if (kept.fieldErrors && typeof kept.fieldErrors === "object") {
    const left = Object.entries(kept.fieldErrors).filter(([field]) => !SLOT_FIELDS.has(field));
    if (left.length > 0) kept.fieldErrors = Object.fromEntries(left);
    else delete kept.fieldErrors;
  }
  // "The class was refused" says nothing once there is no reason left to give.
  if (kept.error === undefined && kept.fieldErrors === undefined) delete kept.part;
  withoutWarnings.set(answer, kept);
  return kept as S;
}
