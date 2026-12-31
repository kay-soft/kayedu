"use server";

import { getLocale } from "next-intl/server";
import { revalidatePath } from "next/cache";

import { PICK_BRANCH, isPickBranch, requireBranchScope, type PickBranch } from "@/lib/auth/branch-scope";
import { ctxCan, getTenantContext, type TenantContext } from "@/lib/auth/tenant";
import {
  approveBringRequest,
  approveCancelRequest,
  approveEndClassRequest,
  declineTeacherRequest,
  type ApproveSessionRequestResult,
} from "@/lib/db/approvals";
import {
  answerClassRequest,
  answerRescheduleRequest,
  answerSessionRequest,
  withdrawOffer,
  type OfferSent,
} from "@/lib/db/request-offers";
import { isOffered } from "@/lib/db/catalog";
import { prisma } from "@/lib/db/client";
import { scoped } from "@/lib/db/scoped";
import { paidStudents } from "@/lib/db/session-hours";
import { describeConflicts } from "@/lib/db/slot-conflicts";
import { formatDateTime } from "@/lib/format";
import { CONFLICT_POLICY, centreTimeZone } from "@/lib/scheduling";
import { ROUTES } from "@/lib/routes";
import { readRescheduleRequest } from "@/lib/teacher-requests";
import { approvalIdSchema, declineRequestSchema, type ApprovalsActionState } from "@/lib/validation/approvals";
import { classGroupSchema, classSlotsSchema, type ClassActionState } from "@/lib/validation/classes";
import { fieldErrorsFrom } from "@/lib/validation/form";
import {
  newClassSessionSchema,
  newOneOffSessionSchema,
  rescheduleSessionSchema,
  type SessionActionState,
} from "@/lib/validation/sessions";

/**
 * Approve a teacher's request **with edits** (Y9, D-Y09) — the New class and
 * New session dialogs, opened from an Approvals card and prefilled from the
 * request, post here. Each action: `getTenantContext()` → `approvals.manage`
 * → zod → one data-layer call that creates the class or session, marks the
 * request APPROVED and (for a non-member) adds the requester as this branch's
 * teacher, all in one transaction with its audit rows → revalidate.
 *
 * AA14 (U4, D-AA14-15): when the dialog's values differ from what the teacher
 * asked for, nothing is created — the branch's version goes to the teacher to
 * confirm (`answer*`, `lib/db/request-offers.ts`) and the action says until
 * when (`offered`).
 *
 * The teacher is always the requester and a session's class is always the
 * request's — both read from the request on the server, never from the form
 * (the dialog posts a placeholder the data layer never sees). Beyond
 * `approvals.manage`, the writer's own permission is required (`class.manage`
 * for a class, `session.manage` for a session) and `teacher.manage` when the
 * approval adds a teacher — checked again inside the data layer.
 */

const FORBIDDEN = { error: "forbidden" } as const;
/** What the dialog posts for the teacher (and a session's class): never read. */
const FROM_REQUEST = "from-request";
const MAX_SHOWN_CONFLICTS = 30;

async function approvalsScope(): Promise<TenantContext | PickBranch | null> {
  const ctx = await getTenantContext("center");
  if (requireBranchScope(ctx)) return PICK_BRANCH;
  if (!ctxCan(ctx, "approvals.manage")) return null;
  return ctx;
}

function revalidateAfterApproval(locale: string): void {
  revalidatePath(`/${locale}${ROUTES.centerApprovals}`);
  revalidatePath(`/${locale}${ROUTES.centerClasses}`);
  revalidatePath(`/${locale}${ROUTES.centerSessions}`);
  revalidatePath(`/${locale}${ROUTES.centerTeachers}`);
}

/** The branch's version went to the teacher: the dialog closes and says until when they can answer. */
async function offeredState(ctx: TenantContext, locale: string, sent: OfferSent): Promise<{ status: "offered"; offerDeadline: string }> {
  revalidatePath(`/${locale}${ROUTES.centerApprovals}`);
  return { status: "offered", offerDeadline: formatDateTime(sent.confirmBy, await getLocale(), centreTimeZone(ctx.settings)) };
}

