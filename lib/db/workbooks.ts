import { Prisma } from "@prisma/client";
import type {
  PrismaClient,
  ShareType,
  WorkbookBuyerRule,
  WorkbookSale,
  WorkbookStockKind,
  WorkbookTeacherPaymentKind,
} from "@prisma/client";
// Relative imports on purpose — `npm run check:workbooks` exercises this
// module directly, outside the Next.js runtime (the lib/db/payments.ts rule).
import {
  MAX_PIASTRES,
  MAX_PRICE_PIASTRES,
  MAX_STORED_PIASTRES,
  MAX_WORKBOOK_QUANTITY,
  centerCutError,
  workbookSaleSplit,
  type CenterCutError,
} from "../money.ts";
import { writeAuditRow } from "./audit-row.ts";
import { moneyNumber } from "./money-sums.ts";
import { findActivePaymentMethod } from "./payment-methods.ts";
import { WORKBOOK_BUYER_NAME_MAX } from "../validation/workbooks.ts";

/**
 * **Workbooks (Y13, D-Y13)** — the ONE writer of `Workbook`,
 * `WorkbookStockMovement`, `WorkbookSale` and `WorkbookTeacherPayment`, and
 * the one place their balances are computed. Every Server Action (and the
 * seed, and `check:workbooks`) calls in here; nothing writes those tables
 * itself.
 *
 * - **Tenant isolation (rule 1).** Every function takes `centerId` and every
 *   read and write filters by it; an id from another branch is `notFound`.
 * - **Frozen money (rule 2).** A sale freezes the unit price and both shares
 *   at the instant it is recorded, through lib/money.ts's
 *   `workbookSaleSplit` (the per-copy cut × quantity, rule 3). Nothing ever
 *   updates them; a correction is a void (reason, who, when). No refunds in
 *   v1, and a sale is paid in full (no debt).
 * - **Stock never goes negative.** Every write that moves copies locks the
 *   workbook row (`FOR UPDATE`) first and reads on hand under that lock, so
 *   two parallel sales of the last copy serialize and the second is refused
 *   (`notEnoughStock`).
 * - **The teacher's position** per workbook = teacher shares of non-voided
 *   sales − what the branch paid the teacher (ADVANCE and PAYOUT). Positive:
 *   owed to the teacher; negative: paid ahead. Nothing recovers an advance
 *   automatically.
 * - **Audit (rule 7, SEC-60, D-20).** Every write records its row on the
 *   same transaction, with ids, quantities and amounts only — never the
 *   title, a buyer's name, a note or a reason (those stay on the record).
 * - **Z6 (D-Z06).** Out of stock at 0: a sale, return or adjustment that
 *   leaves 0 on hand makes the workbook inactive on its own transaction, and
 *   receiving copies (or a void that brings an out-of-stock workbook back
 *   above 0) makes it active again. Who may buy (`buyerRule`) is checked by
 *   `sellWorkbook`. A settled workbook with nothing on hand may be
 *   soft-deleted (`deleteWorkbook`); a deleted one is never locked, so every
 *   write on it is refused — its rows stay and keep counting.
 *
 * Each writer runs on the caller's transaction (`tx`), like `recordPayment`.
 */

type Db = PrismaClient | Prisma.TransactionClient;
type Tx = Prisma.TransactionClient;

/** The audit action for each stock kind (`workbook.stock.<kind>`). */
export const WORKBOOK_STOCK_ACTION: Record<WorkbookStockKind, string> = {
  RECEIVED: "workbook.stock.received",
  RETURNED: "workbook.stock.returned",
  ADJUSTMENT: "workbook.stock.adjustment",
};

/** Every audit action a workbook write may record. */
export const WORKBOOK_AUDIT_ACTIONS = [
  "workbook.create",
  "workbook.update",
  WORKBOOK_STOCK_ACTION.RECEIVED,
  WORKBOOK_STOCK_ACTION.RETURNED,
  WORKBOOK_STOCK_ACTION.ADJUSTMENT,
  "workbook.sale",
  "workbook.sale.void",
  "workbook.teacher.pay",
  "workbook.delete",
] as const;

// ── Balances ────────────────────────────────────────────────────────────────

/** One workbook's running figures — read over its whole history (D-Y13 item 13). */
export type WorkbookFigures = {
  received: number;
  returned: number;
  adjusted: number;
  /** Copies in non-voided sales. */
  sold: number;
  onHand: number;
  /** Σ amount of non-voided sales. */
  salesTotal: number;
  branchShare: number;
  teacherShare: number;
  advances: number;
  payouts: number;
  /** advances + payouts. */
  paid: number;
  /** teacherShare − paid: > 0 owed to the teacher, < 0 paid ahead. */
  position: number;
};

export const EMPTY_WORKBOOK_FIGURES: WorkbookFigures = {
  received: 0,
  returned: 0,
  adjusted: 0,
  sold: 0,
  onHand: 0,
  salesTotal: 0,
  branchShare: 0,
  teacherShare: 0,
  advances: 0,
  payouts: 0,
  paid: 0,
  position: 0,
};

type StockAgg = { workbookId: string; received: bigint; returned: bigint; adjusted: bigint };
type SaleAgg = { workbookId: string; sold: bigint; amount: bigint; center: bigint; teacher: bigint };
type PayAgg = { workbookId: string; advances: bigint; payouts: bigint };

/**
 * The figures of the given workbooks at one branch, keyed by id (missing ids
 * read as empty). Three grouped SQL sums over the frozen columns — never
 * fetched row by row. Sums are 64-bit (SEC-24). A balance is a current
 * position, so it reads every row, not only the data window's (the window
 * applies to the row lists, `scoped(ctx).workbookSales` …).
 */
