import { studentBranches, type StudentBranch } from "@/app/[locale]/(student)/student/assessments/scope";
import { branchName } from "@/lib/branch-name";
import { listStudentAssessments } from "@/lib/db/assessment-attempts";
import { prisma } from "@/lib/db/client";
import { myClassDetailAt, myClassesAt, type MyClassDetail, type MyClassItem, type ProfileAt } from "@/lib/my-classes";
import { centreTimeZone } from "@/lib/scheduling";

/**
 * **The student's own reads for My classes and the clash check (Y17, D-Y17).**
 * The profiles come from `studentBranches` (`../assessments/scope.ts`) — the
 * student's own ACTIVE profile at each branch, plus each PERSONAL workspace
 * where this account holds its own linked profile, through the opt-in
 * resolver it already calls (W8b, W9) — so My classes lists private classes
 * and the clash check sees them without a new reader of that resolver.
 * Nothing here is ever read for, or shown to, a branch. The clash check reads
 * the classes through `loadMyClasses` (`./clashes.ts`). Every read is per
 * profile: one `centerId` and that profile's id (rule 1), unioned in memory.
 */

function profileOf({ ctx, student }: StudentBranch, locale: string): ProfileAt {
  return {
    centerId: ctx.center.id,
    centerName: branchName(ctx.center, locale),
    studentProfileId: student.studentProfileId,
    timeZone: centreTimeZone(ctx.settings),
    privateClass: ctx.center.kind === "PERSONAL",
  };
}

async function studentProfiles(userId: string, locale: string): Promise<ProfileAt[]> {
  return (await studentBranches(userId)).map((branch) => profileOf(branch, locale));
}

/** Every running class this student is ACTIVE in, across every branch and private class, soonest next session first. */
export async function loadMyClasses(userId: string, now: Date, locale: string): Promise<MyClassItem[]> {
  const profiles = await studentProfiles(userId, locale);
  const perProfile = await Promise.all(profiles.map((profile) => myClassesAt(profile, now, locale)));
  return perProfile.flat().sort(byNextSession);
}

function byNextSession(a: MyClassItem, b: MyClassItem): number {
  if (!a.nextSession || !b.nextSession) return a.nextSession ? -1 : b.nextSession ? 1 : 0;
  return a.nextSession.date.getTime() - b.nextSession.date.getTime() || a.nextSession.startTime.localeCompare(b.nextSession.startTime);
}

/** An exam or homework on the class page: titles and times only — never a score or an answer (rule 11). */
export type MyClassAssessment = {
  id: string;
  type: "EXAM" | "HOMEWORK";
  title: string;
  state: "UPCOMING" | "OPEN" | "IN_PROGRESS" | "SUBMITTED";
  windowStart: Date | null;
  windowEnd: Date | null;
  deadline: Date | null;
  /** The session's frozen zone, else the branch's. */
  timeZone: string;
};

const NOT_CLOSED = new Set(["UPCOMING", "OPEN", "IN_PROGRESS", "SUBMITTED"]);

/**
 * One class's page for this student — null unless they are ACTIVE in it at
 * that branch (or private class). Its exams and homework are the student's own
 * list (`listStudentAssessments`, the same reveal rules), narrowed to this
 * class and to what has not closed, and copied field by field into a shape
 * that has no score.
 */
export async function loadMyClass(
  userId: string,
  centerId: string,
  classGroupId: string,
  now: Date,
  locale: string,
): Promise<{ detail: MyClassDetail; exams: MyClassAssessment[]; homework: MyClassAssessment[] } | null> {
  const profile = (await studentProfiles(userId, locale)).find((entry) => entry.centerId === centerId);
  if (!profile) return null;
  const detail = await myClassDetailAt(profile, classGroupId, now, locale);
  if (!detail) return null;
  const items = await listStudentAssessments(
    prisma,
    { centerId: profile.centerId, studentProfileId: profile.studentProfileId, userId },
    now,
    { classGroupId },
  );
  const open: MyClassAssessment[] = items
    .filter((item) => NOT_CLOSED.has(item.state))
    .map((item) => ({
      id: item.id,
      type: item.type,
      title: item.title,
      state: item.state as MyClassAssessment["state"],
      windowStart: item.windowStart,
      windowEnd: item.windowEnd,
      deadline: item.deadline,
      timeZone: item.timeZone ?? profile.timeZone,
    }));
  const when = (item: MyClassAssessment) => (item.type === "EXAM" ? item.windowStart : item.deadline)?.getTime() ?? 0;
  return {
    detail,
    exams: open.filter((item) => item.type === "EXAM").sort((a, b) => when(a) - when(b)),
    homework: open.filter((item) => item.type === "HOMEWORK").sort((a, b) => when(a) - when(b)),
  };
}
