"use server";

import { revalidatePath } from "next/cache";

import { getCurrentUser } from "@/lib/auth/session";
import { prisma } from "@/lib/db/client";
import {
  addWorkspaceStudent,
  copyWorkspaceStudent,
  enrolWorkspaceStudent,
  issueWorkspaceParentCode,
  removeWorkspaceEnrollment,
  updateWorkspaceStudent,
  type WorkspaceParentInput,
} from "@/lib/db/workspace-students";
import { limitValue } from "@/lib/limits";
import { ROUTES } from "@/lib/routes";
import { fieldErrorsFrom } from "@/lib/validation/form";
import {
  workspaceEnrollSchema,
  workspaceEnrollmentRecordSchema,
  workspaceStudentAddSchema,
  workspaceStudentCopySchema,
  workspaceStudentRecordSchema,
  workspaceStudentUpdateSchema,
  type WorkspaceStudentActionState,
} from "@/lib/validation/workspace-students";
import type { FamilyActionState } from "@/lib/validation/parents";

/**
 * Teacher → Workspaces → Students and a class's roster (W8b, D-W39). Every
 * action takes the actor from the session — never a posted user — and hands
 * the posted workspace id to `lib/db/workspace-students.ts`, which re-resolves
 * it for that owner, decides `workspaceCan`, and adds premium and "not
 * archived". Nobody is looked up by the number typed here, so no answer can
 * say whether it has an account (D-W27, D-BUG8-1). Nothing here is the
 * boundary.
 */

const FORBIDDEN: WorkspaceStudentActionState = { error: "forbidden" };
const NOT_FOUND: WorkspaceStudentActionState = { error: "notFound" };

/** The refusals of an add or an edit that belong to a field. */
const FIELD_ERRORS: Record<string, string> = {
  invalidPhone: "phone",
  duplicatePhone: "phone",
  nameRequired: "firstName",
  gradeNotFound: "gradeId",
  educationSystemNotFound: "educationSystemId",
};

function revalidateStudents(locale: string, workspaceId: string, on: { classId?: string; studentProfileId?: string } = {}): void {
  revalidatePath(`/${locale}${ROUTES.teacherWorkspaceStudents(workspaceId)}`);
  if (on.classId) revalidatePath(`/${locale}${ROUTES.teacherWorkspaceClass(workspaceId, on.classId)}`);
  if (on.studentProfileId) revalidatePath(`/${locale}${ROUTES.teacherWorkspaceStudent(workspaceId, on.studentProfileId)}`);
}

function refusal(error: string): WorkspaceStudentActionState {
  const field = FIELD_ERRORS[error];
  return field ? { fieldErrors: { [field]: error } } : { error };
}

/** AA9 (T49): the optional parent block, stored like a branch's record. */
function parentOf({ parentFirstName, parentLastName, parentFirstNameAr, parentLastNameAr, parentPhone, parentAltPhone }: WorkspaceParentInput): WorkspaceParentInput {
  return { parentFirstName, parentLastName, parentFirstNameAr, parentLastNameAr, parentPhone, parentAltPhone };
}

export async function addWorkspaceStudentAction(
  _state: WorkspaceStudentActionState,
  formData: FormData,
): Promise<WorkspaceStudentActionState> {
  const user = await getCurrentUser();
  if (!user) return FORBIDDEN;
  const parsed = workspaceStudentAddSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: fieldErrorsFrom(parsed.error) };
  const { locale, workspaceId, firstName, lastName, firstNameAr, lastNameAr, phone, gradeId, educationSystemId } = parsed.data;
  const result = await addWorkspaceStudent(prisma, user.id, workspaceId, { firstName, lastName, firstNameAr, lastNameAr, phone, gradeId, educationSystemId, parent: parentOf(parsed.data) });
  if (!result.ok) return refusal(result.error);
  revalidateStudents(locale, workspaceId);
  return { status: "added" };
}

/**
 * BUG8 (note 37): Edit on the student's own page. A new number is changed by a
 * branch's rule (`changeStudentPhone`): asked whose it is once somebody
 * answered for the record, and at most so many times an hour. The page hides
 * the form when the workspace takes no writes; the writer refuses it anyway.
 */
