import type { MethodCorrection, Payment, Prisma, PrismaClient } from "@prisma/client";

// Relative imports on purpose — the money gates run this module outside the
// Next.js runtime (the lib/db/payments.ts rule).
import {
  METHOD_REASON_MAX,
  MONEY_ROW_ENTITY,
  rowMethod,
  singleMethod,
  type CurrentMethodPart,
  type MethodCorrectionView,
  type MoneyRowKind,
  type RowMethod,
} from "../method-correction.ts";
import type { PaidWithInput } from "../money.ts";
import { FAST_NAME_SELECT, whoName } from "../fast-name.ts";
import { localPersonName, type PersonNameValues } from "../person-name.ts";
import { writeAuditRow } from "./audit-row.ts";
import { lockMutation } from "./offline-mutations.ts";
import { frozenMethod, frozenParts, type FrozenPart, type PaidWithError } from "./payment-methods.ts";
import { actorNames } from "./payments.ts";
import { scopedData, scopedWhere } from "./tenant-scope.ts";

/**
 * **Correcting a wrong payment method (BUG1B, D-BUG1B)** — the only writer of
 * `MethodCorrection`, and the only place a recorded method changes.
 *
 * - **One answer to "what is this row's method now": the row itself.** Its own
 *   method columns, or a settlement's `SettlementPart` rows. Every list, slip,
 *   sum and export already reads them, so none of them can disagree. What the
 *   row said before is kept, for good, in its corrections.
 * - **Only the method.** Not one amount, share, discount, date, claim or status
 *   is written here, and the database refuses it if it were.
 * - A correction is allowed on a closed session and on a PAID settlement. A
 *   voided row, and a settlement that is not PAID, are refused.
 * - The row is locked first. The form says how many corrections it saw
 *   (`seen`); if there is one more by now, the person is told and sees the
 *   method it has (`changedMeanwhile`). The same form sent twice finds the
 *   correction it made (`already`).
 * - Audited on the same transaction as `payment.method.correct`: ids and
 *   amounts. The reason and the methods' names stay on the correction (D-20).
 */

type Db = PrismaClient | Prisma.TransactionClient;
type Tx = Prisma.TransactionClient;

const TARGET: Record<MoneyRowKind, TargetColumn> = {
  payment: "paymentId",
  workbookSale: "workbookSaleId",
  settlement: "settlementId",
  refund: "refundId",
  expense: "expenseId",
  workbookTeacherPayment: "workbookTeacherPaymentId",
};
type TargetColumn = "paymentId" | "workbookSaleId" | "settlementId" | "refundId" | "expenseId" | "workbookTeacherPaymentId";
const TARGET_COLUMNS = Object.values(TARGET);

export type MoneyRow = {
  /** Piastres, exact, and never changed here. */
  total: number;
  voided: boolean;
  /** Money that has moved: false only for a settlement not PAID yet. */
  recorded: boolean;
  sessionId: string | null;
  parts: CurrentMethodPart[];
};

/**
 * One recorded amount of this branch, or null. `visibleFrom` is the branch's
 * data-visibility floor (rule 9): an older row is not found, as on its screen.
 * A settlement and a teacher's workbook payment are outside the window there,
 * and here.
 */
export async function moneyRow(
  db: Db,
  centerId: string,
  kind: MoneyRowKind,
  id: string,
  visibleFrom: Date | null,
): Promise<MoneyRow | null> {
  const method = { amount: true, paymentMethodId: true, methodLabelSnapshot: true } as const;
  const since = visibleFrom ? { gte: visibleFrom } : undefined;
  const single = (
    row: { amount: number; paymentMethodId: string | null; methodLabelSnapshot: string | null } | null,
    more: { voided?: boolean; sessionId?: string | null } = {},
  ): MoneyRow | null =>
    row && {
      total: row.amount,
      voided: more.voided ?? false,
      recorded: true,
      sessionId: more.sessionId ?? null,
      parts:
        row.paymentMethodId !== null && row.methodLabelSnapshot !== null
          ? [{ paymentMethodId: row.paymentMethodId, methodLabelSnapshot: row.methodLabelSnapshot, amount: row.amount }]
          : [],
    };
  switch (kind) {
    case "payment": {
      const row = await db.payment.findFirst({
        where: scopedWhere(centerId, { id, ...(since ? { session: { date: since } } : {}) }),
        select: { ...method, voided: true, sessionId: true },
      });
      return single(row, row ?? {});
    }
    case "workbookSale": {
      const row = await db.workbookSale.findFirst({
        where: scopedWhere(centerId, { id, soldAt: since }),
        select: { ...method, voided: true, sessionId: true },
      });
      return single(row, row ?? {});
    }
    case "refund": {
      const row = await db.refund.findFirst({
        where: scopedWhere(centerId, { id, refundedAt: since }),
        select: { ...method, payment: { select: { sessionId: true } } },
      });
      return single(row, { sessionId: row?.payment.sessionId });
    }
    case "expense": {
      const row = await db.expense.findFirst({
        where: scopedWhere(centerId, { id, date: since }),
        select: { ...method, voided: true },
      });
      return single(row, { voided: row?.voided });
    }
    case "workbookTeacherPayment":
      return single(await db.workbookTeacherPayment.findFirst({ where: scopedWhere(centerId, { id }), select: method }));
    case "settlement": {
      const row = await db.settlement.findFirst({
        where: scopedWhere(centerId, { id }),
        select: {
          totalAmount: true,
          status: true,
          sessionId: true,
          parts: { select: method, orderBy: { position: "asc" } },
        },
      });
      return (
        row && { total: row.totalAmount, voided: false, recorded: row.status === "PAID", sessionId: row.sessionId, parts: row.parts }
      );
    }
  }
}

