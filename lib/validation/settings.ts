import { z } from "zod";

// Relative imports on purpose: this module and everything it pulls in stay
// resolvable outside the Next.js runtime, so `npm run check:config` can
// exercise the real schemas (same reasoning as lib/db/tenant-scope.ts).
import { localeSchema, staffRoleField } from "./auth.ts";
import {
  CARD_BOUNDS,
  CARD_BRANCH_TEXT_MAX,
  CARD_FONT_FAMILY_KEYS,
  CARD_TEXT_ALIGNS,
  DEFAULT_CARD_BACKGROUND,
} from "../card-layout.ts";
import { CATALOG_NAME_MAX } from "../catalog.ts";
import { MAX_PRICE_PIASTRES, centerCutError, parseEgpToPiastres } from "../money.ts";
import { ADDRESS_MAX, MAP_URL_MAX, parseMapUrl } from "../map-url.ts";
import {
  DEFAULT_CENTER_VISIBILITY_DAYS,
  DEFAULT_TEACHER_VISIBILITY_DAYS,
  MAX_CENTER_VISIBILITY_DAYS,
  MAX_TEACHER_VISIBILITY_DAYS,
} from "../db/visibility.ts";
import { DEFAULT_TEACHER_CONFIRM_DAYS, TEACHER_CONFIRM_DAYS } from "../request-offers.ts";
import { extraRoomIdsField } from "./room-set.ts";
import { dateOnlyField, withPeriodRule } from "./class-period.ts";

/**
 * Center-configuration schemas (M2). Every Server Action parses its input
 * through one of these before touching the database (docs/02 §7).
 *
 * Messages are **i18n keys** under `Settings.errors`, never user-facing copy.
 */

/**
 * A record id from a form. Deliberately not `.uuid()`: ids are opaque to the
 * UI and the seeded main branch uses a derived id, so validating the shape
 * here would reject a legitimate row. The scoped lookup is what actually
 * decides whether an id resolves — an id from another center returns null.
 */
const recordId = z.string().trim().min(1, "notFound").max(64, "notFound");

const entityName = z.string().trim().min(1, "required").max(80, "tooLong");

/** An unchecked checkbox is absent from FormData, which means false. */
const checkbox = z
  .string()
  .optional()
  .transform((value) => value === "on" || value === "true");

/** A whole, non-negative count typed into a number input. */
const wholeNumber = (max: number) =>
  z
    .string()
    .trim()
    .default("0")
    .transform((value) => (value === "" ? 0 : Number(value)))
    .refine(
      (value) => Number.isInteger(value) && value >= 0 && value <= max,
      "invalidNumber",
    );

/** A price typed in EGP, stored as piastres (CLAUDE.md rule 2), capped (D-17). */
const moneyEgp = z
  .string()
  .trim()
  .default("0")
  .transform((value) => (value === "" ? 0 : parseEgpToPiastres(value, MAX_PRICE_PIASTRES)))
  .refine((value): value is number => value !== null, "invalidAmount");

const base = { locale: localeSchema };

// ── Master data ────────────────────────────────────────────────────────────
// Education systems/grades/subjects moved to the platform-owned global
// catalog at M13 — a centre no longer authors these rows (see the catalog
// schemas further down). Rooms are the one entity still centre-authored.

export const roomSchema = z.object({
  ...base,
  name: entityName,
  capacity: wholeNumber(10_000),
  // "Can be combined with" (R3): the full set of rooms this one should be
  // linked to after the save — links are added and removed to match. Only a
  // shape rule here; same centre, active, and in-use are decided by
  // lib/db/room-sets.ts.
  linkedRoomIds: extraRoomIdsField,
});

/** Every master-data update carries the id of the row being edited. */
export const roomUpdateSchema = roomSchema.extend({ id: recordId });

export const recordToggleSchema = z.object({
  ...base,
  id: recordId,
  active: checkbox,
});

export const recordDeleteSchema = z.object({ ...base, id: recordId });

// ── Payment methods (R1) ───────────────────────────────────────────────────
// One centre-entered name, like a room's. The "at least one active" and
// "referenced → deactivate" rules are not shape rules, so they live in
// lib/db/payment-methods.ts, not here.

export const paymentMethodSchema = z.object({ ...base, name: entityName });

