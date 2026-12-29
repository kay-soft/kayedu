"use client";

import { useState, type MouseEvent, type PointerEvent } from "react";
import { Link2, Plus } from "lucide-react";
import { useTranslations } from "next-intl";

import { NowLine, TimeBack } from "@/app/[locale]/(center)/schedule/day-bar";
import type { OpenSlot } from "@/app/[locale]/(center)/schedule/schedule-board";
import { cellOf, type ScheduleText } from "@/app/[locale]/(center)/schedule/schedule-text";
import { BlockMark, RequestPopover, SessionPopover, blockLook, useSessionLabel } from "@/app/[locale]/(center)/schedule/session-block";
import { useTimeGrid, type ScheduleView } from "@/app/[locale]/(center)/schedule/use-schedule";
import {
  dayLanes,
  daySpan,
  freeGaps,
  goneGaps,
  hourMarks,
  inLane,
  minuteOf,
  place,
  slotInGap,
  stackRows,
  type Lane,
  type ScheduleClock,
  type ScheduleDay,
  type ScheduleSession,
  type ScheduleWeek,
  type Span,
} from "@/lib/schedule-week";
import type { TimeRange } from "@/lib/room-times";
import { cn } from "@/lib/utils";

/** One row of blocks, and one row of requests under it, in rem. */
const ROW_REM = 4.25;
const ASKED_REM = 2;

const across = (slot: TimeRange, span: Span) => {
  const from = place(minuteOf(slot.startTime), span);
  return { insetInlineStart: `${from}%`, width: `${place(minuteOf(slot.endTime), span) - from}%` };
};

/**
 * **The chosen day** (BUG10, docs/04 §26), from `md`: a lane for each room, time
 * across. A gap is as easy to press as a session: it says when it is free, and
 * under the pointer it shows the session that would start there. Requests have a
 * thin row of their own under the lane, because they take no room.
 */
export function DayGrid({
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
  /** How long a session a pressed gap starts with. */
  length: number;
  /** Null for who may not create a session: the gaps are read, not pressed. */
  openSlot: OpenSlot | null;
}) {
  const t = useTranslations("Schedule.day");
  const grid = useTimeGrid<HTMLDivElement>();
  const [hot, setHot] = useState<string | null>(null);
  const showing = { cancelled: view.cancelled, requests: view.requests, roomId: view.roomId };
  const span = daySpan(day, showing);
  const lanes = dayLanes(day, week.rooms, showing);
  const marks = hourMarks(span, 16);

  return (
    <div {...grid} role="grid" aria-label={t("gridLabel", { day: text.longDay(day.day) })} className="flex flex-col">
      <div aria-hidden className={cn(COLUMNS, "sticky top-16 z-20 border-b border-border bg-card pb-1.5 short:static")}>
        <span />
        <span className="relative h-4 text-xs text-text-muted">
          {marks.map((hour, index) => (
            <span
              key={hour}
              // Below `lg` an hour is narrower than its name: every second one is written.
              className={cn("absolute tabular-nums whitespace-nowrap", index % 2 === 1 && "hidden lg:block", hour * 60 > span.from && "-translate-x-1/2 rtl:translate-x-1/2")}
              style={{ insetInlineStart: `${place(hour * 60, span)}%` }}
            >
              {text.hour(hour)}
            </span>
          ))}
        </span>
      </div>

      {lanes.map((lane) => {
        const name = lane.room?.name ?? t("noRoomLane");
        return (
          <div key={lane.id ?? "none"} role="row" className={cn(COLUMNS, "border-b border-border py-1.5 last:border-b-0")}>
            <div role="rowheader" className="flex min-w-0 flex-col justify-center text-sm">
              <span className="font-medium break-words text-text-primary">{name}</span>
              <span className="text-xs text-text-muted">
                {lane.room ? (lane.room.active ? text.seats(lane.room.capacity) : t("roomOff")) : t("noRoomHint")}
              </span>
            </div>
            <LaneTrack
              lane={lane}
              name={name}
              {...{ week, day, clock, text, view, length, openSlot, span, marks, hot }}
              onHot={setHot}
            />
          </div>
        );
      })}
    </div>
  );
}

