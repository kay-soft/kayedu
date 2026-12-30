import { getTranslations } from "next-intl/server";

import { objectAsDataUri } from "@/lib/db/storage";
import type { ReportPlace } from "@/lib/db/parent-report";
import { logBestEffort } from "@/lib/log";
import type { ReportLocale, ReportSender, ReportWords } from "@/lib/parent-report";
import { centerLogoSrc, LOGOS_BUCKET } from "@/lib/storage-paths";

/** The words of the report in its own language, whatever language the page is read in (D-ADD4-5). */
export async function loadReportWords(lang: ReportLocale): Promise<{ words: ReportWords; credit: string }> {
  const [t, shell] = await Promise.all([getTranslations({ locale: lang, namespace: "StudentReportSheet" }), getTranslations({ locale: lang, namespace: "Shell" })]);
  return { words: (key, values) => t(key, values), credit: shell("poweredBy") };
}

/**
 * The name, the colour and the logo on the paper. `inline` puts the logo's bytes
 * in the page: a picture drawn in the browser may not use the signed link of our
 * store (another host), and a report must still open when the store does not answer.
 */
export async function reportSender(place: ReportPlace, lang: ReportLocale, { inline }: { inline: boolean }): Promise<ReportSender> {
  const logo = !place.logoPath
    ? null
    : inline
      ? await objectAsDataUri(place.id, LOGOS_BUCKET, place.logoPath).catch((error: unknown) => logBestEffort("Report logo inline")(error) ?? null)
      : centerLogoSrc(place);
  return { name: place.name(lang), themeColor: place.themeColor, logo };
}
