import { z } from "zod";

// Relative imports on purpose — `npm run check:admin` exercises the real
// schemas outside the Next.js runtime (same reasoning as
// lib/validation/settings.ts).
import { localeSchema } from "./auth.ts";
import { personNameFields } from "./person-name.ts";
import { optionalPhone } from "./phone-schema.ts";
import { BAN_FILTERS, BAN_REASON_MAX, PREMIUM_FILTERS, USER_KINDS } from "../admin-user-filters.ts";
import { MAX_PRICE_PIASTRES, parseEgpToPiastres } from "../money.ts";
import { ADMIN_REASON_MAX, BRANCH_COPY_KEYS, BRANCH_PAUSE_REASON_MAX, MAX_BRANCH_LIMIT, type BranchCopyKey } from "../branch-setup.ts";
import { dateKeyField } from "./class-period.ts";
import { AUDIT_CATEGORIES, type AuditCategory } from "../audit-categories.ts";
import { premiumEndDayError, premiumStartDayError } from "../auth/premium.ts";
import { SUPPORT_REASON_MAX } from "../support-mode.ts";
import { OWNER_CHANGE_OUTCOMES, OWNER_CHANGE_ROLES } from "../owner-change.ts";
import { visibilityWindowField } from "./settings.ts";
import {
  DEFAULT_CENTER_VISIBILITY_DAYS,
  DEFAULT_TEACHER_VISIBILITY_DAYS,
  MAX_CENTER_VISIBILITY_DAYS,
  MAX_TEACHER_VISIBILITY_DAYS,
} from "../db/visibility.ts";

/**
 * Platform-admin schemas (M9). Messages are i18n keys under
 * `AdminCenters.errors`, never user-facing copy (docs/02 §7).
 */

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, "tooLong")
    .optional()
    .transform((value) => (value && value.length > 0 ? value : null));

const centerName = z.string().trim().min(1, "required").max(120, "tooLong");

/**
 * Y16 (D-Y16): `/explore/teachers/<id>` is a teacher's public profile, so a
 * branch may not take a slug that would sit on the same path.
 */
export const RESERVED_BRANCH_SLUGS: readonly string[] = ["teachers", "revisions"];

const slug = z
  .string()
  .trim()
  .toLowerCase()
  .min(2, "invalidSlug")
  .max(60, "invalidSlug")
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "invalidSlug")
  .refine((value) => !RESERVED_BRANCH_SLUGS.includes(value), "invalidSlug");

