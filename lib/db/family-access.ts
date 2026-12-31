import type { FamilyLinkSource, FamilyLinkStatus, Prisma, PrismaClient } from "@prisma/client";

// Relative imports on purpose — the gates run this module outside the Next.js
// runtime (the lib/db/parents.ts reasoning).
import { TOPIC_SINCE, type ParentTopic } from "../notifications/parent-topics.ts";
import { normalizePhone } from "../phone.ts";
import { writeAuditRow } from "./audit-row.ts";
import { ACCESSIBLE_CENTER, LIVE_WORKSPACE } from "./platform.ts";
import { privateNumbersWith, type NumberField } from "./private-door.ts";
import type { RecordPart } from "./record-part.ts";
import { scopedData, scopedWhere } from "./tenant-scope.ts";

/**
 * **What a parent's link opens (GO3B, D-GO3B-1).** A `FamilyLink` joins two
 * people and names no centre. This module says which of the child's records it
 * opens, one branch at a time — `opensRecord`, the only place the rule is
 * written. `activeChildLinks` (lib/db/parents.ts) reads with it, and every
 * count, card and refusal does too. A teacher's workspace is a branch here.
 *
 * | How the parent was linked        | What it opens                             |
 * |----------------------------------|-------------------------------------------|
 * | the student's own invitation     | every record of the child, now and later  |
 * | a code printed by a branch       | that branch's record                      |
 * | the parent phone                 | the records that hold the very number     |
 * | "My child" (D-GO3B-10)           | the record the parent answered for        |
 * | a number a **teacher** typed for | that teacher's classes and sessions of    |
 * | their private student (ADD7)     | that one record, and nothing else of it   |
 * | unknown                          | nothing                                   |
 *
 * The teacher's way (D-ADD7-4) is a `FamilyTeacherAccess` row beside the parent's
 * `FamilyAccess`: it counts as open (`opensRecord`) for the places, the branch's card
 * and its Remove, and `partOpened` says what of the record it opens. Any other way
 * opens all of it, and wins.
 *
 * The others are `FamilyAccess` rows, one per parent and record, and the
 * ways add up. A branch that removes a parent closes its own record whatever
 * the way, the student's invitation included (D-GO3B-6). A record that moves to
 * another person takes its rows along (lib/db/record-move.ts).
 *
 * No limit, refusal or answer to a branch reads another branch's record
 * (D-GO3B-7): everything a branch is told comes from `openLinksOf` of its own.
 */

type Db = PrismaClient | Prisma.TransactionClient;
type Tx = Prisma.TransactionClient;

/**
 * AA9 (T49, D-AA9): where a child's profile is readable by their parent — an
 * accessible branch or a live workspace. A function, not a constant: a session's
 * close reads this module, and platform.ts loads that close before its own lines.
 */
export const childProfileCenter = (): Prisma.CenterWhereInput => ({ OR: [ACCESSIBLE_CENTER, LIVE_WORKSPACE] });

/**
 * At most 2 parents (BUG3, note 14; D-BUG3-11 — 3 before), counted for each
 * record. The limits are read when a parent or a code is **added**, never on
 * what is there: a student who had 3 keeps them, and a new one is refused until
 * there is room.
 */
export const FAMILY_LIMITS = {
  /** Parents who open a record + the codes waiting for it. */
  slotsPerStudent: 2,
  /** Parents who open one record. */
  parentsPerStudent: 2,
  /**
   * What a record keeps when it moves to another person (`moveFamily`): a move
   * adds no parent, it only brings the ones there are, so the limit those were
   * let in under still decides.
   */
  keptOnMove: 3,
  childrenPerParent: 10,
} as const;

type ParentPhones = { parentPhone: string | null; parentAltPhone: string | null };

/** The two parent phones of a record, normalized, distinct, nulls dropped. */
export function parentPhonesOf(record: ParentPhones): string[] {
  return [...new Set([normalizePhone(record.parentPhone), normalizePhone(record.parentAltPhone)].filter((value): value is string => value !== null))];
}

