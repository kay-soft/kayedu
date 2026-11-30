// Relative imports on purpose: the gates read these payloads outside the
// Next.js runtime (`check:approvals`, `check:teacher-portal`, the seed).
import type { WeeklySlotRow } from "./scheduling.ts";

/**
 * Y9 (D-Y09) — what a teacher's class or session request carries, and the one
 * reader of a stored `ChangeRequest.payload`.
 *
 * A request is a **proposal**: everything a teacher can say from the New class
 * dialog — the catalog pick, the weekly rows, the period, a proposed price per
 * session, the joining options — but never a room set or a centre cut (those
 * are the branch's alone). The branch edits all of it in the New class / New
 * session dialog before anything is created, so no value here is ever written
 * to a class or a session without a person saving it there.
 *
 * Old payloads still read: a pre-Y9 class request is one weekly row
 * (`dayOfWeek`/`startTime`/`endTime`) with no period, price or joining; a
 * pre-R3 one may still carry `capacity` (ignored); a pre-Y9 session request
 * names its class and nothing else. Every missing field reads as null, so the
 * approval dialog opens with it empty.
 */

export const REQUEST_PAYLOAD_VERSION = 2;

export type RequestBookingMode = "OFF" | "INSTANT" | "APPROVAL";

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
  maxBookingSeats: number | null;
  note: string | null;
  /** A non-member's phone, normalised (`lib/phone.ts`) — shown to staff, never an identity key. */
  contactPhone: string | null;
};

export type SessionRequestDetails = {
  /** Set for an extra session on one of the teacher's classes; null = a one-time session. */
  classGroupId: string | null;
  title: string | null;
  subjectId: string | null;
  gradeId: string | null;
  proposedPrice: number | null;
  /** "YYYY-MM-DD". */
  date: string;
  startTime: string;
  endTime: string;
  preferredRoomId: string | null;
  note: string | null;
  contactPhone: string | null;
};

type Json = Record<string, unknown>;

const asObject = (value: unknown): Json =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Json) : {};

const text = (value: unknown): string | null =>
  typeof value === "string" && value.trim().length > 0 ? value : null;

const int = (value: unknown): number | null =>
  typeof value === "number" && Number.isInteger(value) ? value : null;

const bool = (value: unknown): boolean | null => (typeof value === "boolean" ? value : null);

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
    maxBookingSeats: int(row.maxBookingSeats),
    note: text(row.note),
    contactPhone: text(row.contactPhone),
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
    proposedPrice: int(row.proposedPrice),
    date: text(row.date) ?? "",
    startTime: text(row.startTime) ?? "",
    endTime: text(row.endTime) ?? "",
    preferredRoomId: text(row.preferredRoomId),
    note: text(row.note),
    contactPhone: text(row.contactPhone),
  };
}

/** The stored shape of a new class request (what `readClassRequest` reads back). */
export function classRequestPayload(details: ClassRequestDetails): Record<string, unknown> {
  return { v: REQUEST_PAYLOAD_VERSION, ...details };
}

/** The stored shape of a new session request. */
export function sessionRequestPayload(details: SessionRequestDetails): Record<string, unknown> {
  return { v: REQUEST_PAYLOAD_VERSION, ...details };
}
