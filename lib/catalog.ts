/**
 * Pure academic-catalog helpers (M13, docs/01-data-model.md "Academic
 * catalog layer"; R8 made centre renames bilingual). No Prisma import — this
 * is the resolution rule, not the query, so it can be exercised by
 * `npm run check:catalog` outside the Next.js runtime (same reasoning as
 * lib/money.ts and lib/scheduling.ts).
 *
 * Every catalog entry carries `nameAr` + `nameEn`. A centre may rename its own
 * picked entry in each language (`CenterCatalogSelection.displayNameAr` /
 * `displayNameEn`). `catalogLabel` is the ONE place that resolution happens,
 * so a select list, the settings/catalog screen, a class card and a receipt
 * never each reinvent it — and no reader touches the override columns
 * directly.
 *
 * The rule (docs/02-architecture.md §8 "Catalog label resolution"): in the
 * Arabic UI, `displayNameAr` else the canonical `nameAr`; in the English UI,
 * `displayNameEn` else the canonical `nameEn`. An Arabic override never shows
 * in the English UI and vice versa.
 */

export type CatalogLabelSource = {
  nameAr: string;
  nameEn: string;
};

/** A centre's own per-language rename of one picked entry. Null/blank = use the canonical name. */
export type CatalogNameOverride = {
  displayNameAr: string | null;
  displayNameEn: string | null;
};

/** The columns every live read path selects from a centre's selection row — and nothing else. */
export const CATALOG_OVERRIDE_SELECT = { displayNameAr: true, displayNameEn: true } as const;

function filled(value: string | null | undefined): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

/**
 * The label for `entry` in `locale`: the centre's override in that language
 * if it set one, else the canonical name in that language. Only if the
 * canonical name itself is blank (it cannot be for an entry created since R8,
 * which requires both) does it fall back to the other language's *canonical*
 * name — never to the other language's override.
 */
export function catalogLabel(
  locale: string,
  entry: CatalogLabelSource,
  override?: Partial<CatalogNameOverride> | null,
): string {
  const ar = locale === "ar";
  const own = ar ? override?.displayNameAr : override?.displayNameEn;
  if (filled(own)) return own.trim();
  const primary = ar ? entry.nameAr : entry.nameEn;
  const fallback = ar ? entry.nameEn : entry.nameAr;
  return filled(primary) ? primary : fallback;
}

export type CatalogEntryKind = "EDUCATION_SYSTEM" | "GRADE" | "SUBJECT";

/**
 * The shape a `subject`/`grade`/`educationSystem` relation has once its
 * `select`/`include` carries the nested, centre-scoped
 * `selections: { where: { centerId }, select: CATALOG_OVERRIDE_SELECT, take: 1 }`
 * every live read path adds. There is no schema field anywhere that freezes a
 * catalog entry's name (unlike `priceSnapshot` for money) — every one of these
 * is a live join, so a centre's own rename belongs on every one of them, not
 * just the settings screen and the class form.
 */
export type CatalogWithSelection = CatalogLabelSource & {
  selections?: CatalogNameOverride[];
};

/** `catalogLabel`, but pulling the override out of a nested `selections` include. Null-safe. */
export function catalogLabelWithSelection(
  locale: string,
  entry: CatalogWithSelection | null | undefined,
): string | null {
  if (!entry) return null;
  return catalogLabel(locale, entry, entry.selections?.[0] ?? null);
}

// ── Names: one normalizer for validation, duplicate-matching and display ────

/** Every catalog name, in both languages, is 1..80 characters after trimming. */
export const CATALOG_NAME_MAX = 80;

/** Trim and collapse inner whitespace; null if that leaves nothing. */
export function normalizeCatalogName(raw: string | null | undefined): string | null {
  if (typeof raw !== "string") return null;
  const collapsed = raw.trim().replace(/\s+/g, " ");
  return collapsed.length > 0 ? collapsed : null;
}

