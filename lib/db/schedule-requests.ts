import type { ChangeRequestStatus, ChangeRequestType, Prisma, PrismaClient } from "@prisma/client";

// Relative imports on purpose — `npm run check:approvals`, `check:assistants`
// and the seed call this module directly, outside the Next.js runtime.
import { dateKey, isValidTimeRange, zonedClock } from "../scheduling.ts";
import {
  SCHEDULE_REQUEST_TYPES,
  pastRequestRefusal,
  requestsAllowed,
  scheduleRequestPayload,
  scheduleRequestTarget,
  type ScheduleRequest,
  type ScheduleRequestType,
} from "../teacher-requests.ts";
import { assistantMayAt } from "./assistant-acting.ts";
import { writeAuditRow } from "./audit-row.ts";
import { requestPlaceRefusal, type RequestPlaceRefusal } from "./request-checks.ts";
import { expireOffersAt } from "./request-offers.ts";
import { classLabelSelect } from "./assessments.ts";
import { sessionLabelSelect } from "../session-label.ts";
import { centerTimeZone, WRITE_TRANSACTION_OPTIONS } from "./session-lifecycle.ts";
import { scopedData, scopedWhere } from "./tenant-scope.ts";

/**
 * Y10 (D-Y10) — a teacher asks the branch to change the schedule: move one of
 * their sessions (`RESCHEDULE_SESSION`), cancel one (`CANCEL_SESSION`) or end
 * one of their classes after a last date (`END_CLASS`). The teacher never
 * cancels or reschedules directly — the branch owns the rooms and the
 * students — so these only **file** a `ChangeRequest`; approving it in
 * `/approvals` calls the unchanged writers (`lib/db/approvals.ts`).
 *
 * Who files: the teacher themself (the action has checked `changeRequest.create`
 * at the row's branch and the trusted flag — or the branch open to any
 * teacher, AA2; this re-checks the ACTIVE TEACHER membership and that rule
 * inside the transaction), or their assistant with
 * `requests.manage` (`assistantMayAt` — the grant, the teacher's own cell and
 * trusted flag, the branch setting — re-run here), stored **as the teacher's**
 * with `viaAssistantUserId` and audited with both people (rule 14, D-W37).
 *
 * The target is always the teacher's own: a session whose `teacherId` is the
 * teacher, or a class whose `teacherId` is the teacher, at this branch — never
 * a posted teacher. One PENDING schedule request per session (reschedule or
 * cancel) and one per class (end), serialised by an advisory lock on the
 * target, so two quick taps never file two.
 */

type Db = PrismaClient | Prisma.TransactionClient;

export type ScheduleRequestActor = { kind: "teacher" } | { kind: "assistant"; assistantUserId: string };

export type FileScheduleRequestError =
  | "forbidden"
  | "notTrusted"
  | "notFound"
  | "sessionUnavailable"
  | "classInactive"
  /** END_CLASS: a last date before the branch's today. */
  | "pastDate"
  /** AA5 (T53) — RESCHEDULE_SESSION: a new day and time that have already passed. */
  | "pastDateNotAllowed"
  | "invalidTimeRange"
  | "sameSlot"
  | "notBeforeEnd"
  | "alreadyRequested";

export type FileScheduleRequestResult =
  | { ok: true; id: string }
  | { ok: false; error: FileScheduleRequestError }
  /** AA14 (U2, U3) — RESCHEDULE_SESSION: outside the branch's opening hours, or a room that isn't its own. */
  | ({ ok: false } & RequestPlaceRefusal);

/** What still waits on a request: the branch's answer, or (AA14, U4) the teacher's to what the branch changed. */
const WAITING: ChangeRequestStatus[] = ["PENDING", "AWAITING_TEACHER"];

/** A schedule request already waiting on this session or class. */
async function pendingOnTarget(
  tx: Prisma.TransactionClient,
  centerId: string,
  target: { sessionId: string | null; classGroupId: string | null },
): Promise<boolean> {
  const where = target.sessionId
    ? { payload: { path: ["sessionId"], equals: target.sessionId } }
    : { payload: { path: ["classGroupId"], equals: target.classGroupId ?? "" } };
  const types: ScheduleRequestType[] = target.sessionId ? ["RESCHEDULE_SESSION", "CANCEL_SESSION"] : ["END_CLASS"];
  const count = await tx.changeRequest.count({
    where: scopedWhere(centerId, { status: { in: WAITING }, type: { in: types }, ...where }),
  });
  return count > 0;
}

