import type { Prisma, PrismaClient } from "@prisma/client";

/**
 * **A released number starts clean (GO2, D-GO2).** After KayEdu takes a number
 * off an account ("Release this number", `lib/db/admin-users.ts`), whatever was
 * written before the release belongs to its **old** owner. So a number on a
 * branch's or a teacher's record — a student's or teacher's phone, a parent's —
 * counts only when it was written there **after** the last release of that
 * number. The database remembers when each was written (the triggers
 * `kayedu_membership_phone_written` and `kayedu_profile_phone_written`; saving
 * the same number again changes nothing), and a record from before GO2 has no
 * date, which counts as before.
 *
 * Every rule that matches a number on a record asks here. A number that was
 * never released has no limit.
 */

type Db = PrismaClient | Prisma.TransactionClient;

/**
 * One writer at a time per number: confirming it, taking it from an account and
 * releasing it all wait here, so two accounts confirming one number at once
 * cannot both get it. Held until the transaction ends.
 */
export async function lockPhone(tx: Prisma.TransactionClient, phone: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`phone:${phone}`}, 0))`;
}

/** When this number was last released, or null when it never was. */
export async function lastReleaseOf(db: Db, phone: string): Promise<Date | null> {
  const release = await db.phoneRelease.findFirst({
    where: { phone },
    orderBy: { releasedAt: "desc" },
    select: { releasedAt: true },
  });
  return release?.releasedAt ?? null;
}

/** The test on a record's "written at" column: after the release, or no test at all. */
export function writtenSince(releasedAt: Date | null): { gt: Date } | undefined {
  return releasedAt ? { gt: releasedAt } : undefined;
}

/**
 * The numbers a record still speaks for: each kept only when it was written
 * after its last release.
 */
export async function numbersStillGood(
  db: Db,
  numbers: readonly { phone: string; writtenAt: Date | null }[],
): Promise<string[]> {
  if (numbers.length === 0) return [];
  const releases = await db.phoneRelease.groupBy({
    by: ["phone"],
    where: { phone: { in: numbers.map((number) => number.phone) } },
    _max: { releasedAt: true },
  });
  const releasedAt = new Map(releases.map((row) => [row.phone, row._max.releasedAt]));
  const good = numbers.filter(({ phone, writtenAt }) => {
    const released = releasedAt.get(phone);
    return !released || (writtenAt !== null && writtenAt > released);
  });
  return [...new Set(good.map((number) => number.phone))];
}
