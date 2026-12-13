/**
 * Identity matching — one `User` per person, keyed on verified phone/email
 * (spec §5 "Identity & duplicates", docs/02-architecture.md §3).
 *
 * Registering a person who already exists creates a **new membership /
 * StudentProfile against the existing User**, never a second person. This
 * module owns the predicate that decides "is this the same human?", and it is
 * deliberately free of runtime imports so `npm run check:people` can exercise
 * the real predicate outside the Next.js runtime.
 */

// Phone normalization lives in exactly one place: `lib/phone.ts` (M18,
// CLAUDE.md rule 10) — imported, never redefined, here or anywhere else.
import { normalizePhone } from "./phone.ts";

/** How a candidate matched — surfaced in the UI so nothing merges silently. */
export type ContactMatchField = "email" | "phone";

export type ContactInput = {
  email?: string | null;
  phone?: string | null;
};

export function normalizeEmail(input: string | null | undefined): string | null {
  const value = (input ?? "").trim().toLowerCase();
  return value.length > 0 ? value : null;
}

/** The normalized pair a match is made on. Nulls mean "nothing to match with". */
export function normalizeContact(input: ContactInput): {
  email: string | null;
  phone: string | null;
} {
  return {
    email: normalizeEmail(input.email),
    phone: normalizePhone(input.phone),
  };
}

/** A minimal `User` shape — everything the matcher and the UI need. */
export type IdentityUser = {
  id: string;
  firstName: string;
  lastName: string;
  email: string | null;
  phone: string | null;
  authId: string | null;
};

/**
 * The Prisma `where` that finds an existing person by verified contact.
 * Returns null when the input carries nothing matchable — in which case the
 * caller creates a new person rather than matching everyone with no email.
 */
export function contactMatchWhere(input: ContactInput): {
  OR: ({ email: string } | { phone: string })[];
} | null {
  const { email, phone } = normalizeContact(input);
  const clauses: ({ email: string } | { phone: string })[] = [];
  if (email) clauses.push({ email });
  if (phone) clauses.push({ phone });
  return clauses.length > 0 ? { OR: clauses } : null;
}

// Z12 (D-Z12): a person's name is shown through lib/person-name.ts's
// `displayName(person, locale)` (and `localPersonName` for a branch's own
// record) — the one resolver. `fullName`/`localName` lived here before and
// showed one language only.
