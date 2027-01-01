/**
 * Required-to-enter check — ADD5 (D-ADD5): required homework and exams at the door.
 *
 * Run with:  npm run check:required
 *
 * A teacher marks a class's online homework or exam, and whoever checks students
 * in to one session is told who did not do it. This gate builds that class with
 * every kind of person in it, answers at the door through the app's own Server
 * Actions, closes the session, and reads what each page sends. The promises it
 * guards: **a warning never stops anybody and never stops the queue**; a refusal
 * writes no attendance and no payment; and the desk learns a title, never a score.
 *
 * Writes only its own branches and people (`go3b-required-check-*`) and removes
 * them. The clock is given (noon in Cairo, today) except where a page or an
 * action is really run: those have no clock to be given, so their session is the
 * whole of today.
 */
import { join } from "node:path";

import { Prisma, type AssessmentType, type SessionKind } from "@prisma/client";

import { assessmentDefaults } from "../lib/assessments.ts";
import { PRESET_PERMISSIONS } from "../lib/assistant-catalog.ts";
import { inBoth, type ContactWords } from "../lib/contact-messages.ts";
import { listStudentAssessments } from "../lib/db/assessment-attempts.ts";
import { createAssessment, extendAssessment, findTeacherAssessment, publishAssessment, saveAssessmentDraft, setRequiredToEnter, unpublishAssessment, type AssessmentTeacher } from "../lib/db/assessments.ts";
import { consecutiveAbsenceCount, createAttendance } from "../lib/db/attendance.ts";
import { askAtDoor, letInAnyway, refuseEntry } from "../lib/db/entry-decisions.ts";
import { followUpOf } from "../lib/db/follow-up.ts";
import { ensureDefaultPaymentMethods, listActivePaymentMethods } from "../lib/db/payment-methods.ts";
import { entryQuestion, entryTarget, notLetInAt, requiredAtSession, requiredForOf, type EntrySession } from "../lib/db/required-entry.ts";
import { closeSession, closeSessionIfDayOver } from "../lib/db/session-lifecycle.ts";
import { cancelSession, rescheduleSession } from "../lib/db/sessions.ts";
import { contactCard } from "../lib/db/student-contact.ts";
import { scopedData } from "../lib/db/tenant-scope.ts";
import { ENTRY_QUESTION_MS, FOLLOW_UP } from "../lib/limits.ts";
import { answerInTime, asksForRequired, didIt, entryAbout, isRequiredOf, saysWeekday, sessionItIsFor } from "../lib/required-entry.ts";
import { CONFLICT_POLICY, addDays, dateKey, dayMarker, zonedClock, zonedDateTimeToUtc } from "../lib/scheduling.ts";
import { schoolAt } from "./lib/bug5-cases.ts";
import { classAt, privateTeacher } from "./lib/bug8-cases.ts";
import { isQuestion } from "./lib/counted-query.ts";
import { gatePrisma } from "./lib/gate-db.ts";
import { withFamilyWorld, type FamilyWorld } from "./lib/go3b-world.ts";
import { pageOutputs, type PageRequest } from "./lib/page-output.ts";
import { closeRealActions, form, realActions, signIn } from "./lib/real-actions.ts";
import { sameJson } from "./lib/same-json.ts";
import { readSource } from "./lib/source.ts";

const prisma = await gatePrisma();

const STEM = "required-check";
const TZ = "Africa/Cairo";
const ROOT = join(import.meta.dirname, "..");
const read = (path: string) => readSource(join(ROOT, path));
/** The code alone: a rule named in a comment proves nothing. */
const code = (path: string) => read(path).replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
const json = (value: unknown) => JSON.stringify(value);

const TODAY = zonedClock(new Date(), TZ).dayKey;
const day = (offset: number) => addDays(dayMarker(TODAY), offset);
/** A moment, `offset` days from today, on Cairo's clock. */
const at = (offset: number, hour = 12, minute = 0) => zonedDateTimeToUtc(dateKey(day(offset)), hour * 60 + minute, TZ);
const NOW = at(0);
const ALL_DAY = { startTime: "00:00", endTime: "23:59" };

let failures = 0;
function check(name: string, passed: boolean, detail = "") {
  if (passed) return void console.log(`  PASS  ${name}`);
  failures += 1;
  console.error(`  FAIL  ${name}${detail ? ` — ${detail}` : ""}`);
}

// ── 1. The rule ─────────────────────────────────────────────────────────────

async function rule() {
  console.log("Required to enter — the rule");
  const session = { classGroupId: "c", kind: "REGULAR", status: "SCHEDULED", rescheduledToId: null };
  check(
    "a class's regular session asks; a one-time, a revision, an exam session, a cancelled and a moved one do not",
    asksForRequired(session) && ([{ classGroupId: null }, { kind: "REVISION" }, { kind: "EXAM" }, { status: "CANCELLED" }, { rescheduledToId: "x" }] as const).every((more) => !asksForRequired({ ...session, ...more })),
  );
  const [first, second] = [{ start: at(1, 16) }, { start: at(8, 16) }];
  check(
    "it is for the first session at or after the closing time, that very minute included; none after it is none",
    sessionItIsFor(at(1, 16), [second, first]) === first && sessionItIsFor(at(1, 16, 1), [second, first]) === second && sessionItIsFor(at(9), [second, first]) === null,
  );
  const enrolled = (activeSince: Date, status = "ACTIVE") => ({ status, activeSince });
  check(
    "of whoever is enrolled now and was when it was published",
    isRequiredOf(enrolled(at(-20)), at(-5)) && !isRequiredOf(enrolled(at(-4)), at(-5)) && !isRequiredOf(enrolled(at(-20), "REMOVED"), at(-5)) && !isRequiredOf(null, at(-5)) && !isRequiredOf(enrolled(at(-20)), null),
  );
  const timing = { type: "HOMEWORK" as const, windowStart: null, windowEnd: null, deadline: at(1), durationMinutes: 30, oneSitting: false };
  const attempt = { startedAt: at(0, 11, 50), lastSeenAt: at(0, 11, 55), submittedAt: null };
  check("handed in is done, whatever the score; started is not; its time running out is", didIt(timing, { ...attempt, submittedAt: at(0, 11, 56) }, NOW) && !didIt(timing, attempt, NOW) && didIt(timing, attempt, at(0, 12, 21)) && !didIt(timing, null, NOW));
  check("the record says homework when any homework is missing, else exam", entryAbout([{ type: "EXAM" }, { type: "HOMEWORK" }]) === "HOMEWORK" && entryAbout([{ type: "EXAM" }]) === "EXAM");

  const reasons: string[] = [];
  const why = (error: unknown) => void reasons.push(error instanceof Error ? error.message : String(error));
  const slow = new Promise<string>((resolve) => setTimeout(() => resolve("too late"), 300));
  const answers = [await answerInTime(Promise.resolve("asked"), 200, why), await answerInTime(slow, 20, why), await answerInTime(Promise.reject(new Error("gone")), 200, why)];
  check("a late question and one that fails are no question, and say why in the log", sameJson(answers, ["asked", null, null]) && sameJson(reasons, ["late", "gone"]), json([answers, reasons]));
  check("the wait is short", ENTRY_QUESTION_MS <= 2000 && ENTRY_QUESTION_MS >= 500);
  check("the weekday alone only while it can be no other week", saysWeekday(day(0), day(0)) && saysWeekday(day(6), day(0)) && !saysWeekday(day(7), day(0)) && !saysWeekday(day(-1), day(0)));
}

// ── A class with a door ─────────────────────────────────────────────────────

const DESK = "app/[locale]/(center)/reception/actions.ts";
const SWITCH = "app/[locale]/(teacher)/teacher/assessments/publish-actions.ts";
const HELP = "app/[locale]/(assistant)/assistant/[teacherId]/assessments/actions.ts";
const ROOM = "app/[locale]/(teacher)/teacher/workspaces/session-actions.ts";
const ROOM_HELP = "app/[locale]/(assistant)/assistant/[teacherId]/workspaces/actions.ts";

