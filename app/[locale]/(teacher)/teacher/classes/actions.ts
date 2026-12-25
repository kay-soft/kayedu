"use server";

import { revalidatePath } from "next/cache";

import { requestToTeachAction } from "@/app/[locale]/(teacher)/teacher/centers/actions";
import { ownRequestOverlapStop } from "@/lib/own-schedule-gate";
import { ctxCan } from "@/lib/auth/tenant";
import { teacherBranchContext } from "@/lib/auth/teacher-scope";
import { requestPlaceRefusal, withShownCut } from "@/lib/db/request-checks";
import { requestCatalogRefusal } from "@/lib/db/request-terms";
import { newRequestPastRefusal } from "@/lib/db/teacher-requests";
import { prisma } from "@/lib/db/client";
import { scoped } from "@/lib/db/scoped";
import { ROUTES } from "@/lib/routes";
import { classRequestPayload, requestsAllowed } from "@/lib/teacher-requests";
import { fieldErrorsFrom } from "@/lib/validation/form";
import { classRequestSchema, placeRefusalState, type TeacherActionState } from "@/lib/validation/teacher";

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
 * and, since AA14, a wished room — never a room set or a centre cut. A manager
 * reviews it at `/approvals`.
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
  // AA10 (T32, D-AA10-4): the teacher's own sessions anywhere on these weekdays and times — a warning, never a refusal.
  const own = await ownRequestOverlapStop(formData, {
    kind: "class",
    slots: details.slots,
    startDate: details.startDate ?? null,
    endDate: details.endDate ?? null,
  });
  if (own) return own;

  const ctx = await teacherBranchContext(centerId);
  // Not a teacher here: the teach-here path decides (open, not blocked, D-18).
  if (!ctx) return requestToTeachAction(state, formData);
  if (!ctxCan(ctx, "changeRequest.create")) return FORBIDDEN;
  if (!requestsAllowed(ctx.membership?.isTrustedTeacher, ctx.settings)) return NOT_TRUSTED;
  const db = scoped(ctx);

  // A request names only entries this branch has picked and the platform
  // still offers — a deactivated one is no more requestable than it is
  // pickable (R8) — and a subject only where the branch teaches it (AA4).
  const refused = await requestCatalogRefusal(prisma, ctx.center.id, details);
  if (refused) return { fieldErrors: refused };
  // AA5 (T53): a class asked for starts today or later.
  const past = await newRequestPastRefusal(prisma, ctx.center.id, details);
  if (past) return { fieldErrors: { startDate: past } };
  // AA14 (U2, U3): inside the branch's opening hours on every date, and a room of its own.
  const place = await requestPlaceRefusal(prisma, ctx.center.id, details);
  if (place) return placeRefusalState(place);

  // A member's contact is on their membership here — the request carries no phone.
  await db.changeRequests.create({
    type: "NEW_CLASS",
    requestedBy: ctx.user.id,
    payload: classRequestPayload(await withShownCut(prisma, ctx.center.id, { ...details, contactPhone: null })) as never,
  });

  revalidatePath(`/${locale}${ROUTES.teacherClasses}`);
  return { status: "created" };
}
