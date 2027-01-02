import { randomInt, randomUUID } from "node:crypto";

import type { Prisma, PrismaClient } from "@prisma/client";

import { createAttendance } from "../../lib/db/attendance.ts";
import { linkChildrenOfAccount } from "../../lib/db/family-auto-link.ts";
import { activeChildLinks } from "../../lib/db/parents.ts";
import { ensureDefaultPaymentMethods, listActivePaymentMethods } from "../../lib/db/payment-methods.ts";
import { analyseImport, importLists, STUDENT_COLUMNS, writeImport } from "../../lib/db/people-import.ts";
import { recordPayment } from "../../lib/db/payments.ts";
import { openRecordQuestions } from "../../lib/db/phone-questions.ts";
import { deleteOwnContact, editOwnContact } from "../../lib/db/private-contact-edit.ts";
import type { OwnContact } from "../../lib/db/private-contacts.ts";
import { giveBranchContact } from "../../lib/db/private-ends.ts";
import { reserveOrEnroll } from "../../lib/db/reservations.ts";
import { closeSession } from "../../lib/db/session-lifecycle.ts";
import { cancelSession } from "../../lib/db/sessions.ts";
import { scopedData } from "../../lib/db/tenant-scope.ts";
import { createWorkbook, sellWorkbook } from "../../lib/db/workbooks.ts";
import { privateSchool, said, holds, type Action, type School } from "./add6-world.ts";
import type { StudyCatalog } from "./bug3-cases.ts";
import { ON, type FamilyWorld, type Person } from "./go3b-world.ts";
import { pageOutputs, type PageRequest } from "./page-output.ts";
import { form, realActions, signIn } from "./real-actions.ts";
import { sameJson } from "./same-json.ts";

/**
 * **ADD7 — a teacher's private student is linked, contacted and may become the
 * center's.** Run by `check:private-students`, one part each: `accounts` and
 * `attacks` (decisions 1 to 3), `onlyHisPart` (decision 3, the parent portal),
 * `becoming` (decisions 6 and 7), `together` (decision 8). The big test, every page
 * and action a branch opens, is `add7-everywhere.ts`.
 *
 * Phones are proved by writing the row; no message is ever sent.
 */

type Check = (name: string, passed: boolean, detail?: string) => void;
const DAY = 86_400_000;
const C = "app/[locale]/(center)";
const json = (value: unknown) => JSON.stringify(value);
const TX = { timeout: 20_000 };

