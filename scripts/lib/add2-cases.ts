/**
 * **ADD2 — parents are told** (D-ADD2). Which gate runs what:
 * `check:notifications` `parentNoticeCases` (the four notices by the app's own
 * writers, one event one notice, the switches, nothing from before, the texts);
 * `check:parent` `noticeAccessCases` (GO3B's attacks against the notices);
 * `check:isolation` `noticeIsolationCases`; `check:session-lifecycle`
 * `absenceNoticeCases`; `check:assessments` `resultNoticeCases` and
 * `closedNoticeCases` (the teacher's one); `check:workspaces`
 * `privateClassNoticeCases`; `check:homework` `notebookNoticeCases`;
 * `check:security` `noticeSourceCases`; `check:account` `topicSwitchCases`.
 *
 * The bell here is the app's own (`lib/notifications/reach.ts`), on the real
 * clock: what a test needs in the past is made in the past, and `link` moves a
 * parent's start back. Every world is a `go3b-*` one and removes itself.
 */
import { readdirSync } from "node:fs";
import { join } from "node:path";

import type { AttendanceStatus, Notification, Prisma, PrismaClient, SessionKind } from "@prisma/client";

import { PRESET_PERMISSIONS } from "../../lib/assistant-catalog.ts";
import { resolveChildAssessmentStudent, saveAnswer, startAttempt, submitAttempt } from "../../lib/db/assessment-attempts.ts";
import { gradeAttempt } from "../../lib/db/assessment-grading.ts";
import { holdsResultsAuthority, readAssessmentResults } from "../../lib/db/assessment-results.ts";
import { checkNotebookHomework, setNotebookHomework } from "../../lib/db/notebook-homework.ts";
import { listNotifications, markNotificationRead, notify } from "../../lib/db/notifications.ts";
import { notifyChildrenAbsent } from "../../lib/db/parent-notices.ts";
import { closeEndedSessions, closeSession, closeSessionIfDayOver, runInTransaction } from "../../lib/db/session-lifecycle.ts";
import { changeSessionHours } from "../../lib/db/session-hours.ts";
import { cancelSession, rescheduleSession } from "../../lib/db/sessions.ts";
import { scopedData } from "../../lib/db/tenant-scope.ts";
import { issueWorkspaceParentCode } from "../../lib/db/workspace-students.ts";
import { archiveWorkspace } from "../../lib/db/workspaces.ts";
import type { NotebookMark } from "../../lib/notebook-homework.ts";
import { CHILD_KINDS, notificationHref } from "../../lib/notifications/kinds.ts";
import { PARENT_TOPICS, TOPIC_SINCE, type ParentTopic } from "../../lib/notifications/parent-topics.ts";
import { CONFLICT_POLICY, addDays, dateKey, dayMarker, zonedClock, zonedDateTimeToUtc } from "../../lib/scheduling.ts";
import { schoolAt } from "./bug5-cases.ts";
import { classAt, privateTeacher } from "./bug8-cases.ts";
import { withFamilyWorld, type Check, type FamilyWorld, type Person, type Place } from "./go3b-world.ts";
import { pageOutputs } from "./page-output.ts";
import { closeRealActions, form, realActions, signIn } from "./real-actions.ts";
import { sameJson } from "./same-json.ts";
import { readSource } from "./source.ts";

const ROOT = join(import.meta.dirname, "..", "..");
const TZ = "Africa/Cairo";
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const read = (path: string) => readSource(join(ROOT, path));
/** The code alone: a rule named in a comment proves nothing. */
const code = (path: string) => read(path).replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
const sources = (folder: string): string[] =>
  readdirSync(join(ROOT, folder), { recursive: true, encoding: "utf8" })
    .map((name) => `${folder}/${name.replaceAll("\\", "/")}`)
    .filter((path) => /\.tsx?$/.test(path));
const json = (value: unknown) => JSON.stringify(value);

const ago = (ms: number) => new Date(Date.now() - ms);
/** Today in Cairo, `offset` days away; and a moment of that day on Cairo's clock. */
const day = (offset: number) => addDays(dayMarker(zonedClock(new Date(), TZ).dayKey), offset);
const at = (offset: number, hour: number) => zonedDateTimeToUtc(dateKey(day(offset)), hour * 60, TZ);

type Reach = typeof import("../../lib/notifications/reach.ts");
type Student = { id: string };
/** A class at one place: a branch's, or a teacher's private one. */
type Room = { at: Pick<Place, "id">; teacher: Person; classId: string };

const OWN_KINDS = new Set<string>([...CHILD_KINDS, "ASSESSMENT_CLOSED"]);
const IDS = ["studentProfileId", "assessmentId", "homeworkId", "sessionId", "newSessionId"] as const;

async function tools(prisma: PrismaClient, w: FamilyWorld) {
  const reach = await realActions<Reach>("lib/notifications/reach.ts");
  const labels = new Map<string, string>();
  const named = <T extends { id: string }>(label: string, row: T): T => {
    labels.set(row.id, label);
    return row;
  };

  // ── A parent ──
  /** Linked, and wanting all four, for this many days: the same rows, moved back. */
  const backdate = async (parent: Person, days: number, switches = days) => {
    const [linked, since] = [ago(days * DAY), ago(switches * DAY)];
    await prisma.user.update({ where: { id: parent.id }, data: Object.fromEntries(PARENT_TOPICS.map((topic) => [TOPIC_SINCE[topic], since])) });
    await prisma.familyLink.updateMany({ where: { parentUserId: parent.id }, data: { createdAt: linked } });
    for (const way of ["codeAt", "phoneAt", "answeredAt"] as const) {
      await prisma.familyAccess.updateMany({ where: { parentUserId: parent.id, [way]: { not: null } }, data: { [way]: linked } });
    }
  };
  /** Let in by a code this branch printed. */
  const link = async (parent: Person, place: Place, record: Student, desk: Person, days = 20) => {
    const joined = await w.accept(parent, await w.codeFrom(place, record, desk));
    if (!joined.ok) throw new Error(`fixture: ${json(joined)}`);
    await backdate(parent, days);
    return parent;
  };
  const mother = (tag = "mother") => w.person(tag, { intent: "PARENT" });

  // ── What they are told ──
  const say = (row: Notification) =>
    [row.kind.replace("CHILD_", ""), ...IDS.flatMap((id) => {
      const value = (row.payload as Record<string, string>)[id];
      return value ? [labels.get(value) ?? "?"] : [];
    })].join(" ");
  const mine = (rows: Notification[]) => rows.filter((row) => OWN_KINDS.has(row.kind));
  /** Opens the bell, as every page does, and reads the inbox. */
  const bell = async (who: Person) => {
    await reach.ensureSoonNotices(who.id);
    const { rows } = await listNotifications(prisma, who.id, await reach.notificationReach(who.id), { skip: 0, take: 100 });
    return mine(rows);
  };
  const hears = async (who: Person) => (await bell(who)).map(say).sort();
  /** Every row there is, shown or hidden. */
  const stored = async (who: Person) => mine(await prisma.notification.findMany({ where: { userId: who.id } })).map(say).sort();

  // ── A class's day ──
  const session = (room: Room, label: string, offset: number, more: Partial<Prisma.SessionUncheckedCreateInput> = {}) =>
    prisma.session
      .create({ data: scopedData(room.at.id, { classGroupId: room.classId, teacherId: room.teacher.id, date: day(offset), startTime: "16:00", endTime: "18:00", timezone: TZ, priceSnapshot: 10_000, ...more }) })
      .then((row) => named(label, row));
  const close = (room: Room, sessionId: string, offset: number) => closeSession(prisma, room.at.id, sessionId, { closedBy: room.teacher.id, now: at(offset, 17) });
  const attend = (room: Room, sessionId: string, record: Student, attendanceStatus: AttendanceStatus, isDropIn = false, recordedAt = new Date()) =>
    prisma.sessionAttendee.create({ data: scopedData(room.at.id, { sessionId, studentProfileId: record.id, attendanceStatus, isDropIn, recordedAt, recordedBy: room.teacher.id }) });
  /** Homework given in one session, to be ticked in the other. */
  const notebook = async (room: Room, label: string, givenId: string) => {
    const given = await setNotebookHomework(prisma, { centerId: room.at.id, sessionId: givenId, actor: { kind: "TEACHER", userId: room.teacher.id }, text: "Pages 20 to 25", now: new Date() });
    if (!given.ok) throw new Error(`fixture: homework ${json(given)}`);
    return named(label, await prisma.notebookHomework.findFirstOrThrow({ where: { sessionId: givenId } }));
  };
  const tick = (room: Room, homeworkId: string, sessionId: string, record: Student, mark: NotebookMark | null, was: NotebookMark | null = null, now = new Date()) =>
    checkNotebookHomework(prisma, { centerId: room.at.id, sessionId, homeworkId, actor: { kind: "TEACHER", userId: room.teacher.id }, changes: [{ studentProfileId: record.id, mark, was }], now });

  // ── Homework and exams ──
  type Paper = { opens?: Date; closes: Date; showScore?: boolean; essay?: boolean; examSessionId?: string };
  /** A homework hangs on a session of its class (a database rule): one long gone. */
  const lessonOf = async (room: Room) =>
    (await prisma.session.findFirst({ where: { centerId: room.at.id, classGroupId: room.classId, date: day(-12) } })) ?? session(room, "longago", -12, { status: "COMPLETED", closedAt: at(-12, 18) });
  const membershipOf = (room: Room) => prisma.membership.findFirstOrThrow({ where: { centerId: room.at.id, userId: room.teacher.id, role: "TEACHER" } });
  const paper = async (room: Room, label: string, type: "EXAM" | "HOMEWORK", { opens = ago(9 * DAY), closes, showScore = true, essay = false, examSessionId }: Paper) => {
    const { id: teacherMembershipId } = await membershipOf(room);
    const row = await prisma.assessment.create({
      data: scopedData(room.at.id, {
        classGroupId: room.classId, sessionId: type === "HOMEWORK" ? (await lessonOf(room)).id : (examSessionId ?? null), examSessionId: examSessionId ?? null, teacherMembershipId, type, status: "PUBLISHED", title: `${label} paper`,
        ...(type === "EXAM" ? { windowStart: opens, windowEnd: closes } : { deadline: closes }),
        showScore, showCorrectAnswers: false, createdByUserId: room.teacher.id, updatedByUserId: room.teacher.id, publishedAt: opens,
      }),
    });
    const question = await prisma.assessmentQuestion.create({ data: scopedData(room.at.id, { assessmentId: row.id, position: 0, text: "2 + 2?", points: 23 }) });
    for (const [position, text] of ["4", "5"].entries()) await prisma.assessmentOption.create({ data: scopedData(room.at.id, { questionId: question.id, position, text, isCorrect: position === 0 }) });
    if (essay) await prisma.assessmentQuestion.create({ data: scopedData(room.at.id, { assessmentId: row.id, position: 1, text: "Explain", points: 5, kind: "ESSAY" }) });
    return named(label, row);
  };
  /** The student starts it and, unless told otherwise, hands it in, at this moment. */
  const hand = async (room: Room, record: Student, assessmentId: string, when: Date, finish = true) => {
    const student = await resolveChildAssessmentStudent(prisma, room.at.id, record.id, null);
    const started = student && (await startAttempt(prisma, student, assessmentId, when));
    if (!student || !started?.ok) throw new Error(`fixture: attempt ${json(started)}`);
    const { id: questionId, options } = await prisma.assessmentQuestion.findFirstOrThrow({ where: { assessmentId, position: 0 }, select: { id: true, options: { where: { isCorrect: true } } } });
    if (finish) {
      await saveAnswer(prisma, student, started.attemptId, { questionId, optionId: options[0]!.id }, when);
      await submitAttempt(prisma, student, started.attemptId, when);
    }
    return started.attemptId;
  };
  const enrol = (room: Room, record: Student, more: Partial<Prisma.EnrollmentUncheckedCreateInput> = {}) =>
    prisma.enrollment.create({ data: scopedData(room.at.id, { classGroupId: room.classId, studentProfileId: record.id, status: "ACTIVE", enrolledAt: day(-30), activeSince: day(-30), ...more }) });

  return { reach, named, backdate, link, mother, say, bell, hears, stored, session, close, attend, notebook, tick, paper, hand, enrol, membershipOf };
}
type Tools = Awaited<ReturnType<typeof tools>>;

