"use client";

import { useState } from "react";
import { CalendarSearch, Check, Copy } from "lucide-react";
import { useTranslations } from "next-intl";

import { RoomChips } from "@/app/[locale]/(center)/schedule/room-chips";
import type { OpenSlot } from "@/app/[locale]/(center)/schedule/schedule-board";
import { markerOf, type ScheduleText } from "@/app/[locale]/(center)/schedule/schedule-text";
import { EmptyState } from "@/components/shared/empty-state";
import { Field } from "@/components/shared/field";
import { Button } from "@/components/ui/button";
import { Combobox } from "@/components/ui/combobox";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { notify } from "@/components/ui/toast";
import { formatWeekdayShort } from "@/lib/format";
import {
  SESSION_LENGTHS,
  findFreeTimes,
  freeTimesMessage,
  slotInGap,
  type FreeDay,
  type ScheduleClock,
  type ScheduleWeek,
} from "@/lib/schedule-week";
import { cn } from "@/lib/utils";

/** What is typed in the finder: kept by the page, so its panel and its sheet are one form. */
export type FinderAnswers = { minutes: number; students: string; teacherId: string };

const studentsOf = (typed: string): number | null => {
  const count = Number(typed);
  return typed.trim() !== "" && Number.isInteger(count) && count > 0 ? count : null;
};

/**
 * **Find a free time** (BUG10, docs/04 §26): how long, how many, which teacher —
 * and the free times of the next days, by day. Beside the week on a wide screen,
 * in a sheet on a smaller one.
 */
