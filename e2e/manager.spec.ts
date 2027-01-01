import type { Page } from "@playwright/test";
import { PrismaClient } from "@prisma/client";

import { E2E_USER_PREFIX, e2eEmail, nameTag, removeE2eUsers } from "../scripts/lib/e2e-users";
import { formatDate, formatFullDate, formatTime, formatTimeRange } from "../lib/format";
import { classRequestPayload } from "../lib/teacher-requests";
import { ACCOUNTS, uniqueTag } from "./support/accounts";
import { expect, expectHealthy, test } from "./support/fixtures";
import type { AppLocale } from "./support/i18n";
import { t, tFormat, tPattern } from "./support/i18n";
import { insertCopyableClass } from "./support/session-fixtures";
import { SYSTEM_NAME, choose, dayFromToday, escapeRegExp, field, fillNamePair, firstDetailLink, isoDayFromToday, openDialog, pastDateCell, pickDate, selectBranch, shownSurname, submitConfirmingConflicts } from "./support/ui";

/**
 * Journey 3 — the manager (SYS Part A): classes, sessions (one-time,
 * reschedule, cancel, delete), teachers, students, approvals, settlements,
 * analytics and expenses. Detail pages are opened from their lists and left
 * through their header's back link — a broken back path fails here.
 */

/** Opens the first detail link of a list page and returns to the list by the header's back link. */
async function openFirstDetailAndBack(page: Page, locale: AppLocale, list: string, back: string, query = "") {
  await page.goto(`/${locale}${list}${query}`);
  await expectHealthy(page, locale);
  const detail = await firstDetailLink(page, list);
  await expect(detail).toBeVisible();
  await detail.click();
  await expect(page).toHaveURL(new RegExp(`${list}/[^/]+$`));
  await expectHealthy(page, locale);
  await page.getByRole("link", { name: t(locale, back), exact: true }).first().click();
  await expect(page).toHaveURL(new RegExp(`/${locale}${list}(\\?.*)?$`));
}

test("detail pages open from their lists and their back links return", async ({ as, appLocale }) => {
  const page = await as("manager");
  await openFirstDetailAndBack(page, appLocale, "/classes", "Classes.backToList");
  await openFirstDetailAndBack(page, appLocale, "/students", "Students.backToList");
  await openFirstDetailAndBack(page, appLocale, "/teachers", "Teachers.backToList");
  // The sessions list defaults to *today*, which holds nothing on a day with
  // no classes (a Friday, a holiday) - so look across a window around today
  // that always contains the seeded history and the upcoming sessions. The
  // back link returns to the list with its filter, which the URL check allows.
  const window = `?range=range&from=${isoDayFromToday(-30)}&to=${isoDayFromToday(30)}`;
  await openFirstDetailAndBack(page, appLocale, "/sessions", "Sessions.backToList", window);
});

test("approvals, settlements, analytics, expenses, refunds and audit render for the manager", async ({ as, appLocale }) => {
  const page = await as("manager");
  for (const route of ["/approvals", "/settlements", "/analytics", "/expenses", "/refunds", "/audit"]) {
    await page.goto(`/${appLocale}${route}`);
    await expect(page).toHaveURL(new RegExp(`/${appLocale}${route}`));
    await expectHealthy(page, appLocale);
  }
  // Analytics' one date control and the by-teacher breakdown.
  await page.goto(`/${appLocale}/analytics?range=week`);
  await expectHealthy(page, appLocale);
  // BUG1: money by payment method, for whoever sees profit; the accountant does not (accountant.spec.ts). Over two weeks, so that there is money on any day.
  await page.goto(`/${appLocale}/analytics?range=range&from=${isoDayFromToday(-14)}&to=${isoDayFromToday(0)}`);
  await expect(page.locator("[data-money-by-method] [data-method-total]")).toBeVisible();
});

// Z10 (D-Z10 items 1, 4): the Audit trail's Discounts tab, its person and
// date-and-time filters (in the URL, kept by the tabs), and the last 30 days
// by default. Read-only — every run sees the same page.
test("the Audit trail: a Discounts tab, person and date-and-time filters, the last 30 days by default", async ({ as, appLocale }) => {
  const page = await as("manager");
  const tr = (key: string) => t(appLocale, key);
  const phone = (page.viewportSize()?.width ?? 1280) < 768;

  await page.goto(`/${appLocale}/audit`);
  await expectHealthy(page, appLocale);
  await expect(page.getByText(tPattern(appLocale, "Audit.defaultWindow")).first()).toBeVisible();
  const discountsTab = page.getByRole("link", { name: tr("Audit.filters.discounts"), exact: true });
  await expect(discountsTab).toBeVisible();

  // The filters: inline from md, in a sheet on a phone.
  if (phone) {
    await page.getByRole("button", { name: new RegExp(`^${escapeRegExp(tr("Audit.trailFilters.open"))}`) }).click();
    await expect(page.locator("#sheet-filters-person")).toBeVisible();
    await expect(page.getByLabel(tr("Audit.trailFilters.fromTime"), { exact: true }).last()).toBeVisible();
    await page.keyboard.press("Escape");
  } else {
    await expect(page.locator("#filters-person")).toBeVisible();
    await expect(page.locator("#filters-from")).toBeVisible();
    await expect(page.getByLabel(tr("Audit.trailFilters.fromTime"), { exact: true }).first()).toBeVisible();
    await expect(page.getByLabel(tr("Audit.trailFilters.toTime"), { exact: true }).first()).toBeVisible();
  }

  // A range from further back than 30 days, with times, on the Discounts tab.
  const from = isoDayFromToday(-60);
  const to = isoDayFromToday(0);
  await page.goto(`/${appLocale}/audit?kind=discounts&from=${from}&fromTime=08:00&to=${to}&toTime=23:00`);
  await expectHealthy(page, appLocale);
  await expect(page.getByRole("link", { name: tr("Audit.filters.discounts"), exact: true })).toHaveAttribute("aria-current", "page");
  await expect(page.getByText(tPattern(appLocale, "Audit.defaultWindow"))).toHaveCount(0);
  // The other tabs keep the range.
  const everything = page.getByRole("link", { name: tr("Audit.filters.all"), exact: true });
  await expect(everything).toHaveAttribute("href", new RegExp(`from=${from}.*fromTime=08%3A00`));

  // The unpaid list is attendance: no trail filters there.
  await page.goto(`/${appLocale}/audit?kind=unpaid`);
  await expectHealthy(page, appLocale);
  await expect(page.locator("#filters-person, #sheet-filters-person")).toHaveCount(0);
});

