import type { Prisma, PrismaClient } from "@prisma/client";

// Relative imports on purpose — `npm run check:parent` and sign-up
// (`lib/auth/identity-link.ts`) run this module outside the Next.js runtime.
import { parentPhoneAutoLinkEnabled } from "../auth/auth-config.ts";
import { confirmedPhoneWhere } from "../auth/phone-verification.ts";
import { dedupeKeys } from "../notifications/kinds.ts";
import { normalizePhone } from "../phone.ts";
import { writeAuditRow } from "./audit-row.ts";
import {
  ACCESS_COLUMNS,
  FAMILY_LIMITS,
  familyRecord,
  openForParent,
  openForParentOfTeacher,
  opensRecord,
  opensWhole,
  parentPhonesOf,
  partOpened,
  recordSlotsInUse,
  rowOf,
  type AccessRow,
} from "./family-access.ts";
import { notify } from "./notifications.ts";
import { activeChildLinks, lockParent, lockStudent, parentWays } from "./parents.ts";
import { lastReleaseOf, numbersStillGood, writtenSince } from "./phone-release.ts";
import { ACCESSIBLE_CENTER, LIVE_WORKSPACE } from "./platform.ts";
import { lockStudentRecord, onlyTheirs, PARENT_FIELDS, privateNumbersWith, type NumberField } from "./private-door.ts";
import { scopedWhere } from "./tenant-scope.ts";

/**
 * **Parents linked by phone (AA9, T8 — the user's decision, reversing F3's
 * "codes only" and Z13's "never parentPhone" for this one case).** The only
 * place the rule lives. A student's parent phone — `parentPhone` or
 * `parentAltPhone` on an active profile at a live BRANCH, or at a live
 * PERSONAL workspace (T49) — links that student's `User` to the account whose
 * `User.phone` equals it, **and opens that one record** (GO3B, D-GO3B-1): a
 * branch's own record speaks for that branch alone, so another branch opens only
 * when its own record holds the number too.
 *
 * 1. **Who can be linked.** The account has a login (`authId`), is not the
 *    student themself, is not a platform admin, and is not a student account
 *    (F3's rule: a parent needs their own parent account — `parentWays`, which
 *    lets one that joined as PARENT stay a parent). The student needs
 *    no login — a FamilyLink is between two Users, and a branch-created
 *    student is a User without one; when they sign up later, Z13 links the
 *    login to that same User, so the parent keeps the child.
 * 2. **What it writes.** An ACTIVE `FamilyLink`, source `PARENT_PHONE`, no
 *    invitation, and the record's `FamilyAccess` with the number that opened it;
 *    audited `family.link.create` at that branch (ids only, `source:
 *    PARENT_PHONE`); the parent told (`FAMILY_AUTO_LINKED`, payload
 *    `{ studentUserId }`) and the student, when they have a login
 *    (`FAMILY_AUTO_LINKED_STUDENT`, payload `{ parentUserId }`). One more branch
 *    for a parent already linked: the same, as `FAMILY_BRANCH_OPENED` and
 *    `…_STUDENT`, which name that branch (D-GO3B-3). Never the branch (T9). The
 *    parent's PARENT experience follows from the ACTIVE link
 *    (`lib/auth/experiences.ts`); `signupIntent` is never changed.
 * 3. **What it never does.** Relink a REVOKED pair (a code is needed —
 *    revocation is final), open a record whose branch removed that parent, or go
 *    past the limits (2 for each record, counted at that branch alone; 10
 *    children per parent — a full cap skips, `capReached`).
 *    **When the number leaves (GO3B, D-GO3B-6).** A branch that takes the number
 *    off its record closes what it opened there, at once; written there again,
 *    it opens again. A parent who changes their own number loses nothing: the
 *    number that opened the record is kept with it.
 * 4. **When it runs.** (a) Staff save a student (add, edit, import; a teacher's
 *    workspace add or edit) — `linkParentsOfProfile`, also when no parent phone
 *    is left; (b) an account signs up or changes its `User.phone` —
 *    `linkChildrenOfAccount`. Never on a read, never from a student's own
 *    profile completion.
 * 5. **The flag.** `PARENT_PHONE_AUTOLINK` (lib/auth/auth-config.ts): on in dev
 *    and staging, off in production unless set. While phones are **not**
 *    verified, a person who registers another person's phone could be linked to
 *    that person's children (docs/00 §2.1 A), so production leaves it off.
 * 6. **Only a confirmed phone, while verification is on (GO2, D-GO2)** — then
 *    the flag is safe to turn on. An account links when it confirms its number
 *    (`confirmAccountPhone`), not when it types it.
 * 7. **A released number starts clean (GO2).** A parent phone written before
 *    KayEdu released that number links nobody until the centre writes it again
 *    (`lib/db/phone-release.ts`).
 * 8. **A teacher's private student (ADD7, D-ADD7-3, -4).** The parent phones a
 *    teacher keeps for one link by the same rules, limits and switch, and open that
 *    teacher's classes and sessions of that one record — only while everything on it
 *    is theirs (`onlyTheirs`), decided on the locked record. The numbers themselves
 *    are not read here: an account's own number is looked up through the door
 *    (`lib/db/private-door.ts`), and the teacher's writer hands over what it has just
 *    saved (`linkParentsOfOwnContact`). A teacher's number never links the teacher.
 *
 * Locks: a teacher's private records first (sorted), then every student (sorted), then every parent (sorted) — the same
 * advisory keys as lib/db/parents.ts, whose single-pair paths take student
 * then parent, so no two orders can deadlock.
 */

