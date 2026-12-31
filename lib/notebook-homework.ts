/**
 * **Notebook homework** (ADD1, D-ADD1) — the pure half: when it can be written,
 * when it can be checked, and what a set of ticks adds up to. No Prisma, so the
 * browser and the gates use the same rule. The reads and writes are
 * `lib/db/notebook-homework.ts`'s.
 */
import { sessionStartsAt } from "./expected-at.ts";
import { addDays, endOfSessionDay, startOfSessionDay } from "./scheduling.ts";
import { isOptionalSession } from "./session-kinds.ts";

/** Also a database CHECK (`NotebookHomework_text_check`). */
export const NOTEBOOK_TEXT_MAX = 500;
/** Days after a session: to write its homework, and to change the ticks made in it. */
export const NOTEBOOK_DAYS = 7;

/** The three answers. **No answer is not one of them**: "Not checked" is never "Not done". */
export const NOTEBOOK_MARKS = ["DONE", "PARTLY", "NOT_DONE"] as const;
export type NotebookMark = (typeof NOTEBOOK_MARKS)[number];

type NotebookSession = {
  classGroupId: string | null;
  kind: string;
  date: Date;
  startTime: string;
  status: string;
  rescheduledToId: string | null;
  timezone?: string | null;
};

/** A class's regular session: the only kind that gives notebook homework, or checks it. */
export function hasNotebook(session: { classGroupId: string | null; kind: string }): boolean {
  return session.classGroupId !== null && !isOptionalSession(session);
}

/** The last day it can be written, or its ticks changed: the 7th after the session's own. */
export function notebookLastDay(session: { date: Date }): Date {
  return addDays(session.date, NOTEBOOK_DAYS);
}

/** The end of that day, in the session's own timezone. */
function lastMoment(session: NotebookSession, zone: string): Date {
  return endOfSessionDay(notebookLastDay(session), session.timezone ?? zone);
}

export type NotebookTextLock = "notEditable" | "tooLate" | "ticked";

/** Why the homework's text can no longer change, or null while it can. */
export function notebookTextLock(session: NotebookSession, zone: string, ticked: boolean, now: Date): NotebookTextLock | null {
  if (!hasNotebook(session) || session.status === "CANCELLED" || session.rescheduledToId !== null) return "notEditable";
  if (ticked) return "ticked";
  return now.getTime() >= lastMoment(session, zone).getTime() ? "tooLate" : null;
}

export type NotebookCheckState = "tooEarly" | "open" | "tooLate";

/** Whether the ticks of the homework this session checks can be written: from its day, for 7 days. */
export function notebookCheckState(session: NotebookSession, zone: string, now: Date): NotebookCheckState {
  if (now.getTime() < startOfSessionDay(session.date, session.timezone ?? zone).getTime()) return "tooEarly";
  return now.getTime() >= lastMoment(session, zone).getTime() ? "tooLate" : "open";
}

/** Given: its session has begun. Written ahead, it is the teacher's own until then. */
export function notebookIsGiven(session: { date: Date; startTime: string; timezone?: string | null }, zone: string, now: Date): boolean {
  return now.getTime() >= sessionStartsAt(session, session.timezone ?? zone).getTime();
}

/** The text as stored: trimmed, empty → null; or "tooLong". */
export function normalizeNotebookText(raw: string | null | undefined): { ok: true; text: string | null } | { ok: false; error: "tooLong" } {
  const text = (raw ?? "").replace(/\r\n/g, "\n").trim();
  if (text.length > NOTEBOOK_TEXT_MAX) return { ok: false, error: "tooLong" };
  return { ok: true, text: text === "" ? null : text };
}

/** `checked` counts only students with an answer. */
export type NotebookCounts = { done: number; partly: number; notDone: number; checked: number };

export function notebookCounts(marks: Iterable<NotebookMark | null>): NotebookCounts {
  const counts = { done: 0, partly: 0, notDone: 0, checked: 0 };
  for (const mark of marks) {
    if (mark === null) continue;
    counts.checked += 1;
    if (mark === "DONE") counts.done += 1;
    else if (mark === "PARTLY") counts.partly += 1;
    else counts.notDone += 1;
  }
  return counts;
}
