import type { Payment, Prisma, PrismaClient, SessionAttendanceChange } from "@prisma/client";
// Relative imports on purpose — `npm run check:payments` exercises this
// module directly, outside the Next.js runtime (same reasoning as
// lib/db/sessions.ts and lib/validation/classes.ts).
import { attendanceDisplay, type AttendanceDisplay } from "../attendance-rules.ts";
import { discountedSplit, type DiscountError, type DiscountInput } from "../money.ts";
import { resetAttendanceAfterReversal } from "./attendance-change.ts";
import { writeAuditRow } from "./audit-row.ts";
import { moneyNumber } from "./money-sums.ts";
import { findActivePaymentMethod } from "./payment-methods.ts";
import {
  ensureSessionOpenOrAutoClose,
  loadGateSessionForAttendee,
  lockAttendeeRow,
  type SessionWriteOptions,
} from "./session-lifecycle.ts";
import {
  adjustUnpaidSettlementsForReversal,
  type AdjustedSettlement,
} from "./settlements.ts";
import { FAST_NAME_SELECT, fastPersonName, whoName } from "../fast-name.ts";
import { localPersonName, type PersonNameValues } from "../person-name.ts";
import { CUT_CHANGED_REASON, type SessionCut } from "../session-hours.ts";

/**
 * The financial ledger's write path (M5, docs/01-data-model.md §3 — read that
 * section twice before touching this file). This is the ONLY place a
 * `Payment` row is created or voided; every action that touches money
 * (`app/[locale]/(center)/sessions/actions.ts`, `.../reception/actions.ts`)
 * calls in here rather than writing `prisma.payment.*` itself, so there is
 * exactly one place the snapshot math and the "one active payment per
 * attendee" rule can be gotten right or wrong.
 *
 * Both functions take a `Prisma.TransactionClient` — the caller wraps the
 * call in `prisma.$transaction()` (CLAUDE.md rule 2: "Payment" writes run
 * inside a transaction), with `WRITE_TRANSACTION_OPTIONS`, and writes its
 * audit row on the same client (SEC-60). `centerId` is taken explicitly rather
 * than through `ScopedDb`, exactly like `lib/db/students.ts`'s
 * `claimStudentCode`, because a transaction client isn't the app's scoped
 * singleton. No storage or e-mail call ever runs inside these transactions.
 */

type Db = PrismaClient | Prisma.TransactionClient;

export type RecordPaymentResult =
  | { ok: true; payment: Payment }
  | {
      ok: false;
      error:
        | "notFound"
        | "attendanceNotPayable"
        | "alreadyPaid"
        | "sessionCancelled"
        | "sessionRescheduled"
        | "sessionClosed"
        | "invalidMethod"
        | "missingCut"
        // Y11 (D-Y11) — a discount refused by lib/money.ts `discountedSplit`.
        | DiscountError
        // Y11 — the session's discount changed after the desk read it.
        | "sessionDiscountChanged";
    };

/**
 * Y11 (D-Y11) — the discount a payment is recorded with, as the desk chose it.
 * - `session` (the default): the session-wide discount, if one is set, read
 *   **under the session's lock** right here. `stamp` is the session's
 *   `discountSetAt` as the desk saw it ("" = never set): when given and no
 *   longer current, the payment is refused (`sessionDiscountChanged`) so a
 *   discount is never applied, changed or dropped without the desk seeing it.
 * - `none`: no discount, even on a session that has one (staff removed it
 *   for this student — the caller checks `payment.discount`).
 * - `custom`: this student's own discount (`payment.discount`, checked by the
 *   caller), with its required reason.
 * Workspace payments never pass one (their sessions never carry a discount).
 */
export type PaymentDiscountChoice =
  | { mode: "session"; stamp?: string }
  | { mode: "none" }
  | { mode: "custom"; input: DiscountInput; reason: string };

/** A session-wide discount as stored on `Session` (all null = none). */
export type SessionDiscountRow = {
  discountKind: "PERCENT" | "FIXED" | null;
  discountValue: number | null;
  discountBearer: "BRANCH" | "TEACHER" | "SPLIT" | null;
  discountBranchPart: number | null;
  /** Z5 (D-Z05 item 1) — a SPLIT as entered; null on a SPLIT set before Z5 (reads as AMOUNT). */
  discountSplitKind: "PERCENT" | "AMOUNT" | null;
  discountSplitValue: number | null;
  discountReason: string | null;
  discountSetAt: Date | null;
};

/**
 * The session's discount as a `DiscountInput`, or null when none is set. A
 * SPLIT entered as a percent (Z5) carries `branchPercent`; one entered as an
 * amount — or set before Z5, with no split kind — carries its stored part.
 */
export function sessionDiscountInput(row: SessionDiscountRow): DiscountInput | null {
  if (!row.discountKind || row.discountValue === null || !row.discountBearer) return null;
  if (row.discountBearer === "SPLIT" && row.discountSplitKind === "PERCENT") {
    return {
      kind: row.discountKind,
      value: row.discountValue,
      bearer: row.discountBearer,
      branchPercent: row.discountSplitValue,
    };
  }
  return {
    kind: row.discountKind,
    value: row.discountValue,
    bearer: row.discountBearer,
    branchPart: row.discountBranchPart,
  };
}

/**
 * AA6 (D-AA6-3) — a recorded payment's discount **as it was entered**: its
 * kind, value, who bears it, the split as typed, the reason and where it came
 * from — what a re-split hands back to `discountedSplit` under the new cut.
 * Null when the payment had none. Who bears it is read from the frozen parts
 * (all the branch's, all the teacher's, else a split; a split from before Z5
 * has no split kind, so its frozen branch part is the amount it was typed as).
 */
