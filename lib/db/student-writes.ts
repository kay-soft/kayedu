import { createHash } from "node:crypto";

import type { Prisma, PrismaClient } from "@prisma/client";

// Relative imports on purpose — `npm run check:people` runs this module (and
// the import that calls it) outside the Next.js runtime.
import { writeAuditRow } from "./audit-row.ts";
import { linkParentsOfProfile, type AutoLinkOutcome } from "./family-auto-link.ts";
import { MatchGoneError, createPerson, isStillLinkable } from "./identity.ts";
import { WRITE_TRANSACTION_OPTIONS } from "./session-lifecycle.ts";
import { claimStudentCode } from "./students.ts";
import { isUniqueViolation } from "./teacher-membership.ts";
import { scopedData, scopedWhere } from "./tenant-scope.ts";
import type { PersonNameInput } from "../person-name.ts";

type Tx = Prisma.TransactionClient;

// ── One form, one student (D-BUG3-13) ───────────────────────────────────────

/**
 * The id of the student a form registers: made from the form's own number
 * (`MutationIdField`) and the branch, so the same form sent again — a double
 * press, a lost answer, "Try again" — names the same record, and the primary
 * key refuses a second one. A form at another branch names another record.
 */
export function studentIdForForm(centerId: string, mutationId: string): string {
  const hash = createHash("sha256").update(`student-form:${centerId}:${mutationId}`).digest("hex");
  const variant = ((parseInt(hash[16]!, 16) & 0x3) | 0x8).toString(16);
  return [hash.slice(0, 8), hash.slice(8, 12), `8${hash.slice(13, 16)}`, `${variant}${hash.slice(17, 20)}`, hash.slice(20, 32)].join("-");
}

/** The student this form already registered at this branch, or null. */
export async function studentOfForm(db: PrismaClient | Tx, centerId: string, mutationId: string): Promise<string | null> {
  const row = await db.studentProfile.findFirst({
    where: scopedWhere(centerId, { id: studentIdForForm(centerId, mutationId) }),
    select: { id: true },
  });
  return row?.id ?? null;
}

/**
 * Registers the student of one form, once. `write` runs in one transaction and
 * creates the record under the id it is given (or answers with a record that
 * was here before). Two sends at the same moment: the second is refused by the
 * key, leaves nothing behind, and gets the first one's student.
 *
 * The place — a session, a class — comes **after** this commits, in its own
 * transaction: a refused place never takes the student or the audit row away.
 */
export async function registerStudentOnce(
  db: PrismaClient,
  form: { centerId: string; mutationId: string },
  write: (tx: Tx, id: string) => Promise<{ id: string }>,
): Promise<{ id: string; registered: boolean }> {
  const id = studentIdForForm(form.centerId, form.mutationId);
  const sent = await studentOfForm(db, form.centerId, form.mutationId);
  if (sent) return { id: sent, registered: true };
  try {
    const student = await db.$transaction((tx) => write(tx, id), WRITE_TRANSACTION_OPTIONS);
    return { id: student.id, registered: student.id === id };
  } catch (error) {
    if (isUniqueViolation(error) && (await studentOfForm(db, form.centerId, form.mutationId))) return { id, registered: true };
    throw error;
  }
}

/** Runs a placing again, once, when another send of the same form got there first — it then sees that one's row. */
export async function placeAgainOnRace<T>(place: () => Promise<T>): Promise<T> {
  try {
    return await place();
  } catch (error) {
    // A raw INSERT (createAttendance) reports the same refusal as P2010 + 23505.
    const raw = (error as { code?: string; meta?: { code?: string } } | null) ?? {};
    if (!isUniqueViolation(error) && !(raw.code === "P2010" && raw.meta?.code === "23505")) throw error;
    return place();
  }
}

/** What a new record holds beside its branch, its person and its code. */
type StudentRecordData = Omit<Prisma.StudentProfileUncheckedCreateInput, "id" | "centerId" | "userId" | "studentCode">;

/**
 * A new student's record at this branch **and its `student.create` audit row**,
 * on one transaction: neither is ever there without the other. The code is
 * claimed race-free (`claimStudentCode`), so a rollback never burns one.
 */
