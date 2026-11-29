/**
 * The access-change toast's two cookies (Y2, D-Y02). Constants only, with no
 * `next/headers` import, so both the proxy and the client component read them
 * (the `lib/ui/sidebar-cookie.ts` pattern).
 *
 * - `kayedu_access_notice` — **a flag, not a secret**: the ids of the
 *   `ACCESS_CHANGED` notices this browser has not toasted yet, `.`-joined,
 *   set by the proxy for five minutes. Not httpOnly: the client reads it on
 *   the next navigation, fetches the sentences from `/api/access-notices` —
 *   which answers only the signed-in person's own notices — and deletes it
 *   once the toasts have been up a moment.
 * - `kayedu_access_seen` — httpOnly: the newest notice already flagged here
 *   (epoch ms), so each one is toasted once per browser.
 */
export const ACCESS_NOTICE_FLASH_COOKIE = "kayedu_access_notice";
export const ACCESS_NOTICE_SEEN_COOKIE = "kayedu_access_seen";

/** At most this many notices are toasted at once. */
export const ACCESS_NOTICE_MAX = 5;
