"use server";

import { revalidatePath } from "next/cache";

import { assistantActionScope, findAtBranches, scopeBranches } from "@/lib/auth/assistant-context";
import { fileRequestOnBehalf } from "@/lib/db/assistant-requests";
import { isPairLinked } from "@/lib/db/catalog";
import { prisma } from "@/lib/db/client";
import { scoped } from "@/lib/db/scoped";
import { scopedWhere } from "@/lib/db/tenant-scope";
import { ROUTES } from "@/lib/routes";
import { assistantTeacherRefSchema } from "@/lib/validation/assistants";
import { fieldErrorsFrom } from "@/lib/validation/form";
import { classRequestSchema, sessionRequestSchema, type TeacherActionState } from "@/lib/validation/teacher";

/**
 * Requests an assistant files for the teacher (W7b, D-W37 item 5) — the
 * teacher's own two, `NEW_SESSION` and `NEW_CLASS`, with the teacher's forms
 * and validation. The teacher comes from the route segment and is re-resolved
 * with the session's user (`assistantActionScope`); `requests.manage` must be
 * granted where it is filed (`assistantCan`: the grant, the teacher's
 * `changeRequest.create` cell, their trusted flag, the branch setting). A
 * class session's branch comes from **the class**, never the posted
 * `centerId`; a class request's or a one-time session's named branch is
 * accepted only if it is one of those. `fileRequestOnBehalf` re-checks it all
 * in its transaction and stores the request as the teacher's, "via
 * assistant", audited with both people. Y9 (D-Y09): the requests carry the
 * teacher's full proposal; an assistant files only at the teacher's own
 * branches (never the teach-here path).
 */

const FORBIDDEN: TeacherActionState = { error: "forbidden" };
const NOT_FOUND: TeacherActionState = { error: "notFound" };

type Branch = ReturnType<typeof scopeBranches>[number];

/** The teacher's own catalog rules (R8, U3): picked here, still offered, linked. */
async function catalogRefusal(
  branch: Branch,
  ids: { educationSystemId?: string | null; subjectId: string | null; gradeId: string | null },
): Promise<TeacherActionState | null> {
  const db = scoped(branch.ctx);
  if (ids.educationSystemId) {
    const system = await db.educationSystems.findById(ids.educationSystemId);
    if (!system || !system.active || !system.catalogActive) return { fieldErrors: { educationSystemId: "notFound" } };
  }
  if (ids.subjectId) {
    const subject = await db.subjects.findById(ids.subjectId);
    if (!subject || !subject.active || !subject.catalogActive) return { fieldErrors: { subjectId: "notFound" } };
  }
  if (ids.gradeId) {
    const grade = await db.grades.findById(ids.gradeId);
    if (!grade || !grade.active || !grade.catalogActive) return { fieldErrors: { gradeId: "notFound" } };
  }
  if (ids.subjectId && ids.gradeId && !(await isPairLinked(prisma, ids.gradeId, ids.subjectId))) {
    return { fieldErrors: { subjectId: "subjectNotInGrade" } };
  }
  return null;
}

export async function assistantCreateSessionRequestAction(
  _state: TeacherActionState,
  formData: FormData,
): Promise<TeacherActionState> {
  const entries = Object.fromEntries(formData);
  const who = assistantTeacherRefSchema.safeParse(entries);
  if (!who.success) return NOT_FOUND;
  const parsed = sessionRequestSchema.safeParse(entries);
  if (!parsed.success) return { fieldErrors: fieldErrorsFrom(parsed.error) };
  const { teacherId } = who.data;
  const { locale, centerId, details } = parsed.data;

  const scope = await assistantActionScope(teacherId);
  if (!scope) return FORBIDDEN;
  const branches = scopeBranches(scope, "requests.manage");

  let branch: Branch;
  if (details.classGroupId) {
    const classGroupId = details.classGroupId;
    const hit = await findAtBranches(branches, (entry) =>
      prisma.classGroup.findFirst({ where: scopedWhere(entry.centerId, { id: classGroupId, teacherId }), select: { id: true } }),
    );
    if (!hit) return NOT_FOUND;
    branch = hit.branch;
  } else {
    const named = branches.find((entry) => entry.centerId === centerId);
    if (!named) return FORBIDDEN;
    branch = named;
    const refused = await catalogRefusal(branch, details);
    if (refused) return refused;
  }
  if (details.preferredRoomId) {
    const room = await scoped(branch.ctx).rooms.findById(details.preferredRoomId);
    if (!room || !room.active) return { fieldErrors: { preferredRoomId: "notFound" } };
  }

  const result = await fileRequestOnBehalf(prisma, {
    assistantUserId: scope.user.id,
    teacherUserId: teacherId,
    centerId: branch.centerId,
    request: { type: "NEW_SESSION", details },
  });
  if (!result.ok) return { error: result.error };
  revalidatePath(`/${locale}${ROUTES.assistantRequests(teacherId)}`);
  return { status: "created" };
}

export async function assistantCreateClassRequestAction(
  _state: TeacherActionState,
  formData: FormData,
): Promise<TeacherActionState> {
  const entries = Object.fromEntries(formData);
  const who = assistantTeacherRefSchema.safeParse(entries);
  if (!who.success) return NOT_FOUND;
  const parsed = classRequestSchema.safeParse(entries);
  if (!parsed.success) return { fieldErrors: fieldErrorsFrom(parsed.error) };
  const { teacherId } = who.data;
  const { locale, centerId, details } = parsed.data;

  const scope = await assistantActionScope(teacherId);
  if (!scope) return FORBIDDEN;
  // A class request has no row to take its branch from: the named branch is
  // only accepted when it is one the assistant may file at for this teacher.
  const branch = scopeBranches(scope, "requests.manage").find((entry) => entry.centerId === centerId);
  if (!branch) return FORBIDDEN;
  const refused = await catalogRefusal(branch, details);
  if (refused) return refused;

  const result = await fileRequestOnBehalf(prisma, {
    assistantUserId: scope.user.id,
    teacherUserId: teacherId,
    centerId: branch.centerId,
    request: { type: "NEW_CLASS", details },
  });
  if (!result.ok) return { error: result.error };
  revalidatePath(`/${locale}${ROUTES.assistantRequests(teacherId)}`);
  return { status: "created" };
}
