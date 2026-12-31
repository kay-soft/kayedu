/**
 * AA12 (T51, D-AA12-12) — the student's (and, per child, the parent's)
 * **Performance** tab: the one place its numbers are worked out. Pure, with
 * relative imports only, so `check:student-portal` and `check:parents` call it
 * outside Next.
 *
 * - **Sessions:** the last 10 marked sessions (Present, Late or Absent — a
 *   session not marked yet does not count), newest first; the attendance rate
 *   of those 10 (Present + Late over all 10) against the 10 before them.
 * - **Exams, homework:** the last 5 results of each type that the student is
 *   shown (`score` set — graded, and visible under the student's own reveal
 *   rules, rule 11), newest first by when it closed; the average percentage of
 *   those 5 against the 5 before them.
 * - A comparison exists only when there is a "before" to compare with; the
 *   difference is in whole percentage points, rounded once.
 * - No money, ever. No class average: no assessment has a "show the class
 *   average" setting (backlog), so none is shown.
 */

export const PERFORMANCE_SESSIONS = 10;
export const PERFORMANCE_RESULTS = 5;
/** ADD1 (D-ADD1-9): the last pieces of notebook homework that were checked. A line of its own, in no average. */
export const PERFORMANCE_NOTEBOOK = 10;

export type MarkedStatus = "PRESENT" | "LATE" | "ABSENT";

export type Comparison = {
  /** Whole percent, 0–100. */
  current: number;
  /** Null when there is nothing before to compare with. */
  previous: number | null;
  /** current − previous (percentage points), null without a previous. */
  delta: number | null;
  trend: "up" | "down" | "same" | null;
};

/** The two windows' values compared — rounded once, at the end. */
export function compare(current: number, previous: number | null): Comparison {
  const now = Math.round(current);
  if (previous === null) return { current: now, previous: null, delta: null, trend: null };
  const before = Math.round(previous);
  const delta = now - before;
  return { current: now, previous: before, delta, trend: delta > 0 ? "up" : delta < 0 ? "down" : "same" };
}

/** Present or Late over all, as a percentage; null for none. */
export function attendanceRate(rows: readonly { status: MarkedStatus }[]): number | null {
  if (rows.length === 0) return null;
  const attended = rows.filter((row) => row.status === "PRESENT" || row.status === "LATE").length;
  return (attended * 100) / rows.length;
}

/** The mean of the percentages; null for none. */
export function averagePercentage(rows: readonly { percentage: number }[]): number | null {
  if (rows.length === 0) return null;
  return rows.reduce((sum, row) => sum + row.percentage, 0) / rows.length;
}

export type SessionSummary<T> = { last: T[]; comparison: Comparison | null };

/**
 * The last `PERFORMANCE_SESSIONS` marked sessions (newest first) and their rate
 * against the ones before. `rows` must be newest first; anything not marked is
 * the caller's to leave out.
 */
export function sessionSummary<T extends { status: MarkedStatus }>(rows: readonly T[]): SessionSummary<T> {
  const last = rows.slice(0, PERFORMANCE_SESSIONS);
  const before = rows.slice(PERFORMANCE_SESSIONS, PERFORMANCE_SESSIONS * 2);
  const rate = attendanceRate(last);
  return { last, comparison: rate === null ? null : compare(rate, attendanceRate(before)) };
}

/** The last `PERFORMANCE_RESULTS` shown results (newest first) and their average against the ones before. */
export function resultSummary<T extends { percentage: number }>(rows: readonly T[]): SessionSummary<T> {
  const last = rows.slice(0, PERFORMANCE_RESULTS);
  const before = rows.slice(PERFORMANCE_RESULTS, PERFORMANCE_RESULTS * 2);
  const average = averagePercentage(last);
  return { last, comparison: average === null ? null : compare(average, averagePercentage(before)) };
}
