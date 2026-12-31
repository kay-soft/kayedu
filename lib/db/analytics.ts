import { Prisma } from "@prisma/client";
import type { AttendanceStatus, PrismaClient } from "@prisma/client";

// Relative imports on purpose — `npm run check:analytics` exercises this
// module directly, outside the Next.js runtime (same reasoning as
// lib/db/payments.ts and lib/db/attendance.ts). `/dashboard` and `/analytics`
// both call these functions with different date-range defaults, so the
// revenue/count math lives here exactly once (docs/02-architecture.md §14).
import { EXCLUDE_DROP_IN_NO_SHOWS } from "../attendance-rules.ts";
import type { MoneyRowKind } from "../method-correction.ts";
import { MethodMoneyBook, type MethodFlow, type MethodMoney } from "../method-money.ts";
import { addDays, dateKey, zonedDateTimeToUtc } from "../scheduling.ts";
import { moneyNumber } from "./money-sums.ts";
import { sessionListSelect } from "./sessions.ts";

type Db = PrismaClient | Prisma.TransactionClient;

/**
 * `from`/`to` are inclusive UTC-midnight bounds on `Session.date`. Either (or
 * both) may be `null` for an unbounded ("all-time") edge — the M6 Analytics
 * "all-time" filter never fabricates a fake epoch bound.
 */
export type DateRange = { from: Date | null; to: Date | null };

function dateWhere(range: DateRange): Prisma.DateTimeFilter | undefined {
  if (!range.from && !range.to) return undefined;
  return {
    ...(range.from ? { gte: range.from } : {}),
    ...(range.to ? { lte: range.to } : {}),
  };
}

// ── Revenue (frozen Payment snapshots only — never the live class config) ──
//
// Every money sum here is a 64-bit SQL sum (SEC-2b, D-17 (b), SEC-24):
// Prisma's own `_sum` over an `integer` column is itself an `integer` and
// overflowed for a large centre over a long range. Day bounds are compared as
// calendar days (`::date`) against `Session.date`, a UTC-midnight day marker.

export type RevenueTotals = {
  collected: number;
  centerShare: number;
  teacherShare: number;
  paymentCount: number;
};

const EMPTY_REVENUE: RevenueTotals = {
  collected: 0,
  centerShare: 0,
  teacherShare: 0,
  paymentCount: 0,
};

/** `AND <column> …` for an inclusive day range — empty when unbounded. */
function dayRangeSql(column: Prisma.Sql, range: DateRange): Prisma.Sql {
  const parts: Prisma.Sql[] = [];
  if (range.from) parts.push(Prisma.sql`AND ${column} >= ${dateKey(range.from)}::date`);
  if (range.to) parts.push(Prisma.sql`AND ${column} <= ${dateKey(range.to)}::date`);
  return parts.length > 0 ? Prisma.join(parts, " ") : Prisma.empty;
}

const SESSION_DATE = Prisma.sql`s."date"`;

type MoneyRow = { amount: bigint; center: bigint; teacher: bigint; count: number };

/**
 * Refunds (M14, spec §5 "Void vs. refund") reversed within a date range (and,
 * optionally, for one teacher) — read off `Refund`'s own frozen reversal
 * amounts, never recomputed from the `Payment` it reverses. Every refunded
 * payment is itself non-voided (a voided payment can never be refunded,
 * `lib/db/refunds.ts`), so it is still counted in `revenueTotals`'s own
 * non-voided sum; this is what gets subtracted back out.
 */
export async function refundTotals(
  db: Db,
  centerId: string,
  range: DateRange,
  teacherId?: string | null,
): Promise<{ amount: number; centerShare: number; teacherShare: number }> {
  const rows = await db.$queryRaw<MoneyRow[]>`
    SELECT COALESCE(SUM(r."amount"), 0)::bigint AS "amount",
           COALESCE(SUM(r."centerShareReversed"), 0)::bigint AS "center",
           COALESCE(SUM(r."teacherShareReversed"), 0)::bigint AS "teacher",
           COUNT(*)::int AS "count"
    FROM "Refund" r
    JOIN "Payment" p ON p."id" = r."paymentId"
    JOIN "Session" s ON s."id" = p."sessionId"
    WHERE r."centerId" = ${centerId}
      ${teacherId ? Prisma.sql`AND r."teacherId" = ${teacherId}` : Prisma.empty}
      ${dayRangeSql(SESSION_DATE, range)}`;
  return {
    amount: moneyNumber(rows[0]?.amount),
    centerShare: moneyNumber(rows[0]?.center),
    teacherShare: moneyNumber(rows[0]?.teacher),
  };
}

/**
 * Revenue totals for one date range (and, optionally, one teacher), read
 * straight off the frozen `Payment` snapshots via a single SQL aggregate —
 * never fetched row-by-row and summed in memory (docs/02 §14). A voided
 * payment never contributes. A refunded payment's amounts are subtracted
 * back out (M14, spec §5 "Void vs. refund" — "collected revenue is reduced,
 * and so are that payment's centre and teacher shares"): the payment itself
 * is not voided, so it still appears in the aggregate above, and `Refund`'s
 * own frozen reversal amounts are what get subtracted here.
 */
export async function revenueTotals(
  db: Db,
  centerId: string,
  range: DateRange,
  teacherId?: string | null,
): Promise<RevenueTotals> {
  const rows = await db.$queryRaw<MoneyRow[]>`
    SELECT COALESCE(SUM(p."amount"), 0)::bigint AS "amount",
           COALESCE(SUM(p."centerShareSnapshot"), 0)::bigint AS "center",
           COALESCE(SUM(p."teacherShareSnapshot"), 0)::bigint AS "teacher",
           COUNT(*)::int AS "count"
    FROM "Payment" p
    JOIN "Session" s ON s."id" = p."sessionId"
    WHERE p."centerId" = ${centerId} AND p."voided" = false
      ${teacherId ? Prisma.sql`AND p."teacherId" = ${teacherId}` : Prisma.empty}
      ${dayRangeSql(SESSION_DATE, range)}`;
  const agg = rows[0];
  if (!agg || agg.count === 0) return EMPTY_REVENUE;

  const refunds = await refundTotals(db, centerId, range, teacherId);
  return {
    collected: moneyNumber(agg.amount) - refunds.amount,
    centerShare: moneyNumber(agg.center) - refunds.centerShare,
    teacherShare: moneyNumber(agg.teacher) - refunds.teacherShare,
    paymentCount: agg.count,
  };
}

