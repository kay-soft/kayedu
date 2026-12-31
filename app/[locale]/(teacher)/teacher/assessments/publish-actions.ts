"use server";

import { revalidatePath } from "next/cache";

import { teacherBranchContext } from "@/lib/auth/teacher-scope";
import { getWorkspaceContext } from "@/lib/auth/workspace-context";
import {
  extendAssessment,
  findTeacherAssessment,
  resolveAssessmentTeacher,
  sessionZone,
  setRequiredToEnter,
  unpublishAssessment,
} from "@/lib/db/assessments";
import { prisma } from "@/lib/db/client";
import { ROUTES } from "@/lib/routes";
import { centreTimeZone } from "@/lib/scheduling";
import {
  assessmentExtendSchema,
  assessmentPublishSchema,
  assessmentRequiredSchema,
  instantFromFields,
  type AssessmentActionState,
} from "@/lib/validation/assessments";

/**
 * Unpublish, extend (W3a, D-W01, D-W08, D-W31) and "required to enter" (ADD5). Publishing itself is the
 * builder's "Publish" button since Z3 (D-Z03 item 5): `saveAssessmentAction`. Same guards as the
 * builder's actions: the posted branch is re-resolved through the actor's own
 * relations (U7), then `resolveAssessmentTeacher` asks for the owning teacher
 * there. The rules are the data layer's (lib/db/assessments.ts).
 *
 * W9 (D-W42 item 1): the posted id may also name a PERSONAL workspace the actor
 * owns (`getWorkspaceContext`, the owner only); the writer then re-runs the
 * workspace gate — `workspace.assessments.manage`, premium, not archived.
 */

function revalidateRow(locale: string, row: { id: string; classGroupId: string | null; sessionId: string | null }, workspace = false) {
  revalidatePath(`/${locale}${ROUTES.teacherAssessments}`);
  // W9: a workspace's class and session pages list its assessments too.
  if (workspace) revalidatePath(`/${locale}${ROUTES.teacherWorkspaces}`, "layout");
  revalidatePath(`/${locale}${ROUTES.teacherAssessment(row.id)}`);
  if (row.classGroupId) revalidatePath(`/${locale}${ROUTES.teacherClass(row.classGroupId)}`);
  if (row.sessionId) revalidatePath(`/${locale}${ROUTES.teacherSession(row.sessionId)}`);
}

/** PUBLISHED → DRAFT, only while no student has started. */
export async function unpublishAssessmentAction(
  _state: AssessmentActionState,
  formData: FormData,
): Promise<AssessmentActionState> {
  const parsed = assessmentPublishSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: "notFound" };
  const { locale, centerId, assessmentId } = parsed.data;

  // W9 (D-W42 item 1): a branch of the actor's, or a PERSONAL workspace they own — never trusted.
  const ctx = (await teacherBranchContext(centerId)) ?? (await getWorkspaceContext(centerId));
  if (!ctx) return { error: "forbidden" };
  const teacher = await resolveAssessmentTeacher(prisma, ctx);
  if (!teacher) return { error: "forbidden" };

  const current = await findTeacherAssessment(prisma, teacher, assessmentId);
  if (!current) return { error: "notFound" };
  const result = await unpublishAssessment(prisma, { userId: ctx.user.id }, teacher, assessmentId);
  if (!result.ok) return { error: result.error };
  revalidateRow(locale, current, ctx.center.kind === "PERSONAL");
  return { status: "unpublished" };
}

/** ADD5 (D-ADD5-1): "Required to enter the next session" on or off, on a published row. */
export async function setRequiredAction(_state: AssessmentActionState, formData: FormData): Promise<AssessmentActionState> {
  const parsed = assessmentRequiredSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: "notFound" };
  const { locale, centerId, assessmentId, required } = parsed.data;

  // A branch of the actor's, or a PERSONAL workspace they own — never trusted.
  const ctx = (await teacherBranchContext(centerId)) ?? (await getWorkspaceContext(centerId));
  if (!ctx) return { error: "forbidden" };
  const teacher = await resolveAssessmentTeacher(prisma, ctx);
  if (!teacher) return { error: "forbidden" };

  const current = await findTeacherAssessment(prisma, teacher, assessmentId);
  if (!current) return { error: "notFound" };
  const result = await setRequiredToEnter(prisma, { userId: ctx.user.id }, teacher, assessmentId, required === "on", new Date());
  if (!result.ok) return { error: result.error };
  revalidateRow(locale, current, ctx.center.kind === "PERSONAL");
  return { status: required === "on" ? "requiredOn" : "requiredOff" };
}

/** A later closing time or deadline, typed in the session's frozen timezone, else the branch's. */
export async function extendAssessmentAction(
  _state: AssessmentActionState,
  formData: FormData,
): Promise<AssessmentActionState> {
  const parsed = assessmentExtendSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: "notFound" };
  const { locale, centerId, assessmentId, date, time } = parsed.data;

  // W9 (D-W42 item 1): a branch of the actor's, or a PERSONAL workspace they own — never trusted.
  const ctx = (await teacherBranchContext(centerId)) ?? (await getWorkspaceContext(centerId));
  if (!ctx) return { error: "forbidden" };
  const teacher = await resolveAssessmentTeacher(prisma, ctx);
  if (!teacher) return { error: "forbidden" };

  const current = await findTeacherAssessment(prisma, teacher, assessmentId);
  if (!current) return { error: "notFound" };
  const branchZone = centreTimeZone(ctx.settings);
  const zone = current.session ? sessionZone(current.session, branchZone) : branchZone;
  const newEnd = instantFromFields({ date, time }, zone);
  if (newEnd === null || newEnd === "invalid") return { error: "badTime" };

  const result = await extendAssessment(prisma, { userId: ctx.user.id }, teacher, assessmentId, newEnd, new Date());
  if (!result.ok) return { error: result.error };
  revalidateRow(locale, current, ctx.center.kind === "PERSONAL");
  return { status: "extended" };
}
