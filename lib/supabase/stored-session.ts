/**
 * The access token a request's Supabase auth cookie holds, read without the
 * auth client (Y2, D-Y02) — for one question only: *did a session cut-off end
 * this session?* — asked by the proxy after Supabase has already refused the
 * session, when the client has cleared it and nothing else can still read it.
 * Never trusted for access: the token is unverified, and the answer only picks
 * the sign-in page's notice for a session that is already gone.
 *
 * @supabase/ssr writes `sb-<ref>-auth-token` — or, when long, chunks `.0`,
 * `.1`, … to be joined in order — and prefixes the value with `base64-` (base64url
 * of the JSON session).
 */
export function storedAccessToken(cookies: readonly { name: string; value: string }[]): string | null {
  const groups = new Map<string, { index: number; value: string }[]>();
  for (const cookie of cookies) {
    const match = /^(sb-.+-auth-token)(?:\.(\d+))?$/.exec(cookie.name);
    if (!match) continue;
    const parts = groups.get(match[1]) ?? [];
    parts.push({ index: match[2] === undefined ? -1 : Number(match[2]), value: cookie.value });
    groups.set(match[1], parts);
  }
  for (const parts of groups.values()) {
    const joined = [...parts].sort((a, b) => a.index - b.index).map((part) => part.value).join("");
    try {
      const raw = joined.startsWith("base64-") ? Buffer.from(joined.slice(7), "base64url").toString("utf8") : joined;
      const token = (JSON.parse(raw) as { access_token?: unknown }).access_token;
      if (typeof token === "string" && token) return token;
    } catch {
      // Not a session this reader understands: the next cookie may be.
      continue;
    }
  }
  return null;
}
