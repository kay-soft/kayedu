import type { Prisma, PrismaClient } from "@prisma/client";

import {
  CATALOG_NAME_MAX,
  catalogNameKey,
  compareGradeOrder,
  normalizeCatalogName,
  type CatalogEntryKind,
} from "../catalog.ts";
import { MAX_PRICE_PIASTRES } from "../money.ts";
import { isValidYearEnd } from "../school-year.ts";
import { writeAuditRow } from "./audit-row.ts";
import { WRITE_TRANSACTION_OPTIONS } from "./session-lifecycle.ts";

/**
 * The platform admin's write path to the global academic catalog (R8,
 * docs/00-master-product-spec.md §4.4). **This is the only code in the
 * repository that writes a `CatalogEducationSystem`/`CatalogGrade`/
 * `CatalogSubject` row**, and every function here starts by loading the acting
 * user and refusing unless `user.isPlatformAdmin` — a direct call from a
 * centre role (or anyone else) is `forbidden`, regardless of what the caller
 * did or did not check first. The Server Actions in `app/[locale]/(admin)/
 * admin/catalog/actions.ts` additionally call `requirePlatformAdmin()`; this
 * is the second, structural lock (same shape as `lib/db/platform.ts`).
 *
 * Every write is one transaction — check → write → `AuditLog` — and the audit
 * row (`platform.catalog.create|update|deactivate|reactivate|delete`, no
 * `centerId`: a platform action belongs to no tenant) carries before/after.
 *
 * Rules (docs/00 §5.1 "Global academic catalog"):
 * - both `nameAr` and `nameEn` are required, trimmed, 1..80 characters;
 * - a name may not repeat — compared case-insensitively, for `nameEn` and
 *   `nameAr` each — among: all education systems; the grades of one system
 *   (or the systemless grades); and, since U3, **all subjects** (a subject
 *   exists once), deactivated entries included;
 * - a subject links to zero or more grades (`CatalogSubjectGrade`, any
 *   system). Removing a link is refused while an **active** class anywhere
 *   uses that (grade, subject) pair, with the count;
 * - delete is a hard delete **only** if nothing references the row; otherwise
 *   it is refused with the counts, and Deactivate is the way out. A subject's
 *   own grade links never block its delete; a grade's subject links do.
 *   Deactivated entries vanish from every picker but still resolve in history.
 * - Y7 (D-Y07): grades have an order inside their education system
 *   (`sortOrder`; the systemless grades are one group). A new grade, or a
 *   grade moved to another system, goes last there; `moveCatalogGrade` and
 *   `reorderCatalogGrades` renumber a whole system 1..n in one transaction,
 *   audited `platform.catalog.reorder` (the system's grade ids, before and
 *   after — ids only).
 */

type Kind = CatalogEntryKind;

export type CatalogWriteError =
  | "forbidden"
  | "notFound"
  | "nameArRequired"
  | "nameEnRequired"
  | "nameArTooLong"
  | "nameEnTooLong"
  | "duplicateNameAr"
  | "duplicateNameEn"
  | "parentNotFound"
  | "gradeNotFound"
  | "linkInUse"
  | "invalidShare"
  // Y18 — a year end that is half set or not a real day of the year.
  | "invalidYearEnd"
  | "alreadyInState"
  | "inUse"
  // Y7 — a reorder that does not name exactly the system's grades, or a move past either end.
  | "orderMismatch"
  | "cannotMove";

/** What an entry is referenced by — the numbers the delete blocker names. */
export type CatalogUsage = {
  /** Centres that picked it (one `CenterCatalogSelection` each). */
  centres: number;
  classes: number;
  /** Student profiles whose grade it is (grades only). */
  students: number;
  /** One-time sessions that name it (grades and subjects). */
  sessions: number;
  /** Child entries: a system's grades; a grade's subject links (U3). */
  children: number;
};

/** A grade link an edit tried to remove while active classes still use the pair (U3). */
export type CatalogLinkInUse = { gradeId: string; classes: number };

