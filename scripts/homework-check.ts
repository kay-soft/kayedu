/**
 * Homework check — ADD1 (D-ADD1): notebook homework.
 *
 * Run with:  npm run check:homework
 *
 * "Pages 20 to 25" is said at the end of a class session and checked at the
 * start of the next one. This gate gives it and checks it with the app's own
 * writers and Server Actions, and then reads what the real pages send — to the
 * teacher, a colleague, the branch's staff, an assistant, the student and a
 * parent. The two promises it guards: **"not checked" is never "not done"**, and
 * nobody is told anything about another student.
 *
 * Writes only its own branches and people (`go3b-homework-check-*`) and removes
 * them. The clock is given (noon in Cairo, today) except where a page is really
 * rendered: a page has no clock to be given.
 */
import { join } from "node:path";

import type { Prisma } from "@prisma/client";

import { PRESET_PERMISSIONS } from "../lib/assistant-catalog.ts";
import { DEFAULT_ROLE_GRANTS, can, editableActionsFor } from "../lib/auth/permissions.ts";
import { deleteManualSession, sessionDisqualifiers } from "../lib/db/class-sessions.ts";
import {
  beforeSession,
  checkNotebookHomework,
  givenHomework,
  homeworkToCheck,
  sessionsToPrepare,
  setNotebookHomework,
  studentNotebook,
  type NotebookActor,
  type NotebookChange,
} from "../lib/db/notebook-homework.ts";
import { loadPerformance } from "../lib/db/performance.ts";
import { cancelSession, rescheduleSession } from "../lib/db/sessions.ts";
import { scopedData } from "../lib/db/tenant-scope.ts";
import { archiveWorkspace } from "../lib/db/workspaces.ts";
import { NOTEBOOK_TEXT_MAX, normalizeNotebookText, notebookCheckState, notebookCounts, notebookIsGiven, notebookTextLock, type NotebookMark } from "../lib/notebook-homework.ts";
import { CONFLICT_POLICY, addDays, dateKey, dayMarker, zonedClock, zonedDateTimeToUtc } from "../lib/scheduling.ts";
import { schoolAt } from "./lib/bug5-cases.ts";
import { classAt, privateTeacher } from "./lib/bug8-cases.ts";
import { gatePrisma } from "./lib/gate-db.ts";
import { notebookNoticeCases } from "./lib/add2-cases.ts";
import { withFamilyWorld, type FamilyWorld } from "./lib/go3b-world.ts";
import { pageOutputs, type PageRequest } from "./lib/page-output.ts";
import { closeRealActions, form, realActions, signIn } from "./lib/real-actions.ts";
import { sameJson } from "./lib/same-json.ts";
import { readSource } from "./lib/source.ts";

const prisma = await gatePrisma();

const STEM = "homework-check";
const TZ = "Africa/Cairo";
const ROOT = join(import.meta.dirname, "..");
const read = (path: string) => readSource(join(ROOT, path));
const json = (value: unknown) => JSON.stringify(value);

const TODAY = zonedClock(new Date(), TZ).dayKey;
const day = (offset: number) => addDays(dayMarker(TODAY), offset);
/** A moment, `offset` days from today, on Cairo's clock. */
const at = (offset: number, hour = 12, minute = 0) => zonedDateTimeToUtc(dateKey(day(offset)), hour * 60 + minute, TZ);
const NOW = at(0);

let failures = 0;
function check(name: string, passed: boolean, detail = "") {
  if (passed) return void console.log(`  PASS  ${name}`);
  failures += 1;
  console.error(`  FAIL  ${name}${detail ? ` — ${detail}` : ""}`);
}
const answer = (result: { ok: true } | { ok: false; error: string }) => (result.ok ? "ok" : result.error);

// ── 1. The rule ─────────────────────────────────────────────────────────────

function rule() {
  console.log("Notebook homework — the rule");
  const session = { classGroupId: "c", kind: "REGULAR", date: day(-7), startTime: "16:00", status: "SCHEDULED", rescheduledToId: null, timezone: TZ };
  const lock = (more: object, ticked = false, now = NOW) => notebookTextLock({ ...session, ...more }, TZ, ticked, now);
  check("written before, during and until the end of the 7th day after; a minute later it is too late", lock({}, false, at(-30)) === null && lock({}, false, at(0, 23, 59)) === null && lock({}, false, at(1, 0, 1)) === "tooLate");
  check("not once a student is ticked", lock({}, true) === "ticked");
  check(
    "not on a one-time, a revision or an exam session, nor on one cancelled or moved",
    [{ classGroupId: null }, { kind: "REVISION" }, { kind: "EXAM" }, { status: "CANCELLED" }, { rescheduledToId: "x" }].every((more) => lock(more) === "notEditable"),
  );
  const state = (now: Date) => notebookCheckState({ ...session, date: day(0) }, TZ, now);
  check("ticked from the start of the checking session's day, for 7 days after it", state(at(-1, 23, 59)) === "tooEarly" && state(at(0, 0, 1)) === "open" && state(at(7, 23, 59)) === "open" && state(at(8, 0, 1)) === "tooLate");
  const starts = { date: day(0), startTime: "16:00", timezone: TZ };
  check("students see it from the minute its session starts", !notebookIsGiven(starts, TZ, at(0, 15, 59)) && notebookIsGiven(starts, TZ, at(0, 16)));
  check("a student with no answer is in no count", sameJson(notebookCounts(["DONE", null, "PARTLY", null, "NOT_DONE", "DONE"]), { done: 2, partly: 1, notDone: 1, checked: 4 }));
  const long = normalizeNotebookText("x".repeat(NOTEBOOK_TEXT_MAX + 1));
  check("500 characters, counted after trimming; an empty text is no homework", !long.ok && normalizeNotebookText(`  ${"x".repeat(NOTEBOOK_TEXT_MAX)}  `).ok && sameJson(normalizeNotebookText("  \r\n "), { ok: true, text: null }));
}

