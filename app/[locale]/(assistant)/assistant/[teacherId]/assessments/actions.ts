"use server";

import { revalidatePath } from "next/cache";

import { assistantAssessmentBranches, withinAssistantFloor, type AssistantAssessmentBranch } from "@/app/[locale]/(assistant)/assistant/[teacherId]/assessments/scope";
import { assistantActionScope, assistantActionScopeAfterPremium } from "@/lib/auth/assistant-context";
import {
  createAssessment,
  deleteAssessment,
  extendAssessment,
  findClassSessionForExam,
  findOwnClassForExam,
  findOwnExamSession,
  findOwnSessionForHomework,
  findTeacherAssessment,
  publishAssessment,
  saveAssessmentDraft,
  sessionZone,
  setExamSession,
  setRequiredToEnter,
  unpublishAssessment,
  type AssessmentWriteResult,
} from "@/lib/db/assessments";
import { publishBlocker } from "@/lib/assessments";
import { gradeAttempt } from "@/lib/db/assessment-grading";
import { nextPendingAttempt } from "@/lib/db/assessment-results";
import { prisma } from "@/lib/db/client";
import { redirect } from "@/lib/i18n/navigation";
import { assessmentRoutes } from "@/lib/routes";
import {
  assessmentDeleteSchema,
  assessmentExtendSchema,
  assessmentFormSchema,
  assessmentGradeSchema,
  assessmentPayloadSchema,
  assessmentRequiredSchema,
  draftFromPayload,
  examSessionSchema,
  instantFromFields,
  marksFromForm,
  type AssessmentActionState,
  type GradeActionState,
} from "@/lib/validation/assessments";
import { assistantTeacherRefSchema } from "@/lib/validation/assistants";

/**
 * An assistant's assessment writes (W7b, D-W37 item 3) — the teacher's own
 * builder, publish, unpublish, extend and delete, on the teacher's behalf.
 *
 * Every action: the teacher comes from the posted route segment and is
 * re-resolved with the **session's** user (`assistantActionScope` — an
 * effective link, else `forbidden`); the branch comes from **the row** (the
 * assessment, the class or the session), found among the branches where
 * `assistantCan` grants `assessments.manage` — the posted `centerId` is
 * never read; the W2/W3a writers run unchanged with actor = the assistant and
 * owning teacher = the teacher's membership, and re-check the assistant inside
 * their own transaction (`assistantMayAt`), auditing both people (D-W18).
 */

// AA11: one refusal for the builder's actions and the marking action alike.
const FORBIDDEN = { error: "forbidden" } as const satisfies AssessmentActionState & GradeActionState;
const NOT_FOUND: AssessmentActionState = { error: "notFound" };

function refusal(result: Extract<AssessmentWriteResult, { ok: false }>): AssessmentActionState {
  if (result.error === "invalid") return { error: "invalid", draftErrors: result.errors };
  return { error: result.error };
}

function revalidateAssistant(locale: string, teacherId: string, assessmentId?: string) {
  const routes = assessmentRoutes({ kind: "assistant", teacherId });
  revalidatePath(`/${locale}${routes.list}`);
  if (assessmentId) revalidatePath(`/${locale}${routes.detail(assessmentId)}`);
}

/** The row among the manage branches, read within the assistant's window — a row outside it is not found. */
async function findManagedRow(branches: AssistantAssessmentBranch[], assessmentId: string) {
  for (const branch of branches) {
    const row = await findTeacherAssessment(prisma, branch.teacher, assessmentId, { history: branch.history });
    if (row) return { branch, row };
  }
  return null;
}

async function manageScope(teacherId: string) {
  const scope = await assistantActionScope(teacherId);
  if (!scope) return null;
  return { scope, branches: await assistantAssessmentBranches(scope, "assessments.manage") };
}

/**
 * BUG6 (D-BUG6-11): the same, once the teacher's premium has ended — asked only
 * by delete and extend. The writer decides on its own what that opens: a draft
 * to delete, a published one that is still open to extend.
 */
async function manageScopeAfterPremium(teacherId: string) {
  const scope = await assistantActionScopeAfterPremium(teacherId);
  if (!scope) return null;
  return { scope, branches: await assistantAssessmentBranches(scope, "assessments.manage") };
}

