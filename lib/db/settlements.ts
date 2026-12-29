import type { Prisma, PrismaClient, Settlement, SettlementStatus } from "@prisma/client";
// Relative imports on purpose — `npm run check:settlements` and
// `npm run check:session-lifecycle` exercise this module directly.
import { MAX_STORED_PIASTRES, shareOutParts, type PaidWithInput } from "../money.ts";
import { addDays, dateKey, todayInTimezone } from "../scheduling.ts";
// The longest period one settlement may cover — a year and a day (D-16).
import { MAX_SETTLEMENT_PERIOD_DAYS } from "../validation/settlements.ts";
import { BRANCH_ONLY } from "./center-kind.ts";
import { frozenParts, type FrozenPart, type PaidWithError } from "./payment-methods.ts";
import {
  centerTimeZone,
  sessionsDueForAutoClose,
  ensureSessionOpenOrAutoClose,
} from "./session-lifecycle.ts";

/**
 * Teacher settlements — the payout register (M14, spec §5 "Teacher
 * settlements", docs/01-data-model.md "Finance-adjacent layer").
 *
 * **Y12 (D-Y12): settling is per session, in one step.** The day view's Pay
 * teacher calls `payTeacherForSession` (and "Pay all for <teacher>"
 * `payTeacherForSessions`), which create one closed session's settlement
 * already PAID with its claims. New period settlements are refused
 * (`periodSettlementsRetired`); legacy DRAFT/APPROVED rows are still finished
 * through `cancelSettlement`/`paySettlement` (D-12 unchanged for them). This is the
 * ONLY place a `Settlement` or `SettlementClaim` row is created or
 * transitioned — a pure reader/deriver of the existing frozen ledger, never a
 * writer of `Payment`'s money fields (CLAUDE.md rule 2).
 *
 * **Claims (SEC-2b, D-05 (c) — closes OD-8 and SEC-06).** A settlement does
 * not "cover a range" any more; it **claims payments**. Creating one writes a
 * `SettlementClaim` per payment it counts, in the same transaction, and its
 * total is the sum of those claims' frozen teacher shares. A payment belongs to
 * at most one live claim — the database refuses a second
 * (`SettlementClaim_one_live_per_payment`, a partial unique index) — so the
 * same teacher share can never be paid out twice, whichever shapes (session,
 * period) or overlaps are involved. Overlapping periods are therefore allowed
 * when they pick up money no live settlement holds yet (a session still live
 * when the first period was settled, OD-8); a settlement that would claim
 * nothing new over a range or session another live settlement already covers
 * is refused as before (`overlappingSettlement` / `sessionAlreadySettled`).
 *
 * Every creation first takes a transaction-scoped advisory lock per (centre,
 * teacher), so two concurrent creates for one teacher serialize and the second
 * reads the first's claims with a fresh statement. Transitions are
 * conditional updates on the expected status, so a double click changes
 * nothing twice.
 *
 * **How it was paid (BUG1, D-BUG1-1).** The transaction that makes a settlement
 * PAID also writes its `SettlementPart` rows — one method for all of it, or
 * parts that add up to its total to the piastre, refused otherwise
 * (`partsMismatch`), never adjusted. They are checked before anything is
 * written, and by a deferred database trigger at commit. `paidWith` is always
 * sent by the screens; the seed's and the gates' older fixtures send none, and
 * such a payout reads "Not recorded".
 *
 * **PERSONAL workspaces are never settled (W8c, D-W24, D-W40 item 3, CLAUDE.md
 * rule 15).** A workspace payment is the teacher's own money from the moment
 * it is recorded. Both creators refuse a PERSONAL centre
 * (`workspaceNotSettled`) before anything is locked or written,
 * `claimablePayments` reads BRANCH payments only, and the database refuses a
 * `Settlement` or `SettlementClaim` row in a PERSONAL centre (the W8c
 * triggers) — three guards, so no path reaches a workspace payment.
 *
 * Takes a `Prisma.TransactionClient` exactly like `lib/db/payments.ts`'s
 * `recordPayment`/`voidPayment` and `lib/db/refunds.ts`'s `refundPayment` —
 * the caller wraps every write here in `prisma.$transaction()` and writes its
 * audit row on the same client (SEC-60).
 */