type TicksModule = typeof import("../lib/client/homework-ticks.ts");
async function kept() {
  console.log("\nWhat was ticked and not saved");
  const { afterSave, pressTick, readTicks, tickEveryone, ticksKey, writeTicks } = await realActions<TicksModule>("lib/client/homework-ticks.ts");
  const store = new Map<string, string>();
  const storage = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, value),
    removeItem: (key: string) => void store.delete(key),
    key: (index: number) => [...store.keys()][index] ?? null,
    get length() {
      return store.size;
    },
  };
  const everyone = [{ id: "a", saved: null }, { id: "b", saved: "PARTLY" as const }, { id: "c", saved: null }];
  const pressed = pressTick({}, "a", null, "NOT_DONE");
  const all = tickEveryone(pressed, everyone);
  check("Everyone did it fills only the empty ones; an answer already given stays", sameJson(all, { a: { mark: "NOT_DONE", was: null }, c: { mark: "DONE", was: null } }), json(all));
  check("pressing the chosen answer takes it back, and back to what is saved is no change", sameJson(pressTick(pressed, "a", null, "NOT_DONE"), {}) && sameJson(pressTick({}, "b", "PARTLY", "PARTLY"), { b: { mark: null, was: "PARTLY" } }) && sameJson(pressTick(pressTick({}, "b", "PARTLY", "DONE"), "b", "PARTLY", "PARTLY"), {}));
  const key = ticksKey("person:branch", "hw");
  writeTicks(storage, key, all);
  check("kept in the tab until it is saved, for students still in the list", sameJson(readTicks(storage, key, new Set(["a", "b"])), { a: { mark: "NOT_DONE", was: null } }));
  check("…for this person and branch only, under the prefix signing out clears", key.startsWith("kayedu:draft:person:branch|") && sameJson(readTicks(storage, ticksKey("other:branch", "hw"), new Set(["a"])), {}));
  store.set(key, '{"a":{"mark":"CHEAT","was":null},"b":7}');
  check("a value that is not ours is ignored", sameJson(readTicks(storage, key, new Set(["a", "b"])), {}));
  const later = { ...all, a: { mark: "PARTLY" as const, was: null } };
  check("a press made while the save was on its way is still to send", sameJson(afterSave(later, all, { a: "NOT_DONE", c: "DONE" }), { a: { mark: "PARTLY", was: "NOT_DONE" } }));
  writeTicks(storage, key, {});
  check("nothing is left once it is saved", store.size === 0);
  const list = read("components/shared/homework-ticks.tsx");
  check("the list drawn before the tab was read does not clear it, and a lost connection answers with Retry", /if \(ticks !== kept\) writeTicks/.test(list) && /useGuardedActionState\(/.test(list));
}

// ── 2. A class ──────────────────────────────────────────────────────────────

async function lesson(w: FamilyWorld, tag: string) {
  const s = await schoolAt(prisma, w, tag);
  const teacher: NotebookActor & { kind: "TEACHER" } = { kind: "TEACHER", userId: s.teacher.id };
  const manager: NotebookActor = { kind: "STAFF", userId: s.manager.id, floor: day(-30) };
  const give = (sessionId: string, text: string | null, now = NOW, actor: Parameters<typeof setNotebookHomework>[1]["actor"] = teacher, centerId = s.at.id) =>
    setNotebookHomework(prisma, { centerId, sessionId, actor, text, now });
  const view = (sessionId: string, now = NOW, floor: Date | null = null) => homeworkToCheck(prisma, s.at.id, sessionId, { floor, now });
  const tick = async (sessionId: string, changes: NotebookChange[], actor: NotebookActor = teacher, now = NOW, centerId = s.at.id) => {
    const homework = await prisma.notebookHomework.findFirst({ where: { centerId: s.at.id, session: { classGroupId: s.mine.id } }, orderBy: { session: { date: "desc" } }, select: { id: true } });
    return checkNotebookHomework(prisma, { centerId, sessionId, homeworkId: (await view(sessionId, now))?.homeworkId ?? homework?.id ?? "none", actor, changes, now });
  };
  const attend = (session: { id: string }, record: { id: string }, attendanceStatus: "PRESENT" | "ABSENT") =>
    prisma.sessionAttendee.create({ data: scopedData(s.at.id, { sessionId: session.id, studentProfileId: record.id, attendanceStatus, recordedBy: s.owner.id }) });
  return { ...s, actor: teacher, manager: s.manager, staff: manager, give, view, tick, attend };
}
const set = (record: { id: string }, mark: NotebookMark | null, was: NotebookMark | null = null): NotebookChange => ({ studentProfileId: record.id, mark, was });

/** Every row that is money or attendance at a branch. */
const untouched = async (centerId: string) => {
  const where = { centerId };
  return json(await Promise.all([prisma.payment.count({ where }), prisma.sessionAttendee.findMany({ where, orderBy: { id: "asc" } }), prisma.sessionAttendanceChange.count({ where }), prisma.assessmentAttempt.count({ where })]));
};

