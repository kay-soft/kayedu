import type {
  ChangeRequest,
  ChangeRequestStatus,
  ChangeRequestType,
  ConflictPolicy,
  Prisma,
  PrismaClient,
  Session,
  ShareType,
} from "@prisma/client";
// Relative imports on purpose — `npm run check:approvals` exercises this
// module directly, outside the Next.js runtime (same reasoning as
// lib/db/reservations.ts and lib/db/payments.ts).
import {
  dateKey,
  dayMarker,
  decideConflicts,
  findSessionConflicts,
  zonedClock,
  type ScheduleConflict,
} from "../scheduling.ts";
import { effectiveRoomIds } from "../rooms.ts";
import { writeSessionExtraRooms } from "./room-sets.ts";
import { branchPauseRefusal } from "./branch-pauses.ts";
import { centerTimeZone, runInTransaction, WRITE_TRANSACTION_OPTIONS } from "./session-lifecycle.ts";
import { loadSessionOccupancy, slotTakenError, writeConfirmedConflictAudit } from "./slot-conflicts.ts";
import { scopedData, scopedWhere } from "./tenant-scope.ts";
import { weeklySlotsError } from "../scheduling.ts";
import {
  classRequestChanges,
  rescheduleRequestChanges,
  sessionRequestChanges,
  type RequestChangeField,
} from "../request-offers.ts";
import { defaultCut } from "./request-terms.ts";
import {
  readCancelRequest,
  readClassRequest,
  readEndClassRequest,
  readRescheduleRequest,
  readSessionRequest,
  type RequestCut,
} from "../teacher-requests.ts";
import { cancelSession, rescheduleSession, type RescheduleSessionResult } from "./sessions.ts";
import {
  createClassWithSessions,
  createManualSession,
  createOneOffSession,
  deactivateClass,
  updateClassWithSessions,
  type UpdateClassResult,
  type ClassInput,
  type ClassSlot,
  type CreateClassResult,
  type CreateManualSessionResult,
  type RevisionSettings,
  type DatedConflict,
  type SessionSyncReport,
  type WriteHooks,
} from "./class-sessions.ts";
import { addTeacherMembership, type TeacherRefusal } from "./teacher-membership.ts";
import { writeAuditRow } from "./audit-row.ts";
import { blockTeacherRequests } from "./teacher-requests.ts";
import { notifyRequestAnswered } from "./notifications.ts";
import { setBringRight, type SwitchBringError } from "./private-right.ts";

/**
 * One page of each Approvals queue (SEC-25): a queue somebody floods must not
 * grow the screen without bound. The page says how many more wait; resolving
 * requests brings them up. Floods are also bounded at the source — one
 * pending teach-here request per (requester, centre), and per-account and
 * per-IP limits on requests and reservations (D-18).
 */
export const APPROVALS_PAGE_SIZE = 50;

/**
 * The Approvals screen's write paths for `ChangeRequest`.
 *
 * Y9 (D-Y09) — **approve with edits.** Approving a `NEW_CLASS` request creates
 * the class (and, for a non-member, the requester's membership) in one
 * transaction with the request's APPROVED status (`approveClassRequest`); a
 * `NEW_SESSION` request likewise creates its session (`approveSessionRequest`).
 * The M15 decision "accepting a NEW_CLASS flips its status and creates
 * nothing" is reversed: the price, cut and rooms the old record refused to
 * guess at are typed by a person in the dialog before anything is written.
 * `resolveChangeRequest` stays for a plain decline; it refuses to approve a
 * `NEW_CLASS` request (`needsClass`), so no path approves one without a class.
 *
 * Takes `centerId`/`db` explicitly rather than `ScopedDb`, exactly like
 * `lib/db/reservations.ts`'s `confirmReservation`/`rejectReservation`.
 */

type Db = PrismaClient | Prisma.TransactionClient;

const PENDING: ChangeRequestStatus = "PENDING";
const AWAITING_TEACHER: ChangeRequestStatus = "AWAITING_TEACHER";
const NEW_SESSION: ChangeRequestType = "NEW_SESSION";

/** What staff answer a pending request with directly (AA14's offer and expiry have their own writers). */
type RequestDecision = Exclude<ChangeRequestStatus, "PENDING" | "AWAITING_TEACHER" | "EXPIRED">;

export type ResolveChangeRequestResult =
  | { ok: true; changeRequest: ChangeRequest }
  | { ok: false; error: "notFound" | "notPending" | "needsClass" };

export async function resolveChangeRequest(
  db: Db,
  centerId: string,
  changeRequestId: string,
  decision: RequestDecision,
  resolvedBy: string,
): Promise<ResolveChangeRequestResult> {
  const existing = await db.changeRequest.findFirst({
    where: scopedWhere(centerId, { id: changeRequestId }),
  });
  if (!existing) return { ok: false, error: "notFound" };
  if (existing.status !== PENDING) return { ok: false, error: "notPending" };
  // Y9: a class request is approved only by creating its class (`approveClassRequest`).
  if (decision === "APPROVED" && existing.type === "NEW_CLASS") return { ok: false, error: "needsClass" };

  const at = new Date();
  const updated = await runInTransaction(db, async (tx) => {
    const row = await tx.changeRequest.update({
      where: { id: changeRequestId },
      data: { status: decision, resolvedBy, resolvedAt: at },
    });
    await notifyRequestAnswered(tx, row, decision === "APPROVED" ? "approved" : "declined", at); // BUG5 (note 31)
    return row;
  });
  return { ok: true, changeRequest: updated };
}

// ─────────────────────────────────────────────────────────────────────────
// NEW_SESSION (M10, closing the gap flagged since M7): unlike NEW_CLASS, a
// session request carries everything a real `Session` needs — an *existing*
// `ClassGroup` already has its price and center-cut decided, so there is no
// missing-money problem to defer (contrast with the NEW_CLASS decision
// record above). Accepting therefore creates the `Session` immediately, the
// same "approve == act" shape M8's `confirmReservation` already established
// for `Reservation`.
// ─────────────────────────────────────────────────────────────────────────

