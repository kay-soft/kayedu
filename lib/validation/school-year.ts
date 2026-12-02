import { z } from "zod";

import { localeSchema } from "./auth.ts";

/**
 * Y18 (D-Y18): the year-end prompt's forms — "Move to <next>" / "Stay in
 * <grade>" (posted with the prompt's system and year, which the server
 * re-derives and must match), and "Remind me later" (nothing is written; a
 * cookie for this sign-in only). Lives here, not in the `"use server"` file:
 * that file may export only async functions.
 */
export const yearDecisionSchema = z.object({
  locale: localeSchema,
  systemId: z.string().trim().min(1, "notPending").max(64, "notPending"),
  yearKey: z
    .string()
    .trim()
    .regex(/^[0-9]{4}$/, "notPending")
    .transform((value) => Number(value)),
  decision: z.enum(["MOVE", "STAY"], { error: "notPending" }),
});

/** "Leave class" from inside the dialog: remind me later, then that class's My classes page. */
export const yearLaterSchema = z.object({
  locale: localeSchema,
  next: z
    .string()
    .trim()
    .max(300)
    .optional()
    .transform((value) => (value && /^\/student\/classes\/[^/?#]+\/[^/?#]+$/.test(value) ? value : null)),
});

/** One class that blocks an account-grade change, as the page shows it (already in the reader's language). */
export type GradeBlockerView = {
  key: string;
  /** Locale-less: the class's My classes page, where Leave class is (U8). */
  href: string;
  className: string;
  branch: string;
};

export type YearDecisionState = {
  status?: "moved" | "stayed";
  error?: "notPending" | "classesRunning" | "failed";
  blockers?: GradeBlockerView[];
};

export const IDLE_YEAR_DECISION_STATE: YearDecisionState = {};
