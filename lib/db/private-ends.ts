import type { Prisma, PrismaClient } from "@prisma/client";

// Relative imports on purpose — `check:private-students` runs this module
// outside the Next.js runtime.
import { localDisplayName, PERSON_NAME_SELECT } from "../person-name.ts";
import type { SamePerson } from "../validation/people.ts";
import { writeAuditRow } from "./audit-row.ts";
import { linkParentsOfProfile } from "./family-auto-link.ts";
import { privateNumbersWith } from "./private-door.ts";
import { WRITE_TRANSACTION_OPTIONS } from "./session-lifecycle.ts";
import { lockRecord } from "./student-phone.ts";
import { scopedWhere } from "./tenant-scope.ts";

/**
 * ADD7 (D-ADD7-13 … -17) — **a teacher's private student becomes the center's own.**
 * `endPrivate` is the only place that ends it, and it does so in one of three ways:
 *
 * - **staff**: a number or an email that the student or a parent gave the branch, typed
 *   on the student's record and confirmed as such;
 * - **newStudent**: a new student's form, or a row of a file, whose phone is the one the
 *   teacher typed for a student here, and staff said it is the same person;
 * - **student**: the student, signed in, asks for something of another teacher here, and
 *   their own number goes with it.
 *
 * **Nothing is copied from the teacher.** What the record gets is what staff typed or
 * what the student's own account says; whether it is the same number is never compared
 * and never said (the database refuses an end with no contact in the same statement).
 * The teacher keeps their copy, is told nothing, and nothing of theirs changes: no
 * notice is written here, and no page of theirs reads what this writes.
 */

type Tx = Prisma.TransactionClient;
type Db = PrismaClient | Tx;

export type PrivateEnd = "staff" | "newStudent" | "student";

/** What the branch has from now on, as typed; all of it may be the parents'. */
export type BranchContact = {
  phone: string | null;
  altPhone?: string | null;
  email: string | null;
  parentFirstName?: string | null;
  parentLastName?: string | null;
  parentFirstNameAr?: string | null;
  parentLastNameAr?: string | null;
  parentPhone?: string | null;
  parentAltPhone?: string | null;
};

const reaches = (contact: BranchContact) => Boolean(contact.phone || contact.email || contact.parentPhone || contact.parentAltPhone);

export type EndPrivateResult = { ok: true; ended: boolean } | { ok: false; error: "notFound" | "recordChanged" | "contactMissing" };

/**
 * Ends it, on the caller's transaction and under the record's lock. A record that is not
 * private (any more) is left exactly as it is: `ended: false`.
 *
 * `accountHidden`: a login already behind the record came in through the teacher's number,
 * so the branch goes on reading "Linked" and never that account's email or phone. When the
 * student gives their own number, or staff link an account themselves, there is nothing to hide.
 */
export async function endPrivate(
  tx: Tx,
  input: { centerId: string; studentProfileId: string; actorUserId: string; how: PrivateEnd; contact: BranchContact },
  now: Date = new Date(),
): Promise<EndPrivateResult> {
  const { centerId, studentProfileId, actorUserId, how, contact } = input;
  const record = await lockRecord(tx, centerId, studentProfileId);
  if (typeof record === "string") return { ok: false, error: record };
  if (!record.privateAt) return { ok: true, ended: false };
  if (!reaches(contact)) return { ok: false, error: "contactMissing" };
  await tx.studentProfile.updateMany({
    where: scopedWhere(centerId, { id: studentProfileId, privateAt: { not: null } }),
    data: { ...contact, privateAt: null, privateEndedAt: now, accountHidden: how !== "student" && record.user.authId !== null },
  });
  await tx.privateStudentTeacher.deleteMany({ where: scopedWhere(centerId, { studentProfileId }) });
  await writeAuditRow(tx, {
    centerId,
    actorUserId,
    action: "student.private.end",
    entityType: "StudentProfile",
    entityId: studentProfileId,
    before: { privateStudent: true },
    after: { privateStudent: false, how },
  });
  // The branch's own parent phone opens the whole record, as on every student (GO3B).
  await linkParentsOfProfile(tx, { centerId, studentProfileId, actorUserId });
  return { ok: true, ended: true };
}

