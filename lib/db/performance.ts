import type { Prisma, PrismaClient } from "@prisma/client";

// Relative imports on purpose — `npm run check:student-portal` and
// `npm run check:parents` call this module outside the Next.js runtime.
import { addDays, todayInTimezone } from "../scheduling.ts";
import { notebookCounts, type NotebookCounts } from "../notebook-homework.ts";
import { PERFORMANCE_NOTEBOOK, resultSummary, sessionSummary, type MarkedStatus, type SessionSummary } from "../performance.ts";
import type { SessionLabelSource } from "../session-label.ts";
import { listStudentAssessments, type AssessmentStudent, type StudentAssessmentListItem } from "./assessment-attempts.ts";
import { studentNotebook } from "./notebook-homework.ts";
import { scheduleStatus, studentPastAttendance } from "./student-portal.ts";

type Db = PrismaClient | Prisma.TransactionClient;

/**
 * AA12 (T51, D-AA12-12): the Performance tab's reads — one student (or one
 * child, for their parent) across every branch and workspace they study at:
 * a union of per-place reads through the student's own readers, summed in
 * memory (rule 1), each row tagged with its place. Never money (nothing here
 * carries an amount out), never another student.
 */
export type PerformancePlace = {
  centerId: string;
  /** The student's own profile there — the same one their schedule and assessments read, with the part a parent may see (ADD7). */
  student: AssessmentStudent;
  zone: string;
  /** The place's name in the page's language, and whether it is a workspace (tagged "Private class"). */
  name: string;
  workspace: boolean;
};

export type PerformanceSession = {
  sessionId: string;
  date: Date;
  startTime: string;
  status: MarkedStatus;
  session: SessionLabelSource;
  place: PerformancePlace;
};

export type PerformanceResult = {
  id: string;
  title: string;
  about: StudentAssessmentListItem["about"];
  closesAt: Date;
  score: number;
  maxScore: number;
  percentage: number;
  mode: "PERCENT" | "POINTS";
  place: PerformancePlace;
};

export type Performance = {
  sessions: SessionSummary<PerformanceSession>;
  exams: SessionSummary<PerformanceResult>;
  homework: SessionSummary<PerformanceResult>;
  /** Their own ticks on the last notebook homework that was checked; null when none was. "Not checked" never counts. */
  notebook: NotebookCounts | null;
};

/** How many attendance rows each place contributes — enough for two windows of ten. */
const SESSION_ROWS_PER_PLACE = 20;

export async function loadPerformance(db: Db, places: readonly PerformancePlace[], now: Date): Promise<Performance> {
  const perPlace = await Promise.all(
    places.map(async (place) => {
      const today = todayInTimezone(place.zone, now);
      const [attendance, assessments, notebook] = await Promise.all([
        studentPastAttendance(db, place.centerId, place.student.studentProfileId, addDays(today, 1), { part: place.student.onlyTeachers }),
        listStudentAssessments(db, place.student, now),
        studentNotebook(db, place.centerId, place.student.studentProfileId, { now, checked: true, take: PERFORMANCE_NOTEBOOK, part: place.student.onlyTeachers }),
      ]);
      const sessions: PerformanceSession[] = [];
      for (const row of attendance) {
        // A moved original or a cancelled session is no attendance; "not marked yet" does not count.
        if (row.session.rescheduledToId !== null || row.session.status === "CANCELLED") continue;
        const status = scheduleStatus(row, row.session.closedAt !== null);
        if (status === "NOT_MARKED") continue;
        sessions.push({ sessionId: row.sessionId, date: row.session.date, startTime: row.session.startTime, status, session: row.session, place });
        if (sessions.length >= SESSION_ROWS_PER_PLACE) break;
      }
      const results: (PerformanceResult & { type: "EXAM" | "HOMEWORK" })[] = assessments.flatMap((item) => {
        // Only what the student is shown (rule 11): a score is set only when graded and visible.
        const closesAt = item.type === "EXAM" ? item.windowEnd : item.deadline;
        if (!item.score || !closesAt) return [];
        return [
          {
            id: item.id,
            type: item.type,
            title: item.title,
            about: item.about,
            closesAt,
            score: item.score.score,
            maxScore: item.score.maxScore,
            percentage: item.score.percentage,
            mode: item.score.mode,
            place,
          },
        ];
      });
      return { sessions, results, notebook };
    }),
  );

  const sessions = perPlace
    .flatMap((entry) => entry.sessions)
    .sort((a, b) => b.date.getTime() - a.date.getTime() || b.startTime.localeCompare(a.startTime));
  const results = perPlace.flatMap((entry) => entry.results).sort((a, b) => b.closesAt.getTime() - a.closesAt.getTime());
  const checked = perPlace
    .flatMap((entry) => entry.notebook)
    .sort((a, b) => b.date.getTime() - a.date.getTime() || b.startTime.localeCompare(a.startTime))
    .slice(0, PERFORMANCE_NOTEBOOK);
  const strip = (row: PerformanceResult & { type: string }): PerformanceResult => {
    const { type, ...rest } = row;
    void type;
    return rest;
  };
  return {
    sessions: sessionSummary(sessions),
    exams: resultSummary(results.filter((row) => row.type === "EXAM").map(strip)),
    homework: resultSummary(results.filter((row) => row.type === "HOMEWORK").map(strip)),
    notebook: checked.length > 0 ? notebookCounts(checked.map((item) => item.mark)) : null,
  };
}
