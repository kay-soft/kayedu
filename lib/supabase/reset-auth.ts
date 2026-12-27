import { logBestEffort } from "@/lib/log";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import type { AuthPortResult } from "@/lib/auth/account";

/**
 * **The one password a signed-out person may set (GO2, D-GO2)** — after a right
 * WhatsApp code, which opens no session, so only the service role can write it.
 * One caller: `app/[locale]/(auth)/reset-actions.ts`, through
 * `resetPasswordByCode` (lib/auth/password-reset.ts), which has checked the
 * code, the 60-day rule and the limits first. A reset by email never comes
 * here: its link opens a session, and that session sets its own password.
 *
 * The password is never logged: a failure logs Supabase's error only.
 */
export async function setPasswordAfterCode(authId: string, password: string): Promise<AuthPortResult> {
  try {
    const { error } = await createSupabaseAdminClient().auth.admin.updateUserById(authId, { password });
    if (!error) return { ok: true };
    if (error.code === "weak_password") return { ok: false, code: "weakPassword" };
    logBestEffort("password reset by code")(error);
    return { ok: false, code: "failed" };
  } catch (error) {
    logBestEffort("password reset by code")(error);
    return { ok: false, code: "failed" };
  }
}
