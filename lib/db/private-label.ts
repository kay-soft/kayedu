import type { Prisma, PrismaClient } from "@prisma/client";

// Relative imports on purpose — `check:private-students` runs this module
// outside the Next.js runtime.
import { localDisplayName } from "../person-name.ts";
import { foldSearchText, fullNameWhere } from "../search.ts";
import { namedToBranch, onceIsPrivate } from "./family-access.ts";
import { scopedWhere } from "./tenant-scope.ts";

/**
 * ADD6 (D-ADD6-4) — **what a branch is told about a teacher's private student:
 * whose they are, and nothing else.** "Private student of Mr Ahmed" beside their
 * name, "Mr Ahmed contacts this student." where a phone would be, and "Same name"
 * on two students who may be one person.
 *
 * The branch's own rows only: ids, its own names of its teachers, its own names of
 * its students. No contact is read here — the teacher's copy is behind
 * `lib/db/private-contacts.ts`, which nothing a branch opens may reach.
 */

type Db = PrismaClient | Prisma.TransactionClient;

/** The teachers' names, in the reader's language. Empty: the teacher's account is gone. */
export type PrivateOf = { teachers: string[] };

/**
 * The same for rows a page has already read whole: nothing is asked when none of
 * them is private, so the desk's queue is not a query slower (decision 5).
 */
export async function privateLabels(
  db: Db,
  centerId: string,
  rows: readonly { id: string; privateAt: Date | null }[],
  locale: string,
): Promise<Map<string, PrivateOf>> {
  return privateStudentsAmong(db, centerId, rows.flatMap((row) => (row.privateAt ? [row.id] : [])), locale);
}

/** Which of these students of the branch are private, and whose. Ordinary ones are absent. */
export async function privateStudentsAmong(
  db: Db,
  centerId: string,
  studentProfileIds: readonly string[],
  locale: string,
): Promise<Map<string, PrivateOf>> {
  const ids = [...new Set(studentProfileIds)];
  if (ids.length === 0) return new Map();
  const rows = await db.studentProfile.findMany({
    where: scopedWhere(centerId, { id: { in: ids }, privateAt: { not: null } }),
    select: { id: true, privateTeachers: { select: { teacherUserId: true }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] } },
  });
  if (rows.length === 0) return new Map();
  const names = await teacherNames(db, centerId, rows.flatMap((row) => row.privateTeachers.map((teacher) => teacher.teacherUserId)), locale);
  return new Map(rows.map((row) => [row.id, { teachers: row.privateTeachers.flatMap((teacher) => names.get(teacher.teacherUserId) ?? []) }]));
}

/** The same for one student: null for an ordinary student of the branch, or one who is not here. */
export async function privateStudentOf(db: Db, centerId: string, studentProfileId: string, locale: string): Promise<PrivateOf | null> {
  return (await privateStudentsAmong(db, centerId, [studentProfileId], locale)).get(studentProfileId) ?? null;
}

/** The branch's own names of its teachers — one who has left keeps the name the branch has on file. */
async function teacherNames(db: Db, centerId: string, userIds: string[], locale: string): Promise<Map<string, string>> {
  if (userIds.length === 0) return new Map();
  const rows = await db.membership.findMany({
    where: scopedWhere(centerId, { userId: { in: [...new Set(userIds)] }, role: "TEACHER" as const }),
    select: {
      userId: true,
      firstName: true,
      lastName: true,
      firstNameAr: true,
      lastNameAr: true,
      user: { select: { firstName: true, lastName: true, firstNameAr: true, lastNameAr: true } },
    },
  });
  return new Map(rows.map((row) => [row.userId, localDisplayName(row, row.user, locale)]));
}

/**
 * **"Same name"** (decision 4): of these students, the active ones whose name —
 * in English or in Arabic — and grade are another active student's here, when at
 * least one of the two is private. Worked out on read: a corrected name or grade
 * takes it away. Two ordinary students are the branch's own to tell apart, as
 * before. Names are compared as every search compares them (`foldSearchText`).
 */
