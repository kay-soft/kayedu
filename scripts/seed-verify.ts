/**
 * Seed verification (P1) — read-only. Run after `npm run db:seed`:
 *
 *   npm run seed:verify
 *
 * Writes nothing. It proves the demo world is whole and usable:
 *   1. every centre has the provisioning baseline (settings, all baseline
 *      grant rows, an active payment method);
 *   2. every seed account lands on the nav its role is meant to have —
 *      computed through the SAME functions the shell uses (relation
 *      resolution, grant loading, `navForExperience`) and compared with an
 *      explicit, hand-written list per role (so a baseline that silently
 *      shrinks is caught, not echoed back);
 *   3. money reconciles — the analytics figures equal the raw sum of the
 *      frozen payment snapshots per branch, centre + teacher share = amount on
 *      every payment, each snapshot is what `lib/money.ts` computes for the cut
 *      in force, and the org roll-up equals the sum of its branches;
 *   4. no orphan rows — nothing points across a tenant boundary (an enrolment
 *      at one centre in another's class, a payment on another centre's
 *      session…), no class without a real teacher at its centre, no user with
 *      no relationship at all;
 *   5. every seed account is listed in docs/dev-accounts.md;
 *   6. the catalog shape (U3, AA4) — each subject once, no two subjects
 *      sharing a name, every class, one-time session and student with an
 *      education system, every class offered by its branch (the pick and its
 *      "Where we teach it" limits) — and the three bookable test classes;
 *   7. the entity counts, printed;
 *   9. (X1) premium, assistants and workspaces — who is premium (only
 *      teacher.premium and teacher.expired), each new account's experiences
 *      and nav, the assistant grants and their intersection, the workspace's
 *      counts, money and Earnings, the assessments, the multi-experience
 *      fixture link and the two dev-only codes. Hand-written expectations.
 *  10. (Y24) the Y-batch, one section per feature (Y1 … Y23) — every expected
 *      value written out in this file, never read from the seed's own code
 *      (`prisma/seed.ts`, `prisma/seed-data/*`): the English accounts, the
 *      former receptionist, the Owner invitation, the holiday and the
 *      over-capacity class, the grade order, the grade warning, the teacher
 *      and schedule requests, discounts, settlements, workbooks, branch
 *      locations, revisions, the clash, the year end, the banned account,
 *      support mode, billing, announcements and the note. Y4, Y5 and Y23
 *      seed nothing and print INFO.
 *  11. (Z2) the placeholder images — only when storage is configured and
 *      MEDIA_UPLOADS_ENABLED=true (else INFO): both Center 60 logos, four
 *      teacher photos (teacher.shared at both branches), two Downtown covers
 *      (AA9: no student photo) — each key in its centre's folder, the
 *      object present in the configured store (a read-only HEAD), audited.
 *      Skipped on a local database, as the seed skips its uploads there.
 *  12. (Z18) the Z-batch, one section per prompt (Z1 … Z17), hand-written:
 *      conflicts always WARN (Z3); the late joiner and no Absent before an
 *      enrolment began anywhere (Z4); the Discounts page's readers on
 *      Downtown's six discounted payments (Z5); teacher.downtown's upcoming
 *      and past sessions (Z9); every seeded audit action classified for
 *      retention (Z10); no limit override (Z11, a WARN); both names for
 *      everyone (Z12); the two phone-link targets (Z13). Z2, Z5's split, Z6,
 *      Z7 and Z8 live in sections 11, 10 and 9 and are named there; Z1 and
 *      Z14–Z17 seed nothing (INFO).
 *  13. (SEED) Bright Path Center, the one for showing (`lib/demo-verify.ts`):
 *      its totals against their rows, an example of everything, and every
 *      page of every demo account opened, with no empty list and no 0.
 *
 * X1 also counts a live assistant link as a relationship in section 4's
 * "no relationship at all" check: an assistant-only account (W7a) holds no
 * membership, profile or family link by design.
 *
 * SEC-2b adds the money-integrity invariants to 3: one active payment per
 * roster row, never voided-and-refunded, one live claim per payment, every
 * live settlement's total = its live claims, a cancelled settlement claims
 * nothing, every session carries a frozen timezone, no cancelled/rescheduled
 * session holds active money, no FIXED cut above its class price, voided
 * expenses out of the totals, and no audit row since SEC-2b carrying a name or
 * free text.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PrismaClient, type Role, type SessionBookingMode } from "@prisma/client";
import { DEFAULT_ROLE_GRANTS, can, type PermissionGrants } from "../lib/auth/permissions.ts";
import { resolveCenterRelations, roleForExperience } from "../lib/auth/relations.ts";
import { discountTotals, discountsByStaff, discountsByTeacher, expenseTotals, revenueTotals } from "../lib/db/analytics.ts";
import { isClassifiedAuditAction } from "../lib/audit-retention.ts";
import { forbiddenAuditKey } from "../lib/db/audit-row.ts";
import { revenueTotalsRollup } from "../lib/db/organizations.ts";
import { loadPermissionGrants } from "../lib/db/permissions.ts";
import { activeChildLinks, hashFamilyCode } from "../lib/db/parents.ts";
import { baselineGrantKeys, centerBaselineGaps, hasFullBaseline } from "../lib/db/provision.ts";
import { discountedSplit, workbookSaleSplit, type DiscountInput } from "../lib/money.ts";
import { workbookFigures } from "../lib/db/workbooks.ts";
import { CENTER_NAV, TEACHER_NAV, TEACHER_WORKSPACE_ONLY_NAV, navForExperience } from "../components/shell/nav.ts";
import {
  EXPECTED_ADMIN_NAV,
  EXPECTED_ASSISTANT_NAV,
  EXPECTED_CENTER_NAV as SHARED_EXPECTED_CENTER_NAV,
  EXPECTED_PARENT_NAV,
  EXPECTED_STUDENT_NAV,
  EXPECTED_TEACHER_NAV,
  EXPECTED_WORKSPACE_ONLY_TEACHER_NAV,
} from "./lib/expected-nav.ts";
import { seedSubjectNames } from "../prisma/seed-data/catalog.ts";
import { isOffered, nextGrade } from "../lib/db/catalog.ts";
import { compareGradeOrder } from "../lib/catalog.ts";
import { DEFAULT_SEED_EMAIL_DOMAIN, SEED_EMAIL_DOMAIN, mail } from "../prisma/seed-data/domain.ts";
import { mediaUploadsEnabled } from "../lib/media.ts";
import { storage, storageConfigured, storageDescription } from "../lib/storage/index.ts";
import { AVATARS_BUCKET, LOGOS_BUCKET, isPathInCenter, type StorageBucket } from "../lib/storage-paths.ts";
import { parseMapUrl } from "../lib/map-url.ts";
import { normalizePhone } from "../lib/phone.ts";
import { findStudentClashes } from "../lib/student-clashes.ts";
import { currentYearKey } from "../lib/school-year.ts";
import { gradeChangeBlockers, pendingYearPrompt } from "../lib/db/school-year.ts";
import { accountRestriction } from "../lib/auth/account-status.ts";
import { billingToday, premiumBilling } from "../lib/billing.ts";
import { PLAN_PACKAGES, premiumPackagePrice } from "../lib/plans.ts";
import { organizationStandings } from "../lib/db/billing.ts";
import { premiumEndDay } from "../lib/auth/premium.ts";
import {
  BRANCHES,
  DEV_FAMILY_CODES,
  DEV_W_CODES,
  EXPIRED_WORKSPACE,
  PREMIUM_WORKSPACE,
  seedAccounts,
  type StaffRole,
} from "../prisma/seed-data/plan.ts";
import { loadExperiences } from "../lib/auth/experiences.ts";
import { sessionStartsAt } from "../lib/expected-at.ts";
import { isPremium } from "../lib/auth/premium.ts";
import { ASSISTANT_PERMISSIONS, detectPreset, sortPermissions } from "../lib/assistant-catalog.ts";
import { assistantNavItems } from "../lib/assistant-nav.ts";
import { assistantCan, resolveAssistantActing } from "../lib/db/assistant-acting.ts";
import { hashAssistantCode } from "../lib/db/assistants.ts";
import { ownedWorkspaceSources, sourceEarnings } from "../lib/db/teacher-earnings.ts";
import { ownedWorkspaceWhere } from "../lib/db/workspaces.ts";
import { DEFAULT_TIMEZONE, addDays, dateKey, todayInTimezone } from "../lib/scheduling.ts";
import { readClassRequest, readEndClassRequest, readRescheduleRequest, readSessionRequest } from "../lib/teacher-requests.ts";
import { DEMO_SLUGS, verifyDemoCenter } from "./lib/demo-verify.ts";
import { pageGateFor } from "./lib/nav-gates.ts";
import {
  FIXTURE_STALE_AFTER_MS,
  fixtureVerdict,
  gateEmailPrefixes,
  gateSlugPrefixes,
  isGateFixtureSlug,
} from "./lib/gate-fixtures.ts";

const prisma = new PrismaClient();
const ROOT = join(import.meta.dirname, "..");

let failures = 0;
let warnings = 0;
/** `--strict-clean`: any gate fixture left in the database fails the run (the last step of check:all). */
const STRICT_CLEAN = process.argv.includes("--strict-clean");

