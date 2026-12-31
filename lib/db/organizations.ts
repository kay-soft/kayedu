import type { Prisma, PrismaClient } from "@prisma/client";

// Relative imports on purpose — `npm run check:branches` exercises this
// module directly, outside the Next.js runtime (same reasoning as
// lib/db/analytics.ts). Every function here is a union of independent,
// centerId-scoped calls into lib/db/analytics.ts, summed in memory — never a
// single query with `centerId: { in: [...] } }` (docs/02-architecture.md §4:
// "the moment a scoped helper accepts a list, 'is this query isolated?'
// stops being answerable by inspection").
import { type BilingualName } from "../branch-name.ts";
import {
  discountTotals,
  expenseTotals,
  methodCorrectionCount,
  moneyByMethod,
  revenueTotals,
  studentCounts,
  teacherCounts,
  workbookSalesTotals,
  type DateRange,
  type DiscountTotals,
  type ExpenseTotals,
  type RevenueTotals,
  type StudentCounts,
  type TeacherCounts,
  type WorkbookSalesTotals,
} from "./analytics.ts";
import { fastAttendanceTotals, type FastAttendanceTotals } from "./fast-attendance.ts";
import { MethodMoneyBook, type MethodMoney } from "../method-money.ts";
import { sumMoney } from "./money-sums.ts";
import { ACCESSIBLE_CENTER } from "./platform.ts";

type Db = PrismaClient | Prisma.TransactionClient;

/**
 * One range for every branch, or each branch's own (SEC-48): the
 * "Whole Management" roll-up clamps each branch to **its own** data-visibility
 * window, so a branch with a stricter window never contributes older rows.
 */
export type BranchRange = DateRange | Map<string, DateRange>;

function rangeFor(range: BranchRange, centerId: string): DateRange {
  if (!(range instanceof Map)) return range;
  const own = range.get(centerId);
  // Never fall back to an unbounded range for a branch the caller left out.
  if (!own) throw new Error(`No date range for branch ${centerId} in this roll-up.`);
  return own;
}

const EMPTY_REVENUE: RevenueTotals = {
  collected: 0,
  centerShare: 0,
  teacherShare: 0,
  paymentCount: 0,
};

function sumRevenue(rows: RevenueTotals[]): RevenueTotals {
  return rows.reduce(
    (sum, row) => ({
      collected: sum.collected + row.collected,
      centerShare: sum.centerShare + row.centerShare,
      teacherShare: sum.teacherShare + row.teacherShare,
      paymentCount: sum.paymentCount + row.paymentCount,
    }),
    EMPTY_REVENUE,
  );
}

/**
 * One `revenueTotals` call per branch, summed in the application layer — the
 * "Whole Management" roll-up (docs/00-master-product-spec.md §5.1 "Branch
 * architecture"). Equal by construction to the sum of each branch's own
 * figure, which is exactly what `npm run check:branches` asserts.
 */
export async function revenueTotalsRollup(
  db: Db,
  branchIds: string[],
  range: BranchRange,
  teacherId?: string | null,
): Promise<RevenueTotals> {
  const rows = await Promise.all(
    branchIds.map((centerId) => revenueTotals(db, centerId, rangeFor(range, centerId), teacherId)),
  );
  return sumRevenue(rows);
}

/** Y11 — every branch's discounts, read one branch at a time and summed in memory. */
export async function discountTotalsRollup(
  db: Db,
  branchIds: string[],
  range: BranchRange,
  teacherId?: string | null,
): Promise<DiscountTotals> {
  const rows = await Promise.all(
    branchIds.map((centerId) => discountTotals(db, centerId, rangeFor(range, centerId), teacherId)),
  );
  return {
    gross: sumMoney(rows.map((row) => row.gross)),
    total: sumMoney(rows.map((row) => row.total)),
    centerPart: sumMoney(rows.map((row) => row.centerPart)),
    teacherPart: sumMoney(rows.map((row) => row.teacherPart)),
    count: sumMoney(rows.map((row) => row.count)),
  };
}

/** ADD8 — the "Fast attendance" line over every branch: each one's own total, summed. */
export async function fastAttendanceTotalsRollup(
  db: Db,
  branchIds: string[],
  range: BranchRange,
  teacherId?: string | null,
): Promise<FastAttendanceTotals> {
  const rows = await Promise.all(
    branchIds.map((centerId) => fastAttendanceTotals(db, centerId, rangeFor(range, centerId), teacherId)),
  );
  return { people: sumMoney(rows.map((row) => row.people)), collected: sumMoney(rows.map((row) => row.collected)) };
}