/** "Save draft" — creates the draft on its first save, then updates it. */
export async function assistantSaveAssessmentAction(
  _state: AssessmentActionState,
  formData: FormData,
): Promise<AssessmentActionState> {
  const entries = Object.fromEntries(formData);
  const who = assistantTeacherRefSchema.safeParse(entries);
  const parsed = assessmentFormSchema.safeParse(entries);
  if (!who.success || !parsed.success) return NOT_FOUND;
  const { teacherId } = who.data;
  const { locale, assessmentId, type, classGroupId, sessionId, intent } = parsed.data;

  const managed = await manageScope(teacherId);
  if (!managed) return FORBIDDEN;

  let json: unknown;
  try {
    json = JSON.parse(parsed.data.payload);
  } catch {
    return { error: "invalid" };
  }
  const payload = assessmentPayloadSchema.safeParse(json);
  if (!payload.success) return { error: "invalid" };

  let branch: AssistantAssessmentBranch | undefined;
  let rowType = type;
  let zone: string;
  let target: { classGroupId: string | null; sessionId: string | null };
  // BUG7: the exam session it is attached to from the start (a session with no class posted).
  let examSessionId: string | null = null;
  if (assessmentId) {
    const hit = await findManagedRow(managed.branches, assessmentId);
    if (!hit) return NOT_FOUND;
    branch = hit.branch;
    rowType = hit.row.type;
    zone = hit.row.session ? sessionZone(hit.row.session, branch.zone) : branch.zone;
    target = { classGroupId: hit.row.classGroupId, sessionId: hit.row.sessionId };
  } else if (type === "HOMEWORK") {
    if (!sessionId) return NOT_FOUND;
    for (const candidate of managed.branches) {
      const session = await findOwnSessionForHomework(prisma, candidate.teacher, sessionId);
      if (session && withinAssistantFloor(candidate, session.date)) {
        branch = candidate;
        zone = sessionZone(session, candidate.zone);
        target = { classGroupId: session.classGroupId, sessionId: session.id };
        break;
      }
    }
    if (!branch) return NOT_FOUND;
  } else if (!classGroupId && sessionId) {
    for (const candidate of managed.branches) {
      const session = await findOwnExamSession(prisma, candidate.teacher, sessionId);
      if (session && withinAssistantFloor(candidate, session.date)) {
        branch = candidate;
        zone = sessionZone(session, candidate.zone);
        target = { classGroupId: session.classGroupId, sessionId: session.id };
        examSessionId = session.id;
        break;
      }
    }
    if (!branch) return NOT_FOUND;
  } else {
    if (!classGroupId) return NOT_FOUND;
    for (const candidate of managed.branches) {
      const classGroup = await findOwnClassForExam(prisma, candidate.teacher, classGroupId);
      if (classGroup) {
        // Z9 (D-Z09 item 4): an exam from a session — the class's own live session,
        // inside the assistant's floor; a session that does not qualify is not found.
        const linked = sessionId ? await findClassSessionForExam(prisma, candidate.teacher, classGroup.id, sessionId) : null;
        if (sessionId && (!linked || !withinAssistantFloor(candidate, linked.date))) return NOT_FOUND;
        branch = candidate;
        zone = linked ? sessionZone(linked, candidate.zone) : candidate.zone;
        target = { classGroupId: classGroup.id, sessionId: linked?.id ?? null };
        break;
      }
    }
    if (!branch) return NOT_FOUND;
  }

  const { draft, badFields } = draftFromPayload(payload.data, zone!);
  if (badFields.length > 0) {
    return { error: "invalid", fieldErrors: Object.fromEntries(badFields.map((field) => [field, "badTime"])) };
  }

  // Z3 (D-Z03 item 5): "Publish" saves and publishes in one action, the publish checks first.
  const publishing = intent === "publish";
  if (publishing) {
    const blocker = publishBlocker(rowType, draft, new Date());
    if (blocker) return blocker.error === "invalid" ? { error: "invalid", draftErrors: blocker.errors } : { error: blocker.error };
  }

  const actor = { userId: managed.scope.user.id };
  if (assessmentId) {
    const result = await saveAssessmentDraft(prisma, actor, branch.teacher, assessmentId, draft);
    if (!result.ok) return refusal(result);
    if (publishing) {
      const published = await publishAssessment(prisma, actor, branch.teacher, assessmentId, new Date());
      revalidateAssistant(locale, teacherId, assessmentId);
      if (!published.ok) return { error: published.error, savedAt: Date.now() };
      return { status: "published", savedAt: Date.now() };
    }
    revalidateAssistant(locale, teacherId, assessmentId);
    return { status: "saved", savedAt: Date.now() };
  }

  const result =
    type === "HOMEWORK"
      ? await createAssessment(prisma, actor, branch.teacher, { type, sessionId: target!.sessionId!, draft })
      : examSessionId
        ? await createAssessment(prisma, actor, branch.teacher, { type, examSessionId, draft })
        : await createAssessment(prisma, actor, branch.teacher, { type, classGroupId: target!.classGroupId!, sessionId: target!.sessionId, draft });
  if (!result.ok) return refusal(result);
  if (publishing) await publishAssessment(prisma, actor, branch.teacher, result.id, new Date());
  revalidateAssistant(locale, teacherId, result.id);
  redirect({ href: assessmentRoutes({ kind: "assistant", teacherId }).detail(result.id), locale });
  return { status: "saved", savedAt: Date.now() };
}

