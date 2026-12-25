import type { Locator, Page } from "@playwright/test";

import { e2eEmail, nameTag } from "../scripts/lib/e2e-users";
import { SEED } from "./support/accounts";
import { expect, expectHealthy, test } from "./support/fixtures";
import { t, type AppLocale } from "./support/i18n";
import { e2ePhone, signUp, signUpProjectOnly } from "./support/signup";
import { choose, escapeRegExp, field, fillNamePair, openDialog } from "./support/ui";

/**
 * The account-link journeys (Z13, D-Z13; by phone re-decided at GO3, D-GO3): a
 * receptionist registers a student; that person later signs up.
 *
 * - With the same **email** she lands straight in the student portal as that
 *   student, with no claim and no staff step, and is told on her bell.
 * - With the same **phone** she is asked, "Is this you?", for each center, and
 *   only That's me opens anything. Then the branch changes the number. This
 *   journey needs the questions on (`SIGNUP_PHONE_AUTOLINK`), as on staging.
 * - A **parent** whose number a center wrote as the student's is asked "Is this
 *   your child?" instead (GO3B, D-GO3B-10; `PARENT_PHONE_AUTOLINK`).
 *
 * Since AA1 (T9) the branch is not told. The student's page shows the account.
 */

async function registerStudent(page: Page, locale: AppLocale, lastName: string, contact: { phone?: string; email?: string }) {
  const tr = (key: string) => t(locale, key);
  await page.goto(`/${locale}/students`);
  await page.getByRole("button", { name: tr("Students.add"), exact: true }).click();
  const add = openDialog(page);
  // Z12: both names (the English one letters only).
  await fillNamePair(add, { first: "Linky", last: lastName });
  if (contact.email) await add.getByLabel(field(tr("People.fields.email"))).fill(contact.email);
  if (contact.phone) await add.getByLabel(field(tr("People.fields.phone"))).fill(contact.phone);
  await choose(add, tr("Students.fields.grade"), /.+/);
  await add.getByRole("button", { name: tr("Students.add"), exact: true }).click();
  await expect(add).toBeHidden();
}

/** The branch's own page of the student, opened from its list. */
async function openStudent(staff: Page, locale: AppLocale, tag: string, lastName: string) {
  await staff.goto(`/${locale}/students?q=${encodeURIComponent(nameTag(tag))}`);
  await staff.getByRole("link", { name: new RegExp(lastName, "i") }).first().click();
  await staff.waitForURL(/\/students\/[0-9a-f-]{36}/);
}

/** One question of the list, by the branch it names. */
const questionOf = (page: Page, branch: string): Locator => page.getByRole("article").filter({ hasText: new RegExp(escapeRegExp(branch)) });

