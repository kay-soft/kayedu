import { z } from "zod";

// Relative imports on purpose, matching lib/validation/teacher.ts: this module
// stays resolvable outside the Next.js runtime (`check:assessments`).
import { localeSchema } from "./auth.ts";
import type { AssessmentDraft, DraftError, EssayMark, MarkError } from "../assessments.ts";
import { toAsciiDigits } from "../digits.ts";
import { isValidTime, parseTimeToMinutes, zonedClock, zonedDateTimeToUtc } from "../scheduling.ts";

/**
 * The builder's Server Action input (W2). The form posts its identity fields
 * plus one `payload` field — the whole draft as JSON (a question set does not
 * fit flat form fields). This schema is **structural only** (types and a
 * generous size cap against an oversized post); the real limits are
 * lib/assessments.ts's `draftErrors`, which name the question and option they
 * concern. No `teacherId` is ever read from the form (lib/validation/teacher.ts).
 */

const recordId = z.string().trim().min(1, "notFound").max(64, "notFound");
const optionalRef = z
  .string()
  .trim()
  .max(64, "notFound")
  .optional()
  .transform((value) => (value && value.length > 0 ? value : null));

export const assessmentFormSchema = z.object({
  locale: localeSchema,
  centerId: recordId,
  assessmentId: optionalRef,
  type: z.enum(["EXAM", "HOMEWORK"]),
  classGroupId: optionalRef,
  sessionId: optionalRef,
  payload: z.string().max(2_000_000, "invalid"),
  /** Z3 (D-Z03 item 5): "Publish" saves and publishes in one action; "Save as draft" only saves. */
  intent: z.enum(["draft", "publish"]).catch("draft"),
});

export const assessmentDeleteSchema = z.object({
  locale: localeSchema,
  centerId: recordId,
  assessmentId: recordId,
});

/**
 * BUG7 (D-BUG7-3): attaching a draft exam to an exam session, moving it to
 * another one, or taking it off. `intent` says which, so an empty choice is
 * never read as "take it off".
 */
export const examSessionSchema = assessmentDeleteSchema.extend({
  sessionId: optionalRef,
  intent: z.enum(["attach", "detach"]),
});

/** Publish and unpublish carry the same identity as a delete. */
export const assessmentPublishSchema = assessmentDeleteSchema;

/** ADD5 (D-ADD5-1): "Required to enter the next session", switched on a published row. */
export const assessmentRequiredSchema = assessmentDeleteSchema.extend({ required: z.enum(["on", "off"]) });

/** An extension: the new end, typed as a date and a time in the row's timezone. */
export const assessmentExtendSchema = assessmentDeleteSchema.extend({
  date: z.string().max(10),
  time: z.string().max(5),
});

const text = (max: number) => z.string().max(max);

/** A date + time pair as the builder holds it: "YYYY-MM-DD" and "HH:mm", either may be "". */
const dateTimeFields = z.object({ date: text(10), time: text(5) });

export const assessmentPayloadSchema = z.object({
  title: text(1_000),
  instructions: text(10_000),
  windowStart: dateTimeFields,
  windowEnd: dateTimeFields,
  deadline: dateTimeFields,
  durationMinutes: text(6),
  oneSitting: z.boolean(),
  shuffle: z.boolean(),
  showScore: z.boolean(),
  showCorrectAnswers: z.boolean(),
  /** AA11 (D-AA11-2): Percent or Points; `draftErrors` refuses anything else. */
  scoreMode: text(16),
  /** AA11 (D-AA11-3): the essay word limit as typed ("200"); `draftErrors` checks 1–2,000. */
  essayWordLimit: text(6),
  /** ADD5: a page opened before this shipped posts none, which is "off". */
  requiredToEnter: z.boolean().default(false),
  questions: z
    .array(
      z.object({
        /** AA11 (D-AA11-1): an essay has no options. */
        kind: z.enum(["MULTIPLE_CHOICE", "ESSAY"]),
        text: text(10_000),
        points: z.number(),
        options: z.array(z.object({ text: text(5_000), isCorrect: z.boolean() })).max(20),
      }),
    )
    .max(500),
});

export type AssessmentPayload = z.infer<typeof assessmentPayloadSchema>;
export type DateTimeFields = z.infer<typeof dateTimeFields>;

const DAY_KEY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * A typed date + time in `timeZone` → its UTC instant. Both empty = not set
 * (null); one without the other, or a malformed one, is `"invalid"`.
 */
export function instantFromFields(fields: DateTimeFields, timeZone: string): Date | null | "invalid" {
  const date = toAsciiDigits(fields.date.trim());
  const time = toAsciiDigits(fields.time.trim());
  if (date === "" && time === "") return null;
  if (!DAY_KEY.test(date) || !isValidTime(time)) return "invalid";
  return zonedDateTimeToUtc(date, parseTimeToMinutes(time), timeZone);
}

/** A stored instant → the date + time fields the builder shows, in `timeZone`. */
export function fieldsFromInstant(instant: Date | null, timeZone: string): DateTimeFields {
  if (!instant) return { date: "", time: "" };
  const clock = zonedClock(instant, timeZone);
  const hours = String(Math.floor(clock.minutes / 60)).padStart(2, "0");
  const minutes = String(clock.minutes % 60).padStart(2, "0");
  return { date: clock.dayKey, time: `${hours}:${minutes}` };
}

