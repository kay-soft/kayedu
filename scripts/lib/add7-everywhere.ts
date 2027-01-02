import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import ExcelJS from "exceljs";
import { Prisma, type PrismaClient } from "@prisma/client";
import ts from "typescript";

import { ASSISTANT_PERMISSIONS, PRESET_PERMISSIONS } from "../../lib/assistant-catalog.ts";
import { createAttendance } from "../../lib/db/attendance.ts";
import { centerExport } from "../../lib/db/center-export.ts";
import { linkChildrenOfAccount } from "../../lib/db/family-auto-link.ts";
import { addFastNames } from "../../lib/db/fast-attendance.ts";
import { ensureDefaultPaymentMethods, listActivePaymentMethods } from "../../lib/db/payment-methods.ts";
import { refundPayment } from "../../lib/db/refunds.ts";
import { closeSession } from "../../lib/db/session-lifecycle.ts";
import { payTeacherForSession } from "../../lib/db/settlements.ts";
import { runStudentBulk } from "../../lib/db/student-bulk.ts";
import { scopedData } from "../../lib/db/tenant-scope.ts";
import { addWorkspaceStudent } from "../../lib/db/workspace-students.ts";
import { createWorkbook, sellWorkbook } from "../../lib/db/workbooks.ts";
import { createWorkspace } from "../../lib/db/workspaces.ts";
import { deletePlatformPayments } from "./audit-maintenance.ts";
import { privateSchool } from "./add6-world.ts";
import { edits, elsewhere, fullClass, withSwitches } from "./add7-cases.ts";
import type { StudyCatalog } from "./bug3-cases.ts";
import { classAt } from "./bug8-cases.ts";
import type { FamilyWorld, Person } from "./go3b-world.ts";
import { pageOutputsAtOnce, type PageOutput, type PageRequest } from "./page-output.ts";
import { form, realActions, signIn } from "./real-actions.ts";

/**
 * **ADD7's big test (decision 10): what a teacher typed about a private student is
 * nowhere a branch can look.** One branch, private students whose every number, email
 * and parent's name is known here; then every page, layout and print, the center's
 * Excel, and every Server Action, as the Owner, a Manager, the desk, the Accountant,
 * another teacher, an assistant of each, and KayEdu in support mode. What each one
 * sent is searched for every number in any written form, every email and every
 * parent's name. At the end every table of the database is searched too.
 *
 * The pages and the actions are read from the disk, so a new one is opened by itself.
 * A page whose address needs an id this test does not know fails until it is given one
 * in `IDS`; that is the only thing to add.
 */

type Check = (name: string, passed: boolean, detail?: string) => void;
type Ids = Record<string, string>;
const ROOT = join(import.meta.dirname, "..", "..");
const APP = "app/[locale]";
const DAY = 86_400_000;
const json = (value: unknown) => JSON.stringify(value, (_, item: unknown) => (typeof item === "bigint" ? String(item) : item)) ?? "";

const files = (folder: string, name: RegExp): string[] =>
  readdirSync(join(ROOT, folder), { recursive: true, encoding: "utf8" }).map((path) => `${folder}/${path.replaceAll("\\", "/")}`).filter((path) => name.test(path)).sort();
const pagesOf = (folder: string) => files(folder, /(^|\/)(page|layout)\.tsx$/);

/** The same number however it is written: spaces, signs, the country code, Arabic digits. */
const digits = (text: string) => text.replace(/[٠-٩]/g, (digit) => String(digit.charCodeAt(0) - 0x660)).replace(/[^0-9a-z]/gi, "");
type Secret = { what: string; value: string };
const isPhone = (value: string) => /^\+\d+$/.test(value);

/** Which of these are in a text. */
function found(text: string, secrets: readonly Secret[]): string[] {
  const packed = digits(text);
  const lower = text.toLowerCase();
  return secrets.filter(({ value }) => (isPhone(value) ? packed.includes(value.slice(3)) : lower.includes(value.toLowerCase()))).map((secret) => secret.what);
}

