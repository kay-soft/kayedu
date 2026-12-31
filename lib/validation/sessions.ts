import { z } from "zod";

// Relative imports on purpose, matching lib/validation/classes.ts and
// lib/validation/people.ts: this module and everything it pulls in stay
// resolvable outside the Next.js runtime, so `npm run check:payments` can
// exercise the real schemas the same way `check:classes` exercises
// classGroupSchema.
import { localeSchema } from "./auth.ts";
import { normalizeEmail } from "../identity.ts";
import { optionalPhone } from "./phone-schema.ts";
import { mutationIdField } from "./mutation-id.ts";
import { personNameFields } from "./person-name.ts";
import { dateFilterSchema } from "./date-filter.ts";
import { MAX_PRICE_PIASTRES, centerCutError, parseEgpToPiastres } from "../money.ts";
import {
  confirmConflictsField,
  extraRoomIdsField,
  type SlotConflictState,
  confirmJoiningField,
} from "./room-set.ts";
import { dateOnlyField } from "./class-period.ts";
import { payoutMethodField } from "./paid-with.ts";
import { entryAnswerField, gradeDecisionField, joinAsField, moveClassIdsField, samePersonFields } from "./staff-add.ts";
import type { SamePerson } from "./people.ts";
import type { EntryQuestion } from "../required-entry.ts";
import type { GradeChanged, GradeWarning } from "../grade-warning.ts";
import type { JoiningNumbers, JoiningReport } from "../joining-options.ts";
import { SESSION_KINDS, type OptionalSessionKind } from "../session-kinds.ts";

/**
 * Session, attendance, payment and Reception Desk schemas (M5). Every Server
 * Action parses its input through one of these before touching the database
 * (docs/02 §7).
 *
 * Messages are **i18n keys** under `Sessions.errors`, never user-facing copy.
 */

const recordId = z.string().trim().min(1, "notFound").max(64, "notFound");

const optionalRef = z
  .string()
  .trim()
  .max(64, "notFound")
  .optional()
  .transform((value) => (value && value.length > 0 ? value : null));


const optionalEmail = z
  .string()
  .trim()
  .max(254, "tooLong")
  .optional()
  .transform((value) => normalizeEmail(value))
  .refine(
    (value) => value === null || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value),
    "invalidEmail",
  );

const base = { locale: localeSchema };

/** Exactly three statuses (R1): present, late, absent. */
export const attendanceStatus = z.enum(["PRESENT", "LATE", "ABSENT"], {
  error: "invalidStatus",
});

/**
 * A check-in never carries a status (R2): the server decides PRESENT/LATE
 * from the clock (`lib/scheduling.ts`'s `checkInStatus`), so a client-sent
 * status — any value at all — is refused rather than silently ignored.
 */
const noClientStatus = z.never({ error: "invalidStatus" }).optional();

/**
 * A centre-configured method's id (R1). Shape only — whether it names an
 * *active* method of *this* centre is decided inside `recordPayment`'s
 * transaction, never here.
 */
const paymentMethodId = z.string().trim().min(1, "invalidMethod").max(64, "invalidMethod");

// ── Today's Sessions dashboard filters (M18: the shared date filter) ───────

/**
 * A filter dropdown's "All" option submits an **empty string**, not nothing —
 * so an optional enum has to read `""` as "no filter" rather than as an
 * invalid value. Without this the whole filter object failed to parse the
 * moment Status sat on "All" (its default), and the page's `safeParse`
 * fallback then discarded *every* filter alongside it — including a date
 * range the user had just picked, which is what made the Sessions tab snap
 * back to today.
 */
const optionalSessionStatus = z
  .preprocess(
    (value) => (value === "" ? undefined : value),
    z.enum(["SCHEDULED", "LIVE", "COMPLETED", "CANCELLED"]).optional(),
  )
  .transform((value) => value ?? null);


