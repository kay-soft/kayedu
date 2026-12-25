"use server";

import { getLocale } from "next-intl/server";
import { z } from "zod";

import { requireBranchScope } from "@/lib/auth/branch-scope";
import { ctxCan, getTenantContext } from "@/lib/auth/tenant";
import { previewClassSessions, previewManualSession, previewNewClassSessions } from "@/lib/db/class-sessions";
import { hoursConflicts } from "@/lib/db/branch-hours";
import { prisma } from "@/lib/db/client";
import { resolveRoomSet } from "@/lib/db/room-sets";
import { describeConflicts, loadBusySessions, loadSessionOccupancy } from "@/lib/db/slot-conflicts";
import { scoped } from "@/lib/db/scoped";
import { effectiveRoomIds } from "@/lib/rooms";
import {
  addDays,
  busyByWeekday,
  busyOnDate,
  centreTimeZone,
  dateKey,
  dayMarker,
  findSessionConflicts,
  MAX_CLASS_PERIOD_DAYS,
  todayInTimezone,
  CONFLICT_POLICY,
  type BusyInterval,
  isValidTime,
  isValidTimeRange,
  type ScheduleConflict,
  type SlotConflictInfo,
} from "@/lib/scheduling";

/**
 * `checkSlotConflictsAction` (R3, docs/02 §11) — the **read-only, advisory**
 * live preview the class and session forms call (debounced) while someone
 * edits a slot, a room set or (R4) a class's period. It runs the exact same
 * computation the writes run — for a class, `lib/db/class-sessions.ts`'s
 * `previewClassSessions`, i.e. every session the save would create or
 * re-room across the **whole period** — gated by the same permission as
 * the write it previews, and never writes anything. It is not the
 * authority: every slot-writing action re-checks on submit and refuses a
 * conflict that was not confirmed, whatever this returned.
 */

const MAX_SHOWN_CONFLICTS = 30;

const id = z.string().trim().min(1).max(64);
const time = z.string().refine(isValidTime);
const roomIds = z.array(id).max(20);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

const inputSchema = z.discriminatedUnion("kind", [
  // A new weekly slot (no `scheduleId`) or a moved one, of an existing class.
  z.object({
    kind: z.literal("schedule"),
    locale: z.string().max(5),
    classGroupId: id,
    scheduleId: id.optional(),
    dayOfWeek: z.number().int().min(0).max(6),
    startTime: time,
    endTime: time,
  }),
  // An existing class's teacher, room set and/or period being changed.
  z.object({
    kind: z.literal("class"),
    locale: z.string().max(5),
    classGroupId: id,
    teacherId: id,
    roomId: id.nullable(),
    extraRoomIds: roomIds,
    startDate: day.optional(),
    endDate: day.optional(),
  }),
  // R6 — a class that does not exist yet (the New class dialog): its weekly
  // rows, period, rooms and — unless a brand-new teacher is being typed — teacher.
  z.object({
    kind: z.literal("newClass"),
    locale: z.string().max(5),
    teacherId: id.nullable(),
    roomId: id,
    extraRoomIds: roomIds,
    startDate: day,
    endDate: day,
    slots: z
      .array(
        z.object({
          dayOfWeek: z.number().int().min(0).max(6),
          startTime: time,
          endTime: time,
        }),
      )
      .min(1)
      .max(14),
  }),
  // R5 — a new manual session ("New session" on the Sessions tab): an extra
  // session on a class (`classGroupId` set) or a one-time one (null).
  z.object({
    kind: z.literal("newSession"),
    locale: z.string().max(5),
    classGroupId: id.nullable(),
    teacherId: id,
    roomId: id,
    extraRoomIds: roomIds,
    date: day,
    startTime: time,
    endTime: time,
  }),
  // One session's reschedule target and/or room set. AA6: without `roomId` the
  // session keeps its own rooms (Change hours moves nothing but the time).
  z.object({
    kind: z.literal("session"),
    locale: z.string().max(5),
    sessionId: id,
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    startTime: time.optional(),
    endTime: time.optional(),
    roomId: id.nullable().optional(),
    extraRoomIds: roomIds.optional(),
  }),
]);

export type SlotConflictCheckInput = z.input<typeof inputSchema>;

export type SlotConflictCheckResult = {
  conflicts: SlotConflictInfo[];
  policy: "WARN";
  /** R5 (`newSession` only): the date is on the centre's holiday calendar — a notice, never a block. */
  holiday?: boolean;
};

