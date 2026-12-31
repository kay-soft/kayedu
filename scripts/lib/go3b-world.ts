/**
 * GO3B's throwaway world (D-GO3B): branches, people, one of everything a parent
 * can look at, and `seen` — what every page of the parent portal reads for one
 * parent, item by item and place by place. Used by `scripts/lib/go3b-cases.ts`,
 * which `check:parent` and `check:isolation` run.
 *
 * No message is ever sent: phones are confirmed by writing the row.
 */
import { randomInt, randomUUID } from "node:crypto";

import type { PrismaClient, SignupIntent } from "@prisma/client";

import { directExperienceReads } from "../../lib/auth/experiences.ts";
import {
  listStudentAssessments,
  resolveAssessmentStudent,
  resolveChildAssessmentStudent,
  saveAnswer,
  startAttempt,
  submitAttempt,
} from "../../lib/db/assessment-attempts.ts";
import { createAttendance } from "../../lib/db/attendance.ts";
import { childPurchases, childSessionPayments } from "../../lib/db/child-money.ts";
import { linkParentsOfProfile } from "../../lib/db/family-auto-link.ts";
import { confirmConsentAsParent, consentForChild } from "../../lib/db/guardian-consent.ts";
import { acceptFamilyCode, activeChildLinks, familyForAccount, issueBranchCode, issueStudentInvitation, revokeFamilyLink } from "../../lib/db/parents.ts";
import { ensureDefaultPaymentMethods, listActivePaymentMethods } from "../../lib/db/payment-methods.ts";
import { recordPayment } from "../../lib/db/payments.ts";
import { loadPerformance } from "../../lib/db/performance.ts";
import { answerMyChild, answerNotMe, answerThatsMe, openRecordQuestions } from "../../lib/db/phone-questions.ts";
import { studentActiveClasses } from "../../lib/db/student-classes.ts";
import { studentCalendarMonth, studentPastAttendance, studentScheduleAt } from "../../lib/db/student-portal.ts";
import { changeStudentPhone, type PhoneChangeChoice } from "../../lib/db/student-phone.ts";
import { scopedData } from "../../lib/db/tenant-scope.ts";
import { createWorkbook, sellWorkbook } from "../../lib/db/workbooks.ts";
import { deleteAuditRows } from "./audit-maintenance.ts";
import { sameJson } from "./same-json.ts";

export type Check = (name: string, passed: boolean, detail?: string) => void;

/** Phones proved by a WhatsApp code, both phone switches on. Never the real keys. */
export const ON = {
  WHATSAPP_ACCESS_TOKEN: "gate",
  WHATSAPP_PHONE_NUMBER_ID: "gate", TURNSTILE_SITE_KEY: "gate", TURNSTILE_SECRET_KEY: "gate",
  REQUIRE_EMAIL_CONFIRMATION: "true",
  SIGNUP_PHONE_AUTOLINK: "true",
  PARENT_PHONE_AUTOLINK: "true",
};

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const ZONE = "Africa/Cairo";

/** Everything D-GO3B-4 names that is read place by place. */
export const ITEMS = [
  "schedule", "calendar", "classes", "attendance", "payments", "purchases", "assessments", "results", "performance", "consent", "family", "selector",
] as const;
export type Item = (typeof ITEMS)[number];
export type Seen = Record<Item, string[]>;

export type Place = { id: string; tag: string; name: string };
export type Person = { id: string };
export type StudentRecord = { id: string; userId: string; centerId: string };

