import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { logBestEffort } from "@/lib/log";

/**
 * **The platform admin's account-support calls to Supabase (Y19, D-Y19; Y22 adds the branch-health sign-ins)**
 * — one wrapper over the service-role client for both, so the admin console
 * adds a single importer of `lib/supabase/admin.ts`. Server only; every caller
 * has already passed `requirePlatformAdmin()`, and `lib/db/admin-users.ts`
 * re-checks the admin before any write.
 *
 * `check:security` SYS-STORAGE allowlists this wrapper as an importer of the
 * service-role client, and only while every file importing it sits in the
 * platform-admin console (app/[locale]/(admin)/) — decided at the Y24 run.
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

/** Y22: the most logins one branch-health read pages through (1,000 a page). */
const SIGN_IN_PAGES_MAX = 20;
const SIGN_IN_PAGE_SIZE = 1000;

/**
 * Y22 (D-Y22): the last sign-in of each of `authIds`, for branch health on
 * `/admin/centers` — one paged read of Supabase's users (1,000 a page, at most
 * 20 pages), not one call per person. Best effort: a missing key or a failed
 * call answers null ("unknown"), and the page then shows no sign-in flag.
 */
export async function lastSignInsByAuthId(authIds: readonly string[]): Promise<ReadonlyMap<string, Date> | null> {
  const wanted = new Set(authIds);
  const found = new Map<string, Date>();
  if (wanted.size === 0) return found;
  try {
    const admin = createSupabaseAdminClient();
    for (let page = 1; page <= SIGN_IN_PAGES_MAX && found.size < wanted.size; page += 1) {
      const { data, error } = await admin.auth.admin.listUsers({ page, perPage: SIGN_IN_PAGE_SIZE });
      if (error) {
        logBestEffort("admin last sign-ins read")(error);
        return null;
      }
      for (const user of data.users) {
        if (wanted.has(user.id) && user.last_sign_in_at) found.set(user.id, new Date(user.last_sign_in_at));
      }
      if (data.users.length < SIGN_IN_PAGE_SIZE) break;
    }
    return found;
  } catch (error) {
    logBestEffort("admin last sign-ins read")(error);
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
