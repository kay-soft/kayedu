/**
 * BUG4 (note 20) — the closed lists and texts of a change of Owner that the
 * form, the schema and the writer (`lib/db/owner-change.ts`) all read. Pure:
 * safe for a client component.
 */

/** What becomes of the Owner being replaced, once the new one accepts. */
export const OWNER_CHANGE_OUTCOMES = ["STAYS_OWNER", "OTHER_ROLE", "REMOVED"] as const;
export type OwnerChangeOutcomeKey = (typeof OWNER_CHANGE_OUTCOMES)[number];

/** "Stays with another role": never OWNER, never TEACHER (the database refuses both). */
export const OWNER_CHANGE_ROLES = ["MANAGER", "RECEPTIONIST", "ACCOUNTANT"] as const;
export type OwnerChangeRole = (typeof OWNER_CHANGE_ROLES)[number];

/** Message keys under `AdminOrganizations.owner.errors`. */
export type OwnerChangeError =
  | "forbidden"
  | "organizationNotFound"
  | "alreadyOwner"
  | "changeWaiting"
  | "noOpenBranch"
  | "pickOwner"
  | "ownerGone"
  | "pickOutcome"
  | "pickRole"
  | "pickBranch"
  | "changeGone";