export function recordedDiscount(
  payment: Pick<
    Payment,
    | "discountSnapshot"
    | "discountCenterPartSnapshot"
    | "discountTeacherPartSnapshot"
    | "discountKind"
    | "discountValue"
    | "discountSource"
    | "discountReason"
    | "discountSplitKind"
    | "discountSplitValue"
  >,
): { input: DiscountInput; reason: string; source: "STUDENT" | "SESSION" } | null {
  if (payment.discountSnapshot === 0 || !payment.discountKind || payment.discountValue === null) return null;
  const entered = { kind: payment.discountKind, value: payment.discountValue };
  const input: DiscountInput =
    payment.discountSplitKind === "PERCENT"
      ? { ...entered, bearer: "SPLIT", branchPercent: payment.discountSplitValue }
      : payment.discountSplitKind === "AMOUNT"
        ? { ...entered, bearer: "SPLIT", branchPart: payment.discountSplitValue }
        : payment.discountTeacherPartSnapshot === 0
          ? { ...entered, bearer: "BRANCH" }
          : payment.discountCenterPartSnapshot === 0
            ? { ...entered, bearer: "TEACHER" }
            : { ...entered, bearer: "SPLIT", branchPart: payment.discountCenterPartSnapshot };
  return { input, reason: payment.discountReason ?? "", source: payment.discountSource ?? "STUDENT" };
}

/** The stamp a desk sends back for the session discount it saw ("" = never set). */
export function sessionDiscountStamp(row: { discountSetAt: Date | null }): string {
  return row.discountSetAt ? row.discountSetAt.toISOString() : "";
}

type CutType = "FIXED" | "PERCENTAGE";

/**
 * The cut a payment in this session freezes: the session's own override when
 * set (M13), else the class's current cut; a one-time session's own two
 * fields (R5). Null when either half is missing.
 */
export function sessionCut(session: {
  classGroupId: string | null;
  centerShareType: CutType | null;
  centerShareValue: number | null;
  classCenterShareType: CutType | null;
  classCenterShareValue: number | null;
}): SessionCut | null {
  const cut =
    session.classGroupId === null
      ? { type: session.centerShareType, value: session.centerShareValue }
      : {
          type: session.centerShareType ?? session.classCenterShareType,
          value: session.centerShareValue ?? session.classCenterShareValue,
        };
  if (cut.type === null || cut.value === null) return null;
  return { type: cut.type, value: cut.value };
}

/**
 * Records one session payment, freezing `priceSnapshot`,
 * `centerShareSnapshot` and `teacherShareSnapshot` at this exact instant
 * (docs/01 §3, CLAUDE.md rule 2) — never recomputed later even if the
 * class's price or center-cut changes afterwards.
 *
 * - `amount`/`priceSnapshot` come from `Session.priceSnapshot`, read under
 *   the session and roster locks. A session's price is set from its class
 *   when it is created and — SYS price decision (docs/00 §5.1) — follows a
 *   class price edit only while the session is open and holds no payment
 *   (`repriceClassSessions`); once a payment exists the session keeps its
 *   price, and this payment's own snapshot never changes.
 * - `centerShareSnapshot`/`teacherShareSnapshot` come from the session's own
 *   `centerShareType`/`centerShareValue` override when one is set (M13, spec
 *   §5.1 "Center cut" — "overridable per class and per session"), else from
 *   the class's *current* `centerShareType`/`centerShareValue` — read fresh,
 *   right now — because that split is being decided the moment this payment
 *   is recorded. A later change to the class's cut (or a session's override)
 *   affects only payments recorded after that change (spec §7 acceptance
 *   criterion 3).
 * - "No debt" (spec §5): only PRESENT/LATE attendees are payable. An
 *   ABSENT attendee is simply not counted — there is nothing to freeze a
 *   payment against.
 * - The method (R1) is resolved **inside this transaction**, filtered by
 *   `centerId` AND `active` — another centre's method id, or an inactive
 *   one, is refused as `invalidMethod` whatever the caller sent. Its name is
 *   frozen onto `methodLabelSnapshot` right here, so a later rename never
 *   relabels this payment.
 * - A closed session (R2) accepts no payment; a session whose day ended is
 *   auto-closed by this call first (lib/db/session-lifecycle.ts) and the
 *   payment is refused as `sessionClosed` — returned, not thrown, so the
 *   caller's transaction still commits the close.
 * - A **one-time session** (R5, no class) has no class cut to fall back to:
 *   its own `centerShareType` + `centerShareValue` are the cut, frozen here
 *   exactly like an override would be. If either is missing the payment is
 *   refused (`missingCut`) — money is never guessed at (CLAUDE.md rule 2).
 *   The split itself is still `lib/money.ts`'s, the only place it lives.
 * - **At most one active payment per attendee (SEC-05)** — active = neither
 *   voided nor refunded (T5: a refund frees the slot, as a void always did,
 *   so a student reset by either can pay again). The roster row is locked
 *   and the fact re-read by a fresh statement (`lockAttendeeRow`); the
 *   database backs it with the partial unique index
 *   `Payment_one_active_per_attendee` (WHERE voided = false AND refunded =
 *   false), and the insert targets that index with `ON CONFLICT … DO
 *   NOTHING` — **its predicate must match the index's exactly** or Postgres
 *   rejects the statement (`check:security` asserts it against the
 *   migration) — so even a path that skipped the lock gets `alreadyPaid`,
 *   never a second row and never a thrown error.
 * - **`replaces` (AA6, D-AA6-3)** — only `changeSessionHours`
 *   (lib/db/session-hours.ts) passes it, under the session's exclusive lock and
 *   after voiding that payment: the new row keeps its price, its method (the
 *   same id and frozen label, even if the method was renamed or switched off
 *   since), its discount as entered, and freezes the shares under the
 *   session's cut now. A payment of another attendee, branch or price is a
 *   programming error and throws.
 */
