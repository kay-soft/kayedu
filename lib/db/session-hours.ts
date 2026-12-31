import type { Payment, Prisma, PrismaClient, Session, SessionCutChange } from "@prisma/client";

// Relative imports on purpose — the gates exercise this module directly,
// outside the Next.js runtime (like lib/db/payments.ts and lib/db/sessions.ts).
import { centerCutError, discountedSplit, splitShare, type CenterCutError, type ShareSplit } from "../money.ts";
import { FAST_NAME_SELECT, whoName } from "../fast-name.ts";
import { displayName, type PersonNameValues } from "../person-name.ts";
import { effectiveRoomIds } from "../rooms.ts";
import { CONFLICT_POLICY, dateKey, decideConflicts, findSessionConflicts } from "../scheduling.ts";
import {
  CUT_CHANGED_REASON,
  sameHours,
  scheduledStart,
  sessionHoursError,
  type KeptExamTimes,
  type SessionCut,
  type SessionHoursError,
  type SessionHoursView,
} from "../session-hours.ts";
import { writeAuditRow } from "./audit-row.ts";
import { hoursConflicts } from "./branch-hours.ts";
import { SESSION_DISCOUNT_SELECT } from "./discounts.ts";
import { carryCorrections, firstMethod } from "./method-corrections.ts";
import { notifyExamTimesKept, notifySessionHoursChanged } from "./notifications.ts";
import {
  recordedDiscount,
  recordPayment,
  sessionCut,
  sessionDiscountInput,
  voidPayment,
  voidPaymentForCutChange,
  writePaymentRecordAudit,
} from "./payments.ts";
import { ensureSessionOpenOrAutoClose, WRITE_TRANSACTION_OPTIONS, type SessionClosedReason } from "./session-lifecycle.ts";
import { deriveSessionDisplayStatus, type ConflictConfirmation, type ConflictRefusal, type DatedConflict } from "./sessions.ts";
import { loadSessionOccupancy, slotTakenError, writeConfirmedConflictAudit } from "./slot-conflicts.ts";
import type { AdjustedSettlement } from "./settlements.ts";
import { scopedWhere } from "./tenant-scope.ts";
import type { PaidStudent } from "../validation/sessions.ts";

/**
 * **The one writer for "same session, new hours"** (AA6, T17, T21, D-AA6;
 * docs/00 §5.1 "AA-batch", docs/01 §3). It edits the same `Session` row: no
 * replacement, no `rescheduledToId`, nothing closed. A start more than two
 * hours from the scheduled one, or another date, is `rescheduleSession` (lib/db/sessions.ts),
 * unchanged. Everything below happens in one transaction under the session's
 * **exclusive** lock, so every check-in and payment of this session lands
 * wholly before the change or wholly after it:
 *
 * 1. **Hours** — `lib/session-hours.ts`'s rule (± two hours from the start it
 *    was scheduled at, kept in `scheduledStartTime` by the first change and
 *    never written again — AA13; only the end once it is live; at most eight hours), the R3
 *    conflict contract for the new window, and a class session's original slot
 *    kept in `originalStartTime`/`originalEndTime` so no class edit undoes it.
 * 2. **Its payments**, when the hours change (D-AA6-2): kept (the default —
 *    roster and payments stay on the session), or all voided, one by one
 *    through `voidPayment`, each with its audit row and the T5 reset.
 * 3. **Its cut** (D-AA6-3): the session's own override, for every later
 *    payment; and every payment standing on it is **voided and recorded again**
 *    under the new cut — never edited (CLAUDE.md rule 2) — with the same
 *    price, discount as entered, method, frozen label and collector. A
 *    discount that no longer fits its side's share refuses the whole change,
 *    naming the students; nothing is clamped. One `SessionCutChange` row says
 *    it on the receipt. A settlement needs a closed session and this one is
 *    open, so no claim is ever touched.
 *
 * Refused on a closed, cancelled or moved session. Money is refused in support
 * mode twice: by the action, and by the database on the audit row.
 */

type Tx = Prisma.TransactionClient;

/**
 * A full session can hold a few hundred payments, each voided and recorded on
 * its own, so this write gets longer than a single check-in's 20 seconds.
 */
const HOURS_TRANSACTION_OPTIONS = { ...WRITE_TRANSACTION_OPTIONS, timeout: 120_000 } as const;

export type SessionHoursChange = {
  startTime: string;
  endTime: string;
  /** Omitted: the cut stays as it is. */
  cut?: SessionCut | null;
  /** What happens to the payments already on the session when its hours change. */
  paymentsChoice?: "keep" | "void";
  /** Required with `void` — it goes on every voided payment, never in an audit row (D-20). */
  reason?: string | null;
};

