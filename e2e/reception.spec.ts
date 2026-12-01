import type { Page } from "@playwright/test";

import { uniqueTag } from "./support/accounts";
import { expect, expectHealthy, test } from "./support/fixtures";
import { t, tPattern, type AppLocale } from "./support/i18n";
import { choose, field, dayFromToday, openDialog, pickDate, submitConfirmingConflicts } from "./support/ui";

/**
 * Journey 4 — the receptionist (SYS Part A): the desk (session mode, scan or
 * search, confirm, auto Present/Late), add a student, the roster's
 * absent-switch that voids a payment, End session, and the receipt + print.
 * The profit denial (spec §7 criterion 9) by URL. Y8: a one-time session's
 * confirm panel offers no "Enrol in the class" (always this session only), and
 * enrolling a student of another grade stops at the grade warning step first.
 * Y14: a workbook attached to a one-off is bought at check-in in the same
 * confirm, and shows on the roster (book badge) and the receipt (Workbooks).
 */

test("the desk renders, a search finds a seeded student, and profit pages refuse the receptionist", async ({ as, appLocale, msg }) => {
  const page = await as("receptionist");
  await page.goto(`/${appLocale}/reception`);
  await expectHealthy(page, appLocale);
  await expect(page.getByText(msg("Reception.liveRailTitle"), { exact: true })).toBeVisible();
  const search = page.getByRole("combobox", { name: msg("Reception.searchLabel") }).or(page.getByLabel(msg("Reception.searchLabel"))).first();
  await search.fill("Youssef");
  await expect(page.getByText(/Youssef/).first()).toBeVisible();

  for (const route of ["/analytics", "/settlements", "/refunds", "/expenses", "/approvals", "/settings"]) {
    await page.goto(`/${appLocale}${route}`);
    await expect(page, `${route} is not the receptionist's`).not.toHaveURL(new RegExp(`/${appLocale}${route}$`));
  }
});

/** "HH:mm" in Cairo, `offsetMinutes` from now - clamped to the same Cairo day (00:00-23:59). */
function cairoTime(offsetMinutes: number): string {
  const format = (at: Date) =>
    new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Cairo", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(at);
  const now = format(new Date());
  const shifted = format(new Date(Date.now() + offsetMinutes * 60_000));
  // A shift that crossed midnight wrapped round the clock: stay on today's side of it.
  if (offsetMinutes < 0 && shifted > now) return "00:00";
  if (offsetMinutes > 0 && shifted < now) return "23:59";
  return shifted;
}

