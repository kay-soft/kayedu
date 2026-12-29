"use client";

import { useMemo } from "react";

import { cellOf, type ScheduleText } from "@/app/[locale]/(center)/schedule/schedule-text";
import {
  activeRooms,
  busyLevel,
  busyParts,
  minuteOf,
  openHours,
  place,
  type BusyPart,
  type ScheduleClock,
  type ScheduleDay,
  type ScheduleRoom,
  type Span,
} from "@/lib/schedule-week";
import { timeOf } from "@/lib/room-times";
import { cn } from "@/lib/utils";

/**
 * **How busy a day is** (BUG10, docs/04 §26): one bar across the day's hours,
 * filled from the bottom as the rooms fill. Height and strength say the same
 * thing, "Full" is written where no room is left, and every part gives its time
 * and its free rooms by name when it is pointed at, focused or tapped. Gray is
 * outside the opening hours. The fill is the branch's own colour: how busy a
 * room is has no good or bad, so it is never one of the four status colours.
 */
const FILL = ["", "bg-brand/45", "bg-brand/60", "bg-brand/80", "bg-brand"] as const;
/** A day or an hour that has gone keeps its shape and gives up its strength. */
const GONE = ["", "bg-brand/25", "bg-brand/30", "bg-brand/35", "bg-brand/40"] as const;

const spanStyle = (part: Span, span: Span) => ({
  insetInlineStart: `${place(part.from, span)}%`,
  width: `${place(part.to, span) - place(part.from, span)}%`,
});

/** The hours, the line at the time now and the hours that have gone: under every bar and every lane. */
export function TimeBack({ day, span, clock, marks }: { day: ScheduleDay; span: Span; clock: ScheduleClock; marks: readonly number[] }) {
  const open = openHours(day);
  const hours = open ? { from: minuteOf(open.opensAt), to: minuteOf(open.closesAt) } : null;
  const gone = day.day < clock.today ? span.to : day.day === clock.today ? clock.nowMinutes : span.from;
  return (
    <span aria-hidden className="absolute inset-0 overflow-hidden rounded-md bg-surface-hover">
      {hours ? <span className="absolute inset-y-0 bg-surface" style={spanStyle(hours, span)} /> : null}
      {hours && gone > hours.from ? (
        <span className="absolute inset-y-0 bg-surface-subtle" style={spanStyle({ from: hours.from, to: Math.min(gone, hours.to) }, span)} />
      ) : null}
      {marks
        .filter((hour) => hour * 60 > span.from)
        .map((hour) => (
          <span key={hour} className="absolute inset-y-0 w-px bg-border" style={{ insetInlineStart: `${place(hour * 60, span)}%` }} />
        ))}
    </span>
  );
}

/** The line at the time now, on today only. */
export function NowLine({ day, span, clock, dot = false }: { day: ScheduleDay; span: Span; clock: ScheduleClock; /** On a bar: over it, with a head. In a lane it goes under the sessions, so it never crosses their words. */ dot?: boolean }) {
  if (day.day !== clock.today || clock.nowMinutes < span.from || clock.nowMinutes > span.to) return null;
  return (
    <span aria-hidden className={cn("pointer-events-none absolute inset-y-0 w-0.5 bg-text-primary", dot && "z-10")} style={{ insetInlineStart: `${place(clock.nowMinutes, span)}%` }}>
      {dot ? <span className="absolute -top-1 start-1/2 size-2 -translate-x-1/2 rounded-full bg-text-primary rtl:translate-x-1/2" /> : null}
    </span>
  );
}

