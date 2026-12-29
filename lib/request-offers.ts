import type { ChangeRequestStatus } from "@prisma/client";

// Relative imports on purpose: the gates read these outside the Next.js runtime.
import type { WeeklySlotRow } from "./scheduling.ts";
import type {
  ClassRequestDetails,
  RequestBookingMode,
  RequestCut,
  RescheduleRequestDetails,
  SessionRequestDetails,
} from "./teacher-requests.ts";

/**
 * AA14 (U4, D-AA14-15…19) — **when the branch changes a request, the teacher
 * confirms.** Staff approve a class, session or reschedule request in the
 * dialog it prefills. If what they save is what the teacher asked for, it is
 * created at once (Y9/Y10). If a field that matters differs, nothing is
 * created: the branch's version is stored on the request
 * (`ChangeRequest.counterPayload`) and the teacher accepts or declines it.
 *
 * This file is the pure half: what an offer holds and which fields changed.
 * The writes are `lib/db/request-offers.ts`.
 */

/** The request types a branch may answer with its own version. */
export const OFFER_REQUEST_TYPES = ["NEW_CLASS", "NEW_SESSION", "RESCHEDULE_SESSION"] as const;
export type OfferRequestType = (typeof OFFER_REQUEST_TYPES)[number];

export function isOfferRequestType(type: string): type is OfferRequestType {
  return (OFFER_REQUEST_TYPES as readonly string[]).includes(type);
}

/** The fields that matter, in the order the teacher reads them. The audit row carries these names and nothing else. */
export const REQUEST_CHANGE_FIELDS = [
  "educationSystem",
  "grade",
  "subject",
  "date",
  "time",
  "slots",
  "period",
  "rooms",
  "price",
  "cut",
  "maxStudents",
  "bookingMode",
  // Which kind of session (BUG7), and a revision's or an exam's settings.
  "revision",
] as const;
export type RequestChangeField = (typeof REQUEST_CHANGE_FIELDS)[number];

/** A revision's or an exam's settings; which of the two it is, is the offered request's own `kind`. */
export type OfferRevision = { seatLimit: number | null; bookingMode: RequestBookingMode };

/** What only the branch sets, stored beside the request's own shape in `counterPayload.offer`. */
export type RequestOffer = {
  /** Null only on a reschedule that keeps a session with no room. */
  roomId: string | null;
  extraRoomIds: string[];
  /** A new class's or one-time session's cut; null when the class's own applies. */
  cut: RequestCut | null;
  acceptsNewStudents: boolean;
  overCapacityEnabled: boolean;
  maxStudents: number | null;
  termId: string | null;
  revision: OfferRevision | null;
  /** On a class, a revision's or an exam's own price; null = the class's. */
  classRevisionPrice: number | null;
  /** BUG7 — on a class, its own cut; null = the class's. */
  classRevisionCut: RequestCut | null;
  changed: RequestChangeField[];
  /** The clashes and closed hours the branch accepted with "I understand" (`conflictKey`) — any other stops the teacher's Accept. */
  confirmed: string[];
  /** The teacher taught here when the offer was made. */
  member: boolean;
};

