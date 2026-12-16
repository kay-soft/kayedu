import { expect, expectHealthy, test } from "./support/fixtures";
import { escapeRegExp } from "./support/ui";

/**
 * Sign-up's "I'm joining as" and its name fields (AA1, D-AA1; T2, T6) —
 * read-only, signed out, in every project (EN and AR, 1280 and 375). Nothing is
 * submitted to the server: a refused name never leaves the page.
 */
test("the three role cards are one word each, the same size, in one row on a desk and stacked on a phone", async ({ page, path, msg, appLocale, problems }) => {
  void problems;
  await page.goto(path("/register"));
  await expectHealthy(page, appLocale);
  const cards = page.locator("[data-intent-card]");
  await expect(cards).toHaveCount(3);
  await expect(cards).toHaveText(["STUDENT", "PARENT", "TEACHER"].map((intent) => msg(`Auth.register.intent.${intent}.label`)));

  const boxes = await cards.evaluateAll((nodes) => nodes.map((node) => node.getBoundingClientRect().toJSON() as { x: number; y: number; width: number; height: number }));
  for (const box of boxes) {
    expect(Math.abs(box.width - boxes[0].width)).toBeLessThanOrEqual(1);
    expect(Math.abs(box.height - boxes[0].height)).toBeLessThanOrEqual(1);
  }
  const phone = (page.viewportSize()?.width ?? 1280) < 768;
  const axis = phone ? "x" : "y";
  for (const box of boxes) expect(Math.abs(box[axis] - boxes[0][axis])).toBeLessThanOrEqual(1);
});

// AA4 (T35, D-AA4-14): a teacher may name the subject they teach; nobody else is asked.
test("Teacher is offered an optional subject; Student and Parent are not", async ({ page, path, msg, appLocale, problems }) => {
  void problems;
  await page.goto(path("/register"));
  await expectHealthy(page, appLocale);
  const subject = page.getByLabel(new RegExp(`^${escapeRegExp(msg("Auth.register.subject"))}`));
  for (const [intent, shown] of [["STUDENT", 0], ["TEACHER", 1], ["PARENT", 0]] as const) {
    await page.locator("label").filter({ has: page.locator(`input[name="signupIntent"][value="${intent}"]`) }).click();
    await expect(subject).toHaveCount(shown);
  }
});

test("a name is typed English first, and each field takes its own letters only", async ({ page, path, msg, appLocale, problems }) => {
  void problems;
  await page.goto(path("/register"));
  await expectHealthy(page, appLocale);
  // The same order in both languages: first and last in English, then in Arabic.
  const names = await page.locator('input[name="firstName"], input[name="lastName"], input[name="firstNameAr"], input[name="lastNameAr"]').evaluateAll((inputs) =>
    inputs.map((input) => (input as HTMLInputElement).name),
  );
  expect(names).toEqual(["firstName", "lastName", "firstNameAr", "lastNameAr"]);
  for (const [script, key] of [["en", "firstName"], ["en", "lastName"], ["ar", "firstName"], ["ar", "lastName"]] as const) {
    await expect(page.getByLabel(msg(`PersonName.${script}.${key}`), { exact: true })).toBeVisible();
  }

  await page.locator('input[name="firstName"]').fill("منى");
  await page.locator('input[name="lastName"]').fill("Hassan");
  await page.locator('input[name="firstNameAr"]').fill("Mona");
  await page.locator('input[name="lastNameAr"]').fill("حسن");
  await page.getByRole("button", { name: msg("Auth.register.submit"), exact: true }).click();
  await expect(page.getByText(msg("PersonName.errors.nameLatinOnly"), { exact: true })).toHaveCount(1);
  await expect(page.getByText(msg("PersonName.errors.nameArabicOnly"), { exact: true })).toHaveCount(1);
  await expect(page).toHaveURL(new RegExp(`/${appLocale}/register`));
});