async function world(prisma: PrismaClient, w: FamilyWorld, study: StudyCatalog) {
  const s = await privateSchool(prisma, w, study, "all");
  await s.pay(s.colleague.id, 30);
  const secrets: { typed: Secret[]; accounts: Secret[] } = { typed: [], accounts: [] };
  /** A private student whose every contact is typed by the teacher, and known here. */
  const bring = async (name: string) => {
    const tag = name.toLowerCase();
    const contact = {
      phone: await w.freePhone(), altPhone: await w.freePhone(), parentPhone: await w.freePhone(), parentAltPhone: await w.freePhone(), email: `${tag}hidden@kayedu.test`,
      parentFirstName: `${name}dadhidden`, parentLastName: `${name}famhidden`, parentFirstNameAr: `والد${tag}سري`, parentLastNameAr: `عائلة${tag}سري`,
    };
    secrets.typed.push(...Object.entries(contact).map(([field, value]) => ({ what: `${name}'s ${field}`, value })));
    const { phone, ...more } = contact;
    return { record: await s.bring(name, phone, more), contact };
  };
  /** An account's own contact: the person's, and never the branch's. */
  const account = async (person: Person, what: string) => {
    await prisma.user.update({ where: { id: person.id }, data: { altPhone: await w.freePhone(), contactPhone: await w.freePhone(), pendingPhone: await w.freePhone() } });
    const row = await prisma.user.findUniqueOrThrow({ where: { id: person.id } });
    for (const field of ["phone", "altPhone", "contactPhone", "pendingPhone", "email"] as const) secrets.accounts.push({ what: `the ${what} account's ${field}`, value: row[field]! });
  };

  const salma = await bring("Salma");
  const mona = await bring("Mona");
  const laila = await bring("Laila");
  const away = await bring("Away");
  // Mona has her own account, by the teacher's number; Salma's father one too; Laila's number is an account that has not answered.
  const monas = await w.person("mona", { first: "Mona", phone: mona.contact.phone, intent: "STUDENT" });
  await w.thatsMe(monas, mona.record);
  await account(monas, "student's");
  const father = await w.person("fatherhidden", { first: "Fatherhidden", phone: salma.contact.parentPhone, intent: "PARENT" });
  await prisma.$transaction((tx) => linkChildrenOfAccount(tx, { userId: father.id, via: "signup" }));
  await account(father, "father's");
  secrets.accounts.push({ what: "the father's name", value: "Fatherhidden" });
  const asked = await w.person("asked", { phone: laila.contact.phone, intent: "STUDENT" });
  await account(asked, "asked");
  // The teacher corrects a number: the old one and the new one are both theirs.
  const corrected = await w.freePhone();
  await edits(prisma, s.teacher.id, salma.record, { altPhone: corrected });
  secrets.typed.push({ what: "Salma's new altPhone", value: corrected });
  // One the branch deleted; the teacher keeps the contact.
  await runStudentBulk(prisma, { centerId: s.at.id, actorUserId: s.owner.id, act: "delete", studentProfileIds: [away.record.id], teacherUserId: null, classGroupId: s.mine.id });

  // The center's own student, whose number is found: an empty answer means something.
  const usualPhone = await w.freePhone();
  const usual = await s.student("Usual", { lastName: "Private", phone: usualPhone });
  await s.enrol(usual, s.mine.id);
  // Staff put them in the colleague's class too, and skipped the number.
  for (const record of [salma.record, mona.record, usual]) await s.enrol(record, s.theirs.id);
  await prisma.enrollment.updateMany({ where: { centerId: s.at.id }, data: { activeSince: new Date(Date.now() - 20 * DAY), enrolledAt: new Date(Date.now() - 20 * DAY) } });

  const records = [salma.record, mona.record, usual];
  // Absent often enough to be on Follow up, and to be told about.
  for (const offset of [-3, -4, -5]) {
    for (const [classGroupId, teacherId] of [[s.mine.id, s.teacher.id], [s.theirs.id, s.colleague.id]] as const) {
      const lesson = await s.session(classGroupId, teacherId, offset);
      for (const record of records) await createAttendance(prisma, { centerId: s.at.id, sessionId: lesson.id, studentProfileId: record.id, enrollmentId: null, isDropIn: false, recordedBy: s.owner.id }, { historicalBackfill: true, status: "ABSENT" });
      await closeSession(prisma, s.at.id, lesson.id, { closedBy: s.owner.id });
    }
  }
  const mine = await fullClass(prisma, s, { classGroupId: s.mine.id, teacherId: s.teacher.id, title: "Mathsown", records });
  const theirs = await fullClass(prisma, s, { classGroupId: s.theirs.id, teacherId: s.colleague.id, title: "Physicsown", records });
  await ensureDefaultPaymentMethods(prisma, s.at.id);
  const [cash] = await listActivePaymentMethods(prisma, s.at.id);
  await prisma.studentProfile.updateMany({ where: { id: { in: [salma.record.id, mona.record.id] } }, data: { guardianConsentNeeded: true } });
  // Money of every kind: a workbook of codes, an expense, the teacher paid, a refund today.
  const codes = await prisma.$transaction((tx) => createWorkbook(tx, { centerId: s.at.id, teacherId: s.teacher.id, actorUserId: s.owner.id, title: "Codes", price: 4_000, centerShareType: "FIXED", centerShareValue: 1_000, classGroupId: null, initialCopies: 0, kind: "CODE", now: new Date() }));
  const category = await prisma.expenseCategory.create({ data: scopedData(s.at.id, { name: "Rent" }) });
  const expense = await prisma.expense.create({ data: scopedData(s.at.id, { categoryId: category.id, amount: 5_000, date: new Date(), note: "June", recordedBy: s.owner.id, paymentMethodId: cash!.id, methodLabelSnapshot: "Cash" }) });
  for (const past of [mine, theirs]) {
    const total = (await prisma.payment.findMany({ where: { centerId: s.at.id, sessionId: past.session } })).reduce((sum, payment) => sum + payment.teacherShareSnapshot, 0);
    const paid = await prisma.$transaction((tx) => payTeacherForSession(tx, s.at.id, past.session, s.owner.id, { paidWith: [{ paymentMethodId: cash!.id, amount: total }] }));
    if (!paid.ok) throw new Error(`fixture: settlement ${paid.error}`);
  }
  const { attend, paid } = elsewhere(prisma, s);
  const here = await attend(salma.record, mine.today);
  await paid(here.id);
  const payment = await prisma.payment.findFirstOrThrow({ where: { centerId: s.at.id, sessionAttendeeId: here.id } });
  await prisma.$transaction((tx) => refundPayment(tx, s.at.id, payment.id, "Gate", s.owner.id, { paymentMethodId: cash!.id }));
  const again = await attend(mona.record, mine.today);
  await paid(again.id);
  const standing = await prisma.payment.findFirstOrThrow({ where: { centerId: s.at.id, sessionAttendeeId: again.id } });
  const guest = await attend(laila.record, mine.today);
  await paid(guest.id);
  const refundable = await prisma.payment.findFirstOrThrow({ where: { centerId: s.at.id, sessionAttendeeId: guest.id } });
  const unpaid = await attend(usual, mine.today);
  // ADD8: somebody who came by a name alone, and a room for a quick session.
  const walkIn = await addFastNames(prisma, { centerId: s.at.id, sessionId: mine.today, formId: randomUUID(), names: ["Walkin Guest"], paymentMethodId: null, sameNameOk: false, actorUserId: s.owner.id });
  if (!walkIn.ok) throw new Error(`fixture: fast name ${walkIn.error}`);
  const fastName = await prisma.sessionFastName.findFirstOrThrow({ where: { centerId: s.at.id, sessionId: mine.today } });
  const hall = await prisma.room.create({ data: scopedData(s.at.id, { name: `${w.run} hall`, capacity: 50 }) });
  // Waiting for an answer: her request to join, her booking, and a colleague who asks to bring students too.
  const extra = await s.klass(s.teacher.id);
  const reservation = await prisma.reservation.create({ data: scopedData(s.at.id, { classGroupId: extra.id, studentId: monas.id, status: "PENDING" as const }) });
  const revision = await s.session(null, s.teacher.id, 5, { kind: "REVISION", subjectId: s.mine.subjectId, gradeId: study.g1, educationSystemId: study.american, centerShareType: "FIXED", centerShareValue: 2_500, title: "Revision", bookingMode: "APPROVAL" });
  const booking = await prisma.sessionBooking.create({ data: scopedData(s.at.id, { sessionId: revision.id, studentId: monas.id, status: "PENDING" as const }) });
  const wants = await prisma.changeRequest.create({ data: scopedData(s.at.id, { type: "BRING_STUDENTS" as const, requestedBy: s.colleague.id, payload: { v: 1, note: "Mine" } }) });

  for (const [requestedBy, classGroupId] of [[s.teacher.id, s.mine.id], [s.colleague.id, s.theirs.id]] as const) {
    await prisma.changeRequest.create({ data: scopedData(s.at.id, { type: "NEW_SESSION" as const, requestedBy, payload: { classGroupId, date: new Date(Date.now() + 9 * DAY).toISOString().slice(0, 10), startTime: "09:00", endTime: "10:00", note: null } }) });
  }

  // Everybody else.
  const staff = async (role: "RECEPTIONIST" | "ACCOUNTANT", name: string) => {
    const person = await w.person(`all-${name}`);
    await prisma.membership.create({ data: scopedData(s.at.id, { userId: person.id, role, joinedAt: new Date(), firstName: name, lastName: "One" }) });
    return person;
  };
  const [desk, accountant] = [await staff("RECEPTIONIST", "Desk"), await staff("ACCOUNTANT", "Accountant")];
  const { DEFAULT_ROLE_GRANTS } = await import("../../lib/auth/permissions.ts");
  await prisma.permissionGrant.createMany({ data: DEFAULT_ROLE_GRANTS.ACCOUNTANT.map((action) => scopedData(s.at.id, { role: "ACCOUNTANT" as const, action, allowed: true })), skipDuplicates: true });
  const admin = await w.person("all-admin");
  await prisma.user.update({ where: { id: admin.id }, data: { isPlatformAdmin: true } });
  const assistant = async (teacherUserId: string, name: string, permissions: readonly string[]) => {
    const person = await w.person(name);
    await prisma.teacherAssistant.create({ data: { teacherUserId, assistantUserId: person.id, preset: "CO_TEACHER", grants: { create: permissions.map((permission) => ({ permission })) } } });
    return person;
  };
  // Of the private teacher, without the students' phones; of the colleague, with everything.
  const helper = await assistant(s.teacher.id, "all-helper", PRESET_PERMISSIONS.CO_TEACHER.filter((permission) => permission !== "students.phones"));
  const aide = await assistant(s.colleague.id, "all-aide", ASSISTANT_PERMISSIONS);

  // The colleague's own private classes.
  const made = await createWorkspace(prisma, s.colleague.id, { name: `${w.run} own` });
  if (!made.ok) throw new Error(`fixture: workspace ${made.error}`);
  const at = w.adopt(made.workspaceId, "own", `${w.run} own`);
  const none = { parentFirstName: null, parentLastName: null, parentFirstNameAr: null, parentLastNameAr: null, parentPhone: null, parentAltPhone: null };
  const added = await addWorkspaceStudent(prisma, s.colleague.id, at.id, { firstName: "Own", lastName: "Student", firstNameAr: "طالب", lastNameAr: "خاص", phone: await w.freePhone(), gradeId: null, educationSystemId: null, parent: none });
  if (!added.ok) throw new Error(`fixture: workspace student ${added.error}`);
  const lesson = await classAt(prisma, w, at, s.colleague.id, "none");
  const meeting = await prisma.session.create({ data: scopedData(at.id, { classGroupId: lesson.id, teacherId: s.colleague.id, date: revision.date, startTime: "10:00", endTime: "11:00", priceSnapshot: lesson.price }) });
  await ensureDefaultPaymentMethods(prisma, at.id);
  const [own] = await listActivePaymentMethods(prisma, at.id);
  const product = async (kind: "WORKBOOK" | "CODE") => {
    const book = await prisma.$transaction((tx) => createWorkbook(tx, { centerId: at.id, teacherId: s.colleague.id, actorUserId: s.colleague.id, title: `Own ${kind}`, price: 4_000, centerShareType: "PERCENTAGE", centerShareValue: 0, classGroupId: null, initialCopies: kind === "CODE" ? 0 : 5, kind, now: new Date() }));
    if (!book.ok) throw new Error(`fixture: workspace workbook ${book.error}`);
    return book.workbookId;
  };
  const [ownBook, ownCodes] = [await product("WORKBOOK"), await product("CODE")];
  const sale = await prisma.$transaction((tx) => sellWorkbook(tx, { centerId: at.id, workbookId: ownBook, quantity: 1, paymentMethodId: own!.id, buyer: { kind: "student", studentProfileId: added.studentProfileId }, actorUserId: s.colleague.id, now: new Date() }));
  if (!sale.ok) throw new Error(`fixture: workspace sale ${sale.error}`);
  const workspace = { id: at.id, class: lesson.id, session: meeting.id, student: added.studentProfileId, book: ownBook, codes: ownCodes, sale: sale.sale.id };

  const [, second] = await listActivePaymentMethods(prisma, s.at.id);
  const known = await w.person("known", { phone: await w.freePhone(), intent: "STUDENT" });
  const later = await s.session(null, s.teacher.id, 7, { kind: "REVISION", subjectId: s.mine.subjectId, gradeId: study.g1, educationSystemId: study.american, centerShareType: "FIXED", centerShareValue: 2_500, title: "Later", bookingMode: "INSTANT" });
  const seats = new Map((await prisma.enrollment.findMany({ where: { centerId: s.at.id, classGroupId: s.theirs.id } })).map((row) => [row.studentProfileId, row.id]));
  const fathers = await prisma.familyLink.findFirstOrThrow({ where: { parentUserId: father.id } });
  const notebook = await prisma.notebookHomework.findFirstOrThrow({ where: { sessionId: mine.session } });
  const logins = (await prisma.user.findMany({ where: { id: { in: [monas.id, father.id, asked.id] } } })).map((row) => row.authId!);
  const memberships = await prisma.membership.findMany({ where: { centerId: s.at.id, role: "TEACHER" } });
  const membershipOf = (userId: string) => memberships.find((row) => row.userId === userId)!.id;
  const organizationId = (await prisma.center.findUniqueOrThrow({ where: { id: s.at.id } })).organizationId;
  const today = new Date(new Date().toISOString().slice(0, 10));
  const platform = await prisma.platformPayment.create({ data: { teacherUserId: s.teacher.id, amount: 100, periodFrom: today, periodTo: today, method: "CASH", paidAt: today, recordedById: admin.id } });
  return {
    s, secrets, salma: salma.record, mona: mona.record, laila: laila.record, usual, usualPhone, monas, father, asked, mine, theirs, desk, accountant, admin, helper, aide, workspace, extra, reservation, booking, wants, revision, second: second!, known, later, logins, seats, fathers, notebook,
    codes: codes.ok ? codes.workbookId : "", category, expense, cash: cash!, payment: standing, attendee: again, unpaid, refundable, fastName, hall, membershipOf, organizationId, platform,
  };
}
type World = Awaited<ReturnType<typeof world>>;

