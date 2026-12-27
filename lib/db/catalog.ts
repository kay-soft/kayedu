import type {
  CatalogEntryKind,
  Prisma,
  PrismaClient,
  ShareType,
} from "@prisma/client";

import {
  compareGradeOrder,
  nextInGradeOrder,
  normalizeCatalogName,
  scopeAllows,
  scopeLists,
  scopeRows,
  type CatalogNameOverride,
  type ScopeTarget,
  type SubjectScope,
} from "../catalog.ts";
import { writeAuditRow } from "./audit-row.ts";
import { WRITE_TRANSACTION_OPTIONS } from "./session-lifecycle.ts";

/**
 * The global academic catalog, as a *centre* sees it (M13, docs/01-data-model.md
 * "Academic catalog layer"). `CatalogEducationSystem`/`CatalogGrade`/
 * `CatalogSubject` carry no `centerId` — they are platform-owned reference
 * data, and since R8 **nothing in this file writes one**: a centre's own view
 * of them lives entirely on `CenterCatalogSelection` (its pick, plus its own
 * per-language display names and price). The only code that writes a global
 * row is `lib/db/catalog-admin.ts`, and every function there re-checks that the
 * acting user is a platform admin.
 */

type Db = PrismaClient | Prisma.TransactionClient;

const KIND: Record<"EDUCATION_SYSTEM" | "GRADE" | "SUBJECT", CatalogEntryKind> = {
  EDUCATION_SYSTEM: "EDUCATION_SYSTEM",
  GRADE: "GRADE",
  SUBJECT: "SUBJECT",
};

// ── Platform-wide catalog reads (no centerId — genuinely global rows) ──────
// `activeOnly` (the default) is what every picker, Discover filter and the
// centre's "add" list use: a deactivated entry never appears there. Anything
// that must still *resolve* a deactivated entry (history, a class that already
// uses it) reads through the centre's own selection views below instead.

export function listCatalogEducationSystems(db: Db, activeOnly = true) {
  return db.catalogEducationSystem.findMany({
    where: activeOnly ? { active: true } : undefined,
    orderBy: [{ active: "desc" }, { nameEn: "asc" }],
  });
}

/** The one list of grades (AA4, D-AA4-1), in order — never by name: "Grade 10" is not before "Grade 2". */
export function listCatalogGrades(db: Db, activeOnly = true) {
  return db.catalogGrade.findMany({
    where: activeOnly ? { active: true } : undefined,
    omit: { educationSystemId: true },
    orderBy: [{ active: "desc" }, { sortOrder: "asc" }, { createdAt: "asc" }, { id: "asc" }],
  });
}

/**
 * Y7 (D-Y07), AA4 — **the one "next grade" helper**: the grade right after
 * `gradeId` in the one shared list (`sortOrder`, then `createdAt`, then `id` —
 * `compareGradeOrder`), or null for the last one (or an unknown id). A
 * platform-wide read of global rows (no `centerId`). It does **not** skip a
 * deactivated grade — the caller decides whether the next grade is on offer
 * (Promote students refuses when it is not).
 */
export async function nextGrade(db: Db, gradeId: string) {
  return nextInGradeOrder(await db.catalogGrade.findMany({ omit: { educationSystemId: true } }), gradeId);
}

/** Every subject once (U3). AA4: offered with every grade and system, unless a branch limits it. */
export function listCatalogSubjects(db: Db, activeOnly = true) {
  return db.catalogSubject.findMany({
    where: activeOnly ? { active: true } : undefined,
    omit: { gradeId: true },
    orderBy: [{ active: "desc" }, { nameEn: "asc" }],
  });
}

// ── A centre's own selections, joined with the catalog entry ──────────────

/** The part of a view every kind shares. `active` is the centre's pick; `catalogActive` is the platform's flag on the entry itself. */
type CenterEntryBase = CatalogNameOverride & {
  selectionId: string;
  nameAr: string;
  nameEn: string;
  /** The centre switched this pick off (its own `CenterCatalogSelection.active`). */
  active: boolean;
  /** The platform has not deactivated the underlying entry. A deactivated one still resolves for history but is never offered in a picker. */
  catalogActive: boolean;
};

