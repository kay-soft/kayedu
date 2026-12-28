import { z } from "zod";
import type { OwnOverlapState } from "./own-schedule.ts";

// Relative imports on purpose, matching lib/validation/sessions.ts and
// lib/validation/classes.ts: this module stays resolvable outside the
// Next.js runtime.
import { localeSchema } from "./auth.ts";
import { classPeriodError, dayMarker, isValidTime } from "../scheduling.ts";
import { MAX_PRICE_PIASTRES, parseEgpToPiastres } from "../money.ts";
import { SESSION_KINDS } from "../session-kinds.ts";
import type { ClassRequestDetails, ScheduleRequest, SessionRequestDetails } from "../teacher-requests.ts";
import { dateKeyField } from "./class-period.ts";
import type { DayHours } from "../branch-hours.ts";
import { MAX_WEEKLY_SLOT_ROWS, classSlotsSchema } from "./classes.ts";
import { optionalPhone } from "./phone-schema.ts";

/**
 * Teacher portal schemas (M7). Every Server Action under
 * `app/[locale]/(teacher)/teacher/**\/actions.ts` parses its input through
 * one of these before touching the database (docs/02 §7).
 *
 * A teacher-scoped action never trusts a client-sent `teacherId`/`userId` for
 * "which teacher is this" — that always comes from `ctx.user.id` in the
 * action itself, never from the form. These schemas deliberately carry no
 * such field.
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

const base = { locale: localeSchema };

/**
 * U7: the branch a teacher write is for — the row's own branch, or a form's
 * Branch select. Untrusted: the action re-resolves it through the actor's own
 * relations (`teacherBranchContext`) and re-finds the row there.
 */
const branchRef = { centerId: recordId };

// ── Sessions: the list's tabs (Z9), description edit ────────────────────────

/**
 * Z9 (D-Z09 item 1): the teacher's Sessions page opens on their sessions with
 * nothing to set — Today, then **Next 30 days** (key `upcoming`: the next
 * `TEACHER_UPCOMING_DAYS` days, today excluded), then Past (newest first, under the U6 history
 * preference). The tab is in the URL (`?tab=`); an unknown value reads as
 * Today rather than failing the page. The old date, range, status, grade and
 * student-search filters are gone from this page.
 */
export const TEACHER_SESSION_TABS = ["today", "upcoming", "past"] as const;
export type TeacherSessionTab = (typeof TEACHER_SESSION_TABS)[number];

/**
 * Tomorrow through today + 30, each branch's own "today" (R7b). AA2 (T30): a
 * rolling 30 days, never the end of the calendar month — it was 14.
 */
export const TEACHER_UPCOMING_DAYS = 30;

export const teacherSessionTabSchema = z.object({
  tab: z.enum(TEACHER_SESSION_TABS).catch("today").default("today"),
});

/** AA10 (T32): the Sessions Place filter's "every workspace" value — never an id (ids are uuids). */
export const ALL_WORKSPACES_PLACE = "workspaces";

/**
 * Session-description edit (spec §4.2 item 2). No teacher edit-deadline
 * setting exists yet (docs/00 §5 "Attendance" M5 note) — flagged as a gap,
 * not enforced here, exactly like M5 left it for center staff.
 */
export const teacherSessionDescriptionSchema = z.object({
  ...base,
  ...branchRef,
  sessionId: recordId,
  description: optionalText(500),
});

// ── Students: block / unblock ───────────────────────────────────────────────

export const teacherBlockStudentSchema = z.object({
  ...base,
  ...branchRef,
  studentProfileId: recordId,
  reason: optionalText(200),
});

export const teacherUnblockStudentSchema = z.object({
  ...base,
  ...branchRef,
  blockId: recordId,
});

// ── Requests: a class or a session, from any teacher (Y9, D-Y09) ────────────
// R3: no capacity — a class's seats come from the room set the centre picks
// when it approves (a request never chooses a room set or a centre cut). A
// stale form still posting `capacity` parses; zod drops the key.
//
// Y9: a request carries everything a teacher can propose from the New class
// dialog (`lib/teacher-requests.ts`). The schema still accepts a pre-Y9 post —
// one `dayOfWeek`/`startTime`/`endTime` and nothing else — as a single
// weekly row with the rest empty.

const timeValue = z
  .string()
  .trim()
  .refine((value) => isValidTime(value), "invalidTime");

export const MAX_REQUEST_LATE_THRESHOLD_MINUTES = 240;

/** A proposed price per session in EGP → piastres; blank = none (refused below where one is required). */
const proposedPrice = z
  .string()
  .trim()
  .optional()
  .transform((value, ctx) => {
    if (!value) return null;
    const piastres = parseEgpToPiastres(value, MAX_PRICE_PIASTRES);
    if (piastres === null) {
      ctx.addIssue({ code: "custom", message: "invalidAmount" });
      return z.NEVER;
    }
    return piastres;
  });

