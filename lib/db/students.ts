import type { Prisma } from "@prisma/client";
// Relative import on purpose: `claimStudentCode` is exercised directly by
// `npm run check:people` outside the Next.js runtime, so this module and
// everything it pulls in must stay resolvable without the `@/` alias (same
// reasoning as lib/identity.ts).
import { looksLikePhone, phoneSearchDigits } from "../phone.ts";
import type { ScopedDb } from "@/lib/db/scoped";
import { CATALOG_OVERRIDE_SELECT } from "../catalog.ts";
import { likeSearchToken } from "../like.ts";

/**
 * Student & teacher policies that are neither scoping primitives nor UI: how
 * a student code is minted, how the lists are searched, and what makes a
 * person undeletable. Everything here goes through `ScopedDb` or takes a
 * `centerId` explicitly, so it stays centerId-filtered by construction.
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
    firstName: true,
    lastName: true,
    firstNameAr: true,
    lastNameAr: true,
    email: true,
    phone: true,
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

/** The typed words — one word when the whole query is written like a phone. Y19: shared with the admin's Users search. */
export function searchWords(query: string): string[] {
  const trimmed = query.trim();
  if (trimmed !== "" && looksLikePhone(trimmed)) return [trimmed.replace(/\s+/g, "")];
  return trimmed.split(/\s+/).filter(Boolean);
}

/** A phone-shaped token's `contains` filter on a stored E.164 column, or null. Y19: shared with the admin's Users search. */
export function phoneContains(token: string): { contains: string } | null {
  if (!looksLikePhone(token)) return null;
  const digits = phoneSearchDigits(token);
  return digits === "" ? null : { contains: digits };
}

/**
 * Reception searches by code, name or phone (spec §4.1 item 8). Each typed
 * word must match somewhere, so "ahmed 1004" finds Ahmed with code 1004.
 * Matches this center's **local** name/contact first — what the row actually
 * displays — plus the global `User` name as a fallback for a record whose
 * local name was never seeded, and the parent's contact.
 *
 * Phones (U4): a query written like a phone is one token however it is spaced
 * ("0101 234" = "+20101234"), searched by `phoneSearchDigits` against the
 * stored E.164 column — the national digits, so any prefix or tail matches.
 */
export function studentSearchWhere(
  query: string,
  /**
   * AA2 — the record's own fields only. For a PERSONAL workspace: its teacher
   * never sees the account behind a linked student (W8b), so a search must not
   * confirm that account's name either.
   */
  { ownRecordOnly = false }: { ownRecordOnly?: boolean } = {},
): Prisma.StudentProfileWhereInput | undefined {
  // SEC-61: LIKE pattern characters removed — Prisma cannot escape them. A
  // query that was only such characters matches nobody, never everyone.
  const typed = searchWords(query);
  const tokens = typed.map(likeSearchToken).filter(Boolean).slice(0, 5);
  if (typed.length === 0) return undefined;
  if (tokens.length === 0) return { id: { in: [] } };

  return {
    AND: tokens.map((token) => {
      const contains = { contains: token, mode: "insensitive" as const };
      const phone = phoneContains(token);

      return {
        OR: [
          { studentCode: contains },
          // Z12 (D-Z12): a person is found by either of their names.
          { firstName: contains },
          { lastName: contains },
          { firstNameAr: contains },
          { lastNameAr: contains },
          ...(ownRecordOnly
            ? []
            : [
                { user: { firstName: contains } },
                { user: { lastName: contains } },
                { user: { firstNameAr: contains } },
                { user: { lastNameAr: contains } },
              ]),
          { parentFirstName: contains },
          { parentLastName: contains },
          { parentFirstNameAr: contains },
          { parentLastNameAr: contains },
          ...(phone ? [{ phone }, { parentPhone: phone }] : []),
        ],
      };
    }),
  };
}

/** The teacher-list equivalent — this center's local name/contact, or the fallback. */
export function teacherSearchWhere(
  query: string,
): Prisma.MembershipWhereInput | undefined {
  // SEC-61: LIKE pattern characters removed — Prisma cannot escape them. A
  // query that was only such characters matches nobody, never everyone.
  const typed = searchWords(query);
  const tokens = typed.map(likeSearchToken).filter(Boolean).slice(0, 5);
  if (typed.length === 0) return undefined;
  if (tokens.length === 0) return { id: { in: [] } };

  return {
    AND: tokens.map((token) => {
      const contains = { contains: token, mode: "insensitive" as const };
      const phone = phoneContains(token);

      return {
        OR: [
          // Z12 (D-Z12): a person is found by either of their names.
          { firstName: contains },
          { lastName: contains },
          { firstNameAr: contains },
          { lastNameAr: contains },
          { user: { firstName: contains } },
          { user: { lastName: contains } },
          { user: { firstNameAr: contains } },
          { user: { lastNameAr: contains } },
          { email: contains },
          ...(phone ? [{ phone }] : []),
        ],
      };
    }),
  };
}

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

