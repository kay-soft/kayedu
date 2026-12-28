"use server";

import { revalidatePath } from "next/cache";

import { teacherBranchContext } from "@/lib/auth/teacher-scope";
import { getWorkspaceContext } from "@/lib/auth/workspace-context";
import {
  createAssessment,
  deleteAssessment,
  findClassSessionForExam,
  findOwnClassForExam,
  findOwnExamSession,
  findOwnSessionForHomework,
  findTeacherAssessment,
  publishAssessment,
  resolveAssessmentTeacher,
  saveAssessmentDraft,
  sessionZone,
  type AssessmentWriteResult,
} from "@/lib/db/assessments";
import { publishBlocker } from "@/lib/assessments";
import { prisma } from "@/lib/db/client";
import { redirect } from "@/lib/i18n/navigation";
import { ROUTES } from "@/lib/routes";
import { centreTimeZone } from "@/lib/scheduling";
import {
  assessmentDeleteSchema,
  assessmentFormSchema,
  assessmentPayloadSchema,
  draftFromPayload,
  type AssessmentActionState,
} from "@/lib/validation/assessments";

/**
 * The builder's two writes (W2, D-W30). Each re-resolves the posted branch
 * through the actor's own relations (`teacherBranchContext` — never trusted,
 * U7), then asks `resolveAssessmentTeacher` for the owning teacher there: the
 * TEACHER experience, that branch's `assessment.manage.own` cell, an ACTIVE
 * TEACHER membership. Everything else — the class or session being the
 * teacher's own, the row being theirs, the limits — is the data layer's
 * (lib/db/assessments.ts). No centre action reaches any of it (D-W11).
 */

function refusal(result: Extract<AssessmentWriteResult, { ok: false }>): AssessmentActionState {
  if (result.error === "invalid") return { error: "invalid", draftErrors: result.errors };
  return { error: result.error };
}

function revalidateAssessmentPages(
  locale: string,
  ids: { assessmentId?: string; classGroupId?: string | null; sessionId?: string | null; workspace?: boolean },
) {
  revalidatePath(`/${locale}${ROUTES.teacherAssessments}`);
  // W9: a workspace's class and session pages list its assessments too.
  if (ids.workspace) revalidatePath(`/${locale}${ROUTES.teacherWorkspaces}`, "layout");
  if (ids.assessmentId) revalidatePath(`/${locale}${ROUTES.teacherAssessment(ids.assessmentId)}`);
  if (ids.classGroupId) revalidatePath(`/${locale}${ROUTES.teacherClass(ids.classGroupId)}`);
  if (ids.sessionId) revalidatePath(`/${locale}${ROUTES.teacherSession(ids.sessionId)}`);
}

/**
 * The builder's one write: "Save as draft" creates the draft on its first save,
 * then updates it; "Publish" (Z3, D-Z03 item 5) does the same and then publishes
 * it — the publish checks run first, so a draft that could not be published is
 * not written, and the publish itself is `publishAssessment` unchanged.
 */
