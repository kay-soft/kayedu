import { PrismaClient } from "@prisma/client";

import { deleteAuditRows } from "../scripts/lib/audit-maintenance";
import { E2E_USER_PREFIX } from "../scripts/lib/e2e-users";
import { assertSafeToWrite } from "../scripts/lib/env";
import { e2eOneOffSessionWhere, removeE2eOneOffSessions } from "../scripts/lib/e2e-sessions";
import { formatMoney, formatTimeRange } from "../lib/format";
import { ACCOUNTS, SEED, uniqueTag } from "./support/accounts";
import { expect, expectHealthy, primaryNav, test } from "./support/fixtures";
import { t, tPattern } from "./support/i18n";
import { insertOfferedRequest } from "./support/offer-fixtures";
import { rateThroughPopup } from "./support/ratings";
import { insertOneOffSession } from "./support/session-fixtures";
import { SYSTEM_NAME, choose, escapeRegExp, openDialog, pastDateCell } from "./support/ui";

/**
 * Journey 6 — the teacher at one centre, at two centres and at none (SYS
 * Part A): dashboard (with the average-only rating), the forward-looking
 * schedule, a session's detail and its note (the edit deadline), students,
 * the class/session request forms, their own approvals queue, settlements,
 * the branch switcher, and the centre directory for a teacher with no centre.
 *
 * U7 old → new: a teacher at two branches no longer picks one on the hub —
 * they land in All branches and narrow it from the header switcher.
 */

