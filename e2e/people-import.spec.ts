import { PrismaClient } from "@prisma/client";
import ExcelJS from "exceljs";

import { uniqueTag } from "./support/accounts";
import { expect, expectHealthy, test } from "./support/fixtures";
import { tFormat } from "./support/i18n";
import { arabicTag, nameTag } from "../scripts/lib/e2e-users";

/**
 * AA9 (T1, T3): Import from Excel and the desk's facts.
 *
 * - **@write Import three students.** The manager opens Students → Import from
 *   Excel, downloads the template (the dialog's own link, with the session's
 *   cookies), fills three rows, checks the file (three ready, nothing saved),
 *   imports them and reads "Created (3)". The rows are removed afterwards.
 * - **The desk shows grade, system, phone and the account link.** One of the
 *   imported students is found at Reception by their code: "KayEdu account:
 *   Not linked" (the branch made the record). A seeded student with a login
 *   (student.downtown, Youssef) reads "Linked".
 */

const COLUMN_COUNT = 15;

async function filledTemplate(bytes: Buffer, rows: (string | null)[][]): Promise<Buffer> {
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(bytes as unknown as ArrayBuffer);
  const sheet = book.worksheets[0];
  rows.forEach((values, index) => {
    sheet.getRow(index + 2).values = values.slice(0, COLUMN_COUNT);
  });
  return Buffer.from(await book.xlsx.writeBuffer());
}

test("@write a manager imports three students from the template, then the desk shows Not linked and Linked", async ({ as, appLocale, msg }) => {
  const page = await as("manager");
  const tag = nameTag(uniqueTag());
  const db = new PrismaClient();
  const phones = [0, 1, 2].map((index) => `015${String(Date.now() + index).slice(-8)}`);
  try {
    await page.goto(`/${appLocale}/students`);
    await expectHealthy(page, appLocale);
    await page.getByRole("button", { name: msg("PeopleImport.button"), exact: true }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByText(msg("PeopleImport.title.students"))).toBeVisible();

    // The template, as the dialog's link serves it (same session).
    const download = await page.request.get(`/api/people-import/students?locale=${appLocale}`);
    expect(download.ok()).toBe(true);
    const template = Buffer.from(await download.body());
    const file = await filledTemplate(
      template,
      [0, 1, 2].map((index) => [`Imp${tag}`, `Row${"abc"[index]}`, `مستورد${arabicTag(tag)}`, `صف${"ابت"[index]}`, phones[index]]),
    );

    await dialog.locator('input[type="file"]').setInputFiles({
      name: "students.xlsx",
      mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      buffer: file,
    });
    await dialog.getByRole("button", { name: msg("PeopleImport.check"), exact: true }).click();
    await expect(dialog.getByText(tFormat(appLocale, "PeopleImport.validTitle", { count: 3 }))).toBeVisible();
    expect(await db.studentProfile.count({ where: { firstName: `Imp${tag}` } }), "the preview writes nothing").toBe(0);

    await dialog.getByRole("button", { name: tFormat(appLocale, "PeopleImport.import", { count: 3 }), exact: true }).click();
    await expect(dialog.getByText(tFormat(appLocale, "PeopleImport.createdTitle", { count: 3 }))).toBeVisible();
    const created = await db.studentProfile.findMany({ where: { firstName: `Imp${tag}` }, select: { studentCode: true } });
    expect(created).toHaveLength(3);

    // T1: the desk, by code — a record the branch made: Not linked.
    await page.goto(`/${appLocale}/reception?q=${encodeURIComponent(created[0].studentCode)}`);
    await expectHealthy(page, appLocale);
    await expect(page.getByText(msg("StudentFacts.account")).first()).toBeVisible();
    await expect(page.getByText(msg("StudentFacts.notLinked"), { exact: true }).first()).toBeVisible();

    // …and a seeded student with a login: Linked.
    const youssef = await db.studentProfile.findFirst({
      where: { user: { email: { startsWith: "student.downtown@" } }, center: { slug: { contains: "downtown" } } },
      select: { studentCode: true },
    });
    if (youssef) {
      await page.goto(`/${appLocale}/reception?q=${encodeURIComponent(youssef.studentCode)}`);
      await expect(page.getByText(msg("StudentFacts.linked"), { exact: true }).first()).toBeVisible();
    }
  } finally {
    const profiles = await db.studentProfile.findMany({ where: { firstName: `Imp${tag}` }, select: { id: true, userId: true } });
    await db.studentProfile.deleteMany({ where: { id: { in: profiles.map((row) => row.id) } } });
    await db.user.deleteMany({ where: { id: { in: profiles.map((row) => row.userId) }, authId: null, studentProfiles: { none: {} }, memberships: { none: {} } } });
    await db.$disconnect();
  }
});
