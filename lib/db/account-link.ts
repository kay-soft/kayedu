import type { Prisma, PrismaClient, User } from "@prisma/client";

// Relative imports on purpose — `lib/auth/identity-link.ts` runs this at
// sign-up, and `npm run check:security` exercises both outside the Next.js
// runtime (the lib/money.ts reasoning).
import { normalizeEmail } from "../identity.ts";
import { normalizePhone } from "../phone.ts";
import { countAdminNotesOnUser } from "./admin-notes.ts";
import { writeAuditRow } from "./audit-row.ts";
import { BRANCH_ONLY } from "./center-kind.ts";
import { dedupeKeys } from "../notifications/kinds.ts";
import { notify, type NotificationInput } from "./notifications.ts";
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
 * 1. **Phone first.** The sign-up's phone (lib/phone.ts) against `User.phone`
 *    and the phone on the person's TEACHER membership or student profile at
 *    any live branch. Never `parentPhone` (parents link by one-time codes, F3),
 *    never a staff membership (staff join by invitation only), never a PERSONAL
 *    workspace's profile (a workspace links by invitation or share code,
 *    D-W39/D-W43).
 * 2. **Then email**, by the same rule — `User.email` or the branch records'
 *    email — only when the phone matched nobody.
 * 3. **One person** among the matches: linked. **Several**: the one whose
 *    `User.phone` (or `User.email`) is exactly it; if none, nobody — a normal
 *    new account, no message naming anyone, and no fall-through to email.
 * 4. **Never a relink.** Only a person with no login is a candidate: a phone or
 *    email never moves a person who already has one.
 * 5. The link is one transaction: `authId` (and the login's email) set on the
 *    person, their phone kept; audited `account.link` at each branch that holds
 *    their record (ids and the matched field only, never the value); the person
 *    told "Your account is linked to <branch>'s record", and each branch's
 *    OWNERs and MANAGERs "<name> signed up and was linked to their record".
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

function contactWhere(field: LinkMatchField, value: string): Prisma.UserWhereInput {
  const own: Prisma.UserWhereInput = field === "phone" ? { phone: value } : { email: value };
  const local = field === "phone" ? { phone: value } : { email: value };
  return {
    OR: [
      { AND: [own, HAS_BRANCH_RECORD] },
      { studentProfiles: { some: { ...local, center: LIVE_BRANCH } } },
      { memberships: { some: { ...local, role: "TEACHER", center: LIVE_BRANCH } } },
    ],
  };
}

/** Decision 2's candidates: people with no login whose contact equals `value`. */
async function unlinkedPeopleBy(db: Db, field: LinkMatchField, value: string) {
  return db.user.findMany({
    where: { authId: null, isPlatformAdmin: false, ...contactWhere(field, value) },
    select: { id: true, phone: true, email: true },
    take: 20,
  });
}

/**
 * Who a new login is — by phone, then email (rules 1–4). Null: nobody (no
 * match, or several with none holding the contact as their own).
 */
export async function findLinkTarget(
  db: Db,
  contact: { phone: string | null; email: string | null },
): Promise<LinkTarget | null> {
  const values: Record<LinkMatchField, string | null> = {
    phone: normalizePhone(contact.phone),
    email: normalizeEmail(contact.email),
  };
  for (const field of ["phone", "email"] as const) {
    const value = values[field];
    if (!value) continue;
    const people = await unlinkedPeopleBy(db, field, value);
    if (people.length === 0) continue;
    if (people.length === 1) return { userId: people[0].id, matchedOn: field };
    const own = people.find((person) => person[field] === value);
    // Ambiguous: nobody, and no fall-through to the email (rule 3).
    return own ? { userId: own.id, matchedOn: field } : null;
  }
  return null;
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
 * The people a branch's link notice goes to: its active MANAGERs (their own
 * membership there or a branch grant to it) and its organization's active
 * OWNERs — never the linked person themselves.
 */
async function branchLeadIds(db: Db, centerId: string, exceptUserId: string): Promise<string[]> {
  const center = await db.center.findUnique({ where: { id: centerId }, select: { organizationId: true } });
  if (!center) return [];
  const live = { active: true, removedAt: null };
  const rows = await db.membership.findMany({
    where: {
      ...live,
      userId: { not: exceptUserId },
      OR: [
        { role: "OWNER", center: { organizationId: center.organizationId, deletedAt: null } },
        { role: "MANAGER", centerId },
        { role: "MANAGER", branchGrants: { some: { centerId } } },
      ],
    },
    select: { userId: true },
  });
  return [...new Set(rows.map((row) => row.userId))];
}

/** The two notices of a link (decision 2) — ids only; the names are read at render. */
async function linkNotices(
  tx: Prisma.TransactionClient,
  userId: string,
  centerIds: readonly string[],
  at: Date,
  options: { tellBranch: boolean },
): Promise<void> {
  const inputs: NotificationInput[] = [];
  for (const centerId of centerIds) {
    inputs.push({
      userId,
      kind: "ACCOUNT_LINKED",
      centerId,
      payload: {},
      dedupeKey: dedupeKeys.accountLinked(centerId, at),
    });
    if (!options.tellBranch) continue;
    for (const leadId of await branchLeadIds(tx, centerId, userId)) {
      inputs.push({
        userId: leadId,
        kind: "ACCOUNT_LINKED_BRANCH",
        centerId,
        payload: { userId },
        dedupeKey: dedupeKeys.accountLinkedBranch(userId, at),
      });
    }
  }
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
};

/**
 * Links a new login to `target` (decision 2), on `tx`. The person keeps their
 * names and phone; the login's email becomes theirs (it is the sign-in) — taken
 * off another person with no login who held it as their global email, never off
 * an account. An Arabic name typed at sign-up fills only a missing pair. The
 * sign-up's "I'm joining as" is not copied: the person already has a branch,
 * so it would route nothing (F4 — onboarding is for an account with none).
 * Returns the person, or null when the target gained a login meanwhile (the
 * caller then makes a normal account).
 */
export async function linkLoginToPerson(
  tx: Prisma.TransactionClient,
  login: LinkingLogin,
  target: LinkTarget,
  now: Date = new Date(),
): Promise<User | null> {
  const person = await tx.user.findUnique({ where: { id: target.userId } });
  if (!person || person.authId) return null;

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
  if (!person.phone && phone) {
    const taken = await tx.user.findUnique({ where: { phone }, select: { id: true } });
    if (!taken) data.phone = phone;
  }
  if (!person.firstNameAr && !person.lastNameAr && login.firstNameAr && login.lastNameAr) {
    data.firstNameAr = login.firstNameAr;
    data.lastNameAr = login.lastNameAr;
  }

  const linked = await tx.user.updateMany({ where: { id: person.id, authId: null }, data });
  if (linked.count !== 1) return null;

  const centerIds = await linkedBranchIds(tx, person.id);
  for (const centerId of centerIds.length > 0 ? centerIds : [null]) {
    await writeAuditRow(tx, {
      centerId,
      actorUserId: person.id,
      action: "account.link",
      entityType: "User",
      entityId: person.id,
      before: { linked: false },
      after: { linked: true, matchedOn: target.matchedOn, via: "signup" },
    });
  }
  await linkNotices(tx, person.id, centerIds, now, { tellBranch: true });
  return tx.user.findUniqueOrThrow({ where: { id: person.id } });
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
 * record at another centre (a workspace included), a staff role here, a family
 * or assistant link, or KayEdu's admin role. Unlinking moves the login off the
 * whole person, so a branch may only do it when the person is nobody else's.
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
        },
      },
    },
  });
  if (!user) return true;
  if (user.isPlatformAdmin || user.bannedAt || user.personalOrganization) return true;
  return Object.values(user._count).some((count) => count > 0);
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
      error: "notFound" | "notLinked" | "alreadyLinked" | "usedElsewhere" | "accountNotFound" | "accountInUse" | "sameAccount";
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
        defaultExperienceKey: null,
        sessionCutoffAt: null,
        sessionCutoffKeepId: null,
        mustChangePassword: false,
      },
    });
    if (detached.count !== 1) return { ok: false, error: "notLinked" } as const;

    const account = await tx.user.create({
      data: {
        authId: person.authId,
        email: person.email,
        emailVerifiedAt: person.emailVerifiedAt,
        phone: person.phone,
        firstName: person.firstName,
        lastName: person.lastName,
        firstNameAr: person.firstNameAr,
        lastNameAr: person.lastNameAr,
        locale: person.locale,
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
    where: { authId: { not: null }, ...(lookup.kind === "phone" ? { phone: lookup.value } : { email: lookup.value }) },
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
    const person = await tx.user.findFirst({
      where: { id: params.userId, ...recordHere(params.centerId, params.relation) },
    });
    if (!person) return { ok: false, error: "notFound" } as const;
    if (person.authId) return { ok: false, error: "alreadyLinked" } as const;

    const account = await accountByLookup(tx, params.lookup);
    if (!account || !account.authId) return { ok: false, error: "accountNotFound" } as const;
    if (account.id === person.id) return { ok: false, error: "sameAccount" } as const;
    if (await accountIsSomeone(tx, account.id)) return { ok: false, error: "accountInUse" } as const;

    const released = await tx.user.updateMany({
      where: { id: account.id, authId: account.authId },
      data: { authId: null, email: null, emailVerifiedAt: null, phone: null },
    });
    if (released.count !== 1) return { ok: false, error: "accountNotFound" } as const;

    const linked = await tx.user.updateMany({
      where: { id: person.id, authId: null },
      data: {
        authId: account.authId,
        ...(account.email ? { email: account.email, emailVerifiedAt: account.emailVerifiedAt } : {}),
        ...(account.phone ? { phone: account.phone } : {}),
        locale: account.locale,
      },
    });
    if (linked.count !== 1) throw new Error("account link raced");

    // The emptied account row goes when nothing refers to it (the append-only
    // audit log, or KayEdu's notes, would; it then stays as an empty record).
    const [auditRows, notes] = await Promise.all([
      tx.auditLog.count({ where: { actorUserId: account.id } }),
      countAdminNotesOnUser(tx, account.id),
    ]);
    if (auditRows === 0 && notes === 0) await tx.user.delete({ where: { id: account.id } });

    await writeAuditRow(tx, {
      centerId: params.centerId,
      actorUserId: params.actorUserId,
      action: "account.link",
      entityType: "User",
      entityId: person.id,
      before: { linked: false },
      after: { linked: true, matchedOn: params.lookup.kind, via: "staff" },
    });
    await linkNotices(tx, person.id, [params.centerId], now, { tellBranch: false });
    return { ok: true, userId: person.id } as const;
  }, WRITE_TRANSACTION_OPTIONS);
}
