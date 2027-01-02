import { PrismaClient } from "@prisma/client";
import type { Page } from "@playwright/test";

import { formatDay, formatFullDate, formatTime } from "../lib/format";
import { assertSafeToWrite } from "../scripts/lib/env";
import { e2eEmail, nameTag } from "../scripts/lib/e2e-users";

import { SEED, uniqueTag } from "./support/accounts";
import { expect, expectHealthy, test } from "./support/fixtures";
import { t, tPattern, type AppLocale } from "./support/i18n";
import { E2E_PASSWORD, acceptTerms, e2ePhone, signUp, signUpProjectOnly, skipPhoneStep } from "./support/signup";
import { choose, dayFromToday, expectToast, field, fillNamePair, openDialog, pickDate, rowWith, selectBranch, SYSTEM_NAME } from "./support/ui";

/**
 * Journey 2 — the owner (SYS Part A): an organization with two branches, the
 * branch switcher, every settings screen, the permissions matrix (owner
 * only), staff invitations and branch access.
 */

/** Opens a settings row's edit form and deletes it through the two-step confirmation. */
async function deleteRow(page: Page, name: string, msg: (key: string) => string) {
  await rowWith(page, name).getByRole("button", { name: msg("Settings.common.edit"), exact: true }).click();
  // In edit mode the name is an input's value, so find the row by its form.
  const editing = page.getByRole("listitem").filter({ has: page.getByRole("button", { name: msg("Settings.common.save"), exact: true }) }).first();
  await editing.getByRole("button", { name: msg("Settings.common.delete"), exact: true }).click();
  await editing.getByRole("button", { name: msg("Settings.common.deleteYes"), exact: true }).click();
  await expect(page.getByText(name)).toHaveCount(0);
}

const SETTINGS = [
  ["/settings", "general"],
  ["/settings/rooms", "rooms"],
  ["/settings/payment-methods", "paymentMethods"],
  ["/settings/terms", "terms"],
  ["/settings/catalog", "catalog"],
  ["/settings/card", "card"],
  ["/settings/branding", "branding"],
  ["/settings/permissions", "permissions"],
  ["/settings/staff", "staff"],
  // AA14 (U2).
  ["/settings/hours", "hours"],
  // GO4 (OD-4): the Owner's own.
  ["/settings/export", "export"],
] as const;

// AA14 (A3): an Owner has one signature for the whole center; a sibling branch only shows it.
test("an Owner's signature is one row, used at every branch; Users & Roles lists them at the sibling", async ({ as, appLocale, msg }) => {
  const page = await as("owner");
  // Account opens inside the branch they work in; with none chosen it sends them to choose one.
  await selectBranch(page, appLocale);
  await page.goto(`/${appLocale}/account?tab=signature`);
  await expectHealthy(page, appLocale);
  await expect(page.getByText(tPattern(appLocale, "Signatures.owner.usedAcross")).first()).toBeVisible();
  await selectBranch(page, appLocale, SEED.nasrCity);
  await page.goto(`/${appLocale}/settings/staff`);
  await expectHealthy(page, appLocale);
  await expect(page.getByText(msg("Staff.otherOwners.title"), { exact: true })).toBeVisible();
});

