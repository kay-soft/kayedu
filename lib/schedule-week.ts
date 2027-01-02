import { outsideDay, shiftDay, type DayHours } from "./branch-hours.ts";
import { END_OF_DAY, freeRanges, movedEnd, timeOf, type TimeRange } from "./room-times.ts";
import { effectiveCapacity, linkedRoomIds, type RoomLinkPair } from "./rooms.ts";
import { parseTimeToMinutes } from "./scheduling.ts";
import type { SessionKind } from "./session-label.ts";

/**
 * BUG10 (D-BUG10) — **the branch's nine days: when is it free?** Pure: the read
 * is `lib/db/schedule-week.ts`, the page is `app/[locale]/(center)/schedule`.
 *
 * There is no second answer to "is this room free?" here. What takes a room is
 * `loadSessionOccupancy` (`holds` below), a free stretch is
 * `lib/room-times.ts`'s `freeRanges`, the hours are `lib/branch-hours.ts` — the
 * three things the New session form asks. So a gap this page calls free saves
 * with no room warning, and a busy time gives one.
 *
 * Times are the branch's wall clock, "HH:mm" and minutes since midnight. No day
 * here is ever a number of hours long, so the two days a year when Egypt moves
 * its clock need nothing special.
 */

/** Yesterday, today and the next seven days. */
export const DAYS_BACK = 1;
export const DAYS_AHEAD = 7;

/** A shorter gap is not worth a phone call: it is neither named nor offered. */
export const SHORTEST_GAP = 30;

/** What is drawn, and offered, on a day with no opening hours set. */
export const DEFAULT_HOURS = { opensAt: "08:00", closesAt: "22:00" } as const;

/** "How long?", in minutes: half an hour to four hours. */
export const SESSION_LENGTHS: readonly number[] = [30, 60, 90, 120, 150, 180, 210, 240];
export const DEFAULT_LENGTH = 120;

const DAY_MINUTES = 24 * 60;
const HOUR = 60;

export type ScheduleRoom = { id: string; name: string; /** 0 = no limit set. */ capacity: number; active: boolean };

export type ScheduleSession = {
  id: string;
  label: string;
  teacherId: string;
  teacherName: string | null;
  startTime: string;
  endTime: string;
  /** The whole room set, the primary first; empty = no room yet. */
  roomIds: string[];
  kind: SessionKind;
  status: "SCHEDULED" | "LIVE" | "COMPLETED" | "CANCELLED" | "RESCHEDULED";
  /** Whether it takes its rooms: `loadSessionOccupancy` lists it. A cancelled one never does. */
  holds: boolean;
  seats: { taken: number; /** 0 = no limit */ of: number };
};

/** A teacher's request nobody has answered. It never takes a room. */
export type ScheduleRequest = {
  key: string;
  type: "class" | "session";
  label: string;
  teacherId: string;
  teacherName: string | null;
  startTime: string;
  endTime: string;
  roomIds: string[];
};

export type ScheduleDay = {
  /** "YYYY-MM-DD" in the branch's calendar. */
  day: string;
  /** Null = the branch has set no hours for it. */
  hours: DayHours | null;
  holiday: { name: string | null } | null;
  paused: boolean;
  sessions: ScheduleSession[];
  requests: ScheduleRequest[];
};

export type ScheduleWeek = {
  /** The branch's today, and its minutes since midnight, when this was read. */
  today: string;
  nowMinutes: number;
  /** While KayEdu has paused the branch, New session is refused on every date. */
  pausedUntil: string | null;
  rooms: ScheduleRoom[];
  links: RoomLinkPair[];
  teachers: { id: string; name: string; active: boolean }[];
  days: ScheduleDay[];
};

/** The branch's clock as the page shows it: the day, and the minutes that have passed in it. */
export type ScheduleClock = Pick<ScheduleWeek, "today" | "nowMinutes" | "pausedUntil">;

/** The nine days, from the branch's today; none before `floor` (the data window, rule 9). */
export function scheduleDays(today: string, floor: string | null): string[] {
  const days: string[] = [];
  for (let offset = -DAYS_BACK; offset <= DAYS_AHEAD; offset++) {
    const day = shiftDay(today, offset);
    if (!floor || day >= floor) days.push(day);
  }
  return days;
}

