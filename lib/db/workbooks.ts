import { Prisma } from "@prisma/client";
import type {
  PrismaClient,
  ShareType,
  WorkbookBuyerRule,
  WorkbookKind,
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
import { beginRecord, beginSale, recordSale, storeRecord, type SaleForm } from "./offline-mutations.ts";
import { findActivePaymentMethod, frozenMethod } from "./payment-methods.ts";
import { WORKBOOK_BUYER_NAME_MAX } from "../validation/workbooks.ts";
import { WORKSPACE_CUT } from "./workspaces.ts";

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
 *   `sellWorkbook` (AA8: see below). A settled workbook with nothing on hand may be
 *   soft-deleted (`deleteWorkbook`); a deleted one is never locked, so every
 *   write on it is refused — its rows stay and keep counting.
 * - **Z7 (D-Z07) — codes; AA8 (D-AA8-4, D-AA8-5) — counted cards.** A CODE
 *   product (`kind`, fixed at creation) is the same ledger as a workbook:
 *   since AA8 its stock is a plain quantity (cards the teacher hands over),
 *   received, returned, adjusted, sold and voided exactly like copies. No
 *   code text is written or read (`WorkbookCode` is DEPRECATED). It has no
 *   class and is never offered at a session.
 * - **AA8 (D-AA8-1) — who may buy.** ANYONE, or TEACHER_STUDENTS: a student
 *   who is or was the product's teacher's here, or is on the sale's
 *   session's roster (`isTeacherStudent`). The class rules are DEPRECATED.
 * - **Z8 (D-Z08) — PERSONAL workspaces.** The same writers keep a premium
 *   teacher's own products in their workspace (scoped by its `centerId`).
 *   There the cut is always the workspace's forced PERCENTAGE 0
 *   (`WORKSPACE_CUT` — on create, edit and restock; `workspaceCutFixed`
 *   otherwise), the teacher is the workspace's owner, the teacher is never
 *   paid (`payWorkbookTeacher` refuses, `workspaceNotSettled`) and the
 *   position reads as settled — so a workspace product with nothing on hand
 *   may be deleted. Database triggers say the same (migration
 *   `20261209200000_z8_workspace_workbooks`). Who may call which writer in a
 *   workspace is `lib/db/workspace-workbooks.ts`'s decision; an assistant's
 *   write passes `onBehalfOfUserId` (the teacher), recorded on every audit
 *   row it produces (D-W18).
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
  kind: WorkbookKind;
  /** AA8 — "Sell at: Chosen sessions". */
  sessionsOnly: boolean;
  /** Z8 — the product's centre is a PERSONAL workspace (the teacher's own goods). */
  inWorkspace: boolean;
};

/**
 * Locks one workbook row of this branch (`FOR UPDATE`) and returns its
 * current configuration — the first statement of every write that moves
 * copies or money, so they serialize per workbook. A soft-deleted workbook
 * (Z6) is never returned: every write on it is refused. Z8: also says
 * whether the centre is a PERSONAL workspace (only the workbook row is locked).
 */
export async function lockWorkbook(tx: Tx, centerId: string, workbookId: string): Promise<LockedWorkbook | null> {
  const rows = await tx.$queryRaw<LockedWorkbook[]>`
    SELECT w."id", w."teacherId", w."classGroupId", w."price", w."centerShareType", w."centerShareValue",
           w."active", w."buyerRule", w."kind", w."sessionsOnly", (c."kind" = 'PERSONAL') AS "inWorkspace"
    FROM "Workbook" w
    JOIN "Center" c ON c."id" = w."centerId"
    WHERE w."id" = ${workbookId} AND w."centerId" = ${centerId} AND w."deletedAt" IS NULL
    FOR UPDATE OF w`;
  return rows[0] ?? null;
}

