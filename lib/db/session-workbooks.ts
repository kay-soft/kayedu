import type { Prisma, PrismaClient, WorkbookBuyerRule, WorkbookKind, WorkbookSale } from "@prisma/client";

// Relative imports on purpose — `npm run check:workbooks` exercises this
// module directly, outside the Next.js runtime (the lib/db/payments.ts rule).
import { dateKey, sessionOpenDay, zonedClock } from "../scheduling.ts";
import { sessionDisplayName, sessionLabelSelect } from "../session-label.ts";
import { writeAuditRow } from "./audit-row.ts";
import { moneyNumber } from "./money-sums.ts";
import { ensureSessionOpenOrAutoClose, type SessionClosedReason } from "./session-lifecycle.ts";
import {
  buyerRuleError,
  classBuyerIds,
  sellWorkbook,
  workbookFigures,
  type SellWorkbookError,
  type WorkbookBuyer,
} from "./workbooks.ts";
import { MAX_SESSION_WORKBOOKS, type WorkbookPurchase } from "../validation/workbooks.ts";

/**
 * **Workbooks at a session (Y14, D-Y14)** — which workbooks a session offers,
 * attaching one to a single session, and selling them **in the same
 * transaction as a check-in's payment**. The money itself is Y13's: every
 * sale goes through `sellWorkbook` (lib/db/workbooks.ts — the workbook's row
 * lock, the stock check, the frozen split from lib/money.ts, the audit row),
 * with the sale's `sessionId` and `sessionAttendeeId` set. Nothing here
 * computes a share.
 *
 * - **What a session offers** (D-Y14 item 1): every **active** workbook linked
 *   to the session's class, plus the ones attached to this one session
 *   (`SessionWorkbook`). A one-time session offers only its attached ones.
 * - **One transaction.** The callers (the reception check-in, the desk's
 *   enrol-and-check-in, the roster's Record payment) call `recordPayment`
 *   and then `sellSessionWorkbooksOrThrow` on the **same** `tx`. Any refusal
 *   of the workbook part other than stock throws `SessionWorkbookRefusal`,
 *   which rolls the payment back with it — the caller catches it outside the
 *   transaction and reports it.
 * - **Out of stock refuses the workbook only** (D-Y14 item 2): a workbook
 *   whose copies ran out is skipped — nothing is written for it — and listed
 *   in `outOfStock`; the payment and the other workbooks are recorded.
 * - **Separate records** (D-Y14 item 5): a sale is never tied to the payment;
 *   voiding the payment leaves the sale, and a sale is voided on its own
 *   (`voidWorkbookSale`).
 * - **Z6 (D-Z06).** A class's workbook that ran out (inactive at 0) is still
 *   offered, as **Out of stock**, and a ticked one is still skipped as out
 *   of stock (`sellWorkbook` answers `notEnoughStock` before `inactive`).
 *   A deleted workbook is never offered. Each offer carries its buyer rule
 *   and who counts as the class's students, so the panels warn (or block)
 *   before the confirm; `sellWorkbook` decides.
 * - **Z7 (D-Z07 item 5).** A codes product is offered like a workbook (its
 *   `kind` says which); a sale of one takes its codes inside `sellWorkbook`,
 *   and the outcome carries them (`codes`, by sale) so the panel that sold
 *   them shows them once in its confirmation — only to the seller, who holds
 *   `workbook.sell` (every caller requires it).
 */

type Db = PrismaClient | Prisma.TransactionClient;
type Tx = Prisma.TransactionClient;

export { MAX_SESSION_WORKBOOKS, type WorkbookPurchase };

export type OfferedWorkbook = {
  id: string;
  title: string;
  /** Piastres per copy, current. */
  price: number;
  teacherId: string;
  active: boolean;
  /** `class`: linked to the session's class; `session`: attached to this session only. */
  source: "class" | "session";
  onHand: number;
  /** Z6 — who may buy, and the workbook's own class (the warning names it). */
  buyerRule: WorkbookBuyerRule;
  classGroupId: string | null;
  /** The workbook's class, as `sessionDisplayName` reads it (null: no class). */
  classGroup: Parameters<typeof sessionDisplayName>[1]["classGroup"];
  /** Z6 — the class's students (student profile ids) when the rule is not ANYONE; null otherwise. */
  classBuyers: string[] | null;
  /** Z7 — a workbook, or a codes product (one code per copy). */
  kind: WorkbookKind;
};

