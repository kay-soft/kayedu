import type { Prisma, PrismaClient } from "@prisma/client";

// Relative imports on purpose — `npm run check:schedule` runs this module
// directly, outside the Next.js runtime.
import { hoursOn } from "../branch-hours.ts";
import { CATALOG_OVERRIDE_SELECT } from "../catalog.ts";
import { PERSON_NAME_SELECT, displayName, localDisplayName } from "../person-name.ts";
import { classSeatLimit, effectiveCapacity, effectiveRoomIds } from "../rooms.ts";
import {
  scheduleDays,
  type ScheduleDay,
  type ScheduleRequest,
  type ScheduleSession,
  type ScheduleWeek,
} from "../schedule-week.ts";
import { dateKey, dayMarker, generateOccurrenceDates, isValidTimeRange, zonedClock } from "../scheduling.ts";
import { classDisplayName, sessionDisplayName, sessionKind, sessionLabelSelect } from "../session-label.ts";
import { isOptionalSession } from "../session-kinds.ts";
import { sessionSeatsUsed } from "../capacity.ts";
import { readClassRequest, readSessionRequest } from "../teacher-requests.ts";
import { loadBranchHours } from "./branch-hours.ts";
import { livePauseWhere, pausedUntilFrom } from "./branch-pauses.ts";
import { ROOM_SET_SELECT, classRoomSetFrom, loadRoomLinks } from "./room-sets.ts";
import { revisionSeatsOf } from "./session-bookings.ts";
import { seatUsageOfSessions } from "./session-seats.ts";
import { deriveSessionDisplayStatus } from "./sessions.ts";
import { NOT_MOVED_SESSION, OPEN_CLASS_SESSION, loadSessionOccupancy } from "./slot-conflicts.ts";
import { scopedWhere } from "./tenant-scope.ts";

/**
 * BUG10 (D-BUG10) — **the nine days of one branch, read once.** The page shows
 * every day, every room and every free time from this one answer, and changes
 * day without asking again.
 *
 * - **What takes a room is `loadSessionOccupancy`** and nothing else: the read
 *   the New session check and BUG2's busy rooms make. A session listed there
 *   `holds` its rooms with exactly the times and rooms of that row; the second
 *   read below only says what a session is called and how full it is.
 * - **A fixed number of questions** (D-BUG10-7), whatever the number of days,
 *   rooms, sessions or requests: 17, and 23 for who answers requests (the
 *   requests and their names). They go out in two rounds, side by side.
 *   `check:schedule` counts them.
 * - Every read is `centerId`-scoped (rule 1) and none starts before `floor`, the
 *   branch's data window (rule 9). No student, phone or amount is read.
 */

type Db = PrismaClient;

/** Requests read for the dashed blocks: a bound a flood cannot pass (SEC-25). */
const REQUESTS_READ = 100;

