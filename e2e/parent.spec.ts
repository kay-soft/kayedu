import { PrismaClient } from "@prisma/client";

import { formatMoney } from "../lib/format";
import { e2eEmail, nameTag } from "../scripts/lib/e2e-users";
import { ACCOUNTS } from "./support/accounts";
import { expect, expectHealthy, test } from "./support/fixtures";
import { t } from "./support/i18n";
import { signUp, signUpProjectOnly } from "./support/signup";
import { dayFromToday, expectToast, field, fillNamePair, firstDetailLink, openDialog } from "./support/ui";

/**
 * Journey 8 — the parent (SYS Part A, F3): the child selector and the
 * read-only mirror; and onboarding a new parent with a one-time code (OD-6
 * decided). A Parent sign-up (F4) links nothing by itself: it sees
 * "No child linked yet" until it uses a code. The branch prints a code; the
 * parent links with it at /family/join (the code in the URL fragment) and
 * lands in the portal; then unlinks from Account → Family, which frees the
 * slot so the journey can run again. GO3B (D-GO3B): the code opens that branch
 * only, and the branch closes only itself. BUG3: every one-time code is shown in
 * one window beside the page, also "New code" on an invitation that is waiting.
 */

test("a linked parent switches between children in a read-only mirror", async ({ as, appLocale, msg }) => {
  const page = await as("parentFamily");
  await page.goto(`/${appLocale}/parent`);
  await expectHealthy(page, appLocale);
  const selector = page.getByLabel(msg("ParentPortal.childSelectorLabel"));
  await expect(selector).toBeVisible();
  // GO3B (D-GO3B-5): under the selector for every parent, whatever they see.
  await expect(page.getByText(msg("Family.parent.missingCenter"), { exact: true })).toBeVisible();
  await selector.click();
  const options = page.getByRole("option");
  await expect(options, "two linked children, one per branch").toHaveCount(2);
  await options.last().click();
  await expect(page).toHaveURL(/[?&]child=/);
  await expectHealthy(page, appLocale);
  // Read-only: no form control writes anything (only the date filter / child selector).
  await expect(page.getByRole("button", { name: /save|submit|enrol|reserve|cancel request|rate/i })).toHaveCount(0);
});

test("a parent whose one child studies at two branches sees both", async ({ as, appLocale, msg }) => {
  const page = await as("parentNokhba");
  await page.goto(`/${appLocale}/parent`);
  await expectHealthy(page, appLocale);
  // GO3B: the same line on every page with a selector, and in Account → Family.
  for (const path of ["parent/calendar", "parent/classes", "parent/assessments", "parent/performance", "account?tab=family"]) {
    await page.goto(`/${appLocale}/${path}`);
    await expect(page.getByText(msg("Family.parent.missingCenter"), { exact: true })).toBeVisible();
    await expectHealthy(page, appLocale);
  }
});

// AA14 (A2, D-AA14-22): the child's own paid amounts, and a Purchases section — never a share or a cut.
test("a parent sees what was paid for the child's sessions, and the child's purchases", async ({ as, appLocale, msg }) => {
  const db = new PrismaClient();
  try {
    const link = await db.familyLink.findFirstOrThrow({
      where: { status: "ACTIVE", parentUser: { email: ACCOUNTS.parentFamily.email } },
      orderBy: { createdAt: "asc" },
      select: { studentUser: { select: { studentProfiles: { select: { id: true, centerId: true } } } } },
    });
    const [profile] = link.studentUser.studentProfiles;
    const paid = await db.payment.findFirst({
      where: {
        centerId: profile.centerId,
        studentProfileId: profile.id,
        voided: false,
        refunded: false,
        session: { date: { gte: dayFromToday(-20), lt: dayFromToday(0) } },
      },
      select: { amount: true },
    });
    const page = await as("parentFamily");
    await page.goto(`/${appLocale}/parent?child=${profile.id}`);
    await expectHealthy(page, appLocale);
    if (paid) {
      await expect(
        page.getByText(t(appLocale, "ParentPortal.money.paid", { amount: formatMoney(paid.amount, appLocale) }), { exact: true }).first(),
      ).toBeVisible();
    }
    const purchases = page.locator("#purchases");
    await expect(purchases.getByText(msg("ParentPortal.purchases.title"), { exact: true })).toBeVisible();
    await expect(page.locator("main")).not.toContainText(msg("Sessions.receipt.centerShare"));
    await expect(page.locator("main")).not.toContainText(msg("Sessions.receipt.teacherShare"));
  } finally {
    await db.$disconnect();
  }
});