export async function recordPayment(
  tx: Db,
  centerId: string,
  attendeeId: string,
  paymentMethodId: string,
  recordedBy: string,
  options: SessionWriteOptions & { discount?: PaymentDiscountChoice; replaces?: Payment } = {},
): Promise<RecordPaymentResult> {
  // One unlocked read carries everything this payment needs from the
  // session before any lock — the closure guard's own fields, passed to it as
  // `peeked` so it costs no extra round trip. The price and the cut the
  // payment freezes are NOT taken from it: they are read again under the locks
  // (`lockAttendeeRow`), which is the instant the split is decided
  // (CLAUDE.md rule 2).
  const session = await loadGateSessionForAttendee(tx, centerId, attendeeId);
  if (!session) return { ok: false, error: "notFound" };

  // A cancelled session, one already superseded by a reschedule (M15, spec
  // §7 criterion 17 / §5.1 "Reschedule with linkage"), or a closed one (R2)
  // accepts no new payment — the one guard every write path shares
  // (lib/db/session-lifecycle.ts), which also row-locks the session so a
  // concurrent "End session" and this payment serialize.
  const gate = await ensureSessionOpenOrAutoClose(tx, session.id, centerId, options.now, {
    historicalBackfill: options.historicalBackfill,
    peeked: session,
  });
  if (gate.status === "missing") return { ok: false, error: "notFound" };
  if (gate.status === "refused") return { ok: false, error: gate.reason };

  // Lock this roster row (after the session's shared lock — the order every
  // attendee/payment write uses) and read, under that lock, the two facts a
  // concurrent write could change: the attendance status and whether an
  // active payment already exists. A correction to Absent or a second
  // payment for the same student serializes here.
  const roster = await lockAttendeeRow(tx, attendeeId, centerId);
  // ADD8 (D-ADD8-4): a row is a student's or a fast name's; the money is the same.
  if (!roster || (!roster.studentProfileId && !roster.fastNameId)) return { ok: false, error: "notFound" };
  if (roster.attendanceStatus !== "PRESENT" && roster.attendanceStatus !== "LATE") {
    return { ok: false, error: "attendanceNotPayable" };
  }
  if (roster.hasActivePayment) return { ok: false, error: "alreadyPaid" };

  const replaces = options.replaces ?? null;
  const method = replaces
    ? { id: replaces.paymentMethodId, name: replaces.methodLabelSnapshot }
    : await findActivePaymentMethod(tx, centerId, paymentMethodId);
  if (!method) return { ok: false, error: "invalidMethod" };

  // The session's price as read under the locks (`lockAttendeeRow`), not the
  // unlocked peek above: a class price edit may have repriced this open
  // session in between (SYS price decision, docs/00 §5.1).
  const amount = roster.sessionPrice;
  if (
    replaces &&
    (replaces.centerId !== centerId || replaces.sessionAttendeeId !== attendeeId || replaces.priceSnapshot !== amount)
  ) {
    throw new Error(`recordPayment: payment ${replaces.id} is not this attendee's at this price.`);
  }
  // A session's own override (M13) wins when set; otherwise the class's
  // current cut. Both are read fresh, right now — under the same locks as the
  // price (AA6) — and this is the instant the split is decided and frozen
  // (CLAUDE.md rule 2). A one-time session (R5) has no class: its own two
  // fields ARE the cut, and both must be present.
  const cut = sessionCut({ classGroupId: session.classGroupId, ...roster });
  if (!cut) return { ok: false, error: "missingCut" };

  // Y11 (D-Y11) — the discount, then the one split (lib/money.ts). The
  // session-wide discount is read now, under the session's shared lock: a
  // change to it takes the exclusive lock, so it lands wholly before this
  // payment or wholly after.
  const choice = options.discount ?? { mode: "session" };
  let discount: { input: DiscountInput; reason: string; source: "STUDENT" | "SESSION" } | null = null;
  if (replaces) {
    discount = recordedDiscount(replaces);
  } else if (choice.mode === "custom") {
    discount = { input: choice.input, reason: choice.reason.trim(), source: "STUDENT" };
  } else if (choice.mode === "session") {
    const rows = await tx.$queryRaw<SessionDiscountRow[]>`
      SELECT "discountKind", "discountValue", "discountBearer", "discountBranchPart",
             "discountSplitKind", "discountSplitValue", "discountReason", "discountSetAt"
      FROM "Session" WHERE "id" = ${session.id} AND "centerId" = ${centerId}`;
    const row = rows[0];
    if (!row) return { ok: false, error: "notFound" };
    if (choice.stamp !== undefined && choice.stamp !== sessionDiscountStamp(row)) {
      return { ok: false, error: "sessionDiscountChanged" };
    }
    const input = sessionDiscountInput(row);
    if (input) discount = { input, reason: row.discountReason ?? "", source: "SESSION" };
  }
  if (discount && discount.reason.length === 0) return { ok: false, error: "invalidDiscount" };
  const priced = discountedSplit(amount, cut.type, cut.value, discount?.input ?? null);
  if (!priced.ok) return { ok: false, error: priced.error };
  const split = priced.split;

  // Denormalized `teacherId` (not a money field) feeds the M6 by-teacher
  // analytics groupBy (docs/02 §14).
  const inserted = await tx.$queryRaw<Payment[]>`
    INSERT INTO "Payment"
      ("id", "centerId", "sessionId", "teacherId", "sessionAttendeeId", "studentProfileId", "fastNameId",
       "amount", "paymentMethodId", "methodLabelSnapshot", "priceSnapshot",
       "centerShareSnapshot", "teacherShareSnapshot",
       "discountSnapshot", "discountCenterPartSnapshot", "discountTeacherPartSnapshot",
       "discountKind", "discountValue", "discountSource", "discountReason",
       "discountSplitKind", "discountSplitValue",
       "recordedBy", "recordedAt", "createdAt", "updatedAt")
    VALUES
      (gen_random_uuid()::text, ${centerId}, ${session.id}, ${session.teacherId}, ${attendeeId},
       ${roster.studentProfileId}, ${roster.fastNameId}, ${split.amount}, ${method.id}, ${method.name}, ${amount},
       ${split.centerShare}, ${split.teacherShare},
       ${split.discount}, ${split.centerPart}, ${split.teacherPart},
       ${discount ? discount.input.kind : null}::"DiscountKind", ${discount ? discount.input.value : null}::int,
       ${discount ? discount.source : null}::"DiscountSource", ${discount ? discount.reason : null},
       ${split.splitKind}::"DiscountSplitKind", ${split.splitValue}::int,
       ${recordedBy}, now(), now(), now())
    ON CONFLICT ("sessionAttendeeId") WHERE "voided" = false AND "refunded" = false DO NOTHING
    RETURNING *`;
  const payment = inserted[0];
  if (!payment) return { ok: false, error: "alreadyPaid" };
  return { ok: true, payment };
}

