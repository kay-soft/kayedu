import { Prisma, type ChangeRequestStatus, type NotificationKind, type PrismaClient } from "@prisma/client";

// Relative imports on purpose — `npm run check:approvals` and the seed call
// this module directly, outside the Next.js runtime.
import { dedupeKeys } from "../notifications/kinds.ts";
import {
  CONFIRM_DAY_MS,
  isOfferRequestType,
  offerExpired,
  readRequestOffer,
  teacherConfirmDays,
  type OfferRequestType,
  type RequestChangeField,
  type RequestOffer,
} from "../request-offers.ts";
import { conflictKey, dateKey, dayMarker, type ConflictAgreement, type ScheduleConflict } from "../scheduling.ts";
import {
  classRequestPayload,
  pastRequestRefusal,
  readClassRequest,
  readRescheduleRequest,
  readSessionRequest,
  scheduleRequestPayload,
  sessionRequestPayload,
} from "../teacher-requests.ts";
import {
  approveClassRequest,
  approveRescheduleRequest,
  approveSessionRequest,
  dryRun,
  type ApprovalStage,
  type ApproveClassRequestInput,
  type ApproveClassRequestResult,
  type ApproveRequestOptions,
  type ApproveRescheduleInput,
  type ApproveRescheduleResult,
  type ApproveSessionRequestInput,
  type ApproveSessionRequestInputRevision,
  type ApproveSessionRequestResult,
  type ScheduleApprovalOptions,
} from "./approvals.ts";
import { writeAuditRow } from "./audit-row.ts";
import { notify, type NotificationInput } from "./notifications.ts";
import { ACCESSIBLE_CENTER } from "./platform.ts";
import { centerTimeZone, WRITE_TRANSACTION_OPTIONS } from "./session-lifecycle.ts";
import { teacherRequestStanding } from "./teacher-requests.ts";
import { scopedWhere } from "./tenant-scope.ts";

/**
 * AA14 (U4, D-AA14-15…20) — **when the branch changes a teacher's request, the
 * teacher confirms.**
 *
 * - `answerClassRequest` / `answerSessionRequest` / `answerRescheduleRequest`
 *   are what the approve dialogs call: with nothing changed they are the
 *   approve writers (created at once); with a changed field they first run the
 *   same write and roll it back (`dryRun`) — an offer that could not be created
 *   now is refused to staff, who are looking at the dialog — and then store the
 *   branch's version on the request: PENDING → AWAITING_TEACHER, `confirmBy` =
 *   now + the branch's `teacherConfirmDays`, the teacher told.
 * - `acceptOffer` runs that same approve writer from the stored version, in one
 *   transaction. The time or room is checked again there: only the clashes the
 *   branch had already agreed to pass. Refused → nothing is created, the
 *   request goes back to PENDING and the branch's leads are told.
 * - `declineOffer` ends it (DECLINED, `declinedByTeacher`); `withdrawOffer` is
 *   the branch taking its version back (PENDING again, as the teacher sent it).
 * - `expireOffersAt` moves offers past `confirmBy` to EXPIRED **when somebody
 *   reads or writes** (rule 12: no cron). Until then `offerExpired` makes every
 *   page say Expired and every write refuse.
 *
 * Only the teacher answers an offer — never their assistant, who can still
 * withdraw the request (Y10). Audit rows carry ids and the changed fields'
 * names; notices carry the request's id.
 */

type Db = PrismaClient | Prisma.TransactionClient;
type Tx = Prisma.TransactionClient;

const PENDING: ChangeRequestStatus = "PENDING";
const AWAITING_TEACHER: ChangeRequestStatus = "AWAITING_TEACHER";
const EXPIRED: ChangeRequestStatus = "EXPIRED";

/** Back to PENDING: the branch's version is gone, the teacher's own stands. */
const NO_OFFER = { counterPayload: Prisma.DbNull, counterBy: null, counterAt: null, confirmBy: null };

