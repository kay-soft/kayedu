import { z } from "zod";

/**
 * Teacher-ratings schemas (M17). Every Server Action under
 * `app/[locale]/(student)/actions.ts` parses its input through one of these
 * before touching the database (docs/02 §7). No `centerId` and no `locale`
 * here — a rating write is identity-scoped by the caller's own
 * `studentUserId`, re-derived server-side, never a client-sent one
 * (`lib/db/ratings.ts`'s `submitSessionRating` re-checks attendance itself),
 * and neither action redirects, so there is no locale-prefixed path to build.
 */

const recordId = z.string().trim().min(1, "notFound").max(64, "notFound");

export const submitSessionRatingSchema = z.object({
  sessionId: recordId,
  score: z.coerce.number().int().min(1, "invalidScore").max(5, "invalidScore"),
});

/**
 * The mandatory pop-up (Y1, D-Y01) posts every listed session's score at once:
 * `ratings` is a JSON array of `{ sessionId, score }`. Each entry is checked
 * with `submitSessionRatingSchema`; the server re-derives attendance per entry.
 * There is no skip schema any more - nothing writes a skip.
 */
export const submitSessionRatingsSchema = z.object({
  ratings: z
    .string()
    .max(20_000, "notFound")
    .transform((value, ctx) => {
      try {
        return JSON.parse(value) as unknown;
      } catch {
        ctx.addIssue({ code: "custom", message: "notFound" });
        return z.NEVER;
      }
    })
    .pipe(z.array(submitSessionRatingSchema).min(1, "notFound").max(100, "notFound")),
});

export type RatingActionState = {
  error?: string;
  status?: "rated";
};

export const IDLE_RATING_STATE: RatingActionState = {};
