/**
 * BUG3 (note 7) — **what was typed in a search that found nobody becomes the
 * start of the new-student form**: a phone fills the phone, an address the
 * email, a name the name in the language it was typed in. The desk, the
 * session page and the class page all open the form through this one rule.
 *
 * A guess that is wrong costs a correction; a wrong value saved unseen costs
 * more. So only text that can be read one way is used: a student code, a
 * scanned card and mixed text ("laila 1004") fill nothing.
 *
 * Pure and import-light: the browser runs it, and the gates outside Next.js.
 */
import { formatPhone, looksLikePhone, mobileStart, normalizePhone, withoutHiddenMarks } from "./phone.ts";

export type NewStudentPrefill = {
  firstName?: string;
  lastName?: string;
  firstNameAr?: string;
  lastNameAr?: string;
  phone?: string;
  email?: string;
};

/** The grade and education system a new student starts with: the class's or the session's own. */
export type NewStudentStudy = { gradeId: string | null; educationSystemId: string | null };

const ARABIC_LETTER = /[\u0621-\u064a\u066e-\u06d3]/;
const LATIN_LETTER = /[A-Za-z\u00c0-\u024f]/;
const ANY_DIGIT = /[\d\u0660-\u0669\u06f0-\u06f9]/;

/** What the form starts with for this typed text; an empty object when it says nothing sure. */
export function prefillFromQuery(query: string): NewStudentPrefill {
  const typed = withoutHiddenMarks(query).replace(/\s+/g, " ").trim();
  if (typed === "") return {};
  if (typed.includes("@")) return /\s/.test(typed) ? {} : { email: typed.toLowerCase() };

  if (looksLikePhone(typed)) {
    if (normalizePhone(typed)) return { phone: formatPhone(typed) };
    // Part of a number ("0101 23", "+20 101 23"): what was typed, to be finished.
    const start = mobileStart(typed);
    return start ? { phone: start } : {};
  }

  // A card (or one typed under another keyboard language) always carries digits: not a name.
  const arabic = ARABIC_LETTER.test(typed);
  const latin = LATIN_LETTER.test(typed);
  if (ANY_DIGIT.test(typed) || arabic === latin) return {};
  const [first, ...rest] = typed.split(" ");
  const last = rest.join(" ");
  return arabic
    ? { firstNameAr: first, ...(last ? { lastNameAr: last } : {}) }
    : { firstName: first, ...(last ? { lastName: last } : {}) };
}

type OfferedRow = { id: string; name: string; active: boolean; catalogActive: boolean };

/** The form's grade and system pickers: what this branch can place a new student in (R8), the switched-off ones named so. */
export function newStudentOptions(
  grades: readonly OfferedRow[],
  systems: readonly OfferedRow[],
  labels: { inactive: string; none: string },
): { grades: { value: string; label: string }[]; systems: { value: string; label: string }[]; noneLabel: string } {
  const options = (rows: readonly OfferedRow[]) =>
    rows
      .filter((row) => row.catalogActive)
      .map((row) => ({ value: row.id, label: row.active ? row.name : `${row.name} · ${labels.inactive}` }));
  return { grades: options(grades), systems: options(systems), noneLabel: labels.none };
}

/** A class's grade or system as the form's start — only when this branch still offers it (else the field stays empty). */
export function offeredValue(options: readonly { value: string }[], id: string | null | undefined): string {
  return id && options.some((option) => option.value === id) ? id : "";
}
