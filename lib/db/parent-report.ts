import type { Prisma, PrismaClient } from "@prisma/client";

// Relative imports on purpose — `npm run check:report` runs this module outside
// the Next.js runtime.
import { EXCLUDE_DROP_IN_NO_SHOWS } from "../attendance-rules.ts";
import { BRANCH_TRAIL_WHERE } from "../audit-categories.ts";
import { branchName } from "../branch-name.ts";
import { mapWithConcurrency } from "../concurrency.ts";
import { notebookCounts } from "../notebook-homework.ts";
import { REPORT_CLASS_MAX, type AttendanceCounts, type ReportData, type ReportLocale, type ReportOutcome, type ReportResult } from "../parent-report.ts";
import { displayName, localDisplayName, localPersonName, PERSON_NAME_SELECT } from "../person-name.ts";
import { dateKey, endOfSessionDay, startOfSessionDay, todayInTimezone } from "../scheduling.ts";
import { sessionLabelSelect, type ClassLabelSource } from "../session-label.ts";
import { listStudentAssessments, resolveChildAssessmentStudent, type StudentAssessmentListItem } from "./assessment-attempts.ts";
import { writeAuditRow } from "./audit-row.ts";
import { studentNotebook } from "./notebook-homework.ts";
import { sessionPart, type RecordPart } from "./record-part.ts";
import { scheduleStatus } from "./student-portal.ts";
import { scopedWhere } from "./tenant-scope.ts";

/**
 * **The report for the parent (ADD4, D-ADD4)** — the one module that reads it:
 * for branch staff, a private class's teacher, the print of a whole class and
 * the parent's own page. One function, `studentReport`, so all four say the same.
 *
 * - **One place at a time**: everything is read through one `centerId` and one
 *   record of it. Another branch, or another teacher's private class, is another
 *   report.
 * - **A score only as the student sees it (D-ADD4-3, rule 11)**: read through the
 *   student's own list (`listStudentAssessments`), never from an attempt. It is
 *   the one place where branch staff meet a score (D-W11): they are handing the
 *   paper to the parent.
 * - The caller has asked for the right, and cut the days to what the reader may
 *   see (`reportPeriod`, rule 9). Nothing is stored; `recordReport` writes one
 *   audit row with ids and dates.
 */

type Db = PrismaClient | Prisma.TransactionClient;

export type ReportScope = {
  centerId: string;
  from: Date;
  to: Date;
  zone: string;
  now: Date;
  /** ADD7: read by a parent who may see only this part of the record. */
  part?: RecordPart;
};

export async function studentReport(db: Db, scope: ReportScope, studentProfileId: string): Promise<ReportData | null> {
  const { centerId, from, to, now, zone, part } = scope;
  const student = await db.studentProfile.findFirst({
    where: scopedWhere(centerId, { id: studentProfileId }),
    select: { ...PERSON_NAME_SELECT, studentCode: true, user: { select: PERSON_NAME_SELECT } },
  });
  if (!student) return null;
  const [attendance, homework, results] = await Promise.all([
    attendanceByClass(db, scope, studentProfileId),
    studentNotebook(db, centerId, studentProfileId, { now, checked: true, part, within: { from, to, today: todayInTimezone(zone, now) } }),
    resultsOf(db, scope, studentProfileId),
  ]);
  return {
    person: localPersonName(student, student.user),
    studentCode: student.studentCode,
    attendance,
    notebook: homework.length > 0 ? notebookCounts(homework.map((item) => item.mark)) : null,
    results,
  };
}

/** Present, late and absent for each class, by the rules of the schedule: a moved or cancelled session is none, and "not marked yet" does not count. */
async function attendanceByClass(db: Db, { centerId, from, to, part }: ReportScope, studentProfileId: string): Promise<ReportData["attendance"]> {
  const rows = await db.sessionAttendee.findMany({
    where: scopedWhere(centerId, {
      studentProfileId,
      ...EXCLUDE_DROP_IN_NO_SHOWS,
      session: { date: { gte: from, lte: to }, status: { not: "CANCELLED" as const }, rescheduledToId: null, AND: sessionPart(part) },
    }),
    select: { isDropIn: true, attendanceStatus: true, session: { select: { classGroupId: true, closedAt: true } } },
  });
  const byClass = new Map<string | null, AttendanceCounts>();
  for (const row of rows) {
    const status = scheduleStatus(row, row.session.closedAt !== null);
    if (status === "NOT_MARKED") continue;
    const counts = byClass.get(row.session.classGroupId) ?? { present: 0, late: 0, absent: 0 };
    if (status === "PRESENT") counts.present += 1;
    else if (status === "LATE") counts.late += 1;
    else counts.absent += 1;
    byClass.set(row.session.classGroupId, counts);
  }
  const ids = [...byClass.keys()].filter((id) => id !== null);
  // A class that ended or was switched off is still what they came to.
  const classes = ids.length
    ? await db.classGroup.findMany({ where: scopedWhere(centerId, { id: { in: ids } }), select: { ...sessionLabelSelect(centerId).classGroup.select, id: true } })
    : [];
  const labels = new Map<string, ClassLabelSource>(classes.map(({ id, ...label }) => [id, label]));
  return [...byClass].map(([id, counts]) => ({ label: id === null ? null : (labels.get(id) ?? { educationSystem: null }), ...counts }));
}

