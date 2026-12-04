import type { Locator, Page } from "@playwright/test";

import { raw, t, type AppLocale } from "./i18n";

/**
 * The year-end dialog (Y18, D-Y18) opens on the first page of each sign-in for
 * a student whose account grade's school year has ended — the seed gives
 * `student.downtown` one. Like the rating pop-up (`./ratings.ts`) it cannot be
 * closed, so the student helpers answer it: **Remind me later**, which writes
 * nothing to the database (only a cookie for this sign-in), so the seeded
 * "prompt owed" state survives a run.
 *
 * Every page `as()` opens registers `handleYearEndDialog`: Playwright's
 * locator handler answers the dialog whenever it is in the way of an action,
 * in either locale, and is a no-op when it never opens. A test about the
 * dialog itself removes it first (`stopHandlingYearEndDialog`).
 */

const handled = new WeakMap<Page, Locator>();

/** The dialog by its title, whatever the school year: "The {year} school year has ended." */
export function yearEndDialog(page: Page, locale: AppLocale): Locator {
  const [before, after] = raw(locale, "YearEnd.title").split("{year}");
  const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return page.getByRole("dialog", { name: new RegExp(`${escape(before)}.+${escape(after)}`) });
}

export async function handleYearEndDialog(page: Page, locale: AppLocale): Promise<void> {
  const dialog = yearEndDialog(page, locale);
  handled.set(page, dialog);
  await page.addLocatorHandler(dialog, async (overlay) => {
    await overlay.getByRole("button", { name: t(locale, "YearEnd.later"), exact: true }).click();
    await overlay.waitFor({ state: "hidden" });
  });
}

export async function stopHandlingYearEndDialog(page: Page): Promise<void> {
  const dialog = handled.get(page);
  if (dialog) await page.removeLocatorHandler(dialog);
  handled.delete(page);
}
