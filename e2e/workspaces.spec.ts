import { PrismaClient } from "@prisma/client";
import type { Page } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";

import { createWorkspaceShareCode } from "@/lib/db/workspace-share-codes";
import { acceptWorkspaceInvitation, addWorkspaceStudent, enrolWorkspaceStudent, inviteWorkspaceStudentAgain } from "@/lib/db/workspace-students";
import { createWorkspace, createWorkspaceClass, createWorkspaceSession } from "@/lib/db/workspaces";
import { createAttendance } from "@/lib/db/attendance";
import { recordPayment } from "@/lib/db/payments";
import { refundPayment } from "@/lib/db/refunds";
import { formatDay, formatMoney, formatNumber } from "@/lib/format";
import { addDays, dateKey, todayInTimezone, zonedClock } from "@/lib/scheduling";

import { deleteAuditRows } from "../scripts/lib/audit-maintenance";
import { assertSafeToWrite } from "../scripts/lib/env";
import { arabicTag, e2eEmail, nameTag, removeE2eUsers } from "../scripts/lib/e2e-users";
import { E2E_ASSESSMENT_PREFIX, removeE2eAssessments } from "../scripts/lib/e2e-assessments";

import { fillBuilderQuestions } from "./support/assessment-fixtures";
import { expect, expectHealthy, primaryNav, test } from "./support/fixtures";
import type { AppLocale } from "./support/i18n";
import { E2E_PASSWORD, signInWith } from "./support/signup";
import { SYSTEM_NAME, choose, dayFromToday, eitherName, field, fillNamePair, openDialog, pickDate, submitConfirmingConflicts } from "./support/ui";

/**
 * PERSONAL workspaces (W8a, D-W38): a platform admin gives a tagged fixture
 * account premium; the teacher creates a workspace and a class with a weekly
 * row, sees its generated sessions, reschedules one and cancels another,
 * archives and unarchives the workspace; the admin revokes premium and the
 * workspace reads "Read-only — renew premium to make changes" with no write
 * control left. The login is made through the Supabase admin API (no per-IP
 * sign-up limit), so it runs in `en-1280` and `ar-375`, each with its own
 * account. The teardown deletes the account — `removeE2eUsers` removes its
 * workspace centres and personal organization first (their membership, room,
 * class and sessions cascade) — and the run asserts nothing of it is left.
 * Everything rule-level is `check:workspaces`.
 *
 * W8b (D-W39), the second test: a premium teacher (premium and a workspace
 * with one class set up directly, staging-guarded) adds a student by the phone
 * of a tagged student account — whose `User.phone` is set by a guarded direct
 * update, since sign-up never writes one — and enrols them; the student sees
 * "Is this you?" (BUG8, note 37: the workspace, the teacher and the name on the
 * record; the questions must be on, `SIGNUP_PHONE_AUTOLINK`, as on staging),
 * presses That's me, and finds the class on their calendar as a "Private
 * class"; the teacher then opens the student's page and reads "Linked", with no
 * button on the list itself. The teardown is
 * `removeE2eUsers(db, tag)` (the workspace, its profiles, invitations and
 * enrolments go with it; an unlinked placeholder carries the tag in its
 * surname), and the run asserts nothing of it is left.
 *
 * W8c (D-W40), the third test: a premium teacher with a linked, enrolled
 * student and a session that started 20 minutes ago (all set up directly,
 * staging-guarded — the hub flow is the second test's) opens the session from
 * the Sessions list, checks the student in (Late, from the clock), records the
 * payment at the read-only price, voids it with a reason (the student reads
 * Not arrived), checks them in again, pays again, ends the session and reads
 * the receipt: collected = the price, centre share 0, teacher share = the
 * price. The student then sees the session on their calendar as Late, with no
 * amount. The same `removeE2eUsers` teardown; the run asserts no payment,
 * roster row, method, change row, session or audit row of it is left.
 * Skipped too close to midnight (the session must have started today).
 *
 * W10 (D-W43), the share-code test. BUG8 (note 37) old -> new: no screen makes
 * a share code any more, so this one is written as it was before, by the lib —
 * and it still works. A premium teacher has an unlinked, enrolled workspace
 * profile with that code; its page offers Revoke code, and the list has no
 * Share code; a tagged self-registered student account
 * (a login, no User.phone) opens the link, the code leaves the address bar,
 * the confirmation names the teacher and the workspace, Confirm opens the
 * calendar with the private class on it, and the code then answers the one
 * invalid message; the teacher reads "Linked", no Revoke code, and never the
 * account's name or email. The same `removeE2eUsers` teardown (the codes go
 * with the workspace); the run asserts nothing of it, codes included, is left.
 *
 * Z8 (D-Z08), the workbooks test (its own comment below): a workspace
 * workbook created on the Workbooks tab, attached to a private session and
 * sold with the check-in's payment, 100 % the teacher's, then on Earnings.
 */

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** What this run left behind, by its own ids — never a whole-table count (the two projects run in parallel). */
async function leftovers(db: PrismaClient, email: string, userIds: string[], centerIds: string[]) {
  const [users, organizations, centers, memberships, classes, sessions, audit] = await Promise.all([
    db.user.count({ where: { email } }),
    db.organization.count({ where: { ownerUserId: { in: userIds } } }),
    db.center.count({ where: { id: { in: centerIds } } }),
    db.membership.count({ where: { OR: [{ userId: { in: userIds } }, { centerId: { in: centerIds } }] } }),
    db.classGroup.count({ where: { centerId: { in: centerIds } } }),
    db.session.count({ where: { centerId: { in: centerIds } } }),
    db.auditLog.count({ where: { OR: [{ actorUserId: { in: userIds } }, { centerId: { in: centerIds } }, { entityId: { in: userIds } }] } }),
  ]);
  return { users, organizations, centers, memberships, classes, sessions, audit };
}

async function lookUp(admin: Page, msg: (key: string, values?: Record<string, string | number>) => string, email: string, last: string) {
  await admin.getByLabel(field(msg("AdminPremium.lookup.label"))).fill(email);
  await admin.getByRole("button", { name: msg("AdminPremium.lookup.submit"), exact: true }).click();
  const match = admin.getByRole("heading", { name: new RegExp(escapeRegExp(last)) });
  await expect(match).toBeVisible();
  return match;
}

