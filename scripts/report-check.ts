/**
 * Report check — ADD4 (D-ADD4): the report for the parent, as a picture or on paper.
 *
 * Run with:  npm run check:report
 *
 * It is the one place where branch staff meet a child's score, so the promise
 * it guards is exact: **a score is on the report only when the student, and so
 * the parent, sees it in the app at that moment**. This gate builds students
 * with every kind of attendance, homework and exam, before and after closing and
 * under every setting; reads the report; and opens the real pages as everybody
 * who may and everybody who may not, looking through all that is sent to the
 * browser for money, a name, a note, a phone, a question or an answer.
 *
 * Writes only its own branches and people (`go3b-report-check-*`) and removes them.
 */
import { randomUUID } from "node:crypto";
import { join } from "node:path";

import type { AttendanceStatus, NotebookMark, Prisma, Role } from "@prisma/client";
import { createTranslator } from "use-intl/core";

import { PRESET_PERMISSIONS } from "../lib/assistant-catalog.ts";
import type { Permission } from "../lib/auth/permissions.ts";
import { listStudentAssessments, resolveChildAssessmentStudent } from "../lib/db/assessment-attempts.ts";
import { contactCard } from "../lib/db/student-contact.ts";
import { classReports, recordReport, reportPlace, studentReport, type ReportScope } from "../lib/db/parent-report.ts";
import { FORMATS } from "../lib/i18n/formats.ts";
import {
  REPORT_CLASS_MAX, REPORT_LOCALES, REPORT_MAX_DAYS, reportFileName, reportPeriod, reportView,
  type ReportData, type ReportLocale, type ReportOutcome, type ReportView, type ReportWords,
} from "../lib/parent-report.ts";
import { addDays, dateKey, dayMarker, zonedClock, zonedDateTimeToUtc } from "../lib/scheduling.ts";
import { REPORT_COMMENT_MAX, reportQuerySchema } from "../lib/validation/parent-report.ts";
import type { ContactCardInput } from "../lib/validation/student-contact.ts";
import { schoolAt } from "./lib/bug5-cases.ts";
import { classAt, privateTeacher } from "./lib/bug8-cases.ts";
import { gatePrisma } from "./lib/gate-db.ts";
import { scopedData } from "../lib/db/tenant-scope.ts";
import { withFamilyWorld, type FamilyWorld } from "./lib/go3b-world.ts";
import { pageOutputs, type PageRequest } from "./lib/page-output.ts";
import { closeRealActions, realActions, signIn } from "./lib/real-actions.ts";
import { sameJson } from "./lib/same-json.ts";
import { readSource } from "./lib/source.ts";

const prisma = await gatePrisma();

const STEM = "report-check";
const TZ = "Africa/Cairo";
const HOUR = 3_600_000;
const ROOT = join(import.meta.dirname, "..");
const read = (path: string) => readSource(join(ROOT, path));
/** The code alone: a rule named in a comment proves nothing. */
const code = (path: string) => read(path).replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
const json = (value: unknown) => JSON.stringify(value);

const TODAY = dayMarker(zonedClock(new Date(), TZ).dayKey);
const day = (offset: number) => addDays(TODAY, offset);
/** A moment, `offset` days from today, on Cairo's clock. */
const at = (offset: number, hour = 12) => zonedDateTimeToUtc(dateKey(day(offset)), hour * 60, TZ);
const NOW = new Date();
const utc = (key: string) => new Date(`${key}T00:00:00.000Z`);

let failures = 0;
function check(name: string, passed: boolean, detail = "") {
  if (passed) return void console.log(`  PASS  ${name}`);
  failures += 1;
  console.error(`  FAIL  ${name}${detail ? ` — ${detail}` : ""}`);
}

/** The app's own words, both languages. */
const missing: string[] = [];
const wordsOf = (namespace: string) => Object.fromEntries(
  REPORT_LOCALES.map((locale) => {
    const messages = JSON.parse(read(`messages/${locale}.json`)) as Record<string, unknown>;
    const t = createTranslator({
      locale, messages: messages as never, namespace: namespace as never, formats: FORMATS, timeZone: "UTC",
      onError: (error) => void missing.push(`${locale} ${error.message}`),
    }) as unknown as ReportWords;
    return [locale, (key: string, values?: Record<string, string | number>) => t(key, values)];
  }),
) as Record<ReportLocale, ReportWords>;
const [WORDS, CONTACT_WORDS] = [wordsOf("StudentReportSheet"), wordsOf("ContactMessages")];
const SENDER = { name: "Nour Center", themeColor: "#2563eb", logo: null };
const viewOf = (data: ReportData, lang: ReportLocale, period = { from: day(-30), to: day(0) }) => reportView(data, { period, sender: SENDER, lang, words: WORDS[lang], credit: "KayEdu" });
/** Without the marks that keep "17 / 20" in order. */
const plain = (text: string) => [...text].filter((char) => char.charCodeAt(0) !== 0x2066 && char.charCodeAt(0) !== 0x2069).join("");
const texts = (value: unknown): string[] => (typeof value === "string" ? [value] : value && typeof value === "object" ? Object.values(value).flatMap(texts) : []);

const MONEY = /EGP|£|ج\.م|جنيه|price|amount|piastre|centerShare|سعر|مبلغ/i;

// ── 1. The days ─────────────────────────────────────────────────────────────

function days() {
  console.log("Which days");
  const today = utc("2026-12-30");
  const ask = (query: Record<string, string>, floor: string | null = null) => {
    const { from, to, cut, readable } = reportPeriod(reportQuerySchema.parse(query), today, floor ? utc(floor) : null);
    return `${dateKey(from)}..${dateKey(to)}${cut ? ` ${cut}` : ""}${readable ? "" : " unreadable"}`;
  };
  check("this month, to today", ask({}) === "2026-12-01..2026-12-30");
  check("last month, whole; from January it is December, from March a short February", ask({ range: "lastMonth" }) === "2026-11-01..2026-11-30" && dateKey(reportPeriod(reportQuerySchema.parse({ range: "lastMonth" }), utc("2027-01-05"), null).from) === "2026-12-01" && dateKey(reportPeriod(reportQuerySchema.parse({ range: "lastMonth" }), utc("2027-03-31"), null).to) === "2027-02-28");
  check("two dates, in either order; one date; never past today", ask({ range: "range", from: "2026-10-20", to: "2026-10-05" }) === "2026-10-05..2026-10-20" && ask({ range: "date", date: "2026-10-05" }) === "2026-10-05..2026-10-05" && ask({ range: "range", from: "2026-12-20", to: "2027-02-01" }) === "2026-12-20..2026-12-30" && ask({ range: "date", date: "2027-05-05" }) === "2026-12-30..2026-12-30");
  check("never before the data window, and the report says the days it really covers", ask({ range: "range", from: "2026-08-01", to: "2026-12-10" }, "2026-11-30") === "2026-11-30..2026-12-10 window" && ask({ range: "lastMonth" }, "2026-12-01").endsWith("unreadable"));
  check("a year at most", ask({ range: "range", from: "2020-01-01", to: "2026-12-30" }) === `${dateKey(addDays(today, 1 - REPORT_MAX_DAYS))}..2026-12-30 long` && ask({ range: "range", from: "2020-01-01", to: "2026-12-30" }, "2026-12-01") === "2026-12-01..2026-12-30 window");
  check("nonsense in the address is this month", ["2026-02-31", "yesterday", "2026-1-1", ""].every((date) => reportQuerySchema.parse({ range: "date", date }).date === null) && ask({ range: "always", from: "x" }) === "2026-12-01..2026-12-30" && sameJson(reportQuerySchema.parse({ range: ["month", "date"], lang: "fr", part: "-4", child: ["a", "b"] }), reportQuerySchema.parse({})));
  check("the file on the device has the code and the days, no name", reportFileName("20000012", { from: utc("2026-12-01"), to: utc("2026-12-30") }) === "report-20000012-2026-12-01-2026-12-30" && reportFileName("../a b", { from: today, to: today }).startsWith("report-ab-"));
}