export type OfferSent = { ok: true; offered: true; confirmBy: Date; changed: RequestChangeField[] };

// ── The branch answers ─────────────────────────────────────────────────────

/**
 * Could this be created now? Runs the write without agreeing to any clash, then
 * — when there are some and staff ticked "I understand" — again agreeing to
 * exactly those. Their keys go with the offer.
 */
async function checkOffer<Refusal extends { ok: boolean }>(
  run: (agreement: ConflictAgreement) => Promise<Refusal>,
  confirmConflicts: boolean,
): Promise<{ ok: true; confirmed: string[] } | { ok: false; refusal: Refusal }> {
  const first = await dryRun(() => run({ confirmConflicts: false }));
  if (first === "valid") return { ok: true, confirmed: [] };
  if (!confirmConflicts || !("conflicts" in first)) return { ok: false, refusal: first };
  const confirmed = [...new Set((first.conflicts as ScheduleConflict[]).map(conflictKey))];
  const second = await dryRun(() => run({ confirmConflicts: false, knownConflicts: new Set(confirmed) }));
  return second === "valid" ? { ok: true, confirmed } : { ok: false, refusal: second };
}

type RequestRow = { payload: Prisma.JsonValue; requestedBy: string };

async function loadRow(db: Db, centerId: string, requestId: string): Promise<RequestRow | null> {
  return db.changeRequest.findFirst({
    where: scopedWhere(centerId, { id: requestId }),
    select: { payload: true, requestedBy: true },
  });
}

async function isMember(db: Db, centerId: string, userId: string): Promise<boolean> {
  return (await db.membership.count({ where: scopedWhere(centerId, { userId, role: "TEACHER" as const, active: true }) })) > 0;
}

async function sendOffer(
  db: PrismaClient,
  centerId: string,
  requestId: string,
  input: { teacherUserId: string; counterPayload: Record<string, unknown>; changed: RequestChangeField[] },
  actor: { actorUserId: string; now?: Date },
): Promise<OfferSent | { ok: false; error: "notFound" | "notPending" }> {
  const now = actor.now ?? new Date();
  return db.$transaction(async (tx) => {
    const locked = await lockRow(tx, centerId, requestId);
    if (!locked) return { ok: false as const, error: "notFound" as const };
    if (locked.status !== PENDING) return { ok: false as const, error: "notPending" as const };
    const settings = await tx.centerSettings.findFirst({
      where: scopedWhere(centerId),
      select: { teacherConfirmDays: true },
    });
    const confirmBy = new Date(now.getTime() + teacherConfirmDays(settings) * CONFIRM_DAY_MS);
    await tx.changeRequest.update({
      where: { id: requestId },
      data: {
        status: AWAITING_TEACHER,
        counterPayload: input.counterPayload as Prisma.InputJsonValue,
        counterBy: actor.actorUserId,
        counterAt: now,
        confirmBy,
      },
    });
    await writeAuditRow(tx, {
      centerId,
      actorUserId: actor.actorUserId,
      action: "changeRequest.counter",
      entityType: "ChangeRequest",
      entityId: requestId,
      before: { status: PENDING },
      after: { status: AWAITING_TEACHER, changed: input.changed },
    });
    await notify(tx, [
      {
        userId: input.teacherUserId,
        kind: "REQUEST_CHANGES_PROPOSED",
        centerId,
        payload: { requestId },
        dedupeKey: dedupeKeys.requestOffer("REQUEST_CHANGES_PROPOSED", requestId, now),
      },
    ]);
    return { ok: true as const, offered: true as const, confirmBy, changed: input.changed };
  });
}

const offerDefaults = {
  cut: null,
  acceptsNewStudents: true,
  overCapacityEnabled: false,
  maxStudents: null,
  termId: null,
  revision: null,
  classRevisionPrice: null,
  classRevisionCut: null,
} satisfies Partial<RequestOffer>;