test("@write workspaces: premium teacher creates a workspace and a class, sessions, archive and unarchive, read-only on revoke", async ({
  page,
  appLocale,
  msg,
  as,
  e2eTag,
}) => {
  assertSafeToWrite("e2e: workspaces fixtures");
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("e2e workspaces: NEXT_PUBLIC_SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY are not set");
  const supabase = createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } });
  const db = new PrismaClient();
  const person = { email: e2eEmail(e2eTag, "workspace-teacher"), first: "Wor", last: `Teacher ${e2eTag}` };
  const userIds: string[] = [];
  const centerIds: string[] = [];
  let authId: string | null = null;
  const locale: AppLocale = appLocale;

  try {
    const { data, error } = await supabase.auth.admin.createUser({
      email: person.email,
      password: E2E_PASSWORD,
      email_confirm: true,
      user_metadata: { first_name: person.first, last_name: person.last, locale },
    });
    if (error || !data.user) throw error ?? new Error("e2e workspaces: could not create a login");
    authId = data.user.id;
    await signInWith(page, locale, person.email);
    const teacher = await db.user.findUniqueOrThrow({ where: { email: person.email } });
    userIds.push(teacher.id);

    // Not premium: the premium card, no New workspace.
    await page.goto(`/${locale}/teacher/workspaces`);
    await expectHealthy(page, locale);
    await expect(page.getByText(msg("Workspaces.list.premiumTitle"))).toBeVisible();
    await expect(page.getByRole("button", { name: msg("Workspaces.list.new"), exact: true })).toHaveCount(0);

    // The platform admin grants premium (the W6 page).
    const admin = await as("admin");
    await admin.goto(`/${locale}/admin/teachers`);
    const match = await lookUp(admin, msg, person.email, person.last);
    const end = dayFromToday(30);
    await pickDate(admin, locale, msg("AdminPremium.grant.label"), end);
    await admin.getByRole("button", { name: msg("AdminPremium.grant.submit"), exact: true }).click();
    await expect(match).toContainText(msg("Premium.status.active", { date: formatDay(end, locale) }));

    // Create a workspace: its page opens.
    await page.reload();
    await expectHealthy(page, locale);
    // BUG6 (D-BUG6-4) old -> new: premium gives 25 workspaces; 100 are a yearly plan's.
    await expect(page.getByText(msg("Workspaces.list.count", { active: formatNumber(0, locale), max: formatNumber(25, locale) }))).toBeVisible();
    await page.getByRole("button", { name: msg("Workspaces.list.new"), exact: true }).click();
    let dialog = openDialog(page);
    const name = `Physics ${e2eTag}`;
    await dialog.getByLabel(field(msg("Workspaces.create.name"))).fill(name);
    await dialog.getByRole("button", { name: msg("Workspaces.create.submit"), exact: true }).click();
    await page.waitForURL(new RegExp(`/${locale}/teacher/workspaces/[0-9a-f-]{36}$`));
    await expectHealthy(page, locale);
    await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
    const workspaceId = page.url().split("/").pop()!;
    centerIds.push(workspaceId);

    // A class with one weekly row (Saturday, the default), over three weeks.
    await page.getByRole("button", { name: msg("Workspaces.classes.new"), exact: true }).click();
    dialog = openDialog(page);
    await pickDate(dialog, locale, msg("Classes.period.startDate"), dayFromToday(1));
    await pickDate(dialog, locale, msg("Classes.period.endDate"), dayFromToday(22));
    // AA4: a workspace class names its education system too.
    await choose(dialog, msg("CatalogPicker.educationSystem"), SYSTEM_NAME.egyptian);
    const start = dialog.getByLabel(field(msg("Classes.schedule.start"))).first();
    await start.fill("18:00");
    await start.press("Tab");
    const finish = dialog.getByLabel(field(msg("Classes.schedule.end"))).first();
    await finish.fill("19:00");
    await finish.press("Tab");
    // FINAL: a workspace class has no cut, so its price keeps the plain label (BUG4 renamed the one beside a cut).
    await dialog.getByLabel(field(msg("Classes.fields.price"))).fill("100");
    await submitConfirmingConflicts(dialog, locale, msg("Workspaces.classes.create"));
    await expect(dialog).toBeHidden();
    await expect(page.locator(`a[href*="/teacher/workspaces/${workspaceId}/classes/"]`).first()).toBeVisible();

    // Its generated sessions; reschedule one and cancel another.
    await page.getByRole("link", { name: msg("Workspaces.tabs.sessions"), exact: true }).click();
    await page.waitForURL(new RegExp(`/${locale}/teacher/workspaces/${workspaceId}/sessions$`));
    await expectHealthy(page, locale);
    // Session cards are the list items carrying the session verbs (the tab pills are list items too).
    const rescheduleName = msg("Workspaces.sessions.reschedule");
    const cards = page.getByRole("listitem").filter({ has: page.getByRole("button", { name: rescheduleName, exact: true }) });
    await expect(cards.first()).toBeVisible();
    expect(await cards.count(), "the weekly row generated sessions").toBeGreaterThanOrEqual(3);
    await cards.first().getByRole("button", { name: msg("Workspaces.sessions.reschedule"), exact: true }).click();
    dialog = openDialog(page);
    const newStart = dialog.getByLabel(field(msg("Workspaces.sessions.start"))).first();
    await newStart.fill("10:00");
    await newStart.press("Tab");
    const newEnd = dialog.getByLabel(field(msg("Workspaces.sessions.end"))).first();
    await newEnd.fill("11:00");
    await newEnd.press("Tab");
    await submitConfirmingConflicts(dialog, locale, msg("Workspaces.sessions.reschedule"));
    await expect(page.getByText(msg("Workspaces.sessions.rescheduled"), { exact: true }), "the teacher is told it moved").toBeVisible();
    await expect(dialog).toBeHidden();
    // The replacement says where it came from (U2); the moved original is not listed.
    const movedPrefix = msg("Sessions.movedFrom", { date: "@@", time: "@@" }).split("@@")[0].trim();
    await expect(page.getByText(new RegExp(`^${escapeRegExp(movedPrefix)}`)).first()).toBeVisible();
    const toCancel = cards.nth(1);
    await toCancel.getByRole("button", { name: msg("Workspaces.sessions.cancelSession"), exact: true }).click();
    await openDialog(page).getByRole("button", { name: msg("Workspaces.sessions.cancelSession"), exact: true }).click();
    // FINAL: the dialog closes as it is sent, so the answer is what says it is saved — and its row is gone by then.
    await expect(page.getByText(msg("Workspaces.sessions.cancelled"), { exact: true }), "the teacher is told it is cancelled").toBeVisible();
    // BUG8 (note 36) old -> new: Next and Last only — a session cancelled for a later day is found by its date.
    await expect(openDialog(page)).toBeHidden();
    await page.goto(`/${locale}/teacher/workspaces/${workspaceId}/sessions?range=next30`);
    await expect(page.getByText(msg("Sessions.status.CANCELLED"), { exact: true }).first()).toBeVisible();

    // Archive (confirmed): read-only, the banner; then unarchive.
    await page.getByRole("link", { name: msg("Workspaces.tabs.settings"), exact: true }).click();
    await page.waitForURL(new RegExp(`/${locale}/teacher/workspaces/${workspaceId}/settings$`));
    await page.getByRole("button", { name: msg("Workspaces.settings.archive"), exact: true }).click();
    await openDialog(page).getByRole("button", { name: msg("Workspaces.settings.archiveConfirm"), exact: true }).click();
    await expect(page.getByText(msg("Workspaces.workspace.archivedBanner"))).toBeVisible();
    await page.getByRole("button", { name: msg("Workspaces.settings.unarchive"), exact: true }).click();
    await openDialog(page).getByRole("button", { name: msg("Workspaces.settings.unarchiveConfirm"), exact: true }).click();
    await expect(page.getByText(msg("Workspaces.workspace.archivedBanner"))).toHaveCount(0);

    // The admin revokes premium: the workspace reads read-only, with no write control.
    await admin.goto(`/${locale}/admin/teachers`);
    const revoked = await lookUp(admin, msg, person.email, person.last);
    await admin.getByRole("button", { name: msg("AdminPremium.revoke.trigger"), exact: true }).click();
    await openDialog(admin).getByRole("button", { name: msg("AdminPremium.revoke.confirm"), exact: true }).click();
    // The revoke has landed before the teacher's next request.
    await expect(revoked).toContainText(msg("Premium.status.none"));
    await page.goto(`/${locale}/teacher/workspaces/${workspaceId}`);
    await expectHealthy(page, locale);
    await expect(page.getByText(msg("Workspaces.workspace.lapsedBanner"))).toBeVisible();
    await expect(page.getByRole("button", { name: msg("Workspaces.classes.new"), exact: true })).toHaveCount(0);
    await page.goto(`/${locale}/teacher/workspaces/${workspaceId}/sessions?range=next30`);
    await expect(page.getByRole("button", { name: msg("Workspaces.sessions.reschedule"), exact: true })).toHaveCount(0);
    await expect(page.getByText(msg("Sessions.status.CANCELLED"), { exact: true }).first(), "reads continue while lapsed").toBeVisible();
  } finally {
    const users = await db.user.findMany({ where: { email: person.email }, select: { id: true } });
    const ids = users.map((user) => user.id);
    if (ids.length > 0) {
      await deleteAuditRows(db, { actorUserId: { in: ids } });
      await deleteAuditRows(db, { action: { startsWith: "platform.premium." }, entityType: "User", entityId: { in: ids } });
    }
    await removeE2eUsers(db, e2eTag);
    if (authId && users.length === 0) await supabase.auth.admin.deleteUser(authId);
  }

  expect(await leftovers(db, person.email, userIds, centerIds), "the teardown leaves nothing of this run behind").toEqual({
    users: 0,
    organizations: 0,
    centers: 0,
    memberships: 0,
    classes: 0,
    sessions: 0,
    audit: 0,
  });
  await db.$disconnect();
});

/** What the W8b run left behind, by its own ids and tag — never a whole-table count. */
async function studentLeftovers(db: PrismaClient, tag: string, emails: string[], userIds: string[], centerIds: string[]) {
  const [users, organizations, centers, profiles, invitations, enrollments, notifications, audit] = await Promise.all([
    db.user.count({ where: { OR: [{ email: { in: emails } }, { lastName: { contains: ` ${tag}` } }] } }),
    db.organization.count({ where: { ownerUserId: { in: userIds } } }),
    db.center.count({ where: { id: { in: centerIds } } }),
    db.studentProfile.count({ where: { OR: [{ centerId: { in: centerIds } }, { userId: { in: userIds } }] } }),
    db.workspaceInvitation.count({ where: { OR: [{ centerId: { in: centerIds } }, { targetUserId: { in: userIds } }] } }),
    db.enrollment.count({ where: { centerId: { in: centerIds } } }),
    db.notification.count({ where: { userId: { in: userIds } } }),
    db.auditLog.count({ where: { OR: [{ actorUserId: { in: userIds } }, { centerId: { in: centerIds } }] } }),
  ]);
  return { users, organizations, centers, profiles, invitations, enrollments, notifications, audit };
}

