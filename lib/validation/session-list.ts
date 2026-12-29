// Relative import on purpose: the gates (`npm run check:teacher-portal`) read
// the same rule outside the Next.js runtime.
import { addDays, dateKey } from "../scheduling.ts";

/**
 * **What a teacher's session list shows** (BUG8, note 36, D-BUG8-7; docs/04
 * §11.29, §11.37): the last few and the next few, or — with the shared date
 * filter (docs/04 §11.7, its `range` / `date` / `from` / `to` in the address) —
 * every session between two days. One rule for the teacher's Sessions, a
 * workspace's Sessions, a workspace class and the assistant's copies of them.
 */

/** Sessions lists: the last 3 that ended or were cancelled, and the next 6. */
export const SESSIONS_AROUND = { past: 3, next: 6, cancelled: true } as const;
/** A workspace class: the last finished session, and the next 3. */
export const CLASS_SESSIONS_AROUND = { past: 1, next: 3, cancelled: false } as const;

export type SessionsAroundSize = { past: number; next: number; cancelled: boolean };

/** Tomorrow through today + 30 — a rolling 30 days, never the end of the month (AA2, T30). */
export const TEACHER_UPCOMING_DAYS = 30;

/** The date filter's quick choices here; `latest` is the bare address. */
export const SESSION_DATE_PRESETS = ["latest", "today", "next30"] as const;

export type SessionDates =
  | { kind: "latest" }
  | { kind: "today" }
  | { kind: "next30" }
  | { kind: "custom"; from: string; to: string };

const LATEST: SessionDates = { kind: "latest" };

function isoDay(value: string | null | undefined): string | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const time = Date.parse(`${value}T00:00:00.000Z`);
  return !Number.isNaN(time) && dateKey(new Date(time)) === value ? value : null;
}

/** Reads the address; never throws. Anything unreadable, and an old `?tab=` link, is the default view. */
export function parseSessionDates(params: Record<string, string | undefined>): SessionDates {
  const range = params.range ?? "";
  if (range === "today" || range === "next30") return { kind: range };
  const [from, to] = range === "date" ? [isoDay(params.date), isoDay(params.date)] : range === "range" ? [isoDay(params.from), isoDay(params.to)] : [null, null];
  const first = from ?? to;
  const last = to ?? from;
  if (!first || !last) return LATEST;
  return first <= last ? { kind: "custom", from: first, to: last } : { kind: "custom", from: last, to: first };
}

/**
 * The days a choice covers, from one place's own "today" (R7b) and never before
 * `floor` (the teacher's history setting, U6) — null for the default view.
 */
export function sessionDatesRange(dates: SessionDates, today: Date, floor: Date | null): { from: Date; to: Date } | null {
  if (dates.kind === "latest") return null;
  const range =
    dates.kind === "today"
      ? { from: today, to: today }
      : dates.kind === "next30"
        ? { from: addDays(today, 1), to: addDays(today, TEACHER_UPCOMING_DAYS) }
        : { from: new Date(`${dates.from}T00:00:00.000Z`), to: new Date(`${dates.to}T00:00:00.000Z`) };
  return floor && range.from < floor ? { ...range, from: floor } : range;
}

/** The choice as the shared date filter reads it — `latest` is "", so its address stays bare. */
export function sessionDatesValue(dates: SessionDates): { range: string; date: string; from: string; to: string } {
  if (dates.kind === "latest") return { range: "", date: "", from: "", to: "" };
  if (dates.kind !== "custom") return { range: dates.kind, date: "", from: "", to: "" };
  return dates.from === dates.to
    ? { range: "date", date: dates.from, from: "", to: "" }
    : { range: "range", date: "", from: dates.from, to: dates.to };
}

/** The address of a session list: its dates, its other filters and its page; empty values are left out. */
export function sessionListHref(
  basePath: string,
  dates: SessionDates,
  filters: Record<string, string | null | undefined>,
  page = 1,
): string {
  const query = new URLSearchParams();
  for (const [name, value] of Object.entries({ ...filters, ...sessionDatesValue(dates) })) if (value) query.set(name, value);
  if (page > 1) query.set("page", String(page));
  const search = query.toString();
  return search ? `${basePath}?${search}` : basePath;
}
