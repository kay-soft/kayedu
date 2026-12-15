"use server";

import { revalidatePath } from "next/cache";

import { requestToTeachAction } from "@/app/[locale]/(teacher)/teacher/centers/actions";
import { ctxCan } from "@/lib/auth/tenant";
import { teacherBranchContext } from "@/lib/auth/teacher-scope";
import { isPairLinked } from "@/lib/db/catalog";
import { prisma } from "@/lib/db/client";
import { scoped } from "@/lib/db/scoped";
import { ROUTES } from "@/lib/routes";
import { classRequestPayload, requestsAllowed } from "@/lib/teacher-requests";
import { fieldErrorsFrom } from "@/lib/validation/form";
import { classRequestSchema, type TeacherActionState } from "@/lib/validation/teacher";

/**
 * "Request a new class" (spec §4.2 item 4): writes a `ChangeRequest` at the
 * branch the form names (U7 — re-resolved here, its own grant and trust).
 * A member of the branch is gated by `requestsAllowed`: trusted
 * (`Membership.isTrustedTeacher`, M10), or the branch open to any teacher (AA2).
 *
 * Y9 (D-Y09): the form also lists branches where this teacher is **not** a
 * member (those open to requests); such a post is the teach-here path,
 * `requestToTeachAction`, with its own rule and D-18's limits. The request
 * carries everything the New class dialog proposes (`lib/teacher-requests.ts`)
 * — never a room set or a centre cut. A manager reviews it at `/approvals`.
 */

const FORBIDDEN: TeacherActionState = { error: "forbidden" };
const NOT_TRUSTED: TeacherActionState = { error: "notTrusted" };

export async function createClassRequestAction(
  state: TeacherActionState,
  formData: FormData,
): Promise<TeacherActionState> {
  const parsed = classRequestSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: fieldErrorsFrom(parsed.error) };

  const { locale, centerId, details } = parsed.data;

  const ctx = await teacherBranchContext(centerId);
  // Not a teacher here: the teach-here path decides (open, not blocked, D-18).
  if (!ctx) return requestToTeachAction(state, formData);
  if (!ctxCan(ctx, "changeRequest.create")) return FORBIDDEN;
  if (!requestsAllowed(ctx.membership?.isTrustedTeacher, ctx.settings)) return NOT_TRUSTED;
  const db = scoped(ctx);

  // A request names only entries this branch has picked and the platform
  // still offers — a deactivated one is no more requestable than it is
  // pickable (R8).
  if (details.educationSystemId) {
    const system = await db.educationSystems.findById(details.educationSystemId);
    if (!system || !system.active || !system.catalogActive) {
      return { fieldErrors: { educationSystemId: "notFound" } };
    }
  }
  if (details.subjectId) {
    const subject = await db.subjects.findById(details.subjectId);
    if (!subject || !subject.active || !subject.catalogActive) {
      return { fieldErrors: { subjectId: "notFound" } };
    }
  }
  if (details.gradeId) {
    const grade = await db.grades.findById(details.gradeId);
    if (!grade || !grade.active || !grade.catalogActive) {
      return { fieldErrors: { gradeId: "notFound" } };
    }
  }
  // U3: both picked and active here (above), and linked in the catalog.
  if (details.subjectId && details.gradeId && !(await isPairLinked(prisma, details.gradeId, details.subjectId))) {
    return { fieldErrors: { subjectId: "subjectNotInGrade" } };
  }

  // A member's contact is on their membership here — the request carries no phone.
  await db.changeRequests.create({
    type: "NEW_CLASS",
    requestedBy: ctx.user.id,
    payload: classRequestPayload({ ...details, contactPhone: null }) as never,
  });

  revalidatePath(`/${locale}${ROUTES.teacherClasses}`);
  return { status: "created" };
}
