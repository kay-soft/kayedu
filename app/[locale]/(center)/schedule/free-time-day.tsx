"use client";

import { useState } from "react";
import { Check, Copy, DoorOpen, Plus, Users } from "lucide-react";
import { useTranslations } from "next-intl";

import type { ScheduleText } from "@/app/[locale]/(center)/schedule/schedule-text";
import { Button } from "@/components/ui/button";
import { notify } from "@/components/ui/toast";
import type { TimeRange } from "@/lib/room-times";
import { daySummary, freeTimesMessage, minutesOf, type FreeDay, type RoomSet, type ScheduleClock, type ScheduleDay, type ScheduleRoom } from "@/lib/schedule-week";
import { cn } from "@/lib/utils";

/** A branch with twelve empty rooms: the first rows, and the rest behind one press. */
const FIRST = 6;

export type PickTime = (time: TimeRange, set: RoomSet) => void;

/**
 * One day of **Find a free time** (UP2, docs/04 §26): its name, its opening
 * hours and how many free times it has; then one large row for each, which opens
 * New session filled in. A day with none is one line.
 */
export function FreeTimeDay({
  id,
  day,
  times,
  rooms,
  clock,
  text,
  branch,
  open,
  onOpen,
  onPick,
}: {
  id: string;
  day: ScheduleDay;
  times: FreeDay["times"];
  rooms: readonly ScheduleRoom[];
  clock: ScheduleClock;
  text: ScheduleText;
  branch: string;
  /** All its rows are shown. */
  open: boolean;
  onOpen: () => void;
  onPick: PickTime | null;
}) {
  const t = useTranslations("Schedule.find");
  const title = [text.near(day.day), text.longDay(day.day)].filter(Boolean).join(" · ");
  const rows = times.flatMap(({ sets, ...time }) => sets.map((set) => ({ time, set })));
  const shown = open || rows.length <= FIRST + 1 ? rows : rows.slice(0, FIRST);
  const heading = (
    <h3 id={`${id}-title`} tabIndex={-1} className="text-base font-semibold text-text-primary outline-none">
      {title}
    </h3>
  );

  if (rows.length === 0) {
    return (
      <li id={id} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 rounded-xl border border-dashed border-border px-4 py-3">
        {heading}
        <p className="text-sm text-text-muted">{text.shut(daySummary(day, rooms, clock)) ?? t("dayNone")}</p>
      </li>
    );
  }
  return (
    <li id={id} className="overflow-hidden rounded-xl border border-border bg-card" aria-labelledby={`${id}-title`}>
      <div className="flex items-center justify-between gap-3 border-b border-border bg-surface-subtle px-4 py-3">
        <div className="min-w-0">
          {heading}
          <p className="text-sm text-text-secondary">{[text.hours(day), t("found", { count: rows.length, formatted: text.number(rows.length) })].join(" · ")}</p>
        </div>
        <CopyFreeTimes days={[{ day: day.day, times }]} branch={branch} text={text} label={t("copyDay", { day: text.longDay(day.day) })} short={t("copy")} />
      </div>
      <ul className="divide-y divide-border">
        {shown.map(({ time, set }) => (
          <li key={`${time.startTime}|${time.endTime}|${set.roomIds.join()}`}>
            <FreeRow time={time} set={set} text={text} onPick={onPick} />
          </li>
        ))}
      </ul>
      {shown.length < rows.length ? (
        <button
          type="button"
          onClick={onOpen}
          className="flex min-h-11 w-full items-center justify-center border-t border-border px-4 text-sm font-medium text-brand transition-ui focus-ring hover:bg-surface-hover active:bg-surface-active"
        >
          {t("showAll", { count: rows.length, formatted: text.number(rows.length) })}
        </button>
      ) : null}
    </li>
  );
}

function FreeRow({ time, set, text, onPick }: { time: TimeRange; set: RoomSet; text: ScheduleText; onPick: PickTime | null }) {
  const t = useTranslations("Schedule.find");
  const minutes = minutesOf(time);
  const hours = Math.floor(minutes / 60);
  const lasts = t("lasts", { hours, hoursText: text.number(hours), minutes: minutes % 60, minutesText: text.number(minutes % 60) });
  const row = "flex min-h-16 w-full items-center gap-3 px-4 py-3 text-start";
  const words = (
    <>
      <span className="grid min-w-0 flex-1 gap-x-4 gap-y-1 sm:grid-cols-[minmax(0,14rem)_minmax(0,1fr)] sm:items-center">
        <span className="min-w-0">
          <span className="block text-lg font-semibold text-text-primary tabular-nums">{text.range(time)}</span>
          <span className="block text-sm text-text-secondary">{lasts}</span>
        </span>
        <span className="flex min-w-0 flex-wrap gap-x-4 gap-y-1 text-sm text-text-secondary">
          <span className="inline-flex min-w-0 items-center gap-1.5">
            <DoorOpen className="size-4 shrink-0 text-text-muted" aria-hidden />
            <span className="min-w-0 font-medium break-words text-text-primary">{text.together(set.roomIds)}</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <Users className="size-4 shrink-0 text-text-muted" aria-hidden />
            {text.seats(set.capacity)}
          </span>
        </span>
      </span>
      {onPick ? <Plus aria-hidden className="size-5 shrink-0 text-text-muted transition-ui group-hover:text-brand" /> : null}
    </>
  );
  if (!onPick) return <div className={row}>{words}</div>;
  return (
    <button
      type="button"
      onClick={() => onPick(time, set)}
      aria-label={`${text.range(time)}. ${lasts}. ${text.together(set.roomIds)}. ${text.seats(set.capacity)}. ${t("addHere")}`}
      className={cn(row, "group transition-ui focus-ring hover:bg-brand/5 active:bg-brand/10")}
    >
      {words}
    </button>
  );
}

/**
 * Free times as a message to send: days, times and seats. No room, no class, no
 * teacher and no student — it leaves the branch (D-BUG10-8).
 */
export function CopyFreeTimes({ days, branch, text, label, short }: { days: readonly FreeDay[]; branch: string; text: ScheduleText; label: string; /** What the button shows, when that is less than `label`. */ short?: string }) {
  const t = useTranslations("Schedule.copy");
  const [copied, setCopied] = useState(false);

  async function copy() {
    const message = freeTimesMessage(days, {
      title: t("title", { branch }),
      day: text.longDay,
      line: ({ startTime, endTime, seats }) =>
        seats === null ? text.range({ startTime, endTime }) : t("line", { time: text.range({ startTime, endTime }), count: seats, seats: text.number(seats) }),
    });
    try {
      await navigator.clipboard.writeText(message);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      notify("error", t("failed"));
    }
  }

  return (
    <Button type="button" variant="outline" className="h-11 shrink-0 gap-2 md:h-10" aria-label={short && !copied ? label : undefined} disabled={days.length === 0} onClick={copy}>
      {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
      <span aria-live="polite">{copied ? t("copied") : (short ?? label)}</span>
    </Button>
  );
}
