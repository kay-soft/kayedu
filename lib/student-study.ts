import { cache } from "react";
import { getLocale, getTranslations } from "next-intl/server";

import { getCurrentUser } from "@/lib/auth/session";
import { catalogLabel, catalogLabelWithSelection } from "@/lib/catalog";
import { catalogGradeById, catalogSystemById, studyRecords, type StudyTarget } from "@/lib/db/account-study";
import { prisma } from "@/lib/db/client";
import { studentStudyDifference } from "@/lib/grade-warning";

/**
 * **The student's own question before they join (BUG3, note 12; D-BUG3-3).** A
 * class or a session in another grade or education system than the student's:
 * "You're in American. This class is IG." — said in the confirmation on
 * Discover and Explore, and by the two actions behind it. It never blocks.
 *
 * What the student says themselves decides (their account); a centre's record
 * is read only for a half their account leaves empty. With the account filled
 * — and Discover opens filtered by it — no query is made; names are read only
 * when something differs. Everything is read once per request (`cache`).
 */

const recordsOf = cache((userId: string) => studyRecords(prisma, userId));
const gradeOf = cache((id: string) => catalogGradeById(prisma, id));
const systemOf = cache((id: string) => catalogSystemById(prisma, id));

export async function joinStudy(centerId: string, target: StudyTarget, kind: "class" | "session"): Promise<string[]> {
  if (!target.grade && !target.educationSystem) return [];
  const user = await getCurrentUser();
  if (!user) return [];
  const record = user.gradeId && user.educationSystemId ? null : ((await recordsOf(user.id)).get(centerId) ?? null);
  const differs = studentStudyDifference(
    { gradeId: target.grade?.id ?? null, educationSystemId: target.educationSystem?.id ?? null },
    user,
    record,
  );
  if (!differs) return [];

  const locale = await getLocale();
  const t = await getTranslations("StudentActions.join");
  const [grade, system] = await Promise.all([
    differs.grade ? gradeOf(differs.mine.gradeId!) : null,
    differs.system ? systemOf(differs.mine.educationSystemId!) : null,
  ]);
  const line = (mine: { nameAr: string; nameEn: string }, wanted: StudyTarget["grade"]) =>
    t("study", { mine: catalogLabel(locale, mine), target: catalogLabelWithSelection(locale, wanted) ?? "—", kind });
  return [...(grade ? [line(grade, target.grade)] : []), ...(system ? [line(system, target.educationSystem)] : [])];
}
