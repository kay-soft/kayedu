"use server";

import { revalidatePath } from "next/cache";
import type { ZodError } from "zod";

import { isPickBranch, PICK_BRANCH, requireBranchScope } from "@/lib/auth/branch-scope";
import { ctxCan, getTenantContext } from "@/lib/auth/tenant";
import {
  deleteSpecialDay,
  repeatSpecialDay,
  saveSpecialDays,
  saveWeeklyHours,
  updateSpecialDay,
  type SaveHoursResult,
} from "@/lib/db/branch-hours";
import { prisma } from "@/lib/db/client";
import {
  specialDaySchema,
  specialDaysSchema,
  specialDayUpdateSchema,
  weeklyHoursSchema,
  type HoursActionState,
  type SpecialDayPayload,
  type SpecialDaysPayload,
  type SpecialDayUpdatePayload,
  type WeeklyHoursInput,
} from "@/lib/validation/branch-hours";

/**
 * Settings → Opening hours (AA14, U2). Every action: the branch in view →
 * `center.settings.edit` → zod → the one writer (`lib/db/branch-hours.ts`,
 * scoped and audited there) → revalidate. A save that would leave coming
 * sessions outside the new hours comes back with the list and saves nothing
 * until it is sent again with `confirmed`.
 */

async function editor() {
  const ctx = await getTenantContext("center");
  if (requireBranchScope(ctx)) return PICK_BRANCH;
  if (!ctxCan(ctx, "center.settings.edit")) return null;
  return { centerId: ctx.center.id, actorUserId: ctx.user.id };
}

const KNOWN_ERRORS = new Set(["invalidHours", "invalidDates", "tooManyDates", "noteTooLong"]);

function refusal(error: ZodError): HoursActionState {
  const key = error.issues[0]?.message ?? "";
  return { error: KNOWN_ERRORS.has(key) ? key : "invalidHours" };
}

function answer(result: SaveHoursResult, locale: string): HoursActionState {
  if (result.ok) {
    // The hours also show on the request forms, the branch's public pages and the header.
    revalidatePath(`/${locale}`, "layout");
    return { saved: result.saved };
  }
  if (result.error === "sessionsOutsideHours") return { outside: { sessions: result.sessions, total: result.total } };
  return { error: result.error };
}

export async function saveWeeklyHoursAction(input: WeeklyHoursInput): Promise<HoursActionState> {
  const scope = await editor();
  if (isPickBranch(scope)) return { error: "pickBranch" };
  if (!scope) return { error: "forbidden" };
  const parsed = weeklyHoursSchema.safeParse(input);
  if (!parsed.success) return refusal(parsed.error);
  const { week, confirmed, locale } = parsed.data;
  return answer(await saveWeeklyHours(prisma, scope.centerId, week, { actorUserId: scope.actorUserId, confirmed, locale }), locale);
}

export async function saveSpecialDaysAction(input: SpecialDaysPayload): Promise<HoursActionState> {
  const scope = await editor();
  if (isPickBranch(scope)) return { error: "pickBranch" };
  if (!scope) return { error: "forbidden" };
  const parsed = specialDaysSchema.safeParse(input);
  if (!parsed.success) return refusal(parsed.error);
  const { confirmed, locale, ...days } = parsed.data;
  return answer(await saveSpecialDays(prisma, scope.centerId, days, { actorUserId: scope.actorUserId, confirmed, locale }), locale);
}

export async function updateSpecialDayAction(input: SpecialDayUpdatePayload): Promise<HoursActionState> {
  const scope = await editor();
  if (isPickBranch(scope)) return { error: "pickBranch" };
  if (!scope) return { error: "forbidden" };
  const parsed = specialDayUpdateSchema.safeParse(input);
  if (!parsed.success) return refusal(parsed.error);
  const { confirmed, locale, id, ...day } = parsed.data;
  return answer(await updateSpecialDay(prisma, scope.centerId, id, day, { actorUserId: scope.actorUserId, confirmed, locale }), locale);
}

export async function deleteSpecialDayAction(input: SpecialDayPayload): Promise<HoursActionState> {
  const scope = await editor();
  if (isPickBranch(scope)) return { error: "pickBranch" };
  if (!scope) return { error: "forbidden" };
  const parsed = specialDaySchema.safeParse(input);
  if (!parsed.success) return { error: "notFound" };
  const { confirmed, locale, id } = parsed.data;
  return answer(await deleteSpecialDay(prisma, scope.centerId, id, { actorUserId: scope.actorUserId, confirmed, locale }), locale);
}

/** "Repeat for next week": the same hours and note, seven days later. */
export async function repeatSpecialDayAction(input: SpecialDayPayload): Promise<HoursActionState> {
  const scope = await editor();
  if (isPickBranch(scope)) return { error: "pickBranch" };
  if (!scope) return { error: "forbidden" };
  const parsed = specialDaySchema.safeParse(input);
  if (!parsed.success) return { error: "notFound" };
  const { confirmed, locale, id } = parsed.data;
  return answer(await repeatSpecialDay(prisma, scope.centerId, id, { actorUserId: scope.actorUserId, confirmed, locale }), locale);
}