/** A class refusal → the field it belongs to (the New class dialog's own mapping). */
function classFieldError(error: string): ClassActionState {
  if (error === "maxStudentsBelowRoom" || error === "invalidMaxStudents") return { fieldErrors: { maxStudents: error } };
  if (error === "endBeforeStart" || error === "periodTooLong") return { fieldErrors: { endDate: error } };
  if (error === "invalidPrice") return { fieldErrors: { price: "invalidAmount" } };
  if (error === "invalidPercent" || error === "invalidAmount" || error === "fixedAbovePrice") {
    return { fieldErrors: { shareValue: error } };
  }
  if (["slotsRequired", "slotOverlap", "invalidDay", "invalidTime", "invalidTimeRange"].includes(error)) {
    return { fieldErrors: { slots: error } };
  }
  if (error === "noPrimary") return { fieldErrors: { roomId: "roomRequired" } };
  if (error === "roomNotFound" || error === "roomInactive") return { fieldErrors: { roomId: error } };
  if (["notLinked", "extraIsPrimary", "duplicateExtra"].includes(error)) return { fieldErrors: { extraRoomIds: error } };
  return { error };
}

export async function approveClassRequestAction(
  _state: ClassActionState,
  formData: FormData,
): Promise<ClassActionState> {
  const ctx = await approvalsScope();
  if (isPickBranch(ctx)) return ctx;
  if (!ctx) return FORBIDDEN;

  const raw = Object.fromEntries(formData);
  const request = approvalIdSchema.safeParse({ locale: raw.locale, id: raw.requestId });
  if (!request.success) return { error: "notFound" };
  const parsed = classGroupSchema.safeParse({ ...raw, teacherId: FROM_REQUEST });
  const slots = classSlotsSchema.safeParse(raw.slots);
  if (!parsed.success || !slots.success) {
    return {
      fieldErrors: {
        ...(parsed.success ? {} : fieldErrorsFrom(parsed.error)),
        ...(slots.success ? {} : { slots: slots.error.issues[0]?.message ?? "invalidTime" }),
      },
    };
  }
  const value = parsed.data;
  const db = scoped(ctx);

  // Every catalog reference re-resolved inside this branch (docs/02 §5): an
  // entry the platform deactivated cannot be newly chosen (R8), and the three
  // together must be offered here (AA4, `isOffered`).
  const [subject, grade, system] = await Promise.all([
    value.subjectId ? db.subjects.findById(value.subjectId) : null,
    value.gradeId ? db.grades.findById(value.gradeId) : null,
    value.educationSystemId ? db.educationSystems.findById(value.educationSystemId) : null,
  ]);
  if (value.subjectId && (!subject || !subject.catalogActive)) return { fieldErrors: { subjectId: "notFound" } };
  if (value.gradeId && (!grade || !grade.catalogActive)) return { fieldErrors: { gradeId: "notFound" } };
  if (value.educationSystemId && (!system || !system.catalogActive)) {
    return { fieldErrors: { educationSystemId: "notFound" } };
  }
  if (!(await isOffered(prisma, ctx.center.id, value.educationSystemId, value.gradeId, value.subjectId))) {
    return { fieldErrors: { subjectId: "subjectNotInGrade" } };
  }

  const result = await answerClassRequest(
    prisma,
    ctx.center.id,
    request.data.id,
    {
      subjectId: value.subjectId,
      gradeId: value.gradeId,
      educationSystemId: value.educationSystemId,
      roomId: value.roomId,
      extraRoomIds: value.extraRoomIds,
      price: value.price,
      centerShareType: value.centerShareType,
      centerShareValue: value.centerShareValue,
      lateThresholdMinutes: value.lateThresholdMinutes,
      acceptsNewStudents: value.acceptsNewStudents,
      requiresConfirmation: value.requiresConfirmation,
      sessionBookingMode: value.sessionBookingMode,
      overCapacityEnabled: value.overCapacityEnabled,
      maxStudents: value.maxStudents,
      startDate: value.startDate,
      endDate: value.endDate,
      termId: value.termId,
      slots: slots.data,
    },
    {
      actorUserId: ctx.user.id,
      confirmConflicts: value.confirmConflicts,
      can: (permission) => ctxCan(ctx, permission),
      locale: value.locale,
    },
  );
  if (!result.ok) {
    if ("conflicts" in result) {
      return {
        error: "conflictsNeedConfirmation",
        conflicts: await describeConflicts(prisma, ctx.center.id, result.conflicts.slice(0, MAX_SHOWN_CONFLICTS), await getLocale()),
        conflictPolicy: "WARN",
      };
    }
    return classFieldError(result.error);
  }
  if ("offered" in result) return offeredState(ctx, value.locale, result);

  revalidateAfterApproval(value.locale);
  return { status: "created", sessions: { created: result.report.created, deleted: 0, updated: 0, kept: 0 } };
}

