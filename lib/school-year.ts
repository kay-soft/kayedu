// Relative import on purpose: `npm run check:notifications`, `check:account`
// and `check:catalog` exercise this module directly, outside Next.
import { DEFAULT_TIMEZONE, zonedClock } from "./scheduling.ts";

/**
 * **The school year's end (Y18, D-Y18)** — pure date rules, no database.
 *
 * A platform admin sets one day per education system
 * (`CatalogEducationSystem.yearEndMonth` / `yearEndDay`, both null = never
 * asked). From that day each year, a student whose account grade is in that
 * system and has a next grade is asked once — in the bell and in a dialog at
 * sign-in — whether to move up (`lib/db/school-year.ts`).
 *
 * A **year key** is the calendar year the school year ended in: a year end of
 * 30 June reached on 30 June 2026 is key 2026, the "2025/26" school year. The
 * current key is the latest year end on or before today, so a key stays
 * current — the prompt stays open — until the next year end, or until the
 * student acts. "Today" is Cairo's: the catalog is platform-wide and every
 * branch runs on Cairo time.
 */

export const SCHOOL_YEAR_TIMEZONE = DEFAULT_TIMEZONE;

export type YearEnd = { month: number; day: number };

/** Days in each month, February counted as 29 (a stored 29 Feb is legal; see `yearEndDayIn`). */
const MONTH_DAYS = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31] as const;

/** The rule the migration's CHECK holds: both null, or a real day of the year. */
export function isValidYearEnd(month: number | null, day: number | null): boolean {
  if (month === null && day === null) return true;
  if (month === null || day === null) return false;
  if (!Number.isInteger(month) || !Number.isInteger(day)) return false;
  if (month < 1 || month > 12) return false;
  return day >= 1 && day <= MONTH_DAYS[month - 1];
}

/** A system's year end, or null when it has none (or a half-set pair the CHECK forbids). */
export function yearEndOf(system: { yearEndMonth: number | null; yearEndDay: number | null }): YearEnd | null {
  if (system.yearEndMonth === null || system.yearEndDay === null) return null;
  if (!isValidYearEnd(system.yearEndMonth, system.yearEndDay)) return null;
  return { month: system.yearEndMonth, day: system.yearEndDay };
}

function isLeap(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

/** The year end's day in one calendar year: 29 February reads as the 28th in a year without one. */
export function yearEndDayIn(yearEnd: YearEnd, year: number): number {
  return yearEnd.month === 2 && yearEnd.day === 29 && !isLeap(year) ? 28 : yearEnd.day;
}

/** "YYYY-MM-DD" of the year end in `year` — the same key shape as `dateKey`. */
export function yearEndDateKey(yearEnd: YearEnd, year: number): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${String(year).padStart(4, "0")}-${pad(yearEnd.month)}-${pad(yearEndDayIn(yearEnd, year))}`;
}

/** Cairo's calendar day at `now`, as "YYYY-MM-DD". */
export function schoolToday(now: Date): string {
  return zonedClock(now, SCHOOL_YEAR_TIMEZONE).dayKey;
}

/**
 * The current year key at `now`: this calendar year once today has reached its
 * year end (the day itself counts), otherwise last year. Null when the system
 * has no year end.
 */
export function currentYearKey(yearEnd: YearEnd | null, now: Date): number | null {
  if (!yearEnd) return null;
  const today = schoolToday(now);
  const year = Number(today.slice(0, 4));
  return today >= yearEndDateKey(yearEnd, year) ? year : year - 1;
}

/** "2025/26" for key 2026 — the school year that ended in that calendar year. */
export function schoolYearLabel(yearKey: number): string {
  return `${yearKey - 1}/${String(yearKey % 100).padStart(2, "0")}`;
}

/** The notification payload's `yearKey` is a string (ids-only payloads hold strings), four digits. */
export const YEAR_KEY_PATTERN = /^[0-9]{4}$/;
