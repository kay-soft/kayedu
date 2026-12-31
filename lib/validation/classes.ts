import { z } from "zod";

// Relative imports on purpose: this module and everything it pulls in stay
// resolvable outside the Next.js runtime, so `npm run check:classes` can
// exercise the real schemas (same reasoning as ./settings.ts and ./people.ts).
import { localeSchema } from "./auth.ts";
import { MAX_PRICE_PIASTRES, centerCutError, parseEgpToPiastres } from "../money.ts";
import { isValidTime, weeklySlotsError, type WeeklySlotRow } from "../scheduling.ts";
import {
  confirmConflictsField,
  confirmJoiningField,
  extraRoomIdsField,
  type SlotConflictState,
} from "./room-set.ts";
import { dateOnlyField, withPeriodRule } from "./class-period.ts";
import { MAX_CLASS_STUDENTS } from "../rooms.ts";
import type { MatchCandidate } from "./people.ts";
import { gradeDecisionField, moveClassIdsField } from "./staff-add.ts";
import type { GradeChanged, GradeWarning } from "../grade-warning.ts";
import type { JoiningNumbers, JoiningReport } from "../joining-options.ts";
import type { HolidayAddPreview, HolidayRemovalPreview } from "../db/holidays.ts";

/**
 * Class, schedule, enrollment and holiday schemas (M4). Every Server Action
 * parses its input through one of these before touching the database
 * (docs/02 §7).
 *
 * Messages are **i18n keys** under `Classes.errors`, never user-facing copy.
 */

const recordId = z.string().trim().min(1, "notFound").max(64, "notFound");

const optionalRef = z
  .string()
  .trim()
  .max(64, "notFound")
  .optional()
  .transform((value) => (value && value.length > 0 ? value : null));

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, "tooLong")
    .optional()
    .transform((value) => (value && value.length > 0 ? value : null));

const checkbox = z
  .string()
  .optional()
  .transform((value) => value === "on" || value === "true");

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

/** A price in EGP → piastres, at most `MAX_PRICE_PIASTRES` (D-17). */
const moneyEgp = z
  .string()
  .trim()
  .default("0")
  .transform((value) => (value === "" ? 0 : parseEgpToPiastres(value, MAX_PRICE_PIASTRES)))
  .refine((value): value is number => value !== null, "invalidAmount");

export const MAX_LATE_THRESHOLD_MINUTES = 240;

/**
 * F6 — single-session attendance online: Off / Instant / Needs approval.
 * Y6 (D-Y06): a new class that posts nothing takes **Instant** (the column's
 * default too); an edit that posts nothing keeps the stored value.
 */
const bookingModeEnum = z.enum(["OFF", "INSTANT", "APPROVAL"], { error: "invalidBookingMode" });
const sessionBookingMode = bookingModeEnum.default("INSTANT");

/**
 * Y6 (D-Y06) — "Maximum students" when the class accepts more than its room
 * holds: blank (not posted while the switch is off) or a whole number from 0
 * (no limit) to `MAX_CLASS_STUDENTS`. "At least the room set's capacity" is
 * the engine's check (`lib/rooms.ts`'s `classSeatSettingsError`) — only the
 * server knows the rooms' capacities.
 */
const maxStudents = z
  .string()
  .trim()
  .optional()
  .transform((value) => (value ? Number(value) : null))
  .refine(
    (value) => value === null || (Number.isInteger(value) && value >= 0 && value <= MAX_CLASS_STUDENTS),
    "invalidMaxStudents",
  );

/** Switch on ⇒ a maximum is required; switch off ⇒ none is stored. */
function withSeatRule(
  value: { overCapacityEnabled: boolean; maxStudents: number | null },
  ctx: z.RefinementCtx,
): void {
  if (value.overCapacityEnabled && value.maxStudents === null) {
    ctx.addIssue({ code: "custom", path: ["maxStudents"], message: "required" });
  }
}

/**
 * R3: every new or edited class must have a primary room — its seat limit
 * is the room set's capacity, so a class without one would be silently
 * uncapped. Existing rows with no room stay valid until next edited.
 */
const requiredRoom = z.string().trim().min(1, "roomRequired").max(64, "notFound");

const base = { locale: localeSchema };

// ── Class group ─────────────────────────────────────────────────────────────

/**
 * `shareValue` means a percent or an EGP amount depending on `shareType` —
 * resolved in the transform exactly like `generalSettingsSchema` in
 * settings.ts, so the two "center cut" forms behave identically.
 */
