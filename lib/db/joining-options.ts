import type { Prisma, PrismaClient, SessionBookingMode } from "@prisma/client";

// Relative imports on purpose — `scripts/lib/bug2-cases.ts` (check:enrollment,
// check:approvals) exercises this module outside the Next.js runtime.
import {
  JOINING_LEFT_REASONS,
  bookingStep,
  joiningToken,
  joiningTotal,
  type JoiningLeftReason,
  type JoiningNumbers,
  type JoiningReport,
  type JoiningStep,
  type JoiningSteps,
} from "../joining-options.ts";
import { writeAuditRow } from "./audit-row.ts";
import { confirmReservation, rejectReservation } from "./reservations.ts";
import { confirmBooking, rejectBooking } from "./session-bookings.ts";
import { WRITE_TRANSACTION_OPTIONS } from "./session-lifecycle.ts";
import { BOOKABLE_NOW_SELECT, BOOKABLE_SESSION, isBookableNow, lockSessionRow } from "./session-seats.ts";
import { scopedWhere } from "./tenant-scope.ts";
import { isOptionalSession } from "../session-kinds.ts";

/**
 * BUG2 (note 3, D-BUG2-3 … -6) — the waiting requests a change of the joining
 * options answers (the rule is `lib/joining-options.ts`).
 *
 * Everything runs on the option's own transaction, under the class's (or the
 * revision's) row lock: the option is read, the waiting requests are counted,
 * and the change is refused with the numbers until the person confirmed exactly
 * those. So two people changing the option at the same moment answer each
 * request once, and nobody approves more than they were shown.
 *
 * Each request goes through its normal writer — the same blocks, seats, locks,
 * notice and audit row as a press in Approvals — oldest first. One that cannot
 * be approved stays waiting, and is counted with its reason.
 *
 * A decline differs from a press in one thing (D-BUG2-9): no person refused it,
 * so it starts no 7-day wait and its notice says that requests are closed for
 * now (`via: "joiningOption"` on the writer).
 */

type Tx = Prisma.TransactionClient;
type Target = { classGroupId: string } | { sessionId: string };

/** Who is changing the option, and what they agreed to. */
export type JoiningAgreement = {
  /** They may approve and decline requests (`approvals.manage`). */
  canResolve: boolean;
  /** The numbers they confirmed (`joiningToken`); null = not asked yet. */
  confirmed: string | null;
};

export type JoiningRefusal = {
  ok: false;
  error: "joiningNeedsConfirmation" | "joiningNotAllowed";
  joining: JoiningNumbers;
};

/** A long queue is still one save: longer than an ordinary write may take. */
export const JOINING_TRANSACTION_OPTIONS = { ...WRITE_TRANSACTION_OPTIONS, timeout: 60_000 } as const;

type WaitingRequest = { kind: "enrolment" | "booking"; step: Exclude<JoiningStep, null>; id: string; requestedAt: Date };

/** The requests the steps would answer, oldest first. A booking whose session started has expired: it is not waiting. */
async function waitingRequests(tx: Tx, centerId: string, target: Target, steps: JoiningSteps, now: Date): Promise<WaitingRequest[]> {
  const [reservations, bookings] = await Promise.all([
    steps.enrolments && "classGroupId" in target
      ? tx.reservation.findMany({
          where: scopedWhere(centerId, { classGroupId: target.classGroupId, status: "PENDING" as const }),
          select: { id: true, requestedAt: true },
        })
      : [],
    steps.bookings
      ? tx.sessionBooking.findMany({
          where: scopedWhere(centerId, {
            status: "PENDING" as const,
            session: {
              ...BOOKABLE_SESSION,
              // A revision of the class has its own booking option: the class's never answers for it.
              ...("classGroupId" in target ? { classGroupId: target.classGroupId, kind: "REGULAR" as const } : { id: target.sessionId }),
            },
          }),
          select: { id: true, requestedAt: true, session: { select: BOOKABLE_NOW_SELECT } },
        })
      : [],
  ]);
  return [
    ...reservations.map((row): WaitingRequest => ({ kind: "enrolment", step: steps.enrolments!, id: row.id, requestedAt: row.requestedAt })),
    ...bookings
      .filter((row) => isBookableNow(row.session, now))
      .map((row): WaitingRequest => ({ kind: "booking", step: steps.bookings!, id: row.id, requestedAt: row.requestedAt })),
  ].sort((a, b) => a.requestedAt.getTime() - b.requestedAt.getTime() || (a.id < b.id ? -1 : 1));
}

function numbersOf(waiting: readonly WaitingRequest[]): JoiningNumbers {
  const count = (kind: WaitingRequest["kind"], step: WaitingRequest["step"]) =>
    waiting.filter((request) => request.kind === kind && request.step === step).length;
  return {
    approveEnrolments: count("enrolment", "approve"),
    approveBookings: count("booking", "approve"),
    declineEnrolments: count("enrolment", "decline"),
    declineBookings: count("booking", "decline"),
  };
}

/**
 * Asked under the row lock, before anything is written: the requests to answer
 * after the save, or the refusal that carries their numbers.
 */
export async function askJoining(
  tx: Tx,
  centerId: string,
  target: Target,
  steps: JoiningSteps,
  agreement: JoiningAgreement | undefined,
  now: Date,
): Promise<{ ok: true; waiting: WaitingRequest[] } | JoiningRefusal> {
  if (!steps.enrolments && !steps.bookings) return { ok: true, waiting: [] };
  const waiting = await waitingRequests(tx, centerId, target, steps, now);
  const numbers = numbersOf(waiting);
  if (joiningTotal(numbers) === 0) return { ok: true, waiting: [] };
  // Answering requests is the Approvals permission, whichever screen it is done from.
  if (!agreement?.canResolve) return { ok: false, error: "joiningNotAllowed", joining: numbers };
  if (agreement.confirmed !== joiningToken(numbers)) return { ok: false, error: "joiningNeedsConfirmation", joining: numbers };
  return { ok: true, waiting };
}

