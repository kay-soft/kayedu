import { randomUUID } from "node:crypto";
import type { Prisma, PrismaClient } from "@prisma/client";

// Relative imports on purpose — `npm run check:fast-attendance` runs this module
// directly, outside the Next.js runtime (docs/02 §5).
import { FAST_NAMES_PER_FORM, fastNameKey, fastNameProblem, repeatedFastNames, tidyFastName } from "../fast-name.ts";
import { dateKey } from "../scheduling.ts";
import { writeAuditRow } from "./audit-row.ts";
import { branchPauseRefusal } from "./branch-pauses.ts";
import { moneyNumber } from "./money-sums.ts";
import { recordPayment, writePaymentRecordAudit, type RecordPaymentResult } from "./payments.ts";
import {
  ensureSessionOpenOrAutoClose,
  lockAttendeeRow,
  runInTransaction,
  WRITE_TRANSACTION_OPTIONS,
  type CheckInRefusalReason,
  type SessionClosedReason,
} from "./session-lifecycle.ts";
import { scopedData, scopedWhere } from "./tenant-scope.ts";

/**
 * **Fast attendance (ADD8, D-ADD8)** — the one place that writes a fast name.
 *
 * A teacher walks in once with their students, or will not give any details: the
 * desk types names only, takes the money and goes on. A fast name is one
 * `SessionFastName` row, one `SessionAttendee` row (Present, a drop-in, no
 * student) and, when they paid, one `Payment` row — written by `recordPayment`,
 * the same writer as everyone's (CLAUDE.md rule 2): the price, the cut, the
 * shares, the session's discount and the method are frozen there and nowhere
 * else, with the same audit row. So the receipt, Pay teacher, Analytics, a void,
 * a refund and a corrected method know nothing of fast names and all agree.
 *
 * They are not students. No reader here, and none elsewhere, joins a name of one
 * session to a name of another, or to a student (rule 4).
 *
 * Locks: the session's names (an advisory lock, so two desks never add the same
 * name without the second being asked) → the session (shared, the closure guard)
 * → the attendance row → the payment, the order of every other write.
 */

type Db = PrismaClient | Prisma.TransactionClient;
type Tx = Prisma.TransactionClient;

/**
 * A pasted list records up to a hundred payments, one after the other, on one
 * transaction: about eight short statements each. Beside the database that is a
 * second or two for the whole list; from a laptop it is a minute or two (150 to
 * 320 ms a statement, `scripts/lib/gate-db.ts`), so the limit grows with the list.
 */
const listTransactionOptions = (names: number) =>
  ({ maxWait: WRITE_TRANSACTION_OPTIONS.maxWait, timeout: Math.max(WRITE_TRANSACTION_OPTIONS.timeout, names * 2_500) }) as const;

type PaymentRefusal = Extract<RecordPaymentResult, { ok: false }>["error"];

export type AddFastNamesResult =
  | {
      ok: true;
      /** How many names are in the session from this form. */
      added: number;
      /** How many of them have paid. */
      paid: number;
      /** The form had been saved already: nothing was written a second time. */
      repeated: boolean;
    }
  /** Asked, never refused: the names that are in the session already, or twice in the form. */
  | { ok: false; error: "sameName"; names: string[] }
  | { ok: false; error: CheckInRefusalReason | PaymentRefusal | "notFound" | "formAlreadyUsed" | "invalidNames" };

class FastPaymentRefused extends Error {
  readonly reason: PaymentRefusal;
  constructor(reason: PaymentRefusal) {
    super("A fast name's payment was refused.");
    this.reason = reason;
  }
}

const isUniqueViolation = (error: unknown): boolean =>
  typeof error === "object" && error !== null && (error as { code?: string }).code === "P2002";