/** A world of its own; the bell runs on the app's client, closed with it. */
const world = (prisma: PrismaClient, tag: string, body: (w: FamilyWorld) => Promise<void>) =>
  withFamilyWorld(prisma, `add2-${tag}`, body).finally(closeRealActions);

/** A branch with a class; `mayGive` is the teacher's stored right to exams and homework (deny by default: no row is a no). */
async function branch(prisma: PrismaClient, w: FamilyWorld, tag: string, mayGive = true) {
  const s = await schoolAt(prisma, w, tag);
  if (mayGive) await prisma.permissionGrant.create({ data: scopedData(s.at.id, { role: "TEACHER", action: "assessment.manage.own", allowed: true }) });
  const room: Room = { at: s.at, teacher: s.teacher, classId: s.mine.id };
  return { ...s, room };
}

const must = <R extends { ok: boolean }>(result: R): Extract<R, { ok: true }> => {
  if (!result.ok) throw new Error(`add2 fixture: ${json(result)}`);
  return result as Extract<R, { ok: true }>;
};

/** One of everything a parent is told, for these students of one class. */
async function aDay(prisma: PrismaClient, t: Tools, room: Room, kids: readonly Student[]) {
  const [given, yesterday, off, later, hours] = [
    await t.session(room, "lesson", -4), await t.session(room, "yesterday", -1), await t.session(room, "off", 2), await t.session(room, "old", 3), await t.session(room, "hours", 4),
  ];
  const homework = await t.notebook(room, "notebook", given.id);
  must(await t.close(room, yesterday.id, -1));
  for (const kid of kids) must(await t.tick(room, homework.id, yesterday.id, kid, "NOT_DONE"));
  await t.paper(room, "online", "HOMEWORK", { closes: ago(3 * HOUR) });
  const exam = await t.paper(room, "exam", "EXAM", { closes: ago(2 * HOUR) });
  for (const kid of kids) await t.hand(room, kid, exam.id, ago(4 * HOUR));
  must(await cancelSession(prisma, room.at.id, off.id, { now: new Date() }));
  const moved = must(await rescheduleSession(prisma, room.at.id, later.id, { date: day(5), startTime: "10:00", endTime: "12:00" }, CONFLICT_POLICY, "en", { now: new Date(), confirmConflicts: true }));
  t.named("new", moved.session);
  must(await changeSessionHours(prisma, { centerId: room.at.id, actorUserId: room.teacher.id, mayVoidPayments: false }, hours.id, { startTime: "15:00", endTime: "17:00" }, { confirmConflicts: true, locale: "en" }));
  return { yesterday, homework, exam, off };
}

/** What one day says about one child, by switch. */
const DAY_SAYS: Record<ParentTopic, (kid: string) => string[]> = {
  absent: (kid) => [`ABSENT ${kid} yesterday`],
  homework: (kid) => [`HOMEWORK_MISSED ${kid} online`, `NOTEBOOK_NOT_DONE ${kid} notebook lesson`],
  results: (kid) => [`RESULT_OUT ${kid} exam`],
  sessions: (kid) => [`SESSION_CANCELLED ${kid} off`, `SESSION_MOVED ${kid} hours hours`, `SESSION_MOVED ${kid} old new`],
};
const daySays = (kid: string, topics: readonly ParentTopic[] = PARENT_TOPICS) => topics.flatMap((topic) => DAY_SAYS[topic](kid)).sort();

// ── check:notifications ─────────────────────────────────────────────────────

const PARENT_PAGES = "app/[locale]/(parent)/parent";

