import type { Locator, Page } from "@playwright/test";

import { formatFullDate } from "@/lib/format";

import { arabicTag } from "../../scripts/lib/e2e-users";

import { SEED } from "./accounts";
import { expect } from "./fixtures";
import { t, type AppLocale } from "./i18n";

/** Picks a branch on the hub (`/select-center`) — the same form the switcher posts. */
export async function selectBranch(page: Page, locale: AppLocale, branch: string = SEED.downtown) {
  await page.goto(`/${locale}/select-center`);
  await page.getByRole("button", { name: new RegExp(branch) }).click();
  await page.waitForURL((url) => !url.pathname.includes("select-center"));
}

/**
 * A field's accessible name: its label, optionally followed by the dimmed
 * "(optional)" marker the shared `Field` adds (docs/04 §5 "Form fields").
 */
export function field(label: string): RegExp {
  return new RegExp(`^${escapeRegExp(label)}(\\s*\\(.*\\))?$`);
}

export function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * The first record's detail link on a list page: `${list}/<uuid>`. A list header can carry verbs
 * under the same prefix (Students → `/students/promote`), so `a[href*="/students/"]` is not a
 * detail link — this matches a record's id only.
 */
export async function firstDetailLink(page: Page, list: string): Promise<Locator> {
  const detailHref = new RegExp(`${list}/[0-9a-f-]{36}(\\?.*)?$`);
  // Retried: the list may still be rendering when this is called.
  let href = "";
  await expect(async () => {
    const hrefs = await page.locator("main a[href]").evaluateAll((anchors) => anchors.map((a) => a.getAttribute("href") ?? ""));
    href = hrefs.find((candidate) => detailHref.test(candidate)) ?? "";
    expect(href, `${list} lists at least one record with a detail link`).not.toBe("");
  }).toPass();
  return page.locator(`main a[href="${href}"]`).first();
}

/**
 * GO-FINAL: waits until a popup's row has stayed in one place for a quarter of a second. A list or
 * calendar is drawn, held still for a frame or two, then moved to its final place; Playwright's own
 * "stable" is two frames, so a click could land where the row had just been and choose nothing.
 */
async function settled(row: Locator): Promise<void> {
  await expect(row).toBeVisible();
  let last = "";
  let since = Date.now();
  await expect
    .poll(
      async () => {
        const box = JSON.stringify(await row.boundingBox());
        if (box !== last) {
          last = box;
          since = Date.now();
        }
        return Date.now() - since;
      },
      { intervals: [50], message: "the popup stops moving" },
    )
    .toBeGreaterThanOrEqual(250);
}

/** Chooses `option` in the shared Select / Combobox labelled `label` (both open a listbox). */
export async function choose(scope: Page | Locator, label: string | RegExp, option: string | RegExp) {
  const page = "page" in scope ? scope.page() : scope;
  // A previous picker's popup unmounts only after its exit animation; until then its (selected,
  // fading) options also match `option`, so a second choose() could click a detached one.
  await expect(page.getByRole("listbox").filter({ visible: true })).toHaveCount(0);
  await scope.getByLabel(typeof label === "string" ? field(label) : label).first().click();
  // The first *enabled* option — a placeholder row ("Choose a room") is disabled.
  const row = page.getByRole("option", { name: option, exact: typeof option === "string", disabled: false }).first();
  await settled(row);
  await row.click();
}

/** AA4: the seeded education systems, as a picker names them in either language. */
export const SYSTEM_NAME = {
  egyptian: /^(Egyptian National|المنهج المصري)$/,
  igcse: /IGCSE/,
} as const;

/**
 * A calendar day `offset` days from today (UTC day marker), as the picker
 * labels it. "Today" is the **centre's** day, Cairo's - not the UTC day or the
 * test machine's: between 00:00 and 03:00 Cairo the UTC date is still
 * yesterday, and the app (rightly) refuses a session "in the past" then.
 */