// ── What a session offers ────────────────────────────────────────────────────

/**
 * The workbooks a session offers, with their copies on hand, by title. The
 * class's own are its **active** ones, plus (Z6) the ones that ran out — an
 * out-of-stock workbook is inactive at 0 on hand and shows as **Out of
 * stock**; an attached one is listed even while inactive (so staff can see
 * and detach it), and `active` says whether it can be sold. A deleted
 * workbook (Z6) is never offered.
 */
export async function offeredWorkbooks(
  db: Db,
  centerId: string,
  session: { id: string; classGroupId: string | null },
): Promise<OfferedWorkbook[]> {
  const rows = await db.workbook.findMany({
    where: {
      centerId,
      deletedAt: null,
      OR: [
        ...(session.classGroupId ? [{ classGroupId: session.classGroupId }] : []),
        { sessionLinks: { some: { sessionId: session.id, centerId } } },
      ],
    },
    select: {
      id: true,
      title: true,
      price: true,
      teacherId: true,
      active: true,
      classGroupId: true,
      buyerRule: true,
      kind: true,
      classGroup: sessionLabelSelect(centerId).classGroup,
      sessionLinks: { where: { sessionId: session.id, centerId }, select: { id: true } },
    },
    orderBy: [{ title: "asc" }, { id: "asc" }],
  });
  const figures = await workbookFigures(db, centerId, rows.map((row) => row.id));
  const onHandOf = (id: string) => figures.get(id)?.onHand ?? 0;
  // A class's own workbook shows while active, or when it ran out (Out of stock).
  const shown = rows.filter((row) => row.sessionLinks.length > 0 || row.active || onHandOf(row.id) < 1);
  const buyers = await classBuyerIds(
    db,
    centerId,
    shown.filter((row) => row.buyerRule !== "ANYONE"),
  );
  return shown.map((row) => ({
    id: row.id,
    title: row.title,
    price: row.price,
    teacherId: row.teacherId,
    active: row.active,
    source: row.sessionLinks.length > 0 ? "session" : "class",
    onHand: onHandOf(row.id),
    buyerRule: row.buyerRule,
    classGroupId: row.classGroupId,
    classGroup: row.classGroup,
    classBuyers: row.buyerRule === "ANYONE" ? null : [...(buyers.get(row.id) ?? [])],
    kind: row.kind,
  }));
}

/**
 * The ids a session can sell from: linked to its class or attached to it,
 * not deleted. Whether one can be sold right now (copies, active, the price,
 * the buyer) is `sellWorkbook`'s answer under the workbook's lock — so a
 * workbook that ran out is reported out of stock, not "no longer offered".
 */
async function sellableIds(tx: Tx, centerId: string, sessionId: string, classGroupId: string | null): Promise<Set<string>> {
  const rows = await tx.workbook.findMany({
    where: {
      centerId,
      deletedAt: null,
      OR: [
        ...(classGroupId ? [{ classGroupId }] : []),
        { sessionLinks: { some: { sessionId, centerId } } },
      ],
    },
    select: { id: true },
  });
  return new Set(rows.map((row) => row.id));
}

// ── Attaching a workbook to one session ──────────────────────────────────────

export type SessionWorkbookLinkError =
  | "sessionNotFound"
  | "notFound"
  | "inactive"
  | "alreadyOffered"
  | "notAttached"
  | "buyerRuleNeedsClass"
  | SessionClosedReason;

/** A session a link may still change on: not cancelled, moved or closed. */
async function linkableSession(tx: Tx, centerId: string, sessionId: string) {
  const session = await tx.session.findFirst({
    where: { id: sessionId, centerId },
    select: { id: true, classGroupId: true, status: true, rescheduledToId: true, closedAt: true },
  });
  if (!session) return { ok: false as const, error: "sessionNotFound" as const };
  if (session.status === "CANCELLED") return { ok: false as const, error: "sessionCancelled" as const };
  if (session.rescheduledToId) return { ok: false as const, error: "sessionRescheduled" as const };
  if (session.closedAt) return { ok: false as const, error: "sessionClosed" as const };
  return { ok: true as const, session };
}

/**
 * Attaches an active workbook of this branch to one session (`workbook.manage`,
 * D-Y14 item 1) — a one-time or revision session. Refused when the session
 * already offers it (its class's own, or attached before). Audited
 * `session.workbook.attach` (ids only) on the caller's transaction.
 */