// ── 2. The words ────────────────────────────────────────────────────────────

const subject = (nameEn: string, nameAr: string) => ({ subject: { nameEn, nameAr }, educationSystem: null });
const SCORE = { score: 17, maxScore: 20, percentage: 85 };

function sheet() {
  console.log("\nWhat it says, both languages");
  const outcomes: ReportOutcome[] = [{ kind: "score", ...SCORE, mode: "PERCENT" }, { kind: "score", ...SCORE, mode: "POINTS" }, { kind: "notShown" }, { kind: "missed" }, { kind: "open" }];
  const data: ReportData = {
    person: { firstName: "Sara", lastName: "Adel", firstNameAr: "سارة", lastNameAr: "عادل" },
    studentCode: "20000012",
    attendance: [
      { label: subject("Physics", "الفيزياء"), present: 6, late: 1, absent: 1 },
      { label: null, present: 1, late: 0, absent: 0 },
      { label: subject("Physics", "الفيزياء"), present: 2, late: 0, absent: 0 },
      { label: subject("English", "الإنجليزية"), present: 3, late: 0, absent: 0 },
    ],
    notebook: { done: 7, partly: 1, notDone: 0, checked: 8 },
    results: (["EXAM", "HOMEWORK"] as const).flatMap((type) => outcomes.map((outcome, index) => ({ type, title: `T${index}`, about: { classGroup: subject("Physics", "الفيزياء") }, day: utc("2026-12-12"), outcome }))),
  };
  const nothing: ReportData = { ...data, attendance: [], notebook: null, results: [] };
  const [en, ar] = [viewOf(data, "en"), viewOf(data, "ar")];
  const all = REPORT_LOCALES.flatMap((lang) => [viewOf(data, lang), viewOf(nothing, lang), viewOf({ ...nothing, results: null }, lang), ...[1, 2, 3, 11, 100].map((present) => viewOf({ ...nothing, attendance: [{ label: null, present, late: 0, absent: 0 }] }, lang))]);
  const bad = all.flatMap(texts).filter((text) => /[{}]|undefined|null|NaN|StudentReportSheet/.test(text));
  check(`${all.length} reports, nothing left unfilled, no word missing`, bad.length === 0 && missing.length === 0, [...bad, ...missing].slice(0, 3).join(" | "));
  const own = (view: ReportView) => texts({ ...view, sender: "", credit: "", lang: "", dir: "", code: "" }).filter((text) => !/^T\d$|^(good|warn|bad|info|plain|muted)$/.test(text));
  check("Arabic is all Arabic, English all English", all.every((view) => own(view).every((text) => (view.lang === "ar" ? !/[A-Za-z]/.test(text) : !/[؀-ۿ]/.test(text)))), all.filter((view) => view.lang === "ar").flatMap(own).find((text) => /[A-Za-z]/.test(text)));
  check("the name in the report's own language", en.student === "Sara Adel" && ar.student === "سارة عادل" && en.dir === "ltr" && ar.dir === "rtl");
  check("two classes of one name are one line, one-time sessions come last, and the total is their sum", sameJson(en.attendance.rows.map((row) => `${row.name} ${row.present}/${row.late}/${row.absent}`), ["Physics 8/1/1", "English 3/0/0", "One-time sessions 1/0/0"]) && sameJson(en.attendance.total, { name: "Total", present: "12", late: "1", absent: "1" }) && en.attendance.headline === "Came to 13 of 14 sessions", json(en.attendance));
  check("Arabic counts as Arabic does", sameJson([1, 2, 3, 11].map((present) => viewOf({ ...nothing, attendance: [{ label: null, present, late: 0, absent: 0 }] }, "ar").attendance.headline), ["حضور ١ من حصة واحدة", "حضور ٢ من حصتين", "حضور ٣ من ٣ حصص", "حضور ١١ من ١١ حصة"]));
  const said = (view: ReportView, section: number) => view.results[section]!.rows.map((row) => plain(`${row.result}${row.more ? ` (${row.more})` : ""}`));
  check("a score as the teacher chose to show it, and the words for the rest", sameJson(said(en, 0), ["85% (17 / 20)", "17 / 20 (85%)", "Not shown yet", "Not taken", "Still open"]) && said(en, 1)[3] === "Not handed in" && said(ar, 0)[0] === "٨٥٪ (١٧ / ٢٠)", json(said(en, 0)));
  check("a score has no colour: nobody is judged by it", en.results.every((section) => section.rows.slice(0, 2).every((row) => row.tone === "plain")));
  const empty = viewOf(nothing, "en");
  check("a student with nothing: three plain lines, no empty table", empty.attendance.rows.length + empty.notebook.tiles.length === 0 && empty.attendance.headline === null && sameJson([empty.attendance.empty, empty.notebook.empty, empty.results.map((section) => section.empty)], ["No sessions in these dates.", "No homework was checked in these dates.", ["No online exams or homework in these dates."]]));
  check("a record that is not active says nothing about online exams", viewOf({ ...nothing, results: null }, "en").results.length === 0);
  check("no money, no rank, no average, no teacher", !all.flatMap(texts).some((text) => MONEY.test(text) || /rank|average|teacher|متوسط|ترتيب|مدرّس/i.test(text)));
}

// ── The world ───────────────────────────────────────────────────────────────

const RIGHTS = ["student.manage", "class.manage", "session.view", "student.followUp"] as const satisfies readonly Permission[];
type Record_ = { id: string; userId: string; centerId: string };
type Paper = {
  type?: "EXAM" | "HOMEWORK";
  /** Hours from now. */
  opens?: number;
  closes?: number;
  showScore?: boolean;
  mode?: "PERCENT" | "POINTS";
  status?: "PUBLISHED" | "DRAFT";
};