// ── Discounts (Y11, D-Y11 item 8) ──────────────────────────────────────────
//
// Read off the frozen `Payment` discount columns only, over the payments that
// stand: neither voided **nor refunded** (AA7, D-AA7-1 — a refund gives the
// whole collected amount back, so that payment's discount was never a cost).
// Every function below, and the receipt's and the settlements day view's
// figures, read the same rows. So for any range: gross − discounts =
// collected (`revenueTotals`, net of refunds), and the parts add up to the
// total (a CHECK on every row).

export type DiscountTotals = {
  /** Σ priceSnapshot — what the same payments would have collected at full price. */
  gross: number;
  /** Σ discountSnapshot. */
  total: number;
  /** The part the centre's share absorbed. */
  centerPart: number;
  /** The part the teacher's share absorbed. */
  teacherPart: number;
  /** Discounted payments that stand (neither voided nor refunded). */
  count: number;
};

const EMPTY_DISCOUNTS: DiscountTotals = { gross: 0, total: 0, centerPart: 0, teacherPart: 0, count: 0 };

type DiscountRow = { gross: bigint; total: bigint; center: bigint; teacher: bigint; count: number };

/** One centre's discounts over a range (optionally one teacher's sessions). */
export async function discountTotals(
  db: Db,
  centerId: string,
  range: DateRange,
  teacherId?: string | null,
): Promise<DiscountTotals> {
  const rows = await db.$queryRaw<DiscountRow[]>`
    SELECT COALESCE(SUM(p."priceSnapshot"), 0)::bigint AS "gross",
           COALESCE(SUM(p."discountSnapshot"), 0)::bigint AS "total",
           COALESCE(SUM(p."discountCenterPartSnapshot"), 0)::bigint AS "center",
           COALESCE(SUM(p."discountTeacherPartSnapshot"), 0)::bigint AS "teacher",
           (COUNT(*) FILTER (WHERE p."discountSnapshot" > 0))::int AS "count"
    FROM "Payment" p
    JOIN "Session" s ON s."id" = p."sessionId"
    WHERE p."centerId" = ${centerId} AND p."voided" = false AND p."refunded" = false
      ${teacherId ? Prisma.sql`AND p."teacherId" = ${teacherId}` : Prisma.empty}
      ${dayRangeSql(SESSION_DATE, range)}`;
  const row = rows[0];
  if (!row) return EMPTY_DISCOUNTS;
  return {
    gross: moneyNumber(row.gross),
    total: moneyNumber(row.total),
    centerPart: moneyNumber(row.center),
    teacherPart: moneyNumber(row.teacher),
    count: row.count,
  };
}

export type StaffDiscountRow = { userId: string; total: number; centerPart: number; teacherPart: number; count: number };

/**
 * Discounts by the staff member who recorded the payment (`recordedBy`) — the
 * view that guards against a discount recorded while full cash was taken.
 * Largest total first. Ids only: the page resolves names (CLAUDE.md rule 4).
 */
export async function discountsByStaff(
  db: Db,
  centerId: string,
  range: DateRange,
  teacherId?: string | null,
): Promise<StaffDiscountRow[]> {
  const rows = await db.$queryRaw<(Omit<DiscountRow, "gross"> & { userId: string })[]>`
    SELECT p."recordedBy" AS "userId",
           COALESCE(SUM(p."discountSnapshot"), 0)::bigint AS "total",
           COALESCE(SUM(p."discountCenterPartSnapshot"), 0)::bigint AS "center",
           COALESCE(SUM(p."discountTeacherPartSnapshot"), 0)::bigint AS "teacher",
           COUNT(*)::int AS "count"
    FROM "Payment" p
    JOIN "Session" s ON s."id" = p."sessionId"
    WHERE p."centerId" = ${centerId} AND p."voided" = false AND p."refunded" = false AND p."discountSnapshot" > 0
      ${teacherId ? Prisma.sql`AND p."teacherId" = ${teacherId}` : Prisma.empty}
      ${dayRangeSql(SESSION_DATE, range)}
    GROUP BY p."recordedBy"`;
  return rows
    .map((row) => ({
      userId: row.userId,
      total: moneyNumber(row.total),
      centerPart: moneyNumber(row.center),
      teacherPart: moneyNumber(row.teacher),
      count: row.count,
    }))
    .sort((a, b) => b.total - a.total || a.userId.localeCompare(b.userId));
}

// ── The Discounts page (Z5, D-Z05 item 2) ──────────────────────────────────
//
// `/analytics/discounts`: the same frozen columns and the same rows as
// `discountTotals` (payments neither voided nor refunded), grouped
// three more ways. Every grouping is the same rows split differently, so each
// one's totals add up to `discountTotals` over the same range — the page and
// `check:analytics` reconcile them. Ids only: the page resolves names.

export type TeacherDiscountRow = { teacherId: string; total: number; centerPart: number; teacherPart: number; count: number };

/** Discounts on each teacher's sessions: what the branch bore, what the teacher bore. Largest first. */
export async function discountsByTeacher(
  db: Db,
  centerId: string,
  range: DateRange,
): Promise<TeacherDiscountRow[]> {
  const rows = await db.$queryRaw<(Omit<DiscountRow, "gross"> & { teacherId: string })[]>`
    SELECT p."teacherId" AS "teacherId",
           COALESCE(SUM(p."discountSnapshot"), 0)::bigint AS "total",
           COALESCE(SUM(p."discountCenterPartSnapshot"), 0)::bigint AS "center",
           COALESCE(SUM(p."discountTeacherPartSnapshot"), 0)::bigint AS "teacher",
           COUNT(*)::int AS "count"
    FROM "Payment" p
    JOIN "Session" s ON s."id" = p."sessionId"
    WHERE p."centerId" = ${centerId} AND p."voided" = false AND p."refunded" = false AND p."discountSnapshot" > 0
      ${dayRangeSql(SESSION_DATE, range)}
    GROUP BY p."teacherId"`;
  return rows
    .map((row) => ({
      teacherId: row.teacherId,
      total: moneyNumber(row.total),
      centerPart: moneyNumber(row.center),
      teacherPart: moneyNumber(row.teacher),
      count: row.count,
    }))
    .sort((a, b) => b.total - a.total || a.teacherId.localeCompare(b.teacherId));
}

