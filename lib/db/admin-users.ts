import type { Prisma, PrismaClient, Role } from "@prisma/client";

// Relative imports only: `npm run check:admin` and `check:security` run these
// readers and writers outside Next, against the real database.
import {
  BAN_FILTERS,
  BAN_REASON_MAX,
  PREMIUM_FILTERS,
  USER_KINDS,
  type BanFilter,
  type PremiumFilter,
  type UserKind,
} from "../admin-user-filters.ts";
import { endEverySession } from "../auth/session-cutoff.ts";
import { generateTemporaryPassword } from "../auth/temporary-password.ts";
import { PREMIUM_ENDING_SOON_DAYS, premiumNowWhere, premiumScheduledWhere } from "../auth/premium.ts";
import { LIMITS, type LimitKey } from "../limits.ts";
import { DEFAULT_TIMEZONE, addDays, dateKey, dayMarker, zonedDateTimeToUtc } from "../scheduling.ts";
import { arabicName, displayName, englishName } from "../person-name.ts";
import { accountSearchWhere, parseSearch, rankPeople } from "../search.ts";
import { setAccountGrade, type AccountGradeResult } from "./account-study.ts";
import { writeAuditRow } from "./audit-row.ts";
import { isPlatformAdminUser } from "./catalog-admin.ts";
import { PLATFORM_CENTER } from "./platform.ts";
import { runInTransaction } from "./session-lifecycle.ts";
import { dedupeKeys } from "../notifications/kinds.ts";
import { notify } from "./notifications.ts";
import { clearCodeWaits } from "./phone-code-gate.ts";
import { lockPhone } from "./phone-release.ts";
import { SEARCH_ORDER_CAP, inIdOrder } from "./people-search.ts";

/**
 * **The platform admin's accounts console (Y19, D-Y19)** — Users, one user's
 * page, Owners, the abuse watch, and the account-support writers: ban, unban,
 * sign out everywhere, a temporary password, releasing a phone (GO2), letting
 * someone ask for a phone code again (FIX2), and
 * editing the platform name, contact phone, language and account grade.
 *
 * Every function starts by loading the acting user fresh and refusing
 * `forbidden` unless they are a platform admin — whatever the caller checked
 * first (the `lib/db/premium.ts` shape): a centre owner, a teacher or anyone
 * else calling it directly gets nothing, not even whether an account exists.
 * The Server Actions also run `requirePlatformAdmin()`.
 *
 * These reads are deliberately **not** `centerId`-scoped: a platform admin
 * spans every tenant by design (spec §3, as the platform KPIs). Nothing here
 * reads an assessment answer, a correct option or a score (rule 11), and no
 * money. Every write is one transaction with its `AuditLog` row — centre-less,
 * ids, enums, dates and changed field *names* only (D-20): a ban's reason
 * lives on `User.bannedReason`, never in the row.
 */

type Db = PrismaClient | Prisma.TransactionClient;

export const ADMIN_USERS_PAGE_SIZE = 50;
/** How far back the abuse watch counts. */
export const WATCH_DAYS = 7;
/** How many accounts the watch ranks. */
export const WATCH_LIMIT = 50;
export const ADMIN_USER_AUDIT_ACTIONS = {
  ban: "platform.user.ban",
  unban: "platform.user.unban",
  update: "platform.user.update",
  signOut: "platform.user.signOut",
  temporaryPassword: "platform.user.temporaryPassword",
  // GO2 (D-GO2).
  phoneRelease: "platform.user.phone.release",
  // FIX2 (D-FIX2-7).
  codesClear: "platform.user.codes.clear",
} as const;

export { BAN_FILTERS, BAN_REASON_MAX, PREMIUM_FILTERS, USER_KINDS };
export type { BanFilter, PremiumFilter, UserKind };

export type AdminUserFilters = {
  query: string;
  kind: UserKind | null;
  banned: BanFilter | null;
  premium: PremiumFilter | null;
  /** "YYYY-MM-DD", a Cairo day, inclusive. */
  createdFrom: string | null;
  createdTo: string | null;
};

const STAFF_ROLES: Role[] = ["OWNER", "MANAGER", "RECEPTIONIST", "ACCOUNTANT"];
const LIVE_STAFF = { role: { in: STAFF_ROLES }, active: true, removedAt: null } satisfies Prisma.MembershipWhereInput;
const LIVE_TEACHER = { role: "TEACHER", active: true } satisfies Prisma.MembershipWhereInput;
const LIVE_CHILD_LINK = { status: "ACTIVE" } satisfies Prisma.FamilyLinkWhereInput;

/** Cairo midnight starting `day`. */
function cairoDayStart(day: string): Date {
  return zonedDateTimeToUtc(day, 0, DEFAULT_TIMEZONE);
}

const ORDER_SELECT = {
  id: true,
  firstName: true,
  lastName: true,
  firstNameAr: true,
  lastNameAr: true,
  email: true,
  phone: true,
  contactPhone: true,
  memberships: { select: { phone: true } },
  studentProfiles: { select: { studentCode: true, phone: true } },
} satisfies Prisma.UserSelect;

/**
 * AA14 (U1): the ids of the accounts a query finds, in the one search's order
 * (`lib/search.ts`) — the accounts' own names, email and phones, each branch
 * record's phone, and the student codes.
 */