/** Until the transaction ends, nobody else voids, refunds or corrects this row. */
async function lockMoneyRow(tx: Tx, centerId: string, kind: MoneyRowKind, id: string): Promise<void> {
  switch (kind) {
    case "payment":
      await tx.$queryRaw`SELECT 1 FROM "Payment" WHERE "id" = ${id} AND "centerId" = ${centerId} FOR UPDATE`;
      return;
    case "workbookSale":
      await tx.$queryRaw`SELECT 1 FROM "WorkbookSale" WHERE "id" = ${id} AND "centerId" = ${centerId} FOR UPDATE`;
      return;
    case "settlement":
      await tx.$queryRaw`SELECT 1 FROM "Settlement" WHERE "id" = ${id} AND "centerId" = ${centerId} FOR UPDATE`;
      return;
    case "refund":
      await tx.$queryRaw`SELECT 1 FROM "Refund" WHERE "id" = ${id} AND "centerId" = ${centerId} FOR UPDATE`;
      return;
    case "expense":
      await tx.$queryRaw`SELECT 1 FROM "Expense" WHERE "id" = ${id} AND "centerId" = ${centerId} FOR UPDATE`;
      return;
    case "workbookTeacherPayment":
      await tx.$queryRaw`SELECT 1 FROM "WorkbookTeacherPayment" WHERE "id" = ${id} AND "centerId" = ${centerId} FOR UPDATE`;
  }
}

/** Writes one correction and puts its method on the row. The database copies the old side itself. */
async function applyCorrection(
  tx: Tx,
  row: { centerId: string; kind: MoneyRowKind; id: string },
  correction: { number: number; reason: string; correctedBy: string; correctedAt?: Date; formId: string | null },
  parts: readonly FrozenPart[],
): Promise<MethodCorrection> {
  const { centerId, kind, id } = row;
  const written = await tx.methodCorrection.create({ data: scopedData(centerId, { ...correction, [TARGET[kind]]: id }) });
  await tx.methodCorrectionPart.createMany({
    data: parts.map((part, position) => scopedData(centerId, { ...part, position, correctionId: written.id, side: "NEW" as const })),
  });
  if (kind === "settlement") {
    await tx.settlementPart.deleteMany({ where: scopedWhere(centerId, { settlementId: id }) });
    await tx.settlementPart.createMany({ data: parts.map((part, position) => scopedData(centerId, { ...part, position, settlementId: id })) });
    return written;
  }
  const { paymentMethodId, methodLabelSnapshot } = parts[0];
  const change = { where: scopedWhere(centerId, { id }), data: { paymentMethodId, methodLabelSnapshot } };
  const { count } =
    kind === "payment"
      ? await tx.payment.updateMany(change)
      : kind === "workbookSale"
        ? await tx.workbookSale.updateMany(change)
        : kind === "refund"
          ? await tx.refund.updateMany(change)
          : kind === "expense"
            ? await tx.expense.updateMany(change)
            : await tx.workbookTeacherPayment.updateMany(change);
  if (count !== 1) throw new Error(`correctPaymentMethod: ${kind} ${id} was not written (${count}).`);
  return written;
}

const sameParts = (
  a: readonly { paymentMethodId: string; amount: number }[],
  b: readonly { paymentMethodId: string; amount: number }[],
): boolean =>
  a.length === b.length && a.every((part) => b.some((other) => other.paymentMethodId === part.paymentMethodId && other.amount === part.amount));

