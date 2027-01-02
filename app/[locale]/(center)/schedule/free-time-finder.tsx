"use client";

import { useEffect, useRef, useState } from "react";
import { CalendarSearch } from "lucide-react";
import { useTranslations } from "next-intl";

import { CopyFreeTimes, FreeTimeDay } from "@/app/[locale]/(center)/schedule/free-time-day";
import type { OpenSlot } from "@/app/[locale]/(center)/schedule/schedule-board";
import { markerOf, type ScheduleText } from "@/app/[locale]/(center)/schedule/schedule-text";
import { DialogShell } from "@/components/shared/dialog-shell";
import { EmptyState } from "@/components/shared/empty-state";
import { Field } from "@/components/shared/field";
import { Button } from "@/components/ui/button";
import { Combobox } from "@/components/ui/combobox";
import { Input } from "@/components/ui/input";
import { SEGMENTED_GROUP, segmentClass } from "@/components/ui/segmented";
import { Select } from "@/components/ui/select";
import { formatDayOfMonth, formatWeekdayShort } from "@/lib/format";
import {
  DAY_PARTS,
  DEFAULT_LENGTH,
  SESSION_LENGTHS,
  activeRooms,
  findFreeTimes,
  narrowFreeDays,
  slotInGap,
  type DayPart,
  type ScheduleClock,
  type ScheduleWeek,
} from "@/lib/schedule-week";
import { cn } from "@/lib/utils";

/** What is asked and how far it was read: kept by the page, so New session can be closed and the results are as they were. */
export type FinderState = {
  minutes: number;
  students: string;
  teacherId: string;
  part: DayPart | null;
  roomId: string;
  /** The days whose every row is shown. */
  open: readonly string[];
  /** How far down the results were. */
  scrolled: number;
};
export const NEW_FINDER: FinderState = { minutes: DEFAULT_LENGTH, students: "", teacherId: "", part: null, roomId: "", open: [], scrolled: 0 };

const studentsOf = (typed: string): number | null => {
  const count = Number(typed);
  return typed.trim() !== "" && Number.isInteger(count) && count > 0 ? count : null;
};
/** The dialog's own scrolling body. */
const scrollerOf = (element: HTMLElement | null) => element?.closest<HTMLElement>("[data-finder]")?.parentElement ?? null;

/** Drawn with the window: back from New session, the results are where they were. */
function StartAt({ scrolled }: { scrolled: number }) {
  const here = useRef<HTMLSpanElement>(null);
  const [from] = useState(scrolled);
  useEffect(() => {
    const scroller = scrollerOf(here.current);
    if (scroller) scroller.scrollTop = from;
  }, [from]);
  return <span ref={here} hidden />;
}

/**
 * **Find a free time** (BUG10; UP2, D-UP2-6, docs/04 §26): a window of its own.
 * How long, how many and which teacher stay in sight on top with one button for
 * each day; under them a card for each day, one large row for each free time.
 * It asks the server nothing: the week is already on the page.
 */
