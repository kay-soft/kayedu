import type { Prisma, SessionStatus } from "@prisma/client";

// Relative imports on purpose: `npm run check:teacher-portal` and
// `npm run check:workspaces` run this module outside the Next.js runtime.
import { addDays, dateKey, todayInTimezone } from "../scheduling.ts";
import { sessionDatesRange, type SessionDates, type SessionsAroundSize } from "../validation/session-list.ts";
import { sessionTimeZone } from "./session-lifecycle.ts";
import { deriveSessionDisplayStatus, type SessionDisplayStatus } from "./sessions.ts";

/**
 * **A teacher's session list** (BUG8, note 36, D-BUG8-7): the last few sessions
 * and the next few, or every session between two days. No query here spans
 * places: the caller hands `sessionListAt` a `source` that is already scoped to
 * one centre and one teacher (or to one workspace), runs it once per place, and
 * joins the parts in memory with `joinSessionLists`.
 *
 * - **Next** = live and scheduled ones, a live one first, then the soonest.
 * - **Last** = the ones that are over: finished, or — where the list wants them
 *   — cancelled, newest first. One cancelled for a later day is neither: it is
 *   in no hurry to be read, and the date filter shows it.
 */

type OverviewSession = {
  id: string;
  date: Date;
  startTime: string;
  endTime: string;
  status: SessionStatus;
  rescheduledToId: string | null;
  closedAt: Date | null;
  backdatedAt: Date | null;
  timezone: string | null;
};

export type SessionEntry<Row> = { row: Row; displayStatus: SessionDisplayStatus };
export type SessionsAround<Entry> = { next: Entry[]; past: Entry[] };

/** One place's own scoped reads: `where` narrows them, and never replaces their scope. */
export type SessionSource<Row> = {
  read: (page: { where: Prisma.SessionWhereInput; order: "asc" | "desc"; take: number }) => Promise<Row[]>;
  count: (where: Prisma.SessionWhereInput) => Promise<number>;
};

/** What one place adds to the list: its last and next sessions, or its sessions between two days. */
export type SessionListPart<Entry> = SessionsAround<Entry> & { between: Entry[]; total: number };

const CANCELLED: SessionStatus = "CANCELLED";
const DAY_MS = 86_400_000;
/** Yesterday, today and tomorrow of one teacher at one place — a bound, never reached. */
const AROUND_CAP = 300;

/**
 * One place's last and next sessions. Three bounded reads: whole days before
 * yesterday (newest first, `past`), the days around now (read whole, and sorted
 * by the clock in each session's own timezone), and the days after tomorrow
 * (soonest first, `next`). A session added after its date (AA5) is open on the
 * day it was added, so it is read with the days around now.
 */
export async function sessionsAround<Row extends OverviewSession>(
  read: SessionSource<Row>["read"],
  options: { size: SessionsAroundSize; floor: Date | null; timeZone: string; now: Date },
): Promise<SessionsAround<SessionEntry<Row>>> {
  const { size, floor, timeZone, now } = options;
  const today = todayInTimezone(timeZone, now);
  const [from, to] = [addDays(today, -1), addDays(today, 1)];
  const addedLately = new Date(now.getTime() - 2 * DAY_MS);
  const sinceFloor: Prisma.SessionWhereInput = floor ? { date: { gte: floor } } : {};
  const wanted: Prisma.SessionWhereInput = size.cancelled ? {} : { status: { not: CANCELLED } };
  const [older, around, later] = await Promise.all([
    read({
      where: {
        AND: [
          { date: { lt: from } },
          { OR: [{ backdatedAt: null }, { backdatedAt: { lt: addedLately } }, { closedAt: { not: null } }] },
          sinceFloor,
          wanted,
        ],
      },
      order: "desc",
      take: size.past,
    }),
    read({
      where: {
        AND: [
          { OR: [{ date: { gte: from, lte: to } }, { date: { lt: from }, closedAt: null, backdatedAt: { gte: addedLately } }] },
          sinceFloor,
          wanted,
        ],
      },
      order: "asc",
      take: AROUND_CAP,
    }),
    read({ where: { date: { gt: to }, status: { not: CANCELLED } }, order: "asc", take: size.next }),
  ]);
  const entries = [...older, ...around, ...later].map((row) => ({ row, displayStatus: deriveSessionDisplayStatus(row, now, timeZone) }));
  const over = (entry: SessionEntry<Row>) =>
    entry.displayStatus === "COMPLETED" ||
    (entry.displayStatus === "CANCELLED" &&
      dateKey(entry.row.date) <= dateKey(todayInTimezone(sessionTimeZone(entry.row, timeZone), now)));
  return cutSessionsAround(
    [
      {
        next: entries.filter((entry) => entry.displayStatus === "LIVE" || entry.displayStatus === "SCHEDULED"),
        past: entries.filter(over),
      },
    ],
    size,
  );
}

function byStart(a: { row: OverviewSession }, b: { row: OverviewSession }): number {
  return a.row.date.getTime() - b.row.date.getTime() || a.row.startTime.localeCompare(b.row.startTime);
}

/**
 * One place's part of the list. Between two days it reads the first `take` rows,
 * oldest first, and counts them all — so `joinSessionLists` can cut any page the
 * caller asked for (`take` = page × size) out of the union.
 */
export async function sessionListAt<Row extends OverviewSession>(
  source: SessionSource<Row>,
  options: { dates: SessionDates; size: SessionsAroundSize; floor: Date | null; timeZone: string; now: Date; take: number },
): Promise<SessionListPart<SessionEntry<Row>>> {
  const { floor, timeZone, now } = options;
  const range = sessionDatesRange(options.dates, todayInTimezone(timeZone, now), floor);
  if (!range) return { ...(await sessionsAround(source.read, options)), between: [], total: 0 };
  const where: Prisma.SessionWhereInput = { date: { gte: range.from, lte: range.to } };
  const [rows, total] = await Promise.all([source.read({ where, order: "asc", take: options.take }), source.count(where)]);
  return { next: [], past: [], between: rows.map((row) => ({ row, displayStatus: deriveSessionDisplayStatus(row, now, timeZone) })), total };
}

/** The list a page shows, from every place's part. Pure. */
export function joinSessionLists<Entry extends SessionEntry<OverviewSession>>(
  parts: SessionListPart<Entry>[],
  options: { size: Pick<SessionsAroundSize, "past" | "next">; page: number; pageSize: number },
): SessionListPart<Entry> {
  const { page, pageSize } = options;
  return {
    ...cutSessionsAround(parts, options.size),
    between: parts
      .flatMap((part) => part.between)
      .sort(byStart)
      .slice((page - 1) * pageSize, page * pageSize),
    total: parts.reduce((sum, part) => sum + part.total, 0),
  };
}

/** The union of several places' lists, cut again to one list's size. Pure. */
export function cutSessionsAround<Entry extends SessionEntry<OverviewSession>>(
  places: SessionsAround<Entry>[],
  size: Pick<SessionsAroundSize, "past" | "next">,
): SessionsAround<Entry> {
  const live = (entry: Entry) => (entry.displayStatus === "LIVE" ? 1 : 0);
  return {
    next: places
      .flatMap((place) => place.next)
      .sort((a, b) => live(b) - live(a) || byStart(a, b))
      .slice(0, size.next),
    past: places
      .flatMap((place) => place.past)
      .sort((a, b) => byStart(b, a))
      .slice(0, size.past),
  };
}