/** The four notices, by the writers the app uses, and what they read like. */
async function fourNotices(prisma: PrismaClient, check: Check) {
  await world(prisma, "four", async (w) => {
    const [t, s] = [await tools(prisma, w), await branch(prisma, w, "a")];
    const sara = t.named("Sara", await s.student("Sara"));
    const omar = t.named("Omar", await s.student("Omar"));
    for (const kid of [sara, omar]) await t.enrol(s.room, kid);
    const parent = await t.link(await t.mother(), s.at, sara, s.manager);
    const other = await t.mother("nobody");
    await aDay(prisma, t, s.room, [sara]);

    const heard = await t.hears(parent);
    check("ADD2: absent, homework not done (notebook and online), a result, a session cancelled, moved and given new hours: one notice each", sameJson(heard, daySays("Sara")), json(heard));
    check("ADD2: …nothing about the other student of the same class, nothing to a stranger, nothing to the student about their own absence",
      (await t.stored(other)).length === 0 && (await prisma.notification.count({ where: { kind: { in: [...CHILD_KINDS] }, userId: { in: [sara.userId, omar.userId, s.teacher.id, s.manager.id] } } })) === 0);
    check("ADD2: reading the bell again writes nothing more, and the count is the list's", sameJson(await t.hears(parent), heard) && sameJson(await t.stored(parent), heard) && (await t.reach.unreadNotificationCount(parent.id)) === (await prisma.notification.count({ where: { userId: parent.id, readAt: null } })));
    const rows = await t.bell(parent);
    check("ADD2: each row holds ids only and names its branch", rows.every((row) => row.centerId === s.at.id && Object.values(row.payload as object).every((value) => /^[0-9a-f-]{36}$/.test(String(value)))));

    // What they read, in both languages, and where each one leads.
    const [en, ar] = pageOutputs((["en", "ar"] as const).map((locale) => ({ file: "app/[locale]/notifications/page.tsx", userId: parent.id, locale, search: { from: "parent" } })));
    const WORDS = {
      en: ["was absent from", "did not do the homework given in", "did not hand in the homework", "result in the exam", "session was cancelled", "session moved", "The time of", "It is now"],
      ar: ["سُجّل غياب", "لم يُنجَز واجب", "لم يُسلَّم واجب", "ظهرت نتيجة", "أُلغيت حصة", "نُقلت حصة", "تغيّر وقت حصة"],
    };
    for (const [locale, page] of [["en", en!], ["ar", ar!]] as const) {
      const missing = [...WORDS[locale], "Sara", locale === "en" ? "Maths" : "رياضيات", s.at.name].filter((word) => !page.output.includes(word));
      check(`ADD2: the inbox opens in ${locale} and says each one, with the child, the class and the branch`, page.stopped.length === 0 && missing.length === 0, json([page.stopped, missing]));
      check(`ADD2: …and the result says that it is there, never the score (${locale})`, !/23|score/i.test(page.output.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, "").match(/result in the exam[^"]*|ظهرت نتيجة[^"]*/)?.[0] ?? "23"));
    }
    const links = rows.map((row) => new URL(notificationHref(row.kind, row.payload as Record<string, string>), "https://x"));
    const file = (path: string) => (path.startsWith("/parent/sessions/") ? `${PARENT_PAGES}/sessions/[sessionId]/page.tsx` : path.startsWith("/parent/assessments/") ? `${PARENT_PAGES}/assessments/[id]/page.tsx` : `${PARENT_PAGES}/page.tsx`);
    const opened = pageOutputs(links.map(({ pathname, searchParams }) => {
      const id = pathname.split("/")[3] ?? "";
      return { file: file(pathname), userId: parent.id, params: { id, sessionId: id }, search: Object.fromEntries(searchParams) };
    }));
    check("ADD2: every notice opens a page of the parent portal, at that child", links.every((url) => url.pathname.startsWith("/parent") && url.searchParams.get("child") === sara.id) && opened.every((page) => page.stopped.length === 0), json(opened.map((page, index) => [links[index]!.pathname, page.stopped])));

    // Two children with a day each ask the database what one child does: nothing is asked notice by notice.
    const twins = [t.named("T1", await s.student("Twina")), t.named("T2", await s.student("Twinb"))];
    const second: Room = { ...s.room, classId: (await s.klass(s.teacher.id)).id };
    for (const kid of twins) await t.enrol(second, kid);
    const [one, two] = [await t.mother("one"), await t.mother("two")];
    await t.link(one, s.at, twins[0]!, s.manager);
    for (const kid of twins) await t.link(two, s.at, kid, s.manager);
    await aDay(prisma, t, second, twins);
    check("ADD2: another class's day at the same branch tells this parent nothing", sameJson(await t.stored(parent), heard));
    const [single, double] = [await t.hears(one), await t.hears(two)];
    const counts = pageOutputs([one, two].map((who) => ({ file: "app/[locale]/notifications/page.tsx", userId: who.id, search: { from: "parent" } }))).map((page) => page.queries);
    check("ADD2: twice the children and twice the notices ask the database no more questions", double.length === 2 * single.length && single.length > 0 && counts[0] === counts[1], `${single.length} -> ${double.length}: ${counts.join(" -> ")}`);
  });
}

/** One event, one notice, whoever saves it and however often. */
async function oneEach(prisma: PrismaClient, check: Check) {
  await world(prisma, "once", async (w) => {
    const [t, s] = [await tools(prisma, w), await branch(prisma, w, "a")];
    const sara = t.named("Sara", await s.student("Sara"));
    await t.enrol(s.room, sara);
    const parent = await t.link(await t.mother(), s.at, sara, s.manager);
    const father = await t.link(await t.mother("father"), s.at, sara, s.manager);

    const [given, today] = [await t.session(s.room, "lesson", -4), await t.session(s.room, "today", -1)];
    const closes = await Promise.all([t.close(s.room, today.id, -1), t.close(s.room, today.id, -1)]);
    check("ADD2 (at once): two people end the session: one close, one notice for each parent", closes.filter((result) => result.ok).length === 1 && sameJson([await t.stored(parent), await t.stored(father)], [["ABSENT Sara today"], ["ABSENT Sara today"]]), json(closes.map((result) => result.ok)));

    const homework = await t.notebook(s.room, "notebook", given.id);
    const ticks = await Promise.all([t.tick(s.room, homework.id, today.id, sara, "NOT_DONE"), t.tick(s.room, homework.id, today.id, sara, "NOT_DONE")]);
    check("ADD2 (at once): two people tick Not done: one notice", ticks.every((result) => result.ok) && (await t.stored(parent)).filter((row) => row.startsWith("NOTEBOOK")).length === 1);

    await t.paper(s.room, "online", "HOMEWORK", { closes: ago(HOUR) });
    const exam = await t.paper(s.room, "exam", "EXAM", { closes: ago(HOUR) });
    await t.hand(s.room, sara, exam.id, ago(2 * HOUR));
    await Promise.all([1, 2, 3, 4].map(() => t.reach.ensureSoonNotices(parent.id)));
    check("ADD2 (at once): four pages open the bell together: one notice for the homework and one for the result", sameJson((await t.stored(parent)).filter((row) => /online|exam/.test(row)), ["HOMEWORK_MISSED Sara online", "RESULT_OUT Sara exam"]), json(await t.stored(parent)));

    // The tick changes.
    const notebook = async () => (await t.hears(parent)).filter((row) => row.startsWith("NOTEBOOK")).length;
    const unread = () => t.reach.unreadNotificationCount(parent.id);
    const [before, told] = [await notebook(), await unread()];
    await t.tick(s.room, homework.id, today.id, sara, "DONE", "NOT_DONE");
    const [afterDone, untold] = [await notebook(), await unread()];
    check("ADD2: changed to Done while unread, the notice is hidden and the count goes down", before === 1 && afterDone === 0 && untold === told - 1, json([before, told, afterDone, untold]));
    await t.tick(s.room, homework.id, today.id, sara, null, "DONE");
    const cleared = await notebook();
    await t.tick(s.room, homework.id, today.id, sara, "NOT_DONE", null);
    check("ADD2: …hidden too while nobody has checked it; Not done again shows the same one, not a second", cleared === 0 && (await notebook()) === 1 && (await t.stored(parent)).filter((row) => row.startsWith("NOTEBOOK")).length === 1);
    const row = (await t.bell(parent)).find((item) => item.kind === "CHILD_NOTEBOOK_NOT_DONE")!;
    await markNotificationRead(prisma, parent.id, await t.reach.notificationReach(parent.id), row.id);
    await t.tick(s.room, homework.id, today.id, sara, "DONE", "NOT_DONE");
    check("ADD2: one already read stays", (await notebook()) === 1);

    // The online one too: more time was given.
    const online = await prisma.assessment.findFirstOrThrow({ where: { centerId: s.at.id, type: "HOMEWORK" } });
    await prisma.assessment.update({ where: { id: online.id }, data: { deadline: new Date(Date.now() + DAY) } });
    const open = await t.hears(parent);
    await prisma.assessment.update({ where: { id: online.id }, data: { deadline: ago(HOUR / 2) } });
    const again = await t.hears(parent);
    check("ADD2: a homework given more time is no longer missed, and closing again rings once in all", !open.includes("HOMEWORK_MISSED Sara online") && again.includes("HOMEWORK_MISSED Sara online") && (await t.stored(parent)).filter((item) => /online/.test(item)).length === 1);
    const late = await prisma.$transaction((tx) => notifyChildrenAbsent(tx, today, TZ));
    check("ADD2: the same absence written again adds nothing", late === 0);
  });
}

type SwitchAction = { saveParentTopicsAction: (state: object, data: FormData) => Promise<{ status?: string; error?: string }> };

