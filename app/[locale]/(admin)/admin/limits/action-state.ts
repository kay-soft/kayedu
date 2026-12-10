/**
 * What the limit actions answer (Z11, D-Z11). A normal module, not the
 * `"use server"` file: that one may export async functions only.
 */
export type LimitActionState = {
  status?: "saved" | "reset" | "unchanged" | null;
  /** A key under `AdminLimits.errors`. */
  error?: string | null;
  fieldErrors?: Record<string, string>;
};

export const IDLE_LIMIT_STATE: LimitActionState = {};
