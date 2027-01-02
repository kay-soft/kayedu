import type { CenterLifecycleState, Prisma, PrismaClient, Role, SessionBookingMode } from "@prisma/client";
// Relative imports on purpose — `npm run check:student-portal` exercises this
// module directly, outside the Next.js runtime (same as lib/db/discover.ts).
import { CATALOG_OVERRIDE_SELECT } from "../catalog.ts";
import { centerSubjectScopes } from "./catalog.ts";
import { seatStatus, type SeatStatus } from "../capacity.ts";
import { mapWithConcurrency } from "../concurrency.ts";
import { classSeatLimit, effectiveCapacity } from "../rooms.ts";
import { centreTimeZone, dateKey, todayInTimezone } from "../scheduling.ts";
import { centerLogoSrc, classImageSrc, pickClassImage, teacherPhotoSrc, type ClassImage } from "../storage-paths.ts";
import { teacherDisplayNames } from "./discover.ts";
import { scopedWhere } from "./tenant-scope.ts";
import { teacherRatingAverages } from "./ratings.ts";
import type { BranchHoursView } from "../branch-hours.ts";
import { branchHoursView } from "./branch-hours.ts";
import { pausedUntilFrom } from "./branch-pauses.ts";
import { BRANCH_ONLY } from "./center-kind.ts";
import { ACCESSIBLE_LIFECYCLE_STATES, LISTED_BRANCH } from "./platform.ts";
import { cleanAddress, safeMapUrl } from "../map-url.ts";
import { upcomingRevisionById, upcomingRevisionsAt, type RevisionFilters, type RevisionListing } from "./revisions.ts";
import {
  hiddenTeacherProfiles,
  pickProfilePhoto,
  teacherAccountName,
  teacherBranchIds,
  teacherMembershipAt,
  teacherProfileSettings,
  type ProfilePreviewReason,
  type TeacherProfileSettings,
} from "./teacher-profiles.ts";
import { localDisplayName } from "../person-name.ts";

/**
 * The public catalog (F5, docs/02-architecture.md §2 "(public)"): everything a
 * guest — no sign-in — may read on the Explore pages, and nothing else. It is
 * the **only** data module a `(public)` page imports (`npm run check:public`).
 *
 * Three rules hold every query here:
 * - **Explicit `select` allowlists**, never an `include`: a branch is its slug,
 *   names, logo and theme colour; a class is its catalog labels, schedule,
 *   period, price and join options; a teacher is that branch's local name.
 *   No phone, email, student, enrolment, payment, staff or rating-count field
 *   is ever selected (`check:public` reads the selects).
 * - **Listed branches only** (`LISTED_BRANCH`): ONBOARDING, ACTIVE or GRACE
 *   *and* `CenterSettings.publicListing`. Anything else is `null` here, which a
 *   page turns into 404. The signed-in student's Discover shows the same ones
 *   (BUG4, D-BUG4-10).
 * - **Per-branch reads stay `centerId`-scoped** through `scopedWhere`; a
 *   search across branches is a union of per-branch queries in memory
 *   (docs/02 §14), never a `where` spanning centres.
 *
 * Seats leave this module as a status (`seatStatus`), never a number.
 */

type Db = PrismaClient;

/**
 * The lifecycle states a listed branch shows in: ONBOARDING, ACTIVE and GRACE
 * (never SUSPENDED or ARCHIVED). BUG4 (note 22): a new branch starts as
 * ONBOARDING, and a guest did not see it until KayEdu made it ACTIVE.
 */
export const PUBLIC_LIFECYCLE_STATES: readonly CenterLifecycleState[] = ACCESSIBLE_LIFECYCLE_STATES;

export const EXPLORE_BRANCH_PAGE_SIZE = 12;
export const EXPLORE_CLASS_PAGE_SIZE = 20;

/** Branches whose classes load in parallel on one Explore search (SEC-32). */
const EXPLORE_CENTER_CONCURRENCY = 5;

/** Classes read per branch — the same bound Discover uses. */
const CLASSES_PER_BRANCH = 200;

const TEACHER: Role = "TEACHER";

// ── Branches ────────────────────────────────────────────────────────────────

const PUBLIC_BRANCH_SELECT = {
  id: true,
  slug: true,
  name: true,
  nameEn: true,
  logoPath: true,
  themeColor: true,
  // Y15 (D-Y15): the address and map link are public for a listed branch —
  // listing is the branch's own choice (`publicListing`) to publish them.
  settings: { select: { timezone: true, address: true, mapUrl: true } },
  // U5: the newest pause not ended early — at most one is current or upcoming,
  // so if one covers today it is this one (`pausedUntilFrom`). Dates only.
  pauses: {
    where: { endedEarlyAt: null },
    select: { startDate: true, endDate: true },
    orderBy: { endDate: "desc" },
    take: 1,
  },
} satisfies Prisma.CenterSelect;