/**
 * The key two names are compared by when refusing duplicates within one
 * parent: normalized, then lower-cased (so "Maths" and "maths" clash; Arabic
 * has no case, so an Arabic name clashes only with itself).
 */
export function catalogNameKey(raw: string): string {
  return (normalizeCatalogName(raw) ?? "").toLowerCase();
}

// ── Arabic-script detection (the R8 migration's backfill rule) ──────────────

/**
 * Arabic, Arabic Supplement, Arabic Extended-A, Presentation Forms-A and -B.
 * The R8 migration (`20261016090000_r8_catalog_admin_bilingual_names`) uses
 * this exact character class in SQL to split the old single `displayName`
 * into `displayNameAr` / `displayNameEn`; `npm run check:catalog` asserts the
 * SQL and this function agree on a set of samples.
 */
const ARABIC_SCRIPT_RANGES: readonly (readonly [number, number])[] = [
  [0x0600, 0x06ff], // Arabic
  [0x0750, 0x077f], // Arabic Supplement
  [0x08a0, 0x08ff], // Arabic Extended-A
  [0xfb50, 0xfdff], // Arabic Presentation Forms-A
  [0xfe70, 0xfeff], // Arabic Presentation Forms-B
];

export function containsArabicScript(text: string): boolean {
  for (const character of text) {
    const codePoint = character.codePointAt(0)!;
    if (ARABIC_SCRIPT_RANGES.some(([low, high]) => codePoint >= low && codePoint <= high)) {
      return true;
    }
  }
  return false;
}

/**
 * The migration's backfill, as a pure function: which language field an old
 * free-text name (the dropped `displayName` column) lands in. Blank = nowhere.
 */
export function backfillLegacyName(legacyName: string | null): CatalogNameOverride {
  const trimmed = legacyName?.trim() ?? "";
  if (trimmed === "") return { displayNameAr: null, displayNameEn: null };
  return containsArabicScript(trimmed)
    ? { displayNameAr: trimmed, displayNameEn: null }
    : { displayNameAr: null, displayNameEn: trimmed };
}

// ── The order of grades (Y7, D-Y07; one shared list since AA4, D-AA4-1) ─────

/** How many grades the platform ships — "Grade 1" … "Grade 12". */
export const SHARED_GRADE_COUNT = 12;

/** What a grade's place in the one list is read from. */
export type GradeOrderKey = {
  id: string;
  sortOrder: number;
  createdAt: Date;
};

/**
 * The one ordering of catalog grades: `sortOrder` ascending, then `createdAt`,
 * then `id` — so two grades that share a `sortOrder` (a grade a gate created
 * directly, with the column default) still have one stable order. AA4: grades
 * are shared by every education system, so there is one list and no grouping.
 * Every ordered grade read and `nextGrade` use this; nothing sorts grades by
 * name (that put "Grade 10" before "Grade 2").
 */
