import { z } from "zod";

// Relative imports on purpose — the gates parse the real schemas outside Next.
import type { TeacherFoundStudent, TeacherPlace } from "../db/teacher-students.ts";
import type { GradeWarning } from "../grade-warning.ts";
import { SEARCH_QUERY_MAX } from "./action-args.ts";
import { localeSchema } from "./auth.ts";
import { mutationIdField } from "./mutation-id.ts";
import { personNameFields } from "./person-name.ts";
import { optionalPhone, requiredPhone } from "./phone-schema.ts";

/**
 * BUG5 (notes 25 and 26) — what a teacher sends to add a student to their own
 * class or session, or to take one off a class. Which teacher this is always
 * comes from the signed-in account, never from a form.
 */

const recordId = z.string().trim().min(1, "notFound").max(64, "notFound");
const requiredChoice = z.string().trim().min(1, "required").max(64, "notFound");

/** The branch the class or session is at: re-resolved by the action, never trusted. */
const base = { locale: localeSchema, centerId: recordId };
const placeFields = { placeKind: z.enum(["class", "session"]), placeId: recordId };

const query = z.string().trim().min(1, "required").max(SEARCH_QUERY_MAX, "tooLong");

/** The one answer a teacher can give to the grade and system question; changing a grade is the branch's. */
const continueAnyway = z
  .unknown()
  .optional()
  .transform((value) => value === "continue");

export const teacherFindStudentSchema = z.object({ ...base, ...placeFields, query });

export const teacherAddStudentSchema = z.object({
  ...base,
  ...placeFields,
  studentProfileId: recordId,
  /** What found them: the add proves it again (an id alone is never enough). */
  query,
  gradeDecision: continueAnyway,
});

/** A new student: the name in both languages, the phone, the grade and the education system, all required. */
export const teacherRegisterStudentSchema = z.object({
  ...base,
  ...placeFields,
  ...personNameFields,
  phone: requiredPhone,
  gradeId: requiredChoice,
  educationSystemId: requiredChoice,
  gradeDecision: continueAnyway,
  /**
   * ADD6: "Private student: the center will not get the contact details". The
   * writer asks the right again; without it nothing is saved — a private student
   * is never quietly registered as an ordinary one.
   */
  privateStudent: z
    .unknown()
    .optional()
    .transform((value) => value === "on" || value === "true"),
  /** Read for a private student only: it goes to the teacher's own copy. */
  parentPhone: optionalPhone,
  /** D-BUG3-13 — the form's own number: sent again it registers the same student, never a second one. */
  mutationId: mutationIdField,
});

export const teacherRemoveStudentSchema = z.object({ ...base, classGroupId: recordId, studentProfileId: recordId });

export function placeOf(value: { placeKind: "class" | "session"; placeId: string }): TeacherPlace {
  return { kind: value.placeKind, id: value.placeId };
}

/** `error` and the values of `fieldErrors` are keys under `TeacherAddStudent.errors`. */
export type TeacherStudentState = {
  status?: "found" | "added" | "created" | "removed";
  error?: string;
  /** The full day of a refused place (`sessionFull`), formatted for the reader. */
  errorDate?: string;
  fieldErrors?: Record<string, string>;
  /** What was searched for, and who it found. */
  query?: string;
  students?: TeacherFoundStudent[];
  /** With `students`: the new student's phone is on a student of this branch already. */
  phoneHere?: boolean;
  /** BUG3: the class's grade or education system differs from the student's (`gradeMismatch`). */
  gradeWarning?: GradeWarning;
  /** ADD6: with "created" — a private student, so the center has no number. */
  privateStudent?: boolean;
  /** With `error`: the student IS registered, only the place was refused. */
  registeredOnly?: { studentProfileId: string };
};

export const IDLE_TEACHER_STUDENT_STATE: TeacherStudentState = {};
