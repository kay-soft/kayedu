import type { Prisma, PrismaClient, Role, SessionStatus } from "@prisma/client";

// Relative imports on purpose — `npm run check:rooms` exercises this module
// directly, outside the Next.js runtime (same reasoning as lib/db/sessions.ts).
import { effectiveRoomIds } from "../rooms.ts";
import { sessionDisplayName } from "../session-label.ts";
import {
  type BusySession,
  type ExistingSession,
  type ScheduleConflict,
  type SlotConflictInfo,
} from "../scheduling.ts";
import { scopedWhere } from "./tenant-scope.ts";
import { writeAuditRow } from "./audit-row.ts";
import { localDisplayName } from "../person-name.ts";

/**
 * The conflict universe and its presentation (R3, docs/02 §11). Every
 * slot-writing path — the class-sessions engine (a class's create, its
 * slots, period, teacher or room set, reactivation — R4), reschedule, a
 * session's own room change, NEW_SESSION approval — and the read-only live
 * preview (`checkSlotConflictsAction`) load occupancy through here, so
 * "which bookings occupy which rooms" has one answer:
 *
 * - a booking occupies its **whole room set** — primary room plus every
 *   extra (`SessionRoom` / `ClassGroupRoom`);
 * - a CANCELLED session, and the original slot of a RESCHEDULED one
 *   (`rescheduledToId` set), occupy nothing;
 * - a closed session still occupies its slot (it happened);
 * - R4: a **deactivated** class's sessions occupy nothing unless they are
 *   closed records — deactivating deletes or cancels its future sessions,
 *   and this keeps a straggler from blocking anyone (`OPEN_CLASS_SESSION`).
 *
 * Since R4 there is no weekly-slot occupancy: every active class's sessions
 * exist for its whole period, so the dated sessions are the whole truth.
 */

/**
 * R4: "this session belongs to a class that is still running, or it is a
 * closed record". The one `where` fragment every forward-looking session
 * reader adds — occupancy here, today's lists, the teacher's and the
 * student's upcoming sessions (docs/00 §5.1 "Deactivate, reactivate,
 * delete") — so a deactivated class disappears from every forward surface
 * while its closed history stays readable everywhere else.
 *
 * R5: a one-time session (`classGroupId` null) belongs to no class that
 * could be deactivated, so it is always open here — without this branch a
 * relation filter on a null `classGroup` would silently drop every one-time
 * session from every forward list and from conflict detection.
 */
export const OPEN_CLASS_SESSION = {
  OR: [{ classGroupId: null }, { classGroup: { active: true } }, { closedAt: { not: null } }],
} satisfies Prisma.SessionWhereInput;

/**
 * U2 (docs/00 §5.1 "Session lifecycle") — a session that has not been
 * rescheduled away. A RESCHEDULED original is history: it no longer holds its
 * slot (the partial unique index), and every list, schedule, calendar,
 * reception and Discover/Explore read leaves it out — its replacement is the
 * session, labelled "Moved from …". Only the staff Sessions list's "Show
 * moved" toggle, the session's own page, receipts, audit and change logs
 * still read it. A CANCELLED session is not filtered by this: it keeps
 * showing with its badge.
 */
export const NOT_MOVED_SESSION = { rescheduledToId: null } satisfies Prisma.SessionWhereInput;

/**
 * U2 — why a class's exact slot is taken, before a write puts a session
 * there: the read form of the partial unique index
 * `Session_classGroupId_date_startTime_live_key` (every session at the slot
 * except one rescheduled away). A CANCELLED one still holds it and gets its
 * own message: there is no way to reinstate a cancelled session, so the
 * person picks another time. The index stays the backstop for a race — the
 * writer maps P2002 to `duplicateSlot`.
 */
export async function slotTakenError(
  db: Db,
  centerId: string,
  classGroupId: string | null,
  date: Date,
  startTime: string,
): Promise<"duplicateSlot" | "duplicateSlotCancelled" | null> {
  if (!classGroupId) return null;
  const held = await db.session.findFirst({
    where: scopedWhere(centerId, { classGroupId, date, startTime, ...NOT_MOVED_SESSION }),
    select: { status: true },
  });
  if (!held) return null;
  return held.status === CANCELLED ? "duplicateSlotCancelled" : "duplicateSlot";
}

type Db = PrismaClient | Prisma.TransactionClient;

const CANCELLED: SessionStatus = "CANCELLED";
const TEACHER: Role = "TEACHER";

/**
 * Every session in `[from, to]` (UTC-midnight day markers, inclusive) that
 * occupies anything, with its full room set.
 */
