"use server";

import { revalidatePath } from "next/cache";

import type { AnnouncementActionState } from "@/app/[locale]/(admin)/admin/announcements/action-state";
import { requirePlatformAdmin } from "@/lib/auth/tenant";
import { publishAnnouncement, unpublishAnnouncement, type AnnouncementWriteError } from "@/lib/db/announcements";
import { prisma } from "@/lib/db/client";
import { ROUTES } from "@/lib/routes";
import { announcementSchema, unpublishAnnouncementSchema } from "@/lib/validation/announcements";
import { fieldErrorsFrom } from "@/lib/validation/form";

/**
 * KayEdu's announcements (Y22, D-Y22): `requirePlatformAdmin()` → zod → the
 * real `lib/db/announcements.ts`, which re-checks the admin and every rule,
 * writes, and audits `platform.announcement.publish` / `.unpublish` (ids, the
 * audience and the languages — never the text) on the same transaction.
 * Publishing writes no notice: each person's bell works theirs out on read.
 */

const FIELD_OF: Partial<Record<AnnouncementWriteError, string>> = {
  organizationNotFound: "organizationId",
  missingLanguage: "titleEn",
};

function refused(error: AnnouncementWriteError): AnnouncementActionState {
  const field = FIELD_OF[error];
  return field ? { fieldErrors: { [field]: error } } : { error };
}

export async function publishAnnouncementAction(_state: AnnouncementActionState, formData: FormData): Promise<AnnouncementActionState> {
  const admin = await requirePlatformAdmin();
  const parsed = announcementSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: fieldErrorsFrom(parsed.error) };
  const { locale, ...announcement } = parsed.data;
  const result = await publishAnnouncement(prisma, {
    actorUserId: admin.id,
    announcement: { ...announcement, organizationId: announcement.audience === "ORGANIZATION" ? announcement.organizationId : null },
  });
  if (!result.ok) return refused(result.error);
  // Every shell's bell may now owe a notice.
  revalidatePath(`/${locale}${ROUTES.adminAnnouncements}`);
  revalidatePath("/", "layout");
  return { status: "published" };
}

export async function unpublishAnnouncementAction(_state: AnnouncementActionState, formData: FormData): Promise<AnnouncementActionState> {
  const admin = await requirePlatformAdmin();
  const parsed = unpublishAnnouncementSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: "announcementNotFound" };
  const result = await unpublishAnnouncement(prisma, { actorUserId: admin.id, announcementId: parsed.data.announcementId });
  if (!result.ok) return refused(result.error);
  revalidatePath(`/${parsed.data.locale}${ROUTES.adminAnnouncements}`);
  revalidatePath("/", "layout");
  return { status: "unpublished" };
}
