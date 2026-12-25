import { isValidTimeRange, type BusyInterval, type ScheduleConflict } from "./scheduling.ts";

/**
 * AA14 (U2, D-AA14-6) — **a branch's opening hours, as a rule.** Pure: the
 * settings editor, the request forms and the gates use it; the reads and
 * writes are `lib/db/branch-hours.ts`.
 *
 * - A branch with no hours set has no restriction (every branch starts so).
 * - An exception on a date (a "special day") wins over that weekday's row.
 * - Outside the hours a **teacher's request is refused**, and **branch staff
 *   are warned** — never refused. Hours never create, move, cancel or skip a
 *   session: a "Closed" day only blocks requests and warns; a holiday (Y6) is
 *   what cancels.
 * - Times are the branch's own wall clock ("HH:MM", its timezone), within one
 *   day (no overnight hours in v1).
 */

/** One day's hours. `closed` ⇒ no times. */
export type DayHours = { closed: boolean; opensAt: string | null; closesAt: string | null };

export type WeeklyHoursRow = DayHours & { /** 0 = Sunday */ dayOfWeek: number };

export type HoursExceptionRow = DayHours & { /** "YYYY-MM-DD" */ date: string };

/** A branch's stored hours: up to seven weekly rows and the special days in view. */
export type BranchHoursBook = { weekly: readonly WeeklyHoursRow[]; exceptions: readonly HoursExceptionRow[] };

export const NO_HOURS: BranchHoursBook = { weekly: [], exceptions: [] };

/** Today's hours and the week, for a branch's public page and its staff header (`branchHoursView`). */
export type BranchHoursView = {
  /** The branch's own today, "YYYY-MM-DD". */
  day: string;
  today: DayHours | null;
  weekly: WeeklyHoursRow[];
  upcoming: HoursExceptionRow[];
};

/** "Copy to weekdays (Sun–Thu)". */
export const WEEKDAYS: readonly number[] = [0, 1, 2, 3, 4];

/** The week as the editor and the public pages list it: Saturday first. */
export const HOURS_WEEK_ORDER: readonly number[] = [6, 0, 1, 2, 3, 4, 5];

export const HOURS_STEP_MINUTES = 15;
export const HOURS_NOTE_MAX = 120;
/** One save of special days: "pick several dates or a range". */
export const MAX_HOURS_DATES = 60;

const DAY_KEY = /^\d{4}-\d{2}-\d{2}$/;

/** 0 = Sunday, of a "YYYY-MM-DD" day. */
export function weekdayOf(day: string): number {
  return new Date(`${day}T00:00:00.000Z`).getUTCDay();
}

