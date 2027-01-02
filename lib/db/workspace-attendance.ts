import type { AssessmentType, AttendanceStatus, EnrollmentStatus, Payment, Prisma, PrismaClient, Refund, SessionAttendee } from "@prisma/client";

// Relative imports on purpose: `npm run check:workspaces` runs this module
// directly, outside the Next.js runtime. The client is injected.
import { attendanceDisplay } from "../attendance-rules.ts";
import { expectedAt } from "../expected-at.ts";
import { changeAttendanceStatus, createAttendance, findAttendee, recheckInAttendee } from "./attendance.ts";
import { writeAuditRow } from "./audit-row.ts";
import { askAtDoor, letInAnyway, refuseEntry } from "./entry-decisions.ts";
import { notLetInAt } from "./required-entry.ts";
import { entryAbout, type EntryQuestion } from "../required-entry.ts";
import { correctPaymentMethod, moneyRow, rowMethodsOf, sessionSaleMethods, type MethodCorrectionInput, type MethodCorrectionResult } from "./method-corrections.ts";
import { singleMethod, type RowMethod } from "../method-correction.ts";
import { listActivePaymentMethods } from "./payment-methods.ts";
import { recordPayment, voidPayment, writePaymentRecordAudit, type RecordPaymentResult } from "./payments.ts";
import { WORKSPACE_PAYMENT_METHOD_NAME } from "./platform.ts";
import { refundPayment } from "./refunds.ts";
import {
  closeSession,
  sessionTimeZone,
  SessionClosedError,
  type SessionClosedReason,
  WRITE_TRANSACTION_OPTIONS,
} from "./session-lifecycle.ts";
import { scopedWhere } from "./tenant-scope.ts";
import {
  authorizeWrite,
  workspaceCan,
  type WorkspaceAccess,
  type WorkspaceAuthError,
  type WorkspaceCapability,
} from "./workspaces.ts";
import type { AssistantPermission } from "../assistant-catalog.ts";
import { assistantCan, assistantWorkspaceFloor, onBehalfOf, resolveAssistantActing } from "./assistant-acting.ts";
import {
  earlierSalesOfAttendee,
  sellSessionWorkbooksOrThrow,
  SessionWorkbookRefusal,
  type SessionSaleError,
  type SessionSalesOutcome,
} from "./session-workbooks.ts";
import type { WorkbookPurchase } from "../validation/workbooks.ts";

/**
 * Check-in and payments in a PERSONAL workspace (W8c, D-W23, D-W24, D-W40;
 * docs/02-architecture.md §18). **Thin wrappers over the unchanged branch
 * engine** — `createAttendance`, `recheckInAttendee` and
 * `changeAttendanceStatus` (lib/db/attendance.ts), `recordPayment` and
 * `voidPayment` (lib/db/payments.ts), `refundPayment` (lib/db/refunds.ts) and
 * `closeSession` (lib/db/session-lifecycle.ts). Nothing here computes money:
 * the snapshot, the one-active-payment rule (SEC-05), void ≠ refund (SEC-12),
 * the R2 closure guard and the T5 reset are the engine's, and the split is
 * `lib/money.ts`'s on the forced PERCENTAGE 0 cut (D-W38), so the centre share
 * is 0 and the teacher share is the amount (CLAUDE.md rule 15).
 *
 * What a wrapper adds is only the workspace's authority, re-run from the ids
 * on every call (a direct call can never skip it):
 *
 * - `authorizeWrite` — the workspace resolved for the **actor** (owning it),
 *   `workspaceCan` with `workspace.attendance.manage` (check-in, corrections,
 *   close) or `workspace.payments.manage` (record, void, refund), and
 *   `assertWorkspaceWritable` (premium now, not archived). Reads need none of
 *   it beyond `resolveWorkspaceAccess`.
 * - `teacherUserId` must be the workspace's owner. It is a separate argument
 *   from the actor (D-W40 item 7). The actor is that owner, or — since W8d
 *   (D-W41 items 9, 10) — the teacher's assistant: resolved fresh
 *   (`resolveAssistantActing`), decided by `assistantCan` (`checkin.workspace`
 *   for check-in, corrections and close; `payments.workspace` for record, void
 *   and refund, and for the Absent switch's void), then the **teacher's own**
 *   `authorizeWrite`, and only on a session within the assistant's floor (the
 *   teacher's `teacherHistoryDays`, D-W19). Every audit row an assistant's
 *   write produces — the wrapper's and the engine's — carries
 *   `onBehalfOfUserId` = the teacher (D-W18), on the same transaction.
 * - **Enrolled students only** (D-W40 item 4): a student with no ACTIVE
 *   enrolment in the session's class is refused (`notEnrolled`) — there are
 *   no walk-ins in a workspace. **Re-decided at AA10 (D-AA10-6):** a student
 *   registered for the session through the workspace's registration link (a
 *   CONFIRMED booking) is checked in too, as a drop-in on that one session —
 *   which is how a one-time session takes a check-in at all.
 * - The payment method is the workspace's one hidden "Cash"
 *   (`WORKSPACE_PAYMENT_METHOD_NAME`), resolved here — never posted.
 *
 * Audit rows are the branches' own (D-W40 item 8): `payment.record`,
 * `payment.void`, `payment.refund`, `attendance.correct` (written by the
 * engine) and `session.close`, ids and amounts only (D-20), on the change's
 * own transaction. A first check-in is not audited, as at a branch.
 */

type Db = PrismaClient | Prisma.TransactionClient;

const ACTIVE: EnrollmentStatus = "ACTIVE";