export type SessionHoursActor = {
  centerId: string;
  actorUserId: string;
  /**
   * May void a payment at this branch. Voiding them all needs it, and so does a
   * new cut once there are payments, because each one is voided to be recorded
   * again (D-AA6-6).
   */
  mayVoidPayments: boolean;
};

export type ChangeSessionHoursResult =
  | {
      ok: true;
      session: Session;
      hoursChanged: boolean;
      cutChange: SessionCutChange | null;
      paymentsVoided: number;
      paymentsResplit: number;
      conflicts: DatedConflict[];
    }
  | ConflictRefusal
  /** Whose discount would be more than its side's share under the new cut. */
  | { ok: false; error: "discountExceedsShare"; students: PersonNameValues[] }
  | {
      ok: false;
      error:
        | "notFound"
        | SessionClosedReason
        | SessionHoursError
        | CenterCutError
        | "nothingToChange"
        | "duplicateSlot"
        | "duplicateSlotCancelled"
        | "reasonRequired"
        | "voidNotPermitted"
        | "missingCut"
        | "workspaceCutFixed"
        | "sessionDiscountExceedsShare";
    };

const HOURS_SESSION_SELECT = {
  id: true,
  classGroupId: true,
  isManual: true,
  teacherId: true,
  roomId: true,
  date: true,
  startTime: true,
  endTime: true,
  originalStartTime: true,
  originalEndTime: true,
  scheduledStartTime: true,
  status: true,
  rescheduledToId: true,
  closedAt: true,
  backdatedAt: true,
  timezone: true,
  priceSnapshot: true,
  centerShareType: true,
  centerShareValue: true,
  ...SESSION_DISCOUNT_SELECT,
  extraRooms: { select: { roomId: true } },
  classGroup: { select: { centerShareType: true, centerShareValue: true } },
  center: { select: { kind: true } },
} satisfies Prisma.SessionSelect;

/** The cut a payment of this session freezes now, from a row that carries its class's. */
function effectiveCut(row: {
  classGroupId: string | null;
  centerShareType: SessionCut["type"] | null;
  centerShareValue: number | null;
  classGroup: { centerShareType: SessionCut["type"]; centerShareValue: number } | null;
}): SessionCut | null {
  return sessionCut({
    classGroupId: row.classGroupId,
    centerShareType: row.centerShareType,
    centerShareValue: row.centerShareValue,
    classCenterShareType: row.classGroup?.centerShareType ?? null,
    classCenterShareValue: row.classGroup?.centerShareValue ?? null,
  });
}

/**
 * BUG5 (note 27, D-BUG5-7) — what one student pays for this session, and the
 * branch's and the teacher's part of it, at the full price (a discount comes off
 * later). For the session's own teacher and for staff who may see shares; never
 * for an assistant, a student or a parent.
 *
 * While the session can take a payment: the cut the next one freezes. After
 * that, only what its payments froze (rule 2) — a class's cut of today says
 * nothing about a session already over — and null when none stands, or when they
 * were recorded under different cuts (the receipt then lists each).
 */
export function pricePerStudent(
  session: Parameters<typeof effectiveCut>[0] & {
    priceSnapshot: number;
    status: string;
    closedAt: Date | null;
    rescheduledToId: string | null;
    attendees: { payments: { voided: boolean; refunded: boolean; priceSnapshot: number; centerShareSnapshot: number; discountCenterPartSnapshot: number }[] }[];
  },
): ({ price: number } & ShareSplit) | null {
  if (session.status !== "CANCELLED" && session.closedAt === null && session.rescheduledToId === null) {
    const cut = effectiveCut(session);
    return cut && session.priceSnapshot > 0
      ? { price: session.priceSnapshot, ...splitShare(session.priceSnapshot, cut.type, cut.value) }
      : null;
  }
  const frozen = session.attendees
    .flatMap((attendee) => attendee.payments)
    .filter((payment) => !payment.voided && !payment.refunded)
    .map((payment) => ({ price: payment.priceSnapshot, centerShare: payment.centerShareSnapshot + payment.discountCenterPartSnapshot }));
  const [first] = frozen;
  if (!first || frozen.some((row) => row.price !== first.price || row.centerShare !== first.centerShare)) return null;
  return { ...first, teacherShare: first.price - first.centerShare };
}

const STUDENT_NAME_SELECT = {
  firstName: true,
  lastName: true,
  firstNameAr: true,
  lastNameAr: true,
  user: { select: { firstName: true, lastName: true, firstNameAr: true, lastNameAr: true } },
} as const;

