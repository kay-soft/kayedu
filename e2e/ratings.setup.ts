import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

import { test as setup } from "@playwright/test";

import { RATINGS_RUN_MARK } from "./support/ratings";

/**
 * Marks the start of the run (Y1, D-Y01). The student rating pop-up is
 * mandatory, so the suite rates through it; `ratings.teardown.ts` deletes the
 * SessionRating rows written after this instant, which keeps the seeded
 * "unrated" state for the next run.
 */
setup("mark the start of the run for the rating clean-up", async () => {
  mkdirSync(dirname(RATINGS_RUN_MARK), { recursive: true });
  writeFileSync(RATINGS_RUN_MARK, new Date().toISOString());
});