export type CatalogEntrySnapshot = {
  kind: Kind;
  nameAr: string;
  nameEn: string;
  /** A grade's education system; null for a system and (since U3) a subject. */
  parentId: string | null;
  /** A subject's linked grades, sorted (U3); null for a system or a grade. */
  gradeIds: string[] | null;
  /** Piastres — education systems only; null elsewhere. */
  defaultFixedCenterShare: number | null;
  /** Y18 — an education system's school-year end (both null = none); null elsewhere. */
  yearEndMonth: number | null;
  yearEndDay: number | null;
  active: boolean;
};

export type CatalogEntryInput = {
  nameAr: string;
  nameEn: string;
  /** A grade's education system. Optional (null = none); ignored for a system and a subject. */
  parentId?: string | null;
  /** A subject's grades (U3) — the complete set after the write; ignored for a system and a grade. */
  gradeIds?: string[];
  /** Piastres. Education systems only; ignored elsewhere. */
  defaultFixedCenterShare?: number;
  /** Y18 — education systems only; both null (or absent) = no year end. Ignored elsewhere. */
  yearEndMonth?: number | null;
  yearEndDay?: number | null;
};

export type CatalogWriteResult =
  | { ok: true; id: string; before: CatalogEntrySnapshot | null; after: CatalogEntrySnapshot }
  | { ok: false; error: CatalogWriteError; usage?: CatalogUsage; linksInUse?: CatalogLinkInUse[] };

export type CatalogDeleteResult =
  | { ok: true; before: CatalogEntrySnapshot }
  | { ok: false; error: CatalogWriteError; usage?: CatalogUsage };

const AUDIT_ENTITY: Record<Kind, string> = {
  EDUCATION_SYSTEM: "CatalogEducationSystem",
  GRADE: "CatalogGrade",
  SUBJECT: "CatalogSubject",
};

/** The one authority check: the acting user, loaded fresh, must be a platform admin. */
export async function isPlatformAdminUser(
  db: PrismaClient | Prisma.TransactionClient,
  userId: string | null | undefined,
): Promise<boolean> {
  if (!userId) return false;
  const user = await db.user.findUnique({ where: { id: userId }, select: { isPlatformAdmin: true } });
  return user?.isPlatformAdmin === true;
}

// ── Reading one entry as a snapshot ────────────────────────────────────────

async function loadEntry(
  tx: Prisma.TransactionClient,
  kind: Kind,
  id: string,
): Promise<CatalogEntrySnapshot | null> {
  if (kind === "EDUCATION_SYSTEM") {
    const row = await tx.catalogEducationSystem.findUnique({ where: { id } });
    return row
      ? {
          kind,
          nameAr: row.nameAr,
          nameEn: row.nameEn,
          parentId: null,
          gradeIds: null,
          defaultFixedCenterShare: row.defaultFixedCenterShare,
          yearEndMonth: row.yearEndMonth,
          yearEndDay: row.yearEndDay,
          active: row.active,
        }
      : null;
  }
  if (kind === "GRADE") {
    const row = await tx.catalogGrade.findUnique({ where: { id } });
    return row
      ? {
          kind,
          nameAr: row.nameAr,
          nameEn: row.nameEn,
          parentId: row.educationSystemId,
          gradeIds: null,
          defaultFixedCenterShare: null,
          yearEndMonth: null,
          yearEndDay: null,
          active: row.active,
        }
      : null;
  }
  const row = await tx.catalogSubject.findUnique({
    where: { id },
    include: { gradeLinks: { select: { gradeId: true } } },
  });
  return row
    ? {
        kind,
        nameAr: row.nameAr,
        nameEn: row.nameEn,
        parentId: null,
        gradeIds: row.gradeLinks.map((link) => link.gradeId).sort(),
        defaultFixedCenterShare: null,
        yearEndMonth: null,
        yearEndDay: null,
        active: row.active,
      }
    : null;
}