/** Deletes a draft, or a published row nobody has started (confirmed in the UI), then lands on the list. */
export async function assistantDeleteAssessmentAction(
  _state: AssessmentActionState,
  formData: FormData,
): Promise<AssessmentActionState> {
  const entries = Object.fromEntries(formData);
  const who = assistantTeacherRefSchema.safeParse(entries);
  const parsed = assessmentDeleteSchema.safeParse(entries);
  if (!who.success || !parsed.success) return NOT_FOUND;
  const { teacherId } = who.data;
  const { locale, assessmentId } = parsed.data;

  const managed = (await manageScope(teacherId)) ?? (await manageScopeAfterPremium(teacherId));
  if (!managed) return FORBIDDEN;
  const hit = await findManagedRow(managed.branches, assessmentId);
  if (!hit) return NOT_FOUND;
  const result = await deleteAssessment(prisma, { userId: managed.scope.user.id }, hit.branch.teacher, assessmentId);
  if (!result.ok) return refusal(result);
  revalidateAssistant(locale, teacherId);
  redirect({ href: assessmentRoutes({ kind: "assistant", teacherId }).list, locale });
  return { status: "deleted" };
}

/** PUBLISHED → DRAFT, only while no student has started. */
export async function assistantUnpublishAssessmentAction(
  _state: AssessmentActionState,
  formData: FormData,
): Promise<AssessmentActionState> {
  const entries = Object.fromEntries(formData);
  const who = assistantTeacherRefSchema.safeParse(entries);
  const parsed = assessmentDeleteSchema.safeParse(entries);
  if (!who.success || !parsed.success) return NOT_FOUND;
  const { teacherId } = who.data;
  const { locale, assessmentId } = parsed.data;

  const managed = await manageScope(teacherId);
  if (!managed) return FORBIDDEN;
  const hit = await findManagedRow(managed.branches, assessmentId);
  if (!hit) return NOT_FOUND;
  const result = await unpublishAssessment(prisma, { userId: managed.scope.user.id }, hit.branch.teacher, assessmentId);
  if (!result.ok) return { error: result.error };
  revalidateAssistant(locale, teacherId, assessmentId);
  return { status: "unpublished" };
}

/**
 * BUG7 (note 33, D-BUG7-3): the teacher's `setExamSessionAction`, by their
 * assistant. The exam is found from the row; the session must be the teacher's
 * own at that same branch and inside the assistant's window.
 */
export async function assistantSetExamSessionAction(
  _state: AssessmentActionState,
  formData: FormData,
): Promise<AssessmentActionState> {
  const entries = Object.fromEntries(formData);
  const who = assistantTeacherRefSchema.safeParse(entries);
  const parsed = examSessionSchema.safeParse(entries);
  if (!who.success || !parsed.success) return NOT_FOUND;
  const { teacherId } = who.data;
  const { locale, assessmentId, sessionId, intent } = parsed.data;

  const managed = await manageScope(teacherId);
  if (!managed) return FORBIDDEN;
  const hit = await findManagedRow(managed.branches, assessmentId);
  if (!hit) return NOT_FOUND;
  if (intent === "attach") {
    const session = sessionId ? await findOwnExamSession(prisma, hit.branch.teacher, sessionId) : null;
    if (!session || !withinAssistantFloor(hit.branch, session.date)) return NOT_FOUND;
  }
  const result = await setExamSession(prisma, { userId: managed.scope.user.id }, hit.branch.teacher, assessmentId, intent === "attach" ? sessionId : null);
  if (!result.ok) return refusal(result);
  revalidateAssistant(locale, teacherId, assessmentId);
  return { status: intent === "attach" ? "attached" : "detached" };
}