const CHECK: ApprovalStage = { kind: "check" };

/** Approve a `NEW_CLASS` request: created at once when nothing changed, else sent to the teacher to confirm. */
export async function answerClassRequest(
  db: PrismaClient,
  centerId: string,
  requestId: string,
  input: ApproveClassRequestInput,
  options: ApproveRequestOptions,
): Promise<ApproveClassRequestResult | OfferSent> {
  const approved = await approveClassRequest(db, centerId, requestId, input, options);
  if (approved.ok || approved.error !== "needsTeacher") return approved;
  const checked = await checkOffer(
    (agreement) => approveClassRequest(db, centerId, requestId, input, { ...options, ...agreement, stage: CHECK }),
    options.confirmConflicts,
  );
  if (!checked.ok) return checked.refusal;
  const row = await loadRow(db, centerId, requestId);
  if (!row) return { ok: false, error: "notFound" };
  const cut = { type: input.centerShareType, value: input.centerShareValue };
  const { changed } = approved;
  const counterPayload = classRequestPayload(
    {
      educationSystemId: input.educationSystemId,
      subjectId: input.subjectId,
      gradeId: input.gradeId,
      slots: input.slots,
      startDate: dateKey(input.startDate),
      endDate: dateKey(input.endDate),
      proposedPrice: input.price,
      lateThresholdMinutes: input.lateThresholdMinutes,
      requiresConfirmation: input.requiresConfirmation,
      sessionBookingMode: input.sessionBookingMode ?? null,
      note: null,
      contactPhone: null,
    },
    {
      ...offerDefaults,
      roomId: input.roomId,
      extraRoomIds: input.extraRoomIds,
      cut,
      acceptsNewStudents: input.acceptsNewStudents,
      overCapacityEnabled: input.overCapacityEnabled ?? false,
      maxStudents: input.maxStudents ?? null,
      termId: input.termId ?? null,
      changed,
      confirmed: checked.confirmed,
      member: await isMember(db, centerId, row.requestedBy),
    },
  );
  return sendOffer(db, centerId, requestId, { teacherUserId: row.requestedBy, counterPayload, changed }, options);
}

/** Approve a `NEW_SESSION` request: created at once when nothing changed, else sent to the teacher to confirm. */
export async function answerSessionRequest(
  db: PrismaClient,
  centerId: string,
  requestId: string,
  input: ApproveSessionRequestInput & ApproveSessionRequestInputRevision,
  options: ApproveRequestOptions,
): Promise<ApproveSessionRequestResult | OfferSent> {
  const approved = await approveSessionRequest(db, centerId, requestId, input, options);
  if (approved.ok || approved.error !== "needsTeacher") return approved;
  const checked = await checkOffer(
    (agreement) => approveSessionRequest(db, centerId, requestId, input, { ...options, ...agreement, stage: CHECK }),
    options.confirmConflicts,
  );
  if (!checked.ok) return checked.refusal;
  const row = await loadRow(db, centerId, requestId);
  if (!row) return { ok: false, error: "notFound" };
  const { classGroupId } = readSessionRequest(row.payload);
  const oneOff = classGroupId ? null : (input.oneOff ?? null);
  const { changed } = approved;
  const counterPayload = sessionRequestPayload(
    {
      classGroupId,
      title: oneOff?.title ?? null,
      subjectId: oneOff?.subjectId ?? null,
      gradeId: oneOff?.gradeId ?? null,
      educationSystemId: oneOff?.educationSystemId ?? null,
      proposedPrice: oneOff?.price ?? null,
      date: dateKey(input.date),
      startTime: input.startTime,
      endTime: input.endTime,
      preferredRoomId: null,
      note: null,
      contactPhone: null,
      kind: input.revision ? (input.revision.kind ?? "REVISION") : "REGULAR",
    },
    {
      ...offerDefaults,
      roomId: input.roomId,
      extraRoomIds: input.extraRoomIds,
      cut: oneOff ? { type: oneOff.centerShareType, value: oneOff.centerShareValue } : null,
      revision: input.revision ?? null,
      classRevisionPrice: classGroupId && input.revision ? (input.classRevisionPrice ?? null) : null,
      classRevisionCut: classGroupId && input.revision ? (input.classRevisionCut ?? null) : null,
      changed,
      confirmed: checked.confirmed,
      member: await isMember(db, centerId, row.requestedBy),
    },
  );
  return sendOffer(db, centerId, requestId, { teacherUserId: row.requestedBy, counterPayload, changed }, options);
}

