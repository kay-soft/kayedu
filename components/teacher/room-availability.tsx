"use client";

import { useEffect, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";

import { roomAvailabilityAction, type RoomAvailabilityAnswer } from "@/app/[locale]/(teacher)/teacher/room-availability-action";
import { Field } from "@/components/shared/field";
import { Select } from "@/components/ui/select";
import { closedIntervals, type DayHours } from "@/lib/branch-hours";
import type { AvailabilityRequest, RoomChoice } from "@/lib/db/room-availability";
import { formatDay, formatNumber, formatTimeRange } from "@/lib/format";
import type { BusyInterval } from "@/lib/scheduling";
import type { TeacherActionState } from "@/lib/validation/teacher";

/**
 * AA14 (U3, U2) — what is free at the branch, as a teacher fills in a request:
 * the live read, the Room field, the day's opening hours and the "N days to
 * confirm" line. Shared by the class, session and reschedule forms, the
 * teacher's and their assistant's (docs/04 §18).
 */

type Asked = {
  centerId: string;
  /** Set on an assistant's page: the teacher the request is for. */
  teacherId?: string;
  /** The room wished for, and any joined to it. */
  rooms: string[];
  request: AvailabilityRequest | null;
};

export type LiveAvailability = {
  rooms: RoomChoice[];
  /** For the time picker: closed hours and the chosen room's taken times, on the day or per weekday. */
  busy: BusyInterval[];
  busyByDay: BusyInterval[][];
  hours: DayHours | null;
  hoursByDay: (DayHours | null)[];
  confirmDays: number | null;
  limited: boolean;
  /** UI1: a question is on its way — the field says it is checking. */
  checking: boolean;
};

const daysOf = (request: AvailabilityRequest | null) =>
  request === null ? "" : request.kind === "session" ? request.date : `${request.startDate}|${request.endDate}`;

/**
 * Asks 300 ms after the last change. The previous answer stays only for what
 * it still answers: the rooms while the branch is the same, the hours while
 * the days are, a room's marks while the whole proposal is — never a mark for
 * a time that is no longer on screen.
 */
export function useRoomAvailability(asked: Asked): LiveAvailability {
  const [answer, setAnswer] = useState<{ asked: Asked; result: RoomAvailabilityAnswer | null } | null>(null);
  const latest = useRef(0);
  const key = asked.centerId === "" ? null : JSON.stringify(asked);

  useEffect(() => {
    if (!key) return;
    const id = ++latest.current;
    const sent = JSON.parse(key) as Asked;
    const timer = setTimeout(() => {
      roomAvailabilityAction(sent)
        .then((result) => {
          if (id === latest.current) setAnswer({ asked: sent, result });
        })
        .catch(() => {
          // Advisory only: no answer is never a block — the server decides on submit.
          if (id === latest.current) setAnswer({ asked: sent, result: null });
        });
    }, 300);
    return () => clearTimeout(timer);
  }, [key]);

  const result = answer?.asked.centerId === asked.centerId ? answer.result : null;
  const sameDays = result !== null && daysOf(answer!.asked.request) === daysOf(asked.request);
  const sameRequest = sameDays && JSON.stringify(answer!.asked.request) === JSON.stringify(asked.request);
  const sameRooms = sameDays && answer!.asked.rooms.join() === asked.rooms.join();
  const hours = sameDays ? result.hours : null;
  const hoursByDay = sameDays ? result.hoursByDay : [];
  return {
    rooms: (result?.rooms ?? []).map((room) => (sameRequest ? room : { ...room, busy: null })),
    busy: [...closedIntervals(hours), ...(sameRooms ? result.taken : [])],
    busyByDay: hoursByDay.map((day, index) => [...closedIntervals(day), ...(sameRooms ? (result!.takenByDay[index] ?? []) : [])]),
    hours,
    hoursByDay,
    confirmDays: result?.confirmDays ?? null,
    limited: result?.limited ?? false,
    checking: key !== null && (answer === null || JSON.stringify(answer.asked) !== key),
  };
}

/** The chosen value of the Room field: the room's id, or a linked pair's two, joined by a comma. */
export const wishedRooms = (value: string): string[] => (value === "" ? [] : value.split(","));

/**
 * The room a teacher would like (Y9's wish): the branch's active rooms with
 * their seats, then the pairs it can join, each marked free or busy at the
 * proposal's times. A busy one can still be chosen; a red line says what that
 * means.
 */
export function RoomWishField({
  idPrefix,
  availability,
  value,
  onChange,
  error,
}: {
  idPrefix: string;
  availability: LiveAvailability;
  value: string;
  onChange: (value: string) => void;
  /** Already translated. */
  error?: string;
}) {
  const t = useTranslations("TeacherRequests.availability");
  const locale = useLocale();
  const [preferredRoomId = "", ...extraRoomIds] = wishedRooms(value);
  const chosen = availability.rooms.find((room) => room.roomIds.join() === value) ?? null;
  const checked = availability.rooms.some((room) => room.busy !== null);

  const busyLabel = (busy: NonNullable<RoomChoice["busy"]>) =>
    busy.of > 1
      ? t("busyDates", { count: busy.dates, dates: formatNumber(busy.dates, locale), total: formatNumber(busy.of, locale) })
      : t("busy");

  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <input type="hidden" name="preferredRoomId" value={preferredRoomId} />
      <input type="hidden" name="preferredExtraRoomIds" value={extraRoomIds.join(",")} />
      <Field
        id={`${idPrefix}-room`}
        label={t("room")}
        hint={availability.checking ? t("checking") : availability.limited ? t("limited") : checked ? t("roomHint") : t("roomHintNoTime")}
        optional
        error={error}
      >
        <Select
          id={`${idPrefix}-room`}
          value={value}
          onValueChange={onChange}
          placeholder={t("none")}
          options={[
            { value: "", label: t("none") },
            ...availability.rooms.map((room) => ({
              value: room.roomIds.join(","),
              label: (
                <span className="flex min-w-0 flex-wrap items-baseline gap-x-2">
                  <span className="min-w-0 break-words">
                    {room.capacity > 0
                      ? t("roomSeats", { room: room.name, count: room.capacity, seats: formatNumber(room.capacity, locale) })
                      : room.name}
                  </span>
                  {room.busy === null ? null : room.busy.dates > 0 ? (
                    <span className="text-xs font-medium text-danger-fg">{busyLabel(room.busy)}</span>
                  ) : (
                    <span className="text-xs font-medium text-success-fg">{t("free")}</span>
                  )}
                </span>
              ),
            })),
          ]}
        />
      </Field>
      {chosen?.busy && chosen.busy.dates > 0 ? (
        <p role="status" className="text-xs font-medium text-danger-fg">
          {chosen.busy.of > 1
            ? t("chosenBusyDates", {
                count: chosen.busy.dates,
                dates: formatNumber(chosen.busy.dates, locale),
                total: formatNumber(chosen.busy.of, locale),
              })
            : t("chosenBusy")}
        </p>
      ) : null}
    </div>
  );
}

