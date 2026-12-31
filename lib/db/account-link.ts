import type { Prisma, PrismaClient, SignupIntent, User } from "@prisma/client";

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
import { branchRecordsOf, fillStudyFromRecords } from "./account-study.ts";
import { ACCESSIBLE_CENTER } from "./platform.ts";
import { dedupeKeys } from "../notifications/kinds.ts";
import { bindInvitesToRecords } from "./family-access.ts";
import { linkChildrenOfAccount } from "./family-auto-link.ts";
import { notify, type NotificationInput } from "./notifications.ts";
import { numbersOfLogin } from "./login-numbers.ts";
import { lockStudent } from "./parents.ts";
import { checkPhoneCode, forgetPhoneCode, spendPhoneCode, type LivePhoneCode } from "./phone-codes.ts";
import { lockPhone } from "./phone-release.ts";
import { privateNumbersWith } from "./private-door.ts";
import { WRITE_TRANSACTION_OPTIONS } from "./session-lifecycle.ts";

type Db = PrismaClient | Prisma.TransactionClient;

/**
 * **Account links (Z13, D-Z13; by phone re-decided at GO3, D-GO3).** A person a
 * branch registered (a student profile, or a TEACHER membership, at a live
 * branch) who has never signed in (`User.authId` null) is linked to a new login
 * **at once** when the login's **email** equals theirs. No claim, no staff step.
 *
 * **A phone links nobody any more (GO3).** Confirming a number asks its owner,
 * one centre at a time, "is this you?" — `lib/db/phone-questions.ts` — and only
 * "That's me" moves that centre's record.
 *
 * The rules by email, here and nowhere else:
 *
 * 0. **Whose contact it is (UI2, D-UI2-1).** The person's own `User.email`
 *    always counts. One a branch typed on its own record counts only while
 *    **everything** the person has is at that one branch
 *    (`personReachesBeyond`): otherwise a branch could type its own address on
 *    a shared person and sign up as them. Decided inside the linking
 *    transaction, on the locked person, so a record added at the same moment is
 *    seen.
 * 1. **Whose record.** A TEACHER membership or a student profile at a live
 *    branch. Never a staff membership (staff join by invitation only), never a
 *    PERSONAL workspace's profile (a workspace links by invitation or share
 *    code, D-W39/D-W43).
 * 2. **A parent never becomes a student (GO3, D-GO3-8).** A login that signed up
 *    as PARENT is never linked to a person with a student record: a branch
 *    often writes the mother's address on her child.
 * 3. **One person** among the matches: linked. **Several**: the one whose
 *    `User.email` is exactly it; if none, nobody — a normal new account, no
 *    message naming anyone.
 * 4. **Never a relink.** Only a person with no login is a candidate: a phone or
 *    email never moves a person who already has one.
 * 5. The link is one transaction: `authId` (and the login's email) set on the
 *    person; audited `account.link` at each branch that holds their record (ids
 *    and the matched field only, never the value); the person told "Your account
 *    is linked to <branch>'s record". The branch is told nothing (AA1, D-AA1 —
 *    reverses Z13's notice to its OWNERs and MANAGERs): the person's page shows
 *    the linked account.
 *
 * Staff fix a link by hand (decision 4): `unlinkAccount` and
 * `linkAccountByHand`, both scoped to the acting branch's own record.
 */

/** A branch, not a teacher's workspace, and not deleted (rule 13). */
const LIVE_BRANCH = { ...BRANCH_ONLY, deletedAt: null } satisfies Prisma.CenterWhereInput;

/** "A branch registered this person": a student profile or a TEACHER membership at a live branch. */
const HAS_BRANCH_RECORD: Prisma.UserWhereInput = {
  OR: [
    { studentProfiles: { some: { center: LIVE_BRANCH } } },
    { memberships: { some: { role: "TEACHER", center: LIVE_BRANCH } } },
  ],
};

/** "This email is this person's": their own, or the one on a branch's record of them. */
function emailWhere(email: string): Prisma.UserWhereInput {
  return {
    OR: [
      { AND: [{ email }, HAS_BRANCH_RECORD] },
      { studentProfiles: { some: { email, center: LIVE_BRANCH } } },
      { memberships: { some: { email, role: "TEACHER", center: LIVE_BRANCH } } },
    ],
  };
}