export async function saveAssessmentAction(
  _state: AssessmentActionState,
  formData: FormData,
): Promise<AssessmentActionState> {
  // Every field here is hidden identity, not something the person typed: a
  // malformed post is answered as "not found", never as an invisible field error.
  const parsed = assessmentFormSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: "notFound" };
  const { locale, centerId, assessmentId, type, classGroupId, sessionId, intent } = parsed.data;

  // W9 (D-W42 item 1): a branch of the actor's, or a PERSONAL workspace they own — never trusted.
  const ctx = (await teacherBranchContext(centerId)) ?? (await getWorkspaceContext(centerId));
  if (!ctx) return { error: "forbidden" };
  const teacher = await resolveAssessmentTeacher(prisma, ctx);
  if (!teacher) return { error: "forbidden" };

  let json: unknown;
  try {
    json = JSON.parse(parsed.data.payload);
  } catch {
    return { error: "invalid" };
  }
  const payload = assessmentPayloadSchema.safeParse(json);
  if (!payload.success) return { error: "invalid" };

  // Times are typed in the session's frozen timezone, else the branch's (D-14).
  const branchZone = centreTimeZone(ctx.settings);
  let zone = branchZone;
  let rowType = type;
  let target: { classGroupId: string | null; sessionId: string | null };
  // BUG7: the exam session it is attached to from the start (a session with no class posted).
  let examSessionId: string | null = null;
  if (assessmentId) {
    const current = await findTeacherAssessment(prisma, teacher, assessmentId);
    if (!current) return { error: "notFound" };
    rowType = current.type;
    if (current.session) zone = sessionZone(current.session, branchZone);
    target = { classGroupId: current.classGroupId, sessionId: current.sessionId };
  } else if (type === "HOMEWORK") {
    const session = sessionId ? await findOwnSessionForHomework(prisma, teacher, sessionId) : null;
    if (!session) return { error: "notFound" };
    zone = sessionZone(session, branchZone);
    target = { classGroupId: session.classGroupId, sessionId: session.id };
  } else if (!classGroupId && sessionId) {
    const session = await findOwnExamSession(prisma, teacher, sessionId);
    if (!session) return { error: "notFound" };
    zone = sessionZone(session, branchZone);
    target = { classGroupId: session.classGroupId, sessionId: session.id };
    examSessionId = session.id;
  } else {
    const classGroup = classGroupId ? await findOwnClassForExam(prisma, teacher, classGroupId) : null;
    if (!classGroup) return { error: "notFound" };
    // Z9 (D-Z09 item 2): "Add exam for this session" — the class's own live session, else not found.
    const linked = sessionId ? await findClassSessionForExam(prisma, teacher, classGroup.id, sessionId) : null;
    if (sessionId && !linked) return { error: "notFound" };
    if (linked) zone = sessionZone(linked, branchZone);
    target = { classGroupId: classGroup.id, sessionId: linked?.id ?? null };
  }

  const { draft, badFields } = draftFromPayload(payload.data, zone);
  if (badFields.length > 0) {
    return { error: "invalid", fieldErrors: Object.fromEntries(badFields.map((field) => [field, "badTime"])) };
  }

  const publishing = intent === "publish";
  if (publishing) {
    const blocker = publishBlocker(rowType, draft, new Date());
    if (blocker) return blocker.error === "invalid" ? { error: "invalid", draftErrors: blocker.errors } : { error: blocker.error };
  }

  const actor = { userId: ctx.user.id };
  const workspace = ctx.center.kind === "PERSONAL";
  if (assessmentId) {
    const result = await saveAssessmentDraft(prisma, actor, teacher, assessmentId, draft);
    if (!result.ok) return refusal(result);
    if (publishing) {
      const published = await publishAssessment(prisma, actor, teacher, assessmentId, new Date());
      revalidateAssessmentPages(locale, { assessmentId, ...target, workspace });
      // The draft is saved either way; a refusal here names why it stayed a draft.
      if (!published.ok) return { error: published.error, savedAt: Date.now() };
      return { status: "published", savedAt: Date.now() };
    }
    revalidateAssessmentPages(locale, { assessmentId, ...target, workspace });
    return { status: "saved", savedAt: Date.now() };
  }

  const result =
    type === "HOMEWORK"
      ? await createAssessment(prisma, actor, teacher, { type, sessionId: target.sessionId!, draft })
      : examSessionId
        ? await createAssessment(prisma, actor, teacher, { type, examSessionId, draft })
        : await createAssessment(prisma, actor, teacher, { type, classGroupId: target.classGroupId!, sessionId: target.sessionId, draft });
  if (!result.ok) return refusal(result);
  // A publish that is refused after the create leaves the saved draft; its page says what is left.
  if (publishing) await publishAssessment(prisma, actor, teacher, result.id, new Date());
  revalidateAssessmentPages(locale, { assessmentId: result.id, ...target, workspace });
  redirect({ href: ROUTES.teacherAssessment(result.id), locale });
  return { status: "saved", savedAt: Date.now() };
}

/** Deletes a draft (confirmed in the UI), then lands on the list. */
export async function deleteAssessmentAction(
  _state: AssessmentActionState,
  formData: FormData,
): Promise<AssessmentActionState> {
  const parsed = assessmentDeleteSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: "notFound" };
  const { locale, centerId, assessmentId } = parsed.data;

  // W9 (D-W42 item 1): a branch of the actor's, or a PERSONAL workspace they own — never trusted.
  const ctx = (await teacherBranchContext(centerId)) ?? (await getWorkspaceContext(centerId));
  if (!ctx) return { error: "forbidden" };
  const teacher = await resolveAssessmentTeacher(prisma, ctx);
  if (!teacher) return { error: "forbidden" };

  const current = await findTeacherAssessment(prisma, teacher, assessmentId);
  if (!current) return { error: "notFound" };
  const result = await deleteAssessment(prisma, { userId: ctx.user.id }, teacher, assessmentId);
  if (!result.ok) return refusal(result);
  revalidateAssessmentPages(locale, { classGroupId: current.classGroupId, sessionId: current.sessionId, workspace: ctx.center.kind === "PERSONAL" });
  redirect({ href: ROUTES.teacherAssessments, locale });
  return { status: "deleted" };
}
