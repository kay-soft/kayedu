import type { Prisma, PrismaClient, User } from "@prisma/client";

// Relative imports on purpose — `lib/auth/identity-link.ts` runs this at
// sign-up, and `npm run check:security` exercises both outside the Next.js
// runtime (the lib/money.ts reasoning).
import { normalizeEmail } from "../identity.ts";
import { normalizePhone } from "../phone.ts";
import { signupPhoneAutoLinkEnabled } from "../auth/auth-config.ts";
import { confirmedPhoneWhere, phoneToConfirm, phoneVerificationOn } from "../auth/phone-verification.ts";
import { countAdminNotesOnUser } from "./admin-notes.ts";
import { writeAuditRow } from "./audit-row.ts";
import { BRANCH_ONLY } from "./center-kind.ts";
import { dedupeKeys } from "../notifications/kinds.ts";
import { linkChildrenOfAccount } from "./family-auto-link.ts";
import { notify, type NotificationInput } from "./notifications.ts";
import { checkPhoneCode, forgetPhoneCode, spendPhoneCode, type LivePhoneCode } from "./phone-codes.ts";
import { lastReleaseOf, lockPhone, writtenSince } from "./phone-release.ts";
import { WRITE_TRANSACTION_OPTIONS } from "./session-lifecycle.ts";

type Db = PrismaClient | Prisma.TransactionClient;

/**
 * **Account links (Z13, D-Z13 — the founder's decision, reversing D-01 and
 * D-02 (a) for linking).** A person a branch registered (a student profile,
 * or a TEACHER membership, at a live branch) who has never signed in
 * (`User.authId` null) is linked to a new login **at once** when the login's
 * phone — then its email — equals theirs. No claim, no staff step. The rules,
 * here and nowhere else:
 *
 * 0. **Whose contact it is (UI2, D-UI2-1).** The person's own `User.phone` or
 *    `User.email` always counts. A contact a branch typed on its own record
 *    counts only while **everything** the person has is at that one branch
 *    (`personReachesBeyond`): otherwise a branch could type its own phone on a
 *    shared person and sign up as them. Decided inside the linking transaction,
 *    on the locked person, so a record added at the same moment is seen.
 * 1. **Phone first**, and only with `SIGNUP_PHONE_AUTOLINK` on (UI2, D-UI2-2:
 *    off on production until phones are verified). **While verification is on
 *    (GO2, D-GO2) only a confirmed phone links**: a sign-up's is not confirmed
 *    yet, so it links by email at most, and its phone links in
 *    `confirmAccountPhone`, below. The phone (lib/phone.ts) against `User.phone`
 *    and the phone on the person's TEACHER membership or student profile at
 *    any live branch. Never `parentPhone` (parents link by one-time codes, F3),
 *    never a staff membership (staff join by invitation only), never a PERSONAL
 *    workspace's profile (a workspace links by invitation or share code,
 *    D-W39/D-W43).
 * 2. **Then email**, by the same rule — `User.email` or the branch records'
 *    email — only when the phone matched nobody it may link (rule 0).
 * 3. **One person** among the matches: linked. **Several**: the one whose
 *    `User.phone` (or `User.email`) is exactly it; if none, nobody — a normal
 *    new account, no message naming anyone, and no fall-through to email.
 * 4. **Never a relink.** Only a person with no login is a candidate: a phone or
 *    email never moves a person who already has one.
 *    A number KayEdu released (GO2) matches a branch's record only when the
 *    branch wrote it after the release (`lib/db/phone-release.ts`).
 * 5. The link is one transaction: `authId` (and the login's email) set on the
 *    person, their phone kept; audited `account.link` at each branch that holds
 *    their record (ids and the matched field only, never the value); the person
 *    told "Your account is linked to <branch>'s record". The branch is told
 *    nothing (AA1, D-AA1 — reverses Z13's notice to its OWNERs and MANAGERs):
 *    the person's page shows the linked account.
 *
 * Staff fix a link by hand (decision 4): `unlinkAccount` and
 * `linkAccountByHand`, both scoped to the acting branch's own record.
 */

export type LinkMatchField = "phone" | "email";
export type LinkTarget = { userId: string; matchedOn: LinkMatchField };

/** A branch, not a teacher's workspace, and not deleted (rule 13). */
const LIVE_BRANCH = { ...BRANCH_ONLY, deletedAt: null } satisfies Prisma.CenterWhereInput;

