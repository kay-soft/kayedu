import { PrismaClient } from "@prisma/client";

import { e2eEmail, nameTag } from "../scripts/lib/e2e-users";
import { ACCOUNTS, SEED } from "./support/accounts";
import { expect, expectHealthy, test } from "./support/fixtures";
import { signUp, signUpProjectOnly } from "./support/signup";
import { rateThroughPopup } from "./support/ratings";
import { choose, expectToast, field, SYSTEM_NAME } from "./support/ui";
import { stopHandlingYearEndDialog, yearEndDialog } from "./support/year-end";

/** BUG3 (note 12): the join dialog's button — "Continue anyway" when a warning stands above it (a clash, another grade or system). */
const joinConfirm = (msg: (key: string) => string) => new RegExp(`^(${msg("StudentActions.join.confirm")}|${msg("StudentActions.join.continueAnyway")})$`);

/**
 * Journey 7 — the student (SYS Part A): the rating pop-up (mandatory since Y1: it
 * has no Skip and no close button, so the test rates through it), the schedule, Discover, reservations, and a brand-new
 * sign-up's whole path: a Student sign-up lands on "Your studies" (F4) →
 * grade → skip the optional parent invite → Discover → instant enrolment →
 * the one-time profile completion → the schedule. Y15: Discover's Branches
 * tab, a branch page with its address and "Open in Maps", the Branch filter,
 * whole-card links and the class page's next 3 sessions. Y17: My classes,
 * a class page's three columns, the parent's read-only mirror, and the clash
 * warning on the seeded English · Grade 11 class (cancelled, not joined).
 * Y18: the year-end dialog at sign-in (every other test answers it "Remind me
 * later" through the `as()` fixture's handler, which writes nothing), Move
 * refused while classes of the grade run, and Study details' refusal.
 * BUG3: Discover's Revisions tab opens on the student's own grade and system,
 * so the journeys that need every revision choose All.
 */

test("a seeded student: the rating pop-up is mandatory - no skip, no close, Escape ignored - and rating clears it; every page renders", async ({ as, appLocale, msg }) => {
  const page = await as("studentDowntown");
  await page.goto(`/${appLocale}/student/schedule`);
  await expectHealthy(page, appLocale);
  const popup = page.getByRole("dialog", { name: msg("RatingPopup.title") });
  await popup.waitFor({ state: "visible", timeout: 5_000 }).catch(() => undefined);
  if (await popup.isVisible().catch(() => false)) {
    // Nothing closes it: no Skip, no close button, Escape and an outside click are ignored.
    await expect(popup.getByRole("button", { name: msg("Shared.close"), exact: true })).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(popup).toBeVisible();
    await page.mouse.click(2, 2);
    await expect(popup).toBeVisible();
    // Submit stays disabled until every listed session has a score.
    const submit = popup.getByRole("button", { name: msg("RatingPopup.submit"), exact: true });
    await expect(submit).toBeDisabled();
    const groups = popup.getByRole("radiogroup");
    const count = await groups.count();
    for (let index = 0; index < count; index += 1) {
      await expect(submit).toBeDisabled();
      await groups.nth(index).getByRole("radio").nth(4).click();
    }
    await expect(submit).toBeEnabled();
    await submit.click();
    await expect(popup).toBeHidden();
    // The scores are saved: the pop-up does not come back.
    await page.reload();
    await expect(popup).toBeHidden();
  }
  for (const route of ["/student/discover", "/student/reservations"]) {
    await page.goto(`/${appLocale}${route}`);
    await expectHealthy(page, appLocale);
  }
});

