import type { Prisma, PrismaClient } from "@prisma/client";

// Relative imports on purpose — `check:private-students` runs this module
// outside the Next.js runtime.
import { assistantMayAt } from "./assistant-acting.ts";
import { lastReleaseOf, writtenSince } from "./phone-release.ts";
import { scopedWhere } from "./tenant-scope.ts";

/**
 * ADD6 (D-ADD6-3) — **the wall.** A teacher's own copy of a student's contact:
 * the phone, the second phone, the email and the parents. The branch's record of
 * the student does not have them, and never gets them from here.
 *
 * **This is the only file that reads or writes `TeacherStudentContact`**, and it
 * answers two people: the teacher whose copy it is, and their assistant with
 * `students.phones` (asked again on every read, `assistantMayAt`, so it ends with
 * the premium). `check:private-students` fails when anything a branch opens — a
 * page, a print, an export, an import, a notice, an audit row — reaches this file,
 * directly or through another one.
 *
 * What a copy says is the teacher's word: it never says whether the branch has a
 * number of its own, and nothing here writes a branch's record.
 */

type Db = PrismaClient | Prisma.TransactionClient;
type Tx = Prisma.TransactionClient;

/** Who asks: the teacher, or an assistant who acts for them. Both ids come from the session, never from a form. */
export type ContactViewer = { teacherUserId: string; assistantUserId?: string | null };

export type OwnContact = {
  firstName: string;
  lastName: string;
  firstNameAr: string | null;
  lastNameAr: string | null;
  phone: string | null;
  altPhone: string | null;
  email: string | null;
  parentFirstName: string | null;
  parentLastName: string | null;
  parentFirstNameAr: string | null;
  parentLastNameAr: string | null;
  parentPhone: string | null;
  parentAltPhone: string | null;
};

const CONTACT_SELECT = {
  firstName: true,
  lastName: true,
  firstNameAr: true,
  lastNameAr: true,
  phone: true,
  altPhone: true,
  email: true,
  parentFirstName: true,
  parentLastName: true,
  parentFirstNameAr: true,
  parentLastNameAr: true,
  parentPhone: true,
  parentAltPhone: true,
} as const satisfies Record<keyof OwnContact, true>;

/** What was typed: everything but the names may be left out. */
export type OwnContactInput = Pick<OwnContact, "firstName" | "lastName" | "firstNameAr" | "lastNameAr"> & Partial<OwnContact>;

/** Whether this viewer may read the teacher's copies at this branch, now. */
async function mayRead(db: Db, viewer: ContactViewer, centerId: string, now: Date): Promise<boolean> {
  if (!viewer.assistantUserId) return true;
  return assistantMayAt(db, {
    assistantUserId: viewer.assistantUserId,
    teacherUserId: viewer.teacherUserId,
    centerId,
    permission: "students.phones",
    now,
  });
}

/**
 * Keeps the teacher's copy for one student of a branch, on the add's own
 * transaction. Typed again, the new words replace the old ones; what is left
 * empty never erases what they had.
 */
export async function keepOwnContact(
  tx: Tx,
  input: { centerId: string; teacherUserId: string; studentProfileId: string; contact: OwnContactInput },
): Promise<void> {
  const { centerId, teacherUserId, studentProfileId } = input;
  const typed = Object.fromEntries(
    (Object.keys(CONTACT_SELECT) as (keyof OwnContact)[]).flatMap((key) => {
      const value = input.contact[key];
      return value === undefined || value === null || value === "" ? [] : [[key, value]];
    }),
  ) as Partial<OwnContact>;
  const { firstName, lastName } = input.contact;
  await tx.teacherStudentContact.upsert({
    where: { teacherUserId_studentProfileId: { teacherUserId, studentProfileId } },
    update: typed,
    create: { ...typed, firstName, lastName, teacherUserId, centerId, studentProfileId },
  });
}

/**
 * The student of **this branch** whom a phone typed by a teacher names through a
 * private copy: their own copy first, then another teacher's — of a private record
 * only. An id and nothing else: whose copy matched is never said. A number KayEdu
 * released counts only as written after the release, as everywhere (GO2).
 */
