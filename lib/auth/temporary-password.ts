import { randomInt } from "node:crypto";

// Relative import only: `check:admin` runs this outside Next.
import { passwordChecks } from "../password-policy.ts";

/**
 * A temporary password a platform admin sets for an account (Y19, D-Y19) —
 * shown to the admin once, never stored or logged by the app (Supabase keeps
 * only its hash). 12 symbols in three groups of four (`abcd-2345-wxyz`) from
 * an alphabet without look-alikes (no 0/o, 1/l/i), from the CSPRNG, and it
 * always meets the password policy (`lib/password-policy.ts`): at least one
 * letter and one digit, longer than the minimum.
 */
const LETTERS = "abcdefghjkmnpqrstuvwxyz";
const DIGITS = "23456789";
const ALPHABET = LETTERS + DIGITS;

export const TEMPORARY_PASSWORD_PATTERN = /^[a-z2-9]{4}-[a-z2-9]{4}-[a-z2-9]{4}$/;

export function generateTemporaryPassword(): string {
  for (;;) {
    const symbols = Array.from({ length: 12 }, () => ALPHABET[randomInt(ALPHABET.length)]);
    const candidate = `${symbols.slice(0, 4).join("")}-${symbols.slice(4, 8).join("")}-${symbols.slice(8).join("")}`;
    const met = passwordChecks(candidate);
    if (met.length && met.letter && met.digit) return candidate;
  }
}