test("@write workspace students: add by phone, enrol, the student presses That's me and sees the private class; the teacher reads Linked", async ({
  page,
  browser,
  appLocale,
  msg,
  e2eTag,
}, testInfo) => {
  assertSafeToWrite("e2e: workspace students fixtures");
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("e2e workspace students: NEXT_PUBLIC_SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY are not set");
  const supabase = createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } });
  const db = new PrismaClient();
  const locale: AppLocale = appLocale;
  const teacher = { email: e2eEmail(e2eTag, "ws-teacher"), first: "Wst", last: `Teacher ${e2eTag}` };
  const pupil = { email: e2eEmail(e2eTag, "ws-student"), first: "Wss", last: `Student ${e2eTag}` };
  // The name the teacher types: the profile's own local record (it carries the tag for the teardown).
  // Z12 (D-Z12): typed in English (letters only — `nameTag`) and in Arabic; each page shows its own.
  const typed = { first: "Typed", last: `Pupil ${nameTag(e2eTag)}`, firstAr: "مكتوب", lastAr: `تلميذ ${arabicTag(e2eTag)}` };
  const typedShown = appLocale === "ar" ? `${typed.firstAr} ${typed.lastAr}` : `${typed.first} ${typed.last}`;
  const national = `011${String(Math.floor(Math.random() * 100_000_000)).padStart(8, "0")}`;
  const userIds: string[] = [];
  const centerIds: string[] = [];
  const authIds: string[] = [];
  const studentContext = await browser.newContext({ ...testInfo.project.use });

  try {
    for (const person of [teacher, pupil]) {
      const { data, error } = await supabase.auth.admin.createUser({
        email: person.email,
        password: E2E_PASSWORD,
        email_confirm: true,
        user_metadata: { first_name: person.first, last_name: person.last, locale },
      });
      if (error || !data.user) throw error ?? new Error("e2e workspace students: could not create a login");
      authIds.push(data.user.id);
    }
    const studentPage = await studentContext.newPage();
    // Each sign-in makes the app's own User (syncUserFromAuth: authId set, no phone).
    await signInWith(studentPage, locale, pupil.email);
    await signInWith(page, locale, teacher.email);
    const teacherRow = await db.user.findUniqueOrThrow({ where: { email: teacher.email } });
    const pupilRow = await db.user.findUniqueOrThrow({ where: { email: pupil.email } });
    userIds.push(teacherRow.id, pupilRow.id);

    // Staging-guarded setup: premium, the student's User.phone (confirmed: GO2, only such a phone is asked about while phone codes are on), one workspace with one class.
    await db.user.update({ where: { id: teacherRow.id }, data: { premiumUntil: new Date(Date.now() + 30 * 86_400_000) } });
    await db.user.update({ where: { id: pupilRow.id }, data: { phone: `+20${national.slice(1)}`, phoneConfirmedAt: new Date() } });
    const workspaceName = `Biology ${e2eTag}`;
    const created = await createWorkspace(db, teacherRow.id, { name: workspaceName });
    if (!created.ok) throw new Error(`e2e workspace students: ${created.error}`);
    const workspaceId = created.workspaceId;
    centerIds.push(workspaceId);
    const today = todayInTimezone("Africa/Cairo");
    const tomorrow = addDays(today, 1);
    const klass = await createWorkspaceClass(
      db,
      teacherRow.id,
      workspaceId,
      {
        educationSystemId: null,
        gradeId: null,
        subjectId: null,
        price: 10_000,
        lateThresholdMinutes: 10,
        startDate: today,
        endDate: addDays(today, 21),
        slots: [{ dayOfWeek: tomorrow.getUTCDay(), startTime: "17:00", endTime: "18:00" }],
      },
      { confirmConflicts: true, locale },
    );
    if (!klass.ok) throw new Error(`e2e workspace students: ${klass.error}`);
    const classId = klass.classGroupId;
    const firstSession = await db.session.findFirstOrThrow({
      where: { classGroupId: classId, date: { gt: today } },
      orderBy: [{ date: "asc" }, { startTime: "asc" }],
    });

    // The teacher adds the student by phone: one answer, "Not linked".
    await page.goto(`/${locale}/teacher/workspaces/${workspaceId}/students`);
    await expectHealthy(page, locale);
    await page.getByRole("button", { name: msg("WorkspaceStudents.add.button"), exact: true }).first().click();
    const dialog = openDialog(page);
    await fillNamePair(dialog, typed);
    await dialog.getByLabel(field(msg("People.fields.phone"))).fill(national);
    await dialog.getByRole("button", { name: msg("WorkspaceStudents.add.submit"), exact: true }).click();
    await expect(dialog).toBeHidden();
    const card = page.getByRole("listitem").filter({ hasText: eitherName(typed.last, typed.lastAr) });
    await expect(card).toBeVisible();
    await expect(card.getByText(msg("WorkspaceStudents.row.notLinked"), { exact: true })).toBeVisible();
    // BUG8 (note 37): a row is a link to the student's page and has no button; nobody was invited.
    await expect(card.getByRole("button")).toHaveCount(0);
    expect(await db.workspaceInvitation.count({ where: { centerId: workspaceId } }), "an add writes no invitation").toBe(0);

    // …and enrols them in the class.
    await page.goto(`/${locale}/teacher/workspaces/${workspaceId}/classes/${classId}`);
    await expectHealthy(page, locale);
    await choose(page, msg("WorkspaceStudents.roster.student"), typedShown);
    await page.getByRole("button", { name: msg("WorkspaceStudents.roster.enrol"), exact: true }).click();
    await expect(page.getByRole("listitem").filter({ hasText: eitherName(typed.last, typed.lastAr) })).toBeVisible();

    // The student is asked "Is this you?": the workspace, the teacher and the name on the record — and presses That's me.
    await studentPage.goto(`/${locale}/your-centers`);
    await expectHealthy(studentPage, locale);
    const teacherName = `${teacher.first} ${teacher.last}`;
    const question = studentPage.getByRole("article").filter({ hasText: workspaceName });
    await expect(question.getByText(msg("PhoneRecords.privateWith", { teacher: teacherName }))).toBeVisible();
    await expect(question.getByText(typedShown)).toBeVisible();
    await expect(question.getByText(national.slice(-4))).toHaveCount(0);
    await question.getByRole("button", { name: msg("PhoneRecords.yes"), exact: true }).click();
    await expect
      .poll(async () => db.studentProfile.count({ where: { centerId: workspaceId, userId: pupilRow.id } }), { message: "That's me links the record" })
      .toBe(1);

    // The class is on their calendar, as a private class of that workspace.
    const day = firstSession.date.toISOString().slice(0, 10);
    await studentPage.goto(`/${locale}/student/calendar?month=${day.slice(0, 7)}&day=${day}`);
    await expectHealthy(studentPage, locale);
    await expect(studentPage.getByText(msg("WorkspaceStudents.student.privateClass"), { exact: true }).first()).toBeVisible();
    await expect(studentPage.getByText(workspaceName, { exact: true }).first()).toBeVisible();
    await expect(studentPage.getByText(teacherName, { exact: true }).first()).toBeVisible();

    // The teacher now reads "Linked" — and still the typed record, never the account's own name.
    await page.goto(`/${locale}/teacher/workspaces/${workspaceId}/students`);
    await expectHealthy(page, locale);
    const linkedCard = page.getByRole("listitem").filter({ hasText: eitherName(typed.last, typed.lastAr) });
    await expect(linkedCard.getByText(msg("WorkspaceStudents.row.linked"), { exact: true })).toBeVisible();
    await expect(page.getByText(pupil.last)).toHaveCount(0);
    // BUG8 (note 37): the row opens the student's page: Edit, More with Parent code, and the class.
    await linkedCard.getByRole("link").click();
    await page.waitForURL(new RegExp(`/${locale}/teacher/workspaces/${workspaceId}/students/[0-9a-f-]{36}$`));
    await expectHealthy(page, locale);
    await expect(page.getByRole("heading", { level: 2, name: typedShown })).toBeVisible();
    await expect(page.getByRole("button", { name: msg("WorkspaceStudents.edit.button"), exact: true })).toBeVisible();
    await page.getByRole("button", { name: msg("WorkspaceStudents.more.button"), exact: true }).click();
    await expect(page.getByRole("button", { name: msg("WorkspaceStudents.more.parentCode"), exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: msg("WorkspaceStudents.shareCode.revoke"), exact: true })).toHaveCount(0);
    await expect(page.getByText(pupil.last)).toHaveCount(0);
  } finally {
    await studentContext.close();
    await removeE2eUsers(db, e2eTag);
    for (const authId of authIds) {
      if ((await db.user.count({ where: { authId } })) === 0) await supabase.auth.admin.deleteUser(authId).catch(() => undefined);
    }
  }

  expect(
    await studentLeftovers(db, e2eTag, [teacher.email, pupil.email], userIds, centerIds),
    "the teardown leaves nothing of this run behind",
  ).toEqual({ users: 0, organizations: 0, centers: 0, profiles: 0, invitations: 0, enrollments: 0, notifications: 0, audit: 0 });
  await db.$disconnect();
});

/** What the W10 run left behind, by its own ids — never a whole-table count. */
async function shareCodeLeftovers(db: PrismaClient, tag: string, emails: string[], userIds: string[], centerIds: string[]) {
  const [base, codes] = await Promise.all([
    studentLeftovers(db, tag, emails, userIds, centerIds),
    db.workspaceShareCode.count({ where: { OR: [{ centerId: { in: centerIds } }, { createdByUserId: { in: userIds } }, { usedByUserId: { in: userIds } }] } }),
  ]);
  return { ...base, codes };
}

/**
 * The redemption limiter counts per account and per client IP. The local dev
 * server sees every e2e request from one address, so a journey run a few times
 * an hour would refuse itself: the workspace-join buckets are cleared before
 * and after (staging or local only — `assertSafeToWrite`).
 */
async function resetWorkspaceJoinLimits(db: PrismaClient) {
  await db.rateLimitBucket.deleteMany({
    where: { OR: [{ key: { startsWith: "workspaceJoinPerIp:" } }, { key: { startsWith: "workspaceJoinPerUser:" } }] },
  });
}