type SessionRequestPayload = {
  classGroupId: string;
  date: string; // "YYYY-MM-DD"
  startTime: string;
  endTime: string;
};

export type ResolveSessionRequestResult =
  | { ok: true; changeRequest: ChangeRequest; session: Session | null; conflicts: ScheduleConflict[] }
  | {
      ok: false;
      error: "conflict" | "conflictsNeedConfirmation";
      conflicts: ScheduleConflict[];
    }
  | {
      ok: false;
      error:
        | "notFound"
        | "notPending"
        | "classNotFound"
        | "duplicateSlot"
        | "duplicateSlotCancelled"
        | "pastDate"
        | "invalidDate"
        | "branchPaused";
    };

/**
 * R3: accepting creates the session on the class's whole **room set**
 * (primary + a `SessionRoom` per extra) and applies the same confirmation
 * contract as every other slot write — DENY refuses, WARN refuses unless
 * `confirmConflicts` (then creates and audits the confirmation in the same
 * transaction). R4: `confirmConflicts` is required (there is no "omitted"
 * path any more), and a **deactivated** class takes no new session — the
 * request resolves as `classNotFound`, exactly like a class that is gone.
 * R5: the session it creates is `isManual` — an extra session on the class,
 * which the engine never deletes or rewrites. SEC-2b (SEC-51, SEC-50): an
 * approval never creates a session in the past (`pastDate` — today or later
 * in the centre's timezone, the manual-session rule), and a payload date that
 * is not a real calendar day is refused (`invalidDate`) instead of throwing.
 */
export async function resolveSessionRequest(
  db: PrismaClient,
  centerId: string,
  changeRequestId: string,
  decision: RequestDecision,
  resolvedBy: string,
  conflictPolicy: ConflictPolicy,
  // Only labels a conflict for display (`ScheduleConflict.className`, M13).
  locale: string,
  options: { confirmConflicts: boolean; actorUserId?: string | null; now?: Date },
): Promise<ResolveSessionRequestResult> {
  return runInTransaction(db, async (tx) => {
    const existing = await tx.changeRequest.findFirst({
      where: scopedWhere(centerId, { id: changeRequestId, type: NEW_SESSION }),
    });
    if (!existing) return { ok: false, error: "notFound" };
    if (existing.status !== PENDING) return { ok: false, error: "notPending" };

    const at = new Date();
    if (decision === "DECLINED") {
      const updated = await tx.changeRequest.update({
        where: { id: changeRequestId },
        data: { status: "DECLINED", resolvedBy, resolvedAt: at },
      });
      await notifyRequestAnswered(tx, updated, "declined", at); // BUG5 (note 31)
      return { ok: true, changeRequest: updated, session: null, conflicts: [] };
    }

    const payload = existing.payload as unknown as SessionRequestPayload;
    const date = new Date(`${String(payload.date)}T00:00:00.000Z`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(payload.date)) || Number.isNaN(date.getTime()) || dateKey(date) !== payload.date) {
      return { ok: false, error: "invalidDate" };
    }
    const centreZone = await centerTimeZone(tx, centerId);
    if (dateKey(date) < zonedClock(options.now ?? new Date(), centreZone).dayKey) {
      return { ok: false, error: "pastDate" };
    }
    // U5: an approval never creates a session inside a branch pause.
    if (await branchPauseRefusal(tx, centerId, { date, now: options.now })) {
      return { ok: false, error: "branchPaused" };
    }
    const classGroup = await tx.classGroup.findFirst({
      where: scopedWhere(centerId, { id: payload.classGroupId, active: true }),
      include: { extraRooms: { select: { roomId: true } } },
    });
    if (!classGroup) return { ok: false, error: "classNotFound" };
    const extraRoomIds = classGroup.roomId
      ? classGroup.extraRooms.map((extra) => extra.roomId)
      : [];

    const existingSessions = await loadSessionOccupancy(tx, centerId, locale, date, date);
    const conflicts = findSessionConflicts(
      {
        classGroupId: classGroup.id,
        teacherId: classGroup.teacherId,
        roomId: classGroup.roomId,
        roomIds: effectiveRoomIds(classGroup.roomId, extraRoomIds),
        date,
        startTime: payload.startTime,
        endTime: payload.endTime,
      },
      existingSessions,
    );
    const conflictDecision = decideConflicts(conflicts.length, conflictPolicy, options.confirmConflicts);
    if (conflictDecision === "needsConfirmation") {
      return { ok: false, error: "conflictsNeedConfirmation", conflicts };
    }

    // U2: a cancelled session still holds its slot (own message); one
    // rescheduled away does not. Read before the create — a P2002 inside the
    // transaction would abort it.
    const taken = await slotTakenError(tx, centerId, classGroup.id, date, payload.startTime);
    if (taken) return { ok: false, error: taken };

    let session: Session;
    try {
      session = await tx.session.create({
        data: scopedData(centerId, {
          classGroupId: classGroup.id,
          teacherId: classGroup.teacherId,
          roomId: classGroup.roomId,
          date,
          startTime: payload.startTime,
          endTime: payload.endTime,
          priceSnapshot: classGroup.price,
          // R5 — made by hand (a teacher asked, a person approved), not by
          // the class-sessions engine, so no resync, holiday or class edit
          // ever deletes or rewrites it.
          isManual: true,
        }),
      });
    } catch (error) {
      if (
        error instanceof Object &&
        "code" in error &&
        (error as { code?: string }).code === "P2002"
      ) {
        return { ok: false, error: "duplicateSlot" };
      }
      throw error;
    }

    await writeSessionExtraRooms(tx, centerId, session.id, extraRoomIds);
    if (options.confirmConflicts) {
      await writeConfirmedConflictAudit(tx, {
        centerId,
        actorUserId: options.actorUserId ?? resolvedBy,
        entityType: "Session",
        entityId: session.id,
        context: "changeRequest.session.approve",
        conflicts,
      });
    }

    const updated = await tx.changeRequest.update({
      where: { id: changeRequestId },
      data: { status: "APPROVED", resolvedBy, resolvedAt: at },
    });
    await notifyRequestAnswered(tx, updated, "approved", at); // BUG5 (note 31)
    return { ok: true, changeRequest: updated, session, conflicts };
  });
}

