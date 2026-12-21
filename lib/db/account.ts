import type { Prisma, PrismaClient, Role } from "@prisma/client";

// Relative imports on purpose — `npm run check:security` exercises this
// module outside the Next.js runtime (same reasoning as lib/db/payments.ts).
import { ACCESSIBLE_CENTER } from "./platform.ts";
import { writeAuditRow } from "./audit-row.ts";
import { linkChildrenOfAccount } from "./family-auto-link.ts";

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
 * record: that is a new sign-up's (`lib/db/account-link.ts`). AA9 (T8): a new
 * phone does link the account as the parent of a child whose parent phone it
 * is (`lib/db/family-auto-link.ts`), on the same transaction.
 */
export async function updateAccountProfile(
  db: PrismaClient,
  userId: string,
  input: AccountProfileInput,
): Promise<AccountProfileResult> {
  return db.$transaction(async (tx) => {
    const current = await tx.user.findUniqueOrThrow({ where: { id: userId }, select: { phone: true } });
    const phoneChanged = current.phone !== input.phone;
    if (phoneChanged && input.phone) {
      const holder = await tx.user.findUnique({ where: { phone: input.phone }, select: { id: true } });
      if (holder && holder.id !== userId) return { ok: false, fieldErrors: { phone: "phoneInUse" } } as const;
    }
    await tx.user.update({
      where: { id: userId },
      data: {
        firstName: input.firstName,
        lastName: input.lastName,
        firstNameAr: input.firstNameAr,
        lastNameAr: input.lastNameAr,
        phone: input.phone,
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
        before: { set: current.phone !== null },
        after: { set: input.phone !== null },
      });
      // AA9 (T8, D-AA9): the new phone links this account as the parent of
      // every child whose parent phone equals it. A phone removed or changed
      // away ends no link (only explicit, audited revocation does).
      if (input.phone) await linkChildrenOfAccount(tx, { userId, via: "phoneChange" });
    }
    return { ok: true } as const;
  });
}

/**
 * Z13 (D-Z13): whether an account (a person with a login) holds this phone as
 * `User.phone` — sign-up refuses it ("sign in instead"). A phone only a
 * branch's unlinked record holds is not "an account": that is the link.
 */
export async function phoneHeldByAccount(db: Db, phone: string): Promise<boolean> {
  const holder = await db.user.findUnique({ where: { phone }, select: { authId: true } });
  return Boolean(holder?.authId);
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
