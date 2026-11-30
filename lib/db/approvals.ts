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
  decideConflicts,
  findSessionConflicts,
  zonedClock,
  type ScheduleConflict,
} from "../scheduling.ts";
import { effectiveRoomIds } from "../rooms.ts";
import { writeSessionExtraRooms } from "./room-sets.ts";
import { branchPauseRefusal } from "./branch-pauses.ts";
import { centerTimeZone, runInTransaction } from "./session-lifecycle.ts";
import { loadSessionOccupancy, slotTakenError, writeConfirmedConflictAudit } from "./slot-conflicts.ts";
import { scopedData, scopedWhere } from "./tenant-scope.ts";
import { weeklySlotsError } from "../scheduling.ts";
import { readClassRequest, readSessionRequest } from "../teacher-requests.ts";
import {
  createClassWithSessions,
  createManualSession,
  createOneOffSession,
  type ClassInput,
  type ClassSlot,
  type CreateClassResult,
  type CreateManualSessionResult,
  type DatedConflict,
  type SessionSyncReport,
  type WriteHooks,
} from "./class-sessions.ts";
import { addTeacherMembership, type TeacherRefusal } from "./teacher-membership.ts";
import { writeAuditRow } from "./audit-row.ts";
import { blockTeacherRequests } from "./teacher-requests.ts";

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
const NEW_SESSION: ChangeRequestType = "NEW_SESSION";

export type ResolveChangeRequestResult =
  | { ok: true; changeRequest: ChangeRequest }
  | { ok: false; error: "notFound" | "notPending" | "needsClass" };

