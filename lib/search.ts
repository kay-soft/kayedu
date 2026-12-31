import type { Prisma } from "@prisma/client";

import { likeSearchToken } from "./like.ts";
import { looksLikePhone, normalizePhone, phoneMatchesQuery, phoneSearchDigits, typedDigits, withoutHiddenMarks } from "./phone.ts";

/**
 * AA14 (U1, D-AA14-1…5) — **the one person search**: what a typed query means,
 * the database `where` for it, the same rule in memory, and the order of the
 * results. Every student, teacher and account search in the product calls this
 * file (reception, Students, Teachers, the enrol, block, sell and roster
 * pickers, the teacher portal, workspaces, the admin's Users); there is no
 * second implementation (`check:people` fails on one).
 *
 * A search finds **real matches only** — something the person typed is there,
 * in one piece:
 *
 * - **digits** ("696", "0105 135", "+20 105…", Arabic-Indic digits): a student
 *   code that **starts with** them, and — from 4 digits — a phone that contains
 *   them as one run. 1–3 digits search codes only. Never a name.
 * - **letters**: every word is the **start of a word** in the person's English
 *   or Arabic name, in any order. Case, accents, harakat, alef forms, taa
 *   marbuta / haa and alef maqsura / yaa do not matter (`foldSearchText`).
 * - **an "@"**: the email, and nothing else.
 * - **both** ("laila 1004"): each word by its own rule, all of them.
 *
 * Order: exact code, code prefix, exact phone, phone, name — then by the shown
 * name. Nothing here is fuzzy: no similarity, no scattered digits.
 *
 * In the database names are matched on `nameSearch`, the folded copy a trigger
 * keeps beside the four name columns (docs/01 "Search column"). Pure and
 * import-light: the pickers use it in the browser, the gates outside Next.js.
 */

/** Below this many digits a query is a student code, never a piece of a phone. */
export const PHONE_SEARCH_MIN_DIGITS = 4;

const MAX_WORDS = 5;