const themeColor = z
  .string()
  .trim()
  .regex(/^#[0-9a-fA-F]{6}$/, "invalidColor");

const ownerEmail = z
  .string()
  .trim()
  .min(1, "required")
  .max(254, "tooLong")
  .email("invalidEmail")
  .transform((value) => value.toLowerCase());

/** Center ids are always `@default(uuid())` (unlike the seeded main branch). */
const centerId = z.string().uuid("notFound");

/**
 * An organization id from a form (F1). Opaque: the M11 backfill reused each
 * centre's id as its organization's, so it is not assumed to be a uuid — the
 * lookup decides.
 */
const organizationId = z.string().trim().min(1, "organizationNotFound").max(64, "organizationNotFound");

/** `Organization.maxBranches` as typed (F1) — `lib/db/platform.ts` re-checks it. */
const maxBranches = z.coerce
  .number({ error: "invalidLimit" })
  .int("invalidLimit")
  .min(1, "invalidLimit")
  .max(MAX_BRANCH_LIMIT, "invalidLimit");

/** An unticked checkbox is absent from FormData. */
const tick = z
  .string()
  .optional()
  .transform((value) => value === "on" || value === "true");

/** One `copy_<key>` checkbox per copyable part of a branch's setup (F1, U5). */
const copyTicks = Object.fromEntries(BRANCH_COPY_KEYS.map((key) => [`copy_${key}`, tick])) as Record<
  `copy_${BranchCopyKey}`,
  typeof tick
>;

const branchFields = {
  locale: localeSchema,
  name: centerName,
  nameEn: optionalText(120),
  slug,
  // No logo URL (SEC-53, D-25 (b)): the logo is an uploaded file, checked by
  // its bytes and stored in the private `logos` bucket — never a URL the
  // server would fetch.
  themeColor,
};

/**
 * The admin's create form (F1, OD-12 (a)): **New organization** — the branch,
 * the organization it founds (its name defaults to the branch's when left
 * blank, its branch limit to 1) and the founding Owner's invitation — or
 * **Add to an existing organization**, which names the organization and
 * invites nobody (its Owner already resolves every branch). A post with no
 * mode is the pre-F1 form: a new organization.
 */
export const createCenterSchema = z.preprocess(
  (raw) =>
    raw && typeof raw === "object" && !("organizationMode" in raw)
      ? { ...raw, organizationMode: "new" }
      : raw,
  z.discriminatedUnion("organizationMode", [
    z.object({
      ...branchFields,
      organizationMode: z.literal("new"),
      organizationName: optionalText(120),
      organizationNameEn: optionalText(120),
      maxBranches: maxBranches.default(1),
      ownerEmail,
    }),
    z.object({
      ...branchFields,
      organizationMode: z.literal("existing"),
      organizationId,
      // U5: "Copy setup from <branch>" moved here from the Owner's retired
      // Settings → Branches. Empty = copy nothing; the data layer checks the
      // source belongs to the organization.
      copyFromCenterId: z
        .string()
        .trim()
        .max(64, "sourceNotFound")
        .optional()
        .transform((value) => (value && value.length > 0 ? value : null)),
      ...copyTicks,
    }),
  ]),
);

/** The ticked copy keys of a parsed "existing organization" post, in catalogue order. */
export function copyKeysFrom(value: Partial<Record<`copy_${BranchCopyKey}`, boolean>>): BranchCopyKey[] {
  return BRANCH_COPY_KEYS.filter((key) => value[`copy_${key}`]);
}

/** F1 — the platform admin's branch-limit editor on `/admin/organizations/[id]`. */
export const organizationBranchLimitSchema = z.object({
  locale: localeSchema,
  id: organizationId,
  maxBranches,
});

/** M19 — the five-state lifecycle replacing `Center.active` (docs/00 §5.1). */
const centerLifecycleState = z.enum(["ONBOARDING", "ACTIVE", "GRACE", "SUSPENDED", "ARCHIVED"], {
  error: "invalidLifecycleState",
});

/** BUG4: a reason KayEdu types. Whether one is needed is the writer's call (`lifecycleMoveNeedsReason`). */
const adminReason = z.string().trim().max(ADMIN_REASON_MAX, "tooLong");

export const centerLifecycleTransitionSchema = z.object({
  locale: localeSchema,
  id: centerId,
  to: centerLifecycleState,
  reason: adminReason.optional().transform((value) => value || null),
});

// ── A center's Owner (BUG4, note 20) ────────────────────────────────────────
// Messages are keys under `AdminOrganizations.owner.errors`. Whether the
// current Owner's questions must be answered is the writer's call: it knows, in
// its own transaction, whether there is one (lib/db/owner-change.ts).

const emptyIsNone = (value: unknown) => (typeof value === "string" && value.trim() === "" ? undefined : value);
const optionalOf = <T extends z.ZodType>(schema: T) =>
  z.preprocess(emptyIsNone, schema.optional()).transform((value) => value ?? null);

export const ownerChangeSchema = z.object({
  locale: localeSchema,
  id: organizationId,
  email: ownerEmail,
  currentOwnerUserId: optionalOf(z.string().trim().max(64, "pickOwner")),
  outcome: optionalOf(z.enum(OWNER_CHANGE_OUTCOMES, { error: "pickOutcome" })),
  role: optionalOf(z.enum(OWNER_CHANGE_ROLES, { error: "pickRole" })),
  centerIds: z.array(z.string().trim().min(1).max(64)).max(MAX_BRANCH_LIMIT, "pickBranch").default([]),
  reason: adminReason.min(1, "reasonRequired"),
  // The tick under "what happens": pressed on purpose, checked here too.
  confirm: z.literal("on", { error: "confirmRequired" }),
});

export const ownerChangeIdSchema = z.object({
  locale: localeSchema,
  id: organizationId,
  ownerChangeId: z.string().uuid("changeGone"),
});

// ── The global catalog (R8) ─────────────────────────────────────────────────
// Shape checks only. The rules that decide whether a catalog write is allowed
// (both names present and 1..80, no duplicate within a parent, the parent
// exists, the share is a sane piastre amount) live in `lib/db/catalog-admin.ts`
// — that is the authority, so a direct call and a form post cannot disagree —
// and come back as `AdminCatalog.errors` keys.

const catalogKind = z.enum(["EDUCATION_SYSTEM", "GRADE", "SUBJECT"], { error: "notFound" });
const catalogEntryId = z.string().trim().min(1, "notFound").max(64, "notFound");

/** A name field as typed; emptiness and length are the authority's call, so it can name which language. */
const catalogNameField = z.string().default("");

/** The default centre cut, typed in EGP and parsed once (CLAUDE.md rule 2 — stored as piastres). */
const catalogShareEgp = z
  .string()
  .trim()
  .default("")
  .transform((value) => (value === "" ? 0 : parseEgpToPiastres(value, MAX_PRICE_PIASTRES)))
  .refine((value): value is number => value !== null, "invalidAmount");

/** Y18 — a year-end part: "" (the "none" option) is null; whether the pair is a real day is the authority's call. */
const catalogYearEndPart = z
  .string()
  .trim()
  .default("")
  .refine((value) => value === "" || /^[0-9]{1,2}$/.test(value), "invalidYearEnd")
  .transform((value) => (value === "" ? null : Number(value)));

const catalogEntryFields = {
  locale: localeSchema,
  kind: catalogKind,
  nameAr: catalogNameField,
  nameEn: catalogNameField,
  defaultFixedCenterShare: catalogShareEgp,
  /** Y18 — an education system's school-year end (month 1–12, day 1–31; both empty = none). */
  yearEndMonth: catalogYearEndPart,
  yearEndDay: catalogYearEndPart,
};

export const catalogEntryCreateSchema = z.object(catalogEntryFields);

export const catalogEntryUpdateSchema = z.object({ ...catalogEntryFields, id: catalogEntryId });

export const catalogEntryToggleSchema = z.object({
  locale: localeSchema,
  kind: catalogKind,
  id: catalogEntryId,
  active: z.enum(["true", "false"], { error: "notFound" }).transform((value) => value === "true"),
});

/** Y7 — the grade order's up / down control on /admin/catalog. */
export const catalogGradeMoveSchema = z.object({
  locale: localeSchema,
  id: catalogEntryId,
  direction: z.enum(["up", "down"], { error: "notFound" }),
});

export const catalogEntryDeleteSchema = z.object({
  locale: localeSchema,
  kind: catalogKind,
  id: catalogEntryId,
});

/** BUG4 (note 18) — KayEdu's answer to a branch's catalog request; whether a message is needed is `lib/db/catalog-requests.ts`'s call. */
export const catalogRequestAnswerSchema = z.object({
  locale: localeSchema,
  requestId: catalogEntryId,
  answer: z.enum(["ADDED", "CHANGES_ASKED", "REJECTED"], { error: "notFound" }),
  message: z.string().trim().default(""),
});

/**
 * M19, U6 — the platform admin's override of a branch's two data-visibility
 * windows (docs/01 §7), under the same caps a branch's own settings get.
 */
export const centerVisibilityWindowSchema = z.object({
  locale: localeSchema,
  id: centerId,
  centerDataVisibilityDays: visibilityWindowField(DEFAULT_CENTER_VISIBILITY_DAYS, MAX_CENTER_VISIBILITY_DAYS),
  teacherDataVisibilityDays: visibilityWindowField(DEFAULT_TEACHER_VISIBILITY_DAYS, MAX_TEACHER_VISIBILITY_DAYS),
});

// ── Branch management by a platform admin (U5) ─────────────────────────────
// Shape checks only. Whether a pause, delete or restore is allowed (range,
// one live pause, the only branch, a live session, open settlements, the
// restore window, the limit) is `lib/db/branch-admin.ts`'s call.

/** A branch id from an admin form — opaque, like an organization's (the seeded branches predate uuids). */
const branchId = z.string().trim().min(1, "notFound").max(64, "notFound");

/**
 * Y5 (D-Y05): the branch's "Allow teacher assistants" switch, a platform-admin
 * setting since it left Settings → General. An unchecked switch is absent
 * from FormData, which means off.
 */
export const branchAssistantsSettingSchema = z.object({
  locale: localeSchema,
  id: branchId,
  allowTeacherAssistants: z
    .string()
    .optional()
    .transform((value) => value === "on" || value === "true"),
});

/** Edit a branch: names and theme colour — never the slug or the timezone. */
export const branchEditSchema = z.object({
  locale: localeSchema,
  id: branchId,
  name: centerName,
  nameEn: optionalText(120),
  themeColor,
});

/** Pause a branch: `intent` is "preview" (nothing written) or "confirm". */
export const branchPauseSchema = z.object({
  locale: localeSchema,
  id: branchId,
  intent: z.enum(["preview", "confirm"], { error: "notFound" }),
  startDate: dateKeyField,
  endDate: dateKeyField,
  reason: optionalText(BRANCH_PAUSE_REASON_MAX),
});

export const branchPauseEndSchema = z.object({
  locale: localeSchema,
  id: branchId,
  pauseId: z.string().trim().min(1, "notFound").max(64, "notFound"),
});

/** Delete a branch: the admin types its name; the data layer compares it. */
export const branchDeleteSchema = z.object({
  locale: localeSchema,
  id: branchId,
  confirmName: z.string().trim().min(1, "nameMismatch").max(200, "nameMismatch"),
});

export const branchRestoreSchema = z.object({
  locale: localeSchema,
  id: branchId,
});

// ── W6 (D-W35): premium. Messages are keys under `AdminPremium.errors`. ──────

const premiumUserId = z.string().trim().min(1, "accountNotFound").max(64, "accountNotFound");

/** An end day: a real date, today or later, no later than `premiumLatestEndDay` (Cairo) — `premiumEndDayError`, the writer's own rule. */
const premiumEndDay = dateKeyField.superRefine((value, ctx) => {
  const error = premiumEndDayError(value, new Date());
  if (error) ctx.addIssue({ code: "custom", message: error });
});

/** The lookup box: one exact email, trimmed and lower-cased by `findPremiumAccountByEmail`. */
export const premiumLookupSchema = z.object({
  locale: localeSchema,
  email: z.string({ error: "emailRequired" }).trim().min(1, "emailRequired").max(254, "emailRequired"),
});

/**
 * Grant and Extend. `startDay` (AA2) is optional: left out, a grant starts
 * today and an extension keeps the stored start. The rule beside the end day is
 * `premiumStartDayError`, the writer's own.
 */
export const premiumGrantSchema = z
  .object({
    locale: localeSchema,
    userId: premiumUserId,
    startDay: z
      .string()
      .trim()
      .max(10, "invalidStartDate")
      .optional()
      .transform((value) => value || undefined),
    endDay: premiumEndDay,
    // BUG6: "Yearly plan" — a tick box, so absent means no.
    yearly: z
      .literal("on")
      .optional()
      .catch(undefined)
      .transform((value) => value === "on"),
  })
  .superRefine((value, ctx) => {
    const error = value.startDay ? premiumStartDayError(value.startDay, value.endDay) : null;
    if (error) ctx.addIssue({ code: "custom", path: ["startDay"], message: error });
  });

export const premiumRevokeSchema = z.object({
  locale: localeSchema,
  userId: premiumUserId,
});

// ── Y19 (D-Y19): Users, ban and account support ─────────────────────────────

const userIdField = z.string().trim().min(1, "accountNotFound").max(64, "accountNotFound");

/** The Users list's URL state — anything unknown is dropped, never an error. */
export const adminUserListParamsSchema = z.object({
  q: z.string().trim().max(100).optional().catch(undefined),
  kind: z.enum(USER_KINDS).optional().catch(undefined),
  banned: z.enum(BAN_FILTERS).optional().catch(undefined),
  premium: z.enum(PREMIUM_FILTERS).optional().catch(undefined),
  from: dateKeyField.optional().catch(undefined),
  to: dateKeyField.optional().catch(undefined),
});

export const banUserSchema = z.object({
  locale: localeSchema,
  userId: userIdField,
  reason: z.string({ error: "reasonRequired" }).trim().min(1, "reasonRequired").max(BAN_REASON_MAX, "reasonTooLong"),
});

/** "Release this number" (GO2): the account, and why — as long as a ban's reason, but only KayEdu reads it. */
export const releasePhoneSchema = banUserSchema.extend({
  reason: z.string({ error: "releaseReasonRequired" }).trim().min(1, "releaseReasonRequired").max(BAN_REASON_MAX, "reasonTooLong"),
});

/** Unban, sign out everywhere and the temporary password: the account alone. */
/** FIX2: "Stop all codes" (`yes`) and "Send codes again" (`no`). */
export const pauseCodesSchema = z.object({ locale: localeSchema, paused: z.enum(["yes", "no"]) });

export const adminUserTargetSchema = z.object({
  locale: localeSchema,
  userId: userIdField,
});

export const adminUserProfileSchema = z.object({
  locale: localeSchema,
  userId: userIdField,
  ...personNameFields,
  // Normalized through lib/phone.ts — the one normalizer (rule 10).
  contactPhone: optionalPhone,
  preferredLocale: localeSchema,
});

const optionalCatalogEntry = z
  .string()
  .trim()
  .max(64, "notFound")
  .optional()
  .transform((value) => (value && value.length > 0 ? value : null));

/** AA4: the account's grade and its education system — either may be empty. */
export const adminUserGradeSchema = z.object({
  locale: localeSchema,
  userId: userIdField,
  gradeId: optionalCatalogEntry,
  educationSystemId: optionalCatalogEntry,
});

// ── Support mode (Y20, D-Y20) ───────────────────────────────────────────────

/** "Open as support" on /admin/centers/[id]: the branch and a required reason. */
/** AA10 (T37): Exit from a workspace view — back to the teacher's user page. */
export const workspaceViewExitSchema = z.object({
  locale: localeSchema,
  teacherId: z.string().trim().min(1).max(64),
});

export const supportStartSchema = z.object({
  locale: localeSchema,
  id: centerId,
  reason: z
    .string({ error: "reasonRequired" })
    .trim()
    .min(1, "reasonRequired")
    .max(SUPPORT_REASON_MAX, "reasonTooLong"),
});

/**
 * The audit pages' own filters (/admin/audit, /admin/centers/[id]/audit) — a
 * bad value reads as unset. Z10 (D-Z10 item 1) added `category`; the person
 * and the date-and-time range are the trail's shared params
 * (lib/validation/audit.ts — `?admin=`, Y20's name for the person, still reads).
 */
export const platformAuditParamsSchema = z.object({
  branch: z.string().trim().min(1).max(64).optional().catch(undefined),
  action: z
    .string()
    .trim()
    .max(80)
    .regex(/^[A-Za-z0-9._-]*$/)
    .optional()
    .catch(undefined)
    .transform((value) => (value && value.length > 0 ? value : undefined)),
  category: z
    .enum(AUDIT_CATEGORIES.filter((category) => category !== "all") as [AuditCategory, ...AuditCategory[]])
    .optional()
    .catch(undefined),
});
