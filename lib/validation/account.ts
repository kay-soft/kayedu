import { z } from "zod";

// Relative imports on purpose (matches lib/validation/auth.ts): the gates
// parse with the real schemas outside the Next.js runtime.
import { email, localeSchema, password } from "./auth.ts";
import { personNameFields } from "./person-name.ts";
import { optionalPhone } from "./phone-schema.ts";
import { MAX_TEACHER_HISTORY_DAYS } from "../db/visibility.ts";
import type { GradeBlockerView } from "./school-year.ts";

/**
 * Account settings (F2). Message keys resolve under `Account.errors`, which
 * carries every `Auth.errors` key these shared fields can produce.
 */
export const accountProfileSchema = z.object({
  ...personNameFields,
  // Z13 (D-Z13): the account's phone (`User.phone`, unique) — normalized
  // through lib/phone.ts, the one normalizer (rule 10). Empty clears it.
  phone: optionalPhone,
  preferredLocale: localeSchema,
  locale: localeSchema,
});

const currentPassword = z.string().min(1, "required").max(72, "tooLong");

export const changePasswordSchema = z
  .object({
    currentPassword,
    newPassword: password,
    confirmPassword: z.string().max(72, "tooLong"),
    // Ticked by default on the form; posted as "true"/"false".
    signOutOthers: z
      .string()
      .optional()
      .transform((value) => value === "on" || value === "true"),
    locale: localeSchema,
  })
  .refine((value) => value.newPassword === value.confirmPassword, {
    path: ["confirmPassword"],
    message: "passwordMismatch",
  });

export const changeEmailSchema = z.object({
  newEmail: email,
  currentPassword,
  locale: localeSchema,
});

const optionalCatalogId = z
  .string()
  .trim()
  .max(64, "tooLong")
  .optional()
  .transform((value) => (value && value.length > 0 ? value : null));

/**
 * Account → Study details and onboarding's "Your studies" (F4; AA4): the
 * student's own grade and education system — platform catalog ids, or empty to
 * clear. Onboarding posts `signUp`: there both are **required** (D-AA4-8).
 * Resolved against the catalog server-side (`lib/db/account-study.ts`).
 */
export const studyDetailsSchema = z
  .object({
    locale: localeSchema,
    signUp: z.string().optional(),
    gradeId: optionalCatalogId,
    educationSystemId: optionalCatalogId,
  })
  .superRefine((value, ctx) => {
    if (value.signUp !== "true") return;
    if (!value.gradeId) ctx.addIssue({ code: "custom", path: ["gradeId"], message: "gradeRequired" });
    if (!value.educationSystemId) {
      ctx.addIssue({ code: "custom", path: ["educationSystemId"], message: "systemRequired" });
    }
  });

/** Account → "My subject" (AA4, T35): a platform catalog subject, or empty for none. */
export const defaultSubjectSchema = z.object({ locale: localeSchema, defaultSubjectId: optionalCatalogId });

export type DefaultSubjectState = { error?: string; status?: "saved" };

export const IDLE_DEFAULT_SUBJECT_STATE: DefaultSubjectState = {};

/**
 * The study-details form state (F4). Lives here, not in `study-actions.ts`: a
 * `"use server"` file may export only async functions, so a constant exported
 * from it breaks the server-actions manifest. `error` and the `fieldErrors`
 * values are keys under `Account.errors`.
 */
export type StudyDetailsState = {
  error?: string;
  fieldErrors?: Record<string, string>;
  status?: "saved";
  /** Y18 (D-Y18): set with `error: "classesRunning"` — the running classes of the current grade, each with Leave class. */
  blockers?: GradeBlockerView[];
};

export const IDLE_STUDY_STATE: StudyDetailsState = {};

/**
 * Account → "History shown in my teacher portal" (U6): "all" (stored as 0,
 * the default) or a number of days, 1 to `MAX_TEACHER_HISTORY_DAYS`. The cap
 * is enforced here, server-side.
 */
export const teacherHistorySchema = z
  .object({
    locale: localeSchema,
    historyMode: z.enum(["all", "days"], { error: "invalidNumber" }),
    historyDays: z.string().trim().max(8, "invalidNumber").optional(),
  })
  .transform((value, ctx) => {
    if (value.historyMode === "all") return { locale: value.locale, teacherHistoryDays: 0 };
    const days = Number(value.historyDays ?? "");
    if (!value.historyDays || !Number.isInteger(days) || days < 1 || days > MAX_TEACHER_HISTORY_DAYS) {
      ctx.addIssue({ code: "custom", path: ["historyDays"], message: "invalidNumber" });
      return z.NEVER;
    }
    return { locale: value.locale, teacherHistoryDays: days };
  });

export type TeacherHistoryState = {
  error?: string;
  fieldErrors?: Record<string, string>;
  status?: "saved";
};

export const IDLE_TEACHER_HISTORY_STATE: TeacherHistoryState = {};

/**
 * The forced change after a temporary password (Y19, D-Y19): a new password
 * under the policy, typed twice. No current password — see
 * `completeForcedPasswordChange` (lib/auth/account.ts).
 */
export const forcedPasswordSchema = z
  .object({
    newPassword: password,
    confirmPassword: z.string().max(72, "tooLong"),
    locale: localeSchema,
  })
  .refine((value) => value.newPassword === value.confirmPassword, {
    path: ["confirmPassword"],
    message: "passwordMismatch",
  });

/** Keys under `Account.errors`. A success redirects, so there is no status. */
export type ForcedPasswordState = { error?: string; fieldErrors?: Record<string, string> };

export const IDLE_FORCED_PASSWORD_STATE: ForcedPasswordState = {};