type PublicBranchRow = Prisma.CenterGetPayload<{ select: typeof PUBLIC_BRANCH_SELECT }>;

export type PublicBranch = {
  /** Kept for the per-branch scoped reads and the logo route; never shown. */
  id: string;
  slug: string;
  name: string;
  nameEn: string | null;
  logoUrl: string | null;
  themeColor: string;
  timeZone: string;
  /** U5 — the last day of a platform admin's pause covering the branch's today, or null. */
  pausedUntil: Date | null;
  /** Y15 — the branch's own address line, or null. */
  address: string | null;
  /** Y15 — an https Google Maps link (re-checked by `safeMapUrl`), or null. */
  mapUrl: string | null;
};

/** BUG4 (D-BUG4-10): the one rule, shared with Discover — `LISTED_BRANCH` (lib/db/platform.ts). */
function publicBranchWhere(extra: Prisma.CenterWhereInput = {}): Prisma.CenterWhereInput {
  return {
    ...extra,
    // W8a (D-W20): a teacher's PERSONAL workspace is never public (said again beside the rule).
    ...BRANCH_ONLY,
    ...LISTED_BRANCH,
    settings: { is: { publicListing: true } },
  };
}

function toPublicBranch(row: PublicBranchRow): PublicBranch {
  const timeZone = centreTimeZone(row.settings);
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    nameEn: row.nameEn,
    logoUrl: centerLogoSrc(row),
    themeColor: row.themeColor,
    timeZone,
    pausedUntil: pausedUntilFrom(row.pauses, dateKey(todayInTimezone(timeZone))),
    address: cleanAddress(row.settings?.address),
    mapUrl: safeMapUrl(row.settings?.mapUrl),
  };
}

/** One page of listed branches, by name. */
export async function listPublicBranches(
  db: Db,
  page: number,
): Promise<{ branches: PublicBranch[]; total: number }> {
  const where = publicBranchWhere();
  const [rows, total] = await Promise.all([
    db.center.findMany({
      where,
      select: PUBLIC_BRANCH_SELECT,
      orderBy: { name: "asc" },
      skip: (page - 1) * EXPLORE_BRANCH_PAGE_SIZE,
      take: EXPLORE_BRANCH_PAGE_SIZE,
    }),
    db.center.count({ where }),
  ]);
  return { branches: rows.map(toPublicBranch), total };
}

/** A listed branch by its slug, or `null` (unlisted, wrong state, unknown). */
export async function publicBranchBySlug(db: Db, slug: string): Promise<PublicBranch | null> {
  if (!slug || slug.length > 200) return null;
  const row = await db.center.findFirst({
    where: publicBranchWhere({ slug }),
    select: PUBLIC_BRANCH_SELECT,
  });
  return row ? toPublicBranch(row) : null;
}

/**
 * AA14 (U2) — a listed branch's opening hours: today's, the week and the
 * coming special days (days and times only, never a note). Null when none are
 * set. Takes the branch `publicBranchBySlug` answered with, so an unlisted
 * branch's hours cannot be asked for.
 */
export function publicBranchHours(db: Db, branch: Pick<PublicBranch, "id">, now: Date): Promise<BranchHoursView | null> {
  return branchHoursView(db, branch.id, now);
}

/**
 * A listed branch's stored logo key, for `/api/logos/[centerId]` serving a
 * guest (F5). `null` for every branch a guest may not see.
 */
export function publicBranchLogo(db: Db, centerId: string) {
  return db.center.findFirst({
    where: publicBranchWhere({ id: centerId }),
    select: { id: true, logoPath: true },
  });
}

// ── Classes ─────────────────────────────────────────────────────────────────

