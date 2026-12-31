import type { Prisma, PrismaClient } from "@prisma/client";

// Relative imports on purpose — `check:private-students` runs this module
// outside the Next.js runtime.
import { isPremium } from "../auth/premium.ts";
import { normalizePhone } from "../phone.ts";
import { writeAuditRow } from "./audit-row.ts";
import { closeTeacherWays } from "./family-access.ts";
import { linkParentsOfOwnContact } from "./family-auto-link.ts";
import {
  OWN_CONTACT_ENTITY,
  deleteOwnContactRow,
  lockOwnContact,
  ownContactRow,
  ownNumbersOf,
  setNumbersAsk,
  writeOwnContact,
  type OwnContact,
  type OwnNumbers,
} from "./private-contacts.ts";
import { PARENT_FIELDS, lockStudentRecord, onlyTheirs } from "./private-door.ts";
import { bringRight } from "./private-right.ts";
import { WRITE_TRANSACTION_OPTIONS } from "./session-lifecycle.ts";
import { lockRecord, separateFromAccount, type PhoneChangeChoice } from "./student-phone.ts";
import { scopedWhere } from "./tenant-scope.ts";

/**
 * ADD7 (D-ADD7-3, -8, -21) — **a number on the teacher's own copy, after it was
 * typed.** What it may do at the branch, and what closes when it changes.
 *
 * - `settleOwnNumbers` runs after **every** write of a copy (an add, an edit, a join
 *   by link, a delete): the numbers may ask and open only while the branch lets this
 *   teacher bring students and everything on the record is theirs; a parent's number
 *   that is new opens their part, and what an old one opened closes.
 * - `editOwnContact`: the teacher corrects their copy. A new number for the student is
 *   always asked about — *Same student* or *Wrong person* — and the answer is always
 *   the same. *Wrong person* takes the record off the account it was linked to, and
 *   closes it to a parent who said "My child", **only** while the student is in this
 *   teacher's classes only. Whether it did is not said: the page says beforehand when
 *   it works, and a different answer would tell the teacher what the student has
 *   elsewhere at the branch, or that the center has a number of its own.
 */

type Tx = Prisma.TransactionClient;
type Key = { centerId: string; teacherUserId: string; studentProfileId: string };

const HOUR = 3_600_000;
export const OWN_CONTACT_AUDIT = {
  phone: "teacher.contact.phone",
  delete: "teacher.contact.delete",
  export: "teacher.contact.export",
  /** On the branch's trail: the record left an account because its teacher said so. */
  unlink: "student.private.unlink",
} as const;

/** Whether the numbers may link anybody now: the right, a private record, and nobody else's anything on it. */
async function mayLink(tx: Tx, key: Key, now: Date): Promise<boolean> {
  const { refusal } = await bringRight(tx, { centerId: key.centerId, teacherUserId: key.teacherUserId, now });
  if (refusal) return false;
  const record = await tx.studentProfile.findFirst({
    where: scopedWhere(key.centerId, { id: key.studentProfileId, privateAt: { not: null } }),
    select: { id: true },
  });
  return record !== null && (await onlyTheirs(tx, key));
}

const sameMoment = (a: Date | null, b: Date | null) => (a?.getTime() ?? null) === (b?.getTime() ?? null);

/**
 * Settles what the numbers on a copy do, in the transaction that wrote it. `before`:
 * the numbers as they stood (null: there was no copy); a deleted copy has none now.
 */
