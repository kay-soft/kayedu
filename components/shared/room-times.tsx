"use client";

import { useEffect, useState, type ReactNode } from "react";
import { Clock } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import type { FreeAgain, RoomChoice } from "@/lib/db/room-availability";
import { formatNumber, formatTime } from "@/lib/format";
import { minutesUntil } from "@/lib/room-times";
import { cn } from "@/lib/utils";

/**
 * BUG2 (note 2; docs/04 §11.12) — a busy room, said the same way on every form
 * that picks one: red, "Busy at this time", and when it can hold this session
 * ("Free from 3:00 PM", today with "in 2 h", or "Not free for the rest of the
 * day"). It never says who has the room.
 */

/** The branch's clock when the answer came, for a session today (`RoomAvailability.nowMinutes`). */
export type RoomClock = { nowMinutes: number; receivedAt: number } | null;

/** Whole minutes since the answer came; ticks while there is a countdown to show. */
function useElapsedMinutes(clock: RoomClock): number {
  const [now, setNow] = useState<number | null>(null);
  const receivedAt = clock?.receivedAt ?? null;
  useEffect(() => {
    if (receivedAt === null) return;
    const timer = window.setInterval(() => setNow(Date.now()), 15_000);
    return () => window.clearInterval(timer);
  }, [receivedAt]);
  return receivedAt === null || now === null ? 0 : Math.max(0, Math.floor((now - receivedAt) / 60_000));
}

/** How a busy room reads, in the page's language: called once for a form, whose rows share its countdown. */
export function useRoomTimeText(clock: RoomClock) {
  const t = useTranslations("RoomTimes");
  const dayNames = useTranslations("Classes").raw("dayNames") as string[];
  const locale = useLocale();
  const elapsed = useElapsedMinutes(clock);

  const countdown = (time: string): string | null => {
    if (!clock) return null;
    const left = minutesUntil(time, clock.nowMinutes, elapsed);
    const [hours, minutes] = [Math.floor(left / 60), left % 60];
    const values = { h: hours, hours: formatNumber(hours, locale), m: minutes, minutes: formatNumber(minutes, locale) };
    return left === 0 ? null : hours === 0 ? t("inMinutes", values) : minutes === 0 ? t("inHours", values) : t("inBoth", values);
  };
  /** One line: "Free from 3:00 PM (in 2 h)"; `named` puts the weekday first (a class with more than one row). */
  const free = (row: FreeAgain, named: boolean): string => {
    const day = dayNames[row.dayOfWeek] ?? "";
    if (row.from === null) return named ? t("notFreeDay", { day }) : t("notFree");
    const time = formatTime(row.from, locale);
    const left = countdown(row.from);
    return `${named ? t("freeFromDay", { day, time }) : t("freeFrom", { time })}${left ? ` (${left})` : ""}`;
  };
  const busy = (choice: NonNullable<RoomChoice["busy"]>): string =>
    choice.of > 1 ? t("busyDates", { dates: formatNumber(choice.dates, locale), total: formatNumber(choice.of, locale) }) : t("busy");
  const chosenBusy = (choice: RoomChoice): string =>
    choice.busy && choice.busy.of > 1
      ? t("chosenBusyDates", { rooms: choice.name, dates: formatNumber(choice.busy.dates, locale), total: formatNumber(choice.busy.of, locale) })
      : t("chosenBusy", { rooms: choice.name });
  return { free, busy, chosenBusy };
}

export type RoomTimeText = ReturnType<typeof useRoomTimeText>;

export const isBusy = (choice: RoomChoice | null | undefined): choice is RoomChoice => Boolean(choice?.busy && choice.busy.dates > 0);

/** Beside a busy room's name in a list: why it is red, and until when. */
export function RoomBusyNote({ choice, text, rows = 1, className }: { choice: RoomChoice; text: RoomTimeText; rows?: number; className?: string }) {
  if (!isBusy(choice)) return null;
  return (
    <span className={cn("text-xs font-medium text-danger-fg", className)}>
      {[text.busy(choice.busy!), ...choice.free.map((row) => text.free(row, rows > 1))].join(" · ")}
    </span>
  );
}

/**
 * Under the picker, for the rooms chosen: the same in words, with each free
 * time a button that puts it in the form's own time field (`onUseTime`; a form
 * with no time field shows the words alone).
 */
export function ChosenRoomBusy({
  choice,
  text,
  rows = 1,
  onUseTime,
  children,
}: {
  choice: RoomChoice | null;
  text: RoomTimeText;
  rows?: number;
  onUseTime?: (row: number, startTime: string) => void;
  /** What choosing it anyway means, on a teacher's request. */
  children?: ReactNode;
}) {
  const t = useTranslations("RoomTimes");
  if (!isBusy(choice)) return null;
  return (
    <div className="flex flex-col gap-2 rounded-lg border border-danger/30 bg-danger-bg p-3 text-sm text-danger-fg">
      {/* The first line alone is announced: the countdown below changes every minute. */}
      <p role="status" className="font-medium">
        {text.chosenBusy(choice)}
      </p>
      <ul className="flex flex-col gap-2">
        {choice.free.map((row) => (
          <li key={row.row} className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="tabular-nums">{text.free(row, rows > 1)}</span>
            {row.from !== null && onUseTime ? (
              <Button type="button" variant="outline" className="h-11 px-3 md:h-9" onClick={() => onUseTime(row.row, row.from!)}>
                <Clock className="size-4" aria-hidden />
                {t("useTime")}
              </Button>
            ) : null}
          </li>
        ))}
      </ul>
      {children ? <p className="text-xs text-text-secondary">{children}</p> : null}
    </div>
  );
}
