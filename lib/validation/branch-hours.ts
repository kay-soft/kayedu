import { z } from "zod";

import { HOURS_NOTE_MAX, MAX_HOURS_DATES, isDayKey } from "@/lib/branch-hours";
import { isValidTime } from "@/lib/scheduling";
import { localeSchema } from "@/lib/validation/auth";
import type { OutsideSession } from "@/lib/db/branch-hours";

/**
 * AA14 (U2) — what Settings → Opening hours posts. The shape only: the hours
 * rule (`dayHoursError`) and every date check against the branch's today are
 * `lib/db/branch-hours.ts`'s.
 */

const time = z.string().refine(isValidTime, "invalidHours").nullable();
const hours = { closed: z.boolean(), opensAt: time, closesAt: time };
const note = z.string().trim().max(HOURS_NOTE_MAX, "noteTooLong").nullable();
const day = z.string().refine(isDayKey, "invalidDates");
const base = { locale: localeSchema, confirmed: z.boolean() };
const id = z.string().min(1).max(64);

export const weeklyHoursSchema = z.object({
  ...base,
  /** Null removes the weekly hours: no restriction again. */
  week: z.array(z.object({ dayOfWeek: z.number().int().min(0).max(6), ...hours })).length(7).nullable(),
});

export const specialDaysSchema = z.object({
  ...base,
  dates: z.array(day).min(1, "invalidDates").max(MAX_HOURS_DATES, "tooManyDates"),
  ...hours,
  note,
  repeatNextWeek: z.boolean(),
});

export const specialDayUpdateSchema = z.object({ ...base, id, date: day, ...hours, note });

export const specialDaySchema = z.object({ ...base, id });

export type WeeklyHoursInput = z.input<typeof weeklyHoursSchema>;
export type SpecialDaysPayload = z.input<typeof specialDaysSchema>;
export type SpecialDayUpdatePayload = z.input<typeof specialDayUpdateSchema>;
export type SpecialDayPayload = z.input<typeof specialDaySchema>;

/** `outside`: the coming sessions the new hours leave out — nothing is saved until the person says "Save anyway". */
export type HoursActionState = {
  saved?: number;
  /** A key under `Settings.hours.errors`. */
  error?: string;
  outside?: { sessions: OutsideSession[]; total: number };
};
