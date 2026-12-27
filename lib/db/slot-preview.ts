import type { Prisma, PrismaClient } from "@prisma/client";

import { effectiveRoomIds } from "../rooms.ts";
import { dateKey, findSessionConflicts, type ScheduleConflict } from "../scheduling.ts";
import { hoursConflicts } from "./branch-hours.ts";
import { loadSessionOccupancy } from "./slot-conflicts.ts";

type Db = PrismaClient | Prisma.TransactionClient;

export type MovedSession = {
  id: string;
  classGroupId: string | null;
  teacherId: string;
  date: Date;
  startTime: string;
  endTime: string;
  roomId: string | null;
  extraRooms: { roomId: string }[];
};

/**
 * What one session would clash with at a new day, time or room set — read-only,
 * for the branch's live check (Reschedule, Change hours, Edit rooms) and, since
 * BUG2, a workspace's. Itself and its own class never count. Without `rooms` it
 * keeps its own.
 */
export async function previewSessionMove(
  db: Db,
  centerId: string,
  session: MovedSession,
  to: { date: Date; startTime: string; endTime: string; rooms?: { roomId: string | null; extraRoomIds: string[] } },
  locale: string,
): Promise<ScheduleConflict[]> {
  const { date, startTime, endTime } = to;
  const rooms = to.rooms ?? { roomId: session.roomId, extraRoomIds: session.extraRooms.map((extra) => extra.roomId) };
  // AA14 (U2): a new day or time outside the opening hours; not a change of rooms alone.
  const moved = dateKey(date) !== dateKey(session.date) || startTime !== session.startTime || endTime !== session.endTime;
  const [existing, outside] = await Promise.all([
    loadSessionOccupancy(db, centerId, locale, date, date),
    moved ? hoursConflicts(db, centerId, [{ date, startTime, endTime }]) : [],
  ]);
  const clashes = findSessionConflicts(
    {
      classGroupId: session.classGroupId,
      excludeSessionId: session.id,
      teacherId: session.teacherId,
      roomId: rooms.roomId,
      roomIds: effectiveRoomIds(rooms.roomId, rooms.extraRoomIds),
      date,
      startTime,
      endTime,
    },
    existing,
  ).map((conflict) => ({ ...conflict, date: dateKey(date) }));
  return [...outside, ...clashes];
}