const leftReason = (error: string): JoiningLeftReason =>
  (JOINING_LEFT_REASONS as readonly string[]).includes(error) ? (error as JoiningLeftReason) : "other";

/** Answers the requests `askJoining` returned, on the transaction that saved the option. */
export async function answerWaiting(
  tx: Tx,
  centerId: string,
  waiting: readonly WaitingRequest[],
  actorUserId: string,
  now: Date,
): Promise<JoiningReport> {
  const report: JoiningReport = { approved: 0, declined: 0, left: [] };
  const left = new Map<JoiningLeftReason, number>();
  for (const request of waiting) {
    const result = await answerOne(tx, centerId, request, actorUserId, now);
    if (result === null) {
      if (request.step === "approve") report.approved += 1;
      else report.declined += 1;
    } else if (result !== "notPending") {
      // "notPending": the student withdrew it, or someone answered it, a moment ago.
      const reason = leftReason(result);
      left.set(reason, (left.get(reason) ?? 0) + 1);
    }
  }
  report.left = [...left].map(([reason, count]) => ({ reason, count })).sort((a, b) => b.count - a.count);
  return report;
}

/** One request through its own writer; null = answered, otherwise why not. */
async function answerOne(tx: Tx, centerId: string, request: WaitingRequest, actorUserId: string, now: Date): Promise<string | null> {
  if (request.kind === "booking") {
    const write = request.step === "approve" ? confirmBooking : rejectBooking;
    const result = await write(tx, centerId, request.id, actorUserId, { via: "joiningOption", now });
    return result.ok ? null : result.error;
  }
  if (request.step === "approve") {
    const result = await confirmReservation(tx, centerId, request.id, actorUserId);
    if (!result.ok) return result.error;
    await auditReservation(tx, centerId, request.id, actorUserId, "reservation.confirm", { status: "CONFIRMED", enrollmentId: result.enrollment?.id ?? null });
    return null;
  }
  const result = await rejectReservation(tx, centerId, request.id, actorUserId, { via: "joiningOption" });
  if (!result.ok) return result.error;
  await auditReservation(tx, centerId, request.id, actorUserId, "reservation.reject", { status: "REJECTED" });
  return null;
}

/** The row a press in Approvals writes, marked as coming from the option. */
function auditReservation(tx: Tx, centerId: string, id: string, actorUserId: string, action: string, after: Prisma.InputJsonObject) {
  return writeAuditRow(tx, {
    centerId,
    actorUserId,
    action,
    entityType: "Reservation",
    entityId: id,
    before: { status: "PENDING" },
    after: { ...after, via: "joiningOption" },
  });
}

/** What the option's own audit row carries: numbers and reasons, never a person. */
export function joiningAudit(report: JoiningReport): Prisma.InputJsonObject {
  return { approved: report.approved, declined: report.declined, left: Object.fromEntries(report.left.map((row) => [row.reason, row.count])) };
}

// ── A revision's own booking ────────────────────────────────────────────────

export type ChangeRevisionBookingResult =
  | { ok: true; joining: JoiningReport | null }
  | JoiningRefusal
  | { ok: false; error: "notFound" | "sessionUnavailable" };

/**
 * BUG2 (D-BUG2-5): changes how students book one revision (Y16's own option,
 * until now fixed when it was made), and answers what was waiting. Only while it
 * can still be booked: not started, ended, cancelled or moved. Its price, seats
 * and accepted bookings are not touched. Audited `session.booking.update`.
 */
export async function changeRevisionBooking(
  db: PrismaClient,
  centerId: string,
  sessionId: string,
  mode: SessionBookingMode,
  options: { actorUserId: string; joining?: JoiningAgreement; now?: Date },
): Promise<ChangeRevisionBookingResult> {
  const now = options.now ?? new Date();
  return db.$transaction(async (tx): Promise<ChangeRevisionBookingResult> => {
    // Enrolment takes no seat in a revision, so its own row is the only lock (Y16).
    if (!(await lockSessionRow(tx, centerId, sessionId))) return { ok: false, error: "notFound" };
    const session = await tx.session.findFirst({
      where: scopedWhere(centerId, { id: sessionId }),
      select: { bookingMode: true, ...BOOKABLE_NOW_SELECT },
    });
    if (!session || !isOptionalSession(session)) return { ok: false, error: "notFound" };
    if (!isBookableNow(session, now)) return { ok: false, error: "sessionUnavailable" };
    const before = session.bookingMode ?? "OFF";
    if (before === mode) return { ok: true, joining: null };

    const asked = await askJoining(tx, centerId, { sessionId }, { enrolments: null, bookings: bookingStep(before, mode) }, options.joining, now);
    if (!asked.ok) return asked;
    await tx.session.updateMany({ where: scopedWhere(centerId, { id: sessionId }), data: { bookingMode: mode } });
    const joining = asked.waiting.length > 0 ? await answerWaiting(tx, centerId, asked.waiting, options.actorUserId, now) : null;
    await writeAuditRow(tx, {
      centerId,
      actorUserId: options.actorUserId,
      action: "session.booking.update",
      entityType: "Session",
      entityId: sessionId,
      before: { bookingMode: before },
      after: { bookingMode: mode, ...(joining ? { joining: joiningAudit(joining) } : {}) },
    });
    return { ok: true, joining };
  }, JOINING_TRANSACTION_OPTIONS);
}
