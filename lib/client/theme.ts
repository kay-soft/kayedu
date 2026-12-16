import { THEME_COOKIE, THEME_COOKIE_MAX_AGE, isDark, themeFromCookies, type Theme } from "@/lib/theme";

const DEVICE_DARK = "(prefers-color-scheme: dark)";

/** Puts the stored pick — or the device's own setting — on `<html>`. */
export function applyTheme(): void {
  const dark = isDark(themeFromCookies(document.cookie), window.matchMedia(DEVICE_DARK).matches);
  document.documentElement.classList.toggle("dark", dark);
}

/** Runs `apply` whenever the device changes its own setting. Returns its undo. */
export function onDeviceThemeChange(apply: () => void): () => void {
  const device = window.matchMedia(DEVICE_DARK);
  device.addEventListener("change", apply);
  return () => device.removeEventListener("change", apply);
}

/** A pick, at once: the cookie (plain, like the sidebar's — a preference) and the page. */
export function pickTheme(theme: Theme): void {
  document.cookie = `${THEME_COOKIE}=${theme}; path=/; max-age=${THEME_COOKIE_MAX_AGE}; samesite=lax`;
  applyTheme();
}
