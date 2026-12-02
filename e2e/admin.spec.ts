import { PrismaClient } from "@prisma/client";
import { createClient } from "@supabase/supabase-js";

import { formatDay } from "@/lib/format";

import { deleteAuditRows } from "../scripts/lib/audit-maintenance";
import { assertSafeToWrite } from "../scripts/lib/env";
import { e2eEmail } from "../scripts/lib/e2e-users";

import { uniqueTag } from "./support/accounts";
import { expect, expectHealthy, test } from "./support/fixtures";
import { tPattern } from "./support/i18n";
import { E2E_PASSWORD, signInWith } from "./support/signup";
import { dayFromToday, field, openDialog, pickDate } from "./support/ui";

/**
 * Journey 1 — the platform admin (SYS Part A): provision a branch (and the
 * one-branch organization it creates), move it through its lifecycle,
 * override its two visibility windows, open its support view (audited), read the
 * platform KPIs and manage the global catalog.
 */

test("platform KPIs and the centre list render", async ({ as, appLocale, msg }) => {
  const page = await as("admin");
  await page.goto(`/${appLocale}/admin/platform`);
  await expectHealthy(page, appLocale);
  await page.goto(`/${appLocale}/admin/centers`);
  await expectHealthy(page, appLocale);
  await expect(page.getByText(msg("AdminCenters.create.title"), { exact: true })).toBeVisible();
});