// BUG3 (note 15): "New code" made a code and showed nothing, because the row that
// held its dialog left the page with the answer. Both codes open the same window.
test("@write a student invites a parent, then asks for a new code: each one is shown, and the old one stops working", async ({ page, appLocale, msg, e2eTag: tag }, testInfo) => {
  signUpProjectOnly(testInfo);
  await signUp(page, appLocale, { firstName: "Eetoo", lastName: `Inviter ${nameTag(tag)}`, email: e2eEmail(tag, "inviter") });
  await expect(page).toHaveURL(/\/student\/onboarding/);
  await page.goto(`/${appLocale}/account?from=student&tab=family`);
  await expectHealthy(page, appLocale);

  await page.getByRole("button", { name: msg("Family.student.invite"), exact: true }).click();
  const form = openDialog(page);
  await fillNamePair(form, { first: "Eetoo", last: "Guardian" }, { parent: true });
  await form.locator('input[name="parentPhone"]').fill(`011${String(Date.now()).slice(-8)}`);
  await form.getByRole("button", { name: msg("Family.invite.submit"), exact: true }).click();

  const codeWindow = page.getByRole("dialog", { name: msg("Family.invite.issuedTitle"), exact: true });
  const shownCode = async () => {
    await expect(codeWindow).toBeVisible();
    for (const key of ["Family.code.copy", "Family.code.print"]) await expect(codeWindow.getByRole("button", { name: msg(key), exact: true })).toBeVisible();
    await expect(codeWindow.getByRole("link", { name: msg("Family.code.whatsapp"), exact: true })).toHaveAttribute("href", /^https:\/\/wa\.me\//);
    const text = ((await codeWindow.locator("bdi.font-mono").first().textContent()) ?? "").trim();
    expect(text).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    return text;
  };
  const first = await shownCode();
  await codeWindow.getByRole("button", { name: msg("Family.invite.done"), exact: true }).last().click();
  await expect(codeWindow).toBeHidden();

  await page.getByRole("button", { name: msg("Family.student.newCode"), exact: true }).click();
  await openDialog(page).getByRole("button", { name: msg("Family.student.newCode"), exact: true }).click();
  const second = await shownCode();
  expect(second === first, "a new code, not the old one again").toBe(false);
  await codeWindow.getByRole("button", { name: msg("Family.invite.done"), exact: true }).last().click();
  await expect(codeWindow).toBeHidden();
  // One invitation is waiting: the new code took the old one's place.
  await expect(page.getByRole("button", { name: msg("Family.student.newCode"), exact: true })).toHaveCount(1);
});

test("@write a new parent sign-up links nothing; it links with the branch's printed code, then unlinks", async ({ page, as, appLocale, msg, e2eTag: tag }, testInfo) => {
  signUpProjectOnly(testInfo);
  // A seeded student's page, where the branch prints the code.
  const manager = await as("manager");
  await manager.goto(`/${appLocale}/students`);
  await (await firstDetailLink(manager, "/students")).click();

  // F4: a Parent sign-up lands on the parent portal's "Link your child".
  await signUp(page, appLocale, { firstName: "Eetoo", lastName: `Parent ${nameTag(tag)}`, email: e2eEmail(tag, "parent") }, "PARENT");
  await expect(page).toHaveURL(new RegExp(`/${appLocale}/parent`));
  await page.goto(`/${appLocale}/parent`);
  await expectHealthy(page, appLocale);
  await expect(page.getByText(msg("ParentPortal.noChildren"))).toBeVisible();

  // The branch prints a code (shown once, in the dialog).
  const generate = manager.getByRole("button", { name: new RegExp(`^(${msg("Family.branch.generate")}|${msg("Family.branch.regenerate")})$`) });
  // The card first (so a count of zero means "not rendered", not "not rendered yet"); a missing
  // button is a failure with a name, never a 30 s wait inside isDisabled; a disabled one is the
  // only skip.
  await expect(manager.getByText(msg("Family.branch.title"), { exact: true }).first()).toBeVisible();
  expect(await generate.count(), "the student page's Parent access card offers Generate / Replace the code").toBeGreaterThan(0);
  test.skip(await generate.isDisabled(), "this student's two parent places are in use");
  await generate.click();
  const dialog = openDialog(manager);
  await dialog.getByRole("button", { name: new RegExp(`^(${msg("Family.branch.generate")}|${msg("Family.branch.regenerate")})$`) }).click();
  const code = (await dialog.locator("bdi.font-mono").first().textContent())?.trim() ?? "";
  expect(code, "the code is shown once").toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);

  // The parent links with it: the code travels in the fragment.
  await page.goto(`/${appLocale}/family/join#${code.replace("-", "")}`);
  await expect(page.getByLabel(field(msg("Family.join.codeLabel")))).toHaveValue(code.replace("-", ""));
  await page.getByRole("button", { name: msg("Family.join.submit") }).click();
  await expect(page).toHaveURL(new RegExp(`/${appLocale}/parent`));
  await expectHealthy(page, appLocale);
  await expect(page.getByText(msg("ParentPortal.noChildren"))).toHaveCount(0);

  // The same code again is refused. (Wait for the fragment's prefill first, as above: the code
  // reaches the field only after hydration, and an earlier click submits an empty field.)
  await page.goto(`/${appLocale}/family/join#${code.replace("-", "")}`);
  await expect(page.getByLabel(field(msg("Family.join.codeLabel")))).toHaveValue(code.replace("-", ""));
  await page.getByRole("button", { name: msg("Family.join.submit") }).click();
  await expect(page.getByText(msg("Family.errors.alreadyLinked")).or(page.getByText(msg("Family.errors.invalidCode"))).first()).toBeVisible();

  // GO3B (D-GO3B-6): the branch removes the parent — it closes itself, and the
  // parent's page has no branch to show.
  await manager.reload();
  const row = manager.getByRole("listitem").filter({ hasText: `Parent ${nameTag(tag)}` });
  await row.getByRole("button", { name: msg("Family.branch.revoke"), exact: true }).click();
  await row.getByLabel(field(msg("Family.branch.reason"))).fill("e2e");
  await row.getByRole("button", { name: msg("Family.branch.revoke"), exact: true }).click();
  await expectToast(manager, msg("Toasts.familyAccessRemoved"));
  await expect(row).toHaveCount(0);
  await page.goto(`/${appLocale}/parent`);
  await expect(page.getByText(msg("ParentPortal.noBranchTitle"))).toBeVisible();
  await expect(page.getByText(msg("Family.parent.missingCenter"), { exact: true })).toBeVisible();
  await expectHealthy(page, appLocale);

  // The parent unlinks from Account → Family; reads stop.
  await page.goto(`/${appLocale}/account?from=parent&tab=family`);
  await page.getByRole("button", { name: msg("Family.parent.unlink") }).first().click();
  await openDialog(page).getByRole("button", { name: msg("Family.parent.unlink") }).click();
  // Wait for the outcome (the child's row gives way to the empty card): navigating at once can
  // abort the request in flight. The toast is there although its button went with the row (UP1).
  await expectToast(page, msg("Toasts.familyUnlinked"));
  await expect(page.getByText(msg("Family.parent.noChildren"))).toBeVisible();
  await page.goto(`/${appLocale}/parent`);
  await expect(page.getByText(msg("ParentPortal.noChildren"))).toBeVisible();
});