async function rankedAccountIds(db: Db, query: string, where: Prisma.UserWhereInput, locale: string): Promise<string[]> {
  const rows = await db.user.findMany({
    where,
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: SEARCH_ORDER_CAP,
    select: ORDER_SELECT,
  });
  return rankPeople(
    query,
    rows,
    (row) => ({
      person: {
        names: [englishName(row), arabicName(row)],
        codes: row.studentProfiles.map((profile) => profile.studentCode),
        phones: [
          row.phone,
          row.contactPhone,
          ...row.memberships.map((membership) => membership.phone),
          ...row.studentProfiles.map((profile) => profile.phone),
        ],
        email: row.email,
      },
      name: displayName(row, locale),
    }),
    locale,
  ).map((row) => row.id);
}

function kindWhere(kind: UserKind): Prisma.UserWhereInput {
  switch (kind) {
    case "staff":
      return { memberships: { some: LIVE_STAFF } };
    case "teacher":
      return { memberships: { some: LIVE_TEACHER } };
    case "student":
      return { studentProfiles: { some: {} } };
    case "parent":
      return { familyLinksAsParent: { some: LIVE_CHILD_LINK } };
    case "admin":
      return { isPlatformAdmin: true };
    case "none":
      return {
        isPlatformAdmin: false,
        memberships: { none: { OR: [LIVE_STAFF, LIVE_TEACHER] } },
        studentProfiles: { none: {} },
        familyLinksAsParent: { none: LIVE_CHILD_LINK },
      };
  }
}

function premiumWhere(filter: PremiumFilter, now: Date): Prisma.UserWhereInput {
  switch (filter) {
    case "active":
      return premiumNowWhere(now);
    case "scheduled":
      return premiumScheduledWhere(now);
    case "endingSoon":
      // Premium now and ending within the card's own "ending soon" window (one constant).
      return {
        ...premiumNowWhere(now),
        premiumUntil: { gt: now, lte: new Date(now.getTime() + (PREMIUM_ENDING_SOON_DAYS + 1) * 86_400_000) },
      };
    case "expired":
      return { premiumUntil: { lte: now } };
    case "never":
      return { premiumUntil: null };
  }
}

/** The list's `where` — search and every filter, ANDed. */
export function adminUserListWhere(filters: AdminUserFilters, now: Date): Prisma.UserWhereInput {
  const parts: Prisma.UserWhereInput[] = [];
  const search = accountSearchWhere(filters.query);
  if (search) parts.push(search);
  if (filters.kind) parts.push(kindWhere(filters.kind));
  if (filters.banned) parts.push({ bannedAt: filters.banned === "banned" ? { not: null } : null });
  if (filters.premium) parts.push(premiumWhere(filters.premium, now));
  if (filters.createdFrom) parts.push({ createdAt: { gte: cairoDayStart(filters.createdFrom) } });
  if (filters.createdTo) parts.push({ createdAt: { lt: cairoDayStart(dateKey(addDays(dayMarker(filters.createdTo), 1))) } });
  return parts.length > 0 ? { AND: parts } : {};
}

const LIST_SELECT = {
  id: true,
  firstName: true,
  lastName: true,
  firstNameAr: true,
  lastNameAr: true,
  email: true,
  phone: true,
  contactPhone: true,
  createdAt: true,
  isPlatformAdmin: true,
  premiumFrom: true,
  premiumUntil: true,
  bannedAt: true,
  memberships: { where: { OR: [LIVE_STAFF, LIVE_TEACHER] }, select: { role: true } },
  _count: { select: { studentProfiles: true, familyLinksAsParent: { where: LIVE_CHILD_LINK } } },
} satisfies Prisma.UserSelect;

export type AdminUserRow = {
  id: string;
  firstName: string;
  lastName: string;
  /** Z12 (D-Z12): the Arabic name pair (null when none yet). */
  firstNameAr: string | null;
  lastNameAr: string | null;
  email: string | null;
  phone: string | null;
  contactPhone: string | null;
  createdAt: Date;
  premiumFrom: Date | null;
  premiumUntil: Date | null;
  bannedAt: Date | null;
  kinds: UserKind[];
};

function kindsOf(row: Prisma.UserGetPayload<{ select: typeof LIST_SELECT }>): UserKind[] {
  const kinds: UserKind[] = [];
  if (row.isPlatformAdmin) kinds.push("admin");
  if (row.memberships.some((membership) => membership.role !== "TEACHER")) kinds.push("staff");
  if (row.memberships.some((membership) => membership.role === "TEACHER")) kinds.push("teacher");
  if (row._count.studentProfiles > 0) kinds.push("student");
  if (row._count.familyLinksAsParent > 0) kinds.push("parent");
  if (kinds.length === 0) kinds.push("none");
  return kinds;
}

function toRow(row: Prisma.UserGetPayload<{ select: typeof LIST_SELECT }>): AdminUserRow {
  return {
    id: row.id,
    firstName: row.firstName,
    lastName: row.lastName,
    firstNameAr: row.firstNameAr,
    lastNameAr: row.lastNameAr,
    email: row.email,
    phone: row.phone,
    contactPhone: row.contactPhone,
    createdAt: row.createdAt,
    premiumFrom: row.premiumFrom,
    premiumUntil: row.premiumUntil,
    bannedAt: row.bannedAt,
    kinds: kindsOf(row),
  };
}

type Forbidden = { ok: false; error: "forbidden" };