type Db = PrismaClient | Prisma.TransactionClient;

/** DRAFT/APPROVED — a settlement whose payout has not left the centre yet. */
const UNPAID_SETTLEMENT_STATUSES: SettlementStatus[] = ["DRAFT", "APPROVED"];
const CANCELLED: SettlementStatus = "CANCELLED";


/**
 * Whether `centerId` may hold settlements at all: false only for a PERSONAL
 * workspace (D-W24). Any other id — a branch, or one that names no centre —
 * goes on exactly as before, so branch behaviour is unchanged.
 */
async function isSettleableCenter(tx: Db, centerId: string): Promise<boolean> {
  const personal = await tx.center.count({ where: { id: centerId, kind: "PERSONAL" } });
  return personal === 0;
}

/** Enough for a year of one teacher's sessions; the close sweep's own cap. */
const PERIOD_CLOSE_SWEEP_LIMIT = 5_000;

export type AdjustedSettlement = { settlement: Settlement; previousTotal: number };

/**
 * Serializes settlement creation for one (centre, teacher): a
 * transaction-scoped advisory lock, released at commit/rollback. Must run
 * inside the caller's transaction.
 */
async function lockTeacherSettlements(tx: Db, centerId: string, teacherId: string): Promise<void> {
  const key = `settlement:${centerId}:${teacherId}`;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
}

/**
 * A payment's teacher share is leaving the ledger after the fact — refunded
 * (M14) or voided (R2) — so every DRAFT/APPROVED settlement whose stored total
 * **had counted it** is reduced by `teacherShareReversed`, in the caller's
 * transaction. The one implementation of that rule, shared by
 * `lib/db/refunds.ts`'s `refundPayment` and `lib/db/payments.ts`'s void path.
 * A PAID settlement is never touched (the money already left the centre —
 * spec §5 "Settlement totals").
 *
 * "Had counted it" is the payment's **live claim** (SEC-2b): the claim is
 * released in the same step, so a settlement's total always equals the sum of
 * its live claims. In practice this never fires for a claim-based settlement —
 * it claims only closed sessions, and a closed session refuses both void and
 * refund. It stays for a settlement with **no claims at all** (created before
 * claims existed and not backfilled, or written by hand), judged by the
 * pre-SEC-2b scope rule: the payment existed when the settlement was created,
 * and — for an R2 settlement (`closedSessionsOnly`) — its session was already
 * closed then.
 */
export async function adjustUnpaidSettlementsForReversal(
  tx: Db,
  centerId: string,
  payment: {
    id: string;
    teacherId: string;
    sessionId: string;
    recordedAt: Date;
    session: { date: Date; closedAt: Date | null };
  },
  teacherShareReversed: number,
): Promise<AdjustedSettlement[]> {
  const [claimed, unclaimedLegacy] = await Promise.all([
    tx.settlement.findMany({
      where: {
        centerId,
        status: { in: UNPAID_SETTLEMENT_STATUSES },
        claims: { some: { paymentId: payment.id, releasedAt: null } },
      },
    }),
    tx.settlement.findMany({
      where: {
        centerId,
        teacherId: payment.teacherId,
        status: { in: UNPAID_SETTLEMENT_STATUSES },
        createdAt: { gte: payment.recordedAt },
        claims: { none: {} },
        OR: [
          { sessionId: payment.sessionId },
          { periodFrom: { lte: payment.session.date }, periodTo: { gte: payment.session.date } },
        ],
      },
    }),
  ]);
  const legacy = unclaimedLegacy.filter((settlement) => {
    if (!settlement.closedSessionsOnly) return true;
    const closedAt = payment.session.closedAt;
    return closedAt !== null && closedAt <= settlement.createdAt;
  });

  const adjusted: AdjustedSettlement[] = [];
  for (const settlement of [...claimed, ...legacy]) {
    const previousTotal = settlement.totalAmount;
    // The floor at 0 is a defensive safety net, never expected to bind:
    // the payment contributed exactly this share to the total at creation.
    const updated = await tx.settlement.update({
      where: { id: settlement.id },
      data: { totalAmount: Math.max(0, previousTotal - teacherShareReversed) },
    });
    adjusted.push({ settlement: updated, previousTotal });
  }
  if (claimed.length > 0) {
    await tx.settlementClaim.updateMany({
      where: { centerId, paymentId: payment.id, releasedAt: null, settlementId: { in: claimed.map((s) => s.id) } },
      data: { releasedAt: new Date() },
    });
  }
  return adjusted;
}

