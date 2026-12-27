// Relative imports: `npm run check:security` runs this outside Next.
import {
  AuthMisconfiguredError,
  allowAutoConfirmDemo,
  allowUnverifiedEmailChange,
  isProductionDeployment,
  productionAuthProblems,
  requireEmailConfirmation,
  unverifiedEmailChangeRequested,
} from "./auth-config.ts";

import { appOriginProblem } from "../app-origin.ts";
import { enforcePhoneCodeSettings } from "./phone-verification.ts";

type Env = Record<string, string | undefined>;

/** Z1: one start-up line when NEXT_PUBLIC_APP_URL is not a clean origin (or unset in production). Never throws. */
export function warnAboutAppOrigin(env: Env = process.env): void {
  const problem = appOriginProblem(env);
  if (problem) {
    console.warn(`[kayedu] ${problem} (docs/deploy-vercel.md §1).`);
  } else if (isProductionDeployment(env) && !env.NEXT_PUBLIC_APP_URL?.trim()) {
    console.warn("[kayedu] NEXT_PUBLIC_APP_URL is not set — confirmation links fall back to Supabase's Site URL (docs/deploy-vercel.md §1).");
  }
}

/** GoTrue's public settings (the anon key is enough; read-only). */
export async function fetchSupabaseAuthSettings(
  env: Env = process.env,
): Promise<{ mailer_autoconfirm?: unknown } | null> {
  const url = env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anonKey) return null;
  try {
    const response = await fetch(`${url.replace(/\/+$/, "")}/auth/v1/settings`, {
      headers: { apikey: anonKey },
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) return null;
    return (await response.json()) as { mailer_autoconfirm?: unknown };
  } catch {
    return null;
  }
}

/**
 * The production startup check (SEC-2a, D-01): in production, refuse to
 * serve unless `REQUIRE_EMAIL_CONFIRMATION=true` **and** the Supabase project
 * does not auto-confirm sign-ups. Called from `instrumentation.ts` at server
 * start — a throw there fails the deployment loudly instead of letting it run
 * with an email check that proves nothing. Outside production it does nothing
 * (Confirm email stays off on dev until a domain exists).
 */
export async function enforceProductionAuthSettings(env: Env = process.env): Promise<void> {
  // Z1 (D-Z01): a malformed NEXT_PUBLIC_APP_URL once failed every page on
  // Vercel. It no longer can (lib/app-origin.ts), but it still means wrong
  // confirmation links and share-image URLs — say so at start, never refuse.
  warnAboutAppOrigin(env);
  // F2: loud wherever it is on (not only production) — an email change on
  // this deployment proves nothing about the new address.
  if (allowUnverifiedEmailChange(env)) {
    console.warn(
      "\n!!! KayEdu: ALLOW_UNVERIFIED_EMAIL_CHANGE=yes — Account settings change emails WITHOUT a confirmation " +
        "link (admin API, marked confirmed). DEMO ONLY until SMTP exists: remove it before a real centre (M20). !!!\n",
    );
  }
  // GO2 (D-GO2): the code printed in a terminal, or shown on the page, where it
  // must not be — on any deployment, not only production, so before the line below.
  enforcePhoneCodeSettings(env);
  if (!isProductionDeployment(env)) return;
  if (unverifiedEmailChangeRequested(env) && requireEmailConfirmation(env)) {
    throw new AuthMisconfiguredError(productionAuthProblems(env, null)[0]);
  }
  if (allowAutoConfirmDemo(env)) {
    console.warn(
      "\n!!! KayEdu: ALLOW_AUTO_CONFIRM_DEMO=yes — the production email-confirmation guard is OFF. " +
        "Sign-ups are not email-verified. DEMO ONLY: never serve a real centre like this (remove the override, " +
        "turn on Supabase Confirm email and set REQUIRE_EMAIL_CONFIRMATION=true). !!!\n",
    );
    return;
  }
  const problems = productionAuthProblems(env, await fetchSupabaseAuthSettings(env));
  if (problems.length > 0) throw new AuthMisconfiguredError(problems.join("; "));
}
