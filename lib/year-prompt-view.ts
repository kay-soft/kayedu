import type { YearPromptView } from "@/components/student/year-end-choice";
import { catalogLabel } from "@/lib/catalog";
import type { YearPrompt } from "@/lib/db/school-year";
import { schoolYearLabel } from "@/lib/school-year";

/** Y18 (D-Y18): the owed prompt, named for the page in the reader's language (catalog names — platform grades). */
export function yearPromptView(prompt: YearPrompt, locale: string): YearPromptView {
  return {
    systemId: prompt.systemId,
    yearKey: String(prompt.yearKey),
    year: schoolYearLabel(prompt.yearKey),
    fromGrade: catalogLabel(locale, prompt.fromGrade),
    toGrade: catalogLabel(locale, prompt.toGrade),
  };
}
