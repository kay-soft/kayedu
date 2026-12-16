/**
 * The education system → grade → subject data every catalog picker and filter
 * shares (U3; AA4, docs/04-design-system.md §5 "Catalog pickers"). Pure — no
 * Prisma, no React — so the server builds the data once and the client narrows
 * it, and `npm run check:catalog` can exercise the rule outside Next.
 *
 * AA4 (D-AA4-1/5): the three lists are independent. Grades are shared by every
 * system, and a subject is offered with every grade and system unless the
 * branch limits it (`scopes`) — `scopeAllows` (lib/catalog.ts) is the one
 * rule, here and on the server (`isOffered`).
 */
import { catalogLabel, scopeAllows, type CatalogLabelSource, type SubjectScope } from "./catalog.ts";

export type CatalogOption = { value: string; label: string };
/** `scopes` empty = everywhere. */
export type CatalogSubjectOption = CatalogOption & { scopes: SubjectScope[] };

export type CatalogPickerData = {
  systems: CatalogOption[];
  grades: CatalogOption[];
  subjects: CatalogSubjectOption[];
};

/** A centre's pick, as `scoped(ctx).*.list()` returns it (the name already resolved). */
type PickRow = { id: string; name: string; active: boolean; catalogActive: boolean };

/** The subjects offered for the chosen system and grade ("" = not chosen: nothing to check). */
export function subjectsOffered(
  subjects: CatalogSubjectOption[],
  educationSystemId: string,
  gradeId: string,
): CatalogSubjectOption[] {
  const target = { educationSystemId: educationSystemId || null, gradeId: gradeId || null };
  return subjects.filter((subject) => scopeAllows(subject.scopes, target));
}

/**
 * The picker data for a centre form (class create/edit, one-time session,
 * teacher request). Offered = the centre's pick is active AND the platform has
 * not deactivated the entry (docs/00 §5.1 R8, rule 10 of U3). An existing
 * record's own values (`current`) stay selectable — labelled inactive when
 * they are — so it can be saved unchanged; its subject stays offered for its
 * own grade and system even if the branch has since limited it elsewhere.
 */
export function buildCatalogPicker(
  rows: {
    systems: PickRow[];
    grades: PickRow[];
    subjects: (PickRow & { scopes: SubjectScope[] })[];
  },
  inactiveLabel: (name: string) => string,
  current?: { educationSystemId?: string | null; gradeId?: string | null; subjectId?: string | null } | null,
): CatalogPickerData {
  const offered = (row: PickRow) => row.active && row.catalogActive;
  const label = (row: PickRow) => (offered(row) ? row.name : inactiveLabel(row.name));
  const options = (list: PickRow[], currentId: string | null | undefined) =>
    list.filter((row) => offered(row) || row.id === currentId).map((row) => ({ value: row.id, label: label(row) }));

  return {
    systems: options(rows.systems, current?.educationSystemId),
    grades: options(rows.grades, current?.gradeId),
    subjects: rows.subjects
      .filter((row) => offered(row) || row.id === current?.subjectId)
      .map((row) => {
        const own = { gradeId: current?.gradeId ?? null, educationSystemId: current?.educationSystemId ?? null };
        const keepsOwn = row.id === current?.subjectId && !scopeAllows(row.scopes, own);
        return { value: row.id, label: label(row), scopes: keepsOwn ? [...row.scopes, own] : row.scopes };
      }),
  };
}

/**
 * The same three lists from the **global** catalog, for Discover and Explore:
 * canonical names, grades in catalog order, systems and subjects by name.
 */
export function catalogFilterOptions(
  locale: string,
  rows: {
    systems: (CatalogLabelSource & { id: string })[];
    /** Already in order (`listCatalogGrades`, `publicFilterOptions`). */
    grades: (CatalogLabelSource & { id: string })[];
    subjects: (CatalogLabelSource & { id: string; scopes: SubjectScope[] })[];
  },
): CatalogPickerData {
  const option = (row: CatalogLabelSource & { id: string }) => ({ value: row.id, label: catalogLabel(locale, row) });
  const byLabel = (a: CatalogOption, b: CatalogOption) => a.label.localeCompare(b.label, locale);
  return {
    systems: rows.systems.map(option).sort(byLabel),
    grades: rows.grades.map(option),
    subjects: rows.subjects.map((row) => ({ ...option(row), scopes: row.scopes })).sort(byLabel),
  };
}

/**
 * The options for a centre's system → grade → subject FILTER: every pick,
 * deactivated ones included (history stays filterable), each subject once and
 * never narrowed — a class from before a limit must stay findable.
 */
export function buildCatalogFilter(
  rows: { systems: PickRow[]; grades: PickRow[]; subjects: PickRow[] },
  inactiveLabel: (name: string) => string,
): CatalogPickerData {
  const option = (row: PickRow) => ({ value: row.id, label: row.active ? row.name : inactiveLabel(row.name) });
  return {
    systems: rows.systems.map(option),
    grades: rows.grades.map(option),
    subjects: rows.subjects.map((row) => ({ ...option(row), scopes: [] })),
  };
}
