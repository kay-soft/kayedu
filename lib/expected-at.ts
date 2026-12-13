/**
 * Z4 (D-Z04) — who is expected at a session: the ONE rule, used by
 * `materializeAbsences` and every roster and count read (the session page and
 * its add-a-student search, the session lists' "checked in / expected", the
 * student's and parent's schedule and calendar, the absence streak, a
 * workspace session's roster). No second implementation.
 *
 * An enrolment is expected at a session when it is ACTIVE and its current
 * period had begun by the session's start — `activeSince` ≤ the start, the
 * start read in the session's own frozen timezone (D-14). So:
 * - a student who enrols mid-term is expected from the next session that
 *   starts after they joined, never at an earlier one (no Absent, no
 *   "Not arrived" row, not in the expected count or the streak);
 * - a student whose enrolment ended (REMOVED by staff, their own Leave,
 *   BLOCKED) is expected at nothing from then on;
 * - a rejoin starts a new period from its own `activeSince`; the gap expects
 *   nothing. Rows already written are never touched.
 *
 * Pure: relative imports only, so the gates load it outside Next.js.
 */
import { dateKey, parseTimeToMinutes, zonedDateTimeToUtc } from "./scheduling.ts";

/** The UTC instant a session starts: its date and start time in `timeZone` (its own frozen zone). */
export function sessionStartsAt(session: { date: Date; startTime: string }, timeZone: string): Date {
  return zonedDateTimeToUtc(dateKey(session.date), parseTimeToMinutes(session.startTime), timeZone);
}

/** Whether a period that began at `activeSince` had begun by the session's start. */
export function periodCovers(activeSince: Date, sessionStart: Date): boolean {
  return activeSince.getTime() <= sessionStart.getTime();
}

/** The rule: ACTIVE, and `activeSince` ≤ the session's start. */
export function expectedAt(
  enrolment: { status: string; activeSince: Date },
  session: { date: Date; startTime: string },
  timeZone: string,
): boolean {
  return enrolment.status === "ACTIVE" && periodCovers(enrolment.activeSince, sessionStartsAt(session, timeZone));
}

/**
 * The same rule as a Prisma `Enrollment` filter, for a read that asks the
 * database (`materializeAbsences`): ACTIVE with `activeSince` ≤ `sessionStart`.
 */
export function expectedEnrolmentWhere(sessionStart: Date) {
  return { status: "ACTIVE" as const, activeSince: { lte: sessionStart } };
}
