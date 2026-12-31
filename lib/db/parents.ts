import { createHash, randomInt } from "node:crypto";
import type {
  FamilyInvitationSource,
  FamilyLinkSource,
  Prisma,
  PrismaClient,
} from "@prisma/client";
// Relative imports on purpose — `npm run check:parent` and `check:security`
// exercise this module directly, outside the Next.js runtime (same reasoning
// as lib/db/student-portal.ts and lib/db/reservations.ts).
import { type BilingualName } from "../branch-name.ts";
import { FAMILY_CODE_ALPHABET, FAMILY_CODE_LENGTH, normalizeFamilyCode } from "../family-code.ts";
import { normalizePhone } from "../phone.ts";
import { checkRateLimits } from "../rate-limit.ts";
import { writeAuditRow } from "./audit-row.ts";
import {
  ACCESS_COLUMNS,
  OWN_ACCESS_COLUMNS,
  WAY_COLUMNS,
  FAMILY_LIMITS,
  childProfileCenter,
  declineChildQuestions,
  familyRecord,
  familyRecordOf,
  namedToBranch,
  mostParentsBeside,
  openForParent,
  openLinksOf,
  opensRecord,
  opensWhole,
  parentsBeside,
  partOpened,
  recordSlotsInUse,
  removeParentHere,
  rowOf,
  studentSlotsInUse,
} from "./family-access.ts";
import { localPersonName, type PersonNameFields } from "../person-name.ts";

/**
 * Family links (F3 — OD-6 decided; docs/00-master-product-spec.md §5.1
 * "Parent role & portal", docs/01-data-model.md "FamilyLink"). The whole
 * read/write surface of parent access, and every rule lives here, on the
 * server, never in a form:
 *
 * 1. **Access needs a secret — or, since AA9, the parent phone on file.** A
 *    `FamilyLink` is created by accepting a one-time code (`acceptFamilyCode`)
 *    or (AA9, T8 — behind PARENT_PHONE_AUTOLINK) by `lib/db/family-auto-link.ts`,
 *    the only place a phone is read for it. Nothing in this module matches,
 *    links or refuses on a phone; a declared parent phone is shown to staff.
 * 2. **Codes are stored as hashes only** (sha256 + a two-character hint),
 *    shown in full once, single use (a conditional PENDING → ACCEPTED
 *    update), revocable, with no time limit.
 * 3. **A student account can't be a parent** — the "hand a code to a
 *    classmate" case — with the two cases of GO3B (`parentWays`, D-GO3B-8): one
 *    that joined as PARENT stays a parent; any other may use a code a branch
 *    printed, and nothing else. Platform admins are refused too. Staff and
 *    teachers may be parents (supersedes the M16 privileged-phone refusal).
 * 4. **A link opens what it was made for (GO3B, D-GO3B-1)** — the student's own
 *    invitation every record of the child, a branch's code that branch's record
 *    alone. The rule and its rows are lib/db/family-access.ts.
 * 5. **Slots** — at most 2 per branch record (the parents who open it + the
 *    codes waiting for it, D-GO3B-7) and 10 children per parent; the student
 *    is serialized by an advisory lock so parallel requests cannot race past.
 * 6. **Only explicit, audited revocation ends a link** — by the parent or a
 *    platform admin. A branch (with a reason, `parent.link.manage`) closes only
 *    its own record (D-GO3B-6). Never by the student (a minor can't cut off
 *    their parent).
 * 7. **The parent portal reads only through `activeChildLinks`** — ACTIVE
 *    links, and per child only the records the link opens (4), active, at
 *    accessible branches (D-10) and, since AA9 (T49), at live PERSONAL
 *    workspaces — read with the student portal's own scoped functions, never
 *    money from a workspace. A per-child read through the child's own profile,
 *    not a centre-wide listing (rule 13 holds).
 */

type Db = PrismaClient | Prisma.TransactionClient;
type Tx = Prisma.TransactionClient;

const TRANSACTION_OPTIONS = { maxWait: 10_000, timeout: 20_000 } as const;

// ── Codes ────────────────────────────────────────────────────────────────

export { FAMILY_CODE_ALPHABET, FAMILY_CODE_LENGTH, normalizeFamilyCode };

export { FAMILY_LIMITS };

/** A fresh code, 8 symbols, uniformly drawn with the CSPRNG. */
export function generateFamilyCode(): string {
  let code = "";
  for (let index = 0; index < FAMILY_CODE_LENGTH; index += 1) {
    code += FAMILY_CODE_ALPHABET[randomInt(FAMILY_CODE_ALPHABET.length)];
  }
  return code;
}

/** The only form of a code the database ever holds. */
export function hashFamilyCode(code: string): string {
  return createHash("sha256").update(code).digest("hex");
}

export function familyCodeHint(code: string): string {
  return code.slice(-2);
}

// ── Shared reads ─────────────────────────────────────────────────────────

const PENDING = "PENDING" as const;
const ACTIVE = "ACTIVE" as const;

/** Serializes every slot-counting write for one student (AA9: shared with lib/db/family-auto-link.ts). */
export async function lockStudent(tx: Tx, studentUserId: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`family-student:${studentUserId}`}, 0))`;
}

export async function lockParent(tx: Tx, parentUserId: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`family-parent:${parentUserId}`}, 0))`;
}

