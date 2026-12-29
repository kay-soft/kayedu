import type { Prisma, PrismaClient, WorkbookBuyerRule, WorkbookKind } from "@prisma/client";

// Relative imports on purpose — `npm run check:workbooks` exercises this
// module directly, outside the Next.js runtime (the lib/db/payments.ts rule).
import { dateKey, sessionOpenDay, zonedClock } from "../scheduling.ts";
import { sessionLabelSelect } from "../session-label.ts";
import { writeAuditRow } from "./audit-row.ts";
import { moneyNumber } from "./money-sums.ts";
import { beginSale, earlierSales, recordSale, type RecordedSales, type SaleForm } from "./offline-mutations.ts";
import { ensureSessionOpenOrAutoClose, sessionTimeZone, type SessionClosedReason } from "./session-lifecycle.ts";
import { OPEN_CLASS_SESSION } from "./slot-conflicts.ts";
import { lockWorkbook, sellWorkbook, workbookFigures, type SellWorkbookError, type WorkbookBuyer } from "./workbooks.ts";
import { MAX_SELL_AT_SESSIONS, MAX_SESSION_WORKBOOKS, type WorkbookPurchase } from "../validation/workbooks.ts";

/**
 * **Workbooks at a session (Y14, D-Y14)** — which workbooks a session offers,
 * attaching one to a single session, and selling them **in the same
 * transaction as a check-in's payment**. The money itself is Y13's: every
 * sale goes through `sellWorkbook` (lib/db/workbooks.ts — the workbook's row
 * lock, the stock check, the frozen split from lib/money.ts, the audit row),
 * with the sale's `sessionId` and `sessionAttendeeId` set. Nothing here
 * computes a share.
 *
 * - **What a session offers** (D-Y14 item 1; AA8, D-AA8-3) — **one rule,
 *   `offeredWhere`**: every workbook of the session's class whose "Sell at"
 *   is every session (`sessionsOnly = false`), plus every workbook linked to
 *   this one session (`SessionWorkbook` — a one-time or revision session, or
 *   a session the workbook's "Chosen sessions" picked). A codes product is
 *   never offered at a session (D-AA8-4): it is sold from Codes or the desk.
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
 *   A deleted workbook is never offered.
 * - **AA8 (D-AA8-1).** Everyone a check-in or the roster's Record payment
 *   sells to is on this session's roster, so "Students of this teacher"
 *   never stops them there; `sellWorkbook` decides anyway.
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
  /** `class`: every session of the session's class; `session`: linked to this session. */
  source: "class" | "session";
  onHand: number;
  /** Who may buy (AA8: ANYONE or TEACHER_STUDENTS). */
  buyerRule: WorkbookBuyerRule;
};

// ── What a session offers ────────────────────────────────────────────────────

/**
 * **The one offering rule (D-AA8-3).** The workbooks (never a codes
 * product) a session offers, not deleted: its class's own unless they are
 * sold at chosen sessions only, plus every one linked to this session.
 */
export function offeredWhere(centerId: string, session: { id: string; classGroupId: string | null }): Prisma.WorkbookWhereInput {
  return {
    centerId,
    deletedAt: null,
    kind: "WORKBOOK",
    OR: [
      ...(session.classGroupId ? [{ classGroupId: session.classGroupId, sessionsOnly: false }] : []),
      { sessionLinks: { some: { sessionId: session.id, centerId } } },
    ],
  };
}

/**
 * The workbooks a session offers, with their copies on hand, by title. The
 * class's own are its **active** ones, plus (Z6) the ones that ran out — an
 * out-of-stock workbook is inactive at 0 on hand and shows as **Out of
 * stock**; a linked one is listed even while inactive (so staff can see
 * and detach it), and `active` says whether it can be sold.
 */
export async function offeredWorkbooks(
  db: Db,
  centerId: string,
  session: { id: string; classGroupId: string | null },
): Promise<OfferedWorkbook[]> {
  const rows = await db.workbook.findMany({
    where: offeredWhere(centerId, session),
    select: {
      id: true,
      title: true,
      price: true,
      teacherId: true,
      active: true,
      buyerRule: true,
      sessionLinks: { where: { sessionId: session.id, centerId }, select: { id: true } },
    },
    orderBy: [{ title: "asc" }, { id: "asc" }],
  });
  const figures = await workbookFigures(db, centerId, rows.map((row) => row.id));
  const onHandOf = (id: string) => figures.get(id)?.onHand ?? 0;
  // A class's own workbook shows while active, or when it ran out (Out of stock).
  const shown = rows.filter((row) => row.sessionLinks.length > 0 || row.active || onHandOf(row.id) < 1);
  return shown.map((row) => ({
    id: row.id,
    title: row.title,
    price: row.price,
    teacherId: row.teacherId,
    active: row.active,
    source: row.sessionLinks.length > 0 ? "session" : "class",
    onHand: onHandOf(row.id),
    buyerRule: row.buyerRule,
  }));
}