/**
 * The payments a new settlement may claim (CLAUDE.md rule 7 "Settlements
 * derive, never recompute"): this teacher's non-voided AND non-refunded
 * payments in scope that **no live settlement has claimed** — read by a fresh
 * statement after the teacher's lock is held. Excluding already-refunded
 * payments keeps "a refunded payment cannot be included in a settlement's
 * total" true at creation (spec §5 "Teacher settlements").
 */
async function claimablePayments(
  tx: Db,
  centerId: string,
  teacherId: string,
  scopeWhere: Prisma.PaymentWhereInput,
): Promise<{ id: string; teacherShareSnapshot: number }[]> {
  return tx.payment.findMany({
    where: {
      centerId,
      teacherId,
      voided: false,
      refunded: false,
      settlementClaims: { none: { releasedAt: null } },
      // D-W24: never a PERSONAL workspace's payment, whatever centre id is passed.
      center: BRANCH_ONLY,
      ...scopeWhere,
    },
    select: { id: true, teacherShareSnapshot: true },
    orderBy: [{ recordedAt: "asc" }, { id: "asc" }],
  });
}

/** Writes the settlement and its claims; refuses a total beyond `integer`. */
async function writeSettlementWithClaims(
  tx: Db,
  centerId: string,
  data: Omit<Prisma.SettlementUncheckedCreateInput, "centerId" | "totalAmount">,
  claimable: { id: string; teacherShareSnapshot: number }[],
): Promise<CreateSettlementResult> {
  // Each share is ≤ the integer ceiling and there are at most thousands, so
  // this plain sum is exact (D-17); the stored total must still fit `integer`.
  const totalAmount = claimable.reduce((sum, payment) => sum + payment.teacherShareSnapshot, 0);
  if (totalAmount > MAX_STORED_PIASTRES) return { ok: false, error: "totalTooLarge" };
  const settlement = await tx.settlement.create({ data: { ...data, centerId, totalAmount } });
  if (claimable.length > 0) {
    await tx.settlementClaim.createMany({
      data: claimable.map((payment) => ({
        centerId,
        settlementId: settlement.id,
        paymentId: payment.id,
        teacherShare: payment.teacherShareSnapshot,
      })),
    });
  }
  return { ok: true, settlement, claimedPayments: claimable.length };
}

/**
 * Writes how each of `settlements` was paid. `parts` make their totals'
 * sum (checked by `frozenParts`), and are shared out over them in the order
 * given (D-BUG1-3).
 */
async function writeParts(
  tx: Db,
  centerId: string,
  settlements: readonly { id: string; totalAmount: number }[],
  parts: readonly FrozenPart[],
): Promise<void> {
  const labels = new Map(parts.map((part) => [part.paymentMethodId, part.methodLabelSnapshot]));
  const shared = shareOutParts(parts, settlements.map((settlement) => settlement.totalAmount));
  await tx.settlementPart.createMany({
    data: shared.flatMap((own, index) =>
      own.map((part, position) => ({
        centerId,
        settlementId: settlements[index].id,
        paymentMethodId: part.paymentMethodId,
        methodLabelSnapshot: labels.get(part.paymentMethodId)!,
        amount: part.amount,
        position,
      })),
    ),
  });
}