const SESSION_FIELD_ERRORS: Record<string, string> = {
  pastDate: "date",
  invalidTimeRange: "endTime",
  educationSystemNotFound: "educationSystemId",
  subjectNotFound: "subjectId",
  gradeNotFound: "gradeId",
  subjectNotInGrade: "subjectId",
  invalidTitle: "title",
  invalidPrice: "price",
  invalidCut: "shareValue",
  fixedAbovePrice: "shareValue",
};

export async function approveSessionRequestAction(
  _state: SessionActionState,
  formData: FormData,
): Promise<SessionActionState> {
  const ctx = await approvalsScope();
  if (isPickBranch(ctx)) return ctx;
  if (!ctx) return FORBIDDEN;

  const raw = Object.fromEntries(formData);
  const request = approvalIdSchema.safeParse({ locale: raw.locale, id: raw.requestId });
  if (!request.success) return { error: "notFound" };
  const policy = CONFLICT_POLICY; // Z3 (D-Z03 item 4): every branch warns
  const withPlaceholders = { ...raw, teacherId: FROM_REQUEST, classGroupId: FROM_REQUEST };

  let approved: ApproveSessionRequestResult | OfferSent;
  let locale: string;
  const options = { actorUserId: ctx.user.id, can: (permission: Parameters<typeof ctxCan>[1]) => ctxCan(ctx, permission) };
  if (raw.mode === "oneOff") {
    const parsed = newOneOffSessionSchema.safeParse(withPlaceholders);
    if (!parsed.success) return { fieldErrors: fieldErrorsFrom(parsed.error) };
    const value = parsed.data;
    locale = value.locale;
    approved = await answerSessionRequest(
      prisma,
      ctx.center.id,
      request.data.id,
      {
        roomId: value.roomId,
        extraRoomIds: value.extraRoomIds,
        date: value.date,
        startTime: value.startTime,
        endTime: value.endTime,
        oneOff: {
          title: value.title,
          subjectId: value.subjectId,
          gradeId: value.gradeId,
          educationSystemId: value.educationSystemId,
          price: value.price,
          centerShareType: value.centerShareType,
          centerShareValue: value.centerShareValue,
        },
        revision: value.revision,
      },
      { ...options, confirmConflicts: value.confirmConflicts, locale },
    );
  } else {
    const parsed = newClassSessionSchema.safeParse({ ...withPlaceholders, mode: "class" });
    if (!parsed.success) return { fieldErrors: fieldErrorsFrom(parsed.error) };
    const value = parsed.data;
    locale = value.locale;
    approved = await answerSessionRequest(
      prisma,
      ctx.center.id,
      request.data.id,
      {
        roomId: value.roomId,
        extraRoomIds: value.extraRoomIds,
        date: value.date,
        startTime: value.startTime,
        endTime: value.endTime,
        revision: value.revision,
        classRevisionPrice: value.revision?.price ?? null,
        classRevisionCut: value.revision?.cut ?? null,
      },
      { ...options, confirmConflicts: value.confirmConflicts, locale },
    );
  }

  if (!approved.ok) {
    if ("conflicts" in approved) {
      return {
        error: approved.error,
        conflicts: await describeConflicts(prisma, ctx.center.id, approved.conflicts.slice(0, MAX_SHOWN_CONFLICTS), await getLocale()),
        conflictPolicy: policy,
      };
    }
    if (approved.error === "noPrimary") return { fieldErrors: { roomId: "roomRequired" } };
    if (approved.error === "roomNotFound" || approved.error === "roomInactive") {
      return { fieldErrors: { roomId: approved.error } };
    }
    if (["notLinked", "extraIsPrimary", "duplicateExtra"].includes(approved.error)) {
      return { fieldErrors: { extraRoomIds: approved.error } };
    }
    // BUG7: on a class the only cut field is the revision's or the exam's own.
    const field =
      raw.mode !== "oneOff" && SESSION_FIELD_ERRORS[approved.error] === "shareValue"
        ? "revisionShareValue"
        : SESSION_FIELD_ERRORS[approved.error];
    if (field) return { fieldErrors: { [field]: approved.error } };
    return { error: approved.error };
  }
  if ("offered" in approved) return offeredState(ctx, locale, approved);

  revalidateAfterApproval(locale);
  return { status: "created", newSessionId: approved.sessionId };
}

