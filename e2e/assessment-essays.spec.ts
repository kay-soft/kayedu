import { PrismaClient } from "@prisma/client";
import type { Page } from "@playwright/test";

import { E2E_ASSESSMENT_PREFIX, removeE2eAssessments } from "../scripts/lib/e2e-assessments";
import { assertSafeToWrite } from "../scripts/lib/env";
import { rateThroughPopup } from "./support/ratings";
import { ACCOUNTS, uniqueTag, type AccountKey } from "./support/accounts";
import { expect, expectHealthy, test } from "./support/fixtures";
import type { AppLocale } from "./support/i18n";
import { dayFromToday, openDialog, pickDate } from "./support/ui";

/**
 * AA11 (T46): an exam with two multiple-choice questions (2 points each) and an
 * essay (5 points), shown in Points. The teacher builds it in the UI (shuffle
 * off, show score on), the student answers — the essay through its textarea and
 * its live word count — and submits: "Waiting for your teacher's mark". The
 * teacher opens Review, marks the essay 3 / 5 with feedback and finishes.
 * The window is then closed (a direct, staging-guarded write — a browser cannot
 * wait for it), and the student reads 7 / 9, the mark and the feedback, and the
 * marked notice; flipped to Percent, the same score reads 78 %. Before the close
 * the student never reads the score or the feedback (rule 11). The teardown
 * removes the exam, its attempt, audit rows and notices by the test's tag.
 */

const ESSAY_ANSWER = "Current flows round one loop only";
const FEEDBACK = "Good start; name the open circuit.";

/** A class the seeded student is enrolled in, whose teacher is the seeded premium teacher (BUG6). */
async function findClass(): Promise<{ classGroupId: string; centerId: string; teacher: AccountKey }> {
  const db = new PrismaClient();
  try {
    for (const teacher of ["teacherPremium"] as AccountKey[]) {
      const row = await db.enrollment.findFirst({
        where: {
          status: "ACTIVE",
          studentProfile: { user: { email: ACCOUNTS.studentDowntown.email } },
          classGroup: { active: true, center: { kind: "BRANCH" }, teacher: { email: ACCOUNTS[teacher].email } },
        },
        select: { classGroupId: true, centerId: true },
      });
      if (row) return { ...row, teacher };
    }
    throw new Error("e2e: the seeded student has no active class with a seeded teacher");
  } finally {
    await db.$disconnect();
  }
}

/** The app's digits for a number in this locale (lib/format.ts — Arabic-Indic in `ar`). */
function digits(value: number, locale: AppLocale): string {
  return new Intl.NumberFormat(locale === "ar" ? "ar-EG-u-nu-arab" : "en-US").format(value);
}

async function openStudentAssessment(page: Page, locale: AppLocale, id: string, msg: (key: string) => string) {
  await page.goto(`/${locale}/student/assessments/${id}`);
  await expectHealthy(page, locale);
  await rateThroughPopup(page, msg("RatingPopup.title"), msg("RatingPopup.submit"));
}