test("@write workspace share code: the teacher shares a code for an unlinked student; a self-registered account opens the link, confirms and sees the private class; the teacher reads Linked", async ({
  page,
  browser,
  appLocale,
  msg,
  e2eTag,
}, testInfo) => {
  assertSafeToWrite("e2e: workspace share code fixtures");
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("e2e workspace share code: NEXT_PUBLIC_SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY are not set");
  const supabase = createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } });
  const db = new PrismaClient();
  const locale: AppLocale = appLocale;
  const teacher = { email: e2eEmail(e2eTag, "wsc-teacher"), first: "Wsct", last: `Teacher ${e2eTag}` };
  // A self-registered student: a login and an app User, and no User.phone (sign-up never writes one).
  const pupil = { email: e2eEmail(e2eTag, "wsc-student"), first: "Wscs", last: `Student ${e2eTag}` };
  const typed = { firstName: "Coded", lastName: `Pupil ${e2eTag}` };
  const userIds: string[] = [];
  const centerIds: string[] = [];
  const authIds: string[] = [];
  const studentContext = await browser.newContext({ ...testInfo.project.use });
  await resetWorkspaceJoinLimits(db);

  try {
    for (const person of [teacher, pupil]) {
      const { data, error } = await supabase.auth.admin.createUser({
        email: person.email,
        password: E2E_PASSWORD,
        email_confirm: true,
        user_metadata: { first_name: person.first, last_name: person.last, locale },
      });
      if (error || !data.user) throw error ?? new Error("e2e workspace share code: could not create a login");
      authIds.push(data.user.id);
    }
    const studentPage = await studentContext.newPage();
    await signInWith(studentPage, locale, pupil.email);
    await signInWith(page, locale, teacher.email);
    const teacherRow = await db.user.findUniqueOrThrow({ where: { email: teacher.email } });
    const pupilRow = await db.user.findUniqueOrThrow({ where: { email: pupil.email } });
    userIds.push(teacherRow.id, pupilRow.id);
    expect(pupilRow.phone, "a self-registered account has no User.phone, so no phone invitation can reach it").toBeNull();

    // Staging-guarded setup: premium, one workspace with one class, one unlinked enrolled profile.
    await db.user.update({ where: { id: teacherRow.id }, data: { premiumUntil: new Date(Date.now() + 30 * 86_400_000) } });
    const workspaceName = `Chemistry ${e2eTag}`;
    const created = await createWorkspace(db, teacherRow.id, { name: workspaceName });
    if (!created.ok) throw new Error(`e2e workspace share code: ${created.error}`);
    const workspaceId = created.workspaceId;
    centerIds.push(workspaceId);
    const today = todayInTimezone("Africa/Cairo");
    const tomorrow = addDays(today, 1);
    const klass = await createWorkspaceClass(
      db,
      teacherRow.id,
      workspaceId,
      {
        educationSystemId: null,
        gradeId: null,
        subjectId: null,
        price: 10_000,
        lateThresholdMinutes: 10,
        startDate: today,
        endDate: addDays(today, 21),
        slots: [{ dayOfWeek: tomorrow.getUTCDay(), startTime: "17:00", endTime: "18:00" }],
      },
      { confirmConflicts: true, locale },
    );
    if (!klass.ok) throw new Error(`e2e workspace share code: ${klass.error}`);
    const classId = klass.classGroupId;
    const added = await addWorkspaceStudent(db, teacherRow.id, workspaceId, {
      ...typed,
      phone: `+2011${String(Math.floor(Math.random() * 100_000_000)).padStart(8, "0")}`,
      gradeId: null,
    });
    if (!added.ok) throw new Error(`e2e workspace share code: ${added.error}`);
    const enrolled = await enrolWorkspaceStudent(db, teacherRow.id, workspaceId, classId, added.studentProfileId);
    if (!enrolled.ok) throw new Error(`e2e workspace share code: ${enrolled.error}`);
    const firstSession = await db.session.findFirstOrThrow({
      where: { classGroupId: classId, date: { gt: today } },
      orderBy: [{ date: "asc" }, { startTime: "asc" }],
    });

    // BUG8 (note 37) old -> new: the code is one handed over before; no screen makes one, and the page can only revoke it.
    const sent = await createWorkspaceShareCode(db, teacherRow.id, workspaceId, added.studentProfileId);
    if (!sent.ok) throw new Error(`e2e workspace share code: ${sent.error}`);
    const code: string = sent.code;
    const stored = await db.workspaceShareCode.findFirstOrThrow({ where: { studentProfileId: added.studentProfileId } });
    expect(JSON.stringify(stored).includes(code.replace(/-/g, "")), "only the sha256 is stored").toBe(false);
    await page.goto(`/${locale}/teacher/workspaces/${workspaceId}/students`);
    await expectHealthy(page, locale);
    const card = page.getByRole("listitem").filter({ hasText: typed.lastName });
    await expect(card.getByText(msg("WorkspaceStudents.row.notLinked"), { exact: true })).toBeVisible();
    await expect(card.getByRole("button")).toHaveCount(0);
    await card.getByRole("link").click();
    await page.waitForURL(new RegExp(`/students/${added.studentProfileId}$`));
    await expectHealthy(page, locale);
    await page.getByRole("button", { name: msg("WorkspaceStudents.more.button"), exact: true }).click();
    await expect(page.getByRole("button", { name: msg("WorkspaceStudents.shareCode.revoke"), exact: true })).toBeVisible();
    await expect(page.getByText(code), "never retrievable later").toHaveCount(0);

    // The student opens the shared link: the code leaves the address bar, the confirmation names the teacher and the workspace.
    await studentPage.goto(`/${locale}/workspace-join#${code.replace(/-/g, "")}`);
    await expectHealthy(studentPage, locale);
    await expect(studentPage.getByLabel(field(msg("WorkspaceJoin.codeLabel")))).toHaveValue(code.replace(/-/g, ""));
    await expect.poll(() => new URL(studentPage.url()).hash, { message: "the code is cleared from the address bar" }).toBe("");
    await studentPage.getByRole("button", { name: msg("WorkspaceJoin.continue"), exact: true }).click();
    const teacherName = `${teacher.first} ${teacher.last}`;
    await expect(studentPage.getByRole("heading", { name: msg("WorkspaceJoin.confirmTitle", { teacher: teacherName, workspace: workspaceName }) })).toBeVisible();
    expect(
      (await db.studentProfile.findUniqueOrThrow({ where: { id: added.studentProfileId } })).userId,
      "nothing links before Confirm",
    ).not.toBe(pupilRow.id);
    await studentPage.getByRole("button", { name: msg("WorkspaceJoin.confirm"), exact: true }).click();
    await studentPage.waitForURL(new RegExp(`/${locale}/student/calendar`));

    // The class is on their calendar, as a private class of that workspace.
    const day = firstSession.date.toISOString().slice(0, 10);
    await studentPage.goto(`/${locale}/student/calendar?month=${day.slice(0, 7)}&day=${day}`);
    await expectHealthy(studentPage, locale);
    await expect(studentPage.getByText(msg("WorkspaceStudents.student.privateClass"), { exact: true }).first()).toBeVisible();
    await expect(studentPage.getByText(workspaceName, { exact: true }).first()).toBeVisible();

    // The code works once. (Wait for the fragment's prefill, as above: it lands after hydration.)
    await studentPage.goto(`/${locale}/workspace-join#${code.replace(/-/g, "")}`);
    await expect(studentPage.getByLabel(field(msg("WorkspaceJoin.codeLabel")))).toHaveValue(code.replace(/-/g, ""));
    await studentPage.getByRole("button", { name: msg("WorkspaceJoin.continue"), exact: true }).click();
    await expect(studentPage.getByText(msg("WorkspaceJoin.errors.invalidCode")).first()).toBeVisible();

    // The teacher reads "Linked" — still the typed record, never the account's own name — and nothing left to revoke.
    await page.goto(`/${locale}/teacher/workspaces/${workspaceId}/students`);
    await expectHealthy(page, locale);
    const linkedCard = page.getByRole("listitem").filter({ hasText: typed.lastName });
    await expect(linkedCard.getByText(msg("WorkspaceStudents.row.linked"), { exact: true })).toBeVisible();
    await expect(page.getByText(pupil.last)).toHaveCount(0);
    await expect(page.getByText(pupil.email)).toHaveCount(0);
    await linkedCard.getByRole("link").click();
    await page.waitForURL(new RegExp(`/students/${added.studentProfileId}$`));
    await page.getByRole("button", { name: msg("WorkspaceStudents.more.button"), exact: true }).click();
    await expect(page.getByRole("button", { name: msg("WorkspaceStudents.shareCode.revoke"), exact: true })).toHaveCount(0);
    await expect(page.getByText(pupil.last)).toHaveCount(0);
    await expect(page.getByText(pupil.email)).toHaveCount(0);
  } finally {
    await studentContext.close();
    await removeE2eUsers(db, e2eTag);
    for (const authId of authIds) {
      if ((await db.user.count({ where: { authId } })) === 0) await supabase.auth.admin.deleteUser(authId).catch(() => undefined);
    }
    await resetWorkspaceJoinLimits(db);
  }

  expect(
    await shareCodeLeftovers(db, e2eTag, [teacher.email, pupil.email], userIds, centerIds),
    "the teardown leaves nothing of this run behind",
  ).toEqual({ users: 0, organizations: 0, centers: 0, profiles: 0, invitations: 0, enrollments: 0, notifications: 0, audit: 0, codes: 0 });
  await db.$disconnect();
});

/** What the W8c run left behind, by its own ids — never a whole-table count. */
async function moneyLeftovers(db: PrismaClient, tag: string, emails: string[], userIds: string[], centerIds: string[]) {
  const [users, centers, sessions, attendees, payments, methods, changes, audit] = await Promise.all([
    db.user.count({ where: { OR: [{ email: { in: emails } }, { lastName: { contains: ` ${tag}` } }] } }),
    db.center.count({ where: { id: { in: centerIds } } }),
    db.session.count({ where: { centerId: { in: centerIds } } }),
    db.sessionAttendee.count({ where: { centerId: { in: centerIds } } }),
    db.payment.count({ where: { centerId: { in: centerIds } } }),
    db.centerPaymentMethod.count({ where: { centerId: { in: centerIds } } }),
    db.sessionAttendanceChange.count({ where: { centerId: { in: centerIds } } }),
    db.auditLog.count({ where: { OR: [{ actorUserId: { in: userIds } }, { centerId: { in: centerIds } }] } }),
  ]);
  return { users, centers, sessions, attendees, payments, methods, changes, audit };
}

const hhmm = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;

