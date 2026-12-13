/**
 * A person's name, shown (Z12, D-Z12) — the one resolver (CLAUDE.md rule 10).
 *
 * Every person has a name in English (`firstName`/`lastName`, Latin script)
 * and in Arabic (`firstNameAr`/`lastNameAr`). They are the same person's two
 * names, typed by a person — never a translation the app makes. A page shows
 * the Arabic name in `ar` and the English name in `en`; when the name in the
 * page's language is empty it falls back to the other. Receipts and prints
 * use the page's language, the ID card its own, a notice the reader's — all
 * by passing that locale here.
 *
 * Names never match, link or refuse anyone (rule 4): nothing here is an
 * identity key. Free of runtime imports so the gates exercise it directly.
 */

import { personInitials } from "./initials.ts";

/** Any record that carries a name pair: `User`, `Membership`, `StudentProfile`. */
export type PersonNameFields = {
  firstName?: string | null;
  lastName?: string | null;
  firstNameAr?: string | null;
  lastNameAr?: string | null;
};

/** A name pair with every part present (possibly empty) — what forms edit. */
export type PersonNameValues = {
  firstName: string;
  lastName: string;
  firstNameAr: string;
  lastNameAr: string;
};

/**
 * A name pair as a writer takes it: the English name always (the columns are
 * required on `User`), the Arabic one optional at the writer — the forms
 * require both (`lib/validation/person-name.ts`); a gate or the seed may pass
 * only English, and an old record may have no Arabic name yet.
 */
export type PersonNameInput = {
  firstName: string;
  lastName: string;
  firstNameAr?: string | null;
  lastNameAr?: string | null;
};

/** The four columns, for a Prisma `select` (spread it: `{ ...PERSON_NAME_SELECT }`). */
export const PERSON_NAME_SELECT = {
  firstName: true,
  lastName: true,
  firstNameAr: true,
  lastNameAr: true,
} as const;

/** `"-"` is the data model's single-name placeholder for a last name. */
function part(value: string | null | undefined): string {
  const trimmed = (value ?? "").trim();
  return /^-+$/.test(trimmed) ? "" : trimmed;
}

function join(first: string | null | undefined, last: string | null | undefined): string {
  return [part(first), part(last)].filter(Boolean).join(" ");
}

/** The English name alone ("" when none). */
export function englishName(person: PersonNameFields): string {
  return join(person.firstName, person.lastName);
}

/** The Arabic name alone ("" when none). */
export function arabicName(person: PersonNameFields): string {
  return join(person.firstNameAr, person.lastNameAr);
}

/**
 * The name to show in `locale`: the Arabic name in `ar`, the English name
 * otherwise, falling back to the other language when that one is empty.
 */
export function displayName(person: PersonNameFields | null | undefined, locale: string): string {
  if (!person) return "";
  const ar = arabicName(person);
  const en = englishName(person);
  return locale === "ar" ? ar || en : en || ar;
}

/** The first name alone, in `locale` (greetings, "Hi Mona"), with the same fallback. */
export function displayFirstName(person: PersonNameFields | null | undefined, locale: string): string {
  if (!person) return "";
  const ar = part(person.firstNameAr);
  const en = part(person.firstName);
  return locale === "ar" ? ar || en : en || ar;
}

/**
 * The first and last name parts in `locale`, with the same fallback as
 * `displayName` — for an avatar monogram (`personInitials`).
 */
export function displayNameParts(
  person: PersonNameFields | null | undefined,
  locale: string,
): { first: string; last: string } {
  if (!person) return { first: "", last: "" };
  const ar = { first: part(person.firstNameAr), last: part(person.lastNameAr) };
  const en = { first: part(person.firstName), last: part(person.lastName) };
  const hasAr = Boolean(ar.first || ar.last);
  const hasEn = Boolean(en.first || en.last);
  if (locale === "ar") return hasAr || !hasEn ? ar : en;
  return hasEn || !hasAr ? en : ar;
}

/** The avatar monogram for `displayName(person, locale)` — the one initials rule. */
export function displayInitials(person: PersonNameFields | null | undefined, locale: string): string {
  const { first, last } = displayNameParts(person, locale);
  return personInitials(first, last);
}

/**
 * The name a branch has on file for a person — a `StudentProfile`/`Membership`
 * local record (docs/01 §6) — falling back, field by field, to the global
 * `User` only for a record whose local name was never seeded. Each language
 * falls back as a pair, so a local English name is never mixed with the
 * account's Arabic one half-way.
 */
export function localPersonName(
  local: PersonNameFields | null | undefined,
  global: PersonNameFields | null | undefined,
): PersonNameValues {
  const l = local ?? {};
  const g = global ?? {};
  const localEn = l.firstName != null || l.lastName != null;
  const localAr = l.firstNameAr != null || l.lastNameAr != null;
  return {
    firstName: (localEn ? l.firstName : g.firstName) ?? "",
    lastName: (localEn ? l.lastName : g.lastName) ?? "",
    firstNameAr: (localAr ? l.firstNameAr : localEn ? null : g.firstNameAr) ?? "",
    lastNameAr: (localAr ? l.lastNameAr : localEn ? null : g.lastNameAr) ?? "",
  };
}

/**
 * The name in the *other* language, for search only (a picker's `altLabel`):
 * "" when the person has no name there, so nothing is matched twice.
 */
export function otherLanguageName(person: PersonNameFields | null | undefined, locale: string): string {
  if (!person) return "";
  return locale === "ar" ? englishName(person) : arabicName(person);
}

/** `localPersonName` then `displayName` — the common "this branch's name for them". */
export function localDisplayName(
  local: PersonNameFields | null | undefined,
  global: PersonNameFields | null | undefined,
  locale: string,
): string {
  return displayName(localPersonName(local, global), locale);
}

/** A stable sort key for a list of people in `locale` (the shown name). */
export function compareDisplayNames(locale: string) {
  const collator = new Intl.Collator(locale === "ar" ? "ar" : "en");
  return (a: PersonNameFields, b: PersonNameFields): number =>
    collator.compare(displayName(a, locale), displayName(b, locale));
}

/** The parent contact name on a `StudentProfile`, as a name pair. */
export function parentNameFields(profile: {
  parentFirstName?: string | null;
  parentLastName?: string | null;
  parentFirstNameAr?: string | null;
  parentLastNameAr?: string | null;
}): PersonNameFields {
  return {
    firstName: profile.parentFirstName,
    lastName: profile.parentLastName,
    firstNameAr: profile.parentFirstNameAr,
    lastNameAr: profile.parentLastNameAr,
  };
}