async function giveAndCheck(w: FamilyWorld) {
  console.log("\nGiven in one session, checked in the next");
  const s = await lesson(w, "main");
  const closed = { status: "COMPLETED" as const, closedAt: at(-6) };
  const given = await s.session(s.mine.id, s.teacher.id, -7, closed);
  const [amal, basel, carla, dina, elia] = [await s.student("Amal"), await s.student("Basel"), await s.student("Carla"), await s.student("Dina"), await s.student("Elia")];
  for (const record of [amal, basel, dina]) await s.enrol(record, s.mine.id);
  // Joined the class after it was given.
  await s.enrol(carla, s.mine.id, day(-3));
  // Left since.
  await prisma.enrollment.updateMany({ where: { studentProfileId: dina.id }, data: { status: "REMOVED" } });
  await s.attend(given, amal, "PRESENT");
  await s.attend(given, basel, "ABSENT");
  const money = await untouched(s.at.id);

  check("the teacher here has no premium", (await prisma.user.findUniqueOrThrow({ where: { id: s.teacher.id } })).premiumUntil === null);
  check("they write it, change it, and saving the same again changes nothing", sameJson([await s.give(given.id, " Pages 20 to 25 "), await s.give(given.id, "Pages 20 to 26"), await s.give(given.id, "Pages 20 to 26")].map((r) => r.ok && r.changed), [true, true, false]));

  // Between the two: one cancelled, one moved away, a revision and an exam. None of them checks it.
  const [cancelled, , revision, exam] = [
    await s.session(s.mine.id, s.teacher.id, -5, { status: "CANCELLED" }),
    null,
    await s.session(s.mine.id, s.teacher.id, -4, { kind: "REVISION", bookingMode: "INSTANT" }),
    await s.session(s.mine.id, s.teacher.id, -3, { kind: "EXAM", bookingMode: "INSTANT" }),
  ];
  const today = await s.session(s.mine.id, s.teacher.id, 0);
  const after = await s.session(s.mine.id, s.teacher.id, 7);
  check("a cancelled session, a revision and an exam session show none of it", (await Promise.all([cancelled, revision, exam].map((row) => s.view(row.id)))).every((row) => row === null));
  check("…and are given none", sameJson([answer(await s.give(cancelled.id, "x")), answer(await s.give(revision.id, "x")), answer(await s.give(exam.id, "x"))], ["notEditable", "notEditable", "notEditable"]));

  const list = await s.view(today.id);
  const names = list?.students.map((row) => `${row.firstName}${row.wasAbsent ? "*" : ""}:${row.mark}`).sort();
  check("the next session that takes place lists who was in the class then and still is; the absent one is marked, whoever joined later or left is not there", sameJson(names, ["Amal:null", "Basel*:null"]), json(names));
  check("nothing is chosen in advance: nobody is checked, and nobody is 'not done'", sameJson(list?.counts, { done: 0, partly: 0, notDone: 0, checked: 0 }));
  check("the session after that one has nothing from this homework", (await s.view(after.id)) === null);

  check("a student who is not in the list is not ticked", await s.tick(today.id, [set(carla, "DONE"), set(elia, "DONE")]).then((r) => r.ok && r.saved === 0 && r.gone.length === 2));
  const first = await s.tick(today.id, [set(amal, "DONE"), set(basel, "PARTLY")]);
  check("one save for all, the absent student too", first.ok && first.saved === 2 && sameJson(first.marks, { [amal.id]: "DONE", [basel.id]: "PARTLY" }), json(first));
  check("the text can no longer change once somebody is ticked", answer(await s.give(given.id, "Something else")) === "ticked" && (await givenHomework(prisma, s.at.id, given.id, NOW))?.lock === "ticked");
  check("a tick changes, and can be taken back", (await s.tick(today.id, [set(amal, "NOT_DONE", "DONE"), set(basel, null, "PARTLY")])).ok && sameJson((await s.view(today.id))?.counts, { done: 0, partly: 0, notDone: 1, checked: 1 }));
  check("for 7 days after the session, not later, and not before its day", sameJson([answer(await s.tick(today.id, [set(amal, "DONE", "NOT_DONE")], s.actor, at(7, 23))), answer(await s.tick(today.id, [set(amal, null, "DONE")], s.actor, at(8, 1))), answer(await s.tick(today.id, [set(amal, null, "DONE")], s.actor, at(-1)))], ["ok", "tooLate", "tooEarly"]));

  // Dina's old tick, then the counts.
  const audits = await prisma.auditLog.findMany({ where: { centerId: s.at.id, action: { startsWith: "homework.notebook." } }, orderBy: { createdAt: "asc" } });
  const rows = json(audits.map((row) => [row.before, row.after]));
  check("every write is in the log, with ids and counts only: no text, no name", audits.length === 5 && !/Pages|Amal|Basel/.test(rows) && audits.every((row) => row.entityType === "Session" && row.actorUserId === s.teacher.id), rows);
  check("money, attendance and exams are as they were", (await untouched(s.at.id)) === money);

  console.log("\nThe next session changes");
  const own = async (now = NOW) => (await studentNotebook(prisma, s.at.id, amal.id, { now })).map((item) => [item.text, item.mark, item.due?.sessionId ?? null]);
  check("the student's own row names the session it is for", sameJson(await own(), [["Pages 20 to 26", "DONE", today.id]]));
  const cancelledOk = await cancelSession(prisma, s.at.id, today.id, { now: NOW });
  check("the next session is cancelled: the one after it checks the homework, with the ticks already made", cancelledOk.ok && (await s.view(today.id)) === null && sameJson((await s.view(after.id))?.counts, { done: 1, partly: 0, notDone: 0, checked: 1 }) && sameJson(await own(), [["Pages 20 to 26", "DONE", after.id]]));
  const moved = await rescheduleSession(prisma, s.at.id, after.id, { date: day(5), startTime: "10:00", endTime: "12:00" }, CONFLICT_POLICY, "en", { now: NOW, confirmConflicts: true });
  if (!moved.ok) throw new Error(`fixture: reschedule ${json(moved)}`);
  check("it is moved: its replacement checks it, and the old one shows nothing", (await s.view(after.id)) === null && (await s.view(moved.session.id, at(5)))?.homeworkId === list?.homeworkId && (await s.view(moved.session.id, at(4)))?.state === "tooEarly");

  console.log("\nA session that gave homework is moved");
  const [ahead] = [await s.session(s.mine.id, s.teacher.id, 9)];
  check("homework can be written ahead of its session", answer(await s.give(ahead.id, "Exercise 4")) === "ok");
  check("…and is the teacher's own until it starts", !(await own(at(9, 15))).some(([text]) => text === "Exercise 4") && (await own(at(9, 17))).some(([text]) => text === "Exercise 4"));
  const movedGiving = await rescheduleSession(prisma, s.at.id, ahead.id, { date: day(11), startTime: "10:00", endTime: "12:00" }, CONFLICT_POLICY, "en", { now: NOW, confirmConflicts: true });
  if (!movedGiving.ok) throw new Error(`fixture: reschedule ${json(movedGiving)}`);
  const [there, left] = await Promise.all([givenHomework(prisma, s.at.id, movedGiving.session.id, NOW), prisma.notebookHomework.count({ where: { sessionId: ahead.id } })]);
  check("a rescheduled session takes its homework along", there?.text === "Exercise 4" && left === 0);
  check("the class's schedule never deletes a session that has homework", [{ id: "x" }, null].map((notebookHomework) => sessionDisqualifiers({ status: "SCHEDULED", closedAt: null, teacherId: "t", centerShareType: null, centerShareValue: null, description: null, rescheduledToId: null, rescheduledFrom: null, notebookHomework, _count: { attendees: 0, payments: 0, settlements: 0, ratings: 0 } }, [], { teacherId: "t", roomIds: [] }).join()).join(" | ") === "notebookHomework | ");
  const extra = await s.session(s.mine.id, s.teacher.id, 10, { isManual: true });
  await s.give(extra.id, "Exercise 5");
  const refused = await deleteManualSession(prisma, s.at.id, extra.id, { now: NOW });
  check("…and an extra session with homework is not deleted by hand either", !refused.ok && refused.error === "sessionInUse" && refused.blockers.includes("notebookHomework"), json(refused));
  check("taking the text back removes it", (await s.give(extra.id, "  ")).ok && (await givenHomework(prisma, s.at.id, extra.id, NOW))?.text === null);
  check("not after 7 days", answer(await s.give(given.id, "Late", at(1, 1))) === "ticked" && answer(await s.give(extra.id, "Late", at(18, 1))) === "tooLate");
}

