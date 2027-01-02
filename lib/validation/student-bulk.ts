import { z } from "zod";

// Relative import on purpose — the gates parse the real schema outside Next.
import { localeSchema } from "./auth.ts";

/**
 * ADD7 (D-ADD7, decision 8) — what may be done with many ticked students of the
 * Students page at once. The class and the teacher are the page's own filters: they
 * say which classes "Remove from class" means, and whose other teacher a student is
 * "also with". Ids are only hints: the writer scopes every one to the branch.
 */

/** At most this many in one act. */
export const STUDENT_BULK_MAX = 500;

export const STUDENT_BULK_ACTS = ["remove", "deactivate", "delete"] as const;
export type StudentBulkAct = (typeof STUDENT_BULK_ACTS)[number];

const recordId = z.string().trim().min(1).max(64);
const orNone = recordId
  .or(z.literal(""))
  .nullish()
  .transform((value) => value || null);

/** The ids travel as one field: a form of 500 hidden inputs is slower than its answer. */
const idList = z
  .string()
  .max(STUDENT_BULK_MAX * 65)
  .transform((value) => [...new Set(value.split(",").map((id) => id.trim()).filter(Boolean))])
  .pipe(z.array(recordId).min(1, "bulkNobody").max(STUDENT_BULK_MAX, "bulkTooMany"));

export const studentBulkSchema = z
  .object({
    locale: localeSchema,
    act: z.enum(STUDENT_BULK_ACTS),
    ids: idList,
    teacherUserId: orNone,
    classGroupId: orNone,
  })
  .refine((value) => value.act !== "remove" || value.teacherUserId !== null || value.classGroupId !== null, { message: "bulkNoClass", path: ["act"] });

/** What will happen, before anything does: the numbers of the confirmation. */
export type StudentBulkPlan = {
  /** Leave the class (or every class of the teacher) of the filter. */
  removed: number;
  deactivated: number;
  deleted: number;
  /** Nothing to do: not in the class any more, already inactive, or gone. */
  unchanged: number;
  /** UP2: what the deactivated ones leave, together: places in classes, booked sessions, waiting requests. */
  leaves: { classes: number; sessions: number; requests: number };
  /** The names of those who are also in another teacher's class. */
  elsewhere: string[];
};

export type StudentBulkPreview = { plan: StudentBulkPlan; error?: undefined } | { error: string; plan?: undefined };

/** `error` is a key under `Students.bulk.errors`. */
export type StudentBulkState = { status?: "done"; error?: string; removed?: number; deactivated?: number; deleted?: number };
export const IDLE_STUDENT_BULK_STATE: StudentBulkState = {};
