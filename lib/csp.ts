import { createHash } from "node:crypto";

import { monitoringOrigin } from "./monitoring/options.ts";
import { THEME_SCRIPT } from "./theme.ts";

/**
 * **The Content-Security-Policy (GO4, D-GO4-2)** — enforced on every route. One
 * builder, two uses:
 *
 * - **`next.config.ts`** sends it without a nonce on everything. It is what the
 *   pages made ahead of time get (`STATIC_PAGES`, the 404 of a file), whose
 *   inline scripts cannot carry a number made for one request.
 * - **`proxy.ts`** sends it with a fresh nonce on every other page, and only
 *   there does an inline script run by its nonce alone: one that someone managed
 *   to put into a page does nothing.
 *
 * The one inline script of our own, the theme's, is allowed by its hash, so the
 * layout reads no request header and the static pages stay static.
 */

/** The locale-less paths Next makes ahead of time. `check:security` compares them with the pages' own setting. */
export const STATIC_PAGES: readonly string[] = ["/kayedu", "/contact", "/terms", "/privacy"];

const TURNSTILE = "https://challenges.cloudflare.com";

/** The theme script's own hash, as a browser computes it. */
export const THEME_SCRIPT_HASH = `'sha256-${createHash("sha256").update(THEME_SCRIPT).digest("base64")}'`;

function originOf(value: string | undefined): string | null {
  try {
    return value ? new URL(value).origin : null;
  } catch {
    return null;
  }
}

export function contentSecurityPolicy(nonce: string | null, env: Record<string, string | undefined> = process.env): string {
  const supabase = originOf(env.NEXT_PUBLIC_SUPABASE_URL);
  // `next dev` compiles in the browser, which needs eval; a build never does.
  const dev = env.NODE_ENV === "development" ? "'unsafe-eval'" : null;
  const directives: [string, ...(string | null)[]][] = [
    ["default-src", "'self'"],
    ["base-uri", "'self'"],
    ["object-src", "'none'"],
    ["frame-ancestors", "'self'"],
    ["form-action", "'self'"],
    // Z2: a private image is delivered by Cloudinary's signed download endpoint
    // (api.cloudinary.com), never res.cloudinary.com — only the host in use.
    ["img-src", "'self'", "data:", "blob:", supabase, "https://api.cloudinary.com"],
    ["connect-src", "'self'", supabase, monitoringOrigin(env.NEXT_PUBLIC_SENTRY_DSN)],
    // GO2: Cloudflare Turnstile's script and frame — used only with its keys set.
    // A browser that reads a nonce ignores 'unsafe-inline', so it is never sent with one.
    ["script-src", "'self'", ...(nonce ? [`'nonce-${nonce}'`, THEME_SCRIPT_HASH] : ["'unsafe-inline'"]), dev, TURNSTILE],
    // BUG9: "Add to home screen", our own file only.
    ["manifest-src", "'self'"],
    ["frame-src", "'self'", TURNSTILE],
    ["style-src", "'self'", "'unsafe-inline'"],
    ["font-src", "'self'", "data:"],
  ];
  return directives.map((parts) => parts.filter(Boolean).join(" ")).join("; ");
}

/** Is this page (its path without the language) one of the static ones? */
export function isStaticPage(path: string): boolean {
  return STATIC_PAGES.includes(path.replace(/\/+$/, ""));
}