/** Creates a one-time session on `day` (06:00–06:45, first room, first teacher, 150 EGP). */
async function createOneOffSession(page: Page, locale: AppLocale, title: string, day: Date) {
  const tr = (key: string) => t(locale, key);
  await page.goto(`/${locale}/sessions`);
  await page.getByRole("button", { name: tr("Sessions.newSession.button"), exact: true }).click();
  const dialog = openDialog(page);
  // Z3 (D-Z03 item 3): in "For a class" the Teacher field comes before the Class field.
  if (await dialog.locator("#new-session-class").count()) {
    const order = await dialog.locator("#new-session-teacher, #new-session-class").evaluateAll((nodes) => nodes.map((node) => node.id));
    expect(order[0]).toBe("new-session-teacher");
  }
  await dialog.getByRole("button", { name: tr("Sessions.newSession.modeOneOff"), exact: true }).click();
  await dialog.getByLabel(tr("Sessions.newSession.titleField"), { exact: true }).fill(title);
  // A named seeded teacher with no login (Yasser Abdelrahman), never "the first one": another
  // journey running at the same time may have just made its own throwaway account a Downtown teacher.
  // Z12 (D-Z12): the picker shows the name in the page's language.
  await choose(dialog, tr("Classes.fields.teacher"), locale === "ar" ? /ياسر عبد الرحمن/ : /Yasser Abdelrahman/);
  // AA4: a one-time session names its education system.
  await choose(dialog, tr("CatalogPicker.educationSystem"), SYSTEM_NAME.egyptian);
  await pickDate(dialog, locale, tr("Sessions.newSession.date"), day);
  await dialog.getByLabel(tr("Sessions.newSession.startTime"), { exact: true }).fill("06:00");
  await dialog.getByLabel(tr("Sessions.newSession.startTime"), { exact: true }).press("Tab");
  await dialog.getByLabel(tr("Sessions.newSession.endTime"), { exact: true }).fill("06:45");
  await dialog.getByLabel(tr("Sessions.newSession.endTime"), { exact: true }).press("Tab");
  await choose(dialog, tr("RoomSets.room"), /.+/);
  await dialog.getByLabel(tr("Cut.price"), { exact: true }).fill("150");
  // A double-booking needs the explicit tick (R3) — every branch warns since Z3.
  await submitConfirmingConflicts(dialog, locale, tr("Sessions.newSession.submit"));
  await page.waitForURL(/\/sessions\/[0-9a-f-]{36}$/);
  await expectHealthy(page, locale);
  await expect(page.getByText(title).first()).toBeVisible();
  await expect(page.getByText(tr("Sessions.kind.oneOff")).first()).toBeVisible();
}

// Z17 (D-Z17): on a phone a list's filters are one Filters button (a bottom sheet) and its one
// main action sits in the bottom bar; from md both are inline. UI only — nothing is written.
test("Classes and Sessions: one Filters button and the main action at the thumb on a phone, inline on a desk", async ({ as, appLocale }) => {
  const page = await as("manager");
  const tr = (key: string) => t(appLocale, key);
  const phone = (page.viewportSize()?.width ?? 1280) < 768;
  const filtersButton = page.getByRole("button", { name: new RegExp(`^${escapeRegExp(tr("Shared.filters.open"))}`) });

  await page.goto(`/${appLocale}/classes`);
  await expectHealthy(page, appLocale);
  const addClass = page.getByRole("button", { name: tr("Classes.add"), exact: true });
  await expect(addClass).toHaveCount(1);
  if (phone) {
    await expect(page.locator("[data-bottom-action-bar]").getByRole("button", { name: tr("Classes.add"), exact: true })).toBeVisible();
    await expect(page.locator("#filters-teacherId")).toBeHidden();
    await filtersButton.click();
    await expect(page.locator("#sheet-filters-teacherId")).toBeVisible();
    await expect(page.locator("#sheet-filters-gradeId")).toBeVisible();
    await page.keyboard.press("Escape");
  } else {
    await expect(page.locator("[data-bottom-action-bar]")).toBeHidden();
    await expect(addClass).toBeVisible();
    await expect(page.locator("#filters-teacherId")).toBeVisible();
    await expect(filtersButton).toBeHidden();
  }

  await page.goto(`/${appLocale}/sessions`);
  await expectHealthy(page, appLocale);
  // The date stays in view at every width; the selects go behind the button on a phone.
  if (phone) {
    await expect(page.locator("#filters-status")).toBeHidden();
    await filtersButton.click();
    await expect(page.locator("#sheet-filters-status")).toBeVisible();
    await page.keyboard.press("Escape");
  } else {
    await expect(page.locator("#filters-status")).toBeVisible();
    await expect(page.locator("#filters-classGroupId")).toBeVisible();
  }
});

