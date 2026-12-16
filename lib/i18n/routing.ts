import { defineRouting } from "next-intl/routing";

export const routing = defineRouting({
  locales: ["ar", "en"],
  defaultLocale: "en",
  localePrefix: "always",
  // Kept for a year, so a signed-out visitor's pick outlives the browser
  // (next-intl's own default is a session cookie).
  localeCookie: { maxAge: 60 * 60 * 24 * 365 },
});
