/**
 * The app's public origin from `NEXT_PUBLIC_APP_URL` — the one reader of that
 * variable (Z1, D-Z01). Pure, never throws, no runtime imports (the start-up
 * guard and `npm run check:security` read it outside Next).
 *
 * Z1's root cause: the root layout passed the raw value to `new URL()` for
 * `metadataBase`. A value without a scheme (`kayedu.vercel.app`) threw
 * `TypeError: Invalid URL` while resolving metadata, so on Vercel every page —
 * signed out too — rendered its error boundary, while dev (with
 * `http://localhost:3000`) never did. A cosmetic setting must not take a page
 * down: this answers an origin or `null`, and the start-up guard warns about a
 * value it had to repair or could not read (`appOriginProblem`).
 *
 * - unset or blank → `null` (callers fall back: Next's own metadataBase,
 *   Supabase's Site URL, the request's own host);
 * - `https://host[:port]` (a trailing slash or a path is dropped) → its origin;
 * - a bare host (`kayedu.vercel.app`) → `https://` + host: a deployment is
 *   served over HTTPS, and every reader wants the same answer;
 * - anything else (another scheme, a value that does not parse) → `null`.
 */

type Env = Record<string, string | undefined>;

export function appOrigin(env: Env = process.env): string | null {
  return parseAppOrigin(env.NEXT_PUBLIC_APP_URL).origin;
}

/** Why the configured value is not a clean origin — for the start-up warning; `null` when it is (or unset). */
export function appOriginProblem(env: Env = process.env): string | null {
  return parseAppOrigin(env.NEXT_PUBLIC_APP_URL).problem;
}

function parseAppOrigin(raw: string | undefined): { origin: string | null; problem: string | null } {
  const value = raw?.trim() ?? "";
  if (!value) return { origin: null, problem: null };
  const hasScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(value);
  try {
    const url = new URL(hasScheme ? value : `https://${value}`);
    if (url.protocol !== "https:" && url.protocol !== "http:") {
      return { origin: null, problem: "NEXT_PUBLIC_APP_URL is not an http(s) URL — ignored" };
    }
    if (!url.hostname) return { origin: null, problem: "NEXT_PUBLIC_APP_URL has no host — ignored" };
    if (!hasScheme) {
      return { origin: url.origin, problem: `NEXT_PUBLIC_APP_URL has no scheme — read as ${url.origin}; set it to that` };
    }
    return { origin: url.origin, problem: null };
  } catch {
    return { origin: null, problem: "NEXT_PUBLIC_APP_URL is not a valid URL — ignored" };
  }
}
