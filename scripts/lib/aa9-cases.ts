/**
 * AA9's cases (D-AA9), shared by the gates that own them:
 * `check:people` runs `peopleImportCases` (T3 — the template, the file, every
 * row checked as the form checks it, the hand-add duplicate rules, batches of
 * 50 through the form's writers, the audit rows) and `noStudentPhotoCases`
 * (T7); `check:parent` runs `familyAutoLinkCases` (T8 — on a staff save, on
 * sign-up, on a phone change; the slots, a revoked pair, a student account,
 * the flag off; the notices and their payload CHECK; T49 — a workspace
 * profile read by its parent). Each makes its own throwaway branch and people
 * and removes them, pass or fail.
 */
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

import ExcelJS from "exceljs";
import type { PrismaClient } from "@prisma/client";

import { resolveAppIdentity } from "../../lib/auth/identity-link.ts";
import { updateAccountProfile } from "../../lib/db/account.ts";
import { forbiddenAuditKey } from "../../lib/db/audit-row.ts";
import { autoLinkBlockedByCap, linkParentsOfProfile } from "../../lib/db/family-auto-link.ts";
import { activeChildLinks, revokeFamilyLink } from "../../lib/db/parents.ts";
import {
  IMPORT_LIMITS,
  STUDENT_COLUMNS,
  TEACHER_COLUMNS,
  analyseImport,
  buildImportTemplate,
  importLists,
  parseImportFile,
  spendImportBudget,
  writeImport,
  type ImportKind,
  type ImportTexts,
} from "../../lib/db/people-import.ts";
import { writeNewStudent } from "../../lib/db/student-writes.ts";
import { scopedData } from "../../lib/db/tenant-scope.ts";
import { unpacksWithin } from "../../lib/xlsx-guard.ts";
import { deleteAuditRows } from "./audit-maintenance.ts";
import { sameJson } from "./same-json.ts";
import { readSource } from "./source.ts";

type Check = (name: string, passed: boolean, detail?: string) => void;

