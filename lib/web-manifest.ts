import { BRAND_ICON_BACKGROUND } from "./brand-assets.ts";

/** The light canvas (`--bg-canvas`): the colour of the window's own bar, as in the root layout's `viewport`. */
const CANVAS = "#f5f6f8";

/** One manifest for each language of the app (`lib/i18n/routing.ts`; `check:public` compares them). */
export const MANIFEST_LANGUAGES = ["ar", "en"] as const;
export type ManifestLanguage = (typeof MANIFEST_LANGUAGES)[number];

/** Where the manifest of a language is. The root layout links it. */
export function manifestPath(locale: string): string {
  return `/${locale}/manifest.webmanifest`;
}

/**
 * What a browser needs to put KayEdu on a home screen (BUG9, D-BUG9-5; docs/02
 * §17). Pure, so `check:public` reads it directly.
 *
 * - **`id` is the same in both languages**, so changing language never makes a
 *   second app of it.
 * - **`start_url` is `/`**: the language the person last used, then the same rule
 *   as sign-in, so it opens at their own home. A guest gets Explore.
 * - `related_applications` names this very manifest: it is how Chrome and Edge
 *   answer "is it on this device already?" (`lookForInstalledApp`).
 */
export function webManifest({ locale, name, description, origin }: { locale: ManifestLanguage; name: string; description: string; origin: string | null }) {
  return {
    id: "/",
    name,
    short_name: name,
    description,
    lang: locale,
    dir: locale === "ar" ? "rtl" : "ltr",
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: BRAND_ICON_BACKGROUND,
    theme_color: CANVAS,
    icons: [
      { src: "/brand/kayedu-icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/brand/kayedu-icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/brand/kayedu-icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
    ...(origin ? { prefer_related_applications: false, related_applications: [{ platform: "webapp", url: `${origin}${manifestPath(locale)}` }] } : {}),
  };
}