const COLUMNS = "grid grid-cols-[7rem_minmax(0,1fr)] gap-x-3 lg:grid-cols-[8.5rem_minmax(0,1fr)]";

function LaneTrack({
  lane,
  name,
  week,
  day,
  clock,
  text,
  view,
  length,
  openSlot,
  span,
  marks,
  hot,
  onHot,
}: {
  lane: Lane;
  name: string;
  week: ScheduleWeek;
  day: ScheduleDay;
  clock: ScheduleClock;
  text: ScheduleText;
  view: ScheduleView;
  length: number;
  openSlot: OpenSlot | null;
  span: Span;
  marks: readonly number[];
  hot: string | null;
  onHot: (sessionId: string | null) => void;
}) {
  const t = useTranslations("Schedule.day");
  const sayAll = useSessionLabel(text);
  const row = lane.id ?? "none";
  const sessions = day.sessions.filter((session) => (session.holds || view.cancelled) && inLane(session, lane, week.rooms));
  // A cancelled session takes no room: it goes under what does, never on a gap.
  const held = sessions.filter((session) => session.holds);
  const dropped = sessions.filter((session) => !session.holds);
  const heldRows = stackRows(held);
  // "No room yet" with nothing but requests in it is only as tall as they are.
  const firstRows = Math.max(lane.id === null ? 0 : 1, ...heldRows.map((index) => index + 1));
  const droppedRows = stackRows(dropped).map((index) => index + firstRows);
  const rows = Math.max(firstRows, ...droppedRows.map((index) => index + 1));
  const requests = view.requests
    ? day.requests.filter((request) => inLane(request, lane, week.rooms) && (!view.teacherId || request.teacherId === view.teacherId))
    : [];
  const askedRows = stackRows(requests);
  const asked = requests.length > 0 ? Math.max(...askedRows) + 1 : 0;

  const free = lane.room?.active ? freeGaps(day, [lane.room.id], clock) : [];
  const gone = lane.room?.active ? goneGaps(day, [lane.room.id], clock) : [];
  const cells = [
    ...gone.map((slot) => ({ type: "gone" as const, slot })),
    ...free.map((slot) => ({ type: "free" as const, slot })),
    ...held.map((session, index) => ({ type: "session" as const, slot: session as TimeRange, session, at: heldRows[index]! })),
    ...dropped.map((session, index) => ({ type: "session" as const, slot: session as TimeRange, session, at: droppedRows[index]! })),
    ...requests.map((request, index) => ({ type: "asked" as const, slot: request as TimeRange, request, at: askedRows[index]! })),
  ].sort((a, b) => a.slot.startTime.localeCompare(b.slot.startTime));

  return (
    <div role="presentation" className="relative" style={{ height: `${rows * ROW_REM + asked * ASKED_REM}rem` }}>
      <TimeBack day={day} span={span} clock={clock} marks={marks} />
      <NowLine day={day} span={span} clock={clock} />
      {cells.map((cell) => {
        if (cell.type === "gone") {
          return (
            <div key={`gone|${cell.slot.startTime}`} role="gridcell" className="@container/block absolute top-0 flex items-center justify-center overflow-hidden px-1 text-center" style={{ ...across(cell.slot, span), height: `${ROW_REM}rem` }}>
              <span className="hidden rounded-sm bg-surface-subtle px-1 text-xs text-text-muted @[6rem]/block:block">{t("free", { time: text.range(cell.slot) })}</span>
            </div>
          );
        }
        if (cell.type === "free") {
          return (
            <div key={`free|${cell.slot.startTime}`} role="gridcell" className="absolute top-0" style={{ ...across(cell.slot, span), height: `${ROW_REM}rem` }}>
              <Gap
                gap={cell.slot}
                row={row}
                room={name}
                length={length}
                text={text}
                onPress={
                  openSlot
                    ? (slot) => openSlot({ date: day.day, ...slot, roomId: lane.room!.id, extraRoomIds: [], teacherId: view.teacherId })
                    : null
                }
              />
            </div>
          );
        }
        if (cell.type === "asked") {
          return (
            <div key={cell.request.key} role="gridcell" className="absolute p-px" style={{ ...across(cell.slot, span), top: `${rows * ROW_REM + cell.at * ASKED_REM}rem`, height: `${ASKED_REM}rem` }}>
              <RequestPopover request={cell.request} text={text}>
                <button
                  type="button"
                  tabIndex={-1}
                  {...cellOf(row, cell.slot)}
                  aria-label={[t("askedFor", { name: cell.request.label }), text.range(cell.slot), cell.request.teacherName].filter(Boolean).join(". ")}
                  className="flex size-full min-w-0 items-center rounded-md border border-dashed border-warning bg-surface px-2 text-start text-xs transition-ui-fast focus-ring hover:bg-warning-bg"
                >
                  <span className="truncate text-text-secondary">
                    <span className="font-medium text-warning-fg">{t("asked")}</span> {cell.request.label}
                  </span>
                </button>
              </RequestPopover>
            </div>
          );
        }
        const { session } = cell;
        const others = view.teacherId !== null && session.teacherId !== view.teacherId;
        return (
          <div key={session.id} role="gridcell" className="absolute p-px" style={{ ...across(cell.slot, span), top: `${cell.at * ROW_REM}rem`, height: `${ROW_REM}rem` }}>
            <SessionPopover session={session} text={text}>
              <button
                type="button"
                tabIndex={-1}
                {...cellOf(row, cell.slot)}
                aria-label={sayAll(session)}
                title={session.label}
                onPointerEnter={() => onHot(session.id)}
                onPointerLeave={() => onHot(null)}
                className={cn(
                  "@container/block flex size-full min-w-0 flex-col justify-center overflow-hidden rounded-md border-s-[3px] px-1.5 text-start text-xs leading-tight transition-ui-fast focus-ring hover:shadow-card-hover",
                  others ? "border-s-border-strong bg-surface-active" : blockLook(session),
                  hot === session.id && session.roomIds.length > 1 && "shadow-card-hover ring-1 ring-border-strong",
                )}
              >
                {others ? <Taken label={t("taken")} time={text.range(session)} /> : <BlockFace session={session} row={row} text={text} />}
              </button>
            </SessionPopover>
          </div>
        );
      })}
    </div>
  );
}