type Db = PrismaClient | Prisma.TransactionClient;
type Tx = Prisma.TransactionClient;
type Env = Record<string, string | undefined>;

export const FAMILY_AUTO_LINK_SOURCE = "PARENT_PHONE" as const;

/** Why a record was not opened — a log label, never shown with a name or a phone. */
export type AutoLinkSkip =
  | "alreadyLinked" | "recordGone" | "removedHere" | "revokedPair" | "studentAccount" | "capReached" | "childLimit"
  /** ADD7: a teacher's number, and the student has something here that is not that teacher's. */
  | "notOnlyTheirs";

export type AutoLinkOutcome = {
  /** The FamilyLink id of each record opened. */
  linked: string[];
  skipped: { studentUserId: string; parentUserId: string; reason: AutoLinkSkip }[];
};

const NONE: AutoLinkOutcome = { linked: [], skipped: [] };

/** A profile whose parent phone may link: active, at a live branch or a live workspace. */
const LINKABLE_PROFILE = {
  active: true,
  center: { OR: [ACCESSIBLE_CENTER, LIVE_WORKSPACE] },
} satisfies Prisma.StudentProfileWhereInput;

/** An account a parent phone may reach (rules 1 and 6, the account half). */
const parentAccount = (env: Env) =>
  ({ authId: { not: null }, isPlatformAdmin: false, ...confirmedPhoneWhere(env) }) satisfies Prisma.UserWhereInput;

/** The columns `parentPhonesOf` and `parentPhonesThatLink` read. */
const PARENT_PHONES = { parentPhone: true, parentAltPhone: true, parentPhoneWrittenAt: true, parentAltPhoneWrittenAt: true } as const;
type ParentPhones = {
  parentPhone: string | null;
  parentAltPhone: string | null;
  parentPhoneWrittenAt: Date | null;
  parentAltPhoneWrittenAt: Date | null;
};

/** The parent phones of a record that may link (rule 7): each written after its last release. */
async function parentPhonesThatLink(db: Db, profile: ParentPhones): Promise<string[]> {
  const phone = normalizePhone(profile.parentPhone);
  const alt = normalizePhone(profile.parentAltPhone);
  return numbersStillGood(db, [
    ...(phone ? [{ phone, writtenAt: profile.parentPhoneWrittenAt }] : []),
    ...(alt ? [{ phone: alt, writtenAt: profile.parentAltPhoneWrittenAt }] : []),
  ]);
}

export type AutoLinkVia = "staffSave" | "signup" | "phoneChange" | "phoneConfirm" | "workspaceMove" | "recordMove" | "backfill";

/** A number a teacher typed for their private student: whose, which of the two, and when. */
type TeacherNumber = { teacherUserId: string; field: NumberField; writtenAt: Date | null };

/** One branch's record that names a parent — or a teacher's copy beside it, which opens that teacher's part alone. */
type Match = { centerId: string; studentProfileId: string; studentUserId: string; hasLogin: boolean; teacher?: TeacherNumber };

/**
 * Whether this parent's phone would open this record now, and if not why —
 * reads only (rule 3). `openByPhone` decides with it under its locks; the
 * backfill's dry run (`scripts/family-auto-link-backfill.ts`) prints it.
 */