test("@write workspace money: check in, record a payment, void it, check in again, pay, end the session and read the receipt; the student sees Late, no money", async ({
  page,
  browser,
  appLocale,
  msg,
  e2eTag,
}, testInfo) => {
  assertSafeToWrite("e2e: workspace money fixtures");
  const clock = zonedClock(new Date(), "Africa/Cairo");
  test.skip(clock.minutes < 40 || clock.minutes > 22 * 60 + 30, "needs a session that started today and is not over (Cairo time)");
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("e2e workspace money: NEXT_PUBLIC_SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY are not set");
  const supabase = createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } });
  const db = new PrismaClient();
  const locale: AppLocale = appLocale;
  const teacher = { email: e2eEmail(e2eTag, "wsm-teacher"), first: "Wmt", last: `Teacher ${e2eTag}` };
  const pupil = { email: e2eEmail(e2eTag, "wsm-student"), first: "Wms", last: `Student ${e2eTag}` };
  const typed = { firstName: "Typed", lastName: `Payer ${e2eTag}` };
  const phone = `+2011${String(Math.floor(Math.random() * 100_000_000)).padStart(8, "0")}`;
  const userIds: string[] = [];
  const centerIds: string[] = [];
  const authIds: string[] = [];
  const studentContext = await browser.newContext({ ...testInfo.project.use });
  const price = 12_000;

  try {
    for (const person of [teacher, pupil]) {
      const { data, error } = await supabase.auth.admin.createUser({
        email: person.email,
        password: E2E_PASSWORD,
        email_confirm: true,
        user_metadata: { first_name: person.first, last_name: person.last, locale },
      });
      if (error || !data.user) throw error ?? new Error("e2e workspace money: could not create a login");
      authIds.push(data.user.id);
    }
    const studentPage = await studentContext.newPage();
    await signInWith(studentPage, locale, pupil.email);
    await signInWith(page, locale, teacher.email);
    const teacherRow = await db.user.findUniqueOrThrow({ where: { email: teacher.email } });
    const pupilRow = await db.user.findUniqueOrThrow({ where: { email: pupil.email } });
    userIds.push(teacherRow.id, pupilRow.id);

    // Staging-guarded setup: premium, a workspace, a class, the linked enrolled student, a session 20 minutes in.
    await db.user.update({ where: { id: teacherRow.id }, data: { premiumUntil: new Date(Date.now() + 30 * 86_400_000) } });
    await db.user.update({ where: { id: pupilRow.id }, data: { phone, phoneConfirmedAt: new Date() } });
    const workspaceName = `Chemistry ${e2eTag}`;
    const created = await createWorkspace(db, teacherRow.id, { name: workspaceName });
    if (!created.ok) throw new Error(`e2e workspace money: ${created.error}`);
    const workspaceId = created.workspaceId;
    centerIds.push(workspaceId);
    const today = todayInTimezone("Africa/Cairo");
    const klass = await createWorkspaceClass(
      db,
      teacherRow.id,
      workspaceId,
      {
        educationSystemId: null,
        gradeId: null,
        subjectId: null,
        price,
        lateThresholdMinutes: 10,
        startDate: today,
        endDate: addDays(today, 21),
        slots: [{ dayOfWeek: addDays(today, 1).getUTCDay(), startTime: "17:00", endTime: "18:00" }],
      },
      { confirmConflicts: true, locale },
    );
    if (!klass.ok) throw new Error(`e2e workspace money: ${klass.error}`);
    const added = await addWorkspaceStudent(db, teacherRow.id, workspaceId, { ...typed, phone, gradeId: null });
    if (!added.ok) throw new Error(`e2e workspace money: ${added.error}`);
    // BUG8 (note 37): an add invites nobody; this link is made as before, by an invitation.
    await inviteWorkspaceStudentAgain(db, teacherRow.id, workspaceId, added.studentProfileId, new Date(Date.now() + 25 * 3_600_000)); // it waits a day after the add
    const invitation = await db.workspaceInvitation.findFirstOrThrow({ where: { centerId: workspaceId, targetUserId: pupilRow.id, status: "PENDING" } });
    const accepted = await acceptWorkspaceInvitation(db, pupilRow.id, invitation.id);
    if (!accepted.ok) throw new Error(`e2e workspace money: ${accepted.error}`);
    await enrolWorkspaceStudent(db, teacherRow.id, workspaceId, klass.classGroupId, added.studentProfileId);
    // Z4 (CP-B): expected only while enrolled — the enrolment is made now, for a
    // session that started 20 minutes ago, so it is backdated an hour.
    await db.enrollment.updateMany({ where: { centerId: workspaceId, studentProfileId: added.studentProfileId }, data: { activeSince: new Date(Date.now() - 60 * 60_000) } });
    const start = Math.floor((clock.minutes - 20) / 5) * 5;
    const session = await createWorkspaceSession(
      db,
      teacherRow.id,
      workspaceId,
      { kind: "extra", classGroupId: klass.classGroupId, date: today, startTime: hhmm(start), endTime: hhmm(Math.min(start + 120, 23 * 60 + 55)) },
      { confirmConflicts: true, locale },
    );
    if (!session.ok) throw new Error(`e2e workspace money: ${"error" in session ? session.error : "session"}`);
    const sessionId = session.sessionId;

    // The session page, from the Sessions list.
    await page.goto(`/${locale}/teacher/workspaces/${workspaceId}/sessions`);
    await expectHealthy(page, locale);
    await page.locator(`a[href$="/teacher/workspaces/${workspaceId}/sessions/${sessionId}"]`).first().click();
    await page.waitForURL(new RegExp(`/${locale}/teacher/workspaces/${workspaceId}/sessions/${sessionId}$`));
    await expectHealthy(page, locale);
    const row = page.getByRole("listitem").filter({ hasText: typed.lastName });
    await expect(row.getByText(msg("WorkspaceSession.notCheckedIn"), { exact: true })).toBeVisible();

    // Check in: Late (20 minutes in, a 10-minute threshold). The amount is read-only.
    await row.getByRole("button", { name: msg("Sessions.roster.checkIn"), exact: true }).click();
    await expect(row.getByText(msg("Sessions.attendance.LATE"), { exact: true }).first()).toBeVisible();
    await expect(row.getByText(msg("WorkspaceSession.amount", { amount: formatMoney(price, locale) }))).toBeVisible();
    await expect(row.getByRole("textbox")).toHaveCount(0);
    await row.getByRole("button", { name: msg("Sessions.roster.recordPayment"), exact: true }).click();
    const paidText = msg("Sessions.roster.paid", { amount: formatMoney(price, locale), method: "Cash" });
    await expect(row.getByText(paidText)).toBeVisible();

    // Void it, with a reason: the student goes back to Not arrived.
    await row.getByRole("button", { name: msg("Sessions.roster.void"), exact: true }).click();
    await row.getByLabel(msg("Sessions.roster.voidReasonPlaceholder")).fill("Recorded twice");
    await row.getByRole("button", { name: msg("Sessions.roster.confirmVoid"), exact: true }).click();
    await expect(row.getByText(msg("Sessions.attendance.NOT_ARRIVED"), { exact: true })).toBeVisible();

    // Check in again and pay again — a new payment at the same frozen price.
    await row.getByRole("button", { name: msg("Sessions.roster.checkIn"), exact: true }).click();
    await expect(row.getByText(msg("Sessions.attendance.LATE"), { exact: true }).first()).toBeVisible();
    await row.getByRole("button", { name: msg("Sessions.roster.recordPayment"), exact: true }).click();
    await expect(row.getByText(paidText)).toBeVisible();

    // End the session: closed, and the receipt reads collected = teacher share = the price, centre share 0.
    await page.getByRole("button", { name: msg("Sessions.endSession.button"), exact: true }).click();
    await openDialog(page).getByRole("button", { name: msg("Sessions.endSession.confirm"), exact: true }).click();
    await expect(page.getByText(msg("Sessions.closure.locked"))).toBeVisible();
    // Z5 (D-Z05 item 3, layout only): the figures are in the receipt's summary block.
    const receipt = page.locator("[data-receipt-summary]").first();
    const line = (label: string) => receipt.locator("div").filter({ hasText: label }).first();
    await expect(line(msg("Sessions.receipt.collected"))).toContainText(formatMoney(price, locale));
    await expect(line(msg("Sessions.receipt.teacherShare"))).toContainText(formatMoney(price, locale));
    await expect(line(msg("Sessions.receipt.centerShare"))).toContainText(formatMoney(0, locale));
    await expect(page.getByRole("button", { name: msg("Sessions.roster.checkIn"), exact: true })).toHaveCount(0);
    const payments = await db.payment.findMany({ where: { centerId: workspaceId }, orderBy: [{ recordedAt: "asc" }, { id: "asc" }] });
    expect(
      payments.map((payment) => [payment.amount, payment.centerShareSnapshot, payment.teacherShareSnapshot, payment.voided]),
      "two payments, the first voided, both 100% the teacher's",
    ).toEqual([
      [price, 0, price, true],
      [price, 0, price, false],
    ]);

    // The student sees the session on their calendar as Late — and no amount.
    const day = dateKey(today);
    await studentPage.goto(`/${locale}/student/calendar?month=${day.slice(0, 7)}&day=${day}`);
    await expectHealthy(studentPage, locale);
    const entry = studentPage.getByRole("listitem").filter({ hasText: workspaceName }).first();
    await expect(entry).toBeVisible();
    await expect(entry.getByText(msg("Calendar.tone.late"), { exact: true })).toBeVisible();
    await expect(entry.getByText(msg("WorkspaceStudents.student.privateClass"), { exact: true })).toBeVisible();
    await expect(studentPage.getByText(formatMoney(price, locale))).toHaveCount(0);
  } finally {
    await studentContext.close();
    await removeE2eUsers(db, e2eTag);
    for (const authId of authIds) {
      if ((await db.user.count({ where: { authId } })) === 0) await supabase.auth.admin.deleteUser(authId).catch(() => undefined);
    }
  }

  expect(
    await moneyLeftovers(db, e2eTag, [teacher.email, pupil.email], userIds, centerIds),
    "the teardown leaves nothing of this run behind",
  ).toEqual({ users: 0, centers: 0, sessions: 0, attendees: 0, payments: 0, methods: 0, changes: 0, audit: 0 });
  await db.$disconnect();
});

/**
 * Z8 (D-Z08), the workbooks test: a premium teacher (premium, a workspace, a
 * class, one typed enrolled student and a session 20 minutes in, set up
 * directly, staging-guarded) opens the workspace's **Workbooks** tab, creates
 * a workbook with 5 copies — no cut and no teacher field on the form — opens
 * the session, **Attaches** it, checks the student in and records the payment
 * with "Bought …" ticked: one payment and one sale, both 100 % the teacher's
 * (centre share 0), the sale on the student's roster row. **Earnings** then
 * shows the workspace's "Your workbooks and codes" line. AA8 (T48): the
 * teacher's global **Workbooks** lists the workspace and its product as
 * Settled, and its Sales tab the sale, the buyer named and the whole amount
 * the teacher's share. The same `removeE2eUsers` teardown (its sales
 * first); nothing is left.
 */
