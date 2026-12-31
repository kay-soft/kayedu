import { catalogLabelWithSelection } from "@/lib/catalog";
import { prisma } from "@/lib/db/client";
import { teacherDisplayNames } from "@/lib/db/discover";
import {
  classAttendanceSummary,
  nextClassSessions,
  studentActiveClass,
  studentActiveClasses,
  type AttendanceSummary,
  type StudentActiveClass,
} from "@/lib/db/student-classes";
import type { RecordPart } from "@/lib/db/record-part";
import { todayInTimezone, type WeeklySlotRow } from "@/lib/scheduling";
import { sessionLabelParts } from "@/lib/session-label";

/**
 * **My classes (Y17, D-Y17)** — one profile's classes, shaped for the list and
 * the class page. Shared by the student's pages (once per profile the student
 * holds, through the opt-in resolver, in `app/[locale]/(student)/student/classes/data.ts`)
 * and the parent's mirror (the selected child's own branch profile). Every
 * read is one `centerId` + `studentProfileId`. Nothing here reads money or an
 * assessment: the student's exams and homework are added by the student's
 * own page only (a parent sees none — D-W11, backlog entry 39).
 */

export type MyClassSession = { id: string; date: Date; startTime: string; endTime: string };

export type MyClassItem = {
  centerId: string;
  classGroupId: string;
  /** "English · Grade 10" — null parts dropped; empty when the class has neither. */
  subjectName: string | null;
  /** With its education system (AA4): "Grade 10 · IGCSE". */
  gradeName: string | null;
  /** The branch's name, or the workspace's for a private class. */
  centerName: string;
  privateClass: boolean;
  teacherName: string;
  slots: WeeklySlotRow[];
  startDate: Date;
  endDate: Date;
  nextSession: MyClassSession | null;
};

export type MyClassDetail = MyClassItem & {
  /** The next 3 sessions (REGULAR, still to come). */
  upcoming: MyClassSession[];
  attendance: AttendanceSummary;
};

export type ProfileAt = {
  centerId: string;
  centerName: string;
  studentProfileId: string;
  timeZone: string;
  privateClass: boolean;
  /** ADD7: a parent who may see only these teachers' classes of the record. */
  onlyTeachers?: RecordPart;
};

/** How many upcoming sessions the class page shows (D-Y17 item 2). */
export const MY_CLASS_UPCOMING_SHOWN = 3;

function toItem(
  profile: ProfileAt,
  row: StudentActiveClass,
  locale: string,
  names: Map<string, string>,
  nextSession: MyClassSession | null,
): MyClassItem {
  return {
    centerId: profile.centerId,
    classGroupId: row.id,
    subjectName: catalogLabelWithSelection(locale, row.subject),
    gradeName: sessionLabelParts(locale, { classGroup: row }).gradeName,
    centerName: profile.centerName,
    privateClass: profile.privateClass,
    teacherName: names.get(row.teacherId) ?? "—",
    slots: row.schedules,
    startDate: row.startDate,
    endDate: row.endDate,
    nextSession,
  };
}

/** Every running class this profile is ACTIVE in, each with its next session. */
export async function myClassesAt(profile: ProfileAt, now: Date, locale: string): Promise<MyClassItem[]> {
  const today = todayInTimezone(profile.timeZone, now);
  const rows = await studentActiveClasses(prisma, profile.centerId, profile.studentProfileId, today, profile.onlyTeachers);
  const classes = rows.map((row) => row.classGroup);
  const [names, next] = await Promise.all([
    teacherDisplayNames(prisma, profile.centerId, [...new Set(classes.map((row) => row.teacherId))], locale),
    Promise.all(
      classes.map((row) => nextClassSessions(prisma, profile.centerId, row.id, today, now, 1, profile.timeZone)),
    ),
  ]);
  return classes.map((row, index) => toItem(profile, row, locale, names, next[index][0] ?? null));
}

/** One class of this profile (null unless they are ACTIVE in it): its next 3 sessions and attendance. */
export async function myClassDetailAt(
  profile: ProfileAt,
  classGroupId: string,
  now: Date,
  locale: string,
): Promise<MyClassDetail | null> {
  const today = todayInTimezone(profile.timeZone, now);
  const row = await studentActiveClass(prisma, profile.centerId, profile.studentProfileId, classGroupId, today, profile.onlyTeachers);
  if (!row) return null;
  const [names, upcoming, attendance] = await Promise.all([
    teacherDisplayNames(prisma, profile.centerId, [row.teacherId], locale),
    nextClassSessions(prisma, profile.centerId, row.id, today, now, MY_CLASS_UPCOMING_SHOWN, profile.timeZone),
    classAttendanceSummary(prisma, profile.centerId, profile.studentProfileId, row.id),
  ]);
  return { ...toItem(profile, row, locale, names, upcoming[0] ?? null), upcoming, attendance };
}