/** How many things still point at one entry. Every number is read in the same transaction as the delete. */
export async function catalogEntryUsage(
  db: PrismaClient | Prisma.TransactionClient,
  kind: Kind,
  id: string,
): Promise<CatalogUsage> {
  if (kind === "EDUCATION_SYSTEM") {
    const [centres, classes, children] = await Promise.all([
      db.centerCatalogSelection.count({ where: { educationSystemId: id } }),
      db.classGroup.count({ where: { educationSystemId: id } }),
      db.catalogGrade.count({ where: { educationSystemId: id } }),
    ]);
    return { centres, classes, students: 0, sessions: 0, children };
  }
  if (kind === "GRADE") {
    const [centres, classes, students, sessions, children] = await Promise.all([
      db.centerCatalogSelection.count({ where: { gradeId: id } }),
      db.classGroup.count({ where: { gradeId: id } }),
      // "Students" also counts what F4 points at a grade: accounts naming it as
      // their own grade and promotion batches that moved students into or out of it.
      Promise.all([
        db.studentProfile.count({ where: { gradeId: id } }),
        db.user.count({ where: { gradeId: id } }),
        db.gradePromotionBatch.count({ where: { OR: [{ fromGradeId: id }, { toGradeId: id }] } }),
      ]).then((counts) => counts.reduce((sum, count) => sum + count, 0)),
      db.session.count({ where: { gradeId: id } }),
      db.catalogSubjectGrade.count({ where: { gradeId: id } }),
    ]);
    return { centres, classes, students, sessions, children };
  }
  // A subject's own grade links never block its delete (they go with it).
  const [centres, classes, sessions] = await Promise.all([
    db.centerCatalogSelection.count({ where: { subjectId: id } }),
    db.classGroup.count({ where: { subjectId: id } }),
    db.session.count({ where: { subjectId: id } }),
  ]);
  return { centres, classes, students: 0, sessions, children: 0 };
}

function isUnused(usage: CatalogUsage): boolean {
  return (
    usage.centres + usage.classes + usage.students + usage.sessions + usage.children === 0
  );
}

// ── Validation shared by create and update ─────────────────────────────────

type CheckedInput = {
  nameAr: string;
  nameEn: string;
  parentId: string | null;
  /** Subjects only: the de-duplicated, existing grade ids. */
  gradeIds: string[];
  defaultFixedCenterShare: number | null;
  /** Y18 — education systems only. */
  yearEndMonth: number | null;
  yearEndDay: number | null;
};

async function checkInput(
  tx: Prisma.TransactionClient,
  kind: Kind,
  input: CatalogEntryInput,
  selfId: string | null,
): Promise<{ ok: true; value: CheckedInput } | { ok: false; error: CatalogWriteError }> {
  const nameAr = normalizeCatalogName(input.nameAr);
  const nameEn = normalizeCatalogName(input.nameEn);
  if (nameAr === null) return { ok: false, error: "nameArRequired" };
  if (nameEn === null) return { ok: false, error: "nameEnRequired" };
  if (nameAr.length > CATALOG_NAME_MAX) return { ok: false, error: "nameArTooLong" };
  if (nameEn.length > CATALOG_NAME_MAX) return { ok: false, error: "nameEnTooLong" };

  let parentId: string | null = null;
  if (kind === "GRADE" && input.parentId) {
    const parent = await tx.catalogEducationSystem.findUnique({ where: { id: input.parentId }, select: { id: true } });
    if (!parent) return { ok: false, error: "parentNotFound" };
    parentId = parent.id;
  }

  // U3: a subject's grades, any system. Every id must exist (a deactivated
  // grade may stay linked — history — but the form only offers active ones).
  let gradeIds: string[] = [];
  if (kind === "SUBJECT") {
    gradeIds = [...new Set(input.gradeIds ?? [])].sort();
    if (gradeIds.length > 0) {
      const found = await tx.catalogGrade.count({ where: { id: { in: gradeIds } } });
      if (found !== gradeIds.length) return { ok: false, error: "gradeNotFound" };
    }
  }

  let share: number | null = null;
  if (kind === "EDUCATION_SYSTEM") {
    share = input.defaultFixedCenterShare ?? 0;
    if (!Number.isInteger(share) || share < 0 || share > MAX_PRICE_PIASTRES) {
      return { ok: false, error: "invalidShare" };
    }
  }

  // Y18 (D-Y18): both parts or neither, and a real day of the year (the CHECK holds the same rule).
  let yearEndMonth: number | null = null;
  let yearEndDay: number | null = null;
  if (kind === "EDUCATION_SYSTEM") {
    yearEndMonth = input.yearEndMonth ?? null;
    yearEndDay = input.yearEndDay ?? null;
    if (!isValidYearEnd(yearEndMonth, yearEndDay)) return { ok: false, error: "invalidYearEnd" };
  }

  // Duplicate refusal — among this parent's entries (for a subject, since U3,
  // among ALL subjects), deactivated ones too, compared through the one name
  // normalizer, English and Arabic each.
  const siblings: { id: string; nameAr: string; nameEn: string }[] =
    kind === "EDUCATION_SYSTEM"
      ? await tx.catalogEducationSystem.findMany({ select: { id: true, nameAr: true, nameEn: true } })
      : kind === "GRADE"
        ? await tx.catalogGrade.findMany({
            where: { educationSystemId: parentId },
            select: { id: true, nameAr: true, nameEn: true },
          })
        : await tx.catalogSubject.findMany({ select: { id: true, nameAr: true, nameEn: true } });
  const others = siblings.filter((row) => row.id !== selfId);
  if (others.some((row) => catalogNameKey(row.nameEn) === catalogNameKey(nameEn))) {
    return { ok: false, error: "duplicateNameEn" };
  }
  if (others.some((row) => catalogNameKey(row.nameAr) === catalogNameKey(nameAr))) {
    return { ok: false, error: "duplicateNameAr" };
  }

  return { ok: true, value: { nameAr, nameEn, parentId, gradeIds, defaultFixedCenterShare: share, yearEndMonth, yearEndDay } };
}

