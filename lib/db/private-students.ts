import type { Prisma, PrismaClient } from "@prisma/client";

// Relative imports on purpose — `check:private-students` runs this module
// outside the Next.js runtime.
import { NO_STUDY, studyMismatch, type GradeWarning } from "../grade-warning.ts";
import type { PersonNameInput } from "../person-name.ts";
import { addClashes } from "./add-clashes.ts";
import { writeAuditRow } from "./audit-row.ts";
import { createPlaceholderPerson } from "./identity.ts";
import { keepOwnContact, ownContactsElsewhere, ownNumbersOf, studentByPrivatePhone, type ContactToBring, type OwnContactInput } from "./private-contacts.ts";
import { lastReleaseOf, lockPhone, writtenSince } from "./phone-release.ts";
import { settleOwnNumbers } from "./private-contact-edit.ts";
import { bringRight, type BringRefusal } from "./private-right.ts";
import { WRITE_TRANSACTION_OPTIONS } from "./session-lifecycle.ts";
import { describeClashWarning, newStudentStudyWarning } from "./staff-add.ts";
import { studentIdForForm, studentOfForm, writeStudentRecord } from "./student-writes.ts";
import { addStudentToOwnPlace, ownPlace, tellBranchOfMany, type OwnPlace, type TeacherActor, type TeacherPlace } from "./teacher-students.ts";
import { scopedWhere } from "./tenant-scope.ts";
import { ownedWorkspaceWhere } from "./workspaces.ts";

/**
 * ADD6 (D-ADD6-5 … -7) — **a teacher brings their own private students** into a
 * class or a session of theirs at a branch: by hand, many from their own lists,
 * or from Excel. (By a link: `lib/db/private-join-links.ts`.)
 *
 * **One student, one transaction, in this order:**
 *
 * 1. the right (`bringRight`, locked) — asked here, in every write, never only on
 *    the page: a right that ended while the form was open saves nothing, and
 *    never quietly makes an ordinary student of a private one;
 * 2. the class or session is theirs, at this branch (`ownPlace`);
 * 3. the phone is locked, so two teachers who type it at the same moment take
 *    turns, and compared **with this branch only**: their own copy here, then the
 *    branch's own record, then another teacher's private student here. A match is
 *    that student, whoever it is, and the answer is "Added" all the same;
 * 4. nobody: a new record with a name, a grade and a system, and **no contact** —
 *    not on the record and not on the person behind it. The database refuses one
 *    (`StudentProfile_private_no_contact`);
 * 5. the contact goes to the teacher's own copy (`lib/db/private-contacts.ts`);
 * 6. the student gets the place, by the branch's own writers and rules: seats,
 *    blocks, an inactive class. Refused, **nothing at all is saved** — a private
 *    student is brought to a class, never only to the branch.
 *
 * Nothing here is read by the branch, and nothing here touches money.
 */

type Db = PrismaClient | Prisma.TransactionClient;
type Tx = Prisma.TransactionClient;

/** At most this many in one act, from the lists or from Excel. */
export const BRING_MAX = 500;

export const PRIVATE_BRING_AUDIT = { bring: "student.bring" } as const;

/** One student to bring: the teacher's own words about them, and what the branch puts on file. */
export type StudentToBring = {
  /** Names in both languages; the phone is what tells one student from another. */
  contact: OwnContactInput & { phone: string };
  gradeId: string | null;
  educationSystemId: string | null;
};

export type BringError =
  | BringRefusal
  | "notFound"
  | "classInactive"
  | "classFull"
  | "sessionFull"
  | "sessionUnavailable"
  /** Blocked, or no longer active at the branch: the branch's to say why. */
  | "cannotBeAdded";

export type BringResult = { ok: true; studentProfileId: string; placed: boolean } | { ok: false; error: BringError; date?: Date };

/** Thrown inside the transaction, so a refused place takes the record and the copy with it. */
// No TypeScript parameter property: the gates run this module under Node's strip-only TypeScript.
class BringRefused extends Error {
  readonly code: BringError;
  readonly date: Date | undefined;
  constructor(code: BringError, date?: Date) {
    super(code);
    this.code = code;
    this.date = date;
  }
}

/**
 * The student of this branch whom the typed phone names, or null (step 3). The
 * branch's own record counts by its own `phone`, as a hand add's does; of several,
 * the one with the same name, then an active one, then the oldest.
 */
