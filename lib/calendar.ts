// Relative imports on purpose — `check:student-portal` and `check:teacher-portal`
// exercise these rules directly, outside the Next.js runtime.
import { addDays, dateKey, zonedClock } from "./scheduling.ts";

/**
 * The month calendar's rules (U7, docs/04-design-system.md §11.28): its URL
 * state, its grid, and what each session's status is called and coloured.
 * Pure — no clock, no database: "today" comes in as a day marker resolved by
 * the caller in the right timezone (R7b), like every other range helper.
 */

/**
 * Every status a calendar shows. Student and parent: what happened at a past
 * session (Present / Late / Absent — enrolled only; a drop-in who never came
 * shows nothing), an enrolled session ahead (Upcoming), a single session
 * booked or asked for (Booked / Requested), a cancelled one. Teacher: a
 * session held (closed), ahead, or cancelled. A moved (RESCHEDULED) original
 * is never one of them (U2) — its replacement is. An exam or a homework, each
 * with its own legend entry: the online ones on the student's and the teacher's
 * calendars only (W3b, D-W32), and since BUG7 (D-BUG7-9) an exam **session**
 * on all three, whose mark takes the exam's colour while it is ahead.
 */
export type CalendarTone =
  | "present"
  | "late"
  | "absent"
  | "upcoming"
  | "booked"
  | "requested"
  | "cancelled"
  | "held"
  | "exam"
  | "homework";

export const STUDENT_CALENDAR_TONES: CalendarTone[] = [
  "present",
  "late",
  "absent",
  "upcoming",
  "booked",
  "requested",
  "cancelled",
];
export const TEACHER_CALENDAR_TONES: CalendarTone[] = ["held", "upcoming", "cancelled"];
/** Added by the student's and the teacher's pages; the parent's calendar never shows an online one. */
export const ASSESSMENT_CALENDAR_TONES: CalendarTone[] = ["exam", "homework"];
/** BUG7 — added by the parent's page: a child's exam **sessions**. */
export const EXAM_SESSION_TONES: CalendarTone[] = ["exam"];

/** Not happened yet: the mark of an exam session is the exam's, not the status's. What happened keeps its own colour. */
const AHEAD: ReadonlySet<CalendarTone> = new Set(["upcoming", "booked", "requested"]);

/** The tone of an entry's **mark** (its dot). The row's text badge always says the status itself. */
export function markTone(entry: { tone: CalendarTone; kind?: "revision" | "exam" }): CalendarTone {
  return entry.kind === "exam" && AHEAD.has(entry.tone) ? "exam" : entry.tone;
}

/** At most this many dots in a day cell; the rest read "+n". */
export const CALENDAR_DOTS = 3;

const MONTH_KEY = /^(\d{4})-(0[1-9]|1[0-2])$/;
const DAY_KEY = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

/** "YYYY-MM" for the month containing `day`. */
export function monthKey(day: Date): string {
  return dateKey(day).slice(0, 7);
}

/** The first of the month as a UTC-midnight day marker. */
export function monthStart(day: Date): Date {
  return new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), 1));
}

/** `?month=YYYY-MM`, or the month of `today` when absent or malformed. */
export function parseCalendarMonth(raw: string | null | undefined, today: Date): Date {
  const match = raw ? MONTH_KEY.exec(raw.trim()) : null;
  return match ? new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, 1)) : monthStart(today);
}

/** The month a step away — `-1` previous, `1` next. */
export function shiftMonth(month: Date, by: number): Date {
  return new Date(Date.UTC(month.getUTCFullYear(), month.getUTCMonth() + by, 1));
}

/** The month's first and last day, as the `[start, end]` a range read takes. */
export function calendarMonthRange(month: Date): { start: Date; end: Date } {
  const start = monthStart(month);
  return { start, end: addDays(shiftMonth(start, 1), -1) };
}

/**
 * The selected day: `?day=` when it is a real day inside the month shown,
 * else today when today is in that month, else none (the list asks for a tap).
 */
export function parseCalendarDay(raw: string | null | undefined, month: Date, today: Date): string | null {
  const key = raw?.trim() ?? "";
  if (DAY_KEY.test(key) && key.startsWith(monthKey(month)) && dateKey(new Date(`${key}T00:00:00.000Z`)) === key) {
    return key;
  }
  return monthKey(today) === monthKey(month) ? dateKey(today) : null;
}

/**
 * The grid's days: whole weeks from the week holding the 1st to the week
 * holding the last day, opening on `weekStart` (0 Sunday … 6 Saturday — the
 * app's own rule, `calendarWeekStart`).
 */
export function calendarGrid(month: Date, weekStart: number): Date[] {
  const { start, end } = calendarMonthRange(month);
  const lead = (start.getUTCDay() - weekStart + 7) % 7;
  const trail = (weekStart + 6 - end.getUTCDay() + 7) % 7;
  const origin = addDays(start, -lead);
  const length = lead + end.getUTCDate() + trail;
  return Array.from({ length }, (_, index) => addDays(origin, index));
}

/** A teacher's session on the calendar: held once closed, cancelled, else upcoming. */
export function teacherCalendarTone(session: { status: string; closedAt: Date | null }): CalendarTone {
  if (session.status === "CANCELLED") return "cancelled";
  return session.closedAt ? "held" : "upcoming";
}

/**
 * The widest instants a month's assessments can fall in (W3b): a day marker is
 * UTC midnight and a row sits on its own zone's day, so the read reaches a day
 * past each end and `assessmentOnCalendar` then judges each row in its own zone.
 * The D-14 reasoning of `earliestTodayAnywhere`.
 */
export function assessmentCalendarWindow(range: { start: Date; end: Date }): { from: Date; to: Date } {
  return { from: addDays(range.start, -1), to: addDays(range.end, 2) };
}

/**
 * Where an assessment sits (W3b, D-W32): an exam on the day of `windowStart`, a
 * homework on the day of its deadline, in `timeZone` (the session's frozen one,
 * else the branch's). Null with no such time yet (a draft exam with no window), or
 * outside `range`. `startTime` orders it among the day's sessions.
 */
export function assessmentOnCalendar(
  assessment: { type: "EXAM" | "HOMEWORK"; windowStart: Date | null; deadline: Date | null },
  timeZone: string,
  range: { start: Date; end: Date },
): { day: string; startTime: string } | null {
  const at = assessment.type === "EXAM" ? assessment.windowStart : assessment.deadline;
  if (!at) return null;
  const { dayKey, minutes } = zonedClock(at, timeZone);
  if (dayKey < dateKey(range.start) || dayKey > dateKey(range.end)) return null;
  const hours = String(Math.floor(minutes / 60)).padStart(2, "0");
  return { day: dayKey, startTime: `${hours}:${String(minutes % 60).padStart(2, "0")}` };
}