/** Each switch alone, through the page's own action; and nothing from before. */
async function switches(prisma: PrismaClient, check: Check) {
  await world(prisma, "switch", async (w) => {
    const [t, s] = [await tools(prisma, w), await branch(prisma, w, "a")];
    const { saveParentTopicsAction } = await realActions<SwitchAction>("app/[locale]/account/family-actions.ts");
    const save = async (who: Person, on: readonly ParentTopic[]) => {
      signIn(who.id, "");
      return saveParentTopicsAction({}, form({ locale: "en", ...Object.fromEntries(on.map((topic) => [topic, "on"])) }));
    };
    const fresh = await prisma.user.findUniqueOrThrow({ where: { id: (await t.mother("fresh")).id } });
    check("ADD2: all four are on at first", PARENT_TOPICS.every((topic) => fresh[TOPIC_SINCE[topic]] !== null));

    // One student for each case, one class, one day.
    const families: { tag: string; kid: Student; parent: Person }[] = [];
    for (const tag of [...PARENT_TOPICS, "early", "late", "new"]) {
      const kid = t.named(tag, await s.student(tag));
      await t.enrol(s.room, kid);
      families.push({ tag, kid, parent: await t.link(await t.mother(`${tag}-parent`), s.at, kid, s.manager) });
    }
    const of = (tag: string) => families.find((item) => item.tag === tag)!;
    for (const topic of PARENT_TOPICS) {
      const { parent } = of(topic);
      const saved = await save(parent, PARENT_TOPICS.filter((item) => item !== topic));
      const row = await prisma.user.findUniqueOrThrow({ where: { id: parent.id } });
      check(`ADD2: switching "${topic}" off saves that one alone; the others keep the day they were switched on`, saved.status === "saved" && row[TOPIC_SINCE[topic]] === null && PARENT_TOPICS.every((item) => item === topic || row[TOPIC_SINCE[item]]!.getTime() < ago(19 * DAY).getTime()), json(saved));
    }
    // "late" switched everything on an hour ago; "new" was linked an hour ago.
    await t.backdate(of("late").parent, 20, 1 / 24);
    await t.backdate(of("new").parent, 1 / 24, 20);
    const audits = await prisma.auditLog.count({ where: { actorUserId: { in: PARENT_TOPICS.map((topic) => of(topic).parent.id) }, action: { not: { startsWith: "family." } } } });
    check("ADD2: a switch is a preference: no audit row", audits === 0);

    const day1 = await aDay(prisma, t, s.room, families.map((item) => item.kid));
    for (const topic of PARENT_TOPICS) {
      const heard = await t.hears(of(topic).parent);
      check(`ADD2: with "${topic}" off, that kind alone is not told`, sameJson(heard, daySays(topic, PARENT_TOPICS.filter((item) => item !== topic))), json(heard));
    }
    // The session ended yesterday and the papers closed hours ago: before their start. The rest happened now.
    const nowOnly = (kid: string) => [...DAY_SAYS.sessions(kid), `NOTEBOOK_NOT_DONE ${kid} notebook lesson`].sort();
    const [late, justLinked] = [await t.hears(of("late").parent), await t.hears(of("new").parent)];
    check("ADD2: nothing from before a switch was turned on", sameJson(late, nowOnly("late")), json(late));
    check("ADD2: nothing from before the parent was linked", sameJson(justLinked, nowOnly("new")), json(justLinked));
    check("ADD2: …and the others were told everything", sameJson(await t.hears(of("early").parent), daySays("early")));

    // Switched on again: from then on, and only then.
    for (const topic of PARENT_TOPICS) {
      const { parent } = of(topic);
      const was = await t.hears(parent);
      await save(parent, PARENT_TOPICS);
      check(`ADD2: "${topic}" switched on again tells nothing of the time it was off`, sameJson(await t.hears(parent), was), json(was));
    }
    const soon = await t.session(s.room, "soon", 6);
    must(await cancelSession(prisma, s.at.id, soon.id, { now: new Date() }));
    check("ADD2: …and what happens next is told", (await t.hears(of("sessions").parent)).includes("SESSION_CANCELLED sessions soon"));
    // Off again: what was told stays.
    await save(of("sessions").parent, []);
    check("ADD2: switched off, a notice already there stays", (await t.hears(of("sessions").parent)).includes("SESSION_CANCELLED sessions soon"));

    // 30 days is as far back as anything is told.
    const old = await t.session(s.room, "old", -40);
    const early = of("early").parent;
    await t.backdate(early, 60);
    must(await t.close(s.room, old.id, -40));
    await t.paper(s.room, "ancient", "HOMEWORK", { opens: ago(50 * DAY), closes: ago(31 * DAY) });
    const after = await t.hears(early);
    check("ADD2: a session closed 40 days late, and a homework that closed 31 days ago, tell nobody", !after.some((row) => /ancient/.test(row)) && after.filter((row) => row.startsWith("ABSENT")).length === 1, json(after));
    signIn("nobody", "");
    check("ADD2: signed out, nothing is saved", (await saveParentTopicsAction({}, form({ locale: "en" }))).error === "signInRequired");
    void day1;
  });
}

export async function parentNoticeCases(prisma: PrismaClient, check: Check): Promise<void> {
  console.log("\nADD2: parents are told");
  await fourNotices(prisma, check);
  await oneEach(prisma, check);
  await switches(prisma, check);
}

// ── check:parent ────────────────────────────────────────────────────────────

