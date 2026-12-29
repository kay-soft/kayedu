import { z } from "zod";

// Relative imports on purpose, matching the other lib/validation modules.
import { NOTEBOOK_MARKS, type NotebookMark } from "../notebook-homework.ts";
import { localeSchema } from "./auth.ts";

/**
 * ADD1 (D-ADD1) — the two notebook-homework forms, posted by the teacher's
 * session pages, the assistant's and (the ticks only) the branch's session
 * page. `centerId` and `teacherId` are hints the action re-resolves — never
 * trusted. The 500 limit itself is the writer's (`normalizeNotebookText`,
 * after trimming); the schema only stops an absurd post.
 */
const recordId = z.string().trim().min(1, "notFound").max(64, "notFound");

export const giveHomeworkSchema = z.object({
  locale: localeSchema,
  centerId: recordId,
  sessionId: recordId,
  text: z.string().max(5_000, "tooLong").optional().default(""),
});
export const assistantGiveHomeworkSchema = giveHomeworkSchema.extend({ teacherId: recordId });

const mark = z.enum(NOTEBOOK_MARKS).nullable();

/** What this person changed, as one JSON field: one save for the whole list. */
const changes = z
  .string()
  .max(200_000, "notFound")
  .transform((raw, ctx): unknown => {
    try {
      return JSON.parse(raw);
    } catch {
      ctx.addIssue({ code: "custom", message: "notFound" });
      return z.NEVER;
    }
  })
  .pipe(z.array(z.object({ studentProfileId: recordId, mark, was: mark })).min(1, "notFound").max(1_000, "notFound"));

/** Branch staff: the branch is the one they are working in, so no place is posted. */
export const staffCheckHomeworkSchema = z.object({ locale: localeSchema, sessionId: recordId, homeworkId: recordId, changes });
export const checkHomeworkSchema = staffCheckHomeworkSchema.extend({ centerId: recordId });
export const assistantCheckHomeworkSchema = checkHomeworkSchema.extend({ teacherId: recordId });

/** Mirrors `NotebookError` (lib/db/notebook-homework.ts), which a client component cannot import. */
export type NotebookFormError =
  | "forbidden"
  | "notFound"
  | "workspaceArchived"
  | "tooLong"
  | "changed"
  | "tooEarly"
  | "tooLate"
  | "ticked"
  | "notEditable"
  | "pickBranch";

export type GiveHomeworkState = { error?: NotebookFormError; status?: "saved" | "unchanged" };
export const IDLE_GIVE_HOMEWORK: GiveHomeworkState = {};

export type CheckHomeworkState = {
  error?: NotebookFormError;
  status?: "saved";
  /** Students ticked by somebody else first: their tick stays. */
  conflicts?: string[];
  /** Every tick as it stands after the save. */
  marks?: Record<string, NotebookMark>;
};
export const IDLE_CHECK_HOMEWORK: CheckHomeworkState = {};