export async function workbookFigures(
  db: Db,
  centerId: string,
  workbookIds: readonly string[],
): Promise<Map<string, WorkbookFigures>> {
  const result = new Map<string, WorkbookFigures>();
  if (workbookIds.length === 0) return result;
  const ids = Prisma.join([...workbookIds]);
  const [stock, sales, pays] = await Promise.all([
    db.$queryRaw<StockAgg[]>`
      SELECT m."workbookId",
             COALESCE(SUM(m."quantity") FILTER (WHERE m."kind" = 'RECEIVED'), 0)::bigint AS "received",
             COALESCE(SUM(m."quantity") FILTER (WHERE m."kind" = 'RETURNED'), 0)::bigint AS "returned",
             COALESCE(SUM(m."quantity") FILTER (WHERE m."kind" = 'ADJUSTMENT'), 0)::bigint AS "adjusted"
      FROM "WorkbookStockMovement" m
      WHERE m."centerId" = ${centerId} AND m."workbookId" IN (${ids})
      GROUP BY m."workbookId"`,
    db.$queryRaw<SaleAgg[]>`
      SELECT s."workbookId",
             COALESCE(SUM(s."quantity"), 0)::bigint AS "sold",
             COALESCE(SUM(s."amount"), 0)::bigint AS "amount",
             COALESCE(SUM(s."centerShareSnapshot"), 0)::bigint AS "center",
             COALESCE(SUM(s."teacherShareSnapshot"), 0)::bigint AS "teacher"
      FROM "WorkbookSale" s
      WHERE s."centerId" = ${centerId} AND s."voided" = false AND s."workbookId" IN (${ids})
      GROUP BY s."workbookId"`,
    db.$queryRaw<PayAgg[]>`
      SELECT p."workbookId",
             COALESCE(SUM(p."amount") FILTER (WHERE p."kind" = 'ADVANCE'), 0)::bigint AS "advances",
             COALESCE(SUM(p."amount") FILTER (WHERE p."kind" = 'PAYOUT'), 0)::bigint AS "payouts"
      FROM "WorkbookTeacherPayment" p
      WHERE p."centerId" = ${centerId} AND p."workbookId" IN (${ids})
      GROUP BY p."workbookId"`,
  ]);
  const stockBy = new Map(stock.map((row) => [row.workbookId, row]));
  const salesBy = new Map(sales.map((row) => [row.workbookId, row]));
  const paysBy = new Map(pays.map((row) => [row.workbookId, row]));
  for (const id of workbookIds) {
    const s = stockBy.get(id);
    const sale = salesBy.get(id);
    const pay = paysBy.get(id);
    const received = moneyNumber(s?.received);
    const returned = moneyNumber(s?.returned);
    const adjusted = moneyNumber(s?.adjusted);
    const sold = moneyNumber(sale?.sold);
    const teacherShare = moneyNumber(sale?.teacher);
    const advances = moneyNumber(pay?.advances);
    const payouts = moneyNumber(pay?.payouts);
    result.set(id, {
      received,
      returned,
      adjusted,
      sold,
      onHand: received - returned - adjusted - sold,
      salesTotal: moneyNumber(sale?.amount),
      branchShare: moneyNumber(sale?.center),
      teacherShare,
      advances,
      payouts,
      paid: advances + payouts,
      position: teacherShare - advances - payouts,
    });
  }
  return result;
}

/** One workbook's figures (empty when it has no rows yet). */
export async function workbookFiguresFor(db: Db, centerId: string, workbookId: string): Promise<WorkbookFigures> {
  return (await workbookFigures(db, centerId, [workbookId])).get(workbookId) ?? EMPTY_WORKBOOK_FIGURES;
}

/** Totals over several workbooks' figures (a teacher's branch card, a list's footer). */
export function sumWorkbookFigures(rows: Iterable<WorkbookFigures>): WorkbookFigures {
  const total = { ...EMPTY_WORKBOOK_FIGURES };
  for (const row of rows) {
    for (const key of Object.keys(total) as (keyof WorkbookFigures)[]) total[key] += row[key];
  }
  return total;
}

// ── Locking ────────────────────────────────────────────────────────────────

type LockedWorkbook = {
  id: string;
  teacherId: string;
  classGroupId: string | null;
  price: number;
  centerShareType: ShareType;
  centerShareValue: number;
  active: boolean;
  buyerRule: WorkbookBuyerRule;
};

/**
 * Locks one workbook row of this branch (`FOR UPDATE`) and returns its
 * current configuration — the first statement of every write that moves
 * copies or money, so they serialize per workbook. A soft-deleted workbook
 * (Z6) is never returned: every write on it is refused.
 */
async function lockWorkbook(tx: Tx, centerId: string, workbookId: string): Promise<LockedWorkbook | null> {
  const rows = await tx.$queryRaw<LockedWorkbook[]>`
    SELECT "id", "teacherId", "classGroupId", "price", "centerShareType", "centerShareValue", "active", "buyerRule"
    FROM "Workbook"
    WHERE "id" = ${workbookId} AND "centerId" = ${centerId} AND "deletedAt" IS NULL
    FOR UPDATE`;
  return rows[0] ?? null;
}

/**
 * Z6 (D-Z06 item 3) — sets `active` under the lock when a write changed it
 * (out of stock at 0, or copies back in). Returns whether it changed.
 */