/** What can be done at any place, a branch or a private class. */
function placeTools(centerId: string, teacherId: string) {
  const membership = prisma.membership.findFirstOrThrow({ where: { centerId, userId: teacherId }, select: { id: true } });
  const held = (classGroupId: string | null, offset: number, more: Partial<Prisma.SessionUncheckedCreateInput> = {}) =>
    prisma.session.create({
      data: scopedData(centerId, { classGroupId, teacherId, date: day(offset), startTime: "16:00", endTime: "18:00", timezone: TZ, priceSnapshot: 10_000, status: "COMPLETED" as const, closedAt: at(offset, 20), ...more }),
    });
  const attend = (session: { id: string }, record: { id: string }, attendanceStatus: AttendanceStatus, isDropIn = false) =>
    prisma.sessionAttendee.create({ data: scopedData(centerId, { sessionId: session.id, studentProfileId: record.id, attendanceStatus, isDropIn, recordedBy: teacherId }) });
  const homework = (session: { id: string }, text = "Pages 1 to 3") => prisma.notebookHomework.create({ data: scopedData(centerId, { sessionId: session.id, text, givenBy: teacherId }) });
  const tick = (given: { id: string }, record: { id: string }, status: NotebookMark) =>
    prisma.notebookHomeworkMark.create({ data: scopedData(centerId, { homeworkId: given.id, studentProfileId: record.id, status, markedBy: teacherId }) });
  // A class holds one session at a time, and a homework is given in one of its own.
  let slot = 0;
  const free = () => {
    slot += 1;
    return { startTime: `0${slot}:00`, endTime: `0${slot}:30` };
  };
  const paper = async (classGroupId: string, title: string, { type = "EXAM", opens = -48, closes = -24, showScore = true, mode = "PERCENT", status = "PUBLISHED" }: Paper = {}) => {
    const when = (hours: number) => new Date(NOW.getTime() + hours * HOUR);
    const teacherMembershipId = (await membership).id;
    const from = type === "HOMEWORK" ? await held(classGroupId, -3, free()) : null;
    return prisma.assessment.create({
      data: scopedData(centerId, {
        classGroupId, teacherMembershipId, type, status, title, showScore, scoreMode: mode, showCorrectAnswers: true, createdByUserId: teacherId, updatedByUserId: teacherId, publishedAt: when(opens),
        ...(type === "EXAM" ? { windowStart: when(opens), windowEnd: when(closes) } : { deadline: when(closes), sessionId: from!.id }),
        questions: { create: [scopedData(centerId, { position: 0, text: "Secretquestion", points: 20, options: { create: [scopedData(centerId, { position: 0, text: "Secretanswer", isCorrect: true })] } })] },
      }),
      include: { questions: true },
    });
  };
  type Made = Awaited<ReturnType<typeof paper>>;
  const hand = (exam: Made, record: { id: string }, more: Partial<Prisma.AssessmentAttemptUncheckedCreateInput> = {}) => {
    const started = new Date(NOW.getTime() - 30 * HOUR);
    return prisma.assessmentAttempt.create({
      data: scopedData(centerId, {
        assessmentId: exam.id, studentProfileId: record.id, startedAt: started, lastSeenAt: started, submittedAt: new Date(started.getTime() + HOUR), finalisedBy: "STUDENT" as const, score: 17, maxScore: 20,
        ...more,
        answers: { create: [scopedData(centerId, { questionId: exam.questions[0]!.id, text: "Secretessay", feedback: "Secretfeedback" })] },
      }),
    });
  };
  const scope = (more: Partial<ReportScope> = {}): ReportScope => ({ centerId, from: day(-30), to: day(0), zone: TZ, now: NOW, ...more });
  const report = (record: { id: string }, more: Partial<ReportScope> = {}) => studentReport(prisma, scope(more), record.id);
  return { held, attend, homework, tick, paper, hand, scope, report };
}

async function branch(w: FamilyWorld, tag: string) {
  const s = await schoolAt(prisma, w, tag);
  await prisma.permissionGrant.createMany({
    data: (["OWNER", "MANAGER", "RECEPTIONIST"] as const).flatMap((role) => RIGHTS.map((action) => scopedData(s.at.id, { role, action, allowed: true }))),
    skipDuplicates: true,
  });
  const hire = async (role: Role, name: string) => {
    const user = await w.person(`${tag}-${name}`);
    await prisma.membership.create({ data: scopedData(s.at.id, { userId: user.id, role, joinedAt: new Date(), firstName: "Desk", lastName: name }) });
    return user;
  };
  const allow = (role: Role, action: Permission, allowed: boolean) =>
    prisma.permissionGrant.upsert({ where: { centerId_role_action: { centerId: s.at.id, role, action } }, update: { allowed }, create: scopedData(s.at.id, { role, action, allowed }) });
  const enrolled = async (name: string, since = day(-60), classGroupId = s.mine.id, more: Parameters<typeof s.student>[1] = {}): Promise<Record_> => {
    const record = await s.student(name, more);
    await s.enrol(record, classGroupId, since);
    return { ...record, centerId: s.at.id };
  };
  return { ...s, hire, allow, enrolled, ...placeTools(s.at.id, s.teacher.id) };
}

const line = (data: ReportData | null) =>
  (data?.attendance ?? []).map((row) => `${row.label?.subject?.nameEn?.split(" ").at(-1) ?? "one-time"} ${row.present}/${row.late}/${row.absent}`).sort().join(", ");
const resultsOf = (data: ReportData | null) => Object.fromEntries((data?.results ?? []).map((row) => [row.title, row.outcome.kind === "score" ? `${row.outcome.score}/${row.outcome.maxScore} ${row.outcome.mode}` : row.outcome.kind]));

// ── 3. Attendance and notebook homework ─────────────────────────────────────

async function came(w: FamilyWorld) {
  console.log("\nAttendance");
  const [s, far] = [await branch(w, "came"), await branch(w, "camefar")];
  const rename = (id: string, nameEn: string) => prisma.catalogSubject.update({ where: { id }, data: { nameEn: `${w.run} ${nameEn}` } });
  await rename(s.mine.subjectId!, "Physics");
  const music = await prisma.catalogSubject.create({ data: { nameEn: `${w.run} Music`, nameAr: `${w.run} موسيقى` } });
  const ended = await s.klass(s.colleague.id, { subjectId: music.id, endDate: day(-5) });
  const sara = await s.enrolled("Sara");
  await s.enrol(sara, ended.id, day(-60));
  for (const [offset, status] of [[-28, "PRESENT"], [-21, "LATE"], [-14, "ABSENT"], [-7, "PRESENT"]] as const) await s.attend(await s.held(s.mine.id, offset), sara, status);
  for (const [offset, status] of [[-20, "PRESENT"], [-13, "ABSENT"]] as const) await s.attend(await s.held(ended.id, offset), sara, status);
  await s.attend(await s.held(null, -6, { title: "Revision day" }), sara, "PRESENT");
  check("two classes, one of them over: both are there; one-time sessions apart", line(await s.report(sara)) === "Music 1/0/1, Physics 2/1/1, one-time 1/0/0", line(await s.report(sara)));
  await prisma.enrollment.updateMany({ where: { classGroupId: ended.id }, data: { status: "REMOVED" } });
  await prisma.classGroup.update({ where: { id: ended.id }, data: { active: false } });
  check("…and still there when the class is switched off and they left it", line(await s.report(sara)).startsWith("Music 1/0/1"));

  await s.attend(await s.held(s.mine.id, -12, { status: "CANCELLED", closedAt: null }), sara, "PRESENT");
  const next = await s.held(s.mine.id, -4);
  await s.attend(await s.held(s.mine.id, -5, { rescheduledToId: next.id }), sara, "PRESENT");
  await s.attend(await s.held(s.mine.id, -9), sara, "ABSENT", true);
  await s.attend(await s.held(s.mine.id, 0, { status: "SCHEDULED", closedAt: null }), sara, "ABSENT");
  check("cancelled, moved, a visit that did not happen, and today's session still open: none of them counts", line(await s.report(sara)) === "Music 1/0/1, Physics 2/1/1, one-time 1/0/0", line(await s.report(sara)));
  check("only the days asked for, both ends included", line(await s.report(sara, { from: day(-21), to: day(-14) })) === "Music 1/0/0, Physics 0/1/1" && line(await s.report(sara, { from: day(-3), to: day(-1) })) === "");

  const omar = await s.enrolled("Omar", day(-10));
  await s.attend(await s.held(s.mine.id, -8), omar, "PRESENT");
  await s.homework(await s.held(s.mine.id, -11));
  const early = await s.paper(s.mine.id, "Before Omar", { opens: -20 * 24, closes: -19 * 24 });
  check("who joined in the middle: from the day they joined, and no exam from before is \"not taken\"", line(await s.report(omar)) === "Physics 1/0/0" && !(early.title in resultsOf(await s.report(omar))) && resultsOf(await s.report(sara))["Before Omar"] === "missed");

  const twin = await w.studentAt(far.at, { userId: sara.userId, first: "Sara" });
  await far.enrol(twin, far.mine.id, day(-60));
  await far.attend(await far.held(far.mine.id, -7), twin, "ABSENT");
  check("the same person at another branch: another report, and neither has a word of the other", line(await far.report(twin)).endsWith("0/0/1") && !line(await s.report(sara)).includes("camefar") && line(await s.report(sara)).split(",").length === 3);
  check("another branch's student is not found, by this branch or by its class", (await s.report(twin)) === null && (await classReports(prisma, s.scope(), far.mine.id, "en", 1)) === null);

  console.log("\nNotebook homework");
  const nora = await s.enrolled("Nora");
  const [a, b, c, d, ahead] = [await s.held(s.theirs.id, -40), await s.held(s.theirs.id, -25), await s.held(s.theirs.id, -10), await s.held(s.theirs.id, -2), await s.held(s.theirs.id, 5, { status: "SCHEDULED", closedAt: null })];
  await s.enrol(nora, s.theirs.id, day(-60));
  void ahead;
  await s.tick(await s.homework(a), nora, "DONE"); // checked at b
  await s.tick(await s.homework(b), nora, "PARTLY"); // checked at c
  const third = await s.homework(c); // checked at d
  await s.homework(d, "Not checked yet");
  const books = async (more: Partial<ReportScope> = {}) => json((await s.report(nora, more))?.notebook ?? null);
  check("counted on the day it was checked: homework of the month before, checked in this one, is here", (await books()) === json({ done: 1, partly: 1, notDone: 0, checked: 2 }), await books());
  check("…and not in the month before", (await books({ from: day(-60), to: day(-30) })) === "null");
  check("not checked is never \"not done\"", !(await books()).includes('"notDone":1'));
  await s.tick(third, nora, "NOT_DONE");
  check("ticked not done: it is", (await books()) === json({ done: 1, partly: 1, notDone: 1, checked: 3 }));
  const early2 = await s.held(s.theirs.id, -1);
  await s.tick(await s.homework(early2), nora, "DONE");
  check("a tick whose next session was moved ahead counts on the day it was given, once", (await books({ from: day(-1), to: day(0) })) === json({ done: 1, partly: 0, notDone: 0, checked: 1 }) && (await books({ from: day(-1), to: day(0), now: at(6) })) !== json({ done: 2, partly: 0, notDone: 0, checked: 2 }), await books({ from: day(-1), to: day(0) }));
  check("Sara, who has none checked: none, not zero", (await s.report(sara))?.notebook === null);
}

