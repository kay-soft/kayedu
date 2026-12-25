import { createClient, type SupabaseClient } from "@supabase/supabase-js";
// Relative (Z2): the storage adapters run outside Next too (the seed, `media:to-cloudinary`).
import { requireSupabaseEnv } from "./env.ts";

/**
 * Service-role Supabase client — **server only**.
 *
 * Used by the Storage adapter (`lib/storage/supabase.ts`, SYS) and by one
 * action: Account settings' email change under
 * `ALLOW_UNVERIFIED_EMAIL_CHANGE=yes` (F2, `app/[locale]/account/actions.ts`),
 * which sets the signed-in login's own email, confirmed — the override's
 * whole point, and why it must be gone before a real centre (M20). Y19
 * (D-Y19) adds the platform admin's two account-support calls — the
 * temporary password and an account's last sign-in — in one wrapper,
 * `lib/supabase/admin-auth.ts`, behind `requirePlatformAdmin()`. GO2 (D-GO2-5)
 * adds one: a new password after a right phone code
 * (`lib/supabase/reset-auth.ts`), which has no session to do it with. Never by
 * any other page. The tenant boundary for files is
 * `lib/storage-paths.ts` + `lib/db/storage.ts` (docs/02 §10), exactly as
 * `lib/db/tenant-scope.ts` is the boundary for queries; every bucket is
 * private with no `storage.objects` policy (D-19 (a)).
 *
 * `SUPABASE_SERVICE_ROLE_KEY` is deliberately not `NEXT_PUBLIC_*`, so it is
 * never substituted into a client bundle.
 */
let cached: SupabaseClient | null = null;

export function createSupabaseAdminClient(): SupabaseClient {
  if (cached) return cached;

  const { url } = requireSupabaseEnv();
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!serviceRoleKey || serviceRoleKey.startsWith("[")) {
    throw new Error(
      "SUPABASE_SERVICE_ROLE_KEY is not configured — Storage is unavailable (see .env.example).",
    );
  }

  cached = createClient(url, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  return cached;
}