function publicClassSelect(centerId: string) {
  return {
    id: true,
    teacherId: true,
    price: true,
    requiresConfirmation: true,
    // U9 — read only to decide whether the card has an image; the key itself
    // never leaves this module (`imageUrl` is the signing route's path).
    coverKey: true,
    // F6 — a join option: whether one session can be booked online.
    sessionBookingMode: true,
    // Y6 — the seat status follows the class's seat limit (`classSeatLimit`).
    overCapacityEnabled: true,
    maxStudents: true,
    startDate: true,
    endDate: true,
    subject: {
      select: {
        id: true,
        nameAr: true,
        nameEn: true,
        selections: { where: { centerId }, select: CATALOG_OVERRIDE_SELECT, take: 1 },
      },
    },
    grade: {
      select: {
        id: true,
        nameAr: true,
        nameEn: true,
        selections: { where: { centerId }, select: CATALOG_OVERRIDE_SELECT, take: 1 },
      },
    },
    // Y15 (D-Y15), AA4 — the class's own education system, with this branch's name for it.
    educationSystem: {
      select: {
        id: true,
        nameAr: true,
        nameEn: true,
        selections: { where: { centerId }, select: CATALOG_OVERRIDE_SELECT, take: 1 },
      },
    },
    // Capacity only (R3: the room set's summed capacity) — never a room name.
    room: { select: { capacity: true } },
    extraRooms: { select: { room: { select: { capacity: true } } } },
    schedules: {
      select: { dayOfWeek: true, startTime: true, endTime: true },
      orderBy: [{ dayOfWeek: "asc" }, { startTime: "asc" }],
    },
    // Turned into a SeatStatus below and dropped; the number never leaves.
    _count: { select: { enrollments: { where: { status: "ACTIVE" } } } },
  } satisfies Prisma.ClassGroupSelect;
}

type PublicClassRow = Prisma.ClassGroupGetPayload<{ select: ReturnType<typeof publicClassSelect> }>;

type CatalogRef = PublicClassRow["subject"];

export type PublicClass = {
  id: string;
  teacherUserId: string;
  /** The branch's own local name for the teacher (rule 4). */
  teacherName: string;
  /** Platform-wide average out of 5, or null — never a count (spec §5 "Teacher ratings"). */
  teacherRating: number | null;
  /**
   * U9 — the card's image: the signing route for the class's cover, else the
   * teacher's photo at this branch, else null (the generated look). A path
   * under `/api`, never a storage key; the route re-checks the branch is listed.
   */
  imageUrl: string | null;
  subject: CatalogRef;
  grade: CatalogRef;
  /** Y15, AA4 — the class's own system, by the branch's own name for it. */
  educationSystem: CatalogRef;
  schedules: PublicClassRow["schedules"];
  startDate: Date;
  endDate: Date;
  /** Piastres per session. */
  price: number;
  requiresConfirmation: boolean;
  /** F6 — OFF / INSTANT / APPROVAL; sessions themselves are read signed-in only. */
  sessionBookingMode: SessionBookingMode;
  seats: SeatStatus;
};

export type PublicClassWithBranch = PublicClass & { branch: PublicBranch };

/** Y15 — `branch` is a listed branch's slug: the search reads that branch only. */
export type PublicClassFilters = {
  subjectId?: string;
  gradeId?: string;
  educationSystemId?: string;
  day?: number;
  branch?: string;
};

/**
 * A class is listed when it is active, still accepts new students, and has
 * not ended by the branch's own today (R7b — the branch's timezone).
 */
function publicClassWhere(branch: PublicBranch, now: Date, extra: Prisma.ClassGroupWhereInput = {}) {
  return scopedWhere(branch.id, {
    ...extra,
    active: true,
    acceptsNewStudents: true,
    endDate: { gte: todayInTimezone(branch.timeZone, now) },
  });
}

type TeacherAt = { name: string; photoKey: string | null };

/** The branch's own local name (rule 4) and photo key for each teacher, batched per branch. */
async function teachersAt(db: Db, centerId: string, teacherUserIds: string[], locale: string) {
  if (teacherUserIds.length === 0) return new Map<string, TeacherAt>();
  const rows = await db.membership.findMany({
    where: scopedWhere(centerId, { userId: { in: teacherUserIds }, role: TEACHER }),
    select: {
      userId: true,
      firstName: true,
      lastName: true,
      firstNameAr: true,
      lastNameAr: true,
      // U9 — decides whether there is a photo; the key never leaves this module.
      photoKey: true,
      user: { select: { firstName: true, lastName: true, firstNameAr: true, lastNameAr: true } },
    },
  });
  return new Map(
    rows.map((row) => [row.userId, { name: localDisplayName(row, row.user, locale), photoKey: row.photoKey }]),
  );
}

