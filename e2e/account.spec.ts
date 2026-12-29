import { PrismaClient } from "@prisma/client";
import type { Page } from "@playwright/test";

import { assertSafeToWrite } from "../scripts/lib/env";
import { e2eEmail, nameTag } from "../scripts/lib/e2e-users";

import { SEED } from "./support/accounts";
import { expect, expectHealthy, test } from "./support/fixtures";
import { raw, type AppLocale } from "./support/i18n";
import { signInWith, signUp, signUpProjectOnly } from "./support/signup";
import { choose, openDialog, rowWith, selectBranch } from "./support/ui";

/**
 * Account settings → Sign-in & security, and what a person sees when their
 * access changes (Y2, D-Y02). Both journeys sign a throwaway account up — a
 * seeded account's other sessions are the suite's saved sign-ins, and must
 * never be cut — so they run in en-1280 only (sign-up is rate-limited).
 */

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** One arm of an ICU `select` message, its `{name}` placeholders filled. */
function selectArm(locale: AppLocale, key: string, arm: string, values: Record<string, string>): string {
  const message = raw(locale, key);
  const start = message.indexOf(`${arm} {`) + arm.length + 2;
  let depth = 1;
  let end = start;
  while (depth > 0 && end < message.length) {
    if (message[end] === "{") depth += 1;
    if (message[end] === "}") depth -= 1;
    end += 1;
  }
  return message.slice(start, end - 1).replace(/\{(\w+)\}/g, (match, name: string) => values[name] ?? match);
}

/**
 * A toast. A role change writes its notices in its own transaction and then
 * re-renders Users & roles, which takes ~20 s from Cairo to the Frankfurt
 * database (seconds in production), so the wait is generous.
 */
async function toast(page: Page, text: string) {
  await expect(page.getByText(text, { exact: true }).first()).toBeVisible({ timeout: 60_000 });
}

/**
 * Starts watching for a toast *before* the click that causes it: an info
 * toast lives ~6 s (docs/04 §14.2), and a slow redirect could otherwise
 * outlast it before the test starts looking.
 */
function watchToast(page: Page, text: string): Promise<void> {
  return page.getByText(text, { exact: true }).first().waitFor({ state: "visible", timeout: 90_000 });
}

test("Sign out of all other devices: the other browser is signed out on its next click, with the reason; this one stays @write", async ({ page, browser, appLocale, msg, baseURL, e2eTag }, testInfo) => {
  signUpProjectOnly(testInfo);
  assertSafeToWrite("e2e: account sessions fixture");

  const email = e2eEmail(e2eTag, "devices");
  await signUp(page, appLocale, { firstName: "Two", lastName: `Devices ${nameTag(e2eTag)}`, email });

  // A second browser, signed in to the same account.
  const otherContext = await browser.newContext({ ...testInfo.project.use });
  try {
    const other = await otherContext.newPage();
    await signInWith(other, appLocale, email);

    await page.goto(`/${appLocale}/account?tab=security`);
    await page.getByRole("button", { name: msg("Account.sessions.button"), exact: true }).click();
    await openDialog(page).getByRole("button", { name: msg("Account.sessions.confirm"), exact: true }).click();
    await toast(page, msg("Account.sessions.done"));

    // The other browser's next click: signed out on the server, told why.
    await other.goto(`/${appLocale}/account`);
    await other.waitForURL(new RegExp(`/${appLocale}/login\\?reason=signedOutEverywhere$`));
    await expect(other.getByText(msg("Auth.sessionEnded.signedOutEverywhere"), { exact: true })).toBeVisible();
    // And it stays signed out: the account page sends it to sign-in, no reason.
    await other.goto(`/${appLocale}/account`);
    await other.waitForURL((url) => url.pathname === `/${appLocale}/login`);

    // This browser is untouched.
    await page.reload();
    await expect(page).toHaveURL(`${baseURL}/${appLocale}/account?tab=security`);
    await expectHealthy(page, appLocale);

    // Signing in again afterwards is a new session: the cut-off does not touch it.
    await signInWith(other, appLocale, email);
    await other.goto(`/${appLocale}/account`);
    await expect(other).toHaveURL(`${baseURL}/${appLocale}/account`);
  } finally {
    await otherContext.close();
  }
});

