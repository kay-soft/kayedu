"use server";

import { getLocale } from "next-intl/server";
import { revalidatePath } from "next/cache";

import type { AdminUserActionState } from "@/app/[locale]/(admin)/admin/users/action-state";
import type { TypeAheadResult } from "@/components/center/type-ahead-search";
import { requirePlatformAdmin } from "@/lib/auth/tenant";
import {
  banUser,
  letUserAskAgain,
  releasePhone,
  searchAdminUsers,
  setTemporaryPassword,
  setUserGradeByAdmin,
  signOutUserEverywhere,
  unbanUser,
  updateUserByAdmin,
} from "@/lib/db/admin-users";
import { prisma } from "@/lib/db/client";
import { presentGradeBlockers } from "@/lib/grade-blockers";
import { formatPhone } from "@/lib/phone";
import { ROUTES } from "@/lib/routes";
import { setLoginPassword } from "@/lib/supabase/admin-auth";
import { parseActionArgs, searchArgs } from "@/lib/validation/action-args";
import {
  adminUserGradeSchema,
  adminUserProfileSchema,
  adminUserTargetSchema,
  banUserSchema,
  releasePhoneSchema,
} from "@/lib/validation/admin";
import { fieldErrorsFrom } from "@/lib/validation/form";
import { displayName } from "@/lib/person-name";

/**
 * Users (Y19, D-Y19): `requirePlatformAdmin()` → zod → the real
 * `lib/db/admin-users.ts`, which re-checks the admin, writes and audits in one
 * transaction. Platform admin only, by nav and by direct call.
 */

function revalidateUser(locale: string, userId: string) {
  revalidatePath(`/${locale}${ROUTES.adminUser(userId)}`);
  revalidatePath(`/${locale}${ROUTES.adminUsers}`);
}

/** The type-ahead under the Users search box: up to 8 accounts, each linking its page. */
export async function searchUsersTypeAheadAction(query: string): Promise<TypeAheadResult[]> {
  const admin = await requirePlatformAdmin();
  const locale = await getLocale();
  const args = parseActionArgs(searchArgs, [query]);
  if (!args) return [];
  const [trimmed] = args;
  if (trimmed.length < 2) return [];
  const found = await searchAdminUsers(prisma, { actorUserId: admin.id, query: trimmed, locale });
  if (!found.ok) return [];
  return found.rows.map((row) => ({
    id: row.id,
    primary: displayName(row, locale),
    secondary: row.email ?? (row.phone ? formatPhone(row.phone) : row.contactPhone ? formatPhone(row.contactPhone) : undefined),
    href: ROUTES.adminUser(row.id),
  }));
}

export async function banUserAction(_prev: AdminUserActionState, formData: FormData): Promise<AdminUserActionState> {
  const admin = await requirePlatformAdmin();
  const parsed = banUserSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: fieldErrorsFrom(parsed.error) };
  const { locale, userId, reason } = parsed.data;
  const result = await banUser(prisma, { actorUserId: admin.id, userId, reason });
  if (!result.ok) {
    return result.error === "reasonRequired" || result.error === "reasonTooLong"
      ? { fieldErrors: { reason: result.error } }
      : { error: result.error };
  }
  revalidateUser(locale, userId);
  return { status: "banned" };
}

/** GO2 (D-GO2): "Release this number" — the reason stays on the record, never in the audit row. */
export async function releasePhoneAction(_prev: AdminUserActionState, formData: FormData): Promise<AdminUserActionState> {
  const admin = await requirePlatformAdmin();
  const parsed = releasePhoneSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: fieldErrorsFrom(parsed.error) };
  const { locale, userId, reason } = parsed.data;
  // The schema has refused an empty or a long reason already.
  const result = await releasePhone(prisma, { actorUserId: admin.id, userId, reason });
  if (!result.ok) return { error: result.error };
  revalidateUser(locale, userId);
  return { status: "phoneReleased" };
}

/** FIX2 (D-FIX2-7): "Let them ask again" — the waits of this account's number are cleared once. */
export async function letUserAskAgainAction(_prev: AdminUserActionState, formData: FormData): Promise<AdminUserActionState> {
  const admin = await requirePlatformAdmin();
  const parsed = adminUserTargetSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: "accountNotFound" };
  const { locale, userId } = parsed.data;
  const result = await letUserAskAgain(prisma, { actorUserId: admin.id, userId });
  if (!result.ok) return { error: result.error };
  revalidateUser(locale, userId);
  return { status: "codesCleared" };
}

export async function unbanUserAction(_prev: AdminUserActionState, formData: FormData): Promise<AdminUserActionState> {
  const admin = await requirePlatformAdmin();
  const parsed = adminUserTargetSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: "accountNotFound" };
  const { locale, userId } = parsed.data;
  const result = await unbanUser(prisma, { actorUserId: admin.id, userId });
  if (!result.ok) return { error: result.error };
  revalidateUser(locale, userId);
  return { status: "unbanned" };
}

export async function signOutUserAction(_prev: AdminUserActionState, formData: FormData): Promise<AdminUserActionState> {
  const admin = await requirePlatformAdmin();
  const parsed = adminUserTargetSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: "accountNotFound" };
  const { locale, userId } = parsed.data;
  const result = await signOutUserEverywhere(prisma, { actorUserId: admin.id, userId });
  if (!result.ok) return { error: result.error };
  revalidateUser(locale, userId);
  return { status: "signedOut" };
}

export async function temporaryPasswordAction(_prev: AdminUserActionState, formData: FormData): Promise<AdminUserActionState> {
  const admin = await requirePlatformAdmin();
  const parsed = adminUserTargetSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: "accountNotFound" };
  const { locale, userId } = parsed.data;
  const result = await setTemporaryPassword(
    prisma,
    // The Supabase admin API, server side only (lib/supabase/admin-auth.ts).
    { setPassword: setLoginPassword },
    { actorUserId: admin.id, userId },
  );
  if (!result.ok) return { error: result.error };
  revalidateUser(locale, userId);
  return { status: "passwordSet", temporaryPassword: result.password };
}

export async function updateUserProfileAction(_prev: AdminUserActionState, formData: FormData): Promise<AdminUserActionState> {
  const admin = await requirePlatformAdmin();
  const parsed = adminUserProfileSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: fieldErrorsFrom(parsed.error) };
  const { locale, userId, firstName, lastName, firstNameAr, lastNameAr, contactPhone, preferredLocale } = parsed.data;
  const result = await updateUserByAdmin(prisma, {
    actorUserId: admin.id,
    userId,
    profile: { firstName, lastName, firstNameAr, lastNameAr, contactPhone, locale: preferredLocale },
  });
  if (!result.ok) return { error: result.error };
  revalidateUser(locale, userId);
  return { status: result.changed.length > 0 ? "saved" : "unchanged" };
}

export async function updateUserGradeAction(_prev: AdminUserActionState, formData: FormData): Promise<AdminUserActionState> {
  const admin = await requirePlatformAdmin();
  const parsed = adminUserGradeSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: fieldErrorsFrom(parsed.error) };
  const { locale, userId, gradeId, educationSystemId } = parsed.data;
  const result = await setUserGradeByAdmin(prisma, { actorUserId: admin.id, userId, gradeId, educationSystemId });
  if (!result.ok) {
    if (result.error === "classesRunning") return { error: "classesRunning", blockers: presentGradeBlockers(result.blockers, locale) };
    return result.error === "notFound"
      ? { fieldErrors: { [result.field ?? "gradeId"]: "notFound" } }
      : { error: result.error };
  }
  revalidateUser(locale, userId);
  return { status: "gradeSaved" };
}
