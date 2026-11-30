import type {
  CatalogEntryKind,
  Prisma,
  PrismaClient,
} from "@prisma/client";

import {
  CATALOG_OVERRIDE_SELECT,
  nextInGradeOrder,
  normalizeCatalogName,
  type CatalogNameOverride,
  type CatalogWithSelection,
} from "../catalog.ts";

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

export function listCatalogGrades(
  db: Db,
  educationSystemId?: string,
  activeOnly = true,
) {
  return db.catalogGrade.findMany({
    where: {
      ...(activeOnly ? { active: true } : {}),
      ...(educationSystemId ? { educationSystemId } : {}),
    },
    include: { educationSystem: true },
    // Y7: in grade order inside each system (never by name — "Grade 10" is not before "Grade 2").
    orderBy: [{ active: "desc" }, { educationSystemId: "asc" }, { sortOrder: "asc" }, { createdAt: "asc" }, { id: "asc" }],
  });
}

/**
 * Y7 (D-Y07) — **the one "next grade" helper**: the grade right after
 * `gradeId` in its education system's order (`sortOrder`, then `createdAt`,
 * then `id` — `compareGradeOrder`), or null for the last grade of the system
 * (or an unknown id). A platform-wide read of global rows (no `centerId`).
 * It does **not** skip a deactivated grade — the caller decides whether the
 * next grade is on offer (Promote students refuses when it is not).
 */
export async function nextGrade(db: Db, gradeId: string) {
  const self = await db.catalogGrade.findUnique({ where: { id: gradeId }, select: { educationSystemId: true } });
  if (!self) return null;
  const siblings = await db.catalogGrade.findMany({ where: { educationSystemId: self.educationSystemId } });
  return nextInGradeOrder(siblings, gradeId);
}

/** The grade links every subject read carries (U3) — flattened to `gradeIds`. */
const GRADE_LINKS = { gradeLinks: { select: { gradeId: true } } } as const;

function withGradeIds<T extends { gradeLinks: { gradeId: string }[] }>(row: T) {
  const { gradeLinks, ...rest } = row;
  return { ...rest, gradeIds: gradeLinks.map((link) => link.gradeId) };
}

/**
 * Every subject once (U3 — a subject is grade-independent), each with the
 * grades it links to. `gradeId` narrows to the subjects linked to that grade.
 */
export async function listCatalogSubjects(
  db: Db,
  gradeId?: string,
  activeOnly = true,
) {
  const rows = await db.catalogSubject.findMany({
    where: {
      ...(activeOnly ? { active: true } : {}),
      ...(gradeId ? { gradeLinks: { some: { gradeId } } } : {}),
    },
    omit: { gradeId: true },
    include: GRADE_LINKS,
    orderBy: [{ active: "desc" }, { nameEn: "asc" }],
  });
  return rows.map(withGradeIds);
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
  basePrice: number;
  defaultFixedCenterShare: number;
};

/** The parent shown beside a grade/subject, with this centre's own rename already joined in. */
const PARENT_WITH_OVERRIDE = (centerId: string) =>
  ({
    include: {
      selections: { where: { centerId }, select: CATALOG_OVERRIDE_SELECT, take: 1 },
    },
  }) as const;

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
    basePrice: row.basePrice ?? 0,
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
  educationSystemId: string | null;
  /** The parent system, resolvable with `catalogLabelWithSelection` (this centre's rename of it included). */
  educationSystem: CatalogWithSelection | null;
};

type GradeRow = Prisma.CenterCatalogSelectionGetPayload<{
  include: { grade: { include: { educationSystem: { include: { selections: { select: typeof CATALOG_OVERRIDE_SELECT } } } } } };
}>;

function gradeView(row: GradeRow): CenterGradeView {
  return {
    selectionId: row.id,
    id: row.grade!.id,
    nameAr: row.grade!.nameAr,
    nameEn: row.grade!.nameEn,
    displayNameAr: row.displayNameAr,
    displayNameEn: row.displayNameEn,
    educationSystemId: row.grade!.educationSystemId,
    educationSystem: row.grade!.educationSystem,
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
    include: { grade: { include: { educationSystem: PARENT_WITH_OVERRIDE(centerId) } } },
    // Y7: the branch's grades in catalog order inside each system.
    orderBy: [
      { active: "desc" },
      { grade: { educationSystemId: "asc" } },
      { grade: { sortOrder: "asc" } },
      { grade: { createdAt: "asc" } },
      { createdAt: "asc" },
    ],
  });
  return rows.filter((row) => row.grade).map((row) => gradeView(row as GradeRow));
}

export async function centerGradeById(
  db: Db,
  centerId: string,
  catalogId: string,
): Promise<CenterGradeView | null> {
  const row = await db.centerCatalogSelection.findFirst({
    where: { centerId, kind: KIND.GRADE, gradeId: catalogId },
    include: { grade: { include: { educationSystem: PARENT_WITH_OVERRIDE(centerId) } } },
  });
  return row?.grade ? gradeView(row as GradeRow) : null;
}

export type CenterSubjectView = CenterEntryBase & {
  id: string; // CatalogSubject id
  /** Every grade the subject links to in the catalog (U3) — not only this centre's picks. */
  gradeIds: string[];
};

type SubjectRow = Prisma.CenterCatalogSelectionGetPayload<{
  include: { subject: { include: typeof GRADE_LINKS } };
}>;