/** GO3B's attacks, against the notices. */
export async function noticeAccessCases(prisma: PrismaClient, check: Check): Promise<void> {
  console.log("\nADD2: a parent's notices follow what the parent may open");

  await world(prisma, "access", async (w) => {
    const [t, a, b] = [await tools(prisma, w), await branch(prisma, w, "a"), await branch(prisma, w, "b")];
    // Two children: Sara at A and at B, Omar at B. A opened Sara, B opened Omar: Sara's record at B stays closed.
    const [sara, omar] = [await w.person("sara", { intent: "STUDENT", first: "Sara" }), await w.person("omar", { intent: "STUDENT", first: "Omar" })];
    const saraAtA = t.named("Sara@a", await w.studentAt(a.at, { userId: sara.id, first: "Sara" }));
    const saraAtB = t.named("Sara@b", await w.studentAt(b.at, { userId: sara.id, first: "Sara" }));
    const omarAtB = t.named("Omar@b", await w.studentAt(b.at, { userId: omar.id, first: "Omar" }));
    await t.enrol(a.room, saraAtA);
    for (const record of [saraAtB, omarAtB]) await t.enrol(b.room, record);
    const mother = await t.mother();
    await t.link(mother, a.at, saraAtA, a.manager);
    await t.link(mother, b.at, omarAtB, b.manager);
    await aDay(prisma, t, a.room, [saraAtA]);
    await aDay(prisma, t, b.room, [saraAtB, omarAtB]);
    const both = [...daySays("Sara@a"), ...daySays("Omar@b")].sort();
    const heard = await t.hears(mother);
    check("ADD2: two children at two branches, one record closed: told of Sara at A and Omar at B, and nothing of Sara at B", sameJson(heard, both) && sameJson(await t.stored(mother), both), json(heard));

    // A row that should not exist is still not shown, nor opened.
    const session = await prisma.session.findFirstOrThrow({ where: { centerId: b.at.id } });
    await notify(prisma as unknown as Prisma.TransactionClient, [
      { userId: mother.id, kind: "CHILD_ABSENT", centerId: b.at.id, payload: { studentProfileId: saraAtB.id, sessionId: session.id }, dedupeKey: "gate-forged-1" },
      { userId: mother.id, kind: "CHILD_ABSENT", centerId: a.at.id, payload: { studentProfileId: saraAtB.id, sessionId: session.id }, dedupeKey: "gate-forged-2" },
      { userId: mother.id, kind: "CHILD_ABSENT", centerId: b.at.id, payload: { studentProfileId: saraAtA.id, sessionId: session.id }, dedupeKey: "gate-forged-3" },
    ]);
    const forged = await prisma.notification.findMany({ where: { dedupeKey: { startsWith: "gate-forged-" }, userId: mother.id } });
    const reachNow = await t.reach.notificationReach(mother.id);
    const tried = await Promise.all(forged.map((row) => markNotificationRead(prisma, mother.id, reachNow, row.id)));
    check("ADD2: a row about the closed record is neither listed nor opened, whichever branch it names", forged.length === 3 && sameJson(await t.hears(mother), both) && tried.every((row) => row === null));

    // Working at B opens nothing of Sara's there.
    await prisma.membership.create({ data: scopedData(b.at.id, { userId: mother.id, role: "MANAGER", joinedAt: new Date(), firstName: "Also", lastName: "Staff" }) });
    check("ADD2: a parent who also works at B still sees nothing of Sara's there", sameJson(await t.hears(mother), both));
    await prisma.notification.deleteMany({ where: { id: { in: forged.map((row) => row.id) } } });

    // Removed by A, and let back in.
    must(await w.remove(a.at, saraAtA, mother, a.manager));
    const removed = await t.hears(mother);
    check("ADD2: A removes the parent: everything about Sara at A is hidden, Omar's stays", sameJson(removed, daySays("Omar@b")), json(removed));
    check("ADD2: …and the count goes with the list", (await t.reach.unreadNotificationCount(mother.id)) === (await listNotifications(prisma, mother.id, await t.reach.notificationReach(mother.id), { skip: 0, take: 100 })).rows.filter((row) => row.readAt === null).length);
    const gone = await t.session(a.room, "gone", 6);
    must(await cancelSession(prisma, a.at.id, gone.id, { now: new Date() }));
    await t.paper(a.room, "meanwhile", "HOMEWORK", { closes: ago(60_000) });
    await t.hears(mother);
    must(await w.accept(mother, await w.codeFrom(a.at, saraAtA, a.manager)));
    const back = await t.hears(mother);
    check("ADD2: let back in by a new code: the old notices are there again, and nothing of the time in between", sameJson(back, both), json(back));
    const next = await t.session(a.room, "next", 7);
    must(await cancelSession(prisma, a.at.id, next.id, { now: new Date() }));
    check("ADD2: …and what happens from now on is told", (await t.hears(mother)).includes("SESSION_CANCELLED Sara@a next"));
  });

  await world(prisma, "ways", async (w) => {
    const [t, a, b] = [await tools(prisma, w), await branch(prisma, w, "a"), await branch(prisma, w, "b")];
    const number = await w.freePhone();
    const sara = await w.person("sara", { phone: number, intent: "STUDENT", first: "Sara" });
    const atA = t.named("Sara@a", await w.studentAt(a.at, { userId: sara.id, first: "Sara", phone: number }));
    // B typed Sara by itself: its own record, on a person with no login.
    const atB = t.named("Sara@b", await w.studentAt(b.at, { first: "Sara", phone: number }));
    await t.enrol(a.room, atA);
    await t.enrol(b.room, atB);
    const cancel = async (room: Room, label: string, offset: number) => must(await cancelSession(prisma, room.at.id, (await t.session(room, label, offset)).id, { now: new Date() }));

    const own = await w.freePhone();
    const father = await w.person("father", { phone: own, intent: "PARENT" });
    await w.saveParentPhone(b.at, atB, own, b.manager);
    await t.backdate(father, 20);
    await cancel(a.room, "a1", 2);
    await cancel(b.room, "b1", 2);
    const byPhone = await t.hears(father);
    check("ADD2: let in by B's parent phone: told of B only", sameJson(byPhone, ["SESSION_CANCELLED Sara@b b1"]), json(byPhone));
    must(await w.thatsMe(sara, atB));
    await cancel(a.room, "a2", 3);
    await cancel(b.room, "b2", 3);
    const joined = await t.hears(father);
    check("ADD2: Sara says That's me, and her two branches are on one account: still B only", sameJson(joined, ["SESSION_CANCELLED Sara@b b1", "SESSION_CANCELLED Sara@b b2"]), json(joined));
    await w.saveParentPhone(b.at, atB, null, b.manager);
    check("ADD2: B takes the number off its record: its notices are hidden", (await t.hears(father)).length === 0);

    const invited = await w.person("invited", { intent: "PARENT" });
    must(await w.accept(invited, await w.inviteFrom(sara)));
    await t.backdate(invited, 20);
    await cancel(a.room, "a3", 4);
    await cancel(b.room, "b3", 4);
    const everywhere = await t.hears(invited);
    check("ADD2: invited by Sara: told of both, from the day they joined", sameJson(everywhere, ["SESSION_CANCELLED Sara@a a3", "SESSION_CANCELLED Sara@b b3"]), json(everywhere));
    must(await w.remove(b.at, atB, invited, b.manager));
    check("ADD2: …B closes its own: A's stay", sameJson(await t.hears(invited), ["SESSION_CANCELLED Sara@a a3"]));

    // The branch itself, or the record, is closed.
    await prisma.studentProfile.update({ where: { id: atA.id }, data: { active: false } });
    const inactive = await t.hears(invited);
    await prisma.studentProfile.update({ where: { id: atA.id }, data: { active: true } });
    await prisma.center.update({ where: { id: a.at.id }, data: { lifecycleState: "SUSPENDED" } });
    const suspended = await t.hears(invited);
    check("ADD2: an inactive record, or a suspended branch, hides its notices as it hides its pages", inactive.length === 0 && suspended.length === 0, json([inactive, suspended]));
  });

  await world(prisma, "child", async (w) => {
    const [t, a] = [await tools(prisma, w), await branch(prisma, w, "a")];
    const number = await w.freePhone();
    const mother = await w.person("mother", { phone: number, intent: "PARENT" });
    // The parent's own number typed as the student's: a question, and nothing until it is answered.
    const kid = t.named("Kid", await w.studentAt(a.at, { first: "Kid", phone: number }));
    await t.enrol(a.room, kid);
    const cancel = async (label: string, offset: number) => must(await cancelSession(prisma, a.at.id, (await t.session(a.room, label, offset)).id, { now: new Date() }));
    await cancel("before", 2);
    const asked = await t.stored(mother);
    must(await w.myChild(mother, kid));
    await cancel("after", 3);
    const heard = await t.hears(mother);
    check("ADD2: \"Is this your child?\" tells nothing until it is answered; My child tells what comes after", asked.length === 0 && sameJson(heard, ["SESSION_CANCELLED Kid after"]), json([asked, heard]));
  });
}

// ── check:isolation ─────────────────────────────────────────────────────────

export async function noticeIsolationCases(prisma: PrismaClient, check: Check): Promise<void> {
  console.log("\nADD2: one branch's notices and another branch");
  await world(prisma, "isolation", async (w) => {
    const [t, a, b] = [await tools(prisma, w), await branch(prisma, w, "a"), await branch(prisma, w, "b")];
    const sara = await w.person("sara", { intent: "STUDENT", first: "Sara" });
    const atA = t.named("Sara@a", await w.studentAt(a.at, { userId: sara.id, first: "Sara" }));
    const atB = t.named("Sara@b", await w.studentAt(b.at, { userId: sara.id, first: "Hiddenname" }));
    await t.enrol(a.room, atA);
    await t.enrol(b.room, atB);
    const parent = await t.link(await t.mother(), a.at, atA, a.manager);
    await aDay(prisma, t, b.room, [atB]);
    check("ADD2: a whole day at B writes nothing to a parent whom A let in", (await t.hears(parent)).length === 0 && (await t.stored(parent)).length === 0);
    await aDay(prisma, t, a.room, [atA]);
    const [page] = pageOutputs([{ file: "app/[locale]/notifications/page.tsx", userId: parent.id, search: { from: "parent" } }]);
    const leaks = ["Hiddenname", b.at.name, b.at.id, atB.id, b.mine.id].filter((secret) => page!.output.includes(secret));
    check("ADD2: …and their inbox names A's record and nothing of B: no name, no branch, no id", page!.stopped.length === 0 && page!.output.includes("Sara") && leaks.length === 0, json([page!.stopped, leaks]));

    // The teacher of A who also teaches at B: each paper is told once, from where it is.
    await prisma.membership.create({ data: scopedData(b.at.id, { userId: a.teacher.id, role: "TEACHER", joinedAt: new Date(), firstName: "Two", lastName: "Places" }) });
    await prisma.user.updateMany({ where: { id: { in: [a.teacher.id, b.teacher.id] } }, data: { closedNoticesSince: ago(20 * DAY) } });
    const [first, second] = [await t.bell(a.teacher), await t.bell(b.teacher)];
    check("ADD2: a teacher who also teaches at B hears of their own papers only; B's teacher, of B's", first.length === 2 && first.every((row) => row.centerId === a.at.id) && second.length === 2 && second.every((row) => row.centerId === b.at.id), json([first.map(t.say), second.map(t.say)]));
    const theirs = second[0]!;
    await prisma.notification.create({ data: { userId: a.teacher.id, kind: "ASSESSMENT_CLOSED", centerId: b.at.id, payload: theirs.payload as Prisma.InputJsonValue, dedupeKey: "gate-forged" } });
    check("ADD2: a row about a colleague's paper is not shown", (await t.bell(a.teacher)).length === 2);
  });
}

// ── check:session-lifecycle ─────────────────────────────────────────────────