/**
 * AA4 (T55, D-AA4-13) — a new class and a one-time session name a price above
 * 0; and (D-AA4-4) the education system, which decides the branch's cut.
 */
function requirePriceAndSystem(
  value: { proposedPrice: number | null; educationSystemId: string | null },
  ctx: z.RefinementCtx,
): void {
  if (value.proposedPrice === null || value.proposedPrice <= 0) {
    ctx.addIssue({ code: "custom", path: ["proposedPrice"], message: "priceRequired" });
  }
  if (!value.educationSystemId) {
    ctx.addIssue({ code: "custom", path: ["educationSystemId"], message: "systemRequired" });
  }
}

/** The live cut preview beside the price (`requestTermsAction`) — the price as typed so far. */
export const requestTermsSchema = z.object({
  centerId: recordId,
  educationSystemId: recordId,
  price: z.string().trim().max(20),
  teacherId: recordId.optional(),
});

/** AA14 (U3) — the room a teacher would like, and the rooms joined to it (ids, comma-separated in one field). */
const MAX_WISHED_ROOMS = 10;
const roomIds = z
  .string()
  .trim()
  .max(700, "notFound")
  .optional()
  .transform((value) => (value ? value.split(",") : []))
  .refine((ids) => ids.length < MAX_WISHED_ROOMS && ids.every((id) => id.length > 0 && id.length <= 64), "notFound");
const roomWish = { preferredRoomId: optionalRef, preferredExtraRoomIds: roomIds };

const looseTime = z.string().max(5).refine((value) => value === "" || isValidTime(value), "invalidTime");
const looseDate = z.string().max(10).regex(/^(\d{4}-\d{2}-\d{2})?$/);

/** The live "what is free" read behind the Room field (`roomAvailabilityAction`) — the form as filled in so far. */
export const roomAvailabilitySchema = z.object({
  centerId: recordId,
  teacherId: recordId.optional(),
  rooms: z.array(recordId).max(MAX_WISHED_ROOMS),
  request: z
    .discriminatedUnion("kind", [
      z.object({
        kind: z.literal("session"),
        date: looseDate,
        startTime: looseTime,
        endTime: looseTime,
        ownSessionId: recordId.nullish(),
      }),
      z.object({
        kind: z.literal("class"),
        slots: z
          .array(z.object({ dayOfWeek: z.number().int().min(0).max(6), startTime: looseTime, endTime: looseTime }))
          .max(MAX_WEEKLY_SLOT_ROWS),
        startDate: looseDate,
        endDate: looseDate,
      }),
    ])
    .nullable(),
});

/** "YYYY-MM-DD" or blank (null). */
const optionalDateKey = z.preprocess(
  (value) => (value === undefined || (typeof value === "string" && value.trim() === "") ? null : value),
  dateKeyField.nullable(),
);

const optionalBookingMode = z.preprocess(
  (value) => (value === "" ? undefined : value),
  z.enum(["OFF", "INSTANT", "APPROVAL"], { error: "invalidBookingMode" }).optional(),
);

const optionalYesNo = z.preprocess(
  (value) => (value === "" ? undefined : value),
  z.enum(["true", "false"]).optional(),
);

/** A pre-Y9 class-request post (one row on the form itself) becomes one weekly row. */
function legacyWeeklyRow(input: unknown): unknown {
  if (!input || typeof input !== "object") return input;
  const raw = input as Record<string, unknown>;
  if (raw.slots !== undefined || raw.dayOfWeek === undefined) return raw;
  return {
    ...raw,
    slots: JSON.stringify([
      { dayOfWeek: Number(raw.dayOfWeek), startTime: String(raw.startTime ?? ""), endTime: String(raw.endTime ?? "") },
    ]),
  };
}