async function audit(
  tx: Prisma.TransactionClient,
  actorUserId: string,
  action: "create" | "update" | "deactivate" | "reactivate" | "delete",
  kind: Kind,
  entityId: string,
  before: CatalogEntrySnapshot | null,
  after: CatalogEntrySnapshot | null,
) {
  await writeAuditRow(tx, {
    centerId: null,
    actorUserId,
    action: `platform.catalog.${action}`,
    entityType: AUDIT_ENTITY[kind],
    entityId,
    before: before ?? undefined,
    after: after ?? undefined,
  });
}

// ── The writes ─────────────────────────────────────────────────────────────

export async function createCatalogEntry(
  db: PrismaClient,
  actorUserId: string,
  kind: Kind,
  input: CatalogEntryInput,
): Promise<CatalogWriteResult> {
  if (!(await isPlatformAdminUser(db, actorUserId))) return { ok: false, error: "forbidden" };

  return db.$transaction(async (tx): Promise<CatalogWriteResult> => {
    const checked = await checkInput(tx, kind, input, null);
    if (!checked.ok) return checked;
    const { nameAr, nameEn, parentId, gradeIds, defaultFixedCenterShare, yearEndMonth, yearEndDay } = checked.value;

    let id: string;
    if (kind === "EDUCATION_SYSTEM") {
      id = (
        await tx.catalogEducationSystem.create({
          data: { nameAr, nameEn, defaultFixedCenterShare: defaultFixedCenterShare ?? 0, yearEndMonth, yearEndDay },
        })
      ).id;
    } else if (kind === "GRADE") {
      // Y7: a new grade goes last in its system.
      const sortOrder = await nextSortOrder(tx, parentId);
      id = (await tx.catalogGrade.create({ data: { nameAr, nameEn, educationSystemId: parentId, sortOrder } })).id;
    } else {
      // U3: the deprecated `gradeId` column is never written.
      id = (
        await tx.catalogSubject.create({
          data: { nameAr, nameEn, gradeLinks: { create: gradeIds.map((gradeId) => ({ gradeId })) } },
        })
      ).id;
    }

    const after = (await loadEntry(tx, kind, id))!;
    await audit(tx, actorUserId, "create", kind, id, null, after);
    return { ok: true, id, before: null, after };
  }, WRITE_TRANSACTION_OPTIONS);
}