async function setActiveUnderLock(tx: Tx, centerId: string, workbookId: string, active: boolean): Promise<boolean> {
  const changed = await tx.workbook.updateMany({
    where: { id: workbookId, centerId, deletedAt: null, active: !active },
    data: { active },
  });
  return changed.count === 1;
}

// ── Who may buy (Z6, D-Z06 item 4) ─────────────────────────────────────────

/** How many sessions a workbook is attached to (its "class" beyond its own class). */
export async function attachedSessionCount(db: Db, centerId: string, workbookId: string): Promise<number> {
  return db.sessionWorkbook.count({ where: { centerId, workbookId } });
}

/**
 * A rule other than ANYONE needs a class to mean something: the workbook's
 * class, or at least one session it is attached to (D-Z06 item 4).
 */
export function buyerRuleError(
  rule: WorkbookBuyerRule,
  classGroupId: string | null,
  attachedSessions: number,
): "buyerRuleNeedsClass" | null {
  if (rule === "ANYONE") return null;
  return classGroupId === null && attachedSessions === 0 ? "buyerRuleNeedsClass" : null;
}

/**
 * Whether a student of this branch is one of "the class's students" for a
 * workbook (D-Z06 item 4): an ACTIVE enrolment in the workbook's class, or a
 * roster row at a session the workbook is attached to. A walk-in never is.
 */
export async function isClassBuyer(
  db: Db,
  centerId: string,
  workbook: { id: string; classGroupId: string | null },
  studentProfileId: string,
): Promise<boolean> {
  const [enrolled, attended] = await Promise.all([
    workbook.classGroupId
      ? db.enrollment.findFirst({
          where: { centerId, classGroupId: workbook.classGroupId, studentProfileId, status: "ACTIVE" },
          select: { id: true },
        })
      : null,
    db.sessionAttendee.findFirst({
      where: {
        centerId,
        studentProfileId,
        session: { centerId, sessionWorkbooks: { some: { centerId, workbookId: workbook.id } } },
      },
      select: { id: true },
    }),
  ]);
  return enrolled !== null || attended !== null;
}

/**
 * The students who count as "the class's students" of each given workbook
 * (the payment panels' warning, D-Z06 item 4), keyed by workbook id. Only
 * workbooks with a rule other than ANYONE need it.
 */
export async function classBuyerIds(
  db: Db,
  centerId: string,
  workbooks: readonly { id: string; classGroupId: string | null }[],
): Promise<Map<string, Set<string>>> {
  const result = new Map<string, Set<string>>();
  if (workbooks.length === 0) return result;
  const classIds = [...new Set(workbooks.flatMap((book) => (book.classGroupId ? [book.classGroupId] : [])))];
  const [enrolments, links] = await Promise.all([
    classIds.length > 0
      ? db.enrollment.findMany({
          where: { centerId, classGroupId: { in: classIds }, status: "ACTIVE" },
          select: { classGroupId: true, studentProfileId: true },
        })
      : Promise.resolve([]),
    db.sessionWorkbook.findMany({
      where: { centerId, workbookId: { in: workbooks.map((book) => book.id) } },
      select: {
        workbookId: true,
        session: {
          select: { attendees: { where: { centerId, studentProfileId: { not: null } }, select: { studentProfileId: true } } },
        },
      },
    }),
  ]);
  for (const book of workbooks) {
    const ids = new Set<string>();
    for (const row of enrolments) if (row.classGroupId === book.classGroupId) ids.add(row.studentProfileId);
    for (const link of links) {
      if (link.workbookId !== book.id) continue;
      for (const row of link.session.attendees) if (row.studentProfileId) ids.add(row.studentProfileId);
    }
    result.set(book.id, ids);
  }
  return result;
}

/** Copies on hand, read by a fresh statement — call it after `lockWorkbook`. */
async function onHandUnderLock(tx: Tx, centerId: string, workbookId: string): Promise<number> {
  const rows = await tx.$queryRaw<{ onHand: bigint }[]>`
    SELECT (
      COALESCE((SELECT SUM(CASE WHEN m."kind" = 'RECEIVED' THEN m."quantity" ELSE -m."quantity" END)
                FROM "WorkbookStockMovement" m
                WHERE m."centerId" = ${centerId} AND m."workbookId" = ${workbookId}), 0)
      - COALESCE((SELECT SUM(s."quantity") FROM "WorkbookSale" s
                  WHERE s."centerId" = ${centerId} AND s."workbookId" = ${workbookId} AND s."voided" = false), 0)
    )::bigint AS "onHand"`;
  return moneyNumber(rows[0]?.onHand);
}

/** The teacher's position on one workbook, read by fresh statements — after `lockWorkbook`. */
async function positionUnderLock(tx: Tx, centerId: string, workbookId: string): Promise<number> {
  const rows = await tx.$queryRaw<{ position: bigint }[]>`
    SELECT (
      COALESCE((SELECT SUM(s."teacherShareSnapshot") FROM "WorkbookSale" s
                WHERE s."centerId" = ${centerId} AND s."workbookId" = ${workbookId} AND s."voided" = false), 0)
      - COALESCE((SELECT SUM(p."amount") FROM "WorkbookTeacherPayment" p
                  WHERE p."centerId" = ${centerId} AND p."workbookId" = ${workbookId}), 0)
    )::bigint AS "position"`;
  return moneyNumber(rows[0]?.position);
}

// ── Create and edit ────────────────────────────────────────────────────────