/** Per-branch figures, for a roll-up breakdown table — never fetched as one query. */
export async function revenueByBranch(
  db: Db,
  branches: ({ id: string } & BilingualName)[],
  range: BranchRange,
): Promise<(RevenueTotals & { branchId: string; branchName: string; branchNameEn: string | null })[]> {
  const rows = await Promise.all(
    branches.map(async (branch) => ({
      branchId: branch.id,
      branchName: branch.name,
      branchNameEn: branch.nameEn,
      ...(await revenueTotals(db, branch.id, rangeFor(range, branch.id))),
    })),
  );
  return rows.sort((a, b) => b.collected - a.collected);
}

/**
 * Y13 — every branch's workbook sales, read one branch at a time (each in its
 * own timezone and its own clamped range) and summed in memory.
 */
export async function workbookSalesTotalsRollup(
  db: Db,
  branches: { id: string; timeZone: string }[],
  range: BranchRange,
  teacherId?: string | null,
): Promise<WorkbookSalesTotals> {
  const rows = await Promise.all(
    branches.map((branch) => workbookSalesTotals(db, branch.id, rangeFor(range, branch.id), branch.timeZone, teacherId)),
  );
  const sum = (lines: { total: number; branchShare: number; teacherShare: number; copies: number; sales: number }[]) => ({
    total: sumMoney(lines.map((row) => row.total)),
    branchShare: sumMoney(lines.map((row) => row.branchShare)),
    teacherShare: sumMoney(lines.map((row) => row.teacherShare)),
    copies: sumMoney(lines.map((row) => row.copies)),
    sales: sumMoney(lines.map((row) => row.sales)),
  });
  // Z7 (D-Z07 item 7): each kind's line summed across branches too.
  return {
    ...sum(rows),
    byKind: { WORKBOOK: sum(rows.map((row) => row.byKind.WORKBOOK)), CODE: sum(rows.map((row) => row.byKind.CODE)) },
  };
}

export async function expenseTotalsRollup(
  db: Db,
  branchIds: string[],
  range: BranchRange,
): Promise<ExpenseTotals> {
  const rows = await Promise.all(
    branchIds.map((centerId) => expenseTotals(db, centerId, rangeFor(range, centerId))),
  );
  return rows.reduce(
    (sum, row) => ({ total: sum.total + row.total, count: sum.count + row.count }),
    { total: 0, count: 0 },
  );
}

/** BUG1 — every branch's money by method, one branch at a time, added up under the methods' names. */
export async function moneyByMethodRollup(
  db: Db,
  branches: { id: string; timeZone: string }[],
  range: BranchRange,
  teacherId?: string | null,
): Promise<MethodMoney> {
  const rows = await Promise.all(
    branches.map((branch) => moneyByMethod(db, branch.id, rangeFor(range, branch.id), branch.timeZone, teacherId)),
  );
  const book = new MethodMoneyBook();
  for (const row of rows) book.addAll(row);
  return book.result();
}

/** BUG1B — the same branches' corrected payment methods, counted one branch at a time. */
export async function methodCorrectionCountRollup(
  db: Db,
  branches: { id: string; timeZone: string }[],
  range: BranchRange,
  teacherId?: string | null,
): Promise<number> {
  const counts = await Promise.all(
    branches.map((branch) => methodCorrectionCount(db, branch.id, rangeFor(range, branch.id), branch.timeZone, teacherId)),
  );
  return counts.reduce((sum, count) => sum + count, 0);
}

export async function studentCountsRollup(
  db: Db,
  branchIds: string[],
  range: BranchRange,
): Promise<StudentCounts> {
  const rows = await Promise.all(
    branchIds.map((centerId) => studentCounts(db, centerId, rangeFor(range, centerId))),
  );
  return rows.reduce(
    (sum, row) => ({ total: sum.total + row.total, new: sum.new + row.new }),
    { total: 0, new: 0 },
  );
}

export async function teacherCountsRollup(
  db: Db,
  branchIds: string[],
  range: BranchRange,
): Promise<TeacherCounts> {
  const rows = await Promise.all(
    branchIds.map((centerId) => teacherCounts(db, centerId, rangeFor(range, centerId))),
  );
  return rows.reduce(
    (sum, row) => ({
      total: sum.total + row.total,
      active: sum.active + row.active,
      new: sum.new + row.new,
    }),
    { total: 0, active: 0, new: 0 },
  );
}

/**
 * Every reachable branch under an organization (ONBOARDING/ACTIVE/GRACE,
 * M19) — the set an Owner's "Whole Management" view sums over. A plain
 * `Center.findMany`, not a `scoped()` call: `Organization` isolates nothing
 * (it is the thing *above* the tenant), so there is no `centerId` to scope
 * this lookup by in the first place (docs/01-data-model.md, Organization
 * layer).
 */
export async function organizationBranches(
  db: Db,
  organizationId: string,
): Promise<({ id: string } & BilingualName)[]> {
  return db.center.findMany({
    where: { organizationId, ...ACCESSIBLE_CENTER },
    select: { id: true, name: true, nameEn: true },
    orderBy: { name: "asc" },
  });
}