function toPublicClasses(
  centerId: string,
  rows: PublicClassRow[],
  teachers: Map<string, TeacherAt>,
  ratings: Map<string, number>,
): PublicClass[] {
  return rows
    .filter((row) => teachers.has(row.teacherId))
    .map((row) => {
      const rooms = row.room ? [row.room, ...row.extraRooms.map((extra) => extra.room)] : [];
      return {
        id: row.id,
        teacherUserId: row.teacherId,
        teacherName: teachers.get(row.teacherId)?.name ?? "",
        teacherRating: ratings.get(row.teacherId) ?? null,
        imageUrl: classImageSrc(centerId, row.id, {
          coverKey: row.coverKey,
          teacherPhotoKey: teachers.get(row.teacherId)?.photoKey,
        }),
        subject: row.subject,
        grade: row.grade,
        educationSystem: row.educationSystem,
        schedules: row.schedules,
        startDate: row.startDate,
        endDate: row.endDate,
        price: row.price,
        requiresConfirmation: row.requiresConfirmation,
        sessionBookingMode: row.sessionBookingMode,
        seats: seatStatus(row._count.enrollments, classSeatLimit(effectiveCapacity(rooms), row)),
      };
    });
}

function matchesDay(row: { schedules: { dayOfWeek: number }[] }, day: number | undefined) {
  return day === undefined || row.schedules.some((slot) => slot.dayOfWeek === day);
}

/** Every listed class at one listed branch (rows only; names/ratings added by callers). */
function classRowsAt(db: Db, branch: PublicBranch, now: Date, filters: PublicClassFilters = {}) {
  return db.classGroup.findMany({
    where: publicClassWhere(branch, now, {
      ...(filters.subjectId ? { subjectId: filters.subjectId } : {}),
      ...(filters.gradeId ? { gradeId: filters.gradeId } : {}),
      ...(filters.educationSystemId ? { educationSystemId: filters.educationSystemId } : {}),
    }),
    select: publicClassSelect(branch.id),
    orderBy: [{ createdAt: "desc" }],
    take: CLASSES_PER_BRANCH,
  });
}

/** One listed branch's listed classes, with the day filter applied. */
export async function publicClassesForBranch(
  db: Db,
  branch: PublicBranch,
  now: Date,
  filters: PublicClassFilters = {},
  /** Z12: the page's language — teachers' names are shown in it (the pages pass it). */
  locale: string = "en",
): Promise<PublicClass[]> {
  const rows = (await classRowsAt(db, branch, now, filters)).filter((row) => matchesDay(row, filters.day));
  const teacherIds = [...new Set(rows.map((row) => row.teacherId))];
  const [teachers, ratings] = await Promise.all([
    teachersAt(db, branch.id, teacherIds, locale),
    teacherRatingAverages(db, teacherIds),
  ]);
  return toPublicClasses(branch.id, rows, teachers, ratings);
}

/**
 * The Explore class search: every listed branch's listed classes matching the
 * filters — a union of per-branch scoped queries (docs/02 §14), at most
 * EXPLORE_CENTER_CONCURRENCY branches in flight. The caller pages the result.
 */
export async function searchPublicClasses(
  db: Db,
  now: Date,
  filters: PublicClassFilters,
  /** Z12: the page's language — teachers' names are shown in it (the pages pass it). */
  locale: string = "en",
): Promise<PublicClassWithBranch[]> {
  const branches = await db.center.findMany({
    // Y15 — the Branch filter narrows to one listed branch (still the listed rule).
    where: publicBranchWhere(filters.branch ? { slug: filters.branch } : {}),
    select: PUBLIC_BRANCH_SELECT,
    orderBy: { name: "asc" },
  });

  const perBranch = await mapWithConcurrency(
    branches.map(toPublicBranch),
    EXPLORE_CENTER_CONCURRENCY,
    async (branch) => {
      const rows = (await classRowsAt(db, branch, now, filters)).filter((row) => matchesDay(row, filters.day));
      const teachers = await teachersAt(db, branch.id, [...new Set(rows.map((row) => row.teacherId))], locale);
      return { branch, rows, teachers };
    },
  );

  // Ratings are platform-wide (M17): one batched read across every branch.
  const ratings = await teacherRatingAverages(db, [
    ...new Set(perBranch.flatMap(({ rows }) => rows.map((row) => row.teacherId))),
  ]);

  return perBranch.flatMap(({ branch, rows, teachers }) =>
    toPublicClasses(branch.id, rows, teachers, ratings).map((item) => ({ ...item, branch })),
  );
}

/** One listed class at a listed branch, or `null`. */
export async function publicClassById(
  db: Db,
  branch: PublicBranch,
  classId: string,
  now: Date,
  /** Z12: the page's language — teachers' names are shown in it (the pages pass it). */
  locale: string = "en",
): Promise<PublicClass | null> {
  const row = await db.classGroup.findFirst({
    where: publicClassWhere(branch, now, { id: classId }),
    select: publicClassSelect(branch.id),
  });
  if (!row) return null;
  const [teachers, ratings] = await Promise.all([
    teachersAt(db, branch.id, [row.teacherId], locale),
    teacherRatingAverages(db, [row.teacherId]),
  ]);
  return toPublicClasses(branch.id, [row], teachers, ratings)[0] ?? null;
}