const NONE: SlotConflictCheckResult = { conflicts: [], policy: "WARN" };

export async function checkSlotConflictsAction(
  input: SlotConflictCheckInput,
): Promise<SlotConflictCheckResult> {
  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) return NONE;
  const value = parsed.data;

  const ctx = await getTenantContext("center");
  if (requireBranchScope(ctx)) return NONE;
  const permission = value.kind === "session" || value.kind === "newSession" ? "session.manage" : "class.manage";
  // AA14 (A1): Change hours asks about the same session, same date and rooms —
  // its own right is enough for exactly that question.
  const changesHoursOnly = value.kind === "session" && value.date === undefined && value.roomId === undefined && value.extraRoomIds === undefined;
  if (!ctxCan(ctx, permission) && !(changesHoursOnly && ctxCan(ctx, "session.hours.change"))) return NONE;

  const centerId = ctx.center.id;
  const locale = value.locale;
  const policy = CONFLICT_POLICY; // Z3 (D-Z03 item 4): every branch warns
  let conflicts: ScheduleConflict[] = [];

  if (value.kind === "newClass") {
    const preview = await previewNewClassSessions(
      prisma,
      centerId,
      {
        teacherId: value.teacherId,
        roomId: value.roomId,
        extraRoomIds: value.extraRoomIds,
        startDate: dayMarker(value.startDate),
        endDate: dayMarker(value.endDate),
        slots: value.slots,
      },
      { locale },
    );
    return {
      conflicts: await describeConflicts(prisma, centerId, preview.conflicts.slice(0, MAX_SHOWN_CONFLICTS), await getLocale()),
      policy,
    };
  } else if (value.kind === "newSession") {
    if (!isValidTimeRange(value.startTime, value.endTime)) return { ...NONE, policy };
    const preview = await previewManualSession(
      prisma,
      centerId,
      {
        classGroupId: value.classGroupId,
        teacherId: value.teacherId,
        roomId: value.roomId,
        extraRoomIds: value.extraRoomIds,
        date: dayMarker(value.date),
        startTime: value.startTime,
        endTime: value.endTime,
      },
      // AA5: a past date's clashes show too; the save decides whether it is allowed.
      { locale, backdate: true },
    );
    return {
      conflicts: await describeConflicts(prisma, centerId, preview.conflicts.slice(0, MAX_SHOWN_CONFLICTS), await getLocale()),
      policy,
      holiday: preview.holiday,
    };
  } else if (value.kind === "schedule") {
    if (!isValidTimeRange(value.startTime, value.endTime)) return { ...NONE, policy };
    conflicts = (
      await previewClassSessions(
        prisma,
        centerId,
        value.classGroupId,
        {
          slot: {
            scheduleId: value.scheduleId,
            dayOfWeek: value.dayOfWeek,
            startTime: value.startTime,
            endTime: value.endTime,
          },
        },
        { locale },
      )
    ).conflicts;
  } else if (value.kind === "class") {
    // An invalid combination is the form's own field error, not a conflict.
    const rooms = await resolveRoomSet(prisma, centerId, value.roomId, value.extraRoomIds);
    if (!rooms.ok) return { ...NONE, policy };
    conflicts = (
      await previewClassSessions(
        prisma,
        centerId,
        value.classGroupId,
        {
          teacherId: value.teacherId,
          roomId: value.roomId,
          extraRoomIds: value.extraRoomIds,
          ...(value.startDate ? { startDate: dayMarker(value.startDate) } : {}),
          ...(value.endDate ? { endDate: dayMarker(value.endDate) } : {}),
        },
        { locale },
      )
    ).conflicts;
  } else {
    const session = await scoped(ctx).sessions.findForEdit(value.sessionId);
    if (!session) return { ...NONE, policy };
    const date = value.date ? dayMarker(value.date) : session.date;
    const startTime = value.startTime ?? session.startTime;
    const endTime = value.endTime ?? session.endTime;
    if (!isValidTimeRange(startTime, endTime)) return { ...NONE, policy };
    const roomId = value.roomId === undefined ? session.roomId : value.roomId;
    const extraRoomIds =
      value.roomId === undefined ? session.extraRooms.map((extra) => extra.roomId) : (value.extraRoomIds ?? []);
    const existing = await loadSessionOccupancy(prisma, centerId, locale, date, date);
    // AA14 (U2): a new day or time outside the opening hours; not a change of rooms alone.
    const moved = dateKey(date) !== dateKey(session.date) || startTime !== session.startTime || endTime !== session.endTime;
    const outside = moved ? await hoursConflicts(prisma, centerId, [{ date, startTime, endTime }]) : [];
    const clashes = findSessionConflicts(
      {
        classGroupId: session.classGroupId,
        excludeSessionId: value.sessionId,
        teacherId: session.teacherId,
        roomId,
        roomIds: effectiveRoomIds(roomId, extraRoomIds),
        date,
        startTime,
        endTime,
      },
      existing,
    ).map((conflict) => ({ ...conflict, date: dateKey(date) }));
    conflicts = [...outside, ...clashes];
  }

  return {
    conflicts: await describeConflicts(prisma, centerId, conflicts.slice(0, MAX_SHOWN_CONFLICTS), await getLocale()),
    policy,
  };
}