export async function attachSessionWorkbook(
  tx: Tx,
  input: { centerId: string; sessionId: string; workbookId: string; actorUserId: string },
): Promise<{ ok: true; linkId: string } | { ok: false; error: SessionWorkbookLinkError }> {
  const found = await linkableSession(tx, input.centerId, input.sessionId);
  if (!found.ok) return found;
  const workbook = await tx.workbook.findFirst({
    where: { id: input.workbookId, centerId: input.centerId, deletedAt: null },
    select: { id: true, active: true, classGroupId: true },
  });
  if (!workbook) return { ok: false, error: "notFound" };
  if (!workbook.active) return { ok: false, error: "inactive" };
  if (workbook.classGroupId !== null && workbook.classGroupId === found.session.classGroupId) {
    return { ok: false, error: "alreadyOffered" };
  }
  const existing = await tx.sessionWorkbook.findFirst({
    where: { centerId: input.centerId, sessionId: input.sessionId, workbookId: input.workbookId },
    select: { id: true },
  });
  if (existing) return { ok: false, error: "alreadyOffered" };

  const link = await tx.sessionWorkbook.create({
    data: {
      centerId: input.centerId,
      sessionId: input.sessionId,
      workbookId: input.workbookId,
      createdBy: input.actorUserId,
    },
  });
  await writeAuditRow(tx, {
    centerId: input.centerId,
    actorUserId: input.actorUserId,
    action: "session.workbook.attach",
    entityType: "SessionWorkbook",
    entityId: link.id,
    after: { sessionId: input.sessionId, workbookId: input.workbookId },
  });
  return { ok: true, linkId: link.id };
}

/**
 * Detaches a workbook from one session. Only an attached one — a class's own
 * workbook is the class's (edit the workbook's class instead). Sales already
 * made keep their `sessionId`. Audited `session.workbook.detach`.
 *
 * Z6 (D-Z06 item 4): the last session of a workbook with no class and a
 * buyer rule other than ANYONE is not detached (`buyerRuleNeedsClass`) —
 * the rule would be left with no class to mean; set it to Anyone first.
 */
export async function detachSessionWorkbook(
  tx: Tx,
  input: { centerId: string; sessionId: string; workbookId: string; actorUserId: string },
): Promise<{ ok: true } | { ok: false; error: SessionWorkbookLinkError }> {
  const found = await linkableSession(tx, input.centerId, input.sessionId);
  if (!found.ok) return found;
  const link = await tx.sessionWorkbook.findFirst({
    where: { centerId: input.centerId, sessionId: input.sessionId, workbookId: input.workbookId },
    select: { id: true },
  });
  if (!link) return { ok: false, error: "notAttached" };
  const workbook = await tx.workbook.findFirst({
    where: { id: input.workbookId, centerId: input.centerId },
    select: { classGroupId: true, buyerRule: true },
  });
  if (workbook && workbook.buyerRule !== "ANYONE") {
    const links = await tx.sessionWorkbook.count({ where: { centerId: input.centerId, workbookId: input.workbookId } });
    const ruleError = buyerRuleError(workbook.buyerRule, workbook.classGroupId, links - 1);
    if (ruleError) return { ok: false, error: ruleError };
  }
  await tx.sessionWorkbook.deleteMany({ where: { id: link.id, centerId: input.centerId } });
  await writeAuditRow(tx, {
    centerId: input.centerId,
    actorUserId: input.actorUserId,
    action: "session.workbook.detach",
    entityType: "SessionWorkbook",
    entityId: link.id,
    before: { sessionId: input.sessionId, workbookId: input.workbookId },
  });
  return { ok: true };
}

// ── Selling at a session ─────────────────────────────────────────────────────

export type SessionSaleError =
  | SellWorkbookError
  | SessionClosedReason
  | "notOffered"
  | "sessionNotToday"
  | "tooManyWorkbooks";

export type SessionSalesOutcome = {
  sales: WorkbookSale[];
  /** Z7 — the codes each sale of a codes product handed out, by sale id (absent for a workbook). */
  codes: Record<string, string[]>;
  /** Ticked workbooks with too few copies: nothing was written for them. */
  outOfStock: { workbookId: string; onHand: number }[];
};