async function studentHere(tx: Db, actor: TeacherActor, contact: StudentToBring["contact"]): Promise<string | null> {
  const { centerId, teacherUserId } = actor;
  const copies = await studentByPrivatePhone(tx, { centerId, teacherUserId, phone: contact.phone });
  if (copies.own) return copies.own;
  const since = writtenSince(await lastReleaseOf(tx, contact.phone));
  const records = await tx.studentProfile.findMany({
    where: scopedWhere(centerId, { phone: contact.phone, ...(since ? { phoneWrittenAt: since } : {}) }),
    select: { id: true, active: true, firstName: true, lastName: true, firstNameAr: true, lastNameAr: true },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  const same = (a: string | null | undefined, b: string | null | undefined) => (a ?? "").trim().toLowerCase() === (b ?? "").trim().toLowerCase() && Boolean(a);
  const sameName = (row: (typeof records)[number]) =>
    (same(row.firstName, contact.firstName) && same(row.lastName, contact.lastName)) ||
    (same(row.firstNameAr, contact.firstNameAr) && same(row.lastNameAr, contact.lastNameAr));
  const best = [...records].sort((a, b) => Number(sameName(b)) - Number(sameName(a)) || Number(b.active) - Number(a.active));
  return best[0]?.id ?? copies.other;
}

async function bringOne(
  tx: Tx,
  actor: TeacherActor,
  input: { place: TeacherPlace; student: StudentToBring; id?: string; locale: string; now: Date; quiet: boolean },
): Promise<{ studentProfileId: string; placed: boolean }> {
  const { centerId, teacherUserId } = actor;
  const { place, student, now } = input;
  const right = await bringRight(tx, { centerId, teacherUserId, now, lock: true });
  if (right.refusal) throw new BringRefused(right.refusal);
  const target = await ownPlace(tx, actor, place);
  if (!target) throw new BringRefused("notFound");
  if (!target.active) throw new BringRefused("classInactive");

  await lockPhone(tx, student.contact.phone);
  let studentProfileId = await studentHere(tx, actor, student.contact);
  let isPrivate = true;
  if (studentProfileId) {
    // Held to the end: a staff member who makes this record the center's own at this moment waits, or came first.
    const [record] = await tx.$queryRaw<{ active: boolean; private: boolean }[]>`
      SELECT "active", "privateAt" IS NOT NULL AS "private" FROM "StudentProfile"
      WHERE "id" = ${studentProfileId} AND "centerId" = ${centerId} FOR NO KEY UPDATE`;
    if (!record?.active) throw new BringRefused("cannotBeAdded");
    isPrivate = record.private;
  } else {
    const name: PersonNameInput = {
      firstName: student.contact.firstName,
      lastName: student.contact.lastName,
      firstNameAr: student.contact.firstNameAr,
      lastNameAr: student.contact.lastNameAr,
    };
    const person = await createPlaceholderPerson({ ...name, locale: input.locale }, tx);
    const record = await writeStudentRecord(tx, {
      centerId,
      actorUserId: teacherUserId,
      userId: person.id,
      id: input.id,
      linked: false,
      from: { via: "private" },
      data: {
        ...name,
        gradeId: student.gradeId ?? target.gradeId,
        educationSystemId: student.educationSystemId ?? target.educationSystemId,
        privateAt: now,
        // Never the one-time completion form: it would ask for the contacts.
        profileCompletedAt: now,
      },
    });
    studentProfileId = record.id;
  }

  const own = { centerId, teacherUserId, studentProfileId };
  const numbersBefore = await ownNumbersOf(tx, own);
  await keepOwnContact(tx, { ...own, contact: student.contact });
  if (isPrivate) {
    await tx.privateStudentTeacher.upsert({
      where: { studentProfileId_teacherUserId: { studentProfileId, teacherUserId } },
      update: {},
      create: { centerId, studentProfileId, teacherUserId },
    });
  }

  const added = await addStudentToOwnPlace(tx, actor, { place, studentProfileId, now, quiet: input.quiet });
  // ADD7 (D-ADD7-3): what the numbers just typed may ask and open, now that the student has the place.
  const settled = async (placed: boolean) => {
    await settleOwnNumbers(tx, own, numbersBefore, now);
    return { studentProfileId, placed };
  };
  if (added.ok) return settled(true);
  switch (added.error) {
    // There already: what was asked for is true, and "Added" says no more than that.
    case "alreadyEnrolled":
    case "alreadyBooked":
    case "alreadyCheckedIn":
      return settled(false);
    case "classFull":
    case "classInactive":
    case "sessionUnavailable":
      throw new BringRefused(added.error);
    case "sessionFull":
      throw new BringRefused("sessionFull", "date" in added ? added.date : undefined);
    case "studentBlocked":
      throw new BringRefused("cannotBeAdded");
    default:
      throw new BringRefused("notFound");
  }
}

/** Runs one student in its own transaction; a refusal saves nothing. */
async function inOneTransaction(db: PrismaClient, actor: TeacherActor, input: Parameters<typeof bringOne>[2]): Promise<BringResult> {
  try {
    const done = await db.$transaction((tx) => bringOne(tx, actor, input), WRITE_TRANSACTION_OPTIONS);
    return { ok: true, ...done };
  } catch (error) {
    if (error instanceof BringRefused) return { ok: false, error: error.code, ...(error.date ? { date: error.date } : {}) };
    throw error;
  }
}

/**
 * **By hand** (decision 3): one form adds one student. The form sent again — a
 * double press, a lost answer — finds the record it made and says "Added".
 */
export async function bringPrivateStudent(
  db: PrismaClient,
  actor: TeacherActor,
  input: { place: TeacherPlace; student: StudentToBring; mutationId: string; locale: string; now?: Date },
): Promise<BringResult> {
  const { centerId } = actor;
  const { mutationId, ...rest } = input;
  const sent = await studentOfForm(db, centerId, mutationId);
  if (sent) return { ok: true, studentProfileId: sent, placed: false };
  return inOneTransaction(db, actor, { ...rest, id: studentIdForForm(centerId, mutationId), now: input.now ?? new Date(), quiet: false });
}

/**
 * The question before a private student is added by hand: the grade and the system
 * **as typed** against the class's, and what they already have at that time **in
 * the teacher's own classes**. Nothing about a record of the branch: a question
 * that only an existing student could cause would say that they exist.
 */
export async function privateStudyQuestion(
  db: Db,
  actor: TeacherActor,
  input: { place: TeacherPlace; target: OwnPlace; student: StudentToBring; locale: string; timeZone: string },
): Promise<GradeWarning | null> {
  const { centerId } = actor;
  const { place, target, student, locale, timeZone } = input;
  const name = { firstName: student.contact.firstName, lastName: student.contact.lastName, firstNameAr: student.contact.firstNameAr, lastNameAr: student.contact.lastNameAr };
  const [study, known] = await Promise.all([
    newStudentStudyWarning(db, {
      centerId,
      locale,
      name,
      record: { gradeId: student.gradeId, educationSystemId: student.educationSystemId },
      linkUserId: null,
      target,
      targetKind: target.studyOf,
    }),
    studentHere(db, actor, student.contact),
  ]);
  const found = known ? await addClashes(db, { centerId, studentProfileId: known, place, reader: actor, timeZone, locale }) : null;
  const clashes = found && found.named.length > 0 ? { named: found.named, unnamed: false } : null;
  if (!study) return clashes && describeClashWarning(db, { centerId, locale, studentProfileId: known!, targetKind: target.studyOf, clashes });
  return { ...study, ...(clashes ? { clashes } : {}) };
}

// ── Many at once ────────────────────────────────────────────────────────────

export type BringManyOutcome = {
  /** Now in the class or session, whether they were there before or not. */
  added: number;
  failed: { index: number; error: BringError; date?: Date }[];
};

/** How many of these are in another grade or education system than the class — asked about once, for all of them. */
export function countOtherStudy(students: readonly StudentToBring[], target: OwnPlace): number {
  return students.filter(
    (student) =>
      studyMismatch(target, { gradeId: student.gradeId, educationSystemId: student.educationSystemId }, NO_STUDY) !== null,
  ).length;
}

/**
 * Many students, one after the other, each in its own transaction with every rule
 * asked again: one refusal never takes another student with it, and a class that
 * fills up stops nobody who was already added. A right that ends in the middle
 * ends the work there. **One notice and one audit row for the whole act.**
 */
export async function bringManyStudents(
  db: PrismaClient,
  actor: TeacherActor,
  input: { place: TeacherPlace; students: readonly StudentToBring[]; via: "excel" | "lists"; locale: string; now?: Date },
): Promise<BringManyOutcome> {
  const { place, locale, via } = input;
  const now = input.now ?? new Date();
  const students = input.students.slice(0, BRING_MAX);
  const failed: BringManyOutcome["failed"] = [];
  let placed = 0;
  let stopped: BringError | null = null;
  try {
    for (const [index, student] of students.entries()) {
      if (stopped) {
        failed.push({ index, error: stopped });
        continue;
      }
      const result = await inOneTransaction(db, actor, { place, student, locale, now, quiet: true });
      if (result.ok) {
        if (result.placed) placed += 1;
        continue;
      }
      failed.push({ index, error: result.error, ...(result.date ? { date: result.date } : {}) });
      // The same answer for everybody who is left.
      if (result.error !== "cannotBeAdded" && result.error !== "classFull" && result.error !== "sessionFull") stopped = result.error;
    }
  } finally {
    // The branch hears of whoever is in, also when something broke on the way.
    if (placed > 0) {
      await db.$transaction(async (tx) => {
        await tellBranchOfMany(tx, actor, place, placed, now);
        await writeAuditRow(tx, {
          centerId: actor.centerId,
          actorUserId: actor.teacherUserId,
          action: PRIVATE_BRING_AUDIT.bring,
          entityType: place.kind === "class" ? "ClassGroup" : "Session",
          entityId: place.id,
          after: { count: placed, via },
        });
      }, WRITE_TRANSACTION_OPTIONS);
    }
  }
  return { added: students.length - failed.length, failed };
}

// ── From my lists ───────────────────────────────────────────────────────────

/** One student the teacher can tick, and where they know them from. */
export type ListedStudent = StudentToBring & {
  /** `w:<student of their workspace>` or `c:<their own copy>` — looked up again, among their own, when it is sent. */
  key: string;
};
export type StudentList = {
  /** A private workspace of theirs, by its name; null: students they brought to another branch, which is not named. */
  workspace: { id: string; name: string; color: string | null } | null;
  students: ListedStudent[];
};

const LIST_MAX = 1000;
const KEY = /^([wc]):([0-9a-f-]{36})$/;

/**
 * **From my lists** (decision 3): the students of the teacher's own private
 * workspaces, and the private students they brought to another branch — with a
 * phone, once each. Only contacts that are theirs: a branch's own number is on no
 * list, and another branch is never named, here or in what is saved.
 *
 * `keys`: only those, for the write. A key that is not theirs finds nobody.
 */
export async function ownStudentLists(
  db: Db,
  actor: TeacherActor,
  options: { offered: { grades: ReadonlySet<string>; systems: ReadonlySet<string> }; keys?: readonly string[] },
): Promise<StudentList[]> {
  const { teacherUserId, centerId } = actor;
  const picked = options.keys?.flatMap((key) => {
    const parts = KEY.exec(key);
    return parts ? [{ from: parts[1], id: parts[2] }] : [];
  });
  const idsOf = (from: string) => picked?.filter((key) => key.from === from).map((key) => key.id);
  const [workspaces, elsewhere] = await Promise.all([
    db.center.findMany({ where: ownedWorkspaceWhere(teacherUserId), select: { id: true, name: true, color: true }, orderBy: { name: "asc" } }),
    ownContactsElsewhere(db, { teacherUserId, centerId, ids: idsOf("c"), take: LIST_MAX }),
  ]);
  // One workspace at a time, each under its own id (rule 1).
  const rosters = await Promise.all(
    workspaces.map((workspace) =>
      db.studentProfile.findMany({
        where: scopedWhere(workspace.id, { active: true, phone: { not: null }, ...(picked ? { id: { in: idsOf("w") } } : {}) }),
        select: {
          id: true,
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
          gradeId: true,
          educationSystemId: true,
        },
        orderBy: [{ firstName: "asc" }, { lastName: "asc" }, { id: "asc" }],
        take: LIST_MAX,
      }),
    ),
  );

  const { grades, systems } = options.offered;
  // One student once, by phone: the first list they are on keeps them.
  const seen = new Set<string>();
  const once = (students: ListedStudent[]) =>
    students.filter((student) => {
      if (!student.contact.firstName || !student.contact.lastName || seen.has(student.contact.phone)) return false;
      seen.add(student.contact.phone);
      return true;
    });
  const lists: StudentList[] = workspaces.map((workspace, index) => ({
    workspace,
    students: once(
      rosters[index].map(({ id, gradeId, educationSystemId, ...contact }) => ({
        key: `w:${id}`,
        contact: { ...contact, firstName: contact.firstName ?? "", lastName: contact.lastName ?? "", phone: contact.phone! },
        // A grade this branch does not offer is not put on its record: the class's is.
        gradeId: gradeId && grades.has(gradeId) ? gradeId : null,
        educationSystemId: educationSystemId && systems.has(educationSystemId) ? educationSystemId : null,
      })),
    ),
  }));
  lists.push({ workspace: null, students: once(elsewhere.map(fromCopy)) });
  return lists.filter((list) => list.students.length > 0);
}

/** The contact alone: which record and branch it was typed for stays behind. */
function fromCopy(copy: ContactToBring): ListedStudent {
  const { firstName, lastName, firstNameAr, lastNameAr, phone, altPhone, email, parentFirstName, parentLastName, parentFirstNameAr, parentLastNameAr, parentPhone, parentAltPhone } = copy;
  return {
    key: `c:${copy.id}`,
    contact: { firstName, lastName, firstNameAr, lastNameAr, phone: phone!, altPhone, email, parentFirstName, parentLastName, parentFirstNameAr, parentLastNameAr, parentPhone, parentAltPhone },
    gradeId: null,
    educationSystemId: null,
  };
}
