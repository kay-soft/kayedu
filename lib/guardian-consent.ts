import type { GuardianConsentMethod } from "@prisma/client";

/**
 * **Guardian consent, as one branch has it on record (GO1, D-GO1-7).** Pure:
 * the student page, the Students filter, the parent portal and the gates read
 * this one rule. Nothing in the app is blocked by any answer.
 */
export type GuardianConsentFields = {
  /** Staff's own answer at this branch; null follows the account's. */
  guardianConsentNeeded: boolean | null;
  guardianConsentMethod: GuardianConsentMethod | null;
  /** The student's own "Are you under 15?" at sign-up; null = never asked. */
  user: { declaredUnder15: boolean | null };
};

/** `unknown`: nobody has said — a student staff added, or an account older than GO1. */
export type GuardianConsentState = "received" | "missing" | "notNeeded" | "unknown";

export function guardianConsentNeeded(row: GuardianConsentFields): boolean | null {
  return row.guardianConsentNeeded ?? row.user.declaredUnder15;
}

export function guardianConsentState(row: GuardianConsentFields): GuardianConsentState {
  if (row.guardianConsentMethod) return "received";
  const needed = guardianConsentNeeded(row);
  return needed === null ? "unknown" : needed ? "missing" : "notNeeded";
}
