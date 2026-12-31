"use server";

import { revalidatePath } from "next/cache";

import { ctxCan } from "@/lib/auth/tenant";
import { teacherBranchContext } from "@/lib/auth/teacher-scope";
import { prisma } from "@/lib/db/client";
import { askToBringStudents, giveUpBringRight } from "@/lib/db/private-right";
import { checkRateLimits } from "@/lib/rate-limit";
import { ROUTES } from "@/lib/routes";
import { fieldErrorsFrom } from "@/lib/validation/form";
import { askToBringSchema, giveUpBringSchema, type BringStudentsState } from "@/lib/validation/private-students";

/**
 * ADD6 (D-ADD6-2) — **Bring my own students** on the teacher's Branches page: ask
 * one branch, or stop. The branch is re-resolved through the teacher's own
 * relations (U7); premium, the branch's rule about requests and "one waiting at a
 * time" are decided in `lib/db/private-right.ts`, inside its transaction, so a
 * direct call is answered the same as the page.
 */

const FORBIDDEN: BringStudentsState = { error: "forbidden" };

export async function askToBringStudentsAction(_state: BringStudentsState, formData: FormData): Promise<BringStudentsState> {
  const parsed = askToBringSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: fieldErrorsFrom(parsed.error) };
  const { locale, centerId, note } = parsed.data;
  const ctx = await teacherBranchContext(centerId);
  if (!ctx || !ctxCan(ctx, "changeRequest.create")) return FORBIDDEN;
  if (!(await checkRateLimits([{ name: "teachRequestPerUser", key: ctx.user.id }]))) return { error: "rateLimited" };

  const asked = await askToBringStudents(prisma, { centerId: ctx.center.id, teacherUserId: ctx.user.id, note });
  if (!asked.ok) return { error: asked.error };
  revalidatePath(`/${locale}${ROUTES.teacherCenters}`);
  revalidatePath(`/${locale}${ROUTES.teacherApprovals}`);
  return { status: "asked" };
}

/** Theirs to give up at any time, premium or not. The students who are there stay, and stay private. */
export async function stopBringingStudentsAction(_state: BringStudentsState, formData: FormData): Promise<BringStudentsState> {
  const parsed = giveUpBringSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return FORBIDDEN;
  const ctx = await teacherBranchContext(parsed.data.centerId);
  if (!ctx) return FORBIDDEN;
  const stopped = await giveUpBringRight(prisma, { centerId: ctx.center.id, teacherUserId: ctx.user.id });
  if (!stopped.ok) return { error: stopped.error };
  revalidatePath(`/${parsed.data.locale}${ROUTES.teacherCenters}`);
  return { status: "stopped" };
}