export type SessionDiscountTotalRow = {
  sessionId: string;
  total: number;
  centerPart: number;
  teacherPart: number;
  count: number;
};

/** How many sessions the "most discount" list shows. */
export const TOP_DISCOUNT_SESSIONS = 10;

/**
 * The sessions with the most discount in the range (largest total first, at
 * most `limit`), and how many sessions carried any — so the page can say
 * "10 of 23".
 */
export async function discountsBySession(
  db: Db,
  centerId: string,
  range: DateRange,
  limit: number = TOP_DISCOUNT_SESSIONS,
): Promise<{ rows: SessionDiscountTotalRow[]; sessionCount: number }> {
  const rows = await db.$queryRaw<(Omit<DiscountRow, "gross"> & { sessionId: string; sessionCount: number })[]>`
    SELECT p."sessionId" AS "sessionId",
           COALESCE(SUM(p."discountSnapshot"), 0)::bigint AS "total",
           COALESCE(SUM(p."discountCenterPartSnapshot"), 0)::bigint AS "center",
           COALESCE(SUM(p."discountTeacherPartSnapshot"), 0)::bigint AS "teacher",
           COUNT(*)::int AS "count",
           (COUNT(*) OVER ())::int AS "sessionCount"
    FROM "Payment" p
    JOIN "Session" s ON s."id" = p."sessionId"
    WHERE p."centerId" = ${centerId} AND p."voided" = false AND p."refunded" = false AND p."discountSnapshot" > 0
      ${dayRangeSql(SESSION_DATE, range)}
    GROUP BY p."sessionId"
    ORDER BY SUM(p."discountSnapshot") DESC, p."sessionId" ASC
    LIMIT ${limit}`;
  return {
    rows: rows.map((row) => ({
      sessionId: row.sessionId,
      total: moneyNumber(row.total),
      centerPart: moneyNumber(row.center),
      teacherPart: moneyNumber(row.teacher),
      count: row.count,
    })),
    sessionCount: rows[0]?.sessionCount ?? 0,
  };
}

export type SessionWideDiscountRow = {
  sessionId: string;
  kind: "PERCENT" | "FIXED";
  value: number;
  bearer: "BRANCH" | "TEACHER" | "SPLIT";
  /** SPLIT entered as an amount (or before Z5), piastres. */
  branchPart: number | null;
  /** SPLIT entered as a percent of the discount (Z5). */
  branchPercent: number | null;
  setBy: string | null;
  setAt: Date | null;
  /** Payments recorded with it (source SESSION) that stand — neither voided nor refunded — and what they took off. */
  paymentCount: number;
  total: number;
};

/**
 * The session-wide discounts on the range's sessions (Y11 item 6): every
 * session dated in the range that carries one now, with who set it and what
 * the payments recorded with it (source SESSION) took off. Newest session first.
 */
export async function sessionWideDiscounts(
  db: Db,
  centerId: string,
  range: DateRange,
): Promise<SessionWideDiscountRow[]> {
  const rows = await db.$queryRaw<
    {
      sessionId: string;
      kind: "PERCENT" | "FIXED";
      value: number;
      bearer: "BRANCH" | "TEACHER" | "SPLIT";
      branchPart: number | null;
      splitKind: "PERCENT" | "AMOUNT" | null;
      splitValue: number | null;
      setBy: string | null;
      setAt: Date | null;
      paymentCount: number;
      total: bigint;
    }[]
  >`
    SELECT s."id" AS "sessionId", s."discountKind" AS "kind", s."discountValue" AS "value",
           s."discountBearer" AS "bearer", s."discountBranchPart" AS "branchPart",
           s."discountSplitKind" AS "splitKind", s."discountSplitValue" AS "splitValue",
           s."discountSetBy" AS "setBy", s."discountSetAt" AS "setAt",
           (COUNT(p."id"))::int AS "paymentCount",
           COALESCE(SUM(p."discountSnapshot"), 0)::bigint AS "total"
    FROM "Session" s
    LEFT JOIN "Payment" p ON p."sessionId" = s."id" AND p."centerId" = ${centerId}
      AND p."voided" = false AND p."refunded" = false AND p."discountSource" = 'SESSION'
    WHERE s."centerId" = ${centerId} AND s."discountKind" IS NOT NULL
      ${dayRangeSql(SESSION_DATE, range)}
    GROUP BY s."id"
    ORDER BY s."date" DESC, s."startTime" DESC, s."id" ASC`;
  return rows.map((row) => ({
    sessionId: row.sessionId,
    kind: row.kind,
    value: row.value,
    bearer: row.bearer,
    branchPart: row.splitKind === "PERCENT" ? null : row.branchPart,
    branchPercent: row.splitKind === "PERCENT" ? row.splitValue : null,
    setBy: row.setBy,
    setAt: row.setAt,
    paymentCount: row.paymentCount,
    total: moneyNumber(row.total),
  }));
}

/**
 * The listed sessions' label fields (class, subject, grade, date, time,
 * teacher), one centre's, for the Discounts page's session rows. The ids
 * come from the range-bounded reads above, so they are inside the window.
 */
export async function discountSessionLabels(db: Db, centerId: string, sessionIds: string[]) {
  if (sessionIds.length === 0) return [];
  return db.session.findMany({
    where: { centerId, id: { in: sessionIds } },
    select: sessionListSelect(centerId),
  });
}

// ── One teacher's money at one centre, broken down (W8d, D-W29, D-W41) ─────
//
// The Earnings page's breakdowns. Each is one centre, one teacher, one range
// — the same frozen columns and the same void/refund rules as `revenueTotals`
// above, which stays the source of each centre's total (the page reconciles
// every breakdown against it). A grouped sum is never a second answer: it is
// the same rows, split by class or by day. Kind-agnostic on purpose: a
// PERSONAL workspace's payments are ordinary payments with a 0 centre share
// (D-W24), and which centres a caller passes is the caller's decision —
// every centre-side reader passes branch ids only (BRANCH_ONLY).

export type TeacherClassMoneyRow = {
  /** null = the teacher's one-time sessions (no class, R5). */
  classGroupId: string | null;
  /** Gross: every non-voided payment, refunded ones included (refunds are their own line). */
  collected: number;
  teacherShare: number;
  paymentCount: number;
  /** Sessions holding at least one non-voided, non-refunded payment. */
  paidSessions: number;
  refundAmount: number;
  refundTeacherShare: number;
  refundCount: number;
};