export type SettlementWriteError =
  | PaidWithError
  | "sessionNotFound"
  | "sessionNotClosed"
  | "sessionAlreadySettled"
  | "invalidRange"
  | "futureRange"
  | "rangeTooLong"
  | "overlappingSettlement"
  | "totalTooLarge"
  // W8c (D-W24, D-W40 item 3): a PERSONAL workspace is never settled.
  | "workspaceNotSettled"
  // Y12 (D-Y12): Pay teacher on a share of 0, a confirm that showed another
  // total, and a new period settlement (retired).
  | "nothingToPay"
  | "amountChanged"
  | "periodSettlementsRetired";

export type CreateSettlementResult =
  | { ok: true; settlement: Settlement; claimedPayments: number }
  | { ok: false; error: SettlementWriteError };

/**
 * One session's settlement, the shape both session writers share: the
 * teacher is derived from the session itself (a session has exactly one
 * teacher), and it claims every unclaimed payment of the session. Refused
 * (`sessionAlreadySettled`) when a live settlement of this session already
 * exists, or when every payment of it is already claimed elsewhere.
 *
 * R2: **refused unless the session is closed** (`sessionNotClosed`) — a live
 * session's payments can still be voided or refunded, so settling it would
 * freeze a number that may yet change. A session whose day has ended is
 * closed (AUTO) right here first, then settled. Since SEC-2b a CANCELLED or
 * rescheduled session closes at the end of its day too, and is settled like
 * any closed session.
 */
async function settleOneSession(
  tx: Db,
  centerId: string,
  sessionId: string,
  actorId: string,
  now: Date,
  shape:
    | { paidNow: false }
    | { paidNow: true; expectedTotal?: number; expectedTeacherId?: string; paidWith?: readonly PaidWithInput[] },
): Promise<CreateSettlementResult> {
  if (!(await isSettleableCenter(tx, centerId))) return { ok: false, error: "workspaceNotSettled" };
  const gate = await ensureSessionOpenOrAutoClose(tx, sessionId, centerId, now, {
    allowTerminal: true,
  });
  if (gate.status === "missing") return { ok: false, error: "sessionNotFound" };
  if (gate.status === "open") return { ok: false, error: "sessionNotClosed" };

  const session = await tx.session.findFirst({
    where: { centerId, id: sessionId },
    select: { id: true, teacherId: true },
  });
  if (!session) return { ok: false, error: "sessionNotFound" };
  // "Pay all for <teacher>": a session of another teacher is not this list's.
  if (shape.paidNow && shape.expectedTeacherId !== undefined && shape.expectedTeacherId !== session.teacherId) {
    return { ok: false, error: "sessionNotFound" };
  }

  await lockTeacherSettlements(tx, centerId, session.teacherId);

  const existing = await tx.settlement.findFirst({
    where: { centerId, sessionId, status: { not: CANCELLED } },
    select: { id: true },
  });
  if (existing) return { ok: false, error: "sessionAlreadySettled" };

  const claimable = await claimablePayments(tx, centerId, session.teacherId, { sessionId });
  if (claimable.length === 0) {
    const claimedElsewhere = await tx.settlementClaim.count({
      where: { centerId, releasedAt: null, payment: { centerId, sessionId } },
    });
    if (claimedElsewhere > 0) return { ok: false, error: "sessionAlreadySettled" };
  }

  if (!shape.paidNow) {
    return writeSettlementWithClaims(
      tx,
      centerId,
      { teacherId: session.teacherId, sessionId, createdBy: actorId },
      claimable,
    );
  }

  // Y12 (D-Y12): one session's frozen share, paid in cash at hand-over. A
  // share of 0 has nothing to hand over — the day view says "Nothing to pay"
  // and the server agrees, so no empty payout is ever printed or audited.
  const total = claimable.reduce((sum, payment) => sum + payment.teacherShareSnapshot, 0);
  if (total === 0) return { ok: false, error: "nothingToPay" };
  // What the confirm showed must be what is paid (a legacy draft cancelled in
  // between could have released claims and changed it).
  if (shape.expectedTotal !== undefined && shape.expectedTotal !== total) {
    return { ok: false, error: "amountChanged" };
  }
  const paidWith = shape.paidWith ? await frozenParts(tx, centerId, shape.paidWith, total) : null;
  if (paidWith && !paidWith.ok) return paidWith;
  const written = await writeSettlementWithClaims(
    tx,
    centerId,
    {
      teacherId: session.teacherId,
      sessionId,
      status: "PAID",
      createdBy: actorId,
      createdAt: now,
      approvedBy: actorId,
      approvedAt: now,
      paidBy: actorId,
      paidAt: now,
    },
    claimable,
  );
  if (written.ok && paidWith) await writeParts(tx, centerId, [written.settlement], paidWith.parts);
  return written;
}