// AA14 (U2): a special day is added, listed and deleted; the week editor copies one day to the others
// (nothing is saved there). No session is cancelled by either.
test("@write Opening hours: a special day comes and goes; Copy to all days fills the week", async ({ as, appLocale, msg }) => {
  assertSafeToWrite("e2e: opening hours");
  const db = new PrismaClient();
  const note = `e2e ${uniqueTag().toLowerCase()}`;
  const rows = () => db.branchHoursException.count({ where: { note } });
  try {
    const page = await as("owner");
    await selectBranch(page, appLocale);
    await page.goto(`/${appLocale}/settings/hours`);
    await expectHealthy(page, appLocale);

    await page.locator("#hours-6-opens").click();
    await page.getByRole("option", { name: formatTime("09:00", appLocale), exact: true }).click();
    // Named by its day since UI1 ("Copy Saturday's hours to all days"); the first row is Saturday, day 6.
    const copy = page.getByRole("button", { name: tPattern(appLocale, "Settings.hours.copyAllFrom") });
    await copy.first().click();
    await expect(page.locator("#hours-0-opens")).toContainText(formatTime("09:00", appLocale));

    await page.goto(`/${appLocale}/settings/hours`);
    await page.getByRole("button", { name: msg("Settings.hours.addSpecial"), exact: true }).first().click();
    const dialog = openDialog(page);
    const day = dayFromToday(26);
    const cell = dialog.getByRole("gridcell", { name: formatFullDate(day, appLocale), exact: true });
    if (!(await cell.isVisible())) await dialog.getByRole("button", { name: t(appLocale, "Shared.calendar.nextMonth") }).click();
    await cell.click();
    await dialog.locator("#special-opens").click();
    await page.getByRole("option", { name: formatTime("00:00", appLocale), exact: true }).click();
    await dialog.locator("#special-closes").click();
    await page.getByRole("option", { name: formatTime("23:45", appLocale), exact: true }).click();
    await dialog.locator("#special-note").fill(note);
    await dialog.getByRole("button", { name: msg("Settings.hours.save"), exact: true }).click();
    await expect.poll(rows, { message: "the special day is saved" }).toBe(1);
    await expect(page.getByText(note, { exact: false }).first()).toBeVisible();

    await page.getByRole("button", { name: t(appLocale, "Settings.hours.deleteNamed", { date: formatDay(day, appLocale) }) }).click();
    await openDialog(page).getByRole("button", { name: msg("Settings.hours.delete"), exact: true }).click();
    await expect.poll(rows, { message: "and deleted" }).toBe(0);
  } finally {
    try {
      await db.branchHoursException.deleteMany({ where: { note } });
    } finally {
      await db.$disconnect();
    }
  }
});

// U5: Settings → Branches is gone — only a platform admin manages branches.
test("every settings screen renders, and its sub-nav lists all eleven (no Branches)", async ({ as, appLocale, msg }) => {
  const page = await as("owner");
  await selectBranch(page, appLocale);
  for (const [route] of SETTINGS) {
    await page.goto(`/${appLocale}${route}`);
    await expect(page, `${route} must not bounce`).toHaveURL(new RegExp(`/${appLocale}${route}$`));
    await expectHealthy(page, appLocale);
  }
  const subNav = page.getByRole("navigation", { name: msg("Settings.nav.label") });
  for (const [, key] of SETTINGS) {
    await expect(subNav.getByRole("link", { name: msg(`Settings.nav.${key}`), exact: true })).toBeVisible();
  }
  await expect(subNav.getByRole("link")).toHaveCount(SETTINGS.length);
  // The old URL is no settings screen any more.
  await page.goto(`/${appLocale}/settings/branches`);
  await expect(page.getByRole("navigation", { name: msg("Settings.nav.label") })).toHaveCount(0);
  // The permission matrix: every matrix role is a column, every action a row.
  await page.goto(`/${appLocale}/settings/permissions`);
  await expect(page.getByRole("button", { name: msg("Settings.permissions.saveMatrix") })).toBeVisible();
  await expect(page.getByRole("checkbox").first()).toBeVisible();
  // The owner-only branch access card sits on Users & roles.
  await page.goto(`/${appLocale}/settings/staff`);
  await expect(page.getByText(msg("Staff.branchGrants.title"), { exact: true })).toBeVisible();
});

