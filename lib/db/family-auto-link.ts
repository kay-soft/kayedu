import type { Prisma, PrismaClient } from "@prisma/client";

// Relative imports on purpose — `npm run check:parent` and sign-up
// (`lib/auth/identity-link.ts`) run this module outside the Next.js runtime.
import { parentPhoneAutoLinkEnabled } from "../auth/auth-config.ts";
import { confirmedPhoneWhere } from "../auth/phone-verification.ts";
import { dedupeKeys } from "../notifications/kinds.ts";
import { normalizePhone } from "../phone.ts";
import { writeAuditRow } from "./audit-row.ts";
import { notify } from "./notifications.ts";
import { FAMILY_LIMITS, familySlotsInUse, isStudentAccount, lockParent, lockStudent } from "./parents.ts";
import { lastReleaseOf, numbersStillGood, writtenSince } from "./phone-release.ts";
import { ACCESSIBLE_CENTER, LIVE_WORKSPACE } from "./platform.ts";
import { scopedWhere } from "./tenant-scope.ts";

/**
 * **Parents linked by phone (AA9, T8 — the user's decision, reversing F3's
 * "codes only" and Z13's "never parentPhone" for this one case).** The only
 * place the rule lives. A student's parent phone — `parentPhone` or
 * `parentAltPhone` on an active profile at a live BRANCH, or at a live
 * PERSONAL workspace (T49) — links that student's `User` to the account whose
 * `User.phone` equals it:
 *
 * 1. **Who can be linked.** The account has a login (`authId`), is not the
 *    student themself, is not a platform admin, and is not a student account
 *    (F3's rule: a parent needs their own parent account). The student needs
 *    no login — a FamilyLink is between two Users, and a branch-created
 *    student is a User without one; when they sign up later, Z13 links the
 *    login to that same User, so the parent keeps the child.
 * 2. **What it writes.** An ACTIVE `FamilyLink`, source `PARENT_PHONE`, no
 *    invitation; audited `family.link.create` (ids only, `source:
 *    PARENT_PHONE`); the parent told (`FAMILY_AUTO_LINKED`, payload
 *    `{ studentUserId }`) and the student, when they have a login
 *    (`FAMILY_AUTO_LINKED_STUDENT`, payload `{ parentUserId }`). Never the
 *    branch (T9). The parent's PARENT experience follows from the ACTIVE link
 *    (`lib/auth/experiences.ts`); `signupIntent` is never changed.
 * 3. **What it never does.** Relink a REVOKED pair (a code is needed —
 *    revocation is final), go past F3's slots (3 per student, 3 parents per
 *    student, 10 children per parent — a full cap skips, `capReached`), or
 *    revoke anything. A phone that no longer matches leaves an existing link
 *    alone: only explicit, audited revocation ends a link.
 * 4. **When it runs.** (a) Staff save a student's parent phone (add, edit,
 *    import; a teacher's workspace add or edit) — `linkParentsOfProfile`;
 *    (b) an account signs up or changes its `User.phone` —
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
 *
 * Locks: every student first (sorted), then every parent (sorted) — the same
 * advisory keys as lib/db/parents.ts, whose single-pair paths take student
 * then parent, so no two orders can deadlock.
 */

type Db = PrismaClient | Prisma.TransactionClient;
type Tx = Prisma.TransactionClient;
type Env = Record<string, string | undefined>;

export const FAMILY_AUTO_LINK_SOURCE = "PARENT_PHONE" as const;

/** Why a pair was not linked — a log label, never shown with a name or a phone. */
export type AutoLinkSkip = "alreadyLinked" | "revokedPair" | "studentAccount" | "capReached" | "childLimit";