/** "A branch registered this person": a student profile or a TEACHER membership at a live branch. */
const HAS_BRANCH_RECORD: Prisma.UserWhereInput = {
  OR: [
    { studentProfiles: { some: { center: LIVE_BRANCH } } },
    { memberships: { some: { role: "TEACHER", center: LIVE_BRANCH } } },
  ],
};

/** A contact on a branch's own record — a phone only as written since its last release (GO2). */
function localContact(field: LinkMatchField, value: string, releasedAt: Date | null) {
  return field === "phone" ? { phone: value, phoneWrittenAt: writtenSince(releasedAt) } : { email: value };
}

function contactWhere(field: LinkMatchField, value: string, releasedAt: Date | null): Prisma.UserWhereInput {
  const own: Prisma.UserWhereInput = field === "phone" ? { phone: value } : { email: value };
  const local = localContact(field, value, releasedAt);
  return {
    OR: [
      { AND: [own, HAS_BRANCH_RECORD] },
      { studentProfiles: { some: { ...local, center: LIVE_BRANCH } } },
      { memberships: { some: { ...local, role: "TEACHER", center: LIVE_BRANCH } } },
    ],
  };
}

/** Decision 2's candidates: people with no login whose contact equals `value`. */
async function unlinkedPeopleBy(db: Db, field: LinkMatchField, value: string, releasedAt: Date | null) {
  return db.user.findMany({
    where: { authId: null, isPlatformAdmin: false, ...contactWhere(field, value, releasedAt) },
    select: { id: true, phone: true, email: true },
    take: 20,
  });
}

/**
 * Rule 0 (UI2, D-UI2-1): whether this contact may open this person to a new
 * login — their own always; one on a branch's record only when that branch is
 * the only place that holds anything of theirs.
 */
async function contactMayLink(
  db: Db,
  person: { id: string; phone: string | null; email: string | null },
  field: LinkMatchField,
  value: string,
  releasedAt: Date | null,
): Promise<boolean> {
  if (person[field] === value) return true;
  const local = localContact(field, value, releasedAt);
  const [profiles, memberships] = await Promise.all([
    db.studentProfile.findMany({ where: { userId: person.id, ...local, center: LIVE_BRANCH }, select: { centerId: true } }),
    db.membership.findMany({ where: { userId: person.id, ...local, role: "TEACHER", center: LIVE_BRANCH }, select: { centerId: true } }),
  ]);
  const branches = new Set([...profiles, ...memberships].map((row) => row.centerId));
  if (branches.size !== 1) return false;
  const [branchId] = branches;
  return !(await personReachesBeyond(db, person.id, branchId));
}

/**
 * Locks the person's row until the transaction ends (UI2, D-UI2-1). A record
 * being added to them holds a key lock on it, so this waits for that insert —
 * the reads after it see the new record — and a later insert waits for us.
 */
