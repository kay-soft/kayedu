import { join } from "node:path";

import { expect, type Page } from "@playwright/test";

/**
 * The student rating pop-up is mandatory (Y1, D-Y01): it has no Skip and no
 * close button, so a test that lands on a student page with sessions awaiting
 * a rating must rate them to get past it. Every helper that used to skip or
 * close the pop-up calls this instead - a 5 for every listed session, then
 * Submit. A no-op when the pop-up does not open (nothing is waiting).
 *
 * Locale-agnostic on purpose: the stars are a radio group per session, so the
 * fifth radio of each group is a 5 in English and in Arabic alike.
 *
 * What it writes (SessionRating rows for a seeded student) is removed again by
 * `e2e/ratings.teardown.ts`, so the seeded "unrated" state survives a run.
 */
export async function rateThroughPopup(page: Page, title: string, submitLabel: string): Promise<number> {
  const popup = page.getByRole("dialog", { name: title });
  await popup.waitFor({ state: "visible", timeout: 3_000 }).catch(() => undefined);
  if (!(await popup.isVisible().catch(() => false))) return 0;
  const groups = popup.getByRole("radiogroup");
  const count = await groups.count();
  for (let index = 0; index < count; index += 1) {
    await groups.nth(index).getByRole("radio").nth(4).click();
  }
  await popup.getByRole("button", { name: submitLabel, exact: true }).click();
  await expect(popup).toBeHidden();
  return count;
}

/** Where `ratings.setup.ts` leaves the run's start, for `ratings.teardown.ts` to read. */
export const RATINGS_RUN_MARK = join(process.cwd(), "e2e", ".results", "ratings-run-start.txt");
