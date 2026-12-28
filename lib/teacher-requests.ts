// Relative imports on purpose: the gates read these payloads outside the
// Next.js runtime (`check:approvals`, `check:teacher-portal`, the seed).
import type { SessionKind } from "@prisma/client";
import type { RequestOffer } from "./request-offers.ts";
import { SESSION_KINDS } from "./session-kinds.ts";
import { parseTimeToMinutes, zonedClock, type WeeklySlotRow } from "./scheduling.ts";

/**
 * Y9 (D-Y09) — what a teacher's class or session request carries, and the one
 * reader of a stored `ChangeRequest.payload`.
 *
 * A request is a **proposal**: everything a teacher can say from the New class
 * dialog — the catalog pick, the weekly rows, the period, a proposed price per
 * session, the joining options, a **wished** room (AA14) — but never a room set
 * or a centre cut that binds the branch (those are the branch's alone). The
 * branch edits all of it in the New class / New session dialog before anything
 * is created, so no value here is ever written to a class or a session without
 * a person saving it there. AA14 (U4): what the branch changed goes back to the
 * teacher to confirm (`lib/request-offers.ts`), in this same shape.
 *
 * Old payloads still read: a pre-Y9 class request is one weekly row
 * (`dayOfWeek`/`startTime`/`endTime`) with no period, price or joining; a
 * pre-R3 one may still carry `capacity` (ignored); a pre-Y9 session request
 * names its class and nothing else. Every missing field reads as null, so the
 * approval dialog opens with it empty.
 */

export const REQUEST_PAYLOAD_VERSION = 2;

/** The branch-wide "Any teacher can send class and session requests" — on when a branch has no settings row (the column's default). */
export function openToTeacherRequests(settings: { openToTeacherRequests: boolean } | null | undefined): boolean {
  return settings?.openToTeacherRequests ?? true;
}

/**
 * AA2 (T52, D-AA2-1) — may a teacher **of this branch** send it requests?
 * While the branch is open to any teacher, every one of its own may, whatever
 * their "Trusted teacher" switch holds; with that off, the switch decides.
 * The stored switch is never changed by the setting, so turning it off brings
 * each teacher's own choice back. No membership (`undefined`) is false: an
 * outsider's standing is `requestRefusal`'s.
 */
export function requestsAllowed(
  isTrustedTeacher: boolean | null | undefined,
  settings: { openToTeacherRequests: boolean } | null | undefined,
): boolean {
  if (isTrustedTeacher === null || isTrustedTeacher === undefined) return false;
  return isTrustedTeacher || openToTeacherRequests(settings);
}

/**
 * AA5 (T53, D-AA5-5) — **a teacher never asks for the past.** A session
 * request (new, or an existing one moved) names a day and a start time that
 * have not come yet in the branch's timezone; a class request starts today or
 * later. Only the branch adds a session that already happened. `day` is
 * "YYYY-MM-DD"; `startTime` null = the day alone (a class's start date).
 */
export type PastRequestRefusal = "pastDateNotAllowed";

export function pastRequestRefusal(
  when: { day: string; startTime: string | null },
  now: Date,
  timeZone: string,
): PastRequestRefusal | null {
  const clock = zonedClock(now, timeZone);
  if (when.day !== clock.dayKey) return when.day < clock.dayKey ? "pastDateNotAllowed" : null;
  if (when.startTime === null) return null;
  return parseTimeToMinutes(when.startTime) <= clock.minutes ? "pastDateNotAllowed" : null;
}

export type RequestBookingMode = "OFF" | "INSTANT" | "APPROVAL";

/** A branch's cut: whole piastres, or a percentage. */
export type RequestCut = { type: "FIXED" | "PERCENTAGE"; value: number };

/**
 * AA14 — what a request carries beside the proposal (all absent on an older
 * one): the room the teacher would like, with the rooms linked to it (a wish —
 * the branch gives the rooms), and the branch's cut they were **shown** when
 * they asked (AA4), frozen so the branch's answer is compared with what they
 * saw. `shownCut` null = the branch had none; undefined = an older request.
 */
type RequestWish = { preferredRoomId?: string | null; preferredExtraRoomIds?: string[] };
type ShownCut = { shownCut?: RequestCut | null };

export type ClassRequestDetails = {
  educationSystemId: string | null;
  subjectId: string | null;
  gradeId: string | null;
  slots: WeeklySlotRow[];
  /** "YYYY-MM-DD" or null (a pre-Y9 request, or none proposed). */
  startDate: string | null;
  endDate: string | null;
  /** Piastres per session — a proposal only, never a class's price until staff save it. */
  proposedPrice: number | null;
  lateThresholdMinutes: number | null;
  /** Enrolment needs approval (true) or is instant (false); null = not proposed. */
  requiresConfirmation: boolean | null;
  sessionBookingMode: RequestBookingMode | null;
  note: string | null;
  /** A non-member's phone, normalised (`lib/phone.ts`) — shown to staff, never an identity key. */
  contactPhone: string | null;
} & RequestWish &
  ShownCut;

