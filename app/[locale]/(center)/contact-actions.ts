"use server";

import { getLocale } from "next-intl/server";
import { revalidatePath } from "next/cache";

import type { ContactAnswer } from "@/components/student-contact/contact-window";
import { PICK_BRANCH, requireBranchScope } from "@/lib/auth/branch-scope";
import { ctxCan, getTenantContext } from "@/lib/auth/tenant";
import { branchName } from "@/lib/branch-name";
import { inBoth } from "@/lib/contact-messages";
import { loadContactWords } from "@/lib/contact-words";
import { prisma } from "@/lib/db/client";
import { contactCard, markContacted } from "@/lib/db/student-contact";
import { currentClasses, removeFromClasses } from "@/lib/db/student-leaving";
import { centreReadFloor } from "@/lib/db/visibility";
import { ROUTES } from "@/lib/routes";
import { centreTimeZone } from "@/lib/scheduling";
import {
  contactCardSchema,
  markContactedSchema,
  removeFromClassesSchema,
  type ContactCardInput,
  type MarkContactedState,
  type RemoveFromClassesState,
} from "@/lib/validation/student-contact";

/**
 * ADD3 (D-ADD3-6) — the Contact window at a branch: the numbers on this
 * branch's own record and the ready messages, asked for when somebody presses
 * Contact. `student.manage` is the permission that shows those phones on the
 * student's page today, so it is the one that opens them here; a teacher has no
 * center context, and an accountant no such permission.
 */
export async function loadContactAction(input: ContactCardInput): Promise<ContactAnswer> {
  const ctx = await getTenantContext("center");
  if (requireBranchScope(ctx)) return { error: "pickBranch" };
  if (!ctxCan(ctx, "student.manage")) return { error: "forbidden" };
  const parsed = contactCardSchema.safeParse(input);
  if (!parsed.success) return { error: "notFound" };

  const locale = (await getLocale()) === "ar" ? "ar" : "en";
  const card = await contactCard(prisma, {
    centerId: ctx.center.id,
    floor: centreReadFloor(ctx),
    zone: centreTimeZone(ctx.settings),
    now: new Date(),
    ...parsed.data,
    locale,
    sender: inBoth((language) => branchName(ctx.center, language)),
    words: await loadContactWords(),
    sayParentUsesApp: true,
  });
  return card ? { card } : { error: "notFound" };
}

/**
 * ADD3 (D-ADD3-4) — "Contacted", with a result and an optional note. It removes
 * nobody. UP2 (D-UP2-4): after any result but "Will come" it answers with the
 * classes the student is in now, for whoever may manage classes; the window
 * offers them as its next step. Never from KayEdu's support mode: the note is
 * the branch's own.
 */
export async function markContactedAction(_state: MarkContactedState, formData: FormData): Promise<MarkContactedState> {
  const ctx = await getTenantContext("center");
  if (requireBranchScope(ctx)) return PICK_BRANCH;
  if (!ctxCan(ctx, "student.followUp") || ctx.support) return { error: "forbidden" };
  const parsed = markContactedSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: "notFound" };
  const { locale, studentProfileId, result, note } = parsed.data;

  const saved = await markContacted(prisma, { centerId: ctx.center.id, studentProfileId, result, note, actorUserId: ctx.user.id });
  if (!saved.ok) return { error: saved.error };
  revalidatePath(`/${locale}${ROUTES.centerFollowUp}`);
  revalidatePath(`/${locale}${ROUTES.centerDashboard}`);
  revalidatePath(`/${locale}${ROUTES.centerStudent(studentProfileId)}`);

  if (result === "WILL_COME" || !ctxCan(ctx, "class.manage")) return { status: "contacted" };
  const classes = await currentClasses(prisma, { centerId: ctx.center.id, studentProfileId, locale });
  return { status: "contacted", ...(classes.length > 0 ? { classes } : {}) };
}

/** UP2 (D-UP2-4) — "Remove from 2 classes", the window's second step: the same end of a place as Remove on the class page. */
export async function removeFromClassesAction(_state: RemoveFromClassesState, formData: FormData): Promise<RemoveFromClassesState> {
  const ctx = await getTenantContext("center");
  if (requireBranchScope(ctx)) return PICK_BRANCH;
  if (!ctxCan(ctx, "class.manage")) return { error: "forbidden" };
  const parsed = removeFromClassesSchema.safeParse({ ...Object.fromEntries(formData), enrollmentIds: formData.getAll("enrollmentId") });
  if (!parsed.success) return { error: "notFound" };
  const { locale, studentProfileId, enrollmentIds } = parsed.data;
  const done = await removeFromClasses(prisma, { centerId: ctx.center.id, studentProfileId, enrollmentIds });
  for (const classGroupId of done.classGroupIds) revalidatePath(`/${locale}${ROUTES.centerClass(classGroupId)}`);
  revalidatePath(`/${locale}${ROUTES.centerStudent(studentProfileId)}`);
  revalidatePath(`/${locale}${ROUTES.centerFollowUp}`);
  revalidatePath(`/${locale}${ROUTES.centerReception}`);
  return { status: "removed", removed: done.classGroupIds.length, ended: done.ended };
}