/** UP1 (D-UP1-4): one step in the branch's own order. */
export const paymentMethodMoveSchema = z.object({ ...base, id: recordId, direction: z.enum(["up", "down"]) });

export const paymentMethodUpdateSchema = paymentMethodSchema.extend({ id: recordId });

// ── Terms (R4) ──────────────────────────────────────────────────────────────
// A centre's term presets: one centre-entered name plus a period. The
// case-insensitive name rule is not a shape rule, so it lives in
// lib/db/terms.ts; the period rule is the shared one a class follows.

const termFields = { ...base, name: entityName, startDate: dateOnlyField, endDate: dateOnlyField };

export const termSchema = z.object(termFields).superRefine(withPeriodRule);

export const termUpdateSchema = z
  .object({ ...termFields, id: recordId })
  .superRefine(withPeriodRule);

// ── The academic catalog (M13, R8) ──────────────────────────────────────────
// A centre picks a global catalog entry (never authors one — a platform admin
// adds entries; a centre that needs one contacts us), and may edit only its
// own display name for that pick — one optional name per language, a blank
// field reverting to the catalog's name — and, AA4: an education system's
// default price and cut, and where a subject is taught. There is no
// suggestion path. (docs/00-master-product-spec.md §5.1 "Global academic
// catalog", D-AA4-6, D-AA4-10.)

export const catalogEntryKindSchema = z.enum(["EDUCATION_SYSTEM", "GRADE", "SUBJECT"], {
  error: "notFound",
});

/** One optional per-language rename: trimmed, blank = "no override" (null), 80 characters at most. */
const catalogRename = z
  .string()
  .trim()
  .max(CATALOG_NAME_MAX, "tooLong")
  .optional()
  .transform((value) => (value && value.length > 0 ? value : null));

/**
 * AA4 (T20, D-AA4-10) — an education system's default price and cut, as typed.
 * Only meaningful for kind = EDUCATION_SYSTEM; the action ignores it otherwise.
 * A blank price (or 0) and a blank cut are "none set".
 */
const systemDefaultFields = {
  basePrice: moneyEgp,
  defaultShareType: z.enum(["FIXED", "PERCENTAGE"], { error: "invalidShareType" }).default("FIXED"),
  shareValue: z.string().trim().max(20, "invalidAmount").optional(),
};

type SystemDefaultInput = { basePrice: number; defaultShareType: "FIXED" | "PERCENTAGE"; shareValue?: string };

/**
 * The same rule a class's cut follows (`centerCutError`, lib/money.ts): a whole
 * percent 0–100, or an amount no greater than the price — when there is a price.
 */
function resolveSystemDefaults(value: SystemDefaultInput, ctx: z.RefinementCtx) {
  const basePrice = value.basePrice > 0 ? value.basePrice : null;
  if (!value.shareValue) return { basePrice, defaultShareType: null, defaultShareValue: null };
  const typed =
    value.defaultShareType === "PERCENTAGE"
      ? Number(value.shareValue)
      : parseEgpToPiastres(value.shareValue, MAX_PRICE_PIASTRES);
  const error =
    typed === null ? "invalidAmount" : centerCutError(basePrice ?? MAX_PRICE_PIASTRES, value.defaultShareType, typed);
  if (typed === null || error) {
    ctx.addIssue({ code: "custom", path: ["shareValue"], message: error ?? "invalidAmount" });
    return z.NEVER;
  }
  return { basePrice, defaultShareType: value.defaultShareType, defaultShareValue: typed };
}

/** The most entries one "Add" may carry — past any real catalog list. */
const MAX_CATALOG_PICKS = 300;

/**
 * BUG4 (note 17): several entries of one list. An id that is not even an id is
 * dropped here, so it cannot refuse the others. A pick carries nothing else: a
 * system's default price and cut are set on its row afterwards.
 */
export const catalogSelectSchema = z.object({
  ...base,
  kind: catalogEntryKindSchema,
  catalogIds: z
    .array(z.string())
    .max(MAX_CATALOG_PICKS, "pickTooMany")
    .transform((ids) => ids.filter((id) => recordId.safeParse(id).success))
    .refine((ids) => ids.length > 0, "pickOne"),
});

