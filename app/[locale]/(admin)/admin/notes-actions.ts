"use server";

import { revalidatePath } from "next/cache";

import type { AdminNoteActionState } from "@/app/[locale]/(admin)/admin/notes-action-state";
import { requirePlatformAdmin } from "@/lib/auth/tenant";
import { addAdminNote } from "@/lib/db/admin-notes";
import { prisma } from "@/lib/db/client";
import { ROUTES } from "@/lib/routes";
import { adminNoteSchema } from "@/lib/validation/announcements";
import { fieldErrorsFrom } from "@/lib/validation/form";

/**
 * KayEdu's internal notes (Y22, D-Y22): `requirePlatformAdmin()` → zod → the
 * real `lib/db/admin-notes.ts`, which re-checks the admin and the subject,
 * writes the note and its `platform.note.create` row (ids only — never the
 * text) on one transaction.
 */
export async function addAdminNoteAction(_state: AdminNoteActionState, formData: FormData): Promise<AdminNoteActionState> {
  const admin = await requirePlatformAdmin();
  const parsed = adminNoteSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: fieldErrorsFrom(parsed.error) };
  const { locale, subject, subjectId, body } = parsed.data;
  const result = await addAdminNote(prisma, {
    actorUserId: admin.id,
    subject: subject === "organization" ? { organizationId: subjectId } : { userId: subjectId },
    body,
  });
  if (!result.ok) return result.error === "invalidNote" ? { fieldErrors: { body: "invalidNote" } } : { error: result.error };
  revalidatePath(`/${locale}${subject === "organization" ? ROUTES.adminOrganization(subjectId) : ROUTES.adminUser(subjectId)}`);
  return { status: "added" };
}
