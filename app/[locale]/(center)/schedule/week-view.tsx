"use client";

import { useState } from "react";
import { RefreshCw, TriangleAlert } from "lucide-react";
import { useTranslations } from "next-intl";

import { DayBar } from "@/app/[locale]/(center)/schedule/day-bar";
import { markerOf, type ScheduleText } from "@/app/[locale]/(center)/schedule/schedule-text";
import { useTimeGrid } from "@/app/[locale]/(center)/schedule/use-schedule";
import { Spinner } from "@/components/ui/spinner";
import { formatDayOfMonth, formatShortDay, formatWeekday, formatWeekdayShort } from "@/lib/format";
import {
  activeRooms,
  busyLevel,
  busyParts,
  dayState,
  daySummary,
  hourMarks,
  place,
  sessionCount,
  thingsToLookAt,
  weekSpan,
  type ScheduleClock,
  type ScheduleWeek,
} from "@/lib/schedule-week";
import { cn } from "@/lib/utils";

/**
 * **The week, on top** (BUG10, docs/04 §26): one row for each of the nine days,
 * all on one time axis, so 5 PM is under 5 PM. From `md` this; on a phone,
 * `WeekTiles`. Nothing here asks the server: choosing a day only changes the
 * address.
 */
export function WeekRows({
  week,
  clock,
  text,
  chosen,
  onChoose,
}: {
  week: ScheduleWeek;
  clock: ScheduleClock;
  text: ScheduleText;
  chosen: string;
  onChoose: (day: string) => void;
}) {
  const t = useTranslations("Schedule.week");
  const [tip, setTip] = useState<{ day: string; part: number } | null>(null);
  const grid = useTimeGrid<HTMLDivElement>();
  const span = weekSpan(week.days);
  const marks = hourMarks(span, 8);

  return (
    <section aria-label={t("label")} className="hidden rounded-xl border border-border bg-card p-2 shadow-card md:block">
      <div {...grid} role="grid" aria-label={t("label")} className="flex flex-col">
        <div aria-hidden className={cn(ROW, "h-7 items-center text-xs text-text-muted")}>
          <span className="flex items-center gap-1 ps-2">
            {t("legendFree")}
            <span className="flex h-3 items-end gap-px">
              {["h-1 bg-brand/45", "h-2 bg-brand/60", "h-2.5 bg-brand/80", "h-3 bg-brand"].map((step) => (
                <span key={step} className={cn("w-1.5 rounded-t-[1px]", step)} />
              ))}
            </span>
            {t("legendFull")}
          </span>
          <span className="relative h-4">
            {marks.map((hour) => (
              <span
                key={hour}
                className={cn("absolute tabular-nums", hour * 60 > span.from && "-translate-x-1/2 rtl:translate-x-1/2")}
                style={{ insetInlineStart: `${place(hour * 60, span)}%` }}
              >
                {text.hour(hour)}
              </span>
            ))}
          </span>
          <span />
        </div>

        {week.days.map((day, index) => {
          const summary = daySummary(day, week.rooms, clock);
          const shut = text.shut(summary);
          const isChosen = day.day === chosen;
          const isToday = day.day === clock.today;
          const past = day.day < clock.today;
          const attention = past ? 0 : thingsToLookAt(day).length;
          const words = [text.summary(summary), attention > 0 ? t("attention", { count: attention, formatted: text.number(attention) }) : null];
          return (
            <div
              key={day.day}
              role="row"
              aria-selected={isChosen}
              onClick={() => onChoose(day.day)}
              className={cn(
                ROW,
                "h-11 cursor-pointer items-stretch rounded-lg transition-ui-fast",
                isChosen ? "bg-brand/10 ring-1 ring-brand/30 ring-inset" : "hover:bg-surface-hover",
              )}
            >
              <div role="rowheader" className="flex min-w-0">
                <button
                  type="button"
                  tabIndex={-1}
                  data-cell=""
                  data-row={day.day}
                  data-from={-1}
                  data-to={-1}
                  data-home={isChosen ? "" : undefined}
                  aria-pressed={isChosen}
                  aria-label={[text.near(day.day), text.longDay(day.day), shut ?? text.hours(day), text.sessions(sessionCount(day)), ...words].filter(Boolean).join(". ")}
                  className="flex min-w-0 flex-1 flex-col justify-center rounded-lg px-2 text-start focus-ring"
                >
                  <span className={cn("flex items-center gap-1.5 text-sm leading-tight", past ? "text-text-muted" : "text-text-primary", isToday ? "font-bold" : "font-medium")}>
                    <span className="truncate">
                      {text.near(day.day) ?? formatWeekday(markerOf(day.day).getUTCDay(), text.locale)}
                    </span>
                    <span className="shrink-0 text-xs font-normal text-text-muted">{formatShortDay(markerOf(day.day), text.locale)}</span>
                  </span>
                  <span className="truncate text-xs leading-tight tabular-nums text-text-muted">{shut ?? text.hours(day)}</span>
                </button>
              </div>

              <DayBar
                day={day}
                rooms={week.rooms}
                clock={clock}
                span={span}
                marks={marks}
                text={text}
                row={day.day}
                tip={tip?.day === day.day ? tip.part : null}
                onTip={(part) => setTip(part === null ? null : { day: day.day, part })}
                tipSide={index > week.days.length - 4 ? "above" : "below"}
                className="my-1.5"
              />

              <div role="gridcell" className="flex min-w-0 flex-col justify-center pe-2 text-xs leading-tight">
                <span className={cn("flex items-center gap-1 font-medium", past ? "text-text-muted" : "text-text-primary")}>
                  {text.sessions(sessionCount(day))}
                  {attention > 0 ? (
                    <span title={words[1]!} className="text-warning-fg">
                      <TriangleAlert className="size-3.5" aria-hidden />
                      <span className="sr-only">{words[1]}</span>
                    </span>
                  ) : null}
                </span>
                {past || !words[0] ? null : (
                  <span className={cn("whitespace-nowrap", summary.kind === "full" ? "font-medium text-text-primary" : "text-text-muted")}>{words[0]}</span>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}

/** Day · bar · words: the same three columns for the axis and for every row. */
const ROW = "grid grid-cols-[9.5rem_minmax(0,1fr)_9.25rem] gap-x-3";

const STEP = ["", "bg-brand/45", "bg-brand/60", "bg-brand/80", "bg-brand"] as const;

/**
 * The nine days on a phone: five across and two down, every one in view and a
 * full touch target, each with its day in small. The tenth place is Refresh.
 */
export function WeekTiles({
  week,
  clock,
  text,
  chosen,
  onChoose,
  refresh,
}: {
  week: ScheduleWeek;
  clock: ScheduleClock;
  text: ScheduleText;
  chosen: string;
  onChoose: (day: string) => void;
  refresh: { label: string; time: string; pending: boolean; run: () => void };
}) {
  const t = useTranslations("Schedule.week");
  const span = weekSpan(week.days);
  const of = activeRooms(week.rooms).length;
  const tile = "flex min-h-18 min-w-0 flex-col items-center justify-between gap-1 rounded-lg px-1 py-1.5 text-center transition-ui focus-ring";

  return (
    <ul aria-label={t("label")} className="grid grid-cols-5 gap-1 rounded-xl border border-border bg-card p-1 shadow-card md:hidden">
      {week.days.map((day) => {
        const summary = daySummary(day, week.rooms, clock);
        const shut = text.shut(summary);
        const isChosen = day.day === chosen;
        const past = day.day < clock.today;
        const state = dayState(day);
        return (
          <li key={day.day} className="flex min-w-0">
            <button
              type="button"
              aria-pressed={isChosen}
              aria-label={[text.near(day.day), text.longDay(day.day), text.sessions(sessionCount(day)), shut ?? text.summary(summary)].filter(Boolean).join(". ")}
              onClick={() => onChoose(day.day)}
              className={cn(tile, "flex-1", isChosen ? "bg-brand/10" : "hover:bg-surface-hover active:bg-surface-active")}
            >
              <span className={cn("max-w-full truncate text-xs", isChosen ? "font-medium text-brand" : "text-text-muted")}>
                {text.near(day.day) ?? formatWeekdayShort(markerOf(day.day), text.locale)}
              </span>
              <span className={cn("text-base leading-none tabular-nums", past ? "text-text-muted" : isChosen ? "text-brand" : "text-text-primary", day.day === clock.today ? "font-bold" : "font-semibold")}>
                {formatDayOfMonth(markerOf(day.day), text.locale)}
              </span>
              {state === "open" ? (
                <span aria-hidden className={cn("relative h-3.5 w-full overflow-hidden rounded-sm bg-surface-hover", past && "opacity-50")}>
                  {busyParts(day, week.rooms).map((part) => (
                    <span
                      key={part.from}
                      className={cn("absolute bottom-0", STEP[busyLevel(part)])}
                      style={{
                        insetInlineStart: `${place(part.from, span)}%`,
                        width: `${place(part.to, span) - place(part.from, span)}%`,
                        height: `${(part.taken / of) * 100}%`,
                      }}
                    />
                  ))}
                </span>
              ) : (
                <span className="max-w-full truncate text-xs leading-none text-text-secondary">{t(`short.${state}`)}</span>
              )}
            </button>
          </li>
        );
      })}
      <li className="flex min-w-0">
        <button type="button" onClick={refresh.run} disabled={refresh.pending} className={cn(tile, "flex-1 justify-center text-text-secondary hover:bg-surface-hover active:bg-surface-active")}>
          {refresh.pending ? <Spinner /> : <RefreshCw className="size-4" aria-hidden />}
          <span className="sr-only">{refresh.label}</span>
          <span className="text-xs leading-tight tabular-nums">{refresh.time}</span>
        </button>
      </li>
    </ul>
  );
}
