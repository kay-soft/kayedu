"use server";

import { after } from "next/server";
import { revalidatePath } from "next/cache";

import { requireBranchScope } from "@/lib/auth/branch-scope";
import { ctxCan, getTenantContext, type TenantContext } from "@/lib/auth/tenant";
import type { Permission } from "@/lib/auth/permissions";
import { prisma } from "@/lib/db/client";
import { removeStoredObjects } from "@/lib/db/storage";
import { planStudentBulk, runStudentBulk } from "@/lib/db/student-bulk";
import { logBestEffort } from "@/lib/log";
import { ROUTES } from "@/lib/routes";
import { ID_CARDS_BUCKET, studentIdCardPath } from "@/lib/storage-paths";
import { studentBulkSchema, type StudentBulkAct, type StudentBulkPreview, type StudentBulkState } from "@/lib/validation/student-bulk";

/**
 * ADD7 (decision 8) — the Students page's acts on many ticked students. Each asks for
 * the permission its one-student button asks for: taking somebody off a class is
 * `class.manage`, deactivating `student.manage`, deleting `student.delete`; the page
 * itself is behind `student.manage`, so all three need that too.
 */
const NEEDS: Record<StudentBulkAct, Permission> = { remove: "class.manage", deactivate: "student.manage", delete: "student.delete" };

const refusal = (issues: readonly { message: string }[]) => issues.find((issue) => issue.message.startsWith("bulk"))?.message ?? "generic";

async function scopeFor(act: StudentBulkAct): Promise<{ ctx: TenantContext } | { error: string }> {
  const ctx = await getTenantContext("center");
  if (requireBranchScope(ctx)) return { error: "pickBranch" };
  if (!ctxCan(ctx, "student.manage") || !ctxCan(ctx, NEEDS[act])) return { error: "forbidden" };
  return { ctx };
}

/** What would happen, counted now. Changes nothing. */
export async function previewStudentBulkAction(input: unknown): Promise<StudentBulkPreview> {
  const parsed = studentBulkSchema.safeParse(input);
  if (!parsed.success) return { error: refusal(parsed.error.issues) };
  const { act, ids, teacherUserId, classGroupId, locale } = parsed.data;
  const scope = await scopeFor(act);
  if ("error" in scope) return scope;
  return { plan: await planStudentBulk(prisma, { centerId: scope.ctx.center.id, act, studentProfileIds: ids, teacherUserId, classGroupId }, locale) };
}

export async function runStudentBulkAction(_state: StudentBulkState, formData: FormData): Promise<StudentBulkState> {
  const parsed = studentBulkSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: refusal(parsed.error.issues) };
  const { act, ids, teacherUserId, classGroupId, locale } = parsed.data;
  const scope = await scopeFor(act);
  if ("error" in scope) return scope;
  const centerId = scope.ctx.center.id;

  const done = await runStudentBulk(prisma, { centerId, actorUserId: scope.ctx.user.id, act, studentProfileIds: ids, teacherUserId, classGroupId });

  // The ID cards go with the records, once the answer is sent: 500 of them are slow to clear.
  if (done.deletedIds.length > 0) {
    after(() =>
      removeStoredObjects(centerId, ID_CARDS_BUCKET, done.deletedIds.map((id) => studentIdCardPath(centerId, id))).catch(logBestEffort("deleted students' ID cards clean-up")),
    );
  }

  revalidatePath(`/${locale}${ROUTES.centerStudents}`);
  revalidatePath(`/${locale}${ROUTES.centerReception}`);
  for (const id of done.classGroupIds) revalidatePath(`/${locale}${ROUTES.centerClass(id)}`);
  for (const id of done.sessionIds) revalidatePath(`/${locale}${ROUTES.centerSession(id)}`);
  return { status: "done", removed: done.removed, deactivated: done.deactivated, deleted: done.deletedIds.length };
}
