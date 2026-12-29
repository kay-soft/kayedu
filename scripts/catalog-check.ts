/**
 * Global academic catalog check — the M13 acceptance gate, extended at R8:
 * "a centre can pick, rename-for-itself (in each language) and price a catalog
 *  entry without touching the canonical row; only a platform admin can write a
 *  global row, by direct call, and a referenced entry cannot be hard-deleted;
 *  a deactivated entry leaves every picker but keeps resolving in history;
 *  every catalog entry renders correctly in both locales; the suggestion queue
 *  no longer exists; a class set to FIXED inherits its system's default and can
 *  override it per class and per session; and snapshot-at-payment-time is
 *  provably unchanged."
 *
 * AA4 (D-AA4-1 … 10) — the grades are one list shared by every education
 * system; a subject is offered in every grade and system unless the branch
 * limits it (`CenterSubjectScope`, `isOffered`); a branch's default price and
 * cut sit on its pick of a system; a new branch starts with the shared grades;
 * and the AA4 migration's own mapping rule is run, read-only, over the names
 * the databases held.
 *
 * Run with:  npm run check:catalog
 *
 * Exercises the real `lib/db/catalog.ts` (a centre's view) and
 * `lib/db/catalog-admin.ts` (the platform admin's writes) functions — the same
 * ones the settings/admin Server Actions call — against two throwaway centres
 * sharing one canonical catalog, plus `lib/db/payments.ts`'s real
 * `recordPayment` to prove the session-level centre-cut override is honoured
 * and that `CatalogEducationSystem.defaultFixedCenterShare` is never re-read
 * once a class/session already carries its own value.
 *
 * `CatalogEducationSystem`/`CatalogGrade`/`CatalogSubject` are global (no
 * centerId) — they don't cascade away with the throwaway centres, so this
 * script cleans up its own catalog fixtures (and their platform audit rows) by
 * name prefix, the same way `classes-check.ts` does.
 *
 * It needs a reachable database and cleans up after itself.
 */
