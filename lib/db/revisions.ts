import type { Prisma, PrismaClient, SessionBookingMode } from "@prisma/client";
// Relative imports on purpose — `npm run check:student-portal` exercises this
// module directly, outside the Next.js runtime (same as lib/db/discover.ts).
import { CATALOG_OVERRIDE_SELECT, type CatalogWithSelection } from "../catalog.ts";
import { bookingSeatStatus, type SeatStatus } from "../capacity.ts";
import { centreTimeZone, todayInTimezone } from "../scheduling.ts";
import { OPTIONAL_SESSION, type OptionalSessionKind } from "../session-kinds.ts";
import { revisionSeatsOf } from "./session-bookings.ts";
import { BOOKABLE_NOW_SELECT, isBookableNow, revisionsSeatUsage } from "./session-seats.ts";
import { scopedWhere } from "./tenant-scope.ts";

/**
 * Revisions **and exam sessions** (BUG7) on Discover and Explore (Y16, D-Y16),
 * the two optional kinds, one rule for both ("revision" below means either, and
 * `kind` says which): one branch's **upcoming** ones — each SCHEDULED, not closed, cancelled or
 * moved, has not started in its own timezone, and (a class revision) whose
 * class is still active. Booking mode Off is listed too (the page says to come
 * to the desk); a class's "accepts new students" does not apply.
 *
 * - **One branch per call**, `centerId`-scoped through `scopedWhere` (rule 1).
 *   A listing across branches is the caller's union in memory, the Discover /
 *   Explore pattern — never a `where` spanning centres.
 * - **An explicit select**, never an include: date and time, the title of a
 *   one-time revision, the catalog subject and grade (the session's own, or a
 *   class revision's class's) with this branch's own names, the teacher's id,
 *   the price, the booking mode and the seats **as a status** — the counts
 *   are read and dropped here (`bookingSeatStatus`); a number never leaves.
 * - The caller adds the teacher's name (the branch's own, rule 4) and decides
 *   who may see the branch (Explore: `LISTED_BRANCH`; Discover: `discoverableBy`).
 */

type Db = PrismaClient | Prisma.TransactionClient;

/** Revisions read per branch — the same bound Discover uses for classes. */
const REVISIONS_PER_BRANCH = 200;

function catalogRefSelect(centerId: string) {
  return {
    select: {
      id: true,
      nameAr: true,
      nameEn: true,
      selections: { where: { centerId }, select: CATALOG_OVERRIDE_SELECT, take: 1 },
    },
  } as const;
}

function revisionSelect(centerId: string) {
  return {
    id: true,
    ...BOOKABLE_NOW_SELECT,
    endTime: true,
    title: true,
    priceSnapshot: true,
    teacherId: true,
    seatLimit: true,
    bookingMode: true,
    // Capacity only (the seat status) — never a room name.
    room: { select: { capacity: true } },
    extraRooms: { select: { room: { select: { capacity: true } } } },
    subject: catalogRefSelect(centerId),
    grade: catalogRefSelect(centerId),
    educationSystem: catalogRefSelect(centerId),
    classGroup: {
      select: {
        id: true,
        teacherId: true,
        subject: catalogRefSelect(centerId),
        grade: catalogRefSelect(centerId),
        educationSystem: catalogRefSelect(centerId),
      },
    },
  } satisfies Prisma.SessionSelect;
}

type RevisionRow = Prisma.SessionGetPayload<{ select: ReturnType<typeof revisionSelect> }>;

type CatalogRef = (CatalogWithSelection & { id: string }) | null;

export type RevisionListing = {
  /** The session id. */
  id: string;
  /** BUG7 — a revision or an exam. */
  kind: OptionalSessionKind;
  centerId: string;
  /** A class revision's class (for its blocks); null for a one-time revision. */
  classGroupId: string | null;
  /** The class's teacher, for a class revision's TEACHER-scope block; null otherwise. */
  classTeacherId: string | null;
  date: Date;
  startTime: string;
  endTime: string;
  /** A one-time revision's own title; null for a class revision (its subject names it). */
  title: string | null;
  /** The session's own (one-time) or its class's subject / grade, with this branch's names. */
  subject: CatalogRef;
  grade: CatalogRef;
  educationSystem: CatalogRef;
  teacherUserId: string;
  /** Piastres — the revision's own price (`priceSnapshot`). */
  price: number;
  bookingMode: SessionBookingMode;
  seats: SeatStatus;
};

export type RevisionFilters = {
  subjectId?: string;
  gradeId?: string;
  /** AA4 */
  educationSystemId?: string;
  /** One day (a UTC-midnight day marker, like `Session.date`); else every upcoming day. */
  date?: Date;
  /** Only this teacher's revisions (a teacher profile). */
  teacherId?: string;
  /** One revision (its page). */
  sessionId?: string;
};