// AA1 (T15): a second range used to do nothing until Reset — the shared DateFilter,
// on two of the pages that use it. Read-only.
test("a date range applied over another one is applied", async ({ as, appLocale, msg }) => {
  const page = await as("manager");
  const trigger = page.getByRole("button", { name: new RegExp(`^${escapeRegExp(msg("Shared.dateFilter.groupLabel"))}`) });
  const applyRange = async (from: number, to: number) => {
    await trigger.click();
    for (const offset of [from, to]) {
      const cell = page.getByRole("gridcell", { name: formatFullDate(dayFromToday(offset), appLocale), exact: true });
      for (let step = 0; step < 3 && !(await cell.isVisible()); step += 1) {
        await page.getByRole("button", { name: msg("Shared.calendar.nextMonth") }).click();
      }
      await cell.click();
    }
    // The panel is portalled to the end of the page; the first "Apply" is the form's own hidden submit.
    await page.getByRole("button", { name: msg("Shared.dateFilter.apply"), exact: true }).last().click();
    await expect(page).toHaveURL(new RegExp(`range=range.*from=${isoDayFromToday(from)}.*to=${isoDayFromToday(to)}`));
    // The trigger reads the server's own value: the list below was queried for this range.
    await expect(trigger).toContainText(formatDate(dayFromToday(from), appLocale));
    await expect(trigger).toContainText(formatDate(dayFromToday(to), appLocale));
  };
  for (const list of ["/sessions", "/expenses"]) {
    await page.goto(`/${appLocale}${list}`);
    await expectHealthy(page, appLocale);
    await applyRange(1, 3);
    await applyRange(8, 12);
    await applyRange(14, 14 + 5);
  }
});

// AA1 (T38): Back returns to the list as it was left; opened any other way, to the plain list.
test("Back keeps the list's filters when the page was opened from it", async ({ as, appLocale, msg }) => {
  const page = await as("manager");
  await page.goto(`/${appLocale}/students?status=all`);
  await expectHealthy(page, appLocale);
  await (await firstDetailLink(page, "/students")).click();
  await page.waitForURL(/\/students\/[0-9a-f-]{36}/);
  const back = page.locator("[data-back-link]");
  await expect(back).toHaveText(msg("Students.backToList"));
  await back.click();
  await expect(page).toHaveURL(new RegExp(`/${appLocale}/students\\?status=all$`));

  const href = await (await firstDetailLink(page, "/students")).getAttribute("href");
  await page.goto(href!);
  await page.locator("[data-back-link]").click();
  await expect(page).toHaveURL(new RegExp(`/${appLocale}/students$`));
});

test("@write one-time session: create, reschedule, cancel (confirmed) — and a pristine one deletes", async ({ as, appLocale, msg }) => {
  const page = await as("manager");
  const title = `${uniqueTag()} One-time`;
  await createOneOffSession(page, appLocale, title, dayFromToday(2));

  // Reschedule to the next day: a NEW session is created and linked.
  await page.getByRole("button", { name: msg("Sessions.lifecycle.reschedule"), exact: true }).click();
  const dialog = openDialog(page);
  await pickDate(dialog, appLocale, msg("Sessions.lifecycle.fields.date"), dayFromToday(3));
  await submitConfirmingConflicts(dialog, appLocale, msg("Sessions.lifecycle.save"));
  await expect(page.getByText(msg("Sessions.lifecycle.rescheduled")).or(page.getByText(msg("Sessions.status.RESCHEDULED"))).first()).toBeVisible();
  await page.getByRole("link", { name: msg("Sessions.lifecycle.viewNewSession") }).first().click();
  await page.waitForURL(/\/sessions\/[0-9a-f-]{36}$/);

  // Cancel asks first (SYS) and is irreversible.
  await page.getByRole("button", { name: msg("Sessions.lifecycle.cancel"), exact: true }).click();
  const cancelDialog = openDialog(page);
  await expect(cancelDialog.getByText(msg("Sessions.lifecycle.cancelTitle"))).toBeVisible();
  await cancelDialog.getByRole("button", { name: msg("Sessions.lifecycle.cancelConfirm"), exact: true }).click();
  await expect(page.getByText(msg("Sessions.status.CANCELLED")).first()).toBeVisible();

  // A pristine future one-time session can be deleted — behind a confirmation.
  const doomed = `${uniqueTag()} Delete me`;
  await createOneOffSession(page, appLocale, doomed, dayFromToday(4));
  await page.getByRole("button", { name: msg("Sessions.deleteSession.button"), exact: true }).click();
  await openDialog(page).getByRole("button", { name: msg("Sessions.deleteSession.confirm"), exact: true }).click();
  await page.waitForURL(new RegExp(`/${appLocale}/sessions(\\?.*)?$`));
});

