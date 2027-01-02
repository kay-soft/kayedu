import { z } from "zod";

import { localeSchema } from "./auth.ts";

/**
 * ADD3 (D-ADD3) — the Contact window's two calls. Every id is re-resolved in the
 * caller's own branch or workspace; the note's limit is the writer's
 * (`normalizeContactNote`, after trimming).
 */
export const CONTACT_NOTE_MAX = 300;

/** Empty is no note. Counted after trimming, line endings folded, as the browser counts. */
export function normalizeContactNote(typed: string | null): { ok: true; note: string | null } | { ok: false } {
  const note = (typed ?? "").replace(/\r\n?/g, "\n").trim();
  if (note.length > CONTACT_NOTE_MAX) return { ok: false };
  return { ok: true, note: note === "" ? null : note };
}

const recordId = z.string().trim().min(1).max(64);
const dayKey = z.iso.date();

export const contactPlaceSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("student") }),
  z.object({ kind: z.literal("request") }),
  z.object({ kind: z.literal("class"), classGroupId: recordId }),
  z.object({ kind: z.literal("session"), sessionId: recordId }),
  // ADD4: under a report, with the days it covers.
  z.object({ kind: z.literal("report"), from: dayKey, to: dayKey }),
]);
export type ContactPlaceInput = z.infer<typeof contactPlaceSchema>;
export const contactCardSchema = z.object({ studentProfileId: recordId, place: contactPlaceSchema });
export type ContactCardInput = z.infer<typeof contactCardSchema>;

export const markContactedSchema = z.object({
  locale: localeSchema,
  studentProfileId: recordId,
  result: z.enum(["WILL_COME", "NO_ANSWER", "STOPPED", "OTHER"]),
  note: z.string().max(5_000).optional().default(""),
});

export type ContactError = "forbidden" | "notFound" | "pickBranch" | "tooLong";
export type MarkContactedState = {
  error?: ContactError;
  status?: "contacted";
  /** UP2: after any result but "Will come", the classes the student is in now, for whoever may manage classes. */
  classes?: ContactClass[];
};
export const IDLE_MARK_CONTACTED: MarkContactedState = {};

export type ContactClass = { enrollmentId: string; name: string };
export const removeFromClassesSchema = z.object({
  locale: localeSchema,
  studentProfileId: recordId,
  enrollmentIds: z.array(recordId).min(1).max(100),
});
export type RemoveFromClassesState = {
  error?: "forbidden" | "notFound" | "pickBranch";
  status?: "removed";
  removed?: number;
  /** Ticked, and ended or left in the meantime: nothing to take them out of. */
  ended?: number;
};
export const IDLE_REMOVE_FROM_CLASSES: RemoveFromClassesState = {};
