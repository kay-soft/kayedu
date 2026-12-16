import type { Prisma, PrismaClient } from "@prisma/client";

// Relative imports on purpose — `npm run check:branches` and
// `check:class-periods` exercise this module directly, outside Next.js.
import { dateKey, findSessionConflicts, type ExistingSession } from "../scheduling.ts";
import { effectiveRoomIds } from "../rooms.ts";
import { sessionDisplayName } from "../session-label.ts";
import { deriveSessionDisplayStatus, type DatedConflict } from "./sessions.ts";
import { loadSessionOccupancy } from "./slot-conflicts.ts";

/**
 * Putting back sessions that something cancelled and tagged (U5's branch
 * pause — `Session.pauseId`; Y6's holiday — `Session.holidayId`). **One
 * restore path** (docs/00 §5.1 "Branch pause and delete", D-Y06): "End pause
 * now" and removing a holiday both select, check and write through here, so
 * "which tagged sessions may come back" and "what would they clash with" have
 * one answer.
 *
 * A tagged session may come back only while it is **still CANCELLED with that
 * tag and untouched since** — `updatedAt` no later than the tagger's own
 * stamp (the cancel wrote that stamp as its `updatedAt`) — not rescheduled,
 * not closed, its class still active, still in the future, and its date not
 * excluded by the caller (a holiday date for a pause; a paused date for a
 * holiday). Each is then checked against the branch's occupancy **grown as
 * each one comes back**, so two restored sessions are checked against each
 * other too. Bookings are never restored. Every read is `centerId`-scoped.
 */

export type RestoreTag = { pauseId: string } | { holidayId: string };

/** What a restore reads of each tagged session. */
export const RESTORE_SESSION_SELECT = {
  id: true,
  classGroupId: true,
  teacherId: true,
  roomId: true,
  status: true,
  date: true,
  startTime: true,
  endTime: true,
  rescheduledToId: true,
  closedAt: true,
  timezone: true,
  backdatedAt: true,
  updatedAt: true,
  title: true,
  extraRooms: { select: { roomId: true } },
  subject: { select: { nameAr: true, nameEn: true } },
  grade: { select: { nameAr: true, nameEn: true } },
  educationSystem: { select: { nameAr: true, nameEn: true } },
  classGroup: {
    select: {
      active: true,
      subject: { select: { nameAr: true, nameEn: true } },
      grade: { select: { nameAr: true, nameEn: true } },
      educationSystem: { select: { nameAr: true, nameEn: true } },
    },
  },
} satisfies Prisma.SessionSelect;

export type TaggedSession = Prisma.SessionGetPayload<{ select: typeof RESTORE_SESSION_SELECT }>;

/** Every session still carrying `tag`, oldest first. */
export async function loadTaggedSessions(
  db: Prisma.TransactionClient | PrismaClient,
  centerId: string,
  tag: RestoreTag,
): Promise<TaggedSession[]> {
  return db.session.findMany({
    where: { centerId, ...tag },
    select: RESTORE_SESSION_SELECT,
    orderBy: [{ date: "asc" }, { startTime: "asc" }],
  });
}

/** The tagged sessions that may still come back (see the module comment). */
export function restorableSessions(
  rows: readonly TaggedSession[],
  options: {
    /** The tagger's own stamp — the cancel wrote it as each session's `updatedAt`. */
    stampedAt: Date;
    now: Date;
    timeZone: string;
    /** A date ("YYYY-MM-DD") the caller keeps closed — it stays cancelled. */
    excludeDate?: (key: string) => boolean;
  },
): TaggedSession[] {
  return rows.filter(
    (row) =>
      row.status === "CANCELLED" &&
      row.rescheduledToId === null &&
      row.closedAt === null &&
      row.updatedAt.getTime() <= options.stampedAt.getTime() &&
      (row.classGroupId === null || row.classGroup?.active === true) &&
      !(options.excludeDate?.(dateKey(row.date)) ?? false) &&
      deriveSessionDisplayStatus({ ...row, status: "SCHEDULED" }, options.now, options.timeZone) === "SCHEDULED",
  );
}

export type RestorePlan = {
  /** Sessions that clash with nothing — they come back. */
  clear: TaggedSession[];
  /** Sessions that would double-book a room or a teacher, with what they clash with. */
  conflicted: { session: TaggedSession; conflicts: DatedConflict[] }[];
};

function asOccupant(row: TaggedSession, locale: string): ExistingSession {
  return {
    sessionId: row.id,
    classGroupId: row.classGroupId,
    teacherId: row.teacherId,
    roomId: row.roomId,
    roomIds: effectiveRoomIds(row.roomId, row.extraRooms.map((extra) => extra.roomId)),
    date: row.date,
    startTime: row.startTime,
    endTime: row.endTime,
    className: sessionDisplayName(locale, row),
  };
}

/**
 * Checks each restorable session, in date order, against the branch's
 * occupancy. `restoreConflicted` says whether a clashing session would come
 * back too (WARN, confirmed): then it joins the occupancy and later sessions
 * are checked against it; otherwise (a pause, DENY, or WARN unconfirmed) it
 * stays cancelled and occupies nothing. Read only — the preview and the write
 * run this same plan.
 */
export async function planRestore(
  db: Prisma.TransactionClient | PrismaClient,
  centerId: string,
  rows: readonly TaggedSession[],
  options: { locale: string; restoreConflicted: boolean },
): Promise<RestorePlan> {
  const plan: RestorePlan = { clear: [], conflicted: [] };
  if (rows.length === 0) return plan;
  const occupancy = await loadSessionOccupancy(db, centerId, options.locale, rows[0].date, rows[rows.length - 1].date);
  for (const row of rows) {
    const occupant = asOccupant(row, options.locale);
    const conflicts = findSessionConflicts(
      { ...occupant, excludeSessionId: row.id },
      occupancy,
    ).map((conflict): DatedConflict => ({ ...conflict, date: conflict.date ?? dateKey(row.date) }));
    if (conflicts.length === 0) {
      plan.clear.push(row);
      occupancy.push(occupant);
      continue;
    }
    plan.conflicted.push({ session: row, conflicts });
    if (options.restoreConflicted) occupancy.push(occupant);
  }
  return plan;
}

/**
 * Brings `rows` back to SCHEDULED and clears their tag. Each write re-asserts
 * the selection — still this tag's, still CANCELLED, still untouched since
 * `stampedAt` — so a session changed meanwhile is simply not restored. Returns
 * the ids actually restored.
 */
export async function applyRestore(
  tx: Prisma.TransactionClient,
  centerId: string,
  rows: readonly TaggedSession[],
  options: { tag: RestoreTag; stampedAt: Date },
): Promise<string[]> {
  const clearTag = "pauseId" in options.tag ? { pauseId: null } : { holidayId: null };
  const restored: string[] = [];
  for (const row of rows) {
    const updated = await tx.session.updateMany({
      where: {
        id: row.id,
        centerId,
        ...options.tag,
        status: "CANCELLED",
        updatedAt: { lte: options.stampedAt },
      },
      data: { status: "SCHEDULED", ...clearTag },
    });
    if (updated.count > 0) restored.push(row.id);
  }
  return restored;
}
