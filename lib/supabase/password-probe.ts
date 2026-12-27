import { createClient } from "@supabase/supabase-js";

import { logBestEffort } from "../log.ts";
import { requireSupabaseEnv } from "./env.ts";

/**
 * Does this password sign this email in? Asked on a throwaway client with no
 * cookie store: the check must neither replace the caller's session nor leave a
 * second one behind, so the session it opens is revoked. Only ever called
 * through `verifyCurrentPassword` (lib/auth/account.ts), which counts the try first.
 */
export async function passwordSignsIn(email: string, password: string): Promise<boolean> {
  const { url, anonKey } = requireSupabaseEnv();
  const probe = createClient(url, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  const { data, error } = await probe.auth.signInWithPassword({ email, password });
  if (error || !data.session) return false;
  await probe.auth.signOut({ scope: "local" }).catch(logBestEffort("account password probe sign-out"));
  return true;
}