export async function loadScheduleWeek(
  db: Db,
  centerId: string,
  options: {
    timeZone: string;
    locale: string;
    now: Date;
    /** The oldest day this reader may see (`visibilityWindowFloor`); null = no limit. */
    floor: Date | null;
    /** Whoever answers requests sees the waiting ones; for anyone else they are not read. */
    requests: boolean;
  },
): Promise<ScheduleWeek> {
  const { timeZone, locale, now } = options;
  const clock = zonedClock(now, timeZone);
  const days = scheduleDays(clock.dayKey, options.floor ? dateKey(options.floor) : null);
  const [first, last] = [days[0]!, days.at(-1)!];
  const range = { gte: dayMarker(first), lte: dayMarker(last) };

  const [rooms, links, book, holidays, pauses, occupied, rows, memberships, waiting] = await Promise.all([
    db.room.findMany({
      where: scopedWhere(centerId),
      select: { id: true, name: true, capacity: true, active: true },
      orderBy: [{ name: "asc" }, { id: "asc" }],
    }),
    loadRoomLinks(db, centerId),
    loadBranchHours(db, centerId, { from: first, to: last }),
    db.holiday.findMany({ where: scopedWhere(centerId, { date: range }), select: { date: true, name: true } }),
    db.branchPause.findMany({ where: livePauseWhere(centerId, first), select: { startDate: true, endDate: true } }),
    loadSessionOccupancy(db, centerId, locale, dayMarker(first), dayMarker(last)),
    db.session.findMany({
      where: scopedWhere(centerId, { date: range, ...NOT_MOVED_SESSION, ...OPEN_CLASS_SESSION }),
      select: sessionSelect(centerId),
      orderBy: [{ date: "asc" }, { startTime: "asc" }, { id: "asc" }],
    }),
    db.membership.findMany({
      where: scopedWhere(centerId, { role: "TEACHER" as const }),
      select: { userId: true, active: true, ...PERSON_NAME_SELECT, user: { select: PERSON_NAME_SELECT } },
    }),
    options.requests
      ? db.changeRequest.findMany({
          where: scopedWhere(centerId, { status: "PENDING" as const, type: { in: ["NEW_CLASS" as const, "NEW_SESSION" as const] } }),
          select: { id: true, type: true, payload: true, requestedBy: true },
          orderBy: [{ createdAt: "asc" }, { id: "asc" }],
          take: REQUESTS_READ,
        })
      : [],
  ]);

  const teacherName = new Map(memberships.map((row) => [row.userId, localDisplayName(row, row.user, locale)]));
  const holidayOn = new Map(holidays.map((row) => [dateKey(row.date), { name: row.name }]));
  const [seats, asked] = await Promise.all([
    seatUsageOfSessions(db, centerId, rows),
    options.requests
      ? waitingRequests(db, centerId, waiting, {
          locale,
          days: days.filter((day) => day >= clock.dayKey),
          holidays: new Set(holidayOn.keys()),
          roomIds: new Set(rooms.filter((room) => room.active).map((room) => room.id)),
          teacherName,
        })
      : new Map<string, ScheduleRequest[]>(),
  ]);

  const holds = new Map(occupied.flatMap((row) => (row.sessionId ? [[row.sessionId, row] as const] : [])));
  const sessionsOn = new Map<string, ScheduleSession[]>();
  const put = (day: string, session: ScheduleSession) => {
    const list = sessionsOn.get(day);
    if (list) list.push(session);
    else sessionsOn.set(day, [session]);
  };
  for (const row of rows) {
    const held = holds.get(row.id);
    holds.delete(row.id);
    const usage = seats.get(row.id);
    put(dateKey(row.date), {
      id: row.id,
      label: sessionDisplayName(locale, row),
      teacherId: row.teacherId,
      teacherName: teacherName.get(row.teacherId) ?? null,
      startTime: held?.startTime ?? row.startTime,
      endTime: held?.endTime ?? row.endTime,
      roomIds: [...(held?.roomIds ?? effectiveRoomIds(row.roomId, row.extraRooms.map((extra) => extra.roomId)))],
      kind: sessionKind(row),
      status: deriveSessionDisplayStatus(row, now, timeZone),
      holds: held !== undefined,
      seats: { taken: usage ? sessionSeatsUsed(usage) : 0, of: seatLimitOf(row) },
    });
  }
  // Saved between the two reads: it takes its room, so it is shown.
  for (const [id, row] of holds) {
    put(dateKey(row.date), {
      id,
      label: row.className,
      teacherId: row.teacherId,
      teacherName: teacherName.get(row.teacherId) ?? null,
      startTime: row.startTime,
      endTime: row.endTime,
      roomIds: [...(row.roomIds ?? [])],
      kind: "class",
      status: "SCHEDULED",
      holds: true,
      seats: { taken: 0, of: 0 },
    });
  }

  const pausedUntil = pausedUntilFrom(pauses, clock.dayKey);
  return {
    today: clock.dayKey,
    nowMinutes: clock.minutes,
    pausedUntil: pausedUntil ? dateKey(pausedUntil) : null,
    rooms,
    links,
    teachers: memberships
      .map((row) => ({ id: row.userId, name: teacherName.get(row.userId) ?? "", active: row.active }))
      .sort((a, b) => a.name.localeCompare(b.name, locale)),
    days: days.map(
      (day): ScheduleDay => ({
        day,
        hours: hoursOn(book, day),
        holiday: holidayOn.get(day) ?? null,
        paused: pausedUntilFrom(pauses, day) !== null,
        sessions: sessionsOn.get(day) ?? [],
        requests: asked.get(day) ?? [],
      }),
    ),
  };
}

function sessionSelect(centerId: string) {
  const label = sessionLabelSelect(centerId);
  return {
    ...label,
    id: true,
    date: true,
    startTime: true,
    endTime: true,
    status: true,
    rescheduledToId: true,
    closedAt: true,
    backdatedAt: true,
    timezone: true,
    kind: true,
    seatLimit: true,
    teacherId: true,
    roomId: true,
    room: { select: { capacity: true } },
    extraRooms: { select: { roomId: true, room: { select: { capacity: true } } } },
    classGroup: { select: { ...label.classGroup.select, ...ROOM_SET_SELECT } },
  } satisfies Prisma.SessionSelect;
}

type SessionRow = Prisma.SessionGetPayload<{ select: ReturnType<typeof sessionSelect> }>;

/** The seats of a session by the rule that books it: a revision's or an exam's own, its class's, or its rooms'. 0 = no limit. */
function seatLimitOf(row: SessionRow): number {
  if (isOptionalSession(row)) return revisionSeatsOf(row);
  if (row.classGroup) return classSeatLimit(classRoomSetFrom(row.classGroup).capacity, row.classGroup);
  return effectiveCapacity(row.room ? [row.room, ...row.extraRooms.map((extra) => extra.room)] : []);
}