export type AutoLinkOutcome = {
  /** The FamilyLink ids written. */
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

/** The two parent phones of a record, normalized, distinct, nulls dropped. */
export function parentPhonesOf(profile: { parentPhone: string | null; parentAltPhone: string | null }): string[] {
  return [...new Set([normalizePhone(profile.parentPhone), normalizePhone(profile.parentAltPhone)].filter((value): value is string => value !== null))];
}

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

/**
 * Whether this (parent, student) pair would be linked now, and if not why —
 * reads only (rule 3). `linkPair` decides with it under its locks; the
 * backfill's dry run (`scripts/family-auto-link-backfill.ts`) prints it.
 */
export async function autoLinkDecision(
  db: Db,
  pair: { parentUserId: string; studentUserId: string },
): Promise<{ ok: true } | { ok: false; reason: AutoLinkSkip }> {
  const existing = await db.familyLink.findUnique({
    where: { parentUserId_studentUserId: { parentUserId: pair.parentUserId, studentUserId: pair.studentUserId } },
    select: { status: true },
  });
  if (existing?.status === "ACTIVE") return { ok: false, reason: "alreadyLinked" };
  if (existing) return { ok: false, reason: "revokedPair" };
  if (await isStudentAccount(db, pair.parentUserId)) return { ok: false, reason: "studentAccount" };
  if ((await familySlotsInUse(db, pair.studentUserId)) >= FAMILY_LIMITS.slotsPerStudent) return { ok: false, reason: "capReached" };
  const children = await db.familyLink.count({ where: { parentUserId: pair.parentUserId, status: "ACTIVE" } });
  if (children >= FAMILY_LIMITS.childrenPerParent) return { ok: false, reason: "childLimit" };
  return { ok: true };
}

/**
 * Links one (parent, student) pair, under locks the caller already holds.
 * Returns the link id, or why it skipped.
 */
async function linkPair(
  tx: Tx,
  pair: { parentUserId: string; studentUserId: string; studentHasLogin: boolean },
  audit: { centerId: string; actorUserId: string | null; via: AutoLinkVia },
): Promise<{ ok: true; linkId: string } | { ok: false; reason: AutoLinkSkip }> {
  const decision = await autoLinkDecision(tx, pair);
  if (!decision.ok) return decision;

  const now = new Date();
  const link = await tx.familyLink.create({
    data: { parentUserId: pair.parentUserId, studentUserId: pair.studentUserId, status: "ACTIVE", source: FAMILY_AUTO_LINK_SOURCE, createdAt: now },
    select: { id: true },
  });
  await writeAuditRow(tx, {
    centerId: audit.centerId,
    actorUserId: audit.actorUserId,
    action: "family.link.create",
    entityType: "FamilyLink",
    entityId: link.id,
    after: { status: "ACTIVE", source: FAMILY_AUTO_LINK_SOURCE, relinked: false, via: audit.via },
  });
  await notify(tx, [
    {
      userId: pair.parentUserId,
      kind: "FAMILY_AUTO_LINKED",
      centerId: null,
      payload: { studentUserId: pair.studentUserId },
      dedupeKey: dedupeKeys.familyAutoLinked(pair.studentUserId, now),
    },
    ...(pair.studentHasLogin
      ? [
          {
            userId: pair.studentUserId,
            kind: "FAMILY_AUTO_LINKED_STUDENT" as const,
            centerId: null,
            payload: { parentUserId: pair.parentUserId },
            dedupeKey: dedupeKeys.familyAutoLinkedStudent(pair.parentUserId, now),
          },
        ]
      : []),
  ]);
  return { ok: true, linkId: link.id };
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
 * (a) Staff saved this profile's parent phone (add, edit, import, a
 * workspace's add or edit) — on the save's own transaction. The profile is
 * read by `centerId`, so another tenant's id links nothing. Nothing happens
 * with the flag off, an inactive profile, a centre that is not live, or no
 * parent phone.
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
  if (!parentPhoneAutoLinkEnabled(env)) return NONE;
  const profile = await tx.studentProfile.findFirst({
    where: scopedWhere(input.centerId, { id: input.studentProfileId, ...LINKABLE_PROFILE }),
    select: { userId: true, ...PARENT_PHONES, user: { select: { authId: true } } },
  });
  if (!profile) return NONE;
  const phones = await parentPhonesThatLink(tx, profile);
  if (phones.length === 0) return NONE;
  const parents = await tx.user.findMany({
    where: { ...parentAccount(env), phone: { in: phones }, id: { not: profile.userId } },
    select: { id: true },
  });
  if (parents.length === 0) return NONE;

  await lockAll(tx, [profile.userId], parents.map((parent) => parent.id));
  const outcome: AutoLinkOutcome = { linked: [], skipped: [] };
  for (const parent of parents) {
    const result = await linkPair(
      tx,
      { parentUserId: parent.id, studentUserId: profile.userId, studentHasLogin: profile.user.authId !== null },
      { centerId: input.centerId, actorUserId: input.actorUserId, via: input.via ?? "staffSave" },
    );
    if (result.ok) outcome.linked.push(result.linkId);
    else outcome.skipped.push({ studentUserId: profile.userId, parentUserId: parent.id, reason: result.reason });
  }
  logSkips(outcome);
  return outcome;
}

/**
 * (b) This account signed up, changed or confirmed its `User.phone` — every student
 * whose parent phone (on an active profile at a live branch or workspace)
 * equals it, on the caller's transaction. One audit row per link, at the
 * matched record's centre, the account as actor.
 */
/**
 * The children whose parent phone is this account's (rule 4 (b)) — one per
 * child, at the oldest matching record's centre. Reads only; [] for anything
 * but an account with a login and a phone (rule 1).
 */
export async function childrenMatchingAccount(
  db: Db,
  userId: string,
  env: Env = process.env,
): Promise<{ accountId: string; children: { userId: string; centerId: string; hasLogin: boolean }[] }> {
  const account = await db.user.findFirst({
    where: { id: userId, ...parentAccount(env), phone: { not: null } },
    select: { id: true, phone: true },
  });
  if (!account?.phone) return { accountId: userId, children: [] };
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
    select: { userId: true, centerId: true, user: { select: { authId: true } } },
    take: 50,
  });
  const byStudent = new Map<string, { userId: string; centerId: string; hasLogin: boolean }>();
  for (const profile of profiles) {
    if (!byStudent.has(profile.userId)) byStudent.set(profile.userId, { userId: profile.userId, centerId: profile.centerId, hasLogin: profile.user.authId !== null });
  }
  return { accountId: account.id, children: [...byStudent.values()] };
}