type RescheduleOptions = Parameters<typeof approveRescheduleRequest>[4];

/** Approve a `RESCHEDULE_SESSION` request: moved at once when nothing changed, else sent to the teacher to confirm. */
export async function answerRescheduleRequest(
  db: PrismaClient,
  centerId: string,
  requestId: string,
  input: ApproveRescheduleInput,
  options: RescheduleOptions,
): Promise<ApproveRescheduleResult | OfferSent> {
  const approved = await approveRescheduleRequest(db, centerId, requestId, input, options);
  if (approved.ok || approved.error !== "needsTeacher") return approved;
  const checked = await checkOffer(
    (agreement) => approveRescheduleRequest(db, centerId, requestId, input, { ...options, ...agreement, stage: CHECK }),
    options.confirmConflicts,
  );
  if (!checked.ok) return checked.refusal;
  const row = await loadRow(db, centerId, requestId);
  if (!row) return { ok: false, error: "notFound" };
  const { sessionId } = readRescheduleRequest(row.payload);
  // Rooms left out keep the session's own: the offer names them, so the teacher sees them and Accept uses them.
  const own =
    input.roomId === undefined
      ? await db.session.findFirst({
          where: scopedWhere(centerId, { id: sessionId }),
          select: { roomId: true, extraRooms: { select: { roomId: true } } },
        })
      : null;
  const { changed } = approved;
  const counterPayload = scheduleRequestPayload(
    {
      type: "RESCHEDULE_SESSION",
      details: { sessionId, date: dateKey(input.date), startTime: input.startTime, endTime: input.endTime, reason: null },
    },
    {
      ...offerDefaults,
      roomId: input.roomId === undefined ? (own?.roomId ?? null) : input.roomId,
      extraRoomIds: input.roomId === undefined ? (own?.extraRooms.map((extra) => extra.roomId) ?? []) : (input.extraRoomIds ?? []),
      changed,
      confirmed: checked.confirmed,
      member: await isMember(db, centerId, row.requestedBy),
    },
  );
  return sendOffer(db, centerId, requestId, { teacherUserId: row.requestedBy, counterPayload, changed }, options);
}

// ── The request row ────────────────────────────────────────────────────────

type LockedRow = {
  id: string;
  status: ChangeRequestStatus;
  requestedBy: string;
  counterAt: Date | null;
  confirmBy: Date | null;
};

async function lockRow(tx: Tx, centerId: string, requestId: string): Promise<LockedRow | null> {
  const [row] = await tx.$queryRaw<LockedRow[]>`
    SELECT "id", "status", "requestedBy", "counterAt", "confirmBy" FROM "ChangeRequest"
    WHERE "id" = ${requestId} AND "centerId" = ${centerId} FOR UPDATE`;
  return row ?? null;
}

/**
 * The people a branch's request notices go to: its organization's active
 * OWNERs and its active MANAGERs (their own membership there, or a branch
 * grant to it).
 */
export async function branchLeadIds(tx: Tx, centerId: string): Promise<string[]> {
  const center = await tx.center.findUnique({ where: { id: centerId }, select: { organizationId: true } });
  if (!center) return [];
  const rows = await tx.membership.findMany({
    where: {
      active: true,
      removedAt: null,
      OR: [
        { role: "OWNER", center: { organizationId: center.organizationId, deletedAt: null } },
        { role: "MANAGER", centerId },
        { role: "MANAGER", branchGrants: { some: { centerId } } },
      ],
    },
    select: { userId: true },
  });
  return [...new Set(rows.map((row) => row.userId))];
}