export function DayBar({
  day,
  rooms,
  clock,
  span,
  marks,
  text,
  row,
  tip,
  onTip,
  tipSide = "below",
  className,
}: {
  day: ScheduleDay;
  rooms: readonly ScheduleRoom[];
  clock: ScheduleClock;
  span: Span;
  marks: readonly number[];
  text: ScheduleText;
  /** Its row in the keyboard's grid. */
  row: string;
  /** The part that is telling its rooms: "from minute" of this day, or null. */
  tip: number | null;
  onTip: (part: number | null) => void;
  tipSide?: "above" | "below";
  className?: string;
}) {
  const parts = useMemo(() => busyParts(day, rooms), [day, rooms]);
  const of = activeRooms(rooms).length;
  const shown = parts.find((part) => part.from === tip) ?? null;
  const over = (part: BusyPart) => day.day < clock.today || (day.day === clock.today && part.to <= clock.nowMinutes);

  return (
    <div role="presentation" className={cn("relative", className)}>
      <TimeBack day={day} span={span} clock={clock} marks={marks} />
      {/* What the bars stand on: a day with nothing booked is an empty chart, not an empty place. */}
      <span aria-hidden className="absolute inset-x-0 bottom-0 h-px bg-border" />
      {parts.map((part) => {
        const level = busyLevel(part);
        const slot = { startTime: timeOf(part.from), endTime: timeOf(Math.min(part.to, 24 * 60 - 1)) };
        return (
          <div key={part.from} role="gridcell" className="absolute inset-y-0" style={spanStyle(part, span)}>
            <button
              type="button"
              tabIndex={-1}
              {...cellOf(row, slot)}
              aria-label={[text.range(slot), text.free(part.freeRoomIds.length, of), text.list(part.freeRoomIds)].filter(Boolean).join(". ")}
              onPointerEnter={() => onTip(part.from)}
              onPointerLeave={(event) => (event.pointerType === "mouse" ? onTip(null) : undefined)}
              onFocus={() => onTip(part.from)}
              onBlur={() => onTip(null)}
              onClick={() => onTip(part.from)}
              className={cn(
                "@container/part absolute inset-0 flex items-end rounded-md px-px transition-ui-fast focus-ring",
                tip === part.from && "bg-surface-active",
              )}
            >
              {level > 0 ? (
                <span
                  className={cn("block w-full rounded-t-sm", (over(part) ? GONE : FILL)[level], level === 4 && "rounded-b-sm")}
                  style={{ height: `${(part.taken / of) * 100}%` }}
                />
              ) : null}
              {level === 4 ? (
                <span
                  className={cn(
                    "absolute inset-0 hidden place-items-center text-xs font-semibold @[2.25rem]/part:grid",
                    over(part) ? "text-text-primary" : "text-brand-foreground",
                  )}
                >
                  {text.free(0, of)}
                </span>
              ) : null}
            </button>
          </div>
        );
      })}
      <NowLine day={day} span={span} clock={clock} dot />
      {shown ? <PartTip part={shown} span={span} of={of} text={text} side={tipSide} /> : null}
    </div>
  );
}

/** The time and the free rooms by name, beside the part, kept inside the bar's two ends. Read out by the part itself. */
function PartTip({ part, span, of, text, side }: { part: BusyPart; span: Span; of: number; text: ScheduleText; side: "above" | "below" }) {
  const from = place(part.from, span);
  const to = place(part.to, span);
  const middle = (from + to) / 2;
  const free = part.freeRoomIds.length;
  return (
    <div
      aria-hidden
      className={cn(
        "pointer-events-none absolute z-30 w-max max-w-64 rounded-lg border border-border bg-popover px-3 py-2 text-start text-xs shadow-popover",
        side === "below" ? "top-full mt-1.5" : "bottom-full mb-1.5",
        middle >= 30 && middle <= 70 && "-translate-x-1/2 rtl:translate-x-1/2",
      )}
      style={middle < 30 ? { insetInlineStart: `${from}%` } : middle > 70 ? { insetInlineEnd: `${100 - to}%` } : { insetInlineStart: `${middle}%` }}
    >
      <p className="font-semibold tabular-nums text-text-primary">{text.span(part.from, part.to)}</p>
      <p className={cn("mt-0.5", free === 0 ? "font-medium text-text-primary" : "text-text-secondary")}>{text.free(free, of)}</p>
      {free > 0 ? <p className="mt-0.5 text-pretty text-text-muted">{text.list(part.freeRoomIds)}</p> : null}
    </div>
  );
}
