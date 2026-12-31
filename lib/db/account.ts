import type { Prisma, PrismaClient, Role, User } from "@prisma/client";

// Relative imports on purpose — `npm run check:security` exercises this
// module outside the Next.js runtime (same reasoning as lib/db/payments.ts).
import { PARENT_TOPICS, TOPIC_SELECT, TOPIC_SINCE, type ParentTopic } from "../notifications/parent-topics.ts";
import { ACCESSIBLE_CENTER } from "./platform.ts";
import { writeAuditRow } from "./audit-row.ts";
import { linkChildrenOfAccount } from "./family-auto-link.ts";
import { phonePlace, takeFromRecord } from "./account-link.ts";
import { accountPhone, phoneVerificationOn } from "../auth/phone-verification.ts";

type Db = PrismaClient | Prisma.TransactionClient;

/**
 * Account settings (F2) — the signed-in person's own `User` row, and only
 * that. Identity-scoped, like `resolveCenterRelations`: every read and write
 * here is keyed on the caller's own `userId`, never on a `centerId`, because
 * the global `User` belongs to no tenant.
 *
 * **Rule 4:** the account never writes a branch's local record. A
 * `Membership`/`StudentProfile` keeps its own name and contact — seeded once,
 * then the branch's to edit — so `updateAccountProfile` touches the `User`
 * row alone, and the page shows each branch's record read-only.
 */

export type AccountProfileInput = {
  firstName: string;
  lastName: string;
  /** Z12 (D-Z12): the Arabic name — required by the form, written beside the English one. */
  firstNameAr: string;
  lastNameAr: string;
  /** Z13: the account's phone (`User.phone`) — already normalized by lib/phone.ts (the zod schema), or null. */
  phone: string | null;
  locale: "ar" | "en";
};

export type AccountProfileResult = { ok: true } | { ok: false; fieldErrors: { phone: "phoneInUse" } };

/**
 * The platform-wide default name, the account's phone and the preferred
 * language. Never `email` (that is a sign-in credential: `lib/auth/account.ts`).
 *
 * Z13 (D-Z13): the phone is `User.phone` — the account's phone, the one a
 * sign-up typed. Unique: a number any other person holds there (an account,
 * or a person a branch created) is refused, and nothing is written. A change
 * is audited `account.phone.change` on the same transaction — whether a
 * phone is set, never the number (D-20). It never links a person to a branch
 * record: a number asks, one centre at a time (`lib/db/phone-questions.ts`),
 * and no centre's own copy changes (D-GO3-9). AA9 (T8): a new
 * phone does link the account as the parent of a child whose parent phone it
 * is (`lib/db/family-auto-link.ts`), on the same transaction.
 *
 * GO2 (D-GO2): while phone verification is on, only a number another account
 * holds **confirmed** is refused. One someone holds unconfirmed waits on
 * `pendingPhone` (`phonePlace`) and looks the same here. Either way the new
 * number is not confirmed, links nothing yet, and the old one is given up.
 */
export async function updateAccountProfile(
  db: PrismaClient,
  userId: string,
  input: AccountProfileInput,
  env: Record<string, string | undefined> = process.env,
): Promise<AccountProfileResult> {
  return db.$transaction(async (tx) => {
    const current = await tx.user.findUniqueOrThrow({
      where: { id: userId },
      select: { phone: true, pendingPhone: true, phoneConfirmedAt: true },
    });
    // The number the form showed: while verification is on, the one waiting.
    const shown = accountPhone(current, env);
    const phoneChanged = shown !== input.phone;
    let waits = false;
    if (phoneChanged && input.phone) {
      const holder = await tx.user.findUnique({ where: { phone: input.phone }, select: { id: true } });
      if (holder && holder.id !== userId) {
        const place = await phonePlace(tx, input.phone, userId, env);
        if (place === "taken") return { ok: false, fieldErrors: { phone: "phoneInUse" } } as const;
        waits = place === "waits";
        // GO3: a person with no login gives it up, as at sign-up.
        if (place === "takes") await takeFromRecord(tx, input.phone);
      }
    }
    const numbers = waits ? { phone: null, pendingPhone: input.phone } : { phone: input.phone, pendingPhone: null };
    await tx.user.update({
      where: { id: userId },
      data: {
        firstName: input.firstName,
        lastName: input.lastName,
        firstNameAr: input.firstNameAr,
        lastNameAr: input.lastNameAr,
        ...(phoneChanged ? numbers : {}),
        locale: input.locale,
      },
    });
    if (phoneChanged) {
      await writeAuditRow(tx, {
        centerId: null,
        actorUserId: userId,
        action: "account.phone.change",
        entityType: "User",
        entityId: userId,
        before: { set: shown !== null },
        after: { set: input.phone !== null },
      });
      // AA9 (T8, D-AA9): the new phone links this account as the parent of
      // every child whose parent phone equals it. A phone removed or changed
      // away ends no link (only explicit, audited revocation does).
      // GO2: an unconfirmed one links nothing yet while verification is on.
      if (input.phone) await linkChildrenOfAccount(tx, { userId, via: "phoneChange" }, env);
    }
    return { ok: true } as const;
  });
}

