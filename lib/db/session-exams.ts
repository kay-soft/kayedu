import type { Prisma, PrismaClient } from "@prisma/client";

// Relative imports on purpose: the gates run this module outside the Next.js
// runtime (like lib/db/session-hours.ts).
import { keptExamTimes, type KeptExamTimes } from "../session-hours.ts";
import { scopedWhere } from "./tenant-scope.ts";

/**
 * **The online exams of a session whose hours change** (FIX1, D-FIX1-3).
 *
 * Changing a session's hours never moves its online exam (D-BUG7-6): only its
 * teacher gives it other times. So whoever changes the hours is told that the
 * exam stays, in the same window, and the exam's teacher gets a notice
 * (`notifyExamTimesKept`, lib/db/notifications.ts). Both read this one rule:
 * an EXAM of this very session, attached to it or only linked to it, with an
 * opening and a closing time, that has **not closed yet**.
 *
 * **What a branch may know (D-W11):** the times of a *published* exam and
 * nothing else — not its name, not its teacher, and not that a draft exists.
 * `drafts: true` is for the exam's own teacher: their notice, their workspace.
 */

type Db = PrismaClient | Prisma.TransactionClient;
type Drafts = { drafts: boolean };

function openExamWhere(now: Date, { drafts }: Drafts) {
  return {
    type: "EXAM" as const,
    windowStart: { not: null },
    windowEnd: { gt: now },
    ...(drafts ? {} : { status: "PUBLISHED" as const }),
  } satisfies Prisma.AssessmentWhereInput;
}

const TIMES = { windowStart: true, windowEnd: true } satisfies Prisma.AssessmentSelect;

/** For a list that already reads its sessions: `assessments: openExamsOf(now, …)` in the session's own select. */
export function openExamsOf(now: Date, options: Drafts) {
  return { where: openExamWhere(now, options), orderBy: [{ windowStart: "asc" as const }, { id: "asc" as const }], select: TIMES };
}

/** One session's, for its own page. */
export function sessionOpenExams(db: Db, centerId: string, sessionId: string, now: Date, options: Drafts) {
  return db.assessment.findMany({ ...openExamsOf(now, options), where: scopedWhere(centerId, { sessionId, ...openExamWhere(now, options) }) });
}

/** Each exam's id and teacher — for the notice alone, on the change's own transaction. */
export async function examsToTell(tx: Prisma.TransactionClient, centerId: string, sessionId: string, now: Date): Promise<{ id: string; teacherUserId: string }[]> {
  const rows = await tx.assessment.findMany({
    where: scopedWhere(centerId, { sessionId, ...openExamWhere(now, { drafts: true }), teacherMembership: { active: true } }),
    select: { id: true, teacherMembership: { select: { userId: true } } },
  });
  return rows.map((row) => ({ id: row.id, teacherUserId: row.teacherMembership.userId }));
}

/** What the window says of them, in the page's language: the same times twice are said once. */
export function examLines(
  exams: readonly { windowStart: Date | null; windowEnd: Date | null }[],
  session: { date: Date },
  timeZone: string,
  locale: string,
): KeptExamTimes[] {
  const lines = exams.flatMap(({ windowStart, windowEnd }) =>
    windowStart && windowEnd ? [keptExamTimes({ windowStart, windowEnd }, session.date, timeZone, locale)] : [],
  );
  return lines.filter((line, index) => lines.findIndex((other) => other.start === line.start && other.end === line.end) === index);
}
