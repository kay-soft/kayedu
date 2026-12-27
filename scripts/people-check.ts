/**
 * People check — the M3 acceptance gate, revised for center-local contacts
 * and system-assigned student codes:
 * "a student can be registered once and connected to the center; a printable
 *  QR ID card generates; a teacher can block-list a student; a duplicate
 *  phone/email — global OR another center's local record — triggers the
 *  match workflow instead of a duplicate person; each center keeps its own
 *  contact record, editable independently; student codes are claimed
 *  race-free with no duplicates and no gaps."
 *
 * Run with:  npm run check:people
 *
 * `check:isolation` proves the scoping primitives; `check:config` proves the
 * configuration surface. This one covers the paths M3 added — teachers,
 * students, blocks, identity matching and Storage — using the same
 * predicates, schemas and renderers the Server Actions use, so a cross-center
 * leak on a *new* path is caught rather than assumed.
 *
 * It needs a reachable database and cleans up after itself.
 */
import { gatePrisma } from "./lib/gate-db.ts";
import { deleteAuditRows } from "./lib/audit-maintenance.ts";
import { createHash, randomInt, randomUUID } from "node:crypto";
import { resolveAppIdentity } from "../lib/auth/identity-link.ts";
import { answerThatsMe, openPhoneQuestions } from "../lib/db/phone-questions.ts";
import { readdirSync, statSync, existsSync } from "node:fs";
import { join, relative } from "node:path";
import { type BlockScope, type Prisma, type Role } from "@prisma/client";
import {
  MissingCenterScopeError,
  scopedData,
  scopedFindById,
  scopedWhere,
} from "../lib/db/tenant-scope.ts";
import { loadExperiences, resolveLastExperience } from "../lib/auth/experiences.ts";
import { clearStaleDefaultExperience, resolveDefaultExperience } from "../lib/auth/default-experience.ts";
import { displayName, localDisplayName, localPersonName, otherLanguageName } from "../lib/person-name.ts";
import { nameScriptError } from "../lib/validation/person-name.ts";
import { matchesPersonOption } from "../lib/picker-search.ts";
import { studentSearchWhere, teacherSearchWhere } from "../lib/search.ts";
import {
  createPerson,
  describeMatch,
  isLinkableMatch,
  resolveContact,
  seedLocalName,
  type LookupContext,
} from "../lib/db/identity.ts";
import { formatPhone, normalizePhone, phoneTelHref, phoneWhatsAppNumber } from "../lib/phone.ts";
import { checkRateLimit } from "../lib/rate-limit.ts";
import { claimStudentCode } from "../lib/db/students.ts";
import { createTeacherMembership } from "../lib/db/teacher-membership.ts";
import { classCoverKeyOf, setClassCoverKey, setTeacherPhotoKey, teacherPhotoKeyById } from "../lib/db/media.ts";
import { forbiddenAuditKey } from "../lib/db/audit-row.ts";
import { confirmGradePromotion, promotionPreview, undoGradePromotion } from "../lib/db/promotion.ts";
import {
  parseListStatus,
  studentListFilterWhere,
  teacherListFilterWhere,
  teacherTaughtWhere,
} from "../lib/db/people-filters.ts";
import { PROMOTION_UNDO_DAYS, isWithinUndoWindow } from "../lib/promotion.ts";
import {
  StoragePathError,
  assertPathInCenter,
  centerObjectPath,
  classCoverPath,
  classImageSrc,
  isPathInCenter,
  pickClassImage,
  teacherPhotoPath,
  teacherPhotoSrc,
  photoExtensionFor,
  studentIdCardPath,
} from "../lib/storage-paths.ts";
import {
  CARD_HEIGHT,
  CARD_WIDTH,
  parseStudentQrPayload,
  renderIdCardSvg,
  resolveCardLayout,
  studentQrPayload,
} from "../lib/id-card.ts";
import {
  blockCreateSchema,
  gradePromotionSchema,
  studentCreateSchema,
  teacherCreateSchema,
} from "../lib/validation/people.ts";
import { readSource } from "./lib/source.ts";
import { noStudentPhotoCases, peopleImportCases } from "./lib/aa9-cases.ts";
import { personSearchCases, personSearchPureCases } from "./lib/aa14-search-cases.ts";
import { staffConsentCases } from "./lib/go1-cases.ts";
import { addedTogetherCases, importStudyCases, newStudentCases } from "./lib/bug3-cases.ts";

const prisma = await gatePrisma();

/** W5 (D-W34): every centre, organization and user the experience block creates. */
const EXP_PREFIX = "people-check-exp-";

// Typed so a spread into a Prisma `where` keeps the enum, not `string`.
const TEACHER_ROLE: Role = "TEACHER";
const TEACHER_SCOPE: BlockScope = "TEACHER";

const SLUG_A = "people-check-a";
const SLUG_B = "people-check-b";
const SLUG_C = "people-check-c";
const SHARED_EMAIL = "people-check-shared@kayedu.test";
// The stored form (U4: E.164) — what the database holds and every assertion expects.
const SHARED_PHONE = "+201012345678";
const TEACHER_EMAIL = "people-check-teacher@kayedu.test";
const LOCAL_ONLY_EMAIL = "people-check-local-only@kayedu.test";
const LOCAL_EMAIL = "people-check-local@kayedu.test";
const RACE_EMAIL_PREFIX = "people-check-race";
const CONTACT_PHONE_EMAIL = "people-check-contact-phone@kayedu.test";
/** Z13: the logins that sign up against this gate's students. */
const Z13_EMAIL_PREFIX = "people-check-z13-";
const z13AuthIds = new Set<string>();
const CONTACT_PHONE = "+201544443322";

let failures = 0;