/**
 * **Pay teacher (Y12, D-Y12) — the one settlement writer the UI uses.** One
 * closed session's teacher share, created **already PAID** in one step:
 * `status` PAID with `approvedBy`/`approvedAt` and `paidBy`/`paidAt` all set
 * to the actor and `now`, written in the caller's transaction together with
 * its claims. SEC-2b's claim rules apply unchanged — closed sessions only,
 * one live claim per payment (the partial unique index), BRANCH only (the
 * `workspaceNotSettled` refusal, `claimablePayments`' BRANCH filter and the
 * two W8c triggers). The DRAFT → APPROVED steps and D-12's "a non-owner never
 * pays what they created" do not apply to this path: it is one session's
 * frozen share, paid in cash at hand-over, audited (`settlement.pay`) and
 * printed (the slip). A PAID settlement stays final.
 *
 * Refused with `nothingToPay` when the share is 0, and with `amountChanged`
 * when `expectedTotal` (what the confirm showed) differs from the total now.
 * `paidWith` says how it was paid (BUG1, the module comment above).
 */
export async function payTeacherForSession(
  tx: Db,
  centerId: string,
  sessionId: string,
  actorId: string,
  options: { now?: Date; expectedTotal?: number; expectedTeacherId?: string; paidWith?: readonly PaidWithInput[] } = {},
): Promise<CreateSettlementResult> {
  return settleOneSession(tx, centerId, sessionId, actorId, options.now ?? new Date(), {
    paidNow: true,
    expectedTotal: options.expectedTotal,
    expectedTeacherId: options.expectedTeacherId,
    paidWith: options.paidWith,
  });
}

export type PayTeacherForSessionsResult =
  | { ok: true; settlements: { settlement: Settlement; claimedPayments: number }[]; total: number }
  | { ok: false; error: SettlementWriteError; sessionId: string | null };

/**
 * **"Pay all for <teacher>" (Y12, D-Y12).** Pays each listed session of one
 * teacher through `payTeacherForSession` — one PAID settlement per session,
 * never a period — in the caller's transaction, oldest first. The first
 * refusal stops it and is returned with its session: the caller **rolls the
 * whole transaction back**, so a "Pay all" either pays every listed session
 * or none. `expectedTotal` is the sum the confirm showed; a different sum is
 * `amountChanged` (also rolled back).
 *
 * BUG1 (D-BUG1-3): `paidWith` is **one** split of the whole sum. It is shared
 * out over the sessions oldest first, the methods in the order they were typed,
 * to the piastre (`shareOutParts`); a wrong split refuses the whole batch.
 */
