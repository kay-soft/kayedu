import type { Prisma } from "@prisma/client";
// Relative import on purpose: `claimStudentCode` is exercised directly by
// `npm run check:people` outside the Next.js runtime, so this module and
// everything it pulls in must stay resolvable without the `@/` alias (same
// reasoning as lib/identity.ts).
import type { ScopedDb } from "@/lib/db/scoped";
import { CATALOG_OVERRIDE_SELECT } from "../catalog.ts";

/**
 * Student & teacher policies that are neither scoping primitives nor UI: how
 * a student code is minted, what a list row reads, and what makes a person
 * undeletable. (How they are searched is `lib/search.ts`, AA14.) Everything
 * here goes through `ScopedDb` or takes a `centerId` explicitly, so it stays
 * centerId-filtered by construction.
 */

/** Where auto-generated codes start (docs/01-data-model.md §6). */
const FIRST_STUDENT_CODE = 1001;

/**
 * Claims the next student code for a center, race-free, and creates the
 * `StudentProfile` in the same transaction.
 *
 * The code is **never typed by staff** — it is a per-center sequence backed
 * by a `StudentCodeCounter` row. A single `INSERT … ON CONFLICT DO UPDATE …
 * RETURNING` claims the next value atomically (Postgres serializes concurrent
 * upserts on the same row via the primary-key lock), so two receptionists
 * registering at once still get consecutive, non-colliding codes. Running it
 * inside the caller's transaction — alongside the `StudentProfile` write, and
 * the new-person `User` write when there is one — means a rollback for any
 * other reason (a validation failure, a later constraint violation) undoes
 * the claim too: a crash never burns a code into a permanent gap.
 */
export async function claimStudentCode(
  tx: Prisma.TransactionClient,
  centerId: string,
): Promise<string> {
  const rows = await tx.$queryRaw<{ code: number }[]>`
    INSERT INTO "StudentCodeCounter" ("centerId", "next")
    VALUES (${centerId}, ${FIRST_STUDENT_CODE + 1})
    ON CONFLICT ("centerId")
    DO UPDATE SET "next" = "StudentCodeCounter"."next" + 1
    RETURNING "next" - 1 AS code
  `;
  return String(rows[0].code);
}

/**
 * Fields a list row actually renders — never the whole `User`/`Grade` row.
 * `firstName`/`lastName` are the **local** name (docs/01 §6); `user` is kept
 * only as the fallback for a record whose local name was never seeded (see
 * `lib/person-name.ts` `localPersonName()`).
 *
 * A function of `centerId`, not a static object (M13): `grade` carries a
 * nested, centre-scoped `selections` lookup so the grade shown resolves this
 * centre's own rename when it has one (`lib/catalog.ts`'s
 * `catalogLabelWithSelection`) — no schema field freezes a catalog name.
 */
export function studentListSelect(centerId: string) {
  return {
    id: true,
    // T7: the session page matches a profile to its booking (a booking names the global User).
    userId: true,
    studentCode: true,
    active: true,
    // ADD6: a teacher's private student — the page then asks whose (`lib/db/private-label.ts`).
    privateAt: true,
    firstName: true,
    lastName: true,
    firstNameAr: true,
    lastNameAr: true,
    email: true,
    phone: true,
    altPhone: true,
    parentPhone: true,
    gradeId: true,
    // AA9 (T1): whether a login is behind the record ("KayEdu account: Linked") — never the account itself.
    user: { select: { firstName: true, lastName: true, firstNameAr: true, lastNameAr: true, authId: true } },
    grade: {
      select: {
        nameAr: true,
        nameEn: true,
        selections: { where: { centerId }, select: CATALOG_OVERRIDE_SELECT, take: 1 },
      },
    },
    educationSystem: {
      select: {
        nameAr: true,
        nameEn: true,
        selections: { where: { centerId }, select: CATALOG_OVERRIDE_SELECT, take: 1 },
      },
    },
  } satisfies Prisma.StudentProfileSelect;
}

export const TEACHER_LIST_SELECT = {
  id: true,
  userId: true,
  active: true,
  firstName: true,
  lastName: true,
  firstNameAr: true,
  lastNameAr: true,
  phone: true,
  email: true,
  user: { select: { firstName: true, lastName: true, firstNameAr: true, lastNameAr: true } },
} satisfies Prisma.MembershipSelect;

/**
 * Money and attendance history are append-only (CLAUDE.md rule 2), so a
 * student who has ever been on a roster is deactivated, never deleted. D-W31:
 * the same for a student with an exam or homework attempt, which the delete
 * would otherwise take with it.
 */
export async function studentDeleteBlockers(
  db: ScopedDb,
  studentProfileId: string,
): Promise<number> {
  const [attendees, payments, attempts] = await Promise.all([
    db.attendees.count({ studentProfileId }),
    db.payments.count({ studentProfileId }),
    db.assessmentAttempts.countForStudent(studentProfileId),
  ]);
  return attendees + payments + attempts;
}

/**
 * A teacher who already carries classes or sessions here is deactivated, not
 * deleted — the schedule and its history must keep resolving. D-W31: the same
 * for a teacher who owns an exam or homework, which the delete would otherwise
 * take with it, students' attempts included.
 */
export async function teacherDeleteBlockers(
  db: ScopedDb,
  teacherUserId: string,
): Promise<number> {
  const [classes, sessions, assessments] = await Promise.all([
    db.classGroups.count({ teacherId: teacherUserId }),
    db.sessions.count({ teacherId: teacherUserId }),
    db.assessmentAttempts.countOwnedByTeacher(teacherUserId),
  ]);
  return classes + sessions + assessments;
}

