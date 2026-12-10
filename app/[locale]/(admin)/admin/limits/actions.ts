"use server";

import { revalidatePath } from "next/cache";

import type { LimitActionState } from "@/app/[locale]/(admin)/admin/limits/action-state";
import { requirePlatformAdmin } from "@/lib/auth/tenant";
import { prisma } from "@/lib/db/client";
import { setPlatformLimit, type PlatformLimitResult } from "@/lib/db/platform-limits";
import { ROUTES } from "@/lib/routes";
import { editLimitSchema, resetLimitSchema } from "@/lib/validation/limits";
import { fieldErrorsFrom } from "@/lib/validation/form";

/**
 * KayEdu's limits (Z11, D-Z11): `requirePlatformAdmin()` → zod → the real
 * `lib/db/platform-limits.ts`, which re-checks the admin, the key and the
 * range, writes, and audits `platform.limits.update` (key, before, after) on
 * the same transaction. The new value is in force from the next request.
 */

function answer(result: PlatformLimitResult, done: "saved" | "reset"): LimitActionState {
  if (!result.ok) return result.error === "outOfRange" ? { fieldErrors: { value: result.error } } : { error: result.error };
  return { status: result.changed ? done : "unchanged" };
}

function revalidateLimitPages(locale: string) {
  revalidatePath(`/${locale}${ROUTES.adminLimits}`);
  revalidatePath(`/${locale}${ROUTES.adminWatch}`);
}

export async function editLimitAction(_state: LimitActionState, formData: FormData): Promise<LimitActionState> {
  const admin = await requirePlatformAdmin();
  const parsed = editLimitSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: fieldErrorsFrom(parsed.error) };
  const result = await setPlatformLimit(prisma, { actorUserId: admin.id, key: parsed.data.key, value: parsed.data.value });
  if (result.ok) revalidateLimitPages(parsed.data.locale);
  return answer(result, "saved");
}

export async function resetLimitAction(_state: LimitActionState, formData: FormData): Promise<LimitActionState> {
  const admin = await requirePlatformAdmin();
  const parsed = resetLimitSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: "unknownLimit" };
  const result = await setPlatformLimit(prisma, { actorUserId: admin.id, key: parsed.data.key, value: null });
  if (result.ok) revalidateLimitPages(parsed.data.locale);
  return answer(result, "reset");
}