const classGroupFields = {
  teacherId: recordId,
  subjectId: optionalRef,
  gradeId: optionalRef,
  // AA4 (D-AA4-4): the same grade and subject in two systems are two classes.
  educationSystemId: z.string().trim().min(1, "systemRequired").max(64, "notFound"),
  roomId: requiredRoom,
  extraRoomIds: extraRoomIdsField,
  price: moneyEgp,
  centerShareType: z.enum(["FIXED", "PERCENTAGE"], { error: "invalidShareType" }),
  shareValue: z.string().trim().min(1, "required"),
  lateThresholdMinutes: wholeNumber(MAX_LATE_THRESHOLD_MINUTES),
  acceptsNewStudents: checkbox,
  requiresConfirmation: checkbox,
  sessionBookingMode,
  overCapacityEnabled: checkbox,
  maxStudents,
  // R4 — the class's period, required on every new and edited class. A term
  // preset only fills these two. AA5: its id comes with them, for grouping —
  // stored only while the dates are the term's (`classTermLink`); a form that
  // posts none leaves the class's link to the data layer.
  startDate: dateOnlyField,
  endDate: dateOnlyField,
  termId: z
    .string()
    .trim()
    .max(64, "notFound")
    .optional()
    .transform((value) => (value === undefined ? undefined : value || null)),
  confirmConflicts: confirmConflictsField,
};

/**
 * The cut against the class's own price — the one rule (`lib/money.ts`'s
 * `centerCutError`, SEC-2b D-15): a whole percent 0–100, or a FIXED amount
 * no greater than the price. The same rule runs on every edit, so lowering a
 * price below the class's FIXED cut is refused (`fixedAbovePrice`).
 */
function resolveShareValue(
  value: { centerShareType: "FIXED" | "PERCENTAGE"; shareValue: string; price: number },
  ctx: z.RefinementCtx,
): number | typeof z.NEVER {
  const parsed =
    value.centerShareType === "PERCENTAGE"
      ? Number(value.shareValue)
      : parseEgpToPiastres(value.shareValue, MAX_PRICE_PIASTRES);
  const error = parsed === null ? "invalidAmount" : centerCutError(value.price, value.centerShareType, parsed);
  if (error || parsed === null) {
    ctx.addIssue({ code: "custom", path: ["shareValue"], message: error ?? "invalidAmount" });
    return z.NEVER;
  }
  return parsed;
}

export const classGroupSchema = z
  .object({ ...base, ...classGroupFields })
  .superRefine(withPeriodRule)
  .superRefine(withSeatRule)
  .transform((value, ctx) => {
    const centerShareValue = resolveShareValue(value, ctx);
    if (centerShareValue === z.NEVER) return z.NEVER;
    return {
      locale: value.locale,
      teacherId: value.teacherId,
      subjectId: value.subjectId,
      gradeId: value.gradeId,
      educationSystemId: value.educationSystemId,
      roomId: value.roomId,
      extraRoomIds: value.extraRoomIds,
      price: value.price,
      centerShareType: value.centerShareType,
      centerShareValue,
      lateThresholdMinutes: value.lateThresholdMinutes,
      acceptsNewStudents: value.acceptsNewStudents,
      requiresConfirmation: value.requiresConfirmation,
      sessionBookingMode: value.sessionBookingMode,
      overCapacityEnabled: value.overCapacityEnabled,
      maxStudents: value.overCapacityEnabled ? value.maxStudents : null,
      startDate: value.startDate,
      endDate: value.endDate,
      termId: value.termId,
      confirmConflicts: value.confirmConflicts,
    };
  });

export const classGroupUpdateSchema = z
  .object({
    ...base,
    ...classGroupFields,
    sessionBookingMode: bookingModeEnum.optional(),
    confirmJoining: confirmJoiningField,
    id: recordId,
  })
  .superRefine(withPeriodRule)
  .superRefine(withSeatRule)
  .transform((value, ctx) => {
    const centerShareValue = resolveShareValue(value, ctx);
    if (centerShareValue === z.NEVER) return z.NEVER;
    return {
      locale: value.locale,
      id: value.id,
      teacherId: value.teacherId,
      subjectId: value.subjectId,
      gradeId: value.gradeId,
      educationSystemId: value.educationSystemId,
      roomId: value.roomId,
      extraRoomIds: value.extraRoomIds,
      price: value.price,
      centerShareType: value.centerShareType,
      centerShareValue,
      lateThresholdMinutes: value.lateThresholdMinutes,
      acceptsNewStudents: value.acceptsNewStudents,
      requiresConfirmation: value.requiresConfirmation,
      sessionBookingMode: value.sessionBookingMode,
      overCapacityEnabled: value.overCapacityEnabled,
      maxStudents: value.overCapacityEnabled ? value.maxStudents : null,
      startDate: value.startDate,
      endDate: value.endDate,
      termId: value.termId,
      confirmConflicts: value.confirmConflicts,
      confirmJoining: value.confirmJoining,
    };
  });

