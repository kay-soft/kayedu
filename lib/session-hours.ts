import type { ShareType } from "@prisma/client";

import { formatClockTime, formatDateTime } from "./format.ts";
import { dateKey, isValidTime, parseTimeToMinutes, zonedClock } from "./scheduling.ts";
import { fromTimeParts, minutesBetween } from "./time-input.ts";

/**
 * "Same session, new hours" (AA6, T17, T21, D-AA6) — the rule the dialog and
 * the writer (`changeSessionHours`, lib/db/session-hours.ts) share. Pure: no
 * `@/` imports, no Prisma runtime, so the gates and client components read it.
 *
 * - The date never changes here, and only the **start** times are compared: a
 *   start up to two hours from the one the session was **scheduled at** is a
 *   change of hours (6–8 → 8–10, 4–6), anything further is a Reschedule
 *   (D-AA6-1; AA13, D-AA13-6: from the scheduled start, not from the start as
 *   it is now, so two steps cannot make four hours).
 * - Once the session has started, only its end may change — the overtime case.
 */

/** A start further than this from the scheduled one is a Reschedule, not a change of hours. */
export const HOURS_CHANGE_MAX_MINUTES = 120;
/** The longest session these hours may make: eight hours. */
export const SESSION_MAX_MINUTES = 8 * 60;
/** What the desk's Overtime button adds to the end to begin with. */
export const OVERTIME_MINUTES = 60;

/**
 * The fixed `Payment.voidReason` of a payment voided only to be recorded again
 * under a new cut (D-AA6-3). A key, never typed by a person: the void path
 * refuses it as a typed reason (lib/db/payments.ts), so hiding these voids on
 * the receipt can never hide anyone's own. Shown as "Branch cut changed".
 */
export const CUT_CHANGED_REASON = "cutChanged";

export type SessionHours = { startTime: string; endTime: string };

/** A cut as configured: piastres for FIXED, a whole percent for PERCENTAGE. */
export type SessionCut = { type: ShareType; value: number };

export type SessionHoursError =
  | "invalidTime"
  /** The session is live: its start already happened, only the end may move. */
  | "startHasPassed"
  /** The start would be more than two hours from the scheduled one: use Reschedule. */
  | "isReschedule"
  | "invalidTimeRange"
  | "sessionTooLong";

/**
 * The start the two-hour rule measures from (AA13, D-AA13-6): the one kept by
 * the session's first change of hours; for one changed before AA13, the class
 * slot AA6 kept; else its start as it is.
 */
export function scheduledStart(session: {
  startTime: string;
  scheduledStartTime: string | null;
  originalStartTime: string | null;
}): string {
  return session.scheduledStartTime ?? session.originalStartTime ?? session.startTime;
}

/** Why these hours are not a change of hours, or null when they are. `scheduled` is `scheduledStart`. */
export function sessionHoursError(
  current: SessionHours,
  next: SessionHours,
  live: boolean,
  scheduled: string,
): SessionHoursError | null {
  if (!isValidTime(next.startTime) || !isValidTime(next.endTime)) return "invalidTime";
  const startMoves = minutesBetween(current.startTime, next.startTime) !== 0;
  if (live && startMoves) return "startHasPassed";
  // A start that stays is never too far: only the end changes.
  if (startMoves && Math.abs(minutesBetween(scheduled, next.startTime)) > HOURS_CHANGE_MAX_MINUTES) return "isReschedule";
  const length = minutesBetween(next.startTime, next.endTime);
  if (length <= 0) return "invalidTimeRange";
  if (length > SESSION_MAX_MINUTES) return "sessionTooLong";
  return null;
}

export function sameHours(a: SessionHours, b: SessionHours): boolean {
  return a.startTime === b.startTime && a.endTime === b.endTime;
}

/** The end plus the usual overtime, kept inside the day. */
export function overtimeEnd(endTime: string): string {
  const minutes = Math.min(parseTimeToMinutes(endTime) + OVERTIME_MINUTES, 23 * 60 + 59);
  const hour24 = Math.floor(minutes / 60);
  return fromTimeParts(hour24 % 12 === 0 ? 12 : hour24 % 12, minutes % 60, hour24 >= 12 ? "PM" : "AM");
}

/** When an online exam of the session is open, as it is shown: "5:00 PM" and "6:00 PM". */
export type KeptExamTimes = { start: string; end: string };

/**
 * An online exam's times beside its session (FIX1, D-FIX1-3): the clock alone
 * when it opens and closes on the session's own day, else each with its date.
 * In the session's time zone, like the session's own hours.
 */
export function keptExamTimes(
  exam: { windowStart: Date; windowEnd: Date },
  sessionDate: Date,
  timeZone: string,
  locale: string,
): KeptExamTimes {
  const day = dateKey(sessionDate);
  const sameDay = [exam.windowStart, exam.windowEnd].every((at) => zonedClock(at, timeZone).dayKey === day);
  const shown = sameDay ? formatClockTime : formatDateTime;
  return { start: shown(exam.windowStart, locale, timeZone), end: shown(exam.windowEnd, locale, timeZone) };
}

/** What the Change hours / Overtime dialog opens on — plain data, for a client component. */
export type SessionHoursView = {
  sessionId: string;
  /** "YYYY-MM-DD". */
  date: string;
  startTime: string;
  endTime: string;
  /** What the two-hour rule measures from (`scheduledStart`). */
  scheduledStartTime: string;
  /** The session has started: only its end may change. */
  live: boolean;
  /** The cut a payment would freeze now; null = this person or place cannot change it here. */
  cut: SessionCut | null;
  /** What a student pays (piastres) — only for the example beside the cut, and only beside one. */
  price?: number;
  /** Payments standing on the session (neither voided nor refunded). */
  activePayments: number;
  /** May void a payment: needed for "Void all payments", and for a new cut once there are payments. */
  canVoid: boolean;
  /** Its online exams that are not over (FIX1): new hours leave their times alone, and the dialog says so. */
  exams: KeptExamTimes[];
};
