import { z } from "zod";

/**
 * Z12 (D-Z12) — the one validator for a typed person name, used by every form
 * on the client (`useKeptForm`) and by every Server Action on the server.
 *
 * - English (`firstName`/`lastName`): Latin letters, spaces, hyphens,
 *   apostrophes and dots, at least one letter (AA1, D-AA1 adds the dot).
 * - Arabic (`firstNameAr`/`lastNameAr`): Arabic letters (with their marks),
 *   spaces and hyphens, at least one letter (AA1 adds the hyphen).
 * - No digits in either, and never the other script.
 * - Both languages are required wherever a name is typed. Editing an old
 *   record with one language missing therefore requires the missing one.
 * - A parent's contact name is optional as a whole, but once any of its four
 *   parts is typed all four are required.
 *
 * Messages are i18n keys resolved under `PersonName.errors` (the shared name
 * block, `components/shared/name-pair-fields.tsx`) and are also present in
 * every form namespace that renders a field error directly. Names are never
 * an identity key (rule 4): nothing matches, links or refuses on them.
 *
 * Relative-import-free on purpose: the gates parse with the real schemas.
 */

export const PERSON_NAME_MAX_LENGTH = 60;

/** Latin letters (with combining marks), spaces, hyphens, apostrophes (straight or curly), dots. */
const LATIN_NAME = /^[\p{Script=Latin}\p{M}\s'’.-]+$/u;
/** Arabic letters (with harakat and other marks), spaces and hyphens — no digits. */
const ARABIC_NAME = /^[\p{Script=Arabic}\p{M}\s-]+$/u;
const LATIN_LETTER = /\p{Script=Latin}/u;
const ARABIC_LETTER = /(?=\p{L})\p{Script=Arabic}/u;
const ANY_DIGIT = /\p{N}/u;

export type NameScript = "latin" | "arabic";

/** The i18n key for a name part's problem, or null when it is fine. */
export function nameScriptError(value: string, script: NameScript): string | null {
  if (script === "latin") {
    return LATIN_NAME.test(value) && LATIN_LETTER.test(value) ? null : "nameLatinOnly";
  }
  return ARABIC_NAME.test(value) && ARABIC_LETTER.test(value) && !ANY_DIGIT.test(value)
    ? null
    : "nameArabicOnly";
}

/** Collapses runs of whitespace — "Mona   Ali" is stored as "Mona Ali". */
function tidy(value: string): string {
  return value.trim().replace(/\s+/g, " ");
}

/** One required name part in one script. */
export function namePart(script: NameScript) {
  return z
    .string({ error: "required" })
    .transform(tidy)
    .pipe(
      z
        .string()
        .min(1, "required")
        .max(PERSON_NAME_MAX_LENGTH, "tooLong")
        .superRefine((value, ctx) => {
          if (value.length === 0) return; // "required" already says it
          const key = nameScriptError(value, script);
          if (key) ctx.addIssue({ code: "custom", message: key });
        }),
    );
}

/** The four required fields of a person's name — spread into a form schema. */
export const personNameFields = {
  firstName: namePart("latin"),
  lastName: namePart("latin"),
  firstNameAr: namePart("arabic"),
  lastNameAr: namePart("arabic"),
};

/** An optional name part: "" / absent → null; otherwise tidied and length-bounded. */
const optionalPart = z
  .string()
  .optional()
  .transform((value) => {
    const cleaned = tidy(value ?? "");
    return cleaned.length > 0 ? cleaned : null;
  })
  .pipe(z.string().max(PERSON_NAME_MAX_LENGTH, "tooLong").nullable());

/** A parent's contact name — four optional parts, checked by `refineParentName`. */
export const parentNameFields = {
  parentFirstName: optionalPart,
  parentLastName: optionalPart,
  parentFirstNameAr: optionalPart,
  parentLastNameAr: optionalPart,
};

const PARENT_PARTS: { key: keyof typeof parentNameFields; script: NameScript }[] = [
  { key: "parentFirstName", script: "latin" },
  { key: "parentLastName", script: "latin" },
  { key: "parentFirstNameAr", script: "arabic" },
  { key: "parentLastNameAr", script: "arabic" },
];

/**
 * The parent name rule, for a `superRefine`: nothing typed is fine; once any
 * part is typed, all four are required and each is in its own script.
 */
export function refineParentName(
  value: Partial<Record<keyof typeof parentNameFields, string | null>>,
  ctx: z.RefinementCtx,
): void {
  const typed = PARENT_PARTS.some(({ key }) => value[key]);
  if (!typed) return;
  for (const { key, script } of PARENT_PARTS) {
    const part = value[key];
    if (!part) {
      ctx.addIssue({ code: "custom", path: [key], message: "parentNameBoth" });
      continue;
    }
    const error = nameScriptError(part, script);
    if (error) ctx.addIssue({ code: "custom", path: [key], message: error });
  }
}

/** Four required parent name parts (a form where the parent's name is the point). */
export const requiredParentNameFields = {
  parentFirstName: namePart("latin"),
  parentLastName: namePart("latin"),
  parentFirstNameAr: namePart("arabic"),
  parentLastNameAr: namePart("arabic"),
};

/** Every i18n key this module can produce — the gates check each namespace carries them. */
export const PERSON_NAME_ERROR_KEYS = [
  "required",
  "tooLong",
  "nameLatinOnly",
  "nameArabicOnly",
  "parentNameBoth",
] as const;
