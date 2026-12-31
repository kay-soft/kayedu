import { z } from "zod";

// Relative imports on purpose (the gates parse the real schemas outside Next).
import { GRADE_DECISIONS, MAX_MOVE_CLASSES } from "../grade-warning.ts";
import { ENTRY_ANSWERS } from "../required-entry.ts";
import { optionalPhone } from "./phone-schema.ts";

/**
 * Y8 (D-Y08) — the two fields every "add a student who isn't enrolled" form
 * carries: the choice and the answer to the grade warning. An empty or
 * missing value is the default (this session only; no answer yet).
 */

const blankToUndefined = (value: unknown) => (value === "" || value === null ? undefined : value);

/**
 * ADD7 (D-ADD7-14) — the answer to "This number is already a student here. Is it the same
 * person?": that student's id, or "no". It counts only for the number it was asked about
 * (`samePersonPhone`), so a number changed afterwards is asked about again.
 */
export const samePersonFields = {
  samePerson: z.preprocess(blankToUndefined, z.string().trim().max(64).optional()),
  samePersonPhone: optionalPhone,
};

/** "This session only" (the default) or "Enrol in the class". */
export const joinAsField = z.preprocess(blankToUndefined, z.enum(["session", "enrol"]).default("session"));

export type JoinAs = z.infer<typeof joinAsField>;

/** Absent until staff have seen the grade warning; then "continue", "change" or (Z4) "move". */
export const gradeDecisionField = z.preprocess(blankToUndefined, z.enum(GRADE_DECISIONS).optional());

/** ADD5 (D-ADD5-6) — the answer to "did not do the required homework"; none yet when it is missing. */
export const entryAnswerField = z.preprocess(blankToUndefined, z.enum(ENTRY_ANSWERS).optional());

/**
 * Z4 (D-Z04) — with "move": the classes the confirmation named, comma
 * separated. The server moves only when they are still exactly these.
 */
export const moveClassIdsField = z.preprocess(
  (value) => (typeof value === "string" && value.trim() !== "" ? value.split(",").map((id) => id.trim()) : []),
  z.array(z.string().uuid()).max(MAX_MOVE_CLASSES),
);
