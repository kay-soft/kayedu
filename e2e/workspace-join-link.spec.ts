import { PrismaClient } from "@prisma/client";
import { createClient } from "@supabase/supabase-js";

import { createWorkspace, createWorkspaceClass } from "@/lib/db/workspaces";
import { addDays, todayInTimezone } from "@/lib/scheduling";

import { assertSafeToWrite } from "../scripts/lib/env";
import { e2eEmail, removeE2eUsers } from "../scripts/lib/e2e-users";

import { expect, expectHealthy, test } from "./support/fixtures";
import type { AppLocale } from "./support/i18n";
import { E2E_PASSWORD, signInWith } from "./support/signup";

/**
 * AA10 (T33, D-AA10-5 … D-AA10-9): a workspace registration link. A premium
 * teacher (premium and a workspace with one class set up directly,
 * staging-guarded) opens the class page and presses **Share registration
 * link**: the link is shown once, with WhatsApp (wa.me, the link as text, no
 * phone). A tagged self-registered student account opens the link signed out
 * first — Sign in carries `next=/join/<token>` — signs in, lands back on the
 * link, reads the workspace and the class, chooses **Enroll in the class** and
 * reads the success panel. The database then holds an ACTIVE enrolment for a
 * profile of the student's **own** account (linked, not a placeholder), the
 * teacher's WORKSPACE_JOINED notice, and only the token's sha256. The
 * teardown is `removeE2eUsers(db, tag)` (the workspace, its link, profile and
 * enrolment go with it); the run asserts nothing of it is left.
 */

/** The link limiter counts per account and per link; the local server is one address — clear this run's buckets. */
async function resetJoinLinkLimits(db: PrismaClient) {
  await db.rateLimitBucket.deleteMany({
    where: {
      OR: [
        { key: { startsWith: "workspaceJoinLinkPerUser:" } },
        { key: { startsWith: "workspaceJoinLinkPerLink:" } },
        { key: { startsWith: "workspaceShareCodePerUser:" } },
      ],
    },
  });
}

