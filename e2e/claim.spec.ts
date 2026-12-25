import type { Page } from "@playwright/test";

import { e2eEmail, nameTag } from "../scripts/lib/e2e-users";
import { SEED } from "./support/accounts";
import { expect, expectHealthy, test } from "./support/fixtures";
import { t, type AppLocale } from "./support/i18n";
import { e2ePhone, signUp, signUpProjectOnly } from "./support/signup";
import { choose, field, fillNamePair, openDialog } from "./support/ui";

/**
 * The account-link journeys (Z13, D-Z13 — they replace SEC-2a's claim
 * journeys): a receptionist registers a student; that person later signs up
 * with the same phone — or, with no phone match, the same email — and lands
 * straight in the student portal as that student, with no claim and no staff
 * step. The person is told on their bell; since AA1 (T9) the branch is not.
 * The student's page shows the linked account.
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

for (const matchedOn of ["phone", "email"] as const) {
  test(`@write account link — by ${matchedOn}`, async ({ page, as, appLocale, msg, e2eTag: tag }, testInfo) => {
    signUpProjectOnly(testInfo);
    const email = e2eEmail(tag, `link-${matchedOn}`);
    const phone = e2ePhone();
    const lastName = `Link ${nameTag(tag)} ${matchedOn === "phone" ? "Pho" : "Ema"}`;
    // The receptionist registers at Downtown (the seed's receptionist.downtown).
    const desk = await as("receptionist");
    // By phone: the branch has the phone only. By email: the email only, and
    // the sign-up types a phone nobody holds.
    await registerStudent(desk, appLocale, lastName, matchedOn === "phone" ? { phone } : { email });

    await signUp(page, appLocale, {
      firstName: "Linky",
      lastName,
      // By phone the branch holds no email, so this one matches nothing; by
      // email it is the branch's own (CP-B: the two were swapped).
      email,
      phone: matchedOn === "phone" ? phone : e2ePhone(),
      // GO2 (D-GO2-9): while phone codes are on, a phone links once it is confirmed.
      confirmPhone: matchedOn === "phone",
    });
    // Straight into the student portal — no "waiting for a branch".
    await expect(page).toHaveURL(/\/student\//);
    await expect(page).not.toHaveURL(/account-pending|onboarding/);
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
    await manager.goto(`/${appLocale}/students?q=${encodeURIComponent(nameTag(tag))}`);
    await manager.getByRole("link", { name: new RegExp(lastName, "i") }).first().click();
    await expect(manager.getByText(msg("AccountLink.label"), { exact: true })).toBeVisible();
    await expect(manager.getByRole("button", { name: msg("AccountLink.unlink"), exact: true })).toBeVisible();
    await expectHealthy(manager, appLocale);
  });
}