// ─────────────────────────────────────────────────────────────────────────
// Y9 (D-Y09) — approve WITH EDITS. Approving a teacher's class or session
// request opens the New class / New session dialog prefilled from it; staff
// edit anything (days, times, period, rooms, price, cut, joining) and save.
// The save creates the class (`createClassWithSessions`) or the session
// (`createManualSession` / `createOneOffSession`) and marks the request
// APPROVED in ONE transaction, both audited — and, when the requester is not
// a member here, adds their own account as this branch's teacher
// (`addTeacherMembership`'s account mode, trusted by default) first, on the
// same transaction. A refusal anywhere writes nothing at all. This reverses
// the M15 decision "accepting a NEW_CLASS flips its status": the money the
// old record refused to guess at is now typed by a person in the dialog.
// ─────────────────────────────────────────────────────────────────────────

/** A refusal thrown inside the write transaction so everything rolls back. */
class RequestStepRefusal extends Error {
  readonly error: ApproveRequestError;
  constructor(error: ApproveRequestError) {
    super("Request approval refused.");
    this.name = "RequestStepRefusal";
    this.error = error;
  }
}

export type ApproveRequestError =
  | "notFound"
  | "notPending"
  | "forbidden"
  | "slotsRequired"
  /** AA14 (U4): the teacher who accepts an offer taught here when it was made and no longer does. */
  | "membershipEnded"
  | TeacherRefusal
  | "matchFound";

/**
 * AA14 (U4, D-AA14-16) — what an approve writer is doing:
 * - `approve` (the default): staff approve a PENDING request. When what they
 *   save differs from what the teacher asked in a field that matters
 *   (`lib/request-offers.ts`) it is refused `needsTeacher`, and the caller
 *   sends the teacher an offer instead (`lib/db/request-offers.ts`);
 * - `check`: the same write, rolled back at the last step (`dryRun`) — an
 *   offer is only sent if it could be created now;
 * - `accept`: the teacher accepts the branch's offer (AWAITING_TEACHER, the
 *   same offer, not past its time) and it is created.
 */
export type ApprovalStage =
  | { kind: "approve" }
  | { kind: "check" }
  | { kind: "accept"; counterAt: Date; offeredBy: string | null; member: boolean };

const APPROVE: ApprovalStage = { kind: "approve" };

/** Staff changed what the teacher asked for: nothing was written, the teacher decides. */
export type NeedsTeacher = { ok: false; error: "needsTeacher"; changed: RequestChangeField[] };

class DryRunDone extends Error {
  constructor() {
    super("Checked, nothing written.");
    this.name = "DryRunDone";
  }
}

/** Runs an approve writer at stage `check`: its refusal, or "valid" once everything passed and was rolled back. */
export async function dryRun<Result>(run: () => Promise<Result>): Promise<Result | "valid"> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof DryRunDone) return "valid";
    throw error;
  }
}

/** Locks the request row and re-checks it still stands where this stage needs it (a withdraw or another answer may have won). */
async function lockRequest(
  tx: Prisma.TransactionClient,
  centerId: string,
  requestId: string,
  stage: ApprovalStage,
  now: Date,
): Promise<void> {
  const [row] = await tx.$queryRaw<{ status: ChangeRequestStatus; counterAt: Date | null; confirmBy: Date | null }[]>`
    SELECT "status", "counterAt", "confirmBy" FROM "ChangeRequest"
    WHERE "id" = ${requestId} AND "centerId" = ${centerId} FOR UPDATE`;
  if (!row) throw new RequestStepRefusal("notFound");
  const stands =
    stage.kind === "accept"
      ? row.status === AWAITING_TEACHER &&
        row.counterAt?.getTime() === stage.counterAt.getTime() &&
        row.confirmBy !== null &&
        row.confirmBy.getTime() > now.getTime()
      : row.status === PENDING;
  if (!stands) throw new RequestStepRefusal("notPending");
}

/** The request's last write of an approval, on the create's own transaction. */
async function markApproved(
  tx: Prisma.TransactionClient,
  centerId: string,
  requestId: string,
  stage: ApprovalStage,
  options: { actorUserId: string; now?: Date },
  after: Prisma.InputJsonObject,
): Promise<void> {
  if (stage.kind === "check") throw new DryRunDone();
  const at = options.now ?? new Date();
  const request = await tx.changeRequest.update({
    where: { id: requestId },
    data: { status: "APPROVED", resolvedBy: options.actorUserId, resolvedAt: at },
    select: { id: true, centerId: true, requestedBy: true },
  });
  // BUG5 (note 31): whoever asked is told, unless they accepted the branch's version themselves.
  if (stage.kind === "approve") await notifyRequestAnswered(tx, request, "approved", at);
  await writeAuditRow(tx, {
    centerId,
    actorUserId: options.actorUserId,
    action: stage.kind === "accept" ? "changeRequest.teacherAccept" : "changeRequest.approve",
    entityType: "ChangeRequest",
    entityId: requestId,
    before: { status: stage.kind === "accept" ? AWAITING_TEACHER : PENDING },
    after: { status: "APPROVED", ...after, ...(stage.kind === "accept" ? { offeredBy: stage.offeredBy } : {}) },
  });
}

/** The permissions an approval needs: the queue's, the writer's own, and adding a teacher. */
export type ApproveRequestPermission = "approvals.manage" | "class.manage" | "session.manage" | "teacher.manage";

export type ApproveRequestOptions = {
  actorUserId: string;
  confirmConflicts: boolean;
  /** The caller's permission check (`ctxCan` in the action, the stored matrix in a gate). */
  can: (permission: ApproveRequestPermission) => boolean;
  now?: Date;
  locale?: string;
  /** AA14 (U4) — omitted: staff approve. */
  stage?: ApprovalStage;
  /** AA14 (U4) — the conflicts already agreed to, by `conflictKey` (instead of every one). */
  knownConflicts?: ReadonlySet<string>;
};

type PendingRequest = { id: string; requestedBy: string; payload: Prisma.JsonValue; type: ChangeRequestType };