export function dayFromToday(offset: number): Date {
  const [year, month, day] = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Cairo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  })
    .format(new Date())
    .split("-")
    .map(Number);
  return new Date(Date.UTC(year, month - 1, day + offset));
}

/** `dayFromToday(offset)` as `YYYY-MM-DD`, for URL filters. */
export function isoDayFromToday(offset: number): string {
  return dayFromToday(offset).toISOString().slice(0, 10);
}

/** Opens the shared DatePicker labelled `label` and picks `date` (navigating months as needed). */
export async function pickDate(scope: Page | Locator, locale: AppLocale, label: string, date: Date) {
  const page = "page" in scope ? scope.page() : scope;
  await scope.getByLabel(field(label)).first().click();
  const cell = page.getByRole("gridcell", { name: formatFullDate(date, locale), exact: true });
  for (let step = 0; step < 24 && !(await cell.isVisible()); step += 1) {
    await page.getByRole("button", { name: t(locale, "Shared.calendar.nextMonth") }).click();
  }
  await settled(cell);
  await cell.click();
}

/**
 * Opens the DatePicker labelled `label` and returns the cell of a day up to a
 * week back (AA5), stepping to the month before when it is not shown.
 */
export async function pastDateCell(scope: Page | Locator, locale: AppLocale, label: string, daysBack: number): Promise<Locator> {
  const page = "page" in scope ? scope.page() : scope;
  await scope.getByLabel(field(label)).first().click();
  const cell = page.getByRole("gridcell", { name: formatFullDate(dayFromToday(-daysBack), locale), exact: true });
  await expect(page.getByRole("grid")).toBeVisible();
  if (!(await cell.isVisible())) await page.getByRole("button", { name: t(locale, "Shared.calendar.previousMonth") }).click();
  await expect(cell).toBeVisible();
  return cell;
}

/** The list row (an `li`) that contains `text`. */
export function rowWith(scope: Page | Locator, text: string): Locator {
  return scope.getByRole("listitem").filter({ hasText: text }).first();
}

/**
 * Z15 — a session roster row is a compact card whose actions (Present / Late /
 * Absent, Record payment, Void, Refund) sit in its ⋯ menu: this opens it and
 * returns the menu item named `label` (an exact name). "Check in" is not in the
 * menu — it is a button on the card itself.
 */
export async function rosterMenuItem(page: Page, row: Locator, locale: AppLocale, label: string): Promise<Locator> {
  // "Actions for {name}" / "إجراءات {name}": the words before the name, whichever locale.
  const lead = t(locale, "Sessions.roster.actionsFor", { name: "\u0000" }).split("\u0000")[0].trim();
  await row.getByRole("button", { name: lead }).click();
  return page.getByRole("button", { name: label, exact: true });
}

/**
 * A dialog that is open now. Never a toast: a toast is `role="dialog"` too
 * (`aria-modal="false"`), and since AA1 (D-AA1-7) it stays while the pointer
 * rests on it — which Playwright's pointer, left where it clicked, often does —
 * so "the dialog closed" used to wait on the toast instead (AA-FINAL).
 */
export function openDialog(page: Page): Locator {
  return page.locator('[role="dialog"]:not([aria-modal="false"])').filter({ visible: true }).last();
}

/**
 * UP1 (D-UP1-1): the toast that says a save is done. Asked before anything else
 * on the page: it stays 6 seconds, and it is there even when the button went
 * with its row, its window or its page.
 */
export async function expectToast(page: Page, words: string) {
  await expect(page.locator("[data-toast-viewport]").getByText(words, { exact: true }).first()).toBeVisible();
}

export async function expectGone(page: Page, text: string) {
  await expect(page.getByText(text, { exact: false })).toHaveCount(0);
}

/**
 * The "I understand" box of a slot dialog: the visible checkbox (base-ui renders a hidden
 * native input beside it, and that one has the id). AA14 (U2): with nothing but the branch's
 * opening hours to confirm, the box says "save anyway".
 */
