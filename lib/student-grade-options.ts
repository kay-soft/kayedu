import { catalogLabel, type CatalogLabelSource } from "./catalog.ts";

/**
 * The two lists of a student's own study details (F4, AA4): the shared grades,
 * in their order, and the education systems, by name — from the platform
 * catalog (the *account's* are not a branch's picks, so no branch rename
 * applies: `catalogLabel` with the canonical bilingual names). Pure, so a gate
 * can run it. Only active entries are offered, plus the student's current one
 * when the platform has since deactivated it (kept, never newly chosen — R8).
 */

type StudySource = CatalogLabelSource & { id: string; active: boolean };

export type StudyPickerData = {
  grades: { value: string; label: string }[];
  systems: { value: string; label: string }[];
};

export function studyPickerData(
  locale: string,
  /** `grades` in catalog order (`listCatalogGrades`) — never sorted by name here. */
  catalog: { grades: StudySource[]; systems: StudySource[] },
  current: { gradeId: string | null; educationSystemId: string | null },
  inactiveLabel: string,
): StudyPickerData {
  const options = (rows: StudySource[], currentId: string | null) =>
    rows
      .filter((row) => row.active || row.id === currentId)
      .map((row) => ({
        value: row.id,
        label: row.active ? catalogLabel(locale, row) : `${catalogLabel(locale, row)} · ${inactiveLabel}`,
      }));
  return {
    grades: options(catalog.grades, current.gradeId),
    systems: options(catalog.systems, current.educationSystemId).sort((a, b) => a.label.localeCompare(b.label, locale)),
  };
}
