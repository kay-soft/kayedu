// Relative imports on purpose: `check:admin` runs this module outside the
// Next.js runtime, where the `@/` alias does not resolve (same as lib/db/*).
import type { Prisma, PrismaClient } from "@prisma/client";

import {
  DEFAULT_TIMEZONE,
  addDays,
  addMonthsToDay,
  dateKey,
  dayMarker,
  daysBetween,
  todayInTimezone,
  zonedClock,
  zonedDateTimeToUtc,
} from "../scheduling.ts";
import { YEARLY_PLAN_MONTHS } from "../plans.ts";

/**
 * Premium (W6, D-W14, D-W35; AA2, D-AA2) — the one place that decides it.
 *
 * `User.premiumUntil` holds the **exclusive** end instant: the midnight that
 * follows the last covered day in Africa/Cairo (the same convention as
 * `endOfSessionDay`). `User.premiumFrom` holds the **inclusive** start: the
 * Cairo midnight of the first covered day, or null for "already started".
 * Premium is `(premiumFrom is null or premiumFrom <= now) and premiumUntil >
 * now`, worked out on every call — no stored boolean, no cron (rule 12), so a
 * future start switches itself on. It belongs to the person, never to a
 * centre, so it is valid for any account, with or without a membership.
 *
 * `requirePremium` is the guard of every premium-only feature: assistants (W7),
 * workspaces (W8), and exams and homework (BUG6, D-BUG6-3).
 */

/** The zone an end date is read in: an admin picks a day, it ends at that day's Cairo midnight. */
export const PREMIUM_TIMEZONE = DEFAULT_TIMEZONE;
/**
 * How far ahead premium may end, in months from today (Cairo): a full yearly
 * plan and one more full plan bought on top of it (BUG6, D-BUG6-8), and not a
 * day more. One limit, for a payment and for a date an admin picks.
 */
export const PREMIUM_MAX_MONTHS_AHEAD = YEARLY_PLAN_MONTHS * 2;
/** Within this many days of the end, the Premium card says "Ends in n days". */
export const PREMIUM_ENDING_SOON_DAYS = 14;

/**
 * Both columns are required on purpose: a caller whose `select` forgot
 * `premiumFrom` would read a future start as "already started".
 */
export type PremiumPeriod = { premiumFrom: Date | null; premiumUntil: Date | null };
type PremiumHolder = PremiumPeriod | null | undefined;
/** The period, and how far it is a yearly plan (BUG6). */
export type PremiumPlanPeriod = PremiumPeriod & { premiumYearlyUntil: Date | null };

/**
 * THE predicate. `premiumFrom` equal to `now` is already premium;
 * `premiumUntil` equal to `now` is already not.
 */
export function isPremium(user: PremiumHolder, now: Date = new Date()): boolean {
  if (!user || !hasPremiumPeriod(user, now)) return false;
  return user.premiumFrom === null || user.premiumFrom.getTime() <= now.getTime();
}

/**
 * A yearly plan (BUG6, D-BUG6-2): premium now, and the part that came from a
 * 12-month payment — or that an admin marked yearly — has not ended. It decides
 * one thing, how many active workspaces the teacher may have.
 */
export function isYearlyPremium(user: PremiumPlanPeriod | null | undefined, now: Date = new Date()): boolean {
  return isPremium(user, now) && user!.premiumYearlyUntil !== null && user!.premiumYearlyUntil.getTime() > now.getTime();
}

/** `isYearlyPremium` as a database filter. */
export function yearlyPremiumNowWhere(now: Date): Prisma.UserWhereInput {
  return { ...premiumNowWhere(now), premiumYearlyUntil: { gt: now } };
}

/**
 * A period that has not ended — running, **or** starting later (AA2). Never an
 * entitlement (that is `isPremium`): it only says whether an admin's write
 * extends what is there or grants something new.
 */
export function hasPremiumPeriod(user: { premiumUntil: Date | null }, now: Date = new Date()): boolean {
  return user.premiumUntil !== null && user.premiumUntil.getTime() > now.getTime();
}

/** `isPremium` as a database filter — the admin list and the counts (AA2). Kept beside the predicate so the two read together. */
export function premiumNowWhere(now: Date): Prisma.UserWhereInput {
  return { premiumUntil: { gt: now }, AND: [{ OR: [{ premiumFrom: null }, { premiumFrom: { lte: now } }] }] };
}

/** Granted, but starting later (AA2). */
export function premiumScheduledWhere(now: Date): Prisma.UserWhereInput {
  return { premiumUntil: { gt: now }, premiumFrom: { gt: now } };
}

/** Today in Cairo as "YYYY-MM-DD" — the floor an end date is checked against. */
export function premiumToday(now: Date = new Date()): string {
  return dateKey(todayInTimezone(PREMIUM_TIMEZONE, now));
}