export function conflictTick(dialog: Locator, locale: AppLocale): Locator {
  return dialog.getByRole("checkbox", {
    name: new RegExp(
      `^(${["confirm", "confirmHours"].map((key) => escapeRegExp(t(locale, `RoomSets.conflicts.${key}`))).join("|")})`,
    ),
  });
}

/**
 * Submits a slot-writing dialog under R3's contract: the live conflict
 * preview is debounced, so wait until either the submit is enabled or the
 * "I understand, create anyway" box appears — and tick it (WARN) when it does.
 * Under DENY the submit stays disabled and this fails, as it should.
 */
export async function submitConfirmingConflicts(dialog: Locator, locale: AppLocale, submitName: string) {
  const submit = dialog.getByRole("button", { name: submitName, exact: true });
  const confirm = conflictTick(dialog, locale);
  // GO-FINAL: 90 s, not 60 rounds (about 35 s) — the live previews queue ahead of the save, and
  // over a slow connection to staging one save alone took 20 s.
  const until = Date.now() + 90_000;
  while (Date.now() < until) {
    if (!(await dialog.isVisible().catch(() => false))) return;
    if ((await confirm.isVisible().catch(() => false)) && !(await confirm.isChecked().catch(() => true))) {
      // The dialog re-centres (animated) as the conflict list renders, so the
      // box may still be moving: a short check, then a forced click.
      await confirm.check({ timeout: 3_000 }).catch(() => confirm.click({ force: true }).catch(() => undefined));
    }
    // A short wait: when the dialog has just closed, the button is gone and a
    // default isEnabled() would wait the whole action timeout (30 s) for it.
    if (await submit.isEnabled({ timeout: 2_000 }).catch(() => false)) {
      // The tick resets whenever the conflict list changes, so the button can
      // flip back to disabled under us — a short click, then loop again.
      const clicked = await submit.click({ timeout: 3_000 }).then(() => true, () => false);
      if (!clicked) continue;
      // Either the dialog closes, or the server refuses with the conflict list
      // and the box to tick (WARN) — then loop round and tick it.
      await expect(dialog.or(confirm).first()).toBeVisible({ timeout: 1_000 }).catch(() => undefined);
      await dialog.page().waitForTimeout(1_500);
      continue;
    }
    await dialog.page().waitForTimeout(500);
  }
  throw new Error(`"${submitName}" never went through (a DENY conflict, or a refusal)`);
}

/**
 * Z12 (D-Z12): types a person's name in English and in Arabic — the shared
 * `NamePairFields` block, located by the inputs' names (AA1: the
 * labels name their language, "First name (English)"). `parent` fills the parent's four fields.
 * The Arabic first name defaults to a fixed fictional one, the Arabic surname to
 * `arabicTag(last)` — unique per run, so `shownSurname(last)` finds the row on an
 * Arabic page too.
 */
export async function fillNamePair(
  scope: Page | Locator,
  name: { first: string; last: string; firstAr?: string; lastAr?: string },
  options: { parent?: boolean } = {},
) {
  const key = (field: string) => (options.parent ? `parent${field[0].toUpperCase()}${field.slice(1)}` : field);
  await scope.locator(`input[name="${key("firstName")}"]`).fill(name.first);
  await scope.locator(`input[name="${key("lastName")}"]`).fill(name.last);
  await scope.locator(`input[name="${key("firstNameAr")}"]`).fill(name.firstAr ?? "تجربة");
  await scope.locator(`input[name="${key("lastNameAr")}"]`).fill(name.lastAr ?? arabicTag(name.last));
}

/** Z12: a surname typed through `fillNamePair` (default Arabic), as either page language shows it. */
export function shownSurname(last: string): RegExp {
  return eitherName(last, arabicTag(last));
}

/** Z12: matches a person's name as either page language shows it (English or Arabic). */
export function eitherName(english: string, arabic: string): RegExp {
  return new RegExp(`${escapeRegExp(english)}|${escapeRegExp(arabic)}`);
}