/**
 * Z13 (D-Z13): whether an account (a person with a login) holds this phone as
 * `User.phone` — sign-up refuses it ("sign in instead"). A phone only a
 * branch's unlinked record holds is not "an account": that is the link.
 * GO2 (D-GO2): while verification is on, only an account that **confirmed** it.
 */
export async function phoneHeldByAccount(
  db: Db,
  phone: string,
  env: Record<string, string | undefined> = process.env,
): Promise<boolean> {
  const holder = await db.user.findUnique({ where: { phone }, select: { authId: true, phoneConfirmedAt: true } });
  if (!holder?.authId) return false;
  return !phoneVerificationOn(env) || holder.phoneConfirmedAt !== null;
}

/**
 * GO2 (D-GO2): the account a phone signs in to, or whose password it resets —
 * while verification is on, and only the one that confirmed it. Null otherwise.
 */
export async function accountByConfirmedPhone(
  db: Db,
  phone: string,
  env: Record<string, string | undefined> = process.env,
): Promise<User | null> {
  if (!phoneVerificationOn(env)) return null;
  return db.user.findFirst({ where: { phone, phoneConfirmedAt: { not: null }, authId: { not: null } } });
}

// ── Whose records are asked about, and who gets a new number (GO3) ──────────

/**
 * "I also study at a center" (D-GO3-8), pressed and confirmed once by an account
 * that is not asked about student records. Own row only. It opens nothing: from
 * then on the account's own confirmed phone is asked about too
 * (`lib/db/phone-questions.ts`), and its children stay linked.
 */
export async function setAlsoStudies(db: Db, userId: string, now: Date = new Date()): Promise<void> {
  await db.user.updateMany({ where: { id: userId, authId: { not: null }, alsoStudiesAt: null }, data: { alsoStudiesAt: now } });
}

/** "Send it to your centers?" is asked once (D-GO3-9): true for the one answer that closed it. */
export async function closeShareAsk(tx: Prisma.TransactionClient, userId: string): Promise<boolean> {
  const { count } = await tx.user.updateMany({ where: { id: userId, phoneShareAskAt: { not: null } }, data: { phoneShareAskAt: null } });
  return count === 1;
}