export async function autoLinkDecision(
  db: Db,
  target: { parentUserId: string; centerId: string; studentProfileId: string; teacher?: TeacherNumber },
): Promise<{ ok: true; link: { id: string } | null } | { ok: false; reason: AutoLinkSkip }> {
  const { teacher } = target;
  if (teacher && !(await onlyTheirs(db, { ...target, teacherUserId: teacher.teacherUserId }))) return { ok: false, reason: "notOnlyTheirs" };
  const record = await familyRecord(db, target.centerId, target.studentProfileId);
  if (!record) return { ok: false, reason: "recordGone" };
  const row = rowOf(record, target.parentUserId);
  if (row?.removedAt) return { ok: false, reason: "removedHere" };
  const link = await db.familyLink.findUnique({
    where: { parentUserId_studentUserId: { parentUserId: target.parentUserId, studentUserId: record.userId } },
    select: { id: true, status: true, source: true },
  });
  if (link?.status === "REVOKED") return { ok: false, reason: "revokedPair" };
  if (link && opens(link, record, row, teacher)) return { ok: false, reason: "alreadyLinked" };
  if ((await parentWays(db, target.parentUserId)) !== "every") return { ok: false, reason: "studentAccount" };
  // One number of theirs in place of another, on this very save: they were in, and stay in, however many there are (BUG3, note 14).
  // A parent who sees a part of it has a place already, and the whole takes no second one (ADD7).
  const wasIn = link !== null && ((row !== undefined && row.phone !== null && row.phoneOffAt === null) || opensRecord(link, record, row));
  if (!wasIn && (await recordSlotsInUse(db, record)) >= FAMILY_LIMITS.slotsPerStudent) return { ok: false, reason: "capReached" };
  if (link) return { ok: true, link };
  const children = await db.familyLink.count({ where: { parentUserId: target.parentUserId, status: "ACTIVE" } });
  return children >= FAMILY_LIMITS.childrenPerParent ? { ok: false, reason: "childLimit" } : { ok: true, link: null };
}

/** Whether the link opens already what this number would: the whole record, or that teacher's part of it. */
function opens(link: Parameters<typeof partOpened>[0], record: Parameters<typeof partOpened>[1], row: AccessRow | undefined, teacher: TeacherNumber | undefined): boolean {
  if (!teacher) return opensWhole(link, record, row);
  const part = partOpened(link, record, row);
  return part !== null && (part.onlyTeachers === null || part.onlyTeachers.includes(teacher.teacherUserId));
}

/**
 * Opens one record for one parent by the number on it, under locks the caller
 * already holds. Returns the link id, or why it skipped.
 */