export type MethodCorrectionInput = {
  centerId: string;
  kind: MoneyRowKind;
  id: string;
  /** How many corrections the person saw on the row (0: none). */
  seen: number;
  /** One method for all of it; only a teacher's pay for sessions may be split. */
  paidWith: readonly PaidWithInput[];
  reason: string;
  /** The form's own number (`MutationIdField`). */
  formId: string;
  actorUserId: string;
  /** D-W18: the teacher, when an assistant corrects in a private workspace. */
  onBehalfOfUserId?: string | null;
  visibleFrom: Date | null;
};

export type MethodCorrectionError =
  | "notFound"
  | "voided"
  | "notPaid"
  | "changedMeanwhile"
  | "sameMethod"
  | "reasonRequired"
  | "formAlreadyUsed"
  | PaidWithError;

export type MethodCorrectionResult =
  | { ok: true; correction: MethodCorrection; sessionId: string | null; already: boolean }
  | { ok: false; error: MethodCorrectionError; now?: CurrentMethodPart[] };

/** Corrects one row. The caller has checked who may (`mayCorrectMethod`, or the workspace's own gate). */
export async function correctPaymentMethod(tx: Tx, input: MethodCorrectionInput): Promise<MethodCorrectionResult> {
  const { centerId, kind, id, formId, actorUserId } = input;
  const reason = input.reason.trim();
  if (reason.length === 0 || reason.length > METHOD_REASON_MAX) return { ok: false, error: "reasonRequired" };

  // The form first: sent twice at one moment, the second waits here and finds the first.
  await lockMutation(tx, formId);
  await lockMoneyRow(tx, centerId, kind, id);
  const row = await moneyRow(tx, centerId, kind, id, input.visibleFrom);
  if (!row) return { ok: false, error: "notFound" };

  // The number alone, not scoped, on purpose: one used anywhere else answers
  // "already used", and nothing of that row leaves this function.
  const earlier = await tx.methodCorrection.findUnique({
    where: { formId },
    include: { parts: { where: { side: "NEW" }, orderBy: { position: "asc" } } },
  });
  if (earlier) {
    const asked = input.paidWith.map((part) => ({
      paymentMethodId: part.paymentMethodId,
      amount: input.paidWith.length === 1 ? row.total : (part.amount ?? -1),
    }));
    const { parts, ...correction } = earlier;
    return earlier.centerId === centerId && earlier[TARGET[kind]] === id && earlier.reason === reason && sameParts(asked, parts)
      ? { ok: true, correction, sessionId: row.sessionId, already: true }
      : { ok: false, error: "formAlreadyUsed" };
  }

  if (row.voided) return { ok: false, error: "voided" };
  if (!row.recorded) return { ok: false, error: "notPaid" };
  const last = await tx.methodCorrection.findFirst({
    where: scopedWhere(centerId, { [TARGET[kind]]: id }),
    orderBy: { number: "desc" },
    select: { number: true },
  });
  const made = last?.number ?? 0;
  if (made !== input.seen) return { ok: false, error: "changedMeanwhile", now: row.parts };

  let parts: FrozenPart[];
  if (kind === "settlement") {
    const split = await frozenParts(tx, centerId, input.paidWith, row.total);
    if (!split.ok) return split;
    parts = split.parts;
  } else {
    const [only, ...others] = input.paidWith;
    if (!only || others.length > 0) return { ok: false, error: "invalidParts" };
    if (only.amount !== null && only.amount !== row.total) return { ok: false, error: "partsMismatch" };
    const method = await frozenMethod(tx, centerId, only.paymentMethodId);
    if (!method) return { ok: false, error: "invalidMethod" };
    parts = [{ ...method, amount: row.total }];
  }
  if (sameParts(parts, row.parts)) return { ok: false, error: "sameMethod" };

  const correction = await applyCorrection(tx, { centerId, kind, id }, { number: made + 1, reason, correctedBy: actorUserId, formId }, parts);
  const ids = (list: readonly { paymentMethodId: string; amount: number }[]) =>
    list.map(({ paymentMethodId, amount }) => ({ paymentMethodId, amount }));
  await writeAuditRow(tx, {
    centerId,
    actorUserId,
    onBehalfOfUserId: input.onBehalfOfUserId ?? null,
    action: "payment.method.correct",
    entityType: MONEY_ROW_ENTITY[kind],
    entityId: id,
    before: { parts: ids(row.parts) },
    after: { correctionId: correction.id, number: correction.number, amount: row.total, parts: ids(parts), sessionId: row.sessionId },
  });
  return { ok: true, correction, sessionId: row.sessionId, already: false };
}

// ── A payment recorded again under a new cut (AA6) ─────────────────────────

