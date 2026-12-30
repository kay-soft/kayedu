import { z } from "zod";

/**
 * ADD4 (D-ADD4-2) — the report's address: which days, in which language, about
 * which of a parent's children, which part of a big class. A value that is not
 * one falls back to the default; it is never an error and never trusted: the
 * dates are cut to what the reader may see (`reportPeriod`), and the child is
 * looked up among the parent's own.
 */
const day = z.iso.date().nullable().catch(null).default(null);

export const REPORT_RANGES = ["month", "lastMonth", "date", "range"] as const;

export const reportQuerySchema = z.object({
  range: z.enum(REPORT_RANGES).catch("month").default("month"),
  date: day,
  from: day,
  to: day,
  lang: z.enum(["ar", "en"]).nullable().catch(null).default(null),
  child: z.string().trim().min(1).max(64).nullable().catch(null).default(null),
  part: z.coerce.number().int().min(1).max(1000).catch(1).default(1),
});
export type ReportQuery = z.infer<typeof reportQuerySchema>;

/** Typed for this report, in the browser only: it is never sent to the server (D-ADD4-7). */
export const REPORT_COMMENT_MAX = 300;