const unique = (ids: readonly (string | null)[]) => [...new Set(ids.filter((id): id is string => Boolean(id)))];

/**
 * What teachers have asked for on these days, by day: a new session on its date,
 * a new class on each date its weekly rows give. In the room they would like, or
 * in none. Never busy: `loadSessionOccupancy` does not know them.
 */
async function waitingRequests(
  db: Db,
  centerId: string,
  waiting: readonly { id: string; type: string; payload: Prisma.JsonValue; requestedBy: string }[],
  context: {
    locale: string;
    days: string[];
    holidays: ReadonlySet<string>;
    roomIds: ReadonlySet<string>;
    teacherName: ReadonlyMap<string, string>;
  },
): Promise<Map<string, ScheduleRequest[]>> {
  const { locale, days, roomIds } = context;
  const read = waiting.map((request) =>
    request.type === "NEW_CLASS"
      ? { request, type: "class" as const, details: readClassRequest(request.payload) }
      : { request, type: "session" as const, details: readSessionRequest(request.payload) },
  );
  const catalog = {
    id: true,
    nameAr: true,
    nameEn: true,
    selections: { where: { centerId }, select: CATALOG_OVERRIDE_SELECT, take: 1 },
  } as const;
  const byId = (ids: string[]) => ({ where: { id: { in: ids } }, select: catalog });
  const [classes, subjects, grades, systems, people] = await Promise.all([
    db.classGroup.findMany({
      where: scopedWhere(centerId, { id: { in: unique(read.map((row) => (row.type === "session" ? row.details.classGroupId : null))) } }),
      select: { id: true, ...sessionLabelSelect(centerId).classGroup.select },
    }),
    db.catalogSubject.findMany(byId(unique(read.map((row) => row.details.subjectId)))),
    db.catalogGrade.findMany(byId(unique(read.map((row) => row.details.gradeId)))),
    db.catalogEducationSystem.findMany(byId(unique(read.map((row) => row.details.educationSystemId)))),
    // Somebody who asked and is not a member here yet has only their account's name.
    db.user.findMany({
      where: { id: { in: unique(read.map((row) => row.request.requestedBy)).filter((id) => !context.teacherName.has(id)) } },
      select: { id: true, ...PERSON_NAME_SELECT },
    }),
  ]);
  const classOf = new Map(classes.map((row) => [row.id, row]));
  const subjectOf = new Map(subjects.map((row) => [row.id, row]));
  const gradeOf = new Map(grades.map((row) => [row.id, row]));
  const systemOf = new Map(systems.map((row) => [row.id, row]));
  const personOf = new Map(people.map((row) => [row.id, row]));

  const found = new Map<string, ScheduleRequest[]>();
  const put = (day: string, request: ScheduleRequest) => {
    if (!days.includes(day) || !isValidTimeRange(request.startTime, request.endTime)) return;
    found.set(day, [...(found.get(day) ?? []), request]);
  };
  for (const { request, type, details } of read) {
    const named = {
      subject: subjectOf.get(details.subjectId ?? "") ?? null,
      grade: gradeOf.get(details.gradeId ?? "") ?? null,
      educationSystem: systemOf.get(details.educationSystemId ?? "") ?? null,
    };
    const wished = effectiveRoomIds(details.preferredRoomId, details.preferredExtraRoomIds);
    const base = {
      type,
      teacherId: request.requestedBy,
      teacherName: context.teacherName.get(request.requestedBy) ?? (displayName(personOf.get(request.requestedBy), locale) || null),
      // A room of another branch, or one switched off since, is no room here.
      roomIds: wished.every((id) => roomIds.has(id)) ? wished : [],
    };
    if (type === "session") {
      const classGroup = classOf.get(details.classGroupId ?? "");
      const label = classGroup ? classDisplayName(locale, classGroup) : sessionDisplayName(locale, { title: details.title, ...named });
      put(details.date, { ...base, key: request.id, label, startTime: details.startTime, endTime: details.endTime });
      continue;
    }
    const from = [details.startDate, days[0]!].filter((day): day is string => Boolean(day)).sort().at(-1)!;
    const to = [details.endDate, days.at(-1)!].filter((day): day is string => Boolean(day)).sort()[0]!;
    if (from > to) continue;
    for (const [index, slot] of details.slots.entries()) {
      for (const date of generateOccurrenceDates(slot, dayMarker(from), dayMarker(to), context.holidays)) {
        const day = dateKey(date);
        put(day, {
          ...base,
          key: `${request.id}|${index}`,
          label: classDisplayName(locale, named),
          startTime: slot.startTime,
          endTime: slot.endTime,
        });
      }
    }
  }
  return found;
}
