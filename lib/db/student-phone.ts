import type { Prisma, PrismaClient } from "@prisma/client";

// Relative imports on purpose — `npm run check:phone-match` runs this module
// outside the Next.js runtime (the lib/money.ts reasoning).
import { phoneVerificationOn } from "../auth/phone-verification.ts";
import { dedupeKeys } from "../notifications/kinds.ts";
import { normalizePhone } from "../phone.ts";
import { closeShareAsk } from "./account.ts";
import { writeAuditRow } from "./audit-row.ts";
import { answeredParentsOf, closeAnswers } from "./family-access.ts";
import { createPlaceholderPerson } from "./identity.ts";
import { notify } from "./notifications.ts";
import { ACCESSIBLE_CENTER } from "./platform.ts";
import { lockUsers, moveStudentRecord } from "./record-move.ts";
import { branchLeadIds } from "./request-offers.ts";
import { WRITE_TRANSACTION_OPTIONS } from "./session-lifecycle.ts";
import { scopedWhere } from "./tenant-scope.ts";

/**
 * **A student's phone on a branch's record, after it was first typed (GO3).**
 * Two ways it changes, both the branch's own act:
 *
 * - **the branch types another number** (D-GO3-5, `changeStudentPhone`). While
 *   nobody has pressed "That's me", the question simply follows the number. Once
 *   somebody has, staff say what they mean: *Same student, new number* keeps the
 *   link, *Wrong person* takes the record off that account. The same two are
 *   asked when a parent said "My child" because of that number (GO3B,
 *   D-GO3B-10): *Same student* keeps them, *Wrong person* closes this branch to
 *   them;
 * - **the student sent their new number** (D-GO3-9, `answerShareAsk`) and the
 *   branch presses *Use it* (`answerNewNumber`).
 *
 * An account changing its own number writes no branch's record, and no branch
 * learns of it unless the student says Yes.
 */

type Tx = Prisma.TransactionClient;
type Db = PrismaClient | Tx;
type Env = Record<string, string | undefined>;

const HOUR = 3_600_000;
export const PHONE_CHANGE_ACTION = "student.phone.change";

/** What staff mean by a new number on a record somebody answered for. */
export type PhoneChangeChoice = "sameStudent" | "wrongPerson";

export type PhoneChangeResult =
  /** `changed`: false when the number is the one already there, however it was typed. */
  | { ok: true; changed: boolean }
  /** The record belongs to an account, or a parent said "My child": ask staff which of the two it is. */
  | { ok: false; error: "askWhose" }
  /** The hourly limit; `minutes` until the next change is allowed. */
  | { ok: false; error: "tooManyPhoneChanges"; minutes: number }
  /** Somebody else — the student pressing "That's me", another member of staff — moved the record meanwhile. */
  | { ok: false; error: "recordChanged" }
  /** ADD6 (D-ADD6-3): a teacher's private student: this branch keeps no number. */
  | { ok: false; error: "privateStudent" }
  | { ok: false; error: "notFound" };

/** The stored number as the app writes it today (an old row may hold another shape). */
const stored = (phone: string | null): string | null => normalizePhone(phone) ?? phone;

/** (ADD7: the teacher's own edit locks and reads it here too.) Locks the student's person, then the record — the order of `lib/db/phone-questions.ts` — and reads both. */
export async function lockRecord(tx: Tx, centerId: string, studentProfileId: string) {
  const read = () =>
    tx.studentProfile.findFirst({
      where: scopedWhere(centerId, { id: studentProfileId }),
      select: {
        id: true, userId: true, phone: true, privateAt: true, firstName: true, lastName: true, firstNameAr: true, lastNameAr: true,
        user: { select: { authId: true, phone: true, phoneConfirmedAt: true, firstName: true, lastName: true, firstNameAr: true, lastNameAr: true, locale: true } },
      },
    });
  const seen = await read();
  if (!seen) return "notFound" as const;
  await lockUsers(tx, [seen.userId]);
  await tx.$queryRaw`SELECT "id" FROM "StudentProfile" WHERE "id" = ${studentProfileId} AND "centerId" = ${centerId} FOR UPDATE`;
  const record = await read();
  // "That's me" was pressed while we waited: the caller asks again, on what is true now.
  return record && record.userId === seen.userId ? record : ("recordChanged" as const);
}

