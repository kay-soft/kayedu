import { formatDay, formatTimeRange } from "@/lib/format";
import { sessionDisplayName, type SessionLabelSource } from "@/lib/session-label";
import {
  readCancelRequest,
  readEndClassRequest,
  readRescheduleRequest,
  type ScheduleRequestType,
} from "@/lib/teacher-requests";

/**
 * Y10 (D-Y10) — one description of a schedule request, for every page that
 * lists one (the teacher's Classes → My requests, their class and session
 * pages, the assistant's Requests, the branch's Approvals): which session or
 * class, its current slot, the proposed slot or last date, and the reason.
 * Formatting only (`lib/format.ts`, `lib/session-label.ts`); the rows come
 * from each page's own scoped reads.
 */

type SessionTarget = SessionLabelSource & { date: Date; startTime: string; endTime: string };
type ClassTarget = { subject: SessionLabelSource["subject"]; grade: SessionLabelSource["grade"] };

export type ScheduleRequestSummary = {
  type: ScheduleRequestType;
  sessionId: string | null;
  classGroupId: string | null;
  /** The session's or class's name; null when the row is gone. */
  target: string | null;
  /** The session's current day and time ("Sun 7 Dec · 16:00–17:30"). */
  current: string | null;
  /** A reschedule's proposed day and time. */
  proposed: string | null;
  /** An end-class request's last day. */
  lastDate: string | null;
  reason: string | null;
};

const slot = (locale: string, date: Date, start: string, end: string) =>
  `${formatDay(date, locale)} · ${formatTimeRange(start, end, locale)}`;

const day = (key: string) => new Date(`${key}T00:00:00.000Z`);

export function summarizeScheduleRequest(
  locale: string,
  request: { type: ScheduleRequestType; payload: unknown },
  targets: { sessions: Map<string, SessionTarget>; classes: Map<string, ClassTarget> },
): ScheduleRequestSummary {
  if (request.type === "END_CLASS") {
    const details = readEndClassRequest(request.payload);
    const classGroup = targets.classes.get(details.classGroupId);
    return {
      type: request.type,
      sessionId: null,
      classGroupId: details.classGroupId || null,
      target: classGroup ? sessionDisplayName(locale, { classGroup }) : null,
      current: null,
      proposed: null,
      lastDate: /^\d{4}-\d{2}-\d{2}$/.test(details.lastDate) ? formatDay(day(details.lastDate), locale) : null,
      reason: details.reason,
    };
  }
  const reschedule = request.type === "RESCHEDULE_SESSION" ? readRescheduleRequest(request.payload) : null;
  const details = reschedule ?? readCancelRequest(request.payload);
  const session = targets.sessions.get(details.sessionId);
  return {
    type: request.type,
    sessionId: details.sessionId || null,
    classGroupId: null,
    target: session ? sessionDisplayName(locale, session) : null,
    current: session ? slot(locale, session.date, session.startTime, session.endTime) : null,
    proposed:
      reschedule && /^\d{4}-\d{2}-\d{2}$/.test(reschedule.date)
        ? slot(locale, day(reschedule.date), reschedule.startTime, reschedule.endTime)
        : null,
    lastDate: null,
    reason: details.reason,
  };
}
