import type { PrismaClient } from "@prisma/client";

// Relative imports on purpose — `npm run check:approvals` calls this module
// directly, outside the Next.js runtime.
import { hoursOn, sharedHours, type DayHours } from "../branch-hours.ts";
import { teacherConfirmDays } from "../request-offers.ts";
import { effectiveCapacity } from "../rooms.ts";
import {
  MAX_CLASS_PERIOD_DAYS,
  addDays,
  busyByWeekday,
  busyOnDate,
  dateKey,
  dayMarker,
  generateOccurrenceDates,
  isValidTimeRange,
  timeRangesOverlap,
  todayInTimezone,
  centreTimeZone,
  type BusyInterval,
  type BusySession,
  type ExistingSession,
  type WeeklySlotRow,
} from "../scheduling.ts";
import { loadBranchHours } from "./branch-hours.ts";
import { loadRoomLinks } from "./room-sets.ts";
import { loadSessionOccupancy } from "./slot-conflicts.ts";
import { scopedWhere } from "./tenant-scope.ts";

/**
 * AA14 (U3, D-AA14-11…14) — **what a teacher sees while they fill in a
 * request**: the branch's active rooms (and the pairs it can join) with their
 * seats, each free or busy at the times typed; the times the chosen room is
 * busy; the branch's opening hours for that day.
 *
 * - One source: `loadSessionOccupancy`, what the approver's own conflict check
 *   reads — so "free" here and "no conflict" there are the same answer.
 * - **Free or busy, and nothing else.** No class, teacher, student, count or
 *   session id leaves this module: only "busy on N of M dates" of the
 *   teacher's own proposal, and time windows of a room they picked.
 * - The caller has checked that this teacher may ask this branch, and counts
 *   the read against `roomAvailabilityPerUser` (`checkTimes: false` when it is
 *   spent: the rooms and hours without the marks).
 */

export type AvailabilityRequest =
  | { kind: "session"; date: string; startTime: string; endTime: string; /** The teacher's own session being moved. */ ownSessionId?: string | null }
  | { kind: "class"; slots: readonly WeeklySlotRow[]; startDate: string; endDate: string };

/** One thing to pick in the Room field: a room, or a pair of linked rooms (the first is the primary). */
export type RoomChoice = {
  roomIds: string[];
  name: string;
  /** 0 = no limit set. */
  capacity: number;
  /** On how many of the proposal's dates it is taken; null while there is no complete time to check. */
  busy: { dates: number; of: number } | null;
};

export type RoomAvailability = {
  rooms: RoomChoice[];
  /** The chosen room's taken times on the day (a session), or by weekday (a class). */
  taken: BusyInterval[];
  takenByDay: BusyInterval[][];
  /** The branch's hours on the day, or by weekday over the class's dates; null = none set. */
  hours: DayHours | null;
  hoursByDay: (DayHours | null)[];
  /** How long the teacher would have to confirm the branch's changes (U4). */
  confirmDays: number;
};

const DAY_KEY = /^\d{4}-\d{2}-\d{2}$/;

