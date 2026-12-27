import { PrismaClient } from "@prisma/client";
import type { Locator, Page } from "@playwright/test";

import { formatDate, formatMoney, formatTimeRange } from "@/lib/format";

import { SEED, uniqueTag } from "./support/accounts";
import { expect, expectHealthy, test } from "./support/fixtures";
import { nameTag } from "../scripts/lib/e2e-users";
import { t, tPattern, type AppLocale } from "./support/i18n";
import { cairoTime, createLiveOneOff, openDeskPanel, registerStudent } from "./support/live-session";
import { insertSellAtFixture } from "./support/session-fixtures";
import { choose, conflictTick, dayFromToday, escapeRegExp, field, fillNamePair, openDialog, pickDate, rosterMenuItem, shownSurname, submitConfirmingConflicts } from "./support/ui";

/**
 * Journey 4 — the receptionist (SYS Part A): the desk (session mode, scan or
 * search, confirm, auto Present/Late), add a student, the roster's
 * absent-switch that voids a payment, End session, and the receipt + print.
 * The profit denial (spec §7 criterion 9) by URL. Y8: a one-time session's
 * confirm panel offers no "Enroll in the class" (always this session only), and
 * enrolling a student of another grade stops at the grade warning step first.
 * Y14: a workbook attached to a one-off is bought at check-in in the same
 * confirm, and shows on the roster (book badge) and the receipt (Workbooks).
 * Z6: a workbook created with copies, restocked at a new price, sold out
 * (Out of stock), settled, then deleted from its page.
 * AA8 (replaces Z7's code-text journey): a code-card product on /codes with
 * its quantity received at creation, two cards sold from the desk's Sell to a
 * walk-in, 3 on hand, no code shown anywhere; and "Sell at" — a workbook sold
 * at a chosen session shows on that session only.
 * AA14 (U1): digits find a real code or phone only ("696" finds nobody, "4946"
 * the student whose phone holds it). AA14 (A1): Overtime is the receptionist's
 * too — without the cut once someone has paid.
 * AA6: Overtime on a live card moves the end and, with a new branch cut, splits
 * the recorded payment again — one line on the receipt, no void listed — and a
 * refused reschedule links to the paid student's own Void.
 */

test("the desk renders, a search finds a seeded student, and profit pages refuse the receptionist", async ({ as, appLocale, msg }) => {
  const page = await as("receptionist");
  await page.goto(`/${appLocale}/reception`);
  await expectHealthy(page, appLocale);
  await expect(page.getByText(msg("Reception.liveRailTitle"), { exact: true })).toBeVisible();
  const search = page.getByRole("combobox", { name: msg("Reception.searchLabel") }).or(page.getByLabel(msg("Reception.searchLabel"))).first();
  await search.fill("Youssef");
  // Z12 (D-Z12): search matches either language; the result shows the reader's
  // language (يوسف on an Arabic page).
  await expect(page.getByRole("option", { name: /Youssef|يوسف/ }).first()).toBeVisible();

  for (const route of ["/analytics", "/settlements", "/refunds", "/expenses", "/approvals", "/settings"]) {
    await page.goto(`/${appLocale}${route}`);
    await expect(page, `${route} is not the receptionist's`).not.toHaveURL(new RegExp(`/${appLocale}${route}$`));
  }
});

// AA14 (U1, D-AA14-1): Laila Moussa (Nasr City, +201051354946) was found by "696", which only her
// parent's phone holds. A short number is a code's start; a phone needs four digits in a row.
test("search finds real matches only: 696 finds nobody, 4946 finds Laila, a name by its start", async ({ as, appLocale, msg }) => {
  const db = new PrismaClient();
  const seeded = await db.studentProfile
    .findFirstOrThrow({
      where: { firstName: "Laila", lastName: "Moussa", center: { name: SEED.nasrCity }, phone: { not: null } },
      select: { phone: true },
    })
    .finally(() => db.$disconnect());
  const page = await as("managerNasr");
  await page.goto(`/${appLocale}/reception`);
  await expectHealthy(page, appLocale);
  const search = page.getByRole("combobox", { name: msg("Reception.searchLabel") }).or(page.getByLabel(msg("Reception.searchLabel"))).first();
  const laila = page.getByRole("option", { name: /Laila|ليلى/ });
  // 4946 on today's seed: the last four digits of her own phone.
  await search.fill(seeded.phone!.slice(-4));
  await expect(laila.first()).toBeVisible();
  await search.fill("696");
  await expect(laila).toHaveCount(0);
  await expect(page.getByRole("option")).toHaveCount(0);
  await search.fill("lai");
  await expect(laila.first()).toBeVisible();
  // The middle of a name is not its start.
  await search.fill("aila");
  await expect(laila).toHaveCount(0);
});

