/**
 * Demo seed (P1) — a realistic, wholly fictional world to sign into and click
 * through. Run with:  npm run db:seed
 *
 * Read `docs/dev-accounts.md` for every sign-in (all `@<SEED_EMAIL_DOMAIN>`,
 * default `example.com`; the password of each is `SEED_PASSWORD`). Run
 * `npm run seed:preflight` first - it finds Auth problems before the wipe.
 *
 * **How it writes.** Every record goes through the real data-layer function
 * that owns it — never a shortcut around a rule:
 *   - a centre's floor (settings + permission baseline + payment methods) is
 *     `provisionCenterBaseline`, the same function Super Admin provisioning
 *     calls (`createCenterWithSettings`). The previous seed built centres with
 *     a bare `center.upsert` and forgot the baseline, so its Owner saw only the
 *     Dashboard — P1's root cause (docs/03-build-order.md P1);
 *   - catalog rows: `createCatalogEntry` (platform-admin write, audited);
 *   - classes and their sessions: the R4 engine (`createClassWithSessions`);
 *     extra / one-time sessions: `createManualSession` / `createOneOffSession`;
 *   - teachers: `createTeacherMembership` (identity-matching, one User per person);
 *   - attendance / payments: `createAttendance` / `recordPayment` — money is
 *     frozen by `lib/money.ts` at the instant it is recorded. Past history is
 *     the scripts-only `historicalBackfill` option (those days have ended; the
 *     live path would refuse them), then closed by the real `closeSession`;
 *   - settlements, reservations, ratings, family links: their own modules
 *     (F3: a link is a real code issued and accepted through lib/db/parents.ts;
 *     the two dev-only waiting codes are the one fixture write, below).
 * The only direct writes are rows with no writer in `lib/db` (rooms, the public
 * holidays — written before any class exists, so they cancel nothing —
 * expenses, catalog selections, change requests) — written in the exact shape
 * the app's own actions write them. Y6's demo holiday is added through
 * `addHoliday`, the real writer, so it cancels and tags its day.
 *
 * **X1** adds the W1–W10 world — premium, assistants, PERSONAL workspaces,
 * exams and homework, notices, the role switcher's account — in its own
 * phase, `prisma/seed-data/w-world.ts`, through the W writers (its few direct
 * writes are listed and commented there).
 *
 * Auth users are created/updated through the Supabase admin API for the seed's
 * own fixed list only (`prisma/seed-data/auth.ts`) - and the very first thing
 * the seed does, before any database write, is the same Auth preflight
 * `npm run seed:preflight` runs, so a problem fails fast instead of half-seeding.
 *
 * **Idempotent and resumable.** Every phase finds what it would create and
 * skips it, and the long ones (the five-week history, today's live session,
 * settlements, expenses, reservations) make progress per item, so a run that
 * dies half-way (a dropped connection, Ctrl-C) is simply run again: finished
 * sessions are left alone, an interrupted one is picked up where it stopped.
 * Nothing is ever deleted to make a re-run work (money is append-only).
 */
import { Prisma, PrismaClient } from "@prisma/client";
import type {
  CenterPaymentMethod,
  ClassGroup,
  Center,
  Room,
  Role,
  User,
} from "@prisma/client";

import { createAttendance, changeAttendanceStatus } from "../lib/db/attendance.ts";
import {
  createClassWithSessions,
  createManualSession,
  createOneOffSession,
  deactivateClass,
  updateClassWithSessions,
} from "../lib/db/class-sessions.ts";
import { createPaymentMethod, listActivePaymentMethods } from "../lib/db/payment-methods.ts";
import { createTeacherMembership } from "../lib/db/teacher-membership.ts";
import { STAFF_INVITE_TTL_DAYS, issueStaffInvitation, setStaffMembershipActive } from "../lib/db/staff-membership.ts";
import { createPerson } from "../lib/db/identity.ts";
import {
  acceptFamilyCode,
  familyCodeHint,
  hashFamilyCode,
  issueBranchCode,
  issueStudentInvitation,
} from "../lib/db/parents.ts";
import { transitionCenterLifecycle } from "../lib/db/platform.ts";
import { recordPayment, writePaymentRecordAudit, type PaymentDiscountChoice } from "../lib/db/payments.ts";
import {
  createWorkbook,
  payWorkbookTeacher,
  recordStockMovement,
  sellWorkbook,
  workbookFiguresFor,
} from "../lib/db/workbooks.ts";
import { attachSessionWorkbook, sellSessionWorkbooksOrThrow } from "../lib/db/session-workbooks.ts";
import { setSessionDiscount } from "../lib/db/discounts.ts";
import type { DiscountInput, PaidWithInput } from "../lib/money.ts";
import { auditRowData, writeAuditRow } from "../lib/db/audit-row.ts";
import { setDefaultSubject } from "../lib/db/account.ts";
import { pickStarterGrades, setSubjectScope } from "../lib/db/catalog.ts";
import { provisionCenterBaseline } from "../lib/db/provision.ts";
import { confirmReservation, reserveOrEnroll, rejectReservation } from "../lib/db/reservations.ts";
import { submitSessionRating } from "../lib/db/ratings.ts";
import { linkRooms, writeSessionExtraRooms } from "../lib/db/room-sets.ts";
import {
  closeEndedSessions,
  closeSession,
  runInTransaction,
  WRITE_TRANSACTION_OPTIONS,
} from "../lib/db/session-lifecycle.ts";
import { confirmBooking, requestBooking } from "../lib/db/session-bookings.ts";
import { saveTeacherPublicProfile } from "../lib/db/teacher-profiles.ts";
import { cancelSession, rescheduleSession } from "../lib/db/sessions.ts";
import { addHoliday } from "../lib/db/holidays.ts";
import { saveSpecialDays, saveWeeklyHours } from "../lib/db/branch-hours.ts";
import { answerSessionRequest } from "../lib/db/request-offers.ts";
import { setAccountGrade } from "../lib/db/account-study.ts";
import { banUser } from "../lib/db/admin-users.ts";
import { publishAnnouncement } from "../lib/db/announcements.ts";
import { addAdminNote } from "../lib/db/admin-notes.ts";
import {
  premiumMonthlyPrice,
  recordOrganizationPayment,
  setOrganizationBillingPlan,
  setPremiumMonthlyPrice,
  voidPlatformPayment,
  type PaymentInput,
} from "../lib/db/billing.ts";
import { addMonthsToDay, billingToday, firstDueDay, shiftDay } from "../lib/billing.ts";
import { updateCatalogEntry } from "../lib/db/catalog-admin.ts";
import { pendingYearPrompt, recordYearDecision } from "../lib/db/school-year.ts";
import {
  approveSettlement,
  createPeriodSettlement,
  payTeacherForSession,
} from "../lib/db/settlements.ts";
import { claimStudentCode } from "../lib/db/students.ts";
import { createTerm } from "../lib/db/terms.ts";
import {
  DEFAULT_TIMEZONE,
  addDays,
  dateKey,
  todayInTimezone,
  zonedClock,
  zonedDateTimeToUtc,
} from "../lib/scheduling.ts";
import { expectedAt } from "../lib/expected-at.ts";
import { cardLayoutDocumentSchema } from "../lib/validation/settings.ts";
import { ADDRESS_MAX, parseMapUrl } from "../lib/map-url.ts";
import { MAX_TEACHER_VISIBILITY_DAYS } from "../lib/db/visibility.ts";
import { seedMedia } from "./seed-data/z-media.ts";

import { SeedAuth, offlineAuth, projectRefOf, runAuthPreflight, type AuthPort } from "./seed-data/auth.ts";
import { productionTargetReason } from "./seed-data/production-refs.ts";
import { SEED_EMAIL_DOMAIN, mail } from "./seed-data/domain.ts";
import { ensureCatalog, gradeNumber, type Catalog, type SystemKey } from "./seed-data/catalog.ts";
import { PhoneBook, dayOf, hashString, hhmm, makeRng, pool, toMinutes } from "./seed-data/helpers.ts";
import { arabicNameFor, bilingualName, generatePerson, parentFirstName } from "./seed-data/names.ts";
import { seedWWorld } from "./seed-data/w-world.ts";
import { classRequestPayload, sessionRequestPayload } from "../lib/teacher-requests.ts";
import { fileScheduleRequest } from "../lib/db/schedule-requests.ts";
import { normalizePhone } from "../lib/phone.ts";
import {
  BANNED_USER,
  BRANCHES,
  DEV_FAMILY_CODES,
  DEV_Y_BAN,
  DEV_Y_BILLING,
  DEV_Y_ANNOUNCEMENTS,
  DEV_Y_NOTE,
  DEV_Y_CLASH,
  DEV_Y_GRADE_WARNING,
  DEV_Y_OVER_CAPACITY,
  DEV_Z_LATE_JOINER,
  DEV_Z_LINK_TARGETS,
  DEV_Y_YEAR_END,
  DEV_Y_HOLIDAY,
  DEV_Y_OWNER_INVITE,
  DISCOVER_STUDENT,
  ORGANIZATIONS,
  PARENTS,
  PLATFORM_ADMIN,
  TEACHERS,
  ZERO_CENTRE_TEACHER,
  seedAccounts,
  type BranchDef,
  type BranchKey,
  type ClassDef,
  type PersonDef,
  type StaffDef,
  type StudentSpecial,
  type TermKey,
} from "./seed-data/plan.ts";

const prisma = new PrismaClient();
const phones = new PhoneBook();

const line = (text = "") => console.log(text);

// ── Guards ───────────────────────────────────────────────────────────────────

/** A database on this machine (a throwaway one for a dry run), never a Supabase project. */
function isLocalDatabase(): boolean {
  try {
    const host = new URL(process.env.DATABASE_URL ?? "").hostname;
    return host === "localhost" || host === "127.0.0.1" || host === "::1";
  } catch {
    return false;
  }
}

/** Returns "local" for a throwaway local database (Supabase Auth is then skipped entirely). */
function guardEnvironment(): "dev" | "local" {
  // This seed signs in real-looking accounts with one shared password and
  // writes thousands of rows. It must only ever run against the dev project
  // - or a database on this machine, where it touches no Supabase Auth at all.
  if (isLocalDatabase()) return "local";
  // SEC-70: a committed production denylist and the production deployment's
  // own environment refuse first — no .env value can talk past them.
  const production = productionTargetReason();
  if (production) throw new Error(`Refusing to seed: ${production}.`);
  const devRef = process.env.DEV_PROJECT_REF?.trim();
  const ref = projectRefOf(process.env.DATABASE_URL);
  if (!devRef || !ref || ref !== devRef) {
    throw new Error(
      "Refusing to seed: DATABASE_URL's project ref does not equal DEV_PROJECT_REF (or one is unset). The demo seed only runs against the dev project.",
    );
  }
  return "dev";
}

// ── Terms, holidays, the clock ───────────────────────────────────────────────

type TermWindow = { name: string; startDate: Date; endDate: Date };

/**
 * The academic year the demo runs in: Term 1 late September → mid January,
 * Term 2 February → end of May, "Full year" spanning both. From June on the
 * year that is about to start; before it, the one in progress.
 */
function academicTerms(today: Date): Record<TermKey, TermWindow> {
  const startYear = today.getUTCMonth() >= 5 ? today.getUTCFullYear() : today.getUTCFullYear() - 1;
  return {
    T1: { name: "Term 1", startDate: dayOf(startYear, 9, 26), endDate: dayOf(startYear + 1, 1, 14) },
    T2: { name: "Term 2", startDate: dayOf(startYear + 1, 2, 1), endDate: dayOf(startYear + 1, 5, 31) },
    FULL: { name: "Full year", startDate: dayOf(startYear, 9, 26), endDate: dayOf(startYear + 1, 5, 31) },
  };
}

/** Orthodox Easter (Gregorian date) — Meeus' Julian algorithm + 13 days (valid 1900–2099). */
function orthodoxEaster(year: number): Date {
  const a = year % 4;
  const b = year % 7;
  const c = year % 19;
  const d = (19 * c + 15) % 30;
  const e = (2 * a + 4 * b - d + 34) % 7;
  const month = Math.floor((d + e + 114) / 31);
  const day = ((d + e + 114) % 31) + 1;
  return addDays(dayOf(year, month, day), 13);
}

type HolidayDef = { date: Date; name: string };

/**
 * Egyptian public holidays inside [from, to]. Fixed-date ones are exact;
 * Sham El-Nessim follows Orthodox Easter (computed, exact). The Islamic
 * holidays follow the lunar calendar and are sighting-dependent, so each is
 * labelled "(approx.)" and only listed for the years whose dates are known to
 * within a day — otherwise they are simply left out.
 */