export type SessionRequestDetails = {
  /** Set for an extra session on one of the teacher's classes; null = a one-time session. */
  classGroupId: string | null;
  title: string | null;
  subjectId: string | null;
  gradeId: string | null;
  /** AA4 — a one-time session's education system (null on an older request, and on an extra session: its class's). */
  educationSystemId: string | null;
  /**
   * Piastres. AA4 (T55): required on a one-time request. On one of the teacher's
   * classes it is null — the class's price — unless a revision or an exam asks
   * for its own (BUG7).
   */
  proposedPrice: number | null;
  /** "YYYY-MM-DD". */
  date: string;
  startTime: string;
  endTime: string;
  preferredRoomId: string | null;
  note: string | null;
  contactPhone: string | null;
  /**
   * Which kind of session the teacher asks for: Regular, a **revision** (Y16,
   * D-Y16) or an **exam** (BUG7) — the last two optional, open to anyone to
   * book. The branch decides the seats, the booking mode and the cut in the New
   * session dialog. A payload from before BUG7 says `revision: true`, or nothing.
   */
  kind: SessionKind;
} & Pick<RequestWish, "preferredExtraRoomIds"> &
  ShownCut;

type Json = Record<string, unknown>;

const asObject = (value: unknown): Json =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Json) : {};

const text = (value: unknown): string | null =>
  typeof value === "string" && value.trim().length > 0 ? value : null;

const int = (value: unknown): number | null =>
  typeof value === "number" && Number.isInteger(value) ? value : null;

const bool = (value: unknown): boolean | null => (typeof value === "boolean" ? value : null);

const readRooms = (row: Json) => ({
  preferredRoomId: text(row.preferredRoomId),
  preferredExtraRoomIds: Array.isArray(row.preferredExtraRoomIds)
    ? row.preferredExtraRoomIds.flatMap((id) => text(id) ?? [])
    : [],
});

function readShownCut(row: Json): RequestCut | null | undefined {
  if (row.shownCut === undefined) return undefined;
  const cut = asObject(row.shownCut);
  const value = int(cut.value);
  return (cut.type === "FIXED" || cut.type === "PERCENTAGE") && value !== null ? { type: cut.type, value } : null;
}

const MODES: readonly RequestBookingMode[] = ["OFF", "INSTANT", "APPROVAL"];

function readSlots(payload: Json): WeeklySlotRow[] {
  if (Array.isArray(payload.slots)) {
    return payload.slots.flatMap((row) => {
      const slot = asObject(row);
      const dayOfWeek = int(slot.dayOfWeek);
      const startTime = text(slot.startTime);
      const endTime = text(slot.endTime);
      return dayOfWeek !== null && startTime && endTime ? [{ dayOfWeek, startTime, endTime }] : [];
    });
  }
  // Pre-Y9: one weekly row on the payload itself.
  const dayOfWeek = int(payload.dayOfWeek);
  const startTime = text(payload.startTime);
  const endTime = text(payload.endTime);
  return dayOfWeek !== null && startTime && endTime ? [{ dayOfWeek, startTime, endTime }] : [];
}

/** The one reader of a `NEW_CLASS` payload — old and new alike. */
export function readClassRequest(payload: unknown): ClassRequestDetails {
  const row = asObject(payload);
  const mode = text(row.sessionBookingMode);
  return {
    educationSystemId: text(row.educationSystemId),
    subjectId: text(row.subjectId),
    gradeId: text(row.gradeId),
    slots: readSlots(row),
    startDate: text(row.startDate),
    endDate: text(row.endDate),
    proposedPrice: int(row.proposedPrice),
    lateThresholdMinutes: int(row.lateThresholdMinutes),
    requiresConfirmation: bool(row.requiresConfirmation),
    sessionBookingMode: mode && (MODES as readonly string[]).includes(mode) ? (mode as RequestBookingMode) : null,
    note: text(row.note),
    contactPhone: text(row.contactPhone),
    ...readRooms(row),
    shownCut: readShownCut(row),
  };
}

/** The one reader of a `NEW_SESSION` payload — old and new alike. */
export function readSessionRequest(payload: unknown): SessionRequestDetails {
  const row = asObject(payload);
  return {
    classGroupId: text(row.classGroupId),
    title: text(row.title),
    subjectId: text(row.subjectId),
    gradeId: text(row.gradeId),
    educationSystemId: text(row.educationSystemId),
    proposedPrice: int(row.proposedPrice),
    date: text(row.date) ?? "",
    startTime: text(row.startTime) ?? "",
    endTime: text(row.endTime) ?? "",
    ...readRooms(row),
    note: text(row.note),
    contactPhone: text(row.contactPhone),
    kind: SESSION_KINDS.find((kind) => kind === row.kind) ?? (bool(row.revision) ? "REVISION" : "REGULAR"),
    shownCut: readShownCut(row),
  };
}

/**
 * AA4 (T55, D-AA4-13) — a teacher names their price: a new class and a one-time
 * session are never sent without one above 0 (the form's schema refuses it as
 * `priceRequired`; this is the last line, for a caller that skipped it). An
 * extra session on a class carries none: the class's price applies.
 */