export const sessionListFilterSchema = dateFilterSchema.extend({
  teacherId: optionalRef,
  subjectId: optionalRef,
  gradeId: optionalRef,
  educationSystemId: optionalRef,
  classGroupId: optionalRef,
  status: optionalSessionStatus,
});

// ── Attendance (check in / correct) ─────────────────────────────────────────

/**
 * A correction of an already-marked row, while the session is live (R2).
 * `confirmVoid` must be "true" when the change voids the student's payment
 * (PRESENT/LATE → ABSENT on a paid student) — the roster's confirmation
 * dialog sets it, so a void never happens unannounced — and then **a reason is
 * required** (SEC-2b, D-13; the server re-checks it against the payment
 * actually found, and the data layer once more under the row lock). For a
 * change that voids nothing the reason stays optional.
 */
export const setAttendanceSchema = z
  .object({
    ...base,
    sessionId: recordId,
    studentProfileId: recordId,
    status: attendanceStatus,
    reason: z
      .string()
      .trim()
      .max(200, "tooLong")
      .optional()
      .transform((value) => (value && value.length > 0 ? value : null)),
    confirmVoid: z
      .string()
      .optional()
      .transform((value) => value === "true"),
  })
  .superRefine((value, ctx) => {
    if (value.confirmVoid && !value.reason) {
      ctx.addIssue({ code: "custom", path: ["reason"], message: "reasonRequired" });
    }
  });

// ── Add student to a session's roster ───────────────────────────────────────

/**
 * A brand-new student, added directly as a drop-in (spec §4.1 item 7). Kept
 * intentionally slim — name, contact, grade and education system (BUG3: they
 * start as the session's) — because this is a fast add at the point of
 * attendance; parent details are filled in later from the student's own profile (`lib/db/identity.ts` seeds/edits them exactly
 * like the Students screen does).
 */
export const addNewAttendeeSchema = z.object({
  ...base,
  sessionId: recordId,
  ...personNameFields,
  email: optionalEmail,
  phone: optionalPhone,
  gradeId: optionalRef,
  educationSystemId: optionalRef,
  /** BUG3 — the answer to "the grade or system differs"; absent until it was asked. */
  gradeDecision: gradeDecisionField,
  ...samePersonFields,
  status: noClientStatus,
  /** Present only after the duplicate-match panel has been confirmed. */
  linkUserId: optionalRef,
  /** Y8 — "This session only" (default) or "Enrol in the class" (a class session only). */
  joinAs: joinAsField,
  /** D-BUG3-13 — the form's own number: sent again it adds the same student, never a second one. */
  mutationId: mutationIdField,
});

// ── Payment ──────────────────────────────────────────────────────────────

export const recordPaymentSchema = z.object({
  ...base,
  sessionAttendeeId: recordId,
  paymentMethodId,
});

export const voidPaymentSchema = z.object({
  ...base,
  paymentId: recordId,
  reason: z.string().trim().min(1, "required").max(200, "tooLong"),
});

// ── Refund (M14, spec §4.1 item 12) ─────────────────────────────────────────
// Same shape as voidPaymentSchema on purpose: a refund and a void are both
// "which payment, why" — the mechanism they trigger differs (CLAUDE.md rule
// 7). BUG1: a refund also says how the money was given back, which is not
// always how it was paid.

export const refundPaymentSchema = z.object({
  ...base,
  paymentId: recordId,
  paymentMethodId: payoutMethodField,
  reason: z.string().trim().min(1, "required").max(200, "tooLong"),
});

// ── Session lifecycle: cancel / reschedule (M10) ────────────────────────────

export const cancelSessionSchema = z.object({
  ...base,
  sessionId: recordId,
});

/** "End session" (R2) — closes the session for good. */
export const endSessionSchema = z.object({
  ...base,
  sessionId: recordId,
});

