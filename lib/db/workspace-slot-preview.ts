import type { PrismaClient } from "@prisma/client";

// Relative imports on purpose — `npm run check:workspaces` calls this module
// directly, outside the Next.js runtime.
import {
  DEFAULT_TIMEZONE,
  classPeriodError,
  dayMarker,
  isValidTimeRange,
  todayInTimezone,
  weeklySlotsError,
  type ScheduleConflict,
  type SlotConflictInfo,
} from "../scheduling.ts";
import type { OwnOverlapState } from "../validation/own-schedule.ts";
import { previewClassSessions, previewManualSession, previewNewClassSessions } from "./class-sessions.ts";
import { ownScheduleOverlaps, type OwnScheduleWindow } from "./own-schedule.ts";
import { describeConflicts } from "./slot-conflicts.ts";
import { previewSessionMove } from "./slot-preview.ts";
import { scopedWhere } from "./tenant-scope.ts";
import { authorizeWrite, workspaceRoomId } from "./workspaces.ts";

/**
 * BUG2 (note 4) — a PERSONAL workspace's live check, so its forms ask again when
 * a day or a time changes, as a branch's do. **Read-only and advisory**: the
 * engine's own previews with the workspace's forced values (the owner as
 * teacher, the hidden room), and the owner's own sessions at their other places.
 * Authorised like the write it serves (`authorizeWrite`): anyone else, an
 * archived workspace or an expired premium reads nothing.
 */

type WeeklySlot = { dayOfWeek: number; startTime: string; endTime: string };

export type WorkspaceSlotQuestion =
  | { kind: "newClass"; slots: WeeklySlot[]; startDate: string; endDate: string }
  | { kind: "class"; classGroupId: string; startDate: string; endDate: string }
  | ({ kind: "slot"; classGroupId: string } & WeeklySlot)
  | { kind: "newSession"; classGroupId: string | null; date: string; startTime: string; endTime: string }
  | { kind: "session"; sessionId: string; date: string; startTime: string; endTime: string };

export type WorkspaceSlotAnswer = { conflicts: SlotConflictInfo[]; own: OwnOverlapState | null };

const MAX_SHOWN = 30;

export async function workspaceSlotPreview(
  db: PrismaClient,
  actorUserId: string,
  workspaceId: string,
  question: WorkspaceSlotQuestion,
  options: { locale: string; now?: Date },
): Promise<WorkspaceSlotAnswer | null> {
  const now = options.now ?? new Date();
  const { locale } = options;
  const isClass = question.kind === "newClass" || question.kind === "class" || question.kind === "slot";
  const gate = await authorizeWrite(db, actorUserId, workspaceId, isClass ? "workspace.classes.manage" : "workspace.sessions.manage", now);
  if (!gate.ok) return null;
  const { centerId } = gate.access;
  const today = todayInTimezone(DEFAULT_TIMEZONE, now);
  const fromToday = (day: Date) => (day > today ? day : today);

  let conflicts: ScheduleConflict[] = [];
  let windows: OwnScheduleWindow[] = [];
  let exclude: { sessionId?: string; classGroupId?: string } = {};

  if (question.kind === "newClass") {
    const [startDate, endDate] = [dayMarker(question.startDate), dayMarker(question.endDate)];
    if (classPeriodError(startDate, endDate) || weeklySlotsError(question.slots, { required: true })) return null;
    const roomId = await workspaceRoomId(db, centerId);
    const input = { teacherId: actorUserId, roomId, extraRoomIds: [], startDate, endDate, slots: question.slots };
    conflicts = (await previewNewClassSessions(db, centerId, input, { locale, now })).conflicts;
    windows = question.slots.map((slot) => ({ kind: "weekly", ...slot, from: fromToday(startDate), to: endDate }));
  } else if (question.kind === "class" || question.kind === "slot") {
    const { classGroupId } = question;
    const current = await db.classGroup.findFirst({
      where: scopedWhere(centerId, { id: classGroupId }),
      select: { startDate: true, endDate: true, schedules: { select: { dayOfWeek: true, startTime: true, endTime: true } } },
    });
    if (!current) return null;
    if (question.kind === "slot") {
      const { dayOfWeek, startTime, endTime } = question;
      if (!isValidTimeRange(startTime, endTime)) return null;
      conflicts = (await previewClassSessions(db, centerId, classGroupId, { slot: { dayOfWeek, startTime, endTime } }, { locale, now })).conflicts;
      windows = [{ kind: "weekly", dayOfWeek, startTime, endTime, from: fromToday(current.startDate), to: current.endDate }];
    } else {
      const [startDate, endDate] = [dayMarker(question.startDate), dayMarker(question.endDate)];
      if (classPeriodError(startDate, endDate)) return null;
      conflicts = (await previewClassSessions(db, centerId, classGroupId, { startDate, endDate }, { locale, now })).conflicts;
      windows = current.schedules.map((slot) => ({ kind: "weekly", ...slot, from: fromToday(startDate), to: endDate }));
      exclude = { classGroupId };
    }
  } else {
    const { startTime, endTime } = question;
    if (!isValidTimeRange(startTime, endTime)) return null;
    const date = dayMarker(question.date);
    if (question.kind === "session") {
      const session = await db.session.findFirst({
        where: scopedWhere(centerId, { id: question.sessionId }),
        select: { classGroupId: true, teacherId: true, date: true, startTime: true, endTime: true, roomId: true, extraRooms: { select: { roomId: true } } },
      });
      if (!session) return null;
      conflicts = await previewSessionMove(db, centerId, { id: question.sessionId, ...session }, { date, startTime, endTime }, locale);
      exclude = { sessionId: question.sessionId };
    } else {
      const roomId = await workspaceRoomId(db, centerId);
      if (!roomId) return null;
      const slot = { classGroupId: question.classGroupId, teacherId: actorUserId, roomId, extraRoomIds: [], date, startTime, endTime };
      conflicts = (await previewManualSession(db, centerId, slot, { locale, now, backdate: true })).conflicts;
    }
    windows = [{ kind: "dated", date, startTime, endTime }];
  }

  const [described, own] = await Promise.all([
    describeConflicts(db, centerId, conflicts.slice(0, MAX_SHOWN), locale),
    // This workspace is left out: its own engine warned about the same teacher above.
    ownScheduleOverlaps(db, {
      teacherUserId: actorUserId,
      windows,
      locale,
      excludeCenterId: centerId,
      excludeSessionId: exclude.sessionId ?? null,
      excludeClassGroupId: exclude.classGroupId ?? null,
    }),
  ]);
  return { conflicts: described, own: own.total > 0 ? { ownOverlaps: own.overlaps, ownOverlapTotal: own.total } : null };
}
