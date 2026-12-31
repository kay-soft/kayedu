import type { PrismaClient } from "@prisma/client";

import { outsideTeacherHistory } from "../assessment-results.ts";
import type { GradingStatus } from "../assessments.ts";
import { sessionLabelSelect } from "../session-label.ts";
// Relative imports on purpose: `npm run check:workspaces` runs this module
// directly, outside the Next.js runtime (the lib/money.ts reasoning).
import { listStudentAssessments, resolveChildAssessmentStudent, type StudentAssessmentListItem } from "./assessment-attempts.ts";
import { childPurchases, type ChildPurchase } from "./child-money.ts";
import { classesWithTeacher, studentSessionsWithTeacher } from "./teacher-portal.ts";
import { scopedWhere } from "./tenant-scope.ts";
import { findWorkspaceStudent, type WorkspaceStudentRow } from "./workspace-students.ts";

/**
 * **One student's page in a workspace (BUG8, note 37)**: the record, the
 * classes they take with this teacher, the sessions they came to, what they
 * paid and bought, and their homework and exams. The caller resolved the
 * workspace for its owner (`getWorkspaceContext`); everything here is read
 * through that one `centerId` and this one record, so an id from another
 * workspace, or from a branch, is not found and nothing is read for it.
 *
 * `floor` is the teacher's own "how far back" (U6), and it reaches the
 * sessions, the payments, the purchases and the closed homework and exams
 * alike. The classes are the ones of today.
 */

export type WorkspaceStudentPayment = {
  id: string;
  amount: number;
  /** The money went back; the row stays (rule 7). A voided payment is never listed: it should not have been recorded. */
  refunded: boolean;
  recordedAt: Date;
  session: Awaited<ReturnType<typeof paymentsOf>>[number]["session"];
};

export type WorkspaceStudentAssessment = Omit<StudentAssessmentListItem, "score" | "awaitingMark" | "attempt" | "state" | "requiredToEnter"> & {
  state: StudentAssessmentListItem["state"];
  /** The handed-in attempt, as the teacher's own results show it, whatever the student may see. */
  result: { attemptId: string; score: number | null; maxScore: number | null; gradingStatus: GradingStatus } | null;
};

export type WorkspaceStudentPage = {
  student: WorkspaceStudentRow;
  classes: Awaited<ReturnType<typeof classesWithTeacher>>;
  sessions: Awaited<ReturnType<typeof studentSessionsWithTeacher>>;
  payments: WorkspaceStudentPayment[];
  purchases: ChildPurchase[];
  assessments: WorkspaceStudentAssessment[];
};

function paymentsOf(db: PrismaClient, centerId: string, studentProfileId: string, floor: Date | null) {
  const { subject, grade, educationSystem } = sessionLabelSelect(centerId);
  return db.payment.findMany({
    where: scopedWhere(centerId, { studentProfileId, voided: false, ...(floor ? { session: { date: { gte: floor } } } : {}) }),
    orderBy: [{ session: { date: "desc" } }, { recordedAt: "desc" }, { id: "desc" }],
    select: {
      id: true,
      amount: true,
      refunded: true,
      recordedAt: true,
      session: {
        select: { id: true, date: true, title: true, subject, grade, educationSystem, classGroup: { select: { subject, grade, educationSystem } } },
      },
    },
  });
}

export async function workspaceStudentPage(
  db: PrismaClient,
  input: { centerId: string; ownerUserId: string; studentProfileId: string; zone: string; floor: Date | null },
  now: Date = new Date(),
): Promise<WorkspaceStudentPage | null> {
  const { centerId, ownerUserId, studentProfileId, zone, floor } = input;
  const student = await findWorkspaceStudent(db, centerId, studentProfileId);
  if (!student) return null;
  const [classes, sessions, payments, purchases, assessments] = await Promise.all([
    classesWithTeacher(db, centerId, ownerUserId, studentProfileId),
    studentSessionsWithTeacher(db, centerId, ownerUserId, studentProfileId, floor),
    paymentsOf(db, centerId, studentProfileId, floor),
    childPurchases(db, centerId, studentProfileId, null),
    assessmentsOf(db, { centerId, studentProfileId, zone, floor }, now),
  ]);
  return {
    student,
    classes,
    sessions,
    payments,
    purchases: purchases.filter((row) => !row.voided && (!floor || row.soldAt >= floor)),
    assessments,
  };
}

/** What the student has here (their own list's rules), with the result as the **teacher** sees it. */
async function assessmentsOf(
  db: PrismaClient,
  { centerId, studentProfileId, zone, floor }: { centerId: string; studentProfileId: string; zone: string; floor: Date | null },
  now: Date,
): Promise<WorkspaceStudentAssessment[]> {
  const taker = await resolveChildAssessmentStudent(db, centerId, studentProfileId, null);
  if (!taker) return [];
  // First: it finalises what is due, so the attempts below are read as they stand now.
  const items = (await listStudentAssessments(db, taker, now)).filter(
    (item) => !outsideTeacherHistory({ ...item, status: "PUBLISHED" }, item.timeZone ?? zone, floor),
  );
  if (items.length === 0) return [];
  const attempts = await db.assessmentAttempt.findMany({
    where: scopedWhere(centerId, { studentProfileId, submittedAt: { not: null }, assessmentId: { in: items.map((item) => item.id) } }),
    select: { id: true, assessmentId: true, score: true, maxScore: true, gradingStatus: true },
  });
  const byAssessment = new Map(attempts.map(({ assessmentId, id, ...attempt }) => [assessmentId, { attemptId: id, ...attempt }]));
  return items.map(({ id, type, title, state, about, windowStart, windowEnd, deadline, timeZone, sessionId }) => ({
    id, type, title, state, about, windowStart, windowEnd, deadline, timeZone, sessionId,
    result: byAssessment.get(id) ?? null,
  }));
}