export type CenterEducationSystemView = CenterEntryBase & {
  id: string; // the CatalogEducationSystem id — what ClassGroup.educationSystemId stores
  /** The branch's default price per session, piastres; null or 0 = none. */
  basePrice: number | null;
  /** AA4 (T20) — the branch's default cut for this system; both null = the catalog's amount below. */
  defaultShareType: ShareType | null;
  defaultShareValue: number | null;
  /** The catalog's own fixed amount (M13), piastres; 0 = none. */
  defaultFixedCenterShare: number;
};

function systemView(
  row: Prisma.CenterCatalogSelectionGetPayload<{ include: { educationSystem: true } }>,
): CenterEducationSystemView {
  return {
    selectionId: row.id,
    id: row.educationSystem!.id,
    nameAr: row.educationSystem!.nameAr,
    nameEn: row.educationSystem!.nameEn,
    displayNameAr: row.displayNameAr,
    displayNameEn: row.displayNameEn,
    basePrice: row.basePrice,
    defaultShareType: row.defaultShareType,
    defaultShareValue: row.defaultShareValue,
    defaultFixedCenterShare: row.educationSystem!.defaultFixedCenterShare,
    active: row.active,
    catalogActive: row.educationSystem!.active,
  };
}

export async function centerEducationSystems(
  db: Db,
  centerId: string,
): Promise<CenterEducationSystemView[]> {
  const rows = await db.centerCatalogSelection.findMany({
    where: { centerId, kind: KIND.EDUCATION_SYSTEM },
    include: { educationSystem: true },
    orderBy: [{ active: "desc" }, { createdAt: "asc" }],
  });
  return rows.filter((row) => row.educationSystem).map(systemView);
}

export async function centerEducationSystemById(
  db: Db,
  centerId: string,
  catalogId: string,
): Promise<CenterEducationSystemView | null> {
  const row = await db.centerCatalogSelection.findFirst({
    where: { centerId, kind: KIND.EDUCATION_SYSTEM, educationSystemId: catalogId },
    include: { educationSystem: true },
  });
  return row?.educationSystem ? systemView(row) : null;
}

export type CenterGradeView = CenterEntryBase & {
  id: string; // CatalogGrade id
};

type GradeRow = Prisma.CenterCatalogSelectionGetPayload<{ include: { grade: true } }>;

function gradeView(row: GradeRow): CenterGradeView {
  return {
    selectionId: row.id,
    id: row.grade!.id,
    nameAr: row.grade!.nameAr,
    nameEn: row.grade!.nameEn,
    displayNameAr: row.displayNameAr,
    displayNameEn: row.displayNameEn,
    active: row.active,
    catalogActive: row.grade!.active,
  };
}

export async function centerGrades(
  db: Db,
  centerId: string,
): Promise<CenterGradeView[]> {
  const rows = await db.centerCatalogSelection.findMany({
    where: { centerId, kind: KIND.GRADE },
    include: { grade: true },
    // The branch's grades in the one catalog order (Y7, AA4).
    orderBy: [
      { active: "desc" },
      { grade: { sortOrder: "asc" } },
      { grade: { createdAt: "asc" } },
      { createdAt: "asc" },
    ],
  });
  return rows.filter((row) => row.grade).map(gradeView);
}

export async function centerGradeById(
  db: Db,
  centerId: string,
  catalogId: string,
): Promise<CenterGradeView | null> {
  const row = await db.centerCatalogSelection.findFirst({
    where: { centerId, kind: KIND.GRADE, gradeId: catalogId },
    include: { grade: true },
  });
  return row?.grade ? gradeView(row) : null;
}

export type CenterSubjectView = CenterEntryBase & {
  id: string; // CatalogSubject id
  /** AA4 (D-AA4-6) — where this branch limits it; empty = every grade and system. */
  scopes: SubjectScope[];
};

type SubjectRow = Prisma.CenterCatalogSelectionGetPayload<{ include: { subject: true } }>;