export async function payTeacherForSessions(
  tx: Db,
  centerId: string,
  teacherId: string,
  sessionIds: readonly string[],
  actorId: string,
  options: { now?: Date; expectedTotal?: number; paidWith?: readonly PaidWithInput[] } = {},
): Promise<PayTeacherForSessionsResult> {
  const now = options.now ?? new Date();
  const unique = [...new Set(sessionIds)];
  if (unique.length === 0) return { ok: false, error: "nothingToPay", sessionId: null };
  const ordered = await tx.session.findMany({
    where: { centerId, id: { in: unique } },
    select: { id: true },
    orderBy: [{ date: "asc" }, { startTime: "asc" }, { id: "asc" }],
  });
  if (ordered.length !== unique.length) {
    const found = new Set(ordered.map((row) => row.id));
    return { ok: false, error: "sessionNotFound", sessionId: unique.find((id) => !found.has(id)) ?? null };
  }
  const settlements: { settlement: Settlement; claimedPayments: number }[] = [];
  let total = 0;
  for (const { id } of ordered) {
    const paid = await settleOneSession(tx, centerId, id, actorId, now, { paidNow: true, expectedTeacherId: teacherId });
    if (!paid.ok) return { ok: false, error: paid.error, sessionId: id };
    settlements.push({ settlement: paid.settlement, claimedPayments: paid.claimedPayments });
    total += paid.settlement.totalAmount;
  }
  if (options.expectedTotal !== undefined && options.expectedTotal !== total) {
    return { ok: false, error: "amountChanged", sessionId: null };
  }
  if (options.paidWith) {
    const paidWith = await frozenParts(tx, centerId, options.paidWith, total);
    if (!paidWith.ok) return { ok: false, error: paidWith.error, sessionId: null };
    await writeParts(tx, centerId, settlements.map((row) => row.settlement), paidWith.parts);
  }
  return { ok: true, settlements, total };
}

/**
 * The DRAFT shape of one session's settlement (M14). **Since Y12 no screen
 * creates a draft** (D-Y12: the day view pays in one step,
 * `payTeacherForSession`); this stays for the gates' SEC-2b claim fixtures and
 * for nothing else. Same rules as above, minus the payment.
 */
export async function createSessionSettlement(
  tx: Db,
  centerId: string,
  sessionId: string,
  createdBy: string,
  options: { now?: Date } = {},
): Promise<CreateSettlementResult> {
  return settleOneSession(tx, centerId, sessionId, createdBy, options.now ?? new Date(), { paidNow: false });
}

/**
 * The D-16 bounds of a period (`from`/`to` inclusive UTC-midnight day
 * markers, `today` the centre's today): `from` on or before `to`, `to` not in
 * the future, at most `MAX_SETTLEMENT_PERIOD_DAYS` days. The zod schema checks
 * the first and last; this re-checks all three by direct call.
 */
export function settlementRangeError(
  from: Date,
  to: Date,
  today: Date,
): "invalidRange" | "futureRange" | "rangeTooLong" | null {
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || from > to) return "invalidRange";
  if (dateKey(to) > dateKey(today)) return "futureRange";
  if (addDays(from, MAX_SETTLEMENT_PERIOD_DAYS) <= to) return "rangeTooLong";
  return null;
}

/**
 * The period roll-up shape (spec §5 "Teacher settlements"): `from`/`to` are
 * inclusive UTC-midnight bounds on `Session.date`, mirroring
 * `lib/db/analytics.ts`'s `DateRange`, bounded by `settlementRangeError`.
 *
 * R2: **claims only payments of CLOSED sessions** in the range. Every session
 * in range whose day has already ended is closed (AUTO) first, in this
 * transaction, so "closed" means the same thing here as everywhere else; a
 * session still live today is left out (its money can still be voided or
 * refunded). The `/settlements` form says so. A later period overlapping this
 * one picks up exactly what this one left out (OD-8, resolved by D-05): it
 * claims only payments no live settlement holds; one that would claim nothing
 * over an already-settled range is refused (`overlappingSettlement`).
 *
 * **Retired by Y12 (D-Y12 item 5): no new period settlement is created.**
 * Every call is refused (`periodSettlementsRetired`) — after the PERSONAL
 * refusal, so a workspace still reads `workspaceNotSettled` — unless
 * `legacyFixture` is set. Only the seed (the one legacy APPROVED period per
 * Center 60 branch that the Older settlements panel finishes) and the gates'
 * SEC-2b claim fixtures set it, the same "seed and gates only" shape as
 * `historicalBackfill`. No screen or Server Action passes it.
 */