// ── 4. Scores: exactly what the parent sees ─────────────────────────────────

async function scores(w: FamilyWorld) {
  console.log("\nScores: only what the parent could see in the app");
  const s = await branch(w, "scores");
  const sara = await s.enrolled("Sara");
  const expected: Record<string, string> = {};
  const add = async (title: string, paper: Paper, attempt: Parameters<typeof s.hand>[2] | null, want: string | null) => {
    const made = await s.paper(s.mine.id, title, paper);
    if (attempt) await s.hand(made, sara, attempt);
    if (want) expected[title] = want;
    return made;
  };
  const open = { closes: 24 };
  const waiting = { gradingStatus: "PENDING" as const, score: null, autoScore: 5 };
  const marked = { gradingStatus: "GRADED" as const, autoScore: 5, gradedBy: s.teacher.id, gradedAt: NOW };
  await add("Shown, closed", {}, {}, "17/20 PERCENT");
  await add("Shown, open", open, {}, "17/20 PERCENT");
  await add("Shown as points", { mode: "POINTS" }, {}, "17/20 POINTS");
  await add("Hidden, closed", { showScore: false }, {}, "notShown");
  await add("Hidden, open", { ...open, showScore: false }, {}, "notShown");
  await add("Essay waiting, closed", {}, waiting, "notShown");
  await add("Essay waiting, open", open, waiting, "notShown");
  await add("Essay marked, closed", {}, marked, "17/20 PERCENT");
  const essay = await add("Essay marked, open", open, marked, "notShown");
  await add("Essay marked, hidden", { showScore: false }, marked, "notShown");
  await add("Not taken", {}, null, "missed");
  await add("Open, not started", open, null, "open");
  await add("In progress", { ...open, opens: -31 }, { submittedAt: null, finalisedBy: null, score: null, maxScore: null }, "open");
  await add("Coming", { opens: 0.01, closes: 24 }, null, null);
  await add("Draft", { status: "DRAFT" }, null, null);
  await add("Homework shown", { type: "HOMEWORK", closes: -20 }, {}, "17/20 PERCENT");
  await add("Homework hidden", { type: "HOMEWORK", closes: -20, showScore: false }, {}, "notShown");
  await add("Homework missed", { type: "HOMEWORK", closes: -20 }, null, "missed");
  await add("Homework ahead", { type: "HOMEWORK", closes: 72 }, null, null);
  const got = resultsOf(await s.report(sara));
  const wrong = [...new Set([...Object.keys(expected), ...Object.keys(got)])].filter((title) => got[title] !== expected[title]);
  check(`${Object.keys(expected).length} exams and homework, each setting, before and after closing`, wrong.length === 0, wrong.map((title) => `${title}: ${got[title]} (wanted ${expected[title]})`).join("; "));

  // The parent's own list, read the way their pages read it, is the measure.
  const same = async () => {
    const student = await resolveChildAssessmentStudent(prisma, s.at.id, sara.id, null);
    const portal = new Map((await listStudentAssessments(prisma, student!, new Date())).map((item) => [item.title, item.score]));
    const report = (await s.report(sara, { now: new Date() }))!.results!;
    return report.every((row) => (row.outcome.kind === "score") === (portal.get(row.title) !== null)) && report.filter((row) => row.outcome.kind === "score").length;
  };
  const before = await same();
  check("a score is on the report exactly when it is in the parent's portal", before === 5, String(before));
  await prisma.assessment.update({ where: { id: essay.id }, data: { windowEnd: new Date(NOW.getTime() - 1000) } });
  check("…and when the exam closes, both show it", (await same()) === 6 && resultsOf(await s.report(sara))["Essay marked, open"] === "17/20 PERCENT");
  await prisma.assessment.updateMany({ where: { centerId: s.at.id }, data: { showScore: false } });
  check("…and when the teacher hides them all, neither does", (await same()) === 0 && !Object.values(resultsOf(await s.report(sara))).some((value) => value.includes("/")));
  await prisma.assessment.updateMany({ where: { centerId: s.at.id }, data: { showScore: true } });
  check("exams by the day they opened, homework by its last day", !("Shown, closed" in resultsOf(await s.report(sara, { from: day(-1), to: day(0) }))) && sameJson(Object.keys(resultsOf(await s.report(sara, { from: dayMarker(zonedClock(new Date(NOW.getTime() - 20 * HOUR), TZ).dayKey), to: dayMarker(zonedClock(new Date(NOW.getTime() - 20 * HOUR), TZ).dayKey) }))).filter((title) => title.startsWith("Homework")).sort(), ["Homework hidden", "Homework missed", "Homework shown"]));
  check("the data that leaves the reader has no question, answer, text or feedback", !/Secret/.test(json(await s.report(sara))));

  await prisma.studentProfile.update({ where: { id: sara.id }, data: { active: false } });
  check("a record that is not active: nobody sees its results in the app, so none here", (await s.report(sara))?.results === null);
  await prisma.studentProfile.update({ where: { id: sara.id }, data: { active: true } });
  await prisma.classGroup.update({ where: { id: s.mine.id }, data: { active: false } });
  check("a class that was switched off hides them here as it does in the app", (await s.report(sara))?.results?.length === 0);
}

// ── 5. A whole class ────────────────────────────────────────────────────────

