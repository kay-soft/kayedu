import { existsSync, readFileSync, rmSync } from "node:fs";

import { PrismaClient } from "@prisma/client";
import { test as teardown } from "@playwright/test";

import { assertSafeToWrite } from "../scripts/lib/env";
import { ACCOUNTS } from "./support/accounts";
import { RATINGS_RUN_MARK } from "./support/ratings";

/**
 * Deletes the SessionRating rows this run created (Y1, D-Y01): the suite rates
 * through the mandatory pop-up as the seeded students, and the seeded
 * "unrated" sessions must still be unrated afterwards. Only ratings written
 * after the run's start (`ratings.setup.ts`) by an account the suite signs in
 * as - a rating the seed wrote, or any other student's, is never touched.
 * Staging or a local database only (`assertSafeToWrite`).
 */
teardown("remove the ratings this run wrote", async () => {
  assertSafeToWrite("e2e: remove the ratings written through the rating pop-up");
  if (!existsSync(RATINGS_RUN_MARK)) return;
  // A minute of slack for the gap between this machine's clock and the database's.
  const since = new Date(new Date(readFileSync(RATINGS_RUN_MARK, "utf8").trim()).getTime() - 60_000);
  const db = new PrismaClient();
  try {
    const emails = Object.values(ACCOUNTS).map((account) => account.email.toLowerCase());
    const removed = await db.sessionRating.deleteMany({
      where: { createdAt: { gte: since }, studentUser: { email: { in: emails } } },
    });
    console.log(`Removed ${removed.count} rating(s) written through the pop-up during this run.`);
  } finally {
    await db.$disconnect();
  }
  rmSync(RATINGS_RUN_MARK, { force: true });
});