async function createLiveOneOff(page: Page, locale: AppLocale, title: string) {
  const tr = (key: string) => t(locale, key);
  await page.goto(`/${locale}/sessions`);
  await page.getByRole("button", { name: tr("Sessions.newSession.button"), exact: true }).click();
  const dialog = openDialog(page);
  await dialog.getByRole("button", { name: tr("Sessions.newSession.modeOneOff"), exact: true }).click();
  await dialog.getByLabel(tr("Sessions.newSession.titleField"), { exact: true }).fill(title);
  await choose(dialog, tr("Classes.fields.teacher"), /.+/);
  await pickDate(dialog, locale, tr("Sessions.newSession.date"), dayFromToday(0));
  const start = dialog.getByLabel(tr("Sessions.newSession.startTime"), { exact: true });
  await start.fill(cairoTime(-15));
  await start.press("Tab");
  const end = dialog.getByLabel(tr("Sessions.newSession.endTime"), { exact: true });
  await end.fill(cairoTime(45));
  await end.press("Tab");
  await choose(dialog, tr("RoomSets.room"), /.+/);
  await dialog.getByLabel(tr("Classes.fields.price"), { exact: true }).fill("100");
  await submitConfirmingConflicts(dialog, locale, tr("Sessions.newSession.submit"));
  await page.waitForURL(/\/sessions\/[0-9a-f-]{36}$/);
  return page.url();
}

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
  const last = uniqueTag("Lst");
  await desk.goto(`/${appLocale}/students`);
  await desk.getByRole("button", { name: msg("Students.add"), exact: true }).click();
  const add = openDialog(desk);
  await add.getByLabel(field(msg("People.fields.firstName"))).fill("Eetoo");
  await add.getByLabel(field(msg("People.fields.lastName"))).fill(last);
  await add.getByLabel(field(msg("People.fields.phone"))).fill(`015${String(Date.now()).slice(-8)}`);
  // Y8: Primary 4 — a grade Downtown offers but no Downtown class teaches, so
  // enrolling this student in any class below meets the grade warning.
  await choose(add, msg("Students.fields.grade"), /^(Primary 4|الصف الرابع الابتدائي)$/);
  await add.getByRole("button", { name: msg("Students.add"), exact: true }).click();
  await expect(add).toBeHidden();

  // Session-first check-in at the desk.
  await desk.goto(`/${appLocale}/reception`);
  const card = desk.getByRole("listitem").filter({ hasText: title }).or(desk.getByRole("article").filter({ hasText: title })).first();
  await card.getByRole("link", { name: msg("Reception.card.startAttending") }).or(card.getByRole("button", { name: msg("Reception.card.startAttending") })).first().click();
  await expect(desk.getByText(msg("Reception.sessionMode.attending")).first()).toBeVisible();
  const input = desk.getByPlaceholder(msg("Reception.sessionMode.placeholder"));
  await input.fill(last);
  await desk.getByText(new RegExp(last)).first().click();
  // Y8: a one-time session has no class — the panel offers no "Enrol in the class".
  await expect(desk.getByRole("button", { name: msg("Reception.submit"), exact: true })).toBeVisible();
  await expect(desk.getByRole("button", { name: msg("Reception.joinChoice.enrol"), exact: true })).toHaveCount(0);
  await desk.getByRole("button", { name: msg("Reception.submit"), exact: true }).click();
  // Attendance and payment are one action — wait for its answer before leaving the page.
  await expect(desk.getByText(tPattern(appLocale, "Reception.sessionMode.checkedInAs")).first()).toBeVisible();

  // A receptionist cannot correct attendance (no `attendance.correct` /
  // `payment.void` in the baseline, spec §3) — the roster's buttons are off.
  await desk.goto(sessionPath);
  const deskRow = desk.getByRole("listitem").filter({ hasText: last }).first();
  await expect(deskRow.getByRole("button", { name: msg("Sessions.attendance.ABSENT"), exact: true })).toBeDisabled();

  // The manager switches the paid student to Absent: the payment is voided, with a reason.
  await manager.goto(sessionPath);
  const row = manager.getByRole("listitem").filter({ hasText: last }).first();
  await row.getByRole("button", { name: msg("Sessions.attendance.ABSENT"), exact: true }).click();
  const voidDialog = openDialog(manager);
  await voidDialog.getByLabel(field(msg("Sessions.roster.voidDialog.reasonLabel"))).fill("e2e: checked in by mistake");
  await voidDialog.getByRole("button", { name: msg("Sessions.roster.voidDialog.confirm"), exact: true }).click();
  await expect(manager.getByText(msg("Sessions.receipt.paymentVoided")).first()).toBeVisible();

  // Back at the desk: End session (session.close is the receptionist's) — irreversible, confirmed.
  await desk.reload();

  // End session — irreversible, behind a confirmation.
  await desk.getByRole("button", { name: msg("Sessions.endSession.button"), exact: true }).first().click();
  await openDialog(desk).getByRole("button", { name: msg("Sessions.endSession.confirm"), exact: true }).click();
  await expect(desk.getByText(msg("Sessions.closure.locked")).first()).toBeVisible();
  await expect(desk.getByText(new RegExp(t(appLocale, "Sessions.receipt.voidsTitle"))).first()).toBeVisible();

  // The print view renders on its own.
  await desk.goto(`${sessionPath}/print`.replace(`/${appLocale}/sessions`, `/${appLocale}/sessions`));
  await expectHealthy(desk, appLocale);

  // Y8: the manager enrols the new student from their page — a class of another
  // grade stops at "Is this the right student?" before anything is written.
  await manager.goto(`/${appLocale}/students?q=${encodeURIComponent(last)}`);
  await manager.getByRole("link", { name: new RegExp(last) }).first().click();
  await manager.waitForURL(/\/students\/[0-9a-f-]{36}$/);
  const enrolledBefore = await manager.getByText(msg("Students.enrollments.empty")).count();
  await choose(manager, msg("Students.enrol.classLabel"), /.+/);
  await manager.getByRole("button", { name: msg("Students.enrol.submit"), exact: true }).click();
  const warning = manager.getByRole("alertdialog");
  await expect(warning.getByText(msg("Reception.gradeWarning.title"))).toBeVisible();
  await expect(warning.getByRole("button", { name: msg("Reception.gradeWarning.continue"), exact: true })).toBeVisible();
  // No class of Primary 4 holds them, so changing their grade here is offered.
  await expect(warning.getByRole("button", { name: tPattern(appLocale, "Reception.gradeWarning.change") })).toBeVisible();
  await warning.getByRole("button", { name: msg("Reception.gradeWarning.cancel"), exact: true }).click();
  await expect(warning).toBeHidden();
  // Cancel wrote nothing: still no enrolment.
  await manager.reload();
  await expect(manager.getByText(msg("Students.enrollments.empty"))).toHaveCount(enrolledBefore);
});