async function wholeClass(w: FamilyWorld) {
  console.log("\nPrint all");
  const s = await branch(w, "class");
  const names = ["Yara", "Adam", "Mona"];
  const records: Record_[] = [];
  for (const name of names) records.push(await s.enrolled(name));
  const [one, two] = [await s.held(s.mine.id, -9), await s.held(s.mine.id, -2)];
  const elsewhere = await s.held(s.theirs.id, -4);
  const given = await s.homework(one);
  const exam = await s.paper(s.mine.id, "Unit 1");
  for (const [index, record] of records.entries()) {
    await s.attend(one, record, (["PRESENT", "LATE", "ABSENT"] as const)[index]!);
    await s.attend(two, record, "PRESENT");
    if (index !== 1) await s.tick(given, record, index ? "NOT_DONE" : "DONE");
    if (index) await s.hand(exam, record, { score: 10 + index });
  }
  await s.attend(elsewhere, records[0]!, "PRESENT");
  const gone = await s.enrolled("Gone");
  await prisma.enrollment.updateMany({ where: { studentProfileId: gone.id }, data: { status: "REMOVED" } });
  const found = (await classReports(prisma, s.scope(), s.mine.id, "en", 1))!;
  check("everyone in the class now, by name, a page each", sameJson(found.reports.map((row) => row.person.firstName), ["Adam", "Mona", "Yara"]) && found.total === 3 && found.parts === 1);
  const singles = await Promise.all([records[1]!, records[2]!, records[0]!].map((record) => s.report(record)));
  check("each page says exactly what the student's own report says", REPORT_LOCALES.every((lang) => json(found.reports.map((row) => viewOf(row, lang))) === json(singles.map((row) => viewOf(row!, lang)))) && line(found.reports[2]!).split(",").length === 2);

  const ids = Array.from({ length: REPORT_CLASS_MAX + 1 - 3 }, (_, index) => ({ userId: randomUUID(), id: randomUUID(), code: String(30_000_000 + index) }));
  await prisma.user.createMany({ data: ids.map((row) => ({ id: row.userId, firstName: "Kid", lastName: row.code, email: `${w.run}-${row.code}@kayedu.test` })) });
  await prisma.studentProfile.createMany({ data: ids.map((row) => scopedData(s.at.id, { id: row.id, userId: row.userId, studentCode: row.code, firstName: "Kid", lastName: row.code })) });
  await prisma.enrollment.createMany({ data: ids.map((row) => scopedData(s.at.id, { classGroupId: s.mine.id, studentProfileId: row.id, status: "ACTIVE" as const, enrolledAt: day(-20), activeSince: day(-20) })) });
  // What a question costs on this line, and a report asks up to 8 one after the other, 5 reports at once:
  // that is the line's time, next to nothing on a local database. The 8 seconds are for the work.
  const trips: number[] = [];
  for (let run = 0; run < 5; run++) {
    const asked = performance.now();
    await prisma.$queryRaw`SELECT 1`;
    trips.push(performance.now() - asked);
  }
  const lineMs = Math.round(((REPORT_CLASS_MAX * 8) / 5) * Math.min(...trips));
  const started = performance.now();
  const first = (await classReports(prisma, s.scope(), s.mine.id, "en", 1))!;
  const took = Math.round(performance.now() - started);
  const [second, past] = [(await classReports(prisma, s.scope(), s.mine.id, "en", 2))!, (await classReports(prisma, s.scope(), s.mine.id, "en", 9))!];
  check(`${REPORT_CLASS_MAX} in one print, the rest in the next; past the last is the last (${took} ms, up to ${lineMs} of them the line's)`, first.reports.length === REPORT_CLASS_MAX && first.parts === 2 && sameJson(second.reports.map((row) => row.person.firstName), ["Yara"]) && json(past) === json(second) && took < lineMs + 8_000);
}

// ── 6. Who, and what the pages send ─────────────────────────────────────────

const C = "app/[locale]/(center)";
const P = "app/[locale]/(print)";
const T = "app/[locale]/(teacher)/teacher";
const STUDENT = `${P}/students/[id]/report/page.tsx`;
const CLASS = `${P}/classes/[id]/report/page.tsx`;
const PRIVATE = `${P}/teacher/workspaces/[id]/students/[studentId]/report/page.tsx`;
const PRIVATE_CLASS = `${P}/teacher/workspaces/[id]/classes/[classId]/report/page.tsx`;
const PARENT = `${P}/parent/performance/report/page.tsx`;
const PERFORMANCE = "app/[locale]/(parent)/parent/performance/page.tsx";
type Out = ReturnType<typeof pageOutputs>[number];
type ContactAnswer = { card?: { messages: { topic: string }[] }; error?: string };

/** FIX2 (D-FIX2-9): a branch whose staff see one day still gives the parent the whole last month. The real pages. */
async function wholeMonth(w: FamilyWorld) {
  console.log("\nThe whole last month, whatever the branch's window");
  const thisMonth = new Date(Date.UTC(TODAY.getUTCFullYear(), TODAY.getUTCMonth(), 1));
  const firstOfLast = new Date(Date.UTC(TODAY.getUTCFullYear(), TODAY.getUTCMonth() - 1, 1));
  const offset = (date: Date) => Math.round((date.getTime() - TODAY.getTime()) / 86_400_000);
  const first = offset(firstOfLast);
  const make = async (tag: string, days: number) => {
    const s = await branch(w, tag);
    await prisma.centerSettings.update({ where: { centerId: s.at.id }, data: { centerDataVisibilityDays: days } });
    const kid = await s.enrolled("Mona", day(first - 20));
    await s.attend(await s.held(s.mine.id, first), kid, "LATE");
    await s.attend(await s.held(s.mine.id, first - 1), kid, "ABSENT");
    await s.held(null, first, { title: "Firstofmonth", startTime: "09:00", endTime: "10:00" }).then((session) => s.attend(session, kid, "PRESENT"));
    return { s, kid, desk: await s.hire("RECEPTIONIST", "desk") };
  };
  const [narrow, wide] = [await make("narrow", 1), await make("wide", 365)];
  const last = { range: "lastMonth" };
  const older = { range: "range", from: dateKey(day(first - 5)), to: dateKey(day(first)) };
  const got = pageOutputs([
    { file: STUDENT, userId: narrow.desk.id, params: { id: narrow.kid.id }, search: last },
    { file: CLASS, userId: narrow.desk.id, params: { id: narrow.s.mine.id }, search: last },
    { file: STUDENT, userId: narrow.desk.id, params: { id: narrow.kid.id }, search: older },
    { file: STUDENT, userId: wide.desk.id, params: { id: wide.kid.id }, search: older },
    { file: `${C}/students/[id]/page.tsx`, userId: narrow.desk.id, params: { id: narrow.kid.id } },
    { file: `${C}/sessions/page.tsx`, userId: narrow.desk.id, search: older },
    { file: `${C}/sessions/page.tsx`, userId: wide.desk.id, search: older },
  ]);
  const text = got.map((row) => (row.stopped.length === 0 ? plain(row.output) : `STOPPED ${json(row.stopped)}`));
  const period = reportPeriod(reportQuerySchema.parse(last), TODAY, firstOfLast);
  const rows = line(await narrow.s.report(narrow.kid, { from: period.from, to: period.to }));
  check("the 1st of last month is in it, one student and Print all; the day before is not", dateKey(period.from) === dateKey(firstOfLast) && period.to < thisMonth && period.cut === null && / 0\/1\/0/.test(rows) && /one-time 1\/0\/0/.test(rows) && [text[0], text[1]].every((page) => page.includes("Mona") && !page.includes("older than what you can see")), rows);
  const drawn = (index: number) => /"absent":(\d+)/.exec(text[index])?.[1] ?? /absent[^0-9]{0,40}(\d)/i.exec(text[index])?.[1];
  check("…asked for more, a one-day window starts on the 1st and a year's window goes further", dateKey(reportPeriod(reportQuerySchema.parse(older), TODAY, firstOfLast).from) === dateKey(firstOfLast) && text[2] !== text[3] && text[2].includes("Mona") && text[3].includes("Mona"), json([drawn(2), drawn(3)]));
  check("nothing else reaches it: not the student's page, nor the sessions of those days, which a year's window does list", !text[4].startsWith("STOPPED") && !text[4].includes("Firstofmonth") && !text[5].startsWith("STOPPED") && !text[5].includes("Firstofmonth") && text[6].includes("Firstofmonth"), json([text[4].length, text[5].slice(0, 200), text[6].slice(0, 200)]));
}