// AA6 (T17): 06:00–06:45 becomes 07:30–09:00 on the same session. AA13 (D-AA13-6): 08:30 is then an hour from its
// start but two and a half from the 06:00 it was scheduled at — a reschedule, which the dialog says and opens.
test("@write Change hours: the same session within two hours of its scheduled start; further, the dialog opens Reschedule on what was typed", async ({
  as,
  appLocale,
  msg,
}) => {
  const page = await as("manager");
  const title = `${uniqueTag()} Hours`;
  await createOneOffSession(page, appLocale, title, dayFromToday(3));
  const path = new URL(page.url()).pathname;
  const open = () => page.getByRole("button", { name: msg("Sessions.hours.button"), exact: true }).click();
  const times = async (start: string, end: string) => {
    const dialog = openDialog(page);
    for (const [label, value] of [["startTime", start], ["endTime", end]] as const) {
      const input = dialog.getByLabel(msg(`Sessions.lifecycle.fields.${label}`), { exact: true });
      await input.fill(value);
      await input.press("Tab");
    }
    return dialog;
  };

  await open();
  const dialog = await times("07:30", "09:00");
  // Nobody has paid, so nothing is asked about payments.
  await expect(dialog.locator("[data-payments-choice]")).toHaveCount(0);
  await submitConfirmingConflicts(dialog, appLocale, msg("Sessions.hours.save"));
  await expect(dialog).toBeHidden();
  await expect(page.getByText(formatTimeRange("07:30", "09:00", appLocale)).first()).toBeVisible();
  expect(new URL(page.url()).pathname).toBe(path);
  await expect(page.getByText(msg("Sessions.status.SCHEDULED"), { exact: true }).first()).toBeVisible();

  await open();
  const tooFar = await times("08:30", "09:30");
  await expect(
    tooFar.getByText(tFormat(appLocale, "Sessions.hours.isReschedule", { time: formatTime("06:00", appLocale) })).first(),
  ).toBeVisible();
  await expect(tooFar.getByRole("button", { name: msg("Sessions.hours.save"), exact: true })).toBeDisabled();
  await tooFar.getByRole("button", { name: msg("Sessions.hours.openReschedule"), exact: true }).click();
  const move = openDialog(page);
  await expect(move.getByRole("heading", { name: msg("Sessions.lifecycle.rescheduleTitle"), exact: true })).toBeVisible();
  await expect(move.locator('input[name="startTime"]')).toHaveValue("08:30");
  await move.getByRole("button", { name: msg("Settings.common.cancel"), exact: true }).click();

  await page.getByRole("button", { name: msg("Sessions.deleteSession.button"), exact: true }).click();
  await openDialog(page).getByRole("button", { name: msg("Sessions.deleteSession.confirm"), exact: true }).click();
  await page.waitForURL(new RegExp(`/${appLocale}/sessions(\\?.*)?$`));
});