/**
 * Is this account a student anywhere? A StudentProfile at any branch (active
 * or not), a pending code issued for them, or a family link where they are
 * the child (an accepted code always made one). What such an account can still
 * do as a parent is `parentWays`. A cancelled
 * invitation does not count, so a parent who pressed "Invite a parent" by
 * mistake can undo it. **F4:** an account that said it was signing up as a
 * STUDENT counts too — before it has any profile, a "student" must not be
 * able to accept a classmate's code. That is a refusal, never a grant: the
 * intent opens no door anywhere else.
 */
export async function isStudentAccount(db: Db, userId: string): Promise<boolean> {
  const [profile, invitation, asChild, declared] = await Promise.all([
    db.studentProfile.findFirst({ where: { userId }, select: { id: true } }),
    db.familyInvitation.findFirst({ where: { studentUserId: userId, status: PENDING }, select: { id: true } }),
    db.familyLink.findFirst({ where: { studentUserId: userId }, select: { id: true } }),
    db.user.findFirst({ where: { id: userId, signupIntent: "STUDENT" }, select: { id: true } }),
  ]);
  return Boolean(profile || invitation || asChild || declared);
}

/**
 * How an account may be linked to a child (GO3B, D-GO3B-8):
 * - `every` — any way: not a student account, or one that joined as a PARENT and
 *   later became a student too (D-GO3-8);
 * - `branchCode` — a student account otherwise: only a code printed by a branch,
 *   which opens that branch alone. Never the parent phone, never another
 *   student's invitation;
 * - `none` — it said it is under 15 (GO1).
 */
export type ParentWays = "every" | "branchCode" | "none";

export async function parentWays(db: Db, userId: string): Promise<ParentWays> {
  const [account, student] = await Promise.all([
    db.user.findUnique({ where: { id: userId }, select: { signupIntent: true, alsoStudiesAt: true, declaredUnder15: true } }),
    isStudentAccount(db, userId),
  ]);
  if (!account || account.declaredUnder15) return "none";
  if (!student || account.signupIntent === "PARENT") return "every";
  return account.alsoStudiesAt && account.signupIntent !== "STUDENT" ? "every" : "branchCode";
}

/**
 * D-GO3B-10: whether this account is asked "is this your child?" about a
 * student's record with its number — a parent as D-GO3-8 means it: it joined as
 * PARENT, or is linked to a child and did not join as a student. Never one a
 * parent phone could not link either.
 */
export async function asksAboutChildren(db: Db, userId: string): Promise<boolean> {
  if ((await parentWays(db, userId)) !== "every") return false;
  const joinedAsParent = await db.user.count({ where: { id: userId, signupIntent: "PARENT" } });
  return joinedAsParent > 0 || hasActiveChildren(db, userId);
}

/** A parent account (one active child or more) cannot invite parents of its own — unless it is a student too. */
async function hasActiveChildren(db: Db, userId: string): Promise<boolean> {
  return (await db.familyLink.count({ where: { parentUserId: userId, status: ACTIVE } })) > 0;
}

async function createInvitation(
  tx: Tx,
  data: {
    studentUserId: string;
    source: FamilyInvitationSource;
    createdBy: string;
    issuingCenterId?: string | null;
    declaredParentFirstName?: string | null;
    declaredParentLastName?: string | null;
    // Z12 (D-Z12): the parent's name in Arabic, beside the English one.
    declaredParentFirstNameAr?: string | null;
    declaredParentLastNameAr?: string | null;
    declaredParentPhone?: string | null;
  },
): Promise<{ id: string; code: string }> {
  // 31^8 codes: a collision is ~never, but cheap to rule out before the insert.
  let code = generateFamilyCode();
  while (await tx.familyInvitation.findUnique({ where: { codeHash: hashFamilyCode(code) }, select: { id: true } })) {
    code = generateFamilyCode();
  }
  const row = await tx.familyInvitation.create({
    data: {
      ...data,
      declaredParentPhone: normalizePhone(data.declaredParentPhone),
      codeHash: hashFamilyCode(code),
      codeHint: familyCodeHint(code),
    },
    select: { id: true },
  });
  return { id: row.id, code };
}

/** Z12: an invitation's declared parent as a name pair, or null when none was declared. */
function declaredParentPair(
  row:
    | {
        declaredParentFirstName: string | null;
        declaredParentLastName: string | null;
        declaredParentFirstNameAr: string | null;
        declaredParentLastNameAr: string | null;
      }
    | null
    | undefined,
): PersonNameFields | null {
  if (!row) return null;
  const pair = {
    firstName: row.declaredParentFirstName,
    lastName: row.declaredParentLastName,
    firstNameAr: row.declaredParentFirstNameAr,
    lastNameAr: row.declaredParentLastNameAr,
  };
  return Object.values(pair).some(Boolean) ? pair : null;
}

export type FamilyError =
  | "notFound"
  | "forbidden"
  | "notAStudent"
  | "slotsFull"
  | "rateLimited"
  | "invalidCode"
  | "ownCode"
  | "studentAccount"
  | "platformAdmin"
  | "alreadyLinked"
  | "parentLimit"
  | "childLimit"
  | "reasonRequired";

export type IssuedCode = { ok: true; code: string; invitationId: string; studentUserId: string };
export type FamilyRefusal = { ok: false; error: FamilyError };

// ── The student's own invitations (Account → Family) ────────────────────────

