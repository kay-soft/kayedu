import type { PhoneQuestionView } from "@/components/phone-records/phone-questions-list";
import { branchName } from "@/lib/branch-name";
import type { PhoneQuestion } from "@/lib/db/phone-questions";
import { displayName } from "@/lib/person-name";
import { sessionDisplayName } from "@/lib/session-label";

/**
 * What of a question leaves the server (GO3, D-GO3-2): the branch's name and
 * the name on its record — and, for a workspace, its teacher's name (BUG8,
 * D-BUG8-1). Of a teacher's private student (ADD7): that teacher and the classes, so
 * whoever is asked knows whose number it is. Who holds the record now, who the teacher
 * is by id, and when the number was written, stay here.
 */
export function phoneQuestionViews(questions: readonly PhoneQuestion[], locale: string): { questions: PhoneQuestionView[]; oneTeacher: boolean } {
  return {
    questions: questions.map(({ recordId, kind, branch, workspace, teacher, classes, person, forMe, forChild, childOfMine }) => ({
      recordId,
      kind,
      forMe,
      forChild,
      workspace,
      teacher: teacher ? displayName(teacher, locale) : null,
      classes: classes.map((about) => sessionDisplayName(locale, about)),
      branch: branchName(branch, locale),
      person: displayName(person, locale),
      childOfMine,
    })),
    // Only one of these can bring a teacher's past along (D-GO3-6): said before the choice.
    oneTeacher: questions.filter((question) => question.movesLogin).length > 1,
  };
}

/**
 * What the questions are about, for the words above them (GO3B, D-GO3B-10):
 * "me" — "Is this you?"; "child" — "Is this your child?"; "both" for an account
 * asked either.
 */
export type AskedAbout = "me" | "child" | "both";

export function askedAbout(questions: readonly Pick<PhoneQuestion, "forMe" | "forChild">[]): AskedAbout {
  if (!questions.some((question) => question.forChild)) return "me";
  return questions.some((question) => question.forMe) ? "both" : "child";
}

/** "A, B and C" in the page's language. */
export function centerList(centers: readonly { name: string; nameEn: string | null }[], locale: string): string {
  return new Intl.ListFormat(locale, { type: "conjunction" }).format(centers.map((center) => branchName(center, locale)));
}
