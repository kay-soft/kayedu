import { PrismaClient } from "@prisma/client";
import type { Page } from "@playwright/test";

import { phoneCodeSender, resetWays } from "../lib/auth/phone-verification";
import { normalizePhone } from "../lib/phone";
import { e2eEmail, nameTag } from "../scripts/lib/e2e-users";
import { assertSafeToWrite } from "../scripts/lib/env";
import { expect, expectHealthy, signInField, test } from "./support/fixtures";
import { t, type AppLocale } from "./support/i18n";
import { E2E_PASSWORD, e2ePhone, signInWith, signUp, signUpProjectOnly } from "./support/signup";

/**
 * GO2 (D-GO2): a phone confirmed with a code, sign-in with it, and "Forgot
 * password?". The journeys need **test mode** (`PHONE_CODE_ON_SCREEN=yes` in
 * `.env.staging`), which shows the code on the page: nothing is sent, and they
 * skip themselves without it. With it off, the first test holds the other half:
 * no screen mentions the feature.
 */
const testMode = () => phoneCodeSender() === "screen";
const NEW_PASSWORD = "e2e-Changed1!";

const button = (page: Page, locale: AppLocale, key: string) => page.getByRole("button", { name: t(locale, key), exact: true });
const passwordField = (page: Page, locale: AppLocale) => page.getByLabel(t(locale, "Auth.fields.password"), { exact: true });

/** A visitor with nothing: no session, no saved draft. */
async function guest(page: Page) {
  await page.context().clearCookies();
}

/** FIX2: this test's own number may ask for its next code now. */
async function codeWaitsOver(phone: string) {
  const db = new PrismaClient();
  try {
    await db.phoneCodeState.updateMany({ where: { phone: normalizePhone(phone)! }, data: { nextAt: new Date(0) } });
  } finally {
    await db.$disconnect();
  }
}

/** What test mode shows: the message, its six digits, and that nothing was sent. */
async function shownCode(page: Page, locale: AppLocale): Promise<string> {
  const box = page.getByRole("region", { name: t(locale, "PhoneCode.testMode"), exact: true });
  await expect(box).toBeVisible();
  const code = (await box.locator("bdi").first().textContent())?.trim() ?? "";
  expect(code, "six digits").toMatch(/^\d{6}$/);
  return code;
}

async function signInFails(page: Page, locale: AppLocale, contact: string, password: string) {
  await page.goto(`/${locale}/login`);
  await signInField(page, locale).fill(contact);
  await passwordField(page, locale).fill(password);
  await button(page, locale, "Auth.login.submit").click();
  await expect(page.getByText(t(locale, "Auth.errors.invalidSignIn"), { exact: true }).first()).toBeVisible();
}

test("sign-in and Forgot password show only what works here", async ({ page, appLocale, msg }) => {
  const ways = resetWays();
  await page.goto(`/${appLocale}/login`);
  await expect(signInField(page, appLocale)).toBeVisible();
  const forgot = page.getByRole("link", { name: msg("Auth.login.forgot"), exact: true });
  if (ways.email || ways.phone) {
    await forgot.click();
    await expect(page).toHaveURL(new RegExp(`/${appLocale}/forgot-password$`));
    const way = ways.email && ways.phone ? "both" : ways.email ? "email" : "phone";
    await expect(page.getByLabel(msg(`Auth.forgot.contact.${way}`), { exact: true })).toBeVisible();
  } else {
    // No dead link: who can help, and the page itself says the same.
    await expect(forgot).toHaveCount(0);
    await expect(page.getByText(msg("Auth.login.forgotAsk"), { exact: true })).toBeVisible();
    await page.goto(`/${appLocale}/forgot-password`);
    await expect(page.getByText(msg("Auth.forgot.off"), { exact: true })).toBeVisible();
    await expect(page.locator('input[name="contact"]')).toHaveCount(0);
  }
  await expectHealthy(page, appLocale);

  // A reset link nobody opened: an answer, never a password field.
  await page.goto(`/${appLocale}/reset-password`);
  await expect(page.getByText(msg("Auth.reset.endedTitle"), { exact: true })).toBeVisible();
  await expect(page.locator('input[name="password"]')).toHaveCount(0);
  await expectHealthy(page, appLocale);
});