/** The latest day premium may end, "YYYY-MM-DD": the last day of `PREMIUM_MAX_MONTHS_AHEAD` months that start today. */
export function premiumLatestEndDay(now: Date = new Date()): string {
  return dateKey(addDays(dayMarker(addMonthsToDay(premiumToday(now), PREMIUM_MAX_MONTHS_AHEAD)), -1));
}

export type PremiumDateError = "invalidDate" | "dateInPast" | "dateTooFar";
export type PremiumStartError = "invalidStartDate" | "endBeforeStart";

/** A real calendar day "YYYY-MM-DD" (rejects 2026-02-30). */
function isCalendarDay(day: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return false;
  return dateKey(dayMarker(day)) === day;
}

/**
 * The one rule for an end date: a real day, today or later, no later than
 * `premiumLatestEndDay` (that day passes, the next fails), all in Cairo.
 * `null` = valid. zod and the writer both call this.
 */
export function premiumEndDayError(day: string, now: Date = new Date()): PremiumDateError | null {
  if (!isCalendarDay(day)) return "invalidDate";
  if (day < premiumToday(now)) return "dateInPast";
  if (day > premiumLatestEndDay(now)) return "dateTooFar";
  return null;
}

/**
 * The rule for a start day beside an end day (AA2): a real day, not after the
 * end day (the same day is a one-day premium). A day that has passed is
 * allowed — a premium recorded late — and the end's own limit bounds a
 * future one. `null` = valid. zod and the writer both call this.
 */
export function premiumStartDayError(startDay: string, endDay: string): PremiumStartError | null {
  if (!isCalendarDay(startDay)) return "invalidStartDate";
  if (isCalendarDay(endDay) && startDay > endDay) return "endBeforeStart";
  return null;
}

/** The stored instant for a start day: that day's own Cairo midnight. */
export function premiumFromForDay(day: string): Date {
  return zonedDateTimeToUtc(day, 0, PREMIUM_TIMEZONE);
}

/** The first covered day of a stored start instant, "YYYY-MM-DD" in Cairo. */
export function premiumStartDay(premiumFrom: Date): string {
  return zonedClock(premiumFrom, PREMIUM_TIMEZONE).dayKey;
}

/** The stored instant for an end day: the Cairo midnight that follows it. */
export function premiumUntilForDay(day: string): Date {
  return zonedDateTimeToUtc(dateKey(addDays(dayMarker(day), 1)), 0, PREMIUM_TIMEZONE);
}

/** The last covered day of a stored end instant, "YYYY-MM-DD" in Cairo. */
export function premiumEndDay(premiumUntil: Date): string {
  return zonedClock(new Date(premiumUntil.getTime() - 1), PREMIUM_TIMEZONE).dayKey;
}

export type PremiumStatus =
  | { kind: "none" }
  /** AA2: granted, and starting on a later day. Not premium yet. */
  | { kind: "scheduled"; startDay: string; endDay: string }
  | { kind: "active"; startDay: string | null; endDay: string; daysLeft: number; endingSoon: boolean }
  | { kind: "expired"; endDay: string };

/**
 * What the admin page and the Premium card show. `daysLeft` counts Cairo days
 * from today to the last covered day (0 = it ends today).
 */
export function premiumStatus(user: PremiumPeriod, now: Date = new Date()): PremiumStatus {
  const { premiumFrom, premiumUntil } = user;
  if (!premiumUntil) return { kind: "none" };
  const endDay = premiumEndDay(premiumUntil);
  if (!hasPremiumPeriod(user, now)) return { kind: "expired", endDay };
  const startDay = premiumFrom ? premiumStartDay(premiumFrom) : null;
  if (!isPremium(user, now)) return { kind: "scheduled", startDay: startDay!, endDay };
  const daysLeft = Math.max(0, daysBetween(todayInTimezone(PREMIUM_TIMEZONE, now), dayMarker(endDay)));
  return { kind: "active", startDay, endDay, daysLeft, endingSoon: daysLeft <= PREMIUM_ENDING_SOON_DAYS };
}

export type PremiumGate = { ok: true; premiumUntil: Date; yearly: boolean } | { ok: false; error: "premiumRequired" };

/**
 * The guard for a premium-only feature (W7, W8). It reads the account fresh —
 * pass the feature's own transaction client so the check and the write see the
 * same row — and refuses with the typed `premiumRequired`. An unknown account
 * is refused the same way.
 */
export async function requirePremium(
  db: PrismaClient | Prisma.TransactionClient,
  userId: string,
  now: Date = new Date(),
): Promise<PremiumGate> {
  const user = await db.user.findUnique({ where: { id: userId }, select: { premiumFrom: true, premiumUntil: true, premiumYearlyUntil: true } });
  if (!user || !isPremium(user, now)) return { ok: false, error: "premiumRequired" };
  return { ok: true, premiumUntil: user.premiumUntil!, yearly: isYearlyPremium(user, now) };
}