/** The ids of every address with one in it, by the page's folder. The first of them opens for whoever may open the page at all. */
function idsOf(x: World): [RegExp, Ids[]][] {
  const { s, mine, theirs, workspace } = x;
  const id = (...values: string[]): Ids[] => values.map((value) => ({ id: value }));
  const people = id(x.salma.id, x.mona.id, x.laila.id, x.usual.id);
  const own = (more: Ids = {}): Ids[] => [{ id: workspace.id, ...more }];
  const of = (teacherId: string, more: Ids = {}): Ids => ({ teacherId, ...more });
  const assistants = (pick: (part: typeof mine) => Ids): Ids[] => [of(s.teacher.id, pick(mine)), of(s.colleague.id, pick(theirs))];
  return [
    [/^\((center|print)\)\/classes\/\[id\]/, id(s.mine.id, s.theirs.id, x.extra.id)],
    [/^\(center\)\/codes\/\[id\]/, id(x.codes)],
    [/^\((center|print)\)\/sessions\/\[id\]/, id(mine.session, mine.today, mine.next, theirs.session, x.revision.id)],
    [/^\((center|print)\)\/students\/\[id\]/, people],
    [/^\(center\)\/teachers\/\[id\]/, id(x.membershipOf(s.teacher.id), x.membershipOf(s.colleague.id))],
    [/^\(center\)\/workbooks\/\[id\]/, id(mine.workbook, theirs.workbook)],
    [/^\(print\)\/workbooks\/\[id\]\/sales/, [{ id: mine.workbook, saleId: mine.sale }]],
    [/^\(print\)\/settlements\/\[sessionId\]/, [{ sessionId: mine.session }, { sessionId: theirs.session }]],

    [/^\(teacher\)\/teacher\/assessments\/\[id\]\/results\/\[attemptId\]/, [{ id: theirs.marked, attemptId: theirs.attempt }, { id: mine.marked, attemptId: mine.attempt }]],
    [/^\(teacher\)\/teacher\/assessments\/\[id\]/, id(theirs.marked, theirs.exam, theirs.homework, mine.marked)],
    [/^\(teacher\)\/teacher\/classes\/\[id\]/, id(s.theirs.id, s.mine.id)],
    [/^\(teacher\)\/teacher\/requests\/\[id\]/, id(x.wants.id)],
    [/^\((teacher|print)\)\/teacher\/sessions\/\[id\]/, id(theirs.session, theirs.today, theirs.next, mine.session)],
    [/^\(teacher\)\/teacher\/students\/\[id\]/, people],
    [/^\(print\)\/teacher\/settlements\/\[sessionId\]/, [{ sessionId: theirs.session }, { sessionId: mine.session }]],
    [/^\((teacher|print)\)\/teacher\/workspaces\/\[id\]\/classes\/\[classId\]/, own({ classId: workspace.class })],
    [/^\(teacher\)\/teacher\/workspaces\/\[id\]\/codes\/\[bookId\]/, own({ bookId: workspace.codes })],
    [/^\(teacher\)\/teacher\/workspaces\/\[id\]\/sessions\/\[sessionId\]/, own({ sessionId: workspace.session })],
    [/^\((teacher|print)\)\/teacher\/workspaces\/\[id\]\/students\/\[studentId\]/, own({ studentId: workspace.student })],
    [/^\(teacher\)\/teacher\/workspaces\/\[id\]\/workbooks\/\[bookId\]/, own({ bookId: workspace.book })],
    [/^\(print\)\/teacher\/workspaces\/\[id\]\/workbooks\/\[bookId\]\/sales/, own({ bookId: workspace.book, saleId: workspace.sale })],
    [/^\(teacher\)\/teacher\/workspaces\/\[id\]/, own()],

    [/^\(assistant\)\/assistant\/\[teacherId\]\/assessments\/\[id\]\/results\/\[attemptId\]/, assistants((part) => ({ id: part.marked, attemptId: part.attempt }))],
    [/^\(assistant\)\/assistant\/\[teacherId\]\/assessments\/\[id\]/, assistants((part) => ({ id: part.marked }))],
    [/^\(assistant\)\/assistant\/\[teacherId\]\/classes\/\[id\]/, assistants((part) => ({ id: part.class }))],
    [/^\(assistant\)\/assistant\/\[teacherId\]\/workspaces\/\[id\]\/classes\/\[classId\]/, own({ teacherId: s.colleague.id, classId: workspace.class })],
    [/^\(assistant\)\/assistant\/\[teacherId\]\/workspaces\/\[id\]\/sessions\/\[sessionId\]/, own({ teacherId: s.colleague.id, sessionId: workspace.session })],
    [/^\(assistant\)\/assistant\/\[teacherId\]\/workspaces\/\[id\]/, own({ teacherId: s.colleague.id })],
    [/^\(assistant\)\/assistant\/\[teacherId\]/, [of(s.teacher.id), of(s.colleague.id)]],

    [/^\((admin|print)\)\/admin\/billing\/payments\/\[id\]/, id(x.platform.id)],
    [/^\(admin\)\/admin\/billing\/organizations\/\[id\]|^\(admin\)\/admin\/organizations\/\[id\]/, id(x.organizationId)],
    [/^\(admin\)\/admin\/billing\/teachers\/\[id\]/, id(s.teacher.id, s.colleague.id)],
    [/^\(admin\)\/admin\/centers\/\[id\]/, id(s.at.id)],
    [/^\(admin\)\/admin\/users\/\[id\]/, id(x.salma.userId, x.laila.userId, x.monas.id, x.father.id, s.teacher.id)],
    [/^\(admin\)\/admin\/workspaces\/\[id\]/, id(workspace.id)],
  ];
}