export async function updateWorkspaceStudentAction(
  _state: WorkspaceStudentActionState,
  formData: FormData,
): Promise<WorkspaceStudentActionState> {
  const user = await getCurrentUser();
  if (!user) return FORBIDDEN;
  const parsed = workspaceStudentUpdateSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: fieldErrorsFrom(parsed.error) };
  const { locale, workspaceId, studentProfileId, firstName, lastName, firstNameAr, lastNameAr, phone, gradeId, educationSystemId, phoneChange } = parsed.data;
  const result = await updateWorkspaceStudent(
    prisma,
    user.id,
    workspaceId,
    studentProfileId,
    { firstName, lastName, firstNameAr, lastNameAr, phone, gradeId, educationSystemId, parent: parentOf(parsed.data), phoneChange: phoneChange ?? null },
    { perHour: await limitValue("studentPhoneChangePerStudent") },
  );
  if (!result.ok) {
    if (result.error === "askWhose") return { status: "askWhose" };
    if (result.error === "tooManyPhoneChanges") return { fieldErrors: { phone: result.error }, minutes: result.minutes };
    return refusal(result.error);
  }
  revalidateStudents(locale, workspaceId, { studentProfileId });
  return { status: "saved" };
}

export async function copyWorkspaceStudentAction(
  _state: WorkspaceStudentActionState,
  formData: FormData,
): Promise<WorkspaceStudentActionState> {
  const user = await getCurrentUser();
  if (!user) return FORBIDDEN;
  const parsed = workspaceStudentCopySchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: fieldErrorsFrom(parsed.error) };
  const { locale, workspaceId, source } = parsed.data;
  const result = await copyWorkspaceStudent(prisma, user.id, workspaceId, source);
  if (!result.ok) return result.error === "duplicatePhone" ? { fieldErrors: { source: "duplicatePhone" } } : refusal(result.error);
  revalidateStudents(locale, workspaceId);
  return { status: "added" };
}

export async function enrolWorkspaceStudentAction(
  _state: WorkspaceStudentActionState,
  formData: FormData,
): Promise<WorkspaceStudentActionState> {
  const user = await getCurrentUser();
  if (!user) return FORBIDDEN;
  const parsed = workspaceEnrollSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: fieldErrorsFrom(parsed.error) };
  const { locale, workspaceId, classId, studentProfileId } = parsed.data;
  const result = await enrolWorkspaceStudent(prisma, user.id, workspaceId, classId, studentProfileId);
  if (!result.ok) return { error: result.error };
  revalidateStudents(locale, workspaceId, { classId, studentProfileId });
  return { status: "enrolled" };
}

export async function removeWorkspaceEnrollmentAction(
  _state: WorkspaceStudentActionState,
  formData: FormData,
): Promise<WorkspaceStudentActionState> {
  const user = await getCurrentUser();
  if (!user) return FORBIDDEN;
  const parsed = workspaceEnrollmentRecordSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return NOT_FOUND;
  const { locale, workspaceId, classId, enrollmentId } = parsed.data;
  const result = await removeWorkspaceEnrollment(prisma, user.id, workspaceId, enrollmentId);
  if (!result.ok) return { error: result.error };
  revalidateStudents(locale, workspaceId, { classId });
  return { status: "removed" };
}

/**
 * AA9 (T49): a parent code for a workspace student (F3's CENTER_CODE, the
 * workspace as the issuing centre). The code comes back once, in this answer only.
 */
export async function generateWorkspaceParentCodeAction(
  _state: FamilyActionState,
  formData: FormData,
): Promise<FamilyActionState> {
  const user = await getCurrentUser();
  if (!user) return { error: "forbidden" };
  const parsed = workspaceStudentRecordSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: "notFound" };
  const { locale, workspaceId, studentProfileId } = parsed.data;
  const result = await issueWorkspaceParentCode(prisma, user.id, workspaceId, studentProfileId);
  // A workspace refusal (not premium, archived) reads as "forbidden" in the Family dialog.
  if (!result.ok) return { error: result.error === "notFound" || result.error === "slotsFull" ? result.error : "forbidden" };
  revalidateStudents(locale, workspaceId, { studentProfileId });
  return { status: "issued", code: result.code };
}