export type VoidPaymentResult =
  | {
      ok: true;
      payment: Payment;
      /**
       * DRAFT/APPROVED settlements whose stored total had counted this
       * payment and were live-adjusted down in this same transaction — the
       * caller audits each as `settlement.adjust`. In practice only a
       * pre-SEC-2b settlement can ever appear here: a settlement claims only
       * closed sessions' payments, and a closed session refuses every void.
       */
      adjustedSettlements: AdjustedSettlement[];
      /**
       * T5 — the reset this void wrote on a live session (PRESENT/LATE →
       * ABSENT, "Not arrived"), with its `attendance.correct` audit row
       * already written. Null when the row was already ABSENT, for the
       * void-on-absent path (`voidPaymentRow`, whose caller sets the status
       * itself) and for a `historicalBackfill` script write.
       */
      attendanceChange: SessionAttendanceChange | null;
    }
  | {
      ok: false;
      error:
        | "notFound"
        | "alreadyVoided"
        | "alreadyRefunded"
        | "reasonRequired"
        | "sessionClosed"
        | "sessionCancelled"
        | "sessionRescheduled";
    };

/**
 * Voids a payment — never an `UPDATE` of its money fields (CLAUDE.md rule 2).
 * The row stays exactly as recorded; only `voided`/`voidReason`/`voidedAt`/
 * `voidedBy` change. The caller writes the `payment.void` `AuditLog` row in
 * the same transaction (docs/01 §3, CLAUDE.md rule 7, SEC-60).
 *
 * **T5 — on a live session the void also resets attendance**, in this same
 * transaction: a PRESENT/LATE student goes back to ABSENT ("Not arrived" —
 * the state before check-in), through the one attendance-change writer
 * (`resetAttendanceAfterReversal`: one `SessionAttendanceChange` naming this
 * payment, one `attendance.correct` audit row). They can then be checked in
 * again (`recheckInAttendee`) and pay again through `recordPayment` — a NEW
 * row with fresh snapshots; this one stays voided. A `historicalBackfill`
 * script write states its history explicitly and skips the reset.
 *
 * Locks: session (shared, the closure guard) → **attendee row** → payment
 * row — the order `changeAttendanceStatus` and `recordPayment` take — so two
 * staff voiding the same payment, or a void racing a re-check-in or a second
 * payment, serialize on the attendee and exactly one wins.
 *
 * - The reason is **required** (it lives on the payment row; the audit row
 *   carries ids and amounts only — D-20).
 * - R2: refused on a closed session (a closed session is an immutable record).
 * - SEC-2b (D-07): refused on a CANCELLED or rescheduled session too — those
 *   cannot be cancelled or rescheduled while they hold active money, so there
 *   is nothing there to undo, and they close at the end of their day.
 * - A refunded payment cannot also be voided: the money already went back, and
 *   voiding it too would subtract it from revenue a second time (void ≠
 *   refund, never both on one row — also a CHECK in the database).
 */
export async function voidPayment(
  tx: Db,
  centerId: string,
  paymentId: string,
  reason: string,
  voidedBy: string,
  options: SessionWriteOptions = {},
): Promise<VoidPaymentResult> {
  if (reason.trim().length === 0) return { ok: false, error: "reasonRequired" };
  const now = options.now ?? new Date();
  const located = await tx.payment.findFirst({
    where: { centerId, id: paymentId },
    select: { sessionId: true, sessionAttendeeId: true },
  });
  if (!located) return { ok: false, error: "notFound" };

  const gate = await ensureSessionOpenOrAutoClose(tx, located.sessionId, centerId, now, {
    historicalBackfill: options.historicalBackfill,
  });
  if (gate.status === "missing") return { ok: false, error: "notFound" };
  if (gate.status === "refused") return { ok: false, error: gate.reason };

  await lockAttendeeRow(tx, located.sessionAttendeeId, centerId);
  const voided = await voidPaymentRow(tx, centerId, paymentId, reason.trim(), voidedBy);
  if (!voided.ok || options.historicalBackfill) return voided;

  const attendanceChange = await resetAttendanceAfterReversal(tx, {
    centerId,
    attendeeId: located.sessionAttendeeId,
    changedBy: voidedBy,
    reason: reason.trim(),
    cause: { voidedPaymentId: voided.payment.id },
    now,
    onBehalfOfUserId: options.onBehalfOfUserId ?? null,
  });
  return { ...voided, attendanceChange };
}

/**
 * `SELECT … FOR UPDATE` on one payment, scoped to `centerId`, then a fresh
 * read of it (SEC-12): a void and a refund — or two voids — on the same
 * payment serialize here, and whichever runs second sees the first's result.
 * Shared with lib/db/refunds.ts.
 */