export async function loadSessionOccupancy(
  db: Db,
  centerId: string,
  locale: string,
  from: Date,
  to: Date,
): Promise<ExistingSession[]> {
  const rows = await db.session.findMany({
    where: scopedWhere(centerId, {
      date: { gte: from, lte: to },
      status: { not: CANCELLED },
      rescheduledToId: null,
      ...OPEN_CLASS_SESSION,
    }),
    select: {
      id: true,
      classGroupId: true,
      teacherId: true,
      roomId: true,
      date: true,
      startTime: true,
      endTime: true,
      extraRooms: { select: { roomId: true } },
      // Canonical catalog names on purpose — a conflict line is ephemeral
      // text, not a centre-facing record (docs/01 "Academic catalog layer").
      title: true,
      subject: { select: { nameAr: true, nameEn: true } },
      grade: { select: { nameAr: true, nameEn: true } },
      educationSystem: { select: { nameAr: true, nameEn: true } },
      classGroup: {
        select: {
          subject: { select: { nameAr: true, nameEn: true } },
          grade: { select: { nameAr: true, nameEn: true } },
          educationSystem: { select: { nameAr: true, nameEn: true } },
        },
      },
    },
  });

  return rows.map((row) => ({
    sessionId: row.id,
    classGroupId: row.classGroupId,
    teacherId: row.teacherId,
    roomId: row.roomId,
    roomIds: effectiveRoomIds(row.roomId, row.extraRooms.map((extra) => extra.roomId)),
    date: row.date,
    startTime: row.startTime,
    endTime: row.endTime,
    className: sessionDisplayName(locale, row),
  }));
}

/**
 * Conflicts → print-ready rows (`SlotConflictInfo`): the room's name, the
 * teacher's **local** name at this centre (CLAUDE.md rule 4 — never the
 * global `User` name when a local one exists), deduplicated. Every lookup is
 * `centerId`-scoped.
 */
export async function describeConflicts(
  db: Db,
  centerId: string,
  conflicts: readonly ScheduleConflict[],
  /** Z12: the reader's page language — teachers' names are shown in it. */
  locale: string,
): Promise<SlotConflictInfo[]> {
  if (conflicts.length === 0) return [];

  const sessionIds = [...new Set(conflicts.flatMap((c) => (c.sessionId ? [c.sessionId] : [])))];
  // Y5: the clashing session's own teacher, so a room line names who holds it.
  const sessions =
    sessionIds.length > 0
      ? await db.session.findMany({
          where: scopedWhere(centerId, { id: { in: sessionIds } }),
          select: { id: true, teacherId: true, roomId: true },
        })
      : [];
  const sessionTeacher = new Map(sessions.map((session) => [session.id, session.teacherId]));
  const sessionRoom = new Map(sessions.map((session) => [session.id, session.roomId]));
  const roomIds = [
    ...new Set([
      ...conflicts.flatMap((c) => (c.roomId ? [c.roomId] : [])),
      ...sessions.flatMap((session) => (session.roomId ? [session.roomId] : [])),
    ]),
  ];
  const teacherIds = [
    ...new Set([
      ...conflicts.flatMap((c) => (c.teacherId ? [c.teacherId] : [])),
      ...sessions.map((session) => session.teacherId),
    ]),
  ];

  const [rooms, memberships] = await Promise.all([
    roomIds.length > 0
      ? db.room.findMany({
          where: scopedWhere(centerId, { id: { in: roomIds } }),
          select: { id: true, name: true },
        })
      : [],
    teacherIds.length > 0
      ? db.membership.findMany({
          where: scopedWhere(centerId, { userId: { in: teacherIds }, role: TEACHER }),
          select: {
            userId: true,
            firstName: true,
            lastName: true,
            firstNameAr: true,
            lastNameAr: true,
            user: { select: { firstName: true, lastName: true, firstNameAr: true, lastNameAr: true } },
          },
        })
      : [],
  ]);
  const roomName = new Map(rooms.map((room) => [room.id, room.name]));
  const teacherName = new Map(
    memberships.map((row) => [row.userId, localDisplayName(row, row.user, locale)]),
  );

  const seen = new Set<string>();
  const described: SlotConflictInfo[] = [];
  for (const conflict of conflicts) {
    const key = [
      conflict.type,
      conflict.sessionId ?? conflict.classGroupId,
      conflict.roomId ?? conflict.teacherId ?? "",
      conflict.date ?? conflict.dayOfWeek ?? "",
      conflict.startTime ?? "",
    ].join("|");
    if (seen.has(key)) continue;
    seen.add(key);
    described.push({
      type: conflict.type,
      className: conflict.className,
      roomName: conflict.roomId ? (roomName.get(conflict.roomId) ?? null) : null,
      teacherName: conflict.teacherId ? (teacherName.get(conflict.teacherId) ?? null) : null,
      date: conflict.date ?? null,
      dayOfWeek: conflict.dayOfWeek ?? null,
      startTime: conflict.startTime ?? null,
      endTime: conflict.endTime ?? null,
      hours: conflict.hours ?? null,
      dates: conflict.dates ?? null,
      // A session id only when it resolved inside this centre — never a link out.
      sessionId: conflict.sessionId && sessionTeacher.has(conflict.sessionId) ? conflict.sessionId : null,
      classGroupId: conflict.classGroupId,
      bookedTeacherName: (() => {
        const bookedBy = conflict.sessionId ? sessionTeacher.get(conflict.sessionId) : conflict.teacherId;
        return bookedBy ? (teacherName.get(bookedBy) ?? null) : null;
      })(),
      bookedRoomName: (() => {
        const room = conflict.sessionId ? sessionRoom.get(conflict.sessionId) : null;
        return room ? (roomName.get(room) ?? null) : null;
      })(),
    });
  }
  return described;
}