/** What is printed for the wall: today and the next six days. Yesterday is on the screen only. */
export const sheetDays = (week: Pick<ScheduleWeek, "days" | "today">): ScheduleDay[] =>
  week.days.filter((day) => day.day >= week.today).slice(0, 7);

export const activeRooms = (rooms: readonly ScheduleRoom[]): ScheduleRoom[] => rooms.filter((room) => room.active);

const holding = (day: ScheduleDay): ScheduleSession[] => day.sessions.filter((session) => session.holds);

// ── The day's hours ─────────────────────────────────────────────────────────

export type DayState = "open" | "closed" | "holiday" | "paused";

/** Why nothing is offered on a day, in the order a person would say it. */
export function dayState(day: ScheduleDay): DayState {
  if (day.holiday) return "holiday";
  if (day.paused) return "paused";
  return day.hours?.closed ? "closed" : "open";
}

/**
 * The hours a session may be offered in, whatever the clock says; null on a day
 * that is not open. With no hours set the branch has no restriction, so the day
 * is 8 AM to 10 PM and reaches out to a session that needs more.
 */
export function openHours(day: ScheduleDay): { opensAt: string; closesAt: string } | null {
  if (dayState(day) !== "open") return null;
  if (day.hours) return { opensAt: day.hours.opensAt ?? "00:00", closesAt: day.hours.closesAt ?? END_OF_DAY };
  const taken = holding(day);
  return {
    opensAt: [DEFAULT_HOURS.opensAt, ...taken.map((row) => row.startTime)].sort()[0]!,
    closesAt: [DEFAULT_HOURS.closesAt, ...taken.map((row) => row.endTime)].sort().at(-1)!,
  };
}

export type Span = { from: number; to: number };

/** The hours a day is drawn over, in whole hours: its opening hours, and wider for anything outside them. */
export function daySpan(day: ScheduleDay, showing: { cancelled?: boolean; requests?: boolean } = {}): Span {
  const open = openHours(day);
  const drawn: TimeRange[] = [
    ...day.sessions.filter((row) => row.holds || showing.cancelled),
    ...(showing.requests ? day.requests : []),
  ];
  const edges = [
    ...(open ? [open.opensAt, open.closesAt] : []),
    ...drawn.flatMap((row) => [row.startTime, row.endTime]),
  ].map(parseTimeToMinutes);
  if (edges.length === 0) edges.push(parseTimeToMinutes(DEFAULT_HOURS.opensAt), parseTimeToMinutes(DEFAULT_HOURS.closesAt));
  return {
    from: Math.floor(Math.min(...edges) / HOUR) * HOUR,
    to: Math.min(DAY_MINUTES, Math.ceil(Math.max(...edges) / HOUR) * HOUR),
  };
}

/** One axis for every day of the week, so 5 PM is under 5 PM. A shut day with nothing on it does not stretch it. */
export function weekSpan(days: readonly ScheduleDay[]): Span {
  const drawn = days.filter((day) => dayState(day) === "open" || holding(day).length > 0);
  const spans = (drawn.length > 0 ? drawn : days).map((day) => daySpan(day));
  return { from: Math.min(...spans.map((span) => span.from)), to: Math.max(...spans.map((span) => span.to)) };
}

/** The whole hours to write under a span: every hour, every second or every third, so that at most `most` are written. */
export function hourMarks(span: Span, most: number): number[] {
  const hours = (span.to - span.from) / HOUR;
  const step = [1, 2, 3, 4, 6].find((size) => hours / size <= most) ?? 6;
  const marks: number[] = [];
  for (let hour = Math.ceil(span.from / HOUR / step) * step; hour * HOUR < span.to; hour += step) marks.push(hour);
  return marks;
}

/** Where a minute falls in a span, 0 to 100. */
export const place = (minute: number, span: Span): number =>
  Math.min(100, Math.max(0, ((minute - span.from) / (span.to - span.from)) * 100));