// AA4 (T11, D-AA4-6): "Where we teach it" on a picked subject. Geography: no
// seeded class teaches it at Downtown, so limiting it is never refused.
test("@write Settings → Catalog: a subject limited to one grade leaves the class dialog elsewhere; everywhere again after", async ({ as, appLocale, msg }) => {
  const page = await as("owner");
  await selectBranch(page, appLocale);
  const subject = appLocale === "ar" ? "الجغرافيا" : "Geography";
  // AA13 (D-AA13-3): a branch's catalog names come in the page's language, whatever the account
  // remembers — one e2e account serves both locales, so a name in the other one is a failure.
  const ar = appLocale === "ar";
  const subjectName = ar ? /^الجغرافيا$/ : /^Geography$/;
  const gradeOne = ar ? /^الصف الأول$/ : /^Grade 1$/;
  const gradeTwelve = ar ? /^الصف الثاني عشر$/ : /^Grade 12$/;
  const setWhere = async (mode: "all" | "chosen") => {
    await page.goto(`/${appLocale}/settings/catalog`);
    await rowWith(page, subject).getByRole("button", { name: msg("Settings.common.edit"), exact: true }).click();
    const editing = page.getByRole("listitem").filter({ has: page.getByRole("button", { name: msg("Settings.common.save"), exact: true }) }).first();
    await choose(editing, msg("Settings.catalog.scope.label"), msg(`Settings.catalog.scope.${mode}`));
    if (mode === "chosen") {
      const box = editing.getByRole("checkbox", { name: gradeTwelve, exact: true });
      if (!(await box.isChecked())) await box.click();
    }
    await editing.getByRole("button", { name: msg("Settings.common.save"), exact: true }).click();
    await expect(page.getByRole("button", { name: msg("Settings.common.save"), exact: true })).toHaveCount(0);
  };
  /** Whether a new class here may be Geography in `grade`. */
  const offeredIn = async (grade: RegExp) => {
    await page.goto(`/${appLocale}/classes`);
    await page.getByRole("button", { name: msg("Classes.add"), exact: true }).click();
    const dialog = openDialog(page);
    await choose(dialog, msg("CatalogPicker.educationSystem"), SYSTEM_NAME.egyptian);
    await choose(dialog, msg("CatalogPicker.grade"), grade);
    await dialog.getByLabel(field(msg("CatalogPicker.subject"))).first().click();
    await expect(page.getByRole("option").first()).toBeVisible();
    return (await page.getByRole("option", { name: subjectName }).count()) > 0;
  };
  try {
    await setWhere("chosen");
    await expect(rowWith(page, subject)).toContainText(ar ? "الصف الثاني عشر" : "Grade 12");
    expect(await offeredIn(gradeTwelve), "offered in the chosen grade").toBe(true);
    expect(await offeredIn(gradeOne), "not offered in another grade").toBe(false);
  } finally {
    await setWhere("all");
  }
  expect(await offeredIn(gradeOne), "everywhere again").toBe(true);
});

// AA4 (T20, D-AA4-10): the default cut left Settings → General.
test("the default price and cut are per education system on Settings → Catalog, not on General", async ({ as, appLocale, msg }) => {
  const page = await as("owner");
  await selectBranch(page, appLocale);
  await page.goto(`/${appLocale}/settings`);
  await expectHealthy(page, appLocale);
  await expect(page.locator("[name=defaultShareType], [name=shareValue]")).toHaveCount(0);
  await page.goto(`/${appLocale}/settings/catalog`);
  await rowWith(page, "IGCSE").getByRole("button", { name: msg("Settings.common.edit"), exact: true }).click();
  await expect(page.getByLabel(field(msg("Settings.catalog.fields.defaultPrice")))).toHaveValue(/^240/);
  await expect(page.locator("[id$='-shareValue']")).toHaveValue("20");
});

test("a manager is refused the owner-only permissions matrix, by nav and by URL", async ({ as, appLocale, msg }) => {
  const page = await as("manager");
  await page.goto(`/${appLocale}/settings`);
  const subNav = page.getByRole("navigation", { name: msg("Settings.nav.label") });
  await expect(subNav.getByRole("link", { name: msg("Settings.nav.permissions"), exact: true })).toHaveCount(0);
  await page.goto(`/${appLocale}/settings/permissions`);
  await expect(page).not.toHaveURL(/\/settings\/permissions$/);
});

