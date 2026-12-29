import { expect, expectHealthy, test } from "./support/fixtures";

/**
 * BUG6 (note 39, D-BUG6-5): the contact page, signed out, in every project (EN
 * and AR, 1280 and 375). The form writes an email and sends nothing to KayEdu:
 * the test watches every request the page makes. Written with BUG6. Writes
 * nothing.
 */
const ADDRESS = "kayyalisoft@gmail.com";

test("Contact us: a package chosen by its link, three ways to send, and nothing sent to KayEdu", async ({ page, path, msg, appLocale, problems }) => {
  void problems; // the security policy's own complaints land in the console
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto(path("/contact?plan=center-6"));
  await expectHealthy(page, appLocale);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(msg("ContactPage.title"));
  await expect(page.getByText(msg("ContactPage.nothingStored"))).toBeVisible();
  await expect(page.getByText(ADDRESS, { exact: true }).first()).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);

  // Gmail itself is not opened by a test: its request is caught and answered here.
  await page.context().route("https://mail.google.com/**", (route) => route.fulfill({ status: 200, contentType: "text/html", body: "ok" }));
  const send = (way: "app" | "gmail" | "copy") => page.locator(`[data-contact-send="${way}"]`);

  // Nothing opens while the message has no name.
  await send("copy").click();
  await expect(page.getByText(msg("Contact.errors.nameRequired"))).toBeVisible();
  await expect(page.locator("#contact-name")).toBeFocused();

  const posted: string[] = [];
  page.on("request", (request) => {
    if (request.method() !== "GET" || request.url().includes("Mona")) posted.push(`${request.method()} ${request.url()}`);
  });
  await page.locator("#contact-name").fill("Mona Fathy");
  await page.locator("#contact-phone").fill("01012345678");
  await page.locator("#contact-centerName").fill("Nour Center");
  await page.locator("#contact-note").fill("Two branches.");
  // Enter in a field loads nothing: there is no form to submit.
  await page.locator("#contact-name").press("Enter");
  await expect(page).toHaveURL(new RegExp("/contact\\?plan=center-6$"));

  const app = new URL((await send("app").getAttribute("href"))!);
  expect(app.protocol).toBe("mailto:");
  expect(app.pathname).toBe(ADDRESS);
  expect(app.searchParams.get("subject")).toContain("Mona Fathy");

  const [gmail] = await Promise.all([page.context().waitForEvent("page"), send("gmail").click()]);
  const opened = new URL(gmail.url());
  expect(opened.origin).toBe("https://mail.google.com");
  expect(opened.searchParams.get("to")).toBe(ADDRESS);
  expect(opened.searchParams.get("body")).toContain("Nour Center");
  await gmail.close();

  await send("copy").click();
  await expect(page.getByText(msg("Contact.send.answers.copied").replace("{email}", ADDRESS))).toBeVisible();
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  for (const part of [ADDRESS, "Mona Fathy", "Nour Center", "Two branches."]) expect(copied).toContain(part);
  expect(posted, "what was typed never leaves the browser").toEqual([]);
});
