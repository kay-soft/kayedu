"use server";

import { revalidatePath } from "next/cache";

import type { AdminActionState } from "@/app/[locale]/(admin)/admin/centers/action-state";
import { requirePlatformAdmin } from "@/lib/auth/tenant";
import { startWorkspaceView } from "@/lib/db/admin-workspaces";
import { prisma } from "@/lib/db/client";
import { endSupportSession } from "@/lib/db/support-sessions";
import { redirect } from "@/lib/i18n/navigation";
import { ROUTES } from "@/lib/routes";
import { localeSchema } from "@/lib/validation/auth";
import { fieldErrorsFrom } from "@/lib/validation/form";
import { supportStartSchema, workspaceViewExitSchema } from "@/lib/validation/admin";

/**
 * KayEdu's read-only view of a teacher's workspace (AA10, T37, D-AA10-11).
 * "Open" (Admin → Teachers, or the user page) and the view's Exit. Both start
 * with `requirePlatformAdmin()`; `lib/db/admin-workspaces.ts` re-checks the
 * admin itself. Opening writes a support session for the workspace and its
 * `platform.workspace.view` row, then lands on the view; Exit closes it and
 * lands back on the teacher's user page.
 */

export async function startWorkspaceViewAction(_state: AdminActionState, formData: FormData): Promise<AdminActionState> {
  const admin = await requirePlatformAdmin();
  const parsed = supportStartSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: fieldErrorsFrom(parsed.error) };
  const { locale, id, reason } = parsed.data;
  const result = await startWorkspaceView(prisma, { actorUserId: admin.id, workspaceId: id, reason });
  if (!result.ok) {
    if (result.error === "reasonRequired" || result.error === "reasonTooLong") return { fieldErrors: { reason: result.error } };
    return { error: result.error };
  }
  redirect({ href: ROUTES.adminWorkspace(id), locale });
  return {};
}

export async function exitWorkspaceViewAction(formData: FormData): Promise<void> {
  const admin = await requirePlatformAdmin();
  const parsed = workspaceViewExitSchema.safeParse(Object.fromEntries(formData));
  const locale = localeSchema.catch("en").parse(formData.get("locale"));
  await endSupportSession(prisma, { actorUserId: admin.id, reason: "EXIT" });
  const href = parsed.success ? ROUTES.adminUser(parsed.data.teacherId) : ROUTES.adminTeachers;
  revalidatePath(`/${locale}${href}`);
  redirect({ href, locale });
}