/** BUG4 (note 18): a missing entry asked for. Emptiness and length are `lib/db/catalog-requests.ts`'s call, so it can name the field. */
export const catalogRequestSchema = z.object({
  ...base,
  /** Set to send one again after KayEdu asked for changes. */
  requestId: recordId.optional().or(z.literal("").transform(() => undefined)),
  kind: catalogEntryKindSchema,
  nameEn: z.string().default(""),
  nameAr: z.string().default(""),
  reason: z.string().default(""),
});

export const catalogSelectionUpdateSchema = z
  .object({
    ...base,
    selectionId: recordId,
    displayNameAr: catalogRename,
    displayNameEn: catalogRename,
    ...systemDefaultFields,
  })
  .transform((value, ctx) => ({
    locale: value.locale,
    selectionId: value.selectionId,
    displayNameAr: value.displayNameAr,
    displayNameEn: value.displayNameEn,
    defaults: resolveSystemDefaults(value, ctx),
  }));

/** The most grades and systems one limit may name — far past any real catalog. */
const MAX_SCOPE_IDS = 60;

/**
 * AA4 (T11, D-AA4-6) — "Where we teach it" on a subject: `all` (everywhere, the
 * default) or `chosen` grades and/or systems — at least one, else it would say
 * "everywhere" while reading as a limit. Both lists are repeated form fields.
 */
export const subjectScopeSchema = z
  .object({
    mode: z.enum(["all", "chosen"]),
    gradeIds: z.array(recordId).max(MAX_SCOPE_IDS),
    educationSystemIds: z.array(recordId).max(MAX_SCOPE_IDS),
  })
  .transform((value, ctx) => {
    if (value.mode === "all") return { gradeIds: [], educationSystemIds: [] };
    if (value.gradeIds.length === 0 && value.educationSystemIds.length === 0) {
      ctx.addIssue({ code: "custom", path: ["scope"], message: "scopeEmpty" });
      return z.NEVER;
    }
    return { gradeIds: value.gradeIds, educationSystemIds: value.educationSystemIds };
  });

export const catalogDeselectSchema = z.object({ ...base, selectionId: recordId });

export const catalogSelectionToggleSchema = z.object({
  ...base,
  selectionId: recordId,
  active: checkbox,
});

// ── General settings (timeout, late threshold, windows, requests) ──────────
// AA4 (D-AA4-10): the branch-wide default cut left this form — it is set per
// education system in Settings → Catalog.

export const MAX_TIMEOUT_DAYS = 3650;
export const MAX_LATE_THRESHOLD = 240;
export const MAX_EDIT_DEADLINE_HOURS = 24 * 365;
/**
 * U6 — the two data-visibility windows (docs/01 §7), each 1 to its cap: 1 is
 * the floor, not 0, since a 0-day window is not a meaningful setting. The cap
 * is enforced here, server-side — the form's `max` is only a hint. A missing
 * or blank field means the field's default.
 */
export const visibilityWindowField = (fallback: number, max: number) =>
  z
    .string()
    .trim()
    .default(String(fallback))
    .transform((value) => (value === "" ? fallback : Number(value)))
    .refine((value) => Number.isInteger(value) && value >= 1 && value <= max, "invalidNumber");

