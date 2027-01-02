import type { Page } from "@playwright/test";

import {
  EXPECTED_ADMIN_NAV,
  EXPECTED_ASSISTANT_NAV,
  EXPECTED_CENTER_NAV,
  EXPECTED_PARENT_NAV,
  EXPECTED_STUDENT_NAV,
  EXPECTED_TEACHER_NAV,
} from "../scripts/lib/expected-nav";
import { SEED, type AccountKey } from "./support/accounts";
import { expect, expectHealthy, primaryNav, test } from "./support/fixtures";
import { t, type AppLocale } from "./support/i18n";
import { rateThroughPopup } from "./support/ratings";

/**
 * Every role's primary path, in both locales at 1280 and 375 (SYS Part A):
 * the account lands where its role should, its sidebar lists exactly the
 * items docs/dev-accounts.md promises, and every one of those items opens a
 * page that renders — no bounce back home (a nav gate wider than the page
 * gate), no error boundary, no raw message key, no console error.
 */
type RoleCase = {
  account: AccountKey;
  /** Nav keys (`Nav.*`) the sidebar must show, in order. */
  nav: string[];
  /** Where `/{locale}` lands after any branch choice. */
  home: string;
  /** Whether `/{locale}` first shows the branch hub (several branches). */
  picksBranch?: boolean;
  /** Where to enter instead of `/{locale}` (a zero-centre teacher has no role the root can see). */
  entry?: string;
};

// Y13: the centre roles' lists are the shared oracle (+ "workbooks"). Z7: + "codes" (centre and teacher, same oracle).
const STAFF_FULL = EXPECTED_CENTER_NAV.OWNER;

const ROLES: RoleCase[] = [
  { account: "owner", nav: STAFF_FULL, home: "/dashboard", picksBranch: true },
  { account: "manager", nav: STAFF_FULL, home: "/dashboard" },
  { account: "receptionist", nav: EXPECTED_CENTER_NAV.RECEPTIONIST, home: "/dashboard" },
  { account: "accountant", nav: EXPECTED_CENTER_NAV.ACCOUNTANT, home: "/dashboard" },
  { account: "ownerOnboarding", nav: STAFF_FULL, home: "/dashboard" },
  {
    account: "teacherDowntown",
    nav: EXPECTED_TEACHER_NAV,
    home: "/teacher/dashboard",
  },
  // U7: a teacher at two branches has one experience — straight into the
  // teacher portal, in All branches, never the hub.
  {
    account: "teacherShared",
    nav: EXPECTED_TEACHER_NAV,
    home: "/teacher/dashboard",
  },
  // No relation yet: the root shows the hub (with "Find a branch to teach at");
  // any teacher route sends them to the directory (M15) — never to Discover.
  { account: "teacherNew", nav: ["centers"], home: "/teacher/centers", entry: "/teacher/dashboard" },
  // Y17: the shared oracle (+ "myClasses" after Schedule).
  { account: "studentDowntown", nav: EXPECTED_STUDENT_NAV, home: "/student/schedule" },
  { account: "parentFamily", nav: EXPECTED_PARENT_NAV, home: "/parent" },
  // W6 (D-W35): + "premium" (Teachers). Y19 (D-Y19): the shared oracle (+ Users, Owners, Watch).
  // Z11 (D-Z11): + Limits (/admin/limits), through the same shared constant.
  { account: "admin", nav: EXPECTED_ADMIN_NAV, home: "/admin/centers" },
  // X1: an assistant-only account has one experience and lands in its shell,
  // under the teacher's id (`/assistant/<teacherUserId>`).
  { account: "assistantPremium", nav: [...EXPECTED_ASSISTANT_NAV.FULL], home: "/assistant/[^/]+" },
  { account: "assistantCheckin", nav: [...EXPECTED_ASSISTANT_NAV.CHECKIN], home: "/assistant/[^/]+" },
];

/** `/{locale}` → the role's home, choosing the Downtown branch on the hub when asked. */
export async function enterAs(page: Page, locale: AppLocale, picksBranch: boolean | undefined, entry?: string) {
  await page.goto(`/${locale}${entry ?? ""}`);
  if (picksBranch) {
    await page.waitForURL(/\/select-center/);
    await page.getByRole("button", { name: new RegExp(SEED.downtown) }).click();
    await page.waitForURL((url) => !url.pathname.includes("select-center"));
  }
}

