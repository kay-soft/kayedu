// Relative import on purpose: `npm run check:workbooks` resolves the period outside Next.
import { parseEarningsPeriod, type EarningsPeriodChoice } from "./earnings.ts";

/**
 * **The teacher's Workbooks period (AA8, T48, D-AA8-8)** — this month (the
 * default), the last 30 days, or a custom range of at most a year, picked
 * with the shared date filter and its URL contract (`range`, `date`, `from`,
 * `to`) exactly as Earnings is. Anything else reads as this month with
 * `invalid` set. The range is resolved per place from that place's own day
 * and clamped to the teacher's window (`sourceRange`, lib/db/teacher-earnings.ts).
 */
export const TEACHER_WORKBOOK_PRESETS = ["month", "30d"] as const;

export const TEACHER_WORKBOOK_TABS = ["products", "sales"] as const;
export type TeacherWorkbookTab = (typeof TEACHER_WORKBOOK_TABS)[number];

export function parseTeacherWorkbookPeriod(params: {
  range?: string | null;
  date?: string | null;
  from?: string | null;
  to?: string | null;
}): EarningsPeriodChoice {
  if (!params.range) return { period: "month", invalid: false };
  const choice = parseEarningsPeriod(params);
  if (choice.period === "custom") return choice;
  if (!choice.invalid && (TEACHER_WORKBOOK_PRESETS as readonly string[]).includes(choice.period)) return choice;
  return { period: "month", invalid: true };
}

/** `?tab=sales` lists the sales; anything else is the products. */
export function parseTeacherWorkbookTab(value: string | null | undefined): TeacherWorkbookTab {
  return value === "sales" ? "sales" : "products";
}