export const minuteOf = parseTimeToMinutes;

// ── Free ────────────────────────────────────────────────────────────────────

/** A day still to come, or what is left of today. */
export function isOver(day: Pick<ScheduleDay, "day">, clock: ScheduleClock): boolean {
  return day.day < clock.today;
}

/**
 * The free stretches of a room set on a day, `atLeast` minutes or longer: open,
 * not taken by a session of any of its rooms (nor of `teacherId`, at this
 * branch), and not gone already. None on a day that is not open, on a day that
 * is over, or while the branch is paused: New session would refuse them all.
 */
export function freeGaps(
  day: ScheduleDay,
  roomIds: readonly string[],
  clock: ScheduleClock,
  options: { atLeast?: number; teacherId?: string | null } = {},
): TimeRange[] {
  if (clock.pausedUntil || isOver(day, clock)) return [];
  return gapsOf(day, roomIds, { ...options, nowMinutes: day.day === clock.today ? clock.nowMinutes : null });
}

/** The gaps that were there before now: named, quiet, and never pressable. */
export function goneGaps(day: ScheduleDay, roomIds: readonly string[], clock: ScheduleClock): TimeRange[] {
  if (day.day > clock.today) return [];
  const all = gapsOf(day, roomIds, { nowMinutes: null });
  if (day.day < clock.today) return all;
  const ahead = freeGaps(day, roomIds, clock);
  return all.flatMap((gap) => {
    const left = ahead.find((range) => range.startTime >= gap.startTime && range.endTime <= gap.endTime);
    if (!left) return [gap];
    const gone = { startTime: gap.startTime, endTime: left.startTime };
    return parseTimeToMinutes(gone.endTime) - parseTimeToMinutes(gone.startTime) >= SHORTEST_GAP ? [gone] : [];
  });
}

function gapsOf(
  day: ScheduleDay,
  roomIds: readonly string[],
  options: { atLeast?: number; teacherId?: string | null; nowMinutes: number | null },
): TimeRange[] {
  const open = openHours(day);
  if (!open || roomIds.length === 0) return [];
  const taken = holding(day).filter(
    (row) => row.roomIds.some((id) => roomIds.includes(id)) || (Boolean(options.teacherId) && row.teacherId === options.teacherId),
  );
  return freeRanges({ ...open, taken, nowMinutes: options.nowMinutes, atLeast: options.atLeast ?? SHORTEST_GAP });
}

/** The session a pressed gap starts with: `length` long from the half hour pressed, always inside the gap. */
export function slotInGap(gap: TimeRange, length: number, pressedMinute: number | null): TimeRange {
  const from = parseTimeToMinutes(gap.startTime);
  const to = parseTimeToMinutes(gap.endTime);
  const size = Math.min(length, to - from);
  const pressed = pressedMinute === null ? from : Math.floor(pressedMinute / SHORTEST_GAP) * SHORTEST_GAP;
  const startTime = timeOf(Math.max(from, Math.min(pressed, to - size)));
  return { startTime, endTime: movedEnd({ startTime: timeOf(from), endTime: timeOf(from + size) }, startTime) };
}

// ── How busy ────────────────────────────────────────────────────────────────

/** A stretch of a day through which the same rooms are free. */
export type BusyPart = Span & {
  /** False outside the opening hours: a session is there, nothing is offered. */
  open: boolean;
  freeRoomIds: string[];
  /** How many of the branch's rooms are taken. */
  taken: number;
};