type Question = { missing: { id: string; type: AssessmentType; title: string }[]; noAccount: boolean };
type Said = { status?: string; error?: string; entryWarning?: Question; attendanceStatus?: string };
type Action = (state: object, data: FormData) => Promise<Said>;
const wordOf = (said: Said) => said.error ?? said.status ?? "?";
const titles = (question: Question | null | undefined) => (question?.missing ?? []).map((item) => item.title).sort().join("+");

/** The rows of homework, exams and attempts at one place, whoever made them. */
function paperAt(centerId: string, classGroupId: string, membershipId: string, teacherId: string, lessonId: string) {
  const paper = (title: string, closes: Date, more: Partial<Prisma.AssessmentUncheckedCreateInput> = {}) => {
    const type = more.type ?? "HOMEWORK";
    return prisma.assessment.create({
      data: scopedData(centerId, {
        classGroupId, teacherMembershipId: membershipId, type, title, status: "PUBLISHED", requiredToEnter: true, publishedAt: at(-5), createdByUserId: teacherId, updatedByUserId: teacherId,
        ...(type === "EXAM" ? { windowStart: new Date(closes.getTime() - 86_400_000), windowEnd: closes } : { deadline: closes, sessionId: lessonId }),
        ...more,
      } as Prisma.AssessmentUncheckedCreateInput),
    });
  };
  const did = (assessment: { id: string }, record: { id: string }, more: Partial<Prisma.AssessmentAttemptUncheckedCreateInput> = {}) =>
    prisma.assessmentAttempt.create({
      data: scopedData(centerId, {
        assessmentId: assessment.id, studentProfileId: record.id, startedAt: at(-3), lastSeenAt: at(-3), submittedAt: at(-3), finalisedBy: "STUDENT" as const, score: 3737, maxScore: 4141, ...more,
      }),
    });
  return { paper, did };
}

async function door(w: FamilyWorld, tag: string) {
  const s = await schoolAt(prisma, w, tag);
  await prisma.user.update({ where: { id: s.teacher.id }, data: { premiumUntil: at(60) } });
  await prisma.permissionGrant.createMany({
    data: [
      scopedData(s.at.id, { role: "TEACHER" as const, action: "assessment.manage.own", allowed: true }),
      ...["reception.use", "attendance.record", "payment.record", "session.view", "session.close"].map((action) => scopedData(s.at.id, { role: "RECEPTIONIST" as const, action, allowed: true })),
    ],
    skipDuplicates: true,
  });
  const desk = await w.person(`${tag}-desk`);
  await prisma.membership.create({ data: scopedData(s.at.id, { userId: desk.id, role: "RECEPTIONIST", joinedAt: new Date(), firstName: "Desk", lastName: "One" }) });
  await ensureDefaultPaymentMethods(prisma, s.at.id);
  const [cash] = await listActivePaymentMethods(prisma, s.at.id);
  const membership = await prisma.membership.findFirstOrThrow({ where: { centerId: s.at.id, userId: s.teacher.id } });
  const teacher: AssessmentTeacher = { centerId: s.at.id, membershipId: membership.id, userId: s.teacher.id };
  // A homework hangs on a session of its class (a database rule): one that is long over.
  const lesson = await s.session(s.mine.id, s.teacher.id, 0, { date: day(-12), status: "COMPLETED", closedAt: at(-12, 18) });
  const { paper, did } = paperAt(s.at.id, s.mine.id, membership.id, s.teacher.id, lesson.id);
  const session = (offset: number, more: Partial<Prisma.SessionUncheckedCreateInput> = {}) => s.session(s.mine.id, s.teacher.id, 0, { date: day(offset), ...more });
  /** With a KayEdu login unless told otherwise, and in the class for 20 days. */
  const kid = async (first: string, { login = true, since = day(-20) as Date | null } = {}) => {
    const account = login ? await w.person(`${tag}-${first.toLowerCase()}`, { first, intent: "STUDENT" }) : null;
    const record = await w.studentAt(s.at, { first, ...(account ? { userId: account.id } : {}) });
    if (since) await s.enrol(record, s.mine.id, since);
    return record;
  };
  const asked = (on: EntrySession, record: { id: string }, now = NOW, centerId = s.at.id) => entryQuestion(prisma, { centerId, session: on, studentProfileId: record.id, now });
  const row = (on: { id: string }, record: { id: string }) => prisma.sessionAttendee.findFirst({ where: { sessionId: on.id, studentProfileId: record.id }, include: { payments: true } });
  const decision = (on: { id: string }, record: { id: string }) => prisma.sessionEntryDecision.findFirst({ where: { sessionId: on.id, studentProfileId: record.id } });
  const audits = (action: string) => prisma.auditLog.findMany({ where: { centerId: s.at.id, action }, orderBy: { createdAt: "asc" } });
  return { ...s, desk, cash: cash!, teacherIs: teacher, lesson, paper, did, session, kid, asked, row, decision, audits };
}
type Door = Awaited<ReturnType<typeof door>>;

// ── 2. Which session, and from whom ─────────────────────────────────────────

async function which(w: FamilyWorld) {
  console.log("\nWhich session it is for");
  const s = await door(w, "which");
  const sara = await s.kid("Sara");
  const homework = await s.paper("Kinematics", at(-1, 20));
  const target = async (id = homework.id) => (await entryTarget(prisma, s.at.id, id))?.sessionId ?? null;
  check("a class with no next session has none yet", (await target()) === null);
  const revision = await s.session(0, { kind: "REVISION" as SessionKind, bookingMode: "INSTANT", isManual: true, startTime: "10:00", endTime: "11:00" });
  const today = await s.session(0);
  const nextWeek = await s.session(7);
  check("a revision in between is not it: the next regular session is", (await target()) === today.id && titles(await s.asked(today, sara)) === "Kinematics" && (await s.asked(revision, sara)) === null);
  check("it counts for that one session, and not for the one after it", (await s.asked(nextWeek, sara)) === null);

  const late = await s.paper("Closes during it", at(0, 16, 30));
  check("one that closes after a session has started is for the session after it", (await target(late.id)) === nextWeek.id && titles(await s.asked(today, sara, at(0, 16, 31))) === "Kinematics" && titles(await s.asked(nextWeek, sara)) === "Closes during it");
  await prisma.assessment.delete({ where: { id: late.id } });

  const moved = await rescheduleSession(prisma, s.at.id, today.id, { date: day(2), startTime: "18:00", endTime: "20:00" }, CONFLICT_POLICY, "en", { now: NOW, confirmConflicts: true });
  if (!moved.ok) throw new Error(`fixture: move ${json(moved)}`);
  const newId = moved.session.id;
  check("the session moved: it goes with it, and the old one asks nothing", (await target()) === newId && titles(await s.asked(moved.session, sara)) === "Kinematics" && (await s.asked(await prisma.session.findUniqueOrThrow({ where: { id: today.id } }), sara)) === null);
  const cancelled = await cancelSession(prisma, s.at.id, newId, { now: NOW });
  if (!cancelled.ok) throw new Error(`fixture: cancel ${json(cancelled)}`);
  check("the session cancelled: it is for the one after it", (await target()) === nextWeek.id && titles(await s.asked(nextWeek, sara)) === "Kinematics");
}

