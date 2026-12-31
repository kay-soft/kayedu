import { cache } from "react";
import { getTranslations } from "next-intl/server";

import { getCurrentUser } from "@/lib/auth/session";
import { prisma } from "@/lib/db/client";
import { privatePlacesOf } from "@/lib/db/private-ends";

/**
 * **"Your number goes with it" (ADD7, D-ADD7-15).** A student whom only their teacher has a
 * number for, asking for a class or a session of *another* teacher at that branch: the
 * confirmation says that the branch gets the phone and email of their account with the
 * request, and only then are they sent. Nobody else is asked anything, and nothing is read
 * but the student's own records, once per request.
 */
const placesOf = cache((userId: string) => privatePlacesOf(prisma, userId));

export async function joinNumber(centerId: string, teacherUserId: string): Promise<string | undefined> {
  const user = await getCurrentUser();
  const teachers = user ? (await placesOf(user.id)).get(centerId) : undefined;
  if (!teachers || teachers.includes(teacherUserId)) return undefined;
  const t = await getTranslations("StudentActions.join");
  return t("number");
}