/** The day cut wherever a session starts or ends. Outside the hours only what is taken is a part. */
export function busyParts(day: ScheduleDay, rooms: readonly ScheduleRoom[]): BusyPart[] {
  const active = activeRooms(rooms);
  const open = openHours(day);
  const opens = open ? parseTimeToMinutes(open.opensAt) : null;
  const closes = open ? parseTimeToMinutes(open.closesAt) : null;
  const rows = holding(day).map((row) => ({
    from: parseTimeToMinutes(row.startTime),
    to: parseTimeToMinutes(row.endTime),
    roomIds: row.roomIds,
  }));
  const cuts = [...new Set([...(opens === null ? [] : [opens, closes!]), ...rows.flatMap((row) => [row.from, row.to])])].sort((a, b) => a - b);
  const parts: BusyPart[] = [];
  for (const [index, from] of cuts.entries()) {
    const to = cuts[index + 1];
    if (to === undefined) break;
    const busy = new Set(rows.filter((row) => row.from < to && row.to > from).flatMap((row) => row.roomIds));
    const freeRoomIds = active.filter((room) => !busy.has(room.id)).map((room) => room.id);
    const taken = active.length - freeRoomIds.length;
    const isOpen = opens !== null && from >= opens && to <= closes!;
    if (!isOpen && taken === 0) continue;
    const last = parts.at(-1);
    if (last && last.to === from && last.open === isOpen && last.freeRoomIds.join() === freeRoomIds.join()) last.to = to;
    else parts.push({ from, to, open: isOpen, freeRoomIds, taken });
  }
  return parts;
}

/** The strength of a part's colour: 0 empty, 1 to 3 fuller, 4 no room left. */
export function busyLevel(part: Pick<BusyPart, "freeRoomIds" | "taken">): 0 | 1 | 2 | 3 | 4 {
  const of = part.freeRoomIds.length + part.taken;
  if (part.taken === 0) return 0;
  if (part.freeRoomIds.length === 0) return 4;
  const share = part.taken / of;
  return share <= 1 / 3 ? 1 : share <= 2 / 3 ? 2 : 3;
}

/** The one line beside a day's bar: what is left of it, in words. */
export type DaySummary =
  | { kind: "holiday"; name: string | null }
  | { kind: "paused" }
  | { kind: "closed" }
  /** The day is over, or the branch has closed for today. */
  | { kind: "over" }
  | { kind: "allFree"; rooms: number }
  /** Every room is taken for a while: the first stretch, and how many there are. */
  | { kind: "full"; startTime: string; endTime: string; times: number; allDay: boolean }
  /** At the busiest moment this many rooms are still free. */
  | { kind: "atLeast"; free: number; rooms: number };

export function daySummary(day: ScheduleDay, rooms: readonly ScheduleRoom[], clock: ScheduleClock): DaySummary {
  const state = dayState(day);
  if (state === "holiday") return { kind: "holiday", name: day.holiday!.name };
  if (state !== "open") return { kind: state };
  const from = day.day < clock.today ? DAY_MINUTES : day.day === clock.today ? clock.nowMinutes : 0;
  const parts = busyParts(day, rooms).filter((part) => part.open && part.to > from);
  if (parts.length === 0) return { kind: "over" };
  const count = activeRooms(rooms).length;
  const full: Span[] = [];
  for (const part of parts) {
    if (part.freeRoomIds.length > 0) continue;
    const last = full.at(-1);
    if (last && last.to === part.from) last.to = part.to;
    else full.push({ from: part.from, to: part.to });
  }
  if (full.length > 0) {
    return {
      kind: "full",
      startTime: timeOf(full[0]!.from),
      endTime: timeOf(full[0]!.to),
      times: full.length,
      allDay: parts.every((part) => part.freeRoomIds.length === 0),
    };
  }
  const free = Math.min(...parts.map((part) => part.freeRoomIds.length));
  return free === count ? { kind: "allFree", rooms: count } : { kind: "atLeast", free, rooms: count };
}

/** How many sessions take place that day: a cancelled one does not. */
export const sessionCount = (day: ScheduleDay): number => holding(day).length;

// ── The chosen day ──────────────────────────────────────────────────────────

/** One lane of the grid: a room, or the sessions that have none yet. */
export type Lane = { id: string | null; room: ScheduleRoom | null };

/**
 * A lane for every active room; for a room the branch has switched off only
 * while something is still in it that day; and "No room yet" when it is needed.
 */