async function loadPendingRequest(
  db: Db,
  centerId: string,
  requestId: string,
  type: ChangeRequestType,
  stage: ApprovalStage,
): Promise<{ ok: true; request: PendingRequest; member: boolean } | { ok: false; error: "notFound" | "notPending" }> {
  const request = await db.changeRequest.findFirst({
    where: scopedWhere(centerId, { id: requestId, type }),
    select: { id: true, requestedBy: true, payload: true, type: true, status: true },
  });
  if (!request) return { ok: false, error: "notFound" };
  if (request.status !== (stage.kind === "accept" ? AWAITING_TEACHER : PENDING)) return { ok: false, error: "notPending" };
  const membership = await db.membership.findFirst({
    where: scopedWhere(centerId, { userId: request.requestedBy, role: "TEACHER" as const, active: true }),
    select: { id: true },
  });
  return { ok: true, request, member: Boolean(membership) };
}

/**
 * The two writes every approval wraps around its create, on the create's own
 * transaction: `before` locks the request row, re-checks it is still waiting
 * (a second approver waits, then sees `notPending`) and — for a non-member —
 * adds the requester's own account as this branch's teacher; `after` marks it
 * APPROVED and writes `changeRequest.approve` with the created id
 * (`changeRequest.teacherAccept` when it is the teacher accepting an offer).
 */
function approvalHooks(
  centerId: string,
  request: PendingRequest,
  contactPhone: string | null,
  options: ApproveRequestOptions,
  created: "classGroupId" | "sessionId",
  outcome: { membershipAdded: boolean },
): WriteHooks {
  const stage = options.stage ?? APPROVE;
  return {
    before: async (tx) => {
      await lockRequest(tx, centerId, request.id, stage, options.now ?? new Date());
      const membership = await tx.membership.findFirst({
        where: scopedWhere(centerId, { userId: request.requestedBy, role: "TEACHER" as const, active: true }),
        select: { id: true },
      });
      if (membership) return;
      // A teacher the branch removed since it made the offer is never added back by accepting it.
      if (stage.kind === "accept" && stage.member) throw new RequestStepRefusal("membershipEnded");
      if (!options.can("teacher.manage")) throw new RequestStepRefusal("forbidden");
      const user = await tx.user.findUnique({
        where: { id: request.requestedBy },
        select: { firstName: true, lastName: true, firstNameAr: true, lastNameAr: true, email: true, locale: true },
      });
      if (!user) throw new RequestStepRefusal("notFound");
      const added = await addTeacherMembership(
        tx,
        centerId,
        {
          firstName: user.firstName,
          lastName: user.lastName,
          firstNameAr: user.firstNameAr,
          lastNameAr: user.lastNameAr,
          email: user.email,
          phone: contactPhone,
          altPhone: null,
          locale: user.locale ?? "en",
        },
        {
          actorUserId: options.actorUserId,
          linkUserId: null,
          accountUserId: request.requestedBy,
          via: stage.kind === "accept" ? "changeRequest.teacherAccept" : "changeRequest.approve",
          refusePrivileged: false,
        },
      );
      if (!added.ok) throw new RequestStepRefusal(added.error);
      outcome.membershipAdded = true;
    },
    after: (tx, createdId) =>
      markApproved(tx, centerId, request.id, stage, options, { [created]: createdId, membershipAdded: outcome.membershipAdded }),
  };
}

/** The cut the teacher was shown when they asked; an older request froze none, so the branch's default now stands in. */
async function shownCutOf(
  db: Db,
  centerId: string,
  details: { shownCut?: RequestCut | null; educationSystemId: string | null },
): Promise<RequestCut | null> {
  return details.shownCut === undefined ? defaultCut(db, centerId, details.educationSystemId) : details.shownCut;
}

export type ApproveClassRequestInput = Omit<ClassInput, "teacherId"> & { slots: ClassSlot[] };

export type ApproveClassRequestResult =
  | { ok: true; classGroupId: string; teacherUserId: string; membershipAdded: boolean; report: SessionSyncReport }
  | { ok: false; error: ApproveRequestError }
  | NeedsTeacher
  | Exclude<CreateClassResult, { ok: true }>;

/**
 * Approve a `NEW_CLASS` request with the class staff typed (Y9). The teacher
 * is always the requester — never a posted id. Needs `approvals.manage` and
 * `class.manage`, plus `teacher.manage` when it adds the requester as a
 * teacher here. AA14 (U4): with a changed field, `needsTeacher`.
 */
export async function approveClassRequest(
  db: PrismaClient,
  centerId: string,
  requestId: string,
  input: ApproveClassRequestInput,
  options: ApproveRequestOptions,
): Promise<ApproveClassRequestResult> {
  if (!options.can("approvals.manage") || !options.can("class.manage")) return { ok: false, error: "forbidden" };
  const stage = options.stage ?? APPROVE;
  const loaded = await loadPendingRequest(db, centerId, requestId, "NEW_CLASS", stage);
  if (!loaded.ok) return loaded;
  if (!loaded.member && !options.can("teacher.manage")) return { ok: false, error: "forbidden" };
  // A request becomes a class with at least one weekly row (the New class dialog's rule).
  if (weeklySlotsError(input.slots, { required: true })) return { ok: false, error: "slotsRequired" };

  const outcome = { membershipAdded: false };
  const details = readClassRequest(loaded.request.payload);
  if (stage.kind === "approve") {
    const changed = classRequestChanges(details, await shownCutOf(db, centerId, details), {
      ...input,
      startDate: dateKey(input.startDate),
      endDate: dateKey(input.endDate),
      cut: { type: input.centerShareType, value: input.centerShareValue },
      sessionBookingMode: input.sessionBookingMode ?? null,
      overCapacityEnabled: input.overCapacityEnabled ?? false,
      maxStudents: input.maxStudents ?? null,
    });
    if (changed.length > 0) return { ok: false, error: "needsTeacher", changed };
  }
  try {
    const result = await createClassWithSessions(
      db,
      centerId,
      { ...input, teacherId: loaded.request.requestedBy },
      {
        confirmConflicts: options.confirmConflicts,
        knownConflicts: options.knownConflicts,
        actorUserId: options.actorUserId,
        now: options.now,
        locale: options.locale,
      },
      approvalHooks(centerId, loaded.request, details.contactPhone, options, "classGroupId", outcome),
    );
    if (!result.ok) return result;
    return {
      ok: true,
      classGroupId: result.classGroupId,
      teacherUserId: loaded.request.requestedBy,
      membershipAdded: outcome.membershipAdded,
      report: result.report,
    };
  } catch (error) {
    if (error instanceof RequestStepRefusal) return { ok: false, error: error.error };
    throw error;
  }
}