/** How a payment was first recorded: its method before any correction. */
export async function firstMethod(db: Db, payment: Payment): Promise<{ paymentMethodId: string; methodLabelSnapshot: string }> {
  const first = await db.methodCorrectionPart.findFirst({
    where: scopedWhere(payment.centerId, { side: "OLD" as const, correction: { paymentId: payment.id, number: 1 } }),
    select: { paymentMethodId: true, methodLabelSnapshot: true },
  });
  return first ?? { paymentMethodId: payment.paymentMethodId, methodLabelSnapshot: payment.methodLabelSnapshot };
}

/**
 * D-BUG1B-7 — a session's new cut voids a payment and records it again
 * (`changeSessionHours`). The new row takes the old one's corrections with it,
 * as they were made: who, when and why. It says "Corrected" as before, and the
 * voided row keeps its own copy.
 */
export async function carryCorrections(tx: Tx, centerId: string, fromPaymentId: string, toPaymentId: string): Promise<void> {
  const made = await tx.methodCorrection.findMany({
    where: scopedWhere(centerId, { paymentId: fromPaymentId }),
    orderBy: { number: "asc" },
    include: { parts: { where: { side: "NEW" } } },
  });
  for (const { number, reason, correctedBy, correctedAt, parts } of made) {
    await applyCorrection(
      tx,
      { centerId, kind: "payment", id: toPaymentId },
      { number, reason, correctedBy, correctedAt, formId: null },
      parts.map(({ paymentMethodId, methodLabelSnapshot, amount }) => ({ paymentMethodId, methodLabelSnapshot, amount })),
    );
  }
}

// ── Reading ────────────────────────────────────────────────────────────────

const VIEW_SELECT = {
  id: true,
  correctedBy: true,
  correctedAt: true,
  reason: true,
  parts: { select: { side: true, methodLabelSnapshot: true, amount: true }, orderBy: { position: "asc" } },
} satisfies Prisma.MethodCorrectionSelect;
type ViewRow = Prisma.MethodCorrectionGetPayload<{ select: typeof VIEW_SELECT }>;

async function views(db: Db, centerId: string, rows: readonly ViewRow[]): Promise<Map<string, MethodCorrectionView>> {
  const people = await actorNames(db, centerId, [...new Set(rows.map((row) => row.correctedBy))]);
  const side = (row: ViewRow, which: "OLD" | "NEW") =>
    row.parts.filter((part) => part.side === which).map(({ methodLabelSnapshot, amount }) => ({ methodLabelSnapshot, amount }));
  return new Map(
    rows.map((row) => [
      row.id,
      {
        id: row.id,
        from: side(row, "OLD"),
        to: side(row, "NEW"),
        by: people.get(row.correctedBy) ?? null,
        at: row.correctedAt.toISOString(),
        reason: row.reason,
      },
    ]),
  );
}

/** The corrections of each of these rows, oldest first. A row with none is not in the map. */
export async function methodCorrectionsOf(
  db: Db,
  centerId: string,
  kind: MoneyRowKind,
  ids: readonly string[],
): Promise<Map<string, MethodCorrectionView[]>> {
  const found = new Map<string, MethodCorrectionView[]>();
  if (ids.length === 0) return found;
  const column = TARGET[kind];
  const rows = await db.methodCorrection.findMany({
    where: scopedWhere(centerId, { [column]: { in: [...new Set(ids)] } }),
    orderBy: { number: "asc" },
    select: { ...VIEW_SELECT, ...TARGET_SELECT },
  });
  if (rows.length === 0) return found;
  const shown = await views(db, centerId, rows);
  for (const row of rows) {
    const target = row[column]!;
    found.set(target, [...(found.get(target) ?? []), shown.get(row.id)!]);
  }
  return found;
}

const TARGET_SELECT = Object.fromEntries(TARGET_COLUMNS.map((column) => [column, true])) as Record<TargetColumn, true>;

/** These corrections by id, as staff see them (the Analytics list). */
export async function methodCorrectionViews(db: Db, centerId: string, ids: readonly string[]): Promise<Map<string, MethodCorrectionView>> {
  if (ids.length === 0) return new Map();
  return views(db, centerId, await db.methodCorrection.findMany({ where: scopedWhere(centerId, { id: { in: [...ids] } }), select: VIEW_SELECT }));
}