export type WorkbookConfigError =
  | "notFound"
  | "teacherNotFound"
  | "classNotFound"
  | "invalidPrice"
  | "invalidQuantity"
  | "buyerRuleNeedsClass"
  | "workspaceNotAllowed"
  | CenterCutError;

export type WorkbookConfigInput = {
  title: string;
  /** Piastres per copy, 1 up to `MAX_PRICE_PIASTRES`. */
  price: number;
  centerShareType: ShareType;
  centerShareValue: number;
  classGroupId: string | null;
  /** Z6 — who may buy (ANYONE on create when omitted; unchanged on edit when omitted). */
  buyerRule?: WorkbookBuyerRule;
};

/**
 * The price and cut a workbook may carry: a positive price within the
 * session price cap, and a cut valid for it (lib/money.ts `centerCutError`,
 * the class rule — a FIXED cut is per copy and never above the price).
 */
export function workbookConfigError(
  input: Pick<WorkbookConfigInput, "price" | "centerShareType" | "centerShareValue">,
): "invalidPrice" | CenterCutError | null {
  if (!Number.isInteger(input.price) || input.price < 1 || input.price > MAX_PRICE_PIASTRES) return "invalidPrice";
  return centerCutError(input.price, input.centerShareType, input.centerShareValue);
}

/** A class of this branch taught by this teacher, or null. */
async function classForTeacher(tx: Tx, centerId: string, classGroupId: string, teacherId: string) {
  return tx.classGroup.findFirst({ where: { id: classGroupId, centerId, teacherId }, select: { id: true } });
}

/**
 * Creates a workbook. Z6 (D-Z06 item 1): `initialCopies` (optional) are
 * received in the same transaction — a RECEIVED movement through
 * `recordStockMovement`, with its own audit row and the price in force. A
 * buyer rule other than ANYONE needs the class (no session is attached yet).
 */
export async function createWorkbook(
  tx: Tx,
  input: WorkbookConfigInput & {
    centerId: string;
    teacherId: string;
    actorUserId: string;
    initialCopies?: number | null;
    now?: Date;
  },
): Promise<{ ok: true; workbookId: string } | { ok: false; error: WorkbookConfigError }> {
  const configError = workbookConfigError(input);
  if (configError) return { ok: false, error: configError };
  const buyerRule = input.buyerRule ?? "ANYONE";
  const ruleError = buyerRuleError(buyerRule, input.classGroupId, 0);
  if (ruleError) return { ok: false, error: ruleError };
  const initialCopies = input.initialCopies ?? null;
  if (
    initialCopies !== null &&
    (!Number.isInteger(initialCopies) || initialCopies < 1 || initialCopies > MAX_WORKBOOK_QUANTITY)
  ) {
    return { ok: false, error: "invalidQuantity" };
  }
  // A PERSONAL workspace keeps no workbooks (D-Y13 item 7; backlog).
  const center = await tx.center.findFirst({ where: { id: input.centerId }, select: { kind: true } });
  if (!center) return { ok: false, error: "notFound" };
  if (center.kind !== "BRANCH") return { ok: false, error: "workspaceNotAllowed" };
  const teacher = await tx.membership.findFirst({
    where: { centerId: input.centerId, userId: input.teacherId, role: "TEACHER", active: true, removedAt: null },
    select: { id: true },
  });
  if (!teacher) return { ok: false, error: "teacherNotFound" };
  if (input.classGroupId && !(await classForTeacher(tx, input.centerId, input.classGroupId, input.teacherId))) {
    return { ok: false, error: "classNotFound" };
  }

  const workbook = await tx.workbook.create({
    data: {
      centerId: input.centerId,
      teacherId: input.teacherId,
      classGroupId: input.classGroupId,
      title: input.title,
      price: input.price,
      centerShareType: input.centerShareType,
      centerShareValue: input.centerShareValue,
      buyerRule,
      createdBy: input.actorUserId,
      ...(input.now ? { createdAt: input.now } : {}),
    },
  });
  await writeAuditRow(tx, {
    centerId: input.centerId,
    actorUserId: input.actorUserId,
    action: "workbook.create",
    entityType: "Workbook",
    entityId: workbook.id,
    after: {
      teacherId: workbook.teacherId,
      classGroupId: workbook.classGroupId,
      price: workbook.price,
      centerShareType: workbook.centerShareType,
      centerShareValue: workbook.centerShareValue,
      buyerRule: workbook.buyerRule,
      active: true,
    },
  });
  if (initialCopies !== null) {
    const received = await recordStockMovement(tx, {
      centerId: input.centerId,
      workbookId: workbook.id,
      kind: "RECEIVED",
      quantity: initialCopies,
      note: null,
      actorUserId: input.actorUserId,
      ...(input.now ? { now: input.now } : {}),
    });
    // Unreachable for a workbook created a moment ago (validated above), but
    // never leave a workbook without the copies the form said it received.
    if (!received.ok) throw new Error(`createWorkbook: the copies were refused (${received.error})`);
  }
  return { ok: true, workbookId: workbook.id };
}

/**
 * Edits a workbook's title, class, price, cut and active flag. The teacher
 * is fixed at creation (their sales and payments carry it). Only later sales
 * see a new price or cut — every recorded sale keeps its own snapshots.
 */
