"use server";

import { revalidatePath } from "next/cache";

import { getCurrentUser } from "@/lib/auth/session";
import { prisma } from "@/lib/db/client";
import { classLinkStudy, joinClassByLink } from "@/lib/db/private-join-links";
import { joinThroughLink, type JoinChoice } from "@/lib/db/workspace-join-links";
import { ROUTES } from "@/lib/routes";
import { joinStudy } from "@/lib/student-study";
import { joinClassSchema, type JoinClassState } from "@/lib/validation/private-students";
import { joinLinkRegisterSchema, type JoinLinkState } from "@/lib/validation/workspace-join-links";

/**
 * `/join/<token>` (AA10, T33, D-AA10-6 … D-AA10-9): Register through a
 * workspace's registration link. The acting account is always the session's;
 * every rule (the rate limits, one answer for an unusable link, the owner and
 * block refusals, the profile made for the account, the booking or the
 * enrolment, audit, the teacher's notice) lives in
 * `lib/db/workspace-join-links.ts`. Error keys resolve under `JoinLink.errors`.
 */
export async function registerThroughLinkAction(_state: JoinLinkState, formData: FormData): Promise<JoinLinkState> {
  const user = await getCurrentUser();
  if (!user) return { error: "signInRequired" };
  const parsed = joinLinkRegisterSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: "wrongChoice" };
  const { locale, token, choice, sessionId } = parsed.data;
  const picked: JoinChoice | null =
    choice === "session" ? { kind: "session" } : choice === "enroll" ? { kind: "enroll" } : sessionId ? { kind: "oneSession", sessionId } : null;
  if (!picked) return { error: "pickSession" };
  const result = await joinThroughLink(prisma, { userId: user.id, token, choice: picked, locale });
  if (!result.ok) return { error: result.error };
  revalidatePath(`/${locale}${ROUTES.selectCenter}`);
  revalidatePath(`/${locale}${ROUTES.studentSchedule}`);
  revalidatePath(`/${locale}${ROUTES.studentCalendar}`);
  revalidatePath(`/${locale}`, "layout");
  return { status: result.outcome };
}

/**
 * ADD6 (D-ADD6-8) — **Join** a teacher's class at a branch by their link. The
 * account is the session's; every rule lives in `lib/db/private-join-links.ts`,
 * inside its own transaction. Another grade or system than the student's is asked
 * about once, as for every join (BUG3).
 */
export async function joinClassByLinkAction(_state: JoinClassState, formData: FormData): Promise<JoinClassState> {
  const user = await getCurrentUser();
  if (!user) return { error: "signInRequired" };
  const parsed = joinClassSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: "invalidLink" };
  const { locale, token, studyOk } = parsed.data;
  const opened = await classLinkStudy(prisma, token);
  if (!opened) return { error: "invalidLink" };
  if (!studyOk) {
    const study = await joinStudy(opened.centerId, opened.target, "class");
    if (study.length > 0) return { error: "studyMismatch", study };
  }
  const result = await joinClassByLink(prisma, { userId: user.id, token });
  if (!result.ok) return { error: result.error };
  revalidatePath(`/${locale}`, "layout");
  return { status: "joined", href: ROUTES.studentClass(opened.centerId, opened.classGroupId) };
}
