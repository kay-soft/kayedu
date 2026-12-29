import { PrismaClient } from "@prisma/client";

import { assertSafeToWrite } from "../scripts/lib/env";
import { deleteAuditRows } from "../scripts/lib/audit-maintenance";
import { dateKey } from "@/lib/scheduling";

import { findFixtureClass } from "./support/assessment-fixtures";
import { expect, expectHealthy, test } from "./support/fixtures";
import { rateThroughPopup } from "./support/ratings";

/**
 * AA12 (T36, T50, T51).
 * 1. **The note for students** (@write): the seeded teacher opens an upcoming
 *    session of the seeded student's class, writes a "Note for students" and
 *    saves; the database holds it (and the branch's internal note is
 *    untouched); the student's schedule, filtered to that day, shows the dot
 *    "Has a note" and, opened, the text; so does the session's own page (BUG5).
 *    The teardown puts the session's note
 *    back as it was and removes this run's `session.studentNote.update` rows.
 * 2. **Homework & exams for a parent**: the seeded parent opens the page — the
 *    child's assessments, read-only (no Start anywhere); an item opens its
 *    read-only page.
 * 3. **Performance**: the student's tab and the parent's render their three cards.
 */

test("@write the teacher writes a note for students; the student sees the dot and the note", async ({ as, appLocale, msg, e2eTag }) => {
  assertSafeToWrite("e2e: the note for students");
  const db = new PrismaClient();
  const startedAt = new Date();
  try {
    const fx = await findFixtureClass(db);
    const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000);
    const session = await db.session.findFirst({
      where: {
        centerId: fx.centerId,
        classGroupId: fx.classGroupId,
        teacherId: fx.teacherUserId,
        status: "SCHEDULED",
        closedAt: null,
        rescheduledToId: null,
        date: { gte: new Date(`${dateKey(tomorrow)}T00:00:00.000Z`) },
      },
      orderBy: [{ date: "asc" }, { startTime: "asc" }],
      select: { id: true, date: true, description: true, studentNote: true, studentNoteBy: true, studentNoteAt: true },
    });
    test.skip(!session, "the seeded class has no upcoming session to write a note on");
    const original = session!;
    const text = `Bring your calculator ${e2eTag}`;

    try {
      const teacher = await as(fx.teacher);
      await teacher.goto(`/${appLocale}/teacher/sessions/${original.id}`);
      await expectHealthy(teacher, appLocale);
      await expect(teacher.getByText(msg("StudentNote.title"), { exact: true })).toBeVisible();
      await teacher.locator(`#student-note-${original.id}`).fill(text);
      // The page has two "Save note" buttons (students, and the branch's note): this card's own (AA-FINAL).
      const noteForm = teacher.locator("form").filter({ has: teacher.locator(`#student-note-${original.id}`) });
      await noteForm.getByRole("button", { name: msg("StudentNote.save") }).click();
      await expect(teacher.getByText(msg("StudentNote.saved"))).toBeVisible();

      const stored = await db.session.findUniqueOrThrow({ where: { id: original.id }, select: { studentNote: true, description: true } });
      expect(stored.studentNote, "the note for students is stored").toBe(text);
      expect(stored.description, "the branch's internal note is untouched").toBe(original.description);

      const student = await as("studentDowntown");
      await student.goto(`/${appLocale}/student/schedule?date=${dateKey(original.date)}`);
      await expectHealthy(student, appLocale);
      // The mandatory rating pop-up (Y1) covers the page while the student has an attended session
      // to rate — after midnight, yesterday's; it is answered the way every other student journey does.
      await rateThroughPopup(student, msg("RatingPopup.title"), msg("RatingPopup.submit"));
      const dot = student.locator("[data-session-note]").filter({ hasText: msg("StudentNote.hasNote") }).first();
      await expect(dot, "the session carries the dot").toBeVisible();
      await dot.locator("summary").click();
      await expect(student.getByText(text)).toBeVisible();
      // BUG5 (note 29): the session's own page says it too, and never the branch's note.
      await student.goto(`/${appLocale}/student/sessions/${fx.centerId}/${original.id}`);
      await expectHealthy(student, appLocale);
      await expect(student.getByText(text)).toBeVisible();
      if (original.description?.trim()) await expect(student.getByText(original.description)).toHaveCount(0);
    } finally {
      await db.session.update({
        where: { id: original.id },
        data: { studentNote: original.studentNote, studentNoteBy: original.studentNoteBy, studentNoteAt: original.studentNoteAt },
      });
      await deleteAuditRows(db, { action: "session.studentNote.update", entityId: original.id, createdAt: { gte: startedAt } });
    }
  } finally {
    await db.$disconnect();
  }
});

test("a parent opens the child's Homework & exams — read-only", async ({ as, appLocale, msg }) => {
  const page = await as("parentFamily");
  await page.goto(`/${appLocale}/parent/assessments`);
  await expectHealthy(page, appLocale);
  await expect(page.getByRole("heading", { name: msg("ParentAssessments.title") })).toBeVisible();
  // Nothing here starts, answers or submits.
  await expect(page.getByRole("button", { name: /start|submit|ابدأ|سلّم/i })).toHaveCount(0);
  const first = page.locator("[data-child-assessments] a").first();
  if ((await first.count()) > 0) {
    await first.click();
    await expect(page).toHaveURL(new RegExp(`/${appLocale}/parent/assessments/[^/?]+\\?child=`));
    await expectHealthy(page, appLocale);
    await expect(page.locator("[data-parent-assessment]")).toBeVisible();
    await expect(page.getByText(msg("ParentAssessments.readOnly"))).toBeVisible();
    await expect(page.locator("form")).toHaveCount(0);
  }
});

test("the Performance tab renders for the student and, per child, for the parent", async ({ as, appLocale, msg }) => {
  const student = await as("studentDowntown");
  await student.goto(`/${appLocale}/student/performance`);
  await expectHealthy(student, appLocale);
  await rateThroughPopup(student, msg("RatingPopup.title"), msg("RatingPopup.submit"));
  await expect(student.locator("[data-performance]")).toBeVisible();
  await expect(student.getByText(msg("Performance.sessionsTitle"))).toBeVisible();
  await expect(student.getByText(msg("Performance.examsTitle"))).toBeVisible();
  await expect(student.getByText(msg("Performance.homeworkTitle"))).toBeVisible();

  const parent = await as("parentFamily");
  await parent.goto(`/${appLocale}/parent/performance`);
  await expectHealthy(parent, appLocale);
  await expect(parent.locator("[data-performance]")).toBeVisible();
});