/** What else a page can be asked for in its address: every one is opened as well. */
function searchesOf(x: World, file: string): Record<string, string>[] {
  const { s } = x;
  const source = readFileSync(join(ROOT, file), "utf8");
  const more: Record<string, string>[] = [{}];
  if (/\bq\b/.test(source)) more.push({ q: "Salma" }, { q: x.salma.studentCode });
  if (file.endsWith("(center)/students/page.tsx")) more.push({ teacher: s.teacher.id }, { class: s.mine.id }, { private: "1" });
  if (file.endsWith("(center)/approvals/page.tsx")) more.push(...["classRequests", "sessionRequests", "scheduleChanges", "privateStudents", "enrolments", "bookings"].map((type) => ({ type })));
  if (file.endsWith("(center)/reception/page.tsx")) more.push({ session: x.mine.today }, { sessionId: x.mine.today });
  if (file.endsWith("(center)/reception/fast/page.tsx")) more.push({ session: x.mine.today });
  if (file.endsWith("teacher/students/bring/page.tsx")) more.push({ class: s.theirs.id });
  if (/students\/promote|follow-up/.test(file)) more.push({ class: s.mine.id }, { teacher: s.teacher.id });
  return more;
}

// ── The actions ─────────────────────────────────────────────────────────────

type Exported = { file: string; name: string; params: string[] };

