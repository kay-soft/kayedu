import type { SessionBookingMode } from "@prisma/client";

/**
 * BUG2 (note 3) — **changing how students join also answers the requests that
 * were waiting under the old way.** The rule itself, with no database: the
 * dialog, the actions and `lib/db/joining-options.ts` read the same one.
 *
 * - "Accept new students" switched off: the waiting enrolment requests are
 *   declined. Needs approval → Instant: they are approved.
 * - Single-session attendance off: its waiting requests are declined. Needs
 *   approval → Instant: they are approved. A revision's own booking is the same.
 *
 * What was already accepted never changes. Any other change answers nobody.
 *
 * **A request declined this way was refused by nobody (D-BUG2-9).** It starts no
 * 7-day wait, its notice says that new requests are closed for now, and the
 * student can ask again as soon as the option is on. The row says so itself:
 * REJECTED with no `resolvedBy` (and, on a `Reservation`, no `rejectedAt`). Who
 * switched the option off is in the audit row.
 */

export type JoiningOptions = {
  acceptsNewStudents: boolean;
  requiresConfirmation: boolean;
  sessionBookingMode: SessionBookingMode;
};

export type JoiningStep = "approve" | "decline" | null;
export type JoiningSteps = { enrolments: JoiningStep; bookings: JoiningStep };

export function bookingStep(before: SessionBookingMode, after: SessionBookingMode): JoiningStep {
  if (before !== "OFF" && after === "OFF") return "decline";
  return before === "APPROVAL" && after === "INSTANT" ? "approve" : null;
}

export function joiningSteps(before: JoiningOptions, after: JoiningOptions): JoiningSteps {
  return {
    // Closed to new students wins: nobody is let in on the way out.
    enrolments:
      before.acceptsNewStudents && !after.acceptsNewStudents
        ? "decline"
        : before.requiresConfirmation && !after.requiresConfirmation
          ? "approve"
          : null,
    bookings: bookingStep(before.sessionBookingMode, after.sessionBookingMode),
  };
}

/** Declined because the option was switched off, not by a person (D-BUG2-9). */
export const closedByOption = (request: { status: string; resolvedBy: string | null }): boolean =>
  request.status === "REJECTED" && request.resolvedBy === null;

/** How many waiting requests a change would answer — what the one confirmation says. */
export type JoiningNumbers = {
  approveEnrolments: number;
  approveBookings: number;
  declineEnrolments: number;
  declineBookings: number;
};

export const joiningTotal = (numbers: JoiningNumbers): number =>
  numbers.approveEnrolments + numbers.approveBookings + numbers.declineEnrolments + numbers.declineBookings;

/** The numbers as the form posts them back: one more request since, and it is asked again. */
export const joiningToken = (numbers: JoiningNumbers): string =>
  [numbers.approveEnrolments, numbers.approveBookings, numbers.declineEnrolments, numbers.declineBookings].join("-");

/** Why a request could not be approved and still waits. One text each: `Joining.reasons`. */
export const JOINING_LEFT_REASONS = [
  "classFull",
  "sessionFull",
  "studentBlocked",
  "alreadyEnrolled",
  "alreadyCheckedIn",
  "other",
] as const;
export type JoiningLeftReason = (typeof JOINING_LEFT_REASONS)[number];

/** What a saved change did to the requests that were waiting. */
export type JoiningReport = {
  approved: number;
  declined: number;
  /** Still waiting in Approvals, by reason, the most common first. */
  left: { reason: JoiningLeftReason; count: number }[];
};
