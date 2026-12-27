import { z } from "zod";

// Relative on purpose: the people/security gates load this schema outside Next.
import { PASSWORD_MAX_LENGTH, passwordChecks } from "../password-policy.ts";
import { THEMES } from "../theme.ts";
// Z12 (D-Z12): a person's name is typed in English and in Arabic — one helper.
import { personNameFields } from "./person-name.ts";
// Z13 (D-Z13): the account's phone — required at sign-up, one normalizer.
import { requiredPhone } from "./phone-schema.ts";
import { looksLikePhone, normalizePhone } from "../phone.ts";

export const localeSchema = z.enum(["ar", "en"]);
/** AA3: what the light/dark toggle may save. */
export const themeSchema = z.enum(THEMES);

export const email = z
  .string()
  .trim()
  .min(1, "required")
  .max(254, "tooLong")
  .email("invalidEmail")
  .transform((value) => value.toLowerCase());

/**
 * The password policy (U1, `lib/password-policy.ts`) — sign-up and Account
 * settings share it; sign-in deliberately does not (`signInSchema`). The first
 * unmet rule is the message; the live checklist shows all of them.
 */
export const password = z
  .string()
  .max(PASSWORD_MAX_LENGTH, "tooLong")
  .superRefine((value, ctx) => {
    const met = passwordChecks(value);
    if (!met.length) ctx.addIssue({ code: "custom", message: "passwordTooShort" });
    else if (!met.letter) ctx.addIssue({ code: "custom", message: "passwordNeedsLetter" });
    else if (!met.digit) ctx.addIssue({ code: "custom", message: "passwordNeedsDigit" });
  });

export const personName = z.string().trim().min(1, "required").max(60, "tooLong");

export const signInSchema = z.object({
  email,
  // Bounded like every other input (SEC-74): bcrypt reads 72 bytes anyway.
  password: z.string().min(1, "required").max(72, "tooLong"),
  locale: localeSchema,
  next: z.string().max(512).optional(),
});

/**
 * GO2 (D-GO2): a phone (stored form) or an email (lower case), in one field —
 * sign-in while phones are verified, and "Forgot password?". An "@" makes it an
 * email, so an address that starts with a phone number stays an address.
 */
export const phoneOrEmail = z
  .string()
  .trim()
  .min(1, "required")
  .max(254, "tooLong")
  .transform((value, ctx) => {
    const phone = value.includes("@") ? null : normalizePhone(value);
    if (phone && looksLikePhone(value)) return phone;
    const parsed = email.safeParse(value);
    if (parsed.success) return parsed.data;
    ctx.addIssue({ code: "custom", message: looksLikePhone(value) ? "invalidPhone" : "invalidPhoneOrEmail" });
    return z.NEVER;
  });

/** Sign-in while phone verification is on: the same form, whose first field also takes a phone. */
export const phoneSignInSchema = signInSchema.extend({ email: phoneOrEmail });

/** "Send the confirmation email again" (SEC-2a). */
export const resendConfirmationSchema = z.object({
  email,
  locale: localeSchema,
});

/** F4: who the person says they are joining as — required, three values. */
export const signupIntentSchema = z.enum(["STUDENT", "PARENT", "TEACHER"], {
  error: "intentRequired",
});

/** GO1 (D-GO1-4): the box that agrees to the Terms and the Privacy Policy — ticked by the person, never pre-ticked. */
export const acceptTermsField = z.literal("on", { error: "termsRequired" });

const signUpFields = {
  ...personNameFields,
  phone: requiredPhone,
  email,
  password,
  confirmPassword: z.string().max(72, "tooLong"),
  locale: localeSchema,
  next: z.string().max(512).optional(),
  acceptTerms: acceptTermsField,
};

const passwordsMatch = {
  check: (value: { password: string; confirmPassword: string }) => value.password === value.confirmPassword,
  params: { path: ["confirmPassword"], message: "passwordMismatch" },
};

export const signUpSchema = z
  .object({
    signupIntent: signupIntentSchema,
    // AA4 (T35): a teacher's default subject — optional, and only a teacher's.
    defaultSubjectId: z
      .string()
      .trim()
      .max(64, "tooLong")
      .optional()
      .transform((value) => (value && value.length > 0 ? value : undefined)),
    // GO1 (D-GO1-6): asked of a student only, yes or no — no birth date.
    under15: z.enum(["yes", "no"]).optional(),
    ...signUpFields,
  })
  .refine(passwordsMatch.check, passwordsMatch.params)
  .refine((value) => value.signupIntent !== "STUDENT" || value.under15 !== undefined, {
    path: ["under15"],
    message: "under15Required",
  });