export async function updateCatalogEntry(
  db: PrismaClient,
  actorUserId: string,
  kind: Kind,
  id: string,
  input: CatalogEntryInput,
): Promise<CatalogWriteResult> {
  if (!(await isPlatformAdminUser(db, actorUserId))) return { ok: false, error: "forbidden" };

  return db.$transaction(async (tx): Promise<CatalogWriteResult> => {
    const before = await loadEntry(tx, kind, id);
    if (!before) return { ok: false, error: "notFound" };

    const checked = await checkInput(tx, kind, input, id);
    if (!checked.ok) return checked;
    const { nameAr, nameEn, parentId, gradeIds, defaultFixedCenterShare, yearEndMonth, yearEndDay } = checked.value;

    if (kind === "SUBJECT") {
      // A link may go only while no ACTIVE class anywhere teaches the pair
      // (U3) — refused with the count per grade, nothing written.
      const removed = (before.gradeIds ?? []).filter((gradeId) => !gradeIds.includes(gradeId));
      const linksInUse = await activeClassesUsingPairs(tx, id, removed);
      if (linksInUse.length > 0) return { ok: false, error: "linkInUse", linksInUse };
    }

    if (kind === "EDUCATION_SYSTEM") {
      await tx.catalogEducationSystem.update({
        where: { id },
        data: { nameAr, nameEn, defaultFixedCenterShare: defaultFixedCenterShare ?? 0, yearEndMonth, yearEndDay },
      });
    } else if (kind === "GRADE") {
      // Y7: a grade moved to another system goes last there; otherwise it keeps its place.
      const moved = before.parentId !== parentId;
      await tx.catalogGrade.update({
        where: { id },
        data: { nameAr, nameEn, educationSystemId: parentId, ...(moved ? { sortOrder: await nextSortOrder(tx, parentId) } : {}) },
      });
    } else {
      await tx.catalogSubject.update({ where: { id }, data: { nameAr, nameEn } });
      await tx.catalogSubjectGrade.deleteMany({ where: { subjectId: id, gradeId: { notIn: gradeIds } } });
      await tx.catalogSubjectGrade.createMany({
        data: gradeIds.map((gradeId) => ({ subjectId: id, gradeId })),
        skipDuplicates: true,
      });
    }

    const after = (await loadEntry(tx, kind, id))!;
    await audit(tx, actorUserId, "update", kind, id, before, after);
    return { ok: true, id, before, after };
  }, WRITE_TRANSACTION_OPTIONS);
}

/**
 * How many ACTIVE classes, in any centre, teach each (grade, `subjectId`) pair
 * among `gradeIds` — the pairs a subject edit would unlink (U3). Platform-wide
 * by design: a catalog link is global, so is what depends on it. Only the
 * pairs still in use come back.
 */
async function activeClassesUsingPairs(
  tx: Prisma.TransactionClient,
  subjectId: string,
  gradeIds: string[],
): Promise<CatalogLinkInUse[]> {
  if (gradeIds.length === 0) return [];
  const rows = await tx.classGroup.groupBy({
    by: ["gradeId"],
    where: { subjectId, gradeId: { in: gradeIds }, active: true },
    _count: { _all: true },
  });
  return rows.flatMap((row) => (row.gradeId ? [{ gradeId: row.gradeId, classes: row._count._all }] : []));
}

/** Deactivate / reactivate. Never touches names or references — history keeps resolving. */
export async function setCatalogEntryActive(
  db: PrismaClient,
  actorUserId: string,
  kind: Kind,
  id: string,
  active: boolean,
): Promise<CatalogWriteResult> {
  if (!(await isPlatformAdminUser(db, actorUserId))) return { ok: false, error: "forbidden" };

  return db.$transaction(async (tx): Promise<CatalogWriteResult> => {
    const before = await loadEntry(tx, kind, id);
    if (!before) return { ok: false, error: "notFound" };
    if (before.active === active) return { ok: false, error: "alreadyInState" };

    if (kind === "EDUCATION_SYSTEM") {
      await tx.catalogEducationSystem.update({ where: { id }, data: { active } });
    } else if (kind === "GRADE") {
      await tx.catalogGrade.update({ where: { id }, data: { active } });
    } else {
      await tx.catalogSubject.update({ where: { id }, data: { active } });
    }

    const after = (await loadEntry(tx, kind, id))!;
    await audit(tx, actorUserId, active ? "reactivate" : "deactivate", kind, id, before, after);
    return { ok: true, id, before, after };
  }, WRITE_TRANSACTION_OPTIONS);
}