test("one centre: every teacher page renders; a session opens with its note card", async ({ as, appLocale, msg }) => {
  const page = await as("teacherDowntown");
  for (const route of [
    "/teacher/dashboard",
    "/teacher/sessions",
    "/teacher/students",
    "/teacher/classes",
    "/teacher/approvals",
    "/teacher/settlements",
  ]) {
    await page.goto(`/${appLocale}${route}`);
    await expect(page).toHaveURL(new RegExp(`/${appLocale}${route}$`));
    await expectHealthy(page, appLocale);
  }
  // Y10 (D-Y10) old → new: Classes opens on My classes (the teacher's classes,
  // each opening its page); the class request form moved to the My requests tab.
  await page.goto(`/${appLocale}/teacher/classes`);
  // The tab link carries a count badge ("My classes 3"), so it is matched by its name's start.
  // Below md the tabs are a "Show" select ("My classes (3)") instead of links.
  await expect(
    page
      .getByRole("link", { name: new RegExp(`^${msg("TeacherClasses.tabs.classes")}`) })
      .or(page.getByRole("combobox").filter({ hasText: msg("TeacherClasses.tabs.classes") }))
      .first(),
  ).toBeVisible();
  await expect(page.locator('main a[href*="/teacher/classes/"]').first()).toBeVisible();
  // The request forms are on their pages (trusted teacher, M10).
  await page.goto(`/${appLocale}/teacher/classes?tab=requests`);
  await expectHealthy(page, appLocale);
  // Z3 (D-Z03 item 6): a header button opens the request form in a dialog.
  await page.getByRole("button", { name: msg("TeacherClasses.request.button"), exact: true }).click();
  await expect(page.getByRole("dialog").getByText(msg("TeacherClasses.request.title"), { exact: false }).first()).toBeVisible();
  await page.keyboard.press("Escape");
  // The seed's pending reschedule request (Y10) is listed, with Withdraw.
  await expect(page.getByText(msg("ScheduleRequests.type.RESCHEDULE_SESSION"), { exact: true }).first()).toBeVisible();
  await expect(page.getByRole("button", { name: msg("ScheduleRequests.withdraw.label") }).first()).toBeVisible();
  // BUG8 (note 36) old -> new: two tabs, My sessions (the next 6 and the last 3) and Requested, with a date
  // filter and a Class filter; still no search and no status filter.
  await page.goto(`/${appLocale}/teacher/sessions`);
  await expectHealthy(page, appLocale);
  for (const key of ["sessions", "requested"]) {
    await expect(
      page
        // Below sm the tab links stay in the DOM, hidden behind the "Show" select
        // (which shows only the current tab) — so hidden links count.
        .getByRole("link", { name: new RegExp(`^${escapeRegExp(msg(`TeacherSessions.tabs.${key}`))}`), includeHidden: true })
        .or(page.getByRole("combobox").filter({ hasText: msg(`TeacherSessions.tabs.${key}`) }))
        .first(),
    ).toBeAttached();
  }
  await expect(page.locator("main").getByRole("searchbox")).toHaveCount(0);
  await expect(page.locator('main select[name="status"], main select[name="gradeId"]')).toHaveCount(0);
  await expect(page.getByRole("heading", { name: msg("SessionList.next"), exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: msg("SessionList.past"), exact: true })).toBeVisible();
  expect(await page.locator('main a[href*="/teacher/sessions/"]').count(), "nine sessions at most").toBeLessThanOrEqual(9);
  // The date filter stays in the address.
  await page.goto(`/${appLocale}/teacher/sessions?range=next30`);
  await expectHealthy(page, appLocale);
  await expect(page.getByRole("heading", { name: msg("SessionList.next"), exact: true })).toHaveCount(0);
  // BUG5 (note 30): Requested lists the seed's pending reschedule request (Y10), with Withdraw.
  await page.goto(`/${appLocale}/teacher/sessions?tab=requested`);
  await expectHealthy(page, appLocale);
  await expect(page.getByText(msg("ScheduleRequests.type.RESCHEDULE_SESSION"), { exact: true }).first()).toBeVisible();
  await expect(page.getByRole("button", { name: msg("ScheduleRequests.withdraw.label") }).first()).toBeVisible();
  await page.goto(`/${appLocale}/teacher/sessions`);
  // The first session in Next, else in Last.
  const firstSession = page.locator('main a[href*="/teacher/sessions/"]').first();
  if (await firstSession.count()) {
    await firstSession.click();
    await expect(page).toHaveURL(/\/teacher\/sessions\/[0-9a-f-]{36}$/);
    await expectHealthy(page, appLocale);
    await expect(page.getByText(msg("TeacherSessions.description.title"), { exact: true })).toBeVisible();
    // Z9 (D-Z09 item 2): the session's exams and homework card (TEACHER baseline grants assessment.manage.own).
    // The card's heading: in Arabic the sidebar item has the same words.
    await expect(page.getByRole("heading", { name: msg("TeacherAssessments.sessionSection.title"), exact: true })).toBeVisible();
    // The hint states this branch's real deadline setting (SYS copy fix).
    await expect(
      page.getByText(msg("TeacherSessions.description.hintNoDeadline")).or(page.getByText(/after the start of the session's day|بعد بداية يوم الحصة/)),
    ).toBeVisible();
  }
});

// V9: a one-time session (no class) opens for its teacher. The session page reads
// its class only behind a guard; this proves the guard in a real render.
test("@write a one-time session renders for its teacher, without homework and with the reason", async ({ as, appLocale, msg }) => {
  const tag = uniqueTag(E2E_USER_PREFIX).toLowerCase();
  const db = new PrismaClient();
  try {
    const session = await insertOneOffSession(db, tag);
    const page = await as("teacherDowntown");
    await page.goto(`/${appLocale}/teacher/sessions/${session.id}`);
    await expect(page).toHaveURL(new RegExp(`/${appLocale}/teacher/sessions/${session.id}$`));
    await expectHealthy(page, appLocale);
    await expect(page.getByRole("heading", { level: 1, name: session.title })).toBeVisible();
    await expect(page.getByText(msg("TeacherAssessments.sessionSection.oneOff"), { exact: true })).toBeVisible();
    await expect(page.getByText(msg("TeacherAssessments.addHomework"), { exact: true })).toHaveCount(0);
  } finally {
    try {
      await removeE2eOneOffSessions(db, tag);
      expect(await db.session.count({ where: e2eOneOffSessionWhere(tag) }), "the teardown removed this run's session").toBe(0);
    } finally {
      await db.$disconnect();
    }
  }
});

// AA13 (D-AA13-2): React resets the form after a refused save. The days choice on screen must be
// what the next Save posts — before the shared Radio, it posted "All".
test("@write Account: a refused save keeps the history choice, and the next Save sends it", async ({ as, appLocale, msg }) => {
  assertSafeToWrite("e2e: the teacher's history preference");
  const db = new PrismaClient();
  const email = ACCOUNTS.teacherDowntown.email;
  const before = await db.user.findUniqueOrThrow({ where: { email }, select: { teacherHistoryDays: true } });
  try {
    const page = await as("teacherDowntown");
    await page.goto(`/${appLocale}/account?tab=teacher`);
    const days = page.locator('input[name="historyMode"][value="days"]');
    const form = page.locator("form").filter({ has: days });
    const save = form.getByRole("button", { name: msg("Account.teacherHistory.save"), exact: true });
    await form.getByText(msg("Account.teacherHistory.days.label"), { exact: true }).click();
    await form.locator('input[name="historyDays"]').fill("0");
    await save.click();
    await expect(form.locator('input[name="historyDays"]')).toHaveAttribute("aria-invalid", "true");
    await expect(days).toBeChecked();
    // A long window, so no other test of this teacher loses a session while it stands.
    await form.locator('input[name="historyDays"]').fill("3650");
    await save.click();
    await expect
      .poll(async () => (await db.user.findUniqueOrThrow({ where: { email }, select: { teacherHistoryDays: true } })).teacherHistoryDays)
      .toBe(3650);
  } finally {
    await db.user.update({ where: { email }, data: { teacherHistoryDays: before.teacherHistoryDays } });
    await db.$disconnect();
  }
});

// AA2 (T30): Next 30 days is a rolling 30 days — tomorrow through today + 30. BUG8 (note 36) old -> new:
// a choice of the date filter, not a tab.
test("@write Sessions: Next 30 days holds day 30 and not day 31", async ({ as, appLocale, msg }) => {
  const tag = uniqueTag(E2E_USER_PREFIX).toLowerCase();
  const db = new PrismaClient();
  try {
    const last = await insertOneOffSession(db, tag, 30);
    const beyond = await insertOneOffSession(db, tag, 31);
    const page = await as("teacherDowntown");
    await page.goto(`/${appLocale}/teacher/sessions?range=next30`);
    await expectHealthy(page, appLocale);
    await expect(page.getByText(msg("SessionList.presets.next30"), { exact: true }).first()).toBeVisible();
    // Day 30 is the last row of the list, so it may be on a later page.
    const links = page.locator("main");
    for (let step = 0; step < 10 && !(await links.getByText(last.title).count()); step += 1) {
      const next = new URL(page.url());
      next.searchParams.set("page", String(step + 2));
      await page.goto(next.toString());
    }
    await expect(links.getByText(last.title)).toBeVisible();
    await expect(links.getByText(beyond.title)).toHaveCount(0);
  } finally {
    try {
      await removeE2eOneOffSessions(db, tag);
    } finally {
      await db.$disconnect();
    }
  }
});

// AA2 (T31, T39): the dashboard counts who is enrolled now, and the Students
// page's Class filter lists exactly one class's ACTIVE enrolments.
test("enrolled now on the dashboard; the Students Class filter lists that class's students", async ({ as, appLocale, msg }) => {
  const db = new PrismaClient();
  try {
    const page = await as("teacherDowntown");
    await page.goto(`/${appLocale}/teacher/dashboard`);
    await expectHealthy(page, appLocale);
    await expect(page.getByText(msg("TeacherDashboard.stats.enrolledNow"), { exact: true })).toBeVisible();

    const teacher = await db.user.findFirstOrThrow({ where: { email: ACCOUNTS.teacherDowntown.email }, select: { id: true } });
    const klass = await db.classGroup.findFirstOrThrow({
      where: {
        teacherId: teacher.id,
        active: true,
        center: { kind: "BRANCH", name: SEED.downtown },
        enrollments: { some: { status: "ACTIVE" } },
      },
      select: { id: true, centerId: true, enrollments: { where: { status: "ACTIVE" }, select: { studentProfile: { select: { studentCode: true } } } } },
    });
    const codes = klass.enrollments.map((row) => row.studentProfile.studentCode).sort();
    await page.goto(`/${appLocale}/teacher/students?class=${klass.id}`);
    await expectHealthy(page, appLocale);
    const shown = page.locator("main ul li [dir=ltr]");
    await expect(shown).toHaveCount(Math.min(codes.length, 25));
    for (const code of await shown.allTextContents()) expect(codes, "only this class's students are listed").toContain(code.trim());
    // A student opens from the list, even before their first session.
    await page.locator('main a[href*="/teacher/students/"]').first().click();
    await expect(page).toHaveURL(/\/teacher\/students\/[0-9a-f-]{36}$/);
    await expectHealthy(page, appLocale);
  } finally {
    await db.$disconnect();
  }
});

// AA2 (T39): the control itself — a pick moves the URL and Reset clears it.
test("the Students filters: choosing a grade filters in the URL, Reset clears it", async ({ as, appLocale, msg }) => {
  const page = await as("teacherDowntown");
  await page.goto(`/${appLocale}/teacher/students`);
  const sheetButton = page.getByRole("button", { name: new RegExp(`^${escapeRegExp(msg("Shared.filters.open"))}`) });
  const phone = await sheetButton.isVisible();
  if (phone) await sheetButton.click();
  const scope = phone ? openDialog(page) : page.locator("main");
  await scope.getByLabel(msg("TeacherStudents.filters.grade"), { exact: true }).click();
  await page.getByRole("option").nth(1).click();
  await expect(page).toHaveURL(/[?&]grade=/);
  await scope.getByRole("link", { name: msg("Shared.filters.reset"), exact: true }).click();
  await expect(page).not.toHaveURL(/[?&]grade=/);
});

test("two centres: lands in All branches; the switcher narrows to one branch and back", async ({ as, appLocale, msg }) => {
  const page = await as("teacherShared");
  await page.goto(`/${appLocale}`);
  await expect(page).toHaveURL(new RegExp(`/${appLocale}/teacher/dashboard$`));
  await expectHealthy(page, appLocale);
  // All branches: the dashboard breaks the totals down per branch.
  const main = page.locator("main");
  await expect(main.getByText(SEED.downtown).first()).toBeVisible();
  await expect(main.getByText(SEED.nasrCity).first()).toBeVisible();

  // Narrow to Nasr City from the header switcher; the shell then names it.
  await page.locator("header").getByRole("button", { name: new RegExp(msg("Shell.allBranches")) }).click();
  await page.getByRole("button", { name: new RegExp(SEED.nasrCity) }).click();
  await expect(page).toHaveURL(new RegExp(`/${appLocale}/teacher/dashboard$`));
  await expectHealthy(page, appLocale);
  const nav = await primaryNav(page, appLocale);
  await expect(nav.locator("xpath=ancestor::*[self::aside or @role='dialog'][1]").getByText(SEED.nasrCity).first()).toBeVisible();
  await expect(main.getByText(SEED.downtown)).toHaveCount(0);

  // And back to All branches.
  await page.keyboard.press("Escape");
  await page.locator("header").getByRole("button", { name: new RegExp(SEED.nasrCity) }).click();
  await page.getByRole("button", { name: new RegExp(`^${msg("Shell.allBranches")}`) }).click();
  await expect(main.getByText(SEED.downtown).first()).toBeVisible();
});

test("zero centres: the teacher lands on the centre directory, never on student Discover", async ({ as, appLocale, msg }) => {
  const page = await as("teacherNew");
  await page.goto(`/${appLocale}/teacher/dashboard`);
  await expect(page).toHaveURL(new RegExp(`/${appLocale}/teacher/centers$`));
  await expectHealthy(page, appLocale);
  await expect(page.getByRole("heading", { name: msg("TeacherCenters.title") })).toBeVisible();
  // Y9: the full class form, with their contact (name and email read-only, a phone)
  // — one pending request per branch (D-18). BUG5 (note 32) old -> new: it opens in
  // a pop-up instead of expanding the card.
  await page.getByRole("button", { name: msg("TeacherCenters.requestClass") }).first().click();
  const form = openDialog(page);
  await expect(form.getByRole("button", { name: msg("TeacherRequests.class.submit") })).toBeVisible();
  await expect(form.getByText(msg("TeacherRequests.contact.title"), { exact: true })).toBeVisible();
  await form.getByRole("button", { name: msg("TeacherRequests.cancel") }).click();
  await expect(page.getByRole("button", { name: msg("TeacherRequests.class.submit") })).toHaveCount(0);
});

// Y9 (D-Y09): the directory is every teacher's — a teacher with a branch sees it,
// that branch marked (OLD -> NEW: the directory listed only for zero-centre teachers).
test("a teacher with a branch sees the directory, their branch marked", async ({ as, appLocale, msg }) => {
  const page = await as("teacherDowntown");
  await page.goto(`/${appLocale}/teacher/centers`);
  await expect(page).toHaveURL(new RegExp(`/${appLocale}/teacher/centers$`));
  await expectHealthy(page, appLocale);
  await expect(page.getByText(msg("TeacherCenters.memberBadge"), { exact: true }).first()).toBeVisible();
});

// Y9 (D-Y09): the teacher request journey — a teacher with no branch asks a
// branch they don't teach at (Nasr City: the seed's pending request is at
// Downtown) for a full class: a weekly row, a proposed price and a note.
test("@write a teacher with no branch requests a full class at another branch", async ({ as, appLocale, msg }) => {
  const db = new PrismaClient();
  const note = `e2e ${uniqueTag(E2E_USER_PREFIX).toLowerCase()}`;
  try {
    const page = await as("teacherNew");
    await page.goto(`/${appLocale}/teacher/centers`);
    await page
      .locator("[data-slot='card']")
      .filter({ has: page.getByRole("heading", { name: SEED.nasrCity, exact: true }) })
      .first()
      .getByRole("button", { name: msg("TeacherCenters.requestClass") })
      .click();
    // BUG5 (note 32) old -> new: the form is in a pop-up, not in the card.
    const card = openDialog(page);
    const start = card.getByLabel(new RegExp(`^${escapeRegExp(msg("Classes.schedule.start"))}`)).first();
    await start.fill("16:00");
    await start.press("Tab");
    const end = card.getByLabel(new RegExp(`^${escapeRegExp(msg("Classes.schedule.end"))}`)).first();
    await end.fill("18:00");
    await end.press("Tab");
    // AA4 (T55): a system and a price are required — refused first, with both named.
    await card.getByRole("button", { name: msg("TeacherRequests.class.submit") }).click();
    await expect(card.getByText(msg("TeacherRequests.errors.systemRequired"), { exact: true })).toBeVisible();
    await expect(card.getByText(msg("TeacherRequests.errors.priceRequired"), { exact: true })).toBeVisible();
    await choose(card, msg("CatalogPicker.educationSystem"), SYSTEM_NAME.egyptian);
    await card.getByLabel(new RegExp(`^${escapeRegExp(msg("TeacherRequests.class.proposedPrice"))}`)).fill("150");
    // AA4 (T20): the branch's cut for the system, and the live split, both from the server.
    const egp = (pounds: number) => formatMoney(pounds * 100, appLocale);
    await expect(
      card.getByText(t(appLocale, "TeacherRequests.terms.split", { price: egp(150), branch: egp(30), teacher: egp(120) }), { exact: true }),
    ).toBeVisible();
    await card.getByLabel(new RegExp(`^${escapeRegExp(msg("TeacherRequests.class.note"))}`)).fill(note);
    await card.getByRole("button", { name: msg("TeacherRequests.class.submit") }).click();
    await expect(page.getByText(msg("TeacherRequests.class.submittedTeachHere"))).toBeVisible();
    const stored = await db.changeRequest.findFirst({ where: { payload: { path: ["note"], equals: note } } });
    expect(stored?.status, "a PENDING NEW_CLASS request").toBe("PENDING");
    expect((stored?.payload as { proposedPrice?: number } | undefined)?.proposedPrice, "the proposed price in piastres").toBe(15_000);
  } finally {
    try {
      await db.changeRequest.deleteMany({ where: { payload: { path: ["note"], equals: note } } });
    } finally {
      await db.$disconnect();
    }
  }
});

// BUG5 (notes 25 and 29): a teacher adds a student to their own session by the whole code — a
// part of it finds nobody — and the student opens that session: one session only, not marked, no
// payment. Only the branch takes money, so no payment row may appear.
test("@write a teacher adds a student to a session by code; the student opens it", async ({ as, appLocale, msg }) => {
  const tag = uniqueTag(E2E_USER_PREFIX).toLowerCase();
  const db = new PrismaClient();
  const startedAt = new Date();
  let bookingIds: string[] = [];
  try {
    const { id: sessionId, title } = await insertOneOffSession(db, tag);
    const { centerId } = await db.session.findUniqueOrThrow({ where: { id: sessionId }, select: { centerId: true } });
    const student = await db.studentProfile.findFirstOrThrow({
      where: { centerId, active: true, user: { email: ACCOUNTS.studentDowntown.email } },
      select: { studentCode: true },
    });
    const page = await as("teacherDowntown");
    await page.goto(`/${appLocale}/teacher/sessions/${sessionId}`);
    await page.getByRole("button", { name: msg("TeacherAddStudent.button"), exact: true }).click();
    const dialog = openDialog(page);
    const query = dialog.getByLabel(msg("TeacherAddStudent.find.label"), { exact: true });
    await query.fill(student.studentCode.slice(0, -1));
    await dialog.getByRole("button", { name: msg("TeacherAddStudent.find.submit"), exact: true }).click();
    // FINAL: a code less its last digit is a whole number that no student has: nobody is found, and nobody is offered.
    await expect(dialog.getByText(msg("TeacherAddStudent.find.none"), { exact: true })).toBeVisible();
    await expect(dialog.getByRole("button", { name: msg("TeacherAddStudent.add"), exact: true })).toHaveCount(0);
    await query.fill(student.studentCode);
    await dialog.getByRole("button", { name: msg("TeacherAddStudent.find.submit"), exact: true }).click();
    await expect(dialog.getByText(student.studentCode, { exact: true })).toBeVisible();
    await dialog.getByRole("button", { name: msg("TeacherAddStudent.add"), exact: true }).click();
    await expect(dialog.getByText(msg("TeacherAddStudent.added"), { exact: true })).toBeVisible();
    bookingIds = (await db.sessionBooking.findMany({ where: { sessionId, status: "CONFIRMED" }, select: { id: true } })).map((row) => row.id);
    expect(bookingIds, "one confirmed booking").toHaveLength(1);
    expect(await db.payment.count({ where: { sessionId } }), "a teacher takes no money").toBe(0);

    const mine = await as("studentDowntown");
    await mine.goto(`/${appLocale}/student/sessions/${centerId}/${sessionId}`);
    await expectHealthy(mine, appLocale);
    // FINAL: the mandatory rating pop-up (Y1) covers the page while a past session waits for a rating.
    await rateThroughPopup(mine, msg("RatingPopup.title"), msg("RatingPopup.submit"));
    await expect(mine.getByRole("heading", { level: 1, name: title })).toBeVisible();
    await expect(mine.getByText(msg("StudentSession.place.ONE_SESSION"), { exact: true })).toBeAttached();
    await expect(mine.getByText(msg("StudentSession.notMarked"), { exact: true })).toBeAttached();
    await expect(mine.getByText(msg("StudentSession.notPaid"), { exact: true })).toBeAttached();
  } finally {
    try {
      await db.notification.deleteMany({ where: { kind: "TEACHER_ADDED_TO_SESSION", createdAt: { gte: startedAt } } });
      await deleteAuditRows(db, { entityId: { in: bookingIds }, createdAt: { gte: startedAt } });
      // The booking goes with its session.
      await removeE2eOneOffSessions(db, tag);
    } finally {
      await db.$disconnect();
    }
  }
});

// AA2 (T54): the teacher's own pending requests are on Approvals, with Withdraw.
test("@write Approvals: my pending requests lists a request, and Withdraw takes it back", async ({ as, appLocale, msg }) => {
  const tag = uniqueTag(E2E_USER_PREFIX).toLowerCase();
  const db = new PrismaClient();
  let requestId: string | null = null;
  try {
    const { id: sessionId, title } = await insertOneOffSession(db, tag);
    const session = await db.session.findUniqueOrThrow({ where: { id: sessionId }, select: { centerId: true, teacherId: true } });
    const request = await db.changeRequest.create({
      data: {
        centerId: session.centerId,
        type: "CANCEL_SESSION",
        requestedBy: session.teacherId,
        payload: { v: 2, sessionId, reason: `e2e ${tag}` },
      },
      select: { id: true },
    });
    requestId = request.id;

    const page = await as("teacherDowntown");
    await page.goto(`/${appLocale}/teacher/approvals`);
    await expectHealthy(page, appLocale);
    await expect(page.getByRole("heading", { name: msg("TeacherApprovals.own.title"), exact: true })).toBeVisible();
    // The newest request is first.
    const row = page.getByRole("article").filter({ hasText: title });
    await expect(row).toBeVisible();
    await expect(row).toContainText(msg("ScheduleRequests.type.CANCEL_SESSION"));
    await expect(row).toContainText(SEED.downtown);
    await row.getByRole("button", { name: msg("ScheduleRequests.withdraw.label") }).click();
    await openDialog(page).getByRole("button", { name: msg("ScheduleRequests.withdraw.label") }).click();
    await expect
      .poll(async () => (await db.changeRequest.findUnique({ where: { id: request.id } }))?.status, { message: "the request is withdrawn" })
      .toBe("CANCELLED");
    await page.reload();
    await expect(page.getByRole("article").filter({ hasText: title })).toHaveCount(0);
  } finally {
    try {
      if (requestId) await db.changeRequest.deleteMany({ where: { id: requestId } });
      await removeE2eOneOffSessions(db, tag);
    } finally {
      await db.$disconnect();
    }
  }
});

// AA14 (U4): the branch changed the time of a request — the teacher sees both versions and answers.
for (const answer of ["accept", "decline"] as const) {
  test(`@write Approvals: a request the branch changed waits for the teacher, who can ${answer} it`, async ({ as, appLocale, msg }) => {
    const db = new PrismaClient();
    const fixture = await insertOfferedRequest(db, uniqueTag(E2E_USER_PREFIX).toLowerCase());
    try {
      const page = await as("teacherDowntown");
      await page.goto(`/${appLocale}/teacher/approvals`);
      await expectHealthy(page, appLocale);
      const row = page.getByRole("article").filter({ hasText: fixture.note });
      await expect(row).toContainText(msg("TeacherApprovals.own.waitingForYou"));
      await row.getByRole("button", { name: msg("RequestOffers.see"), exact: true }).click();
      const dialog = openDialog(page);
      const versions = dialog.getByRole("table", { name: msg("RequestOffers.tableLabel") });
      const time = versions.getByRole("row").filter({ hasText: msg("RequestOffers.fields.time") });
      await expect(time).toContainText(msg("RequestOffers.changed"));
      await expect(time).toContainText(formatTimeRange("13:00", "14:00", appLocale));
      await expect(time).toContainText(formatTimeRange("15:00", "16:00", appLocale));
      expect(await fixture.created(), "nothing is created before the answer").toHaveLength(0);

      if (answer === "accept") {
        await dialog.getByRole("button", { name: msg("RequestOffers.accept"), exact: true }).click();
        await expect.poll(fixture.status, { message: "accepted" }).toBe("APPROVED");
        expect(await fixture.created(), "the session exists at the branch's time").toHaveLength(1);
      } else {
        await dialog.getByRole("button", { name: msg("RequestOffers.decline"), exact: true }).click();
        await openDialog(page).getByRole("button", { name: msg("RequestOffers.decline"), exact: true }).click();
        await expect.poll(fixture.status, { message: "declined" }).toBe("DECLINED");
        expect(await fixture.created(), "nothing was created").toHaveLength(0);
      }
      await page.reload();
      await expect(page.getByRole("article").filter({ hasText: fixture.note })).toHaveCount(0);
    } finally {
      try {
        await fixture.remove();
      } finally {
        await db.$disconnect();
      }
    }
  });
}

// AA14 (U2, U3): the request form says when the branch is open, which rooms are free, and how long the
// teacher has to confirm a change; a time outside the hours is refused, and nothing is sent.
test("Classes: Request a class shows the opening hours and free rooms, and refuses a time outside the hours", async ({ as, appLocale, msg }) => {
  const db = new PrismaClient();
  const note = `e2e ${uniqueTag(E2E_USER_PREFIX).toLowerCase()}`;
  try {
    const page = await as("teacherDowntown");
    await page.goto(`/${appLocale}/teacher/classes`);
    await page.getByRole("button", { name: msg("TeacherClasses.request.button"), exact: true }).click();
    const dialog = openDialog(page);
    await choose(dialog, msg("TeacherScope.branch"), SEED.downtown);
    await expect(dialog.getByText(msg("TeacherRequests.availability.hoursTitle"), { exact: false }).first()).toBeVisible();
    await expect(dialog.getByText(tPattern(appLocale, "TeacherRequests.availability.confirmDays")).first()).toBeVisible();
    await choose(dialog, msg("CatalogPicker.educationSystem"), SYSTEM_NAME.egyptian);
    const start = dialog.getByLabel(new RegExp(`^${escapeRegExp(msg("Classes.schedule.start"))}`)).first();
    const end = dialog.getByLabel(new RegExp(`^${escapeRegExp(msg("Classes.schedule.end"))}`)).first();
    await start.fill("16:00");
    await start.press("Tab");
    await end.fill("18:00");
    await end.press("Tab");
    // Free or busy is about dates: until there are some, the form says to choose them.
    await expect(dialog.getByText(msg("TeacherRequests.availability.roomHintNoTime"), { exact: true })).toBeVisible();
    await choose(dialog, msg("Classes.period.term"), /./);
    // Every room is marked, and only Free or Busy: never whose class it is.
    const room = dialog.getByLabel(new RegExp(`^${escapeRegExp(msg("TeacherRequests.availability.room"))}`)).first();
    await expect(dialog.getByText(msg("TeacherRequests.availability.roomHint"), { exact: true })).toBeVisible();
    await room.click();
    const marks = page.getByRole("option").filter({
      hasText: new RegExp(
        [msg("TeacherRequests.availability.free"), msg("RoomTimes.busy")].map(escapeRegExp).join("|") +
          `|${tPattern(appLocale, "RoomTimes.busyDates").source}`,
      ),
    });
    await expect(marks.first()).toBeVisible();
    await page.keyboard.press("Escape");

    await start.fill("06:00");
    await start.press("Tab");
    await end.fill("07:00");
    await end.press("Tab");
    await dialog.getByLabel(new RegExp(`^${escapeRegExp(msg("TeacherRequests.class.proposedPrice"))}`)).fill("150");
    await dialog.getByLabel(new RegExp(`^${escapeRegExp(msg("TeacherRequests.class.note"))}`)).fill(note);
    await dialog.getByRole("button", { name: msg("TeacherRequests.class.submit"), exact: true }).click();
    await expect(dialog.getByText(tPattern(appLocale, "TeacherRequests.availability.refusedOutside")).first()).toBeVisible();
    expect(await db.changeRequest.count({ where: { payload: { path: ["note"], equals: note } } }), "nothing was sent").toBe(0);
  } finally {
    try {
      await db.changeRequest.deleteMany({ where: { payload: { path: ["note"], equals: note } } });
    } finally {
      await db.$disconnect();
    }
  }
});

// Y10 (D-Y10): a teacher asks the branch to cancel one of their sessions from
// the class page, sees it waiting, and withdraws it — the request is CANCELLED
// and leaves the branch's queue. The teacher never cancels directly.
test("@write a teacher asks to cancel a session from the class page, then withdraws it", async ({ as, appLocale, msg }) => {
  const db = new PrismaClient();
  const reason = `e2e ${uniqueTag(E2E_USER_PREFIX).toLowerCase()}`;
  try {
    const page = await as("teacherDowntown");
    await page.goto(`/${appLocale}/teacher/classes`);
    await page.locator('main a[href*="/teacher/classes/"]').first().click();
    await expect(page).toHaveURL(/\/teacher\/classes\/[0-9a-f-]{36}$/);
    await expectHealthy(page, appLocale);
    await expect(page.getByText(msg("TeacherClass.nextSessions"), { exact: true })).toBeVisible();
    await page.getByRole("button", { name: msg("ScheduleRequests.cancel.trigger") }).first().click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByText(msg("ScheduleRequests.branchDecides"))).toBeVisible();
    await dialog.getByLabel(new RegExp(`^${msg("ScheduleRequests.reason")}`)).fill(reason);
    await dialog.getByRole("button", { name: msg("ScheduleRequests.send") }).click();
    const row = page.locator("li").filter({ hasText: msg("ScheduleRequests.cancelPendingLine") }).first();
    await expect(row).toBeVisible();
    const stored = await db.changeRequest.findFirst({ where: { payload: { path: ["reason"], equals: reason } } });
    expect(stored?.type, "a CANCEL_SESSION request").toBe("CANCEL_SESSION");
    expect(stored?.status, "waiting for the branch").toBe("PENDING");

    await row.getByRole("button", { name: msg("ScheduleRequests.withdraw.label") }).click();
    await page.getByRole("dialog").getByRole("button", { name: msg("ScheduleRequests.withdraw.label") }).click();
    await expect
      .poll(async () => (await db.changeRequest.findUnique({ where: { id: stored!.id } }))?.status, { message: "the request is withdrawn" })
      .toBe("CANCELLED");
  } finally {
    try {
      await db.changeRequest.deleteMany({ where: { payload: { path: ["reason"], equals: reason } } });
    } finally {
      await db.$disconnect();
    }
  }
});

// AA5 (T42, T53): the Classes tab's own "Request a class" — the teacher picks the
// branch, then the usual form; a day already past cannot be picked.
test("@write Classes: Request a class from My classes sends the request to the chosen branch", async ({ as, appLocale, msg }) => {
  const db = new PrismaClient();
  const note = `e2e ${uniqueTag(E2E_USER_PREFIX).toLowerCase()}`;
  try {
    const page = await as("teacherDowntown");
    await page.goto(`/${appLocale}/teacher/classes`);
    await page.getByRole("button", { name: msg("TeacherClasses.request.button"), exact: true }).click();
    const dialog = openDialog(page);
    // Their branches and every other branch open to requests: more than one, so the branch is asked first.
    await choose(dialog, msg("TeacherScope.branch"), SEED.downtown);
    await choose(dialog, msg("CatalogPicker.educationSystem"), SYSTEM_NAME.egyptian);
    const start = dialog.getByLabel(new RegExp(`^${escapeRegExp(msg("Classes.schedule.start"))}`)).first();
    await start.fill("16:00");
    await start.press("Tab");
    const end = dialog.getByLabel(new RegExp(`^${escapeRegExp(msg("Classes.schedule.end"))}`)).first();
    await end.fill("18:00");
    await end.press("Tab");
    const yesterday = await pastDateCell(dialog, appLocale, msg("Classes.period.startDate"), 1);
    await expect(yesterday).toHaveAttribute("aria-disabled", "true");
    await page.keyboard.press("Escape");
    await dialog.getByLabel(new RegExp(`^${escapeRegExp(msg("TeacherRequests.class.proposedPrice"))}`)).fill("150");
    await dialog.getByLabel(new RegExp(`^${escapeRegExp(msg("TeacherRequests.class.note"))}`)).fill(note);
    await dialog.getByRole("button", { name: msg("TeacherRequests.class.submit"), exact: true }).click();
    await expect(dialog).toHaveCount(0);
    const stored = await db.changeRequest.findFirst({
      where: { payload: { path: ["note"], equals: note } },
      include: { center: { select: { name: true } } },
    });
    expect([stored?.type, stored?.status, stored?.center.name]).toEqual(["NEW_CLASS", "PENDING", SEED.downtown]);
  } finally {
    try {
      await db.changeRequest.deleteMany({ where: { payload: { path: ["note"], equals: note } } });
    } finally {
      await db.$disconnect();
    }
  }
});