/** Every Server Action under a folder, with the names of what it takes. */
function actionsOf(folder: string): Exported[] {
  return files(folder, /\.tsx?$/).flatMap((file) => {
    const source = readFileSync(join(ROOT, file), "utf8");
    if (!/^\s*["']use server["']/.test(source)) return [];
    const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
    return tree.statements.flatMap((node) =>
      ts.isFunctionDeclaration(node) && node.name && node.modifiers?.some((item) => item.kind === ts.SyntaxKind.ExportKeyword)
        ? [{ file, name: node.name.text, params: node.parameters.map((parameter) => `${parameter.name.getText(tree)}:${parameter.type?.getText(tree) ?? ""}`) }]
        : []);
  });
}

/** What only looks goes first, what takes away or ends goes last, so that there is something to look at. */
const rank = (name: string): number =>
  /^(search|load|list|preview|check[A-Z]|lookup|resolve|find|request|room)/.test(name) && !/checkInAction|checkHomework/.test(name) ? 0
  : /giveContact|deleteStudent|runStudentBulk|setStudentActive|endSession|cancelSession|deleteSession/.test(name) ? 3
  : /block|delete|remove|cancel|revoke|unlink|void|refund|end[A-Z]|Active|decline|archive|toggle|stop/i.test(name) ? 2 : 1;

/** One value for every name a form of the app uses. None of them is a private student's contact. */
function formValues(x: World, target: { id: string; userId: string }, free: string, theirPlace: boolean): Record<string, string> {
  const { s } = x;
  const part = theirPlace ? x.theirs : x.mine;
  const teacher = theirPlace ? s.colleague : s.teacher;
  const klass = theirPlace ? s.theirs : s.mine;
  return {
    locale: "en", centerId: s.at.id, branchId: s.at.id, branch: s.at.id,
    studentProfileId: target.id, studentId: target.id, userId: target.userId, studentUserId: target.userId, ids: target.id, studentIds: target.id,
    classGroupId: klass.id, classId: klass.id, classGroupIds: klass.id, sessionId: part.today, currentSessionId: part.today, placeKind: "class", placeId: klass.id, joinAs: "session", scope: "ALL", refId: "",
    teacherId: teacher.id, teacherUserId: teacher.id, teacherMembershipId: x.membershipOf(teacher.id), membershipId: x.membershipOf(teacher.id),
    enrollmentId: "", sessionAttendeeId: x.attendee.id, attendeeId: x.attendee.id, paymentId: x.payment.id, reservationId: x.reservation.id, bookingId: x.booking.id, requestId: x.wants.id, changeRequestId: x.wants.id,
    workbookId: part.workbook, saleId: part.sale, assessmentId: part.marked, attemptId: part.attempt, workspaceId: x.workspace.id, categoryId: x.category.id, expenseId: x.expense.id,
    paymentMethodId: x.cash.id, rowKind: "payment", rowId: x.payment.id, kind: "payment", type: "SMS", buyerKind: "student", quantity: "1",
    firstName: "Fresh", lastName: "Student", firstNameAr: "طالب", lastNameAr: "جديد", name: "Fresh", nameEn: "Fresh", nameAr: "جديد", title: "Fresh", label: "Fresh",
    phone: free, email: `free-${randomUUID().slice(0, 8)}@kayedu.test`, given: "on", choice: "sameStudent", phoneChange: "sameStudent", account: `free-${randomUUID().slice(0, 8)}@kayedu.test`,
    gradeId: s.study.g1, educationSystemId: s.study.american, subjectId: s.mine.subjectId ?? "", role: "RECEPTIONIST", active: "false", status: "PRESENT", act: "deactivate",
    price: "100", amount: "100", value: "10", shareType: "FIXED", centerShareType: "FIXED", shareValue: "25", centerShareValue: "25", discountValue: "10", discountBranchPart: "5",
    date: new Date(Date.now() + 6 * DAY).toISOString().slice(0, 10), startDate: new Date().toISOString().slice(0, 10), endDate: new Date(Date.now() + 60 * DAY).toISOString().slice(0, 10), startTime: "20:00", endTime: "21:00", weekday: "1", dayOfWeek: "1",
    reason: "Gate reason", roomId: "", gradeDecision: "continue", moveClassIds: "", source: "class", discountReason: "Gate", note: "Gate note", text: "Gate text", message: "absent", mutationId: randomUUID(), confirmConflicts: "on", studyOk: "on", outcome: "ANSWERED", contactedWho: "STUDENT", who: "student",
  };
}

/**
 * What an action that touches a student is really asked, by its name: enough to go
 * past the first check and do its work. Each of these must have worked for somebody.
 */
function meant(x: World, name: string, target: { id: string; userId: string }): Record<string, unknown> | null {
  const { s, mine } = x;
  const seat = x.seats.get(target.id) ?? "";
  const only = target.id === x.mona.id;
  switch (name) {
    // ADD8: it touches no student, and is asked for real all the same.
    case "addFastNamesAction": return { name: "Walkin Second", sameNameOk: "true" };
    case "renameFastNameAction": return { fastNameId: x.fastName.id, name: "Walkin Third", sameNameOk: "true" };
    case "removeFastNameAction": return { fastNameId: x.fastName.id };
    case "createQuickSessionAction": return { teacherMode: "existing", roomId: x.hall.id, lengthMinutes: "60", educationSystemId: "", gradeId: "", subjectId: "" };
    case "loadContactAction": return { place: { kind: "class", classGroupId: s.mine.id } };
    case "markContactedAction": return { result: "NO_ANSWER" };
    case "previewStudentBulkAction": return { ids: target.id, act: "remove", classGroupId: s.mine.id, teacherUserId: "" };
    case "runStudentBulkAction": return { act: "remove", classGroupId: s.mine.id, teacherUserId: "" };
    case "previewClassCopyAction": return { target: { termId: "", startDate: "2027-09-01", endDate: "2027-12-01" }, classGroupIds: [s.mine.id] };
    case "enrollStudentAction": return { classGroupId: x.extra.id };
    case "removeEnrollmentAction": case "blockEnrollmentAction": return { enrollmentId: seat, classGroupId: s.theirs.id };
    case "approveReservationAction": return { id: x.reservation.id };
    case "approveBookingAction": case "cancelBookingAction": return { id: x.booking.id };
    case "recordPaymentAction": return { sessionAttendeeId: x.unpaid.id, discountMode: null, discountKind: null, discountValue: null, discountBranchPart: null };
    case "checkInAction": case "addNewAttendeeAction": return { status: null, discountMode: null, discountKind: null, discountValue: null, discountBranchPart: null };
    case "addToFutureSessionAction": return { sessionId: only ? x.revision.id : x.later.id };
    case "setAttendanceAction": return { status: "LATE" };
    case "checkHomeworkAsStaffAction": return { sessionId: mine.today, homeworkId: x.notebook.id, changes: json([{ studentProfileId: target.id, mark: "DONE", was: null }]) };
    case "previewDiscountAction": return { discountKind: "FIXED", discountValue: "10", discountBearer: "BRANCH" };
    case "rescheduleSessionAction": return { sessionId: mine.next };
    case "cancelSessionAction": return { sessionId: x.theirs.next };
    case "voidPaymentAction": return { paymentId: x.payment.id };
    case "refundPaymentAction": return { paymentId: x.refundable.id };
    case "createStudentAction": return { mutationId: randomUUID() };
    case "updateStudentAction": return { phone: null, email: null, firstName: only ? "Mona" : "Salma", lastName: "Private" };
    case "setStudentGradeAction": case "applyAccountGradeAction": return { gradeId: s.study.g1 };
    case "confirmPromotionAction": return { fromGradeId: s.study.g1, toGradeId: s.study.g2 };
    case "changeGuardianConsentAction": return { change: "received" };
    case "revokeParentLinkAction": return { linkId: x.fathers.id };
    case "linkAccountAction": return { relation: "student", recordId: x.usual.id, intent: "find", account: x.known.email };
    case "unlinkAccountAction": return { relation: "student", recordId: target.id };
    case "blockStudentAction": return { teacherMembershipId: x.membershipOf(s.colleague.id) };
    case "sellWorkbookAction": return { expectedUnitPrice: "4000", sessionId: "" };
    case "correctPaymentMethodAction": return { kind: "payment", id: x.payment.id, seen: "0", paidWith: json([{ method: x.second.id, amount: null }]) };
    case "searchBlockCandidatesAction": case "searchEnrollCandidatesAction": case "searchAddAttendeeCandidatesAction": case "searchStudentsForReceptionAction": case "resolveReceptionInputAction":
    case "resolveReceptionStudentAction": case "searchStudentsTypeAheadAction": case "searchWorkbookBuyersAction": case "sessionWorkbookBuyersAction": case "checkWorkbookBuyerAction": case "generateIdCardAction":
    case "generateParentCodeAction": case "giveContactAction": case "setStudentActiveAction": return {};
    default: return null;
  }
}

type Caller = { name: string; id: string; centerId: string; secrets: readonly Secret[]; theirPlace: boolean; folders: string[] };

/** Runs one action as one person: its answer, or the error it threw, as the browser would get it. */
async function call(action: Exported, x: World, caller: Caller, target: { id: string; userId: string }, free: string): Promise<string> {
  const values = formValues(x, target, free, caller.theirPlace);
  const teacherId = caller.theirPlace ? x.s.colleague.id : x.s.teacher.id;
  const more = meant(x, action.name, target) ?? {};
  for (const [name, value] of Object.entries(more)) {
    if (value === null) delete values[name];
    else if (typeof value === "string") values[name] = value;
  }
  const args = action.params.map((parameter): unknown => {
    const [name, type] = [parameter.slice(0, parameter.indexOf(":")), parameter.slice(parameter.indexOf(":") + 1)];
    if (/FormData/.test(type)) return form({ ...values, teacherId });
    if (/state|prev/i.test(name)) return {};
    if (/query|raw$/i.test(name)) return "Salma";
    if (/locale/i.test(name)) return "en";
    if (name === "currentParams") return "";
    if (name === "teacherId") return teacherId;
    if (/^string|^string \| null/.test(type)) return values[name] ?? "";
    return { ...values, sessionIds: [values.sessionId], rooms: [], days: [], question: values, ...more };
  });
  signIn(caller.id, caller.centerId);
  try {
    const run = (await realActions<Record<string, (...input: unknown[]) => Promise<unknown>>>(action.file))[action.name]!;
    return json(await run(...args));
  } catch (error) {
    return `threw ${error instanceof Error ? `${error.name} ${error.message}` : String(error)}`;
  }
}

const PAGES_AT_ONCE = 400;
/** "Your request was answered" only leads on, to the list that shows it. */
const NEVER_OPENS = /\/teacher\/requests\/\[id\]\/page\.tsx$/;
/** The report for the parent is never handed out from support mode (ADD4). */
const NO_SUPPORT = /\(print\)\/(students|classes)\/\[id\]\/report\/page\.tsx$/;

// ── The test ────────────────────────────────────────────────────────────────

export async function everywhere(prisma: PrismaClient, check: Check, w: FamilyWorld, study: StudyCatalog) {
  console.log("\nADD7: every page, print, Excel, action and table of a branch, searched for what the teacher typed");
  await withSwitches(async () => {
    const x = await world(prisma, w, study);
    await searched(prisma, check, w, x).finally(async () => {
      await prisma.supportSession.deleteMany({ where: { centerId: x.s.at.id } });
      await deletePlatformPayments(prisma, { recordedById: x.admin.id });
      // Private classes the actions made: removed with the rest of this world.
      for (const made of await prisma.center.findMany({ where: { kind: "PERSONAL", organization: { ownerUserId: x.s.colleague.id }, id: { not: x.workspace.id } } })) w.adopt(made.id, "made", made.name);
    });
  });
}

async function searched(prisma: PrismaClient, check: Check, w: FamilyWorld, x: World) {
    const { s } = x;
    const hidden = [...x.secrets.typed, ...x.secrets.accounts];
    check(`fixture: ${hidden.length} numbers, emails and names, all different; the teacher reads the typed ones`, new Set(hidden.map((secret) => secret.value)).size >= hidden.length - 3 && (await s.copies()).length === 4 && (await prisma.studentProfile.count({ where: { centerId: s.at.id, privateAt: { not: null } } })) === 3, String(hidden.length));

    // 1. The pages.
    const ids = idsOf(x);
    const short = (file: string) => file.replace(`${APP}/`, "");
    const everybodys = [`${APP}/notifications/page.tsx`, `${APP}/account/page.tsx`];
    const branch = [...pagesOf(`${APP}/(center)`), ...pagesOf(`${APP}/(print)`).filter((file) => !/\(print\)\/(admin|parent|teacher)\//.test(file)), ...everybodys];
    const teachers = [...pagesOf(`${APP}/(teacher)`), ...pagesOf(`${APP}/(print)/teacher`), ...everybodys];
    const assistants = [...pagesOf(`${APP}/(assistant)`), ...everybodys];
    const console_ = [...pagesOf(`${APP}/(admin)`), ...pagesOf(`${APP}/(print)/admin`)];
    const paramsFor = (file: string): Ids[] | null => (/\[(?!locale\])/.test(short(file).replace(`${APP}/`, "")) ? (ids.find(([pattern]) => pattern.test(short(file)))?.[1] ?? null) : [{}]);
    const unknown = [...new Set([...branch, ...teachers, ...assistants, ...console_])].filter((file) => paramsFor(file) === null);
    check(`every page's address is known to this test (${new Set([...branch, ...teachers, ...assistants, ...console_]).size} pages and frames); a new one with an id is added to IDS`, unknown.length === 0, unknown.join(" "));

    await prisma.supportSession.create({ data: { centerId: s.at.id, adminUserId: x.admin.id, reason: "Gate", endsAt: new Date(Date.now() + 3_600_000) } });
    const visits: { who: string; userId: string; locale: "en" | "ar"; pages: string[]; secrets: readonly Secret[]; mustOpen: boolean }[] = [
      { who: "Owner", userId: s.owner.id, locale: "en", pages: branch, secrets: hidden, mustOpen: true },
      { who: "Owner in Arabic", userId: s.owner.id, locale: "ar", pages: branch, secrets: hidden, mustOpen: true },
      { who: "Manager", userId: s.manager.id, locale: "en", pages: branch, secrets: hidden, mustOpen: false },
      { who: "Receptionist", userId: x.desk.id, locale: "ar", pages: branch, secrets: hidden, mustOpen: false },
      { who: "Accountant", userId: x.accountant.id, locale: "en", pages: branch, secrets: hidden, mustOpen: false },
      { who: "KayEdu in support mode", userId: x.admin.id, locale: "en", pages: branch, secrets: hidden, mustOpen: true },
      // KayEdu's console may show a person's own account (the Privacy page says so), never what a teacher typed.
      { who: "KayEdu's console", userId: x.admin.id, locale: "en", pages: console_, secrets: x.secrets.typed.filter((secret) => !x.secrets.accounts.some((own) => own.value === secret.value)), mustOpen: true },
      { who: "another teacher", userId: s.colleague.id, locale: "en", pages: teachers, secrets: hidden, mustOpen: true },
      { who: "another teacher in Arabic", userId: s.colleague.id, locale: "ar", pages: teachers, secrets: hidden, mustOpen: true },
      { who: "another teacher on the branch's pages", userId: s.colleague.id, locale: "en", pages: branch, secrets: hidden, mustOpen: false },
      { who: "the teacher's assistant without phones", userId: x.helper.id, locale: "en", pages: assistants, secrets: hidden, mustOpen: false },
      { who: "another teacher's assistant", userId: x.aide.id, locale: "en", pages: assistants, secrets: hidden, mustOpen: true },
    ];
    const asked = visits.map((visit) => visit.pages.flatMap((file) => (paramsFor(file) ?? []).flatMap((params) => searchesOf(x, file).map((search): PageRequest => ({ file, userId: visit.userId, locale: visit.locale, params, search })))));
    // Read once each, a few hundred at a time over four processes: each loads the whole app, and reading changes nothing.
    const sent: PageOutput[] = [];
    const everything = asked.flat();
    for (let index = 0; index < everything.length; index += PAGES_AT_ONCE) sent.push(...(await pageOutputsAtOnce(everything.slice(index, index + PAGES_AT_ONCE), 4)));
    for (const [turn, visit] of visits.entries()) {
      const requests = asked[turn]!;
      const got = sent.splice(0, requests.length);
      const leaks = got.flatMap((row, index) => found(row.output + row.stopped.join(), visit.secrets).map((what) => `${short(requests[index]!.file)} ${json(requests[index]!.search)}: ${what}`));
      check(`${visit.who}: ${visit.pages.length} pages, ${got.length} openings, nothing of it`, leaks.length === 0, [...new Set(leaks)].join(" | "));
      const opened = new Set(got.flatMap((row, index) => (row.stopped.length === 0 ? [requests[index]!.file] : [])));
      if (visit.mustOpen) {
        const shut = visit.pages.filter((file) => !opened.has(file) && !NEVER_OPENS.test(file) && !(visit.userId === x.admin.id && NO_SUPPORT.test(file)));
        check(`…and each of them really opened`, shut.length === 0, shut.map((file) => `${short(file)} ${[...new Set(got.flatMap((row, index) => (requests[index]!.file === file ? row.stopped : [])))].join()}`).join(" | "));
      }
      if (visit.who === "Owner") {
        const control = got.filter((row, index) => /students|classes\/\[id\]/.test(requests[index]!.file) && found(row.output, [{ what: "usual", value: x.usualPhone }]).length > 0);
        check("…while the same search finds the number of the center's own student", control.length >= 4, String(control.length));
        const known = got.filter((row) => row.output.includes(x.salma.studentCode));
        check("…and Salma herself is on many of them, by her code", known.length >= 10, String(known.length));
      }
    }

    // 2. The center's Excel, in both languages; and the teacher's own list, asked for by somebody else.
    for (const locale of ["en", "ar"] as const) {
      const book = await centerExport(prisma, { centerId: s.at.id, locale, timeZone: "Africa/Cairo", range: { from: null, to: null }, text: (key) => key });
      let written = "";
      for await (const sheet of book.sheets) for await (const page of sheet.pages) written += json(page);
      check(`the center's Excel (${locale}): ${written.length} characters, Salma's rows and none of it`, written.includes(x.salma.studentCode) && found(written, hidden).length === 0, found(written, hidden).join());
    }
    const { POST } = await realActions<{ POST: (request: Request) => Promise<Response> }>("app/api/private-students-export/route.ts");
    const { NextRequest } = await import("next/server.js");
    for (const [who, person] of [["the Owner", s.owner], ["another teacher", s.colleague], ["the assistant without phones", x.helper], ["another teacher's assistant", x.aide], ["KayEdu in support mode", x.admin]] as const) {
      signIn(person.id, s.at.id);
      const answer = await POST(new NextRequest("https://kayedu.test/api/private-students-export?locale=en", { method: "POST", headers: { origin: "https://kayedu.test", host: "kayedu.test" }, body: json({ locale: "en" }) }));
      const bytes = Buffer.from(await answer.arrayBuffer());
      let text = bytes.toString("utf8");
      if (bytes.subarray(0, 2).toString() === "PK") {
        const book = new ExcelJS.Workbook();
        await book.xlsx.load(bytes as unknown as ArrayBuffer);
        text = json(book.worksheets.map((sheet) => sheet.getSheetValues()));
      }
      check(`the teacher's own list in Excel, asked for by ${who}: nothing of it (${answer.status})`, found(text, hidden).length === 0, found(text, hidden).join());
    }

    // 3. Every Server Action, as everybody, on a private student with and without an account.
    const branchActions = ["(center)"].map((folder) => `${APP}/${folder}`);
    const callers: Caller[] = [
      ...([["Manager", s.manager], ["Receptionist", x.desk], ["Accountant", x.accountant], ["KayEdu in support mode", x.admin], ["Owner", s.owner]] as const).map(([name, person]) => ({ name, id: person.id, centerId: s.at.id, secrets: hidden, theirPlace: false, folders: branchActions })),
      { name: "another teacher", id: s.colleague.id, centerId: s.at.id, secrets: hidden, theirPlace: true, folders: [...branchActions, `${APP}/(teacher)`] },
      { name: "the teacher's assistant without phones", id: x.helper.id, centerId: s.at.id, secrets: hidden, theirPlace: false, folders: [`${APP}/(assistant)`] },
      { name: "another teacher's assistant", id: x.aide.id, centerId: s.at.id, secrets: hidden, theirPlace: true, folders: [`${APP}/(assistant)`] },
    ];
    const actions = new Map([...new Set(callers.flatMap((caller) => caller.folders))].map((folder) => [folder, actionsOf(folder)]));
    const free = await w.freePhone();
    const heard = new Map(callers.map((caller) => [caller.name, { leaks: [] as string[], calls: 0, names: new Set<string>(), done: new Set<string>(), why: new Map<string, string>() }]));
    for (const step of [0, 1, 2, 3]) {
      for (const caller of callers) {
        const seen = heard.get(caller.name)!;
        for (const action of caller.folders.flatMap((folder) => actions.get(folder)!).filter((item) => rank(item.name) === step)) {
          for (const target of [x.salma, x.mona]) {
            const answer = await call(action, x, caller, target, free);
            seen.calls += 1;
            seen.names.add(action.name);
            if (!/^threw/.test(answer) && !/"(error|fieldErrors|formError)":/.test(answer)) seen.done.add(action.name);
            else seen.why.set(action.name, [...new Set([...(seen.why.get(action.name) ?? "").split(" / "), answer.slice(0, 160)])].filter(Boolean).join(" / "));
            seen.leaks.push(...found(answer, caller.secrets).map((what) => `${action.name}: ${what}`));
          }
        }
      }
    }
    for (const [name, seen] of heard) {
      check(`${name}: ${seen.names.size} Server Actions, ${seen.calls} direct calls, nothing of it in any answer or error`, seen.leaks.length === 0 && seen.names.size > 5, [...new Set(seen.leaks)].join(" | "));
    }

    const names = [...new Set(actions.get(branchActions[0]!)!.map((action) => action.name))].filter((name) => meant(x, name, x.salma) !== null);
    const idle = names.filter((name) => ![...heard.values()].some((seen) => seen.done.has(name)));
    check(`…and the ${names.length} branch actions that touch a student really did their work for somebody`, idle.length === 0, idle.map((name) => `${name} ${[...heard.values()].map((seen) => seen.why.get(name)).filter(Boolean)[0]}`).join(" | "));

    // 4. Every table: what the teacher typed is in the teacher's own copy, and what an account holds on that account.
    const tables = (await prisma.$queryRaw<{ name: string }[]>`SELECT table_name AS name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY 1`).map((row) => row.name);
    // By their logins: a staff "Unlink" gives the login a person of its own.
    const accounts = (await prisma.user.findMany({ where: { OR: [{ authId: { in: x.logins } }, { id: { in: [x.father.id, x.asked.id] } }] }, select: { id: true } })).map((row) => row.id);
    const strays: string[] = [];
    const kept = new Set<string>();
    const patterns = hidden.map(({ value }) => (isPhone(value) ? value.slice(3) : value.toLowerCase()));
    // Each row's text is made once and then searched: the audit table is long, and there are many things to look for.
    for (const table of tables) {
      const rows = await prisma.$queryRaw<{ row: Record<string, unknown> }[]>`
        SELECT r.row FROM (SELECT to_jsonb(t) AS row FROM ${Prisma.raw(`"${table}"`)} t OFFSET 0) r
        CROSS JOIN LATERAL (SELECT lower(r.row::text) AS written, regexp_replace(r.row::text, '[^0-9a-zA-Z]', '', 'g') AS bare OFFSET 0) w
        WHERE EXISTS (SELECT 1 FROM unnest(${patterns}::text[]) p WHERE position(p IN w.written) > 0 OR position(p IN w.bare) > 0)`;
      for (const { row } of rows) {
        kept.add(table);
        const own =
          (table === "TeacherStudentContact" && row.teacherUserId === s.teacher.id) ||
          (table === "User" && accounts.includes(String(row.id))) ||
          (table === "PhoneAnswer" && accounts.includes(String(row.userId)));
        if (!own) strays.push(`${table}: ${found(json(row), hidden).join("+")}`);
      }
    }
    check(`${tables.length} tables: it is in the teacher's own copy and on the accounts themselves, nowhere else`, strays.length === 0 && kept.has("TeacherStudentContact") && kept.has("User"), [...new Set(strays)].join(" | "));
    check("…and the teacher's own copies are all still there", (await s.copies()).length === 4);
}