export async function roomAvailability(
  db: PrismaClient,
  centerId: string,
  request: AvailabilityRequest | null,
  options: { chosenRoomIds?: readonly string[]; teacherUserId: string; checkTimes: boolean; now?: Date },
): Promise<RoomAvailability> {
  const now = options.now ?? new Date();
  const [rooms, links, settings] = await Promise.all([
    db.room.findMany({
      where: scopedWhere(centerId, { active: true }),
      select: { id: true, name: true, capacity: true },
      orderBy: [{ name: "asc" }, { id: "asc" }],
    }),
    loadRoomLinks(db, centerId),
    db.centerSettings.findFirst({ where: scopedWhere(centerId), select: { timezone: true, teacherConfirmDays: true } }),
  ]);
  const today = todayInTimezone(centreTimeZone(settings), now);
  const wanted = await wantedDates(db, centerId, request, today);

  let occupied: ExistingSession[] = [];
  if (options.checkTimes && wanted) {
    const own = request?.kind === "session" && request.ownSessionId ? await ownSession(db, centerId, request.ownSessionId, options.teacherUserId) : null;
    occupied = (await loadSessionOccupancy(db, centerId, "en", wanted.from, wanted.to)).filter((session) => session.sessionId !== own);
  }

  const complete = wanted?.slots.filter((slot) => isValidTimeRange(slot.startTime, slot.endTime)) ?? [];
  const checked = options.checkTimes && complete.length > 0 && complete.length === wanted?.slots.length;
  const of = new Set(complete.map((slot) => slot.day)).size;
  // Each room's taken dates once; a pair is busy when either of its rooms is.
  const takenOn = new Map<string, Set<string>>();
  if (checked) {
    const byDay = new Map<string, ExistingSession[]>();
    for (const session of occupied) {
      const day = dateKey(session.date);
      byDay.set(day, [...(byDay.get(day) ?? []), session]);
    }
    for (const slot of complete) {
      for (const session of byDay.get(slot.day) ?? []) {
        if (!timeRangesOverlap(slot.startTime, slot.endTime, session.startTime, session.endTime)) continue;
        for (const roomId of session.roomIds ?? []) takenOn.set(roomId, (takenOn.get(roomId) ?? new Set()).add(slot.day));
      }
    }
  }
  const byId = new Map(rooms.map((room) => [room.id, room]));
  const choice = (ids: string[]): RoomChoice => {
    const set = ids.map((id) => byId.get(id)!);
    const dates = new Set(ids.flatMap((id) => [...(takenOn.get(id) ?? [])]));
    return {
      roomIds: ids,
      name: set.map((room) => room.name).join(" + "),
      capacity: effectiveCapacity(set),
      busy: checked ? { dates: dates.size, of } : null,
    };
  };
  const pairs = links
    .filter((link) => byId.has(link.roomAId) && byId.has(link.roomBId))
    // The larger room first: the one the pair is entered from.
    .map((link) =>
      byId.get(link.roomAId)!.capacity >= byId.get(link.roomBId)!.capacity ? [link.roomAId, link.roomBId] : [link.roomBId, link.roomAId],
    );

  const chosen = new Set(options.chosenRoomIds?.filter((id) => byId.has(id)));
  const inChosen: BusySession[] = occupied
    .filter((session) => chosen.size > 0 && session.roomIds?.some((id) => chosen.has(id)))
    .map((session) => ({ date: session.date, startTime: session.startTime, endTime: session.endTime, individual: false }));

  return {
    rooms: [...rooms.map((room) => choice([room.id])), ...pairs.map(choice).sort((a, b) => a.name.localeCompare(b.name))],
    taken: request?.kind === "session" ? busyOnDate(inChosen) : [],
    takenByDay: request?.kind === "class" ? busyByWeekday(inChosen) : [],
    hours: wanted?.hours ?? null,
    hoursByDay: wanted?.hoursByDay ?? [],
    confirmDays: teacherConfirmDays(settings),
  };
}

/** Only the teacher's own session is left out of what is busy — another's id changes nothing. */
async function ownSession(db: PrismaClient, centerId: string, sessionId: string, teacherUserId: string): Promise<string | null> {
  const row = await db.session.findFirst({ where: scopedWhere(centerId, { id: sessionId, teacherId: teacherUserId }), select: { id: true } });
  return row?.id ?? null;
}

type Wanted = {
  from: Date;
  to: Date;
  /** The proposal's own dates and times (a class: every date its rows give from today, holidays left out). */
  slots: { day: string; startTime: string; endTime: string }[];
  hours: DayHours | null;
  hoursByDay: (DayHours | null)[];
};

async function wantedDates(db: PrismaClient, centerId: string, request: AvailabilityRequest | null, today: Date): Promise<Wanted | null> {
  if (!request) return null;
  if (request.kind === "session") {
    if (!DAY_KEY.test(request.date)) return null;
    const date = dayMarker(request.date);
    const book = await loadBranchHours(db, centerId, { from: request.date, to: request.date });
    return {
      from: date,
      to: date,
      slots: [{ day: request.date, startTime: request.startTime, endTime: request.endTime }],
      hours: hoursOn(book, request.date),
      hoursByDay: [],
    };
  }

  const start = DAY_KEY.test(request.startDate) && dayMarker(request.startDate) > today ? dayMarker(request.startDate) : today;
  const cap = addDays(start, MAX_CLASS_PERIOD_DAYS);
  // No last day yet: one week shows every weekday's hours, and nothing is checked.
  const named = DAY_KEY.test(request.endDate);
  const end = named ? dayMarker(request.endDate) : addDays(start, 6);
  const to = end < cap ? end : cap;
  if (start > to) return null;
  const [book, holidays] = await Promise.all([
    loadBranchHours(db, centerId, { from: dateKey(start), to: dateKey(to) }),
    db.holiday.findMany({ where: scopedWhere(centerId, { date: { gte: start, lte: to } }), select: { date: true } }),
  ]);
  const holidayKeys = new Set(holidays.map((row) => dateKey(row.date)));
  const datesOf = (dayOfWeek: number) => generateOccurrenceDates({ dayOfWeek }, start, to, holidayKeys).map(dateKey);
  return {
    from: start,
    to,
    slots: named
      ? request.slots.flatMap((slot) => datesOf(slot.dayOfWeek).map((day) => ({ day, startTime: slot.startTime, endTime: slot.endTime })))
      : [],
    hours: null,
    hoursByDay: Array.from({ length: 7 }, (_, dayOfWeek) => sharedHours(datesOf(dayOfWeek).map((day) => hoursOn(book, day)))),
  };
}