/** Registers a brand-new student (unique last name and phone) from the Students page. */
async function registerStudent(page: Page, locale: AppLocale, last: string) {
  const tr = (key: string) => t(locale, key);
  await page.goto(`/${locale}/students`);
  await page.getByRole("button", { name: tr("Students.add"), exact: true }).click();
  const add = openDialog(page);
  await add.getByLabel(field(tr("People.fields.firstName"))).fill("Dees");
  await add.getByLabel(field(tr("People.fields.lastName"))).fill(last);
  await add.getByLabel(field(tr("People.fields.phone"))).fill(`015${String(Date.now()).slice(-8)}`);
  await add.getByRole("button", { name: tr("Students.add"), exact: true }).click();
  await expect(add).toBeHidden();
}

/** Session mode at the desk: find the student and open their confirm panel. */
async function openDeskPanel(page: Page, locale: AppLocale, title: string, last: string) {
  const tr = (key: string) => t(locale, key);
  await page.goto(`/${locale}/reception`);
  const card = page.getByRole("listitem").filter({ hasText: title }).first();
  await card.getByRole("link", { name: tr("Reception.card.startAttending") }).or(card.getByRole("button", { name: tr("Reception.card.startAttending") })).first().click();
  await expect(page.getByText(tr("Reception.sessionMode.attending")).first()).toBeVisible();
  await page.getByPlaceholder(tr("Reception.sessionMode.placeholder")).fill(last);
  await page.getByText(new RegExp(last)).first().click();
  await expect(page.getByRole("button", { name: tr("Reception.submit"), exact: true })).toBeVisible();
}

test("@write discounts: a session-wide discount pre-fills at the desk, one student gets their own, roster and receipt show both", async ({ as, appLocale, msg }) => {
  // Y11 (D-Y11). Same live one-time session as the daily loop.
  const nowCairo = cairoTime(0);
  test.skip(nowCairo > "23:49", "needs a few minutes before Cairo midnight for a live session to survive the run");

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
  const lastOne = uniqueTag("Dsa");
  const lastTwo = uniqueTag("Dsb");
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

  // The roster: both paid rows carry the green Discount badge, the amount in its name.
  await manager.goto(sessionPath);
  for (const last of [lastOne, lastTwo]) {
    const row = manager.getByRole("listitem").filter({ hasText: last }).first();
    await expect(row.getByLabel(tPattern(appLocale, "Discounts.badgeLabel"))).toBeVisible();
  }
  // The receipt: gross, then the discounts the teacher bore.
  await expect(manager.getByText(msg("Sessions.receipt.gross"), { exact: true })).toBeVisible();
  await expect(manager.getByText(msg("Sessions.receipt.discountsTeacher"), { exact: true })).toBeVisible();
  await expect(manager.getByText(msg("Sessions.receipt.discountsTitle"), { exact: true })).toBeVisible();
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
  const last = uniqueTag("Wbk");
  await registerStudent(manager, appLocale, last);
  const desk = await as("receptionist");
  await openDeskPanel(desk, appLocale, title, last);
  await desk.getByLabel(new RegExp(BOOKLET)).first().check();
  await desk.getByRole("button", { name: msg("Reception.submit"), exact: true }).click();
  await expect(desk.getByText(tPattern(appLocale, "Reception.sessionMode.checkedInAs")).first()).toBeVisible();
  await expect(desk.getByText(tPattern(appLocale, "Workbooks.checkIn.soldLine")).first()).toBeVisible();

  // The roster: the book badge on the student's row, with the sale and its Void.
  await manager.goto(sessionPath);
  const row = manager.getByRole("listitem").filter({ hasText: last }).first();
  await expect(row.getByLabel(tPattern(appLocale, "Workbooks.checkIn.badgeLabel"))).toBeVisible();
  await expect(row.getByRole("button", { name: msg("Workbooks.void.button") })).toBeVisible();
  // The receipt: a Workbooks section apart from the attendance money, with its own total.
  await expect(manager.getByText(msg("Sessions.receipt.workbooksTitle"), { exact: true }).first()).toBeVisible();
  await expect(manager.getByText(tPattern(appLocale, "Sessions.receipt.workbooksCollected")).first()).toBeVisible();
});