/**
 * "Invite a parent": a PENDING invitation carrying the parent the student
 * declared, and its code — returned once, never stored. Refused for a parent
 * account and a platform admin, and once the student's 2 slots are in use — at
 * any of their branches, since it opens them all (`studentSlotsInUse`).
 */
export async function issueStudentInvitation(
  db: PrismaClient,
  input: {
    studentUserId: string;
    declaredParentFirstName: string;
    declaredParentLastName: string;
    declaredParentFirstNameAr?: string | null;
    declaredParentLastNameAr?: string | null;
    declaredParentPhone: string | null;
  },
): Promise<IssuedCode | FamilyRefusal> {
  return db.$transaction(async (tx) => {
    const student = await tx.user.findUnique({ where: { id: input.studentUserId }, select: { isPlatformAdmin: true } });
    if (!student) return { ok: false, error: "notFound" } as const;
    const parentOnly = (await hasActiveChildren(tx, input.studentUserId)) && !(await isStudentAccount(tx, input.studentUserId));
    if (student.isPlatformAdmin || parentOnly) return { ok: false, error: "notAStudent" } as const;
    await lockStudent(tx, input.studentUserId);
    if ((await studentSlotsInUse(tx, input.studentUserId)) >= FAMILY_LIMITS.slotsPerStudent) {
      return { ok: false, error: "slotsFull" } as const;
    }
    const created = await createInvitation(tx, {
      studentUserId: input.studentUserId,
      source: "STUDENT_INVITE",
      createdBy: input.studentUserId,
      declaredParentFirstName: input.declaredParentFirstName,
      declaredParentLastName: input.declaredParentLastName,
      declaredParentFirstNameAr: input.declaredParentFirstNameAr ?? null,
      declaredParentLastNameAr: input.declaredParentLastNameAr ?? null,
      declaredParentPhone: input.declaredParentPhone,
    });
    return { ok: true, code: created.code, invitationId: created.id, studentUserId: input.studentUserId } as const;
  }, TRANSACTION_OPTIONS);
}

/**
 * "New code" on one of the student's own pending invitations: the old code
 * is revoked and a new one takes the same slot and the same declared parent.
 * It adds nobody, so it needs no free slot — only a parent place left to accept
 * it in (BUG3, note 14: a student from before the limit of 2 may have none; the
 * old code then stays).
 */
export async function regenerateStudentInvitation(
  db: PrismaClient,
  input: { studentUserId: string; invitationId: string },
): Promise<IssuedCode | FamilyRefusal> {
  return db.$transaction(async (tx) => {
    await lockStudent(tx, input.studentUserId);
    const old = await tx.familyInvitation.findFirst({
      where: { id: input.invitationId, studentUserId: input.studentUserId, source: "STUDENT_INVITE", status: PENDING },
    });
    if (!old) return { ok: false, error: "notFound" } as const;
    if ((await mostParentsBeside(tx, input.studentUserId, null)) >= FAMILY_LIMITS.parentsPerStudent) {
      return { ok: false, error: "slotsFull" } as const;
    }
    const revoked = await tx.familyInvitation.updateMany({
      where: { id: old.id, status: PENDING },
      data: { status: "REVOKED", revokedAt: new Date() },
    });
    if (revoked.count !== 1) return { ok: false, error: "notFound" } as const;
    const created = await createInvitation(tx, {
      studentUserId: old.studentUserId,
      source: "STUDENT_INVITE",
      createdBy: input.studentUserId,
      declaredParentFirstName: old.declaredParentFirstName,
      declaredParentLastName: old.declaredParentLastName,
      declaredParentFirstNameAr: old.declaredParentFirstNameAr,
      declaredParentLastNameAr: old.declaredParentLastNameAr,
      declaredParentPhone: old.declaredParentPhone,
    });
    return { ok: true, code: created.code, invitationId: created.id, studentUserId: old.studentUserId } as const;
  }, TRANSACTION_OPTIONS);
}

/** The student cancels one of their own pending invitations (never a branch's code, never a link). */
export async function revokeStudentInvitation(
  db: Db,
  input: { studentUserId: string; invitationId: string },
): Promise<{ ok: true } | FamilyRefusal> {
  const revoked = await db.familyInvitation.updateMany({
    where: { id: input.invitationId, studentUserId: input.studentUserId, source: "STUDENT_INVITE", status: PENDING },
    data: { status: "REVOKED", revokedAt: new Date() },
  });
  return revoked.count === 1 ? { ok: true } : { ok: false, error: "notFound" };
}

// ── The branch's printed code (/students/[id]) ──────────────────────────────

/**
 * "Generate parent code" for a student at this branch — works for a
 * staff-created student with no login, since the code targets the student's
 * global User. One live code per (student, branch): a previous one is revoked
 * first. It opens this branch only, and only this branch's own places decide
 * whether there is room (GO3B, D-GO3B-7). Audited `family.code.issue` (ids
 * only), in the same transaction.
 * The caller has checked `parent.link.manage`; the profile is looked up by
 * `centerId`, so another branch's student id is `notFound`.
 */
