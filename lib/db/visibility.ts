// Relative import on purpose — `npm run check:visibility` exercises this
// module directly, outside the Next.js runtime (same reasoning as
// lib/db/analytics.ts and lib/db/organizations.ts).
import { addDays, centreTimeZone, dateKey, monthToDateUtc, todayInTimezone } from "../scheduling.ts";

/**
 * The data-visibility windows (M19, split in U6 — docs/00-master-product-spec.md
 * §5.1 "Data visibility window", docs/01-data-model.md §7). Two per-branch
 * day counts bind the centre-side roles (OWNER/MANAGER/RECEPTIONIST/
 * ACCOUNTANT), each a *rolling* window ending today — a centre widening one,
 * or a platform admin's bypass, takes effect on the very next request with
 * nothing to backfill:
 * - the **centre window** (`CenterSettings.centerDataVisibilityDays`, 1–365,
 *   default 365) — the centre's own analytics, money, sessions and
 *   attendance: `visibilityWindowFloor`, and the floor `scoped(ctx)` injects;
 * - the **teacher window** (`CenterSettings.teacherDataVisibilityDays`, 1–30,
 *   default 30) — reads about one teacher: the Analytics teacher breakdown
 *   and every Analytics view filtered to a teacher
 *   (`teacherVisibilityWindowFloor`). Independent of the centre window — it
 *   neither caps nor is capped by it (decided with Kamal, 29 Oct).
 *
 * TEACHER/STUDENT/PARENT reads are never windowed by either — a teacher's
 * own portal is limited only by their own `User.teacherHistoryDays`
 * preference (`teacherHistoryFloor`). Settlement/payout records and audit
 * logs are carved out and must never call this at all (`scoped(ctx).
 * settlements`/`auditLogs` — see lib/db/scoped.ts); refunds are windowed.
 *
 * SEC-62 (SYS): the floor lives in the scoped helpers alongside `centerId` —
 * `scoped(ctx)` injects `centreReadFloor(ctx)` into every session, attendee,
 * attendance-change, payment and expense read, and only
 * `scopedIgnoringVisibilityWindow(ctx, reason)` (writers' integrity checks,
 * settlement and audit reads) reads past it.
 */
export const DEFAULT_CENTER_VISIBILITY_DAYS = 365;
export const DEFAULT_TEACHER_VISIBILITY_DAYS = 30;
/** The caps the server enforces on each window (lib/validation/settings.ts, admin.ts). */
export const MAX_CENTER_VISIBILITY_DAYS = 365;
export const MAX_TEACHER_VISIBILITY_DAYS = 30;
/** `User.teacherHistoryDays`: 0 = all history; otherwise 1 to this many days. */
export const MAX_TEACHER_HISTORY_DAYS = 3650;

/** The branch settings the windows read — a full `CenterSettings` satisfies it. */
export type VisibilitySettings = {
  centerDataVisibilityDays: number;
  teacherDataVisibilityDays: number;
  timezone: string;
};

/**
 * A minimal, structural slice of `TenantContext` (`lib/auth/tenant.ts`) — a
 * real `TenantContext` satisfies this directly (its `settings` is a full
 * `CenterSettings | null`), and a gate script can build one without
 * constructing a whole fake tenant context just to reach the two windows
 * and the timezone.
 */
type VisibilityAwareContext = {
  isPlatformAdmin: boolean;
  settings: VisibilitySettings | null;
};

/**
 * "Today minus `days`" in the branch's calendar, or `null` for a platform
 * admin (spec §3: "Super Admin ... Bypasses the data-visibility window").
 *
 * R7b: counts back from the **centre's** calendar day (`todayInTimezone`), so
 * the floor flips at the centre's midnight, not UTC's.
 */
function floorFor(ctx: VisibilityAwareContext, days: number, now: Date): Date | null {
  if (ctx.isPlatformAdmin) return null;
  return addDays(todayInTimezone(centreTimeZone(ctx.settings), now), -days);
}

/**
 * The **centre window** floor: the oldest date a centre-side role may read
 * the centre's own analytics, money, sessions and attendance for, or `null`
 * when unbounded. A centre with no `CenterSettings` row yet (should not
 * happen post-M2) falls back to `DEFAULT_CENTER_VISIBILITY_DAYS` and the
 * default timezone.
 */
export function visibilityWindowFloor(
  ctx: VisibilityAwareContext,
  now: Date = new Date(),
): Date | null {
  return floorFor(ctx, ctx.settings?.centerDataVisibilityDays ?? DEFAULT_CENTER_VISIBILITY_DAYS, now);
}

/**
 * The **teacher window** floor (U6): the oldest date a centre-side role may
 * read about one teacher for — the Analytics teacher breakdown and every
 * Analytics view filtered to a teacher. Falls back to
 * `DEFAULT_TEACHER_VISIBILITY_DAYS` without a settings row.
 */
export function teacherVisibilityWindowFloor(
  ctx: VisibilityAwareContext,
  now: Date = new Date(),
): Date | null {
  return floorFor(ctx, ctx.settings?.teacherDataVisibilityDays ?? DEFAULT_TEACHER_VISIBILITY_DAYS, now);
}