export function FreeTimeFinder({
  open,
  onOpenChange,
  week,
  clock,
  text,
  state,
  onState,
  branch,
  openSlot,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  week: ScheduleWeek;
  clock: ScheduleClock;
  text: ScheduleText;
  state: FinderState;
  onState: (next: FinderState) => void;
  branch: string;
  openSlot: OpenSlot | null;
}) {
  const t = useTranslations("Schedule.find");
  const tPicker = useTranslations("Pickers.teacher");
  const top = useRef<HTMLDivElement>(null);
  const set = (next: Partial<FinderState>) => onState({ ...state, ...next });
  const found = findFreeTimes(week, clock, { minutes: state.minutes, students: studentsOf(state.students), teacherId: state.teacherId || null });
  const days = narrowFreeDays(found, { minutes: state.minutes, part: state.part, roomId: state.roomId || null });
  const timesOn = new Map(days.map((day) => [day.day, day.times]));
  const ahead = week.days.filter((day) => day.day >= clock.today);
  const countOn = (day: string) => (timesOn.get(day) ?? []).reduce((sum, time) => sum + time.sets.length, 0);
  const total = ahead.reduce((sum, day) => sum + countOn(day.day), 0);
  const rooms = activeRooms(week.rooms);

  const lengthLabel = (minutes: number) => {
    const hours = Math.floor(minutes / 60);
    const half = minutes % 60 !== 0;
    return hours === 0 ? t("length.half") : t(half ? "length.hoursAndHalf" : "length.hours", { count: hours, formatted: text.number(hours) });
  };
  const idOf = (day: string) => `free-${day}`;
  function jump(day: string) {
    const card = document.getElementById(idOf(day));
    if (!card) return;
    // Under the questions, which stay where they are.
    card.style.scrollMarginTop = `${(top.current?.offsetHeight ?? 0) + 8}px`;
    card.scrollIntoView({ block: "start" });
    document.getElementById(`${idOf(day)}-title`)?.focus({ preventScroll: true });
  }

  return (
    <DialogShell
      open={open}
      onOpenChange={onOpenChange}
      size="full"
      title={t("title")}
      description={t("hint")}
      cancelLabel={t("close")}
      footerExtra={<CopyFreeTimes days={days} branch={branch} text={text} label={t("copyAll")} />}
    >
      <div data-finder className="flex flex-col gap-4">
        <StartAt scrolled={state.scrolled} />
        <div ref={top} className="sticky -top-4 z-10 -mx-4 -mt-4 flex flex-col gap-3 border-b border-border bg-surface px-4 pt-4 pb-3">
          <div className="grid grid-cols-2 gap-3 @2xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,2fr)]">
            <Field id="find-length" label={t("howLong")}>
              <Select
                id="find-length"
                value={String(state.minutes)}
                onValueChange={(value) => set({ minutes: Number(value) })}
                options={SESSION_LENGTHS.map((minutes) => ({ value: String(minutes), label: lengthLabel(minutes) }))}
              />
            </Field>
            <Field id="find-students" label={t("howMany")}>
              <Input
                id="find-students"
                type="number"
                inputMode="numeric"
                dir="ltr"
                min={1}
                step={1}
                placeholder={t("anyNumber")}
                value={state.students}
                onChange={(event) => set({ students: event.target.value })}
              />
            </Field>
            <Field id="find-teacher" label={t("whichTeacher")} className="col-span-2 @2xl:col-span-1">
              <Combobox
                id="find-teacher"
                people
                options={week.teachers.filter((teacher) => teacher.active).map((teacher) => ({ value: teacher.id, label: teacher.name }))}
                value={state.teacherId}
                onValueChange={(teacherId) => set({ teacherId })}
                placeholder={t("anyTeacher")}
                emptyLabel={tPicker("empty")}
                clearLabel={tPicker("clear")}
                openLabel={tPicker("open")}
              />
            </Field>
          </div>
          <nav aria-label={t("days")} className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 scrollbar-neutral">
            {ahead.map(({ day }) => {
              const count = countOn(day);
              return (
                <Button
                  key={day}
                  type="button"
                  variant="outline"
                  className={cn("h-11 shrink-0 gap-2 px-3 md:h-10", count === 0 && "text-text-muted")}
                  aria-label={t("dayButton", { day: text.longDay(day), count, formatted: text.number(count) })}
                  onClick={() => jump(day)}
                >
                  <span>{text.near(day) ?? `${formatWeekdayShort(markerOf(day), text.locale)} ${formatDayOfMonth(markerOf(day), text.locale)}`}</span>
                  <span className="text-xs tabular-nums text-text-muted">{text.number(count)}</span>
                </Button>
              );
            })}
          </nav>
        </div>

        <div className="grid gap-3 @2xl:grid-cols-[minmax(0,1fr)_16rem] @2xl:items-end">
          <div role="group" aria-label={t("part")} className={SEGMENTED_GROUP}>
            {([null, ...DAY_PARTS] as const).map((part) => (
              <button key={part ?? "all"} type="button" aria-pressed={state.part === part} onClick={() => set({ part })} className={segmentClass(state.part === part, "px-1.5 sm:px-3")}>
                {t(`parts.${part ?? "all"}`)}
              </button>
            ))}
          </div>
          {rooms.length > 1 ? (
            <Select
              aria-label={t("room")}
              value={state.roomId}
              onValueChange={(roomId) => set({ roomId })}
              options={[{ value: "", label: t("anyRoom") }, ...rooms.map((room) => ({ value: room.id, label: room.name }))]}
            />
          ) : null}
        </div>

        <p role="status" className="text-sm text-text-secondary">
          {t("found", { count: total, formatted: text.number(total) })}
        </p>
        {total === 0 ? (
          <EmptyState compact icon={<CalendarSearch />} title={t("none")} description={clock.pausedUntil ? t("paused") : t(found.length > 0 ? "noneHere" : "noneHint")} />
        ) : (
          <ol aria-label={t("results")} className="flex flex-col gap-3">
            {ahead.map((day) => (
              <FreeTimeDay
                key={day.day}
                id={idOf(day.day)}
                {...{ day, clock, text, branch }}
                times={timesOn.get(day.day) ?? []}
                rooms={week.rooms}
                open={state.open.includes(day.day)}
                onOpen={() => set({ open: [...state.open, day.day] })}
                onPick={
                  openSlot
                    ? (time, rooms) => {
                        set({ scrolled: scrollerOf(top.current)?.scrollTop ?? 0 });
                        openSlot({
                          date: day.day,
                          ...slotInGap(time, state.minutes, null),
                          roomId: rooms.roomIds[0]!,
                          extraRoomIds: rooms.roomIds.slice(1),
                          teacherId: state.teacherId || null,
                        });
                      }
                    : null
                }
              />
            ))}
          </ol>
        )}
      </div>
    </DialogShell>
  );
}