// SEC-50: a strict "YYYY-MM-DD" that is a real calendar day — the shared
// `dateOnlyField` — never `Date.parse` + a slice, which turned "March 5 2026"
// into "March 5 20" and let malformed dates through to throw later.
const sessionDate = dateOnlyField;

const sessionTime = z
  .string()
  .trim()
  .refine((value) => /^([01]\d|2[0-3]):([0-5]\d)$/.test(value), "invalidTime");

/**
 * A session's primary room (R3). Absent → `undefined` (reschedule: keep the
 * original's room set); empty → `null` (no room).
 */
const sessionRoomId = z
  .string()
  .trim()
  .max(64, "notFound")
  .optional()
  .transform((value) => (value === undefined ? undefined : value.length > 0 ? value : null));

export const rescheduleSessionSchema = z
  .object({
    ...base,
    sessionId: recordId,
    date: sessionDate,
    startTime: sessionTime,
    endTime: sessionTime,
    roomId: sessionRoomId,
    extraRoomIds: extraRoomIdsField,
    confirmConflicts: confirmConflictsField,
  })
  .refine((value) => value.startTime < value.endTime, {
    path: ["endTime"],
    message: "invalidTimeRange",
  });

/** A session's own room set (R3) — this session only, never its class. */
export const sessionRoomsSchema = z.object({
  ...base,
  sessionId: recordId,
  roomId: sessionRoomId.transform((value) => value ?? null),
  extraRoomIds: extraRoomIdsField,
  confirmConflicts: confirmConflictsField,
});

/** BUG2 (note 3) — how students book a revision, changed after it was made. */
export const revisionBookingSchema = z.object({
  ...base,
  sessionId: recordId,
  bookingMode: z.enum(["OFF", "INSTANT", "APPROVAL"], { error: "invalidBookingMode" }),
  confirmJoining: confirmJoiningField,
});

// ── New session: an extra session on a class, or a one-time one (R5) ──────

/** A manual session needs a primary room in both modes (R3 room set). */
const requiredSessionRoom = z.string().trim().min(1, "roomRequired").max(64, "notFound");

const checkbox = z
  .string()
  .optional()
  .transform((value) => value === "on" || value === "true");

const newSessionSlotFields = {
  ...base,
  teacherId: z.string().trim().min(1, "teacherRequired").max(64, "notFound"),
  roomId: requiredSessionRoom,
  extraRoomIds: extraRoomIdsField,
  // Shape only: "today or later in the centre's timezone" needs the centre's
  // clock and is decided by the data layer (lib/db/class-sessions.ts), so a
  // direct call is refused exactly like the form.
  date: sessionDate,
  /** AA5 (D-AA5-2) — posted only while the form shows "This session is in the past". */
  backdate: checkbox,
  startTime: sessionTime,
  endTime: sessionTime,
  confirmConflicts: confirmConflictsField,
};

const timeOrder = <T extends { startTime: string; endTime: string }>(value: T) =>
  value.startTime < value.endTime;

/** A revision's seat limit: blank = none, else a whole number 1–10000. */
const optionalSeats = (message: string) =>
  z
    .string()
    .trim()
    .max(8, message)
    .optional()
    .transform((value, ctx) => {
      if (!value) return null;
      const seats = Number(value);
      if (!Number.isInteger(seats) || seats < 1 || seats > 10000) {
        ctx.addIssue({ code: "custom", message });
        return z.NEVER;
      }
      return seats;
    });

/**
 * Which kind of session (BUG7, D-BUG7-1): Regular, Revision or Exam, only one.
 * A post that names none is Regular. A revision and an exam (Y16, D-Y16) have
 * their own seat limit (blank = the room set) and booking mode (Instant by
 * default); on a Regular session nothing else here is used.
 */
export const sessionKindField = z.enum(SESSION_KINDS, { error: "invalidSessionKind" }).default("REGULAR");