/** The branch's own ways of a `FamilyAccess` row. */
export const OWN_ACCESS_COLUMNS = {
  parentUserId: true,
  codeAt: true,
  answeredAt: true,
  phone: true,
  phoneAt: true,
  phoneOffAt: true,
  removedAt: true,
} as const satisfies Prisma.FamilyAccessSelect;
/** A teacher's way in: never the number. */
export const WAY_COLUMNS = { teacherUserId: true, numberField: true, numberWrittenAt: true, phoneAt: true, answeredAt: true } as const satisfies Prisma.FamilyTeacherAccessSelect;
/** The columns of a `FamilyAccess` row the rule reads, and of the teachers' ways beside it. */
export const ACCESS_COLUMNS = { ...OWN_ACCESS_COLUMNS, teacherWays: { select: WAY_COLUMNS } } as const satisfies Prisma.FamilyAccessSelect;
export type AccessRow = Prisma.FamilyAccessGetPayload<{ select: typeof ACCESS_COLUMNS }>;

/** Whether the parent phone still opens this record: the number that opened it is on it, and was not taken off since. */
function phoneOpens(row: AccessRow, record: ParentPhones): boolean {
  return row.phone !== null && row.phoneOffAt === null && parentPhonesOf(record).includes(row.phone);
}

/** Whether a row opens the whole record by itself. */
function rowOpensWhole(row: AccessRow | undefined, record: ParentPhones): boolean {
  return Boolean(row && !row.removedAt && (row.codeAt || row.answeredAt || phoneOpens(row, record)));
}

/** Whether a row opens anything of its record by itself, whatever the link's source. */
export function rowOpens(row: AccessRow | undefined, record: ParentPhones): boolean {
  return rowOpensWhole(row, record) || Boolean(row && !row.removedAt && row.teacherWays.length > 0);
}

type Link = { status: FamilyLinkStatus; source: FamilyLinkSource };

/** Whether this link lets its parent read **all** of this record (D-GO3B-1, D-GO3B-6). */
export function opensWhole(link: Link, record: ParentPhones, row: AccessRow | undefined): boolean {
  if (link.status !== "ACTIVE" || row?.removedAt) return false;
  return link.source === "STUDENT_INVITE" || rowOpensWhole(row, record);
}

/**
 * **What of this record the link opens** (D-ADD7-4): all of it (`onlyTeachers: null`),
 * the classes and sessions of the teachers whose number let the parent in, or
 * nothing. Every reader of the parent portal takes the answer (lib/db/record-part.ts).
 */
export function partOpened(link: Link, record: ParentPhones, row: AccessRow | undefined): { onlyTeachers: RecordPart } | null {
  if (opensWhole(link, record, row)) return { onlyTeachers: null };
  if (link.status !== "ACTIVE" || !row || row.removedAt || row.teacherWays.length === 0) return null;
  return { onlyTeachers: row.teacherWays.map((way) => way.teacherUserId) };
}

/** **The rule** (D-GO3B-1, D-GO3B-6): whether this link lets its parent read this record, or a part of it. */
export function opensRecord(link: Link, record: ParentPhones, row: AccessRow | undefined): boolean {
  return partOpened(link, record, row) !== null;
}

/**
 * Since when this link opens this record without a break, or null while it does
 * not (ADD2, D-ADD2-3). A removal takes every way but the student's own
 * invitation away, and only the branch's next code opens the record again
 * (D-GO3B-6), so a code is the newest start there can be; without one, the
 * oldest way that still stands. Nothing that happened before it is told to the
 * parent: not what came before they were linked, nor while they were removed.
 */
export function openedAt(link: Link & { createdAt: Date }, record: ParentPhones, row: AccessRow | undefined): Date | null {
  if (!opensWhole(link, record, row)) return null;
  if (row?.codeAt) return row.codeAt;
  if (link.source === "STUDENT_INVITE") return link.createdAt;
  const ways = [row?.answeredAt, row && phoneOpens(row, record) ? row.phoneAt : null].filter((at): at is Date => at instanceof Date);
  return ways.length > 0 ? new Date(Math.min(...ways.map((at) => at.getTime()))) : link.createdAt;
}

/**
 * The same for one teacher's classes and sessions (D-ADD7-6): since the whole record
 * opened, or since that teacher's number let the parent in, whichever is older.
 */
export function openedForTeacher(
  link: Link & { createdAt: Date },
  record: ParentPhones,
  row: AccessRow | undefined,
  teacherUserId: string,
): Date | null {
  const whole = openedAt(link, record, row);
  const way = link.status === "ACTIVE" && !row?.removedAt ? row?.teacherWays.find((entry) => entry.teacherUserId === teacherUserId) : undefined;
  const moments = [whole, way?.phoneAt, way?.answeredAt].filter((at): at is Date => at instanceof Date);
  return moments.length > 0 ? new Date(Math.min(...moments.map((at) => at.getTime()))) : null;
}