// ── Weekly rows of a new class (R6) ─────────────────────────────────────────

/** More than this many weekly rows is a typo, not a timetable. */
export const MAX_WEEKLY_SLOT_ROWS = 14;

/**
 * The class dialog's weekly rows, posted as one JSON field (`slots`). A new
 * class needs at least one; rows on the same weekday must not overlap
 * (`lib/scheduling.ts`'s `weeklySlotsError`, the one rule). The issue is
 * attached to the `slots` field with an i18n key under `Classes.errors`.
 */
export const classSlotsSchema = z
  .string()
  .trim()
  .default("[]")
  .transform((raw, ctx): WeeklySlotRow[] => {
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw === "" ? "[]" : raw);
    } catch {
      ctx.addIssue({ code: "custom", message: "invalidTime" });
      return z.NEVER;
    }
    const rows = z
      .array(
        z.object({
          dayOfWeek: z.number(),
          startTime: z.string(),
          endTime: z.string(),
        }),
      )
      .max(MAX_WEEKLY_SLOT_ROWS, "tooManySlots")
      .safeParse(parsed);
    if (!rows.success) {
      ctx.addIssue({
        code: "custom",
        message: rows.error.issues[0]?.message === "tooManySlots" ? "tooManySlots" : "invalidTime",
      });
      return z.NEVER;
    }
    const problem = weeklySlotsError(rows.data, { required: true });
    if (problem) {
      ctx.addIssue({ code: "custom", message: problem.error });
      return z.NEVER;
    }
    return rows.data;
  });

export const classRecordSchema = z.object({ ...base, id: recordId });

export const classActiveSchema = z.object({
  ...base,
  id: recordId,
  active: checkbox,
  /** Reactivating regenerates the period's sessions — same contract (R4). */
  confirmConflicts: confirmConflictsField,
});

// ── Class schedule (the Schedule Builder, docs/04 §9) ──────────────────────

const dayOfWeek = z
  .string()
  .trim()
  .transform((value) => Number(value))
  .refine((value) => Number.isInteger(value) && value >= 0 && value <= 6, "invalidDay");

const timeValue = z
  .string()
  .trim()
  .refine((value) => isValidTime(value), "invalidTime");

const scheduleFields = {
  classGroupId: recordId,
  dayOfWeek,
  startTime: timeValue,
  endTime: timeValue,
};

/**
 * The R3 "I understand, create anyway" flag for a slot write, parsed beside
 * the slot itself rather than inside it — the parsed slot is exactly the
 * `ClassSchedule` row, so nothing outside its columns belongs in it.
 */
export const slotConfirmationSchema = z.object({
  confirmConflicts: confirmConflictsField,
});

export const classScheduleSchema = z
  .object({ ...base, ...scheduleFields })
  .refine((value) => value.startTime < value.endTime, {
    path: ["endTime"],
    message: "invalidTimeRange",
  });

export const classScheduleUpdateSchema = z
  .object({ ...base, ...scheduleFields, id: recordId })
  .refine((value) => value.startTime < value.endTime, {
    path: ["endTime"],
    message: "invalidTimeRange",
  });

export const classScheduleDeleteSchema = z.object({
  ...base,
  id: recordId,
  confirmConflicts: confirmConflictsField,
});

// ── Enrollment (add / remove / block a student to/from a class) ───────────

export const enrollmentCreateSchema = z.object({
  ...base,
  classGroupId: recordId,
  studentProfileId: recordId,
  /** Y8 — the answer to the grade warning, once staff have seen it. */
  gradeDecision: gradeDecisionField,
  moveClassIds: moveClassIdsField,
  /** Y8 — where the Enrol was pressed (the audit row's `source`). */
  source: z.enum(["class", "student"]).default("class"),
});

export const enrollmentActionSchema = z.object({
  ...base,
  enrollmentId: recordId,
});

export const classBlockCreateSchema = z.object({
  ...base,
  classGroupId: recordId,
  studentProfileId: recordId,
  reason: optionalText(200),
});

// ── Holiday calendar ────────────────────────────────────────────────────────

// SEC-50: a strict "YYYY-MM-DD" calendar day (the shared `dateOnlyField`).
const holidayDate = dateOnlyField;