/**
 * Hard delete — only when nothing references the row. A referenced entry is
 * refused with `inUse` and its usage counts; the caller offers Deactivate.
 * (Prisma's default for these optional relations is SET NULL, which would
 * silently orphan a class's subject — so the references are counted here,
 * not left to the database.)
 */
export async function deleteCatalogEntry(
  db: PrismaClient,
  actorUserId: string,
  kind: Kind,
  id: string,
): Promise<CatalogDeleteResult> {
  if (!(await isPlatformAdminUser(db, actorUserId))) return { ok: false, error: "forbidden" };

  return db.$transaction(async (tx): Promise<CatalogDeleteResult> => {
    const before = await loadEntry(tx, kind, id);
    if (!before) return { ok: false, error: "notFound" };

    const usage = await catalogEntryUsage(tx, kind, id);
    if (!isUnused(usage)) return { ok: false, error: "inUse", usage };

    if (kind === "EDUCATION_SYSTEM") await tx.catalogEducationSystem.delete({ where: { id } });
    else if (kind === "GRADE") await tx.catalogGrade.delete({ where: { id } });
    else await tx.catalogSubject.delete({ where: { id } });

    await audit(tx, actorUserId, "delete", kind, id, before, null);
    return { ok: true, before };
  }, WRITE_TRANSACTION_OPTIONS);
}

// ── Y7: the order of grades inside a system ─────────────────────────────────

/** One past the highest `sortOrder` in a system (or among the systemless grades). */
async function nextSortOrder(tx: Prisma.TransactionClient, educationSystemId: string | null): Promise<number> {
  const top = await tx.catalogGrade.aggregate({ where: { educationSystemId }, _max: { sortOrder: true } });
  return (top._max.sortOrder ?? 0) + 1;
}

/**
 * Locks every grade of one system (row locks, so two admins reordering the
 * same system serialise) and returns them in the current order.
 */
async function lockSystemGrades(tx: Prisma.TransactionClient, educationSystemId: string | null) {
  if (educationSystemId === null) {
    await tx.$queryRaw`SELECT "id" FROM "CatalogGrade" WHERE "educationSystemId" IS NULL FOR UPDATE`;
  } else {
    await tx.$queryRaw`SELECT "id" FROM "CatalogGrade" WHERE "educationSystemId" = ${educationSystemId} FOR UPDATE`;
  }
  const rows = await tx.catalogGrade.findMany({
    where: { educationSystemId },
    select: { id: true, educationSystemId: true, sortOrder: true, createdAt: true },
  });
  return rows.sort(compareGradeOrder);
}

export type CatalogReorderResult =
  | { ok: true; changed: boolean; gradeIds: string[] }
  | { ok: false; error: CatalogWriteError };

/** Renumbers `orderedIds` 1..n and audits a changed order — inside the caller's transaction, after the lock. */
async function writeOrder(
  tx: Prisma.TransactionClient,
  actorUserId: string,
  educationSystemId: string | null,
  current: { id: string; sortOrder: number }[],
  orderedIds: string[],
): Promise<CatalogReorderResult> {
  const sameOrder = current.map((row) => row.id).join() === orderedIds.join();
  const numbered = current.every((row, index) => row.sortOrder === index + 1);
  if (sameOrder && numbered) return { ok: true, changed: false, gradeIds: orderedIds };

  const byId = new Map(current.map((row) => [row.id, row]));
  for (const [index, id] of orderedIds.entries()) {
    if (byId.get(id)!.sortOrder !== index + 1) {
      await tx.catalogGrade.update({ where: { id }, data: { sortOrder: index + 1 } });
    }
  }
  if (!sameOrder) {
    await writeAuditRow(tx, {
      centerId: null,
      actorUserId,
      action: "platform.catalog.reorder",
      entityType: educationSystemId ? "CatalogEducationSystem" : "CatalogGrade",
      // The systemless group has no row of its own: the first grade of the new order names it.
      entityId: educationSystemId ?? orderedIds[0],
      before: { educationSystemId, gradeIds: current.map((row) => row.id) },
      after: { educationSystemId, gradeIds: orderedIds },
    });
  }
  return { ok: true, changed: !sameOrder, gradeIds: orderedIds };
}

