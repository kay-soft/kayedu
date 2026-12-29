"use server";

import { revalidatePath } from "next/cache";

import { clientIp } from "@/lib/auth/request-ip";
import { getCurrentUser } from "@/lib/auth/session";
import { prisma } from "@/lib/db/client";
import { sessionStudyTarget } from "@/lib/db/account-study";
import { discoverCenter } from "@/lib/db/discover";
import { cancelBookingByStudent, requestBooking } from "@/lib/db/session-bookings";
import { runInTransaction } from "@/lib/db/session-lifecycle";
import { checkRateLimits } from "@/lib/rate-limit";
import { ROUTES } from "@/lib/routes";
import { joinStudy } from "@/lib/student-study";
import {
  bookSessionSchema,
  cancelBookingSchema,
  type StudentActionState,
} from "@/lib/validation/student";

const FORBIDDEN: StudentActionState = { error: "forbidden" };

function revalidateStudent(locale: string): void {
  revalidatePath(`/${locale}${ROUTES.studentReservations}`);
  revalidatePath(`/${locale}${ROUTES.studentDiscover}`, "layout");
  revalidatePath(`/${locale}${ROUTES.studentSchedule}`);
  // Y17: a booking is part of the clash check My classes' pages and Discover read.
  revalidatePath(`/${locale}${ROUTES.studentClasses}`, "layout");
}

/**
 * "Attend this session only" (F6, spec §4.3). Like the Discover reserve
 * action, the client-sent `centerId` is never trusted on its own:
 * `requestBooking` re-derives the session inside that branch, so a mismatched
 * pair is "not found". The D-18 self-service rate limit applies (per account
 * and per IP, the same buckets as reserving); the 10-open-bookings cap lives
 * in the data layer.
 */
export async function bookSessionAction(
  _state: StudentActionState,
  formData: FormData,
): Promise<StudentActionState> {
  const user = await getCurrentUser();
  if (!user) return FORBIDDEN;

  const parsed = bookSessionSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: "notFound" };
  const { locale, centerId, sessionId, studyOk } = parsed.data;

  const allowed = await checkRateLimits([
    { name: "selfServicePerUser", key: user.id },
    { name: "selfServicePerIp", key: await clientIp() },
  ]);
  if (!allowed) return { error: "rateLimited" };

  // BUG4 (D-BUG4-10): as in `reserveClassAction` — a branch Discover does not
  // show them answers like one that does not exist.
  if (!(await discoverCenter(prisma, centerId, user.id))) return { error: "notFound" };

  // BUG3 (note 12): the same question as joining a class; it never blocks.
  if (!studyOk) {
    const target = await sessionStudyTarget(prisma, centerId, sessionId);
    const study = target ? await joinStudy(centerId, target, "session") : [];
    if (study.length > 0) return { error: "studyMismatch", study };
  }

  const result = await runInTransaction(prisma, (tx) =>
    requestBooking(tx, { centerId, sessionId, studentUserId: user.id }),
  );
  if (!result.ok) return { error: result.error };

  revalidateStudent(locale);
  return { status: result.kind === "confirmed" ? "booked" : "bookingPending" };
}

/** A student cancelling their own PENDING or CONFIRMED booking, until the session starts. */
export async function cancelBookingAction(
  _state: StudentActionState,
  formData: FormData,
): Promise<StudentActionState> {
  const user = await getCurrentUser();
  if (!user) return FORBIDDEN;

  const parsed = cancelBookingSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: "notFound" };
  const { locale, centerId, bookingId } = parsed.data;

  const result = await cancelBookingByStudent(prisma, centerId, bookingId, user.id);
  if (!result.ok) return { error: result.error };

  revalidateStudent(locale);
  return { status: "cancelled" };
}