type Json = Record<string, unknown>;
const asObject = (value: unknown): Json =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Json) : {};
const text = (value: unknown) => (typeof value === "string" && value.length > 0 ? value : null);
const int = (value: unknown) => (typeof value === "number" && Number.isInteger(value) ? value : null);
const strings = (value: unknown) => (Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string") : []);

function readCut(value: unknown): RequestCut | null {
  const cut = asObject(value);
  return (cut.type === "FIXED" || cut.type === "PERCENTAGE") && int(cut.value) !== null ? { type: cut.type, value: int(cut.value)! } : null;
}

/** The one reader of `counterPayload.offer`; null when there is none. */
export function readRequestOffer(counterPayload: unknown): RequestOffer | null {
  const stored = asObject(counterPayload).offer;
  if (stored === null || typeof stored !== "object") return null;
  const row = asObject(stored);
  const revision = row.revision === null || row.revision === undefined ? null : asObject(row.revision);
  const mode = revision ? text(revision.bookingMode) : null;
  return {
    roomId: text(row.roomId),
    extraRoomIds: strings(row.extraRoomIds),
    cut: readCut(row.cut),
    acceptsNewStudents: row.acceptsNewStudents !== false,
    overCapacityEnabled: row.overCapacityEnabled === true,
    maxStudents: int(row.maxStudents),
    termId: text(row.termId),
    revision: revision
      ? {
          seatLimit: int(revision.seatLimit),
          bookingMode: mode === "OFF" || mode === "APPROVAL" ? mode : "INSTANT",
        }
      : null,
    classRevisionPrice: int(row.classRevisionPrice),
    classRevisionCut: readCut(row.classRevisionCut),
    changed: REQUEST_CHANGE_FIELDS.filter((field) => strings(row.changed).includes(field)),
    confirmed: strings(row.confirmed),
    member: row.member === true,
  };
}

/** An offer still to answer, whose time has run out — it reads as expired before anything has moved it (rule 12). */
export function offerExpired(request: { status: string; confirmBy: Date | null }, now: Date): boolean {
  return request.status === "AWAITING_TEACHER" && request.confirmBy !== null && request.confirmBy.getTime() <= now.getTime();
}

export type RequestStatusKey = ChangeRequestStatus | "DECLINED_BY_TEACHER";

/**
 * The status a page shows (a message key): an offer past its time is Expired
 * from that moment, and a request the teacher turned down says so.
 */
export function requestStatusKey(
  request: { status: ChangeRequestStatus; confirmBy: Date | null; declinedByTeacher: boolean },
  now: Date = new Date(),
): RequestStatusKey {
  if (offerExpired(request, now)) return "EXPIRED";
  return request.status === "DECLINED" && request.declinedByTeacher ? "DECLINED_BY_TEACHER" : request.status;
}

/** Its badge, on every list of a teacher's requests. */
export const REQUEST_STATUS_BADGE = {
  PENDING: "warning",
  AWAITING_TEACHER: "warning",
  APPROVED: "success",
  DECLINED: "danger",
  DECLINED_BY_TEACHER: "neutral",
  CANCELLED: "neutral",
  EXPIRED: "neutral",
} as const satisfies Record<RequestStatusKey, string>;

export const CONFIRM_DAY_MS = 24 * 60 * 60 * 1000;
/** Settings → General → Teacher requests. */
export const TEACHER_CONFIRM_DAYS = [1, 2, 3, 5, 7] as const;
export const DEFAULT_TEACHER_CONFIRM_DAYS = 3;

export function teacherConfirmDays(settings: { teacherConfirmDays: number } | null | undefined): number {
  return settings?.teacherConfirmDays ?? DEFAULT_TEACHER_CONFIRM_DAYS;
}

// ── What changed ───────────────────────────────────────────────────────────
//
// A field the teacher left for the branch to fill in is not a change: no room
// wish, no cut shown (the branch had no default), no period on an old request.
// A price is always the teacher's to name, so a missing one (an old request)
// is a change. The late limit, enrolment approval, "accepts new students",
// the title and the term never count.

type Rooms = { roomId: string | null; extraRoomIds: readonly string[] };

const sameRooms = (a: Rooms, b: Rooms) =>
  a.roomId === b.roomId && [...a.extraRoomIds].sort().join() === [...b.extraRoomIds].sort().join();

const wishOf = (asked: { preferredRoomId?: string | null; preferredExtraRoomIds?: string[] }): Rooms | null =>
  asked.preferredRoomId ? { roomId: asked.preferredRoomId, extraRoomIds: asked.preferredExtraRoomIds ?? [] } : null;

const slotSet = (slots: readonly WeeklySlotRow[]) =>
  slots.map((slot) => `${slot.dayOfWeek} ${slot.startTime} ${slot.endTime}`).sort().join("|");

const inOrder = (changed: Record<string, boolean>) => REQUEST_CHANGE_FIELDS.filter((field) => changed[field]);

export type OfferedClass = Rooms & {
  educationSystemId: string | null;
  gradeId: string | null;
  subjectId: string | null;
  slots: readonly WeeklySlotRow[];
  startDate: string;
  endDate: string;
  price: number;
  cut: RequestCut;
  sessionBookingMode: RequestBookingMode | null;
  overCapacityEnabled: boolean;
  maxStudents: number | null;
};

/** `shownCut` — the branch's cut the teacher was shown when they asked; null = none. */
export function classRequestChanges(
  asked: ClassRequestDetails,
  shownCut: RequestCut | null,
  offered: OfferedClass,
): RequestChangeField[] {
  const wish = wishOf(asked);
  return inOrder({
    educationSystem: asked.educationSystemId !== null && asked.educationSystemId !== offered.educationSystemId,
    grade: asked.gradeId !== offered.gradeId,
    subject: asked.subjectId !== offered.subjectId,
    slots: slotSet(asked.slots) !== slotSet(offered.slots),
    period:
      asked.startDate !== null &&
      asked.endDate !== null &&
      (asked.startDate !== offered.startDate || asked.endDate !== offered.endDate),
    rooms: wish !== null && !sameRooms(wish, offered),
    price: asked.proposedPrice !== offered.price,
    cut: shownCut !== null && (shownCut.type !== offered.cut.type || shownCut.value !== offered.cut.value),
    maxStudents: offered.overCapacityEnabled,
    bookingMode: asked.sessionBookingMode !== null && asked.sessionBookingMode !== offered.sessionBookingMode,
  });
}

export type OfferedSession = Rooms & {
  date: string;
  startTime: string;
  endTime: string;
  /** Which kind of session the branch saved (BUG7). */
  kind: SessionRequestDetails["kind"];
  revision: OfferRevision | null;
  /** On a class, a revision's or an exam's own price; null = the class's. */
  classRevisionPrice: number | null;
  /** On a class, its own cut; null = the class's. */
  classRevisionCut: RequestCut | null;
  /** A one-time session's own terms; null for an extra session on a class. */
  oneOff: {
    educationSystemId: string | null;
    gradeId: string | null;
    subjectId: string | null;
    price: number;
    cut: RequestCut;
  } | null;
};

const sameCut = (a: RequestCut, b: RequestCut) => a.type === b.type && a.value === b.value;

/** `ofClass` — the class an extra session is on: its rooms, price and cut are what the teacher asked for when they named none. */
export function sessionRequestChanges(
  asked: SessionRequestDetails,
  shownCut: RequestCut | null,
  offered: OfferedSession,
  ofClass: (Rooms & { price: number; cut: RequestCut }) | null,
): RequestChangeField[] {
  const rooms = wishOf(asked) ?? ofClass;
  const { oneOff, revision } = offered;
  return inOrder({
    date: asked.date !== offered.date,
    time: asked.startTime !== offered.startTime || asked.endTime !== offered.endTime,
    rooms: rooms !== null && !sameRooms(rooms, offered),
    educationSystem: oneOff !== null && asked.educationSystemId !== null && asked.educationSystemId !== oneOff.educationSystemId,
    grade: oneOff !== null && asked.gradeId !== oneOff.gradeId,
    subject: oneOff !== null && asked.subjectId !== oneOff.subjectId,
    price: oneOff
      ? asked.proposedPrice !== oneOff.price
      : ofClass !== null && (offered.classRevisionPrice ?? ofClass.price) !== (asked.proposedPrice ?? ofClass.price),
    cut: oneOff
      ? shownCut !== null && !sameCut(shownCut, oneOff.cut)
      : ofClass !== null && offered.classRevisionCut !== null && !sameCut(ofClass.cut, offered.classRevisionCut),
    // Another kind of session, or a revision's or an exam's settings, which are the branch's: the teacher sees any it
    // moved off the dialog's own (no limit, instant booking).
    revision:
      asked.kind !== offered.kind ||
      (revision !== null && (revision.seatLimit !== null || revision.bookingMode !== "INSTANT")),
  });
}

export type OfferedReschedule = Rooms & { date: string; startTime: string; endTime: string };

/** `own` — the session's own rooms, which a reschedule keeps unless the teacher named others. */
export function rescheduleRequestChanges(
  asked: RescheduleRequestDetails,
  offered: OfferedReschedule,
  own: Rooms,
): RequestChangeField[] {
  return inOrder({
    date: asked.date !== offered.date,
    time: asked.startTime !== offered.startTime || asked.endTime !== offered.endTime,
    rooms: !sameRooms(wishOf(asked) ?? own, offered),
  });
}
