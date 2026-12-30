"use server";

import { getLocale } from "next-intl/server";

import type { ContactAnswer } from "@/components/student-contact/contact-window";
import { getCurrentUser } from "@/lib/auth/session";
import { getWorkspaceContext } from "@/lib/auth/workspace-context";
import { inBoth } from "@/lib/contact-messages";
import { loadContactWords } from "@/lib/contact-words";
import { prisma } from "@/lib/db/client";
import { contactCard } from "@/lib/db/student-contact";
import { teacherPortalHistoryFloor } from "@/lib/db/teacher-portal";
import { displayName } from "@/lib/person-name";
import { centreTimeZone } from "@/lib/scheduling";
import { contactCardSchema, type ContactCardInput } from "@/lib/validation/student-contact";

/**
 * ADD3 (D-ADD3-7) — Contact in a private workspace: the numbers its teacher
 * typed, for its teacher alone (`getWorkspaceContext` answers nobody else, an
 * assistant included). It reads, so it works in a lapsed or archived workspace
 * too. It never says that a parent has an account.
 */
export async function loadWorkspaceContactAction(workspaceId: string, input: ContactCardInput): Promise<ContactAnswer> {
  const user = await getCurrentUser();
  if (!user || typeof workspaceId !== "string") return { error: "forbidden" };
  const ctx = await getWorkspaceContext(workspaceId);
  if (!ctx) return { error: "forbidden" };
  const parsed = contactCardSchema.safeParse(input);
  if (!parsed.success) return { error: "notFound" };

  const now = new Date();
  const card = await contactCard(prisma, {
    centerId: ctx.center.id,
    floor: teacherPortalHistoryFloor(ctx, now),
    zone: centreTimeZone(ctx.settings),
    now,
    ...parsed.data,
    locale: (await getLocale()) === "ar" ? "ar" : "en",
    // The family knows the teacher, not the name of their workspace.
    sender: inBoth((language) => displayName(ctx.user, language)),
    words: await loadContactWords(),
    sayParentUsesApp: false,
  });
  return card ? { card } : { error: "notFound" };
}
