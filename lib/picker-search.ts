import { foldSearchText, matchesPerson } from "./search.ts";

/**
 * How the searchable pickers (`components/ui/combobox.tsx`) decide an entry
 * matches what was typed (R6, docs/04 §11.16).
 *
 * AA14 (U1): a picker of **people** (`people` — the teacher picker) asks the one
 * person search (`lib/search.ts` — each word starts a word of the name, 4+
 * digits are looked for in the phone). A picker of anything else (a class, a
 * center) looks for each typed word anywhere in the label, so "10" finds
 * "Grade 10".
 *
 * Pure and import-light so `npm run check:class-creation` can exercise the
 * real predicate outside Next.js.
 */

export type PickerSearchable = {
  label: string;
  /**
   * Z12 (D-Z12): a person's name in the other language — the label is the
   * page's language — so a picker finds them by either name.
   */
  altLabel?: string | null;
  phone?: string | null;
};

/** A picker of people: the one person search. */
export function matchesPersonOption(query: string, item: PickerSearchable): boolean {
  return matchesPerson(query, { names: [item.label, item.altLabel], phones: [item.phone] });
}

/** A picker of anything else: every typed word is somewhere in the label. */
export function matchesPicker(query: string, item: PickerSearchable): boolean {
  const label = foldSearchText(item.label);
  const alt = item.altLabel ? foldSearchText(item.altLabel) : "";
  return foldSearchText(query)
    .split(" ")
    .every((word) => label.includes(word) || (alt !== "" && alt.includes(word)));
}