/** Rates through the student rating pop-up if it is open - it is mandatory since Y1 (a 5 for every session, then Submit). */
async function dismissRatingPopup(page: Page, locale: AppLocale) {
  await rateThroughPopup(page, t(locale, "RatingPopup.title"), t(locale, "RatingPopup.submit"));
}

for (const role of ROLES) {
  test(`${role.account}: lands home, sees exactly its nav, and every item opens`, async ({ as, appLocale, problems }) => {
    // UP1 (D-UP1-8): the Owner's menu is the longest; over a slow connection every item needs up to 6 minutes.
    if (role.account === "owner") test.setTimeout(6 * 60_000);
    const page = await as(role.account);
    await enterAs(page, appLocale, role.picksBranch, role.entry);
    await expect(page).toHaveURL(new RegExp(`/${appLocale}${role.home}$`));
    await expectHealthy(page, appLocale);
    // A student lands with the (modal) rating pop-up open when sessions await a rating.
    await dismissRatingPopup(page, appLocale);

    const nav = await primaryNav(page, appLocale);
    const links = nav.getByRole("link");
    // A pending-count badge (F7) is decoration inside the link: read the label with the
    // badge element removed (`data-nav-badge`), and the badge on its own.
    const items = await links.evaluateAll((anchors) =>
      anchors.map((a) => {
        const copy = a.cloneNode(true) as HTMLElement;
        const badges = [...copy.querySelectorAll("[data-nav-badge]")].map((b) => (b.textContent ?? "").trim());
        copy.querySelectorAll("[data-nav-badge]").forEach((b) => b.remove());
        return { name: (copy.textContent ?? "").trim(), badges };
      }),
    );
    const names = items.map((item) => item.name).filter(Boolean);
    expect(names, "the sidebar lists exactly the role's items").toEqual(role.nav.map((key) => t(appLocale, `Nav.${key}`)));
    // Z9 (D-Z09 item 3) old -> new: the teacher's "Profile" reads "Centers profile" / "ملف المراكز" (same route).
    if (role.nav.includes("profile")) {
      expect(names, "the teacher's profile item is Centers profile").toContain(appLocale === "ar" ? "ملف المراكز" : "Centers profile");
    }
    // A badge, when present, is a number (Arabic-Indic digits in Arabic) or the capped "9+".
    const digits = appLocale === "ar" ? "[٠-٩]+" : "[0-9]+";
    const capped = t(appLocale, "Shell.pendingCapped", { max: appLocale === "ar" ? "٩" : "9" });
    for (const badge of items.flatMap((item) => item.badges)) {
      expect(badge, "a nav badge is a count or the capped count").toMatch(
        new RegExp(`^(${digits}|${capped.replace(/[+]/g, "\\+")})$`),
      );
    }
    const hrefs = await links.evaluateAll((anchors) => anchors.map((a) => a.getAttribute("href") ?? ""));

    for (const href of hrefs) {
      await page.goto(href);
      await expect(page, `${href} must not bounce (nav gate = page gate)`).toHaveURL(new RegExp(`${href}$`));
      await expectHealthy(page, appLocale);
      await dismissRatingPopup(page, appLocale);
    }
    expect(problems).toEqual([]);
  });
}

// W1 (D-W12): a bell in every shell's header — its badge a count or the
// capped "9+" — whose panel opens the inbox inside the same shell.
for (const role of ROLES) {
  test(`${role.account}: the header's bell opens the notification inbox`, async ({ as, appLocale, problems }) => {
    const page = await as(role.account);
    await enterAs(page, appLocale, role.picksBranch, role.entry);
    await dismissRatingPopup(page, appLocale);

    const bell = page.getByRole("banner").getByRole("button", { name: t(appLocale, "Notifications.bell") });
    await expect(bell, "every shell's header carries the bell").toBeVisible();
    const badge = bell.locator("[data-notification-badge]");
    if (await badge.count()) {
      const digits = appLocale === "ar" ? "[٠-٩]+" : "[0-9]+";
      const capped = t(appLocale, "Notifications.capped", { max: appLocale === "ar" ? "٩" : "9" });
      await expect(badge, "the bell's badge is a count or the capped count").toHaveText(
        new RegExp(`^(${digits}|${capped.replace(/[+]/g, "\\+")})$`),
      );
    }

    await bell.click();
    const seeAll = page.getByRole("link", { name: t(appLocale, "Notifications.seeAll") });
    await expect(seeAll).toBeVisible();
    await seeAll.click();
    await expect(page).toHaveURL(new RegExp(`/${appLocale}/notifications\\?from=`));
    await expectHealthy(page, appLocale);
    await expect(page.getByRole("heading", { name: t(appLocale, "Notifications.title"), exact: true })).toBeVisible();
    await expect(page.getByRole("banner").getByRole("button", { name: t(appLocale, "Notifications.bell") })).toBeVisible();
    expect(problems).toEqual([]);
  });
}

