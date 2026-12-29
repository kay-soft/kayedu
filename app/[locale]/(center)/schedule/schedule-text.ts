"use client";

import { useLocale, useTranslations } from "next-intl";

import { formatHour, formatLongDay, formatNumber, formatTime, formatTimeRange } from "@/lib/format";
import { dayMarker } from "@/lib/scheduling";
import { minuteOf, type DaySummary, type ScheduleDay, type ScheduleRoom } from "@/lib/schedule-week";
import type { TimeRange } from "@/lib/room-times";
import { timeOf } from "@/lib/room-times";

/** "2026-01-04" as the day marker the date helpers read. */
export const markerOf = dayMarker;

/** The page's own words, each said in one place: the week, the grid, the list and the finder agree. */
export function useScheduleText(rooms: readonly ScheduleRoom[], today: string) {
  const t = useTranslations("Schedule.text");
  const locale = useLocale();
  const number = (value: number) => formatNumber(value, locale);
  const roomName = new Map(rooms.map((room) => [room.id, room.name]));

  const range = (slot: TimeRange) => formatTimeRange(slot.startTime, slot.endTime, locale);
  const span = (from: number, to: number) => range({ startTime: timeOf(from), endTime: timeOf(Math.min(to, 24 * 60 - 1)) });
  const seats = (count: number) => (count > 0 ? t("seats", { count, formatted: number(count) }) : t("noLimit"));
  const names = (ids: readonly string[]) => ids.map((id) => roomName.get(id)).filter((name): name is string => Boolean(name));

  return {
    locale,
    number,
    range,
    span,
    from: (slot: TimeRange) => formatTime(slot.startTime, locale),
    seats,
    hour: (hour: number) => formatHour(hour, locale),
    longDay: (day: string) => formatLongDay(markerOf(day), locale),
    /** "Today", "Yesterday" — or nothing on any other day. */
    near: (day: string) => (day === today ? t("today") : day < today ? t("yesterday") : null),
    /** "Room 1 + Room 2": one booking, or one set. */
    together: (ids: readonly string[]) => names(ids).join(" + "),
    /** "Room 1, Room 3": rooms one beside the other. */
    list: (ids: readonly string[]) => new Intl.ListFormat(locale, { type: "unit", style: "short" }).format(names(ids)),
    taken: (row: { taken: number; of: number }) =>
      row.of > 0
        ? t("seatsTaken", { taken: number(row.taken), of: number(row.of) })
        : t("students", { count: row.taken, formatted: number(row.taken) }),
    sessions: (count: number) => t("sessions", { count, formatted: number(count) }),
    /** "4 of 5 rooms free" — what the colour of a part says. */
    free: (free: number, of: number) =>
      free === 0 ? t("noneFree") : t("freeOf", { count: of, free: number(free), of: number(of) }),
    /** The day's opening hours, or why it has none. */
    hours: (day: ScheduleDay) => {
      if (!day.hours) return t("noHours");
      if (day.hours.closed || !day.hours.opensAt || !day.hours.closesAt) return t("closed");
      return range({ startTime: day.hours.opensAt, endTime: day.hours.closesAt });
    },
    /** Why nothing is offered on a day: said in the row, in words. */
    shut: (summary: DaySummary) => {
      if (summary.kind === "holiday") return summary.name ? t("holidayNamed", { name: summary.name }) : t("holiday");
      if (summary.kind === "paused") return t("paused");
      return summary.kind === "closed" ? t("closed") : null;
    },
    summary: (summary: DaySummary) => {
      switch (summary.kind) {
        case "allFree":
          return t("allFree", { count: summary.rooms, formatted: number(summary.rooms) });
        case "atLeast":
          return t("atLeast", { free: number(summary.free), of: number(summary.rooms) });
        case "full":
          if (summary.allDay) return t("fullAllDay");
          return summary.times > 1
            ? t("fullTimes", { count: summary.times, formatted: number(summary.times) })
            : t("full", { time: range(summary) });
        case "over":
          return t("over");
        case "holiday":
        case "paused":
        case "closed":
          return null;
      }
    },
  };
}

export type ScheduleText = ReturnType<typeof useScheduleText>;

/** What `useTimeGrid` moves by. */
export const cellOf = (row: string, slot: TimeRange) => ({
  "data-cell": "",
  "data-row": row,
  "data-from": minuteOf(slot.startTime),
  "data-to": minuteOf(slot.endTime),
});