export async function issueBranchCode(
  db: PrismaClient,
  input: { centerId: string; studentProfileId: string; actorUserId: string },
): Promise<IssuedCode | FamilyRefusal> {
  return db.$transaction(async (tx) => {
    const profile = await tx.studentProfile.findFirst({
      where: { id: input.studentProfileId, centerId: input.centerId },
      select: { id: true, userId: true },
    });
    if (!profile) return { ok: false, error: "notFound" } as const;
    await lockStudent(tx, profile.userId);
    const replaced = await tx.familyInvitation.updateMany({
      where: { studentUserId: profile.userId, issuingCenterId: input.centerId, source: "CENTER_CODE", status: PENDING },
      data: { status: "REVOKED", revokedAt: new Date() },
    });
    const record = await familyRecord(tx, input.centerId, profile.id);
    // BUG3 (note 14): a code in place of a waiting one adds nobody; it only needs a place to be accepted in.
    const full =
      !record ||
      (replaced.count > 0
        ? parentsBeside(record, null) >= FAMILY_LIMITS.parentsPerStudent
        : (await recordSlotsInUse(tx, record)) >= FAMILY_LIMITS.slotsPerStudent);
    if (full) {
      // Nothing is half-done: the revocation above rolls back with this refusal.
      throw new SlotsFullRollback();
    }
    const created = await createInvitation(tx, {
      studentUserId: profile.userId,
      source: "CENTER_CODE",
      createdBy: input.actorUserId,
      issuingCenterId: input.centerId,
    });
    await writeAuditRow(tx, {
      centerId: input.centerId,
      actorUserId: input.actorUserId,
      action: "family.code.issue",
      entityType: "FamilyInvitation",
      entityId: created.id,
      after: { source: "CENTER_CODE", studentProfileId: profile.id, replacedCount: replaced.count },
    });
    return { ok: true, code: created.code, invitationId: created.id, studentUserId: profile.userId } as const;
  }, TRANSACTION_OPTIONS).catch((error: unknown) => {
    if (error instanceof SlotsFullRollback) return { ok: false, error: "slotsFull" } as const;
    throw error;
  });
}

class SlotsFullRollback extends Error {}

/** Cancels this branch's live code for a student (audited `family.code.revoke`). */
export async function revokeBranchCode(
  db: PrismaClient,
  input: { centerId: string; studentProfileId: string; actorUserId: string },
): Promise<{ ok: true } | FamilyRefusal> {
  return db.$transaction(async (tx) => {
    const profile = await tx.studentProfile.findFirst({
      where: { id: input.studentProfileId, centerId: input.centerId },
      select: { id: true, userId: true },
    });
    if (!profile) return { ok: false, error: "notFound" } as const;
    const pending = await tx.familyInvitation.findFirst({
      where: { studentUserId: profile.userId, issuingCenterId: input.centerId, source: "CENTER_CODE", status: PENDING },
      select: { id: true },
    });
    if (!pending) return { ok: false, error: "notFound" } as const;
    const revoked = await tx.familyInvitation.updateMany({
      where: { id: pending.id, status: PENDING },
      data: { status: "REVOKED", revokedAt: new Date() },
    });
    if (revoked.count !== 1) return { ok: false, error: "notFound" } as const;
    await writeAuditRow(tx, {
      centerId: input.centerId,
      actorUserId: input.actorUserId,
      action: "family.code.revoke",
      entityType: "FamilyInvitation",
      entityId: pending.id,
      after: { status: "REVOKED", studentProfileId: profile.id },
    });
    return { ok: true } as const;
  }, TRANSACTION_OPTIONS);
}

// ── Accepting a code (/family/join, Account → Family) ───────────────────────

export type AcceptResult =
  /** `branch`: the one branch this code opened, or null for the student's own invitation (all of them). */
  | { ok: true; linkId: string; studentUserId: string; branch: BilingualName | null }
  | FamilyRefusal;

/**
 * Accept a code as the signed-in `acceptorUserId`. Rate-limited per account
 * and per client IP **before** anything is looked up (a wrong guess counts).
 * The account-level refusals (platform admin, student account) are answered
 * whatever the code, so a student cannot use this to learn which codes are
 * live — a student account hears the same about a wrong code and about another
 * student's invitation, and only a branch's code is taken (`parentWays`);
 * "your own code" is told apart only for the code's own student.
 * Then one transaction: the student and the parent are locked, the limits
 * re-counted, the invitation flips PENDING → ACCEPTED **conditionally** (of
 * two accepts racing on one code exactly one wins; the other is
 * `invalidCode`), the link becomes ACTIVE (a previously REVOKED row for the
 * same pair is re-activated), and `family.link.create` is audited, ids only.
 *
 * GO3B (D-GO3B-3): a branch's code opens that branch's record and nothing else;
 * the student's own invitation opens every record. A parent who is already
 * linked is refused only when the code opens nothing new, and it stays unused.
 * A branch that removed this parent opens again by a code it made **after**
 * that, never by an older one still waiting, nor by the student's invitation.
 */
