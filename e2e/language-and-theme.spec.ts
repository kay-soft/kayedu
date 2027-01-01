import { PrismaClient } from "@prisma/client";
import type { Locator, Page } from "@playwright/test";

import { ACCOUNTS } from "./support/accounts";
import { expect, expectHealthy, test } from "./support/fixtures";
import { t, type AppLocale } from "./support/i18n";
import { field, openDialog } from "./support/ui";

/**
 * AA3: switching language keeps what was typed (T45, D-AA3-1…6), and dark mode
 * (T19, D-AA3-7…10). AA14 (A4, D-AA14-24): only a language switch — after a
 * reload, a link or Back the form starts empty (OLD → NEW: "a draft lives 12
 * hours in this tab").
 *
 * The two language tests are `@write` only because the toggle saves the signed-in
 * person's own `User.locale`; each switches there and back, so it ends as it
 * began. Nothing they type is ever sent.
 */

const other = (locale: AppLocale): AppLocale => (locale === "en" ? "ar" : "en");

/** Presses the one language toggle in `scope` and waits for the page in the other language. */
async function switchLanguage(page: Page, scope: Page | Locator, to: AppLocale) {
  await scope.getByRole("link", { name: t(to === "ar" ? "en" : "ar", `LocaleToggle.${to === "ar" ? "toArabic" : "toEnglish"}`), exact: true }).first().click();
  await expect(page.locator("html")).toHaveAttribute("lang", to);
  await expect(page).toHaveURL(new RegExp(`/${to}/`));
}

/** What is typed counts once React owns the field: a prerendered page shows it a moment earlier. */
async function hydrated(input: Locator) {
  await expect
    .poll(() => input.evaluate((node) => Object.keys(node).some((key) => key.startsWith("__reactProps"))), { message: "the form is live" })
    .toBe(true);
}

/** A running class of the seeded premium teacher — what an exam belongs to, and making one needs premium (BUG6). */
async function teachersClass() {
  const db = new PrismaClient();
  try {
    return await db.classGroup.findFirstOrThrow({
      where: { active: true, teacher: { email: ACCOUNTS.teacherPremium.email }, center: { kind: "BRANCH" } },
      select: { id: true, centerId: true },
    });
  } finally {
    await db.$disconnect();
  }
}

test("@write the exam builder keeps every question through a language switch and back", async ({ as, appLocale }) => {
  const classGroup = await teachersClass();
  const page = await as("teacherPremium");
  await page.goto(`/${appLocale}/teacher/assessments/new?type=EXAM&branch=${classGroup.centerId}&class=${classGroup.id}`);
  await expectHealthy(page, appLocale);

  await page.locator("#assessment-title").fill("AA3 draft exam");
  const questions = ["What is 2 + 2?", "ما عاصمة مصر؟"];
  for (const [index, text] of questions.entries()) {
    await page.getByRole("button", { name: t(appLocale, "TeacherAssessments.builder.addQuestion"), exact: true }).click();
    const card = page.locator("main ol > li").nth(index);
    await card.getByLabel(t(appLocale, "TeacherAssessments.builder.questionText"), { exact: true }).fill(text);
    const options = card.locator("fieldset input:not([type=radio])");
    await expect(options).toHaveCount(4);
    for (let option = 0; option < 4; option += 1) await options.nth(option).fill(`${index + 1}.${option + 1}`);
    await card.getByRole("radio").nth(index + 1).check();
  }
  const typed = await page.locator('input[name="payload"]').inputValue();

  for (const locale of [other(appLocale), appLocale]) {
    await switchLanguage(page, page.locator("header"), locale);
    await expectHealthy(page, locale);
    await expect(page.locator("main ol > li")).toHaveCount(2);
    await expect(page.locator("#assessment-title")).toHaveValue("AA3 draft exam");
    for (const [index, text] of questions.entries()) {
      await expect(page.locator("main ol > li").nth(index).getByLabel(t(locale, "TeacherAssessments.builder.questionText"), { exact: true })).toHaveValue(text);
    }
    // Every option, every point and the chosen answers: the whole payload, byte for byte.
    expect(await page.locator('input[name="payload"]').inputValue()).toBe(typed);
    await expect(page.getByText(t(locale, "Shared.draft.restored"))).toBeVisible();
  }

  await page.getByRole("button", { name: t(appLocale, "Shared.draft.startAgain"), exact: true }).click();
  await expect(page.locator("#assessment-title")).toHaveValue("");
  await expect(page.getByText(t(appLocale, "Shared.draft.restored"))).toHaveCount(0);
});

