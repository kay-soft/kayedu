import { z } from "zod";

// Relative imports on purpose, matching the other lib/validation modules.
import { localeSchema } from "./auth.ts";

/**
 * AA12 (T36, D-AA12-1) — the "Note for students" form, posted by the teacher's
 * branch session page, the workspace session page, the branch's session page
 * (staff) and the assistant's pages. `centerId` (and, for an assistant,
 * `teacherId`) is only a hint the action re-resolves — never trusted. The 500
 * limit itself is the writer's (`normalizeStudentNote`, after trimming); the
 * schema only stops an absurd post.
 */
const recordId = z.string().trim().min(1, "notFound").max(64, "notFound");

export const studentNoteSchema = z.object({
  locale: localeSchema,
  centerId: recordId,
  sessionId: recordId,
  note: z.string().max(5_000, "tooLong").optional().default(""),
});

export const assistantStudentNoteSchema = studentNoteSchema.extend({ teacherId: recordId });

export type StudentNoteState = {
  error?: "forbidden" | "notFound" | "started" | "notEditable" | "tooLong" | "premiumRequired" | "workspaceArchived";
  status?: "saved" | "unchanged";
};

export const IDLE_STUDENT_NOTE_STATE: StudentNoteState = {};