function subjectView(row: SubjectRow): CenterSubjectView {
  return {
    selectionId: row.id,
    id: row.subject!.id,
    nameAr: row.subject!.nameAr,
    nameEn: row.subject!.nameEn,
    displayNameAr: row.displayNameAr,
    displayNameEn: row.displayNameEn,
    gradeIds: row.subject!.gradeLinks.map((link) => link.gradeId),
    active: row.active,
    catalogActive: row.subject!.active,
  };
}

export async function centerSubjects(
  db: Db,
  centerId: string,
): Promise<CenterSubjectView[]> {
  const rows = await db.centerCatalogSelection.findMany({
    where: { centerId, kind: KIND.SUBJECT },
    include: { subject: { include: GRADE_LINKS } },
    orderBy: [{ active: "desc" }, { createdAt: "asc" }],
  });
  return rows.filter((row) => row.subject).map((row) => subjectView(row as SubjectRow));
}

export async function centerSubjectById(
  db: Db,
  centerId: string,
  catalogId: string,
): Promise<CenterSubjectView | null> {
  const row = await db.centerCatalogSelection.findFirst({
    where: { centerId, kind: KIND.SUBJECT, subjectId: catalogId },
    include: { subject: { include: GRADE_LINKS } },
  });
  return row?.subject ? subjectView(row as SubjectRow) : null;
}

// ── The (grade, subject) pair rule (U3) ────────────────────────────────────

/** Is the subject linked to the grade in the global catalog? */
export async function isPairLinked(db: Db, gradeId: string, subjectId: string): Promise<boolean> {
  const link = await db.catalogSubjectGrade.findUnique({
    where: { subjectId_gradeId: { subjectId, gradeId } },
    select: { subjectId: true },
  });
  return link !== null;
}

/**
 * A (grade, subject) pair is **offered** at a centre when the grade is picked
 * and active there (and not deactivated by the platform), the subject is too,
 * and the pair is linked (docs/00 §5.1 R8 rules, U3). The one rule every class,
 * one-time session and teacher request that sets or changes a pair passes —
 * refused as `subjectNotInGrade` otherwise.
 */
export async function isPairOffered(
  db: Db,
  centerId: string,
  gradeId: string,
  subjectId: string,
): Promise<boolean> {
  const [center, grade, subject, linked] = await Promise.all([
    db.center.findUnique({ where: { id: centerId }, select: { kind: true } }),
    centerGradeById(db, centerId, gradeId),
    centerSubjectById(db, centerId, subjectId),
    isPairLinked(db, gradeId, subjectId),
  ]);
  // W8a (D-W38): a PERSONAL workspace picks nothing (it has no
  // CenterCatalogSelection rows), so it is offered every active catalogue
  // pair linked in CatalogSubjectGrade — an unlinked pair is still refused.
  if (center?.kind === "PERSONAL") return isWorkspacePairOffered(db, gradeId, subjectId);
  return (
    linked &&
    grade !== null && grade.active && grade.catalogActive &&
    subject !== null && subject.active && subject.catalogActive
  );
}

/**
 * The PERSONAL-only branch of the pair rule (W8a, D-W38): both entries active
 * in the global catalogue and linked. Used by `isPairOffered` for a workspace,
 * and by the workspace class writer (`lib/db/workspaces.ts`).
 */
export async function isWorkspacePairOffered(db: Db, gradeId: string, subjectId: string): Promise<boolean> {
  const [grade, subject, linked] = await Promise.all([
    db.catalogGrade.findUnique({ where: { id: gradeId }, select: { active: true } }),
    db.catalogSubject.findUnique({ where: { id: subjectId }, select: { active: true } }),
    isPairLinked(db, gradeId, subjectId),
  ]);
  return linked && grade?.active === true && subject?.active === true;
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
  basePrice: number | null,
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
      basePrice: kind === "EDUCATION_SYSTEM" ? (basePrice ?? 0) : null,
      ...(kind === "EDUCATION_SYSTEM"
        ? { educationSystemId: catalogId }
        : kind === "GRADE"
          ? { gradeId: catalogId }
          : { subjectId: catalogId }),
    },
  });
  return { ok: true, selectionId: created.id };
}

/** Re-resolves a selection id inside the active centre — the tenant boundary. */
export function findSelectionById(db: Db, centerId: string, selectionId: string) {
  return db.centerCatalogSelection.findFirst({ where: { id: selectionId, centerId } });
}

/** A centre edits only its own pick: the two optional names, and (for an education system) the price. */
export function updateCatalogSelection(
  db: Db,
  selectionId: string,
  data: Partial<CatalogNameOverride> & { basePrice?: number | null },
) {
  const { basePrice, ...names } = data;
  return db.centerCatalogSelection.update({
    where: { id: selectionId },
    data: { ...overrideColumns(names), ...(basePrice === undefined ? {} : { basePrice }) },
  });
}

export function removeCatalogSelection(db: Db, selectionId: string) {
  return db.centerCatalogSelection.delete({ where: { id: selectionId } });
}

/** Deactivating a pick (not deleting it) — docs/01-data-model.md §6. */
export function setCatalogSelectionActive(db: Db, selectionId: string, active: boolean) {
  return db.centerCatalogSelection.update({ where: { id: selectionId }, data: { active } });
}

/** Blocks deselecting an education system while the centre still has grade picks under it. */
export function countCenterGradeSelectionsUnderSystem(
  db: Db,
  centerId: string,
  educationSystemId: string,
) {
  return db.centerCatalogSelection.count({
    where: { centerId, kind: KIND.GRADE, grade: { educationSystemId } },
  });
}

/** Canonical subjects by id — for a request naming one this centre has not picked (SYS). */
export function catalogSubjectsByIds(db: Db, ids: string[]) {
  return db.catalogSubject.findMany({ where: { id: { in: ids } } });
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
