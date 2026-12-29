import { Prisma, type CenterLifecycleState, type PrismaClient } from "@prisma/client";

// Relative imports on purpose: `check:admin` exercises this module directly,
// outside the Next.js runtime.
import { premiumNowWhere, yearlyPremiumNowWhere } from "../auth/premium.ts";
import { BILLING_TIMEZONE, addMonthsToDay, billingMonthRange, billingToday, owedThrough, shiftDay } from "../billing.ts";
import { premiumMonthlyValue } from "../plans.ts";
import { loadPlans } from "./plan-prices.ts";
import { dateKey, dayMarker, weekRangeUtc, zonedDateTimeToUtc } from "../scheduling.ts";
import { activePlansMonthly, organizationStandings } from "./billing.ts";
import { isPlatformAdminUser } from "./catalog-admin.ts";
import { moneyNumber, sumMoney } from "./money-sums.ts";
import { phoneCodeCounts } from "./phone-codes.ts";
import {
  PLATFORM_CENTER,
  PLATFORM_ORGANIZATION,
  platformCenterCounts,
  platformStudentCount,
  type PlatformCenterCounts,
} from "./platform.ts";

/**
 * **The admin dashboard (`/admin/platform`, Y22, D-Y22)** — how the platform
 * is doing, in one read. The M9 discipline, unchanged: every figure is an
 * aggregate, a `count`/`groupBy`, or a raw `SUM(...)::bigint` for money
 * (SEC-24) — never fetch-and-sum — over **branches only** (`PLATFORM_CENTER`,
 * which spreads `BRANCH_ONLY`; rule 13: a PERSONAL workspace's sessions,
 * payments, teachers and students are counted nowhere here). Counts and
 * totals only: no name of a person, no row of a branch's data.
 *
 * Like the M9 KPIs, a platform read spans every tenant by design (spec §3);
 * the raw money reads take the branch ids from `PLATFORM_CENTER` first, so
 * the one filter is spread there too. Days and months are Cairo's (the
 * platform default, `BILLING_TIMEZONE`).
 *
 * The admin is re-checked here (the `lib/db/billing.ts` shape).
 */

type Db = PrismaClient | Prisma.TransactionClient;

/** How many months the monthly series cover, the current one last. */
export const DASHBOARD_MONTHS = 6;
/** How many weeks the sign-up series covers, the current one last. */
export const DASHBOARD_WEEKS = 8;
/** "Most active": sessions held over the last 30 days (today included). */
export const MOST_ACTIVE_DAYS = 30;
export const MOST_ACTIVE_COUNT = 5;

/**
 * An organization's state, read from its branches: the most alive of their
 * lifecycle states (ACTIVE, then GRACE, ONBOARDING, SUSPENDED, ARCHIVED), or
 * NO_BRANCHES when it has none left (every one deleted).
 */
export const ORGANIZATION_STATES = ["ACTIVE", "GRACE", "ONBOARDING", "SUSPENDED", "ARCHIVED", "NO_BRANCHES"] as const;
export type OrganizationState = (typeof ORGANIZATION_STATES)[number];

export function organizationState(branchStates: readonly CenterLifecycleState[]): OrganizationState {
  for (const state of ORGANIZATION_STATES) if (state !== "NO_BRANCHES" && branchStates.includes(state)) return state;
  return "NO_BRANCHES";
}

export type RevenueMonth = { month: string; organizations: number; premium: number; total: number; count: number };
export type ActivityMonth = { month: string; sessionsHeld: number; payments: number; paymentsTotal: number };
export type SignupWeek = { weekStart: string; count: number };
export type ActiveBranch = {
  centerId: string;
  name: string;
  nameEn: string | null;
  organizationId: string;
  sessionsHeld: number;
  payments: number;
};

export type PlatformDashboard = {
  /** GO2 (D-GO2): WhatsApp codes KayEdu paid for — counts only, never a number. */
  phoneCodes: { today: number; month: number; failedMonth: number };
  /** Non-voided platform payments by the Cairo month they were paid in. */
  revenue: RevenueMonth[];
  /** Active plans (an organization with a live branch) at their monthly price, plus each premium account at its package's month (lib/plans.ts). */
  expectedMonthly: {
    organizations: number;
    plans: number;
    premium: number;
    premiumAccounts: number;
    /** Those on a yearly plan (BUG6). */
    premiumYearly: number;
    total: number;
  };
  /** What overdue organizations owe today: every started, unpaid period (`owedThrough`). */
  overdue: { total: number; organizations: number };
  organizations: { total: number; byState: Record<OrganizationState, number> };
  branches: PlatformCenterCounts;
  /** Accounts with an active TEACHER membership at a branch; premium = premium now (`premiumNowWhere`; a start still ahead is not counted, AA2). */
  teachers: { total: number; premium: number };
  /** Active student records at branches (the M9 KPI). */
  students: number;
  /** Accounts with an ACTIVE child link to a student who has an active record at a branch. */
  parents: number;
  /** New accounts with a login, by Cairo week (Sunday start). */
  signups: SignupWeek[];
  /** Sessions held (closed) by the session's month; payments recorded (not voided) by their Cairo month. */
  activity: ActivityMonth[];
  /** The branches that held the most sessions over the last 30 days. */
  mostActive: ActiveBranch[];
};