/** The switches as the app reads them — for the writers that take no `env` of their own. */
export async function withSwitches<R>(run: () => Promise<R>, env: Record<string, string> = ON): Promise<R> {
  const before = Object.fromEntries(Object.keys(env).map((key) => [key, process.env[key]]));
  Object.assign(process.env, env);
  try {
    return await run();
  } finally {
    for (const [key, value] of Object.entries(before)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

/** The teacher corrects their own copy of this student, with the answer they give about a new number. */
export async function edits(prisma: PrismaClient, teacherUserId: string, record: { id: string }, more: Partial<OwnContact>, choice: "sameStudent" | "wrongPerson" | null = "sameStudent") {
  const row = await prisma.teacherStudentContact.findFirstOrThrow({ where: { teacherUserId, studentProfileId: record.id } });
  const { firstName, lastName, firstNameAr, lastNameAr, phone, altPhone, email, parentFirstName, parentLastName, parentFirstNameAr, parentLastNameAr, parentPhone, parentAltPhone } = row;
  const contact = { firstName, lastName, firstNameAr, lastNameAr, phone, altPhone, email, parentFirstName, parentLastName, parentFirstNameAr, parentLastNameAr, parentPhone, parentAltPhone, ...more };
  return editOwnContact(prisma, { teacherUserId, id: row.id, contact, choice, perHour: 3 });
}

/** What a parent sees of one record: null for nothing, "all", or the teachers whose part it is. */
async function partOf(prisma: PrismaClient, parent: Person, record: { id: string }): Promise<null | "all" | string[]> {
  const found = (await activeChildLinks(prisma, parent.id)).flatMap((link) => link.studentUser.studentProfiles).find((profile) => profile.id === record.id);
  return found ? (found.onlyTeachers === null ? "all" : [...found.onlyTeachers]) : null;
}

/** Another teacher's something on a student's record, one of each kind (decision 3). */
export function elsewhere(prisma: PrismaClient, s: School) {
  const past = () => s.session(s.theirs.id, s.colleague.id, -4, { startTime: `${String(randomInt(8, 15)).padStart(2, "0")}:${randomInt(10, 59)}`, endTime: "18:00" });
  const attend = async (record: { id: string }, sessionId: string) =>
    createAttendance(prisma, { centerId: s.at.id, sessionId, studentProfileId: record.id, enrollmentId: null, isDropIn: false, recordedBy: s.owner.id }, { historicalBackfill: true, status: "PRESENT" });
  const cash = async () => {
    await ensureDefaultPaymentMethods(prisma, s.at.id);
    return (await listActivePaymentMethods(prisma, s.at.id))[0]!;
  };
  const paid = async (attendeeId: string) => {
    const method = await cash();
    const payment = await prisma.$transaction((tx) => recordPayment(tx, s.at.id, attendeeId, method.id, s.owner.id, { historicalBackfill: true }), TX);
    if (!payment.ok) throw new Error(`fixture: payment ${json(payment)}`);
  };
  const sold = async (record: { id: string }, teacherId: string, title: string) => {
    const method = await cash();
    const book = await prisma.$transaction((tx) => createWorkbook(tx, { centerId: s.at.id, teacherId, actorUserId: s.owner.id, title, price: 4_000, centerShareType: "FIXED", centerShareValue: 1_000, classGroupId: null, initialCopies: 10, kind: "WORKBOOK", now: new Date() }), TX);
    if (!book.ok) throw new Error(`fixture: workbook ${book.error}`);
    const sale = await prisma.$transaction((tx) => sellWorkbook(tx, { centerId: s.at.id, workbookId: book.workbookId, quantity: 1, paymentMethodId: method.id, buyer: { kind: "student", studentProfileId: record.id }, actorUserId: s.owner.id, now: new Date() }), TX);
    if (!sale.ok) throw new Error(`fixture: sale ${sale.error}`);
    return { workbookId: book.workbookId, saleId: sale.sale.id };
  };
  const kinds: Record<string, (record: { id: string; userId: string }) => Promise<unknown>> = {
    "a class of another teacher": (record) => s.enrol(record, s.theirs.id),
    "a class of another teacher they left long ago": async (record) => prisma.enrollment.update({ where: { id: (await s.enrol(record, s.theirs.id)).id }, data: { status: "REMOVED" } }),
    "a request another teacher declined": (record) => prisma.reservation.create({ data: scopedData(s.at.id, { classGroupId: s.theirs.id, studentId: record.userId, status: "REJECTED" as const }) }),
    "a cancelled booking with another teacher": async (record) => prisma.sessionBooking.create({ data: scopedData(s.at.id, { sessionId: (await past()).id, studentId: record.userId, status: "CANCELLED" as const, cancelledAt: new Date(), cancelReason: "STUDENT" as const }) }),
    "an absence with another teacher": async (record) => createAttendance(prisma, { centerId: s.at.id, sessionId: (await past()).id, studentProfileId: record.id, enrollmentId: null, isDropIn: false, recordedBy: s.owner.id }, { historicalBackfill: true, status: "ABSENT" }),
    "a payment to another teacher": async (record) => paid((await attend(record, (await past()).id)).id),
    "a workbook of another teacher": (record) => sold(record, s.colleague.id, "Their book"),
  };
  return { kinds, attend, paid, sold };
}

/** One of everything a class can have, for these students: three sessions, homework, exams with an answer sheet, attendance, a payment, a workbook sold, and the teacher paid. */
export async function fullClass(prisma: PrismaClient, s: School, input: { classGroupId: string; teacherId: string; title: string; records: readonly { id: string }[] }) {
  const { classGroupId, teacherId, title, records } = input;
  const { attend, paid, sold } = elsewhere(prisma, s);
  const [last, today, next] = [await s.session(classGroupId, teacherId, -2), await s.session(classGroupId, teacherId, 0, { startTime: "00:10", endTime: "23:50" }), await s.session(classGroupId, teacherId, 3)];
  for (const session of [last, today, next]) {
    await prisma.session.update({ where: { id: session.id }, data: { studentNote: `${title} note` } });
    await prisma.notebookHomework.create({ data: scopedData(s.at.id, { sessionId: session.id, text: `${title} notebook`, givenBy: teacherId }) });
  }
  const sales = [];
  for (const record of records) {
    await paid((await attend(record, last.id)).id);
    sales.push(await sold(record, teacherId, `${title} book ${sales.length + 1}`));
  }
  const teacherMembershipId = (await prisma.membership.findFirstOrThrow({ where: { centerId: s.at.id, userId: teacherId } })).id;
  const now = Date.now();
  const hours = (count: number) => new Date(now + count * 3_600_000);
  const exams = [];
  for (const [type, from, to] of [["EXAM", -2, 3], ["EXAM", -48, -24], ["HOMEWORK", -48, 48]] as const) {
    const exam = await prisma.assessment.create({
      data: scopedData(s.at.id, {
        classGroupId, teacherMembershipId, type, status: "PUBLISHED" as const, title: `${title} ${type}`, createdByUserId: teacherId, updatedByUserId: teacherId, publishedAt: hours(-60), showScore: true,
        ...(type === "EXAM" ? { windowStart: hours(from), windowEnd: hours(to) } : { sessionId: last.id, deadline: hours(to) }),
      }),
    });
    const question = await prisma.assessmentQuestion.create({ data: scopedData(s.at.id, { assessmentId: exam.id, position: 0, text: "2 + 2?", points: 2 }) });
    await prisma.assessmentOption.create({ data: scopedData(s.at.id, { questionId: question.id, position: 0, text: "4", isCorrect: true }) });
    exams.push(exam.id);
  }
  // The closed exam has an essay: marked for everybody but the first, who waits for the teacher.
  const essay = await prisma.assessmentQuestion.create({ data: scopedData(s.at.id, { assessmentId: exams[1]!, position: 1, kind: "ESSAY" as const, text: "Explain", points: 5 }) });
  const attempts = [];
  for (const [index, record] of records.entries()) {
    const marks = index === 0 ? { gradingStatus: "PENDING" as const, autoScore: 2 } : { gradingStatus: "GRADED" as const, autoScore: 2, score: 6, gradedAt: hours(-20), gradedBy: teacherId };
    const attempt = await prisma.assessmentAttempt.create({ data: scopedData(s.at.id, { assessmentId: exams[1]!, studentProfileId: record.id, startedAt: hours(-47), lastSeenAt: hours(-46), submittedAt: hours(-46), finalisedBy: "STUDENT" as const, maxScore: 7, ...marks }) });
    await prisma.assessmentAnswer.create({ data: scopedData(s.at.id, { attemptId: attempt.id, questionId: essay.id, text: "Because", ...(index === 0 ? {} : { gradedPoints: 4, gradedAt: hours(-20), gradedBy: teacherId }) }) });
    attempts.push(attempt);
  }
  await closeSession(prisma, s.at.id, last.id, { closedBy: s.owner.id });
  return { class: classGroupId, session: last.id, today: today.id, next: next.id, exam: exams[0]!, marked: exams[1]!, homework: exams[2]!, attempt: attempts[0]!.id, workbook: sales[0]!.workbookId, sale: sales[0]!.saleId };
}

// ── Decisions 1 and 2: the same questions, about one record ─────────────────

export async function accounts(prisma: PrismaClient, check: Check, w: FamilyWorld, study: StudyCatalog) {
  console.log("\nADD7: whose record is it, asked through the teacher's number");
  await withSwitches(async () => {
    const s = await privateSchool(prisma, w, study, "acc");
    const [phone, parentPhone] = [await w.freePhone(), await w.freePhone()];
    const salma = await s.bring("Salma", phone, { parentPhone });
    const me = await w.person("salma", { phone, intent: "STUDENT" });
    const [item] = await openRecordQuestions(prisma, me.id, ON);
    check("the teacher's number asks the account \"Is this you?\" about that one record", (await w.asked(me)).join() === "acc/Salma:me" && item!.recordId === salma.id);
    check("…with the branch, the teacher by the branch's name for them, and the class", item!.branch.name === s.at.name && item!.teacher?.firstName === "Ahmed" && item!.classes.length === 1 && item!.workspace === false, json(item));
    check("the switch off: nobody is asked", (await w.asked(me, { ...ON, SIGNUP_PHONE_AUTOLINK: "false", PARENT_PHONE_AUTOLINK: "false" })).length === 0);
    const typedOnly = await w.person("typedonly", { intent: "STUDENT" });
    await prisma.user.update({ where: { id: typedOnly.id }, data: { pendingPhone: phone } });
    check("a number that is not proved asks nothing", (await w.asked(typedOnly)).length === 0);
    const helped = await w.person("other", { phone: await w.freePhone(), intent: "STUDENT" });
    check("another number asks nothing, and a direct answer about that record is refused", (await w.asked(helped)).length === 0 && !(await w.thatsMe(helped, salma)).ok && !(await w.myChild(helped, salma)).ok);

    const yes = await w.thatsMe(me, salma);
    const [mine] = await s.records({ id: salma.id });
    check("That's me: the record is theirs, still private, and the branch still has no number", yes.ok && mine!.userId === me.id && mine!.privateAt !== null && mine!.phone === null && mine!.enrollments.length === 1 && mine!.privateTeachers.length === 1);
    check("…and the teacher's own copy is as it was", (await s.copies())[0]!.phone === phone && (await s.copies())[0]!.studentProfileId === salma.id);

    // The parent.
    const dad = await w.person("dad", { phone: parentPhone, intent: "PARENT" });
    await prisma.$transaction((tx) => linkChildrenOfAccount(tx, { userId: dad.id, via: "signup" }, ON), TX);
    check("the teacher's number of the parent opens that record to them, the teacher's part only", sameJson(await partOf(prisma, dad, salma), [s.teacher.id]));
    // Teachers write the mother's number as the child's.
    const momPhone = await w.freePhone();
    const kid = await s.bring("Kareem", momPhone);
    const mom = await w.person("mom", { phone: momPhone, intent: "PARENT" });
    check("the child's number is the mother's: her parent account is asked \"Is this your child?\"", (await w.asked(mom)).join() === "acc/Kareem:child" && !(await w.thatsMe(mom, kid)).ok, (await w.asked(mom)).join());
    check("…My child opens the teacher's part of that one record", (await w.myChild(mom, kid)).ok && sameJson(await partOf(prisma, mom, kid), [s.teacher.id]) && (await partOf(prisma, mom, salma)) === null);
    const no = await w.person("no", { phone: await w.freePhone(), intent: "STUDENT" });
    const wrong = await s.bring("Nour", (await prisma.user.findUniqueOrThrow({ where: { id: no.id } })).phone!);
    check("Not me closes the question, and it stays closed", (await w.notMine(no, wrong)).ok && (await w.asked(no)).length === 0);

    // The limit of parents is the record's, whoever let them in.
    const many = await s.bring("Many", await w.freePhone(), { parentPhone: await w.freePhone(), parentAltPhone: await w.freePhone() });
    const copy = (await s.copies()).find((row) => row.studentProfileId === many.id)!;
    for (const number of [copy.parentPhone!, copy.parentAltPhone!]) {
      const parent = await w.person("two", { phone: number, intent: "PARENT" });
      await prisma.$transaction((tx) => linkChildrenOfAccount(tx, { userId: parent.id, via: "signup" }, ON), TX);
    }
    const thirdPhone = await w.freePhone();
    await edits(prisma, s.teacher.id, many, { parentPhone: thirdPhone });
    const places = await prisma.familyTeacherAccess.count({ where: { access: { studentProfileId: many.id } } });
    const third = await w.person("third", { phone: thirdPhone, intent: "PARENT" });
    await prisma.$transaction((tx) => linkChildrenOfAccount(tx, { userId: third.id, via: "signup" }, ON), TX);
    check("a number that is replaced closes for the old parent and opens for the new one: never more than two", places === 1 && sameJson(await partOf(prisma, third, many), [s.teacher.id]) && (await prisma.familyTeacherAccess.count({ where: { access: { studentProfileId: many.id } } })) === 2, String(places));

    // A number KayEdu took off somebody.
    const released = await w.freePhone();
    const before = await s.bring("Before", released);
    await w.release(released);
    const next = await w.person("next", { phone: released, intent: "STUDENT" });
    check("a number KayEdu released asks nothing on what was typed before", (await w.asked(next)).length === 0 && !(await w.thatsMe(next, before)).ok);
    const after = await s.bring("After", released);
    check("…and asks about what is typed after it", (await w.asked(next)).join() === "acc/After:me" || after.id === before.id, (await w.asked(next)).join());

    // The branch switches it off, the premium ends, the teacher leaves.
    const latePhone = await w.freePhone();
    const late = await w.person("late", { phone: latePhone, intent: "STUDENT" });
    const lateRecord = await s.bring("Late", await w.freePhone());
    await s.allow(s.teacher.id, false);
    check("the branch stopped it: a number typed now links nobody", (await edits(prisma, s.teacher.id, lateRecord, { phone: latePhone })).ok && (await w.asked(late)).length === 0);
    await s.allow(s.teacher.id, true);
    await s.pay(s.teacher.id, -1);
    const lapsed = await edits(prisma, s.teacher.id, lateRecord, { altPhone: null });
    check("without premium the copy is not changed", !lapsed.ok && lapsed.error === "premiumRequired" && (await w.asked(late)).length === 0);
    await s.pay(s.teacher.id, 30);
    await edits(prisma, s.teacher.id, lateRecord, { altPhone: await w.freePhone() });
    check("allowed and renewed: the next save of the copy lets the number ask again", (await w.asked(late)).join() === "acc/Late:me", (await w.asked(late)).join());
    await prisma.membership.updateMany({ where: { centerId: s.at.id, userId: s.teacher.id }, data: { active: false } });
    check("the teacher left the branch: their number asks nobody any more", (await w.asked(late)).length === 0 && !(await w.thatsMe(late, lateRecord)).ok);
    await prisma.membership.updateMany({ where: { centerId: s.at.id, userId: s.teacher.id }, data: { active: true } });

    // Two teachers brought the same student.
    await s.allow(s.colleague.id, true);
    await s.pay(s.colleague.id, 30);
    const shared = await w.freePhone();
    const both = await s.bring("Both", shared);
    await s.bring("Both", shared, {}, s.colleague, { kind: "class", id: s.theirs.id });
    const owner = await w.person("both", { phone: shared, intent: "STUDENT" });
    check("two teachers brought the same student: neither one's number links anybody", (await s.records({ firstName: "Both" })).length === 1 && (await w.asked(owner)).length === 0 && !(await w.thatsMe(owner, both)).ok);

    // The center's own answer at the same moment as the student's.
    for (const round of [1, 2, 3]) {
      const number = await w.freePhone();
      const record = await s.bring(`Race${round}`, number);
      const student = await w.person(`race${round}`, { phone: number, intent: "STUDENT" });
      const contact = { email: null, phone: number, altPhone: null, parentFirstName: null, parentLastName: null, parentFirstNameAr: null, parentLastNameAr: null, parentPhone: null, parentAltPhone: null };
      const [answer, given] = await Promise.allSettled([w.thatsMe(student, record), giveBranchContact(prisma, { centerId: s.at.id, studentProfileId: record.id, actorUserId: s.owner.id, contact })]);
      const [row] = await s.records({ id: record.id });
      const settled = row!.userId === student.id || (await w.asked(student)).join() === `acc/Race${round}:me`;
      check(`the center types the number while the student presses That's me (${round}): one record, and it is theirs or still asked about`, settled && answer.status === "fulfilled" && (row!.phone === number) === (given.status === "fulfilled" && given.value.ok), json([answer, given, row!.phone !== null]));
    }
  });
}

// ── Decision 3: the attacks, with this teacher as the attacker ──────────────

export async function attacks(prisma: PrismaClient, check: Check, w: FamilyWorld, study: StudyCatalog) {
  console.log("\nADD7: a teacher types a number of their own, to reach what is not theirs");
  await withSwitches(async () => {
    const s = await privateSchool(prisma, w, study, "att");
    const { kinds } = elsewhere(prisma, s);
    let number = 0;
    const attacker = async (intent: "STUDENT" | "PARENT") => w.person(`evil${(number += 1)}`, { phone: await w.freePhone(), intent });
    const phoneOf = async (person: Person) => (await prisma.user.findUniqueOrThrow({ where: { id: person.id } })).phone!;

    // The risk that stays (decision 3): while everything is the teacher's, the number is believed.
    const alone = await s.bring("Alone", await w.freePhone());
    const [believed, father] = [await attacker("STUDENT"), await attacker("PARENT")];
    await edits(prisma, s.teacher.id, alone, { phone: await phoneOf(believed), parentPhone: await phoneOf(father) });
    check("while everything on the record is the teacher's, their number is asked about and opens their part (the risk that stays)", (await w.asked(believed)).join() === "att/Alone:me" && sameJson(await partOf(prisma, father, alone), [s.teacher.id]));

    for (const [what, join] of Object.entries(kinds)) {
      const name = `Kid${(number += 1)}`;
      const [realPhone, realParent] = [await w.freePhone(), await w.freePhone()];
      const kid = await s.bring(name, realPhone, { parentPhone: realParent });
      const real = await w.person("real", { phone: realPhone, intent: "STUDENT" });
      const asked = (await w.asked(real)).length;
      await join(kid);
      const [student, parent, chosen] = [await attacker("STUDENT"), await attacker("PARENT"), await attacker("STUDENT")];
      const answers = [
        await edits(prisma, s.teacher.id, kid, { phone: await phoneOf(student), parentPhone: await phoneOf(parent) }, "sameStudent"),
        await edits(prisma, s.teacher.id, kid, { phone: await phoneOf(chosen) }, "wrongPerson"),
      ];
      await prisma.$transaction((tx) => linkChildrenOfAccount(tx, { userId: parent.id, via: "signup" }, ON), TX);
      const reached = [
        (await w.asked(student)).length, (await w.asked(chosen)).length, (await w.asked(parent)).length,
        (await w.thatsMe(student, kid)).ok, (await w.thatsMe(chosen, kid)).ok, (await w.myChild(parent, kid)).ok, (await w.myChild(chosen, kid)).ok, (await partOf(prisma, parent, kid)) !== null,
      ];
      check(`${what}: from then on the teacher's number asks and opens nothing, new or old`, asked === 1 && answers.every((answer) => answer.ok) && reached.every((value) => value === 0 || value === false) && (await w.asked(real)).length === 0 && (await prisma.studentProfile.findUniqueOrThrow({ where: { id: kid.id } })).userId === kid.userId, json([asked, answers, reached]));
    }

    // The number changed first, the student joined somebody else, and only then the attacker answers.
    const target = await s.bring("Target", await w.freePhone());
    const [first, parent] = [await attacker("STUDENT"), await attacker("PARENT")];
    await edits(prisma, s.teacher.id, target, { phone: await phoneOf(first), parentPhone: await phoneOf(parent) });
    const open = (await w.asked(first)).length;
    await s.enrol(target, s.theirs.id);
    check("changed while only theirs, then the student joins another class, and only then \"That's me\": refused", open === 1 && !(await w.thatsMe(first, target)).ok && (await w.asked(first)).length === 0);
    check("…and the parent of that number still sees the teacher's part only", sameJson(await partOf(prisma, parent, target), [s.teacher.id]));
    const own = await w.freePhone();
    await giveBranchContact(prisma, { centerId: s.at.id, studentProfileId: target.id, actorUserId: s.owner.id, contact: { email: null, phone: own, altPhone: null, parentFirstName: null, parentLastName: null, parentFirstNameAr: null, parentLastNameAr: null, parentPhone: null, parentAltPhone: null } });
    const honest = await w.person("honest", { phone: own, intent: "STUDENT" });
    check("the branch's own number links her, as every student of the branch", (await w.asked(honest)).join() === "att/Target:me" && (await w.thatsMe(honest, target)).ok);
    await edits(prisma, s.teacher.id, target, { phone: await phoneOf(first) }, "wrongPerson");
    check("…and the teacher's \"Wrong person\" does not take her account off it", (await prisma.studentProfile.findUniqueOrThrow({ where: { id: target.id } })).userId === honest.id);

    // "Wrong person" while everything is theirs, and after.
    const linkedPhone = await w.freePhone();
    const linked = await s.bring("Linked", linkedPhone);
    const account = await w.person("linked", { phone: linkedPhone, intent: "STUDENT" });
    await w.thatsMe(account, linked);
    const off = await edits(prisma, s.teacher.id, linked, { phone: await w.freePhone() }, "wrongPerson");
    check("\"Wrong person\" while only theirs: the record comes off the account, and the branch's trail says so", off.ok && (await prisma.studentProfile.findUniqueOrThrow({ where: { id: linked.id } })).userId !== account.id && (await s.audits(["student.private.unlink"])).length === 1);
    const again = await s.bring("Stays", linkedPhone);
    const stays = (await s.records({ id: again.id }))[0]!;
    await w.thatsMe(account, stays);
    await s.enrol(stays, s.theirs.id);
    const after = await edits(prisma, s.teacher.id, stays, { phone: await w.freePhone() }, "wrongPerson");
    check("…after she joined another class: the same answer, and the account keeps it", sameJson(after, off) && (await prisma.studentProfile.findUniqueOrThrow({ where: { id: stays.id } })).userId === account.id && (await s.audits(["student.private.unlink"])).length === 1, json(after));

    // Somebody else's copy, by its id.
    const [copy] = await s.copies();
    const stolen = [await editOwnContact(prisma, { teacherUserId: s.colleague.id, id: copy!.id, contact: { ...copy!, phone: await w.freePhone() }, choice: "sameStudent", perHour: 3 }), await deleteOwnContact(prisma, { teacherUserId: s.colleague.id, id: copy!.id })];
    check("another teacher changes or deletes nobody's copy but their own", !stolen[0]!.ok && (await prisma.teacherStudentContact.findUnique({ where: { id: copy!.id } }))?.phone === copy!.phone, json(stolen));
    const spun = await s.bring("Spun", await w.freePhone());
    const limits = [];
    for (let turn = 0; turn < 4; turn += 1) limits.push(await edits(prisma, s.teacher.id, spun, { phone: await w.freePhone() }));
    check("three new numbers an hour for one student, then the wait is said", limits.slice(0, 3).every((answer) => answer.ok) && !limits[3]!.ok && limits[3]!.error === "tooManyPhoneChanges", json(limits));
    const trail = await prisma.auditLog.findMany({ where: { action: { startsWith: "teacher.contact." }, actorUserId: s.teacher.id } });
    check("a change of a copy is on no branch's trail, and holds no number", trail.length > 0 && trail.every((row) => row.centerId === null) && !/\+?20?1\d{8,}/.test(json(trail.map((row) => [row.before, row.after]))));
  });
}

// ── Decision 3: the parent who came through the teacher's number ────────────

const PARENT = "app/[locale]/(parent)/parent";
/** Which record each `[segment]` of a parent page is: one of the teacher's, one of somebody else's. A page with a new one fails here until it is said. */
const PARENT_SEGMENTS: Record<string, "class" | "session" | "exam"> = { classId: "class", sessionId: "session", id: "exam" };

export async function onlyHisPart(prisma: PrismaClient, check: Check, w: FamilyWorld, study: StudyCatalog, parentPages: readonly string[]) {
  console.log("\nADD7: a parent who came through the teacher's number, on every page of the parent portal");
  await withSwitches(async () => {
    const s = await privateSchool(prisma, w, study, "part");
    const word = "Physicssecret";
    const own = "Mathsown";
    const subject = await prisma.catalogSubject.create({ data: { nameEn: `${w.run} ${word}`, nameAr: `${w.run} ${word}` } });
    const mineSubject = await prisma.catalogSubject.create({ data: { nameEn: `${w.run} ${own}`, nameAr: `${w.run} ${own}` } });
    await prisma.classGroup.update({ where: { id: s.theirs.id }, data: { subjectId: subject.id } });
    await prisma.classGroup.update({ where: { id: s.mine.id }, data: { subjectId: mineSubject.id } });
    await prisma.membership.updateMany({ where: { centerId: s.at.id, userId: s.colleague.id }, data: { firstName: `Mr${word}`, lastName: "Other", firstNameAr: `Mr${word}`, lastNameAr: "Other" } });

    const parentPhone = await w.freePhone();
    const dad = await w.person("partdad", { phone: parentPhone, intent: "PARENT" });
    const salma = await s.bring("Salma", await w.freePhone(), { parentPhone });
    check("fixture: the teacher's number opened their part", sameJson(await partOf(prisma, dad, salma), [s.teacher.id]));
    await s.enrol(salma, s.theirs.id);
    await prisma.enrollment.updateMany({ where: { centerId: s.at.id }, data: { activeSince: new Date(Date.now() - 20 * DAY), enrolledAt: new Date(Date.now() - 20 * DAY) } });

    const busy = (classGroupId: string, teacherId: string, title: string) => fullClass(prisma, s, { classGroupId, teacherId, title, records: [salma] });
    const ours = await busy(s.mine.id, s.teacher.id, own);
    const theirs = await busy(s.theirs.id, s.colleague.id, word);

    const segments = (file: string) => [...file.matchAll(/\[(\w+)\]/g)].map((match) => match[1]!).filter((name) => name !== "locale");
    const unknown = parentPages.filter((file) => segments(file).some((name) => !PARENT_SEGMENTS[name]));
    check(`every parent page's address is known to this test (${parentPages.length} pages)`, parentPages.length >= 9 && unknown.length === 0, unknown.join());
    const at = (file: string, from: typeof ours) => Object.fromEntries(segments(file).map((name) => [name, from[PARENT_SEGMENTS[name]!]]));
    const search: Record<string, string>[] = [{}, { child: salma.id }];
    const month = (offset: number) => new Date(Date.now() + offset * DAY).toISOString().slice(0, 7);
    const requests = parentPages.filter((file) => !unknown.includes(file)).flatMap((file) => [
      ...(["en", "ar"] as const).flatMap((locale) => search.map((query): PageRequest => ({ file, userId: dad.id, locale, params: at(file, ours), search: { ...query, ...(file.includes("calendar") ? { month: month(0) } : {}) } }))),
      ...(segments(file).length > 0 ? search.map((query): PageRequest => ({ file, userId: dad.id, params: at(file, theirs), search: query })) : []),
    ]);
    const got = pageOutputs(requests).map((row, index) => ({ ...row, request: requests[index]!, other: segments(requests[index]!.file).length > 0 && !sameJson(requests[index]!.params, at(requests[index]!.file, ours)) }));
    const label = (row: (typeof got)[number]) => `${row.request.file.replace("app/[locale]/", "")}${row.other ? " (theirs)" : ""}`;
    const hidden = [word, s.theirs.id, theirs.session, theirs.today, theirs.next, theirs.exam, theirs.marked, theirs.homework, theirs.sale];
    const leaks = got.flatMap((row) => hidden.filter((text) => row.output.includes(text) && !(row.other && Object.values(row.request.params ?? {}).includes(text))).map((text) => `${label(row)}: ${text}`));
    check(`on ${got.length} openings, not a word of the other teacher's class: no session, mark, payment, homework or name`, leaks.length === 0, [...new Set(leaks)].join(" | "));
    const closed = got.filter((row) => row.other && !row.stopped.includes("notFound"));
    check("another teacher's class, session or exam, by its address: not found", closed.length === 0, closed.map((row) => `${label(row)} ${row.stopped.join()}`).join(" | "));
    // A page of one thing wants its child named; without it, "not found".
    const broken = got.filter((row) => !row.other && row.request.search?.child && row.stopped.length > 0);
    check("their own part opens on every page", broken.length === 0, broken.map((row) => `${label(row)} ${row.stopped.join()}`).join(" | "));
    const said = (part: string) => got.some((row) => !row.other && row.request.file.includes(part) && row.output.includes(own));
    check("…and is really there: the home, the classes, the session, the exams, the performance", ["parent/page.tsx", "classes/page.tsx", "[sessionId]", "assessments/page.tsx", "calendar"].every(said), json(["parent/page.tsx", "classes/page.tsx", "[sessionId]", "assessments/page.tsx", "calendar"].filter((part) => !said(part))));

    // The bell.
    await prisma.user.update({ where: { id: dad.id }, data: { createdAt: new Date(Date.now() - 30 * DAY) } });
    const bell = () => prisma.notification.findMany({ where: { userId: dad.id, centerId: s.at.id }, select: { kind: true, payload: true } });
    const quiet = (await bell()).length;
    await cancelSession(prisma, s.at.id, theirs.next);
    const afterTheirs = (await bell()).length;
    await cancelSession(prisma, s.at.id, ours.next);
    const rang = await bell();
    check("a cancelled session of the other teacher rings nobody of this parent's; one of theirs does", afterTheirs === quiet && rang.length === quiet + 1 && !json(rang).includes(s.theirs.id), json([quiet, afterTheirs, rang.length]));

    // The same parent, once the branch writes the number itself.
    await giveBranchContact(prisma, { centerId: s.at.id, studentProfileId: salma.id, actorUserId: s.owner.id, contact: { email: null, phone: null, altPhone: null, parentFirstName: null, parentLastName: null, parentFirstNameAr: null, parentLastNameAr: null, parentPhone, parentAltPhone: null } });
    check("the branch types the same number itself: now the whole record is open", (await partOf(prisma, dad, salma)) === "all");
  });
}
export const PARENT_FOLDERS = [PARENT, "app/[locale]/(print)/parent"] as const;

// ── Decisions 6 and 7: becoming the center's ────────────────────────────────

type Discover = { reserveClassAction: Action };
type Students = { createStudentAction: Action; updateStudentAction: Action; giveContactAction: Action; searchStudentsTypeAheadAction: (query: string) => Promise<{ id: string }[]> };

export async function becoming(prisma: PrismaClient, check: Check, w: FamilyWorld, study: StudyCatalog) {
  console.log("\nADD7: the three ways a private student becomes the center's");
  await withSwitches(async () => {
    const s = await privateSchool(prisma, w, study, "bec");
    const helper = await w.person("bec-helper");
    const link = await prisma.teacherAssistant.create({ data: { teacherUserId: s.teacher.id, assistantUserId: helper.id, preset: "CO_TEACHER", grants: { create: ["classes.view", "sessions.view", "students.phones"].map((permission) => ({ permission })) } } }).catch(() => null);
    const students = await realActions<Students>(`${C}/students/actions.ts`);
    const classes = await realActions<{ enrollStudentAction: Action }>(`${C}/classes/actions.ts`);
    const discover = await realActions<Discover>("app/[locale]/(student)/student/discover/actions.ts");
    const local = (value: string) => value.replace("+20", "0");
    const staff = (action: Action, fields: Record<string, string | null>, as = s.owner) => {
      signIn(as.id, s.at.id);
      return action({}, form({ locale: "en", ...fields }));
    };
    const give = (record: { id: string }, fields: Record<string, string | null>, as = s.owner) => staff(students.giveContactAction, { studentProfileId: record.id, ...fields }, as);
    const one = async (record: { id: string }) => (await s.records({ id: record.id }))[0]!;

    /** Everything the teacher and the assistant read about one student: the class, the student, the session, their own list, the bell. */
    const T = "app/[locale]/(teacher)/teacher";
    const lesson = await s.session(s.mine.id, s.teacher.id, 2);
    const theyRead = (record: { id: string }, who = s.teacher, klass = s.mine.id): string => {
      const pages: PageRequest[] = [
        { file: `${T}/classes/[id]/page.tsx`, userId: who.id, params: { id: klass } },
        { file: `${T}/students/[id]/page.tsx`, userId: who.id, params: { id: record.id } },
        { file: `${T}/students/page.tsx`, userId: who.id },
        { file: `${T}/students/private/page.tsx`, userId: who.id },
        { file: "app/[locale]/notifications/page.tsx", userId: who.id },
        ...(who === s.teacher ? [{ file: `${T}/sessions/[id]/page.tsx`, userId: who.id, params: { id: lesson.id } }] : []),
        ...(who === s.teacher && link ? [{ file: "app/[locale]/(assistant)/assistant/[teacherId]/classes/[id]/page.tsx", userId: helper.id, params: { teacherId: s.teacher.id, id: klass } }] : []),
      ];
      return pageOutputs(pages).map((row) => row.output + row.stopped.join()).join("\n");
    };
    const ring = (userId: string) => prisma.notification.count({ where: { userId } });

    // (a) Staff type a contact and confirm.
    const [hers, dads] = [await w.freePhone(), await w.freePhone()];
    const sara = await s.bring("Sara", hers, { parentPhone: dads });
    const [before, rang] = [theyRead(sara), await ring(s.teacher.id)];
    const [centers, notIt] = [await w.freePhone(), await w.freePhone()];
    const refused = [await give(sara, { phone: local(centers) }), await give(sara, { given: "on" }), await give(sara, { phone: "12", given: "on" })];
    check("(a) without \"they gave it to us\", without a contact, or with a wrong number: nothing changes", refused.every((answer) => answer.fieldErrors !== undefined) && (await one(sara)).privateAt !== null, json(refused.map(said)));
    const direct = await give(sara, { phone: local(centers), given: "on" }, s.colleague);
    check("…nor by a direct call of somebody who may not", direct.error === "forbidden" && (await one(sara)).privateAt !== null);
    const saved = await give(sara, { phone: local(centers), given: "on" });
    const now = await one(sara);
    check("(a) typed and confirmed: the center's own student, with the center's number, class and code as before", saved.status === "saved" && now.privateAt === null && now.privateEndedAt !== null && now.phone === centers && now.parentPhone === null && now.studentCode === sara.studentCode && now.enrollments.length === 1 && now.privateTeachers.length === 0, said(saved));
    check("…the app gave the center nothing of the teacher's, and does not say whether it is the same", !holds(json({ ...now, teacherStudentContacts: null }), hers) && !holds(json({ ...now, teacherStudentContacts: null }), dads) && sameJson(Object.keys(saved), ["status"]));
    check("(7) the teacher and their assistant read word for word what they read before, and no notice rings", theyRead(sara) === before && (await ring(s.teacher.id)) === rang);
    const row = (await s.audits(["student.private.end"]))[0]!;
    check("…one row on the branch's trail, with no number", row.entityId === sara.id && !/\d{6,}/.test(json([row.before, row.after]).replaceAll(sara.id, "")), json(row.after));
    const twice = await give(sara, { phone: local(notIt), given: "on" });
    check("pressed again from a page left open: said so, and nothing is written over", twice.status !== "saved" || (await one(sara)).phone === centers, said(twice));
    const cleared = await staff(students.updateStudentAction, { studentProfileId: sara.id, firstName: "Sara", lastName: "Private", firstNameAr: "سلمى", lastNameAr: "خاص", phone: "", gradeId: study.g1, educationSystemId: study.american });
    check("(7) the center deletes its number later: she does not become private again", !cleared.error && !cleared.fieldErrors && (await one(sara)).phone === null && (await one(sara)).privateAt === null, said(cleared));

    // (b) A new student with the number of a private one.
    const [shared, brothers] = [await w.freePhone(), await w.freePhone()];
    const laila = await s.bring("Laila", shared);
    const create = (first: string, phone: string, more: Record<string, string> = {}, mutationId = randomUUID()) =>
      staff(students.createStudentAction, { firstName: first, lastName: "New", firstNameAr: "ليلى", lastNameAr: "جديدة", phone: local(phone), gradeId: study.g1, educationSystemId: study.american, mutationId, ...more });
    const asks = (await create("Laila", shared)) as { status?: string; samePerson?: { phone: string; people: { studentProfileId: string; name: string; code: string }[] } };
    check("(b) a new student with her number: \"Is it the same person?\", with her name and code, and nobody is made", asks.status === "samePerson" && sameJson(asks.samePerson!.people, [{ studentProfileId: laila.id, name: "Laila Private", code: laila.studentCode }]) && (await s.records({ lastName: "New" })).length === 0, json(asks));
    const searched = await Promise.all([staff(async () => ({ status: json(await students.searchStudentsTypeAheadAction(local(shared))) }), {}), staff(async () => ({ status: json(await students.searchStudentsTypeAheadAction(local(brothers))) }), {})]);
    check("…never while somebody is only searching", searched.every((answer) => answer.status === "[]"));
    const lies = [await create("Laila", shared, { samePerson: sara.id, samePersonPhone: shared }), await create("Laila", shared, { samePerson: laila.id, samePersonPhone: brothers }), await create("Laila", brothers, { samePerson: laila.id, samePersonPhone: brothers })];
    check("…an answer that names another student, or was given for another number, joins nobody to her", (await one(laila)).privateAt !== null && lies[0]!.status !== "created" && (lies[1] as { status?: string }).status === "samePerson" && lies[2]!.status !== "created", json(lies));
    const mutation = randomUUID();
    const yes = await create("Laila", shared, { samePerson: laila.id, samePersonPhone: shared }, mutation);
    const same = await one(laila);
    check("(b) yes: her one record goes on, code, class and history, with the number the desk typed", said(yes) === "created" && same.phone === shared && same.privateAt === null && same.studentCode === laila.studentCode && same.enrollments.length === 1 && (await s.records({ lastName: "New" })).length === 0, json(yes));
    await create("Laila", shared, { samePerson: laila.id, samePersonPhone: shared }, mutation);
    check("…the same form sent twice changes nothing more", (await s.audits(["student.private.end"])).filter((item) => item.entityId === laila.id).length === 1 && (await s.records({ phone: shared })).length === 1);
    const omar = await s.bring("Omar", brothers);
    const brother = await create("Ziad", brothers, { samePerson: "no", samePersonPhone: brothers });
    const [ziad] = await s.records({ lastName: "New" });
    check("(b) her brother with the same number: No, and he is a student of his own; Omar stays private", said(brother) === "created" && ziad!.firstName === "Ziad" && ziad!.phone === brothers && ziad!.id !== omar.id && (await one(omar)).privateAt !== null, json(brother));

    // Look-alikes: a name, or her parent's number, never asks (own number only, D-ADD7).
    const hala = await s.bring("Hala", await w.freePhone(), { parentPhone: await w.freePhone() });
    const copyOf = async (record: { id: string }) => (await s.copies()).find((copy) => copy.studentProfileId === record.id)!;
    const [alikeName, byParent] = [await create("Hala", await w.freePhone()), await create("Mother", (await copyOf(hala)).parentPhone!)];
    check("(b) the same name, or her parent's number typed as a student's: an ordinary new student, and no question", said(alikeName) === "created" && said(byParent) === "created" && (await one(hala)).privateAt !== null, json([alikeName, byParent]));

    // The same question where a new student is added at a session, and in the Excel file.
    const [atSession, inFile, twinInFile] = [await w.freePhone(), await w.freePhone(), await w.freePhone()];
    const [rana, yara, tamer] = [await s.bring("Rana", atSession), await s.bring("Yara", inFile), await s.bring("Tamer", twinInFile)];
    const door = await s.session(s.theirs.id, s.colleague.id, 0, { startTime: "00:20", endTime: "23:40" });
    const sessions = await realActions<{ addNewAttendeeAction: Action }>(`${C}/sessions/actions.ts`);
    const walkIn = (more: Record<string, string> = {}) =>
      staff(sessions.addNewAttendeeAction, { sessionId: door.id, firstName: "Rana", lastName: "Walkin", firstNameAr: "رنا", lastNameAr: "جديدة", phone: local(atSession), gradeId: study.g1, educationSystemId: study.american, joinAs: "session", mutationId: randomUUID(), ...more });
    const stops = await walkIn();
    check("(b) added at a session with her number: asked first, and nobody is made or let in", said(stops) === "samePerson" && (await s.records({ lastName: "Walkin" })).length === 0 && (await prisma.sessionAttendee.count({ where: { sessionId: door.id } })) === 0, said(stops));
    const goes = await walkIn({ samePerson: rana.id, samePersonPhone: atSession });
    const joined = await one(rana);
    check("…yes: her own record is added to the session, and is the center's from now on", !goes.error && !goes.fieldErrors && joined.privateAt === null && joined.phone === atSession && (await s.records({ lastName: "Walkin" })).length === 0 && (await prisma.sessionAttendee.count({ where: { sessionId: door.id, studentProfileId: rana.id } })) === 1, json(goes));

    const lists = await importLists(prisma, s.at.id);
    const texts = { headers: Object.fromEntries(STUDENT_COLUMNS.map((column) => [column.key, { en: column.key, ar: column.key }])) } as never;
    const line = (row: number, firstName: string, phone: string) => ({ row, values: Object.fromEntries(STUDENT_COLUMNS.map((column) => [column.key, ({ firstName, lastName: "Excel", firstNameAr: "ليلى", lastNameAr: "جديدة", phone: local(phone), grade: `${w.run} G1`, educationSystem: `${w.run} American` } as Record<string, string>)[column.key] ?? ""])) });
    const file = [line(2, "Yara", inFile), line(3, "Tamers", twinInFile), line(4, "Fresh", await w.freePhone())];
    const read = (answers?: Map<number, string>) => analyseImport(prisma, { kind: "students", centerId: s.at.id, actorUserId: s.owner.id, locale: "en", rows: file, texts, lists, ...(answers ? { answers } : {}) });
    const preview = await read();
    check("(b) in the Excel file: each such row is a question with her name and code, the others go on", sameJson(preview.questions.map((item) => [item.row, item.people.map((person) => person.code)]), [[2, [yara.studentCode]], [3, [tamer.studentCode]]]) && sameJson(preview.valid.map((item) => item.row), [4]), json([preview.questions, preview.valid, preview.errors]));
    await writeImport(prisma, { kind: "students", centerId: s.at.id, actorUserId: s.owner.id, locale: "en", analysis: await read(new Map([[2, tamer.id], [3, "somebody"]])) });
    check("…an answer that names another student, or nonsense, joins nobody", (await one(yara)).privateAt !== null && (await one(tamer)).privateAt !== null && (await s.records({ lastName: "Excel" })).length === 1);
    file.pop();
    await writeImport(prisma, { kind: "students", centerId: s.at.id, actorUserId: s.owner.id, locale: "en", analysis: await read(new Map([[2, yara.id], [3, "no"]])) });
    const excel = await s.records({ lastName: "Excel" });
    check("…yes: her record goes on with the file's number; no: a student of its own", (await one(yara)).privateAt === null && (await one(yara)).phone === inFile && (await one(tamer)).privateAt !== null && sameJson(excel.map((item) => item.firstName).sort(), ["Fresh", "Tamers"]), json(excel.map((item) => item.firstName)));

    // Staff put a private student in another teacher's class: no number moves by itself.
    const dina = await s.bring("Dina", await w.freePhone());
    const enrolled = (await staff(classes.enrollStudentAction, { classGroupId: s.theirs.id, studentProfileId: dina.id })) as { status?: string; askNumber?: { studentProfileId: string; name: string } };
    check("staff enrol a private student with another teacher: enrolled, still private, and the window asks for a number", enrolled.status === "created" && enrolled.askNumber?.studentProfileId === dina.id && (await one(dina)).privateAt !== null && (await one(dina)).phone === null, json(enrolled));
    const again = await s.klass(s.teacher.id);
    const his = (await staff(classes.enrollStudentAction, { classGroupId: again.id, studentProfileId: omar.id })) as { askNumber?: unknown };
    check("…not for another class of the teacher who brought them", his.askNumber === undefined);

    // (c) Her own request to another teacher.
    const herPhone = await w.freePhone();
    const mona = await s.bring("Mona", herPhone);
    const account = await w.person("mona", { first: "Mona", phone: herPhone, intent: "STUDENT" });
    await prisma.user.update({ where: { id: account.id }, data: { gradeId: study.g1, educationSystemId: study.american, emailVerifiedAt: new Date() } });
    await w.thatsMe(account, mona);
    const quiet = theyRead(mona);
    const request = (classGroupId: string, more: Record<string, string> = {}) => {
      signIn(account.id, s.at.id);
      return discover.reserveClassAction({}, form({ locale: "en", centerId: s.at.id, classGroupId, ...more }));
    };
    const more = await s.klass(s.teacher.id);
    const sameTeacher = await request(more.id);
    check("(c) she joins another class of the same teacher: nothing is asked, and nothing given", sameTeacher.status === "enrolled" && (await one(mona)).privateAt !== null, said(sameTeacher));
    const seenAfterOwn = theyRead(mona);
    const wait = (await request(s.theirs.id)) as { error?: string; number?: string };
    check("(c) she asks another teacher: told first that the center gets her number, and nothing is written yet", wait.error === "numberAsk" && typeof wait.number === "string" && (await s.seats(mona, s.theirs.id)) === 0 && (await one(mona)).privateAt !== null, json(wait));
    const unasked = await prisma.$transaction((tx) => reserveOrEnroll(tx, { centerId: s.at.id, classGroupId: s.theirs.id, studentUserId: account.id }), TX);
    check("…and the writer itself refuses without the answer, whoever calls it", !unasked.ok && unasked.error === "numberAsk" && (await s.seats(mona, s.theirs.id)) === 0, json(unasked));
    const went = await request(s.theirs.id, { numberOk: "true" });
    const theCenters = await one(mona);
    check("(c) she goes on: enrolled, and her own number and email are the center's, as at every branch she joins", went.status === "enrolled" && theCenters.privateAt === null && theCenters.phone === herPhone && theCenters.email === account.email, json([went, theCenters.phone === herPhone]));
    check("(7) her teacher reads word for word what they read before", theyRead(mona) === seenAfterOwn && quiet !== "", "");

    // Two private teachers of one student.
    await s.allow(s.colleague.id, true);
    await s.pay(s.colleague.id, 30);
    const bothPhone = await w.freePhone();
    const both = await s.bring("Both", bothPhone);
    await s.bring("Both", bothPhone, {}, s.colleague, { kind: "class", id: s.theirs.id });
    const [one1, two1, bells] = [theyRead(both), theyRead(both, s.colleague, s.theirs.id), [await ring(s.teacher.id), await ring(s.colleague.id)]];
    check("two teachers brought her: neither page names the other", !one1.includes(s.colleague.id) && !two1.includes("Ahmed Teacher bec"));
    await give(both, { phone: local(await w.freePhone()), given: "on" });
    check("(7) she becomes the center's: neither is told, both read the same as before, word for word", (await one(both)).privateAt === null && theyRead(both) === one1 && theyRead(both, s.colleague, s.theirs.id) === two1 && sameJson(bells, [await ring(s.teacher.id), await ring(s.colleague.id)]));
  });
}

// ── Decision 8: the Students page, many at once ─────────────────────────────

type Bulk = { previewStudentBulkAction: (input: unknown) => Promise<{ plan?: Record<string, unknown>; error?: string }>; runStudentBulkAction: Action };

/** UP2: what the deactivated ones still leave; here they were taken out of their classes first. */
const NOTHING_LEFT = { classes: 0, sessions: 0, requests: 0 };

export async function together(prisma: PrismaClient, check: Check, w: FamilyWorld, study: StudyCatalog) {
  console.log("\nADD7: the center's Students page, filtered, and many at once");
  const s = await privateSchool(prisma, w, study, "bulk");
  const far = await privateSchool(prisma, w, study, "bulkfar");
  const { attend, paid, sold } = elsewhere(prisma, s);
  const bulk = await realActions<Bulk>(`${C}/students/bulk-actions.ts`);
  const second = await s.klass(s.teacher.id);
  const mixed = {
    new: await s.student("Newone"), attended: await s.student("Attended"), paid: await s.student("Paid"), booked: await s.student("Booked"),
    bought: await s.student("Bought"), shared: await s.student("Shared"), private: await s.bring("Privateone", await w.freePhone()), off: await s.student("Off"),
  };
  const outside = await s.student("Outside");
  for (const [name, record] of Object.entries(mixed)) if (name !== "private") await s.enrol(record, s.mine.id);
  await s.enrol(mixed.shared, s.theirs.id);
  await s.enrol(mixed.new, second.id);
  await s.enrol(outside, s.theirs.id);
  await prisma.enrollment.updateMany({ where: { studentProfileId: mixed.off.id }, data: { status: "REMOVED" } });
  const [first, other] = [await s.session(s.mine.id, s.teacher.id, -3), await s.session(s.mine.id, s.teacher.id, -5)];
  await attend(mixed.attended, first.id);
  await paid((await attend(mixed.paid, other.id)).id);
  await sold(mixed.bought, s.teacher.id, "Bulk book");
  const account = await w.person("booked", { phone: await w.freePhone(), intent: "STUDENT" });
  await prisma.studentProfile.update({ where: { id: mixed.booked.id }, data: { userId: account.id } });
  await prisma.sessionBooking.create({ data: scopedData(s.at.id, { sessionId: (await s.session(s.mine.id, s.teacher.id, 4)).id, studentId: account.id, status: "CANCELLED" as const, cancelledAt: new Date(), cancelReason: "STUDENT" as const }) });

  // The filters, on the page itself.
  const page = (search: Record<string, string>, userId = s.owner.id) => pageOutputs([{ file: `${C}/students/page.tsx`, userId, search }])[0]!;
  const names = ["Newone", "Attended", "Paid", "Booked", "Bought", "Shared", "Privateone", "Off", "Outside"];
  const shown = (output: string) => names.filter((name) => output.includes(`"name":"${name} `)).sort();
  const [byTeacher, byClass, byPrivate, both, stale, none] = [page({ teacher: s.teacher.id }), page({ class: s.theirs.id }), page({ private: "1" }), page({ teacher: s.teacher.id, class: second.id }), page({ teacher: far.teacher.id, class: far.mine.id }), page({})];
  check("Teacher: who is in a class of theirs now", sameJson(shown(byTeacher.output), ["Attended", "Booked", "Bought", "Newone", "Paid", "Privateone", "Shared"]), json([byTeacher.stopped, shown(byTeacher.output)]));
  check("Class: who is in that one", sameJson(shown(byClass.output), ["Outside", "Shared"]), json(shown(byClass.output)));
  check("Private students: only them", sameJson(shown(byPrivate.output), ["Privateone"]), json(shown(byPrivate.output)));
  check("a teacher and one of their classes together", sameJson(shown(both.output), ["Newone"]), json(shown(both.output)));
  check("another branch's teacher and class filter nothing, and show nothing of it", sameJson(shown(stale.output), shown(none.output)) && shown(none.output).length === names.length && !stale.output.includes("bulkfar"), json(shown(stale.output)));
  check("the ticks are there only with one of the three on, and the page turns keep the filter in the address", /"acts":\["remove","deactivate","delete"\]/.test(byTeacher.output) && /"acts":\["deactivate","delete"\]/.test(byPrivate.output) && !/"acts":\[/.test(none.output) && /"name":"teacher"|teacher=/.test(byTeacher.output));
  const reception = await w.person("bulk-desk");
  await prisma.membership.create({ data: scopedData(s.at.id, { userId: reception.id, role: "RECEPTIONIST", joinedAt: new Date(), firstName: "Desk", lastName: "One" }) });
  check("the desk is offered what the desk may do to one student", /"acts":\["deactivate"\]/.test(page({ class: s.mine.id }, reception.id).output));

  const ids = (records: { id: string }[]) => records.map((record) => record.id).join(",");
  const everybody = [...Object.values(mixed), outside];
  const fields = (act: string, records: { id: string }[], more: Record<string, string> = {}) => ({ locale: "en", act, ids: ids(records), teacherUserId: "", classGroupId: "", ...more });
  const plan = (input: Record<string, string>, as: { id: string } = s.owner, centerId = s.at.id) => { signIn(as.id, centerId); return bulk.previewStudentBulkAction(input); };
  const run = (input: Record<string, string>, as: { id: string } = s.owner, centerId = s.at.id) => { signIn(as.id, centerId); return bulk.runStudentBulkAction({}, form(input)); };
  const snapshot = () => prisma.studentProfile.findMany({ where: { centerId: { in: [s.at.id, far.at.id] } }, select: { id: true, active: true, enrollments: { select: { classGroupId: true, status: true }, orderBy: { classGroupId: "asc" } } }, orderBy: { id: "asc" } });

  // Who may, and what is refused.
  const start = await snapshot();
  const refused = [
    await run(fields("remove", everybody, { classGroupId: s.mine.id }), reception), await run(fields("delete", everybody, { classGroupId: s.mine.id }), reception),
    await run(fields("deactivate", everybody), s.colleague), await run(fields("remove", everybody)), await run({ ...fields("deactivate", []) }),
    await run({ ...fields("deactivate", []), ids: Array.from({ length: 501 }, () => randomUUID()).join(",") }), await plan(fields("remove", everybody, { classGroupId: s.mine.id }), reception),
  ];
  check("the desk removes and deletes nobody, a teacher does nothing, no class, nobody ticked and 501 are refused", refused.every((answer) => answer.error !== undefined) && sameJson(refused.map((answer) => answer.error), ["forbidden", "forbidden", "forbidden", "bulkNoClass", "bulkNobody", "bulkTooMany", "forbidden"]), json(refused));
  const foreign = [await run(fields("remove", everybody, { teacherUserId: far.teacher.id }), far.owner, far.at.id), await run(fields("deactivate", everybody), far.owner, far.at.id), await run(fields("remove", everybody, { classGroupId: far.mine.id }))];
  check("another branch's owner, and another branch's class, change nobody", foreign.every((answer) => answer.status === "done" && !(answer as { removed?: number }).removed && !(answer as { deactivated?: number }).deactivated) && sameJson(await snapshot(), start), json(foreign));

  // Remove from class.
  const removeFrom = fields("remove", everybody, { teacherUserId: s.teacher.id });
  const leaving = await plan(removeFrom);
  check("Remove: how many leave the teacher's classes, how many are not in one, and who is also with another teacher", sameJson(leaving.plan, { removed: 7, deactivated: 0, deleted: 0, unchanged: 2, leaves: NOTHING_LEFT, elsewhere: ["Shared bulk"] }), json(leaving));
  check("…and nothing happened yet", sameJson(await snapshot(), start));
  const moneyBefore = json(await prisma.payment.findMany({ where: { centerId: s.at.id }, orderBy: { id: "asc" } }));
  const [one, two] = await Promise.all([run(removeFrom), run(removeFrom)]);
  const left = await prisma.enrollment.count({ where: { centerId: s.at.id, status: "ACTIVE" } });
  const rows = await s.audits(["student.classes.leave"]);
  check("pressed twice at once: seven leave, once; the other teacher's class keeps its two", (one as { removed?: number }).removed! + (two as { removed?: number }).removed! === 7 && left === 2, json([one, two, left]));
  check("one audit row for each student, with every class they left, ids only", rows.length === 7 && new Set(rows.map((row) => row.entityId)).size === 7 && (rows.find((row) => row.entityId === mixed.new.id)!.after as { classGroupIds: string[] }).classGroupIds.length === 2 && rows.every((row) => sameJson(Object.keys(row.after as object), ["classGroupIds"])));
  check("attendance and payments are untouched", json(await prisma.payment.findMany({ where: { centerId: s.at.id }, orderBy: { id: "asc" } })) === moneyBefore && (await prisma.sessionAttendee.count({ where: { centerId: s.at.id } })) === 2);

  // Delete: only who never attended, booked or paid.
  await prisma.studentBlock.create({ data: scopedData(s.at.id, { scope: "CLASS" as const, refId: s.mine.id, blockedUserId: mixed.new.userId }) });
  const deleting = fields("delete", everybody, { classGroupId: s.mine.id });
  const deletion = await plan(deleting);
  check("Delete: four have no history and go; the five others are only deactivated, and it says so before", sameJson({ ...deletion.plan, elsewhere: [...(deletion.plan!.elsewhere as string[])].sort() }, { removed: 0, deactivated: 4, deleted: 5, unchanged: 0, leaves: NOTHING_LEFT, elsewhere: ["Outside bulk", "Shared bulk"] }), json(deletion));
  const people = everybody.map((record) => record.userId);
  const gone = await Promise.all([run(deleting), run(deleting)]);
  const kept = await s.records();
  check("pressed twice at once: who had no history is gone, with the person nobody else knows", (gone as { deleted?: number }[]).reduce((sum, answer) => sum + (answer.deleted ?? 0), 0) === 5 && sameJson(kept.map((row) => row.firstName).sort(), ["Attended", "Booked", "Bought", "Paid"]) && (await prisma.user.count({ where: { id: { in: people } } })) === 4, json([gone, kept.map((row) => row.firstName)]));
  check("…the others are still there, inactive, with their history", kept.every((row) => !row.active) && (await prisma.sessionAttendee.count({ where: { centerId: s.at.id } })) === 2 && (await prisma.workbookSale.count({ where: { centerId: s.at.id, studentProfileId: mixed.bought.id } })) === 1 && json(await prisma.payment.findMany({ where: { centerId: s.at.id }, orderBy: { id: "asc" } })) === moneyBefore);
  check("…the login keeps its account, the block goes with the student, and the teacher keeps their own contact", (await prisma.user.count({ where: { id: account.id } })) === 1 && (await prisma.studentBlock.count({ where: { centerId: s.at.id } })) === 0 && (await prisma.teacherStudentContact.count({ where: { teacherUserId: s.teacher.id, studentProfileId: null } })) === 1);
  const [deletedRows, offRows] = [await s.audits(["student.delete"]), await s.audits(["student.deactivate"])];
  check("one audit row for each, and none for a second press", deletedRows.length === 5 && offRows.length === 4 && [...deletedRows, ...offRows].every((row) => !/[A-Z][a-z]+one|bulk/.test(json([row.before, row.after]))), json([deletedRows.length, offRows.length]));
  check("pressed a third time: nothing is left to do", sameJson((await plan(deleting)).plan, { removed: 0, deactivated: 0, deleted: 0, unchanged: 9, leaves: NOTHING_LEFT, elsewhere: [] }));

  // Deactivate, and five hundred.
  const crowd = await prisma.user.createManyAndReturn({ data: Array.from({ length: 500 }, (_, index) => ({ firstName: "Crowd", lastName: String(index), locale: "en" })), select: { id: true } });
  await prisma.studentProfile.createMany({ data: crowd.map((person, index) => scopedData(s.at.id, { userId: person.id, studentCode: `C${index}`, firstName: "Crowd", lastName: String(index) })) as Prisma.StudentProfileCreateManyInput[] });
  const all = await s.records({ firstName: "Crowd" });
  const started = Date.now();
  const crowdOff = (await run(fields("deactivate", all, { classGroupId: s.mine.id }))) as { deactivated?: number };
  const crowdGone = (await run(fields("delete", all, { classGroupId: s.mine.id }))) as { deleted?: number };
  check(`five hundred at once are deactivated, then deleted (${Date.now() - started} ms)`, crowdOff.deactivated === 500 && crowdGone.deleted === 500 && (await prisma.user.count({ where: { id: { in: crowd.map((person) => person.id) } } })) === 0, json([crowdOff, crowdGone]));
  await oneAtATime(prisma, check, w, far, bulk);
}

/** FIX3: Delete on one student's own page has the rule of the Students page's Delete. */
async function oneAtATime(prisma: PrismaClient, check: Check, w: FamilyWorld, s: School, bulk: Bulk) {
  const { attend, paid, sold } = elsewhere(prisma, s);
  const students = await realActions<{ deleteStudentAction: Action }>(`${C}/students/actions.ts`);
  // The action goes to the list when the student is gone; the gate's own redirect says so.
  const remove = async (record: { id: string }, as: { id: string } = s.owner) => {
    signIn(as.id, s.at.id);
    return students.deleteStudentAction({}, form({ locale: "en", studentProfileId: record.id })).then(said, (error: Error) => (error.message === "gate: the action redirected" ? "deleted" : error.message));
  };
  const homework = await prisma.notebookHomework.create({ data: scopedData(s.at.id, { sessionId: (await s.session(s.mine.id, s.teacher.id, -9)).id, text: "Page 4", givenBy: s.teacher.id }) });
  const teacherMembershipId = (await prisma.membership.findFirstOrThrow({ where: { centerId: s.at.id, userId: s.teacher.id } })).id;
  const day = (count: number) => new Date(Date.now() + count * 86_400_000);
  const exam = await prisma.assessment.create({
    data: scopedData(s.at.id, { classGroupId: s.mine.id, teacherMembershipId, type: "EXAM" as const, status: "PUBLISHED" as const, title: "One exam", createdByUserId: s.teacher.id, updatedByUserId: s.teacher.id, publishedAt: day(-3), windowStart: day(-2), windowEnd: day(-1) }),
  });
  const kinds: Record<string, (record: { id: string; userId: string }) => Promise<unknown>> = {
    "attendance more than a year ago": async (record) => attend(record, (await s.session(s.mine.id, s.teacher.id, -400)).id),
    "a payment": async (record) => paid((await attend(record, (await s.session(s.mine.id, s.teacher.id, -7)).id)).id),
    "a workbook": (record) => sold(record, s.teacher.id, "One book"),
    "a cancelled booking": async (record) => prisma.sessionBooking.create({ data: scopedData(s.at.id, { sessionId: (await s.session(s.mine.id, s.teacher.id, 5)).id, studentId: record.userId, status: "CANCELLED" as const, cancelledAt: new Date(), cancelReason: "STUDENT" as const }) }),
    "an exam": (record) => prisma.assessmentAttempt.create({ data: scopedData(s.at.id, { assessmentId: exam.id, studentProfileId: record.id, startedAt: day(-1.5), lastSeenAt: day(-1.5) }) }),
    "a notebook tick": (record) => prisma.notebookHomeworkMark.create({ data: scopedData(s.at.id, { homeworkId: homework.id, studentProfileId: record.id, status: "DONE" as const, markedBy: s.teacher.id }) }),
    "an answer at the door": async (record) => prisma.sessionEntryDecision.create({ data: scopedData(s.at.id, { sessionId: homework.sessionId, studentProfileId: record.id, outcome: "REFUSED" as const, about: "HOMEWORK" as const, decidedBy: s.owner.id }) }),
  };
  const withHistory: { id: string }[] = [];
  const answers: string[] = [];
  for (const [index, make] of Object.values(kinds).entries()) {
    const record = await s.student(`Single${index}`);
    await make(record);
    withHistory.push(record);
    answers.push(await remove(record));
  }
  check(`one student with ${Object.keys(kinds).join(", ")}: Delete is refused each time`, answers.every((answer) => answer === "studentInUse"), json(answers));
  const kept = await s.records({ id: { in: withHistory.map((record) => record.id) } });
  check("…they stay as they were, active, and nothing is written", kept.length === answers.length && kept.every((row) => row.active) && (await s.audits(["student.delete", "student.deactivate"])).length === 0);

  const fresh = await s.student("Fresh");
  await s.enrol(fresh, s.mine.id);
  await prisma.studentBlock.create({ data: scopedData(s.at.id, { scope: "CLASS" as const, refId: s.mine.id, blockedUserId: fresh.userId }) });
  signIn(s.owner.id, s.at.id);
  const plan = await bulk.previewStudentBulkAction({ locale: "en", act: "delete", ids: [...withHistory, fresh].map((record) => record.id).join(","), teacherUserId: "", classGroupId: s.mine.id });
  check("many at once says the same of the same students", plan.plan?.deleted === 1 && plan.plan?.deactivated === answers.length, json(plan));
  const reception = await w.person("single-desk");
  await prisma.membership.create({ data: scopedData(s.at.id, { userId: reception.id, role: "RECEPTIONIST", joinedAt: new Date(), firstName: "Desk", lastName: "Two" }) });
  const foreign = await w.person("single-foreign");
  // A stranger is sent away before the action looks at anybody: a redirect too, so the record itself is the answer.
  const desk = await remove(fresh, reception);
  await remove(fresh, foreign);
  check("the desk and a stranger to the branch delete nobody", desk === "forbidden" && (await s.records({ id: fresh.id })).length === 1 && (await s.audits(["student.delete"])).length === 0, desk);
  const pressed = await Promise.all([remove(fresh), remove(fresh)]);
  const rows = await s.audits(["student.delete"]);
  check("without history they are deleted, pressed twice at once too: once, with one audit row, their block and the person nobody else knows", pressed.filter((answer) => answer === "deleted").length === 1 && (await s.records({ id: fresh.id })).length === 0 && (await prisma.user.count({ where: { id: fresh.userId } })) === 0 && (await prisma.studentBlock.count({ where: { centerId: s.at.id } })) === 0 && rows.length === 1 && rows[0]!.entityId === fresh.id && sameJson(rows[0]!.after, { blocksRemoved: 1, personDeleted: true }), json([pressed, rows]));
}