async function openByPhone(
  tx: Tx,
  target: Match & { parentUserId: string; phone: string },
  audit: { actorUserId: string | null; via: AutoLinkVia },
): Promise<{ ok: true; linkId: string } | { ok: false; reason: AutoLinkSkip }> {
  const { parentUserId, studentUserId, centerId, teacher } = target;
  const now = new Date();
  const record = { id: target.studentProfileId, centerId };
  const here = { studentProfileId: record.id, parentUserId };
  const decision = await autoLinkDecision(tx, target);
  const teacherWay = teacher && { numberField: teacher.field, numberWrittenAt: teacher.writtenAt, phoneAt: now };
  if (teacher && teacherWay && !decision.ok) {
    // In already: the number is one more way into that teacher's part, kept without a word (the ways add up).
    if (decision.reason === "alreadyLinked" && (await parentWays(tx, parentUserId)) === "every") {
      const way = (await familyRecord(tx, centerId, record.id))?.familyAccess.find((row) => row.parentUserId === parentUserId)?.teacherWays.find((entry) => entry.teacherUserId === teacher.teacherUserId);
      if (way?.numberField !== teacher.field || way.numberWrittenAt?.getTime() !== teacher.writtenAt?.getTime()) {
        await openForParentOfTeacher(tx, record, parentUserId, teacher.teacherUserId, { ...teacherWay, phoneAt: way?.phoneAt ?? now });
      }
    }
    return decision;
  }
  // One number of theirs in place of another, on this very save: it was open and stays open.
  const replaced = decision.ok && decision.link !== null && (await tx.familyAccess.count({ where: scopedWhere(centerId, { ...here, phone: { not: null }, phoneOffAt: null }) })) === 1;
  if (!decision.ok || replaced) {
    // Open some other way: the number is one more way in, kept without a word (the ways add up).
    if (replaced || (!decision.ok && decision.reason === "alreadyLinked" && (await parentWays(tx, parentUserId)) === "every")) {
      await tx.familyAccess.updateMany({
        where: scopedWhere(centerId, { ...here, OR: [{ phone: null }, { phone: { not: target.phone } }, { phoneOffAt: { not: null } }] }),
        data: { phone: target.phone, phoneAt: now, phoneOffAt: null },
      });
    }
    return decision.ok ? { ok: false, reason: "alreadyLinked" } : decision;
  }

  const linkId =
    decision.link?.id ??
    (
      await tx.familyLink.create({
        data: { parentUserId, studentUserId, status: "ACTIVE", source: FAMILY_AUTO_LINK_SOURCE, createdAt: now, accessSetAt: now },
        select: { id: true },
      })
    ).id;
  if (teacher && teacherWay) await openForParentOfTeacher(tx, record, parentUserId, teacher.teacherUserId, teacherWay);
  else await openForParent(tx, record, parentUserId, { phone: target.phone, phoneAt: now });
  await writeAuditRow(tx, {
    centerId,
    actorUserId: audit.actorUserId,
    action: "family.link.create",
    entityType: "FamilyLink",
    entityId: linkId,
    // The same whether or not the parent is linked at another branch: this is one branch's row (D-GO3B-7).
    after: { status: "ACTIVE", source: FAMILY_AUTO_LINK_SOURCE, studentProfileId: record.id, via: audit.via },
  });
  const more = decision.link !== null;
  await notify(tx, [
    {
      userId: parentUserId,
      kind: more ? "FAMILY_BRANCH_OPENED" : "FAMILY_AUTO_LINKED",
      centerId: more ? centerId : null,
      payload: { studentUserId },
      dedupeKey: more ? dedupeKeys.familyBranchOpened(studentUserId, centerId, now) : dedupeKeys.familyAutoLinked(studentUserId, now),
    },
    ...(target.hasLogin
      ? [
          {
            userId: studentUserId,
            kind: more ? ("FAMILY_BRANCH_OPENED_STUDENT" as const) : ("FAMILY_AUTO_LINKED_STUDENT" as const),
            centerId: more ? centerId : null,
            payload: { parentUserId },
            dedupeKey: more ? dedupeKeys.familyBranchOpenedStudent(parentUserId, centerId, now) : dedupeKeys.familyAutoLinkedStudent(parentUserId, now),
          },
        ]
      : []),
  ]);
  return { ok: true, linkId };
}

/** Takes the locks in the one order: students, then parents, each sorted. */
async function lockAll(tx: Tx, studentUserIds: readonly string[], parentUserIds: readonly string[]) {
  for (const id of [...new Set(studentUserIds)].sort()) await lockStudent(tx, id);
  for (const id of [...new Set(parentUserIds)].sort()) await lockParent(tx, id);
}

/** A cap skip is logged for staff (D-AA9-6): ids only, the label staff see on the student page. */
function logSkips(outcome: AutoLinkOutcome) {
  for (const skip of outcome.skipped) {
    if (skip.reason === "capReached") console.warn(`[family-auto-link] familyAutoLinkCapReached student=${skip.studentUserId}`);
  }
}

/**
 * Numbers that opened this record and are not on it any more: what each opened
 * here closes now (D-GO3B-6). Audited `family.link.revoke` at this branch when
 * the parent is left with no other way in; the link itself stays. This runs with
 * the flag off too — it only closes.
 */
async function closeNumbersTakenOff(
  tx: Tx,
  record: { id: string; centerId: string; userId: string; parentPhone: string | null; parentAltPhone: string | null },
  rows: readonly AccessRow[],
  audit: { actorUserId: string | null; via: AutoLinkVia },
): Promise<void> {
  const onRecord = parentPhonesOf(record);
  const now = new Date();
  for (const row of rows) {
    if (!row.phone || row.phoneOffAt || onRecord.includes(row.phone)) continue;
    const { count } = await tx.familyAccess.updateMany({
      where: scopedWhere(record.centerId, { studentProfileId: record.id, parentUserId: row.parentUserId, phone: row.phone, phoneOffAt: null }),
      data: { phoneOffAt: now },
    });
    const link = await tx.familyLink.findUnique({
      where: { parentUserId_studentUserId: { parentUserId: row.parentUserId, studentUserId: record.userId } },
      select: { id: true, status: true, source: true },
    });
    if (count !== 1 || !link || link.status !== "ACTIVE" || opensRecord(link, record, { ...row, phoneOffAt: now })) continue;
    await writeAuditRow(tx, {
      centerId: record.centerId,
      actorUserId: audit.actorUserId,
      action: "family.link.revoke",
      entityType: "FamilyLink",
      entityId: link.id,
      before: { status: "ACTIVE" },
      after: { status: "REVOKED", by: "parentPhone", studentProfileId: record.id, via: audit.via },
    });
  }
}