async function together(w: FamilyWorld) {
  console.log("\nTwo people tick at once");
  const s = await lesson(w, "pair");
  const [given, today] = [await s.session(s.mine.id, s.teacher.id, -7), await s.session(s.mine.id, s.teacher.id, 0)];
  const records: { id: string }[] = [];
  for (const name of ["Amal", "Basel", "Carla", "Dina"]) records.push(await s.student(name));
  for (const record of records) await s.enrol(record as Parameters<typeof s.enrol>[0], s.mine.id);
  const [a, b, c, d] = records;
  await s.give(given.id, "Pages 1 to 3");
  // Both opened the list while it was empty.
  const both = await Promise.all([s.tick(today.id, [set(a!, "DONE"), set(b!, "DONE")]), s.tick(today.id, [set(c!, "PARTLY"), set(d!, "NOT_DONE")], s.staff)]);
  check("different students: both saves stand", both.every((r) => r.ok && r.saved === 2 && r.conflicts.length === 0) && (await s.view(today.id))?.counts.checked === 4, json(both));
  await s.tick(today.id, records.map((record, index) => set(record, null, (["DONE", "DONE", "PARTLY", "NOT_DONE"] as const)[index]!)));
  const same = await Promise.all([s.tick(today.id, [set(a!, "DONE")]), s.tick(today.id, [set(a!, "NOT_DONE")], s.staff)]);
  const conflicts = same.map((r) => (r.ok ? r.conflicts.length : -1));
  const row = await prisma.notebookHomeworkMark.findMany({ where: { studentProfileId: a!.id } });
  const winner = same[0]!.ok && same[0]!.saved === 1 ? "DONE" : "NOT_DONE";
  check("the same student: the first tick stays, the second person is told, and there is one row", sameJson([...conflicts].sort(), [0, 1]) && row.length === 1 && row[0]!.status === winner, json({ same, row }));
  const agree = await Promise.all([s.tick(today.id, [set(b!, "DONE")]), s.tick(today.id, [set(b!, "DONE")], s.staff)]);
  check("the same answer twice is no conflict", agree.every((r) => r.ok && r.conflicts.length === 0));
  // The text changes while somebody ticks.
  const race = await lesson(w, "race");
  const [g2, t2] = [await race.session(race.mine.id, race.teacher.id, -7), await race.session(race.mine.id, race.teacher.id, 0)];
  const one = await race.student("Farah");
  await race.enrol(one, race.mine.id);
  await race.give(g2.id, "Before");
  const [ticked, changed] = await Promise.all([race.tick(t2.id, [set(one, "DONE")]), race.give(g2.id, "After")]);
  const text = (await givenHomework(prisma, race.at.id, g2.id, NOW))?.text;
  check("a tick and a change of the text cannot pass each other", ticked.ok && (changed.ok ? text === "After" : changed.error === "ticked" && text === "Before"), json([ticked, changed, text]));
}

// ── 3. Who ──────────────────────────────────────────────────────────────────

type Action = (state: object, data: FormData) => Promise<{ status?: string; error?: string; marks?: object; conflicts?: string[] }>;

