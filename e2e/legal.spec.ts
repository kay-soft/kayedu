import { expect, expectHealthy, test } from "./support/fixtures";

/**
 * GO1 (D-GO1-1 … D-GO1-9): the Terms of Use and the Privacy Policy, the box at
 * sign-up. Written with GO1; run by GO-FINAL. UP1 deleted guardian consent and
 * the question about 15.
 */
for (const kind of ["terms", "privacy"] as const) {
  test(`/${kind} opens signed out, says it is a draft, and its contents list reaches every section`, async ({ page, path, msg, appLocale, problems }) => {
    void problems;
    await page.goto(path(`/${kind}`));
    await expectHealthy(page, appLocale);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(msg(`LegalPages.${kind}.title`));
    await expect(page.getByText(msg("LegalPages.draftBody"))).toBeVisible();
    await expect(page.getByText(msg("LegalPages.toBeCompleted"), { exact: true }).first()).toBeVisible();
    const targets = await page.locator('nav a[href^="#"]').evaluateAll((links) => links.map((link) => link.getAttribute("href")!.slice(1)));
    expect(targets.length).toBeGreaterThan(5);
    for (const id of targets) await expect(page.locator(`[id="${id}"]`)).toHaveCount(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  });
}

test("Contact us and both pages are linked from Explore, What is KayEdu?, sign-in and sign-up", async ({ page, path, problems }) => {
  void problems;
  for (const route of ["/explore", "/kayedu", "/login", "/register"]) {
    await page.goto(path(route));
    for (const kind of ["/terms", "/privacy", ...(route === "/explore" || route === "/kayedu" ? ["/contact"] : [])]) await expect(page.locator(`a[href="${path(kind)}"]`).first(), `${route} → ${kind}`).toBeVisible();
  }
});

test("sign-up: the box starts empty and is required; nobody is asked about 15", async ({ page, path, msg, appLocale, problems }) => {
  void problems;
  await page.goto(path("/register"));
  await expectHealthy(page, appLocale);
  await expect(page.getByRole("checkbox", { name: new RegExp(msg("Legal.terms")) })).not.toBeChecked();
  for (const intent of ["TEACHER", "PARENT", "STUDENT"]) {
    await page.locator("label").filter({ has: page.locator(`input[name="signupIntent"][value="${intent}"]`) }).click();
    await expect(page.locator('input[name="under15"]')).toHaveCount(0);
  }
  await page.getByRole("button", { name: msg("Auth.register.submit"), exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/${appLocale}/register`));
});