/** The branch's opening hours on the chosen day, under the date; nothing when the branch has set none. */
export function DayHoursLine({ day, hours }: { day: string; hours: DayHours | null }) {
  const t = useTranslations("TeacherRequests.availability");
  const locale = useLocale();
  if (!hours || day === "") return null;
  const date = formatDay(new Date(`${day}T00:00:00.000Z`), locale);
  const open = !hours.closed && hours.opensAt && hours.closesAt;
  return (
    <p role="status" className={open ? "text-xs text-text-muted" : "text-xs font-medium text-warning-fg"}>
      {open ? t("hoursDay", { day: date, hours: formatTimeRange(hours.opensAt!, hours.closesAt!, locale) }) : t("closedDay", { day: date })}
    </p>
  );
}

/** The branch's opening hours on the weekdays a class would repeat on, over its period. */
export function WeekdayHoursLine({ days, hoursByDay }: { days: number[]; hoursByDay: (DayHours | null)[] }) {
  const t = useTranslations("TeacherRequests.availability");
  const dayNames = useTranslations("Classes").raw("dayNames") as string[];
  const locale = useLocale();
  const shown = [...new Set(days)].sort((a, b) => a - b).filter((day) => hoursByDay[day]);
  if (shown.length === 0) return null;
  return (
    <p role="status" className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-text-muted">
      <span>{t("hoursTitle")}</span>
      {shown.map((day) => {
        const hours = hoursByDay[day]!;
        return hours.closed || !hours.opensAt || !hours.closesAt ? (
          <span key={day} className="font-medium text-warning-fg">
            {t("weekdayClosed", { day: dayNames[day] })}
          </span>
        ) : (
          <span key={day}>{t("weekdayHours", { day: dayNames[day], hours: formatTimeRange(hours.opensAt, hours.closesAt, locale) })}</span>
        );
      })}
    </p>
  );
}

/** How long the teacher has to confirm, if the branch changes what they ask for (U4). */
export function ConfirmDaysLine({ days }: { days: number | null }) {
  const t = useTranslations("TeacherRequests.availability");
  const locale = useLocale();
  return days === null ? null : (
    <p className="text-xs text-text-muted">{t("confirmDays", { count: days, days: formatNumber(days, locale) })}</p>
  );
}

/** The refusal of a time outside the branch's opening hours (U2), naming that day's hours; null for any other error. */
export function useBranchHoursError(state: TeacherActionState): string | null {
  const t = useTranslations("TeacherRequests.availability");
  const locale = useLocale();
  const refused = state.error === "outsideBranchHours" ? state.branchHours : undefined;
  if (!refused) return null;
  const day = formatDay(new Date(`${refused.day}T00:00:00.000Z`), locale);
  return refused.closed || !refused.opensAt || !refused.closesAt
    ? t("refusedClosed", { day })
    : t("refusedOutside", { day, hours: formatTimeRange(refused.opensAt, refused.closesAt, locale) });
}