const ROOT = new URL("../..", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
const read = (path: string) => readSource(join(ROOT, path));
const messages = (locale: "en" | "ar") => JSON.parse(readFileSync(join(ROOT, "messages", `${locale}.json`), "utf8"));

/** A phone no person holds yet (User.phone is unique). */
async function freePhone(prisma: PrismaClient): Promise<string> {
  for (;;) {
    const phone = `+2010${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}`;
    if (!(await prisma.user.findUnique({ where: { phone } }))) return phone;
  }
}
const national = (phone: string) => `0${phone.slice(3)}`;

/** The template texts, as the route builds them (both headers from the messages). */
export function importTexts(kind: ImportKind, locale: "ar" | "en"): ImportTexts {
  const en = messages("en").PeopleImport;
  const ar = messages("ar").PeopleImport;
  const own = locale === "ar" ? ar : en;
  const columns = kind === "students" ? STUDENT_COLUMNS : TEACHER_COLUMNS;
  return {
    locale,
    sheet: own.sheet[kind],
    listsSheet: own.sheet.lists,
    headers: Object.fromEntries(columns.map((column) => [column.key, { en: en.columns[column.key], ar: ar.columns[column.key] }])),
    notes: Object.fromEntries(columns.map((column) => [column.key, own.notes[column.key]])),
    listHeaders: { grades: own.lists.grades, systems: own.lists.systems, subjects: own.lists.subjects, yesNo: own.lists.yesNo },
    yes: { en: en.lists.yes, ar: ar.lists.yes },
    no: { en: en.lists.no, ar: ar.lists.no },
  };
}

// ── T3: Import from Excel ───────────────────────────────────────────────────

export async function peopleImportCases(prisma: PrismaClient, check: Check): Promise<void> {
  console.log("\nAA9 (T3): Import from Excel");
  const run = randomUUID().slice(0, 8);
  const slug = `aa9-import-${run}`;
  const emailPrefix = `aa9-import-${run}-`;
  const organization = await prisma.organization.create({ data: { name: `AA9 Import ${run}` } });
  const center = await prisma.center.create({ data: { slug, name: `AA9 Import ${run}`, organizationId: organization.id } });
  const grade = await prisma.catalogGrade.create({ data: { nameEn: `AA9 Grade ${run}`, nameAr: `الصف تجربة ${run}` } });
  const subject = await prisma.catalogSubject.create({ data: { nameEn: `AA9 Subject ${run}`, nameAr: `مادة تجربة ${run}` } });
  try {
    await prisma.centerCatalogSelection.create({ data: { centerId: center.id, kind: "GRADE", gradeId: grade.id } });
    const actor = await prisma.user.create({ data: { firstName: "Import", lastName: "Owner", email: `${emailPrefix}owner@kayedu.test`, locale: "en" } });
    await prisma.membership.create({ data: scopedData(center.id, { userId: actor.id, role: "OWNER", joinedAt: new Date() }) });
    const lists = await importLists(prisma, center.id);
    const textsAr = importTexts("students", "ar");

    // 1. The template.
    const template = await buildImportTemplate("students", textsAr, lists);
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(template as unknown as ArrayBuffer);
    const sheet = book.worksheets[0];
    const listsSheet = book.worksheets[1];
    check(
      "T3: the template — one sheet with the header row in the page's language and a note on every header, then Lists with this branch's grades",
      book.worksheets.length === 2 &&
        sheet.getRow(1).getCell(1).text === textsAr.headers.firstName.ar &&
        STUDENT_COLUMNS.every((column, index) => Boolean(sheet.getRow(1).getCell(index + 1).note)) &&
        listsSheet.getColumn(1).values.includes(`الصف تجربة ${run}`),
    );
    check(
      "T3: the grade column offers the Lists sheet's range; a phone column is text (a leading 0 stays)",
      JSON.stringify(sheet.getCell(2, STUDENT_COLUMNS.findIndex((column) => column.key === "grade") + 1).dataValidation).includes(textsAr.listsSheet) &&
        sheet.getColumn(STUDENT_COLUMNS.findIndex((column) => column.key === "phone") + 1).numFmt === "@",
    );

    // 2. The file.
    const phoneA = await freePhone(prisma);
    sheet.getRow(2).values = ["Ali", "Hassan", "علي", "حسن", national(phoneA), "", "", `AA9 Grade ${run}`];
    const filled = new Uint8Array(await book.xlsx.writeBuffer());
    const parsed = await parseImportFile("students", filled, textsAr.headers);
    check("T3: a filled template reads back by its header in either language", parsed.ok && parsed.rows.length === 1 && parsed.rows[0].values.firstName === "Ali");
    check(
      "T3: a file that is not the template, a file that is not a workbook and one over 2 MB are refused before any row is read",
      !(await parseImportFile("teachers", filled, importTexts("teachers", "en").headers)).ok &&
        (await parseImportFile("students", new Uint8Array([1, 2, 3]), textsAr.headers)).ok === false &&
        (await parseImportFile("students", new Uint8Array(IMPORT_LIMITS.maxBytes + 1), textsAr.headers)).ok === false,
    );
    // GO1: `exceljs` runs on a forced `uuid` (package.json "overrides"). Each
    // template, in each language, is written, opened, filled, saved and read back.
    for (const kind of ["students", "teachers"] as const) {
      for (const locale of ["en", "ar"] as const) {
        const texts = importTexts(kind, locale);
        const columns = kind === "students" ? STUDENT_COLUMNS : TEACHER_COLUMNS;
        const bytes = await buildImportTemplate(kind, texts, lists);
        const opened = new ExcelJS.Workbook();
        await opened.xlsx.load(bytes as unknown as ArrayBuffer);
        const first = opened.worksheets[0];
        const headersRight = columns.every((column, index) => first.getRow(1).getCell(index + 1).text === texts.headers[column.key][locale]);
        first.getRow(2).values = ["Mona", "Adel", "منى", "عادل"];
        const saved = new Uint8Array(await opened.xlsx.writeBuffer());
        const readBack = await parseImportFile(kind, saved, texts.headers);
        check(
          `GO1: the ${kind} template in ${locale} opens, fills and reads back, its ${columns.length} headers in that language, under the 40 MB guard`,
          headersRight && unpacksWithin(saved, IMPORT_LIMITS.maxUnpackedBytes) && readBack.ok && readBack.rows.length === 1 &&
            readBack.rows[0].values.firstName === "Mona" && readBack.rows[0].values.lastNameAr === "عادل",
        );
      }
    }
    const big = new ExcelJS.Workbook();
    const bigSheet = big.addWorksheet("x");
    bigSheet.getRow(1).values = STUDENT_COLUMNS.map((column) => textsAr.headers[column.key].en);
    for (let row = 2; row <= IMPORT_LIMITS.maxRows + 2; row += 1) bigSheet.getRow(row).values = ["A", "B", "ا", "ب"];
    const tooMany = await parseImportFile("students", new Uint8Array(await big.xlsx.writeBuffer()), textsAr.headers);
    check("T3: more than 1,000 rows is refused (tooManyRows)", !tooMany.ok && tooMany.error === "tooManyRows");

    // 3. Every row checked as the form checks it, and the hand-add duplicate rules.
    const here = await freePhone(prisma);
    const hereUser = await prisma.user.create({ data: { firstName: "Here", lastName: "Already", locale: "en", email: `${emailPrefix}here@kayedu.test` } });
    await prisma.studentProfile.create({ data: scopedData(center.id, { userId: hereUser.id, studentCode: `AA9-${run}-1`, phone: here, firstName: "Here", lastName: "Already" }) });
    const outsider = await prisma.user.create({ data: { firstName: "Out", lastName: "Side", locale: "en", email: `${emailPrefix}outsider@kayedu.test` } });
    const parentPhone = await freePhone(prisma);
    const parent = await prisma.user.create({ data: { firstName: "Par", lastName: "Ent", locale: "en", email: `${emailPrefix}parent@kayedu.test`, authId: randomUUID(), phone: parentPhone } });
    const phoneB = await freePhone(prisma);
    const row = (values: Partial<Record<string, string>>) =>
      Object.fromEntries(STUDENT_COLUMNS.map((column) => [column.key, values[column.key] ?? ""]));
    const rows = [
      { row: 2, values: row({ firstName: "Ali", lastName: "Hassan", firstNameAr: "علي", lastNameAr: "حسن", phone: national(phoneA), grade: `الصف تجربة ${run}`, parentFirstName: "Par", parentLastName: "Ent", parentFirstNameAr: "أب", parentLastNameAr: "والد", parentPhone: national(parentPhone) }) },
      { row: 3, values: row({ firstName: "علي", lastName: "Hassan", firstNameAr: "علي", lastNameAr: "حسن" }) },
      { row: 4, values: row({ firstName: "Sara", lastName: "Adel", firstNameAr: "سارة", lastNameAr: "عادل", grade: "No such grade" }) },
      { row: 5, values: row({ firstName: "Omar", lastName: "Nabil", firstNameAr: "عمر", lastNameAr: "نبيل", phone: national(phoneA) }) },
      { row: 6, values: row({ firstName: "Here", lastName: "Again", firstNameAr: "هنا", lastNameAr: "مجددا", phone: national(here) }) },
      { row: 7, values: row({ firstName: "Out", lastName: "Side", firstNameAr: "خارج", lastNameAr: "جانب", email: `${emailPrefix}outsider@kayedu.test`, phone: national(phoneB) }) },
    ];
    const analysis = await analyseImport(prisma, { kind: "students", centerId: center.id, actorUserId: actor.id, locale: "en", rows, texts: textsAr, lists });
    check(
      "T3: valid rows — a new person, and one linked by their global email (rule 4)",
      analysis.valid.length === 2 && analysis.valid.some((item) => item.row === 2 && !item.link) && analysis.valid.some((item) => item.row === 7 && item.link),
      JSON.stringify(analysis.valid),
    );
    check(
      "T3: errors carry the row, the column and the form's own message (the AA1 name rule; a grade not on the list)",
      analysis.errors.some((issue) => issue.row === 3 && issue.column === "firstName" && issue.message === "nameLatinOnly") &&
        analysis.errors.some((issue) => issue.row === 4 && issue.column === "grade" && issue.message === "gradeNotFound"),
      JSON.stringify(analysis.errors),
    );
    check(
      "T3: duplicates — a phone repeated in the file, and a phone already registered here (refused, never linked)",
      analysis.duplicates.some((issue) => issue.row === 5 && issue.message === "duplicateInFile" && issue.params?.row === 2) &&
        analysis.duplicates.some((issue) => issue.row === 6 && issue.message === "alreadyStudent"),
      JSON.stringify(analysis.duplicates),
    );
    check("T3: the preview writes nothing", (await prisma.studentProfile.count({ where: { centerId: center.id } })) === 1);

    // 4. Writing: the form's writer, its audit rows, one import row with the counts.
    const outcome = await writeImport(prisma, { kind: "students", centerId: center.id, actorUserId: actor.id, locale: "en", analysis });
    const createdProfiles = await prisma.studentProfile.findMany({ where: { centerId: center.id, phone: { in: [phoneA, phoneB] } } });
    check(
      "T3: \"Import N rows\" creates exactly the valid rows — the linked one on the existing person, the other a new one, each with a code",
      outcome.created.length === 2 && outcome.failed.length === 0 && createdProfiles.length === 2 &&
        createdProfiles.some((profile) => profile.userId === outsider.id) && createdProfiles.every((profile) => /^\d+$/.test(profile.studentCode)),
    );
    const createAudits = await prisma.auditLog.findMany({ where: { centerId: center.id, action: "student.create" } });
    const importAudit = await prisma.auditLog.findFirst({ where: { centerId: center.id, action: "student.import" } });
    check(
      "T3: each row has its normal student.create audit row, and one student.import row holds the counts only",
      createAudits.length === 2 &&
        createAudits.every((audit) => (audit.after as { via?: string }).via === "import" && forbiddenAuditKey(audit.after) === null) &&
        // OLD -> NEW approved at AA13 (item 17): jsonb keeps its own key order, so compare the content.
        sameJson(importAudit?.after, { rows: 6, created: 1, linked: 1, failed: 0, invalid: 2, duplicates: 2 }) &&
        forbiddenAuditKey(importAudit?.after) === null,
      JSON.stringify(importAudit?.after),
    );
    const autoLinked = await prisma.familyLink.findFirst({ where: { parentUserId: parent.id, status: "ACTIVE" } });
    check("T8: an imported student's parent phone links the account that holds it (source PARENT_PHONE)", autoLinked?.source === "PARENT_PHONE");

    // 5. Batches of 50: 60 rows are two transactions, every one written.
    const many: { row: number; values: Record<string, string> }[] = [];
    for (let index = 0; index < 60; index += 1) {
      many.push({ row: index + 2, values: row({ firstName: "Batch", lastName: `Row`, firstNameAr: "دفعة", lastNameAr: "صف", phone: national(await freePhone(prisma)) }) });
    }
    const batchAnalysis = await analyseImport(prisma, { kind: "students", centerId: center.id, actorUserId: actor.id, locale: "en", rows: many, texts: textsAr, lists });
    const batchOutcome = await writeImport(prisma, { kind: "students", centerId: center.id, actorUserId: actor.id, locale: "en", analysis: batchAnalysis });
    const codes = new Set(batchOutcome.created.map((item) => item.code));
    check("T3: 60 rows in batches of 50 — all created, 60 distinct codes", batchOutcome.created.length === 60 && codes.size === 60);

    // 6. Teachers: the trusted flag, the default subject on a new person only, an existing teacher refused.
    const textsEn = importTexts("teachers", "en");
    const teacherLists = await importLists(prisma, center.id);
    const tRow = (values: Partial<Record<string, string>>) => Object.fromEntries(TEACHER_COLUMNS.map((column) => [column.key, values[column.key] ?? ""]));
    const teacherPhone = await freePhone(prisma);
    const teacherAnalysis = await analyseImport(prisma, {
      kind: "teachers",
      centerId: center.id,
      actorUserId: actor.id,
      locale: "en",
      texts: textsEn,
      lists: teacherLists,
      rows: [
        { row: 2, values: tRow({ firstName: "Teach", lastName: "Er", firstNameAr: "معلم", lastNameAr: "أول", phone: national(teacherPhone), defaultSubject: `AA9 Subject ${run}`, trusted: "No" }) },
        { row: 3, values: tRow({ firstName: "Bad", lastName: "Trust", firstNameAr: "ثقة", lastNameAr: "خطأ", email: `${emailPrefix}t2@kayedu.test`, trusted: "maybe" }) },
        { row: 4, values: tRow({ firstName: "No", lastName: "Contact", firstNameAr: "بلا", lastNameAr: "اتصال" }) },
      ],
    });
    const teacherOutcome = await writeImport(prisma, { kind: "teachers", centerId: center.id, actorUserId: actor.id, locale: "en", analysis: teacherAnalysis });
    const teacherMembership = await prisma.membership.findFirst({ where: { centerId: center.id, role: "TEACHER", phone: teacherPhone }, include: { user: true } });
    check(
      "T3: a teacher row — trusted No, the default subject seeded on the new person, audited membership.create via teacher.import",
      teacherOutcome.created.length === 1 && teacherMembership?.isTrustedTeacher === false && teacherMembership.user.defaultSubjectId === subject.id &&
        (await prisma.auditLog.count({ where: { centerId: center.id, action: "membership.create", entityId: teacherMembership.id } })) === 1 &&
        (await prisma.auditLog.count({ where: { centerId: center.id, action: "teacher.import" } })) === 1,
    );
    check(
      "T3: a teacher row needs Yes or No for trusted, and a phone or an email (the form's contactRequired)",
      teacherAnalysis.errors.some((issue) => issue.row === 3 && issue.column === "trusted" && issue.message === "yesOrNo") &&
        teacherAnalysis.errors.some((issue) => issue.row === 4 && issue.message === "contactRequired"),
      JSON.stringify(teacherAnalysis.errors),
    );
    const again = await analyseImport(prisma, {
      kind: "teachers",
      centerId: center.id,
      actorUserId: actor.id,
      locale: "en",
      texts: textsEn,
      lists: teacherLists,
      rows: [{ row: 2, values: tRow({ firstName: "Teach", lastName: "Er", firstNameAr: "معلم", lastNameAr: "أول", phone: national(teacherPhone) }) }],
    });
    check("T3: the same teacher again is refused (alreadyTeacher)", again.valid.length === 0 && again.duplicates[0]?.message === "alreadyTeacher");

    // 7. The budget, per staff member.
    check("T3: an import spends the per-staff and per-branch import budget", await spendImportBudget(center.id, actor.id));
    check(
      "T3: the budget is its own (peopleImportPerUser), counted once per preview or import",
      (await prisma.rateLimitBucket.count({ where: { key: `peopleImportPerUser:${actor.id}` } })) === 1,
    );
  } finally {
    await deleteAuditRows(prisma, { centerId: center.id });
    await prisma.rateLimitBucket.deleteMany({ where: { key: { contains: center.id } } });
    const users = await prisma.user.findMany({ where: { OR: [{ email: { startsWith: emailPrefix } }, { studentProfiles: { some: { centerId: center.id } } }, { memberships: { some: { centerId: center.id } } }] }, select: { id: true } });
    await prisma.rateLimitBucket.deleteMany({ where: { key: { in: users.map((user) => `peopleImportPerUser:${user.id}`) } } });
    await deleteAuditRows(prisma, { actorUserId: { in: users.map((user) => user.id) } });
    await prisma.center.delete({ where: { id: center.id } });
    await prisma.organization.delete({ where: { id: organization.id } });
    await prisma.user.deleteMany({ where: { id: { in: users.map((user) => user.id) } } });
    await prisma.catalogGrade.delete({ where: { id: grade.id } });
    await prisma.catalogSubject.delete({ where: { id: subject.id } });
  }

  // 8. Static: the route and the actions use the one writer and the gates.
  const route = read("app/api/people-import/[kind]/route.ts");
  const actions = read("app/[locale]/(center)/students/actions.ts");
  check(
    "T3 (static): the route checks the origin, the branch scope, student.manage / teacher.manage, the budget and the previewed file's fingerprint",
    /isSameOriginRequest\(/.test(route) && /requireBranchScope\(ctx\)/.test(route) && /students: "student\.manage", teachers: "teacher\.manage"/.test(route) &&
      /spendImportBudget\(/.test(route) && /fileChanged/.test(route),
  );
  check(
    "T3 (static): the form and the import write a student through the one writer (writeNewStudent); the import adds teachers through addTeacherMembership",
    /writeNewStudent\(tx/.test(actions) && /writeNewStudent\(tx/.test(read("lib/db/people-import.ts")) && /addTeacherMembership\(/.test(read("lib/db/people-import.ts")),
  );
}

// ── T7: no student photo anywhere ───────────────────────────────────────────

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(join(ROOT, dir))) {
    if (entry === "node_modules" || entry.startsWith(".")) continue;
    const path = join(dir, entry);
    if (statSync(join(ROOT, path)).isDirectory()) walk(path, out);
    else if (/\.(ts|tsx)$/.test(entry)) out.push(path.replace(/\\/g, "/"));
  }
  return out;
}
const stripComments = (source: string) => source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");

export function noStudentPhotoCases(check: Check): void {
  console.log("\nAA9 (T7): students have no photo");
  // A teacher's photo is `photoKey` (its src prop is called photoUrl); a student's was `StudentProfile.photoUrl`.
  const studentRead = /\b(student|studentProfile|found)\.photoUrl\b|photoUrl:\s*true/;
  const studentReaders = [...walk("app"), ...walk("components"), ...walk("lib")]
    .filter((file) => !/teacher/i.test(file))
    .filter((file) => studentRead.test(stripComments(read(file))));
  check("T7: no app, component or lib code reads StudentProfile.photoUrl", studentReaders.length === 0, studentReaders.join(", "));
  check(
    "T7: no student photo form, upload, path builder or action is left",
    !existsSync(join(ROOT, "app/[locale]/(center)/students/[id]/photo-form.tsx")) &&
      !/uploadStudentPhotoAction|removeStudentPhotoAction/.test(read("app/[locale]/(center)/students/actions.ts")) &&
      !/uploadStudentPhoto/.test(read("lib/db/storage.ts")) && !/studentPhotoPath/.test(read("lib/storage-paths.ts")),
  );
  check(
    "T7: the desk shows no photo — the confirm header takes the facts (grade, system, phone, KayEdu account), no image",
    !/<img/.test(read("components/center/student-confirm-header.tsx")) && /StudentFactsLine/.test(read("components/center/student-confirm-header.tsx")) &&
      !/photoPath/.test(read("lib/db/reception.ts")) && /studentFacts\(/.test(read("lib/db/reception.ts")),
  );
  check(
    "T7: the ID card has no photo element — not in the layout's keys, never drawn, not offered by the editor",
    !/"photo"/.test(read("lib/card-layout.ts").split("export const CARD_ELEMENT_KEYS")[1]?.split("] as const")[0] ?? "x") &&
      !/el\.photo/.test(read("lib/id-card.ts")) && !/photoDataUri/.test(read("lib/db/id-cards.ts")),
  );
}

// ── T8 / T49: parents linked by phone ───────────────────────────────────────

export async function familyAutoLinkCases(prisma: PrismaClient, check: Check): Promise<void> {
  console.log("\nAA9 (T8, T49): parents linked by the parent phone");
  const run = randomUUID().slice(0, 8);
  const emailPrefix = `aa9-family-${run}-`;
  const authIds = new Set<string>();
  const organization = await prisma.organization.create({ data: { name: `AA9 Family ${run}` } });
  const branch = await prisma.center.create({ data: { slug: `aa9-family-${run}`, name: `AA9 Family ${run}`, organizationId: organization.id } });
  // A PERSONAL centre belongs to its teacher's personal organization (a database rule): the
  // workspace gets an owner of its own, under this run's email prefix (AA-FINAL fix).
  const wsOwner = await prisma.user.create({ data: { firstName: "W", lastName: "Owner", email: `${emailPrefix}ws-owner@kayedu.test`, locale: "en" } });
  const personalOrganization = await prisma.organization.create({ data: { name: `AA9 Family personal ${run}`, ownerUserId: wsOwner.id } });
  const workspace = await prisma.center.create({ data: { slug: `aa9-family-ws-${run}`, name: `AA9 Workspace ${run}`, kind: "PERSONAL", organizationId: personalOrganization.id } });
  let seq = 0;
  const person = async (extra: { phone?: string; login?: boolean } = {}) => {
    seq += 1;
    const authId = extra.login ? randomUUID() : null;
    if (authId) authIds.add(authId);
    return prisma.user.create({
      data: { firstName: "P", lastName: `${seq}`, email: `${emailPrefix}${seq}@kayedu.test`, locale: "en", authId, phone: extra.phone ?? null },
    });
  };
  const actor = await person();
  const studentAt = (centerId: string, userId: string, parentPhone: string | null) =>
    prisma.studentProfile.create({ data: scopedData(centerId, { userId, studentCode: `AA9F-${run}-${++seq}`, firstName: "S", lastName: `${seq}`, parentPhone }) });
  const saved = (centerId: string, studentProfileId: string, env?: Record<string, string>) =>
    prisma.$transaction((tx) => linkParentsOfProfile(tx, { centerId, studentProfileId, actorUserId: actor.id }, env));
  try {
    // (a) A staff save: the form's writer, with a parent phone an account holds.
    const phone = await freePhone(prisma);
    const parent = await person({ phone, login: true });
    const created = await prisma.$transaction((tx) =>
      writeNewStudent(tx, {
        centerId: branch.id,
        actorUserId: actor.id,
        linkUserId: null,
        record: {
          name: { firstName: "Kid", lastName: "One", firstNameAr: "طفل", lastNameAr: "واحد" },
          typed: { firstName: "Kid", lastName: "One", firstNameAr: "طفل", lastNameAr: "واحد", email: null, phone: null, altPhone: null },
          gradeId: null,
          educationSystemId: null,
          parentFirstName: null,
          parentLastName: null,
          parentFirstNameAr: null,
          parentLastNameAr: null,
          parentPhone: phone,
          parentAltPhone: null,
          locale: "en",
        },
      }),
    );
    const link = await prisma.familyLink.findFirst({ where: { parentUserId: parent.id, studentUserId: created.userId } });
    const audit = link ? await prisma.auditLog.findFirst({ where: { action: "family.link.create", entityId: link.id } }) : null;
    const parentNotice = await prisma.notification.findFirst({ where: { userId: parent.id, kind: "FAMILY_AUTO_LINKED" } });
    check(
      "T8: a staff save of a parent phone links that account — ACTIVE, source PARENT_PHONE, no invitation; the student needs no login",
      link?.status === "ACTIVE" && link.source === "PARENT_PHONE" && link.invitationId === null && created.autoLink.linked.length === 1,
    );
    check(
      "T8: audited family.link.create (source PARENT_PHONE, ids only) at the branch, the staff member as actor",
      audit?.centerId === branch.id && audit.actorUserId === actor.id && (audit.after as { source?: string }).source === "PARENT_PHONE" && forbiddenAuditKey(audit.after) === null,
    );
    check(
      "T8: the parent is told (FAMILY_AUTO_LINKED, {studentUserId}); a student with no login gets nothing; the branch is not told",
      JSON.stringify(parentNotice?.payload) === JSON.stringify({ studentUserId: created.userId }) &&
        (await prisma.notification.count({ where: { userId: created.userId } })) === 0 &&
        (await prisma.notification.count({ where: { kind: { in: ["FAMILY_AUTO_LINKED", "FAMILY_AUTO_LINKED_STUDENT"] }, centerId: branch.id } })) === 0,
    );
    check("T8: the parent now reads the child (the PARENT experience comes from the ACTIVE link)", (await activeChildLinks(prisma, parent.id)).length === 1);

    // A revoked pair is never relinked; saving again changes nothing.
    await revokeFamilyLink(prisma, { by: "parent", linkId: link!.id, actorUserId: parent.id });
    const again = await saved(branch.id, created.id);
    check(
      "T8: a REVOKED pair stays revoked on the next save (a code is needed)",
      again.linked.length === 0 && again.skipped[0]?.reason === "revokedPair" &&
        (await prisma.familyLink.findUniqueOrThrow({ where: { id: link!.id } })).status === "REVOKED",
    );

    // The flag off: nothing.
    const flagPhone = await freePhone(prisma);
    await person({ phone: flagPhone, login: true });
    const flagKid = await studentAt(branch.id, (await person()).id, flagPhone);
    const off = await saved(branch.id, flagKid.id, { PARENT_PHONE_AUTOLINK: "false" });
    check("T8: with PARENT_PHONE_AUTOLINK=false nothing is linked", off.linked.length === 0 && off.skipped.length === 0);
    check("T8: the flag is off by default on a production deployment, on elsewhere", (await saved(branch.id, flagKid.id, { VERCEL_ENV: "production" })).linked.length === 0);

    // A phone with no login, the student themself, a student account: never a parent.
    const noLoginPhone = await freePhone(prisma);
    await person({ phone: noLoginPhone });
    const studentParentPhone = await freePhone(prisma);
    const studentAccount = await person({ phone: studentParentPhone, login: true });
    await studentAt(branch.id, studentAccount.id, null);
    const kidA = await studentAt(branch.id, (await person()).id, noLoginPhone);
    const kidB = await studentAt(branch.id, (await person()).id, studentParentPhone);
    const ownPhone = await freePhone(prisma);
    const self = await person({ phone: ownPhone, login: true });
    const selfProfile = await studentAt(branch.id, self.id, ownPhone);
    const [a, b, c] = [await saved(branch.id, kidA.id), await saved(branch.id, kidB.id), await saved(branch.id, selfProfile.id)];
    check(
      "T8: never a person with no login, never the student themself, never a student account (F3: a parent needs their own account)",
      a.linked.length === 0 && b.linked.length === 0 && b.skipped[0]?.reason === "studentAccount" && c.linked.length === 0,
    );

    // The 2-slot cap (BUG3; 3 before): skipped, and shown to staff on the student's page.
    const capPhone = await freePhone(prisma);
    const capParent = await person({ phone: capPhone, login: true });
    const capKid = await studentAt(branch.id, (await person()).id, capPhone);
    for (let index = 0; index < 2; index += 1) {
      await prisma.familyLink.create({ data: { parentUserId: (await person()).id, studentUserId: capKid.userId, source: "STUDENT_INVITE" } });
    }
    const capped = await saved(branch.id, capKid.id);
    check(
      "T8: a full cap (2 slots) skips the link (familyAutoLinkCapReached) and the student page says so",
      capped.linked.length === 0 && capped.skipped[0]?.reason === "capReached" &&
        (await prisma.familyLink.count({ where: { parentUserId: capParent.id } })) === 0 &&
        (await autoLinkBlockedByCap(prisma, branch.id, capKid.id)),
    );

    // (b) A sign-up whose phone is a child's parent phone.
    const signupPhone = await freePhone(prisma);
    const signupKidUser = await person({ login: true });
    await studentAt(branch.id, signupKidUser.id, signupPhone);
    const signupAuth = randomUUID();
    authIds.add(signupAuth);
    const signedUp = await resolveAppIdentity(
      prisma,
      { id: signupAuth, email: `${emailPrefix}signup@kayedu.test`, email_confirmed_at: new Date().toISOString(), user_metadata: { first_name: "Sign", last_name: "Up", phone: national(signupPhone) } },
      { REQUIRE_EMAIL_CONFIRMATION: "false" },
    );
    const signupUserId = signedUp.kind === "user" ? signedUp.user.id : "";
    check(
      "T8: a sign-up whose phone is a child's parent phone is linked at once; the student (with a login) is told FAMILY_AUTO_LINKED_STUDENT {parentUserId}",
      (await prisma.familyLink.count({ where: { parentUserId: signupUserId, studentUserId: signupKidUser.id, source: "PARENT_PHONE", status: "ACTIVE" } })) === 1 &&
        JSON.stringify((await prisma.notification.findFirst({ where: { userId: signupKidUser.id, kind: "FAMILY_AUTO_LINKED_STUDENT" } }))?.payload) ===
          JSON.stringify({ parentUserId: signupUserId }),
    );
    check("T8: the sign-up's own signupIntent is not changed by the link", signedUp.kind === "user" && signedUp.user.signupIntent === null);

    // (b) An account's phone change.
    const changePhone = await freePhone(prisma);
    const changer = await person({ login: true });
    const changeKid = await studentAt(branch.id, (await person()).id, changePhone);
    await updateAccountProfile(prisma, changer.id, { firstName: "Ch", lastName: "Anger", firstNameAr: "مغير", lastNameAr: "الرقم", phone: changePhone, locale: "en" });
    check(
      "T8: changing the account's phone to a child's parent phone links them (audited family.link.create, the account as actor)",
      (await prisma.familyLink.count({ where: { parentUserId: changer.id, studentUserId: changeKid.userId, source: "PARENT_PHONE" } })) === 1 &&
        (await prisma.auditLog.count({ where: { action: "family.link.create", actorUserId: changer.id } })) === 1,
    );

    // T49: a workspace profile's parent phone, and the parent's read of it.
    const wsPhone = await freePhone(prisma);
    const wsParent = await person({ phone: wsPhone, login: true });
    const wsKid = await studentAt(workspace.id, (await person()).id, wsPhone);
    const wsLinked = await saved(workspace.id, wsKid.id);
    const wsReads = (await activeChildLinks(prisma, wsParent.id)).flatMap((row) => row.studentUser.studentProfiles);
    check(
      "T49: a workspace student's parent phone links the parent, who reads the child's PERSONAL-workspace profile",
      wsLinked.linked.length === 1 && wsReads.length === 1 && wsReads[0].id === wsKid.id && wsReads[0].center.kind === "PERSONAL",
    );

    // The payload CHECK: exactly {studentUserId} / {parentUserId}, uuids only.
    let refused = false;
    try {
      await prisma.notification.create({
        data: { userId: parent.id, kind: "FAMILY_AUTO_LINKED", payload: { studentUserId: created.userId, parentUserId: parent.id }, dedupeKey: `aa9-check-${run}` },
      });
    } catch {
      refused = true;
    }
    check("T8: the database refuses a FAMILY_AUTO_LINKED notice with any key but studentUserId (Notification_payload_ids_only_check)", refused);
  } finally {
    const users = await prisma.user.findMany({ where: { OR: [{ email: { startsWith: emailPrefix } }, { authId: { in: [...authIds] } }] }, select: { id: true } });
    const ids = users.map((user) => user.id);
    await deleteAuditRows(prisma, { OR: [{ centerId: { in: [branch.id, workspace.id] } }, { actorUserId: { in: ids } }, { entityId: { in: ids } }] });
    await prisma.rateLimitBucket.deleteMany({ where: { key: { in: [...authIds].map((id) => `identityLookupPerUser:signup-link:${id}`) } } });
    await prisma.center.deleteMany({ where: { id: { in: [branch.id, workspace.id] } } });
    await prisma.organization.deleteMany({ where: { id: { in: [organization.id, personalOrganization.id] } } });
    await prisma.user.deleteMany({ where: { id: { in: ids } } });
  }
}
