import { absencesInARow } from "./attendance-rules.ts";
import { periodCovers, sessionStartsAt } from "./expected-at.ts";
import { FOLLOW_UP } from "./limits.ts";
import { addDays, daysBetween, todayInTimezone } from "./scheduling.ts";

/**
 * **Whom to call today** (ADD3, D-ADD3-1, -3) — the rule behind the Follow up
 * page, the Dashboard's line and the reasons the Contact window knows. Pure:
 * `lib/db/follow-up.ts` reads the rows, this decides.
 *
 * Three reasons, each about one class the student is in now:
 * - **absent** — absent `FOLLOW_UP.absencesInARow` times or more in a row
 *   (`absencesInARow`, the count the session receipt and the student's page show);
 * - **away** — did not come to anything at the branch for `FOLLOW_UP.awayDays`
 *   days, **and** missed a session in those days. A class on holiday, or a
 *   branch that is paused, holds no session, so it makes nobody "away". The days
 *   count from the last time they came, or from joining, whichever is later;
 * - **homework** — notebook homework ticked "Not done"
 *   `FOLLOW_UP.notDoneInARow` times in a row. Homework nobody checked has no
 *   row and is skipped: it is never "not done" (D-ADD1-5).
 *
 * Each reason has the moment it became true (`at`): the closing of the last
 * session missed, or the tick. "Contacted" takes the student off the list until
 * a reason is **newer** than the contact; then every reason is shown again.
 */

export const FOLLOW_UP_REASONS = ["absent", "away", "homework"] as const;
export type FollowUpReasonKind = (typeof FOLLOW_UP_REASONS)[number];

export type FollowUpReason = {
  kind: FollowUpReasonKind;
  classGroupId: string;
  /** Absences or homeworks in a row; for `away`, days. */
  count: number;
  /** When it became true. */
  at: Date;
};

type SessionAt = { date: Date; startTime: string; timezone: string | null };
/** One class the student is in now, with what is newer than their last visit to it. */
export type FollowUpClass = {
  classGroupId: string;
  activeSince: Date;
  /** Absences at closed sessions since they last came to this class, newest first. */
  misses: (SessionAt & { closedAt: Date })[];
  /** "Not done" ticks since the last homework that was done or partly done, newest first. */
  notDone: (SessionAt & { markedAt: Date })[];
};

/** What the page says about the last time they came. */
export type LastSeen =
  | { kind: "came"; date: Date }
  /** Never, since they joined on `date`. */
  | { kind: "never"; date: Date }
  /** Not since `date`, the oldest day this branch may read (rule 9). */
  | { kind: "before"; date: Date };

export type FollowUpStanding = {
  reasons: FollowUpReason[];
  seen: LastSeen;
  /** The day the "away" days count from: what the list is sorted by. */
  since: Date;
};

export type FollowUpInput = {
  /** Only the classes with something missed or not done. */
  classes: readonly FollowUpClass[];
  /** When the first of all the places they have now began. */
  joinedAt: Date;
  /** The last day they came to anything at this branch, inside the window. */
  lastCame: Date | null;
  /** The data window's first day, or null. */
  floor: Date | null;
  zone: string;
  now: Date;
};

const newest = (dates: readonly Date[]) => new Date(Math.max(...dates.map((date) => date.getTime())));
const later = (a: Date, b: Date) => (a.getTime() >= b.getTime() ? a : b);

/** False when the branch's own data window is shorter than the days "away" needs: it can't be known there. */
export function awayIsKnown(floor: Date | null, zone: string, now: Date): boolean {
  return floor === null || floor.getTime() <= awayStart(zone, now).getTime();
}
const awayStart = (zone: string, now: Date) => addDays(todayInTimezone(zone, now), -FOLLOW_UP.awayDays);

/** Why a student should be called, longest first; no reasons, nobody to call. */
export function followUpStanding({ classes, joinedAt, lastCame, floor, zone, now }: FollowUpInput): FollowUpStanding {
  const today = todayInTimezone(zone, now);
  // The day it was at the branch when they joined.
  const joined = todayInTimezone(zone, joinedAt);
  const seen: LastSeen = lastCame
    ? { kind: "came", date: lastCame }
    : floor && joined.getTime() < floor.getTime()
      ? { kind: "before", date: floor }
      : { kind: "never", date: joined };
  const since = later(seen.date, joined);

  const reasons: FollowUpReason[] = [];
  let away: (FollowUpReason & { kind: "away" }) | null = null;
  const days = daysBetween(since, today);
  for (const row of classes) {
    const count = absencesInARow(row.misses.map((session) => ({ attendanceStatus: "ABSENT" as const, session })), row.activeSince, zone);
    const missed = row.misses.slice(0, count);
    if (count >= FOLLOW_UP.absencesInARow) reasons.push({ kind: "absent", classGroupId: row.classGroupId, count, at: missed[0]!.closedAt });

    // Days without a session say nothing: something must have been missed in them.
    const lately = missed.filter((session) => session.date.getTime() > awayStart(zone, now).getTime());
    if (days >= FOLLOW_UP.awayDays && awayIsKnown(floor, zone, now) && lately.length > 0) {
      const at = newest(lately.map((session) => session.closedAt));
      if (!away || at > away.at) away = { kind: "away", classGroupId: row.classGroupId, count: days, at };
    }

    const ticks = row.notDone.filter((session) => periodCovers(row.activeSince, sessionStartsAt(session, session.timezone ?? zone)));
    if (ticks.length >= FOLLOW_UP.notDoneInARow) {
      reasons.push({ kind: "homework", classGroupId: row.classGroupId, count: ticks.length, at: newest(ticks.map((tick) => tick.markedAt)) });
    }
  }
  if (away) reasons.unshift(away);
  return { reasons: reasons.sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind) || b.count - a.count), seen, since };
}
const ORDER: readonly FollowUpReasonKind[] = ["away", "absent", "homework"];

/** On the list: a reason newer than the last contact. */
export function needsFollowUp(standing: Pick<FollowUpStanding, "reasons">, lastContactAt: Date | null): boolean {
  return standing.reasons.some((reason) => lastContactAt === null || reason.at > lastContactAt);
}

/** The page's filters: one reason about one of the wanted classes. "Away" is about every class they missed. */
export function matchesFollowUp(
  row: { reasons: readonly FollowUpReason[]; classIds: readonly string[] },
  { reason, classIds }: { reason: FollowUpReasonKind | null; classIds: ReadonlySet<string> | null },
): boolean {
  return row.reasons.some(
    (item) =>
      (reason === null || item.kind === reason) &&
      (classIds === null || (item.kind === "away" ? row.classIds : [item.classGroupId]).some((id) => classIds.has(id))),
  );
}
