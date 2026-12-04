"use server";

import { getCurrentUser } from "@/lib/auth/session";
import { prisma } from "@/lib/db/client";
import { submitSessionRating } from "@/lib/db/ratings";
import { submitSessionRatingsSchema, type RatingActionState } from "@/lib/validation/ratings";

const FORBIDDEN: RatingActionState = { error: "forbidden" };

/**
 * The mandatory rating pop-up's write path (M17, mandatory since Y1 - D-Y01,
 * spec section 5 "Teacher ratings"). Identity-scoped off the signed-in `User`
 * alone - a rating has no single "active center" to resolve a `TenantContext`
 * from (the pop-up can list sessions attended at any centre this student has
 * ever touched), the same reasoning `app/[locale]/(student)/student/discover/
 * actions.ts` already documents for `reserveClassAction`.
 *
 * One call writes every score the pop-up collected. Each entry goes through
 * `submitSessionRating`, which re-checks attendance and the 7-day window
 * itself (SEC-59); an entry that is already rated (two tabs, a retry) or no
 * longer ratable is simply not written - the pop-up has nothing left to ask
 * for it. There is no skip action: nothing writes a `SessionRatingSkip`.
 */
export async function submitSessionRatingsAction(
  _state: RatingActionState,
  formData: FormData,
): Promise<RatingActionState> {
  const user = await getCurrentUser();
  if (!user) return FORBIDDEN;

  const parsed = submitSessionRatingsSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "notFound" };
  }

  const seen = new Set<string>();
  for (const rating of parsed.data.ratings) {
    if (seen.has(rating.sessionId)) continue;
    seen.add(rating.sessionId);
    await submitSessionRating(prisma, {
      studentUserId: user.id,
      sessionId: rating.sessionId,
      score: rating.score,
    });
  }

  return { status: "rated" };
}