/** What staff save for a session request: the slot, and for a one-time session its own terms. */
export type ApproveSessionRequestInput = {
  roomId: string;
  extraRoomIds: string[];
  date: Date;
  startTime: string;
  endTime: string;
  /** One-time only — ignored for a request on a class (its price and cut are the class's, or `classRevision…` below). */
  oneOff?: {
    title: string;
    subjectId: string | null;
    gradeId: string | null;
    /** AA4 — the dialog requires it; a gate may leave it out. */
    educationSystemId?: string | null;
    price: number;
    centerShareType: ShareType;
    centerShareValue: number;
  };
};

export type ApproveSessionRequestInputRevision = {
  /** Y16 (D-Y16) — the session staff save is a revision, or an exam (BUG7), with these settings. */
  revision?: RevisionSettings;
  /** Y16 — on a class, its own price (piastres); null = the class's. */
  classRevisionPrice?: number | null;
  /** BUG7 — on a class, its own cut; null = the class's. */
  classRevisionCut?: { type: ShareType; value: number } | null;
};

export type ApproveSessionRequestResult =
  | { ok: true; sessionId: string; teacherUserId: string; membershipAdded: boolean; conflicts: DatedConflict[] }
  | { ok: false; error: ApproveRequestError | "oneOffRequired" }
  | NeedsTeacher
  | Exclude<CreateManualSessionResult, { ok: true }>;

/**
 * Approve a `NEW_SESSION` request with the session staff typed (Y9). A request
 * on one of the teacher's classes becomes an extra session on **that** class
 * (the class comes from the request, never the form); a one-time request a
 * one-time session with the price and cut staff set. The teacher is the
 * requester. Needs `approvals.manage` and `session.manage`, plus
 * `teacher.manage` when it adds the requester as a teacher here. AA14 (U4):
 * with a changed field, `needsTeacher`.
 */
export async function approveSessionRequest(
  db: PrismaClient,
  centerId: string,
  requestId: string,
  input: ApproveSessionRequestInput & ApproveSessionRequestInputRevision,
  options: ApproveRequestOptions,
): Promise<ApproveSessionRequestResult> {
  if (!options.can("approvals.manage") || !options.can("session.manage")) return { ok: false, error: "forbidden" };
  const stage = options.stage ?? APPROVE;
  const loaded = await loadPendingRequest(db, centerId, requestId, "NEW_SESSION", stage);
  if (!loaded.ok) return loaded;
  if (!loaded.member && !options.can("teacher.manage")) return { ok: false, error: "forbidden" };

  const details = readSessionRequest(loaded.request.payload);
  const outcome = { membershipAdded: false };
  const writeOptions = {
    confirmConflicts: options.confirmConflicts,
    knownConflicts: options.knownConflicts,
    actorUserId: options.actorUserId,
    now: options.now,
    locale: options.locale,
    hooks: approvalHooks(centerId, loaded.request, details.contactPhone, options, "sessionId", outcome),
  };
  const slot = {
    teacherId: loaded.request.requestedBy,
    roomId: input.roomId,
    extraRoomIds: input.extraRoomIds,
    date: input.date,
    startTime: input.startTime,
    endTime: input.endTime,
  };
  if (stage.kind === "approve") {
    // An extra session: what the teacher asked for without saying so — the class's own rooms and price.
    const ofClass = details.classGroupId
      ? await db.classGroup.findFirst({
          where: scopedWhere(centerId, { id: details.classGroupId }),
          select: { roomId: true, extraRooms: { select: { roomId: true } }, price: true, centerShareType: true, centerShareValue: true },
        })
      : null;
    const oneOff = details.classGroupId ? null : (input.oneOff ?? null);
    const changed = sessionRequestChanges(
      details,
      oneOff ? await shownCutOf(db, centerId, details) : null,
      {
        date: dateKey(input.date),
        startTime: input.startTime,
        endTime: input.endTime,
        roomId: input.roomId,
        extraRoomIds: input.extraRoomIds,
        kind: input.revision ? (input.revision.kind ?? "REVISION") : "REGULAR",
        revision: input.revision ?? null,
        classRevisionPrice: input.revision ? (input.classRevisionPrice ?? null) : null,
        classRevisionCut: input.revision ? (input.classRevisionCut ?? null) : null,
        oneOff: oneOff
          ? {
              educationSystemId: oneOff.educationSystemId ?? null,
              gradeId: oneOff.gradeId,
              subjectId: oneOff.subjectId,
              price: oneOff.price,
              cut: { type: oneOff.centerShareType, value: oneOff.centerShareValue },
            }
          : null,
      },
      ofClass
        ? {
            roomId: ofClass.roomId,
            extraRoomIds: ofClass.roomId ? ofClass.extraRooms.map((extra) => extra.roomId) : [],
            price: ofClass.price,
            cut: { type: ofClass.centerShareType, value: ofClass.centerShareValue },
          }
        : null,
    );
    if (changed.length > 0) return { ok: false, error: "needsTeacher", changed };
  }
  try {
    let result: CreateManualSessionResult;
    if (details.classGroupId) {
      const revision = input.revision
        ? { ...input.revision, price: input.classRevisionPrice ?? null, cut: input.classRevisionCut ?? null }
        : undefined;
      result = await createManualSession(
        db,
        centerId,
        { ...slot, classGroupId: details.classGroupId, revision },
        writeOptions,
      );
    } else {
      if (!input.oneOff) return { ok: false, error: "oneOffRequired" };
      result = await createOneOffSession(db, centerId, { ...slot, ...input.oneOff, revision: input.revision }, writeOptions);
    }
    if (!result.ok) return result;
    return {
      ok: true,
      sessionId: result.sessionId,
      teacherUserId: loaded.request.requestedBy,
      membershipAdded: outcome.membershipAdded,
      conflicts: result.conflicts,
    };
  } catch (error) {
    if (error instanceof RequestStepRefusal) return { ok: false, error: error.error };
    throw error;
  }
}