/**
 * Sets the whole order of one system's grades (the seed's writer). `orderedIds`
 * must name **exactly** the system's grades, deactivated ones included —
 * anything else is `orderMismatch` and nothing is written. The same order is
 * no write and no audit row; a system whose numbers merely have gaps or ties
 * is renumbered 1..n without an audit row (the order a reader sees is
 * unchanged).
 */
export async function reorderCatalogGrades(
  db: PrismaClient,
  actorUserId: string,
  educationSystemId: string | null,
  orderedIds: string[],
): Promise<CatalogReorderResult> {
  if (!(await isPlatformAdminUser(db, actorUserId))) return { ok: false, error: "forbidden" };

  return db.$transaction(async (tx): Promise<CatalogReorderResult> => {
    if (educationSystemId !== null) {
      const system = await tx.catalogEducationSystem.findUnique({ where: { id: educationSystemId }, select: { id: true } });
      if (!system) return { ok: false, error: "notFound" };
    }
    const current = await lockSystemGrades(tx, educationSystemId);
    const wanted = new Set(orderedIds);
    if (wanted.size !== orderedIds.length || wanted.size !== current.length || current.some((row) => !wanted.has(row.id))) {
      return { ok: false, error: "orderMismatch" };
    }
    return writeOrder(tx, actorUserId, educationSystemId, current, orderedIds);
  }, WRITE_TRANSACTION_OPTIONS);
}

/**
 * The admin's up / down control: swaps one grade with its neighbour inside
 * its system. The first grade cannot move up nor the last down
 * (`cannotMove`).
 */
export async function moveCatalogGrade(
  db: PrismaClient,
  actorUserId: string,
  gradeId: string,
  direction: "up" | "down",
): Promise<CatalogReorderResult> {
  if (!(await isPlatformAdminUser(db, actorUserId))) return { ok: false, error: "forbidden" };

  return db.$transaction(async (tx): Promise<CatalogReorderResult> => {
    const grade = await tx.catalogGrade.findUnique({ where: { id: gradeId }, select: { educationSystemId: true } });
    if (!grade) return { ok: false, error: "notFound" };
    const current = await lockSystemGrades(tx, grade.educationSystemId);
    const index = current.findIndex((row) => row.id === gradeId);
    const target = direction === "up" ? index - 1 : index + 1;
    if (index === -1 || target < 0 || target >= current.length) return { ok: false, error: "cannotMove" };
    const orderedIds = current.map((row) => row.id);
    [orderedIds[index], orderedIds[target]] = [orderedIds[target], orderedIds[index]];
    return writeOrder(tx, actorUserId, grade.educationSystemId, current, orderedIds);
  }, WRITE_TRANSACTION_OPTIONS);
}

// ── The management list (/admin/catalog) ───────────────────────────────────

export type CatalogAdminRow = {
  id: string;
  kind: Kind;
  nameAr: string;
  nameEn: string;
  active: boolean;
  /** A grade's education system; null for a system and a subject. */
  parentId: string | null;
  parentNameAr: string | null;
  parentNameEn: string | null;
  /** A subject's linked grades (U3); empty for a system or a grade. */
  gradeIds: string[];
  /** Piastres; education systems only. */
  defaultFixedCenterShare: number | null;
  /** Y18 — an education system's school-year end (both null = none); null for a grade or a subject. */
  yearEndMonth: number | null;
  yearEndDay: number | null;
  /** Y7 — a grade's 1-based place in its system (deactivated grades counted); null for a system or a subject. */
  position: number | null;
  /** Y7 — how many grades share this grade's system (its group); null for a system or a subject. */
  groupSize: number | null;
  usage: CatalogUsage;
};

