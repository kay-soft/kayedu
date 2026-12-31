import type { Prisma, PrismaClient } from "@prisma/client";

// Relative imports on purpose — the gates run this module outside the Next.js
// runtime.
import { lastReleaseOf, writtenSince } from "./phone-release.ts";

/**
 * ADD7 (D-ADD7-2, -3) — **the door in the wall.** The numbers a teacher types for
 * their private students are read by one file, the teacher's own
 * (`lib/db/private-contacts.ts`), and nothing a branch opens may reach it. An
 * account's question "Is this you?", a parent's link and a new student's form must
 * still know **whose record a number is written for**. They ask here: a number goes
 * in, ids and a moment come out — never a number, an email or a name. The database
 * answers through two functions of its own (`kayedu_private_numbers`,
 * `kayedu_keeps_contact`), so this file may be read from anywhere.
 *
 * **What a teacher's number may do (D-ADD7-3).** It links somebody only while
 * everything on that record is that teacher's own (`onlyTheirs`), asked on the
 * locked record inside the linking transaction. The student who joined anything else
 * at the branch, now or once, is linked by the branch's own number only.
 */

type Db = PrismaClient | Prisma.TransactionClient;

/** Which of the teacher's numbers: the student's own, or one of the two of the parents. */
export type NumberField = "phone" | "parentPhone" | "parentAltPhone";
export const PARENT_FIELDS: readonly NumberField[] = ["parentPhone", "parentAltPhone"];

/** One private record a number is written for, and by which teacher. */
export type PrivateNumber = {
  centerId: string;
  studentProfileId: string;
  teacherUserId: string;
  field: NumberField;
  writtenAt: Date | null;
};

/**
 * The private records this number is written for. A number KayEdu released counts
 * only as written after the release, as everywhere (GO2). `asking`: only where it may
 * ask and open — its teacher still teaches there, and typed it while they might.
 */
export async function privateNumbersWith(
  db: Db,
  phone: string,
  options: { fields: readonly NumberField[]; centerId?: string; asking: boolean },
): Promise<PrivateNumber[]> {
  const rows = await db.$queryRaw<(PrivateNumber & { asks: boolean })[]>`
    SELECT * FROM public.kayedu_private_numbers(${phone}::text, ${options.centerId ?? null}::text)`;
  const found = rows.filter((row) => options.fields.includes(row.field) && (!options.asking || row.asks));
  if (found.length === 0) return [];
  const since = writtenSince(await lastReleaseOf(db, phone));
  return found
    .filter((row) => !since || (row.writtenAt !== null && row.writtenAt > since.gt))
    .map(({ centerId, studentProfileId, teacherUserId, field, writtenAt }) => ({ centerId, studentProfileId, teacherUserId, field, writtenAt }));
}

/** One record, and the teacher the question is about. */
export type TheirRecord = { centerId: string; studentProfileId: string; teacherUserId: string };

/**
 * **Decision 3: whether everything on this record is this teacher's own** — every
 * enrolment, request, booking, attendance, payment, sale and exam, ended ones too —
 * and nobody else brought the student. A session counts as theirs when they teach it
 * and, of a class, the class is theirs as well. One question to the database.
 *
 * Asked with the record locked (`FOR UPDATE`): each of these rows points at it or at
 * its person, so one that is being written waits, or came first and is seen.
 */
export async function onlyTheirs(db: Db, { centerId, studentProfileId, teacherUserId }: TheirRecord): Promise<boolean> {
  const [row] = await db.$queryRaw<{ other: boolean }[]>`
    SELECT (
      EXISTS (SELECT 1 FROM "PrivateStudentTeacher" t
              WHERE t."studentProfileId" = p."id" AND t."teacherUserId" <> ${teacherUserId})
      OR EXISTS (SELECT 1 FROM "Enrollment" e JOIN "ClassGroup" g ON g."id" = e."classGroupId"
                 WHERE e."studentProfileId" = p."id" AND g."teacherId" <> ${teacherUserId})
      OR EXISTS (SELECT 1 FROM "Reservation" r JOIN "ClassGroup" g ON g."id" = r."classGroupId"
                 WHERE r."centerId" = p."centerId" AND r."studentId" = p."userId" AND g."teacherId" <> ${teacherUserId})
      OR EXISTS (SELECT 1 FROM "SessionBooking" b JOIN "Session" s ON s."id" = b."sessionId" LEFT JOIN "ClassGroup" g ON g."id" = s."classGroupId"
                 WHERE b."centerId" = p."centerId" AND b."studentId" = p."userId"
                   AND (s."teacherId" <> ${teacherUserId} OR g."teacherId" <> ${teacherUserId}))
      OR EXISTS (SELECT 1 FROM "SessionAttendee" a JOIN "Session" s ON s."id" = a."sessionId" LEFT JOIN "ClassGroup" g ON g."id" = s."classGroupId"
                 WHERE a."studentProfileId" = p."id"
                   AND (s."teacherId" <> ${teacherUserId} OR g."teacherId" <> ${teacherUserId}))
      OR EXISTS (SELECT 1 FROM "Payment" m WHERE m."studentProfileId" = p."id" AND m."teacherId" <> ${teacherUserId})
      OR EXISTS (SELECT 1 FROM "WorkbookSale" w WHERE w."studentProfileId" = p."id" AND w."teacherId" <> ${teacherUserId})
      OR EXISTS (SELECT 1 FROM "AssessmentAttempt" t JOIN "Assessment" x ON x."id" = t."assessmentId" JOIN "Membership" o ON o."id" = x."teacherMembershipId"
                 WHERE t."studentProfileId" = p."id" AND o."userId" <> ${teacherUserId})
    ) AS "other"
    FROM "StudentProfile" p
    WHERE p."id" = ${studentProfileId} AND p."centerId" = ${centerId}`;
  return row?.other === false;
}

/** Holds the record until the transaction ends: whatever would be written on it waits (`onlyTheirs`). */
export async function lockStudentRecord(tx: Prisma.TransactionClient, centerId: string, studentProfileId: string): Promise<void> {
  await tx.$queryRaw`SELECT "id" FROM "StudentProfile" WHERE "id" = ${studentProfileId} AND "centerId" = ${centerId} FOR UPDATE`;
}

/** Whether this teacher keeps a contact of their own for one of these students: yes or no (the notice of a cancelled session). */
export async function keepsOwnContact(db: Db, input: { centerId: string; teacherUserId: string; studentProfileIds: readonly string[] }): Promise<boolean> {
  if (input.studentProfileIds.length === 0) return false;
  const [row] = await db.$queryRaw<{ keeps: boolean }[]>`
    SELECT public.kayedu_keeps_contact(${input.centerId}::text, ${input.teacherUserId}::text, ${[...input.studentProfileIds]}::text[]) AS "keeps"`;
  return row?.keeps === true;
}
