import { z } from "zod";

// Relative imports on purpose (matches lib/validation/auth.ts): the gates parse
// with the real schemas outside the Next.js runtime.
import { localeSchema } from "./auth.ts";

/** "Is this you?" and "Send it to your centers?" (GO3, D-GO3). Message keys resolve under `PhoneRecords.errors`. */
const base = { locale: localeSchema };
const recordId = z.string().trim().min(1).max(64);

/** That's me / Not me: the branch's record the question names. */
export const phoneRecordSchema = z.object({ ...base, recordId });
/** Undo a "Not me". */
export const phoneUndoSchema = z.object({ ...base, answerId: recordId });
/** "I also study at a center": its own confirm step is the only field. */
export const alsoStudiesSchema = z.object(base);
export const phoneShareSchema = z.object({ ...base, send: z.enum(["true", "false"]).transform((value) => value === "true") });

export type PhoneRecordsState = {
  error?: "gone" | "tooLate" | "rateLimited" | "failed";
  status?: "yes" | "no" | "undone" | "also" | "sent" | "notSent";
};
export const IDLE_PHONE_RECORDS_STATE: PhoneRecordsState = {};