export function dayLanes(
  day: ScheduleDay,
  rooms: readonly ScheduleRoom[],
  showing: { cancelled: boolean; requests: boolean; roomId?: string | null },
): Lane[] {
  const drawn = [...day.sessions.filter((row) => row.holds || showing.cancelled), ...(showing.requests ? day.requests : [])];
  const known = new Set(rooms.map((room) => room.id));
  const lanes: Lane[] = rooms
    .filter((room) => room.active || drawn.some((row) => row.roomIds.includes(room.id)))
    .map((room) => ({ id: room.id, room }));
  if (drawn.some((row) => !row.roomIds.some((id) => known.has(id)))) lanes.push({ id: null, room: null });
  return showing.roomId ? lanes.filter((lane) => lane.id === showing.roomId) : lanes;
}

/** Whether something is drawn in a lane. */
export function inLane(row: { roomIds: readonly string[] }, lane: Lane, rooms: readonly ScheduleRoom[]): boolean {
  return lane.id === null ? !row.roomIds.some((id) => rooms.some((room) => room.id === id)) : row.roomIds.includes(lane.id);
}

/** Which row of its lane each block takes, so two at the same time are both readable. */
export function stackRows(items: readonly TimeRange[]): number[] {
  const order = items.map((_, index) => index).sort((a, b) => items[a]!.startTime.localeCompare(items[b]!.startTime));
  const ends: string[] = [];
  const rows = items.map(() => 0);
  for (const index of order) {
    const item = items[index]!;
    const free = ends.findIndex((end) => end <= item.startTime);
    const row = free === -1 ? ends.length : free;
    ends[row] = item.endTime;
    rows[index] = row;
  }
  return rows;
}

/** A free stretch and every room (or joined rooms) that has exactly it. */
export type FreeTime = TimeRange & { sets: RoomSet[] };

function groupTimes(entries: readonly (TimeRange & { set: RoomSet })[]): FreeTime[] {
  const times = new Map<string, FreeTime>();
  for (const { startTime, endTime, set } of entries) {
    const key = `${startTime}|${endTime}`;
    const time = times.get(key);
    if (time) time.sets.push(set);
    else times.set(key, { startTime, endTime, sets: [set] });
  }
  return [...times.values()].sort((a, b) => a.startTime.localeCompare(b.startTime) || b.endTime.localeCompare(a.endTime));
}

/** A day's gaps room by room, for the phone's list: one line for the rooms free at the same time. */
export function dayFreeTimes(
  day: ScheduleDay,
  rooms: readonly ScheduleRoom[],
  clock: ScheduleClock,
  roomId: string | null = null,
): FreeTime[] {
  return groupTimes(
    activeRooms(rooms)
      .filter((room) => !roomId || room.id === roomId)
      .flatMap((room) => freeGaps(day, [room.id], clock).map((gap) => ({ ...gap, set: { roomIds: [room.id], capacity: room.capacity } }))),
  );
}

// ── Things to look at ───────────────────────────────────────────────────────

export type LookAt = { key: string; sessions: ScheduleSession[] } & (
  | { kind: "room"; roomIds: string[]; startTime: string; endTime: string }
  | { kind: "teacher"; startTime: string; endTime: string }
  | { kind: "noRoom" }
  | { kind: "hours"; hours: DayHours }
);

/** Sessions that run into one another, together: three at 6 PM are one thing to look at, not three pairs. */
function overlaps(rows: readonly ScheduleSession[]): (TimeRange & { sessions: ScheduleSession[] })[] {
  const found: (TimeRange & { sessions: ScheduleSession[] })[] = [];
  let open: (TimeRange & { sessions: ScheduleSession[] }) | null = null;
  let until = "";
  for (const row of [...rows].sort((a, b) => a.startTime.localeCompare(b.startTime))) {
    if (!open || row.startTime >= until) {
      open = { sessions: [row], startTime: "", endTime: "" };
      found.push(open);
      until = row.endTime;
      continue;
    }
    // From the first moment two are on until the last one.
    const end = row.endTime < until ? row.endTime : until;
    open.sessions.push(row);
    open.startTime ||= row.startTime;
    if (end > open.endTime) open.endTime = end;
    if (row.endTime > until) until = row.endTime;
  }
  return found.filter((group) => group.sessions.length > 1);
}

