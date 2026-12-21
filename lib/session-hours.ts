import type { ShareType } from "@prisma/client";

import { isValidTime, parseTimeToMinutes } from "./scheduling.ts";
import { fromTimeParts, minutesBetween } from "./time-input.ts";

/**
 * "Same session, new hours" (AA6, T17, T21, D-AA6) — the rule the dialog and
 * the writer (`changeSessionHours`, lib/db/session-hours.ts) share. Pure: no
 * `@/` imports, no Prisma runtime, so the gates and client components read it.
 *
 * - The date never changes here, and only the **start** times are compared: a
 *   start moved by up to two hours is a change of hours (6–8 → 8–10, 4–6),
 *   anything further is a Reschedule (D-AA6-1).
 * - Once the session has started, only its end may change — the overtime case.
 */

/** A start moved by more than this is a Reschedule, not a change of hours. */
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
  /** The start moves by more than two hours: use Reschedule. */
  | "isReschedule"
  | "invalidTimeRange"
  | "sessionTooLong";

/** Why these hours are not a change of hours, or null when they are. */
export function sessionHoursError(
  current: SessionHours,
  next: SessionHours,
  live: boolean,
): SessionHoursError | null {
  if (!isValidTime(next.startTime) || !isValidTime(next.endTime)) return "invalidTime";
  const moved = Math.abs(minutesBetween(current.startTime, next.startTime));
  if (live && moved !== 0) return "startHasPassed";
  if (moved > HOURS_CHANGE_MAX_MINUTES) return "isReschedule";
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

/** What the Change hours / Overtime dialog opens on — plain data, for a client component. */
export type SessionHoursView = {
  sessionId: string;
  /** "YYYY-MM-DD". */
  date: string;
  startTime: string;
  endTime: string;
  /** The session has started: only its end may change. */
  live: boolean;
  /** The cut a payment would freeze now; null = this person or place cannot change it here. */
  cut: SessionCut | null;
  /** Payments standing on the session (neither voided nor refunded). */
  activePayments: number;
  /** May void a payment: needed for "Void all payments", and for a new cut once there are payments. */
  canVoid: boolean;
};