/** Another teacher's session while one teacher is looked at: the room is still taken, and says only that. */
function Taken({ label, time }: { label: string; time: string }) {
  return (
    <>
      <span className="truncate font-medium text-text-secondary">{label}</span>
      <span className="hidden truncate tabular-nums text-text-secondary @[5rem]/block:block">{time}</span>
    </>
  );
}

function BlockFace({ session, row, text }: { session: ScheduleSession; row: string; text: ScheduleText }) {
  const others = session.roomIds.filter((id) => id !== row);
  // With a mark beside it the whole time needs more room; the start alone is enough, the axis has the end.
  const marked = session.status !== "SCHEDULED" || session.kind === "exam" || session.kind === "revision";
  return (
    <>
      <span className="flex min-w-0 items-center gap-1.5">
        <span className={cn("hidden truncate tabular-nums text-text-secondary", marked ? "@[4.5rem]/block:block @[9rem]/block:hidden" : "@[3rem]/block:block @[5.25rem]/block:hidden")}>{text.from(session)}</span>
        <span className={cn("hidden min-w-0 truncate tabular-nums text-text-secondary", marked ? "@[9rem]/block:block" : "@[5.25rem]/block:block")}>{text.range(session)}</span>
        <BlockMark session={session} />
      </span>
      <span dir="auto" className={cn("mt-0.5 max-w-full self-start truncate font-semibold text-text-primary @[3rem]/block:line-clamp-2 @[3rem]/block:break-words @[3rem]/block:whitespace-normal @[5.25rem]/block:line-clamp-1", session.status === "CANCELLED" && "font-medium line-through")}>
        {session.label}
      </span>
      <span className="mt-0.5 hidden min-w-0 items-center gap-x-1.5 text-text-secondary @[5.25rem]/block:flex">
        <span className="shrink-0 tabular-nums">{text.taken(session.seats)}</span>
        {others.length > 0 ? (
          <span className="flex min-w-0 shrink-0 items-center gap-0.5">
            <Link2 aria-hidden className="size-3 shrink-0" />
            <span className="hidden truncate @[13rem]/block:inline">{text.together(others)}</span>
          </span>
        ) : null}
        {session.teacherName ? (
          <span dir="auto" className="min-w-6 truncate">
            {session.teacherName}
          </span>
        ) : null}
      </span>
    </>
  );
}