// Combining accents, Arabic signs, harakat / madda / hamza marks, superscript
// alef, Quranic marks, tatweel. The migration's trigger strips the same ranges.
const MARKS = /[\u0300-\u036f\u0610-\u061a\u064b-\u065f\u0670\u06d6-\u06ed\u0640]/g;
/** alef wasla, alef maqsura, taa marbuta, Persian kaf and yeh → the plain Arabic letter. */
const LETTER_FORMS: Record<string, string> = {
  "\u0671": "\u0627",
  "\u0649": "\u064a",
  "\u0629": "\u0647",
  "\u06a9": "\u0643",
  "\u06cc": "\u064a",
};
const APOSTROPHES = /['`\u2018\u2019\u02bc]/g;
const SEPARATORS = /[-.,/()_\u2010-\u2015]/g;

/**
 * Text as search compares it: compatibility forms and accents undone, Arabic
 * marks removed, lower case, one letter for each family of forms, words
 * separated by one space. The SQL trigger `kayedu_name_search` (migration AA14)
 * is this function; `check:people` compares the two.
 */
export function foldSearchText(value: string): string {
  return value
    .normalize("NFKD")
    .replace(MARKS, "")
    .toLowerCase()
    .replace(/[\u0671\u0649\u0629\u06a9\u06cc]/g, (letter) => LETTER_FORMS[letter])
    .replace(APOSTROPHES, "")
    .replace(SEPARATORS, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export type SearchWord =
  /** The start of a word in a name, folded. */
  | { kind: "name"; starts: string }
  /** `code`: the start of a student code (null when typed as an international number). `phone`: a run inside a phone (null under 4 digits). */
  | { kind: "digits"; code: string | null; phone: string | null; exactPhone: string | null };

export type SearchQuery =
  /** Nothing typed: no condition at all. */
  | { kind: "empty" }
  /** Typed, but nothing searchable ("%", "-"): matches nobody, never everybody (SEC-61). */
  | { kind: "nothing" }
  | { kind: "email"; email: string }
  | { kind: "words"; words: SearchWord[] };

function digitsWord(typed: string): SearchWord | null {
  const digits = typedDigits(typed);
  if (digits === "") return null;
  const phone = phoneSearchDigits(typed);
  return {
    kind: "digits",
    code: typed.trim().startsWith("+") || digits.startsWith("00") ? null : digits,
    phone: phone.length >= PHONE_SEARCH_MIN_DIGITS ? phone : null,
    exactPhone: normalizePhone(typed),
  };
}

/** "ahmed 0101 234" — digits typed in groups are one number. */
function joinDigitGroups(parts: string[]): string[] {
  const out: string[] = [];
  for (const part of parts) {
    const last = out.length - 1;
    if (last >= 0 && looksLikePhone(part) && looksLikePhone(out[last])) out[last] += part;
    else out.push(part);
  }
  return out;
}

/** What was typed, as the rule reads it. */
export function parseSearch(query: string): SearchQuery {
  const typed = withoutHiddenMarks(query).trim();
  if (typed === "") return { kind: "empty" };
  if (typed.includes("@")) {
    // `_` is common in an address and stays: LIKE reads it as "any one character".
    const email = typed.replace(/[\\%\s]/g, "").toLowerCase();
    return /[^@_]/.test(email) ? { kind: "email", email } : { kind: "nothing" };
  }
  const words: SearchWord[] = [];
  const parts = looksLikePhone(typed) ? [typed] : joinDigitGroups(typed.split(/\s+/));
  for (const part of parts) {
    if (looksLikePhone(part)) {
      const word = digitsWord(part);
      if (word) words.push(word);
      continue;
    }
    for (const starts of foldSearchText(likeSearchToken(part)).split(" ")) {
      if (starts !== "") words.push({ kind: "name", starts });
    }
  }
  return words.length === 0 ? { kind: "nothing" } : { kind: "words", words: words.slice(0, MAX_WORDS) };
}

// ── In the database ─────────────────────────────────────────────────────────

/** A condition no row meets. */
const NOBODY = { id: { in: [] as string[] } };

const nameStarts = (starts: string) => ({ contains: ` ${starts}` });

/** Rows whose name, in either language, has one of these **whole** names in it as folded text — "Same name" (ADD6), which then compares them exactly. */
export const fullNameWhere = (foldedNames: readonly string[]): { OR: { nameSearch: { contains: string } }[] } => ({
  OR: foldedNames.map((name) => ({ nameSearch: nameStarts(name) })),
});

export type StudentSearchOptions = {
  /**
   * The account behind the record, when the record has no name of its own.
   * False for a PERSONAL workspace: its teacher never learns the account behind
   * a linked student (W8b), so a search must not confirm its name either.
   */
  account?: boolean;
  /** The student's phones and the parent's phone. False where the reader is not shown phones. */
  phones?: boolean;
  /** The email this branch has on file. False where the reader is not shown it. */
  email?: boolean;
};

/**
 * `StudentProfile` rows a query finds — undefined when nothing was typed. The
 * branch's own record is searched: its name (the account's only when the
 * record has none), its code, the student's two phones and the parent's phone.
 */
export function studentSearchWhere(
  query: string,
  { account = true, phones = true, email = true }: StudentSearchOptions = {},
): Prisma.StudentProfileWhereInput | undefined {
  const parsed = parseSearch(query);
  if (parsed.kind === "empty") return undefined;
  if (parsed.kind === "nothing") return NOBODY;
  if (parsed.kind === "email") {
    return email ? { email: { contains: parsed.email, mode: "insensitive" } } : NOBODY;
  }
  return {
    AND: parsed.words.map((word): Prisma.StudentProfileWhereInput => {
      if (word.kind === "name") {
        const name = nameStarts(word.starts);
        return { OR: [{ nameSearch: name }, ...(account ? [{ nameSearch: "", user: { nameSearch: name } }] : [])] };
      }
      const phone = phones && word.phone ? { contains: word.phone } : null;
      const or: Prisma.StudentProfileWhereInput[] = [
        ...(word.code ? [{ studentCode: { startsWith: word.code } }] : []),
        ...(phone ? [{ phone }, { altPhone: phone }, { parentPhone: phone }] : []),
      ];
      return or.length > 0 ? { OR: or } : NOBODY;
    }),
  };
}

/** What the one file that reads those contacts puts in its `where` (lib/db/private-contacts.ts). */
type OwnContactSearch = {
  AND?: OwnContactSearch[];
  OR?: OwnContactSearch[];
  id?: { in: string[] };
  nameSearch?: { contains: string };
  email?: { contains: string; mode: "insensitive" };
  studentProfile?: { studentCode: { startsWith: string } };
} & Partial<Record<"phone" | "altPhone" | "parentPhone" | "parentAltPhone", { contains: string }>>;

/**
 * ADD7 — a teacher's own list of their private students: the names and numbers they
 * typed themselves, and the student's code.
 */
export function ownContactSearchWhere(query: string): OwnContactSearch | undefined {
  const parsed = parseSearch(query);
  if (parsed.kind === "empty") return undefined;
  if (parsed.kind === "nothing") return NOBODY;
  if (parsed.kind === "email") return { email: { contains: parsed.email, mode: "insensitive" } };
  return {
    AND: parsed.words.map((word): OwnContactSearch => {
      if (word.kind === "name") return { nameSearch: nameStarts(word.starts) };
      const phone = word.phone ? { contains: word.phone } : null;
      const or: OwnContactSearch[] = [
        ...(word.code ? [{ studentProfile: { studentCode: { startsWith: word.code } } }] : []),
        ...(phone ? [{ phone }, { altPhone: phone }, { parentPhone: phone }, { parentAltPhone: phone }] : []),
      ];
      return or.length > 0 ? { OR: or } : NOBODY;
    }),
  };
}

/**
 * BUG5 (D-BUG5-2) — a **whole** student code or a **whole** phone number, typed
 * alone: what a teacher may find a student of the branch by, who may not browse
 * them. Null for anything else — part of a number, a name, an email, a code and
 * a name together.
 */
export function exactStudentKey(query: string): { code: string | null; phone: string | null } | null {
  const parsed = parseSearch(query);
  if (parsed.kind !== "words" || parsed.words.length !== 1) return null;
  const [word] = parsed.words;
  if (word.kind !== "digits" || (!word.code && !word.exactPhone)) return null;
  return { code: word.code, phone: word.exactPhone };
}

/** `StudentProfile` rows whose code **is** what was typed, or whose own phone is. Never the parent's phone, never a part. */
export function studentExactWhere(query: string): Prisma.StudentProfileWhereInput {
  const key = exactStudentKey(query);
  if (!key) return NOBODY;
  return {
    OR: [
      ...(key.code ? [{ studentCode: key.code }] : []),
      ...(key.phone ? [{ phone: key.phone }, { altPhone: key.phone }] : []),
    ],
  };
}

/** The staff-side teacher search: this branch's own name, phones and email for them (no student code). */
export function teacherSearchWhere(query: string): Prisma.MembershipWhereInput | undefined {
  const parsed = parseSearch(query);
  if (parsed.kind === "empty") return undefined;
  if (parsed.kind === "nothing") return NOBODY;
  if (parsed.kind === "email") return { email: { contains: parsed.email, mode: "insensitive" } };
  return {
    AND: parsed.words.map((word): Prisma.MembershipWhereInput => {
      if (word.kind === "name") {
        const name = nameStarts(word.starts);
        return { OR: [{ nameSearch: name }, { nameSearch: "", user: { nameSearch: name } }] };
      }
      if (!word.phone) return NOBODY;
      const phone = { contains: word.phone };
      return { OR: [{ phone }, { altPhone: phone }] };
    }),
  };
}

/**
 * The admin's Users search: the account's own names, email and phones, the
 * phone each branch has on file, and the student codes its records carry.
 */
export function accountSearchWhere(query: string): Prisma.UserWhereInput | undefined {
  const parsed = parseSearch(query);
  if (parsed.kind === "empty") return undefined;
  if (parsed.kind === "nothing") return NOBODY;
  if (parsed.kind === "email") return { email: { contains: parsed.email, mode: "insensitive" } };
  return {
    AND: parsed.words.map((word): Prisma.UserWhereInput => {
      if (word.kind === "name") return { nameSearch: nameStarts(word.starts) };
      const phone = word.phone ? { contains: word.phone } : null;
      const or: Prisma.UserWhereInput[] = [
        ...(word.code ? [{ studentProfiles: { some: { studentCode: { startsWith: word.code } } } }] : []),
        ...(phone
          ? [
              { phone },
              { contactPhone: phone },
              { memberships: { some: { phone } } },
              { studentProfiles: { some: { phone } } },
            ]
          : []),
      ];
      return or.length > 0 ? { OR: or } : NOBODY;
    }),
  };
}

// ── In memory: the pickers, the filters on a loaded list, and the order ─────

/** What one person can be found by. `names`: each language's full name. */
export type SearchablePerson = {
  names: readonly (string | null | undefined)[];
  codes?: readonly (string | null | undefined)[];
  phones?: readonly (string | null | undefined)[];
  email?: string | null;
};

const RANK = { exactCode: 0, codePrefix: 1, exactPhone: 2, phone: 3, name: 4 } as const;

/** How well a person matches (0 is best), or null when they do not. An empty query matches everyone. */
export function searchRank(query: string | SearchQuery, person: SearchablePerson): number | null {
  const parsed = typeof query === "string" ? parseSearch(query) : query;
  if (parsed.kind === "empty") return RANK.name;
  if (parsed.kind === "nothing") return null;
  if (parsed.kind === "email") return (person.email ?? "").toLowerCase().includes(parsed.email) ? RANK.name : null;

  const names = person.names.map((name) => ` ${foldSearchText(name ?? "")}`);
  let best: number = RANK.name;
  for (const word of parsed.words) {
    let rank: number | null = null;
    if (word.kind === "name") {
      if (names.some((name) => name.includes(` ${word.starts}`))) rank = RANK.name;
    } else {
      const { code, phone, exactPhone } = word;
      const codes = (person.codes ?? []).filter((value): value is string => Boolean(value));
      const phones = (person.phones ?? []).filter((value): value is string => Boolean(value));
      if (code && codes.includes(code)) rank = RANK.exactCode;
      else if (code && codes.some((value) => value.startsWith(code))) rank = RANK.codePrefix;
      else if (exactPhone && phones.some((value) => normalizePhone(value) === exactPhone)) rank = RANK.exactPhone;
      else if (phone && phones.some((value) => phoneMatchesQuery(value, phone))) rank = RANK.phone;
    }
    if (rank === null) return null;
    best = Math.min(best, rank);
  }
  return best;
}

export function matchesPerson(query: string, person: SearchablePerson): boolean {
  return searchRank(query, person) !== null;
}

/**
 * Results in the order the rule gives: exact code, code prefix, exact phone,
 * phone, name — then alphabetical by the name shown on the page. Rows the
 * database matched are only ordered here, never dropped.
 */
export function rankPeople<T>(
  query: string,
  rows: readonly T[],
  describe: (row: T) => { person: SearchablePerson; name: string },
  locale: string,
): T[] {
  const parsed = parseSearch(query);
  const collator = new Intl.Collator(locale === "ar" ? "ar" : "en", { numeric: true });
  return rows
    .map((row, index) => {
      const { person, name } = describe(row);
      return { row, index, name, rank: searchRank(parsed, person) ?? RANK.name + 1 };
    })
    .sort((a, b) => a.rank - b.rank || collator.compare(a.name, b.name) || a.index - b.index)
    .map((entry) => entry.row);
}