async function whom(w: FamilyWorld) {
  console.log("\nFrom whom, and what is done");
  const s = await door(w, "whom");
  const far = await door(w, "far");
  const today = await s.session(0);
  const homework = await s.paper("Kinematics", at(-1, 20));
  const people = {
    before: await s.kid("Before"),
    after: await s.kid("After", { since: day(-3) }),
    dropIn: await s.kid("Dropin", { since: null }),
    booked: await s.kid("Booked", { since: null }),
    left: await s.kid("Left"),
    noAccount: await s.kid("Noaccount", { login: false }),
  };
  await prisma.sessionBooking.create({ data: scopedData(s.at.id, { sessionId: today.id, studentId: people.booked.userId, status: "CONFIRMED" as const }) });
  await prisma.enrollment.updateMany({ where: { studentProfileId: people.left.id }, data: { status: "REMOVED" } });
  const got = Object.fromEntries(await Promise.all(Object.entries(people).map(async ([name, record]) => {
    const question = await s.asked(today, record);
    return [name, question ? `${titles(question)}${question.noAccount ? " no account" : ""}` : "-"] as const;
  })));
  check(
    "enrolled before it was published: asked. Joined after it, a drop-in, one booked place, one who left: never. With no account: told apart",
    sameJson(got, { before: "Kinematics", after: "-", dropIn: "-", booked: "-", left: "-", noAccount: "Kinematics no account" }), json(got),
  );
  await prisma.enrollment.updateMany({ where: { studentProfileId: people.left.id }, data: { status: "ACTIVE", activeSince: day(-2) } });
  check("one who left and came back after it was published starts anew", (await s.asked(today, people.left)) === null);

  const exam = await s.paper("Quiz one", at(-1, 21), { type: "EXAM" });
  const notRequired = await s.paper("Free practice", at(-1, 19), { requiredToEnter: false });
  await s.paper("Still a draft", at(-1, 19), { status: "DRAFT", publishedAt: null });
  const both = await s.asked(today, people.before);
  check("two at once: one question with each title, and nothing that is not required", titles(both) === "Kinematics+Quiz one" && !titles(both).includes(notRequired.title));
  await s.did(homework, people.before, { score: 0 });
  check("a homework handed in with nothing right is done", titles(await s.asked(today, people.before)) === "Quiz one");
  const running = { startedAt: at(-1, 20, 50), lastSeenAt: at(-1, 20, 55), submittedAt: null, finalisedBy: null, score: null, maxScore: null };
  const open = await s.did(exam, people.before, running);
  check("one in progress is not done…", titles(await s.asked(today, people.before, at(-1, 20, 58))) === "Quiz one");
  check("…and is once its time has run out, as Results says", (await s.asked(today, people.before)) === null);
  await prisma.assessmentAttempt.delete({ where: { id: open.id } });

  const keys = new Set(both!.missing.flatMap((item) => Object.keys(item)));
  check("the door is given a title, what kind it is and an id: never a score, an answer or a time", sameJson([...keys].sort(), ["id", "title", "type"]) && sameJson(Object.keys(both!).sort(), ["missing", "noAccount"]) && !/3737|4141|score/i.test(json(both)));
  check("another branch learns nothing with these ids", (await s.asked(today, people.before, NOW, far.at.id)) === null && (await requiredAtSession(prisma, far.at.id, today.id, NOW)) === null && (await notLetInAt(prisma, far.at.id, today.id)).size === 0);

  const counted: Record<string, number> = {};
  const { PrismaClient } = await import("@prisma/client");
  const counter = new PrismaClient({ log: [{ emit: "event", level: "query" }] });
  let queries = 0;
  counter.$on("query", (event) => void (queries += isQuestion(event.query) ? 1 : 0));
  const cost = async (name: string, run: () => Promise<unknown>) => {
    queries = 0;
    await run();
    counted[name] = queries;
  };
  const ask = () => entryQuestion(counter, { centerId: s.at.id, session: today, studentProfileId: people.before.id, now: NOW });
  await cost("door", ask);
  await cost("page", () => requiredAtSession(counter, s.at.id, today.id, NOW));
  for (let index = 0; index < 60; index++) await s.kid(`Many${index}`, { login: false });
  await cost("door of 66", ask);
  await cost("page of 66", () => requiredAtSession(counter, s.at.id, today.id, NOW));
  await cost("page with nothing required", async () => requiredAtSession(counter, s.at.id, (await s.session(21)).id, NOW));
  await counter.$disconnect();
  check(`the door asks one question more, whatever the class; the teacher's page the same few (${json(counted)})`, counted.door === 1 && counted["door of 66"] === 1 && counted.page === counted["page of 66"] && counted.page! <= 10 && counted["page with nothing required"]! <= 4);
}

// ── 3. At the door ──────────────────────────────────────────────────────────

