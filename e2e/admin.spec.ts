import { PrismaClient } from "@prisma/client";
import { createClient } from "@supabase/supabase-js";

import { formatDay, formatNumber } from "@/lib/format";
import { loadAuditFeed } from "@/lib/db/audit-feed";

import { deleteAuditRows, deletePlatformPayments } from "../scripts/lib/audit-maintenance";
import { premiumUntilForDay } from "@/lib/auth/premium";
import { addMonthsToDay, billingToday, firstDueDay, shiftDay } from "@/lib/billing";
import { createCenterWithSettings } from "@/lib/db/platform";
import { dayMarker } from "@/lib/scheduling";
import { assertSafeToWrite } from "../scripts/lib/env";
import { e2eEmail, nameTag } from "../scripts/lib/e2e-users";

import { SEED, uniqueTag } from "./support/accounts";
import { expect, expectHealthy, signInField, test } from "./support/fixtures";
import { tPattern } from "./support/i18n";
import { cairoTime, createLiveOneOff, openDeskPanel, registerStudent } from "./support/live-session";
import { E2E_PASSWORD, signInWith } from "./support/signup";
import { choose, dayFromToday, escapeRegExp, field, openDialog, pickDate, rosterMenuItem, rowWith, shownSurname } from "./support/ui";

/**
 * Journey 1 — the platform admin (SYS Part A): provision a branch (and the
 * one-branch organization it creates), move it through its lifecycle,
 * override its two visibility windows, open its support view (audited), read the
 * platform KPIs and manage the global catalog.
 */

// Y22 (D-Y22): /admin/platform is the admin dashboard (OLD -> NEW: the KPI
// page's layout), and /admin/centers shows each branch's health.
test("the platform dashboard and branch health render", async ({ as, appLocale, msg }) => {
  const page = await as("admin");
  await page.goto(`/${appLocale}/admin/platform`);
  await expectHealthy(page, appLocale);
  await expect(page.getByRole("heading", { name: msg("AdminPlatform.title"), level: 1 })).toBeVisible();
  for (const key of ["money.title", "people.title", "activity.title", "mostActive.title", "adoption.title"]) {
    await expect(page.getByText(msg(`AdminPlatform.${key}`), { exact: true })).toBeVisible();
  }
  await expect(page.getByText(msg("AdminPlatform.money.expected"), { exact: true })).toBeVisible();
  await expect(page.getByText(msg("AdminPlatform.organizationStates.NO_BRANCHES"), { exact: true })).toBeVisible();
  await page.goto(`/${appLocale}/admin/centers`);
  await expectHealthy(page, appLocale);
  // AA2 (T56) old -> new: the create form is no longer on the page; two buttons open it in a dialog.
  for (const key of ["centerButton", "branchButton"]) {
    await expect(page.getByRole("button", { name: msg(`AdminCenters.create.${key}`), exact: true })).toBeVisible();
  }
  await expect(page.getByLabel(msg("AdminCenters.create.fields.slug"), { exact: true })).toHaveCount(0);
  await expect(page.getByRole("link", { name: tPattern(appLocale, "AdminCenters.health.attention") })).toBeVisible();
  await expect(page.getByText(msg("AdminCenters.health.figures.lastSession"), { exact: true }).first()).toBeVisible();
});

