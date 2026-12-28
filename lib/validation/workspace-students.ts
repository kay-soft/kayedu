import { z } from "zod";

// Relative imports on purpose, like the other validation modules: the gates
// (`npm run check:workspaces`) parse through the real schemas.
import { localeSchema } from "./auth.ts";
import { optionalPhone } from "./phone-schema.ts";
import { PERSON_NAME_MAX_LENGTH, parentNameFields, personNameFields, refineParentName } from "./person-name.ts";

/**
 * W8b (D-W39) form schemas: adding and editing a workspace student, copying
 * one from another workspace, a student's record and enrolment. Messages are i18n
 * keys under `WorkspaceStudents.errors` (then `Workspaces.errors`). No schema
 * carries a user id: the actor is always the session's (`check:workspaces`).
 */

const recordId = z.string().trim().min(1, "notFound").max(64, "notFound");

/** A name part — the same 60 as `WORKSPACE_STUDENT_NAME_MAX` (lib/db/workspace-students.ts). */
export const WORKSPACE_STUDENT_NAME_MAX_LENGTH = PERSON_NAME_MAX_LENGTH;

/** Required here: a workspace student is added by phone (D-W27). */
const requiredPhone = optionalPhone.refine((value): value is string => value !== null, "phoneRequired");

const optionalCatalogId = z
  .string()
  .trim()
  .max(64, "notFound")
  .optional()
  .transform((value) => (value && value.length > 0 ? value : null));

const base = { locale: localeSchema, workspaceId: recordId };

/**
 * AA9 (T49, D-AA9): the optional parent block — the same fields and rule as a
 * branch's student (English and Arabic names, all four once any is typed;
 * phone and alt phone through lib/phone.ts).
 */
export const workspaceParentFields = {
  ...parentNameFields,
  parentPhone: optionalPhone,
  parentAltPhone: optionalPhone,
};

const studentFields = {
  ...base,
  // Z12 (D-Z12): English + Arabic, both required.
  ...personNameFields,
  phone: requiredPhone,
  gradeId: optionalCatalogId,
  // AA4: the student's education system, optional like the grade.
  educationSystemId: optionalCatalogId,
  ...workspaceParentFields,
};

export const workspaceStudentAddSchema = z.object(studentFields).superRefine(refineParentName);

/** BUG8 (note 37): Edit on the student's own page — the add's fields, and whose a new number is once that was asked. */
export const workspaceStudentUpdateSchema = z
  .object({ ...studentFields, studentProfileId: recordId, phoneChange: z.enum(["sameStudent", "wrongPerson"]).optional() })
  .superRefine(refineParentName);

export const workspaceStudentCopySchema = z.object({
  ...base,
  /** "<sourceWorkspaceId>:<studentProfileId>", the picker's one value. */
  source: z
    .string()
    .trim()
    .max(140, "notFound")
    .transform((value, ctx) => {
      const [sourceWorkspaceId, studentProfileId, extra] = value.split(":");
      if (!sourceWorkspaceId || !studentProfileId || extra !== undefined) {
        ctx.addIssue({ code: "custom", message: "pickStudent" });
        return z.NEVER;
      }
      return { workspaceId: sourceWorkspaceId, studentProfileId };
    }),
});

export const workspaceStudentRecordSchema = z.object({ ...base, studentProfileId: recordId });

export const workspaceEnrollSchema = z.object({ ...base, classId: recordId, studentProfileId: z.string().trim().min(1, "pickStudent").max(64, "notFound") });

export const workspaceEnrollmentRecordSchema = z.object({ ...base, classId: recordId, enrollmentId: recordId });

export const workspaceInvitationResponseSchema = z.object({ locale: localeSchema, invitationId: recordId });

/** What every W8b action returns: `error` / `fieldErrors` values are i18n keys. */
export type WorkspaceStudentActionState = {
  error?: string;
  fieldErrors?: Record<string, string>;
  /** `askWhose`: nothing was saved; the form asks whose the new number is (D-GO3-5). */
  status?: "added" | "enrolled" | "removed" | "accepted" | "declined" | "saved" | "askWhose";
  /** With `tooManyPhoneChanges`: until the number may change again. */
  minutes?: number;
};

export const IDLE_WORKSPACE_STUDENT_STATE: WorkspaceStudentActionState = {};
