/**
 * What every billing action answers (Y21, D-Y21). A normal module, not the
 * `"use server"` file: that one may export async functions only.
 */
export type BillingActionState = {
  status?: "saved" | "recorded" | "voided" | "suspended" | "given" | "pricesSaved" | null;
  /** A key under `AdminBilling.errors`. */
  error?: string | null;
  fieldErrors?: Record<string, string>;
  /** How many branches the Suspend shortcut moved. */
  suspended?: number;
  /** The payer's own billing page, after a subscription was given. */
  href?: string;
};

export const IDLE_BILLING_STATE: BillingActionState = {};
