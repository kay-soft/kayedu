import type { Prisma, PrismaClient, SettlementStatus } from "@prisma/client";

// Relative imports on purpose — `npm run check:settlements` exercises this
// module directly, outside the Next.js runtime.
import type { CurrentMethodPart } from "../method-correction.ts";
import { sessionLabelSelect } from "../session-label.ts";
import { wasMethodCorrected } from "./method-corrections.ts";
import { moneyNumber } from "./money-sums.ts";
import { payerAt, type Payer } from "./signatures.ts";

/**
 * The settlements **day view** (Y12, D-Y12) — what a branch owes each
 * teacher, session by session. Reads only: the one writer is
 * `lib/db/settlements.ts`'s `payTeacherForSession`.
 *
 * The sessions come from the scoped helper (`scoped(ctx).settlements
 * .boardSessions`, which applies `centerId` and the data-visibility window,
 * CLAUDE.md rules 1 and 9); this module adds, per session, the money and who
 * settled it — every figure read from the frozen payment snapshots (64-bit SQL
 * sums, D-17), never recomputed from class config (rule 2):
 *
 * - **collected** — non-voided, non-refunded payments' `amount` (the receipt's
 *   "collected, net of refunds");
 * - **discounts** by bearer — the frozen parts on payments neither voided nor
 *   refunded (D-AA7-1: the receipt's own rule);
 * - **branch share / teacher share** — the non-voided, non-refunded payments'
 *   frozen shares, so branch + teacher = collected;
 * - **payable** — the teacher share no live claim holds yet: exactly what
 *   Pay teacher would claim now;
 * - **settlement** — the PAID / DRAFT / APPROVED settlement holding the
 *   session's live claims, or the session's own settlement (a legacy 0-total
 *   one holds no claims).
 */

type Db = PrismaClient | Prisma.TransactionClient;

/** The session fields the day view (and the teacher's mirror) shows. */
export function boardSessionSelect(centerId: string) {
  return {
    id: true,
    date: true,
    startTime: true,
    endTime: true,
    status: true,
    closedAt: true,
    rescheduledToId: true,
    teacherId: true,
    ...sessionLabelSelect(centerId),
    _count: { select: { attendees: { where: { attendanceStatus: { in: ["PRESENT", "LATE"] } } } } },
  } as const satisfies Prisma.SessionSelect;
}

export type BoardSession = Prisma.SessionGetPayload<{ select: ReturnType<typeof boardSessionSelect> }>;

export type BoardSettlementRef = {
  id: string;
  status: SettlementStatus;
  /** "session" — this session's own settlement; "period" — a legacy period roll-up. */
  kind: "session" | "period";
  periodFrom: Date | null;
  periodTo: Date | null;
  paidBy: string | null;
  paidAt: Date | null;
  createdBy: string;
  createdAt: Date;
  /** What it paid, whole: more than this session's share when `kind` is "period". */
  totalAmount: number;
  /** BUG1 — how it is paid; empty = "Not recorded". A legacy period's parts are the whole period's. */
  parts: CurrentMethodPart[];
};

export type BoardFigures = {
  /** Payments that count (non-voided). */
  paidCount: number;
  collected: number;
  discountBranch: number;
  discountTeacher: number;
  branchShare: number;
  teacherShare: number;
  /** The teacher share no live claim holds — what Pay teacher would pay now. */
  payable: number;
  /** The teacher share held by live claims of this session's payments. */
  claimed: number;
};

/**
 * - `notClosed` — live or upcoming: listed muted, nothing to do yet;
 * - `notSettled` — closed, a positive share no settlement holds: Pay teacher;
 * - `nothingToPay` — closed, unsettled, a share of 0;
 * - `settled` — a PAID settlement holds it (its own, or a legacy period);
 * - `olderPending` — a legacy DRAFT/APPROVED settlement holds it: finish
 *   that one in the Older settlements panel.
 */
export type BoardState = "notClosed" | "notSettled" | "nothingToPay" | "settled" | "olderPending";

export type BoardRow = {
  session: BoardSession;
  attended: number;
  figures: BoardFigures;
  settlement: BoardSettlementRef | null;
  state: BoardState;
  /** A moved or cancelled session — listed only when it carries money or a settlement. */
  offSchedule: boolean;
};