export class RequestPriceRequired extends Error {
  readonly error = "priceRequired";
  constructor() {
    super("A new class or a one-time session request needs a proposed price above 0.");
    this.name = "RequestPriceRequired";
  }
}

export function requestPriceMissing(proposedPrice: number | null): boolean {
  return proposedPrice === null || !Number.isInteger(proposedPrice) || proposedPrice <= 0;
}

/**
 * The stored shape of a new class request (what `readClassRequest` reads back).
 * With `offer` (AA14, U4) it is the branch's version of one — the same shape
 * plus what only the branch sets; its price may be 0, as in the New class dialog.
 */
export function classRequestPayload(details: ClassRequestDetails, offer?: RequestOffer): Record<string, unknown> {
  if (offer) return { v: REQUEST_PAYLOAD_VERSION, ...details, offer };
  if (requestPriceMissing(details.proposedPrice)) throw new RequestPriceRequired();
  return { v: REQUEST_PAYLOAD_VERSION, ...details };
}

/** The stored shape of a new session request; with `offer`, the branch's version of one. */
export function sessionRequestPayload(details: SessionRequestDetails, offer?: RequestOffer): Record<string, unknown> {
  if (offer) return { v: REQUEST_PAYLOAD_VERSION, ...details, offer };
  if (details.classGroupId === null && requestPriceMissing(details.proposedPrice)) throw new RequestPriceRequired();
  return { v: REQUEST_PAYLOAD_VERSION, ...details };
}

// ─────────────────────────────────────────────────────────────────────────
// Y10 (D-Y10) — schedule requests. A teacher (or their assistant) asks the
// branch to move or cancel one of their sessions, or to end one of their
// classes. The branch owns the rooms and the students, so nothing changes
// until staff approve in /approvals, which calls the unchanged writers.
// ─────────────────────────────────────────────────────────────────────────

/** The three request types that change an existing schedule (the Approvals "Schedule changes" tab). */
export const SCHEDULE_REQUEST_TYPES = ["RESCHEDULE_SESSION", "CANCEL_SESSION", "END_CLASS"] as const;
export type ScheduleRequestType = (typeof SCHEDULE_REQUEST_TYPES)[number];

export function isScheduleRequestType(type: string): type is ScheduleRequestType {
  return (SCHEDULE_REQUEST_TYPES as readonly string[]).includes(type);
}

export type RescheduleRequestDetails = {
  sessionId: string;
  /** The proposed new slot: "YYYY-MM-DD", "HH:mm", "HH:mm". */
  date: string;
  startTime: string;
  endTime: string;
  /** Optional for a reschedule. */
  reason: string | null;
} & RequestWish;

export type CancelRequestDetails = {
  sessionId: string;
  /** Required for a cancellation (the schema refuses a blank one). */
  reason: string | null;
};

export type EndClassRequestDetails = {
  classGroupId: string;
  /** "YYYY-MM-DD" — the last day the class runs; it stops after it. */
  lastDate: string;
  reason: string | null;
};

/** The one reader of a `RESCHEDULE_SESSION` payload. */
export function readRescheduleRequest(payload: unknown): RescheduleRequestDetails {
  const row = asObject(payload);
  return {
    sessionId: text(row.sessionId) ?? "",
    date: text(row.date) ?? "",
    startTime: text(row.startTime) ?? "",
    endTime: text(row.endTime) ?? "",
    reason: text(row.reason),
    ...readRooms(row),
  };
}

/** The one reader of a `CANCEL_SESSION` payload. */
export function readCancelRequest(payload: unknown): CancelRequestDetails {
  const row = asObject(payload);
  return { sessionId: text(row.sessionId) ?? "", reason: text(row.reason) };
}

/** The one reader of an `END_CLASS` payload. */
export function readEndClassRequest(payload: unknown): EndClassRequestDetails {
  const row = asObject(payload);
  return { classGroupId: text(row.classGroupId) ?? "", lastDate: text(row.lastDate) ?? "", reason: text(row.reason) };
}

/** The session a reschedule or cancel request names, or the class an end-class request names. */
export function scheduleRequestTarget(
  type: ScheduleRequestType,
  payload: unknown,
): { sessionId: string | null; classGroupId: string | null } {
  if (type === "END_CLASS") return { sessionId: null, classGroupId: readEndClassRequest(payload).classGroupId || null };
  const sessionId = type === "RESCHEDULE_SESSION" ? readRescheduleRequest(payload).sessionId : readCancelRequest(payload).sessionId;
  return { sessionId: sessionId || null, classGroupId: null };
}

export type ScheduleRequest =
  | { type: "RESCHEDULE_SESSION"; details: RescheduleRequestDetails }
  | { type: "CANCEL_SESSION"; details: CancelRequestDetails }
  | { type: "END_CLASS"; details: EndClassRequestDetails };

/** The stored shape of a schedule request (what the readers above read back); with `offer`, the branch's version of a reschedule. */
export function scheduleRequestPayload(request: ScheduleRequest, offer?: RequestOffer): Record<string, unknown> {
  return { v: REQUEST_PAYLOAD_VERSION, ...request.details, ...(offer ? { offer } : {}) };
}
