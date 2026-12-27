/**
 * The Explore query string (F5): `view`, `system` (AA4), `grade`, `subject`,
 * `day`, `page`, and (Y15) `branch` — a listed branch's slug.
 * Nothing here is trusted — an id is only ever a value in a scoped `where`
 * (lib/db/public-catalog.ts), and anything malformed is simply dropped.
 */
import { ALL_STUDY } from "../own-study-filter.ts";
import { dateKey } from "../scheduling.ts";

export const EXPLORE_VIEWS = ["branches", "classes", "revisions"] as const;
export type ExploreView = (typeof EXPLORE_VIEWS)[number];

const ID_PATTERN = /^[A-Za-z0-9-]{1,64}$/;
/** The branch slug shape (lib/validation/admin.ts); the read itself decides whether it is listed. */
const SLUG_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/;

function id(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  // Discover's explicit "All" (lib/own-study-filter.ts) is no id.
  return trimmed && trimmed !== ALL_STUDY && ID_PATTERN.test(trimmed) ? trimmed : undefined;
}

export function parseExploreFilters(raw: Record<string, string | undefined>) {
  const day = raw.day?.trim();
  const dayNumber = day && /^[0-6]$/.test(day) ? Number(day) : undefined;
  const branch = raw.branch?.trim().toLowerCase();
  return {
    subjectId: id(raw.subject),
    gradeId: id(raw.grade),
    educationSystemId: id(raw.system),
    day: dayNumber,
    branch: branch && branch.length <= 60 && SLUG_PATTERN.test(branch) ? branch : undefined,
  };
}

/** Any class filter means the class search; otherwise `view` decides, branches by default. */
export function parseExploreView(
  raw: Record<string, string | undefined>,
  filters: ReturnType<typeof parseExploreFilters>,
): ExploreView {
  if (raw.view === "classes" || raw.view === "branches" || raw.view === "revisions") return raw.view;
  return filters.subjectId || filters.gradeId || filters.educationSystemId || filters.day !== undefined || filters.branch
    ? "classes"
    : "branches";
}

const DATE_KEY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Y16 (D-Y16) — the Revisions tab's filters on Discover and Explore: subject,
 * grade, education system (AA4), one day ("YYYY-MM-DD", a real calendar day), and the branch (Explore:
 * a listed branch's slug; Discover: an accessible branch's id — each page
 * reads its own kind). Anything malformed is dropped.
 */
export function parseRevisionFilters(raw: Record<string, string | undefined>) {
  const date = raw.date?.trim();
  const valid = date && DATE_KEY.test(date) && !Number.isNaN(new Date(`${date}T00:00:00.000Z`).getTime());
  const branch = raw.branch?.trim();
  return {
    subjectId: id(raw.subject),
    gradeId: id(raw.grade),
    educationSystemId: id(raw.system),
    date: valid && dateKey(new Date(`${date}T00:00:00.000Z`)) === date ? date : undefined,
    branchSlug:
      branch && branch.length <= 60 && SLUG_PATTERN.test(branch.toLowerCase()) ? branch.toLowerCase() : undefined,
    branchId: id(branch),
  };
}
