import type { Prisma } from "@prisma/client";

// Relative imports on purpose — `npm run check:people` runs this module (and
// the import that calls it) outside the Next.js runtime.
import { writeAuditRow } from "./audit-row.ts";
import { linkParentsOfProfile, type AutoLinkOutcome } from "./family-auto-link.ts";
import { MatchGoneError, createPerson, isStillLinkable } from "./identity.ts";
import { claimStudentCode } from "./students.ts";
import { scopedData } from "./tenant-scope.ts";
import type { PersonNameInput } from "../person-name.ts";

type Tx = Prisma.TransactionClient;

/**
 * **The one writer of a new branch student (AA9, D-AA9).** The Add student
 * form (`createStudentAction`) and the Excel import (`lib/db/people-import.ts`)
 * both call it, on their own transaction — never a second spelling of how a
 * student is created. In one transaction, in this order:
 *
 * 1. the person — the matched existing `User` when the caller confirmed a link
 *    (rule 4: a match by global email only), else a new one (`createPerson`,
 *    which copies no contact another person holds);
 * 2. the student code, claimed race-free (`claimStudentCode`), so a rollback
 *    never burns one;
 * 3. this branch's `StudentProfile` — its own name, contact, grade, system and
 *    parent contact (rule 4) — complete at creation (M18);
 * 4. `student.create`, audited on the same transaction (ids only);
 * 5. the parent-phone link (T8, `linkParentsOfProfile`) — nothing when the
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

  const studentCode = await claimStudentCode(tx, input.centerId);
  const profile = await tx.studentProfile.create({
    data: scopedData(input.centerId, {
      userId: personId,
      studentCode,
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
    }),
    select: { id: true, userId: true, studentCode: true },
  });

  await writeAuditRow(tx, {
    centerId: input.centerId,
    actorUserId: input.actorUserId,
    action: "student.create",
    entityType: "StudentProfile",
    entityId: profile.id,
    after: {
      userId: profile.userId,
      studentCode: profile.studentCode,
      linked: input.linkUserId !== null,
      ...(input.via ? { via: input.via } : {}),
    },
  });

  const autoLink = await linkParentsOfProfile(tx, {
    centerId: input.centerId,
    studentProfileId: profile.id,
    actorUserId: input.actorUserId,
  });
  return { ...profile, autoLink };
}