export const generalSettingsSchema = z
  .object({
    ...base,
    teacherTimeoutEnabled: checkbox,
    teacherTimeoutDays: z.string().trim().optional(),
    defaultLateThreshold: wholeNumber(MAX_LATE_THRESHOLD),
    timezone: z.string().trim().min(1, "required").max(64, "tooLong"),
    // A teacher's deadline to edit their own session description, in hours
    // after the session date (M10, closing the gap flagged at M5/M7). Off by
    // default — editable any time, the M7 behavior.
    teacherEditDeadlineEnabled: checkbox,
    teacherEditDeadlineHours: z.string().trim().optional(),
    centerDataVisibilityDays: visibilityWindowField(DEFAULT_CENTER_VISIBILITY_DAYS, MAX_CENTER_VISIBILITY_DAYS),
    teacherDataVisibilityDays: visibilityWindowField(DEFAULT_TEACHER_VISIBILITY_DAYS, MAX_TEACHER_VISIBILITY_DAYS),
    // F5: whether this branch appears on the public Explore pages.
    publicListing: checkbox,
    // Y9 (D-Y09): "Any teacher can send class and session requests".
    openToTeacherRequests: checkbox,
    // AA14 (U4): how long a teacher has to confirm what the branch changed.
    teacherConfirmDays: z
      .string()
      .trim()
      .default(String(DEFAULT_TEACHER_CONFIRM_DAYS))
      .transform(Number)
      .refine((days) => (TEACHER_CONFIRM_DAYS as readonly number[]).includes(days), "invalidNumber"),
    // Y15 (D-Y15): where the branch is. Blank = not set (stored null).
    address: z.string().trim().max(ADDRESS_MAX, "addressTooLong").optional(),
    mapUrl: z.string().trim().max(MAP_URL_MAX, "tooLong").optional(),
  })
  .transform((value, ctx) => {
    // "Teacher timeout: none" is stored as null, not as 0 days.
    let teacherTimeoutDays: number | null = null;
    if (value.teacherTimeoutEnabled) {
      const days = Number(value.teacherTimeoutDays ?? "");
      if (!Number.isInteger(days) || days < 1 || days > MAX_TIMEOUT_DAYS) {
        ctx.addIssue({
          code: "custom",
          path: ["teacherTimeoutDays"],
          message: "invalidNumber",
        });
        return z.NEVER;
      }
      teacherTimeoutDays = days;
    }

    // "Teacher edit deadline: off" is stored as null, not as 0 hours.
    let teacherEditDeadlineHours: number | null = null;
    if (value.teacherEditDeadlineEnabled) {
      const hours = Number(value.teacherEditDeadlineHours ?? "");
      if (!Number.isInteger(hours) || hours < 1 || hours > MAX_EDIT_DEADLINE_HOURS) {
        ctx.addIssue({
          code: "custom",
          path: ["teacherEditDeadlineHours"],
          message: "invalidNumber",
        });
        return z.NEVER;
      }
      teacherEditDeadlineHours = hours;
    }

    // Y15: an https Google Maps link only (`lib/map-url.ts` is the one rule).
    let mapUrl: string | null = null;
    if (value.mapUrl) {
      const parsed = parseMapUrl(value.mapUrl);
      if (!parsed.ok) {
        ctx.addIssue({ code: "custom", path: ["mapUrl"], message: parsed.error });
        return z.NEVER;
      }
      mapUrl = parsed.url;
    }

    return {
      locale: value.locale,
      teacherTimeoutDays,
      defaultLateThreshold: value.defaultLateThreshold,
      timezone: value.timezone,
      teacherEditDeadlineHours,
      centerDataVisibilityDays: value.centerDataVisibilityDays,
      teacherDataVisibilityDays: value.teacherDataVisibilityDays,
      publicListing: value.publicListing,
      openToTeacherRequests: value.openToTeacherRequests,
      teacherConfirmDays: value.teacherConfirmDays,
      address: value.address ? value.address.replace(/\s+/g, " ") : null,
      mapUrl,
    };
  });

// ── ID-card customization ──────────────────────────────────────────────────

export const MAX_CARD_LAYOUT_CHARS = 20_000;

/**
 * The stored shape of `CenterSettings.cardLayout` (R9) — strict on every
 * level: unknown keys are refused, colours are `#RRGGBB` only, fonts and
 * alignments come from closed lists, sizes are bounded, and an element may only
 * carry the fields it has (`CARD_ELEMENT_FIELDS`). No CSS string is ever
 * stored. Every field is optional because "absent" means today's default — an
 * older layout stays valid, and the resolver (`lib/id-card.ts`) does the
 * defaulting. A `null` element is "removed from the card" (M18).
 */