/**
 * Y5 (docs/02 §11 "Busy times") — the sessions in `[from, to]` that occupy
 * any room of `roomIds` (primary or extra, either side) or the teacher: what
 * the time picker marks as taken. The same occupancy rule as
 * `loadSessionOccupancy` (CANCELLED, rescheduled originals and a deactivated
 * class's open sessions occupy nothing), `centerId`-scoped like every read
 * here — never another branch. Read-only; returns times, never names.
 */
export async function loadBusySessions(
  db: Db,
  centerId: string,
  input: {
    from: Date;
    to: Date;
    roomIds: readonly string[];
    teacherId: string | null;
    /** A class's own sessions never clash with it (the schedule builder, a class session's reschedule). */
    excludeClassGroupId?: string | null;
    /** The session being moved. */
    excludeSessionId?: string | null;
  },
): Promise<BusySession[]> {
  const roomIds = [...new Set(input.roomIds)];
  const who: Prisma.SessionWhereInput[] = [];
  if (roomIds.length > 0) {
    who.push({ roomId: { in: roomIds } }, { extraRooms: { some: { roomId: { in: roomIds } } } });
  }
  if (input.teacherId) who.push({ teacherId: input.teacherId });
  if (who.length === 0 || input.from > input.to) return [];

  const rows = await db.session.findMany({
    where: scopedWhere(centerId, {
      date: { gte: input.from, lte: input.to },
      status: { not: CANCELLED },
      rescheduledToId: null,
      AND: [
        OPEN_CLASS_SESSION,
        { OR: who },
        // Spelled with the null branch: `<> id` alone would drop every one-time session (NULL class).
        ...(input.excludeClassGroupId
          ? [{ OR: [{ classGroupId: null }, { classGroupId: { not: input.excludeClassGroupId } }] }]
          : []),
        ...(input.excludeSessionId ? [{ NOT: { id: input.excludeSessionId } }] : []),
      ],
    }),
    select: { date: true, startTime: true, endTime: true, isManual: true, classGroupId: true },
  });
  return rows.map((row) => ({
    date: row.date,
    startTime: row.startTime,
    endTime: row.endTime,
    individual: row.isManual || row.classGroupId === null,
  }));
}

/**
 * The audit row a **confirmed** double-booking writes (R3: "flag present +
 * WARN → save, and audit the conflicts that were confirmed"). Written by the
 * same transaction as the slot write wherever there is one, so a confirmed
 * double-booking can never be saved without its record.
 */
export async function writeConfirmedConflictAudit(
  db: Db,
  input: {
    centerId: string;
    actorUserId: string | null;
    entityType: string;
    entityId: string;
    /** What was being written, e.g. "session.reschedule". */
    context: string;
    conflicts: readonly ScheduleConflict[];
  },
): Promise<void> {
  if (input.conflicts.length === 0) return;
  await writeAuditRow(db, {
    centerId: input.centerId,
    actorUserId: input.actorUserId,
    action: "schedule.conflict.confirm",
    entityType: input.entityType,
    entityId: input.entityId,
    after: {
      context: input.context,
      // AA14 (U2): saved outside the branch's opening hours, knowingly.
      ...(input.conflicts.some((conflict) => conflict.type === "hours") ? { outsideHours: true } : {}),
      conflicts: input.conflicts.map((conflict) => ({
        type: conflict.type,
        classGroupId: conflict.classGroupId,
        roomId: conflict.roomId ?? null,
        teacherId: conflict.teacherId ?? null,
        sessionId: conflict.sessionId ?? null,
        date: conflict.date ?? null,
        dayOfWeek: conflict.dayOfWeek ?? null,
        startTime: conflict.startTime ?? null,
        endTime: conflict.endTime ?? null,
        ...(conflict.hours ? { opensAt: conflict.hours.opensAt, closesAt: conflict.hours.closesAt, dates: conflict.dates ?? 1 } : {}),
      })),
    },
  });
}
