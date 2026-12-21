import type { CenterLifecycleState, Prisma, PrismaClient, Role } from "@prisma/client";

// Relative imports on purpose: `check:admin` exercises this module directly,
// outside the Next.js runtime.
import { BILLING_TIMEZONE, billingToday, shiftDay } from "../billing.ts";
import { dateKey, dayMarker, weekRangeUtc } from "../scheduling.ts";
import { isPlatformAdminUser } from "./catalog-admin.ts";
import { ACCESSIBLE_LIFECYCLE_STATES, PLATFORM_CENTER } from "./platform.ts";

/**
 * **Branch health on `/admin/centers` (Y22, D-Y22)** — which branches need
 * help. For every branch (`PLATFORM_CENTER`, so `BRANCH_ONLY` — never a
 * PERSONAL workspace, rule 13): the last session held, the last staff
 * sign-in, active students, sessions this week, and an onboarding checklist
 * (rooms, classes, teachers, payment methods — AA1 dropped "first session
 * held"). The checklist is information only: whether a branch is on Explore is
 * its lifecycle state and its own listing switch (`publicBranchWhere`). Counts and
 * dates only — one `groupBy` per figure across the platform, the M9 shape.
 *
 * **Needs attention** — only a branch people can use (onboarding, active,
 * grace) is flagged:
 *  - `noRecentSessions` — no session held in the last 14 days (or ever);
 *  - `noRecentStaffSignIn` — no staff member signed in for 14 days (only when
 *    the sign-in times could be read);
 *  - `setupIncomplete` — an item of the checklist is still open.
 *
 * Sign-in times are Supabase's (the app keeps none — Y19's user page reads
 * the same), passed in as a port so the gate can supply its own. "Staff" =
 * the branch's live OWNER/MANAGER/RECEPTIONIST/ACCOUNTANT memberships plus its
 * organization's Owners (an Owner reaches every branch, §5.1).
 */

type Db = PrismaClient | Prisma.TransactionClient;

export const HEALTH_RECENT_DAYS = 14;
export const HEALTH_FLAGS = ["noRecentSessions", "noRecentStaffSignIn", "setupIncomplete"] as const;
export type HealthFlag = (typeof HEALTH_FLAGS)[number];

export const CHECKLIST_ITEMS = ["rooms", "classes", "teachers", "paymentMethods"] as const;
export type ChecklistItem = (typeof CHECKLIST_ITEMS)[number];

export type BranchHealth = {
  centerId: string;
  /** The day of the latest closed session, "YYYY-MM-DD". */
  lastSessionHeld: string | null;
  /** The latest sign-in of any of the branch's staff; null when none (or unknown). */
  lastStaffSignIn: Date | null;
  /** False when the sign-in times could not be read: no sign-in flag then. */
  signInKnown: boolean;
  /** Active student records with at least one ACTIVE enrolment. */
  activeStudents: number;
  /** Sessions dated this Cairo week (Sunday start), cancelled ones left out. */
  sessionsThisWeek: number;
  checklist: Record<ChecklistItem, boolean>;
  flags: HealthFlag[];
};

/** Supabase's last sign-in per login id, or null when it could not be read. */
export type SignInLookup = (authIds: readonly string[]) => Promise<ReadonlyMap<string, Date> | null>;

const STAFF_ROLES: readonly Role[] = ["OWNER", "MANAGER", "RECEPTIONIST", "ACCOUNTANT"];

/** The flags one branch carries — pure, given its figures. */
export function healthFlags(
  health: Omit<BranchHealth, "flags" | "centerId">,
  lifecycleState: CenterLifecycleState,
  now: Date,
): HealthFlag[] {
  if (!ACCESSIBLE_LIFECYCLE_STATES.includes(lifecycleState)) return [];
  const today = billingToday(now);
  const recentFrom = shiftDay(today, -HEALTH_RECENT_DAYS);
  const flags: HealthFlag[] = [];
  if (health.lastSessionHeld === null || health.lastSessionHeld < recentFrom) flags.push("noRecentSessions");
  if (
    health.signInKnown &&
    (health.lastStaffSignIn === null || health.lastStaffSignIn.getTime() < now.getTime() - HEALTH_RECENT_DAYS * 86_400_000)
  ) {
    flags.push("noRecentStaffSignIn");
  }
  if (CHECKLIST_ITEMS.some((item) => !health.checklist[item])) flags.push("setupIncomplete");
  return flags;
}