export async function studentByPrivatePhone(
  tx: Db,
  input: { centerId: string; teacherUserId: string; phone: string },
): Promise<{ own: string | null; other: string | null }> {
  const { centerId, teacherUserId, phone } = input;
  const since = writtenSince(await lastReleaseOf(tx, phone));
  const rows = await tx.teacherStudentContact.findMany({
    where: scopedWhere(centerId, {
      phone,
      studentProfileId: { not: null },
      ...(since ? { phoneWrittenAt: since } : {}),
      OR: [{ teacherUserId }, { studentProfile: { privateAt: { not: null } } }],
    }),
    select: { teacherUserId: true, studentProfileId: true, studentProfile: { select: { active: true } } },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  const first = (mine: boolean) => {
    const matches = rows.filter((row) => (row.teacherUserId === teacherUserId) === mine);
    return (matches.find((row) => row.studentProfile?.active) ?? matches[0])?.studentProfileId ?? null;
  };
  return { own: first(true), other: first(false) };
}

/** Their own students at this branch whom a whole phone names — what "Find" adds for the teacher (D-ADD6-11). */
export async function ownStudentIdsByPhone(db: Db, input: { centerId: string; teacherUserId: string; phone: string }): Promise<string[]> {
  const rows = await db.teacherStudentContact.findMany({
    where: scopedWhere(input.centerId, {
      teacherUserId: input.teacherUserId,
      studentProfileId: { not: null },
      OR: [{ phone: input.phone }, { altPhone: input.phone }],
    }),
    select: { studentProfileId: true },
    take: 8,
  });
  return rows.flatMap((row) => row.studentProfileId ?? []);
}

/** The teacher's copy for one student of one branch, or null: no copy, not theirs, or not for this viewer. */
export async function ownContactOf(
  db: Db,
  viewer: ContactViewer,
  input: { centerId: string; studentProfileId: string; now?: Date },
): Promise<OwnContact | null> {
  if (!(await mayRead(db, viewer, input.centerId, input.now ?? new Date()))) return null;
  return db.teacherStudentContact.findFirst({
    where: scopedWhere(input.centerId, { teacherUserId: viewer.teacherUserId, studentProfileId: input.studentProfileId }),
    select: CONTACT_SELECT,
  });
}

/** Which of these students the teacher keeps a copy for, with the phone — the class and session pages' column. */
export async function ownPhonesOf(
  db: Db,
  viewer: ContactViewer,
  input: { centerId: string; studentProfileIds: readonly string[]; now?: Date },
): Promise<Map<string, { phone: string | null; parentPhone: string | null }>> {
  if (input.studentProfileIds.length === 0) return new Map();
  const rows = await db.teacherStudentContact.findMany({
    where: scopedWhere(input.centerId, {
      teacherUserId: viewer.teacherUserId,
      studentProfileId: { in: [...input.studentProfileIds] },
    }),
    select: { studentProfileId: true, phone: true, parentPhone: true },
  });
  if (rows.length === 0 || !(await mayRead(db, viewer, input.centerId, input.now ?? new Date()))) return new Map();
  return new Map(rows.map((row) => [row.studentProfileId!, { phone: row.phone, parentPhone: row.parentPhone }]));
}

/** One contact the teacher can bring to a branch from somewhere else. */
export type ContactToBring = OwnContact & { id: string; studentProfileId: string | null; centerId: string | null };

/**
 * The teacher's own copies that are **not** of this branch, for "From my lists"
 * (D-ADD6-6). With `ids`, only those — asked again when they are sent: another
 * teacher's id finds nobody. With a phone only: a copy without one names nobody.
 */
export function ownContactsElsewhere(
  db: Db,
  input: { teacherUserId: string; centerId: string; ids?: readonly string[]; take: number },
): Promise<ContactToBring[]> {
  return db.teacherStudentContact.findMany({
    where: {
      teacherUserId: input.teacherUserId,
      phone: { not: null },
      // Null: the branch it was at is gone. `not` alone would leave those out.
      OR: [{ centerId: null }, { centerId: { not: input.centerId } }],
      ...(input.ids ? { id: { in: [...input.ids] } } : {}),
    },
    select: { id: true, studentProfileId: true, centerId: true, ...CONTACT_SELECT },
    orderBy: [{ firstName: "asc" }, { lastName: "asc" }, { id: "asc" }],
    take: input.take,
  });
}

/** How many students the teacher keeps a contact for — counts only, for their own page. */
export function countOwnContacts(db: Db, teacherUserId: string): Promise<number> {
  return db.teacherStudentContact.count({ where: { teacherUserId } });
}