test("@write general settings save as they are (late threshold, both windows; Z3: no conflict-policy control any more)", async ({ as, appLocale, msg }) => {
  const page = await as("owner");
  await selectBranch(page, appLocale);
  await page.goto(`/${appLocale}/settings`);
  // Z3 (D-Z03 item 4): conflicts always warn — the scheduling-conflicts card is gone from General.
  await expect(page.locator(`input[name="scheduleConflictPolicy"]`)).toHaveCount(0);
  await expect(page.getByLabel(msg("Settings.general.lateThreshold"))).toBeVisible();
  // U6: two windows, each with its cap.
  await expect(page.getByLabel(msg("Settings.general.visibilityCenter.label"))).toHaveAttribute("max", "365");
  await expect(page.getByLabel(msg("Settings.general.visibilityTeacher.label"))).toHaveAttribute("max", "30");
  await page.getByRole("button", { name: msg("Settings.common.save"), exact: true }).first().click();
  await expect(page.getByText(msg("Settings.common.saved"))).toBeVisible();
});

test("@write payment method: add, deactivate, activate, delete", async ({ as, appLocale, msg }) => {
  const page = await as("owner");
  await selectBranch(page, appLocale);
  const name = `${uniqueTag()} Pay`;
  await page.goto(`/${appLocale}/settings/payment-methods`);
  await page.getByRole("button", { name: msg("Settings.common.add"), exact: true }).click();
  const dialog = openDialog(page);
  await dialog.getByLabel(msg("Settings.paymentMethods.fields.name"), { exact: true }).fill(name);
  await dialog.getByRole("button", { name: msg("Settings.common.add"), exact: true }).click();
  await expect(dialog).toBeHidden();

  const row = rowWith(page, name);
  await expect(row).toContainText(msg("Settings.common.active"));
  await row.getByRole("button", { name: msg("Settings.common.deactivate"), exact: true }).click();
  // DES: deactivating asks first — confirm it in the dialog.
  await openDialog(page).getByRole("button", { name: msg("Settings.common.deactivate"), exact: true }).click();
  await expect(rowWith(page, name)).toContainText(msg("Settings.common.inactive"));
  await rowWith(page, name).getByRole("button", { name: msg("Settings.common.activate"), exact: true }).click();
  await expect(rowWith(page, name)).toContainText(msg("Settings.common.active"));

  await deleteRow(page, name, msg);
});

