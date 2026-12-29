import { getTranslations } from "next-intl/server";

import { appOrigin } from "@/lib/app-origin";
import { MANIFEST_LANGUAGES, webManifest } from "@/lib/web-manifest";

/**
 * The web manifest (BUG9, note 43, D-BUG9-5) — one for each language, named by
 * the root layout, so "Add to home screen" has KayEdu's name in the reader's
 * language. Made at build time; it reads no session and nothing of anyone.
 *
 * Its address has a dot, so `proxy.ts` never sees it: no language redirect and
 * no sign-in check, for a guest too (`check:public`).
 */
export const dynamic = "force-static";
export const dynamicParams = false;

export function generateStaticParams() {
  return MANIFEST_LANGUAGES.map((locale) => ({ locale }));
}

export async function GET(_request: Request, { params }: { params: Promise<{ locale: string }> }) {
  const asked = (await params).locale;
  const locale = MANIFEST_LANGUAGES.find((each) => each === asked);
  if (!locale) return new Response(null, { status: 404 });
  const [t, tHome] = await Promise.all([getTranslations({ locale, namespace: "Shell" }), getTranslations({ locale, namespace: "Account.homeScreen" })]);
  return Response.json(webManifest({ locale, name: t("productName"), description: tHome("appDescription"), origin: appOrigin() }), {
    headers: { "Content-Type": "application/manifest+json", "Cache-Control": "public, max-age=3600" },
  });
}