async function lockPerson(tx: Prisma.TransactionClient, userId: string): Promise<void> {
  await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${userId} FOR UPDATE`;
}

/**
 * Who a new login is — by phone, then email (rules 0–4). Null: nobody (no
 * match, one the contact may not open, or several with none holding the
 * contact as their own).
 */
export async function findLinkTarget(
  db: Db,
  /** `phoneConfirmed` (GO2): the login just proved this phone with a code. */
  contact: { phone: string | null; email: string | null; phoneConfirmed?: boolean },
  env: Record<string, string | undefined> = process.env,
): Promise<LinkTarget | null> {
  const phoneCounts = signupPhoneAutoLinkEnabled(env) && (!phoneVerificationOn(env) || contact.phoneConfirmed === true);
  const values: Record<LinkMatchField, string | null> = {
    phone: phoneCounts ? normalizePhone(contact.phone) : null,
    email: normalizeEmail(contact.email),
  };
  for (const field of ["phone", "email"] as const) {
    const value = values[field];
    if (!value) continue;
    const releasedAt = field === "phone" ? await lastReleaseOf(db, value) : null;
    const people = await unlinkedPeopleBy(db, field, value, releasedAt);
    if (people.length === 0) continue;
    if (people.length === 1) {
      if (await contactMayLink(db, people[0], field, value, releasedAt)) return { userId: people[0].id, matchedOn: field };
      // A branch's contact that may not open them (rule 0): as if it matched nobody.
      continue;
    }
    const own = people.find((person) => person[field] === value);
    // Ambiguous: nobody, and no fall-through to the email (rule 3).
    return own ? { userId: own.id, matchedOn: field } : null;
  }
  return null;
}

/**
 * The target read again on the locked person (rule 0): still without a login,
 * and still one this contact may open. Null when not.
 */
async function linkablePerson(tx: Prisma.TransactionClient, target: LinkTarget, value: string): Promise<User | null> {
  const releasedAt = target.matchedOn === "phone" ? await lastReleaseOf(tx, value) : null;
  const person = await tx.user.findFirst({
    where: { id: target.userId, authId: null, isPlatformAdmin: false, ...contactWhere(target.matchedOn, value, releasedAt) },
  });
  if (!person || !(await contactMayLink(tx, person, target.matchedOn, value, releasedAt))) return null;
  return person;
}

/**
 * **Where a number typed for an account goes (GO2, D-GO2).** `User.phone` is
 * unique, so:
 * - `free` — nobody else holds it: it goes on `phone`, not confirmed yet;
 * - `waits` — someone holds it unconfirmed (an account, or a person with no
 *   login): it waits on `pendingPhone` until she confirms it, and nothing tells
 *   her someone else typed it;
 * - `taken` — another account holds it confirmed; or verification is off and
 *   anyone holds it (as before GO2).
 */
export async function phonePlace(
  db: Db,
  phone: string,
  /** The account typing it, or null at sign-up. */
  userId: string | null,
  env: Record<string, string | undefined> = process.env,
): Promise<"free" | "waits" | "taken"> {
  const holder = await db.user.findUnique({ where: { phone }, select: { id: true, authId: true, phoneConfirmedAt: true } });
  if (!holder || holder.id === userId) return "free";
  if (!phoneVerificationOn(env)) return "taken";
  return holder.authId && holder.phoneConfirmedAt ? "taken" : "waits";
}

/** The live branches holding this person's record (a student profile or a TEACHER membership). */
export async function linkedBranchIds(db: Db, userId: string): Promise<string[]> {
  const [profiles, memberships] = await Promise.all([
    db.studentProfile.findMany({ where: { userId, center: LIVE_BRANCH }, select: { centerId: true } }),
    db.membership.findMany({ where: { userId, role: "TEACHER", center: LIVE_BRANCH }, select: { centerId: true } }),
  ]);
  return [...new Set([...profiles, ...memberships].map((row) => row.centerId))];
}

/**
 * The notice of a link (decision 2) — to the linked person only, one per
 * branch, ids only; the branch's name is read at render. AA1 (D-AA1): nobody
 * at the branch is told, so `ACCOUNT_LINKED_BRANCH` has no writer any more
 * (`HIDDEN_NOTICE_KINDS`, lib/notifications/kinds.ts).
 */
async function linkNotices(
  tx: Prisma.TransactionClient,
  userId: string,
  centerIds: readonly string[],
  at: Date,
): Promise<void> {
  const inputs: NotificationInput[] = centerIds.map((centerId) => ({
    userId,
    kind: "ACCOUNT_LINKED" as const,
    centerId,
    payload: {},
    dedupeKey: dedupeKeys.accountLinked(centerId, at),
  }));
  await notify(tx, inputs);
}

/** What the new login brings to the person it is linked to. */
export type LinkingLogin = {
  authId: string;
  email: string | null;
  /** Supabase's confirmation time for that email (SEC-2a), or null. */
  emailConfirmedAt: Date | null;
  phone: string | null;
  firstNameAr: string | null;
  lastNameAr: string | null;
  locale: "ar" | "en";
  /** GO1 (D-GO1-4): the version agreed to at sign-up, and when. */
  terms?: { version: string; at: Date } | null;
  /** GO1 (D-GO1-6): the student's own "Are you under 15?"; null = not asked. */
  declaredUnder15?: boolean | null;
};

/**
 * Links a new login to `target` (decision 2), on `tx`. The person keeps their
 * names and phone; the login's email becomes theirs (it is the sign-in) — taken
 * off another person with no login who held it as their global email, never off
 * an account. An Arabic name typed at sign-up fills only a missing pair. The
 * sign-up's "I'm joining as" is not copied: the person already has a branch,
 * so it would route nothing (F4 — onboarding is for an account with none).
 * Returns the person, or null when the target gained a login, or a record the
 * contact may not open, meanwhile (the caller then makes a normal account).
 */
export async function linkLoginToPerson(
  tx: Prisma.TransactionClient,
  login: LinkingLogin,
  target: LinkTarget,
  now: Date = new Date(),
  env: Record<string, string | undefined> = process.env,
): Promise<User | null> {
  // UI2 (D-UI2-1): decided again on the locked person — a record another
  // centre added since `findLinkTarget` looked closes the link.
  await lockPerson(tx, target.userId);
  const matched = target.matchedOn === "phone" ? normalizePhone(login.phone) : normalizeEmail(login.email);
  if (!matched) return null;
  const person = await linkablePerson(tx, target, matched);
  if (!person) return null;

  const email = normalizeEmail(login.email);
  const data: Prisma.UserUpdateManyMutationInput = { authId: login.authId, locale: login.locale };
  if (email && person.email === email) {
    data.emailVerifiedAt = login.emailConfirmedAt;
  } else if (email) {
    const holder = await tx.user.findUnique({ where: { email }, select: { id: true, authId: true } });
    if (!holder || !holder.authId) {
      // A person with no login who held this address globally keeps it on
      // their branch records only (the reject path of SEC-2a, kept).
      if (holder) await tx.user.update({ where: { id: holder.id }, data: { email: null, emailVerifiedAt: null } });
      data.email = email;
      data.emailVerifiedAt = login.emailConfirmedAt;
    }
  }
  const phone = normalizePhone(login.phone);
  if (phoneVerificationOn(env)) {
    // GO2: the number she typed is the one she is asked to confirm; the one the
    // branch typed stays until she does. Held confirmed elsewhere: not hers.
    if (phone && phone !== person.phone) {
      const place = await phonePlace(tx, phone, person.id, env);
      if (place === "free" && !person.phone) data.phone = phone;
      else if (place !== "taken") data.pendingPhone = phone;
    }
  } else if (!person.phone && phone) {
    const taken = await tx.user.findUnique({ where: { phone }, select: { id: true } });
    if (!taken) data.phone = phone;
  }
  if (!person.firstNameAr && !person.lastNameAr && login.firstNameAr && login.lastNameAr) {
    data.firstNameAr = login.firstNameAr;
    data.lastNameAr = login.lastNameAr;
  }

  // GO1: what was agreed and answered at sign-up comes with the login — a
  // person who never signed in had agreed to nothing.
  if (login.terms) {
    data.termsVersion = login.terms.version;
    data.termsAcceptedAt = login.terms.at;
  }
  if (typeof login.declaredUnder15 === "boolean") data.declaredUnder15 = login.declaredUnder15;

  const linked = await tx.user.updateMany({ where: { id: person.id, authId: null }, data });
  if (linked.count !== 1) return null;

  await recordAutoLink(tx, person.id, target.matchedOn, "signup", now);
  return tx.user.findUniqueOrThrow({ where: { id: person.id } });
}

/** Rule 5's record of an automatic link: an audit row at each branch, and the person told. */
async function recordAutoLink(
  tx: Prisma.TransactionClient,
  personId: string,
  matchedOn: LinkMatchField,
  via: "signup" | "phoneConfirm",
  now: Date,
): Promise<void> {
  const centerIds = await linkedBranchIds(tx, personId);
  for (const centerId of centerIds.length > 0 ? centerIds : [null]) {
    await writeAuditRow(tx, {
      centerId,
      actorUserId: personId,
      action: "account.link",
      entityType: "User",
      entityId: personId,
      before: { linked: false },
      after: { linked: true, matchedOn, via },
    });
  }
  await linkNotices(tx, personId, centerIds, now);
}

/**
 * Moves a blank account's login onto a person who has none — the login, its
 * email, phone and settings, and what it agreed to. The emptied account row
 * goes when nothing refers to it (the append-only audit log, or KayEdu's notes,
 * would; it then stays as an empty record). False when the account changed
 * meanwhile; nothing is written then.
 */
async function moveLogin(tx: Prisma.TransactionClient, account: User, person: User): Promise<boolean> {
  const released = await tx.user.updateMany({
    where: { id: account.id, authId: account.authId },
    data: { authId: null, email: null, emailVerifiedAt: null, phone: null, phoneConfirmedAt: null, pendingPhone: null },
  });
  if (released.count !== 1) return false;

  const linked = await tx.user.updateMany({
    where: { id: person.id, authId: null },
    data: {
      authId: account.authId,
      ...(account.email ? { email: account.email, emailVerifiedAt: account.emailVerifiedAt } : {}),
      ...(account.phone ? { phone: account.phone, phoneConfirmedAt: account.phoneConfirmedAt } : {}),
      // GO2: the number she still has to confirm, when she was last here, and
      // the login's own security state (a cut-off session stays cut off).
      pendingPhone: account.pendingPhone,
      lastUsedOn: account.lastUsedOn,
      sessionCutoffAt: account.sessionCutoffAt,
      sessionCutoffKeepId: account.sessionCutoffKeepId,
      mustChangePassword: account.mustChangePassword,
      locale: account.locale,
      // GO1: with the login, what it agreed to and answered.
      termsVersion: account.termsVersion,
      termsAcceptedAt: account.termsAcceptedAt,
      declaredUnder15: account.declaredUnder15,
      // GO2: what she already told KayEdu, only where the person has nothing.
      ...(!person.firstNameAr && !person.lastNameAr && account.firstNameAr && account.lastNameAr
        ? { firstNameAr: account.firstNameAr, lastNameAr: account.lastNameAr }
        : {}),
      gradeId: person.gradeId ?? account.gradeId,
      educationSystemId: person.educationSystemId ?? account.educationSystemId,
      defaultSubjectId: person.defaultSubjectId ?? account.defaultSubjectId,
      theme: person.theme ?? account.theme,
    },
  });
  if (linked.count !== 1) throw new Error("account link raced");

  const [auditRows, notes] = await Promise.all([
    tx.auditLog.count({ where: { actorUserId: account.id } }),
    countAdminNotesOnUser(tx, account.id),
  ]);
  if (auditRows === 0 && notes === 0) await tx.user.delete({ where: { id: account.id } });
  return true;
}

// ── A number belongs to whoever proves it (GO2, D-GO2) ──────────────────────

export type ConfirmPhoneResult =
  /** `userId` is who the login is now — a branch's record of her, when the number linked one. */
  | { ok: true; userId: string; linked: boolean }
  | { ok: false; error: "nothingToConfirm" | "codeInvalid" | "phoneTaken" };

/**
 * Confirms the number this account is waiting to prove, with the code sent to
 * it. The number then is hers:
 *
 * 1. an account that held it **unconfirmed** loses only its phone, and is told;
 *    so does every other account waiting for it. One that holds it
 *    **confirmed** keeps it, and she is refused;
 * 2. a blank new account whose number is a person's a branch registered becomes
 *    that person (`findLinkTarget`, rules 0–4, phone only) — what sign-up did
 *    before phones were verified;
 * 3. otherwise a person with no login who held the number gives it up — every
 *    branch keeps its own copy on its own record;
 * 4. then a child whose parent phone it is gets her as a parent
 *    (`linkChildrenOfAccount`).
 *
 * One transaction, one at a time per number (`lockPhone`): of two accounts
 * confirming one number, the first gets it. Audited `account.phone.confirm`,
 * ids only.
 */
export async function confirmAccountPhone(
  db: PrismaClient,
  input: { userId: string; code: string },
  env: Record<string, string | undefined> = process.env,
  now: Date = new Date(),
): Promise<ConfirmPhoneResult> {
  const asking = await db.user.findUnique({ where: { id: input.userId } });
  const phone = asking?.authId ? phoneToConfirm(asking, env) : null;
  if (!phone) return { ok: false, error: "nothingToConfirm" };
  const live = await checkPhoneCode(db, { phone, userId: input.userId, purpose: "CONFIRM", code: input.code }, now);
  if (!live) return { ok: false, error: "codeInvalid" };
  return db.$transaction((tx) => giveNumber(tx, { userId: input.userId, phone, live, now }, env), WRITE_TRANSACTION_OPTIONS);
}

async function giveNumber(
  tx: Prisma.TransactionClient,
  { userId, phone, live, now }: { userId: string; phone: string; live: LivePhoneCode; now: Date },
  env: Record<string, string | undefined>,
): Promise<ConfirmPhoneResult> {
  await lockPhone(tx, phone);
  if (!(await spendPhoneCode(tx, live, now))) return { ok: false, error: "codeInvalid" };
  await forgetPhoneCode(tx, live);
  await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${userId} OR "phone" = ${phone} ORDER BY "id" FOR UPDATE`;
  const account = await tx.user.findUnique({ where: { id: userId } });
  // She changed her number since the code was sent: the code proves the old one.
  if (!account?.authId || phoneToConfirm(account, env) !== phone) return { ok: false, error: "codeInvalid" };

  const holder = await tx.user.findUnique({ where: { phone }, select: { id: true, authId: true, phoneConfirmedAt: true } });
  const heldBy = holder && holder.id !== userId ? holder : null;
  if (heldBy?.authId && heldBy.phoneConfirmedAt) return { ok: false, error: "phoneTaken" };

  const target = (await accountIsBlank(tx, userId)) ? await findLinkTarget(tx, { phone, email: null, phoneConfirmed: true }, env) : null;
  let person: User | null = null;
  if (target) {
    await lockPerson(tx, target.userId);
    person = await linkablePerson(tx, target, phone);
  }

  if (heldBy && heldBy.id !== person?.id) await tx.user.update({ where: { id: heldBy.id }, data: { phone: null } });
  const waiting = await tx.user.findMany({ where: { pendingPhone: phone, id: { not: userId } }, select: { id: true, authId: true } });
  await tx.user.updateMany({ where: { id: { in: waiting.map((other) => other.id) } }, data: { pendingPhone: null } });
  const losers = [heldBy, ...waiting].filter((other) => other?.authId).map((other) => other!.id);
  await notify(tx, [...new Set(losers)].map((id) => ({
    userId: id,
    kind: "PHONE_REMOVED" as const,
    centerId: null,
    payload: {},
    dedupeKey: dedupeKeys.phoneRemoved(now),
  })));

  const confirmed = { phone, phoneConfirmedAt: now, pendingPhone: null };
  if (person) {
    if (!(await moveLogin(tx, { ...account, ...confirmed }, person))) throw new Error("account link raced");
    await recordAutoLink(tx, person.id, "phone", "phoneConfirm", now);
  } else {
    await tx.user.update({ where: { id: userId }, data: confirmed });
  }
  const ownerId = person?.id ?? userId;
  await writeAuditRow(tx, {
    centerId: null,
    actorUserId: ownerId,
    action: "account.phone.confirm",
    entityType: "User",
    entityId: ownerId,
    before: { confirmed: false },
    after: { confirmed: true, movedFromUserId: heldBy?.id ?? null, stoppedWaiting: waiting.length },
  });
  await linkChildrenOfAccount(tx, { userId: ownerId, via: "phoneConfirm" }, env);
  return { ok: true, userId: ownerId, linked: person !== null };
}

