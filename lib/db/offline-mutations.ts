import { createHash } from "node:crypto";

import type { OfflineMutationKind, Prisma, PrismaClient, WorkbookSale } from "@prisma/client";

// Relative imports on purpose — `npm run check:workbooks` exercises this
// module directly, outside the Next.js runtime (the lib/db/payments.ts rule).
import { scopedData, scopedWhere } from "./tenant-scope.ts";
import type { WorkbookBuyer } from "./workbooks.ts";

/**
 * **One form, one write** (docs/10 §5.2, §5.7) — the one reader and writer of
 * `OfflineMutation`. A form carries a number the browser made when it opened.
 * The writer that serves it:
 *
 * 1. takes the number's lock (`beginSale`, or `beginRecord` for Pay teacher,
 *    stock and expenses since UI1), so the same form sent twice at the
 *    same moment waits for the first one to finish;
 * 2. finds the earlier result, if there is one, **before** any other check —
 *    the retry of a sale that took the last copy is that sale, not "out of
 *    stock" — or writes, and stores the number on the **same transaction**.
 *
 * A refusal stores nothing: the form can be corrected and sent again. A number
 * that comes back with other content, or from another centre, is
 * `formAlreadyUsed`, with no detail about what it recorded.
 *
 * Nothing here computes or changes money: the earlier result is the rows as
 * they stand (a sale voided since is still that form's sale, and is not sold
 * again). The offline desk (OF3) takes this module over; the kinds, columns
 * and states it needs are added to it.
 */

type Db = PrismaClient | Prisma.TransactionClient;
type Tx = Prisma.TransactionClient;

type MutationKey = { id: string; centerId: string; kind: OfflineMutationKind; fingerprint: string };

type EarlierMutation = { state: "none" } | { state: "conflict" } | { state: "recorded"; result: Prisma.JsonValue };

