import type { ParentChildOption } from "@/lib/auth/tenant";
import { resolveChildAssessmentStudent, type AssessmentStudent } from "@/lib/db/assessment-attempts";
import { prisma } from "@/lib/db/client";
import { centerTimeZone } from "@/lib/db/session-lifecycle";

/**
 * AA12 (T50, T51, D-AA12-11): one child's places — every (branch or workspace)
 * profile of the **selected child** among the parent's own options
 * (`requireParentUser()`: ACTIVE family links, the child's active profiles at
 * accessible branches and live workspaces). The pages that show the child's
 * homework, exams and performance read them together, each row tagged with its
 * place — a union of per-place reads, never a `where` across centres (rule 1).
 */
export type ChildPlace = {
  option: ParentChildOption;
  /** The child's own profile there, re-read (`resolveChildAssessmentStudent`) — handed to reads only. */
  student: AssessmentStudent;
  zone: string;
};

/** The selected child's options (the same family link), one per place. */
export function sameChild(options: ParentChildOption[], selected: ParentChildOption): ParentChildOption[] {
  return options.filter((option) => option.linkId === selected.linkId);
}

/** One option per child (the first of each link) — what a per-child selector offers. */
export function onePerChild(options: ParentChildOption[]): ParentChildOption[] {
  const seen = new Set<string>();
  return options.filter((option) => (seen.has(option.linkId) ? false : (seen.add(option.linkId), true)));
}

export async function childPlaces(options: ParentChildOption[], selected: ParentChildOption): Promise<ChildPlace[]> {
  const resolved = await Promise.all(
    sameChild(options, selected).map(async (option) => {
      const [student, zone] = await Promise.all([
        resolveChildAssessmentStudent(prisma, option.centerId, option.studentProfileId, option.onlyTeachers),
        centerTimeZone(prisma, option.centerId),
      ]);
      return student ? { option, student, zone } : null;
    }),
  );
  return resolved.filter((place): place is ChildPlace => place !== null);
}