/**
 * AA14 (U4) — "Withdraw offer": the branch takes its version back and the
 * request is pending again, as the teacher sent it. `approvals.manage`; audited
 * by the data layer.
 */
export async function withdrawOfferAction(_state: ApprovalsActionState, formData: FormData): Promise<ApprovalsActionState> {
  const ctx = await approvalsScope();
  if (isPickBranch(ctx)) return ctx;
  if (!ctx) return FORBIDDEN;
  const parsed = approvalIdSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: "notFound" };
  const result = await withdrawOffer(prisma, { centerId: ctx.center.id, requestId: parsed.data.id, actorUserId: ctx.user.id });
  revalidatePath(`/${parsed.data.locale}${ROUTES.centerApprovals}`);
  return result.ok ? { status: "offerWithdrawn" } : { error: result.error };
}

/**
 * Decline a class or session request (Y9). For a requester who is not a member
 * here, "Block requests from this teacher" adds them to the branch's block list
 * in the same transaction (removable in Settings → General). Audited by the
 * data layer.
 */
export async function declineTeacherRequestAction(
  _state: ApprovalsActionState,
  formData: FormData,
): Promise<ApprovalsActionState> {
  const ctx = await approvalsScope();
  if (isPickBranch(ctx)) return ctx;
  if (!ctx) return FORBIDDEN;

  const parsed = declineRequestSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: "notFound" };
  const { locale, id, block } = parsed.data;

  const result = await declineTeacherRequest(prisma, ctx.center.id, id, { actorUserId: ctx.user.id, block });
  if (!result.ok) return { error: result.error };

  revalidatePath(`/${locale}${ROUTES.centerApprovals}`);
  if (result.blocked) revalidatePath(`/${locale}${ROUTES.centerSettings}`);
  return { status: "declined" };
}

/**
 * ADD6 (D-ADD6-2) — **Allow** a teacher to bring private students of their own.
 * `approvals.manage` and `class.manage`, checked again in the data layer with
 * the teacher's premium now.
 */
export async function approveBringRequestAction(_state: ApprovalsActionState, formData: FormData): Promise<ApprovalsActionState> {
  const ctx = await approvalsScope();
  if (isPickBranch(ctx)) return ctx;
  if (!ctx) return FORBIDDEN;
  const parsed = approvalIdSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: "notFound" };
  const result = await approveBringRequest(prisma, ctx.center.id, parsed.data.id, {
    actorUserId: ctx.user.id,
    can: (permission) => ctxCan(ctx, permission),
  });
  if (!result.ok) return { error: result.error };
  revalidatePath(`/${parsed.data.locale}${ROUTES.centerApprovals}`);
  revalidatePath(`/${parsed.data.locale}${ROUTES.centerTeachers}`, "layout");
  return { status: "approved" };
}

// ── Y10 (D-Y10): schedule requests ─────────────────────────────────────────

function revalidateAfterScheduleApproval(locale: string): void {
  revalidatePath(`/${locale}${ROUTES.centerApprovals}`);
  revalidatePath(`/${locale}${ROUTES.centerSessions}`, "layout");
  revalidatePath(`/${locale}${ROUTES.centerClasses}`, "layout");
  revalidatePath(`/${locale}${ROUTES.centerReception}`);
}

/**
 * Approve a teacher's reschedule request **with edits** (Y10): the staff
 * Reschedule dialog, opened on the proposed date and time, posts here. The
 * session is the request's (the posted `sessionId` is never read);
 * `answerRescheduleRequest` calls the unchanged `rescheduleSession` — its
 * conflict confirmation, pause, past-date and payment (D-07) rules — and
 * marks the request approved on the same transaction. Needs `approvals.manage`
 * and `session.manage`.
 */