/**
 * A refusal of the workbook part, thrown so the whole transaction — the
 * attendance payment with it — rolls back. Catch it outside the transaction.
 */
export class SessionWorkbookRefusal extends Error {
  readonly error: SessionSaleError;
  readonly workbookId: string | null;

  constructor(error: SessionSaleError, workbookId: string | null = null) {
    super(`Workbook sale refused: ${error}`);
    this.name = "SessionWorkbookRefusal";
    this.error = error;
    this.workbookId = workbookId;
  }
}

/**
 * Sells the ticked workbooks of one session on the caller's transaction.
 * Under the session's shared lock (the guard every session write takes): the
 * session must be open and **today** (the desk's rule; `historicalBackfill`
 * is for the seed and the gates only), and each workbook one the session
 * offers. Workbooks are sold in id order, so two desks selling the same ones
 * lock them in the same order. A workbook short of copies is skipped and
 * reported (`outOfStock`); every other refusal throws `SessionWorkbookRefusal`.
 */
export async function sellSessionWorkbooksOrThrow(
  tx: Tx,
  input: {
    centerId: string;
    sessionId: string;
    purchases: readonly WorkbookPurchase[];
    paymentMethodId: string;
    buyer: WorkbookBuyer;
    /** The roster row the sale belongs to (a check-in); null for a sale without attending. */
    sessionAttendeeId: string | null;
    actorUserId: string;
    /** Z8 — an assistant selling in a workspace: the teacher it is for (D-W18), on every sale row. */
    onBehalfOfUserId?: string | null;
    now?: Date;
    historicalBackfill?: true;
  },
): Promise<SessionSalesOutcome> {
  const outcome: SessionSalesOutcome = { sales: [], codes: {}, outOfStock: [] };
  if (input.purchases.length === 0) return outcome;
  const byId = new Map<string, WorkbookPurchase>();
  for (const purchase of input.purchases) {
    if (byId.has(purchase.workbookId)) throw new SessionWorkbookRefusal("invalidQuantity", purchase.workbookId);
    byId.set(purchase.workbookId, purchase);
  }
  if (byId.size > MAX_SESSION_WORKBOOKS) throw new SessionWorkbookRefusal("tooManyWorkbooks");

  const now = input.now ?? new Date();
  const gate = await ensureSessionOpenOrAutoClose(tx, input.sessionId, input.centerId, now, {
    historicalBackfill: input.historicalBackfill,
  });
  if (gate.status === "missing") throw new SessionWorkbookRefusal("sessionNotFound");
  if (gate.status === "refused") throw new SessionWorkbookRefusal(gate.reason);
  if (!input.historicalBackfill && dateKey(sessionOpenDay(gate.session, gate.timeZone)) !== zonedClock(now, gate.timeZone).dayKey) {
    throw new SessionWorkbookRefusal("sessionNotToday");
  }

  const sellable = await sellableIds(tx, input.centerId, input.sessionId, gate.session.classGroupId);
  const ordered = [...byId.values()].sort((a, b) => (a.workbookId < b.workbookId ? -1 : a.workbookId > b.workbookId ? 1 : 0));
  for (const purchase of ordered) {
    if (!sellable.has(purchase.workbookId)) throw new SessionWorkbookRefusal("notOffered", purchase.workbookId);
    const result = await sellWorkbook(tx, {
      centerId: input.centerId,
      workbookId: purchase.workbookId,
      quantity: purchase.quantity,
      paymentMethodId: input.paymentMethodId,
      buyer: input.buyer,
      actorUserId: input.actorUserId,
      expectedUnitPrice: purchase.expectedUnitPrice,
      sessionId: input.sessionId,
      sessionAttendeeId: input.sessionAttendeeId,
      outsideBuyerConfirmed: purchase.outsideConfirmed === true,
      onBehalfOfUserId: input.onBehalfOfUserId ?? null,
      ...(input.now ? { now: input.now } : {}),
    });
    if (result.ok) {
      outcome.sales.push(result.sale);
      if (result.codes.length > 0) outcome.codes[result.sale.id] = result.codes;
      continue;
    }
    if (result.error === "notEnoughStock") {
      outcome.outOfStock.push({ workbookId: purchase.workbookId, onHand: result.onHand ?? 0 });
      continue;
    }
    throw new SessionWorkbookRefusal(result.error, purchase.workbookId);
  }
  return outcome;
}