test("@write provision a branch, move it ONBOARDING → ACTIVE → ARCHIVED, override its windows", async ({ as, appLocale, msg }) => {
  const page = await as("admin");
  const tag = uniqueTag("e2e").toLowerCase();
  const name = `E2E Branch ${tag}`;

  await page.goto(`/${appLocale}/admin/centers`);
  await page.getByLabel(msg("AdminCenters.create.fields.name"), { exact: true }).fill(name);
  await page.getByLabel(msg("AdminCenters.create.fields.slug"), { exact: true }).fill(tag);
  await page.getByLabel(msg("AdminCenters.create.fields.ownerEmail"), { exact: true }).fill(`${tag}-owner@example.com`);
  await page.getByRole("button", { name: msg("AdminCenters.create.submit"), exact: true }).click();
  await expect(page.getByText(msg("AdminCenters.create.created"))).toBeVisible();
  await expect(page.getByLabel(msg("AdminCenters.create.inviteLinkLabel"))).toHaveValue(/\/invite\//);

  // The new branch is listed; open its support view (it starts ONBOARDING).
  await page.getByRole("link", { name, exact: true }).click();
  await expect(page).toHaveURL(/\/admin\/centers\/[0-9a-f-]+$/);
  await expectHealthy(page, appLocale);
  await expect(page.getByText(msg("AdminCenters.lifecycle.ONBOARDING")).first()).toBeVisible();

  // Every visit writes a support-access audit row — it shows under Recent activity.
  await expect(page.getByText(msg("AdminCenters.detail.auditEmpty"))).toHaveCount(0);

  const moveTo = async (state: "ACTIVE" | "ARCHIVED") => {
    await page.getByLabel(msg("AdminCenters.lifecycleTransitionLabel"), { exact: true }).click();
    await page.getByRole("option", { name: msg(`AdminCenters.lifecycle.${state}`), exact: true }).click();
    const submit = page.getByRole("button", { name: msg("AdminCenters.lifecycleTransitionSubmit"), exact: true });
    if (state === "ARCHIVED") {
      // Terminal: the button waits for an explicit "this is final" tick (SYS).
      await expect(submit).toBeDisabled();
      await page.getByRole("checkbox", { name: msg("AdminCenters.archiveConfirm") }).check();
    }
    await submit.click();
    // ARCHIVED is terminal: the form is replaced by the "final" notice instead of a saved message.
    await expect(
      page.getByText(msg(state === "ARCHIVED" ? "AdminCenters.lifecycleTerminal" : "AdminCenters.lifecycleTransitionSaved")),
    ).toBeVisible();
    await expect(page.getByText(msg(`AdminCenters.lifecycle.${state}`)).first()).toBeVisible();
  };
  await moveTo("ACTIVE");

  await page.getByLabel(msg("AdminCenters.detail.visibilityCenter.label"), { exact: true }).fill("200");
  await page.getByLabel(msg("AdminCenters.detail.visibilityTeacher.label"), { exact: true }).fill("20");
  await page.getByRole("button", { name: msg("AdminCenters.detail.saveVisibility"), exact: true }).click();
  await expect(page.getByText(msg("AdminCenters.detail.visibilitySaved"))).toBeVisible();
  await page.reload();
  await expect(page.getByLabel(msg("AdminCenters.detail.visibilityCenter.label"), { exact: true })).toHaveValue("200");
  await expect(page.getByLabel(msg("AdminCenters.detail.visibilityTeacher.label"), { exact: true })).toHaveValue("20");

  // Clean up the only way a branch can be: ARCHIVED is terminal.
  await moveTo("ARCHIVED");
  await expect(page.getByText(msg("AdminCenters.lifecycleTerminal"))).toBeVisible();
});

test("@write the global catalog: add a subject, find it, delete it", async ({ as, appLocale, msg }) => {
  const page = await as("admin");
  const tag = uniqueTag("E2E");
  await page.goto(`/${appLocale}/admin/catalog`);
  await expectHealthy(page, appLocale);

  await page.getByRole("tab", { name: new RegExp(msg("AdminCatalog.tabs.subject")) }).click();
  await page.getByRole("button", { name: msg("AdminCatalog.add"), exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  // The dialog is centred in both directions at desktop width (SYS: RTL fix).
  const viewport = page.viewportSize();
  if (viewport && viewport.width >= 640) {
    const box = await dialog.boundingBox();
    expect(box && Math.abs(box.x + box.width / 2 - viewport.width / 2)).toBeLessThan(4);
  }
  await dialog.getByLabel(msg("AdminCatalog.fields.nameEn"), { exact: true }).fill(`${tag} Subject`);
  await dialog.getByLabel(msg("AdminCatalog.fields.nameAr"), { exact: true }).fill(`مادة ${tag}`);
  await dialog.getByRole("button", { name: msg("AdminCatalog.add"), exact: true }).click();
  await expect(dialog).toBeHidden();

  await page.getByRole("searchbox", { name: msg("AdminCatalog.search") }).or(page.getByLabel(msg("AdminCatalog.search"))).first().fill(tag);
  const entry = page.getByRole("listitem").filter({ hasText: `${tag} Subject` }).first();
  await expect(entry).toBeVisible();
  await entry.getByRole("button", { name: msg("AdminCatalog.delete"), exact: true }).click();
  await page.getByRole("button", { name: msg("AdminCatalog.deleteYes"), exact: true }).click();
  await expect(page.getByText(`${tag} Subject`)).toHaveCount(0);
});

// U5: only a platform admin creates, edits, pauses, deletes and restores a branch.
test("@write branch tools: add with copy setup, edit, pause (preview), end the pause, delete by name, restore", async ({ as, appLocale, msg }) => {
  const page = await as("admin");
  const tag = uniqueTag("e2e").toLowerCase();
  const orgName = `E2E Org ${tag}`;
  const mainName = `E2E Main ${tag}`;
  const secondName = `E2E Second ${tag}`;

  // A new organization allowed two branches…
  await page.goto(`/${appLocale}/admin/centers`);
  await page.getByLabel(msg("AdminCenters.create.fields.organizationName"), { exact: true }).fill(orgName);
  await page.getByLabel(msg("AdminCenters.create.fields.maxBranches"), { exact: true }).fill("2");
  await page.getByLabel(msg("AdminCenters.create.fields.name"), { exact: true }).fill(mainName);
  await page.getByLabel(msg("AdminCenters.create.fields.slug"), { exact: true }).fill(`${tag}-main`);
  await page.getByLabel(msg("AdminCenters.create.fields.ownerEmail"), { exact: true }).fill(`${tag}-owner@example.com`);
  await page.getByRole("button", { name: msg("AdminCenters.create.submit"), exact: true }).click();
  await expect(page.getByText(msg("AdminCenters.create.created"))).toBeVisible();

  // …and a second branch added to it, copying the first one's setup.
  await page.reload();
  await page.getByRole("button", { name: msg("AdminCenters.create.modeExisting"), exact: true }).click();
  await page.getByLabel(field(msg("AdminCenters.create.fields.organization"))).first().fill(orgName);
  await page.getByRole("option", { name: new RegExp(orgName) }).first().click();
  await expect(page.getByText(msg("AdminCenters.create.copySetup.neverCopied"))).toBeVisible();
  await expect(page.getByRole("checkbox", { name: new RegExp(msg("AdminCenters.create.copySetup.keys.catalog.label")) })).toBeChecked();
  await page.getByLabel(msg("AdminCenters.create.fields.name"), { exact: true }).fill(secondName);
  await page.getByLabel(msg("AdminCenters.create.fields.slug"), { exact: true }).fill(`${tag}-second`);
  await page.getByRole("button", { name: msg("AdminCenters.create.submitExisting"), exact: true }).click();
  await expect(page.getByText(msg("AdminCenters.create.branchAdded"))).toBeVisible();

  // Edit: the names and colour (the slug stays).
  await page.reload();
  await page.getByRole("link", { name: secondName, exact: true }).click();
  await expect(page).toHaveURL(/\/admin\/centers\/[0-9a-f-]+$/);
  await expectHealthy(page, appLocale);
  const edited = `${secondName} edited`;
  await page.getByLabel(msg("AdminBranches.edit.name"), { exact: true }).fill(edited);
  await page.getByRole("button", { name: msg("AdminBranches.edit.save"), exact: true }).click();
  await expect(page.getByText(msg("AdminBranches.edit.saved"))).toBeVisible();

  // Pause: preview first, then confirm; then end it early.
  await pickDate(page, appLocale, msg("AdminBranches.pause.start"), dayFromToday(1));
  // The first calendar must finish closing, or the second pick sees its day cells too.
  await expect(page.getByRole("grid")).toHaveCount(0);
  await pickDate(page, appLocale, msg("AdminBranches.pause.end"), dayFromToday(3));
  await page.getByRole("button", { name: msg("AdminBranches.pause.preview"), exact: true }).click();
  await expect(page.getByText(msg("AdminBranches.pause.previewTitle"))).toBeVisible();
  await page.getByRole("button", { name: msg("AdminBranches.pause.confirm"), exact: true }).click();
  const endNow = page.getByRole("button", { name: msg("AdminBranches.pause.endNow"), exact: true });
  await expect(endNow).toBeVisible();
  await endNow.click();
  await openDialog(page).getByRole("button", { name: msg("AdminBranches.pause.endNow"), exact: true }).click();
  await expect(page.getByText(tPattern(appLocale, "AdminBranches.pause.ended"))).toBeVisible();

  // Delete: the button waits for the branch's name, typed exactly.
  await page.reload();
  await page.getByRole("button", { name: msg("AdminBranches.delete.open"), exact: true }).click();
  const dialog = openDialog(page);
  const confirmDelete = dialog.getByRole("button", { name: msg("AdminBranches.delete.confirm"), exact: true });
  await expect(confirmDelete).toBeDisabled();
  await dialog.getByLabel(msg("AdminBranches.delete.typeName", { branch: edited }), { exact: true }).fill(edited);
  await confirmDelete.click();
  await expect(page).toHaveURL(/\/admin\/organizations\/[^/]+$/);
  await expect(page.getByText(msg("AdminBranches.deleted.title"), { exact: true })).toBeVisible();

  // Restore it from the organization's page.
  const deletedCard = page.getByRole("listitem").filter({ hasText: edited }).first();
  await deletedCard.getByRole("button", { name: msg("AdminBranches.restore.open"), exact: true }).click();
  await openDialog(page).getByRole("button", { name: msg("AdminBranches.restore.open"), exact: true }).click();
  await expect(page.getByText(msg("AdminBranches.restore.done"))).toBeVisible();

  // Clean up the only way a branch can be: ARCHIVED is terminal.
  for (const name of [edited, mainName]) {
    await page.goto(`/${appLocale}/admin/centers`);
    await page.getByRole("link", { name, exact: true }).click();
    await page.getByLabel(msg("AdminCenters.lifecycleTransitionLabel"), { exact: true }).click();
    await page.getByRole("option", { name: msg("AdminCenters.lifecycle.ARCHIVED"), exact: true }).click();
    await page.getByRole("checkbox", { name: msg("AdminCenters.archiveConfirm") }).check();
    await page.getByRole("button", { name: msg("AdminCenters.lifecycleTransitionSubmit"), exact: true }).click();
    await expect(page.getByText(msg("AdminCenters.lifecycleTerminal"))).toBeVisible();
  }
});

// W6 (D-W35): premium for one account, found by its exact email. The account is
// an e2e-tagged login (the W5 helper's `e2eTag` + `e2eEmail`), made through the
// Supabase admin API rather than the register form, so the journey runs in both
// write projects without spending the per-IP sign-up budget. The `e2eTag`
// fixture deletes it (pass or fail); the teardown below removes its
// `platform.premium.*` audit rows, so a second run leaves the same row counts.
test("@write premium: grant to a date, the account's card shows it, revoke, Not premium", async ({ as, page, appLocale, msg, e2eTag }) => {
  assertSafeToWrite("e2e: premium fixture");
  const email = e2eEmail(e2eTag, "premium");
  const lastName = `Premium ${e2eTag}`;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("e2e premium: NEXT_PUBLIC_SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY are not set");
  const supabase = createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } });
  const { data: created, error } = await supabase.auth.admin.createUser({
    email,
    password: E2E_PASSWORD,
    email_confirm: true,
    user_metadata: { first_name: "Prem", last_name: lastName, locale: appLocale },
  });
  if (error || !created.user) throw error ?? new Error("e2e premium: could not create the login");
  const authId = created.user.id;

  const db = new PrismaClient();
  try {
    // The account signs in once, so its User row exists; then the card says Not premium.
    await signInWith(page, appLocale, email);
    await page.goto(`/${appLocale}/account?from=hub`);
    await expectHealthy(page, appLocale);
    const card = page.getByRole("heading", { name: new RegExp(msg("Account.premium.cardTitle")) });
    await expect(card).toContainText(msg("Premium.status.none"));
    await expect(page.getByText(msg("Account.premium.contact"))).toBeVisible();

    // The admin: an unknown email gets the neutral answer…
    const admin = await as("admin");
    await admin.goto(`/${appLocale}/admin/teachers`);
    await expectHealthy(admin, appLocale);
    const emailField = admin.getByLabel(field(msg("AdminPremium.lookup.label")));
    const find = admin.getByRole("button", { name: msg("AdminPremium.lookup.submit"), exact: true });
    await emailField.fill(`${e2eTag}-nobody@example.com`);
    await find.click();
    await expect(admin.getByText(msg("AdminPremium.noMatch"), { exact: true })).toBeVisible();

    // …the exact email, in capitals with spaces, finds the account.
    await emailField.fill(`  ${email.toUpperCase()} `);
    await find.click();
    const match = admin.getByRole("heading", { name: new RegExp(lastName) });
    await expect(match).toBeVisible();
    await expect(match).toContainText(msg("Premium.status.none"));

    // Grant to 30 days from today (Cairo).
    const end = dayFromToday(30);
    const until = msg("Premium.status.active", { date: formatDay(end, appLocale) });
    await pickDate(admin, appLocale, msg("AdminPremium.grant.label"), end);
    await admin.getByRole("button", { name: msg("AdminPremium.grant.submit"), exact: true }).click();
    await expect(match).toContainText(until);
    // At 375px the success toast sits bottom-centre, over the card's last row
    // (Revoke), and the pointer that tapped Grant rests on it, which pauses its
    // timer: close it the way a phone user would.
    // (On a desktop it may already have timed out.)
    const toast = admin.getByText(msg("AdminPremium.saved.granted"), { exact: true });
    const dismiss = admin.getByRole("button", { name: msg("Shared.toast.close"), exact: true });
    await admin.mouse.move(1, 1);
    await expect(async () => {
      // The toast is still sliding, so it is never "stable" for a real click.
      if (await dismiss.isVisible()) await dismiss.dispatchEvent("click");
      await expect(toast).toBeHidden({ timeout: 2_000 });
    }).toPass({ timeout: 15_000 });

    // The account's own card shows it on the next request — no job involved.
    await page.reload();
    await expect(card).toContainText(until);

    // Revoke, behind a confirmation.
    await admin.getByRole("button", { name: msg("AdminPremium.revoke.trigger"), exact: true }).click();
    await openDialog(admin).getByRole("button", { name: msg("AdminPremium.revoke.confirm"), exact: true }).click();
    await expect(match).toContainText(msg("Premium.status.none"));
    await page.reload();
    await expect(card).toContainText(msg("Premium.status.none"));
    await expect(card).not.toContainText(until);

    // Not an admin: the page is not reachable by URL.
    await page.goto(`/${appLocale}/admin/teachers`);
    await expect(page).not.toHaveURL(/\/admin\/teachers/);
  } finally {
    const user = await db.user.findUnique({ where: { authId }, select: { id: true } });
    if (user) {
      await deleteAuditRows(db, { action: { startsWith: "platform.premium." }, entityType: "User", entityId: user.id });
    } else {
      // The login never reached the app: the e2eTag teardown cannot see it.
      await supabase.auth.admin.deleteUser(authId);
    }
    await db.$disconnect();
  }
});