/** The first way: staff type a contact on the record and confirm who gave it. */
export function giveBranchContact(
  db: PrismaClient,
  input: { centerId: string; studentProfileId: string; actorUserId: string; contact: BranchContact },
): Promise<EndPrivateResult> {
  return db.$transaction((tx) => endPrivate(tx, { ...input, how: "staff" }), WRITE_TRANSACTION_OPTIONS);
}

// ── "Is it the same person?" (the second way) ───────────────────────────────

/** At most this many are asked about: brothers and sisters on one number. */
const SAME_PERSON_MAX = 5;

/**
 * The private students of **this branch** whose own number a new student's form was typed
 * with. Asked only for a complete form or a row of a file, and counted as a lookup by the
 * caller (`resolveContact`): never while somebody is searching.
 */
export async function samePersonAsked(db: Db, input: { centerId: string; phone: string | null; locale: string }): Promise<SamePerson[]> {
  if (!input.phone) return [];
  const found = await privateNumbersWith(db, input.phone, { fields: ["phone"], centerId: input.centerId, asking: false });
  if (found.length === 0) return [];
  const rows = await db.studentProfile.findMany({
    where: scopedWhere(input.centerId, { id: { in: found.map((row) => row.studentProfileId) }, privateAt: { not: null } }),
    select: { id: true, studentCode: true, ...PERSON_NAME_SELECT, user: { select: PERSON_NAME_SELECT } },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    take: SAME_PERSON_MAX,
  });
  return rows.map((row) => ({ studentProfileId: row.id, name: localDisplayName(row, row.user, input.locale), code: row.studentCode }));
}

/** The answer a form or a file brings: none yet, "no", or the student it is — for this very number only. */
export type SamePersonStep = { kind: "goOn" } | { kind: "ask"; samePerson: { phone: string; people: SamePerson[] } } | { kind: "same"; studentProfileId: string };

/** Asks, or takes the answer the same form brought back. The caller has spent the lookup limit. */
export async function samePersonStep(
  db: Db,
  input: { centerId: string; locale: string; phone: string | null; samePerson?: string; samePersonPhone?: string | null },
): Promise<SamePersonStep> {
  const { centerId, locale, phone } = input;
  const answer = phone !== null && input.samePersonPhone === phone ? input.samePerson : undefined;
  if (answer === "no") return { kind: "goOn" };
  if (answer) return { kind: "same", studentProfileId: answer };
  const people = await samePersonAsked(db, { centerId, phone, locale });
  return phone !== null && people.length > 0 ? { kind: "ask", samePerson: { phone, people } } : { kind: "goOn" };
}

export type SamePersonResult =
  | { ok: true; studentProfileId: string; code: string }
  /** The answer named somebody the number is not written for: the caller asks again. */
  | { ok: false; error: "samePersonGone" | "recordChanged" };

/**
 * *Yes, it is Sara*: the one record goes on — her code, her classes, her history — with
 * the number staff typed on it. The same form sent twice finds the number already there.
 */
export async function sameStudentHere(
  db: PrismaClient,
  input: { centerId: string; actorUserId: string; studentProfileId: string; contact: BranchContact },
): Promise<SamePersonResult> {
  return db.$transaction((tx) => sameStudentIn(tx, input), WRITE_TRANSACTION_OPTIONS);
}

/** The same on the caller's transaction (a row of a file). */
export async function sameStudentIn(
  tx: Tx,
  input: { centerId: string; actorUserId: string; studentProfileId: string; contact: BranchContact },
): Promise<SamePersonResult> {
  const { centerId, actorUserId, studentProfileId, contact } = input;
  if (!contact.phone) return { ok: false, error: "samePersonGone" };
  const named = await privateNumbersWith(tx, contact.phone, { fields: ["phone"], centerId, asking: false });
  if (!named.some((row) => row.studentProfileId === studentProfileId)) {
    // Sent before, or the center got the same number another way meanwhile.
    const done = await tx.studentProfile.findFirst({
      where: scopedWhere(centerId, { id: studentProfileId, privateEndedAt: { not: null }, phone: contact.phone }),
      select: { studentCode: true },
    });
    return done ? { ok: true, studentProfileId, code: done.studentCode } : { ok: false, error: "samePersonGone" };
  }
  const ended = await endPrivate(tx, { centerId, studentProfileId, actorUserId, how: "newStudent", contact });
  if (!ended.ok) return { ok: false, error: ended.error === "recordChanged" ? "recordChanged" : "samePersonGone" };
  const { studentCode } = await tx.studentProfile.findFirstOrThrow({ where: scopedWhere(centerId, { id: studentProfileId }), select: { studentCode: true } });
  return { ok: true, studentProfileId, code: studentCode };
}

