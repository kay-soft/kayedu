import { randomUUID } from "node:crypto";
import { join } from "node:path";

import type { Prisma, PrismaClient } from "@prisma/client";
import { createTranslator } from "use-intl/core";

import { addClashes, type AddPlace } from "../../lib/db/add-clashes.ts";
import { createAssessment, deleteAssessment, publishAssessment } from "../../lib/db/assessments.ts";
import { examLines } from "../../lib/db/session-exams.ts";
import { changeSessionHours, type SessionHoursChange } from "../../lib/db/session-hours.ts";
import { rescheduleSession } from "../../lib/db/sessions.ts";
import { scopedData } from "../../lib/db/tenant-scope.ts";
import { changeWorkspaceSessionHours } from "../../lib/db/workspaces.ts";
import { formatClockTime, formatDateTime, formatLongDay, formatTimeRange } from "../../lib/format.ts";
import type { AddClashes, GradeWarning } from "../../lib/grade-warning.ts";
import { notificationHref } from "../../lib/notifications/kinds.ts";
import { ROUTES } from "../../lib/routes.ts";
import { dateKey, parseTimeToMinutes, zonedDateTimeToUtc } from "../../lib/scheduling.ts";
import { keptExamTimes } from "../../lib/session-hours.ts";
import { schoolAt, studyWithRooms, type StudyWithRooms } from "./bug5-cases.ts";
import { hall, hhmm } from "./bug7-cases.ts";
import { classAt, privateTeacher } from "./bug8-cases.ts";
import { withFamilyWorld } from "./go3b-world.ts";
import { pageOutputs, type PageRequest } from "./page-output.ts";
import { closeRealActions, form, realActions, signIn } from "./real-actions.ts";
import { sameJson } from "./same-json.ts";
import { readSource } from "./source.ts";

/**
 * **FIX1 — the last fixes before the final check.** Which gate runs what:
 * `check:student-portal` `studentRoomCases` (item 2); `check:parent`
 * `schedulePrintCases`; `check:assessments`
 * `examStaysCases` and `check:workspaces` `workspaceExamStaysCases` (item 4);
 * `check:enrollment` `addClashCases`, `check:reception` `deskClashCases`,
 * `check:teacher-portal` `teacherClashCases` and `check:isolation`
 * `clashIsolationCases` (item 5), which run the pages' own Server Actions.
 */

type Check = (name: string, passed: boolean, detail?: string) => void;

const TZ = "Africa/Cairo";
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const read = (path: string) => readSource(join(import.meta.dirname, "..", "..", path));
/** The code alone: a rule named in a comment proves nothing. */
const code = (path: string) => read(path).replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

// ── check:student-portal — a private class's room (item 2) ──────────────────

/**
 * A student is told no room of a teacher's private class, on any page: enrolled
 * in the class or with one session of it booked or asked for. At a branch they
 * see it as before. The parent's case (`parentRoomCases`), on the student's own
 * pages: the real ones run, and what is searched is the payload they send.
 */
export async function studentRoomCases(prisma: PrismaClient, check: Check): Promise<void> {
  console.log("\nFIX1: a student never sees the room of a teacher's private class\n");
  await withFamilyWorld(prisma, "sroom", async (w) => {
    const student = await w.person("student", { first: "Lina" });
    const [ws, branch] = [await studyWithRooms(prisma, w, student, "ws", true), await studyWithRooms(prisma, w, student, "br", false)];
    // A second single session, asked for and not answered yet, in its class's own room.
    const asked = async (s: StudyWithRooms) => {
      const like = await prisma.session.findUniqueOrThrow({ where: { id: s.sessions.booked.id }, omit: { id: true, createdAt: true, updatedAt: true } });
      const session = await prisma.session.create({ data: { ...like, roomId: null, date: new Date(like.date.getTime() + 86_400_000) } });
      await prisma.sessionBooking.create({ data: scopedData(s.at.id, { sessionId: session.id, studentId: student.id, status: "PENDING" as const }) });
      return session;
    };
    const requested = new Map([[ws, await asked(ws)], [branch, await asked(branch)]]);

    const P = "app/[locale]/(student)/student";
    const pagesOf = (s: StudyWithRooms, locale: "en" | "ar"): (PageRequest & { name: string; shows: boolean })[] => {
      const base = { userId: student.id, locale };
      const sessions = [...Object.values(s.sessions), requested.get(s)!];
      return [
        // The calendar lists the sessions of the day that is open. It has every place in one month, so it is asked once.
        ...sessions.map((row) => ({ ...base, name: `session ${dateKey(row.date)}`, file: `${P}/sessions/[centerId]/[sessionId]/page.tsx`, params: { centerId: s.at.id, sessionId: row.id }, shows: true })),
        { ...base, name: "a class", file: `${P}/classes/[centerId]/[classId]/page.tsx`, params: { centerId: s.at.id, classId: s.mine.id }, shows: false },
      ];
    };
    /** The pages that show every place together. */
    const shared = (locale: "en" | "ar"): (PageRequest & { name: string; shows: boolean })[] => {
      const base = { userId: student.id, locale };
      const days = [...new Set([...Object.values(ws.sessions), requested.get(ws)!].map((row) => dateKey(row.date)))];
      return [
        { ...base, name: "schedule", file: `${P}/schedule/page.tsx`, shows: true },
        ...days.map((day) => ({ ...base, name: `calendar ${day}`, file: `${P}/calendar/page.tsx`, search: { month: day.slice(0, 7), day }, shows: true })),
        { ...base, name: "classes", file: `${P}/classes/page.tsx`, shows: false },
        { ...base, name: "my requests", file: `${P}/reservations/page.tsx`, shows: false },
        { ...base, name: "exams and homework", file: `${P}/assessments/page.tsx`, shows: false },
        { ...base, name: "performance", file: `${P}/performance/page.tsx`, shows: false },
        { ...base, name: "discover", file: `${P}/discover/page.tsx`, shows: false },
      ];
    };
    const pages = (["en", "ar"] as const).flatMap((locale) => [
      ...[ws, branch].flatMap((s) => pagesOf(s, locale).map((page) => ({ ...page, of: [s], locale }))),
      ...shared(locale).map((page) => ({ ...page, of: [ws, branch], locale })),
    ]);
    const outputs = pageOutputs(pages.map(({ file, userId, locale, params, search }) => ({ file, userId, locale, params, search })));
    const opened = pages.map((page, index) => ({ ...page, ...outputs[index]! }));
    const named = (rows: { name: string; of: StudyWithRooms[] }[]) => rows.map((row) => `${row.of.map((s) => s.at.tag).join("+")} ${row.name}`).join(", ");
    const has = (output: string, names: string[]) => names.some((name) => output.includes(name));
    for (const locale of ["en", "ar"] as const) {
      const mine = opened.filter((page) => page.locale === locale);
      const failed = mine.filter((page) => page.stopped.length > 0);
      check(`[${locale}] every student page opens, for the private class and for the branch's`, failed.length === 0, failed.map((page) => `${named([page])}: ${page.stopped[0]}`).join(" | "));
      const empty = mine.filter((page) => page.shows && !page.of.every((s) => page.output.includes(s.subjectName)));
      check(`[${locale}] …and shows the student's sessions there, booked and asked for too`, empty.length === 0, named(empty));
      const leaks = mine.filter((page) => page.of.includes(ws) && has(page.output, ws.rooms));
      check(`[${locale}] a student gets no room name of a private class: not on a page, not in the data sent to the browser`, leaks.length === 0, named(leaks));
      const hidden = mine.filter((page) => page.shows && page.of.includes(branch) && !has(page.output, branch.rooms));
      const schedule = mine.find((page) => page.name === "schedule")!;
      check(
        `[${locale}] at a branch they still see it: the class's room and a session's own, on the schedule, the calendar and each session`,
        hidden.length === 0 && branch.rooms.every((name) => schedule.output.includes(name)),
        named(hidden),
      );
    }
    // Logged, not asserted: FIX1 may not make a student page ask the database more.
    for (const name of ["schedule", `calendar ${dateKey(ws.sessions.booked.date)}`]) {
      console.log(`      ${name}: ${opened.find((page) => page.name === name)!.queries} questions to the database`);
    }
  });
}