test("a demoted manager sees the role notice, a deactivated one lands home with the notice, and an Owner removes them @write", async ({ page, as, appLocale, msg, baseURL, e2eTag }, testInfo) => {
  signUpProjectOnly(testInfo);
  assertSafeToWrite("e2e: access change fixture");
  // Two accounts and six writes, each ~20 s from Cairo to Frankfurt (the assistants spec's precedent).
  test.setTimeout(10 * 60_000);

  const email = e2eEmail(e2eTag, "former");
  const lastName = `Former ${nameTag(e2eTag)}`;
  await signUp(page, appLocale, { firstName: "Access", lastName, email });

  // The membership goes straight in; deleting this e2e account (the fixture,
  // pass or fail) cascades it, its notices with it.
  const db = new PrismaClient();
  try {
    const me = await db.user.findUniqueOrThrow({ where: { email }, select: { id: true } });
    const downtown = await db.center.findFirstOrThrow({ where: { name: SEED.downtown }, select: { id: true } });
    await db.membership.create({ data: { userId: me.id, centerId: downtown.id, role: "MANAGER", joinedAt: new Date() } });
  } finally {
    await db.$disconnect();
  }
  const name = `Access ${lastName}`;

  // The new manager opens Users & roles.
  await page.goto(`/${appLocale}/settings/staff`);
  await expect(page).toHaveURL(`${baseURL}/${appLocale}/settings/staff`);

  // The Owner demotes them to Receptionist.
  const owner = await as("owner");
  await selectBranch(owner, appLocale);
  await owner.goto(`/${appLocale}/settings/staff`);
  const row = rowWith(owner, name);
  await choose(row, msg("Staff.columns.role"), msg("Roles.RECEPTIONIST"));
  await row.getByRole("button", { name: msg("Settings.common.save"), exact: true }).click();
  await toast(owner, msg("Toasts.memberRoleChanged"));

  // Their next click: a page a receptionist cannot open goes to the Dashboard, with the notice.
  const roleNotice = watchToast(
    page,
    selectArm(appLocale, "Notifications.kinds.ACCESS_CHANGED", "role", { branch: SEED.downtown, role: msg("Roles.RECEPTIONIST") }),
  );
  await page.goto(`/${appLocale}/settings/staff`);
  await page.waitForURL(`${baseURL}/${appLocale}/dashboard`);
  await roleNotice;
  await expectHealthy(page, appLocale);

  // Remove is offered only once they are deactivated.
  await owner.reload();
  await expect(rowWith(owner, name).getByRole("button", { name: msg("Staff.remove"), exact: true })).toHaveCount(0);
  await rowWith(owner, name).getByRole("button", { name: msg("Settings.common.deactivate"), exact: true }).click();
  await openDialog(owner).getByRole("button", { name: msg("Settings.common.deactivate"), exact: true }).click();
  await toast(owner, msg("Toasts.memberDeactivated"));

  // Their next click lands them at home — never an error page — with the notice.
  const removedNotice = watchToast(page, selectArm(appLocale, "Notifications.kinds.ACCESS_CHANGED", "other", { branch: SEED.downtown }));
  await page.goto(`/${appLocale}/dashboard`);
  await page.waitForURL((url) => !url.pathname.endsWith("/dashboard"));
  await removedNotice;
  await expectHealthy(page, appLocale);

  // The Owner removes them: the confirmation names the person and the branch, and the row goes.
  await owner.reload();
  await rowWith(owner, name).getByRole("button", { name: msg("Staff.remove"), exact: true }).click();
  const dialog = openDialog(owner);
  await expect(dialog.getByRole("heading", { name: new RegExp(`${escapeRegExp(name)}.*${escapeRegExp(SEED.downtown)}`) })).toBeVisible();
  await dialog.getByRole("button", { name: msg("Staff.remove"), exact: true }).click();
  await toast(owner, msg("Toasts.memberRemoved"));
  await owner.reload();
  await expect(owner.getByText(name, { exact: true })).toHaveCount(0);
});