async function who(w: FamilyWorld) {
  console.log("\nWho may, by direct call of the app's own actions");
  const s = await lesson(w, "who");
  const far = await lesson(w, "far");
  const [given, today] = [await s.session(s.mine.id, s.teacher.id, -1), await s.session(s.mine.id, s.teacher.id, 0)];
  const amal = await s.student("Amal");
  await s.enrol(amal, s.mine.id);
  const farStudent = await far.student("Ghada");
  await far.enrol(farStudent, far.mine.id);
  const [desk, accountant] = [await w.person("desk"), await w.person("books")];
  for (const [user, role] of [[desk, "RECEPTIONIST"], [accountant, "ACCOUNTANT"]] as const) {
    await prisma.membership.create({ data: scopedData(s.at.id, { userId: user.id, role, joinedAt: new Date(), firstName: "Staff", lastName: role }) });
  }
  const grant = (role: "OWNER" | "MANAGER" | "RECEPTIONIST" | "ACCOUNTANT" | "TEACHER", allowed: boolean) =>
    prisma.permissionGrant.upsert({ where: { centerId_role_action: { centerId: s.at.id, role, action: "homework.check" } }, update: { allowed }, create: scopedData(s.at.id, { role, action: "homework.check", allowed }) });
  await grant("OWNER", true);
  await grant("MANAGER", true);

  const T = "app/[locale]/(teacher)/teacher/sessions/homework-actions.ts";
  const H = "app/[locale]/(assistant)/assistant/[teacherId]/student-note-actions.ts";
  const C = "app/[locale]/(center)/sessions/homework-actions.ts";
  const teacherActions = await realActions<{ giveHomeworkAction: Action; checkHomeworkAction: Action }>(T);
  const assistantActions = await realActions<{ assistantGiveHomeworkAction: Action; assistantCheckHomeworkAction: Action }>(H);
  const staffActions = await realActions<{ checkHomeworkAsStaffAction: Action }>(C);

  const said = async (call: Promise<{ status?: string; error?: string }>) => call.then((r) => r.status ?? r.error ?? "?");
  const give = (text: string, more: Record<string, string> = {}) => said(teacherActions.giveHomeworkAction({}, form({ locale: "en", centerId: s.at.id, sessionId: given.id, text, ...more })));
  signIn(s.teacher.id, s.at.id);
  check("the teacher gives it", (await give("Pages 7 to 9")) === "saved" && (await give("x".repeat(501))) === "tooLong");
  const homeworkId = (await prisma.notebookHomework.findFirstOrThrow({ where: { sessionId: given.id } })).id;
  let was: NotebookMark | null = null;
  const fields = (mark: NotebookMark, more: Record<string, string> = {}) => form({ locale: "en", centerId: s.at.id, sessionId: today.id, homeworkId, changes: json([set(amal, mark, was)]), ...more });
  const stored = async () => (await prisma.notebookHomeworkMark.findFirst({ where: { homeworkId } }))?.status ?? null;
  const ticks = async (action: Action, mark: NotebookMark, more: Record<string, string> = {}) => {
    const result = await said(action({}, fields(mark, more)));
    const now = await stored();
    const wrote = now !== was;
    was = now;
    return `${result}${wrote ? "+" : ""}`;
  };

  signIn(s.colleague.id, s.at.id);
  check("another teacher of the same branch neither gives nor ticks", sameJson([await give("Mine now"), await ticks(teacherActions.checkHomeworkAction, "DONE")], ["notFound", "notFound"]));
  signIn(far.teacher.id, far.at.id);
  check("a teacher of another branch neither, with either branch's id", sameJson([await give("x"), await give("x", { centerId: far.at.id }), await ticks(teacherActions.checkHomeworkAction, "DONE"), await ticks(teacherActions.checkHomeworkAction, "DONE", { centerId: far.at.id })], ["forbidden", "notFound", "forbidden", "notFound"]));
  signIn(amal.userId, s.at.id);
  check("a student neither", sameJson([await give("None"), await ticks(teacherActions.checkHomeworkAction, "DONE")], ["forbidden", "forbidden"]));
  signIn(s.teacher.id, s.at.id);
  check("the teacher cannot tick a student of another branch", (await checkNotebookHomework(prisma, { centerId: s.at.id, sessionId: today.id, homeworkId, actor: s.actor, changes: [set(farStudent, "DONE")] })).ok && (await prisma.notebookHomeworkMark.count({ where: { studentProfileId: farStudent.id } })) === 0);
  check("…nor another class's homework through this session", answer(await checkNotebookHomework(prisma, { centerId: s.at.id, sessionId: today.id, homeworkId: "other", actor: s.actor, changes: [set(amal, "DONE")] })) === "changed");
  check("the teacher ticks", (await ticks(teacherActions.checkHomeworkAction, "DONE")) === "saved+");

  const staffTicks = async (user: { id: string }, mark: NotebookMark, centerId = s.at.id) => {
    signIn(user.id, centerId);
    return ticks(staffActions.checkHomeworkAsStaffAction, mark);
  };
  check("a Manager and an Owner tick, by the baseline", sameJson([await staffTicks(s.manager, "PARTLY"), await staffTicks(s.owner, "DONE")], ["saved+", "saved+"]));
  check("a Receptionist does not, until the Owner switches it on", (await staffTicks(desk, "PARTLY")) === "forbidden" && (await grant("RECEPTIONIST", true)) && (await staffTicks(desk, "PARTLY")) === "saved+");
  await grant("ACCOUNTANT", true);
  check("an Accountant never, not even with a stored row", (await staffTicks(accountant, "NOT_DONE")) === "forbidden");
  await grant("MANAGER", false);
  check("a Manager no longer, once the Owner switched it off", (await staffTicks(s.manager, "NOT_DONE")) === "forbidden");
  await prisma.permissionGrant.create({ data: scopedData(far.at.id, { role: "MANAGER", action: "homework.check", allowed: true }) });
  check("a Manager of another branch does not reach this one", (await staffTicks(far.manager, "NOT_DONE", far.at.id)) === "notFound");
  check("staff do not reach past the branch's window", answer(await s.tick(today.id, [set(amal, "NOT_DONE", was)], { ...s.staff, floor: day(1) } as NotebookActor)) === "notFound" && (await s.view(today.id, NOW, day(0))) === null);
  check("staff never write the homework: their file has one action, and it ticks", (read(C).match(/export async function/g) ?? []).length === 1 && !/setNotebookHomework/.test(read(C)));
  check(
    "Check homework: Owner and Manager in the baseline, a cell for the Receptionist, above the ceiling of an Accountant and a Teacher",
    sameJson((Object.keys(DEFAULT_ROLE_GRANTS) as (keyof typeof DEFAULT_ROLE_GRANTS)[]).filter((role) => DEFAULT_ROLE_GRANTS[role].includes("homework.check")).sort(), ["MANAGER", "OWNER"]) &&
      editableActionsFor("RECEPTIONIST").includes("homework.check") && !can("RECEPTIONIST", "homework.check", {}) &&
      (["ACCOUNTANT", "TEACHER"] as const).every((role) => !can(role, "homework.check", { "homework.check": true }) && !editableActionsFor(role).includes("homework.check")),
  );

  console.log("\nA co-teacher assistant");
  await prisma.user.update({ where: { id: s.teacher.id }, data: { premiumUntil: at(60) } });
  const helper = await w.person("helper");
  const link = await prisma.teacherAssistant.create({ data: { teacherUserId: s.teacher.id, assistantUserId: helper.id, preset: "GRADER", grants: { create: PRESET_PERMISSIONS.GRADER.map((permission) => ({ permission })) } } });
  const helps = async (mark: NotebookMark, more: Record<string, string> = {}) => {
    signIn(helper.id, "");
    return ticks(assistantActions.assistantCheckHomeworkAction, mark, { teacherId: s.teacher.id, ...more });
  };
  const next = { teacherId: s.teacher.id, centerId: s.at.id, sessionId: today.id, locale: "en", text: "Pages 10 to 12" };
  check("a grader neither gives nor ticks", (await helps("DONE")) === "forbidden" && (await said(assistantActions.assistantGiveHomeworkAction({}, form(next)))) === "forbidden");
  await prisma.assistantPermissionGrant.deleteMany({ where: { assistantId: link.id } });
  await prisma.assistantPermissionGrant.createMany({ data: PRESET_PERMISSIONS.CO_TEACHER.map((permission) => ({ assistantId: link.id, permission })) });
  check("…but never wider than the teacher: not where the branch switched the teacher's own exams and homework off", (await helps("DONE")) === "forbidden");
  await prisma.permissionGrant.create({ data: scopedData(s.at.id, { role: "TEACHER", action: "assessment.manage.own", allowed: true }) });
  const both = [await helps("DONE"), await said(assistantActions.assistantGiveHomeworkAction({}, form(next)))];
  check("a co-teacher does both", sameJson(both, ["saved+", "saved"]), json(both));
  const [log] = await prisma.auditLog.findMany({ where: { centerId: s.at.id, action: "homework.notebook.give" }, orderBy: { createdAt: "desc" }, take: 1 });
  check("…and the log names both the assistant and the teacher", log?.actorUserId === helper.id && log.onBehalfOfUserId === s.teacher.id);
  check("not for a teacher who is not theirs, nor at a branch that is not", (await helps("PARTLY", { teacherId: s.colleague.id })) === "forbidden" && (await helps("PARTLY", { centerId: far.at.id })) === "forbidden");
  await prisma.teacherAssistant.update({ where: { id: link.id }, data: { revokedAt: new Date() } });
  check("not once removed", (await helps("PARTLY")) === "forbidden");
}