test("@write AA11: an essay is marked 3 / 5 and the student sees 7 / 9 (or 78 %) only after the window", async ({ as, appLocale, msg }) => {
  const tag = uniqueTag("").toLowerCase();
  const title = `${E2E_ASSESSMENT_PREFIX}${tag}`;
  const { classGroupId, centerId, teacher } = await findClass();
  const db = new PrismaClient();

  try {
    // ── The teacher builds and publishes: 2 MC (2 points) + 1 essay (5), Points ──
    const teacherPage = await as(teacher);
    await teacherPage.goto(`/${appLocale}/teacher/assessments/new?type=EXAM&branch=${encodeURIComponent(centerId)}&class=${encodeURIComponent(classGroupId)}`);
    await expectHealthy(teacherPage, appLocale);
    await teacherPage.locator("#assessment-title").fill(title);
    await teacherPage.locator("label", { has: teacherPage.locator('input[name="assessment-score-mode"][value="POINTS"]') }).click();
    await expect(teacherPage.locator('input[name="assessment-score-mode"][value="POINTS"]')).toBeChecked();
    await expect(teacherPage.locator("#assessment-word-limit")).toHaveValue("200");

    const windowField = (name: string) => teacherPage.locator("fieldset", { has: teacherPage.locator(`#${name}-date`) });
    await pickDate(windowField("windowStart"), appLocale, msg("TeacherAssessments.builder.date"), dayFromToday(0));
    await teacherPage.locator("#windowStart-time").fill("00:00");
    await teacherPage.locator("#windowStart-time").press("Tab");
    await pickDate(windowField("windowEnd"), appLocale, msg("TeacherAssessments.builder.date"), dayFromToday(2));
    await teacherPage.locator("#windowEnd-time").fill("23:00");
    await teacherPage.locator("#windowEnd-time").press("Tab");

    for (const [questionIndex, text] of ["Which unit measures current?", "Which unit measures voltage?"].entries()) {
      await teacherPage.getByRole("button", { name: msg("TeacherAssessments.builder.addQuestion"), exact: true }).click();
      const card = teacherPage.locator("main ol > li").nth(questionIndex);
      await card.getByLabel(msg("TeacherAssessments.builder.questionText"), { exact: true }).fill(text);
      await card.getByLabel(msg("TeacherAssessments.builder.points"), { exact: true }).fill("2");
      const options = card.locator("fieldset input:not([type=radio])");
      await expect(options).toHaveCount(4);
      for (let option = 0; option < 4; option += 1) await options.nth(option).fill(`Option ${option + 1}`);
      await card.getByRole("radio").first().check();
    }
    await teacherPage.getByRole("button", { name: msg("TeacherAssessments.builder.addEssay"), exact: true }).click();
    const essayCard = teacherPage.locator("main ol > li").nth(2);
    await expect(essayCard.getByText(msg("TeacherAssessments.builder.kindEssay"), { exact: true })).toBeVisible();
    await essayCard.getByLabel(msg("TeacherAssessments.builder.questionText"), { exact: true }).fill("Why does a series circuit stop when one bulb fails?");
    await essayCard.getByLabel(msg("TeacherAssessments.builder.points"), { exact: true }).fill("5");
    // An essay asks for no correct answer: no option and no radio.
    await expect(essayCard.getByRole("radio")).toHaveCount(0);

    // Shuffle off (questions in order), Show score on.
    // The switch itself (role switch, named by its label) — #toggle-* is its hidden input (AA-FINAL).
    await teacherPage.getByRole("switch", { name: msg("TeacherAssessments.builder.shuffle"), exact: true }).click();
    await teacherPage.getByRole("switch", { name: msg("TeacherAssessments.builder.showScore"), exact: true }).click();
    await teacherPage.getByRole("button", { name: msg("TeacherAssessments.builder.publish"), exact: true }).click();
    await teacherPage.waitForURL(/\/teacher\/assessments\/[0-9a-f-]{36}/);
    const assessmentId = /assessments\/([0-9a-f-]{36})/.exec(teacherPage.url())![1];
    const stored = await db.assessment.findUniqueOrThrow({ where: { id: assessmentId }, include: { questions: { orderBy: { position: "asc" } } } });
    expect(stored.scoreMode).toBe("POINTS");
    expect(stored.questions.map((question) => `${question.kind}:${question.points}`)).toEqual(["MULTIPLE_CHOICE:2", "MULTIPLE_CHOICE:2", "ESSAY:5"]);
    const essayId = stored.questions[2].id;

    // ── The student answers: both MC right, the essay in words ─────────────
    const studentPage = await as("studentDowntown");
    await openStudentAssessment(studentPage, appLocale, assessmentId, msg);
    await studentPage.getByRole("button", { name: msg("StudentAssessments.start.label"), exact: true }).click();
    await openDialog(studentPage).getByRole("button", { name: msg("StudentAssessments.start.confirm"), exact: true }).click();
    await expect(studentPage.getByRole("timer")).toBeVisible();
    for (let index = 0; index < 2; index += 1) {
      await studentPage.getByRole("radio").first().check();
      await expect(studentPage.getByText(msg("StudentAssessments.take.saved"), { exact: true })).toBeVisible();
      await studentPage.getByRole("button", { name: msg("StudentAssessments.take.next"), exact: true }).click();
    }
    const essayBox = studentPage.locator("main textarea");
    await expect(essayBox).toBeVisible();
    await expect(studentPage.getByRole("radio")).toHaveCount(0);
    await essayBox.fill(ESSAY_ANSWER);
    await essayBox.blur();
    await expect(studentPage.locator(`#essay-${essayId}-count`)).toContainText(digits(6, appLocale));
    await expect(studentPage.getByText(msg("StudentAssessments.take.saved"), { exact: true })).toBeVisible();
    await expect
      .poll(async () => (await db.assessmentAnswer.findFirst({ where: { questionId: essayId }, select: { text: true } }))?.text ?? null)
      .toBe(ESSAY_ANSWER);

    await studentPage.getByRole("button", { name: msg("StudentAssessments.take.review"), exact: true }).click();
    await studentPage.getByRole("button", { name: msg("StudentAssessments.take.submit"), exact: true }).click();
    await openDialog(studentPage).getByRole("button", { name: msg("StudentAssessments.take.submit"), exact: true }).click();
    await expect(studentPage.locator("[data-awaiting-mark]")).toBeVisible();
    await expect(studentPage.locator("[data-score-display]")).toHaveCount(0);

    // ── The teacher marks it from Review: 3 / 5, with feedback ─────────────
    await teacherPage.goto(`/${appLocale}/teacher/assessments/${assessmentId}/review`);
    await expectHealthy(teacherPage, appLocale);
    const pendingRow = teacherPage.locator('[data-grading-row="PENDING"]');
    await expect(pendingRow).toHaveCount(1);
    await pendingRow.getByRole("link", { name: msg("TeacherAssessments.grading.mark"), exact: true }).click();
    await teacherPage.waitForURL(new RegExp(`/teacher/assessments/${assessmentId}/results/[0-9a-f-]{36}`));
    await expect(teacherPage.locator("[data-essay-answer]")).toContainText(ESSAY_ANSWER);
    const markFields = teacherPage.locator("[data-essay-mark]");
    await markFields.locator(`input[name="mark-points-${essayId}"]`).fill("3");
    await markFields.locator("textarea").fill(FEEDBACK);
    await teacherPage.getByRole("button", { name: msg("TeacherAssessments.grading.finish"), exact: true }).click();
    await teacherPage.waitForURL(new RegExp(`/teacher/assessments/${assessmentId}/review\\?graded=1`));
    await expect(teacherPage.getByText(msg("TeacherAssessments.grading.allDone"), { exact: true })).toBeVisible();
    const graded = await db.assessmentAttempt.findFirstOrThrow({ where: { assessmentId } });
    expect({ status: graded.gradingStatus, autoScore: graded.autoScore, score: graded.score, maxScore: graded.maxScore }).toEqual({
      status: "GRADED",
      autoScore: 4,
      score: 7,
      maxScore: 9,
    });

    // ── Before the window closes: still nothing for the student ────────────
    await openStudentAssessment(studentPage, appLocale, assessmentId, msg);
    await expect(studentPage.locator("[data-score-display]")).toHaveCount(0);
    expect(await studentPage.content(), "no feedback before the close").not.toContain(FEEDBACK);

    // ── The window closes (a direct, staging-guarded write) ────────────────
    assertSafeToWrite("the AA11 essay e2e: closing the exam's window");
    await db.assessment.update({ where: { id: assessmentId }, data: { windowEnd: new Date(Date.now() - 60_000) } });

    await openStudentAssessment(studentPage, appLocale, assessmentId, msg);
    const points = studentPage.locator('[data-score-display][data-score-mode="POINTS"] [data-score-points]');
    await expect(points).toHaveText(`${digits(7, appLocale)} / ${digits(9, appLocale)}`);
    await expect(studentPage.locator("[data-student-essays]")).toContainText(FEEDBACK);
    await expect(studentPage.locator("[data-student-essays]")).toContainText(ESSAY_ANSWER);
    await expect
      .poll(async () =>
        db.notification.count({ where: { user: { email: ACCOUNTS.studentDowntown.email }, kind: "ASSESSMENT_GRADED", dedupeKey: `assessment:${assessmentId}:graded` } }),
      )
      .toBe(1);

    // ── The same score in Percent (a display choice): 78 % ─────────────────
    await db.assessment.update({ where: { id: assessmentId }, data: { scoreMode: "PERCENT" } });
    await openStudentAssessment(studentPage, appLocale, assessmentId, msg);
    await expect(studentPage.locator('[data-score-display][data-score-mode="PERCENT"] [data-score-percent]')).toHaveText(
      `${digits(78, appLocale)}${appLocale === "ar" ? "٪" : "%"}`,
    );
  } finally {
    try {
      await removeE2eAssessments(db, tag);
    } finally {
      await db.$disconnect();
    }
  }
});