/** Every account, 50 a page — newest first, or in the search's order (AA14) when something is typed. Platform admin only. */
export async function listAdminUsers(
  db: Db,
  input: { actorUserId: string | null | undefined; filters: AdminUserFilters; page: number; now?: Date; locale?: string },
): Promise<{ ok: true; rows: AdminUserRow[]; total: number } | Forbidden> {
  if (!(await isPlatformAdminUser(db, input.actorUserId))) return { ok: false, error: "forbidden" };
  const where = adminUserListWhere(input.filters, input.now ?? new Date());
  const page = Math.max(1, Math.floor(input.page));
  if (parseSearch(input.filters.query).kind !== "empty") {
    const [ranked, matched] = await Promise.all([
      rankedAccountIds(db, input.filters.query, where, input.locale ?? "en"),
      db.user.count({ where }),
    ]);
    const ids = ranked.slice((page - 1) * ADMIN_USERS_PAGE_SIZE, page * ADMIN_USERS_PAGE_SIZE);
    const found = await db.user.findMany({ where: { id: { in: ids } }, select: LIST_SELECT });
    return { ok: true, rows: inIdOrder(ids, found).map(toRow), total: matched };
  }
  const [rows, total] = await Promise.all([
    db.user.findMany({
      where,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: ADMIN_USERS_PAGE_SIZE,
      skip: (page - 1) * ADMIN_USERS_PAGE_SIZE,
      select: LIST_SELECT,
    }),
    db.user.count({ where }),
  ]);
  return { ok: true, rows: rows.map(toRow), total };
}

/** The type-ahead under the Users search box: at most 8 matches. Platform admin only. */
export async function searchAdminUsers(
  db: Db,
  input: { actorUserId: string | null | undefined; query: string; locale?: string },
): Promise<{ ok: true; rows: AdminUserRow[] } | Forbidden> {
  if (!(await isPlatformAdminUser(db, input.actorUserId))) return { ok: false, error: "forbidden" };
  const where = accountSearchWhere(input.query);
  if (!where) return { ok: true, rows: [] };
  const ids = (await rankedAccountIds(db, input.query, where, input.locale ?? "en")).slice(0, 8);
  const rows = await db.user.findMany({ where: { id: { in: ids } }, select: LIST_SELECT });
  return { ok: true, rows: inIdOrder(ids, rows).map(toRow) };
}

// ── One account ───────────────────────────────────────────────────────────

const CENTER_NAME_SELECT = {
  id: true,
  name: true,
  nameEn: true,
  kind: true,
  deletedAt: true,
  organization: { select: { id: true, name: true, nameEn: true } },
} satisfies Prisma.CenterSelect;

const DETAIL_SELECT = {
  id: true,
  authId: true,
  firstName: true,
  lastName: true,
  firstNameAr: true,
  lastNameAr: true,
  email: true,
  phone: true,
  // GO2 (D-GO2): confirmed or not, and the numbers released from this account — never which.
  phoneConfirmedAt: true,
  pendingPhone: true,
  phoneReleases: { orderBy: { releasedAt: "desc" }, take: 5, select: { id: true, reason: true, releasedAt: true } },
  contactPhone: true,
  createdAt: true,
  locale: true,
  isPlatformAdmin: true,
  premiumFrom: true,
  premiumUntil: true,
  bannedAt: true,
  bannedReason: true,
  bannedBy: true,
  mustChangePassword: true,
  gradeId: true,
  grade: { select: { id: true, nameAr: true, nameEn: true } },
  educationSystemId: true,
  educationSystem: { select: { id: true, nameAr: true, nameEn: true } },
  memberships: {
    where: { removedAt: null },
    orderBy: { createdAt: "asc" },
    select: { id: true, role: true, active: true, center: { select: CENTER_NAME_SELECT } },
  },
  studentProfiles: {
    orderBy: { createdAt: "asc" },
    select: { id: true, studentCode: true, active: true, center: { select: CENTER_NAME_SELECT } },
  },
  familyLinksAsParent: {
    where: LIVE_CHILD_LINK,
    orderBy: { createdAt: "asc" },
    select: { id: true, studentUser: { select: { id: true, firstName: true, lastName: true, firstNameAr: true, lastNameAr: true } } },
  },
  assistantsAsTeacher: {
    where: { revokedAt: null },
    orderBy: { createdAt: "asc" },
    select: { id: true, assistant: { select: { id: true, firstName: true, lastName: true, firstNameAr: true, lastNameAr: true } } },
  },
  assistantLinks: {
    where: { revokedAt: null },
    orderBy: { createdAt: "asc" },
    select: { id: true, teacher: { select: { id: true, firstName: true, lastName: true, firstNameAr: true, lastNameAr: true } } },
  },
} satisfies Prisma.UserSelect;

export type AdminUserDetail = Prisma.UserGetPayload<{ select: typeof DETAIL_SELECT }> & {
  bannedByName: { firstName: string; lastName: string } | null;
  audit: AdminUserAuditRow[];
};

export type AdminUserAuditRow = {
  id: string;
  action: string;
  entityType: string;
  entityId: string;
  before: Prisma.JsonValue | null;
  after: Prisma.JsonValue | null;
  createdAt: Date;
  actor: { id: string; firstName: string; lastName: string } | null;
};