// ── Teachers ────────────────────────────────────────────────────────────────

export type PublicTeacher = {
  teacherUserId: string;
  name: string;
  rating: number | null;
};

/**
 * The teachers a branch page lists: exactly the teachers of what it lists
 * (its classes and, UP2, its revisions) — never its staff, and never a teacher
 * with nothing listed.
 */
export function publicTeachersOf(classes: readonly Pick<PublicClass, "teacherUserId" | "teacherName" | "teacherRating">[]): PublicTeacher[] {
  const byId = new Map<string, PublicTeacher>();
  for (const item of classes) {
    if (!byId.has(item.teacherUserId)) {
      byId.set(item.teacherUserId, {
        teacherUserId: item.teacherUserId,
        name: item.teacherName,
        rating: item.teacherRating,
      });
    }
  }
  return [...byId.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * A teacher's page at one branch: that branch's local name for them, the
 * platform-wide average (no count), and their listed classes there. `null`
 * when they have no listed class at this branch — a guest can't use the page
 * to probe who works where.
 */
/** UP2: those teachers' names at this branch in one language, for the search of a page shown in the other. */
export function publicTeacherNames(db: PrismaClient, branch: Pick<PublicBranch, "id">, teacherUserIds: string[], locale: string): Promise<Map<string, string>> {
  return teacherDisplayNames(db, branch.id, teacherUserIds, locale);
}

export async function publicTeacherAt(
  db: Db,
  branch: PublicBranch,
  teacherUserId: string,
  now: Date,
  /** Z12: the page's language — teachers' names are shown in it (the pages pass it). */
  locale: string = "en",
): Promise<(PublicTeacher & { classes: PublicClass[] }) | null> {
  const rows = await db.classGroup.findMany({
    where: publicClassWhere(branch, now, { teacherId: teacherUserId }),
    select: publicClassSelect(branch.id),
    orderBy: [{ createdAt: "desc" }],
    take: CLASSES_PER_BRANCH,
  });
  if (rows.length === 0) return null;
  const [teachers, ratings] = await Promise.all([
    teachersAt(db, branch.id, [teacherUserId], locale),
    teacherRatingAverages(db, [teacherUserId]),
  ]);
  const classes = toPublicClasses(branch.id, rows, teachers, ratings);
  const name = teachers.get(teacherUserId)?.name;
  if (!name || classes.length === 0) return null;
  return {
    teacherUserId,
    name,
    rating: ratings.get(teacherUserId) ?? null,
    classes,
  };
}

/**
 * U9 — the signing-route path for a teacher's photo on their public page, or
 * null (initial avatar). A separate read on purpose: it leaves the teacher
 * page's allowlisted shape (`teacherUserId`, `name`, `rating`, `classes`)
 * exactly as F5 fixed it. Only for a teacher with a listed class at this
 * listed branch (the page itself 404s otherwise), and the route re-checks.
 */
export async function publicTeacherPhotoUrl(db: Db, branch: PublicBranch, teacherUserId: string): Promise<string | null> {
  const teachers = await teachersAt(db, branch.id, [teacherUserId], "en"); // photo only — the name is not read
  return teacherPhotoSrc(branch.id, teacherUserId, teachers.get(teacherUserId)?.photoKey);
}

// ── Images (U9) ─────────────────────────────────────────────────────────────

/**
 * The stored object a guest may be shown for a listed class (`/api/class-images`):
 * the cover, else the teacher's photo at the branch. `null` unless the branch is
 * listed (`LISTED_BRANCH`) **and** the class is itself listed —
 * so unlisting a branch or a class stops its image within the route's cache.
 */
export async function publicClassImage(
  db: Db,
  centerId: string,
  classId: string,
  now: Date,
): Promise<ClassImage | null> {
  const row = await db.center.findFirst({
    where: publicBranchWhere({ id: centerId }),
    select: PUBLIC_BRANCH_SELECT,
  });
  if (!row) return null;
  const branch = toPublicBranch(row);
  const cls = await db.classGroup.findFirst({
    where: publicClassWhere(branch, now, { id: classId }),
    select: { coverKey: true, teacherId: true },
  });
  if (!cls) return null;
  const teachers = await teachersAt(db, branch.id, [cls.teacherId], "en"); // photo only — the name is not read
  return pickClassImage({ coverKey: cls.coverKey, teacherPhotoKey: teachers.get(cls.teacherId)?.photoKey });
}

/**
 * A teacher's photo key at a listed branch for a guest (`/api/teacher-photos`):
 * only when the teacher has a listed class there — the same rule that keeps
 * `publicTeacherAt` from being a way to probe who works where — or when it is
 * the photo their own public profile shows (BUG4).
 */
export async function publicTeacherPhotoKey(
  db: Db,
  centerId: string,
  teacherUserId: string,
  now: Date,
): Promise<string | null> {
  const row = await db.center.findFirst({
    where: publicBranchWhere({ id: centerId }),
    select: PUBLIC_BRANCH_SELECT,
  });
  if (!row) return null;
  const branch = toPublicBranch(row);
  const listed = await db.classGroup.findFirst({
    where: publicClassWhere(branch, now, { teacherId: teacherUserId }),
    select: { id: true },
  });
  // Y16 (D-Y16): or an upcoming revision of theirs at this listed branch.
  if (!listed && (await upcomingRevisionsAt(db, branch.id, branch.timeZone, now, { teacherId: teacherUserId })).length === 0) {
    // BUG4 (note 23): or exactly the photo on their public profile, which opens with nothing open.
    return publicProfilePhotoAt(db, branch.id, teacherUserId);
  }
  return (await teachersAt(db, branch.id, [teacherUserId], "en")).get(teacherUserId)?.photoKey ?? null;
}

/** The photo on a teacher's public profile, when it is the one from this branch; null when the profile is hidden. */
async function publicProfilePhotoAt(db: Db, centerId: string, teacherUserId: string): Promise<string | null> {
  const settings = await teacherProfileSettings(db, teacherUserId);
  if (!settings.visible) return null;
  const centerIds = await teacherBranchIds(db, teacherUserId, publicBranchWhere());
  const candidates = await Promise.all(
    centerIds.map(async (id) => {
      const membership = await teacherMembershipAt(db, id, teacherUserId);
      return membership ? { centerId: id, membershipId: membership.id, photoKey: membership.photoKey } : null;
    }),
  );
  const photo = pickProfilePhoto(
    candidates.filter((entry): entry is NonNullable<typeof entry> => entry !== null),
    settings.photoMembershipId,
  );
  return photo?.centerId === centerId ? photo.photoKey : null;
}

// ── Filter options ──────────────────────────────────────────────────────────

/**
 * Y15 — the Branch filter's options on Explore's class search: every listed
 * branch (the same rule as the branch list), by name. Slug and names only.
 */
export async function publicBranchOptions(db: Db): Promise<{ slug: string; name: string; nameEn: string | null }[]> {
  return db.center.findMany({
    where: publicBranchWhere(),
    select: { slug: true, name: true, nameEn: true },
    orderBy: { name: "asc" },
  });
}

const CATALOG_OPTION_SELECT = { id: true, nameAr: true, nameEn: true } as const;

/**
 * The active global catalog, for the system → grade → subject filters (M13: one
 * id means the same everywhere): grades in their order, each subject once. With
 * a listed branch chosen (`branchSlug`), each subject carries that branch's
 * limits (AA4), so the filter never offers what it does not teach there.
 */
export async function publicFilterOptions(db: Db, branchSlug?: string) {
  const branch = branchSlug
    ? await db.center.findFirst({ where: publicBranchWhere({ slug: branchSlug }), select: { id: true } })
    : null;
  const [systems, subjects, grades, scopes] = await Promise.all([
    db.catalogEducationSystem.findMany({ where: { active: true }, select: CATALOG_OPTION_SELECT }),
    db.catalogSubject.findMany({ where: { active: true }, select: CATALOG_OPTION_SELECT }),
    db.catalogGrade.findMany({
      where: { active: true },
      select: CATALOG_OPTION_SELECT,
      orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }, { id: "asc" }],
    }),
    branch ? centerSubjectScopes(db, branch.id) : null,
  ]);
  return {
    systems,
    subjects: subjects.map((subject) => ({ ...subject, scopes: scopes?.get(subject.id) ?? [] })),
    grades,
  };
}