// Y19 (D-Y19): find an account by phone in any format, ban it (signed out at
// once, the reason on every page), unban it, set a temporary password that
// must be changed, and see the watch list. The account is an e2e-tagged login
// made through the Supabase admin API (as the premium journey above); the
// `e2eTag` fixture deletes it, and the teardown removes its audit rows.
test("@write users: find by phone, ban and unban, temporary password forces a change, watch", async ({ as, page, appLocale, msg, e2eTag }) => {
  test.setTimeout(10 * 60_000);
  assertSafeToWrite("e2e: users fixture");
  const email = e2eEmail(e2eTag, "users");
  const lastName = `Users ${e2eTag}`;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("e2e users: NEXT_PUBLIC_SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY are not set");
  const supabase = createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } });
  const { data: created, error } = await supabase.auth.admin.createUser({
    email,
    password: E2E_PASSWORD,
    email_confirm: true,
    user_metadata: { first_name: "Ban", last_name: lastName, locale: appLocale },
  });
  if (error || !created.user) throw error ?? new Error("e2e users: could not create the login");
  const authId = created.user.id;
  const reason = `E2E ${e2eTag}: repeated fake bookings`;

  const db = new PrismaClient();
  try {
    // The account signs in once, so its User row exists; give it a contact phone to search by.
    await signInWith(page, appLocale, email);
    const national = `10${String(Date.now()).slice(-8)}`;
    await db.user.update({ where: { authId }, data: { contactPhone: `+20${national}` } });

    // The admin finds it by phone, written the local way with spaces.
    const admin = await as("admin");
    await admin.goto(`/${appLocale}/admin/users?q=${encodeURIComponent(`0${national.slice(0, 3)} ${national.slice(3)}`)}`);
    await expectHealthy(admin, appLocale);
    await admin.getByRole("link", { name: new RegExp(lastName) }).first().click();
    await expect(admin).toHaveURL(/\/admin\/users\/[0-9a-f-]+$/);
    await expectHealthy(admin, appLocale);

    // Ban, with the reason they will see.
    await admin.getByRole("button", { name: msg("AdminUsers.ban.open"), exact: true }).click();
    const banDialog = openDialog(admin);
    await banDialog.getByLabel(msg("AdminUsers.ban.reason")).fill(reason);
    await banDialog.getByRole("button", { name: msg("AdminUsers.ban.confirm"), exact: true }).click();
    await expect(admin.getByText(msg("AdminUsers.detail.bannedBadge"), { exact: true }).first()).toBeVisible();

    // Their next click signs them out, with the notice; signing in again shows only the suspended page.
    await page.goto(`/${appLocale}/account?from=hub`);
    await expect(page).toHaveURL(/\/login\?reason=removedByAdmin/);
    await expect(page.getByText(msg("Auth.sessionEnded.removedByAdmin"))).toBeVisible();
    await signInWith(page, appLocale, email);
    await expect(page).toHaveURL(/\/account-suspended$/);
    await expect(page.getByText(reason)).toBeVisible();
    await page.goto(`/${appLocale}/explore`);
    await expect(page).toHaveURL(/\/account-suspended$/);

    // Unban: their next request reaches the app again.
    await admin.getByRole("button", { name: msg("AdminUsers.unban.open"), exact: true }).click();
    await openDialog(admin).getByRole("button", { name: msg("AdminUsers.unban.confirm"), exact: true }).click();
    await expect(admin.getByText(msg("AdminUsers.detail.bannedBadge"), { exact: true })).toHaveCount(0);
    await page.goto(`/${appLocale}/account?from=hub`);
    await expect(page).not.toHaveURL(/\/account-suspended/);

    // A temporary password, shown once; it signs in, and the change comes before anything else.
    await admin.getByRole("button", { name: msg("AdminUsers.temporaryPassword.open"), exact: true }).click();
    await openDialog(admin).getByRole("button", { name: msg("AdminUsers.temporaryPassword.confirm"), exact: true }).click();
    const passwordField = admin.getByLabel(msg("AdminUsers.temporaryPassword.label"));
    await expect(passwordField).toHaveValue(/^[a-z2-9]{4}-[a-z2-9]{4}-[a-z2-9]{4}$/);
    const temporary = await passwordField.inputValue();

    await page.goto(`/${appLocale}/login`);
    await page.getByLabel(msg("Auth.fields.email"), { exact: true }).fill(email);
    await page.getByLabel(msg("Auth.fields.password"), { exact: true }).fill(temporary);
    await page.getByRole("button", { name: msg("Auth.login.submit"), exact: true }).click();
    await expect(page).toHaveURL(/\/change-password$/, { timeout: 120_000 });
    await page.goto(`/${appLocale}/account?from=hub`);
    await expect(page).toHaveURL(/\/change-password$/);
    await page.getByLabel(msg("Auth.forcedPassword.newPassword"), { exact: true }).fill(E2E_PASSWORD);
    await page.getByLabel(msg("Auth.forcedPassword.confirmPassword"), { exact: true }).fill(E2E_PASSWORD);
    await page.getByRole("button", { name: msg("Auth.forcedPassword.submit"), exact: true }).click();
    await expect(page).not.toHaveURL(/\/change-password/, { timeout: 120_000 });

    // Owners and Watch render for the admin; none of the three pages for anyone else.
    for (const path of ["owners", "watch"]) {
      await admin.goto(`/${appLocale}/admin/${path}`);
      await expectHealthy(admin, appLocale);
    }
    for (const path of ["users", "owners", "watch"]) {
      await page.goto(`/${appLocale}/admin/${path}`);
      await expect(page).not.toHaveURL(new RegExp(`/admin/${path}`));
    }
  } finally {
    const user = await db.user.findUnique({ where: { authId }, select: { id: true } });
    if (user) {
      await deleteAuditRows(db, { entityType: "User", entityId: user.id });
    } else {
      await supabase.auth.admin.deleteUser(authId);
    }
    await db.$disconnect();
  }
});