async function workspace(w: FamilyWorld) {
  console.log("\nA private workspace");
  const p = await privateTeacher(prisma, w, "ws");
  const klass = await classAt(prisma, w, p.at, p.teacher.id, "none");
  const session = (offset: number) => prisma.session.create({ data: scopedData(p.at.id, { classGroupId: klass.id, teacherId: p.teacher.id, date: day(offset), startTime: "10:00", endTime: "11:00", timezone: TZ, priceSnapshot: 12_000 }) });
  const [given, today] = [await session(-2), await session(0)];
  const student = { id: await p.add("Hana", "01055500011") };
  await prisma.enrollment.create({ data: scopedData(p.at.id, { classGroupId: klass.id, studentProfileId: student.id, status: "ACTIVE", activeSince: day(-20) }) });
  await prisma.user.update({ where: { id: p.teacher.id }, data: { premiumUntil: at(-1) } });
  const actor: NotebookActor & { kind: "TEACHER" } = { kind: "TEACHER", userId: p.teacher.id };
  const give = (by = actor) => setNotebookHomework(prisma, { centerId: p.at.id, sessionId: given.id, actor: by, text: "Unit 3", now: NOW });
  check("the teacher's premium has ended, and they still give and check it", answer(await give()) === "ok");
  const list = await homeworkToCheck(prisma, p.at.id, today.id, { floor: null, now: NOW });
  const tick = (by: NotebookActor, mark: NotebookMark, was: NotebookMark | null) => checkNotebookHomework(prisma, { centerId: p.at.id, sessionId: today.id, homeworkId: list!.homeworkId, actor: by, changes: [set(student, mark, was)], now: NOW });
  check("…", answer(await tick(actor, "DONE", null)) === "ok" && list?.students.length === 1);
  const other = await w.person("other-teacher");
  check("nobody else does: another teacher, or anyone as branch staff", sameJson([answer(await tick({ kind: "TEACHER", userId: other.id }, "PARTLY", "DONE")), answer(await tick({ kind: "STAFF", userId: other.id, floor: null }, "PARTLY", "DONE"))], ["notFound", "forbidden"]));
  const archived = await archiveWorkspace(prisma, p.teacher.id, p.at.id, NOW);
  check("an archived workspace takes neither", archived.ok && answer(await tick(actor, "PARTLY", "DONE")) === "workspaceArchived" && answer(await give()) === "workspaceArchived");
}

// ── 4. What the pages send ──────────────────────────────────────────────────

const STUDENT = "app/[locale]/(student)/student";
const PARENT = "app/[locale]/(parent)/parent";
const TEACHER = "app/[locale]/(teacher)/teacher";