// ── Revisions (Y16, D-Y16) ──────────────────────────────────────────────────

/**
 * A listed branch's upcoming revision as a guest may see it: date and time,
 * the title of a one-time revision, the subject and grade (this branch's own
 * names), the teacher (the branch's own name for them, rule 4), the price,
 * the booking mode and the seats as a status. The read itself is
 * `lib/db/revisions.ts`'s allowlisted select; nothing else is added here.
 */
export type PublicRevision = {
  id: string;
  /** BUG7 — a revision or an exam (the card's badge). */
  kind: RevisionListing["kind"];
  date: Date;
  startTime: string;
  endTime: string;
  title: string | null;
  subject: RevisionListing["subject"];
  grade: RevisionListing["grade"];
  educationSystem: RevisionListing["educationSystem"];
  teacherUserId: string;
  teacherName: string;
  /** Piastres — the revision's own price. */
  price: number;
  bookingMode: RevisionListing["bookingMode"];
  seats: SeatStatus;
};

export type PublicRevisionWithBranch = PublicRevision & { branch: PublicBranch };

export type PublicRevisionFilters = Pick<RevisionFilters, "subjectId" | "gradeId" | "educationSystemId" | "date" | "teacherId"> & {
  /** A listed branch's slug: that branch only. */
  branch?: string;
};

