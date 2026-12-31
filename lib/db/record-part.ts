import { Prisma } from "@prisma/client";

/**
 * ADD7 (D-ADD7-4, -5) — **the part of a child's record a parent may see.** Most
 * parents see all of it: `null`. A parent who came in through a number a teacher
 * typed for their private student sees that teacher's classes and sessions and
 * nothing else of the record, also after the child joins somebody else's class.
 *
 * Which part a link opens is `partOpened`'s (lib/db/family-access.ts). This file
 * says what a part holds, once, for every reader of the parent portal:
 *
 * - a class: its teacher;
 * - a session: its class's teacher — a stand-in changes nothing — and a one-time
 *   session's own;
 * - an exam or homework: the teacher who owns it;
 * - a workbook or a code: the teacher it is sold for.
 *
 * Every reader puts its part into the query beside `centerId`, never on the page.
 */

/** `null`: the whole record. A list: only these teachers' classes and sessions. */
export type RecordPart = readonly string[] | null;

/** What a parent may see of nothing in particular: spread into an `AND`. */
const teachers = (part: readonly string[]) => ({ in: [...part] });

export function classPart(part: RecordPart | undefined): Prisma.ClassGroupWhereInput {
  return part ? { teacherId: teachers(part) } : {};
}

export function sessionPart(part: RecordPart | undefined): Prisma.SessionWhereInput {
  return part ? { OR: [{ classGroup: { teacherId: teachers(part) } }, { classGroupId: null, teacherId: teachers(part) }] } : {};
}

export function assessmentPart(part: RecordPart | undefined): Prisma.AssessmentWhereInput {
  return part ? { teacherMembership: { userId: teachers(part) } } : {};
}

export function salePart(part: RecordPart | undefined): Prisma.WorkbookSaleWhereInput {
  return part ? { teacherId: teachers(part) } : {};
}

/** The same rule for a raw query: `session` and `classGroup` are the aliases it joined them under. */
export function sessionPartSql(part: RecordPart | undefined, session: Prisma.Sql, classGroup: Prisma.Sql): Prisma.Sql {
  return part ? Prisma.sql`COALESCE(${classGroup}."teacherId", ${session}."teacherId") = ANY(${[...part]})` : Prisma.sql`TRUE`;
}

/** Whose session it is, by the same rule — what a notice about a child's session asks. */
export function teacherOfSession(session: { teacherId: string; classGroup: { teacherId: string } | null }): string {
  return session.classGroup?.teacherId ?? session.teacherId;
}