const ZERO: BoardFigures = {
  paidCount: 0,
  collected: 0,
  discountBranch: 0,
  discountTeacher: 0,
  branchShare: 0,
  teacherShare: 0,
  payable: 0,
  claimed: 0,
};

/** Pure: the one rule for a row's state (the gate asserts it by direct call). */
export function boardState(
  closed: boolean,
  figures: Pick<BoardFigures, "payable">,
  settlement: Pick<BoardSettlementRef, "status"> | null,
): BoardState {
  if (settlement?.status === "PAID") return "settled";
  if (settlement && (settlement.status === "DRAFT" || settlement.status === "APPROVED")) return "olderPending";
  if (!closed) return "notClosed";
  return figures.payable > 0 ? "notSettled" : "nothingToPay";
}

/**
 * Money and settlement for each of `sessions` — two queries for the whole
 * list, whatever its length. `centerId` filters every table (rule 1).
 */
export async function settlementBoardRows(
  db: Db,
  centerId: string,
  sessions: readonly BoardSession[],
): Promise<BoardRow[]> {
  if (sessions.length === 0) return [];
  const ids = sessions.map((session) => session.id);

  const [money, claimRefs, ownSettlements] = await Promise.all([
    db.$queryRaw<
      {
        sessionId: string;
        paidCount: number;
        collected: bigint;
        discountBranch: bigint;
        discountTeacher: bigint;
        branchShare: bigint;
        teacherShare: bigint;
        payable: bigint;
        claimed: bigint;
      }[]
    >`
      SELECT
        p."sessionId" AS "sessionId",
        (COUNT(*) FILTER (WHERE NOT p."voided"))::int AS "paidCount",
        COALESCE(SUM(p."amount") FILTER (WHERE NOT p."voided" AND NOT p."refunded"), 0)::bigint AS "collected",
        COALESCE(SUM(p."discountCenterPartSnapshot") FILTER (WHERE NOT p."voided" AND NOT p."refunded"), 0)::bigint AS "discountBranch",
        COALESCE(SUM(p."discountTeacherPartSnapshot") FILTER (WHERE NOT p."voided" AND NOT p."refunded"), 0)::bigint AS "discountTeacher",
        COALESCE(SUM(p."centerShareSnapshot") FILTER (WHERE NOT p."voided" AND NOT p."refunded"), 0)::bigint AS "branchShare",
        COALESCE(SUM(p."teacherShareSnapshot") FILTER (WHERE NOT p."voided" AND NOT p."refunded"), 0)::bigint AS "teacherShare",
        COALESCE(SUM(p."teacherShareSnapshot") FILTER (
          WHERE NOT p."voided" AND NOT p."refunded" AND NOT EXISTS (
            SELECT 1 FROM "SettlementClaim" c
            WHERE c."paymentId" = p."id" AND c."centerId" = ${centerId} AND c."releasedAt" IS NULL
          )
        ), 0)::bigint AS "payable",
        COALESCE((
          SELECT SUM(c."teacherShare") FROM "SettlementClaim" c
          JOIN "Payment" q ON q."id" = c."paymentId"
          WHERE c."centerId" = ${centerId} AND c."releasedAt" IS NULL
            AND q."centerId" = ${centerId} AND q."sessionId" = p."sessionId"
        ), 0)::bigint AS "claimed"
      FROM "Payment" p
      WHERE p."centerId" = ${centerId} AND p."sessionId" = ANY(${ids}::text[])
      GROUP BY p."sessionId"`,
    db.settlementClaim.findMany({
      where: { centerId, releasedAt: null, payment: { centerId, sessionId: { in: ids } } },
      // One row per live claim (a legacy period claims across many sessions).
      select: { payment: { select: { sessionId: true } }, settlement: { select: SETTLEMENT_REF_SELECT } },
    }),
    db.settlement.findMany({
      where: { centerId, sessionId: { in: ids }, status: { not: "CANCELLED" } },
      select: { ...SETTLEMENT_REF_SELECT, sessionId: true },
    }),
  ]);

  const figuresBySession = new Map<string, BoardFigures>();
  for (const row of money) {
    figuresBySession.set(row.sessionId, {
      paidCount: row.paidCount,
      collected: moneyNumber(row.collected),
      discountBranch: moneyNumber(row.discountBranch),
      discountTeacher: moneyNumber(row.discountTeacher),
      branchShare: moneyNumber(row.branchShare),
      teacherShare: moneyNumber(row.teacherShare),
      payable: moneyNumber(row.payable),
      claimed: moneyNumber(row.claimed),
    });
  }

  // A session's own settlement wins; otherwise the (legacy period)
  // settlement holding its claims. Claims are per payment, and a closed
  // session's payments are claimed together, so one settlement per session.
  const settlementBySession = new Map<string, BoardSettlementRef>();
  for (const claim of claimRefs) {
    const sessionId = claim.payment.sessionId;
    if (!settlementBySession.has(sessionId)) settlementBySession.set(sessionId, toRef(claim.settlement));
  }
  for (const own of ownSettlements) {
    if (own.sessionId) settlementBySession.set(own.sessionId, toRef(own));
  }

  const rows: BoardRow[] = [];
  for (const session of sessions) {
    const figures = figuresBySession.get(session.id) ?? ZERO;
    const settlement = settlementBySession.get(session.id) ?? null;
    const offSchedule = session.status === "CANCELLED" || session.rescheduledToId !== null;
    // A cancelled or moved session with no money and no settlement is noise here.
    if (offSchedule && figures.paidCount === 0 && !settlement) continue;
    rows.push({
      session,
      attended: session._count.attendees,
      figures,
      settlement,
      state: boardState(session.closedAt !== null, figures, settlement),
      offSchedule,
    });
  }
  return rows;
}