export function FreeTimeFinder({
  idPrefix,
  week,
  clock,
  text,
  answers,
  onAnswers,
  copyDay,
  branch,
  openSlot,
  className,
}: {
  idPrefix: string;
  week: ScheduleWeek;
  clock: ScheduleClock;
  text: ScheduleText;
  answers: FinderAnswers;
  onAnswers: (next: FinderAnswers) => void;
  /** The day being looked at: "Copy Sunday". */
  copyDay: string;
  branch: string;
  openSlot: OpenSlot | null;
  className?: string;
}) {
  const t = useTranslations("Schedule.find");
  const tPicker = useTranslations("Pickers.teacher");
  const days = findFreeTimes(week, clock, { minutes: answers.minutes, students: studentsOf(answers.students), teacherId: answers.teacherId || null });
  const found = days.reduce((sum, day) => sum + day.times.length, 0);
  const lengthLabel = (minutes: number) => {
    const hours = Math.floor(minutes / 60);
    const half = minutes % 60 !== 0;
    return hours === 0 ? t("length.half") : t(half ? "length.hoursAndHalf" : "length.hours", { count: hours, formatted: text.number(hours) });
  };

  return (
    <div className={cn("dense flex min-h-0 flex-col gap-3", className)}>
      <div className="grid grid-cols-2 gap-3">
        <Field id={`${idPrefix}-length`} label={t("howLong")}>
          <Select
            id={`${idPrefix}-length`}
            value={String(answers.minutes)}
            onValueChange={(value) => onAnswers({ ...answers, minutes: Number(value) })}
            options={SESSION_LENGTHS.map((minutes) => ({ value: String(minutes), label: lengthLabel(minutes) }))}
          />
        </Field>
        <Field id={`${idPrefix}-students`} label={t("howMany")}>
          <Input
            id={`${idPrefix}-students`}
            type="number"
            inputMode="numeric"
            dir="ltr"
            min={1}
            step={1}
            placeholder={t("anyNumber")}
            value={answers.students}
            onChange={(event) => onAnswers({ ...answers, students: event.target.value })}
          />
        </Field>
        <Field id={`${idPrefix}-teacher`} label={t("whichTeacher")} className="col-span-2">
          <Combobox
            id={`${idPrefix}-teacher`}
            people
            options={week.teachers.filter((teacher) => teacher.active).map((teacher) => ({ value: teacher.id, label: teacher.name }))}
            value={answers.teacherId}
            onValueChange={(teacherId) => onAnswers({ ...answers, teacherId })}
            placeholder={t("anyTeacher")}
            emptyLabel={tPicker("empty")}
            clearLabel={tPicker("clear")}
            openLabel={tPicker("open")}
          />
        </Field>
      </div>

      <p role="status" className="sr-only">
        {t("found", { count: found, formatted: text.number(found) })}
      </p>
      <div role="region" aria-label={t("results")} tabIndex={0} className="-mx-1 min-h-0 flex-1 overflow-y-auto overscroll-contain rounded-md px-1 scrollbar-neutral focus-ring">
        {days.length === 0 ? (
          <EmptyState compact icon={<CalendarSearch />} title={t("none")} description={clock.pausedUntil ? t("paused") : t("noneHint")} />
        ) : (
          <ol className="flex flex-col gap-4">
            {days.map((day) => (
              <li key={day.day} className="flex flex-col gap-2">
                <h3 className="text-sm font-semibold text-text-primary">
                  {[text.near(day.day), text.longDay(day.day)].filter(Boolean).join(" · ")}
                </h3>
                <ul className="flex flex-col gap-2">
                  {day.times.map((time) => (
                    <li key={`${time.startTime}|${time.endTime}`} className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5">
                      <p className="text-sm tabular-nums text-text-secondary">{text.range(time)}</p>
                      <RoomChips
                        sets={time.sets}
                        time={text.range(time)}
                        text={text}
                        first={3}
                        onPick={
                          openSlot
                            ? (set) =>
                                openSlot({
                                  date: day.day,
                                  ...slotInGap(time, answers.minutes, null),
                                  roomId: set.roomIds[0]!,
                                  extraRoomIds: set.roomIds.slice(1),
                                  teacherId: answers.teacherId || null,
                                })
                            : null
                        }
                      />
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ol>
        )}
      </div>

      <CopyFreeTimes days={days} copyDay={copyDay} branch={branch} text={text} />
    </div>
  );
}

/**
 * The free times found, as a message to send: days, times and seats. No room, no
 * class, no teacher and no student — it leaves the branch (D-BUG10-8).
 */
function CopyFreeTimes({ days, copyDay, branch, text }: { days: readonly FreeDay[]; copyDay: string; branch: string; text: ScheduleText }) {
  const t = useTranslations("Schedule.copy");
  const [copied, setCopied] = useState<"day" | "week" | null>(null);
  const one = days.filter((day) => day.day === copyDay);

  async function copy(which: "day" | "week", chosen: readonly FreeDay[]) {
    const message = freeTimesMessage(chosen, {
      title: t("title", { branch }),
      day: text.longDay,
      line: ({ startTime, endTime, seats }) =>
        seats === null ? text.range({ startTime, endTime }) : t("line", { time: text.range({ startTime, endTime }), count: seats, seats: text.number(seats) }),
    });
    try {
      await navigator.clipboard.writeText(message);
      setCopied(which);
      setTimeout(() => setCopied(null), 2000);
    } catch {
      notify("error", t("failed"));
    }
  }

  const button = (which: "day" | "week", chosen: readonly FreeDay[], label: string) => (
    <Button type="button" variant="outline" className="h-auto min-h-11 min-w-0 flex-1 px-2 whitespace-normal md:min-h-9" disabled={chosen.length === 0} onClick={() => copy(which, chosen)}>
      {copied === which ? <Check aria-hidden /> : <Copy aria-hidden />}
      <span aria-live="polite" className="min-w-0">
        {copied === which ? t("copied") : label}
      </span>
    </Button>
  );

  return (
    <div className="flex flex-col gap-1.5 border-t border-border pt-3">
      <p className="text-xs text-text-muted">{t("hint")}</p>
      <div className="flex gap-2">
        {button("day", one, t("day", { day: formatWeekdayShort(markerOf(copyDay), text.locale) }))}
        {button("week", days, t("week"))}
      </div>
    </div>
  );
}