export async function createPeriodSettlement(
  tx: Db,
  centerId: string,
  teacherId: string,
  from: Date,
  to: Date,
  createdBy: string,
  options: { now?: Date; legacyFixture?: boolean } = {},
): Promise<CreateSettlementResult> {
  if (!(await isSettleableCenter(tx, centerId))) return { ok: false, error: "workspaceNotSettled" };
  if (options.legacyFixture !== true) return { ok: false, error: "periodSettlementsRetired" };
  const now = options.now ?? new Date();
  const timeZone = await centerTimeZone(tx, centerId);
  const rangeError = settlementRangeError(from, to, todayInTimezone(timeZone, now));
  if (rangeError) return { ok: false, error: rangeError };

  await lockTeacherSettlements(tx, centerId, teacherId);

  // Lazily close every session in range whose day has ended (R2) — terminal
  // ones included (D-07) — so the claim below sees them as the closed records
  // they already are.
  const ended = await sessionsDueForAutoClose(tx, centerId, now, { from, to, teacherId }, PERIOD_CLOSE_SWEEP_LIMIT);
  for (const id of ended) {
    await ensureSessionOpenOrAutoClose(tx, id, centerId, now, { allowTerminal: true });
  }

  const claimable = await claimablePayments(tx, centerId, teacherId, {
    session: { date: { gte: from, lte: to }, closedAt: { not: null } },
  });
  if (claimable.length === 0) {
    const overlapping = await tx.settlement.findFirst({
      where: {
        centerId,
        teacherId,
        status: { not: CANCELLED },
        periodFrom: { not: null, lte: to },
        periodTo: { not: null, gte: from },
      },
      select: { id: true },
    });
    if (overlapping) return { ok: false, error: "overlappingSettlement" };
  }

  return writeSettlementWithClaims(
    tx,
    centerId,
    { teacherId, periodFrom: from, periodTo: to, createdBy },
    claimable,
  );
}

/** Who is moving a settlement, and whether they are this centre's OWNER (D-12). */
export type SettlementActor = { userId: string; isOwner: boolean };

export type TransitionSettlementResult =
  | {
      ok: true;
      settlement: Settlement;
      /** The actor also created it — only an OWNER may (D-12); audited as such. */
      selfApproved: boolean;
    }
  | { ok: false; error: "notFound" | "notDraft" | "notApproved" | "ownSettlement" | PaidWithError };

/**
 * DRAFT → APPROVED. Refuses to re-approve or to approve out of order, and —
 * separation of duties (SEC-2b, D-12, SEC-18) — refuses a non-OWNER approving
 * a settlement they created (`ownSettlement`). The OWNER may, and the result
 * says so (`selfApproved`) for the audit row. Conditional on the status, so a
 * concurrent second approve changes nothing.
 */
