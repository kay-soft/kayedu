import type { Page, TestInfo } from "@playwright/test";

import { phoneVerificationOn } from "../../lib/auth/phone-verification";
import { expect, signInField, test } from "./fixtures";
import { t, type AppLocale } from "./i18n";
import { fillNamePair } from "./ui";

/**
 * Sign-up is rate-limited per IP (10 an hour, lib/rate-limit.ts), so the
 * journeys that create accounts run in ONE project only — `en-1280` — and
 * the suite stays re-runnable within the hour.
 */
export function signUpProjectOnly(testInfo: TestInfo) {
  test.skip(testInfo.project.name !== "en-1280", "account-creating journeys run in en-1280 only (sign-up is rate-limited per IP)");
}

/** A password that satisfies the sign-up rule (≥ 8 characters). */
export const E2E_PASSWORD = "e2e-Passw0rd!";

/**
 * Z13 (D-Z13): a fresh Egyptian mobile for one sign-up — the account's phone is
 * required and unique, so every journey types its own (local form, `015…`).
 */
export function e2ePhone(): string {
  const digits = `${Date.now()}${Math.floor(Math.random() * 1000)}`.slice(-8);
  return `015${digits}`;
}

/** "I'm joining as" (F4) — required on the register form; routes onboarding, grants nothing. */
export type SignupIntent = "STUDENT" | "PARENT" | "TEACHER";

export async function signUp(
  page: Page,
  locale: AppLocale,
  /** Z12: the English name must be letters only (`nameTag` for a run tag); the Arabic one defaults. */
  /** Z13: `phone` defaults to a fresh one (`e2ePhone`); GO3: pass a branch's to be asked about that record on `/your-centers`. */
  /** GO2: while phone codes are on, "Confirm your phone" comes next: skipped, or `confirmPhone` for a journey that needs the phone to link. */
  person: { firstName: string; lastName: string; firstNameAr?: string; lastNameAr?: string; email: string; phone?: string; confirmPhone?: boolean },
  intent: SignupIntent = "STUDENT",
) {
  await page.goto(`/${locale}/register`);
  // The radio itself is visually hidden (`sr-only`); the card around it is the target.
  await page.locator("label").filter({ has: page.locator(`input[name="signupIntent"][value="${intent}"]`) }).click();
  // Z12 (D-Z12): the name in English and in Arabic (the shared name block).
  await fillNamePair(page, { first: person.firstName, last: person.lastName, firstAr: person.firstNameAr, lastAr: person.lastNameAr });
  await page.getByLabel(t(locale, "Auth.fields.phone"), { exact: true }).fill(person.phone ?? e2ePhone());
  await page.getByLabel(t(locale, "Auth.fields.email"), { exact: true }).fill(person.email);
  await page.getByLabel(t(locale, "Auth.fields.password"), { exact: true }).fill(E2E_PASSWORD);
  await page.getByLabel(t(locale, "Auth.fields.confirmPassword"), { exact: true }).fill(E2E_PASSWORD);
  // GO1: a student answers "Are you under 15?", and everybody ticks the Terms box.
  if (intent === "STUDENT") await page.locator('input[name="under15"][value="no"]').check();
  await acceptTerms(page, locale);
  await page.getByRole("button", { name: t(locale, "Auth.register.submit"), exact: true }).click();
  await page.waitForURL((url) => !url.pathname.endsWith("/register"), { timeout: 120_000 });
  if (person.confirmPhone) await confirmPhoneStep(page, locale);
  else await skipPhoneStep(page, locale);
}

const leftPhoneStep = (page: Page) => page.waitForURL((url) => !url.pathname.endsWith("/confirm-phone"), { timeout: 120_000 });

/** GO2 (D-GO2): "Confirm your phone", on the way in while phone codes are on — these journeys go on without it. */
export async function skipPhoneStep(page: Page, locale: AppLocale) {
  if (!phoneVerificationOn()) return;
  await page.waitForURL(/\/confirm-phone/, { timeout: 120_000 });
  await page.getByRole("link", { name: t(locale, "PhoneCode.skip"), exact: true }).click();
  await leftPhoneStep(page);
}

/** GO2: the same step done, with the code test mode shows on the page (docs/14 §7). Nothing to do while phone codes are off. */
export async function confirmPhoneStep(page: Page, locale: AppLocale) {
  if (!phoneVerificationOn()) return;
  await page.waitForURL(/\/confirm-phone/, { timeout: 120_000 });
  await page.getByRole("button", { name: t(locale, "PhoneCode.send"), exact: true }).click();
  await page.getByRole("button", { name: t(locale, "PhoneCode.useCode"), exact: true }).click();
  await page.getByRole("button", { name: t(locale, "PhoneCode.confirm"), exact: true }).click();
  await leftPhoneStep(page);
}

/** GO1 (D-GO1-4): the required box; it starts empty. Its name holds two links, so it is found by role and first words. */
export async function acceptTerms(page: Page, locale: AppLocale) {
  const box = page.getByRole("checkbox", { name: new RegExp(t(locale, "Legal.terms")) });
  await expect(box).not.toBeChecked();
  // A click on the label's own words, not on a link in it.
  await box.click();
  await expect(box).toBeChecked();
}

export async function signInWith(page: Page, locale: AppLocale, email: string) {
  await page.goto(`/${locale}/login`);
  await signInField(page, locale).fill(email);
  await page.getByLabel(t(locale, "Auth.fields.password"), { exact: true }).fill(E2E_PASSWORD);
  await page.getByRole("button", { name: t(locale, "Auth.login.submit"), exact: true }).click();
  await page.waitForURL((url) => !url.pathname.endsWith("/login"), { timeout: 120_000 });
}