import { catalogRequestCases } from "./lib/bug4-cases.ts";
import { sameJson } from "./lib/same-json.ts";
import { gatePrisma } from "./lib/gate-db.ts";
import { deleteAuditRows } from "./lib/audit-maintenance.ts";
import { readdirSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { type Role } from "@prisma/client";
import { scopedWith } from "../lib/db/scoped.ts";
import { scopedData, scopedFindById, scopedWhere } from "../lib/db/tenant-scope.ts";
import {
  CATALOG_NAME_MAX,
  backfillLegacyName,
  catalogLabel,
  catalogLabelWithSelection,
  catalogNameKey,
  compareGradeOrder,
  containsArabicScript,
  nextInGradeOrder,
  scopeAllows,
  scopeLists,
  scopeRows,
  SHARED_GRADE_COUNT,
} from "../lib/catalog.ts";
import {
  centerEducationSystemById,
  centerGradeById,
  centerSubjects,
  countSubjectsLimitedTo,
  findSelectionById,
  isOffered,
  listCatalogEducationSystems,
  listCatalogGrades,
  listCatalogSubjects,
  nextGrade,
  pickStarterGrades,
  removeCatalogSelection,
  selectCatalogEntry,
  setCatalogSelectionActive,
  setSubjectScope,
  updateCatalogSelection,
} from "../lib/db/catalog.ts";
import {
  catalogEntryUsage,
  createCatalogEntry,
  deleteCatalogEntry,
  listCatalogAdminRows,
  moveCatalogGrade,
  reorderCatalogGrades,
  setCatalogEntryActive,
  updateCatalogEntry,
} from "../lib/db/catalog-admin.ts";
import { classListSelect } from "../lib/db/classes.ts";
import { sessionListSelect } from "../lib/db/sessions.ts";
import { discoverClassesForCenter } from "../lib/db/discover.ts";
import { recordPayment } from "../lib/db/payments.ts";
import {
  ensureDefaultPaymentMethods,
  listActivePaymentMethods,
} from "../lib/db/payment-methods.ts";
import { splitShare } from "../lib/money.ts";
import { buildCatalogFilter, buildCatalogPicker, subjectsOffered } from "../lib/catalog-picker.ts";
import { readSource } from "./lib/source.ts";

const prisma = await gatePrisma();

/** R1 fixture shape: a centre's first active payment method, created on demand. */
const fixtureMethodIds = new Map<string, string>();
async function fixtureMethodId(centerId: string): Promise<string> {
  const cached = fixtureMethodIds.get(centerId);
  if (cached) return cached;
  await ensureDefaultPaymentMethods(prisma, centerId);
  const [method] = await listActivePaymentMethods(prisma, centerId);
  fixtureMethodIds.set(centerId, method.id);
  return method.id;
}

const TEACHER_ROLE: Role = "TEACHER";

const SLUG_A = "catalog-check-a";
const SLUG_B = "catalog-check-b";
const SLUG_C = "catalog-check-c";
const CATALOG_PREFIX = "Catalog-Check";
/** AA4: fixture grades join the one shared list — after the real ones, so a reorder here never renumbers those. */
const FIXTURE_GRADE_ORDER = 900;

let failures = 0;

function check(name: string, passed: boolean, detail = "") {
  if (passed) {
    console.log(`  PASS  ${name}`);
  } else {
    failures += 1;
    console.error(`  FAIL  ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

async function cleanup() {
  const centers = await prisma.center.findMany({ where: { slug: { in: [SLUG_A, SLUG_B, SLUG_C] } }, select: { id: true } });
  if (centers.length > 0) await deleteAuditRows(prisma, { centerId: { in: centers.map((center) => center.id) } });
  await prisma.center.deleteMany({ where: { slug: { in: [SLUG_A, SLUG_B, SLUG_C] } } });
  // Y7 — reorder rows carry ids only (no nameEn): found by the throwaway admin who made them.
  const actors = await prisma.user.findMany({ where: { email: { startsWith: "catalog-check-" } }, select: { id: true } });
  if (actors.length > 0) {
    await deleteAuditRows(prisma, { action: "platform.catalog.reorder", actorUserId: { in: actors.map((user) => user.id) } });
  }
  // Platform audit rows for the entries this script made (the actor FK is
  // optional, so they would otherwise outlive the throwaway users).
  await deleteAuditRows(prisma, {
    action: { startsWith: "platform.catalog." },
    OR: [
      { after: { path: ["nameEn"], string_starts_with: CATALOG_PREFIX } },
      { before: { path: ["nameEn"], string_starts_with: CATALOG_PREFIX } },
    ],
  });
  await prisma.user.deleteMany({ where: { email: { startsWith: "catalog-check-" } } });
  // Global rows — cleaned up explicitly, same reasoning as classes-check.ts.
  await prisma.catalogSubject.deleteMany({ where: { nameEn: { startsWith: CATALOG_PREFIX } } });
  await prisma.catalogGrade.deleteMany({ where: { nameEn: { startsWith: CATALOG_PREFIX } } });
  await prisma.catalogEducationSystem.deleteMany({
    where: { nameEn: { startsWith: CATALOG_PREFIX } },
  });
}

const refused = (result: { ok: boolean; error?: string }, error: string) =>
  !result.ok && result.error === error;

/** Every `.ts`/`.tsx`/`.json`/`.sql` file under `dir`, skipping build output and dependencies. */
function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    if (entry === "node_modules" || entry === ".next" || entry === ".git") continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...sourceFiles(full));
    else if (/\.(ts|tsx|json|sql|prisma)$/.test(entry)) out.push(full);
  }
  return out;
}

/** Strips line and block comments so a static scan reads code, not prose. */
function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");
}

async function main() {
  await cleanup();
  console.log("Global academic catalog check");

  const centerA = await prisma.center.create({
    data: { slug: SLUG_A, name: "Catalog A", organization: { create: { name: "Catalog A" } } },
  });
  const centerB = await prisma.center.create({
    data: { slug: SLUG_B, name: "Catalog B", organization: { create: { name: "Catalog B" } } },
  });
  const admin = await prisma.user.create({
    data: {
      firstName: "Admin",
      lastName: "Check",
      email: "catalog-check-admin@kayedu.test",
      locale: "en",
      isPlatformAdmin: true,
    },
  });

  // ── 1. One canonical catalog, two independent centre picks ───────────────
  const system = await prisma.catalogEducationSystem.create({
    data: {
      nameAr: `${CATALOG_PREFIX} نظام`,
      nameEn: `${CATALOG_PREFIX} System`,
      defaultFixedCenterShare: 4_000, // 40 EGP
    },
  });
  const grade = await prisma.catalogGrade.create({
    data: {
      nameAr: `${CATALOG_PREFIX} صف`,
      nameEn: `${CATALOG_PREFIX} Grade`,
      sortOrder: FIXTURE_GRADE_ORDER,
    },
  });
  const subject = await prisma.catalogSubject.create({
    data: {
      nameAr: `${CATALOG_PREFIX} مادة`,
      nameEn: `${CATALOG_PREFIX} Subject`,
      gradeLinks: { create: { gradeId: grade.id } }, // U3 — deprecated since AA4: kept, never read
    },
  });

  const priced = (basePrice: number) => ({ basePrice, defaultShareType: null, defaultShareValue: null });
  const selectA = await selectCatalogEntry(prisma, centerA.id, "EDUCATION_SYSTEM", system.id, null, priced(12_000));
  check("Centre A selects the global education system", selectA.ok, JSON.stringify(selectA));

  const selectAAgain = await selectCatalogEntry(
    prisma,
    centerA.id,
    "EDUCATION_SYSTEM",
    system.id,
    null,
    priced(12_000),
  );
  check(
    "Selecting the same entry twice is refused as alreadySelected",
    !selectAAgain.ok && selectAAgain.error === "alreadySelected",
    JSON.stringify(selectAAgain),
  );

  const selectB = await selectCatalogEntry(prisma, centerB.id, "EDUCATION_SYSTEM", system.id, null, priced(9_000));
  check(
    "Centre B independently selects the same canonical entry",
    selectB.ok && selectA.ok && selectB.selectionId !== selectA.selectionId,
    JSON.stringify(selectB),
  );

  // ── 2. Rename-for-itself (per language) + price, without touching the
  //       canonical row ─────────────────────────────────────────────────────
  if (selectA.ok) {
    await updateCatalogSelection(prisma, selectA.selectionId, {
      displayNameAr: "اسم المركز أ",
      displayNameEn: "Centre A's Own Name",
      defaults: priced(15_000),
    });
  }
  const viewA = await centerEducationSystemById(prisma, centerA.id, system.id);
  check(
    "Centre A's own view reflects its rename (both languages) + price",
    viewA?.displayNameAr === "اسم المركز أ" &&
      viewA?.displayNameEn === "Centre A's Own Name" &&
      viewA?.basePrice === 15_000,
    JSON.stringify(viewA),
  );

  const viewB = await centerEducationSystemById(prisma, centerB.id, system.id);
  check(
    "Centre B's own selection is untouched by Centre A's rename",
    viewB?.displayNameAr === null && viewB?.displayNameEn === null && viewB?.basePrice === 9_000,
    JSON.stringify(viewB),
  );

  const canonicalAfterRename = await prisma.catalogEducationSystem.findUnique({
    where: { id: system.id },
  });
  check(
    "The canonical CatalogEducationSystem row itself is never written by a centre's rename",
    canonicalAfterRename?.nameAr === system.nameAr &&
      canonicalAfterRename?.nameEn === system.nameEn &&
      canonicalAfterRename?.defaultFixedCenterShare === 4_000,
    JSON.stringify(canonicalAfterRename),
  );

  // ── 3. Bilingual rendering: the resolver, locale by locale ──────────────
  const entry = { nameAr: system.nameAr, nameEn: system.nameEn };
  check(
    "catalogLabel renders the Arabic name in ar with no override",
    catalogLabel("ar", entry) === system.nameAr,
  );
  check(
    "catalogLabel renders the English name in en with no override",
    catalogLabel("en", entry) === system.nameEn,
  );
  const bothOverrides = { displayNameAr: "اسم المركز أ", displayNameEn: "Centre A's Own Name" };
  check(
    "catalogLabel uses each language's own override in that language",
    catalogLabel("ar", entry, bothOverrides) === "اسم المركز أ" &&
      catalogLabel("en", entry, bothOverrides) === "Centre A's Own Name",
  );
  const arOnly = { displayNameAr: "اسم عربي فقط", displayNameEn: null };
  const enOnly = { displayNameAr: null, displayNameEn: "English only" };
  check(
    "An Arabic-only override shows in the Arabic UI and never in the English UI",
    catalogLabel("ar", entry, arOnly) === "اسم عربي فقط" && catalogLabel("en", entry, arOnly) === system.nameEn,
  );
  check(
    "An English-only override shows in the English UI and never in the Arabic UI",
    catalogLabel("en", entry, enOnly) === "English only" && catalogLabel("ar", entry, enOnly) === system.nameAr,
  );
  check(
    "A blank or whitespace override is no override (falls back to the canonical name)",
    catalogLabel("ar", entry, { displayNameAr: "   ", displayNameEn: "" }) === system.nameAr &&
      catalogLabel("en", entry, { displayNameAr: "", displayNameEn: "  " }) === system.nameEn,
  );
  check(
    "catalogLabelWithSelection reads the override from a nested selections include, null-safe",
    catalogLabelWithSelection("ar", { ...entry, selections: [arOnly] }) === "اسم عربي فقط" &&
      catalogLabelWithSelection("en", { ...entry, selections: [arOnly] }) === system.nameEn &&
      catalogLabelWithSelection("en", { ...entry, selections: [] }) === system.nameEn &&
      catalogLabelWithSelection("en", null) === null,
  );

  // ── 4. Tenant boundary: a centre only resolves what it selected ─────────
  const gradeViewA = await centerGradeById(prisma, centerA.id, grade.id);
  check(
    "Centre A has not selected the grade — it resolves to nothing",
    gradeViewA === null,
  );
  const selectGradeA = await selectCatalogEntry(prisma, centerA.id, "GRADE", grade.id, null, null);
  check("Centre A can then select the grade", selectGradeA.ok, JSON.stringify(selectGradeA));
  const gradeViewAAfter = await centerGradeById(prisma, centerA.id, grade.id);
  check(
    "Once selected, Centre A resolves the grade by its catalog id",
    gradeViewAAfter?.id === grade.id,
  );

  // ── 5. R8: the suggestion queue is gone ─────────────────────────────────
  // (The M13 round-trip assertions — submit, appears in the queue, approve
  // creates the row, marked ACCEPTED, re-approve refused, reject creates
  // nothing — were removed with the queue; see docs/03-build-order.md R8.)
  check(
    "The generated client has no CatalogSuggestion model at all",
    !("catalogSuggestion" in prisma),
  );
  const tables = await prisma.$queryRaw<{ exists: boolean }[]>`
    SELECT to_regclass('public."CatalogSuggestion"') IS NOT NULL AS exists`;
  const types = await prisma.$queryRaw<{ exists: boolean }[]>`
    SELECT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'CatalogSuggestionStatus') AS exists`;
  const columns = await prisma.$queryRaw<{ column_name: string }[]>`
    SELECT column_name FROM information_schema.columns
    WHERE table_name = 'CenterCatalogSelection' AND column_name LIKE 'displayName%'
    ORDER BY column_name`;
  check(
    "The database has no CatalogSuggestion table or CatalogSuggestionStatus enum",
    tables[0].exists === false && types[0].exists === false,
  );
  check(
    "CenterCatalogSelection carries displayNameAr + displayNameEn and no plain displayName column",
    columns.map((row) => row.column_name).join(",") === "displayNameAr,displayNameEn",
    columns.map((row) => row.column_name).join(","),
  );

  // ── 6. R8: global writes are platform-admin only — by direct call ───────
  const spare = await prisma.catalogSubject.create({
    data: { nameAr: "احتياطي", nameEn: `${CATALOG_PREFIX} Spare`, gradeLinks: { create: { gradeId: grade.id } } },
  });

  const actors: { label: string; id: string }[] = [];
  for (const role of ["OWNER", "MANAGER", "RECEPTIONIST", "ACCOUNTANT", "TEACHER"] as Role[]) {
    const user = await prisma.user.create({
      data: {
        firstName: role,
        lastName: "Check",
        email: `catalog-check-${role.toLowerCase()}@kayedu.test`,
        locale: "en",
      },
    });
    await prisma.membership.create({
      data: scopedData(centerA.id, {
        userId: user.id,
        role,
        firstName: role,
        lastName: "Check",
        joinedAt: new Date(),
      }),
    });
    actors.push({ label: role, id: user.id });
  }
  const studentUser = await prisma.user.create({
    data: { firstName: "Student", lastName: "Check", email: "catalog-check-student@kayedu.test", locale: "en" },
  });
  await prisma.studentProfile.create({
    data: scopedData(centerA.id, {
      userId: studentUser.id,
      studentCode: "9201",
      firstName: "Student",
      lastName: "Check",
    }),
  });
  actors.push({ label: "STUDENT", id: studentUser.id });
  const parentUser = await prisma.user.create({
    data: { firstName: "Parent", lastName: "Check", email: "catalog-check-parent@kayedu.test", locale: "en" },
  });
  // F3: a parent is a FamilyLink to the student's account (ParentLink is no longer read).
  await prisma.familyLink.create({
    data: { parentUserId: parentUser.id, studentUserId: studentUser.id, source: "STUDENT_INVITE" },
  });
  actors.push({ label: "PARENT", id: parentUser.id });
  const plainUser = await prisma.user.create({
    data: { firstName: "Plain", lastName: "Check", email: "catalog-check-plain@kayedu.test", locale: "en" },
  });
  actors.push({ label: "signed-in user with no centre", id: plainUser.id });
  actors.push({ label: "unknown user id", id: "00000000-0000-0000-0000-000000000000" });
  actors.push({ label: "no user at all", id: "" });

  const globalCountsBefore = await Promise.all([
    prisma.catalogEducationSystem.count({ where: { nameEn: { startsWith: CATALOG_PREFIX } } }),
    prisma.catalogGrade.count({ where: { nameEn: { startsWith: CATALOG_PREFIX } } }),
    prisma.catalogSubject.count({ where: { nameEn: { startsWith: CATALOG_PREFIX } } }),
  ]);

  for (const actor of actors) {
    const results = [
      await createCatalogEntry(prisma, actor.id, "EDUCATION_SYSTEM", {
        nameAr: "ن",
        nameEn: `${CATALOG_PREFIX} Forbidden System`,
        defaultFixedCenterShare: 1_000,
      }),
      await createCatalogEntry(prisma, actor.id, "GRADE", {
        nameAr: "ص",
        nameEn: `${CATALOG_PREFIX} Forbidden Grade`,
      }),
      await createCatalogEntry(prisma, actor.id, "SUBJECT", {
        nameAr: "م",
        nameEn: `${CATALOG_PREFIX} Forbidden Subject`,
      }),
      await updateCatalogEntry(prisma, actor.id, "SUBJECT", subject.id, {
        nameAr: "تغيير",
        nameEn: `${CATALOG_PREFIX} Hijacked`,
      }),
      await updateCatalogEntry(prisma, actor.id, "EDUCATION_SYSTEM", system.id, {
        nameAr: system.nameAr,
        nameEn: system.nameEn,
        defaultFixedCenterShare: 1,
      }),
      await setCatalogEntryActive(prisma, actor.id, "SUBJECT", subject.id, false),
      await setCatalogEntryActive(prisma, actor.id, "GRADE", grade.id, false),
      await deleteCatalogEntry(prisma, actor.id, "SUBJECT", spare.id),
    ];
    check(
      `${actor.label} is refused every global write (create ×3, update ×2, deactivate ×2, delete) as forbidden`,
      results.every((result) => refused(result, "forbidden")),
      JSON.stringify(results.map((result) => (result.ok ? "ok" : result.error))),
    );
  }

  const globalCountsAfter = await Promise.all([
    prisma.catalogEducationSystem.count({ where: { nameEn: { startsWith: CATALOG_PREFIX } } }),
    prisma.catalogGrade.count({ where: { nameEn: { startsWith: CATALOG_PREFIX } } }),
    prisma.catalogSubject.count({ where: { nameEn: { startsWith: CATALOG_PREFIX } } }),
  ]);
  const subjectAfterRefusals = await prisma.catalogSubject.findUnique({ where: { id: subject.id } });
  const systemAfterRefusals = await prisma.catalogEducationSystem.findUnique({ where: { id: system.id } });
  const gradeAfterRefusals = await prisma.catalogGrade.findUnique({ where: { id: grade.id } });
  check(
    "…and no refused write changed anything: no row created, renamed, deactivated or deleted",
    JSON.stringify(globalCountsBefore) === JSON.stringify(globalCountsAfter) &&
      subjectAfterRefusals?.nameEn === subject.nameEn &&
      subjectAfterRefusals.active &&
      (await prisma.catalogSubjectGrade.count({ where: { subjectId: subject.id } })) === 1 &&
      gradeAfterRefusals?.active === true &&
      systemAfterRefusals?.defaultFixedCenterShare === 4_000 &&
      (await prisma.catalogSubject.findUnique({ where: { id: spare.id } })) !== null,
  );
  check(
    "…and a refused write leaves no audit row",
    (await prisma.auditLog.count({
      where: {
        action: { startsWith: "platform.catalog." },
        actorUserId: { in: actors.map((actor) => actor.id).filter((id) => id.length > 0) },
      },
    })) === 0,
  );

  // The platform admin, by contrast, can.
  const created = await createCatalogEntry(prisma, admin.id, "SUBJECT", {
    nameAr: "جبر",
    nameEn: `${CATALOG_PREFIX} Algebra`,
  });
  check("A platform admin can add a subject", created.ok, JSON.stringify(created));
  const createdRow = created.ok
    ? await prisma.catalogSubject.findUnique({ where: { id: created.id }, include: { gradeLinks: true } })
    : null;
  check(
    // AA4 (D-AA4-5), OLD -> NEW (listed): "linked to its grades through CatalogSubjectGrade" -> "offered everywhere, no link written".
    "…it is stored with both names and no grade at all: neither the deprecated links nor the deprecated gradeId is written",
    createdRow?.nameAr === "جبر" &&
      createdRow.nameEn === `${CATALOG_PREFIX} Algebra` &&
      createdRow.gradeLinks.length === 0 &&
      createdRow.gradeId === null,
  );
  const createdAudit = created.ok
    ? await prisma.auditLog.findFirst({ where: { action: "platform.catalog.create", entityId: created.id } })
    : null;
  check(
    "…and audited as platform.catalog.create with no before and the new row as after",
    createdAudit?.actorUserId === admin.id &&
      createdAudit.centerId === null &&
      createdAudit.entityType === "CatalogSubject" &&
      createdAudit.before === null &&
      (createdAudit.after as { nameEn?: string } | null)?.nameEn === `${CATALOG_PREFIX} Algebra`,
    JSON.stringify(createdAudit),
  );

  const systemCreated = await createCatalogEntry(prisma, admin.id, "EDUCATION_SYSTEM", {
    nameAr: "نظام جديد",
    nameEn: `${CATALOG_PREFIX} New System`,
    defaultFixedCenterShare: 5_000,
  });
  const systemCreatedRow = systemCreated.ok
    ? await prisma.catalogEducationSystem.findUnique({ where: { id: systemCreated.id } })
    : null;
  check(
    "A platform admin can add an education system with its default centre cut (piastres)",
    systemCreated.ok && systemCreatedRow?.defaultFixedCenterShare === 5_000,
    JSON.stringify(systemCreated),
  );

  if (created.ok) {
    const edited = await updateCatalogEntry(prisma, admin.id, "SUBJECT", created.id, {
      nameAr: "جبر متقدم",
      nameEn: `${CATALOG_PREFIX} Advanced Algebra`,
    });
    const editedAudit = await prisma.auditLog.findFirst({
      where: { action: "platform.catalog.update", entityId: created.id },
    });
    check(
      "A platform admin can edit both names; the audit row carries before and after",
      edited.ok &&
        (editedAudit?.before as { nameEn?: string } | null)?.nameEn === `${CATALOG_PREFIX} Algebra` &&
        (editedAudit?.after as { nameEn?: string } | null)?.nameEn === `${CATALOG_PREFIX} Advanced Algebra`,
      JSON.stringify(editedAudit),
    );
  }
  if (systemCreated.ok) {
    await updateCatalogEntry(prisma, admin.id, "EDUCATION_SYSTEM", systemCreated.id, {
      nameAr: "نظام جديد",
      nameEn: `${CATALOG_PREFIX} New System`,
      defaultFixedCenterShare: 6_500,
    });
    check(
      "…and an education system's defaultFixedCenterShare",
      (await prisma.catalogEducationSystem.findUnique({ where: { id: systemCreated.id } }))
        ?.defaultFixedCenterShare === 6_500,
    );
    const badShare = await updateCatalogEntry(prisma, admin.id, "EDUCATION_SYSTEM", systemCreated.id, {
      nameAr: "نظام جديد",
      nameEn: `${CATALOG_PREFIX} New System`,
      defaultFixedCenterShare: -5,
    });
    check("…a negative default share is refused as invalidShare", refused(badShare, "invalidShare"));
  }

  // ── 7. Both names are required (trimmed, 1..80) ─────────────────────────
  const bad = (names: { nameAr: string; nameEn: string }, kind: "EDUCATION_SYSTEM" | "GRADE" | "SUBJECT" = "SUBJECT") =>
    createCatalogEntry(prisma, admin.id, kind, names);
  check("An empty English name is refused (nameEnRequired)", refused(await bad({ nameAr: "س", nameEn: "" }), "nameEnRequired"));
  check("A whitespace-only English name is refused (nameEnRequired)", refused(await bad({ nameAr: "س", nameEn: "   " }), "nameEnRequired"));
  check("An empty Arabic name is refused (nameArRequired)", refused(await bad({ nameAr: "", nameEn: `${CATALOG_PREFIX} NoAr` }), "nameArRequired"));
  check("A whitespace-only Arabic name is refused (nameArRequired)", refused(await bad({ nameAr: "  ", nameEn: `${CATALOG_PREFIX} NoAr` }), "nameArRequired"));
  check(
    "…for an education system and a grade too",
    refused(await bad({ nameAr: "", nameEn: `${CATALOG_PREFIX} X` }, "EDUCATION_SYSTEM"), "nameArRequired") &&
      refused(await bad({ nameAr: "ص", nameEn: " " }, "GRADE"), "nameEnRequired"),
  );
  check(
    `A name over ${CATALOG_NAME_MAX} characters is refused in either language`,
    refused(await bad({ nameAr: "س", nameEn: `${CATALOG_PREFIX} ${"x".repeat(CATALOG_NAME_MAX)}` }), "nameEnTooLong") &&
      refused(await bad({ nameAr: "س".repeat(CATALOG_NAME_MAX + 1), nameEn: `${CATALOG_PREFIX} Long` }), "nameArTooLong"),
  );
  const padded = await bad({
    nameAr: `  ${"س".repeat(CATALOG_NAME_MAX)}  `,
    nameEn: `  ${CATALOG_PREFIX} ${"y".repeat(CATALOG_NAME_MAX - CATALOG_PREFIX.length - 1)}  `,
  });
  check("Surrounding whitespace is trimmed before the length rule (exactly 80 is fine)", padded.ok, JSON.stringify(padded));
  if (padded.ok) {
    check(
      "…and the stored names are the trimmed ones",
      padded.after.nameAr === "س".repeat(CATALOG_NAME_MAX) && !padded.after.nameEn.startsWith(" ") && !padded.after.nameEn.endsWith(" "),
    );
    await deleteCatalogEntry(prisma, admin.id, "SUBJECT", padded.id);
  }

  // ── 8. Duplicates are refused case-insensitively — subjects across the whole
  //       catalog (U3), systems among all systems, grades among all grades (AA4) ──
  const dupBase = await createCatalogEntry(prisma, admin.id, "SUBJECT", {
    nameAr: "هندسة",
    nameEn: `${CATALOG_PREFIX} Geometry`,
  });
  check("Fixture: a subject to collide with", dupBase.ok, JSON.stringify(dupBase));
  check(
    "The same English name in another case and spacing → duplicateNameEn",
    refused(
      await createCatalogEntry(prisma, admin.id, "SUBJECT", {
        nameAr: "اسم مختلف",
        nameEn: `  ${CATALOG_PREFIX.toLowerCase()}   GEOMETRY `,
      }),
      "duplicateNameEn",
    ),
  );
  check(
    "The same Arabic name (different English) → duplicateNameAr",
    refused(
      await createCatalogEntry(prisma, admin.id, "SUBJECT", {
        nameAr: " هندسة ",
        nameEn: `${CATALOG_PREFIX} Geometry Two`,
      }),
      "duplicateNameAr",
    ),
  );
  check(
    "U3: subject names are unique across the catalog, in English and in Arabic",
    refused(
      await createCatalogEntry(prisma, admin.id, "SUBJECT", { nameAr: "هندسة جديدة", nameEn: `${CATALOG_PREFIX} geometry` }),
      "duplicateNameEn",
    ) &&
      refused(
        await createCatalogEntry(prisma, admin.id, "SUBJECT", { nameAr: "هندسة", nameEn: `${CATALOG_PREFIX} Geometry Three` }),
        "duplicateNameAr",
      ),
  );
  if (dupBase.ok) {
    check(
      "Saving an entry with its own unchanged names is not a duplicate of itself",
      (
        await updateCatalogEntry(prisma, admin.id, "SUBJECT", dupBase.id, {
          nameAr: "هندسة",
          nameEn: `${CATALOG_PREFIX} Geometry`,
        })
      ).ok,
    );
    check(
      "Renaming a subject to another subject's name is refused",
      refused(
        await updateCatalogEntry(prisma, admin.id, "SUBJECT", dupBase.id, {
          nameAr: "جبر متقدم",
          nameEn: `${CATALOG_PREFIX} Advanced Algebra`,
        }),
        "duplicateNameEn",
      ),
    );

    // AA4 (D-AA4-5), OLD -> NEW (listed): a subject's grade links decided where
    // it is offered -> nothing in the catalog does; an old link is left alone.
    await prisma.catalogSubjectGrade.create({ data: { subjectId: dupBase.id, gradeId: grade.id } });
    const relabelled = await updateCatalogEntry(prisma, admin.id, "SUBJECT", dupBase.id, {
      nameAr: "هندسة",
      nameEn: `${CATALOG_PREFIX} Geometry`,
    });
    check(
      "AA4: saving a subject neither reads nor writes the deprecated grade links",
      relabelled.ok && (await prisma.catalogSubjectGrade.findMany({ where: { subjectId: dupBase.id } })).map((link) => link.gradeId).join() === grade.id,
      JSON.stringify(relabelled),
    );
    // "…audited with the grade links before and after" was deleted with approval at AA13 (item 6).
    const linkAudit = await prisma.auditLog.findFirst({
      where: { action: "platform.catalog.update", entityId: dupBase.id },
      orderBy: { createdAt: "desc" },
    });
    check(
      "AA4: what is audited for a subject is its names and state — no grade links",
      !("gradeIds" in ((linkAudit?.before ?? {}) as object)) && !("gradeIds" in ((linkAudit?.after ?? {}) as object)),
      JSON.stringify(linkAudit),
    );

    await setCatalogEntryActive(prisma, admin.id, "SUBJECT", dupBase.id, false);
    check(
      "A deactivated subject still blocks its name",
      refused(
        await createCatalogEntry(prisma, admin.id, "SUBJECT", {
          nameAr: "هندسة أخرى",
          nameEn: `${CATALOG_PREFIX} GEOMETRY`,
        }),
        "duplicateNameEn",
      ),
    );
  }
  check(
    "Education systems are unique among all systems, and grades among all grades (AA4: one list)",
    refused(
      await createCatalogEntry(prisma, admin.id, "EDUCATION_SYSTEM", {
        nameAr: "اسم آخر",
        nameEn: `${CATALOG_PREFIX} SYSTEM`,
      }),
      "duplicateNameEn",
    ) &&
      refused(
        await createCatalogEntry(prisma, admin.id, "GRADE", {
          nameAr: `${CATALOG_PREFIX} صف`,
          nameEn: `${CATALOG_PREFIX} Another Grade`,
        }),
        "duplicateNameAr",
      ),
  );
  check(
    "catalogNameKey is the one comparison: case, inner whitespace and edges are ignored",
    catalogNameKey("  Maths   Plus ") === catalogNameKey("maths plus") && catalogNameKey("a") !== catalogNameKey("b"),
  );

  // ── 9. Deleting: blocked while referenced, allowed when free ────────────
  // (one reference kind at a time, so each blocker is shown to count)
  const mkSubject = (tag: string) =>
    createCatalogEntry(prisma, admin.id, "SUBJECT", { nameAr: `مادة ${tag}`, nameEn: `${CATALOG_PREFIX} Del ${tag}` });
  const teacherB = await prisma.user.create({
    data: { firstName: "T", lastName: "CatalogB", email: "catalog-check-teacher-b@kayedu.test", locale: "en" },
  });
  await prisma.membership.create({
    data: scopedData(centerB.id, {
      userId: teacherB.id,
      role: TEACHER_ROLE,
      firstName: "T",
      lastName: "CatalogB",
      joinedAt: new Date(),
    }),
  });
  const roomB = await prisma.room.create({ data: scopedData(centerB.id, { name: "Room 1" }) });

  // 9a. a centre's selection
  const delSel = await mkSubject("sel");
  if (delSel.ok) {
    const picked = await selectCatalogEntry(prisma, centerB.id, "SUBJECT", delSel.id, null, null);
    const blocked = await deleteCatalogEntry(prisma, admin.id, "SUBJECT", delSel.id);
    check(
      "Delete is blocked while a centre has picked the entry, naming the count (centres: 1)",
      refused(blocked, "inUse") && !blocked.ok && blocked.usage?.centres === 1 && blocked.usage.classes === 0,
      JSON.stringify(blocked),
    );
    check("…and the row survives the refused delete", (await prisma.catalogSubject.findUnique({ where: { id: delSel.id } })) !== null);
    if (picked.ok) await removeCatalogSelection(prisma, picked.selectionId);
    const freed = await deleteCatalogEntry(prisma, admin.id, "SUBJECT", delSel.id);
    check("Once nothing references it, the same delete succeeds", freed.ok, JSON.stringify(freed));
    check("…and the row is gone", (await prisma.catalogSubject.findUnique({ where: { id: delSel.id } })) === null);
    const deleteAudit = await prisma.auditLog.findFirst({
      where: { action: "platform.catalog.delete", entityId: delSel.id },
    });
    check(
      "…audited as platform.catalog.delete with the row as before and no after",
      (deleteAudit?.before as { nameEn?: string } | null)?.nameEn === `${CATALOG_PREFIX} Del sel` && deleteAudit?.after === null,
      JSON.stringify(deleteAudit),
    );
    check(
      "Deleting what no longer exists is notFound",
      refused(await deleteCatalogEntry(prisma, admin.id, "SUBJECT", delSel.id), "notFound"),
    );
  }

  // 9b. a class
  const delClass = await mkSubject("class");
  if (delClass.ok) {
    const classRef = await prisma.classGroup.create({
      data: scopedData(centerB.id, {
        startDate: new Date("2026-01-01"), endDate: new Date("2027-12-31"), // R4 fixture shape: a class period is required
        teacherId: teacherB.id,
        subjectId: delClass.id,
        roomId: roomB.id,
        price: 10_000,
      }),
    });
    const blocked = await deleteCatalogEntry(prisma, admin.id, "SUBJECT", delClass.id);
    check(
      "Delete is blocked while a class uses the entry (classes: 1)",
      refused(blocked, "inUse") && !blocked.ok && blocked.usage?.classes === 1 && blocked.usage.centres === 0,
      JSON.stringify(blocked),
    );
    check(
      "…and the class keeps its subject (no silent SET NULL)",
      (await prisma.classGroup.findUnique({ where: { id: classRef.id } }))?.subjectId === delClass.id,
    );
    await prisma.classGroup.delete({ where: { id: classRef.id } });
    check("…delete succeeds once the class is gone", (await deleteCatalogEntry(prisma, admin.id, "SUBJECT", delClass.id)).ok);
  }

  // 9c. a one-time session
  const delSession = await mkSubject("session");
  if (delSession.ok) {
    const oneOff = await prisma.session.create({
      data: scopedData(centerB.id, {
        classGroupId: null,
        title: "One-off",
        isManual: true,
        subjectId: delSession.id,
        teacherId: teacherB.id,
        roomId: roomB.id,
        date: new Date("2026-02-02T00:00:00.000Z"),
        startTime: "10:00",
        endTime: "11:00",
      }),
    });
    const blocked = await deleteCatalogEntry(prisma, admin.id, "SUBJECT", delSession.id);
    check(
      "Delete is blocked while a one-time session names the entry (sessions: 1)",
      refused(blocked, "inUse") && !blocked.ok && blocked.usage?.sessions === 1,
      JSON.stringify(blocked),
    );
    await prisma.session.delete({ where: { id: oneOff.id } });
    check("…delete succeeds once the session is gone", (await deleteCatalogEntry(prisma, admin.id, "SUBJECT", delSession.id)).ok);
  }

  // 9d. a student profile and classes (grades); a deprecated link never blocks
  const delGrade = await createCatalogEntry(prisma, admin.id, "GRADE", {
    nameAr: "صف للحذف",
    nameEn: `${CATALOG_PREFIX} Del Grade`,
  });
  if (delGrade.ok) {
    const studentUserB = await prisma.user.create({
      data: { firstName: "S", lastName: "CatalogB", email: "catalog-check-student-b@kayedu.test", locale: "en" },
    });
    const profile = await prisma.studentProfile.create({
      data: scopedData(centerB.id, {
        userId: studentUserB.id,
        studentCode: "9202",
        firstName: "S",
        lastName: "CatalogB",
        gradeId: delGrade.id,
      }),
    });
    const child = await createCatalogEntry(prisma, admin.id, "SUBJECT", {
      nameAr: "فرعي",
      nameEn: `${CATALOG_PREFIX} Del Child`,
    });
    if (child.ok) await prisma.catalogSubjectGrade.create({ data: { subjectId: child.id, gradeId: delGrade.id } });
    const blocked = await deleteCatalogEntry(prisma, admin.id, "GRADE", delGrade.id);
    check(
      "Delete is blocked while a student has the grade (students: 1)",
      refused(blocked, "inUse") && !blocked.ok && blocked.usage?.students === 1 && blocked.usage.classes === 0,
      JSON.stringify(blocked),
    );
    await prisma.studentProfile.delete({ where: { id: profile.id } });
    const classOnGrade = await prisma.classGroup.create({
      data: scopedData(centerB.id, {
        startDate: new Date("2026-01-01"), endDate: new Date("2027-12-31"),
        teacherId: teacherB.id,
        gradeId: delGrade.id,
        roomId: roomB.id,
        price: 10_000,
      }),
    });
    const blockedByClass = await deleteCatalogEntry(prisma, admin.id, "GRADE", delGrade.id);
    check(
      "…blocked while a class uses the grade (classes: 1)",
      refused(blockedByClass, "inUse") && !blockedByClass.ok && blockedByClass.usage?.classes === 1,
      JSON.stringify(blockedByClass),
    );
    await prisma.classGroup.delete({ where: { id: classOnGrade.id } });
    // OLD -> NEW (listed): a CatalogSubjectGrade link blocked the delete -> links are deprecated and go with the grade.
    check(
      "…and deleted once nothing uses it: a deprecated subject link does not block it, and goes with it",
      (await deleteCatalogEntry(prisma, admin.id, "GRADE", delGrade.id)).ok &&
        (await prisma.catalogSubjectGrade.count({ where: { gradeId: delGrade.id } })) === 0 &&
        (!child.ok || (await deleteCatalogEntry(prisma, admin.id, "SUBJECT", child.id)).ok),
    );
  }
  await prisma.user.update({ where: { id: studentUser.id }, data: { educationSystemId: system.id } });
  await prisma.studentProfile.updateMany({ where: scopedWhere(centerA.id, { userId: studentUser.id }), data: { educationSystemId: system.id } });
  const usedSystem = await catalogEntryUsage(prisma, "EDUCATION_SYSTEM", system.id);
  check(
    "An education system's usage counts its picks, and (AA4) the students who study it: their branch record and their account",
    usedSystem.centres === 2 && usedSystem.students === 2,
    JSON.stringify(usedSystem),
  );
  check(
    "…so deleting it is refused",
    refused(await deleteCatalogEntry(prisma, admin.id, "EDUCATION_SYSTEM", system.id), "inUse"),
  );

  // ── 10. Deselecting cleans up a centre's own selection only ─────────────
  const gradeSelectionA = await findSelectionById(prisma, centerA.id, selectGradeA.ok ? selectGradeA.selectionId : "");
  check("Centre A's grade selection is scoped to Centre A", Boolean(gradeSelectionA));
  if (gradeSelectionA) await removeCatalogSelection(prisma, gradeSelectionA.id);
  check(
    "After deselecting, Centre A no longer resolves the grade",
    (await centerGradeById(prisma, centerA.id, grade.id)) === null,
  );
  check(
    "The canonical CatalogGrade row survives a centre deselecting it",
    (await prisma.catalogGrade.findUnique({ where: { id: grade.id } })) !== null,
  );

  // ── 11. FIXED centre-cut: per-education-system default, config-time only ─
  const teacherUser = await prisma.user.create({
    data: { firstName: "T", lastName: "Catalog", email: "catalog-check-teacher-a@kayedu.test", locale: "en" },
  });
  await prisma.membership.create({
    data: scopedData(centerA.id, {
      userId: teacherUser.id,
      role: TEACHER_ROLE,
      firstName: "T",
      lastName: "Catalog",
      joinedAt: new Date(),
    }),
  });
  const room = await prisma.room.create({ data: scopedData(centerA.id, { name: "Room 1" }) });

  // A class configured FIXED, inheriting the system's default at the moment
  // it was created (the UI's prefill — this row is what "inherited" means in
  // the database: the class's own centerShareValue equals the default at
  // configuration time, and nothing keeps them linked afterwards).
  const classGroup = await prisma.classGroup.create({
    data: scopedData(centerA.id, {
      startDate: new Date("2026-01-01"), endDate: new Date("2027-12-31"), // R4 fixture shape: a class period is required
      teacherId: teacherUser.id,
      subjectId: subject.id,
      gradeId: grade.id,
      educationSystemId: system.id,
      roomId: room.id,
      price: 10_000,
      centerShareType: "FIXED",
      centerShareValue: system.defaultFixedCenterShare, // 4,000 — inherited
    }),
  });

  // Changing the system's default afterwards must move zero existing classes.
  // (Through the admin write path, as a platform admin would.)
  await updateCatalogEntry(prisma, admin.id, "EDUCATION_SYSTEM", system.id, {
    nameAr: system.nameAr,
    nameEn: system.nameEn,
    defaultFixedCenterShare: 9_999,
  });
  const classAfterDefaultChange = await prisma.classGroup.findUnique({ where: { id: classGroup.id } });
  check(
    "Changing a system's defaultFixedCenterShare moves zero existing classes",
    classAfterDefaultChange?.centerShareValue === 4_000,
    `got ${classAfterDefaultChange?.centerShareValue}`,
  );

  // ── 12. Per-session override — recordPayment prefers it over the class ──
  const studentUser2 = await prisma.user.create({
    data: { firstName: "S", lastName: "Catalog", locale: "en" },
  });
  const studentProfile = await prisma.studentProfile.create({
    data: scopedData(centerA.id, {
      userId: studentUser2.id,
      studentCode: "9101",
      firstName: "S",
      lastName: "Catalog",
    }),
  });

  const sessionInheriting = await prisma.session.create({
    data: scopedData(centerA.id, {
      classGroupId: classGroup.id,
      teacherId: teacherUser.id,
      roomId: room.id,
      date: new Date("2026-01-05T00:00:00.000Z"),
      startTime: "16:00",
      endTime: "17:00",
      priceSnapshot: 10_000,
      // centerShareType/centerShareValue left null — inherits the class.
    }),
  });
  const sessionOverridden = await prisma.session.create({
    data: scopedData(centerA.id, {
      classGroupId: classGroup.id,
      teacherId: teacherUser.id,
      roomId: room.id,
      date: new Date("2026-01-06T00:00:00.000Z"),
      startTime: "16:00",
      endTime: "17:00",
      priceSnapshot: 10_000,
      centerShareType: "PERCENTAGE",
      centerShareValue: 50, // overrides the class's FIXED 4,000
    }),
  });

  const attendeeInheriting = await prisma.sessionAttendee.create({
    data: scopedData(centerA.id, {
      sessionId: sessionInheriting.id,
      studentProfileId: studentProfile.id,
      attendanceStatus: "PRESENT",
      recordedBy: teacherUser.id,
    }),
  });
  const attendeeOverridden = await prisma.sessionAttendee.create({
    data: scopedData(centerA.id, {
      sessionId: sessionOverridden.id,
      studentProfileId: studentProfile.id,
      attendanceStatus: "PRESENT",
      recordedBy: teacherUser.id,
    }),
  });

  const methodId = await fixtureMethodId(centerA.id);
  const paymentInheriting = await prisma.$transaction((tx) =>
    recordPayment(tx, centerA.id, attendeeInheriting.id, methodId, teacherUser.id, { historicalBackfill: true }),
  );
  const expectedInheriting = splitShare(10_000, "FIXED", 4_000);
  check(
    "A session with no override freezes the class's own FIXED cut",
    paymentInheriting.ok &&
      paymentInheriting.payment.centerShareSnapshot === expectedInheriting.centerShare,
    JSON.stringify(paymentInheriting),
  );

  const methodId2 = await fixtureMethodId(centerA.id);
  const paymentOverridden = await prisma.$transaction((tx) =>
    recordPayment(tx, centerA.id, attendeeOverridden.id, methodId2, teacherUser.id, { historicalBackfill: true }),
  );
  const expectedOverridden = splitShare(10_000, "PERCENTAGE", 50);
  check(
    "A session's own override wins over the class's cut when recording a payment",
    paymentOverridden.ok &&
      paymentOverridden.payment.centerShareSnapshot === expectedOverridden.centerShare &&
      expectedOverridden.centerShare !== expectedInheriting.centerShare,
    JSON.stringify(paymentOverridden),
  );

  // ── 13. A rename propagates to every live read, per language ────────────
  // Class lists, session lists and Discover all resolve this centre's own
  // `CenterCatalogSelection` names. Nothing in this schema freezes a catalog
  // entry's name (unlike `priceSnapshot` for money), so every one of these is
  // a live join and must reflect a rename immediately — in the language it
  // was written in, and only that one.
  const selectSubjectA = await selectCatalogEntry(
    prisma,
    centerA.id,
    "SUBJECT",
    subject.id,
    { displayNameEn: "Centre A's Physics" },
    null,
  );
  check("Centre A selects the subject and renames it in English", selectSubjectA.ok, JSON.stringify(selectSubjectA));

  // Centre B gets its own class referencing the *same* global subject,
  // never selected (let alone renamed) at Centre B.
  const classGroupB = await prisma.classGroup.create({
    data: scopedData(centerB.id, {
      startDate: new Date("2026-01-01"), endDate: new Date("2027-12-31"), // R4 fixture shape: a class period is required
      teacherId: teacherB.id,
      subjectId: subject.id,
      roomId: roomB.id,
      price: 10_000,
    }),
  });

  const classListRowA = await prisma.classGroup.findFirst({
    where: { id: classGroup.id },
    select: classListSelect(centerA.id),
  });
  check(
    "Centre A's own class-list read resolves its English rename in the English UI",
    catalogLabelWithSelection("en", classListRowA?.subject ?? null) === "Centre A's Physics",
    catalogLabelWithSelection("en", classListRowA?.subject ?? null) ?? "null",
  );
  check(
    "…and shows the canonical Arabic name in the Arabic UI (no Arabic override yet)",
    catalogLabelWithSelection("ar", classListRowA?.subject ?? null) === subject.nameAr,
    catalogLabelWithSelection("ar", classListRowA?.subject ?? null) ?? "null",
  );

  if (selectSubjectA.ok) {
    await updateCatalogSelection(prisma, selectSubjectA.selectionId, {
      displayNameAr: "فيزياء المركز أ",
      displayNameEn: "Centre A's Physics",
    });
  }
  const renamedRowA = await prisma.classGroup.findFirst({
    where: { id: classGroup.id },
    select: classListSelect(centerA.id),
  });
  check(
    "Renaming it in Arabic too: the Arabic UI shows the Arabic override, the English UI keeps the English one",
    catalogLabelWithSelection("ar", renamedRowA?.subject ?? null) === "فيزياء المركز أ" &&
      catalogLabelWithSelection("en", renamedRowA?.subject ?? null) === "Centre A's Physics",
  );

  const classListRowB = await prisma.classGroup.findFirst({
    where: { id: classGroupB.id },
    select: classListSelect(centerB.id),
  });
  check(
    "Centre B's read of the same global subject shows the canonical names in both locales — Centre A's renames never leak",
    catalogLabelWithSelection("en", classListRowB?.subject ?? null) === subject.nameEn &&
      catalogLabelWithSelection("ar", classListRowB?.subject ?? null) === subject.nameAr,
  );

  // AA13 (B2, D-AA13-3): the scoped helpers' flat `.name` is in the page's
  // language — the context's `locale` — whatever language the account remembers.
  const inLanguage = (locale: string) =>
    scopedWith(prisma, { center: { id: centerA.id }, locale, role: "MANAGER", isPlatformAdmin: false, settings: null });
  const [listedAr, listedEn, oneAr, systemsAr, gradesAr] = await Promise.all([
    inLanguage("ar").subjects.list(),
    inLanguage("en").subjects.list(),
    inLanguage("ar").subjects.findById(subject.id),
    inLanguage("ar").educationSystems.list(),
    inLanguage("ar").grades.list(),
  ]);
  check(
    "AA13: a branch's catalog names follow the page's language — list and findById, systems, grades and subjects",
    listedAr.find((row) => row.id === subject.id)?.name === "فيزياء المركز أ" &&
      listedEn.find((row) => row.id === subject.id)?.name === "Centre A's Physics" &&
      oneAr?.name === "فيزياء المركز أ" &&
      systemsAr.every((row) => row.name === catalogLabel("ar", row, row)) &&
      gradesAr.every((row) => row.name === catalogLabel("ar", row, row)),
  );
  // Where sign-in lands, the settings that show and edit the preference, and a
  // person's language copied to a new person row — never a name on screen.
  const MAY_READ_REMEMBERED_LOCALE = [
    "app/[locale]/(auth)/actions.ts",
    "app/[locale]/account/page.tsx",
    "lib/db/approvals.ts",
    // GO3, approved 25 Dec 2026: "Wrong person" copies the language to the new
    // person's record. Only for that copy — any other read here needs a new approval.
    "lib/db/student-phone.ts",
  ];
  const rememberedReaders = ["app", "lib", "components"]
    .flatMap((entry) => sourceFiles(join(process.cwd(), entry)))
    .filter((file) => /\.tsx?$/.test(file) && /\buser[!?]?\.locale\b/.test(stripComments(readSource(file))))
    .map((file) => relative(process.cwd(), file).split(sep).join("/"));
  check(
    "AA13: no name is resolved by the account's remembered User.locale; the contexts carry next-intl's locale (static)",
    rememberedReaders.every((file) => MAY_READ_REMEMBERED_LOCALE.includes(file)) &&
      /const \{ locale \} = ctx;/.test(readSource(join(process.cwd(), "lib/db/scoped.ts"))) &&
      ["lib/auth/tenant.ts", "lib/auth/workspace-context.ts"].every((file) => /getLocale\(\),\s*\]\);/.test(readSource(join(process.cwd(), file)))),
    rememberedReaders.join(", "),
  );

  const sessionListRowsA = await prisma.session.findMany({
    where: { id: sessionInheriting.id },
    select: sessionListSelect(centerA.id),
  });
  check(
    "Centre A's own session-list read resolves the same renames through the class, per language",
    catalogLabelWithSelection("en", sessionListRowsA[0]?.classGroup?.subject ?? null) === "Centre A's Physics" &&
      catalogLabelWithSelection("ar", sessionListRowsA[0]?.classGroup?.subject ?? null) === "فيزياء المركز أ",
  );

  const discoverRowsA = await discoverClassesForCenter(prisma, centerA.id);
  const discoverRowA = discoverRowsA.find((row) => row.id === classGroup.id);
  check(
    "Discover resolves Centre A's own renames for Centre A's class, per language",
    Boolean(discoverRowA) &&
      catalogLabelWithSelection("en", discoverRowA?.subject ?? null) === "Centre A's Physics" &&
      catalogLabelWithSelection("ar", discoverRowA?.subject ?? null) === "فيزياء المركز أ",
  );

  if (selectSubjectA.ok) {
    await updateCatalogSelection(prisma, selectSubjectA.selectionId, { displayNameAr: null, displayNameEn: null });
  }
  const clearedRowA = await prisma.classGroup.findFirst({
    where: { id: classGroup.id },
    select: classListSelect(centerA.id),
  });
  check(
    "Clearing both fields reverts to the canonical names; blank input is stored as null",
    catalogLabelWithSelection("en", clearedRowA?.subject ?? null) === subject.nameEn &&
      catalogLabelWithSelection("ar", clearedRowA?.subject ?? null) === subject.nameAr &&
      (await centerSubjects(prisma, centerA.id)).every((row) => row.displayNameAr === null && row.displayNameEn === null),
  );
  if (selectSubjectA.ok) {
    await updateCatalogSelection(prisma, selectSubjectA.selectionId, { displayNameAr: "   ", displayNameEn: "" });
    const blankStored = await prisma.centerCatalogSelection.findUnique({ where: { id: selectSubjectA.selectionId } });
    check("…whitespace and empty strings are normalised to null, not stored", blankStored?.displayNameAr === null && blankStored.displayNameEn === null);
    await updateCatalogSelection(prisma, selectSubjectA.selectionId, {
      displayNameAr: "فيزياء المركز أ",
      displayNameEn: "Centre A's Physics",
    });
  }

  // ── 14. Deactivating hides an entry from pickers, never from history ────
  const deactivated = await setCatalogEntryActive(prisma, admin.id, "SUBJECT", subject.id, false);
  check("A platform admin deactivates the subject Centre A's class uses", deactivated.ok, JSON.stringify(deactivated));
  const deactivateAudit = await prisma.auditLog.findFirst({
    where: { action: "platform.catalog.deactivate", entityId: subject.id },
  });
  check(
    "…audited as platform.catalog.deactivate with active true → false",
    (deactivateAudit?.before as { active?: boolean } | null)?.active === true &&
      (deactivateAudit?.after as { active?: boolean } | null)?.active === false,
    JSON.stringify(deactivateAudit),
  );
  check(
    "Deactivating twice is refused (alreadyInState)",
    refused(await setCatalogEntryActive(prisma, admin.id, "SUBJECT", subject.id, false), "alreadyInState"),
  );
  check(
    "The deactivated subject is gone from the picker/filter list (listCatalogSubjects, active only)…",
    !(await listCatalogSubjects(prisma)).some((row) => row.id === subject.id),
  );
  check(
    "…but still in the full list the admin screen reads",
    (await listCatalogSubjects(prisma, false)).some((row) => row.id === subject.id) &&
      (await listCatalogAdminRows(prisma, "SUBJECT")).some((row) => row.id === subject.id && row.active === false),
  );
  const pickAfter = await selectCatalogEntry(prisma, centerB.id, "SUBJECT", subject.id, null, null);
  check("A centre cannot pick a deactivated entry (notFound)", !pickAfter.ok && pickAfter.error === "notFound", JSON.stringify(pickAfter));
  const centreViews = await centerSubjects(prisma, centerA.id);
  const retiredView = centreViews.find((row) => row.id === subject.id);
  check(
    "Centre A's own view still lists the pick, flagged catalogActive = false, so a picker can leave it out",
    Boolean(retiredView) && retiredView?.catalogActive === false && retiredView.active === true,
    JSON.stringify(retiredView),
  );
  check(
    "…a picker built the way scoped().subjects.list({ active: true }) is (pick active AND entry active) excludes it",
    !centreViews.filter((row) => row.active && row.catalogActive).some((row) => row.id === subject.id),
  );
  const historyRow = await prisma.classGroup.findFirst({
    where: { id: classGroup.id },
    select: classListSelect(centerA.id),
  });
  check(
    "History still resolves: the class list shows the deactivated subject with Centre A's renames",
    catalogLabelWithSelection("en", historyRow?.subject ?? null) === "Centre A's Physics" &&
      catalogLabelWithSelection("ar", historyRow?.subject ?? null) === "فيزياء المركز أ",
  );
  const sessionHistory = await prisma.session.findMany({
    where: { id: sessionInheriting.id },
    select: sessionListSelect(centerA.id),
  });
  check(
    "…and so does the session list",
    catalogLabelWithSelection("en", sessionHistory[0]?.classGroup?.subject ?? null) === "Centre A's Physics",
  );
  const discoverAfter = (await discoverClassesForCenter(prisma, centerA.id)).find((row) => row.id === classGroup.id);
  check(
    "…and a Discover card for the existing class (it renders; the subject filter list no longer offers it)",
    Boolean(discoverAfter) && catalogLabelWithSelection("en", discoverAfter?.subject ?? null) === "Centre A's Physics",
  );
  check(
    "A deactivated entry cannot be hard-deleted while in use — the admin is pointed at Deactivate (inUse)",
    refused(await deleteCatalogEntry(prisma, admin.id, "SUBJECT", subject.id), "inUse"),
  );
  const reactivated = await setCatalogEntryActive(prisma, admin.id, "SUBJECT", subject.id, true);
  check(
    "Reactivating returns it to the picker list",
    reactivated.ok && (await listCatalogSubjects(prisma)).some((row) => row.id === subject.id),
  );
  // A deactivated grade and system behave the same way.
  await setCatalogEntryActive(prisma, admin.id, "GRADE", grade.id, false);
  await setCatalogEntryActive(prisma, admin.id, "EDUCATION_SYSTEM", system.id, false);
  check(
    "Deactivated grades and education systems also leave their picker lists",
    !(await listCatalogGrades(prisma)).some((row) => row.id === grade.id) &&
      !(await listCatalogEducationSystems(prisma)).some((row) => row.id === system.id),
  );
  check(
    "…while Centre A's view of the system it picked still resolves",
    (await centerEducationSystemById(prisma, centerA.id, system.id))?.catalogActive === false,
  );
  await setCatalogEntryActive(prisma, admin.id, "GRADE", grade.id, true);
  await setCatalogEntryActive(prisma, admin.id, "EDUCATION_SYSTEM", system.id, true);

  // ── 15. Cross-centre isolation on the money-adjacent rows above ─────────
  check(
    "Centre B cannot read Centre A's ClassGroup by id",
    (await scopedFindById(prisma.classGroup, centerB.id, classGroup.id)) === null,
  );
  check(
    "Centre B cannot read Centre A's Session by id",
    (await scopedFindById(prisma.session, centerB.id, sessionOverridden.id)) === null,
  );
  const selectionsInB = await prisma.centerCatalogSelection.findMany({ where: { centerId: centerB.id } });
  check(
    "Centre B's catalog selections hold only its own rows, none carrying Centre A's renames",
    selectionsInB.every((row) => row.centerId === centerB.id) &&
      selectionsInB.every((row) => row.displayNameAr === null && row.displayNameEn === null),
  );

  // ── 16. The migration's backfill rule (Arabic-script detection) ─────────
  // Pure function first…
  const cp = (codePoint: number) => String.fromCodePoint(codePoint);
  const samples: { text: string | null; ar: string | null; en: string | null }[] = [
    { text: "الرياضيات", ar: "الرياضيات", en: null },
    { text: "Maths", ar: null, en: "Maths" },
    { text: "  Grade 10  ", ar: null, en: "Grade 10" },
    { text: "Maths رياضيات", ar: "Maths رياضيات", en: null }, // any Arabic-script character wins
    { text: cp(0x0750), ar: cp(0x0750), en: null }, // Arabic Supplement
    { text: cp(0x08a0), ar: cp(0x08a0), en: null }, // Arabic Extended-A
    { text: cp(0xfb50), ar: cp(0xfb50), en: null }, // Presentation Forms-A
    { text: cp(0xfefb), ar: cp(0xfefb), en: null }, // Presentation Forms-B
    { text: "Français é ü 日本語", ar: null, en: "Français é ü 日本語" }, // other scripts are not Arabic
    { text: cp(0x0663), ar: cp(0x0663), en: null }, // an Arabic-Indic digit lives in the Arabic block
    { text: "   ", ar: null, en: null },
    { text: "", ar: null, en: null },
    { text: null, ar: null, en: null },
  ];
  check(
    "backfillLegacyName splits a legacy name by Arabic script (13 samples, all five Unicode ranges)",
    samples.every((sample) => {
      const got = backfillLegacyName(sample.text);
      return got.displayNameAr === sample.ar && got.displayNameEn === sample.en;
    }),
    JSON.stringify(samples.map((sample) => backfillLegacyName(sample.text))),
  );
  check(
    "containsArabicScript is false just outside each range edge",
    !containsArabicScript(String.fromCodePoint(0x05ff)) &&
      !containsArabicScript(String.fromCodePoint(0x0700)) &&
      !containsArabicScript(String.fromCodePoint(0x0780)) &&
      !containsArabicScript(String.fromCodePoint(0x08ff + 1)) &&
      !containsArabicScript(String.fromCodePoint(0xfb4f)) &&
      !containsArabicScript(String.fromCodePoint(0xfe00)) &&
      containsArabicScript(String.fromCodePoint(0x06ff)) &&
      containsArabicScript(String.fromCodePoint(0x08ff)) &&
      containsArabicScript(String.fromCodePoint(0xfdff)) &&
      containsArabicScript(String.fromCodePoint(0xfeff)),
  );

  // …then the actual SQL in the shipped migration, run over the same samples
  // in a temporary table, must agree with it.
  const migrationSql = readSource(
    join("prisma", "migrations", "20261016090000_r8_catalog_admin_bilingual_names", "migration.sql"));
  const updates = migrationSql.match(/UPDATE "CenterCatalogSelection"[\s\S]*?;/g) ?? [];
  check("The migration contains the two backfill UPDATE statements", updates.length === 2, `found ${updates.length}`);
  const sqlResult = await prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe(
      `CREATE TEMP TABLE r8_backfill ("id" int, "displayName" text, "displayNameAr" text, "displayNameEn" text) ON COMMIT DROP`,
    );
    for (const [index, sample] of samples.entries()) {
      await tx.$executeRawUnsafe(`INSERT INTO r8_backfill ("id", "displayName") VALUES ($1, $2)`, index, sample.text);
    }
    for (const statement of updates) {
      await tx.$executeRawUnsafe(statement.replace('"CenterCatalogSelection"', "r8_backfill"));
    }
    return tx.$queryRawUnsafe<{ id: number; displayNameAr: string | null; displayNameEn: string | null }[]>(
      `SELECT "id", "displayNameAr", "displayNameEn" FROM r8_backfill ORDER BY "id"`,
    );
  });
  check(
    "The migration's own UPDATE statements, run over those samples, give exactly what backfillLegacyName gives",
    sqlResult.length === samples.length &&
      sqlResult.every((row) => {
        const expected = backfillLegacyName(samples[row.id].text);
        return row.displayNameAr === expected.displayNameAr && row.displayNameEn === expected.displayNameEn;
      }),
    JSON.stringify(sqlResult),
  );

  // ── 17. AA4 — where a subject is offered, and the picker cascade ─────────
  // OLD -> NEW (listed): "a (grade, subject) pair is offered when both are picked
  // and CatalogSubjectGrade links them" -> "offered when the subject, grade and
  // system are picked and active and the branch's CenterSubjectScope allows it
  // (no rows = all)".
  console.log("\n17. AA4 — offered everywhere unless the branch limits it");
  const [offerSystemOne, offerSystemTwo] = await Promise.all(
    ["One", "Two"].map((tag) =>
      prisma.catalogEducationSystem.create({
        data: { nameAr: `${CATALOG_PREFIX} نظام ${tag}`, nameEn: `${CATALOG_PREFIX} Offer System ${tag}` },
      }),
    ),
  );
  const [offerGradeOne, offerGradeTwo] = await Promise.all(
    ["One", "Two"].map((tag, index) =>
      prisma.catalogGrade.create({
        data: { nameAr: `${CATALOG_PREFIX} صف ${tag}`, nameEn: `${CATALOG_PREFIX} Offer Grade ${tag}`, sortOrder: FIXTURE_GRADE_ORDER + 1 + index },
      }),
    ),
  );
  const offerSubject = await createCatalogEntry(prisma, admin.id, "SUBJECT", {
    nameAr: "مادة العرض",
    nameEn: `${CATALOG_PREFIX} Offer Subject`,
  });
  check("Fixture: a subject with no link to any grade", offerSubject.ok, JSON.stringify(offerSubject));
  if (offerSubject.ok) {
    const picks = {
      systemOne: await selectCatalogEntry(prisma, centerA.id, "EDUCATION_SYSTEM", offerSystemOne.id, null, null),
      systemTwo: await selectCatalogEntry(prisma, centerA.id, "EDUCATION_SYSTEM", offerSystemTwo.id, null, null),
      gradeOne: await selectCatalogEntry(prisma, centerA.id, "GRADE", offerGradeOne.id, null, null),
      gradeTwo: await selectCatalogEntry(prisma, centerA.id, "GRADE", offerGradeTwo.id, null, null),
      subject: await selectCatalogEntry(prisma, centerA.id, "SUBJECT", offerSubject.id, null, null),
    };
    const subjectPick = picks.subject.ok ? picks.subject.selectionId : "";
    const offered = (system: string | null, grade: string | null, centerId = centerA.id) =>
      isOffered(prisma, centerId, system, grade, offerSubject.id);
    /** One letter per place: system One/Two × grade One/Two, "1" = offered. */
    const grid = async () =>
      (
        await Promise.all([
          offered(offerSystemOne.id, offerGradeOne.id),
          offered(offerSystemOne.id, offerGradeTwo.id),
          offered(offerSystemTwo.id, offerGradeOne.id),
          offered(offerSystemTwo.id, offerGradeTwo.id),
        ])
      )
        .map((yes) => (yes ? "1" : "0"))
        .join("");
    check("Picked and not limited: offered in every grade and every system, with no CatalogSubjectGrade row", (await grid()) === "1111", await grid());
    check("…another centre that picked none of it → not offered (the pick is per centre)", !(await offered(offerSystemOne.id, offerGradeOne.id, centerB.id)));
    await setCatalogSelectionActive(prisma, subjectPick, false);
    check("…the centre switched its subject pick off → not offered", (await grid()) === "0000", await grid());
    await setCatalogSelectionActive(prisma, subjectPick, true);
    await setCatalogEntryActive(prisma, admin.id, "GRADE", offerGradeOne.id, false);
    check("…the platform deactivated one grade → only that grade is gone", (await grid()) === "0101", await grid());
    await setCatalogEntryActive(prisma, admin.id, "GRADE", offerGradeOne.id, true);
    await setCatalogEntryActive(prisma, admin.id, "EDUCATION_SYSTEM", offerSystemTwo.id, false);
    check("…the platform deactivated one system → only that system is gone", (await grid()) === "1100", await grid());
    await setCatalogEntryActive(prisma, admin.id, "EDUCATION_SYSTEM", offerSystemTwo.id, true);

    // The branch's own limit (D-AA4-6): grades and/or systems, per subject.
    const limit = (gradeIds: string[], educationSystemIds: string[], centerId = centerA.id) =>
      setSubjectScope(prisma, { centerId, actorUserId: teacherUser.id, selectionId: subjectPick, gradeIds, educationSystemIds });
    const byGrade = await limit([offerGradeOne.id], []);
    check("Limited to one grade: that grade in every system, the other nowhere", byGrade.ok && byGrade.changed && (await grid()) === "1010", await grid());
    const bySystem = await limit([], [offerSystemTwo.id]);
    check("Limited to one system: every grade of it, nothing elsewhere — the new limit replaces the old", bySystem.ok && (await grid()) === "0011", await grid());
    const byBoth = await limit([offerGradeOne.id], [offerSystemTwo.id]);
    check("Limited to a grade and a system: only the two together", byBoth.ok && (await grid()) === "0010", await grid());
    const scopeAudit = await prisma.auditLog.findMany({
      where: { centerId: centerA.id, action: "catalog.scope.update", entityId: subjectPick },
      orderBy: { createdAt: "asc" },
    });
    check(
      "Each change is one catalog.scope.update row with ids only: the subject, the grades and the systems, before and after",
      scopeAudit.length === 3 &&
        scopeAudit.every((row) => row.actorUserId === teacherUser.id) &&
        sameJson(scopeAudit[2].before, { subjectId: offerSubject.id, gradeIds: [], educationSystemIds: [offerSystemTwo.id] }) &&
        sameJson(scopeAudit[2].after, { subjectId: offerSubject.id, gradeIds: [offerGradeOne.id], educationSystemIds: [offerSystemTwo.id] }),
      JSON.stringify(scopeAudit.map((row) => [row.before, row.after])),
    );
    const same = await limit([offerGradeOne.id], [offerSystemTwo.id]);
    check(
      "Saving the same limit again changes nothing and audits nothing",
      same.ok && !same.changed && (await prisma.auditLog.count({ where: { centerId: centerA.id, action: "catalog.scope.update" } })) === 3,
    );
    check(
      "A grade or system the branch has not picked, and another branch's pick, are notFound — nothing written",
      refused(await limit([grade.id], []), "notFound") &&
        refused(await limit([], [system.id, "missing"]), "notFound") &&
        refused(await limit([], [], centerB.id), "notFound") &&
        (await grid()) === "0010",
    );
    check(
      "countSubjectsLimitedTo names what holds a grade or a system in place",
      (await countSubjectsLimitedTo(prisma, centerA.id, { gradeId: offerGradeOne.id })) === 1 &&
        (await countSubjectsLimitedTo(prisma, centerA.id, { gradeId: offerGradeTwo.id })) === 0 &&
        (await countSubjectsLimitedTo(prisma, centerB.id, { gradeId: offerGradeOne.id })) === 0,
    );

    // A live class keeps its place: the limit that would leave it out is refused.
    const limitedClass = await prisma.classGroup.create({
      data: scopedData(centerA.id, {
        startDate: new Date("2026-01-01"), endDate: new Date("2027-12-31"),
        teacherId: teacherUser.id,
        subjectId: offerSubject.id,
        gradeId: offerGradeOne.id,
        educationSystemId: offerSystemTwo.id,
        roomId: room.id,
        price: 10_000,
      }),
    });
    const outside = await limit([offerGradeTwo.id], []);
    check(
      "A limit that leaves out an ACTIVE class is refused with the count (scopeInUse, 1), and nothing is written",
      refused(outside, "scopeInUse") && !outside.ok && outside.classes === 1 && (await grid()) === "0010",
      JSON.stringify(outside),
    );
    check("…while a wider one is fine", (await limit([], [offerSystemTwo.id])).ok && (await grid()) === "0011");
    await prisma.classGroup.update({ where: { id: limitedClass.id }, data: { active: false } });
    check("…and once the class is inactive it no longer holds the limit", (await limit([offerGradeTwo.id], [])).ok && (await grid()) === "0101");
    check(
      "…the inactive class keeps its own subject, grade and system",
      sameJson(
        await prisma.classGroup.findUnique({ where: { id: limitedClass.id }, select: { subjectId: true, gradeId: true, educationSystemId: true } }),
        { subjectId: offerSubject.id, gradeId: offerGradeOne.id, educationSystemId: offerSystemTwo.id },
      ),
    );
    await prisma.classGroup.delete({ where: { id: limitedClass.id } });

    // The database holds the two rules of a limit row.
    const raw = async (gradeId: string | null, educationSystemId: string | null) => {
      try {
        await prisma.centerSubjectScope.create({ data: { centerId: centerA.id, subjectId: offerSubject.id, gradeId, educationSystemId } });
        return true;
      } catch {
        return false;
      }
    };
    check(
      "The database refuses a duplicate limit row (nulls compare equal) and a row that limits nothing",
      !(await raw(offerGradeTwo.id, null)) && !(await raw(null, null)),
    );
    await removeCatalogSelection(prisma, subjectPick);
    check(
      "Removing the subject's pick removes its limits: picked again, it is everywhere",
      (await prisma.centerSubjectScope.count({ where: { centerId: centerA.id, subjectId: offerSubject.id } })) === 0,
    );
    for (const pick of [picks.systemOne, picks.systemTwo, picks.gradeOne, picks.gradeTwo]) if (pick.ok) await removeCatalogSelection(prisma, pick.selectionId);
  }

  // D-AA4-10: the default cut sits on an education system's pick, whole or not at all.
  if (selectA.ok) {
    const cut = async (defaultShareType: "FIXED" | "PERCENTAGE" | null, defaultShareValue: number | null, selectionId = selectA.selectionId) => {
      try {
        await updateCatalogSelection(prisma, selectionId, { defaults: { basePrice: 15_000, defaultShareType, defaultShareValue } });
        return true;
      } catch {
        return false;
      }
    };
    const saved = await cut("PERCENTAGE", 20);
    const withCut = await centerEducationSystemById(prisma, centerA.id, system.id);
    check(
      "AA4: a branch's default price and cut are stored on its pick of the system, and are that branch's alone",
      saved && withCut?.basePrice === 15_000 && withCut.defaultShareType === "PERCENTAGE" && withCut.defaultShareValue === 20 &&
        (await centerEducationSystemById(prisma, centerB.id, system.id))?.defaultShareType === null,
      JSON.stringify(withCut),
    );
    const gradePick = await selectCatalogEntry(prisma, centerA.id, "GRADE", grade.id, null, null);
    check(
      "AA4: the database refuses half a cut, a percent above 100, a negative amount, and a cut on a grade's pick",
      !(await cut("FIXED", null)) && !(await cut(null, 10)) && !(await cut("PERCENTAGE", 101)) && !(await cut("FIXED", -1)) &&
        !(await cut("FIXED", 1_000, gradePick.ok ? gradePick.selectionId : "")),
    );
    if (gradePick.ok) await removeCatalogSelection(prisma, gradePick.selectionId);
    await cut(null, null);
  }

  // A new branch starts with the shared grades (the step `provisionBranch` and the seed run).
  {
    const centerC = await prisma.center.create({
      data: { slug: SLUG_C, name: "Catalog C", organization: { create: { name: "Catalog C" } } },
    });
    const activeGrades = (await prisma.catalogGrade.findMany({ where: { active: true } })).sort(compareGradeOrder);
    const added = await pickStarterGrades(prisma, centerC.id);
    const again = await pickStarterGrades(prisma, centerC.id);
    const started = await prisma.centerCatalogSelection.findMany({ where: { centerId: centerC.id }, orderBy: { createdAt: "asc" } });
    check(
      "AA4: a new branch starts with every active grade picked, in order, and no system or subject; doing it twice adds nothing",
      added === activeGrades.length && again === 0 && started.every((row) => row.kind === "GRADE" && row.active) &&
        started.map((row) => row.gradeId).join() === activeGrades.map((row) => row.id).join(),
      `${added} of ${activeGrades.length}, then ${again}`,
    );
    const platform = stripComments(readSource(join(process.cwd(), "lib", "db", "platform.ts")));
    check("AA4: …and creating a branch calls it, on the same transaction", /await pickStarterGrades\(tx, /.test(platform));
  }

  // The limit rule and the picker cascade, as pure functions (lib/catalog.ts, lib/catalog-picker.ts).
  const at = (gradeId: string | null, educationSystemId: string | null) => ({ gradeId, educationSystemId });
  check(
    "scopeRows: grades × systems; one side empty is all of it; both empty is no limit — and scopeLists reads them back",
    sameJson(scopeRows(["G1", "G2"], ["S1"]), [at("G1", "S1"), at("G2", "S1")]) &&
      sameJson(scopeRows(["G1", "G1"], []), [at("G1", null)]) &&
      sameJson(scopeRows([], ["S1"]), [at(null, "S1")]) &&
      scopeRows([], []).length === 0 &&
      sameJson(scopeLists(scopeRows(["G1", "G2"], ["S1", "S2"])), { gradeIds: ["G1", "G2"], educationSystemIds: ["S1", "S2"] }),
  );
  check(
    "scopeAllows: no limit allows anything; one row must fit both the grade and the system; a part not asked about cannot contradict",
    scopeAllows([], at("G9", "S9")) &&
      scopeAllows([at("G1", "S1"), at("G2", "S2")], at("G2", "S2")) &&
      !scopeAllows([at("G1", "S1"), at("G2", "S2")], at("G1", "S2")) &&
      scopeAllows([at("G1", "S1")], at(null, "S1")) &&
      !scopeAllows([at("G1", "S1")], at(null, "S2")),
  );
  const pick = (id: string, extra: Record<string, unknown> = {}) => ({ id, name: id, active: true, catalogActive: true, ...extra });
  const scopedPick = (id: string, scopes: { gradeId: string | null; educationSystemId: string | null }[], extra: Record<string, unknown> = {}) => ({
    ...pick(id, extra),
    scopes,
  });
  const pickerRows = {
    systems: [pick("S1"), pick("S2", { catalogActive: false })],
    grades: [pick("G1"), pick("G2", { active: false }), pick("G3")],
    subjects: [scopedPick("MATHS", []), scopedPick("PHYS", [at("G3", null)]), scopedPick("ART", [], { catalogActive: false })],
  };
  const picker = buildCatalogPicker(pickerRows, (name) => `${name}*`);
  check(
    "Picker: only what is offered (pick active and entry active) — the grades are the same whatever the system",
    picker.systems.map((option) => option.value).join() === "S1" &&
      picker.grades.map((option) => option.value).join() === "G1,G3" &&
      picker.subjects.map((option) => option.value).join() === "MATHS,PHYS",
    JSON.stringify(picker),
  );
  check(
    "Picker: a subject is listed for every grade and system but those its branch's limit leaves out",
    subjectsOffered(picker.subjects, "S1", "G1").map((option) => option.value).join() === "MATHS" &&
      subjectsOffered(picker.subjects, "S1", "G3").map((option) => option.value).join() === "MATHS,PHYS" &&
      subjectsOffered(picker.subjects, "", "").length === 2,
  );
  const editing = buildCatalogPicker(pickerRows, (name) => `${name}*`, { educationSystemId: "S2", gradeId: "G2", subjectId: "PHYS" });
  check(
    "Picker: an existing record keeps its own (no longer offered) system, grade and subject, labelled, and its subject stays listed for them",
    editing.systems.some((option) => option.value === "S2" && option.label === "S2*") &&
      editing.grades.some((option) => option.value === "G2" && option.label === "G2*") &&
      subjectsOffered(editing.subjects, "S2", "G2").some((option) => option.value === "PHYS") &&
      !subjectsOffered(editing.subjects, "S1", "G1").some((option) => option.value === "PHYS"),
    JSON.stringify(editing),
  );
  const filter = buildCatalogFilter(pickerRows, (name) => `${name}*`);
  check(
    "Filter: every pick, switched-off ones included, and never narrowed by a limit (an older class must stay findable)",
    filter.systems.length === 2 && filter.grades.length === 3 && subjectsOffered(filter.subjects, "S1", "G1").length === 3,
    JSON.stringify(filter),
  );

  // ── 21. AA4 — the migration's own mapping rule, old grade → shared grade ─
  console.log("\n21. AA4 — the migration's mapping rule, run read-only over the names the databases held");
  {
    const migration = readSource(
      join(process.cwd(), "prisma", "migrations", "20261216150000_aa4_shared_grades_systems_scopes", "migration.sql"),
    );
    const rule = migration.split("-- aa4:rule:start")[1]?.split("-- aa4:rule:end")[0]?.replace(/\bEND AS n,\s*$/, "END") ?? "";
    check("The rule is found between its markers", /^\s*CASE[\s\S]*END\s*$/.test(rule), rule.slice(-40));
    /** name, its place in its system, how many grades that system has, the shared grade expected. */
    const samples: [string, number, number, number | null][] = [
      // Egyptian National, 12 grades by stage — and dev's, which listed 15.
      ["Primary 1", 1, 12, 1], ["Primary 6", 6, 12, 6], ["Preparatory 1", 7, 12, 7], ["Preparatory 3", 9, 12, 9],
      ["Secondary 1", 10, 12, 10], ["Secondary 3", 12, 12, 12], ["Secondary 3", 3, 15, 12], ["Preparatory 1", 10, 15, 7],
      // Systems that list only some years: the name decides, never the position.
      ["Grade 9", 1, 4, 9], ["Grade 10", 2, 4, 10], ["Grade 12", 4, 4, 12], ["Year 9", 1, 3, 9], ["Year 11", 3, 3, 11],
      // Case and spacing.
      ["  grade   10 ", 1, 1, 10],
      // A name that says no year: the position, and only in a system of twelve.
      ["Senior year", 12, 12, 12], ["Senior year", 2, 4, null],
      // What is no school year maps to nothing and stays as it is.
      ["Grade 13", 1, 13, null], ["Grade 0", 1, 2, null], ["KG 1", 1, 2, null], ["Nursery 2", 1, 2, null], ["Primary 7", 7, 13, null], ["Batch 2026", 1, 1, null],
    ];
    const values = samples.map((_, index) => `($${index * 4 + 1}::text, 'system'::text, $${index * 4 + 2}::int, $${index * 4 + 3}::int, $${index * 4 + 4}::int)`).join(", ");
    const rows = await prisma.$queryRawUnsafe<{ place: number; n: number | null }[]>(
      `SELECT place, ${rule} AS n FROM (
         SELECT lower(regexp_replace(btrim(raw), '\\s+', ' ', 'g')) AS ken, system_id, pos, size, place FROM (VALUES ${values}) AS v(raw, system_id, pos, size, place)
       ) g ORDER BY place`,
      ...samples.flatMap(([name, pos, size], index) => [name, pos, size, index]),
    );
    const wrong = samples.flatMap(([name, pos, size, expected], index) => ((rows[index]?.n ?? null) === expected ? [] : [`${name} (${pos} of ${size}) → ${rows[index]?.n}, not ${expected}`]));
    check(`Each of the ${samples.length} names maps to the grade it says`, rows.length === samples.length && wrong.length === 0, wrong.join("; "));
  }

  // ── 19. Y7 (D-Y07), AA4 (D-AA4-1) — the one list of grades and nextGrade ──
  // OLD -> NEW (listed): "a grade belongs to an education system; nextGrade stays
  // inside the system" -> "grades are shared and ordered 1..12; nextGrade is the
  // next by sortOrder".
  console.log("\n19. Y7, AA4 — one list of grades shared by every education system, nextGrade");
  {
    const t0 = new Date("2026-01-01T00:00:00Z");
    const key = (id: string, sortOrder: number, minutes: number) => ({
      id,
      sortOrder,
      createdAt: new Date(t0.getTime() + minutes * 60_000),
    });
    const pure = [key("c", 3, 0), key("a", 1, 5), key("b2", 2, 9), key("b1", 2, 7)];
    check(
      "Pure order: sortOrder, then createdAt on a tie (never the name)",
      [...pure].sort(compareGradeOrder).map((row) => row.id).join() === "a,b1,b2,c",
    );
    check(
      "Pure next: the following grade, null for the last",
      nextInGradeOrder(pure, "a")?.id === "b1" && nextInGradeOrder(pure, "c") === null && nextInGradeOrder(pure, "missing") === null,
    );

    // The twelve, as the platform ships them.
    const shared = (await prisma.catalogGrade.findMany({ where: { NOT: { nameEn: { startsWith: CATALOG_PREFIX } } } })).sort(compareGradeOrder);
    const twelve = shared.slice(0, SHARED_GRADE_COUNT);
    check(
      "The list starts Grade 1 … Grade 12, numbered 1..12, in both languages, and no grade has a system",
      twelve.map((row) => `${row.sortOrder}:${row.nameEn}`).join() === Array.from({ length: 12 }, (_, index) => `${index + 1}:Grade ${index + 1}`).join() &&
        twelve[0].nameAr === "الصف الأول" && twelve[9].nameAr === "الصف العاشر" && twelve[11].nameAr === "الصف الثاني عشر" &&
        shared.every((row) => row.educationSystemId === null),
      twelve.map((row) => `${row.sortOrder}:${row.nameEn}`).join(),
    );
    check(
      "nextGrade walks them: Grade 1 → Grade 2 → … → Grade 12",
      (await Promise.all(twelve.slice(0, -1).map((row) => nextGrade(prisma, row.id)))).map((row) => row?.id).join() ===
        twelve.slice(1).map((row) => row.id).join(),
    );

    // Created "out of name order" on purpose: Grade 10 before Grade 2 by name, but created after it.
    const made: string[] = [];
    for (const n of [9, 10, 11, 12]) {
      const result = await createCatalogEntry(prisma, admin.id, "GRADE", {
        nameEn: `${CATALOG_PREFIX} Order Grade ${n}`,
        nameAr: `${CATALOG_PREFIX} صف الترتيب ${n}`,
      });
      if (result.ok) made.push(result.id);
    }
    const [g9, g10, g11, g12] = made;
    const order = async () => (await prisma.catalogGrade.findMany()).sort(compareGradeOrder).map((row) => row.id);
    /** Where the four sit, as a string of their numbers — everything before them left out. */
    const tail = async () => {
      const names = new Map([[g9, "9"], [g10, "10"], [g11, "11"], [g12, "12"]]);
      return (await order()).slice(-4).map((id) => names.get(id) ?? "?").join();
    };
    check("A new grade goes last in the list, whatever system it is meant for", made.length === 4 && (await tail()) === "9,10,11,12", await tail());
    check(
      "nextGrade: Grade 9 → Grade 10 → Grade 11 → Grade 12 → null",
      (await nextGrade(prisma, g9))?.id === g10 &&
        (await nextGrade(prisma, g10))?.id === g11 &&
        (await nextGrade(prisma, g11))?.id === g12 &&
        (await nextGrade(prisma, g12)) === null,
    );
    check("nextGrade of an unknown id is null", (await nextGrade(prisma, "00000000-0000-0000-0000-000000000000")) === null);

    // A deactivated grade keeps its place and is NOT skipped.
    await setCatalogEntryActive(prisma, admin.id, "GRADE", g10, false);
    check("nextGrade does not skip a deactivated grade (Grade 9 → the switched-off Grade 10)", (await nextGrade(prisma, g9))?.id === g10);
    await setCatalogEntryActive(prisma, admin.id, "GRADE", g10, true);

    // Up / down: a swap with the neighbour, audited with ids only. Only the
    // fixtures at the end ever move; the shared twelve keep their numbers.
    const reorders = { action: "platform.catalog.reorder", actorUserId: admin.id };
    const auditsBefore = await prisma.auditLog.count({ where: reorders });
    const before = await order();
    const upFirst = await moveCatalogGrade(prisma, admin.id, before[0], "up");
    const downLast = await moveCatalogGrade(prisma, admin.id, g12, "down");
    check("The first grade cannot move up, the last cannot move down (cannotMove)", refused(upFirst, "cannotMove") && refused(downLast, "cannotMove"));
    const moved = await moveCatalogGrade(prisma, admin.id, g11, "up");
    check(
      "Move up swaps with the neighbour: 9, 11, 10, 12 — and nextGrade follows the new order",
      moved.ok && moved.changed &&
        (await tail()) === "9,11,10,12" &&
        (await nextGrade(prisma, g9))?.id === g11 &&
        (await nextGrade(prisma, g10))?.id === g12,
      await tail(),
    );
    const movedOrder = await order();
    const reorderRows = await prisma.auditLog.findMany({ where: reorders, orderBy: { createdAt: "desc" } });
    // The per-system row's check was deleted with approval at AA13 (item 7): grades have one order and no system.
    check(
      "AA4: one platform.catalog.reorder row per change: no centre, every grade's id before and after, nothing else",
      reorderRows.length === auditsBefore + 1 &&
        reorderRows[0].centerId === null &&
        reorderRows[0].actorUserId === admin.id &&
        reorderRows[0].entityType === "CatalogGrade" &&
        sameJson(reorderRows[0].before, { gradeIds: before }) &&
        sameJson(reorderRows[0].after, { gradeIds: movedOrder }),
      JSON.stringify(reorderRows[0]?.after),
    );

    // The whole-order writer (the seed's): exact set only; the same order writes nothing.
    const rest = before.slice(0, -4);
    const mismatch = await reorderCatalogGrades(prisma, admin.id, [...rest, g9, g10, g11]);
    const duplicate = await reorderCatalogGrades(prisma, admin.id, [...rest, g9, g9, g10, g11]);
    check(
      "Reordering with a grade missing or repeated is refused (orderMismatch), nothing written",
      refused(mismatch, "orderMismatch") && refused(duplicate, "orderMismatch") && (await tail()) === "9,11,10,12",
    );
    const restored = await reorderCatalogGrades(prisma, admin.id, before);
    const again = await reorderCatalogGrades(prisma, admin.id, before);
    check(
      "Setting the order works, and setting the same order again is no write and no audit row",
      restored.ok && restored.changed && again.ok && !again.changed && (await order()).join() === before.join() &&
        (await prisma.auditLog.count({ where: reorders })) === auditsBefore + 2,
    );
    check(
      "…and the shared twelve are still numbered 1..12",
      (await prisma.catalogGrade.findMany({ where: { id: { in: twelve.map((row) => row.id) } } })).sort(compareGradeOrder).map((row) => row.sortOrder).join() ===
        "1,2,3,4,5,6,7,8,9,10,11,12",
    );

    // Only a platform admin, by direct call.
    const outsider = await prisma.user.create({
      data: { firstName: "Order", lastName: "Outsider", email: "catalog-check-y7-outsider@kayedu.test" },
    });
    check(
      "Reorder and move are platform-admin only by direct call (forbidden), nothing moved",
      refused(await moveCatalogGrade(prisma, outsider.id, g10, "up"), "forbidden") &&
        refused(await reorderCatalogGrades(prisma, outsider.id, [...rest, g12, g11, g10, g9]), "forbidden") &&
        (await order()).join() === before.join(),
    );

    // The admin list: one list, in order, with positions.
    const adminGrades = await listCatalogAdminRows(prisma, "GRADE");
    check(
      "The admin list shows every grade once, in order, with its position",
      adminGrades.map((row) => row.id).join() === before.join() && adminGrades.every((row, index) => row.position === index + 1),
    );
    const listed = (await listCatalogGrades(prisma, false)).map((row) => row.id);
    check("listCatalogGrades returns the grades in grade order, not by name", listed.join() === before.join());
  }

  // ── 18. Static: nothing of the suggestion queue, nothing reads displayName,
  //       no centre-side code writes a global row ────────────────────────────
  const root = process.cwd();
  const scanRoots = ["app", "lib", "components", "messages", "prisma", "supabase", "scripts", "proxy.ts"].map((entry) =>
    join(root, entry),
  );
  const files = scanRoots.flatMap((entry) => {
    try {
      return statSync(entry).isDirectory() ? sourceFiles(entry) : [entry];
    } catch {
      return [];
    }
  });
  const rel = (file: string) => relative(root, file).split(sep).join("/");
  const self = "scripts/catalog-check.ts";
  const isMigration = (file: string) => rel(file).startsWith("prisma/migrations/");
  const scannable = files.filter((file) => rel(file) !== self && !isMigration(file));

  const grepCode = (pattern: RegExp, within = scannable) =>
    within
      .filter((file) => !file.endsWith(".json") && !file.endsWith(".sql") ? pattern.test(stripComments(readSource(file))) : pattern.test(readSource(file)))
      .map(rel);

  check(
    "The static scan actually covers the codebase (not vacuously empty)",
    scannable.length > 150 && scannable.some((file) => rel(file) === "lib/catalog.ts") && scannable.some((file) => rel(file) === "messages/en.json"),
    `${scannable.length} files`,
  );
  const suggestionHits = grepCode(/CatalogSuggestion|catalogSuggestion/);
  check(
    "No CatalogSuggestion / catalogSuggestion anywhere in app, lib, components, messages, prisma schema/seed, supabase or scripts",
    suggestionHits.length === 0,
    suggestionHits.join(", "),
  );
  const suggestionFnHits = grepCode(/\b(suggestCatalogEntry\w*|createCatalogSuggestion|approveCatalogSuggestion|rejectCatalogSuggestion|listPendingCatalogSuggestions|catalogSuggestionSchema|catalogSuggestionIdSchema)\b/);
  check("No suggestion action, query or schema exists", suggestionFnHits.length === 0, suggestionFnHits.join(", "));

  // Z12 (D-Z12) added a *function* of the same name — lib/person-name.ts's
  // `displayName(person, locale)`, imported and called on every name display.
  // The dropped column can only be reached as a field: `.displayName`,
  // `displayName:` (select / data / where / a type), a quoted identifier
  // (`"displayName"` in raw SQL or JSON) or a destructured `{ …, displayName }`.
  // Those are what this flags, after removing imports from person-name.
  const columnShaped =
    /\.displayName\b|\bdisplayName\s*\??:|["'`]displayName["'`]|[{,]\s*displayName\s*[,}]/;
  const withoutResolverImports = (source: string) =>
    source.replace(/import\s*(?:type\s*)?\{[^}]*\}\s*from\s*["'][^"']*person-name(?:\.ts)?["'];?/g, "");
  const displayNameHits = scannable
    .filter((file) => {
      const source = readSource(file);
      const code = file.endsWith(".json") || file.endsWith(".sql") ? source : withoutResolverImports(stripComments(source));
      return columnShaped.test(code);
    })
    .map(rel);
  check(
    "Nothing reads or writes the dropped CenterCatalogSelection.displayName (comments aside)",
    displayNameHits.length === 0,
    displayNameHits.join(", "),
  );
  const schemaText = readSource(join(root, "prisma", "schema.prisma"));
  const selectionModel = schemaText.match(/model CenterCatalogSelection \{[\s\S]*?\n\}/)?.[0] ?? "";
  check(
    "schema.prisma: CenterCatalogSelection has displayNameAr + displayNameEn, no displayName; no suggestion model or enum",
    /displayNameAr\s+String\?/.test(selectionModel) &&
      /displayNameEn\s+String\?/.test(selectionModel) &&
      !/^\s*displayName\s/m.test(selectionModel) &&
      !/CatalogSuggestion/.test(schemaText) &&
      /enum CatalogEntryKind/.test(schemaText) &&
      /kind\s+CatalogEntryKind/.test(selectionModel),
  );

  const messageKeysWithSuggest: string[] = [];
  const walkKeys = (value: unknown, path: string) => {
    if (value && typeof value === "object") {
      for (const [key, child] of Object.entries(value)) {
        if (/suggest/i.test(key) && (path.startsWith("Settings.catalog") || path.startsWith("AdminCatalog"))) {
          messageKeysWithSuggest.push(`${path}.${key}`);
        }
        walkKeys(child, path ? `${path}.${key}` : key);
      }
    }
  };
  for (const locale of ["en", "ar"]) {
    walkKeys(JSON.parse(readSource(join(root, "messages", `${locale}.json`))), "");
  }
  check(
    "messages (en + ar): no suggestion keys under Settings.catalog or AdminCatalog",
    messageKeysWithSuggest.length === 0,
    messageKeysWithSuggest.join(", "),
  );

  const GLOBAL_WRITE = /\bcatalog(EducationSystem|Grade|Subject|SubjectGrade)\.(create|createMany|update|updateMany|upsert|delete|deleteMany)\b/;
  const runtimeCode = scannable.filter((file) => /^(app|lib|components)\//.test(rel(file)));
  const writers = grepCode(GLOBAL_WRITE, runtimeCode).filter((file) => file !== "lib/db/catalog-admin.ts");
  check(
    "Only lib/db/catalog-admin.ts writes a global catalog row in app/, lib/ or components/ — no centre-side code does",
    writers.length === 0,
    writers.join(", "),
  );
  const adminSource = stripComments(readSource(join(root, "lib", "db", "catalog-admin.ts")));
  const exportedWrites = [
    "createCatalogEntry",
    "updateCatalogEntry",
    "setCatalogEntryActive",
    "deleteCatalogEntry",
    // Y7 — the grade order writers.
    "reorderCatalogGrades",
    "moveCatalogGrade",
  ];
  check(
    "Every exported global write starts with the platform-admin check",
    exportedWrites.every((name) => {
      const body = adminSource.split(`export async function ${name}(`)[1]?.split("\nexport ")[0] ?? "";
      return /if \(!\(await isPlatformAdminUser\(db, actorUserId\)\)\) return \{ ok: false, error: "forbidden" \};/.test(body);
    }),
  );
  const adminActions = readSource(join(root, "app", "[locale]", "(admin)", "admin", "catalog", "actions.ts"));
  // Y7: five actions (move a grade up/down joined the four). BUG4 (note 18): six, with KayEdu's
  // answer to a branch's request. Still one requirePlatformAdmin() each.
  const actionCount = (adminActions.match(/export async function \w+Action/g) ?? []).length;
  check(
    "Every admin catalog Server Action calls requirePlatformAdmin() before anything else",
    actionCount === 6 && (adminActions.match(/await requirePlatformAdmin\(\)/g) ?? []).length === actionCount,
  );
  // AA4 — what the migration deprecated stays unread, and the one rule stays one.
  const subjectGradeReaders = grepCode(/\bcatalogSubjectGrade\b|\bgradeLinks\b|\bsubjectLinks\b/, runtimeCode);
  check("AA4: nothing in app/, lib/ or components/ reads or writes the deprecated CatalogSubjectGrade links", subjectGradeReaders.length === 0, subjectGradeReaders.join(", "));
  const settingsCutReaders = runtimeCode
    .filter((file) => /\bsettings\??\.defaultShare(Type|Value)\b|centerSettings[\s\S]{0,400}?defaultShare(Type|Value)/.test(stripComments(readSource(file))))
    .map(rel);
  check("AA4: nothing in app/, lib/ or components/ reads the deprecated CenterSettings default cut", settingsCutReaders.length === 0, settingsCutReaders.join(", "));
  const offeredDefs = grepCode(/export (async )?function isOffered\b/);
  check("AA4: isOffered is defined in exactly one place (lib/db/catalog.ts)", offeredDefs.join() === "lib/db/catalog.ts", offeredDefs.join(", "));
  const writesTheThree = ["app/[locale]/(center)/classes/actions.ts", "app/[locale]/(center)/approvals/request-actions.ts", "lib/db/class-sessions.ts", "lib/db/request-terms.ts"];
  const withoutTheRule = writesTheThree.filter((file) => !/\b(isOffered|requestCatalogRefusal|catalogRefusal)\(/.test(stripComments(readSource(join(root, file)))));
  check("AA4: a class, a one-time session, a request and an approval all pass it", withoutTheRule.length === 0, withoutTheRule.join(", "));
  const pickerFields = stripComments(readSource(join(root, "components", "center", "catalog-picker-fields.tsx")));
  const asked = ["educationSystemId", "gradeId", "subjectId"].map((name) => pickerFields.indexOf(`name="${name}"`));
  check("AA4: a class form asks System, then Grade, then Subject", asked.every((at) => at > 0) && asked[0] < asked[1] && asked[1] < asked[2], asked.join(", "));
  const nextGradeDefs = grepCode(/export (async )?function nextGrade\b/);
  check("nextGrade is defined in exactly one place (lib/db/catalog.ts)", nextGradeDefs.join() === "lib/db/catalog.ts", nextGradeDefs.join(", "));

  // ── 20. Y18 (D-Y18) — an education system's school-year end ──────────────
  console.log("\n20. Y18 — the school year's end, set by the platform admin only");
  {
    const names = { nameEn: `${CATALOG_PREFIX} Year End System`, nameAr: `${CATALOG_PREFIX} نظام نهاية العام` };
    const created = await createCatalogEntry(prisma, admin.id, "EDUCATION_SYSTEM", { ...names, yearEndMonth: 6, yearEndDay: 30 });
    const id = created.ok ? created.id : "";
    const stored = async () => prisma.catalogEducationSystem.findUnique({ where: { id }, select: { yearEndMonth: true, yearEndDay: true } });
    check("A system is created with a year end (30 June)", created.ok && (await stored())?.yearEndMonth === 6 && (await stored())?.yearEndDay === 30);
    const createAudit = created.ok
      ? await prisma.auditLog.findFirst({ where: { action: "platform.catalog.create", entityId: id } })
      : null;
    const after = (createAudit?.after ?? {}) as Record<string, unknown>;
    check("The create audit row carries the year end", after.yearEndMonth === 6 && after.yearEndDay === 30);
    check(
      "A half-set year end, or a day the month doesn't have, is refused (invalidYearEnd), nothing written",
      refused(await updateCatalogEntry(prisma, admin.id, "EDUCATION_SYSTEM", id, { ...names, yearEndMonth: 6, yearEndDay: null }), "invalidYearEnd") &&
        refused(await updateCatalogEntry(prisma, admin.id, "EDUCATION_SYSTEM", id, { ...names, yearEndMonth: null, yearEndDay: 30 }), "invalidYearEnd") &&
        refused(await updateCatalogEntry(prisma, admin.id, "EDUCATION_SYSTEM", id, { ...names, yearEndMonth: 4, yearEndDay: 31 }), "invalidYearEnd") &&
        refused(await updateCatalogEntry(prisma, admin.id, "EDUCATION_SYSTEM", id, { ...names, yearEndMonth: 13, yearEndDay: 1 }), "invalidYearEnd") &&
        (await stored())?.yearEndMonth === 6,
    );
    const leap = await updateCatalogEntry(prisma, admin.id, "EDUCATION_SYSTEM", id, { ...names, yearEndMonth: 2, yearEndDay: 29 });
    check("29 February is accepted (read as the 28th in a year without one)", leap.ok && (await stored())?.yearEndDay === 29);
    const cleared = await updateCatalogEntry(prisma, admin.id, "EDUCATION_SYSTEM", id, { ...names, yearEndMonth: null, yearEndDay: null });
    const clearAudit = await prisma.auditLog.findFirst({ where: { action: "platform.catalog.update", entityId: id }, orderBy: { createdAt: "desc" } });
    check(
      "Clearing both means no year end, audited before/after",
      cleared.ok && (await stored())?.yearEndMonth === null && (await stored())?.yearEndDay === null &&
        ((clearAudit?.before ?? {}) as Record<string, unknown>).yearEndMonth === 2 && ((clearAudit?.after ?? {}) as Record<string, unknown>).yearEndMonth === null,
    );
    const grade = await createCatalogEntry(prisma, admin.id, "GRADE", {
      nameEn: `${CATALOG_PREFIX} Year End Grade`,
      nameAr: `${CATALOG_PREFIX} صف نهاية العام`,
      yearEndMonth: 6,
      yearEndDay: 30,
    });
    check(
      "A grade or a subject never carries a year end (ignored for them)",
      grade.ok && grade.after.yearEndMonth === null && grade.after.yearEndDay === null,
    );
    await updateCatalogEntry(prisma, admin.id, "EDUCATION_SYSTEM", id, { ...names, yearEndMonth: 6, yearEndDay: 30 });
    const row = (await listCatalogAdminRows(prisma, "EDUCATION_SYSTEM")).find((entry) => entry.id === id);
    check("The admin list carries the year end", row?.yearEndMonth === 6 && row.yearEndDay === 30);

    const yearOutsider = await prisma.user.create({
      data: { firstName: "Year", lastName: "Outsider", email: "catalog-check-y18-outsider@kayedu.test" },
    });
    check(
      "Only a platform admin sets a year end, by direct call too (forbidden), nothing written",
      refused(await updateCatalogEntry(prisma, yearOutsider.id, "EDUCATION_SYSTEM", id, { ...names, yearEndMonth: 1, yearEndDay: 1 }), "forbidden") &&
        refused(await createCatalogEntry(prisma, yearOutsider.id, "EDUCATION_SYSTEM", { nameEn: `${CATALOG_PREFIX} Year End Other`, nameAr: `${CATALOG_PREFIX} آخر`, yearEndMonth: 1, yearEndDay: 1 }), "forbidden") &&
        (await stored())?.yearEndMonth === 6,
    );
    let halfRefused = false;
    try {
      await prisma.catalogEducationSystem.update({ where: { id }, data: { yearEndDay: null } });
    } catch {
      halfRefused = true;
    }
    check("The database CHECK refuses a half-set year end", halfRefused);
    const manager = readSource(join(root, "app", "[locale]", "(admin)", "admin", "catalog", "catalog-manager.tsx"));
    const adminActionsY18 = readSource(join(root, "app", "[locale]", "(admin)", "admin", "catalog", "actions.ts"));
    check(
      "The system form posts the month and the day; a refusal lands on the day field",
      /name="yearEndMonth"/.test(manager) && /name="yearEndDay"/.test(manager) && /case "invalidYearEnd":\s*return \{ fieldErrors: \{ yearEndDay: error \} \}/.test(adminActionsY18),
    );
    const yearEndWriters = grepCode(/yearEnd(Month|Day)\s*[:,]/, scannable.filter((file) => /^(app|lib|components)\//.test(rel(file)) && !/\.(json|sql)$/.test(file)))
      .filter((file) => /catalogEducationSystem\.(create|update)/.test(readSource(join(root, file))));
    check("Only lib/db/catalog-admin.ts writes a year end", yearEndWriters.join() === "lib/db/catalog-admin.ts", yearEndWriters.join(", "));
  }
}

main()
  .then(() => catalogRequestCases(prisma, check))
  .catch((error) => {
    console.error(error);
    failures += 1;
  })
  .finally(async () => {
    await cleanup();
    await prisma.$disconnect();
    if (failures > 0) {
      console.error(`\n${failures} catalog check(s) failed.`);
      process.exit(1);
    }
    console.log("\nAll catalog checks passed.");
  });