export async function resolveChangeRequest(
  db: Db,
  centerId: string,
  changeRequestId: string,
  decision: Exclude<ChangeRequestStatus, "PENDING">,
  resolvedBy: string,
): Promise<ResolveChangeRequestResult> {
  const existing = await db.changeRequest.findFirst({
    where: scopedWhere(centerId, { id: changeRequestId }),
  });
  if (!existing) return { ok: false, error: "notFound" };
  if (existing.status !== PENDING) return { ok: false, error: "notPending" };
  // Y9: a class request is approved only by creating its class (`approveClassRequest`).
  if (decision === "APPROVED" && existing.type === "NEW_CLASS") return { ok: false, error: "needsClass" };

  const updated = await db.changeRequest.update({
    where: { id: changeRequestId },
    data: { status: decision, resolvedBy, resolvedAt: new Date() },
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
  decision: Exclude<ChangeRequestStatus, "PENDING">,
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

    if (decision === "DECLINED") {
      const updated = await tx.changeRequest.update({
        where: { id: changeRequestId },
        data: { status: "DECLINED", resolvedBy, resolvedAt: new Date() },
      });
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
    if (conflictDecision === "denied") return { ok: false, error: "conflict", conflicts };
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
      data: { status: "APPROVED", resolvedBy, resolvedAt: new Date() },
    });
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
  | TeacherRefusal
  | "matchFound";

/** The permissions an approval needs: the queue's, the writer's own, and adding a teacher. */
export type ApproveRequestPermission = "approvals.manage" | "class.manage" | "session.manage" | "teacher.manage";

export type ApproveRequestOptions = {
  actorUserId: string;
  confirmConflicts: boolean;
  /** The caller's permission check (`ctxCan` in the action, the stored matrix in a gate). */
  can: (permission: ApproveRequestPermission) => boolean;
  now?: Date;
  locale?: string;
};

type PendingRequest = { id: string; requestedBy: string; payload: Prisma.JsonValue; type: ChangeRequestType };

async function loadPendingRequest(
  db: Db,
  centerId: string,
  requestId: string,
  type: ChangeRequestType,
): Promise<{ ok: true; request: PendingRequest; member: boolean } | { ok: false; error: "notFound" | "notPending" }> {
  const request = await db.changeRequest.findFirst({
    where: scopedWhere(centerId, { id: requestId, type }),
    select: { id: true, requestedBy: true, payload: true, type: true, status: true },
  });
  if (!request) return { ok: false, error: "notFound" };
  if (request.status !== PENDING) return { ok: false, error: "notPending" };
  const membership = await db.membership.findFirst({
    where: scopedWhere(centerId, { userId: request.requestedBy, role: "TEACHER" as const, active: true }),
    select: { id: true },
  });
  return { ok: true, request, member: Boolean(membership) };
}

/**
 * The two writes every approval wraps around its create, on the create's own
 * transaction: `before` locks the request row, re-checks it is still PENDING
 * (a second approver waits, then sees `notPending`) and — for a non-member —
 * adds the requester's own account as this branch's teacher; `after` marks it
 * APPROVED and writes `changeRequest.approve` with the created id.
 */
function approvalHooks(
  centerId: string,
  request: PendingRequest,
  contactPhone: string | null,
  options: ApproveRequestOptions,
  created: "classGroupId" | "sessionId",
  outcome: { membershipAdded: boolean },
): WriteHooks {
  return {
    before: async (tx) => {
      const locked = await tx.$queryRaw<{ status: ChangeRequestStatus }[]>`
        SELECT "status" FROM "ChangeRequest" WHERE "id" = ${request.id} AND "centerId" = ${centerId} FOR UPDATE`;
      if (locked.length === 0) throw new RequestStepRefusal("notFound");
      if (locked[0].status !== PENDING) throw new RequestStepRefusal("notPending");
      const membership = await tx.membership.findFirst({
        where: scopedWhere(centerId, { userId: request.requestedBy, role: "TEACHER" as const, active: true }),
        select: { id: true },
      });
      if (membership) return;
      if (!options.can("teacher.manage")) throw new RequestStepRefusal("forbidden");
      const user = await tx.user.findUnique({
        where: { id: request.requestedBy },
        select: { firstName: true, lastName: true, email: true, locale: true },
      });
      if (!user) throw new RequestStepRefusal("notFound");
      const added = await addTeacherMembership(
        tx,
        centerId,
        {
          firstName: user.firstName,
          lastName: user.lastName,
          email: user.email,
          phone: contactPhone,
          altPhone: null,
          locale: user.locale ?? "en",
        },
        {
          actorUserId: options.actorUserId,
          linkUserId: null,
          accountUserId: request.requestedBy,
          via: "changeRequest.approve",
          refusePrivileged: false,
        },
      );
      if (!added.ok) throw new RequestStepRefusal(added.error);
      outcome.membershipAdded = true;
    },
    after: async (tx, createdId) => {
      await tx.changeRequest.update({
        where: { id: request.id },
        data: { status: "APPROVED", resolvedBy: options.actorUserId, resolvedAt: options.now ?? new Date() },
      });
      await writeAuditRow(tx, {
        centerId,
        actorUserId: options.actorUserId,
        action: "changeRequest.approve",
        entityType: "ChangeRequest",
        entityId: request.id,
        before: { status: "PENDING" },
        after: { status: "APPROVED", [created]: createdId, membershipAdded: outcome.membershipAdded },
      });
    },
  };
}

export type ApproveClassRequestInput = Omit<ClassInput, "teacherId"> & { slots: ClassSlot[] };

export type ApproveClassRequestResult =
  | { ok: true; classGroupId: string; teacherUserId: string; membershipAdded: boolean; report: SessionSyncReport }
  | { ok: false; error: ApproveRequestError }
  | Exclude<CreateClassResult, { ok: true }>;

/**
 * Approve a `NEW_CLASS` request with the class staff typed (Y9). The teacher
 * is always the requester — never a posted id. Needs `approvals.manage` and
 * `class.manage`, plus `teacher.manage` when it adds the requester as a
 * teacher here.
 */
export async function approveClassRequest(
  db: PrismaClient,
  centerId: string,
  requestId: string,
  input: ApproveClassRequestInput,
  options: ApproveRequestOptions,
): Promise<ApproveClassRequestResult> {
  if (!options.can("approvals.manage") || !options.can("class.manage")) return { ok: false, error: "forbidden" };
  const loaded = await loadPendingRequest(db, centerId, requestId, "NEW_CLASS");
  if (!loaded.ok) return loaded;
  if (!loaded.member && !options.can("teacher.manage")) return { ok: false, error: "forbidden" };
  // A request becomes a class with at least one weekly row (the New class dialog's rule).
  if (weeklySlotsError(input.slots, { required: true })) return { ok: false, error: "slotsRequired" };

  const outcome = { membershipAdded: false };
  const details = readClassRequest(loaded.request.payload);
  try {
    const result = await createClassWithSessions(
      db,
      centerId,
      { ...input, teacherId: loaded.request.requestedBy },
      { confirmConflicts: options.confirmConflicts, actorUserId: options.actorUserId, now: options.now, locale: options.locale },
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
  /** One-time only — ignored for a request on a class (its price and cut are the class's). */
  oneOff?: {
    title: string;
    subjectId: string | null;
    gradeId: string | null;
    price: number;
    centerShareType: ShareType;
    centerShareValue: number;
  };
};

export type ApproveSessionRequestResult =
  | { ok: true; sessionId: string; teacherUserId: string; membershipAdded: boolean; conflicts: DatedConflict[] }
  | { ok: false; error: ApproveRequestError | "oneOffRequired" }
  | Exclude<CreateManualSessionResult, { ok: true }>;

/**
 * Approve a `NEW_SESSION` request with the session staff typed (Y9). A request
 * on one of the teacher's classes becomes an extra session on **that** class
 * (the class comes from the request, never the form); a one-time request a
 * one-time session with the price and cut staff set. The teacher is the
 * requester. Needs `approvals.manage` and `session.manage`, plus
 * `teacher.manage` when it adds the requester as a teacher here.
 */
export async function approveSessionRequest(
  db: PrismaClient,
  centerId: string,
  requestId: string,
  input: ApproveSessionRequestInput,
  options: ApproveRequestOptions,
): Promise<ApproveSessionRequestResult> {
  if (!options.can("approvals.manage") || !options.can("session.manage")) return { ok: false, error: "forbidden" };
  const loaded = await loadPendingRequest(db, centerId, requestId, "NEW_SESSION");
  if (!loaded.ok) return loaded;
  if (!loaded.member && !options.can("teacher.manage")) return { ok: false, error: "forbidden" };

  const details = readSessionRequest(loaded.request.payload);
  const outcome = { membershipAdded: false };
  const writeOptions = {
    confirmConflicts: options.confirmConflicts,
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
  try {
    let result: CreateManualSessionResult;
    if (details.classGroupId) {
      result = await createManualSession(db, centerId, { ...slot, classGroupId: details.classGroupId }, writeOptions);
    } else {
      if (!input.oneOff) return { ok: false, error: "oneOffRequired" };
      result = await createOneOffSession(db, centerId, { ...slot, ...input.oneOff }, writeOptions);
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
    await tx.changeRequest.update({
      where: { id: requestId },
      data: { status: "DECLINED", resolvedBy: options.actorUserId, resolvedAt: options.now ?? new Date() },
    });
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