/**
 * An account that is only a login (GO2): nobody yet (`accountIsSomeone`), and
 * nothing waits on its own row that moving the login would leave behind — a
 * premium period, a code or invitation, a payment, a rating, a year's decision.
 */
async function accountIsBlank(db: Db, userId: string): Promise<boolean> {
  if (await accountIsSomeone(db, userId)) return false;
  const user = await db.user.findUnique({
    where: { id: userId },
    select: {
      premiumUntil: true,
      teacherPublicProfile: { select: { userId: true } },
      _count: {
        select: {
          familyInvitations: true,
          assistantInvitesIssued: true,
          assistantInvitesUsed: true,
          workspaceInvitations: true,
          workspaceShareCodesUsed: true,
          platformPayments: true,
          yearDecisions: true,
          sessionRatings: true,
        },
      },
    },
  });
  if (!user || user.premiumUntil || user.teacherPublicProfile) return false;
  return Object.values(user._count).every((count) => count === 0);
}

// ── Staff: fix a link by hand (decision 4) ──────────────────────────────────

export type LinkRelation = "student" | "teacher";

/** This branch's own record of the person — a student profile, or a TEACHER membership. */
function recordHere(centerId: string, relation: LinkRelation): Prisma.UserWhereInput {
  return relation === "student"
    ? { studentProfiles: { some: { centerId } } }
    : { memberships: { some: { centerId, role: "TEACHER" } } };
}

