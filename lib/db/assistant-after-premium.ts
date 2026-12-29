import type { Prisma, PrismaClient } from "@prisma/client";

// Relative imports on purpose: the experience list (lib/auth/experiences.ts)
// and the gates run this outside the Next.js runtime.
import { changeableWithoutPremium } from "../assessments.ts";
import { isPremium } from "../auth/premium.ts";
import { displayName } from "../person-name.ts";
import { assistantCan, assistantFloorAt, assistantWorkspaceFloor, resolveAssistantActing } from "./assistant-acting.ts";
import { listTeacherAssessments, type AssessmentTeacher, type TeacherHistory } from "./assessments.ts";

type Db = PrismaClient | Prisma.TransactionClient;

/**
 * The teachers without premium whose assistant still has something to do for
 * them (BUG6, D-BUG6-11): a draft to delete, or a published exam or homework
 * that is still open, at a place where the assistant may manage exams. Only
 * those are in the assistant's role list; with nothing left to do the teacher's
 * name goes from it, as it always did when premium ended (D-W15).
 */
export async function assistantTeachersAfterPremium(
  db: Db,
  assistantUserId: string,
  now: Date = new Date(),
  locale: string = "en",
): Promise<{ teacherUserId: string; teacherName: string }[]> {
  const links = await db.teacherAssistant.findMany({
    where: { assistantUserId, revokedAt: null, grants: { some: { permission: "assessments.manage" } } },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: {
      teacherUserId: true,
      teacher: { select: { firstName: true, lastName: true, firstNameAr: true, lastNameAr: true, premiumFrom: true, premiumUntil: true } },
    },
  });
  const listed = await Promise.all(
    links
      .filter((link) => !isPremium(link.teacher, now))
      .map(async (link) =>
        (await hasWorkAfterPremium(db, assistantUserId, link.teacherUserId, now))
          ? { teacherUserId: link.teacherUserId, teacherName: displayName(link.teacher, locale) }
          : null,
      ),
  );
  return listed.filter((entry) => entry !== null);
}

/** The assistant's own list, asked one place at a time (rule 1): is there one row they may still change? */
async function hasWorkAfterPremium(db: Db, assistantUserId: string, teacherUserId: string, now: Date): Promise<boolean> {
  const acting = await resolveAssistantActing(db, { assistantUserId, teacherUserId, now, afterPremium: true });
  if (!acting) return false;
  const places: { teacher: AssessmentTeacher; history: TeacherHistory }[] = [
    ...acting.branches.map((branch) => ({
      teacher: { centerId: branch.centerId, membershipId: branch.teacherMembershipId, userId: teacherUserId },
      history: { floor: assistantFloorAt(acting, branch, now), zone: branch.settings.timezone },
    })),
    ...acting.workspaces.flatMap((workspace) =>
      workspace.teacherMembershipId
        ? [
            {
              teacher: { centerId: workspace.centerId, membershipId: workspace.teacherMembershipId, userId: teacherUserId },
              history: { floor: assistantWorkspaceFloor(acting, workspace, now), zone: workspace.timezone },
            },
          ]
        : [],
    ),
  ];
  for (const place of places) {
    if (!assistantCan(acting, "assessments.manage", place.teacher.centerId)) continue;
    const rows = await listTeacherAssessments(db, place.teacher, { history: place.history });
    if (rows.some((row) => changeableWithoutPremium(row, now))) return true;
  }
  return false;
}
