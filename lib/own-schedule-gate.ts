import { getLocale } from "next-intl/server";

import { getCurrentUser } from "@/lib/auth/session";
import { prisma } from "@/lib/db/client";
import { ownScheduleOverlaps, type OwnScheduleWindow } from "@/lib/db/own-schedule";
import { addDays, dayMarker, DEFAULT_TIMEZONE, todayInTimezone } from "@/lib/scheduling";
import { OWN_OVERLAP_ERROR, ownOverlapConfirmed, type OwnOverlapState } from "@/lib/validation/own-schedule";

/**
 * AA10 (T32, D-AA10-4): the own-schedule warning for a teacher's **request**
 * to a branch (a one-time session, or a class) — the same read as a
 * workspace write (`lib/db/own-schedule.ts`), over every branch the teacher
 * teaches at and every workspace they own, the requested branch included (it
 * is the teacher's own data there too). Unless "Continue anyway" was posted,
 * an overlap answers before anything is filed. A class asked for without a
 * period yet is checked over the next 90 days.
 */

/** How far ahead a class request with no period is checked. */
export const OWN_REQUEST_HORIZON_DAYS = 90;

type OwnRequest =
  | { kind: "session"; date: string; startTime: string; endTime: string }
  | { kind: "class"; slots: readonly { dayOfWeek: number; startTime: string; endTime: string }[]; startDate: string | null; endDate: string | null };

export async function ownRequestOverlapStop(formData: FormData, request: OwnRequest): Promise<(OwnOverlapState & { error: string }) | null> {
  if (ownOverlapConfirmed(formData)) return null;
  const user = await getCurrentUser();
  if (!user) return null;
  const found = await ownRequestOverlaps(user.id, request);
  return found ? { error: OWN_OVERLAP_ERROR, ...found } : null;
}

/** The read itself: what the submit stops on, and (BUG2) what the form shows while it is filled in. */
export async function ownRequestOverlaps(teacherUserId: string, request: OwnRequest): Promise<OwnOverlapState | null> {
  const today = todayInTimezone(DEFAULT_TIMEZONE);
  let windows: OwnScheduleWindow[];
  if (request.kind === "session") {
    windows = [{ kind: "dated", date: dayMarker(request.date), startTime: request.startTime, endTime: request.endTime }];
  } else {
    const start = request.startDate ? dayMarker(request.startDate) : today;
    const from = start > today ? start : today;
    const to = request.endDate ? dayMarker(request.endDate) : addDays(today, OWN_REQUEST_HORIZON_DAYS);
    windows = request.slots.map((slot) => ({ kind: "weekly", ...slot, from, to }));
  }
  const result = await ownScheduleOverlaps(prisma, { teacherUserId, windows, locale: await getLocale() });
  return result.total > 0 ? { ownOverlaps: result.overlaps, ownOverlapTotal: result.total } : null;
}
