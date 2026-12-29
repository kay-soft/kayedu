"use client";

import { DoorOpen, UserRound, Users } from "lucide-react";
import { useTranslations } from "next-intl";

import { RoomChips } from "@/app/[locale]/(center)/schedule/room-chips";
import type { OpenSlot } from "@/app/[locale]/(center)/schedule/schedule-board";
import type { ScheduleText } from "@/app/[locale]/(center)/schedule/schedule-text";
import { BlockMark, RequestPopover, SessionPopover, blockLook, useSessionLabel } from "@/app/[locale]/(center)/schedule/session-block";
import type { ScheduleView } from "@/app/[locale]/(center)/schedule/use-schedule";
import { dayFreeTimes, slotInGap, type ScheduleClock, type ScheduleDay, type ScheduleWeek } from "@/lib/schedule-week";
import { cn } from "@/lib/utils";

/**
 * **The chosen day on a phone** (BUG10): one list by time, what is on and what is
 * free between. Rooms free at the same time share a line, each with its button.
 */
export function DayList({
  week,
  day,
  clock,
  text,
  view,
  length,
  openSlot,
}: {
  week: ScheduleWeek;
  day: ScheduleDay;
  clock: ScheduleClock;
  text: ScheduleText;
  view: ScheduleView;
  length: number;
  openSlot: OpenSlot | null;
}) {
  const t = useTranslations("Schedule.day");
  const sayAll = useSessionLabel(text);
  const wanted = (row: { roomIds: readonly string[]; teacherId: string }) =>
    (!view.roomId || row.roomIds.includes(view.roomId)) && (!view.teacherId || row.teacherId === view.teacherId);
  const rows = [
    ...dayFreeTimes(day, week.rooms, clock, view.roomId).map((time) => ({ type: "free" as const, at: time.startTime, time })),
    ...day.sessions
      .filter((session) => (session.holds || view.cancelled) && wanted(session))
      .map((session) => ({ type: "session" as const, at: session.startTime, session })),
    ...(view.requests ? day.requests : [])
      .filter(wanted)
      .map((request) => ({ type: "asked" as const, at: request.startTime, request })),
  ].sort((a, b) => a.at.localeCompare(b.at));

  if (rows.length === 0) return <p className="py-6 text-center text-sm text-text-muted">{t("nothingLeft")}</p>;

  const fact = "flex min-w-0 items-center gap-1 [&_svg]:size-3.5 [&_svg]:shrink-0 [&_svg]:text-text-muted";
  return (
    <ol className="flex flex-col gap-2">
      {rows.map((row) => {
        if (row.type === "free") {
          const { time } = row;
          return (
            <li key={`free|${time.startTime}|${time.endTime}`} className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5 rounded-lg border border-border py-1.5 ps-2.5 pe-1.5">
              <p className="text-sm font-medium tabular-nums text-text-primary">{t("free", { time: text.range(time) })}</p>
              <RoomChips
                sets={time.sets}
                time={text.range(time)}
                text={text}
                onPick={
                  openSlot
                    ? (set) =>
                        openSlot({
                          date: day.day,
                          ...slotInGap(time, length, null),
                          roomId: set.roomIds[0]!,
                          extraRoomIds: set.roomIds.slice(1),
                          teacherId: view.teacherId,
                        })
                    : null
                }
              />
            </li>
          );
        }
        if (row.type === "asked") {
          const { request } = row;
          return (
            <li key={request.key}>
              <RequestPopover request={request} text={text}>
                <button type="button" className="flex min-h-11 w-full flex-col gap-1 rounded-lg border border-dashed border-warning px-3 py-2.5 text-start transition-ui focus-ring active:bg-surface-active">
                  <span className="text-xs tabular-nums text-text-secondary">
                    <span className="font-medium text-warning-fg">{t("asked")}</span> {text.range(request)}
                  </span>
                  <span dir="auto" className="max-w-full self-start text-sm font-medium break-words text-text-primary">
                    {request.label}
                  </span>
                </button>
              </RequestPopover>
            </li>
          );
        }
        const { session } = row;
        return (
          <li key={session.id}>
            <SessionPopover session={session} text={text}>
              <button
                type="button"
                aria-label={sayAll(session)}
                className={cn("@container/block flex min-h-11 w-full flex-col gap-1 rounded-lg border-s-[3px] px-3 py-2.5 text-start transition-ui focus-ring", blockLook(session))}
              >
                <span className="flex w-full flex-wrap items-center justify-between gap-x-2 gap-y-1 text-xs tabular-nums text-text-secondary">
                  {text.range(session)}
                  <span className="flex items-center gap-2">
                    <BlockMark session={session} />
                  </span>
                </span>
                <span dir="auto" className={cn("max-w-full self-start text-sm font-semibold break-words text-text-primary", session.status === "CANCELLED" && "font-medium line-through")}>
                  {session.label}
                </span>
                <span className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-text-secondary">
                  <span className={fact}>
                    <DoorOpen aria-hidden />
                    {text.together(session.roomIds) || t("noRoom")}
                  </span>
                  {session.teacherName ? (
                    <span className={fact}>
                      <UserRound aria-hidden />
                      <span dir="auto">{session.teacherName}</span>
                    </span>
                  ) : null}
                  <span className={cn(fact, "tabular-nums")}>
                    <Users aria-hidden />
                    {text.taken(session.seats)}
                  </span>
                </span>
              </button>
            </SessionPopover>
          </li>
        );
      })}
    </ol>
  );
}