/** Today as `User.lastUsedOn` stores it: a UTC day. */
export function utcDay(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

/**
 * GO2 (D-GO2): saves that the account was open today — a signed-in visit, at
 * most one write a day, best effort (`getAppIdentity`). Never a failed sign-in
 * or a password-reset request: neither has a session. Only "Forgot password?"
 * by phone reads it.
 */
export async function saveAccountDay(db: Db, user: Pick<User, "id" | "lastUsedOn">, now: Date = new Date()): Promise<void> {
  const today = utcDay(now);
  if (user.lastUsedOn && user.lastUsedOn.getTime() >= today.getTime()) return;
  await db.user.updateMany({ where: { id: user.id }, data: { lastUsedOn: today } });
}

/**
 * The language toggle's write (Y1, D-Y01): the person's own `User.locale`
 * alone, so sign-in lands in the language they last used. Own row only,
 * never audited (it is a preference, not money, a role or attendance).
 * Skips the write when nothing changes.
 */
export async function saveUserLocale(db: Db, userId: string, locale: "ar" | "en"): Promise<void> {
  await db.user.updateMany({ where: { id: userId, NOT: { locale } }, data: { locale } });
}

/**
 * The light/dark toggle's write (AA3, D-AA3-8): the person's own `User.theme`
 * alone. Own row only, never
 * audited, like `saveUserLocale`.
 */
export async function saveUserTheme(db: Db, userId: string, theme: "light" | "dark"): Promise<void> {
  await db.user.updateMany({ where: { id: userId }, data: { theme } });
}

/** One branch's record of this person — read-only on the account page. */
export type RecordOnFile = {
  id: string;
  kind: "membership" | "student";
  role: Role | "STUDENT";
  centerId: string;
  centerName: string;
  centerNameEn: string | null;
  /** The local name, null where it was never seeded (falls back to the User's). */
  firstName: string | null;
  lastName: string | null;
  phone: string | null;
};

/**
 * How each branch has this person on file: their **real** active
 * `Membership` rows and `StudentProfile` rows at accessible branches. Read
 * here rather than off `resolveCenterRelations`, whose Owner and branch-grant
 * widening adds synthetic relations that copy one branch's record onto its
 * siblings — a branch that has no record of this person must not appear to.
 */
export async function recordsOnFile(db: Db, userId: string): Promise<RecordOnFile[]> {
  const accessible = ACCESSIBLE_CENTER;
  const [memberships, profiles] = await Promise.all([
    db.membership.findMany({
      where: { userId, active: true, center: accessible },
      select: {
        id: true,
        role: true,
        firstName: true,
        lastName: true,
        firstNameAr: true,
        lastNameAr: true,
        phone: true,
        center: { select: { id: true, name: true, nameEn: true } },
      },
    }),
    db.studentProfile.findMany({
      where: { userId, active: true, center: accessible },
      select: {
        id: true,
        firstName: true,
        lastName: true,
        firstNameAr: true,
        lastNameAr: true,
        phone: true,
        center: { select: { id: true, name: true, nameEn: true } },
      },
    }),
  ]);

  const rows: RecordOnFile[] = [
    ...memberships.map((row) => ({
      id: row.id,
      kind: "membership" as const,
      role: row.role,
      centerId: row.center.id,
      centerName: row.center.name,
      centerNameEn: row.center.nameEn,
      firstName: row.firstName,
      lastName: row.lastName,
      firstNameAr: row.firstNameAr,
      lastNameAr: row.lastNameAr,
      phone: row.phone,
    })),
    ...profiles.map((row) => ({
      id: row.id,
      kind: "student" as const,
      role: "STUDENT" as const,
      centerId: row.center.id,
      centerName: row.center.name,
      centerNameEn: row.center.nameEn,
      firstName: row.firstName,
      lastName: row.lastName,
      firstNameAr: row.firstNameAr,
      lastNameAr: row.lastNameAr,
      phone: row.phone,
    })),
  ];
  return rows.sort((a, b) => a.centerName.localeCompare(b.centerName));
}

// ── Teacher portal history (U6) ─────────────────────────────────────────────

/**
 * Whether Account settings shows "History shown in my teacher portal" (U6):
 * only for a person with an active TEACHER membership at an accessible
 * branch. The person's own rows only — the same scope `recordsOnFile` reads.
 */
export async function hasTeacherMembership(db: Db, userId: string): Promise<boolean> {
  const count = await db.membership.count({
    where: { userId, role: "TEACHER", active: true, center: ACCESSIBLE_CENTER },
  });
  return count > 0;
}

// ── Default subject (AA4, T35) ──────────────────────────────────────────────

/**
 * Who has a "My subject": an account that signed up as a teacher, or holds an
 * active TEACHER membership anywhere — a branch or a workspace of their own.
 */
export async function hasDefaultSubject(
  db: Db,
  user: { id: string; signupIntent: "STUDENT" | "PARENT" | "TEACHER" | null },
): Promise<boolean> {
  if (user.signupIntent === "TEACHER") return true;
  return (await db.membership.count({ where: { userId: user.id, role: "TEACHER", active: true } })) > 0;
}

/**
 * Sets (or clears) the person's own `User.defaultSubjectId`. A subject the
 * platform deactivated can be kept but not newly chosen (R8). A preference: it
 * writes that one column, is not audited, and decides nothing.
 */
export async function setDefaultSubject(
  db: Db,
  userId: string,
  subjectId: string | null,
): Promise<{ ok: true } | { ok: false; error: "notFound" }> {
  const user = await db.user.findUnique({ where: { id: userId }, select: { defaultSubjectId: true } });
  if (!user) return { ok: false, error: "notFound" };
  if (subjectId === user.defaultSubjectId) return { ok: true };
  if (subjectId !== null) {
    const subject = await db.catalogSubject.findFirst({ where: { id: subjectId, active: true }, select: { id: true } });
    if (!subject) return { ok: false, error: "notFound" };
  }
  await db.user.update({ where: { id: userId }, data: { defaultSubjectId: subjectId } });
  return { ok: true };
}

/**
 * The four switches of Account → Family (ADD2, D-ADD2-3): what this person is
 * told about their children. Their own row only, never audited (a preference),
 * and it opens nothing. A switch that was already on keeps its moment; one
 * switched on now starts now, so nothing from while it was off is told.
 */
export async function setParentTopics(db: Db, userId: string, on: Record<ParentTopic, boolean>, now: Date = new Date()): Promise<void> {
  const row = await db.user.findUniqueOrThrow({ where: { id: userId }, select: TOPIC_SELECT });
  await db.user.update({
    where: { id: userId },
    data: Object.fromEntries(PARENT_TOPICS.map((topic) => [TOPIC_SINCE[topic], on[topic] ? (row[TOPIC_SINCE[topic]] ?? now) : null])),
  });
}

export type TeacherHistoryResult = { ok: true } | { ok: false; error: "forbidden" };

/**
 * Sets the caller's own teacher-portal history preference (U6):
 * `User.teacherHistoryDays`, 0 = all history. Refused for a person with no
 * teacher membership. It writes that one column and nothing else — it never
 * widens or narrows any branch's window (lib/db/visibility.ts).
 */
export async function setTeacherHistoryDays(
  db: PrismaClient,
  userId: string,
  teacherHistoryDays: number,
): Promise<TeacherHistoryResult> {
  if (!(await hasTeacherMembership(db, userId))) return { ok: false, error: "forbidden" };
  await db.user.update({ where: { id: userId }, data: { teacherHistoryDays } });
  return { ok: true };
}