export async function writeStudentRecord(
  tx: Tx,
  input: {
    centerId: string;
    actorUserId: string;
    userId: string;
    /** The form's own id (`registerStudentOnce`); absent for an import. */
    id?: string;
    data: StudentRecordData;
    /** Attached to a person who already existed. */
    linked: boolean;
    /** Where it was made, for the audit row: ids and fixed words only. */
    from?: { via: "import" | "private" | "link" } | { sessionId: string };
  },
): Promise<{ id: string; userId: string; studentCode: string }> {
  const studentCode = await claimStudentCode(tx, input.centerId);
  const profile = await tx.studentProfile.create({
    data: scopedData(input.centerId, { ...input.data, ...(input.id ? { id: input.id } : {}), userId: input.userId, studentCode }),
    select: { id: true, userId: true, studentCode: true },
  });
  await writeAuditRow(tx, {
    centerId: input.centerId,
    actorUserId: input.actorUserId,
    action: "student.create",
    entityType: "StudentProfile",
    entityId: profile.id,
    after: { userId: profile.userId, studentCode: profile.studentCode, linked: input.linked, ...input.from },
  });
  return profile;
}

/**
 * **The one writer of a new branch student (AA9, D-AA9).** The Add student
 * form (`createStudentAction`) and the Excel import (`lib/db/people-import.ts`)
 * both call it, on their own transaction — never a second spelling of how a
 * student is created. In one transaction, in this order:
 *
 * 1. the person — the matched existing `User` when the caller confirmed a link
 *    (rule 4: a match by global email only), else a new one (`createPerson`,
 *    which copies no contact another person holds);
 * 2. the student code, this branch's `StudentProfile` — its own name, contact,
 *    grade, system and parent contact (rule 4), complete at creation (M18) —
 *    and `student.create`, audited (`writeStudentRecord`);
 * 3. the parent-phone link (T8, `linkParentsOfProfile`) — nothing when the
 *    flag is off or no account holds the phone; it never fails the add.
 *
 * The caller has checked `student.manage`, resolved the grade and system in
 * this branch, and run `resolveContact` (the duplicate rules).
 */
export type NewStudentRecord = {
  /** The local name to store — `seedLocalName`'s answer for a link. */
  name: PersonNameInput;
  /** What was typed — a new person is created from it. */
  typed: PersonNameInput & { email: string | null; phone: string | null; altPhone: string | null };
  gradeId: string | null;
  educationSystemId: string | null;
  parentFirstName: string | null;
  parentLastName: string | null;
  parentFirstNameAr: string | null;
  parentLastNameAr: string | null;
  parentPhone: string | null;
  parentAltPhone: string | null;
  locale: string;
};

export async function writeNewStudent(
  tx: Tx,
  input: {
    centerId: string;
    actorUserId: string;
    /** The confirmed existing person (a linkable match), or null for a new one. */
    linkUserId: string | null;
    record: NewStudentRecord;
    /** The form's own id (`registerStudentOnce`). */
    id?: string;
    /** Recorded on the audit row only for an import (the form's row is unchanged). */
    via?: "import";
  },
): Promise<{ id: string; userId: string; studentCode: string; autoLink: AutoLinkOutcome }> {
  const { record } = input;
  // UI2 (D-UI2-1): a sign-up may have become this person since the match.
  if (input.linkUserId && !(await isStillLinkable(tx, input.linkUserId, record.typed.email))) throw new MatchGoneError();
  const personId =
    input.linkUserId ??
    (
      await createPerson(
        {
          firstName: record.typed.firstName,
          lastName: record.typed.lastName,
          firstNameAr: record.typed.firstNameAr,
          lastNameAr: record.typed.lastNameAr,
          email: record.typed.email,
          phone: record.typed.phone,
          altPhone: record.typed.altPhone,
          locale: record.locale,
        },
        tx,
      )
    ).id;

  const profile = await writeStudentRecord(tx, {
    centerId: input.centerId,
    actorUserId: input.actorUserId,
    userId: personId,
    id: input.id,
    linked: input.linkUserId !== null,
    from: input.via ? { via: input.via } : undefined,
    data: {
      gradeId: record.gradeId,
      educationSystemId: record.educationSystemId,
      firstName: record.name.firstName,
      lastName: record.name.lastName,
      firstNameAr: record.name.firstNameAr,
      lastNameAr: record.name.lastNameAr,
      email: record.typed.email,
      phone: record.typed.phone,
      altPhone: record.typed.altPhone,
      parentFirstName: record.parentFirstName,
      parentLastName: record.parentLastName,
      parentFirstNameAr: record.parentFirstNameAr,
      parentLastNameAr: record.parentLastNameAr,
      parentPhone: record.parentPhone,
      parentAltPhone: record.parentAltPhone,
      // Staff fill the fields a self-registering student would complete
      // themselves (M18, spec §4.3 item 4), so this profile never triggers
      // that one-time gate.
      profileCompletedAt: new Date(),
    },
  });

  const autoLink = await linkParentsOfProfile(tx, {
    centerId: input.centerId,
    studentProfileId: profile.id,
    actorUserId: input.actorUserId,
  });
  return { ...profile, autoLink };
}