function check(name: string, passed: boolean, detail = "") {
  if (passed) console.log(`  PASS  ${name}`);
  else {
    failures += 1;
    console.error(`  FAIL  ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

/**
 * What each role is MEANT to see in the centre nav (labelKeys, in order) —
 * the shared hand-written oracle (scripts/lib/expected-nav.ts; Y13 moved it
 * there and added "workbooks").
 */
const EXPECTED_CENTER_NAV: Record<StaffRole, string[]> = SHARED_EXPECTED_CENTER_NAV;
// U7: Calendar joins the teacher, student and parent nav. (Teacher, student and parent lists: scripts/lib/expected-nav.ts — Y17 moved the last two there.)
// The admin nav: the shared oracle (scripts/lib/expected-nav.ts; Y19 moved it there and added Users, Owners, Watch).

/**
 * U3 — the bookable test classes (single-session attendance, F6) per branch
 * key, written out by hand: mode and per-session booking cap (null = none).
 */
const EXPECTED_BOOKABLE: Record<string, SessionBookingMode[]> = {
  downtown: ["INSTANT", "INSTANT"],
  nasrcity: ["APPROVAL"],
};

const same = (a: string[], b: string[]) => a.length === b.length && a.every((value, i) => value === b[i]);

async function count(sql: string): Promise<number> {
  const rows = (await prisma.$queryRawUnsafe(sql)) as { n: bigint | number }[];
  return Number(rows[0]?.n ?? 0);
}

async function main() {
  console.log("Seed verification (read-only)");

  // Gate fixtures (scripts/lib/gate-fixtures.ts) are not the seed world: sections
  // 1, 3, 4 and 7 leave them out, section 8 reports them.
  const allCenters = await prisma.center.findMany({ orderBy: { slug: "asc" } });
  // W8a old → new (the W8a prompt's allowed change; D-W20, D-W38): the seed
  // world — the provisioning baseline (1), the orphan checks (4) and the counts
  // (3, 7) — is BRANCH centres only. A teacher's PERSONAL workspace has no
  // baseline and picks no catalogue entries by design, so it is left out of
  // every seed-world section exactly like a gate fixture (and is not one).
  const centers = allCenters.filter((center) => !isGateFixtureSlug(center.slug) && center.kind === "BRANCH");
  const fixtureCenters = allCenters.filter((center) => isGateFixtureSlug(center.slug));
  const fixtureIds = fixtureCenters.map((center) => center.id);
  const outsideSeedIds = [...fixtureIds, ...allCenters.filter((center) => center.kind === "PERSONAL").map((center) => center.id)];
  const seedCenterWhere = { centerId: { notIn: outsideSeedIds } };
  // SEED, OLD -> NEW: what is counted "at Downtown and nowhere else" is counted in the world of before; Bright Path is section 13.
  const demoIds = allCenters.filter((center) => (DEMO_SLUGS as readonly string[]).includes(center.slug)).map((center) => center.id);
  const olderCenterWhere = { centerId: { notIn: [...outsideSeedIds, ...demoIds] } };
  /** SQL list of the centre ids outside the seed world; a sentinel keeps `NOT IN ()` valid when there are none. */
  const fixtureIdList =
    outsideSeedIds.length > 0 ? outsideSeedIds.map((id) => `'${id.replace(/'/g, "''")}'`).join(", ") : "''";
  const seedCenter = (alias: string, column = "centerId") => `${alias}."${column}" NOT IN (${fixtureIdList})`;
  const olderCenter = (alias: string) => `${seedCenter(alias)} AND ${alias}."centerId" NOT IN (${demoIds.length > 0 ? demoIds.map((id) => `'${id}'`).join(", ") : "''"})`;
  const notFixtureUser = (alias: string) =>
    gateEmailPrefixes()
      .map((prefix) => `COALESCE(LOWER(${alias}."email"), '') NOT LIKE '${prefix.replace(/'/g, "''")}%'`)
      .join(" AND ");
  const accounts = seedAccounts();
  const localDatabase = (() => {
    try {
      return ["localhost", "127.0.0.1", "::1"].includes(new URL(process.env.DATABASE_URL ?? "").hostname);
    } catch {
      return false;
    }
  })();

  // ── 1. The baseline ──────────────────────────────────────────────────
  console.log("\n1. Every centre has the provisioning baseline");
  check("There are centres to verify", centers.length > 0, "run npm run db:seed first");
  const expectedRows = baselineGrantKeys().length;
  for (const center of centers) {
    const gaps = await centerBaselineGaps(prisma, center.id);
    check(
      `${center.slug}: settings + ${expectedRows} grant rows + an active payment method`,
      hasFullBaseline(gaps),
      `missing settings=${gaps.missingSettings}, missing grants=${gaps.missingGrants.length}, active methods=${gaps.activePaymentMethods}`,
    );
  }

  // ── 2. Nav per account ───────────────────────────────────────────────
  console.log("\n2. Every seed account lands on the nav its role is meant to have");
  const byEmail = new Map(
    (
      await prisma.user.findMany({
        where: { email: { in: accounts.map((account) => account.email) } },
        include: { memberships: { where: { active: true }, include: { center: true } } },
      })
    ).map((user) => [user.email, user]),
  );

  for (const account of accounts) {
    const user = byEmail.get(account.email);
    check(`${account.email} exists (${account.role})`, Boolean(user));
    if (!user) continue;
    if (!localDatabase) check(`${account.email} is linked to a Supabase Auth user`, Boolean(user.authId));
  }

  for (const branch of BRANCHES) {
    for (const staff of branch.staff) {
      const user = byEmail.get(staff.email ?? "");
      if (!user) continue;
      const relations = await resolveCenterRelations(prisma, user.id);
      if (branch.lifecycle === "SUSPENDED") {
        check(`${staff.email}: a SUSPENDED centre's member resolves no centre (sign-in refused)`, relations.length === 0, `${relations.length} relation(s)`);
        continue;
      }
      // Y2 (D-Y02): the deactivated former receptionist is checked in section 10.
      if (staff.deactivated) continue;
      const own = relations.filter((relation) => relation.roles.includes(staff.role));
      check(`${staff.email}: resolves at least one centre as ${staff.role}`, own.length > 0);
      for (const relation of own) {
        const role = roleForExperience(relation, "center") as Role;
        const grants = await loadPermissionGrants(prisma, relation.center.id, role);
        const labels = navForExperience("center", role, grants).map((item) => item.labelKey);
        check(
          `${staff.email} @ ${relation.center.slug}: ${staff.role} nav = ${EXPECTED_CENTER_NAV[staff.role].length} items`,
          same(labels, EXPECTED_CENTER_NAV[staff.role]),
          `got [${labels.join(", ")}]`,
        );
      }
      if (staff.role === "OWNER" && branch.orgKey === "center60") {
        check(`${staff.email}: the org-level owner reaches both Center 60 branches`, own.length === 2, `${own.length}`);
      }
    }
  }

  // Teachers with a centre (the zero-centre one is checked separately below).
  const teacherEmails = accounts
    .filter((account) => account.role === "Teacher")
    .map((account) => account.email);
  for (const email of teacherEmails) {
    const user = byEmail.get(email);
    if (!user) continue;
    const relations = (await resolveCenterRelations(prisma, user.id)).filter((relation) => relation.roles.includes("TEACHER"));
    check(`${email}: resolves a teacher relation`, relations.length > 0);
    for (const relation of relations) {
      const grants = await loadPermissionGrants(prisma, relation.center.id, "TEACHER");
      const labels = navForExperience("teacher", "TEACHER", grants).map((item) => item.labelKey);
      check(`${email} @ ${relation.center.slug}: teacher nav`, same(labels, EXPECTED_TEACHER_NAV), `got [${labels.join(", ")}]`);
    }
  }
  const sharedTeacher = byEmail.get(mail("teacher.shared"));
  if (sharedTeacher) {
    const rows = await prisma.membership.findMany({ where: { userId: sharedTeacher.id, role: "TEACHER" }, include: { center: true } });
    check("The shared teacher has TWO memberships (both Center 60 branches), one User", rows.length === 2 && new Set(rows.map((r) => r.center.organizationId)).size === 1);
  }
  const mona = byEmail.get(mail("teacher.downtown"));
  if (mona) {
    const rows = await prisma.membership.findMany({ where: { userId: mona.id, role: "TEACHER" }, select: { defaultSubject: { select: { nameEn: true } } } });
    check("BUG3: Mona's default subject at Downtown is Arabic", rows.some((row) => row.defaultSubject?.nameEn === "Arabic"));
  }
  const crossOrg = byEmail.get(mail("teacher.crossorg"));
  if (crossOrg) {
    const rows = await prisma.membership.findMany({ where: { userId: crossOrg.id, role: "TEACHER" }, include: { center: true } });
    check("The cross-organization teacher teaches in two different organizations", new Set(rows.map((r) => r.center.organizationId)).size === 2);
  }
  const walid = byEmail.get(mail("teacher.new"));
  if (walid) {
    const relations = await resolveCenterRelations(prisma, walid.id);
    check("The zero-centre teacher resolves no centre (lands on the centre directory)", relations.length === 0);
  }

  const studentAccounts = accounts.filter((account) => account.role.startsWith("Student"));
  for (const account of studentAccounts) {
    const user = byEmail.get(account.email);
    if (!user) continue;
    const profiles = await prisma.studentProfile.count({ where: { userId: user.id, active: true } });
    const expectsProfile = !account.role.includes("no centre");
    check(
      `${account.email}: student ${expectsProfile ? `has ${profiles} profile(s)` : "has no centre yet"}`,
      expectsProfile ? profiles > 0 : profiles === 0,
    );
  }
  const both = byEmail.get(mail("student.both"));
  if (both) {
    const profiles = await prisma.studentProfile.findMany({ where: { userId: both.id }, include: { center: true } });
    check("The shared student studies in two organizations", new Set(profiles.map((p) => p.center.organizationId)).size === 2);
  }
  check("Student nav is the 7 student items (AA12: + Performance)", same(navForExperience("student", "STUDENT").map((i) => i.labelKey), EXPECTED_STUDENT_NAV));
  check("Parent nav is the 5 parent items (AA12: + Homework & exams, Performance)", same(navForExperience("parent", "PARENT").map((i) => i.labelKey), EXPECTED_PARENT_NAV));

  // F3: families are FamilyLinks (a real code issued and accepted, or the
  // migration's LEGACY_VERIFIED copy of a verified ParentLink).
  const family = byEmail.get(mail("parent.family"));
  if (family) {
    const links = await activeChildLinks(prisma, family.id);
    const branches = new Set(links.flatMap((link) => link.studentUser.studentProfiles.map((profile) => profile.center.slug)));
    check(
      "The family parent has 2 ACTIVE children, one per Center 60 branch",
      links.length === 2 && branches.has("center-60-downtown") && branches.has("center-60-nasr-city"),
      `${links.length} links at ${[...branches].join(", ")}`,
    );
  }
  const nokhbaParent = byEmail.get(mail("parent.nokhba"));
  if (nokhbaParent) {
    const links = await activeChildLinks(prisma, nokhbaParent.id);
    const slugs = links.flatMap((link) => link.studentUser.studentProfiles.map((profile) => profile.center.slug));
    check(
      "The second parent's one child shows at both her branches (Al Nokhba and Downtown)",
      links.length === 1 && slugs.includes("al-nokhba-academy") && slugs.includes("center-60-downtown"),
      slugs.join(", "),
    );
  }
  for (const [label, code] of [
    ["student invitation", DEV_FAMILY_CODES.studentInvite],
    ["branch code", DEV_FAMILY_CODES.branchCode],
  ] as const) {
    const row = await prisma.familyInvitation.findUnique({ where: { codeHash: hashFamilyCode(code) } });
    check(`The dev ${label} ${code.slice(0, 4)}-${code.slice(4)} exists (PENDING until someone uses it)`, row !== null, row?.status ?? "missing");
  }
  const plaintextRows = await prisma.$queryRaw<{ n: number }[]>`SELECT COUNT(*)::int AS n FROM "FamilyInvitation" WHERE "codeHash" !~ '^[0-9a-f]{64}$'`;
  check("Every parent code is stored as a sha256 only", (plaintextRows[0]?.n ?? 1) === 0);

  const admin = byEmail.get(mail("admin"));
  check("The platform admin is flagged", admin?.isPlatformAdmin === true);

  // SEC-2a: seed accounts are created confirmed, so the app rows carry the
  // stamp REQUIRE_EMAIL_CONFIRMATION reads; and the demo world has no
  // half-finished account claim in it.
  const unstamped = [...byEmail.values()].filter((user) => user.authId && !user.emailVerifiedAt);
  check(
    "Every seed account linked to Supabase Auth carries emailVerifiedAt (SEC-2a)",
    unstamped.length === 0,
    `${unstamped.length} without it — re-run the seed`,
  );
  check("No account claim is pending in the demo world", (await prisma.accountClaim.count({ where: { status: "PENDING" } })) === 0);
  check(`Admin nav is the ${EXPECTED_ADMIN_NAV.length} platform items`, same(navForExperience("admin", "PLATFORM_ADMIN").map((i) => i.labelKey), EXPECTED_ADMIN_NAV));

  // The nav ⇄ page-gate rule (docs/02 §6.2) holds for the real definitions.
  for (const [experience, defs] of [["center", CENTER_NAV], ["teacher", TEACHER_NAV]] as const) {
    const differing = defs.filter((def) => {
      // GO-FINAL, OLD -> NEW (approved by the founder, 25 Dec 2026), as check:permissions since UI2
      // (D-UI2-4): the teacher's Approvals page opens for any teacher, and shows only their own
      // requests without the permission. check:permissions holds it to that.
      if (experience === "teacher" && def.href === "/teacher/approvals") return false;
      const page = pageGateFor(experience, def.href);
      return page.found && page.permission !== (def.permission ?? null);
    });
    check(`${experience} nav items match their page gates`, differing.length === 0, differing.map((d) => d.href).join(", "));
  }
  // …and a role's expected nav is really what `can()` allows from the baseline.
  // P1b: derived from the real nav definitions, not a hand-counted literal — a
  // new nav item can no longer leave this check stale (it was `=== 12` and
  // tested one fixed permission, so SEC-2c's 13th item broke it).
  for (const role of ["OWNER", "MANAGER"] as const) {
    const baseline: PermissionGrants = Object.fromEntries(DEFAULT_ROLE_GRANTS[role].map((permission) => [permission, true]));
    const missing = CENTER_NAV.filter(
      (def) => def.permission && !(DEFAULT_ROLE_GRANTS[role].includes(def.permission) && can(role, def.permission, baseline)),
    ).map((def) => `${def.labelKey}:${def.permission}`);
    check(`${role} holds every permission their nav items need (baseline + can())`, missing.length === 0, missing.join(", "));
    check(
      `${role}'s hand-written expected nav lists every centre nav item`,
      same(EXPECTED_CENTER_NAV[role], CENTER_NAV.map((def) => def.labelKey)),
    );
  }

  // ── 3. Money reconciles ──────────────────────────────────────────────
  console.log("\n3. Money: analytics = the sum of the frozen payment snapshots");
  // SEED: Bright Path's own money is proved in section 13. It has refunds and a changed cut, which
  // this world has not and these lines do not know.
  const active = centers.filter((center) => center.lifecycleState === "ACTIVE" && !demoIds.includes(center.id));
  const branchTotals: { id: string; slug: string; collected: number; centerShare: number; teacherShare: number; paymentCount: number }[] = [];
  for (const center of active) {
    const raw = (await prisma.$queryRaw<{ amount: bigint | null; c: bigint | null; t: bigint | null; n: bigint }[]>`
      SELECT SUM("amount") AS amount, SUM("centerShareSnapshot") AS c, SUM("teacherShareSnapshot") AS t, COUNT(*) AS n
      FROM "Payment" WHERE "centerId" = ${center.id} AND "voided" = false AND "refunded" = false`)[0];
    const analytics = await revenueTotals(prisma, center.id, { from: null, to: null });
    const rawAmount = Number(raw.amount ?? 0);
    branchTotals.push({ id: center.id, slug: center.slug, collected: analytics.collected, centerShare: analytics.centerShare, teacherShare: analytics.teacherShare, paymentCount: analytics.paymentCount });
    check(
      `${center.slug}: analytics collected (${analytics.collected}) = raw sum of snapshots (${rawAmount}) over ${Number(raw.n)} payments`,
      analytics.collected === rawAmount &&
        analytics.centerShare === Number(raw.c ?? 0) &&
        analytics.teacherShare === Number(raw.t ?? 0) &&
        analytics.paymentCount === Number(raw.n),
    );
    check(`${center.slug}: centre share + teacher share = collected`, analytics.centerShare + analytics.teacherShare === analytics.collected);
  }

  // Y11 (D-Y11): amount = price − discount (0 for every undiscounted payment).
  const badSplit = await count(`SELECT COUNT(*)::int AS n FROM "Payment" p WHERE (p."centerShareSnapshot" + p."teacherShareSnapshot" <> p."amount" OR p."amount" <> p."priceSnapshot" - p."discountSnapshot") AND ${seedCenter("p")}`);
  check("Every payment: centre share + teacher share = amount = price snapshot − discount", badSplit === 0, `${badSplit} violate`);

  // Each snapshot is what lib/money.ts computes for the cut that was in force.
  const payments = await prisma.payment.findMany({
    where: olderCenterWhere,
    select: {
      amount: true,
      priceSnapshot: true,
      centerShareSnapshot: true,
      teacherShareSnapshot: true,
      discountSnapshot: true,
      discountCenterPartSnapshot: true,
      discountTeacherPartSnapshot: true,
      discountKind: true,
      discountValue: true,
      discountSplitKind: true,
      discountSplitValue: true,
      session: {
        select: {
          centerShareType: true,
          centerShareValue: true,
          classGroup: { select: { centerShareType: true, centerShareValue: true } },
        },
      },
    },
  });
  let mismatched = 0;
  for (const payment of payments) {
    const type = payment.session.centerShareType ?? payment.session.classGroup?.centerShareType;
    const value = payment.session.centerShareValue ?? payment.session.classGroup?.centerShareValue;
    if (!type || value === null || value === undefined) continue;
    // Y11 — a discounted payment is recomputed from its own frozen entry: the
    // kind and value as entered, and the bearer read off its two parts. Z5 —
    // a split entered as a percent is recomputed from that percent, so its
    // one rounding is checked too.
    const discount: DiscountInput | null =
      payment.discountSnapshot > 0 && payment.discountKind && payment.discountValue !== null
        ? payment.discountSplitKind === "PERCENT" && payment.discountSplitValue !== null
          ? {
              kind: payment.discountKind,
              value: payment.discountValue,
              bearer: "SPLIT",
              branchPercent: payment.discountSplitValue,
            }
          : {
              kind: payment.discountKind,
              value: payment.discountValue,
              bearer:
                payment.discountTeacherPartSnapshot === 0
                  ? "BRANCH"
                  : payment.discountCenterPartSnapshot === 0
                    ? "TEACHER"
                    : "SPLIT",
              branchPart: payment.discountCenterPartSnapshot,
            }
        : null;
    const result = discountedSplit(payment.priceSnapshot, type, value, discount);
    if (
      !result.ok ||
      result.split.centerShare !== payment.centerShareSnapshot ||
      result.split.teacherShare !== payment.teacherShareSnapshot ||
      result.split.amount !== payment.amount
    ) {
      mismatched += 1;
    }
  }
  check(`All ${payments.length} payments equal lib/money.ts's split for their cut`, mismatched === 0, `${mismatched} differ`);

  const center60 = branchTotals.filter((branch) => branch.slug.startsWith("center-60-"));
  if (center60.length === 2) {
    const rollup = await revenueTotalsRollup(prisma, center60.map((b) => b.id), { from: null, to: null });
    check(
      "Center 60's org roll-up = the sum of its two branches, exactly",
      rollup.collected === center60[0].collected + center60[1].collected &&
        rollup.centerShare === center60[0].centerShare + center60[1].centerShare &&
        rollup.teacherShare === center60[0].teacherShare + center60[1].teacherShare,
    );
  }
  const voided = await prisma.payment.count({ where: { voided: true, ...seedCenterWhere } });
  const changes = await prisma.sessionAttendanceChange.count({ where: seedCenterWhere });
  check("The live absent-switch voids left change-log rows", voided === 0 || changes >= voided, `${voided} voided, ${changes} change rows`);
  // ── SEC-2b invariants: money integrity, concurrency, anti-fraud ────────
  check(
    "At most one non-voided payment per roster row (SEC-05)",
    (await count(`SELECT COUNT(*)::int AS n FROM (SELECT "sessionAttendeeId" FROM "Payment" WHERE NOT "voided" GROUP BY 1 HAVING COUNT(*) > 1) x`)) === 0,
  );
  check(
    "No payment is both voided and refunded (SEC-12)",
    (await count(`SELECT COUNT(*)::int AS n FROM "Payment" WHERE "voided" AND "refunded"`)) === 0,
  );
  check(
    "No payment holds two live settlement claims (D-05)",
    (await count(`SELECT COUNT(*)::int AS n FROM (SELECT "paymentId" FROM "SettlementClaim" WHERE "releasedAt" IS NULL GROUP BY 1 HAVING COUNT(*) > 1) x`)) === 0,
  );
  check(
    "Every live settlement's total = the sum of its live claims' frozen teacher shares (D-05)",
    (await count(`SELECT COUNT(*)::int AS n FROM "Settlement" st WHERE st."status" <> 'CANCELLED'
      AND st."totalAmount" <> COALESCE((SELECT SUM(c."teacherShare") FROM "SettlementClaim" c WHERE c."settlementId" = st."id" AND c."releasedAt" IS NULL), 0)`)) === 0,
  );
  check(
    "Every live claim is a non-voided payment of the settlement's own teacher and centre",
    (await count(`SELECT COUNT(*)::int AS n FROM "SettlementClaim" c
      JOIN "Settlement" st ON st."id" = c."settlementId" JOIN "Payment" p ON p."id" = c."paymentId"
      WHERE c."releasedAt" IS NULL AND (p."voided" OR p."teacherId" <> st."teacherId" OR p."centerId" <> st."centerId" OR c."centerId" <> st."centerId")`)) === 0,
  );
  check(
    "A cancelled settlement holds no live claim (D-16)",
    (await count(`SELECT COUNT(*)::int AS n FROM "SettlementClaim" c JOIN "Settlement" st ON st."id" = c."settlementId" WHERE st."status" = 'CANCELLED' AND c."releasedAt" IS NULL`)) === 0,
  );
  check(
    "Every session carries its frozen timezone (D-14)",
    (await count(`SELECT COUNT(*)::int AS n FROM "Session" WHERE "timezone" IS NULL`)) === 0,
  );
  check(
    "No cancelled or rescheduled session holds an active payment (D-07)",
    (await count(`SELECT COUNT(DISTINCT s."id")::int AS n FROM "Session" s JOIN "Payment" p ON p."sessionId" = s."id" AND NOT p."voided" AND NOT p."refunded"
      WHERE s."status" = 'CANCELLED' OR s."rescheduledToId" IS NOT NULL`)) === 0,
  );
  check(
    "No class carries a FIXED cut above its price (D-15)",
    (await count(`SELECT COUNT(*)::int AS n FROM "ClassGroup" WHERE "centerShareType" = 'FIXED' AND "centerShareValue" > "price"`)) === 0,
  );
  for (const center of active) {
    const rawExpense = (await prisma.$queryRaw<{ total: bigint | null; voided: bigint }[]>`
      SELECT SUM("amount") FILTER (WHERE NOT "voided") AS total, COUNT(*) FILTER (WHERE "voided") AS voided
      FROM "Expense" WHERE "centerId" = ${center.id}`)[0];
    const expenses = await expenseTotals(prisma, center.id, { from: null, to: null });
    check(
      `${center.slug}: expense totals (${expenses.total}) skip the ${Number(rawExpense.voided)} voided expense(s) (D-24)`,
      expenses.total === Number(rawExpense.total ?? 0),
    );
  }
  const sec2b = await prisma.$queryRaw<{ finished_at: Date | null }[]>`
    SELECT finished_at FROM "_prisma_migrations" WHERE migration_name = '20261018090000_sec2b_money_integrity'`;
  const since = sec2b[0]?.finished_at ?? null;
  if (since) {
    const recent = await prisma.auditLog.findMany({
      where: { createdAt: { gte: since }, NOT: { action: { startsWith: "platform.catalog." } } },
      select: { action: true, before: true, after: true },
    });
    const dirty = recent.filter((row) => forbiddenAuditKey(row.before) ?? forbiddenAuditKey(row.after));
    check(
      `Audit rows written since SEC-2b carry no names or free text (D-20) — ${recent.length} checked`,
      dirty.length === 0,
      dirty.slice(0, 3).map((row) => row.action).join(", "),
    );
  }

  // ── 4. No orphan rows ────────────────────────────────────────────────
  console.log("\n4. No orphan rows (nothing crosses a tenant boundary)");
  const orphanChecks: [string, string][] = [
    ["Enrolments in another centre's class", `SELECT COUNT(*)::int AS n FROM "Enrollment" e JOIN "ClassGroup" c ON c."id" = e."classGroupId" WHERE c."centerId" <> e."centerId"`],
    ["Enrolments of another centre's student", `SELECT COUNT(*)::int AS n FROM "Enrollment" e JOIN "StudentProfile" s ON s."id" = e."studentProfileId" WHERE s."centerId" <> e."centerId"`],
    ["Sessions of another centre's class", `SELECT COUNT(*)::int AS n FROM "Session" x JOIN "ClassGroup" c ON c."id" = x."classGroupId" WHERE c."centerId" <> x."centerId"`],
    ["Sessions in another centre's room", `SELECT COUNT(*)::int AS n FROM "Session" x JOIN "Room" r ON r."id" = x."roomId" WHERE r."centerId" <> x."centerId"`],
    ["Classes in another centre's room", `SELECT COUNT(*)::int AS n FROM "ClassGroup" c JOIN "Room" r ON r."id" = c."roomId" WHERE r."centerId" <> c."centerId"`],
    ["Roster rows on another centre's session", `SELECT COUNT(*)::int AS n FROM "SessionAttendee" a JOIN "Session" x ON x."id" = a."sessionId" WHERE x."centerId" <> a."centerId"`],
    ["Fast names on another centre's session", `SELECT COUNT(*)::int AS n FROM "SessionFastName" f JOIN "Session" x ON x."id" = f."sessionId" WHERE x."centerId" <> f."centerId"`],
    ["Roster rows for a fast name of another centre or session", `SELECT COUNT(*)::int AS n FROM "SessionAttendee" a JOIN "SessionFastName" f ON f."id" = a."fastNameId" WHERE f."centerId" <> a."centerId" OR f."sessionId" <> a."sessionId"`],
    ["Roster rows for another centre's student", `SELECT COUNT(*)::int AS n FROM "SessionAttendee" a JOIN "StudentProfile" s ON s."id" = a."studentProfileId" WHERE s."centerId" <> a."centerId"`],
    ["Payments on another centre's session", `SELECT COUNT(*)::int AS n FROM "Payment" p JOIN "Session" x ON x."id" = p."sessionId" WHERE x."centerId" <> p."centerId"`],
    ["Payments with another centre's method", `SELECT COUNT(*)::int AS n FROM "Payment" p JOIN "CenterPaymentMethod" m ON m."id" = p."paymentMethodId" WHERE m."centerId" <> p."centerId"`],
    ["Classes whose teacher is not an active TEACHER at that centre", `SELECT COUNT(*)::int AS n FROM "ClassGroup" c WHERE NOT EXISTS (SELECT 1 FROM "Membership" m WHERE m."userId" = c."teacherId" AND m."centerId" = c."centerId" AND m."role" = 'TEACHER' AND m."active")`],
    ["Settlements for a teacher who is not at that centre", `SELECT COUNT(*)::int AS n FROM "Settlement" s WHERE NOT EXISTS (SELECT 1 FROM "Membership" m WHERE m."userId" = s."teacherId" AND m."centerId" = s."centerId" AND m."role" = 'TEACHER')`],
    ["Students whose grade the centre never picked", `SELECT COUNT(*)::int AS n FROM "StudentProfile" s WHERE s."gradeId" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "CenterCatalogSelection" x WHERE x."centerId" = s."centerId" AND x."kind" = 'GRADE' AND x."gradeId" = s."gradeId")`],
    ["Classes whose subject the centre never picked", `SELECT COUNT(*)::int AS n FROM "ClassGroup" c WHERE c."subjectId" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "CenterCatalogSelection" x WHERE x."centerId" = c."centerId" AND x."kind" = 'SUBJECT' AND x."subjectId" = c."subjectId")`],
    ["Students whose education system the centre never picked", `SELECT COUNT(*)::int AS n FROM "StudentProfile" s WHERE s."educationSystemId" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "CenterCatalogSelection" x WHERE x."centerId" = s."centerId" AND x."kind" = 'EDUCATION_SYSTEM' AND x."educationSystemId" = s."educationSystemId")`],
    ["Branch parent codes for a student the branch has no record of", `SELECT COUNT(*)::int AS n FROM "FamilyInvitation" i WHERE i."source" = 'CENTER_CODE' AND i."issuingCenterId" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "StudentProfile" s WHERE s."userId" = i."studentUserId" AND s."centerId" = i."issuingCenterId")`],
    ["Reservations for another centre's class", `SELECT COUNT(*)::int AS n FROM "Reservation" r JOIN "ClassGroup" c ON c."id" = r."classGroupId" WHERE c."centerId" <> r."centerId"`],
    ["Memberships at a centre that does not exist", `SELECT COUNT(*)::int AS n FROM "Membership" m WHERE NOT EXISTS (SELECT 1 FROM "Center" c WHERE c."id" = m."centerId")`],
    [
      "Users with no relationship to anything",
      `SELECT COUNT(*)::int AS n FROM "User" u WHERE NOT u."isPlatformAdmin"
         AND NOT EXISTS (SELECT 1 FROM "Membership" m WHERE m."userId" = u."id")
         AND NOT EXISTS (SELECT 1 FROM "StudentProfile" s WHERE s."userId" = u."id")
         AND NOT EXISTS (SELECT 1 FROM "FamilyLink" p WHERE p."parentUserId" = u."id")
         AND NOT EXISTS (SELECT 1 FROM "Reservation" r WHERE r."studentId" = u."id")
         AND NOT EXISTS (SELECT 1 FROM "ChangeRequest" q WHERE q."requestedBy" = u."id")
         AND NOT EXISTS (SELECT 1 FROM "TeacherAssistant" t WHERE t."assistantUserId" = u."id" AND t."revokedAt" IS NULL)
         AND u."bannedAt" IS NULL${
           localDatabase
             ? `
         AND NOT (u."authId" IS NULL AND u."email" IS NOT DISTINCT FROM '${mail("student.workspace").replace(/'/g, "''")}')`
             : ""
         }`,
      // Y24: a banned account (user.banned, Y19) is a plain sign-up with no
      // branch by design — its ban by the platform admin is what holds it.
      // Z18: on a local database (no Supabase Auth) student.workspace has no
      // login, so the seed cannot invite it to the workspace ("not invited —
      // the account has no login") and its only relation never forms; section
      // 9 SKIPs that step. Staging and dev stay strict.
    ],
  ];
  for (const [name, rawSql] of orphanChecks) {
    // Gate fixtures are left out: every query ends in its WHERE, and names its primary table first.
    const [, table, alias] = /FROM "(\w+)" (\w+)/.exec(rawSql) ?? [];
    const scope =
      table === "User" ? notFixtureUser(alias) : table === "FamilyInvitation" ? seedCenter(alias, "issuingCenterId") : seedCenter(alias);
    const sql = `${rawSql} AND ${scope}`;
    const n = await count(sql);
    check(`${name}: 0`, n === 0, `${n}`);
  }

  // ── 5. The accounts doc ──────────────────────────────────────────────
  console.log("\n5. docs/dev-accounts.md lists every seed account");
  let doc = "";
  try {
    doc = readFileSync(join(ROOT, "docs", "dev-accounts.md"), "utf8");
  } catch {
    // reported below
  }
  check("docs/dev-accounts.md exists", doc.length > 0);
  const missing = accounts.filter((account) => !doc.includes(account.email));
  check(
    `All ${accounts.length} accounts are listed with their @${SEED_EMAIL_DOMAIN} address`,
    missing.length === 0,
    missing.length > 0
      ? `${missing.length} missing (e.g. ${missing[0].email})${SEED_EMAIL_DOMAIN !== DEFAULT_SEED_EMAIL_DOMAIN ? " — SEED_EMAIL_DOMAIN differs from the committed doc: run npm run seed:docs" : ""}`
      : "",
  );
  check("The doc never prints the password", !/SEED_PASSWORD\s*=\s*\S/.test(doc));

  // ── 6. Catalog shape and the bookable classes (U3) ──────────────────
  console.log("\n6. Catalog: each subject once (U3), a system on everything (AA4); the bookable classes");
  const nameKey = (column: string) => `lower(regexp_replace(btrim(${column}), '\\s+', ' ', 'g'))`;
  check(
    "No two subjects share an English name (case-insensitive, across the catalog)",
    (await count(`SELECT COUNT(*)::int AS n FROM (SELECT ${nameKey('"nameEn"')} FROM "CatalogSubject" GROUP BY 1 HAVING COUNT(*) > 1) d`)) === 0,
  );
  check(
    "No two subjects share an Arabic name (across the catalog)",
    (await count(`SELECT COUNT(*)::int AS n FROM (SELECT ${nameKey('"nameAr"')} FROM "CatalogSubject" GROUP BY 1 HAVING COUNT(*) > 1) d`)) === 0,
  );
  for (const subjectEn of seedSubjectNames()) {
    const rows = await prisma.catalogSubject.count({ where: { nameEn: subjectEn } });
    check(`${subjectEn}: one subject row`, rows === 1, `${rows} row(s)`);
  }
  // AA4 (D-AA4-4, D-AA4-5): a subject is offered everywhere unless the branch
  // limits it, so what is asked of a class is its three parts and the one rule.
  check(
    "Every class with a subject has a grade and an education system: 0 without",
    (await count(`SELECT COUNT(*)::int AS n FROM "ClassGroup" x WHERE x."subjectId" IS NOT NULL AND (x."gradeId" IS NULL OR x."educationSystemId" IS NULL)`)) === 0,
  );
  check(
    "Every one-time session with a subject has a grade and an education system: 0 without",
    (await count(`SELECT COUNT(*)::int AS n FROM "Session" x WHERE x."classGroupId" IS NULL AND x."subjectId" IS NOT NULL AND (x."gradeId" IS NULL OR x."educationSystemId" IS NULL)`)) === 0,
  );
  check(
    "Every branch student with a grade has an education system: 0 without",
    (await count(`SELECT COUNT(*)::int AS n FROM "StudentProfile" s JOIN "Center" c ON c."id" = s."centerId" WHERE c."kind" = 'BRANCH' AND s."gradeId" IS NOT NULL AND s."educationSystemId" IS NULL`)) === 0,
  );
  const branchClasses = await prisma.classGroup.findMany({
    where: { center: { kind: "BRANCH" }, subjectId: { not: null }, gradeId: { not: null }, educationSystemId: { not: null } },
    select: { centerId: true, subjectId: true, gradeId: true, educationSystemId: true },
  });
  const notOffered: string[] = [];
  for (const row of branchClasses) {
    if (!(await isOffered(prisma, row.centerId, row.educationSystemId!, row.gradeId!, row.subjectId!))) notOffered.push(row.centerId);
  }
  check("Every branch class is one its branch offers: 0 outside", branchClasses.length > 0 && notOffered.length === 0, `${notOffered.length} of ${branchClasses.length}`);

  const today = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), new Date().getUTCDate()));
  const inTwoWeeks = new Date(today.getTime() + 14 * 86_400_000);
  for (const [branchKey, expected] of Object.entries(EXPECTED_BOOKABLE)) {
    const branch = BRANCHES.find((row) => row.key === branchKey);
    const center = centers.find((row) => row.name === branch?.name);
    check(`${branchKey}: the branch exists`, Boolean(center));
    if (!center) continue;
    const bookable = await prisma.classGroup.findMany({
      where: { centerId: center.id, active: true, sessionBookingMode: { not: "OFF" } },
      include: {
        room: { select: { capacity: true } },
        extraRooms: { select: { room: { select: { capacity: true } } } },
        _count: { select: { enrollments: { where: { status: "ACTIVE" } } } },
      },
    });
    const shape = (modes: SessionBookingMode[]) => [...modes].sort().join(", ");
    const found = bookable.map((row) => row.sessionBookingMode);
    check(
      `${branchKey}: bookable classes are ${shape(expected)}`,
      shape(found) === shape(expected),
      shape(found) || "none",
    );
    const holidays = await prisma.holiday.findMany({ where: { centerId: center.id, date: { gte: today, lt: inTwoWeeks } }, select: { date: true } });
    for (const row of bookable) {
      // A holiday on the class's own weekday takes that week's lesson away, so it adds a week to look at.
      const lessons = await prisma.session.findMany({ where: { classGroupId: row.id, isManual: false, date: { gte: today } }, select: { date: true } });
      const weekdays = new Set(lessons.map((lesson) => lesson.date.getUTCDay()));
      const lost = holidays.filter((holiday) => weekdays.has(holiday.date.getUTCDay())).length;
      const upcoming = await prisma.session.count({
        where: {
          classGroupId: row.id,
          status: "SCHEDULED",
          rescheduledToId: null,
          date: { gte: today, lt: new Date(inTwoWeeks.getTime() + lost * 7 * 86_400_000) },
        },
      });
      const capacities = [row.room?.capacity ?? 0, ...row.extraRooms.map((extra) => extra.room.capacity)];
      const seats = capacities.includes(0) ? 0 : capacities.reduce((sum, value) => sum + value, 0);
      const enrolled = row._count.enrollments;
      check(
        `${branchKey} ${row.sessionBookingMode}: sessions in the coming two weeks (holidays left out), seats partly used`,
        upcoming > 0 && enrolled > 0 && (seats === 0 || enrolled < seats) && row.acceptsNewStudents,
        `upcoming=${upcoming}, enrolled=${enrolled}, seats=${seats || "unlimited"}, accepts=${row.acceptsNewStudents}`,
      );
    }
  }

  // ── 7. Counts ────────────────────────────────────────────────────────
  console.log("\n7. Entity counts (seed world, gate fixtures left out; catalog rows are global)");
  const counts: [string, number][] = [
    ["Organizations", await prisma.organization.count({ where: { ownerUserId: null, NOT: { centers: { some: { id: { in: fixtureIds } } } } } })],
    ["Centres", centers.length],
    ["Users", await count(`SELECT COUNT(*)::int AS n FROM "User" u WHERE ${notFixtureUser("u")}`)],
    ["Memberships", await prisma.membership.count({ where: seedCenterWhere })],
    ["Student profiles", await prisma.studentProfile.count({ where: seedCenterWhere })],
    ["Family links", await prisma.familyLink.count()],
    ["Parent codes (hashed)", await prisma.familyInvitation.count()],
    ["Permission grant rows", await prisma.permissionGrant.count({ where: seedCenterWhere })],
    ["Catalog education systems", await prisma.catalogEducationSystem.count()],
    ["  grades", await prisma.catalogGrade.count()],
    ["  subjects", await prisma.catalogSubject.count()],
    ["  subject–grade links", await prisma.catalogSubjectGrade.count()],
    ["Rooms", await prisma.room.count({ where: seedCenterWhere })],
    ["Room links", await prisma.roomLink.count({ where: seedCenterWhere })],
    ["Terms", await prisma.centerTerm.count({ where: seedCenterWhere })],
    ["Holidays", await prisma.holiday.count({ where: seedCenterWhere })],
    ["Payment methods", await prisma.centerPaymentMethod.count({ where: seedCenterWhere })],
    ["Classes", await prisma.classGroup.count({ where: seedCenterWhere })],
    ["Sessions", await prisma.session.count({ where: seedCenterWhere })],
    ["  closed", await prisma.session.count({ where: { closedAt: { not: null }, ...seedCenterWhere } })],
    ["  cancelled", await prisma.session.count({ where: { status: "CANCELLED", ...seedCenterWhere } })],
    ["  rescheduled", await prisma.session.count({ where: { rescheduledToId: { not: null }, ...seedCenterWhere } })],
    ["  manual / one-time", await prisma.session.count({ where: { isManual: true, ...seedCenterWhere } })],
    ["Enrolments", await prisma.enrollment.count({ where: seedCenterWhere })],
    ["Roster rows (attendance)", await prisma.sessionAttendee.count({ where: seedCenterWhere })],
    ["Attendance changes", await prisma.sessionAttendanceChange.count({ where: seedCenterWhere })],
    ["Payments", await prisma.payment.count({ where: seedCenterWhere })],
    ["  voided", voided],
    ["Settlements", await prisma.settlement.count({ where: seedCenterWhere })],
    ["Expenses", await prisma.expense.count({ where: seedCenterWhere })],
    ["Ratings", await prisma.sessionRating.count({ where: { session: seedCenterWhere } })],
    ["Reservations", await prisma.reservation.count({ where: seedCenterWhere })],
    ["Change requests", await prisma.changeRequest.count({ where: seedCenterWhere })],
    ["Audit log rows", await prisma.auditLog.count({ where: { OR: [{ centerId: null }, seedCenterWhere] } })],
  ];
  for (const [label, value] of counts) console.log(`  ${label.padEnd(36)} ${value}`);
  for (const center of centers) {
    const students = await prisma.studentProfile.count({ where: { centerId: center.id } });
    const sessions = await prisma.session.count({ where: { centerId: center.id } });
    const classes = await prisma.classGroup.count({ where: { centerId: center.id } });
    console.log(`  ${center.slug.padEnd(28)} ${String(center.lifecycleState).padEnd(10)} students=${students} classes=${classes} sessions=${sessions}`);
  }

  // ── 8. Gate fixtures left behind ─────────────────────────────────────
  // A running gate owns rows of this shape until its `finally` deletes them, so
  // a young one is a WARN (do not run this while a gate runs); one past the
  // stale limit was left by an interrupted gate: FAIL. --strict-clean: any is a FAIL.
  console.log(`\n8. Gate fixtures left behind${STRICT_CLEAN ? " (--strict-clean: none allowed)" : ""}`);
  const now = Date.now();
  const likeAny = (column: string, prefixes: string[]) =>
    prefixes.map((prefix) => `${column} ILIKE '${prefix.replace(/'/g, "''").replace(/[%_]/g, "\\$&")}%'`).join(" OR ");
  const leftovers = (
    await Promise.all([
      prisma.$queryRawUnsafe<{ what: string; createdAt: Date }[]>(
        `SELECT 'centre ' || "slug" AS what, "createdAt" FROM "Center" WHERE ${likeAny('"slug"', gateSlugPrefixes())}`,
      ),
      prisma.$queryRawUnsafe<{ what: string; createdAt: Date }[]>(
        `SELECT 'user ' || COALESCE("email", "id") AS what, "createdAt" FROM "User" WHERE ${likeAny('"email"', gateEmailPrefixes())}`,
      ),
      prisma.$queryRawUnsafe<{ what: string; createdAt: Date }[]>(
        `SELECT 'catalog subject ' || "nameEn" AS what, "createdAt" FROM "CatalogSubject" WHERE ${likeAny('"nameEn"', gateSlugPrefixes())}`,
      ),
      prisma.$queryRawUnsafe<{ what: string; createdAt: Date }[]>(
        `SELECT 'catalog grade ' || "nameEn" AS what, "createdAt" FROM "CatalogGrade" WHERE ${likeAny('"nameEn"', gateSlugPrefixes())}`,
      ),
    ])
  ).flat();
  let leftBehind = 0;
  for (const row of leftovers) {
    const ageMs = now - new Date(row.createdAt).getTime();
    const minutes = Math.round(ageMs / 60_000);
    if (fixtureVerdict(ageMs, STRICT_CLEAN) === "FAIL") {
      leftBehind += 1;
      check(`${row.what} — ${minutes} min old, left behind (stale after ${FIXTURE_STALE_AFTER_MS / 60_000} min)`, false, "an interrupted gate; re-run it to clean up");
    } else {
      warnings += 1;
      console.log(`  WARN  ${row.what} — ${minutes} min old: a gate may still be running (do not run seed:verify mid-gate)`);
    }
  }
  if (leftovers.length === 0) check("No gate fixture is left in the database", true);
  else if (leftBehind === 0) console.log(`  ${warnings} young gate fixture(s): a WARN, not a failure`);

  await verifyWWorld({ byEmail, centers, allCenters, localDatabase });

  // ── 10. The Y-batch, one section per feature ───────────────────────────
  // Y24 (D-Y24): every expected value below is written out here by hand —
  // nothing is read from prisma/seed.ts or prisma/seed-data/* — so a seed
  // that silently changes what it builds fails here instead of being echoed
  // back. Times relative to the seed day (holiday, requests, billing) hold
  // when this runs soon after `npm run db:seed`, as the docs say to.
  console.log("\n10. The Y-batch — one section per feature (hand-written expectations)");
  const Y_DOWNTOWN = "center-60-downtown";
  const Y_NASR_CITY = "center-60-nasr-city";
  const Y_AL_AMAL = "al-amal-learning-hub";
  const yToday = todayInTimezone(DEFAULT_TIMEZONE);
  const yUser = (local: string) => prisma.user.findUnique({ where: { email: mail(local) }, select: { id: true, authId: true } });

  // ── Y1 ────────────────────────────────────────────────────────────────────
  console.log("  Y1 — English for every account");
  {
    const notEnglish = await prisma.user.findMany({
      where: { email: { endsWith: `@${SEED_EMAIL_DOMAIN}` }, NOT: { locale: "en" } },
      select: { email: true },
    });
    check(
      "Every account on the seed domain (sign-in or not) has User.locale = en",
      notEnglish.length === 0,
      `${notEnglish.length} differ, e.g. ${notEnglish[0]?.email ?? ""}`,
    );
  }

  // ── Y2 ────────────────────────────────────────────────────────────────────
  console.log("  Y2 — the former receptionist");
  {
    const former = await yUser("receptionist.former");
    const rows = former
      ? await prisma.membership.findMany({ where: { userId: former.id }, select: { role: true, active: true, removedAt: true, center: { select: { slug: true } } } })
      : [];
    const relations = former ? await resolveCenterRelations(prisma, former.id) : [];
    const notices = former ? await prisma.notification.count({ where: { userId: former.id, kind: "ACCESS_CHANGED" } }) : 0;
    check(
      "receptionist.former: one RECEPTIONIST membership at Downtown, inactive and not removed (Users & roles offers Activate and Remove)",
      rows.length === 1 && rows[0].role === "RECEPTIONIST" && rows[0].center.slug === Y_DOWNTOWN && !rows[0].active && rows[0].removedAt === null,
      JSON.stringify(rows),
    );
    check("…resolves no branch, and was told by exactly one ACCESS_CHANGED notice", relations.length === 0 && notices === 1, `${relations.length} relation(s), ${notices} notice(s)`);
    check(
      "No other seeded staff member is deactivated or removed",
      (await prisma.membership.count({
        where: { role: { not: "TEACHER" }, OR: [{ active: false }, { removedAt: { not: null } }], NOT: { userId: former?.id ?? "" }, ...seedCenterWhere },
      })) === 0,
    );
  }

  // ── Y3 ────────────────────────────────────────────────────────────────────
  console.log("  Y3 — the Owner invitation and a default view");
  {
    const multi = await prisma.user.findUnique({ where: { email: mail("multi.experience") }, select: { id: true, defaultExperienceKey: true } });
    check(
      "multi.experience: default view is teacher, and it resolves through the list",
      multi?.defaultExperienceKey === "teacher" && (await loadExperiences(prisma, multi.id)).some((entry) => entry.key === "teacher"),
      String(multi?.defaultExperienceKey),
    );
    check(
      "No other seeded account has a default view",
      (await prisma.user.count({ where: { email: { endsWith: `@${SEED_EMAIL_DOMAIN}` }, defaultExperienceKey: { not: null }, NOT: { id: multi?.id ?? "" } } })) === 0,
    );
    const ownerInvite = await prisma.invitation.findUnique({ where: { token: "seed-owner-invite-al-amal-dev-only" }, include: { center: true } });
    check(
      "Al Amal Learning Hub has the waiting dev Owner invitation (PENDING, unexpired, OWNER, owner.invited@)",
      ownerInvite !== null &&
        ownerInvite.status === "PENDING" &&
        ownerInvite.expiresAt > new Date() &&
        ownerInvite.role === "OWNER" &&
        ownerInvite.email === mail("owner.invited").toLowerCase() &&
        ownerInvite.center.slug === Y_AL_AMAL,
      ownerInvite ? `${ownerInvite.status}, expires ${ownerInvite.expiresAt.toISOString()}` : "missing",
    );
    check(
      "…issued through the writer (one invitation.create audit row)",
      ownerInvite !== null && (await prisma.auditLog.count({ where: { action: "invitation.create", entityId: ownerInvite.id } })) === 1,
    );
    check("owner.invited@ has no account yet (the invitation is there to register from)", (await prisma.user.count({ where: { email: mail("owner.invited").toLowerCase() } })) === 0);
  }

  // ── Y4 / Y5 ───────────────────────────────────────────────────────────────
  console.log("  Y4 — density; Y5 — time picker, busy times, General settings");
  console.log("    INFO  nothing seeded for either (layout and forms; the busy times read the seeded sessions)");

  // ── Y6 ────────────────────────────────────────────────────────────────────
  console.log("  Y6 — a holiday ahead and an over-capacity class");
  {
    const holiday = await prisma.holiday.findFirst({
      where: { name: "Founders' Day (demo)", center: { slug: Y_DOWNTOWN }, date: { gte: yToday } },
      include: { sessions: { select: { status: true } } },
    });
    check(
      "Downtown: Founders' Day (demo) is 4–13 days ahead, with its day's sessions cancelled and tagged",
      holiday !== null &&
        dateKey(holiday.date) >= dateKey(addDays(yToday, 3)) &&
        dateKey(holiday.date) <= dateKey(addDays(yToday, 14)) &&
        holiday.sessions.length > 0 &&
        holiday.sessions.every((session) => session.status === "CANCELLED") &&
        (await prisma.session.count({
          where: { centerId: holiday.centerId, date: holiday.date, status: { not: "CANCELLED" }, classGroup: { active: true } },
        })) === 0,
      holiday ? `${dateKey(holiday.date)}, ${holiday.sessions.length} tagged` : "missing",
    );
    check("…and it was added through the writer (a holiday.create audit row)", holiday !== null && (await prisma.auditLog.count({ where: { action: "holiday.create", entityId: holiday.id } })) === 1);
    const overClass = await prisma.classGroup.findFirst({
      where: { center: { slug: Y_DOWNTOWN }, room: { name: "Studio" }, subject: { nameEn: "Arabic" }, grade: { nameEn: "Grade 10" } },
      include: { room: true, _count: { select: { enrollments: { where: { status: "ACTIVE" } } } } },
    });
    check(
      "Downtown: Arabic · Grade 10 in the 20-seat Studio, over capacity on, maximum 30, 21 enrolled (every Egyptian National Grade 10 student there)",
      overClass !== null &&
        overClass.overCapacityEnabled &&
        overClass.maxStudents === 30 &&
        overClass.room?.capacity === 20 &&
        overClass._count.enrollments === 21,
      overClass ? `on=${overClass.overCapacityEnabled} max=${overClass.maxStudents} room=${overClass.room?.capacity} enrolled=${overClass._count.enrollments}` : "missing",
    );
  }

  // ── Y7 ────────────────────────────────────────────────────────────────────
  console.log("  Y7, AA4 — one list of grades, shared by every education system");
  {
    const expected = ["Grade 1", "Grade 2", "Grade 3", "Grade 4", "Grade 5", "Grade 6", "Grade 7", "Grade 8", "Grade 9", "Grade 10", "Grade 11", "Grade 12"];
    const grades = (await prisma.catalogGrade.findMany()).sort(compareGradeOrder);
    const seededOrder = grades.map((grade) => grade.nameEn).filter((name) => expected.includes(name));
    check(
      "The grades are one list, Grade 1 → Grade 12, each name once, numbered from 1",
      seededOrder.join("|") === expected.join("|") && grades.slice(0, 12).every((grade, index) => grade.nameEn === expected[index] && grade.sortOrder === index + 1),
      seededOrder.join(", "),
    );
    check("No grade belongs to an education system", grades.every((grade) => grade.educationSystemId === null));
    const twelve = grades.slice(0, 12);
    const steps = await Promise.all(twelve.map((grade) => nextGrade(prisma, grade.id)));
    check(
      "nextGrade is the following grade, and null after the last on the list",
      twelve.length === 12 && steps.every((next, index) => (next?.id ?? null) === (grades[index + 1]?.id ?? null)),
    );
    const picked = await prisma.center.findMany({
      where: { kind: "BRANCH", slug: { in: [Y_DOWNTOWN, Y_NASR_CITY, "al-nokhba-academy"] } },
      select: { slug: true, catalogSelections: { where: { kind: "GRADE", active: true, gradeId: { in: twelve.map((grade) => grade.id) } }, select: { id: true } } },
    });
    check(
      "Every seeded teaching branch offers all twelve",
      picked.length === 3 && picked.every((row) => row.catalogSelections.length === 12),
      picked.map((row) => `${row.slug} ${row.catalogSelections.length}`).join(", "),
    );
  }

  // ── AA4 ───────────────────────────────────────────────────────────────────
  console.log("  AA4 — the branch's own cut per system, and where a subject is taught");
  {
    const cuts = await prisma.centerCatalogSelection.findMany({
      where: { center: { kind: "BRANCH", slug: { notIn: [...DEMO_SLUGS] } }, defaultShareType: { not: null } },
      select: { defaultShareType: true, defaultShareValue: true, center: { select: { slug: true } }, educationSystem: { select: { nameEn: true } } },
    });
    check(
      "Downtown's default cut for IGCSE is 20 %, and no other branch default cut is set",
      cuts.length === 1 && cuts[0].center.slug === Y_DOWNTOWN && cuts[0].educationSystem?.nameEn === "IGCSE" && cuts[0].defaultShareType === "PERCENTAGE" && cuts[0].defaultShareValue === 20,
      JSON.stringify(cuts),
    );
    const scopes = await prisma.centerSubjectScope.findMany({
      select: { gradeId: true, center: { select: { slug: true } }, subject: { select: { nameEn: true } }, educationSystem: { select: { nameEn: true } } },
    });
    check(
      "Al Nokhba teaches Arabic in Egyptian National only (every grade), and no other subject is limited anywhere",
      scopes.length === 1 && scopes[0].center.slug === "al-nokhba-academy" && scopes[0].subject.nameEn === "Arabic" && scopes[0].educationSystem?.nameEn === "Egyptian National" && scopes[0].gradeId === null,
      JSON.stringify(scopes),
    );
  }

  // ── Y8 ────────────────────────────────────────────────────────────────────
  console.log("  Y8 — the grade-warning student");
  {
    const warned = await prisma.studentProfile.findMany({
      where: { center: { slug: Y_DOWNTOWN }, grade: { nameEn: "Grade 10" }, user: { grade: { nameEn: "Grade 11" } } },
      include: {
        enrollments: {
          where: { status: "ACTIVE" },
          select: { classGroup: { select: { subject: { select: { nameEn: true } }, grade: { select: { nameEn: true } } } } },
        },
      },
    });
    const isIn = (subject: string, grade: string) =>
      warned[0]?.enrollments.some((row) => row.classGroup.subject?.nameEn === subject && row.classGroup.grade?.nameEn === grade) ?? false;
    check(
      "Downtown: exactly one student who is Grade 10 here and Grade 11 on their account, in Arabic · Grade 10 and not in Physics · Grade 12",
      warned.length === 1 && isIn("Arabic", "Grade 10") && !isIn("Physics", "Grade 12"),
      warned.map((row) => row.studentCode).join(", ") || "missing",
    );
  }

  // ── Y9 ────────────────────────────────────────────────────────────────────
  console.log("  Y9 — open teacher requests");
  {
    const walid = await yUser("teacher.new");
    const teachHere = walid
      ? await prisma.changeRequest.findMany({ where: { requestedBy: walid.id, type: "NEW_CLASS", status: "PENDING", center: { slug: Y_DOWNTOWN } } })
      : [];
    const details = teachHere.length === 1 ? readClassRequest(teachHere[0].payload) : null;
    const physicsS3 =
      details?.subjectId && details.gradeId && details.educationSystemId
        ? (await prisma.catalogSubject.count({ where: { id: details.subjectId, nameEn: "Physics" } })) *
          (await prisma.catalogGrade.count({ where: { id: details.gradeId, nameEn: "Grade 12" } })) *
          (await prisma.catalogEducationSystem.count({ where: { id: details.educationSystemId, nameEn: "Egyptian National" } }))
        : 0;
    const slots = (details?.slots ?? []).map((slot) => `${slot.dayOfWeek} ${slot.startTime}-${slot.endTime}`).sort().join(", ");
    check(
      "teacher.new (no branch): one PENDING class request at Downtown — Physics · Grade 12 · Egyptian National, Thu 13:00–15:00 and Sun 13:00–14:30, 90 days, EGP 180, needs approval, single sessions by approval, his phone",
      details !== null &&
        physicsS3 === 1 &&
        slots === "0 13:00-14:30, 4 13:00-15:00" &&
        details.startDate !== null &&
        details.endDate === dateKey(addDays(new Date(`${details.startDate}T00:00:00Z`), 90)) &&
        details.proposedPrice === 18_000 &&
        details.requiresConfirmation === true &&
        details.sessionBookingMode === "APPROVAL" &&
        details.contactPhone === "+201011112233",
      details ? JSON.stringify(details) : `${teachHere.length} request(s)`,
    );
    check("…and teacher.new has no membership anywhere (a non-member's request)", walid !== null && (await prisma.membership.count({ where: { userId: walid.id } })) === 0);
    const salma = await yUser("teacher.nasrcity");
    const sessionRequests = salma
      ? await prisma.changeRequest.findMany({ where: { requestedBy: salma.id, type: "NEW_SESSION", status: "PENDING", center: { slug: Y_NASR_CITY } } })
      : [];
    const session = sessionRequests.length === 1 ? readSessionRequest(sessionRequests[0].payload) : null;
    const ownClass = session?.classGroupId
      ? await prisma.classGroup.findFirst({
          where: { id: session.classGroupId, teacherId: salma?.id, center: { slug: Y_NASR_CITY } },
          select: { subject: { select: { nameEn: true } }, grade: { select: { nameEn: true } } },
        })
      : null;
    const room = session?.preferredRoomId ? await prisma.room.findFirst({ where: { id: session.preferredRoomId, center: { slug: Y_NASR_CITY } }, select: { name: true } }) : null;
    check(
      "teacher.nasrcity (a member): one PENDING session request at Nasr City on her own English · Grade 11 class, 18:00–19:30, Room C preferred, marked a revision (Y16)",
      session !== null &&
        ownClass?.subject?.nameEn === "English" &&
        ownClass.grade?.nameEn === "Grade 11" &&
        session.startTime === "18:00" &&
        session.endTime === "19:30" &&
        room?.name === "Room C" &&
        session.kind === "REVISION" &&
        session.date > dateKey(yToday),
      session ? JSON.stringify(session) : `${sessionRequests.length} request(s)`,
    );
  }

  // ── Y10 ───────────────────────────────────────────────────────────────────
  console.log("  Y10 — schedule-change requests");
  {
    const mona = await yUser("teacher.downtown");
    const reschedules = mona
      ? await prisma.changeRequest.findMany({ where: { requestedBy: mona.id, type: "RESCHEDULE_SESSION", status: "PENDING", center: { slug: Y_DOWNTOWN } } })
      : [];
    const move = reschedules.length === 1 ? readRescheduleRequest(reschedules[0].payload) : null;
    const target = move
      ? await prisma.session.findFirst({
          where: { id: move.sessionId, teacherId: mona?.id, center: { slug: Y_DOWNTOWN }, status: "SCHEDULED", rescheduledToId: null },
          select: { date: true, classGroup: { select: { subject: { select: { nameEn: true } }, grade: { select: { nameEn: true } } } } },
        })
      : null;
    check(
      "teacher.downtown: one PENDING reschedule of her own open Arabic · Grade 12 session 14+ days ahead, to a later day 17:00–19:00, with a reason",
      move !== null &&
        target !== null &&
        target.classGroup?.subject?.nameEn === "Arabic" &&
        target.classGroup.grade?.nameEn === "Grade 12" &&
        dateKey(target.date) >= dateKey(addDays(yToday, 7)) &&
        move.date > dateKey(target.date) &&
        move.startTime === "17:00" &&
        move.endTime === "19:00" &&
        (move.reason ?? "").length > 0,
      move ? JSON.stringify(move) : `${reschedules.length} request(s)`,
    );
    const hesham = await yUser("teacher.shared");
    const ends = hesham
      ? await prisma.changeRequest.findMany({ where: { requestedBy: hesham.id, type: "END_CLASS", status: "PENDING", center: { slug: Y_DOWNTOWN } } })
      : [];
    const end = ends.length === 1 ? readEndClassRequest(ends[0].payload) : null;
    const klass = end
      ? await prisma.classGroup.findFirst({
          where: { id: end.classGroupId, teacherId: hesham?.id, center: { slug: Y_DOWNTOWN }, active: true },
          select: { endDate: true, subject: { select: { nameEn: true } }, grade: { select: { nameEn: true } } },
        })
      : null;
    check(
      "teacher.shared: one PENDING end-class request on his own active Mathematics · Grade 11 at Downtown, about four weeks out and before its current end, with a reason",
      end !== null &&
        klass !== null &&
        klass.subject?.nameEn === "Mathematics" &&
        klass.grade?.nameEn === "Grade 11" &&
        end.lastDate > dateKey(addDays(yToday, 14)) &&
        end.lastDate < dateKey(klass.endDate) &&
        (end.reason ?? "").length > 0,
      end ? JSON.stringify(end) : `${ends.length} request(s)`,
    );
    const filed = [...reschedules, ...ends].map((row) => row.id);
    check(
      "…both filed by the teacher themself (no assistant), so no audit row (a teacher's own request writes none, D-W37)",
      filed.length === 2 &&
        [...reschedules, ...ends].every((row) => row.viaAssistantUserId === null) &&
        (await prisma.auditLog.count({ where: { action: "changeRequest.create", entityId: { in: filed } } })) === 0,
    );
  }

  // ── AA14 ──────────────────────────────────────────────────────────────────
  console.log("  AA14 — opening hours and a request waiting for its teacher");
  {
    const week = await prisma.branchWeeklyHours.findMany({ where: { center: { slug: Y_DOWNTOWN } }, orderBy: { dayOfWeek: "asc" } });
    check(
      "Downtown opens every day until 22:00: from 14:00 on Friday, from 10:00 on the other six",
      week.map((row) => `${row.dayOfWeek} ${row.closed ? "closed" : `${row.opensAt}-${row.closesAt}`}`).join(", ") ===
        "0 10:00-22:00, 1 10:00-22:00, 2 10:00-22:00, 3 10:00-22:00, 4 10:00-22:00, 5 14:00-22:00, 6 10:00-22:00",
      JSON.stringify(week.map((row) => [row.dayOfWeek, row.closed, row.opensAt, row.closesAt])),
    );
    const special = await prisma.branchHoursException.findMany({ where: { center: { slug: Y_DOWNTOWN } } });
    check(
      "…with one special day, 12:00–20:00 (open, with a note), never a Friday",
      special.length === 1 &&
        !special[0].closed &&
        special[0].opensAt === "12:00" &&
        special[0].closesAt === "20:00" &&
        (special[0].note ?? "").length > 0 &&
        special[0].date.getUTCDay() !== 5,
      `${special.length} special day(s)`,
    );
    check(
      "No other branch has opening hours, so nothing is restricted there",
      (await prisma.branchWeeklyHours.count({ where: { center: { slug: { notIn: [Y_DOWNTOWN, ...DEMO_SLUGS] } } } })) === 0 &&
        (await prisma.branchHoursException.count({ where: { center: { slug: { notIn: [Y_DOWNTOWN, ...DEMO_SLUGS] } } } })) === 0,
    );
    const hesham = await yUser("teacher.shared");
    const offered = hesham
      ? await prisma.changeRequest.findMany({ where: { requestedBy: hesham.id, type: "NEW_SESSION", center: { slug: Y_DOWNTOWN } } })
      : [];
    const [request] = offered;
    const asked = request ? readSessionRequest(request.payload) : null;
    const offer = request?.counterPayload ? readSessionRequest(request.counterPayload) : null;
    // Read on or after its deadline it is EXPIRED — a page read moves it (rule 12), so both are the seed's.
    check(
      "teacher.shared: one session request on his Mathematics class, asked for 16:00–17:30 and offered 18:00–19:30 the same day — waiting for him (or expired, three days on)",
      offered.length === 1 &&
        ["AWAITING_TEACHER", "EXPIRED"].includes(request.status) &&
        asked?.startTime === "16:00" &&
        asked.endTime === "17:30" &&
        offer?.startTime === "18:00" &&
        offer.endTime === "19:30" &&
        offer.date === asked.date &&
        request.counterBy !== null &&
        request.counterAt !== null &&
        request.confirmBy !== null &&
        request.confirmBy.getTime() - request.counterAt.getTime() === 3 * 24 * 60 * 60 * 1000 &&
        !request.declinedByTeacher,
      request ? JSON.stringify([request.status, asked, offer]) : `${offered.length} request(s)`,
    );
    check(
      "…its audit row names the changed fields and nothing else about it (changeRequest.counter)",
      request !== undefined && (await prisma.auditLog.count({ where: { action: "changeRequest.counter", entityId: request.id } })) === 1,
    );
  }

  // ── Y11 ───────────────────────────────────────────────────────────────────
  console.log("  Y11 — discounts");
  {
    // Both sessions: Mr. Yasser, EGP 150, a 20% cut (branch 30, teacher 120).
    // [collected, branch share, teacher share, discount, source], piastres.
    const expected: Record<string, [number, number, number, number, string][]> = {
      "Revision clinic (discounts)": [
        [13_500, 1_500, 12_000, 1_500, "STUDENT"], // 10% the branch bears
        [13_000, 3_000, 10_000, 2_000, "STUDENT"], // EGP 20 the teacher bears
        [12_000, 2_000, 10_000, 3_000, "STUDENT"], // EGP 30 split, branch 10
      ],
      "Mock exam (session discount)": [
        [13_500, 1_500, 12_000, 1_500, "SESSION"],
        [13_500, 1_500, 12_000, 1_500, "SESSION"],
      ],
      // Z5 — 20% off (EGP 30), the branch bears 25% of it (7.50), the teacher 22.50.
      "Exam prep (percent split)": [[12_000, 2_250, 9_750, 3_000, "STUDENT"]],
    };
    const shape = (rows: [number, number, number, number, string][]) => rows.map((row) => row.join("/")).sort().join(" | ");
    for (const [title, rows] of Object.entries(expected)) {
      const session = await prisma.session.findFirst({
        where: { title, classGroupId: null, center: { slug: Y_DOWNTOWN } },
        select: {
          closedAt: true,
          priceSnapshot: true,
          discountKind: true,
          discountValue: true,
          payments: {
            where: { voided: false },
            select: { amount: true, centerShareSnapshot: true, teacherShareSnapshot: true, discountSnapshot: true, discountSource: true, discountReason: true },
          },
        },
      });
      const found = (session?.payments ?? []).map((p) => [p.amount, p.centerShareSnapshot, p.teacherShareSnapshot, p.discountSnapshot, p.discountSource ?? ""] as [number, number, number, number, string]);
      check(
        `Downtown: "${title}" — closed, EGP 150, payments ${shape(rows)}`,
        session !== null && session.closedAt !== null && session.priceSnapshot === 15_000 && shape(found) === shape(rows),
        shape(found) || "missing",
      );
      check(`…every discounted payment of "${title}" keeps its reason`, (session?.payments ?? []).every((p) => (p.discountReason ?? "").length > 0));
      if (title.startsWith("Mock exam")) {
        check("…the session-wide discount is 10% (PERCENT)", session?.discountKind === "PERCENT" && session.discountValue === 10, `${session?.discountKind} ${session?.discountValue}`);
      }
    }
    // Z5 (D-Z05 item 1) — the percent split is frozen as entered, beside its parts.
    const percentSplit = await prisma.payment.findFirst({
      where: { voided: false, session: { title: "Exam prep (percent split)", classGroupId: null, center: { slug: Y_DOWNTOWN } } },
      select: { discountSplitKind: true, discountSplitValue: true, discountCenterPartSnapshot: true, discountTeacherPartSnapshot: true },
    });
    check(
      "…the percent split is frozen as PERCENT 25, parts EGP 7.50 / 22.50",
      percentSplit?.discountSplitKind === "PERCENT" && percentSplit.discountSplitValue === 25 &&
        percentSplit.discountCenterPartSnapshot === 750 && percentSplit.discountTeacherPartSnapshot === 2_250,
      JSON.stringify(percentSplit),
    );
    const discounted = await prisma.payment.findMany({ where: { voided: false, discountSnapshot: { gt: 0 }, ...olderCenterWhere }, select: { id: true, center: { select: { slug: true } } } });
    check(
      "Exactly these 6 discounted payments in the seed world, all at Downtown",
      discounted.length === 6 && discounted.every((p) => p.center.slug === Y_DOWNTOWN),
      `${discounted.length}: ${[...new Set(discounted.map((p) => p.center.slug))].join(", ")}`,
    );
    const discountAudits = await prisma.auditLog.count({ where: { action: "payment.discount", entityId: { in: discounted.map((p) => p.id) } } });
    check("…each with its payment.discount audit row", discountAudits === discounted.length, `${discountAudits} rows for ${discounted.length}`);
  }

  // ── Y12 ───────────────────────────────────────────────────────────────────
  console.log("  Y12 — settlements by session");
  {
    // Per Center 60 branch: one legacy APPROVED period (the first history week)
    // of one teacher, drafted by the branch manager and approved by the
    // org-level owner; per-session PAID settlements paid by the manager; the
    // last 7 days unsettled. Al Nokhba has none.
    const owner = await yUser("owner.center60");
    const legacyExpected = [
      { slug: Y_DOWNTOWN, teacher: "teacher.downtown", manager: "manager.downtown" },
      { slug: Y_NASR_CITY, teacher: "teacher.nasrcity", manager: "manager.nasrcity" },
    ];
    for (const expected of legacyExpected) {
      const [teacher, manager] = await Promise.all([yUser(expected.teacher), yUser(expected.manager)]);
      const legacy = await prisma.settlement.findMany({
        where: { center: { slug: expected.slug }, sessionId: null, status: { not: "CANCELLED" } },
        select: { status: true, teacherId: true, createdBy: true, approvedBy: true, totalAmount: true },
      });
      check(
        `${expected.slug}: one legacy APPROVED period settlement — ${expected.teacher}'s, drafted by ${expected.manager}, approved by owner.center60`,
        legacy.length === 1 &&
          legacy[0].status === "APPROVED" &&
          legacy[0].teacherId === teacher?.id &&
          legacy[0].createdBy === manager?.id &&
          legacy[0].approvedBy === owner?.id &&
          legacy[0].totalAmount > 0,
        JSON.stringify(legacy),
      );
      const perSession = await prisma.settlement.findMany({
        where: { center: { slug: expected.slug }, sessionId: { not: null }, status: { not: "CANCELLED" } },
        select: { status: true, paidBy: true, approvedAt: true, paidAt: true },
      });
      check(
        `${expected.slug}: per-session settlements, every one PAID by ${expected.manager} in one step (approved and paid stamped)`,
        perSession.length > 0 && perSession.every((row) => row.status === "PAID" && row.paidBy === manager?.id && row.approvedAt !== null && row.paidAt !== null),
        `${perSession.length} settlement(s)`,
      );
    }
    check(
      "No DRAFT settlement, and no settlement at Al Nokhba",
      (await prisma.settlement.count({ where: { status: "DRAFT", ...seedCenterWhere } })) === 0 &&
        (await prisma.settlement.count({ where: { center: { slug: "al-nokhba-academy" } } })) === 0,
    );
    check(
      "The last 7 days are left unsettled (no per-session settlement on a session dated within them)",
      (await count(`SELECT COUNT(*)::int AS n FROM "Settlement" st JOIN "Session" s ON s."id" = st."sessionId"
        WHERE ${olderCenter("st")} AND st."status" <> 'CANCELLED' AND s."date" > (now() AT TIME ZONE 'Africa/Cairo')::date - 8`)) === 0,
    );
    check(
      // The boundary is the seed's own last payout (paid on its session's day), not "today − 8": the verifier may run a day or two
      // after the seed, and a tester's later payout (paid on a later day) does not move it.
      "Every closed Center 60 session up to the seed's last payout day, with a teacher share, is settled (per session or in the legacy period)",
      (await count(`SELECT COUNT(*)::int AS n FROM "Session" s JOIN "Center" c ON c."id" = s."centerId"
        WHERE c."slug" IN ('${Y_DOWNTOWN}', '${Y_NASR_CITY}') AND s."closedAt" IS NOT NULL
          AND s."date" <= (SELECT MAX(s2."date") FROM "Settlement" st2 JOIN "Session" s2 ON s2."id" = st2."sessionId"
            WHERE st2."centerId" = s."centerId" AND st2."status" = 'PAID' AND (st2."paidAt" AT TIME ZONE 'Africa/Cairo')::date = s2."date")
          AND EXISTS (SELECT 1 FROM "Payment" p WHERE p."sessionId" = s."id" AND NOT p."voided" AND p."teacherShareSnapshot" > 0)
          AND NOT EXISTS (SELECT 1 FROM "Settlement" st WHERE st."sessionId" = s."id" AND st."status" <> 'CANCELLED')
          AND NOT EXISTS (SELECT 1 FROM "SettlementClaim" sc JOIN "Payment" p ON p."id" = sc."paymentId" WHERE p."sessionId" = s."id" AND sc."releasedAt" IS NULL)`)) === 0,
    );
    check(
      "Each one-step payout wrote its settlement.pay audit row",
      (await count(`SELECT COUNT(*)::int AS n FROM "Settlement" st WHERE ${seedCenter("st")} AND st."status" = 'PAID' AND st."sessionId" IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM "AuditLog" a WHERE a."entityId" = st."id" AND a."action" = 'settlement.pay')`)) === 0,
    );
  }

  // ── Y13/Y14 ───────────────────────────────────────────────────────────────
  console.log("  Y13/Y14/Z6/Z7/AA8 — workbooks, workbooks at check-in, stock, buyers and delete, code cards");
  {
    // ── Y13 (D-Y13): Downtown's workbooks ─────────────────────────────────
    // Hand-written from prisma/seed.ts `seedWorkbooks`: Mona's FIXED-cut book
    // ends owed EGP 100 (34 on hand); Hesham's 25% book ends paid ahead EGP 300
    // (26 on hand).
    const seededBooks = await prisma.workbook.findMany({
      where: { center: { slug: { contains: "downtown" } }, ...seedCenterWhere },
      select: {
        id: true, centerId: true, title: true, teacherId: true, price: true, centerShareType: true, centerShareValue: true,
        classGroupId: true, active: true, buyerRule: true, deletedAt: true, kind: true, sessionsOnly: true,
      },
    });
    const bookTeacherMona = byEmail.get(mail("teacher.downtown"));
    const bookTeacherHesham = byEmail.get(mail("teacher.shared"));
    const expectedBooks = [
      { title: "Physics revision workbook", teacher: bookTeacherMona, cut: "FIXED", cutValue: 2_000, price: 12_000, withClass: true, onHand: 34, sold: 6, position: 10_000 },
      { title: "Algebra problem book", teacher: bookTeacherHesham, cut: "PERCENTAGE", cutValue: 25, price: 8_000, withClass: false, onHand: 26, sold: 4, position: -30_000 },
    ] as const;
    check(
      // Z18 old → new: "eight in the seed world" counted Z8's two through
      // seedCenterWhere, which leaves PERSONAL workspaces out (W8a), so it could
      // never pass. Six in the branches; Z8's two are section 9's.
      "Six seeded products of the workbook ledger at Downtown (the two above, the Exam-week booklet, Z6's class-only and sold-out ones, and Z7's codes product) and none at another branch; Z8's two in Premium Physics are checked in section 9",
      seededBooks.length === 6 && (await prisma.workbook.count({ where: olderCenterWhere })) === 6,
      seededBooks.map((row) => row.title).join(", "),
    );
    for (const expected of expectedBooks) {
      const book = seededBooks.find((row) => row.title === expected.title);
      if (!book) {
        check(`Downtown: the workbook "${expected.title}" exists`, false);
        continue;
      }
      check(
        `Downtown: "${expected.title}" — EGP ${expected.price / 100} a copy, the branch takes ${expected.cut === "FIXED" ? `EGP ${expected.cutValue / 100}` : `${expected.cutValue}%`} a copy`,
        book.price === expected.price && book.centerShareValue === expected.cutValue,
        `${book.price} / ${book.centerShareValue}`,
      );
      const figure = (await workbookFigures(prisma, book.centerId, [book.id])).get(book.id);
      const [kinds, walkIns, payKinds] = await Promise.all([
        prisma.workbookStockMovement.count({ where: { workbookId: book.id, kind: "RECEIVED" } }),
        prisma.workbookSale.count({ where: { workbookId: book.id, studentProfileId: null, voided: false } }),
        prisma.workbookTeacherPayment.groupBy({ by: ["kind"], where: { workbookId: book.id }, _count: true }),
      ]);
      check(
        `Downtown: "${expected.title}" — ${expected.teacher?.email ?? "?"}'s, a ${expected.cut} cut${expected.withClass ? " on one of their classes" : ""}`,
        book.teacherId === expected.teacher?.id && book.centerShareType === expected.cut && (book.classGroupId !== null) === expected.withClass,
      );
      check(
        `Downtown: "${expected.title}" — copies received, ${expected.sold} sold (one sale to a walk-in), ${expected.onHand} on hand`,
        kinds >= 1 && walkIns >= 1 && figure?.sold === expected.sold && figure?.onHand === expected.onHand,
        JSON.stringify(figure),
      );
      check(
        `Downtown: "${expected.title}" — one advance and one payout; the teacher's position is ${expected.position}`,
        payKinds.length === 2 && payKinds.every((row) => row._count === 1) && figure?.position === expected.position,
        `position ${figure?.position}`,
      );
    }
    check(
      "Every workbook sale: branch share + teacher share = amount = unit price × copies",
      (await count(`SELECT COUNT(*)::int AS n FROM "WorkbookSale" w WHERE ${seedCenter("w")}
        AND ("centerShareSnapshot" + "teacherShareSnapshot" <> "amount" OR "amount" <> "unitPriceSnapshot" * "quantity")`)) === 0,
    );
    const seededSales = await prisma.workbookSale.findMany({
      where: { ...seedCenterWhere },
      select: { quantity: true, unitPriceSnapshot: true, centerShareSnapshot: true, workbook: { select: { centerShareType: true, centerShareValue: true } } },
    });
    check(
      `All ${seededSales.length} seeded workbook sales equal lib/money.ts's per-copy split for their workbook's cut`,
      seededSales.every(
        (sale) =>
          workbookSaleSplit(sale.unitPriceSnapshot, sale.quantity, sale.workbook.centerShareType, sale.workbook.centerShareValue).centerShare ===
          sale.centerShareSnapshot,
      ),
    );
    check(
      "No workbook has fewer than zero copies on hand",
      (await count(`SELECT COUNT(*)::int AS n FROM "Workbook" b WHERE ${seedCenter("b")} AND
        COALESCE((SELECT SUM(CASE WHEN m."kind" = 'RECEIVED' THEN m."quantity" ELSE -m."quantity" END) FROM "WorkbookStockMovement" m WHERE m."workbookId" = b."id"), 0)
        - COALESCE((SELECT SUM(s."quantity") FROM "WorkbookSale" s WHERE s."workbookId" = b."id" AND NOT s."voided"), 0) < 0`)) === 0,
    );
    const [saleRows, saleAudits, payRows, payAudits, stockRows, stockAudits] = await Promise.all([
      prisma.workbookSale.count({ where: seedCenterWhere }),
      prisma.auditLog.count({ where: { action: "workbook.sale", ...seedCenterWhere } }),
      prisma.workbookTeacherPayment.count({ where: seedCenterWhere }),
      prisma.auditLog.count({ where: { action: "workbook.teacher.pay", ...seedCenterWhere } }),
      prisma.workbookStockMovement.count({ where: seedCenterWhere }),
      prisma.auditLog.count({ where: { action: { startsWith: "workbook.stock." }, ...seedCenterWhere } }),
    ]);
    check(
      "Each seeded workbook write wrote its audit row (sale, teacher payment, stock)",
      saleAudits === saleRows && payAudits === payRows && stockAudits === stockRows,
      `${saleAudits}/${saleRows} · ${payAudits}/${payRows} · ${stockAudits}/${stockRows}`,
    );

    // ── Y14 (D-Y14): workbooks bought at check-in ─────────────────────────
    // Hand-written from prisma/seed.ts `seedWorkbookCheckIns`: Mona's "Exam-week
    // booklet" (EGP 50, 20%): 20 received, 3 sold at the revision day's
    // check-ins (1 + 2), 17 on hand; attached to that session and to the next
    // upcoming session of her class.
    const booklet = seededBooks.find((row) => row.title === "Exam-week booklet");
    if (!booklet) {
      check('Downtown: the workbook "Exam-week booklet" exists', false);
    } else {
      const figure = (await workbookFigures(prisma, booklet.centerId, [booklet.id])).get(booklet.id);
      check(
        'Downtown: "Exam-week booklet" — teacher.downtown\'s, EGP 50, a 20% cut, 20 received, 3 sold, 17 on hand',
        booklet.teacherId === bookTeacherMona?.id && booklet.price === 5_000 && booklet.centerShareType === "PERCENTAGE" &&
          booklet.centerShareValue === 20 && figure?.received === 20 && figure?.sold === 3 && figure?.onHand === 17,
        JSON.stringify(figure),
      );
      const revisionDay = await prisma.session.findFirst({
        where: { title: "Revision day (workbooks at check-in)", center: { slug: { contains: "downtown" } }, ...seedCenterWhere },
        select: { id: true, closedAt: true },
      });
      const daySales = revisionDay
        ? await prisma.workbookSale.findMany({
            where: { sessionId: revisionDay.id, voided: false },
            select: { quantity: true, amount: true, centerShareSnapshot: true, teacherShareSnapshot: true, sessionAttendeeId: true, studentProfileId: true },
          })
        : [];
      check(
        "Downtown: the closed revision day has two workbook sales made at check-in (1 + 2 copies, EGP 150: branch 30, teacher 120)",
        revisionDay?.closedAt != null &&
          daySales.length === 2 &&
          daySales.reduce((sum, sale) => sum + sale.quantity, 0) === 3 &&
          daySales.reduce((sum, sale) => sum + sale.amount, 0) === 15_000 &&
          daySales.reduce((sum, sale) => sum + sale.centerShareSnapshot, 0) === 3_000 &&
          daySales.reduce((sum, sale) => sum + sale.teacherShareSnapshot, 0) === 12_000,
        JSON.stringify(daySales),
      );
      check(
        "Each sale at check-in sits on a roster row of its session whose student it is, and that row has its payment",
        daySales.length > 0 &&
          (await count(`SELECT COUNT(*)::int AS n FROM "WorkbookSale" w
            LEFT JOIN "SessionAttendee" a ON a."id" = w."sessionAttendeeId"
            WHERE ${seedCenter("w")} AND w."sessionAttendeeId" IS NOT NULL
              AND (a."id" IS NULL OR a."sessionId" <> w."sessionId" OR a."studentProfileId" IS DISTINCT FROM w."studentProfileId"
                OR NOT EXISTS (SELECT 1 FROM "Payment" p WHERE p."sessionAttendeeId" = a."id"))`)) === 0,
      );
      const links = await prisma.sessionWorkbook.findMany({
        where: { workbookId: booklet.id },
        select: { id: true, session: { select: { date: true, closedAt: true, classGroupId: true } } },
      });
      check(
        'Downtown: "Exam-week booklet" is attached to the revision day and to an upcoming session of a class',
        links.some((link) => link.session.closedAt !== null && link.session.classGroupId === null) &&
          links.some((link) => link.session.closedAt === null && link.session.classGroupId !== null),
        `${links.length} link(s)`,
      );
      const attachAudits = await prisma.auditLog.count({ where: { action: "session.workbook.attach", entityId: { in: links.map((link) => link.id) } } });
      check("Each seeded attach wrote its session.workbook.attach audit row", attachAudits === links.length, `${attachAudits}/${links.length}`);
    }

    // ── Z6 (D-Z06): stock at creation, class only, sold out and settled ────
    // Hand-written from prisma/seed.ts `seedZ6Workbooks`: Mona's "Physics past
    // papers (class only)" (EGP 60, 20%, on her class, Students of this teacher
    // since AA8): created with 15 copies, 2 sold to a student of that class, 13 on
    // hand. Mona's "Chemistry summary sheets (sold out)" (EGP 30, FIXED EGP 5,
    // no class): created with 4, 3 sold, 1 returned — 0 on hand, inactive —
    // and a payout of EGP 75: settled, not deleted (Delete is offered).
    const classOnly = seededBooks.find((row) => row.title === "Physics past papers (class only)");
    if (!classOnly) {
      check('Downtown: the workbook "Physics past papers (class only)" exists', false);
    } else {
      const figure = (await workbookFigures(prisma, classOnly.centerId, [classOnly.id])).get(classOnly.id);
      const received = await prisma.workbookStockMovement.findMany({ where: { workbookId: classOnly.id, kind: "RECEIVED" }, select: { quantity: true, unitPrice: true } });
      check(
        'Downtown: "Physics past papers (class only)" — teacher.downtown\'s, on her class, EGP 60, a 20% cut, Students of this teacher (AA8), active',
        classOnly.teacherId === bookTeacherMona?.id && classOnly.classGroupId !== null && classOnly.price === 6_000 &&
          classOnly.centerShareType === "PERCENTAGE" && classOnly.centerShareValue === 20 && classOnly.buyerRule === "TEACHER_STUDENTS" &&
          classOnly.active && classOnly.deletedAt === null,
      );
      check(
        'Downtown: "Physics past papers (class only)" — created with 15 copies (one RECEIVED at EGP 60), 2 sold, 13 on hand',
        received.length === 1 && received[0].quantity === 15 && received[0].unitPrice === 6_000 && figure?.sold === 2 && figure?.onHand === 13,
        JSON.stringify(figure),
      );
      check(
        'Downtown: every sale of "Physics past papers (class only)" is to a student enrolled in its class',
        (await count(`SELECT COUNT(*)::int AS n FROM "WorkbookSale" w WHERE w."workbookId" = '${classOnly.id}' AND NOT w."voided"
          AND (w."studentProfileId" IS NULL OR NOT EXISTS (SELECT 1 FROM "Enrollment" e WHERE e."studentProfileId" = w."studentProfileId"
            AND e."classGroupId" = '${classOnly.classGroupId}' AND e."status" = 'ACTIVE'))`)) === 0,
      );
    }
    const soldOut = seededBooks.find((row) => row.title === "Chemistry summary sheets (sold out)");
    if (!soldOut) {
      check('Downtown: the workbook "Chemistry summary sheets (sold out)" exists', false);
    } else {
      const figure = (await workbookFigures(prisma, soldOut.centerId, [soldOut.id])).get(soldOut.id);
      check(
        'Downtown: "Chemistry summary sheets (sold out)" — teacher.downtown\'s, no class, EGP 30, a FIXED cut of EGP 5, Anyone',
        soldOut.teacherId === bookTeacherMona?.id && soldOut.classGroupId === null && soldOut.price === 3_000 &&
          soldOut.centerShareType === "FIXED" && soldOut.centerShareValue === 500 && soldOut.buyerRule === "ANYONE",
      );
      check(
        'Downtown: "Chemistry summary sheets (sold out)" — 4 received, 3 sold, 1 returned: 0 on hand and inactive (Out of stock), not deleted',
        figure?.received === 4 && figure?.sold === 3 && figure?.returned === 1 && figure?.onHand === 0 && !soldOut.active && soldOut.deletedAt === null,
        JSON.stringify(figure),
      );
      check(
        'Downtown: "Chemistry summary sheets (sold out)" — one payout of EGP 75: the teacher is settled (position 0), so Delete is offered',
        figure?.payouts === 7_500 && figure?.advances === 0 && figure?.position === 0,
        JSON.stringify(figure),
      );
    }
    check(
      "Z6: every seeded RECEIVED movement records the price in force, and no other kind carries one",
      (await count(`SELECT COUNT(*)::int AS n FROM "WorkbookStockMovement" m WHERE ${seedCenter("m")}
        AND (("kind" = 'RECEIVED' AND "unitPrice" IS NULL) OR ("kind" <> 'RECEIVED' AND "unitPrice" IS NOT NULL))`)) === 0,
    );
    check(
      "Z6: no seeded workbook is deleted, and every workbook with copies on hand is active",
      seededBooks.every((row) => row.deletedAt === null) &&
        (await count(`SELECT COUNT(*)::int AS n FROM "Workbook" b WHERE ${seedCenter("b")} AND NOT b."active" AND
          COALESCE((SELECT SUM(CASE WHEN m."kind" = 'RECEIVED' THEN m."quantity" ELSE -m."quantity" END) FROM "WorkbookStockMovement" m WHERE m."workbookId" = b."id"), 0)
          - COALESCE((SELECT SUM(s."quantity") FROM "WorkbookSale" s WHERE s."workbookId" = b."id" AND NOT s."voided"), 0) > 0`)) === 0,
    );

    // ── Z7 (D-Z07) / AA8 (D-AA8-5): code cards ────────────────────────────
    // Hand-written from prisma/seed.ts `seedZ7Codes`: Hesham's (teacher.shared)
    // "Algebra online sessions (access codes)" — CODE, EGP 150 a card, 20%, no
    // class; 20 cards received at creation, an EGP 500 advance, 3 sold with no
    // session (a walk-in, two students): 17 on hand, EGP 450 (branch 90,
    // teacher 360), paid ahead EGP 140. No code text (AA8).
    const codesProduct = seededBooks.find((row) => row.title === "Algebra online sessions (access codes)");
    if (!codesProduct) {
      check('Downtown: the codes product "Algebra online sessions (access codes)" exists', false);
    } else {
      const figure = (await workbookFigures(prisma, codesProduct.centerId, [codesProduct.id])).get(codesProduct.id);
      const [received, codeSales] = await Promise.all([
        prisma.workbookStockMovement.findMany({ where: { workbookId: codesProduct.id, kind: "RECEIVED" }, select: { quantity: true, unitPrice: true } }),
        prisma.workbookSale.findMany({
          where: { workbookId: codesProduct.id, voided: false },
          select: { id: true, quantity: true, amount: true, sessionId: true, studentProfileId: true },
        }),
      ]);
      check(
        'Downtown: "Algebra online sessions (access codes)" — a CODE product, teacher.shared\'s, no class, EGP 150, a 20% cut, Anyone, active',
        codesProduct.kind === "CODE" && codesProduct.teacherId === bookTeacherHesham?.id && codesProduct.classGroupId === null &&
          !codesProduct.sessionsOnly && codesProduct.price === 15_000 && codesProduct.centerShareType === "PERCENTAGE" &&
          codesProduct.centerShareValue === 20 && codesProduct.buyerRule === "ANYONE" && codesProduct.active && codesProduct.deletedAt === null,
      );
      check(
        'Downtown: the codes product — 20 cards received at creation (one RECEIVED of 20 at EGP 150), 3 sold, 17 on hand',
        received.length === 1 && received[0].quantity === 20 && received[0].unitPrice === 15_000 && figure?.sold === 3 && figure?.onHand === 17,
        JSON.stringify(figure),
      );
      check(
        "Downtown: the codes product — three one-card sales with no session (EGP 450: branch 90, teacher 360)",
        codeSales.length === 3 && codeSales.every((sale) => sale.quantity === 1 && sale.sessionId === null) &&
          figure?.salesTotal === 45_000 && figure?.branchShare === 9_000 && figure?.teacherShare === 36_000,
        JSON.stringify(figure),
      );
      check(
        "Downtown: the codes product — one EGP 500 advance, no payout: Paid ahead EGP 140",
        figure?.advances === 50_000 && figure?.payouts === 0 && figure?.position === -14_000,
        `position ${figure?.position}`,
      );
    }
    check(
      "AA8: the seed writes no code text (WorkbookCode is DEPRECATED), and no codes product has a class or a session link",
      (await count(`SELECT COUNT(*)::int AS n FROM "WorkbookCode" c WHERE ${seedCenter("c")}`)) === 0 &&
        (await count(`SELECT COUNT(*)::int AS n FROM "Workbook" b WHERE ${seedCenter("b")} AND b."kind" = 'CODE' AND b."classGroupId" IS NOT NULL`)) === 0 &&
        (await count(`SELECT COUNT(*)::int AS n FROM "SessionWorkbook" l JOIN "Workbook" b ON b."id" = l."workbookId"
          WHERE ${seedCenter("l")} AND b."kind" = 'CODE'`)) === 0,
    );
    check(
      "AA8: every seeded product's buyer rule is a current one (Anyone or Students of this teacher)",
      (await count(`SELECT COUNT(*)::int AS n FROM "Workbook" b WHERE ${seedCenter("b")} AND b."buyerRule"::text NOT IN ('ANYONE', 'TEACHER_STUDENTS')`)) === 0,
    );

    check(
      "Every session link and every session-linked sale stays on its own branch (SessionWorkbook, WorkbookSale.sessionId)",
      (await count(`SELECT COUNT(*)::int AS n FROM "SessionWorkbook" l
        JOIN "Session" s ON s."id" = l."sessionId" JOIN "Workbook" b ON b."id" = l."workbookId"
        WHERE s."centerId" <> l."centerId" OR b."centerId" <> l."centerId"`)) === 0 &&
        (await count(`SELECT COUNT(*)::int AS n FROM "WorkbookSale" w JOIN "Session" s ON s."id" = w."sessionId"
          WHERE s."centerId" <> w."centerId"`)) === 0,
    );
  }

  // ── Y15 ───────────────────────────────────────────────────────────────────
  console.log("  Y15 — branch locations");
  {
    // ── Y15 (D-Y15): branch locations ──────────────────────────────────────
    // Hand-written from prisma/seed.ts `BRANCH_EXTRAS`: Downtown and Nasr City
    // each carry an address and a Google Maps link; the other branches have neither.
    const y15Expected: Record<string, { address: string; mapUrl: string } | null> = {
      "center-60-downtown": {
        address: "15 Talaat Harb St, Downtown, Cairo",
        mapUrl: "https://www.google.com/maps/search/?api=1&query=Talaat+Harb+Street+Downtown+Cairo",
      },
      "center-60-nasr-city": {
        address: "42 Abbas El-Akkad St, Nasr City, Cairo",
        mapUrl: "https://www.google.com/maps/search/?api=1&query=Abbas+El-Akkad+Street+Nasr+City+Cairo",
      },
    };
    for (const [slug, expected] of Object.entries(y15Expected)) {
      const row = await prisma.centerSettings.findFirst({ where: { center: { slug } }, select: { address: true, mapUrl: true } });
      check(
        `${slug}: the seeded address and map link (a Google Maps link that passes lib/map-url.ts)`,
        row?.address === expected?.address && row?.mapUrl === expected?.mapUrl && parseMapUrl(row?.mapUrl ?? "").ok,
        JSON.stringify(row),
      );
    }
  }

  // ── Y16 ───────────────────────────────────────────────────────────────────
  console.log("  Y16 — revisions and a public teacher profile");
  {
    // ── Y16 (D-Y16): revisions and a public teacher profile ───────────────
    // Hand-written from prisma/seed.ts `seedRevisions` / `seedTeacherProfile`.
    {
      const dtRevision = await prisma.session.findFirst({
        where: { center: { slug: "center-60-downtown" }, kind: "REVISION", classGroupId: { not: null } },
        select: {
          id: true,
          seatLimit: true,
          bookingMode: true,
          priceSnapshot: true,
          closedAt: true,
          classGroup: { select: { subject: { select: { nameEn: true } }, grade: { select: { nameEn: true } } } },
          bookings: { select: { status: true } },
        },
      });
      check(
        "Downtown: a class revision on Physics · Grade 12 — 60 seats, Instant, its own price EGP 120, upcoming",
        dtRevision?.classGroup?.subject?.nameEn === "Physics" &&
          dtRevision.classGroup.grade?.nameEn === "Grade 12" &&
          dtRevision.seatLimit === 60 &&
          dtRevision.bookingMode === "INSTANT" &&
          dtRevision.priceSnapshot === 12_000 &&
          dtRevision.closedAt === null,
        JSON.stringify(dtRevision),
      );
      check(
        "…3 CONFIRMED bookings (student.nasrcity, student.downtown and an enrolled student)",
        (dtRevision?.bookings.filter((booking) => booking.status === "CONFIRMED").length ?? 0) === 3,
      );
      const mariamBooked = await prisma.sessionBooking.count({
        where: { sessionId: dtRevision?.id ?? "", status: "CONFIRMED", student: { email: mail("student.nasrcity") } },
      });
      check("…one of them by student.nasrcity, who is not a Downtown student", mariamBooked === 1);

      const ncRevision = await prisma.session.findFirst({
        where: { center: { slug: "center-60-nasr-city" }, kind: "REVISION", classGroupId: null, title: "Biology final revision" },
        select: {
          seatLimit: true,
          bookingMode: true,
          priceSnapshot: true,
          centerShareType: true,
          centerShareValue: true,
          bookings: { select: { status: true } },
        },
      });
      check(
        'Nasr City: one-time revision "Biology final revision" — Needs approval, the rooms\' seats, EGP 100 with a 15% cut',
        ncRevision?.bookingMode === "APPROVAL" &&
          ncRevision.seatLimit === null &&
          ncRevision.priceSnapshot === 10_000 &&
          ncRevision.centerShareType === "PERCENTAGE" &&
          ncRevision.centerShareValue === 15,
        JSON.stringify(ncRevision),
      );
      check(
        "…3 booking requests: 1 confirmed, 2 pending",
        (ncRevision?.bookings.filter((booking) => booking.status === "CONFIRMED").length ?? 0) === 1 &&
          (ncRevision?.bookings.filter((booking) => booking.status === "PENDING").length ?? 0) === 2,
        JSON.stringify(ncRevision?.bookings),
      );
      check(
        "Only a REVISION carries seat limit / booking mode / cap (the CHECK, restated)",
        (await count(`SELECT COUNT(*)::int AS n FROM "Session" WHERE "kind" = 'REGULAR'
          AND ("seatLimit" IS NOT NULL OR "bookingMode" IS NOT NULL OR "maxBookingSeats" IS NOT NULL)`)) === 0,
      );
      check(
        "No revision has an ABSENT row written by the close (revisions are optional)",
        (await count(`SELECT COUNT(*)::int AS n FROM "SessionAttendee" a JOIN "Session" s ON s."id" = a."sessionId"
          WHERE s."kind" = 'REVISION' AND a."recordedBy" = 'system'`)) === 0,
      );

      const hesham = await prisma.user.findFirst({ where: { email: mail("teacher.shared") }, select: { id: true } });
      const profile = hesham
        ? await prisma.teacherPublicProfile.findUnique({
            where: { userId: hesham.id },
            select: {
              visible: true,
              bio: true,
              photoMembership: { select: { userId: true, role: true, center: { select: { slug: true } } } },
            },
          })
        : null;
      check(
        "teacher.shared: a visible public profile with a bio, his Downtown photo chosen",
        profile?.visible === true &&
          (profile.bio?.length ?? 0) > 0 &&
          (profile.bio?.length ?? 0) <= 300 &&
          profile.photoMembership?.userId === hesham?.id &&
          profile.photoMembership?.role === "TEACHER" &&
          profile.photoMembership.center.slug === "center-60-downtown",
        JSON.stringify(profile),
      );
    }
  }

  // ── Y17 ───────────────────────────────────────────────────────────────────
  console.log("  Y17 — a class that clashes");
  {
    // Downtown's English · Grade 11 (Egyptian National), Saturdays 16:00–18:00,
    // Instant, open, nobody enrolled — the weekday and time of Mathematics ·
    // Grade 11, which student.downtown holds.
    const SATURDAY = 6;
    const clashClass = await prisma.classGroup.findFirst({
      where: {
        center: { slug: Y_DOWNTOWN },
        subject: { nameEn: "English" },
        grade: { nameEn: "Grade 11" },
        educationSystem: { nameEn: "Egyptian National" },
      },
      select: {
        id: true,
        centerId: true,
        active: true,
        acceptsNewStudents: true,
        requiresConfirmation: true,
        startDate: true,
        endDate: true,
        schedules: { select: { dayOfWeek: true, startTime: true, endTime: true } },
        _count: { select: { enrollments: true } },
      },
    });
    check(
      "Downtown: English · Grade 11 on Saturdays 16:00–18:00, active, Instant, open, no one enrolled",
      clashClass !== null &&
        clashClass.active &&
        clashClass.acceptsNewStudents &&
        !clashClass.requiresConfirmation &&
        clashClass._count.enrollments === 0 &&
        clashClass.schedules.length === 1 &&
        clashClass.schedules[0].dayOfWeek === SATURDAY &&
        clashClass.schedules[0].startTime === "16:00" &&
        clashClass.schedules[0].endTime === "18:00",
      JSON.stringify(clashClass),
    );
    const held = await prisma.enrollment.findFirst({
      where: {
        status: "ACTIVE",
        studentProfile: { user: { email: mail("student.downtown") } },
        classGroup: {
          center: { slug: Y_DOWNTOWN },
          active: true,
          subject: { nameEn: "Mathematics" },
          grade: { nameEn: "Grade 11" },
          schedules: { some: { dayOfWeek: SATURDAY, startTime: "16:00", endTime: "18:00" } },
        },
      },
      select: {
        classGroup: {
          select: { id: true, centerId: true, startDate: true, endDate: true, schedules: { select: { dayOfWeek: true, startTime: true, endTime: true } } },
        },
      },
    });
    check("…student.downtown is ACTIVE in Mathematics · Grade 11 at Downtown, Saturdays 16:00–18:00", held !== null);
    const clashes =
      clashClass && held
        ? findStudentClashes(
            {
              classes: [
                {
                  kind: "class",
                  centerId: held.classGroup.centerId,
                  classGroupId: held.classGroup.id,
                  label: "Mathematics · Grade 11",
                  place: "Center 60 — Downtown",
                  privateClass: false,
                  teacherName: null,
                  slots: held.classGroup.schedules,
                  startDate: held.classGroup.startDate,
                  endDate: held.classGroup.endDate,
                },
              ],
              bookings: [],
            },
            {
              kind: "class",
              centerId: clashClass.centerId,
              classGroupId: clashClass.id,
              slots: clashClass.schedules,
              startDate: clashClass.startDate,
              endDate: clashClass.endDate,
            },
          )
        : [];
    check("…so enrolling in it warns (findStudentClashes: one class clash on the Saturday slot)", clashes.length === 1 && clashes[0].kind === "class");
  }

  // ── Y18 ───────────────────────────────────────────────────────────────────
  console.log("  Y18 — the school year's end");
  {
    // Egyptian National ends on 30 June; student.downtown (Grade 11) is owed
    // the prompt and blocked by running classes; student.both (Grade 11) stayed.
    const system = await prisma.catalogEducationSystem.findFirst({
      where: { nameEn: "Egyptian National" },
      select: { id: true, yearEndMonth: true, yearEndDay: true },
    });
    check("Egyptian National's school year ends on 30 June", system?.yearEndMonth === 6 && system.yearEndDay === 30, JSON.stringify(system));
    check(
      "…and no other education system has a year end",
      (await prisma.catalogEducationSystem.count({ where: { NOT: { nameEn: "Egyptian National" }, OR: [{ yearEndMonth: { not: null } }, { yearEndDay: { not: null } }] } })) === 0,
    );
    const now = new Date();
    const yearKey = currentYearKey({ month: 6, day: 30 }, now);
    const accountOf = (local: string) => prisma.user.findUnique({ where: { email: mail(local) }, select: { id: true, grade: { select: { nameEn: true } }, educationSystem: { select: { nameEn: true } } } });
    const prompted = await accountOf("student.downtown");
    const owed = prompted ? await pendingYearPrompt(prisma, prompted.id, now) : null;
    check(
      `student.downtown (account: Egyptian National, Grade 11) is owed the ${yearKey} prompt, with no decision`,
      prompted?.grade?.nameEn === "Grade 11" &&
        prompted.educationSystem?.nameEn === "Egyptian National" &&
        owed?.yearKey === yearKey &&
        owed.systemId === system?.id &&
        (await prisma.studentYearDecision.count({ where: { userId: prompted.id } })) === 0,
    );
    const blockers = prompted ? await gradeChangeBlockers(prisma, prompted.id, owed?.fromGrade.id ?? null, now) : [];
    check("…and their Move is refused while their running Grade 11 classes block it (at least one)", blockers.length > 0, String(blockers.length));
    const stayed = await accountOf("student.both");
    const stay = stayed ? await prisma.studentYearDecision.findFirst({ where: { userId: stayed.id, systemId: system?.id, yearKey: yearKey ?? 0 } }) : null;
    check(
      "student.both chose Stay this year: STAYED, still Grade 11, nothing owed",
      stay?.decision === "STAYED" && stayed?.grade?.nameEn === "Grade 11" && (stayed ? await pendingYearPrompt(prisma, stayed.id, now) : 1) === null,
    );
    check("No other year decision is seeded", (await prisma.studentYearDecision.count()) === (stay ? 1 : 0));
  }

  // ── Y19 ───────────────────────────────────────────────────────────────────
  console.log("  Y19 — the banned account");
  {
    const reason = "Dozens of fake session bookings across branches in one week. Contact KayEdu to discuss reinstating the account.";
    const banned = await prisma.user.findUnique({
      where: { email: mail("user.banned") },
      select: { id: true, firstName: true, lastName: true, authId: true, bannedAt: true, bannedReason: true, bannedBy: true, mustChangePassword: true, sessionCutoffAt: true, sessionCutoffKeepId: true },
    });
    const admin = await yUser("admin");
    check(
      "user.banned (Tamer Fathy) is banned by the platform admin with the seeded reason, and restricted to the suspended page",
      banned !== null &&
        banned.firstName === "Tamer" &&
        banned.lastName === "Fathy" &&
        banned.bannedAt !== null &&
        banned.bannedReason === reason &&
        banned.bannedBy === admin?.id &&
        accountRestriction(banned) === "suspended",
    );
    if (localDatabase && !banned?.authId) console.log("  SKIP  user.banned has a login — needs Supabase Auth (local database)");
    else check("…it has a login (the suspended page is what signing in shows)", banned?.authId != null);
    check("…its sessions were cut (none kept), with no forced password change", banned?.sessionCutoffAt != null && banned.sessionCutoffKeepId === null && banned.mustChangePassword === false);
    const banRows = banned ? await prisma.auditLog.findMany({ where: { action: "platform.user.ban", entityType: "User", entityId: banned.id } }) : [];
    check(
      "…with exactly one platform.user.ban audit row, centre-less, and no reason in it",
      banRows.length === 1 && banRows[0].centerId === null && banRows[0].actorUserId === admin?.id && !JSON.stringify(banRows[0]).includes(reason),
    );
    check(
      "No other seeded account is banned or must change its password",
      (await prisma.user.count({ where: { OR: [{ bannedAt: { not: null } }, { mustChangePassword: true }], NOT: { id: banned?.id ?? "" } } })) === 0,
    );
  }

  // ── Y20 ───────────────────────────────────────────────────────────────────
  console.log("  Y20 — support mode");
  {
    // Support sessions are short-lived, so the seed makes none (D-Y20); the
    // seed world holds no open session and no support-marked audit row.
    check("No support session is open", (await prisma.supportSession.count({ where: { endedAt: null } })) === 0);
    check("No audit row in the seed world was written in support mode", (await prisma.auditLog.count({ where: { actorKind: "PLATFORM_SUPPORT", ...seedCenterWhere } })) === 0);
  }

  // ── Y21 ───────────────────────────────────────────────────────────────────
  console.log("  Y21 — KayEdu billing");
  {
    // Relative to the seed run's Cairo today: run this soon after the seed
    // (Al Nokhba's "due soon" turns "due" four days later).
    const voidReason = "Recorded twice by mistake — the same transfer as the quarter before.";
    const notes = "Pays by bank transfer in the first week of each quarter. Contact: the Owner.";
    const now = new Date();
    const today = billingToday(now);
    // BUG6 (D-BUG6-1), re-decided by D-SUB-1: lib/plans.ts holds the defaults; the admin's own prices are in PlanPrice.
    check("The premium packages are 1, 6 and 12 months at EGP 180, 800 and 1,500 by default", [1, 6, 12].map((months) => premiumPackagePrice(PLAN_PACKAGES, months)).join() === "18000,80000,150000");
    const orgByName = async (name: string) => prisma.organization.findFirst({ where: { name, ownerUserId: null }, select: { id: true } });
    const [center60, nokhba, alAmal, futureSkills] = await Promise.all([
      orgByName("Center 60"),
      orgByName("Al Nokhba Academy"),
      orgByName("Al Amal Learning Hub"),
      orgByName("Future Skills Academy"),
    ]);
    const standings = await organizationStandings(prisma, [center60?.id, nokhba?.id, alAmal?.id, futureSkills?.id].filter((id): id is string => Boolean(id)), now);
    const c60 = center60 ? standings.get(center60.id) : undefined;
    check(
      "Center 60: quarterly at EGP 4,000 a month, with the internal notes, Paid up",
      c60?.plan.cycle === "QUARTERLY" && c60.plan.monthlyPrice === 400_000 && c60.standing.status === "PAID_UP",
      JSON.stringify(c60?.standing),
    );
    check("…the notes are on the plan", (center60 ? (await prisma.organizationBilling.findUnique({ where: { organizationId: center60.id } }))?.notes : null) === notes);
    const nok = nokhba ? standings.get(nokhba.id) : undefined;
    check(
      "Al Nokhba Academy: monthly at EGP 1,500, Due soon — paid through the seed day + 3 (due in 4 days on the seed day, counting down)",
      nok?.plan.cycle === "MONTHLY" && nok.plan.monthlyPrice === 150_000 && nok.standing.status === "DUE_SOON" && nok.standing.daysUntilDue >= 1 && nok.standing.daysUntilDue <= 4,
      JSON.stringify(nok?.standing),
    );
    const amal = alAmal ? standings.get(alAmal.id) : undefined;
    check(
      "Al Amal Learning Hub: monthly at EGP 1,000, Overdue, nothing paid",
      amal?.plan.cycle === "MONTHLY" && amal.plan.monthlyPrice === 100_000 && amal.standing.status === "OVERDUE" && amal.due.paidThrough === null,
      JSON.stringify(amal?.standing),
    );
    const amalBranch = alAmal ? await prisma.center.findFirst({ where: { organizationId: alAmal.id }, select: { lifecycleState: true } }) : null;
    check("…and still ONBOARDING: billing never changes a lifecycle state", amalBranch?.lifecycleState === "ONBOARDING");
    check("Future Skills Academy has no plan", futureSkills !== null && !standings.has(futureSkills.id));
    const c60Payments = center60 ? await prisma.platformPayment.findMany({ where: { organizationId: center60.id }, select: { voidedAt: true, voidReason: true } }) : [];
    check(
      "Center 60 has three payments, one voided with the seeded reason",
      c60Payments.length === 3 && c60Payments.filter((row) => row.voidedAt !== null).length === 1 && c60Payments.some((row) => row.voidReason === voidReason),
    );
    check("Al Nokhba Academy has two live payments (its first month, then through today + 3); Al Amal Learning Hub none", (nokhba ? await prisma.platformPayment.count({ where: { organizationId: nokhba.id, voidedAt: null } }) : -1) === 2 && (alAmal ? await prisma.platformPayment.count({ where: { organizationId: alAmal.id } }) : -1) === 0);
    const premiumTeacher = await prisma.user.findUnique({ where: { email: mail("teacher.premium") }, select: { id: true, premiumUntil: true, premiumYearlyUntil: true } });
    const premiumPayments = premiumTeacher ? await prisma.platformPayment.findMany({ where: { teacherUserId: premiumTeacher.id, voidedAt: null } }) : [];
    check(
      "teacher.premium has one live 12-month premium payment of EGP 1,500, and premium ends on its last day",
      premiumPayments.length === 1 &&
        premiumTeacher?.premiumUntil != null &&
        premiumPayments[0].amount === 150_000 &&
        dateKey(premiumPayments[0].periodTo) === premiumEndDay(premiumTeacher.premiumUntil),
    );
    check(
      "…and it is a yearly plan to that day (BUG6)",
      premiumTeacher?.premiumYearlyUntil != null && premiumTeacher.premiumYearlyUntil.getTime() === premiumTeacher.premiumUntil?.getTime(),
    );
    const premiumGrants = premiumTeacher
      ? await prisma.auditLog.count({ where: { action: { in: ["platform.premium.grant", "platform.premium.extend"] }, entityId: premiumTeacher.id } })
      : 0;
    check("…its premium came through the W6 writer (one platform.premium.grant/extend row)", premiumGrants === 1, String(premiumGrants));
    const expired = await prisma.user.findUnique({ where: { email: mail("teacher.expired") }, select: { id: true, premiumUntil: true } });
    const expiredBilling = premiumBilling(expired?.premiumUntil ?? null, today);
    check(
      "teacher.expired's premium has ended (Due or Overdue), with no premium payment",
      (expiredBilling?.status === "DUE" || expiredBilling?.status === "OVERDUE") &&
        (expired ? await prisma.platformPayment.count({ where: { teacherUserId: expired.id } }) : -1) === 0,
    );
    const recordRows = await prisma.auditLog.findMany({ where: { action: { in: ["platform.payment.record", "platform.payment.void", "platform.billing.plan.set"] } } });
    check(
      "Every billing audit row is centre-less and carries no reason, note or reference (D-20)",
      recordRows.length > 0 && recordRows.every((row) => row.centerId === null && !JSON.stringify(row).includes(voidReason) && !JSON.stringify(row).includes(notes)),
    );
  }

  // ── Y22 ───────────────────────────────────────────────────────────────────
  console.log("  Y22 — announcements and an internal note");
  {
    const expected = [
      { audience: "OWNERS", titleEn: "New: your admin dashboard shows branch health" },
      { audience: "STUDENTS", titleEn: "Exam season: check your schedule" },
    ];
    const noteBody = "Asked about a second branch in March. Call the Owner before the next renewal.";
    const admin = await yUser("admin");
    const announcements = await prisma.platformAnnouncement.findMany({
      select: { id: true, audience: true, titleEn: true, titleAr: true, bodyEn: true, bodyAr: true, organizationId: true, publishedById: true, unpublishedAt: true },
    });
    check(
      "Exactly two live announcements — to all owners and to all students — both languages, published by the admin",
      announcements.length === 2 &&
        expected.every((def) => announcements.some((row) => row.audience === def.audience && row.titleEn === def.titleEn)) &&
        announcements.every((row) => row.unpublishedAt === null && row.organizationId === null && row.publishedById === admin?.id && row.titleAr !== null && row.bodyAr !== null && row.bodyEn !== null),
      JSON.stringify(announcements.map((row) => `${row.audience}: ${row.titleEn}`)),
    );
    const publishRows = await prisma.auditLog.findMany({ where: { action: "platform.announcement.publish", entityId: { in: announcements.map((row) => row.id) } } });
    check(
      "…one platform.announcement.publish row each, centre-less, never the text (D-20)",
      publishRows.length === 2 &&
        publishRows.every((row) => row.centerId === null && !announcements.some((a) => JSON.stringify(row).includes(a.titleEn ?? "(none)") || JSON.stringify(row).includes(a.bodyEn ?? "(none)"))),
    );
    const nokhba = await prisma.organization.findFirst({ where: { name: "Al Nokhba Academy", ownerUserId: null }, select: { id: true } });
    const notes = nokhba ? await prisma.adminNote.findMany({ where: { organizationId: nokhba.id } }) : [];
    check("Al Nokhba Academy has KayEdu's internal note, by the admin", notes.length === 1 && notes[0].body === noteBody && notes[0].authorId === admin?.id);
    const noteRows = await prisma.auditLog.findMany({ where: { action: "platform.note.create", entityId: { in: notes.map((row) => row.id) } } });
    check("…its platform.note.create row is centre-less and carries no text", noteRows.length === 1 && noteRows[0].centerId === null && !JSON.stringify(noteRows[0]).includes(noteBody));
    check("…no other internal note was seeded", (await prisma.adminNote.count({ where: { OR: [{ organizationId: null }, { organization: { name: { not: "مركز الطريق المشرق" } } }] } })) === notes.length);
  }

  // ── Y23 ───────────────────────────────────────────────────────────────────
  console.log("  Y23 — the logo");
  console.log("    INFO  nothing seeded (brand files are code)");

  // ── 11. Placeholder images (Z2) — only when storage and uploads are on ──────
  console.log("");
  console.log("11. Placeholder images (Z2)");
  if (localDatabase) {
    // Z18: the seed skips its images on a local database (it would write to the dev media folder), so this does too.
    console.log("  INFO  skipped: local database — the seed uploads none then");
  } else if (!storageConfigured() || !mediaUploadsEnabled()) {
    console.log(`  INFO  skipped: ${storageConfigured() ? "MEDIA_UPLOADS_ENABLED is not true" : "no file storage configured"} — the seed uploads none then`);
  } else {
    console.log(`  storage: ${storageDescription()}`);
    const stored = async (bucket: StorageBucket, centerId: string, key: string | null | undefined) =>
      Boolean(key) && isPathInCenter(centerId, key!) && (await storage().lastModified(bucket, key!)) !== null;
    const audited = async (action: string, entityId: string) => (await prisma.auditLog.count({ where: { action, entityId } })) >= 1;

    for (const slug of [Y_DOWNTOWN, Y_NASR_CITY]) {
      const center = await prisma.center.findUnique({ where: { slug }, select: { id: true, logoPath: true } });
      check(
        `${slug}: a logo, stored privately under the branch, written through center.logo.update`,
        center !== null && (await stored(LOGOS_BUCKET, center.id, center.logoPath)) && (await audited("center.logo.update", center.id)),
      );
    }

    const teacherPhoto = async (local: string, slug: string) => {
      const user = await yUser(local);
      const membership = user
        ? await prisma.membership.findFirst({ where: { userId: user.id, role: "TEACHER", center: { slug } }, select: { id: true, centerId: true, photoKey: true } })
        : null;
      check(
        `${local} has a photo at ${slug} (teacher.photo.update)`,
        membership !== null && (await stored(AVATARS_BUCKET, membership.centerId, membership.photoKey)) && (await audited("teacher.photo.update", membership.id)),
      );
    };
    await teacherPhoto("teacher.shared", Y_DOWNTOWN);
    await teacherPhoto("teacher.shared", Y_NASR_CITY);
    await teacherPhoto("teacher.downtown", Y_DOWNTOWN);
    await teacherPhoto("teacher.premium", Y_DOWNTOWN);
    const hesham = await yUser("teacher.shared");
    const chosen = hesham
      ? await prisma.teacherPublicProfile.findUnique({ where: { userId: hesham.id }, select: { photoMembership: { select: { photoKey: true, center: { select: { slug: true } } } } } })
      : null;
    check("…teacher.shared's chosen public photo (Y16, Downtown) now has a picture", chosen?.photoMembership?.center.slug === Y_DOWNTOWN && Boolean(chosen.photoMembership.photoKey));

    const covers = await prisma.classGroup.findMany({
      where: { center: { slug: Y_DOWNTOWN }, coverKey: { not: null } },
      select: { id: true, centerId: true, coverKey: true, subject: { select: { nameEn: true } }, grade: { select: { nameEn: true } } },
    });
    const coverNames = covers.map((row) => `${row.subject?.nameEn ?? "?"} · ${row.grade?.nameEn ?? "?"}`).sort();
    check(
      "Downtown: two class covers — Mathematics · Grade 11 and Physics · Grade 12 (classGroup.cover.update)",
      coverNames.join() === ["Mathematics · Grade 11", "Physics · Grade 12"].join() &&
        (await Promise.all(covers.map(async (row) => (await stored(LOGOS_BUCKET, row.centerId, row.coverKey)) && (await audited("classGroup.cover.update", row.id))))).every(Boolean),
      coverNames.join(", ") || "none",
    );

    // AA9 (T7): students have no photo — the seed uploads none (an old
    // reseed's photoUrl is DEPRECATED and never read).
    const photos = await prisma.studentProfile.count({ where: { center: { slug: Y_DOWNTOWN }, photoUrl: { not: null } } });
    check("AA9: no seeded student has a photo (students have none any more)", photos === 0, `${photos} found`);
  }

  // ── 12. The Z-batch, one section per feature (Z18) ──────────────────────
  // Z18 (D-Z18): every Z prompt in order. A feature whose data lives inside an
  // earlier section's fixture (the Y11 discounts, the Y13 workbook ledger, the
  // X1 workspace, the Z2 images) is checked there and named here; the rest is
  // checked here. Expected values are written out by hand, never read from
  // prisma/seed.ts or prisma/seed-data/*.
  console.log("\n12. The Z-batch — one section per feature (hand-written expectations)");
  const zDowntown = await prisma.center.findUnique({ where: { slug: Y_DOWNTOWN }, select: { id: true } });

  console.log("  Z1 — production builds and error logging");
  console.log("    INFO  nothing seeded (a build and logging fix)");

  console.log("  Z2 — every stored image in Cloudinary, private");
  console.log("    INFO  checked in section 11 (only when storage and uploads are on, and never on a local database)");

  // ── Z3 (D-Z03) ────────────────────────────────────────────────────────────
  console.log("  Z3 — conflicts always warn");
  {
    const notWarn = await prisma.centerSettings.count({ where: { ...seedCenterWhere, scheduleConflictPolicy: { not: "WARN" } } });
    check("Every seeded branch's conflict policy is WARN (the Warn / Block control is gone)", notWarn === 0, `${notWarn} not WARN`);
  }

  // ── Z4 (D-Z04) ────────────────────────────────────────────────────────────
  console.log("  Z4 — expected only while enrolled (the late joiner, and the rule over the whole seed world)");
  {
    // Hand-written: Downtown's English · Grade 6 has one student who joined
    // 14 days into the 35-day history (prisma/seed-data/plan.ts is the seed's side).
    const classRow = await prisma.classGroup.findFirst({
      where: { center: { slug: Y_DOWNTOWN }, subject: { nameEn: "English" }, grade: { nameEn: "Grade 6" } },
      select: { id: true },
    });
    const enrolments = classRow
      ? await prisma.enrollment.findMany({ where: { classGroupId: classRow.id, status: "ACTIVE" }, orderBy: { activeSince: "asc" } })
      : [];
    const earliest = enrolments[0]?.activeSince.getTime() ?? 0;
    // Enrolments some later fixture made through a real writer start at seed time (now); the joiner's is weeks back.
    const weekAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;
    const late = enrolments.filter((row) => row.activeSince.getTime() > earliest && row.activeSince.getTime() < weekAgo);
    const joiner = late[0];
    const closed = classRow && joiner
      ? await prisma.session.findMany({
          where: { classGroupId: classRow.id, closedAt: { not: null }, status: "COMPLETED" },
          select: { id: true, date: true, startTime: true, timezone: true },
        })
      : [];
    const startOf = (session: (typeof closed)[number]) => sessionStartsAt(session, session.timezone ?? "Africa/Cairo");
    const before = joiner ? closed.filter((session) => startOf(session).getTime() < joiner.activeSince.getTime()) : [];
    const after = joiner ? closed.filter((session) => startOf(session).getTime() >= joiner.activeSince.getTime()) : [];
    const rowsBefore = joiner
      ? await prisma.sessionAttendee.count({ where: { studentProfileId: joiner.studentProfileId, sessionId: { in: before.map((s) => s.id) } } })
      : -1;
    const rowsAfter = joiner
      ? await prisma.sessionAttendee.count({ where: { studentProfileId: joiner.studentProfileId, sessionId: { in: after.map((s) => s.id) } } })
      : -1;
    const joinedDay = joiner ? Math.round((joiner.activeSince.getTime() - (Date.now() - 35 * 24 * 60 * 60 * 1000)) / (24 * 60 * 60 * 1000)) : -1;
    check(
      "Downtown English · Grade 6: exactly one student joined 14 days into the history (activeSince after the class's first closed sessions)",
      late.length === 1 && before.length > 0 && after.length > 0 && Math.abs(joinedDay - 14) <= 1,
      JSON.stringify({ late: late.length, before: before.length, after: after.length, joinedDay }),
    );
    check(
      "…no roster row (no Absent, no check-in) on the sessions before they joined; one on every closed session after",
      rowsBefore === 0 && rowsAfter === after.length,
      JSON.stringify({ rowsBefore, rowsAfter, after: after.length }),
    );
    // The rule itself, everywhere in the seed world: no enrolled student is
    // marked Absent at a class session that started before their enrolment's
    // period did (a drop-in is never an enrolled row).
    const absentBeforeJoining = await count(`SELECT COUNT(*)::int AS n FROM "SessionAttendee" a
      JOIN "Session" s ON s."id" = a."sessionId"
      JOIN "Enrollment" e ON e."studentProfileId" = a."studentProfileId" AND e."classGroupId" = s."classGroupId"
      WHERE ${seedCenter("a")} AND a."attendanceStatus" = 'ABSENT' AND NOT a."isDropIn" AND e."status" = 'ACTIVE'
        AND e."activeSince" > (((s."date"::date + s."startTime"::time) AT TIME ZONE COALESCE(s."timezone", 'Africa/Cairo')) AT TIME ZONE 'UTC')`);
    check("No seeded Absent row for a student at a session that started before they enrolled", absentBeforeJoining === 0, `${absentBeforeJoining} rows`);
  }

  // ── Z5 (D-Z05) ────────────────────────────────────────────────────────────
  console.log("  Z5 — split by percent; the Discounts page; the receipt");
  console.log("    INFO  the percent-split payment (\"Exam prep (percent split)\", PERCENT 25, parts 7.50 / 22.50) is checked in section 10, Y11");
  {
    // Hand-written: Downtown's six discounted payments (section 10, Y11) total
    // EGP 125 — the branch bore 62.50 (15 + 10 + 15 + 15 + 7.50), the teacher
    // 62.50 (20 + 20 + 22.50) — all Mr. Yasser's. The Discounts page reads
    // them through the same readers.
    const range = { from: null, to: null };
    const totals = zDowntown ? await discountTotals(prisma, zDowntown.id, range) : null;
    check(
      "Downtown's Discounts page (all time): 6 discounted payments, EGP 125 — branch 62.50, teachers 62.50",
      totals !== null && totals.count === 6 && totals.total === 12_500 && totals.centerPart === 6_250 && totals.teacherPart === 6_250,
      JSON.stringify(totals),
    );
    const byTeacher = zDowntown ? await discountsByTeacher(prisma, zDowntown.id, range) : [];
    check(
      "…By teacher: one teacher bore all six, and the section adds up to the totals",
      byTeacher.length === 1 && byTeacher[0].count === 6 && byTeacher[0].total === 12_500 && byTeacher[0].teacherPart === 6_250,
      JSON.stringify(byTeacher),
    );
    const byStaff = zDowntown ? await discountsByStaff(prisma, zDowntown.id, range) : [];
    check(
      "…By who gave them adds up to the totals",
      byStaff.reduce((sum, row) => sum + row.total, 0) === 12_500 && byStaff.reduce((sum, row) => sum + row.count, 0) === 6,
      JSON.stringify(byStaff),
    );
  }

  console.log("  Z6 / Z7 — workbooks: stock, who can buy, settle and delete; access codes");
  console.log("    INFO  checked in section 10, Y13/Y14/Z6/Z7 (the class-only and sold-out workbooks, the codes product and its check-in sale)");

  console.log("  Z8 — workbooks and codes in a premium teacher's workspace");
  console.log("    INFO  checked in section 9 (Premium Physics: the revision booklet and the codes product, at a 0 cut)");

  // ── Z9 (D-Z09) ────────────────────────────────────────────────────────────
  console.log("  Z9 — the teacher's Sessions page");
  {
    const mona = await yUser("teacher.downtown");
    const where = { teacherId: mona?.id ?? "", center: { slug: Y_DOWNTOWN } };
    const [upcoming, past] = await Promise.all([
      prisma.session.count({ where: { ...where, date: { gte: yToday }, status: { in: ["SCHEDULED", "LIVE"] } } }),
      prisma.session.count({ where: { ...where, closedAt: { not: null } } }),
    ]);
    check("teacher.downtown has upcoming and past (closed) sessions at Downtown — both lists of Sessions show rows", upcoming > 0 && past > 0, JSON.stringify({ upcoming, past }));
  }

  // ── Z10 (D-Z10) ───────────────────────────────────────────────────────────
  console.log("  Z10 — the audit trail: filters and retention");
  {
    const actions = (await prisma.auditLog.findMany({ where: seedCenterWhere, distinct: ["action"], select: { action: true } })).map((row) => row.action);
    const unclassified = actions.filter((action) => !isClassifiedAuditAction(action));
    check(
      "Every audit action the seed wrote is on the retention list (lib/audit-retention.ts)",
      actions.length > 0 && unclassified.length === 0,
      unclassified.join(", "),
    );
  }

  // ── Z11 (D-Z11) ───────────────────────────────────────────────────────────
  console.log("  Z11 — every limit changed from the console");
  {
    const overrides = await prisma.platformLimit.findMany({ select: { key: true } });
    if (overrides.length === 0) console.log("  PASS  No limit is changed: every limit is at its default (the seed sets none)");
    else {
      warnings += 1;
      console.log(`  WARN  ${overrides.length} limit(s) changed from the console (${overrides.map((row) => row.key).join(", ")}) — the seed sets none; Reset them on /admin/limits before the gates`);
    }
  }

  // ── Z12 / Z13: moved here from section 10 by Z18 ─────────────────────────
  // ── Z12 (D-Z12) ───────────────────────────────────────────────────────────
  console.log("  Z12 — every seeded person has a name in English and in Arabic");
  {
    const LATIN = /^[\p{Script=Latin}\p{M}\s'’-]+$/u;
    const ARABIC = /^[\p{Script=Arabic}\p{M}\s]+$/u;
    const users = await prisma.user.findMany({
      where: { email: { endsWith: `@${SEED_EMAIL_DOMAIN}` } },
      select: { email: true, firstName: true, lastName: true, firstNameAr: true, lastNameAr: true },
    });
    const badUsers = users.filter(
      (row) => !LATIN.test(`${row.firstName} ${row.lastName}`) || !ARABIC.test(`${row.firstNameAr ?? ""} ${row.lastNameAr ?? ""}`) || !row.firstNameAr || !row.lastNameAr,
    );
    check(
      "Every account on the seed domain has an English (Latin) and an Arabic name",
      users.length > 0 && badUsers.length === 0,
      `${badUsers.length} of ${users.length} lack one, e.g. ${badUsers[0]?.email ?? ""}`,
    );
    const seedCenters = { center: { kind: "BRANCH" as const, slug: { in: centers.map((center) => center.slug) } } };
    const localsMissing =
      (await prisma.studentProfile.count({ where: { ...seedCenters, firstName: { not: null }, OR: [{ firstNameAr: null }, { lastNameAr: null }] } })) +
      (await prisma.membership.count({ where: { ...seedCenters, firstName: { not: null }, OR: [{ firstNameAr: null }, { lastNameAr: null }] } }));
    check("Every branch record (student and staff) carries both names", localsMissing === 0, `${localsMissing} records lack the Arabic name`);
    const parentsMissing = await prisma.studentProfile.count({
      where: { ...seedCenters, parentFirstName: { not: null }, OR: [{ parentFirstNameAr: null }, { parentLastNameAr: null }] },
    });
    check("Every seeded parent contact name is in both languages", parentsMissing === 0, `${parentsMissing} lack the Arabic parent name`);
    const workspaceMissing = await prisma.studentProfile.count({
      where: {
        center: { kind: "PERSONAL", organization: { owner: { email: { endsWith: `@${SEED_EMAIL_DOMAIN}` } } } },
        user: { email: null },
        OR: [{ firstNameAr: null }, { lastNameAr: null }],
      },
    });
    check("Every workspace student the seed typed has both names", workspaceMissing === 0, `${workspaceMissing} lack the Arabic name`);
  }

  // ── Z13 (D-Z13) ───────────────────────────────────────────────────────────
  console.log("  Z13 — a student and a teacher a branch registered, for a sign-up to be linked to by phone");
  {
    // Hand-written (Z18): docs/dev-accounts.md prints the same two phones.
    const student = { branch: "Downtown", first: "Salma", last: "Fathy", phone: "01000001301" };
    const teacher = { branch: "Nasr City", first: "Sherif", last: "Hamdy", phone: "01000001302" };
    const studentCenter = centers.find((row) => row.slug === Y_DOWNTOWN);
    const teacherCenter = centers.find((row) => row.slug === Y_NASR_CITY);
    const profile = studentCenter
      ? await prisma.studentProfile.findFirst({
          where: { centerId: studentCenter.id, phone: normalizePhone(student.phone) ?? "" },
          select: { firstName: true, user: { select: { authId: true, email: true, phone: true } }, _count: { select: { enrollments: { where: { status: "ACTIVE" } } } } },
        })
      : null;
    check(
      `${student.branch}: ${student.first} ${student.last} is a branch student with phone ${student.phone} and a class`,
      profile !== null && profile.firstName === student.first && profile._count.enrollments >= 1,
    );
    // Before anyone signs up: no login and no email (a tester's sign-up links it — then both are set).
    check(
      `${student.first} ${student.last}: unlinked (no login, no email), or linked by a sign-up with that phone`,
      profile !== null && (profile.user.authId === null ? profile.user.email === null : profile.user.phone === normalizePhone(student.phone)),
    );
    const membership = teacherCenter
      ? await prisma.membership.findFirst({
          where: { centerId: teacherCenter.id, role: "TEACHER", phone: normalizePhone(teacher.phone) ?? "" },
          select: { firstName: true, user: { select: { authId: true, email: true, phone: true } } },
        })
      : null;
    check(
      `${teacher.branch}: ${teacher.first} ${teacher.last} is a branch teacher with phone ${teacher.phone}`,
      membership !== null && membership.firstName === teacher.first,
    );
    check(
      `${teacher.first} ${teacher.last}: unlinked (no login, no email), or linked by a sign-up with that phone`,
      membership !== null && (membership.user.authId === null ? membership.user.email === null : membership.user.phone === normalizePhone(teacher.phone)),
    );
    check(
      "No account claim waits anywhere (Z13: claims are gone)",
      (await prisma.accountClaim.count({ where: { status: "PENDING" } })) === 0,
    );
  }

  for (const id of ["Z14 — What is KayEdu? (a static page)", "Z15 — pages that did not fit", "Z16 — motion, the UX laws and phones", "Z17 — the page sweep"]) {
    console.log(`  ${id}`);
    console.log("    INFO  nothing seeded (no data)");
  }

  await verifyDemoCenter({ prisma, check, mail });

  console.log(
    failures === 0
      ? `\nAll seed checks passed.${warnings > 0 ? ` (${warnings} warning(s))` : ""}`
      : `\n${failures} seed check(s) FAILED.`,
  );
  if (failures > 0) process.exitCode = 1;
}

