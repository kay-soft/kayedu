import type { Prisma, PrismaClient } from "@prisma/client";

// Relative imports on purpose — `check:enrollment` and `check:teacher-portal`
// call this module directly, outside the Next.js runtime.
import { formatLongDay, formatTimeRange } from "../format.ts";
import type { AddClashes } from "../grade-warning.ts";
import { dateKey, parseTimeToMinutes, timeRangesOverlap, todayInTimezone, zonedClock } from "../scheduling.ts";
import { sessionDisplayName, sessionLabelSelect } from "../session-label.ts";
import { scopedWhere } from "./tenant-scope.ts";

/**
 * FIX1 (D-FIX1-7 to -10) — **what this student already has here at the time of
 * the class or session they are being added to.** Asked before staff or a
 * teacher add a student, in the one step that asks about their grade
 * (`lib/staff-add-step.ts`, `studyQuestion`). It warns and never blocks.
 *
 * - **This branch only.** Every read carries `centerId`: another branch's class,
 *   or a teacher's private class, is never read, so nothing can hint at one.
 *   Their own account sees them all (`lib/student-clashes.ts`, the student's
 *   own question).
 * - **By the coming sessions**, not the weekly slots: a class that was moved,
 *   has a holiday or ends earlier is compared as it really is.
 * - **What counts:** the lessons of the classes they are in, and one session
 *   they hold — booked and confirmed, or checked in to. A request nobody has
 *   answered does not; nor does an optional session (a revision, an exam) of
 *   their class that they did not book.
 * - **A teacher is told the name and time only of a class or session of their
 *   own.** Of any other, only that there is one: its name never leaves here.
 */

type Db = PrismaClient | Prisma.TransactionClient;

/** What the student is being added to: the whole class, or one session. */
export type AddPlace = { kind: "class" | "session"; id: string };

/** Whose question it is: the branch's staff, or a teacher who is told less. */
export type AddReader = "branch" | { teacherUserId: string };

/** Still to come, one-time ones too: not cancelled, not closed, not moved. */
const OPEN_SESSION = { status: "SCHEDULED", closedAt: null, rescheduledToId: null } as const satisfies Prisma.SessionWhereInput;

/** A class's coming sessions are bounded by its period (`MAX_CLASS_PERIOD_DAYS`); this is only the last word. */
const MAX_SESSIONS = 1000;

const SLOT = { id: true, classGroupId: true, date: true, startTime: true, endTime: true } as const;

/** Null: nothing at that time, or nobody of this branch. */
export async function addClashes(
  db: Db,
  params: {
    centerId: string;
    studentProfileId: string;
    place: AddPlace;
    reader: AddReader;
    /** The branch's zone, for what is still coming. */
    timeZone: string;
    locale: string;
    now?: Date;
  },
): Promise<AddClashes | null> {
  const { centerId, studentProfileId, place, reader, timeZone, locale, now = new Date() } = params;
  const coming = { ...OPEN_SESSION, date: { gte: todayInTimezone(timeZone, now) } };
  const [profile, targets] = await Promise.all([
    db.studentProfile.findFirst({ where: scopedWhere(centerId, { id: studentProfileId }), select: { userId: true } }),
    db.session.findMany({
      // A class expects its students at its lessons; a revision or an exam is booked one by one.
      where: scopedWhere(centerId, place.kind === "class" ? { ...coming, classGroupId: place.id, kind: "REGULAR" as const } : { ...coming, id: place.id }),
      orderBy: [{ date: "asc" }, { startTime: "asc" }],
      take: MAX_SESSIONS,
      select: {
        ...SLOT,
        bookings: { where: { status: "CONFIRMED", student: { studentProfiles: { some: { id: studentProfileId } } } }, select: { id: true }, take: 1 },
      },
    }),
  ]);
  if (!profile || targets.length === 0) return null;
  // They booked this one session already: arriving is not being added.
  if (place.kind === "session" && targets[0]!.bookings.length > 0) return null;

  // A class's lesson that is over today is not coming any more.
  const clock = zonedClock(now, timeZone);
  const over = (row: { date: Date; endTime: string }) => dateKey(row.date) === clock.dayKey && parseTimeToMinutes(row.endTime) <= clock.minutes;
  const byDay = new Map<string, typeof targets>();
  for (const row of place.kind === "class" ? targets.filter((row) => !over(row)) : targets) {
    byDay.set(dateKey(row.date), [...(byDay.get(dateKey(row.date)) ?? []), row]);
  }
  const classGroupId = place.kind === "class" ? place.id : targets[0]!.classGroupId;

  const held = await db.session.findMany({
    where: scopedWhere(centerId, {
      ...OPEN_SESSION,
      date: { in: [...byDay.values()].map((rows) => rows[0]!.date) },
      OR: [
        { kind: "REGULAR" as const, classGroup: { enrollments: { some: { studentProfileId, status: "ACTIVE" as const } } } },
        { bookings: { some: { studentId: profile.userId, status: "CONFIRMED" as const } } },
        { attendees: { some: { studentProfileId, attendanceStatus: { not: "ABSENT" as const } } } },
      ],
    }),
    orderBy: [{ date: "asc" }, { startTime: "asc" }, { id: "asc" }],
    take: MAX_SESSIONS,
    select: { ...SLOT, teacherId: true, classGroup: { select: { teacherId: true } } },
  });
  const clashing = held.filter(
    (row) =>
      // Another session of the same class is not "another class".
      row.id !== place.id &&
      (row.classGroupId === null || row.classGroupId !== classGroupId) &&
      (byDay.get(dateKey(row.date)) ?? []).some((target) => timeRangesOverlap(target.startTime, target.endTime, row.startTime, row.endTime)),
  );
  if (clashing.length === 0) return null;

  const mayName = (row: (typeof clashing)[number]) =>
    reader === "branch" || row.teacherId === reader.teacherUserId || row.classGroup?.teacherId === reader.teacherUserId;
  // A class once, with the first time it clashes and how many more there are.
  const groups = new Map<string, { first: (typeof clashing)[number]; count: number }>();
  for (const row of clashing.filter(mayName)) {
    const key = row.classGroupId ?? row.id;
    const group = groups.get(key);
    if (group) group.count += 1;
    else groups.set(key, { first: row, count: 1 });
  }
  const firsts = [...groups.values()];
  const labels =
    firsts.length > 0
      ? await db.session.findMany({
          where: scopedWhere(centerId, { id: { in: firsts.map(({ first }) => first.id) } }),
          select: { id: true, ...sessionLabelSelect(centerId) },
        })
      : [];
  const labelOf = new Map(labels.map((row) => [row.id, sessionDisplayName(locale, row)]));
  return {
    named: firsts.map(({ first, count }) => ({
      label: labelOf.get(first.id) ?? "—",
      day: formatLongDay(first.date, locale),
      time: formatTimeRange(first.startTime, first.endTime, locale),
      more: count - 1,
    })),
    unnamed: !clashing.every(mayName),
  };
}