/** Every branch's health, keyed by branch id. Platform admin only (re-checked). */
export async function platformBranchHealth(
  db: Db,
  input: { actorUserId: string | null | undefined; signIns: SignInLookup; now?: Date },
): Promise<{ ok: true; health: Map<string, BranchHealth> } | { ok: false; error: "forbidden" }> {
  if (!(await isPlatformAdminUser(db, input.actorUserId))) return { ok: false, error: "forbidden" };
  const now = input.now ?? new Date();
  const today = dayMarker(billingToday(now));
  const week = weekRangeUtc(today);
  const inBranch = { center: PLATFORM_CENTER };

  const [centers, held, thisWeek, students, rooms, classes, teachers, methods, staff] = await Promise.all([
    db.center.findMany({ where: PLATFORM_CENTER, select: { id: true, organizationId: true, lifecycleState: true } }),
    db.session.groupBy({ by: ["centerId"], where: { status: "COMPLETED", ...inBranch }, _max: { date: true } }),
    db.session.groupBy({
      by: ["centerId"],
      where: { status: { not: "CANCELLED" }, date: { gte: week.start, lte: week.end }, ...inBranch },
      _count: { _all: true },
    }),
    db.studentProfile.groupBy({
      by: ["centerId"],
      where: { active: true, enrollments: { some: { status: "ACTIVE" } }, ...inBranch },
      _count: { _all: true },
    }),
    db.room.groupBy({ by: ["centerId"], where: { active: true, ...inBranch }, _count: { _all: true } }),
    db.classGroup.groupBy({ by: ["centerId"], where: { active: true, ...inBranch }, _count: { _all: true } }),
    db.membership.groupBy({ by: ["centerId"], where: { role: "TEACHER", active: true, ...inBranch }, _count: { _all: true } }),
    db.centerPaymentMethod.groupBy({ by: ["centerId"], where: { active: true, ...inBranch }, _count: { _all: true } }),
    db.membership.findMany({
      where: { role: { in: [...STAFF_ROLES] }, active: true, removedAt: null, ...inBranch },
      select: { centerId: true, role: true, center: { select: { organizationId: true } }, user: { select: { authId: true } } },
    }),
  ]);

  const count = (rows: { centerId: string; _count: { _all: number } }[]) => new Map(rows.map((row) => [row.centerId, row._count._all]));
  const heldById = new Map(held.map((row) => [row.centerId, row._max.date ? dateKey(row._max.date) : null]));
  const weekById = count(thisWeek);
  const studentsById = count(students);
  const roomsById = count(rooms);
  const classesById = count(classes);
  const teachersById = count(teachers);
  const methodsById = count(methods);

  // Each branch's staff logins: its own staff, plus every Owner of its organization.
  const loginsByCenter = new Map<string, Set<string>>();
  const ownerLoginsByOrg = new Map<string, Set<string>>();
  const add = (map: Map<string, Set<string>>, key: string, value: string) => map.set(key, (map.get(key) ?? new Set()).add(value));
  for (const row of staff) {
    if (!row.user.authId) continue;
    add(loginsByCenter, row.centerId, row.user.authId);
    if (row.role === "OWNER") add(ownerLoginsByOrg, row.center.organizationId, row.user.authId);
  }
  const allLogins = [...new Set(staff.map((row) => row.user.authId).filter((id): id is string => id !== null))];
  const signIns = allLogins.length > 0 ? await input.signIns(allLogins) : new Map<string, Date>();

  const health = new Map<string, BranchHealth>();
  for (const center of centers) {
    const logins = new Set([...(loginsByCenter.get(center.id) ?? []), ...(ownerLoginsByOrg.get(center.organizationId) ?? [])]);
    let lastStaffSignIn: Date | null = null;
    if (signIns) {
      for (const login of logins) {
        const at = signIns.get(login);
        if (at && (!lastStaffSignIn || at.getTime() > lastStaffSignIn.getTime())) lastStaffSignIn = at;
      }
    }
    const lastSessionHeld = heldById.get(center.id) ?? null;
    const figures = {
      lastSessionHeld,
      lastStaffSignIn,
      signInKnown: signIns !== null,
      activeStudents: studentsById.get(center.id) ?? 0,
      sessionsThisWeek: weekById.get(center.id) ?? 0,
      checklist: {
        rooms: (roomsById.get(center.id) ?? 0) > 0,
        classes: (classesById.get(center.id) ?? 0) > 0,
        teachers: (teachersById.get(center.id) ?? 0) > 0,
        paymentMethods: (methodsById.get(center.id) ?? 0) > 0,
      },
    };
    health.set(center.id, { centerId: center.id, ...figures, flags: healthFlags(figures, center.lifecycleState, now) });
  }
  return { ok: true, health };
}

/** Exposed for the page's "this week" label: the Cairo week's first and last days. */
export function healthWeek(now: Date = new Date()): { from: string; to: string; timeZone: string } {
  const week = weekRangeUtc(dayMarker(billingToday(now)));
  return { from: dateKey(week.start), to: dateKey(week.end), timeZone: BILLING_TIMEZONE };
}