/**
 * Whether an account is "someone" already: it holds a record anywhere, a
 * family or assistant link, a workspace, a request, or KayEdu's admin role.
 * A blank account (only a login) is the one that may be linked by hand.
 */
async function accountIsSomeone(db: Db, userId: string): Promise<boolean> {
  const user = await db.user.findUnique({
    where: { id: userId },
    select: {
      isPlatformAdmin: true,
      _count: {
        select: {
          memberships: true,
          studentProfiles: true,
          familyLinksAsParent: true,
          familyLinksAsStudent: true,
          assistantsAsTeacher: true,
          assistantLinks: true,
          reservations: true,
          sessionBookings: true,
          settlements: true,
          taughtClasses: true,
        },
      },
      personalOrganization: { select: { id: true } },
    },
  });
  if (!user) return true;
  if (user.isPlatformAdmin || user.personalOrganization) return true;
  return Object.values(user._count).some((count) => count > 0);
}

/**
 * Whether the person holds anything outside this branch's record of them — a
 * record at another centre, active or not (a workspace included), a class,
 * session, payout or workbook there, a staff role here, a family or assistant
 * link, or KayEdu's admin role. A login opens or leaves the whole person, so a
 * branch may only link, unlink — or, since UI2, vouch by a contact it typed
 * (`contactMayLink`) — when the person is nobody else's. A parent's link **to**
 * the person as a student is not a record of theirs and does not count.
 */