/**
 * One teacher's payments and refunds at one centre in a range, grouped by the
 * session's class — gross and refunds kept apart, never netted (D-W41 item 2).
 */
export async function teacherMoneyByClass(
  db: Db,
  centerId: string,
  teacherId: string,
  range: DateRange,
): Promise<TeacherClassMoneyRow[]> {
  const [paid, refunded] = await Promise.all([
    db.$queryRaw<(MoneyRow & { classGroupId: string | null; sessions: number })[]>`
      SELECT s."classGroupId",
             COALESCE(SUM(p."amount"), 0)::bigint AS "amount",
             COALESCE(SUM(p."centerShareSnapshot"), 0)::bigint AS "center",
             COALESCE(SUM(p."teacherShareSnapshot"), 0)::bigint AS "teacher",
             COUNT(*)::int AS "count",
             COUNT(DISTINCT CASE WHEN p."refunded" = false THEN p."sessionId" END)::int AS "sessions"
      FROM "Payment" p
      JOIN "Session" s ON s."id" = p."sessionId"
      WHERE p."centerId" = ${centerId} AND p."voided" = false AND p."teacherId" = ${teacherId}
        ${dayRangeSql(SESSION_DATE, range)}
      GROUP BY s."classGroupId"`,
    db.$queryRaw<(MoneyRow & { classGroupId: string | null })[]>`
      SELECT s."classGroupId",
             COALESCE(SUM(r."amount"), 0)::bigint AS "amount",
             COALESCE(SUM(r."centerShareReversed"), 0)::bigint AS "center",
             COALESCE(SUM(r."teacherShareReversed"), 0)::bigint AS "teacher",
             COUNT(*)::int AS "count"
      FROM "Refund" r
      JOIN "Payment" p ON p."id" = r."paymentId"
      JOIN "Session" s ON s."id" = p."sessionId"
      WHERE r."centerId" = ${centerId} AND r."teacherId" = ${teacherId}
        ${dayRangeSql(SESSION_DATE, range)}
      GROUP BY s."classGroupId"`,
  ]);
  const refundByClass = new Map(refunded.map((row) => [row.classGroupId ?? "", row]));
  // Every refunded payment is non-voided, so its class already has a row in `paid`.
  return paid.map((row) => {
    const refund = refundByClass.get(row.classGroupId ?? "");
    return {
      classGroupId: row.classGroupId,
      collected: moneyNumber(row.amount),
      teacherShare: moneyNumber(row.teacher),
      paymentCount: row.count,
      paidSessions: row.sessions,
      refundAmount: moneyNumber(refund?.amount),
      refundTeacherShare: moneyNumber(refund?.teacher),
      refundCount: refund?.count ?? 0,
    };
  });
}

export type TeacherDayMoneyRow = { day: string; teacherShare: number; refundTeacherShare: number };

/** The same rows by session day (`YYYY-MM-DD`) — the Earnings trend's input. */
export async function teacherMoneyByDay(
  db: Db,
  centerId: string,
  teacherId: string,
  range: DateRange,
): Promise<TeacherDayMoneyRow[]> {
  const [paid, refunded] = await Promise.all([
    db.$queryRaw<{ day: string; teacher: bigint }[]>`
      SELECT to_char(s."date", 'YYYY-MM-DD') AS "day", COALESCE(SUM(p."teacherShareSnapshot"), 0)::bigint AS "teacher"
      FROM "Payment" p
      JOIN "Session" s ON s."id" = p."sessionId"
      WHERE p."centerId" = ${centerId} AND p."voided" = false AND p."teacherId" = ${teacherId}
        ${dayRangeSql(SESSION_DATE, range)}
      GROUP BY 1`,
    db.$queryRaw<{ day: string; teacher: bigint }[]>`
      SELECT to_char(s."date", 'YYYY-MM-DD') AS "day", COALESCE(SUM(r."teacherShareReversed"), 0)::bigint AS "teacher"
      FROM "Refund" r
      JOIN "Payment" p ON p."id" = r."paymentId"
      JOIN "Session" s ON s."id" = p."sessionId"
      WHERE r."centerId" = ${centerId} AND r."teacherId" = ${teacherId}
        ${dayRangeSql(SESSION_DATE, range)}
      GROUP BY 1`,
  ]);
  const refundByDay = new Map(refunded.map((row) => [row.day, moneyNumber(row.teacher)]));
  return paid.map((row) => ({ day: row.day, teacherShare: moneyNumber(row.teacher), refundTeacherShare: refundByDay.get(row.day) ?? 0 }));
}

/**
 * The teacher share **paid out** (D-W41 item 3): the frozen `teacherShare` of
 * every live claim (`releasedAt` null) on a PAID settlement, for this
 * teacher's payments at this centre whose session falls in the range.
 * Derived from the claims the settlement wrote, never recomputed. A claimed
 * payment can be neither voided nor refunded (claims cover closed sessions
 * only), so it never exceeds the net collected over the same range. Branches
 * only: a workspace holds no settlement (D-W24, the W8c triggers), so this
 * reads 0 there and the Earnings page never calls it for one.
 */
export async function paidOutTeacherShare(
  db: Db,
  centerId: string,
  teacherId: string,
  range: DateRange,
): Promise<number> {
  const rows = await db.$queryRaw<{ teacher: bigint }[]>`
    SELECT COALESCE(SUM(c."teacherShare"), 0)::bigint AS "teacher"
    FROM "SettlementClaim" c
    JOIN "Settlement" st ON st."id" = c."settlementId"
    JOIN "Payment" p ON p."id" = c."paymentId"
    JOIN "Session" s ON s."id" = p."sessionId"
    WHERE c."centerId" = ${centerId} AND c."releasedAt" IS NULL
      AND st."status" = 'PAID' AND st."teacherId" = ${teacherId}
      AND p."teacherId" = ${teacherId} AND p."voided" = false
      ${dayRangeSql(SESSION_DATE, range)}`;
  return moneyNumber(rows[0]?.teacher);
}

export type TeacherRevenueRow = RevenueTotals & { teacherId: string };