test("@write the daily loop: register, check in, switch to Absent (voids), end, receipt, print", async ({ as, appLocale, msg }) => {
  // The session is live from (now - 15 min, clamped to 00:00) to (now + 45 min,
  // clamped to 23:59), all on today's Cairo date, so any hour works - except
  // the last minutes of the day, when the session would end under the test.
  const nowCairo = cairoTime(0);
  test.skip(nowCairo > "23:49", "needs a few minutes before Cairo midnight for a live session to survive the run");

  // A live one-time session of our own (a manager adds it — reception cannot).
  const manager = await as("manager");
  const title = `${uniqueTag()} Desk`;
  const sessionUrl = await createLiveOneOff(manager, appLocale, title);
  const sessionPath = new URL(sessionUrl).pathname;

  // The receptionist registers a brand-new student (unique name and phone).
  const desk = await as("receptionist");
  const last = nameTag(uniqueTag("Lst"));
  await desk.goto(`/${appLocale}/students`);
  await desk.getByRole("button", { name: msg("Students.add"), exact: true }).click();
  const add = openDialog(desk);
  await fillNamePair(add, { first: "Eetoo", last });
  await add.getByLabel(field(msg("People.fields.phone"))).fill(`015${String(Date.now()).slice(-8)}`);
  // Y8: Grade 4 — a grade Downtown offers but no Downtown class teaches, so
  // enrolling this student in any class below meets the grade warning.
  await choose(add, msg("Students.fields.grade"), /^(Grade 4|الصف الرابع)$/);
  await add.getByRole("button", { name: msg("Students.add"), exact: true }).click();
  await expect(add).toBeHidden();

  // Session-first check-in at the desk.
  await desk.goto(`/${appLocale}/reception`);
  const card = desk.getByRole("listitem").filter({ hasText: title }).or(desk.getByRole("article").filter({ hasText: title })).first();
  await card.getByRole("link", { name: msg("Reception.card.startAttending") }).or(card.getByRole("button", { name: msg("Reception.card.startAttending") })).first().click();
  await expect(desk.getByText(msg("Reception.sessionMode.attending")).first()).toBeVisible();
  const input = desk.getByPlaceholder(msg("Reception.sessionMode.placeholder"));
  await input.fill(last);
  await desk.getByText(shownSurname(last)).first().click();
  // Y8: a one-time session has no class — the panel offers no "Enroll in the class".
  await expect(desk.getByRole("button", { name: msg("Reception.submit"), exact: true })).toBeVisible();
  await expect(desk.getByRole("button", { name: msg("Reception.joinChoice.enrol"), exact: true })).toHaveCount(0);
  await desk.getByRole("button", { name: msg("Reception.submit"), exact: true }).click();
  // Attendance and payment are one action — wait for its answer before leaving the page.
  await expect(desk.getByText(tPattern(appLocale, "Reception.sessionMode.checkedInAs")).first()).toBeVisible();

  // A receptionist cannot correct attendance (no `attendance.correct` /
  // `payment.void` in the baseline, spec §3) — the roster's buttons are off.
  await desk.goto(sessionPath);
  const deskRow = desk.getByRole("listitem").filter({ hasText: shownSurname(last) }).first();
  // Z15: the roster row is a card; Present / Late / Absent are in its menu, and Absent stays disabled here.
  await expect(await rosterMenuItem(desk, deskRow, appLocale, msg("Sessions.attendance.ABSENT"))).toBeDisabled();
  await desk.keyboard.press("Escape");

  // The manager switches the paid student to Absent: the payment is voided, with a reason.
  await manager.goto(sessionPath);
  const row = manager.getByRole("listitem").filter({ hasText: shownSurname(last) }).first();
  await (await rosterMenuItem(manager, row, appLocale, msg("Sessions.attendance.ABSENT"))).click();
  const voidDialog = openDialog(manager);
  await voidDialog.getByLabel(field(msg("Sessions.roster.voidDialog.reasonLabel"))).fill("e2e: checked in by mistake");
  await voidDialog.getByRole("button", { name: msg("Sessions.roster.voidDialog.confirm"), exact: true }).click();
  // AA7 old → new: the receipt opens on the short one — the void is one line under Changes
  // ("Payment voided" was matched only as a substring, and in Arabic only in the hidden Details tab).
  const shortChanges = manager.locator("[data-receipt-short-changes]").first();
  await expect(shortChanges).toContainText(tPattern(appLocale, "Sessions.receipt.short.voidedAmount"));
  await expect(shortChanges).toContainText("e2e: checked in by mistake");

  // Back at the desk: End session (session.close is the receptionist's) — irreversible, confirmed.
  await desk.reload();

  // End session — irreversible, behind a confirmation.
  await desk.getByRole("button", { name: msg("Sessions.endSession.button"), exact: true }).first().click();
  await openDialog(desk).getByRole("button", { name: msg("Sessions.endSession.confirm"), exact: true }).click();
  await expect(desk.getByText(msg("Sessions.closure.locked")).first()).toBeVisible();
  // AA7 old → new: the receipt opens on the short one — the void is one line under Changes;
  // the Voided payments section is the Details tab's.
  await expect(desk.locator("[data-receipt-short-changes]").first()).toContainText("e2e: checked in by mistake");
  await openReceiptDetails(desk, appLocale);
  await expect(desk.getByText(new RegExp(t(appLocale, "Sessions.receipt.voidsTitle"))).first()).toBeVisible();

  // The print view renders on its own: the short receipt, the two signature lines, no Details.
  await desk.goto(`${sessionPath}/print`.replace(`/${appLocale}/sessions`, `/${appLocale}/sessions`));
  await expectHealthy(desk, appLocale);
  await expect(desk.locator("[data-receipt-short-changes]")).toContainText("e2e: checked in by mistake");
  await expect(desk.locator("[data-print-signatures]")).toContainText(msg("SessionPrint.teacherSignature"));
  await expect(desk.locator("[data-receipt-details]")).toHaveCount(0);

  // Y8: the manager enrols the new student from their page — a class of another
  // grade stops at "Is this the right student?" before anything is written.
  await manager.goto(`/${appLocale}/students?q=${encodeURIComponent(last)}`);
  await manager.getByRole("link", { name: shownSurname(last) }).first().click();
  await manager.waitForURL(/\/students\/[0-9a-f-]{36}$/);
  const enrolledBefore = await manager.getByText(msg("Students.enrollments.empty")).count();
  // A seeded class of another grade (Grade 12), never "the first": a journey running at the same
  // time may have just made a class with no grade, which warns about nothing.
  await choose(manager, msg("Students.enrol.classLabel"), appLocale === "ar" ? /الثاني عشر/ : /Grade 12/);
  await manager.getByRole("button", { name: msg("Students.enrol.submit"), exact: true }).click();
  const warning = manager.getByRole("alertdialog");
  // exact: the body ends with the title's sentence too (CP2 item 8).
  await expect(warning.getByText(msg("Reception.gradeWarning.title"), { exact: true })).toBeVisible();
  await expect(warning.getByRole("button", { name: msg("Reception.gradeWarning.continue"), exact: true })).toBeVisible();
  // No class of Grade 4 holds them, so changing their grade here is offered.
  await expect(warning.getByRole("button", { name: tPattern(appLocale, "Reception.gradeWarning.change") })).toBeEnabled();
  // Z4 (D-Z04): "Move them to …" is offered only while they hold classes of their grade here — none yet.
  await expect(warning.getByRole("button", { name: tPattern(appLocale, "Reception.gradeWarning.move") })).toHaveCount(0);
  await warning.getByRole("button", { name: msg("Reception.gradeWarning.cancel"), exact: true }).click();
  await expect(warning).toBeHidden();
  // Cancel wrote nothing: still no enrolment.
  await manager.reload();
  await expect(manager.getByText(msg("Students.enrollments.empty"))).toHaveCount(enrolledBefore);
});