// ── Busy times (Y5, docs/02 §11 "Busy times") ──────────────────────────────

const busyInputSchema = z.discriminatedUnion("kind", [
  // A session form: one date (New session, Reschedule).
  z.object({
    kind: z.literal("date"),
    date: day,
    roomIds,
    teacherId: id.nullable(),
    /** Reschedule: a class session's own class never clashes with it. */
    excludeClassGroupId: id.nullable().optional(),
    /** Reschedule: the session being moved. */
    excludeSessionId: id.nullable().optional(),
  }),
  // A class row: every weekday across a period (New class rows, the schedule builder).
  z.object({
    kind: z.literal("weekly"),
    startDate: day,
    endDate: day,
    roomIds,
    teacherId: id.nullable(),
    /** The schedule builder: the class's own sessions never clash with it. */
    excludeClassGroupId: id.nullable().optional(),
  }),
]);

export type BusyTimesInput = z.input<typeof busyInputSchema>;

/** `date`: the windows on that date. `weekly`: seven lists, index = weekday (0 = Sunday). */
export type BusyTimesResult = { intervals: BusyInterval[]; byDay: BusyInterval[][] };

const NO_BUSY: BusyTimesResult = { intervals: [], byDay: [] };

/**
 * `checkBusyTimesAction` (Y5) — the time picker's twin of
 * `checkSlotConflictsAction`: **read-only and advisory**, gated by the same
 * permission as the write it serves (`session.manage` for a date — or, AA14,
 * `session.hours.change` for an existing session's own day — and
 * `class.manage` for a class row), scoped to the active branch's `centerId`
 * (never another branch — backlog entry 2 stays deferred), and returning
 * only time windows — no class, teacher or room name. Picking a marked time
 * is still allowed: the conflict notice and the server's WARN/DENY decision
 * are unchanged.
 */
export async function checkBusyTimesAction(input: BusyTimesInput): Promise<BusyTimesResult> {
  const parsed = busyInputSchema.safeParse(input);
  if (!parsed.success) return NO_BUSY;
  const value = parsed.data;

  const ctx = await getTenantContext("center");
  if (requireBranchScope(ctx)) return NO_BUSY;
  const allowed =
    value.kind === "date"
      ? ctxCan(ctx, "session.manage") || (Boolean(value.excludeSessionId) && ctxCan(ctx, "session.hours.change"))
      : ctxCan(ctx, "class.manage");
  if (!allowed) return NO_BUSY;
  const centerId = ctx.center.id;

  if (value.kind === "date") {
    const date = dayMarker(value.date);
    const sessions = await loadBusySessions(prisma, centerId, {
      from: date,
      to: date,
      roomIds: value.roomIds,
      teacherId: value.teacherId,
      excludeClassGroupId: value.excludeClassGroupId ?? null,
      excludeSessionId: value.excludeSessionId ?? null,
    });
    return { intervals: busyOnDate(sessions), byDay: [] };
  }

  // The sessions a save would create start today at the earliest (the engine's own floor).
  const today = todayInTimezone(centreTimeZone(ctx.settings));
  const start = dayMarker(value.startDate);
  const from = start > today ? start : today;
  const end = dayMarker(value.endDate);
  const cap = addDays(from, MAX_CLASS_PERIOD_DAYS);
  const sessions = await loadBusySessions(prisma, centerId, {
    from,
    to: end < cap ? end : cap,
    roomIds: value.roomIds,
    teacherId: value.teacherId,
    excludeClassGroupId: value.excludeClassGroupId ?? null,
  });
  return { intervals: [], byDay: busyByWeekday(sessions) };
}
