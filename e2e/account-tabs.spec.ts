import type { Page } from "@playwright/test";

import { expect, expectHealthy, test } from "./support/fixtures";
import { t, type AppLocale } from "./support/i18n";
import { openDialog } from "./support/ui";

/**
 * BUG9: Account in tabs (note 44) and Add to home screen (note 43). Nothing here
 * is saved: what is typed is dropped on purpose. Who has which tab, for every kind
 * of person, is `check:permissions`; this is what only a browser can show.
 */

const isPhone = (page: Page) => (page.viewportSize()?.width ?? 1280) < 640;

/** A pill from 640px, the menu below it. `tab` is the tab's name as this person reads it (UP1: `joinPremium` until they have it). */
async function openTab(page: Page, locale: AppLocale, tab: string) {
  const label = t(locale, "Account.tabs.label");
  if (isPhone(page)) {
    // By role: the row of pills carries the same label, hidden here.
    await page.getByRole("combobox", { name: label }).click();
    await page.getByRole("option", { name: t(locale, `Account.tabs.${tab}`), exact: true }).click();
  } else await page.getByRole("navigation", { name: label }).getByRole("link", { name: t(locale, `Account.tabs.${tab}`), exact: true }).click();
}

test("an old link to a section opens its tab, and the address keeps the tab", async ({ as, appLocale }) => {
  const page = await as("studentDowntown");
  for (const [anchor, tab] of [["premium", "premium"], ["security", "security"], ["study-details", "study"]]) {
    await page.goto(`/${appLocale}/account#${anchor}`);
    await expect(page).toHaveURL(new RegExp(`/${appLocale}/account\\?tab=${tab}#${anchor}$`));
    await expect(page.locator(`#${anchor}`)).toBeVisible();
    await expectHealthy(page, appLocale);
    // Another page between two links: the same address with another anchor would load nothing.
    await page.goto(`/${appLocale}/notifications`);
  }
});

test("a tab that is not theirs goes to Profile, and the row never offers it", async ({ as, appLocale, msg }) => {
  const page = await as("studentDowntown");
  for (const tab of ["teacher", "signature", "nothing"]) {
    await page.goto(`/${appLocale}/account?tab=${tab}`);
    await expect(page).toHaveURL(new RegExp(`/${appLocale}/account$`));
  }
  await expect(page.getByRole("link", { name: msg("Account.tabs.teacher"), exact: true })).toHaveCount(0);
  await expectHealthy(page, appLocale);
});

test("tabs open one after the other, and Back walks them", async ({ as, appLocale }) => {
  const page = await as("studentDowntown");
  await page.goto(`/${appLocale}/account`);
  await openTab(page, appLocale, "family");
  await expect(page).toHaveURL(/\?tab=family$/);
  await expect(page.locator("#family")).toBeVisible();
  await openTab(page, appLocale, "app");
  await expect(page).toHaveURL(/\?tab=app$/);
  await expect(page.locator("#family")).toHaveCount(0);
  await page.goBack();
  await expect(page.locator("#family")).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`/${appLocale}/account$`));
  await expectHealthy(page, appLocale);
});

test("something typed is asked about before a tab, and before Back", async ({ as, appLocale, msg }) => {
  const page = await as("studentDowntown");
  await page.goto(`/${appLocale}/account?tab=security`);
  await openTab(page, appLocale, "profile");
  await expect(page).toHaveURL(new RegExp(`/${appLocale}/account$`));
  const name = page.locator('input[name="firstName"]');
  const before = await name.inputValue();
  await name.fill(`${before}x`);

  const stay = () => openDialog(page).getByRole("button", { name: msg("Account.tabs.stay"), exact: true });
  await openTab(page, appLocale, "joinPremium");
  await stay().click();
  await expect(name).toHaveValue(`${before}x`);

  await page.goBack();
  await expect(openDialog(page)).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`/${appLocale}/account$`));
  await stay().click();
  await expect(name).toHaveValue(`${before}x`);

  await page.goBack();
  await openDialog(page).getByRole("button", { name: msg("Account.tabs.leaveAnyway"), exact: true }).click();
  await expect(page.locator("#security")).toBeVisible();
  await expect(page).toHaveURL(/\?tab=security$/);

  // It was dropped, and never saved.
  await openTab(page, appLocale, "profile");
  await expect(name).toHaveValue(before);
});

test("Add to home screen: the card is there, and a guest's browser can read the manifest and its icons", async ({ as, request, appLocale, msg }) => {
  const page = await as("teacherDowntown");
  await page.goto(`/${appLocale}/account?tab=app`);
  await expect(page.locator("#home-screen").getByText(msg("Account.homeScreen.title"), { exact: true }).first()).toBeVisible();
  await expectHealthy(page, appLocale);

  await expect(page.locator('link[rel="manifest"]')).toHaveAttribute("href", `/${appLocale}/manifest.webmanifest`);
  const answer = await request.get(`/${appLocale}/manifest.webmanifest`, { maxRedirects: 0 });
  expect(answer.status()).toBe(200);
  const manifest = (await answer.json()) as { name: string; lang: string; start_url: string; icons: { src: string }[] };
  expect([manifest.name, manifest.lang, manifest.start_url]).toEqual([msg("Shell.productName"), appLocale, "/"]);
  for (const { src } of manifest.icons) expect((await request.get(src, { maxRedirects: 0 })).status()).toBe(200);
});
