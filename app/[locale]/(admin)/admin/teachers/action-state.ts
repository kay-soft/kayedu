import type { PremiumStatus } from "@/lib/auth/premium";

/** One account as the Teachers page shows it (W6, D-W35) — status worked out on the server. */
export type PremiumAccountView = {
  userId: string;
  name: string;
  email: string | null;
  status: PremiumStatus;
  /** BUG6: the last day the premium is a yearly plan, "YYYY-MM-DD"; null when it is not. */
  yearlyUntilDay: string | null;
  /**
   * AA10 (T37, D-AA10-10): the account's own PERSONAL workspaces — reached
   * only through this teacher, never a centre list. Dates as ISO strings.
   */
  workspaces: { id: string; name: string; color: string | null; archived: boolean; activeClasses: number; students: number }[];
};

export type PremiumActionState = {
  /** The account in view; `null` after a lookup that matched nobody. */
  account?: PremiumAccountView | null;
  /** A key under `AdminPremium.errors`. */
  error?: string;
  fieldErrors?: Record<string, string>;
  status?: "granted" | "extended" | "revoked";
};

export const IDLE_PREMIUM_ACTION_STATE: PremiumActionState = {};