/** Their online exams by the day they opened, and homework by its last day. Null when the record is not active: the app shows it to nobody. */
async function resultsOf(db: Db, { centerId, from, to, zone, now, part }: ReportScope, studentProfileId: string): Promise<ReportResult[] | null> {
  const student = await resolveChildAssessmentStudent(db, centerId, studentProfileId, part ?? null);
  if (!student) return null;
  const items = await listStudentAssessments(db, student, now, {
    within: { from: startOfSessionDay(from, zone), to: new Date(endOfSessionDay(to, zone).getTime() - 1) },
  });
  return items
    .flatMap((item) => {
      const when = item.type === "EXAM" ? item.windowStart : item.deadline;
      const outcome = outcomeOf(item);
      if (!when || !outcome) return [];
      return [{ when, row: { type: item.type, title: item.title, about: item.about, day: todayInTimezone(item.timeZone ?? zone, when), outcome } }];
    })
    .sort((a, b) => a.when.getTime() - b.when.getTime())
    .map(({ row }) => row);
}

function outcomeOf(item: StudentAssessmentListItem): ReportOutcome | null {
  if (item.state === "UPCOMING") return null;
  if (item.attempt === "FINAL") return item.score ? { kind: "score", ...item.score } : { kind: "notShown" };
  return item.state === "MISSED" ? { kind: "missed" } : { kind: "open" };
}

// ── A whole class ───────────────────────────────────────────────────────────

export type ClassReports = {
  label: ClassLabelSource;
  /** Everyone in the class now, and how many prints of `REPORT_CLASS_MAX` that takes. */
  total: number;
  parts: number;
  reports: ReportData[];
};

/** How many students are read at the same time: each takes a handful of questions. */
const AT_ONCE = 5;

/**
 * One report for each student who is in the class now, by name, each the very
 * report of the student's own page — so it has their other classes here too.
 * Null for a class of another branch.
 */
export async function classReports(db: Db, scope: ReportScope, classGroupId: string, lang: ReportLocale, part: number): Promise<ClassReports | null> {
  const { centerId } = scope;
  const [found, enrolments] = await Promise.all([
    db.classGroup.findFirst({ where: scopedWhere(centerId, { id: classGroupId }), select: sessionLabelSelect(centerId).classGroup.select }),
    db.enrollment.findMany({
      where: scopedWhere(centerId, { classGroupId, status: "ACTIVE" as const }),
      select: { studentProfile: { select: { id: true, ...PERSON_NAME_SELECT, user: { select: PERSON_NAME_SELECT } } } },
    }),
  ]);
  if (!found) return null;
  const students = enrolments
    .map(({ studentProfile }) => ({ id: studentProfile.id, name: localDisplayName(studentProfile, studentProfile.user, lang) }))
    .sort((a, b) => a.name.localeCompare(b.name, lang) || a.id.localeCompare(b.id));
  const parts = Math.max(1, Math.ceil(students.length / REPORT_CLASS_MAX));
  const start = (Math.min(part, parts) - 1) * REPORT_CLASS_MAX;
  const reports = await mapWithConcurrency(students.slice(start, start + REPORT_CLASS_MAX), AT_ONCE, (student) => studentReport(db, scope, student.id));
  return { label: found, total: students.length, parts, reports: reports.filter((report) => report !== null) };
}

// ── Whose paper it is ───────────────────────────────────────────────────────

export type ReportPlace = { id: string; themeColor: string; logoPath: string | null; name: (lang: ReportLocale) => string };

/** The branch's own name — or, for a private class, its teacher's: the family knows the teacher, not the name of their workspace. */
export async function reportPlace(db: Db, centerId: string): Promise<ReportPlace | null> {
  const center = await db.center.findUnique({
    where: { id: centerId },
    select: { id: true, kind: true, name: true, nameEn: true, themeColor: true, logoPath: true, organization: { select: { owner: { select: PERSON_NAME_SELECT } } } },
  });
  if (!center) return null;
  const teacher = center.kind === "PERSONAL" ? center.organization.owner : null;
  return { id: center.id, themeColor: center.themeColor, logoPath: center.logoPath, name: (lang) => (teacher ? displayName(teacher, lang) : branchName(center, lang)) };
}

// ── The one thing that is written ───────────────────────────────────────────

/** Opening it again in the other language, or going back to it, is the same report. */
const SAME_REPORT_MS = 10 * 60_000;

export type ReportOf = { kind: "student"; studentProfileId: string } | { kind: "class"; classGroupId: string; students: number };

/**
 * Staff or a private class's teacher opened a report: one audit row, ids and
 * dates only. Written when it opens, because that is when a score is seen, and
 * what is done with the paper after that the app cannot know. A parent's own
 * page writes nothing.
 */
export async function recordReport(db: PrismaClient, input: { centerId: string; actorUserId: string; of: ReportOf; from: Date; to: Date; now: Date }): Promise<void> {
  const { centerId, actorUserId, of, now } = input;
  const action = of.kind === "student" ? "student.report" : "classGroup.report";
  const entity = of.kind === "student" ? { entityType: "StudentProfile", entityId: of.studentProfileId } : { entityType: "ClassGroup", entityId: of.classGroupId };
  const after = { from: dateKey(input.from), to: dateKey(input.to), ...(of.kind === "class" ? { students: of.students } : {}) };
  const same = await db.auditLog.findFirst({
    where: { ...BRANCH_TRAIL_WHERE, centerId, actorUserId, action, ...entity, after: { equals: after }, createdAt: { gt: new Date(now.getTime() - SAME_REPORT_MS) } },
    select: { id: true },
  });
  if (!same) await writeAuditRow(db, { centerId, actorUserId, action: of.kind === "student" ? "student.report" : "classGroup.report", ...entity, after });
}