// ── One record, and who may read it ─────────────────────────────────────────

const RECORD_COLUMNS = {
  id: true,
  centerId: true,
  userId: true,
  privateAt: true,
  privateEndedAt: true,
  parentPhone: true,
  parentAltPhone: true,
  familyAccess: { select: ACCESS_COLUMNS },
  user: {
    select: {
      authId: true,
      familyLinksAsStudent: {
        where: { status: "ACTIVE" as const },
        select: { id: true, parentUserId: true, status: true, source: true, createdAt: true },
        orderBy: [{ createdAt: "asc" as const }, { id: "asc" as const }],
      },
    },
  },
} satisfies Prisma.StudentProfileSelect;
export type FamilyRecord = Prisma.StudentProfileGetPayload<{ select: typeof RECORD_COLUMNS }>;

/** One branch's own record, with its parents. Null for another branch's id. */
export async function familyRecord(db: Db, centerId: string, studentProfileId: string): Promise<FamilyRecord | null> {
  return db.studentProfile.findFirst({ where: scopedWhere(centerId, { id: studentProfileId }), select: RECORD_COLUMNS });
}

/** The child's record at a branch, by the child (a code names the child and the branch that printed it). */
export async function familyRecordOf(db: Db, centerId: string, studentUserId: string): Promise<FamilyRecord | null> {
  return db.studentProfile.findFirst({ where: scopedWhere(centerId, { userId: studentUserId }), select: RECORD_COLUMNS });
}

/** Every record of a child — for the child's own limit and their own page, never for a branch's. */
async function familyRecordsOf(db: Db, studentUserId: string): Promise<FamilyRecord[]> {
  return db.studentProfile.findMany({ where: { userId: studentUserId }, select: RECORD_COLUMNS });
}

export const rowOf = (record: Pick<FamilyRecord, "familyAccess">, parentUserId: string): AccessRow | undefined =>
  record.familyAccess.find((row) => row.parentUserId === parentUserId);

/**
 * Whether **the branch** may know this parent by name (D-ADD6-3, D-ADD7-16). Not while the
 * student is a teacher's private one; and afterwards not a parent who sees the record
 * through that teacher's number alone: the center's own number, a code it printed or the
 * student's invitation is what makes them known to it.
 */
export function namedToBranch(record: FamilyRecord, parentUserId: string): boolean {
  if (record.privateAt) return false;
  if (!record.privateEndedAt) return true;
  return record.user.familyLinksAsStudent.some((link) => link.parentUserId === parentUserId && opensWhole(link, record, rowOf(record, parentUserId)));
}

/** Of these records of one branch, those that are or were a teacher's private student: everybody else's parents are named as before. */
export async function onceIsPrivate(db: Db, centerId: string, studentProfileIds: readonly string[]): Promise<Map<string, FamilyRecord>> {
  if (studentProfileIds.length === 0) return new Map();
  const rows = await db.studentProfile.findMany({
    where: scopedWhere(centerId, { id: { in: [...new Set(studentProfileIds)] }, OR: [{ privateAt: { not: null } }, { privateEndedAt: { not: null } }] }),
    select: RECORD_COLUMNS,
  });
  return new Map(rows.map((row) => [row.id, row]));
}

/** The links that open this record. */
export function openLinksOf(record: FamilyRecord): FamilyRecord["user"]["familyLinksAsStudent"] {
  return record.user.familyLinksAsStudent.filter((link) => opensRecord(link, record, rowOf(record, link.parentUserId)));
}

/** One parent, about one of a branch's records. */
export type RecordParent = { parentUserId: string; studentProfileId: string };

/**
 * **Who is told about a child's day** (ADD2, D-ADD2-2): for each of these
 * records of **one branch** (`who`, always scoped to it), the parents whose link
 * opens it — the rule above, nothing beside it — who want this topic, and for
 * whom `happenedAt` is neither before they switched it on nor before the record
 * opened to them.
 *
 * `event.teacherUserId` is whose class or session it happened in (`teacherOfSession`):
 * a parent who sees only one teacher's part hears of that teacher's alone (D-ADD7-6).
 *
 * One bounded read, and none beyond the first statement when none of the
 * records has such a parent. It reads no other branch, says nothing to the
 * branch, and an inactive record or a branch parents cannot open tells nobody.
 */