export async function fileScheduleRequest(
  db: PrismaClient,
  input: {
    centerId: string;
    teacherUserId: string;
    actor: ScheduleRequestActor;
    request: ScheduleRequest;
    now?: Date;
  },
): Promise<FileScheduleRequestResult> {
  const { centerId, teacherUserId, actor, request } = input;
  const now = input.now ?? new Date();
  const target = scheduleRequestTarget(request.type, request.details);
  if (!target.sessionId && !target.classGroupId) return { ok: false, error: "notFound" };
  // AA14 (U4): an offer the teacher never answered no longer holds the session.
  await expireOffersAt(db, centerId, { requestedBy: teacherUserId, now });

  return db.$transaction(async (tx): Promise<FileScheduleRequestResult> => {
    if (actor.kind === "assistant") {
      const allowed = await assistantMayAt(tx, {
        assistantUserId: actor.assistantUserId,
        teacherUserId,
        centerId,
        permission: "requests.manage",
        now,
      });
      if (!allowed) return { ok: false, error: "forbidden" };
    } else {
      const membership = await tx.membership.findFirst({
        where: scopedWhere(centerId, { userId: teacherUserId, role: "TEACHER" as const, active: true }),
        select: { isTrustedTeacher: true, center: { select: { settings: { select: { openToTeacherRequests: true } } } } },
      });
      if (!membership) return { ok: false, error: "forbidden" };
      if (!requestsAllowed(membership.isTrustedTeacher, membership.center.settings)) return { ok: false, error: "notTrusted" };
    }

    // One PENDING request per target: serialise on it, then look.
    const lockKey = `schedule-request:${centerId}:${target.sessionId ?? target.classGroupId}`;
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lockKey}, 0))`;

    const timeZone = await centerTimeZone(tx, centerId);
    const todayKey = zonedClock(now, timeZone).dayKey;
    let classGroupId: string | null = null;
    let sessionId: string | null = null;

    if (request.type === "END_CLASS") {
      const classGroup = await tx.classGroup.findFirst({
        where: scopedWhere(centerId, { id: request.details.classGroupId, teacherId: teacherUserId }),
        select: { id: true, active: true, endDate: true },
      });
      if (!classGroup) return { ok: false, error: "notFound" };
      if (!classGroup.active) return { ok: false, error: "classInactive" };
      if (request.details.lastDate < todayKey) return { ok: false, error: "pastDate" };
      // The class must still run after the last date, else there is nothing to end.
      if (request.details.lastDate >= dateKey(classGroup.endDate)) return { ok: false, error: "notBeforeEnd" };
      classGroupId = classGroup.id;
    } else {
      const session = await tx.session.findFirst({
        where: scopedWhere(centerId, { id: request.details.sessionId, teacherId: teacherUserId }),
        select: {
          id: true,
          classGroupId: true,
          date: true,
          startTime: true,
          endTime: true,
          status: true,
          closedAt: true,
          rescheduledToId: true,
        },
      });
      if (!session) return { ok: false, error: "notFound" };
      // Only an open session that has not passed: the writers refuse the rest anyway.
      if (session.status === "CANCELLED" || session.rescheduledToId || session.closedAt || dateKey(session.date) < todayKey) {
        return { ok: false, error: "sessionUnavailable" };
      }
      if (request.type === "RESCHEDULE_SESSION") {
        const next = request.details;
        if (!isValidTimeRange(next.startTime, next.endTime)) return { ok: false, error: "invalidTimeRange" };
        const past = pastRequestRefusal({ day: next.date, startTime: next.startTime }, now, timeZone);
        if (past) return { ok: false, error: past };
        if (next.date === dateKey(session.date) && next.startTime === session.startTime && next.endTime === session.endTime) {
          return { ok: false, error: "sameSlot" };
        }
        const place = await requestPlaceRefusal(tx, centerId, next, now);
        if (place) return { ok: false, ...place };
      }
      sessionId = session.id;
      classGroupId = session.classGroupId;
    }

    if (await pendingOnTarget(tx, centerId, target)) return { ok: false, error: "alreadyRequested" };

    const viaAssistantUserId = actor.kind === "assistant" ? actor.assistantUserId : null;
    const created = await tx.changeRequest.create({
      data: scopedData(centerId, {
        type: request.type,
        requestedBy: teacherUserId,
        viaAssistantUserId,
        payload: scheduleRequestPayload(request) as Prisma.InputJsonValue,
      }),
      select: { id: true },
    });
    // The teacher's own request actions write no audit row (D-W37); an
    // assistant's write carries both people (rule 14), ids only (D-20).
    if (viaAssistantUserId) {
      await writeAuditRow(tx, {
        centerId,
        actorUserId: viaAssistantUserId,
        onBehalfOfUserId: teacherUserId,
        action: "changeRequest.create",
        entityType: "ChangeRequest",
        entityId: created.id,
        after: { type: request.type, status: "PENDING", classGroupId, sessionId },
      });
    }
    return { ok: true, id: created.id };
  }, WRITE_TRANSACTION_OPTIONS);
}

export type WithdrawRequestResult = { ok: true } | { ok: false; error: "forbidden" | "notFound" | "notPending" };

/**
 * Withdraw a waiting request (Y10, delivers backlog 51) — PENDING, or (AA14,
 * U4) one the branch changed and the teacher has not answered — any type, the
 * teacher's own (`requestedBy` = the teacher; another teacher's id is
 * `notFound`). The row is locked and re-read, so a withdraw racing an
 * approval resolves one way: whichever locks first wins and the other sees
 * `notPending`. Status → `CANCELLED`, which every queue and count skips
 * (they read PENDING only); the teacher's lists show it as "Withdrawn".
 *
 * A teacher withdraws their own request at any branch they filed at (a
 * teach-here request included — it is their own row, found by its branch and
 * their own id). An assistant withdraws with `requests.manage` at that branch
 * (`assistantMayAt`), audited `changeRequest.withdraw` with both people; the
 * teacher's own withdraw writes no audit row, like their create.
 */
export async function withdrawChangeRequest(
  db: PrismaClient,
  input: { centerId: string; requestId: string; teacherUserId: string; actor: ScheduleRequestActor; now?: Date },
): Promise<WithdrawRequestResult> {
  const { centerId, requestId, teacherUserId, actor } = input;
  const now = input.now ?? new Date();
  await expireOffersAt(db, centerId, { requestedBy: teacherUserId, now });
  return db.$transaction(async (tx): Promise<WithdrawRequestResult> => {
    if (actor.kind === "assistant") {
      const allowed = await assistantMayAt(tx, {
        assistantUserId: actor.assistantUserId,
        teacherUserId,
        centerId,
        permission: "requests.manage",
        now,
      });
      if (!allowed) return { ok: false, error: "forbidden" };
    }
    const locked = await tx.$queryRaw<{ status: ChangeRequestStatus; requestedBy: string; type: ChangeRequestType }[]>`
      SELECT "status", "requestedBy", "type" FROM "ChangeRequest" WHERE "id" = ${requestId} AND "centerId" = ${centerId} FOR UPDATE`;
    if (locked.length === 0 || locked[0].requestedBy !== teacherUserId) return { ok: false, error: "notFound" };
    // ADD6: "bring my own students" is the teacher's own to ask and to take back.
    if (actor.kind === "assistant" && locked[0].type === "BRING_STUDENTS") return { ok: false, error: "notFound" };
    if (!WAITING.includes(locked[0].status)) return { ok: false, error: "notPending" };
    const actorUserId = actor.kind === "assistant" ? actor.assistantUserId : teacherUserId;
    await tx.changeRequest.update({
      where: { id: requestId },
      data: { status: "CANCELLED", resolvedBy: actorUserId, resolvedAt: now },
    });
    if (actor.kind === "assistant") {
      await writeAuditRow(tx, {
        centerId,
        actorUserId,
        onBehalfOfUserId: teacherUserId,
        action: "changeRequest.withdraw",
        entityType: "ChangeRequest",
        entityId: requestId,
        before: { status: locked[0].status },
        after: { status: "CANCELLED" },
      });
    }
    return { ok: true };
  }, WRITE_TRANSACTION_OPTIONS);
}

/**
 * The teacher's waiting schedule requests at this branch, by target — what
 * the teacher's class and session pages show ("Waiting for the branch", or —
 * AA14 — "for you", with Withdraw) and use to hide a second request on the
 * same row.
 */
export async function pendingScheduleRequestsFor(
  db: PrismaClient,
  input: { centerId: string; teacherUserId: string },
) {
  await expireOffersAt(db, input.centerId, { requestedBy: input.teacherUserId });
  const rows = await db.changeRequest.findMany({
    where: scopedWhere(input.centerId, {
      requestedBy: input.teacherUserId,
      status: { in: WAITING },
      type: { in: [...SCHEDULE_REQUEST_TYPES] },
    }),
    select: { id: true, type: true, payload: true, createdAt: true, status: true },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: 200,
  });
  return rows.map((row) => ({
    ...row,
    type: row.type as ScheduleRequestType,
    target: scheduleRequestTarget(row.type as ScheduleRequestType, row.payload),
  }));
}

export type PendingScheduleRequest = Awaited<ReturnType<typeof pendingScheduleRequestsFor>>[number];

/**
 * What the Approvals "Schedule changes" cards show about each request's
 * session or class — this branch's rows only (`centerId` on every read), by
 * id. A session carries its label, slot, room set, state and whether it holds
 * an active payment (D-07: cancelling or moving it is refused until staff void
 * or refund); a class its label, period and state.
 */
export async function scheduleRequestTargets(
  db: Db,
  centerId: string,
  ids: { sessionIds: string[]; classGroupIds: string[] },
) {
  const [sessions, classes] = await Promise.all([
    ids.sessionIds.length === 0
      ? []
      : db.session.findMany({
          where: scopedWhere(centerId, { id: { in: ids.sessionIds } }),
          select: {
            id: true,
            date: true,
            startTime: true,
            endTime: true,
            status: true,
            closedAt: true,
            rescheduledToId: true,
            teacherId: true,
            roomId: true,
            extraRooms: { select: { roomId: true } },
            ...sessionLabelSelect(centerId),
            _count: { select: { payments: { where: { voided: false, refunded: false } } } },
          },
        }),
    ids.classGroupIds.length === 0
      ? []
      : db.classGroup.findMany({
          where: scopedWhere(centerId, { id: { in: ids.classGroupIds } }),
          select: { ...classLabelSelect(centerId), startDate: true, endDate: true },
        }),
  ]);
  return {
    sessions: new Map(sessions.map((row) => [row.id, row])),
    classes: new Map(classes.map((row) => [row.id, row])),
  };
}