export function compareGradeOrder(a: GradeOrderKey, b: GradeOrderKey): number {
  if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
  const created = a.createdAt.getTime() - b.createdAt.getTime();
  if (created !== 0) return created;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/**
 * The grade right after `gradeId` among `grades` (any order) — or null for
 * the last one, or when `gradeId` is not among them.
 * Pure: `nextGrade` in lib/db/catalog.ts reads the rows and calls this.
 * A deactivated grade is **not skipped**: the year after Grade 9 is Grade 10
 * even when Grade 10 is switched off, and promotion then refuses rather than
 * moving students two years.
 */
export function nextInGradeOrder<T extends GradeOrderKey>(grades: readonly T[], gradeId: string): T | null {
  const sorted = [...grades].sort(compareGradeOrder);
  const index = sorted.findIndex((grade) => grade.id === gradeId);
  return index === -1 ? null : (sorted[index + 1] ?? null);
}

// ── Where a branch teaches a subject (AA4, D-AA4-5/6) ───────────────────────

/** One limit row: a grade in a system, a grade in every system, or every grade of a system. */
export type SubjectScope = { gradeId: string | null; educationSystemId: string | null };

/** What a class, a session or a form asks about. A missing part is not checked. */
export type ScopeTarget = { gradeId: string | null; educationSystemId: string | null };

/**
 * The branch half of "is this subject offered here": no limit = everywhere;
 * else one row must allow the grade **and** the system. A part the target does
 * not name (a one-time session with no grade) cannot contradict a limit.
 */
export function scopeAllows(scopes: readonly SubjectScope[], target: ScopeTarget): boolean {
  if (scopes.length === 0) return true;
  const fits = (limit: string | null, asked: string | null) => limit === null || asked === null || limit === asked;
  return scopes.some((scope) => fits(scope.gradeId, target.gradeId) && fits(scope.educationSystemId, target.educationSystemId));
}

/**
 * Settings → Catalog asks for grades and systems separately, "in these grades,
 * of these systems"; the rows are every pair of the two (one side empty = all
 * of it, both empty = no limit).
 */
export function scopeRows(gradeIds: readonly string[], educationSystemIds: readonly string[]): SubjectScope[] {
  const grades = [...new Set(gradeIds)];
  const systems = [...new Set(educationSystemIds)];
  if (grades.length === 0) return systems.map((educationSystemId) => ({ gradeId: null, educationSystemId }));
  if (systems.length === 0) return grades.map((gradeId) => ({ gradeId, educationSystemId: null }));
  return grades.flatMap((gradeId) => systems.map((educationSystemId) => ({ gradeId, educationSystemId })));
}

/** The two lists a set of rows was written from (`scopeRows` read back). */
export function scopeLists(scopes: readonly SubjectScope[]): { gradeIds: string[]; educationSystemIds: string[] } {
  const distinct = (values: (string | null)[]) => [...new Set(values.filter((value): value is string => value !== null))];
  return {
    gradeIds: distinct(scopes.map((scope) => scope.gradeId)),
    educationSystemIds: distinct(scopes.map((scope) => scope.educationSystemId)),
  };
}

// ── What a chosen education system pre-fills (AA4, D-AA4-10/11) ─────────────

export type SystemCut = { type: "FIXED" | "PERCENTAGE"; value: number };

/** Piastres (price), and a percent or piastres (cut); null = nothing to fill in. */
export type SystemDefaults = { price: number | null; cut: SystemCut | null };

/**
 * The price and the branch's cut a form starts from once a system is chosen:
 * the branch's own (its pick of the system), else — for the cut — the
 * catalog's `defaultFixedCenterShare` (M13) as a fixed amount, else nothing
 * and the person types it. A default price of 0, and a catalog amount of 0,
 * mean "not set"; a branch's own cut of 0 is a real choice. **Configuration
 * time only**: no payment, receipt or settlement ever reads this (CLAUDE.md
 * rules 2 and 3).
 */
export function systemDefaults(system: {
  basePrice: number | null;
  defaultShareType: SystemCut["type"] | null;
  defaultShareValue: number | null;
  defaultFixedCenterShare: number;
}): SystemDefaults {
  const own =
    system.defaultShareType !== null && system.defaultShareValue !== null
      ? { type: system.defaultShareType, value: system.defaultShareValue }
      : null;
  return {
    price: system.basePrice !== null && system.basePrice > 0 ? system.basePrice : null,
    cut: own ?? (system.defaultFixedCenterShare > 0 ? { type: "FIXED", value: system.defaultFixedCenterShare } : null),
  };
}

/** `systemDefaults` for each of a branch's systems, keyed by catalog id — what a dialog is handed. */
export function systemDefaultsById(
  systems: readonly (Parameters<typeof systemDefaults>[0] & { id: string })[],
): Record<string, SystemDefaults> {
  return Object.fromEntries(systems.map((system) => [system.id, systemDefaults(system)]));
}