test("@write provision a branch, move it ONBOARDING → ACTIVE → ARCHIVED, override its windows", async ({ as, appLocale, msg }) => {
  const page = await as("admin");
  const tag = uniqueTag("e2e").toLowerCase();
  const name = `E2E Branch ${tag}`;

  await page.goto(`/${appLocale}/admin/centers`);
  // AA2 (T56): Create center opens the form in a dialog; it closes on success,
  // toasts, and the Owner's link follows in its own small dialog.
  await page.getByRole("button", { name: msg("AdminCenters.create.centerButton"), exact: true }).click();
  const create = openDialog(page);
  await expect(create.getByRole("heading", { name: msg("AdminCenters.create.centerTitle"), exact: true })).toBeVisible();
  await create.getByLabel(msg("AdminCenters.create.fields.name"), { exact: true }).fill(name);
  await create.getByLabel(msg("AdminCenters.create.fields.slug"), { exact: true }).fill(tag);
  await create.getByLabel(msg("AdminCenters.create.fields.ownerEmail"), { exact: true }).fill(`${tag}-owner@example.com`);
  await create.getByRole("button", { name: msg("AdminCenters.create.submitCenter"), exact: true }).click();
  await expect(page.getByText(msg("AdminCenters.create.created"))).toBeVisible();
  await expect(page.getByLabel(msg("AdminCenters.create.inviteLinkLabel"))).toHaveValue(/\/invite\//);
  await expect(page.getByLabel(msg("AdminCenters.create.fields.slug"), { exact: true })).toHaveCount(0);
  await page.keyboard.press("Escape");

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

  // BUG4 (note 21): Suspend and Reactivate are buttons, each with a reason.
  for (const [move, after] of [["suspend", "SUSPENDED"], ["reactivate", "ACTIVE"]] as const) {
    await page.getByRole("button", { name: msg(`AdminCenters.state.${move}.button`), exact: true }).click();
    const dialog = openDialog(page);
    const confirm = dialog.getByRole("button", { name: msg(`AdminCenters.state.${move}.confirm`), exact: true });
    await expect(confirm).toBeDisabled();
    await dialog.getByLabel(msg("AdminCenters.state.reason")).fill(`e2e ${tag}`);
    await confirm.click();
    await expect(page.getByText(msg(`AdminCenters.lifecycle.${after}`)).first()).toBeVisible();
  }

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
  // AA2 (T56): each in its own dialog — Create center, then Create branch.
  await page.getByRole("button", { name: msg("AdminCenters.create.centerButton"), exact: true }).click();
  await page.getByLabel(msg("AdminCenters.create.fields.organizationName"), { exact: true }).fill(orgName);
  await page.getByLabel(msg("AdminCenters.create.fields.maxBranches"), { exact: true }).fill("2");
  await page.getByLabel(msg("AdminCenters.create.fields.name"), { exact: true }).fill(mainName);
  await page.getByLabel(msg("AdminCenters.create.fields.slug"), { exact: true }).fill(`${tag}-main`);
  await page.getByLabel(msg("AdminCenters.create.fields.ownerEmail"), { exact: true }).fill(`${tag}-owner@example.com`);
  await openDialog(page).getByRole("button", { name: msg("AdminCenters.create.submitCenter"), exact: true }).click();
  await expect(page.getByText(msg("AdminCenters.create.created"))).toBeVisible();

  // …and a second branch added to it, copying the first one's setup.
  await page.reload();
  await page.getByRole("button", { name: msg("AdminCenters.create.branchButton"), exact: true }).click();
  await page.getByLabel(field(msg("AdminCenters.create.fields.organization"))).first().fill(orgName);
  await page.getByRole("option", { name: new RegExp(orgName) }).first().click();
  await expect(page.getByText(msg("AdminCenters.create.copySetup.neverCopied"))).toBeVisible();
  await expect(page.getByRole("checkbox", { name: new RegExp(msg("AdminCenters.create.copySetup.keys.catalog.label")) })).toBeChecked();
  await page.getByLabel(msg("AdminCenters.create.fields.name"), { exact: true }).fill(secondName);
  await page.getByLabel(msg("AdminCenters.create.fields.slug"), { exact: true }).fill(`${tag}-second`);
  await openDialog(page).getByRole("button", { name: msg("AdminCenters.create.submit"), exact: true }).click();
  await expect(page.getByText(msg("AdminCenters.create.branchAdded"))).toBeVisible();
  // The dialog is closed and the list behind it already has the new branch.
  await expect(page.getByLabel(msg("AdminCenters.create.fields.slug"), { exact: true })).toHaveCount(0);
  await expect(page.getByRole("link", { name: secondName, exact: true })).toBeVisible();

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
    await page.goto(`/${appLocale}/account?from=hub&tab=premium`);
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

    // AA2 (T57): a start still ahead reads "Premium from <date>" in both places.
    const start = dayFromToday(7);
    const from = msg("Premium.status.scheduled", { date: formatDay(start, appLocale) });
    await pickDate(admin, appLocale, msg("AdminPremium.startLabel"), start);
    await pickDate(admin, appLocale, msg("AdminPremium.grant.label"), end);
    await admin.getByRole("button", { name: msg("AdminPremium.grant.submit"), exact: true }).click();
    await expect(match).toContainText(from);
    await page.reload();
    await expect(card).toContainText(from);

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
    // The badge goes; the ban stays in "Recent platform activity" (its label is also "Banned").
    await expect(admin.locator('[data-slot="badge"]').getByText(msg("AdminUsers.detail.bannedBadge"), { exact: true })).toHaveCount(0);
    await page.goto(`/${appLocale}/account?from=hub`);
    await expect(page).not.toHaveURL(/\/account-suspended/);

    // A temporary password, shown once; it signs in, and the change comes before anything else.
    await admin.getByRole("button", { name: msg("AdminUsers.temporaryPassword.open"), exact: true }).click();
    await openDialog(admin).getByRole("button", { name: msg("AdminUsers.temporaryPassword.confirm"), exact: true }).click();
    // Exact: the confirm dialog is labelled "Set a temporary password for …?", which a substring match also finds.
    const passwordField = admin.getByLabel(msg("AdminUsers.temporaryPassword.label"), { exact: true });
    await expect(passwordField).toHaveValue(/^[a-z2-9]{4}-[a-z2-9]{4}-[a-z2-9]{4}$/);
    const temporary = await passwordField.inputValue();

    await page.goto(`/${appLocale}/login`);
    await signInField(page, appLocale).fill(email);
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

// Y20 (D-Y20): support mode, end to end — the Done-when. A paid student on a
// live one-time session at Downtown first (the manager, as the daily loop);
// then the admin opens Downtown as support with a reason, adds, edits and
// deletes a room, is refused the payment void, and exits. KayEdu's audit shows
// the room rows marked as support; the branch's own trail reads none of them.
// The test removes its own support session and its rows afterwards.
test("@write support mode: open Downtown with a reason, edit a room, a void is refused, exit; KayEdu's audit shows it, the branch's trail does not", async ({ as, appLocale, msg }) => {
  test.setTimeout(10 * 60_000);
  test.skip(cairoTime(0) > "23:49", "needs a few minutes before Cairo midnight for a live session to survive the run");
  assertSafeToWrite("e2e: support mode");
  const tag = uniqueTag("Sup");

  // A paid attendee to try a void on.
  const manager = await as("manager");
  const title = `${tag} Support`;
  const sessionPath = new URL(await createLiveOneOff(manager, appLocale, title)).pathname;
  // Its own surname, not the title's tag: the desk picks the first text matching it (as in reception.spec).
  const student = nameTag(uniqueTag("Sus"));
  await registerStudent(manager, appLocale, student);
  await openDeskPanel(manager, appLocale, title, student);
  await manager.getByRole("button", { name: msg("Reception.submit"), exact: true }).click();
  await expect(manager.getByText(tPattern(appLocale, "Reception.sessionMode.checkedInAs")).first()).toBeVisible();

  const db = new PrismaClient();
  let supportSessionId: string | null = null;
  try {
    const downtown = await db.center.findFirstOrThrow({ where: { name: SEED.downtown } });
    const admin = await as("admin");

    // Open as support: the reason is required.
    await admin.goto(`/${appLocale}/admin/centers/${downtown.id}`);
    await expectHealthy(admin, appLocale);
    await admin.getByRole("button", { name: msg("AdminSupport.open.button"), exact: true }).click();
    const dialog = openDialog(admin);
    const confirm = dialog.getByRole("button", { name: msg("AdminSupport.open.confirm"), exact: true });
    await expect(confirm).toBeDisabled();
    await dialog.getByLabel(msg("AdminSupport.open.reason"), { exact: true }).fill(`E2E ${tag}: rooms page check`);
    await confirm.click();
    await expect(admin).toHaveURL(new RegExp(`/${appLocale}/dashboard$`));
    const banner = admin.getByRole("status").filter({ hasText: new RegExp(escapeRegExp(SEED.downtown)) });
    await expect(banner).toBeVisible();
    await expect(banner.getByRole("button", { name: msg("AdminSupport.exit"), exact: true })).toBeVisible();
    const session = await db.supportSession.findFirstOrThrow({ where: { centerId: downtown.id, endedAt: null }, orderBy: { startedAt: "desc" } });
    supportSessionId = session.id;

    // A room: add it, edit its capacity, delete it — through the branch's own screens.
    const roomName = `${tag} Room`;
    await admin.goto(`/${appLocale}/settings/rooms`);
    await expectHealthy(admin, appLocale);
    await admin.getByRole("button", { name: msg("Settings.rooms.addButton"), exact: true }).click();
    const add = openDialog(admin);
    await add.getByLabel(field(msg("Settings.rooms.fields.name"))).first().fill(roomName);
    await add.getByLabel(field(msg("Settings.rooms.fields.capacity"))).first().fill("12");
    await add.getByRole("button", { name: msg("Settings.common.add"), exact: true }).click();
    await expect(add).toBeHidden();
    await rowWith(admin, roomName).getByRole("button", { name: msg("Settings.common.edit"), exact: true }).click();
    const edit = openDialog(admin);
    await edit.getByLabel(field(msg("Settings.rooms.fields.capacity"))).first().fill("14");
    await edit.getByRole("button", { name: msg("Settings.common.save"), exact: true }).click();
    await expect(edit).toBeHidden();
    const room = await db.room.findFirstOrThrow({ where: { centerId: downtown.id, name: roomName } });
    expect(room.capacity).toBe(14);
    await rowWith(admin, roomName).getByRole("button", { name: msg("Settings.common.delete"), exact: true }).click();
    await openDialog(admin).getByRole("button", { name: msg("Settings.common.deleteYes"), exact: true }).click();
    await expect(admin.getByText(roomName)).toHaveCount(0);

    // Money is read-only: switching the paid student to Absent (a void) is refused.
    await admin.goto(sessionPath);
    await expectHealthy(admin, appLocale);
    const row = admin.getByRole("listitem").filter({ hasText: shownSurname(student) }).first();
    // Z15: the roster row is a card; Absent is an item of its menu.
    await (await rosterMenuItem(admin, row, appLocale, msg("Sessions.attendance.ABSENT"))).click();
    const voidDialog = openDialog(admin);
    await voidDialog.getByLabel(field(msg("Sessions.roster.voidDialog.reasonLabel"))).fill("e2e: support must not void");
    await voidDialog.getByRole("button", { name: msg("Sessions.roster.voidDialog.confirm"), exact: true }).click();
    await expect(admin.getByText(msg("Sessions.errors.supportReadOnlyMoney")).first()).toBeVisible();
    const payment = await db.payment.findFirstOrThrow({
      where: { centerId: downtown.id, sessionAttendee: { studentProfile: { lastName: student } } },
    });
    expect(payment.voided).toBe(false);
    // The refusal shows inside the still-open dialog; close it so the page behind is reachable again.
    await voidDialog.getByRole("button", { name: msg("Sessions.roster.voidDialog.cancel"), exact: true }).click();
    await expect(voidDialog).toBeHidden();

    // Exit: back on the branch's admin page, the session closed.
    await banner.getByRole("button", { name: msg("AdminSupport.exit"), exact: true }).click();
    await expect(admin).toHaveURL(new RegExp(`/admin/centers/${downtown.id}$`));
    expect((await db.supportSession.findUniqueOrThrow({ where: { id: session.id } })).endReason).toBe("EXIT");

    // KayEdu sees the room rows, marked as support, on both audit pages…
    const roomRows = await db.auditLog.findMany({ where: { entityType: "Room", entityId: room.id } });
    expect(roomRows.map((item) => item.action).sort()).toEqual(["room.create", "room.delete", "room.update"]);
    expect(roomRows.every((item) => item.actorKind === "PLATFORM_SUPPORT" && item.supportSessionId === session.id)).toBe(true);
    // BUG4 (note 24): a row is a sentence; the room it names is gone by now, and says so.
    await admin.goto(`/${appLocale}/admin/audit?action=room.update&branch=${downtown.id}`);
    await expectHealthy(admin, appLocale);
    await expect(admin.getByText(msg("AuditSentences.gone.room")).first()).toBeVisible();
    await expect(admin.getByText(msg("AdminSupport.audit.supportBadge"), { exact: true }).first()).toBeVisible();
    await admin.goto(`/${appLocale}/admin/centers/${downtown.id}/audit?action=room`);
    await expectHealthy(admin, appLocale);
    await expect(admin.getByText(msg("AuditSentences.gone.room")).first()).toBeVisible();
    await expect(admin.getByText(msg("AdminSupport.audit.supportBadge"), { exact: true }).first()).toBeVisible();

    // …and the branch's own Audit trail reads none of them.
    const feed = await loadAuditFeed(db, downtown.id, "all", { take: 200, skip: 0 });
    const ids = new Set(roomRows.map((item) => item.id));
    expect(feed.entries.some((entry) => ids.has(entry.id))).toBe(false);
  } finally {
    if (supportSessionId) {
      await deleteAuditRows(db, { OR: [{ supportSessionId }, { entityType: "SupportSession", entityId: supportSessionId }] });
      await db.supportSession.deleteMany({ where: { id: supportSessionId } });
    }
    await db.$disconnect();
  }
});

// Y21 (D-Y21): KayEdu billing. A throwaway organization (its own branch) gets a
// plan and a payment from the page — paid through moves, the status reads Paid
// up — then the payment is voided from its history; a throwaway premium
// account's premium payment extends premium. Everything it made is removed at
// the end (payments through the maintenance path: they are append-only).
test("@write billing: set a plan, record a payment (paid through moves), void it; a premium payment extends premium", async ({ as, appLocale, msg, e2eTag }) => {
  assertSafeToWrite("e2e: billing fixture");
  const db = new PrismaClient();
  const tag = uniqueTag("Bill");
  const orgName = `E2E Billing ${tag}`;
  const today = billingToday();
  const founded = await createCenterWithSettings(db, {
    name: orgName,
    slug: `e2e-billing-${tag.toLowerCase()}`,
    themeColor: "#0f766e",
    invite: { email: e2eEmail(e2eTag, "billing-owner"), token: `e2e-billing-${tag}`, invitedBy: "e2e", expiresAt: new Date(Date.now() + 86_400_000) },
    organization: { name: orgName },
  });
  if (!founded.ok) throw new Error(`e2e billing: fixture branch failed: ${founded.error}`);
  const organizationId = founded.center.organizationId;
  const teacherLast = `Payer ${tag}`;
  const premiumEnd = shiftDay(today, 5);
  const teacher = await db.user.create({
    data: { firstName: "Prem", lastName: teacherLast, email: e2eEmail(e2eTag, "billing-teacher"), locale: appLocale, premiumUntil: premiumUntilForDay(premiumEnd) },
  });
  try {
    const admin = await as("admin");
    await admin.goto(`/${appLocale}/admin/billing`);
    await expectHealthy(admin, appLocale);
    await expect(admin.getByRole("heading", { name: msg("AdminBilling.title"), level: 1 })).toBeVisible();

    // No plan yet → its row offers Give a subscription (D-SUB-4); Set plan is on its own page:
    // the defaults: monthly, billing day 1, starting today.
    let row = rowWith(admin, orgName);
    await expect(row).toContainText(msg("AdminBilling.status.NO_PLAN"));
    await expect(row.getByRole("link", { name: msg("AdminBilling.give.open"), exact: true })).toHaveAttribute("href", new RegExp(`/admin/billing/new\\?center=${organizationId}$`));
    await row.getByRole("link", { name: orgName }).click();
    await expectHealthy(admin, appLocale);
    await admin.getByRole("button", { name: msg("AdminBilling.plan.set"), exact: true }).click();
    let dialog = openDialog(admin);
    await dialog.getByLabel(field(msg("AdminBilling.plan.monthlyPrice"))).fill("1500");
    await dialog.getByRole("button", { name: msg("AdminBilling.plan.save"), exact: true }).click();
    await expect(dialog).toBeHidden();

    // Record the plan's next period as offered: paid through moves to its last day, Paid up.
    const from = firstDueDay({ startDate: today, upfrontMonths: null, billingDay: 1 });
    const to = shiftDay(addMonthsToDay(from, 1), -1);
    await admin.goto(`/${appLocale}/admin/billing`);
    row = rowWith(admin, orgName);
    await row.getByRole("button", { name: msg("AdminBilling.payment.record"), exact: true }).click();
    dialog = openDialog(admin);
    await expect(dialog.getByLabel(field(msg("AdminBilling.payment.amount")))).toHaveValue("1500.00");
    // D-SUB-8: what the payment is remembered by goes with it.
    await dialog.getByLabel(field(msg("AdminBilling.proof.note"))).fill("Cash, handed over at the branch");
    await dialog.getByRole("button", { name: msg("AdminBilling.payment.submit"), exact: true }).click();
    // D-SUB-7: the payment's own page opens, with its receipt and the note.
    await expect(admin).toHaveURL(/\/admin\/billing\/payments\/[^/]+$/);
    await expectHealthy(admin, appLocale);
    await expect(admin.getByText("Cash, handed over at the branch", { exact: true })).toBeVisible();
    await expect(admin.getByRole("link", { name: msg("AdminBilling.receipt.send"), exact: true })).toHaveAttribute("href", /^https:\/\/wa\.me\//);
    await admin.goto(`/${appLocale}/admin/billing`);
    row = rowWith(admin, orgName);
    await expect(row).toContainText(formatDay(dayMarker(to), appLocale));
    await expect(row).toContainText(msg("AdminBilling.status.PAID_UP"));

    // Its history: void it with a reason — it stays, marked, and nothing is paid any more.
    await row.getByRole("link", { name: orgName }).click();
    await expectHealthy(admin, appLocale);
    await admin.getByRole("button", { name: msg("AdminBilling.void.open"), exact: true }).click();
    dialog = openDialog(admin);
    await dialog.getByLabel(field(msg("AdminBilling.void.reason"))).fill("Recorded against the wrong center");
    await dialog.getByRole("button", { name: msg("AdminBilling.void.confirm"), exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(admin.getByText(msg("AdminBilling.history.voided"), { exact: true })).toBeVisible();
    await expect(admin.getByText(msg("AdminBilling.nothingPaid"), { exact: true })).toBeVisible();

    // A premium payment for one month extends premium from the day after its last day.
    await admin.goto(`/${appLocale}/admin/billing`);
    const teacherRow = rowWith(admin, teacherLast);
    await expect(teacherRow).toContainText(msg("AdminBilling.status.DUE_SOON"));
    await teacherRow.getByRole("button", { name: msg("AdminBilling.premiumPayment.record"), exact: true }).click();
    dialog = openDialog(admin);
    // BUG6 (note 39): the package's price is filled in, and can still be changed.
    const amount = dialog.getByLabel(field(msg("AdminBilling.payment.amount")));
    await expect(amount).toHaveValue("180.00");
    await amount.fill("500");
    await dialog.getByRole("button", { name: msg("AdminBilling.premiumPayment.submit"), exact: true }).click();
    await expect(admin).toHaveURL(/\/admin\/billing\/payments\/[^/]+$/);
    await admin.goto(`/${appLocale}/admin/billing`);
    const newEnd = shiftDay(addMonthsToDay(shiftDay(premiumEnd, 1), 1), -1);
    await expect(rowWith(admin, teacherLast)).toContainText(formatDay(dayMarker(newEnd), appLocale));
    await expect(rowWith(admin, teacherLast)).toContainText(msg("AdminBilling.status.PAID_UP"));
  } finally {
    const payments = await db.platformPayment.findMany({ where: { OR: [{ organizationId }, { teacherUserId: teacher.id }] }, select: { id: true } });
    await deleteAuditRows(db, {
      OR: [
        { entityType: "PlatformPayment", entityId: { in: payments.map((row) => row.id) } },
        { entityType: "Organization", entityId: organizationId },
        { entityType: "User", entityId: teacher.id },
      ],
    });
    await deletePlatformPayments(db, { id: { in: payments.map((row) => row.id) } });
    await db.organizationBilling.deleteMany({ where: { organizationId } });
    await db.center.deleteMany({ where: { id: founded.center.id } });
    await db.organization.deleteMany({ where: { id: organizationId } });
    await db.user.deleteMany({ where: { id: teacher.id } });
    await db.$disconnect();
  }
});

// Y21 (D-Y21): the seeded billing world (prisma/seed.ts `seedBilling`) — read
// only. Seed-dependent: it passes once the end-of-batch reseed has run.
test("billing: the seeded statuses, the Suspend shortcut on the overdue row, and the Owner's reminder", async ({ as, appLocale, msg }) => {
  const admin = await as("admin");
  await admin.goto(`/${appLocale}/admin/billing`);
  await expectHealthy(admin, appLocale);
  await expect(rowWith(admin, "Center 60")).toContainText(msg("AdminBilling.status.PAID_UP"));
  await expect(rowWith(admin, "Al Nokhba Academy")).toContainText(msg("AdminBilling.status.DUE_SOON"));
  const overdue = rowWith(admin, "Al Amal Learning Hub");
  await expect(overdue).toContainText(msg("AdminBilling.status.OVERDUE"));
  await expect(overdue.getByRole("button", { name: msg("AdminBilling.suspend.open"), exact: true })).toBeVisible();

  // Its Owner hears about it in the app — no job, worked out when the bell is read.
  const owner = await as("ownerOnboarding");
  await owner.goto(`/${appLocale}/notifications`);
  await expectHealthy(owner, appLocale);
  await expect(owner.getByText(tPattern(appLocale, "Notifications.kinds.SUBSCRIPTION_OVERDUE")).first()).toBeVisible();
});

// Y22 (D-Y22): an announcement to all students reaches a student's bell and
// not an Owner's (worked out when the bell is read — nothing is sent at
// publish); unpublished before the student opens it, it is gone. The
// announcement and its notices are removed at the end.
test("@write announcements: publish to students, a student sees it, an Owner does not; unpublish hides it unread", async ({ as, appLocale, msg }) => {
  assertSafeToWrite("e2e: announcement fixture");
  const db = new PrismaClient();
  const title = `E2E notice ${uniqueTag("Ann")}`;
  try {
    const admin = await as("admin");
    await admin.goto(`/${appLocale}/admin/announcements`);
    await expectHealthy(admin, appLocale);
    await admin.getByRole("button", { name: msg("AdminAnnouncements.form.open"), exact: true }).click();
    const dialog = openDialog(admin);
    // The audience is the app's Select (a Base UI combobox), not a native <select>.
    await choose(dialog, msg("AdminAnnouncements.form.audience"), msg("AdminAnnouncements.audiences.STUDENTS"));
    await dialog.locator('input[name="titleEn"]').fill(title);
    await dialog.locator('textarea[name="bodyEn"]').fill("The platform will be down for 10 minutes on Friday at 06:00.");
    await dialog.getByRole("button", { name: msg("AdminAnnouncements.form.publish"), exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(rowWith(admin, title)).toContainText(msg("AdminAnnouncements.status.published"));
    await expect(rowWith(admin, title)).toContainText(msg("AdminAnnouncements.audiences.STUDENTS"));

    const student = await as("studentDowntown");
    await student.goto(`/${appLocale}/notifications`);
    await expectHealthy(student, appLocale);
    await expect(student.getByText(title).first()).toBeVisible();

    const owner = await as("owner");
    await owner.goto(`/${appLocale}/notifications`);
    await expectHealthy(owner, appLocale);
    await expect(owner.getByText(title)).toHaveCount(0);

    await admin.goto(`/${appLocale}/admin/announcements`);
    await rowWith(admin, title).getByRole("button", { name: msg("AdminAnnouncements.unpublish.open"), exact: true }).click();
    const confirm = openDialog(admin);
    await confirm.getByRole("button", { name: msg("AdminAnnouncements.unpublish.confirm"), exact: true }).click();
    await expect(confirm).toBeHidden();
    await expect(rowWith(admin, title)).toContainText(msg("AdminAnnouncements.status.unpublished"));

    await student.goto(`/${appLocale}/notifications`);
    await expectHealthy(student, appLocale);
    await expect(student.getByText(title)).toHaveCount(0);
  } finally {
    const rows = await db.platformAnnouncement.findMany({ where: { OR: [{ titleEn: title }, { titleAr: title }] }, select: { id: true } });
    const ids = rows.map((row) => row.id);
    await db.notification.deleteMany({ where: { kind: "PLATFORM_ANNOUNCEMENT", dedupeKey: { in: ids.map((id) => `platform-announcement:${id}`) } } });
    await deleteAuditRows(db, { entityType: "PlatformAnnouncement", entityId: { in: ids } });
    await db.platformAnnouncement.deleteMany({ where: { id: { in: ids } } });
    await db.$disconnect();
  }
});

// Y22 (D-Y22): KayEdu's internal note on an organization page — added, listed
// with its author; a throwaway organization, removed at the end.
test("@write internal notes: add a note on a center's admin page", async ({ as, appLocale, msg, e2eTag }) => {
  assertSafeToWrite("e2e: note fixture");
  const db = new PrismaClient();
  const tag = uniqueTag("Note");
  const orgName = `E2E Notes ${tag}`;
  const founded = await createCenterWithSettings(db, {
    name: orgName,
    slug: `e2e-notes-${tag.toLowerCase()}`,
    themeColor: "#0f766e",
    invite: { email: e2eEmail(e2eTag, "notes-owner"), token: `e2e-notes-${tag}`, invitedBy: "e2e", expiresAt: new Date(Date.now() + 86_400_000) },
    organization: { name: orgName },
  });
  if (!founded.ok) throw new Error(`e2e notes: fixture branch failed: ${founded.error}`);
  const organizationId = founded.center.organizationId;
  const note = `Prefers calls after 4pm — ${tag}`;
  try {
    const admin = await as("admin");
    await admin.goto(`/${appLocale}/admin/organizations/${organizationId}`);
    await expectHealthy(admin, appLocale);
    await expect(admin.getByText(msg("AdminNotes.title"), { exact: true })).toBeVisible();
    await expect(admin.getByText(msg("AdminNotes.empty"), { exact: true })).toBeVisible();
    await admin.getByLabel(field(msg("AdminNotes.label"))).fill(note);
    await admin.getByRole("button", { name: msg("AdminNotes.add"), exact: true }).click();
    await expect(admin.getByText(note, { exact: true })).toBeVisible();
    await expect(admin.getByLabel(field(msg("AdminNotes.label")))).toHaveValue("");
  } finally {
    const notes = await db.adminNote.findMany({ where: { organizationId }, select: { id: true } });
    await deleteAuditRows(db, { entityType: "AdminNote", entityId: { in: notes.map((row) => row.id) } });
    await db.adminNote.deleteMany({ where: { organizationId } });
    await db.center.deleteMany({ where: { id: founded.center.id } });
    await db.organization.deleteMany({ where: { id: organizationId } });
    await db.$disconnect();
  }
});

// Z11 (D-Z11): the admin raises the open-bookings limit from 10 to 12 on
// /admin/limits; Watch shows 12 (default 10); Reset puts it back. The 12th
// booking itself is asserted by check:student-portal's Z11 section.
test("@write limits: raise open bookings to 12, see it on Watch, reset to default", async ({ as, appLocale, msg }) => {
  assertSafeToWrite("e2e: platform limit");
  const db = new PrismaClient();
  const started = new Date();
  const kept = await db.platformLimit.findUnique({ where: { key: "openBookings" } });
  const label = msg("AdminLimits.items.openBookings");
  const n = (value: number) => formatNumber(value, appLocale);
  try {
    await db.platformLimit.deleteMany({ where: { key: "openBookings" } });
    const page = await as("admin");
    await page.goto(`/${appLocale}/admin/limits`);
    await expectHealthy(page, appLocale);
    await expect(page.getByRole("heading", { name: msg("AdminLimits.title"), level: 1 })).toBeVisible();
    const row = rowWith(page, label);
    await expect(row.getByText(msg("AdminLimits.floor"))).toHaveCount(0);

    await row.getByRole("button", { name: msg("AdminLimits.edit.openFor", { label }) }).click();
    const dialog = openDialog(page);
    await dialog.getByLabel(field(msg("AdminLimits.edit.value"))).fill("12");
    await dialog.getByRole("button", { name: msg("AdminLimits.edit.save"), exact: true }).click();
    await expect(page.getByText(msg("AdminLimits.edit.saved"))).toBeVisible();
    await expect(row.getByText(msg("AdminLimits.changed"), { exact: true })).toBeVisible();
    await expect(row.getByText(n(12), { exact: true }).first()).toBeVisible();
    expect((await db.platformLimit.findUnique({ where: { key: "openBookings" } }))?.value).toBe(12);

    // Out of range: refused in the dialog, nothing changes.
    await row.getByRole("button", { name: msg("AdminLimits.edit.openFor", { label }) }).click();
    const again = openDialog(page);
    await again.getByLabel(field(msg("AdminLimits.edit.value"))).fill("5000");
    await again.getByRole("button", { name: msg("AdminLimits.edit.save"), exact: true }).click();
    await expect(again.getByText(msg("AdminLimits.errors.outOfRange", { min: n(1), max: n(100) }))).toBeVisible();
    await again.getByRole("button", { name: msg("Shared.cancel"), exact: true }).click();

    await page.goto(`/${appLocale}/admin/watch`);
    await expectHealthy(page, appLocale);
    await expect(page.getByText(msg("AdminLimits.defaultIs", { value: n(10) }), { exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: msg("AdminWatch.caps.change") })).toBeVisible();

    await page.goto(`/${appLocale}/admin/limits`);
    await rowWith(page, label).getByRole("button", { name: msg("AdminLimits.reset.openFor", { label }) }).click();
    await openDialog(page).getByRole("button", { name: msg("AdminLimits.reset.confirm"), exact: true }).click();
    await expect(page.getByText(msg("AdminLimits.reset.done"))).toBeVisible();
    await expect(rowWith(page, label).getByText(msg("AdminLimits.changed"), { exact: true })).toHaveCount(0);
    expect(await db.platformLimit.count({ where: { key: "openBookings" } })).toBe(0);
  } finally {
    await db.platformLimit.deleteMany({ where: { key: "openBookings" } });
    if (kept) await db.platformLimit.create({ data: { key: kept.key, value: kept.value, updatedById: kept.updatedById } });
    await deleteAuditRows(db, { action: "platform.limits.update", entityId: "openBookings", createdAt: { gte: started } });
    await db.$disconnect();
  }
});
