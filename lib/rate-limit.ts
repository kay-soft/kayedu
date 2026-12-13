// Relative import on purpose: `npm run check:security` exercises this module
// outside the Next.js runtime, where the `@/` alias does not resolve.
import { prisma } from "./db/client.ts";
import { LIMIT_KEYS, LIMITS, limitValues, type RateLimitKey } from "./limits.ts";
import { logBestEffort } from "./log.ts";

/**
 * The one rate limiter (SEC-2a — SEC-11, SEC-27, SEC-67; spec §5.1). A
 * **fixed-window counter in Postgres** (`RateLimitBucket`), so a limit holds
 * across every serverless instance and survives a cold start — the M18
 * in-process `Map` gave each Vercel instance its own allowance.
 *
 * One atomic upsert per call: the row for `key` either starts a new window at
 * 1 or adds 1 to the current one, and the call is allowed while the count is
 * within `limit`. Refused calls are counted too (a client hammering a closed
 * window gains nothing). Old windows are pruned opportunistically.
 *
 * Fails **closed**: if the store cannot be reached the call is refused, so an
 * outage never turns into an unthrottled lookup.
 */
export async function checkRateLimit(
  key: string,
  limit: number,
  windowMs: number,
): Promise<boolean> {
  const now = Date.now();
  const windowStart = new Date(now - (now % windowMs));

  try {
    const rows = await prisma.$queryRaw<{ count: number }[]>`
      INSERT INTO "RateLimitBucket" ("key", "windowStart", "count")
      VALUES (${key}, ${windowStart}, 1)
      ON CONFLICT ("key") DO UPDATE SET
        "count" = CASE
          WHEN "RateLimitBucket"."windowStart" = EXCLUDED."windowStart"
            THEN "RateLimitBucket"."count" + 1
          ELSE 1
        END,
        "windowStart" = EXCLUDED."windowStart"
      RETURNING "count"
    `;
    if (Math.random() < 0.01) void pruneRateLimitBuckets();
    return (rows[0]?.count ?? Number.POSITIVE_INFINITY) <= limit;
  } catch (error) {
    // Fails closed (refuses), but never silently.
    logBestEffort("rate-limit check")(error);
    return false;
  }
}

/** Drops windows older than a day — no limit in this app spans more. */
export async function pruneRateLimitBuckets(): Promise<number> {
  const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000);
  try {
    const { count } = await prisma.rateLimitBucket.deleteMany({
      where: { windowStart: { lt: cutoff } },
    });
    return count;
  } catch (error) {
    logBestEffort("rate-limit prune")(error);
    return 0;
  }
}

/**
 * The windowed limits' **defaults**, derived from the registry
 * (`lib/limits.ts`, Z11 — D-Z11). The limiter never reads these: it reads the
 * value in force (`limitValues()`), which a platform admin may have changed on
 * `/admin/limits`. Kept for the gates and the docs, which reason about the
 * shipped numbers and the windows.
 */
export const RATE_LIMITS = Object.fromEntries(
  LIMIT_KEYS.flatMap((key) => {
    const { windowMs } = LIMITS[key];
    return windowMs === null ? [] : [[key, { limit: LIMITS[key].default, windowMs }]];
  }),
) as Record<RateLimitKey, { limit: number; windowMs: number }>;

export type RateLimitName = RateLimitKey;

/**
 * Every key must pass; checked in order, so a refused key stops the rest.
 * The counts come from the registry's values in force — read once per request
 * (D-Z11 item 2), never per check — and the windows from the registry.
 */
export async function checkRateLimits(
  checks: { name: RateLimitName; key: string }[],
): Promise<boolean> {
  const values = await limitValues();
  for (const { name, key } of checks) {
    if (!(await checkRateLimit(`${name}:${key}`, values[name], LIMITS[name].windowMs))) return false;
  }
  return true;
}