export const holidaySchema = z.object({
  ...base,
  date: holidayDate,
  name: optionalText(120),
});

/**
 * Y6 (D-Y06) — removing a holiday: `restore` puts back the sessions it
 * cancelled ("Restore"), `keep` leaves them cancelled ("Keep cancelled").
 * `confirmConflicts` is the R3 "I understand" for a restore that clashes.
 */
export const holidayDeleteSchema = z.object({
  ...base,
  id: recordId,
  mode: z.enum(["restore", "keep"]).default("keep"),
  confirmConflicts: confirmConflictsField,
});

/** What the holiday dialog's actions answer (Y6). Errors are keys under `Classes.holidays.errors`. */
export type HolidayAddPreviewState = {
  error?: string;
  fieldErrors?: Record<string, string>;
  preview?: HolidayAddPreview;
};

export type HolidayAddState = {
  error?: string;
  fieldErrors?: Record<string, string>;
  added?: { cancelled: number; kept: number; bookings: number };
};

export type HolidayRemovalPreviewState = {
  error?: string;
  preview?: Extract<HolidayRemovalPreview, { ok: true }>;
};

export type HolidayRemoveState = SlotConflictState & {
  error?: string;
  removed?: { restored: number; keptConflicts: number; keptOther: number };
};

// ── List filters (classes dashboard) ────────────────────────────────────────

export const classListFilterSchema = z.object({
  teacherId: optionalRef,
  subjectId: optionalRef,
  gradeId: optionalRef,
  educationSystemId: optionalRef,
});

// ── Action state ────────────────────────────────────────────────────────────

/**
 * What the class/schedule/enrollment actions return. `error` and the values
 * in `fieldErrors` are i18n keys under `Classes.errors`, not copy.
 * `conflicts` (R3, print-ready `SlotConflictInfo`) is populated whenever a
 * save found a teacher/room double-booking anywhere in the class's period:
 * with `error` `conflictsNeedConfirmation` (WARN, not yet confirmed —
 * nothing saved), `scheduleConflict` (DENY — refused), or alongside a
 * success status when the person confirmed it.
 *
 * `sessions` (R4) is what the class-sessions engine did to the class's
 * future sessions — created, removed, moved to the new teacher/rooms, and
 * how many were kept because they carry records or custom changes.
 * `blockers` names why a class cannot be deleted.
 */
export type ClassActionState = SlotConflictState & {
  error?: string;
  /** ICU values for `error` (e.g. how many classes still use a room). */
  errorValues?: Record<string, number>;
  /** F6 — a formatted date for `error` ("sessionFull": the first full session). */
  errorDate?: string;
  fieldErrors?: Record<string, string>;
  /** `offered` — AA14 (U4): approving changed the teacher's request, so it went back to them; nothing is created yet. */
  status?: "created" | "saved" | "deleted" | "matchFound" | "offered";
  /** With `offered`: until when the teacher can answer, formatted. */
  offerDeadline?: string;
  /** Y8 — the grade warning step before an enrolment (error "gradeMismatch" / "gradeHasClasses"). */
  gradeWarning?: GradeWarning;
  /** Y8 — this branch's grade was changed on the way: ask the student to update their account grade. */
  gradeChanged?: GradeChanged;
  /** ADD7 (D-ADD7-15) — a private student was enrolled with another teacher: the center may ask for a number of its own. */
  askNumber?: { studentProfileId: string; name: string };
  /** R6 — field errors of the new teacher's own fields (keys under `People.errors`). */
  teacherFieldErrors?: Record<string, string>;
  sessions?: {
    created: number;
    deleted: number;
    updated: number;
    kept: number;
    cancelled?: number;
    /** SYS — open sessions without payments that took a class's new price. */
    repriced?: number;
    /** SYS — sessions that kept their price (a payment, or a cut above the new price). */
    priceKept?: number;
  };
  blockers?: Record<string, number>;
  /** BUG2 (note 3) — with `joiningNeedsConfirmation`/`joiningNotAllowed`: the waiting requests a joining option would answer. */
  joining?: JoiningNumbers;
  /** BUG2 — what the save did to them. */
  joined?: JoiningReport;
  /**
   * R6 — which half of "create a class with a new teacher" refused. `error`
   * is then the *reason*, and the UI says "The teacher could not be created:
   * …" or "The class could not be created: …".
   */
  part?: "teacher" | "class";
  /** R6 — the person the new teacher's phone/email already belongs to. */
  match?: MatchCandidate;
};

export const IDLE_CLASS_STATE: ClassActionState = {};
