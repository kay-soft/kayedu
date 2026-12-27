"use server";

import { assistantActionScope, scopeBranches } from "@/lib/auth/assistant-context";
import { getCurrentUser } from "@/lib/auth/session";
import { prisma } from "@/lib/db/client";
import { roomAvailability, type RoomAvailability } from "@/lib/db/room-availability";
import { requestRefusal, teacherRequestStanding } from "@/lib/db/teacher-requests";
import { ownRequestOverlaps } from "@/lib/own-schedule-gate";
import { checkRateLimits } from "@/lib/rate-limit";
import { isValidTimeRange, weeklySlotsError } from "@/lib/scheduling";
import type { OwnOverlapState } from "@/lib/validation/own-schedule";
import { roomAvailabilitySchema } from "@/lib/validation/teacher";

/**
 * `limited`: the hour's checks are spent — the rooms and hours, without what is free.
 * `own` (BUG2, note 4): the teacher's **own** sessions at these times, so the
 * warning follows the day and time as they change. Only for the signed-in
 * teacher themself — an assistant never sees the teacher's other places.
 */
export type RoomAvailabilityAnswer = RoomAvailability & { limited: boolean; own: OwnOverlapState | null };

/**
 * Which of a branch's rooms are free, its opening hours and how long the
 * teacher has to confirm a change — read as they fill in a request (AA14, U3).
 * Answered only where this request could be sent, like `requestTermsAction`:
 * the signed-in teacher passes `requestRefusal` at that branch, or — on an
 * assistant's page — the branch is one they may file at for this teacher
 * (`requests.manage`). Anyone else gets null. Free or busy only: nothing about
 * who has the room (`lib/db/room-availability.ts`).
 */
export async function roomAvailabilityAction(input: unknown): Promise<RoomAvailabilityAnswer | null> {
  const user = await getCurrentUser();
  if (!user) return null;
  const parsed = roomAvailabilitySchema.safeParse(input);
  if (!parsed.success) return null;
  const { centerId, teacherId, rooms, request } = parsed.data;

  if (teacherId) {
    const scope = await assistantActionScope(teacherId);
    if (!scope || !scopeBranches(scope, "requests.manage").some((branch) => branch.centerId === centerId)) return null;
  } else if (requestRefusal(await teacherRequestStanding(prisma, centerId, user.id))) {
    return null;
  }
  // Only a read that looks at the rooms' bookings counts: a day (or a last day) is chosen.
  const looks = request !== null && (request.kind === "session" ? request.date !== "" : request.endDate !== "");
  const allowed = !looks || (await checkRateLimits([{ name: "roomAvailabilityPerUser", key: user.id }]));
  const complete =
    looks &&
    allowed &&
    (request.kind === "session"
      ? !request.ownSessionId && isValidTimeRange(request.startTime, request.endTime)
      : weeklySlotsError(request.slots, { required: true }) === null);
  const [availability, own] = await Promise.all([
    roomAvailability(prisma, centerId, request, {
      chosenRoomIds: rooms,
      teacherUserId: teacherId ?? user.id,
      checkTimes: looks && allowed,
    }),
    complete && !teacherId
      ? ownRequestOverlaps(user.id, request.kind === "session" ? request : { ...request, startDate: request.startDate || null, endDate: request.endDate || null })
      : null,
  ]);
  return { ...availability, limited: !allowed, own };
}
