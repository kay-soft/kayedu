import { cookies } from "next/headers";

import { newBrowserId, readBrowserId } from "@/lib/auth/browser-id";

/**
 * The cookie that holds the browser id (FIX2, D-FIX2-3): signed, HttpOnly,
 * written only when somebody asks for a phone code, and gone two days after the
 * last time — the limit it serves is a day's. No other code reads it.
 */
export const BROWSER_COOKIE = "kayedu_browser";
const MAX_AGE = 60 * 60 * 24 * 2;

/** This browser's id, or null when it has none yet. A page may read it. */
export async function browserId(): Promise<string | null> {
  return readBrowserId((await cookies()).get(BROWSER_COOKIE)?.value);
}

/** This browser's id, made and kept when it has none. Server Actions only. */
export async function keepBrowserId(): Promise<string | null> {
  const store = await cookies();
  const value = store.get(BROWSER_COOKIE)?.value;
  const known = readBrowserId(value);
  const fresh = known ? { id: known, value: value! } : newBrowserId();
  if (!fresh) return null;
  store.set(BROWSER_COOKIE, fresh.value, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: MAX_AGE,
  });
  return fresh.id;
}