type BranchNoticeKind = Extract<NotificationKind, "REQUEST_NEEDS_REVIEW" | "REQUEST_TEACHER_DECLINED" | "REQUEST_EXPIRED">;

async function tellBranch(tx: Tx, centerId: string, kind: BranchNoticeKind, requestId: string, counterAt: Date): Promise<void> {
  const leads = await branchLeadIds(tx, centerId);
  await notify(
    tx,
    leads.map(
      (userId): NotificationInput => ({
        userId,
        kind,
        centerId,
        payload: { requestId },
        dedupeKey: dedupeKeys.requestOffer(kind, requestId, counterAt),
      }),
    ),
  );
}

// ── Expiry, on read (rule 12) ──────────────────────────────────────────────

/** One locked offer past its time: EXPIRED, and the branch told once. */
async function expireLocked(tx: Tx, centerId: string, row: LockedRow, now: Date): Promise<void> {
  await tx.changeRequest.update({ where: { id: row.id }, data: { status: EXPIRED, resolvedAt: now } });
  if (row.counterAt) await tellBranch(tx, centerId, "REQUEST_EXPIRED", row.id, row.counterAt);
}

/** Moves this branch's offers past `confirmBy` to EXPIRED. Called before a page that lists requests reads them. */
export async function expireOffersAt(
  db: PrismaClient,
  centerId: string,
  options: { requestedBy?: string; now?: Date } = {},
): Promise<number> {
  const now = options.now ?? new Date();
  const due = await db.changeRequest.findMany({
    where: scopedWhere(centerId, {
      status: AWAITING_TEACHER,
      confirmBy: { lte: now },
      ...(options.requestedBy ? { requestedBy: options.requestedBy } : {}),
    }),
    select: { id: true },
    take: 100,
  });
  let expired = 0;
  for (const { id } of due) {
    expired += await db.$transaction(async (tx) => {
      const row = await lockRow(tx, centerId, id);
      if (!row || !offerExpired(row, now)) return 0;
      await expireLocked(tx, centerId, row, now);
      return 1;
    });
  }
  return expired;
}

/** A teacher's own offers past their time, at every branch they asked — found by their own rows, moved one branch at a time. */
export async function expireOwnOffers(db: PrismaClient, teacherUserId: string, now: Date = new Date()): Promise<void> {
  const branches = await db.center.findMany({
    where: {
      ...ACCESSIBLE_CENTER,
      changeRequests: { some: { requestedBy: teacherUserId, status: AWAITING_TEACHER, confirmBy: { lte: now } } },
    },
    select: { id: true },
  });
  for (const branch of branches) await expireOffersAt(db, branch.id, { requestedBy: teacherUserId, now });
}

// ── The teacher answers ────────────────────────────────────────────────────

export type AcceptOfferError =
  | "notFound"
  /** No longer waiting for the teacher (answered, withdrawn, or the branch sent another version). */
  | "notPending"
  | "offerExpired"
  /** The branch blocked them, or ended their membership, after it made the offer. */
  | "offerClosed"
  /** The time or a room was taken since: back to the branch. */
  | "noLongerFree"
  /** Something else about it can't be created any more: back to the branch. */
  | "needsReview";

export type AcceptOfferResult =
  | { ok: true; type: OfferRequestType; createdId: string; membershipAdded: boolean }
  | { ok: false; error: AcceptOfferError };

const NO_LONGER_FREE = new Set([
  "conflict",
  "conflictsNeedConfirmation",
  "duplicateSlot",
  "duplicateSlotCancelled",
  "roomInactive",
  "roomNotFound",
  "branchPaused",
  "pastDate",
  "pastDateNotAllowed",
]);