test("@write class: create with a weekly row and a brand-new teacher in one step, then delete both", async ({ as, appLocale, msg }) => {
  const page = await as("manager");
  const tag = uniqueTag();
  // Z12: a typed English name is letters only.
  const lastName = `Teach${nameTag(tag)}`;
  await page.goto(`/${appLocale}/classes`);

  // Y6: holidays are managed from Classes — the header's Holidays button opens
  // the month view (holidays marked) beside the list. Looked at only: adding
  // one here would cancel the branch's real sessions that day.
  await page.getByRole("button", { name: msg("Classes.holidays.button"), exact: true }).click();
  const holidays = openDialog(page);
  await expect(holidays.getByRole("grid")).toBeVisible();
  await expect(holidays.getByRole("heading", { name: msg("Classes.holidays.addTitle"), exact: true })).toBeVisible();
  await expect(holidays.getByText(msg("Classes.holidays.pickDate"), { exact: true })).toBeVisible();
  await holidays.getByRole("button", { name: msg("Classes.holidays.close"), exact: true }).first().click();
  await expect(holidays).toBeHidden();

  await page.getByRole("button", { name: msg("Classes.add"), exact: true }).click();
  const dialog = openDialog(page);

  // Y6: a new class takes single-session bookings Instantly by default.
  await expect(dialog.locator('input[name="sessionBookingMode"]')).toHaveValue("INSTANT");

  // AA4 (T11, D-AA4-4): a class names its education system; choosing it fills the price and the cut (AA-FINAL).
  await choose(dialog, msg("CatalogPicker.educationSystem"), SYSTEM_NAME.egyptian);

  // Teacher: New teacher (R6) — created in the same transaction as the class.
  await dialog.getByRole("button", { name: msg("Classes.newTeacher.modeNew"), exact: true }).click();
  await fillNamePair(dialog, { first: "Eetoo", last: lastName });
  await dialog.getByLabel(field(msg("People.fields.phone"))).first().fill(`010${String(Date.now()).slice(-8)}`);

  // Room (the first one), its combinable extra if offered (R3), a custom period, one weekly row.
  await choose(dialog, msg("RoomSets.room"), /.+/);
  const combine = dialog.getByRole("group", { name: msg("RoomSets.combineLabel") }).getByRole("checkbox").first();
  if (await combine.isVisible().catch(() => false)) await combine.check();
  const custom = dialog.getByRole("button", { name: msg("Classes.period.modeCustom"), exact: true });
  if (await custom.isVisible().catch(() => false)) await custom.click();
  await pickDate(dialog, appLocale, msg("Classes.period.startDate"), dayFromToday(1));
  await pickDate(dialog, appLocale, msg("Classes.period.endDate"), dayFromToday(15));
  const start = dialog.getByLabel(field(msg("Classes.schedule.start"))).first();
  await start.fill("06:00");
  await start.press("Tab");
  const end = dialog.getByLabel(field(msg("Classes.schedule.end"))).first();
  await end.fill("06:30");
  await end.press("Tab");

  // Y5: the compact picker — hour, minute (5-minute steps) and AM/PM; opening
  // and leaving it (Escape) keeps what was typed. The 00/15/30/45 quick row
  // and the Done button are gone (old assertions on them removed).
  await dialog.getByRole("button", { name: msg("Shared.timePicker.open"), exact: true }).first().click();
  const minutes = page.getByRole("group", { name: msg("Shared.timePicker.minutes"), exact: true });
  await expect(minutes.getByRole("button")).toHaveCount(12);
  await expect(page.getByRole("group", { name: msg("Shared.timePicker.hours"), exact: true }).getByRole("button")).toHaveCount(12);
  await page.keyboard.press("Escape");
  await expect(dialog.locator('input[type="hidden"][name="class-create-slot-start-0"]')).toHaveValue("06:00");

  await dialog.getByLabel(field(msg("Cut.price"))).fill("120");

  // Y6: "Allow more students than the room holds" (off by default) reveals
  // "Maximum students"; 0 means no limit, whatever the room holds.
  const overCapacity = dialog.getByRole("switch", { name: new RegExp(escapeRegExp(msg("Classes.fields.overCapacity"))) });
  await expect(overCapacity).not.toBeChecked();
  await expect(dialog.getByLabel(field(msg("Classes.fields.maxStudents")))).toHaveCount(0);
  await overCapacity.click();
  // AA1 (D-AA1): turning it on starts from 0 — no limit — with no typing; off and on again resets it.
  const maximum = dialog.getByLabel(field(msg("Classes.fields.maxStudents")));
  await expect(maximum).toHaveValue("0");
  await maximum.fill("500");
  await overCapacity.click();
  await expect(maximum).toHaveCount(0);
  await overCapacity.click();
  await expect(maximum).toHaveValue("0");

  // Y5: a conflict line, when there is one, links to what clashes in a new tab.
  const conflictLinks = dialog.locator('a[target="_blank"][href*="/sessions/"], a[target="_blank"][href*="/classes/"]');
  if ((await conflictLinks.count()) > 0) {
    await expect(conflictLinks.first()).toHaveAttribute("rel", /noopener/);
  }

  // Under WARN a double-booking is saved only after the explicit tick (R3).
  await submitConfirmingConflicts(dialog, appLocale, msg("Classes.add"));
  await expect(dialog).toBeHidden();

  // The class lists with its new teacher; open it and delete it (it never ran).
  await page.goto(`/${appLocale}/classes`);
  const row = page.getByRole("listitem").filter({ hasText: shownSurname(lastName) }).first();
  // DES: the row's name is its link (the separate "Open" button is gone).
  await row.locator('a[href*="/classes/"]').first().click();
  await expect(page).toHaveURL(/\/classes\/[0-9a-f-]{36}$/);
  // Y6: the class page shows its maximum (0 = no limit).
  await expect(page.getByText(msg("Classes.fields.maxStudents"), { exact: true })).toBeVisible();
  await expect(page.getByText(msg("Classes.fields.maxStudentsNone"), { exact: true })).toBeVisible();
  await page.getByRole("button", { name: msg("Classes.edit"), exact: true }).click();
  const edit = openDialog(page);
  await edit.getByRole("button", { name: msg("Settings.common.delete"), exact: true }).click();
  await edit.getByRole("button", { name: msg("Settings.common.deleteYes"), exact: true }).click();
  await page.waitForURL(new RegExp(`/${appLocale}/classes(\\?.*)?$`));

  // The teacher created with it has no class or session left — delete them too.
  await page.goto(`/${appLocale}/teachers`);
  await page.locator('main a[href*="/teachers/"]').filter({ hasText: shownSurname(lastName) }).first().click();
  await page.getByRole("button", { name: msg("Settings.common.delete"), exact: true }).click();
  await page.getByRole("button", { name: msg("Settings.common.deleteYes"), exact: true }).click();
  await page.waitForURL(new RegExp(`/${appLocale}/teachers(\\?.*)?$`));
});