export async function updateWorkbook(
  tx: Tx,
  input: WorkbookConfigInput & { centerId: string; workbookId: string; active: boolean; actorUserId: string },
): Promise<{ ok: true } | { ok: false; error: WorkbookConfigError }> {
  const locked = await lockWorkbook(tx, input.centerId, input.workbookId);
  if (!locked) return { ok: false, error: "notFound" };
  const configError = workbookConfigError(input);
  if (configError) return { ok: false, error: configError };
  if (input.classGroupId && !(await classForTeacher(tx, input.centerId, input.classGroupId, locked.teacherId))) {
    return { ok: false, error: "classNotFound" };
  }
  const buyerRule = input.buyerRule ?? locked.buyerRule;
  const ruleError = buyerRuleError(
    buyerRule,
    input.classGroupId,
    buyerRule === "ANYONE" ? 0 : await attachedSessionCount(tx, input.centerId, input.workbookId),
  );
  if (ruleError) return { ok: false, error: ruleError };
  const before = await tx.workbook.findFirstOrThrow({
    where: { id: input.workbookId, centerId: input.centerId },
    select: { classGroupId: true, price: true, centerShareType: true, centerShareValue: true, active: true, title: true },
  });
  await tx.workbook.updateMany({
    where: { id: input.workbookId, centerId: input.centerId },
    data: {
      title: input.title,
      classGroupId: input.classGroupId,
      price: input.price,
      centerShareType: input.centerShareType,
      centerShareValue: input.centerShareValue,
      active: input.active,
      buyerRule,
    },
  });
  await writeAuditRow(tx, {
    centerId: input.centerId,
    actorUserId: input.actorUserId,
    action: "workbook.update",
    entityType: "Workbook",
    entityId: input.workbookId,
    before: {
      classGroupId: before.classGroupId,
      price: before.price,
      centerShareType: before.centerShareType,
      centerShareValue: before.centerShareValue,
      active: before.active,
      buyerRule: locked.buyerRule,
      titleChanged: false,
    },
    after: {
      classGroupId: input.classGroupId,
      price: input.price,
      centerShareType: input.centerShareType,
      centerShareValue: input.centerShareValue,
      active: input.active,
      buyerRule,
      titleChanged: before.title !== input.title,
    },
  });
  return { ok: true };
}

// ── Stock ───────────────────────────────────────────────────────────────────

export type StockMovementError =
  | "notFound"
  | "invalidQuantity"
  | "reasonRequired"
  | "notEnoughStock"
  | "invalidPrice"
  | CenterCutError;

/** Z6 (D-Z06 item 2) — a new price and cut set while receiving copies. */
export type RestockConfig = {
  price: number;
  centerShareType: ShareType;
  centerShareValue: number;
};

/**
 * Copies in (RECEIVED) or out (RETURNED to the teacher, or an ADJUSTMENT for
 * lost or damaged ones, with its reason). Out-movements are refused beyond
 * the copies on hand.
 *
 * Z6 (D-Z06 items 2–3): receiving copies makes the workbook active again
 * (out of stock, or deactivated by hand), may set a new price and cut
 * (`restock` — every later sale uses them, recorded sales keep theirs; a
 * `workbook.update` audit row on the same transaction), and records the
 * price in force on the movement (`unitPrice`). A return or adjustment that
 * leaves 0 on hand makes the workbook inactive ("Out of stock").
 */
export async function recordStockMovement(
  tx: Tx,
  input: {
    centerId: string;
    workbookId: string;
    kind: WorkbookStockKind;
    quantity: number;
    note: string | null;
    actorUserId: string;
    /** RECEIVED only: a new price and cut, applied when they differ from the current ones. */
    restock?: RestockConfig | null;
    now?: Date;
  },
): Promise<
  | { ok: true; movementId: string; onHand: number; active: boolean }
  | { ok: false; error: StockMovementError; onHand?: number }
> {
  if (!Number.isInteger(input.quantity) || input.quantity < 1 || input.quantity > MAX_WORKBOOK_QUANTITY) {
    return { ok: false, error: "invalidQuantity" };
  }
  const note = input.note?.trim() || null;
  if (input.kind === "ADJUSTMENT" && !note) return { ok: false, error: "reasonRequired" };
  const restock = input.kind === "RECEIVED" ? (input.restock ?? null) : null;
  if (restock) {
    const configError = workbookConfigError(restock);
    if (configError) return { ok: false, error: configError };
  }

  const workbook = await lockWorkbook(tx, input.centerId, input.workbookId);
  if (!workbook) return { ok: false, error: "notFound" };
  const onHandBefore = await onHandUnderLock(tx, input.centerId, input.workbookId);
  if (input.kind !== "RECEIVED" && input.quantity > onHandBefore) {
    return { ok: false, error: "notEnoughStock", onHand: onHandBefore };
  }
  const onHandAfter = input.kind === "RECEIVED" ? onHandBefore + input.quantity : onHandBefore - input.quantity;

  // A new price or cut, set with the copies (only when it actually differs).
  let price = workbook.price;
  if (
    restock &&
    (restock.price !== workbook.price ||
      restock.centerShareType !== workbook.centerShareType ||
      restock.centerShareValue !== workbook.centerShareValue)
  ) {
    await tx.workbook.updateMany({
      where: { id: workbook.id, centerId: input.centerId },
      data: { price: restock.price, centerShareType: restock.centerShareType, centerShareValue: restock.centerShareValue },
    });
    await writeAuditRow(tx, {
      centerId: input.centerId,
      actorUserId: input.actorUserId,
      action: "workbook.update",
      entityType: "Workbook",
      entityId: workbook.id,
      before: {
        price: workbook.price,
        centerShareType: workbook.centerShareType,
        centerShareValue: workbook.centerShareValue,
        titleChanged: false,
      },
      after: {
        price: restock.price,
        centerShareType: restock.centerShareType,
        centerShareValue: restock.centerShareValue,
        titleChanged: false,
        source: "restock",
      },
    });
    price = restock.price;
  }

  const movement = await tx.workbookStockMovement.create({
    data: {
      centerId: input.centerId,
      workbookId: input.workbookId,
      kind: input.kind,
      quantity: input.quantity,
      note,
      unitPrice: input.kind === "RECEIVED" ? price : null,
      recordedBy: input.actorUserId,
      ...(input.now ? { recordedAt: input.now } : {}),
    },
  });
  // Out of stock at 0; copies in make it active again (D-Z06 item 3).
  const activeAfter = input.kind === "RECEIVED" ? true : onHandAfter > 0 ? workbook.active : false;
  const activeChanged =
    activeAfter !== workbook.active && (await setActiveUnderLock(tx, input.centerId, workbook.id, activeAfter));
  await writeAuditRow(tx, {
    centerId: input.centerId,
    actorUserId: input.actorUserId,
    action: WORKBOOK_STOCK_ACTION[input.kind],
    entityType: "WorkbookStockMovement",
    entityId: movement.id,
    after: {
      workbookId: input.workbookId,
      kind: input.kind,
      quantity: input.quantity,
      onHandBefore,
      onHandAfter,
      ...(input.kind === "RECEIVED" ? { unitPrice: price } : {}),
      ...(activeChanged ? { activeAfter } : {}),
    },
  });
  return { ok: true, movementId: movement.id, onHand: onHandAfter, active: activeAfter };
}