/**
 * The teacher accepts the branch's version: it is created at once, from
 * `counterPayload`, by the writer an approval uses — the request row locked and
 * re-checked (still this offer, not past its time) on that transaction. The
 * teacher is the actor; the branch gave its permission when it made the offer.
 */
export async function acceptOffer(
  db: PrismaClient,
  input: { centerId: string; requestId: string; teacherUserId: string; locale: string; now?: Date },
): Promise<AcceptOfferResult> {
  const { centerId, requestId, teacherUserId } = input;
  const now = input.now ?? new Date();
  const request = await db.changeRequest.findFirst({
    where: scopedWhere(centerId, { id: requestId, requestedBy: teacherUserId }),
    select: { type: true, status: true, payload: true, counterPayload: true, counterBy: true, counterAt: true, confirmBy: true },
  });
  if (!request || !isOfferRequestType(request.type)) return { ok: false, error: "notFound" };
  if (offerExpired(request, now)) {
    await expireOffersAt(db, centerId, { requestedBy: teacherUserId, now });
    return { ok: false, error: "offerExpired" };
  }
  if (request.status === EXPIRED) return { ok: false, error: "offerExpired" };
  const offer = readRequestOffer(request.counterPayload);
  if (request.status !== AWAITING_TEACHER || !request.counterAt || !offer) return { ok: false, error: "notPending" };

  const standing = await teacherRequestStanding(db, centerId, teacherUserId);
  if (!standing) return { ok: false, error: "notFound" };
  if (offerClosed(standing, offer)) return { ok: false, error: "offerClosed" };

  const counterAt = request.counterAt;
  const options = {
    actorUserId: teacherUserId,
    can: () => true,
    confirmConflicts: false,
    knownConflicts: new Set(offer.confirmed),
    now,
    locale: input.locale,
    stage: { kind: "accept", counterAt, offeredBy: request.counterBy, member: offer.member } satisfies ApprovalStage,
  };
  const outcome = await createFromOffer(db, centerId, requestId, request.type, request.counterPayload, offer, options);
  if (outcome.ok) return { ok: true, type: request.type, createdId: outcome.createdId, membershipAdded: outcome.membershipAdded };
  if (outcome.error === "notFound" && !(await stillAwaiting(db, centerId, requestId, counterAt))) return { ok: false, error: "notFound" };
  if (outcome.error === "notPending") return { ok: false, error: "notPending" };
  if (outcome.error === "membershipEnded") return { ok: false, error: "offerClosed" };

  // Nothing was created: the branch looks at it again.
  const returned = await db.$transaction(async (tx) => {
    const row = await lockRow(tx, centerId, requestId);
    if (!row || row.status !== AWAITING_TEACHER || row.counterAt?.getTime() !== counterAt.getTime()) return false;
    await tx.changeRequest.update({ where: { id: requestId }, data: { status: PENDING, ...NO_OFFER } });
    await tellBranch(tx, centerId, "REQUEST_NEEDS_REVIEW", requestId, counterAt);
    return true;
  });
  if (!returned) return { ok: false, error: "notPending" };
  return { ok: false, error: NO_LONGER_FREE.has(outcome.error) ? "noLongerFree" : "needsReview" };
}

/**
 * Whether the branch still deals with this teacher (SEC-44): a member's offer
 * needs their active TEACHER role there; a newcomer's, only no block.
 */
function offerClosed(standing: { member: boolean; blocked: boolean }, offer: Pick<RequestOffer, "member"> | null): boolean {
  return !standing.member && (standing.blocked || (offer?.member ?? false));
}

async function stillAwaiting(db: Db, centerId: string, requestId: string, counterAt: Date): Promise<boolean> {
  return (await db.changeRequest.count({ where: scopedWhere(centerId, { id: requestId, status: AWAITING_TEACHER, counterAt }) })) > 0;
}