/**
 * The payload → a draft for `draftErrors` and the writers, with every time
 * read in `timeZone` (the session's frozen zone, else the branch's). A field
 * that is not a valid date-time comes back in `badFields`.
 */
export function draftFromPayload(
  payload: AssessmentPayload,
  timeZone: string,
): { draft: AssessmentDraft; badFields: string[] } {
  const badFields: string[] = [];
  const instant = (name: "windowStart" | "windowEnd" | "deadline") => {
    const value = instantFromFields(payload[name], timeZone);
    if (value === "invalid") {
      badFields.push(name);
      return null;
    }
    return value;
  };
  const durationText = toAsciiDigits(payload.durationMinutes.trim());
  let durationMinutes: number | null = null;
  if (durationText !== "") {
    durationMinutes = /^\d+$/.test(durationText) ? Number(durationText) : Number.NaN;
  }
  // AA11: an empty or non-numeric word limit is NaN, which `draftErrors` refuses (wordLimitRange).
  const limitText = toAsciiDigits(payload.essayWordLimit.trim());
  const essayWordLimit = /^\d+$/.test(limitText) ? Number(limitText) : Number.NaN;
  return {
    draft: {
      title: payload.title,
      instructions: payload.instructions,
      windowStart: instant("windowStart"),
      windowEnd: instant("windowEnd"),
      deadline: instant("deadline"),
      durationMinutes,
      oneSitting: payload.oneSitting,
      shuffle: payload.shuffle,
      showScore: payload.showScore,
      showCorrectAnswers: payload.showCorrectAnswers,
      scoreMode: payload.scoreMode as AssessmentDraft["scoreMode"],
      essayWordLimit,
      requiredToEnter: payload.requiredToEnter,
      questions: payload.questions.map((question) => ({
        kind: question.kind,
        text: question.text,
        points: question.points,
        // An essay never carries options, whatever was posted (`draftErrors` would refuse them).
        options: question.kind === "ESSAY" ? [] : question.options.map((option) => ({ text: option.text, isCorrect: option.isCorrect })),
      })),
    },
    badFields,
  };
}

/** One result shape (docs/02 §7), plus the draft errors keyed by their path. */
export type AssessmentActionState = {
  error?: string;
  fieldErrors?: Record<string, string>;
  draftErrors?: DraftError[];
  status?: "saved" | "deleted" | "published" | "unpublished" | "extended" | "attached" | "detached" | "requiredOn" | "requiredOff";
  /** Bumped on every successful save, so the form can mark itself clean. */
  savedAt?: number;
};

export const IDLE_ASSESSMENT_STATE: AssessmentActionState = {};

// ── Marking essays (AA11, T46, D-AA11-5) ───────────────────────────────────

/**
 * One attempt's essay marks. The identity is hidden fields; the marks are the
 * form's `mark-points-<questionId>` and `mark-feedback-<questionId>` fields
 * (`marksFromForm`). "Save marks" keeps it waiting; "Finish grading" needs
 * every essay marked. The branch is re-resolved by the action, never trusted.
 */
export const assessmentGradeSchema = z.object({
  locale: localeSchema,
  centerId: recordId.optional(),
  assessmentId: recordId,
  attemptId: recordId,
  intent: z.enum(["save", "finish"]).catch("save"),
});

const POINTS_FIELD = "mark-points-";
const FEEDBACK_FIELD = "mark-feedback-";
const QUESTION_ID = /^[0-9A-Za-z-]{1,64}$/;
/** Generous caps against an oversized post; the real limits are `markErrors`'s. */
const MAX_MARKED_ESSAYS = 200;
const MAX_FEEDBACK_POSTED = 5_000;

/** The name of an essay's points field, and of its feedback field. */
export const markFieldName = {
  points: (questionId: string) => `${POINTS_FIELD}${questionId}`,
  feedback: (questionId: string) => `${FEEDBACK_FIELD}${questionId}`,
};

/**
 * The posted marks: one per essay that has a points field. Empty points = not
 * marked yet (null); a whole number, Arabic digits read as Latin ones; anything
 * else NaN, which `markErrors` refuses (pointsRange). Null = a malformed post.
 */
export function marksFromForm(formData: FormData): EssayMark[] | null {
  const marks: EssayMark[] = [];
  for (const [key, value] of formData.entries()) {
    if (!key.startsWith(POINTS_FIELD)) continue;
    const questionId = key.slice(POINTS_FIELD.length);
    if (!QUESTION_ID.test(questionId) || typeof value !== "string" || value.length > 12) return null;
    const typed = toAsciiDigits(value.trim());
    const points = typed === "" ? null : /^\d+$/.test(typed) ? Number(typed) : Number.NaN;
    const feedback = formData.get(`${FEEDBACK_FIELD}${questionId}`);
    if (feedback !== null && (typeof feedback !== "string" || feedback.length > MAX_FEEDBACK_POSTED)) return null;
    marks.push({ questionId, points, feedback: feedback ?? null });
    if (marks.length > MAX_MARKED_ESSAYS) return null;
  }
  return marks;
}

/** The marking form's answer (docs/02 §7): an error, the essays that need fixing, or what was saved. */
export type GradeActionState = {
  error?: string;
  markErrors?: MarkError[];
  status?: "saved" | "graded" | "corrected" | "unchanged";
  savedAt?: number;
};

export const IDLE_GRADE_STATE: GradeActionState = {};