export const classRequestSchema = z.preprocess(
  legacyWeeklyRow,
  z
    .object({
      ...base,
      ...branchRef,
      educationSystemId: optionalRef,
      subjectId: optionalRef,
      gradeId: optionalRef,
      slots: classSlotsSchema,
      startDate: optionalDateKey,
      endDate: optionalDateKey,
      proposedPrice,
      lateThresholdMinutes: wholeNumber(MAX_REQUEST_LATE_THRESHOLD_MINUTES),
      requiresConfirmation: optionalYesNo,
      sessionBookingMode: optionalBookingMode,
      ...roomWish,
      note: optionalText(300),
      // A non-member's phone (Y9): normalised, shown to staff, never an identity key.
      contactPhone: optionalPhone,
    })
    .superRefine(requirePriceAndSystem)
    .superRefine((value, ctx) => {
      // A period is optional, but never half of one; when given, the one rule.
      if (value.startDate && !value.endDate) ctx.addIssue({ code: "custom", path: ["endDate"], message: "required" });
      if (!value.startDate && value.endDate) ctx.addIssue({ code: "custom", path: ["startDate"], message: "required" });
      if (value.startDate && value.endDate) {
        const error = classPeriodError(dayMarker(value.startDate), dayMarker(value.endDate));
        if (error) ctx.addIssue({ code: "custom", path: ["endDate"], message: error });
      }
    })
    .transform((value) => ({
      locale: value.locale,
      centerId: value.centerId,
      details: {
        educationSystemId: value.educationSystemId,
        subjectId: value.subjectId,
        gradeId: value.gradeId,
        slots: value.slots,
        startDate: value.startDate,
        endDate: value.endDate,
        proposedPrice: value.proposedPrice,
        lateThresholdMinutes: value.lateThresholdMinutes,
        requiresConfirmation: value.requiresConfirmation === undefined ? null : value.requiresConfirmation === "true",
        sessionBookingMode: value.sessionBookingMode ?? null,
        preferredRoomId: value.preferredRoomId,
        preferredExtraRoomIds: value.preferredRoomId ? value.preferredExtraRoomIds : [],
        note: value.note,
        contactPhone: value.contactPhone,
      } satisfies ClassRequestDetails,
    })),
);

// SEC-50: a strict "YYYY-MM-DD" calendar day, stored as that key — a
// malformed one used to be sliced into the payload and break every approve.
const sessionDate = dateKeyField;

/**
 * A session request (Y9): an extra session on one of the teacher's own
 * classes (`mode = "class"`, members only — the action checks the class) or a
 * one-time session with its own title, catalog pick and proposed price
 * (`mode = "oneOff"`). Either may name a preferred room. A pre-Y9 post (no
 * `mode`) is a class session.
 */
export const sessionRequestSchema = z
  .object({
    ...base,
    ...branchRef,
    mode: z.preprocess((value) => (value === "" ? undefined : value), z.enum(["class", "oneOff"]).default("class")),
    classGroupId: optionalRef,
    title: optionalText(80),
    subjectId: optionalRef,
    gradeId: optionalRef,
    educationSystemId: optionalRef,
    proposedPrice,
    date: sessionDate,
    startTime: timeValue,
    endTime: timeValue,
    ...roomWish,
    note: optionalText(300),
    contactPhone: optionalPhone,
    // Y16 (D-Y16), BUG7: Regular, Revision or Exam — the branch sets its seats, booking and cut.
    sessionKind: z.enum(SESSION_KINDS, { error: "invalid" }).default("REGULAR"),
    /** A page opened before BUG7 ticks this instead: still a revision. */
    revision: z.string().optional(),
  })
  .transform((value) =>
    value.sessionKind === "REGULAR" && value.revision === "on" ? { ...value, sessionKind: "REVISION" as const } : value,
  )
  .refine((value) => value.startTime < value.endTime, {
    path: ["endTime"],
    message: "invalidTimeRange",
  })
  .superRefine((value, ctx) => {
    if (value.mode === "class" && !value.classGroupId) {
      ctx.addIssue({ code: "custom", path: ["classGroupId"], message: "required" });
    }
    if (value.mode === "oneOff") {
      if (!value.title) ctx.addIssue({ code: "custom", path: ["title"], message: "required" });
      requirePriceAndSystem(value, ctx);
    }
    // BUG7: a price for a revision or an exam on a class is optional, never 0.
    if (value.mode === "class" && value.sessionKind !== "REGULAR" && value.proposedPrice === 0) {
      ctx.addIssue({ code: "custom", path: ["proposedPrice"], message: "invalidAmount" });
    }
  })
  .transform((value) => {
    const oneOff = value.mode === "oneOff";
    return {
      locale: value.locale,
      centerId: value.centerId,
      mode: value.mode,
      details: {
        classGroupId: oneOff ? null : value.classGroupId,
        title: oneOff ? value.title : null,
        subjectId: oneOff ? value.subjectId : null,
        gradeId: oneOff ? value.gradeId : null,
        educationSystemId: oneOff ? value.educationSystemId : null,
        // An extra session is at its class's price: never proposed, whatever is posted — a revision or an exam may be.
        proposedPrice: oneOff || value.sessionKind !== "REGULAR" ? value.proposedPrice : null,
        date: value.date,
        startTime: value.startTime,
        endTime: value.endTime,
        preferredRoomId: value.preferredRoomId,
        preferredExtraRoomIds: value.preferredRoomId ? value.preferredExtraRoomIds : [],
        note: value.note,
        contactPhone: value.contactPhone,
        kind: value.sessionKind,
      } satisfies SessionRequestDetails,
    };
  });