export async function settleOwnNumbers(tx: Tx, key: Key, before: OwnNumbers | null, now: Date): Promise<void> {
  const { centerId, teacherUserId, studentProfileId } = key;
  await lockStudentRecord(tx, centerId, studentProfileId);
  const after = await ownNumbersOf(tx, key);
  const numbers = after?.numbers ?? [];
  const typed = (rows: OwnNumbers["numbers"]) => rows.map((row) => `${row.field}:${row.phone}`).sort().join();
  const changed = typed(before?.numbers ?? []) !== typed(numbers);
  if (after && (changed || !after.numbersAsk)) {
    const may = numbers.length > 0 && (await mayLink(tx, key, now));
    const asks = may || (!changed && after.numbersAsk);
    if (asks !== after.numbersAsk) await setNumbersAsk(tx, after.id, asks);
    // The new number first: a parent who had one of theirs replaced never loses the place in between.
    if (may) await linkParentsOfOwnContact(tx, { centerId, studentProfileId, teacherUserId, numbers });
  }
  if (!before || !changed) return;
  const parents = numbers.filter((row) => PARENT_FIELDS.includes(row.field));
  await closeTeacherWays(
    tx,
    { id: studentProfileId, centerId },
    teacherUserId,
    (way) => {
      if (!way.phoneAt) return { number: false, answer: false };
      const stands = (rows: OwnNumbers["numbers"]) => rows.find((row) => row.field === way.numberField && sameMoment(row.writtenAt, way.numberWrittenAt));
      if (stands(parents)) return { number: false, answer: false };
      // The same number in the other place is the same way in.
      const was = stands(before.numbers);
      const moved = was && parents.find((row) => row.phone === was.phone);
      return moved ? { number: false, answer: false, moved: { numberField: moved.field, numberWrittenAt: moved.writtenAt } } : { number: true, answer: false };
    },
    { actorUserId: teacherUserId, by: "parentPhone" },
  );
}

// ── Editing and deleting ────────────────────────────────────────────────────

export type EditOwnContactResult =
  | { ok: true }
  /** `askWhose`: the student's number is another one — which of the two is it? Asked every time, whoever the student is. */
  | { ok: false; error: "notFound" | "premiumRequired" | "askWhose" | "tryAgain" }
  | { ok: false; error: "tooManyPhoneChanges"; minutes: number };

const stored = (phone: string | null): string | null => normalizePhone(phone) ?? phone;

/** At most `perHour` new numbers in any hour for one copy, counted from the changes themselves, under its lock. */
async function minutesUntilNextNumber(tx: Tx, contactId: string, perHour: number, now: Date): Promise<number> {
  const rows = await tx.auditLog.findMany({
    where: { centerId: null, entityType: OWN_CONTACT_ENTITY, entityId: contactId, action: OWN_CONTACT_AUDIT.phone, createdAt: { gt: new Date(now.getTime() - HOUR) } },
    select: { createdAt: true },
    orderBy: { createdAt: "desc" },
  });
  if (rows.length < perHour) return 0;
  return Math.max(1, Math.ceil((rows[perHour - 1].createdAt.getTime() + HOUR - now.getTime()) / 60_000));
}

/**
 * The teacher corrects their own copy: here what is left empty is taken away. With
 * premium, as adding is; whatever became of the right, of the student or of their own
 * place at the branch, the copy is theirs to correct (D-ADD7-20).
 */
export async function editOwnContact(
  db: PrismaClient,
  input: { teacherUserId: string; id: string; contact: OwnContact; choice: PhoneChangeChoice | null; perHour: number; now?: Date },
): Promise<EditOwnContactResult> {
  const { teacherUserId, id, contact, choice, perHour } = input;
  const now = input.now ?? new Date();
  return db.$transaction(async (tx): Promise<EditOwnContactResult> => {
    const teacher = await tx.user.findUnique({ where: { id: teacherUserId }, select: { premiumFrom: true, premiumUntil: true } });
    if (!teacher) return { ok: false, error: "notFound" };
    if (!isPremium(teacher, now)) return { ok: false, error: "premiumRequired" };
    // The branch's record first and the copy after it, as an add takes them.
    const seen = await lockedTogether(tx, teacherUserId, id);
    if (seen === "tryAgain") return { ok: false, error: "tryAgain" };
    if (!seen) return { ok: false, error: "notFound" };
    const { row, record } = seen;

    const [was, next] = [stored(row.phone), contact.phone];
    const otherNumber = was !== next;
    if (otherNumber) {
      const minutes = await minutesUntilNextNumber(tx, id, perHour, now);
      if (minutes > 0) return { ok: false, error: "tooManyPhoneChanges", minutes };
      if (was !== null && next !== null && !choice) return { ok: false, error: "askWhose" };
    }

    const key = record ? { centerId: row.centerId!, teacherUserId, studentProfileId: row.studentProfileId! } : null;
    const before = key ? await ownNumbersOf(tx, key) : null;
    const wrongPerson = otherNumber && was !== null && next !== null && choice === "wrongPerson";
    if (key && record && wrongPerson && (await mayTakeOff(tx, key))) {
      await closeTeacherWays(tx, { id: key.studentProfileId, centerId: key.centerId }, teacherUserId, () => ({ number: false, answer: true }), {
        actorUserId: teacherUserId,
        by: "wrongPerson",
      });
      if (record.user.authId) {
        await separateFromAccount(tx, { centerId: key.centerId, record, actorUserId: teacherUserId }, now);
        await writeAuditRow(tx, {
          centerId: key.centerId,
          actorUserId: teacherUserId,
          action: OWN_CONTACT_AUDIT.unlink,
          entityType: "StudentProfile",
          entityId: key.studentProfileId,
          before: { userId: record.userId },
        });
      }
    }
    await writeOwnContact(tx, { teacherUserId, id, contact });
    if (key) await settleOwnNumbers(tx, key, before, now);
    if (otherNumber) {
      await writeAuditRow(tx, {
        // The teacher's own, and no branch's: a branch's trail never says that a contact was typed.
        centerId: null,
        actorUserId: teacherUserId,
        action: OWN_CONTACT_AUDIT.phone,
        entityType: OWN_CONTACT_ENTITY,
        entityId: id,
        before: { set: was !== null },
        after: { set: next !== null, how: wrongPerson ? "wrongPerson" : was !== null && next !== null ? "sameStudent" : "typed" },
      });
    }
    return { ok: true };
  }, WRITE_TRANSACTION_OPTIONS);
}