/**
 * What a check-in or payment answer says about its workbooks: the titles
 * sold (with copies) and the ones that had run out. Empty fields are absent,
 * so an answer with no workbook reads exactly as before Y14. Z7: a codes
 * product's line carries the codes it handed out (`codes`) — the answer goes
 * only to the seller (`workbook.sell`), who shows them once.
 */
export async function describeSessionSales(
  db: Db,
  centerId: string,
  outcome: SessionSalesOutcome | null,
): Promise<{
  workbooksSold?: { title: string; quantity: number; codes?: string[] }[];
  workbooksOutOfStock?: { title: string; onHand: number }[];
}> {
  if (!outcome || (outcome.sales.length === 0 && outcome.outOfStock.length === 0)) return {};
  const ids = [...outcome.sales.map((sale) => sale.workbookId), ...outcome.outOfStock.map((row) => row.workbookId)];
  const titles = new Map(
    (await db.workbook.findMany({ where: { centerId, id: { in: ids } }, select: { id: true, title: true } })).map(
      (row) => [row.id, row.title],
    ),
  );
  return {
    ...(outcome.sales.length > 0
      ? {
          workbooksSold: outcome.sales.map((sale) => ({
            title: titles.get(sale.workbookId) ?? "",
            quantity: sale.quantity,
            ...(outcome.codes[sale.id] ? { codes: outcome.codes[sale.id] } : {}),
          })),
        }
      : {}),
    ...(outcome.outOfStock.length > 0
      ? { workbooksOutOfStock: outcome.outOfStock.map((row) => ({ title: titles.get(row.workbookId) ?? "", onHand: row.onHand })) }
      : {}),
  };
}

// ── What a session sold ──────────────────────────────────────────────────────

type Name = { firstName: string; lastName: string };

/** One workbook sale made at a session — the receipt's line and the roster's. */
export type SessionWorkbookSaleLine = {
  saleId: string;
  workbookId: string;
  title: string;
  /** Z8 — a workbook, or a codes product (a void may write its codes off as used). */
  kind: WorkbookKind;
  studentProfileId: string | null;
  sessionAttendeeId: string | null;
  /** The student's local name at this branch (`localName` is the caller's), or null for a walk-in. */
  student: { firstName: string | null; lastName: string | null; user: Name } | null;
  /** A walk-in's typed name, if any. */
  buyerName: string | null;
  quantity: number;
  unitPrice: number;
  amount: number;
  centerShare: number;
  teacherShare: number;
  methodLabel: string;
  soldAt: Date;
  voided: boolean;
  voidReason: string | null;
  voidedAt: Date | null;
};

/** Sums over a session's **non-voided** workbook sales (64-bit, SEC-24). */
export type SessionWorkbookTotals = {
  saleCount: number;
  copies: number;
  amount: number;
  centerShare: number;
  teacherShare: number;
  voidedCount: number;
  voidedAmount: number;
};

export const EMPTY_SESSION_WORKBOOK_TOTALS: SessionWorkbookTotals = {
  saleCount: 0,
  copies: 0,
  amount: 0,
  centerShare: 0,
  teacherShare: 0,
  voidedCount: 0,
  voidedAmount: 0,
};

/**
 * Every workbook sale linked to one session of this branch, voided ones
 * included (marked), in the order they were made. The session itself was
 * already read through the scoped helper (the data window), as the receipt's
 * payments are.
 */
export async function sessionWorkbookSales(db: Db, centerId: string, sessionId: string): Promise<SessionWorkbookSaleLine[]> {
  const rows = await db.workbookSale.findMany({
    where: { centerId, sessionId },
    orderBy: [{ soldAt: "asc" }, { id: "asc" }],
    select: {
      id: true,
      workbookId: true,
      studentProfileId: true,
      sessionAttendeeId: true,
      buyerName: true,
      quantity: true,
      unitPriceSnapshot: true,
      amount: true,
      centerShareSnapshot: true,
      teacherShareSnapshot: true,
      methodLabelSnapshot: true,
      soldAt: true,
      voided: true,
      voidReason: true,
      voidedAt: true,
      workbook: { select: { title: true, kind: true } },
      studentProfile: { select: { firstName: true, lastName: true, firstNameAr: true, lastNameAr: true, user: { select: { firstName: true, lastName: true, firstNameAr: true, lastNameAr: true } } } },
    },
  });
  return rows.map((row) => ({
    saleId: row.id,
    workbookId: row.workbookId,
    title: row.workbook.title,
    kind: row.workbook.kind,
    studentProfileId: row.studentProfileId,
    sessionAttendeeId: row.sessionAttendeeId,
    student: row.studentProfile,
    buyerName: row.buyerName,
    quantity: row.quantity,
    unitPrice: row.unitPriceSnapshot,
    amount: row.amount,
    centerShare: row.centerShareSnapshot,
    teacherShare: row.teacherShareSnapshot,
    methodLabel: row.methodLabelSnapshot,
    soldAt: row.soldAt,
    voided: row.voided,
    voidReason: row.voidReason,
    voidedAt: row.voidedAt,
  }));
}

