import { foldSearchText } from "./search.ts";
import { localPersonName, type PersonNameFields, type PersonNameValues } from "./person-name.ts";

/**
 * **A fast name (ADD8, D-ADD8)** — someone who came to one session and gave a
 * name and nothing else. Not a student: no code, phone, account or parent. This
 * is the one rule for the name itself, on the form and on the server, and for
 * showing whose an attendance row or a payment is.
 *
 * Free of the database, so the gate and the form run the same code.
 */

export const FAST_NAME_MIN = 2;
export const FAST_NAME_MAX = 80;
/** One submit: a list pasted into "Add many", or the names ticked from last time. */
export const FAST_NAMES_PER_FORM = 100;

/** "1. ", "2) ", "3- ", "• " at the start of a line of a pasted list, in either set of digits. */
const LIST_MARK = /^\s*(?:[-*\u2022\u2013\u2014]\s*|\p{Nd}{1,3}\s*[.):\u2013\u2014-]\s*)/u;

/** One line, no marks around it, one space between words. */
export function tidyFastName(raw: string): string {
  return raw.replace(/\s+/g, " ").trim();
}

export type FastNameProblem = "nameTooShort" | "nameTooLong" | "nameNotAName" | "nameHasContact";

/**
 * What is wrong with one name, or null. Arabic, English or both. It must hold a
 * letter, and it is a name only: a phone number or an email is refused, because
 * nothing is kept about these people but a name (D-ADD8-2).
 */
export function fastNameProblem(name: string): FastNameProblem | null {
  if (name.length < FAST_NAME_MIN) return "nameTooShort";
  if (name.length > FAST_NAME_MAX) return "nameTooLong";
  if (name.includes("@") || (name.match(/\p{Nd}/gu) ?? []).length >= 7) return "nameHasContact";
  if (!/\p{L}/u.test(name)) return "nameNotAName";
  return null;
}

/** A pasted list: one name on each line. Numbering and empty lines are dropped. */
export function fastNamesFrom(text: string): string[] {
  return text
    .split(/\r\n|\r|\n/)
    .map((line) => tidyFastName(line.replace(LIST_MARK, "")))
    .filter((line) => line.length > 0);
}

/**
 * How two names of ONE session are compared, to ask "Is it the same person?".
 * It asks and never refuses, and it is used for nothing else: no name is ever
 * matched over two sessions (CLAUDE.md rule 4).
 */
export function fastNameKey(name: string): string {
  return foldSearchText(name);
}

/** The names of a form that are already in the session, or twice in the form. In the order typed. */
export function repeatedFastNames(names: readonly string[], already: readonly string[]): string[] {
  const seen = new Set(already.map(fastNameKey));
  const repeated: string[] = [];
  for (const name of names) {
    const key = fastNameKey(name);
    if (seen.has(key)) repeated.push(name);
    seen.add(key);
  }
  return repeated;
}

/** A fast name where a person's name is shown: one name, the same in both languages. */
export function fastPersonName(name: string): PersonNameValues {
  return { firstName: name, lastName: "", firstNameAr: "", lastNameAr: "" };
}

/** What a read selects of a fast name to say whose a row is. */
export const FAST_NAME_SELECT = { select: { id: true, name: true } } as const;

/** Whose an attendance row or a payment is: the student by their name at the branch, or the fast name. */
export function whoName(row: {
  studentProfile: (PersonNameFields & { user: PersonNameFields }) | null;
  fastName: { name: string } | null;
}): PersonNameValues {
  return row.fastName ? fastPersonName(row.fastName.name) : localPersonName(row.studentProfile, row.studentProfile?.user);
}