test("@write account link — by email", async ({ page, as, appLocale, msg, e2eTag: tag }, testInfo) => {
  signUpProjectOnly(testInfo);
  const email = e2eEmail(tag, "link-email");
  const lastName = `Link ${nameTag(tag)} Ema`;
  // The receptionist registers at Downtown (the seed's receptionist.downtown),
  // with the email only; the sign-up types a phone nobody holds.
  await registerStudent(await as("receptionist"), appLocale, lastName, { email });
  await signUp(page, appLocale, { firstName: "Linky", lastName, email });

  // Straight into the student portal — no "waiting for a branch", no question.
  await expect(page).toHaveURL(/\/student\//);
  await expect(page).not.toHaveURL(/account-pending|onboarding|your-centers/);
  await expectHealthy(page, appLocale);

  // The person is told on their bell.
  await page.goto(`/${appLocale}/notifications`);
  await expect(page.getByText(msg("Notifications.kinds.ACCOUNT_LINKED", { branch: SEED.downtown })).first()).toBeVisible();

  // AA1 (T9) old → new: "the branch's manager is told" → the branch is not told (no
  // notice names them); the student's page still shows the login.
  const manager = await as("manager");
  await manager.goto(`/${appLocale}/notifications`);
  await expectHealthy(manager, appLocale);
  await expect(manager.getByText(new RegExp(nameTag(tag), "i"))).toHaveCount(0);
  await openStudent(manager, appLocale, tag, lastName);
  await expect(manager.getByText(msg("AccountLink.label"), { exact: true })).toBeVisible();
  await expect(manager.getByRole("button", { name: msg("AccountLink.unlink"), exact: true })).toBeVisible();
  await expectHealthy(manager, appLocale);
});

test("@write phone records — Not me, undone, That's me; then the center changes the number", async ({ page, as, appLocale, msg, e2eTag: tag }, testInfo) => {
  signUpProjectOnly(testInfo);
  test.setTimeout(10 * 60_000);
  const phone = e2ePhone();
  const lastName = `Link ${nameTag(tag)} Pho`;
  await registerStudent(await as("receptionist"), appLocale, lastName, { phone });
  await signUp(page, appLocale, { firstName: "Hers", lastName: `Own ${nameTag(tag)}`, email: e2eEmail(tag, "link-phone"), phone, confirmPhone: true });

  // Asked before anything else: the branch, the name on its record, two buttons.
  await page.waitForURL(/\/your-centers/, { timeout: 120_000 });
  const question = questionOf(page, SEED.downtown);
  await expect(question).toBeVisible();
  await expect(question.getByText(phone.slice(-4))).toHaveCount(0);
  await expectHealthy(page, appLocale);

  // Not me: sure? The list is empty, so she goes on to her own onboarding.
  await question.getByRole("button", { name: msg("PhoneRecords.no"), exact: true }).click();
  const sure = openDialog(page);
  await expect(sure.getByText(msg("PhoneRecords.noTitle"), { exact: true })).toBeVisible();
  await sure.getByRole("button", { name: msg("PhoneRecords.no"), exact: true }).click();
  await page.waitForURL((url) => !url.pathname.endsWith("/your-centers"), { timeout: 120_000 });

  // The branch sees no account on its record, and nothing about an answer.
  const manager = await as("manager");
  await openStudent(manager, appLocale, tag, lastName);
  await expect(manager.getByRole("button", { name: msg("AccountLink.unlink"), exact: true })).toHaveCount(0);

  // Undone in Account, the same question is back; That's me opens the record.
  await page.goto(`/${appLocale}/account`);
  await page.getByRole("button", { name: new RegExp(`^${escapeRegExp(msg("PhoneRecords.account.undo"))}`) }).click();
  await questionOf(page, SEED.downtown).getByRole("button", { name: msg("PhoneRecords.yes"), exact: true }).click();
  await expect(questionOf(page, SEED.downtown)).toHaveCount(0);
  await page.goto(`/${appLocale}/student/schedule`);
  await expect(page).toHaveURL(/\/student\/schedule/);
  await expectHealthy(page, appLocale);
  await manager.reload();
  await expect(manager.getByRole("button", { name: msg("AccountLink.unlink"), exact: true })).toBeVisible();

  const phoneField = manager.getByLabel(field(msg("People.fields.phone"))).first();
  const save = manager.getByRole("button", { name: msg("Settings.common.save"), exact: true }).first();
  const saved = manager.getByText(msg("Settings.common.saved"), { exact: true });

  // The same number typed another way is no change: saved, nothing asked.
  await phoneField.fill(`+20 ${phone.slice(1)}`);
  await save.click();
  await expect(saved.first()).toBeVisible();

  // Another number: asked whose it is, and nothing is saved until answered.
  await phoneField.fill(e2ePhone());
  await save.click();
  await expect(manager.getByText(msg("Students.phoneChange.question"), { exact: true })).toBeVisible();
  await manager.locator("label").filter({ has: manager.locator('input[name="phoneChange"][value="sameStudent"]') }).click();
  await save.click();
  await expect(manager.getByText(msg("Students.phoneChange.question"), { exact: true })).toHaveCount(0);
  await expect(saved.first()).toBeVisible();
  await expect(manager.getByRole("button", { name: msg("AccountLink.unlink"), exact: true })).toBeVisible();

  // Wrong person: the record leaves that account, and its owner is told.
  await phoneField.fill(e2ePhone());
  await save.click();
  await manager.locator("label").filter({ has: manager.locator('input[name="phoneChange"][value="wrongPerson"]') }).click();
  await save.click();
  await expect(manager.getByRole("button", { name: msg("AccountLink.unlink"), exact: true })).toHaveCount(0);
  await expectHealthy(manager, appLocale);
  await page.goto(`/${appLocale}/notifications`);
  await expect(page.getByText(msg("Notifications.kinds.RECORD_UNLINKED", { branch: SEED.downtown })).first()).toBeVisible();
  await expectHealthy(page, appLocale);
});

test("@write phone records — a parent: Not mine, undone, My child opens that center only", async ({ page, as, appLocale, msg, e2eTag: tag }, testInfo) => {
  signUpProjectOnly(testInfo);
  test.setTimeout(10 * 60_000);
  const phone = e2ePhone();
  const lastName = `Link ${nameTag(tag)} Kid`;
  await registerStudent(await as("receptionist"), appLocale, lastName, { phone });
  await signUp(page, appLocale, { firstName: "Mother", lastName: `Of ${nameTag(tag)}`, email: e2eEmail(tag, "link-parent"), phone, confirmPhone: true }, "PARENT");

  // Asked about her child, never "Is this you?".
  await page.waitForURL(/\/your-centers/, { timeout: 120_000 });
  await expect(page.getByRole("heading", { name: msg("PhoneRecords.title.child"), exact: true })).toBeVisible();
  const question = questionOf(page, SEED.downtown);
  await expect(question.getByRole("button", { name: msg("PhoneRecords.yes"), exact: true })).toHaveCount(0);
  await expectHealthy(page, appLocale);
  await question.getByRole("button", { name: msg("PhoneRecords.notMine"), exact: true }).click();
  const sure = openDialog(page);
  await expect(sure.getByText(msg("PhoneRecords.noTitle"), { exact: true })).toBeVisible();
  await sure.getByRole("button", { name: msg("PhoneRecords.notMine"), exact: true }).click();
  await page.waitForURL((url) => !url.pathname.endsWith("/your-centers"), { timeout: 120_000 });
  await page.goto(`/${appLocale}/parent`);
  await expect(page.getByText(msg("ParentPortal.noChildren"))).toBeVisible();

  // Undone in Account; My child opens the parent portal on that center.
  await page.goto(`/${appLocale}/account`);
  await page.getByRole("button", { name: new RegExp(`^${escapeRegExp(msg("PhoneRecords.account.undo"))}`) }).click();
  await questionOf(page, SEED.downtown).getByRole("button", { name: msg("PhoneRecords.child"), exact: true }).click();
  await expect(questionOf(page, SEED.downtown)).toHaveCount(0);
  await page.goto(`/${appLocale}/parent`);
  await expect(page.getByText(new RegExp(`${escapeRegExp(lastName)}.*${escapeRegExp(SEED.downtown)}`)).first()).toBeVisible();
  await expect(page.getByText(msg("Family.parent.missingCenter"), { exact: true })).toBeVisible();
  await expectHealthy(page, appLocale);

  // The branch reads how she came in, and closes itself alone.
  const manager = await as("manager");
  await openStudent(manager, appLocale, tag, lastName);
  await expect(manager.getByText(msg("Family.branch.origin.myChild"), { exact: true })).toBeVisible();
  await expect(manager.getByRole("button", { name: msg("AccountLink.unlink"), exact: true })).toHaveCount(0);
  await expectHealthy(manager, appLocale);
});
