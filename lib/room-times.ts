import { isValidTimeRange, parseTimeToMinutes, timeRangesOverlap } from "./scheduling.ts";

/**
 * BUG2 (note 2, D-BUG2-1) — **when a busy room can hold this session.** Pure:
 * the read is `lib/db/room-availability.ts`, the only caller.
 *
 * The first start from the session's own start on, with a free gap as long as
 * the session, that ends by closing time. A two-hour session at 1:00 in a room
 * taken 1:00 to 1:30 and 2:00 to 3:00 fits from 3:00, not from 1:30. Rooms used
 * together are one list of taken times, so they are free only when all are.
 */

export type TimeRange = { startTime: string; endTime: string };

/** A day with no closing time set, or open until midnight, ends here. */
export const END_OF_DAY = "23:59";

/** On the day itself, the next start offered is on a 5-minute step. */
const STEP_MINUTES = 5;

/** Minutes since midnight as "HH:mm". */
export const timeOf = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;

export function minutesOf(slot: TimeRange): number {
  return parseTimeToMinutes(slot.endTime) - parseTimeToMinutes(slot.startTime);
}

/** The end of a session as long as `slot`, moved to start at `startTime`. */
export function movedEnd(slot: TimeRange, startTime: string): string {
  return timeOf(parseTimeToMinutes(startTime) + minutesOf(slot));
}

export type FreeSearch = {
  slot: TimeRange;
  /** Every booking of the room set on the day (or on any of the days). */
  taken: readonly TimeRange[];
  opensAt?: string | null;
  closesAt?: string | null;
  /** The branch's minutes since midnight, when the session is today: never a time already gone. */
  nowMinutes?: number | null;
};

/** The first start that fits, "HH:mm"; null = not free for the rest of the day. */
export function nextFreeStart({ slot, taken, opensAt, closesAt, nowMinutes }: FreeSearch): string | null {
  if (!isValidTimeRange(slot.startTime, slot.endTime)) return null;
  const length = minutesOf(slot);
  const until = parseTimeToMinutes(closesAt ?? END_OF_DAY);
  const earliest = Math.max(
    parseTimeToMinutes(slot.startTime),
    opensAt ? parseTimeToMinutes(opensAt) : 0,
    nowMinutes == null ? 0 : Math.ceil(nowMinutes / STEP_MINUTES) * STEP_MINUTES,
  );
  const busy = taken
    .map((range) => ({ from: parseTimeToMinutes(range.startTime), to: parseTimeToMinutes(range.endTime) }))
    .sort((a, b) => a.from - b.from);
  let start = earliest;
  for (const range of busy) {
    if (range.to <= start) continue;
    if (range.from >= start + length) break;
    start = range.to;
  }
  return start + length <= until ? timeOf(start) : null;
}

/**
 * BUG10 (D-BUG10-3) — every free stretch of a room set on one day, each at least
 * `atLeast` minutes long: from a start `nextFreeStart` gives, until the next
 * booking or closing time. So a room the Schedule page calls free from 3:00 is
 * the room the New session form calls free from 3:00: one rule, asked again
 * after each booking.
 */
export function freeRanges({
  taken,
  opensAt,
  closesAt,
  nowMinutes,
  atLeast,
}: Omit<FreeSearch, "slot"> & { atLeast: number }): TimeRange[] {
  const until = parseTimeToMinutes(closesAt ?? END_OF_DAY);
  const starts = taken.map((range) => parseTimeToMinutes(range.startTime));
  const ranges: TimeRange[] = [];
  let from = opensAt ? parseTimeToMinutes(opensAt) : 0;
  while (from + atLeast <= until) {
    const slot = { startTime: timeOf(from), endTime: timeOf(from + atLeast) };
    const startTime = nextFreeStart({ slot, taken, opensAt, closesAt, nowMinutes });
    if (startTime === null) break;
    const start = parseTimeToMinutes(startTime);
    const end = Math.min(until, ...starts.filter((minute) => minute > start));
    ranges.push({ startTime, endTime: timeOf(end) });
    from = end;
  }
  return ranges;
}

/** Whether the room set is taken at any moment of the session. */
export function isTaken(slot: TimeRange, taken: readonly TimeRange[]): boolean {
  return taken.some((range) => timeRangesOverlap(slot.startTime, slot.endTime, range.startTime, range.endTime));
}

/** Minutes left until `time`, counted from the branch's clock when the answer was given; never negative. */
export function minutesUntil(time: string, nowMinutes: number, elapsedMinutes = 0): number {
  return Math.max(0, parseTimeToMinutes(time) - nowMinutes - elapsedMinutes);
}