export async function approveSettlement(
  tx: Db,
  centerId: string,
  id: string,
  actor: SettlementActor,
): Promise<TransitionSettlementResult> {
  const settlement = await tx.settlement.findFirst({ where: { centerId, id } });
  if (!settlement) return { ok: false, error: "notFound" };
  if (settlement.status !== "DRAFT") return { ok: false, error: "notDraft" };
  const selfApproved = settlement.createdBy === actor.userId;
  if (selfApproved && !actor.isOwner) return { ok: false, error: "ownSettlement" };

  const changed = await tx.settlement.updateMany({
    where: { id, centerId, status: "DRAFT" },
    data: { status: "APPROVED", approvedBy: actor.userId, approvedAt: new Date() },
  });
  if (changed.count !== 1) return { ok: false, error: "notDraft" };
  const updated = await tx.settlement.findUniqueOrThrow({ where: { id } });
  return { ok: true, settlement: updated, selfApproved };
}

/**
 * APPROVED → PAID. No partially-paid state exists in this model (spec §5) —
 * a settlement is either fully paid or it stays exactly as it was. The same
 * D-12 rule as approval: a non-OWNER cannot pay a settlement they created.
 * Conditional on APPROVED, so a double "Mark paid" pays once. BUG1: `paidWith`
 * as for Pay teacher; a legacy total of 0 has nothing to split.
 */
export async function paySettlement(
  tx: Db,
  centerId: string,
  id: string,
  actor: SettlementActor,
  options: { paidWith?: readonly PaidWithInput[] } = {},
): Promise<TransitionSettlementResult> {
  const settlement = await tx.settlement.findFirst({ where: { centerId, id } });
  if (!settlement) return { ok: false, error: "notFound" };
  if (settlement.status !== "APPROVED") return { ok: false, error: "notApproved" };
  const selfApproved = settlement.createdBy === actor.userId;
  if (selfApproved && !actor.isOwner) return { ok: false, error: "ownSettlement" };
  const paidWith =
    options.paidWith && settlement.totalAmount > 0 ? await frozenParts(tx, centerId, options.paidWith, settlement.totalAmount) : null;
  if (paidWith && !paidWith.ok) return paidWith;

  const changed = await tx.settlement.updateMany({
    // The total the parts were checked against: a refund in between releases a claim and lowers it.
    where: { id, centerId, status: "APPROVED", totalAmount: settlement.totalAmount },
    data: { status: "PAID", paidBy: actor.userId, paidAt: new Date() },
  });
  if (changed.count !== 1) return { ok: false, error: "notApproved" };
  if (paidWith) await writeParts(tx, centerId, [settlement], paidWith.parts);
  const updated = await tx.settlement.findUniqueOrThrow({ where: { id } });
  return { ok: true, settlement: updated, selfApproved };
}

export type CancelSettlementResult =
  | { ok: true; settlement: Settlement; releasedClaims: number }
  | { ok: false; error: "notFound" | "notDraft" };

/**
 * DRAFT → CANCELLED (SEC-2b, D-16 (c)): a wrong draft — the wrong teacher, a
 * mistyped range — is undone instead of blocking that teacher's payouts for
 * good. Its claims are **released** (`releasedAt`, never deleted), so the
 * payments can be claimed by a corrected settlement. APPROVED and PAID are
 * never cancelled. Conditional on DRAFT.
 */
export async function cancelSettlement(
  tx: Db,
  centerId: string,
  id: string,
  actor: { userId: string },
): Promise<CancelSettlementResult> {
  const settlement = await tx.settlement.findFirst({ where: { centerId, id } });
  if (!settlement) return { ok: false, error: "notFound" };
  if (settlement.status !== "DRAFT") return { ok: false, error: "notDraft" };

  const now = new Date();
  const changed = await tx.settlement.updateMany({
    where: { id, centerId, status: "DRAFT" },
    data: { status: CANCELLED, cancelledBy: actor.userId, cancelledAt: now },
  });
  if (changed.count !== 1) return { ok: false, error: "notDraft" };
  const released = await tx.settlementClaim.updateMany({
    where: { centerId, settlementId: id, releasedAt: null },
    data: { releasedAt: now },
  });
  const updated = await tx.settlement.findUniqueOrThrow({ where: { id } });
  return { ok: true, settlement: updated, releasedClaims: released.count };
}