/**
 * The parents a record's numbers open it for: the account that has each number
 * now — and a parent it had opened this record for who has changed their own
 * number since, when the branch writes the old one back and nobody else holds it
 * (D-GO3B-6). KayEdu releasing the number ends that (GO2): it is anyone's then.
 */
async function parentsByPhone(
  tx: Tx,
  record: { userId: string },
  phones: readonly string[],
  rows: readonly AccessRow[],
  env: Env,
): Promise<{ parentUserId: string; phone: string }[]> {
  const holders = await tx.user.findMany({
    where: { ...parentAccount(env), phone: { in: [...phones] }, id: { not: record.userId } },
    select: { id: true, phone: true },
  });
  const found = holders.map((holder) => ({ parentUserId: holder.id, phone: holder.phone! }));
  for (const row of rows) {
    if (!row.phone || !row.phoneOffAt || row.removedAt || !phones.includes(row.phone)) continue;
    if (found.some((match) => match.parentUserId === row.parentUserId || match.phone === row.phone)) continue;
    const released = await lastReleaseOf(tx, row.phone);
    if (released && row.phoneAt && released > row.phoneAt) continue;
    found.push({ parentUserId: row.parentUserId, phone: row.phone });
  }
  return found;
}

/**
 * (a) Staff saved this student (add, edit, import, a workspace's add or edit) —
 * on the save's own transaction, **whatever** its parent phones are now: a
 * number that left closes, a number that is there opens. The profile is read by
 * `centerId`, so another tenant's id does nothing. Nothing opens with the flag
 * off, an inactive profile or a centre that is not live.
 */
export async function linkParentsOfProfile(
  tx: Tx,
  input: {
    centerId: string;
    studentProfileId: string;
    actorUserId: string | null;
    /**
     * T49: a workspace profile that just moved to the student's own account
     * (`moveWorkspaceProfileToAccount`). GO3: a branch's record that moved
     * ("That's me", "Wrong person" — `lib/db/record-move.ts`).
     */
    via?: "staffSave" | "workspaceMove" | "recordMove";
  },
  env: Record<string, string | undefined> = process.env,
): Promise<AutoLinkOutcome> {
  const via = input.via ?? "staffSave";
  const read = () =>
    tx.studentProfile.findFirst({
      where: scopedWhere(input.centerId, { id: input.studentProfileId }),
      select: {
        id: true, centerId: true, userId: true, ...PARENT_PHONES,
        user: { select: { authId: true } },
        familyAccess: { where: { phone: { not: null } }, select: ACCESS_COLUMNS },
      },
    });
  const seen = await read();
  if (!seen) return NONE;
  const linkable =
    parentPhoneAutoLinkEnabled(env) &&
    (await tx.studentProfile.count({ where: scopedWhere(input.centerId, { id: seen.id, ...LINKABLE_PROFILE }) })) === 1;
  const phones = linkable ? await parentPhonesThatLink(tx, seen) : [];
  const matches = phones.length > 0 ? await parentsByPhone(tx, seen, phones, seen.familyAccess, env) : [];
  if (matches.length === 0 && seen.familyAccess.length === 0) return NONE;

  await lockAll(tx, [seen.userId], [...matches.map((match) => match.parentUserId), ...seen.familyAccess.map((row) => row.parentUserId)]);
  const outcome: AutoLinkOutcome = { linked: [], skipped: [] };
  // Opened first: a number changed to the same parent's other number neither closes nor opens anything.
  for (const { parentUserId, phone } of matches) {
    const result = await openByPhone(
      tx,
      { centerId: input.centerId, studentProfileId: seen.id, studentUserId: seen.userId, hasLogin: seen.user.authId !== null, parentUserId, phone },
      { actorUserId: input.actorUserId, via },
    );
    if (result.ok) outcome.linked.push(result.linkId);
    else outcome.skipped.push({ studentUserId: seen.userId, parentUserId, reason: result.reason });
  }
  const now = await read();
  if (now) await closeNumbersTakenOff(tx, now, now.familyAccess, { actorUserId: input.actorUserId, via });
  logSkips(outcome);
  return outcome;
}