async function atTheDoor(w: FamilyWorld) {
  console.log("\nAt the door, through the desk's own action");
  const { checkInAction } = await realActions<{ checkInAction: Action }>(DESK);
  const s = await door(w, "door");
  const today = await s.session(0, ALL_DAY);
  const [homework, exam] = [await s.paper("Kinematics", at(-1, 20)), await s.paper("Quiz one", at(-1, 21), { type: "EXAM" })];
  const press = (record: { id: string }, more: Record<string, string> = {}) => {
    signIn(s.desk.id, s.at.id);
    return checkInAction({}, form({ locale: "en", sessionId: today.id, studentProfileId: record.id, joinAs: "session", ...more }));
  };
  const pay = { paymentMethodId: s.cash.id };
  const state = async (record: { id: string }) => {
    const [row, decided] = [await s.row(today, record), await s.decision(today, record)];
    // Present or Late is the clock's answer, and the session began at midnight.
    const mark = !row ? "no row" : row.attendanceStatus === "ABSENT" ? "ABSENT" : "in";
    return `${mark}, ${row?.payments.length ?? 0} paid, ${decided ? `${decided.outcome}${decided.cameInAt ? " came in" : ""}` : "nothing"}`;
  };

  const [sara, omar, done, half, guest] = [await s.kid("Sara"), await s.kid("Omar"), await s.kid("Done"), await s.kid("Half"), await s.kid("Guest", { since: null })];
  await s.did(homework, done);
  await s.did(exam, done);
  await s.did(exam, half);
  const question = await press(sara, pay);
  check("asked once, with both titles, before anything is written", question.error === "requiredNotDone" && titles(question.entryWarning) === "Kinematics+Quiz one" && (await state(sara)) === "no row, 0 paid, nothing", json(question));
  check("the score of another exam is nowhere in what the desk receives", !/3737|4141|score|deadline|window|submitted/i.test(json(await press(half))));
  check("whoever did it all is checked in and pays with no question", wordOf(await press(done, pay)) === "saved" && (await state(done)) === "in, 1 paid, nothing", await state(done));
  check("a drop-in is never asked", wordOf(await press(guest, { ...pay, gradeDecision: "continue" })) === "saved" && (await state(guest)) === "in, 1 paid, nothing", await state(guest));

  check("Let in anyway: checked in, the payment taken as always, and it is written down", wordOf(await press(sara, { ...pay, entryAnswer: "letIn" })) === "saved" && (await state(sara)) === "in, 1 paid, ALLOWED came in", await state(sara));
  const again = await press(sara, { ...pay, entryAnswer: "letIn" });
  check("the same form again answers the same way and writes nothing twice", (again.status === "saved" || again.error === "alreadyPaid") && (await state(sara)) === "in, 1 paid, ALLOWED came in" && (await s.audits("attendance.entry.allowed")).length === 1, json(again));
  const paid = (await s.row(today, sara))!.payments[0]!;
  const usual = (await s.row(today, done))!.payments[0]!;
  check("…with the price and shares of any other payment", sameJson([paid.amount, paid.centerShareSnapshot, paid.teacherShareSnapshot], [usual.amount, usual.centerShareSnapshot, usual.teacherShareSnapshot]));

  check("Not let in: no attendance, no payment, one small record", wordOf(await press(omar, { ...pay, entryAnswer: "notLetIn" })) === "notLetIn" && (await state(omar)) === "no row, 0 paid, REFUSED", await state(omar));
  const [record] = await s.audits("attendance.entry.refused");
  check("…who pressed it and when, in the record and in the log, ids only", (await s.decision(today, omar))?.decidedBy === s.desk.id && record?.actorUserId === s.desk.id && record.entityId === today.id && sameJson(record.after, { studentProfileId: omar.id, about: "HOMEWORK" }), json(record?.after));
  await press(omar, { ...pay, entryAnswer: "notLetIn" });
  check("pressed again, it stays one record and one line in the log", (await s.audits("attendance.entry.refused")).length === 1 && (await prisma.sessionEntryDecision.count({ where: { sessionId: today.id, studentProfileId: omar.id } })) === 1);
  check("he comes back and is asked again; then let in, with the payment", (await press(omar, pay)).error === "requiredNotDone" && wordOf(await press(omar, { ...pay, entryAnswer: "letIn" })) === "saved" && (await state(omar)) === "in, 1 paid, ALLOWED came in", await state(omar));

  const lina = await s.kid("Lina");
  await press(lina, { entryAnswer: "notLetIn" });
  await s.did(homework, lina);
  await s.did(exam, lina);
  check("refused, then did it at the door: checked in as always, and the refusal no longer counts", wordOf(await press(lina, pay)) === "saved" && (await state(lina)) === "in, 1 paid, REFUSED came in" && !(await notLetInAt(prisma, s.at.id, today.id)).has(lina.id), await state(lina));
  check("one who did it meanwhile is not refused: check them in", wordOf(await press(await freshDone(s, homework, exam), { entryAnswer: "notLetIn" })) === "entryNotNeeded");
  check("one already in is not refused either", wordOf(await press(sara, { entryAnswer: "notLetIn" })) !== "notLetIn" && (await state(sara)) === "in, 1 paid, ALLOWED came in");

  // Two people, two devices, one student.
  for (const [first, second] of [["letIn", "letIn"], ["letIn", "notLetIn"], ["notLetIn", "letIn"]] as const) {
    const student = await s.kid(`${first}${second}`);
    const answers = await Promise.all([press(student, { ...pay, entryAnswer: first }), press(student, { ...pay, entryAnswer: second })]);
    const after = await state(student);
    check(`two at the desk answer ${first} and ${second} at once: in once, paid once, and not refused`, after === "in, 1 paid, ALLOWED came in" && answers.some((answer) => wordOf(answer) === "saved"), `${answers.map(wordOf).join()} → ${after}`);
  }
  const twice = await s.kid("Twice");
  await Promise.all([press(twice, { entryAnswer: "notLetIn" }), press(twice, { entryAnswer: "notLetIn" })]);
  check("two refusals at once are one", (await state(twice)) === "no row, 0 paid, REFUSED" && (await prisma.sessionEntryDecision.count({ where: { studentProfileId: twice.id } })) === 1);

  const noLogin = await s.kid("Nologin", { login: false });
  const apart = await press(noLogin);
  check("a student with no account: the desk reads that they could not do it, and may let them in", apart.entryWarning?.noAccount === true && wordOf(await press(noLogin, { ...pay, entryAnswer: "letIn" })) === "saved");

  // The premium ends: what was published still asks (D-BUG6-3: nothing already made is lost).
  await prisma.user.update({ where: { id: s.teacher.id }, data: { premiumUntil: at(-1) } });
  const [nour, zain] = [await s.kid("Nour"), await s.kid("Zain")];
  check("the teacher's premium ended: the door still asks", (await press(nour)).error === "requiredNotDone");

  // Switched off while the class is at the door (its session has started, so this is the row itself).
  await prisma.assessment.updateMany({ where: { centerId: s.at.id }, data: { requiredToEnter: false } });
  check(
    "switched off between the question and the answer: Let in anyway is an ordinary check-in, and nobody is refused",
    wordOf(await press(nour, { ...pay, entryAnswer: "letIn" })) === "saved" && (await state(nour)) === "in, 1 paid, nothing" && wordOf(await press(zain, { entryAnswer: "notLetIn" })) === "entryNotNeeded" && (await state(zain)) === "no row, 0 paid, nothing",
  );
  await prisma.assessment.updateMany({ where: { centerId: s.at.id }, data: { requiredToEnter: true } });

  // The question cannot be answered: its table is locked, for longer than the wait.
  // What the same press costs when nothing is locked is this line's own time, and is not the wait.
  const prompt = await s.kid("Prompt");
  const clock = performance.now();
  await press(prompt, { ...pay, entryAnswer: "letIn" });
  const unblocked = Math.round(performance.now() - clock);
  const slow = await s.kid("Slow");
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  let locked = () => {};
  const ready = new Promise<void>((resolve) => (locked = resolve));
  const lock = prisma.$transaction(async (tx) => {
    await tx.$executeRaw`LOCK TABLE "Assessment" IN ACCESS EXCLUSIVE MODE`;
    locked();
    await held;
  }, { timeout: 2 * unblocked + 20_000 });
  await ready;
  const started = performance.now();
  const giveUp = setTimeout(release, unblocked + 10_000);
  const through = await press(slow, pay);
  const waited = Math.round(performance.now() - started);
  clearTimeout(giveUp);
  release();
  await lock;
  check(`a question that is not answered in time stops nobody: checked in and paid after ${waited} ms (${unblocked} ms with nothing in the way)`, wordOf(through) === "saved" && (await state(slow)) === "in, 1 paid, nothing" && waited < unblocked + ENTRY_QUESTION_MS + 3_000, `${wordOf(through)} ${await state(slow)}`);
  const broken = new Proxy(prisma, { get: (target, key) => (key === "$queryRaw" ? () => { throw new Error("no database"); } : Reflect.get(target, key)) });
  check("…and one that fails is no question", (await askAtDoor(broken as typeof prisma, { centerId: s.at.id, session: today, studentProfileId: zain.id, now: NOW })) === null);

  signIn(s.colleague.id, s.at.id);
  const outsider = await checkInAction({}, form({ locale: "en", sessionId: today.id, studentProfileId: zain.id, joinAs: "session", entryAnswer: "notLetIn" }));
  check("Not let in needs the same right as the check-in", outsider.error === "forbidden" && (await state(zain)) === "no row, 0 paid, nothing", json(outsider));
}

async function freshDone(s: Door, ...papers: { id: string }[]) {
  const record = await s.kid("Meanwhile");
  for (const paper of papers) await s.did(paper, record);
  return record;
}

// ── 4. After the session ────────────────────────────────────────────────────