/** These rows' methods as their screen shows them, one read for all. `may`: this person may correct that kind of money. */
export async function rowMethodsOf(
  db: Db,
  centerId: string,
  kind: MoneyRowKind,
  rows: readonly { id: string; total: number; parts: CurrentMethodPart[]; voided?: boolean }[],
  may: boolean,
): Promise<Map<string, RowMethod>> {
  const corrections = await methodCorrectionsOf(db, centerId, kind, rows.map((row) => row.id));
  return new Map(
    rows.map(({ id, total, parts, voided }) => [id, rowMethod({ kind, id, total, parts }, corrections.get(id), may && !voided)]),
  );
}

/** `rowMethodsOf` for the sales a session lists. */
export function sessionSaleMethods(
  db: Db,
  centerId: string,
  sales: readonly { saleId: string; amount: number; paymentMethodId: string; methodLabel: string; voided: boolean }[],
  may: boolean,
): Promise<Map<string, RowMethod>> {
  return rowMethodsOf(
    db,
    centerId,
    "workbookSale",
    sales.map((sale) => ({
      id: sale.saleId,
      total: sale.amount,
      parts: singleMethod({ amount: sale.amount, paymentMethodId: sale.paymentMethodId, methodLabelSnapshot: sale.methodLabel }),
      voided: sale.voided,
    })),
    may,
  );
}

/** Whose money a row is: a student, a fast name (ADD8) or a teacher, a walk-in's typed name, or an expense's category. */
export type MoneySubject = {
  person: PersonNameValues | null;
  text: string | null;
  category: { name: string; nameEn: string | null; nameAr: string | null } | null;
};

const PERSON = { firstName: true, lastName: true, firstNameAr: true, lastNameAr: true } as const;
const STUDENT = { select: { ...PERSON, user: { select: PERSON } } } as const;

export async function moneySubjects(
  db: Db,
  centerId: string,
  rows: readonly { kind: MoneyRowKind; rowId: string }[],
): Promise<Map<string, MoneySubject>> {
  const where = (kind: MoneyRowKind) => scopedWhere(centerId, { id: { in: rows.filter((row) => row.kind === kind).map((row) => row.rowId) } });
  const none = <T>(kind: MoneyRowKind, read: () => Promise<T[]>) => (rows.some((row) => row.kind === kind) ? read() : Promise.resolve([]));
  const [payments, refunds, sales, settlements, payouts, expenses] = await Promise.all([
    none("payment", () => db.payment.findMany({ where: where("payment"), select: { id: true, studentProfile: STUDENT, fastName: FAST_NAME_SELECT } })),
    none("refund", () =>
      db.refund.findMany({ where: where("refund"), select: { id: true, payment: { select: { studentProfile: STUDENT, fastName: FAST_NAME_SELECT } } } }),
    ),
    none("workbookSale", () => db.workbookSale.findMany({ where: where("workbookSale"), select: { id: true, buyerName: true, studentProfile: STUDENT } })),
    none("settlement", () => db.settlement.findMany({ where: where("settlement"), select: { id: true, teacherId: true } })),
    none("workbookTeacherPayment", () =>
      db.workbookTeacherPayment.findMany({ where: where("workbookTeacherPayment"), select: { id: true, workbook: { select: { teacherId: true } } } }),
    ),
    none("expense", () =>
      db.expense.findMany({ where: where("expense"), select: { id: true, note: true, category: { select: { name: true, nameEn: true, nameAr: true } } } }),
    ),
  ]);
  const paidTeachers = [
    ...settlements.map((row) => ({ id: row.id, teacherId: row.teacherId })),
    ...payouts.map((row) => ({ id: row.id, teacherId: row.workbook.teacherId })),
  ];
  const teachers = await actorNames(db, centerId, [...new Set(paidTeachers.map((row) => row.teacherId))]);
  const subject = (id: string, part: Partial<MoneySubject>): [string, MoneySubject] => [id, { person: null, text: null, category: null, ...part }];
  const student = (profile: Prisma.StudentProfileGetPayload<typeof STUDENT> | null) => (profile ? localPersonName(profile, profile.user) : null);
  return new Map([
    ...payments.map((row) => subject(row.id, { person: whoName(row) })),
    ...refunds.map((row) => subject(row.id, { person: whoName(row.payment) })),
    ...sales.map((row) => subject(row.id, { person: student(row.studentProfile), text: row.buyerName })),
    ...paidTeachers.map((row) => subject(row.id, { person: teachers.get(row.teacherId) ?? null })),
    ...expenses.map((row) => subject(row.id, { text: row.note, category: row.category })),
  ]);
}

/** Was this row's method ever corrected? What a print says (`PrintedMethod`). */
export async function wasMethodCorrected(db: Db, centerId: string, kind: MoneyRowKind, id: string): Promise<boolean> {
  return (await db.methodCorrection.count({ where: scopedWhere(centerId, { [TARGET[kind]]: id }) })) > 0;
}