function toPublicRevisions(rows: RevisionListing[], teachers: Map<string, TeacherAt>): PublicRevision[] {
  return rows
    .filter((row) => teachers.has(row.teacherUserId))
    .map((row) => ({
      id: row.id,
      kind: row.kind,
      date: row.date,
      startTime: row.startTime,
      endTime: row.endTime,
      title: row.title,
      subject: row.subject,
      grade: row.grade,
      educationSystem: row.educationSystem,
      teacherUserId: row.teacherUserId,
      teacherName: teachers.get(row.teacherUserId)?.name ?? "",
      price: row.price,
      bookingMode: row.bookingMode,
      seats: row.seats,
    }));
}

/** One listed branch's upcoming revisions (its page). */
export async function publicRevisionsForBranch(
  db: Db,
  branch: PublicBranch,
  now: Date,
  filters: Omit<PublicRevisionFilters, "branch"> = {},
  /** Z12: the page's language — teachers' names are shown in it (the pages pass it). */
  locale: string = "en",
): Promise<PublicRevision[]> {
  const rows = await upcomingRevisionsAt(db, branch.id, branch.timeZone, now, filters);
  const teachers = await teachersAt(db, branch.id, [...new Set(rows.map((row) => row.teacherUserId))], locale);
  return toPublicRevisions(rows, teachers);
}

/**
 * Explore's Revisions tab: every listed branch's upcoming revisions matching
 * the filters — a union of per-branch scoped reads, soonest first.
 */
export async function searchPublicRevisions(
  db: Db,
  now: Date,
  filters: PublicRevisionFilters,
  /** Z12: the page's language (teachers' names). */
  locale: string = "en",
): Promise<PublicRevisionWithBranch[]> {
  const branches = await db.center.findMany({
    where: publicBranchWhere(filters.branch ? { slug: filters.branch } : {}),
    select: PUBLIC_BRANCH_SELECT,
    orderBy: { name: "asc" },
  });
  const perBranch = await mapWithConcurrency(branches.map(toPublicBranch), EXPLORE_CENTER_CONCURRENCY, async (branch) =>
    (await publicRevisionsForBranch(db, branch, now, filters, locale)).map((item) => ({ ...item, branch })),
  );
  return perBranch
    .flat()
    .sort((a, b) => a.date.getTime() - b.date.getTime() || a.startTime.localeCompare(b.startTime));
}

/** One upcoming revision at a listed branch, or `null`. */
export async function publicRevisionById(
  db: Db,
  branch: PublicBranch,
  sessionId: string,
  now: Date,
  /** Z12: the page's language — teachers' names are shown in it (the pages pass it). */
  locale: string = "en",
): Promise<PublicRevision | null> {
  if (!sessionId || sessionId.length > 64) return null;
  const row = await upcomingRevisionById(db, branch.id, branch.timeZone, sessionId, now);
  if (!row) return null;
  const teachers = await teachersAt(db, branch.id, [row.teacherUserId], locale);
  return toPublicRevisions([row], teachers)[0] ?? null;
}

// ── Teacher profiles (Y16, D-Y16) ───────────────────────────────────────────

/** Which of these teachers have hidden their profile — their links stay per branch. */
export function hiddenPublicProfiles(db: Db, teacherUserIds: string[]): Promise<Set<string>> {
  return hiddenTeacherProfiles(db, teacherUserIds);
}

export type PublicTeacherProfile = {
  teacherUserId: string;
  /** The account's own name (the platform-wide default the teacher set). */
  name: string;
  bio: string | null;
  /** The signing route's path for the chosen branch photo, or null (initials). */
  photoUrl: string | null;
  /** Platform-wide average out of 5, or null — never a count. */
  rating: number | null;
  /** Each listed branch where they have an open class or an upcoming revision. */
  branches: { branch: PublicBranch; classes: PublicClass[]; revisions: PublicRevision[] }[];
};

