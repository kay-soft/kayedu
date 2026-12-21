import { z } from "zod";

// Relative import on purpose: stays resolvable outside the Next.js runtime.
import { localeSchema } from "./auth.ts";

/**
 * A student's assessment actions (W3a). A Server Action is a public endpoint
 * (SEC-52): the ones called with plain arguments parse them here first. No
 * `centerId`, profile or time is ever taken from the client — the branch comes
 * from the person's own profiles, and time from the server (D-W09).
 */

const recordId = z.string().trim().min(1).max(64);

export const startAttemptSchema = z.object({ locale: localeSchema, assessmentId: recordId });

/**
 * `(attemptId, questionId, optionId | null)`, or — AA11 (D-AA11-6) — an essay's
 * whole text `(attemptId, questionId, { text })`. The word limit is counted on
 * the server (`saveAnswer`); 20,000 characters is the most a post may carry.
 */
export const saveAnswerArgs = z.tuple([
  recordId,
  recordId,
  z.union([recordId.nullable(), z.object({ text: z.string().max(20_000) }).strict()]),
]);
/** `(attemptId)` */
export const heartbeatArgs = z.tuple([recordId]);
/** `(locale, attemptId)` */
export const submitAttemptArgs = z.tuple([localeSchema, recordId]);
/** The close route's path segment. */
export const attemptIdSchema = recordId;

export type StartAttemptState = { error?: string; status?: "started" };
export const IDLE_START_STATE: StartAttemptState = {};
