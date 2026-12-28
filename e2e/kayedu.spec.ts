import { expect, expectHealthy, test } from "./support/fixtures";

/**
 * What is KayEdu? (Z14, D-Z14) — read-only, signed out, in every project
 * (EN and AR, 1280 and 375): `/kayedu` renders its hero and the four audience
 * bands and the plans with no error and no raw message key, its calls to action lead to
 * sign-up and Explore, an FAQ answer opens, and the page is linked from
 * sign-in, sign-up and Explore. Writes nothing.
 */
test("What is KayEdu? renders signed out and is linked from sign-in, sign-up and Explore", async ({
  page,
  path,
  msg,
  appLocale,
  problems,
}) => {
  void problems; // watches this page's console for the whole test
  const kayedu = path("/kayedu");

  await page.goto(kayedu);
  await expectHealthy(page, appLocale);
  await expect(page.getByRole("heading", { level: 1, name: msg("Landing.hero.title") })).toBeVisible();
  for (const band of ["centres", "teachers", "students", "parents"]) {
    await expect(page.getByRole("heading", { level: 2, name: msg(`Landing.${band}.title`) })).toBeVisible();
  }

  // BUG6 (note 39): the Plans section, and a package's button opens the form with it chosen.
  await expect(page.getByRole("heading", { level: 2, name: msg("Landing.plans.title") })).toBeVisible();
  await expect(page.locator("#plans [data-plan]")).toHaveCount(5);
  await expect(page.locator('#plans [data-plan="center-6"] a')).toHaveAttribute("href", path("/contact?plan=center-6"));

  // The hero's two calls to action (each appears again lower down: the first is the hero's).
  await expect(page.getByRole("link", { name: msg("Landing.hero.register") }).first()).toHaveAttribute("href", path("/register"));
  await expect(page.getByRole("link", { name: msg("Landing.hero.explore") }).first()).toHaveAttribute("href", path("/explore"));

  // An FAQ answer opens (native <details>).
  const answer = page.getByText(msg("Landing.faq.items.online.a"));
  await expect(answer).toBeHidden();
  await page.getByText(msg("Landing.faq.items.online.q")).click();
  await expect(answer).toBeVisible();

  // Linked from sign-in, sign-up and Explore (the header at every width).
  for (const route of ["/login", "/register", "/explore"]) {
    await page.goto(path(route));
    await expect(page.locator(`a[href="${kayedu}"]`).first()).toBeVisible();
  }
});