async function pages(w: FamilyWorld) {
  console.log("\nWhat the pages send");
  const s = await lesson(w, "pages");
  const shut = await lesson(w, "shut");
  const child = await w.person("child", { first: "Lina" });
  const record = await w.studentAt(s.at, { userId: child.id, first: "Lina" });
  const twin = await w.studentAt(shut.at, { userId: child.id, first: "Lina" });
  const other = await s.student("Otherchild");
  await s.enrol(record, s.mine.id);
  await s.enrol(other, s.mine.id);
  await shut.enrol(twin, shut.mine.id);
  // The session that gave it is over; the one that checks it is today's; the last one's homework has no next session yet.
  const all = { startTime: "00:00", endTime: "23:59" };
  const older = await s.session(s.mine.id, s.teacher.id, -9, all);
  const given = await s.session(s.mine.id, s.teacher.id, -2, all);
  const today = await s.session(s.mine.id, s.teacher.id, 0, all);
  await s.attend(given, record, "PRESENT");
  await s.attend(given, other, "ABSENT");
  await prisma.session.update({ where: { id: given.id }, data: { status: "COMPLETED", closedAt: at(-1) } });
  const now = new Date();
  await s.give(older.id, "Older homework", at(-9));
  await s.give(given.id, "Uncheckedwork", now);
  await s.give(today.id, "Nextwork", now);
  // Older: Lina partly, the other student not done. The last one: nobody checked yet, then only the other student.
  await s.tick(given.id, [set(record, "PARTLY"), set(other, "NOT_DONE")], s.actor, at(-2, 20));
  await s.tick(today.id, [set(other, "NOT_DONE")], s.actor, now);
  // The same child at a branch this parent may not see.
  const [shutGiven, shutToday] = [await shut.session(shut.mine.id, shut.teacher.id, -2, all), await shut.session(shut.mine.id, shut.teacher.id, 0, all)];
  await shut.give(shutGiven.id, "Closedbranchwork", now);
  await shut.tick(shutToday.id, [set(twin, "DONE")], shut.actor, now);

  const parent = await w.person("mother", { intent: "PARENT" });
  await w.accept(parent, await w.codeFrom(s.at, record, s.manager));
  await prisma.permissionGrant.createMany({
    data: [
      ...(["session.view", "homework.check"] as const).map((action) => scopedData(s.at.id, { role: "MANAGER" as const, action, allowed: true })),
      scopedData(s.at.id, { role: "RECEPTIONIST" as const, action: "session.view", allowed: true }),
      scopedData(s.at.id, { role: "TEACHER" as const, action: "assessment.manage.own", allowed: true }),
    ],
    skipDuplicates: true,
  });
  const desk = await w.person("desk2");
  await prisma.membership.create({ data: scopedData(s.at.id, { userId: desk.id, role: "RECEPTIONIST", joinedAt: new Date(), firstName: "Desk", lastName: "Two" }) });

  const own = { userId: child.id };
  const kid = { userId: parent.id, search: { child: record.id } };
  const requests: (PageRequest & { key: string })[] = (["en", "ar"] as const).flatMap((locale): (PageRequest & { key: string })[] => [
    { key: "student schedule", ...own, locale, file: `${STUDENT}/schedule/page.tsx` },
    { key: "student session", ...own, locale, file: `${STUDENT}/sessions/[centerId]/[sessionId]/page.tsx`, params: { centerId: s.at.id, sessionId: today.id } },
    { key: "student homework", ...own, locale, file: `${STUDENT}/assessments/page.tsx` },
    { key: "student performance", ...own, locale, file: `${STUDENT}/performance/page.tsx` },
    { key: "parent schedule", ...kid, locale, file: `${PARENT}/page.tsx` },
    { key: "parent session", ...kid, locale, file: `${PARENT}/sessions/[sessionId]/page.tsx`, params: { sessionId: today.id } },
    { key: "parent homework", ...kid, locale, file: `${PARENT}/assessments/page.tsx` },
    { key: "parent performance", ...kid, locale, file: `${PARENT}/performance/page.tsx` },
    { key: "closed session", userId: parent.id, locale, file: `${PARENT}/sessions/[sessionId]/page.tsx`, params: { sessionId: shutToday.id }, search: { child: twin.id } },
    { key: "teacher", userId: s.teacher.id, locale, file: `${TEACHER}/sessions/[id]/page.tsx`, params: { id: today.id } },
    { key: "colleague", userId: s.colleague.id, locale, file: `${TEACHER}/sessions/[id]/page.tsx`, params: { id: today.id } },
    { key: "far teacher", userId: shut.teacher.id, locale, file: `${TEACHER}/sessions/[id]/page.tsx`, params: { id: today.id } },
    { key: "dashboard", userId: s.teacher.id, locale, file: `${TEACHER}/dashboard/page.tsx` },
  ]);
  const got = pageOutputs(requests.map(({ file, userId, locale, params, search }): PageRequest => ({ file, userId, locale, params, search })));
  const of = (...keys: string[]) => got.map((row, index) => ({ ...row, ...requests[index]!, locale: requests[index]!.locale! })).filter((row) => keys.includes(row.key));
  const words = { en: { none: "Not checked", notDone: "Not done", partly: "Partly", absent: "Was absent" }, ar: { none: "لم يُراجَع", notDone: "لم يُحل", partly: "ناقص", absent: "كان غائبًا" } } as const;

  const family = of("student schedule", "student session", "student homework", "student performance", "parent schedule", "parent session", "parent homework", "parent performance");
  check("every page of the student and the parent opens, in both languages", family.length === 16 && family.every((row) => row.stopped.length === 0), family.filter((row) => row.stopped.length).map((row) => `${row.key} ${row.locale}: ${row.stopped.join()}`).join(" | "));
  const texts = of("student schedule", "student homework", "parent schedule", "parent homework");
  check("the schedule, and Homework & exams, show the text to both", texts.every((row) => row.output.includes("Uncheckedwork") && row.output.includes("Nextwork")));
  check("a session's page shows the homework to have ready for it and the one given in it", of("student session", "parent session").every((row) => row.output.includes("Uncheckedwork") && row.output.includes("Nextwork") && !row.output.includes("Older homework")));
  check("In your notebook is a part of its own", of("student homework", "parent homework").every((row) => row.output.includes("data-in-your-notebook")));
  const wrong = family.filter((row) => row.output.includes(words[row.locale].notDone));
  check("homework nobody checked says 'Not checked' on every page, and nowhere 'Not done'", wrong.length === 0 && [...texts, ...of("student session", "parent session")].every((row) => row.output.includes(words[row.locale].none)), wrong.map((row) => `${row.key} ${row.locale}`).join());
  check("their own tick is there", of("student homework", "parent homework").every((row) => row.output.includes(words[row.locale].partly)));
  const leaks = family.filter((row) => ["Otherchild", other.id, other.userId, "NOT_DONE"].some((secret) => row.output.includes(secret)));
  check("nothing about another student, on any of them: no name, no id, no tick, no count", leaks.length === 0 && family.every((row) => !/data-homework-ticks|"counts"/.test(row.output)), leaks.map((row) => `${row.key} ${row.locale}`).join());
  check("a parent let in by one branch sees none of another's homework", of("parent schedule", "parent homework", "parent performance").every((row) => !row.output.includes("Closedbranchwork")) && of("student homework").every((row) => row.output.includes("Closedbranchwork")));
  check("…and its session, by its address, is not found", of("closed session").every((row) => row.stopped.join() === "notFound"), json(of("closed session").map((row) => row.stopped)));

  const teacher = of("teacher");
  check("the teacher's session page has all three: before this session, what to check, and next time's", teacher.every((row) => row.stopped.length === 0 && /data-before-session/.test(row.output) && /data-notebook-check/.test(row.output) && /data-notebook-give/.test(row.output)), json(teacher.map((row) => row.stopped)));
  check("…with who was absent beside the name", teacher.every((row) => /"name":"Otherchild[^"]*","wasAbsent":true/.test(row.output) && /"name":"Lina[^"]*","wasAbsent":false,"mark":null/.test(row.output)));
  check("another teacher's session is not found, at this branch or another", of("colleague", "far teacher").every((row) => row.stopped.join() === "notFound"));
  check("the Dashboard names today's session with what waits", of("dashboard").every((row) => row.stopped.length === 0 && /data-prepare-today/.test(row.output) && row.output.includes(`/teacher/sessions/${today.id}`)), json(of("dashboard").map((row) => row.stopped)));

  const performance = await loadPerformance(prisma, [{ centerId: s.at.id, student: { centerId: s.at.id, studentProfileId: record.id, userId: child.id }, zone: TZ, name: "x", workspace: false }], now);
  check("Performance counts only what was checked, and mixes it with no score", sameJson(performance.notebook, { done: 0, partly: 1, notDone: 0, checked: 1 }) && performance.homework.last.length === 0 && performance.homework.comparison === null, json(performance.notebook));
}