/** The login's own contact, and what it said it joined as. */
export type LinkContact = { email: string | null; signupIntent?: SignupIntent | null };

/** Rules 1–2: a person with no login this email may be. */
function candidateWhere(email: string, contact: LinkContact): Prisma.UserWhereInput {
  return {
    authId: null,
    isPlatformAdmin: false,
    ...emailWhere(email),
    // D-GO3-8: the sign-up answer grants nothing — it only takes a student's record away from a parent.
    ...(contact.signupIntent === "PARENT" ? { studentProfiles: { none: {} } } : {}),
  };
}

/**
 * Rule 0 (UI2, D-UI2-1): whether this email may open this person to a new
 * login — their own always; one on a branch's record only when that branch is
 * the only place that holds anything of theirs.
 */
async function emailMayLink(db: Db, person: { id: string; email: string | null }, email: string): Promise<boolean> {
  if (person.email === email) return true;
  const [profiles, memberships] = await Promise.all([
    db.studentProfile.findMany({ where: { userId: person.id, email, center: LIVE_BRANCH }, select: { centerId: true } }),
    db.membership.findMany({ where: { userId: person.id, email, role: "TEACHER", center: LIVE_BRANCH }, select: { centerId: true } }),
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
 * Who a new login is, by its email (rules 0–4): the person's id. Null: nobody
 * (no match, one the email may not open, or several with none holding it as
 * their own).
 */
export async function findLinkTarget(db: Db, contact: LinkContact): Promise<string | null> {
  const email = normalizeEmail(contact.email);
  if (!email) return null;
  const people = await db.user.findMany({
    where: candidateWhere(email, contact),
    select: { id: true, email: true },
    take: 20,
  });
  if (people.length === 1) return (await emailMayLink(db, people[0], email)) ? people[0].id : null;
  return people.find((person) => person.email === email)?.id ?? null;
}

/**
 * The target read again on the locked person (rule 0): still without a login,
 * and still one this email may open. Null when not.
 */
async function linkablePerson(tx: Prisma.TransactionClient, personId: string, email: string, contact: LinkContact): Promise<User | null> {
  const person = await tx.user.findFirst({ where: { id: personId, ...candidateWhere(email, contact) } });
  return person && (await emailMayLink(tx, person, email)) ? person : null;
}

/**
 * **Where a number typed for an account goes (GO2, D-GO2).** `User.phone` is
 * unique, so:
 * - `free` — nobody else holds it: it goes on `phone`, not confirmed yet;
 * - `waits` — someone holds it unconfirmed (an account, or a person with no
 *   login): it waits on `pendingPhone` until she confirms it, and nothing tells
 *   her someone else typed it;
 * - `takes` — verification is off, the phone questions are on
 *   (SIGNUP_PHONE_AUTOLINK), and only a person with no login holds it: they give
 *   it up (`takeFromRecord`), and their branches keep their own copies. Before
 *   GO3 the sign-up became that person, number included;
 * - `taken` — another account holds it (confirmed, while verification is on);
 *   or verification and the questions are both off and anyone holds it.
 */
export async function phonePlace(
  db: Db,
  phone: string,
  /** The account typing it, or null at sign-up. */
  userId: string | null,
  env: Record<string, string | undefined> = process.env,
): Promise<"free" | "waits" | "takes" | "taken"> {
  const holder = await db.user.findUnique({ where: { phone }, select: { id: true, authId: true, phoneConfirmedAt: true } });
  if (!holder || holder.id === userId) return "free";
  if (!phoneVerificationOn(env)) return !holder.authId && signupPhoneAutoLinkEnabled(env) ? "takes" : "taken";
  return holder.authId && holder.phoneConfirmedAt ? "taken" : "waits";
}

/** A person with no login gives up a number an account now holds (`phonePlace`'s "takes"). */
export async function takeFromRecord(tx: Prisma.TransactionClient, phone: string): Promise<void> {
  await tx.user.updateMany({ where: { phone, authId: null }, data: { phone: null } });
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
  /** GO3 (D-GO3-8): what it joined as — a PARENT stays one, whoever's record it takes. */
  signupIntent?: SignupIntent | null;
  /** GO1 (D-GO1-4): the version agreed to at sign-up, and when. */
  terms?: { version: string; at: Date } | null;
  /** GO1 (D-GO1-6): the student's own "Are you under 15?"; null = not asked. */
  declaredUnder15?: boolean | null;
};

/**
 * Links a new login to the person `findLinkTarget` found, on `tx`. The person
 * keeps their names; the login's email becomes theirs (it is the sign-in) —
 * taken off another person with no login who held it as their global email,
 * never off an account. An Arabic name typed at sign-up fills only a missing
 * pair. The sign-up's "I'm joining as" is not copied: the person already has a
 * branch, so it would route nothing (F4 — onboarding is for an account with
 * none) — except PARENT, which hides the student questions (D-GO3-8). Returns
 * the person, or null when they gained a login, or a record the email may not
 * open, meanwhile (the caller then makes a normal account).
 */
export async function linkLoginToPerson(
  tx: Prisma.TransactionClient,
  login: LinkingLogin,
  personId: string,
  now: Date = new Date(),
  env: Record<string, string | undefined> = process.env,
): Promise<User | null> {
  // UI2 (D-UI2-1): decided again on the locked person — a record another
  // centre added since `findLinkTarget` looked closes the link.
  await lockPerson(tx, personId);
  const email = normalizeEmail(login.email);
  const person = email ? await linkablePerson(tx, personId, email, login) : null;
  if (!email || !person) return null;

  const data: Prisma.UserUpdateManyMutationInput = { authId: login.authId, locale: login.locale };
  if (person.email === email) {
    data.emailVerifiedAt = login.emailConfirmedAt;
  } else {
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
  if (phone && phone !== person.phone) {
    const place = await phonePlace(tx, phone, person.id, env);
    if (phoneVerificationOn(env)) {
      // GO2: the number she typed is the one she is asked to confirm; the one the
      // branch typed stays until she does. Held confirmed elsewhere: not hers.
      if (place === "free" && !person.phone) data.phone = phone;
      else if (place !== "taken") data.pendingPhone = phone;
    } else if (place === "takes" || (place === "free" && (!person.phone || signupPhoneAutoLinkEnabled(env)))) {
      // GO3: the questions go to the number she typed, not to the one a branch
      // wrote. With the questions off, the branch's stays, as before GO3.
      if (place === "takes") await takeFromRecord(tx, phone);
      data.phone = phone;
    }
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
  if (login.signupIntent === "PARENT") data.signupIntent = "PARENT";

  const linked = await tx.user.updateMany({ where: { id: person.id, authId: null }, data });
  if (linked.count !== 1) return null;

  // BUG3 (note 13): what the branch already wrote about their studies is not asked again.
  await fillStudyFromRecords(tx, person.id, await branchRecordsOf(tx, person.id));
  await recordAutoLink(tx, person.id, now);
  return tx.user.findUniqueOrThrow({ where: { id: person.id } });
}

/** Rule 5's record of an automatic link: an audit row at each branch, and the person told. */
async function recordAutoLink(tx: Prisma.TransactionClient, personId: string, now: Date): Promise<void> {
  const centerIds = await linkedBranchIds(tx, personId);
  for (const centerId of centerIds.length > 0 ? centerIds : [null]) {
    await writeAuditRow(tx, {
      centerId,
      actorUserId: personId,
      action: "account.link",
      entityType: "User",
      entityId: personId,
      before: { linked: false },
      after: { linked: true, matchedOn: "email", via: "signup" },
    });
  }
  await linkNotices(tx, personId, centerIds, now);
}

/**
 * Moves a blank account's login (`accountIsBlank`) onto a person who has none —
 * the login, its email, phone and settings, what it agreed to, and its answers
 * to the phone questions. The emptied account row goes when nothing refers to it
 * (the append-only audit log, or KayEdu's notes, would; it then stays as an
 * empty record). False when the account changed meanwhile; nothing is written
 * then.
 */
export async function moveLogin(tx: Prisma.TransactionClient, account: User, person: User): Promise<boolean> {
  const released = await tx.user.updateMany({
    where: { id: account.id, authId: account.authId },
    data: {
      authId: null, email: null, emailVerifiedAt: null, phone: null, phoneConfirmedAt: null, pendingPhone: null,
      phoneShareAskAt: null, alsoStudiesAt: null,
    },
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
      // BUG3 (note 13): except the study details — what this login chose is never overwritten.
      gradeId: account.gradeId ?? person.gradeId,
      educationSystemId: account.educationSystemId ?? person.educationSystemId,
      defaultSubjectId: person.defaultSubjectId ?? account.defaultSubjectId,
      theme: person.theme ?? account.theme,
      // GO3 (D-GO3-8): who is asked "is this you?" goes with the login too.
      signupIntent: person.signupIntent ?? account.signupIntent,
      alsoStudiesAt: account.alsoStudiesAt,
      phoneShareAskAt: account.phoneShareAskAt,
    },
  });
  if (linked.count !== 1) throw new Error("account link raced");
  await tx.phoneAnswer.updateMany({ where: { userId: account.id }, data: { userId: person.id } });

  const [auditRows, notes] = await Promise.all([
    tx.auditLog.count({ where: { actorUserId: account.id } }),
    countAdminNotesOnUser(tx, account.id),
  ]);
  if (auditRows === 0 && notes === 0) await tx.user.delete({ where: { id: account.id } });
  return true;
}

// ── A number belongs to whoever proves it (GO2, D-GO2) ──────────────────────

export type ConfirmPhoneResult =
  /** `linked` is always false since GO3: a confirmed number asks (lib/db/phone-questions.ts), it links nobody. */
  | { ok: true; userId: string; linked: false }
  | { ok: false; error: "nothingToConfirm" | "codeInvalid" | "phoneTaken" };

/**
 * Confirms the number this account is waiting to prove, with the code sent to
 * it. The number then is hers:
 *
 * 1. an account that held it **unconfirmed** loses only its phone, and is told;
 *    so does every other account waiting for it. One that holds it
 *    **confirmed** keeps it, and she is refused;
 * 2. a person with no login who held the number gives it up — every branch keeps
 *    its own copy on its own record;
 * 3. a child whose parent phone it is gets her as a parent
 *    (`linkChildrenOfAccount`);
 * 4. **it links her to no record (GO3, D-GO3-2).** The branches that wrote it on
 *    a record become her questions (`openPhoneQuestions`), and when a branch she
 *    is already linked to has another number, she is asked once whether to send
 *    this one (`phoneShareAskAt`, D-GO3-9).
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

  if (heldBy) await tx.user.update({ where: { id: heldBy.id }, data: { phone: null } });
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

  const elsewhere = await otherNumberOnFile(tx, userId, phone);
  await tx.user.update({
    where: { id: userId },
    data: { phone, phoneConfirmedAt: now, pendingPhone: null, phoneShareAskAt: elsewhere ? now : null },
  });
  await writeAuditRow(tx, {
    centerId: null,
    actorUserId: userId,
    action: "account.phone.confirm",
    entityType: "User",
    entityId: userId,
    before: { confirmed: false },
    after: { confirmed: true, movedFromUserId: heldBy?.id ?? null, stoppedWaiting: waiting.length },
  });
  await linkChildrenOfAccount(tx, { userId, via: "phoneConfirm" }, env);
  return { ok: true, userId, linked: false };
}

/** Whether a branch this student is linked to has another number for them, or none (D-GO3-9) — never one where they are a teacher's private student (ADD7). */
async function otherNumberOnFile(db: Db, userId: string, phone: string): Promise<boolean> {
  const record = await db.studentProfile.findFirst({
    where: { userId, active: true, privateAt: null, center: ACCESSIBLE_CENTER, OR: [{ phone: null }, { phone: { not: phone } }] },
    select: { id: true },
  });
  return record !== null;
}

/**
 * An account that is only a login (GO2): nobody yet (`accountIsSomeone`), and
 * nothing waits on its own row that moving the login would leave behind — a
 * premium period, a code or invitation, a payment, a rating, a year's decision.
 */
export async function accountIsBlank(db: Db, userId: string): Promise<boolean> {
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
 * branch may only link, unlink — or, since UI2, vouch by an email it typed
 * (`emailMayLink`) — when the person is nobody else's. A parent's link **to**
 * the person as a student is not a record of theirs and does not count.
 */
export async function personReachesBeyond(db: Db, userId: string, centerId: string): Promise<boolean> {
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

/**
 * "Linked account: <email/phone>" on a student's or teacher's page — the login's
 * own contact. GO3 (D-GO3-9): its phone only while it is the one this branch
 * already has, so a number the student changed and did not send stays theirs.
 * ADD6 (D-ADD6-3): of a teacher's private student the branch learns that an
 * account is linked, and never its email or phone (`contactHidden`). ADD7 (D-ADD7-15):
 * nor when they were linked while private and the branch wrote a number of its own
 * later (`accountHidden`): a contact it typed does not show it the login's.
 */
export type LinkedAccountSummary =
  | { linked: false }
  | { linked: true; email: string | null; phone: string | null; contactHidden?: true };

export function linkedAccountOf(record: {
  phone: string | null;
  /** Of a student's record; a teacher's has none. */
  privateAt?: Date | null;
  accountHidden?: boolean;
  user: { authId: string | null; email: string | null; phone: string | null };
}): LinkedAccountSummary {
  const { user } = record;
  if (!user.authId) return { linked: false };
  if (record.privateAt || record.accountHidden) return { linked: true, email: null, phone: null, contactHidden: true };
  return { linked: true, email: user.email, phone: user.phone === record.phone ? user.phone : null };
}

export type AccountLinkResult =
  | { ok: true; userId: string }
  | {
      ok: false;
      error:
        | "notFound"
        | "notLinked"
        | "alreadyLinked"
        | "usedElsewhere"
        | "recordElsewhere"
        | "accountNotFound"
        | "accountInUse"
        | "sameAccount"
        | "privateStudent";
    };

/**
 * ADD6 (D-ADD6-3): the person behind a teacher's private student here. Staff do
 * not link an account to them: to do it they would type a contact of the
 * student, and what the app answers would tell them whose it is.
 */
export async function isPrivateStudentHere(db: Db, centerId: string, userId: string): Promise<boolean> {
  return (await db.studentProfile.count({ where: { centerId, userId, privateAt: { not: null } } })) > 0;
}

/**
 * **Unlink** (decision 4): the login leaves the person and becomes a new,
 * blank account of its own (its email, phone, names and language go with it);
 * this branch's record — and every row of history on it — stays where it is,
 * on a person with no login again. Refused when the person is anyone's beyond
 * this branch's record (`personReachesBeyond`): a branch never moves another
 * centre's relation off a login. Audited `account.unlink` (ids only).
 *
 * GO3: the record then stands as anyone's again, but the login just taken off it
 * is not asked "is this you?" about it until the branch writes the number again
 * (`PhoneAnswer` UNLINKED) — else Unlink would undo itself.
 */
export async function unlinkAccount(
  db: PrismaClient,
  params: { centerId: string; actorUserId: string; userId: string; relation: LinkRelation },
): Promise<AccountLinkResult> {
  return db.$transaction(async (tx) => {
    // The family lock first, as a code being accepted takes it (lib/db/parents.ts).
    await lockStudent(tx, params.userId);
    await lockPerson(tx, params.userId);
    const person = await tx.user.findFirst({
      where: { id: params.userId, ...recordHere(params.centerId, params.relation) },
    });
    if (!person) return { ok: false, error: "notFound" } as const;
    if (!person.authId) return { ok: false, error: "notLinked" } as const;
    if (person.id === params.actorUserId) return { ok: false, error: "usedElsewhere" } as const;
    if (await personReachesBeyond(tx, person.id, params.centerId)) return { ok: false, error: "usedElsewhere" } as const;
    // GO3B: whoever could invite leaves with the login — their parents keep this record, and no later one.
    await bindInvitesToRecords(tx, person.id, new Date());
    // ADD6 (D-ADD6-3): behind a teacher's private student no contact stays, so the other two numbers go with the login too.
    const numbers = (await isPrivateStudentHere(tx, params.centerId, person.id)) ? await numbersOfLogin(tx, person.id) : null;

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
        // GO3: who is asked "is this you?" — the login's too.
        signupIntent: null,
        alsoStudiesAt: null,
        phoneShareAskAt: null,
        ...numbers?.taken,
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
        signupIntent: person.signupIntent,
        alsoStudiesAt: person.alsoStudiesAt,
        ...numbers?.kept,
      },
    });
    await tx.phoneAnswer.updateMany({ where: { userId: person.id }, data: { userId: account.id } });
    await closeQuestionsHere(tx, { centerId: params.centerId, recordUserId: person.id, accountUserId: account.id });
    // A number they had sent this branch goes with them.
    await tx.studentNewNumber.deleteMany({ where: { centerId: params.centerId, studentProfile: { userId: person.id } } });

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

/** The records this branch keeps are not asked again of the login it just took off them, as they stand. */
async function closeQuestionsHere(
  tx: Prisma.TransactionClient,
  { centerId, recordUserId, accountUserId }: { centerId: string; recordUserId: string; accountUserId: string },
): Promise<void> {
  const held = { centerId, userId: recordUserId, phone: { not: null } };
  const written = { id: true, phone: true, phoneWrittenAt: true } as const;
  const [profiles, memberships] = await Promise.all([
    tx.studentProfile.findMany({ where: held, select: written }),
    tx.membership.findMany({ where: { ...held, role: "TEACHER" }, select: written }),
  ]);
  const answer = (record: { phone: string | null; phoneWrittenAt: Date | null }) => ({
    userId: accountUserId,
    centerId,
    kind: "UNLINKED" as const,
    phone: record.phone!,
    phoneWrittenAt: record.phoneWrittenAt,
  });
  // ADD7: the login's own number may be one a teacher typed for this very student: that question is closed as well.
  const account = await tx.user.findUnique({ where: { id: accountUserId }, select: { phone: true, pendingPhone: true } });
  const typed = (
    await Promise.all([...new Set([account?.phone, account?.pendingPhone])].flatMap((phone) => (phone ? [privateNumbersWith(tx, phone, { fields: ["phone"], centerId, asking: false }).then((rows) => rows.map((row) => ({ ...row, phone })))] : [])))
  ).flat();
  const theirs = typed.length > 0 ? await tx.studentProfile.findMany({ where: { centerId, userId: recordUserId, id: { in: typed.map((number) => number.studentProfileId) } }, select: { id: true } }) : [];
  await tx.phoneAnswer.createMany({
    data: [
      ...typed
        .filter((number) => theirs.some((record) => record.id === number.studentProfileId))
        .map((number) => ({ ...answer({ phone: number.phone, phoneWrittenAt: number.writtenAt }), studentProfileId: number.studentProfileId })),
      ...profiles.map((record) => ({ ...answer(record), studentProfileId: record.id })),
      ...memberships.map((record) => ({ ...answer(record), membershipId: record.id })),
    ],
  });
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
    if (await isPrivateStudentHere(tx, params.centerId, person.id)) return { ok: false, error: "privateStudent" } as const;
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
    // ADD7 (D-ADD7-15): staff typed this login's own phone or email: there is nothing left to hide of it.
    if (params.relation === "student") await tx.studentProfile.updateMany({ where: { centerId: params.centerId, userId: person.id }, data: { accountHidden: false } });
    // BUG3 (note 13): this branch's record fills the study details the account left empty.
    const record = await tx.studentProfile.findUnique({
      where: { userId_centerId: { userId: person.id, centerId: params.centerId } },
      select: { id: true },
    });
    if (record) await fillStudyFromRecords(tx, person.id, [{ centerId: params.centerId, studentProfileId: record.id }]);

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
