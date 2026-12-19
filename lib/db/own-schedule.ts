import type { Prisma, PrismaClient, SessionStatus } from "@prisma/client";

// Relative imports on purpose: `npm run check:workspaces` and
// `check:teacher-portal` run this module outside the Next.js runtime.
import { branchName } from "../branch-name.ts";
import { ROUTES } from "../routes.ts";
import { addDays, dateKey, timeRangesOverlap } from "../scheduling.ts";
import { sessionDisplayName } from "../session-label.ts";
import { ACCESSIBLE_CENTER } from "./platform.ts";
import { NOT_MOVED_SESSION, OPEN_CLASS_SESSION } from "./slot-conflicts.ts";
import type { OwnOverlap } from "../validation/own-schedule.ts";
import { scopedWhere } from "./tenant-scope.ts";
import { ownedWorkspaceWhere } from "./workspaces.ts";

/**
 * The teacher's own-schedule warning (AA10, T32, D-AA10-4; docs/02 §11
 * "Busy times"). When a teacher writes a slot in their workspace — a class's
 * schedule, a session, a reschedule — or files a class or session request to
 * a branch, this reads **their own** sessions everywhere they teach and asks
 * "do you already have something then?". It is:
 *
 * - **the teacher's own data only** — sessions whose `teacherId` is the
 *   teacher, at each branch where they hold an ACTIVE TEACHER membership
 *   (accessible branches only) and in each PERSONAL workspace they own. Never
 *   another teacher's session, never a room;
 * - **a union of per-centre scoped reads** (CLAUDE.md rule 1) — one
 *   `scopedWhere(centerId, …)` per place, merged in memory, never one `where`
 *   across centres;
 * - **a warning, never a refusal** — the action shows it with "Continue
 *   anyway" and writes as soon as the teacher confirms. Nothing is audited:
 *   it is the teacher's own diary, not the branch's double-booking (R3's
 *   room/teacher conflict at a branch is unchanged, and a branch never sees
 *   where else the teacher works — backlog entry 2 still stands for branches);
 * - the same occupancy as R3: a cancelled session, a moved original and a
 *   deactivated class's open sessions occupy nothing.
 *
 * Where the write happens is left out when the engine there already checks
 * the same teacher (`excludeCenterId` — a workspace's own WARN conflicts), so
 * a clash is never listed twice.
 */

type Db = PrismaClient | Prisma.TransactionClient;

const CANCELLED: SessionStatus = "CANCELLED";

/** At most this many overlaps are named; the rest are counted. */
export const OWN_OVERLAPS_SHOWN = 5;

/** What is about to be written: one dated slot, or a weekly slot over a period. */
export type OwnScheduleWindow =
  | { kind: "dated"; date: Date; startTime: string; endTime: string }
  | { kind: "weekly"; dayOfWeek: number; startTime: string; endTime: string; from: Date; to: Date };

/** One of the teacher's own sessions that overlaps — print-ready, in the reader's language (lib/validation/own-schedule.ts). */
export type { OwnOverlap };

export type OwnOverlapResult = { overlaps: OwnOverlap[]; total: number };

/** The places a teacher's own sessions live: branches they teach at, and workspaces they own. */
export async function teacherPlaces(
  db: Db,
  teacherUserId: string,
): Promise<{ id: string; kind: "branch" | "workspace"; name: string; nameEn: string | null; color: string | null }[]> {
  const [branches, workspaces] = await Promise.all([
    db.membership.findMany({
      where: { userId: teacherUserId, role: "TEACHER", active: true, center: ACCESSIBLE_CENTER },
      select: { center: { select: { id: true, name: true, nameEn: true } } },
    }),
    db.center.findMany({ where: ownedWorkspaceWhere(teacherUserId), select: { id: true, name: true, color: true } }),
  ]);
  return [
    ...branches.map(({ center }) => ({ id: center.id, kind: "branch" as const, name: center.name, nameEn: center.nameEn, color: null })),
    ...workspaces.map((workspace) => ({ id: workspace.id, kind: "workspace" as const, name: workspace.name, nameEn: null, color: workspace.color })),
  ];
}

