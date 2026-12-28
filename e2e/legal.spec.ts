import { assertSafeToWrite } from "../scripts/lib/env";
import { e2eEmail, nameTag } from "../scripts/lib/e2e-users";

import { expect, expectHealthy, test } from "./support/fixtures";
import { signUp, signUpProjectOnly } from "./support/signup";
import { escapeRegExp, field, firstDetailLink, openDialog } from "./support/ui";

/**
 * GO1 (D-GO1-1 … D-GO1-9): the Terms of Use and the Privacy Policy, the two
 * questions at sign-up, and a guardian's consent — recorded by the branch, or
 * confirmed by a linked parent. Written with GO1; run by GO-FINAL.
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

test("sign-up: the box starts empty and is required; only a student is asked about 15", async ({ page, path, msg, appLocale, problems }) => {
  void problems;
  await page.goto(path("/register"));
  await expectHealthy(page, appLocale);
  await expect(page.getByRole("checkbox", { name: new RegExp(msg("Legal.terms")) })).not.toBeChecked();
  const question = page.getByRole("group", { name: msg("Auth.register.under15.legend") });
  for (const [intent, shown] of [["TEACHER", 0], ["PARENT", 0], ["STUDENT", 1]] as const) {
    await page.locator("label").filter({ has: page.locator(`input[name="signupIntent"][value="${intent}"]`) }).click();
    await expect(question).toHaveCount(shown);
  }
  await question.getByRole("radio", { name: msg("Auth.register.under15.yes"), exact: true }).check();
  await expect(page.getByText(msg("Auth.register.under15.ask"))).toBeVisible();
  await page.getByRole("button", { name: msg("Auth.register.submit"), exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/${appLocale}/register`));
});

test("@write guardian consent: the branch asks, a linked parent confirms, the branch sees it and can remove it", async ({ page, as, appLocale, msg, e2eTag: tag }, testInfo) => {
  signUpProjectOnly(testInfo);
  assertSafeToWrite("e2e: guardian consent");
  const manager = await as("manager");
  await manager.goto(`/${appLocale}/students`);
  await (await firstDetailLink(manager, "/students")).click();
  await expect(manager.getByText(msg("Students.consent.title"), { exact: true }).first()).toBeVisible();
  // The badge: "Received" is also the label of the date under it.
  const state = (key: string) => manager.locator('[data-slot="badge"]').filter({ hasText: new RegExp(`^${escapeRegExp(msg(`Students.consent.state.${key}`))}$`) });
  const needed = manager.getByRole("button", { name: msg("Students.consent.markNeeded"), exact: true });
  const generate = manager.getByRole("button", { name: new RegExp(`^(${msg("Family.branch.generate")}|${msg("Family.branch.regenerate")})$`) });
  test.skip(await generate.isDisabled(), "this student's two parent places are in use");
  if (await needed.count()) await needed.click();
  await expect(state("missing")).toBeVisible();

  // The list's filter finds them.
  const student = manager.url();
  await manager.goto(`/${appLocale}/students?consent=missing`);
  await expect(manager.locator(`a[href="${new URL(student).pathname}"]`).first()).toBeVisible();
  await manager.goto(student);

  await generate.click();
  await openDialog(manager).getByRole("button", { name: new RegExp(`^(${msg("Family.branch.generate")}|${msg("Family.branch.regenerate")})$`) }).click();
  const code = ((await openDialog(manager).locator("bdi.font-mono").first().textContent()) ?? "").trim().replace("-", "");

  await signUp(page, appLocale, { firstName: "Eetoo", lastName: `Guardian ${nameTag(tag)}`, email: e2eEmail(tag, "guardian") }, "PARENT");
  await page.goto(`/${appLocale}/family/join#${code}`);
  await expect(page.getByLabel(field(msg("Family.join.codeLabel")))).toHaveValue(code);
  await page.getByRole("button", { name: msg("Family.join.submit") }).click();
  await expect(page).toHaveURL(new RegExp(`/${appLocale}/parent`));

  await page.getByRole("button", { name: msg("ParentPortal.consent.confirm"), exact: true }).click();
  await openDialog(page).getByRole("button", { name: msg("ParentPortal.consent.confirm"), exact: true }).click();
  await expect(page.getByText(msg("ParentPortal.consent.title"), { exact: true })).toHaveCount(0);
  await expectHealthy(page, appLocale);

  await manager.reload();
  await expect(state("received")).toBeVisible();
  await expect(manager.getByText(msg("Students.consent.method.PARENT_PORTAL"), { exact: true })).toBeVisible();

  // Put the seeded student back: nothing recorded, nothing asked for.
  await manager.getByRole("button", { name: msg("Students.consent.remove"), exact: true }).click();
  await openDialog(manager).getByRole("button", { name: msg("Students.consent.remove"), exact: true }).click();
  await expect(state("missing")).toBeVisible();
  await manager.getByRole("button", { name: msg("Students.consent.markNotNeeded"), exact: true }).click();
  await expect(state("notNeeded")).toBeVisible();
});