export async function acceptFamilyCode(
  db: PrismaClient,
  input: { acceptorUserId: string; code: unknown; ip: string },
): Promise<AcceptResult> {
  const allowed = await checkRateLimits([
    { name: "familyJoinPerUser", key: input.acceptorUserId },
    { name: "familyJoinPerIp", key: input.ip },
  ]);
  if (!allowed) return { ok: false, error: "rateLimited" };

  const acceptor = await db.user.findUnique({ where: { id: input.acceptorUserId }, select: { id: true, isPlatformAdmin: true } });
  if (!acceptor) return { ok: false, error: "forbidden" };
  if (acceptor.isPlatformAdmin) return { ok: false, error: "platformAdmin" };

  const code = normalizeFamilyCode(input.code);
  const invitation = code
    ? await db.familyInvitation.findUnique({ where: { codeHash: hashFamilyCode(code) } })
    : null;
  const live = invitation?.status === PENDING ? invitation : null;

  if (live && live.studentUserId === acceptor.id) return { ok: false, error: "ownCode" };
  const ways = await parentWays(db, acceptor.id);
  if (ways === "none" || (ways === "branchCode" && live?.source !== "CENTER_CODE")) return { ok: false, error: "studentAccount" };
  if (!live) return { ok: false, error: "invalidCode" };

  return db.$transaction(async (tx) => {
    // Always student first, then parent — the one lock order in this module.
    await lockStudent(tx, live.studentUserId);
    await lockParent(tx, acceptor.id);

    const existing = await tx.familyLink.findUnique({
      where: { parentUserId_studentUserId: { parentUserId: acceptor.id, studentUserId: live.studentUserId } },
      select: { id: true, status: true, source: true },
    });
    const linked = existing?.status === ACTIVE;

    // What it would open: one branch's record, or everything.
    const byBranch = live.source === "CENTER_CODE";
    const record = byBranch && live.issuingCenterId ? await familyRecordOf(tx, live.issuingCenterId, live.studentUserId) : null;
    if (byBranch) {
      if (!record) return { ok: false, error: "invalidCode" } as const;
      const row = rowOf(record, acceptor.id);
      if (row?.removedAt && live.createdAt <= row.removedAt) return { ok: false, error: "invalidCode" } as const;
      // ADD7: a parent who sees one teacher's part only: the branch's code opens the rest.
      if (existing && opensWhole(existing, record, row)) return { ok: false, error: "alreadyLinked" } as const;
    } else if (linked && existing.source === "STUDENT_INVITE") {
      return { ok: false, error: "alreadyLinked" } as const;
    }

    const parents = record ? parentsBeside(record, acceptor.id) : await mostParentsBeside(tx, live.studentUserId, acceptor.id);
    if (parents >= FAMILY_LIMITS.parentsPerStudent) return { ok: false, error: "parentLimit" } as const;
    if (!linked) {
      const children = await tx.familyLink.count({ where: { parentUserId: acceptor.id, status: ACTIVE } });
      if (children >= FAMILY_LIMITS.childrenPerParent) return { ok: false, error: "childLimit" } as const;
    }

    const now = new Date();
    const claimed = await tx.familyInvitation.updateMany({
      where: { id: live.id, status: PENDING },
      data: { status: "ACCEPTED", acceptedBy: acceptor.id, acceptedAt: now },
    });
    if (claimed.count !== 1) return { ok: false, error: "invalidCode" } as const;

    const source: FamilyLinkSource = live.source;
    const pair = { parentUserId: acceptor.id, studentUserId: live.studentUserId };
    let linkId = existing?.id;
    if (!linkId) {
      linkId = (await tx.familyLink.create({ data: { ...pair, status: ACTIVE, source, invitationId: live.id, accessSetAt: now }, select: { id: true } })).id;
    } else if (!linked) {
      await tx.familyLink.update({
        where: { id: linkId },
        data: { status: ACTIVE, source, invitationId: live.id, createdAt: now, revokedAt: null, revokedBy: null, revokedReason: null, accessSetAt: now },
      });
    } else if (!byBranch) {
      // From now on the student's own invitation: every record, now and later.
      await tx.familyLink.update({ where: { id: linkId }, data: { source, invitationId: live.id } });
    }
    if (record) await openForParent(tx, record, acceptor.id, { codeAt: now });

    await writeAuditRow(tx, {
      centerId: live.issuingCenterId,
      actorUserId: acceptor.id,
      action: "family.link.create",
      entityType: "FamilyLink",
      entityId: linkId,
      // Said the same whatever other branches this parent has: it is this branch's row (D-GO3B-7).
      after: {
        status: ACTIVE, source, invitationId: live.id,
        ...(record ? { studentProfileId: record.id } : { relinked: Boolean(existing) }),
      },
    });
    const branch = record ? await tx.center.findUnique({ where: { id: record.centerId }, select: { name: true, nameEn: true } }) : null;
    return { ok: true, linkId, studentUserId: live.studentUserId, branch } as const;
  }, TRANSACTION_OPTIONS);
}

// ── Revocation ──────────────────────────────────────────────────────────────

export type RevokeLinkInput =
  /** The parent unlinks themself (Account → Family). */
  | { by: "parent"; linkId: string; actorUserId: string }
  /** Branch staff with `parent.link.manage`, from the student's page — a reason is required. */
  | { by: "branch"; linkId: string; actorUserId: string; centerId: string; studentUserId: string; reason: string }
  /** A platform admin (no screen yet — docs/05 backlog). */
  | { by: "admin"; linkId: string; actorUserId: string; reason?: string | null };

/**
 * **The parent's own Unlink, and a KayEdu admin's, end the link** — everywhere,
 * final for the code it stood on; relinking needs a new code. **A branch closes
 * only its own record** (GO3B, D-GO3B-6), however the parent was linked: the
 * link and every other branch stay, nothing at this branch opens it again but a
 * new code of its own, and a parent who cannot see this record is `notFound`.
 *
 * There is **no student path**: the parent path is keyed on the link's own
 * parent, the branch path on a student profile at that branch, the admin path
 * on the platform flag. Audited `family.link.revoke` in the same transaction
 * (ids only; the branch's reason lives on its `FamilyAccess` row). Reads stop
 * at once: `activeChildLinks` reads what is open now.
 */