/** A "YYYY-MM-DD" day moved by whole days. */
export function shiftDay(day: string, days: number): string {
  const date = new Date(`${day}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** A real calendar day, "YYYY-MM-DD". */
export function isDayKey(value: string): boolean {
  if (!DAY_KEY.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

/**
 * The times the editor offers: every 15 minutes, and 23:59 as the last closing
 * time — a branch open until midnight has no "24:00" to choose.
 */
export function hoursTimeOptions(edge: "opens" | "closes"): string[] {
  const options: string[] = [];
  for (let minute = 0; minute < 24 * 60; minute += HOURS_STEP_MINUTES) {
    options.push(`${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`);
  }
  return edge === "opens" ? options : [...options.slice(1), "23:59"];
}

const isStep = (value: string) => value === "23:59" || Number(value.slice(3)) % HOURS_STEP_MINUTES === 0;

/** Why a day's hours are refused, or null. The database CHECK holds the same (without the 15-minute step). */
export function dayHoursError(hours: DayHours): "hoursRequired" | "hoursRange" | "hoursStep" | null {
  if (hours.closed) return null;
  if (!hours.opensAt || !hours.closesAt) return "hoursRequired";
  if (!isValidTimeRange(hours.opensAt, hours.closesAt)) return "hoursRange";
  return isStep(hours.opensAt) && isStep(hours.closesAt) ? null : "hoursStep";
}

/** The hours that hold on one day — an exception wins over the weekly row; null = none set, no restriction. */
export function hoursOn(book: BranchHoursBook, day: string): DayHours | null {
  const row = book.exceptions.find((entry) => entry.date === day) ?? book.weekly.find((entry) => entry.dayOfWeek === weekdayOf(day));
  return row ? { closed: row.closed, opensAt: row.opensAt, closesAt: row.closesAt } : null;
}

export function sameDayHours(a: DayHours | null, b: DayHours | null): boolean {
  if (a === null || b === null) return a === b;
  return a.closed === b.closed && a.opensAt === b.opensAt && a.closesAt === b.closesAt;
}

/** The day's hours when `start`–`end` is not wholly inside them; null when it is, or when none are set. */
export function outsideDay(hours: DayHours | null, start: string, end: string): DayHours | null {
  if (!hours) return null;
  if (hours.closed || !hours.opensAt || !hours.closesAt) return { closed: true, opensAt: null, closesAt: null };
  return start >= hours.opensAt && end <= hours.closesAt ? null : hours;
}

/** What a class needs of a weekday it repeats on: open on every one of those days, at the hours they share. */
export function sharedHours(days: readonly (DayHours | null)[]): DayHours | null {
  const closed: DayHours = { closed: true, opensAt: null, closesAt: null };
  let opensAt = "00:00";
  let closesAt = "23:59";
  let set = false;
  for (const hours of days) {
    if (!hours) continue;
    if (hours.closed || !hours.opensAt || !hours.closesAt) return closed;
    set = true;
    if (hours.opensAt > opensAt) opensAt = hours.opensAt;
    if (hours.closesAt < closesAt) closesAt = hours.closesAt;
  }
  if (!set) return null;
  return opensAt < closesAt ? { closed: false, opensAt, closesAt } : closed;
}

/** The times outside a day's hours, for the time picker to grey out; none when no hours are set. */
export function closedIntervals(hours: DayHours | null): BusyInterval[] {
  if (!hours) return [];
  const closed = (startTime: string, endTime: string): BusyInterval => ({ startTime, endTime, tone: "closed", dates: 1 });
  if (hours.closed || !hours.opensAt || !hours.closesAt) return [closed("00:00", "23:59")];
  return [
    ...(hours.opensAt > "00:00" ? [closed("00:00", hours.opensAt)] : []),
    ...(hours.closesAt < "23:59" ? [closed(hours.closesAt, "23:59")] : []),
  ];
}

type Slot = { day: string; startTime: string; endTime: string };

/**
 * The slots that fall outside the hours, as lines of the amber conflict notice
 * (`ScheduleConflict` type "hours"): the staff's "I understand" covers them
 * with the double-bookings. A class's weekly slot is one line, whatever number
 * of its dates it falls on (`dates`), except that a special day speaks for
 * itself.
 */
export function outsideHoursConflicts(book: BranchHoursBook, slots: readonly Slot[]): (ScheduleConflict & { date: string })[] {
  if (book.weekly.length === 0 && book.exceptions.length === 0) return [];
  const special = new Set(book.exceptions.map((row) => row.date));
  const lines = new Map<string, ScheduleConflict & { date: string }>();
  for (const { day, startTime, endTime } of slots) {
    const hours = outsideDay(hoursOn(book, day), startTime, endTime);
    if (!hours) continue;
    const key = special.has(day) ? `${day}|${startTime}|${endTime}` : `${weekdayOf(day)}|${startTime}|${endTime}`;
    const line = lines.get(key);
    if (line) {
      line.dates = (line.dates ?? 1) + 1;
      continue;
    }
    lines.set(key, { type: "hours", classGroupId: null, className: "", date: day, dayOfWeek: weekdayOf(day), startTime, endTime, hours, dates: 1 });
  }
  return [...lines.values()];
}
