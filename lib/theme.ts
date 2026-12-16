/**
 * Light and dark (AA3, T19, D-AA3-7; docs/02-architecture.md §9, docs/04 §2
 * "Dark mode"). The pick lives in one cookie, so it is known before the first
 * paint; `system` — the default — follows the device. A signed-in person's pick
 * is also on their own row (`User.theme`, null = system).
 *
 * The server cannot draw the right theme itself: a device's own setting is not
 * in a request, and reading a cookie in the root layout would end the static
 * `/kayedu` page (Z14). So `THEME_SCRIPT` runs in `<head>`, before anything is
 * painted, and puts `dark` on `<html>`; every colour follows from that class
 * (`app/globals.css`). Pure, so `check:design` runs the rules directly.
 */
export const THEME_COOKIE = "kayedu_theme";
export const THEME_COOKIE_MAX_AGE = 60 * 60 * 24 * 365;

export const THEMES = ["light", "dark", "system"] as const;
export type Theme = (typeof THEMES)[number];

/** A stored pick: a cookie's value or `User.theme`. Anything else follows the device. */
export function parseTheme(value: string | null | undefined): Theme {
  return value === "light" || value === "dark" ? value : "system";
}

/** The pick in a `document.cookie` string. */
export function themeFromCookies(cookies: string): Theme {
  return parseTheme(cookies.match(new RegExp(`(?:^|; )${THEME_COOKIE}=([^;]*)`))?.[1]);
}

export function isDark(theme: Theme, deviceIsDark: boolean): boolean {
  return theme === "dark" || (theme === "system" && deviceIsDark);
}

/** `isDark(themeFromCookies(…))`, as the one line that runs before React does. */
export const THEME_SCRIPT = `(function(){try{var m=document.cookie.match(/(?:^|; )${THEME_COOKIE}=([^;]*)/),t=m&&m[1];document.documentElement.classList.toggle("dark",t==="dark"||(t!=="light"&&matchMedia("(prefers-color-scheme: dark)").matches))}catch(e){}})()`;