/** The last `count` Cairo months "YYYY-MM", oldest first, the current one last. */
export function dashboardMonths(now: Date, count = DASHBOARD_MONTHS): string[] {
  const current = `${billingToday(now).slice(0, 7)}-01`;
  return Array.from({ length: count }, (_, index) => addMonthsToDay(current, index - (count - 1)).slice(0, 7));
}

/** The last `count` Cairo weeks' first days (Sunday), oldest first. */
export function dashboardWeeks(now: Date, count = DASHBOARD_WEEKS): string[] {
  const thisWeek = dateKey(weekRangeUtc(dayMarker(billingToday(now))).start);
  return Array.from({ length: count }, (_, index) => shiftDay(thisWeek, (index - (count - 1)) * 7));
}

const cairoStart = (day: string) => zonedDateTimeToUtc(day, 0, BILLING_TIMEZONE);

async function revenueByMonth(db: Db, months: readonly string[]): Promise<RevenueMonth[]> {
  const from = billingMonthRange(months[0]).from;
  const to = billingMonthRange(months[months.length - 1]).to;
  const rows = await db.$queryRaw<{ month: string; organizations: bigint | null; premium: bigint | null; count: number }[]>(Prisma.sql`
    SELECT to_char("paidAt", 'YYYY-MM') AS "month",
           SUM("amount") FILTER (WHERE "organizationId" IS NOT NULL)::bigint AS "organizations",
           SUM("amount") FILTER (WHERE "teacherUserId" IS NOT NULL)::bigint AS "premium",
           COUNT(*)::int AS "count"
    FROM "PlatformPayment"
    WHERE "voidedAt" IS NULL AND "paidAt" >= ${dayMarker(from)}::date AND "paidAt" <= ${dayMarker(to)}::date
    GROUP BY 1
  `);
  const byMonth = new Map(rows.map((row) => [row.month, row]));
  return months.map((month) => {
    const row = byMonth.get(month);
    const organizations = moneyNumber(row?.organizations);
    const premium = moneyNumber(row?.premium);
    return { month, organizations, premium, total: organizations + premium, count: row?.count ?? 0 };
  });
}

async function expectedMonthly(db: Db, now: Date): Promise<PlatformDashboard["expectedMonthly"]> {
  const [prices, plans, premiumAccounts, premiumYearly] = await Promise.all([
    loadPlans(db),
    activePlansMonthly(db, now),
    db.user.count({ where: premiumNowWhere(now) }),
    db.user.count({ where: yearlyPremiumNowWhere(now) }),
  ]);
  const premium = premiumMonthlyValue(prices, true) * premiumYearly + premiumMonthlyValue(prices, false) * (premiumAccounts - premiumYearly);
  return { organizations: plans.total, plans: plans.plans, premium, premiumAccounts, premiumYearly, total: sumMoney([plans.total, premium]) };
}

async function overdueTotal(db: Db, now: Date): Promise<PlatformDashboard["overdue"]> {
  const today = billingToday(now);
  const standings = await organizationStandings(db, null, now);
  const overdue = [...standings.values()].filter((found) => found.standing.status === "OVERDUE");
  return {
    organizations: overdue.length,
    total: sumMoney(overdue.map((found) => owedThrough(found.plan, found.due, today).amount)),
  };
}

async function organizationsByState(db: Db): Promise<PlatformDashboard["organizations"]> {
  const organizations = await db.organization.findMany({
    where: PLATFORM_ORGANIZATION,
    select: { centers: { where: PLATFORM_CENTER, select: { lifecycleState: true } } },
  });
  const byState = Object.fromEntries(ORGANIZATION_STATES.map((state) => [state, 0])) as Record<OrganizationState, number>;
  for (const organization of organizations) {
    byState[organizationState(organization.centers.map((center) => center.lifecycleState))] += 1;
  }
  return { total: organizations.length, byState };
}

async function people(db: Db, now: Date) {
  const teacherAtBranch = { memberships: { some: { role: "TEACHER" as const, active: true, center: PLATFORM_CENTER } } };
  const [teachers, premiumTeachers, students, parents] = await Promise.all([
    db.user.count({ where: teacherAtBranch }),
    db.user.count({ where: { ...teacherAtBranch, ...premiumNowWhere(now) } }),
    platformStudentCount(db),
    db.user.count({
      where: {
        familyLinksAsParent: {
          some: { status: "ACTIVE", studentUser: { studentProfiles: { some: { active: true, center: PLATFORM_CENTER } } } },
        },
      },
    }),
  ]);
  return { teachers: { total: teachers, premium: premiumTeachers }, students, parents };
}