/** The payments standing on a session — neither voided nor refunded — in the order recorded, with whose they are. */
export async function activeSessionPayments(db: PrismaClient | Tx, centerId: string, sessionId: string) {
  const rows = await db.payment.findMany({
    where: scopedWhere(centerId, { sessionId, voided: false, refunded: false }),
    orderBy: [{ recordedAt: "asc" }, { id: "asc" }],
    include: { studentProfile: { select: STUDENT_NAME_SELECT }, fastName: FAST_NAME_SELECT },
  });
  return rows.map(({ studentProfile, fastName, ...payment }) => ({
    payment: payment satisfies Payment,
    studentName: whoName({ studentProfile, fastName }),
  }));
}

/** AA6 (T17) — who has paid on a session that cannot be moved yet (D-07), by name in `locale`. */
export async function paidStudents(
  db: PrismaClient | Tx,
  centerId: string,
  sessionId: string,
  locale: string,
): Promise<PaidStudent[]> {
  return (await activeSessionPayments(db, centerId, sessionId)).map(({ payment, studentName }) => ({
    rowId: (payment.studentProfileId ?? payment.fastNameId)!,
    name: displayName(studentName, locale),
    amount: payment.amount,
  }));
}

export async function changeSessionHours(
  db: PrismaClient,
  actor: SessionHoursActor,
  sessionId: string,
  change: SessionHoursChange,
  // `locale` only labels a conflict for display.
  options: { now?: Date; locale: string } & Pick<ConflictConfirmation, "confirmConflicts">,
): Promise<ChangeSessionHoursResult> {
  try {
    return await db.$transaction(
      (tx) => changeHoursIn(tx, actor, sessionId, change, { ...options, now: options.now ?? new Date() }),
      HOURS_TRANSACTION_OPTIONS,
    );
  } catch (error) {
    // Another session of the class took the slot in between (U2's partial unique index).
    if (error instanceof Object && "code" in error && (error as { code?: string }).code === "P2002") {
      return { ok: false, error: "duplicateSlot" };
    }
    throw error;
  }
}