const revisionFields = {
  sessionKind: sessionKindField,
  /** A page opened before BUG7 ticks "This is a revision" instead: still a revision, never a silent Regular. */
  revision: z.string().optional(),
  seatLimit: optionalSeats("invalidSeatLimit"),
  bookingMode: z.enum(["OFF", "INSTANT", "APPROVAL"], { error: "invalidBookingMode" }).default("INSTANT"),
};

export type RevisionInput = {
  kind: OptionalSessionKind;
  seatLimit: number | null;
  bookingMode: "OFF" | "INSTANT" | "APPROVAL";
};

function revisionFrom(value: {
  sessionKind: (typeof SESSION_KINDS)[number];
  revision?: string;
  seatLimit: number | null;
  bookingMode: RevisionInput["bookingMode"];
}): RevisionInput | undefined {
  const kind = value.sessionKind === "REGULAR" && value.revision === "on" ? "REVISION" : value.sessionKind;
  if (kind === "REGULAR") return undefined;
  return { kind, seatLimit: value.seatLimit, bookingMode: value.bookingMode };
}

/**
 * "For a class" — price and cut are the class's, so neither is posted; a
 * **revision** or an **exam** on the class (Y16, BUG7) may post its own
 * `revisionPrice` (blank = the class's price; 0 only with `confirmZeroPrice`,
 * D-26) and its own cut (`revisionShareValue`; blank = the class's). A fixed cut
 * is measured against the price here only when both are its own; the data layer
 * measures it against the class's price otherwise.
 */
export const newClassSessionSchema = z
  .object({
    ...newSessionSlotFields,
    ...revisionFields,
    mode: z.literal("class"),
    classGroupId: z.string().trim().min(1, "classRequired").max(64, "notFound"),
    revisionPrice: z.string().trim().max(20, "invalidAmount").optional(),
    revisionShareType: z.enum(["FIXED", "PERCENTAGE"], { error: "invalidShareType" }).default("FIXED"),
    revisionShareValue: z.string().trim().max(20, "invalidAmount").optional(),
    confirmZeroPrice: checkbox,
  })
  .refine(timeOrder, { path: ["endTime"], message: "invalidTimeRange" })
  .transform((value, ctx) => {
    const revision = revisionFrom(value);
    let price: number | null = null;
    if (revision && value.revisionPrice) {
      price = parseEgpToPiastres(value.revisionPrice, MAX_PRICE_PIASTRES);
      if (price === null) {
        ctx.addIssue({ code: "custom", path: ["revisionPrice"], message: "invalidAmount" });
        return z.NEVER;
      }
      if (price === 0 && !value.confirmZeroPrice) {
        ctx.addIssue({ code: "custom", path: ["revisionPrice"], message: "zeroPriceNeedsConfirmation" });
        return z.NEVER;
      }
    }
    let cut: { type: "FIXED" | "PERCENTAGE"; value: number } | null = null;
    if (revision && value.revisionShareValue) {
      const type = value.revisionShareType;
      const own = shareValueFor(type, value.revisionShareValue, price ?? MAX_PRICE_PIASTRES, ctx, "revisionShareValue");
      if (own === null) return z.NEVER;
      cut = { type, value: own };
    }
    return {
      locale: value.locale,
      mode: value.mode,
      classGroupId: value.classGroupId,
      teacherId: value.teacherId,
      roomId: value.roomId,
      extraRoomIds: value.extraRoomIds,
      date: value.date,
      backdate: value.backdate,
      startTime: value.startTime,
      endTime: value.endTime,
      confirmConflicts: value.confirmConflicts,
      revision: revision ? { ...revision, price, cut } : undefined,
    };
  });

/**
 * "One-time session" — no class: its own title (≤ 80), optional catalog
 * subject/grade, price (EGP → piastres through lib/money.ts's parser, at most
 * `MAX_PRICE_PIASTRES` — D-17) and centre cut, resolved exactly like the class
 * form's (a whole percent 0–100, or a FIXED EGP amount the centre takes — never
 * above the price, D-15). A price of **0** is allowed (D-26 (b)) but only with
 * `confirmZeroPrice` — the form's "I understand this session is free" box —
 * and the session and its receipt are flagged as free.
 */