test("the branch hub has the bell too, and its inbox opens in the hub shell", async ({ as, appLocale }) => {
  const page = await as("owner");
  await page.goto(`/${appLocale}/select-center`);
  const bell = page.getByRole("button", { name: t(appLocale, "Notifications.bell") });
  await expect(bell).toBeVisible();
  await bell.click();
  await page.getByRole("link", { name: t(appLocale, "Notifications.seeAll") }).click();
  await expect(page).toHaveURL(new RegExp(`/${appLocale}/notifications\\?from=hub`));
  await expectHealthy(page, appLocale);
  await expect(page.getByRole("link", { name: t(appLocale, "Shell.backToHub") })).toBeVisible();
});

test("a zero-centre teacher's root shows the hub, whose link leads to the directory", async ({ as, appLocale }) => {
  const page = await as("teacherNew");
  await page.goto(`/${appLocale}`);
  await expect(page).toHaveURL(/select-center/);
  await page.getByRole("link", { name: t(appLocale, "Auth.selectCenter.findCenterToTeach") }).click();
  await expect(page).toHaveURL(new RegExp(`/${appLocale}/teacher/centers$`));
  await expectHealthy(page, appLocale);
});

test("a verified parent's root is the parent portal, not the branch hub (SYS fix)", async ({ as, appLocale }) => {
  const page = await as("parentFamily");
  await page.goto(`/${appLocale}`);
  await expect(page).toHaveURL(new RegExp(`/${appLocale}/parent$`));
  await page.goto(`/${appLocale}/select-center`);
  await expect(page).toHaveURL(new RegExp(`/${appLocale}/parent$`));
});

test("a suspended centre's owner resolves no branch and gets the hub's empty state", async ({ as, appLocale }) => {
  const page = await as("ownerSuspended");
  await page.goto(`/${appLocale}`);
  await expect(page).toHaveURL(/select-center/);
  await expectHealthy(page, appLocale);
  await expect(page.getByRole("link", { name: t(appLocale, "Shell.signOut") }).or(
    page.getByRole("button", { name: t(appLocale, "Shell.signOut") }),
  )).toBeVisible();
});

test("the owner's hub offers Whole Management and both branches; the roll-up opens Analytics", async ({ as, appLocale }) => {
  const page = await as("owner");
  await page.goto(`/${appLocale}/select-center`);
  const whole = page.getByRole("button", {
    name: new RegExp(t(appLocale, "Shell.wholeManagement", { organization: SEED.organization })),
  });
  await expect(whole).toBeVisible();
  await expect(page.getByRole("button", { name: new RegExp(SEED.downtown) })).toBeVisible();
  await expect(page.getByRole("button", { name: new RegExp(SEED.nasrCity) })).toBeVisible();
  await whole.click();
  await page.waitForURL((url) => !url.pathname.includes("select-center"));
  await page.goto(`/${appLocale}/analytics`);
  await expectHealthy(page, appLocale);
  await expect(page).toHaveURL(new RegExp(`/${appLocale}/analytics`));
});

test("the language toggle keeps the page and its query string", async ({ as, appLocale }) => {
  const page = await as("manager");
  await page.goto(`/${appLocale}/sessions?range=week`);
  const other: AppLocale = appLocale === "en" ? "ar" : "en";
  await page
    .getByRole("link", { name: t(appLocale, other === "ar" ? "LocaleToggle.toArabic" : "LocaleToggle.toEnglish") })
    .filter({ visible: true })
    .first()
    .click();
  await expect(page).toHaveURL(new RegExp(`/${other}/sessions\\?range=week`));
  await expectHealthy(page, other);
});
