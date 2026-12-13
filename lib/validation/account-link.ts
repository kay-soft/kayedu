import { z } from "zod";

// Relative imports on purpose: the gates parse with the real schemas outside Next.
import { localeSchema } from "./auth.ts";

/**
 * Z13 (D-Z13 decision 4): staff fix an account link by hand on a student's or
 * teacher's page. `recordId` is this branch's own record — a student profile
 * id, or a TEACHER membership id — resolved through the scoped helpers, never
 * a `User` id from the client.
 */
const base = {
  locale: localeSchema,
  relation: z.enum(["student", "teacher"]),
  recordId: z.string().uuid(),
};

export const unlinkAccountSchema = z.object(base);

export const linkAccountSchema = z.object({
  ...base,
  /** `find` looks the account up and asks to confirm; `link` links it. */
  intent: z.enum(["find", "link"]),
  /** An exact phone (lib/phone.ts) or email, as staff typed it. */
  account: z.string().trim().min(1, "required").max(254, "tooLong"),
});

/**
 * What the two actions answer. `error` and `fieldErrors` values are keys under
 * `AccountLink.errors`. `found` — the lookup found a blank account: the dialog
 * asks to confirm, naming only what staff typed.
 */
export type AccountLinkActionState = {
  error?: string;
  fieldErrors?: Record<string, string>;
  status?: "found" | "linked" | "unlinked";
  /** The contact the confirm step repeats back — what staff typed, normalized. */
  found?: { kind: "phone" | "email"; value: string };
};

export const IDLE_ACCOUNT_LINK_STATE: AccountLinkActionState = {};