/** Which form a teach-here post came from (the directory sends both kinds, Y9). */
export const requestKindSchema = z.object({ kind: z.enum(["class", "session"]).default("class") });

/** A teacher's decision on one of their own requests or bookings (U7: names its branch). */
export const teacherApprovalIdSchema = z.object({
  ...base,
  ...branchRef,
  id: recordId,
});

// ── Schedule requests (Y10, D-Y10) ──────────────────────────────────────────

/** A reason the teacher gives: required for a cancellation or an end, optional for a move. */
const requiredReason = z.string().trim().min(1, "required").max(300, "tooLong");

/**
 * One of the three schedule requests, by `kind`. The target (a session or a
 * class) is re-found at the posted branch with the actor's own teacher id —
 * the posted ids are never trusted (`lib/db/schedule-requests.ts`).
 */
export const scheduleRequestSchema = z
  .discriminatedUnion("kind", [
    z.object({
      ...base,
      ...branchRef,
      kind: z.literal("reschedule"),
      sessionId: recordId,
      date: dateKeyField,
      startTime: timeValue,
      endTime: timeValue,
      ...roomWish,
      reason: optionalText(300),
    }),
    z.object({ ...base, ...branchRef, kind: z.literal("cancel"), sessionId: recordId, reason: requiredReason }),
    z.object({ ...base, ...branchRef, kind: z.literal("endClass"), classGroupId: recordId, lastDate: dateKeyField, reason: requiredReason }),
  ])
  .superRefine((value, ctx) => {
    if (value.kind === "reschedule" && !(value.startTime < value.endTime)) {
      ctx.addIssue({ code: "custom", path: ["endTime"], message: "invalidTimeRange" });
    }
  })
  .transform((value): { locale: string; centerId: string; request: ScheduleRequest } => {
    if (value.kind === "reschedule") {
      return {
        locale: value.locale,
        centerId: value.centerId,
        request: {
          type: "RESCHEDULE_SESSION",
          details: {
            sessionId: value.sessionId,
            date: value.date,
            startTime: value.startTime,
            endTime: value.endTime,
            preferredRoomId: value.preferredRoomId,
            preferredExtraRoomIds: value.preferredRoomId ? value.preferredExtraRoomIds : [],
            reason: value.reason,
          },
        },
      };
    }
    if (value.kind === "cancel") {
      return {
        locale: value.locale,
        centerId: value.centerId,
        request: { type: "CANCEL_SESSION", details: { sessionId: value.sessionId, reason: value.reason } },
      };
    }
    return {
      locale: value.locale,
      centerId: value.centerId,
      request: { type: "END_CLASS", details: { classGroupId: value.classGroupId, lastDate: value.lastDate, reason: value.reason } },
    };
  });

/** AA14 (U4): the teacher's answer to a request the branch changed. */
export const requestOfferSchema = z.object({ ...base, ...branchRef, id: recordId });

/** Withdraw one of the teacher's own PENDING requests (Y10): its branch and id. */
export const withdrawRequestSchema = z.object({ ...base, ...branchRef, id: recordId });

// ── Action state ────────────────────────────────────────────────────────────

export type TeacherActionState = OwnOverlapState & {
  error?: string;
  fieldErrors?: Record<string, string>;
  status?: "created" | "saved" | "deleted" | "withdrawn" | "accepted" | "declined";
  /** AA14 (U2), with `error: "outsideBranchHours"`: the day asked for that falls outside, and its hours — the message names them. */
  branchHours?: { day: string } & DayHours;
};

/** A request refused for its room or the branch's opening hours (`requestPlaceRefusal`), as a form shows it. */
export function placeRefusalState(
  refusal: { error: "roomNotFound" } | { error: "outsideBranchHours"; day: string; hours: DayHours },
): TeacherActionState {
  return refusal.error === "roomNotFound"
    ? { fieldErrors: { preferredRoomId: "notFound" } }
    : { error: refusal.error, branchHours: { day: refusal.day, ...refusal.hours } };
}

export const IDLE_TEACHER_STATE: TeacherActionState = {};

/**
 * Y16 (D-Y16) — the teacher's public profile (Profile page): shown or hidden,
 * a bio up to 300 characters (blank = none) and the branch photo to show
 * ("" = the most recently set one). The data layer re-checks the photo is one
 * of the teacher's own.
 */
export const teacherPublicProfileSchema = z.object({
  ...base,
  visible: z
    .string()
    .optional()
    .transform((value) => value === "on" || value === "true"),
  bio: optionalText(300),
  photoMembershipId: optionalRef,
});