const NO_USAGE: CatalogUsage = { centres: 0, classes: 0, students: 0, sessions: 0, children: 0 };

/**
 * Every entry of one kind, deactivated ones included, with its parent's names
 * and its usage counts (relation `_count`s — one query per kind, not one per
 * row). A platform-wide read by design: global rows have no `centerId`.
 */
export async function listCatalogAdminRows(
  db: PrismaClient,
  kind: Kind,
): Promise<CatalogAdminRow[]> {
  if (kind === "EDUCATION_SYSTEM") {
    const rows = await db.catalogEducationSystem.findMany({
      include: { _count: { select: { selections: true, classGroups: true, grades: true } } },
      orderBy: [{ active: "desc" }, { nameEn: "asc" }],
    });
    return rows.map((row) => ({
      id: row.id,
      kind,
      nameAr: row.nameAr,
      nameEn: row.nameEn,
      active: row.active,
      parentId: null,
      parentNameAr: null,
      parentNameEn: null,
      gradeIds: [],
      defaultFixedCenterShare: row.defaultFixedCenterShare,
      yearEndMonth: row.yearEndMonth,
      yearEndDay: row.yearEndDay,
      position: null,
      groupSize: null,
      usage: {
        ...NO_USAGE,
        centres: row._count.selections,
        classes: row._count.classGroups,
        children: row._count.grades,
      },
    }));
  }
  if (kind === "GRADE") {
    const rows = await db.catalogGrade.findMany({
      include: {
        educationSystem: { select: { nameAr: true, nameEn: true } },
        _count: {
          select: {
            selections: true,
            classGroups: true,
            studentProfiles: true,
            accountUsers: true,
            promotionsFrom: true,
            promotionsTo: true,
            sessions: true,
            subjectLinks: true,
          },
        },
      },
    });
    // Y7: grouped by system, in grade order (deactivated grades keep their place).
    rows.sort(compareGradeOrder);
    const positions = new Map<string, number>();
    const groupSizes = new Map<string | null, number>();
    for (const row of rows) {
      const next = (groupSizes.get(row.educationSystemId) ?? 0) + 1;
      groupSizes.set(row.educationSystemId, next);
      positions.set(row.id, next);
    }
    return rows.map((row) => ({
      id: row.id,
      kind,
      nameAr: row.nameAr,
      nameEn: row.nameEn,
      active: row.active,
      position: positions.get(row.id) ?? null,
      groupSize: groupSizes.get(row.educationSystemId) ?? null,
      parentId: row.educationSystemId,
      parentNameAr: row.educationSystem?.nameAr ?? null,
      parentNameEn: row.educationSystem?.nameEn ?? null,
      gradeIds: [],
      defaultFixedCenterShare: null,
      yearEndMonth: null,
      yearEndDay: null,
      usage: {
        centres: row._count.selections,
        classes: row._count.classGroups,
        students: row._count.studentProfiles + row._count.accountUsers + row._count.promotionsFrom + row._count.promotionsTo,
        sessions: row._count.sessions,
        children: row._count.subjectLinks,
      },
    }));
  }
  const rows = await db.catalogSubject.findMany({
    include: {
      gradeLinks: { select: { gradeId: true } },
      _count: { select: { selections: true, classGroups: true, sessions: true } },
    },
    orderBy: [{ active: "desc" }, { nameEn: "asc" }],
  });
  return rows.map((row) => ({
    id: row.id,
    kind,
    nameAr: row.nameAr,
    nameEn: row.nameEn,
    active: row.active,
    parentId: null,
    parentNameAr: null,
    parentNameEn: null,
    gradeIds: row.gradeLinks.map((link) => link.gradeId),
    defaultFixedCenterShare: null,
    yearEndMonth: null,
    yearEndDay: null,
    position: null,
    groupSize: null,
    usage: {
      ...NO_USAGE,
      centres: row._count.selections,
      classes: row._count.classGroups,
      sessions: row._count.sessions,
    },
  }));
}