export type LockedRecord = Exclude<Awaited<ReturnType<typeof lockRecord>>, string>;

/**
 * How many minutes until this record's number may change again, or 0 (D-GO3-5):
 * at most `perHour` changes in any 60 minutes. Counted from the changes
 * themselves, under the record's lock, so two at one moment count as two. A
 * number the student sent (`how: "shared"`) does not count.
 */
async function minutesUntilNextChange(tx: Tx, centerId: string, studentProfileId: string, perHour: number, now: Date): Promise<number> {
  const rows = await tx.auditLog.findMany({
    where: {
      centerId, entityType: "StudentProfile", entityId: studentProfileId, action: PHONE_CHANGE_ACTION,
      createdAt: { gt: new Date(now.getTime() - HOUR) },
    },
    select: { createdAt: true, after: true },
    orderBy: { createdAt: "desc" },
  });
  const counted = rows.filter((row) => (row.after as { how?: string } | null)?.how !== "shared");
  if (counted.length < perHour) return 0;
  // The change that has to be an hour old before there is room for one more.
  const blocking = counted[perHour - 1].createdAt.getTime();
  return Math.max(1, Math.ceil((blocking + HOUR - now.getTime()) / 60_000));
}

/**
 * The branch changes the student's phone (D-GO3-5), on the caller's transaction
 * (the edit form saves its other fields on the same one). Writes nothing unless
 * it answers `changed: true`. Audited `student.phone.change`: how, and whose
 * record it was — never a number.
 */
export async function changeStudentPhone(
  tx: Tx,
  input: {
    centerId: string;
    studentProfileId: string;
    /** Already normalized (the form's zod schema), or null to clear it. */
    phone: string | null;
    choice: PhoneChangeChoice | null;
    actorUserId: string;
    /** The value in force of `studentPhoneChangePerStudent` (lib/limits.ts). */
    perHour: number;
  },
  now: Date = new Date(),
): Promise<PhoneChangeResult> {
  const { centerId, studentProfileId, phone, actorUserId } = input;
  const record = await lockRecord(tx, centerId, studentProfileId);
  if (typeof record === "string") return { ok: false, error: record };
  if (record.privateAt && phone !== null) return { ok: false, error: "privateStudent" };
  const current = stored(record.phone);
  if (current === phone) return { ok: true, changed: false };

  const minutes = await minutesUntilNextChange(tx, centerId, studentProfileId, input.perHour, now);
  if (minutes > 0) return { ok: false, error: "tooManyPhoneChanges", minutes };

  // Only one number replacing another says anything about whose record it is.
  const answeredFor = record.user.authId !== null || (await answeredParentsOf(tx, { id: studentProfileId, centerId })).length > 0;
  const belongs = answeredFor && current !== null && phone !== null;
  if (belongs && !input.choice) return { ok: false, error: "askWhose" };
  const wrongPerson = belongs && input.choice === "wrongPerson";

  if (wrongPerson) {
    await closeAnswers(tx, { id: studentProfileId, centerId }, actorUserId);
    if (record.user.authId) await separateFromAccount(tx, { centerId, record, actorUserId }, now);
  }
  await tx.studentProfile.updateMany({ where: scopedWhere(centerId, { id: studentProfileId }), data: { phone } });
  // BUG8: a workspace's invitation went to the account with the number that was here.
  await tx.workspaceInvitation.updateMany({
    where: scopedWhere(centerId, { studentProfileId, status: "PENDING" as const }),
    data: { status: "CANCELLED", respondedAt: now },
  });
  // The number the student sent is on the record now, or the sender is not this student any more.
  await tx.studentNewNumber.deleteMany({
    where: scopedWhere(centerId, { studentProfileId, ...(wrongPerson || !phone ? {} : { phone }) }),
  });
  await writeAuditRow(tx, {
    centerId,
    actorUserId,
    action: PHONE_CHANGE_ACTION,
    entityType: "StudentProfile",
    entityId: studentProfileId,
    before: { userId: record.userId, set: current !== null },
    after: { how: !answeredFor ? "unclaimed" : wrongPerson ? "wrongPerson" : "sameStudent", set: phone !== null },
  });
  return { ok: true, changed: true };
}