test("@write the New class dialog opens again in the other language with what was typed", async ({ as, appLocale }) => {
  const page = await as("manager");
  await page.goto(`/${appLocale}/classes`);
  await expectHealthy(page, appLocale);
  await page.getByRole("button", { name: t(appLocale, "Classes.add"), exact: true }).click();

  const dialog = openDialog(page);
  await dialog.locator("#class-create-price").fill("137.50");
  await dialog.locator("#class-create-lateThresholdMinutes").fill("22");
  await dialog.getByRole("button", { name: t(appLocale, "Classes.newTeacher.modeNew"), exact: true }).click();
  await dialog.locator("#class-teacher-firstName").fill("Eetoo");
  const start = dialog.getByLabel(field(t(appLocale, "Classes.schedule.start"))).first();
  await start.fill("16:00");
  await start.press("Tab");

  for (const locale of [other(appLocale), appLocale]) {
    // The page's own toggle is behind the dialog; the dialog has one in its header.
    await switchLanguage(page, openDialog(page), locale);
    const reopened = openDialog(page);
    await expect(reopened.getByRole("heading", { name: t(locale, "Classes.addTitle"), exact: true })).toBeVisible();
    await expect(reopened.getByText(t(locale, "Shared.draft.restored"))).toBeVisible();
    await expect(reopened.locator("#class-create-price")).toHaveValue("137.50");
    await expect(reopened.locator("#class-create-lateThresholdMinutes")).toHaveValue("22");
    await expect(reopened.locator("#class-teacher-firstName")).toHaveValue("Eetoo");
    await expect(reopened.locator('input[name="slots"]')).toHaveValue(/"startTime":"16:00"/);
  }

  // Closing it is the discard: the next one starts fresh.
  await openDialog(page).getByRole("button", { name: t(appLocale, "Settings.common.cancel"), exact: true }).click();
  await expect(page.getByRole("dialog").filter({ visible: true })).toHaveCount(0);
  await page.getByRole("button", { name: t(appLocale, "Classes.add"), exact: true }).click();
  // Fresh: not what was typed, and no restored note. (Its start is no longer "0.00": since AA4 the
  // price is empty until an education system fills it in — AA-FINAL.)
  await expect(openDialog(page).locator("#class-create-price")).not.toHaveValue("137.50");
  await expect(openDialog(page).getByText(t(appLocale, "Shared.draft.restored"))).toHaveCount(0);
});

test("sign-up keeps the name through a switch, never the password, and says so", async ({ page, appLocale, problems }) => {
  await page.goto(`/${appLocale}/register`);
  // AA14 (A4): the draft is stored by the toggle itself, so type only into a live form
  // (AA-FINAL: a switch before hydration raced in ar-375).
  await hydrated(page.locator("#register-firstName"));
  await page.locator("#register-firstName").fill("Eetoo");
  await page.locator("#password").fill("not-kept-1");
  expect(await page.evaluate(() => JSON.stringify({ ...window.sessionStorage })), "nothing is stored while typing").not.toContain("Eetoo");
  const to = other(appLocale);
  await switchLanguage(page, page, to);
  await expect(page.locator("#register-firstName")).toHaveValue("Eetoo");
  await expect(page.locator("#password")).toHaveValue("");
  await expect(page.getByText(t(to, "Shared.draft.askAgain"))).toBeVisible();
  expect(await page.evaluate(() => JSON.stringify({ ...window.sessionStorage }))).not.toContain("not-kept-1");
  expect(problems).toEqual([]);
});

