import type { PrismaClient } from "@prisma/client";

// Relative imports on purpose — `npm run check:approvals` calls this module
// directly, outside the Next.js runtime.
import { hoursOn, sharedHours, type DayHours } from "../branch-hours.ts";
import { teacherConfirmDays } from "../request-offers.ts";
import { effectiveCapacity } from "../rooms.ts";
import { END_OF_DAY, isTaken, nextFreeStart, type TimeRange } from "../room-times.ts";
import {
  MAX_CLASS_PERIOD_DAYS,
  addDays,
  busyByWeekday,
  busyOnDate,
  dateKey,
  dayMarker,
  generateOccurrenceDates,
  isValidTimeRange,
  todayInTimezone,
  centreTimeZone,
  zonedClock,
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
 * AA14 (U3, D-AA14-11…14) — **which rooms are free**, for whoever fills in a
 * session or a class: the branch's active rooms (and the pairs it can join)
 * with their seats, each free or busy at the times typed; the times the chosen
 * room is busy; the branch's opening hours for that day. A teacher's request
 * asks it, and since BUG2 (note 2, D-BUG2-2) so does every staff form that
 * picks a room, so both read one answer.
 *
 * - **A busy room says when it can hold this session** (`free`, BUG2): the
 *   first start that day, from the session's own on, with a free gap as long
 *   as it (`lib/room-times.ts`). A class answers for each weekly row that is
 *   busy, with a start free on all that row's dates.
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

/** When a busy room can hold it: the row it is about (a session has one) and the start; null = not free for the rest of the day. */
export type FreeAgain = { row: number; dayOfWeek: number; from: string | null };

/** One thing to pick in the Room field: a room, or a pair of linked rooms (the first is the primary). */
export type RoomChoice = {
  roomIds: string[];
  name: string;
  /** 0 = no limit set. */
  capacity: number;
  /** On how many of the proposal's dates it is taken; null while there is no complete time to check. */
  busy: { dates: number; of: number } | null;
  /** BUG2: one per row that is busy; empty while it is free or not checked. */
  free: FreeAgain[];
};

export type RoomAvailability = {
  rooms: RoomChoice[];
  /** BUG2: the chosen rooms as one set (any number of them), or null when none is chosen. */
  chosen: RoomChoice | null;
  /** BUG2: the branch's minutes since midnight when the session is today, for "in 2 h"; else null. */
  nowMinutes: number | null;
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
  options: {
    chosenRoomIds?: readonly string[];
    checkTimes: boolean;
    now?: Date;
    /** A teacher's request: only their own `ownSessionId` is left out of what is busy. */
    teacherUserId?: string;
    /**
     * BUG2: a staff form. What is being edited never counts as its own clash —
     * the session, and its class, exactly as the conflict check skips them —
     * and a chosen room the branch has since switched off is still checked.
     */
    staff?: { sessionId?: string | null; classGroupId?: string | null };
  },
): Promise<RoomAvailability> {
  const now = options.now ?? new Date();
  const [rooms, links, settings] = await Promise.all([
    db.room.findMany({
      where: scopedWhere(centerId, options.staff ? { OR: [{ active: true }, { id: { in: [...(options.chosenRoomIds ?? [])] } }] } : { active: true }),
      select: { id: true, name: true, capacity: true },
      orderBy: [{ name: "asc" }, { id: "asc" }],
    }),
    loadRoomLinks(db, centerId),
    db.centerSettings.findFirst({ where: scopedWhere(centerId), select: { timezone: true, teacherConfirmDays: true } }),
  ]);
  const timeZone = centreTimeZone(settings);
  const today = todayInTimezone(timeZone, now);
  const wanted = await wantedDates(db, centerId, request, today);

  let occupied: ExistingSession[] = [];
  if (options.checkTimes && wanted) {
    const { staff, teacherUserId } = options;
    const own = staff
      ? (staff.sessionId ?? null)
      : teacherUserId && request?.kind === "session" && request.ownSessionId
        ? await ownSession(db, centerId, request.ownSessionId, teacherUserId)
        : null;
    const ownClass = staff?.classGroupId ?? null;
    occupied = (await loadSessionOccupancy(db, centerId, "en", wanted.from, wanted.to)).filter(
      (session) => session.sessionId !== own && (ownClass === null || session.classGroupId !== ownClass),
    );
  }

  const complete = wanted?.slots.filter((slot) => isValidTimeRange(slot.startTime, slot.endTime)) ?? [];
  const checked = options.checkTimes && complete.length > 0 && complete.length === wanted?.slots.length;
  const of = new Set(complete.map((slot) => slot.day)).size;
  const clock = zonedClock(now, timeZone);
  const nowMinutes = request?.kind === "session" && wanted?.slots[0]?.day === clock.dayKey ? clock.minutes : null;

  // Every room's bookings on each day, once: a set of rooms is taken when any of them is.
  const bookings = new Map<string, Map<string, TimeRange[]>>();
  if (checked) {
    for (const session of occupied) {
      const day = dateKey(session.date);
      const taken = bookings.get(day) ?? new Map<string, TimeRange[]>();
      bookings.set(day, taken);
      for (const roomId of session.roomIds ?? []) {
        const list = taken.get(roomId);
        if (list) list.push(session);
        else taken.set(roomId, [session]);
      }
    }
  }
  /** The proposal's rows: a session has one, on one day; a class one for each weekly slot. */
  const rows = checked
    ? [...new Set(complete.map((slot) => slot.row))].map((row) => ({ row, slots: complete.filter((slot) => slot.row === row) }))
    : [];
  const byId = new Map(rooms.map((room) => [room.id, room]));
  const choice = (ids: string[]): RoomChoice => {
    const set = ids.map((id) => byId.get(id)!);
    const busyDays = new Set<string>();
    const free: FreeAgain[] = [];
    for (const { row, slots } of rows) {
      const taken = slots.map((slot) => ids.flatMap((id) => bookings.get(slot.day)?.get(id) ?? []));
      const clashes = slots.filter((slot, index) => isTaken(slot, taken[index]!));
      if (clashes.length === 0) continue;
      for (const slot of clashes) busyDays.add(slot.day);
      const open = slots.flatMap((slot) => (slot.hours && !slot.hours.closed ? [slot.hours] : []));
      free.push({
        row,
        dayOfWeek: dayMarker(slots[0]!.day).getUTCDay(),
        from: nextFreeStart({
          slot: slots[0]!,
          taken: taken.flat(),
          opensAt: open.map((hours) => hours.opensAt ?? "00:00").sort().at(-1),
          closesAt: open.map((hours) => hours.closesAt ?? END_OF_DAY).sort()[0],
          nowMinutes,
        }),
      });
    }
    return {
      roomIds: ids,
      name: set.map((room) => room.name).join(" + "),
      capacity: effectiveCapacity(set),
      busy: checked ? { dates: busyDays.size, of } : null,
      free,
    };
  };
  const pairs = links
    .filter((link) => byId.has(link.roomAId) && byId.has(link.roomBId))
    // The larger room first: the one the pair is entered from.
    .map((link) =>
      byId.get(link.roomAId)!.capacity >= byId.get(link.roomBId)!.capacity ? [link.roomAId, link.roomBId] : [link.roomBId, link.roomAId],
    );

  const chosenIds = [...new Set(options.chosenRoomIds?.filter((id) => byId.has(id)))];
  const chosen = new Set(chosenIds);
  const inChosen: BusySession[] = occupied
    .filter((session) => chosen.size > 0 && session.roomIds?.some((id) => chosen.has(id)))
    .map((session) => ({ date: session.date, startTime: session.startTime, endTime: session.endTime, individual: false }));

  return {
    rooms: [...rooms.map((room) => choice([room.id])), ...pairs.map(choice).sort((a, b) => a.name.localeCompare(b.name))],
    chosen: chosenIds.length > 0 ? choice(chosenIds) : null,
    nowMinutes,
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
  /** The proposal's own dates and times (a class: every date its rows give from today, holidays left out), with that day's hours. */
  slots: { row: number; day: string; startTime: string; endTime: string; hours: DayHours | null }[];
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
      slots: [{ row: 0, day: request.date, startTime: request.startTime, endTime: request.endTime, hours: hoursOn(book, request.date) }],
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
      ? request.slots.flatMap((slot, row) =>
          datesOf(slot.dayOfWeek).map((day) => ({ row, day, startTime: slot.startTime, endTime: slot.endTime, hours: hoursOn(book, day) })),
        )
      : [],
    hours: null,
    hoursByDay: Array.from({ length: 7 }, (_, dayOfWeek) => sharedHours(datesOf(dayOfWeek).map((day) => hoursOn(book, day)))),
  };
}