export async function revokeFamilyLink(db: PrismaClient, input: RevokeLinkInput): Promise<{ ok: true } | FamilyRefusal> {
  if (input.by === "branch") return closeAtBranch(db, input);
  if (input.by === "admin") {
    const actor = await db.user.findUnique({ where: { id: input.actorUserId }, select: { isPlatformAdmin: true } });
    if (!actor?.isPlatformAdmin) return { ok: false, error: "forbidden" };
  }
  const reason = input.by === "admin" ? input.reason?.trim() || null : null;
  const where: Prisma.FamilyLinkWhereInput = {
    id: input.linkId,
    status: ACTIVE,
    ...(input.by === "parent" ? { parentUserId: input.actorUserId } : {}),
  };

  return db.$transaction(async (tx) => {
    const now = new Date();
    // What it opened goes with it, and a branch's own removal stays (the trigger "FamilyLink_access").
    const revoked = await tx.familyLink.updateMany({
      where,
      data: { status: "REVOKED", revokedAt: now, revokedBy: input.actorUserId, revokedReason: reason },
    });
    if (revoked.count !== 1) return { ok: false, error: "notFound" } as const;
    if (input.by === "parent") {
      const pair = await tx.familyLink.findUniqueOrThrow({ where: { id: input.linkId }, select: { parentUserId: true, studentUserId: true } });
      await declineChildQuestions(tx, pair, now);
    }
    await writeAuditRow(tx, {
      centerId: null,
      actorUserId: input.actorUserId,
      action: "family.link.revoke",
      entityType: "FamilyLink",
      entityId: input.linkId,
      before: { status: ACTIVE },
      after: { status: "REVOKED", by: input.by },
    });
    return { ok: true } as const;
  }, TRANSACTION_OPTIONS);
}

async function closeAtBranch(db: PrismaClient, input: Extract<RevokeLinkInput, { by: "branch" }>): Promise<{ ok: true } | FamilyRefusal> {
  const reason = input.reason.trim();
  if (!reason) return { ok: false, error: "reasonRequired" };
  return db.$transaction(async (tx) => {
    const find = async () => {
      const record = await familyRecordOf(tx, input.centerId, input.studentUserId);
      const link = record && openLinksOf(record).find((open) => open.id === input.linkId);
      return record && link ? { record, link } : null;
    };
    const seen = await find();
    if (!seen) return { ok: false, error: "notFound" } as const;
    await lockStudent(tx, input.studentUserId);
    await lockParent(tx, seen.link.parentUserId);
    const open = await find();
    if (!open) return { ok: false, error: "notFound" } as const;
    await removeParentHere(tx, open.record, open.link.parentUserId, { actorUserId: input.actorUserId, reason, now: new Date() });
    await writeAuditRow(tx, {
      centerId: input.centerId,
      actorUserId: input.actorUserId,
      action: "family.link.revoke",
      entityType: "FamilyLink",
      entityId: input.linkId,
      before: { status: ACTIVE },
      after: { status: "REVOKED", by: "branch", studentProfileId: open.record.id },
    });
    return { ok: true } as const;
  }, TRANSACTION_OPTIONS);
}

// ── Reads ───────────────────────────────────────────────────────────────────

/**
 * The **only** read any parent-portal page may build on: the parent's ACTIVE
 * links, each with the child's account and only the child's **active**
 * profiles at **accessible** branches (D-10: a suspended/archived centre or a
 * deactivated profile disappears) — and, since AA9 (T49), at the child's live
 * PERSONAL workspaces — **that this link opens** (GO3B, D-GO3B-1, `opensRecord`).
 * A record it does not open is not in the answer at all: no count, no name, so
 * a child whose branches are closed to this parent reads exactly like one who
 * has joined none (D-GO3B-5). A pending invitation is not a link and contributes
 * nothing; a revoked link reads as nothing from the next request.
 *
 * ADD7 (D-ADD7-4): `onlyTeachers` on each record says which part of it is open —
 * null, all of it; else only these teachers' classes and sessions. Every reader of
 * the portal hands it on (lib/db/record-part.ts).
 */
export async function activeChildLinks(db: Db, parentUserId: string) {
  const links = await db.familyLink.findMany({
    where: { parentUserId, status: ACTIVE },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    include: {
      studentUser: {
        include: {
          studentProfiles: {
            where: { active: true, center: childProfileCenter() },
            orderBy: [{ createdAt: "asc" }, { id: "asc" }],
            include: {
              center: true,
              familyAccess: { where: { parentUserId }, select: { ...OWN_ACCESS_COLUMNS, id: true, _count: { select: { teacherWays: true } } } },
            },
          },
        },
      },
    },
  });
  // The teachers' ways are asked for only when there are some: almost no parent has one.
  const accessIds = links.flatMap((link) => link.studentUser.studentProfiles.flatMap((record) => record.familyAccess.filter((row) => row._count.teacherWays > 0).map((row) => row.id)));
  const ways = accessIds.length > 0 ? await db.familyTeacherAccess.findMany({ where: { accessId: { in: accessIds } }, select: { ...WAY_COLUMNS, accessId: true } }) : [];
  return links.map((link) => ({
    ...link,
    studentUser: {
      ...link.studentUser,
      studentProfiles: link.studentUser.studentProfiles.flatMap((record) => {
        const familyAccess = record.familyAccess.map((row) => ({ ...row, teacherWays: ways.filter((way) => way.accessId === row.id) }));
        const part = partOpened(link, record, familyAccess[0]);
        return part ? [{ ...record, familyAccess, onlyTeachers: part.onlyTeachers }] : [];
      }),
    },
  }));
}