test("@write workspace workbooks: the teacher creates a workbook, attaches it to a private session and sells it with the payment; 100% theirs, on Earnings", async ({
  page,
  appLocale,
  msg,
  e2eTag,
}) => {
  assertSafeToWrite("e2e: workspace workbook fixtures");
  const clock = zonedClock(new Date(), "Africa/Cairo");
  test.skip(clock.minutes < 40 || clock.minutes > 22 * 60 + 30, "needs a session that started today and is not over (Cairo time)");
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("e2e workspace workbooks: NEXT_PUBLIC_SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY are not set");
  const supabase = createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } });
  const db = new PrismaClient();
  const locale: AppLocale = appLocale;
  const teacher = { email: e2eEmail(e2eTag, "wsb-teacher"), first: "Wbt", last: `Teacher ${e2eTag}` };
  const typed = { firstName: "Typed", lastName: `Reader ${e2eTag}` };
  const userIds: string[] = [];
  const centerIds: string[] = [];
  const authIds: string[] = [];
  const price = 12_000;
  const bookPrice = 4_000;
  const title = `Notes ${e2eTag}`;

  try {
    const { data, error } = await supabase.auth.admin.createUser({
      email: teacher.email,
      password: E2E_PASSWORD,
      email_confirm: true,
      user_metadata: { first_name: teacher.first, last_name: teacher.last, locale },
    });
    if (error || !data.user) throw error ?? new Error("e2e workspace workbooks: could not create a login");
    authIds.push(data.user.id);
    await signInWith(page, locale, teacher.email);
    const teacherRow = await db.user.findUniqueOrThrow({ where: { email: teacher.email } });
    userIds.push(teacherRow.id);

    // Staging-guarded setup: premium, a workspace, a class, a typed enrolled student, a session 20 minutes in.
    await db.user.update({ where: { id: teacherRow.id }, data: { premiumUntil: new Date(Date.now() + 30 * 86_400_000) } });
    const workspaceName = `Biology ${e2eTag}`;
    const created = await createWorkspace(db, teacherRow.id, { name: workspaceName });
    if (!created.ok) throw new Error(`e2e workspace workbooks: ${created.error}`);
    const workspaceId = created.workspaceId;
    centerIds.push(workspaceId);
    const today = todayInTimezone("Africa/Cairo");
    const klass = await createWorkspaceClass(
      db,
      teacherRow.id,
      workspaceId,
      {
        educationSystemId: null,
        gradeId: null,
        subjectId: null,
        price,
        lateThresholdMinutes: 10,
        startDate: today,
        endDate: addDays(today, 21),
        slots: [{ dayOfWeek: addDays(today, 1).getUTCDay(), startTime: "17:00", endTime: "18:00" }],
      },
      { confirmConflicts: true, locale },
    );
    if (!klass.ok) throw new Error(`e2e workspace workbooks: ${klass.error}`);
    const phone = `+2011${String(Math.floor(Math.random() * 100_000_000)).padStart(8, "0")}`;
    const added = await addWorkspaceStudent(db, teacherRow.id, workspaceId, { ...typed, phone, gradeId: null });
    if (!added.ok) throw new Error(`e2e workspace workbooks: ${added.error}`);
    await enrolWorkspaceStudent(db, teacherRow.id, workspaceId, klass.classGroupId, added.studentProfileId);
    // Z4 (CP-B): expected only while enrolled — the enrolment is made now, for a
    // session that started 20 minutes ago, so it is backdated an hour.
    await db.enrollment.updateMany({ where: { centerId: workspaceId, studentProfileId: added.studentProfileId }, data: { activeSince: new Date(Date.now() - 60 * 60_000) } });
    const start = Math.floor((clock.minutes - 20) / 5) * 5;
    const session = await createWorkspaceSession(
      db,
      teacherRow.id,
      workspaceId,
      { kind: "extra", classGroupId: klass.classGroupId, date: today, startTime: hhmm(start), endTime: hhmm(Math.min(start + 120, 23 * 60 + 55)) },
      { confirmConflicts: true, locale },
    );
    if (!session.ok) throw new Error(`e2e workspace workbooks: ${"error" in session ? session.error : "session"}`);
    const sessionId = session.sessionId;

    // The Workbooks tab: New workbook — no cut, no teacher.
    await page.goto(`/${locale}/teacher/workspaces/${workspaceId}`);
    await expectHealthy(page, locale);
    await page.getByRole("link", { name: msg("Workspaces.tabs.workbooks"), exact: true }).click();
    await page.waitForURL(new RegExp(`/${locale}/teacher/workspaces/${workspaceId}/workbooks$`));
    await expectHealthy(page, locale);
    await page.getByRole("button", { name: msg("Workbooks.add"), exact: true }).click();
    const dialog = openDialog(page);
    await expect(dialog.locator("[id$='-shareValue']")).toHaveCount(0);
    await expect(dialog.getByLabel(field(msg("Workbooks.form.teacher")))).toHaveCount(0);
    await dialog.getByLabel(field(msg("Workbooks.form.title"))).fill(title);
    await dialog.getByLabel(field(msg("Workbooks.form.price"))).fill(String(bookPrice / 100));
    await dialog.getByLabel(field(msg("Workbooks.form.initialCopies"))).fill("5");
    await dialog.getByRole("button", { name: msg("Workbooks.form.create"), exact: true }).click();
    await expect(page.getByRole("link", { name: title })).toBeVisible();

    // The session page: Attach it, check the student in, record the payment with "Bought …" ticked.
    await page.goto(`/${locale}/teacher/workspaces/${workspaceId}/sessions/${sessionId}`);
    await expectHealthy(page, locale);
    await page.getByRole("button", { name: msg("Workbooks.sessionCard.attach"), exact: true }).click();
    await expect(page.getByText(msg("Workbooks.sessionCard.thisSession"), { exact: true })).toBeVisible();
    const row = page.getByRole("listitem").filter({ hasText: typed.lastName });
    await row.getByRole("button", { name: msg("Sessions.roster.checkIn"), exact: true }).click();
    await expect(row.getByText(msg("Sessions.attendance.LATE"), { exact: true }).first()).toBeVisible();
    // CP-B: by role — the label also names Base UI's hidden (aria-hidden) input.
    await row.getByRole("checkbox", { name: msg("Workbooks.checkIn.bought", { title, price: formatMoney(bookPrice, locale) }) }).check();
    await row.getByRole("button", { name: msg("Sessions.roster.recordPayment"), exact: true }).click();
    await expect(row.getByText(msg("Sessions.roster.paid", { amount: formatMoney(price, locale), method: "Cash" }))).toBeVisible();

    const sales = await db.workbookSale.findMany({ where: { centerId: workspaceId } });
    const payments = await db.payment.findMany({ where: { centerId: workspaceId } });
    expect(
      [sales.map((sale) => [sale.amount, sale.centerShareSnapshot, sale.teacherShareSnapshot, sale.sessionId, sale.studentProfileId]), payments.map((payment) => payment.centerShareSnapshot)],
      "one sale and one payment, both 100% the teacher's, the sale at this session to this student",
    ).toEqual([[[bookPrice, 0, bookPrice, sessionId, added.studentProfileId]], [0]]);

    // Earnings (BUG8, note 38) old -> new: the sale is in its own part, Workbooks and codes, at its own total.
    await page.goto(`/${locale}/teacher/earnings`);
    await expectHealthy(page, locale);
    await expect(page.locator('[data-earnings-part="workbooks"]')).toContainText(formatMoney(bookPrice, locale));
    await page.locator('[data-earnings-part="workbooks"]').click();
    await page.waitForURL(/[?&]part=workbooks/);
    await expect(page.getByRole("heading", { name: msg("Earnings.workbooks.title"), exact: true })).toBeVisible();
    await expect(page.getByText(workspaceName).first()).toBeVisible();

    // AA8 (T48): the teacher's global Workbooks — the workspace's card (Workspace, Settled · all yours),
    // and on the Sales tab the sale itself, the buyer named, the share the whole amount.
    await page.goto(`/${locale}/teacher/workbooks`);
    await expectHealthy(page, locale);
    await expect(page.getByText(`Biology ${e2eTag}`, { exact: true }).first()).toBeVisible();
    await expect(page.getByText(title, { exact: true }).first()).toBeVisible();
    await expect(page.getByText(msg("Workbooks.teacher.workspaceSettled"), { exact: true }).first()).toBeVisible();
    await page.goto(`/${locale}/teacher/workbooks?tab=sales`);
    await expectHealthy(page, locale);
    const saleRow = page.getByRole("listitem").filter({ hasText: title }).first();
    await expect(saleRow).toBeVisible();
    await expect(saleRow).toContainText(typed.lastName);
    await expect(saleRow.getByText(msg("Workbooks.teacher.workspaceBadge"), { exact: true })).toBeVisible();
    await expect(saleRow).toContainText(msg("Workbooks.teacher.sales.yourShare", { amount: formatMoney(bookPrice, locale) }));
  } finally {
    await removeE2eUsers(db, e2eTag);
    for (const authId of authIds) {
      if ((await db.user.count({ where: { authId } })) === 0) await supabase.auth.admin.deleteUser(authId).catch(() => undefined);
    }
  }

  expect(
    {
      users: await db.user.count({ where: { OR: [{ email: teacher.email }, { lastName: { contains: ` ${e2eTag}` } }] } }),
      centers: await db.center.count({ where: { id: { in: centerIds } } }),
      workbooks: await db.workbook.count({ where: { centerId: { in: centerIds } } }),
      sales: await db.workbookSale.count({ where: { centerId: { in: centerIds } } }),
      audit: await db.auditLog.count({ where: { OR: [{ actorUserId: { in: userIds } }, { centerId: { in: centerIds } }] } }),
    },
    "the teardown leaves nothing of this run behind",
  ).toEqual({ users: 0, centers: 0, workbooks: 0, sales: 0, audit: 0 });
  await db.$disconnect();
});

/**
 * W8d (D-W41), the fourth test: a workspace-only premium teacher (premium, a
 * workspace, a class and two typed students set up directly, staging-guarded)
 * with three payments of 120 EGP frozen on two past sessions — one refunded —
 * opens Earnings from the minimal shell's nav and reads exactly the frozen
 * snapshots: Collected 240 (360 − 120), Refunded 120 on its own, one paid
 * session, three present, and the workspace's card tagged Private with
 * "collected only". The same `removeE2eUsers` teardown and leftover check.
 */