/** A later closing time or deadline, typed in the session's frozen timezone, else the branch's. */
export async function assistantExtendAssessmentAction(
  _state: AssessmentActionState,
  formData: FormData,
): Promise<AssessmentActionState> {
  const entries = Object.fromEntries(formData);
  const who = assistantTeacherRefSchema.safeParse(entries);
  const parsed = assessmentExtendSchema.safeParse(entries);
  if (!who.success || !parsed.success) return NOT_FOUND;
  const { teacherId } = who.data;
  const { locale, assessmentId, date, time } = parsed.data;

  const managed = (await manageScope(teacherId)) ?? (await manageScopeAfterPremium(teacherId));
  if (!managed) return FORBIDDEN;
  const hit = await findManagedRow(managed.branches, assessmentId);
  if (!hit) return NOT_FOUND;
  const zone = hit.row.session ? sessionZone(hit.row.session, hit.branch.zone) : hit.branch.zone;
  const newEnd = instantFromFields({ date, time }, zone);
  if (newEnd === null || newEnd === "invalid") return { error: "badTime" };
  const result = await extendAssessment(prisma, { userId: managed.scope.user.id }, hit.branch.teacher, assessmentId, newEnd, new Date());
  if (!result.ok) return { error: result.error };
  revalidateAssistant(locale, teacherId, assessmentId);
  return { status: "extended" };
}

/**
 * ADD5 (D-ADD5-1): "Required to enter the next session" on a published row. Off
 * works after the teacher's premium ended too, as extending does (D-BUG6-11).
 */
export async function assistantSetRequiredAction(_state: AssessmentActionState, formData: FormData): Promise<AssessmentActionState> {
  const entries = Object.fromEntries(formData);
  const who = assistantTeacherRefSchema.safeParse(entries);
  const parsed = assessmentRequiredSchema.safeParse(entries);
  if (!who.success || !parsed.success) return NOT_FOUND;
  const { teacherId } = who.data;
  const { locale, assessmentId, required } = parsed.data;
  const on = required === "on";

  const managed = (await manageScope(teacherId)) ?? (on ? null : await manageScopeAfterPremium(teacherId));
  if (!managed) return FORBIDDEN;
  const hit = await findManagedRow(managed.branches, assessmentId);
  if (!hit) return NOT_FOUND;
  const result = await setRequiredToEnter(prisma, { userId: managed.scope.user.id }, hit.branch.teacher, assessmentId, on, new Date());
  if (!result.ok) return { error: result.error };
  revalidateAssistant(locale, teacherId, assessmentId);
  return { status: on ? "requiredOn" : "requiredOff" };
}

/**
 * AA11 (T46, D-AA11-5): marking one attempt's essays on the teacher's behalf.
 * The teacher is the route's, re-resolved with the session's user
 * (`assistantActionScope`); the branch is found from **the row**, among the
 * places where `assistantCan` grants `assessments.review` (the Results key —
 * Manage covers it) — a posted `centerId` is never read. `gradeAttempt` re-checks
 * the assistant inside its own transaction and audits both people (rule 14).
 */
export async function assistantGradeAttemptAction(_state: GradeActionState, formData: FormData): Promise<GradeActionState> {
  const entries = Object.fromEntries(formData);
  const who = assistantTeacherRefSchema.safeParse(entries);
  const parsed = assessmentGradeSchema.safeParse(entries);
  if (!who.success || !parsed.success) return { error: "notFound" };
  const marks = marksFromForm(formData);
  if (!marks) return { error: "invalid" };
  const { teacherId } = who.data;
  const { locale, assessmentId, attemptId, intent } = parsed.data;

  const scope = await assistantActionScope(teacherId);
  if (!scope) return FORBIDDEN;
  const branches = await assistantAssessmentBranches(scope, "assessments.review");
  for (const branch of branches) {
    const result = await gradeAttempt(prisma, { userId: scope.user.id }, branch.teacher, {
      assessmentId,
      attemptId,
      marks,
      finish: intent === "finish",
    });
    if (!result.ok && result.error === "notFound") continue;
    if (!result.ok) return { error: result.error, markErrors: result.errors };
    const routes = assessmentRoutes({ kind: "assistant", teacherId });
    revalidatePath(`/${locale}${routes.list}`);
    revalidatePath(`/${locale}${routes.results(assessmentId)}`, "layout");
    revalidatePath(`/${locale}${routes.review(assessmentId)}`);
    if (result.status === "graded") {
      const next = await nextPendingAttempt(prisma, branch.teacher, assessmentId, attemptId);
      redirect({ href: next ? `${routes.attempt(assessmentId, next)}?graded=1` : `${routes.review(assessmentId)}?graded=1`, locale });
    }
    return { status: result.status, savedAt: Date.now() };
  }
  return { error: "notFound" };
}