export async function familyWorld(prisma: PrismaClient, tag: string) {
  const run = `go3b-${tag}-${randomUUID().slice(0, 8)}`;
  const phones = new Set<string>();
  const places: Place[] = [];
  const extraCenters: string[] = [];
  let seq = 0;

  const freePhone = async (): Promise<string> => {
    for (;;) {
      const value = `+2012${String(randomInt(0, 1e8)).padStart(8, "0")}`;
      if (phones.has(value) || (await prisma.user.findFirst({ where: { OR: [{ phone: value }, { pendingPhone: value }] }, select: { id: true } }))) continue;
      phones.add(value);
      return value;
    }
  };

  type PersonOptions = { login?: boolean; phone?: string | null; intent?: SignupIntent | null; first?: string; under15?: boolean };
  /** A person: a login with a confirmed phone unless told otherwise. */
  const person = (name: string, options: PersonOptions = {}) => {
    seq += 1;
    const login = options.login ?? true;
    return prisma.user.create({
      data: {
        firstName: options.first ?? "Gate",
        lastName: name,
        locale: "en",
        email: `${run}-${name}-${seq}@kayedu.test`,
        authId: login ? randomUUID() : null,
        phone: options.phone ?? null,
        phoneConfirmedAt: login && options.phone ? new Date() : null,
        signupIntent: options.intent ?? null,
        declaredUnder15: options.under15 ?? null,
      },
    });
  };

  const place = async (name: string, options: { organizationId?: string; workspace?: boolean } = {}): Promise<Place & { organizationId: string }> => {
    const label = `${run} ${name}`;
    const owner = options.workspace ? await person(`${name}-owner`) : null;
    const center = await prisma.center.create({
      data: {
        slug: `${run}-${name}`,
        name: label,
        ...(owner ? { kind: "PERSONAL" as const } : {}),
        organization: options.organizationId
          ? { connect: { id: options.organizationId } }
          : { create: { name: label, ...(owner ? { ownerUserId: owner.id } : {}) } },
      },
    });
    const made = { id: center.id, tag: name, name: label, organizationId: center.organizationId };
    places.push(made);
    return made;
  };

  /** A place the app's own writer made (BUG8: `createWorkspace`): known here by its tag, and removed with the rest. */
  const adopt = (id: string, tag: string, name: string): Place => {
    const made = { id, tag, name };
    places.push(made);
    return made;
  };

  /** One branch's own record of a student. `userId` = a person it attached to; without one, a new person with no login. */
  const studentAt = async (
    at: Place,
    record: { userId?: string; first?: string; phone?: string | null; parentPhone?: string | null; parentAltPhone?: string | null } = {},
  ): Promise<StudentRecord> => {
    seq += 1;
    const userId = record.userId ?? (await person(`kid-${at.tag}`, { login: false, first: record.first })).id;
    return prisma.studentProfile.create({
      data: scopedData(at.id, {
        userId,
        studentCode: `GO3B-${seq}`,
        firstName: record.first ?? "Kid",
        lastName: at.tag,
        phone: record.phone ?? null,
        parentPhone: record.parentPhone ?? null,
        parentAltPhone: record.parentAltPhone ?? null,
      }),
      select: { id: true, userId: true, centerId: true },
    });
  };

  const staff = async (at: Place, role: "OWNER" | "MANAGER" | "TEACHER" = "MANAGER", phone: string | null = null) => {
    const user = await person(`${at.tag}-${role.toLowerCase()}`, { phone });
    await prisma.membership.create({ data: scopedData(at.id, { userId: user.id, role, joinedAt: new Date(), firstName: "Staff", lastName: at.tag }) });
    return user;
  };

  let subjectId: string | null = null;
  /** One of everything a parent can look at, for this record at its own place. */
  const history = async (at: Place, record: StudentRecord) => {
    const now = new Date();
    subjectId ??= (await prisma.catalogSubject.create({ data: { nameEn: `${run} subject`, nameAr: `${run} مادة` } })).id;
    const desk = await staff(at, "OWNER");
    const teacher = await staff(at, "TEACHER");
    const teacherMembership = await prisma.membership.findFirstOrThrow({ where: { centerId: at.id, userId: teacher.id } });
    const classGroup = await prisma.classGroup.create({
      data: scopedData(at.id, {
        startDate: new Date(now.getTime() - 60 * DAY), endDate: new Date(now.getTime() + 120 * DAY), teacherId: teacher.id, subjectId,
        price: 12_000, centerShareType: "FIXED", centerShareValue: 1_500,
      }),
    });
    await prisma.enrollment.create({ data: scopedData(at.id, { classGroupId: classGroup.id, studentProfileId: record.id, status: "ACTIVE" }) });
    const day = (offset: number) => new Date(`${new Date(now.getTime() + offset * DAY).toISOString().slice(0, 10)}T00:00:00Z`);
    const session = (offset: number) =>
      prisma.session.create({
        data: scopedData(at.id, { classGroupId: classGroup.id, teacherId: teacher.id, date: day(offset), startTime: "16:00", endTime: "18:00", priceSnapshot: 12_000 }),
      });
    const [past] = [await session(-7), await session(7)];
    const attendee = await createAttendance(
      prisma,
      { centerId: at.id, sessionId: past.id, studentProfileId: record.id, enrollmentId: null, isDropIn: false, recordedBy: desk.id },
      { historicalBackfill: true, status: "PRESENT" },
    );
    await ensureDefaultPaymentMethods(prisma, at.id);
    const [method] = await listActivePaymentMethods(prisma, at.id);
    const paid = await prisma.$transaction((tx) => recordPayment(tx, at.id, attendee.id, method.id, desk.id, { historicalBackfill: true }));
    if (!paid.ok) throw new Error(`fixture: payment ${JSON.stringify(paid)}`);
    const book = await prisma.$transaction((tx) =>
      createWorkbook(tx, {
        centerId: at.id, teacherId: teacher.id, actorUserId: desk.id, title: `${run} notes`, price: 4_000, centerShareType: "FIXED", centerShareValue: 1_000,
        classGroupId: null, initialCopies: 10, kind: "WORKBOOK", now,
      }),
    );
    if (!book.ok) throw new Error(`fixture: workbook ${book.error}`);
    const sold = await prisma.$transaction((tx) =>
      sellWorkbook(tx, {
        centerId: at.id, workbookId: book.workbookId, quantity: 1, paymentMethodId: method.id, buyer: { kind: "student", studentProfileId: record.id }, actorUserId: desk.id, now,
      }),
    );
    if (!sold.ok) throw new Error(`fixture: sale ${sold.error}`);
    const exam = await prisma.assessment.create({
      data: scopedData(at.id, {
        classGroupId: classGroup.id, teacherMembershipId: teacherMembership.id, type: "EXAM", status: "PUBLISHED", title: `${run} exam`,
        windowStart: new Date(now.getTime() - HOUR), windowEnd: new Date(now.getTime() + HOUR), showScore: true, showCorrectAnswers: true,
        createdByUserId: teacher.id, updatedByUserId: teacher.id, publishedAt: new Date(now.getTime() - HOUR),
      }),
    });
    const question = await prisma.assessmentQuestion.create({ data: scopedData(at.id, { assessmentId: exam.id, position: 0, text: "2 + 2?", points: 2 }) });
    const right = await prisma.assessmentOption.create({ data: scopedData(at.id, { questionId: question.id, position: 0, text: "4", isCorrect: true }) });
    await prisma.assessmentOption.create({ data: scopedData(at.id, { questionId: question.id, position: 1, text: "5" }) });
    const student = await resolveAssessmentStudent(prisma, at.id, record.userId);
    const started = student ? await startAttempt(prisma, student, exam.id, now) : null;
    if (!student || !started?.ok) throw new Error("fixture: attempt");
    await saveAnswer(prisma, student, started.attemptId, { questionId: question.id, optionId: right.id }, now);
    await submitAttempt(prisma, student, started.attemptId, now);
    await prisma.studentProfile.update({ where: { id: record.id }, data: { guardianConsentNeeded: true } });
    return { examId: exam.id, sessionId: past.id, classGroupId: classGroup.id };
  };

  const tagOf = (centerId: string) => places.find((item) => item.id === centerId)?.tag ?? centerId;

  /** The records a parent can open, as every page of the portal gets them. */
  const visible = async (parent: Person) => (await activeChildLinks(prisma, parent.id)).flatMap((link) => link.studentUser.studentProfiles);
  const placesOf = async (parent: Person) => (await visible(parent)).map((profile) => tagOf(profile.centerId)).sort();

  /**
   * What each page reads: the places where the item has something to show. Every
   * page starts from the parent's own list, so this does too — and then reads
   * with the same functions the pages call.
   */
  const seen = async (parent: Person): Promise<Seen> => {
    const now = new Date();
    const out = Object.fromEntries(ITEMS.map((item) => [item, [] as string[]])) as Seen;
    const profiles = await visible(parent);
    for (const profile of profiles) {
      const { id, centerId } = profile;
      const at = tagOf(centerId);
      const mark = (item: Item, there: boolean) => {
        if (there) out[item].push(at);
      };
      const student = await resolveChildAssessmentStudent(prisma, centerId, id, null);
      if (!student) throw new Error("fixture: no student");
      const schedule = await studentScheduleAt(prisma, centerId, id, ZONE, now);
      const monthOf = (when: Date) => ({ start: new Date(Date.UTC(when.getUTCFullYear(), when.getUTCMonth(), 1)), end: new Date(Date.UTC(when.getUTCFullYear(), when.getUTCMonth() + 1, 0)) });
      const calendar = await Promise.all([now, new Date(now.getTime() + 7 * DAY)].map((when) => studentCalendarMonth(prisma, centerId, id, monthOf(when), now)));
      const attendance = await studentPastAttendance(prisma, centerId, id, now);
      const payments = await childSessionPayments(prisma, centerId, id, attendance.map((row) => row.sessionId), null);
      const assessments = await listStudentAssessments(prisma, student, now);
      mark("selector", true);
      mark("schedule", schedule.upcoming.length > 0);
      mark("calendar", calendar.some((entries) => entries.length > 0));
      mark("classes", (await studentActiveClasses(prisma, centerId, id, now)).length > 0);
      mark("attendance", attendance.length > 0);
      mark("payments", payments.size > 0);
      mark("purchases", (await childPurchases(prisma, centerId, id, null)).length > 0);
      mark("assessments", assessments.length > 0);
      mark("results", assessments.some((item) => item.score !== null));
      mark("consent", (await consentForChild(prisma, centerId, id))?.state === "missing");
    }
    // Performance adds the child's places up: the totals name how many of them it read.
    const students = await Promise.all(profiles.map((profile) => resolveChildAssessmentStudent(prisma, profile.centerId, profile.id, null)));
    const performance = await loadPerformance(
      prisma,
      profiles.map((profile, index) => ({ centerId: profile.centerId, student: students[index]!, zone: ZONE, name: tagOf(profile.centerId), workspace: false })),
      now,
    );
    out.performance = performance.sessions.last.map((row) => row.place.name);
    const family = await familyForAccount(prisma, parent.id);
    out.family = family.children.flatMap((child) => child.branches.map((branch) => places.find((item) => item.name === branch.name)?.tag ?? branch.name));
    for (const item of ITEMS) out[item].sort();
    return out;
  };

  /** Every item shows exactly these places. */
  const sees = async (parent: Person, tags: readonly string[]): Promise<{ ok: boolean; detail: string }> => {
    const got = await seen(parent);
    const wanted = [...tags].sort();
    const wrong = ITEMS.filter((item) => !sameJson(got[item], wanted));
    return { ok: wrong.length === 0, detail: wrong.map((item) => `${item}: ${got[item].join("+") || "nothing"}`).join(", ") };
  };

  const ip = () => `${run}-${randomUUID()}`;
  const accept = (parent: Person, code: string) => acceptFamilyCode(prisma, { acceptorUserId: parent.id, code, ip: ip() });
  const codeFrom = async (at: Place, record: { id: string }, actor: Person): Promise<string> => {
    const issued = await issueBranchCode(prisma, { centerId: at.id, studentProfileId: record.id, actorUserId: actor.id });
    if (!issued.ok) throw new Error(`fixture: code ${issued.error}`);
    return issued.code;
  };
  const inviteFrom = async (student: Person): Promise<string> => {
    const issued = await issueStudentInvitation(prisma, { studentUserId: student.id, declaredParentFirstName: "Declared", declaredParentLastName: "Parent", declaredParentPhone: null });
    if (!issued.ok) throw new Error(`fixture: invitation ${issued.error}`);
    return issued.code;
  };
  /**
   * A parent whom this place let in by a code, written as the rows a code
   * leaves: a record that took its third parent before BUG3 (2 since).
   */
  const letInBefore = async (at: Place, record: { id: string }, parent: Person) => {
    const { userId } = await prisma.studentProfile.findUniqueOrThrow({ where: { id: record.id }, select: { userId: true } });
    const pair = { parentUserId: parent.id, studentUserId: userId };
    await prisma.familyLink.upsert({
      where: { parentUserId_studentUserId: pair },
      update: {},
      create: { ...pair, source: "CENTER_CODE", accessSetAt: new Date() },
    });
    await prisma.familyAccess.create({ data: { centerId: at.id, studentProfileId: record.id, parentUserId: parent.id, codeAt: new Date() } });
  };
  /** What a staff save does with the record's parent phones. */
  const saveParentPhone = async (at: Place, record: { id: string }, phone: string | null, actor: Person, env: Record<string, string> = ON, alt: string | null = null) => {
    return prisma.$transaction(async (tx) => {
      await tx.studentProfile.update({ where: { id: record.id }, data: { parentPhone: phone, parentAltPhone: alt } });
      return linkParentsOfProfile(tx, { centerId: at.id, studentProfileId: record.id, actorUserId: actor.id }, env);
    }, { timeout: 20_000 });
  };
  const remove = async (at: Place, record: { id: string }, parent: Person, actor: Person) => {
    const { userId } = await prisma.studentProfile.findUniqueOrThrow({ where: { id: record.id }, select: { userId: true } });
    const link = await prisma.familyLink.findFirst({ where: { parentUserId: parent.id, studentUserId: userId, status: "ACTIVE" }, select: { id: true } });
    return revokeFamilyLink(prisma, { by: "branch", linkId: link?.id ?? randomUUID(), actorUserId: actor.id, centerId: at.id, studentUserId: userId, reason: "gate" });
  };
  /** What this account is asked about its number: "Tag/Name:answers", in order. */
  const asked = async (who: Person, env: Record<string, string> = ON) =>
    (await openRecordQuestions(prisma, who.id, env)).map((item) => `${tagOf(item.centerId)}/${item.person.firstName}:${[item.forMe && "me", item.forChild && "child"].filter(Boolean).join("+")}`).sort();
  const myChild = (who: Person, record: { id: string }, env: Record<string, string> = ON) => answerMyChild(prisma, { userId: who.id, recordId: record.id }, env);
  const notMine = (who: Person, record: { id: string }) => answerNotMe(prisma, { userId: who.id, recordId: record.id }, ON);
  const thatsMe = (who: Person, record: { id: string }) => answerThatsMe(prisma, { userId: who.id, recordId: record.id }, ON);
  /** The branch changes the student's own number on its record. */
  const changePhone = (at: Place, record: { id: string }, phone: string | null, choice: PhoneChangeChoice | null, actor: Person) =>
    prisma.$transaction((tx) => changeStudentPhone(tx, { centerId: at.id, studentProfileId: record.id, phone, choice, actorUserId: actor.id, perHour: 3 }), { timeout: 20_000 });
  /** KayEdu released this number a moment ago (GO2). */
  const release = (phone: string) => prisma.phoneRelease.create({ data: { phone, releasedBy: "gate", reason: "gate" } });
  const consent = (parent: Person, studentProfileId: string) => confirmConsentAsParent(prisma, { parentUserId: parent.id, studentProfileId });
  const hasHub = (parent: Person) => directExperienceReads(prisma).hasLinkedChild(parent.id);

  const cleanup = async () => {
    const centerIds = [...places.map((item) => item.id), ...extraCenters];
    const users = await prisma.user.findMany({
      where: { OR: [{ email: { startsWith: run } }, { phone: { in: [...phones] } }, { studentProfiles: { some: { centerId: { in: centerIds } } } }] },
      select: { id: true },
    });
    const ids = users.map((user) => user.id);
    await deleteAuditRows(prisma, { OR: [{ centerId: { in: centerIds } }, { actorUserId: { in: ids } }, { entityId: { in: ids } }] });
    await prisma.phoneRelease.deleteMany({ where: { phone: { in: [...phones] } } });
    await prisma.center.deleteMany({ where: { id: { in: centerIds } } });
    await prisma.organization.deleteMany({ where: { OR: [{ name: { startsWith: run } }, { ownerUserId: { in: ids } }] } });
    await prisma.user.deleteMany({ where: { id: { in: ids } } });
    await prisma.catalogSubject.deleteMany({ where: { nameEn: { startsWith: run } } });
    await prisma.rateLimitBucket.deleteMany({ where: { OR: [{ key: { contains: run } }, ...ids.map((id) => ({ key: { endsWith: id } }))] } });
  };

  return { run, place, adopt, person, studentAt, staff, history, freePhone, visible, placesOf, seen, sees, accept, codeFrom, inviteFrom, letInBefore, saveParentPhone, remove, asked, myChild, notMine, thatsMe, changePhone, release, consent, hasHub, cleanup };
}

export type FamilyWorld = Awaited<ReturnType<typeof familyWorld>>;

/** Runs `body` on a fresh world and removes it, pass or fail. */
export async function withFamilyWorld(prisma: PrismaClient, tag: string, body: (world: FamilyWorld) => Promise<void>): Promise<void> {
  const world = await familyWorld(prisma, tag);
  try {
    await body(world);
  } finally {
    await world.cleanup();
  }
}
