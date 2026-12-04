import type { PrismaClient } from "@prisma/client";

// Relative imports only: `check:people` runs the REAL rule against real rows.
import type { ExperienceEntry } from "./experiences.ts";

/**
 * **The default view (Y3, D-Y03).** `User.defaultExperienceKey` holds one of
 * the role switcher's keys (`staff:<centerId>`, `org:<organizationId>`,
 * `student`, `teacher`, `parent`, `assistant:<teacherUserId>`, `admin`). It is
 * a preference and a hint, like the `kayedu_last_experience` cookie: it only
 * ever picks an entry the person **already holds in the current list**, so it
 * can never widen anything, and the target route's own gate re-checks access.
 *
 * Sign-in lands in it while it resolves; a key that no longer resolves (the
 * branch suspended, the membership ended, the link revoked) is ignored and
 * cleared, and today's landing rules decide.
 */
export function resolveDefaultExperience(
  key: string | null | undefined,
  entries: ExperienceEntry[],
): ExperienceEntry | null {
  if (!key) return null;
  return entries.find((entry) => entry.key === key) ?? null;
}

/**
 * Clears a default that no longer resolves — only while it still holds the
 * stale value, so a default set again in another tab meanwhile is kept.
 */
export async function clearStaleDefaultExperience(
  prisma: PrismaClient,
  userId: string,
  staleKey: string,
): Promise<boolean> {
  const cleared = await prisma.user.updateMany({
    where: { id: userId, defaultExperienceKey: staleKey },
    data: { defaultExperienceKey: null },
  });
  return cleared.count > 0;
}