function revisionWhere(centerId: string, timeZone: string, now: Date, filters: RevisionFilters) {
  const today = todayInTimezone(timeZone, now);
  const and: Prisma.SessionWhereInput[] = [
    // A class revision of a deactivated class is gone with its class.
    { OR: [{ classGroupId: null }, { classGroup: { active: true } }] },
  ];
  if (filters.subjectId) {
    and.push({ OR: [{ classGroupId: null, subjectId: filters.subjectId }, { classGroup: { subjectId: filters.subjectId } }] });
  }
  if (filters.gradeId) {
    and.push({ OR: [{ classGroupId: null, gradeId: filters.gradeId }, { classGroup: { gradeId: filters.gradeId } }] });
  }
  if (filters.educationSystemId) {
    const { educationSystemId } = filters;
    and.push({ OR: [{ classGroupId: null, educationSystemId }, { classGroup: { educationSystemId } }] });
  }
  return scopedWhere(centerId, {
    ...OPTIONAL_SESSION,
    status: "SCHEDULED",
    closedAt: null,
    rescheduledToId: null,
    // The branch's own today; "not started" is then exact, per session.
    date: filters.date
      ? filters.date.getTime() < today.getTime()
        ? { lt: new Date(0) }
        : filters.date
      : { gte: today },
    ...(filters.teacherId ? { teacherId: filters.teacherId } : {}),
    ...(filters.sessionId ? { id: filters.sessionId } : {}),
    AND: and,
  } satisfies Prisma.SessionWhereInput);
}

function toListing(centerId: string, row: RevisionRow, seats: SeatStatus): RevisionListing {
  return {
    id: row.id,
    kind: row.kind === "EXAM" ? "EXAM" : "REVISION",
    centerId,
    classGroupId: row.classGroup?.id ?? null,
    classTeacherId: row.classGroup?.teacherId ?? null,
    date: row.date,
    startTime: row.startTime,
    endTime: row.endTime,
    title: row.classGroup ? null : row.title,
    subject: row.classGroup ? row.classGroup.subject : row.subject,
    grade: row.classGroup ? row.classGroup.grade : row.grade,
    educationSystem: row.classGroup ? row.classGroup.educationSystem : row.educationSystem,
    teacherUserId: row.teacherId,
    price: row.priceSnapshot,
    bookingMode: row.bookingMode ?? "OFF",
    seats,
  };
}

/**
 * One branch's upcoming revisions, soonest first, each with its seats as a
 * status. `timeZone` is the branch's own (its today bounds the read).
 */
export async function upcomingRevisionsAt(
  db: Db,
  centerId: string,
  timeZone: string,
  now: Date,
  filters: RevisionFilters = {},
): Promise<RevisionListing[]> {
  const rows = await db.session.findMany({
    where: revisionWhere(centerId, timeZone, now, filters),
    select: revisionSelect(centerId),
    orderBy: [{ date: "asc" }, { startTime: "asc" }],
    take: REVISIONS_PER_BRANCH,
  });
  const upcoming = rows.filter((row) => isBookableNow(row, now));
  const usage = await revisionsSeatUsage(
    db,
    centerId,
    upcoming.map((row) => row.id),
  );
  return upcoming.map((row) =>
    toListing(centerId, row, bookingSeatStatus(usage.get(row.id)!, revisionSeatsOf(row))),
  );
}

/** One upcoming revision at this branch, or null (gone, started, or not a revision). */
export async function upcomingRevisionById(
  db: Db,
  centerId: string,
  timeZone: string,
  sessionId: string,
  now: Date,
): Promise<RevisionListing | null> {
  const [row] = await upcomingRevisionsAt(db, centerId, timeZone, now, { sessionId });
  return row ?? null;
}

/** Whether a student's blocks hide this revision (its teacher, its class's teacher, or its class). */
export function revisionBlocked(
  revision: Pick<RevisionListing, "teacherUserId" | "classTeacherId" | "classGroupId">,
  blocked: { teacherIds: Set<string>; classGroupIds: Set<string> } | undefined,
): boolean {
  if (!blocked) return false;
  if (blocked.teacherIds.has(revision.teacherUserId)) return true;
  if (revision.classTeacherId && blocked.teacherIds.has(revision.classTeacherId)) return true;
  return revision.classGroupId !== null && blocked.classGroupIds.has(revision.classGroupId);
}

/** A branch's own timezone (its today bounds the revision read) — one scoped read. */
export async function branchTimeZone(db: Db, centerId: string): Promise<string> {
  const settings = await db.centerSettings.findUnique({ where: { centerId }, select: { timezone: true } });
  return centreTimeZone(settings);
}