/**
 * The by-teacher breakdown (spec §4.1 item 5): one grouped SQL sum on
 * `Payment`, keyed on the `teacherId` snapshot (docs/01 §3 note on
 * `Payment.teacherId`) rather than fetching every payment and reducing in JS.
 * Refunds are subtracted per teacher via a second grouped sum on
 * `Refund.teacherId` (M14) — denormalized on `Refund` for exactly this reason.
 * Every refunded payment's teacher already has a row in `rows` (a refund can
 * only exist against a non-voided payment, which is what `rows` sums), so
 * there is never an orphan refund row to add.
 */
export async function revenueByTeacher(
  db: Db,
  centerId: string,
  range: DateRange,
): Promise<TeacherRevenueRow[]> {
  const [rows, refundRows] = await Promise.all([
    db.$queryRaw<(MoneyRow & { teacherId: string })[]>`
      SELECT p."teacherId",
             COALESCE(SUM(p."amount"), 0)::bigint AS "amount",
             COALESCE(SUM(p."centerShareSnapshot"), 0)::bigint AS "center",
             COALESCE(SUM(p."teacherShareSnapshot"), 0)::bigint AS "teacher",
             COUNT(*)::int AS "count"
      FROM "Payment" p
      JOIN "Session" s ON s."id" = p."sessionId"
      WHERE p."centerId" = ${centerId} AND p."voided" = false ${dayRangeSql(SESSION_DATE, range)}
      GROUP BY p."teacherId"`,
    db.$queryRaw<(MoneyRow & { teacherId: string })[]>`
      SELECT r."teacherId",
             COALESCE(SUM(r."amount"), 0)::bigint AS "amount",
             COALESCE(SUM(r."centerShareReversed"), 0)::bigint AS "center",
             COALESCE(SUM(r."teacherShareReversed"), 0)::bigint AS "teacher",
             COUNT(*)::int AS "count"
      FROM "Refund" r
      JOIN "Payment" p ON p."id" = r."paymentId"
      JOIN "Session" s ON s."id" = p."sessionId"
      WHERE r."centerId" = ${centerId} ${dayRangeSql(SESSION_DATE, range)}
      GROUP BY r."teacherId"`,
  ]);

  const refundByTeacher = new Map(refundRows.map((row) => [row.teacherId, row]));

  return rows
    .map((row) => {
      const refund = refundByTeacher.get(row.teacherId);
      return {
        teacherId: row.teacherId,
        collected: moneyNumber(row.amount) - moneyNumber(refund?.amount),
        centerShare: moneyNumber(row.center) - moneyNumber(refund?.center),
        teacherShare: moneyNumber(row.teacher) - moneyNumber(refund?.teacher),
        paymentCount: row.count,
      };
    })
    .sort((a, b) => b.collected - a.collected);
}

// ── Workbooks (Y13, D-Y13 item 5) ───────────────────────────────────────────
//
// Read off the frozen `WorkbookSale` snapshots only, non-voided sales, so
// for any range: branch share + teacher share = sales total (a CHECK on
// every row). The branch share is branch revenue: Analytics adds it to Net.
// A sale is dated by when it was made (`soldAt`), counted on the branch's
// own calendar day — the range's day markers become the instants that start
// and end those days in `timeZone`.

/** One kind's sales (Z7, D-Z07 item 7): a workbook's copies, or a codes product's codes. */
export type WorkbookKindSales = {
  total: number;
  branchShare: number;
  teacherShare: number;
  /** Copies (WORKBOOK) or codes (CODE) in the sales. */
  copies: number;
  sales: number;
};

export type WorkbookSalesTotals = WorkbookKindSales & {
  /** Z7 — the same figures per kind; the two lines add up to the totals above. */
  byKind: { WORKBOOK: WorkbookKindSales; CODE: WorkbookKindSales };
};

const EMPTY_KIND_SALES: WorkbookKindSales = { total: 0, branchShare: 0, teacherShare: 0, copies: 0, sales: 0 };
const EMPTY_WORKBOOK_SALES: WorkbookSalesTotals = {
  ...EMPTY_KIND_SALES,
  byKind: { WORKBOOK: EMPTY_KIND_SALES, CODE: EMPTY_KIND_SALES },
};

/** The instants a day range covers in `timeZone`: [start of `from`, start of the day after `to`). */
export function rangeInstants(range: DateRange, timeZone: string): { gte?: Date; lt?: Date } {
  return {
    ...(range.from ? { gte: zonedDateTimeToUtc(dateKey(range.from), 0, timeZone) } : {}),
    ...(range.to ? { lt: zonedDateTimeToUtc(dateKey(addDays(range.to, 1)), 0, timeZone) } : {}),
  };
}

/** One teacher's workbook line at one branch (Z6, D-Z06 item 7). */
export type TeacherWorkbookLine = {
  /** Copies in non-voided sales made in the period — Z7: codes included (one code is one copy). */
  copies: number;
  /** Z7 (D-Z07 item 7) — of those, the codes sold (codes products); `copies − codes` are workbook copies. */
  codes: number;
  /** Teacher shares of those sales (frozen snapshots). */
  earned: number;
  /** What the branch paid the teacher for workbooks in the period (advances + payouts). */
  paid: number;
  /** The position over every workbook now: > 0 owed, < 0 paid ahead (a balance — the whole history, D-Y13 item 13). */
  owed: number;
  /** The teacher has a workbook here (deleted ones included): the line shows only then. */
  any: boolean;
};

export const EMPTY_TEACHER_WORKBOOK_LINE: TeacherWorkbookLine = { copies: 0, codes: 0, earned: 0, paid: 0, owed: 0, any: false };

/**
 * The Workbooks line of the teacher's Earnings and of the centre's teacher
 * page (Z6, D-Z06 item 7), at one branch: copies sold, earned and paid in the
 * period (the branch's calendar days, like `workbookSalesTotals`), and what
 * is owed now. Sales and payments are read from their own tables by
 * `teacherId`, never through the workbook list — so a **deleted** workbook
 * keeps counting.
 */