/**
 * `check:parent` — the Schedule's own print (BUG10) shows every room of the week.
 * It is the branch's: neither a parent nor a student opens it.
 */
export async function schedulePrintCases(prisma: PrismaClient, check: Check): Promise<void> {
  console.log("\nFIX1: the week's print is the branch's\n");
  await withFamilyWorld(prisma, "wprint", async (w) => {
    const child = await w.person("child");
    const parent = await w.person("mother", { intent: "PARENT" });
    await prisma.familyLink.create({ data: { parentUserId: parent.id, studentUserId: child.id, source: "STUDENT_INVITE" } });
    const branch = await studyWithRooms(prisma, w, child, "br", false);
    const file = "app/[locale]/(print)/schedule/print/page.tsx";
    const [forParent, forStudent] = pageOutputs([parent, child].map((person) => ({ file, userId: person.id, locale: "en" as const })));
    const refused = [forParent!, forStudent!].every((page) => page.stopped.some((why) => /^(redirect|notFound)/.test(why)) && !branch.rooms.some((name) => page.output.includes(name)));
    check("the Schedule's print does not open for a parent or a student, and no room is in what is sent", refused, JSON.stringify([forParent!.stopped, forStudent!.stopped]));
    check("…and it asks for a branch and the right to see its sessions, before it reads anything", /getTenantContext\("center"\);[\s\S]*?requirePermission\(ctx, "session\.view"\);[\s\S]*?loadScheduleWeek\(/.test(code(file)));
  });
}

// ── check:assessments, check:workspaces — an online exam stays (item 4) ─────

const day = (offset: number) => new Date(`${dateKey(new Date(Date.now() + offset * DAY))}T00:00:00.000Z`);
/** "17:00" in Cairo on the day `offset` days from now. */
const cairo = (offset: number, time: string) => zonedDateTimeToUtc(dateKey(day(offset)), parseTimeToMinutes(time), TZ);
const ok = <T extends { ok: boolean }>(result: T): Extract<T, { ok: true }> => {
  if (!result.ok) throw new Error(`fix1 fixture: ${JSON.stringify(result)}`);
  return result as Extract<T, { ok: true }>;
};
const EXAM_ROW = { windowStart: true, windowEnd: true, durationMinutes: true, status: true, sessionId: true, examSessionId: true, updatedAt: true, updatedByUserId: true } as const;

/**
 * New hours never move an online exam (D-BUG7-6). Whoever changes them is told
 * so in the same window — a branch the times and nothing else (D-W11) — and the
 * exam's own teacher gets a notice that opens it. The branch's writer, the desk
 * and the pages are the real ones.
 */
export async function examStaysCases(prisma: PrismaClient, check: Check): Promise<void> {
  console.log("\nFIX1 — new hours leave the session's online exam where it is, and say so (item 4)");
  await withFamilyWorld(prisma, "fix1-exam", async (w) => {
    const s = await hall(prisma, w);
    const { teacher, me, now } = s;
    const centerId = s.at.id;
    const rowOf = (id: string) => prisma.assessment.findUniqueOrThrow({ where: { id }, select: EXAM_ROW });
    const told = () => prisma.notification.findMany({ where: { centerId, kind: "EXAM_TIMES_KEPT" }, orderBy: { createdAt: "asc" } });
    let clock = now.getTime();
    /** Each change a second after the last, as in life: one notice per change. */
    const hours = (sessionId: string, startTime: string, endTime: string, more: Partial<SessionHoursChange> = {}, actorUserId = s.owner.id) =>
      changeSessionHours(prisma, { centerId, actorUserId, mayVoidPayments: true }, sessionId, { startTime, endTime, paymentsChoice: "keep", ...more }, { confirmConflicts: true, locale: "en", now: new Date((clock += 1_000)) });

    // An exam session in two days, from 4 to 6, its online exam from 5 to 6.
    const ahead = await s.session({ date: day(2), startTime: "16:00", endTime: "18:00", roomId: s.room.id });
    const examId = await s.attachedExam(ahead.id, { title: "Secretpaper", windowStart: cairo(2, "17:00"), windowEnd: cairo(2, "18:00") });
    const before = await rowOf(examId);
    const trail = () => prisma.auditLog.count({ where: { centerId, entityType: "Assessment" } });
    const trailBefore = await trail();
    ok(await hours(ahead.id, "17:00", "19:00"));
    check("the exam is not touched: its times, its session, who saved it last", sameJson(await rowOf(examId), before), JSON.stringify(await rowOf(examId)));
    const first = await told();
    check("its teacher is told, once: the exam's id and the session's, and nothing else",
      first.length === 1 && first[0].userId === teacher.userId && sameJson(first[0].payload, { assessmentId: examId, sessionId: ahead.id }), JSON.stringify(first));
    check("…and the notice opens the exam", notificationHref("EXAM_TIMES_KEPT", first[0]?.payload) === ROUTES.teacherAssessment(examId));
    check("nothing is written about the exam in the branch's trail", (await trail()) === trailBefore);
    ok(await hours(ahead.id, "17:00", "19:30"));
    check("a second change is a second notice", (await told()).length === 2);
    ok(await hours(ahead.id, "17:00", "19:30", { cut: { type: "FIXED", value: 3_000 } }));
    check("a new cut alone tells nobody", (await told()).length === 2);
    ok(await hours(ahead.id, "17:00", "19:00", {}, teacher.userId));
    check("whoever changed the hours is not told by a notice", (await told()).length === 2);

    // Mid-session (Overtime), an exam only linked to a session, and one still a draft.
    const live = await s.session({ roomId: s.room.id });
    const liveExam = await s.attachedExam(live.id);
    ok(await hours(live.id, live.startTime, hhmm(s.startMinute + 170)));
    const regular = await s.session({ kind: "REGULAR", bookingMode: null, date: day(3), startTime: "10:00", endTime: "12:00" });
    const linked = ok(await createAssessment(prisma, me, teacher, { type: "EXAM", classGroupId: s.klass.id, sessionId: regular.id, draft: s.draft({ windowStart: cairo(3, "11:00"), windowEnd: cairo(4, "11:00") }) })).id;
    ok(await hours(regular.id, "11:00", "13:00"));
    const now3 = (await told()).slice(2).map((row) => (row.payload as { assessmentId: string }).assessmentId);
    check("the teacher is told mid-session too, and about a draft that is only linked to the session", sameJson(now3, [liveExam, linked]), JSON.stringify(now3));

    // Nothing to say: an exam that is over, a homework, no exam at all.
    const over = await s.session({ date: day(4), startTime: "10:00", endTime: "12:00" });
    const overExam = await s.attachedExam(over.id);
    await prisma.assessment.update({ where: { id: overExam }, data: { windowEnd: new Date(now.getTime() - HOUR) } });
    ok(await hours(over.id, "11:00", "13:00"));
    const lesson = await s.session({ kind: "REGULAR", bookingMode: null, date: day(5), startTime: "10:00", endTime: "12:00" });
    const homework = ok(await createAssessment(prisma, me, teacher, { type: "HOMEWORK", sessionId: lesson.id, draft: s.draft({ windowStart: null, windowEnd: null, deadline: cairo(6, "10:00") }) })).id;
    ok(await publishAssessment(prisma, me, teacher, homework, now));
    ok(await hours(lesson.id, "11:00", "13:00"));
    check("an exam that is over, and homework, say nothing", (await told()).length === 4);

    // A reschedule is another thing: the attached exam moves with it, as before.
    const moving = await s.session({ date: day(6), startTime: "10:00", endTime: "12:00", roomId: s.room.id });
    const movingExam = await s.attachedExam(moving.id, { windowStart: cairo(6, "10:00"), windowEnd: cairo(6, "11:00") });
    ok(await rescheduleSession(prisma, centerId, moving.id, { date: day(7), startTime: "10:00", endTime: "12:00" }, "WARN", "en", { actorUserId: s.owner.id, confirmConflicts: true }));
    check("a reschedule still takes the attached exam with it, with no such notice", (await rowOf(movingExam)).windowStart!.getTime() === cairo(7, "10:00").getTime() && (await told()).length === 4);

    // Another teacher takes the session over: the exam is still the first one's.
    await prisma.session.update({ where: { id: ahead.id }, data: { teacherId: s.colleague.userId } });
    ok(await hours(ahead.id, "17:00", "19:15"));
    check("the exam's own teacher is told, who can open it, not a substitute", (await told()).at(-1)?.userId === teacher.userId && (await told()).length === 5);
    await prisma.session.update({ where: { id: ahead.id }, data: { teacherId: teacher.userId } });

    // The window: its times, and nothing more, for the branch.
    const C = "app/[locale]/(center)";
    const T = "app/[locale]/(teacher)/teacher";
    const drafted = await s.session({ date: day(8), startTime: "10:00", endTime: "12:00" });
    const draftId = await s.attachedExam(drafted.id, { title: "Hiddenpaper", windowStart: cairo(8, "10:00"), windowEnd: cairo(8, "11:00") }, false);
    await prisma.assessment.update({ where: { id: liveExam }, data: { title: "Secretpaper" } });
    const asked = (["en", "ar"] as const).flatMap((locale): (PageRequest & { name: string; exam: string })[] => [
      { name: "session", exam: examId, file: `${C}/sessions/[id]/page.tsx`, userId: s.owner.id, locale, params: { id: ahead.id } },
      { name: "draft", exam: draftId, file: `${C}/sessions/[id]/page.tsx`, userId: s.owner.id, locale, params: { id: drafted.id } },
      { name: "desk", exam: liveExam, file: `${C}/reception/page.tsx`, userId: s.owner.id, locale },
      { name: "bell", exam: examId, file: `app/[locale]/notifications/page.tsx`, userId: teacher.userId, locale },
      { name: "exam", exam: examId, file: `${T}/assessments/[id]/page.tsx`, userId: teacher.userId, locale, params: { id: examId } },
    ]);
    const outputs = pageOutputs(asked.map(({ file, userId, locale, params, search }) => ({ file, userId, locale, params, search })));
    const page = (name: string, locale: string) => outputs[asked.findIndex((row) => row.name === name && row.locale === locale)]!;
    check("every page opens in both languages", outputs.every((out) => out.stopped.length === 0), outputs.map((out, index) => `${asked[index].locale}/${asked[index].name} ${out.stopped.join()}`).join(" | "));
    const liveRow = await rowOf(liveExam);
    for (const locale of ["en", "ar"] as const) {
      const view = (lines: unknown) => `"exams":${JSON.stringify(lines)}`;
      const five = { start: formatClockTime(cairo(2, "17:00"), locale, TZ), end: formatClockTime(cairo(2, "18:00"), locale, TZ) };
      check(`[${locale}] Change hours on the session page is given the exam's times: ${five.start} to ${five.end}`, page("session", locale).output.includes(view([five])));
      const desk = examLines([liveRow], live, TZ, locale);
      check(`[${locale}] …and so is Overtime at the desk`, desk.length === 1 && page("desk", locale).output.includes(view(desk)), JSON.stringify(desk));
      check(`[${locale}] a draft is the teacher's own business: the branch is given nothing`, page("draft", locale).output.includes(view([])));
      const leaks = asked.filter((row, index) => row.locale === locale && ["session", "draft", "desk"].includes(row.name) && ["Secretpaper", "Hiddenpaper", row.exam].some((secret) => outputs[index].output.includes(secret)));
      check(`[${locale}] …never an exam's name or its id (D-W11)`, leaks.length === 0, leaks.map((row) => row.name).join());
      const bell = page("bell", locale).output;
      check(`[${locale}] the notice says the exam's name, its times and the session's new time`, bell.includes("Secretpaper") && bell.includes(five.start) && bell.includes(five.end) && bell.includes(formatTimeRange("17:00", "19:15", locale)));
    }

    const words = Object.fromEntries((["en", "ar"] as const).map((locale) => [locale, JSON.parse(read(`messages/${locale}.json`)).Sessions.hours.examStays as string]));
    check("the window's words are the founder's: \"The online exam is still from 5:00 to 6:00.\"", words.en === "The online exam is still from {start} to {end}." && /\{start\}.*\{end\}/.test(words.ar), JSON.stringify(words));
    const dialog = code("components/shared/session-hours-dialog.tsx");
    check("one window for the branch, the desk and a workspace, and it speaks only when the hours change here", /hoursChanged && !saysReschedule && session\.exams\.length > 0/.test(dialog) && (dialog.match(/examStays/g) ?? []).length === 1);
    const other = keptExamTimes({ windowStart: cairo(3, "17:00"), windowEnd: cairo(4, "09:00") }, day(3), TZ, "en");
    check("an exam that ends on another day is said with its dates", other.start === formatDateTime(cairo(3, "17:00"), "en", TZ) && other.end === formatDateTime(cairo(4, "09:00"), "en", TZ), JSON.stringify(other));

    const bad = async (payload: Prisma.InputJsonValue) =>
      prisma.notification.create({ data: { userId: teacher.userId, kind: "EXAM_TIMES_KEPT", centerId, payload, dedupeKey: `fix1-bad-${randomUUID()}` } }).then(() => "allowed", () => "refused");
    const shapes = [await bad({ assessmentId: examId }), await bad({ assessmentId: examId, sessionId: ahead.id, teacherUserId: teacher.userId }), await bad({ assessmentId: examId, sessionId: "Secretpaper" })];
    check("the database refuses any other payload for it", shapes.every((answer) => answer === "refused"), shapes.join());
    await prisma.assessment.update({ where: { id: draftId }, data: { status: "DRAFT" } });
    ok(await hours(drafted.id, "11:00", "13:00"));
    ok(await deleteAssessment(prisma, me, teacher, draftId, now));
    check("the exam deleted, its notice goes with it", (await prisma.notification.count({ where: { centerId, kind: "EXAM_TIMES_KEPT", payload: { path: ["assessmentId"], equals: draftId } } })) === 0);
  });
}

/** The same window in a teacher's own workspace: their drafts too, and no notice to themselves. */
export async function workspaceExamStaysCases(prisma: PrismaClient, check: Check): Promise<void> {
  console.log("\nFIX1 — the same in a workspace (item 4)");
  await withFamilyWorld(prisma, "fix1-wexam", async (w) => {
    const p = await privateTeacher(prisma, w);
    const membership = await prisma.membership.findFirstOrThrow({ where: { centerId: p.at.id, userId: p.teacher.id }, select: { id: true } });
    const klass = await classAt(prisma, w, p.at, p.teacher.id, "none");
    const session = await prisma.session.create({ data: scopedData(p.at.id, { classGroupId: klass.id, teacherId: p.teacher.id, date: day(2), startTime: "16:00", endTime: "18:00", timezone: TZ, priceSnapshot: 10_000 }) });
    const exam = await prisma.assessment.create({
      data: scopedData(p.at.id, {
        type: "EXAM" as const, status: "DRAFT" as const, title: "Own draft", classGroupId: klass.id, sessionId: session.id, teacherMembershipId: membership.id,
        windowStart: cairo(2, "17:00"), windowEnd: cairo(2, "18:00"), durationMinutes: 30, createdByUserId: p.teacher.id, updatedByUserId: p.teacher.id,
      }),
      select: { id: true },
    });
    const before = await prisma.assessment.findUniqueOrThrow({ where: { id: exam.id }, select: EXAM_ROW });
    const T = "app/[locale]/(teacher)/teacher/workspaces/[id]";
    const asked = (["en", "ar"] as const).flatMap((locale): PageRequest[] => [
      { file: `${T}/sessions/page.tsx`, userId: p.teacher.id, locale, params: { id: p.at.id } },
      { file: `${T}/sessions/[sessionId]/page.tsx`, userId: p.teacher.id, locale, params: { id: p.at.id, sessionId: session.id } },
    ]);
    const outputs = pageOutputs(asked);
    const missing = asked.filter((page, index) => {
      const line = { start: formatClockTime(cairo(2, "17:00"), page.locale!, TZ), end: formatClockTime(cairo(2, "18:00"), page.locale!, TZ) };
      return outputs[index].stopped.length > 0 || !outputs[index].output.includes(`"exams":${JSON.stringify([line])}`);
    });
    check("the Sessions list and the session's page give the window the exam's times, a draft's too", missing.length === 0, missing.map((page) => `${page.locale} ${page.file.slice(T.length)}`).join() + outputs.map((out) => out.stopped.join()).join());
    ok(await changeWorkspaceSessionHours(prisma, p.teacher.id, p.at.id, session.id, { startTime: "17:00", endTime: "19:00", paymentsChoice: "keep", reason: null }, { confirmConflicts: true, locale: "en" }));
    check("the exam stays as it is, and the teacher gets no notice about their own change",
      sameJson(await prisma.assessment.findUniqueOrThrow({ where: { id: exam.id }, select: EXAM_ROW }), before) && (await prisma.notification.count({ where: { centerId: p.at.id, kind: "EXAM_TIMES_KEPT" } })) === 0);
  });
}

// ── a student who already has something at that time (item 5) ───────────────

type WarningAnswer = { status?: string; error?: string; added?: string; gradeWarning?: GradeWarning };
type PostAction = (state: object, data: FormData) => Promise<WarningAnswer>;
const answerOf = (answer: WarningAnswer) => answer.status ?? answer.error ?? "?";
const TEACHER_ACTIONS = "app/[locale]/(teacher)/teacher/students/manage-actions.ts";

/** What a warning says, in the page's own words. */
function clashWords(locale: "en" | "ar", warning: GradeWarning | null | undefined): string[] {
  const messages = JSON.parse(read(`messages/${locale}.json`)) as { Reception: { gradeWarning: Record<string, string> } };
  const t = createTranslator({ locale, messages, onError: () => {}, getMessageFallback: ({ key }) => `!${key}` }) as unknown as (key: string, values?: object) => string;
  if (!warning) return [];
  return [
    ...(warning.clashes?.named ?? []).map((clash) => t("Reception.gradeWarning.clash", { name: warning.name, ...clash })),
    ...(warning.clashes?.unnamed ? [t("Reception.gradeWarning.clashOther", { name: warning.name })] : []),
  ];
}

/** `check:enrollment` — what is compared, and the class page, the student page and a later session through their own actions. */
export async function addClashCases(prisma: PrismaClient, check: Check): Promise<void> {
  console.log("\nFIX1: adding a student who already has something at that time\n");
  await withFamilyWorld(prisma, "clash", async (w) => {
    const s = await schoolAt(prisma, w, "clash");
    const physics = await prisma.catalogSubject.create({ data: { nameEn: `${w.run} Physics`, nameAr: `${w.run} فيزياء` } });
    const held = await s.klass(s.colleague.id, { subjectId: physics.id });
    const label = `${w.run} Physics`;
    const at = (startTime: string, endTime: string, more: object = {}) => ({ startTime, endTime, ...more });
    // The class they are being added to, and the one they are in: Mondays-like days 2, 9 and 16.
    const mine = [await s.session(s.mine.id, s.teacher.id, 2, at("17:00", "19:00")), await s.session(s.mine.id, s.teacher.id, 9, at("17:00", "19:00")), await s.session(s.mine.id, s.teacher.id, 16, at("18:00", "20:00"))];
    const theirs = [await s.session(held.id, s.colleague.id, 2), await s.session(held.id, s.colleague.id, 9), await s.session(held.id, s.colleague.id, 16)];
    const sara = await s.student("Sara");
    const place = { kind: "class", id: s.mine.id } as const;
    const one = (session: { id: string }) => ({ kind: "session", id: session.id }) as const;
    const ask = (to: AddPlace, more: Partial<Parameters<typeof addClashes>[1]> = {}) =>
      addClashes(prisma, { centerId: s.at.id, studentProfileId: sara.id, place: to, reader: "branch", timeZone: TZ, locale: "en", ...more });
    const times = (answer: AddClashes | null) => (answer ? answer.named.map((clash) => `${clash.label}|${clash.day}|${clash.time}|${clash.more}`).join(" + ") : "nothing");

    check("nothing else on: no question", (await ask(place)) === null);
    await s.enrol(sara, held.id);
    const first = `${label}|${formatLongDay(theirs[0]!.date, "en")}|${formatTimeRange("16:00", "18:00", "en")}`;
    const both = await ask(place);
    check("a class they are in at the same time: its name, the first day and time, and how many more", times(both) === `${first}|1` && both?.unnamed === false, times(both));
    check("…one that ends when the other starts is no clash: the third day is not counted", (await ask(one(mine[2]!))) === null);
    check("one session is compared with that day only", times(await ask(one(mine[1]!))) === `${label}|${formatLongDay(theirs[1]!.date, "en")}|${formatTimeRange("16:00", "18:00", "en")}|0`);
    const arabic = await ask(place, { locale: "ar" });
    check("in Arabic: the Arabic name, day and time", arabic?.named[0]?.label === `${w.run} فيزياء` && arabic.named[0].time === formatTimeRange("16:00", "18:00", "ar") && arabic.named[0].day === formatLongDay(theirs[0]!.date, "ar"), times(arabic));

    // The coming sessions as they really are, not the weekly slots.
    const touch = (id: string, data: Prisma.SessionUncheckedUpdateInput) => prisma.session.update({ where: { id }, data });
    await touch(theirs[0]!.id, { status: "CANCELLED" });
    check("a cancelled session is not in the way", times(await ask(place)).includes(formatLongDay(theirs[1]!.date, "en")) && (await ask(place))?.named[0]?.more === 0);
    await touch(theirs[0]!.id, { status: "SCHEDULED" });
    const moved = await s.session(held.id, s.colleague.id, 3);
    await touch(theirs[0]!.id, { rescheduledToId: moved.id });
    check("…nor the day a session was moved away from", (await ask(one(mine[0]!))) === null);
    await touch(theirs[0]!.id, { rescheduledToId: null });
    await touch(theirs[0]!.id, { startTime: "10:00", endTime: "12:00" });
    check("…and new hours for one day are read, not the class's usual ones", (await ask(one(mine[0]!))) === null);
    await touch(theirs[0]!.id, { startTime: "16:00", endTime: "18:00" });
    await touch(mine[0]!.id, { status: "CANCELLED" });
    check("nor is a day the class being joined does not have", (await ask(place))?.named[0]?.more === 0);
    await touch(mine[0]!.id, { status: "SCHEDULED" });

    // Today's lesson, before and after it.
    const today = [await s.session(s.mine.id, s.teacher.id, 0, at("10:00", "12:00")), await s.session(held.id, s.colleague.id, 0, at("10:00", "12:00"))];
    const count = async (time: string) => { const answer = await ask(place, { now: cairo(0, time) }); return (answer?.named[0]?.more ?? -1) + 1; };
    check("today's lesson counts until it is over", (await count("09:00")) === 3 && (await count("11:00")) === 3 && (await count("12:00")) === 2, [await count("09:00"), await count("11:00"), await count("12:00")].join());
    await prisma.session.deleteMany({ where: { id: { in: today.map((row) => row.id) } } });

    // A class they left, and what they hold one by one.
    const enrolment = { classGroupId: held.id, studentProfileId: sara.id };
    await prisma.enrollment.updateMany({ where: enrolment, data: { status: "REMOVED" } });
    check("a class they left is not in the way", (await ask(place)) === null);
    const optional = await s.session(held.id, s.colleague.id, 2, { kind: "REVISION", bookingMode: "APPROVAL", startTime: "18:30", endTime: "19:30" });
    await prisma.enrollment.updateMany({ where: enrolment, data: { status: "ACTIVE" } });
    await touch(theirs[0]!.id, { status: "CANCELLED" });
    check("a revision of their class that they did not book is not in the way", (await ask(one(mine[0]!))) === null);
    const booking = await prisma.sessionBooking.create({ data: scopedData(s.at.id, { sessionId: optional.id, studentId: sara.userId, status: "PENDING" as const }) });
    const book = async (status: "PENDING" | "CONFIRMED" | "CANCELLED") => { await prisma.sessionBooking.update({ where: { id: booking.id }, data: { status, ...(status === "CANCELLED" ? { cancelledAt: new Date(), cancelReason: "STUDENT" as const } : {}) } }); return times(await ask(one(mine[0]!))); };
    const [pending, confirmed, cancelled] = [await book("PENDING"), await book("CONFIRMED"), await book("CANCELLED")];
    check("…once it is booked and confirmed it is; a request nobody answered, or a cancelled booking, is not", pending === "nothing" && cancelled === "nothing" && confirmed === `${label}|${formatLongDay(optional.date, "en")}|${formatTimeRange("18:30", "19:30", "en")}|0`, [pending, confirmed, cancelled].join(" / "));
    const single = await s.session(null, s.colleague.id, 2, { title: "Exam clinic", startTime: "18:00", endTime: "18:30" });
    const drop = await prisma.sessionAttendee.create({ data: scopedData(s.at.id, { sessionId: single.id, studentProfileId: sara.id, attendanceStatus: "PRESENT" as const, isDropIn: true, recordedBy: s.owner.id }) });
    check("a one-time session they are checked in to is, by its title", times(await ask(one(mine[0]!))).startsWith("Exam clinic|"));
    await prisma.sessionAttendee.update({ where: { id: drop.id }, data: { attendanceStatus: "ABSENT" } });
    check("…and not while they are marked not arrived", (await ask(one(mine[0]!))) === null);
    await prisma.sessionBooking.update({ where: { id: booking.id }, data: { status: "CONFIRMED", cancelledAt: null, cancelReason: null } });
    await prisma.session.update({ where: { id: theirs[0]!.id }, data: { status: "SCHEDULED" } });
    check("another session of the same class is not another class", (await ask(one(optional))) === null && (await ask({ kind: "class", id: held.id })) === null);
    await touch(optional.id, { startTime: "17:00", endTime: "19:00" });
    await prisma.sessionBooking.create({ data: scopedData(s.at.id, { sessionId: mine[0]!.id, studentId: sara.userId, status: "CONFIRMED" as const }) });
    check("a session they booked themselves asks nothing when they come: they are not being added", (await ask(one(mine[0]!))) === null && (await ask(place)) !== null);
    await prisma.sessionBooking.deleteMany({ where: { studentId: sara.userId } });
    await prisma.session.deleteMany({ where: { id: { in: [optional.id, single.id, moved.id] } } });

    // ── The pages' own actions ──
    signIn(s.owner.id, s.at.id);
    const classes = await realActions<{ enrollStudentAction: PostAction }>("app/[locale]/(center)/classes/actions.ts");
    const sessions = await realActions<{ addToFutureSessionAction: PostAction; addNewAttendeeAction: PostAction }>("app/[locale]/(center)/sessions/actions.ts");
    const written = async () => [await prisma.enrollment.count({ where: { classGroupId: s.mine.id, studentProfileId: sara.id, status: "ACTIVE" } }), await prisma.sessionBooking.count({ where: { studentId: sara.userId } })].join();
    const enrol = (source: "class" | "student", more: object = {}) => classes.enrollStudentAction({}, form({ locale: "en", classGroupId: s.mine.id, studentProfileId: sara.id, source, ...more }));
    const later = (joinAs: "session" | "enrol", more: object = {}) => sessions.addToFutureSessionAction({}, form({ locale: "en", sessionId: mine[1]!.id, studentProfileId: sara.id, joinAs, ...more }));
    for (const [where, answer, more] of [
      ["the class page", await enrol("class"), 1],
      ["the student page", await enrol("student"), 1],
      ["a later session, enrolled in its class", await later("enrol"), 1],
      ["a later session, this one only", await later("session"), 0],
    ] as const) {
      const clash = answer.gradeWarning?.clashes;
      check(
        `${where}: asks first, naming the class and the time, and writes nothing`,
        answer.error === "gradeMismatch" && clash?.named.length === 1 && clash.named[0]!.label === label && clash.named[0]!.more === more && clash.unnamed === false && (await written()) === "0,0",
        JSON.stringify(answer),
      );
      check(`${where}: …the question is only that: no grade, nothing to change`, sameJson(answer.gradeWarning?.differs, { grade: false, system: false }) && answer.gradeWarning?.canChange === false && answer.gradeWarning?.move === undefined && answer.gradeWarning?.name === "Sara");
    }
    const [en, ar] = [clashWords("en", (await enrol("class")).gradeWarning), clashWords("ar", (await enrol("class")).gradeWarning)];
    check(
      "the words name the student, the class, the day and the time, in both languages",
      sameJson(en, [`Sara already has ${label} at this time: ${formatLongDay(theirs[0]!.date, "en")}, ${formatTimeRange("16:00", "18:00", "en")}, and one more time.`]) && ar.length === 1 && [`Sara`, label, "ومرة أخرى."].every((part) => ar[0]!.includes(part)),
      JSON.stringify([en, ar]),
    );
    check("Continue books them into that session: it warns, it never blocks", answerOf(await later("session", { gradeDecision: "continue" })) === "created" && (await written()) === "0,1");
    await prisma.sessionBooking.deleteMany({ where: { studentId: sara.userId } });
    check("…and enrols them", answerOf(await enrol("class", { gradeDecision: "continue" })) === "created" && (await written()) === "1,0");

    // Beside the grade: one window, one answer.
    const [g1, g2] = [await prisma.catalogGrade.create({ data: { nameEn: `${w.run} G1`, nameAr: `${w.run} ص1`, sortOrder: 1 } }), await prisma.catalogGrade.create({ data: { nameEn: `${w.run} G2`, nameAr: `${w.run} ص2`, sortOrder: 2 } })];
    await prisma.enrollment.deleteMany({ where: { classGroupId: s.mine.id } });
    await prisma.classGroup.update({ where: { id: s.mine.id }, data: { gradeId: g2.id } });
    await prisma.studentProfile.update({ where: { id: sara.id }, data: { gradeId: g1.id } });
    const together = await enrol("class");
    check("another grade and another class at that time: one question with both", together.gradeWarning?.differs.grade === true && together.gradeWarning.branchGrade === `${w.run} G1` && together.gradeWarning.clashes?.named[0]?.label === label, JSON.stringify(together));
    check("…and one answer for both", answerOf(await enrol("class", { gradeDecision: "continue" })) === "created" && (await written()) === "1,0");
    await prisma.enrollment.deleteMany({ where: { studentProfileId: sara.id } });
    await prisma.studentProfile.update({ where: { id: sara.id }, data: { gradeId: null } });
    await prisma.classGroup.update({ where: { id: s.mine.id }, data: { gradeId: null } });
    await prisma.catalogGrade.deleteMany({ where: { id: { in: [g1.id, g2.id] } } });
    check("with nothing at that time the class page just enrols, as before", answerOf(await enrol("class")) === "created");

    const step = code("components/center/grade-warning-step.tsx");
    check("one window: the grade's own step says it, with a title of its own when that is all", /t\(warning\.differs\.grade \|\| warning\.differs\.system \? "title" : "clashTitle"\)/.test(step) && /warning\.clashes\?\.named\.map/.test(step) && /warning\.clashes\?\.unnamed \?/.test(step));
    check("an answer goes with the choice it was given for: this session, or the class", /send\(answered\.current\?\.joinAs === joinAs \? answered\.current\.decision : undefined\)/.test(code("components/center/check-in-confirm-panel.tsx")));
  });
  await closeRealActions();
}

/** `check:reception` — the desk and the session page, today. */
export async function deskClashCases(prisma: PrismaClient, check: Check): Promise<void> {
  console.log("\nFIX1: the desk says what the student already has at that time\n");
  const desk = await realActions<{ checkInAction: PostAction }>("app/[locale]/(center)/reception/actions.ts");
  const sessions = await realActions<{ addNewAttendeeAction: PostAction }>("app/[locale]/(center)/sessions/actions.ts");
  await withFamilyWorld(prisma, "deskclash", async (w) => {
    const s = await schoolAt(prisma, w, "desk");
    const allDay = { startTime: "00:00", endTime: "23:59" };
    const [here, other] = [await s.session(s.mine.id, s.teacher.id, 0, allDay), await s.session(s.theirs.id, s.colleague.id, 0, allDay)];
    // The class is at the same time next week too; its other session is not.
    await s.session(s.mine.id, s.teacher.id, 7);
    await s.session(s.theirs.id, s.colleague.id, 7);
    const oneTime = await s.session(null, s.teacher.id, 0, { ...allDay, title: "Clinic" });
    signIn(s.owner.id, s.at.id);
    const checkIn = (student: { id: string }, session: { id: string }, more: object = {}) =>
      desk.checkInAction({}, form({ locale: "en", sessionId: session.id, studentProfileId: student.id, joinAs: "session", ...more }));
    const present = (student: { id: string }) => prisma.sessionAttendee.count({ where: { studentProfileId: student.id } });

    const omar = await s.student("Omar");
    await s.enrol(omar, s.theirs.id);
    const only = await checkIn(omar, here);
    check("this session only: today's clash, once, and nobody is checked in", only.error === "gradeMismatch" && only.gradeWarning?.clashes?.named[0]?.more === 0 && (await present(omar)) === 0, JSON.stringify(only));
    const whole = await checkIn(omar, here, { joinAs: "enrol" });
    check("enrol in the class: its other days are compared too", whole.error === "gradeMismatch" && whole.gradeWarning?.clashes?.named[0]?.more === 1 && (await present(omar)) === 0, JSON.stringify(whole));
    check("a one-time session is compared as well", (await checkIn(omar, oneTime)).gradeWarning?.clashes?.named.length === 1);
    check("the class they are in checks them in with no question", answerOf(await checkIn(omar, other)) === "saved");
    check("Continue checks them in, whatever else is on", answerOf(await checkIn(omar, here, { gradeDecision: "continue" })) === "saved" && (await present(omar)) === 2);
    // Marked not arrived again, then enrolled: the class's other days were never asked about.
    await prisma.sessionAttendee.updateMany({ where: { studentProfileId: omar.id, sessionId: here.id }, data: { attendanceStatus: "ABSENT" } });
    const back = await checkIn(omar, here, { joinAs: "enrol" });
    check("on the list already, then enrolled in the class: asked about the class", back.error === "gradeMismatch" && back.gradeWarning?.clashes?.named[0]?.more === 1, JSON.stringify(back));

    const lina = await s.student("Lina");
    await s.enrol(lina, s.theirs.id);
    await prisma.sessionBooking.create({ data: scopedData(s.at.id, { sessionId: here.id, studentId: lina.userId, status: "CONFIRMED" as const }) });
    check("a student who booked this session comes to the desk: no question", answerOf(await checkIn(lina, here)) === "saved");

    // The session page's new-student form, on somebody who is already here.
    const email = `${w.run}-nour@kayedu.test`;
    const account = await prisma.user.create({ data: { firstName: "Nour", lastName: "Adel", firstNameAr: "نور", lastNameAr: "عادل", locale: "en", email } });
    const nour = await w.studentAt(s.at, { userId: account.id, first: "Nour" });
    await s.enrol(nour, s.theirs.id);
    const typed = { locale: "en", firstName: "Nour", lastName: "Adel", firstNameAr: "نور", lastNameAr: "عادل", email, linkUserId: account.id, sessionId: here.id, joinAs: "session" };
    const again = await sessions.addNewAttendeeAction({}, form({ ...typed, mutationId: randomUUID() }));
    check("a new-student form that finds a student of this branch asks too, and writes nothing", again.error === "gradeMismatch" && again.gradeWarning?.clashes?.named.length === 1 && (await present(nour)) === 0, JSON.stringify(again));
    const fresh = await sessions.addNewAttendeeAction({}, form({ ...typed, firstName: "Brand", lastName: "New", email: `${w.run}-new@kayedu.test`, linkUserId: null, mutationId: randomUUID() }));
    check("…a new student has nothing here, and is asked nothing", answerOf(fresh) === "created", JSON.stringify(fresh));
  });
  await closeRealActions();
}

/** `check:teacher-portal` — a teacher is told the name of a class of their own only. */
export async function teacherClashCases(prisma: PrismaClient, check: Check): Promise<void> {
  console.log("\nFIX1: a teacher adding a student who already has something at that time\n");
  const actions = await realActions<{ addOwnStudentAction: PostAction }>(TEACHER_ACTIONS);
  await withFamilyWorld(prisma, "tclash", async (w) => {
    const s = await schoolAt(prisma, w, "tclash");
    const subject = async (name: string) => (await prisma.catalogSubject.create({ data: { nameEn: `${w.run} ${name}`, nameAr: `${w.run} ${name}` } })).id;
    const [foreign, second] = [await s.klass(s.colleague.id, { subjectId: await subject("Secret") }), await s.klass(s.teacher.id, { subjectId: await subject("Second") })];
    const target = await s.session(s.mine.id, s.teacher.id, 4, { startTime: "16:00", endTime: "19:00" });
    await s.session(foreign.id, s.colleague.id, 4, { startTime: "17:15", endTime: "18:15" });
    await s.session(second.id, s.teacher.id, 4, { startTime: "18:30", endTime: "20:00" });
    signIn(s.teacher.id, s.at.id);
    const add = (record: { id: string; studentCode: string }, place: { kind: "class" | "session"; id: string }, more: object = {}) =>
      actions.addOwnStudentAction({}, form({ locale: "en", centerId: s.at.id, placeKind: place.kind, placeId: place.id, query: record.studentCode, studentProfileId: record.id, ...more }));
    const places = [{ kind: "class", id: s.mine.id }, { kind: "session", id: target.id }] as const;

    const hana = await s.student("Hana");
    await s.enrol(hana, foreign.id);
    for (const place of places) {
      const answer = await add(hana, place);
      const sent = JSON.stringify(answer);
      check(`another teacher's class at that time, adding to a ${place.kind}: only that there is one`, answer.error === "gradeMismatch" && sameJson(answer.gradeWarning?.clashes, { named: [], unnamed: true }), sent);
      check(`…no name, day or time of it in what is sent to the browser (${place.kind})`, !["Secret", foreign.id, s.colleague.id, "17:15", "5:15", "6:15"].some((part) => sent.includes(part)), sent);
    }
    check("the words: \"Hana already has another class at this time.\"", sameJson(clashWords("en", (await add(hana, places[0])).gradeWarning), ["Hana already has another class at this time."]) && clashWords("ar", (await add(hana, places[0])).gradeWarning)[0]?.includes("مجموعة أخرى في هذا الوقت") === true);

    await s.enrol(hana, second.id);
    const both = (await add(hana, places[0])).gradeWarning?.clashes;
    check("a class of their own is named with its time, and the other one still is not", both?.unnamed === true && both.named.length === 1 && both.named[0]!.label === `${w.run} Second` && both.named[0]!.time === formatTimeRange("18:30", "20:00", "en"), JSON.stringify(both));
    // A lesson they give in a colleague's place is theirs; the rest of that class is not.
    await prisma.session.updateMany({ where: { classGroupId: foreign.id }, data: { teacherId: s.teacher.id } });
    const cover = (await add(hana, places[0])).gradeWarning?.clashes;
    check("a lesson they are giving for a colleague is their own", cover?.unnamed === false && cover.named.length === 2, JSON.stringify(cover));
    const rows = () => Promise.all([prisma.enrollment.count({ where: { classGroupId: s.mine.id } }), prisma.sessionBooking.count({ where: { centerId: s.at.id } })]);
    check("asking wrote nothing", sameJson(await rows(), [0, 0]));
    check("Continue adds them to the session, and to the class", answerOf(await add(hana, places[1], { gradeDecision: "continue" })) === "added" && answerOf(await add(hana, places[0], { gradeDecision: "continue" })) === "added" && sameJson(await rows(), [1, 1]));
    const free = await s.student("Free");
    check("a student with nothing at that time is added with no question", answerOf(await add(free, places[0])) === "added");
  });
  await closeRealActions();
}

/** `check:isolation` — another branch and a private class are never read, so nothing can hint at one. */
export async function clashIsolationCases(prisma: PrismaClient, check: Check): Promise<void> {
  console.log("\nFIX1: what a student has at another branch, or with a private teacher, is never said\n");
  const teacherActions = await realActions<{ addOwnStudentAction: PostAction }>(TEACHER_ACTIONS);
  const classes = await realActions<{ enrollStudentAction: PostAction }>("app/[locale]/(center)/classes/actions.ts");
  await withFamilyWorld(prisma, "clash-iso", async (w) => {
    const [here, there] = [await schoolAt(prisma, w, "here"), await schoolAt(prisma, w, "there")];
    const sister = await w.place("sister", { organizationId: (await prisma.center.findUniqueOrThrow({ where: { id: here.at.id } })).organizationId });
    const workspace = await w.place("private", { workspace: true });
    const target = await here.session(here.mine.id, here.teacher.id, 5);
    const zara = await here.student("Zara");
    // The same person, busy at exactly that time everywhere but here: enrolled, booked and checked in.
    for (const at of [there.at, sister, workspace]) {
      const record = await w.studentAt(at, { userId: zara.userId, first: "Zara" });
      const base = { startDate: day(-10), endDate: day(60), teacherId: here.teacher.id, price: 0, centerShareType: "PERCENTAGE" as const, centerShareValue: 0 };
      const klass = await prisma.classGroup.create({ data: scopedData(at.id, base) });
      const times = { teacherId: here.teacher.id, date: target.date, startTime: "16:00", endTime: "18:00", timezone: TZ, priceSnapshot: 0 };
      const lesson = await prisma.session.create({ data: scopedData(at.id, { ...times, classGroupId: klass.id }) });
      const single = await prisma.session.create({ data: scopedData(at.id, { ...times, classGroupId: null, title: "Private word" }) });
      await prisma.enrollment.create({ data: scopedData(at.id, { classGroupId: klass.id, studentProfileId: record.id, status: "ACTIVE" as const }) });
      await prisma.sessionBooking.create({ data: scopedData(at.id, { sessionId: single.id, studentId: zara.userId, status: "CONFIRMED" as const }) });
      await prisma.sessionAttendee.create({ data: scopedData(at.id, { sessionId: lesson.id, studentProfileId: record.id, attendanceStatus: "PRESENT" as const, isDropIn: false, recordedBy: here.teacher.id }) });
    }
    const ask = (centerId: string, place: AddPlace, reader: "branch" | { teacherUserId: string } = "branch") => addClashes(prisma, { centerId, studentProfileId: zara.id, place, reader, timeZone: TZ, locale: "en" });
    const places = [{ kind: "class", id: here.mine.id }, { kind: "session", id: target.id }] as const;
    const answers = await Promise.all(places.flatMap((place) => [ask(here.at.id, place), ask(here.at.id, place, { teacherUserId: here.teacher.id })]));
    check("busy at another center, another branch of this one and a private class: no question here, to staff or to a teacher who teaches them there", answers.every((answer) => answer === null), JSON.stringify(answers));
    check("another branch's class, session or student is nobody's question", (await ask(there.at.id, places[0])) === null && (await ask(there.at.id, places[1])) === null);

    signIn(here.teacher.id, here.at.id);
    const added = await teacherActions.addOwnStudentAction({}, form({ locale: "en", centerId: here.at.id, placeKind: "session", placeId: target.id, query: zara.studentCode, studentProfileId: zara.id }));
    signIn(here.owner.id, here.at.id);
    const enrolled = await classes.enrollStudentAction({}, form({ locale: "en", classGroupId: here.mine.id, studentProfileId: zara.id, source: "class" }));
    check("…both add them at once, and the answer says nothing", sameJson(added, { status: "added" }) && sameJson(enrolled, { status: "created" }), JSON.stringify([added, enrolled]));
    const reads = code("lib/db/add-clashes.ts").match(/db\.\w+\.find\w+\(\{[\s\S]*?where: (\w+)\(/g) ?? [];
    check("every read of the rule carries the branch", reads.length === 4 && reads.every((read) => /where: scopedWhere\($/.test(read)), String(reads.length));
  });
  await closeRealActions();
}