function holidaysBetween(from: Date, to: Date): HolidayDef[] {
  const years = new Set<number>();
  for (let y = from.getUTCFullYear(); y <= to.getUTCFullYear(); y += 1) years.add(y);

  const all: HolidayDef[] = [];
  for (const year of years) {
    all.push(
      { date: dayOf(year, 1, 7), name: "Coptic Christmas" },
      { date: dayOf(year, 1, 25), name: "Revolution Day (January 25)" },
      { date: dayOf(year, 4, 25), name: "Sinai Liberation Day" },
      { date: dayOf(year, 5, 1), name: "Labour Day" },
      { date: dayOf(year, 6, 30), name: "June 30 Revolution" },
      { date: dayOf(year, 7, 23), name: "July 23 Revolution" },
      { date: dayOf(year, 10, 6), name: "Armed Forces Day" },
      { date: addDays(orthodoxEaster(year), 1), name: "Sham El-Nessim" },
    );
  }
  // Islamic holidays, approximate (±1 day depending on the moon sighting).
  const islamic: HolidayDef[] = [
    ...[0, 1, 2].map((i) => ({ date: dayOf(2027, 3, 9 + i), name: "Eid al-Fitr (approx.)" })),
    ...[0, 1, 2, 3].map((i) => ({ date: dayOf(2027, 5, 16 + i), name: "Eid al-Adha (approx.)" })),
    { date: dayOf(2027, 6, 6), name: "Islamic New Year (approx.)" },
    { date: dayOf(2027, 8, 14), name: "Prophet's Birthday (approx.)" },
    ...[0, 1, 2].map((i) => ({ date: dayOf(2028, 2, 26 + i), name: "Eid al-Fitr (approx.)" })),
    ...[0, 1, 2, 3].map((i) => ({ date: dayOf(2028, 5, 5 + i), name: "Eid al-Adha (approx.)" })),
    { date: dayOf(2026, 8, 25), name: "Prophet's Birthday (approx.)" },
  ];
  all.push(...islamic);

  const seen = new Set<string>();
  return all
    .filter((holiday) => holiday.date >= from && holiday.date <= to)
    .filter((holiday) => {
      const key = dateKey(holiday.date);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .sort((x, y) => x.date.getTime() - y.date.getTime());
}

// ── People ───────────────────────────────────────────────────────────────────

let auth: AuthPort;

async function linkAuth(user: User, def: PersonDef, isPlatformAdmin = false): Promise<User> {
  // Only the seed's fixed account list ever touches Supabase Auth - a person
  // with a seed-domain address who is not on it is a plain app-side User.
  if (!def.email || !auth.has(def.email)) return user;
  const authId = await auth.ensure({
    email: def.email,
    ...bilingualName(def.first, def.last),
    locale: def.locale ?? "en",
    // D-21 (a): the platform admin signs in with SEED_ADMIN_PASSWORD.
    admin: isPlatformAdmin,
  });
  // Seed accounts are created confirmed (`email_confirm: true`), so the app
  // row carries the stamp too (SEC-2a: REQUIRE_EMAIL_CONFIRMATION reads it).
  // GO2 (D-GO2-9): so does its phone — while phone codes are on, only a confirmed
  // one signs in, links a child or can be invited to a private class.
  const phoneSettled = !user.phone || user.phoneConfirmedAt !== null;
  return user.authId === authId && user.emailVerifiedAt && phoneSettled
    ? user
    : prisma.user.update({
        where: { id: user.id },
        data: {
          authId,
          emailVerifiedAt: user.emailVerifiedAt ?? new Date(),
          ...(phoneSettled ? {} : { phoneConfirmedAt: new Date() }),
        },
      });
}

/** A global `User` for this person — found by email/phone, else created (one User per person). */
async function ensurePerson(
  def: PersonDef,
  options: { phone?: boolean; isPlatformAdmin?: boolean } = {},
): Promise<User> {
  const phone = options.phone === false ? null : phones.forKey(def.key);
  let user =
    (def.email ? await prisma.user.findUnique({ where: { email: def.email.toLowerCase() } }) : null) ??
    (phone ? await prisma.user.findUnique({ where: { phone: phone.canonical } }) : null);
  if (!user) {
    user = await createPerson(
      {
        // Z12 (D-Z12): both names, English and Arabic.
        ...bilingualName(def.first, def.last),
        email: def.email ?? null,
        phone: phone?.raw ?? null,
        altPhone: null,
        locale: def.locale ?? "en",
      },
      prisma,
    );
  }
  if (options.isPlatformAdmin && !user.isPlatformAdmin) {
    user = await prisma.user.update({ where: { id: user.id }, data: { isPlatformAdmin: true } });
  }
  return linkAuth(user, def, options.isPlatformAdmin === true);
}

/** Through the app's own audit writer, so a seeded row obeys D-20 too. */
async function audit(
  centerId: string | null,
  actorUserId: string | null,
  action: string,
  entityType: string,
  entityId: string,
  after?: Prisma.InputJsonValue,
) {
  await writeAuditRow(prisma, { centerId, actorUserId, action, entityType, entityId, after });
}

// ── One centre ───────────────────────────────────────────────────────────────

type ClassRow = {
  def: ClassDef;
  group: ClassGroup;
  roomId: string;
  extraRoomIds: string[];
};

type StudentRow = {
  key: string;
  userId: string;
  profileId: string;
  gradeId: string | null;
  /** AA4: the same grade in another system is another year group. */
  educationSystemId: string | null;
  email: string | null;
  login: boolean;
};

type Centre = {
  branch: BranchDef;
  center: Center;
  tz: string;
  ownerId: string | null;
  managerId: string | null;
  receptionistId: string | null;
  /** Whoever acts for the centre in actions that need a staff actor. */
  actorId: string;
  teacherIds: Record<string, string>;
  rooms: Room[];
  methods: CenterPaymentMethod[];
  classes: ClassRow[];
  students: StudentRow[];
};

const orgIds = new Map<string, string>();

async function ensureOrganization(orgKey: string): Promise<string> {
  const known = orgIds.get(orgKey);
  if (known) return known;
  const def = ORGANIZATIONS[orgKey];
  const existing = await prisma.organization.findFirst({ where: { name: def.name } });
  // F1: a re-run puts the demo limit back too (an organization the migration
  // backfilled to its branch count, or one an admin edited while testing).
  const org = existing
    ? existing.maxBranches === def.maxBranches
      ? existing
      : await prisma.organization.update({ where: { id: existing.id }, data: { maxBranches: def.maxBranches } })
    : await prisma.organization.create({ data: def });
  orgIds.set(orgKey, org.id);
  return org.id;
}

const NASR_CITY_CARD_LAYOUT = {
  version: 1,
  background: "#0f2a1d",
  headerBand: true,
  accent: "#166534",
  footer: "#f59e0b",
  elements: {
    logo: { x: 6, y: 8, width: 13 },
    centerName: {
      x: 28,
      y: 10,
      width: 66,
      fontSize: 15,
      weight: 700,
      color: "#fde68a",
      align: "start",
      family: "serif",
      text: "Center 60 · Nasr City",
    },
    studentName: {
      x: 36,
      y: 40,
      width: 36,
      fontSize: 16,
      weight: 700,
      color: "#ffffff",
      align: "center",
      family: "system",
    },
    grade: { x: 36, y: 56, width: 36, fontSize: 12, color: "#bbf7d0", align: "center" },
    studentCode: { x: 36, y: 68, fontSize: 12, weight: 600 },
    qr: { x: 74, y: 46, width: 20 },
  },
};

/**
 * Seed-only options a branch carries beyond the blueprint (`plan.ts`). R9: the
 * Nasr City branch gets a styled ID card (solid background, header band,
 * custom bottom line and branch text, per-text style); Downtown keeps the
 * default card on purpose so the old and new looks are both on screen.
 * `npm run check:card-layout` reads this literal and proves it valid.
 */
const BRANCH_EXTRAS: Partial<Record<BranchKey, { cardLayout?: unknown; location?: { address: string; mapUrl: string } }>> = {
  // Y15 (D-Y15): an address and a Google Maps link on Downtown and Nasr City;
  // the other seeded branches keep none, so a "not set" branch page shows too.
  downtown: {
    location: {
      address: "15 Talaat Harb St, Downtown, Cairo",
      mapUrl: "https://www.google.com/maps/search/?api=1&query=Talaat+Harb+Street+Downtown+Cairo",
    },
  },
  nasrcity: {
    cardLayout: NASR_CITY_CARD_LAYOUT,
    location: {
      address: "42 Abbas El-Akkad St, Nasr City, Cairo",
      mapUrl: "https://www.google.com/maps/search/?api=1&query=Abbas+El-Akkad+Street+Nasr+City+Cairo",
    },
  },
};


async function seedCentre(
  branch: BranchDef,
  catalog: Catalog,
  terms: Record<TermKey, TermWindow>,
  holidays: HolidayDef[],
): Promise<Centre> {
  line(`\n■ ${branch.name}  [${branch.lifecycle}]`);

  // The centre row — created once, never rewritten (its lifecycle is the
  // platform admin's to change).
  let center = await prisma.center.findUnique({ where: { slug: branch.slug } });
  if (!center) {
    center = await prisma.center.create({
      data: {
        slug: branch.slug,
        name: branch.name,
        nameEn: branch.name,
        themeColor: branch.themeColor,
        lifecycleState: branch.lifecycle === "SUSPENDED" ? "ACTIVE" : branch.lifecycle,
        organizationId: await ensureOrganization(branch.orgKey),
      },
    });
  }

  // THE floor every centre stands on — settings, the permission baseline and
  // the default payment methods — from the one function that owns it.
  const report = await prisma.$transaction((tx) => provisionCenterBaseline(tx, center!.id), WRITE_TRANSACTION_OPTIONS);
  line(
    `  baseline: settings ${report.settingsCreated ? "created" : "present"}, +${report.grantsCreated} grant row(s), +${report.paymentMethodsCreated} payment method(s)`,
  );

  if (branch.lifecycle === "SUSPENDED" && center.lifecycleState !== "SUSPENDED") {
    const moved = await transitionCenterLifecycle(prisma, center.id, "SUSPENDED");
    if (!moved.ok) throw new Error(`Could not suspend ${branch.name}: ${moved.error}`);
    center = moved.center;
  }

  // Per-branch configuration on top of the baseline.
  await prisma.centerSettings.update({
    where: { centerId: center.id },
    data: {
      centerDataVisibilityDays: branch.centerDataVisibilityDays,
      teacherDataVisibilityDays: Math.min(branch.centerDataVisibilityDays, MAX_TEACHER_VISIBILITY_DAYS),
    },
  });
  const extras = BRANCH_EXTRAS[branch.key];
  if (extras?.cardLayout !== undefined) {
    const settings = await prisma.centerSettings.findUniqueOrThrow({ where: { centerId: center.id } });
    // Only while the branch has no layout of its own, and only if it passes the real schema.
    if (settings.cardLayout === null) {
      const layout = cardLayoutDocumentSchema.parse(extras.cardLayout);
      await prisma.centerSettings.update({
        where: { centerId: center.id },
        data: { cardLayout: layout as Prisma.InputJsonValue },
      });
      line("  styled ID card layout");
    }
  }
  if (extras?.location) {
    // Y15: only while the branch has neither of its own — a value someone set stays.
    const settings = await prisma.centerSettings.findUniqueOrThrow({ where: { centerId: center.id } });
    if (settings.address === null && settings.mapUrl === null) {
      const map = parseMapUrl(extras.location.mapUrl);
      if (!map.ok || extras.location.address.length > ADDRESS_MAX) throw new Error(`Bad seed location for ${branch.name}`);
      await prisma.centerSettings.update({
        where: { centerId: center.id },
        data: { address: extras.location.address, mapUrl: map.url },
      });
      line("  address and map link");
    }
  }
  if (branch.customMethod) {
    const made = await createPaymentMethod(prisma, center.id, branch.customMethod);
    if (made.ok) line(`  + payment method: ${branch.customMethod}`);
  }
  const methods = await listActivePaymentMethods(prisma, center.id);

  // Staff.
  const staffIds: Record<string, string> = {};
  for (const staff of branch.staff) {
    const user = await ensurePerson(staff);
    staffIds[staff.key] = user.id;
    const local = {
      ...bilingualName(staff.first, staff.last),
      email: staff.email ?? null,
      phone: phones.forKey(staff.key).canonical,
    };
    const existing = await prisma.membership.findUnique({
      where: { userId_centerId_role: { userId: user.id, centerId: center.id, role: staff.role as Role } },
    });
    if (!existing) {
      const membership = await prisma.membership.create({
        data: { userId: user.id, centerId: center.id, role: staff.role as Role, joinedAt: new Date(), ...local },
      });
      await audit(center.id, user.id, "membership.create", "Membership", membership.id, { role: staff.role, via: "seed" });
    }
  }
  const byRole = (role: StaffDef["role"]) => {
    // A former (deactivated) member is never the branch's acting staff.
    const found = branch.staff.find((staff) => staff.role === role && !staff.deactivated);
    return found ? staffIds[found.key] : null;
  };
  // Center 60's one Owner lives on Downtown (the org-level widening reaches Nasr City).
  const ownerId =
    byRole("OWNER") ?? (branch.orgKey === "center60" ? await orgOwnerId() : null);
  // Y2 (D-Y02): a former member is deactivated through the real writer (its
  // audit row and the person's ACCESS_CHANGED notice with it) — once: a
  // resumed run finds the row inactive and leaves it.
  for (const staff of branch.staff.filter((item) => item.deactivated)) {
    const membership = await prisma.membership.findUnique({
      where: { userId_centerId_role: { userId: staffIds[staff.key], centerId: center.id, role: staff.role as Role } },
    });
    if (membership?.active && ownerId) {
      await prisma.$transaction((tx) =>
        setStaffMembershipActive(tx, { centerId: center.id, membership, active: false, actorUserId: ownerId }),
        WRITE_TRANSACTION_OPTIONS,
      );
      line(`  - deactivated (former staff): ${staff.email}`);
    }
  }
  const managerId = byRole("MANAGER");
  const receptionistId = byRole("RECEPTIONIST");
  const actorId = managerId ?? ownerId ?? receptionistId ?? Object.values(staffIds)[0];

  // Nothing more to build for a centre that is only a sign-in test bed.
  if (branch.rooms.length === 0) {
    return {
      branch, center, tz: DEFAULT_TIMEZONE, ownerId, managerId, receptionistId, actorId,
      teacherIds: {}, rooms: [], methods, classes: [], students: [],
    };
  }

  // Teachers — the identity-aware path: a person who already exists (the
  // shared and cross-organization teachers) gets a second Membership, never
  // a second User.
  const teacherIds: Record<string, string> = {};
  for (const key of branch.teachers) {
    teacherIds[key] = await addTeacher(center.id, TEACHERS[key], actorId);
  }
  line(`  teachers: ${branch.teachers.length}`);

  // Rooms, joinable pairs.
  const rooms: Room[] = [];
  for (const def of branch.rooms) {
    const existing = await prisma.room.findFirst({ where: { centerId: center.id, name: def.name } });
    rooms.push(existing ?? (await prisma.room.create({ data: { centerId: center.id, ...def } })));
  }
  for (const [a, b] of branch.roomLinks) await linkRooms(prisma, center.id, rooms[a].id, rooms[b].id);
  line(`  rooms: ${rooms.length} (${branch.roomLinks.length} joinable pair${branch.roomLinks.length === 1 ? "" : "s"})`);

  // Terms and holidays.
  for (const key of ["T1", "T2", "FULL"] as const) await createTerm(prisma, center.id, terms[key]);
  await prisma.holiday.createMany({
    data: holidays.map((holiday) => ({ centerId: center!.id, date: holiday.date, name: holiday.name })),
    skipDuplicates: true,
  });

  // The centre's picks from the global catalog — its education systems, the
  // twelve grades and every subject, a few renamed for the centre itself.
  await pickCatalog(center.id, branch, catalog, actorId);
  // BUG3 (note 16): a teacher's default subject at this branch, set once.
  for (const [key, subject] of Object.entries(branch.defaultSubjects ?? {})) {
    await prisma.membership.updateMany({
      where: { centerId: center.id, userId: teacherIds[key], role: "TEACHER", defaultSubjectId: null },
      data: { defaultSubjectId: catalog.subject(subject).id },
    });
  }

  return {
    branch, center, tz: DEFAULT_TIMEZONE, ownerId, managerId, receptionistId, actorId,
    teacherIds, rooms, methods, classes: [], students: [],
  };
}

let cachedOwnerId: string | null = null;
async function orgOwnerId(): Promise<string> {
  if (cachedOwnerId) return cachedOwnerId;
  const owner = await prisma.user.findUniqueOrThrow({ where: { email: mail("owner.center60") } });
  cachedOwnerId = owner.id;
  return owner.id;
}

async function addTeacher(centerId: string, def: PersonDef, actorUserId: string): Promise<string> {
  const phone = phones.forKey(def.key);
  const input = {
    ...bilingualName(def.first, def.last),
    email: def.email ?? null,
    phone: phone.raw,
    altPhone: null,
    locale: def.locale ?? "en",
  };
  const options = { actorUserId, linkUserId: null as string | null, via: "teacher.add" as const, refusePrivileged: false };
  // The identity-lookup limit (D-08: 20 a minute per staff member) stays as it
  // is — it guards who-owns-this-phone lookups in production. The seed just
  // waits out the window instead of stopping (Y24 follow-up).
  const add = async (linkUserId: string | null) => {
    for (let attempt = 1; ; attempt += 1) {
      const outcome = await createTeacherMembership(prisma, centerId, input, { ...options, linkUserId });
      if (outcome.ok || outcome.error !== "rateLimited" || attempt === 3) return outcome;
      line(`  identity-lookup limit reached (D-08) — waiting a minute, then continuing with ${def.first} ${def.last}`);
      await new Promise((resolve) => setTimeout(resolve, 61_000));
    }
  };
  let result = await add(null);
  if (!result.ok && result.error === "matchFound" && result.match) {
    result = await add(result.match.userId);
  }
  let userId: string;
  if (result.ok) userId = result.userId;
  else if (result.error === "alreadyTeacher" && result.match) userId = result.match.userId;
  else throw new Error(`Teacher ${def.first} ${def.last}: ${result.error}`);

  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
  await linkAuth(user, def);
  return userId;
}

async function pickCatalog(centerId: string, branch: BranchDef, catalog: Catalog, actorId: string) {
  const rows: Prisma.CenterCatalogSelectionCreateManyInput[] = [];
  const basePrice: Record<SystemKey, number> = { EG: 12_000, US: 20_000, IG: 24_000 };
  for (const key of branch.systems) {
    const cut = branch.cuts?.[key];
    rows.push({
      centerId,
      kind: "EDUCATION_SYSTEM",
      educationSystemId: catalog.systemIds[key],
      basePrice: basePrice[key],
      defaultShareType: cut?.type ?? null,
      defaultShareValue: cut?.value ?? null,
    });
  }
  // AA4: every branch starts with the twelve grades, as one the admin creates does.
  await pickStarterGrades(prisma, centerId);
  // A branch that teaches something picks every subject; one still being set up picks none.
  if (branch.systems.length > 0) {
    for (const subject of catalog.subjects) rows.push({ centerId, kind: "SUBJECT", subjectId: subject.id });
  }
  await prisma.centerCatalogSelection.createMany({ data: rows, skipDuplicates: true });
  for (const scope of branch.scopes ?? []) {
    const pick = await prisma.centerCatalogSelection.findFirstOrThrow({
      where: { centerId, kind: "SUBJECT", subjectId: catalog.subject(scope.subject).id },
      select: { id: true },
    });
    const limited = await setSubjectScope(prisma, {
      centerId,
      actorUserId: actorId,
      selectionId: pick.id,
      gradeIds: (scope.grades ?? []).map((grade) => catalog.grade(grade).id),
      educationSystemIds: (scope.systems ?? []).map((key) => catalog.systemIds[key]),
    });
    if (!limited.ok) throw new Error(`Where ${scope.subject} is taught: ${limited.error}`);
  }
  for (const rename of branch.renames ?? []) {
    await prisma.centerCatalogSelection.updateMany({
      where: { centerId, kind: "SUBJECT", subjectId: catalog.subject(rename.subject).id },
      data: { displayNameAr: rename.ar ?? null, displayNameEn: rename.en ?? null },
    });
  }
  line(`  catalog picks: 12 grades, ${rows.length} systems and subjects (${branch.systems.join(", ") || "no system yet"})`);
}

// ── Students ─────────────────────────────────────────────────────────────────

type StudentSpec = {
  key: string;
  first: string;
  last: string;
  email: string;
  login: boolean;
  gradeId: string;
  educationSystemId: string;
  parentFirst: string;
  parentLast: string;
  parentPhoneKey: string;
  hasPhone: boolean;
  locale: "ar" | "en";
};

function planStudents(branch: BranchDef, catalog: Catalog): StudentSpec[] {
  const rng = makeRng(hashString(`students:${branch.slug}`));
  const taken = new Set<string>();
  // Names already used by the fixed people are not reused for generated ones.
  for (const special of branch.specials) taken.add(`${special.first} ${special.last}`);
  const tag = branch.key === "downtown" ? "d" : branch.key === "nasrcity" ? "n" : "k";
  const specs: StudentSpec[] = [];

  const parentOf = (special: StudentSpecial) =>
    special.parent === "family" ? PARENTS.family : special.parent === "nokhba" ? PARENTS.nokhba : null;

  for (const special of branch.specials) {
    const parent = parentOf(special);
    const fallbackParent = parentFirstName(rng);
    specs.push({
      key: special.key,
      first: special.first,
      last: special.last,
      email: special.email ?? `${special.first}.${special.last}.${tag}00@${SEED_EMAIL_DOMAIN}`.toLowerCase(),
      login: Boolean(special.email),
      gradeId: catalog.grade(special.grade).id,
      educationSystemId: catalog.systemIds[special.system],
      parentFirst: parent?.first ?? fallbackParent.name,
      parentLast: parent?.last ?? special.last,
      parentPhoneKey: parent?.key ?? `${special.key}:parent`,
      hasPhone: true,
      locale: special.locale ?? "en",
    });
  }

  // Generated students fill each grade's quota (specials count toward it).
  const have = new Map<string, number>();
  for (const special of branch.specials) {
    const k = `${special.system}:${special.grade}`;
    have.set(k, (have.get(k) ?? 0) + 1);
  }
  let index = 1;
  for (const slice of branch.mix) {
    const need = slice.count - (have.get(`${slice.system}:${slice.grade}`) ?? 0);
    for (let n = 0; n < need; n += 1) {
      // Z12 (D-Z12): every generated student has both names (English + Arabic).
      const person = generatePerson(rng, taken);
      const parent = parentFirstName(rng, person.firstName);
      const nn = String(index).padStart(2, "0");
      const key = `${branch.key}:student:${nn}`;
      specs.push({
        key,
        first: person.firstName,
        last: person.lastName,
        email: `${person.slug}.${tag}${nn}@${SEED_EMAIL_DOMAIN}`,
        login: false,
        gradeId: catalog.grade(slice.grade).id,
        educationSystemId: catalog.systemIds[slice.system],
        parentFirst: parent.name,
        parentLast: person.lastName,
        parentPhoneKey: `${key}:parent`,
        // Older students carry their own number; younger ones do not.
        hasPhone: gradeNumber(slice.grade) >= 10,
        locale: "en", // Y1 (D-Y01): every seeded account is English (Z12: and has both names)
      });
      index += 1;
    }
  }
  return specs;
}

async function ensureStudents(ctx: Centre, catalog: Catalog): Promise<void> {
  const specs = planStudents(ctx.branch, catalog);
  const centerId = ctx.center.id;
  const rows: StudentRow[] = [];

  await pool(specs, 1, async (spec, position) => {
    const parentPhone = phones.forKey(spec.parentPhoneKey);
    const phone = spec.hasPhone ? phones.forKey(spec.key) : null;

    const existingUser = await prisma.user.findUnique({ where: { email: spec.email.toLowerCase() } });
    if (existingUser) {
      const profile = await prisma.studentProfile.findFirst({ where: { userId: existingUser.id, centerId } });
      if (profile) {
        rows[position] = { key: spec.key, userId: existingUser.id, profileId: profile.id, gradeId: profile.gradeId, educationSystemId: profile.educationSystemId, email: spec.email, login: spec.login };
        return;
      }
    }
    const created = await prisma.$transaction(async (tx) => {
      const user =
        existingUser ??
        (await createPerson(
          {
            ...bilingualName(spec.first, spec.last),
            email: spec.email,
            phone: phone?.raw ?? null,
            altPhone: null,
            locale: spec.locale,
          },
          tx,
        ));
      const code = await claimStudentCode(tx, centerId);
      const profile = await tx.studentProfile.create({
        data: {
          userId: user.id,
          centerId,
          studentCode: code,
          gradeId: spec.gradeId,
          educationSystemId: spec.educationSystemId,
          ...bilingualName(spec.first, spec.last),
          email: spec.email.toLowerCase(),
          phone: phone?.canonical ?? null,
          parentFirstName: spec.parentFirst,
          parentLastName: spec.parentLast,
          parentFirstNameAr: arabicNameFor(spec.parentFirst),
          parentLastNameAr: arabicNameFor(spec.parentLast),
          parentPhone: parentPhone.canonical,
          // A receptionist-entered profile is already whole (M18).
          profileCompletedAt: new Date(),
        },
      });
      return { user, profile };
    }, WRITE_TRANSACTION_OPTIONS);
    await audit(centerId, ctx.actorId, "student.create", "StudentProfile", created.profile.id, {
      userId: created.user.id,
      studentCode: created.profile.studentCode,
      via: "seed",
    });
    rows[position] = { key: spec.key, userId: created.user.id, profileId: created.profile.id, gradeId: spec.gradeId, educationSystemId: spec.educationSystemId, email: spec.email, login: spec.login };
  });

  // Sign-in accounts for the students that have one.
  for (const spec of specs.filter((s) => s.login)) {
    const user = await prisma.user.findUniqueOrThrow({ where: { email: spec.email.toLowerCase() } });
    await linkAuth(user, { key: spec.key, first: spec.first, last: spec.last, email: spec.email, locale: spec.locale });
  }
  ctx.students = rows.filter(Boolean);
  line(`  students: ${ctx.students.length}`);
}

// ── Classes and enrolments ───────────────────────────────────────────────────

/** Same grade **and** education system (AA4: grades are shared, so one of them alone says too little). */
function sameYear(
  a: { gradeId: string | null; educationSystemId: string | null },
  b: { gradeId: string | null; educationSystemId: string | null },
): boolean {
  return a.gradeId === b.gradeId && a.educationSystemId === b.educationSystemId;
}

/** A centre's terms by name (AA5 — `ClassInput.termId`). */
async function termIdsByName(centerId: string): Promise<Map<string, string>> {
  const rows = await prisma.centerTerm.findMany({ where: { centerId }, select: { id: true, name: true } });
  return new Map(rows.map((row) => [row.name, row.id]));
}

async function ensureClasses(ctx: Centre, catalog: Catalog, terms: Record<TermKey, TermWindow>, today: Date, historyStart: Date) {
  const centerId = ctx.center.id;
  // AA5: the class form posts the term it took the dates from; the writer keeps
  // it only while the dates are the term's (a class older than its term has none).
  const termIds = await termIdsByName(centerId);
  for (const def of ctx.branch.classes) {
    const { subjectId, gradeId, educationSystemId } = catalog.place(def.system, def.grade, def.subject);
    const term = terms[def.term];
    // A class's period is COPIED from its term preset (R4). A class that ran
    // before the term preset's start (it is already five weeks into its run)
    // starts on its first history day instead — typed dates, as the class form allows.
    const startDate = def.term === "T2" || term.startDate <= historyStart ? term.startDate : historyStart;
    const teacherId = ctx.teacherIds[def.teacher];
    const roomId = ctx.rooms[def.room].id;
    const extraRoomIds = (def.extraRooms ?? []).map((index) => ctx.rooms[index].id);
    const input = {
      teacherId,
      subjectId,
      gradeId,
      educationSystemId,
      roomId,
      extraRoomIds,
      price: def.price,
      centerShareType: def.share.type,
      centerShareValue: def.share.value,
      lateThresholdMinutes: 10,
      acceptsNewStudents: def.acceptsNewStudents ?? true,
      requiresConfirmation: def.requiresConfirmation ?? false,
      // Seeded classes say their booking mode (OFF unless the plan says so),
      // so Y6's INSTANT default for new classes leaves the world unchanged.
      sessionBookingMode: def.sessionBookingMode ?? "OFF",
      // Y6 (D-Y06): accepts more than its room holds, up to the plan's maximum.
      overCapacityEnabled: def.overCapacity !== undefined,
      maxStudents: def.overCapacity?.maxStudents ?? null,
      startDate,
      endDate: term.endDate,
      termId: termIds.get(term.name) ?? null,
    };
    const options = { confirmConflicts: true, actorUserId: ctx.actorId, now: new Date() };
    // AA4: the same subject and grade in two systems are two classes.
    const existing = await prisma.classGroup.findFirst({ where: { centerId, subjectId, gradeId, educationSystemId, teacherId } });
    let group: ClassGroup;
    if (existing) {
      // A class deactivated by an earlier run keeps its history and stays off.
      if (existing.active) {
        const updated = await updateClassWithSessions(prisma, centerId, existing.id, input, options);
        if (!updated.ok) throw new Error(`Class ${def.key}: ${updated.error}`);
      }
      group = existing;
    } else {
      const created = await createClassWithSessions(
        prisma,
        centerId,
        { ...input, slots: [{ dayOfWeek: def.day, startTime: def.start, endTime: def.end }] },
        options,
      );
      if (!created.ok) throw new Error(`Class ${def.key}: ${created.error}`);
      group = await prisma.classGroup.findUniqueOrThrow({ where: { id: created.classGroupId } });
    }
    ctx.classes.push({ def, group, roomId, extraRoomIds });
  }
  line(`  classes: ${ctx.classes.length}`);

  // Enrolments: every student joins each class of their own grade and system. Backdated
  // to when the class began so a closed session counts them as enrolled —
  // Z4 (D-Z04): `activeSince` too, the start of the period a session's roster
  // reads (lib/expected-at.ts).
  const enrolledAt = addDays(today, -60);
  // Z4 — the late joiner: their English · Grade 6 period starts two weeks
  // into the history, so the sessions before it expect nothing of them.
  const lateJoiner = lateJoinerOf(ctx, catalog);
  const lateJoinedAt = addDays(historyStart, DEV_Z_LATE_JOINER.joinedAfterDays);
  let enrolled = 0;
  for (const row of ctx.classes) {
    const roster = ctx.students.filter((student) => sameYear(student, row.group));
    const result = await prisma.enrollment.createMany({
      data: roster.map((student) => {
        const late = lateJoiner?.profileId === student.profileId && row.def.key === DEV_Z_LATE_JOINER.classKey;
        return {
          centerId,
          studentProfileId: student.profileId,
          classGroupId: row.group.id,
          status: "ACTIVE" as const,
          enrolledAt: late ? lateJoinedAt : enrolledAt,
          activeSince: late ? lateJoinedAt : enrolledAt,
        };
      }),
      skipDuplicates: true,
    });
    enrolled += result.count;
  }
  line(`  enrolments: ${enrolled} new`);
  if (lateJoiner) line(`  late joiner: ${lateJoiner.key} in ${DEV_Z_LATE_JOINER.classKey} from ${dateKey(lateJoinedAt)}`);
}

/**
 * Z4 (D-Z04): the highest-numbered generated Grade 6 student at Downtown
 * (`DEV_Z_LATE_JOINER`) — null elsewhere, or when there is none.
 */
function lateJoinerOf(ctx: Centre, catalog: Catalog) {
  if (ctx.branch.key !== DEV_Z_LATE_JOINER.branch) return null;
  const place = {
    gradeId: catalog.grade(DEV_Z_LATE_JOINER.grade).id,
    educationSystemId: catalog.systemIds[DEV_Z_LATE_JOINER.system],
  };
  return (
    ctx.students
      .filter((row) => sameYear(row, place) && row.key.startsWith(`${ctx.branch.key}:student:`))
      .sort((a, b) => a.key.localeCompare(b.key))
      .at(-1) ?? null
  );
}

// ── History: the last five weeks, closed ─────────────────────────────────────

function pickMethod(methods: CenterPaymentMethod[], roll: number): CenterPaymentMethod {
  // Cash most of the time, then InstaPay, Vodafone Cash, and the centre's custom one.
  const named = (name: string) => methods.find((method) => method.name === name);
  const custom = methods.find((method) => !["Cash", "InstaPay", "Vodafone Cash"].includes(method.name));
  if (roll < 0.5) return named("Cash") ?? methods[0];
  if (roll < 0.78) return named("InstaPay") ?? methods[0];
  if (roll < 0.95) return named("Vodafone Cash") ?? methods[0];
  return custom ?? named("Cash") ?? methods[0];
}

async function seedHistory(ctx: Centre, today: Date, historyStart: Date, holidays: Set<string>) {
  const { center, tz } = ctx;
  const centerId = center.id;
  const receptionist = ctx.receptionistId ?? ctx.actorId;

  let sessions = 0;
  let attendance = 0;
  let paymentsMade = 0;
  let switched = 0;
  let cancelled = 0;
  let skipped = 0;
  const autoClosePick = ctx.classes.length > 2 ? 2 : 0;

  for (const [classIndex, row] of ctx.classes.entries()) {
    if (row.def.term === "T2") continue; // next term's intake: no history
    const slot = row.def;
    const roster = await prisma.enrollment.findMany({
      where: { centerId, classGroupId: row.group.id, status: "ACTIVE" },
      orderBy: { createdAt: "asc" },
    });

    const dates: Date[] = [];
    for (let day = historyStart; day < today; day = addDays(day, 1)) {
      if (day.getUTCDay() !== slot.day) continue;
      if (day < row.group.startDate) continue;
      if (holidays.has(dateKey(day))) continue;
      dates.push(day);
    }

    for (const [dateIndex, date] of dates.entries()) {
      const dayKey = dateKey(date);
      const startAt = zonedDateTimeToUtc(dayKey, toMinutes(slot.start), tz);
      const isCancelledPick = classIndex === 3 && dateIndex === 1;
      const isAutoClosePick = classIndex === autoClosePick && dateIndex === 1;

      // RESUMABLE: a session is the unit of progress. One that is already
      // closed or cancelled is finished and left alone; one that exists but is
      // not finished (the run was interrupted inside it) is picked up where it
      // stopped - existing roster rows are kept, missing ones and their
      // payments are added. Nothing is ever deleted (money is append-only).
      let session = await prisma.session.findFirst({
        where: { centerId, classGroupId: row.group.id, date, startTime: slot.start },
      });
      if (session && (session.closedAt || session.status === "CANCELLED")) {
        skipped += 1;
        continue;
      }
      if (!session) {
        session = await prisma.session.create({
          data: {
            centerId,
            classGroupId: row.group.id,
            teacherId: row.group.teacherId,
            roomId: row.roomId,
            date,
            startTime: slot.start,
            endTime: slot.end,
            priceSnapshot: row.group.price,
          },
        });
        await writeSessionExtraRooms(prisma, centerId, session.id, row.extraRoomIds);
        sessions += 1;
      }
      const sessionId = session.id;

      // One session a branch never happened: cancelled before it began.
      if (isCancelledPick) {
        const result = await cancelSession(prisma, centerId, sessionId, {
          now: new Date(startAt.getTime() - 3 * 3_600_000),
        });
        if (!result.ok) throw new Error(`Cancel ${sessionId}: ${result.error}`);
        await audit(centerId, ctx.actorId, "session.cancel", "Session", sessionId, { status: "CANCELLED", via: "seed" });
        cancelled += 1;
        continue;
      }

      const rng = makeRng(hashString(`${row.group.id}:${dayKey}`));
      const checkInAt = new Date(startAt.getTime() + 5 * 60_000);
      const paymentAudit: Prisma.AuditLogCreateManyInput[] = [];
      // Z4 (D-Z04): only the students expected at this session (enrolled by
      // its start) come — the late joiner is not on the earlier rosters.
      const expected = roster.filter((enrollment) => expectedAt(enrollment, { date, startTime: slot.start }, tz));

      // Every roll is drawn up front, in roster order, so a run is reproducible
      // however the check-ins below interleave.
      const rolls = expected.map(() => ({ attend: rng.next(), method: rng.next(), mistake: rng.next() }));
      await pool(expected, 5, async (enrollment, position) => {
        const { attend: roll, method: methodRoll, mistake } = rolls[position];
        // ~10% never come (the close writes their ABSENT), ~10% are late, the rest on time.
        if (roll < 0.1) return;
        const status = roll < 0.2 ? "LATE" : "PRESENT";

        let attendee = await prisma.sessionAttendee.findFirst({
          where: { centerId, sessionId, studentProfileId: enrollment.studentProfileId },
        });
        if (!attendee) {
          attendee = await createAttendance(
            prisma,
            { centerId, sessionId, studentProfileId: enrollment.studentProfileId, enrollmentId: enrollment.id, isDropIn: false, recordedBy: receptionist },
            { historicalBackfill: true, status },
          );
          attendance += 1;
        }
        // Already switched to Absent (its payment voided) or already paid: done.
        if (attendee.attendanceStatus === "ABSENT") return;
        if ((await prisma.payment.count({ where: { centerId, sessionAttendeeId: attendee.id } })) > 0) return;

        const method = pickMethod(ctx.methods, methodRoll);
        const attendeeId = attendee.id;
        const paid = await prisma.$transaction(
          (tx) => recordPayment(tx, centerId, attendeeId, method.id, receptionist, { historicalBackfill: true }),
          WRITE_TRANSACTION_OPTIONS,
        );
        if (!paid.ok) throw new Error(`Payment for ${attendeeId}: ${paid.error}`);
        paymentsMade += 1;
        paymentAudit.push(
          auditRowData({
            centerId,
            actorUserId: receptionist,
            action: "payment.record",
            entityType: "Payment",
            entityId: paid.payment.id,
            after: {
              amount: paid.payment.amount,
              sessionId: paid.payment.sessionId,
              paymentMethodId: paid.payment.paymentMethodId,
              centerShareSnapshot: paid.payment.centerShareSnapshot,
              teacherShareSnapshot: paid.payment.teacherShareSnapshot,
            },
          }),
        );

        // A few were marked in by mistake and switched to Absent while the
        // session was live: the payment voids with the change, a change-log row.
        if (mistake < 0.012) {
          const changed = await changeAttendanceStatus(
            prisma,
            {
              centerId,
              attendeeId,
              status: "ABSENT",
              changedBy: receptionist,
              reason: "Checked in by mistake — did not attend",
              mayVoidPayment: true,
            },
            { historicalBackfill: true, now: new Date(startAt.getTime() + 25 * 60_000) },
          );
          if (!changed.ok) throw new Error(`Switch to absent ${attendeeId}: ${changed.error}`);
          switched += 1;
        }
      });
      if (paymentAudit.length > 0) await prisma.auditLog.createMany({ data: paymentAudit });

      // Receipts read as the day they ran: backdate the clock stamps (never an
      // amount or a snapshot) to the session's own check-in time.
      await prisma.sessionAttendee.updateMany({ where: { sessionId, attendanceStatus: { not: "ABSENT" } }, data: { recordedAt: checkInAt } });
      await prisma.payment.updateMany({ where: { sessionId }, data: { recordedAt: checkInAt } });

      // Close it — by hand, at the end of its slot — except one session a
      // branch, left for the end-of-day sweep below (an automatic close).
      if (isAutoClosePick) continue;
      const closed = await closeSession(prisma, centerId, sessionId, {
        closedBy: receptionist,
        now: zonedDateTimeToUtc(dayKey, toMinutes(slot.end) + 5, tz),
      });
      if (!closed.ok) throw new Error(`Close ${sessionId}: ${closed.error}`);
      await audit(centerId, receptionist, "session.close", "Session", sessionId, {
        status: closed.session.status,
        closeMode: closed.session.closeMode,
        closedAt: closed.session.closedAt?.toISOString() ?? null,
        absentCreated: closed.absentCreated,
      });
    }
  }

  const auto = await closeEndedSessions(prisma, centerId);
  line(
    `  history: ${sessions} sessions (${cancelled} cancelled, ${auto} auto-closed), ${attendance} check-ins, ${paymentsMade} payments, ${switched} live absent-switch void(s)${skipped > 0 ? `; ${skipped} already finished` : ""}`,
  );
}

// ── Y6: a holiday that cancelled its day ─────────────────────────────────────

/**
 * Y6 (D-Y06): one holiday at Downtown in the coming two weeks, through the
 * real writer (`addHoliday` — it cancels that day's sessions through
 * `cancelSession` and tags them with the holiday, so Remove can offer to
 * restore them). The day is the first one `fromDays`–`toDays` ahead (never a
 * Friday, never an existing holiday) whose sessions are all plain class
 * sessions with nothing on them — no extra or one-time session, no moved one,
 * no booking, attendance or assessment — so no other fixture changes.
 * RESUMABLE: a future holiday with the plan's note is left as it is.
 */
async function seedHoliday(ctx: Centre, today: Date) {
  if (ctx.branch.key !== DEV_Y_HOLIDAY.branch) return;
  const centerId = ctx.center.id;
  const existing = await prisma.holiday.findFirst({ where: { centerId, name: DEV_Y_HOLIDAY.name, date: { gte: today } } });
  if (existing) {
    line(`  holiday: ${dateKey(existing.date)} already added`);
    return;
  }
  const taken = new Set(
    (await prisma.holiday.findMany({ where: { centerId, date: { gte: today } }, select: { date: true } })).map((row) => dateKey(row.date)),
  );
  for (let offset = DEV_Y_HOLIDAY.fromDays; offset <= DEV_Y_HOLIDAY.toDays; offset += 1) {
    const date = addDays(today, offset);
    if (date.getUTCDay() === 5 || taken.has(dateKey(date))) continue;
    const sessions = await prisma.session.findMany({
      where: { centerId, date, status: { not: "CANCELLED" }, rescheduledToId: null },
      select: {
        isManual: true,
        classGroupId: true,
        classGroup: { select: { active: true } },
        rescheduledFrom: { select: { id: true } },
        _count: { select: { bookings: true, attendees: true, assessments: true } },
      },
    });
    const plain = sessions.filter((row) => row.classGroup?.active);
    if (plain.length === 0) continue;
    const touched = plain.some(
      (row) => row.isManual || row.rescheduledFrom !== null || row._count.bookings > 0 || row._count.attendees > 0 || row._count.assessments > 0,
    );
    if (touched || plain.length !== sessions.length) continue;
    const result = await addHoliday(prisma, { centerId, date, name: DEV_Y_HOLIDAY.name, actorUserId: ctx.actorId });
    if (!result.ok) throw new Error(`Holiday ${dateKey(date)}: ${result.error}`);
    line(`  holiday: ${dateKey(date)} — ${result.cancelled} session(s) cancelled and tagged`);
    return;
  }
  line("  holiday: no plain class day in the window — skipped");
}

// ── AA14 (U2): opening hours ─────────────────────────────────────────────────

/**
 * AA14 (U2): Downtown's opening hours through the real writers — Saturday to
 * Thursday 10:00–22:00, Friday 14:00–22:00, and one short day next week. The
 * other branches keep none, so "no hours set" shows too. Runs after every
 * session exists (`confirmed`: hours never move or cancel one), so nothing
 * else in the seed meets them. RESUMABLE: hours already there are left alone.
 */
async function seedOpeningHours(centres: Centre[], today: Date) {
  const downtown = centres.find((ctx) => ctx.branch.key === "downtown");
  if (!downtown) return;
  const centerId = downtown.center.id;
  if ((await prisma.branchWeeklyHours.count({ where: { centerId } })) > 0) {
    line("\n■ Opening hours: already set at Downtown");
    return;
  }
  const actor = { actorUserId: downtown.actorId, confirmed: true, locale: "en" };
  const FRIDAY = 5;
  const week = await saveWeeklyHours(
    prisma,
    centerId,
    [0, 1, 2, 3, 4, 5, 6].map((dayOfWeek) => ({
      dayOfWeek,
      closed: false,
      opensAt: dayOfWeek === FRIDAY ? "14:00" : "10:00",
      closesAt: "22:00",
    })),
    actor,
  );
  if (!week.ok) throw new Error(`Seed opening hours: ${week.error}`);
  const special = dateKey(skipFriday(addDays(today, 7)));
  const day = await saveSpecialDays(
    prisma,
    centerId,
    { dates: [special], closed: false, opensAt: "12:00", closesAt: "20:00", note: "Stock-taking in the morning." },
    actor,
  );
  if (!day.ok) throw new Error(`Seed special day: ${day.error}`);
  line(`\n■ Opening hours: Downtown Sat–Thu 10:00–22:00, Fri 14:00–22:00; ${special} 12:00–20:00`);
}

// ── Y8: a student who shows the grade warning ──────────────────────────────

/**
 * Y8 (D-Y08): the lowest-numbered generated Grade 10 student at Downtown
 * gets an account grade of Grade 11 through the student's own writer
 * (`setAccountGrade` — it touches the account's grade and system only). Their branch grade
 * stays Grade 10 and they stay in Arabic · Grade 10, so enrolling them
 * in Physics · Grade 12 shows the warning and "Change their grade here" is
 * refused. RESUMABLE: an account grade already set is left as it is.
 */
async function seedGradeWarning(ctx: Centre, catalog: Catalog) {
  if (ctx.branch.key !== DEV_Y_GRADE_WARNING.branch) return;
  const educationSystemId = catalog.systemIds[DEV_Y_GRADE_WARNING.system];
  const branchGradeId = catalog.grade(DEV_Y_GRADE_WARNING.branchGrade).id;
  const accountGradeId = catalog.grade(DEV_Y_GRADE_WARNING.accountGrade).id;
  const student = ctx.students
    .filter((row) => sameYear(row, { gradeId: branchGradeId, educationSystemId }) && row.key.startsWith(`${ctx.branch.key}:student:`))
    .sort((a, b) => a.key.localeCompare(b.key))[0];
  if (!student) {
    line("  grade warning: no generated Grade 10 student — skipped");
    return;
  }
  const user = await prisma.user.findUniqueOrThrow({ where: { id: student.userId }, select: { gradeId: true, firstName: true, lastName: true } });
  if (user.gradeId) {
    line(`  grade warning: ${user.firstName} ${user.lastName} already has an account grade`);
    return;
  }
  const result = await setAccountGrade(prisma, student.userId, accountGradeId, undefined, undefined, educationSystemId);
  if (!result.ok) throw new Error(`Grade warning fixture: ${result.error}`);
  line(`  grade warning: ${user.firstName} ${user.lastName} — ${DEV_Y_GRADE_WARNING.branchGrade} here, ${DEV_Y_GRADE_WARNING.accountGrade} on the account`);
}

// ── Today, upcoming, and the one-offs ────────────────────────────────────────

/** Friday is the weekend: a hand-made session is moved on to Saturday. */
function skipFriday(date: Date): Date {
  return date.getUTCDay() === 5 ? addDays(date, 1) : date;
}

async function seedToday(ctx: Centre, today: Date) {
  const { center, tz } = ctx;
  const centerId = center.id;
  const receptionist = ctx.receptionistId;
  if (!receptionist || ctx.classes.length === 0) return;

  const clock = zonedClock(new Date(), tz);
  const rng = makeRng(hashString(`today:${centerId}`));

  // A session that started earlier today and is still open (not ended), so
  // reception has a live roster with some students in and some still to come.
  const liveCandidate = ctx.classes.find(
    (row) => row.group.active && row.def.day !== today.getUTCDay() && row.def.term !== "T2" && !row.def.deactivate,
  );
  const existingLive = liveCandidate
    ? await prisma.session.findFirst({
        where: { centerId, classGroupId: liveCandidate.group.id, date: today, isManual: true },
      })
    : null;
  if (liveCandidate && (existingLive || clock.minutes >= 20)) {
    // RESUMABLE: if a previous (interrupted) run already made today's live
    // session, keep it and top up its check-ins; otherwise create it.
    let sessionId: string;
    let start: number;
    let end: number;
    if (existingLive) {
      sessionId = existingLive.id;
      start = toMinutes(existingLive.startTime);
      end = toMinutes(existingLive.endTime);
    } else {
      start = Math.max(0, Math.floor((clock.minutes - 50) / 5) * 5);
      end = Math.min(23 * 60 + 55, start + 90);
      const created = await createManualSession(
        prisma,
        centerId,
        {
          classGroupId: liveCandidate.group.id,
          teacherId: liveCandidate.group.teacherId,
          roomId: liveCandidate.roomId,
          extraRoomIds: liveCandidate.extraRoomIds,
          date: today,
          startTime: hhmm(start),
          endTime: hhmm(end),
        },
        { confirmConflicts: true, actorUserId: ctx.actorId },
      );
      if (!created.ok) throw new Error(`Live session: ${created.error}`);
      sessionId = created.sessionId;
    }

    const roster = await prisma.enrollment.findMany({
      where: { centerId, classGroupId: liveCandidate.group.id, status: "ACTIVE" },
      orderBy: { createdAt: "asc" },
    });
    // Every roll is drawn up front, so the same roster gets the same day.
    const rolls = roster.map(() => ({ late: rng.next(), offset: rng.int(16), pay: rng.next(), method: rng.next() }));
    let checkedIn = 0;
    let paid = 0;
    for (const [index, enrollment] of roster.entries()) {
      const roll = rolls[index];
      if (roll.late < 0.35) continue; // not here yet
      let attendee = await prisma.sessionAttendee.findFirst({
        where: { centerId, sessionId, studentProfileId: enrollment.studentProfileId },
      });
      if (!attendee) {
        attendee = await createAttendance(
          prisma,
          { centerId, sessionId, studentProfileId: enrollment.studentProfileId, enrollmentId: enrollment.id, isDropIn: false, recordedBy: receptionist },
          { now: zonedDateTimeToUtc(dateKey(today), start + roll.offset, tz) }, // 0-15 minutes after the start
        );
      }
      checkedIn += 1;
      const attendeeId = attendee.id;
      if (roll.pay < 0.7 && (await prisma.payment.count({ where: { centerId, sessionAttendeeId: attendeeId } })) === 0) {
        const method = pickMethod(ctx.methods, roll.method);
        const result = await prisma.$transaction(
          (tx) => recordPayment(tx, centerId, attendeeId, method.id, receptionist),
          WRITE_TRANSACTION_OPTIONS,
        );
        if (result.ok) {
          paid += 1;
          await audit(centerId, receptionist, "payment.record", "Payment", result.payment.id, {
            amount: result.payment.amount,
            sessionId: result.payment.sessionId,
            paymentMethodId: result.payment.paymentMethodId,
          });
        }
      }
    }
    line(`  today: live session ${hhmm(start)}–${hhmm(end)} on ${liveCandidate.def.key}: ${checkedIn}/${roster.length} checked in, ${paid} paid this run`);
  } else {
    line("  today: too early in the day for a live session — skipped");
  }

  // One more session later today, still to come.
  const later = ctx.classes.find((row) => row.group.active && row !== liveCandidate && row.def.term !== "T2" && !row.def.deactivate && row.def.day !== today.getUTCDay());
  const laterStart = Math.ceil((clock.minutes + 90) / 15) * 15;
  const laterExists = later
    ? (await prisma.session.count({ where: { centerId, classGroupId: later.group.id, date: today, isManual: true } })) > 0
    : false;
  if (later && !laterExists && laterStart <= 21 * 60 + 30) {
    const result = await createManualSession(
      prisma,
      centerId,
      {
        classGroupId: later.group.id,
        teacherId: later.group.teacherId,
        roomId: later.roomId,
        extraRoomIds: later.extraRoomIds,
        date: today,
        startTime: hhmm(laterStart),
        endTime: hhmm(laterStart + 90),
      },
      { confirmConflicts: true, actorUserId: ctx.actorId },
    );
    if (result.ok) line(`  today: upcoming extra session at ${hhmm(laterStart)}`);
  }
}

async function seedSpecialSessions(ctx: Centre, catalog: Catalog, today: Date) {
  const centerId = ctx.center.id;
  if (ctx.branch.key !== "downtown") return;

  // A one-time session tomorrow (no class) and an extra session on a class.
  const title = "Exam revision day";
  const oneOffDay = skipFriday(addDays(today, 1));
  if ((await prisma.session.count({ where: { centerId, classGroupId: null, title } })) === 0) {
    const created = await createOneOffSession(
      prisma,
      centerId,
      {
        title,
        ...catalog.place("EG", "Grade 12", "Physics"),
        teacherId: ctx.teacherIds.yasser,
        roomId: ctx.rooms[3].id,
        extraRoomIds: [ctx.rooms[4].id],
        date: oneOffDay,
        startTime: "19:00",
        endTime: "21:00",
        price: 15_000,
        centerShareType: "PERCENTAGE",
        centerShareValue: 15,
      },
      { confirmConflicts: true, actorUserId: ctx.actorId },
    );
    if (!created.ok) throw new Error(`One-time session: ${created.error}`);
    line(`  one-time session "${title}" on ${dateKey(oneOffDay)}`);
  }
  const target = ctx.classes.find((row) => row.def.key === "dt-math-s2");
  const extraDay = skipFriday(addDays(today, 3));
  if (target && (await prisma.session.count({ where: { centerId, classGroupId: target.group.id, isManual: true, date: { gt: today } } })) === 0) {
    const created = await createManualSession(
      prisma,
      centerId,
      {
        classGroupId: target.group.id,
        teacherId: target.group.teacherId,
        roomId: target.roomId,
        extraRoomIds: target.extraRoomIds,
        date: extraDay,
        startTime: "10:00",
        endTime: "12:00",
      },
      { confirmConflicts: true, actorUserId: ctx.actorId },
    );
    if (!created.ok) throw new Error(`Extra session: ${created.error}`);
    line(`  extra session on ${target.def.key}: ${dateKey(extraDay)} 10:00–12:00`);
  }

  // One upcoming session moved to another day (the original keeps a link to it).
  const movable = ctx.classes.find((row) => row.def.key === "dt-english-p6");
  if (movable) {
    const upcoming = await prisma.session.findFirst({
      where: { centerId, classGroupId: movable.group.id, date: { gt: addDays(today, 6) }, rescheduledToId: null, status: "SCHEDULED" },
      orderBy: { date: "asc" },
    });
    const already = await prisma.session.count({ where: { centerId, classGroupId: movable.group.id, rescheduledToId: { not: null } } });
    if (upcoming && already === 0) {
      const moved = await rescheduleSession(
        prisma,
        centerId,
        upcoming.id,
        { date: addDays(upcoming.date, -1), startTime: "16:00", endTime: "17:30" },
        "WARN",
        "en",
        { confirmConflicts: true, actorUserId: ctx.actorId },
      );
      if (!moved.ok) throw new Error(`Reschedule: ${moved.error}`);
      line(`  rescheduled ${dateKey(upcoming.date)} → ${dateKey(moved.session.date)}`);
    }
  }
}

/**
 * Y11 (D-Y11): discounts in Downtown's history, through the real writers —
 * `recordPayment` with `historicalBackfill` (lib/money.ts `discountedSplit`
 * computes every amount) and `setSessionDiscount`. Two past one-time sessions
 * with Mr. Yasser, 150 EGP, a 20 % cut (base: branch 30, teacher 120):
 * - "Revision clinic (discounts)": one discount per bearer — the branch bears
 *   10 %, the teacher bears 20 EGP, and a 30 EGP split (branch 10, teacher 20);
 * - "Mock exam (session discount)": a session-wide 10 % the branch bears, two
 *   students paying with it (source SESSION);
 * - Z5 (D-Z05 item 1) "Exam prep (percent split)": one student, 20 % off
 *   (EGP 30) split by percent — the branch bears 25 % of it (7.50), the
 *   teacher the rest (22.50); frozen with its split kind and value.
 * Both are closed at the end of their slot. RESUMABLE: a closed session is
 * finished; an open one is picked up (existing payments are kept).
 */
async function seedDiscounts(ctx: Centre, today: Date) {
  if (ctx.branch.key !== "downtown") return;
  const centerId = ctx.center.id;
  const receptionist = ctx.receptionistId ?? ctx.actorId;
  const teacherId = ctx.teacherIds.yasser;
  const method = ctx.methods[0];
  if (!teacherId || !method) return;
  // Five students who are not the named demo accounts.
  const students = ctx.students.filter((student) => !student.login).slice(-5);
  if (students.length < 5) return;

  const plans: {
    title: string;
    daysAgo: number;
    sessionDiscount?: { input: DiscountInput; reason: string };
    payers: { profileId: string; discount?: PaymentDiscountChoice }[];
  }[] = [
    {
      title: "Revision clinic (discounts)",
      daysAgo: 6,
      payers: [
        { profileId: students[0].profileId, discount: { mode: "custom", input: { kind: "PERCENT", value: 10, bearer: "BRANCH" }, reason: "Sibling discount" } },
        { profileId: students[1].profileId, discount: { mode: "custom", input: { kind: "FIXED", value: 2_000, bearer: "TEACHER" }, reason: "Teacher's own student" } },
        { profileId: students[2].profileId, discount: { mode: "custom", input: { kind: "FIXED", value: 3_000, bearer: "SPLIT", branchPart: 1_000 }, reason: "Hardship — shared with the teacher" } },
      ],
    },
    {
      title: "Mock exam (session discount)",
      daysAgo: 8,
      sessionDiscount: { input: { kind: "PERCENT", value: 10, bearer: "BRANCH" }, reason: "Mock exam week" },
      payers: [{ profileId: students[3].profileId }, { profileId: students[4].profileId }],
    },
    {
      title: "Exam prep (percent split)",
      daysAgo: 10,
      payers: [
        {
          profileId: students[0].profileId,
          discount: {
            mode: "custom",
            input: { kind: "PERCENT", value: 20, bearer: "SPLIT", branchPercent: 25 },
            reason: "Scholarship — branch bears a quarter",
          },
        },
      ],
    },
  ];

  for (const plan of plans) {
    const date = skipFriday(addDays(today, -plan.daysAgo));
    const dayKey = dateKey(date);
    let session = await prisma.session.findFirst({ where: { centerId, classGroupId: null, title: plan.title } });
    if (session?.closedAt) continue;
    if (!session) {
      session = await prisma.session.create({
        data: {
          centerId,
          classGroupId: null,
          title: plan.title,
          isManual: true,
          teacherId,
          roomId: ctx.rooms[3]?.id ?? ctx.rooms[0]?.id ?? null,
          date,
          startTime: "18:00",
          endTime: "20:00",
          priceSnapshot: 15_000,
          centerShareType: "PERCENTAGE",
          centerShareValue: 20,
        },
      });
    }
    const sessionId = session.id;
    if (plan.sessionDiscount && !session.discountKind) {
      const set = await setSessionDiscount(prisma, centerId, sessionId, plan.sessionDiscount, ctx.actorId, { historicalBackfill: true });
      if (!set.ok) throw new Error(`Session discount ${plan.title}: ${set.error}`);
    }
    for (const payer of plan.payers) {
      let attendee = await prisma.sessionAttendee.findFirst({ where: { centerId, sessionId, studentProfileId: payer.profileId } });
      if (!attendee) {
        attendee = await createAttendance(
          prisma,
          { centerId, sessionId, studentProfileId: payer.profileId, enrollmentId: null, isDropIn: true, recordedBy: receptionist },
          { historicalBackfill: true, status: "PRESENT" },
        );
      }
      if ((await prisma.payment.count({ where: { centerId, sessionAttendeeId: attendee.id } })) > 0) continue;
      const attendeeId = attendee.id;
      const paid = await prisma.$transaction(async (tx) => {
        const recorded = await recordPayment(tx, centerId, attendeeId, method.id, receptionist, {
          historicalBackfill: true,
          discount: payer.discount,
        });
        // payment.record and payment.discount, on the payment's own transaction.
        if (recorded.ok) await writePaymentRecordAudit(tx, centerId, receptionist, recorded.payment);
        return recorded;
      }, WRITE_TRANSACTION_OPTIONS);
      if (!paid.ok) throw new Error(`Discounted payment in ${plan.title}: ${paid.error}`);
    }
    const checkInAt = zonedDateTimeToUtc(dayKey, toMinutes("18:05"), ctx.tz);
    await prisma.sessionAttendee.updateMany({ where: { sessionId, attendanceStatus: { not: "ABSENT" } }, data: { recordedAt: checkInAt } });
    await prisma.payment.updateMany({ where: { sessionId }, data: { recordedAt: checkInAt } });
    const closed = await closeSession(prisma, centerId, sessionId, {
      closedBy: receptionist,
      now: zonedDateTimeToUtc(dayKey, toMinutes("20:05"), ctx.tz),
    });
    if (!closed.ok) throw new Error(`Close ${plan.title}: ${closed.error}`);
    line(`  discounts: "${plan.title}" on ${dayKey} (${plan.payers.length} payment(s))`);
  }
}

// ── Workbooks (Y13, D-Y13) ───────────────────────────────────────────────────

type WorkbookStep =
  | { kind: "receive"; quantity: number; daysAgo: number }
  | { kind: "sale"; quantity: number; buyer: "student" | "walkIn"; studentIndex?: number; walkInName?: string; methodIndex: number; daysAgo: number }
  | { kind: "pay"; payKind: "ADVANCE" | "PAYOUT"; amount: number; daysAgo: number };

/**
 * Y13 (D-Y13): two Downtown workbooks, through the real writers
 * (`lib/db/workbooks.ts` — each write with its audit row on its own
 * transaction), back-dated over the last week with an explicit `now`:
 * 1. **Mona El-Sayed (teacher.downtown)** — "Physics revision workbook",
 *    EGP 120 a copy, a FIXED cut of EGP 20 a copy, on one of her classes. 40
 *    copies received, an EGP 300 advance, six copies sold (one to a
 *    walk-in), then an EGP 200 payout: she is owed EGP 100.
 * 2. **Hesham Mansour (teacher.shared)** — "Algebra problem book", EGP 80 a
 *    copy, a 25% cut. 30 copies received, four sold (one to a walk-in), an
 *    EGP 240 payout of everything owed, then an EGP 300 advance: paid ahead
 *    EGP 300.
 * Both e2e teachers therefore have a workbook, so their Workbooks nav item
 * shows. RESUMABLE: a workbook is found by title; each step is skipped once
 * its row exists (the receipt, the n-th sale, the payout, the advance), and
 * the steps run in their planned order.
 */
async function seedWorkbooks(ctx: Centre, today: Date) {
  if (ctx.branch.key !== "downtown") return;
  const centerId = ctx.center.id;
  const manager = ctx.managerId ?? ctx.actorId;
  const receptionist = ctx.receptionistId ?? ctx.actorId;
  const students = ctx.students.filter((student) => !student.login).slice(0, 4);
  if (students.length < 4 || ctx.methods.length === 0) return;

  const plans: {
    title: string;
    teacherKey: string;
    price: number;
    centerShareType: "FIXED" | "PERCENTAGE";
    centerShareValue: number;
    withClass: boolean;
    steps: WorkbookStep[];
  }[] = [
    {
      title: "Physics revision workbook",
      teacherKey: "mona",
      price: 12_000,
      centerShareType: "FIXED",
      centerShareValue: 2_000,
      withClass: true,
      steps: [
        { kind: "receive", quantity: 40, daysAgo: 7 },
        { kind: "pay", payKind: "ADVANCE", amount: 30_000, daysAgo: 7 },
        { kind: "sale", quantity: 1, buyer: "student", studentIndex: 0, methodIndex: 0, daysAgo: 6 },
        { kind: "sale", quantity: 2, buyer: "student", studentIndex: 1, methodIndex: 1, daysAgo: 5 },
        { kind: "sale", quantity: 1, buyer: "walkIn", walkInName: "Walk-in parent", methodIndex: 0, daysAgo: 4 },
        { kind: "sale", quantity: 2, buyer: "student", studentIndex: 2, methodIndex: 0, daysAgo: 2 },
        { kind: "pay", payKind: "PAYOUT", amount: 20_000, daysAgo: 1 },
      ],
    },
    {
      title: "Algebra problem book",
      teacherKey: "hesham",
      price: 8_000,
      centerShareType: "PERCENTAGE",
      centerShareValue: 25,
      withClass: false,
      steps: [
        { kind: "receive", quantity: 30, daysAgo: 6 },
        { kind: "sale", quantity: 1, buyer: "student", studentIndex: 3, methodIndex: 0, daysAgo: 5 },
        { kind: "sale", quantity: 2, buyer: "walkIn", methodIndex: 0, daysAgo: 4 },
        { kind: "sale", quantity: 1, buyer: "student", studentIndex: 0, methodIndex: 1, daysAgo: 3 },
        { kind: "pay", payKind: "PAYOUT", amount: 24_000, daysAgo: 2 },
        { kind: "pay", payKind: "ADVANCE", amount: 30_000, daysAgo: 1 },
      ],
    },
  ];

  for (const plan of plans) {
    const teacherId = ctx.teacherIds[plan.teacherKey];
    if (!teacherId) continue;
    let workbook = await prisma.workbook.findFirst({ where: { centerId, title: plan.title } });
    if (!workbook) {
      const classGroupId = plan.withClass ? (ctx.classes.find((row) => row.group.teacherId === teacherId)?.group.id ?? null) : null;
      const created = await prisma.$transaction(
        (tx) =>
          createWorkbook(tx, {
            centerId,
            teacherId,
            classGroupId,
            title: plan.title,
            price: plan.price,
            centerShareType: plan.centerShareType,
            centerShareValue: plan.centerShareValue,
            actorUserId: manager,
          }),
        WRITE_TRANSACTION_OPTIONS,
      );
      if (!created.ok) throw new Error(`Workbook ${plan.title}: ${created.error}`);
      workbook = await prisma.workbook.findFirstOrThrow({ where: { centerId, id: created.workbookId } });
    }
    const workbookId = workbook.id;
    const [received, saleCount, advances, payouts] = await Promise.all([
      prisma.workbookStockMovement.count({ where: { centerId, workbookId, kind: "RECEIVED" } }),
      prisma.workbookSale.count({ where: { centerId, workbookId } }),
      prisma.workbookTeacherPayment.count({ where: { centerId, workbookId, kind: "ADVANCE" } }),
      prisma.workbookTeacherPayment.count({ where: { centerId, workbookId, kind: "PAYOUT" } }),
    ]);

    let saleIndex = 0;
    let wrote = 0;
    for (const step of plan.steps) {
      const at = zonedDateTimeToUtc(dateKey(addDays(today, -step.daysAgo)), toMinutes("17:30"), ctx.tz);
      if (step.kind === "receive") {
        if (received > 0) continue;
        const result = await prisma.$transaction(
          (tx) => recordStockMovement(tx, { centerId, workbookId, kind: "RECEIVED", quantity: step.quantity, note: null, actorUserId: manager, now: at }),
          WRITE_TRANSACTION_OPTIONS,
        );
        if (!result.ok) throw new Error(`Receive ${plan.title}: ${result.error}`);
      } else if (step.kind === "sale") {
        const index = saleIndex++;
        if (index < saleCount) continue;
        const method = ctx.methods[step.methodIndex] ?? ctx.methods[0];
        const student = step.studentIndex !== undefined ? students[step.studentIndex] : undefined;
        const result = await prisma.$transaction(
          (tx) =>
            sellWorkbook(tx, {
              centerId,
              workbookId,
              quantity: step.quantity,
              paymentMethodId: method.id,
              buyer: step.buyer === "student" && student ? { kind: "student", studentProfileId: student.profileId } : { kind: "walkIn", name: step.walkInName ?? null },
              actorUserId: receptionist,
              now: at,
            }),
          WRITE_TRANSACTION_OPTIONS,
        );
        if (!result.ok) throw new Error(`Sell ${plan.title}: ${result.error}`);
      } else {
        if ((step.payKind === "ADVANCE" ? advances : payouts) > 0) continue;
        const result = await prisma.$transaction(
          // BUG1: an advance in cash, a payout by the branch's second method.
          (tx) =>
            payWorkbookTeacher(tx, {
              centerId, workbookId, kind: step.payKind, amount: step.amount, note: null, actorUserId: manager, now: at,
              paymentMethodId: (step.payKind === "PAYOUT" ? ctx.methods[1] : undefined)?.id ?? ctx.methods[0].id,
            }),
          WRITE_TRANSACTION_OPTIONS,
        );
        if (!result.ok) throw new Error(`Pay ${plan.title}: ${result.error}`);
      }
      wrote += 1;
    }
    line(`  workbooks: "${plan.title}" (${wrote} step(s) written)`);
  }
}

/**
 * Z6 (D-Z06): two more Downtown workbooks of Mona El-Sayed's
 * (teacher.downtown), through the real writers with a back-dated `now`:
 * 1. **"Physics past papers (class only)"** — on her class (the one the
 *    Physics revision workbook is on), EGP 60 a copy, a 20% cut, **Who can
 *    buy: This class's students only**; created with 15 copies received
 *    (`initialCopies`), two sold to a student enrolled in that class.
 * 2. **"Chemistry summary sheets (sold out)"** — no class, EGP 30 a copy, a
 *    FIXED cut of EGP 5; created with 4 copies; three sold (a walk-in, a
 *    student), the last copy returned to the teacher — 0 on hand, so it went
 *    inactive (Out of stock) — and a payout of everything owed (EGP 75): the
 *    teacher is settled, so its page offers **Delete**.
 * RESUMABLE: found by title (a deleted one too — it stays deleted); each step
 * is skipped once its row exists.
 */
async function seedZ6Workbooks(ctx: Centre, today: Date) {
  if (ctx.branch.key !== "downtown") return;
  const centerId = ctx.center.id;
  const manager = ctx.managerId ?? ctx.actorId;
  const receptionist = ctx.receptionistId ?? ctx.actorId;
  const teacherId = ctx.teacherIds.mona;
  const method = ctx.methods[0];
  if (!teacherId || !method) return;
  const at = (daysAgo: number) => zonedDateTimeToUtc(dateKey(addDays(today, -daysAgo)), toMinutes("17:45"), ctx.tz);
  const run = <T,>(fn: (tx: Prisma.TransactionClient) => Promise<T>) => prisma.$transaction(fn, WRITE_TRANSACTION_OPTIONS);
  const ensure = async (input: {
    title: string;
    classGroupId: string | null;
    price: number;
    centerShareType: "FIXED" | "PERCENTAGE";
    centerShareValue: number;
    buyerRule: "ANYONE" | "TEACHER_STUDENTS";
    initialCopies: number;
    daysAgo: number;
  }) => {
    const found = await prisma.workbook.findFirst({ where: { centerId, title: input.title } });
    if (found) return found.id;
    const { daysAgo, ...config } = input;
    const created = await run((tx) => createWorkbook(tx, { ...config, centerId, teacherId, actorUserId: manager, now: at(daysAgo) }));
    if (!created.ok) throw new Error(`Workbook ${input.title}: ${created.error}`);
    return created.workbookId;
  };

  // 1. Class only.
  const klass = ctx.classes.find((row) => row.group.teacherId === teacherId)?.group.id ?? null;
  if (klass) {
    const onlyId = await ensure({
      title: "Physics past papers (class only)", classGroupId: klass, price: 6_000,
      centerShareType: "PERCENTAGE", centerShareValue: 20, buyerRule: "TEACHER_STUDENTS", initialCopies: 15, daysAgo: 5,
    });
    const member = await prisma.enrollment.findFirst({
      where: { centerId, classGroupId: klass, status: "ACTIVE" },
      orderBy: [{ enrolledAt: "asc" }, { id: "asc" }],
      select: { studentProfileId: true },
    });
    if (member && (await prisma.workbookSale.count({ where: { centerId, workbookId: onlyId } })) === 0) {
      const sold = await run((tx) =>
        sellWorkbook(tx, {
          centerId, workbookId: onlyId, quantity: 2, paymentMethodId: method.id,
          buyer: { kind: "student", studentProfileId: member.studentProfileId }, actorUserId: receptionist, now: at(3),
        }),
      );
      if (!sold.ok) throw new Error(`Sell class-only workbook: ${sold.error}`);
    }
    line(`  workbooks: "Physics past papers (class only)" (class only, 15 received)`);
  }

  // 2. Sold out and settled.
  const outId = await ensure({
    title: "Chemistry summary sheets (sold out)", classGroupId: null, price: 3_000,
    centerShareType: "FIXED", centerShareValue: 500, buyerRule: "ANYONE", initialCopies: 4, daysAgo: 6,
  });
  const student = ctx.students.find((row) => !row.login);
  const sales: { quantity: number; studentProfileId: string | null; daysAgo: number }[] = [
    { quantity: 2, studentProfileId: null, daysAgo: 5 },
    { quantity: 1, studentProfileId: student?.profileId ?? null, daysAgo: 4 },
  ];
  const saleCount = await prisma.workbookSale.count({ where: { centerId, workbookId: outId } });
  for (const [index, sale] of sales.entries()) {
    if (index < saleCount) continue;
    const sold = await run((tx) =>
      sellWorkbook(tx, {
        centerId, workbookId: outId, quantity: sale.quantity, paymentMethodId: method.id,
        buyer: sale.studentProfileId ? { kind: "student", studentProfileId: sale.studentProfileId } : { kind: "walkIn", name: null },
        actorUserId: receptionist, now: at(sale.daysAgo),
      }),
    );
    if (!sold.ok) throw new Error(`Sell sold-out workbook: ${sold.error}`);
  }
  if ((await prisma.workbookStockMovement.count({ where: { centerId, workbookId: outId, kind: "RETURNED" } })) === 0) {
    const returned = await run((tx) =>
      recordStockMovement(tx, { centerId, workbookId: outId, kind: "RETURNED", quantity: 1, note: null, actorUserId: manager, now: at(3) }),
    );
    if (!returned.ok) throw new Error(`Return sold-out workbook: ${returned.error}`);
  }
  if ((await prisma.workbookTeacherPayment.count({ where: { centerId, workbookId: outId } })) === 0) {
    const owed = (await workbookFiguresFor(prisma, centerId, outId)).position;
    if (owed > 0) {
      const paid = await run((tx) =>
        payWorkbookTeacher(tx, { centerId, workbookId: outId, kind: "PAYOUT", amount: owed, note: null, actorUserId: manager, now: at(2), paymentMethodId: method.id }),
      );
      if (!paid.ok) throw new Error(`Pay sold-out workbook: ${paid.error}`);
    }
  }
  line(`  workbooks: "Chemistry summary sheets (sold out)" (0 on hand, settled)`);
}

/** Z7 — the seeded codes product's title. */
const Z7_CODES_TITLE = "Algebra online sessions (access codes)";

/**
 * Z7 (D-Z07), AA8 (D-AA8-5, T25/T28): a code-card product of Hesham
 * Mansour's (teacher.shared) at Downtown, through the real writers with a
 * back-dated `now`: **"Algebra online sessions (access codes)"** — EGP 150 a
 * card, a 20% cut, no class, **20 cards received** at creation five days
 * back (the first RECEIVED movement — "Quantity received"), an **EGP 500
 * advance**, then three cards sold from Codes / the desk with no session
 * (`sellWorkbook`): a walk-in four days back, then two students. Ends with
 * **17 on hand**, 3 sold for EGP 450 (branch 90, teacher 360), **Paid ahead
 * EGP 140**. No code text is written (AA8). RESUMABLE: the product is found
 * by title; the advance and each sale are skipped once their rows exist.
 */
async function seedZ7Codes(ctx: Centre, today: Date) {
  if (ctx.branch.key !== "downtown") return;
  const centerId = ctx.center.id;
  const manager = ctx.managerId ?? ctx.actorId;
  const receptionist = ctx.receptionistId ?? ctx.actorId;
  const teacherId = ctx.teacherIds.hesham;
  const method = ctx.methods[0];
  const [deskBuyer, secondBuyer] = ctx.students.filter((student) => !student.login).slice(7, 9);
  if (!teacherId || !method || !deskBuyer || !secondBuyer) return;
  const at = (daysAgo: number, time = "17:50") => zonedDateTimeToUtc(dateKey(addDays(today, -daysAgo)), toMinutes(time), ctx.tz);
  const run = <T,>(fn: (tx: Prisma.TransactionClient) => Promise<T>) => prisma.$transaction(fn, WRITE_TRANSACTION_OPTIONS);

  let product = await prisma.workbook.findFirst({ where: { centerId, title: Z7_CODES_TITLE } });
  if (!product) {
    const created = await run((tx) =>
      createWorkbook(tx, {
        centerId, teacherId, classGroupId: null, title: Z7_CODES_TITLE, price: 15_000,
        centerShareType: "PERCENTAGE", centerShareValue: 20, kind: "CODE", initialCopies: 20, actorUserId: manager, now: at(5, "12:00"),
      }),
    );
    if (!created.ok) throw new Error(`Codes product: ${created.error}`);
    product = await prisma.workbook.findFirstOrThrow({ where: { centerId, id: created.workbookId } });
  }
  const productId = product.id;
  if ((await prisma.workbookTeacherPayment.count({ where: { centerId, workbookId: productId, kind: "ADVANCE" } })) === 0) {
    const paid = await run((tx) =>
      payWorkbookTeacher(tx, { centerId, workbookId: productId, kind: "ADVANCE", amount: 50_000, note: null, actorUserId: manager, now: at(5, "12:10"), paymentMethodId: method.id }),
    );
    if (!paid.ok) throw new Error(`Codes advance: ${paid.error}`);
  }

  // Three cards sold with no session: a walk-in, then two students.
  const deskSales: { studentProfileId: string | null; daysAgo: number }[] = [
    { studentProfileId: null, daysAgo: 4 },
    { studentProfileId: deskBuyer.profileId, daysAgo: 3 },
    { studentProfileId: secondBuyer.profileId, daysAgo: 2 },
  ];
  const made = await prisma.workbookSale.count({ where: { centerId, workbookId: productId } });
  for (const [index, sale] of deskSales.entries()) {
    if (index < made) continue;
    const sold = await run((tx) =>
      sellWorkbook(tx, {
        centerId, workbookId: productId, quantity: 1, paymentMethodId: method.id, expectedUnitPrice: 15_000,
        buyer: sale.studentProfileId ? { kind: "student", studentProfileId: sale.studentProfileId } : { kind: "walkIn", name: null },
        actorUserId: receptionist, now: at(sale.daysAgo),
      }),
    );
    if (!sold.ok) throw new Error(`Sell a code card: ${sold.error}`);
  }
  line(`  codes: "${Z7_CODES_TITLE}" (20 cards received, 3 sold)`);
}

/**
 * Y14 (D-Y14): a workbook bought in the same step as checking in, at
 * Downtown, through the real writers on ONE transaction per check-in —
 * `recordPayment` (+ its `payment.record` audit row) then
 * `sellSessionWorkbooksOrThrow` (Y13's `sellWorkbook` per workbook, with its
 * `workbook.sale` audit row), both with `historicalBackfill`:
 * 1. **"Exam-week booklet"** — Mona El-Sayed's (teacher.downtown), EGP 50 a
 *    copy, a 20% cut, no class; 20 copies received four days ago.
 * 2. **"Revision day (workbooks at check-in)"** — a closed one-time session
 *    three days ago with Mona (EGP 100, 20% cut), the booklet attached to it.
 *    Three students checked in and paid: the first bought one booklet, the
 *    second two, the third none. Its receipt's Workbooks section: 3 copies,
 *    EGP 150 (branch EGP 30, teacher EGP 120).
 * 3. **The next upcoming session of Mona's class** has the booklet attached
 *    too (beside the class's own Physics revision workbook).
 * The booklet ends with 17 on hand. RESUMABLE: the booklet is found by title;
 * a closed revision day is finished; a check-in with a payment is skipped; a
 * link already there is kept.
 */
async function seedWorkbookCheckIns(ctx: Centre, today: Date) {
  if (ctx.branch.key !== "downtown") return;
  const centerId = ctx.center.id;
  const manager = ctx.managerId ?? ctx.actorId;
  const receptionist = ctx.receptionistId ?? ctx.actorId;
  const teacherId = ctx.teacherIds.mona;
  const method = ctx.methods[0];
  const students = ctx.students.filter((student) => !student.login).slice(4, 7);
  if (!teacherId || !method || students.length < 3) return;
  const BOOKLET = "Exam-week booklet";
  const TITLE = "Revision day (workbooks at check-in)";

  let booklet = await prisma.workbook.findFirst({ where: { centerId, title: BOOKLET } });
  if (!booklet) {
    const created = await prisma.$transaction(
      (tx) =>
        createWorkbook(tx, {
          centerId, teacherId, classGroupId: null, title: BOOKLET, price: 5_000,
          centerShareType: "PERCENTAGE", centerShareValue: 20, actorUserId: manager,
        }),
      WRITE_TRANSACTION_OPTIONS,
    );
    if (!created.ok) throw new Error(`Workbook ${BOOKLET}: ${created.error}`);
    booklet = await prisma.workbook.findFirstOrThrow({ where: { centerId, id: created.workbookId } });
  }
  const bookletId = booklet.id;
  if ((await prisma.workbookStockMovement.count({ where: { centerId, workbookId: bookletId, kind: "RECEIVED" } })) === 0) {
    const at = zonedDateTimeToUtc(dateKey(addDays(today, -4)), toMinutes("12:00"), ctx.tz);
    const received = await prisma.$transaction(
      (tx) => recordStockMovement(tx, { centerId, workbookId: bookletId, kind: "RECEIVED", quantity: 20, note: null, actorUserId: manager, now: at }),
      WRITE_TRANSACTION_OPTIONS,
    );
    if (!received.ok) throw new Error(`Receive ${BOOKLET}: ${received.error}`);
  }

  // 2. The history session with sales made at check-in.
  const date = skipFriday(addDays(today, -3));
  const dayKey = dateKey(date);
  let session = await prisma.session.findFirst({ where: { centerId, classGroupId: null, title: TITLE } });
  if (!session) {
    session = await prisma.session.create({
      data: {
        centerId,
        classGroupId: null,
        title: TITLE,
        isManual: true,
        teacherId,
        roomId: ctx.rooms[2]?.id ?? ctx.rooms[0]?.id ?? null,
        date,
        startTime: "16:00",
        endTime: "18:00",
        priceSnapshot: 10_000,
        centerShareType: "PERCENTAGE",
        centerShareValue: 20,
      },
    });
  }
  if (!session.closedAt) {
    const sessionId = session.id;
    if (!(await prisma.sessionWorkbook.findFirst({ where: { centerId, sessionId, workbookId: bookletId } }))) {
      const linked = await prisma.$transaction(
        (tx) => attachSessionWorkbook(tx, { centerId, sessionId, workbookId: bookletId, actorUserId: manager }),
        WRITE_TRANSACTION_OPTIONS,
      );
      if (!linked.ok) throw new Error(`Attach ${BOOKLET}: ${linked.error}`);
    }
    const buys = [1, 2, 0];
    for (const [index, student] of students.entries()) {
      const checkInAt = zonedDateTimeToUtc(dayKey, toMinutes("16:05") + index * 3, ctx.tz);
      let attendee = await prisma.sessionAttendee.findFirst({ where: { centerId, sessionId, studentProfileId: student.profileId } });
      if (!attendee) {
        attendee = await createAttendance(
          prisma,
          { centerId, sessionId, studentProfileId: student.profileId, enrollmentId: null, isDropIn: true, recordedBy: receptionist },
          { historicalBackfill: true, status: "PRESENT", now: checkInAt },
        );
      }
      if ((await prisma.payment.count({ where: { centerId, sessionAttendeeId: attendee.id } })) > 0) continue;
      const attendeeId = attendee.id;
      const quantity = buys[index] ?? 0;
      await prisma.$transaction(async (tx) => {
        const recorded = await recordPayment(tx, centerId, attendeeId, method.id, receptionist, { historicalBackfill: true, now: checkInAt });
        if (!recorded.ok) throw new Error(`Check-in payment in ${TITLE}: ${recorded.error}`);
        await writePaymentRecordAudit(tx, centerId, receptionist, recorded.payment);
        // The same transaction: the booklet the student bought at the desk.
        const sold = await sellSessionWorkbooksOrThrow(tx, {
          centerId,
          sessionId,
          purchases: quantity > 0 ? [{ workbookId: bookletId, quantity, expectedUnitPrice: 5_000 }] : [],
          paymentMethodId: method.id,
          buyer: { kind: "student", studentProfileId: student.profileId },
          sessionAttendeeId: attendeeId,
          actorUserId: receptionist,
          now: checkInAt,
          historicalBackfill: true,
        });
        if (sold.outOfStock.length > 0) throw new Error(`${BOOKLET}: out of stock`);
        await tx.payment.updateMany({ where: { id: recorded.payment.id, centerId }, data: { recordedAt: checkInAt } });
      }, WRITE_TRANSACTION_OPTIONS);
    }
    const closed = await closeSession(prisma, centerId, sessionId, {
      closedBy: receptionist,
      now: zonedDateTimeToUtc(dayKey, toMinutes("18:05"), ctx.tz),
    });
    if (!closed.ok) throw new Error(`Close ${TITLE}: ${closed.error}`);
    line(`  workbooks at check-in: "${TITLE}" on ${dayKey}`);
  }

  // 3. The next upcoming session of Mona's class offers the booklet too.
  const monaClass = ctx.classes.find((row) => row.group.teacherId === teacherId)?.group;
  if (!monaClass) return;
  const upcoming = await prisma.session.findFirst({
    where: { centerId, classGroupId: monaClass.id, date: { gt: today }, status: "SCHEDULED", rescheduledToId: null, closedAt: null },
    orderBy: [{ date: "asc" }, { startTime: "asc" }],
  });
  if (upcoming && !(await prisma.sessionWorkbook.findFirst({ where: { centerId, sessionId: upcoming.id, workbookId: bookletId } }))) {
    const linked = await prisma.$transaction(
      (tx) => attachSessionWorkbook(tx, { centerId, sessionId: upcoming.id, workbookId: bookletId, actorUserId: manager }),
      WRITE_TRANSACTION_OPTIONS,
    );
    if (!linked.ok) throw new Error(`Attach ${BOOKLET} to ${dateKey(upcoming.date)}: ${linked.error}`);
    line(`  workbooks: "${BOOKLET}" attached to the session on ${dateKey(upcoming.date)}`);
  }
}

// ── Money and workflow ───────────────────────────────────────────────────────

/**
 * Y12 (D-Y12): settling is per session, in one step. Per Center 60 branch:
 * 1. **one legacy APPROVED period settlement** (the first history week of one
 *    teacher — Mona at Downtown, Salma at Nasr City), drafted by the manager
 *    and approved by the owner, so the Older settlements panel can finish it
 *    (D-12: the manager who drafted it cannot pay it; the owner can);
 * 2. **per-session PAID settlements** (`payTeacherForSession`, paid by the
 *    manager that evening) for every closed session up to 8 days ago,
 *    leaving the last 7 days unsettled for the day view's Pay teacher and
 *    "Not settled only".
 * BUG1: a session of the last 21 days says how its teacher was paid — cash, the
 * branch's second method, or a split over both, in turn. An older one says
 * "Not recorded", as a payout from before BUG1 does.
 * Through the real writers, each payout with its `settlement.pay` audit row on
 * its own transaction. RESUMABLE: a session already holding a settlement (or
 * claimed by the legacy period) is skipped; the legacy period is created once.
 */
async function seedSettlements(ctx: Centre, today: Date, historyStart: Date) {
  const centerId = ctx.center.id;
  if (ctx.branch.key === "nokhba") return;
  const legacyTeacherKey: Record<string, string> = { downtown: "mona", nasrcity: "salma" };
  const actor = ctx.actorId;
  const approver = { userId: ctx.ownerId ?? actor, isOwner: ctx.ownerId !== null };

  const legacyKey = legacyTeacherKey[ctx.branch.key];
  if (legacyKey) {
    const teacherId = ctx.teacherIds[legacyKey];
    const legacyTo = addDays(historyStart, 6);
    let legacy = await prisma.settlement.findFirst({
      where: { centerId, teacherId, sessionId: null, status: { not: "CANCELLED" } },
    });
    if (!legacy) {
      const created = await prisma.$transaction(
        (tx) => createPeriodSettlement(tx, centerId, teacherId, historyStart, legacyTo, actor, { legacyFixture: true }),
        WRITE_TRANSACTION_OPTIONS,
      );
      if (!created.ok) throw new Error(`Legacy settlement ${legacyKey}: ${created.error}`);
      legacy = created.settlement;
      await audit(centerId, actor, "settlement.create", "Settlement", legacy.id, {
        teacherId, periodFrom: dateKey(historyStart), periodTo: dateKey(legacyTo),
        totalAmount: legacy.totalAmount, claimedPayments: created.claimedPayments,
      });
    }
    if (legacy.status === "DRAFT") {
      const approved = await approveSettlement(prisma, centerId, legacy.id, approver);
      if (!approved.ok) throw new Error(`Approve legacy ${legacyKey}: ${approved.error}`);
      await audit(centerId, approver.userId, "settlement.approve", "Settlement", legacy.id, {
        status: "APPROVED", totalAmount: approved.settlement.totalAmount, selfApproved: approved.selfApproved,
      });
    }
  }

  const lastSettledDay = addDays(today, -8);
  const sessions = await prisma.session.findMany({
    where: {
      centerId,
      date: { gte: historyStart, lte: lastSettledDay },
      closedAt: { not: null },
      settlements: { none: { status: { not: "CANCELLED" } } },
    },
    select: { id: true, date: true, endTime: true },
    orderBy: [{ date: "asc" }, { startTime: "asc" }, { id: "asc" }],
  });
  let paidCount = 0;
  const [firstMethod, secondMethod] = ctx.methods;
  for (const [index, session] of sessions.entries()) {
    // Paid at hand-over, a little after the session ended, in the branch's day.
    const paidAt = zonedDateTimeToUtc(dateKey(session.date), toMinutes(session.endTime) + 10, ctx.tz);
    const paid = await prisma.$transaction(async (tx) => {
      let paidWith: PaidWithInput[] | undefined;
      if (firstMethod && session.date >= addDays(today, -21)) {
        const { _sum } = await tx.payment.aggregate({ where: { centerId, sessionId: session.id, voided: false, refunded: false }, _sum: { teacherShareSnapshot: true } });
        const half = Math.floor((_sum.teacherShareSnapshot ?? 0) / 200) * 100;
        paidWith =
          index % 3 === 2 && secondMethod && half > 0
            ? [{ paymentMethodId: firstMethod.id, amount: half }, { paymentMethodId: secondMethod.id, amount: (_sum.teacherShareSnapshot ?? 0) - half }]
            : [{ paymentMethodId: (index % 3 === 1 ? secondMethod : undefined)?.id ?? firstMethod.id, amount: null }];
      }
      const result = await payTeacherForSession(tx, centerId, session.id, actor, { now: paidAt, paidWith });
      if (result.ok) {
        await writeAuditRow(tx, {
          centerId, actorUserId: actor, action: "settlement.pay", entityType: "Settlement", entityId: result.settlement.id,
          after: {
            status: "PAID", oneStep: true, teacherId: result.settlement.teacherId, sessionId: session.id,
            totalAmount: result.settlement.totalAmount, claimedPayments: result.claimedPayments,
          },
        });
      }
      return result;
    }, WRITE_TRANSACTION_OPTIONS);
    if (paid.ok) paidCount += 1;
    // A share of 0, or a session the legacy period already claimed, has nothing to pay.
    else if (paid.error !== "nothingToPay" && paid.error !== "sessionAlreadySettled") {
      throw new Error(`Pay teacher for ${session.id}: ${paid.error}`);
    }
  }
  line(`  settlements: ${paidCount} session(s) paid up to ${dateKey(lastSettledDay)}, the last 7 days unsettled${legacyKey ? `; one legacy APPROVED period (${legacyKey})` : ""}`);
}

async function seedExpenses(ctx: Centre, today: Date) {
  const centerId = ctx.center.id;
  if (ctx.branch.rooms.length === 0) return;

  // AA1 (D-AA1): a category's English and Arabic names; `name` (deprecated) takes the English one.
  const names: [string, string][] = [
    ["Rent", "الإيجار"],
    ["Salaries", "المرتبات"],
    ["Utilities", "المرافق"],
    ["Supplies", "المستلزمات"],
    ["Marketing", "التسويق"],
  ];
  const categories: Record<string, string> = {};
  for (const [name, nameAr] of names) {
    const existing = await prisma.expenseCategory.findFirst({ where: { centerId, name } });
    categories[name] = (existing ?? (await prisma.expenseCategory.create({ data: { centerId, name, nameEn: name, nameAr } }))).id;
  }
  const scale = ctx.branch.key === "downtown" ? 1 : ctx.branch.key === "nasrcity" ? 0.9 : 0.6;
  const entries: [string, number, number, string][] = [
    // [category, days ago, EGP, note]
    ["Rent", 12, 12_000, "October rent"],
    ["Rent", 42, 12_000, "September rent"],
    ["Salaries", 3, 8_500, "Front-desk and cleaning staff"],
    ["Salaries", 33, 8_500, "Front-desk and cleaning staff — September"],
    ["Utilities", 9, 1_850, "Electricity and water"],
    ["Utilities", 31, 1_720, "Electricity and water — September"],
    ["Supplies", 6, 650, "Markers, paper and printer toner"],
    ["Supplies", 20, 480, "Whiteboard cleaner and cups"],
    ["Marketing", 15, 1_500, "Social media posts and flyers"],
    ["Marketing", 38, 900, "Back-to-school banner"],
  ];
  for (const [category, daysAgo, egp, note] of entries) {
    const amount = Math.round(egp * scale) * 100;
    const date = addDays(today, -daysAgo);
    // RESUMABLE: an entry already written (same category, day and note) is skipped.
    const already = await prisma.expense.count({ where: { centerId, categoryId: categories[category], date, note } });
    if (already > 0) continue;
    // BUG1: rent and salaries by the second method, the rest in cash; last month's have none ("Not recorded").
    const method = daysAgo > 30 ? undefined : (["Rent", "Salaries"].includes(category) ? ctx.methods[1] : undefined) ?? ctx.methods[0];
    const expense = await prisma.expense.create({
      data: {
        centerId, categoryId: categories[category], amount, date, note, recordedBy: ctx.actorId,
        ...(method ? { paymentMethodId: method.id, methodLabelSnapshot: method.name } : {}),
      },
    });
    await audit(centerId, ctx.actorId, "expense.create", "Expense", expense.id, {
      categoryId: categories[category], amount, date: dateKey(date),
    });
  }
  // One entry recorded twice by mistake and voided (D-24): it stays in the
  // list, struck through, and is left out of every total.
  const duplicateNote = "Markers, paper and printer toner (entered twice)";
  const duplicateDate = addDays(today, -6);
  if ((await prisma.expense.count({ where: { centerId, note: duplicateNote } })) === 0) {
    const duplicate = await prisma.expense.create({
      data: {
        centerId,
        categoryId: categories.Supplies,
        amount: Math.round(650 * scale) * 100,
        date: duplicateDate,
        note: duplicateNote,
        recordedBy: ctx.actorId,
        voided: true,
        voidReason: "Recorded twice — the same receipt is already entered",
        voidedAt: new Date(),
        voidedBy: ctx.actorId,
      },
    });
    await audit(centerId, ctx.actorId, "expense.void", "Expense", duplicate.id, { voided: true });
  }
  line(`  expenses: ${entries.length} across ${names.join(", ")}, plus one voided duplicate`);
}

async function seedRatings(ctx: Centre, today: Date) {
  const centerId = ctx.center.id;
  if (ctx.branch.rooms.length === 0) return;
  const loginUserIds = new Set(ctx.students.filter((student) => student.login).map((student) => student.userId));
  const rows = await prisma.sessionAttendee.findMany({
    where: {
      centerId,
      attendanceStatus: { in: ["PRESENT", "LATE"] },
      session: { date: { gte: addDays(today, -6), lt: today } },
      studentProfileId: { not: null },
    },
    select: { sessionId: true, studentProfile: { select: { userId: true } } },
  });
  const rng = makeRng(hashString(`ratings:${centerId}`));
  let rated = 0;
  for (const row of rows) {
    const studentUserId = row.studentProfile?.userId;
    // Students who can sign in keep their sessions unrated, so the pop-up appears for them.
    if (!studentUserId || loginUserIds.has(studentUserId) || !rng.chance(0.4)) continue;
    const score = rng.chance(0.6) ? 5 : rng.chance(0.7) ? 4 : 3;
    const result = await submitSessionRating(prisma, { studentUserId, sessionId: row.sessionId, score });
    if (result.ok) rated += 1;
  }
  line(`  ratings: ${rated} (last 6 days)`);
}

async function seedReservationsAndRequests(ctx: Centre, catalog: Catalog, today: Date) {
  const centerId = ctx.center.id;
  if (ctx.branch.key !== "downtown" && ctx.branch.key !== "nasrcity") return;

  const confirmingClass = ctx.classes.find((row) => row.def.requiresConfirmation);
  if (confirmingClass) {
    const classGroupId = confirmingClass.group.id;
    // RESUMABLE: each reservation is found first; only a missing one is
    // requested, and only a still-PENDING one is confirmed / rejected.
    const reserve = async (def: PersonDef) => {
      const user = await ensurePerson(def, { phone: true });
      const existing = await prisma.reservation.findFirst({ where: { centerId, classGroupId, studentId: user.id } });
      if (existing) return existing;
      const result = await prisma.$transaction(
        (tx) => reserveOrEnroll(tx, { centerId, classGroupId, studentUserId: user.id }),
        WRITE_TRANSACTION_OPTIONS,
      );
      if (!result.ok || result.kind !== "pending") throw new Error(`Reservation for ${user.email}: ${result.ok ? result.kind : result.error}`);
      return prisma.reservation.findUniqueOrThrow({ where: { id: result.reservationId } });
    };

    if (ctx.branch.key === "downtown") {
      // Pending (a person with no centre yet), confirmed, and rejected inside the 7-day cooldown.
      await reserve(DISCOVER_STUDENT);
      const confirming = await reserve({ key: "res-confirmed", first: "Mostafa", last: "Reda", email: mail("mostafa.reda.res"), locale: "en" });
      if (confirming.status === "PENDING") {
        const confirmed = await prisma.$transaction(
          (tx) => confirmReservation(tx, centerId, confirming.id, ctx.actorId),
          WRITE_TRANSACTION_OPTIONS,
        );
        if (!confirmed.ok) throw new Error(`Confirm reservation: ${confirmed.error}`);
        await audit(centerId, ctx.actorId, "reservation.confirm", "Reservation", confirming.id);
      }
      const rejecting = await reserve({ key: "res-rejected", first: "Hana", last: "Zaki", email: mail("hana.zaki.res"), locale: "en" });
      if (rejecting.status === "PENDING") {
        const rejected = await rejectReservation(prisma, centerId, rejecting.id, ctx.actorId);
        if (!rejected.ok) throw new Error(`Reject reservation: ${rejected.error}`);
        await audit(centerId, ctx.actorId, "reservation.reject", "Reservation", rejecting.id);
      }
    } else {
      await reserve({ key: "res-nasr", first: "Adam", last: "Khalil", email: mail("adam.khalil.res"), locale: "en" });
    }
    line("  reservations: pending / confirmed / rejected (cooldown) seeded");
  }

  // Teacher change requests, written the way the teacher pages write them.
  if (ctx.branch.key === "downtown") {
    const request = async (
      type: "NEW_CLASS" | "NEW_SESSION",
      requestedBy: string,
      payload: Prisma.InputJsonObject,
    ) => {
      // RESUMABLE: one pending request per (type, teacher) is the whole demo.
      const exists = await prisma.changeRequest.count({ where: { centerId, type, requestedBy } });
      if (exists === 0) await prisma.changeRequest.create({ data: { centerId, type, requestedBy, payload } });
    };

    // AA4 (T55): a class request names its price — here the teacher's 130 EGP.
    await request("NEW_CLASS", ctx.teacherIds.karim, classRequestPayload({
      ...catalog.place("EG", "Grade 6", "English"),
      slots: [{ dayOfWeek: 0, startTime: "15:00", endTime: "16:30" }],
      startDate: null,
      endDate: null,
      proposedPrice: 13_000,
      lateThresholdMinutes: 10,
      requiresConfirmation: null,
      sessionBookingMode: null,
      note: "A second weekly group — the Wednesday class is full.",
      contactPhone: null,
    }) as Prisma.InputJsonObject);
    const arabic = ctx.classes.find((row) => row.def.key === "dt-arabic-p6");
    if (arabic) {
      await request("NEW_SESSION", arabic.group.teacherId, {
        classGroupId: arabic.group.id,
        date: dateKey(skipFriday(addDays(today, 9))),
        startTime: "16:00",
        endTime: "17:30",
        note: "Revision before the unit test.",
      });
    }
    // A teacher with no centre at all asking to teach here (from the centre
    // directory). Y9 (D-Y09): the full proposal a non-member sends — two weekly
    // rows, a period, a proposed price, joining options and their phone — the
    // payload `requestToTeachAction` writes (`classRequestPayload`).
    const walid = await ensurePerson(ZERO_CENTRE_TEACHER);
    const periodStart = skipFriday(addDays(today, 14));
    await request("NEW_CLASS", walid.id, classRequestPayload({
      ...catalog.place("EG", "Grade 12", "Physics"),
      slots: [
        { dayOfWeek: 4, startTime: "13:00", endTime: "15:00" },
        { dayOfWeek: 0, startTime: "13:00", endTime: "14:30" },
      ],
      startDate: dateKey(periodStart),
      endDate: dateKey(addDays(periodStart, 90)),
      proposedPrice: 18_000,
      lateThresholdMinutes: 10,
      requiresConfirmation: true,
      sessionBookingMode: "APPROVAL",
      note: "Ten years teaching Thanaweya Amma physics; available on Thursdays and Sundays.",
      contactPhone: normalizePhone("01011112233"),
    }) as Prisma.InputJsonObject);
    line("  change requests: pending NEW_CLASS, NEW_SESSION, and a zero-centre teacher's full request to teach (Y9)");

    // Y10 (D-Y10): two pending schedule requests, filed through the teacher's
    // own writer (`fileScheduleRequest`). Both target dates 14 days out or
    // more, beyond the seeded holiday's window (4–13 days), so nothing later
    // in the seed cancels what they name. RESUMABLE: one per (type, teacher).
    const scheduleRequestExists = (type: "RESCHEDULE_SESSION" | "END_CLASS", requestedBy: string) =>
      prisma.changeRequest.count({ where: { centerId, type, requestedBy } });
    const monaArabic = ctx.classes.find((row) => row.def.key === "dt-arabic-s3");
    const monaId = ctx.teacherIds.mona;
    if (monaArabic && monaId && (await scheduleRequestExists("RESCHEDULE_SESSION", monaId)) === 0) {
      // Mona (teacher.downtown) asks to move a Sunday Arabic · Grade 12 session to the Monday after.
      const target = await prisma.session.findFirst({
        where: {
          centerId,
          classGroupId: monaArabic.group.id,
          date: { gte: addDays(today, 14) },
          status: "SCHEDULED",
          closedAt: null,
          rescheduledToId: null,
        },
        orderBy: [{ date: "asc" }, { startTime: "asc" }],
        select: { id: true, date: true },
      });
      if (target) {
        const filed = await fileScheduleRequest(prisma, {
          centerId,
          teacherUserId: monaId,
          actor: { kind: "teacher" },
          request: {
            type: "RESCHEDULE_SESSION",
            details: {
              sessionId: target.id,
              date: dateKey(skipFriday(addDays(target.date, 1))),
              startTime: "17:00",
              endTime: "19:00",
              reason: "A school trip that Sunday — most of the group is away.",
            },
          },
        });
        if (!filed.ok) throw new Error(`Seed reschedule request: ${filed.error}`);
      }
    }
    const heshamMath = ctx.classes.find((row) => row.def.key === "dt-math-s2");
    const heshamId = ctx.teacherIds.hesham;
    if (heshamMath && heshamId && (await scheduleRequestExists("END_CLASS", heshamId)) === 0) {
      // Hesham (teacher.shared) asks to end Mathematics · Grade 11 four weeks from today.
      const lastDate = dateKey(addDays(today, 28));
      if (lastDate < dateKey(heshamMath.group.endDate)) {
        const filed = await fileScheduleRequest(prisma, {
          centerId,
          teacherUserId: heshamId,
          actor: { kind: "teacher" },
          request: {
            type: "END_CLASS",
            details: {
              classGroupId: heshamMath.group.id,
              lastDate,
              reason: "I'm moving this group to Nasr City from next month.",
            },
          },
        });
        if (!filed.ok) throw new Error(`Seed end-class request: ${filed.error}`);
      }
    }
    line("  change requests: Mona's pending reschedule and Hesham's pending end-class request (Y10)");

    // AA14 (U4): one request the branch changed, waiting for the teacher —
    // Hesham asked for an extra Mathematics session, the manager approved it two
    // hours later in Room 1, through the real writer (`answerSessionRequest`).
    // It waits the branch's 3 days, then reads as Expired. RESUMABLE: one.
    const heshamSession = await prisma.changeRequest.findFirst({
      where: { centerId, type: "NEW_SESSION", requestedBy: heshamId },
      select: { id: true, status: true },
    });
    if (heshamMath && heshamId && !heshamSession) {
      const date = skipFriday(addDays(today, 18));
      const asked = await prisma.changeRequest.create({
        data: {
          centerId,
          type: "NEW_SESSION",
          requestedBy: heshamId,
          payload: sessionRequestPayload({
            classGroupId: heshamMath.group.id,
            title: null,
            subjectId: null,
            gradeId: null,
            educationSystemId: null,
            proposedPrice: null,
            date: dateKey(date),
            startTime: "16:00",
            endTime: "17:30",
            preferredRoomId: null,
            note: "An extra hour on integration before the monthly exam.",
            contactPhone: null,
            revision: false,
          }) as Prisma.InputJsonObject,
        },
      });
      const answered = await answerSessionRequest(
        prisma,
        centerId,
        asked.id,
        { roomId: ctx.rooms[0].id, extraRoomIds: [], date, startTime: "18:00", endTime: "19:30" },
        { actorUserId: ctx.actorId, confirmConflicts: true, can: () => true },
      );
      if (!answered.ok) throw new Error(`Seed branch offer: ${answered.error}`);
      line("  change requests: the branch changed Hesham's session request — waiting for the teacher (AA14)");
    }
  }
  // Y9 (D-Y09): a member's pending session request at Nasr City — Salma asks
  // for an extra session on her Grade 11 English class, with a preferred room.
  if (ctx.branch.key === "nasrcity") {
    const salmaId = ctx.teacherIds.salma;
    const english = ctx.classes.find((row) => row.def.key === "nc-english-s2");
    const pending = await prisma.changeRequest.count({ where: { centerId, type: "NEW_SESSION", requestedBy: salmaId } });
    if (salmaId && english && pending === 0) {
      await prisma.changeRequest.create({
        data: {
          centerId,
          type: "NEW_SESSION",
          requestedBy: salmaId,
          payload: sessionRequestPayload({
            classGroupId: english.group.id,
            title: null,
            subjectId: null,
            gradeId: null,
            educationSystemId: null,
            proposedPrice: null,
            date: dateKey(skipFriday(addDays(today, 8))),
            startTime: "18:00",
            endTime: "19:30",
            preferredRoomId: ctx.rooms[2]?.id ?? null,
            note: "Revision before the mid-term — the class asked for it.",
            contactPhone: null,
            // Y16 — marked as a revision request (the branch sets seats and booking on approval).
            revision: true,
          }) as Prisma.InputJsonObject,
        },
      });
    }
    line("  change requests: Salma's pending session request (Y9)");
  }
}

// ── Parents ──────────────────────────────────────────────────────────────────

/**
 * Y16 (D-Y16) — two upcoming revisions, each with a few bookings, through the
 * real writers (`createManualSession` / `createOneOffSession` with revision
 * settings, `requestBooking`, `confirmBooking`), and teacher.shared's public
 * profile (`saveTeacherPublicProfile`). Dated 16 and 17 days out — past the
 * holiday's 4–13 day window and Y10's day-14 requests. Resumable: a revision
 * already there is kept and only its bookings are topped up; an existing
 * booking answers `alreadyBooked` and is left alone.
 *
 * 1. Downtown — a **class revision** on Physics · Grade 12 (Yasser), 60
 *    seats (more than its rooms), Instant, its own price of EGP 120: booked by
 *    student.nasrcity (Mariam — not a Downtown student), student.downtown
 *    (Youssef) and one student enrolled in the class (enrolled may book too).
 * 2. Nasr City — a **one-time revision** "Biology final revision" (Omar),
 *    Needs approval, at most 40 booked online, the rooms' seats: three requests
 *    (Youssef from Downtown and two Nasr City students); the branch manager
 *    confirms one, two wait in Approvals.
 */
async function seedRevisions(centres: Centre[], catalog: Catalog, today: Date) {
  const downtown = centres.find((ctx) => ctx.branch.key === "downtown");
  const nasr = centres.find((ctx) => ctx.branch.key === "nasrcity");
  if (!downtown || !nasr) return;
  line("\n■ Revisions (Y16)");
  const mariam = nasr.students.find((student) => student.key === "nc-mariam");
  const youssef = downtown.students.find((student) => student.key === "dt-youssef");

  const book = async (centerId: string, sessionId: string, studentUserId: string) => {
    const result = await runInTransaction(prisma, (tx) => requestBooking(tx, { centerId, sessionId, studentUserId }));
    if (!result.ok && result.error !== "alreadyBooked") throw new Error(`Revision booking: ${result.error}`);
    return result.ok ? result.booking : null;
  };

  // 1. Downtown — Physics · Grade 12, a class revision with 60 seats.
  const physics = downtown.classes.find((row) => row.def.key === "dt-physics-s3");
  if (physics) {
    const centerId = downtown.center.id;
    const day = skipFriday(addDays(today, 16));
    let revision = await prisma.session.findFirst({
      where: { centerId, classGroupId: physics.group.id, kind: "REVISION" },
      select: { id: true },
    });
    if (!revision) {
      const created = await createManualSession(
        prisma,
        centerId,
        {
          classGroupId: physics.group.id,
          teacherId: physics.group.teacherId,
          roomId: physics.roomId,
          extraRoomIds: physics.extraRoomIds,
          date: day,
          startTime: "10:00",
          endTime: "13:00",
          revision: { seatLimit: 60, bookingMode: "INSTANT", price: 12_000 },
        },
        { confirmConflicts: true, actorUserId: downtown.actorId },
      );
      if (!created.ok) throw new Error(`Downtown revision: ${created.error}`);
      revision = { id: created.sessionId };
      line(`  Downtown: class revision on dt-physics-s3, ${dateKey(day)} 10:00–13:00, 60 seats, Instant`);
    }
    const enrolled = await prisma.enrollment.findFirst({
      where: { centerId, classGroupId: physics.group.id, status: "ACTIVE" },
      orderBy: { createdAt: "asc" },
      select: { studentProfile: { select: { userId: true } } },
    });
    const bookers = [mariam?.userId, youssef?.userId, enrolled?.studentProfile.userId].filter(
      (id): id is string => Boolean(id),
    );
    for (const userId of bookers) await book(centerId, revision.id, userId);
    line(`  Downtown: ${bookers.length} bookings on the class revision (confirmed at once)`);
  }

  // 2. Nasr City — a one-time revision that needs approval.
  {
    const centerId = nasr.center.id;
    const title = "Biology final revision";
    const day = skipFriday(addDays(today, 17));
    let revision = await prisma.session.findFirst({
      where: { centerId, classGroupId: null, kind: "REVISION", title },
      select: { id: true },
    });
    if (!revision && nasr.teacherIds.omar && nasr.rooms[3] && nasr.rooms[4]) {
      const created = await createOneOffSession(
        prisma,
        centerId,
        {
          title,
          ...catalog.place("EG", "Grade 12", "Biology"),
          teacherId: nasr.teacherIds.omar,
          roomId: nasr.rooms[3].id,
          extraRoomIds: [nasr.rooms[4].id],
          date: day,
          startTime: "11:00",
          endTime: "13:30",
          price: 10_000,
          centerShareType: "PERCENTAGE",
          centerShareValue: 15,
          revision: { seatLimit: null, bookingMode: "APPROVAL" },
        },
        { confirmConflicts: true, actorUserId: nasr.actorId },
      );
      if (!created.ok) throw new Error(`Nasr City revision: ${created.error}`);
      revision = { id: created.sessionId };
      line(`  Nasr City: one-time revision "${title}", ${dateKey(day)} 11:00–13:30, Needs approval`);
    }
    if (revision) {
      const locals = nasr.students
        .filter((student) => student.key !== "nc-mariam" && student.key !== "nc-ziad")
        .slice(0, 2);
      const bookers = [youssef?.userId, ...locals.map((student) => student.userId)].filter(
        (id): id is string => Boolean(id),
      );
      for (const userId of bookers) await book(centerId, revision.id, userId);
      const confirmed = await prisma.sessionBooking.count({ where: { centerId, sessionId: revision.id, status: "CONFIRMED" } });
      const firstPending = await prisma.sessionBooking.findFirst({
        where: { centerId, sessionId: revision.id, status: "PENDING", studentId: locals[0]?.userId ?? "" },
        select: { id: true },
      });
      if (confirmed === 0 && firstPending) {
        const result = await runInTransaction(prisma, (tx) =>
          confirmBooking(tx, centerId, firstPending.id, nasr.managerId ?? nasr.actorId),
        );
        if (!result.ok) throw new Error(`Nasr City revision confirm: ${result.error}`);
      }
      line(`  Nasr City: ${bookers.length} booking requests on the one-time revision (1 confirmed, the rest pending)`);
    }
  }
}

/**
 * Y17 (D-Y17) — a Downtown class at the same weekday and time as one
 * student.downtown is enrolled in (`DEV_Y_CLASH`), open for enrolment and
 * enrolled by no one, so Enrol on Discover shows the clash warning. Through
 * the real writer; found again by subject, grade, system and teacher (resumable).
 */
async function seedClashClass(centres: Centre[], catalog: Catalog, terms: Record<TermKey, TermWindow>, today: Date) {
  const ctx = centres.find((centre) => centre.branch.key === DEV_Y_CLASH.branch);
  const teacherId = ctx?.teacherIds[DEV_Y_CLASH.teacher];
  const room = ctx?.rooms[DEV_Y_CLASH.room];
  if (!ctx || !teacherId || !room) return;
  line("\n■ Clash class (Y17)");
  const centerId = ctx.center.id;
  const { subjectId, gradeId, educationSystemId } = catalog.place(DEV_Y_CLASH.system, DEV_Y_CLASH.grade, DEV_Y_CLASH.subject);
  const existing = await prisma.classGroup.findFirst({
    where: { centerId, subjectId, gradeId, educationSystemId, teacherId },
    select: { id: true },
  });
  if (existing) {
    line(`  ${DEV_Y_CLASH.subject} · ${DEV_Y_CLASH.grade}: already there`);
    return;
  }
  const created = await createClassWithSessions(
    prisma,
    centerId,
    {
      teacherId,
      subjectId,
      gradeId,
      educationSystemId,
      roomId: room.id,
      extraRoomIds: [],
      price: DEV_Y_CLASH.price,
      centerShareType: "PERCENTAGE",
      centerShareValue: 15,
      lateThresholdMinutes: 10,
      acceptsNewStudents: true,
      requiresConfirmation: false,
      sessionBookingMode: "OFF",
      overCapacityEnabled: false,
      maxStudents: null,
      startDate: addDays(today, 1),
      endDate: terms.FULL.endDate,
      termId: (await termIdsByName(centerId)).get(terms.FULL.name) ?? null,
      slots: [{ dayOfWeek: DEV_Y_CLASH.day, startTime: DEV_Y_CLASH.start, endTime: DEV_Y_CLASH.end }],
    },
    { confirmConflicts: true, actorUserId: ctx.actorId, now: new Date() },
  );
  if (!created.ok) throw new Error(`Clash class: ${created.error}`);
  line(`  ${DEV_Y_CLASH.subject} · ${DEV_Y_CLASH.grade} (Saturdays ${DEV_Y_CLASH.start}–${DEV_Y_CLASH.end}), Instant, no one enrolled — clashes with ${DEV_Y_CLASH.clashesWithClassKey}`);
}

/**
 * Y19 (D-Y19) — `user.banned` (`BANNED_USER`), banned by the seeded platform
 * admin through the real writer (`banUser`: the reason on the row, every
 * session cut, `platform.user.ban` audited). Resumable: an account already
 * banned is left as it is.
 */
async function seedBannedAccount(adminId: string) {
  line("\n■ Banned account (Y19)");
  const user = await ensurePerson(BANNED_USER);
  if (user.bannedAt) {
    line(`  ${BANNED_USER.email}: already banned`);
    return;
  }
  const result = await banUser(prisma, { actorUserId: adminId, userId: user.id, reason: DEV_Y_BAN.reason });
  if (!result.ok) throw new Error(`seed: banning ${BANNED_USER.email} failed: ${result.error}`);
  line(`  ${BANNED_USER.email}: banned`);
}

/**
 * Y22 (D-Y22) — two KayEdu announcements (`DEV_Y_ANNOUNCEMENTS`: all owners,
 * all students) through the real `publishAnnouncement`, and an internal note
 * on Al Nokhba Academy (`DEV_Y_NOTE`) through `addAdminNote` — each audited
 * by its writer, ids only. No notice is written here: each person's bell
 * works out its own on read. RESUMABLE: an announcement only while none has
 * its English title; the note only while the organization has none with its
 * text.
 */
async function seedAnnouncementsAndNotes(adminId: string) {
  line("\n■ KayEdu announcements and notes (Y22)");
  for (const def of DEV_Y_ANNOUNCEMENTS) {
    if (await prisma.platformAnnouncement.findFirst({ where: { titleEn: def.titleEn }, select: { id: true } })) {
      line(`  "${def.titleEn}": already published — left as it is`);
      continue;
    }
    const result = await publishAnnouncement(prisma, {
      actorUserId: adminId,
      announcement: { titleAr: def.titleAr, bodyAr: def.bodyAr, titleEn: def.titleEn, bodyEn: def.bodyEn, audience: def.audience, organizationId: null },
    });
    if (!result.ok) throw new Error(`seed: announcement "${def.titleEn}" failed: ${result.error}`);
    line(`  published to ${def.audience}: "${def.titleEn}"`);
  }
  const organization = await prisma.organization.findFirst({ where: { name: DEV_Y_NOTE.organization, ownerUserId: null }, select: { id: true } });
  if (!organization) throw new Error(`seed: the note needs ${DEV_Y_NOTE.organization}`);
  if (await prisma.adminNote.findFirst({ where: { organizationId: organization.id, body: DEV_Y_NOTE.body }, select: { id: true } })) {
    line(`  ${DEV_Y_NOTE.organization}: note already added — left as it is`);
  } else {
    const note = await addAdminNote(prisma, { actorUserId: adminId, subject: { organizationId: organization.id }, body: DEV_Y_NOTE.body });
    if (!note.ok) throw new Error(`seed: note failed: ${note.error}`);
    line(`  ${DEV_Y_NOTE.organization}: internal note added`);
  }
}

/**
 * Y21 (D-Y21) — KayEdu billing (`DEV_Y_BILLING`), through the admin's own
 * writers (`lib/db/billing.ts`, each audited): the premium price, then each
 * organization's plan, then its payments. RESUMABLE: the price is set only
 * while unset, a plan only while the organization has none, and payments only
 * while the organization has none at all (a re-run, or a payment an admin
 * recorded while testing, is left alone). Before the W world, whose
 * teacher.premium is granted by a premium payment at this price.
 */
async function seedBilling(centres: Centre[], adminId: string) {
  line("\n■ KayEdu billing (Y21)");
  if ((await premiumMonthlyPrice(prisma)) === null) {
    const set = await setPremiumMonthlyPrice(prisma, { actorUserId: adminId, price: DEV_Y_BILLING.premiumMonthlyPrice });
    if (!set.ok) throw new Error(`seed: premium price failed: ${set.error}`);
    line("  premium price set");
  } else {
    line("  premium price already set — left as it is");
  }

  const today = billingToday();
  const organizationOf = (branchKey: string) => {
    const ctx = centres.find((centre) => centre.branch.key === branchKey);
    if (!ctx) throw new Error(`seed: billing needs the ${branchKey} branch`);
    return ctx.center.organizationId;
  };
  const pay = async (organizationId: string, from: string, to: string, amount: number): Promise<string> => {
    const payment: PaymentInput = {
      amount,
      periodFrom: from,
      periodTo: to,
      method: "BANK_TRANSFER",
      reference: null,
      paidAt: from < today ? from : today,
    };
    const result = await recordOrganizationPayment(prisma, { actorUserId: adminId, organizationId, payment });
    if (!result.ok) throw new Error(`seed: billing payment ${from}..${to} failed: ${result.error}`);
    return result.id;
  };

  for (const [label, def] of [
    ["Center 60", DEV_Y_BILLING.center60],
    ["Al Nokhba Academy", DEV_Y_BILLING.nokhba],
    ["Al Amal Learning Hub", DEV_Y_BILLING.alAmal],
  ] as const) {
    const organizationId = organizationOf(def.branch);
    const startDate = addMonthsToDay(today, -def.startMonthsAgo);
    const plan = {
      monthlyPrice: def.monthlyPrice,
      cycle: def.cycle,
      customMonths: null,
      billingDay: Math.min(Number(startDate.slice(8, 10)), 28),
      startDate,
      upfrontMonths: null,
      graceDays: def.graceDays,
      notes: def === DEV_Y_BILLING.center60 ? DEV_Y_BILLING.notes : null,
    };
    const existing = await prisma.organizationBilling.findUnique({ where: { organizationId }, select: { id: true } });
    if (existing) {
      line(`  ${label}: plan already set — left as it is`);
    } else {
      const set = await setOrganizationBillingPlan(prisma, { actorUserId: adminId, organizationId, plan });
      if (!set.ok) throw new Error(`seed: ${label} plan failed: ${set.error}`);
      line(`  ${label}: plan set (${def.cycle}, from ${startDate})`);
    }
    if ((await prisma.platformPayment.count({ where: { organizationId } })) > 0) {
      line(`  ${label}: payments already recorded — left as they are`);
      continue;
    }
    const first = firstDueDay(plan);
    const period = (fromMonths: number, months: number) => {
      const from = addMonthsToDay(first, fromMonths);
      return [from, shiftDay(addMonthsToDay(first, fromMonths + months), -1)] as const;
    };
    if (def === DEV_Y_BILLING.center60) {
      const [q1From, q1To] = period(0, 3);
      const [q2From, q2To] = period(3, 3);
      const [q3From, q3To] = period(6, 3);
      await pay(organizationId, q1From, q1To, def.monthlyPrice * 3);
      await pay(organizationId, q2From, q2To, def.monthlyPrice * 3);
      const mistaken = await pay(organizationId, q3From, q3To, def.monthlyPrice * 3);
      const voided = await voidPlatformPayment(prisma, { actorUserId: adminId, paymentId: mistaken, reason: DEV_Y_BILLING.voidReason });
      if (!voided.ok) throw new Error(`seed: Center 60's void failed: ${voided.error}`);
      line(`  ${label}: two quarters paid through ${q2To}; a third recorded and voided`);
    } else if (def === DEV_Y_BILLING.nokhba) {
      const [m1From, m1To] = period(0, 1);
      const through = shiftDay(today, DEV_Y_BILLING.nokhba.paidThroughDaysAhead);
      await pay(organizationId, m1From, m1To, def.monthlyPrice);
      await pay(organizationId, shiftDay(m1To, 1), through, def.monthlyPrice);
      line(`  ${label}: paid through ${through} — due in ${DEV_Y_BILLING.nokhba.paidThroughDaysAhead + 1} days`);
    } else {
      line(`  ${label}: nothing paid — first due ${first}, overdue`);
    }
  }
}

/**
 * Y18 (D-Y18) — the school year's end (`DEV_Y_YEAR_END`). Through the real
 * writers, in this order, each step skipped when already done (RESUMABLE):
 * 1. the two students' account grades and system (`setAccountGrade`), while Egyptian
 *    National has no year end yet — so no CHANGED decision is recorded;
 * 2. Egyptian National's year end, 30 June (`updateCatalogEntry`, the
 *    platform admin's writer, audited; its name and default cut unchanged);
 * 3. Farida's Stay for this year (`recordYearDecision`).
 * student.downtown is then owed the prompt; nothing is written for them.
 */
async function seedYearEnd(catalog: Catalog, adminId: string) {
  line("\n■ School year end (Y18)");
  const systemId = catalog.systemIds[DEV_Y_YEAR_END.system];
  const system = await prisma.catalogEducationSystem.findUniqueOrThrow({ where: { id: systemId } });
  const people = [DEV_Y_YEAR_END.prompted, DEV_Y_YEAR_END.stayed];
  for (const person of people) {
    const user = await prisma.user.findUnique({ where: { email: mail(person.email) }, select: { id: true, gradeId: true } });
    if (!user) throw new Error(`Year end: ${person.email} must exist`);
    if (user.gradeId) continue;
    if (system.yearEndMonth !== null) {
      line(`  ${person.email}: no account grade but the year end is already set — setting it now records CHANGED (no prompt)`);
    }
    const result = await setAccountGrade(prisma, user.id, catalog.grade(person.grade).id, undefined, undefined, systemId);
    if (!result.ok) throw new Error(`Year end: ${person.email}'s account grade: ${result.error}`);
    line(`  ${person.email}: account grade ${person.grade}`);
  }
  if (system.yearEndMonth !== DEV_Y_YEAR_END.month || system.yearEndDay !== DEV_Y_YEAR_END.day) {
    const updated = await updateCatalogEntry(prisma, adminId, "EDUCATION_SYSTEM", systemId, {
      nameEn: system.nameEn,
      nameAr: system.nameAr,
      defaultFixedCenterShare: system.defaultFixedCenterShare,
      yearEndMonth: DEV_Y_YEAR_END.month,
      yearEndDay: DEV_Y_YEAR_END.day,
    });
    if (!updated.ok) throw new Error(`Year end: ${updated.error}`);
    line(`  ${system.nameEn}: the school year ends on ${DEV_Y_YEAR_END.day}/${DEV_Y_YEAR_END.month}`);
  }
  const stayer = await prisma.user.findUniqueOrThrow({ where: { email: mail(DEV_Y_YEAR_END.stayed.email) }, select: { id: true } });
  const owed = await pendingYearPrompt(prisma, stayer.id, new Date());
  if (owed) {
    const stayed = await recordYearDecision(prisma, stayer.id, { systemId: owed.systemId, yearKey: owed.yearKey, decision: "STAY" });
    if (!stayed.ok) throw new Error(`Year end: Stay: ${stayed.error}`);
    line(`  ${DEV_Y_YEAR_END.stayed.email}: chose Stay for ${owed.yearKey}`);
  }
  const prompted = await prisma.user.findUniqueOrThrow({ where: { email: mail(DEV_Y_YEAR_END.prompted.email) }, select: { id: true } });
  line(`  ${DEV_Y_YEAR_END.prompted.email}: ${(await pendingYearPrompt(prisma, prompted.id, new Date())) ? "owed the prompt" : "NOT owed the prompt (decided earlier)"}`);
}

/** Y16 — teacher.shared (Hesham) has a public bio and picks his Downtown photo. Written once. */
async function seedTeacherProfile(centres: Centre[]) {
  const downtown = centres.find((ctx) => ctx.branch.key === "downtown");
  const heshamId = downtown?.teacherIds.hesham;
  if (!downtown || !heshamId) return;
  if (await prisma.teacherPublicProfile.findUnique({ where: { userId: heshamId }, select: { id: true } })) return;
  const membership = await prisma.membership.findFirst({
    where: { centerId: downtown.center.id, userId: heshamId, role: "TEACHER", active: true },
    select: { id: true },
  });
  const result = await saveTeacherPublicProfile(prisma, heshamId, {
    visible: true,
    bio: "Mathematics teacher for secondary and American-diploma students. I teach through worked problems first, then the rule — and every class ends with a short quiz.",
    photoMembershipId: membership?.id ?? null,
  });
  if (!result.ok) throw new Error(`Teacher profile: ${result.error}`);
  line("  teacher.shared: public profile with a bio, Downtown photo chosen");
}

async function seedParents(centres: Centre[]) {
  const studentUser = (key: string) => {
    for (const centre of centres) {
      const row = centre.students.find((student) => student.key === key);
      if (row) return { centre, row };
    }
    throw new Error(`Seed student ${key} not found`);
  };
  const family = await ensurePerson(PARENTS.family);
  const nokhba = await ensurePerson(PARENTS.nokhba);

  // A link the demo needs: skipped when it is already ACTIVE the same way. GO3B:
  // the student's invitation opens every branch, a branch's code that branch
  // alone — so an older link is widened when the demo wants the invitation.
  async function ensureLink(parentId: string, declared: typeof PARENTS.family | typeof PARENTS.nokhba, studentKey: string, via: "student" | "branch") {
    const { centre, row } = studentUser(studentKey);
    const existing = await prisma.familyLink.findUnique({
      where: { parentUserId_studentUserId: { parentUserId: parentId, studentUserId: row.userId } },
    });
    if (existing?.status === "ACTIVE" && (via === "branch" || existing.source === "STUDENT_INVITE")) return `${studentKey}: already linked (${existing.source})`;
    const issued =
      via === "student"
        ? await issueStudentInvitation(prisma, {
            studentUserId: row.userId,
            declaredParentFirstName: declared.first,
            declaredParentLastName: declared.last,
            declaredParentFirstNameAr: arabicNameFor(declared.first),
            declaredParentLastNameAr: arabicNameFor(declared.last),
            declaredParentPhone: phones.forKey(declared.key).canonical,
          })
        : await issueBranchCode(prisma, { centerId: centre.center.id, studentProfileId: row.profileId, actorUserId: centre.actorId });
    if (!issued.ok) throw new Error(`Issue a code for ${studentKey}: ${issued.error}`);
    const accepted = await acceptFamilyCode(prisma, { acceptorUserId: parentId, code: issued.code, ip: "seed" });
    if (!accepted.ok) throw new Error(`Accept the code for ${studentKey}: ${accepted.error}`);
    return `${studentKey}: linked (${via === "student" ? "student invitation" : `${centre.branch.name} code`})`;
  }

  line("\n■ Families");
  // Hanan: Yara (her own invitation) and Ziad (Nasr City's printed code).
  line(`  ${PARENTS.family.email}: ${await ensureLink(family.id, PARENTS.family, "dt-yara", "student")}`);
  line(`  ${PARENTS.family.email}: ${await ensureLink(family.id, PARENTS.family, "nc-ziad", "branch")}`);
  // Ashraf: Farida, by her own invitation — so she shows at both her branches (GO3B).
  line(`  ${PARENTS.nokhba.email}: ${await ensureLink(nokhba.id, PARENTS.nokhba, "nk-farida", "student")}`);

  // The two waiting dev codes (fixture rows in the exact shape the issuers write).
  const farida = studentUser("nk-farida").row;
  const mazen = studentUser("dt-mazen");
  const waiting = [
    {
      code: DEV_FAMILY_CODES.studentInvite,
      data: {
        studentUserId: farida.userId,
        source: "STUDENT_INVITE" as const,
        createdBy: farida.userId,
        declaredParentFirstName: "Nadia",
        declaredParentLastName: "Salah",
        declaredParentFirstNameAr: arabicNameFor("Nadia"),
        declaredParentLastNameAr: arabicNameFor("Salah"),
        declaredParentPhone: phones.forKey("nk-farida:second-parent").canonical,
      },
      label: "Farida's invitation for a second parent",
    },
    {
      code: DEV_FAMILY_CODES.branchCode,
      data: {
        studentUserId: mazen.row.userId,
        source: "CENTER_CODE" as const,
        createdBy: mazen.centre.actorId,
        issuingCenterId: mazen.centre.center.id,
      },
      label: `${mazen.centre.branch.name}'s printed code for Mazen (no login)`,
    },
  ];
  for (const item of waiting) {
    const codeHash = hashFamilyCode(item.code);
    const found = await prisma.familyInvitation.findUnique({ where: { codeHash } });
    let state: string = found?.status ?? "created";
    if (!found) {
      const clash =
        item.data.source === "CENTER_CODE"
          ? await prisma.familyInvitation.findFirst({
              where: { studentUserId: item.data.studentUserId, issuingCenterId: item.data.issuingCenterId, source: "CENTER_CODE", status: "PENDING" },
            })
          : null;
      if (clash) state = "skipped — another code from this branch is waiting";
      else await prisma.familyInvitation.create({ data: { ...item.data, codeHash, codeHint: familyCodeHint(item.code) } });
    }
    line(`  waiting code ${item.code.slice(0, 4)}-${item.code.slice(4)} — ${item.label}: ${state}`);
  }
  const summary = await prisma.familyLink.groupBy({ by: ["status", "source"], _count: { _all: true } });
  line(`  family links: ${summary.map((row) => `${row._count._all} ${row.status} ${row.source}`).join(", ")}`);
}

// ── Main ─────────────────────────────────────────────────────────────────────

/**
 * Y3 (D-Y03): one waiting OWNER invitation at Al Amal Learning Hub for
 * `owner.invited@`, an address with no Auth account — through the real writer
 * (`issueStaffInvitation`, audited), with the fixed dev-only token printed in
 * docs/dev-accounts.md. Resumable like the dev codes: a waiting one gets a
 * fresh 7-day expiry (its `expiresAt` only); an accepted, revoked or expired
 * one is left as it is.
 */
/**
 * Z13 (D-Z13; GO3, D-GO3-2): the two people a sign-up is asked about by phone — a
 * Downtown student (enrolled in a class there, so the portal has something to
 * show) and a Nasr City teacher, both with no email and no login. Through the
 * real writers (`createPerson` + the student code + the profile, as
 * `ensureStudents`; `createTeacherMembership` for the teacher) and the
 * seat-claiming enrolment; idempotent — found by their phone, so a re-run (or
 * a tester who already signed up and was linked) changes nothing.
 */
async function seedLinkTargets(centres: Centre[]) {
  const { student, teacher } = DEV_Z_LINK_TARGETS;
  const studentCtx = centres.find((item) => item.branch.key === student.branch);
  const teacherCtx = centres.find((item) => item.branch.key === teacher.branch);
  if (!studentCtx || !teacherCtx) throw new Error("Downtown and Nasr City must exist before the Z13 link targets");
  line("\n■ Sign-up link targets (Z13)");
  const studentPhone = normalizePhone(student.phone)!;
  const teacherPhone = normalizePhone(teacher.phone)!;

  const existingStudent = await prisma.studentProfile.findFirst({ where: { centerId: studentCtx.center.id, phone: studentPhone } });
  if (existingStudent) {
    line(`  student ${student.first} ${student.last} (${student.phone}) at ${studentCtx.branch.name}: already there`);
  } else {
    const template = studentCtx.students[0];
    if (!template) throw new Error("Downtown needs a seeded student before the Z13 student");
    const created = await prisma.$transaction(async (tx) => {
      const user = await createPerson(
        { ...bilingualName(student.first, student.last), email: null, phone: student.phone, altPhone: null, locale: "ar" },
        tx,
      );
      const code = await claimStudentCode(tx, studentCtx.center.id);
      const profile = await tx.studentProfile.create({
        data: {
          userId: user.id,
          centerId: studentCtx.center.id,
          studentCode: code,
          gradeId: template.gradeId,
          educationSystemId: template.educationSystemId,
          ...bilingualName(student.first, student.last),
          email: null,
          phone: studentPhone,
          profileCompletedAt: new Date(),
        },
      });
      return { user, profile };
    }, WRITE_TRANSACTION_OPTIONS);
    await audit(studentCtx.center.id, studentCtx.actorId, "student.create", "StudentProfile", created.profile.id, {
      userId: created.user.id,
      studentCode: created.profile.studentCode,
      via: "seed",
    });
    // One class of their grade, enrolled from today (as ensureClasses enrols,
    // but not backdated: no closed session's roster changes, so every seeded
    // attendance and money figure stays as seed:verify expects it). Never a
    // bookable class or a Y/Z fixture class, and only one with a free seat in
    // its room, so the capacity and booking expectations stay as they were.
    const fixtureClasses = new Set<string>([DEV_Y_GRADE_WARNING.classKey, DEV_Y_GRADE_WARNING.holdingClassKey, DEV_Y_OVER_CAPACITY.classKey, DEV_Z_LATE_JOINER.classKey]);
    let classRow: ClassRow | undefined;
    for (const row of studentCtx.classes) {
      if (!sameYear(row.group, template) || row.def.deactivate || fixtureClasses.has(row.def.key)) continue;
      const group = await prisma.classGroup.findUniqueOrThrow({
        where: { id: row.group.id },
        select: { sessionBookingMode: true, room: { select: { capacity: true } }, _count: { select: { enrollments: { where: { status: "ACTIVE" } } } } },
      });
      if (group.sessionBookingMode !== "OFF" || !group.room || group._count.enrollments + 1 > group.room.capacity) continue;
      classRow = row;
      break;
    }
    if (classRow) {
      const now = new Date();
      await prisma.enrollment.createMany({
        data: [{ centerId: studentCtx.center.id, studentProfileId: created.profile.id, classGroupId: classRow.group.id, status: "ACTIVE" as const, enrolledAt: now, activeSince: now }],
        skipDuplicates: true,
      });
    }
    line(`  + student ${student.first} ${student.last} (${student.phone}) at ${studentCtx.branch.name}, no login${classRow ? `, enrolled in ${classRow.def.key}` : ""}`);
  }

  const existingTeacher = await prisma.membership.findFirst({ where: { centerId: teacherCtx.center.id, role: "TEACHER", phone: teacherPhone } });
  if (existingTeacher) {
    line(`  teacher ${teacher.first} ${teacher.last} (${teacher.phone}) at ${teacherCtx.branch.name}: already there`);
    return;
  }
  const result = await createTeacherMembership(
    prisma,
    teacherCtx.center.id,
    { ...bilingualName(teacher.first, teacher.last), email: null, phone: teacher.phone, altPhone: null, locale: "ar" },
    { actorUserId: teacherCtx.actorId, linkUserId: null, via: "teacher.add", refusePrivileged: false },
  );
  if (!result.ok) throw new Error(`Z13 teacher ${teacher.first} ${teacher.last}: ${result.error}`);
  line(`  + teacher ${teacher.first} ${teacher.last} (${teacher.phone}) at ${teacherCtx.branch.name}, no login`);
}

async function seedOwnerInvite(centres: Centre[], adminId: string) {
  const ctx = centres.find((item) => item.branch.key === DEV_Y_OWNER_INVITE.branch);
  if (!ctx) throw new Error(`The ${DEV_Y_OWNER_INVITE.branch} branch must exist before its Owner invitation`);
  line(`\n■ ${ctx.branch.name} — Owner invitation (Y3)`);
  const existing = await prisma.invitation.findUnique({ where: { token: DEV_Y_OWNER_INVITE.token } });
  if (!existing) {
    await prisma.$transaction(
      (tx) =>
        issueStaffInvitation(tx, {
          centerId: ctx.center.id,
          email: DEV_Y_OWNER_INVITE.email.toLowerCase(),
          role: "OWNER",
          invitedBy: adminId,
          token: DEV_Y_OWNER_INVITE.token,
        }),
      WRITE_TRANSACTION_OPTIONS,
    );
    line(`  + OWNER invitation for ${DEV_Y_OWNER_INVITE.email} (waiting)`);
    return;
  }
  if (existing.status === "PENDING" && existing.expiresAt > new Date()) {
    await prisma.invitation.update({
      where: { id: existing.id },
      data: { expiresAt: new Date(Date.now() + STAFF_INVITE_TTL_DAYS * 24 * 60 * 60 * 1000) },
    });
    line(`  OWNER invitation for ${DEV_Y_OWNER_INVITE.email}: waiting, expiry renewed`);
    return;
  }
  line(`  OWNER invitation for ${DEV_Y_OWNER_INVITE.email}: ${existing.status}${existing.status === "PENDING" ? " (expired)" : ""} — left as it is`);
}

async function main() {
  const mode = guardEnvironment();

  const accounts = seedAccounts();
  if (mode === "dev") {
    // FIRST, before any database write: the same Auth check `npm run
    // seed:preflight` runs (password, project refs, service-role key, address
    // clashes, one probe user created and deleted). A problem stops us here
    // with nothing half-seeded.
    const preflight = await runAuthPreflight(accounts.map((account) => account.email));
    for (const step of preflight.steps) line(`  ${step.ok ? "PASS" : "FAIL"}  ${step.name} — ${step.detail}`);
    if (!preflight.ok) throw new Error("Auth preflight failed - nothing was written. Fix the FAIL line(s) above (npm run seed:preflight repeats this check).");
  }
  auth = mode === "local" ? offlineAuth() : await SeedAuth.connect(accounts.map((account) => account.email));

  line("KayEdu demo seed (P1)");
  line(
    mode === "local"
      ? "  local database: Supabase Auth is skipped (no sign-in accounts are created)"
      : `  ${accounts.length} sign-in accounts in the fixed list`,
  );

  const tz = DEFAULT_TIMEZONE;
  const today = todayInTimezone(tz);
  const historyStart = addDays(today, -35);
  const terms = academicTerms(today);
  const holidayList = holidaysBetween(historyStart, terms.FULL.endDate);
  const holidayKeys = new Set(holidayList.map((holiday) => dateKey(holiday.date)));
  line(`  today (Cairo): ${dateKey(today)}; history from ${dateKey(historyStart)}; Full year ends ${dateKey(terms.FULL.endDate)}`);

  // Platform admin + the global catalog (written as the admin).
  const admin = await ensurePerson(PLATFORM_ADMIN, { isPlatformAdmin: true });
  line("\n■ Global catalog");
  const catalog = await ensureCatalog(prisma, admin.id, line);

  // Centres and their people, structure first.
  const centres: Centre[] = [];
  for (const branch of BRANCHES) {
    // Center 60's Owner must exist before its branches are built (it acts for them).
    if (branch.key === "downtown") await ensurePerson(branch.staff[0]);
    centres.push(await seedCentre(branch, catalog, terms, holidayList));
  }

  // Everyone who studies, then each active centre's classes and calendar.
  for (const ctx of centres) {
    if (ctx.branch.rooms.length === 0) continue;
    await ensureStudents(ctx, catalog);
  }
  for (const ctx of centres) {
    if (ctx.branch.rooms.length === 0) continue;
    line(`\n■ ${ctx.branch.name} — classes & calendar`);
    await ensureClasses(ctx, catalog, terms, today, historyStart);
    await seedGradeWarning(ctx, catalog);
    await seedHistory(ctx, today, historyStart, holidayKeys);
    await seedToday(ctx, today);
    await seedSpecialSessions(ctx, catalog, today);
    // Y11 — before the settlements, so a payout claims their net teacher share.
    await seedDiscounts(ctx, today);
    await seedSettlements(ctx, today, historyStart);
    // Y13 — workbooks, their stock, sales and teacher payments.
    await seedWorkbooks(ctx, today);
    // Y14 — workbooks bought at check-in, and one attached to an upcoming session.
    await seedWorkbookCheckIns(ctx, today);
    // Z6 — a class-only workbook, and one sold out and settled (Delete can be tried).
    await seedZ6Workbooks(ctx, today);
    // Z7 / AA8 — a code-card product: 20 cards, an advance, three sold at the desk.
    await seedZ7Codes(ctx, today);
    await seedExpenses(ctx, today);
    await seedRatings(ctx, today);
    await seedReservationsAndRequests(ctx, catalog, today);
  }

  // AA4 (T35) — teacher.shared's default subject: their request forms open on Mathematics.
  const shared = await prisma.user.findUniqueOrThrow({ where: { email: TEACHERS.hesham.email }, select: { id: true } });
  const preferred = await setDefaultSubject(prisma, shared.id, catalog.subject("Mathematics").id);
  if (!preferred.ok) throw new Error(`Default subject: ${preferred.error}`);

  // Y16 — revisions with bookings (across branches) and teacher.shared's public profile.
  await seedRevisions(centres, catalog, today);
  await seedClashClass(centres, catalog, terms, today);
  await seedTeacherProfile(centres);
  // Y18 — after every student exists; the year end after their account grades.
  await seedYearEnd(catalog, admin.id);

  // Y19 — the banned account, through the admin's own writer.
  await seedBannedAccount(admin.id);

  // Parents once their children exist.
  await seedParents(centres);

  // Y3: the waiting Owner invitation at the onboarding branch.
  await seedOwnerInvite(centres, admin.id);

  // Z13: a student and a teacher a branch registered, with no login — sign up with their phone.
  await seedLinkTargets(centres);

  // AA14 (U2) — Downtown's opening hours, once every session is on the schedule.
  await seedOpeningHours(centres, today);

  // Y21 — KayEdu billing: the premium price and three organizations' plans and
  // payments, before the W world grants teacher.premium by a premium payment.
  await seedBilling(centres, admin.id);

  // X1 — premium, assistants and workspaces (W6–W10), once the branches, their
  // history and the families exist (prisma/seed-data/w-world.ts).
  const downtown = centres.find((ctx) => ctx.branch.key === "downtown");
  const youssef = downtown?.students.find((student) => student.key === "dt-youssef");
  if (!downtown || !youssef) throw new Error("Downtown and student.downtown must exist before the X1 phase");
  await seedWWorld({
    prisma,
    phones,
    line,
    ensurePerson: (def) => ensurePerson(def),
    addTeacher,
    catalog,
    adminId: admin.id,
    downtown: { centerId: downtown.center.id, actorId: downtown.actorId, rooms: downtown.rooms, youssefProfileId: youssef.profileId },
    today,
    fullYearEnd: terms.FULL.endDate,
    local: mode === "local",
  });

  // Z2 — placeholder images (logos, teacher photos, covers, student photos)
  // once every account and class exists; skipped unless storage and uploads are on.
  await seedMedia({
    prisma,
    line,
    local: mode === "local",
    branches: centres.map((ctx) => ({
      key: ctx.branch.key,
      centerId: ctx.center.id,
      actorId: ctx.actorId,
      teacherIds: ctx.teacherIds,
      classes: ctx.classes.map((row) => ({ key: row.def.key, id: row.group.id })),
      students: ctx.students.map((row) => ({ key: row.key, profileId: row.profileId })),
    })),
  });

  // The deactivation of a class comes last: its history stays, its future goes.
  for (const ctx of centres) {
    for (const row of ctx.classes.filter((r) => r.def.deactivate)) {
      const current = await prisma.classGroup.findUniqueOrThrow({ where: { id: row.group.id } });
      if (!current.active) continue;
      const result = await deactivateClass(prisma, ctx.center.id, row.group.id, { actorUserId: ctx.actorId });
      if (result.ok) line(`  deactivated ${row.def.key} (${result.deleted} future session(s) removed, ${result.cancelled} cancelled)`);
    }
  }

  // Y6: the holiday comes after everything that writes future sessions, so it
  // cancels (and tags) only plain class sessions and no other fixture's.
  for (const ctx of centres) await seedHoliday(ctx, today);

  // Y22: announcements last — an announcement reaches only accounts that exist
  // when it is published — and KayEdu's note on Al Nokhba.
  await seedAnnouncementsAndNotes(admin.id);

  // ── Summary ────────────────────────────────────────────────────────────
  line("\n──────────────────────────────────────────────────────────────");
  line("Seed complete. Sign in at /en/login (or /ar/login) with any account in");
  line("docs/dev-accounts.md — the password of every one is SEED_PASSWORD, except the");
  line("platform admin, whose password is SEED_ADMIN_PASSWORD.");
  line(
    mode === "local"
      ? "\nAccounts created or reset: none (local database — Supabase Auth skipped)"
      : `\nAccounts created or reset: ${accounts.length}`,
  );
  const others = auth.otherAuthUsers();
  if (others.length > 0) {
    line(`\nOther Supabase Auth users in this project (NOT in the seed's list — left untouched): ${others.length}`);
    for (const email of others) line(`  ${email}`);
  }
  line("\nNext: npm run seed:verify");
}

/**
 * A dropped or stalled connection to the database (Cairo → the Frankfurt
 * pooler) is not a seed failure: every phase is resumable, and a failed
 * transaction rolled back. So on one of these codes the seed waits and runs
 * again from the top, picking up where it stopped, up to five attempts in
 * all. Any other error (a writer's refusal, a bug) stops it at once.
 *   P1001 can't reach the server · P1002 server timed out · P1017 server
 *   closed the connection · P2024 no pool connection in time · P2028 a
 *   transaction expired.
 */
const TRANSIENT_DB_ERRORS = new Set(["P1001", "P1002", "P1017", "P2024", "P2028"]);
const SEED_ATTEMPTS = 5;

async function runSeed() {
  for (let attempt = 1; ; attempt += 1) {
    try {
      await main();
      return;
    } catch (error) {
      const code = (error as { code?: unknown } | null)?.code;
      if (typeof code !== "string" || !TRANSIENT_DB_ERRORS.has(code) || attempt === SEED_ATTEMPTS) throw error;
      line(`\n!! The database connection dropped or stalled (${code}). Nothing is lost — waiting 30 s, then resuming where it stopped (attempt ${attempt + 1} of ${SEED_ATTEMPTS}).`);
      await prisma.$disconnect().catch(() => undefined);
      await new Promise((resolve) => setTimeout(resolve, 30_000));
    }
  }
}

runSeed()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