test("Discover (Y15): Branches tab, a branch page with its address and map, the Branch filter, whole-card links, the next 3 sessions", async ({ as, appLocale, msg }) => {
  const page = await as("studentDowntown");
  await page.goto(`/${appLocale}/student/discover?view=branches`);
  await expectHealthy(page, appLocale);
  await expect(page.getByRole("link", { name: msg("StudentDiscover.views.branches"), exact: true })).toHaveAttribute("aria-current", "page");
  // The seeded Downtown address is on its card; the card opens the branch page.
  const downtownAddress = "15 Talaat Harb St, Downtown, Cairo";
  await page.locator("a[data-branch-card]", { hasText: downtownAddress }).click();
  await expect(page).toHaveURL(/\/student\/discover\/[^/?]+$/);
  await expectHealthy(page, appLocale);
  await expect(page.getByText(downtownAddress)).toBeVisible();
  const maps = page.getByRole("link", { name: new RegExp(msg("Explore.branch.openInMaps")) });
  await expect(maps).toHaveAttribute("href", /^https:\/\/www\.google\.com\/maps\//);
  await expect(maps).toHaveAttribute("target", "_blank");
  const branchUrl = page.url();
  const centerId = branchUrl.split("/").pop()!;

  // The Branch filter narrows Discover to that branch's classes.
  await page.goto(`/${appLocale}/student/discover?grade=all&system=all&branch=${centerId}`);
  await expectHealthy(page, appLocale);
  const cards = page.locator("article[data-class-card]");
  await expect(cards.first()).toBeVisible();
  const hrefs = await cards.locator("a[data-card-link]").evaluateAll((links) => links.map((link) => link.getAttribute("href") ?? ""));
  expect(hrefs.length).toBeGreaterThan(0);
  expect(hrefs.every((href) => href.includes(`/student/discover/${centerId}/`))).toBe(true);

  // The whole card is the link: a click on the card body (not the title) opens the class page.
  const first = cards.first();
  const box = await first.boundingBox();
  await page.mouse.click(box!.x + box!.width / 2, box!.y + box!.height * 0.25);
  await expect(page).toHaveURL(new RegExp(`/student/discover/${centerId}/[^/?]+`));
  await expectHealthy(page, appLocale);
  // Upcoming sessions: the next 3 at most.
  const upcoming = page.locator("[data-upcoming-sessions]");
  await expect(upcoming.getByText(msg("StudentDiscover.sessions.title"), { exact: true })).toBeVisible();
  expect(await upcoming.locator("li").count()).toBeLessThanOrEqual(3);
});

// Z16 (D-Z16 item 4): Explore's and Discover's filters are one "Filters · n"
// button on a phone, opening a bottom sheet with the same fields; inline from
// md. Read-only (opening the sheet changes nothing; a chosen branch is in the URL).
test("Explore and Discover filters: one Filters button on a phone (a bottom sheet), inline from md", async ({ page, as, appLocale, msg }) => {
  const phone = (page.viewportSize()?.width ?? 1280) < 768;
  const filtersButton = (target: typeof page) =>
    target.getByRole("button", { name: new RegExp(`^${msg("Shared.filters.open").replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`) });

  // Explore, signed out: classes, then revisions.
  for (const view of ["classes", "revisions"]) {
    await page.goto(`/${appLocale}/explore?view=${view}`);
    await expectHealthy(page, appLocale);
    if (phone) {
      await expect(page.locator("#filters-branch")).toBeHidden();
      await expect(filtersButton(page)).toBeVisible();
      await filtersButton(page).click();
      const sheet = page.getByRole("dialog", { name: msg("Shared.filters.title") });
      await expect(sheet).toBeVisible();
      await expect(sheet.locator("#sheet-filters-branch")).toBeVisible();
      // A bottom sheet: it ends at the bottom of the screen and starts below the top.
      const box = await sheet.boundingBox();
      const height = page.viewportSize()!.height;
      expect(Math.round(box!.y + box!.height)).toBeGreaterThanOrEqual(height - 1);
      expect(box!.y).toBeGreaterThan(0);
      await sheet.getByRole("button", { name: msg("Shared.filters.done"), exact: true }).click();
      await expect(sheet).toBeHidden();
    } else {
      await expect(filtersButton(page)).toBeHidden();
      await expect(page.locator("#filters-branch")).toBeVisible();
    }
  }

  // With a filter on, the phone's button counts it.
  if (phone) {
    await page.goto(`/${appLocale}/explore?view=classes&day=0`);
    await expectHealthy(page, appLocale);
    await expect(filtersButton(page)).toContainText(appLocale === "ar" ? "١" : "1");
  }

  // Discover (signed in): the same control.
  const student = await as("studentDowntown");
  await student.goto(`/${appLocale}/student/discover`);
  await expectHealthy(student, appLocale);
  if (phone) await expect(filtersButton(student)).toBeVisible();
  else await expect(student.locator("#filters-day")).toBeVisible();
});

test("a student with no centre sees their pending and declined requests", async ({ as, appLocale, msg }) => {
  const page = await as("studentNew");
  await page.goto(`/${appLocale}/student/reservations`);
  await expectHealthy(page, appLocale);
  await expect(page.getByText(msg("StudentReservations.status.PENDING")).first()).toBeVisible();
});

test("@write a new sign-up onboards, enrols instantly, completes the profile once, sees the schedule", async ({ page, appLocale, msg, e2eTag: tag }, testInfo) => {
  signUpProjectOnly(testInfo);
  await signUp(page, appLocale, { firstName: "Eetoo", lastName: `Student ${nameTag(tag)}`, email: e2eEmail(tag, "student") });
  // A Student sign-up with no branch lands on "Your studies" (F4): the account
  // grade, then an optional parent invite (skipped here), then Discover.
  await expect(page).toHaveURL(/\/student\/onboarding/);
  await expectHealthy(page, appLocale);
  // AA4 (D-AA4-8): the grade, then the education system — both required here.
  await page.getByRole("button", { name: msg("Onboarding.student.continue"), exact: true }).click();
  await expect(page.getByText(msg("Account.errors.gradeRequired"), { exact: true })).toBeVisible();
  await expect(page.getByText(msg("Account.errors.systemRequired"), { exact: true })).toBeVisible();
  await choose(page, msg("Account.study.picker.grade"), appLocale === "ar" ? "الصف العاشر" : "Grade 10");
  await choose(page, msg("Account.study.picker.system"), SYSTEM_NAME.igcse);
  await page.getByRole("button", { name: msg("Onboarding.student.continue"), exact: true }).click();
  await page.getByRole("link", { name: msg("Onboarding.student.skip"), exact: true }).click();
  await expect(page).toHaveURL(/\/student\/discover/);
  const db = new PrismaClient();
  try {
    const account = await db.user.findUniqueOrThrow({
      where: { email: e2eEmail(tag, "student") },
      select: { grade: { select: { nameEn: true } }, educationSystem: { select: { nameEn: true } } },
    });
    expect(account, "the account keeps the grade and the system").toEqual({ grade: { nameEn: "Grade 10" }, educationSystem: { nameEn: "IGCSE" } });
  } finally {
    await db.$disconnect();
  }
  // Discover opens on the account's grade and system; "All" for both keeps this
  // journey independent of what the seeded branches teach.
  await page.goto(`/${appLocale}/student/discover?grade=all&system=all`);
  await expectHealthy(page, appLocale);

  // U8: Enrol opens a confirmation first; nothing is joined until Confirm.
  await page.getByRole("button", { name: msg("StudentDiscover.card.enroll"), exact: true }).first().click();
  const confirm = page.getByRole("dialog");
  await expect(confirm.getByText(msg("StudentActions.join.noCharge"))).toBeVisible();
  await confirm.getByRole("button", { name: joinConfirm(msg) }).click();
  // Once a seat is claimed the (student) layout substitutes the one-time
  // profile form for whatever page is shown (M18) — no redirect involved.
  await expect(page.getByRole("heading", { name: msg("StudentProfile.title") })).toBeVisible();
  await page.goto(`/${appLocale}/student/schedule`);
  await expect(page.getByRole("heading", { name: msg("StudentProfile.title") })).toBeVisible();
  await choose(page, msg("Students.fields.grade"), /.+/);
  await page.getByLabel(field(msg("People.fields.phone"))).fill(`012${String(Date.now()).slice(-8)}`);
  await page.getByRole("button", { name: msg("StudentProfile.submit"), exact: true }).click();
  await expect(page.getByRole("heading", { name: msg("StudentSchedule.title") })).toBeVisible();
  await expectHealthy(page, appLocale);

  // U8: leave the class again from its page - behind a confirmation, and the
  // Enrol button is back afterwards.
  await page.goto(`/${appLocale}/student/discover?grade=all&system=all`);
  // Y15: a class card is an <article data-class-card>; its first link is the whole-card link.
  const card = page.locator("article[data-class-card]", { has: page.getByText(msg("StudentDiscover.card.enrolled"), { exact: true }) }).last();
  await card.getByRole("link").first().click();
  await page.getByRole("button", { name: msg("StudentActions.leave.trigger"), exact: true }).click();
  await expect(page.getByRole("dialog").getByText(msg("StudentActions.leave.description"))).toBeVisible();
  await page.getByRole("dialog").getByRole("button", { name: msg("StudentActions.leave.confirm"), exact: true }).click();
  await expectToast(page, msg("StudentActions.leave.done"));
  await expect(page.getByRole("button", { name: msg("StudentDiscover.card.enroll"), exact: true }).first()).toBeVisible();
});

test("Revisions and teacher profiles (Y16): the Revisions tab lists the seeded 60-seat revision, its page, and a teacher's profile across branches", async ({ as, appLocale, msg }) => {
  const page = await as("studentDowntown");
  // BUG3: the tab opens on the student's own grade and system, like Classes — both are on in the filters.
  await page.goto(`/${appLocale}/student/discover?view=revisions`);
  await expectHealthy(page, appLocale);
  await expect(page.locator("#filters-grade")).not.toContainText(msg("StudentDiscover.filters.all"));
  await page.goto(`/${appLocale}/student/discover?view=revisions&grade=all&system=all`);
  await expectHealthy(page, appLocale);
  await expect(page.getByRole("link", { name: msg("StudentDiscover.views.revisions"), exact: true })).toHaveAttribute("aria-current", "page");
  const revisionCards = page.locator("article[data-revision-card]");
  await expect(revisionCards.first()).toBeVisible();
  // The whole card opens the revision page.
  await revisionCards.first().locator("a[data-card-link]").click();
  await expect(page).toHaveURL(/\/student\/discover\/[^/?]+\/revisions\/[^/?]+$/);
  await expectHealthy(page, appLocale);
  await expect(page.getByText(msg("Revisions.detail.bookTitle"), { exact: true })).toBeVisible();

  // A teacher's profile (Explore, public): teacher.shared teaches at Downtown and Nasr City.
  await page.goto(`/${appLocale}/explore?view=classes`);
  await expectHealthy(page, appLocale);
  // Z12 (D-Z12): names show in the page's language.
  const hesham = appLocale === "ar" ? "هشام منصور" : "Hesham Mansour";
  await page.locator("article[data-class-card]").getByRole("link", { name: hesham, exact: true }).first().click();
  await expect(page).toHaveURL(/\/explore\/teachers\/[^/?]+$/);
  await expectHealthy(page, appLocale);
  await expect(page.getByRole("heading", { name: hesham })).toBeVisible();
  await expect(page.getByText(msg("TeacherPublicProfile.about"), { exact: true })).toBeVisible();
  expect(await page.locator("section[aria-labelledby^='teacher-branch-']").count()).toBeGreaterThanOrEqual(2);
});

test("@write a new sign-up who is not enrolled anywhere books the 60-seat revision (Y16)", async ({ page, appLocale, msg, e2eTag: tag }, testInfo) => {
  signUpProjectOnly(testInfo);
  await signUp(page, appLocale, { firstName: "Eetoo", lastName: `Reviser ${nameTag(tag)}`, email: e2eEmail(tag, "reviser") });
  await expect(page).toHaveURL(/\/student\/onboarding/);
  await choose(page, msg("Account.study.picker.system"), /.+/);
  await choose(page, msg("Account.study.picker.grade"), /.+/);
  await page.getByRole("button", { name: msg("Onboarding.student.continue"), exact: true }).click();
  await page.getByRole("link", { name: msg("Onboarding.student.skip"), exact: true }).click();
  // FINAL: of Downtown only. Bright Path's own revisions fill the first page of every branch's list, and this one stood on the second.
  const db = new PrismaClient();
  const downtown = await db.center.findFirstOrThrow({ where: { name: SEED.downtown }, select: { id: true } }).finally(() => db.$disconnect());
  const revisions = `/${appLocale}/student/discover?view=revisions&grade=all&system=all&branch=${downtown.id}`;
  await page.goto(revisions);
  await expectHealthy(page, appLocale);
  // The seeded Downtown class revision is Instant: Book confirms at once.
  const card = page.locator("article[data-revision-card]", { hasText: "Physics" }).filter({ hasText: SEED.downtown }).first();
  await card.getByRole("button", { name: msg("Revisions.book"), exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText(msg("StudentActions.join.bookInstantOutcome"))).toBeVisible();
  // BUG3: "Continue anyway" when the revision is for another grade or system than the one just chosen.
  await dialog.getByRole("button", { name: joinConfirm(msg) }).click();
  // A first booking at a branch opens the student's record there, and the app asks
  // them to complete it (the branch's first-run form) before anything else.
  const profileHeading = page.getByRole("heading", { name: msg("StudentProfile.title"), exact: true });
  await expect(profileHeading).toBeVisible();
  await page.getByRole("button", { name: msg("StudentProfile.submit"), exact: true }).click();
  // The save finishes (and the form goes) before the next page is opened.
  await expect(profileHeading).toBeHidden();
  await page.goto(revisions);
  const booked = page.locator("article[data-revision-card]", { hasText: "Physics" }).filter({ hasText: SEED.downtown }).first();
  await expect(booked.getByText(msg("StudentDiscover.sessions.booked"), { exact: true })).toBeVisible();
});

test("My classes (Y17): the list with each class's next session, a class page's three columns, and the parent's read-only mirror", async ({ as, appLocale, msg }) => {
  const page = await as("studentDowntown");
  await page.goto(`/${appLocale}/student/classes`);
  await expectHealthy(page, appLocale);
  await expect(page.getByRole("heading", { name: msg("StudentClasses.title"), exact: true })).toBeVisible();
  // Every card states its weekly schedule and next session, with Open and Leave class.
  const open = page.getByRole("link", { name: msg("StudentClasses.open"), exact: true });
  expect(await open.count()).toBeGreaterThan(0);
  await expect(page.getByText(msg("StudentClasses.nextSession"), { exact: true }).first()).toBeVisible();
  await expect(page.getByRole("button", { name: msg("StudentActions.leave.trigger"), exact: true }).first()).toBeVisible();

  await open.first().click();
  await expect(page).toHaveURL(/\/student\/classes\/[^/?]+\/[^/?]+$/);
  await expectHealthy(page, appLocale);
  for (const key of ["StudentClasses.upcomingSessions", "StudentClasses.upcomingExams", "StudentClasses.upcomingHomework", "StudentClasses.attendanceTitle"]) {
    await expect(page.getByText(msg(key), { exact: true }).first()).toBeVisible();
  }
  // Read-only: nothing here shows a score.
  await expect(page.getByText(/%/)).toHaveCount(0);

  // The parent sees the selected child's classes, with no Leave.
  const parent = await as("parentFamily");
  await parent.goto(`/${appLocale}/parent/classes`);
  await expectHealthy(parent, appLocale);
  await expect(parent.getByRole("heading", { name: msg("StudentClasses.parentTitle"), exact: true })).toBeVisible();
  await expect(parent.getByRole("button", { name: msg("StudentActions.leave.trigger"), exact: true })).toHaveCount(0);
  const parentOpen = parent.getByRole("link", { name: msg("StudentClasses.open"), exact: true });
  if ((await parentOpen.count()) > 0) {
    await parentOpen.first().click();
    await expect(parent).toHaveURL(/\/parent\/classes\/[^/?]+\?child=/);
    await expectHealthy(parent, appLocale);
    await expect(parent.getByText(msg("StudentClasses.upcomingSessions"), { exact: true })).toBeVisible();
    await expect(parent.getByText(msg("StudentClasses.upcomingExams"), { exact: true })).toHaveCount(0);
  }
});

test("Clash warning (Y17): enrolling in the seeded Saturday 16:00 English class warns about Mathematics and still allows it", async ({ as, appLocale, msg }) => {
  const page = await as("studentDowntown");
  // Youssef's own grade pre-selects Grade 11; the seeded clash class is English · Grade 11 at Downtown.
  await page.goto(`/${appLocale}/student/discover`);
  await expectHealthy(page, appLocale);
  const card = page.locator("article[data-class-card]", { hasText: /English|الإنجليزية/ }).filter({ hasText: SEED.downtown }).first();
  await expect(card).toBeVisible();
  await card.getByRole("button", { name: msg("StudentDiscover.card.enroll"), exact: true }).click();
  const dialog = page.getByRole("dialog");
  const warning = dialog.locator("[data-join-clash]");
  await expect(warning).toBeVisible();
  await expect(warning.getByText(msg("StudentActions.join.clashTitle"), { exact: true })).toBeVisible();
  await expect(warning.getByRole("link", { name: msg("StudentClasses.clash.leaveLink"), exact: true })).toHaveAttribute("href", /\/student\/classes\//);
  // It never refuses: the confirm reads "Continue anyway". Cancel — nothing is written.
  await expect(dialog.getByRole("button", { name: msg("StudentActions.join.continueAnyway"), exact: true })).toBeEnabled();
  await dialog.getByRole("button", { name: msg("StudentActions.join.cancel"), exact: true }).click();
  await expect(dialog).toBeHidden();
});

test("Year end (Y18): student.downtown is asked at sign-in; Move is refused while their Grade 11 classes run, with Leave class; Remind me later writes nothing; Study details shows the prompt", async ({ as, appLocale, msg }) => {
  const db = new PrismaClient();
  try {
    const user = await db.user.findUniqueOrThrow({
      where: { email: ACCOUNTS.studentDowntown.email },
      select: { id: true, gradeId: true, grade: { select: { sortOrder: true } } },
    });
    const next = await db.catalogGrade.findFirstOrThrow({
      where: { sortOrder: user.grade!.sortOrder + 1 },
      select: { nameAr: true, nameEn: true },
    });
    const nextName = appLocale === "ar" ? next.nameAr : next.nameEn;
    const decisions = () => db.studentYearDecision.count({ where: { userId: user.id } });
    const before = await decisions();

    const page = await as("studentDowntown");
    // This test is about the dialog: the fixture's automatic "Remind me later" is switched off.
    await stopHandlingYearEndDialog(page);
    await page.goto(`/${appLocale}/student/schedule`);
    await rateThroughPopup(page, msg("RatingPopup.title"), msg("RatingPopup.submit"));
    const dialog = yearEndDialog(page, appLocale);
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText(msg("YearEnd.question", { grade: nextName }))).toBeVisible();
    // Answered, not dismissed: no close button, Escape ignored.
    await expect(dialog.getByRole("button", { name: msg("Shared.close"), exact: true })).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(dialog).toBeVisible();

    // Move is refused while the Grade 11 classes run: the list, each with Leave class.
    await dialog.getByRole("button", { name: msg("YearEnd.move", { grade: nextName }), exact: true }).click();
    await expect(dialog.getByText(msg("YearEnd.blockers.title"), { exact: true })).toBeVisible();
    expect(await dialog.getByRole("button", { name: msg("YearEnd.blockers.leave"), exact: true }).count()).toBeGreaterThan(0);
    expect(await decisions()).toBe(before);
    expect((await db.user.findUniqueOrThrow({ where: { id: user.id }, select: { gradeId: true } })).gradeId).toBe(user.gradeId);

    // Remind me later: closes, writes nothing, and holds for this sign-in.
    await dialog.getByRole("button", { name: msg("YearEnd.later"), exact: true }).click();
    await expect(dialog).toBeHidden();
    // The dialog hides at once; its action sets this sign-in's cookie a moment later. Reloading
    // before that answer reloads without the cookie, and the prompt is (rightly) owed again.
    await expect
      .poll(async () => (await page.context().cookies()).some((cookie) => cookie.name === "kayedu_year_prompt_later"))
      .toBe(true);
    expect(await decisions()).toBe(before);
    await page.reload();
    await expectHealthy(page, appLocale);
    await expect(dialog).toBeHidden();

    // Account → Study details: the same question inline, and a grade change refused with the list.
    await page.goto(`/${appLocale}/account#study-details`);
    await expectHealthy(page, appLocale);
    const study = page.locator("#study-details");
    await expect(study.getByRole("button", { name: msg("YearEnd.move", { grade: nextName }), exact: true })).toBeVisible();
    await choose(study, msg("Account.study.picker.grade"), nextName);
    await study.getByRole("button", { name: msg("Account.study.save"), exact: true }).click();
    await expect(study.getByText(msg("YearEnd.blockers.title"), { exact: true })).toBeVisible();
    await expect(study.getByRole("link", { name: msg("YearEnd.blockers.leave"), exact: true }).first()).toHaveAttribute("href", /\/student\/classes\//);
    expect((await db.user.findUniqueOrThrow({ where: { id: user.id }, select: { gradeId: true } })).gradeId).toBe(user.gradeId);
    expect(await decisions()).toBe(before);
  } finally {
    await db.$disconnect();
  }
});