async function personReachesBeyond(db: Db, userId: string, centerId: string): Promise<boolean> {
  const user = await db.user.findUnique({
    where: { id: userId },
    select: {
      isPlatformAdmin: true,
      bannedAt: true,
      personalOrganization: { select: { id: true } },
      _count: {
        select: {
          memberships: { where: { NOT: { centerId, role: "TEACHER" } } },
          studentProfiles: { where: { centerId: { not: centerId } } },
          familyLinksAsParent: true,
          assistantsAsTeacher: true,
          assistantLinks: true,
          reservations: { where: { centerId: { not: centerId } } },
          sessionBookings: { where: { centerId: { not: centerId } } },
          // UI2: what a removed membership can leave behind.
          taughtClasses: { where: { centerId: { not: centerId } } },
          taughtSessions: { where: { centerId: { not: centerId } } },
          settlements: { where: { centerId: { not: centerId } } },
        },
      },
    },
  });
  if (!user) return true;
  if (user.isPlatformAdmin || user.bannedAt || user.personalOrganization) return true;
  if (Object.values(user._count).some((count) => count > 0)) return true;
  return (await db.workbook.count({ where: { teacherId: userId, centerId: { not: centerId } } })) > 0;
}

/** "Linked account: <email/phone>" on a student's or teacher's page — the login's own contact. */
export type LinkedAccountSummary = { linked: false } | { linked: true; email: string | null; phone: string | null };

