/**
 * What every billing action answers (Y21, D-Y21). A normal module, not the
 * `"use server"` file: that one may export async functions only.
 */
export type BillingActionState = {
  status?: "saved" | "recorded" | "voided" | "suspended" | "given" | "pricesSaved" | "kept" | "removed" | null;
  /** A key under `AdminBilling.errors`. */
  error?: string | null;
  fieldErrors?: Record<string, string>;
  /** How many branches the Suspend shortcut moved. */
  suspended?: number;
  /** Where the form goes on: a recorded payment's own page, or the payer's when nothing was paid. */
  href?: string;
};

export const IDLE_BILLING_STATE: BillingActionState = {};
