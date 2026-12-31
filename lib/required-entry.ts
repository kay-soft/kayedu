/**
 * **"Required to enter the next session"** (ADD5, D-ADD5) — the pure half: which
 * session a homework or exam is needed for, from whom, and what "did it" means.
 * No Prisma, so the browser (the builder's sentence) and the gate use the same
 * rule. The reads are `lib/db/required-entry.ts`'s, the writes
 * `lib/db/entry-decisions.ts`'s.
 *
 * It is a warning, never a lock, and it is about **online** homework and exams of
 * a class only: notebook homework (ADD1) has no part in it. Nothing here ever
 * holds a score, an answer or a time: the desk is told a title, and done or not.
 */
import type { AssessmentType } from "@prisma/client";

import { finalisationDue, type AssessmentTiming } from "./assessments.ts";
import { periodCovers } from "./expected-at.ts";
import { dateKey } from "./scheduling.ts";
import { isOptionalSession } from "./session-kinds.ts";

/** A session that asks for what was required: a class's regular one that takes place. */
export function asksForRequired(session: {
  classGroupId: string | null;
  kind: string;
  status: string;
  rescheduledToId: string | null;
}): boolean {
  return session.classGroupId !== null && !isOptionalSession(session) && session.status !== "CANCELLED" && session.rescheduledToId === null;
}

/**
 * D-ADD5-2: the first session that starts at or after the closing time — that one
 * and no other. Given the class's sessions that take place, in any order.
 */
export function sessionItIsFor<T extends { start: Date | number }>(closes: Date | number, sessions: readonly T[]): T | null {
  const from = Number(closes);
  let first: T | null = null;
  for (const session of sessions) {
    const start = Number(session.start);
    if (start >= from && (first === null || start < Number(first.start))) first = session;
  }
  return first;
}

/** D-ADD5-3: enrolled now, and already enrolled when it was published. A rejoin after that is a new start. */
export function isRequiredOf(enrolment: { status: string; activeSince: Date } | null, publishedAt: Date | null): boolean {
  return enrolment !== null && enrolment.status === "ACTIVE" && publishedAt !== null && periodCovers(enrolment.activeSince, publishedAt);
}

/** D-ADD5-4: what Results calls handed in, whatever the score — an attempt whose time ran out included. Started is not done. */
export function didIt(
  assessment: AssessmentTiming,
  attempt: { startedAt: Date; lastSeenAt: Date; submittedAt: Date | null } | null,
  now: Date,
): boolean {
  return attempt !== null && (attempt.submittedAt !== null || finalisationDue(assessment, attempt, now) !== null);
}

/** One thing that was required. Never more than this reaches the desk (D-ADD5-11). */
export type RequiredItem = { id: string; type: AssessmentType; title: string };

/** What the door is asked about one student: what they did not do, and whether they could have. */
export type EntryQuestion = { missing: RequiredItem[]; noAccount: boolean };

/** The two answers that are posted; the third, Cancel, sends nothing. */
export const ENTRY_ANSWERS = ["letIn", "notLetIn"] as const;
export type EntryAnswer = (typeof ENTRY_ANSWERS)[number];

/** What the record and the words after it say it was about: the homework, when any homework is missing. */
export function entryAbout(missing: readonly Pick<RequiredItem, "type">[]): AssessmentType {
  return missing.some((item) => item.type === "HOMEWORK") ? "HOMEWORK" : "EXAM";
}

/**
 * D-ADD5-6: a question that is late or fails is no question — check-in goes on
 * without it. `onFailure` hears why, for the log.
 */
export async function answerInTime<T>(question: Promise<T | null>, withinMs: number, onFailure?: (error: unknown) => void): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => {
      onFailure?.(new Error("late"));
      resolve(null);
    }, withinMs);
  });
  try {
    return await Promise.race([question, late]);
  } catch (error) {
    onFailure?.(error);
    return null;
  } finally {
    clearTimeout(timer);
    // The late one may still fail after we stopped waiting: nobody is listening any more.
    question.catch(() => {});
  }
}

/** "Sunday's session" while the day is unmistakable (today and the 6 days after it); its date otherwise. */
export function saysWeekday(date: Date, today: Date): boolean {
  const days = Math.round((Date.parse(dateKey(date)) - Date.parse(dateKey(today))) / 86_400_000);
  return days >= 0 && days <= 6;
}