/** Doubles, a missing room, a session outside the hours — while there is still time to put it right. */
export function thingsToLookAt(day: ScheduleDay): LookAt[] {
  const rows = holding(day).sort((a, b) => a.startTime.localeCompare(b.startTime));
  const ahead = (row: ScheduleSession) => row.status !== "COMPLETED";
  const doubles = (kept: ScheduleSession[]) => overlaps(kept).filter((group) => group.sessions.some(ahead));
  const keyOf = (group: { sessions: ScheduleSession[] }) => group.sessions.map((row) => row.id).join("|");

  const rooms = new Map<string, LookAt & { kind: "room" }>();
  for (const roomId of new Set(rows.flatMap((row) => row.roomIds))) {
    for (const group of doubles(rows.filter((row) => row.roomIds.includes(roomId)))) {
      const same = rooms.get(keyOf(group));
      // Two sessions that share two rooms are one thing.
      if (same) same.roomIds.push(roomId);
      else rooms.set(keyOf(group), { kind: "room", key: `room|${keyOf(group)}`, roomIds: [roomId], ...group });
    }
  }
  const found: LookAt[] = [...rooms.values()];
  for (const teacherId of new Set(rows.map((row) => row.teacherId))) {
    for (const group of doubles(rows.filter((row) => row.teacherId === teacherId))) {
      found.push({ kind: "teacher", key: `teacher|${keyOf(group)}`, ...group });
    }
  }
  for (const row of rows.filter(ahead)) {
    if (row.roomIds.length === 0) found.push({ kind: "noRoom", key: `noRoom|${row.id}`, sessions: [row] });
    const hours = outsideDay(day.hours, row.startTime, row.endTime);
    if (hours) found.push({ kind: "hours", key: `hours|${row.id}`, sessions: [row], hours });
  }
  return found;
}

// ── Find a free time ────────────────────────────────────────────────────────

/** One room, or rooms the branch can join, the primary first. */
export type RoomSet = { roomIds: string[]; /** 0 = no limit */ capacity: number };

const seatsOf = (set: Pick<RoomSet, "capacity">) => (set.capacity > 0 ? set.capacity : Number.POSITIVE_INFINITY);

/**
 * The rooms to look in for `students` (null = any number): every room that
 * holds them, and — only from rooms too small on their own — linked rooms as
 * one bigger room. A pair where a pair is enough; else a room with as many of
 * its linked rooms as it takes. The smallest that fits comes first.
 */
export function roomsFor(rooms: readonly ScheduleRoom[], links: readonly RoomLinkPair[], students: number | null): RoomSet[] {
  const active = activeRooms(rooms);
  const single = (room: ScheduleRoom): RoomSet => ({ roomIds: [room.id], capacity: room.capacity });
  if (students === null) return active.map(single);
  const fits = active.filter((room) => seatsOf(room) >= students);
  const small = active.filter((room) => seatsOf(room) < students);
  const joined = new Map<string, RoomSet>();
  for (const primary of [...small].sort((a, b) => b.capacity - a.capacity)) {
    const linked = linkedRoomIds(primary.id, links);
    const beside = small.filter((room) => linked.has(room.id)).sort((a, b) => b.capacity - a.capacity);
    const add = (extras: ScheduleRoom[]) => {
      const set = [primary, ...extras];
      const key = set.map((room) => room.id).sort().join();
      if (!joined.has(key)) joined.set(key, { roomIds: set.map((room) => room.id), capacity: effectiveCapacity(set) });
    };
    const pairs = beside.filter((room) => primary.capacity + room.capacity >= students);
    if (pairs.length > 0) {
      for (const room of pairs) add([room]);
      continue;
    }
    const extras: ScheduleRoom[] = [];
    let seats = primary.capacity;
    for (const room of beside) {
      if (seats >= students) break;
      extras.push(room);
      seats += room.capacity;
    }
    if (extras.length > 0 && seats >= students) add(extras);
  }
  return [...fits.map(single), ...joined.values()].sort((a, b) => a.roomIds.length - b.roomIds.length || seatsOf(a) - seatsOf(b));
}