export async function teacherWorkbookLine(
  db: Db,
  centerId: string,
  teacherId: string,
  range: DateRange,
  timeZone: string,
): Promise<TeacherWorkbookLine> {
  const instants = rangeInstants(range, timeZone);
  const soldIn = Prisma.sql`${instants.gte ? Prisma.sql`AND s."soldAt" >= ${instants.gte}` : Prisma.empty}
    ${instants.lt ? Prisma.sql`AND s."soldAt" < ${instants.lt}` : Prisma.empty}`;
  const paidIn = Prisma.sql`${instants.gte ? Prisma.sql`AND p."paidAt" >= ${instants.gte}` : Prisma.empty}
    ${instants.lt ? Prisma.sql`AND p."paidAt" < ${instants.lt}` : Prisma.empty}`;
  const rows = await db.$queryRaw<
    { copies: bigint; codes: bigint; earned: bigint; paid: bigint; earnedAll: bigint; paidAll: bigint; books: bigint }[]
  >`
    SELECT
      COALESCE((SELECT SUM(s."quantity") FROM "WorkbookSale" s
                WHERE s."centerId" = ${centerId} AND s."teacherId" = ${teacherId} AND NOT s."voided" ${soldIn}), 0)::bigint AS "copies",
      COALESCE((SELECT SUM(s."quantity") FROM "WorkbookSale" s
                JOIN "Workbook" b ON b."id" = s."workbookId" AND b."centerId" = s."centerId"
                WHERE s."centerId" = ${centerId} AND s."teacherId" = ${teacherId} AND NOT s."voided"
                  AND b."kind" = 'CODE' ${soldIn}), 0)::bigint AS "codes",
      COALESCE((SELECT SUM(s."teacherShareSnapshot") FROM "WorkbookSale" s
                WHERE s."centerId" = ${centerId} AND s."teacherId" = ${teacherId} AND NOT s."voided" ${soldIn}), 0)::bigint AS "earned",
      COALESCE((SELECT SUM(p."amount") FROM "WorkbookTeacherPayment" p
                WHERE p."centerId" = ${centerId} AND p."teacherId" = ${teacherId} ${paidIn}), 0)::bigint AS "paid",
      COALESCE((SELECT SUM(s."teacherShareSnapshot") FROM "WorkbookSale" s
                WHERE s."centerId" = ${centerId} AND s."teacherId" = ${teacherId} AND NOT s."voided"), 0)::bigint AS "earnedAll",
      COALESCE((SELECT SUM(p."amount") FROM "WorkbookTeacherPayment" p
                WHERE p."centerId" = ${centerId} AND p."teacherId" = ${teacherId}), 0)::bigint AS "paidAll",
      (SELECT COUNT(*) FROM "Workbook" w WHERE w."centerId" = ${centerId} AND w."teacherId" = ${teacherId})::bigint AS "books"`;
  const row = rows[0];
  if (!row) return EMPTY_TEACHER_WORKBOOK_LINE;
  return {
    copies: moneyNumber(row.copies),
    codes: moneyNumber(row.codes),
    earned: moneyNumber(row.earned),
    paid: moneyNumber(row.paid),
    owed: moneyNumber(row.earnedAll) - moneyNumber(row.paidAll),
    any: moneyNumber(row.books) > 0,
  };
}

/** Sums the line over several branches (the teacher's all-branches Earnings). */
export function sumTeacherWorkbookLines(lines: Iterable<TeacherWorkbookLine>): TeacherWorkbookLine {
  const total = { ...EMPTY_TEACHER_WORKBOOK_LINE };
  for (const line of lines) {
    total.copies += line.copies;
    total.codes += line.codes;
    total.earned += line.earned;
    total.paid += line.paid;
    total.owed += line.owed;
    total.any = total.any || line.any;
  }
  return total;
}

/**
 * One branch's workbook sales over a range (optionally one teacher's
 * workbooks). Z7 (D-Z07 item 7): grouped by the product's kind — the totals
 * are the sum of the WORKBOOK and CODE lines (a codes product's "copies" are
 * its codes), so every figure before Z7 reads the same.
 */
export async function workbookSalesTotals(
  db: Db,
  centerId: string,
  range: DateRange,
  timeZone: string,
  teacherId?: string | null,
): Promise<WorkbookSalesTotals> {
  const instants = rangeInstants(range, timeZone);
  const rows = await db.$queryRaw<
    { kind: "WORKBOOK" | "CODE"; total: bigint; center: bigint; teacher: bigint; copies: bigint; count: number }[]
  >`
    SELECT b."kind" AS "kind",
           COALESCE(SUM(w."amount"), 0)::bigint AS "total",
           COALESCE(SUM(w."centerShareSnapshot"), 0)::bigint AS "center",
           COALESCE(SUM(w."teacherShareSnapshot"), 0)::bigint AS "teacher",
           COALESCE(SUM(w."quantity"), 0)::bigint AS "copies",
           COUNT(*)::int AS "count"
    FROM "WorkbookSale" w
    JOIN "Workbook" b ON b."id" = w."workbookId" AND b."centerId" = w."centerId"
    WHERE w."centerId" = ${centerId} AND w."voided" = false
      ${teacherId ? Prisma.sql`AND w."teacherId" = ${teacherId}` : Prisma.empty}
      ${instants.gte ? Prisma.sql`AND w."soldAt" >= ${instants.gte}` : Prisma.empty}
      ${instants.lt ? Prisma.sql`AND w."soldAt" < ${instants.lt}` : Prisma.empty}
    GROUP BY b."kind"`;
  if (rows.length === 0) return EMPTY_WORKBOOK_SALES;
  const line = (kind: "WORKBOOK" | "CODE"): WorkbookKindSales => {
    const row = rows.find((entry) => entry.kind === kind);
    if (!row || row.count === 0) return EMPTY_KIND_SALES;
    return {
      total: moneyNumber(row.total),
      branchShare: moneyNumber(row.center),
      teacherShare: moneyNumber(row.teacher),
      copies: moneyNumber(row.copies),
      sales: row.count,
    };
  };
  const byKind = { WORKBOOK: line("WORKBOOK"), CODE: line("CODE") };
  return { ...sumKindSales([byKind.WORKBOOK, byKind.CODE]), byKind };
}

/** Sums kind lines (integer piastres and counts). */
export function sumKindSales(lines: readonly WorkbookKindSales[]): WorkbookKindSales {
  return lines.reduce(
    (sum, row) => ({
      total: sum.total + row.total,
      branchShare: sum.branchShare + row.branchShare,
      teacherShare: sum.teacherShare + row.teacherShare,
      copies: sum.copies + row.copies,
      sales: sum.sales + row.sales,
    }),
    EMPTY_KIND_SALES,
  );
}

