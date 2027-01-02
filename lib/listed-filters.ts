// Relative imports on purpose: `check:filters` and `check:public` run this outside Next.
import { catalogLabelWithSelection, type CatalogWithSelection } from "./catalog.ts";
import { ownStudyFilter, type OwnStudyFilter } from "./own-study-filter.ts";
import { foldSearchText } from "./search.ts";

/**
 * UP2 (D-UP2-5) — the filters **inside** a branch and on a teacher's page, on
 * Discover and on Explore: one rule for the four pages.
 *
 * It works on what the page already read under its own listing rules, so a
 * filter can only take things away: a value in the address that nothing on the
 * page has is ignored, and an unlisted branch can be neither offered nor shown.
 * Only values that exist are offered, and each select offers what is left under
 * the other ones, so no choice leads to an empty page.
 */
export type ListedStudy = CatalogWithSelection & { id: string };
export type Listed = {
  branchId: string;
  branchName: string;
  teacherUserId: string;
  teacherName: string;
  subject: ListedStudy | null;
  grade: ListedStudy | null;
  educationSystem: ListedStudy | null;
  /** A one-time session's title. */
  title?: string | null;
};

export const LISTED_PARAMS = ["branch", "teacher", "system", "grade", "subject"] as const;
export type ListedParam = (typeof LISTED_PARAMS)[number];
export type ListedOption = { value: string; label: string };
export type ListedFilterView = {
  query: string;
  fields: { param: ListedParam; selected: string; /** What "All" posts. */ allValue: string; options: ListedOption[] }[];
  /** The selects that are on; the search is not one. */
  activeCount: number;
  /** The address without the selects, the search kept. */
  reset: [string, string][];
  /** …and without the search. */
  cleared: [string, string][];
};

const QUERY_MAX = 80;

function entryOf(item: Listed, param: ListedParam, locale: string): ListedOption | null {
  if (param === "branch") return { value: item.branchId, label: item.branchName };
  if (param === "teacher") return { value: item.teacherUserId, label: item.teacherName };
  const row = param === "system" ? item.educationSystem : param === "grade" ? item.grade : item.subject;
  return row ? { value: row.id, label: catalogLabelWithSelection(locale, row) ?? "—" } : null;
}

/** Every word typed is the start of a word in the subject, grade, system, title or teacher, in either language. */
function matchesWords(item: Listed, words: readonly string[], alsoNamed: ReadonlyMap<string, string> | undefined, locale: string): boolean {
  const study = [item.subject, item.grade, item.educationSystem].flatMap((row) => (row ? [row.nameEn, row.nameAr, catalogLabelWithSelection(locale, row)] : []));
  const text = [...study, item.title, item.teacherName, alsoNamed?.get(item.teacherUserId)].map((part) => ` ${foldSearchText(part ?? "")}`).join("");
  return words.every((word) => text.includes(` ${word}`));
}

export function listedFilters<T extends Listed>(
  raw: Record<string, string | undefined>,
  items: readonly T[],
  {
    locale,
    params,
    own,
    alsoNamed,
  }: {
    locale: string;
    params: readonly ListedParam[];
    /** Discover: the student's own grade and system start on, where the page has them. */
    own?: { gradeId: string | null; educationSystemId: string | null };
    /** The teachers' names in the other language, for the search. */
    alsoNamed?: ReadonlyMap<string, string>;
  },
): { view: ListedFilterView; matches: (item: Listed) => boolean } {
  const query = (raw.q ?? "").trim().slice(0, QUERY_MAX);
  const words = foldSearchText(query).split(" ").filter(Boolean);
  const chosen = new Map<ListedParam, OwnStudyFilter>(
    params.map((param) => {
      const offered = items.flatMap((item) => entryOf(item, param, locale) ?? []).map((entry) => ({ id: entry.value }));
      const mine = param === "grade" ? (own?.gradeId ?? null) : param === "system" ? (own?.educationSystemId ?? null) : null;
      const typed = ownStudyFilter(raw[param], mine, offered);
      // Nothing here has it: as if it was not in the address.
      return [param, typed.id === "" || offered.some((entry) => entry.id === typed.id) ? typed : ownStudyFilter(undefined, mine, offered)];
    }),
  );
  const passes = (item: Listed, except?: ListedParam) =>
    params.every((param) => param === except || chosen.get(param)!.id === "" || entryOf(item, param, locale)?.value === chosen.get(param)!.id) &&
    (words.length === 0 || matchesWords(item, words, alsoNamed, locale));

  const fields = params.map((param) => {
    const { selected, allValue, id } = chosen.get(param)!;
    const options = new Map<string, ListedOption>();
    for (const item of items) {
      const entry = entryOf(item, param, locale);
      if (entry && !options.has(entry.value) && (entry.value === id || passes(item, param))) options.set(entry.value, entry);
    }
    return { param, selected, allValue, options: [...options.values()].sort((a, b) => a.label.localeCompare(b.label, locale, { numeric: true })) };
  });
  const cleared = params.flatMap((param): [string, string][] => (chosen.get(param)!.allValue ? [[param, chosen.get(param)!.allValue]] : []));
  return {
    view: {
      query,
      fields,
      activeCount: params.filter((param) => chosen.get(param)!.id !== "").length,
      reset: [...(query ? ([["q", query]] as [string, string][]) : []), ...cleared],
      cleared,
    },
    matches: (item) => passes(item),
  };
}

/** A page's address with these params. */
export function withListedParams(path: string, params: readonly [string, string][]): string {
  return params.length === 0 ? path : `${path}?${new URLSearchParams(params.map(([key, value]) => [key, value]))}`;
}

/** The address of another page of the same list: the filters as they are in the address now. */
export function listedPageHref(path: string, raw: Record<string, string | undefined>, params: readonly ListedParam[], page: number): string {
  const kept = [...params, "q" as const].flatMap((param): [string, string][] => (raw[param] ? [[param, raw[param]]] : []));
  return withListedParams(path, [...kept, ...(page > 1 ? ([["page", String(page)]] as [string, string][]) : [])]);
}