function subjectView(row: SubjectRow, scopes: SubjectScope[]): CenterSubjectView {
  return {
    selectionId: row.id,
    id: row.subject!.id,
    nameAr: row.subject!.nameAr,
    nameEn: row.subject!.nameEn,
    displayNameAr: row.displayNameAr,
    displayNameEn: row.displayNameEn,
    scopes,
    active: row.active,
    catalogActive: row.subject!.active,
  };
}

/** Every limit this branch set, by subject id — one query; a subject not in the map is taught everywhere. */
export async function centerSubjectScopes(db: Db, centerId: string): Promise<Map<string, SubjectScope[]>> {
  const rows = await db.centerSubjectScope.findMany({
    where: { centerId },
    select: { subjectId: true, gradeId: true, educationSystemId: true },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  const bySubject = new Map<string, SubjectScope[]>();
  for (const { subjectId, ...scope } of rows) bySubject.set(subjectId, [...(bySubject.get(subjectId) ?? []), scope]);
  return bySubject;
}

export async function centerSubjects(
  db: Db,
  centerId: string,
): Promise<CenterSubjectView[]> {
  const [rows, scopes] = await Promise.all([
    db.centerCatalogSelection.findMany({
      where: { centerId, kind: KIND.SUBJECT },
      include: { subject: true },
      orderBy: [{ active: "desc" }, { createdAt: "asc" }],
    }),
    centerSubjectScopes(db, centerId),
  ]);
  return rows.filter((row) => row.subject).map((row) => subjectView(row, scopes.get(row.subjectId!) ?? []));
}

export async function centerSubjectById(
  db: Db,
  centerId: string,
  catalogId: string,
): Promise<CenterSubjectView | null> {
  const [row, scopes] = await Promise.all([
    db.centerCatalogSelection.findFirst({
      where: { centerId, kind: KIND.SUBJECT, subjectId: catalogId },
      include: { subject: true },
    }),
    db.centerSubjectScope.findMany({
      where: { centerId, subjectId: catalogId },
      select: { gradeId: true, educationSystemId: true },
    }),
  ]);
  return row?.subject ? subjectView(row, scopes) : null;
}

// ── What is offered here (U3; re-decided at AA4, D-AA4-5) ──────────────────

/**
 * **The one rule**: is this subject, in this grade and education system,
 * offered at this centre? Every part named must be picked and active there
 * (and not deactivated by the platform), and the branch's own limits on the
 * subject (`CenterSubjectScope`, no rows = everywhere) must allow the grade and
 * the system. A part that is null has nothing to check. Every class, one-time
 * session, teacher request and approval that sets or changes the three passes
 * it — refused as `subjectNotInGrade` on the subject otherwise; the pickers
 * run the same `scopeAllows`.
 *
 * W8a (D-W38): a PERSONAL workspace picks nothing and limits nothing, so it is
 * offered every active entry of the global catalogue.
 */
export async function isOffered(
  db: Db,
  centerId: string,
  educationSystemId: string | null,
  gradeId: string | null,
  subjectId: string | null,
): Promise<boolean> {
  const center = await db.center.findUnique({ where: { id: centerId }, select: { kind: true } });
  if (center?.kind === "PERSONAL") return isOfferedEverywhere(db, educationSystemId, gradeId, subjectId);
  const [system, grade, subject] = await Promise.all([
    educationSystemId ? centerEducationSystemById(db, centerId, educationSystemId) : null,
    gradeId ? centerGradeById(db, centerId, gradeId) : null,
    subjectId ? centerSubjectById(db, centerId, subjectId) : null,
  ]);
  const usable = (id: string | null, row: CenterEntryBase | null) =>
    id === null || (row !== null && row.active && row.catalogActive);
  const target: ScopeTarget = { gradeId, educationSystemId };
  return (
    usable(educationSystemId, system) &&
    usable(gradeId, grade) &&
    usable(subjectId, subject) &&
    scopeAllows(subject?.scopes ?? [], target)
  );
}

/**
 * The same rule with no branch to ask: every part named exists and is active
 * in the global catalogue. A workspace's rule (D-W38), and what a request to a
 * branch where the teacher is not a member yet is held to before the branch's.
 */
export async function isOfferedEverywhere(
  db: Db,
  educationSystemId: string | null,
  gradeId: string | null,
  subjectId: string | null,
): Promise<boolean> {
  const [system, grade, subject] = await Promise.all([
    educationSystemId
      ? db.catalogEducationSystem.findUnique({ where: { id: educationSystemId }, select: { active: true } })
      : null,
    gradeId ? db.catalogGrade.findUnique({ where: { id: gradeId }, select: { active: true } }) : null,
    subjectId ? db.catalogSubject.findUnique({ where: { id: subjectId }, select: { active: true } }) : null,
  ]);
  const usable = (id: string | null, row: { active: boolean } | null) => id === null || row?.active === true;
  return usable(educationSystemId, system) && usable(gradeId, grade) && usable(subjectId, subject);
}

/** Why a subject's limit was not saved. */
export type SubjectScopeError = "notFound" | "scopeInUse";

export type SetSubjectScopeResult =
  | { ok: true; changed: boolean }
  /** `classes`: how many active classes here teach it outside the new limit. */
  | { ok: false; error: SubjectScopeError; classes?: number };

/**
 * AA4 (D-AA4-6) — **the one writer of `CenterSubjectScope`**: sets where this
 * branch teaches one of its picked subjects. Both lists empty = everywhere.
 * Refused while an **active** class here teaches the subject outside the new
 * limit (with the count) — nothing written. The rows and the audit row
 * (`catalog.scope.update`, ids only) are one transaction; the pick is locked,
 * so two people saving at once leave one whole answer. A grade or system this
 * branch has not picked is `notFound`.
 */
export function setSubjectScope(
  db: PrismaClient,
  input: {
    centerId: string;
    actorUserId: string;
    selectionId: string;
    gradeIds: readonly string[];
    educationSystemIds: readonly string[];
  },
): Promise<SetSubjectScopeResult> {
  const { centerId } = input;
  return db.$transaction(async (tx): Promise<SetSubjectScopeResult> => {
    await tx.$queryRaw`SELECT "id" FROM "CenterCatalogSelection" WHERE "id" = ${input.selectionId} AND "centerId" = ${centerId} FOR UPDATE`;
    const pick = await tx.centerCatalogSelection.findFirst({
      where: { id: input.selectionId, centerId, kind: KIND.SUBJECT },
      select: { id: true, subjectId: true },
    });
    if (!pick?.subjectId) return { ok: false, error: "notFound" };
    const subjectId = pick.subjectId;

    const next = scopeRows(input.gradeIds, input.educationSystemIds);
    const lists = scopeLists(next);
    // A limit names only what this branch picked (switched off here or not).
    const [grades, systems, current, classes] = await Promise.all([
      tx.centerCatalogSelection.count({ where: { centerId, kind: KIND.GRADE, gradeId: { in: lists.gradeIds } } }),
      tx.centerCatalogSelection.count({
        where: { centerId, kind: KIND.EDUCATION_SYSTEM, educationSystemId: { in: lists.educationSystemIds } },
      }),
      tx.centerSubjectScope.findMany({ where: { centerId, subjectId }, select: { gradeId: true, educationSystemId: true } }),
      tx.classGroup.findMany({
        where: { centerId, subjectId, active: true },
        select: { gradeId: true, educationSystemId: true },
      }),
    ]);
    if (grades !== lists.gradeIds.length || systems !== lists.educationSystemIds.length) return { ok: false, error: "notFound" };

    const key = (rows: readonly SubjectScope[]) => rows.map((row) => `${row.gradeId}|${row.educationSystemId}`).sort().join();
    if (key(current) === key(next)) return { ok: true, changed: false };

    const outside = classes.filter((row) => !scopeAllows(next, row)).length;
    if (outside > 0) return { ok: false, error: "scopeInUse", classes: outside };

    await tx.centerSubjectScope.deleteMany({ where: { centerId, subjectId } });
    await tx.centerSubjectScope.createMany({ data: next.map((row) => ({ centerId, subjectId, ...row })) });
    await writeAuditRow(tx, {
      centerId,
      actorUserId: input.actorUserId,
      action: "catalog.scope.update",
      entityType: "CenterCatalogSelection",
      entityId: pick.id,
      before: { subjectId, ...scopeLists(current) },
      after: { subjectId, ...lists },
    });
    return { ok: true, changed: true };
  }, WRITE_TRANSACTION_OPTIONS);
}

/** How many subjects here are limited to this grade or system — it stays picked while any is (AA4). */
export async function countSubjectsLimitedTo(
  db: Db,
  centerId: string,
  entry: { gradeId: string } | { educationSystemId: string },
): Promise<number> {
  const rows = await db.centerSubjectScope.findMany({
    where: { centerId, ...entry },
    distinct: ["subjectId"],
    select: { subjectId: true },
  });
  return rows.length;
}

/**
 * AA4 (T11) — a new branch starts with every active grade of the shared list
 * picked (the twelve). Idempotent: a grade already picked is left as it is.
 * Called only when a branch is created (`lib/db/platform.ts`, the seed) — an
 * existing branch's picks are its own.
 */
export async function pickStarterGrades(tx: Db, centerId: string): Promise<number> {
  const grades = (await tx.catalogGrade.findMany({ where: { active: true } })).sort(compareGradeOrder);
  // One timestamp each, a millisecond apart: pick lists read oldest first.
  const from = Date.now();
  const created = await tx.centerCatalogSelection.createMany({
    data: grades.map((grade, index) => ({
      centerId,
      kind: KIND.GRADE,
      gradeId: grade.id,
      createdAt: new Date(from + index),
    })),
    skipDuplicates: true,
  });
  return created.count;
}

// ── Selecting / renaming / deselecting a catalog entry ────────────────────

export type SelectCatalogEntryResult =
  | { ok: true; selectionId: string }
  | { ok: false; error: "notFound" | "alreadySelected" };

/** A blank name is "no override" — one normalizer, so `"  "` and `""` and `null` all store null. */
function overrideColumns(names: Partial<CatalogNameOverride> | null | undefined): CatalogNameOverride {
  return {
    displayNameAr: normalizeCatalogName(names?.displayNameAr),
    displayNameEn: normalizeCatalogName(names?.displayNameEn),
  };
}

/** What a branch may set on its pick of an education system (AA4, T20): piastres, and a cut or none. */
export type SelectionDefaults = {
  basePrice: number | null;
  defaultShareType: ShareType | null;
  defaultShareValue: number | null;
};

/**
 * A centre picks one global catalog entry — never writes to the canonical
 * row, and only an *active* entry can be picked (a deactivated one is
 * `notFound`, exactly as if it were not in the add list).
 */
export async function selectCatalogEntry(
  db: Db,
  centerId: string,
  kind: "EDUCATION_SYSTEM" | "GRADE" | "SUBJECT",
  catalogId: string,
  names: Partial<CatalogNameOverride> | null,
  /** An education system's default price and cut (AA4); ignored for a grade or a subject. */
  defaults: SelectionDefaults | null,
): Promise<SelectCatalogEntryResult> {
  const exists =
    kind === "EDUCATION_SYSTEM"
      ? await db.catalogEducationSystem.findFirst({ where: { id: catalogId, active: true } })
      : kind === "GRADE"
        ? await db.catalogGrade.findFirst({ where: { id: catalogId, active: true } })
        : await db.catalogSubject.findFirst({ where: { id: catalogId, active: true } });
  if (!exists) return { ok: false, error: "notFound" };

  const already = await db.centerCatalogSelection.findFirst({
    where: {
      centerId,
      kind: KIND[kind],
      ...(kind === "EDUCATION_SYSTEM"
        ? { educationSystemId: catalogId }
        : kind === "GRADE"
          ? { gradeId: catalogId }
          : { subjectId: catalogId }),
    },
  });
  if (already) return { ok: false, error: "alreadySelected" };

  const created = await db.centerCatalogSelection.create({
    data: {
      centerId,
      kind: KIND[kind],
      ...overrideColumns(names),
      ...(kind === "EDUCATION_SYSTEM" ? (defaults ?? {}) : {}),
      ...(kind === "EDUCATION_SYSTEM"
        ? { educationSystemId: catalogId }
        : kind === "GRADE"
          ? { gradeId: catalogId }
          : { subjectId: catalogId }),
    },
  });
  return { ok: true, selectionId: created.id };
}

/** What became of each entry of one "Add" (BUG4, note 17). */
export type SelectCatalogEntriesResult = { added: number; already: number; missing: number };

/**
 * BUG4 (note 17): a branch picks several entries at once. Each stands on its
 * own — one the platform has deactivated since, one that does not exist or one
 * picked a moment ago by someone else is counted and the rest are still added.
 */
export async function selectCatalogEntries(
  db: Db,
  centerId: string,
  kind: "EDUCATION_SYSTEM" | "GRADE" | "SUBJECT",
  catalogIds: readonly string[],
): Promise<SelectCatalogEntriesResult> {
  const ids = [...new Set(catalogIds)];
  const offered = { where: { id: { in: ids }, active: true }, select: { id: true } };
  const found =
    kind === "EDUCATION_SYSTEM"
      ? await db.catalogEducationSystem.findMany(offered)
      : kind === "GRADE"
        ? await db.catalogGrade.findMany(offered)
        : await db.catalogSubject.findMany(offered);
  const column = kind === "EDUCATION_SYSTEM" ? "educationSystemId" : kind === "GRADE" ? "gradeId" : "subjectId";
  // The unique key per branch decides what is already there, also against a pick made at the same moment.
  const { count } = await db.centerCatalogSelection.createMany({
    data: found.map(({ id }) => ({ centerId, kind: KIND[kind], [column]: id })),
    skipDuplicates: true,
  });
  return { added: count, already: found.length - count, missing: ids.length - found.length };
}

/** Re-resolves a selection id inside the active centre — the tenant boundary. */
export function findSelectionById(db: Db, centerId: string, selectionId: string) {
  return db.centerCatalogSelection.findFirst({ where: { id: selectionId, centerId } });
}

/** A centre edits only its own pick: the two optional names, and (for an education system) its default price and cut. */
export function updateCatalogSelection(
  db: Db,
  selectionId: string,
  data: Partial<CatalogNameOverride> & { defaults?: SelectionDefaults },
) {
  const { defaults, ...names } = data;
  return db.centerCatalogSelection.update({
    where: { id: selectionId },
    data: { ...overrideColumns(names), ...(defaults ?? {}) },
  });
}

/** Removes a pick — and, for a subject, the limits set on it: picked again, it starts everywhere. */
export async function removeCatalogSelection(db: PrismaClient, selectionId: string) {
  await db.$transaction(async (tx) => {
    const removed = await tx.centerCatalogSelection.delete({ where: { id: selectionId } });
    if (removed.kind === KIND.SUBJECT && removed.subjectId) {
      await tx.centerSubjectScope.deleteMany({ where: { centerId: removed.centerId, subjectId: removed.subjectId } });
    }
  });
}

/** Deactivating a pick (not deleting it) — docs/01-data-model.md §6. */
export function setCatalogSelectionActive(db: Db, selectionId: string, active: boolean) {
  return db.centerCatalogSelection.update({ where: { id: selectionId }, data: { active } });
}

/** Canonical subjects by id — for a request naming one this centre has not picked (SYS). */
export function catalogSubjectsByIds(db: Db, ids: string[]) {
  return db.catalogSubject.findMany({ where: { id: { in: ids } } });
}

/** Canonical education systems by id — for a request naming one this centre has not picked (AA4). */
export function catalogSystemsByIds(db: Db, ids: string[]) {
  return db.catalogEducationSystem.findMany({ where: { id: { in: ids } } });
}

/** Canonical grades by id — for a request naming one this centre has not picked (SYS). */
export function catalogGradesByIds(db: Db, ids: string[]) {
  return db.catalogGrade.findMany({ where: { id: { in: ids } } });
}

/**
 * Subjects by id with each listed centre's own selection (R8 renames), for a
 * cross-centre list labelled per row (the student's rating pop-up, SYS).
 */
export function catalogSubjectsWithSelections(db: Db, ids: string[], centerIds: string[]) {
  return db.catalogSubject.findMany({
    where: { id: { in: ids } },
    include: {
      selections: {
        where: { centerId: { in: centerIds } },
        select: { centerId: true, displayNameAr: true, displayNameEn: true },
      },
    },
  });
}
