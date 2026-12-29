// Relative import on purpose: `check:student-portal` exercises this module
// directly, outside the Next.js runtime (same reasoning as lib/scheduling.ts).
// No Prisma import: this is the overlap rule, not a query.
import { dateKey, timeRangesOverlap, type WeeklySlotRow } from "./scheduling.ts";

/**
 * **The student's own schedule clashes (Y17, D-Y17 item 3 — delivers backlog
 * entry 15 within the student's own data).** Before a student enrols, asks to
 * join, or books a session or a revision, the confirmation checks what they
 * are already committed to: their ACTIVE enrolments (branch and private
 * classes, read through their own profiles) and their CONFIRMED single-session
 * bookings. It only ever **warns** — nothing here refuses, and no staff flow
 * calls it. Nothing of it is shown to a branch. What a branch is asked when it
 * adds a student is its own, narrower question (FIX1, `lib/db/add-clashes.ts`).
 *
 * Times are compared as wall-clock times (each branch stores its own local
 * "16:00"); every branch in the product is on Cairo time today, and a student
 * comparing two branches compares the times printed on them.
 */

/** A class the student is enrolled in: its weekly slots over its period. */
export type BusyClass = {
  kind: "class";
  centerId: string;
  classGroupId: string;
  /** "English · Grade 10". */
  label: string;
  /** The branch's name, or the workspace's for a private class. */
  place: string;
  privateClass: boolean;
  /** The private class's teacher (the message names them instead of a branch). */
  teacherName: string | null;
  slots: WeeklySlotRow[];
  startDate: Date;
  endDate: Date;
};

/** A single session the student has a CONFIRMED booking on. */
export type BusyBooking = {
  kind: "booking";
  centerId: string;
  sessionId: string;
  classGroupId: string | null;
  label: string;
  place: string;
  date: Date;
  startTime: string;
  endTime: string;
};

export type StudentBusy = { classes: BusyClass[]; bookings: BusyBooking[] };

export const NO_BUSY: StudentBusy = { classes: [], bookings: [] };

/** What the student is about to join: a whole class, or one session. */
export type ClashCandidate =
  | { kind: "class"; centerId: string; classGroupId: string; slots: WeeklySlotRow[]; startDate: Date; endDate: Date }
  | {
      kind: "session";
      centerId: string;
      sessionId: string;
      classGroupId: string | null;
      date: Date;
      startTime: string;
      endTime: string;
    };

/** One thing the candidate overlaps, with the slots (or the one date) it overlaps on. */
export type StudentClash =
  | { kind: "class"; item: BusyClass; slots: WeeklySlotRow[] }
  | { kind: "booking"; item: BusyBooking };

/** `Session.date` and class periods are UTC-midnight day markers, so the weekday is the UTC one. */
function weekdayOf(day: Date): number {
  return day.getUTCDay();
}

function withinPeriod(day: Date, startDate: Date, endDate: Date): boolean {
  const key = dateKey(day);
  return key >= dateKey(startDate) && key <= dateKey(endDate);
}

function periodsOverlap(a: { startDate: Date; endDate: Date }, b: { startDate: Date; endDate: Date }): boolean {
  return dateKey(a.startDate) <= dateKey(b.endDate) && dateKey(b.startDate) <= dateKey(a.endDate);
}

function slotsOverlap(a: WeeklySlotRow, b: WeeklySlotRow): boolean {
  return a.dayOfWeek === b.dayOfWeek && timeRangesOverlap(a.startTime, a.endTime, b.startTime, b.endTime);
}

/**
 * Every enrolment and confirmed booking `candidate` overlaps. The candidate's
 * own class is never a clash with itself (a revision of a class you are in,
 * or a booking on a session of the class you are now enrolling in), and the
 * same session is never a clash with its own booking.
 */
export function findStudentClashes(busy: StudentBusy, candidate: ClashCandidate): StudentClash[] {
  const clashes: StudentClash[] = [];
  const sameClass = (classGroupId: string | null) =>
    candidate.classGroupId !== null && classGroupId === candidate.classGroupId;

  for (const item of busy.classes) {
    if (sameClass(item.classGroupId)) continue;
    if (candidate.kind === "class") {
      if (!periodsOverlap(candidate, item)) continue;
      const slots = item.slots.filter((slot) => candidate.slots.some((mine) => slotsOverlap(slot, mine)));
      if (slots.length > 0) clashes.push({ kind: "class", item, slots });
    } else {
      if (!withinPeriod(candidate.date, item.startDate, item.endDate)) continue;
      const day = weekdayOf(candidate.date);
      const slots = item.slots.filter(
        (slot) => slot.dayOfWeek === day && timeRangesOverlap(slot.startTime, slot.endTime, candidate.startTime, candidate.endTime),
      );
      if (slots.length > 0) clashes.push({ kind: "class", item, slots });
    }
  }

  for (const item of busy.bookings) {
    if (candidate.kind === "session" && item.sessionId === candidate.sessionId) continue;
    if (sameClass(item.classGroupId)) continue;
    if (candidate.kind === "class") {
      if (!withinPeriod(item.date, candidate.startDate, candidate.endDate)) continue;
      const day = weekdayOf(item.date);
      const hit = candidate.slots.some(
        (slot) => slot.dayOfWeek === day && timeRangesOverlap(slot.startTime, slot.endTime, item.startTime, item.endTime),
      );
      if (hit) clashes.push({ kind: "booking", item });
    } else if (
      dateKey(item.date) === dateKey(candidate.date) &&
      timeRangesOverlap(item.startTime, item.endTime, candidate.startTime, candidate.endTime)
    ) {
      clashes.push({ kind: "booking", item });
    }
  }

  return clashes;
}
