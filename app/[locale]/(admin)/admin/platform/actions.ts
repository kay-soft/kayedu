"use server";

import { revalidatePath } from "next/cache";

import type { PauseCodesState } from "@/app/[locale]/(admin)/admin/platform/action-state";
import { requirePlatformAdmin } from "@/lib/auth/tenant";
import { prisma } from "@/lib/db/client";
import { setCodesPaused } from "@/lib/db/phone-code-gate";
import { ROUTES } from "@/lib/routes";
import { pauseCodesSchema } from "@/lib/validation/admin";

/**
 * "Stop all codes" and "Send codes again" (FIX2, D-FIX2-7):
 * `requirePlatformAdmin()` → zod → `setCodesPaused`, which re-checks the admin,
 * writes and audits in one transaction. In force from the next request.
 */
export async function pauseCodesAction(_prev: PauseCodesState, formData: FormData): Promise<PauseCodesState> {
  const admin = await requirePlatformAdmin();
  const parsed = pauseCodesSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: "failed" };
  const { locale, paused } = parsed.data;
  const result = await setCodesPaused(prisma, { actorUserId: admin.id, paused: paused === "yes" });
  if (!result.ok) return { error: result.error };
  revalidatePath(`/${locale}${ROUTES.adminPlatform}`);
  return { status: paused === "yes" ? "stopped" : "started" };
}
