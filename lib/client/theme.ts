import { THEME_COOKIE, THEME_COOKIE_MAX_AGE, THEME_LEFT_COOKIE, themeFromCookies, type Theme } from "@/lib/theme";

/** Puts the stored pick — light when there is none — on `<html>` and the browser's own bar. */
export function applyTheme(): void {
  const dark = themeFromCookies(document.cookie) === "dark";
  document.documentElement.classList.toggle("dark", dark);
  // The --bg-canvas of each theme (the viewport in the root layout states the light one).
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", dark ? "#0e1422" : "#f5f6f8");
}

/** A pick, at once: the cookie (plain, like the sidebar's — a preference) and the page. */
export function pickTheme(theme: Theme): void {
  document.cookie = `${THEME_COOKIE}=${theme}; path=/; max-age=${THEME_COOKIE_MAX_AGE}; samesite=lax`;
  // Picked here and now, so it is no longer what someone else left behind.
  document.cookie = `${THEME_LEFT_COOKIE}=; path=/; max-age=0`;
  applyTheme();
}
