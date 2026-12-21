import type { Page } from "@playwright/test";

import { expect } from "./fixtures";
import { t, type AppLocale } from "./i18n";
import { SYSTEM_NAME, choose, dayFromToday, field, fillNamePair, openDialog, pickDate, shownSurname, submitConfirmingConflicts } from "./ui";

/**
 * A live one-time session at the desk — shared by `reception.spec.ts` (where
 * these lived until Y20) and `admin.spec.ts`'s support-mode journey (Y20).
 */

/** "HH:mm" in Cairo, `offsetMinutes` from now - clamped to the same Cairo day (00:00-23:59). */
export function cairoTime(offsetMinutes: number): string {
  const format = (at: Date) =>
    new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Cairo", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(at);
  const now = format(new Date());
  const shifted = format(new Date(Date.now() + offsetMinutes * 60_000));
  // A shift that crossed midnight wrapped round the clock: stay on today's side of it.
  if (offsetMinutes < 0 && shifted > now) return "00:00";
  if (offsetMinutes > 0 && shifted < now) return "23:59";
  return shifted;
}

export async function createLiveOneOff(page: Page, locale: AppLocale, title: string) {
  const tr = (key: string) => t(locale, key);
  await page.goto(`/${locale}/sessions`);
  await page.getByRole("button", { name: tr("Sessions.newSession.button"), exact: true }).click();
  const dialog = openDialog(page);
  await dialog.getByRole("button", { name: tr("Sessions.newSession.modeOneOff"), exact: true }).click();
  await dialog.getByLabel(tr("Sessions.newSession.titleField"), { exact: true }).fill(title);
  // A named seeded teacher with no login (Yasser Abdelrahman), never "the first one": another
  // journey may have just made its own throwaway account a Downtown teacher, and the signed-in
  // teacher accounts stay free of e2e sessions and money.
  // Z12 (D-Z12): the picker shows the name in the page's language.
  await choose(dialog, tr("Classes.fields.teacher"), locale === "ar" ? /ياسر عبد الرحمن/ : /Yasser Abdelrahman/);
  // AA4: a one-time session names its education system.
  await choose(dialog, tr("CatalogPicker.educationSystem"), SYSTEM_NAME.egyptian);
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

/** Registers a brand-new student (unique last name and phone) from the Students page. */
export async function registerStudent(page: Page, locale: AppLocale, last: string) {
  const tr = (key: string) => t(locale, key);
  await page.goto(`/${locale}/students`);
  await page.getByRole("button", { name: tr("Students.add"), exact: true }).click();
  const add = openDialog(page);
  // Z12: both names; `last` must be letters only (`nameTag`), its Arabic pair is `arabicTag(last)`.
  await fillNamePair(add, { first: "Dees", last });
  await add.getByLabel(field(tr("People.fields.phone"))).fill(`015${String(Date.now()).slice(-8)}`);
  await add.getByRole("button", { name: tr("Students.add"), exact: true }).click();
  await expect(add).toBeHidden();
}

/** Session mode at the desk: find the student and open their confirm panel. */
export async function openDeskPanel(page: Page, locale: AppLocale, title: string, last: string) {
  const tr = (key: string) => t(locale, key);
  await page.goto(`/${locale}/reception`);
  const card = page.getByRole("listitem").filter({ hasText: title }).first();
  await card.getByRole("link", { name: tr("Reception.card.startAttending") }).or(card.getByRole("button", { name: tr("Reception.card.startAttending") })).first().click();
  await expect(page.getByText(tr("Reception.sessionMode.attending")).first()).toBeVisible();
  await page.getByPlaceholder(tr("Reception.sessionMode.placeholder")).fill(last);
  await page.getByText(shownSurname(last)).first().click();
  await expect(page.getByRole("button", { name: tr("Reception.submit"), exact: true })).toBeVisible();
}
