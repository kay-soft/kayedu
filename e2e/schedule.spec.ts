import { formatDate } from "../lib/format";
import { uniqueTag } from "./support/accounts";
import { expect, expectHealthy, test } from "./support/fixtures";
import { t } from "./support/i18n";
import { SYSTEM_NAME, choose, dayFromToday, escapeRegExp, field, isoDayFromToday, openDialog } from "./support/ui";

/**
 * BUG10 — the center's Schedule. A manager is asked "are you free later this week?",
 * finds the time without leaving the page, and makes the session from it. The two
 * things only a browser shows are here: a free time opens New session already
 * filled in, and the session it makes is on the day it was found on. Which time is
 * free, and that a time offered is never warned about, is `check:schedule`'s.
 */

const TEACHER = { en: /Yasser Abdelrahman/, ar: /ياسر عبد الرحمن/ };

test("@write Schedule: a manager finds a free time on another day and creates the session from it", async ({ as, appLocale, msg }) => {
  const page = await as("manager");
  const phone = (page.viewportSize()?.width ?? 1280) < 1280;
  const title = `${uniqueTag()} Found on Schedule`;

  await page.goto(`/${appLocale}/schedule`);
  await expectHealthy(page, appLocale);
  await expect(page.getByRole("heading", { level: 1, name: msg("Schedule.title"), exact: true })).toBeVisible();

  // Beside the week on a desk; below `xl` it is a sheet.
  if (phone) await page.getByRole("button", { name: msg("Schedule.find.title"), exact: true }).click();
  const finder = phone ? openDialog(page) : page.getByRole("complementary", { name: msg("Schedule.find.title"), exact: true });
  // A seeded teacher with no login, as in the manager's journey: nobody else's test gives them a session.
  await choose(finder, msg("Schedule.find.whichTeacher"), TEACHER[appLocale]);

  // The first free time of the first day after today that has one.
  const day = finder.getByRole("listitem").filter({ has: page.getByRole("heading", { level: 3 }) }).filter({ hasNotText: msg("Schedule.text.today") });
  const free = day.first().getByRole("button", { name: new RegExp(escapeRegExp(msg("Schedule.find.addHere"))) }).first();
  await free.click();

  // New session, already filled in: only what it is and what it costs is left to say.
  const dialog = openDialog(page);
  await expect(dialog.getByRole("heading", { name: msg("Sessions.newSession.title"), exact: true })).toBeVisible();
  await expect(dialog.getByLabel(msg("Sessions.newSession.startTime"), { exact: true })).not.toHaveValue("");
  await expect(dialog.getByLabel(msg("Sessions.newSession.endTime"), { exact: true })).not.toHaveValue("");
  await dialog.getByRole("button", { name: msg("Sessions.newSession.modeOneOff"), exact: true }).click();
  await expect(dialog.getByLabel(field(msg("Classes.fields.teacher"))).first()).toHaveValue(TEACHER[appLocale]);
  const chosen = await dialog.getByLabel(field(msg("Sessions.newSession.date"))).first().innerText();
  const offset = [1, 2, 3, 4, 5, 6, 7].find((days) => chosen.includes(formatDate(dayFromToday(days), appLocale)));
  expect(offset, `the day in New session (${chosen}) is one of the next days`).toBeDefined();
  await dialog.getByLabel(msg("Sessions.newSession.titleField"), { exact: true }).fill(title);
  await choose(dialog, msg("CatalogPicker.educationSystem"), SYSTEM_NAME.egyptian);
  await dialog.getByLabel(msg("Cut.price"), { exact: true }).fill("150");
  await dialog.getByRole("button", { name: msg("Sessions.newSession.submit"), exact: true }).click();

  await page.waitForURL(/\/sessions\/[0-9a-f-]{36}$/);
  await expectHealthy(page, appLocale);
  await expect(page.getByText(title).first()).toBeVisible();

  // It is on the Schedule, on the day it was found on.
  await page.goto(`/${appLocale}/schedule?day=${isoDayFromToday(offset!)}`);
  const block = page.getByRole("button", { name: new RegExp(`^${escapeRegExp(title)}`) }).filter({ visible: true }).first();
  await block.click();
  await page.getByRole("link", { name: t(appLocale, "Schedule.day.openSession"), exact: true }).click();

  // And it goes the way it came: a pristine one-time session can be deleted.
  await page.waitForURL(/\/sessions\/[0-9a-f-]{36}$/);
  await page.getByRole("button", { name: msg("Sessions.deleteSession.button"), exact: true }).click();
  await openDialog(page).getByRole("button", { name: msg("Sessions.deleteSession.confirm"), exact: true }).click();
  await page.waitForURL(new RegExp(`/${appLocale}/sessions(\\?.*)?$`));
});