async function before(w: FamilyWorld) {
  console.log("\nBefore this session");
  const s = await lesson(w, "prep");
  const last = await s.session(s.mine.id, s.teacher.id, -7, { status: "COMPLETED", closedAt: at(-6) });
  const today = await s.session(s.mine.id, s.teacher.id, 0);
  const [amal, basel, carla] = [await s.student("Amal"), await s.student("Basel"), await s.student("Carla")];
  for (const record of [amal, basel]) await s.enrol(record, s.mine.id);
  const read = (assessments = true, floor: Date | null = null, teacherUserId = s.teacher.id) => beforeSession(prisma, { centerId: s.at.id, sessionId: today.id, teacherUserId, assessments, floor, now: NOW });
  check("with nothing to say there is no card", (await read()) === null);
  await s.attend(last, amal, "PRESENT");
  await s.attend(last, basel, "ABSENT");
  await s.attend(last, carla, "ABSENT");
  const membership = await prisma.membership.findFirstOrThrow({ where: { centerId: s.at.id, userId: s.teacher.id } });
  const homework = (title: string, deadline: Date, more: Partial<Prisma.AssessmentUncheckedCreateInput> = {}) =>
    prisma.assessment.create({
      data: scopedData(s.at.id, { classGroupId: s.mine.id, sessionId: last.id, teacherMembershipId: membership.id, type: "HOMEWORK", status: "PUBLISHED", title, deadline, createdByUserId: s.teacher.id, updatedByUserId: s.teacher.id, publishedAt: at(-7), ...more } as Prisma.AssessmentUncheckedCreateInput),
    });
  const online = await homework("Online one", at(-1));
  await homework("Still open", at(2));
  await prisma.assessmentAttempt.create({ data: scopedData(s.at.id, { assessmentId: online.id, studentProfileId: amal.id, startedAt: at(-3), lastSeenAt: at(-3), submittedAt: at(-3), finalisedBy: "STUDENT" as const, gradingStatus: "PENDING" as const }) });
  const card = await read();
  check("who was absent last time, of those still in the class", sameJson(card?.absent.map((row) => row.firstName), ["Basel"]), json(card?.absent));
  check("who did not do the last online homework that closed; one still open is not said", card?.online?.title === "Online one" && sameJson(card.online.missing.map((row) => row.firstName), ["Basel"]), json(card?.online));
  check("essays that wait for a mark", card?.essays === 1 && card.homework === null);
  const plain = await read(false);
  check("without the right to exams, the absences only", plain?.online === null && plain.essays === 0 && plain.absent.length === 1);
  check("nothing older than the teacher's own window", (await read(false, day(-3))) === null);
  check("and nothing for another teacher", (await read(true, null, s.colleague.id)) === null);
  const [mine, theirs] = [await sessionsToPrepare(prisma, s.at.id, s.teacher.id, day(0)), await sessionsToPrepare(prisma, s.at.id, s.colleague.id, day(0))];
  check("the Dashboard asks about the teacher's own sessions of today", sameJson(mine.map((row) => row.id), [today.id]) && theirs.length === 0);
}

// ── 5. How it is put together ───────────────────────────────────────────────

function wiring() {
  console.log("\nHow it is put together");
  const views = ["components/shared/homework-ticks.tsx", "components/shared/notebook-cards.tsx", "components/student/notebook-homework.tsx"].map(read);
  check("no screen turns a missing answer into one", views.every((source) => !/\?\? "(DONE|PARTLY|NOT_DONE)"/.test(source)) && /item\.mark \?\? "none"/.test(views[2]!));
  for (const locale of ["en", "ar"] as const) {
    const { marks } = (JSON.parse(read(`messages/${locale}.json`)) as { NotebookHomework: { marks: Record<string, string> } }).NotebookHomework;
    check(`four different words in ${locale}`, new Set(Object.values(marks)).size === 4 && Object.keys(marks).length === 4);
  }
  const migration = read("prisma/migrations/20270108090000_add1_notebook_homework/migration.sql").replace(/^--.*$/gm, "");
  check(
    "the migration gives Check homework to the Owner and the Manager of every existing branch, never over a choice already made, and closes both tables to the public roles",
    /INSERT INTO "PermissionGrant"[\s\S]*'homework\.check', true[\s\S]*'BRANCH'[\s\S]*ON CONFLICT \("centerId", "role", "action"\) DO NOTHING/.test(migration) &&
      ["NotebookHomework", "NotebookHomeworkMark"].every((table) => migration.includes(`ALTER TABLE "${table}" ENABLE ROW LEVEL SECURITY`)) && !/DROP |UPDATE |DELETE FROM/.test(migration.replace(/ON (DELETE|UPDATE)/g, "")),
  );
  // ADD2 (decision 1): a tick of Not done tells the student's parents — the only notice there is here.
  const notified = read("lib/db/notebook-homework.ts").replace(/\/\*[\s\S]*?\*\//g, "").match(/\w*notif\w*\(|sendEmail|createNotice/gi);
  check("nothing is sent when it is given; a tick writes one kind of notice, for a parent", sameJson(notified, ["notifyNotebookNotDone("]), json(notified));
  check("CI runs this gate", read(".github/workflows/ci.yml").includes("npm run check:homework"));
}

try {
  rule();
  await kept();
  wiring();
  await withFamilyWorld(prisma, STEM, async (w) => {
    // One part that breaks does not hide the answers of the others.
    for (const part of [giveAndCheck, together, who, workspace, before, pages]) {
      await part(w).catch((error: unknown) => check(`${part.name} ran to its end`, false, error instanceof Error ? (error.stack ?? "") : String(error)));
    }
  });
  await notebookNoticeCases(prisma, check);
} catch (error) {
  failures += 1;
  console.error(error);
} finally {
  await closeRealActions();
  await prisma.$disconnect();
}

console.log(failures === 0 ? "\nAll homework checks passed." : `\n${failures} homework check(s) failed.`);
process.exit(failures === 0 ? 0 : 1);