function check(name: string, passed: boolean, detail = "") {
  if (passed) {
    console.log(`  PASS  ${name}`);
  } else {
    failures += 1;
    console.error(`  FAIL  ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

/**
 * M18's single-normalizer assertion: `lib/phone.ts` is the ONLY file allowed
 * to define phone-normalization logic anywhere in the tree. This is an
 * import-graph/grep-level check (CLAUDE.md rule 10), not a behavioral one —
 * a second regex that happens to produce the same output today would still
 * be a second answer to "is this the same person" the moment one of the two
 * drifts, and a behavioral test alone would never catch that.
 */
function checkSingleNormalizer(): void {
  const root = join(process.cwd());
  const scanDirs = ["lib", "app", "components", "scripts", "prisma"];
  const skipDirs = new Set(["node_modules", ".next", ".git"]);
  const files: string[] = [];

  function walk(dir: string): void {
    for (const entry of readdirSync(dir)) {
      const full = join(dir, entry);
      if (skipDirs.has(entry)) continue;
      const stat = statSync(full);
      if (stat.isDirectory()) walk(full);
      else if (/\.(ts|tsx)$/.test(entry)) files.push(full);
    }
  }

  for (const dir of scanDirs) {
    const full = join(root, dir);
    if (existsSync(full)) walk(full);
  }

  const phoneTs = join(root, "lib", "phone.ts");
  // This gate script itself quotes these very patterns as string literals
  // (to define them) — exclude it from the scan, or it would flag itself.
  const selfPath = join(root, "scripts", "people-check.ts");
  const normalizerDefinitionPattern = /function\s+normalizePhone\s*\(/;
  // The shape of an inline reimplementation even without that exact name —
  // stripping to digits then hand-rolling an Egyptian-mobile prefix check.
  const inlineReimplementationPattern = /01\[0125\]|replace\(\/\[\^\\d\]/;

  const offenders: string[] = [];
  for (const file of files) {
    if (file === phoneTs || file === selfPath) continue;
    const contents = readSource(file);
    if (normalizerDefinitionPattern.test(contents)) {
      offenders.push(`${relative(root, file)} (defines normalizePhone)`);
    }
    if (inlineReimplementationPattern.test(contents)) {
      offenders.push(`${relative(root, file)} (inline phone regex)`);
    }
  }

  check(
    "lib/phone.ts is the only file that defines phone-normalization logic",
    offenders.length === 0,
    offenders.join(", "),
  );

  // Every other file that imports `normalizePhone` must import it from
  // lib/phone.ts (directly or via a relative path resolving there) — never
  // from a second module that merely re-exports a redefinition.
  const importPattern = /normalizePhone.*from\s+["']([^"']+)["']/;
  const badImports: string[] = [];
  for (const file of files) {
    const contents = readSource(file);
    const match = contents.match(importPattern);
    if (!match) continue;
    const specifier = match[1];
    const resolvesToPhoneTs =
      specifier.endsWith("/phone") ||
      specifier.endsWith("/phone.ts") ||
      specifier === "./phone" ||
      specifier === "./phone.ts" ||
      specifier === "../phone" ||
      specifier === "../phone.ts";
    if (!resolvesToPhoneTs) {
      badImports.push(`${relative(root, file)} imports normalizePhone from "${specifier}"`);
    }
  }

  check(
    "Every normalizePhone import resolves to lib/phone.ts",
    badImports.length === 0,
    badImports.join(", "),
  );
}

/** The body of `export async function <name>(` up to the next top-level export (as in check:security). */
function exportedBody(path: string, name: string): string {
  const source = readSource(path);
  const start = source.search(new RegExp(`export (async )?function ${name}\\(`));
  if (start < 0) throw new Error(`${name} not found in ${path}`);
  const next = source.indexOf("\nexport ", start + 10);
  return source.slice(start, next < 0 ? undefined : next);
}

/**
 * M18's receptionist-phone-lookup shape assertion (spec §5.1): "reuses M3's
 * duplicate-match panel — not a raw phone-to-record endpoint... minimum
 * fields returned... rate-limited." Two static/grep checks plus one
 * behavioral one against the real rate limiter — no database needed for any
 * of them.
 */
async function checkPhoneLookupShape(): Promise<void> {
  const root = join(process.cwd());
  const files = [
    join(root, "app", "[locale]", "(center)", "students", "actions.ts"),
    join(root, "app", "[locale]", "(center)", "teachers", "actions.ts"),
  ];

  for (const file of files) {
    // G2 (OD-14): the whole action, not a fixed 800-character window — the call
    // sat at character 790 and any added line moved it out of the window.
    const body = exportedBody(file, "lookupPersonByPhoneAction");
    // SEC-11 (SEC-2a): the limit moved inside `resolveContact` itself, so it
    // covers every path that can reveal a match, not just this one.
    check(
      `${relative(root, file)}'s lookupPersonByPhoneAction resolves through the rate-limited resolveContact`,
      /resolveContact\(/.test(body) && /rateLimited/.test(body),
    );
    check(
      `${relative(root, file)}'s lookupPersonByPhoneAction reuses describeMatch (never a raw record fetch)`,
      /describeMatch\(/.test(body) &&
        !/\.findMany\(/.test(body) &&
        !/prisma\.user\.findUnique/.test(body),
    );
  }

  const peopleValidation = readSource(
    join(root, "lib", "validation", "people.ts"));
  check(
    "PhoneLookupResult's found case is a MatchCandidate — minimum fields, same shape the match panel already renders",
    /found";\s*match:\s*MatchCandidate/.test(
      peopleValidation.replace(/\s+/g, " "),
    ),
  );

  // The rate limiter itself, exercised directly (lib/rate-limit.ts) — a
  // fresh key allows exactly `limit` calls in the window, then refuses.
  // Fixture timing (SYS): the window is fixed and epoch-aligned, so 25 remote
  // calls (~7 s) started late in a minute could straddle two windows and be
  // allowed 20 + n. Start with at least 15 s of the window left.
  const msLeft = 60_000 - (Date.now() % 60_000);
  if (msLeft < 15_000) await new Promise((resolve) => setTimeout(resolve, msLeft + 50));
  const key = `people-check-${Date.now()}`;
  let allowed = 0;
  for (let i = 0; i < 25; i += 1) {
    if (await checkRateLimit(key, 20, 60_000)) allowed += 1;
  }
  check(
    "The rate limiter allows exactly the configured limit, then refuses",
    allowed === 20 && !(await checkRateLimit(key, 20, 60_000)),
  );
}

/** Parses like a Server Action does, and shouts if the fixture is wrong. */
function parse<T>(
  schema: { safeParse: (input: unknown) => { success: boolean; data?: T; error?: unknown } },
  input: Record<string, string>,
  label: string,
): T {
  const result = schema.safeParse(input);
  if (!result.success || result.data === undefined) {
    throw new Error(`${label} failed validation: ${JSON.stringify(result.error)}`);
  }
  return result.data;
}

/** Centres this run created — their `resolveContact` rate-limit buckets go with them. */
const createdCenterIds = new Set<string>();

async function cleanup() {
  if (createdCenterIds.size > 0) {
    await prisma.rateLimitBucket.deleteMany({
      where: { key: { in: [...createdCenterIds].map((id) => `identityLookupPerCenter:${id}`) } },
    });
  }
  // F4: promotion batches write audit rows (append-only) naming these centres.
  const fixtureCenters = await prisma.center.findMany({ where: { slug: { in: [SLUG_A, SLUG_B, SLUG_C] } }, select: { id: true } });
  if (fixtureCenters.length > 0) {
    await deleteAuditRows(prisma, { centerId: { in: fixtureCenters.map((center) => center.id) } });
  }
  await prisma.center.deleteMany({
    where: { slug: { in: [SLUG_A, SLUG_B, SLUG_C] } },
  });
  await prisma.user.deleteMany({
    where: {
      OR: [
        { email: { startsWith: "people-check-f4-" } },
        { email: { startsWith: "people-check-u4-" } },
        { email: { startsWith: "people-check-y7-" } },
        { email: { in: [SHARED_EMAIL, TEACHER_EMAIL, LOCAL_ONLY_EMAIL, LOCAL_EMAIL, CONTACT_PHONE_EMAIL] } },
        { phone: SHARED_PHONE },
        { email: { startsWith: RACE_EMAIL_PREFIX } },
        // Z13: the sign-up linked to a branch's student keeps this email.
        { email: { startsWith: Z13_EMAIL_PREFIX } },
      ],
    },
  });
  if (z13AuthIds.size > 0) {
    await prisma.rateLimitBucket.deleteMany({
      where: { key: { in: [...z13AuthIds].map((id) => `identityLookupPerUser:signup-link:${id}`) } },
    });
  }
  // Global catalog rows (M13) don't cascade away with the centers above.
  await prisma.catalogGrade.deleteMany({ where: { nameEn: { startsWith: "People-Check" } } });
  // Y7: the promotion fixtures' education systems, and the list-filter subjects.
  await prisma.catalogSubject.deleteMany({ where: { nameEn: { startsWith: "People-Check" } } });
  await prisma.catalogEducationSystem.deleteMany({ where: { nameEn: { startsWith: "People-Check" } } });
  // W5: the experience fixtures.
  await prisma.user.deleteMany({ where: { email: { startsWith: EXP_PREFIX } } });
  await prisma.center.deleteMany({ where: { slug: { startsWith: EXP_PREFIX } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: EXP_PREFIX } } });
}

/**
 * W5 (D-W34) — `listExperiences` against real rows, through the real resolvers:
 * every combination of experience, and what removes one. The cookie's own rules
 * and the who-may-read-it scan are `check:account`'s W5 block (no database).
 */
async function checkExperiences(): Promise<void> {
  console.log("\nW5 — the experience list (real rows)");

  const organization = (name: string) => prisma.organization.create({ data: { name: `${EXP_PREFIX}${name}` } });
  const branch = (slug: string, organizationId: string) =>
    prisma.center.create({ data: { slug: `${EXP_PREFIX}${slug}`, name: `${EXP_PREFIX}${slug}`, themeColor: "#2563eb", organizationId } });
  const person = (name: string, data: { isPlatformAdmin?: boolean } = {}) =>
    prisma.user.create({ data: { firstName: "Exp", lastName: name, email: `${EXP_PREFIX}${name}@kayedu.test`, ...data } });
  const member = (userId: string, centerId: string, role: Role, active = true) => prisma.membership.create({ data: { userId, centerId, role, active } });
  const profile = (userId: string, centerId: string, code: string) => prisma.studentProfile.create({ data: { userId, centerId, studentCode: code } });
  const keys = async (userId: string) => (await loadExperiences(prisma, userId)).map((entry) => entry.key);

  const orgOne = await organization("one");
  const orgTwo = await organization("two");
  const one = await branch("one", orgOne.id);
  const oneB = await branch("one-b", orgOne.id);
  const two = await branch("two", orgTwo.id);

  // A teacher who is also a student and a parent.
  const child = await person("child");
  const multi = await person("multi");
  await member(multi.id, one.id, "TEACHER");
  await profile(multi.id, two.id, "EXP-1");
  await prisma.familyLink.create({ data: { parentUserId: multi.id, studentUserId: child.id, status: "ACTIVE", source: "STUDENT_INVITE" } });
  check(
    "A teacher who is also a student and a parent lists all three, and no staff branch",
    (await keys(multi.id)).join() === "student,teacher,parent",
    (await keys(multi.id)).join(),
  );
  const multiEntries = await loadExperiences(prisma, multi.id);
  check(
    "Each lists its real landing route, with no query",
    multiEntries.map((entry) => entry.href).join() === "/student/schedule,/teacher/dashboard,/parent",
  );

  // An organization-level Owner: Whole Management and each branch.
  const owner = await person("owner");
  await member(owner.id, one.id, "OWNER");
  check(
    "An Owner of a two-branch organization lists Whole Management and both branches",
    (await keys(owner.id)).join() === `org:${orgOne.id},staff:${one.id},staff:${oneB.id}`,
    (await keys(owner.id)).join(),
  );
  const ownerEntries = await loadExperiences(prisma, owner.id);
  check(
    "Whole Management lands on Analytics and selects no branch; a branch lands on the dashboard and names it",
    ownerEntries[0].href === "/analytics" && ownerEntries[0].centerId === undefined && ownerEntries[0].branchCount === 2 &&
      ownerEntries[1].href === "/dashboard" && ownerEntries[1].centerId === one.id,
  );
  check(
    "They group under the organization's name, with the role and branch as the label",
    ownerEntries.every((entry) => entry.group.kind === "organization" && entry.group.name === orgOne.name) &&
      ownerEntries[1].label.roles.join() === "OWNER" && ownerEntries[1].label.place === one.name,
  );
  const soloOwner = await person("solo-owner");
  await member(soloOwner.id, two.id, "OWNER");
  check("An Owner of a one-branch organization has no Whole Management", (await keys(soloOwner.id)).join() === `staff:${two.id}`);

  // Staff at two branches: real memberships, and an Owner's branch grant.
  const reception = await person("reception");
  await member(reception.id, one.id, "RECEPTIONIST");
  await member(reception.id, oneB.id, "RECEPTIONIST");
  check("A receptionist at two branches lists both, and no Whole Management", (await keys(reception.id)).join() === `staff:${one.id},staff:${oneB.id}`);
  const granted = await person("granted");
  const grantedMembership = await member(granted.id, one.id, "MANAGER");
  await prisma.membershipBranchGrant.create({ data: { membershipId: grantedMembership.id, centerId: oneB.id, grantedBy: owner.id } });
  check("A manager with a branch grant lists both branches", (await keys(granted.id)).join() === `staff:${one.id},staff:${oneB.id}`);

  // One branch as staff, another as a student: the branch names the role held there.
  const mixed = await person("mixed");
  await member(mixed.id, one.id, "ACCOUNTANT");
  await profile(mixed.id, oneB.id, "EXP-2");
  check("Staff here and a student there list the student portal and that one staff branch", (await keys(mixed.id)).join() === `student,staff:${one.id}`);

  // Parents: an ACTIVE link only.
  const verified = await person("parent-verified");
  await prisma.familyLink.create({ data: { parentUserId: verified.id, studentUserId: child.id, status: "ACTIVE", source: "CENTER_CODE" } });
  check("A verified parent lists the parent portal alone, with no child at any branch yet", (await keys(verified.id)).join() === "parent");
  const revoked = await person("parent-revoked");
  await prisma.familyLink.create({ data: { parentUserId: revoked.id, studentUserId: child.id, status: "REVOKED", source: "STUDENT_INVITE", revokedAt: new Date() } });
  check("A revoked link lists nothing", (await keys(revoked.id)).length === 0);
  const declared = await person("parent-declared");
  await prisma.familyInvitation.create({
    data: { studentUserId: child.id, codeHash: createHash("sha256").update(declared.id).digest("hex"), codeHint: "XX", source: "STUDENT_INVITE", createdBy: child.id, status: "PENDING", declaredParentPhone: "+201099999999" },
  });
  await prisma.studentProfile.create({ data: { userId: child.id, centerId: two.id, studentCode: "EXP-3", parentFirstName: "Exp", parentLastName: "Declared", parentPhone: "+201099999999" } });
  check("An unverified parent (only declared, or holding a pending code) lists nothing", (await keys(declared.id)).length === 0);

  // No centre, and the platform console.
  const nobody = await person("nobody");
  check("A person with no centre lists nothing", (await keys(nobody.id)).length === 0);
  const admin = await person("admin", { isPlatformAdmin: true });
  check("A platform admin lists the console alone", (await keys(admin.id)).join() === "admin");
  await member(admin.id, two.id, "TEACHER");
  check("A platform admin who also teaches lists both", (await keys(admin.id)).join() === "teacher,admin");

  // Suspended, archived and deleted branches drop out, exactly as the hub does.
  const lifecycleOrg = await organization("lifecycle");
  const live = await branch("live", lifecycleOrg.id);
  const suspended = await branch("suspended", lifecycleOrg.id);
  const archived = await branch("archived", lifecycleOrg.id);
  const deleted = await branch("deleted", lifecycleOrg.id);
  const lifecycleOwner = await person("lifecycle-owner");
  await member(lifecycleOwner.id, live.id, "OWNER");
  const whole = `org:${lifecycleOrg.id}`;
  check("Before: Whole Management and all four branches", (await keys(lifecycleOwner.id)).length === 5 && (await keys(lifecycleOwner.id)).includes(whole));
  const beforeCookie = (await loadExperiences(prisma, lifecycleOwner.id)).find((entry) => entry.centerId === suspended.id)!;
  const remembered = JSON.stringify({ key: beforeCookie.key, centerId: beforeCookie.centerId });
  check("A remembered branch resolves while it is held", resolveLastExperience(remembered, await loadExperiences(prisma, lifecycleOwner.id)).entry?.key === beforeCookie.key);
  await prisma.center.update({ where: { id: suspended.id }, data: { lifecycleState: "SUSPENDED" } });
  await prisma.center.update({ where: { id: archived.id }, data: { lifecycleState: "ARCHIVED" } });
  await prisma.center.update({ where: { id: deleted.id }, data: { deletedAt: new Date(), restorableUntil: new Date(Date.now() + 86_400_000) } });
  const afterKeys = await keys(lifecycleOwner.id);
  check(
    "Suspended, archived and deleted branches are gone, and Whole Management with them when one branch is left",
    afterKeys.join() === `staff:${live.id}`,
    afterKeys.join(),
  );
  const afterSuspension = resolveLastExperience(remembered, await loadExperiences(prisma, lifecycleOwner.id));
  check("Branch suspended: a stale cookie is ignored and marked for clearing", afterSuspension.entry === null && afterSuspension.stale === true);

  const studentAtSuspended = await person("student-suspended");
  await profile(studentAtSuspended.id, suspended.id, "EXP-4");
  const teacherAtDeleted = await person("teacher-deleted");
  await member(teacherAtDeleted.id, deleted.id, "TEACHER");
  check(
    "A student at a suspended branch and a teacher at a deleted one list nothing",
    (await keys(studentAtSuspended.id)).length === 0 && (await keys(teacherAtDeleted.id)).length === 0,
  );

  // Losing access: the very next read, no sign-in in between.
  const leaver = await person("leaver");
  const leaverMembership = await member(leaver.id, one.id, "RECEPTIONIST");
  await member(leaver.id, two.id, "RECEPTIONIST");
  const leaverCookie = JSON.stringify({ key: `staff:${one.id}`, centerId: one.id });
  check("A membership held is listed and its cookie resolves", resolveLastExperience(leaverCookie, await loadExperiences(prisma, leaver.id)).entry !== null);
  await prisma.membership.update({ where: { id: leaverMembership.id }, data: { active: false } });
  const afterRemoval = await loadExperiences(prisma, leaver.id);
  check("Membership removed: the entry is gone on the next read", afterRemoval.map((entry) => entry.key).join() === `staff:${two.id}`);
  check("Membership removed: a stale cookie is ignored and marked for clearing", resolveLastExperience(leaverCookie, afterRemoval).stale === true);
  const inactive = await person("inactive");
  await member(inactive.id, one.id, "TEACHER", false);
  check("An inactive membership never lists", (await keys(inactive.id)).length === 0);

  // One person's cookie is nothing to another.
  const ownerList = await loadExperiences(prisma, owner.id);
  const foreign = JSON.stringify({ key: `staff:${two.id}`, centerId: two.id });
  check("A cookie naming a branch this person does not hold is stale, never a selection", resolveLastExperience(foreign, ownerList).entry === null && resolveLastExperience(foreign, ownerList).stale === true);
  const forgedOrg = JSON.stringify({ key: `org:${orgTwo.id}` });
  check("A cookie naming an organization this person does not own is stale", resolveLastExperience(forgedOrg, ownerList).entry === null);
  check(
    "The list reads the person's rows only: another Owner's list holds none of these branches",
    (await keys(soloOwner.id)).every((key) => !ownerList.some((entry) => entry.key === key)),
  );

  // Y3 (D-Y03): the default view — a switcher key on the person's own row. It
  // only ever picks an entry of the current list; a key that no longer
  // resolves is ignored and cleared, and today's landing rules decide.
  const defaulted = await person("default-view");
  const defaultedMembership = await member(defaulted.id, one.id, "RECEPTIONIST");
  await member(defaulted.id, two.id, "RECEPTIONIST");
  const defaultKey = `staff:${one.id}`;
  await prisma.user.update({ where: { id: defaulted.id }, data: { defaultExperienceKey: defaultKey } });
  const heldList = await loadExperiences(prisma, defaulted.id);
  check("A default view that resolves picks its own entry and branch", resolveDefaultExperience(defaultKey, heldList)?.centerId === one.id);
  check(
    "A default naming an experience this person does not hold resolves to nothing",
    resolveDefaultExperience(`org:${orgTwo.id}`, heldList) === null && resolveDefaultExperience("admin", heldList) === null && resolveDefaultExperience(null, heldList) === null,
  );
  await prisma.membership.update({ where: { id: defaultedMembership.id }, data: { active: false } });
  const lostList = await loadExperiences(prisma, defaulted.id);
  check("Access lost: the stale default is ignored (no entry)", resolveDefaultExperience(defaultKey, lostList) === null);
  const clearedStale = await clearStaleDefaultExperience(prisma, defaulted.id, defaultKey);
  check(
    "Access lost: the stale default is cleared from the person's row",
    clearedStale && (await prisma.user.findUniqueOrThrow({ where: { id: defaulted.id } })).defaultExperienceKey === null,
  );
  await prisma.user.update({ where: { id: defaulted.id }, data: { defaultExperienceKey: `staff:${two.id}` } });
  check(
    "Clearing a stale key never clears a default set again meanwhile",
    !(await clearStaleDefaultExperience(prisma, defaulted.id, defaultKey)) &&
      (await prisma.user.findUniqueOrThrow({ where: { id: defaulted.id } })).defaultExperienceKey === `staff:${two.id}`,
  );
  const signIn = readSource("app/[locale]/(auth)/actions.ts");
  check(
    "Sign-in lands in the default only through the current list, and clears a stale one",
    /resolveDefaultExperience\(user\.defaultExperienceKey, await listExperiences\(user\.id\)\)/.test(signIn) &&
      /clearStaleDefaultExperience\(prisma, user\.id, user\.defaultExperienceKey\)/.test(signIn),
  );
  check(
    "Setting a default looks the key up in the current list first",
    /listExperiences\(user\.id\)\)\.find\(\(item\) => item\.key === choice\.key\)[\s\S]*defaultExperienceKey: entry\.key/.test(signIn),
  );
}

/**
 * F4 — bulk grade promotion is previewable, partial and undoable, and moves
 * only this branch's grade on file. Runs the REAL `lib/db/promotion.ts`.
 */
/**
 * Y7 (D-Y07) — the Students and Teachers list filters stay inside one branch.
 * Runs the REAL `lib/db/people-filters.ts` fragments through the same
 * `scopedWhere(centerId, …)` the scoped helpers use.
 */
async function checkListFilters(centerA: { id: string }, centerB: { id: string }): Promise<void> {
  console.log("\nY7 — list filters (status, grade on file, taught at this branch)");

  check(
    "Status defaults to Active; Inactive and All parse; anything else is Active",
    parseListStatus(undefined) === "active" && parseListStatus("inactive") === "inactive" && parseListStatus("all") === "all" &&
      parseListStatus("ACTIVE") === "active" && parseListStatus("x") === "active",
  );

  const g1 = await prisma.catalogGrade.create({ data: { nameAr: "People-Check Y7 G1", nameEn: "People-Check Y7 G1" } });
  const g2 = await prisma.catalogGrade.create({ data: { nameAr: "People-Check Y7 G2", nameEn: "People-Check Y7 G2" } });
  const profile = async (centerId: string, n: number, gradeId: string, active: boolean) => {
    const user = await prisma.user.create({ data: { firstName: `Y7S${n}`, lastName: "Check", email: `people-check-y7-s${n}@kayedu.test` } });
    return prisma.studentProfile.create({ data: { userId: user.id, centerId, studentCode: `PCY7-${n}`, gradeId, active } });
  };
  const aActiveG1 = await profile(centerA.id, 1, g1.id, true);
  const aInactiveG1 = await profile(centerA.id, 2, g1.id, false);
  const aActiveG2 = await profile(centerA.id, 3, g2.id, true);
  const bActiveG1 = await profile(centerB.id, 4, g1.id, true);
  const fixtures = new Set([aActiveG1.id, aInactiveG1.id, aActiveG2.id, bActiveG1.id]);
  const studentsAt = async (centerId: string, where: Prisma.StudentProfileWhereInput) =>
    (await prisma.studentProfile.findMany({ where: scopedWhere(centerId, where), select: { id: true } }))
      .map((row) => row.id)
      .filter((id) => fixtures.has(id))
      .sort()
      .join();

  check(
    "Students: Active (the default) + a grade lists this branch's active students in that grade on file only",
    (await studentsAt(centerA.id, studentListFilterWhere({ status: "active", gradeId: g1.id }))) === aActiveG1.id,
  );
  check(
    "Students: Inactive and All follow the status column",
    (await studentsAt(centerA.id, studentListFilterWhere({ status: "inactive", gradeId: g1.id }))) === aInactiveG1.id &&
      (await studentsAt(centerA.id, studentListFilterWhere({ status: "all", gradeId: g1.id }))) === [aActiveG1.id, aInactiveG1.id].sort().join() &&
      (await studentsAt(centerA.id, studentListFilterWhere({ status: "active" }))) === [aActiveG1.id, aActiveG2.id].sort().join(),
  );
  check(
    "Students: another branch's student in the same grade never appears (branch-scoped)",
    !(await studentsAt(centerA.id, studentListFilterWhere({ status: "all", gradeId: g1.id }))).includes(bActiveG1.id) &&
      (await studentsAt(centerB.id, studentListFilterWhere({ status: "all", gradeId: g1.id }))) === bActiveG1.id,
  );

  // Teachers: T1 teaches S1 at A in a DEACTIVATED class, and S2 only at B.
  // T2 teaches S2 at A in a current class. T3 is an inactive teacher at A.
  const s1 = await prisma.catalogSubject.create({ data: { nameAr: "People-Check Y7 S1", nameEn: "People-Check Y7 S1" } });
  const s2 = await prisma.catalogSubject.create({ data: { nameAr: "People-Check Y7 S2", nameEn: "People-Check Y7 S2" } });
  const person = (n: number) =>
    prisma.user.create({ data: { firstName: `Y7T${n}`, lastName: "Check", email: `people-check-y7-t${n}@kayedu.test` } });
  const t1 = await person(1);
  const t2 = await person(2);
  const t3 = await person(3);
  const m1 = await prisma.membership.create({ data: { userId: t1.id, centerId: centerA.id, role: "TEACHER" } });
  await prisma.membership.create({ data: { userId: t1.id, centerId: centerB.id, role: "TEACHER" } });
  const m2 = await prisma.membership.create({ data: { userId: t2.id, centerId: centerA.id, role: "TEACHER" } });
  const m3 = await prisma.membership.create({ data: { userId: t3.id, centerId: centerA.id, role: "TEACHER", active: false } });
  const today = new Date("2026-11-30T00:00:00Z");
  const classAt = (centerId: string, teacherId: string, subjectId: string, gradeId: string, active: boolean, endDate: string) =>
    prisma.classGroup.create({
      data: { centerId, teacherId, subjectId, gradeId, active, startDate: new Date("2026-09-01"), endDate: new Date(endDate) },
    });
  await classAt(centerA.id, t1.id, s1.id, g1.id, false, "2027-01-31");
  await classAt(centerB.id, t1.id, s2.id, g2.id, true, "2027-01-31");
  await classAt(centerA.id, t2.id, s2.id, g2.id, true, "2027-01-31");
  await classAt(centerA.id, t3.id, s1.id, g1.id, true, "2026-10-31"); // ended
  const teacherFixtures = new Set([m1.id, m2.id, m3.id]);
  const TEACHER_Y7: Role = "TEACHER";
  const teachersAt = async (filter: Parameters<typeof teacherListFilterWhere>[1]) =>
    (
      await prisma.membership.findMany({
        where: scopedWhere(centerA.id, { ...teacherListFilterWhere(centerA.id, filter), role: TEACHER_Y7 }),
        select: { id: true },
      })
    )
      .map((row) => row.id)
      .filter((id) => teacherFixtures.has(id))
      .sort()
      .join();

  check(
    "Teachers: Subject = taught here EVER (a deactivated class counts)",
    (await teachersAt({ status: "active", subjectId: s1.id, today })) === m1.id,
  );
  check(
    "Teachers: a subject the same teacher teaches only at ANOTHER branch never matches here (M12 leak rule)",
    (await teachersAt({ status: "active", subjectId: s2.id, today })) === m2.id,
  );
  check(
    "Teachers: Grade works the same way, branch-scoped",
    (await teachersAt({ status: "active", gradeId: g2.id, today })) === m2.id &&
      (await teachersAt({ status: "all", gradeId: g1.id, today })) === [m1.id, m3.id].sort().join(),
  );
  check(
    "Teachers: Current only keeps active, not-yet-ended classes (deactivated and ended ones drop out)",
    (await teachersAt({ status: "active", subjectId: s1.id, currentOnly: true, today })) === "" &&
      (await teachersAt({ status: "all", currentOnly: true, today })) === m2.id,
  );
  check(
    "Teachers: Status — Active by default, Inactive, All",
    (await teachersAt({ status: "active", today })) === [m1.id, m2.id].sort().join() &&
      (await teachersAt({ status: "inactive", today })) === m3.id &&
      (await teachersAt({ status: "all", today })) === [m1.id, m2.id, m3.id].sort().join(),
  );
  const fragment = teacherTaughtWhere(centerA.id, { subjectId: s1.id, today }) as
    | { user?: { taughtClasses?: { some?: { centerId?: string } } } }
    | undefined;
  check(
    "The taught-here condition names this centre on the class itself; no filter = no condition",
    fragment?.user?.taughtClasses?.some?.centerId === centerA.id && teacherTaughtWhere(centerA.id, { today }) === undefined,
  );
}

async function checkGradePromotion(
  centerA: { id: string },
  centerB: { id: string },
): Promise<void> {
  console.log("\nF4 — grade promotion (preview, partial, undo, isolation)");

  // Y7 (D-Y07), AA4 (D-AA4-1) — OLD -> NEW (listed): "nextGrade stays inside the
  // system" -> "the next of the one shared list". To is always From's next grade.
  // The list ends, after every real grade: From → To → Third → Other → FromU →
  // Unoffered (never picked by the branches) → FromR → Retired (switched off by
  // the platform, the last of all).
  const system = (tag: string) =>
    prisma.catalogEducationSystem.create({ data: { nameAr: `People-Check F4 ${tag}`, nameEn: `People-Check F4 ${tag}` } });
  let place = 80_000;
  const grade = (name: string, active = true) =>
    prisma.catalogGrade.create({ data: { nameAr: `People-Check F4 ${name}`, nameEn: `People-Check F4 ${name}`, sortOrder: (place += 1), active } });
  const sys1 = await system("System 1");
  const sys2 = await system("System 2");
  const gFrom = await grade("From");
  const gTo = await grade("To");
  const gThird = await grade("Third");
  const gOther = await grade("Other");
  const gFromU = await grade("FromU");
  const gUnoffered = await grade("Unoffered");
  const gFromR = await grade("FromR");
  const gRetired = await grade("Retired", false);
  for (const centerId of [centerA.id, centerB.id]) {
    for (const offered of [gFrom, gTo, gThird, gOther, gFromU, gFromR, gRetired]) {
      await prisma.centerCatalogSelection.create({ data: { centerId, kind: "GRADE", gradeId: offered.id } });
    }
  }

  const form = (n: number) => ({
    locale: "en",
    firstName: `FourStudent${"ABCDE"[n - 1]}`, // Z12: a Latin name is letters only
    lastName: "Check",
    email: `people-check-f4-s${n}@kayedu.test`,
    parentFirstName: "Parent",
    parentLastName: "Check",
    parentFirstNameAr: "ولي",
    parentLastNameAr: "أمر",
    parentPhone: "01166677788",
  });
  const s1 = await registerStudent(centerA.id, form(1));
  const s2 = await registerStudent(centerA.id, form(2));
  const s3 = await registerStudent(centerA.id, form(3));
  const s4 = await registerStudent(centerA.id, form(4));
  const sB = await registerStudent(centerB.id, form(5));
  await prisma.studentProfile.updateMany({ where: { id: { in: [s1.profileId, s2.profileId, s3.profileId, s4.profileId] } }, data: { gradeId: gFrom.id } });
  await prisma.studentProfile.update({ where: { id: s4.profileId }, data: { active: false } });
  await prisma.studentProfile.update({ where: { id: sB.profileId }, data: { gradeId: gFrom.id } });
  // s3's own account says a different grade; it must survive every promotion.
  await prisma.user.update({ where: { id: s3.userId }, data: { gradeId: gOther.id } });

  // An active enrolment in a class of the From grade — promotion must never touch it.
  const teacher = await prisma.user.create({
    data: { firstName: "F4", lastName: "Teacher", email: "people-check-f4-teacher@kayedu.test" },
  });
  const classGroup = await prisma.classGroup.create({
    data: {
      centerId: centerA.id,
      teacherId: teacher.id,
      gradeId: gFrom.id,
      startDate: new Date("2026-09-01"),
      endDate: new Date("2027-01-31"),
    },
  });
  await prisma.enrollment.create({ data: { centerId: centerA.id, studentProfileId: s1.profileId, classGroupId: classGroup.id } });
  const enrolmentsBefore = JSON.stringify(await prisma.enrollment.findMany({ where: { centerId: centerA.id }, orderBy: { id: "asc" } }));
  const classBefore = JSON.stringify(await prisma.classGroup.findUnique({ where: { id: classGroup.id } }));
  const gradeOf = async (profileId: string) =>
    (await prisma.studentProfile.findUniqueOrThrow({ where: { id: profileId } })).gradeId;
  const actor = teacher.id;

  // ── Preview ────────────────────────────────────────────────────────────
  const preview = await promotionPreview(prisma, centerA.id, gFrom.id);
  check(
    "The preview lists this branch's ACTIVE students in the From grade only (not the inactive one, not another branch's)",
    preview.map((row) => row.id).sort().join() === [s1.profileId, s2.profileId, s3.profileId].sort().join(),
  );
  check(
    "The preview shows a differing account grade and the active enrolments in the From grade",
    preview.find((row) => row.id === s3.profileId)?.accountGradeId === gOther.id &&
      preview.find((row) => row.id === s1.profileId)?.activeEnrollments === 1 &&
      preview.find((row) => row.id === s2.profileId)?.activeEnrollments === 0,
  );

  // AA4: grades are shared, so the page can preview one education system's students.
  await prisma.studentProfile.update({ where: { id: s1.profileId }, data: { educationSystemId: sys1.id } });
  await prisma.studentProfile.update({ where: { id: s2.profileId }, data: { educationSystemId: sys2.id } });
  const bySystem = async (educationSystemId: string | null) =>
    (await promotionPreview(prisma, centerA.id, gFrom.id, educationSystemId)).map((row) => row.id).sort().join();
  check(
    "AA4: the preview can be narrowed to one education system on file at this branch; with none chosen it is everyone",
    (await bySystem(sys1.id)) === s1.profileId && (await bySystem(sys2.id)) === s2.profileId &&
      (await bySystem(null)) === [s1.profileId, s2.profileId, s3.profileId].sort().join(),
  );
  check(
    "AA4: the Students list's System filter is the same record, and both filters narrow together",
    (
      await prisma.studentProfile.findMany({
        where: scopedWhere(centerA.id, studentListFilterWhere({ status: "active", gradeId: gFrom.id, educationSystemId: sys1.id })),
        select: { id: true },
      })
    )
      .map((row) => row.id)
      .join() === s1.profileId,
  );

  // ── Refusals before anything is written ─────────────────────────────────
  check("Promoting into the same grade is refused", (await confirmGradePromotion(prisma, { centerId: centerA.id, actorUserId: actor, fromGradeId: gFrom.id, toGradeId: gFrom.id, studentIds: [s1.profileId] })).ok === false);
  // Y7: To is From's next grade, never a free choice.
  const skipping = await confirmGradePromotion(prisma, { centerId: centerA.id, actorUserId: actor, fromGradeId: gFrom.id, toGradeId: gThird.id, studentIds: [s1.profileId] });
  check("A To grade two years ahead is refused (notNextGrade) — one year at a time", !skipping.ok && skipping.error === "notNextGrade");
  const sideways = await confirmGradePromotion(prisma, { centerId: centerA.id, actorUserId: actor, fromGradeId: gFrom.id, toGradeId: gOther.id, studentIds: [s1.profileId] });
  check("A To grade that is not the next one is refused (notNextGrade), however it is named", !sideways.ok && sideways.error === "notNextGrade");
  const backwards = await confirmGradePromotion(prisma, { centerId: centerA.id, actorUserId: actor, fromGradeId: gTo.id, toGradeId: gFrom.id, studentIds: [s1.profileId] });
  check("Promoting backwards is refused (notNextGrade)", !backwards.ok && backwards.error === "notNextGrade");
  const last = await confirmGradePromotion(prisma, { centerId: centerA.id, actorUserId: actor, fromGradeId: gRetired.id, toGradeId: gFrom.id, studentIds: [s1.profileId] });
  check("The last grade of the list has no promotion (noNextGrade)", !last.ok && last.error === "noNextGrade");
  const unoffered = await confirmGradePromotion(prisma, { centerId: centerA.id, actorUserId: actor, fromGradeId: gFromU.id, toGradeId: gUnoffered.id, studentIds: [s1.profileId] });
  check("A next grade this branch never picked is refused (notFound)", !unoffered.ok && unoffered.error === "notFound");
  const retired = await confirmGradePromotion(prisma, { centerId: centerA.id, actorUserId: actor, fromGradeId: gFromR.id, toGradeId: gRetired.id, studentIds: [s1.profileId] });
  check("A next grade the platform has deactivated is refused (notFound) — it is not skipped", !retired.ok && retired.error === "notFound");
  const none = await confirmGradePromotion(prisma, { centerId: centerA.id, actorUserId: actor, fromGradeId: gFrom.id, toGradeId: gTo.id, studentIds: [] });
  check("Confirming with nobody ticked is refused", !none.ok && none.error === "noStudentsToPromote");
  check("None of those refusals moved anyone", (await gradeOf(s1.profileId)) === gFrom.id);

  // ── Partial promotion ───────────────────────────────────────────────────
  // Ticked: s1, s3, the inactive s4 and ANOTHER BRANCH's student. s2 is unticked.
  const first = await confirmGradePromotion(prisma, {
    centerId: centerA.id,
    actorUserId: actor,
    fromGradeId: gFrom.id,
    toGradeId: gTo.id,
    studentIds: [s1.profileId, s3.profileId, s4.profileId, sB.profileId],
  });
  check("A partial promotion moves exactly the ticked, active, in-branch students", first.ok && first.count === 2 && first.skipped === 2, JSON.stringify(first));
  check(
    "Ticked students moved; the unticked and inactive ones did not",
    (await gradeOf(s1.profileId)) === gTo.id &&
      (await gradeOf(s3.profileId)) === gTo.id &&
      (await gradeOf(s2.profileId)) === gFrom.id &&
      (await gradeOf(s4.profileId)) === gFrom.id,
  );
  check("Another branch's student, ticked by id, did not move (cross-branch isolation)", (await gradeOf(sB.profileId)) === gFrom.id);
  const batch1 = first.ok ? await prisma.gradePromotionBatch.findUnique({ where: { id: first.batchId }, include: { items: true } }) : null;
  check(
    "One batch with one item per student actually moved, recording the previous grade",
    batch1 !== null && batch1.centerId === centerA.id && batch1.fromGradeId === gFrom.id && batch1.toGradeId === gTo.id &&
      batch1.items.length === 2 && batch1.items.every((item) => item.previousGradeId === gFrom.id) && batch1.undoneAt === null,
  );
  const promoteAudit = first.ok ? await prisma.auditLog.findMany({ where: { centerId: centerA.id, action: "student.grade.promote", entityId: first.batchId } }) : [];
  check(
    "Exactly one audit row student.grade.promote: batch id and counts, no names (D-20)",
    promoteAudit.length === 1 &&
      forbiddenAuditKey(promoteAudit[0].after) === null &&
      (promoteAudit[0].after as { count?: number } | null)?.count === 2,
  );
  check("User.gradeId is untouched by promotion", (await prisma.user.findUniqueOrThrow({ where: { id: s3.userId } })).gradeId === gOther.id);
  check(
    "Enrolments and the class are untouched (byte for byte, updatedAt included)",
    JSON.stringify(await prisma.enrollment.findMany({ where: { centerId: centerA.id }, orderBy: { id: "asc" } })) === enrolmentsBefore &&
      JSON.stringify(await prisma.classGroup.findUnique({ where: { id: classGroup.id } })) === classBefore,
  );

  // ── Cross-branch isolation of the batch itself ──────────────────────────
  const bUndo = first.ok ? await undoGradePromotion(prisma, { centerId: centerB.id, actorUserId: actor, batchId: first.batchId }) : null;
  check("Another branch cannot undo this branch's batch (notFound)", bUndo !== null && !bUndo.ok && bUndo.error === "notFound");
  check("Another branch sees none of this branch's batches", (await prisma.gradePromotionBatch.count({ where: scopedWhere(centerB.id) })) === 0);
  // Y7: a valid next-grade move (To → Third) from B, naming A's student.
  const bConfirm = await confirmGradePromotion(prisma, { centerId: centerB.id, actorUserId: actor, fromGradeId: gTo.id, toGradeId: gThird.id, studentIds: [s1.profileId] });
  check("Another branch cannot move this branch's student by id", !bConfirm.ok && (await gradeOf(s1.profileId)) === gTo.id);

  // ── Undo: only the latest batch, only untouched rows ─────────────────────
  const second = await confirmGradePromotion(prisma, { centerId: centerA.id, actorUserId: actor, fromGradeId: gFrom.id, toGradeId: gTo.id, studentIds: [s2.profileId] });
  const notLatest = first.ok ? await undoGradePromotion(prisma, { centerId: centerA.id, actorUserId: actor, batchId: first.batchId }) : null;
  check("Only the latest batch can be undone (the older one is refused while a newer is open)", second.ok && notLatest !== null && !notLatest.ok && notLatest.error === "notLatest");

  // A manager moves s3 elsewhere after the batch; undo must leave it alone.
  await prisma.studentProfile.update({ where: { id: s3.profileId }, data: { gradeId: gOther.id } });
  const undoSecond = second.ok ? await undoGradePromotion(prisma, { centerId: centerA.id, actorUserId: actor, batchId: second.batchId }) : null;
  check("Undoing the latest batch puts its student back", undoSecond?.ok === true && undoSecond.reverted === 1 && (await gradeOf(s2.profileId)) === gFrom.id);
  const undoFirst = first.ok ? await undoGradePromotion(prisma, { centerId: centerA.id, actorUserId: actor, batchId: first.batchId }) : null;
  check(
    "Undo reverts only students whose grade still equals the batch's To grade",
    undoFirst?.ok === true && undoFirst.reverted === 1 && undoFirst.skipped === 1 &&
      (await gradeOf(s1.profileId)) === gFrom.id && (await gradeOf(s3.profileId)) === gOther.id,
    JSON.stringify(undoFirst),
  );
  const again = first.ok ? await undoGradePromotion(prisma, { centerId: centerA.id, actorUserId: actor, batchId: first.batchId }) : null;
  check("An undone batch cannot be undone twice", again !== null && !again.ok && again.error === "alreadyUndone");
  const undone = first.ok ? await prisma.gradePromotionBatch.findUnique({ where: { id: first.batchId } }) : null;
  check("The batch records who undid it and when", undone?.undoneAt != null && undone.undoneBy === actor);
  const undoAudit = first.ok ? await prisma.auditLog.count({ where: { centerId: centerA.id, action: "student.grade.promote.undo", entityId: first.batchId } }) : 0;
  check("The undo is audited as student.grade.promote.undo", undoAudit === 1);
  check("User.gradeId and enrolments are still untouched after undo", (await prisma.user.findUniqueOrThrow({ where: { id: s3.userId } })).gradeId === gOther.id && JSON.stringify(await prisma.enrollment.findMany({ where: { centerId: centerA.id }, orderBy: { id: "asc" } })) === enrolmentsBefore);

  // ── The 14-day limit ────────────────────────────────────────────────────
  const third = await confirmGradePromotion(prisma, { centerId: centerA.id, actorUserId: actor, fromGradeId: gFrom.id, toGradeId: gTo.id, studentIds: [s1.profileId] });
  const batch3 = third.ok ? await prisma.gradePromotionBatch.findUniqueOrThrow({ where: { id: third.batchId } }) : null;
  const day = 24 * 60 * 60 * 1000;
  check(
    "The undo window is 14 days: open at 14 days, closed a second after",
    batch3 !== null && PROMOTION_UNDO_DAYS === 14 &&
      isWithinUndoWindow(batch3.createdAt, new Date(batch3.createdAt.getTime() + 14 * day)) &&
      !isWithinUndoWindow(batch3.createdAt, new Date(batch3.createdAt.getTime() + 14 * day + 1000)),
  );
  const expired = third.ok && batch3 ? await undoGradePromotion(prisma, { centerId: centerA.id, actorUserId: actor, batchId: third.batchId, now: new Date(batch3.createdAt.getTime() + 14 * day + 1000) }) : null;
  check("Past 14 days the undo is refused and moves nobody", expired !== null && !expired.ok && expired.error === "expired" && (await gradeOf(s1.profileId)) === gTo.id);
  const inTime = third.ok && batch3 ? await undoGradePromotion(prisma, { centerId: centerA.id, actorUserId: actor, batchId: third.batchId, now: new Date(batch3.createdAt.getTime() + 13 * day) }) : null;
  check("Inside the window the same undo succeeds", inTime?.ok === true && inTime.reverted === 1 && (await gradeOf(s1.profileId)) === gFrom.id);

  // ── The old one-click path is gone ──────────────────────────────────────
  const scopedSource = readSource(join(process.cwd(), "lib", "db", "scoped.ts"));
  check("scoped students has no one-click promoteGrade any more", !/promoteGrade\s*:/.test(scopedSource));

  // The audit trail is append-only and a deleted centre only nulls its rows'
  // centerId — so these rows are removed (maintenance path) while still findable.
  await deleteAuditRows(prisma, { centerId: { in: [centerA.id, centerB.id] } });
}

/** The lookup context the centre's Add-student action passes (no actor: this gate is not a staff member). */
const lookupAt = (centerId: string): LookupContext => ({ centerId, actorUserId: null, adding: "student" });

/**
 * Registers a student the way `createStudentAction` does — through the REAL
 * identity module (SEC-2c: this gate used to carry its own copy of the
 * matching query, which could never disagree with itself): `resolveContact`
 * across global + local contacts, `describeMatch` before linking, the local
 * name seeded by `seedLocalName`, then `createPerson` (for a brand-new person),
 * the code claim and the profile in one transaction. Takes a centerId and
 * nothing else — same "zero code changes for a second center" claim the M2
 * gate makes.
 */
async function registerStudent(
  centerId: string,
  form: Record<string, string>,
): Promise<{ userId: string; profileId: string; studentCode: string; linked: boolean }> {
  // Z12: both names are required; a fixture that brings no Arabic pair gets one.
  const input = parse(studentCreateSchema, { firstNameAr: "طالب", lastNameAr: "اختبار", ...form }, "studentCreate");
  const contact = { email: input.email, phone: input.phone };
  const resolution = await resolveContact(lookupAt(centerId), contact);
  if (resolution.kind === "conflict" || resolution.kind === "rateLimited") {
    throw new Error(`unexpected ${resolution.kind} in fixture`);
  }

  let described: Awaited<ReturnType<typeof describeMatch>> | null = null;
  let linkTo: string | null = null;
  if (resolution.kind === "matched") {
    described = await describeMatch(centerId, resolution.match, contact, "en");
    if (described.existingHere === "student" || !described.linkable) {
      throw new Error("unexpected alreadyStudent in fixture");
    }
    linkTo = resolution.match.user.id;
  }
  const name = seedLocalName(resolution, { firstName: input.firstName, lastName: input.lastName }, described);

  const created = await prisma.$transaction(async (tx) => {
    const userId =
      linkTo ??
      (
        await createPerson(
          {
            firstName: input.firstName,
            lastName: input.lastName,
            email: input.email,
            phone: input.phone,
            altPhone: input.altPhone,
            locale: input.locale,
          },
          tx,
        )
      ).id;

    const code = await claimStudentCode(tx, centerId);

    const profile = await tx.studentProfile.create({
      data: scopedData(centerId, {
        userId,
        studentCode: code,
        firstName: name.firstName,
        lastName: name.lastName,
        email: input.email,
        phone: input.phone,
        parentFirstName: input.parentFirstName,
        parentPhone: input.parentPhone,
      }),
    });

    return { userId, profile };
  });

  return {
    userId: created.userId,
    profileId: created.profile.id,
    studentCode: created.profile.studentCode,
    linked: linkTo !== null,
  };
}

async function main() {
  // Database-free static gates first (M18) — no fixtures to clean up either
  // way, so they run before anything else touches the database.
  checkSingleNormalizer();
  await checkPhoneLookupShape();

  await cleanup();

  const centerA = await prisma.center.create({
    data: {
      slug: SLUG_A,
      name: "People A",
      themeColor: "#2563eb",
      organization: { create: { name: "People A" } },
    },
  });
  createdCenterIds.add(centerA.id);
  const centerB = await prisma.center.create({
    data: {
      slug: SLUG_B,
      name: "People B",
      themeColor: "#16a34a",
      organization: { create: { name: "People B" } },
    },
  });
  createdCenterIds.add(centerB.id);

  // Global catalog rows (M13) — no centerId; StudentProfile.gradeId
  // references them directly. Three distinct rows, matching the pre-M13
  // fixture shape (this test only needs valid, distinct grade ids, not
  // centre ownership of them).
  const gradeA1 = await prisma.catalogGrade.create({
    data: { nameAr: "People-Check Grade 10", nameEn: "People-Check Grade 10" },
  });
  const gradeA2 = await prisma.catalogGrade.create({
    data: { nameAr: "People-Check Grade 11", nameEn: "People-Check Grade 11" },
  });
  const gradeB1 = await prisma.catalogGrade.create({
    data: { nameAr: "People-Check Grade 10 (B)", nameEn: "People-Check Grade 10 (B)" },
  });

  console.log("People check (M3 revised — center-local contacts, system-assigned codes)");

  // ── 1. One person, registered at two centers ───────────────────────────
  const sharedForm = {
    locale: "en",
    firstName: "Mona",
    lastName: "Hassan",
    email: SHARED_EMAIL,
    phone: "01012345678",
    parentFirstName: "Hassan",
    parentLastName: "Ali",
    parentFirstNameAr: "حسن",
    parentLastNameAr: "علي",
    parentPhone: "01112345678",
  };

  const inA = await registerStudent(centerA.id, sharedForm);
  check(
    "A student registers once and is connected to the center",
    inA.linked === false && Boolean(inA.profileId),
  );

  // The same human walks into the second center. Typed with a +20 prefix and
  // a capitalised email — the same identity either way.
  const inB = await registerStudent(centerB.id, {
    ...sharedForm,
    email: SHARED_EMAIL.toUpperCase(),
    phone: "+201012345678",
  });

  check(
    "A duplicate phone/email matches the existing person instead of creating one",
    inB.linked === true && inB.userId === inA.userId,
    `A=${inA.userId} B=${inB.userId}`,
  );
  check(
    "One identity, two center profiles (no duplicate person)",
    (await prisma.user.count({ where: { email: SHARED_EMAIL } })) === 1 &&
      (await prisma.studentProfile.count({ where: { userId: inA.userId } })) === 2,
  );
  check(
    "Nothing matchable means no match at all (a blank form matches nobody)",
    await (async () => {
      const blank = await resolveContact(lookupAt(centerA.id), { email: null, phone: null });
      return blank.kind === "none" && blank.others.length === 0;
    })(),
  );

  // ── 1b. Contact details are center-local, not global ───────────────────
  // The seed above wrote SHARED_EMAIL/SHARED_PHONE onto the *global* User
  // (this was a brand-new person) AND onto centerA's local StudentProfile.
  // Center A now edits its own copy; Center B's copy — and the global User —
  // must be untouched.
  const localOnlyContact = { email: LOCAL_ONLY_EMAIL, phone: "+201099999999" };
  await prisma.studentProfile.update({
    where: { id: inA.profileId },
    data: localOnlyContact,
  });

  const [globalAfterEdit, profileB, profileA] = await Promise.all([
    prisma.user.findUniqueOrThrow({ where: { id: inA.userId } }),
    prisma.studentProfile.findUniqueOrThrow({ where: { id: inB.profileId } }),
    prisma.studentProfile.findUniqueOrThrow({ where: { id: inA.profileId } }),
  ]);
  check(
    "Editing a center's local contact does not touch the global User",
    globalAfterEdit.email === SHARED_EMAIL && globalAfterEdit.phone === SHARED_PHONE,
  );
  check(
    "Editing Center A's local contact does not touch Center B's local record",
    profileB.email === SHARED_EMAIL.toLowerCase() && profileB.phone === SHARED_PHONE,
  );
  check(
    "Center A's local record reflects its own edit",
    profileA.email === LOCAL_ONLY_EMAIL && profileA.phone === "+201099999999",
  );

  // A third center registers someone new, entering only a contact that lives
  // on Center A's *local* record (never the global User, never seen by B).
  // The match must still find them — this is the reason local records are
  // searched at all, not just the global User.
  const centerC = await prisma.center.create({
    data: {
      slug: SLUG_C,
      name: "People C",
      themeColor: "#f59e0b",
      organization: { create: { name: "People C" } },
    },
  });
  createdCenterIds.add(centerC.id);
  const matchedFromLocalOnly = await resolveContact(lookupAt(centerC.id), { email: LOCAL_ONLY_EMAIL, phone: null });
  check(
    "A contact that exists only on another center's local record is found, never linkable (SEC-2a)",
    matchedFromLocalOnly.kind === "none" &&
      matchedFromLocalOnly.others.some((other) => other.user.id === inA.userId && !isLinkableMatch(other)),
    JSON.stringify({
      kind: matchedFromLocalOnly.kind,
      others: "others" in matchedFromLocalOnly ? matchedFromLocalOnly.others.map((other) => other.user.id === inA.userId) : null,
    }),
  );
  // F2 (D-02 (a)): a self-declared `User.contactPhone` is never an identity
  // key — the same lookup a receptionist runs finds nobody by it.
  const declarer = await prisma.user.create({
    data: { email: CONTACT_PHONE_EMAIL, firstName: "Self", lastName: "Declared", contactPhone: CONTACT_PHONE },
  });
  const byContactPhone = await resolveContact(lookupAt(centerC.id), { email: null, phone: CONTACT_PHONE });
  check(
    "A User's self-declared contactPhone never matches, links or describes them (F2, D-02 (a))",
    byContactPhone.kind === "none" &&
      !("others" in byContactPhone && byContactPhone.others.some((other) => other.user.id === declarer.id)),
    JSON.stringify({ kind: byContactPhone.kind }),
  );
  await prisma.center.delete({ where: { id: centerC.id } });

  // ── 2. Student codes are system-assigned, per-center, race-free ────────
  check(
    "The first two students in a fresh center get codes 1001 and 1002",
    inA.studentCode === "1001" &&
      (
        await registerStudent(centerA.id, {
          locale: "en",
          firstName: "Youssef",
          lastName: "Adel",
          email: LOCAL_EMAIL,
        })
      ).studentCode === "1002",
  );
  check(
    "The same numbering starts fresh in a second center — zero code changes",
    inB.studentCode === "1001",
  );

  const RACE_SIZE = 12;
  const raceResults = await Promise.all(
    Array.from({ length: RACE_SIZE }, (_, i) =>
      registerStudent(centerA.id, {
        locale: "en",
        firstName: "Race",
        lastName: `Racer${"ABCDEFGHIJKL"[i]}`, // Z12: letters only
        email: `${RACE_EMAIL_PREFIX}-${i}@kayedu.test`,
      }),
    ),
  );
  const raceCodes = raceResults.map((r) => Number(r.studentCode)).sort((a, b) => a - b);
  const uniqueCodes = new Set(raceCodes);
  const isContiguous = raceCodes.every(
    (code, i) => i === 0 || code === raceCodes[i - 1] + 1,
  );
  check(
    `${RACE_SIZE} concurrent registrations produce ${RACE_SIZE} unique codes (no duplicates)`,
    uniqueCodes.size === RACE_SIZE,
    `got ${uniqueCodes.size} unique of ${raceCodes.length}`,
  );
  check(
    "Concurrent registrations produce contiguous codes (no gaps)",
    isContiguous,
    JSON.stringify(raceCodes),
  );

  // ── 3. Cross-center reads on every path M3 added ───────────────────────
  const teacher = await prisma.user.create({
    data: { firstName: "Sara", lastName: "Nabil", email: TEACHER_EMAIL },
  });
  const teacherInA = await prisma.membership.create({
    data: {
      userId: teacher.id,
      centerId: centerA.id,
      role: "TEACHER",
      email: TEACHER_EMAIL,
    },
  });
  const teacherInB = await prisma.membership.create({
    data: {
      userId: teacher.id,
      centerId: centerB.id,
      role: "TEACHER",
      email: TEACHER_EMAIL,
    },
  });

  const blockInA = await prisma.studentBlock.create({
    data: {
      centerId: centerA.id,
      scope: "TEACHER",
      refId: teacher.id,
      blockedUserId: inA.userId,
      reason: "check",
    },
  });

  const leaks: [string, unknown][] = [
    [
      "StudentProfile",
      await scopedFindById(prisma.studentProfile, centerA.id, inB.profileId),
    ],
    [
      "teacher Membership",
      await scopedFindById(prisma.membership, centerA.id, teacherInB.id),
    ],
    [
      "StudentBlock",
      await scopedFindById(prisma.studentBlock, centerB.id, blockInA.id),
    ],
  ];
  for (const [label, leaked] of leaks) {
    check(`Center A cannot read Center B's ${label} by id`, leaked === null);
  }

  const teachersInB = await prisma.membership.findMany({
    where: scopedWhere(centerB.id, { role: TEACHER_ROLE }),
  });
  check(
    "A scoped teacher list excludes the other center's membership",
    teachersInB.length === 1 && teachersInB[0].id === teacherInB.id,
  );
  check(
    "The shared teacher's local email is independent per center",
    (
      await prisma.membership.findUniqueOrThrow({ where: { id: teacherInA.id } })
    ).email === TEACHER_EMAIL,
  );

  // ── 4. Blocking is per center, for a teacher shared by two ─────────────
  // The flagship risk on this path: the same teacher and the same student
  // exist in both centers, so a block must not follow them across.
  const blockedInA = await prisma.studentBlock.count({
    where: scopedWhere(centerA.id, {
      scope: TEACHER_SCOPE,
      refId: teacher.id,
      blockedUserId: inA.userId,
    }),
  });
  const blockedInB = await prisma.studentBlock.count({
    where: scopedWhere(centerB.id, {
      scope: TEACHER_SCOPE,
      refId: teacher.id,
      blockedUserId: inA.userId,
    }),
  });
  check("A block applies in the center that made it", blockedInA === 1);
  check(
    "A shared teacher's block does NOT follow the student to another center",
    blockedInB === 0,
  );

  let duplicateBlockRejected = false;
  try {
    await prisma.studentBlock.create({
      data: {
        centerId: centerA.id,
        scope: "TEACHER",
        refId: teacher.id,
        blockedUserId: inA.userId,
      },
    });
  } catch {
    duplicateBlockRejected = true;
  }
  check("The same student cannot be blocked twice", duplicateBlockRejected);

  const blockForm = parse(
    blockCreateSchema,
    {
      locale: "en",
      teacherUserId: teacher.id,
      studentProfileId: inA.profileId,
      reason: "Repeated disruption",
    },
    "blockCreate",
  );
  check(
    "The block schema keeps the teacher and student ids it was given",
    blockForm.teacherUserId === teacher.id &&
      blockForm.studentProfileId === inA.profileId,
  );

  // ── 4b. U1: "Trusted teacher" at creation (Add teacher path) ───────────
  const trustedDefault = parse(
    teacherCreateSchema,
    { locale: "en", firstName: "Tru", lastName: "Sted", firstNameAr: "مدرس", lastNameAr: "موثوق", phone: "01011112222" },
    "teacherCreate",
  );
  const trustedOff = parse(
    teacherCreateSchema,
    { locale: "en", firstName: "Un", lastName: "Trusted", firstNameAr: "مدرس", lastNameAr: "آخر", phone: "01011112223", isTrustedTeacher: "false" },
    "teacherCreate",
  );
  check(
    "The teacher-create schema defaults the flag to trusted, and reads an explicit false",
    trustedDefault.isTrustedTeacher === true && trustedOff.isTrustedTeacher === false,
  );
  const untrustedEmail = "people-check-f4-untrusted@kayedu.test";
  const untrusted = await createTeacherMembership(
    prisma,
    centerA.id,
    { firstName: "Un", lastName: "Trusted", email: untrustedEmail, phone: null, altPhone: null, locale: "en" },
    { actorUserId: null, linkUserId: null, via: "teacher.add", refusePrivileged: false, isTrustedTeacher: false },
  );
  const untrustedRow = untrusted.ok
    ? await prisma.membership.findUnique({ where: { id: untrusted.membershipId } })
    : null;
  check("Add teacher with the switch off saves isTrustedTeacher=false on the new membership", untrustedRow?.isTrustedTeacher === false);
  const trustedEmail = "people-check-f4-trusted@kayedu.test";
  const trustedMade = await createTeacherMembership(
    prisma,
    centerA.id,
    { firstName: "Tru", lastName: "Sted", email: trustedEmail, phone: null, altPhone: null, locale: "en" },
    { actorUserId: null, linkUserId: null, via: "teacher.add", refusePrivileged: false },
  );
  const trustedRow = trustedMade.ok
    ? await prisma.membership.findUnique({ where: { id: trustedMade.membershipId } })
    : null;
  check("Add teacher with the flag unset keeps the column default (trusted)", trustedRow?.isTrustedTeacher === true);

  // ── 4c. U4: the teacher writer normalizes, whoever calls it ────────────
  // The seed used to hand `createTeacherMembership` its raw display string
  // (`012-7681-7691`, `+20 10 7325 3370`) and the membership stored it as
  // typed — only the form's zod schema normalized. The writer itself now
  // runs `normalizePhone`, so a caller that skips zod still stores E.164.
  const rawTeacher = await createTeacherMembership(
    prisma,
    centerA.id,
    {
      firstName: "Raw",
      lastName: "Phone",
      email: "people-check-u4-raw@kayedu.test",
      phone: "+20 15 0000 4321",
      altPhone: "012-0000-4322",
      locale: "en",
    },
    { actorUserId: null, linkUserId: null, via: "teacher.add", refusePrivileged: false },
  );
  const rawRow = rawTeacher.ok
    ? await prisma.membership.findUnique({ where: { id: rawTeacher.membershipId }, include: { user: true } })
    : null;
  check(
    "createTeacherMembership stores a raw typed phone in E.164 (membership and new User)",
    rawRow?.phone === "+201500004321" && rawRow.altPhone === "+201200004322" &&
      rawRow.user.phone === "+201500004321" && rawRow.user.altPhone === "+201200004322",
    JSON.stringify({ ok: rawTeacher.ok, phone: rawRow?.phone, altPhone: rawRow?.altPhone, userPhone: rawRow?.user.phone }),
  );

  // ── 5. Grade promotion stays inside its center ─────────────────────────
  await prisma.studentProfile.updateMany({
    where: scopedWhere(centerA.id),
    data: { gradeId: gradeA1.id },
  });
  await prisma.studentProfile.updateMany({
    where: scopedWhere(centerB.id),
    data: { gradeId: gradeB1.id },
  });

  const promotion = parse(
    gradePromotionSchema,
    { locale: "en", fromGradeId: gradeA1.id, toGradeId: gradeA2.id },
    "gradePromotion",
  );
  const promoted = await prisma.studentProfile.updateMany({
    where: scopedWhere(centerA.id, {
      gradeId: promotion.fromGradeId,
      active: true,
    }),
    data: { gradeId: promotion.toGradeId },
  });

  check(
    "Promotion moves this center's students",
    promoted.count === 2 + RACE_SIZE,
    `got ${promoted.count}`,
  );
  check(
    "Promotion leaves the other center's students where they were",
    (await prisma.studentProfile.count({
      where: scopedWhere(centerB.id, { gradeId: gradeB1.id }),
    })) === 1,
  );
  check(
    "Promoting into the same grade is rejected",
    !gradePromotionSchema.safeParse({
      locale: "en",
      fromGradeId: gradeA1.id,
      toGradeId: gradeA1.id,
    }).success,
  );

  // ── 5b. F4: previewable, partial, undoable promotion ───────────────────
  await checkGradePromotion(centerA, centerB);
  await checkListFilters(centerA, centerB);

  // ── 6. Storage paths are the tenant boundary for files ─────────────────
  // AA9 (T7, OLD -> NEW): students have no photo, so the student photo path
  // is gone; the ID card is the student object every check below uses.
  const cardPath = studentIdCardPath(centerA.id, inA.profileId);

  check(
    "Every object path is namespaced by centerId",
    cardPath === `${centerA.id}/${inA.profileId}.svg`,
    cardPath,
  );
  check(
    "The filename stem stays the profile id, so the read policy still matches",
    cardPath.split("/")[1].split(".")[0] === inA.profileId,
  );
  check(
    "A path built for one center is refused by another",
    !isPathInCenter(centerB.id, cardPath),
  );

  let assertRejected = false;
  try {
    assertPathInCenter(centerB.id, cardPath);
  } catch (error) {
    assertRejected = error instanceof StoragePathError;
  }
  check("assertPathInCenter throws across centers", assertRejected);

  let unscopedPathRejected = false;
  try {
    centerObjectPath("", "anything.png");
  } catch (error) {
    unscopedPathRejected = error instanceof StoragePathError;
  }
  check(
    "A storage path cannot be built without a centerId",
    unscopedPathRejected,
  );

  let traversalRejected = false;
  try {
    centerObjectPath(centerA.id, "../../etc/passwd");
  } catch (error) {
    traversalRejected = error instanceof StoragePathError;
  }
  check("A traversal segment is refused", traversalRejected);
  check(
    "A prefix collision is not a match (centerA vs centerA-extra)",
    !isPathInCenter(centerA.id, `${centerA.id}-extra/${inA.profileId}.svg`),
  );
  check(
    "Only the allowed image types get an extension",
    photoExtensionFor("image/png") === "png" &&
      photoExtensionFor("image/svg+xml") === null,
  );

  // ── 6b. U9: teacher photos and class covers stay inside their centre ───
  const u9PhotoKey = teacherPhotoPath(centerA.id, teacherInA.id, "jpg", "v1");
  const u9Class = await prisma.classGroup.create({
    data: {
      centerId: centerA.id,
      teacherId: teacher.id,
      startDate: new Date("2026-09-01"),
      endDate: new Date("2027-01-31"),
    },
  });
  const u9CoverKey = classCoverPath(centerA.id, u9Class.id, "png", "v1");
  check(
    "A teacher photo and a class cover are namespaced by centerId",
    u9PhotoKey.startsWith(`${centerA.id}/teacher.`) && u9CoverKey.startsWith(`${centerA.id}/cover.`),
    `${u9PhotoKey} ${u9CoverKey}`,
  );
  check(
    "A teacher photo / class cover key from centre A is refused by centre B",
    !isPathInCenter(centerB.id, u9PhotoKey) && !isPathInCenter(centerB.id, u9CoverKey),
  );
  let u9Traversal = false;
  try {
    teacherPhotoPath(centerA.id, "../other", "jpg", "v1");
  } catch (error) {
    u9Traversal = error instanceof StoragePathError;
  }
  check("A traversal membership id is refused in a teacher photo path", u9Traversal);

  check(
    "setTeacherPhotoKey writes the key on this centre's teacher membership",
    (await setTeacherPhotoKey(prisma, centerA.id, teacherInA.id, u9PhotoKey)) === true &&
      (await teacherPhotoKeyById(prisma, centerA.id, teacherInA.id))?.photoKey === u9PhotoKey,
  );
  check(
    "Centre B cannot set or read centre A's teacher membership photo (scoped by centerId)",
    (await setTeacherPhotoKey(prisma, centerB.id, teacherInA.id, "attacker")) === false &&
      (await teacherPhotoKeyById(prisma, centerB.id, teacherInA.id)) === null &&
      (await teacherPhotoKeyById(prisma, centerA.id, teacherInA.id))?.photoKey === u9PhotoKey,
  );
  check(
    "The photo is per branch: the same person's other branch is untouched",
    (await teacherPhotoKeyById(prisma, centerB.id, teacherInB.id))?.photoKey === null,
  );
  const staffMembership = await prisma.membership.findFirst({ where: scopedWhere(centerA.id, { role: { not: TEACHER_ROLE } }), select: { id: true } });
  check(
    "A staff membership can never be given a teacher photo (role pinned to TEACHER)",
    !staffMembership || (await setTeacherPhotoKey(prisma, centerA.id, staffMembership.id, "x")) === false,
  );
  check(
    "setClassCoverKey writes the key on this centre's class; centre B cannot touch it",
    (await setClassCoverKey(prisma, centerA.id, u9Class.id, u9CoverKey)) === true &&
      (await classCoverKeyOf(prisma, centerA.id, u9Class.id)) === u9CoverKey &&
      (await setClassCoverKey(prisma, centerB.id, u9Class.id, "attacker")) === false &&
      (await classCoverKeyOf(prisma, centerB.id, u9Class.id)) === undefined,
  );
  check(
    "Clearing a cover leaves null (the card falls back)",
    (await setClassCoverKey(prisma, centerA.id, u9Class.id, null)) === true &&
      (await classCoverKeyOf(prisma, centerA.id, u9Class.id)) === null,
  );
  check(
    "The card shows the cover, else the teacher photo, else nothing",
    pickClassImage({ coverKey: "c/cover.x", teacherPhotoKey: "c/teacher.x" })?.kind === "cover" &&
      pickClassImage({ coverKey: null, teacherPhotoKey: "c/teacher.x" })?.kind === "teacher" &&
      pickClassImage({ coverKey: null, teacherPhotoKey: undefined }) === null,
  );
  const u9Src = classImageSrc(centerA.id, u9Class.id, { coverKey: u9CoverKey, teacherPhotoKey: u9PhotoKey });
  check(
    "The UI src is the signing route, never a storage key",
    u9Src?.startsWith(`/api/class-images/${centerA.id}/${u9Class.id}?v=`) === true &&
      !u9Src.includes(`${centerA.id}/cover`) &&
      teacherPhotoSrc(centerA.id, teacher.id, null) === null &&
      teacherPhotoSrc(centerA.id, teacher.id, u9PhotoKey)?.startsWith(`/api/teacher-photos/${centerA.id}/${teacher.id}?v=`) === true,
    String(u9Src),
  );
  check(
    "An audit payload for a photo or cover change carries ids and flags only",
    forbiddenAuditKey({ hadPhoto: false }) === null &&
      forbiddenAuditKey({ hasPhoto: true, by: "teacher" }) === null &&
      forbiddenAuditKey({ hasCover: true, by: "branch" }) === null,
  );

  // The query primitive and the storage primitive fail the same way.
  let unscopedWhereRejected = false;
  try {
    scopedWhere("", { id: inB.profileId });
  } catch (error) {
    unscopedWhereRejected = error instanceof MissingCenterScopeError;
  }
  check(
    "scopedWhere still refuses to build an unscoped where",
    unscopedWhereRejected,
  );

  // ── 7. The ID card ─────────────────────────────────────────────────────
  const layout = resolveCardLayout({
    version: 1,
    elements: { qr: { x: 70, width: 22 } },
  });
  check(
    "A center's card layout merges over the built-in one",
    layout.elements.qr.x === 70 &&
      layout.elements.qr.width === 22 &&
      layout.elements.studentName.x === 36,
  );
  check(
    "A malformed layout falls back to the built-in one",
    resolveCardLayout("not json at all").elements.qr.x === 74,
  );

  const payload = studentQrPayload(centerA.id, inA.studentCode);
  const parsedPayload = parseStudentQrPayload(payload);
  check(
    "The QR payload round-trips to the center and the student code",
    parsedPayload?.centerId === centerA.id &&
      parsedPayload.studentCode === inA.studentCode,
  );
  check(
    "A foreign QR payload does not parse as a student card",
    parseStudentQrPayload("1001") === null,
  );

  const svg = renderIdCardSvg({
    centerName: 'Center "A" & Co',
    brandColor: centerA.themeColor,
    studentName: "Mona Hassan",
    gradeName: "Grade 11",
    studentCode: inA.studentCode,
    qrPayload: payload,
    labels: { code: "Student code" },
    dir: "ltr",
    layout,
  });

  check(
    "A printable card renders with the student's name, code and a QR block",
    svg.startsWith("<svg") &&
      svg.includes("Mona Hassan") &&
      svg.includes(`>${inA.studentCode}<`) &&
      /<path d="M\d/.test(svg),
  );
  check(
    "The card is landscape credit-card sized for print",
    svg.includes('width="85.6mm"') && svg.includes('height="54mm"'),
  );
  check(
    "Card text is escaped, so a name can never inject markup",
    svg.includes("Center &quot;A&quot; &amp; Co") && !svg.includes('"A" & Co'),
  );

  // The built-in layout must lay out cleanly on its own: an element that falls
  // off the face, or a logo that sits on top of the photo, is a card a center
  // prints and throws away.
  const defaultSvg = renderIdCardSvg({
    centerName: "Al-Noor",
    brandColor: "#2563eb",
    studentName: "Mona Hassan",
    gradeName: "Grade 11",
    studentCode: inA.studentCode,
    qrPayload: payload,
    labels: { code: "Student code" },
    dir: "ltr",
    layout: resolveCardLayout(null),
  });

  const boxes = [
    ...defaultSvg.matchAll(/<rect x="([\d.]+)" y="([\d.]+)" width="([\d.]+)" height="([\d.]+)"/g),
  ]
    .map((match) => match.slice(1, 5).map(Number) as [number, number, number, number])
    // Drop the full-bleed background and the bottom brand band.
    .filter(([, , width]) => width < CARD_WIDTH);

  const outOfBounds = boxes.filter(
    ([x, y, width, height]) =>
      x < 0 || y < 0 || x + width > CARD_WIDTH || y + height > CARD_HEIGHT,
  );
  let overlapping = 0;
  for (let i = 0; i < boxes.length; i += 1) {
    for (let j = i + 1; j < boxes.length; j += 1) {
      const [ax, ay, aw, ah] = boxes[i];
      const [bx, by, bw, bh] = boxes[j];
      if (ax < bx + bw && bx < ax + aw && ay < by + bh && by < ay + ah) {
        overlapping += 1;
      }
    }
  }
  check(
    "Every card element stays on the card face",
    outOfBounds.length === 0,
    JSON.stringify(outOfBounds),
  );
  check(
    "No two card elements overlap in the built-in layout",
    overlapping === 0,
    `${overlapping} overlapping pair(s)`,
  );

  const rtl = renderIdCardSvg({
    centerName: "مركز",
    brandColor: centerA.themeColor,
    studentName: "منى حسن",
    studentCode: inA.studentCode,
    qrPayload: payload,
    labels: { code: "كود الطالب" },
    dir: "rtl",
    layout,
  });
  // DES: anchors are logical — under direction="rtl" a start-aligned text keeps
  // text-anchor="start" (its right edge); flipping it to "end" as well had
  // anchored every Arabic text at its left end (docs/04 §5, check:card-layout).
  check(
    "An Arabic card mirrors the layout and sets its direction",
    rtl.includes('direction="rtl"') &&
      rtl.includes('text-anchor="start" direction="rtl"') &&
      rtl !== svg,
  );

  // ── 8. Name is center-local too, exactly like the other contact fields ──
  // Revised: name is no longer global-locked. It is seeded from the User at
  // creation (register / add-existing-person) and then editable per center,
  // independently, with no lock of any kind — mirroring §1b's contact
  // independence assertions.
  const studentBeforeRename = await prisma.studentProfile.findUniqueOrThrow({
    where: { id: inA.profileId },
  });
  check(
    "A new registration seeds the local name from the form input",
    studentBeforeRename.firstName === "Mona" && studentBeforeRename.lastName === "Hassan",
  );

  const profileBBeforeRename = await prisma.studentProfile.findUniqueOrThrow({
    where: { id: inB.profileId },
  });
  check(
    "A linked registration seeds the local name from the matched person's real name",
    profileBBeforeRename.firstName === "Mona" && profileBBeforeRename.lastName === "Hassan",
  );

  await prisma.studentProfile.update({
    where: { id: inA.profileId },
    data: { firstName: "Mona-CenterA", lastName: "Hassan-CenterA" },
  });

  const [userAfterRename, studentAAfterRename, studentBAfterRename] = await Promise.all([
    prisma.user.findUniqueOrThrow({ where: { id: inA.userId } }),
    prisma.studentProfile.findUniqueOrThrow({ where: { id: inA.profileId } }),
    prisma.studentProfile.findUniqueOrThrow({ where: { id: inB.profileId } }),
  ]);
  check(
    "Renaming a center's local record does not touch the global User",
    userAfterRename.firstName === "Mona" && userAfterRename.lastName === "Hassan",
  );
  check(
    "Renaming Center A's local record does not touch Center B's local record",
    studentBAfterRename.firstName === "Mona" && studentBAfterRename.lastName === "Hassan",
  );
  check(
    "Center A's local record reflects its own rename, immediately — no lock",
    studentAAfterRename.firstName === "Mona-CenterA" &&
      studentAAfterRename.lastName === "Hassan-CenterA",
  );
  check(
    "The display name for Center A now reflects the rename",
    localDisplayName(studentAAfterRename, userAfterRename, "en") === "Mona-CenterA Hassan-CenterA",
  );
  check(
    "Center B's display name is unaffected by Center A's rename",
    localDisplayName(studentBAfterRename, userAfterRename, "en") === "Mona Hassan",
  );

  // The same independence holds for the teacher shared by both centers.
  await prisma.membership.update({
    where: { id: teacherInA.id },
    data: { firstName: "Sara-CenterA", lastName: "Nabil-CenterA" },
  });
  const [teacherUserAfterRename, teacherAAfterRename, teacherBAfterRename] = await Promise.all([
    prisma.user.findUniqueOrThrow({ where: { id: teacher.id } }),
    prisma.membership.findUniqueOrThrow({ where: { id: teacherInA.id } }),
    prisma.membership.findUniqueOrThrow({ where: { id: teacherInB.id } }),
  ]);
  check(
    "Renaming a shared teacher's Center A record does not touch the global User",
    teacherUserAfterRename.firstName === "Sara" && teacherUserAfterRename.lastName === "Nabil",
  );
  check(
    "Renaming a shared teacher's Center A record does not touch Center B's",
    teacherBAfterRename.firstName === null && teacherBAfterRename.lastName === null,
  );
  check(
    "A shared teacher's name is independently editable per center, immediately",
    teacherAAfterRename.firstName === "Sara-CenterA" &&
      teacherAAfterRename.lastName === "Nabil-CenterA",
  );

  // A record whose local name was never seeded (the older staff-invite path,
  // untouched by this change) still displays something sensible: the fallback
  // to the global User's name (lib/person-name.ts `localPersonName()`).
  check(
    "A record with no local name falls back to the global User's name",
    localDisplayName(teacherBAfterRename, teacherUserAfterRename, "en") === "Sara Nabil",
  );

  // ── 9. The schemas reject what the UI must not store ───────────────────
  check(
    "A phone is normalized to one canonical form",
    normalizePhone("+20 101 234 5678") === SHARED_PHONE &&
      normalizePhone("00201012345678") === SHARED_PHONE,
  );
  check(
    "Every accepted input shape normalizes to the one E.164 form (U4)",
    [
      "01012345678",
      "1012345678",
      "+201012345678",
      "00201012345678",
      "201012345678",
      "0101-234-5678",
      "(0101) 234.5678",
      "+20 (101) 234-56-78",
      "٠١٠١٢٣٤٥٦٧٨",
      "+٢٠ ١٠١ ٢٣٤ ٥٦٧٨",
      "۰۱۰۱۲۳۴۵۶۷۸",
    ].every((typed) => normalizePhone(typed) === SHARED_PHONE),
    JSON.stringify([normalizePhone("٠١٠١٢٣٤٥٦٧٨"), normalizePhone("1012345678")]),
  );
  check(
    "Only 010/011/012/015 mobiles are accepted",
    normalizePhone("01112345678") === "+201112345678" &&
      normalizePhone("01212345678") === "+201212345678" &&
      normalizePhone("01512345678") === "+201512345678" &&
      normalizePhone("01312345678") === null &&
      normalizePhone("0223456789") === null &&
      normalizePhone("+447700900123") === null &&
      normalizePhone("0101234567") === null &&
      normalizePhone("") === null,
  );
  check(
    "A phone displays as +20 101 234 5678, links as tel:+20… and wa.me digits",
    formatPhone(SHARED_PHONE) === "+20 101 234 5678" &&
      formatPhone("0101-234-5678") === "+20 101 234 5678" &&
      formatPhone(null) === "" &&
      phoneTelHref(SHARED_PHONE) === "tel:+201012345678" &&
      phoneWhatsAppNumber(SHARED_PHONE) === "201012345678",
  );
  check(
    "A non-Egyptian mobile is rejected",
    !studentCreateSchema.safeParse({
      locale: "en",
      firstName: "A",
      lastName: "B",
      firstNameAr: "أ",
      lastNameAr: "ب",
      phone: "12345",
    }).success,
  );
  check(
    "A blank name is rejected",
    !studentCreateSchema.safeParse({
      locale: "en",
      firstName: "  ",
      lastName: "B",
      firstNameAr: "أ",
      lastNameAr: "ب",
    }).success,
  );
  check(
    "The student schema carries no studentCode field at all — it is never typed",
    !("studentCode" in studentCreateSchema.parse({
      locale: "en",
      firstName: "A",
      lastName: "B",
      firstNameAr: "أ",
      lastNameAr: "ب",
    })),
  );
  check(
    "A student may be registered with no contact details at all (a minor)",
    studentCreateSchema.safeParse({
      locale: "en",
      firstName: "A",
      lastName: "B",
      firstNameAr: "أ",
      lastNameAr: "ب",
    }).success,
  );
  check(
    "A teacher without a phone or an email is rejected",
    !teacherCreateSchema.safeParse({
      locale: "en",
      firstName: "A",
      lastName: "B",
      firstNameAr: "أ",
      lastNameAr: "ب",
    }).success,
  );
  check(
    "A teacher with only an email is accepted",
    teacherCreateSchema.safeParse({
      locale: "en",
      firstName: "A",
      lastName: "B",
      firstNameAr: "أ",
      lastNameAr: "ب",
      email: TEACHER_EMAIL,
    }).success,
  );
  check(
    "The teacher schema carries no canSeeEarnings field — earnings are visible by default",
    !("canSeeEarnings" in teacherCreateSchema.parse({
      locale: "en",
      firstName: "A",
      lastName: "B",
      firstNameAr: "أ",
      lastNameAr: "ب",
      email: TEACHER_EMAIL,
    })),
  );


  // ── Z12 (D-Z12): every person has a name in Arabic and in English ─────────
  {
    const both = { locale: "en", firstName: "Mona", lastName: "Hassan", firstNameAr: "منى", lastNameAr: "حسن" };
    const issue = (result: { success: boolean; error?: { issues: { path: PropertyKey[]; message: string }[] } }, field: string) =>
      result.success ? null : (result.error?.issues.find((row) => row.path[0] === field)?.message ?? null);
    check("Z12: a student needs both names — English and Arabic", studentCreateSchema.safeParse(both).success);
    check(
      "Z12: a missing Arabic name is refused (an old record edited with one language missing must add it)",
      issue(studentCreateSchema.safeParse({ ...both, firstNameAr: "" }), "firstNameAr") === "required",
    );
    check(
      "Z12: a missing English name is refused",
      issue(studentCreateSchema.safeParse({ ...both, lastName: " " }), "lastName") === "required",
    );
    check(
      "Z12/AA1: the English name takes Latin letters, spaces, hyphens, apostrophes and dots only",
      issue(studentCreateSchema.safeParse({ ...both, firstName: "منى" }), "firstName") === "nameLatinOnly" &&
        issue(studentCreateSchema.safeParse({ ...both, firstName: "Mona2" }), "firstName") === "nameLatinOnly" &&
        studentCreateSchema.safeParse({ ...both, firstName: "Mary-Ann", lastName: "O'Neil Smith" }).success &&
        studentCreateSchema.safeParse({ ...both, firstName: "J.", lastName: "St. John" }).success &&
        nameScriptError("...", "latin") === "nameLatinOnly" &&
        nameScriptError("Mona منى", "latin") === "nameLatinOnly",
    );
    check(
      "Z12/AA1: the Arabic name takes Arabic letters, spaces and hyphens only",
      issue(studentCreateSchema.safeParse({ ...both, firstNameAr: "Mona" }), "firstNameAr") === "nameArabicOnly" &&
        issue(studentCreateSchema.safeParse({ ...both, firstNameAr: "منى٢" }), "firstNameAr") === "nameArabicOnly" &&
        studentCreateSchema.safeParse({ ...both, firstNameAr: "عبد الرحمن" }).success &&
        studentCreateSchema.safeParse({ ...both, lastNameAr: "أبو-زيد" }).success &&
        nameScriptError("منى2", "arabic") === "nameArabicOnly" &&
        nameScriptError("منى.", "arabic") === "nameArabicOnly" &&
        nameScriptError("مُنى", "arabic") === null,
    );
    check(
      "Z12: a teacher needs both names too (the same helper)",
      !teacherCreateSchema.safeParse({ locale: "en", firstName: "A", lastName: "B", email: TEACHER_EMAIL }).success &&
        teacherCreateSchema.safeParse({ ...both, email: TEACHER_EMAIL }).success,
    );
    check(
      "Z12: a parent's name is optional as a whole, but once any part is typed all four are required",
      studentCreateSchema.safeParse(both).success &&
        issue(studentCreateSchema.safeParse({ ...both, parentFirstName: "Samir" }), "parentFirstNameAr") === "parentNameBoth" &&
        studentCreateSchema.safeParse({
          ...both,
          parentFirstName: "Samir",
          parentLastName: "Hassan",
          parentFirstNameAr: "سمير",
          parentLastNameAr: "حسن",
        }).success,
    );

    const person = { firstName: "Mona", lastName: "Hassan", firstNameAr: "منى", lastNameAr: "حسن" };
    check(
      "Z12: displayName shows the Arabic name in ar and the English name in en",
      displayName(person, "ar") === "منى حسن" && displayName(person, "en") === "Mona Hassan",
    );
    check(
      "Z12: displayName falls back to the other language when one is empty",
      displayName({ firstName: "Mona", lastName: "Hassan" }, "ar") === "Mona Hassan" &&
        displayName({ firstName: "", lastName: "", firstNameAr: "منى", lastNameAr: "حسن" }, "en") === "منى حسن",
    );
    check("Z12: the single-name placeholder '-' is not shown", displayName({ firstName: "Mona", lastName: "-" }, "en") === "Mona");
    check(
      "Z12: a branch's local name falls back to the account's as a pair, never mixing languages half-way",
      localPersonName({ firstName: "Local", lastName: "Name", firstNameAr: null, lastNameAr: null }, person).firstNameAr === "" &&
        localPersonName({ firstName: null, lastName: null }, person).firstNameAr === "منى",
    );
    check(
      "Z12: a picker finds a person by either name (the other language rides as altLabel)",
      matchesPersonOption("منى", { label: "Mona Hassan", altLabel: otherLanguageName(person, "en") }) &&
        matchesPersonOption("mona", { label: "منى حسن", altLabel: otherLanguageName(person, "ar") }),
    );

    // Search finds a person by either name, through the one students/teachers helpers.
    await prisma.studentProfile.update({ where: { id: inA.profileId }, data: { firstNameAr: "منى", lastNameAr: "زد-تجربة" } });
    const byArabic = await prisma.studentProfile.findMany({
      where: { centerId: centerA.id, ...studentSearchWhere("زد-تجربة") },
      select: { id: true },
    });
    const byEnglish = await prisma.studentProfile.findMany({
      where: { centerId: centerA.id, ...studentSearchWhere("Mona-CenterA") },
      select: { id: true },
    });
    check(
      "Z12: student search finds a person by their Arabic or their English name",
      byArabic.some((row) => row.id === inA.profileId) && byEnglish.some((row) => row.id === inA.profileId),
    );
    // AA14: one folded column holds all four name columns (`nameSearch`, written by the trigger).
    await prisma.membership.update({ where: { id: teacherInA.id }, data: { firstNameAr: "ياسر", lastNameAr: "زد-معلم" } });
    const teachersByArabic = await prisma.membership.findMany({
      where: { centerId: centerA.id, ...teacherSearchWhere("زد-معلم") },
      select: { id: true },
    });
    check(
      "Z12: teacher search matches the Arabic name columns too",
      teachersByArabic.some((row) => row.id === teacherInA.id),
    );
    {
      const { contactMatchWhere } = await import("../lib/identity.ts");
      check(
        "Z12: names never match, link or refuse anyone — the contact matcher keys on email and phone only",
        !/Name/.test(JSON.stringify(contactMatchWhere({ email: "z12@kayedu.test", phone: "01012345678" }))),
      );
    }
  }

  // ── GO3 (D-GO3-2, approved OLD -> NEW 1): a sign-up with a branch student's
  // phone was that student at once; it is asked now, and only "That's me" links ──
  {
    const phone = `012${String(randomInt(0, 99_999_999)).padStart(8, "0")}`;
    const staffMade = await registerStudent(centerA.id, {
      locale: "en",
      firstName: "Linked",
      lastName: "Student",
      firstNameAr: "مرتبط",
      lastNameAr: "طالب",
      phone,
    });
    const before = await prisma.studentProfile.findUniqueOrThrow({ where: { id: staffMade.profileId } });
    const authId = randomUUID();
    z13AuthIds.add(authId);
    const signedUp = await resolveAppIdentity(
      prisma,
      {
        id: authId,
        email: `${Z13_EMAIL_PREFIX}${authId.slice(0, 8)}@kayedu.test`,
        email_confirmed_at: new Date().toISOString(),
        user_metadata: { first_name: "Self", last_name: "Typed", phone },
      },
      { REQUIRE_EMAIL_CONFIRMATION: "false" },
    );
    const loginId = signedUp.kind === "user" ? signedUp.user.id : "";
    const devEnv = { REQUIRE_EMAIL_CONFIRMATION: "false" };
    const asked = await openPhoneQuestions(prisma, loginId, devEnv);
    const untouched = await prisma.studentProfile.findUniqueOrThrow({ where: { id: staffMade.profileId } });
    check(
      "GO3: a sign-up with a branch student's phone is asked about that record, and is not that student yet",
      loginId !== "" && loginId !== staffMade.userId && untouched.userId === staffMade.userId && asked.map((item) => item.recordId).join() === staffMade.profileId,
      JSON.stringify({ kind: signedUp.kind, asked: asked.length }),
    );
    const yes = await answerThatsMe(prisma, { userId: loginId, recordId: staffMade.profileId }, devEnv);
    const after = await prisma.studentProfile.findUniqueOrThrow({ where: { id: staffMade.profileId } });
    check(
      "GO3: That's me makes the record hers — the same record, code and local name (rule 4)",
      signedUp.kind === "user" &&
        yes.ok &&
        after.userId === loginId &&
        after.studentCode === before.studentCode &&
        after.firstName === before.firstName &&
        after.phone === before.phone,
      JSON.stringify({ kind: signedUp.kind }),
    );
    check(
      "GO3: the record keeps the names the branch typed; the sign-up's own names do not overwrite them",
      after.firstName === "Linked" && after.lastName === "Student" && (await prisma.user.findUniqueOrThrow({ where: { id: loginId } })).firstName === "Self",
    );
    // The link's audit rows are append-only: removed through the gate's maintenance path before the centre goes.
    await deleteAuditRows(prisma, { OR: [{ action: "account.link", entityId: staffMade.userId }, { actorUserId: loginId }] });
  }

  // Deleting the center takes its memberships with it; the person does not.
  await prisma.center.delete({ where: { id: centerA.id } });
  check(
    "Removing a center removes its memberships, never the person",
    (await prisma.membership.count({ where: { id: teacherInA.id } })) === 0 &&
      (await prisma.user.count({ where: { id: teacher.id } })) === 1,
  );

  await checkExperiences();

  // AA14 (U1): search finds real matches only.
  personSearchPureCases(check);
  await personSearchCases(prisma, check);
  newStudentCases(check);
  await importStudyCases(prisma, check);
  await addedTogetherCases(prisma, check);

  // AA9 (T3, T7): Import from Excel, and no student photo anywhere.
  noStudentPhotoCases(check);
  await peopleImportCases(prisma, check);

  // GO1 (D-GO1-7): guardian consent on a branch's own record.
  await staffConsentCases(prisma, check);
}

main()
  .catch((error) => {
    console.error(error);
    failures += 1;
  })
  .finally(async () => {
    await cleanup();
    await prisma.$disconnect();
    if (failures > 0) {
      console.error(`\n${failures} people check(s) failed.`);
      process.exit(1);
    }
    console.log("\nAll people checks passed.");
  });
