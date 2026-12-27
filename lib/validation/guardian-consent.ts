import { z } from "zod";

// Relative on purpose: the gates parse with the real schemas outside Next.
import { localeSchema } from "./auth.ts";

const recordId = z.string().trim().min(1).max(64);

/** Staff's answers on a student's page (GO1). Who acts, and at which branch, comes from the session. */
export const staffConsentSchema = z.object({
  locale: localeSchema,
  studentProfileId: recordId,
  change: z.enum(["needed", "notNeeded", "received", "removed"]),
});

/** A linked parent's confirmation (GO1). The record is checked against the parent's own children. */
export const confirmChildConsentSchema = z.object({
  locale: localeSchema,
  studentProfileId: recordId,
});

export type ParentConsentState = { status?: "saved"; error?: string };
export const IDLE_PARENT_CONSENT_STATE: ParentConsentState = {};