test("@write workspace earnings: the teacher opens Earnings and reads the frozen snapshots — collected, refunded apart, the Private workspace card", async ({
  page,
  appLocale,
  msg,
  e2eTag,
}) => {
  assertSafeToWrite("e2e: workspace earnings fixtures");
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("e2e workspace earnings: NEXT_PUBLIC_SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY are not set");
  const supabase = createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } });
  const db = new PrismaClient();
  const locale: AppLocale = appLocale;
  const teacher = { email: e2eEmail(e2eTag, "wse-teacher"), first: "Wet", last: `Teacher ${e2eTag}` };
  const userIds: string[] = [];
  const centerIds: string[] = [];
  const authIds: string[] = [];
  const price = 12_000;

  try {
    const { data, error } = await supabase.auth.admin.createUser({
      email: teacher.email,
      password: E2E_PASSWORD,
      email_confirm: true,
      user_metadata: { first_name: teacher.first, last_name: teacher.last, locale },
    });
    if (error || !data.user) throw error ?? new Error("e2e workspace earnings: could not create a login");
    authIds.push(data.user.id);
    await signInWith(page, locale, teacher.email);
    const teacherRow = await db.user.findUniqueOrThrow({ where: { email: teacher.email } });
    userIds.push(teacherRow.id);

    // Staging-guarded setup: premium, a workspace and a class, two typed students, two past sessions.
    await db.user.update({ where: { id: teacherRow.id }, data: { premiumUntil: new Date(Date.now() + 30 * 86_400_000) } });
    const workspaceName = `Biology ${e2eTag}`;
    const created = await createWorkspace(db, teacherRow.id, { name: workspaceName });
    if (!created.ok) throw new Error(`e2e workspace earnings: ${created.error}`);
    const workspaceId = created.workspaceId;
    centerIds.push(workspaceId);
    const today = todayInTimezone("Africa/Cairo");
    const klass = await createWorkspaceClass(
      db,
      teacherRow.id,
      workspaceId,
      {
        educationSystemId: null,
        gradeId: null,
        subjectId: null,
        price,
        lateThresholdMinutes: 10,
        startDate: today,
        endDate: addDays(today, 21),
        slots: [{ dayOfWeek: addDays(today, 1).getUTCDay(), startTime: "17:00", endTime: "18:00" }],
      },
      { confirmConflicts: true, locale },
    );
    if (!klass.ok) throw new Error(`e2e workspace earnings: ${klass.error}`);
    const profiles: string[] = [];
    for (const suffix of ["One", "Two"]) {
      const phone = `+2012${String(Math.floor(Math.random() * 100_000_000)).padStart(8, "0")}`;
      const added = await addWorkspaceStudent(db, teacherRow.id, workspaceId, { firstName: "Typed", lastName: `Earner${suffix} ${e2eTag}`, phone, gradeId: null });
      if (!added.ok) throw new Error(`e2e workspace earnings: ${added.error}`);
      profiles.push(added.studentProfileId);
    }
    const method = await db.centerPaymentMethod.findFirstOrThrow({ where: { centerId: workspaceId, active: true } });
    const pastSession = (ago: number) =>
      db.session.create({
        data: {
          centerId: workspaceId,
          classGroupId: klass.classGroupId,
          teacherId: teacherRow.id,
          date: addDays(today, -ago),
          startTime: "10:00",
          endTime: "11:00",
          priceSnapshot: price,
        },
      });
    const pay = async (sessionId: string, profileId: string) => {
      const attendee = await createAttendance(
        db,
        { centerId: workspaceId, sessionId, studentProfileId: profileId, enrollmentId: null, isDropIn: false, recordedBy: teacherRow.id },
        { historicalBackfill: true, status: "PRESENT" },
      );
      const result = await db.$transaction((tx) => recordPayment(tx, workspaceId, attendee.id, method.id, teacherRow.id, { historicalBackfill: true }));
      if (!result.ok) throw new Error(`e2e workspace earnings: ${result.error}`);
      return result.payment;
    };
    const yesterday = await pastSession(1);
    const earlier = await pastSession(3);
    await pay(yesterday.id, profiles[0]);
    await pay(yesterday.id, profiles[1]);
    const toRefund = await pay(earlier.id, profiles[0]);
    const refunded = await db.$transaction((tx) => refundPayment(tx, workspaceId, toRefund.id, "Left early", teacherRow.id, { historicalBackfill: true }));
    if (!refunded.ok) throw new Error(`e2e workspace earnings: ${refunded.error}`);

    // Earnings from the minimal shell's nav (a workspace-only teacher lands on Workspaces).
    await page.goto(`/${locale}/teacher/workspaces`);
    await expectHealthy(page, locale);
    const nav = await primaryNav(page, locale);
    await nav.getByRole("link", { name: msg("Nav.earnings"), exact: true }).click();
    await page.waitForURL(new RegExp(`/${locale}/teacher/earnings$`));
    await expectHealthy(page, locale);
    await expect(page.getByRole("heading", { name: msg("Earnings.title"), exact: true }).first()).toBeVisible();

    const tile = (label: string) => page.locator("div.rounded-xl").filter({ has: page.getByText(label, { exact: true }) }).first();
    // BUG8 (note 38) old -> new: the Collected tile is the parts: Private classes holds it all, so All together says the same.
    for (const part of ["all", "private"]) await expect(page.locator(`[data-earnings-part="${part}"]`)).toContainText(formatMoney(2 * price, locale));
    await expect(page.locator('[data-earnings-part="centers"]')).toContainText(msg("Earnings.parts.none"));
    await expect(tile(msg("Earnings.stats.refunded"))).toContainText(formatMoney(price, locale));
    await expect(tile(msg("Earnings.stats.paidSessions"))).toContainText(formatNumber(1, locale));
    await expect(tile(msg("Earnings.stats.present"))).toContainText(formatNumber(3, locale));
    // No branch section and no paid-out figure for a workspace-only teacher; no student named.
    await expect(page.getByText(msg("Earnings.branches.paidOut"), { exact: true })).toHaveCount(0);
    await expect(page.getByText(`EarnerOne ${e2eTag}`)).toHaveCount(0);
    // BUG8 (D-BUG8-9) old -> new: the workspace's card stands in the Private classes part.
    await page.locator('[data-earnings-part="private"]').click();
    await page.waitForURL(/[?&]part=private/);
    await expectHealthy(page, locale);
    const card = page.locator("[data-slot='card']").filter({ has: page.getByRole("heading", { name: new RegExp(escapeRegExp(workspaceName)) }) }).first();
    await expect(card).toBeVisible();
    await expect(card.getByText(msg("Earnings.workspaces.private"), { exact: true })).toBeVisible();
    await expect(card.getByText(msg("Earnings.workspaces.collectedOnly"))).toBeVisible();
    await expect(card).toContainText(formatMoney(3 * price, locale));
    // No branch section and no paid-out figure for a workspace-only teacher; no student named.
    await expect(page.getByText(msg("Earnings.branches.paidOut"), { exact: true })).toHaveCount(0);
    await expect(page.getByText(`EarnerOne ${e2eTag}`)).toHaveCount(0);
  } finally {
    await removeE2eUsers(db, e2eTag);
    for (const authId of authIds) {
      if ((await db.user.count({ where: { authId } })) === 0) await supabase.auth.admin.deleteUser(authId).catch(() => undefined);
    }
  }

  expect(
    await moneyLeftovers(db, e2eTag, [teacher.email], userIds, centerIds),
    "the teardown leaves nothing of this run behind",
  ).toEqual({ users: 0, centers: 0, sessions: 0, attendees: 0, payments: 0, methods: 0, changes: 0, audit: 0 });
  await db.$disconnect();
});

/**
 * W9 (D-W42), the fifth test: a premium teacher's workspace with one class and
 * a linked, enrolled fixture student (all set up directly, staging-guarded —
 * the hub flow is the second test's). The owner opens the class, starts
 * **New exam**, builds two questions, saves and publishes. The student's bell
 * rises and its panel shows the notice; the calendar lists the exam with the
 * Private class badge; the student starts, answers and submits — and neither
 * the rendered page nor any document, fetch or XHR response contains
 * `isCorrect` before reveal (rule 11). The owner opens Results and reads the
 * student as Submitted. The teardown removes the run's assessments (attempts,
 * notices, audit rows) and then its accounts and workspace, and asserts nothing
 * of it is left, so a second run leaves the same row counts.
 */
const LEAK = "isCorrect";

/** What the W9 run left behind, by its own ids. */
async function assessmentLeftovers(db: PrismaClient, tag: string, emails: string[], userIds: string[], centerIds: string[]) {
  const [users, centers, assessments, attempts, notifications, audit] = await Promise.all([
    db.user.count({ where: { OR: [{ email: { in: emails } }, { lastName: { contains: ` ${tag}` } }] } }),
    db.center.count({ where: { id: { in: centerIds } } }),
    db.assessment.count({ where: { OR: [{ centerId: { in: centerIds } }, { title: { startsWith: `${E2E_ASSESSMENT_PREFIX}${tag}` } }] } }),
    db.assessmentAttempt.count({ where: { centerId: { in: centerIds } } }),
    db.notification.count({ where: { OR: [{ userId: { in: userIds } }, { centerId: { in: centerIds } }] } }),
    db.auditLog.count({ where: { OR: [{ actorUserId: { in: userIds } }, { centerId: { in: centerIds } }] } }),
  ]);
  return { users, centers, assessments, attempts, notifications, audit };
}

