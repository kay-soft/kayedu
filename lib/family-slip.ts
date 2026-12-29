import { getTranslations } from "next-intl/server";

import type { SlipTexts } from "@/components/family/parent-code-slip";

/** The printed parent code's wording in both languages, whatever the page's (F3, docs/04 §11.22): every screen that makes one passes it. */
export async function parentCodeSlipTexts(): Promise<{ ar: SlipTexts; en: SlipTexts }> {
  const of = async (locale: "ar" | "en"): Promise<SlipTexts> => {
    const t = await getTranslations({ locale, namespace: "Family.slip" });
    return {
      title: t("title"),
      branch: t("branch"),
      student: t("student"),
      code: t("code"),
      link: t("link"),
      handOver: t("handOver"),
      steps: t("steps"),
    };
  };
  const [ar, en] = await Promise.all([of("ar"), of("en")]);
  return { ar, en };
}