/**
 * Decline a class or session request (Y9). For a requester who is not a member
 * here, `block` also adds them to this branch's block list in the same
 * transaction ("Block requests from this teacher"); a member is never blocked
 * this way (the trusted switch is theirs). Audited `changeRequest.decline`
 * (`blocked` true when a block was written) on the same transaction.
 */
export async function declineTeacherRequest(
  db: PrismaClient,
  centerId: string,
  requestId: string,
  options: { actorUserId: string; block: boolean; now?: Date },
): Promise<{ ok: true; blocked: boolean } | { ok: false; error: "notFound" | "notPending" | "memberNotBlockable" }> {
  return db.$transaction(async (tx) => {
    const locked = await tx.$queryRaw<{ status: ChangeRequestStatus; requestedBy: string }[]>`
      SELECT "status", "requestedBy" FROM "ChangeRequest" WHERE "id" = ${requestId} AND "centerId" = ${centerId} FOR UPDATE`;
    if (locked.length === 0) return { ok: false as const, error: "notFound" as const };
    if (locked[0].status !== PENDING) return { ok: false as const, error: "notPending" as const };
    const requestedBy = locked[0].requestedBy;
    let blocked = false;
    if (options.block) {
      const member = await tx.membership.findFirst({
        where: scopedWhere(centerId, { userId: requestedBy, role: "TEACHER" as const, active: true }),
        select: { id: true },
      });
      if (member) return { ok: false as const, error: "memberNotBlockable" as const };
      await blockTeacherRequests(tx, centerId, requestedBy, options.actorUserId);
      blocked = true;
    }
    const at = options.now ?? new Date();
    await tx.changeRequest.update({
      where: { id: requestId },
      data: { status: "DECLINED", resolvedBy: options.actorUserId, resolvedAt: at },
    });
    // BUG5 (note 31): whoever asked is told. Never that they were blocked.
    await notifyRequestAnswered(tx, { id: requestId, centerId, requestedBy }, "declined", at);
    await writeAuditRow(tx, {
      centerId,
      actorUserId: options.actorUserId,
      action: "changeRequest.decline",
      entityType: "ChangeRequest",
      entityId: requestId,
      before: { status: "PENDING" },
      after: { status: "DECLINED", blocked },
    });
    return { ok: true as const, blocked };
  });
}

// ─────────────────────────────────────────────────────────────────────────
// Y10 (D-Y10) — schedule requests. A teacher asks; the branch decides. Each
// approval calls the UNCHANGED writer — `rescheduleSession` (approve with
// edits: staff may change the date, time and rooms), `cancelSession`, or the
// class's period change (`updateClassWithSessions`) / `deactivateClass` — so
// its conflict, pause, payment (D-07) and notice rules all apply. The request
// is locked and re-checked PENDING, then marked APPROVED with its audit rows,
// on the writer's own transaction: a refusal anywhere leaves it PENDING and
// changes nothing. Declining is `declineTeacherRequest`, as for the others.
// ─────────────────────────────────────────────────────────────────────────

export type ScheduleApprovalPermission = "approvals.manage" | "session.manage" | "session.cancel" | "class.manage";

export type ScheduleApprovalOptions = {
  actorUserId: string;
  can: (permission: ScheduleApprovalPermission) => boolean;
  now?: Date;
  locale?: string;
  /** AA14 (U4) — a reschedule only: a cancel or an end-class request is approved as asked. */
  stage?: ApprovalStage;
  knownConflicts?: ReadonlySet<string>;
};

type ScheduleRequestRow = { id: string; payload: Prisma.JsonValue };

async function loadPendingSchedule(
  db: Db,
  centerId: string,
  requestId: string,
  type: "RESCHEDULE_SESSION" | "CANCEL_SESSION" | "END_CLASS",
  stage: ApprovalStage = APPROVE,
): Promise<{ ok: true; request: ScheduleRequestRow } | { ok: false; error: "notFound" | "notPending" }> {
  const request = await db.changeRequest.findFirst({
    where: scopedWhere(centerId, { id: requestId, type }),
    select: { id: true, payload: true, status: true },
  });
  if (!request) return { ok: false, error: "notFound" };
  if (request.status !== (stage.kind === "accept" ? AWAITING_TEACHER : PENDING)) return { ok: false, error: "notPending" };
  return { ok: true, request };
}

export type ApproveRescheduleInput = {
  date: Date;
  startTime: string;
  endTime: string;
  /** The room set staff chose — omitted keeps the session's own (as `rescheduleSession`). */
  roomId?: string | null;
  extraRoomIds?: string[];
};

export type ApproveRescheduleResult =
  | { ok: true; sessionId: string; newSessionId: string; conflicts: DatedConflict[] }
  | { ok: false; error: "forbidden" | "notFound" | "notPending" }
  | NeedsTeacher
  | Exclude<RescheduleSessionResult, { ok: true }>;

/**
 * Approve a `RESCHEDULE_SESSION` request **with edits** (Y10): the dialog opens
 * on the teacher's proposed date and time and the session's room set; staff
 * may change any of them. Needs `approvals.manage` and `session.manage` (the
 * staff Reschedule's own gate). The session comes from the request, never the
 * form. The move, the request's APPROVED status and the audit rows
 * (`session.reschedule`, `changeRequest.approve`) commit together. AA14 (U4):
 * with a changed date, time or room set, `needsTeacher`.
 */