export async function openParentsOf(
  db: Db,
  centerId: string,
  who: Prisma.StudentProfileWhereInput,
  topic: ParentTopic,
  event: { at: Date; teacherUserId: string },
): Promise<RecordParent[]> {
  const happenedAt = event.at;
  const wanted = { status: "ACTIVE" as const, parentUser: { [TOPIC_SINCE[topic]]: { lte: happenedAt } } } satisfies Prisma.FamilyLinkWhereInput;
  const records = await db.studentProfile.findMany({
    where: scopedWhere(centerId, {
      AND: [who, { active: true, center: childProfileCenter(), user: { familyLinksAsStudent: { some: wanted } } }],
    }),
    select: {
      ...RECORD_COLUMNS,
      user: { select: { ...RECORD_COLUMNS.user.select, familyLinksAsStudent: { ...RECORD_COLUMNS.user.select.familyLinksAsStudent, where: wanted } } },
    },
  });
  return records.flatMap((record) =>
    openLinksOf(record)
      .filter((link) => (openedForTeacher(link, record, rowOf(record, link.parentUserId), event.teacherUserId)?.getTime() ?? Infinity) <= happenedAt.getTime())
      .map((link) => ({ parentUserId: link.parentUserId, studentProfileId: record.id })),
  );
}

/** How many parents, besides this one, open the record. */
export function parentsBeside(record: FamilyRecord, parentUserId: string | null): number {
  return openLinksOf(record).filter((link) => link.parentUserId !== parentUserId).length;
}

/**
 * The record's places in use (D-GO3B-7): the parents who open it, the branch's
 * own waiting code, and the student's waiting invitations — which open every
 * record. Never another branch's code, and never a parent who cannot see this
 * record.
 */
export async function recordSlotsInUse(db: Db, record: FamilyRecord): Promise<number> {
  const waiting = await db.familyInvitation.count({
    where: {
      studentUserId: record.userId,
      status: "PENDING",
      OR: [{ source: "STUDENT_INVITE" }, { source: "CENTER_CODE", issuingCenterId: record.centerId }],
    },
  });
  return openLinksOf(record).length + waiting;
}

/**
 * The student's own places, for their own invitation: it opens every record, so
 * the fullest one decides — and with no record yet, the parents they invited.
 * Told to the student alone.
 */
export async function studentSlotsInUse(db: Db, studentUserId: string): Promise<number> {
  const [invited, waiting, records] = await Promise.all([
    db.familyLink.count({ where: { studentUserId, status: "ACTIVE", source: "STUDENT_INVITE" } }),
    db.familyInvitation.count({ where: { studentUserId, status: "PENDING", source: "STUDENT_INVITE" } }),
    familyRecordsOf(db, studentUserId),
  ]);
  const used = await Promise.all(records.map((record) => recordSlotsInUse(db, record)));
  return Math.max(invited + waiting, ...used);
}

/** The most parents, besides this one (null: all of them), that open any one record of the child. */
export async function mostParentsBeside(db: Db, studentUserId: string, parentUserId: string | null): Promise<number> {
  const [invited, records] = await Promise.all([
    db.familyLink.count({
      where: { studentUserId, status: "ACTIVE", source: "STUDENT_INVITE", ...(parentUserId ? { parentUserId: { not: parentUserId } } : {}) },
    }),
    familyRecordsOf(db, studentUserId),
  ]);
  return Math.max(invited, ...records.map((record) => parentsBeside(record, parentUserId)));
}

// ── Opening and closing one record ──────────────────────────────────────────

type RecordKey = { id: string; centerId: string };

/** Writes one way into a record for a parent. Only a branch's code undoes that branch's removal (D-GO3B-6). */
export async function openForParent(
  tx: Tx,
  record: RecordKey,
  parentUserId: string,
  way: { codeAt: Date } | { answeredAt: Date } | { phone: string; phoneAt: Date },
): Promise<void> {
  const data = "phone" in way ? { ...way, phoneOffAt: null } : way;
  const reopened = "codeAt" in way ? { removedAt: null, removedBy: null, removedReason: null } : {};
  await tx.familyAccess.upsert({
    where: { parentUserId_studentProfileId: { parentUserId, studentProfileId: record.id } },
    create: scopedData(record.centerId, { studentProfileId: record.id, parentUserId, ...data }),
    update: { ...data, ...reopened },
  });
}