/**
 * The ids a session can sell from — `offeredWhere`, the same rule. Whether
 * one can be sold right now (copies, active, the price, the buyer) is
 * `sellWorkbook`'s answer under the workbook's lock — so a workbook that ran
 * out is reported out of stock, not "no longer offered".
 */
async function sellableIds(tx: Tx, centerId: string, sessionId: string, classGroupId: string | null): Promise<Set<string>> {
  const rows = await tx.workbook.findMany({ where: offeredWhere(centerId, { id: sessionId, classGroupId }), select: { id: true } });
  return new Set(rows.map((row) => row.id));
}

// ── Attaching a workbook to one session ──────────────────────────────────────

export type SessionWorkbookLinkError =
  | "sessionNotFound"
  | "notFound"
  | "inactive"
  | "alreadyOffered"
  | "notAttached"
  | "codesNotAtSessions"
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
 * D-Y14 item 1) — a one-time or revision session, or (AA8) a session of its
 * own class when it is sold at chosen sessions only. Refused when the
 * session already offers it, and for a codes product (`codesNotAtSessions`,
 * D-AA8-4). Audited `session.workbook.attach` (ids only) on the caller's
 * transaction.
 */
export async function attachSessionWorkbook(
  tx: Tx,
  input: { centerId: string; sessionId: string; workbookId: string; actorUserId: string },
): Promise<{ ok: true; linkId: string } | { ok: false; error: SessionWorkbookLinkError }> {
  const found = await linkableSession(tx, input.centerId, input.sessionId);
  if (!found.ok) return found;
  const workbook = await tx.workbook.findFirst({
    where: { id: input.workbookId, centerId: input.centerId, deletedAt: null },
    select: { id: true, active: true, classGroupId: true, kind: true, sessionsOnly: true },
  });
  if (!workbook) return { ok: false, error: "notFound" };
  if (workbook.kind === "CODE") return { ok: false, error: "codesNotAtSessions" };
  if (!workbook.active) return { ok: false, error: "inactive" };
  if (!workbook.sessionsOnly && workbook.classGroupId !== null && workbook.classGroupId === found.session.classGroupId) {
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
 * Detaches a workbook from one session. Only a linked one — a class's own
 * workbook is the class's (edit its "Sell at" instead). Sales already made
 * keep their `sessionId`. Audited `session.workbook.detach`. (AA8: the buyer
 * rule no longer needs a class or a session, so nothing blocks a detach.)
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

// ── "Sell at" (AA8, D-AA8-3) ─────────────────────────────────────────────────

/** A session of the workbook's class that "Sell at" may pick: not cancelled, moved or closed. */
export type SellAtSession = { id: string; date: Date; startTime: string; endTime: string; chosen: boolean };

/**
 * The sessions of a workbook's class its "Sell at" may choose from — every
 * one still open (not cancelled, moved or closed), upcoming or past, by date,
 * at most `MAX_SELL_AT_SESSIONS` — each with whether it is linked now. Empty
 * for a codes product or a workbook with no class.
 */
export async function sellAtSessions(db: Db, centerId: string, workbookId: string): Promise<SellAtSession[]> {
  const workbook = await db.workbook.findFirst({
    where: { id: workbookId, centerId, deletedAt: null },
    select: { classGroupId: true, kind: true },
  });
  if (!workbook?.classGroupId || workbook.kind === "CODE") return [];
  const rows = await db.session.findMany({
    where: { centerId, classGroupId: workbook.classGroupId, status: { not: "CANCELLED" }, rescheduledToId: null, closedAt: null },
    orderBy: [{ date: "asc" }, { startTime: "asc" }, { id: "asc" }],
    take: MAX_SELL_AT_SESSIONS,
    select: { id: true, date: true, startTime: true, endTime: true, sessionWorkbooks: { where: { centerId, workbookId }, select: { id: true } } },
  });
  return rows.map((row) => ({
    id: row.id,
    date: row.date,
    startTime: row.startTime,
    endTime: row.endTime,
    chosen: row.sessionWorkbooks.length > 0,
  }));
}

/**
 * BUG3 (D-BUG3-13) — the sessions a workbook can be sold at now, for the
 * "At a session" choice on its own page: the ones that offer it
 * (`offeredWhere`, the same rule read from the workbook's side), open, not
 * cancelled or moved, and **today** in the session's own timezone — what
 * `sellSessionWorkbooksOrThrow` accepts and decides again. By start time.
 */
export async function sessionsSellingToday(
  db: Db,
  centerId: string,
  workbook: { id: string; kind: string; classGroupId: string | null; sessionsOnly: boolean },
  centreZone: string,
  now: Date = new Date(),
) {
  if (workbook.kind === "CODE") return [];
  const day = 24 * 60 * 60 * 1000;
  const rows = await db.session.findMany({
    where: {
      centerId,
      closedAt: null,
      status: { not: "CANCELLED" },
      rescheduledToId: null,
      AND: [
        OPEN_CLASS_SESSION,
        {
          OR: [
            ...(workbook.classGroupId && !workbook.sessionsOnly ? [{ classGroupId: workbook.classGroupId }] : []),
            { sessionWorkbooks: { some: { workbookId: workbook.id, centerId } } },
          ],
        },
        // A day around now covers every timezone; `sessionOpenDay` below decides.
        {
          OR: [
            { date: { gte: new Date(now.getTime() - 2 * day), lte: new Date(now.getTime() + 2 * day) } },
            { backdatedAt: { gte: new Date(now.getTime() - 2 * day) } },
          ],
        },
      ],
    },
    orderBy: [{ startTime: "asc" }, { id: "asc" }],
    select: { id: true, date: true, backdatedAt: true, startTime: true, endTime: true, timezone: true, ...sessionLabelSelect(centerId) },
  });
  return rows.filter((row) => {
    const zone = sessionTimeZone(row, centreZone);
    return dateKey(sessionOpenDay(row, zone)) === zonedClock(now, zone).dayKey;
  });
}

export type SellAtError = "notFound" | "noClass" | "codesNotAtSessions" | "sessionsRequired" | "sessionNotFound";

/**
 * **"Sell at"** (`workbook.manage`, D-AA8-3): "Every session of the class"
 * (`sessionsOnly` false) or "Chosen sessions" (true, with at least one of
 * the class's open sessions). Under the workbook's row lock it sets the
 * flag and brings the links to the class's **open** sessions in line with
 * the choice — linking the chosen ones, unlinking the rest (with Every
 * session, all of them: the class's own offer covers them). Links to a
 * closed session, or to a session of another class or a one-time session,
 * are never touched. One `workbook.update` audit row, ids and counts only.
 */
export async function setWorkbookSellAt(
  tx: Tx,
  input: { centerId: string; workbookId: string; sessionsOnly: boolean; sessionIds: readonly string[]; actorUserId: string },
): Promise<{ ok: true; attached: number; detached: number } | { ok: false; error: SellAtError }> {
  const workbook = await lockWorkbook(tx, input.centerId, input.workbookId);
  if (!workbook) return { ok: false, error: "notFound" };
  if (workbook.kind === "CODE") return { ok: false, error: "codesNotAtSessions" };
  if (!workbook.classGroupId) return { ok: false, error: "noClass" };
  const wanted = new Set(input.sessionsOnly ? input.sessionIds : []);
  if (input.sessionsOnly && wanted.size === 0) return { ok: false, error: "sessionsRequired" };

  const open = await tx.session.findMany({
    where: {
      centerId: input.centerId,
      classGroupId: workbook.classGroupId,
      status: { not: "CANCELLED" },
      rescheduledToId: null,
      closedAt: null,
    },
    select: { id: true, sessionWorkbooks: { where: { centerId: input.centerId, workbookId: workbook.id }, select: { id: true } } },
  });
  const openIds = new Set(open.map((row) => row.id));
  for (const id of wanted) if (!openIds.has(id)) return { ok: false, error: "sessionNotFound" };

  const toAttach = open.filter((row) => wanted.has(row.id) && row.sessionWorkbooks.length === 0).map((row) => row.id);
  const toDetach = open.filter((row) => !wanted.has(row.id) && row.sessionWorkbooks.length > 0);
  if (toAttach.length > 0) {
    await tx.sessionWorkbook.createMany({
      data: toAttach.map((sessionId) => ({ centerId: input.centerId, sessionId, workbookId: workbook.id, createdBy: input.actorUserId })),
    });
  }
  if (toDetach.length > 0) {
    await tx.sessionWorkbook.deleteMany({
      where: { centerId: input.centerId, workbookId: workbook.id, sessionId: { in: toDetach.map((row) => row.id) } },
    });
  }
  if (workbook.sessionsOnly !== input.sessionsOnly) {
    await tx.workbook.updateMany({ where: { id: workbook.id, centerId: input.centerId }, data: { sessionsOnly: input.sessionsOnly } });
  }
  await writeAuditRow(tx, {
    centerId: input.centerId,
    actorUserId: input.actorUserId,
    action: "workbook.update",
    entityType: "Workbook",
    entityId: workbook.id,
    before: { sessionsOnly: workbook.sessionsOnly, titleChanged: false },
    after: {
      sessionsOnly: input.sessionsOnly,
      titleChanged: false,
      source: "sellAt",
      attachedSessionIds: toAttach,
      detachedSessionIds: toDetach.map((row) => row.id),
    },
  });
  return { ok: true, attached: toAttach.length, detached: toDetach.length };
}

// ── Selling at a session ─────────────────────────────────────────────────────

export type SessionSaleError =
  | SellWorkbookError
  | SessionClosedReason
  | "notOffered"
  | "sessionNotToday"
  | "tooManyWorkbooks";

/** The sales made, and the ticked workbooks with too few copies: nothing was written for those. */
export type SessionSalesOutcome = RecordedSales;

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
 *
 * **One form, one sale (docs/10 §5.7).** With a `mutationId` — every Server
 * Action passes the form's — the same form sent again gets the outcome it
 * already had, before any check here (the session may have closed since), and
 * nothing is written. A form that sold nothing (every ticked workbook had run
 * out) leaves its number unused.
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
    /** The number of the form these sales come from. Absent for the seed and the gates only. */
    mutationId?: string | null;
    now?: Date;
    historicalBackfill?: true;
  },
): Promise<SessionSalesOutcome> {
  const outcome: SessionSalesOutcome = { sales: [], outOfStock: [] };
  if (input.purchases.length === 0) return outcome;
  const byId = new Map<string, WorkbookPurchase>();
  for (const purchase of input.purchases) {
    if (byId.has(purchase.workbookId)) throw new SessionWorkbookRefusal("invalidQuantity", purchase.workbookId);
    byId.set(purchase.workbookId, purchase);
  }
  if (byId.size > MAX_SESSION_WORKBOOKS) throw new SessionWorkbookRefusal("tooManyWorkbooks");

  const form: SaleForm | null = input.mutationId ? { ...input, mutationId: input.mutationId } : null;
  if (form) {
    const earlier = await beginSale(tx, form);
    if (earlier === "formAlreadyUsed") throw new SessionWorkbookRefusal("formAlreadyUsed");
    if (earlier) return earlier;
  }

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
      onBehalfOfUserId: input.onBehalfOfUserId ?? null,
      ...(input.now ? { now: input.now } : {}),
    });
    if (result.ok) {
      outcome.sales.push(result.sale);
      continue;
    }
    if (result.error === "notEnoughStock") {
      outcome.outOfStock.push({ workbookId: purchase.workbookId, onHand: result.onHand ?? 0 });
      continue;
    }
    throw new SessionWorkbookRefusal(result.error, purchase.workbookId);
  }
  if (form && outcome.sales.length > 0) await recordSale(tx, form, input.actorUserId, outcome);
  return outcome;
}

