import { getTranslations } from "next-intl/server";

import type { ContactLocale, ContactWords } from "./contact-messages.ts";

/** The words of the ready messages in both languages, whatever language the page is read in (D-ADD3-5). */
export async function loadContactWords(): Promise<Record<ContactLocale, ContactWords>> {
  const [ar, en] = await Promise.all([
    getTranslations({ locale: "ar", namespace: "ContactMessages" }),
    getTranslations({ locale: "en", namespace: "ContactMessages" }),
  ]);
  return { ar: (key, values) => ar(key, values), en: (key, values) => en(key, values) };
}