export const newOneOffSessionSchema = z
  .object({
    ...newSessionSlotFields,
    ...revisionFields,
    mode: z.literal("oneOff"),
    title: z.string().trim().min(1, "titleRequired").max(80, "tooLong"),
    // AA4 (D-AA4-4): a session with no class has no system to inherit.
    educationSystemId: z.string().trim().min(1, "systemRequired").max(64, "notFound"),
    subjectId: optionalRef,
    gradeId: optionalRef,
    price: z.string().trim().min(1, "priceRequired"),
    centerShareType: z.enum(["FIXED", "PERCENTAGE"], { error: "invalidShareType" }),
    shareValue: z.string().trim().min(1, "required"),
    confirmZeroPrice: z
      .string()
      .optional()
      .transform((value) => value === "on" || value === "true"),
  })
  .refine(timeOrder, { path: ["endTime"], message: "invalidTimeRange" })
  .transform((value, ctx) => {
    const price = parseEgpToPiastres(value.price, MAX_PRICE_PIASTRES);
    if (price === null) {
      ctx.addIssue({ code: "custom", path: ["price"], message: "invalidAmount" });
      return z.NEVER;
    }
    if (price === 0 && !value.confirmZeroPrice) {
      ctx.addIssue({ code: "custom", path: ["price"], message: "zeroPriceNeedsConfirmation" });
      return z.NEVER;
    }
    const centerShareValue = shareValueFor(value.centerShareType, value.shareValue, price, ctx);
    if (centerShareValue === null) return z.NEVER;
    return {
      locale: value.locale,
      mode: value.mode,
      title: value.title,
      educationSystemId: value.educationSystemId,
      subjectId: value.subjectId,
      gradeId: value.gradeId,
      teacherId: value.teacherId,
      roomId: value.roomId,
      extraRoomIds: value.extraRoomIds,
      date: value.date,
      backdate: value.backdate,
      startTime: value.startTime,
      endTime: value.endTime,
      price,
      centerShareType: value.centerShareType,
      centerShareValue,
      confirmConflicts: value.confirmConflicts,
      revision: revisionFrom(value),
    };
  });

/** Delete a pristine, future manual or one-time session (R5). */
export const deleteSessionSchema = z.object({
  ...base,
  sessionId: recordId,
});

// ── Change hours / Overtime (AA6, T17, T21) ────────────────────────────────

/**
 * "Same session, new hours" — the dialog of the session page and the desk.
 * - `date` is the date the dialog shows: another one is not a change of hours,
 *   so it is only compared with the session's (`isReschedule`), never written.
 * - The two cut fields are posted only when the person changed them, so saving
 *   new hours never turns a class's cut into this session's own.
 * - `paymentsChoice` — what happens to the payments already on it; `void`
 *   needs a reason (the data layer asks again, under its lock).
 * The two-hour rule, the length and "live: only the end" need the session and
 * the clock, so the data layer decides them (`lib/session-hours.ts`).
 */
