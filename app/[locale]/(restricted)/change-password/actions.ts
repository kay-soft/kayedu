"use server";

import { completeForcedPasswordChange } from "@/lib/auth/account";
import { clientIp } from "@/lib/auth/request-ip";
import { getRestrictedAccountUser } from "@/lib/auth/session";
import { prisma } from "@/lib/db/client";
import { redirect } from "@/lib/i18n/navigation";
import { ROUTES } from "@/lib/routes";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { fieldErrorsFrom } from "@/lib/validation/form";
import { forcedPasswordSchema, type ForcedPasswordState } from "@/lib/validation/account";

/**
 * The forced change (Y19, D-Y19): the one action a `mustChangePassword`
 * account may post. It resolves the account **without** the account-status
 * gate (`getRestrictedAccountUser` — the gate is what sent it here), and the
 * writer refuses anyone whose flag is not set. A banned account never gets
 * here: its flag is irrelevant, it is refused as suspended first.
 */
export async function forcedPasswordChangeAction(
  _prev: ForcedPasswordState,
  formData: FormData,
): Promise<ForcedPasswordState> {
  const parsed = forcedPasswordSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: fieldErrorsFrom(parsed.error) };
  const { locale } = parsed.data;
  const user = await getRestrictedAccountUser();
  if (!user) {
    redirect({ href: ROUTES.login, locale });
    return {};
  }
  if (user.bannedAt) {
    redirect({ href: ROUTES.accountSuspended, locale });
    return {};
  }

  const supabase = await createSupabaseServerClient();
  // Supabase refuses the temporary password itself as the new one.
  let samePassword = false;
  const result = await completeForcedPasswordChange(
    prisma,
    {
      async setPassword(newPassword) {
        const { error } = await supabase.auth.updateUser({ password: newPassword });
        if (!error) return { ok: true };
        samePassword = error.code === "same_password";
        return { ok: false, code: error.code === "weak_password" ? "weakPassword" : "failed" };
      },
    },
    { user, ip: await clientIp() },
    { newPassword: parsed.data.newPassword },
  );
  if (!result.ok) {
    if (result.error === "notRequired") redirect({ href: "/", locale });
    if (samePassword) return { fieldErrors: { newPassword: "samePassword" } };
    return { error: result.error, fieldErrors: result.fieldErrors };
  }
  redirect({ href: "/", locale });
  return {};
}