/**
 * The teacher portal's own floor (U6): `User.teacherHistoryDays` back from
 * the branch's today, or `null` at 0 (all history, the default). The
 * teacher's preference only — it never reads either centre window and no
 * centre-side read consults it.
 */
export function teacherHistoryFloor(
  historyDays: number,
  timeZone: string,
  now: Date = new Date(),
): Date | null {
  if (historyDays <= 0) return null;
  return addDays(todayInTimezone(timeZone, now), -historyDays);
}

/**
 * An assistant's floor at one branch (W7b, D-W19, D-W37): the **stricter**
 * (later) of the branch's teacher window (`teacherDataVisibilityDays`, the
 * centre's limit on reads about one teacher) and the teacher's own
 * `teacherHistoryDays` preference when set. Never `null`: the branch window
 * always binds an assistant (a platform admin's bypass is theirs alone, and an
 * assistant is never one through the link). Applied in the data layer and the
 * assistant's reads, never only in the UI (rule 9).
 */
export function assistantReadFloor(
  input: { settings: VisibilitySettings | null; teacherHistoryDays: number },
  now: Date = new Date(),
): Date {
  const zone = centreTimeZone(input.settings);
  const branchDays = input.settings?.teacherDataVisibilityDays ?? DEFAULT_TEACHER_VISIBILITY_DAYS;
  const branchFloor = addDays(todayInTimezone(zone, now), -branchDays);
  const teacherFloor = teacherHistoryFloor(input.teacherHistoryDays, zone, now);
  return teacherFloor && teacherFloor.getTime() > branchFloor.getTime() ? teacherFloor : branchFloor;
}

/** The roles the window binds — the centre-side ERP roles (docs/01 §7). */
const CENTRE_SIDE_ROLES: ReadonlySet<string> = new Set(["OWNER", "MANAGER", "RECEPTIONIST", "ACCOUNTANT"]);

/**
 * The floor `scoped(ctx)` injects into every session, attendee, attendance-
 * change, payment and expense read (SEC-62, CLAUDE.md rule 9): the centre
 * window floor for a centre-side role, `null` (unbounded) for a platform
 * admin and for a TEACHER/STUDENT/PARENT context, whose reads are never
 * windowed by a centre.
 */
export function centreReadFloor(
  ctx: VisibilityAwareContext & { role: string },
  now: Date = new Date(),
): Date | null {
  if (!CENTRE_SIDE_ROLES.has(ctx.role)) return null;
  return visibilityWindowFloor(ctx, now);
}

/**
 * The report for the parent alone (FIX2, D-FIX2-9; ADD4's four staff and
 * teacher pages): it always reaches back to the 1st of last month, so "last
 * month" is a whole month even where the reader's own window is shorter. A
 * longer window stays as it is, and no limit stays no limit. No other page, and
 * nothing about money, may use this floor.
 */
export function parentReportFloor(floor: Date | null, settings: Pick<VisibilitySettings, "timezone"> | null, now: Date = new Date()): Date | null {
  if (!floor) return null;
  const thisMonth = monthToDateUtc(todayInTimezone(centreTimeZone(settings), now)).start;
  const lastMonth = monthToDateUtc(addDays(thisMonth, -1)).start;
  return floor < lastMonth ? floor : lastMonth;
}

/** Whether `date` falls on or after the window floor — always true when unbounded. */
export function isWithinVisibilityWindow(date: Date, floor: Date | null): boolean {
  return !floor || date.getTime() >= floor.getTime();
}

/**
 * Raises `range.start` up to the window floor when the caller's requested
 * range reaches further back than that — never narrows a range that was
 * already inside the window. This is the enforcement point for every
 * date-filterable list/aggregate (Sessions, Analytics, Expenses, and the
 * teacher portal's own history): the filter itself (`resolveSharedDateFilter`)
 * accepts any `from`/`to` a request supplies, by design (docs/01 §7 "a direct
 * URL or API call must not bypass it") — clamping happens here, once, right
 * before the range reaches a query. The caller picks the floor for the read
 * (U6): `visibilityWindowFloor` for the centre's own data,
 * `teacherVisibilityWindowFloor` for a read about one teacher,
 * `teacherHistoryFloor` in the teacher portal.
 */
export function clampRangeToVisibility<T extends { start: Date; end: Date }>(
  range: T,
  floor: Date | null,
): T {
  if (!floor || range.start.getTime() >= floor.getTime()) return range;
  return { ...range, start: floor };
}

/**
 * When an expense may be dated (SEC-2b, D-24, SEC-51): backdated **within**
 * the centre window (U6: expenses are the centre's own money — a late-entered
 * receipt is legitimate), never older than the window floor (a period the
 * centre can no longer see), never in the future, all in the centre's
 * calendar. A platform admin has no floor.
 */
export function expenseDateError(
  ctx: VisibilityAwareContext,
  date: Date,
  now: Date = new Date(),
): "futureDate" | "beforeWindow" | null {
  const today = todayInTimezone(centreTimeZone(ctx.settings), now);
  if (dateKey(date) > dateKey(today)) return "futureDate";
  const floor = visibilityWindowFloor(ctx, now);
  if (floor && date < floor) return "beforeWindow";
  return null;
}
