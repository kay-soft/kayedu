"use client";

import { useLayoutEffect, useRef } from "react";
import { usePathname, useServerInsertedHTML } from "next/navigation";

import { applyTheme, onDeviceThemeChange } from "@/lib/client/theme";
import { THEME_SCRIPT } from "@/lib/theme";

/**
 * Light or dark before the first paint (AA3, D-AA3-7; docs/02 §9). On the
 * server it puts `THEME_SCRIPT` in `<head>` — once, on the document itself, as
 * Next's own guide does it ("Preventing flash before hydration") — and in the
 * browser it keeps the class right: when the device changes its setting, after a
 * sign-in brought another pick, and after a language switch, which rebuilds
 * `<html>` with only the classes React knows. A layout effect, so none of those
 * ever paints the wrong theme.
 */
export function ThemeScript() {
  const pathname = usePathname();
  const inserted = useRef(false);
  useServerInsertedHTML(() => {
    if (inserted.current) return null;
    inserted.current = true;
    return <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />;
  });
  useLayoutEffect(() => {
    applyTheme();
    return onDeviceThemeChange(applyTheme);
  }, [pathname]);
  return null;
}