test("@write workspace registration link: the teacher shares a class link; a student signs in through it and enrolls", async ({
  page,
  browser,
  appLocale,
  msg,
  e2eTag,
}, testInfo) => {
  assertSafeToWrite("e2e: workspace registration link fixtures");
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("e2e workspace registration link: NEXT_PUBLIC_SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY are not set");
  const supabase = createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } });
  const db = new PrismaClient();
  const locale: AppLocale = appLocale;
  const teacher = { email: e2eEmail(e2eTag, "wjl-teacher"), first: "Wjlt", last: `Teacher ${e2eTag}` };
  const pupil = { email: e2eEmail(e2eTag, "wjl-student"), first: "Wjls", last: `Student ${e2eTag}` };
  const userIds: string[] = [];
  const centerIds: string[] = [];
  const authIds: string[] = [];
  const studentContext = await browser.newContext({ ...testInfo.project.use });
  await resetJoinLinkLimits(db);

  try {
    for (const person of [teacher, pupil]) {
      const { data, error } = await supabase.auth.admin.createUser({
        email: person.email,
        password: E2E_PASSWORD,
        email_confirm: true,
        user_metadata: { first_name: person.first, last_name: person.last, locale },
      });
      if (error || !data.user) throw error ?? new Error("e2e workspace registration link: could not create a login");
      authIds.push(data.user.id);
    }
    await signInWith(page, locale, teacher.email);
    const teacherRow = await db.user.findUniqueOrThrow({ where: { email: teacher.email } });
    userIds.push(teacherRow.id);

    // Staging-guarded setup: premium, one workspace with one running class.
    await db.user.update({ where: { id: teacherRow.id }, data: { premiumUntil: new Date(Date.now() + 30 * 86_400_000) } });
    const workspaceName = `Physics ${e2eTag}`;
    const created = await createWorkspace(db, teacherRow.id, { name: workspaceName });
    if (!created.ok) throw new Error(`e2e workspace registration link: ${created.error}`);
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
        price: 12_000,
        lateThresholdMinutes: 10,
        startDate: today,
        endDate: addDays(today, 21),
        slots: [{ dayOfWeek: tomorrow.getUTCDay(), startTime: "17:00", endTime: "18:00" }],
      },
      { confirmConflicts: true, locale },
    );
    if (!klass.ok) throw new Error(`e2e workspace registration link: ${klass.error}`);
    const classId = klass.classGroupId;

    // The teacher: Share registration link on the class page — shown once, with WhatsApp.
    await page.goto(`/${locale}/teacher/workspaces/${workspaceId}/classes/${classId}`);
    await expectHealthy(page, locale);
    await page.getByRole("button", { name: msg("WorkspaceJoinLinks.create"), exact: true }).click();
    await expect(page.getByText(msg("WorkspaceJoinLinks.onceWarning"))).toBeVisible();
    const pageText = (await page.locator("main").textContent()) ?? "";
    const token = pageText.match(/\/join\/([A-Za-z0-9_-]{24})/)?.[1];
    expect(token, "the link is shown once on the page").toBeTruthy();
    const whatsApp = page.getByRole("link", { name: msg("WorkspaceJoinLinks.whatsApp") });
    const href = (await whatsApp.getAttribute("href")) ?? "";
    expect(href.startsWith("https://wa.me/?text="), "WhatsApp is wa.me with the text only, no phone number").toBe(true);
    expect(decodeURIComponent(href)).toContain(`/${locale}/join/${token}`);
    const stored = await db.workspaceJoinLink.findFirstOrThrow({ where: { centerId: workspaceId } });
    expect(JSON.stringify(stored).includes(token!), "only the sha256 is stored").toBe(false);
    await expect(page.getByText(msg("WorkspaceJoinLinks.activeTitle"), { exact: true })).toBeVisible();

    // The student opens the link signed out: Sign in keeps the link (next=/join/<token>).
    const studentPage = await studentContext.newPage();
    await studentPage.goto(`/${locale}/join/${token}`);
    await expectHealthy(studentPage, locale);
    const signIn = studentPage.getByRole("link", { name: msg("JoinLink.signIn"), exact: true });
    expect(decodeURIComponent((await signIn.getAttribute("href")) ?? "")).toContain(`next=/join/${token}`);
    await signInWith(studentPage, locale, pupil.email);
    const pupilRow = await db.user.findUniqueOrThrow({ where: { email: pupil.email } });
    userIds.push(pupilRow.id);
    await studentPage.goto(`/${locale}/join/${token}`);
    await expectHealthy(studentPage, locale);
    await expect(studentPage.getByRole("heading", { name: msg("JoinLink.classTitle") })).toBeVisible();
    await expect(studentPage.getByText(workspaceName, { exact: true })).toBeVisible();
    expect(await db.studentProfile.count({ where: { centerId: workspaceId, userId: pupilRow.id } }), "nothing is written before Register").toBe(0);

    // Enroll in the class (the default choice).
    await studentPage.getByRole("button", { name: msg("JoinLink.enroll"), exact: true }).click();
    await expect(studentPage.getByText(msg("JoinLink.done.enrolled"))).toBeVisible();
    const profile = await db.studentProfile.findFirstOrThrow({ where: { centerId: workspaceId, userId: pupilRow.id } });
    expect(await db.enrollment.count({ where: { centerId: workspaceId, classGroupId: classId, studentProfileId: profile.id, status: "ACTIVE" } })).toBe(1);
    expect(
      await db.notification.count({ where: { userId: teacherRow.id, kind: "WORKSPACE_JOINED", centerId: workspaceId } }),
      "the teacher is told",
    ).toBe(1);

    // The link opened again says so, and offers nothing more.
    await studentPage.goto(`/${locale}/join/${token}`);
    await expect(studentPage.getByText(msg("JoinLink.alreadyEnrolled")).first()).toBeVisible();
  } finally {
    await studentContext.close();
    await removeE2eUsers(db, e2eTag);
    for (const authId of authIds) {
      if ((await db.user.count({ where: { authId } })) === 0) await supabase.auth.admin.deleteUser(authId).catch(() => undefined);
    }
    await resetJoinLinkLimits(db);
  }

  const [users, centers, links, profiles, enrollments, notifications, audit] = await Promise.all([
    db.user.count({ where: { OR: [{ email: { in: [teacher.email, pupil.email] } }, { id: { in: userIds } }] } }),
    db.center.count({ where: { id: { in: centerIds } } }),
    db.workspaceJoinLink.count({ where: { OR: [{ centerId: { in: centerIds } }, { createdByUserId: { in: userIds } }] } }),
    db.studentProfile.count({ where: { centerId: { in: centerIds } } }),
    db.enrollment.count({ where: { centerId: { in: centerIds } } }),
    db.notification.count({ where: { userId: { in: userIds } } }),
    db.auditLog.count({ where: { OR: [{ actorUserId: { in: userIds } }, { centerId: { in: centerIds } }] } }),
  ]);
  expect({ users, centers, links, profiles, enrollments, notifications, audit }, "the teardown leaves nothing of this run behind").toEqual({
    users: 0,
    centers: 0,
    links: 0,
    profiles: 0,
    enrollments: 0,
    notifications: 0,
    audit: 0,
  });
  await db.$disconnect();
});