export async function approveRescheduleRequestAction(
  _state: SessionActionState,
  formData: FormData,
): Promise<SessionActionState> {
  const ctx = await approvalsScope();
  if (isPickBranch(ctx)) return ctx;
  if (!ctx) return FORBIDDEN;

  const raw = Object.fromEntries(formData);
  const request = approvalIdSchema.safeParse({ locale: raw.locale, id: raw.requestId });
  if (!request.success) return { error: "notFound" };
  const parsed = rescheduleSessionSchema.safeParse({ ...raw, sessionId: FROM_REQUEST });
  if (!parsed.success) return { fieldErrors: fieldErrorsFrom(parsed.error) };
  const { locale, date, startTime, endTime, roomId, extraRoomIds, confirmConflicts } = parsed.data;
  const policy = CONFLICT_POLICY; // Z3 (D-Z03 item 4): every branch warns

  const result = await answerRescheduleRequest(
    prisma,
    ctx.center.id,
    request.data.id,
    { date, startTime, endTime, roomId, extraRoomIds },
    {
      actorUserId: ctx.user.id,
      can: (permission) => ctxCan(ctx, permission),
      confirmConflicts,
      conflictPolicy: policy,
      locale,
    },
  );
  if (!result.ok) {
    if ("conflicts" in result) {
      return {
        error: result.error,
        conflicts: await describeConflicts(prisma, ctx.center.id, result.conflicts.slice(0, MAX_SHOWN_CONFLICTS), await getLocale()),
        conflictPolicy: policy,
      };
    }
    if (result.error === "noPrimary") return { fieldErrors: { roomId: "roomRequired" } };
    if (result.error === "roomNotFound" || result.error === "roomInactive") return { fieldErrors: { roomId: result.error } };
    if (["notLinked", "extraIsPrimary", "duplicateExtra"].includes(result.error)) {
      return { fieldErrors: { extraRoomIds: result.error } };
    }
    if (result.error === "pastDate") return { fieldErrors: { date: "pastDate" } };
    // AA6 (T17): who has paid, so the dialog can lead to each one's row.
    if (result.error === "hasPayments") {
      const asked = await prisma.changeRequest.findFirst({
        where: { id: request.data.id, centerId: ctx.center.id },
        select: { payload: true },
      });
      const { sessionId } = readRescheduleRequest(asked?.payload);
      return {
        error: result.error,
        paidStudents: sessionId ? await paidStudents(prisma, ctx.center.id, sessionId, await getLocale()) : [],
      };
    }
    return { error: result.error };
  }
  if ("offered" in result) return offeredState(ctx, locale, result);

  revalidateAfterScheduleApproval(locale);
  return {
    status: "rescheduled",
    newSessionId: result.newSessionId,
    conflicts:
      result.conflicts.length > 0
        ? await describeConflicts(prisma, ctx.center.id, result.conflicts.slice(0, MAX_SHOWN_CONFLICTS), await getLocale())
        : undefined,
    conflictPolicy: policy,
  };
}

/**
 * Approve a teacher's cancel request as asked (Y10) — the unchanged
 * `cancelSession`: refused while the session holds an active payment (D-07,
 * `hasPayments`; void or refund first), the request then still pending.
 * Needs `approvals.manage` and `session.cancel`.
 */
export async function approveCancelRequestAction(
  _state: ApprovalsActionState,
  formData: FormData,
): Promise<ApprovalsActionState> {
  const ctx = await approvalsScope();
  if (isPickBranch(ctx)) return ctx;
  if (!ctx) return FORBIDDEN;
  const parsed = approvalIdSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: "notFound" };

  const result = await approveCancelRequest(prisma, ctx.center.id, parsed.data.id, {
    actorUserId: ctx.user.id,
    can: (permission) => ctxCan(ctx, permission),
  });
  if (!result.ok) return { error: result.error };
  revalidateAfterScheduleApproval(parsed.data.locale);
  return { status: "approved" };
}

/**
 * Approve a teacher's end-class request as asked (Y10): the class's period
 * change to the last date (or, before the class has started, deactivation) —
 * the unchanged writers, with their session rules. Needs `approvals.manage`
 * and `class.manage`. The answer carries what happened to the sessions.
 */
export async function approveEndClassRequestAction(
  _state: ApprovalsActionState,
  formData: FormData,
): Promise<ApprovalsActionState> {
  const ctx = await approvalsScope();
  if (isPickBranch(ctx)) return ctx;
  if (!ctx) return FORBIDDEN;
  const parsed = approvalIdSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: "notFound" };

  const result = await approveEndClassRequest(prisma, ctx.center.id, parsed.data.id, {
    actorUserId: ctx.user.id,
    can: (permission) => ctxCan(ctx, permission),
    locale: parsed.data.locale,
  });
  if (!result.ok) {
    // A clash in what remains of the period: the class page's own Edit takes it from here.
    if (result.error === "conflict" || result.error === "conflictsNeedConfirmation") return { error: "endClassConflict" };
    return { error: result.error };
  }
  revalidateAfterScheduleApproval(parsed.data.locale);
  return {
    status: "approved",
    classReport: { outcome: result.outcome, deleted: result.deleted, kept: result.kept, cancelled: result.cancelled },
  };
}
