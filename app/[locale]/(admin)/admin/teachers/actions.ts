"use server";

import { revalidatePath } from "next/cache";

import type { PremiumAccountView, PremiumActionState } from "@/app/[locale]/(admin)/admin/teachers/action-state";
import { premiumEndDay, premiumStatus } from "@/lib/auth/premium";
import { requirePlatformAdmin } from "@/lib/auth/tenant";
import { adminTeacherWorkspaces } from "@/lib/db/admin-workspaces";
import { prisma } from "@/lib/db/client";
import {
  extendPremium,
  findPremiumAccountByEmail,
  findPremiumAccountById,
  grantPremium,
  revokePremium,
  type PremiumAccount,
  type PremiumWriteResult,
} from "@/lib/db/premium";
import { ROUTES } from "@/lib/routes";
import { fieldErrorsFrom } from "@/lib/validation/form";
import { premiumGrantSchema, premiumLookupSchema, premiumRevokeSchema } from "@/lib/validation/admin";
import { displayName } from "@/lib/person-name";

/**
 * The Teachers page (W6, D-W35): `requirePlatformAdmin()` → zod → the real
 * `lib/db/premium.ts`, which re-checks the admin, the date and the current
 * state, writes, and audits `platform.premium.*` in one transaction.
 * Platform admin only, by nav and by direct call.
 */

async function view(adminId: string, account: PremiumAccount, now: Date, locale: string): Promise<PremiumAccountView> {
  // AA10 (T37): the teacher's workspaces, re-checked for the admin by the reader.
  const workspaces = await adminTeacherWorkspaces(prisma, { actorUserId: adminId, teacherUserId: account.userId });
  return {
    userId: account.userId,
    name: displayName(account, locale),
    email: account.email,
    status: premiumStatus(account, now),
    yearlyUntilDay:
      account.premiumYearlyUntil && account.premiumYearlyUntil.getTime() > now.getTime() ? premiumEndDay(account.premiumYearlyUntil) : null,
    workspaces: workspaces.ok
      ? workspaces.rows.map((row) => ({
          id: row.id,
          name: row.name,
          color: row.color,
          archived: row.archivedAt !== null,
          activeClasses: row.activeClasses,
          students: row.students,
        }))
      : [],
  };
}

/** The account as it is now, for the answer to a refused write. */
async function current(adminId: string, userId: string, locale: string): Promise<PremiumAccountView | null> {
  const found = await findPremiumAccountById(prisma, { actorUserId: adminId, userId });
  return found.ok && found.account ? view(adminId, found.account, new Date(), locale) : null;
}

const DATE_ERRORS = new Set(["invalidDate", "dateInPast", "dateTooFar", "notLater"]);
/** AA2: what is wrong with the start day, said on that field. */
const START_ERRORS = new Set(["invalidStartDate", "endBeforeStart", "startWhileActive"]);

async function answer(
  adminId: string,
  userId: string,
  locale: string,
  result: PremiumWriteResult,
  status: NonNullable<PremiumActionState["status"]>,
): Promise<PremiumActionState> {
  if (!result.ok) {
    const account = await current(adminId, userId, locale);
    if (DATE_ERRORS.has(result.error)) return { account, fieldErrors: { endDay: result.error } };
    if (START_ERRORS.has(result.error)) return { account, fieldErrors: { startDay: result.error } };
    return { account, error: result.error };
  }
  revalidatePath(`/${locale}${ROUTES.adminTeachers}`);
  return { account: await view(adminId, result.account, new Date(), locale), status };
}

export async function lookupPremiumAccountAction(
  _prevState: PremiumActionState,
  formData: FormData,
): Promise<PremiumActionState> {
  const admin = await requirePlatformAdmin();
  const parsed = premiumLookupSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: fieldErrorsFrom(parsed.error) };

  const found = await findPremiumAccountByEmail(prisma, { actorUserId: admin.id, email: parsed.data.email });
  if (!found.ok) return { error: found.error };
  return { account: found.account ? await view(admin.id, found.account, new Date(), parsed.data.locale) : null };
}

export async function grantPremiumAction(
  prevState: PremiumActionState,
  formData: FormData,
): Promise<PremiumActionState> {
  const admin = await requirePlatformAdmin();
  const parsed = premiumGrantSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { account: prevState.account, fieldErrors: fieldErrorsFrom(parsed.error) };
  const { locale, userId, startDay, endDay, yearly } = parsed.data;
  const result = await grantPremium(prisma, { actorUserId: admin.id, userId, startDay, endDay, yearly });
  return answer(admin.id, userId, locale, result, "granted");
}

export async function extendPremiumAction(
  prevState: PremiumActionState,
  formData: FormData,
): Promise<PremiumActionState> {
  const admin = await requirePlatformAdmin();
  const parsed = premiumGrantSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { account: prevState.account, fieldErrors: fieldErrorsFrom(parsed.error) };
  const { locale, userId, startDay, endDay, yearly } = parsed.data;
  const result = await extendPremium(prisma, { actorUserId: admin.id, userId, startDay, endDay, yearly });
  return answer(admin.id, userId, locale, result, "extended");
}

export async function revokePremiumAction(
  prevState: PremiumActionState,
  formData: FormData,
): Promise<PremiumActionState> {
  const admin = await requirePlatformAdmin();
  const parsed = premiumRevokeSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { account: prevState.account, error: "accountNotFound" };
  const { locale, userId } = parsed.data;
  const result = await revokePremium(prisma, { actorUserId: admin.id, userId });
  return answer(admin.id, userId, locale, result, "revoked");
}