export async function linkedAccountSummary(
  db: Db,
  params: { centerId: string; userId: string; relation: LinkRelation },
): Promise<LinkedAccountSummary | null> {
  const user = await db.user.findFirst({
    where: { id: params.userId, ...recordHere(params.centerId, params.relation) },
    select: { authId: true, email: true, phone: true },
  });
  if (!user) return null;
  return user.authId ? { linked: true, email: user.email, phone: user.phone } : { linked: false };
}

export type AccountLinkResult =
  | { ok: true; userId: string }
  | {
      ok: false;
      error: "notFound" | "notLinked" | "alreadyLinked" | "usedElsewhere" | "recordElsewhere" | "accountNotFound" | "accountInUse" | "sameAccount";
    };

/**
 * **Unlink** (decision 4): the login leaves the person and becomes a new,
 * blank account of its own (its email, phone, names and language go with it);
 * this branch's record — and every row of history on it — stays where it is,
 * on a person with no login again. Refused when the person is anyone's beyond
 * this branch's record (`personReachesBeyond`): a branch never moves another
 * centre's relation off a login. Audited `account.unlink` (ids only).
 */
export async function unlinkAccount(
  db: PrismaClient,
  params: { centerId: string; actorUserId: string; userId: string; relation: LinkRelation },
): Promise<AccountLinkResult> {
  return db.$transaction(async (tx) => {
    await lockPerson(tx, params.userId);
    const person = await tx.user.findFirst({
      where: { id: params.userId, ...recordHere(params.centerId, params.relation) },
    });
    if (!person) return { ok: false, error: "notFound" } as const;
    if (!person.authId) return { ok: false, error: "notLinked" } as const;
    if (person.id === params.actorUserId) return { ok: false, error: "usedElsewhere" } as const;
    if (await personReachesBeyond(tx, person.id, params.centerId)) return { ok: false, error: "usedElsewhere" } as const;

    const detached = await tx.user.updateMany({
      where: { id: person.id, authId: person.authId },
      data: {
        authId: null,
        email: null,
        emailVerifiedAt: null,
        phone: null,
        // GO2: confirmed, waiting, last used — all the login's.
        phoneConfirmedAt: null,
        pendingPhone: null,
        lastUsedOn: null,
        defaultExperienceKey: null,
        sessionCutoffAt: null,
        sessionCutoffKeepId: null,
        mustChangePassword: false,
        // GO1: the agreement and the age answer are the login's, not the record's.
        termsVersion: null,
        termsAcceptedAt: null,
        declaredUnder15: null,
      },
    });
    if (detached.count !== 1) return { ok: false, error: "notLinked" } as const;

    const account = await tx.user.create({
      data: {
        authId: person.authId,
        email: person.email,
        emailVerifiedAt: person.emailVerifiedAt,
        phone: person.phone,
        phoneConfirmedAt: person.phoneConfirmedAt,
        pendingPhone: person.pendingPhone,
        lastUsedOn: person.lastUsedOn,
        sessionCutoffAt: person.sessionCutoffAt,
        sessionCutoffKeepId: person.sessionCutoffKeepId,
        mustChangePassword: person.mustChangePassword,
        firstName: person.firstName,
        lastName: person.lastName,
        firstNameAr: person.firstNameAr,
        lastNameAr: person.lastNameAr,
        locale: person.locale,
        termsVersion: person.termsVersion,
        termsAcceptedAt: person.termsAcceptedAt,
        declaredUnder15: person.declaredUnder15,
      },
    });

    await writeAuditRow(tx, {
      centerId: params.centerId,
      actorUserId: params.actorUserId,
      action: "account.unlink",
      entityType: "User",
      entityId: person.id,
      before: { linked: true },
      after: { linked: false, accountUserId: account.id },
    });
    return { ok: true, userId: person.id } as const;
  }, WRITE_TRANSACTION_OPTIONS);
}