// ── Sales ───────────────────────────────────────────────────────────────────

export type WorkbookBuyer =
  | { kind: "student"; studentProfileId: string }
  | { kind: "walkIn"; name: string | null };

export type SellWorkbookError =
  | "notFound"
  | "inactive"
  | "invalidQuantity"
  | "invalidMethod"
  | "studentNotFound"
  | "sessionNotFound"
  | "notEnoughStock"
  | "priceChanged"
  | "amountTooLarge"
  | "notForThisBuyer"
  | "notClassStudent";

/**
 * Records one sale, paid in full. Under the workbook's lock: the copies on
 * hand (never sold below zero), the method (this branch's and active — its
 * name frozen as `methodLabelSnapshot`, like a payment), the buyer (a student
 * of this branch, or a walk-in with an optional typed name), then the split
 * from the workbook's **current** price and cut through lib/money.ts, frozen
 * on the row. `expectedUnitPrice` is the price the form showed: when the
 * workbook's price moved since, the sale is refused (`priceChanged`) rather
 * than charged at a price nobody saw.
 *
 * Z6 (D-Z06): the copies on hand are checked **before** `active`, so a
 * workbook that ran out (and so went inactive) still answers
 * `notEnoughStock` with its 0 — the desk's "out of stock" path. Then who may
 * buy: CLASS_ONLY refuses anyone but the class's students (`notForThisBuyer`,
 * walk-ins included); CLASS_WARN refuses them unless `outsideBuyerConfirmed`
 * (`notClassStudent` — the screen's "Sell anyway" tick). A sale that leaves
 * 0 on hand makes the workbook inactive.
 */