async function afterwards(w: FamilyWorld) {
  console.log("\nWhen the session closes");
  const s = await door(w, "close");
  const past = await s.session(-7, { status: "COMPLETED", closedAt: at(-6, 0) });
  const today = await s.session(0);
  const homework = await s.paper("Kinematics", at(-1, 20));
  const during = at(0, 16, 10);
  const [refused, came, letIn, never, did] = [await s.kid("Refused"), await s.kid("Came"), await s.kid("Letin"), await s.kid("Never"), await s.kid("Did")];
  await s.kid("Noacc", { login: false });
  await s.kid("Joined", { since: day(-3) });
  for (const record of [refused, never]) await createAttendance(prisma, { centerId: s.at.id, sessionId: past.id, studentProfileId: record.id, enrollmentId: null, isDropIn: false, recordedBy: s.owner.id }, { historicalBackfill: true, status: "ABSENT" });
  await s.did(homework, did);
  const who = (record: { id: string }) => ({ centerId: s.at.id, session: today, studentProfileId: record.id, actorUserId: s.desk.id, now: during });
  for (const record of [refused, came]) await refuseEntry(prisma, who(record));
  await letInAnyway(prisma, { ...who(came), about: "HOMEWORK" }, { create: { enrollmentId: null, isDropIn: false } });
  await letInAnyway(prisma, { ...who(letIn), about: "HOMEWORK" }, { create: { enrollmentId: null, isDropIn: false } });
  await createAttendance(prisma, { centerId: s.at.id, sessionId: today.id, studentProfileId: did.id, enrollmentId: null, isDropIn: false, recordedBy: s.desk.id }, { now: during });

  const mother = await w.person("mother", { intent: "PARENT" });
  await w.accept(mother, await w.codeFrom(s.at, refused, s.manager));
  await w.accept(mother, await w.codeFrom(s.at, never, s.manager));
  await prisma.user.update({ where: { id: mother.id }, data: { childAbsentSince: at(-10) } });
  await prisma.familyLink.updateMany({ where: { parentUserId: mother.id }, data: { createdAt: at(-10) } });
  await prisma.familyAccess.updateMany({ where: { parentUserId: mother.id }, data: { codeAt: at(-10) } });

  const live = await requiredAtSession(prisma, s.at.id, today.id, during);
  const doorOf = (state: typeof live) => Object.fromEntries((state?.students ?? []).map((student) => [student.firstName, student.noAccount ? "no account" : (student.door ?? (student.missing.length ? "not done" : "done"))]));
  check("while it runs the teacher sees who did not do it, who was let in anyway and who was not", sameJson(doorOf(live), { Refused: "notLetIn", Came: "letIn", Letin: "letIn", Never: "not done", Did: "done", Noacc: "no account" }), json(doorOf(live)));
  check("the numbers leave out whoever could not do it, and whoever it is not required of", sameJson(live?.counts, { of: 5, did: 1, letIn: 2, notLetIn: 1 }), json(live?.counts));

  const closed = await closeSession(prisma, s.at.id, today.id, { closedBy: s.owner.id, now: at(0, 18, 5) });
  if (!closed.ok) throw new Error(`fixture: close ${json(closed)}`);
  const rows = Object.fromEntries((await prisma.sessionAttendee.findMany({ where: { sessionId: today.id }, include: { studentProfile: { select: { firstName: true } } } })).map((row) => [row.studentProfile?.firstName ?? "?", `${row.attendanceStatus}${row.notLetIn ? ` ${row.notLetIn}` : ""}`]));
  check("whoever was not let in is Absent as before, and says why; let in, refused then let in, and never came say nothing", sameJson(Object.fromEntries(Object.entries(rows).sort()), { Came: "PRESENT", Did: "PRESENT", Joined: "ABSENT", Letin: "PRESENT", Never: "ABSENT", Noacc: "ABSENT", Refused: "ABSENT HOMEWORK" }), json(rows));
  check("the numbers stand after it closed", sameJson((await requiredAtSession(prisma, s.at.id, today.id, at(1)))?.counts, live?.counts));

  const notices = await prisma.notification.findMany({ where: { centerId: s.at.id, kind: "REQUIRED_ENTRY_CLOSED" } });
  check("the session's teacher gets one notice, with ids alone, and nobody else does", notices.length === 1 && notices[0]!.userId === s.teacher.id && sameJson(notices[0]!.payload, { sessionId: today.id }), json(notices));
  await closeSessionIfDayOver(prisma, s.at.id, today.id, at(2));
  check("…once, however it is closed", (await prisma.notification.count({ where: { centerId: s.at.id, kind: "REQUIRED_ENTRY_CLOSED" } })) === 1);
  const [teacherBell, motherBell, motherBellAr] = bells([[s.teacher.id, "en"], [mother.id, "en"], [mother.id, "ar"]]);
  check("it says the numbers", /1 of 5 did it\. 2 were let in anyway\. 1 was not let in\./.test(teacherBell!), said(teacherBell!));
  check("a parent reads that the child came and was not let in, in place of 'was absent'", /Refused[^"]* came to [^"]*, but was not let in: homework not done\./.test(motherBell!) && !/Refused[^"]* was absent/.test(motherBell!), said(motherBell!));
  check("…and of the child who never came, that they were absent", /Never[^"]* was absent from/.test(motherBell!));
  check("…in Arabic too", /لم يُسمح بالدخول: الواجب لم يُحل/.test(motherBellAr!), said(motherBellAr!));

  const scope = { centerId: s.at.id, floor: null, zone: TZ, now: at(1) };
  const absent = async (record: { id: string }) => (await followUpOf(prisma, scope, record.id))?.reasons.some((reason) => reason.kind === "absent") ?? false;
  check(`Follow up: absent ${FOLLOW_UP.absencesInARow} times in a row counts for one who never came, and not for one who was not let in`, (await absent(never)) && !(await absent(refused)));
  const streak = (record: { id: string }) => consecutiveAbsenceCount(prisma, s.at.id, s.mine.id, record.id, day(1));
  check("…and neither does the class's own list", (await streak(refused)) < (await streak(never)), json([await streak(refused), await streak(never)]));
  const words: ContactWords = (key, values) => `${key} ${json(values ?? {})}`;
  const card = await contactCard(prisma, {
    ...scope, studentProfileId: refused.id, place: { kind: "session", sessionId: today.id }, locale: "en", sender: inBoth(() => "Center"), words: { en: words, ar: words }, sayParentUsesApp: false,
  });
  const topics = card?.messages.map((message) => message.topic) ?? [];
  check("Contact offers a message that says so, and none that says they were absent", topics.includes("notLetIn") && !topics.some((topic) => topic.startsWith("absent")), json(topics));

  // Nothing required, or nobody who could: no notice at all.
  const quiet = await door(w, "quiet");
  const plain = await quiet.session(0);
  await quiet.kid("Someone");
  await closeSession(prisma, quiet.at.id, plain.id, { closedBy: quiet.owner.id, now: at(0, 18, 5) });
  const alone = await door(w, "alone");
  const only = await alone.session(0);
  await alone.paper("Kinematics", at(-1, 20));
  await alone.kid("Nologin", { login: false });
  await closeSession(prisma, alone.at.id, only.id, { closedBy: alone.owner.id, now: at(0, 18, 5) });
  check("no notice where nothing was required, or where nobody could have done it", (await prisma.notification.count({ where: { centerId: { in: [quiet.at.id, alone.at.id] }, kind: "REQUIRED_ENTRY_CLOSED" } })) === 0);
}

/** The notifications page of each person, as it is sent. */
const bells = (who: [string, "en" | "ar"][]) => pageOutputs(who.map(([userId, locale]): PageRequest => ({ file: "app/[locale]/notifications/page.tsx", userId, locale }))).map((row) => (row.stopped.length ? `stopped: ${row.stopped.join()}` : row.output));
const said = (output: string) => (output.match(/"[^"]*(?:did it|absent|let in|يُسمح)[^"]*"/g) ?? [output.slice(0, 300)]).join(" | ");

// ── 5. The switch ───────────────────────────────────────────────────────────

async function theSwitch(w: FamilyWorld) {
  console.log("\nThe switch");
  const s = await door(w, "switch");
  const me = { userId: s.teacher.id };
  const set = async (id: string, on: boolean, now = NOW, teacher = s.teacherIs, actor = me) => {
    const result = await setRequiredToEnter(prisma, actor, teacher, id, on, now);
    return result.ok ? "ok" : result.error;
  };
  const isOn = async (id: string) => (await prisma.assessment.findUniqueOrThrow({ where: { id } })).requiredToEnter;
  const premium = (until: Date) => prisma.user.update({ where: { id: s.teacher.id }, data: { premiumUntil: until } });
  const [target, after] = [await s.session(2), await s.session(9)];
  const homework = await s.paper("Kinematics", at(1, 20), { requiredToEnter: false, showScore: true });
  const sara = await s.kid("Sara");
  await s.did(homework, sara);

  check("off at first, in a new draft", assessmentDefaults("HOMEWORK").requiredToEnter === false && assessmentDefaults("EXAM").requiredToEnter === false);
  const before = await prisma.assessment.findUniqueOrThrow({ where: { id: homework.id } });
  check("on after students have started: only the switch changes, no question, time or score", (await set(homework.id, true)) === "ok" && sameJson({ ...(await prisma.assessment.findUniqueOrThrow({ where: { id: homework.id } })), updatedAt: null, requiredToEnter: null }, { ...before, updatedAt: null, requiredToEnter: null }) && (await isOn(homework.id)) && (await prisma.assessmentAttempt.count({ where: { assessmentId: homework.id, score: 3737 } })) === 1);
  check("off again, until the session it is for starts", (await set(homework.id, false, at(2, 15, 59))) === "ok" && !(await isOn(homework.id)));
  check("not on once it has closed", (await set(homework.id, true, at(1, 20, 1))) === "passed" && (await set(homework.id, true, at(1, 19, 59))) === "ok");
  check("not off once that session has started", (await set(homework.id, false, at(2, 16))) === "sessionStarted" && (await isOn(homework.id)));
  await premium(at(-1));
  check("without premium it can still be switched off, and not on", (await set(homework.id, false)) === "ok" && (await set(homework.id, true)) === "premiumRequired" && !(await isOn(homework.id)));
  await premium(at(60));
  const colleague = await prisma.membership.findFirstOrThrow({ where: { centerId: s.at.id, userId: s.colleague.id } });
  check("not by another teacher", (await set(homework.id, true, NOW, { centerId: s.at.id, membershipId: colleague.id, userId: s.colleague.id }, { userId: s.colleague.id })) !== "ok" && !(await isOn(homework.id)));

  const examSession = await s.session(3, { kind: "EXAM" as SessionKind, bookingMode: "INSTANT", isManual: true });
  const attached = await s.paper("In the room", at(3, 17), { type: "EXAM", requiredToEnter: false, sessionId: examSession.id, examSessionId: examSession.id });
  check("never for an exam attached to an exam session", (await set(attached.id, true)) === "notForExamSession");
  const forced = await prisma.assessment.update({ where: { id: attached.id }, data: { requiredToEnter: true } }).then(() => "written", () => "refused");
  check("…and the database refuses it too", forced === "refused");

  const log = await s.audits("assessment.required");
  check("each change is in the log, ids and the switch only", log.length === 4 && log.every((row) => sameJson(Object.keys(row.after as object).sort(), ["requiredToEnter", "teacherMembershipId"])), json(log.map((row) => row.after)));

  // The builder: a draft carries it, and publishing keeps it.
  const draft = {
    ...assessmentDefaults("HOMEWORK"), title: "From the builder", instructions: null, windowStart: null, windowEnd: null, deadline: at(1, 20), requiredToEnter: true,
    questions: [{ kind: "MULTIPLE_CHOICE" as const, text: "2 + 2?", points: 1, options: [{ text: "4", isCorrect: true }, { text: "5", isCorrect: false }] }],
  };
  const made = await createAssessment(prisma, me, s.teacherIs, { type: "HOMEWORK", sessionId: s.lesson.id, draft }, NOW);
  if (!made.ok) throw new Error(`fixture: draft ${json(made)}`);
  const kept = await isOn(made.id);
  const off = await saveAssessmentDraft(prisma, me, s.teacherIs, made.id, { ...draft, requiredToEnter: false }, NOW);
  const gone = await isOn(made.id);
  await saveAssessmentDraft(prisma, me, s.teacherIs, made.id, draft, NOW);
  const published = await publishAssessment(prisma, me, s.teacherIs, made.id, NOW);
  check("a draft keeps it, a save changes it, and publishing carries it", kept && off.ok && !gone && published.ok && (await isOn(made.id)), json([off, published]));
  const { payloadFromRow } = await realActions<typeof import("../app/[locale]/(teacher)/teacher/assessments/initial.ts")>("app/[locale]/(teacher)/teacher/assessments/initial.ts");
  const reread = await findTeacherAssessment(prisma, s.teacherIs, made.id);
  check("the builder opens it as it was saved", reread !== null && payloadFromRow(reread, TZ).requiredToEnter);
  check("a later closing time is allowed as before, and it is for the session after that", (await entryTarget(prisma, s.at.id, made.id))?.sessionId === target.id && (await extendAssessment(prisma, me, s.teacherIs, made.id, at(2, 20), NOW)).ok && (await entryTarget(prisma, s.at.id, made.id))?.sessionId === after.id);
  check("back to a draft, it asks nobody", (await unpublishAssessment(prisma, me, s.teacherIs, made.id, NOW)).ok && (await entryTarget(prisma, s.at.id, made.id)) === null);

  console.log("\nThe switch, by the pages' own actions");
  const { setRequiredAction } = await realActions<{ setRequiredAction: Action }>(SWITCH);
  const { assistantSetRequiredAction } = await realActions<{ assistantSetRequiredAction: Action }>(HELP);
  const live = await s.paper("Vectors", new Date(Date.now() + 3 * 86_400_000), { requiredToEnter: false });
  const post = { locale: "en", centerId: s.at.id, assessmentId: live.id };
  signIn(s.teacher.id, s.at.id);
  check("the teacher's button, both ways", sameJson([wordOf(await setRequiredAction({}, form({ ...post, required: "on" }))), await isOn(live.id), wordOf(await setRequiredAction({}, form({ ...post, required: "off" }))), await isOn(live.id)], ["requiredOn", true, "requiredOff", false]));
  for (const [name, id] of [["a colleague", s.colleague.id], ["the Owner", s.owner.id], ["the desk", s.desk.id], ["a student", sara.userId]] as const) {
    signIn(id, s.at.id);
    const refused = wordOf(await setRequiredAction({}, form({ ...post, required: "on" })));
    check(`${name} is refused by direct call`, ["forbidden", "notFound"].includes(refused) && !(await isOn(live.id)), refused);
  }
  const helper = await w.person("helper");
  const link = await prisma.teacherAssistant.create({ data: { teacherUserId: s.teacher.id, assistantUserId: helper.id, preset: "GRADER", grants: { create: PRESET_PERMISSIONS.GRADER.map((permission) => ({ permission })) } } });
  const helps = async (required: "on" | "off") => {
    signIn(helper.id, "");
    return wordOf(await assistantSetRequiredAction({}, form({ ...post, teacherId: s.teacher.id, required })));
  };
  check("an assistant without that right is refused", ["forbidden", "notFound"].includes(await helps("on")) && !(await isOn(live.id)));
  await prisma.assistantPermissionGrant.deleteMany({ where: { assistantId: link.id } });
  await prisma.assistantPermissionGrant.createMany({ data: PRESET_PERMISSIONS.CO_TEACHER.map((permission) => ({ assistantId: link.id, permission })) });
  check("a co-teacher assistant switches it for their teacher", (await helps("on")) === "requiredOn" && (await isOn(live.id)));
  const last = (await s.audits("assessment.required")).at(-1);
  check("…and the log names both", last?.actorUserId === helper.id && last.onBehalfOfUserId === s.teacher.id);
  await premium(at(-1));
  check("after the teacher's premium ended the assistant can only switch it off", (await helps("off")) === "requiredOff" && ["forbidden", "premiumRequired"].includes(await helps("on")) && !(await isOn(live.id)));
}

// ── 6. A private workspace ──────────────────────────────────────────────────

async function workspace(w: FamilyWorld) {
  console.log("\nA private workspace, and its assistant");
  const p = await privateTeacher(prisma, w, "ws");
  const klass = await classAt(prisma, w, p.at, p.teacher.id, "none");
  const session = (offset: number, more: Partial<Prisma.SessionUncheckedCreateInput> = {}) =>
    prisma.session.create({ data: scopedData(p.at.id, { classGroupId: klass.id, teacherId: p.teacher.id, date: day(offset), startTime: "10:00", endTime: "11:00", timezone: TZ, priceSnapshot: 12_000, ...more }) });
  const [lesson, today] = [await session(-12, { status: "COMPLETED", closedAt: at(-12, 18) }), await session(0, ALL_DAY)];
  const membership = await prisma.membership.findFirstOrThrow({ where: { centerId: p.at.id, userId: p.teacher.id } });
  const { paper, did } = paperAt(p.at.id, klass.id, membership.id, p.teacher.id, lesson.id);
  const homework = await paper("Kinematics", at(-1, 20));
  let phone = 40;
  const kid = async (first: string) => {
    const id = await p.add(first, `010555000${phone++}`);
    const account = await w.person(`ws-${first}`, { first });
    const { userId } = await prisma.studentProfile.findUniqueOrThrow({ where: { id } });
    await prisma.user.update({ where: { id: userId }, data: { authId: `gate-${account.id}` } });
    await prisma.enrollment.create({ data: scopedData(p.at.id, { classGroupId: klass.id, studentProfileId: id, status: "ACTIVE", activeSince: day(-20) }) });
    return { id };
  };
  const [hana, ali, mona, done] = [await kid("Hana"), await kid("Ali"), await kid("Mona"), await kid("Done")];
  await did(homework, done);
  const own = await realActions<Record<string, Action>>(ROOM);
  const helping = await realActions<Record<string, Action>>(ROOM_HELP);
  const [checkIn, assistantCheckIn] = [own, helping].map((actions) => Object.entries(actions).find(([name]) => /checkin/i.test(name))![1]) as [Action, Action];
  const press = (record: { id: string }, more: Record<string, string> = {}) => {
    signIn(p.teacher.id, "");
    return checkIn({}, form({ locale: "en", workspaceId: p.at.id, sessionId: today.id, studentProfileId: record.id, ...more }));
  };
  const state = async (record: { id: string }) => {
    const [row, decided] = await Promise.all([prisma.sessionAttendee.findFirst({ where: { sessionId: today.id, studentProfileId: record.id } }), prisma.sessionEntryDecision.findFirst({ where: { sessionId: today.id, studentProfileId: record.id } })]);
    return `${!row ? "no row" : row.attendanceStatus === "ABSENT" ? "ABSENT" : "in"} ${decided?.outcome ?? "-"}`;
  };
  const question = await press(hana);
  check("the same question, and nothing written", question.error === "requiredNotDone" && titles(question.entryWarning) === "Kinematics" && (await state(hana)) === "no row -", json(question));
  check("Not let in, then Let in anyway", wordOf(await press(hana, { entryAnswer: "notLetIn" })) === "notLetIn" && (await state(hana)) === "no row REFUSED" && !wordOf(await press(hana, { entryAnswer: "letIn" })).includes("required") && (await state(hana)) === "in ALLOWED", await state(hana));
  check("whoever did it is asked nothing", !(await press(done)).error && (await state(done)) === "in -");
  const helper = await w.person("ws-helper");
  await prisma.teacherAssistant.create({ data: { teacherUserId: p.teacher.id, assistantUserId: helper.id, preset: "CO_TEACHER", grants: { create: PRESET_PERMISSIONS.CO_TEACHER.map((permission) => ({ permission })) } } });
  const helps = (record: { id: string }, more: Record<string, string> = {}) => {
    signIn(helper.id, "");
    return assistantCheckIn({}, form({ locale: "en", teacherId: p.teacher.id, workspaceId: p.at.id, sessionId: today.id, studentProfileId: record.id, ...more }));
  };
  check("their assistant is asked the same, and answers", (await helps(ali)).error === "requiredNotDone" && wordOf(await helps(ali, { entryAnswer: "notLetIn" })) === "notLetIn" && (await state(ali)) === "no row REFUSED");
  const [log] = await prisma.auditLog.findMany({ where: { centerId: p.at.id, action: "attendance.entry.refused" }, orderBy: { createdAt: "desc" }, take: 1 });
  check("…and the log names both", log?.actorUserId === helper.id && log.onBehalfOfUserId === p.teacher.id);
  const stranger = await w.person("ws-stranger");
  signIn(stranger.id, "");
  const refused = await checkIn({}, form({ locale: "en", workspaceId: p.at.id, sessionId: today.id, studentProfileId: mona.id, entryAnswer: "notLetIn" }));
  check("nobody else is, or can refuse", Boolean(refused.error) && refused.error !== "requiredNotDone" && (await state(mona)) === "no row -", json(refused));
  const numbers = await requiredAtSession(prisma, p.at.id, today.id, new Date());
  check("the session's card counts the same way", sameJson(numbers?.counts, { of: 4, did: 1, letIn: 1, notLetIn: 1 }), json(numbers?.counts));
}

// ── 7. What the pages send ──────────────────────────────────────────────────

const C = "app/[locale]/(center)";
const T = "app/[locale]/(teacher)/teacher";
const S = "app/[locale]/(student)/student";
const P = "app/[locale]/(parent)/parent";
const A = "app/[locale]/(assistant)/assistant/[teacherId]";

async function pages(w: FamilyWorld) {
  console.log("\nWhat the pages send");
  const s = await door(w, "pages");
  const past = await s.session(-7);
  const old = await s.paper("Oldhomework", at(-8, 20), { publishedAt: at(-11) });
  const [sara, other] = [await s.kid("Sara"), await s.kid("Otherchild")];
  await refuseEntry(prisma, { centerId: s.at.id, session: past, studentProfileId: sara.id, actorUserId: s.desk.id, now: at(-7, 16, 5) });
  await s.did(old, other);
  await closeSession(prisma, s.at.id, past.id, { closedBy: s.owner.id, now: at(-7, 18, 30) });
  const today = await s.session(0, ALL_DAY);
  const homework = await s.paper("Kinematics", at(-1, 20), { showScore: true });
  await s.did(homework, other);
  const upcoming = await s.session(3);
  const soon = await s.paper("Vectorsheet", at(3, 10));
  const plainExam = await s.paper("Freeexam", at(4, 10), { type: "EXAM", requiredToEnter: false });
  await refuseEntry(prisma, { centerId: s.at.id, session: today, studentProfileId: sara.id, actorUserId: s.desk.id, now: new Date() });
  const parent = await w.person("father", { intent: "PARENT" });
  await w.accept(parent, await w.codeFrom(s.at, sara, s.manager));
  const helper = await w.person("pages-helper");
  await prisma.teacherAssistant.create({ data: { teacherUserId: s.teacher.id, assistantUserId: helper.id, preset: "CO_TEACHER", grants: { create: PRESET_PERMISSIONS.CO_TEACHER.map((permission) => ({ permission })) } } });

  const kid = { userId: sara.userId };
  const dad = { userId: parent.id, search: { child: sara.id } };
  const requests = (["en", "ar"] as const).flatMap((locale): (PageRequest & { key: string })[] => [
    { key: "desk today", userId: s.desk.id, locale, file: `${C}/sessions/[id]/page.tsx`, params: { id: today.id } },
    { key: "desk past", userId: s.desk.id, locale, file: `${C}/sessions/[id]/page.tsx`, params: { id: past.id } },
    { key: "teacher today", userId: s.teacher.id, locale, file: `${T}/sessions/[id]/page.tsx`, params: { id: today.id } },
    { key: "teacher past", userId: s.teacher.id, locale, file: `${T}/sessions/[id]/page.tsx`, params: { id: past.id } },
    { key: "teacher next", userId: s.teacher.id, locale, file: `${T}/sessions/[id]/page.tsx`, params: { id: upcoming.id } },
    { key: "teacher homework", userId: s.teacher.id, locale, file: `${T}/assessments/[id]/page.tsx`, params: { id: soon.id } },
    { key: "colleague", userId: s.colleague.id, locale, file: `${T}/sessions/[id]/page.tsx`, params: { id: today.id } },
    { key: "assistant class", userId: helper.id, locale, file: `${A}/classes/[id]/page.tsx`, params: { teacherId: s.teacher.id, id: s.mine.id } },
    { key: "student list", ...kid, locale, file: `${S}/assessments/page.tsx` },
    { key: "student one", ...kid, locale, file: `${S}/assessments/[id]/page.tsx`, params: { id: soon.id } },
    { key: "student session", ...kid, locale, file: `${S}/sessions/[centerId]/[sessionId]/page.tsx`, params: { centerId: s.at.id, sessionId: upcoming.id } },
    { key: "student past", ...kid, locale, file: `${S}/sessions/[centerId]/[sessionId]/page.tsx`, params: { centerId: s.at.id, sessionId: past.id } },
    { key: "student schedule", ...kid, locale, file: `${S}/schedule/page.tsx` },
    { key: "parent list", ...dad, locale, file: `${P}/assessments/page.tsx` },
    { key: "parent one", ...dad, locale, file: `${P}/assessments/[id]/page.tsx`, params: { id: soon.id } },
    { key: "parent session", ...dad, locale, file: `${P}/sessions/[sessionId]/page.tsx`, params: { sessionId: upcoming.id } },
    { key: "parent past", ...dad, locale, file: `${P}/sessions/[sessionId]/page.tsx`, params: { sessionId: past.id } },
    { key: "parent schedule", ...dad, locale, file: `${P}/page.tsx` },
  ]);
  const got = pageOutputs(requests.map(({ file, userId, locale, params, search }): PageRequest => ({ file, userId, locale, params, search }))).map((row, index) => ({ ...row, key: requests[index]!.key, locale: requests[index]!.locale as "en" | "ar" }));
  const of = (...keys: string[]) => got.filter((row) => keys.includes(row.key));
  const bad = (rows: typeof got) => rows.map((row) => `${row.key} ${row.locale}`).join();
  const stopped = got.filter((row) => row.stopped.length > 0 && row.key !== "colleague");
  check("every page opens, in both languages", stopped.length === 0, stopped.map((row) => `${row.key} ${row.locale}: ${row.stopped.join()}`).join(" | "));
  const unsaid = got.filter((row) => /MISSING_MESSAGE|RequiredEntry\.|TeacherAssessments\.required/.test(row.output));
  check("no text is missing", unsaid.length === 0, bad(unsaid));
  const NOTE = { en: "Came, but was not let in: homework not done", ar: "تم الحضور، لكن لم يُسمح بالدخول: الواجب لم يُحل" };
  const whyMissing = of("desk today", "desk past", "teacher past", "student past", "student schedule", "parent past", "parent schedule").filter((row) => !row.output.includes(NOTE[row.locale]) && !/"notLetIn":"HOMEWORK"/.test(row.output));
  check("the reason is beside the absence: the branch's page, the teacher's, the student's and the parent's", whyMissing.length === 0, bad(whyMissing));

  const branch = of("desk today", "desk past");
  const leak = branch.filter((row) => /3737|4141|Vectorsheet|Freeexam|Kinematics|Oldhomework|data-required-card/.test(row.output));
  check("the branch's page has no score, no answer, no title and no other exam — the desk learns a title only when it asks", leak.length === 0, bad(leak));
  const card = of("teacher today", "teacher past");
  check("the teacher's page has the card, with the numbers", card.every((row) => /data-required-card/.test(row.output)) && of("teacher today").every((row) => row.output.includes(row.locale === "en" ? "Required: 1 of 2 did it" : "أنجزه ١ من ٢")), bad(card.filter((row) => !/data-required-card/.test(row.output))));
  check("…before the session starts too", of("teacher next").every((row) => row.output.includes("Vectorsheet") && row.output.includes(row.locale === "en" ? "Required: 0 of 2 did it" : "أنجزه ٠ من ٢")));
  check("their co-teacher assistant sees it on the class's page", of("assistant class").every((row) => /data-assistant-required/.test(row.output)));
  check("another teacher finds no such session", of("colleague").every((row) => row.stopped.join() === "notFound"));
  check("the homework's own page has the switch, and the session it is for", of("teacher homework").every((row) => /data-required-to-enter/.test(row.output)));

  const family = of("student list", "student one", "student session", "student past", "student schedule", "parent list", "parent one", "parent session", "parent past", "parent schedule");
  const marked = of("student list", "student one", "parent list", "parent one").filter((row) => !/data-required-to-enter/.test(row.output));
  check("the student and the parent read which session it is needed for, in the list and on its page", marked.length === 0, bad(marked));
  check("…and on the session's page, with whether it is done", of("student session", "parent session").every((row) => row.output.includes("Vectorsheet") && row.output.includes(row.locale === "en" ? "Required to enter this session" : "مطلوب لدخول هذه الحصة")));
  check("one that is not required says nothing", of("student one").every((row) => (row.output.match(/data-required-to-enter/g) ?? []).length === 1) && plainExam.requiredToEnter === false);
  const others = family.filter((row) => ["Otherchild", other.id, other.userId, s.desk.id].some((secret) => row.output.includes(secret)));
  check("nothing about another student, or who was at the door", others.length === 0, bad(others));
  console.log(`  ····  questions to the database: ${got.filter((row) => row.locale === "en").map((row) => `${row.key} ${row.queries}`).join(" · ")}`);

  const list = await listStudentAssessments(prisma, { centerId: s.at.id, studentProfileId: sara.id, userId: sara.userId }, new Date());
  const said = await requiredForOf(prisma, { centerId: s.at.id, studentProfileId: sara.id, assessmentIds: list.map((row) => row.id), now: new Date() });
  check("a session that is over is said no more", !said.has(old.id) && said.get(soon.id)?.date.getTime() === day(3).getTime());
}

// ── 8. How it is put together ───────────────────────────────────────────────

function wiring() {
  console.log("\nHow it is put together");
  const reader = code("lib/db/required-entry.ts");
  const writer = code("lib/db/entry-decisions.ts");
  check("the reader the branch uses selects no score, answer, mark or question", !/score|gradingStatus|feedback|answers?:|questions?:|maxScore|isCorrect/i.test(reader));
  check("nothing here records a payment, sends anything outside the app, or waits on a timer of its own", !/recordPayment|payment\.|sendEmail|fetch\(|setInterval|whatsapp/i.test(reader + writer));
  const branch = [`${C}/reception/actions.ts`, `${C}/reception/checkin-form.tsx`, `${C}/sessions/[id]/page.tsx`, `${C}/sessions/[id]/session-roster.tsx`, "components/center/check-in-confirm-panel.tsx", "components/shared/entry-question-step.tsx"].map((path) => ({ path, source: code(path) }));
  const direct = branch.filter(({ source }) => /lib\/db\/assessments"|lib\/db\/assessment-(attempts|results|grading)/.test(source));
  check("no branch page or action reads exams any other way", direct.length === 0, direct.map((row) => row.path).join());
  const writers = ["lib/db/attendance.ts", "lib/db/attendance-change.ts", "lib/db/entry-decisions.ts", "lib/db/required-entry.ts"];
  check("the record has one writer, and check-ins only stamp it", writers.filter((path) => /sessionEntryDecision\.(create|upsert|delete)/.test(code(path))).join() === "lib/db/entry-decisions.ts");
  const migration = read("prisma/migrations/20270112090000_add5_required_to_enter/migration.sql").replace(/^--.*$/gm, "");
  check(
    "the migration only adds: no row changed, no column dropped, the new table closed to the public roles",
    migration.includes('ALTER TABLE "SessionEntryDecision" ENABLE ROW LEVEL SECURITY') && !/DROP (TABLE|COLUMN|INDEX|TYPE)|\bUPDATE "|DELETE FROM|TRUNCATE/.test(migration) && /"requiredToEnter" BOOLEAN NOT NULL DEFAULT false/.test(migration),
  );
  check("CI runs this gate", read(".github/workflows/ci.yml").includes("npm run check:required"));
}

try {
  await rule();
  wiring();
  await withFamilyWorld(prisma, STEM, async (w) => {
    // One part that breaks does not hide the answers of the others.
    for (const part of [which, whom, atTheDoor, afterwards, theSwitch, workspace, pages]) {
      await part(w).catch((error: unknown) => check(`${part.name} ran to its end`, false, error instanceof Error ? (error.stack ?? "") : String(error)));
    }
  });
} catch (error) {
  failures += 1;
  console.error(error);
} finally {
  await closeRealActions();
  await prisma.$disconnect();
}

console.log(failures === 0 ? "\nAll required-to-enter checks passed." : `\n${failures} required-to-enter check(s) failed.`);
process.exit(failures === 0 ? 0 : 1);
