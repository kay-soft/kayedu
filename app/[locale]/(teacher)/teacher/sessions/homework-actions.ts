"use server";

import { revalidatePath } from "next/cache";

import { getCurrentUser } from "@/lib/auth/session";
import { teacherBranchContext } from "@/lib/auth/teacher-scope";
import { prisma } from "@/lib/db/client";
import { checkNotebookHomework, setNotebookHomework } from "@/lib/db/notebook-homework";
import { resolveWorkspaceAccess } from "@/lib/db/workspaces";
import { ROUTES } from "@/lib/routes";
import {
  checkHomeworkSchema,
  giveHomeworkSchema,
  type CheckHomeworkState,
  type GiveHomeworkState,
} from "@/lib/validation/notebook-homework";

/**
 * ADD1 (D-ADD1) — the teacher gives and checks notebook homework, on their
 * branch session page or their workspace session page. The posted `centerId` is
 * only a hint, re-resolved through the teacher's own relations: an ACTIVE
 * TEACHER role at that branch, else one of their own workspaces. The writers
 * find the session at that place only and re-check that it is this teacher's.
 * No premium is asked (D-ADD1-2).
 */
async function teacherPlace(userId: string, centerId: string) {
  const branch = await teacherBranchContext(centerId);
  const placeId = branch?.center.id ?? (await resolveWorkspaceAccess(prisma, userId, centerId))?.centerId ?? null;
  return placeId ? { placeId, branch: branch !== null } : null;
}

function revalidateSession(locale: string, place: { placeId: string; branch: boolean }, sessionId: string): void {
  revalidatePath(`/${locale}${place.branch ? ROUTES.teacherSession(sessionId) : ROUTES.teacherWorkspaceSession(place.placeId, sessionId)}`);
}

export async function giveHomeworkAction(_state: GiveHomeworkState, formData: FormData): Promise<GiveHomeworkState> {
  const parsed = giveHomeworkSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: parsed.error.issues.some((issue) => issue.message === "tooLong") ? "tooLong" : "notFound" };
  const { locale, centerId, sessionId, text } = parsed.data;
  const user = await getCurrentUser();
  const place = user && (await teacherPlace(user.id, centerId));
  if (!place) return { error: "forbidden" };

  const result = await setNotebookHomework(prisma, {
    centerId: place.placeId,
    sessionId,
    actor: { kind: "TEACHER", userId: user.id },
    text,
  });
  if (!result.ok) return { error: result.error };
  revalidateSession(locale, place, sessionId);
  return { status: result.changed ? "saved" : "unchanged" };
}

export async function checkHomeworkAction(_state: CheckHomeworkState, formData: FormData): Promise<CheckHomeworkState> {
  const parsed = checkHomeworkSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: "notFound" };
  const { locale, centerId, sessionId, homeworkId, changes } = parsed.data;
  const user = await getCurrentUser();
  const place = user && (await teacherPlace(user.id, centerId));
  if (!place) return { error: "forbidden" };

  const result = await checkNotebookHomework(prisma, {
    centerId: place.placeId,
    sessionId,
    homeworkId,
    actor: { kind: "TEACHER", userId: user.id },
    changes,
  });
  if (!result.ok) return { error: result.error };
  revalidateSession(locale, place, sessionId);
  return { status: "saved", conflicts: result.conflicts, marks: result.marks };
}
