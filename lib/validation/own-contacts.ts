import { z } from "zod";

// Relative imports on purpose — the gates parse the real schemas outside Next.
import { localeSchema } from "./auth.ts";
import { optionalEmail } from "./people.ts";
import { parentNameFields, personNameFields, refineParentName } from "./person-name.ts";
import { optionalPhone } from "./phone-schema.ts";

/**
 * ADD7 — what a teacher sends about their own copy of a student's contact. No schema
 * carries a teacher's id or a branch's: the copy is found among the signed-in
 * account's own. Messages are keys under `People.errors`.
 */
const contactId = z.string().trim().min(1, "notFound").max(64, "notFound");
const base = { locale: localeSchema, contactId };

export const ownContactEditSchema = z
  .object({
    ...base,
    ...personNameFields,
    phone: optionalPhone,
    altPhone: optionalPhone,
    email: optionalEmail,
    ...parentNameFields,
    parentPhone: optionalPhone,
    parentAltPhone: optionalPhone,
    /** Whose the new number is, once that was asked. */
    phoneChange: z.enum(["sameStudent", "wrongPerson"]).optional(),
  })
  .superRefine(refineParentName)
  // Somebody to call. A contact with nobody's number is deleted, not emptied.
  .refine((value) => value.phone !== null || value.parentPhone !== null, { path: ["phone"], message: "phoneRequired" });

export const ownContactDeleteSchema = z.object(base);

/** `error` is a key under `OwnStudents.errors`; field errors are under `People.errors`. */
export type OwnContactState = {
  status?: "saved" | "deleted" | "askWhose";
  error?: string;
  fieldErrors?: Record<string, string>;
  /** With `tooManyPhoneChanges`: until the number may change again. */
  minutes?: number;
};
export const IDLE_OWN_CONTACT_STATE: OwnContactState = {};