/** Absent: only once the session is closed, only an enrolled student, by hand or at the end of its day. */
export async function absenceNoticeCases(prisma: PrismaClient, check: Check): Promise<void> {
  console.log("\nADD2: the parents of whoever was absent");
  await world(prisma, "absent", async (w) => {
    const [t, s] = [await tools(prisma, w), await branch(prisma, w, "a")];
    const tags = ["missing", "ticked", "present", "late", "dropin", "left"] as const;
    const kids = new Map<string, { kid: Student; parent: Person }>();
    for (const tag of tags) {
      const kid = t.named(tag, await s.student(tag));
      if (tag !== "dropin") await t.enrol(s.room, kid, tag === "left" ? { status: "REMOVED" } : {});
      kids.set(tag, { kid, parent: await t.link(await t.mother(`${tag}-parent`), s.at, kid, s.manager) });
    }
    const kid = (tag: (typeof tags)[number]) => kids.get(tag)!.kid;
    const told = async () => (await Promise.all(tags.map((tag) => t.stored(kids.get(tag)!.parent)))).flat().sort();
    const fill = async (sessionId: string) => {
      await t.attend(s.room, sessionId, kid("ticked"), "ABSENT");
      await t.attend(s.room, sessionId, kid("present"), "PRESENT");
      await t.attend(s.room, sessionId, kid("late"), "LATE");
      await t.attend(s.room, sessionId, kid("dropin"), "ABSENT", true);
    };

    const byHand = await t.session(s.room, "byhand", -1);
    await fill(byHand.id);
    check("ADD2: ticked absent while the session is open: nobody is told yet", (await told()).length === 0);
    const boom = new Error("rolled back on purpose");
    await runInTransaction(prisma, async (tx) => {
      await closeSession(tx, s.at.id, byHand.id, { closedBy: s.teacher.id, now: at(-1, 17) });
      throw boom;
    }).catch((error) => check("ADD2: a close that is rolled back", error === boom));
    check("ADD2: …leaves no notice", (await told()).length === 0);
    must(await t.close(s.room, byHand.id, -1));
    const hand = await told();
    check("ADD2: ended by hand: whoever never came and whoever was ticked absent; not present, not late, not a drop-in, not one who left", sameJson(hand, ["ABSENT missing byhand", "ABSENT ticked byhand"]), json(hand));

    const forgotten = await t.session(s.room, "forgotten", -2);
    await fill(forgotten.id);
    const closed = await closeSessionIfDayOver(prisma, s.at.id, forgotten.id);
    const auto = await told();
    check("ADD2: nobody ended it: the end of its day tells the same people, once", closed && sameJson(auto, ["ABSENT missing byhand", "ABSENT missing forgotten", "ABSENT ticked byhand", "ABSENT ticked forgotten"]) && !(await closeSessionIfDayOver(prisma, s.at.id, forgotten.id)) && sameJson(await told(), auto), json(auto));

    // None of these expects anybody, or took place.
    const other = (["REVISION", "EXAM"] as const satisfies readonly SessionKind[]).map((kind, index) => t.session(s.room, kind, -3 - index, { kind, bookingMode: "INSTANT" }));
    const [revision, exam, cancelled, oneTime] = [
      ...(await Promise.all(other)),
      await t.session(s.room, "cancelled", -5, { status: "CANCELLED" }),
      await t.session(s.room, "onetime", -6, { classGroupId: null, title: "One time", centerShareType: "PERCENTAGE", centerShareValue: 20 }),
    ];
    for (const row of [revision, exam, cancelled, oneTime]) await t.attend(s.room, row!.id, kid("ticked"), "ABSENT");
    const swept = await closeEndedSessions(prisma, s.at.id);
    check("ADD2: a revision, an exam session, a one-time session and a cancelled one tell nobody of an absence", swept === 4 && sameJson(await told(), auto), `${swept} ${json(await told())}`);
  });
}

// ── check:homework ──────────────────────────────────────────────────────────

/** A tick tells the parents of that student, and only for Not done. */
export async function notebookNoticeCases(prisma: PrismaClient, check: Check): Promise<void> {
  console.log("\nADD2: a tick of Not done tells that student's parents");
  await world(prisma, "notebook", async (w) => {
    const [t, s] = [await tools(prisma, w), await branch(prisma, w, "a")];
    const [given, today] = [await t.session(s.room, "lesson", -4), await t.session(s.room, "today", -1)];
    const marks: { mark: NotebookMark; kid: Student; parent: Person }[] = [];
    for (const mark of ["DONE", "PARTLY", "NOT_DONE"] as const) {
      const kid = t.named(mark, await s.student(mark));
      await t.enrol(s.room, kid);
      marks.push({ mark, kid, parent: await t.link(await t.mother(`${mark}-parent`), s.at, kid, s.manager) });
    }
    const homework = await t.notebook(s.room, "notebook", given.id);
    const all = async () => (await Promise.all(marks.map(({ parent }) => t.stored(parent)))).flat();
    check("ADD2: given and not checked yet tells nobody", (await all()).length === 0);
    for (const { mark, kid } of marks) must(await t.tick(s.room, homework.id, today.id, kid, mark));
    check("ADD2: Not done tells; Done and Partly do not", sameJson(await all(), ["NOTEBOOK_NOT_DONE NOT_DONE notebook lesson"]), json(await all()));
    check("ADD2: a tick of a student without a parent on KayEdu saves as before", (await t.tick(s.room, homework.id, today.id, marks[0]!.kid, "NOT_DONE", "DONE")).ok && (await all()).length === 2);
  });
}

// ── check:assessments ───────────────────────────────────────────────────────

/** An online homework that closed, and a result: exactly what the child can see. */
export async function resultNoticeCases(prisma: PrismaClient, check: Check): Promise<void> {
  console.log("\nADD2: homework that closed, and results, for a parent");
  await world(prisma, "results", async (w) => {
    const [t, s] = [await tools(prisma, w), await branch(prisma, w, "a")];
    const sara = t.named("Sara", await s.student("Sara"));
    await t.enrol(s.room, sara);
    const parent = await t.link(await t.mother(), s.at, sara, s.manager);
    const about = async (label: string) => (await t.hears(parent)).filter((row) => row.split(" ").includes(label)).map((row) => row.split(" ")[0]).join();
    const teacher = async () => ({ centerId: s.at.id, membershipId: (await t.membershipOf(s.room)).id, userId: s.teacher.id });
    const mark = async (assessmentId: string, attemptId: string) => {
      const essay = await prisma.assessmentQuestion.findFirstOrThrow({ where: { assessmentId, kind: "ESSAY" } });
      return must(await gradeAttempt(prisma, { userId: s.teacher.id }, await teacher(), { assessmentId, attemptId, marks: [{ questionId: essay.id, points: 4, feedback: null }], finish: true }));
    };
    const closed = ago(HOUR);
    const open = new Date(Date.now() + HOUR);

    const hidden = await t.paper(s.room, "hidden", "EXAM", { closes: closed, showScore: false });
    await t.hand(s.room, sara, hidden.id, ago(2 * HOUR));
    check("ADD2: a score hidden from the child tells the parent nothing", (await about("hidden")) === "");
    await prisma.assessment.update({ where: { id: hidden.id }, data: { showScore: true } });
    const shown = await about("hidden");
    await prisma.assessment.update({ where: { id: hidden.id }, data: { showScore: false } });
    check("ADD2: …shown, it is told; hidden again, the notice is hidden too", shown === "RESULT_OUT" && (await about("hidden")) === "");

    const choice = await t.paper(s.room, "choice", "EXAM", { closes: open });
    await t.hand(s.room, sara, choice.id, ago(HOUR));
    check("ADD2: an exam of choices is out as soon as the child hands it in, as on the child's page", (await about("choice")) === "RESULT_OUT");
    const essay = await t.paper(s.room, "essay", "EXAM", { closes: closed, essay: true });
    const essayAttempt = await t.hand(s.room, sara, essay.id, ago(2 * HOUR));
    const waiting = await about("essay");
    await mark(essay.id, essayAttempt);
    check("ADD2: an exam with an essay: nothing while it waits for its mark, and told once marked", waiting === "" && (await about("essay")) === "RESULT_OUT");
    const early = await t.paper(s.room, "early", "EXAM", { closes: open, essay: true });
    await mark(early.id, await t.hand(s.room, sara, early.id, ago(HOUR)));
    const before = await about("early");
    await prisma.assessment.update({ where: { id: early.id }, data: { windowEnd: ago(1000) } });
    check("ADD2: …marked before the exam closes: nothing until it closes", before === "" && (await about("early")) === "RESULT_OUT");

    // Online homework.
    await t.paper(s.room, "untouched", "HOMEWORK", { closes: closed });
    const started = await t.paper(s.room, "started", "HOMEWORK", { closes: closed });
    await t.hand(s.room, sara, started.id, ago(2 * HOUR), false);
    await t.paper(s.room, "stillopen", "HOMEWORK", { closes: open });
    await t.paper(s.room, "noshow", "EXAM", { closes: closed });
    const draft = await t.paper(s.room, "draft", "HOMEWORK", { closes: closed });
    await prisma.assessment.update({ where: { id: draft.id }, data: { status: "DRAFT" } });
    const said = [await about("untouched"), await about("started"), await about("stillopen"), await about("noshow"), await about("draft")];
    check("ADD2: only a homework that closed with nothing at all is \"not handed in\": not one that was started, is open, is an exam or is a draft", sameJson(said, ["HOMEWORK_MISSED", "", "", "", ""]), json(said));
    const newcomer = t.named("New", await s.student("New"));
    await t.enrol(s.room, newcomer, { enrolledAt: ago(HOUR / 2), activeSince: ago(HOUR / 2) });
    const newParent = await t.link(await t.mother("new-parent"), s.at, newcomer, s.manager);
    check("ADD2: …nor for a student who joined the class after it closed", (await t.hears(newParent)).length === 0);

    // An exam of an exam session (BUG7).
    const examDay = await t.session(s.room, "examday", 0, { kind: "EXAM", bookingMode: "INSTANT" });
    const attached = await t.paper(s.room, "attached", "EXAM", { closes: closed, examSessionId: examDay.id });
    const seat = await t.attend(s.room, examDay.id, sara, "PRESENT");
    await t.hand(s.room, sara, attached.id, ago(2 * HOUR));
    const checkedIn = await about("attached");
    await prisma.sessionAttendee.update({ where: { id: seat.id }, data: { attendanceStatus: "ABSENT" } });
    check("ADD2: an exam of an exam session is told while the child is checked in, and only then", checkedIn === "RESULT_OUT" && (await about("attached")) === "");

    // Taken back.
    await prisma.assessment.update({ where: { id: choice.id }, data: { status: "DRAFT" } });
    check("ADD2: taken back by the teacher, its notice is hidden", (await about("choice")) === "");
    await prisma.classGroup.update({ where: { id: s.mine.id }, data: { active: false } });
    const shut = await t.hears(parent);
    check("ADD2: a class that stopped hides its homework and results, as its pages do", shut.every((row) => !/HOMEWORK_MISSED|RESULT_OUT/.test(row)), json(shut));
  });
}

