/**
 * The single owner of "which rooms does this class/session use, may they be
 * combined, and how many seats do they add up to" (R3, docs/00 §5.1
 * "Joinable rooms / room sets", docs/02 §11). CLAUDE.md rule 10: there is no
 * second implementation of any of these anywhere — the class form, the
 * session room picker, the enrolment cap, the class-sessions engine and the
 * conflict check all call in here.
 *
 * A room set is one **primary** room plus zero or more **extra** rooms. Every
 * extra must be linked to the primary (`RoomLink`) — a star around the
 * primary, not a transitive closure: with A-B and B-C linked, A+C is not a
 * valid set unless A-C is linked too, and neither is A+B+C with A primary.
 *
 * Deliberately free of runtime imports, like `lib/scheduling.ts` and
 * `lib/capacity.ts`: `npm run check:rooms` exercises it directly.
 */

/** One stored link. Order does not matter to any reader here. */
export type RoomLinkPair = { roomAId: string; roomBId: string };

/**
 * The normalized storage order of a pair (R3: each pair is stored once,
 * `roomAId < roomBId`, compared as strings). `null` for a self-pair, which
 * is never a valid link.
 */
export function normalizeRoomPair(
  first: string,
  second: string,
): { roomAId: string; roomBId: string } | null {
  if (first === second) return null;
  return first < second
    ? { roomAId: first, roomBId: second }
    : { roomAId: second, roomBId: first };
}

/** Every room id `roomId` is directly linked to. */
export function linkedRoomIds(roomId: string, links: readonly RoomLinkPair[]): Set<string> {
  const linked = new Set<string>();
  for (const link of links) {
    if (link.roomAId === roomId) linked.add(link.roomBId);
    else if (link.roomBId === roomId) linked.add(link.roomAId);
  }
  return linked;
}

/**
 * The full set of rooms a class/session occupies: the primary first, then
 * each extra once, never the primary twice. No primary means no rooms at
 * all — extras without a primary are meaningless and are dropped.
 */
export function effectiveRoomIds(
  primaryId: string | null | undefined,
  extraIds: readonly string[] = [],
): string[] {
  if (!primaryId) return [];
  const ids = [primaryId];
  for (const id of extraIds) {
    if (id && !ids.includes(id)) ids.push(id);
  }
  return ids;
}

/**
 * Seats across a room set: the sum of the rooms' capacities. A room with
 * capacity `0` means "no capacity configured" — and it makes the **whole
 * set** uncapped (returns `0`), because a set that includes an unlimited
 * room has no finite seat count to enforce. An empty set (a class with no
 * room) is uncapped too. `0` is the codebase-wide "unlimited" convention
 * (`lib/capacity.ts`'s `isAtCapacity`).
 */
export function effectiveCapacity(rooms: readonly { capacity: number }[]): number {
  if (rooms.length === 0) return 0;
  let total = 0;
  for (const room of rooms) {
    if (room.capacity <= 0) return 0;
    total += room.capacity;
  }
  return total;
}

export type RoomCombinationError = "duplicateExtra" | "extraIsPrimary" | "notLinked" | "noPrimary";

/**
 * Why a proposed set is invalid, or `null` when it is valid. Valid = a
 * primary is chosen whenever there are extras, no extra repeats or equals
 * the primary, and **every extra is linked to the primary** (star, not
 * transitive).
 */
export function combinationError(
  primaryId: string | null | undefined,
  extraIds: readonly string[],
  links: readonly RoomLinkPair[],
): RoomCombinationError | null {
  if (extraIds.length === 0) return null;
  if (!primaryId) return "noPrimary";
  const seen = new Set<string>();
  const linked = linkedRoomIds(primaryId, links);
  for (const id of extraIds) {
    if (id === primaryId) return "extraIsPrimary";
    if (seen.has(id)) return "duplicateExtra";
    seen.add(id);
    if (!linked.has(id)) return "notLinked";
  }
  return null;
}

export function isValidCombination(
  primaryId: string | null | undefined,
  extraIds: readonly string[],
  links: readonly RoomLinkPair[],
): boolean {
  return combinationError(primaryId, extraIds, links) === null;
}

/**
 * Y6 (D-Y06) — "Allow more students than the room holds". Stored on the
 * class as `overCapacityEnabled` and `maxStudents` (null or 0 = no limit).
 */
export type ClassSeatSettings = {
  overCapacityEnabled: boolean;
  maxStudents: number | null;
};

/**
 * **The class's seat limit — the one function** (Y6, D-Y06; CLAUDE.md rule
 * 10). Every seat check calls it: instant enrolment, a reservation confirm,
 * the staff Enrol action (all through `claimClassSeat`), single-session
 * booking at request and at confirm, and the seat statuses Discover and
 * Explore show. `0` means no limit (`lib/capacity.ts`'s `isAtCapacity`).
 *
 * - Off: the room set's summed capacity (`effectiveCapacity`; 0 = a room with
 *   no capacity set, or no room — uncapped), as since R3.
 * - On: `maxStudents`, or no limit when it is null or 0. Never **below** the
 *   room set's capacity — the switch only ever allows more (a room enlarged
 *   after the class was saved raises the limit with it) — and an uncapped
 *   room set stays uncapped.
 */
export function classSeatLimit(roomSetCapacity: number, settings: ClassSeatSettings): number {
  const rooms = roomSetCapacity > 0 ? roomSetCapacity : 0;
  if (!settings.overCapacityEnabled || rooms === 0) return rooms;
  const max = settings.maxStudents ?? 0;
  if (max <= 0) return 0;
  return Math.max(max, rooms);
}

/**
 * Y16 (D-Y16) — a revision's seats: its own `seatLimit` when set (it may be
 * above the room set — a hall), else its room set's capacity; 0 = uncapped.
 */
export function revisionSeatLimit(seatLimit: number | null, roomSetCapacity: number): number {
  if (seatLimit !== null && seatLimit > 0) return seatLimit;
  return roomSetCapacity > 0 ? roomSetCapacity : 0;
}

/** Y6 — a count above what the room set physically holds (the amber "over the room's capacity"). */
export function isOverRoomCapacity(count: number, roomSetCapacity: number): boolean {
  return roomSetCapacity > 0 && count > roomSetCapacity;
}

/** The largest "Maximum students" a class may set. */
export const MAX_CLASS_STUDENTS = 10_000;

export type ClassSeatSettingsError = "maxStudentsBelowRoom" | "invalidMaxStudents";

/**
 * Why a class's over-capacity settings are refused, or null. With the switch
 * on, `maxStudents` is a whole number, 0 (no limit) or at least the room
 * set's capacity. Off, nothing is checked (the value is not stored).
 */
export function classSeatSettingsError(
  roomSetCapacity: number,
  settings: ClassSeatSettings,
): ClassSeatSettingsError | null {
  if (!settings.overCapacityEnabled) return null;
  const max = settings.maxStudents;
  if (max === null || !Number.isInteger(max) || max < 0 || max > MAX_CLASS_STUDENTS) return "invalidMaxStudents";
  if (max > 0 && roomSetCapacity > 0 && max < roomSetCapacity) return "maxStudentsBelowRoom";
  return null;
}