export async function approveRescheduleRequest(
  db: PrismaClient,
  centerId: string,
  requestId: string,
  input: ApproveRescheduleInput,
  options: ScheduleApprovalOptions & { confirmConflicts: boolean; conflictPolicy: ConflictPolicy },
): Promise<ApproveRescheduleResult> {
  if (!options.can("approvals.manage") || !options.can("session.manage")) return { ok: false, error: "forbidden" };
  const stage = options.stage ?? APPROVE;
  const loaded = await loadPendingSchedule(db, centerId, requestId, "RESCHEDULE_SESSION", stage);
  if (!loaded.ok) return loaded;
  const asked = readRescheduleRequest(loaded.request.payload);
  const { sessionId } = asked;
  const before = await db.session.findFirst({
    where: scopedWhere(centerId, { id: sessionId }),
    select: { date: true, startTime: true, endTime: true, roomId: true, extraRooms: { select: { roomId: true } } },
  });
  if (!before) return { ok: false, error: "notFound" };
  if (stage.kind === "approve") {
    const own = { roomId: before.roomId, extraRoomIds: before.roomId ? before.extraRooms.map((extra) => extra.roomId) : [] };
    const changed = rescheduleRequestChanges(
      asked,
      {
        date: dateKey(input.date),
        startTime: input.startTime,
        endTime: input.endTime,
        ...(input.roomId !== undefined ? { roomId: input.roomId, extraRoomIds: input.extraRoomIds ?? [] } : own),
      },
      own,
    );
    if (changed.length > 0) return { ok: false, error: "needsTeacher", changed };
  }

  try {
    const result = await rescheduleSession(
      db,
      centerId,
      sessionId,
      {
        date: input.date,
        startTime: input.startTime,
        endTime: input.endTime,
        ...(input.roomId !== undefined ? { roomId: input.roomId, extraRoomIds: input.extraRoomIds ?? [] } : {}),
      },
      options.conflictPolicy,
      options.locale ?? "en",
      {
        confirmConflicts: options.confirmConflicts,
        knownConflicts: options.knownConflicts,
        actorUserId: options.actorUserId,
        now: options.now,
        hooks: {
          before: (tx) => lockRequest(tx, centerId, requestId, stage, options.now ?? new Date()),
          after: async (tx, newSessionId) => {
            const created = await tx.session.findFirstOrThrow({
              where: scopedWhere(centerId, { id: newSessionId }),
              select: { date: true, roomId: true },
            });
            // The staff Reschedule's own audit row, now on the move's transaction.
            await writeAuditRow(tx, {
              centerId,
              actorUserId: options.actorUserId,
              action: "session.reschedule",
              entityType: "Session",
              entityId: sessionId,
              before: { date: before.date.toISOString(), startTime: before.startTime, endTime: before.endTime, roomId: before.roomId },
              after: {
                date: created.date.toISOString(),
                startTime: input.startTime,
                endTime: input.endTime,
                roomId: created.roomId,
                newSessionId,
                changeRequestId: requestId,
              },
            });
            await markApproved(tx, centerId, requestId, stage, options, { sessionId, newSessionId });
          },
        },
      },
    );
    if (!result.ok) return result;
    return { ok: true, sessionId, newSessionId: result.session.id, conflicts: result.conflicts };
  } catch (error) {
    if (error instanceof RequestStepRefusal) return { ok: false, error: error.error === "notPending" ? "notPending" : "notFound" };
    throw error;
  }
}

export type ApproveCancelResult =
  | { ok: true; sessionId: string }
  | {
      ok: false;
      error: "forbidden" | "notFound" | "notPending" | "alreadyCancelled" | "alreadyRescheduled" | "sessionClosed" | "hasPayments";
    };

/**
 * Approve a `CANCEL_SESSION` request (Y10) as asked — `cancelSession`
 * unchanged: refused while the session holds an active payment (D-07 (c),
 * `hasPayments` — staff void or refund first, then approve), refused once it
 * closed; its students and bookers are told and its open bookings cancelled.
 * Needs `approvals.manage` and `session.cancel` (the staff Cancel's gate).
 * On a refusal the request stays PENDING.
 */
export async function approveCancelRequest(
  db: PrismaClient,
  centerId: string,
  requestId: string,
  options: ScheduleApprovalOptions,
): Promise<ApproveCancelResult> {
  if (!options.can("approvals.manage") || !options.can("session.cancel")) return { ok: false, error: "forbidden" };
  return db.$transaction(async (tx): Promise<ApproveCancelResult> => {
    const locked = await tx.$queryRaw<{ status: ChangeRequestStatus; type: ChangeRequestType; payload: Prisma.JsonValue }[]>`
      SELECT "status", "type", "payload" FROM "ChangeRequest" WHERE "id" = ${requestId} AND "centerId" = ${centerId} FOR UPDATE`;
    if (locked.length === 0 || locked[0].type !== "CANCEL_SESSION") return { ok: false, error: "notFound" };
    if (locked[0].status !== PENDING) return { ok: false, error: "notPending" };
    const { sessionId } = readCancelRequest(locked[0].payload);
    // A refusal is returned, not thrown, so cancelSession's lazy end-of-day close still commits.
    const result = await cancelSession(tx, centerId, sessionId, { now: options.now });
    if (!result.ok) return { ok: false, error: result.error };
    await writeAuditRow(tx, {
      centerId,
      actorUserId: options.actorUserId,
      action: "session.cancel",
      entityType: "Session",
      entityId: sessionId,
      before: { status: "SCHEDULED" },
      after: { status: "CANCELLED", changeRequestId: requestId },
    });
    await markApproved(tx, centerId, requestId, APPROVE, options, { sessionId });
    return { ok: true, sessionId };
  }, WRITE_TRANSACTION_OPTIONS);
}

export type ApproveBringResult = { ok: true } | { ok: false; error: "forbidden" | "notFound" | "notPending" | SwitchBringError };

/**
 * ADD6 (D-ADD6-2): **Allow** on a `BRING_STUDENTS` request: this teacher may
 * bring private students of their own from now on, once for all of them. Whoever
 * answers class requests answers it (`approvals.manage` and `class.manage`).
 * A teacher whose premium ended while it waited cannot be allowed until they
 * renew: the request stays. Decline is `declineTeacherRequest`, as for the others.
 */