test("@write confirm the phone after sign-up, sign in with it, and reset a forgotten password", async ({ page, appLocale, msg, browser, e2eTag: tag }, testInfo) => {
  signUpProjectOnly(testInfo);
  test.skip(!testMode(), "needs PHONE_CODE_ON_SCREEN=yes (test mode)");
  assertSafeToWrite("e2e: phone codes");
  test.setTimeout(10 * 60_000);
  const email = e2eEmail(tag, "phone");
  const phone = e2ePhone();
  await signUp(page, appLocale, { firstName: "Eetoo", lastName: `Phone ${nameTag(tag)}`, email, phone });

  // Skipped at sign-up: Account says so, and that number does not sign in yet.
  await page.goto(`/${appLocale}/account`);
  await expect(page.getByText(msg("Account.profile.phoneState.unconfirmed"), { exact: true })).toBeVisible();
  const second = await browser.newContext({ ...testInfo.project.use });
  try {
    const other = await second.newPage();
    await signInFails(other, appLocale, phone, E2E_PASSWORD);

    // A wrong code is refused; the one on the screen confirms.
    await page.getByRole("link", { name: msg("Account.profile.confirmPhone"), exact: true }).click();
    await button(page, appLocale, "PhoneCode.send").click();
    const code = await shownCode(page, appLocale);
    const field = page.getByLabel(msg("PhoneCode.code"), { exact: true });
    await field.fill(code === "000000" ? "111111" : "000000");
    await button(page, appLocale, "PhoneCode.confirm").click();
    await expect(page.getByText(msg("Auth.errors.codeInvalid"), { exact: true }).first()).toBeVisible();
    await button(page, appLocale, "PhoneCode.useCode").click();
    await expect(field).toHaveValue(code);
    await button(page, appLocale, "PhoneCode.confirm").click();
    await expect(page).toHaveURL(new RegExp(`/${appLocale}/account$`), { timeout: 120_000 });
    await expect(page.getByText(msg("Account.profile.phoneState.confirmed"), { exact: true })).toBeVisible();
    await expectHealthy(page, appLocale);

    // The phone signs in now, typed the way people type it; a wrong password gets the same words as before.
    await signInFails(other, appLocale, phone, "Wrong-passw0rd");
    await signInWith(other, appLocale, `${phone.slice(0, 4)} ${phone.slice(4)}`);
    await expectHealthy(other, appLocale);

    // Forgot password by phone works on a developer's machine only while codes are on the page.
    test.skip(!resetWays().phone, "a reset by phone is off in test mode on a deployment");
    // FIX2: a second code for one number waits a minute. The waits are tested in check:phone-verification; here they are over.
    await codeWaitsOver(phone);
    await guest(other);
    await other.goto(`/${appLocale}/forgot-password`);
    await other.locator('input[name="contact"]').fill(phone);
    await button(other, appLocale, "Auth.forgot.submit").click();
    await shownCode(other, appLocale);
    await button(other, appLocale, "PhoneCode.useCode").click();
    await other.locator('input[name="password"]').fill(NEW_PASSWORD);
    await other.locator('input[name="confirmPassword"]').fill(NEW_PASSWORD);
    await button(other, appLocale, "Auth.forgot.save").click();
    await other.waitForURL((url) => url.pathname.endsWith("/login"), { timeout: 120_000 });
    await expect(other.getByText(msg("Auth.login.resetDone"), { exact: true })).toBeVisible();

    // Every other session ended, the old password is dead, the new one works.
    await page.goto(`/${appLocale}/account`);
    await expect(page).toHaveURL(/\/login/);
    await signInFails(other, appLocale, email, E2E_PASSWORD);
    await signInField(other, appLocale).fill(phone);
    await passwordField(other, appLocale).fill(NEW_PASSWORD);
    await button(other, appLocale, "Auth.login.submit").click();
    await other.waitForURL((url) => !url.pathname.endsWith("/login"), { timeout: 120_000 });
    await other.goto(`/${appLocale}/notifications`);
    await expect(other.getByText(msg("Notifications.kinds.PASSWORD_RESET")).first()).toBeVisible();
    await expectHealthy(other, appLocale);
  } finally {
    await second.close();
  }
});

test("@write Forgot password says the same for a number nobody confirmed", async ({ page, appLocale, msg }, testInfo) => {
  signUpProjectOnly(testInfo);
  test.skip(!testMode() || !resetWays().phone, "needs test mode on a developer's machine");
  await page.goto(`/${appLocale}/forgot-password`);
  await page.locator('input[name="contact"]').fill(e2ePhone());
  await button(page, appLocale, "Auth.forgot.submit").click();
  // The same next step as for a real account: a code to type. In test mode the missing message is the only difference.
  await expect(page.getByLabel(msg("PhoneCode.code"), { exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: msg("PhoneCode.testMode"), exact: true })).toHaveCount(0);
  await expectHealthy(page, appLocale);
});

test("@write a number belongs to whoever proves it: the second person confirms it, the first is told", async ({ page, appLocale, msg, browser, e2eTag: tag }, testInfo) => {
  signUpProjectOnly(testInfo);
  test.skip(!testMode(), "needs PHONE_CODE_ON_SCREEN=yes (test mode)");
  assertSafeToWrite("e2e: phone ownership");
  test.setTimeout(10 * 60_000);
  const phone = e2ePhone();
  const db = new PrismaClient();
  const hers = await browser.newContext({ ...testInfo.project.use });
  try {
    // Someone types a number that is not theirs, and never confirms it.
    const squatter = e2eEmail(tag, "typed");
    await signUp(page, appLocale, { firstName: "Eetoo", lastName: `Typed ${nameTag(tag)}`, email: squatter, phone });
    // Its owner signs up with it, is not refused, and confirms it.
    const owner = await hers.newPage();
    const ownerEmail = e2eEmail(tag, "owner");
    await signUp(owner, appLocale, { firstName: "Eetoo", lastName: `Owner ${nameTag(tag)}`, email: ownerEmail, phone, confirmPhone: true });
    const held = await db.user.findUniqueOrThrow({ where: { email: ownerEmail }, select: { phone: true, phoneConfirmedAt: true } });
    const lost = await db.user.findUniqueOrThrow({ where: { email: squatter }, select: { phone: true, authId: true } });
    expect(held.phone?.endsWith(phone.slice(1)) && held.phoneConfirmedAt !== null, "the number is hers").toBe(true);
    expect(lost.phone === null && lost.authId !== null, "the other account loses only its phone").toBe(true);
    await page.goto(`/${appLocale}/notifications`);
    await expect(page.getByText(msg("Notifications.kinds.PHONE_REMOVED")).first()).toBeVisible();
    await expectHealthy(page, appLocale);
  } finally {
    await hers.close();
    await db.$disconnect();
  }
});