async function signupsByWeek(db: Db, weeks: readonly string[]): Promise<SignupWeek[]> {
  const counts = await Promise.all(
    weeks.map((weekStart) =>
      db.user.count({
        where: { authId: { not: null }, createdAt: { gte: cairoStart(weekStart), lt: cairoStart(shiftDay(weekStart, 7)) } },
      }),
    ),
  );
  return weeks.map((weekStart, index) => ({ weekStart, count: counts[index] }));
}

async function activityByMonth(db: Db, months: readonly string[], branchIds: readonly string[]): Promise<ActivityMonth[]> {
  const sessionsHeld = await Promise.all(
    months.map((month) => {
      const { from, to } = billingMonthRange(month);
      return db.session.count({
        where: { status: "COMPLETED", date: { gte: dayMarker(from), lte: dayMarker(to) }, center: PLATFORM_CENTER },
      });
    }),
  );
  const fromInstant = cairoStart(billingMonthRange(months[0]).from);
  const payments =
    branchIds.length === 0
      ? []
      : await db.$queryRaw<{ month: string; count: number; total: bigint | null }[]>(Prisma.sql`
          SELECT to_char(("recordedAt" AT TIME ZONE 'UTC') AT TIME ZONE ${BILLING_TIMEZONE}, 'YYYY-MM') AS "month",
                 COUNT(*)::int AS "count",
                 COALESCE(SUM("amount"), 0)::bigint AS "total"
          FROM "Payment"
          WHERE "voided" = false AND "centerId" = ANY(${[...branchIds]}::text[]) AND ("recordedAt" AT TIME ZONE 'UTC') >= ${fromInstant}
          GROUP BY 1
        `);
  const paymentsByMonth = new Map(payments.map((row) => [row.month, row]));
  return months.map((month, index) => {
    const row = paymentsByMonth.get(month);
    return { month, sessionsHeld: sessionsHeld[index], payments: row?.count ?? 0, paymentsTotal: moneyNumber(row?.total) };
  });
}

async function mostActiveBranches(db: Db, now: Date): Promise<ActiveBranch[]> {
  const today = billingToday(now);
  const from = shiftDay(today, -(MOST_ACTIVE_DAYS - 1));
  const top = await db.session.groupBy({
    by: ["centerId"],
    where: { status: "COMPLETED", date: { gte: dayMarker(from), lte: dayMarker(today) }, center: PLATFORM_CENTER },
    _count: { _all: true },
    orderBy: [{ _count: { centerId: "desc" } }, { centerId: "asc" }],
    take: MOST_ACTIVE_COUNT,
  });
  if (top.length === 0) return [];
  const ids = top.map((row) => row.centerId);
  const [centers, payments] = await Promise.all([
    db.center.findMany({ where: { id: { in: ids }, ...PLATFORM_CENTER }, select: { id: true, name: true, nameEn: true, organizationId: true } }),
    db.payment.groupBy({
      by: ["centerId"],
      where: { centerId: { in: ids }, voided: false, recordedAt: { gte: cairoStart(from) } },
      _count: { _all: true },
    }),
  ]);
  const centerById = new Map(centers.map((center) => [center.id, center]));
  const paymentsById = new Map(payments.map((row) => [row.centerId, row._count._all]));
  return top.flatMap((row) => {
    const center = centerById.get(row.centerId);
    return center
      ? [{ centerId: center.id, name: center.name, nameEn: center.nameEn, organizationId: center.organizationId, sessionsHeld: row._count._all, payments: paymentsById.get(center.id) ?? 0 }]
      : [];
  });
}

/** The whole dashboard. Platform admin only (re-checked). */
export async function platformDashboard(
  db: Db,
  input: { actorUserId: string | null | undefined; now?: Date },
): Promise<{ ok: true; dashboard: PlatformDashboard } | { ok: false; error: "forbidden" }> {
  if (!(await isPlatformAdminUser(db, input.actorUserId))) return { ok: false, error: "forbidden" };
  const now = input.now ?? new Date();
  const months = dashboardMonths(now);
  const branchIds = (await db.center.findMany({ where: PLATFORM_CENTER, select: { id: true } })).map((center) => center.id);
  const [revenue, expected, overdue, organizations, branches, counts, signups, activity, mostActive, phoneCodes] = await Promise.all([
    revenueByMonth(db, months),
    expectedMonthly(db, now),
    overdueTotal(db, now),
    organizationsByState(db),
    platformCenterCounts(db),
    people(db, now),
    signupsByWeek(db, dashboardWeeks(now)),
    activityByMonth(db, months, branchIds),
    mostActiveBranches(db, now),
    phoneCodeCounts(db, now),
  ]);
  return {
    ok: true,
    dashboard: {
      phoneCodes,
      revenue,
      expectedMonthly: expected,
      overdue,
      organizations,
      branches,
      teachers: counts.teachers,
      students: counts.students,
      parents: counts.parents,
      signups,
      activity,
      mostActive,
    },
  };
}