/** Z8 (D-Z08 item 1) — a workspace product's cut is the forced PERCENTAGE 0, nothing else. */
export function isWorkspaceCut(cut: { centerShareType: ShareType; centerShareValue: number }): boolean {
  return cut.centerShareType === WORKSPACE_CUT.centerShareType && cut.centerShareValue === WORKSPACE_CUT.centerShareValue;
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

// ── Who may buy (AA8, D-AA8-1) ──────────────────────────────────────────────

/** The rules a product may be given since AA8 (CHECK `Workbook_buyer_rule_current`). */
export const CURRENT_BUYER_RULES = ["ANYONE", "TEACHER_STUDENTS"] as const satisfies readonly WorkbookBuyerRule[];

/** Whether a rule may still be written (CLASS_WARN and CLASS_ONLY are DEPRECATED). */
export function isCurrentBuyerRule(rule: WorkbookBuyerRule): boolean {
  return (CURRENT_BUYER_RULES as readonly WorkbookBuyerRule[]).includes(rule);
}

/**
 * **"Students of this teacher" (TEACHER_STUDENTS, D-AA8-1)** — whether a
 * student of this branch counts as the product's teacher's student here: an
 * ACTIVE enrolment in any class of that teacher at this branch, or a roster
 * row (any status) at any session of that teacher here, at any time — or a
 * roster row at the session the sale is made at (`sessionId`). A walk-in
 * never does. Every read is pinned to `centerId` (rule 1); the product's
 * class plays no part, so the rule needs none.
 */
export async function isTeacherStudent(
  db: Db,
  centerId: string,
  teacherId: string,
  studentProfileId: string,
  sessionId: string | null = null,
): Promise<boolean> {
  const [enrolled, attended, here] = await Promise.all([
    db.enrollment.findFirst({
      where: { centerId, studentProfileId, status: "ACTIVE", classGroup: { centerId, teacherId } },
      select: { id: true },
    }),
    db.sessionAttendee.findFirst({
      where: { centerId, studentProfileId, session: { centerId, teacherId } },
      select: { id: true },
    }),
    sessionId
      ? db.sessionAttendee.findFirst({ where: { centerId, studentProfileId, sessionId }, select: { id: true } })
      : null,
  ]);
  return enrolled !== null || attended !== null || here !== null;
}

/**
 * Of the given students, the ones who are the teacher's here by the same
 * rule as `isTeacherStudent` (without the session part) — two scoped reads,
 * bounded by the ids asked about. The teacher's Sales tab names only these
 * buyers (D-AA8-9).
 */
export async function teacherStudentsAmong(
  db: Db,
  centerId: string,
  teacherId: string,
  studentProfileIds: readonly string[],
): Promise<Set<string>> {
  const ids = [...new Set(studentProfileIds)];
  if (ids.length === 0) return new Set();
  const [enrolled, attended] = await Promise.all([
    db.enrollment.findMany({
      where: { centerId, studentProfileId: { in: ids }, status: "ACTIVE", classGroup: { centerId, teacherId } },
      select: { studentProfileId: true },
      distinct: ["studentProfileId"],
    }),
    db.sessionAttendee.findMany({
      where: { centerId, studentProfileId: { in: ids }, session: { centerId, teacherId } },
      select: { studentProfileId: true },
      distinct: ["studentProfileId"],
    }),
  ]);
  return new Set([...enrolled, ...attended].flatMap((row) => (row.studentProfileId ? [row.studentProfileId] : [])));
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
  | "invalidBuyerRule"
  | "codeNoClass"
  | "workspaceCutFixed"
  | CenterCutError;

export type WorkbookConfigInput = {
  title: string;
  /** Piastres per copy, 1 up to `MAX_PRICE_PIASTRES`. */
  price: number;
  centerShareType: ShareType;
  centerShareValue: number;
  classGroupId: string | null;
  /** Who may buy (ANYONE on create when omitted; unchanged on edit when omitted). AA8: ANYONE or TEACHER_STUDENTS. */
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
 * Creates a workbook or a codes product. Z6 / AA8 (D-AA8-6, T28):
 * `initialCopies` (optional; 0 or none = nothing yet) are received in the
 * same transaction — a RECEIVED movement through `recordStockMovement`, with
 * its own audit row and the price in force. A codes product takes them too
 * ("Quantity received"): since AA8 its stock is a plain quantity.
 *
 * Z7 (D-Z07 item 1): `kind` (WORKBOOK by default) is fixed here for good.
 * AA8 (D-AA8-4): a codes product has no class (`codeNoClass`) — it is never
 * offered at a session. The buyer rule needs no class any more (D-AA8-1).
 */
export async function createWorkbook(
  tx: Tx,
  input: WorkbookConfigInput & {
    centerId: string;
    teacherId: string;
    actorUserId: string;
    initialCopies?: number | null;
    kind?: WorkbookKind;
    now?: Date;
  },
): Promise<{ ok: true; workbookId: string } | { ok: false; error: WorkbookConfigError }> {
  const configError = workbookConfigError(input);
  if (configError) return { ok: false, error: configError };
  const kind: WorkbookKind = input.kind ?? "WORKBOOK";
  if (kind === "CODE" && input.classGroupId) return { ok: false, error: "codeNoClass" };
  const buyerRule = input.buyerRule ?? "ANYONE";
  if (!isCurrentBuyerRule(buyerRule)) return { ok: false, error: "invalidBuyerRule" };
  const initialCopies = input.initialCopies || null;
  if (
    initialCopies !== null &&
    (!Number.isInteger(initialCopies) || initialCopies < 1 || initialCopies > MAX_WORKBOOK_QUANTITY)
  ) {
    return { ok: false, error: "invalidQuantity" };
  }
  // Z8 (D-Z08 item 1): a PERSONAL workspace keeps its owner's own products,
  // at the forced 0 cut — the teacher is the seller, so there is no branch share.
  const center = await tx.center.findFirst({
    where: { id: input.centerId },
    select: { kind: true, organization: { select: { ownerUserId: true } } },
  });
  if (!center) return { ok: false, error: "notFound" };
  if (center.kind === "PERSONAL") {
    if (!isWorkspaceCut(input)) return { ok: false, error: "workspaceCutFixed" };
    if (center.organization.ownerUserId !== input.teacherId) return { ok: false, error: "teacherNotFound" };
  }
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
      kind,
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
      kind: workbook.kind,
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
 * Edits a workbook's title, class, price, cut, buyer rule and active flag.
 * The teacher is fixed at creation (their sales and payments carry it). Only
 * later sales see a new price or cut — every recorded sale keeps its own
 * snapshots. AA8: a codes product takes no class (`codeNoClass`); a change
 * or removal of the class sets "Sell at" back to every session of the class
 * (D-AA8-3) — sessions chosen before keep their links.
 */
export async function updateWorkbook(
  tx: Tx,
  input: WorkbookConfigInput & { centerId: string; workbookId: string; active: boolean; actorUserId: string },
): Promise<{ ok: true } | { ok: false; error: WorkbookConfigError }> {
  const locked = await lockWorkbook(tx, input.centerId, input.workbookId);
  if (!locked) return { ok: false, error: "notFound" };
  const configError = workbookConfigError(input);
  if (configError) return { ok: false, error: configError };
  if (locked.inWorkspace && !isWorkspaceCut(input)) return { ok: false, error: "workspaceCutFixed" };
  if (locked.kind === "CODE" && input.classGroupId) return { ok: false, error: "codeNoClass" };
  if (input.classGroupId && !(await classForTeacher(tx, input.centerId, input.classGroupId, locked.teacherId))) {
    return { ok: false, error: "classNotFound" };
  }
  // A product kept on a DEPRECATED rule (none after the AA8 migration) keeps it until changed.
  const buyerRule = input.buyerRule ?? locked.buyerRule;
  if (input.buyerRule && !isCurrentBuyerRule(input.buyerRule)) return { ok: false, error: "invalidBuyerRule" };
  const sessionsOnly = locked.sessionsOnly && input.classGroupId !== null && input.classGroupId === locked.classGroupId;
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
      sessionsOnly,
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
      ...(locked.sessionsOnly !== sessionsOnly ? { sessionsOnly: locked.sessionsOnly } : {}),
      titleChanged: false,
    },
    after: {
      classGroupId: input.classGroupId,
      price: input.price,
      centerShareType: input.centerShareType,
      centerShareValue: input.centerShareValue,
      active: input.active,
      buyerRule,
      ...(locked.sessionsOnly !== sessionsOnly ? { sessionsOnly } : {}),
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
  | "workspaceCutFixed"
  | "formAlreadyUsed"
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
 *
 * AA8 (D-AA8-5): a codes product moves exactly like a workbook — its cards
 * are a quantity; no code text is written (Z7's `WorkbookCode` is
 * DEPRECATED).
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
    /** Z8 — an assistant's write in a workspace: the teacher it is made for (D-W18). */
    onBehalfOfUserId?: string | null;
    /** UI1: the number of the stock form. Absent for the seed, the gates, and the copies a new workbook starts with. */
    mutationId?: string | null;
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
  const form = input.mutationId
    ? {
        kind: "STOCK" as const,
        centerId: input.centerId,
        mutationId: input.mutationId,
        content: [input.workbookId, input.kind, input.quantity, note, ...(restock ? [restock.price, restock.centerShareType, restock.centerShareValue] : [])],
      }
    : null;
  if (form) {
    const earlier = await beginRecord(tx, form);
    if (earlier === "formAlreadyUsed") return { ok: false, error: "formAlreadyUsed" };
    if (earlier) return { ok: true, ...earlier };
  }

  const workbook = await lockWorkbook(tx, input.centerId, input.workbookId);
  if (!workbook) return { ok: false, error: "notFound" };
  // Z8 (D-Z08 item 1): a workspace product's cut stays the forced 0.
  if (restock && workbook.inWorkspace && !isWorkspaceCut(restock)) return { ok: false, error: "workspaceCutFixed" };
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
      onBehalfOfUserId: input.onBehalfOfUserId ?? null,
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

  const recordedAt = input.now ?? new Date();
  const movement = await tx.workbookStockMovement.create({
    data: {
      centerId: input.centerId,
      workbookId: input.workbookId,
      kind: input.kind,
      quantity: input.quantity,
      note,
      unitPrice: input.kind === "RECEIVED" ? price : null,
      recordedBy: input.actorUserId,
      recordedAt,
    },
  });

  // Out of stock at 0; copies in make it active again (D-Z06 item 3).
  const activeAfter = input.kind === "RECEIVED" ? true : onHandAfter > 0 ? workbook.active : false;
  const activeChanged =
    activeAfter !== workbook.active && (await setActiveUnderLock(tx, input.centerId, workbook.id, activeAfter));
  await writeAuditRow(tx, {
    centerId: input.centerId,
    actorUserId: input.actorUserId,
    onBehalfOfUserId: input.onBehalfOfUserId ?? null,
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
  if (form) await storeRecord(tx, form, input.actorUserId, { movementId: movement.id, onHand: onHandAfter, active: activeAfter });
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
  | "formAlreadyUsed";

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
 * `notEnoughStock` with its 0 — the desk's "out of stock" path. A sale that
 * leaves 0 on hand makes the workbook inactive.
 *
 * AA8 (D-AA8-1): who may buy — TEACHER_STUDENTS refuses a walk-in and any
 * student who is not the teacher's here (`isTeacherStudent`, with the sale's
 * session as "this session's roster") with `notForThisBuyer`; there is no
 * "Sell anyway" any more. A codes product's sale is a quantity like a
 * workbook's (D-AA8-5): no code is taken or returned.
 *
 * **One form, one sale (docs/10 §5.7).** With a `mutationId` — every Server
 * Action passes the form's — the same form sent again answers with the sale it
 * already recorded, before any check above, and writes nothing.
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
    /** Z8 — an assistant's sale in a workspace: the teacher it is made for (D-W18). */
    onBehalfOfUserId?: string | null;
    /** The number of the form this sale comes from. Absent for the seed, the gates, and a sale `sellSessionWorkbooksOrThrow` numbers itself. */
    mutationId?: string | null;
    now?: Date;
  },
): Promise<{ ok: true; sale: WorkbookSale } | { ok: false; error: SellWorkbookError; onHand?: number }> {
  if (!Number.isInteger(input.quantity) || input.quantity < 1 || input.quantity > MAX_WORKBOOK_QUANTITY) {
    return { ok: false, error: "invalidQuantity" };
  }
  const form: SaleForm | null = input.mutationId
    ? {
        centerId: input.centerId,
        mutationId: input.mutationId,
        sessionId: input.sessionId ?? null,
        paymentMethodId: input.paymentMethodId,
        buyer: input.buyer,
        purchases: [input],
      }
    : null;
  if (form) {
    const earlier = await beginSale(tx, form);
    if (earlier === "formAlreadyUsed") return { ok: false, error: "formAlreadyUsed" };
    if (earlier) return { ok: true, sale: earlier.sales[0] };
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

  // Who may buy (D-AA8-1). Any rule but ANYONE is the teacher's-students rule:
  // a DEPRECATED class rule left on a row (none after the migration) is read as it.
  if (workbook.buyerRule !== "ANYONE") {
    const allowed =
      studentProfileId !== null &&
      (await isTeacherStudent(tx, input.centerId, workbook.teacherId, studentProfileId, input.sessionId ?? null));
    if (!allowed) return { ok: false, error: "notForThisBuyer" };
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
    onBehalfOfUserId: input.onBehalfOfUserId ?? null,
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
  if (form) await recordSale(tx, form, input.actorUserId, { sales: [sale], outOfStock: [] });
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
 *
 * AA8 (D-AA8-5): a codes product's sale is voided like a workbook's — its
 * cards go back on hand (a card that was used is written off afterwards
 * with an ADJUSTMENT, like a damaged copy). The `WorkbookCode` rows an old
 * sale holds are left as they are.
 */
export async function voidWorkbookSale(
  tx: Tx,
  input: {
    centerId: string;
    saleId: string;
    reason: string;
    actorUserId: string;
    /** Z8 — an assistant's void in a workspace: the teacher it is made for (D-W18). */
    onBehalfOfUserId?: string | null;
    now?: Date;
  },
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
  const reactivated = !locked.active && onHandBefore === 0 && (await setActiveUnderLock(tx, input.centerId, locked.id, true));
  await writeAuditRow(tx, {
    centerId: input.centerId,
    actorUserId: input.actorUserId,
    onBehalfOfUserId: input.onBehalfOfUserId ?? null,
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
    after: {
      voided: true,
      ...(reactivated ? { activeAfter: true } : {}),
    },
  });
  return { ok: true, workbookId: sale.workbookId };
}

// ── Paying the teacher ──────────────────────────────────────────────────────

export type PayWorkbookTeacherError = "notFound" | "invalidAmount" | "payoutExceedsOwed" | "nothingOwed" | "workspaceNotSettled" | "formAlreadyUsed" | "invalidMethod";

/**
 * The branch pays the teacher for one workbook: an ADVANCE (any positive
 * amount — before copies sell, or beyond what is owed) or a PAYOUT (for
 * copies sold, at most what is owed right now; anything paid ahead is an
 * advance, so the two words keep their meaning). Read under the workbook's
 * lock, so two payouts cannot both take the same owed amount.
 *
 * Z8 (D-Z08 item 1): never in a PERSONAL workspace (`workspaceNotSettled`,
 * before anything is written) — the teacher sold their own goods, so there
 * is nobody to pay (CLAUDE.md rule 15's reasoning). A trigger refuses it too.
 *
 * UI1 (docs/05 entry 82): one form, one payment. This payment has no void, so
 * the same form sent again (`mutationId`) answers with the payment it recorded.
 */
export async function payWorkbookTeacher(
  tx: Tx,
  input: {
    centerId: string;
    workbookId: string;
    kind: WorkbookTeacherPaymentKind;
    amount: number;
    note: string | null;
    /** BUG1 (D-BUG1-1): how it was paid. The form always sends one; absent (an older gate fixture) = "Not recorded". */
    paymentMethodId?: string | null;
    actorUserId: string;
    /** The number of the Pay teacher form. Absent for the seed and the gates. */
    mutationId?: string | null;
    now?: Date;
  },
): Promise<{ ok: true; paymentId: string; position: number } | { ok: false; error: PayWorkbookTeacherError; owed?: number }> {
  if (!Number.isInteger(input.amount) || input.amount < 1 || input.amount > MAX_PIASTRES) {
    return { ok: false, error: "invalidAmount" };
  }
  const note = input.note?.trim() || null;
  const form = input.mutationId
    ? { kind: "TEACHER_PAYMENT" as const, centerId: input.centerId, mutationId: input.mutationId, content: [input.workbookId, input.kind, input.amount, note, input.paymentMethodId ?? null] }
    : null;
  if (form) {
    const earlier = await beginRecord(tx, form);
    if (earlier === "formAlreadyUsed") return { ok: false, error: "formAlreadyUsed" };
    // The payment as it stands; the position is today's, read now and never stored with the number.
    if (earlier) return { ok: true, paymentId: earlier.paymentId, position: await positionUnderLock(tx, input.centerId, input.workbookId) };
  }
  const workbook = await lockWorkbook(tx, input.centerId, input.workbookId);
  if (!workbook) return { ok: false, error: "notFound" };
  if (workbook.inWorkspace) return { ok: false, error: "workspaceNotSettled" };
  const positionBefore = await positionUnderLock(tx, input.centerId, input.workbookId);
  if (input.kind === "PAYOUT") {
    if (positionBefore <= 0) return { ok: false, error: "nothingOwed", owed: 0 };
    if (input.amount > positionBefore) return { ok: false, error: "payoutExceedsOwed", owed: positionBefore };
  }
  const positionAfter = positionBefore - input.amount;
  const method = input.paymentMethodId ? await frozenMethod(tx, input.centerId, input.paymentMethodId) : null;
  if (input.paymentMethodId && !method) return { ok: false, error: "invalidMethod" };

  const payment = await tx.workbookTeacherPayment.create({
    data: {
      centerId: input.centerId,
      workbookId: input.workbookId,
      teacherId: workbook.teacherId,
      kind: input.kind,
      amount: input.amount,
      note,
      ...method,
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
  if (form) await storeRecord(tx, form, input.actorUserId, { paymentId: payment.id });
  return { ok: true, paymentId: payment.id, position: positionAfter };
}

// ── Deleting (Z6, D-Z06 item 6) ─────────────────────────────────────────────

export type DeleteWorkbookError = "notFound" | "copiesOnHand" | "notSettled";

/**
 * Whether a workbook may be deleted right now: nothing on hand (sold out, or
 * the rest returned to the teacher) and the teacher's position exactly 0
 * (settled — neither owed nor paid ahead). The page offers Delete on this;
 * `deleteWorkbook` re-checks it under the lock.
 *
 * Z8 (D-Z08 item 1): in a PERSONAL workspace the teacher is the seller, so
 * the position always reads as settled (`inWorkspace`) — only the copies on
 * hand block a delete.
 */
export function deleteBlocker(
  figures: Pick<WorkbookFigures, "onHand" | "position">,
  options: { inWorkspace?: boolean } = {},
): DeleteWorkbookError | null {
  if (figures.onHand !== 0) return "copiesOnHand";
  if (!options.inWorkspace && figures.position !== 0) return "notSettled";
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
  const blocker = deleteBlocker({ onHand, position }, { inWorkspace: workbook.inWorkspace });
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

// ── The old codes' history (Z7; DEPRECATED at AA8, D-AA8-5) ─────────────────
//
// `WorkbookCode` has no writer since AA8 and nothing shows a code. The one
// read left labels the ADJUSTMENT movements a Z7 "This code was already used"
// void wrote, so an old product's stock history still says what they were.
// It reads ids only, never a code.

/**
 * Of the given stock movements of a codes product, the ADJUSTMENTs a Z7 void
 * wrote for codes already used (their codes still name the voided sale).
 */
export async function usedCodeWriteOffs(
  db: Db,
  centerId: string,
  workbookId: string,
  movementIds: readonly string[],
): Promise<Set<string>> {
  if (movementIds.length === 0) return new Set();
  const rows = await db.workbookCode.findMany({
    where: { centerId, workbookId, saleId: { not: null }, outMovementId: { in: [...movementIds] } },
    select: { outMovementId: true },
    distinct: ["outMovementId"],
  });
  return new Set(rows.flatMap((row) => (row.outMovementId ? [row.outMovementId] : [])));
}
