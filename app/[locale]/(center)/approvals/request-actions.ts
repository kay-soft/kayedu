"use server";

import { revalidatePath } from "next/cache";

import { PICK_BRANCH, isPickBranch, requireBranchScope, type PickBranch } from "@/lib/auth/branch-scope";
import { ctxCan, getTenantContext, type TenantContext } from "@/lib/auth/tenant";
import { approveClassRequest, approveSessionRequest, declineTeacherRequest } from "@/lib/db/approvals";
import { isPairOffered } from "@/lib/db/catalog";
import { prisma } from "@/lib/db/client";
import { scoped } from "@/lib/db/scoped";
import { describeConflicts } from "@/lib/db/slot-conflicts";
import { ROUTES } from "@/lib/routes";
import { approvalIdSchema, declineRequestSchema, type ApprovalsActionState } from "@/lib/validation/approvals";
import { classGroupSchema, classSlotsSchema, type ClassActionState } from "@/lib/validation/classes";
import { fieldErrorsFrom } from "@/lib/validation/form";
import { newClassSessionSchema, newOneOffSessionSchema, type SessionActionState } from "@/lib/validation/sessions";

/**
 * Approve a teacher's request **with edits** (Y9, D-Y09) — the New class and
 * New session dialogs, opened from an Approvals card and prefilled from the
 * request, post here. Each action: `getTenantContext()` → `approvals.manage`
 * → zod → one data-layer call that creates the class or session, marks the
 * request APPROVED and (for a non-member) adds the requester as this branch's
 * teacher, all in one transaction with its audit rows → revalidate.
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
  // entry the platform deactivated cannot be newly chosen (R8), and the pair
  // must be offered here (U3).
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
  if (value.gradeId && value.subjectId && !(await isPairOffered(prisma, ctx.center.id, value.gradeId, value.subjectId))) {
    return { fieldErrors: { subjectId: "subjectNotInGrade" } };
  }

  const result = await approveClassRequest(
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
      maxBookingSeats: value.maxBookingSeats,
      overCapacityEnabled: value.overCapacityEnabled,
      maxStudents: value.maxStudents,
      startDate: value.startDate,
      endDate: value.endDate,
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
        error: result.error === "conflict" ? "scheduleConflict" : "conflictsNeedConfirmation",
        conflicts: await describeConflicts(prisma, ctx.center.id, result.conflicts.slice(0, MAX_SHOWN_CONFLICTS)),
        conflictPolicy: result.error === "conflict" ? "DENY" : "WARN",
      };
    }
    return classFieldError(result.error);
  }

  revalidateAfterApproval(value.locale);
  return { status: "created", sessions: { created: result.report.created, deleted: 0, updated: 0, kept: 0 } };
}

const SESSION_FIELD_ERRORS: Record<string, string> = {
  pastDate: "date",
  invalidTimeRange: "endTime",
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
  const policy = ctx.settings?.scheduleConflictPolicy ?? "WARN";
  const withPlaceholders = { ...raw, teacherId: FROM_REQUEST, classGroupId: FROM_REQUEST };

  let approved: Awaited<ReturnType<typeof approveSessionRequest>>;
  let locale: string;
  const options = { actorUserId: ctx.user.id, can: (permission: Parameters<typeof ctxCan>[1]) => ctxCan(ctx, permission) };
  if (raw.mode === "oneOff") {
    const parsed = newOneOffSessionSchema.safeParse(withPlaceholders);
    if (!parsed.success) return { fieldErrors: fieldErrorsFrom(parsed.error) };
    const value = parsed.data;
    locale = value.locale;
    approved = await approveSessionRequest(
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
          price: value.price,
          centerShareType: value.centerShareType,
          centerShareValue: value.centerShareValue,
        },
      },
      { ...options, confirmConflicts: value.confirmConflicts, locale },
    );
  } else {
    const parsed = newClassSessionSchema.safeParse({ ...withPlaceholders, mode: "class" });
    if (!parsed.success) return { fieldErrors: fieldErrorsFrom(parsed.error) };
    const value = parsed.data;
    locale = value.locale;
    approved = await approveSessionRequest(
      prisma,
      ctx.center.id,
      request.data.id,
      {
        roomId: value.roomId,
        extraRoomIds: value.extraRoomIds,
        date: value.date,
        startTime: value.startTime,
        endTime: value.endTime,
      },
      { ...options, confirmConflicts: value.confirmConflicts, locale },
    );
  }

  if (!approved.ok) {
    if ("conflicts" in approved) {
      return {
        error: approved.error,
        conflicts: await describeConflicts(prisma, ctx.center.id, approved.conflicts.slice(0, MAX_SHOWN_CONFLICTS)),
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
    const field = SESSION_FIELD_ERRORS[approved.error];
    if (field) return { fieldErrors: { [field]: approved.error } };
    return { error: approved.error };
  }

  revalidateAfterApproval(locale);
  return { status: "created", newSessionId: approved.sessionId };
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