/**
 * Who acts, and for whom (D-W40 item 7). The teacher's own write: both are the
 * owner. **An assistant's write (W8d, D-W41 items 9, 10):** `actorUserId` is
 * the assistant, `teacherUserId` the teacher whose workspace it is.
 */
export type WorkspaceActor = { actorUserId: string; teacherUserId: string };

export type WorkspaceSessionError =
  | WorkspaceAuthError
  | SessionClosedReason
  | "notEnrolled"
  /** UP2: their record was switched off while the page was open. */
  | "studentInactive"
  | "alreadyCheckedIn"
  | "notCheckedIn"
  | "reasonRequired"
  | "voidConfirmationRequired"
  // ADD5: what was required to enter is not done (the question comes with it); it is done meanwhile.
  | "requiredNotDone"
  | "entryNotNeeded";

/** The assistant key that stands for each workspace capability an assistant may exercise (D-W41 item 9). */
const ASSISTANT_KEY_FOR: Partial<Record<WorkspaceCapability, AssistantPermission>> = {
  "workspace.attendance.manage": "checkin.workspace",
  "workspace.payments.manage": "payments.workspace",
};

export type WorkspaceAuthorized = {
  ok: true;
  access: WorkspaceAccess;
  /** The assistant's read floor (the teacher's `teacherHistoryDays`), or null for the teacher's own write. */
  floor: Date | null;
  /** Whether this actor may also void (the Absent switch on a paid student). */
  mayPay: boolean;
  /** D-W18: the teacher, on an assistant's write; null on the teacher's own. */
  onBehalfOfUserId: string | null;
};

/**
 * The gate every writer below opens with, re-run from the ids on every call.
 *
 * - **The teacher** (actor = teacher): `authorizeWrite` for the actor — owning
 *   the workspace, `workspaceCan`, `assertWorkspaceWritable` — and the teacher
 *   named must be the owner (a swapped teacher id is not-found).
 * - **An assistant** (W8d): `resolveAssistantActing` from both ids, fresh (an
 *   effective link, the teacher premium now); the workspace must be one the
 *   teacher owns (not-found otherwise); `assistantCan` with the capability's
 *   key (`checkin.workspace` / `payments.workspace` — forbidden without it);
 *   then the **teacher's own** `authorizeWrite` (the teacher's capability, and
 *   premium and "not archived"). Effective = the intersection. Anything an
 *   assistant has no key for (classes, sessions, students, settings, archive)
 *   is forbidden here, and those writers take no `WorkspaceActor` at all.
 */
async function authorize(
  db: Db,
  actor: WorkspaceActor,
  workspaceId: string,
  action: WorkspaceCapability,
  now: Date,
): Promise<WorkspaceAuthorized | { ok: false; error: WorkspaceAuthError }> {
  if (actor.actorUserId === actor.teacherUserId) {
    const auth = await authorizeWrite(db, actor.actorUserId, workspaceId, action, now);
    if (!auth.ok) return auth;
    // The teacher named must own this workspace — a swapped teacher id is not-found.
    if (auth.access.ownerUserId !== actor.teacherUserId) return { ok: false, error: "notFound" };
    return {
      ok: true,
      access: auth.access,
      floor: null,
      mayPay: workspaceCan({ workspace: auth.access }, "workspace.payments.manage"),
      onBehalfOfUserId: null,
    };
  }
  const acting = await resolveAssistantActing(db, { assistantUserId: actor.actorUserId, teacherUserId: actor.teacherUserId, now });
  const workspace = acting?.workspaces.find((entry) => entry.centerId === workspaceId);
  if (!acting || !workspace) return { ok: false, error: "notFound" };
  const key = ASSISTANT_KEY_FOR[action];
  if (!key || !assistantCan(acting, key, workspaceId)) return { ok: false, error: "forbidden" };
  const auth = await authorizeWrite(db, acting.teacherUserId, workspaceId, action, now);
  if (!auth.ok) return auth;
  return {
    ok: true,
    access: auth.access,
    floor: assistantWorkspaceFloor(acting, workspace, now),
    mayPay:
      assistantCan(acting, "payments.workspace", workspaceId) && workspaceCan({ workspace: auth.access }, "workspace.payments.manage"),
    onBehalfOfUserId: onBehalfOf(actor.actorUserId, acting.teacherUserId),
  };
}

/** The workspace's session, by id, or null — scoped by its centre (tenant rule 1). */
function findWorkspaceSession(db: Db, centerId: string, sessionId: string) {
  return db.session.findFirst({
    where: scopedWhere(centerId, { id: sessionId }),
    select: {
      id: true, classGroupId: true, teacherId: true, date: true,
      kind: true, status: true, rescheduledToId: true, startTime: true, timezone: true,
    },
  });
}

/**
 * Z8 (D-Z08 item 4) — the same gate, for the workspace workbook writers
 * (`lib/db/workspace-workbooks.ts`): a sale or its void is
 * `workspace.payments.manage` (`payments.workspace` for an assistant);
 * managing products is `workspace.workbooks.manage`, which no assistant key
 * stands for (`ASSISTANT_KEY_FOR`), so every assistant is forbidden it.
 */
export const authorizeWorkspaceActor = authorize;

/**
 * D-W19 for writes: an assistant acts only on a session they can see — one on
 * or after their floor (the teacher's `teacherHistoryDays`). True when the row
 * is outside it (or missing). The teacher's own writes pass no floor.
 */