/** The way in through a teacher's number (D-ADD7-4): beside the parent's row of this record, which opens nothing by itself. */
export async function openForParentOfTeacher(
  tx: Tx,
  record: RecordKey,
  parentUserId: string,
  teacherUserId: string,
  way: { answeredAt: Date } | { numberField: NumberField; numberWrittenAt: Date | null; phoneAt: Date },
): Promise<void> {
  const access = await tx.familyAccess.upsert({
    where: { parentUserId_studentProfileId: { parentUserId, studentProfileId: record.id } },
    create: scopedData(record.centerId, { studentProfileId: record.id, parentUserId }),
    update: {},
    select: { id: true },
  });
  await tx.familyTeacherAccess.upsert({
    where: { accessId_teacherUserId: { accessId: access.id, teacherUserId } },
    create: scopedData(record.centerId, { accessId: access.id, teacherUserId, ...way }),
    update: way,
  });
}

/**
 * What a teacher's number no longer opens closes (D-ADD7-8): the ways of theirs for
 * which `closes` names a half to take back. A way with nothing left is deleted; a
 * parent left with none has it audited, as when a branch takes a number off. The same
 * number written in the other place (`moved`) stays the way it was.
 */
export async function closeTeacherWays(
  tx: Tx,
  key: RecordKey,
  teacherUserId: string,
  closes: (way: AccessRow["teacherWays"][number]) => { number: boolean; answer: boolean; moved?: { numberField: NumberField; numberWrittenAt: Date | null } },
  audit: { actorUserId: string; by: "parentPhone" | "wrongPerson" },
): Promise<void> {
  const ways = await tx.familyTeacherAccess.findMany({
    where: scopedWhere(key.centerId, { teacherUserId, access: { studentProfileId: key.id } }),
    select: { id: true, access: { select: { parentUserId: true } }, ...ACCESS_COLUMNS.teacherWays.select },
  });
  const touched: string[] = [];
  for (const { id, access, ...way } of ways) {
    const { number, answer, moved } = closes(way);
    if (moved && !number) await tx.familyTeacherAccess.updateMany({ where: scopedWhere(key.centerId, { id }), data: moved });
    const [phoneAt, answeredAt] = [number ? null : way.phoneAt, answer ? null : way.answeredAt];
    if (phoneAt === way.phoneAt && answeredAt === way.answeredAt) continue;
    touched.push(access.parentUserId);
    if (!phoneAt && !answeredAt) await tx.familyTeacherAccess.deleteMany({ where: scopedWhere(key.centerId, { id }) });
    else {
      await tx.familyTeacherAccess.updateMany({
        where: scopedWhere(key.centerId, { id }),
        data: { phoneAt, answeredAt, ...(phoneAt ? {} : { numberField: null, numberWrittenAt: null }) },
      });
    }
  }
  if (touched.length === 0) return;
  const record = await familyRecord(tx, key.centerId, key.id);
  for (const link of record?.user.familyLinksAsStudent ?? []) {
    if (!record || !touched.includes(link.parentUserId) || opensRecord(link, record, rowOf(record, link.parentUserId))) continue;
    await writeAuditRow(tx, {
      centerId: key.centerId,
      actorUserId: audit.actorUserId,
      action: "family.link.revoke",
      entityType: "FamilyLink",
      entityId: link.id,
      before: { status: "ACTIVE" },
      after: { status: "REVOKED", by: audit.by, studentProfileId: key.id },
    });
  }
}

/** The branch removes this parent: every way into its record goes, a teacher's too (the trigger `FamilyAccess_removed_teacher_ways`), and the mark stays. */
export async function removeParentHere(
  tx: Tx,
  record: RecordKey,
  parentUserId: string,
  by: { actorUserId: string; reason: string | null; now: Date },
): Promise<void> {
  const closed = {
    codeAt: null, answeredAt: null, phone: null, phoneAt: null, phoneOffAt: null,
    removedAt: by.now, removedBy: by.actorUserId, removedReason: by.reason,
  };
  await tx.familyAccess.upsert({
    where: { parentUserId_studentProfileId: { parentUserId, studentProfileId: record.id } },
    create: scopedData(record.centerId, { studentProfileId: record.id, parentUserId, ...closed }),
    update: closed,
  });
}