// ── Expenses ────────────────────────────────────────────────────────────────

export type ExpenseTotals = { total: number; count: number };

/** A voided expense (SEC-2b, D-24) is never counted — it stays as a record only. */
export async function expenseTotals(
  db: Db,
  centerId: string,
  range: DateRange,
): Promise<ExpenseTotals> {
  const rows = await db.$queryRaw<{ total: bigint; count: number }[]>`
    SELECT COALESCE(SUM(e."amount"), 0)::bigint AS "total", COUNT(*)::int AS "count"
    FROM "Expense" e
    WHERE e."centerId" = ${centerId} AND e."voided" = false
      ${dayRangeSql(Prisma.sql`e."date"`, range)}`;
  return { total: moneyNumber(rows[0]?.total), count: rows[0]?.count ?? 0 };
}

// ── Money by payment method (BUG1, D-BUG1-6) ────────────────────────────────
//
// The same rows as the figures above, split by the method frozen on each, so
// for any range: sessions − refunds = `revenueTotals().collected`, workbooks =
// `workbookSalesTotals().total` and expenses = `expenseTotals().total`
// (`check:analytics`). Each kind of money keeps its own day:
//   - a payment, its refund and the teacher's pay for a session: the session's;
//     an old settlement for a period: the period's last day;
//   - an expense: its own date;
//   - a workbook or codes sale, and a teacher's workbook payment: the branch's
//     calendar day it was recorded on.
// A voided payment, sale or expense counts nowhere, and only a PAID settlement
// has moved money. One paid before BUG1 has no parts: its whole total is under
// no method (null), never under a guess.
// A corrected method (BUG1B) is already on the row, so the money is under it here
// with nothing more to do, and no total can move.

/**
 * The rows those sums are made of, one per method: where the money went, its
 * method, the row it is on and the day it counts on. The one definition of "money
 * in the period", for the sums and for the corrections made to it.
 */
function methodMoneyRows(centerId: string, range: DateRange, timeZone: string, teacherId?: string | null): Prisma.Sql {
  const instants = rangeInstants(range, timeZone);
  const teacher = (column: Prisma.Sql) => (teacherId ? Prisma.sql`AND ${column} = ${teacherId}` : Prisma.empty);
  const recorded = (column: Prisma.Sql) => Prisma.sql`
    ${instants.gte ? Prisma.sql`AND ${column} >= ${instants.gte}` : Prisma.empty}
    ${instants.lt ? Prisma.sql`AND ${column} < ${instants.lt}` : Prisma.empty}`;
  const settledOn = Prisma.sql`COALESCE(s."date", st."periodTo")`;
  return Prisma.sql`
      SELECT 'sessions' AS "flow", p."methodLabelSnapshot" AS "label", p."amount"::bigint AS "amount", p."id" AS "rowId", ${SESSION_DATE} AS "day"
      FROM "Payment" p JOIN "Session" s ON s."id" = p."sessionId"
      WHERE p."centerId" = ${centerId} AND p."voided" = false
        ${teacher(Prisma.sql`p."teacherId"`)} ${dayRangeSql(SESSION_DATE, range)}
      UNION ALL
      SELECT 'workbooks', w."methodLabelSnapshot", w."amount"::bigint, w."id", w."soldAt"
      FROM "WorkbookSale" w
      WHERE w."centerId" = ${centerId} AND w."voided" = false
        ${teacher(Prisma.sql`w."teacherId"`)} ${recorded(Prisma.sql`w."soldAt"`)}
      UNION ALL
      SELECT 'refunds', r."methodLabelSnapshot", r."amount"::bigint, r."id", ${SESSION_DATE}
      FROM "Refund" r JOIN "Payment" p ON p."id" = r."paymentId" JOIN "Session" s ON s."id" = p."sessionId"
      WHERE r."centerId" = ${centerId}
        ${teacher(Prisma.sql`r."teacherId"`)} ${dayRangeSql(SESSION_DATE, range)}
      UNION ALL
      SELECT 'teachers', sp."methodLabelSnapshot", sp."amount"::bigint, st."id", ${settledOn}
      FROM "SettlementPart" sp JOIN "Settlement" st ON st."id" = sp."settlementId" LEFT JOIN "Session" s ON s."id" = st."sessionId"
      WHERE sp."centerId" = ${centerId} AND st."centerId" = ${centerId} AND st."status" = 'PAID'
        ${teacher(Prisma.sql`st."teacherId"`)} ${dayRangeSql(settledOn, range)}
      UNION ALL
      SELECT 'teachers', NULL, st."totalAmount"::bigint, st."id", ${settledOn}
      FROM "Settlement" st LEFT JOIN "Session" s ON s."id" = st."sessionId"
      WHERE st."centerId" = ${centerId} AND st."status" = 'PAID'
        AND NOT EXISTS (SELECT 1 FROM "SettlementPart" sp WHERE sp."settlementId" = st."id")
        ${teacher(Prisma.sql`st."teacherId"`)} ${dayRangeSql(settledOn, range)}
      UNION ALL
      SELECT 'teachers', wp."methodLabelSnapshot", wp."amount"::bigint, wp."id", wp."paidAt"
      FROM "WorkbookTeacherPayment" wp
      WHERE wp."centerId" = ${centerId}
        ${teacher(Prisma.sql`wp."teacherId"`)} ${recorded(Prisma.sql`wp."paidAt"`)}
      UNION ALL
      SELECT 'expenses', e."methodLabelSnapshot", e."amount"::bigint, e."id", e."date"
      FROM "Expense" e
      WHERE e."centerId" = ${centerId} AND e."voided" = false
        ${dayRangeSql(Prisma.sql`e."date"`, range)}`;
}

/** With a teacher selected, expenses stay the whole branch's, as on the page. */
export async function moneyByMethod(
  db: Db,
  centerId: string,
  range: DateRange,
  timeZone: string,
  teacherId?: string | null,
): Promise<MethodMoney> {
  const rows = await db.$queryRaw<{ flow: MethodFlow; label: string | null; amount: bigint }[]>`
    SELECT m."flow", m."label", SUM(m."amount")::bigint AS "amount" FROM (${methodMoneyRows(centerId, range, timeZone, teacherId)}) m
    GROUP BY m."flow", m."label"
    ORDER BY m."label" NULLS LAST, m."flow"`;
  const book = new MethodMoneyBook();
  for (const row of rows) book.add({ flow: row.flow, label: row.label, amount: moneyNumber(row.amount) });
  return book.result();
}