export const sessionHoursSchema = z
  .object({
    ...base,
    sessionId: recordId,
    date: z.string().trim().max(10, "invalidDate").optional(),
    startTime: sessionTime,
    endTime: sessionTime,
    centerShareType: z.enum(["FIXED", "PERCENTAGE"], { error: "invalidShareType" }).optional(),
    shareValue: z.string().trim().max(20, "invalidAmount").optional(),
    paymentsChoice: z.enum(["keep", "void"]).default("keep"),
    reason: z
      .string()
      .trim()
      .max(200, "tooLong")
      .optional()
      .transform((value) => (value && value.length > 0 ? value : null)),
    confirmConflicts: confirmConflictsField,
  })
  .refine(timeOrder, { path: ["endTime"], message: "invalidTimeRange" })
  .refine((value) => value.paymentsChoice !== "void" || value.reason !== null, {
    path: ["reason"],
    message: "reasonRequired",
  })
  .transform((value, ctx) => {
    const { centerShareType: type, shareValue, ...rest } = value;
    if (type === undefined || shareValue === undefined) return { ...rest, cut: null };
    // Its price is the data layer's to compare (D-15); here the shape alone.
    const parsed =
      type === "PERCENTAGE"
        ? /^\d{1,3}$/.test(shareValue) && Number(shareValue) <= 100
          ? Number(shareValue)
          : null
        : parseEgpToPiastres(shareValue, MAX_PRICE_PIASTRES);
    if (parsed === null) {
      ctx.addIssue({
        code: "custom",
        path: ["shareValue"],
        message: type === "PERCENTAGE" ? "invalidPercent" : "invalidAmount",
      });
      return z.NEVER;
    }
    return { ...rest, cut: { type, value: parsed } };
  });

/**
 * AA6 (T17) — someone whose payment keeps a session from being moved, for the
 * dialog to name. `rowId` is their row on the session's page: the student, or
 * the fast name (ADD8).
 */
export type PaidStudent = { rowId: string; name: string; amount: number };

/**
 * The centre-cut field of a one-time session, against its price — the one cut
 * rule (`lib/money.ts`'s `centerCutError`, D-15). Null after adding the issue.
 */
function shareValueFor(
  shareType: "FIXED" | "PERCENTAGE",
  raw: string,
  price: number,
  ctx: z.RefinementCtx,
  field = "shareValue",
): number | null {
  const value = shareType === "PERCENTAGE" ? Number(raw) : parseEgpToPiastres(raw, MAX_PRICE_PIASTRES);
  const error = value === null ? "invalidAmount" : centerCutError(price, shareType, value);
  if (error || value === null) {
    ctx.addIssue({ code: "custom", path: [field], message: error ?? "invalidAmount" });
    return null;
  }
  return value;
}

// ── Reception Desk (attendance + payment in one submit) ────────────────────

export const receptionCheckInSchema = z.object({
  ...base,
  sessionId: recordId,
  studentProfileId: recordId,
  /** Decided server-side from the clock (R2) — a client-sent status is refused. */
  status: noClientStatus,
  /**
   * AA5 (D-AA5-4) — "Arrived late", on a session added after its date: the
   * clock cannot tell there, so everyone is Present unless this says so. The
   * data layer ignores it on every other session.
   */
  arrivedLate: checkbox,
  /** D-BUG3-13 — the desk has just registered this student: only words a refusal, it allows nothing. */
  justRegistered: checkbox,
  /** No method = check in without recording a payment (spec §5 "No debt"). */
  paymentMethodId: optionalRef,
  /** Y8 — "This session only" (default) or "Enrol in the class". Ignored for an enrolled student. */
  joinAs: joinAsField,
  /** Y8 — the answer to the grade warning, once staff have seen it. */
  gradeDecision: gradeDecisionField,
  moveClassIds: moveClassIdsField,
  /** ADD5 — "Let in anyway" or "Not let in", once the question has been seen. */
  entryAnswer: entryAnswerField,
});

/**
 * Y8 — adding a student who isn't enrolled to a **future** session from the
 * session page: "This session only" is a staff-made CONFIRMED booking; "Enrol
 * in the class" is the enrolment alone. No money either way.
 */
export const futureSessionAddSchema = z.object({
  ...base,
  sessionId: recordId,
  studentProfileId: recordId,
  joinAs: joinAsField,
  gradeDecision: gradeDecisionField,
  moveClassIds: moveClassIdsField,
});

// ── Action state ────────────────────────────────────────────────────────────

/**
 * A person who already exists, surfaced before anything is linked — the same
 * shape `lib/db/identity.ts`'s `describeMatch` returns for the Students
 * screen (spec §5, never a silent merge).
 */
