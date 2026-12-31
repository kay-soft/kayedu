import type { PrismaClient } from "@prisma/client";
// Relative imports and an injected client, like `scoped.ts`: `npm run
// check:approvals` calls these directly, outside the Next.js runtime.
import { prisma as sharedClient } from "./client.ts";
import { scopedWith, type ScopeContext } from "./scoped.ts";

/**
 * How many requests wait at this branch, by kind (F7) — the one source the
 * Approvals tabs and the sidebar badge both read, so the number on a tab, the
 * number on the badge and the rows in the queue cannot disagree. Each figure
 * is a centre-scoped count over exactly the `where` its queue lists with
 * (`lib/db/scoped.ts`); the branch's counts are never summed across centres.
 */
export type PendingApprovalCounts = {
  classRequests: number;
  sessionRequests: number;
  /** Y10 (D-Y10): reschedule, cancel and end-class requests (a withdrawn one is CANCELLED and not counted). */
  scheduleChanges: number;
  /** ADD6 (D-ADD6-2): teachers asking to bring private students of their own. */
  privateStudents: number;
  enrolments: number;
  bookings: number;
  total: number;
};

/** The branch's `/approvals` (permission `approvals.manage`). */
export async function pendingApprovalCounts(
  ctx: ScopeContext,
  client: PrismaClient = sharedClient,
  options: { now?: Date } = {},
): Promise<PendingApprovalCounts> {
  const db = scopedWith(client, ctx);
  // Z13 (D-Z13): account claims are gone — no count of them here or on the badge.
  const [byType, enrolments, bookings] = await Promise.all([
    db.changeRequests.countPendingByType(),
    db.reservations.countPending(),
    db.sessionBookings.countPending({ now: options.now }),
  ]);
  return {
    classRequests: byType.newClass,
    sessionRequests: byType.newSession,
    scheduleChanges: byType.scheduleChanges,
    privateStudents: byType.privateStudents,
    enrolments,
    bookings,
    total: byType.newClass + byType.newSession + byType.scheduleChanges + byType.privateStudents + enrolments + bookings,
  };
}

export type PendingTeacherApprovalCounts = {
  enrolments: number;
  bookings: number;
  total: number;
};

/**
 * A teacher's own queue (`reservation.manage.own`): pinned to the classes
 * `teacherUserId` teaches — never another teacher's, never a class request,
 * which is the branch's decision.
 */
export async function pendingTeacherApprovalCounts(
  ctx: ScopeContext,
  teacherUserId: string,
  client: PrismaClient = sharedClient,
  options: { now?: Date } = {},
): Promise<PendingTeacherApprovalCounts> {
  const db = scopedWith(client, ctx);
  const [enrolments, bookings] = await Promise.all([
    db.reservations.countPendingForTeacher(teacherUserId),
    db.sessionBookings.countPending({ teacherId: teacherUserId, now: options.now }),
  ]);
  return { enrolments, bookings, total: enrolments + bookings };
}