/**
 * (c) ADD7 — a teacher saved their own contact of a private student: the accounts that
 * hold the parent phones they typed see that teacher's part of that record. The caller
 * is the teacher's own writer (`lib/db/private-students.ts`), which has just written the
 * copy and hands over its numbers; nothing here keeps or logs one. Whether everything on
 * the record is theirs is asked on the locked record, for each number.
 */
export async function linkParentsOfOwnContact(
  tx: Tx,
  input: { centerId: string; studentProfileId: string; teacherUserId: string; numbers: readonly { field: NumberField; phone: string; writtenAt: Date | null }[] },
  env: Env = process.env,
): Promise<AutoLinkOutcome> {
  const { centerId, studentProfileId, teacherUserId } = input;
  const typed = input.numbers.filter((number) => PARENT_FIELDS.includes(number.field));
  if (typed.length === 0 || !parentPhoneAutoLinkEnabled(env)) return NONE;
  const good = await numbersStillGood(tx, typed);
  const parents = good.length === 0 ? [] : await tx.user.findMany({
    where: { ...parentAccount(env), phone: { in: good }, id: { not: teacherUserId } },
    select: { id: true, phone: true },
  });
  if (parents.length === 0) return NONE;
  await lockStudentRecord(tx, centerId, studentProfileId);
  const record = await tx.studentProfile.findFirst({
    where: scopedWhere(centerId, { id: studentProfileId, privateAt: { not: null }, ...LINKABLE_PROFILE }),
    select: { userId: true, user: { select: { authId: true } } },
  });
  if (!record) return NONE;
  await lockAll(tx, [record.userId], parents.map((parent) => parent.id));
  const outcome: AutoLinkOutcome = { linked: [], skipped: [] };
  for (const parent of parents) {
    if (parent.id === record.userId) continue;
    const number = typed.find((entry) => entry.phone === parent.phone)!;
    const result = await openByPhone(
      tx,
      {
        centerId, studentProfileId, studentUserId: record.userId, hasLogin: record.user.authId !== null,
        parentUserId: parent.id, phone: number.phone, teacher: { teacherUserId, field: number.field, writtenAt: number.writtenAt },
      },
      { actorUserId: teacherUserId, via: "staffSave" },
    );
    if (result.ok) outcome.linked.push(result.linkId);
    else outcome.skipped.push({ studentUserId: record.userId, parentUserId: parent.id, reason: result.reason });
  }
  logSkips(outcome);
  return outcome;
}

/**
 * The records whose parent phone is this account's (rule 4 (b)), oldest first —
 * each opens by itself. Reads only; [] for anything but an account with a login
 * and a phone (rule 1).
 */
export async function childrenMatchingAccount(
  db: Db,
  userId: string,
  env: Env = process.env,
): Promise<{ accountId: string; phone: string | null; records: Match[] }> {
  const account = await db.user.findFirst({
    where: { id: userId, ...parentAccount(env), phone: { not: null } },
    select: { id: true, phone: true },
  });
  if (!account?.phone) return { accountId: userId, phone: null, records: [] };
  const written = writtenSince(await lastReleaseOf(db, account.phone));
  const profiles = await db.studentProfile.findMany({
    where: {
      ...LINKABLE_PROFILE,
      userId: { not: account.id },
      OR: [
        { parentPhone: account.phone, parentPhoneWrittenAt: written },
        { parentAltPhone: account.phone, parentAltPhoneWrittenAt: written },
      ],
    },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: MATCHED,
    take: 50,
  });
  const matches: Match[] = profiles.map(matchOf);
  // ADD7 (rule 8): the numbers teachers typed for their private students, never the teacher's own.
  const typed = (await privateNumbersWith(db, account.phone, { fields: PARENT_FIELDS, asking: true })).filter((number) => number.teacherUserId !== account.id);
  if (typed.length > 0) {
    const theirs = await db.studentProfile.findMany({
      where: { ...LINKABLE_PROFILE, id: { in: typed.map((number) => number.studentProfileId) }, userId: { not: account.id } },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      select: MATCHED,
    });
    for (const profile of theirs) {
      const { teacherUserId, field, writtenAt } = typed.find((number) => number.studentProfileId === profile.id)!;
      matches.push({ ...matchOf(profile), teacher: { teacherUserId, field, writtenAt } });
    }
  }
  return { accountId: account.id, phone: account.phone, records: matches };
}