export async function lockPaymentRow(
  tx: Db,
  centerId: string,
  paymentId: string,
): Promise<(Payment & { session: { date: Date; closedAt: Date | null } }) | null> {
  const locked = await tx.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "Payment" WHERE "id" = ${paymentId} AND "centerId" = ${centerId} FOR UPDATE`;
  if (!locked[0]) return null;
  return tx.payment.findFirst({
    where: { centerId, id: paymentId },
    include: { session: { select: { date: true, closedAt: true } } },
  });
}

/**
 * The void itself, for a caller that already holds the session open under
 * its lock — `voidPayment` above, and the void-on-absent inside
 * `lib/db/attendance.ts`'s `changeAttendanceStatus` (one void
 * implementation, two entry points). Also live-adjusts any unpaid
 * settlement whose total had counted this payment (R2 item 10, the same
 * rule a refund already followed since M14).
 *
 * AA6: a typed reason equal to the reserved key `cutChanged` is refused like
 * an empty one — the receipt leaves those voids out, so only a cut change
 * (`voidPaymentForCutChange`) may ever write it.
 */
export async function voidPaymentRow(
  tx: Db,
  centerId: string,
  paymentId: string,
  reason: string,
  voidedBy: string,
): Promise<VoidPaymentResult> {
  const typed = reason.trim();
  if (typed.length === 0 || typed === CUT_CHANGED_REASON) return { ok: false, error: "reasonRequired" };
  return writeVoid(tx, centerId, paymentId, typed, voidedBy);
}

/**
 * AA6 (D-AA6-3) — voids a payment only to record it again under a new cut
 * (`changeSessionHours`, which holds the session's exclusive lock). The same
 * void, with the fixed reason key and **no attendance reset**: the student was
 * there and still has paid; only the split is corrected.
 */
export function voidPaymentForCutChange(
  tx: Db,
  centerId: string,
  paymentId: string,
  voidedBy: string,
): Promise<VoidPaymentResult> {
  return writeVoid(tx, centerId, paymentId, CUT_CHANGED_REASON, voidedBy);
}

async function writeVoid(
  tx: Db,
  centerId: string,
  paymentId: string,
  reason: string,
  voidedBy: string,
): Promise<VoidPaymentResult> {
  const payment = await lockPaymentRow(tx, centerId, paymentId);
  if (!payment) return { ok: false, error: "notFound" };
  if (payment.voided) return { ok: false, error: "alreadyVoided" };
  if (payment.refunded) return { ok: false, error: "alreadyRefunded" };

  // Conditional on the state just read under the lock — never a blind write.
  const changed = await tx.payment.updateMany({
    where: { id: paymentId, centerId, voided: false, refunded: false },
    data: {
      voided: true,
      voidReason: reason,
      voidedAt: new Date(),
      voidedBy,
    },
  });
  if (changed.count !== 1) return { ok: false, error: "alreadyVoided" };
  const updated = await tx.payment.findUniqueOrThrow({ where: { id: paymentId } });

  const adjustedSettlements = await adjustUnpaidSettlementsForReversal(
    tx,
    centerId,
    payment,
    payment.teacherShareSnapshot,
  );

  return { ok: true, payment: updated, adjustedSettlements, attendanceChange: null };
}

/**
 * The `payment.record` audit row — ids, amounts and the frozen split only
 * (D-20: the method's label lives on the payment). Written on the payment's
 * own transaction (SEC-60) by every path that records one (the roster, the
 * reception desk).
 */
export async function writePaymentRecordAudit(
  tx: Db,
  centerId: string,
  actorUserId: string,
  payment: Payment,
  // W8d (D-W18): the teacher an assistant recorded it for; omitted everywhere else.
  onBehalfOfUserId: string | null = null,
): Promise<void> {
  await writeAuditRow(tx, {
    centerId,
    actorUserId,
    onBehalfOfUserId,
    action: "payment.record",
    entityType: "Payment",
    entityId: payment.id,
    after: {
      amount: payment.amount,
      sessionId: payment.sessionId,
      paymentMethodId: payment.paymentMethodId,
      centerShareSnapshot: payment.centerShareSnapshot,
      teacherShareSnapshot: payment.teacherShareSnapshot,
    },
  });
  // Y11 (D-Y11 item 10) — a discounted payment also writes `payment.discount`:
  // ids, the discount, its parts, the kind and value as entered and where it
  // came from. Never the reason (it lives on the payment, D-20).
  if (payment.discountSnapshot > 0) {
    await writeAuditRow(tx, {
      centerId,
      actorUserId,
      onBehalfOfUserId,
      action: "payment.discount",
      entityType: "Payment",
      entityId: payment.id,
      after: {
        sessionId: payment.sessionId,
        priceSnapshot: payment.priceSnapshot,
        discountSnapshot: payment.discountSnapshot,
        discountCenterPartSnapshot: payment.discountCenterPartSnapshot,
        discountTeacherPartSnapshot: payment.discountTeacherPartSnapshot,
        discountKind: payment.discountKind,
        discountValue: payment.discountValue,
        discountSource: payment.discountSource,
        // Z5 (D-Z05 item 4) — a SPLIT as entered (null for Branch / Teacher).
        discountSplitKind: payment.discountSplitKind,
        discountSplitValue: payment.discountSplitValue,
      },
    });
  }
}

// ── The session receipt ────────────────────────────────────────────────────

export type SessionReceiptTotals = {
  /** Collected **net of refunds** (SEC-19): paid − refunded. */
  collected: number;
  centerShare: number;
  teacherShare: number;
  /** Non-voided payments (a refunded one included — it was paid, then given back). */
  paidCount: number;
  /** Students. ADD8: a fast name is Present too, and counted in `fastCount` only. */
  presentCount: number;
  lateCount: number;
  /** ADD8 (D-ADD8-5) — who came by a name alone, paid or not. Never in a count of students. */
  fastCount: number;
  /**
   * Genuine absences: an enrolled student's ABSENT row once the session is
   * closed. T5 — never a drop-in's ABSENT row, and never a live session's
   * (lib/attendance-rules.ts).
   */
  absentCount: number;
  /** T5 — ABSENT rows that read "Not arrived": every one on a live session, a drop-in's once closed. */
  notArrivedCount: number;
  /** `closedAt` is set — the receipt's third count is Absent, not Not arrived. */
  sessionClosed: boolean;
  /** Refunds on this session's payments (SEC-19). */
  refundedCount: number;
  /** AA7 — how many people those refunds went to (one can be refunded twice). */
  refundedStudents: number;
  refundedAmount: number;
  /**
   * Voided payments (SEC-07, D-06 (a)) — never counted, always shown. AA6: not
   * the ones a cut change voided and recorded again; the receipt says that in
   * one line (`SessionReceiptLines.cutChanges`).
   */
  voidedCount: number;
  voidedAmount: number;
  /** PRESENT/LATE attendees holding no active (neither voided nor refunded) payment (SEC-07, T5) — fast names included. */
  unpaidCount: number;
  /** A session priced at 0 (D-26 (b)) — flagged on the receipt. */
  zeroPriced: boolean;
  /**
   * Y11 (D-Y11 item 8), AA7 (D-AA7-1) — the payments that stand: neither voided
   * **nor refunded**. A refund gives the whole collected amount back, so that
   * payment's discount was never a cost, and its price is out with it:
   * gross − discountCenter − discountTeacher = collected. Refunds are their
   * own figures above.
   */
  gross: number;
  discountCount: number;
  discountCenter: number;
  discountTeacher: number;
};

/**
 * The money + attendance summary a session receipt shows (spec §4.1 item 7,
 * docs/04 §5 "Receipt / money summary"): what was collected, net of refunds,
 * the centre/teacher split (both net of the refunds' reversals), the
 * present/late/absent counts (T5: plus "Not arrived" — a live session's
 * ABSENT rows and a drop-in's, never counted as absences), and — so nothing that moved money off the books
 * is invisible (SEC-07) — the voided payments and the present-but-unpaid
 * attendees. Every sum is a 64-bit SQL sum (D-17, lib/db/money-sums.ts).
 */
export async function sessionReceiptTotals(
  db: Db,
  centerId: string,
  sessionId: string,
): Promise<SessionReceiptTotals> {
  const [paymentRows, refundRows, unpaidRows, statusGroups, fastCount, session] = await Promise.all([
    db.$queryRaw<
      {
        paid: bigint;
        paidCenter: bigint;
        paidTeacher: bigint;
        paidCount: number;
        voidedCount: number;
        voidedAmount: bigint;
        gross: bigint;
        discountCount: number;
        discountCenter: bigint;
        discountTeacher: bigint;
      }[]
    >`
      SELECT
        COALESCE(SUM(p."priceSnapshot") FILTER (WHERE NOT p."voided" AND NOT p."refunded"), 0)::bigint AS "gross",
        (COUNT(*) FILTER (WHERE NOT p."voided" AND NOT p."refunded" AND p."discountSnapshot" > 0))::int AS "discountCount",
        COALESCE(SUM(p."discountCenterPartSnapshot") FILTER (WHERE NOT p."voided" AND NOT p."refunded"), 0)::bigint AS "discountCenter",
        COALESCE(SUM(p."discountTeacherPartSnapshot") FILTER (WHERE NOT p."voided" AND NOT p."refunded"), 0)::bigint AS "discountTeacher",
        COALESCE(SUM(p."amount") FILTER (WHERE NOT p."voided"), 0)::bigint AS "paid",
        COALESCE(SUM(p."centerShareSnapshot") FILTER (WHERE NOT p."voided"), 0)::bigint AS "paidCenter",
        COALESCE(SUM(p."teacherShareSnapshot") FILTER (WHERE NOT p."voided"), 0)::bigint AS "paidTeacher",
        (COUNT(*) FILTER (WHERE NOT p."voided"))::int AS "paidCount",
        (COUNT(*) FILTER (WHERE p."voided" AND p."voidReason" IS DISTINCT FROM ${CUT_CHANGED_REASON}))::int AS "voidedCount",
        COALESCE(SUM(p."amount") FILTER (WHERE p."voided" AND p."voidReason" IS DISTINCT FROM ${CUT_CHANGED_REASON}), 0)::bigint AS "voidedAmount"
      FROM "Payment" p
      WHERE p."centerId" = ${centerId} AND p."sessionId" = ${sessionId}`,
    db.$queryRaw<{ count: number; students: number; amount: bigint; center: bigint; teacher: bigint }[]>`
      SELECT
        COUNT(*)::int AS "count",
        (COUNT(DISTINCT COALESCE(p."studentProfileId", p."fastNameId")))::int AS "students",
        COALESCE(SUM(r."amount"), 0)::bigint AS "amount",
        COALESCE(SUM(r."centerShareReversed"), 0)::bigint AS "center",
        COALESCE(SUM(r."teacherShareReversed"), 0)::bigint AS "teacher"
      FROM "Refund" r
      JOIN "Payment" p ON p."id" = r."paymentId"
      WHERE r."centerId" = ${centerId} AND p."centerId" = ${centerId} AND p."sessionId" = ${sessionId}`,
    db.$queryRaw<{ count: number }[]>`
      SELECT COUNT(*)::int AS "count"
      FROM "SessionAttendee" a
      WHERE a."centerId" = ${centerId} AND a."sessionId" = ${sessionId}
        AND a."attendanceStatus" IN ('PRESENT', 'LATE')
        AND NOT EXISTS (
          SELECT 1 FROM "Payment" p
          WHERE p."sessionAttendeeId" = a."id" AND NOT p."voided" AND NOT p."refunded"
        )`,
    db.sessionAttendee.groupBy({
      by: ["attendanceStatus", "isDropIn"],
      where: { centerId, sessionId, studentProfileId: { not: null } },
      _count: { attendanceStatus: true },
    }),
    // A name taken off the session is ABSENT, and counted nowhere (D-ADD8-5).
    db.sessionAttendee.count({ where: { centerId, sessionId, fastNameId: { not: null }, attendanceStatus: { not: "ABSENT" } } }),
    db.session.findFirst({
      where: { centerId, id: sessionId },
      select: { priceSnapshot: true, closedAt: true },
    }),
  ]);

  // T5: one rule decides Absent vs "Not arrived" (lib/attendance-rules.ts).
  const closed = Boolean(session?.closedAt);
  const counts = { PRESENT: 0, LATE: 0, ABSENT: 0, NOT_ARRIVED: 0 };
  for (const group of statusGroups) {
    counts[attendanceDisplay(group, closed)] += group._count.attendanceStatus;
  }
  const paid = paymentRows[0];
  const refunds = refundRows[0];

  return {
    collected: moneyNumber(paid.paid) - moneyNumber(refunds.amount),
    centerShare: moneyNumber(paid.paidCenter) - moneyNumber(refunds.center),
    teacherShare: moneyNumber(paid.paidTeacher) - moneyNumber(refunds.teacher),
    paidCount: paid.paidCount,
    presentCount: counts.PRESENT,
    lateCount: counts.LATE,
    fastCount,
    absentCount: counts.ABSENT,
    notArrivedCount: counts.NOT_ARRIVED,
    sessionClosed: closed,
    refundedCount: refunds.count,
    refundedStudents: refunds.students,
    refundedAmount: moneyNumber(refunds.amount),
    voidedCount: paid.voidedCount,
    voidedAmount: moneyNumber(paid.voidedAmount),
    unpaidCount: unpaidRows[0]?.count ?? 0,
    zeroPriced: session?.priceSnapshot === 0,
    gross: moneyNumber(paid.gross),
    discountCount: paid.discountCount,
    discountCenter: moneyNumber(paid.discountCenter),
    discountTeacher: moneyNumber(paid.discountTeacher),
  };
}

// Z12 (D-Z12): a name pair (English + Arabic), shown through `displayName`.
type PersonName = PersonNameValues;

export type ReceiptVoidLine = {
  paymentId: string;
  studentName: PersonName;
  amount: number;
  voidedAt: Date | null;
  voidedByName: PersonName | null;
  reason: string | null;
};

export type ReceiptRefundLine = {
  paymentId: string;
  studentName: PersonName;
  amount: number;
  refundedAt: Date;
  refundedByName: PersonName | null;
  reason: string;
};

export type ReceiptUnpaidLine = {
  attendeeId: string;
  studentName: PersonName;
  status: "PRESENT" | "LATE";
};

/** Y11 — a non-voided discounted payment, as the receipt lists it. */
export type ReceiptDiscountLine = {
  paymentId: string;
  studentName: PersonName;
  price: number;
  discount: number;
  centerPart: number;
  teacherPart: number;
  /** Z5 — a SPLIT as entered (null for Branch / Teacher, and a split before Z5). */
  splitKind: "PERCENT" | "AMOUNT" | null;
  splitValue: number | null;
  /** What was collected: price − discount. */
  amount: number;
  /** Given back since: the line stays, marked, but is in no discount total (D-AA7-1). */
  refunded: boolean;
};

/** AA6 (D-AA6-4) — one change of the session's branch cut, however many payments it re-recorded. */
export type ReceiptCutChangeLine = {
  id: string;
  from: SessionCut;
  to: SessionCut;
  paymentsResplit: number;
  changedAt: Date;
  changedByName: PersonName | null;
};

export type SessionReceiptLines = {
  /** AA6 — in order; the voids they caused are not in `voids`. */
  cutChanges: ReceiptCutChangeLine[];
  voids: ReceiptVoidLine[];
  refunds: ReceiptRefundLine[];
  unpaid: ReceiptUnpaidLine[];
  discounts: ReceiptDiscountLine[];
};

/**
 * The receipt's named lines (SEC-07, D-06 (a), SEC-19): every voided payment
 * (who, how much, by whom, when, why), every refund, and every PRESENT/LATE
 * attendee with no payment. AA6: a void whose reason is the key `cutChanged`
 * is not listed — the session's `SessionCutChange` rows say it in one line
 * each. Names resolve as everywhere (CLAUDE.md rule 4):
 * the student's centre-local name over their global default — or the fast name
 * (ADD8, `whoName`) — the actor's centre-local `Membership` name over theirs.
 */
export async function sessionReceiptLines(
  db: Db,
  centerId: string,
  sessionId: string,
): Promise<SessionReceiptLines> {
  const studentSelect = {
    firstName: true,
    lastName: true,
    firstNameAr: true,
    lastNameAr: true,
    user: { select: { firstName: true, lastName: true, firstNameAr: true, lastNameAr: true } },
  } as const;
  const [voided, refunds, unpaid, discounted, cutChanges] = await Promise.all([
    db.payment.findMany({
      where: {
        centerId,
        sessionId,
        voided: true,
        OR: [{ voidReason: null }, { voidReason: { not: CUT_CHANGED_REASON } }],
      },
      orderBy: [{ voidedAt: "asc" }, { id: "asc" }],
      select: {
        id: true,
        amount: true,
        voidedAt: true,
        voidedBy: true,
        voidReason: true,
        studentProfile: { select: studentSelect },
        fastName: FAST_NAME_SELECT,
      },
    }),
    db.refund.findMany({
      where: { centerId, payment: { centerId, sessionId } },
      orderBy: [{ refundedAt: "asc" }, { id: "asc" }],
      select: {
        paymentId: true,
        amount: true,
        refundedAt: true,
        refundedBy: true,
        reason: true,
        payment: { select: { studentProfile: { select: studentSelect }, fastName: FAST_NAME_SELECT } },
      },
    }),
    db.sessionAttendee.findMany({
      where: {
        centerId,
        sessionId,
        attendanceStatus: { in: ["PRESENT", "LATE"] },
        payments: { none: { voided: false, refunded: false } },
      },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      select: { id: true, attendanceStatus: true, studentProfile: { select: studentSelect }, fastName: FAST_NAME_SELECT },
    }),
    // Y11 — every non-voided discounted payment, in the order recorded.
    db.payment.findMany({
      where: { centerId, sessionId, voided: false, discountSnapshot: { gt: 0 } },
      orderBy: [{ recordedAt: "asc" }, { id: "asc" }],
      select: {
        id: true,
        priceSnapshot: true,
        discountSnapshot: true,
        discountCenterPartSnapshot: true,
        discountTeacherPartSnapshot: true,
        discountSplitKind: true,
        discountSplitValue: true,
        amount: true,
        refunded: true,
        studentProfile: { select: studentSelect },
        fastName: FAST_NAME_SELECT,
      },
    }),
    db.sessionCutChange.findMany({
      where: { centerId, sessionId },
      orderBy: [{ changedAt: "asc" }, { id: "asc" }],
    }),
  ]);

  const actorIds = [
    ...new Set([
      ...voided.map((row) => row.voidedBy).filter((id): id is string => Boolean(id)),
      ...refunds.map((row) => row.refundedBy),
      ...cutChanges.map((row) => row.changedBy),
    ]),
  ];
  const names = await actorNames(db, centerId, actorIds);

  return {
    cutChanges: cutChanges.map((row) => ({
      id: row.id,
      from: { type: row.fromType, value: row.fromValue },
      to: { type: row.toType, value: row.toValue },
      paymentsResplit: row.paymentsResplit,
      changedAt: row.changedAt,
      changedByName: names.get(row.changedBy) ?? null,
    })),
    voids: voided.map((row) => ({
      paymentId: row.id,
      studentName: whoName(row),
      amount: row.amount,
      voidedAt: row.voidedAt,
      voidedByName: row.voidedBy ? names.get(row.voidedBy) ?? null : null,
      reason: row.voidReason,
    })),
    refunds: refunds.map((row) => ({
      paymentId: row.paymentId,
      studentName: whoName(row.payment),
      amount: row.amount,
      refundedAt: row.refundedAt,
      refundedByName: names.get(row.refundedBy) ?? null,
      reason: row.reason,
    })),
    unpaid: unpaid.map((row) => ({
      attendeeId: row.id,
      studentName: whoName(row),
      status: row.attendanceStatus === "LATE" ? "LATE" : "PRESENT",
    })),
    discounts: discounted.map((row) => ({
      paymentId: row.id,
      studentName: whoName(row),
      price: row.priceSnapshot,
      discount: row.discountSnapshot,
      centerPart: row.discountCenterPartSnapshot,
      teacherPart: row.discountTeacherPartSnapshot,
      splitKind: row.discountSplitKind,
      splitValue: row.discountSplitValue,
      amount: row.amount,
      refunded: row.refunded,
    })),
  };
}

/** AA7 — one student on the one-page receipt. */
export type ReceiptStudentLine = {
  attendeeId: string;
  studentProfileId: string;
  studentName: PersonName;
  status: AttendanceDisplay;
  /** What they paid, net of their discount: the payment that stands, else null. */
  paid: number | null;
  /** The method's name frozen on that payment (BUG1). */
  method: string | null;
  /** Its method was corrected since (BUG1B): the receipt says so. */
  methodCorrected: boolean;
};

/** Everyone on the session's roster, with what stands of their payment (AA7, T18). */
export async function sessionReceiptStudents(
  db: Db,
  centerId: string,
  sessionId: string,
  closed: boolean,
): Promise<ReceiptStudentLine[]> {
  const rows = await db.sessionAttendee.findMany({
    where: { centerId, sessionId, studentProfileId: { not: null } },
    select: {
      id: true,
      studentProfileId: true,
      attendanceStatus: true,
      isDropIn: true,
      studentProfile: {
        select: {
          firstName: true,
          lastName: true,
          firstNameAr: true,
          lastNameAr: true,
          user: { select: { firstName: true, lastName: true, firstNameAr: true, lastNameAr: true } },
        },
      },
      payments: {
        where: { centerId, voided: false, refunded: false },
        select: { amount: true, methodLabelSnapshot: true, _count: { select: { methodCorrections: true } } },
        take: 1,
      },
    },
  });
  return rows.map((row) => ({
    attendeeId: row.id,
    studentProfileId: row.studentProfileId!,
    studentName: localPersonName(row.studentProfile, row.studentProfile?.user),
    status: attendanceDisplay(row, closed),
    paid: row.payments[0]?.amount ?? null,
    method: row.payments[0]?.methodLabelSnapshot ?? null,
    methodCorrected: (row.payments[0]?._count.methodCorrections ?? 0) > 0,
  }));
}

/** ADD8 (D-ADD8-5) — one fast name on the receipt: no status, they came. */
export type ReceiptFastLine = Pick<ReceiptStudentLine, "attendeeId" | "paid" | "method" | "methodCorrected"> & { name: PersonName };

/** The receipt's group "Fast attendance", in the order the names were typed. */
export async function sessionReceiptFastNames(db: Db, centerId: string, sessionId: string): Promise<ReceiptFastLine[]> {
  const rows = await db.sessionFastName.findMany({
    where: { centerId, sessionId, removedAt: null },
    orderBy: [{ addedAt: "asc" }, { formId: "asc" }, { position: "asc" }],
    select: {
      name: true,
      attendee: {
        select: {
          id: true,
          payments: {
            where: { centerId, voided: false, refunded: false },
            select: { amount: true, methodLabelSnapshot: true, _count: { select: { methodCorrections: true } } },
            take: 1,
          },
        },
      },
    },
  });
  return rows.flatMap(({ name, attendee }) =>
    attendee
      ? [
          {
            attendeeId: attendee.id,
            name: fastPersonName(name),
            paid: attendee.payments[0]?.amount ?? null,
            method: attendee.payments[0]?.methodLabelSnapshot ?? null,
            methodCorrected: (attendee.payments[0]?._count.methodCorrections ?? 0) > 0,
          },
        ]
      : [],
  );
}

/** Staff names at this centre: the local `Membership` name over the global one. */
export async function actorNames(
  db: Db,
  centerId: string,
  userIds: string[],
): Promise<Map<string, PersonName>> {
  if (userIds.length === 0) return new Map();
  const [users, memberships] = await Promise.all([
    db.user.findMany({
      // BUG4 (D-BUG4-13): someone of KayEdu's with no place at this branch is not named to it.
      where: {
        id: { in: userIds },
        OR: [{ isPlatformAdmin: false }, { memberships: { some: { centerId } } }, { studentProfiles: { some: { centerId } } }],
      },
      select: { id: true, firstName: true, lastName: true, firstNameAr: true, lastNameAr: true },
    }),
    db.membership.findMany({
      where: { centerId, userId: { in: userIds } },
      select: { userId: true, firstName: true, lastName: true, firstNameAr: true, lastNameAr: true },
    }),
  ]);
  const local = new Map(memberships.map((m) => [m.userId, m]));
  return new Map(
    users.map((user) => {
      const membership = local.get(user.id);
      return [
        user.id,
        localPersonName(membership, user),
      ];
    }),
  );
}