// AA14 (A4): nothing but the language switch gives a form back.
test("sign-up starts empty after a reload, and after leaving by a link and coming back", async ({ page, appLocale, problems }) => {
  const name = page.locator("#register-firstName");
  const stored = () => page.evaluate(() => JSON.stringify({ ...window.sessionStorage }));
  const type = async () => {
    await hydrated(name);
    await name.fill("Eetoo");
  };
  await page.goto(`/${appLocale}/register`);
  await type();
  await page.reload();
  await hydrated(name);
  await expect(name).toHaveValue("");
  await expect(page.getByText(t(appLocale, "Shared.draft.restored"))).toHaveCount(0);

  // Restored by a switch, then a reload: the marker counted once.
  await type();
  const to = other(appLocale);
  await switchLanguage(page, page, to);
  await expect(name).toHaveValue("Eetoo");
  await page.reload();
  await hydrated(name);
  await expect(name).toHaveValue("");

  // Left by a link, then Back.
  await type();
  await page.locator('a[href$="/login"]').first().click();
  await expect(page).toHaveURL(new RegExp(`/${to}/login`));
  expect(await stored(), "leaving removes the draft").not.toContain("Eetoo");
  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`/${to}/register`));
  await hydrated(name);
  await expect(name).toHaveValue("");
  expect(await stored()).not.toContain("Eetoo");
  expect(problems).toEqual([]);
});

test("dark mode: light until someone picks, then the pick stays — and paper is always light", async ({ page, appLocale }) => {
  const html = page.locator("html");
  const canvas = () => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--bg-surface").trim());
  // The production build's CSS minifier writes #ffffff as #fff; both are white (AA-FINAL).
  const isWhite = (value: string) => /^#(?:fff|ffffff)$/i.test(value);
  const pick = (key: "toDark" | "toLight") => page.getByRole("button", { name: t(appLocale, `ThemeToggle.${key}`), exact: true }).first();

  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto(`/${appLocale}/explore`);
  await expectHealthy(page, appLocale);
  // A dark device is not a pick.
  await expect(html).not.toHaveClass(/(^|\s)dark(\s|$)/);
  expect(isWhite(await canvas()), "the light canvas is white").toBe(true);

  await pick("toDark").click();
  await expect(html).toHaveClass(/(^|\s)dark(\s|$)/);
  expect(isWhite(await canvas()), "the dark canvas is not white").toBe(false);
  expect((await page.context().cookies()).find((cookie) => cookie.name === "kayedu_theme")?.value).toBe("dark");

  // It survives a reload, a language switch (which rebuilds <html>) and the static page.
  await page.reload();
  await expect(html).toHaveClass(/(^|\s)dark(\s|$)/);
  await switchLanguage(page, page, other(appLocale));
  await expect(html).toHaveClass(/(^|\s)dark(\s|$)/);
  await page.goto(`/${appLocale}/kayedu`);
  await expect(html).toHaveClass(/(^|\s)dark(\s|$)/);

  await page.emulateMedia({ media: "print" });
  expect(isWhite(await canvas()), "paper is white").toBe(true);
  await page.emulateMedia({ media: "screen" });

  await pick("toLight").click();
  await expect(html).not.toHaveClass(/(^|\s)dark(\s|$)/);
});

test("nothing scrolls sideways at this width in dark, and both toggles show", async ({ page, appLocale }) => {
  await page.context().addCookies([{ name: "kayedu_theme", value: "dark", url: test.info().project.use.baseURL! }]);
  for (const path of ["/explore", "/kayedu", "/login", "/register"]) {
    await page.goto(`/${appLocale}${path}`);
    await expectHealthy(page, appLocale);
    await expect(page.getByRole("button", { name: t(appLocale, "ThemeToggle.toLight"), exact: true }).first()).toBeVisible();
    await expect(page.getByRole("link", { name: t(appLocale, appLocale === "en" ? "LocaleToggle.toArabic" : "LocaleToggle.toEnglish"), exact: true }).first()).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), path).toBeLessThanOrEqual(0);
  }
});