async function beforeFloor(
  db: Db,
  centerId: string,
  floor: Date | null,
  ref: { sessionId: string } | { attendeeId: string } | { paymentId: string },
): Promise<boolean> {
  if (!floor) return false;
  const row =
    "sessionId" in ref
      ? await db.session.findFirst({ where: scopedWhere(centerId, { id: ref.sessionId }), select: { date: true } })
      : "attendeeId" in ref
        ? (await db.sessionAttendee.findFirst({ where: scopedWhere(centerId, { id: ref.attendeeId }), select: { session: { select: { date: true } } } }))?.session
        : (await db.payment.findFirst({ where: scopedWhere(centerId, { id: ref.paymentId }), select: { session: { select: { date: true } } } }))?.session;
  return !row || row.date.getTime() < floor.getTime();
}

/** The workspace's hidden Cash method (D-W40 item 2), or null if it is missing. */
export function workspacePaymentMethod(db: Db, centerId: string) {
  return db.centerPaymentMethod.findFirst({
    where: { centerId, name: WORKSPACE_PAYMENT_METHOD_NAME, active: true },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
}

// ── Check-in ───────────────────────────────────────────────────────────────

/**
 * AA10 (D-AA10-6): the student holds a CONFIRMED booking for this session —
 * the only booking a workspace has, made through its registration link
 * (`linkBookSession`). Scoped by the workspace's centre; the booking is the
 * account's, the profile the workspace's record of that account.
 */
async function hasConfirmedBooking(db: Db, centerId: string, sessionId: string, studentProfileId: string): Promise<boolean> {
  const profile = await db.studentProfile.findFirst({
    where: scopedWhere(centerId, { id: studentProfileId, active: true }),
    select: { userId: true },
  });
  if (!profile) return false;
  const count = await db.sessionBooking.count({
    where: scopedWhere(centerId, { sessionId, studentId: profile.userId, status: "CONFIRMED" as const }),
  });
  return count > 0;
}

export type WorkspaceCheckInResult =
  | { ok: true; attendee: SessionAttendee }
  | { ok: false; error: WorkspaceSessionError; question?: EntryQuestion };

/** The enrolment that lets a student into this session (D-W40 item 4), or null. */
async function enrolmentHere(db: Db, centerId: string, session: { classGroupId: string | null }, studentProfileId: string) {
  if (!session.classGroupId) return null;
  return db.enrollment.findFirst({
    where: scopedWhere(centerId, {
      classGroupId: session.classGroupId,
      studentProfileId,
      status: ACTIVE,
      studentProfile: { active: true },
    }),
    select: { id: true },
  });
}

/**
 * Checks an enrolled student in (D-W23, D-W40 item 4). The status — PRESENT
 * or LATE — is the engine's, from the clock and the class's late threshold
 * (the settings row's default only when the class has none; R2). A "Not
 * arrived" row (ABSENT on a live session — reset by a void or refund, or
 * corrected to Absent) is checked in again on the same row
 * (`recheckInAttendee`, T5). A checked-in row is `alreadyCheckedIn`.
 *
 * **ADD5 (D-ADD5-6):** an enrolled student who did not do what this session
 * requires answers `requiredNotDone` with the question, once; `letIn` checks
 * them in and says so beside it. "Not let in" is `workspaceRefuseEntry`.
 */
export async function workspaceCheckIn(
  db: PrismaClient,
  actor: WorkspaceActor,
  workspaceId: string,
  input: { sessionId: string; studentProfileId: string; letIn?: boolean },
  now: Date = new Date(),
): Promise<WorkspaceCheckInResult> {
  const auth = await authorize(db, actor, workspaceId, "workspace.attendance.manage", now);
  if (!auth.ok) return { ok: false, error: auth.error };
  const centerId = auth.access.centerId;
  const session = await findWorkspaceSession(db, centerId, input.sessionId);
  if (!session || (auth.floor && session.date < auth.floor)) return { ok: false, error: "notFound" };
  // D-W40 item 4: an ACTIVE enrolment in this session's class — or, since
  // AA10 (D-AA10-6), a CONFIRMED booking for this very session, made through
  // the workspace's registration link. Nobody else: still no walk-in.
  const enrollment = await enrolmentHere(db, centerId, session, input.studentProfileId);
  const booked = enrollment ? false : await hasConfirmedBooking(db, centerId, session.id, input.studentProfileId);
  if (!enrollment && !booked) return { ok: false, error: "notEnrolled" };

  const existing = await findAttendee(db, centerId, session.id, input.studentProfileId);
  if (existing && existing.attendanceStatus !== "ABSENT") return { ok: false, error: "alreadyCheckedIn" };

  // ADD5: asked of the class's own students only, and only for a moment (`askAtDoor`).
  const door = {
    centerId,
    session,
    studentProfileId: input.studentProfileId,
    actorUserId: actor.actorUserId,
    onBehalfOfUserId: auth.onBehalfOfUserId,
    now,
  };
  const question = enrollment ? await askAtDoor(db, door) : null;
  if (question && !input.letIn) return { ok: false, error: "requiredNotDone", question };
  if (question && enrollment) {
    try {
      const letIn = await letInAnyway(
        db,
        { ...door, about: entryAbout(question.missing) },
        existing ? { recheck: { attendeeId: existing.id } } : { create: { enrollmentId: enrollment.id, isDropIn: false } },
      );
      if (!letIn.ok) return { ok: false, error: letIn.error === "branchPaused" ? "forbidden" : letIn.error };
      return { ok: true, attendee: letIn.attendee };
    } catch (error) {
      if (await isCheckedIn(db, centerId, session.id, input.studentProfileId)) return { ok: false, error: "alreadyCheckedIn" };
      throw error;
    }
  }

  if (existing) {
    const again = await recheckInAttendee(
      db,
      { centerId, attendeeId: existing.id, recordedBy: actor.actorUserId },
      { now, onBehalfOfUserId: auth.onBehalfOfUserId },
    );
    if (!again.ok) return { ok: false, error: again.error === "branchPaused" ? "forbidden" : again.error };
    return { ok: true, attendee: again.attendee };
  }
  try {
    const attendee = await createAttendance(
      db,
      {
        centerId,
        sessionId: session.id,
        studentProfileId: input.studentProfileId,
        // A booked student is a drop-in on this one session; the engine links the booking (`sessionAttendeeId`).
        enrollmentId: enrollment?.id ?? null,
        isDropIn: !enrollment,
        recordedBy: actor.actorUserId,
      },
      { now },
    );
    return { ok: true, attendee };
  } catch (error) {
    if (error instanceof SessionClosedError) {
      return { ok: false, error: error.reason === "branchPaused" ? "forbidden" : error.reason };
    }
    // Two taps at once: the (session, student) key let one row in.
    if (await findAttendee(db, centerId, session.id, input.studentProfileId)) return { ok: false, error: "alreadyCheckedIn" };
    throw error;
  }
}

/** In, by another tap or another device, while this one was asking. */
async function isCheckedIn(db: Db, centerId: string, sessionId: string, studentProfileId: string): Promise<boolean> {
  const row = await findAttendee(db, centerId, sessionId, studentProfileId);
  return row !== null && row.attendanceStatus !== "ABSENT";
}

/**
 * ADD5 (D-ADD5-7): **Not let in**, in a workspace — the same authority as the
 * check-in it answers. No attendance and no payment (`refuseEntry`).
 */
export async function workspaceRefuseEntry(
  db: PrismaClient,
  actor: WorkspaceActor,
  workspaceId: string,
  input: { sessionId: string; studentProfileId: string },
  now: Date = new Date(),
): Promise<{ ok: true } | { ok: false; error: WorkspaceSessionError }> {
  const auth = await authorize(db, actor, workspaceId, "workspace.attendance.manage", now);
  if (!auth.ok) return { ok: false, error: auth.error };
  const centerId = auth.access.centerId;
  const session = await findWorkspaceSession(db, centerId, input.sessionId);
  if (!session || (auth.floor && session.date < auth.floor)) return { ok: false, error: "notFound" };
  if (!(await enrolmentHere(db, centerId, session, input.studentProfileId))) return { ok: false, error: "notEnrolled" };
  const refused = await refuseEntry(db, {
    centerId,
    session,
    studentProfileId: input.studentProfileId,
    actorUserId: actor.actorUserId,
    onBehalfOfUserId: auth.onBehalfOfUserId,
    now,
  });
  if (!refused.ok) return { ok: false, error: refused.error };
  return { ok: true };
}

// ── Correction (and the Absent switch) ────────────────────────────────────

export type WorkspaceAttendanceChangeResult =
  | { ok: true; attendee: SessionAttendee; voidedPayment: Payment | null }
  | { ok: false; error: WorkspaceSessionError };

/**
 * A changed mark on a checked-in row, live sessions only (R2) — the engine's
 * `changeAttendanceStatus`, with its change row and `attendance.correct`
 * audit. **The Absent switch** on a student holding an active payment voids
 * it in the same transaction (with its `payment.void` row), needs a reason,
 * and needs `workspace.payments.manage` as well — a status change never voids
 * money its actor could not void directly. `confirmVoid: false` (the roster's
 * Absent button, before its dialog) refuses a switch that would void, so a void
 * never happens unannounced; a direct call that omits it is the engine's rule.
 */
export async function workspaceSetAttendance(
  db: PrismaClient,
  actor: WorkspaceActor,
  workspaceId: string,
  input: {
    sessionId: string;
    studentProfileId: string;
    status: AttendanceStatus;
    reason?: string | null;
    confirmVoid?: boolean;
  },
  now: Date = new Date(),
): Promise<WorkspaceAttendanceChangeResult> {
  const auth = await authorize(db, actor, workspaceId, "workspace.attendance.manage", now);
  if (!auth.ok) return { ok: false, error: auth.error };
  const centerId = auth.access.centerId;
  const session = await findWorkspaceSession(db, centerId, input.sessionId);
  if (!session || (auth.floor && session.date < auth.floor)) return { ok: false, error: "notFound" };
  const existing = await findAttendee(db, centerId, session.id, input.studentProfileId);
  if (!existing) return { ok: false, error: "notCheckedIn" };
  if (input.status === "ABSENT" && input.confirmVoid === false) {
    const active = await db.payment.count({
      where: scopedWhere(centerId, { sessionAttendeeId: existing.id, voided: false, refunded: false }),
    });
    if (active > 0) return { ok: false, error: "voidConfirmationRequired" };
  }

  const result = await changeAttendanceStatus(
    db,
    {
      centerId,
      attendeeId: existing.id,
      status: input.status,
      changedBy: actor.actorUserId,
      reason: input.reason ?? null,
      // The Absent switch voids only for an actor who may void directly:
      // the teacher's capability, and for an assistant `payments.workspace` too.
      mayVoidPayment: auth.mayPay,
    },
    { now, onBehalfOfUserId: auth.onBehalfOfUserId },
  );
  if (!result.ok) {
    if (result.error === "voidNotPermitted") return { ok: false, error: "forbidden" };
    return { ok: false, error: result.error };
  }
  return { ok: true, attendee: result.attendee, voidedPayment: result.voidedPayment };
}

// ── Money ──────────────────────────────────────────────────────────────────

export type WorkspaceRecordPaymentResult =
  | { ok: true; payment: Payment; workbooks: SessionSalesOutcome | null }
  | {
      ok: false;
      error: WorkspaceAuthError | Extract<RecordPaymentResult, { ok: false }>["error"] | "workbookRefused";
      /** Z8 — the refused workbook part (`lib/db/session-workbooks.ts`); nothing was recorded. */
      workbookError?: SessionSaleError;
    };

/**
 * Records the payment of a checked-in (PRESENT/LATE) student — the engine's
 * `recordPayment`, unchanged: the amount is the session's price as read under
 * the locks (no amount is ever posted), the cut is the session's or class's
 * PERCENTAGE 0, frozen with the method's label. Audited `payment.record` on
 * the same transaction. Authority is re-checked inside that transaction.
 *
 * **Z8 (D-Z08 item 3) — "Bought …" at the payment.** The ticked workbooks and
 * codes products (`purchases`) are sold on the **same** transaction, Y14's
 * way (`sellSessionWorkbooksOrThrow`): to this roster row's student, with the
 * hidden Cash method, at the forced 0 cut, each sale's audit row carrying
 * `onBehalfOfUserId` for an assistant. Out of stock skips that workbook
 * only (`workbooks.outOfStock`); any other refusal rolls the payment back
 * with it (`workbookRefused`). The sale stays a separate record (D-Y14 item 5).
 * The same form sent again (`mutationId`) answers with the payment and the
 * sales it already recorded (D-OF-FIX1).
 */
export async function workspaceRecordPayment(
  db: PrismaClient,
  actor: WorkspaceActor,
  workspaceId: string,
  input: { attendeeId: string; purchases?: readonly WorkbookPurchase[]; mutationId?: string | null },
  now: Date = new Date(),
): Promise<WorkspaceRecordPaymentResult> {
  try {
    return await db.$transaction(async (tx): Promise<WorkspaceRecordPaymentResult> => {
      const auth = await authorize(tx, actor, workspaceId, "workspace.payments.manage", now);
      if (!auth.ok) return { ok: false, error: auth.error };
      const centerId = auth.access.centerId;
      if (await beforeFloor(tx, centerId, auth.floor, { attendeeId: input.attendeeId })) return { ok: false, error: "notFound" };
      const method = await workspacePaymentMethod(tx, centerId);
      if (!method) return { ok: false, error: "invalidMethod" };
      // Y11 (D-Y11 item 11): no discounts in a workspace — explicitly none.
      const recorded = await recordPayment(tx, centerId, input.attendeeId, method.id, actor.actorUserId, {
        now,
        discount: { mode: "none" },
      });
      if (recorded.ok) await writePaymentRecordAudit(tx, centerId, actor.actorUserId, recorded.payment, auth.onBehalfOfUserId);
      const purchases = input.purchases ?? [];
      if (!recorded.ok) {
        if (recorded.error !== "alreadyPaid" || purchases.length === 0) return recorded;
        const earlier = await earlierSalesOfAttendee(tx, {
          centerId,
          mutationId: input.mutationId ?? null,
          sessionAttendeeId: input.attendeeId,
          paymentMethodId: method.id,
          purchases,
        });
        if (earlier === "formAlreadyUsed") return { ok: false, error: "workbookRefused", workbookError: earlier };
        const payment = earlier
          ? await tx.payment.findFirst({ where: scopedWhere(centerId, { sessionAttendeeId: input.attendeeId, voided: false, refunded: false }) })
          : null;
        return earlier && payment ? { ok: true, payment, workbooks: earlier } : recorded;
      }
      if (purchases.length === 0) return { ok: true, payment: recorded.payment, workbooks: null };
      const attendee = await tx.sessionAttendee.findFirst({
        where: scopedWhere(centerId, { id: input.attendeeId }),
        select: { id: true, sessionId: true, studentProfileId: true },
      });
      if (!attendee?.studentProfileId) throw new SessionWorkbookRefusal("studentNotFound");
      const workbooks = await sellSessionWorkbooksOrThrow(tx, {
        centerId,
        sessionId: attendee.sessionId,
        purchases,
        paymentMethodId: method.id,
        buyer: { kind: "student", studentProfileId: attendee.studentProfileId },
        sessionAttendeeId: attendee.id,
        actorUserId: actor.actorUserId,
        onBehalfOfUserId: auth.onBehalfOfUserId,
        mutationId: input.mutationId,
        now,
      });
      return { ok: true, payment: recorded.payment, workbooks };
    }, WRITE_TRANSACTION_OPTIONS);
  } catch (error) {
    if (error instanceof SessionWorkbookRefusal) return { ok: false, error: "workbookRefused", workbookError: error.error };
    throw error;
  }
}

export type WorkspaceReversalResult =
  | { ok: true; payment: Payment; refund: Refund | null }
  | {
      ok: false;
      error: WorkspaceAuthError | "notFound" | "alreadyVoided" | "alreadyRefunded" | "reasonRequired" | "invalidMethod" | SessionClosedReason;
    };

/**
 * Voids a payment (it should never have stood) — the engine's `voidPayment`,
 * reason required, live sessions only, and on a live session the student goes
 * back to "Not arrived" (T5). Audited `payment.void` with the branches' shape.
 */
export async function workspaceVoidPayment(
  db: PrismaClient,
  actor: WorkspaceActor,
  workspaceId: string,
  input: { paymentId: string; reason: string },
  now: Date = new Date(),
): Promise<WorkspaceReversalResult> {
  return db.$transaction(async (tx): Promise<WorkspaceReversalResult> => {
    const auth = await authorize(tx, actor, workspaceId, "workspace.payments.manage", now);
    if (!auth.ok) return { ok: false, error: auth.error };
    const centerId = auth.access.centerId;
    if (await beforeFloor(tx, centerId, auth.floor, { paymentId: input.paymentId })) return { ok: false, error: "notFound" };
    const voided = await voidPayment(tx, centerId, input.paymentId, input.reason, actor.actorUserId, {
      now,
      onBehalfOfUserId: auth.onBehalfOfUserId,
    });
    if (!voided.ok) return voided;
    await writeAuditRow(tx, {
      centerId,
      actorUserId: actor.actorUserId,
      onBehalfOfUserId: auth.onBehalfOfUserId,
      action: "payment.void",
      entityType: "Payment",
      entityId: voided.payment.id,
      before: { amount: voided.payment.amount, voided: false },
      after: { voided: true, sessionId: voided.payment.sessionId },
    });
    return { ok: true, payment: voided.payment, refund: null };
  }, WRITE_TRANSACTION_OPTIONS);
}

/**
 * Refunds a payment in full, in cash (the money went back) — the engine's
 * `refundPayment`: the original row's money fields untouched, a `Refund` row
 * reversing its frozen amount and both shares, no balance anywhere, and the
 * T5 reset on a live session. Audited `payment.refund` with the branches' shape.
 */
export async function workspaceRefundPayment(
  db: PrismaClient,
  actor: WorkspaceActor,
  workspaceId: string,
  input: { paymentId: string; reason: string },
  now: Date = new Date(),
): Promise<WorkspaceReversalResult> {
  return db.$transaction(async (tx): Promise<WorkspaceReversalResult> => {
    const auth = await authorize(tx, actor, workspaceId, "workspace.payments.manage", now);
    if (!auth.ok) return { ok: false, error: auth.error };
    const centerId = auth.access.centerId;
    if (await beforeFloor(tx, centerId, auth.floor, { paymentId: input.paymentId })) return { ok: false, error: "notFound" };
    // A workspace has one hidden method (D-W40 item 2): its refunds are in cash too (D-BUG1-4).
    const method = await workspacePaymentMethod(tx, centerId);
    const refunded = await refundPayment(tx, centerId, input.paymentId, input.reason, actor.actorUserId, {
      now,
      paymentMethodId: method?.id ?? null,
      onBehalfOfUserId: auth.onBehalfOfUserId,
    });
    if (!refunded.ok) return refunded;
    await writeAuditRow(tx, {
      centerId,
      actorUserId: actor.actorUserId,
      onBehalfOfUserId: auth.onBehalfOfUserId,
      action: "payment.refund",
      entityType: "Payment",
      entityId: refunded.payment.id,
      before: { refunded: false },
      after: {
        refunded: true,
        refundId: refunded.refund.id,
        sessionId: refunded.payment.sessionId,
        amount: refunded.refund.amount,
        centerShareReversed: refunded.refund.centerShareReversed,
        teacherShareReversed: refunded.refund.teacherShareReversed,
      },
    });
    return { ok: true, payment: refunded.payment, refund: refunded.refund };
  }, WRITE_TRANSACTION_OPTIONS);
}

/** The money a private workspace records: only a student's. */
export type WorkspaceMoneyKind = "payment" | "workbookSale" | "refund";

export type WorkspaceMethodCorrectionResult = MethodCorrectionResult | { ok: false; error: WorkspaceAuthError };

/**
 * **Change payment method** in a workspace (BUG1B, D-BUG1B-4): the owner, or an
 * assistant with `payments.workspace`, through the branches' own
 * `correctPaymentMethod`. Unlike a void it works on a closed session. An
 * assistant opens the workspace's sessions and nothing else, so they correct
 * only money of a session inside their own window; anything else is not found.
 */
export async function workspaceCorrectMethod(
  db: PrismaClient,
  actor: WorkspaceActor,
  workspaceId: string,
  input: Pick<MethodCorrectionInput, "id" | "seen" | "paidWith" | "reason" | "formId"> & { kind: WorkspaceMoneyKind },
  now: Date = new Date(),
): Promise<WorkspaceMethodCorrectionResult> {
  return db.$transaction(async (tx): Promise<WorkspaceMethodCorrectionResult> => {
    const auth = await authorize(tx, actor, workspaceId, "workspace.payments.manage", now);
    if (!auth.ok) return { ok: false, error: auth.error };
    const centerId = auth.access.centerId;
    if (auth.onBehalfOfUserId !== null) {
      const sessionId = (await moneyRow(tx, centerId, input.kind, input.id, null))?.sessionId;
      if (!sessionId || (await beforeFloor(tx, centerId, auth.floor, { sessionId }))) return { ok: false, error: "notFound" };
    }
    const { kind, id, seen, paidWith, reason, formId } = input;
    return correctPaymentMethod(tx, {
      centerId,
      kind,
      id,
      seen,
      paidWith,
      reason,
      formId,
      actorUserId: actor.actorUserId,
      onBehalfOfUserId: auth.onBehalfOfUserId,
      visibleFrom: null,
    });
  }, WRITE_TRANSACTION_OPTIONS);
}

/**
 * What a session's page needs to offer Change payment method: the methods to
 * choose from — none for a person who may not, so nothing is offered — and what
 * its sales' methods were. A workspace has one method, its hidden Cash: in
 * practice only an old refund that says "Not recorded" can be given it.
 */
export async function workspaceMethodChange(
  db: Db,
  centerId: string,
  sales: Parameters<typeof sessionSaleMethods>[2],
  may: boolean,
): Promise<{ methods: { id: string; name: string }[]; sales: Map<string, RowMethod> }> {
  const [active, saleMethods] = await Promise.all([
    may ? listActivePaymentMethods(db, centerId) : Promise.resolve([]),
    sessionSaleMethods(db, centerId, sales, may),
  ]);
  return { methods: active.map(({ id, name }) => ({ id, name })), sales: saleMethods };
}

// ── Close ──────────────────────────────────────────────────────────────────

export type WorkspaceCloseResult =
  | { ok: true; absentCreated: number }
  | { ok: false; error: WorkspaceAuthError | "sessionCancelled" | "sessionRescheduled" | "alreadyClosed" | "notStarted" };

/**
 * "End session" (R2, D-W40 item 5) — the engine's `closeSession`: refused
 * before the session starts, on a cancelled or rescheduled one and on one
 * already closed; every enrolled student with no roster row becomes ABSENT.
 * Irreversible: the closed session refuses every write but none is offered
 * (void and refund are refused on a closed session too). Audited
 * `session.close` on the close's own transaction. The end-of-day lazy close
 * is the engine's and runs on any read or write, premium or not (it is the
 * system's close, not the teacher's).
 */
export async function workspaceCloseSession(
  db: PrismaClient,
  actor: WorkspaceActor,
  workspaceId: string,
  input: { sessionId: string },
  now: Date = new Date(),
): Promise<WorkspaceCloseResult> {
  return db.$transaction(async (tx): Promise<WorkspaceCloseResult> => {
    const auth = await authorize(tx, actor, workspaceId, "workspace.attendance.manage", now);
    if (!auth.ok) return { ok: false, error: auth.error };
    const centerId = auth.access.centerId;
    if (await beforeFloor(tx, centerId, auth.floor, { sessionId: input.sessionId })) return { ok: false, error: "notFound" };
    const result = await closeSession(tx, centerId, input.sessionId, { closedBy: actor.actorUserId, now });
    if (!result.ok) return { ok: false, error: result.error };
    await writeAuditRow(tx, {
      centerId,
      actorUserId: actor.actorUserId,
      onBehalfOfUserId: auth.onBehalfOfUserId,
      action: "session.close",
      entityType: "Session",
      entityId: input.sessionId,
      before: { closedAt: null },
      after: {
        status: result.session.status,
        closeMode: result.session.closeMode,
        closedAt: result.session.closedAt,
        absentCreated: result.absentCreated,
      },
    });
    return { ok: true, absentCreated: result.absentCreated };
  }, WRITE_TRANSACTION_OPTIONS);
}

// ── Reads ──────────────────────────────────────────────────────────────────

const CATALOG_NAME = { select: { nameAr: true, nameEn: true } } as const;

/** One workspace session, as its page shows it, or null when it is not this workspace's. */
export function workspaceSessionDetail(db: Db, centerId: string, sessionId: string) {
  return db.session.findFirst({
    where: scopedWhere(centerId, { id: sessionId }),
    select: {
      id: true,
      date: true,
      startTime: true,
      endTime: true,
      // AA13 — what Change hours measures its two hours from (`scheduledStart`).
      scheduledStartTime: true,
      originalStartTime: true,
      status: true,
      rescheduledToId: true,
      closedAt: true,
      closeMode: true,
      closedBy: true,
      timezone: true,
      backdatedAt: true,
      title: true,
      isManual: true,
      classGroupId: true,
      priceSnapshot: true,
      // AA12 (T36): the note for students (the teacher's and the assistant's session pages).
      studentNote: true,
      subject: CATALOG_NAME,
      grade: CATALOG_NAME,
      educationSystem: CATALOG_NAME,
      classGroup: { select: { subject: CATALOG_NAME, grade: CATALOG_NAME, educationSystem: CATALOG_NAME, active: true } },
      rescheduledFrom: { select: { date: true, startTime: true } },
    },
  });
}

export type WorkspaceSessionDetail = NonNullable<Awaited<ReturnType<typeof workspaceSessionDetail>>>;

/** One roster row: an enrolled student, or a roster row whose enrolment has since ended. */
export type WorkspaceSessionRosterRow = {
  studentProfileId: string;
  attendeeId: string | null;
  firstName: string;
  lastName: string;
  /** Z12 (D-Z12): the Arabic name pair (null when none yet). */
  firstNameAr: string | null;
  lastNameAr: string | null;
  studentCode: string;
  /** Still ACTIVE in the class — they can be checked in (D-W40 item 4). */
  enrolled: boolean;
  /** AA10 (D-AA10-6): registered for this session through a link (a CONFIRMED booking) — they can be checked in too. */
  booked: boolean;
  status: AttendanceStatus | null;
  /** T5 — an ABSENT row that reads "Not arrived" (every one on a live session). */
  notArrived: boolean;
  /** ADD5 (D-ADD5-8): came, and was not let in — what it was about. Null when they came in, or never came. */
  notLetIn: AssessmentType | null;
  /** The active payment — or, once closed, a refunded one, as history. */
  payment: {
    id: string;
    amount: number;
    methodLabel: string;
    refunded: boolean;
    /** BUG1B — what the method was, and what changing it needs (offered only with `workspaceMethodChange`'s methods). */
    method: RowMethod;
    /** How a refunded one was given back; null label = "Not recorded". */
    refund: { methodLabel: string | null; method: RowMethod } | null;
  } | null;
  /**
   * W8d (D-W41 item 9): the student's phone in this workspace's own record —
   * read only when the caller asks (`withPhones`: an assistant granted
   * `students.phones`); absent otherwise, so it never reaches a page that
   * did not ask for it.
   */
  phone?: string | null;
};

/**
 * The session's roster (D-W40 item 9): the students expected at it — the
 * class's ACTIVE enrolments whose period had begun by its start (Z4, D-Z04,
 * `expectedAt`, the one rule) — marked or not, plus any roster row whose
 * enrolment has since ended (its history stays). Names are the workspace's
 * own local record (rule 4). Ordered by name.
 */
export async function workspaceSessionRoster(
  db: Db,
  centerId: string,
  session: { id: string; classGroupId: string | null; closedAt: Date | null; date: Date; startTime: string; timezone: string | null },
  readOnly: boolean,
  options: { withPhones?: boolean } = {},
): Promise<WorkspaceSessionRosterRow[]> {
  const withPhones = options.withPhones === true;
  const profileSelect = { id: true, firstName: true, lastName: true, firstNameAr: true, lastNameAr: true, studentCode: true, phone: withPhones } as const;
  const zone = sessionTimeZone(session, null);
  const [enrollments, attendees, bookings, notLetIn] = await Promise.all([
    session.classGroupId
      ? db.enrollment
          .findMany({
            where: scopedWhere(centerId, { classGroupId: session.classGroupId, status: ACTIVE, studentProfile: { active: true } }),
            select: { status: true, activeSince: true, studentProfile: { select: profileSelect } },
          })
      : Promise.resolve([]),
    db.sessionAttendee.findMany({
      where: scopedWhere(centerId, { sessionId: session.id, studentProfileId: { not: null } }),
      select: {
        id: true,
        attendanceStatus: true,
        isDropIn: true,
        studentProfile: { select: profileSelect },
        payments: {
          where: { voided: false },
          orderBy: [{ recordedAt: "desc" }, { id: "desc" }],
          select: {
            id: true,
            amount: true,
            paymentMethodId: true,
            methodLabelSnapshot: true,
            refunded: true,
            refund: { select: { id: true, amount: true, paymentMethodId: true, methodLabelSnapshot: true } },
          },
        },
      },
    }),
    // AA10: who registered for this session through a link — their profile here, by account.
    db.sessionBooking.findMany({
      where: scopedWhere(centerId, { sessionId: session.id, status: "CONFIRMED" as const }),
      select: { studentId: true },
    }),
    notLetInAt(db, centerId, session.id),
  ]);
  const bookedProfiles =
    bookings.length > 0
      ? await db.studentProfile.findMany({
          where: scopedWhere(centerId, { userId: { in: bookings.map((row) => row.studentId) }, active: true }),
          select: profileSelect,
        })
      : [];
  const closed = session.closedAt !== null;
  const enrolledIds = new Set(enrollments.map((row) => row.studentProfile.id));
  const byStudent = new Map(attendees.map((row) => [row.studentProfile!.id, row]));
  const profiles = new Map<
    string,
    {
      id: string;
      firstName: string | null;
      lastName: string | null;
      firstNameAr: string | null;
      lastNameAr: string | null;
      studentCode: string;
      phone?: string | null;
    }
  >();
  for (const row of enrollments) if (expectedAt(row, session, zone)) profiles.set(row.studentProfile.id, row.studentProfile);
  for (const row of attendees) if (row.studentProfile) profiles.set(row.studentProfile.id, row.studentProfile);
  const bookedIds = new Set(bookedProfiles.map((profile) => profile.id));
  for (const profile of bookedProfiles) if (!profiles.has(profile.id)) profiles.set(profile.id, profile);

  const paid = attendees.flatMap((row) => row.payments);
  const given = paid.flatMap((payment) => (payment.refund ? [payment.refund] : []));
  const moneyRows = (list: { id: string; amount: number; paymentMethodId: string | null; methodLabelSnapshot: string | null }[]) =>
    list.map((row) => ({ id: row.id, total: row.amount, parts: singleMethod(row) }));
  const [paymentMethods, refundMethods] = await Promise.all([
    rowMethodsOf(db, centerId, "payment", moneyRows(paid), true),
    rowMethodsOf(db, centerId, "refund", moneyRows(given), true),
  ]);

  const rows = [...profiles.values()].map((profile): WorkspaceSessionRosterRow => {
    const attendee = byStudent.get(profile.id);
    const payment =
      attendee?.payments.find((p) => !p.refunded) ?? (readOnly ? attendee?.payments.find((p) => p.refunded) : undefined) ?? null;
    return {
      studentProfileId: profile.id,
      attendeeId: attendee?.id ?? null,
      firstName: profile.firstName ?? "",
      lastName: profile.lastName ?? "",
      firstNameAr: profile.firstNameAr ?? "",
      lastNameAr: profile.lastNameAr ?? "",
      studentCode: profile.studentCode,
      enrolled: enrolledIds.has(profile.id),
      booked: !enrolledIds.has(profile.id) && bookedIds.has(profile.id),
      status: attendee?.attendanceStatus ?? null,
      notArrived: attendee ? attendanceDisplay(attendee, closed) === "NOT_ARRIVED" : false,
      notLetIn: notLetIn.get(profile.id) ?? null,
      payment: payment
        ? {
            id: payment.id,
            amount: payment.amount,
            methodLabel: payment.methodLabelSnapshot,
            refunded: payment.refunded,
            method: paymentMethods.get(payment.id)!,
            refund: payment.refund
              ? { methodLabel: payment.refund.methodLabelSnapshot, method: refundMethods.get(payment.refund.id)! }
              : null,
          }
        : null,
      ...(withPhones ? { phone: profile.phone ?? null } : {}),
    };
  });
  return rows.sort((a, b) => `${a.firstName} ${a.lastName}`.localeCompare(`${b.firstName} ${b.lastName}`));
}