export async function sameNameAmong(db: Db, centerId: string, studentProfileIds: readonly string[]): Promise<Set<string>> {
  const ids = [...new Set(studentProfileIds)];
  if (ids.length === 0) return new Set();
  const any = await db.studentProfile.findFirst({ where: scopedWhere(centerId, { privateAt: { not: null }, active: true }), select: { id: true } });
  if (!any) return new Set();

  const select = { id: true, gradeId: true, privateAt: true, firstName: true, lastName: true, firstNameAr: true, lastNameAr: true } as const;
  const asked = await db.studentProfile.findMany({ where: scopedWhere(centerId, { id: { in: ids }, active: true, gradeId: { not: null } }), select });
  const keys = [...new Set(asked.flatMap(nameKeys))];
  if (keys.length === 0) return new Set();
  const others = await db.studentProfile.findMany({
    where: scopedWhere(centerId, {
      active: true,
      gradeId: { in: [...new Set(asked.flatMap((row) => row.gradeId ?? []))] },
      ...fullNameWhere(keys),
    }),
    select,
  });
  const byKey = new Map<string, typeof others>();
  for (const row of others) {
    for (const key of nameKeys(row)) byKey.set(`${row.gradeId}:${key}`, [...(byKey.get(`${row.gradeId}:${key}`) ?? []), row]);
  }
  return new Set(
    asked
      .filter((row) =>
        nameKeys(row).some((key) =>
          (byKey.get(`${row.gradeId}:${key}`) ?? []).some((other) => other.id !== row.id && (row.privateAt !== null || other.privateAt !== null)),
        ),
      )
      .map((row) => row.id),
  );
}

/** A student's full name in each language they have one in, folded. */
function nameKeys(row: { firstName: string | null; lastName: string | null; firstNameAr: string | null; lastNameAr: string | null }): string[] {
  const pairs = [[row.firstName, row.lastName], [row.firstNameAr, row.lastNameAr]];
  return pairs.flatMap(([first, last]) => (first && last ? [foldSearchText(`${first} ${last}`)] : [])).filter((key) => key !== "");
}

/**
 * **A parent of a private student is not named to the branch** (decision 1: it
 * gets no parent). Of these deeds on a student's record, the ones done by someone
 * the branch knows only as that student's parent: not staff here, and not the
 * student. The Audit trail and the consent card then say "A parent". ADD7
 * (D-ADD7-16): so does what they did before the student became the center's own,
 * and what a parent does whom only the teacher's number let in (`namedToBranch`).
 */
export async function byUnnamedParent(
  db: Db,
  centerId: string,
  deeds: readonly { id: string; actorUserId: string; studentProfileId: string; at: Date }[],
): Promise<Set<string>> {
  if (deeds.length === 0) return new Set();
  const [records, staff] = await Promise.all([
    onceIsPrivate(db, centerId, deeds.map((deed) => deed.studentProfileId)),
    db.membership.findMany({ where: scopedWhere(centerId, { userId: { in: [...new Set(deeds.map((deed) => deed.actorUserId))] } }), select: { userId: true } }),
  ]);
  const here = new Set(staff.map((row) => row.userId));
  return new Set(
    deeds.flatMap((deed) => {
      const record = records.get(deed.studentProfileId);
      if (!record || record.userId === deed.actorUserId || here.has(deed.actorUserId)) return [];
      const before = record.privateEndedAt !== null && deed.at < record.privateEndedAt;
      return before || !namedToBranch(record, deed.actorUserId) ? [deed.id] : [];
    }),
  );
}

/** How many private students of this teacher are at this branch — a number for the teacher's page, no names. */
export function privateStudentCount(db: Db, centerId: string, teacherUserId: string): Promise<number> {
  return db.privateStudentTeacher.count({ where: scopedWhere(centerId, { teacherUserId, studentProfile: { privateAt: { not: null } } }) });
}