async function changeHoursIn(
  tx: Tx,
  actor: SessionHoursActor,
  sessionId: string,
  change: SessionHoursChange,
  options: { now: Date; locale: string; confirmConflicts: boolean },
): Promise<ChangeSessionHoursResult> {
  const { centerId, actorUserId } = actor;
  const { now } = options;
  const gate = await ensureSessionOpenOrAutoClose(tx, sessionId, centerId, now, { exclusive: true });
  if (gate.status === "missing") return { ok: false, error: "notFound" };
  // Returned, not thrown, so a lazy end-of-day close still commits.
  if (gate.status === "refused") return { ok: false, error: gate.reason };

  // Read after the lock is held: what another desk just changed is what this one sees.
  const session = await tx.session.findFirst({ where: scopedWhere(centerId, { id: sessionId }), select: HOURS_SESSION_SELECT });
  if (!session) return { ok: false, error: "notFound" };

  // ── Every refusal comes before the first write ──────────────────────────
  const before = { startTime: session.startTime, endTime: session.endTime };
  const after = { startTime: change.startTime, endTime: change.endTime };
  const hoursChanged = !sameHours(before, after);
  const live = deriveSessionDisplayStatus(session, now, gate.timeZone) === "LIVE";
  if (hoursChanged) {
    const refused = sessionHoursError(before, after, live, scheduledStart(session));
    if (refused) return { ok: false, error: refused };
  }

  const currentCut = effectiveCut(session);
  let newCut: SessionCut | null = null;
  if (change.cut) {
    // A workspace's cut is 0 by rule (D-W24); nothing here may give it one.
    if (session.center.kind === "PERSONAL") return { ok: false, error: "workspaceCutFixed" };
    if (!currentCut) return { ok: false, error: "missingCut" };
    if (change.cut.type !== currentCut.type || change.cut.value !== currentCut.value) {
      const refused = centerCutError(session.priceSnapshot, change.cut.type, change.cut.value);
      if (refused) return { ok: false, error: refused };
      newCut = change.cut;
    }
  }

  const voidAll = change.paymentsChoice === "void";
  // Voiding is an answer to "the hours changed", never a change of its own.
  if (!hoursChanged && (voidAll || !newCut)) return { ok: false, error: "nothingToChange" };

  if (after.startTime !== before.startTime) {
    const taken = await slotTakenError(tx, centerId, session.classGroupId, session.date, after.startTime);
    if (taken) return { ok: false, error: taken };
  }

  const payments = await activeSessionPayments(tx, centerId, sessionId);
  const toVoid = voidAll ? payments : [];
  const toResplit = newCut && !voidAll ? payments : [];
  if ((toVoid.length > 0 || toResplit.length > 0) && !actor.mayVoidPayments) {
    return { ok: false, error: "voidNotPermitted" };
  }
  const reason = change.reason?.trim() ?? "";
  // The fixed key is no reason of a person's (lib/db/payments.ts refuses it too).
  if (toVoid.length > 0 && (reason.length === 0 || reason === CUT_CHANGED_REASON)) {
    return { ok: false, error: "reasonRequired" };
  }

  if (newCut) {
    const { type, value } = newCut;
    const refusedFor = toResplit.filter(
      ({ payment }) => !discountedSplit(payment.priceSnapshot, type, value, recordedDiscount(payment)?.input ?? null).ok,
    );
    if (refusedFor.length > 0) {
      return { ok: false, error: "discountExceedsShare", students: refusedFor.map((row) => row.studentName) };
    }
    // The session's own discount would refuse every payment from now on.
    const ownDiscount = sessionDiscountInput(session);
    if (ownDiscount && !discountedSplit(session.priceSnapshot, type, value, ownDiscount).ok) {
      return { ok: false, error: "sessionDiscountExceedsShare" };
    }
  }

  let conflicts: DatedConflict[] = [];
  if (hoursChanged) {
    const occupancy = await loadSessionOccupancy(tx, centerId, options.locale, session.date, session.date);
    const clashes = findSessionConflicts(
      {
        classGroupId: session.classGroupId,
        excludeSessionId: session.id,
        teacherId: session.teacherId,
        roomId: session.roomId,
        roomIds: effectiveRoomIds(session.roomId, session.extraRooms.map((extra) => extra.roomId)),
        date: session.date,
        ...after,
      },
      occupancy,
    ).map((conflict) => ({ ...conflict, date: dateKey(session.date) }));
    // AA14 (U2): Overtime and Change hours past the branch's opening hours warn too.
    conflicts = [...(await hoursConflicts(tx, centerId, [{ date: session.date, ...after }])), ...clashes];
    if (decideConflicts(conflicts.length, CONFLICT_POLICY, options.confirmConflicts) === "needsConfirmation") {
      return { ok: false, error: "conflictsNeedConfirmation", conflicts };
    }
  }

  // ── The writes. A refusal from here on is a bug: it throws, and rolls all back ──
  if (hoursChanged) {
    // Only a session the class's schedule made has a slot to keep (D-AA6-5).
    const made = { startTime: session.originalStartTime ?? before.startTime, endTime: session.originalEndTime ?? before.endTime };
    const fillsSlot = session.classGroupId !== null && !session.isManual && !sameHours(made, after);
    await tx.session.update({
      where: { id: sessionId },
      data: {
        ...after,
        originalStartTime: fillsSlot ? made.startTime : null,
        originalEndTime: fillsSlot ? made.endTime : null,
        // Once, on the first change (AA13): the column itself, or what it would have been.
        scheduledStartTime: scheduledStart(session),
      },
    });
  }

  for (const { payment } of toVoid) {
    const voided = await voidPayment(tx, centerId, payment.id, reason, actorUserId, { now });
    if (!voided.ok) throw new Error(`changeSessionHours: payment ${payment.id} could not be voided (${voided.error}).`);
    await auditVoid(tx, actor, voided.payment, voided.adjustedSettlements, "session.hours.change");
  }

  let cutChange: SessionCutChange | null = null;
  if (newCut && currentCut) {
    await tx.session.update({
      where: { id: sessionId },
      data: { centerShareType: newCut.type, centerShareValue: newCut.value },
    });
    cutChange = await tx.sessionCutChange.create({
      data: {
        centerId,
        sessionId,
        fromType: currentCut.type,
        fromValue: currentCut.value,
        toType: newCut.type,
        toValue: newCut.value,
        paymentsResplit: toResplit.length,
        changedBy: actorUserId,
        changedAt: now,
      },
    });
    await writeAuditRow(tx, {
      centerId,
      actorUserId,
      action: "session.cut.change",
      entityType: "Session",
      entityId: sessionId,
      before: { centerShareType: currentCut.type, centerShareValue: currentCut.value },
      after: {
        centerShareType: newCut.type,
        centerShareValue: newCut.value,
        sessionId,
        paymentsResplit: toResplit.length,
      },
    });
    for (const { payment } of toResplit) await resplitPayment(tx, actor, payment, now);
  }

  if (hoursChanged) {
    await writeAuditRow(tx, {
      centerId,
      actorUserId,
      action: "session.hours.change",
      entityType: "Session",
      entityId: sessionId,
      before,
      after: {
        ...after,
        sessionId,
        paymentsVoided: toVoid.length,
        paymentsKept: payments.length - toVoid.length,
      },
    });
    if (options.confirmConflicts) {
      await writeConfirmedConflictAudit(tx, {
        centerId,
        actorUserId,
        entityType: "Session",
        entityId: sessionId,
        context: "session.hours.change",
        conflicts,
      });
    }
    // D-AA6-7: whoever was coming hears the new time; nobody does mid-session.
    if (!live) await notifySessionHoursChanged(tx, centerId, sessionId, now);
    // FIX1 (D-FIX1-3): its online exam stays where it is, and its teacher is told so, mid-session too.
    await notifyExamTimesKept(tx, { centerId, sessionId, actorUserId, now });
  }

  return {
    ok: true,
    session: await tx.session.findUniqueOrThrow({ where: { id: sessionId } }),
    hoursChanged,
    cutChange,
    paymentsVoided: toVoid.length,
    paymentsResplit: toResplit.length,
    conflicts,
  };
}

