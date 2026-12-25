"use server";

import { revalidatePath } from "next/cache";

import { clientIp } from "@/lib/auth/request-ip";
import { getCurrentUser } from "@/lib/auth/session";
import { requestPlaceRefusal, withShownCut } from "@/lib/db/request-checks";
import { expireOffersAt } from "@/lib/db/request-offers";
import { requestCatalogRefusal } from "@/lib/db/request-terms";
import { prisma } from "@/lib/db/client";
import { newRequestPastRefusal, requestRefusal, teacherRequestStanding } from "@/lib/db/teacher-requests";
import { checkRateLimits } from "@/lib/rate-limit";
import { ROUTES } from "@/lib/routes";
import { classRequestPayload, sessionRequestPayload } from "@/lib/teacher-requests";
import { fieldErrorsFrom } from "@/lib/validation/form";
import {
  classRequestSchema,
  placeRefusalState,
  requestKindSchema,
  sessionRequestSchema,
  type TeacherActionState,
} from "@/lib/validation/teacher";

/**
 * **A request from a teacher who is not a member of the branch** — "teach
 * here" (M15, opened to every teacher at Y9, D-Y09). There is no `Membership`
 * at this branch to resolve a `TenantContext` from, so this writes the
 * `ChangeRequest` directly with an explicit `centerId`, the same "no ctx, no
 * ScopedDb" shape `lib/db/reservations.ts`'s `reserveOrEnroll` uses for a
 * person's first connection to a centre. It goes through the same
 * `ChangeRequest`/`/approvals` machinery as a member's request — never a
 * parallel workflow; approving it creates the class or session **and** adds
 * the requester as this branch's teacher, in one transaction.
 *
 * Y9: anyone with an account may ask any branch — the M15 "only a teacher with
 * zero centres" refusal is gone. What still applies: the branch must take
 * requests from non-members (`CenterSettings.openToTeacherRequests`) and must
 * not have blocked this account (`requestRefusal`), and D-18's limits — one
 * PENDING request per (requester, branch), 10 a day per account, 30 a day per
 * client IP. A member of the branch is refused here: their requests go through
 * their own forms, under their trusted switch. The directory and the members'
 * request forms post both kinds (`kind`): a class or a one-time session.
 */
export async function requestToTeachAction(
  _state: TeacherActionState,
  formData: FormData,
): Promise<TeacherActionState> {
  const user = await getCurrentUser();
  if (!user) return { error: "forbidden" };

  const entries = Object.fromEntries(formData);
  const kind = requestKindSchema.safeParse(entries);
  if (!kind.success) return { error: "notFound" };
  const parsed =
    kind.data.kind === "session" ? sessionRequestSchema.safeParse(entries) : classRequestSchema.safeParse(entries);
  if (!parsed.success) return { fieldErrors: fieldErrorsFrom(parsed.error) };
  const { locale, centerId } = parsed.data;

  // Y9: who may ask this branch — the one rule (lib/db/teacher-requests.ts).
  // A member is refused here (their own forms carry the trusted switch).
  const standing = await teacherRequestStanding(prisma, centerId, user.id);
  if (standing?.member) return { error: "forbidden" };
  const refusal = requestRefusal(standing);
  if (refusal) return { error: refusal };

  const allowed = await checkRateLimits([
    { name: "teachRequestPerUser", key: user.id },
    { name: "teachRequestPerIp", key: await clientIp() },
  ]);
  if (!allowed) return { error: "rateLimited" };

  // The directory offers only active global catalog entries (R8); hold a
  // direct post to the same line — a deactivated or unknown id is "not found".
  // Only the global catalog is checked — this teacher has no relationship with
  // the branch yet, so its picks and limits are not read; the branch decides at
  // approval.
  const refused = await requestCatalogRefusal(prisma, null, parsed.data.details);
  if (refused) return { fieldErrors: refused };

  // AA5 (T53): nothing is asked for in the branch's past, from any form.
  const past = await newRequestPastRefusal(prisma, centerId, parsed.data.details);
  if (past) return { fieldErrors: { ["mode" in parsed.data ? "date" : "startDate"]: past } };
  // AA14 (U2, U3): inside the branch's opening hours, and a room of its own.
  const place = await requestPlaceRefusal(prisma, centerId, parsed.data.details);
  if (place) return placeRefusalState(place);

  let type: "NEW_CLASS" | "NEW_SESSION";
  let payload: Record<string, unknown>;
  if ("mode" in parsed.data) {
    const { mode, details } = parsed.data;
    // A non-member has no class here — only a one-time session can be asked for.
    if (mode !== "oneOff") return { fieldErrors: { classGroupId: "notFound" } };
    type = "NEW_SESSION";
    payload = sessionRequestPayload(await withShownCut(prisma, centerId, details));
  } else {
    type = "NEW_CLASS";
    payload = classRequestPayload(await withShownCut(prisma, centerId, parsed.data.details));
  }
  // AA14 (U4): an offer they never answered no longer holds their one request.
  await expireOffersAt(prisma, centerId, { requestedBy: user.id });

  // SEC-25: one request waiting per (requester, centre) — for the branch, or
  // (AA14, U4) for the teacher to answer what it changed; serialized per pair,
  // so two parallel posts cannot both pass the check. Y9: the rule is
  // re-read inside, so a block or a switch-off that lands meanwhile wins.
  const created = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`teach-request:${centerId}:${user.id}`}, 0))`;
    const now = await teacherRequestStanding(tx, centerId, user.id);
    const nowRefused = now?.member ? "forbidden" : requestRefusal(now);
    if (nowRefused) return nowRefused;
    const pending = await tx.changeRequest.findFirst({
      where: { centerId, requestedBy: user.id, status: { in: ["PENDING", "AWAITING_TEACHER"] } },
      select: { id: true },
    });
    if (pending) return "alreadyRequested";
    await tx.changeRequest.create({
      data: { centerId, type, requestedBy: user.id, payload: payload as never },
    });
    return null;
  });
  if (created) return { error: created };

  revalidatePath(`/${locale}${ROUTES.teacherCenters}`);
  return { status: "created" };
}