// ── The student's own number goes with a request (the third way) ────────────

/**
 * Whether asking for this class or session gives the branch the student's own number:
 * they are a private student there, and it is of a teacher who did not bring them. One of
 * the same teacher's is not another teacher's, whoever stands in for them that day.
 */
export async function numberGoesToo(db: Db, input: { centerId: string; studentUserId: string; teacherUserId: string }): Promise<boolean> {
  const { centerId, studentUserId, teacherUserId } = input;
  const record = await db.studentProfile.findFirst({
    where: scopedWhere(centerId, { userId: studentUserId, privateAt: { not: null }, privateTeachers: { none: { teacherUserId } } }),
    select: { id: true },
  });
  return record !== null;
}

/** The branches where this student is a private one, with the teachers who brought them: the student's own records, for the student's own page. */
export async function privatePlacesOf(db: Db, studentUserId: string): Promise<Map<string, string[]>> {
  const rows = await db.studentProfile.findMany({
    where: { userId: studentUserId, privateAt: { not: null } },
    select: { centerId: true, privateTeachers: { select: { teacherUserId: true } } },
  });
  return new Map(rows.map((row) => [row.centerId, row.privateTeachers.map((teacher) => teacher.teacherUserId)]));
}

/** …and it goes, on the request's own transaction, once the request was accepted. Nothing happens for anybody else, or for a class of the teacher who brought them. */
export async function giveOwnNumber(tx: Tx, input: { centerId: string; studentUserId: string; teacherUserId: string }): Promise<void> {
  const { centerId, studentUserId } = input;
  if (!(await numberGoesToo(tx, input))) return;
  const [record, account] = await Promise.all([
    tx.studentProfile.findFirst({ where: scopedWhere(centerId, { userId: studentUserId, privateAt: { not: null } }), select: { id: true } }),
    tx.user.findUniqueOrThrow({ where: { id: studentUserId }, select: { email: true, phone: true, pendingPhone: true, altPhone: true } }),
  ]);
  if (!record) return;
  // As every branch a student joins gets it (`ensureStudentProfile`): the number they typed, confirmed or not.
  const contact = { email: account.email, phone: account.phone ?? account.pendingPhone, altPhone: account.altPhone };
  const ended = await endPrivate(tx, { centerId, studentProfileId: record.id, actorUserId: studentUserId, how: "student", contact });
  if (!ended.ok && ended.error === "recordChanged") throw new Error("student record raced");
}

// ── After staff put her in another teacher's class ──────────────────────────

export type NumberToAsk = { studentProfileId: string; name: string };

/** Whom staff may ask for a number now: a private student who is in a class of a teacher who did not bring them. Null for everybody else. */
export async function numberToAskFor(
  db: Db,
  input: { centerId: string; studentProfileId: string; classGroupId: string; locale: string },
): Promise<NumberToAsk | null> {
  const { centerId, studentProfileId, classGroupId, locale } = input;
  const row = await db.studentProfile.findFirst({
    where: scopedWhere(centerId, { id: studentProfileId, privateAt: { not: null } }),
    select: {
      id: true,
      ...PERSON_NAME_SELECT,
      user: { select: PERSON_NAME_SELECT },
      privateTeachers: { select: { teacherUserId: true } },
      enrollments: { where: { classGroupId, status: "ACTIVE" }, select: { classGroup: { select: { teacherId: true } } } },
    },
  });
  const teacherId = row?.enrollments[0]?.classGroup.teacherId;
  if (!row || !teacherId || row.privateTeachers.some((teacher) => teacher.teacherUserId === teacherId)) return null;
  return { studentProfileId: row.id, name: localDisplayName(row, row.user, locale) };
}