/**
 * A free gap. Pressed, it opens New session from the half hour under the pointer
 * (from the keyboard, from the gap's start), as long as "How long?" says and
 * never past the gap's end — and it shows that session before it is pressed.
 */
function Gap({
  gap,
  row,
  room,
  length,
  text,
  onPress,
}: {
  gap: TimeRange;
  row: string;
  room: string;
  length: number;
  text: ScheduleText;
  onPress: ((slot: TimeRange) => void) | null;
}) {
  const t = useTranslations("Schedule.day");
  const [ghost, setGhost] = useState<TimeRange | null>(null);
  const span = { from: minuteOf(gap.startTime), to: minuteOf(gap.endTime) };
  const label = t("free", { time: text.range(gap) });
  const slotAt = (event: PointerEvent<HTMLElement> | MouseEvent<HTMLElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const share = (event.clientX - box.left) / box.width;
    const rtl = getComputedStyle(event.currentTarget).direction === "rtl";
    return slotInGap(gap, length, span.from + (rtl ? 1 - share : share) * (span.to - span.from));
  };
  const face = "@container/block absolute inset-0 flex items-center justify-center gap-1 overflow-hidden px-1 text-center text-xs";
  // On a plate of the lane's own colour: the hour lines stop at the words.
  // In a narrow one the plus says "free", and the words are only its time.
  const words = (
    <span className="hidden rounded-sm bg-surface px-1 text-pretty text-text-secondary @[4rem]/block:block">
      {t.rich("freeShort", { time: text.range(gap), free: (chunks) => <span className="hidden @[6.5rem]/block:inline">{chunks}</span> })}
    </span>
  );
  if (!onPress) {
    return (
      <span tabIndex={-1} {...cellOf(row, gap)} title={label} aria-label={`${label}. ${room}`} role="img" className={cn(face, "rounded-md focus-ring")}>
        {words}
      </span>
    );
  }
  return (
    <button
      type="button"
      tabIndex={-1}
      {...cellOf(row, gap)}
      title={label}
      aria-label={`${label}. ${room}. ${t("addHere")}`}
      onPointerMove={(event) => (event.pointerType === "mouse" ? setGhost(slotAt(event)) : undefined)}
      onPointerLeave={() => setGhost(null)}
      onFocus={(event) => (event.currentTarget.matches(":focus-visible") ? setGhost(slotInGap(gap, length, null)) : undefined)}
      onBlur={() => setGhost(null)}
      // `detail` is 0 when a key pressed it: then there is no place under a pointer.
      onClick={(event) => onPress(event.detail === 0 ? slotInGap(gap, length, null) : slotAt(event))}
      className={cn(face, "group cursor-pointer rounded-md focus-ring")}
    >
      <span className={cn("contents", ghost && "invisible")}>
        <Plus aria-hidden className="size-3.5 shrink-0 text-text-muted" />
        {words}
      </span>
      {ghost ? (
        <span
          aria-hidden
          className="@container/ghost pointer-events-none absolute inset-y-px flex items-center justify-center rounded-md border border-brand bg-brand/10 text-brand"
          style={across(ghost, span)}
        >
          <Plus className="size-3.5 shrink-0" />
          <span className="ms-1 hidden min-w-0 font-medium text-pretty tabular-nums @[4.5rem]/ghost:block">{text.range(ghost)}</span>
        </span>
      ) : null}
    </button>
  );
}