const MATCHED = { id: true, userId: true, centerId: true, user: { select: { authId: true } } } as const;
const matchOf = (profile: Prisma.StudentProfileGetPayload<{ select: typeof MATCHED }>): Match => ({
  centerId: profile.centerId,
  studentProfileId: profile.id,
  studentUserId: profile.userId,
  hasLogin: profile.user.authId !== null,
});

/**
 * (b) This account signed up, changed or confirmed its `User.phone` — every
 * record whose parent phone (active, at a live branch or workspace) equals it
 * opens, on the caller's transaction. One audit row per record, at its centre,
 * the account as actor.
 */
export async function linkChildrenOfAccount(
  tx: Tx,
  input: { userId: string; via: "signup" | "phoneChange" | "phoneConfirm" | "backfill" },
  env: Record<string, string | undefined> = process.env,
): Promise<AutoLinkOutcome> {
  if (!parentPhoneAutoLinkEnabled(env)) return NONE;
  const { accountId, phone, records } = await childrenMatchingAccount(tx, input.userId, env);
  if (!phone || records.length === 0) return NONE;

  // ADD7: what is on a private record is asked while nothing more can be written on it.
  const theirs = records.filter((record) => record.teacher).sort((a, b) => (a.studentProfileId < b.studentProfileId ? -1 : 1));
  for (const record of theirs) await lockStudentRecord(tx, record.centerId, record.studentProfileId);
  await lockAll(tx, records.map((record) => record.studentUserId), [accountId]);
  const outcome: AutoLinkOutcome = { linked: [], skipped: [] };
  for (const record of records) {
    const result = await openByPhone(tx, { ...record, parentUserId: accountId, phone }, { actorUserId: accountId, via: input.via });
    if (result.ok) outcome.linked.push(result.linkId);
    else outcome.skipped.push({ studentUserId: record.studentUserId, parentUserId: accountId, reason: result.reason });
  }
  logSkips(outcome);
  return outcome;
}

/**
 * "One more branch opened" notices about a branch that is closed to this parent
 * now (D-GO3B-4): hidden, never deleted — a stored notice says nothing a page
 * would not.
 */
export async function hiddenFamilyNoticeIds(db: Db, userId: string): Promise<string[]> {
  const notices = await db.notification.findMany({
    where: { userId, kind: "FAMILY_BRANCH_OPENED" },
    select: { id: true, centerId: true, payload: true },
  });
  if (notices.length === 0) return [];
  const open = new Set(
    (await activeChildLinks(db, userId)).flatMap((link) => link.studentUser.studentProfiles.map((record) => `${link.studentUserId}:${record.centerId}`)),
  );
  return notices
    .filter((notice) => !open.has(`${(notice.payload as { studentUserId?: string }).studentUserId}:${notice.centerId}`))
    .map((notice) => notice.id);
}

/**
 * D-AA9-6 — what the student page shows staff: a parent phone on this record
 * belongs to an account that would be linked, but this record's places are
 * full. Computed on read (rule 12), so it is never stale; the same tests as a
 * link, without writing. False with the flag off.
 */
export async function autoLinkBlockedByCap(
  db: Db,
  centerId: string,
  studentProfileId: string,
  env: Record<string, string | undefined> = process.env,
): Promise<boolean> {
  if (!parentPhoneAutoLinkEnabled(env)) return false;
  const profile = await db.studentProfile.findFirst({
    where: scopedWhere(centerId, { id: studentProfileId, ...LINKABLE_PROFILE }),
    select: { userId: true, ...PARENT_PHONES },
  });
  if (!profile) return false;
  const phones = await parentPhonesThatLink(db, profile);
  if (phones.length === 0) return false;
  const parents = await db.user.findMany({
    where: { ...parentAccount(env), phone: { in: phones }, id: { not: profile.userId } },
    select: { id: true },
  });
  const decisions = await Promise.all(parents.map((parent) => autoLinkDecision(db, { parentUserId: parent.id, centerId, studentProfileId })));
  return decisions.some((decision) => !decision.ok && decision.reason === "capReached");
}