/**
 * One payment under the new cut: voided with the fixed key, then recorded again
 * through `recordPayment`. It stays the collector's payment (`recordedBy`) —
 * they took the money and gave the discount; the audit rows name who changed
 * the cut. BUG1B: the new row is recorded with the method the old one was first
 * recorded with, then gets the old one's corrections, so it ends on the same
 * method and its history is not lost (D-BUG1B-7).
 */
async function resplitPayment(tx: Tx, actor: SessionHoursActor, payment: Payment, now: Date): Promise<void> {
  const voided = await voidPaymentForCutChange(tx, actor.centerId, payment.id, actor.actorUserId);
  if (!voided.ok) throw new Error(`changeSessionHours: payment ${payment.id} could not be voided (${voided.error}).`);
  await auditVoid(tx, actor, voided.payment, voided.adjustedSettlements, "session.cut.change");
  const first = await firstMethod(tx, payment);
  const recorded = await recordPayment(
    tx,
    actor.centerId,
    payment.sessionAttendeeId,
    first.paymentMethodId,
    payment.recordedBy,
    { now, replaces: { ...payment, ...first } },
  );
  if (!recorded.ok) throw new Error(`changeSessionHours: payment ${payment.id} could not be recorded again (${recorded.error}).`);
  await carryCorrections(tx, actor.centerId, payment.id, recorded.payment.id);
  await writePaymentRecordAudit(tx, actor.centerId, actor.actorUserId, recorded.payment);
}

/** The `payment.void` row every void writes, and one `settlement.adjust` per settlement it lowered. */
async function auditVoid(
  tx: Tx,
  actor: SessionHoursActor,
  payment: Payment,
  adjusted: AdjustedSettlement[],
  trigger: "session.hours.change" | "session.cut.change",
): Promise<void> {
  const row = { centerId: actor.centerId, actorUserId: actor.actorUserId };
  await writeAuditRow(tx, {
    ...row,
    action: "payment.void",
    entityType: "Payment",
    entityId: payment.id,
    before: { amount: payment.amount, voided: false },
    after: { voided: true, trigger, sessionId: payment.sessionId },
  });
  for (const { settlement, previousTotal } of adjusted) {
    await writeAuditRow(tx, {
      ...row,
      action: "settlement.adjust",
      entityType: "Settlement",
      entityId: settlement.id,
      before: { totalAmount: previousTotal },
      after: { totalAmount: settlement.totalAmount, trigger: "payment.void", paymentId: payment.id },
    });
  }
}

/** What the dialog opens on, from a row any page already reads. */
export function sessionHoursView(
  session: {
    id: string;
    date: Date;
    startTime: string;
    endTime: string;
    scheduledStartTime: string | null;
    originalStartTime: string | null;
    classGroupId: string | null;
    priceSnapshot: number;
    centerShareType: SessionCut["type"] | null;
    centerShareValue: number | null;
    classGroup: { centerShareType: SessionCut["type"]; centerShareValue: number } | null;
  },
  facts: { live: boolean; activePayments: number; canVoid: boolean; canChangeCut: boolean; exams: KeptExamTimes[] },
): SessionHoursView {
  const cut = facts.canChangeCut ? effectiveCut(session) : null;
  return {
    sessionId: session.id,
    date: dateKey(session.date),
    startTime: session.startTime,
    endTime: session.endTime,
    scheduledStartTime: scheduledStart(session),
    live: facts.live,
    cut,
    ...(cut ? { price: session.priceSnapshot } : {}),
    activePayments: facts.activePayments,
    canVoid: facts.canVoid,
    exams: facts.exams,
  };
}
