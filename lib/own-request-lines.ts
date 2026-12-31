import type { OwnRequest } from "@/lib/db/own-requests";
import { readBringRequest } from "@/lib/db/private-right";
import { formatDay, formatTimeRange } from "@/lib/format";
import { summarizeScheduleRequest } from "@/lib/schedule-request-view";
import { sessionDisplayName } from "@/lib/session-label";
import { isScheduleRequestType, readClassRequest, readSessionRequest } from "@/lib/teacher-requests";

/** What one of a teacher's own requests says, wherever it is listed: its name, its facts and its reason. */
export type OwnRequestLines = { headline: string; facts: string[]; reason: string | null };

export function ownRequestLines(
  locale: string,
  request: OwnRequest,
  text: { dayNames: string[]; targetGone: string; proposed: (slot: string) => string; lastDate: (date: string) => string; bringStudents: string },
): OwnRequestLines {
  if (isScheduleRequestType(request.type)) {
    const summary = summarizeScheduleRequest(locale, { type: request.type, payload: request.payload }, request.targets);
    return {
      headline: summary.target ?? text.targetGone,
      facts: [
        summary.current,
        summary.proposed ? text.proposed(summary.proposed) : null,
        summary.lastDate ? text.lastDate(summary.lastDate) : null,
      ].filter((fact) => fact !== null),
      reason: summary.reason,
    };
  }
  if (request.type === "BRING_STUDENTS") return { headline: text.bringStudents, facts: [], reason: readBringRequest(request.payload).note };
  const headline = sessionDisplayName(locale, request.proposal ?? {});
  if (request.type === "NEW_CLASS") {
    const { slots, note } = readClassRequest(request.payload);
    return {
      headline,
      facts: slots.map((slot) => `${text.dayNames[slot.dayOfWeek]} ${formatTimeRange(slot.startTime, slot.endTime, locale)}`),
      reason: note,
    };
  }
  const { date, startTime, endTime, note } = readSessionRequest(request.payload);
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(date);
  return {
    headline,
    facts: valid ? [`${formatDay(new Date(`${date}T00:00:00.000Z`), locale)} · ${formatTimeRange(startTime, endTime, locale)}`] : [],
    reason: note,
  };
}