export type FreeTimeQuestion = { minutes: number; students: number | null; teacherId: string | null };

export type FreeDay = { day: string; times: FreeTime[] };

/** The next free times in the days shown, by day; a day with none is left out. */
export function findFreeTimes(week: ScheduleWeek, clock: ScheduleClock, question: FreeTimeQuestion): FreeDay[] {
  const sets = roomsFor(week.rooms, week.links, question.students);
  return week.days.flatMap((day) => {
    const times = groupTimes(
      sets.flatMap((set) =>
        freeGaps(day, set.roomIds, clock, { atLeast: question.minutes, teacherId: question.teacherId }).map((gap) => ({ ...gap, set })),
      ),
    );
    return times.length > 0 ? [{ day: day.day, times }] : [];
  });
}

/** How long a stretch is, in minutes; the last minute of the day is the end of it. */
export const minutesOf = (slot: TimeRange): number =>
  (slot.endTime === END_OF_DAY ? DAY_MINUTES : parseTimeToMinutes(slot.endTime)) - parseTimeToMinutes(slot.startTime);

export const DAY_PARTS = ["morning", "afternoon", "evening"] as const;
export type DayPart = (typeof DAY_PARTS)[number];
/** Noon and five in the afternoon. */
const PART_HOURS: Record<DayPart, TimeRange> = {
  morning: { startTime: "00:00", endTime: "12:00" },
  afternoon: { startTime: "12:00", endTime: "17:00" },
  evening: { startTime: "17:00", endTime: END_OF_DAY },
};

/**
 * UP2 (D-UP2-6): the same free times, seen through a part of the day and one
 * room. A stretch is cut to the part asked for and kept while the session still
 * fits in it, so "evening" on a room free from 2 PM is offered from 5 PM. It
 * only takes away: what is free is `freeGaps`' answer.
 */
export function narrowFreeDays(
  days: readonly FreeDay[],
  { minutes, part, roomId }: { minutes: number; part: DayPart | null; roomId: string | null },
): FreeDay[] {
  const within = part ? PART_HOURS[part] : null;
  return days.flatMap(({ day, times }) => {
    const kept = groupTimes(
      times.flatMap(({ sets, startTime, endTime }) => {
        const slot = within
          ? { startTime: startTime > within.startTime ? startTime : within.startTime, endTime: endTime < within.endTime ? endTime : within.endTime }
          : { startTime, endTime };
        if (slot.startTime >= slot.endTime || minutesOf(slot) < minutes) return [];
        return sets.filter((set) => roomId === null || set.roomIds.includes(roomId)).map((set) => ({ ...slot, set }));
      }),
    );
    return kept.length > 0 ? [{ day, times: kept }] : [];
  });
}

/** One line of the text to send: a time, and the most seats free all through it (null = no limit set). */
export type FreeLine = TimeRange & { seats: number | null };

/**
 * A day's free times for somebody outside: no room, and no line that another
 * line already says (a shorter time inside a longer one with as many seats).
 */
export function freeLines(times: readonly FreeTime[]): FreeLine[] {
  const lines = times.map((time) => ({
    startTime: time.startTime,
    endTime: time.endTime,
    most: Math.max(...time.sets.map(seatsOf)),
  }));
  return lines
    .filter(
      (line) =>
        !lines.some(
          (other) => other !== line && other.startTime <= line.startTime && other.endTime >= line.endTime && other.most >= line.most,
        ),
    )
    .map(({ most, ...line }) => ({ ...line, seats: Number.isFinite(most) ? most : null }));
}

/**
 * The message to send (D-BUG10-8): days, times and seats in plain lines, an empty
 * one between days, so it reads the same in WhatsApp, an SMS or an email. It is
 * given no room, class, teacher or student, so it can name none.
 */
export function freeTimesMessage(
  days: readonly FreeDay[],
  words: { title: string; day: (day: string) => string; line: (line: FreeLine) => string },
): string {
  return [words.title, ...days.map((day) => [words.day(day.day), ...freeLines(day.times).map(words.line)].join("\n"))].join("\n\n");
}