type AcceptOptions = Omit<ApproveRequestOptions, "can"> & { can: () => boolean };
type Created = { ok: true; createdId: string; membershipAdded: boolean } | { ok: false; error: string };

/** The approve writer for the request's type, fed the branch's stored version. */
async function createFromOffer(
  db: PrismaClient,
  centerId: string,
  requestId: string,
  type: OfferRequestType,
  counterPayload: Prisma.JsonValue,
  offer: RequestOffer,
  options: AcceptOptions,
): Promise<Created> {
  const rooms = { roomId: offer.roomId ?? "", extraRoomIds: offer.extraRoomIds };
  if (type === "NEW_CLASS") {
    const terms = readClassRequest(counterPayload);
    if (!offer.cut || terms.proposedPrice === null || !terms.startDate || !terms.endDate) return { ok: false, error: "needsReview" };
    const result = await approveClassRequest(
      db,
      centerId,
      requestId,
      {
        ...rooms,
        subjectId: terms.subjectId,
        gradeId: terms.gradeId,
        educationSystemId: terms.educationSystemId,
        price: terms.proposedPrice,
        centerShareType: offer.cut.type,
        centerShareValue: offer.cut.value,
        lateThresholdMinutes: terms.lateThresholdMinutes ?? 0,
        acceptsNewStudents: offer.acceptsNewStudents,
        requiresConfirmation: terms.requiresConfirmation ?? false,
        ...(terms.sessionBookingMode ? { sessionBookingMode: terms.sessionBookingMode } : {}),
        overCapacityEnabled: offer.overCapacityEnabled,
        maxStudents: offer.maxStudents,
        startDate: dayMarker(terms.startDate),
        endDate: dayMarker(terms.endDate),
        termId: offer.termId,
        slots: terms.slots,
      },
      options,
    );
    return result.ok
      ? { ok: true, createdId: result.classGroupId, membershipAdded: result.membershipAdded }
      : { ok: false, error: result.error };
  }

  const slot = type === "NEW_SESSION" ? readSessionRequest(counterPayload) : readRescheduleRequest(counterPayload);
  // The day or time may have come while the offer waited (AA5: a teacher never asks for the past).
  const past = pastRequestRefusal({ day: slot.date, startTime: slot.startTime }, options.now ?? new Date(), await centerTimeZone(db, centerId));
  if (past) return { ok: false, error: past };
  const when = { date: dayMarker(slot.date), startTime: slot.startTime, endTime: slot.endTime };

  if (type === "RESCHEDULE_SESSION") {
    const reschedule: ScheduleApprovalOptions & { confirmConflicts: boolean } = options;
    const result = await approveRescheduleRequest(
      db,
      centerId,
      requestId,
      { ...when, ...(offer.roomId ? rooms : {}) },
      { ...reschedule, conflictPolicy: "WARN" },
    );
    return result.ok ? { ok: true, createdId: result.newSessionId, membershipAdded: false } : { ok: false, error: result.error };
  }

  const terms = readSessionRequest(counterPayload);
  if (!terms.classGroupId && (!offer.cut || terms.proposedPrice === null)) return { ok: false, error: "needsReview" };
  const result = await approveSessionRequest(
    db,
    centerId,
    requestId,
    {
      ...rooms,
      ...when,
      ...(terms.classGroupId || !offer.cut
        ? {}
        : {
            oneOff: {
              title: terms.title ?? "",
              subjectId: terms.subjectId,
              gradeId: terms.gradeId,
              educationSystemId: terms.educationSystemId,
              price: terms.proposedPrice ?? 0,
              centerShareType: offer.cut.type,
              centerShareValue: offer.cut.value,
            },
          }),
      revision: offer.revision ? { ...offer.revision, kind: terms.kind === "EXAM" ? "EXAM" : "REVISION" } : undefined,
      classRevisionPrice: offer.classRevisionPrice,
      classRevisionCut: offer.classRevisionCut,
    },
    options,
  );
  return result.ok
    ? { ok: true, createdId: result.sessionId, membershipAdded: result.membershipAdded }
    : { ok: false, error: result.error };
}