/**
 * A teacher's public profile on Explore: `null` when they hid it, or when they
 * are active at no listed branch. BUG4 (note 23, D-BUG4-11): with nothing open
 * it is a page that says so, no longer a 404 — a teacher a branch has just
 * added could not open their own. It names the branches with something open and
 * no other, so it still does not say who works where. Listed branches only
 * (`publicBranchWhere`, so `BRANCH_ONLY`); one scoped read set per branch.
 */
export async function publicTeacherProfile(
  db: Db,
  teacherUserId: string,
  now: Date,
  /** Z12: the page's language — teachers' names are shown in it (the pages pass it). */
  locale: string = "en",
): Promise<PublicTeacherProfile | null> {
  if (!teacherUserId || teacherUserId.length > 64) return null;
  const settings = await teacherProfileSettings(db, teacherUserId);
  if (!settings.visible) return null;
  const centerIds = await teacherBranchIds(db, teacherUserId, publicBranchWhere());
  if (centerIds.length === 0) return null;
  return buildTeacherProfile(db, teacherUserId, settings, centerIds, now, locale);
}

/**
 * BUG4 (note 23): the same page for its own teacher while nobody else can open
 * it — they hid it, or no branch of theirs is listed. `teacherUserId` must be
 * the signed-in reader's own id: the pages ask only after comparing the two.
 */
export async function ownTeacherProfilePreview(
  db: Db,
  teacherUserId: string,
  now: Date,
  locale: string = "en",
): Promise<{ profile: PublicTeacherProfile; why: ProfilePreviewReason } | null> {
  const settings = await teacherProfileSettings(db, teacherUserId);
  const centerIds = await teacherBranchIds(db, teacherUserId, publicBranchWhere());
  // An account that teaches at no branch has no profile to preview.
  if (centerIds.length === 0 && (await teacherBranchIds(db, teacherUserId, {})).length === 0) return null;
  const profile = await buildTeacherProfile(db, teacherUserId, settings, centerIds, now, locale);
  return profile ? { profile, why: settings.visible ? "notListed" : "hidden" } : null;
}

async function buildTeacherProfile(
  db: Db,
  teacherUserId: string,
  settings: TeacherProfileSettings,
  centerIds: string[],
  now: Date,
  locale: string,
): Promise<PublicTeacherProfile | null> {
  const rows = await db.center.findMany({
    where: publicBranchWhere({ id: { in: centerIds } }),
    select: PUBLIC_BRANCH_SELECT,
    orderBy: { name: "asc" },
  });

  const perBranch = await mapWithConcurrency(rows.map(toPublicBranch), EXPLORE_CENTER_CONCURRENCY, async (branch) => {
    const [classRows, revisions, membership] = await Promise.all([
      db.classGroup.findMany({
        where: publicClassWhere(branch, now, { teacherId: teacherUserId }),
        select: publicClassSelect(branch.id),
        orderBy: [{ createdAt: "desc" }],
        take: CLASSES_PER_BRANCH,
      }),
      publicRevisionsForBranch(db, branch, now, { teacherId: teacherUserId }, locale),
      teacherMembershipAt(db, branch.id, teacherUserId),
    ]);
    const teachers = await teachersAt(db, branch.id, [teacherUserId], locale);
    return { branch, classRows, teachers, revisions, membership };
  });

  const ratings = await teacherRatingAverages(db, [teacherUserId]);
  const branches = perBranch
    .map(({ branch, classRows, teachers, revisions }) => ({
      branch,
      classes: toPublicClasses(branch.id, classRows, teachers, ratings),
      revisions,
    }))
    .filter((entry) => entry.classes.length > 0 || entry.revisions.length > 0);

  // BUG4: any listed branch they are active at may give the photo — the one
  // `publicTeacherPhotoKey` serves a guest.
  const photo = pickProfilePhoto(
    perBranch
      .filter((entry) => entry.membership)
      .map((entry) => ({
        centerId: entry.branch.id,
        membershipId: entry.membership!.id,
        photoKey: entry.membership!.photoKey,
      })),
    settings.photoMembershipId,
  );
  const name = await teacherAccountName(db, teacherUserId, locale);
  if (!name) return null;
  return {
    teacherUserId,
    name,
    bio: settings.bio,
    photoUrl: photo ? teacherPhotoSrc(photo.centerId, teacherUserId, photo.photoKey) : null,
    rating: ratings.get(teacherUserId) ?? null,
    branches,
  };
}
