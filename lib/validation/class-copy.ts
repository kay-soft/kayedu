import { z } from "zod";

// Relative imports on purpose, like the other validation modules: the gates
// parse through the real schemas outside the Next.js runtime.
import type { SlotConflictInfo } from "../scheduling.ts";
import { localeSchema } from "./auth.ts";
import { dateOnlyField } from "./class-period.ts";

/**
 * "Copy to next term" (AA5, T13) — what the dialog on the Classes page sends
 * and what its actions answer. Error values are i18n keys under
 * `Classes.copy.reasons`.
 */

/** The most classes one copy takes (`lib/db/term-classes.ts` `MAX_CLASSES_PER_COPY`; `check:class-periods` compares the two). */
export const COPY_CLASSES_LIMIT = 60;

const recordId = z.string().trim().min(1).max(64);

/** A term, or — with none — the two dates as typed. A chosen term's own dates are read on the server. */
const target = z
  .object({ termId: z.string().trim().max(64), startDate: z.string(), endDate: z.string() })
  .transform((value, ctx): { termId: string } | { startDate: Date; endDate: Date } => {
    if (value.termId) return { termId: value.termId };
    const start = dateOnlyField.safeParse(value.startDate);
    const end = dateOnlyField.safeParse(value.endDate);
    if (!start.success || !end.success) {
      ctx.addIssue({ code: "custom", message: "periodRequired" });
      return z.NEVER;
    }
    return { startDate: start.data, endDate: end.data };
  });

export const classCopyPreviewSchema = z.object({
  locale: localeSchema,
  target,
  classGroupIds: z.array(recordId).min(1).max(COPY_CLASSES_LIMIT),
});

export const classCopySchema = z.object({
  locale: localeSchema,
  target,
  classGroupId: recordId,
  moveStudents: z.boolean(),
  confirmConflicts: z.boolean(),
});

export type ClassCopyTargetInput = { termId: string; startDate: string; endDate: string };

/** One class in the picker. Names are already in the page's language. */
export type CopyClassOption = {
  id: string;
  label: string;
  teacherId: string;
  teacherName: string;
  gradeId: string | null;
  educationSystemId: string | null;
  termId: string | null;
  termName: string | null;
  period: string;
  students: number;
  active: boolean;
};

export type CopyClassesListState = { error?: string; classes?: CopyClassOption[] };

export type ClassCopyPreviewRow = {
  classGroupId: string;
  /** Why this class cannot be copied; null when it can. */
  refusal: string | null;
  sessions: number;
  students: number;
  /** 0 = no limit. */
  seats: number;
  conflicts: SlotConflictInfo[];
  /** Clashes beyond the ones listed. */
  moreConflicts: number;
};

export type ClassCopyPreviewState = { error?: string; period?: string; rows?: ClassCopyPreviewRow[] };

export type ClassCopyState =
  | { ok: true; classGroupId: string; sessions: number; enrolled: number; skipped: { name: string; reason: string }[] }
  | { ok: false; error: string };
