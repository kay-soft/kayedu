"use server";

import { revalidatePath } from "next/cache";

import { clientIp } from "@/lib/auth/request-ip";
import { getCurrentUser } from "@/lib/auth/session";
import { prisma } from "@/lib/db/client";
import { classStudyTarget } from "@/lib/db/account-study";
import { discoverCenter } from "@/lib/db/discover";
import { reserveOrEnroll } from "@/lib/db/reservations";
import { formatDate } from "@/lib/format";
import { checkRateLimits } from "@/lib/rate-limit";
import { ROUTES } from "@/lib/routes";
import { joinNumber } from "@/lib/student-number";
import { joinStudy } from "@/lib/student-study";
import { fieldErrorsFrom } from "@/lib/validation/form";
import {
  reserveClassSchema,
  type StudentActionState,
} from "@/lib/validation/student";
import { runInTransaction } from "@/lib/db/session-lifecycle";

const FORBIDDEN: StudentActionState = { error: "forbidden" };

/**
 * The Discover action (spec §5 "Reservations / enrollment", docs/04 §10).
 * Never trusts the client-sent `centerId` on its own — `reserveOrEnroll`
 * re-derives the class from the database via `scopedWhere(centerId, { id })`,
 * so a mismatched pair simply resolves to "not found" rather than acting on
 * the wrong center's row (the same discipline `lib/db/tenant-scope.ts`
 * enforces everywhere else, applied to a write that has no single "active
 * center" to fall back on).
 */
export async function reserveClassAction(
  _state: StudentActionState,
  formData: FormData,
): Promise<StudentActionState> {
  const user = await getCurrentUser();
  if (!user) return FORBIDDEN;

  const parsed = reserveClassSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) {
    return { error: Object.values(fieldErrorsFrom(parsed.error))[0] ?? "notFound" };
  }
  const { locale, centerId, classGroupId, studyOk, numberOk } = parsed.data;

  // D-18 (SEC-26): per account and per client IP, in the shared store; the
  // per-account caps on what is held live in `reserveOrEnroll` itself.
  const allowed = await checkRateLimits([
    { name: "selfServicePerUser", key: user.id },
    { name: "selfServicePerIp", key: await clientIp() },
  ]);
  if (!allowed) return { error: "rateLimited" };

  // BUG4 (D-BUG4-10): a branch Discover does not show them answers like one that
  // does not exist — before any question that would say what is there.
  if (!(await discoverCenter(prisma, centerId, user.id))) return { error: "notFound" };

  // BUG3 (note 12): another grade or system than theirs — asked here too, for a
  // page left open or a direct call. It warns; "Continue anyway" goes on.
  // ADD7 (D-ADD7-15): and, for a teacher's private student, that their own number goes
  // to the branch with it. Both are asked at once, so one confirmation answers both.
  if (!studyOk || !numberOk) {
    const target = await classStudyTarget(prisma, centerId, classGroupId);
    const study = target && !studyOk ? await joinStudy(centerId, target, "class") : [];
    const number = target && !numberOk ? await joinNumber(centerId, target.teacherUserId) : undefined;
    if (study.length > 0) return { error: "studyMismatch", study, number };
    if (number) return { error: "numberAsk", number };
  }

  const result = await runInTransaction(prisma, (tx) =>
    reserveOrEnroll(tx, { centerId, classGroupId, studentUserId: user.id, numberOk }),
  );

  if (!result.ok) {
    // A rejected student cannot re-request the same class for 7 days (M15) —
    // the UI must say so explicitly, not just refuse silently.
    if (result.error === "coolingOff") {
      return { error: result.error, errorDate: formatDate(result.cooldownUntil, locale) };
    }
    // F6: a future session is full of single-session bookings — say which day.
    if (result.error === "sessionFull") {
      return { error: result.error, errorDate: formatDate(result.date, locale) };
    }
    return { error: result.error };
  }

  revalidatePath(`/${locale}${ROUTES.studentDiscover}`);
  revalidatePath(`/${locale}${ROUTES.studentReservations}`);
  revalidatePath(`/${locale}${ROUTES.studentSchedule}`);
  revalidatePath(`/${locale}${ROUTES.studentClasses}`, "layout");

  return { status: result.kind === "enrolled" ? "enrolled" : "pending" };
}
