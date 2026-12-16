/**
 * Light and dark (AA3, T19, D-AA3-7, D-AA3-12; docs/02-architecture.md §9,
 * docs/04 §2 "Dark mode"). Light is the default; dark is only ever a pick, never
 * the device's setting. The pick lives in one cookie, so it is known before the
 * first paint. A signed-in person's pick is also on their own row
 * (`User.theme`, null = never picked, so light).
 *
 * The server does not draw the theme: reading a cookie in the root layout would
 * end the static `/kayedu` page (Z14). So `THEME_SCRIPT` runs in `<head>`,
 * before anything is painted, and puts `dark` on `<html>`; every colour follows
 * from that class (`app/globals.css`). Pure, so `check:design` runs the rules
 * directly.
 */
export const THEME_COOKIE = "kayedu_theme";
export const THEME_COOKIE_MAX_AGE = 60 * 60 * 24 * 365;

/** Set at sign-out: the cookie above was left by someone who is no longer signed in. */
export const THEME_LEFT_COOKIE = "kayedu_theme_left";

export const THEMES = ["light", "dark"] as const;
export type Theme = (typeof THEMES)[number];

/** A stored pick: a cookie's value or `User.theme`. Null when nothing was picked. */
export function parseTheme(value: string | null | undefined): Theme | null {
  return value === "light" || value === "dark" ? value : null;
}

/** The pick in a `document.cookie` string; light when there is none. */
export function themeFromCookies(cookies: string): Theme {
  return parseTheme(cookies.match(new RegExp(`(?:^|; )${THEME_COOKIE}=([^;]*)`))?.[1]) ?? "light";
}

/** `themeFromCookies(…) === "dark"`, as the one line that runs before React does. */
export const THEME_SCRIPT = `(function(){try{var m=document.cookie.match(/(?:^|; )${THEME_COOKIE}=([^;]*)/);document.documentElement.classList.toggle("dark",!!m&&m[1]==="dark")}catch(e){}})()`;
