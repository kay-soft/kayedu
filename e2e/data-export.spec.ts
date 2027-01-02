import { isWholeZip } from "../lib/zip-end";
import { readFile } from "node:fs/promises";

import { passwordFor } from "./support/accounts";
import { expect, expectHealthy, test } from "./support/fixtures";
import { selectBranch } from "./support/ui";

/**
 * GO4 (OD-4, D-GO4-4 … D-GO4-6): the Owner's copy of a branch's data. What the
 * file holds is `check:export`'s; this is the screen: who reaches it, the wrong
 * password, the download. Written with GO4; run by GO-FINAL.
 */
const PAGE = "/settings/export";

test("the owner reaches Data export from Settings, and the page fits", async ({ as, path, msg, appLocale }) => {
  const page = await as("owner");
  await selectBranch(page, appLocale); // the seeded owner has two branches
  await page.goto(path("/settings"));
  await page.locator(`a[href="${path(PAGE)}"]`).first().click();
  await expect(page).toHaveURL(new RegExp(`${PAGE}$`));
  await expectHealthy(page, appLocale);
  await expect(page.getByText(msg("DataExport.leftOutItems.exams"))).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
});

test("a manager has no link to it, and the address does not open it", async ({ as, path, msg }) => {
  const page = await as("manager");
  await page.goto(path("/settings"));
  // Settings really opened (its other links are there), so the missing one means something.
  await expect(page.locator(`a[href="${path("/settings/rooms")}"]`).first()).toBeAttached();
  await expect(page.locator(`a[href="${path(PAGE)}"]`)).toHaveCount(0);
  await page.goto(path(PAGE));
  await expect(page.getByRole("button", { name: msg("DataExport.download") })).toHaveCount(0);
});

test("@write a wrong password gives no file; the right one gives a whole one", async ({ as, path, msg, appLocale }) => {
  const page = await as("owner");
  await selectBranch(page, appLocale);
  await page.goto(path(PAGE));
  const password = page.locator("#export-password");
  const download = page.getByRole("button", { name: msg("DataExport.download") });

  await password.fill("not-the-password");
  await download.click();
  await expect(page.getByText(msg("DataExport.errors.wrongPassword")).first()).toBeVisible();

  await password.fill(passwordFor("owner"));
  const [file] = await Promise.all([page.waitForEvent("download"), download.click()]);
  expect(file.suggestedFilename()).toMatch(/\.xlsx$/);
  expect(await isWholeZip(new Blob([await readFile(await file.path())]))).toBe(true);
  await expect(page.getByText(msg("DataExport.done"))).toBeVisible();
  await expect(password).toHaveValue("");
});