/**
 * What a roster row's Record payment form already sold (`earlierSales`): the
 * form names the row, and its session and student are read from it. For the
 * answer to that form sent again, when the payment says `alreadyPaid`.
 */
export async function earlierSalesOfAttendee(
  db: Db,
  input: { centerId: string; mutationId: string | null; sessionAttendeeId: string; paymentMethodId: string; purchases: readonly WorkbookPurchase[] },
): Promise<SessionSalesOutcome | "formAlreadyUsed" | null> {
  const { centerId, mutationId, paymentMethodId, purchases } = input;
  if (!mutationId) return null;
  const attendee = await db.sessionAttendee.findFirst({
    where: { id: input.sessionAttendeeId, centerId },
    select: { sessionId: true, studentProfileId: true },
  });
  if (!attendee?.studentProfileId) return null;
  return earlierSales(db, {
    centerId,
    mutationId,
    sessionId: attendee.sessionId,
    paymentMethodId,
    buyer: { kind: "student", studentProfileId: attendee.studentProfileId },
    purchases,
  });
}

/**
 * What a check-in or payment answer says about its workbooks: the titles
 * sold (with copies) and the ones that had run out. Empty fields are absent,
 * so an answer with no workbook reads exactly as before Y14.
 */
export async function describeSessionSales(
  db: Db,
  centerId: string,
  outcome: SessionSalesOutcome | null,
): Promise<{
  workbooksSold?: { title: string; quantity: number }[];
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
  paymentMethodId: string;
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
      paymentMethodId: true,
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
    paymentMethodId: row.paymentMethodId,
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
 * and (Z6) the ones that ran out, shown as Out of stock. AA8: everyone those
 * forms sell to is on this session's roster, so no row carries a buyer rule
 * (D-AA8-1 — "Students of this teacher" counts this session's roster).
 */
export function workbookOffers(offered: readonly OfferedWorkbook[] | undefined) {
  return (offered ?? [])
    .filter((workbook) => workbook.active || workbook.onHand < 1)
    .map(({ id, title, price, onHand }) => ({ id, title, price, onHand }));
}