/** The account a staff member looks up to link by hand — by exact phone or email. */
export type AccountLookup = { kind: "phone" | "email"; value: string };

/** Parses what staff typed: a phone (lib/phone.ts) when it is one, else an email. */
export function parseAccountLookup(input: string): AccountLookup | null {
  const phone = normalizePhone(input);
  if (phone) return { kind: "phone", value: phone };
  const email = normalizeEmail(input);
  return email && email.includes("@") ? { kind: "email", value: email } : null;
}

async function accountByLookup(db: Db, lookup: AccountLookup) {
  return db.user.findFirst({
    // GO2: while verification is on, a phone finds only the account that confirmed it.
    where: { authId: { not: null }, ...(lookup.kind === "phone" ? { phone: lookup.value, ...confirmedPhoneWhere() } : { email: lookup.value }) },
  });
}

/**
 * What the confirm step may say about a looked-up account: found and free to
 * link, found and already someone, or not found. Never a name — staff typed
 * the contact; who holds it is not this branch's to learn (D-08 (b)).
 */
export async function previewAccountForLink(
  db: Db,
  lookup: AccountLookup,
): Promise<"available" | "accountInUse" | "accountNotFound"> {
  const account = await accountByLookup(db, lookup);
  if (!account) return "accountNotFound";
  return (await accountIsSomeone(db, account.id)) ? "accountInUse" : "available";
}

/**
 * **Link to an account** (decision 4): an unlinked person here takes over a
 * blank account's login — the account found by its exact phone or email, and
 * refused when it already is someone (`accountIsSomeone`). In one transaction
 * the login, its email and phone move onto the person (their phone kept when
 * the account had none), the empty account row is removed where nothing
 * refers to it, and the link is audited `account.link` (`via: "staff"`); the
 * person is told "Your account is linked to <branch>'s record".
 */
export async function linkAccountByHand(
  db: PrismaClient,
  params: { centerId: string; actorUserId: string; userId: string; relation: LinkRelation; lookup: AccountLookup },
  now: Date = new Date(),
): Promise<AccountLinkResult> {
  return db.$transaction(async (tx) => {
    await lockPerson(tx, params.userId);
    const person = await tx.user.findFirst({
      where: { id: params.userId, ...recordHere(params.centerId, params.relation) },
    });
    if (!person) return { ok: false, error: "notFound" } as const;
    if (person.authId) return { ok: false, error: "alreadyLinked" } as const;
    // UI1 (D-UI1-9): the login would open everything this person holds, so a
    // branch gives one only to a person who is nobody else's — the rule Unlink
    // already follows — and never a teacher's through their student record.
    if (await personReachesBeyond(tx, person.id, params.centerId)) return { ok: false, error: "recordElsewhere" } as const;
    if (
      params.relation === "student" &&
      (await tx.membership.count({ where: { userId: person.id, centerId: params.centerId, role: "TEACHER" } })) > 0
    ) {
      return { ok: false, error: "recordElsewhere" } as const;
    }

    const account = await accountByLookup(tx, params.lookup);
    if (!account || !account.authId) return { ok: false, error: "accountNotFound" } as const;
    if (account.id === person.id) return { ok: false, error: "sameAccount" } as const;
    if (await accountIsSomeone(tx, account.id)) return { ok: false, error: "accountInUse" } as const;

    if (!(await moveLogin(tx, account, person))) return { ok: false, error: "accountNotFound" } as const;

    await writeAuditRow(tx, {
      centerId: params.centerId,
      actorUserId: params.actorUserId,
      action: "account.link",
      entityType: "User",
      entityId: person.id,
      before: { linked: false },
      after: { linked: true, matchedOn: params.lookup.kind, via: "staff" },
    });
    await linkNotices(tx, person.id, [params.centerId], now);
    // AA9 (T8): the person now has a login and the account's phone — a child
    // whose parent phone it is gets them as a parent, as on a phone change.
    await linkChildrenOfAccount(tx, { userId: person.id, via: "phoneChange" });
    return { ok: true, userId: person.id } as const;
  }, WRITE_TRANSACTION_OPTIONS);
}