const hexColor = z
  .string()
  .regex(/^#[0-9a-fA-F]{6}$/)
  .transform((value) => value.toLowerCase());
const position = z.number().min(CARD_BOUNDS.position.min).max(CARD_BOUNDS.position.max);
const imageWidth = z.number().min(CARD_BOUNDS.imageWidth.min).max(CARD_BOUNDS.imageWidth.max);
const textWidth = z.number().min(CARD_BOUNDS.textWidth.min).max(CARD_BOUNDS.textWidth.max);

const imageElement = z
  .strictObject({
    x: position.optional(),
    y: position.optional(),
    width: imageWidth.optional(),
  })
  .nullable();

const textElementShape = {
  x: position.optional(),
  y: position.optional(),
  width: textWidth.optional(),
  fontSize: z.number().min(CARD_BOUNDS.fontSize.min).max(CARD_BOUNDS.fontSize.max).optional(),
  weight: z.number().int().min(CARD_BOUNDS.weight.min).max(CARD_BOUNDS.weight.max).optional(),
  color: hexColor.optional(),
  align: z.enum(CARD_TEXT_ALIGNS).optional(),
  family: z.enum(CARD_FONT_FAMILY_KEYS).optional(),
};

const textElement = z.strictObject(textElementShape).nullable();

const branchNameElement = z
  .strictObject({
    ...textElementShape,
    // Blank is allowed and means "use the real name" (the resolver ignores it).
    text: z
      .string()
      .trim()
      .max(CARD_BRANCH_TEXT_MAX)
      .regex(/^[^\p{Cc}]*$/u)
      .optional(),
  })
  .nullable();

export const cardLayoutDocumentSchema = z.strictObject({
  version: z.literal(1).optional(),
  background: z.union([z.literal(DEFAULT_CARD_BACKGROUND), hexColor]).optional(),
  accent: hexColor.optional(),
  footer: hexColor.optional(),
  headerBand: z.boolean().optional(),
  elements: z
    .strictObject({
      logo: imageElement.optional(),
      centerName: branchNameElement.optional(),
      // DEPRECATED (AA9, T7): accepted so a layout saved with it still
      // validates; the resolver ignores it and the editor no longer sends it.
      photo: imageElement.optional(),
      studentName: textElement.optional(),
      grade: textElement.optional(),
      studentCode: textElement.optional(),
      qr: imageElement.optional(),
    })
    .optional(),
});

export const cardLayoutSchema = z
  .object({
    ...base,
    cardLayout: z.string().max(MAX_CARD_LAYOUT_CHARS, "tooLong"),
  })
  .transform((value, ctx) => {
    const raw = value.cardLayout.trim();
    // Empty means "no customization" — fall back to the built-in card layout.
    if (raw === "") return { locale: value.locale, cardLayout: null };

    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      ctx.addIssue({
        code: "custom",
        path: ["cardLayout"],
        message: "invalidJson",
      });
      return z.NEVER;
    }

    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
      ctx.addIssue({
        code: "custom",
        path: ["cardLayout"],
        message: "cardLayoutNotObject",
      });
      return z.NEVER;
    }

    const layout = cardLayoutDocumentSchema.safeParse(parsed);
    if (!layout.success) {
      ctx.addIssue({
        code: "custom",
        path: ["cardLayout"],
        message: "invalidCardLayout",
      });
      return z.NEVER;
    }

    return { locale: value.locale, cardLayout: layout.data as Record<string, unknown> };
  });

// ── The permission matrix (M12) ────────────────────────────────────────────

/**
 * The matrix screen submits its whole grid at once as `grant__<role>__<action>`
 * checkboxes (`permissions-form.tsx`) — a dynamic field set zod can't type as
 * a fixed object shape, so the action parses `locale` through this and reads
 * the `grant__` fields directly off the raw `FormData`. Which (role, action)
 * pairs are actually writable is decided server-side by `editableActionsFor()`
 * (`lib/auth/permissions.ts`), never trusted from the field name alone: a
 * forged extra field for a forbidden pair is silently dropped, not written.
 */
export const permissionMatrixSchema = z.object(base);

export const membershipBranchGrantSchema = z.object({
  ...base,
  membershipId: recordId,
  centerId: recordId,
});

// ── Users & roles ──────────────────────────────────────────────────────────

export const memberRoleSchema = z.object({
  ...base,
  membershipId: recordId,
  // Centre staff only (R9) — a TEACHER role is refused here by direct call.
  role: staffRoleField,
});

export const memberActiveSchema = z.object({
  ...base,
  membershipId: recordId,
  active: checkbox,
});

/** Y2 (D-Y02): Remove a deactivated staff member from Users & Roles. */
export const memberRemoveSchema = z.object({
  ...base,
  membershipId: recordId,
});