/** The receipt's Workbooks totals, as one SQL sum over the frozen snapshots. */
export async function sessionWorkbookTotals(db: Db, centerId: string, sessionId: string): Promise<SessionWorkbookTotals> {
  const rows = await db.$queryRaw<
    { saleCount: bigint; copies: bigint; amount: bigint; center: bigint; teacher: bigint; voidedCount: bigint; voidedAmount: bigint }[]
  >`
    SELECT COUNT(*) FILTER (WHERE NOT s."voided")::bigint AS "saleCount",
           COALESCE(SUM(s."quantity") FILTER (WHERE NOT s."voided"), 0)::bigint AS "copies",
           COALESCE(SUM(s."amount") FILTER (WHERE NOT s."voided"), 0)::bigint AS "amount",
           COALESCE(SUM(s."centerShareSnapshot") FILTER (WHERE NOT s."voided"), 0)::bigint AS "center",
           COALESCE(SUM(s."teacherShareSnapshot") FILTER (WHERE NOT s."voided"), 0)::bigint AS "teacher",
           COUNT(*) FILTER (WHERE s."voided")::bigint AS "voidedCount",
           COALESCE(SUM(s."amount") FILTER (WHERE s."voided"), 0)::bigint AS "voidedAmount"
    FROM "WorkbookSale" s
    WHERE s."centerId" = ${centerId} AND s."sessionId" = ${sessionId}`;
  const row = rows[0];
  if (!row) return EMPTY_SESSION_WORKBOOK_TOTALS;
  return {
    saleCount: moneyNumber(row.saleCount),
    copies: moneyNumber(row.copies),
    amount: moneyNumber(row.amount),
    centerShare: moneyNumber(row.center),
    teacherShare: moneyNumber(row.teacher),
    voidedCount: moneyNumber(row.voidedCount),
    voidedAmount: moneyNumber(row.voidedAmount),
  };
}

/**
 * `offeredWorkbooks` for several sessions of one branch (the desk: the session
 * being attended, or the open sessions offered to one student), keyed by
 * session id. Ids from another branch read as nothing.
 */
export async function offeredWorkbooksBySession(
  db: Db,
  centerId: string,
  sessionIds: readonly string[],
): Promise<Map<string, OfferedWorkbook[]>> {
  const result = new Map<string, OfferedWorkbook[]>();
  if (sessionIds.length === 0) return result;
  const sessions = await db.session.findMany({
    where: { centerId, id: { in: [...sessionIds] } },
    select: { id: true, classGroupId: true },
  });
  await Promise.all(
    sessions.map(async (session) => {
      result.set(session.id, await offeredWorkbooks(db, centerId, session));
    }),
  );
  return result;
}

/**
 * The "Bought" rows a payment form shows: the session's sellable workbooks,
 * and (Z6) the ones that ran out, shown as Out of stock. Each carries its
 * buyer rule (D-Z06 item 4): the class's name for the warning (in the
 * page's locale), whether it is attached to this very session (everyone on
 * its roster counts), and the class's students.
 */
export function workbookOffers(offered: readonly OfferedWorkbook[] | undefined, locale: string) {
  return (offered ?? [])
    .filter((workbook) => workbook.active || workbook.onHand < 1)
    .map(({ id, title, price, onHand, buyerRule, classGroup, classBuyers, source, kind }) => ({
      id,
      title,
      price,
      onHand,
      buyerRule,
      className: classGroup ? sessionDisplayName(locale, { classGroup }) : null,
      thisSession: source === "session",
      classBuyers,
      kind,
    }));
}
