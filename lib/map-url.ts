/**
 * A branch's map link (Y15, D-Y15) — the one rule for what Settings → General
 * accepts as "Map link" and what a branch page links to. Pure (no Prisma, no
 * Next), so a gate can run it outside the Next.js runtime.
 *
 * Accepted: an `https` URL on a Google Maps host —
 *   maps.google.com/…          (and the bare google.com/maps form below)
 *   www.google.com/maps…
 *   maps.app.goo.gl/…          (the app's share links)
 *   goo.gl/maps/…              (the older short links)
 * Anything else — http, another host, a look-alike ("maps.google.com.evil.io"),
 * credentials in the URL, a non-default port — is refused. The database keeps
 * the shape every allowed link shares (https, ≤ 500 characters, a CHECK).
 */

export const ADDRESS_MAX = 200;
export const MAP_URL_MAX = 500;

/** Why a typed link was refused — `Settings.errors` keys. */
export type MapUrlError = "mapUrlInvalid" | "mapUrlHost" | "tooLong";

export type MapUrlResult = { ok: true; url: string } | { ok: false; error: MapUrlError };

function onGoogleMapsHost(url: URL): boolean {
  const host = url.hostname.toLowerCase();
  const path = url.pathname;
  if (host === "maps.google.com") return true;
  if (host === "maps.app.goo.gl") return path.length > 1;
  if (host === "goo.gl") return path === "/maps" || path.startsWith("/maps/");
  if (host === "www.google.com" || host === "google.com") return path === "/maps" || path.startsWith("/maps/");
  return false;
}

/**
 * Parse and check a typed map link. Blank is not a link (the caller stores
 * null); this answers only for a non-blank value.
 */
export function parseMapUrl(raw: string): MapUrlResult {
  const value = raw.trim();
  if (value.length > MAP_URL_MAX) return { ok: false, error: "tooLong" };
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return { ok: false, error: "mapUrlInvalid" };
  }
  if (url.protocol !== "https:" || url.username || url.password || url.port) {
    return { ok: false, error: "mapUrlInvalid" };
  }
  if (!onGoogleMapsHost(url)) return { ok: false, error: "mapUrlHost" };
  return { ok: true, url: url.toString() };
}

/**
 * A stored link, re-checked before it is rendered as an `href` — a row written
 * by anything other than the settings form still never becomes a link to
 * somewhere else. Null when it does not pass.
 */
export function safeMapUrl(stored: string | null | undefined): string | null {
  if (!stored) return null;
  const result = parseMapUrl(stored);
  return result.ok ? result.url : null;
}

/** A stored address, trimmed; null when blank. */
export function cleanAddress(stored: string | null | undefined): string | null {
  const value = stored?.trim();
  return value ? value : null;
}