// ── 9. Premium, assistants and workspaces (X1) ─────────────────────────────
//
// Hand-written expectations, independent of the seed's code (prisma/seed-data/
// w-world.ts): who is premium, each new account's experiences and nav, the
// assistant grants, the workspace's counts and money, the assessments, and the
// two dev-only codes. Audit timestamps are deliberately NOT ordered here: the
// backdated writers (teacher.expired, the closed exams) write audit rows at
// the real time.

/** FULL's grants and the custom check-in assistant's, written out by hand (lib/assistant-catalog.ts is the code). */
const EXPECTED_FULL_GRANTS = ["assessments.review", "assessments.manage", "classes.view", "requests.manage", "checkin.workspace", "payments.workspace", "analytics.view"];
const EXPECTED_CHECKIN_GRANTS = ["checkin.workspace", "payments.workspace"];

type VerifyUser = { id: string; email: string | null; authId: string | null; premiumFrom: Date | null; premiumUntil: Date | null };

async function verifyWWorld(input: {
  byEmail: Map<string | null, VerifyUser>;
  centers: { id: string; kind: string; slug: string }[];
  allCenters: { id: string; kind: string; name: string }[];
  localDatabase: boolean;
}) {
  console.log("\n9. Premium, assistants and workspaces (X1)");
  const now = new Date();
  const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const get = (local: string) => input.byEmail.get(mail(local));
  const premium = get("teacher.premium");
  const expired = get("teacher.expired");
  const full = get("assistant.premium");
  const checkinAssistant = get("assistant.checkin");
  const wsStudent = get("student.workspace");
  const invited = get("student.invited");
  const multi = get("multi.experience");
  const studentNew = get("student.new");
  const youssef = get("student.downtown");
  if (!premium || !expired || !full || !checkinAssistant || !wsStudent || !invited || !multi || !studentNew || !youssef) {
    check("The seven X1 accounts exist", false, "run npm run db:seed");
    return;
  }
  const kindsOf = async (userId: string) => (await loadExperiences(prisma, userId)).map((entry) => entry.kind).sort();
  const loginOnly = (user: VerifyUser, name: string, run: () => Promise<void>) =>
    input.localDatabase && !user.authId ? (console.log(`  SKIP  ${name} — needs a login (local database)`), Promise.resolve()) : run();

  // Premium: only teacher.premium and teacher.expired are ever premium in the seed.
  check("teacher.premium is premium now", isPremium(premium, now), String(premium.premiumUntil));
  check(
    "teacher.expired's premium has lapsed (premiumUntil in the past)",
    expired.premiumUntil !== null && expired.premiumUntil.getTime() < now.getTime(),
    String(expired.premiumUntil),
  );
  const otherPremium = seedAccounts()
    // SEED, OLD -> NEW (whole-platform count): the two premium teachers of the center for showing.
    .filter((account) => ![mail("teacher.demo"), mail("teacher.private")].includes(account.email))
    .filter((account) => account.email !== premium.email && account.email !== expired.email)
    .filter((account) => input.byEmail.get(account.email)?.premiumUntil);
  check(
    "No other seed account is premium — teacher.downtown (the e2e premium target), teacher.shared and the rest never are",
    otherPremium.length === 0,
    otherPremium.map((account) => account.email).join(", "),
  );

  // PERSONAL centres stay out of sections 1, 3, 4 and 7.
  const workspaces = input.allCenters.filter((center) => center.kind === "PERSONAL");
  check("The seed world of sections 1, 3, 4 and 7 holds no PERSONAL centre", input.centers.every((center) => center.kind === "BRANCH"));
  const premiumWs = await prisma.center.findMany({ where: ownedWorkspaceWhere(premium.id), select: { id: true, name: true, archivedAt: true } });
  const expiredWs = await prisma.center.findMany({ where: ownedWorkspaceWhere(expired.id), select: { id: true, name: true } });
  check(
    `teacher.premium owns exactly one live workspace, "${PREMIUM_WORKSPACE.name}"`,
    premiumWs.length === 1 && premiumWs[0].name === PREMIUM_WORKSPACE.name && premiumWs[0].archivedAt === null,
    premiumWs.map((row) => row.name).join(", "),
  );
  check(`teacher.expired owns exactly one workspace, "${EXPIRED_WORKSPACE.name}"`, expiredWs.length === 1 && expiredWs[0].name === EXPIRED_WORKSPACE.name);
  check("Both seeded workspaces are PERSONAL centres", [...premiumWs, ...expiredWs].every((row) => workspaces.some((center) => center.id === row.id)));
  const downtownTeacher = get("teacher.downtown");
  if (downtownTeacher) {
    check(
      "teacher.downtown (the free teacher) has no workspace and no assistant",
      (await prisma.center.count({ where: ownedWorkspaceWhere(downtownTeacher.id) })) === 0 &&
        (await prisma.teacherAssistant.count({ where: { teacherUserId: downtownTeacher.id, revokedAt: null } })) === 0,
    );
  }

  // Experiences and nav.
  const premiumRelations = (await resolveCenterRelations(prisma, premium.id)).filter((relation) => relation.roles.includes("TEACHER"));
  check("teacher.premium resolves one teacher relation, at Downtown", premiumRelations.length === 1 && premiumRelations[0].center.slug === "center-60-downtown");
  for (const relation of premiumRelations) {
    const grants = await loadPermissionGrants(prisma, relation.center.id, "TEACHER");
    const labels = navForExperience("teacher", "TEACHER", grants).map((item) => item.labelKey);
    check("teacher.premium @ Downtown: the teacher nav (premium does not change it)", same(labels, EXPECTED_TEACHER_NAV), `got [${labels.join(", ")}]`);
  }
  check("teacher.premium has one experience: Teacher", same(await kindsOf(premium.id), ["teacher"]));
  check("teacher.expired has no branch, one experience (Teacher, workspace only)", (await resolveCenterRelations(prisma, expired.id)).length === 0 && same(await kindsOf(expired.id), ["teacher"]));
  check(
    "The workspace-only teacher nav is the hand-written list",
    same(TEACHER_WORKSPACE_ONLY_NAV.map((item) => item.labelKey), EXPECTED_WORKSPACE_ONLY_TEACHER_NAV),
  );
  check("multi.experience holds three kinds of experience: Teacher, Student, Parent", same(await kindsOf(multi.id), ["parent", "student", "teacher"]), (await kindsOf(multi.id)).join(", "));
  const multiLink = await prisma.familyLink.findUnique({ where: { parentUserId_studentUserId: { parentUserId: multi.id, studentUserId: studentNew.id } } });
  check(
    "multi.experience → student.new: the fixture link's exact shape (ACTIVE, STUDENT_INVITE, no invitation, never revoked)",
    multiLink !== null && multiLink.status === "ACTIVE" && multiLink.source === "STUDENT_INVITE" && multiLink.invitationId === null && multiLink.revokedAt === null,
  );
  check(
    "multi.experience: a TEACHER membership and a student profile at Downtown",
    (await prisma.membership.count({ where: { userId: multi.id, role: "TEACHER", active: true, center: { slug: "center-60-downtown" } } })) === 1 &&
      (await prisma.studentProfile.count({ where: { userId: multi.id, active: true, center: { slug: "center-60-downtown" } } })) === 1,
  );
  // Assistants: links, grants, effective experiences, nav and the three-way intersection.
  const grantsOf = async (teacherUserId: string, assistantUserId: string) => {
    const link = await prisma.teacherAssistant.findFirst({ where: { teacherUserId, assistantUserId, revokedAt: null }, include: { grants: true } });
    return link ? sortPermissions(link.grants.map((grant) => grant.permission)) : null;
  };
  const fullGrants = await grantsOf(premium.id, full.id);
  const checkinGrants = await grantsOf(premium.id, checkinAssistant.id);
  await loginOnly(full, "assistant links", async () => {
    check("assistant.premium → teacher.premium: the FULL grants", fullGrants !== null && same(fullGrants, EXPECTED_FULL_GRANTS), fullGrants?.join(", ") ?? "no link");
    check(
      "assistant.checkin → teacher.premium: exactly check-in + payments, read as Custom",
      checkinGrants !== null && same(checkinGrants, EXPECTED_CHECKIN_GRANTS) && detectPreset(checkinGrants) === "CUSTOM",
      checkinGrants?.join(", ") ?? "no link",
    );
    check("teacher.expired keeps one live assistant link (inert while lapsed)", (await prisma.teacherAssistant.count({ where: { teacherUserId: expired.id, revokedAt: null } })) === 1);
    const fullExperiences = await loadExperiences(prisma, full.id);
    check(
      "assistant.premium has one experience: teacher.premium's assistant (the lapsed teacher's never shows)",
      fullExperiences.length === 1 && fullExperiences[0].kind === "assistant" && fullExperiences[0].teacherUserId === premium.id,
      fullExperiences.map((entry) => `${entry.kind}:${entry.teacherUserId ?? ""}`).join(", "),
    );
    check("assistant.checkin has one experience: an assistant", same(await kindsOf(checkinAssistant.id), ["assistant"]));
    for (const [label, assistant, expected] of [
      ["FULL", full, EXPECTED_ASSISTANT_NAV.FULL],
      ["custom check-in", checkinAssistant, EXPECTED_ASSISTANT_NAV.CHECKIN],
    ] as const) {
      const acting = await resolveAssistantActing(prisma, { assistantUserId: assistant.id, teacherUserId: premium.id, now });
      const labels = acting ? assistantNavItems(premium.id, acting).map((item) => item.labelKey) : [];
      check(`The ${label} assistant's nav is the hand-written list`, acting !== null && same(labels, [...expected]), `got [${labels.join(", ")}]`);
      if (acting && label === "custom check-in") {
        const everywhere = [...acting.branches.map((branch) => branch.centerId), ...acting.workspaces.map((ws) => ws.centerId)];
        check("The custom assistant cannot see Earnings anywhere (no analytics.view)", everywhere.every((centerId) => !assistantCan(acting, "analytics.view", centerId)));
        check(
          "The custom assistant does nothing at the branch, and checks in and takes payments in the workspace",
          acting.branches.every((branch) => ASSISTANT_PERMISSIONS.every((key) => !assistantCan(acting, key, branch.centerId))) &&
            acting.workspaces.every((ws) => assistantCan(acting, "checkin.workspace", ws.centerId) && assistantCan(acting, "payments.workspace", ws.centerId)),
        );
      }
      if (acting && label === "FULL") {
        check(
          "The FULL assistant sees Earnings and works at Downtown and in the workspace",
          acting.branches.some((branch) => assistantCan(acting, "analytics.view", branch.centerId)) &&
            acting.workspaces.some((ws) => assistantCan(acting, "checkin.workspace", ws.centerId)),
        );
      }
    }
  });

  // The workspace: counts, money, Earnings.
  const ws = premiumWs[0];
  if (ws) {
    const classes = await prisma.classGroup.findMany({ where: { centerId: ws.id }, select: { id: true, price: true, centerShareType: true, centerShareValue: true } });
    check(
      "The workspace has 2 classes, both PERCENTAGE 0, at different prices",
      classes.length === 2 && classes.every((row) => row.centerShareType === "PERCENTAGE" && row.centerShareValue === 0) && classes[0].price !== classes[1].price,
    );
    const profiles = await prisma.studentProfile.count({ where: { centerId: ws.id, active: true } });
    const enrolments = await prisma.enrollment.count({ where: { centerId: ws.id, status: "ACTIVE" } });
    check("The workspace has 9 students, each enrolled in one class", profiles === 9 && enrolments === 9, `${profiles} profiles, ${enrolments} enrolments`);
    const methods = await prisma.centerPaymentMethod.findMany({ where: { centerId: ws.id }, select: { id: true, name: true } });
    check("The workspace has its one hidden Cash method", methods.length === 1 && methods[0].name === "Cash");
    const pastClosed = await prisma.session.count({ where: { centerId: ws.id, date: { lt: today }, closedAt: { not: null } } });
    check("The workspace's last 45 days hold at least 10 closed sessions", pastClosed >= 10, `${pastClosed}`);
    const payments = await prisma.payment.findMany({ where: { centerId: ws.id }, select: { id: true, amount: true, centerShareSnapshot: true, teacherShareSnapshot: true, voided: true, refunded: true, paymentMethodId: true } });
    check("Every workspace payment: centre share 0, teacher share = amount, the Cash method", payments.length > 0 && payments.every((p) => p.centerShareSnapshot === 0 && p.teacherShareSnapshot === p.amount && p.paymentMethodId === methods[0]?.id));
    check(
      "The workspace has exactly one voided and one refunded payment",
      payments.filter((p) => p.voided).length === 1 && payments.filter((p) => p.refunded).length === 1,
      `${payments.filter((p) => p.voided).length} voided, ${payments.filter((p) => p.refunded).length} refunded`,
    );
    check("No workspace payment is claimed by a settlement (D-W24, D-W40)", (await prisma.settlementClaim.count({ where: { paymentId: { in: payments.map((p) => p.id) } } })) === 0);
    const gross = payments.filter((p) => !p.voided).reduce((sum, p) => sum + p.teacherShareSnapshot, 0);
    const refundRows = await prisma.$queryRaw<{ t: bigint | null }[]>`
      SELECT SUM(r."teacherShareReversed") AS t FROM "Refund" r JOIN "Payment" p ON p."id" = r."paymentId" WHERE p."centerId" = ${ws.id}`;
    const refunds = Number(refundRows[0]?.t ?? 0);
    const sources = (await ownedWorkspaceSources(prisma, premium.id, 0, now)).filter((source) => source.centerId === ws.id);
    const zone = "Africa/Cairo";
    const to = todayInTimezone(zone, now);
    const earnings = sources[0]
      ? await sourceEarnings(prisma, sources[0], premium.id, { period: "custom", from: dateKey(addDays(to, -90)), to: dateKey(to), invalid: false }, now)
      : null;
    check(
      `Workspace Earnings = payments − refunds: ${gross} − ${refunds} = ${gross - refunds}`,
      earnings !== null && earnings.teacherShare === gross && earnings.refunds === refunds && earnings.net === gross - refunds,
      earnings ? `Earnings read ${earnings.teacherShare} − ${earnings.refunds} = ${earnings.net}` : "no source",
    );
    // Z8 (D-Z08): the teacher's own workbook and codes product. Hand-written
    // (Z18) — the seed's side is prisma/seed-data/plan.ts Z8_WORKSPACE_PRODUCTS.
    {
      const plan = {
        workbook: { title: "Physics S3 revision booklet", copies: 20 },
        codes: { title: "Physics online sessions (access codes)", quantity: 5 },
      };
      const products = await prisma.workbook.findMany({ where: { centerId: ws.id, deletedAt: null } });
      const book = products.find((row) => row.title === plan.workbook.title);
      const codesProduct = products.find((row) => row.title === plan.codes.title);
      check(
        "Z8: Premium Physics keeps its own workbook and codes product, the owner as teacher, PERCENTAGE 0",
        products.length === 2 && book !== undefined && codesProduct !== undefined && book.kind === "WORKBOOK" && codesProduct.kind === "CODE" &&
          products.every((row) => row.teacherId === premium.id && row.centerShareType === "PERCENTAGE" && row.centerShareValue === 0),
        products.map((row) => row.title).join(", "),
      );
      if (book && codesProduct) {
        const figures = await workbookFigures(prisma, ws.id, [book.id, codesProduct.id]);
        const bookSales = await prisma.workbookSale.findMany({ where: { centerId: ws.id, workbookId: book.id, voided: false } });
        const atCheckIn = bookSales.filter((sale) => sale.sessionAttendeeId !== null);
        check(
          `Z8: the workbook — ${plan.workbook.copies} received, 2 sold (one at a check-in with that roster row's payment), ${plan.workbook.copies - 2} on hand`,
          figures.get(book.id)?.received === plan.workbook.copies && bookSales.length === 2 && figures.get(book.id)?.onHand === plan.workbook.copies - 2 &&
            atCheckIn.length === 1 &&
            (await prisma.payment.count({ where: { sessionAttendeeId: atCheckIn[0]?.sessionAttendeeId ?? "", voided: false } })) === 1,
        );
        check(
          `Z8 / AA8: the code-card product — ${plan.codes.quantity} cards received at creation, 1 sold, ${plan.codes.quantity - 1} on hand, no code text`,
          figures.get(codesProduct.id)?.received === plan.codes.quantity && figures.get(codesProduct.id)?.sold === 1 &&
            figures.get(codesProduct.id)?.onHand === plan.codes.quantity - 1 &&
            (await prisma.workbookCode.count({ where: { workbookId: codesProduct.id } })) === 0,
        );
        const allSales = await prisma.workbookSale.findMany({ where: { centerId: ws.id } });
        check(
          "Z8: every workspace sale keeps 100% — centre share 0, in Cash; no teacher payment in the workspace",
          allSales.length === 3 && allSales.every((sale) => sale.centerShareSnapshot === 0 && sale.teacherShareSnapshot === sale.amount && sale.paymentMethodId === methods[0]?.id) &&
            (await prisma.workbookTeacherPayment.count({ where: { centerId: ws.id } })) === 0,
        );
      }
    }
    const live = await prisma.session.findFirst({ where: { centerId: ws.id, date: to, isManual: true }, include: { _count: { select: { attendees: true } } } });
    console.log(live ? `  INFO  today's live workspace session ${live.startTime}–${live.endTime}: ${live._count.attendees} checked in, ${live.closedAt ? "ended" : "open"}` : "  INFO  no live workspace session today (the seed skips it before 00:40 Cairo)");

    // Workspace assessments (W9).
    const wsAssessments = await prisma.assessment.findMany({ where: { centerId: ws.id }, include: { _count: { select: { attempts: { where: { submittedAt: { not: null } } } } } } });
    const byTitle = (title: string) => wsAssessments.find((row) => row.title === title);
    const kinematics = byTitle("Kinematics quiz");
    const forces = byTitle("Forces test");
    check("Workspace: an exam open now", kinematics?.status === "PUBLISHED" && kinematics.windowStart !== null && kinematics.windowEnd !== null && kinematics.windowStart <= now && kinematics.windowEnd > now);
    check("Workspace: a closed exam with answers and score revealed", forces?.status === "PUBLISHED" && forces.windowEnd !== null && forces.windowEnd < now && forces.showCorrectAnswers && forces.showScore);
    check("Workspace: a published homework and one draft", byTitle("Homework: motion graphs")?.status === "PUBLISHED" && byTitle("Energy exam (draft)")?.status === "DRAFT");

    // Students: the accepted link, the pending invitation, the unused share code.
    await loginOnly(wsStudent, "student.workspace's link", async () => {
      check("student.workspace holds a linked profile in the workspace, and is a student", (await prisma.studentProfile.count({ where: { centerId: ws.id, userId: wsStudent.id, active: true } })) === 1 && same(await kindsOf(wsStudent.id), ["student"]));
      const forcesAttempt = forces ? await prisma.assessmentAttempt.count({ where: { assessmentId: forces.id, studentProfile: { userId: wsStudent.id }, submittedAt: { not: null } } }) : 0;
      check("student.workspace submitted the closed workspace exam", forcesAttempt === 1);
    });
    await loginOnly(invited, "student.invited's invitation", async () => {
      check(
        "student.invited has one PENDING invitation from the workspace and no profile there",
        (await prisma.workspaceInvitation.count({ where: { centerId: ws.id, targetUserId: invited.id, status: "PENDING" } })) === 1 &&
          (await prisma.studentProfile.count({ where: { centerId: ws.id, userId: invited.id } })) === 0,
      );
    });
  }

  // teacher.premium's Downtown class: FIXED, upcoming only, no money.
  const downtownClass = await prisma.classGroup.findFirst({
    where: { teacherId: premium.id, center: { slug: "center-60-downtown" } },
    select: { id: true, price: true, centerShareType: true, centerShareValue: true, _count: { select: { enrollments: { where: { status: "ACTIVE" } } } } },
  });
  check("teacher.premium's Downtown class: FIXED 30 EGP of 150 EGP", downtownClass?.centerShareType === "FIXED" && downtownClass.centerShareValue === 3_000 && downtownClass.price === 15_000);
  if (downtownClass) {
    check("…11 enrolled, student.downtown among them", downtownClass._count.enrollments === 11 && (await prisma.enrollment.count({ where: { classGroupId: downtownClass.id, studentProfile: { userId: youssef.id }, status: "ACTIVE" } })) === 1, `${downtownClass._count.enrollments}`);
    check(
      "…no history and no money: no past session, no roster row, no payment",
      (await prisma.session.count({ where: { classGroupId: downtownClass.id, date: { lt: today } } })) === 0 &&
        (await prisma.sessionAttendee.count({ where: { session: { classGroupId: downtownClass.id } } })) === 0 &&
        (await prisma.payment.count({ where: { session: { classGroupId: downtownClass.id } } })) === 0,
    );
    const branchAssessments = await prisma.assessment.findMany({ where: { classGroupId: downtownClass.id }, select: { id: true, title: true, status: true, type: true, windowStart: true, windowEnd: true, showScore: true, showCorrectAnswers: true, scoreMode: true } });
    const t = (title: string) => branchAssessments.find((row) => row.title === title);
    const electricity = t("Electricity quiz");
    const waves = t("Waves exam");
    const optics = t("Optics exam");
    check("Downtown: an exam open now and a published homework", electricity?.status === "PUBLISHED" && electricity.windowEnd !== null && electricity.windowEnd > now && t("Homework: circuits")?.status === "PUBLISHED");
    check("Downtown: a closed exam with answers and score revealed", waves?.status === "PUBLISHED" && waves.windowEnd !== null && waves.windowEnd < now && waves.showCorrectAnswers && waves.showScore);
    check("Downtown: a closed exam still hidden (no score, no answers)", optics?.status === "PUBLISHED" && optics.windowEnd !== null && optics.windowEnd < now && !optics.showCorrectAnswers && !optics.showScore);
    const youssefAttempts = await prisma.assessmentAttempt.count({ where: { assessmentId: { in: [waves?.id ?? "", optics?.id ?? ""] }, studentProfile: { userId: youssef.id }, submittedAt: { not: null } } });
    check("student.downtown submitted both closed Downtown exams", youssefAttempts === 2);
    // AA11 (T46): the essay exam — 2 multiple-choice questions (2 points each) and an essay (5), shown in points.
    const essayExam = t("Circuits essay exam");
    const essayAttempts = essayExam
      ? await prisma.assessmentAttempt.findMany({
          where: { assessmentId: essayExam.id },
          select: { gradingStatus: true, score: true, autoScore: true, maxScore: true, studentProfile: { select: { userId: true } } },
        })
      : [];
    const youssefEssay = essayAttempts.find((attempt) => attempt.studentProfile.userId === youssef.id);
    check(
      "AA11: Downtown's essay exam (points) — student.downtown's essay marked 3 / 5, score 7 / 9; another waiting for a mark",
      essayExam?.scoreMode === "POINTS" &&
        youssefEssay?.gradingStatus === "GRADED" &&
        youssefEssay.autoScore === 4 &&
        youssefEssay.score === 7 &&
        youssefEssay.maxScore === 9 &&
        essayAttempts.some((attempt) => attempt.gradingStatus === "PENDING" && attempt.score === null),
    );
    check(
      "AA11: student.downtown was told the essay exam is marked (ASSESSMENT_GRADED, {assessmentId})",
      essayExam !== undefined &&
        (await prisma.notification.count({ where: { userId: youssef.id, kind: "ASSESSMENT_GRADED", dedupeKey: `assessment:${essayExam.id}:graded` } })) === 1,
    );
    check("student.downtown's bell has notices (published assessments)", (await prisma.notification.count({ where: { userId: youssef.id } })) > 0);
  }
  console.log("  INFO  teacher.premium's bell: no notification kind is addressed to a teacher (W1, D-W12), so it stays empty by design");

  // The two dev-only codes: waiting, unexpired, stored as a sha256 only.
  const invite = await prisma.assistantInvite.findUnique({ where: { codeHash: hashAssistantCode(DEV_W_CODES.assistantInvite) } });
  check(
    `The dev assistant invite ${DEV_W_CODES.assistantInvite.slice(0, 4)}-${DEV_W_CODES.assistantInvite.slice(4, 8)}-${DEV_W_CODES.assistantInvite.slice(8)} is teacher.premium's, waiting and unexpired (re-run db:seed to renew)`,
    invite !== null && invite.teacherUserId === premium.id && invite.usedAt === null && invite.revokedAt === null && invite.expiresAt > now,
    invite ? `used=${Boolean(invite.usedAt)} revoked=${Boolean(invite.revokedAt)} expires=${invite.expiresAt.toISOString()}` : "missing",
  );
  const shareCode = await prisma.workspaceShareCode.findUnique({ where: { codeHash: hashAssistantCode(DEV_W_CODES.shareCode) } });
  check(
    `The dev share code ${DEV_W_CODES.shareCode.slice(0, 4)}-${DEV_W_CODES.shareCode.slice(4, 8)}-${DEV_W_CODES.shareCode.slice(8)} is the workspace's, waiting and unexpired (re-run db:seed to renew)`,
    shareCode !== null && shareCode.centerId === ws?.id && shareCode.usedAt === null && shareCode.revokedAt === null && shareCode.expiresAt > now,
    shareCode ? `used=${Boolean(shareCode.usedAt)} revoked=${Boolean(shareCode.revokedAt)} expires=${shareCode.expiresAt.toISOString()}` : "missing",
  );
  const plainCodes = await prisma.$queryRaw<{ n: number }[]>`
    SELECT ((SELECT COUNT(*) FROM "AssistantInvite" WHERE "codeHash" !~ '^[0-9a-f]{64}$') + (SELECT COUNT(*) FROM "WorkspaceShareCode" WHERE "codeHash" !~ '^[0-9a-f]{64}$'))::int AS n`;
  check("Every assistant invite and share code is stored as a sha256 only", (plainCodes[0]?.n ?? 1) === 0);
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
