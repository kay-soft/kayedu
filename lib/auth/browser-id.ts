import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

/**
 * **The browser id behind one of the phone-code limits (FIX2, D-FIX2-3)** — a
 * random id with a signature, so a person cannot write one of their own choice.
 * It says nothing about who they are and is tied to no account. Pure; the cookie
 * is `lib/auth/browser-cookie.ts`.
 *
 * It is one count more, never a way around the others: a browser that sends no
 * cookie, or a false one, simply gets a new id, and the number, the account and
 * the network are counted as before.
 *
 * The signing key is made from the Supabase service key, which only the server
 * has, so there is no new key to set. With none there is no id (null).
 */
type Env = Record<string, string | undefined>;

const ID_SHAPE = /^[A-Za-z0-9_-]{22}$/;

function signature(id: string, env: Env): string | null {
  const secret = env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!secret) return null;
  return createHmac("sha256", secret).update(`kayedu:browser-id:v1:${id}`).digest("base64url");
}

/** A new id, as the cookie holds it: `<id>.<signature>`. */
export function newBrowserId(env: Env = process.env): { id: string; value: string } | null {
  const id = randomBytes(16).toString("base64url");
  const signed = signature(id, env);
  return signed ? { id, value: `${id}.${signed}` } : null;
}

/** The id in a cookie's value, or null when it is missing, changed or not ours. */
export function readBrowserId(value: string | null | undefined, env: Env = process.env): string | null {
  const [id, given, ...rest] = (value ?? "").split(".");
  if (rest.length > 0 || !given || !ID_SHAPE.test(id)) return null;
  const expected = signature(id, env);
  if (!expected) return null;
  const [a, b] = [Buffer.from(given), Buffer.from(expected)];
  return a.length === b.length && timingSafeEqual(a, b) ? id : null;
}