export type SessionMatchCandidate = {
  userId: string;
  /** Null when known only outside this organisation (SEC-11 / D-08 (b)). */
  name: string | null;
  email: string | null;
  phone: string | null;
  matchedOn: ("email" | "phone")[];
  existingHere: "student" | "teacher" | "staff" | null;
  existingProfileId?: string;
  linkable: boolean;
};

export type SessionActionState = SlotConflictState & {
  error?: string;
  fieldErrors?: Record<string, string>;
  status?:
    | "created"
    | "saved"
    | "deleted"
    | "matchFound"
    // ADD7 — "Is it the same person?" (`samePerson`).
    | "samePerson"
    | "voided"
    | "refunded"
    | "cancelled"
    | "rescheduled"
    // AA6 — the session's hours (and its cut) changed in place.
    | "hoursChanged"
    | "roomsUpdated"
    | "closed"
    // BUG2 (note 3) — a revision's own online booking changed.
    | "bookingChanged"
    // Y11 (D-Y11) — the session-wide discount was set / cleared.
    | "discountSet"
    | "discountCleared"
    // ADD5 — at the door: not let in. No attendance and no payment.
    | "notLetIn"
    // AA14 (U4) — approving changed the teacher's request: it went back to them, nothing is created or moved yet.
    | "offered";
  /** With `offered`: until when the teacher can answer, formatted. */
  offerDeadline?: string;
  match?: SessionMatchCandidate;
  /** ADD7 (D-ADD7-14) — the number as it was typed, and the students here it is written for. */
  samePerson?: { phone: string; people: SamePerson[] };
  /** ADD7 (D-ADD7-15) — a private student was enrolled with another teacher: the center may ask for a number of its own. */
  askNumber?: { studentProfileId: string; name: string };
  /** AA6 — the students an error is about, joined for the page's language ("discountExceedsShare"). */
  errorNames?: string;
  /** AA6 — with `hasPayments`: who has paid, to void or refund first. */
  paidStudents?: PaidStudent[];
  /** BUG2 (note 3) — with `joiningNeedsConfirmation`/`joiningNotAllowed`: the waiting requests the change would answer. */
  joining?: JoiningNumbers;
  /** BUG2 — what the change did to them. */
  joined?: JoiningReport;
  /** The replacement session a reschedule created (M15) — for a link to it. */
  newSessionId?: string;
  /** Reception check-in (R7): the status the server stored — decided from the clock (R2), never client-sent. */
  attendanceStatus?: "PRESENT" | "LATE" | "ABSENT";
  /** Reception check-in (R7): the roster row already existed, so no new attendance was written. */
  alreadyCheckedIn?: boolean;
  /** Y8 — a formatted date for `error` ("sessionFull": the first full session). */
  errorDate?: string;
  /** Y8 — what the add did: checked in (as before), enrolled (and checked in), or booked one session. */
  added?: "checkedIn" | "enrolled" | "enrolledCheckedIn" | "booked";
  /** D-BUG3-13 — with `error`: this form's student IS registered, only the place was refused. */
  registeredOnly?: { studentProfileId: string };
  /** Y8 — the grade warning step (error "gradeMismatch", or a refused change: "gradeHasClasses"). */
  gradeWarning?: GradeWarning;
  /** ADD5 — what was required and not done (error "requiredNotDone"): titles only. */
  entryWarning?: EntryQuestion;
  /** Y8 — this branch's grade was changed on the way: ask the student to update their account grade. */
  gradeChanged?: GradeChanged;
  /** Y14 (D-Y14) — workbooks sold with this check-in or payment, on its transaction. */
  workbooksSold?: { title: string; quantity: number; codes?: string[] }[];
  /** Y14 — ticked workbooks that had run out: nothing was sold for them; the rest was recorded. */
  workbooksOutOfStock?: { title: string; onHand: number }[];
};

export const IDLE_SESSION_STATE: SessionActionState = {};