/** Until the transaction ends: whoever holds the number decides, everyone else waits and then reads. */
export async function lockMutation(tx: Tx, id: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`offline-mutation:${id}`}, 0))`;
}

async function findMutation(db: Db, key: MutationKey): Promise<EarlierMutation> {
  // The number alone, not scoped, on purpose: one used at another centre must
  // answer "conflict", never "new". Nothing of that row leaves this function.
  const row = await db.offlineMutation.findUnique({
    where: { id: key.id },
    select: { centerId: true, kind: true, fingerprint: true, result: true },
  });
  if (!row) return { state: "none" };
  if (row.centerId !== key.centerId || row.kind !== key.kind || row.fingerprint !== key.fingerprint) return { state: "conflict" };
  return { state: "recorded", result: row.result };
}

const fingerprintOf = (content: unknown[]) => createHash("sha256").update(JSON.stringify(content)).digest("hex");

// ── Pay teacher, stock, expenses (UI1, docs/05 entry 82) ─────────────────────

/**
 * What one of these forms asks for. `content` is everything typed in it, in a
 * fixed order: it is hashed, so a note is part of what was asked and is never
 * stored here.
 */
export type RecordForm = {
  centerId: string;
  mutationId: string;
  kind: "TEACHER_PAYMENT" | "STOCK" | "EXPENSE";
  content: (string | number | null)[];
};

/** `OfflineMutation.result` of each kind — ids and counts only, never an amount. */
type RecordResults = {
  TEACHER_PAYMENT: { paymentId: string };
  STOCK: { movementId: string; onHand: number; active: boolean };
  EXPENSE: { expenseId: string };
};

const recordKey = (form: RecordForm): MutationKey => ({
  id: form.mutationId,
  centerId: form.centerId,
  kind: form.kind,
  fingerprint: fingerprintOf(form.content),
});

/** What this form already recorded, `null` for nothing yet, or `formAlreadyUsed`. Reads only. */
export async function earlierRecord<K extends RecordForm["kind"]>(db: Db, form: RecordForm & { kind: K }): Promise<RecordResults[K] | "formAlreadyUsed" | null> {
  const found = await findMutation(db, recordKey(form));
  if (found.state === "none") return null;
  if (found.state === "conflict") return "formAlreadyUsed";
  return found.result as RecordResults[K];
}

/** The first step of the write: takes the form's number, then answers as `earlierRecord`. */
export async function beginRecord<K extends RecordForm["kind"]>(tx: Tx, form: RecordForm & { kind: K }): Promise<RecordResults[K] | "formAlreadyUsed" | null> {
  await lockMutation(tx, form.mutationId);
  return earlierRecord(tx, form);
}

/** The last step: the number and its result, on the write's own transaction. */
export async function storeRecord<K extends RecordForm["kind"]>(tx: Tx, form: RecordForm & { kind: K }, actorUserId: string, result: RecordResults[K]): Promise<void> {
  const { id, kind, fingerprint } = recordKey(form);
  await tx.offlineMutation.create({ data: scopedData(form.centerId, { id, kind, fingerprint, actorUserId, result }) });
}

// ── Workbook sales ───────────────────────────────────────────────────────────

/** What one form asks to sell. Everything here is in its fingerprint. */
export type SaleForm = {
  centerId: string;
  /** The number the form carries. */
  mutationId: string;
  sessionId: string | null;
  paymentMethodId: string | null;
  buyer: WorkbookBuyer;
  purchases: readonly { workbookId: string; quantity: number; expectedUnitPrice?: number }[];
};

/** What it recorded: the sales, and the ticked workbooks that had run out. */
export type RecordedSales = {
  sales: WorkbookSale[];
  outOfStock: { workbookId: string; onHand: number }[];
};

/** `OfflineMutation.result` of a SALE — ids and counts only. */
type SaleResult = { saleIds: string[]; outOfStock: RecordedSales["outOfStock"] };

function saleKey(form: SaleForm): MutationKey {
  const buyer = form.buyer.kind === "student" ? ["student", form.buyer.studentProfileId] : ["walkIn", form.buyer.name?.trim() || null];
  const purchases = form.purchases
    .map((row) => [row.workbookId, row.quantity, row.expectedUnitPrice ?? null] as const)
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  // Hashed: the buyer's typed name is part of what was asked, and is never stored here.
  return {
    id: form.mutationId,
    centerId: form.centerId,
    kind: "SALE",
    fingerprint: fingerprintOf([form.sessionId, form.paymentMethodId, buyer, purchases]),
  };
}

/**
 * What this form already recorded: its sales, `null` when it recorded none, or
 * `formAlreadyUsed` when its number belongs to other content. Reads only.
 */
export async function earlierSales(db: Db, form: SaleForm): Promise<RecordedSales | "formAlreadyUsed" | null> {
  const found = await findMutation(db, saleKey(form));
  if (found.state === "none") return null;
  if (found.state === "conflict") return "formAlreadyUsed";
  const { saleIds, outOfStock } = found.result as unknown as SaleResult;
  const rows = await db.workbookSale.findMany({ where: scopedWhere(form.centerId, { id: { in: saleIds } }) });
  const byId = new Map(rows.map((row) => [row.id, row]));
  return { sales: saleIds.flatMap((id) => byId.get(id) ?? []), outOfStock };
}

/** The first step of a sale: takes the form's number, then answers as `earlierSales`. */
export async function beginSale(tx: Tx, form: SaleForm): Promise<RecordedSales | "formAlreadyUsed" | null> {
  await lockMutation(tx, form.mutationId);
  return earlierSales(tx, form);
}

/** The last step: the number and its result, on the sales' own transaction. */
export async function recordSale(tx: Tx, form: SaleForm, actorUserId: string, recorded: RecordedSales): Promise<void> {
  const { id, kind, fingerprint } = saleKey(form);
  const result: SaleResult = { saleIds: recorded.sales.map((sale) => sale.id), outOfStock: recorded.outOfStock };
  await tx.offlineMutation.create({ data: scopedData(form.centerId, { id, kind, fingerprint, actorUserId, result }) });
}
