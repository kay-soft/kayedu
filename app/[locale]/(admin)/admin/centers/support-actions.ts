"use server";

import { revalidatePath } from "next/cache";

import { getLiveSupport, requirePlatformAdmin } from "@/lib/auth/tenant";
import { clearActiveCenterId } from "@/lib/auth/active-center";
import { prisma } from "@/lib/db/client";
import { endSupportSession, startSupportSession } from "@/lib/db/support-sessions";
import { redirect } from "@/lib/i18n/navigation";
import { ROUTES } from "@/lib/routes";
import { fieldErrorsFrom } from "@/lib/validation/form";
import { localeSchema } from "@/lib/validation/auth";
import { supportStartSchema } from "@/lib/validation/admin";
import type { AdminActionState } from "@/app/[locale]/(admin)/admin/centers/action-state";

/**
 * Support mode (Y20, D-Y20). "Open as support" on `/admin/centers/[id]` and
 * the banner's Exit. Both start with `requirePlatformAdmin()`; the data layer
 * (`lib/db/support-sessions.ts`) re-checks the admin itself. Opening lands on
 * the branch's own Dashboard, where the admin is an OWNER-equivalent at that
 * one branch for 60 minutes; Exit lands back on the branch's admin page.
 */

export async function startSupportAction(_state: AdminActionState, formData: FormData): Promise<AdminActionState> {
  const admin = await requirePlatformAdmin();
  const parsed = supportStartSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: fieldErrorsFrom(parsed.error) };
  const { locale, id, reason } = parsed.data;

  const result = await startSupportSession(prisma, { actorUserId: admin.id, centerId: id, reason });
  if (!result.ok) {
    if (result.error === "reasonRequired" || result.error === "reasonTooLong") {
      return { fieldErrors: { reason: result.error } };
    }
    return { error: result.error === "branchUnavailable" ? "supportBranchUnavailable" : result.error };
  }
  // The branch the admin's browser may have chosen earlier never matters in
  // support mode (the session decides), but a stale one must not outlive it.
  await clearActiveCenterId();
  redirect({ href: ROUTES.centerDashboard, locale });
  return {};
}

export async function exitSupportAction(formData: FormData): Promise<void> {
  const admin = await requirePlatformAdmin();
  const locale = localeSchema.catch("en").parse(formData.get("locale"));
  const live = await getLiveSupport();
  await endSupportSession(prisma, { actorUserId: admin.id, reason: "EXIT" });
  await clearActiveCenterId();
  const href = live ? ROUTES.adminCenter(live.centerId) : ROUTES.adminCenters;
  revalidatePath(`/${locale}${href}`);
  redirect({ href, locale });
}