/** The audit rows about one account the user page lists: platform actions and session cut-offs. */
export const USER_PAGE_AUDIT_LIMIT = 20;

/** One account, everything the user page shows. Platform admin only; `account: null` for an unknown id. */
export async function adminUserDetail(
  db: Db,
  input: { actorUserId: string | null | undefined; userId: string },
): Promise<{ ok: true; account: AdminUserDetail | null } | Forbidden> {
  if (!(await isPlatformAdminUser(db, input.actorUserId))) return { ok: false, error: "forbidden" };
  const row = await db.user.findUnique({ where: { id: input.userId }, select: DETAIL_SELECT });
  if (!row) return { ok: true, account: null };
  const [bannedByName, audit] = await Promise.all([
    row.bannedBy ? db.user.findUnique({ where: { id: row.bannedBy }, select: { firstName: true, lastName: true, firstNameAr: true, lastNameAr: true } }) : null,
    db.auditLog.findMany({
      where: {
        entityType: "User",
        entityId: row.id,
        OR: [{ action: { startsWith: "platform." } }, { action: "user.sessions.cutoff" }],
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: USER_PAGE_AUDIT_LIMIT,
      select: { id: true, action: true, entityType: true, entityId: true, before: true, after: true, createdAt: true, actor: { select: { id: true, firstName: true, lastName: true, firstNameAr: true, lastNameAr: true } } },
    }),
  ]);
  return { ok: true, account: { ...row, bannedByName, audit } };
}

// ── Owners ────────────────────────────────────────────────────────────────

export type OwnerRow = {
  userId: string;
  firstName: string;
  lastName: string;
  /** Z12 (D-Z12): the Arabic name pair (null when none yet). */
  firstNameAr: string | null;
  lastNameAr: string | null;
  email: string | null;
  bannedAt: Date | null;
  organizations: {
    id: string;
    name: string;
    nameEn: string | null;
    branches: { id: string; name: string; nameEn: string | null; lifecycleState: string }[];
  }[];
};

/**
 * Every active OWNER (their own membership row) with their organization and
 * all of its live branches — what the Owner reaches through the read-time
 * widening. PERSONAL workspaces stay out (`PLATFORM_CENTER` spreads
 * `BRANCH_ONLY`, rule 13), and so do deleted branches. Platform admin only.
 */
export async function platformOwnerList(
  db: Db,
  input: { actorUserId: string | null | undefined },
): Promise<{ ok: true; owners: OwnerRow[] } | Forbidden> {
  if (!(await isPlatformAdminUser(db, input.actorUserId))) return { ok: false, error: "forbidden" };
  const memberships = await db.membership.findMany({
    where: { role: "OWNER", active: true, removedAt: null, center: PLATFORM_CENTER },
    orderBy: [{ user: { firstName: "asc" } }, { user: { lastName: "asc" } }, { id: "asc" }],
    select: {
      user: { select: { id: true, firstName: true, lastName: true, firstNameAr: true, lastNameAr: true, email: true, bannedAt: true } },
      center: {
        select: {
          organization: {
            select: {
              id: true,
              name: true,
              nameEn: true,
              centers: {
                where: PLATFORM_CENTER,
                orderBy: [{ createdAt: "asc" }, { id: "asc" }],
                select: { id: true, name: true, nameEn: true, lifecycleState: true },
              },
            },
          },
        },
      },
    },
  });
  const byUser = new Map<string, OwnerRow>();
  for (const membership of memberships) {
    const { user } = membership;
    const owner =
      byUser.get(user.id) ??
      ({ userId: user.id, firstName: user.firstName, lastName: user.lastName, firstNameAr: user.firstNameAr, lastNameAr: user.lastNameAr, email: user.email, bannedAt: user.bannedAt, organizations: [] } satisfies OwnerRow);
    byUser.set(user.id, owner);
    const organization = membership.center.organization;
    if (!owner.organizations.some((existing) => existing.id === organization.id)) {
      owner.organizations.push({ id: organization.id, name: organization.name, nameEn: organization.nameEn, branches: organization.centers });
    }
  }
  return { ok: true, owners: [...byUser.values()] };
}

// ── Abuse watch ───────────────────────────────────────────────────────────

export type WatchCounts = {
  reservationsMade: number;
  reservationsCancelled: number;
  reservationsRejected: number;
  bookingsMade: number;
  bookingsCancelled: number;
  bookingsRejected: number;
  teachRequests: number;
  /** Self-service and teach-here attempts counted by the rate limiter in its current window. */
  rateLimited: number;
};

export type WatchRow = WatchCounts & {
  userId: string;
  firstName: string;
  lastName: string;
  /** Z12 (D-Z12): the Arabic name pair (null when none yet). */
  firstNameAr: string | null;
  lastNameAr: string | null;
  email: string | null;
  bannedAt: Date | null;
  isPlatformAdmin: boolean;
  total: number;
};

const EMPTY_COUNTS: WatchCounts = {
  reservationsMade: 0,
  reservationsCancelled: 0,
  reservationsRejected: 0,
  bookingsMade: 0,
  bookingsCancelled: 0,
  bookingsRejected: 0,
  teachRequests: 0,
  rateLimited: 0,
};

/**
 * The limits shown beside the watch (D-18's caps and the self-service and
 * teach-here windows). Z11 (D-Z11 item 4): keys of the one registry
 * (`lib/limits.ts`) — the page reads their values in force from it and links
 * to `/admin/limits`, where they are changed.
 */
export const WATCH_LIMIT_KEYS = [
  "openReservations",
  "activeEnrollments",
  "openBookings",
  "selfServicePerUser",
  "selfServicePerIp",
  "teachRequestPerUser",
  "teachRequestPerIp",
] as const satisfies readonly LimitKey[];

/** The per-account rate-limit keys the watch reads (`<limit>:<userId>`). */
const WATCH_BUCKETS = ["selfServicePerUser", "teachRequestPerUser"] as const;

/**
 * The accounts with the most self-service activity over the last 7 days —
 * **counts only**: reservations and single-session bookings made, cancelled
 * by themselves and rejected; teacher requests (new class or session) filed;
 * and how many self-service attempts the rate limiter holds against the
 * account in its current window. A booking a staff member made for them
 * (`createdByStaffId`) is not self-service and is not counted.
 *
 * Not counted: **accounts sharing a client IP**. `RateLimitBucket` keys are
 * `<limit>:<userId>` or `<limit>:<ip>`, never both, so nothing links an IP to
 * an account (D-Y19). Platform admin only.
 */
export async function platformAbuseWatch(
  db: Db,
  input: { actorUserId: string | null | undefined; now?: Date },
): Promise<{ ok: true; rows: WatchRow[]; since: Date } | Forbidden> {
  if (!(await isPlatformAdminUser(db, input.actorUserId))) return { ok: false, error: "forbidden" };
  const now = input.now ?? new Date();
  const since = new Date(now.getTime() - WATCH_DAYS * 86_400_000);

  const [resMade, resCancelled, resRejected, bookMade, bookCancelled, bookRejected, teach, buckets] = await Promise.all([
    db.reservation.groupBy({ by: ["studentId"], where: { requestedAt: { gte: since } }, _count: { _all: true } }),
    db.reservation.groupBy({ by: ["studentId"], where: { status: "CANCELLED", resolvedAt: { gte: since } }, _count: { _all: true } }),
    db.reservation.groupBy({ by: ["studentId"], where: { rejectedAt: { gte: since } }, _count: { _all: true } }),
    db.sessionBooking.groupBy({ by: ["studentId"], where: { requestedAt: { gte: since }, createdByStaffId: null }, _count: { _all: true } }),
    db.sessionBooking.groupBy({ by: ["studentId"], where: { cancelledAt: { gte: since }, cancelReason: "STUDENT" }, _count: { _all: true } }),
    db.sessionBooking.groupBy({ by: ["studentId"], where: { status: "REJECTED", resolvedBy: { not: null }, resolvedAt: { gte: since } }, _count: { _all: true } }),
    db.changeRequest.groupBy({
      by: ["requestedBy"],
      where: { type: { in: ["NEW_CLASS", "NEW_SESSION"] }, createdAt: { gte: since } },
      _count: { _all: true },
    }),
    db.rateLimitBucket.findMany({
      where: { OR: WATCH_BUCKETS.map((name) => ({ key: { startsWith: `${name}:` }, windowStart: { gt: new Date(now.getTime() - LIMITS[name].windowMs) } })) },
      select: { key: true, count: true },
    }),
  ]);

  const counts = new Map<string, WatchCounts>();
  const add = (userId: string, field: keyof WatchCounts, n: number) => {
    const entry = counts.get(userId) ?? { ...EMPTY_COUNTS };
    entry[field] += n;
    counts.set(userId, entry);
  };
  for (const row of resMade) add(row.studentId, "reservationsMade", row._count._all);
  for (const row of resCancelled) add(row.studentId, "reservationsCancelled", row._count._all);
  for (const row of resRejected) add(row.studentId, "reservationsRejected", row._count._all);
  for (const row of bookMade) add(row.studentId, "bookingsMade", row._count._all);
  for (const row of bookCancelled) add(row.studentId, "bookingsCancelled", row._count._all);
  for (const row of bookRejected) add(row.studentId, "bookingsRejected", row._count._all);
  for (const row of teach) add(row.requestedBy, "teachRequests", row._count._all);
  for (const bucket of buckets) {
    const userId = bucket.key.slice(bucket.key.indexOf(":") + 1);
    if (userId) add(userId, "rateLimited", bucket.count);
  }

  const ranked = [...counts.entries()]
    .map(([userId, entry]) => ({ userId, entry, total: Object.values(entry).reduce((sum, n) => sum + n, 0) }))
    .filter((item) => item.total > 0)
    .sort((a, b) => b.total - a.total || a.userId.localeCompare(b.userId))
    .slice(0, WATCH_LIMIT);
  const users = await db.user.findMany({
    where: { id: { in: ranked.map((item) => item.userId) } },
    select: { id: true, firstName: true, lastName: true, firstNameAr: true, lastNameAr: true, email: true, bannedAt: true, isPlatformAdmin: true },
  });
  const byId = new Map(users.map((user) => [user.id, user]));
  const rows: WatchRow[] = [];
  for (const item of ranked) {
    const user = byId.get(item.userId);
    if (!user) continue; // a bucket key that names no account
    rows.push({ ...item.entry, userId: user.id, firstName: user.firstName, lastName: user.lastName, firstNameAr: user.firstNameAr, lastNameAr: user.lastNameAr, email: user.email, bannedAt: user.bannedAt, isPlatformAdmin: user.isPlatformAdmin, total: item.total });
  }
  return { ok: true, rows, since };
}

// ── Writers ───────────────────────────────────────────────────────────────

export type BanError = "forbidden" | "accountNotFound" | "selfBan" | "adminTarget" | "alreadyBanned" | "reasonRequired" | "reasonTooLong" | "stale";
export type UnbanError = "forbidden" | "accountNotFound" | "notBanned" | "stale";
export type SupportError = "forbidden" | "accountNotFound" | "self" | "adminTarget" | "noLogin" | "failed";

export type PhoneReleaseError = "forbidden" | "accountNotFound" | "self" | "noPhone" | "reasonRequired" | "reasonTooLong" | "stale";

export type AdminWriteResult<E extends string> = { ok: true } | { ok: false; error: E };

/**
 * **Ban** (D-Y19 item 2): sets `bannedAt`/`bannedReason`/`bannedBy`, cuts
 * every session (Y2's `endEverySession`, the login page says
 * `removedByAdmin`) and audits `platform.user.ban` — one transaction. Never
 * oneself, never a platform admin (also the `User_ban_check` CHECK). The
 * reason is shown to the person; it is kept on the row, never in the audit.
 */
export async function banUser(
  db: Db,
  input: { actorUserId: string | null | undefined; userId: string; reason: string; now?: Date },
): Promise<AdminWriteResult<BanError>> {
  const now = input.now ?? new Date();
  return runInTransaction(db, async (tx): Promise<AdminWriteResult<BanError>> => {
    if (!(await isPlatformAdminUser(tx, input.actorUserId))) return { ok: false, error: "forbidden" };
    const reason = input.reason.trim();
    if (!reason) return { ok: false, error: "reasonRequired" };
    if (reason.length > BAN_REASON_MAX) return { ok: false, error: "reasonTooLong" };
    if (input.userId === input.actorUserId) return { ok: false, error: "selfBan" };
    const target = await tx.user.findUnique({ where: { id: input.userId }, select: { isPlatformAdmin: true, bannedAt: true } });
    if (!target) return { ok: false, error: "accountNotFound" };
    if (target.isPlatformAdmin) return { ok: false, error: "adminTarget" };
    if (target.bannedAt) return { ok: false, error: "alreadyBanned" };

    const { count } = await tx.user.updateMany({
      where: { id: input.userId, bannedAt: null, isPlatformAdmin: false },
      data: { bannedAt: now, bannedReason: reason, bannedBy: input.actorUserId! },
    });
    if (count !== 1) return { ok: false, error: "stale" };
    await endEverySession(tx, { userId: input.userId, actorUserId: input.actorUserId!, now });
    await writeAuditRow(tx, {
      centerId: null,
      actorUserId: input.actorUserId!,
      action: ADMIN_USER_AUDIT_ACTIONS.ban,
      entityType: "User",
      entityId: input.userId,
      after: { bannedAt: now.toISOString() },
    });
    return { ok: true };
  });
}

/**
 * **"Release this number" (GO2, D-GO2)** — for a number that now belongs to
 * someone else. The account loses only its phone: its records, links, email and
 * password stay, and it is told. The new owner can then sign up with the number
 * and confirm it.
 *
 * From this moment every record that already carried the number stops speaking
 * for it (`lib/db/phone-release.ts`): it links nothing until the centre writes
 * it again. The release is dated by the database's clock, like those records,
 * and taken under the number's own lock, so it cannot cross a confirmation.
 *
 * The reason stays on the `PhoneRelease` row; the audit row
 * `platform.user.phone.release` carries ids only. Not on your own account — a
 * platform admin changes their own number in Account.
 */
export async function releasePhone(
  db: Db,
  input: { actorUserId: string | null | undefined; userId: string; reason: string; now?: Date },
): Promise<AdminWriteResult<PhoneReleaseError>> {
  const now = input.now ?? new Date();
  return runInTransaction(db, async (tx): Promise<AdminWriteResult<PhoneReleaseError>> => {
    if (!(await isPlatformAdminUser(tx, input.actorUserId))) return { ok: false, error: "forbidden" };
    const reason = input.reason.trim();
    if (!reason) return { ok: false, error: "reasonRequired" };
    if (reason.length > BAN_REASON_MAX) return { ok: false, error: "reasonTooLong" };
    if (input.userId === input.actorUserId) return { ok: false, error: "self" };
    const target = await tx.user.findUnique({ where: { id: input.userId }, select: { phone: true, authId: true } });
    if (!target) return { ok: false, error: "accountNotFound" };
    if (!target.phone) return { ok: false, error: "noPhone" };

    await lockPhone(tx, target.phone);
    const { count } = await tx.user.updateMany({ where: { id: input.userId, phone: target.phone }, data: { phone: null, phoneConfirmedAt: null } });
    if (count !== 1) return { ok: false, error: "stale" };
    await tx.phoneCode.deleteMany({ where: { phone: target.phone } });
    await tx.$executeRaw`
      INSERT INTO "PhoneRelease" ("id", "phone", "userId", "releasedBy", "reason", "releasedAt")
      VALUES (gen_random_uuid()::text, ${target.phone}, ${input.userId}, ${input.actorUserId!}, ${reason}, timezone('utc', clock_timestamp()))`;
    if (target.authId) {
      await notify(tx, [{ userId: input.userId, kind: "PHONE_REMOVED", centerId: null, payload: {}, dedupeKey: dedupeKeys.phoneRemoved(now) }]);
    }
    await writeAuditRow(tx, {
      centerId: null,
      actorUserId: input.actorUserId!,
      action: ADMIN_USER_AUDIT_ACTIONS.phoneRelease,
      entityType: "User",
      entityId: input.userId,
      before: { phoneSet: true },
      after: { phoneSet: false },
    });
    return { ok: true };
  });
}

/**
 * **Let them ask again** (FIX2, D-FIX2-7): this account's number — the one it
 * waits to confirm, else its own — may ask for a code now. Its waits, its stop
 * and today's count, and the account's own count, start from nothing, once; the
 * limits themselves are unchanged. Ids only in the audit row.
 */
export async function letUserAskAgain(
  db: Db,
  input: { actorUserId: string | null | undefined; userId: string },
): Promise<AdminWriteResult<"forbidden" | "accountNotFound" | "noPhone">> {
  return runInTransaction(db, async (tx): Promise<AdminWriteResult<"forbidden" | "accountNotFound" | "noPhone">> => {
    if (!(await isPlatformAdminUser(tx, input.actorUserId))) return { ok: false, error: "forbidden" };
    const target = await tx.user.findUnique({ where: { id: input.userId }, select: { phone: true, pendingPhone: true } });
    if (!target) return { ok: false, error: "accountNotFound" };
    const phone = target.pendingPhone ?? target.phone;
    if (!phone) return { ok: false, error: "noPhone" };
    await clearCodeWaits(tx, { phone, userId: input.userId });
    await writeAuditRow(tx, {
      centerId: null,
      actorUserId: input.actorUserId!,
      action: ADMIN_USER_AUDIT_ACTIONS.codesClear,
      entityType: "User",
      entityId: input.userId,
    });
    return { ok: true };
  });
}

/** **Unban**: clears the three ban columns and audits `platform.user.unban`. The person signs in again as usual. */
export async function unbanUser(
  db: Db,
  input: { actorUserId: string | null | undefined; userId: string },
): Promise<AdminWriteResult<UnbanError>> {
  return runInTransaction(db, async (tx): Promise<AdminWriteResult<UnbanError>> => {
    if (!(await isPlatformAdminUser(tx, input.actorUserId))) return { ok: false, error: "forbidden" };
    const target = await tx.user.findUnique({ where: { id: input.userId }, select: { bannedAt: true } });
    if (!target) return { ok: false, error: "accountNotFound" };
    if (!target.bannedAt) return { ok: false, error: "notBanned" };
    const { count } = await tx.user.updateMany({
      where: { id: input.userId, bannedAt: target.bannedAt },
      data: { bannedAt: null, bannedReason: null, bannedBy: null },
    });
    if (count !== 1) return { ok: false, error: "stale" };
    await writeAuditRow(tx, {
      centerId: null,
      actorUserId: input.actorUserId!,
      action: ADMIN_USER_AUDIT_ACTIONS.unban,
      entityType: "User",
      entityId: input.userId,
      before: { bannedAt: target.bannedAt.toISOString() },
      after: { bannedAt: null },
    });
    return { ok: true };
  });
}

/**
 * **Sign out everywhere** (D-Y19 item 3): Y2's `endEverySession` — every
 * session of the account ends on its next request, none kept — and
 * `platform.user.signOut`. Not for oneself (Account → Sign out of all other
 * devices is that).
 */
export async function signOutUserEverywhere(
  db: Db,
  input: { actorUserId: string | null | undefined; userId: string; now?: Date },
): Promise<AdminWriteResult<SupportError>> {
  return runInTransaction(db, async (tx): Promise<AdminWriteResult<SupportError>> => {
    if (!(await isPlatformAdminUser(tx, input.actorUserId))) return { ok: false, error: "forbidden" };
    if (input.userId === input.actorUserId) return { ok: false, error: "self" };
    const target = await tx.user.findUnique({ where: { id: input.userId }, select: { id: true } });
    if (!target) return { ok: false, error: "accountNotFound" };
    await endEverySession(tx, { userId: input.userId, actorUserId: input.actorUserId!, now: input.now });
    await writeAuditRow(tx, {
      centerId: null,
      actorUserId: input.actorUserId!,
      action: ADMIN_USER_AUDIT_ACTIONS.signOut,
      entityType: "User",
      entityId: input.userId,
      after: { allSessions: true },
    });
    return { ok: true };
  });
}

/** What the temporary password needs from Supabase — the app wires the admin API, the gate a fake. */
export type AdminAuthPort = {
  /** Sets the login's password through the service-role admin API. */
  setPassword(authId: string, password: string): Promise<boolean>;
};

/**
 * **A temporary password** (D-Y19 item 3): generated here, set through the
 * Supabase admin API, and returned **once** for the admin to hand over — the
 * app never stores or logs it. Then, on one transaction:
 * `mustChangePassword = true` (every request goes to the forced change
 * screen), every session cut (whoever held the old credential is signed out),
 * and `platform.user.temporaryPassword`. Refused for an account with no login
 * (`noLogin`), for oneself, and for another platform admin. If Supabase
 * refuses, nothing is written (`failed`).
 */
export async function setTemporaryPassword(
  db: PrismaClient,
  port: AdminAuthPort,
  input: { actorUserId: string | null | undefined; userId: string; now?: Date },
): Promise<{ ok: true; password: string } | { ok: false; error: SupportError }> {
  if (!(await isPlatformAdminUser(db, input.actorUserId))) return { ok: false, error: "forbidden" };
  if (input.userId === input.actorUserId) return { ok: false, error: "self" };
  const target = await db.user.findUnique({ where: { id: input.userId }, select: { authId: true, isPlatformAdmin: true } });
  if (!target) return { ok: false, error: "accountNotFound" };
  if (target.isPlatformAdmin) return { ok: false, error: "adminTarget" };
  if (!target.authId) return { ok: false, error: "noLogin" };

  const password = generateTemporaryPassword();
  if (!(await port.setPassword(target.authId, password))) return { ok: false, error: "failed" };

  await runInTransaction(db, async (tx) => {
    await tx.user.update({ where: { id: input.userId }, data: { mustChangePassword: true } });
    await endEverySession(tx, { userId: input.userId, actorUserId: input.actorUserId!, now: input.now });
    await writeAuditRow(tx, {
      centerId: null,
      actorUserId: input.actorUserId!,
      action: ADMIN_USER_AUDIT_ACTIONS.temporaryPassword,
      entityType: "User",
      entityId: input.userId,
      after: { mustChangePassword: true },
    });
  });
  return { ok: true, password };
}

export type AdminProfileInput = {
  firstName: string;
  lastName: string;
  /** Z12 (D-Z12): the Arabic name pair — required by the form; optional to a gate. */
  firstNameAr?: string | null;
  lastNameAr?: string | null;
  /** Already normalized by lib/phone.ts (the zod schema), or null. */
  contactPhone: string | null;
  locale: "ar" | "en";
};

/**
 * **Edit** the platform name, contact phone and language (D-Y19 item 3) —
 * the `User` row only, never a branch's local record (rule 4) and never
 * `User.phone` (staff-typed and unique, D-02). Audited
 * `platform.user.update` with the changed field **names** only; an unchanged
 * form writes nothing.
 */
export async function updateUserByAdmin(
  db: Db,
  input: { actorUserId: string | null | undefined; userId: string; profile: AdminProfileInput },
): Promise<{ ok: true; changed: string[] } | { ok: false; error: "forbidden" | "accountNotFound" | "privateStudent" }> {
  return runInTransaction(db, async (tx) => {
    if (!(await isPlatformAdminUser(tx, input.actorUserId))) return { ok: false as const, error: "forbidden" as const };
    const current = await tx.user.findUnique({
      where: { id: input.userId },
      select: { firstName: true, lastName: true, firstNameAr: true, lastNameAr: true, contactPhone: true, locale: true, authId: true },
    });
    if (!current) return { ok: false as const, error: "accountNotFound" as const };
    const next = input.profile;
    // ADD6 (D-ADD6-3): the person behind a teacher's private student has no contact until they have a login — the database refuses it too.
    if (next.contactPhone && !current.authId && (await tx.studentProfile.count({ where: { userId: input.userId, privateAt: { not: null } } })) > 0) {
      return { ok: false as const, error: "privateStudent" as const };
    }
    // Z12: the Arabic name counts as a change only when the form sent it (a gate may not).
    const changed = (["firstName", "lastName", "firstNameAr", "lastNameAr", "contactPhone", "locale"] as const).filter(
      (field) => next[field] !== undefined && (current[field] ?? null) !== (next[field] ?? null),
    );
    if (changed.length === 0) return { ok: true as const, changed: [] };
    await tx.user.update({
      where: { id: input.userId },
      data: { firstName: next.firstName, lastName: next.lastName, firstNameAr: next.firstNameAr, lastNameAr: next.lastNameAr, contactPhone: next.contactPhone, locale: next.locale },
    });
    await writeAuditRow(tx, {
      centerId: null,
      actorUserId: input.actorUserId!,
      action: ADMIN_USER_AUDIT_ACTIONS.update,
      entityType: "User",
      entityId: input.userId,
      after: { fields: changed },
    });
    return { ok: true as const, changed };
  });
}

/**
 * **The account's study details**, set by a platform admin through the one
 * writer, `setAccountGrade` (Y18's rule holds: a grade change is refused while
 * running classes of the current grade remain, with the list), audited
 * `platform.user.update` `{ fields: ["gradeId"] }` — and / or
 * `"educationSystemId"` (AA4) — on the change's own transaction.
 */
export async function setUserGradeByAdmin(
  db: PrismaClient,
  input: {
    actorUserId: string | null | undefined;
    userId: string;
    gradeId: string | null;
    /** AA4 — absent leaves the account's system as it is. */
    educationSystemId?: string | null;
    now?: Date;
  },
): Promise<AccountGradeResult | { ok: false; error: "forbidden" }> {
  if (!(await isPlatformAdminUser(db, input.actorUserId))) return { ok: false, error: "forbidden" };
  return setAccountGrade(
    db,
    input.userId,
    input.gradeId,
    input.now,
    async (tx, changed) => {
      await writeAuditRow(tx, {
        centerId: null,
        actorUserId: input.actorUserId!,
        action: ADMIN_USER_AUDIT_ACTIONS.update,
        entityType: "User",
        entityId: input.userId,
        after: { fields: changed },
      });
    },
    input.educationSystemId,
  );
}
