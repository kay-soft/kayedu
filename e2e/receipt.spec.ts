import { PrismaClient } from "@prisma/client";
import type { Page } from "@playwright/test";

import { formatMoney } from "../lib/format";
import { E2E_USER_PREFIX } from "../scripts/lib/e2e-users";

import { ACCOUNTS, uniqueTag } from "./support/accounts";
import { expect, expectHealthy, test } from "./support/fixtures";
import { insertPaidSession } from "./support/session-fixtures";
import { openDialog } from "./support/ui";

/**
 * AA7 — the one-page session receipt (T18, T22), the payer's signature (T29) and
 * the teacher's own payment slip (T47). A closed session with ten paid students
 * and a paid teacher is inserted straight into the database (staging-guarded)
 * and removed again, pass or fail.
 *
 * The two `@write` projects run at once, so each signs as somebody else: the
 * manager on Users & Roles in English, the receptionist on their own Account
 * page in Arabic. Whoever signs is who paid the teacher.
 */

/** Pages in a PDF Chromium printed (one `/Type /Page` object each). */
function pdfPages(pdf: Buffer): number {
  return (pdf.toString("latin1").match(/\/Type\s*\/Page(?![s\w])/g) ?? []).length;
}

/** Draws a short wave in the open dialog's signature box. */
async function drawSignature(page: Page) {
  const pad = openDialog(page).locator("[data-signature-pad]");
  await pad.scrollIntoViewIfNeeded();
  const box = (await pad.boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.2, box.y + box.height * 0.6);
  await page.mouse.down();
  for (let step = 1; step <= 12; step += 1) {
    await page.mouse.move(box.x + box.width * (0.2 + step * 0.05), box.y + box.height * (0.5 + 0.2 * Math.sin(step)));
  }
  await page.mouse.up();
}