export async function linkChildrenOfAccount(
  tx: Tx,
  input: { userId: string; via: "signup" | "phoneChange" | "phoneConfirm" | "backfill" },
  env: Record<string, string | undefined> = process.env,
): Promise<AutoLinkOutcome> {
  if (!parentPhoneAutoLinkEnabled(env)) return NONE;
  const { accountId, children } = await childrenMatchingAccount(tx, input.userId, env);
  if (children.length === 0) return NONE;

  await lockAll(tx, children.map((child) => child.userId), [accountId]);
  const outcome: AutoLinkOutcome = { linked: [], skipped: [] };
  for (const child of children) {
    const result = await linkPair(
      tx,
      { parentUserId: accountId, studentUserId: child.userId, studentHasLogin: child.hasLogin },
      { centerId: child.centerId, actorUserId: accountId, via: input.via },
    );
    if (result.ok) outcome.linked.push(result.linkId);
    else outcome.skipped.push({ studentUserId: child.userId, parentUserId: accountId, reason: result.reason });
  }
  logSkips(outcome);
  return outcome;
}

/**
 * D-AA9-6 — what the student page shows staff: a parent phone on this record
 * belongs to an account that would be linked, but the student's slots are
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
    select: { id: true, familyLinksAsParent: { where: { studentUserId: profile.userId }, select: { id: true } } },
  });
  // A pair that exists (active or revoked) is never auto-linked: nothing waits.
  const waiting = parents.filter((parent) => parent.familyLinksAsParent.length === 0);
  if (waiting.length === 0) return false;
  const studentAccounts = await Promise.all(waiting.map((parent) => isStudentAccount(db, parent.id)));
  if (studentAccounts.every(Boolean)) return false;
  return (await familySlotsInUse(db, profile.userId)) >= FAMILY_LIMITS.slotsPerStudent;
}
