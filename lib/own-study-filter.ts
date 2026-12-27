/**
 * **Discover opens on the student's own grade and education system** (F4, AA4;
 * BUG3, note 12 — the Revisions tab too), shown as ordinary filters they can
 * clear. One rule for both tabs and both halves:
 *
 * - nothing chosen in the URL → the account's own one, while the platform still
 *   offers it;
 * - "All" is the explicit `all`: an empty value drops out of the URL, which
 *   would read as "mine" again;
 * - **Reset filters** clears these too (`clearedStudyParams`).
 */
export const ALL_STUDY = "all";

export type OwnStudyFilter = {
  /** The id to filter by; "" for every one. */
  id: string;
  /** What the select shows. */
  selected: string;
  /** What the select's "All" posts. */
  allValue: "" | typeof ALL_STUDY;
};

export function ownStudyFilter(
  param: string | undefined,
  own: string | null,
  offered: readonly { id: string }[],
): OwnStudyFilter {
  const chosen = param?.trim() ?? "";
  const mine = own !== null && offered.some((entry) => entry.id === own) ? own : "";
  const allValue = mine ? ALL_STUDY : "";
  if (chosen === ALL_STUDY) return { id: "", selected: allValue, allValue };
  const id = chosen || mine;
  return { id, selected: id || allValue, allValue };
}

/** The list without its filters: "All" said out loud for each half the account would fill again. */
export function clearedStudyParams(grade: OwnStudyFilter, system: OwnStudyFilter): [string, string][] {
  return [
    ...(grade.allValue ? ([["grade", ALL_STUDY]] as [string, string][]) : []),
    ...(system.allValue ? ([["system", ALL_STUDY]] as [string, string][]) : []),
  ];
}
