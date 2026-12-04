import { z } from "zod";

// Relative imports on purpose (the gates parse the real schemas outside Next).
import { GRADE_DECISIONS } from "../grade-warning.ts";

/**
 * Y8 (D-Y08) — the two fields every "add a student who isn't enrolled" form
 * carries: the choice and the answer to the grade warning. An empty or
 * missing value is the default (this session only; no answer yet).
 */

const blankToUndefined = (value: unknown) => (value === "" || value === null ? undefined : value);

/** "This session only" (the default) or "Enrol in the class". */
export const joinAsField = z.preprocess(blankToUndefined, z.enum(["session", "enrol"]).default("session"));

export type JoinAs = z.infer<typeof joinAsField>;

/** Absent until staff have seen the grade warning; then "continue" or "change". */
export const gradeDecisionField = z.preprocess(blankToUndefined, z.enum(GRADE_DECISIONS).optional());
