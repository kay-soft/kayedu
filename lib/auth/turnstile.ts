// Relative imports only: `npm run check:phone-verification` runs this outside Next.
import { logBestEffort } from "../log.ts";

/**
 * **Cloudflare Turnstile on sign-in, sign-up, password reset (GO2, D-GO2) and phone codes (FIX2)**
 * — a check, on the server, that a person and not a script sent the form. Off
 * until both keys are set (`TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY`); with real
 * WhatsApp keys they must be (`phoneCodeProblems`, lib/auth/phone-verification.ts).
 *
 * It answers one of three things, and each form decides:
 * - `ok` — passed, or Turnstile is off here;
 * - `failed` — Cloudflare says no: a missing, wrong, used or old token;
 * - `unavailable` — Cloudflare did not answer (or refused our key). Sign-in
 *   goes on under its rate limits; sign-up, reset and — since FIX2 — every
 *   request for a phone code ask to try again, and nothing is sent.
 *
 * Cloudflare is asked even when the form sent no token, so leaving it out is
 * `failed`, never a way around the check. The visitor's address is not sent.
 * Checked against Cloudflare's documentation on 25 Dec 2026.
 */

type Env = Record<string, string | undefined>;

export type BotCheck = "ok" | "failed" | "unavailable";
/** Which form — sent to the widget and checked in Cloudflare's answer, so a token for one is no use in another. */
export type TurnstileAction = "sign_in" | "sign_up" | "reset" | "phone_code";

/** The hidden field Cloudflare's widget adds to the form. */
export const TURNSTILE_FIELD = "cf-turnstile-response";
const VERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
const TIMEOUT_MS = 5_000;
const TOKEN_MAX = 2048;
/** Our side is wrong, not the visitor's: treated as Cloudflare being unavailable, and logged. */
const OUR_FAULT = new Set(["missing-input-secret", "invalid-input-secret", "bad-request", "internal-error"]);

function secretKey(env: Env): string | null {
  const secret = env.TURNSTILE_SECRET_KEY?.trim();
  return secret && env.TURNSTILE_SITE_KEY?.trim() ? secret : null;
}

/** The public key the form's widget needs, or null while Turnstile is off. */
export function turnstileSiteKey(env: Env = process.env): string | null {
  return secretKey(env) ? env.TURNSTILE_SITE_KEY!.trim() : null;
}

export async function checkTurnstile(
  token: unknown,
  action: TurnstileAction,
  env: Env = process.env,
  request: typeof fetch = fetch,
): Promise<BotCheck> {
  const secret = secretKey(env);
  if (!secret) return "ok";
  const typed = typeof token === "string" ? token : "";
  if (typed.length > TOKEN_MAX) return "failed";
  try {
    const response = await request(VERIFY_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ secret, response: typed }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const answer = (await response.json().catch(() => null)) as { success?: unknown; action?: unknown; "error-codes"?: unknown } | null;
    if (answer?.success === true) return !answer.action || answer.action === action ? "ok" : "failed";
    const codes = Array.isArray(answer?.["error-codes"]) ? answer["error-codes"].map(String) : [];
    if (answer && codes.length > 0 && !codes.some((code) => OUR_FAULT.has(code))) return "failed";
    console.error(`[kayedu] turnstile unavailable: http=${response.status} codes=${codes.join(",") || "none"}`);
    return "unavailable";
  } catch (error) {
    logBestEffort("turnstile check")(new Error(error instanceof Error ? error.name : "unknown"));
    return "unavailable";
  }
}
