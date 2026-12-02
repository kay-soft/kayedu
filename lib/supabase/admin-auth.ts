import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { logBestEffort } from "@/lib/log";

/**
 * **The platform admin's two account-support calls to Supabase (Y19, D-Y19)**
 * — one wrapper over the service-role client for both, so the admin console
 * adds a single importer of `lib/supabase/admin.ts`. Server only; every caller
 * has already passed `requirePlatformAdmin()`, and `lib/db/admin-users.ts`
 * re-checks the admin before any write.
 *
 * Note: `check:security` SYS-STORAGE allowlists the service-role client's
 * importers; this file is not on that list yet (a decision for review — see
 * docs/batch-Y-log.md Y19).
 */

/**
 * An account's last sign-in, for the admin's user page (Supabase keeps it; the
 * app does not). Read-only and best effort: no login, a missing key or a
 * failed call reads as "unknown" (null), never an error page.
 */
export async function lastSignInAt(authId: string | null): Promise<Date | null> {
  if (!authId) return null;
  try {
    const { data, error } = await createSupabaseAdminClient().auth.admin.getUserById(authId);
    if (error || !data.user?.last_sign_in_at) return null;
    return new Date(data.user.last_sign_in_at);
  } catch (error) {
    logBestEffort("admin last sign-in read")(error);
    return null;
  }
}

/**
 * Sets a login's password through the admin API — the temporary password's
 * port (`setTemporaryPassword`'s `AdminAuthPort`). The password is never
 * logged: a failure logs Supabase's error only.
 */
export async function setLoginPassword(authId: string, password: string): Promise<boolean> {
  try {
    const { error } = await createSupabaseAdminClient().auth.admin.updateUserById(authId, { password });
    if (error) logBestEffort("admin temporary password")(error);
    return !error;
  } catch (error) {
    logBestEffort("admin temporary password")(error);
    return false;
  }
}