/**
 * *Wrong person*: the record leaves the account for a new person with no login,
 * who has the name this branch has on file. Everything on the record stays at the
 * branch — classes, attendance, payments, the parents it is open to. The account
 * keeps everything else it has and gets a short notice.
 */
export async function separateFromAccount(
  tx: Tx,
  { centerId, record, actorUserId }: { centerId: string; record: LockedRecord; actorUserId: string },
  now: Date,
): Promise<void> {
  const named = record.firstName || record.lastName ? record : record.user;
  const person = await createPlaceholderPerson(
    {
      firstName: named.firstName ?? "",
      lastName: named.lastName ?? "",
      firstNameAr: named.firstNameAr,
      lastNameAr: named.lastNameAr,
      locale: record.user.locale,
    },
    tx,
  );
  const move = { centerId, studentProfileId: record.id, fromUserId: record.userId, toUserId: person.id };
  if (!(await moveStudentRecord(tx, move, { actorUserId }))) throw new Error("student record raced");
  await notify(tx, [
    { userId: record.userId, kind: "RECORD_UNLINKED", centerId, payload: {}, dedupeKey: dedupeKeys.recordUnlinked(centerId, now) },
  ]);
}

// ── A student's new number (D-GO3-9) ────────────────────────────────────────

export type ShareAsk = { phone: string; centers: { id: string; name: string; nameEn: string | null }[] };

/**
 * The records of this account whose branch has another number: its own ACTIVE
 * student records at live branches, never a workspace — and never one where they
 * are a teacher's private student (ADD6, D-ADD6-3): that branch gets no number.
 */
async function recordsToTell(db: Db, userId: string, phone: string) {
  return db.studentProfile.findMany({
    where: { userId, active: true, privateAt: null, center: ACCESSIBLE_CENTER, OR: [{ phone: null }, { phone: { not: phone } }] },
    select: { id: true, center: { select: { id: true, name: true, nameEn: true } } },
    orderBy: { createdAt: "asc" },
  });
}

/**
 * "Send it to your centers?" — asked once after an account confirms a number
 * (`User.phoneShareAskAt`), with the centres it would go to. Null while phones
 * are not verified: an unproven number is never sent to anyone.
 */
export async function shareAsk(db: Db, userId: string, env: Env = process.env): Promise<ShareAsk | null> {
  if (!phoneVerificationOn(env)) return null;
  const account = await db.user.findUnique({
    where: { id: userId },
    select: { authId: true, phone: true, phoneConfirmedAt: true, phoneShareAskAt: true },
  });
  if (!account?.authId || !account.phone || !account.phoneConfirmedAt || !account.phoneShareAskAt) return null;
  const records = await recordsToTell(db, userId, account.phone);
  return records.length > 0 ? { phone: account.phone, centers: records.map((record) => record.center) } : null;
}

/**
 * The student's answer. **No** tells nobody. **Yes** leaves the number waiting on
 * each branch's own student page and tells its OWNERs and MANAGERs — each branch
 * only its own line, never who else got it. A newer number replaces one still
 * waiting. Audited per branch, `student.phone.share`, ids only.
 */