/** The teacher, once for each homework or exam that closed. */
export async function closedNoticeCases(prisma: PrismaClient, check: Check): Promise<void> {
  console.log("\nADD2: a homework or exam closes, for its teacher");
  await world(prisma, "closed", async (w) => {
    const [t, s] = [await tools(prisma, w), await branch(prisma, w, "a", false)];
    const kids: (Student & { userId: string })[] = [];
    for (let index = 0; index < 5; index += 1) {
      const kid = t.named(`k${index}`, await s.student(`Kid${index}`));
      await t.enrol(s.room, kid);
      kids.push(kid);
    }
    await prisma.user.update({ where: { id: s.teacher.id }, data: { closedNoticesSince: ago(20 * DAY) } });
    const homework = await t.paper(s.room, "online", "HOMEWORK", { closes: ago(HOUR) });
    for (const kid of kids.slice(0, 2)) await t.hand(s.room, kid, homework.id, ago(2 * HOUR));
    const teacher = { centerId: s.at.id, membershipId: (await t.membershipOf(s.room)).id, userId: s.teacher.id };

    // The bell and the results page answer the same question the same way.
    const setRight = (allowed: boolean) =>
      prisma.permissionGrant.upsert({ where: { centerId_role_action: { centerId: s.at.id, role: "TEACHER", action: "assessment.manage.own" } }, update: { allowed }, create: scopedData(s.at.id, { role: "TEACHER", action: "assessment.manage.own", allowed }) });
    const agree: string[] = [];
    for (const right of [null, false, true]) {
      if (right !== null) await setRight(right);
      const [page, bell] = [await holdsResultsAuthority(prisma, { userId: s.teacher.id }, teacher), (await t.hears(s.teacher)).length > 0];
      agree.push(`${right}:${page}:${bell}`);
    }
    check("ADD2: told exactly where the teacher may open Results: not with the right missing or switched off", sameJson(agree, ["null:false:false", "false:false:false", "true:true:true"]), agree.join(" "));
    await setRight(false);
    const off = await t.hears(s.teacher);
    await setRight(true);
    check("ADD2: …switched off afterwards, the notice is hidden", off.length === 0 && sameJson(await t.hears(s.teacher), ["ASSESSMENT_CLOSED online"]));
    check("ADD2: the teacher has no premium here, and is told all the same", (await prisma.user.findUniqueOrThrow({ where: { id: s.teacher.id } })).premiumUntil === null);

    // Once, for the whole class, and with the page's own numbers.
    await Promise.all([1, 2, 3].map(() => t.reach.ensureSoonNotices(s.teacher.id)));
    check("ADD2: one notice for five students, however often the bell is opened", sameJson(await t.stored(s.teacher), ["ASSESSMENT_CLOSED online"]));
    const results = await readAssessmentResults(prisma, { userId: s.teacher.id }, teacher, homework.id, new Date());
    const inbox = (userId: string, locale: "en" | "ar" = "en") => ({ file: "app/[locale]/notifications/page.tsx", userId, locale, search: { from: "teacher" } });
    const [en, ar] = pageOutputs([inbox(s.teacher.id), inbox(s.teacher.id, "ar")]);
    check("ADD2: it says how many did not hand it in, the number on the Results page", results.ok && results.results.summary.missed === 3 && results.results.summary.eligible === 5 && en!.output.includes("3 of 5 did not hand it in") && ar!.output.includes("لم يسلّمه ٣ من ٥"), json([en, ar].map((page) => page!.output.match(/.{60}(?:did not hand|لم يسلّمه|has closed).{40}/)?.[0] ?? page!.stopped)));
    check("ADD2: …and names no student", kids.every((kid, index) => !en!.output.includes(kid.id) && !en!.output.includes(`Kid${index}`)));
    const [row] = await t.bell(s.teacher);
    const [opened] = pageOutputs([{ file: "app/[locale]/(teacher)/teacher/assessments/[id]/results/page.tsx", userId: s.teacher.id, params: { id: homework.id } }]);
    check("ADD2: it opens Results", notificationHref(row!.kind, row!.payload as Record<string, string>) === `/teacher/assessments/${homework.id}/results` && opened!.stopped.length === 0, json(opened!.stopped));
    for (const kid of kids.slice(2)) await prisma.enrollment.updateMany({ where: { studentProfileId: kid.id }, data: { status: "REMOVED" } });
    const [everyone] = pageOutputs([inbox(s.teacher.id)]);
    check("ADD2: counted when it is read: whoever left since is not in it", everyone!.output.includes("Everyone handed it in"));

    // Who else, and when not.
    const helper = await w.person("helper");
    await prisma.user.update({ where: { id: s.teacher.id }, data: { premiumUntil: new Date(Date.now() + 30 * DAY) } });
    await prisma.teacherAssistant.create({ data: { teacherUserId: s.teacher.id, assistantUserId: helper.id, preset: "CO_TEACHER", grants: { create: PRESET_PERMISSIONS.CO_TEACHER.map((permission) => ({ permission })) } } });
    await prisma.user.updateMany({ where: { id: { in: [helper.id, s.colleague.id, s.owner.id] } }, data: { closedNoticesSince: ago(20 * DAY) } });
    check("ADD2: not the assistant, a colleague or the Owner", (await Promise.all([helper, s.colleague, s.owner].map((who) => t.hears(who)))).flat().length === 0);
    await t.paper(s.room, "open", "HOMEWORK", { closes: new Date(Date.now() + HOUR) });
    await t.paper({ ...s.room, classId: (await s.klass(s.teacher.id)).id }, "empty", "HOMEWORK", { closes: ago(HOUR) });
    await t.paper(s.room, "before", "EXAM", { closes: ago(21 * DAY), opens: ago(22 * DAY) });
    const old = await t.paper(s.room, "older", "EXAM", { closes: ago(10 * DAY), opens: ago(11 * DAY) });
    const all = await t.hears(s.teacher);
    check("ADD2: nothing while it is open, for a class with nobody in it, or from before the feature", sameJson(all, ["ASSESSMENT_CLOSED older", "ASSESSMENT_CLOSED online"]), json(all));
    await prisma.user.update({ where: { id: s.teacher.id }, data: { teacherHistoryDays: 7 } });
    const [short, page] = [await t.hears(s.teacher), await readAssessmentResults(prisma, { userId: s.teacher.id }, teacher, old.id, new Date())];
    check("ADD2: one older than the teacher's own history is hidden, as its Results are", sameJson(short, ["ASSESSMENT_CLOSED online"]) && !page.ok, json([short, page.ok]));

    // An exam session: those who were checked in.
    const examDay = await t.session(s.room, "examday", 0, { kind: "EXAM", bookingMode: "INSTANT" });
    const attached = await t.paper(s.room, "attached", "EXAM", { closes: ago(HOUR), examSessionId: examDay.id });
    const nobody = await t.hears(s.teacher);
    for (const kid of kids.slice(0, 2)) await t.attend(s.room, examDay.id, kid, "PRESENT", false, ago(3 * HOUR));
    await t.hand(s.room, kids[0]!, attached.id, ago(2 * HOUR));
    const some = await t.hears(s.teacher);
    const [attachedPage] = pageOutputs([inbox(s.teacher.id)]);
    check("ADD2: an exam of an exam session counts the students checked in to it", !nobody.includes("ASSESSMENT_CLOSED attached") && some.includes("ASSESSMENT_CLOSED attached") && attachedPage!.output.includes("1 of 2 did not hand it in"), json([nobody, some, attachedPage!.output.match(/.{80}did not hand.{40}/g)]));
  });
}