test("@write AA7: one printed page for ten students with both shares, the payer's signature, and the teacher's own slip", async ({
  as,
  appLocale,
  msg,
}) => {
  test.setTimeout(6 * 60_000);
  test.skip(process.env.MEDIA_UPLOADS_ENABLED !== "true", "signatures need picture uploads switched on");
  const db = new PrismaClient();
  const payer = appLocale === "en" ? ("manager" as const) : ("receptionist" as const);
  const signaturePage = appLocale === "en" ? "/settings/staff" : "/account?tab=signature";
  const fixture = await insertPaidSession(db, uniqueTag(E2E_USER_PREFIX).toLowerCase(), ACCOUNTS[payer].email);
  try {
    const staff = await as(payer);

    // Their signature: drawn, saved, shown as on file.
    await staff.goto(`/${appLocale}${signaturePage}`);
    await expectHealthy(staff, appLocale);
    const controls = staff
      .getByRole("button", { name: msg("Signatures.add"), exact: true })
      .or(staff.getByRole("button", { name: msg("Signatures.change"), exact: true }))
      .first();
    await controls.click();
    const save = openDialog(staff).getByRole("button", { name: msg("Signatures.save"), exact: true });
    await expect(save).toBeDisabled();
    await drawSignature(staff);
    await save.click();
    await expect(staff.getByText(msg("Signatures.saved"), { exact: true }).first()).toBeVisible();
    await expect(staff.getByRole("button", { name: msg("Signatures.change"), exact: true }).first()).toBeVisible();

    // On the session page the short receipt is what opens; Details is a tab away.
    const manager = await as("manager");
    await manager.goto(`/${appLocale}/sessions/${fixture.sessionId}`);
    await expectHealthy(manager, appLocale);
    const short = manager.locator("[data-receipt-short]").first();
    await expect(short).toBeVisible();
    await expect(manager.locator("[data-receipt-details]")).toBeHidden();
    await manager.getByRole("tab", { name: msg("Sessions.receipt.tabs.details"), exact: true }).click();
    await expect(manager.locator("[data-receipt-details]")).toBeVisible();
    await expect(short).toBeHidden();

    // The print: the two shares under Collected, ten students, both signature lines, one page.
    await manager.goto(`/${appLocale}/sessions/${fixture.sessionId}/print`);
    await expectHealthy(manager, appLocale);
    const totals = manager.locator("[data-receipt-summary]");
    await expect(totals.locator("[data-receipt-collected]")).toHaveText(formatMoney(fixture.collected, appLocale));
    await expect(totals).toContainText(msg("Sessions.receipt.centerShare"));
    await expect(totals).toContainText(formatMoney(fixture.branchShare, appLocale));
    await expect(totals).toContainText(msg("Sessions.receipt.teacherShare"));
    await expect(totals).toContainText(formatMoney(fixture.teacherShare, appLocale));
    await expect(manager.locator("[data-receipt-students]").getByRole("listitem")).toHaveCount(10);
    // BUG1: each student's payment method, beside what they paid.
    await expect(manager.locator("[data-receipt-students] [data-receipt-method]")).toHaveCount(10);
    await expect(manager.locator("[data-receipt-details]")).toHaveCount(0);
    const signatures = manager.locator("[data-print-signatures]");
    await expect(signatures).toContainText(msg("SessionPrint.paidBy"));
    await expect(signatures).toContainText(msg("SessionPrint.teacherSignature"));
    // One picture: the payer's. The teacher's line is always empty.
    await expect(signatures.locator("[data-signature]")).toHaveCount(1);
    await expect
      .poll(() => signatures.locator("[data-signature]").evaluate((image: HTMLImageElement) => image.naturalWidth))
      .toBeGreaterThan(0);
    const pdf = await manager.pdf({ preferCSSPageSize: true });
    expect(pdfPages(pdf), "ten students fit one A4 page").toBe(1);

    // The receptionist prints the same paper without the shares (spec §7 criterion 9).
    const desk = await as("receptionist");
    await desk.goto(`/${appLocale}/sessions/${fixture.sessionId}/print`);
    await expect(desk.locator("[data-receipt-collected]")).toBeVisible();
    await expect(desk.locator("[data-receipt-summary]")).not.toContainText(msg("Sessions.receipt.centerShare"));
    await expect(desk.locator("[data-receipt-summary]")).not.toContainText(msg("Sessions.receipt.teacherShare"));

    // The teacher: Settlements → View slip — the branch's slip, with the payer's signature.
    const teacher = await as("teacherDowntown");
    await teacher.goto(`/${appLocale}/teacher/settlements`);
    await expectHealthy(teacher, appLocale);
    const row = teacher.getByRole("listitem").filter({ hasText: fixture.title });
    await expect(row.getByRole("link", { name: msg("Settlements.teacher.print"), exact: true })).toBeVisible();
    await row.getByRole("link", { name: msg("Settlements.teacher.viewSlip"), exact: true }).click();
    await teacher.waitForURL(new RegExp(`/teacher/settlements/${fixture.sessionId}/slip$`));
    const slip = teacher.locator("[data-settlement-slip]");
    await expect(slip).toContainText(formatMoney(fixture.teacherShare, appLocale));
    await expect(slip.locator("[data-signature]")).toHaveCount(1);
    // BUG1: this payout has no part, as one from before BUG1: said, never guessed.
    await expect(slip).toContainText(msg("Settlements.slip.paidWith"));
    await expect(slip).toContainText(msg("PaidWith.notRecorded"));

    // Another teacher cannot open it.
    const other = await as("teacherShared");
    await other.goto(`/${appLocale}/teacher/settlements/${fixture.sessionId}/slip`);
    await expect(other.locator("[data-settlement-slip]")).toHaveCount(0);

    // Removed: the line is blank again, on a paper printed before too.
    await staff.goto(`/${appLocale}${signaturePage}`);
    await staff.getByRole("button", { name: msg("Signatures.remove"), exact: true }).first().click();
    await openDialog(staff).getByRole("button", { name: msg("Signatures.remove"), exact: true }).click();
    await expect(staff.getByText(msg("Signatures.removed"), { exact: true }).first()).toBeVisible();
    await teacher.reload();
    await expect(slip).toBeVisible();
    await expect(slip.locator("[data-signature]")).toHaveCount(0);
  } finally {
    try {
      await fixture.remove();
    } finally {
      await db.$disconnect();
    }
  }
});