/** The names of one session, one write at a time. */
async function lockSessionNames(tx: Tx, sessionId: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`fast-names:${sessionId}`}, 0))`;
}

/** What this form had already recorded, or null when it had recorded nothing. */
async function earlierForm(
  db: Db,
  params: { centerId: string; sessionId: string; formId: string; names: readonly string[] },
): Promise<AddFastNamesResult | null> {
  const rows = await db.sessionFastName.findMany({
    where: scopedWhere(params.centerId, { formId: params.formId }),
    orderBy: { position: "asc" },
    select: {
      sessionId: true,
      name: true,
      renamedAt: true,
      attendee: { select: { _count: { select: { payments: { where: { voided: false, refunded: false } } } } } },
    },
  });
  if (rows.length === 0) return null;
  const same =
    rows.length === params.names.length &&
    // A name corrected since is still this form's.
    rows.every((row, index) => row.sessionId === params.sessionId && (row.renamedAt !== null || row.name === params.names[index]));
  if (!same) return { ok: false, error: "formAlreadyUsed" };
  return {
    ok: true,
    added: rows.length,
    paid: rows.filter((row) => (row.attendee?._count.payments ?? 0) > 0).length,
    repeated: true,
  };
}

/**
 * Adds one name, or a list of up to a hundred, to one session: all of them or
 * none. Each takes the session's price with `paymentMethodId`, or is Not paid
 * (null) — the same choice as at the desk.
 *
 * `formId` is the form's own number: the same form sent twice, one after the
 * other or at the same moment, adds its names once and answers the same.
 * `sameNameOk`: the person was asked about a repeated name, and said to add it.
 * `discountStamp`: the session's discount as the desk saw it, so a discount is
 * never applied, changed or dropped without the desk seeing it (D-Y11).
 *
 * The caller has checked the rights, support mode, and that the desk may attend
 * this session now (`validateReceptionSession`). Whether it is open is decided
 * again here, under its lock: a closed session takes no new name.
 */
export async function addFastNames(
  db: PrismaClient,
  params: {
    centerId: string;
    sessionId: string;
    formId: string;
    names: readonly string[];
    paymentMethodId: string | null;
    discountStamp?: string;
    sameNameOk: boolean;
    actorUserId: string;
  },
  options: { now?: Date } = {},
): Promise<AddFastNamesResult> {
  const { centerId, sessionId, formId, paymentMethodId, actorUserId } = params;
  const now = options.now ?? new Date();
  const names = params.names.map(tidyFastName);
  if (names.length === 0 || names.length > FAST_NAMES_PER_FORM || names.some((name) => fastNameProblem(name) !== null)) {
    return { ok: false, error: "invalidNames" };
  }

  const form = { centerId, sessionId, formId, names };
  const earlier = await earlierForm(db, form);
  if (earlier) return earlier;

  try {
    return await db.$transaction(async (tx): Promise<AddFastNamesResult> => {
      await lockSessionNames(tx, sessionId);
      // The other copy of this form may have committed while this one waited.
      const already = await earlierForm(tx, form);
      if (already) return already;

      const gate = await ensureSessionOpenOrAutoClose(tx, sessionId, centerId, now);
      if (gate.status === "missing") return { ok: false, error: "notFound" };
      if (gate.status === "refused") return { ok: false, error: gate.reason };
      // U5: no check-in at all while a pause covers today.
      if (await branchPauseRefusal(tx, centerId, { whilePausedToday: true, now })) return { ok: false, error: "branchPaused" };

      if (!params.sameNameOk) {
        const here = await tx.sessionFastName.findMany({
          where: scopedWhere(centerId, { sessionId, removedAt: null }),
          select: { name: true },
        });
        const repeated = repeatedFastNames(names, here.map((row) => row.name));
        if (repeated.length > 0) return { ok: false, error: "sameName", names: repeated };
      }

      const rows = names.map((name, position) => ({ id: randomUUID(), attendeeId: randomUUID(), name, position }));
      await tx.sessionFastName.createMany({
        data: rows.map(({ id, name, position }) =>
          scopedData(centerId, { id, sessionId, name, formId, position, addedBy: actorUserId }),
        ),
      });
      // The session's shared lock is held: it cannot close between the two.
      await tx.sessionAttendee.createMany({
        data: rows.map((row) =>
          scopedData(centerId, {
            id: row.attendeeId,
            sessionId,
            fastNameId: row.id,
            attendanceStatus: "PRESENT" as const,
            isDropIn: true,
            recordedBy: actorUserId,
          }),
        ),
      });

      if (paymentMethodId) {
        for (const row of rows) {
          const recorded = await recordPayment(tx, centerId, row.attendeeId, paymentMethodId, actorUserId, {
            now,
            discount: { mode: "session", stamp: params.discountStamp },
          });
          // All of the list, or none of it.
          if (!recorded.ok) throw new FastPaymentRefused(recorded.error);
          await writePaymentRecordAudit(tx, centerId, actorUserId, recorded.payment);
        }
      }
      return { ok: true, added: rows.length, paid: paymentMethodId ? rows.length : 0, repeated: false };
    }, listTransactionOptions(names.length));
  } catch (error) {
    if (error instanceof FastPaymentRefused) return { ok: false, error: error.reason };
    if (isUniqueViolation(error)) {
      const raced = await earlierForm(db, form);
      if (raced) return raced;
    }
    throw error;
  }
}

/** A fast name of this branch that is still in its session, or null. */
async function standingFastName(tx: Tx, centerId: string, fastNameId: string) {
  return tx.sessionFastName.findFirst({
    where: scopedWhere(centerId, { id: fastNameId, removedAt: null }),
    select: { id: true, name: true, sessionId: true, attendee: { select: { id: true } } },
  });
}

export type RenameFastNameResult =
  | { ok: true; sessionId: string; changed: boolean }
  | { ok: false; error: "sameName"; names: string[] }
  | { ok: false; error: SessionClosedReason | "notFound" | "invalidNames" };

/**
 * Corrects a name until its session closes. The name is kept in one place, so no
 * attendance or payment row changes. Audited by ids (`fastName.rename`): neither
 * the old name nor the new one is in the row (D-20).
 */
export async function renameFastName(
  db: PrismaClient,
  params: { centerId: string; fastNameId: string; name: string; sameNameOk: boolean; actorUserId: string },
  options: { now?: Date } = {},
): Promise<RenameFastNameResult> {
  const { centerId, fastNameId, actorUserId } = params;
  const now = options.now ?? new Date();
  const name = tidyFastName(params.name);
  if (fastNameProblem(name) !== null) return { ok: false, error: "invalidNames" };
  return runInTransaction(db, async (tx): Promise<RenameFastNameResult> => {
    const found = await standingFastName(tx, centerId, fastNameId);
    if (!found) return { ok: false, error: "notFound" };
    await lockSessionNames(tx, found.sessionId);
    const gate = await ensureSessionOpenOrAutoClose(tx, found.sessionId, centerId, now);
    if (gate.status === "missing") return { ok: false, error: "notFound" };
    if (gate.status === "refused") return { ok: false, error: gate.reason };
    // Read again under the lock: it may have been removed or corrected meanwhile.
    const current = await standingFastName(tx, centerId, fastNameId);
    if (!current) return { ok: false, error: "notFound" };
    if (current.name === name) return { ok: true, sessionId: current.sessionId, changed: false };
    if (!params.sameNameOk) {
      const others = await tx.sessionFastName.findMany({
        where: scopedWhere(centerId, { sessionId: current.sessionId, removedAt: null, id: { not: current.id } }),
        select: { name: true },
      });
      if (others.some((row) => fastNameKey(row.name) === fastNameKey(name))) return { ok: false, error: "sameName", names: [name] };
    }
    await tx.sessionFastName.updateMany({
      where: scopedWhere(centerId, { id: current.id, removedAt: null }),
      data: { name, renamedBy: actorUserId, renamedAt: now },
    });
    await writeAuditRow(tx, {
      centerId,
      actorUserId,
      action: "fastName.rename",
      entityType: "SessionFastName",
      entityId: current.id,
      after: { sessionId: current.sessionId },
    });
    return { ok: true, sessionId: current.sessionId, changed: true };
  });
}

export type RemoveFastNameResult =
  | { ok: true; sessionId: string }
  | { ok: false; error: SessionClosedReason | "notFound" | "fastNamePaid" };

/**
 * Takes a name added by mistake off its session, while it is open. A payment that
 * stands is voided (or refunded) first, by its own right and with its own reason,
 * exactly as for a student: this never touches money. The rows stay — a voided
 * payment keeps whose it was — and the attendance row stops counting: a drop-in
 * marked ABSENT is "never came" everywhere (lib/attendance-rules.ts).
 * Audited `fastName.remove`; the reason is on the record, never in the row (D-20).
 */
export async function removeFastName(
  db: PrismaClient,
  params: { centerId: string; fastNameId: string; reason: string | null; actorUserId: string },
  options: { now?: Date } = {},
): Promise<RemoveFastNameResult> {
  const { centerId, fastNameId, actorUserId } = params;
  const now = options.now ?? new Date();
  const reason = params.reason?.trim() ? params.reason.trim() : null;
  return runInTransaction(db, async (tx): Promise<RemoveFastNameResult> => {
    const found = await standingFastName(tx, centerId, fastNameId);
    if (!found?.attendee) return { ok: false, error: "notFound" };
    await lockSessionNames(tx, found.sessionId);
    const gate = await ensureSessionOpenOrAutoClose(tx, found.sessionId, centerId, now);
    if (gate.status === "missing") return { ok: false, error: "notFound" };
    if (gate.status === "refused") return { ok: false, error: gate.reason };
    // The lock a payment takes: one that is on its way is seen here, or finds the name gone.
    const row = await lockAttendeeRow(tx, found.attendee.id, centerId);
    if (!row || row.attendanceStatus === "ABSENT") return { ok: false, error: "notFound" };
    if (row.hasActivePayment) return { ok: false, error: "fastNamePaid" };
    await tx.sessionAttendee.updateMany({
      where: scopedWhere(centerId, { id: found.attendee.id, fastNameId: found.id }),
      data: { attendanceStatus: "ABSENT" },
    });
    await tx.sessionFastName.updateMany({
      where: scopedWhere(centerId, { id: found.id, removedAt: null }),
      data: { removedBy: actorUserId, removedAt: now, removeReason: reason },
    });
    await writeAuditRow(tx, {
      centerId,
      actorUserId,
      action: "fastName.remove",
      entityType: "SessionFastName",
      entityId: found.id,
      after: { sessionId: found.sessionId },
    });
    return { ok: true, sessionId: found.sessionId };
  });
}

// ── Reads ───────────────────────────────────────────────────────────────────

/** The fast names standing in a session, in the order they were typed, with their payments (newest first). */
export function listFastNames(db: Db, centerId: string, sessionId: string) {
  return db.sessionFastName.findMany({
    where: scopedWhere(centerId, { sessionId, removedAt: null }),
    orderBy: [{ addedAt: "asc" }, { formId: "asc" }, { position: "asc" }],
    select: {
      id: true,
      name: true,
      attendee: {
        select: {
          id: true,
          payments: { where: scopedWhere(centerId, {}), orderBy: [{ recordedAt: "desc" }, { id: "desc" }] },
        },
      },
    },
  });
}

export type FastNameRecord = Awaited<ReturnType<typeof listFastNames>>[number];

/** The names alone, for several sessions at once: the assistant's class page (D-ADD8-10). In the order typed. */
export async function fastNamesBySession(db: Db, centerId: string, sessionIds: readonly string[]): Promise<Map<string, string[]>> {
  const names = new Map<string, string[]>();
  if (sessionIds.length === 0) return names;
  const rows = await db.sessionFastName.findMany({
    where: scopedWhere(centerId, { sessionId: { in: [...sessionIds] }, removedAt: null }),
    orderBy: [{ addedAt: "asc" }, { formId: "asc" }, { position: "asc" }],
    select: { sessionId: true, name: true },
  });
  for (const row of rows) names.set(row.sessionId, [...(names.get(row.sessionId) ?? []), row.name]);
  return names;
}

export type NamesFromLastTime = { session: { id: string; date: Date; startTime: string }; names: string[] };

/**
 * **Names from last time** (D-ADD8-7): the fast names of the class's session
 * before this one or, for a one-time session, of this teacher's one-time session
 * before it at this branch. Only that one session is looked at, only inside the
 * branch's window (`floor`), and only what is not in this session already.
 * Offered as text: adding one writes a new row, joined to nothing.
 */
export async function namesFromLastTime(
  db: Db,
  centerId: string,
  session: { id: string; date: Date; startTime: string; classGroupId: string | null; teacherId: string },
  floor: Date | null,
): Promise<NamesFromLastTime | null> {
  const last = await db.session.findFirst({
    where: scopedWhere(centerId, {
      id: { not: session.id },
      ...(session.classGroupId ? { classGroupId: session.classGroupId } : { classGroupId: null, teacherId: session.teacherId }),
      status: { not: "CANCELLED" as const },
      rescheduledToId: null,
      OR: [{ date: { lt: session.date } }, { date: session.date, startTime: { lt: session.startTime } }],
      ...(floor ? { AND: [{ date: { gte: floor } }] } : {}),
    }),
    orderBy: [{ date: "desc" }, { startTime: "desc" }, { id: "desc" }],
    select: { id: true, date: true, startTime: true },
  });
  if (!last) return null;
  const [before, here] = await Promise.all(
    [last.id, session.id].map((sessionId) =>
      db.sessionFastName.findMany({
        where: scopedWhere(centerId, { sessionId, removedAt: null }),
        orderBy: [{ addedAt: "asc" }, { formId: "asc" }, { position: "asc" }],
        select: { name: true },
      }),
    ),
  );
  const inIt = new Set(here.map((row) => fastNameKey(row.name)));
  const names = before.map((row) => row.name).filter((name) => !inIt.has(fastNameKey(name)));
  return names.length > 0 ? { session: last, names } : null;
}

export type FastAttendanceTotals = { people: number; collected: number };

/**
 * Analytics' one line (D-ADD8-9): how many came by a name alone, and what they
 * paid. The same rows, dates and rules as `revenueTotals` (lib/db/analytics.ts):
 * nothing voided, less what was refunded. So it is part of Collected, never added
 * to it. A removed name is not counted.
 */
export async function fastAttendanceTotals(
  db: Db,
  centerId: string,
  range: { from: Date | null; to: Date | null },
  teacherId?: string | null,
): Promise<FastAttendanceTotals> {
  const from = range.from ? dateKey(range.from) : null;
  const to = range.to ? dateKey(range.to) : null;
  const rows = await db.$queryRaw<{ people: number; amount: bigint }[]>`
    SELECT (COUNT(*) FILTER (WHERE a."attendanceStatus" <> 'ABSENT'))::int AS "people",
           COALESCE(SUM(m."amount"), 0)::bigint AS "amount"
    FROM "SessionFastName" f
    JOIN "SessionAttendee" a ON a."fastNameId" = f."id" AND a."centerId" = f."centerId"
    JOIN "Session" s ON s."id" = f."sessionId" AND s."centerId" = f."centerId"
    LEFT JOIN LATERAL (
      SELECT SUM(p."amount" - COALESCE(r."amount", 0)) AS "amount"
      FROM "Payment" p LEFT JOIN "Refund" r ON r."paymentId" = p."id"
      WHERE p."fastNameId" = f."id" AND p."centerId" = f."centerId" AND NOT p."voided"
    ) m ON true
    WHERE f."centerId" = ${centerId}
      AND (${teacherId ?? null}::text IS NULL OR s."teacherId" = ${teacherId ?? null}::text)
      AND (${from}::text IS NULL OR s."date" >= ${from}::text::date)
      AND (${to}::text IS NULL OR s."date" <= ${to}::text::date)`;
  return { people: rows[0]?.people ?? 0, collected: moneyNumber(rows[0]?.amount) };
}