export async function approveBringRequest(
  db: PrismaClient,
  centerId: string,
  requestId: string,
  options: { actorUserId: string; can: (permission: "approvals.manage" | "class.manage") => boolean; now?: Date },
): Promise<ApproveBringResult> {
  if (!options.can("approvals.manage") || !options.can("class.manage")) return { ok: false, error: "forbidden" };
  const now = options.now ?? new Date();
  return db.$transaction(async (tx): Promise<ApproveBringResult> => {
    const locked = await tx.$queryRaw<{ status: ChangeRequestStatus; type: ChangeRequestType; requestedBy: string }[]>`
      SELECT "status", "type", "requestedBy" FROM "ChangeRequest" WHERE "id" = ${requestId} AND "centerId" = ${centerId} FOR UPDATE`;
    if (locked.length === 0 || locked[0].type !== "BRING_STUDENTS") return { ok: false, error: "notFound" };
    if (locked[0].status !== PENDING) return { ok: false, error: "notPending" };
    const allowed = await setBringRight(tx, {
      centerId,
      teacherUserId: locked[0].requestedBy,
      on: true,
      by: "request",
      actorUserId: options.actorUserId,
      now,
    });
    if (!allowed.ok) return allowed;
    await markApproved(tx, centerId, requestId, APPROVE, { ...options, now }, {});
    return { ok: true };
  }, WRITE_TRANSACTION_OPTIONS);
}

export type ApproveEndClassError =
  | "forbidden"
  | "notFound"
  | "notPending"
  | "classNotFound"
  | "classInactive"
  | "notBeforeEnd"
  | "noPrimary"
  | Exclude<UpdateClassResult, { ok: true }>["error"];

export type ApproveEndClassResult =
  | { ok: true; classGroupId: string; outcome: "ended" | "deactivated"; deleted: number; kept: number; cancelled: number }
  | { ok: false; error: ApproveEndClassError };

/**
 * Approve an `END_CLASS` request (Y10) as asked: the class stops after the
 * last date. Normally that is the class's **period change** —
 * `updateClassWithSessions` with the class's own values and the end date moved
 * to the last date (R4: pristine sessions after it are removed; one with
 * attendance, payments, bookings, homework or a manual edit is kept and
 * counted, for staff to cancel by hand). A last date before the class has
 * even started leaves no period to keep, so the class is **deactivated**
 * instead (`deactivateClass`: pristine future sessions deleted, the rest
 * cancelled through `cancelSession`). Needs `approvals.manage` and
 * `class.manage` (both writers' gate). A class already ending on or before
 * the last date is `notBeforeEnd`; an inactive one `classInactive`.
 */
export async function approveEndClassRequest(
  db: PrismaClient,
  centerId: string,
  requestId: string,
  options: ScheduleApprovalOptions,
): Promise<ApproveEndClassResult> {
  if (!options.can("approvals.manage") || !options.can("class.manage")) return { ok: false, error: "forbidden" };
  const loaded = await loadPendingSchedule(db, centerId, requestId, "END_CLASS");
  if (!loaded.ok) return loaded;
  const { classGroupId, lastDate } = readEndClassRequest(loaded.request.payload);
  const classGroup = await db.classGroup.findFirst({
    where: scopedWhere(centerId, { id: classGroupId }),
    select: {
      id: true,
      active: true,
      teacherId: true,
      subjectId: true,
      gradeId: true,
      educationSystemId: true,
      roomId: true,
      extraRooms: { select: { roomId: true }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] },
      price: true,
      centerShareType: true,
      centerShareValue: true,
      lateThresholdMinutes: true,
      startDate: true,
      endDate: true,
    },
  });
  if (!classGroup) return { ok: false, error: "classNotFound" };
  if (!classGroup.active) return { ok: false, error: "classInactive" };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(lastDate) || lastDate >= dateKey(classGroup.endDate)) {
    return { ok: false, error: "notBeforeEnd" };
  }

  const hooks = (outcome: "ended" | "deactivated"): WriteHooks => ({
    before: (tx) => lockRequest(tx, centerId, requestId, APPROVE, options.now ?? new Date()),
    after: (tx) => markApproved(tx, centerId, requestId, APPROVE, options, { classGroupId, lastDate, outcome }),
  });

  try {
    if (lastDate < dateKey(classGroup.startDate)) {
      const result = await deactivateClass(db, centerId, classGroupId, {
        actorUserId: options.actorUserId,
        now: options.now,
        hooks: hooks("deactivated"),
      });
      if (!result.ok) return { ok: false, error: result.error === "alreadyInactive" ? "classInactive" : "classNotFound" };
      return { ok: true, classGroupId, outcome: "deactivated", deleted: result.deleted, kept: 0, cancelled: result.cancelled };
    }
    if (!classGroup.roomId) return { ok: false, error: "noPrimary" };
    const result = await updateClassWithSessions(
      db,
      centerId,
      classGroupId,
      {
        teacherId: classGroup.teacherId,
        subjectId: classGroup.subjectId,
        gradeId: classGroup.gradeId,
        educationSystemId: classGroup.educationSystemId,
        roomId: classGroup.roomId,
        extraRoomIds: classGroup.extraRooms.map((extra) => extra.roomId),
        price: classGroup.price,
        centerShareType: classGroup.centerShareType,
        centerShareValue: classGroup.centerShareValue,
        lateThresholdMinutes: classGroup.lateThresholdMinutes,
        startDate: classGroup.startDate,
        endDate: dayMarker(lastDate),
      },
      // Only dates are removed; a clash in what remains is refused, never confirmed for staff.
      // BUG2: how students join is left out, so it stays as stored and no waiting request is touched.
      { confirmConflicts: false, actorUserId: options.actorUserId, now: options.now, locale: options.locale },
      hooks("ended"),
    );
    if (!result.ok) return { ok: false, error: result.error };
    return {
      ok: true,
      classGroupId,
      outcome: "ended",
      deleted: result.report?.deleted ?? 0,
      kept: result.report?.kept.length ?? 0,
      cancelled: 0,
    };
  } catch (error) {
    if (error instanceof RequestStepRefusal) return { ok: false, error: error.error === "notPending" ? "notPending" : "notFound" };
    throw error;
  }
}
