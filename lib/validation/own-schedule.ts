import { z } from "zod";

/**
 * AA10 (T32, D-AA10-4): the teacher's own-schedule warning — what an action
 * hands back to its form, and the "Continue anyway" tick it posts. The reads
 * are `lib/db/own-schedule.ts`'s; this module is plain so a client form and
 * a Server Action share it.
 */

/** One of the teacher's own sessions elsewhere that overlaps what is being written. */
export type OwnOverlap = {
  sessionId: string;
  className: string;
  placeName: string;
  placeKind: "branch" | "workspace";
  placeColor: string | null;
  /** "YYYY-MM-DD". */
  date: string;
  startTime: string;
  endTime: string;
  /** The teacher's own page for it. */
  href: string;
};

export type OwnOverlapState = {
  /** Set with `error: "ownOverlapNeedsConfirmation"` — nothing was written. */
  ownOverlaps?: OwnOverlap[];
  /** How many overlap in all (only the first few are named). */
  ownOverlapTotal?: number;
};

/** The error an action answers with when it stopped to show the warning. */
export const OWN_OVERLAP_ERROR = "ownOverlapNeedsConfirmation";

/** "Continue anyway", posted as `confirmOwnOverlap`. */
export const confirmOwnOverlapField = z
  .string()
  .nullish()
  .transform((value) => value === "on" || value === "true");

export function ownOverlapConfirmed(formData: FormData): boolean {
  return confirmOwnOverlapField.parse(formData.get("confirmOwnOverlap"));
}