type ChildLink = Awaited<ReturnType<typeof activeChildLinks>>[number];

/**
 * The child's name as this parent may read it (D-GO3B-4): the one on the first
 * record they can see, else the account's — which is what a child with no branch
 * shows too.
 */
export function childNameOf(link: ChildLink): PersonNameFields {
  const [record] = link.studentUser.studentProfiles;
  return record ? localPersonName(record, link.studentUser) : link.studentUser;
}

/**
 * How a parent came to see **this branch's** record, as the branch reads it.
 * Never another branch: its code is not on this record (GO3B, D-GO3B-7).
 */
export type LinkOrigin = "childInvite" | "thisBranch" | "legacy" | "parentPhone" | "myChild";

export type BranchFamilyAccess = {
  links: {
    id: string;
    /** ADD6 (D-ADD6-3), ADD7 (D-ADD7-16): false → the branch is not told who; every name below is empty, and so is how. */
    named: boolean;
    parentFirstName: string;
    parentLastName: string;
    parentFirstNameAr: string | null;
    parentLastNameAr: string | null;
    origin: LinkOrigin | null;
    /** Since when this branch's record is open to them. */
    since: Date;
    /** The parent the child declared on the invitation, when there is one. */
    declaredParentName: string | null;
    /** Z12 (D-Z12): the declared parent's name pair — shown through `displayName` in the reader's language. */
    declaredParent: PersonNameFields | null;
  }[];
  /** This branch's live code for the student, if one is waiting. */
  pendingCode: { hint: string; createdAt: Date } | null;
  slotsUsed: number;
};

/**
 * The staff "Parent access" card: the parents who can see **this branch's**
 * record of the student (another branch's profile id → null), and nobody else —
 * neither they nor the places in use say anything about another branch (GO3B,
 * D-GO3B-7). The parent is shown by their account name only — no parent email
 * or phone.
 */
export async function familyAccessForStudent(
  db: Db,
  centerId: string,
  studentProfileId: string,
): Promise<BranchFamilyAccess | null> {
  const record = await familyRecord(db, centerId, studentProfileId);
  if (!record) return null;
  const open = openLinksOf(record);
  const [links, pending, slotsUsed] = await Promise.all([
    db.familyLink.findMany({
      where: { id: { in: open.map((link) => link.id) } },
      include: {
        parentUser: { select: { firstName: true, lastName: true, firstNameAr: true, lastNameAr: true } },
        invitation: {
          select: { source: true, acceptedAt: true, declaredParentFirstName: true, declaredParentLastName: true, declaredParentFirstNameAr: true, declaredParentLastNameAr: true },
        },
      },
    }),
    db.familyInvitation.findFirst({
      where: { studentUserId: record.userId, issuingCenterId: centerId, source: "CENTER_CODE", status: PENDING },
      select: { codeHint: true, createdAt: true },
    }),
    recordSlotsInUse(db, record),
  ]);
  const shown = links.map((link) => {
    const row = rowOf(record, link.parentUserId);
    // The student's own invitation, even once its login has left the record (`bindInvitesToRecords`).
    const invited = link.source === "STUDENT_INVITE" || (Boolean(row?.codeAt) && link.invitation?.source === "STUDENT_INVITE");
    const legacy = link.source === "LEGACY_VERIFIED" && row?.codeAt?.getTime() === link.createdAt.getTime();
    const [origin, since]: [LinkOrigin, Date] = invited
      ? ["childInvite", link.invitation?.acceptedAt ?? link.createdAt]
      : row?.codeAt
        ? [legacy ? "legacy" : "thisBranch", row.codeAt]
        : row?.answeredAt
          ? ["myChild", row.answeredAt]
          : ["parentPhone", row?.phoneAt ?? row?.teacherWays[0]?.phoneAt ?? row?.teacherWays[0]?.answeredAt ?? link.createdAt];
    const declaredParent = invited ? declaredParentPair(link.invitation) : null;
    return {
      id: link.id,
      named: namedToBranch(record, link.parentUserId),
      parentFirstName: link.parentUser.firstName,
      parentLastName: link.parentUser.lastName,
      parentFirstNameAr: link.parentUser.firstNameAr,
      parentLastNameAr: link.parentUser.lastNameAr,
      origin,
      since,
      declaredParentName: invited
        ? [link.invitation?.declaredParentFirstName, link.invitation?.declaredParentLastName].filter(Boolean).join(" ") || null
        : null,
      declaredParent,
    };
  });
  const withoutName = (link: (typeof shown)[number]) => ({
    ...link, origin: null, parentFirstName: "", parentLastName: "", parentFirstNameAr: null, parentLastNameAr: null, declaredParentName: null, declaredParent: null,
  });
  return {
    links: shown.map((link) => (link.named ? link : withoutName(link))).sort((a, b) => a.since.getTime() - b.since.getTime() || (a.id < b.id ? -1 : 1)),
    pendingCode: pending ? { hint: pending.codeHint, createdAt: pending.createdAt } : null,
    slotsUsed,
  };
}