function windowRange(windows: readonly OwnScheduleWindow[]): { from: Date; to: Date } | null {
  if (windows.length === 0) return null;
  let from: Date | null = null;
  let to: Date | null = null;
  for (const window of windows) {
    const start = window.kind === "dated" ? window.date : window.from;
    const end = window.kind === "dated" ? window.date : window.to;
    if (!from || start < from) from = start;
    if (!to || end > to) to = end;
  }
  return from && to && from <= to ? { from, to } : null;
}

function overlapsWindow(row: { date: Date; startTime: string; endTime: string }, window: OwnScheduleWindow): boolean {
  if (!timeRangesOverlap(row.startTime, row.endTime, window.startTime, window.endTime)) return false;
  if (window.kind === "dated") return dateKey(row.date) === dateKey(window.date);
  return row.date.getUTCDay() === window.dayOfWeek && row.date >= window.from && row.date <= window.to;
}

/**
 * The teacher's own sessions that overlap any of `windows`, earliest first.
 * `excludeCenterId` leaves out the place being written (its engine already
 * checks the same teacher); `excludeSessionId` the session being moved;
 * `excludeClassGroupId` the class being edited.
 */
export async function ownScheduleOverlaps(
  db: Db,
  input: {
    teacherUserId: string;
    windows: readonly OwnScheduleWindow[];
    locale: string;
    excludeCenterId?: string | null;
    excludeSessionId?: string | null;
    excludeClassGroupId?: string | null;
    /** A weekly window over a long period: read no further than this many days (a class's period is ≤ 400). */
    horizonDays?: number;
  },
): Promise<OwnOverlapResult> {
  const range = windowRange(input.windows);
  if (!range) return { overlaps: [], total: 0 };
  const to = input.horizonDays ? new Date(Math.min(range.to.getTime(), addDays(range.from, input.horizonDays).getTime())) : range.to;
  const places = (await teacherPlaces(db, input.teacherUserId)).filter((place) => place.id !== input.excludeCenterId);

  const perPlace = await Promise.all(
    places.map(async (place) => {
      const rows = await db.session.findMany({
        where: scopedWhere(place.id, {
          teacherId: input.teacherUserId,
          date: { gte: range.from, lte: to },
          status: { not: CANCELLED },
          ...NOT_MOVED_SESSION,
          AND: [
            OPEN_CLASS_SESSION,
            ...(input.excludeSessionId ? [{ NOT: { id: input.excludeSessionId } }] : []),
            ...(input.excludeClassGroupId
              ? [{ OR: [{ classGroupId: null }, { classGroupId: { not: input.excludeClassGroupId } }] }]
              : []),
          ],
        }),
        select: {
          id: true,
          date: true,
          startTime: true,
          endTime: true,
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
        orderBy: [{ date: "asc" }, { startTime: "asc" }],
      });
      return rows
        .filter((row) => input.windows.some((window) => overlapsWindow(row, window)))
        .map(
          (row): OwnOverlap => ({
            sessionId: row.id,
            className: sessionDisplayName(input.locale, row),
            placeName: place.kind === "branch" ? branchName(place, input.locale) : place.name,
            placeKind: place.kind,
            placeColor: place.color,
            date: dateKey(row.date),
            startTime: row.startTime,
            endTime: row.endTime,
            href: place.kind === "branch" ? ROUTES.teacherSession(row.id) : ROUTES.teacherWorkspaceSession(place.id, row.id),
          }),
        );
    }),
  );
  const all = perPlace.flat().sort((a, b) => a.date.localeCompare(b.date) || a.startTime.localeCompare(b.startTime));
  return { overlaps: all.slice(0, OWN_OVERLAPS_SHOWN), total: all.length };
}
