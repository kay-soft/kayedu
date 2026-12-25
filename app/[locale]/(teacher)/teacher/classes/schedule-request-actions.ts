"use server";

import { revalidatePath } from "next/cache";

import { getCurrentUser } from "@/lib/auth/session";
import { ctxCan } from "@/lib/auth/tenant";
import { teacherBranchContext } from "@/lib/auth/teacher-scope";
import { prisma } from "@/lib/db/client";
import { fileScheduleRequest, withdrawChangeRequest } from "@/lib/db/schedule-requests";
import { ROUTES } from "@/lib/routes";
import { requestsAllowed } from "@/lib/teacher-requests";
import { fieldErrorsFrom } from "@/lib/validation/form";
import {
  placeRefusalState,
  scheduleRequestSchema,
  withdrawRequestSchema,
  type TeacherActionState,
} from "@/lib/validation/teacher";

/**
 * Y10 (D-Y10) — the teacher asks the branch to reschedule or cancel one of
 * their sessions, or to end one of their classes. The teacher never changes
 * the schedule directly (the branch owns the rooms and the students); this
 * files a `ChangeRequest` the branch approves in `/approvals`.
 *
 * Each action: re-resolve the posted branch through the teacher's own
 * relations (`teacherBranchContext`, U7) → `changeRequest.create` there → the
 * trusted flag → zod → the data layer, which re-finds the session or class at
 * that branch **as this teacher's** and re-checks the membership inside its
 * transaction. The teacher's own request actions write no audit row (D-W37).
 */

const FORBIDDEN: TeacherActionState = { error: "forbidden" };
const NOT_TRUSTED: TeacherActionState = { error: "notTrusted" };

function revalidateSchedulePages(locale: string, request: { sessionId?: string; classGroupId?: string }) {
  revalidatePath(`/${locale}${ROUTES.teacherClasses}`);
  if (request.classGroupId) revalidatePath(`/${locale}${ROUTES.teacherClass(request.classGroupId)}`);
  if (request.sessionId) revalidatePath(`/${locale}${ROUTES.teacherSession(request.sessionId)}`);
}

export async function fileScheduleRequestAction(
  _state: TeacherActionState,
  formData: FormData,
): Promise<TeacherActionState> {
  const parsed = scheduleRequestSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: fieldErrorsFrom(parsed.error) };
  const { locale, centerId, request } = parsed.data;

  const ctx = await teacherBranchContext(centerId);
  if (!ctx || !ctxCan(ctx, "changeRequest.create")) return FORBIDDEN;
  if (!requestsAllowed(ctx.membership?.isTrustedTeacher, ctx.settings)) return NOT_TRUSTED;

  const result = await fileScheduleRequest(prisma, {
    centerId: ctx.center.id,
    teacherUserId: ctx.user.id,
    actor: { kind: "teacher" },
    request,
  });
  if (!result.ok) {
    if (result.error === "pastDate") return { fieldErrors: { lastDate: "pastDate" } };
    if (result.error === "pastDateNotAllowed") return { fieldErrors: { date: result.error } };
    if (result.error === "notBeforeEnd") return { fieldErrors: { lastDate: "notBeforeEnd" } };
    if (result.error === "sameSlot" || result.error === "invalidTimeRange") return { fieldErrors: { endTime: result.error } };
    if (result.error === "roomNotFound" || "hours" in result) return placeRefusalState(result);
    return { error: result.error };
  }

  revalidateSchedulePages(locale, request.details);
  return { status: "created" };
}

/**
 * Withdraw one of the teacher's own PENDING requests (Y10, delivers backlog
 * 51) — any type, at any branch they filed at (a teach-here request too: it is
 * their own row, found by its branch **and** their own id, so another
 * teacher's id is not found). It becomes CANCELLED, which every queue and
 * count skips.
 */
export async function withdrawRequestAction(
  _state: TeacherActionState,
  formData: FormData,
): Promise<TeacherActionState> {
  const user = await getCurrentUser();
  if (!user) return FORBIDDEN;
  const parsed = withdrawRequestSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: "notFound" };
  const { locale, centerId, id } = parsed.data;

  const result = await withdrawChangeRequest(prisma, {
    centerId,
    requestId: id,
    teacherUserId: user.id,
    actor: { kind: "teacher" },
  });
  if (!result.ok) return { error: result.error };

  // The request shows on Classes, a class or session page and the directory: the whole portal.
  revalidatePath(`/${locale}/teacher`, "layout");
  return { status: "withdrawn" };
}
