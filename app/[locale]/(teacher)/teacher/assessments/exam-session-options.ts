import { PICKER_RECENT_DAYS, openExamSessions, type AssessmentTeacher } from "@/lib/db/assessments";
import { prisma } from "@/lib/db/client";
import { formatDate, formatTimeRange } from "@/lib/format";
import { addDays, todayInTimezone } from "@/lib/scheduling";
import { assessmentPlaceLabel, sessionDisplayName } from "@/lib/session-label";

/** A session's day and hours as every exam list writes them. */
export function sessionWhen(session: { date: Date; startTime: string; endTime: string }, locale: string): string {
  return `${formatDate(session.date, locale)} · ${formatTimeRange(session.startTime, session.endTime, locale)}`;
}

/**
 * The teacher's exam sessions at one branch that still take an online exam
 * (BUG7, D-BUG7-3): from 14 days ago on, never before the reader's own floor
 * (the teacher's history window, or an assistant's stricter one).
 */
export async function examSessionOptions(
  source: { teacher: AssessmentTeacher; zone: string; floor: Date | null },
  locale: string,
  now: Date,
): Promise<{ id: string; name: string; when: string }[]> {
  const recent = addDays(todayInTimezone(source.zone, now), -PICKER_RECENT_DAYS);
  const from = source.floor && source.floor > recent ? source.floor : recent;
  const rows = await openExamSessions(prisma, source.teacher, from);
  return rows.map((row) => ({
    id: row.id,
    name: sessionDisplayName(locale, assessmentPlaceLabel({ classGroup: row.classGroup, examSession: row })),
    when: sessionWhen(row, locale),
  }));
}