test("@write discounts: a session-wide discount pre-fills at the desk, one student gets their own, roster and receipt show both", async ({ as, appLocale, msg }) => {
  // Y11 (D-Y11). Same live one-time session as the daily loop.
  const nowCairo = cairoTime(0);
  test.skip(nowCairo > "23:49", "needs a few minutes before Cairo midnight for a live session to survive the run");
  // Z-E2E: three registrations, three check-ins and two discount dialogs — about
  // 25 server round trips, 3.5 min on staging (7-10 s each), against a 4 min default.
  test.setTimeout(8 * 60_000);

  const manager = await as("manager");
  const title = `${uniqueTag()} Disc`;
  const sessionPath = new URL(await createLiveOneOff(manager, appLocale, title)).pathname;

  // The manager sets "Discount for this session": 10 %, the teacher bears it.
  await manager.goto(sessionPath);
  await manager.getByRole("button", { name: msg("Discounts.sessionButton"), exact: true }).click();
  const sessionDialog = openDialog(manager);
  await sessionDialog.getByLabel(msg("Discounts.dialog.valuePercent")).fill("10");
  await sessionDialog.getByRole("button", { name: msg("Discounts.dialog.bearerTeacher"), exact: true }).click();
  await sessionDialog.getByLabel(msg("Discounts.dialog.reason")).fill("e2e: exam week");
  // The live preview is the server's answer.
  await expect(sessionDialog.getByText(msg("Discounts.dialog.collected"), { exact: true })).toBeVisible();
  await sessionDialog.getByRole("button", { name: msg("Discounts.dialog.save"), exact: true }).click();
  await expect(sessionDialog).toBeHidden();
  await expect(manager.getByLabel(tPattern(appLocale, "Discounts.sessionBadgeLabel")).first()).toBeVisible();

  // The receptionist checks a student in: the session's discount is pre-filled,
  // and without payment.discount it cannot be changed or removed.
  const lastOne = nameTag(uniqueTag("Dsa"));
  const lastTwo = nameTag(uniqueTag("Dsb"));
  await registerStudent(manager, appLocale, lastOne);
  await registerStudent(manager, appLocale, lastTwo);
  const desk = await as("receptionist");
  await openDeskPanel(desk, appLocale, title, lastOne);
  await expect(desk.getByText(tPattern(appLocale, "Discounts.control.session")).first()).toBeVisible();
  await expect(desk.getByRole("button", { name: msg("Discounts.control.change"), exact: true })).toHaveCount(0);
  await desk.getByRole("button", { name: msg("Reception.submit"), exact: true }).click();
  await expect(desk.getByText(tPattern(appLocale, "Reception.sessionMode.checkedInAs")).first()).toBeVisible();

  // The manager gives the second student their own: 20 EGP, the teacher bears it.
  await openDeskPanel(manager, appLocale, title, lastTwo);
  await manager.getByRole("button", { name: msg("Discounts.control.change"), exact: true }).click();
  const own = openDialog(manager);
  await own.getByRole("button", { name: msg("Discounts.dialog.amount"), exact: true }).click();
  await own.getByLabel(msg("Discounts.dialog.valueAmount")).fill("20");
  await own.getByRole("button", { name: msg("Discounts.dialog.bearerTeacher"), exact: true }).click();
  await own.getByLabel(msg("Discounts.dialog.reason")).fill("e2e: sibling");
  await expect(own.getByText(msg("Discounts.dialog.collected"), { exact: true })).toBeVisible();
  await own.getByRole("button", { name: msg("Discounts.dialog.apply"), exact: true }).click();
  await expect(own).toBeHidden();
  await expect(manager.getByText(tPattern(appLocale, "Discounts.control.custom")).first()).toBeVisible();
  await manager.getByRole("button", { name: msg("Reception.submit"), exact: true }).click();
  await expect(manager.getByText(tPattern(appLocale, "Reception.sessionMode.checkedInAs")).first()).toBeVisible();

  // Z5 (D-Z05 item 1) — a third student: 20 %, split by percent (the default
  // for a percent discount), the branch bears 25 % of it; the preview shows
  // each part in money and in percent.
  const lastThree = nameTag(uniqueTag("Dsc"));
  await registerStudent(manager, appLocale, lastThree);
  await openDeskPanel(manager, appLocale, title, lastThree);
  await manager.getByRole("button", { name: msg("Discounts.control.change"), exact: true }).click();
  const split = openDialog(manager);
  await split.getByLabel(msg("Discounts.dialog.valuePercent")).fill("20");
  await split.getByRole("button", { name: msg("Discounts.dialog.bearerSplit"), exact: true }).click();
  // The split's own toggle — "Discount as" has a Percent button too.
  await expect(
    split
      .getByRole("group", { name: msg("Discounts.dialog.splitAs"), exact: true })
      .getByRole("button", { name: msg("Discounts.dialog.splitPercent"), exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await split.getByLabel(msg("Discounts.dialog.branchPercent")).fill("25");
  await split.getByLabel(msg("Discounts.dialog.reason")).fill("e2e: split by percent");
  await expect(split.getByText(tPattern(appLocale, "Discounts.dialog.partWithPercent")).first()).toBeVisible();
  await split.getByRole("button", { name: msg("Discounts.dialog.apply"), exact: true }).click();
  await expect(split).toBeHidden();
  await manager.getByRole("button", { name: msg("Reception.submit"), exact: true }).click();
  await expect(manager.getByText(tPattern(appLocale, "Reception.sessionMode.checkedInAs")).first()).toBeVisible();

  // The roster: every paid row carries the green Discount badge, the amount in its name.
  await manager.goto(sessionPath);
  for (const last of [lastOne, lastTwo, lastThree]) {
    const row = manager.getByRole("listitem").filter({ hasText: shownSurname(last) }).first();
    await expect(row.getByLabel(tPattern(appLocale, "Discounts.badgeLabel"))).toBeVisible();
  }
  // AA7 (T18, T22) — the short receipt first: Collected, the two shares straight
  // under it, and the discounts given with each side's part.
  const shortTotals = manager.locator("[data-receipt-short] [data-receipt-summary]").first();
  await expect(shortTotals.locator("[data-receipt-collected]")).toBeVisible();
  for (const key of ["centerShare", "teacherShare", "short.discounts"]) {
    await expect(shortTotals).toContainText(msg(`Sessions.receipt.${key}`));
  }
  // Z5 (D-Z05 item 3) — the Details tab: the totals table with a bold Collected
  // row — gross, the discounts each side bore.
  await openReceiptDetails(manager, appLocale);
  await expect(manager.locator("[data-receipt-total-row]").first()).toContainText(msg("Sessions.receipt.collected"));
  await expect(manager.getByText(msg("Sessions.receipt.gross"), { exact: true })).toBeVisible();
  await expect(manager.getByText(msg("Sessions.receipt.discountsTeacher"), { exact: true })).toBeVisible();
  await expect(manager.getByText(msg("Sessions.receipt.discountsBranch"), { exact: true })).toBeVisible();
  await expect(manager.getByRole("heading", { name: msg("Sessions.receipt.discountsTitle"), exact: true })).toBeVisible();
  // The split line: each part in money and in percent of the discount.
  await expect(manager.getByText(tPattern(appLocale, "Sessions.receipt.discountBorneSplit")).first()).toBeVisible();
});

test("@write workbooks at check-in: attach to a one-off, tick Bought at the desk, the roster's badge and the receipt's Workbooks section", async ({ as, appLocale, msg }) => {
  // Y14 (D-Y14). Same live one-time session as the daily loop; the workbook is
  // the seed's "Exam-week booklet" (Downtown, Mona's, EGP 50, copies on hand).
  const nowCairo = cairoTime(0);
  test.skip(nowCairo > "23:49", "needs a few minutes before Cairo midnight for a live session to survive the run");
  const BOOKLET = "Exam-week booklet";

  const manager = await as("manager");
  const title = `${uniqueTag()} Wbk`;
  const sessionPath = new URL(await createLiveOneOff(manager, appLocale, title)).pathname;

  // The manager attaches the booklet to this one session (a one-off has no class).
  await manager.goto(sessionPath);
  await choose(manager, msg("Workbooks.sessionCard.attachLabel"), new RegExp(BOOKLET));
  await manager.getByRole("button", { name: msg("Workbooks.sessionCard.attach"), exact: true }).click();
  await expect(manager.getByText(msg("Workbooks.sessionCard.thisSession"), { exact: true }).first()).toBeVisible();

  // The receptionist checks a student in with "Bought" ticked: one confirm, one receipt.
  const last = nameTag(uniqueTag("Wbk"));
  await registerStudent(manager, appLocale, last);
  const desk = await as("receptionist");
  await openDeskPanel(desk, appLocale, title, last);
  await desk.getByLabel(new RegExp(BOOKLET)).first().check();
  await desk.getByRole("button", { name: msg("Reception.submit"), exact: true }).click();
  await expect(desk.getByText(tPattern(appLocale, "Reception.sessionMode.checkedInAs")).first()).toBeVisible();
  await expect(desk.getByText(tPattern(appLocale, "Workbooks.checkIn.soldLine")).first()).toBeVisible();

  // The roster: the book badge on the student's row, with the sale and its Void.
  await manager.goto(sessionPath);
  const row = manager.getByRole("listitem").filter({ hasText: shownSurname(last) }).first();
  await expect(row.getByLabel(tPattern(appLocale, "Workbooks.checkIn.badgeLabel"))).toBeVisible();
  // exact: the payment's own "Void — recorded by mistake" sits on the same row.
  await expect(row.getByRole("button", { name: msg("Workbooks.void.button"), exact: true })).toBeVisible();
  // AA7: the short receipt names the workbook beside whoever bought it, and its money apart.
  const short = manager.locator("[data-receipt-short]").first();
  await expect(short.locator("[data-receipt-students]")).toContainText(tPattern(appLocale, "Sessions.receipt.short.bought"));
  await expect(short.locator("[data-receipt-summary]")).toContainText(msg("Sessions.receipt.short.workbooksApart"));
  // The Details tab: a Workbooks section apart from the attendance money, with its own total.
  await openReceiptDetails(manager, appLocale);
  // In the page itself: the sidebar's Workbooks item has the same words (a closed drawer below lg).
  await expect(manager.locator("main").getByText(msg("Sessions.receipt.workbooksTitle"), { exact: true }).first()).toBeVisible();
  await expect(manager.getByText(tPattern(appLocale, "Sessions.receipt.workbooksCollected")).first()).toBeVisible();
});

test("@write Z6 workbooks: new with copies, restock at a price, sold out (Out of stock), settle, then delete", async ({ as, appLocale, msg }) => {
  // Z6 (D-Z06 items 1-3, 5-6) on the workbook pages; the buyer rules are
  // check:workbooks' (section 11). A workbook of our own, so the run can sell
  // it out and delete it.
  const manager = await as("manager");
  const title = `${uniqueTag()} Z6 book`;

  await manager.goto(`/${appLocale}/workbooks`);
  await expectHealthy(manager, appLocale);
  await manager.getByRole("button", { name: msg("Workbooks.add"), exact: true }).click();
  const create = manager.getByRole("dialog");
  await create.getByLabel(field(msg("Workbooks.form.title"))).fill(title);
  await create.getByLabel(field(msg("Workbooks.form.price"))).fill("10");
  await create.getByLabel(field(msg("Workbooks.form.cutPercent"))).fill("20");
  await create.getByLabel(field(msg("Workbooks.form.initialCopies"))).fill("2");
  await create.getByRole("button", { name: msg("Workbooks.form.create"), exact: true }).click();
  await expect(manager.getByText(msg("Workbooks.toasts.created"), { exact: true }).first()).toBeVisible();

  // Its page: 2 on hand from the start; receive 1 more at a new price.
  await manager.getByRole("link", { name: title }).first().click();
  await expect(manager.getByRole("heading", { name: title })).toBeVisible();
  await manager.getByRole("button", { name: msg("Workbooks.stockDialog.button.RECEIVED"), exact: true }).click();
  const receive = manager.getByRole("dialog");
  await receive.getByLabel(field(msg("Workbooks.stockDialog.quantity"))).fill("1");
  await receive.getByLabel(field(msg("Workbooks.form.price"))).fill("12");
  await receive.getByRole("button", { name: msg("Workbooks.stockDialog.confirm.RECEIVED"), exact: true }).click();
  // The NEW price's row: the opening stock row already reads "at EGP 10", and a
  // Sell dialog opened before the refresh posts the old price (refused, priceChanged).
  await expect(
    manager.getByText(msg("Workbooks.stock.atPrice", { price: formatMoney(1_200, appLocale) })).first(),
  ).toBeVisible();

  // Sell all three to a walk-in: the workbook reads Out of stock.
  await manager.getByRole("button", { name: msg("Workbooks.sell.button"), exact: true }).click();
  const sell = manager.getByRole("dialog");
  await sell.getByLabel(field(msg("Workbooks.sell.quantity"))).fill("3");
  await sell.getByRole("button", { name: msg("Workbooks.sell.buyerWalkIn"), exact: true }).click();
  await sell.getByRole("button", { name: tPattern(appLocale, "Workbooks.sell.confirm") }).click();
  // CP-B: the dialog's own heading — the success toast (data-type) carries the same title.
  await expect(sell.getByRole("heading", { name: msg("Workbooks.sell.doneTitle"), exact: true }).and(manager.locator(":not([data-type])"))).toBeVisible();
  await manager.getByRole("button", { name: msg("Workbooks.sell.done"), exact: true }).click();
  await expect(manager.getByText(msg("Workbooks.outOfStock"), { exact: true }).first()).toBeVisible();

  // Settlement: pay what's owed (pre-filled), then Delete is offered.
  await expect(manager.getByText(msg("Workbooks.settlement.title"), { exact: true }).first()).toBeVisible();
  await manager.getByRole("button", { name: msg("Workbooks.pay.buttonOwed"), exact: true }).click();
  await manager.getByRole("dialog").getByRole("button", { name: msg("Workbooks.pay.confirm"), exact: true }).click();
  await expect(manager.getByText(msg("Workbooks.position.settled"), { exact: true }).first()).toBeVisible();
  // At 375px the toast covers Delete, and it stays while the pointer rests on it (docs/04 §14.2): move away.
  await manager.mouse.move(2, 2);
  await manager.getByRole("button", { name: msg("Workbooks.delete.button"), exact: true }).click();
  await manager.getByRole("dialog").getByRole("button", { name: msg("Workbooks.delete.confirm"), exact: true }).click();
  await manager.waitForURL(new RegExp(`/${appLocale}/workbooks$`));
  await expect(manager.getByRole("link", { name: title })).toHaveCount(0);
});

test("@write AA8 code cards: a code product with its quantity received, two sold at the desk's Sell, no code text anywhere", async ({ as, appLocale, msg }) => {
  // AA8 (T25, T28; D-AA8-4..7) on the Codes pages and the desk; the race, the
  // triggers and the audit rows are check:workbooks' (section 12). A product of
  // our own, so the run can sell it.
  const manager = await as("manager");
  const title = `${uniqueTag()} AA8 cards`;

  await manager.goto(`/${appLocale}/codes`);
  await expectHealthy(manager, appLocale);
  await manager.getByRole("button", { name: msg("Codes.add"), exact: true }).click();
  const create = manager.getByRole("dialog");
  await create.getByLabel(field(msg("Workbooks.form.title"))).fill(title);
  await create.getByLabel(field(msg("Codes.form.price"))).fill("150");
  await create.getByLabel(field(msg("Workbooks.form.cutPercent"))).fill("20");
  // A codes product has no class (D-AA8-4); it takes the quantity received now (T28).
  await expect(create.getByLabel(field(msg("Workbooks.form.class")))).toHaveCount(0);
  await create.getByLabel(field(msg("Codes.form.initialCopies"))).fill("5");
  await create.getByRole("button", { name: msg("Codes.form.create"), exact: true }).click();
  await expect(manager.getByText(msg("Codes.toasts.created"), { exact: true }).first()).toBeVisible();

  // The desk's Sell: the product among the choices, two cards to a walk-in.
  const desk = await as("receptionist");
  await desk.goto(`/${appLocale}/reception`);
  await expectHealthy(desk, appLocale);
  await desk.getByRole("button", { name: msg("Workbooks.deskSell.button"), exact: true }).click();
  const sell = desk.getByRole("dialog");
  await expect(sell.getByRole("heading", { name: msg("Workbooks.sell.titleDesk"), exact: true })).toBeVisible();
  await choose(sell, msg("Workbooks.sell.product"), new RegExp(escapeRegExp(title)));
  await sell.getByLabel(field(msg("Codes.sell.quantity"))).fill("2");
  await sell.getByRole("button", { name: msg("Workbooks.sell.buyerWalkIn"), exact: true }).click();
  await sell.getByRole("button", { name: msg("Workbooks.sell.confirm", { total: formatMoney(30_000, appLocale) }), exact: true }).click();
  // CP-B: the dialog's own heading — the success toast (data-type) carries the same title.
  await expect(sell.getByRole("heading", { name: msg("Workbooks.sell.doneTitle"), exact: true }).and(desk.locator(":not([data-type])"))).toBeVisible();
  await desk.getByRole("button", { name: msg("Workbooks.sell.done"), exact: true }).click();

  // Its page: one RECEIVED of 5, 3 on hand, one sale of 2 cards — and no code anywhere.
  await manager.goto(`/${appLocale}/codes`);
  await manager.getByRole("link", { name: title }).first().click();
  await expect(manager).toHaveURL(new RegExp(`/${appLocale}/codes/`));
  await expect(manager.getByText(msg("Codes.stock.atPrice", { price: formatMoney(15_000, appLocale) })).first()).toBeVisible();
  await expect(manager.getByText(formatMoney(30_000, appLocale), { exact: true }).first()).toBeVisible();
  await expect(manager.getByRole("button", { name: msg("Codes.stockDialog.button.RECEIVED"), exact: true })).toBeVisible();
  await expect(manager.locator("[data-sold-codes]")).toHaveCount(0);
});

test("@write AA8 Sell at: a workbook sold at chosen sessions shows only on the session chosen", async ({ as, appLocale, msg }) => {
  // AA8 (T26, D-AA8-3). A class with two coming sessions and its workbook,
  // made directly (staging-guarded); the choice itself is made on the page.
  const db = new PrismaClient();
  const fixture = await insertSellAtFixture(db, uniqueTag());
  try {
    const manager = await as("manager");
    // By default every session of the class offers it.
    await manager.goto(`/${appLocale}/sessions/${fixture.other.id}`);
    await expectHealthy(manager, appLocale);
    await expect(manager.getByRole("link", { name: fixture.title, exact: true })).toBeVisible();

    await manager.goto(`/${appLocale}/workbooks/${fixture.workbookId}`);
    await expectHealthy(manager, appLocale);
    await manager.getByRole("button", { name: msg("Workbooks.sellAt.button"), exact: true }).click();
    const dialog = manager.getByRole("dialog");
    await dialog.getByRole("button", { name: msg("Workbooks.sellAt.chosenSessions"), exact: true }).click();
    const label = `${formatDate(fixture.chosen.date, appLocale)} · ${formatTimeRange(fixture.chosen.startTime, fixture.chosen.endTime, appLocale)}`;
    // CP-B: by role — the label also names Base UI's hidden (aria-hidden) input.
    await dialog.getByRole("checkbox", { name: label }).check();
    await dialog.getByRole("button", { name: msg("Workbooks.sellAt.save"), exact: true }).click();
    await expect(manager.getByText(msg("Workbooks.sellAt.saved"), { exact: true }).first()).toBeVisible();

    // The chosen session offers it ("This session"); the other no longer does.
    await manager.goto(`/${appLocale}/sessions/${fixture.chosen.id}`);
    await expectHealthy(manager, appLocale);
    await expect(manager.getByRole("link", { name: fixture.title, exact: true })).toBeVisible();
    await expect(manager.getByText(msg("Workbooks.sessionCard.thisSession"), { exact: true }).first()).toBeVisible();
    await manager.goto(`/${appLocale}/sessions/${fixture.other.id}`);
    await expectHealthy(manager, appLocale);
    await expect(manager.getByRole("link", { name: fixture.title, exact: true })).toHaveCount(0);
  } finally {
    await fixture.remove();
    await db.$disconnect();
  }
});

test("@write AA6 overtime: the end and the branch cut change on the live session, the receipt says it in one line; a paid session's reschedule leads to the payment", async ({
  as,
  appLocale,
  msg,
}) => {
  const nowCairo = cairoTime(0);
  test.skip(nowCairo > "22:50", "the session must be able to run an hour over before Cairo midnight");
  test.setTimeout(6 * 60_000);
  const manager = await as("manager");
  const title = `${uniqueTag()} Over`;
  const sessionPath = new URL(await createLiveOneOff(manager, appLocale, title)).pathname;
  const last = nameTag(uniqueTag("Ovt"));
  await registerStudent(manager, appLocale, last);
  await openDeskPanel(manager, appLocale, title, last);
  await manager.getByRole("button", { name: msg("Reception.submit"), exact: true }).click();
  await expect(manager.getByText(tPattern(appLocale, "Reception.sessionMode.checkedInAs")).first()).toBeVisible();

  // AA14 (A1, D-AA14-21), OLD -> NEW: "the receptionist has no Overtime" → they have it
  // (`session.hours.change`); with a payment on the session the cut stays off for them,
  // because it needs the right to void payments, and so does Void all.
  const desk = await as("receptionist");
  await desk.goto(`/${appLocale}/reception`);
  const deskCard = desk.getByRole("listitem").filter({ hasText: title }).first();
  await expect(deskCard.getByRole("button", { name: msg("Sessions.endSession.button"), exact: true })).toBeVisible();
  await deskCard.getByRole("button", { name: msg("Sessions.hours.overtime"), exact: true }).click();
  const deskDialog = openDialog(desk);
  await expect(deskDialog.getByText(msg("Sessions.hours.cutNeedsVoid"))).toBeVisible();
  await expect(deskDialog.getByText(msg("Sessions.hours.voidNotAllowed"))).toBeVisible();
  await deskDialog.getByRole("button", { name: msg("Settings.common.cancel"), exact: true }).click();
  await expect(deskDialog).toBeHidden();

  // Overtime: an hour more is already filled in; the cut becomes 60 EGP.
  await manager.goto(`/${appLocale}/reception`);
  const card = manager.getByRole("listitem").filter({ hasText: title }).first();
  await card.getByRole("button", { name: msg("Sessions.hours.overtime"), exact: true }).click();
  const dialog = openDialog(manager);
  await expect(dialog.getByText(msg("Sessions.hours.liveNote"))).toBeVisible();
  await expect(dialog.getByLabel(msg("Sessions.lifecycle.fields.startTime"), { exact: true })).toHaveCount(0);
  // Someone has paid: the red question, with Keep chosen; voiding asks why first.
  const payments = dialog.locator("[data-payments-choice]");
  await expect(payments.getByRole("radio", { name: msg("Sessions.hours.keep") })).toBeChecked();
  await payments.getByText(msg("Sessions.hours.void"), { exact: true }).click();
  await expect(dialog.getByRole("button", { name: msg("Sessions.hours.saveVoid"), exact: true })).toBeDisabled();
  await payments.getByText(msg("Sessions.hours.keep"), { exact: true }).click();
  await choose(dialog, msg("Classes.fields.shareType"), msg("Classes.fields.fixed"));
  await dialog.getByLabel(msg("Classes.fields.shareValueEgp"), { exact: true }).fill("60");
  await expect(dialog.getByText(tPattern(appLocale, "Sessions.hours.cutResplit"))).toBeVisible();
  await submitConfirmingConflicts(dialog, appLocale, msg("Sessions.hours.save"));
  await expect(dialog).toBeHidden();

  // The same session, still live: the student is there and has paid, and the receipt has one line for the cut.
  await manager.goto(sessionPath);
  await expect(manager.getByText(msg("Sessions.status.LIVE"), { exact: true }).first()).toBeVisible();
  const row = manager.getByRole("listitem").filter({ hasText: shownSurname(last) }).first();
  await expect(row.getByText(tPattern(appLocale, "Sessions.roster.paid")).first()).toBeVisible();
  // AA7: the short receipt says it too, under Changes.
  await expect(manager.locator("[data-receipt-short-changes]").first()).toContainText(formatMoney(6_000, appLocale));
  await openReceiptDetails(manager, appLocale);
  const cutLines = manager.locator("[data-receipt-cut-changes]").getByRole("listitem");
  await expect(cutLines).toHaveCount(1);
  await expect(cutLines).toContainText(formatMoney(6_000, appLocale));
  await expect(manager.getByRole("heading", { name: msg("Sessions.receipt.voidsTitle"), exact: true })).toHaveCount(0);
  await expect(manager.locator("[data-receipt-summary]").first()).toContainText(formatMoney(4_000, appLocale));

  // Moving it to another day is still refused (D-07); now it says who paid, and Void opens their own.
  await manager.getByRole("button", { name: msg("Sessions.lifecycle.reschedule"), exact: true }).click();
  const move = openDialog(manager);
  await pickDate(move, appLocale, msg("Sessions.lifecycle.fields.date"), dayFromToday(1));
  await submitOnce(move, appLocale, msg("Sessions.lifecycle.save"));
  const paidList = move.getByRole("list", { name: msg("Sessions.paidStudents.listLabel") });
  await expect(paidList.getByText(shownSurname(last))).toBeVisible();
  await paidList.getByRole("link", { name: tPattern(appLocale, "Sessions.paidStudents.voidFor") }).click();
  const voidDialog = openDialog(manager);
  await expect(voidDialog.getByText(shownSurname(last)).or(voidDialog.getByText(msg("Sessions.roster.voidHelp"))).first()).toBeVisible();
  await voidDialog.getByPlaceholder(msg("Sessions.roster.voidReasonPlaceholder")).fill("e2e: moved");
  await voidDialog.getByRole("button", { name: msg("Sessions.roster.confirmVoid"), exact: true }).click();
  await expect(row.getByText(msg("Sessions.attendance.NOT_ARRIVED"), { exact: true })).toBeVisible();
});

/** AA7 — the receipt opens on its short view; the long one is the Details tab. */
async function openReceiptDetails(page: Page, locale: AppLocale) {
  await page.getByRole("tab", { name: t(locale, "Sessions.receipt.tabs.details"), exact: true }).first().click();
  await expect(page.locator("[data-receipt-details]").first()).toBeVisible();
}

/** Presses a slot dialog's submit, ticking a clash if one is listed, and stays in the dialog to read its refusal. */
async function submitOnce(dialog: Locator, locale: AppLocale, submitName: string) {
  const submit = dialog.getByRole("button", { name: submitName, exact: true });
  const confirm = conflictTick(dialog, locale);
  const refusal = dialog.getByText(t(locale, "Sessions.errors.hasPayments"));
  // The clash preview is debounced and answers when it can — after a press too (at night the
  // new time is outside the opening hours): tick whenever it asks, until the refusal shows.
  await dialog.page().waitForTimeout(2_000);
  const until = Date.now() + 60_000;
  while (Date.now() < until && !(await refusal.isVisible())) {
    if ((await confirm.isVisible()) && !(await confirm.isChecked().catch(() => true))) {
      await confirm.click({ timeout: 3_000 }).catch(() => undefined);
    }
    if (await submit.isEnabled({ timeout: 2_000 }).catch(() => false)) {
      await submit.click({ timeout: 3_000 }).catch(() => undefined);
    }
    await dialog.page().waitForTimeout(1_000);
  }
  await expect(refusal).toBeVisible();
}