// ── Corrected payment methods (BUG1B, D-BUG1B-8) ────────────────────────────
//
// The corrections behind the table above: those of money that counts in the
// period, on the day that money counts, whenever the correction was made. So the
// count under a table always explains that table. A voided row's are not in it.

const CORRECTED_ROW = Prisma.sql`COALESCE(c."paymentId", c."workbookSaleId", c."settlementId", c."refundId", c."expenseId", c."workbookTeacherPaymentId")`;

export async function methodCorrectionCount(
  db: Db,
  centerId: string,
  range: DateRange,
  timeZone: string,
  teacherId?: string | null,
): Promise<number> {
  const rows = await db.$queryRaw<{ count: number }[]>`
    SELECT COUNT(DISTINCT c."id")::int AS "count"
    FROM "MethodCorrection" c JOIN (${methodMoneyRows(centerId, range, timeZone, teacherId)}) m ON m."rowId" = ${CORRECTED_ROW}
    WHERE c."centerId" = ${centerId}`;
  return rows[0]?.count ?? 0;
}

/** One correction of the period: whose money, its day and its (unchanged) amount. */
export type CorrectedMoney = {
  correctionId: string;
  kind: MoneyRowKind;
  rowId: string;
  flow: MethodFlow;
  /** A calendar day for session money and expenses; an instant for workbook money. */
  day: Date;
  amount: number;
  sessionId: string | null;
  correctedAt: Date;
};

/** The same corrections, one row each, the newest correction first. */
export async function correctedMoneyInPeriod(
  db: Db,
  centerId: string,
  range: DateRange,
  timeZone: string,
  teacherId?: string | null,
): Promise<CorrectedMoney[]> {
  const rows = await db.$queryRaw<(Omit<CorrectedMoney, "amount"> & { amount: bigint })[]>`
    SELECT c."id" AS "correctionId",
      CASE WHEN c."paymentId" IS NOT NULL THEN 'payment' WHEN c."workbookSaleId" IS NOT NULL THEN 'workbookSale'
           WHEN c."settlementId" IS NOT NULL THEN 'settlement' WHEN c."refundId" IS NOT NULL THEN 'refund'
           WHEN c."expenseId" IS NOT NULL THEN 'expense' ELSE 'workbookTeacherPayment' END AS "kind",
      m."rowId", m."flow", m."day", m."amount", c."correctedAt",
      (SELECT x."sessionId" FROM "Payment" x WHERE x."id" = c."paymentId"
       UNION ALL SELECT x."sessionId" FROM "WorkbookSale" x WHERE x."id" = c."workbookSaleId"
       UNION ALL SELECT x."sessionId" FROM "Settlement" x WHERE x."id" = c."settlementId"
       UNION ALL SELECT p."sessionId" FROM "Refund" x JOIN "Payment" p ON p."id" = x."paymentId" WHERE x."id" = c."refundId") AS "sessionId"
    FROM "MethodCorrection" c JOIN (
      SELECT r."rowId", r."flow", r."day", SUM(r."amount")::bigint AS "amount"
      FROM (${methodMoneyRows(centerId, range, timeZone, teacherId)}) r GROUP BY r."rowId", r."flow", r."day"
    ) m ON m."rowId" = ${CORRECTED_ROW}
    WHERE c."centerId" = ${centerId}
    ORDER BY c."correctedAt" DESC, c."number" DESC, c."id"`;
  return rows.map((row) => ({ ...row, amount: moneyNumber(row.amount) }));
}

// ── Users (spec §4.1 item 5 "Users: total/new students, total/active/new teachers") ─

export type StudentCounts = { total: number; new: number };
export type TeacherCounts = { total: number; active: number; new: number };

const TEACHER_ROLE = "TEACHER" as const;

export async function studentCounts(
  db: Db,
  centerId: string,
  range: DateRange,
): Promise<StudentCounts> {
  const createdAt = dateWhere(range);
  const [total, newCount] = await Promise.all([
    db.studentProfile.count({ where: { centerId, active: true } }),
    createdAt
      ? db.studentProfile.count({ where: { centerId, createdAt } })
      : Promise.resolve(0),
  ]);
  return { total, new: newCount };
}

export async function teacherCounts(
  db: Db,
  centerId: string,
  range: DateRange,
): Promise<TeacherCounts> {
  const createdAt = dateWhere(range);
  const [total, active, newCount] = await Promise.all([
    db.membership.count({ where: { centerId, role: TEACHER_ROLE } }),
    db.membership.count({ where: { centerId, role: TEACHER_ROLE, active: true } }),
    createdAt
      ? db.membership.count({ where: { centerId, role: TEACHER_ROLE, createdAt } })
      : Promise.resolve(0),
  ]);
  return { total, active, new: newCount };
}

// ── Attendance status counts (Dashboard "today" summary) ────────────────────

export type AttendanceStatusCounts = Record<AttendanceStatus, number>;

const EMPTY_STATUS_COUNTS: AttendanceStatusCounts = {
  PRESENT: 0,
  LATE: 0,
  ABSENT: 0,
};

/**
 * Attendance-status counts for every session in a date range — one `groupBy`
 * on `SessionAttendee`, the same pattern `sessionReceiptTotals`
 * (`lib/db/payments.ts`) already uses for a single session.
 */
export async function attendanceStatusCounts(
  db: Db,
  centerId: string,
  range: DateRange,
): Promise<AttendanceStatusCounts> {
  const date = dateWhere(range);
  const rows = await db.sessionAttendee.groupBy({
    by: ["attendanceStatus"],
    // T5 — a drop-in's ABSENT row is never an absence (lib/attendance-rules.ts).
    // ADD8: students; the day's fast names have their own line (`fastAttendanceTotals`).
    where: { centerId, studentProfileId: { not: null }, ...EXCLUDE_DROP_IN_NO_SHOWS, ...(date ? { session: { date } } : {}) },
    _count: { attendanceStatus: true },
  });

  const counts = { ...EMPTY_STATUS_COUNTS };
  for (const row of rows) counts[row.attendanceStatus] = row._count.attendanceStatus;
  return counts;
}
