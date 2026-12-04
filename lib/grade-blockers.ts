import { branchName } from "@/lib/branch-name";
import type { GradeChangeBlocker } from "@/lib/db/school-year";
import { ROUTES } from "@/lib/routes";
import { sessionDisplayName } from "@/lib/session-label";
import type { GradeBlockerView } from "@/lib/validation/school-year";

/**
 * Y18 (D-Y18): the classes that refuse an account-grade change, named for the
 * page in the reader's language — each class's own catalog labels with its
 * branch's rename (R8), the branch (or workspace) name, and a link to the
 * class's My classes page, where Leave class is (U8, Y17).
 */
export function presentGradeBlockers(blockers: readonly GradeChangeBlocker[], locale: string): GradeBlockerView[] {
  return blockers.map((blocker) => ({
    key: `${blocker.centerId}:${blocker.classGroupId}`,
    href: ROUTES.studentClass(blocker.centerId, blocker.classGroupId),
    className: sessionDisplayName(locale, { classGroup: blocker.classGroup }),
    branch: branchName(locale, { name: blocker.centerName, nameEn: blocker.centerNameEn }),
  }));
}