// Y9 (D-Y09) — a teacher who is not a member here asks Downtown for a class (a
// fixture request, as the teach-here form writes it); the manager filters the
// queue to that teacher and opens Approve (the New class dialog, prefilled).
// AA14 (U4), OLD -> NEW: "saving with an edited time creates the class at once" →
// an edited time creates nothing and waits for the teacher (Withdraw offer takes
// it back); saved as the teacher asked, the class is created, the request
// APPROVED and the teacher added, in one step. The hours are outside Downtown's
// opening hours: staff confirm once more, and may (AA14, U2).
test("@write approvals: an edited class request waits for the teacher; saved unchanged, the class is created", async ({ as, appLocale, msg }) => {
  const tag = uniqueTag(E2E_USER_PREFIX).toLowerCase();
  const db = new PrismaClient();
  let classGroupId: string | null = null;
  try {
    const manager = await db.membership.findFirstOrThrow({
      where: { user: { email: ACCOUNTS.manager.email }, role: "MANAGER", active: true },
      select: { centerId: true },
    });
    const teacher = await db.user.create({
      data: { firstName: "Rana", lastName: `Requester ${tag}`, email: e2eEmail(tag, "teacher"), locale: "en" },
    });
    const system = await db.catalogEducationSystem.findFirstOrThrow({ where: { nameEn: "Egyptian National" }, select: { id: true } });
    const day = dayFromToday(2);
    const request = await db.changeRequest.create({
      data: {
        centerId: manager.centerId,
        type: "NEW_CLASS",
        requestedBy: teacher.id,
        payload: classRequestPayload({
          educationSystemId: system.id,
          subjectId: null,
          gradeId: null,
          slots: [{ dayOfWeek: day.getUTCDay(), startTime: "05:00", endTime: "05:30" }],
          startDate: isoDayFromToday(2),
          endDate: isoDayFromToday(16),
          proposedPrice: 12_000,
          lateThresholdMinutes: 10,
          requiresConfirmation: false,
          sessionBookingMode: "INSTANT",
          note: `e2e ${tag}`,
          contactPhone: "+201001112233",
        }) as never,
      },
    });

    const page = await as("manager");
    await page.goto(`/${appLocale}/approvals?type=classRequests&teacher=${teacher.id}`);
    await expectHealthy(page, appLocale);
    const card = page
      .locator("article")
      .filter({ hasText: `Requester ${tag}` })
      .filter({ has: page.getByRole("button", { name: msg("Approvals.approve"), exact: true }) })
      .first();
    await expect(card).toBeVisible();
    // Who asked (decision 5): not a member here.
    await expect(card.getByText(msg("Approvals.teacherRequests.notMember"), { exact: true })).toBeVisible();
    await card.getByRole("button", { name: msg("Approvals.approve"), exact: true }).click();
    const dialog = openDialog(page);
    await expect(dialog.getByText(msg("Classes.request.teacherNew"), { exact: true })).toBeVisible();
    // The proposed price arrives prefilled; staff edit the time and pick a room.
    await expect(dialog.getByLabel(field(msg("Cut.price")))).toHaveValue(/^120/);
    // AA4 (D.2): …and the cut from the system — Downtown set none for Egyptian National, so the platform's 30 EGP.
    await expect(dialog.locator("[name=shareValue]")).toHaveValue(/^30/);
    const start = dialog.getByLabel(field(msg("Classes.schedule.start"))).first();
    await start.fill("06:00");
    await start.press("Tab");
    const end = dialog.getByLabel(field(msg("Classes.schedule.end"))).first();
    await end.fill("06:45");
    await end.press("Tab");
    await choose(dialog, msg("RoomSets.room"), /.+/);
    await submitConfirmingConflicts(dialog, appLocale, msg("Classes.request.submit"));
    await expect(dialog).toBeHidden();

    // Changed: nothing exists yet, and the request waits for the teacher.
    const waiting = await db.changeRequest.findUniqueOrThrow({ where: { id: request.id } });
    expect([waiting.status, waiting.confirmBy !== null], "the branch's version waits for the teacher").toEqual(["AWAITING_TEACHER", true]);
    expect(await db.classGroup.count({ where: { teacherId: teacher.id } }), "no class before the teacher accepts").toBe(0);
    expect(await db.membership.count({ where: { userId: teacher.id } }), "nor a membership").toBe(0);
    const offer = page
      .locator("article")
      .filter({ hasText: `Requester ${tag}` })
      .filter({ has: page.getByRole("button", { name: msg("RequestOffers.withdraw"), exact: true }) })
      .first();
    await expect(offer).toContainText(msg("RequestOffers.waitingBadge"));
    await expect(offer).toContainText(msg("RequestOffers.fields.slots"));
    await offer.getByRole("button", { name: msg("RequestOffers.withdraw"), exact: true }).click();
    await openDialog(page).getByRole("button", { name: msg("RequestOffers.withdraw"), exact: true }).click();
    await expect
      .poll(async () => (await db.changeRequest.findUniqueOrThrow({ where: { id: request.id } })).status, { message: "back in the queue" })
      .toBe("PENDING");

    // Saved as the teacher asked (05:00–05:30, their price); the room is the branch's to pick.
    await expect(card).toBeVisible();
    await card.getByRole("button", { name: msg("Approvals.approve"), exact: true }).click();
    await expect(dialog.getByLabel(field(msg("Cut.price")))).toHaveValue(/^120/);
    await choose(dialog, msg("RoomSets.room"), /.+/);
    await submitConfirmingConflicts(dialog, appLocale, msg("Classes.request.submit"));
    await expect(dialog).toBeHidden();

    const after = await db.changeRequest.findUniqueOrThrow({ where: { id: request.id } });
    expect(after.status, "the request is approved").toBe("APPROVED");
    const created = await db.classGroup.findFirst({
      where: { centerId: manager.centerId, teacherId: teacher.id },
      include: { schedules: true },
    });
    classGroupId = created?.id ?? null;
    expect(created?.schedules[0]?.startTime, "the class carries the time the teacher asked for").toBe("05:00");
    const membership = await db.membership.findFirst({ where: { centerId: manager.centerId, userId: teacher.id, role: "TEACHER" } });
    expect(Boolean(membership?.active && membership.isTrustedTeacher), "the requester is now a trusted teacher here").toBe(true);
  } finally {
    try {
      const users = await db.user.findMany({ where: { email: e2eEmail(tag, "teacher") }, select: { id: true } });
      // The class the approval made, found by its (e2e) teacher too: a run stopped
      // after the save but before `classGroupId` was read must not leave it behind.
      const classIds = (
        await db.classGroup.findMany({ where: { teacherId: { in: users.map((user) => user.id) } }, select: { id: true } })
      ).map((row) => row.id);
      if (classGroupId && !classIds.includes(classGroupId)) classIds.push(classGroupId);
      if (classIds.length > 0) {
        await db.session.deleteMany({ where: { classGroupId: { in: classIds } } });
        await db.classGroup.deleteMany({ where: { id: { in: classIds } } });
      }
      await db.changeRequest.deleteMany({ where: { requestedBy: { in: users.map((user) => user.id) } } });
      await removeE2eUsers(db, tag);
    } finally {
      await db.$disconnect();
    }
  }
});