/** Their "Wrong person" has the limit their number has (decision 3), and a teacher who left the branch changes nothing there. */
async function mayTakeOff(tx: Tx, key: Key): Promise<boolean> {
  const here = await tx.membership.count({ where: scopedWhere(key.centerId, { userId: key.teacherUserId, role: "TEACHER" as const, active: true }) });
  if (here === 0) return false;
  const record = await tx.studentProfile.count({ where: scopedWhere(key.centerId, { id: key.studentProfileId, privateAt: { not: null } }) });
  return record === 1 && (await onlyTheirs(tx, key));
}

/** The copy, and the branch's record beside it when there still is one: the record locked first. */
async function lockedTogether(tx: Tx, teacherUserId: string, id: string) {
  // Read, lock the record, lock the copy, read again: the student may be deleted, or moved to an account, meanwhile.
  const seen = await ownContactRow(tx, teacherUserId, id);
  if (!seen) return null;
  const record = seen.centerId && seen.studentProfileId ? await lockRecord(tx, seen.centerId, seen.studentProfileId) : null;
  if (record === "recordChanged" || record === "notFound") return "tryAgain" as const;
  const row = await lockOwnContact(tx, { teacherUserId, id });
  if (!row) return null;
  return row.studentProfileId === seen.studentProfileId ? { row, record } : ("tryAgain" as const);
}

/**
 * Deletes one contact of the teacher's, premium or not. The student stays at the
 * branch; a parent who came in through that number is let in by it no more.
 */
export async function deleteOwnContact(db: PrismaClient, input: { teacherUserId: string; id: string; now?: Date }): Promise<{ ok: true } | { ok: false; error: "tryAgain" }> {
  const { teacherUserId, id } = input;
  const now = input.now ?? new Date();
  return db.$transaction(async (tx) => {
    const seen = await lockedTogether(tx, teacherUserId, id);
    if (seen === "tryAgain") return { ok: false, error: "tryAgain" } as const;
    // Deleted already (a second press): what was asked for is true.
    if (!seen) return { ok: true } as const;
    const { row, record } = seen;
    const key = record ? { centerId: row.centerId!, teacherUserId, studentProfileId: row.studentProfileId! } : null;
    const before = key ? await ownNumbersOf(tx, key) : null;
    await deleteOwnContactRow(tx, { teacherUserId, id });
    if (key) await settleOwnNumbers(tx, key, before, now);
    await writeAuditRow(tx, { centerId: null, actorUserId: teacherUserId, action: OWN_CONTACT_AUDIT.delete, entityType: OWN_CONTACT_ENTITY, entityId: id, after: { deleted: true } });
    return { ok: true } as const;
  }, WRITE_TRANSACTION_OPTIONS);
}