test("@write term: add a preset with dates, then delete it", async ({ as, appLocale, msg }) => {
  const page = await as("owner");
  await selectBranch(page, appLocale);
  const name = `${uniqueTag()} Term`;
  await page.goto(`/${appLocale}/settings/terms`);
  await page.getByRole("button", { name: msg("Settings.common.add"), exact: true }).click();
  const dialog = openDialog(page);
  await dialog.getByLabel(msg("Settings.terms.fields.name"), { exact: true }).fill(name);
  await pickDate(dialog, appLocale, msg("Settings.terms.fields.startDate"), dayFromToday(1));
  await pickDate(dialog, appLocale, msg("Settings.terms.fields.endDate"), dayFromToday(30));
  await dialog.getByRole("button", { name: msg("Settings.common.add"), exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(rowWith(page, name)).toBeVisible();

  await deleteRow(page, name, msg);
});

test("@write room: add one, then delete it", async ({ as, appLocale, msg }) => {
  const page = await as("owner");
  await selectBranch(page, appLocale);
  const name = `${uniqueTag()} Room`;
  await page.goto(`/${appLocale}/settings/rooms`);
  // T3: rooms add and edit in a dialog, "Can be combined with" included.
  await page.getByRole("button", { name: msg("Settings.rooms.addButton"), exact: true }).click();
  const dialog = openDialog(page);
  await dialog.getByLabel(field(msg("Settings.rooms.fields.name"))).first().fill(name);
  await dialog.getByLabel(field(msg("Settings.rooms.fields.capacity"))).first().fill("12");
  await dialog.getByRole("button", { name: msg("Settings.common.add"), exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(rowWith(page, name)).toBeVisible();

  // The row's own Delete asks first, in a dialog.
  await rowWith(page, name).getByRole("button", { name: msg("Settings.common.delete"), exact: true }).click();
  await openDialog(page).getByRole("button", { name: msg("Settings.common.deleteYes"), exact: true }).click();
  await expect(page.getByText(name)).toHaveCount(0);
});

/** Users & roles → invite `email` as a Receptionist at the active branch; returns the accept link. */
async function inviteReceptionist(page: Page, appLocale: AppLocale, email: string): Promise<string> {
  const msg = (key: string) => t(appLocale, key);
  await page.goto(`/${appLocale}/settings/staff`);
  await page.getByLabel(field(msg("Staff.fields.email"))).first().fill(email);
  await page.getByRole("combobox", { name: field(msg("Staff.fields.role")) }).first().click();
  await page.getByRole("option", { name: msg("Roles.RECEPTIONIST"), exact: true }).click();
  await page.getByRole("button", { name: msg("Staff.sendInvite"), exact: true }).click();
  await expect(page.getByText(msg("Staff.inviteCreated"))).toBeVisible();
  const link = page.getByLabel(msg("Staff.inviteLinkLabel"));
  await expect(link).toHaveValue(/\/invite\//);
  return link.inputValue();
}

// Y3 (D-Y03): the invite journey — a guest registers straight into the role
// (no "I'm joining as"), and an already-signed-in invitee is accepted on load.
test("@write invite journey: a guest registers from the link with no intent cards and lands in the branch as its role", async ({ as, appLocale, msg, browser, e2eTag }, testInfo) => {
  signUpProjectOnly(testInfo);
  assertSafeToWrite("e2e: invite journey");
  const owner = await as("owner");
  await selectBranch(owner, appLocale, SEED.downtown);
  const email = e2eEmail(e2eTag, "invited");
  const link = await inviteReceptionist(owner, appLocale, email);

  const guestContext = await browser.newContext({ ...testInfo.project.use });
  try {
    const guest = await guestContext.newPage();
    await guest.goto(link);
    await guest.getByRole("link", { name: msg("Auth.invite.createAccount"), exact: true }).click();
    await guest.waitForURL(/\/register\?invite=/);

    // The invitation replaces "I'm joining as"; its email is fixed.
    await expect(guest.locator('input[name="signupIntent"]')).toHaveCount(0);
    await expect(guest.getByText(msg("Auth.register.joining", { branch: SEED.downtown, role: msg("Roles.RECEPTIONIST") }))).toBeVisible();
    const emailField = guest.getByLabel(msg("Auth.fields.email"), { exact: true });
    await expect(emailField).toHaveValue(email);
    await expect(emailField).toHaveAttribute("readonly", "");

    // Z12: both names (the English one letters only).
    await fillNamePair(guest, { first: "Invited", last: `Receptionist ${nameTag(e2eTag)}` });
    // Z13 (D-Z13): the account's phone is required on every sign-up.
    await guest.getByLabel(msg("Auth.fields.phone"), { exact: true }).fill(e2ePhone());
    await guest.getByLabel(msg("Auth.fields.password"), { exact: true }).fill(E2E_PASSWORD);
    await guest.getByLabel(msg("Auth.fields.confirmPassword"), { exact: true }).fill(E2E_PASSWORD);
    await acceptTerms(guest, appLocale); // GO1: invited staff agree too; nobody asks them their age
    const toast = guest
      .getByText(msg("Auth.invite.acceptedToast", { role: msg("Roles.RECEPTIONIST"), branch: SEED.downtown }), { exact: true })
      .first()
      .waitFor({ state: "visible", timeout: 120_000 });
    await guest.getByRole("button", { name: msg("Auth.register.submit"), exact: true }).click();
    await toast;
    await skipPhoneStep(guest, appLocale); // GO2: only while phone codes are on
    await guest.waitForURL(new RegExp(`/${appLocale}/dashboard$`), { timeout: 120_000 });
    await expectHealthy(guest, appLocale);

    // Single use: the link now says it was accepted.
    await guest.goto(link);
    await expect(guest.getByText(msg("Auth.errors.inviteAlreadyAccepted")).first()).toBeVisible();
  } finally {
    await guestContext.close();
  }
});

test("@write invite journey: an invitee already signed in with the invited email is accepted on load", async ({ as, page, appLocale, msg, e2eTag }, testInfo) => {
  signUpProjectOnly(testInfo);
  assertSafeToWrite("e2e: invite journey (signed in)");
  const email = e2eEmail(e2eTag, "joiner");
  await signUp(page, appLocale, { firstName: "Signed", lastName: `In ${nameTag(e2eTag)}`, email });

  const owner = await as("owner");
  await selectBranch(owner, appLocale, SEED.downtown);
  const link = await inviteReceptionist(owner, appLocale, email);

  // Opening the link is all it takes: the page posts the accept once loaded.
  const toast = page
    .getByText(msg("Auth.invite.acceptedToast", { role: msg("Roles.RECEPTIONIST"), branch: SEED.downtown }), { exact: true })
    .first()
    .waitFor({ state: "visible", timeout: 120_000 });
  await page.goto(link);
  await toast;
  await skipPhoneStep(page, appLocale); // GO2: only while phone codes are on
  await page.waitForURL(new RegExp(`/${appLocale}/dashboard$`), { timeout: 120_000 });
  await expectHealthy(page, appLocale);
  await expect(page.getByRole("button", { name: msg("Auth.invite.accept"), exact: true })).toHaveCount(0);
});

test("@write staff: invite a receptionist by email, then revoke the invitation", async ({ as, appLocale, msg }) => {
  const page = await as("owner");
  await selectBranch(page, appLocale);
  const email = `${uniqueTag("e2e").toLowerCase()}-staff@example.com`;
  await page.goto(`/${appLocale}/settings/staff`);
  await page.getByLabel(field(msg("Staff.fields.email"))).first().fill(email);
  await page.getByRole("combobox", { name: field(msg("Staff.fields.role")) }).first().click();
  await page.getByRole("option", { name: msg("Roles.RECEPTIONIST"), exact: true }).click();
  await page.getByRole("button", { name: msg("Staff.sendInvite"), exact: true }).click();
  await expect(page.getByText(msg("Staff.inviteCreated"))).toBeVisible();
  await expect(page.getByLabel(msg("Staff.inviteLinkLabel"))).toHaveValue(/\/invite\//);

  // TEACHER is never offered here (R9): teachers are added on the Teachers page.
  await page.getByRole("combobox", { name: field(msg("Staff.fields.role")) }).first().click();
  await expect(page.getByRole("option", { name: msg("Roles.RECEPTIONIST"), exact: true })).toBeVisible();
  await expect(page.getByRole("option", { name: msg("Roles.TEACHER"), exact: true })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("listbox")).toHaveCount(0);

  const pending = rowWith(page, email);
  await expect(pending).toBeVisible();
  await pending.getByRole("button", { name: msg("Staff.revoke"), exact: true }).click();
  // DES: revoking asks first (the one behaviour change) — confirm it.
  await openDialog(page).getByRole("button", { name: msg("Staff.revoke"), exact: true }).click();
  await expectToast(page, msg("Staff.toast.invitationRevoked"));
  await expect(page.getByText(email)).toHaveCount(0);
});