const SETTLEMENT_REF_SELECT = {
  id: true,
  status: true,
  sessionId: true,
  periodFrom: true,
  periodTo: true,
  paidBy: true,
  paidAt: true,
  createdBy: true,
  createdAt: true,
  totalAmount: true,
  parts: { select: { paymentMethodId: true, methodLabelSnapshot: true, amount: true }, orderBy: { position: "asc" } },
} as const satisfies Prisma.SettlementSelect;

function toRef(row: Prisma.SettlementGetPayload<{ select: typeof SETTLEMENT_REF_SELECT }>): BoardSettlementRef {
  return {
    id: row.id,
    status: row.status,
    kind: row.sessionId ? "session" : "period",
    periodFrom: row.periodFrom,
    periodTo: row.periodTo,
    paidBy: row.paidBy,
    paidAt: row.paidAt,
    createdBy: row.createdBy,
    createdAt: row.createdAt,
    totalAmount: row.totalAmount,
    parts: row.parts,
  };
}

export type TeacherHeld = { teacherId: string; sessions: number; total: number };

/** "Not settled only": the payable total per teacher, largest first. Pure. */
export function heldByTeacher(rows: readonly BoardRow[]): TeacherHeld[] {
  const byTeacher = new Map<string, TeacherHeld>();
  for (const row of rows) {
    if (row.state !== "notSettled") continue;
    const entry = byTeacher.get(row.session.teacherId) ?? { teacherId: row.session.teacherId, sessions: 0, total: 0 };
    entry.sessions += 1;
    entry.total += row.figures.payable;
    byTeacher.set(row.session.teacherId, entry);
  }
  return [...byTeacher.values()].sort((a, b) => b.total - a.total || a.teacherId.localeCompare(b.teacherId));
}

/**
 * The slip of one settled session (D-Y12 item 3): the session's figures and
 * the PAID settlement that holds them, or `null` when no PAID settlement does
 * (a slip is printed for a paid session only). The figures are this
 * module's, so the slip and the day view's row never disagree.
 */
export async function settlementSlip(
  db: Db,
  centerId: string,
  session: BoardSession,
): Promise<{ row: BoardRow; settlement: BoardSettlementRef; payer: Payer | null; methodCorrected: boolean } | null> {
  const [row] = await settlementBoardRows(db, centerId, [session]);
  if (!row || row.state !== "settled" || !row.settlement) return null;
  // The payer's name at this branch (rule 4), and their signature here (AA7).
  const [payer, methodCorrected] = await Promise.all([
    row.settlement.paidBy ? payerAt(db, centerId, row.settlement.paidBy) : null,
    wasMethodCorrected(db, centerId, "settlement", row.settlement.id),
  ]);
  return { row, settlement: row.settlement, payer, methodCorrected };
}
