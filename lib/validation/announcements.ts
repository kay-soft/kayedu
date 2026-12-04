import { z } from "zod";

// Relative imports on purpose — `check:admin` parses through the real schemas
// outside the Next.js runtime (the lib/validation/admin.ts reasoning).
import { localeSchema } from "./auth.ts";
import { ADMIN_NOTE_MAX, ANNOUNCEMENT_AUDIENCES, ANNOUNCEMENT_LIMITS } from "../announcements.ts";

/**
 * The admin's announcement and note inputs (Y22, D-Y22). Messages are keys
 * under `AdminAnnouncements.errors` / `AdminNotes.errors`. The writers
 * (`lib/db/announcements.ts`, `lib/db/admin-notes.ts`) re-check every rule;
 * these only answer the form early.
 */

const id = z.string().trim().min(1, "notFound").max(64, "notFound");

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, "tooLong")
    .default("")
    .transform((value) => (value.length > 0 ? value : null));

export const announcementSchema = z
  .object({
    locale: localeSchema,
    audience: z.enum(ANNOUNCEMENT_AUDIENCES, { error: "required" }),
    organizationId: z
      .string()
      .trim()
      .max(64, "notFound")
      .default("")
      .transform((value) => (value.length > 0 ? value : null)),
    titleAr: optionalText(ANNOUNCEMENT_LIMITS.titleMax),
    bodyAr: optionalText(ANNOUNCEMENT_LIMITS.bodyMax),
    titleEn: optionalText(ANNOUNCEMENT_LIMITS.titleMax),
    bodyEn: optionalText(ANNOUNCEMENT_LIMITS.bodyMax),
  })
  .superRefine((value, ctx) => {
    if (value.audience === "ORGANIZATION" && !value.organizationId) {
      ctx.addIssue({ code: "custom", path: ["organizationId"], message: "organizationRequired" });
    }
    for (const lang of ["Ar", "En"] as const) {
      const title = value[`title${lang}`];
      const body = value[`body${lang}`];
      if (title && !body) ctx.addIssue({ code: "custom", path: [`body${lang}`], message: "bodyRequired" });
      if (body && !title) ctx.addIssue({ code: "custom", path: [`title${lang}`], message: "titleRequired" });
    }
    if (!value.titleAr && !value.bodyAr && !value.titleEn && !value.bodyEn) {
      ctx.addIssue({ code: "custom", path: ["titleEn"], message: "missingLanguage" });
    }
  });

export const unpublishAnnouncementSchema = z.object({
  locale: localeSchema,
  announcementId: id,
});

export const adminNoteSchema = z.object({
  locale: localeSchema,
  subject: z.enum(["organization", "user"]),
  subjectId: id,
  body: z.string().trim().min(1, "required").max(ADMIN_NOTE_MAX, "tooLong"),
});