export type WithdrawOfferResult = { ok: true } | { ok: false; error: "notFound" | "notPending" | "offerExpired" };
export type DeclineOfferResult = WithdrawOfferResult | { ok: false; error: "offerClosed" };

/**
 * The teacher says no to the branch's version: the request ends (DECLINED,
 * `declinedByTeacher`), the branch is told. UI1 (SEC-44): refused, like Accept,
 * to someone the branch blocked or whose membership it ended.
 */
export async function declineOffer(
  db: PrismaClient,
  input: { centerId: string; requestId: string; teacherUserId: string; now?: Date },
): Promise<DeclineOfferResult> {
  const { centerId, requestId, teacherUserId } = input;
  const now = input.now ?? new Date();
  return db.$transaction(async (tx): Promise<DeclineOfferResult> => {
    const row = await lockRow(tx, centerId, requestId);
    if (!row || row.requestedBy !== teacherUserId) return { ok: false, error: "notFound" };
    if (offerExpired(row, now)) {
      await expireLocked(tx, centerId, row, now);
      return { ok: false, error: "offerExpired" };
    }
    if (row.status !== AWAITING_TEACHER || !row.counterAt) {
      return { ok: false, error: row.status === EXPIRED ? "offerExpired" : "notPending" };
    }
    const [standing, stored] = await Promise.all([
      teacherRequestStanding(tx, centerId, teacherUserId),
      tx.changeRequest.findFirst({ where: scopedWhere(centerId, { id: requestId }), select: { counterPayload: true } }),
    ]);
    if (!standing || offerClosed(standing, readRequestOffer(stored?.counterPayload ?? null))) return { ok: false, error: "offerClosed" };
    await tx.changeRequest.update({
      where: { id: requestId },
      data: { status: "DECLINED", declinedByTeacher: true, resolvedBy: teacherUserId, resolvedAt: now },
    });
    await writeAuditRow(tx, {
      centerId,
      actorUserId: teacherUserId,
      action: "changeRequest.teacherDecline",
      entityType: "ChangeRequest",
      entityId: requestId,
      before: { status: AWAITING_TEACHER },
      after: { status: "DECLINED" },
    });
    await tellBranch(tx, centerId, "REQUEST_TEACHER_DECLINED", requestId, row.counterAt);
    return { ok: true };
  }, WRITE_TRANSACTION_OPTIONS);
}

/** The branch takes its version back: PENDING again, exactly as the teacher sent it. The caller checked `approvals.manage`. */
export async function withdrawOffer(
  db: PrismaClient,
  input: { centerId: string; requestId: string; actorUserId: string; now?: Date },
): Promise<WithdrawOfferResult> {
  const { centerId, requestId, actorUserId } = input;
  const now = input.now ?? new Date();
  return db.$transaction(async (tx): Promise<WithdrawOfferResult> => {
    const row = await lockRow(tx, centerId, requestId);
    if (!row) return { ok: false, error: "notFound" };
    if (offerExpired(row, now)) {
      await expireLocked(tx, centerId, row, now);
      return { ok: false, error: "offerExpired" };
    }
    if (row.status !== AWAITING_TEACHER) return { ok: false, error: row.status === EXPIRED ? "offerExpired" : "notPending" };
    await tx.changeRequest.update({ where: { id: requestId }, data: { status: PENDING, ...NO_OFFER } });
    await writeAuditRow(tx, {
      centerId,
      actorUserId,
      action: "changeRequest.counterWithdraw",
      entityType: "ChangeRequest",
      entityId: requestId,
      before: { status: AWAITING_TEACHER },
      after: { status: PENDING },
    });
    return { ok: true };
  }, WRITE_TRANSACTION_OPTIONS);
}
