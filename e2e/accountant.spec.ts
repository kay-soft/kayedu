import { expect, expectHealthy, test } from "./support/fixtures";
import { t } from "./support/i18n";
import { isoDayFromToday } from "./support/ui";

/**
 * Journey 5 — the accountant (SYS Part A): the baseline grant is analytics +
 * expenses and nothing else (spec §3). Settlements, refunds and the session
 * screens are refused by URL, not merely missing from the nav.
 */

test("analytics and expenses open; every other money or operations page refuses", async ({ as, appLocale }) => {
  const page = await as("accountant");
  for (const route of ["/analytics", "/expenses"]) {
    await page.goto(`/${appLocale}${route}`);
    await expect(page).toHaveURL(new RegExp(`/${appLocale}${route}$`));
    await expectHealthy(page, appLocale);
  }
  // BUG1: money by payment method is for whoever sees profit (center.profit.view), and the accountant's baseline has not got it.
  // Over the last two weeks, where there is money: what was collected shows, the methods do not. A manager sees them: manager.spec.ts.
  await page.goto(`/${appLocale}/analytics?range=range&from=${isoDayFromToday(-14)}&to=${isoDayFromToday(0)}`);
  await expect(page.getByText(t(appLocale, "Analytics.revenue.collected"), { exact: true }).first()).toBeVisible();
  await expect(page.locator("[data-money-by-method]")).toHaveCount(0);
  for (const route of ["/settlements", "/refunds", "/sessions", "/reception", "/students", "/settings", "/audit"]) {
    await page.goto(`/${appLocale}${route}`);
    await expect(page, `${route} is not in the accountant's baseline`).not.toHaveURL(new RegExp(`/${appLocale}${route}$`));
  }
});