async function pages(w: FamilyWorld) {
  console.log("\nWho may open it, and what is sent to the browser");
  const [s, far] = [await branch(w, "pages"), await branch(w, "pagesfar")];
  await prisma.membership.updateMany({ where: { centerId: s.at.id, role: "TEACHER" }, data: { firstName: "Secretteacher", firstNameAr: "Secretteacher" } });
  await prisma.user.updateMany({ where: { id: { in: [s.teacher.id, s.colleague.id] } }, data: { firstName: "Secretteacher", premiumUntil: at(60) } });
  const child = await w.person("child", { first: "Lina" });
  const lina: Record_ = await w.studentAt(s.at, { userId: child.id, first: "Lina", phone: "+201098765433", parentPhone: "+201098765431" });
  await s.enrol(lina, s.mine.id, day(-40));
  const other = await s.enrolled("Otherkid");
  const session = await s.held(s.mine.id, -7, { description: "Secretnote", studentNote: "Secretnote" });
  for (const record of [lina, other]) await s.attend(session, record, "PRESENT");
  await prisma.studentContact.create({ data: { centerId: s.at.id, studentProfileId: lina.id, result: "OTHER", note: "Secretnote", contactedBy: s.manager.id } });
  await s.tick(await s.homework(session, "Secrethomework"), lina, "DONE");
  await s.held(s.mine.id, -1);
  const [shown, hidden] = [await s.paper(s.mine.id, "Shown exam"), await s.paper(s.mine.id, "Hidden exam", { showScore: false })];
  await s.hand(shown, lina, { score: 13 });
  await s.hand(hidden, lina, { score: 7 });
  // The same child at another branch and in a private class; the parent opens this branch only.
  const twin: Record_ = await w.studentAt(far.at, { userId: child.id, first: "Lina" });
  await far.enrol(twin, far.mine.id, day(-40));
  await far.attend(await far.held(far.mine.id, -6), twin, "ABSENT");
  const p = await privateTeacher(prisma, w, "ws");
  await prisma.user.update({ where: { id: p.teacher.id }, data: { firstName: "Tarek", lastName: "Aziz", firstNameAr: "طارق", lastNameAr: "عزيز" } });
  const klass = await classAt(prisma, w, p.at, p.teacher.id, "none");
  const own = placeTools(p.at.id, p.teacher.id);
  const hana = { id: await p.add("Hana", "+201098765434", "+201098765435") };
  await prisma.enrollment.create({ data: scopedData(p.at.id, { classGroupId: klass.id, studentProfileId: hana.id, status: "ACTIVE", activeSince: day(-20) }) });
  await own.attend(await own.held(klass.id, -5), hana, "LATE");
  await own.hand(await own.paper(klass.id, "Private exam"), hana, { score: 9 });

  const parent = await w.person("mother", { intent: "PARENT" });
  await w.accept(parent, await w.codeFrom(s.at, lina, s.manager));
  const wsParent = await w.person("wsmother", { intent: "PARENT" });
  await w.letInBefore(p.at, hana, wsParent);
  const [desk, books] = [await s.hire("RECEPTIONIST", "desk"), await s.hire("ACCOUNTANT", "books")];
  const helper = await w.person("helper");
  for (const teacherUserId of [s.teacher.id, p.teacher.id]) {
    await prisma.teacherAssistant.create({
      data: { teacherUserId, assistantUserId: helper.id, preset: "FULL", grants: { create: [...new Set([...PRESET_PERMISSIONS.FULL, "students.phones" as const, "checkin.workspace" as const])].map((permission) => ({ permission })) } },
    }).catch(() => null);
  }
  const rival = await privateTeacher(prisma, w, "wsrival");
  const admin = await w.person("admin");
  await prisma.user.update({ where: { id: admin.id }, data: { isPlatformAdmin: true } });
  const support = await prisma.supportSession.create({ data: { centerId: s.at.id, adminUserId: admin.id, reason: "Gate", endsAt: new Date(Date.now() + HOUR) } });

  const range = { range: "range", from: dateKey(day(-30)), to: dateKey(day(0)) };
  const single = (key: string, userId: string, id = lina.id, search: Record<string, string> = range): PageRequest & { key: string } => ({ key, file: STUDENT, userId, params: { id }, search });
  const whole = (key: string, userId: string, id = s.mine.id): PageRequest & { key: string } => ({ key, file: CLASS, userId, params: { id }, search: range });
  const ws = (key: string, userId: string, params = { id: p.at.id, studentId: hana.id }): PageRequest & { key: string } => ({ key, file: PRIVATE, userId, params, search: range });
  const mine = (key: string, userId: string, search: Record<string, string>): PageRequest & { key: string } => ({ key, file: PARENT, userId, search: { ...range, ...search } });
  const requests: (PageRequest & { key: string })[] = [
    single("desk", desk.id), single("owner", s.owner.id), { ...single("manager", s.manager.id), locale: "ar" }, single("in arabic", desk.id, lina.id, { ...range, lang: "ar" }),
    single("no teacher", s.teacher.id), single("no accountant", books.id), single("no other branch", far.manager.id), single("no other branch's student", desk.id, twin.id), single("no made-up id", desk.id, randomUUID()),
    single("no student", child.id), single("no parent", parent.id), single("no assistant", helper.id), single("no support", admin.id),
    whole("class", s.manager.id), whole("class desk", desk.id), whole("no class teacher", s.teacher.id), whole("no class accountant", books.id), whole("no class of another branch", s.manager.id, far.mine.id), whole("no class support", admin.id), whole("no class parent", parent.id),
    ws("private", p.teacher.id), { ...ws("private class", p.teacher.id), file: PRIVATE_CLASS, params: { id: p.at.id, classId: klass.id } },
    ws("no private assistant", helper.id), ws("no private rival", rival.teacher.id), ws("no private parent", wsParent.id), ws("no private admin", admin.id), ws("no private student of a branch", p.teacher.id, { id: p.at.id, studentId: lina.id }), ws("no private through a branch", s.teacher.id, { id: s.at.id, studentId: lina.id }),
    { ...ws("no private class rival", rival.teacher.id), file: PRIVATE_CLASS, params: { id: p.at.id, classId: klass.id } },
    mine("mother", parent.id, { child: lina.id }), mine("private mother", wsParent.id, { child: hana.id }),
    mine("no child elsewhere", parent.id, { child: twin.id }), mine("no other child", parent.id, { child: other.id }), mine("no private child", parent.id, { child: hana.id }), mine("no child named", parent.id, {}), mine("no staff as parent", desk.id, { child: lina.id }), mine("no child themselves", child.id, { child: lina.id }),
    { key: "performance", file: PERFORMANCE, userId: parent.id, search: { child: lina.id } },
    { key: "student page", file: `${C}/students/[id]/page.tsx`, userId: desk.id, params: { id: lina.id } }, { key: "class page", file: `${C}/classes/[id]/page.tsx`, userId: s.manager.id, params: { id: s.mine.id } },
    { key: "support page", file: `${C}/students/[id]/page.tsx`, userId: admin.id, params: { id: lina.id } },
    { key: "private page", file: `${T}/workspaces/[id]/students/[studentId]/page.tsx`, userId: p.teacher.id, params: { id: p.at.id, studentId: hana.id } }, { key: "private class page", file: `${T}/workspaces/[id]/classes/[classId]/page.tsx`, userId: p.teacher.id, params: { id: p.at.id, classId: klass.id } },
    single("old days", desk.id, lina.id, { range: "date", date: "2020-01-01" }),
    { key: "layout parent", file: `${P}/layout.tsx`, userId: parent.id }, { key: "layout nobody", file: `${P}/layout.tsx`, userId: child.id },
  ];
  const rowsBefore = await prisma.auditLog.count({ where: { action: { in: ["student.report", "classGroup.report"] }, centerId: { in: [s.at.id, far.at.id, p.at.id] } } });
  const got = new Map(pageOutputs(requests.map(({ file, userId, locale, params, search }): PageRequest => ({ file, userId, locale, params, search }))).map((row, index) => [requests[index]!.key, row]));
  const of = (key: string): Out => got.get(key)!;
  const opened = (key: string) => of(key).stopped.length === 0;
  const has = (key: string, ...parts: string[]) => opened(key) && parts.every((part) => plain(of(key).output).includes(part));
  const why = (...keys: string[]) => json(keys.map((key) => [key, of(key).stopped, of(key).output.length]));

  check("a Receptionist, an Owner and a Manager open one student's, in the page's language or the one they pick", has("desk", "Lina", "Student report", "Shown exam", '"65%"') && has("owner", "Lina") && has("manager", "تقرير الطالب") && has("in arabic", "تقرير الطالب", "Report for the parent"), why("desk", "owner", "manager", "in arabic") + json([["desk", "Lina", "Student report", "Shown exam", '"65%"'], ["owner", "Lina"], ["manager", "تقرير الطالب"], ["in arabic", "تقرير الطالب", "Report for the parent"]].map(([key, ...parts]) => parts.map((part) => has(key!, part)))));
  check("a hidden score says \"Not shown yet\", and the number is nowhere in what is sent", has("desk", "Hidden exam", "Not shown yet") && !/"score"|35%|7 \/ 20/.test(plain(of("desk").output)));
  const refused = requests.filter((row) => row.key.startsWith("no ")).map((row) => row.key);
  const slipped = refused.filter((key) => opened(key) || /Student report|Reports for parents|Shown exam|Private exam/.test(of(key).output));
  check(`${refused.length} who may not, or ids that are not theirs: a teacher at a branch, an Accountant, an assistant, KayEdu, another branch, another parent: nothing opens`, slipped.length === 0, why(...slipped));
  check("the parent has it for the place they open, and it is the same report", has("mother", "Lina", "Shown exam", "Not shown yet") && has("private mother", "Hana", "Private exam"), why("mother", "private mother"));
  check("…without a comment, WhatsApp or anything to send with", ["mother", "private mother"].every((key) => /"comments":false,"contact":null/.test(of(key).output) && !/loadContactAction|loadWorkspaceContactAction/.test(of(key).output)));
  check("a private class's report carries its teacher's name, not the workspace's", has("private", "Tarek Aziz", '"45%"') && has("private mother", "Tarek Aziz") && !of("private").output.includes(p.at.name) && !of("private mother").output.includes(p.at.name), why("private"));

  const own_ = ["desk", "owner", "manager", "in arabic", "mother"];
  const everywhere = [...own_, "class", "class desk", "private", "private class", "private mother"];
  const dirty = everywhere.filter((key) => /Secret|studentNote|987654|"phone"|isCorrect|priceSnapshot|centerShare/.test(of(key).output) || MONEY.test(of(key).output.replace(/"[^"]*\.tsx?"/g, "")));
  check("nowhere: a teacher's name, a note, a phone, a question, an answer, a homework's text, or money", dirty.length === 0, dirty.map((key) => `${key}: ${/Secret\w+|studentNote|987654|"phone"|isCorrect|priceSnapshot|centerShare/.exec(of(key).output)?.[0] ?? MONEY.exec(of(key).output)?.[0]}`).join("; "));
  check("no other student's name on one student's report, nor anything of the other branch", own_.every((key) => !/Otherkid|pagesfar/.test(of(key).output)));
  check("Print all has each student of the class on a page of their own, with the words of their own report", has("class", "Lina", "Otherkid") && (of("class").output.match(/data-report-sheet/g) ?? []).length === 2 && has("private class", "Hana") && !of("class").output.includes("pagesfar"), why("class", "private class"));
  const view = viewOf((await s.report(lina, { now: new Date() }))!, "en");
  const lost = texts({ ...view, sender: "", credit: "", lang: "", dir: "", dates: "", comment: "", attendance: { ...view.attendance, rows: view.attendance.rows.map(({ name, present, late, absent }) => ({ name, present, late, absent })) }, notebook: view.notebook.tiles.map(({ name, value }) => ({ name, value })), results: view.results.map((section) => ({ title: section.title, rows: section.rows.map(({ title, detail, result, more }) => ({ title, detail, result, more })) })) }).filter((text) => text && !of("class").output.includes(text));
  check("the class print says exactly what the single one says, word for word", lost.length === 0, lost.slice(0, 3).join(" | "));
  check("days older than staff may read: told so, and no report", has("old days", "older than what you can see") && !of("old days").output.includes("Lina"), why("old days"));

  check("the ways in: the student's page, the class, the private student and class, and the parent's Performance", has("student page", `/students/${lina.id}/report`) && has("class page", `/classes/${s.mine.id}/report`) && has("private page", `/students/${hana.id}/report`) && has("private class page", `/classes/${klass.id}/report`) && has("performance", `/parent/performance/report?child=${lina.id}`, "Print this month"), why("student page", "class page", "private page", "private class page", "performance"));
  check("the parent's Performance offers the place they open and no other", !of("performance").output.includes(twin.id));
  check(`…and the buttons ask the database nothing: ${of("performance").queries} questions for one child at one place`, of("performance").queries <= 23, String(of("performance").queries));
  check("KayEdu in support mode sees no button", opened("support page") && !of("support page").output.includes("/report"), why("support page"));
  check("the print pages let a parent in and nobody without a reason", opened("layout parent") && of("layout nobody").stopped.some((reason) => reason.startsWith("redirect")), why("layout parent", "layout nobody"));
  console.log(`  ···   questions to the database: one student ${of("desk").queries}, the class of two ${of("class").queries}, the parent's ${of("mother").queries}`);

  console.log("\nOne audit row");
  const rows = await prisma.auditLog.findMany({ where: { action: { in: ["student.report", "classGroup.report"] }, centerId: { in: [s.at.id, far.at.id, p.at.id] } }, orderBy: { createdAt: "asc" } });
  const say = rows.map((row) => `${row.centerId === s.at.id ? "branch" : "private"} ${row.action} ${row.actorUserId === desk.id ? "desk" : row.actorUserId === s.owner.id ? "owner" : row.actorUserId === s.manager.id ? "manager" : row.actorUserId === p.teacher.id ? "teacher" : "?"}`).sort();
  check("one for each person and report, once for both languages; none for a parent, and none for whoever was refused", rowsBefore === 0 && sameJson(say, ["branch classGroup.report desk", "branch classGroup.report manager", "branch student.report desk", "branch student.report manager", "branch student.report owner", "private classGroup.report teacher", "private student.report teacher"]), json(say));
  check("ids and dates, and how many for a class", rows.every((row) => sameJson(row.after, row.action === "student.report" ? { from: range.from, to: range.to } : { from: range.from, to: range.to, students: row.centerId === s.at.id ? 2 : 1 })));
  const again = { centerId: s.at.id, actorUserId: desk.id, of: { kind: "student" as const, studentProfileId: lina.id }, from: day(-30), to: day(0) };
  const count = () => prisma.auditLog.count({ where: { centerId: s.at.id, actorUserId: desk.id, action: "student.report" } });
  await recordReport(prisma, { ...again, now: new Date() });
  const same = await count();
  await recordReport(prisma, { ...again, from: day(-29), now: new Date() });
  await recordReport(prisma, { ...again, now: new Date(Date.now() + 11 * 60_000) });
  check("the same report again within ten minutes is one row; other days, or later, another", same === 1 && (await count()) === 3);

  console.log("\nSend on WhatsApp");
  const card = async (path: string, name: string, userId: string, centerId: string, before: string[], input: ContactCardInput) => {
    const actions = await realActions<Record<string, (...args: unknown[]) => Promise<ContactAnswer>>>(path);
    signIn(userId, centerId);
    return actions[name]!(...before, input).catch((error: Error): ContactAnswer => ({ error: error.message }));
  };
  const place = { kind: "report" as const, from: "2026-12-01", to: "2026-12-30" };
  const branchCard = await card(`${C}/contact-actions.ts`, "loadContactAction", desk.id, s.at.id, [], { studentProfileId: lina.id, place });
  // The harness of the actions has no texts: the card is read once more with the app's own words.
  const written = async (centerId: string, studentProfileId: string, sender: string) =>
    (await contactCard(prisma, { centerId, floor: null, zone: TZ, now: NOW, studentProfileId, place, locale: "en", sender: { en: sender, ar: sender }, words: CONTACT_WORDS, sayParentUsesApp: false }))!.messages;
  const messages = await written(s.at.id, lina.id, "Nour Center");
  const text = messages[0]?.text;
  check("a short text with the days, first in the list, and nothing that is on the report", branchCard.card?.messages.map((row) => row.topic).join() === "report,own" && /Here is Lina's report for Dec 1 – 30, 2026\./.test(text?.parent.en ?? "") && /Here is your report/.test(text?.student.en ?? "") && !/Shown exam|65|Secret/.test(json(messages)), json(text ?? branchCard));
  const privateCard = await card(`${T}/workspaces/contact-actions.ts`, "loadWorkspaceContactAction", p.teacher.id, "", [p.at.id], { studentProfileId: hana.id, place });
  check("from the private teacher, in their own name", privateCard.card?.messages[0]?.topic === "report" && (await written(p.at.id, hana.id, "Tarek Aziz"))[0]!.text.parent.en.startsWith("Hello, this is Tarek Aziz.\nHere is Hana's report"), json(privateCard));
  const nonsense = await card(`${C}/contact-actions.ts`, "loadContactAction", desk.id, s.at.id, [], { studentProfileId: lina.id, place: { ...place, from: "soon" } });
  const teacher = await card(`${C}/contact-actions.ts`, "loadContactAction", s.teacher.id, s.at.id, [], { studentProfileId: lina.id, place });
  check("a day that is none is refused, and so is a teacher at a branch", nonsense.error === "notFound" && teacher.error === "forbidden", json([nonsense, teacher]));

  await prisma.supportSession.delete({ where: { id: support.id } });
  await prisma.user.update({ where: { id: admin.id }, data: { isPlatformAdmin: false } });
  await s.allow("RECEPTIONIST", "class.manage", false);
  await s.allow("MANAGER", "student.manage", false);
  const [halfClass, noClass, noStudent] = pageOutputs([single("x", desk.id), whole("x", desk.id), whole("x", s.manager.id)].map(({ file, userId, params, search }) => ({ file, userId, params, search }))) as [Out, Out, Out];
  check("Print all asks for both rights: classes and students", halfClass.stopped.length === 0 && noClass.stopped.length > 0 && noStudent.stopped.length > 0);
  const named = await reportPlace(prisma, s.at.id);
  check("a branch's own name on its paper", named?.name("en") === s.at.name);
}

// ── 7. How it is put together ───────────────────────────────────────────────

function wiring() {
  console.log("\nHow it is put together");
  const lib = code("lib/db/parent-report.ts");
  const files = ["report-sheet.tsx", "report-studio.tsx", "report-picture.ts", "report-frame.tsx", "report-views.tsx"].map((name) => ({ name, source: code(`components/student-report/${name}`) }));
  check("nothing is stored: the reader writes one audit row and nothing else, and the app has no table for a report", !/\.\s*(create|createMany|update|updateMany|upsert|delete|deleteMany)\(|\$transaction|executeRaw/.test(lib) && (lib.match(/writeAuditRow\(/g) ?? []).length === 1 && !/^model \w*Report/m.test(read("prisma/schema.prisma")));
  check("a score is read through the student's own list, never from an attempt", /listStudentAssessments\(/.test(lib) && !/assessmentAttempt\.|assessmentAnswer|assessment-results|assessment-grading|showScore/.test(lib));
  check("no money and no teacher is asked for", !/payment|price|share|teacher(?!\b.*\?)|refund/i.test(lib.replace(/const teacher = .*\n/, "").replace(/teacher \? displayName\(teacher, lang\)/, "")));
  const studio = files.find((file) => file.name === "report-studio.tsx")!.source;
  check(`the comment is up to ${REPORT_COMMENT_MAX} characters and stays in the browser: no form, no field name, no action, no storage`, REPORT_COMMENT_MAX === 300 && /maxLength=\{REPORT_COMMENT_MAX\}/.test(studio) && files.every(({ source }) => !/<form|name="comment"|formAction|localStorage|sessionStorage|fetch\(/.test(source)));
  check("the paper, the picture and the class print draw one view", /<ReportSheet view=\{view\}/.test(studio) && /drawReport\(view,/.test(studio) && /<ReportSheet key=[^>]*view=\{reportView\(data,/.test(files.find((file) => file.name === "report-views.tsx")!.source));
  check("the picture is made in the browser, and the app sends nothing by itself", !/"use server"|fetch\(|sendEmail|setInterval/.test([...files.map((file) => file.source), code("components/shared/picture-button.tsx")].join("\n")));
  check("A5, and always light", /@page \{ size: A5/.test(files.find((file) => file.name === "report-frame.tsx")!.source) && !/dark:/.test(files.map((file) => file.source).join("")) && /theme-light/.test(code("components/shared/picture-button.tsx")));
  check("only the sheet comes out of the printer: not the notice that a picture was saved, nor the page's grey", /fixed print:hidden/.test(read("components/ui/toast.tsx")) && /@media print \{[\s\S]{0,400}?html,\s*body \{\s*background: transparent;/.test(read("app/globals.css")));
  const guards = [STUDENT, CLASS].map((path) => code(path));
  check("the branch's two pages ask for the right, refuse support mode and use the branch's window, to the 1st of last month at least (FIX2, D-FIX2-9)", guards.every((source) => source.indexOf('requirePermission(ctx, "student.manage")') > 0 && source.indexOf("ctx.support") > 0 && source.indexOf("ctx.support") < source.indexOf("<StudentReportPage") + source.indexOf("<ClassReportsPage") + 1 && /floor=\{parentReportFloor\(centreReadFloor\(ctx\), ctx\.settings\)\}/.test(source)));
  const links = [`${C}/students/[id]/page.tsx`, `${C}/classes/[id]/page.tsx`, `${T}/workspaces/[id]/students/[studentId]/page.tsx`, `${T}/workspaces/[id]/classes/[classId]/page.tsx`].map((path) => code(path));
  check("a link to it is not fetched ahead: opening is what is written down", links.every((source) => /href=\{ROUTES\.\w+Report\([^)]*\)\} prefetch=\{false\}/.test(source)));
  check("CI runs this gate", read(".github/workflows/ci.yml").includes("npm run check:report"));
}

try {
  days();
  sheet();
  wiring();
  await withFamilyWorld(prisma, STEM, async (w) => {
    // One part that breaks does not hide the answers of the others.
    for (const part of [came, scores, wholeClass, wholeMonth, pages]) {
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

console.log(failures === 0 ? "\nAll report checks passed." : `\n${failures} report check(s) failed.`);
process.exit(failures === 0 ? 0 : 1);