/** The parents who said "My child" about this very record (D-GO3B-10). */
export async function answeredParentsOf(tx: Tx, record: RecordKey): Promise<string[]> {
  const rows = await tx.familyAccess.findMany({
    where: scopedWhere(record.centerId, { studentProfileId: record.id, answeredAt: { not: null } }),
    select: { parentUserId: true },
  });
  return rows.map((row) => row.parentUserId);
}

/**
 * *Wrong person* (D-GO3B-10): the number on this record was never this
 * student's, so an answer given because of it falls. A code this branch gave the
 * parent, or their number as the parent phone, is another matter and stays.
 */
export async function closeAnswers(tx: Tx, key: RecordKey, actorUserId: string): Promise<void> {
  const answered = await answeredParentsOf(tx, key);
  if (answered.length === 0) return;
  await tx.familyAccess.updateMany({ where: scopedWhere(key.centerId, { studentProfileId: key.id }), data: { answeredAt: null } });
  const record = await familyRecord(tx, key.centerId, key.id);
  for (const link of record?.user.familyLinksAsStudent ?? []) {
    if (!record || !answered.includes(link.parentUserId) || opensRecord(link, record, rowOf(record, link.parentUserId))) continue;
    await writeAuditRow(tx, {
      centerId: key.centerId,
      actorUserId,
      action: "family.link.revoke",
      entityType: "FamilyLink",
      entityId: link.id,
      before: { status: "ACTIVE" },
      after: { status: "REVOKED", by: "wrongPerson", studentProfileId: key.id },
    });
  }
}

/**
 * The login leaves this person (a branch unlinked it, or its record moves on),
 * and with it the one who could invite: a parent they invited keeps the records
 * there are — each branch's own — and gains none added later. The codes they
 * had sent stop working. `leaving`: a record that has just moved off them.
 */
export async function bindInvitesToRecords(tx: Tx, studentUserId: string, now: Date, leaving?: FamilyRecord): Promise<void> {
  const invited = await tx.familyLink.findMany({
    where: { studentUserId, status: "ACTIVE", source: "STUDENT_INVITE" },
    select: { id: true, parentUserId: true, status: true, source: true, createdAt: true },
  });
  if (invited.length > 0) {
    for (const record of [...(await familyRecordsOf(tx, studentUserId)), ...(leaving ? [leaving] : [])]) {
      for (const link of invited) {
        if (opensRecord(link, record, rowOf(record, link.parentUserId))) {
          await openForParent(tx, record, link.parentUserId, { codeAt: link.createdAt });
        }
      }
    }
    await tx.familyLink.updateMany({ where: { id: { in: invited.map((link) => link.id) } }, data: { source: "CENTER_CODE" } });
  }
  await tx.familyInvitation.updateMany({
    where: { studentUserId, source: "STUDENT_INVITE", status: "PENDING" },
    data: { status: "REVOKED", revokedAt: now },
  });
}

/**
 * A parent who unlinks a child is not asked "Is this your child?" about them
 * at once (D-GO3B-10): each record with the parent's own number is answered
 * "Not mine" as it stands. Account offers Undo for 7 days, like any such answer.
 */
export async function declineChildQuestions(tx: Tx, pair: { parentUserId: string; studentUserId: string }, now: Date): Promise<void> {
  const parent = await tx.user.findUnique({ where: { id: pair.parentUserId }, select: { phone: true } });
  if (!parent?.phone) return;
  const [records, typed] = await Promise.all([
    tx.studentProfile.findMany({
      where: { userId: pair.studentUserId, user: { authId: null } },
      select: { id: true, centerId: true, phone: true, phoneWrittenAt: true },
    }),
    // ADD7: her number may be on a teacher's copy, not on the record.
    privateNumbersWith(tx, parent.phone, { fields: ["phone"], asking: true }),
  ]);
  const asked = records.flatMap((record) => {
    const number = record.phone === parent.phone ? record : typed.find((entry) => entry.studentProfileId === record.id);
    return number ? [{ id: record.id, centerId: record.centerId, phoneWrittenAt: "writtenAt" in number ? number.writtenAt : number.phoneWrittenAt }] : [];
  });
  await tx.phoneAnswer.createMany({
    data: asked.map((record) => ({
      userId: pair.parentUserId,
      centerId: record.centerId,
      studentProfileId: record.id,
      kind: "NOT_MINE" as const,
      phone: parent.phone!,
      phoneWrittenAt: record.phoneWrittenAt,
      answeredAt: now,
    })),
  });
}