// AA4 (T11, T20): the class dialog asks System, then Grade, then Subject, and
// choosing the system fills in this branch's own price and cut — until someone
// types. Nothing is saved.
test("New class (AA4): System, Grade, Subject in order; the system prefills the price and the cut, and never overwrites a typed price", async ({ as, appLocale, msg }) => {
  const page = await as("manager");
  await page.goto(`/${appLocale}/classes`);
  await page.getByRole("button", { name: msg("Classes.add"), exact: true }).click();
  const dialog = openDialog(page);
  const asked = await dialog
    .locator("[id$=-educationSystemId], [id$=-gradeId], [id$=-subjectId]")
    .evaluateAll((nodes) => nodes.map((node) => node.id.split("-").at(-1)));
  expect(asked.filter((name, index) => asked.indexOf(name) === index)).toEqual(["educationSystemId", "gradeId", "subjectId"]);

  const price = dialog.locator("[name=price]");
  const cut = dialog.locator("[name=shareValue]");
  // Downtown's own default for IGCSE (the seed): 240 EGP a session, 20 % of it.
  await choose(dialog, msg("CatalogPicker.educationSystem"), SYSTEM_NAME.igcse);
  await expect(price).toHaveValue(/^240/);
  await expect(cut).toHaveValue("20");
  // Every grade is offered in every system, and so is every subject — named in the page's language
  // (AA13, D-AA13-3), though one e2e account serves both locales.
  const ar = appLocale === "ar";
  await choose(dialog, msg("CatalogPicker.grade"), ar ? /^الصف الأول$/ : /^Grade 1$/);
  await choose(dialog, msg("CatalogPicker.subject"), ar ? /^الجغرافيا$/ : /^Geography$/);
  // Egyptian National: 120 EGP, and the platform's 30 EGP because the branch set no cut.
  await choose(dialog, msg("CatalogPicker.educationSystem"), SYSTEM_NAME.egyptian);
  await expect(price).toHaveValue(/^120/);
  await expect(cut).toHaveValue(/^30/);
  // A typed price stays.
  await price.fill("99");
  await choose(dialog, msg("CatalogPicker.educationSystem"), SYSTEM_NAME.igcse);
  await expect(price).toHaveValue("99");
});

test("@write expense: add one, then void it with a reason", async ({ as, appLocale, msg }) => {
  const page = await as("manager");
  const note = `${uniqueTag()} expense`;
  await page.goto(`/${appLocale}/expenses`);
  await page.getByLabel(field(msg("Expenses.fields.amount"))).fill("12.50");
  await page.getByLabel(field(msg("Expenses.fields.note"))).fill(note);
  await page.getByRole("button", { name: msg("Expenses.add"), exact: true }).click();
  const row = page.getByRole("listitem").filter({ hasText: note }).first();
  await expect(row).toBeVisible();
  // BUG1: the form starts on Cash, and the row says how it was paid.
  await expect(row).toContainText("Cash");
  await row.getByRole("button", { name: msg("Expenses.void"), exact: true }).click();
  await row.getByLabel(msg("Expenses.voidReason"), { exact: true }).fill("e2e clean-up");
  await row.getByRole("button", { name: msg("Expenses.voidYes"), exact: true }).click();
  await expect(page.getByRole("listitem").filter({ hasText: note }).first()).toContainText(msg("Expenses.voidedBadge"));
});

