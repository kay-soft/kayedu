import type { NamedEntrySession } from "@/app/[locale]/(teacher)/teacher/assessments/builder";
import { sessionsAhead } from "@/lib/db/required-entry";
import { prisma } from "@/lib/db/client";
import { entryDay } from "@/lib/entry-day";
import { formatTime } from "@/lib/format";
import { todayInTimezone } from "@/lib/scheduling";

/**
 * ADD5 (D-ADD5-2): the class's coming sessions, named, for the builder's
 * "Needed to enter Sunday, 5:00 PM" while the closing time is being chosen.
 */
export async function namedEntrySessions(
  centerId: string,
  classGroupId: string,
  zone: string,
  locale: string,
  now: Date,
): Promise<NamedEntrySession[]> {
  const today = todayInTimezone(zone, now);
  return (await sessionsAhead(prisma, centerId, classGroupId, zone, now)).map((session) => ({
    start: session.start,
    day: entryDay(session.date, today, locale),
    time: formatTime(session.startTime, locale),
  }));
}