export async function sellWorkbook(
  tx: Tx,
  input: {
    centerId: string;
    workbookId: string;
    quantity: number;
    paymentMethodId: string;
    buyer: WorkbookBuyer;
    actorUserId: string;
    expectedUnitPrice?: number;
    /** Y14: the session and roster row the sale was made from, if any. */
    sessionId?: string | null;
    sessionAttendeeId?: string | null;
    /** Z6 — the screen's "Sell anyway" tick for a CLASS_WARN workbook. */
    outsideBuyerConfirmed?: boolean;
    now?: Date;
  },
): Promise<{ ok: true; sale: WorkbookSale } | { ok: false; error: SellWorkbookError; onHand?: number }> {
  if (!Number.isInteger(input.quantity) || input.quantity < 1 || input.quantity > MAX_WORKBOOK_QUANTITY) {
    return { ok: false, error: "invalidQuantity" };
  }
  const workbook = await lockWorkbook(tx, input.centerId, input.workbookId);
  if (!workbook) return { ok: false, error: "notFound" };

  const onHand = await onHandUnderLock(tx, input.centerId, input.workbookId);
  if (input.quantity > onHand) return { ok: false, error: "notEnoughStock", onHand };
  if (!workbook.active) return { ok: false, error: "inactive" };
  if (input.expectedUnitPrice !== undefined && input.expectedUnitPrice !== workbook.price) {
    return { ok: false, error: "priceChanged" };
  }

  const method = await findActivePaymentMethod(tx, input.centerId, input.paymentMethodId);
  if (!method) return { ok: false, error: "invalidMethod" };

  let studentProfileId: string | null = null;
  let buyerName: string | null = null;
  if (input.buyer.kind === "student") {
    const profile = await tx.studentProfile.findFirst({
      where: { id: input.buyer.studentProfileId, centerId: input.centerId },
      select: { id: true },
    });
    if (!profile) return { ok: false, error: "studentNotFound" };
    studentProfileId = profile.id;
  } else {
    buyerName = input.buyer.name?.trim().slice(0, WORKBOOK_BUYER_NAME_MAX) || null;
  }

  // Who may buy (D-Z06 item 4).
  if (workbook.buyerRule !== "ANYONE") {
    const inClass = studentProfileId !== null && (await isClassBuyer(tx, input.centerId, workbook, studentProfileId));
    if (!inClass) {
      if (workbook.buyerRule === "CLASS_ONLY") return { ok: false, error: "notForThisBuyer" };
      if (!input.outsideBuyerConfirmed) return { ok: false, error: "notClassStudent" };
    }
  }

  if (input.sessionId) {
    const session = await tx.session.findFirst({ where: { id: input.sessionId, centerId: input.centerId }, select: { id: true } });
    if (!session) return { ok: false, error: "sessionNotFound" };
  }
  if (input.sessionAttendeeId) {
    const attendee = await tx.sessionAttendee.findFirst({
      where: {
        id: input.sessionAttendeeId,
        centerId: input.centerId,
        ...(input.sessionId ? { sessionId: input.sessionId } : {}),
      },
      select: { id: true },
    });
    if (!attendee) return { ok: false, error: "sessionNotFound" };
  }

  const split = workbookSaleSplit(workbook.price, input.quantity, workbook.centerShareType, workbook.centerShareValue);
  if (split.amount > MAX_STORED_PIASTRES) return { ok: false, error: "amountTooLarge" };

  const sale = await tx.workbookSale.create({
    data: {
      centerId: input.centerId,
      workbookId: workbook.id,
      teacherId: workbook.teacherId,
      quantity: input.quantity,
      unitPriceSnapshot: workbook.price,
      amount: split.amount,
      centerShareSnapshot: split.centerShare,
      teacherShareSnapshot: split.teacherShare,
      paymentMethodId: method.id,
      methodLabelSnapshot: method.name,
      studentProfileId,
      buyerName,
      sessionId: input.sessionId ?? null,
      sessionAttendeeId: input.sessionAttendeeId ?? null,
      recordedBy: input.actorUserId,
      ...(input.now ? { soldAt: input.now } : {}),
    },
  });
  // The last copy sold: out of stock (D-Z06 item 3).
  const outOfStock = onHand - sale.quantity === 0 && (await setActiveUnderLock(tx, input.centerId, workbook.id, false));
  await writeAuditRow(tx, {
    centerId: input.centerId,
    actorUserId: input.actorUserId,
    action: "workbook.sale",
    entityType: "WorkbookSale",
    entityId: sale.id,
    after: {
      workbookId: sale.workbookId,
      teacherId: sale.teacherId,
      quantity: sale.quantity,
      unitPriceSnapshot: sale.unitPriceSnapshot,
      amount: sale.amount,
      centerShareSnapshot: sale.centerShareSnapshot,
      teacherShareSnapshot: sale.teacherShareSnapshot,
      paymentMethodId: sale.paymentMethodId,
      studentProfileId: sale.studentProfileId,
      walkIn: sale.studentProfileId === null,
      onHandAfter: onHand - sale.quantity,
      ...(outOfStock ? { activeAfter: false } : {}),
    },
  });
  return { ok: true, sale };
}

export type VoidWorkbookSaleError = "notFound" | "alreadyVoided" | "reasonRequired" | "workbookDeleted";

/**
 * Voids a sale — never an update of its money (rule 2): only the four void
 * fields change. The copies go back in stock and the sale leaves every total
 * (a returned copy is a void, D-Y13 item 1). The workbook is locked first,
 * the order every stock write uses.
 *
 * Z6: a sale of a deleted workbook is never voided (`workbookDeleted` — the
 * workbook was settled and emptied; a void would put copies back and move
 * the position of a workbook nobody can see). A void that brings an
 * out-of-stock workbook (inactive, 0 on hand) back above 0 makes it active
 * again, as receiving copies does (D-Z06 item 3).
 */
export async function voidWorkbookSale(
  tx: Tx,
  input: { centerId: string; saleId: string; reason: string; actorUserId: string; now?: Date },
): Promise<{ ok: true; workbookId: string } | { ok: false; error: VoidWorkbookSaleError }> {
  const reason = input.reason.trim();
  if (!reason) return { ok: false, error: "reasonRequired" };
  const peek = await tx.workbookSale.findFirst({
    where: { id: input.saleId, centerId: input.centerId },
    select: { workbookId: true, workbook: { select: { deletedAt: true } } },
  });
  if (!peek) return { ok: false, error: "notFound" };
  if (peek.workbook.deletedAt) return { ok: false, error: "workbookDeleted" };
  const locked = await lockWorkbook(tx, input.centerId, peek.workbookId);
  if (!locked) return { ok: false, error: "workbookDeleted" };
  const onHandBefore = await onHandUnderLock(tx, input.centerId, peek.workbookId);

  const sale = await tx.workbookSale.findFirst({ where: { id: input.saleId, centerId: input.centerId } });
  if (!sale) return { ok: false, error: "notFound" };
  if (sale.voided) return { ok: false, error: "alreadyVoided" };
  const changed = await tx.workbookSale.updateMany({
    where: { id: sale.id, centerId: input.centerId, voided: false },
    data: { voided: true, voidReason: reason, voidedAt: input.now ?? new Date(), voidedBy: input.actorUserId },
  });
  if (changed.count !== 1) return { ok: false, error: "alreadyVoided" };
  const reactivated =
    !locked.active && onHandBefore === 0 && (await setActiveUnderLock(tx, input.centerId, locked.id, true));
  await writeAuditRow(tx, {
    centerId: input.centerId,
    actorUserId: input.actorUserId,
    action: "workbook.sale.void",
    entityType: "WorkbookSale",
    entityId: sale.id,
    before: {
      workbookId: sale.workbookId,
      quantity: sale.quantity,
      amount: sale.amount,
      centerShareSnapshot: sale.centerShareSnapshot,
      teacherShareSnapshot: sale.teacherShareSnapshot,
      voided: false,
    },
    after: { voided: true, ...(reactivated ? { activeAfter: true } : {}) },
  });
  return { ok: true, workbookId: sale.workbookId };
}

