import { expect, expectHealthy, test } from "./support/fixtures";
import { expectToast } from "./support/ui";

/**
 * UP1: what only a browser can show of it. That every button answers is
 * `check:design`; that an answer survives its row is `check:account`. Nothing
 * here changes a seeded record: a name is saved as it was.
 */

test("\"Saved\" is seen where the person is: a toast above whatever stands at the foot of the page", async ({ as, appLocale, msg }) => {
  const page = await as("studentDowntown");
  await page.goto(`/${appLocale}/account`);
  const save = page.getByRole("button", { name: msg("Account.profile.save"), exact: true });
  await save.click();
  await expectToast(page, msg("Account.profile.saved"));
  const toast = await page.locator("[data-toast-viewport]").getByText(msg("Account.profile.saved"), { exact: true }).first().boundingBox();
  const screen = page.viewportSize();
  if (!toast || !screen) throw new Error("no toast on the page");
  expect(toast.y, "inside what can be seen").toBeGreaterThanOrEqual(0);
  expect(toast.y + toast.height).toBeLessThanOrEqual(screen.height);
  for (const bar of await page.locator("[data-bottom-bar]").filter({ visible: true }).all()) {
    const box = await bar.boundingBox();
    if (box && box.y > screen.height - 200) expect(toast.y + toast.height, "above the bar").toBeLessThanOrEqual(box.y + 1);
  }
  await expectHealthy(page, appLocale);
});

test("after a refusal the first wrong field has the focus, in the middle of the screen", async ({ as, appLocale, msg }) => {
  const page = await as("studentDowntown");
  await page.goto(`/${appLocale}/account`);
  const name = page.locator('input[name="firstName"]');
  await name.fill("");
  await page.getByRole("button", { name: msg("Account.profile.save"), exact: true }).click();
  await expect(name).toBeFocused();
  await expect(name).toBeInViewport();
});

test("the full-screen button is the staff's and the teachers', never a student's", async ({ as, appLocale, msg }) => {
  const button = { name: msg("Shell.fullscreen.enter"), exact: true };
  const student = await as("studentDowntown");
  await student.goto(`/${appLocale}/student/schedule`);
  await expect(student.getByRole("banner")).toBeVisible();
  await expect(student.getByRole("button", button)).toHaveCount(0);

  const teacher = await as("teacherDowntown");
  await teacher.goto(`/${appLocale}/teacher/dashboard`);
  await expect(teacher.getByRole("banner")).toBeVisible();
  // Hidden on a phone, as before.
  await expect(teacher.getByRole("button", { ...button, includeHidden: true })).toHaveCount(1);
});

test("a student's schedule opens the sessions before the past 7 days, a month at a time", async ({ as, appLocale, msg }) => {
  const page = await as("studentDowntown");
  await page.goto(`/${appLocale}/student/schedule`);
  await page.getByRole("link", { name: msg("EarlierSessions.title"), exact: true }).click();
  await expect(page).toHaveURL(/[?&]earlier=\d{4}-\d{2}/);
  await expect(page.locator("[data-earlier]")).toBeVisible();
  await expectHealthy(page, appLocale);
  await page.getByRole("link", { name: msg("EarlierSessions.close"), exact: true }).click();
  await expect(page.locator("[data-earlier]")).toHaveCount(0);
});