test("@write workspace assessments: the owner builds and publishes an exam for a private class; the linked student gets the notice and the calendar entry, takes it with no isCorrect before reveal; the owner opens Results", async ({
  page,
  browser,
  appLocale,
  msg,
  e2eTag,
}, testInfo) => {
  assertSafeToWrite("e2e: workspace assessment fixtures");
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("e2e workspace assessments: NEXT_PUBLIC_SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY are not set");
  const supabase = createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } });
  const db = new PrismaClient();
  const locale: AppLocale = appLocale;
  const teacher = { email: e2eEmail(e2eTag, "wsa-teacher"), first: "Wat", last: `Teacher ${e2eTag}` };
  const pupil = { email: e2eEmail(e2eTag, "wsa-student"), first: "Was", last: `Student ${e2eTag}` };
  const typed = { firstName: "Typed", lastName: `Examinee ${e2eTag}` };
  const phone = `+2012${String(Math.floor(Math.random() * 100_000_000)).padStart(8, "0")}`;
  const title = `${E2E_ASSESSMENT_PREFIX}${e2eTag}`;
  const userIds: string[] = [];
  const centerIds: string[] = [];
  const authIds: string[] = [];
  const studentContext = await browser.newContext({ ...testInfo.project.use });

  try {
    for (const person of [teacher, pupil]) {
      const { data, error } = await supabase.auth.admin.createUser({
        email: person.email,
        password: E2E_PASSWORD,
        email_confirm: true,
        user_metadata: { first_name: person.first, last_name: person.last, locale },
      });
      if (error || !data.user) throw error ?? new Error("e2e workspace assessments: could not create a login");
      authIds.push(data.user.id);
    }
    const studentPage = await studentContext.newPage();
    const bodies: string[] = [];
    studentPage.on("response", (response) => {
      const type = response.request().resourceType();
      if (type !== "document" && type !== "fetch" && type !== "xhr") return;
      void response.text().then(
        (text) => bodies.push(text),
        () => undefined,
      );
    });
    await signInWith(studentPage, locale, pupil.email);
    await signInWith(page, locale, teacher.email);
    const teacherRow = await db.user.findUniqueOrThrow({ where: { email: teacher.email } });
    const pupilRow = await db.user.findUniqueOrThrow({ where: { email: pupil.email } });
    userIds.push(teacherRow.id, pupilRow.id);

    // Staging-guarded setup: premium, a workspace, a class, the linked enrolled student.
    await db.user.update({ where: { id: teacherRow.id }, data: { premiumUntil: new Date(Date.now() + 30 * 86_400_000) } });
    await db.user.update({ where: { id: pupilRow.id }, data: { phone, phoneConfirmedAt: new Date() } });
    const workspaceName = `Biology ${e2eTag}`;
    const created = await createWorkspace(db, teacherRow.id, { name: workspaceName });
    if (!created.ok) throw new Error(`e2e workspace assessments: ${created.error}`);
    const workspaceId = created.workspaceId;
    centerIds.push(workspaceId);
    const today = todayInTimezone("Africa/Cairo");
    const klass = await createWorkspaceClass(
      db,
      teacherRow.id,
      workspaceId,
      {
        educationSystemId: null,
        gradeId: null,
        subjectId: null,
        price: 10_000,
        lateThresholdMinutes: 10,
        startDate: today,
        endDate: addDays(today, 21),
        slots: [{ dayOfWeek: addDays(today, 1).getUTCDay(), startTime: "17:00", endTime: "18:00" }],
      },
      { confirmConflicts: true, locale },
    );
    if (!klass.ok) throw new Error(`e2e workspace assessments: ${klass.error}`);
    const added = await addWorkspaceStudent(db, teacherRow.id, workspaceId, { ...typed, phone, gradeId: null });
    if (!added.ok) throw new Error(`e2e workspace assessments: ${added.error}`);
    // BUG8 (note 37): an add invites nobody; this link is made as before, by an invitation.
    await inviteWorkspaceStudentAgain(db, teacherRow.id, workspaceId, added.studentProfileId, new Date(Date.now() + 25 * 3_600_000)); // it waits a day after the add
    const invitation = await db.workspaceInvitation.findFirstOrThrow({ where: { centerId: workspaceId, targetUserId: pupilRow.id, status: "PENDING" } });
    const accepted = await acceptWorkspaceInvitation(db, pupilRow.id, invitation.id);
    if (!accepted.ok) throw new Error(`e2e workspace assessments: ${accepted.error}`);
    await enrolWorkspaceStudent(db, teacherRow.id, workspaceId, klass.classGroupId, added.studentProfileId);

    // The student's bell before anything is published.
    await studentPage.goto(`/${locale}/student/assessments`);
    await expectHealthy(studentPage, locale);
    const unreadBefore = Number(await studentPage.locator("[data-notification-bell]").getAttribute("data-unread"));

    // ── The owner: the class page's New exam, build, save, publish ─────────
    await page.goto(`/${locale}/teacher/workspaces/${workspaceId}/classes/${klass.classGroupId}`);
    await expectHealthy(page, locale);
    await page.getByRole("link", { name: msg("TeacherAssessments.newExam"), exact: true }).click();
    await page.waitForURL(/\/teacher\/assessments\/new\?/);
    await expectHealthy(page, locale);
    await page.locator("#assessment-title").fill(title);
    const windowField = (name: string) => page.locator("fieldset", { has: page.locator(`#${name}-date`) });
    await pickDate(windowField("windowStart"), locale, msg("TeacherAssessments.builder.date"), dayFromToday(0));
    await page.locator("#windowStart-time").fill("00:00");
    await page.locator("#windowStart-time").press("Tab");
    await pickDate(windowField("windowEnd"), locale, msg("TeacherAssessments.builder.date"), dayFromToday(2));
    await page.locator("#windowEnd-time").fill("23:00");
    await page.locator("#windowEnd-time").press("Tab");
    await fillBuilderQuestions(page, msg, ["First question", "Second question"]);
    // Z3 (D-Z03 item 5): the builder's primary button validates, saves and publishes in one action.
    await page.getByRole("button", { name: msg("TeacherAssessments.builder.publish"), exact: true }).click();
    await page.waitForURL(/\/teacher\/assessments\/[0-9a-f-]{36}/);
    const assessmentId = /assessments\/([0-9a-f-]{36})/.exec(page.url())![1];
    await expect(page.getByText(msg("TeacherAssessments.privateTag"), { exact: true }).first()).toBeVisible();
    await expect(page.getByRole("button", { name: msg("TeacherAssessments.unpublish.label"), exact: true })).toBeVisible();
    const stored = await db.assessment.findUniqueOrThrow({ where: { id: assessmentId } });
    expect(stored.centerId, "the exam lives in the workspace").toBe(workspaceId);

    // ── The student: the bell, the panel, the calendar ─────────────────────
    await studentPage.reload();
    await expectHealthy(studentPage, locale);
    expect(Number(await studentPage.locator("[data-notification-bell]").getAttribute("data-unread")), "the bell rose after publishing").toBeGreaterThan(unreadBefore);
    await studentPage.locator("[data-notification-bell]").click();
    const notice = studentPage.locator("[data-notification-row]", { hasText: title });
    await expect(notice, "the panel shows the notice").toBeVisible();
    await notice.click();
    await studentPage.waitForURL(new RegExp(`/student/assessments/${assessmentId}`));
    await expectHealthy(studentPage, locale);
    await expect(studentPage.getByText(msg("WorkspaceStudents.student.privateClass"), { exact: true }).first()).toBeVisible();

    const dayKey = dateKey(today);
    await studentPage.goto(`/${locale}/student/calendar?month=${dayKey.slice(0, 7)}&day=${dayKey}`);
    await expectHealthy(studentPage, locale);
    const entry = studentPage.getByRole("listitem").filter({ hasText: title }).first();
    await expect(entry, "the calendar lists the exam on the day its window opens").toBeVisible();
    await expect(entry.getByText(msg("WorkspaceStudents.student.privateClass"), { exact: true })).toBeVisible();

    // ── Take it: start, answer, submit ─────────────────────────────────────
    await studentPage.goto(`/${locale}/student/assessments/${assessmentId}`);
    await expectHealthy(studentPage, locale);
    await expect(studentPage.getByText("First question")).toHaveCount(0);
    await studentPage.getByRole("button", { name: msg("StudentAssessments.start.label"), exact: true }).click();
    await openDialog(studentPage).getByRole("button", { name: msg("StudentAssessments.start.confirm"), exact: true }).click();
    await expect(studentPage.getByRole("timer")).toBeVisible();
    await studentPage.getByRole("radio").nth(1).check();
    await expect(studentPage.getByText(msg("StudentAssessments.take.saved"), { exact: true })).toBeVisible();
    await studentPage.getByRole("button", { name: msg("StudentAssessments.take.next"), exact: true }).click();
    await studentPage.getByRole("button", { name: msg("StudentAssessments.take.review"), exact: true }).click();
    await studentPage.getByRole("button", { name: msg("StudentAssessments.take.submit"), exact: true }).click();
    await openDialog(studentPage).getByRole("button", { name: msg("StudentAssessments.take.submit"), exact: true }).click();
    await expect(studentPage.getByRole("paragraph").filter({ hasText: new RegExp(`^${escapeRegExp(msg("StudentAssessments.result.submitted"))}$`) })).toBeVisible();

    // ── Rule 11: no correctness before reveal, in the page or any response ─
    expect(await studentPage.content(), "the rendered page").not.toContain(LEAK);
    expect(bodies.length, "responses were captured").toBeGreaterThan(0);
    expect(bodies.filter((body) => body.includes(LEAK)), "no response before reveal").toEqual([]);

    // ── The owner reads Results ────────────────────────────────────────────
    await page.goto(`/${locale}/teacher/assessments/${assessmentId}/results`);
    await expectHealthy(page, locale);
    await expect(page.getByText(workspaceName).filter({ visible: true }).first()).toBeVisible();
    // The table from `xl`, stacked cards below it: only the visible one counts.
    const studentRow = page.getByText(`${typed.firstName} ${typed.lastName}`).filter({ visible: true }).first();
    await expect(studentRow).toBeVisible();
    await expect(page.getByText(msg("TeacherAssessments.results.status.SUBMITTED"), { exact: true }).filter({ visible: true }).first()).toBeVisible();
  } finally {
    await studentContext.close();
    await removeE2eAssessments(db, e2eTag);
    await removeE2eUsers(db, e2eTag);
    for (const authId of authIds) {
      if ((await db.user.count({ where: { authId } })) === 0) await supabase.auth.admin.deleteUser(authId).catch(() => undefined);
    }
  }

  expect(
    await assessmentLeftovers(db, e2eTag, [teacher.email, pupil.email], userIds, centerIds),
    "the teardown leaves nothing of this run behind",
  ).toEqual({ users: 0, centers: 0, assessments: 0, attempts: 0, notifications: 0, audit: 0 });
  await db.$disconnect();
});
