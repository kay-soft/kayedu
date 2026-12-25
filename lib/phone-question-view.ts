import type { PhoneQuestionView } from "@/components/phone-records/phone-questions-list";
import { branchName } from "@/lib/branch-name";
import type { PhoneQuestion } from "@/lib/db/phone-questions";
import { displayName } from "@/lib/person-name";

/**
 * What of a question leaves the server (GO3, D-GO3-2): the branch's name and
 * the name on its record. Who holds the record now, and when the branch wrote
 * the number, stay here.
 */
export function phoneQuestionViews(questions: readonly PhoneQuestion[], locale: string): { questions: PhoneQuestionView[]; oneTeacher: boolean } {
  return {
    questions: questions.map(({ recordId, kind, branch, person, childOfMine }) => ({
      recordId,
      kind,
      branch: branchName(branch, locale),
      person: displayName(person, locale),
      childOfMine,
    })),
    // Only one of these can bring a teacher's past along (D-GO3-6): said before the choice.
    oneTeacher: questions.filter((question) => question.movesLogin).length > 1,
  };
}

/** "A, B and C" in the page's language. */
export function centerList(centers: readonly { name: string; nameEn: string | null }[], locale: string): string {
  return new Intl.ListFormat(locale, { type: "conjunction" }).format(centers.map((center) => branchName(center, locale)));
}