// ── Paying the teacher ──────────────────────────────────────────────────────

export type PayWorkbookTeacherError = "notFound" | "invalidAmount" | "payoutExceedsOwed" | "nothingOwed";

/**
 * The branch pays the teacher for one workbook: an ADVANCE (any positive
 * amount — before copies sell, or beyond what is owed) or a PAYOUT (for
 * copies sold, at most what is owed right now; anything paid ahead is an
 * advance, so the two words keep their meaning). Read under the workbook's
 * lock, so two payouts cannot both take the same owed amount.
 */
export async function payWorkbookTeacher(
  tx: Tx,
  input: {
    centerId: string;
    workbookId: string;
    kind: WorkbookTeacherPaymentKind;
    amount: number;
    note: string | null;
    actorUserId: string;
    now?: Date;
  },
): Promise<{ ok: true; paymentId: string; position: number } | { ok: false; error: PayWorkbookTeacherError; owed?: number }> {
  if (!Number.isInteger(input.amount) || input.amount < 1 || input.amount > MAX_PIASTRES) {
    return { ok: false, error: "invalidAmount" };
  }
  const workbook = await lockWorkbook(tx, input.centerId, input.workbookId);
  if (!workbook) return { ok: false, error: "notFound" };
  const positionBefore = await positionUnderLock(tx, input.centerId, input.workbookId);
  if (input.kind === "PAYOUT") {
    if (positionBefore <= 0) return { ok: false, error: "nothingOwed", owed: 0 };
    if (input.amount > positionBefore) return { ok: false, error: "payoutExceedsOwed", owed: positionBefore };
  }
  const positionAfter = positionBefore - input.amount;

  const payment = await tx.workbookTeacherPayment.create({
    data: {
      centerId: input.centerId,
      workbookId: input.workbookId,
      teacherId: workbook.teacherId,
      kind: input.kind,
      amount: input.amount,
      note: input.note?.trim() || null,
      paidBy: input.actorUserId,
      ...(input.now ? { paidAt: input.now } : {}),
    },
  });
  await writeAuditRow(tx, {
    centerId: input.centerId,
    actorUserId: input.actorUserId,
    action: "workbook.teacher.pay",
    entityType: "WorkbookTeacherPayment",
    entityId: payment.id,
    after: {
      workbookId: input.workbookId,
      teacherId: workbook.teacherId,
      kind: input.kind,
      amount: input.amount,
      positionBefore,
      positionAfter,
    },
  });
  return { ok: true, paymentId: payment.id, position: positionAfter };
}

// ── Deleting (Z6, D-Z06 item 6) ─────────────────────────────────────────────

export type DeleteWorkbookError = "notFound" | "copiesOnHand" | "notSettled";

/**
 * Whether a workbook may be deleted right now: nothing on hand (sold out, or
 * the rest returned to the teacher) and the teacher's position exactly 0
 * (settled — neither owed nor paid ahead). The page offers Delete on this;
 * `deleteWorkbook` re-checks it under the lock.
 */
export function deleteBlocker(figures: Pick<WorkbookFigures, "onHand" | "position">): DeleteWorkbookError | null {
  if (figures.onHand !== 0) return "copiesOnHand";
  if (figures.position !== 0) return "notSettled";
  return null;
}

/**
 * The soft delete (`workbook.manage`): sets `deletedAt`/`deletedBy` (and
 * `active = false`) — never a hard delete. The workbook leaves every list
 * and picker; its sales, movements, payments and session links stay, and
 * every analytics figure keeps counting its sales (they are read from
 * `WorkbookSale`, never through the workbook list). Audited
 * `workbook.delete` with the figures it was deleted at (ids and numbers
 * only).
 */
export async function deleteWorkbook(
  tx: Tx,
  input: { centerId: string; workbookId: string; actorUserId: string; now?: Date },
): Promise<{ ok: true } | { ok: false; error: DeleteWorkbookError; onHand?: number; position?: number }> {
  const workbook = await lockWorkbook(tx, input.centerId, input.workbookId);
  if (!workbook) return { ok: false, error: "notFound" };
  const onHand = await onHandUnderLock(tx, input.centerId, input.workbookId);
  const position = await positionUnderLock(tx, input.centerId, input.workbookId);
  const blocker = deleteBlocker({ onHand, position });
  if (blocker) return { ok: false, error: blocker, onHand, position };
  await tx.workbook.updateMany({
    where: { id: workbook.id, centerId: input.centerId, deletedAt: null },
    data: { deletedAt: input.now ?? new Date(), deletedBy: input.actorUserId, active: false },
  });
  const sold = await tx.$queryRaw<{ copies: bigint; sales: bigint }[]>`
    SELECT COALESCE(SUM(s."quantity"), 0)::bigint AS "copies", COUNT(*)::bigint AS "sales"
    FROM "WorkbookSale" s
    WHERE s."centerId" = ${input.centerId} AND s."workbookId" = ${workbook.id} AND s."voided" = false`;
  await writeAuditRow(tx, {
    centerId: input.centerId,
    actorUserId: input.actorUserId,
    action: "workbook.delete",
    entityType: "Workbook",
    entityId: workbook.id,
    before: { teacherId: workbook.teacherId, active: workbook.active, onHand, position },
    after: { deleted: true, copiesSold: moneyNumber(sold[0]?.copies), sales: moneyNumber(sold[0]?.sales) },
  });
  return { ok: true };
}