export async function answerShareAsk(
  db: PrismaClient,
  params: { userId: string; send: boolean },
  env: Env = process.env,
  now: Date = new Date(),
): Promise<{ ok: true; sentTo: number } | { ok: false; error: "gone" }> {
  return db.$transaction(async (tx) => {
    await lockUsers(tx, [params.userId]);
    const ask = await shareAsk(tx, params.userId, env);
    if (!(await closeShareAsk(tx, params.userId)) || !ask) return { ok: false, error: "gone" } as const;
    // An older number still waiting somewhere is not theirs any more, whatever they answer.
    await tx.studentNewNumber.deleteMany({ where: { studentProfile: { userId: params.userId } } });
    if (!params.send) return { ok: true, sentTo: 0 } as const;

    const records = await recordsToTell(tx, params.userId, ask.phone);
    for (const { id: studentProfileId, center } of records) {
      await tx.studentNewNumber.create({ data: { centerId: center.id, studentProfileId, phone: ask.phone, createdAt: now } });
      await writeAuditRow(tx, {
        centerId: center.id,
        actorUserId: params.userId,
        action: "student.phone.share",
        entityType: "StudentProfile",
        entityId: studentProfileId,
        after: { how: "sent" },
      });
      const leads = await branchLeadIds(tx, center.id);
      await notify(tx, leads.map((userId) => ({
        userId,
        kind: "STUDENT_NEW_NUMBER" as const,
        centerId: center.id,
        payload: { studentProfileId },
        dedupeKey: dedupeKeys.studentNewNumber(studentProfileId, now),
      })));
    }
    return { ok: true, sentTo: records.length } as const;
  }, WRITE_TRANSACTION_OPTIONS);
}

/** "This student has a new number" on a branch's student page, or null. `id` names this very number: a newer one has another. */
export type WaitingNumber = { id: string; phone: string };

/** Only while the number is still the account's own confirmed one, and not on the record already. */
export async function waitingNewNumber(
  db: Db,
  params: { centerId: string; studentProfileId: string },
  env: Env = process.env,
): Promise<WaitingNumber | null> {
  if (!phoneVerificationOn(env)) return null;
  const row = await db.studentNewNumber.findFirst({
    where: scopedWhere(params.centerId, { studentProfileId: params.studentProfileId, studentProfile: { privateAt: null } }),
    select: {
      id: true, phone: true,
      studentProfile: { select: { phone: true, user: { select: { authId: true, phone: true, phoneConfirmedAt: true } } } },
    },
  });
  if (!row) return null;
  const { user, phone: onRecord } = row.studentProfile;
  const current = user.authId !== null && user.phoneConfirmedAt !== null && user.phone === row.phone;
  return current && onRecord !== row.phone ? { id: row.id, phone: row.phone } : null;
}

/**
 * **Use it** puts the student's number on this branch's record — the link stays,
 * and it does not count toward the hourly changes. **Ignore** leaves the record
 * as it is. `newNumberId` is the one the page showed: a newer number sent
 * meanwhile is not taken for it.
 */
export async function answerNewNumber(
  db: PrismaClient,
  params: { centerId: string; studentProfileId: string; newNumberId: string; actorUserId: string; use: boolean },
  env: Env = process.env,
): Promise<{ ok: true } | { ok: false; error: "gone" }> {
  const { centerId, studentProfileId, actorUserId } = params;
  return db.$transaction(async (tx) => {
    if (typeof (await lockRecord(tx, centerId, studentProfileId)) === "string") return { ok: false, error: "gone" } as const;
    const waiting = await waitingNewNumber(tx, { centerId, studentProfileId }, env);
    if (!waiting || waiting.id !== params.newNumberId) return { ok: false, error: "gone" } as const;
    if (params.use) {
      await tx.studentProfile.updateMany({ where: scopedWhere(centerId, { id: studentProfileId }), data: { phone: waiting.phone } });
    }
    await tx.studentNewNumber.deleteMany({ where: scopedWhere(centerId, { id: waiting.id }) });
    await writeAuditRow(tx, {
      centerId,
      actorUserId,
      action: params.use ? PHONE_CHANGE_ACTION : "student.phone.share",
      entityType: "StudentProfile",
      entityId: studentProfileId,
      after: { how: params.use ? "shared" : "ignored" },
    });
    return { ok: true } as const;
  }, WRITE_TRANSACTION_OPTIONS);
}