export type AccountFamily = {
  /** Which Family views the account page offers this person. */
  showParentView: boolean;
  showStudentView: boolean;
  /** As a parent: ACTIVE links to children (name, linked date, the branches this parent can see). */
  children: { linkId: string; firstName: string; lastName: string; since: Date; branches: BilingualName[] }[];
  /** As a student: the parents who can see a record of theirs (account name) — the student cannot remove them. */
  parents: { linkId: string; firstName: string; lastName: string; since: Date }[];
  /** As a student: pending codes (their own invitations and any branch's). */
  invitations: {
    id: string;
    source: FamilyInvitationSource;
    hint: string;
    createdAt: Date;
    declaredParentName: string | null;
    /** Z12 (D-Z12): the declared parent's name pair — shown through `displayName` in the reader's language. */
    declaredParent: PersonNameFields | null;
    /** The branch that issued the code — shown through `branchName` (lib/branch-name.ts). */
    branch: BilingualName | null;
  }[];
  slotsUsed: number;
};

/** Which Family views this person has: the one rule, for the section and for its tab (BUG9). */
function viewsFrom(person: { admin: boolean; isParent: boolean; studentAccount: boolean; ways: ParentWays; worksSomewhere: boolean }) {
  const { admin, isParent, studentAccount, ways, worksSomewhere } = person;
  return {
    showStudentView: !admin && (studentAccount || (!isParent && !worksSomewhere)),
    showParentView: !admin && (isParent || ways === "every"),
  };
}

/** The views alone, without what they hold: whether Account has a Family tab (BUG9). */
export async function familyViewsOf(db: Db, userId: string): Promise<Pick<AccountFamily, "showParentView" | "showStudentView">> {
  const [user, childLinks, studentAccount, ways, membership] = await Promise.all([
    db.user.findUnique({ where: { id: userId }, select: { isPlatformAdmin: true } }),
    activeChildLinks(db, userId),
    isStudentAccount(db, userId),
    parentWays(db, userId),
    db.membership.findFirst({ where: { userId, active: true }, select: { id: true } }),
  ]);
  return viewsFrom({ admin: user?.isPlatformAdmin ?? false, isParent: childLinks.length > 0, studentAccount, ways, worksSomewhere: membership !== null });
}

/**
 * Account → Family for the signed-in person. A platform admin gets neither
 * view. A student account gets the student view; a parent, a staff member or
 * a teacher the parent view; a person who is both (GO3B, D-GO3B-8) both; a
 * brand-new account with no relation anywhere gets both, since nothing says yet
 * which one they are. The children come from `activeChildLinks` (D-GO3B-4).
 */
export async function familyForAccount(db: Db, userId: string): Promise<AccountFamily> {
  const [user, childLinks, parentRows, records, invitations, studentAccount, ways, membership, slotsUsed] = await Promise.all([
    db.user.findUnique({ where: { id: userId }, select: { isPlatformAdmin: true } }),
    // AA9 (T49): a child's workspace is named beside their branches.
    activeChildLinks(db, userId),
    db.familyLink.findMany({
      where: { studentUserId: userId, status: ACTIVE },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      include: { parentUser: { select: { firstName: true, lastName: true, firstNameAr: true, lastNameAr: true } } },
    }),
    db.studentProfile.findMany({ where: { userId }, select: { parentPhone: true, parentAltPhone: true, familyAccess: { select: ACCESS_COLUMNS } } }),
    db.familyInvitation.findMany({
      where: { studentUserId: userId, status: PENDING },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      include: { issuingCenter: { select: { name: true, nameEn: true } } },
    }),
    isStudentAccount(db, userId),
    parentWays(db, userId),
    db.membership.findFirst({ where: { userId, active: true }, select: { id: true } }),
    studentSlotsInUse(db, userId),
  ]);

  const { showStudentView, showParentView } = viewsFrom({
    admin: user?.isPlatformAdmin ?? false,
    isParent: childLinks.length > 0,
    studentAccount,
    ways,
    worksSomewhere: membership !== null,
  });
  const parents = parentRows.filter(
    (link) => link.source === "STUDENT_INVITE" || records.some((record) => opensRecord(link, record, rowOf(record, link.parentUserId))),
  );

  return {
    showParentView,
    showStudentView,
    children: childLinks.map((link) => {
      const name = childNameOf(link);
      return {
        linkId: link.id,
        firstName: name.firstName ?? "",
        lastName: name.lastName ?? "",
        firstNameAr: name.firstNameAr,
        lastNameAr: name.lastNameAr,
        since: link.createdAt,
        branches: [...new Map(link.studentUser.studentProfiles.map(({ center }) => [center.name, { name: center.name, nameEn: center.nameEn }])).values()],
      };
    }),
    parents: parents.map((link) => ({
      linkId: link.id,
      firstName: link.parentUser.firstName,
      lastName: link.parentUser.lastName,
      firstNameAr: link.parentUser.firstNameAr,
      lastNameAr: link.parentUser.lastNameAr,
      since: link.createdAt,
    })),
    invitations: invitations.map((row) => ({
      id: row.id,
      source: row.source,
      hint: row.codeHint,
      createdAt: row.createdAt,
      declaredParentName: [row.declaredParentFirstName, row.declaredParentLastName].filter(Boolean).join(" ") || null,
      declaredParent: declaredParentPair(row),
      branch: row.issuingCenter,
    })),
    slotsUsed,
  };
}