/**
 * GO1 (D-GO1-5): "please agree again", once, when a new final version is
 * published. The version is the one the page showed: the action refuses it when
 * a newer one was published meanwhile. No user id — the session says who.
 */
export const acceptTermsSchema = z.object({
  acceptTerms: acceptTermsField,
  version: z.string().min(1).max(40),
  locale: localeSchema,
  next: z.string().max(512).optional(),
});

export type AcceptTermsState = { error?: string; fieldErrors?: Record<string, string> };
export const IDLE_ACCEPT_TERMS_STATE: AcceptTermsState = {};

/**
 * Y3 (D-Y03): a sign-up that started from a staff invitation link. No "I'm
 * joining as" — the invitation is what they are joining as, and `signupIntent`
 * stays null. The token is untrusted: the action looks it up, and the
 * invitation's own rules (email-bound, single use) decide.
 */
export const inviteSignUpSchema = z
  .object({ invite: z.string().min(16, "invalidToken").max(128, "invalidToken"), ...signUpFields })
  .refine(passwordsMatch.check, passwordsMatch.params);

/**
 * A Center id for almost every submission — or, for an Owner picking "Whole
 * Management" (M11), an Organization id. One field, one cookie value; which
 * one it names is resolved server-side in `selectCenterAction`/
 * `getTenantContext()`, never trusted from the client beyond that lookup
 * (lib/auth/active-center.ts).
 */
/** W5 (D-W34): an experience's key — never trusted, looked up in `listExperiences`. */
export const switchExperienceSchema = z.object({
  key: z.string().min(1).max(120),
  locale: localeSchema,
});

/** Y3 (D-Y03): "Set as default" / "Remove default" in the role switcher. */
export const setDefaultExperienceSchema = z.discriminatedUnion("intent", [
  z.object({ intent: z.literal("set"), key: z.string().min(1).max(120) }),
  z.object({ intent: z.literal("clear") }),
]);

export const selectCenterSchema = z.object({
  selectionId: z.string().uuid("invalidCenter"),
  locale: localeSchema,
  /**
   * T6: the page a branch was picked from (the pick-a-branch screen), so the
   * pick lands back there. Untrusted — only ever read through `safeNextPath`.
   */
  next: z.string().max(512).optional(),
});

/**
 * The teacher portal's switcher (U7): an empty `branchId` is All branches.
 * The id is untrusted — the action keeps it only when it names a branch the
 * user teaches at.
 */
export const selectTeacherBranchSchema = z.object({
  branchId: z.union([z.literal(""), z.string().uuid("invalidCenter")]).optional(),
  locale: localeSchema,
  next: z.string().max(512).optional(),
});

/**
 * The roles Users & Roles may hand out (R9): centre staff only. A TEACHER is a
 * `Membership` too, but teachers are added and managed on the Teachers page —
 * so this list, which both the invitation and the role-change schemas parse
 * with, refuses it by direct call exactly as the dropdowns no longer offer it.
 * Same four values as `CENTER_STAFF_ROLES` (lib/auth/permissions.ts).
 */
export const ASSIGNABLE_STAFF_ROLES = [
  "OWNER",
  "MANAGER",
  "RECEPTIONIST",
  "ACCOUNTANT",
] as const;

export const staffRoleField = z.enum(ASSIGNABLE_STAFF_ROLES, {
  error: (issue) =>
    issue.input === "TEACHER" ? "teacherViaTeachersPage" : "notFound",
});

export const createInvitationSchema = z.object({
  email,
  role: staffRoleField,
  locale: localeSchema,
  /**
   * F1: the branch to invite into; absent = the active branch. Only an id —
   * the action re-resolves the actor's context there and checks the
   * permission at that branch (`getTenantContextForBranch`).
   */
  branchId: z
    .string()
    .trim()
    .max(64, "invalidCenter")
    .optional()
    .transform((value) => (value && value.length > 0 ? value : null)),
});

export const invitationIdSchema = z.object({
  invitationId: z.string().uuid("invalidInvitation"),
  locale: localeSchema,
});

export const acceptInvitationSchema = z.object({
  token: z.string().min(16, "invalidToken").max(128, "invalidToken"),
  locale: localeSchema,
});

