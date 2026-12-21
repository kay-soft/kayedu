"use server";

import { revalidatePath } from "next/cache";

import { requireBranchScope } from "@/lib/auth/branch-scope";
import { ctxCan, getTenantContext } from "@/lib/auth/tenant";
import { prisma } from "@/lib/db/client";
import { setSessionStudentNote } from "@/lib/db/session-notes";
import { ROUTES } from "@/lib/routes";
import { studentNoteSchema, type StudentNoteState } from "@/lib/validation/session-notes";

/**
 * AA12 (T36, D-AA12-1): branch staff write the "Note for students" on a
 * session of their branch — `session.manage`, the right that reschedules and
 * changes a session's hours. The branch is the staff member's active one
 * (never the posted id, which must match it); the writer finds the session
 * there only, refuses once it has started, and audits.
 */
export async function saveStaffStudentNoteAction(_state: StudentNoteState, formData: FormData): Promise<StudentNoteState> {
  const ctx = await getTenantContext("center");
  if (requireBranchScope(ctx) || !ctxCan(ctx, "session.manage")) return { error: "forbidden" };
  const parsed = studentNoteSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: parsed.error.issues.some((issue) => issue.message === "tooLong") ? "tooLong" : "notFound" };
  const { locale, centerId, sessionId, note } = parsed.data;
  if (centerId !== ctx.center.id) return { error: "forbidden" };

  const result = await setSessionStudentNote(prisma, {
    centerId: ctx.center.id,
    sessionId,
    actor: { kind: "STAFF", userId: ctx.user.id },
    note,
  });
  if (!result.ok) return { error: result.error };
  revalidatePath(`/${locale}${ROUTES.centerSession(sessionId)}`);
  return { status: result.changed ? "saved" : "unchanged" };
}