// AA5 (T13): Copy to next term — choose, check, copy. The class is made again at
// the term's dates with its student; the old one is not touched.
test("@write Classes: Copy to next term makes the class again with its student", async ({ as, appLocale, msg }) => {
  const db = new PrismaClient();
  let fixture: Awaited<ReturnType<typeof insertCopyableClass>> | null = null;
  try {
    fixture = await insertCopyableClass(db);
    const { classId, target, studentId } = fixture;
    const before = await db.classGroup.findUniqueOrThrow({ where: { id: classId }, include: { enrollments: true } });

    const page = await as("manager");
    await page.goto(`/${appLocale}/classes`);
    await page.getByRole("button", { name: msg("Classes.copy.button"), exact: true }).click();
    const dialog = openDialog(page);
    const check = dialog.getByRole("button", { name: msg("Classes.copy.check"), exact: true });
    await expect(check).toBeDisabled();
    await choose(dialog, msg("Classes.period.term"), new RegExp(`^${escapeRegExp(target.name)} ·`));
    await dialog.locator(`label[for="copy-class-${classId}"]`).click();
    await check.click();

    // AA14 (U2), OLD -> NEW: "nothing in its way, the button is ready" → 05:00 is outside the
    // branch's opening hours, so it waits for the tick; then the button says how many go.
    await expect(dialog.getByText(tFormat(appLocale, "Classes.copy.waiting", { count: 1 }), { exact: true })).toBeVisible();
    await expect(dialog.getByRole("button", { name: tFormat(appLocale, "Classes.copy.copy", { count: 0 }), exact: true })).toBeDisabled();
    await dialog.getByRole("checkbox", { name: tPattern(appLocale, "Classes.copy.confirmConflicts") }).check();
    const copy = dialog.getByRole("button", { name: tFormat(appLocale, "Classes.copy.copy", { count: 1 }), exact: true });
    await expect(copy).toBeEnabled();
    expect(await fixture.copies(), "checking writes nothing").toHaveLength(0);
    await copy.click();
    await expect(dialog.getByText(tFormat(appLocale, "Classes.copy.finished", { done: 1, total: 1 }), { exact: true })).toBeVisible();
    await dialog.getByRole("button", { name: msg("Classes.copy.close"), exact: true }).click();

    const made = await fixture.copies();
    expect(made).toHaveLength(1);
    expect(made[0].termId).toBe(target.id);
    expect(made[0].endDate.getTime()).toBe(target.endDate.getTime());
    expect(made[0].price).toBe(5_000);
    expect(made[0].enrollments.map((row) => [row.studentProfileId, row.status])).toEqual([[studentId, "ACTIVE"]]);
    const after = await db.classGroup.findUniqueOrThrow({ where: { id: classId }, include: { enrollments: true } });
    expect(after, "the old class is as it was").toEqual(before);
  } finally {
    try {
      await fixture?.remove();
    } finally {
      await db.$disconnect();
    }
  }
});

// AA5 (T4): the same New class dialog from a teacher's page, with that teacher fixed. Nothing is saved.
test("A teacher's page: Add class opens the class dialog with the teacher chosen and not changeable", async ({ as, appLocale, msg }) => {
  const page = await as("manager");
  await page.goto(`/${appLocale}/teachers`);
  const link = await firstDetailLink(page, "/teachers");
  await link.click();
  await expect(page).toHaveURL(/\/teachers\/[^/]+$/);
  const name = (await page.getByRole("heading", { level: 1 }).innerText()).trim();
  await page.getByRole("button", { name: msg("Classes.add"), exact: true }).click();
  const dialog = openDialog(page);
  await expect(dialog.getByText(name, { exact: true })).toBeVisible();
  await expect(dialog.locator('input[type="hidden"][name="teacherId"]')).toHaveCount(1);
  await expect(dialog.locator("#class-create-teacherId")).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: msg("Classes.newTeacher.modeNew"), exact: true })).toHaveCount(0);
});

// AA5 (T53): yesterday can be picked, with a red warning; more than 7 days back cannot. Nothing is saved.
test("New session: a past day shows the red warning, and 8 days back cannot be picked", async ({ as, appLocale, msg }) => {
  const page = await as("manager");
  await page.goto(`/${appLocale}/sessions`);
  await page.getByRole("button", { name: msg("Sessions.newSession.button"), exact: true }).click();
  const dialog = openDialog(page);
  const warning = dialog.getByText(msg("Sessions.newSession.backdateWarning"), { exact: true });
  await expect(warning).toHaveCount(0);
  const tooEarly = await pastDateCell(dialog, appLocale, msg("Sessions.newSession.date"), 8);
  await expect(tooEarly).toHaveAttribute("aria-disabled", "true");
  await page.keyboard.press("Escape");
  await (await pastDateCell(dialog, appLocale, msg("Sessions.newSession.date"), 1)).click();
  await expect(warning).toBeVisible();
});

// AA5 (T13): the confirmation counts the term's active classes and can be left. Nothing is ended.
test("Settings → Terms: End its classes asks first, with the count", async ({ as, appLocale, msg }) => {
  const page = await as("owner");
  await selectBranch(page, appLocale);
  await page.goto(`/${appLocale}/settings/terms`);
  await expectHealthy(page, appLocale);
  await page.getByRole("button", { name: msg("Settings.terms.endClasses.trigger"), exact: true }).and(page.locator(":enabled")).first().click();
  const dialog = openDialog(page);
  // "End 3 classes" — a number, whatever the seed holds.
  await expect(dialog.locator('button[type="submit"]')).toHaveText(/[0-9٠-٩]|مجموعة|مجموعتين/);
  await dialog.getByRole("button", { name: msg("Settings.common.cancel"), exact: true }).click();
  await expect(dialog).toHaveCount(0);
});