// ── check:workspaces ────────────────────────────────────────────────────────

/** A private class counts as a branch (decision 2). */
export async function privateClassNoticeCases(prisma: PrismaClient, check: Check): Promise<void> {
  console.log("\nADD2: a parent, a teacher and a private class");
  await world(prisma, "private", async (w) => {
    const [t, a, p] = [await tools(prisma, w), await branch(prisma, w, "a"), await privateTeacher(prisma, w)];
    const klass = await classAt(prisma, w, p.at, p.teacher.id, "none");
    const room: Room = { at: p.at, teacher: p.teacher, classId: klass.id };
    // In a private class only a student with an account takes an exam online.
    const number = await w.freePhone();
    const account = await w.person("hana", { phone: number, intent: "STUDENT", first: "Hana" });
    const hana = t.named("Hana", { id: await p.add("Hana", number) });
    must(await w.thatsMe(account, hana));
    const atA = t.named("Hana@a", await w.studentAt(a.at, { first: "Hana" }));
    await t.enrol(room, hana);
    await t.enrol(a.room, atA);
    const mother = await t.mother();
    must(await w.accept(mother, must(await issueWorkspaceParentCode(prisma, p.teacher.id, p.at.id, hana.id)).code));
    await t.backdate(mother, 20);
    await prisma.user.update({ where: { id: p.teacher.id }, data: { closedNoticesSince: ago(20 * DAY) } });
    await aDay(prisma, t, a.room, [atA]);
    await aDay(prisma, t, room, [hana]);
    const heard = await t.hears(mother);
    check("ADD2: a private class tells the parent it let in the same seven things, and the branch stays closed", sameJson(heard, daySays("Hana")), json(heard));
    const teacher = await t.hears(p.teacher);
    check("ADD2: its teacher is told when their homework and exam close, and never about a parent", sameJson(teacher, ["ASSESSMENT_CLOSED exam", "ASSESSMENT_CLOSED online"]), json(teacher));
    const [page] = pageOutputs([{ file: "app/[locale]/notifications/page.tsx", userId: mother.id, search: { from: "parent" } }]);
    check("ADD2: …and its notices name the private class, nothing of the branch", page!.stopped.length === 0 && page!.output.includes(p.at.name) && !page!.output.includes(a.at.name) && !page!.output.includes(atA.id), json(page!.stopped));
    must(await archiveWorkspace(prisma, p.teacher.id, p.at.id));
    const [pages, closed] = [await w.placesOf(mother), await t.hears(mother)];
    check("ADD2: archived, its notices stay exactly as long as its pages do", (pages.length > 0) === (closed.length > 0), json([pages, closed]));
  });
}

// ── check:security, check:account ───────────────────────────────────────────

/** What the code and the database refuse, whoever writes. */
export async function noticeSourceCases(prisma: PrismaClient, check: Check): Promise<void> {
  console.log("\nADD2: what a parent's notice can hold, and who writes one");
  await world(prisma, "source", async (w) => {
    const place = await w.place("a");
    const parent = await w.person("parent", { intent: "PARENT" });
    const id = parent.id;
    const refused = async (kind: Notification["kind"], payload: Prisma.InputJsonValue, centerId: string | null = place.id) =>
      prisma.notification.create({ data: { userId: parent.id, kind, centerId, payload, dedupeKey: `gate-${Math.random()}` } }).then(() => false, () => true);
    const bad = [
      await refused("CHILD_ABSENT", { studentProfileId: id, sessionId: id, name: "Sara" }),
      await refused("CHILD_ABSENT", { studentProfileId: "Sara", sessionId: id }),
      await refused("CHILD_ABSENT", { sessionId: id }),
      await refused("CHILD_RESULT_OUT", { studentProfileId: id, assessmentId: id, score: "21" }),
      await refused("CHILD_RESULT_OUT", { studentProfileId: id, assessmentId: id, score: id }),
      await refused("CHILD_HOMEWORK_MISSED", { assessmentId: id }),
      await refused("CHILD_NOTEBOOK_NOT_DONE", { studentProfileId: id, homeworkId: id }),
      await refused("CHILD_SESSION_MOVED", { studentProfileId: id, sessionId: id }),
      await refused("CHILD_SESSION_CANCELLED", { studentProfileId: id, sessionId: id }, null),
      await refused("ASSESSMENT_CLOSED", { assessmentId: id, studentProfileId: id }),
    ];
    check("ADD2: the database refuses a name, a score, a missing id, or a child's notice with no branch", bad.every(Boolean), json(bad));
    check("ADD2: …and takes the ids alone", !(await refused("CHILD_ABSENT", { studentProfileId: id, sessionId: id })) && !(await refused("ASSESSMENT_CLOSED", { assessmentId: id })));
  });

  const [notices, closed, access] = ["lib/db/parent-notices.ts", "lib/db/closed-assessments.ts", "lib/db/family-access.ts"].map(code) as [string, string, string];
  const writes = /\.(create|createMany|update|updateMany|upsert|delete|deleteMany)\(|\$executeRaw/;
  check("ADD2: the two modules write through `notify` alone: no attendance, no tick, no mark, no money", [notices, closed].every((source) => !writes.test(source) && /\bnotify\(/.test(source)));
  check("ADD2: …and send nothing outside the app", [notices, closed].every((source) => !/fetch\(|email|whatsapp|sms|resend/i.test(source)));
  const kinds = CHILD_KINDS.join("|");
  const writers = [...sources("lib"), ...sources("app")].filter((path) => new RegExp(`kind: "(${kinds})"`).test(code(path)));
  check("ADD2: only the two modules that ask `openParentsOf` write a parent's notice at its event", sameJson(writers.sort(), ["lib/db/notifications.ts", "lib/db/parent-notices.ts"]) && writers.every((path) => /openParentsOf\(/.test(code(path))), writers.join(", "));
  const rule = access.slice(access.indexOf("export async function openParentsOf"));
  check("ADD2: who is told is `opensRecord`'s answer, on one branch's records", /scopedWhere\(centerId, \{/.test(rule) && /openLinksOf\(record\)/.test(rule) && /openedForTeacher\(link, record, rowOf\(record, link\.parentUserId\), event\.teacherUserId\)/.test(rule) && /if \(!opensWhole\(link, record, row\)\) return null;/.test(access) && /const way = link\.status === "ACTIVE" && !row\?\.removedAt \? /.test(access));
  check("ADD2: the bell's children are `activeChildLinks`, the one read of them", /childRecordsOf\(await childLinksOnce\(userId\)\)/.test(code("lib/notifications/reach.ts")) && /childLinksOnce = cache\(\(parentUserId: string\) => activeChildLinks\(prisma, parentUserId\)\)/.test(code("lib/auth/tenant.ts")));
  const action = code("app/[locale]/account/family-actions.ts").split("export async function saveParentTopicsAction")[1]!.split("\nexport ")[0]!;
  check("ADD2: the switches change the signed-in person's own row and take no id from the page", /setParentTopics\(prisma, user\.id, on\)/.test(action) && !/userId|parentUserId/.test(action) && !/[iI]d:/.test(code("lib/validation/parents.ts").split("parentTopicsSchema")[1]!.split("});")[0]!));
}

/** Account → Family: where the switches are, and that only a parent has them. */
export function topicSwitchCases(check: Check): void {
  const [page, formSource] = [code("app/[locale]/account/extension-points.tsx"), code("app/[locale]/account/parent-topics-form.tsx")];
  const family = page.slice(page.indexOf("export async function FamilySection"));
  check("ADD2: the four switches are on Account, in Family, for whoever has a linked child", /family\.children\.length > 0 \? \([\s\S]{0,400}<ParentTopicsForm on=\{topicsOn\(user\)\} \/>/.test(family) && (page.match(/<ParentTopicsForm/g) ?? []).length === 1);
  check("ADD2: one switch for each topic, one save", /PARENT_TOPICS\.map\(\(topic\) => \(\s*<ToggleRow/.test(formSource) && (formSource.match(/<SubmitButton/g) ?? []).length === 1 && PARENT_TOPICS.length === 4);
  const portal = sources("app/[locale]/(parent)").filter((path) => /saveParentTopicsAction|ParentTopicsForm/.test(read(path)));
  check("ADD2: …and none of it in the parent portal, which keeps its one action", portal.length === 0, portal.join(", "));
  for (const [locale, line] of [["en", "You see these when you open KayEdu."], ["ar", "تظهر لك هذه الإشعارات عندما تفتح KayEdu."]] as const) {
    const { notices } = (JSON.parse(read(`messages/${locale}.json`)) as { Family: { notices: Record<string, string> } }).Family;
    check(`ADD2: the card says plainly when they are seen (${locale})`, notices.description === line);
  }
}
