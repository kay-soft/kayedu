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

// ── Y7 (D-Y07) — the order of grades inside an education system ─────────────

/** What a grade's place in its system is read from. */
export type GradeOrderKey = {
  id: string;
  educationSystemId: string | null;
  sortOrder: number;
  createdAt: Date;
};

/**
 * The one ordering of catalog grades: by education system (the systemless
 * grades are one group of their own), then `sortOrder` ascending, then
 * `createdAt`, then `id` — so two grades that share a `sortOrder` (a grade a
 * gate created directly, with the column default) still have one stable
 * order. Every ordered grade read and `nextGrade` use this; nothing sorts
 * grades by name (that put "Grade 10" before "Grade 2" — backlog entry 27).
 */
export function compareGradeOrder(a: GradeOrderKey, b: GradeOrderKey): number {
  if (a.educationSystemId !== b.educationSystemId) {
    return (a.educationSystemId ?? "").localeCompare(b.educationSystemId ?? "");
  }
  if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
  const created = a.createdAt.getTime() - b.createdAt.getTime();
  if (created !== 0) return created;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/**
 * The grade right after `gradeId` among `grades` (any order; only the rows
 * of `gradeId`'s own system count) — or null for the last grade of its
 * system, or when `gradeId` is not among them.
 * Pure: `nextGrade` in lib/db/catalog.ts reads the rows and calls this.
 * A deactivated grade is **not skipped**: the year after Grade 9 is Grade 10
 * even when Grade 10 is switched off, and promotion then refuses rather than
 * moving students two years.
 */
export function nextInGradeOrder<T extends GradeOrderKey>(grades: readonly T[], gradeId: string): T | null {
  const self = grades.find((grade) => grade.id === gradeId);
  if (!self) return null;
  // Never across systems: the last grade of one system has no next grade.
  const sorted = grades.filter((grade) => grade.educationSystemId === self.educationSystemId).sort(compareGradeOrder);
  return sorted[sorted.findIndex((grade) => grade.id === gradeId) + 1] ?? null;
}
