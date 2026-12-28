/**
 * AA14's request cases (D-AA14-6 … D-AA14-20), run by `check:approvals`:
 * `branchHoursCases` (U2 — the hours rule, the settings writers, a teacher
 * refused, staff warned, nothing cancelled), `roomAvailabilityCases` (U3 — free
 * or busy and nothing else, one source with the approver's own check) and
 * `requestOfferCases` (U4 — when the branch changes a request the teacher
 * confirms: accept, no longer free, decline, withdraw, expiry on read). Each
 * makes its own throwaway branches on an injected clock and removes them, pass
 * or fail.
 */
import { join } from "node:path";

import type { PrismaClient, Role } from "@prisma/client";

import {
  closedIntervals,
  dayHoursError,
  hoursOn,
  hoursTimeOptions,
  outsideDay,
  outsideHoursConflicts,
  sharedHours,
  type BranchHoursBook,
  type DayHours,
} from "../../lib/branch-hours.ts";
import {
  branchHoursFor,
  branchHoursSettings,
  branchHoursView,
  deleteSpecialDay,
  outsideHours,
  repeatSpecialDay,
  saveSpecialDays,
  saveWeeklyHours,
  updateSpecialDay,
} from "../../lib/db/branch-hours.ts";
import { pendingApprovalCounts } from "../../lib/db/approval-counts.ts";
import { forbiddenAuditKey } from "../../lib/db/audit-row.ts";
import { createClassWithSessions, createOneOffSession } from "../../lib/db/class-sessions.ts";
import { notify } from "../../lib/db/notifications.ts";
import { ownPendingRequests } from "../../lib/db/own-requests.ts";
import { requestPlaceRefusal } from "../../lib/db/request-checks.ts";
import {
  acceptOffer,
  answerClassRequest,
  answerRescheduleRequest,
  answerSessionRequest,
  declineOffer,
  expireOffersAt,
  withdrawOffer,
} from "../../lib/db/request-offers.ts";
import { roomAvailability, type AvailabilityRequest } from "../../lib/db/room-availability.ts";
import { fileScheduleRequest, withdrawChangeRequest } from "../../lib/db/schedule-requests.ts";
import { changeSessionHours } from "../../lib/db/session-hours.ts";
import { rescheduleSession } from "../../lib/db/sessions.ts";
import { scopedData, scopedWhere } from "../../lib/db/tenant-scope.ts";
import { LIMITS } from "../../lib/limits.ts";
import { normalizeRoomPair } from "../../lib/rooms.ts";
import {
  TEACHER_CONFIRM_DAYS,
  classRequestChanges,
  offerExpired,
  readRequestOffer,
  requestStatusKey,
  rescheduleRequestChanges,
  sessionRequestChanges,
  teacherConfirmDays,
} from "../../lib/request-offers.ts";
import { dateKey, dayMarker, zonedDateTimeToUtc } from "../../lib/scheduling.ts";
import { classRequestPayload, readClassRequest, readSessionRequest, sessionRequestPayload } from "../../lib/teacher-requests.ts";
import { deleteAuditRows } from "./audit-maintenance.ts";
import { sameJson } from "./same-json.ts";
import { readSource } from "./source.ts";

type Check = (name: string, passed: boolean, detail?: string) => void;

const TZ = "Africa/Cairo";
/** "Now" for every case: Wednesday 10 March 2027, 09:00 in Cairo. */
const TODAY = "2027-03-10";
const at = (key: string, hours: number, minutes = 0) => zonedDateTimeToUtc(key, hours * 60 + minutes, TZ);
const NOW = at(TODAY, 9);
const DAY_MS = 24 * 60 * 60 * 1000;
const PREFIX = "aa14-cases-";
const ROOT = join(import.meta.dirname, "..", "..");
const read = (path: string) => readSource(join(ROOT, path));
const all = () => true;

async function cleanup(prisma: PrismaClient): Promise<void> {
  const centers = await prisma.center.findMany({ where: { slug: { startsWith: PREFIX } }, select: { id: true, organizationId: true } });
  const ids = centers.map((center) => center.id);
  if (ids.length > 0) {
    await deleteAuditRows(prisma, { centerId: { in: ids } });
    await prisma.notification.deleteMany({ where: { centerId: { in: ids } } });
    await prisma.center.deleteMany({ where: { id: { in: ids } } });
    await prisma.organization.deleteMany({ where: { id: { in: centers.map((center) => center.organizationId) } } });
  }
  await prisma.user.deleteMany({ where: { email: { startsWith: PREFIX } } });
}

async function withCleanup(prisma: PrismaClient, title: string, run: () => Promise<void>): Promise<void> {
  console.log(`\n${title}`);
  await cleanup(prisma);
  try {
    await run();
  } finally {
    await cleanup(prisma);
  }
}

const makeCenter = (prisma: PrismaClient, tag: string) =>
  prisma.center.create({
    data: { slug: `${PREFIX}${tag}`, name: `${PREFIX}${tag}`, organization: { create: { name: `${PREFIX}${tag}` } }, settings: { create: { timezone: TZ } } },
  });

const makeUser = (prisma: PrismaClient, tag: string) =>
  prisma.user.create({ data: { firstName: "Acc", lastName: tag, email: `${PREFIX}${tag}@kayedu.test`, locale: "en" } });

async function makeMember(prisma: PrismaClient, centerId: string, tag: string, role: Role) {
  const user = await makeUser(prisma, tag);
  await prisma.membership.create({ data: scopedData(centerId, { userId: user.id, role, joinedAt: new Date(), firstName: "Here", lastName: tag }) });
  return user;
}

const makeRoom = (prisma: PrismaClient, centerId: string, name: string, capacity: number, active = true) =>
  prisma.room.create({ data: scopedData(centerId, { name, capacity, active }) });

/** Wednesdays 11:00–13:00 from today to 28 April (8 sessions), 120 EGP, the branch takes 25 %. */
async function makeClass(prisma: PrismaClient, centerId: string, teacherId: string, roomId: string, actorUserId: string) {
  const made = await createClassWithSessions(
    prisma,
    centerId,
    {
      teacherId,
      subjectId: null,
      gradeId: null,
      educationSystemId: null,
      roomId,
      extraRoomIds: [],
      price: 12_000,
      centerShareType: "PERCENTAGE",
      centerShareValue: 25,
      lateThresholdMinutes: 15,
      acceptsNewStudents: true,
      requiresConfirmation: false,
      startDate: dayMarker(TODAY),
      endDate: dayMarker("2027-04-30"),
      slots: [{ dayOfWeek: 3, startTime: "11:00", endTime: "13:00" }],
    },
    { confirmConflicts: false, actorUserId, now: NOW },
  );
  if (!made.ok) throw new Error(JSON.stringify(made));
  return made.classGroupId;
}

const errorOf = (result: { ok: boolean } | { ok: false; error: string }) => ("error" in result ? result.error : "ok");

async function refusedByDatabase(run: () => Promise<unknown>): Promise<boolean> {
  try {
    await run();
    return false;
  } catch {
    return true;
  }
}

/** Sat–Thu 10:00–22:00, Friday 14:00–22:00. */
const WEEK = [0, 1, 2, 3, 4, 5, 6].map((dayOfWeek) => ({ dayOfWeek, closed: false, opensAt: dayOfWeek === 5 ? "14:00" : "10:00", closesAt: "22:00" }));
const CLOSED: DayHours = { closed: true, opensAt: null, closesAt: null };
const open = (opensAt: string, closesAt: string): DayHours => ({ closed: false, opensAt, closesAt });

// ── U2: opening hours ───────────────────────────────────────────────────────

export function branchHoursCases(prisma: PrismaClient, check: Check): Promise<void> {
  return withCleanup(prisma, "AA14 (U2): branch opening hours", async () => {
    // ── The rule ──
    const book: BranchHoursBook = { weekly: WEEK, exceptions: [{ date: "2027-03-12", ...CLOSED }, { date: "2027-03-17", ...open("12:00", "16:00") }] };
    check(
      "U2: a special day wins over its weekday; no rows at all = no hours set",
      sameJson(hoursOn(book, "2027-03-19"), open("14:00", "22:00")) &&
        sameJson(hoursOn(book, "2027-03-12"), CLOSED) &&
        sameJson(hoursOn(book, "2027-03-17"), open("12:00", "16:00")) &&
        hoursOn({ weekly: [], exceptions: [] }, "2027-03-17") === null,
    );
    check(
      "U2: a time is inside only when it starts and ends within the hours; the edges count as inside",
      outsideDay(open("10:00", "22:00"), "10:00", "22:00") === null &&
        outsideDay(open("10:00", "22:00"), "09:45", "11:00") !== null &&
        outsideDay(open("10:00", "22:00"), "21:30", "22:15") !== null &&
        outsideDay(CLOSED, "12:00", "13:00")?.closed === true &&
        outsideDay(null, "03:00", "04:00") === null,
    );
    check(
      "U2: 15-minute steps, close after open, no overnight hours; 23:59 is the last closing time",
      dayHoursError(open("10:00", "22:00")) === null && dayHoursError(open("10:07", "22:00")) === "hoursStep" && dayHoursError(open("22:00", "02:00")) === "hoursRange" &&
        dayHoursError({ closed: false, opensAt: "10:00", closesAt: null }) === "hoursRequired" && dayHoursError(CLOSED) === null &&
        dayHoursError(open("18:00", "23:59")) === null && hoursTimeOptions("closes").at(-1) === "23:59" && hoursTimeOptions("opens").length === 96,
    );
    check(
      "U2: a weekly slot needs the hours every one of its dates shares; one closed date closes it",
      sameJson(sharedHours([open("10:00", "22:00"), open("12:00", "20:00"), null]), open("12:00", "20:00")) && sharedHours([open("10:00", "22:00"), CLOSED])?.closed === true && sharedHours([null]) === null,
    );
    check(
      "U2: the times outside are what the time picker greys out",
      sameJson(closedIntervals(open("10:00", "22:00")).map((row) => [row.startTime, row.endTime, row.tone]), [["00:00", "10:00", "closed"], ["22:00", "23:59", "closed"]]) &&
        closedIntervals(null).length === 0 && closedIntervals(CLOSED).length === 1,
    );
    const lines = outsideHoursConflicts({ weekly: WEEK, exceptions: [{ date: "2027-03-26", ...CLOSED }] }, ["2027-03-12", "2027-03-19", "2027-03-26"].map((day) => ({ day, startTime: "09:00", endTime: "10:00" })));
    check(
      "U2: a class's weekly slot is one line however many dates; a special day speaks for itself",
      lines.length === 2 && lines[0].type === "hours" && lines[0].dates === 2 && lines[1].date === "2027-03-26" && lines[1].hours?.closed === true,
      JSON.stringify(lines),
    );

    // ── A branch with no hours: nothing is refused, nothing warns ──
    const center = await makeCenter(prisma, "hours");
    const other = await makeCenter(prisma, "hours-other");
    const centerId = center.id;
    const manager = await makeMember(prisma, centerId, "hours-manager", "MANAGER");
    const teacher = await makeMember(prisma, centerId, "hours-teacher", "TEACHER");
    const room = await makeRoom(prisma, centerId, "Room 1", 24);
    const spare = await makeRoom(prisma, centerId, "Room 2", 24);
    const classGroupId = await makeClass(prisma, centerId, teacher.id, room.id, manager.id);
    const actor = (confirmed = false) => ({ actorUserId: manager.id, confirmed, locale: "en", now: NOW });
    const oneOff = (date: string, startTime: string, endTime: string, confirmConflicts: boolean, title = "Extra") =>
      createOneOffSession(
        prisma,
        centerId,
        { teacherId: teacher.id, roomId: spare.id, extraRoomIds: [], date: dayMarker(date), startTime, endTime, title, subjectId: null, gradeId: null, price: 0, centerShareType: "FIXED", centerShareValue: 0 },
        { confirmConflicts, actorUserId: manager.id, now: NOW },
      );
    const early = await oneOff("2027-03-13", "06:00", "07:00", false);
    check(
      "U2: every branch starts with no hours, and none means no restriction — for a teacher or for staff",
      early.ok && (await branchHoursFor(prisma, centerId, dayMarker("2027-03-13"))) === null && (await branchHoursView(prisma, centerId, NOW)) === null &&
        (await requestPlaceRefusal(prisma, centerId, { date: "2027-03-13", startTime: "03:00", endTime: "04:00" }, NOW)) === null,
    );

    // ── Saving the week ──
    const warned = await saveWeeklyHours(prisma, centerId, WEEK, actor());
    check(
      "U2: hours that leave an existing session outside are not saved at once: it is listed with its date, time, class and teacher",
      !warned.ok && warned.error === "sessionsOutsideHours" && warned.total === 1 && warned.sessions[0].date === "2027-03-13" && warned.sessions[0].startTime === "06:00" &&
        warned.sessions[0].teacher === "Here hours-teacher" && (await prisma.branchWeeklyHours.count({ where: { centerId } })) === 0,
      JSON.stringify(warned),
    );
    const before = await prisma.session.findMany({ where: { centerId }, orderBy: { id: "asc" } });
    const saved = await saveWeeklyHours(prisma, centerId, WEEK, actor(true));
    const after = await prisma.session.findMany({ where: { centerId }, orderBy: { id: "asc" } });
    check("U2: \"Save anyway\" saves the week (seven rows) and touches no session", saved.ok && (await prisma.branchWeeklyHours.count({ where: { centerId } })) === 7 && JSON.stringify(before) === JSON.stringify(after));
    check(
      "U2: a week with a day missing, or a bad range, is refused",
      errorOf(await saveWeeklyHours(prisma, centerId, WEEK.slice(1), actor(true))) === "invalidHours" &&
        errorOf(await saveWeeklyHours(prisma, centerId, WEEK.map((row) => (row.dayOfWeek === 2 ? { ...row, closesAt: "09:00" } : row)), actor(true))) === "invalidHours",
    );
    check(
      "U2: the hours are one branch's: another has none",
      sameJson(await branchHoursFor(prisma, centerId, dayMarker("2027-03-12")), open("14:00", "22:00")) && (await branchHoursFor(prisma, other.id, dayMarker("2027-03-12"))) === null,
    );
    check(
      "U2: the database holds the shape too — close after open, a closed day without times, one row a day",
      (await refusedByDatabase(() => prisma.branchWeeklyHours.updateMany({ where: { centerId, dayOfWeek: 1 }, data: { opensAt: "20:00", closesAt: "10:00" } }))) &&
        (await refusedByDatabase(() => prisma.branchWeeklyHours.updateMany({ where: { centerId, dayOfWeek: 1 }, data: { closed: true } }))) &&
        (await refusedByDatabase(() => prisma.branchWeeklyHours.create({ data: { centerId, dayOfWeek: 1, closed: true } }))) &&
        (await refusedByDatabase(() => prisma.branchHoursException.create({ data: { centerId, date: dayMarker("2027-06-01"), closed: true, note: "x".repeat(121) } }))),
    );

    // ── Special days ──
    const asked = await saveSpecialDays(prisma, centerId, { dates: ["2027-03-24"], ...CLOSED, note: "Exams week" }, actor());
    check(
      "U2: closing one date lists the class's session on it, and only that day's",
      !asked.ok && asked.error === "sessionsOutsideHours" && asked.total === 1 && asked.sessions[0].date === "2027-03-24" && asked.sessions[0].hours.closed,
      JSON.stringify(asked),
    );
    await saveSpecialDays(prisma, centerId, { dates: ["2027-03-24"], ...CLOSED, note: "Exams week" }, actor(true));
    const onClosedDay = await prisma.session.findFirstOrThrow({ where: { centerId, classGroupId, date: dayMarker("2027-03-24") } });
    check("U2: a \"Closed\" day cancels nothing — the session stays scheduled (a holiday is what cancels)", onClosedDay.status === "SCHEDULED" && onClosedDay.holidayId === null);
    const ramadan = await saveSpecialDays(prisma, centerId, { dates: ["2027-03-13", "2027-03-14"], ...open("12:00", "18:00"), note: null, repeatNextWeek: true }, actor(true));
    const dates = async () => (await branchHoursSettings(prisma, centerId, NOW)).upcoming.map((row) => row.date);
    check(
      "U2: several dates at once, and \"Repeat for next week\" adds the same days seven days on",
      ramadan.ok && ramadan.saved === 4 && sameJson(await dates(), ["2027-03-13", "2027-03-14", "2027-03-20", "2027-03-21", "2027-03-24"]),
      JSON.stringify(await dates()),
    );
    const rows = (await branchHoursSettings(prisma, centerId, NOW)).upcoming;
    const edited = await updateSpecialDay(prisma, centerId, rows[0].id, { date: "2027-03-15", ...open("13:00", "17:00"), note: null }, actor(true));
    const taken = await updateSpecialDay(prisma, centerId, rows[1].id, { date: "2027-03-15", ...CLOSED, note: null }, actor(true));
    const repeated = await repeatSpecialDay(prisma, centerId, rows[1].id, actor(true));
    const removed = await deleteSpecialDay(prisma, centerId, rows[1].id, actor(true));
    check(
      "U2: a special day is edited, repeated and deleted; one date never holds two",
      edited.ok && errorOf(taken) === "duplicateDate" && repeated.ok && removed.ok && sameJson(await dates(), ["2027-03-15", "2027-03-20", "2027-03-21", "2027-03-24"]),
      JSON.stringify([errorOf(edited), errorOf(taken), errorOf(repeated), errorOf(removed), await dates()]),
    );
    check(
      "U2: never a past date, never another branch's row, never a note over 120 characters",
      errorOf(await saveSpecialDays(prisma, centerId, { dates: ["2027-03-09"], ...CLOSED, note: null }, actor(true))) === "invalidDates" &&
        errorOf(await deleteSpecialDay(prisma, other.id, rows[2].id, actor(true))) === "notFound" &&
        errorOf(await saveSpecialDays(prisma, centerId, { dates: ["2027-05-01"], ...CLOSED, note: "x".repeat(121) }, actor(true))) === "noteTooLong",
    );
    const audits = await prisma.auditLog.findMany({ where: { centerId, action: { startsWith: "branch.hours." } } });
    check(
      "U2: every save is audited — the week, and each special day created, changed and removed — with dates and times only",
      ["branch.hours.update", "branch.hours.exception.create", "branch.hours.exception.update", "branch.hours.exception.delete"].every((action) => audits.some((row) => row.action === action)) &&
        audits.every((row) => row.actorUserId === manager.id && forbiddenAuditKey(row.before) === null && forbiddenAuditKey(row.after) === null) &&
        !JSON.stringify(audits).includes("Exams"),
    );

    // ── Teachers are refused ──
    const friday = await requestPlaceRefusal(prisma, centerId, { date: "2027-03-12", startTime: "11:00", endTime: "12:00" }, NOW);
    check(
      "U2: a teacher's session outside the hours is refused, the day and its hours named; inside them it is not",
      friday?.error === "outsideBranchHours" && friday.day === "2027-03-12" && sameJson(friday.hours, open("14:00", "22:00")) &&
        (await requestPlaceRefusal(prisma, centerId, { date: "2027-03-12", startTime: "14:00", endTime: "16:00" }, NOW)) === null,
      JSON.stringify(friday),
    );
    const weekly = (dayOfWeek: number, startTime: string, endTime: string, startDate = "2027-03-17") => ({ slots: [{ dayOfWeek, startTime, endTime }], startDate, endDate: "2027-04-07" });
    const closedWithin = await requestPlaceRefusal(prisma, centerId, weekly(3, "15:00", "16:00"), NOW);
    check(
      "U2: a teacher's class is checked on every date of its period — one closed Wednesday refuses it, and is the day named",
      closedWithin?.error === "outsideBranchHours" && closedWithin.day === "2027-03-24" && closedWithin.hours.closed &&
        (await requestPlaceRefusal(prisma, centerId, weekly(3, "15:00", "16:00", "2027-03-25"), NOW)) === null &&
        (await requestPlaceRefusal(prisma, centerId, weekly(1, "21:30", "22:30"), NOW))?.error === "outsideBranchHours",
      JSON.stringify(closedWithin),
    );
    await prisma.holiday.create({ data: scopedData(centerId, { date: dayMarker("2027-03-24") }) });
    check("U2: …a date that is a holiday is left out: no session is made there", (await requestPlaceRefusal(prisma, centerId, weekly(3, "15:00", "16:00"), NOW)) === null);
    const next = await prisma.session.findFirstOrThrow({ where: { centerId, classGroupId, date: dayMarker("2027-03-17") } });
    const move = (startTime: string, endTime: string) =>
      fileScheduleRequest(prisma, {
        centerId,
        teacherUserId: teacher.id,
        actor: { kind: "teacher" },
        request: { type: "RESCHEDULE_SESSION", details: { sessionId: next.id, date: "2027-03-19", startTime, endTime, reason: null } },
        now: NOW,
      });
    const badMove = await move("11:00", "13:00");
    check("U2: a teacher's reschedule outside the hours is refused, and nothing is filed", errorOf(badMove) === "outsideBranchHours" && (await prisma.changeRequest.count({ where: { centerId } })) === 0);
    for (const file of ["app/[locale]/(teacher)/teacher/centers/actions.ts", "app/[locale]/(teacher)/teacher/classes/actions.ts", "app/[locale]/(teacher)/teacher/sessions/actions.ts", "lib/db/assistant-requests.ts", "lib/db/schedule-requests.ts"]) {
      check(`U2: ${file} asks the one place-and-hours rule before a request is filed`, /requestPlaceRefusal\(/.test(read(file)));
    }

    // ── Staff are warned, never refused ──
    const unconfirmed = await oneOff("2027-03-12", "11:00", "12:00", false);
    const confirmed = await oneOff("2027-03-12", "11:00", "12:00", true);
    const confirmAudit = confirmed.ok ? await prisma.auditLog.findFirst({ where: { centerId, action: "schedule.conflict.confirm", entityId: confirmed.sessionId } }) : null;
    check(
      "U2: staff outside the hours get the amber \"I understand\" (never a refusal), and the audit row says outsideHours",
      !unconfirmed.ok && unconfirmed.error === "conflictsNeedConfirmation" && "conflicts" in unconfirmed && unconfirmed.conflicts.every((row) => row.type === "hours") &&
        sameJson(unconfirmed.conflicts[0].hours, open("14:00", "22:00")) && confirmed.ok && (confirmAudit?.after as { outsideHours?: boolean } | null)?.outsideHours === true,
      JSON.stringify(unconfirmed),
    );
    const inside = await oneOff("2027-03-12", "15:00", "16:00", false, "Inside");
    check("U2: inside the hours there is no warning", inside.ok, JSON.stringify(inside));
    const fridays = {
      teacherId: teacher.id, subjectId: null, gradeId: null, educationSystemId: null, roomId: spare.id, extraRoomIds: [], price: 10_000,
      centerShareType: "PERCENTAGE" as const, centerShareValue: 20, lateThresholdMinutes: 10, acceptsNewStudents: true, requiresConfirmation: false,
      startDate: dayMarker("2027-03-19"), endDate: dayMarker("2027-04-09"), slots: [{ dayOfWeek: 5, startTime: "09:00", endTime: "10:00" }],
    };
    const classWarned = await createClassWithSessions(prisma, centerId, fridays, { confirmConflicts: false, actorUserId: manager.id, now: NOW });
    const classSaved = await createClassWithSessions(prisma, centerId, fridays, { confirmConflicts: true, actorUserId: manager.id, now: NOW });
    check(
      "U2: a class outside the hours warns once for its slot, and once confirmed gets every session — hours never skip one",
      !classWarned.ok && classWarned.error === "conflictsNeedConfirmation" && "conflicts" in classWarned && classWarned.conflicts.length === 1 && classWarned.conflicts[0].dates === 4 &&
        classSaved.ok && (await prisma.session.count({ where: { centerId, classGroupId: classSaved.classGroupId } })) === 4,
      JSON.stringify(classWarned),
    );
    const target = inside.ok ? inside.sessionId : "";
    const late = (confirmConflicts: boolean) =>
      changeSessionHours(prisma, { centerId, actorUserId: manager.id, mayVoidPayments: true }, target, { startTime: "13:30", endTime: "16:00" }, { confirmConflicts, locale: "en", now: NOW });
    const lateWarned = await late(false);
    const movedOut = await rescheduleSession(prisma, centerId, target, { date: dayMarker("2027-03-19"), startTime: "13:00", endTime: "14:00" }, "WARN", "en", { confirmConflicts: false, actorUserId: manager.id, now: NOW });
    check(
      "U2: Change hours and Reschedule warn the same way",
      errorOf(lateWarned) === "conflictsNeedConfirmation" && errorOf(movedOut) === "conflictsNeedConfirmation" && (await late(true)).ok,
      `${errorOf(lateWarned)} ${errorOf(movedOut)}`,
    );
    check(
      "U2: `outsideHours` answers one time on one date, and a public view carries no note",
      (await outsideHours(prisma, centerId, dayMarker("2027-03-24"), "12:00", "13:00"))?.closed === true && (await outsideHours(prisma, centerId, dayMarker("2027-03-25"), "12:00", "13:00")) === null &&
        !JSON.stringify(await branchHoursView(prisma, centerId, NOW)).includes("note"),
    );
    const none = await saveWeeklyHours(prisma, centerId, null, actor(true));
    check("U2: removing the week leaves only the special days", none.ok && (await branchHoursFor(prisma, centerId, dayMarker("2027-03-26"))) === null && (await branchHoursFor(prisma, centerId, dayMarker("2027-03-24")))?.closed === true);
  });
}

// ── U3: what is free while a teacher asks ───────────────────────────────────

const AVAILABILITY_KEYS = new Set([
  // BUG2 (note 2): when a busy room is free again — a row of the teacher's own proposal and a time, nothing else.
  "free", "row", "dayOfWeek", "from", "chosen", "nowMinutes",
  "rooms", "roomIds", "name", "capacity", "busy", "dates", "of", "taken", "takenByDay", "hours", "hoursByDay", "confirmDays", "startTime", "endTime", "tone", "closed", "opensAt", "closesAt",
]);

function keysOf(value: unknown, out = new Set<string>()): Set<string> {
  if (Array.isArray(value)) for (const entry of value) keysOf(entry, out);
  else if (value !== null && typeof value === "object") {
    for (const [key, entry] of Object.entries(value)) {
      out.add(key);
      keysOf(entry, out);
    }
  }
  return out;
}

export function roomAvailabilityCases(prisma: PrismaClient, check: Check): Promise<void> {
  return withCleanup(prisma, "AA14 (U3): a teacher sees what is free while they ask", async () => {
    const center = await makeCenter(prisma, "rooms");
    const other = await makeCenter(prisma, "rooms-other");
    const centerId = center.id;
    const manager = await makeMember(prisma, centerId, "rooms-manager", "MANAGER");
    const holder = await makeMember(prisma, centerId, "rooms-holder", "TEACHER");
    const asker = await makeMember(prisma, centerId, "rooms-asker", "TEACHER");
    const [one, two, three] = [await makeRoom(prisma, centerId, "Room 1", 24), await makeRoom(prisma, centerId, "Room 2", 30), await makeRoom(prisma, centerId, "Room 3", 10)];
    await makeRoom(prisma, centerId, "Old room", 50, false);
    await makeRoom(prisma, other.id, "Elsewhere", 99);
    await prisma.roomLink.create({ data: scopedData(centerId, normalizeRoomPair(one.id, two.id)!) });
    const classGroupId = await makeClass(prisma, centerId, holder.id, one.id, manager.id);
    const next = await prisma.session.findFirstOrThrow({ where: { centerId, classGroupId, date: dayMarker("2027-03-17") } });

    const look = (request: AvailabilityRequest | null, more: { chosen?: string[]; teacherUserId?: string; checkTimes?: boolean } = {}) =>
      roomAvailability(prisma, centerId, request, { chosenRoomIds: more.chosen, teacherUserId: more.teacherUserId ?? asker.id, checkTimes: more.checkTimes ?? true, now: NOW });
    const busy = (answer: Awaited<ReturnType<typeof look>>) => Object.fromEntries(answer.rooms.map((room) => [room.name, room.busy ? `${room.busy.dates}/${room.busy.of}` : null]));
    const session = (startTime: string, endTime: string, date = "2027-03-17") => ({ kind: "session" as const, date, startTime, endTime });

    const clash = await look(session("12:00", "14:00"), { chosen: [one.id] });
    check(
      "U3: the branch's active rooms and its linked pair, each Free or Busy with its seats — a pair is busy when either room is",
      sameJson(busy(clash), { "Room 1": "1/1", "Room 2": "0/1", "Room 3": "0/1", "Room 2 + Room 1": "1/1" }) &&
        clash.rooms.find((room) => room.name === "Room 2 + Room 1")?.capacity === 54 && clash.rooms.find((room) => room.name === "Room 1")?.capacity === 24,
      JSON.stringify(clash.rooms),
    );
    check("U3: an inactive room and another branch's are not listed", !clash.rooms.some((room) => /Old|Elsewhere/.test(room.name)));
    check("U3: the chosen room's taken times that day mark the time picker", clash.taken.length === 1 && clash.taken[0].startTime === "11:00" && clash.taken[0].endTime === "13:00");
    check("U3: next to it, not over it, is free", (await look(session("13:00", "14:00"))).rooms.every((room) => room.busy?.dates === 0));

    // ── Privacy ──
    const everything = JSON.stringify([clash, await look({ kind: "class", slots: [{ dayOfWeek: 3, startTime: "12:00", endTime: "14:00" }], startDate: "2027-03-17", endDate: "2027-04-07" }, { chosen: [one.id] })]);
    const unknown = [...keysOf(JSON.parse(everything))].filter((key) => !AVAILABILITY_KEYS.has(key));
    check(
      "U3: free or busy and nothing else — no class, session, teacher, student or count of anything but the teacher's own dates",
      unknown.length === 0 && ![classGroupId, next.id, holder.id, "rooms-holder"].some((secret) => everything.includes(secret)),
      unknown.join(", "),
    );

    // ── A class: how many of its dates ──
    const weekly = { kind: "class" as const, slots: [{ dayOfWeek: 3, startTime: "12:00", endTime: "14:00" }], startDate: "2027-03-17", endDate: "2027-04-07" };
    const four = busy(await look(weekly));
    await prisma.session.updateMany({ where: { centerId, classGroupId, date: dayMarker("2027-03-24") }, data: { status: "CANCELLED" } });
    const three4 = busy(await look(weekly));
    check("U3: a class counts the dates a room is taken on (\"Busy on 3 of 4 dates\"); a cancelled session frees its room", four["Room 1"] === "4/4" && three4["Room 1"] === "3/4" && three4["Room 3"] === "0/4", JSON.stringify([four, three4]));

    // ── The teacher's own session, and nobody else's, is left out of a move ──
    const own = busy(await look({ ...session("12:00", "14:00"), ownSessionId: next.id }, { teacherUserId: holder.id }));
    const notOwn = busy(await look({ ...session("12:00", "14:00"), ownSessionId: next.id }));
    check("U3: moving their own session, its own room is free to them; naming another teacher's session changes nothing", own["Room 1"] === "0/1" && notOwn["Room 1"] === "1/1", JSON.stringify([own, notOwn]));

    // ── One source with the approver's own check ──
    const book = (roomId: string) =>
      createOneOffSession(
        prisma,
        centerId,
        { teacherId: asker.id, roomId, extraRoomIds: [], date: dayMarker("2027-03-17"), startTime: "12:00", endTime: "14:00", title: "Asked", subjectId: null, gradeId: null, price: 0, centerShareType: "FIXED", centerShareValue: 0 },
        { confirmConflicts: false, actorUserId: manager.id, now: NOW },
      );
    const inBusy = await book(one.id);
    const inFree = await book(three.id);
    check(
      "U3: \"Busy\" is what the branch's own conflict check says, and \"Free\" is a room it saves without one",
      !inBusy.ok && inBusy.error === "conflictsNeedConfirmation" && "conflicts" in inBusy && inBusy.conflicts.some((row) => row.type === "room" && row.roomId === one.id) && inFree.ok &&
        busy(await look(session("12:00", "14:00")))["Room 3"] === "1/1",
      JSON.stringify([errorOf(inBusy), errorOf(inFree)]),
    );
    const source = read("lib/db/room-availability.ts");
    check("U3: …because both read loadSessionOccupancy, and nothing here queries a room's sessions itself", /loadSessionOccupancy\(/.test(source) && (source.match(/\.session\.find/g) ?? []).length === 1 && /ownSession[\s\S]*?teacherId: teacherUserId/.test(source));

    // ── A wish may be busy; the hours show; the limit ──
    check("U3: a busy room may still be wished for; a room of another branch may not", (await requestPlaceRefusal(prisma, centerId, { ...session("12:00", "14:00"), preferredRoomId: one.id }, NOW)) === null && (await requestPlaceRefusal(prisma, other.id, { ...session("12:00", "14:00"), preferredRoomId: one.id }, NOW))?.error === "roomNotFound");
    await saveWeeklyHours(prisma, centerId, WEEK, { actorUserId: manager.id, confirmed: true, locale: "en", now: NOW });
    const withHours = await look(session("", "", "2027-03-19"));
    check("U3: the day's opening hours come with it, before a time is chosen — and no room is marked yet", sameJson(withHours.hours, open("14:00", "22:00")) && withHours.rooms.every((room) => room.busy === null));
    const limited = await look(session("12:00", "14:00"), { checkTimes: false, chosen: [one.id] });
    check("U3: past the hourly limit the rooms and hours still show, without what is free", limited.rooms.length === 4 && limited.rooms.every((room) => room.busy === null) && limited.taken.length === 0 && limited.hours !== null);
    const action = read("app/[locale]/(teacher)/teacher/room-availability-action.ts");
    check(
      "U3: the read is refused where the teacher may not ask, and counted (120 an hour) per teacher",
      /requestRefusal\(await teacherRequestStanding\(prisma, centerId, user\.id\)\)\) \{\s*return null;/.test(action) && /name: "roomAvailabilityPerUser", key: user\.id/.test(action) && LIMITS.roomAvailabilityPerUser.default === 120 && LIMITS.roomAvailabilityPerUser.windowMs === 60 * 60 * 1000,
    );
  });
}

// ── U4: when the branch changes a request, the teacher confirms ─────────────

function offerPureCases(check: Check): void {
  const askedClass = readClassRequest(
    classRequestPayload({
      educationSystemId: "sys", subjectId: "sub", gradeId: "gra", slots: [{ dayOfWeek: 6, startTime: "17:00", endTime: "18:30" }], startDate: "2027-03-20", endDate: "2027-06-20",
      proposedPrice: 12_000, lateThresholdMinutes: 10, requiresConfirmation: false, sessionBookingMode: "INSTANT", note: null, contactPhone: null,
      preferredRoomId: "r1", preferredExtraRoomIds: [], shownCut: { type: "PERCENTAGE", value: 20 },
    }),
  );
  const cut = { type: "PERCENTAGE" as const, value: 20 };
  const sameClass: Parameters<typeof classRequestChanges>[2] = {
    educationSystemId: "sys", subjectId: "sub", gradeId: "gra", slots: [{ dayOfWeek: 6, startTime: "17:00", endTime: "18:30" }], startDate: "2027-03-20", endDate: "2027-06-20",
    price: 12_000, cut, sessionBookingMode: "INSTANT", overCapacityEnabled: false, maxStudents: null, roomId: "r1", extraRoomIds: [],
  };
  const classChange = (patch: Partial<typeof sameClass>) => classRequestChanges(askedClass, cut, { ...sameClass, ...patch }).join();
  const classCases: [Partial<typeof sameClass>, string][] = [
    [{}, ""],
    [{ educationSystemId: "other" }, "educationSystem"],
    [{ gradeId: "other" }, "grade"],
    [{ subjectId: "other" }, "subject"],
    [{ slots: [{ dayOfWeek: 6, startTime: "18:00", endTime: "19:30" }] }, "slots"],
    [{ endDate: "2027-06-13" }, "period"],
    [{ roomId: "r2" }, "rooms"],
    [{ extraRoomIds: ["r2"] }, "rooms"],
    [{ price: 13_000 }, "price"],
    [{ cut: { type: "FIXED", value: 20 } }, "cut"],
    [{ overCapacityEnabled: true, maxStudents: 40 }, "maxStudents"],
    [{ sessionBookingMode: "OFF" }, "bookingMode"],
    [{ price: 13_000, roomId: "r2", slots: [] }, "slots,rooms,price"],
  ];
  const wrong = classCases.filter(([patch, expected]) => classChange(patch) !== expected);
  check("U4: every field that matters on a class is a change when it differs — and nothing else is", wrong.length === 0, JSON.stringify(wrong.map(([patch, expected]) => [patch, expected, classChange(patch)])));
  const openClass = { ...askedClass, preferredRoomId: null, preferredExtraRoomIds: [], startDate: null, endDate: null, sessionBookingMode: null };
  check(
    "U4: what the teacher left for the branch is not a change (no room wish, no cut shown, no period); a price they never named is",
    classRequestChanges(openClass, null, sameClass).length === 0 && classRequestChanges({ ...openClass, proposedPrice: null }, null, sameClass).join() === "price",
  );

  const askedSession = readSessionRequest(
    sessionRequestPayload({
      classGroupId: null, title: "Extra", subjectId: null, gradeId: null, educationSystemId: null, proposedPrice: 8_000, date: "2027-03-20", startTime: "12:00", endTime: "13:00",
      preferredRoomId: null, note: null, contactPhone: null, kind: "REVISION",
    }),
  );
  // BUG7 old -> new: a session is Regular, a Revision or an Exam (`kind`), and on a class it may have its own cut.
  const own = { seatLimit: null, bookingMode: "INSTANT" as const };
  const sameSession: Parameters<typeof sessionRequestChanges>[2] = {
    date: "2027-03-20", startTime: "12:00", endTime: "13:00", roomId: "r1", extraRoomIds: [], kind: "REVISION", revision: own, classRevisionPrice: null, classRevisionCut: null,
    oneOff: { educationSystemId: null, gradeId: null, subjectId: null, price: 8_000, cut },
  };
  const sessionChange = (patch: Partial<typeof sameSession>) => sessionRequestChanges(askedSession, null, { ...sameSession, ...patch }, null).join();
  check(
    "U4: a session's day, time, price and revision settings are changes; the branch filling in a room is not",
    sessionChange({}) === "" && sessionChange({ date: "2027-03-21" }) === "date" && sessionChange({ endTime: "13:30" }) === "time" &&
      sessionChange({ oneOff: { ...sameSession.oneOff!, price: 9_000 } }) === "price" && sessionChange({ revision: { ...own, seatLimit: 30 } }) === "revision" && sessionChange({ kind: "REGULAR", revision: null }) === "revision" &&
      sessionChange({ kind: "EXAM" }) === "revision",
  );
  const extra = { ...askedSession, classGroupId: "c1", proposedPrice: null, kind: "REGULAR" as const };
  const ofClass = { roomId: "r1", extraRoomIds: [], price: 12_000, cut };
  const onClass = { ...sameSession, kind: "REGULAR" as const, oneOff: null, revision: null };
  check(
    "U4: an extra session on a class is asked for in the class's own room",
    sessionRequestChanges(extra, null, onClass, ofClass).length === 0 && sessionRequestChanges(extra, null, { ...onClass, roomId: "r2" }, ofClass).join() === "rooms",
  );
  const move = { sessionId: "s1", date: "2027-03-20", startTime: "12:00", endTime: "13:00", reason: null };
  check(
    "U4: a move keeps the session's own room unless the teacher named one",
    rescheduleRequestChanges(move, { ...move, roomId: "r1", extraRoomIds: [] }, ofClass).length === 0 &&
      rescheduleRequestChanges(move, { ...move, startTime: "12:30", roomId: "r2", extraRoomIds: [] }, ofClass).join() === "time,rooms" &&
      rescheduleRequestChanges({ ...move, preferredRoomId: "r2", preferredExtraRoomIds: [] }, { ...move, roomId: "r1", extraRoomIds: [] }, ofClass).join() === "rooms",
  );
  check("U4: the teacher has 1, 2, 3, 5 or 7 days, 3 unless the branch says otherwise", TEACHER_CONFIRM_DAYS.join() === "1,2,3,5,7" && teacherConfirmDays(null) === 3 && teacherConfirmDays({ teacherConfirmDays: 7 }) === 7);
  const waiting = { status: "AWAITING_TEACHER" as const, confirmBy: NOW, declinedByTeacher: false };
  check(
    "U4: an offer past its time reads as Expired everywhere before anything has moved it; a teacher's no reads as theirs",
    offerExpired(waiting, NOW) && !offerExpired(waiting, new Date(NOW.getTime() - 1)) && requestStatusKey(waiting, NOW) === "EXPIRED" &&
      requestStatusKey({ status: "DECLINED", confirmBy: NOW, declinedByTeacher: true }, NOW) === "DECLINED_BY_TEACHER" && requestStatusKey({ status: "DECLINED", confirmBy: null, declinedByTeacher: false }, NOW) === "DECLINED",
  );
  check(
    "U4: the teacher reads the money from lib/money.ts on the server, and no page is sent who made the offer or which clashes it accepted",
    /splitShare\(/.test(read("lib/request-offer-view.ts")) &&
      ["components/shared/request-offer-diff.tsx", "components/teacher/offer-answer.tsx", "components/center/waiting-for-teacher.tsx"].every((file) => !/counterBy|offer\.confirmed|counterPayload=/.test(read(file))),
  );
  const actions = read("app/[locale]/(teacher)/teacher/approvals/offer-actions.ts");
  check("U4: only the account that asked can answer — never a posted teacher id, never an assistant", /teacherUserId: user\.id/.test(actions) && !/assistant/i.test(actions.replace(/\/\*[\s\S]*?\*\//g, "")));
}

export function requestOfferCases(prisma: PrismaClient, check: Check): Promise<void> {
  return withCleanup(prisma, "AA14 (U4): when the branch changes a request, the teacher confirms", async () => {
    offerPureCases(check);

    const center = await makeCenter(prisma, "offers");
    const other = await makeCenter(prisma, "offers-other");
    const centerId = center.id;
    const owner = await makeMember(prisma, centerId, "offers-owner", "OWNER");
    const manager = await makeMember(prisma, centerId, "offers-manager", "MANAGER");
    await makeMember(prisma, centerId, "offers-desk", "RECEPTIONIST");
    const teacher = await makeMember(prisma, centerId, "offers-teacher", "TEACHER");
    const colleague = await makeMember(prisma, centerId, "offers-colleague", "TEACHER");
    const outsider = await makeUser(prisma, "offers-outsider");
    const [one, two] = [await makeRoom(prisma, centerId, "Room 1", 24), await makeRoom(prisma, centerId, "Room 2", 30)];

    const ask = (date: string, requestedBy = teacher.id) =>
      prisma.changeRequest.create({
        data: scopedData(centerId, {
          type: "NEW_SESSION",
          requestedBy,
          payload: sessionRequestPayload({
            classGroupId: null, title: "Extra", subjectId: null, gradeId: null, educationSystemId: null, proposedPrice: 8_000, date, startTime: "12:00", endTime: "13:00",
            preferredRoomId: one.id, note: "Please", contactPhone: null, kind: "REGULAR", shownCut: { type: "PERCENTAGE", value: 20 },
          }) as never,
        }),
      });
    const answer = (requestId: string, date: string, more: { startTime?: string; endTime?: string; roomId?: string; price?: number; confirm?: boolean; now?: Date } = {}) =>
      answerSessionRequest(
        prisma,
        centerId,
        requestId,
        {
          roomId: more.roomId ?? one.id, extraRoomIds: [], date: dayMarker(date), startTime: more.startTime ?? "12:00", endTime: more.endTime ?? "13:00",
          oneOff: { title: "Extra", subjectId: null, gradeId: null, price: more.price ?? 8_000, centerShareType: "PERCENTAGE", centerShareValue: 20 },
        },
        { actorUserId: manager.id, confirmConflicts: more.confirm ?? false, can: all, now: more.now ?? NOW, locale: "en" },
      );
    const accept = (requestId: string, more: { now?: Date; teacherUserId?: string; centerId?: string } = {}) =>
      acceptOffer(prisma, { centerId: more.centerId ?? centerId, requestId, teacherUserId: more.teacherUserId ?? teacher.id, locale: "en", now: more.now ?? NOW });
    const load = (id: string) => prisma.changeRequest.findUniqueOrThrow({ where: { id } });
    const notices = (kind: "REQUEST_CHANGES_PROPOSED" | "REQUEST_NEEDS_REVIEW" | "REQUEST_TEACHER_DECLINED" | "REQUEST_EXPIRED", requestId: string) =>
      prisma.notification.findMany({ where: { centerId, kind, payload: { equals: { requestId } } }, orderBy: { userId: "asc" } });
    const leads = [owner.id, manager.id].sort();
    const auditOf = (action: string, entityId: string) => prisma.auditLog.findMany({ where: { centerId, action, entityId } });
    const sessionsOn = (date: string) => prisma.session.count({ where: scopedWhere(centerId, { date: dayMarker(date), teacherId: teacher.id }) });

    // ── Nothing changed: as before ──
    const plain = await ask("2027-03-20");
    const atOnce = await answer(plain.id, "2027-03-20");
    check(
      "U4: approved with nothing changed, it is created at once — no offer, no notice to confirm",
      atOnce.ok && !("offered" in atOnce) && (await load(plain.id)).status === "APPROVED" && (await sessionsOn("2027-03-20")) === 1 && (await notices("REQUEST_CHANGES_PROPOSED", plain.id)).length === 0,
      JSON.stringify(atOnce),
    );

    // ── Changed: it waits ──
    const changed = await ask("2027-03-21");
    const sent = await answer(changed.id, "2027-03-21", { startTime: "14:00", endTime: "15:00", roomId: two.id, price: 9_000 });
    const waiting = await load(changed.id);
    const offer = readRequestOffer(waiting.counterPayload);
    check(
      "U4: a changed approval creates nothing: AWAITING_TEACHER, with the branch's version, who and when, and 3 days to confirm",
      sent.ok && "offered" in sent && sent.changed.join() === "time,rooms,price" && (await sessionsOn("2027-03-21")) === 0 && waiting.status === "AWAITING_TEACHER" &&
        waiting.counterBy === manager.id && waiting.counterAt?.getTime() === NOW.getTime() && waiting.confirmBy?.getTime() === NOW.getTime() + 3 * DAY_MS && waiting.resolvedAt === null,
      JSON.stringify(sent),
    );
    check(
      "U4: the branch's version is stored in the request's own shape (v 2) beside the teacher's, which is untouched",
      (waiting.counterPayload as { v?: number }).v === 2 && readSessionRequest(waiting.counterPayload).startTime === "14:00" && offer?.roomId === two.id && offer.cut?.value === 20 &&
        JSON.stringify(waiting.payload) === JSON.stringify(changed.payload),
    );
    const [toTeacher] = await notices("REQUEST_CHANGES_PROPOSED", changed.id);
    const [counterAudit] = await auditOf("changeRequest.counter", changed.id);
    check(
      "U4: the teacher is told (the request's id and nothing else), and changeRequest.counter keeps only the changed fields' names",
      toTeacher?.userId === teacher.id && toTeacher.dedupeKey === `REQUEST_CHANGES_PROPOSED:${changed.id}:${NOW.getTime()}` &&
        sameJson(counterAudit?.after, { status: "AWAITING_TEACHER", changed: ["time", "rooms", "price"] }) && counterAudit.actorUserId === manager.id,
      JSON.stringify(counterAudit?.after),
    );
    const managerCtx = { center: { id: centerId }, locale: "en", role: "MANAGER" as const, isPlatformAdmin: false, settings: null };
    check("U4: it is not pending for the branch — the queue's count leaves it out", (await pendingApprovalCounts(managerCtx, prisma, { now: NOW })).total === 0);
    const later = await ask("2027-04-20");
    // `ownPendingRequests` reads the real clock: this offer is open on it.
    await prisma.changeRequest.update({ where: { id: changed.id }, data: { confirmBy: new Date(Date.now() + DAY_MS) } });
    const own = await ownPendingRequests(prisma, teacher.id);
    check(
      "U4: the teacher's own list shows both, the one to answer first",
      own.length === 2 && own[0].id === changed.id && own[0].status === "AWAITING_TEACHER" && own[1].id === later.id && own[1].status === "PENDING",
      JSON.stringify(own.map((row) => [row.id, row.status])),
    );
    await prisma.changeRequest.update({ where: { id: changed.id }, data: { confirmBy: waiting.confirmBy } });
    check("U4: the branch cannot answer it twice while it waits", errorOf(await answer(changed.id, "2027-03-21")) === "notPending");

    // ── Accept ──
    check(
      "U4: only the teacher who asked, at the branch they asked, can accept",
      errorOf(await accept(changed.id, { teacherUserId: colleague.id })) === "notFound" && errorOf(await accept(changed.id, { centerId: other.id })) === "notFound" && (await load(changed.id)).status === "AWAITING_TEACHER",
    );
    const both = await Promise.all([accept(changed.id), accept(changed.id)]);
    const won = both.find((result) => result.ok);
    const created = won?.ok ? await prisma.session.findUniqueOrThrow({ where: { id: won.createdId } }) : null;
    check(
      "U4: Accept creates the branch's version once, however many times it is pressed",
      both.filter((result) => result.ok).length === 1 && (await sessionsOn("2027-03-21")) === 1 && created?.startTime === "14:00" && created.roomId === two.id && created.priceSnapshot === 9_000 && created.teacherId === teacher.id,
      JSON.stringify(both),
    );
    const accepted = await load(changed.id);
    const [acceptAudit] = await auditOf("changeRequest.teacherAccept", changed.id);
    check(
      "U4: …APPROVED by the teacher, audited changeRequest.teacherAccept with who offered it",
      accepted.status === "APPROVED" && accepted.resolvedBy === teacher.id && acceptAudit?.actorUserId === teacher.id && (acceptAudit.after as { offeredBy?: string }).offeredBy === manager.id && forbiddenAuditKey(acceptAudit.after) === null,
    );

    // ── No longer free ──
    const raced = await ask("2027-03-22");
    await answer(raced.id, "2027-03-22", { startTime: "15:00", endTime: "16:00" });
    const taker = await createOneOffSession(
      prisma,
      centerId,
      { teacherId: colleague.id, roomId: one.id, extraRoomIds: [], date: dayMarker("2027-03-22"), startTime: "15:00", endTime: "16:00", title: "Taken", subjectId: null, gradeId: null, price: 0, centerShareType: "FIXED", centerShareValue: 0 },
      { confirmConflicts: false, actorUserId: manager.id, now: NOW },
    );
    const lost = await accept(raced.id);
    const back = await load(raced.id);
    check(
      "U4: the room was taken since — nothing is created, and the request goes back to the branch as the teacher sent it",
      taker.ok && errorOf(lost) === "noLongerFree" && (await sessionsOn("2027-03-22")) === 0 && back.status === "PENDING" && back.counterPayload === null && back.counterBy === null && back.counterAt === null && back.confirmBy === null,
      JSON.stringify(lost),
    );
    check("U4: …and the branch's Owners and Managers are asked to look again, nobody else", sameJson((await notices("REQUEST_NEEDS_REVIEW", raced.id)).map((row) => row.userId), leads));

    // ── A clash the branch agreed to passes; staff see it before offering ──
    const unticked = await answer(raced.id, "2027-03-22", { startTime: "15:00", endTime: "16:00" });
    const ticked = await answer(raced.id, "2027-03-22", { startTime: "15:00", endTime: "16:00", confirm: true, now: at(TODAY, 10) });
    check(
      "U4: an offer over a booked room needs the \"I understand\" first, like any approval; once ticked, Accept passes that clash",
      errorOf(unticked) === "conflictsNeedConfirmation" && ticked.ok && (await accept(raced.id, { now: at(TODAY, 11) })).ok && (await sessionsOn("2027-03-22")) === 1,
      JSON.stringify([errorOf(unticked), errorOf(ticked)]),
    );

    // ── The hours changed meanwhile; the moment passed meanwhile ──
    const evening = await ask("2027-03-23");
    await answer(evening.id, "2027-03-23", { startTime: "20:00", endTime: "21:00" });
    await saveWeeklyHours(prisma, centerId, WEEK.map((row) => ({ ...row, opensAt: "10:00", closesAt: "18:00" })), { actorUserId: manager.id, confirmed: true, locale: "en", now: NOW });
    check("U4: outside opening hours set after the offer — back to the branch, not created", errorOf(await accept(evening.id)) === "noLongerFree" && (await load(evening.id)).status === "PENDING");
    await saveWeeklyHours(prisma, centerId, null, { actorUserId: manager.id, confirmed: true, locale: "en", now: NOW });
    const soon = await ask("2027-03-12");
    await answer(soon.id, "2027-03-12", { startTime: "13:00", endTime: "14:00" });
    check("U4: the session's time came before the teacher answered — back to the branch", errorOf(await accept(soon.id, { now: at("2027-03-12", 15) })) === "noLongerFree" && (await sessionsOn("2027-03-12")) === 0);

    // ── Decline, withdraw the offer, withdraw the request ──
    const no = await ask("2027-03-24");
    await answer(no.id, "2027-03-24", { price: 5_000 });
    const declined = await declineOffer(prisma, { centerId, requestId: no.id, teacherUserId: teacher.id, now: NOW });
    const declinedRow = await load(no.id);
    check(
      "U4: Decline ends it (DECLINED, by the teacher), audited, and the branch is told",
      declined.ok && declinedRow.status === "DECLINED" && declinedRow.declinedByTeacher && declinedRow.resolvedBy === teacher.id && (await auditOf("changeRequest.teacherDecline", no.id)).length === 1 &&
        sameJson((await notices("REQUEST_TEACHER_DECLINED", no.id)).map((row) => row.userId), leads) && errorOf(await accept(no.id)) === "notPending",
    );
    const undone = await ask("2027-03-25");
    await answer(undone.id, "2027-03-25", { price: 5_000 });
    const withdrawn = await withdrawOffer(prisma, { centerId, requestId: undone.id, actorUserId: manager.id, now: NOW });
    const undoneRow = await load(undone.id);
    check(
      "U4: \"Withdraw offer\" puts the request back to PENDING as the teacher sent it, audited; the teacher can no longer accept it",
      withdrawn.ok && undoneRow.status === "PENDING" && undoneRow.counterPayload === null && (await auditOf("changeRequest.counterWithdraw", undone.id)).length === 1 && errorOf(await accept(undone.id)) === "notPending" &&
        errorOf(await withdrawOffer(prisma, { centerId: other.id, requestId: undone.id, actorUserId: manager.id, now: NOW })) === "notFound",
    );
    await answer(undone.id, "2027-03-25", { price: 6_000, now: at(TODAY, 10) });
    const second = await notices("REQUEST_CHANGES_PROPOSED", undone.id);
    const gone = await withdrawChangeRequest(prisma, { centerId, requestId: undone.id, teacherUserId: teacher.id, actor: { kind: "teacher" }, now: at(TODAY, 10) });
    check("U4: a second offer on the same request is a new notice; the teacher may still withdraw their request while it waits", second.length === 2 && gone.ok && (await load(undone.id)).status === "CANCELLED");

    // ── Expiry, on read (no cron) ──
    await prisma.centerSettings.update({ where: { centerId }, data: { teacherConfirmDays: 5 } });
    const late = await ask("2027-04-01");
    await answer(late.id, "2027-04-01", { price: 5_000 });
    const until = (await load(late.id)).confirmBy;
    const afterDeadline = new Date(NOW.getTime() + 5 * DAY_MS);
    check("U4: the branch's setting is the deadline (5 days), and only the five choices are stored", until?.getTime() === afterDeadline.getTime() && (await refusedByDatabase(() => prisma.centerSettings.update({ where: { centerId }, data: { teacherConfirmDays: 4 } }))));
    check(
      "U4: past it the teacher can no longer accept — the attempt itself moves it to EXPIRED, creating nothing",
      errorOf(await accept(late.id, { now: afterDeadline })) === "offerExpired" && (await load(late.id)).status === "EXPIRED" && (await sessionsOn("2027-04-01")) === 0,
    );
    const again = await expireOffersAt(prisma, centerId, { now: afterDeadline });
    check("U4: …the branch is told once, however often it is read after", again === 0 && sameJson((await notices("REQUEST_EXPIRED", late.id)).map((row) => row.userId), leads) && (await auditOf("changeRequest.expire", late.id)).length === 0);
    const unread = await ask("2027-04-02");
    await answer(unread.id, "2027-04-02", { price: 5_000 });
    check("U4: a list being read moves every offer past its time, and only those", (await expireOffersAt(prisma, centerId, { now: new Date(afterDeadline.getTime() - 1) })) === 0 && (await expireOffersAt(prisma, centerId, { now: afterDeadline })) === 1 && (await load(unread.id)).status === "EXPIRED");

    // ── A teacher who does not teach here yet, and one who no longer does ──
    const teachHere = await ask("2027-04-05", outsider.id);
    await answer(teachHere.id, "2027-04-05", { price: 7_000 });
    const memberships = () => prisma.membership.count({ where: scopedWhere(centerId, { userId: outsider.id }) });
    const beforeAccept = await memberships();
    const joined = await accept(teachHere.id, { teacherUserId: outsider.id });
    check("U4: someone new becomes the branch's teacher only when they accept", beforeAccept === 0 && joined.ok && joined.membershipAdded && (await memberships()) === 1);
    const ended = await ask("2027-04-06", outsider.id);
    await answer(ended.id, "2027-04-06", { price: 7_000 });
    await prisma.membership.updateMany({ where: { centerId, userId: outsider.id }, data: { active: false } });
    check("U4: a teacher the branch let go since is not added back by accepting an old offer", errorOf(await accept(ended.id, { teacherUserId: outsider.id })) === "offerClosed" && (await prisma.session.count({ where: { centerId, date: dayMarker("2027-04-06") } })) === 0);
    check(
      "UI1 (SEC-44): …nor can they decline it: nothing changes, no audit row, the branch is not told",
      errorOf(await declineOffer(prisma, { centerId, requestId: ended.id, teacherUserId: outsider.id, now: NOW })) === "offerClosed" && (await load(ended.id)).status === "AWAITING_TEACHER" &&
        (await auditOf("changeRequest.teacherDecline", ended.id)).length === 0 && (await notices("REQUEST_TEACHER_DECLINED", ended.id)).length === 0,
    );

    // ── A class and a move go the same way ──
    const askedClass = await prisma.changeRequest.create({
      data: scopedData(centerId, {
        type: "NEW_CLASS",
        requestedBy: teacher.id,
        payload: classRequestPayload({
          educationSystemId: null, subjectId: null, gradeId: null, slots: [{ dayOfWeek: 1, startTime: "17:00", endTime: "18:00" }], startDate: "2027-04-12", endDate: "2027-05-10",
          proposedPrice: 10_000, lateThresholdMinutes: 10, requiresConfirmation: false, sessionBookingMode: "INSTANT", note: null, contactPhone: null,
        }) as never,
      }),
    });
    const classOffer = await answerClassRequest(
      prisma,
      centerId,
      askedClass.id,
      {
        subjectId: null, gradeId: null, educationSystemId: null, roomId: two.id, extraRoomIds: [], price: 10_000, centerShareType: "FIXED", centerShareValue: 2_500, lateThresholdMinutes: 5, acceptsNewStudents: false,
        requiresConfirmation: true, sessionBookingMode: "APPROVAL", startDate: dayMarker("2027-04-12"), endDate: dayMarker("2027-05-10"), slots: [{ dayOfWeek: 1, startTime: "17:00", endTime: "18:00" }],
      },
      { actorUserId: manager.id, confirmConflicts: false, can: all, now: NOW, locale: "en" },
    );
    const classAccepted = await accept(askedClass.id);
    const made = classAccepted.ok ? await prisma.classGroup.findUniqueOrThrow({ where: { id: classAccepted.createdId } }) : null;
    check(
      "U4: an accepted class is the branch's version in full — the changed booking, and what never needed confirming (cut, late limit, enrollment)",
      classOffer.ok && "offered" in classOffer && classOffer.changed.join() === "bookingMode" && made?.sessionBookingMode === "APPROVAL" &&
        made.centerShareType === "FIXED" && made.centerShareValue === 2_500 && made.lateThresholdMinutes === 5 && made.requiresConfirmation && !made.acceptsNewStudents && made.price === 10_000,
      JSON.stringify([classOffer, classAccepted]),
    );
    const mine = await prisma.session.findFirstOrThrow({ where: scopedWhere(centerId, { classGroupId: made?.id ?? "", date: dayMarker("2027-04-12") }) });
    const filed = await fileScheduleRequest(prisma, {
      centerId,
      teacherUserId: teacher.id,
      actor: { kind: "teacher" },
      request: { type: "RESCHEDULE_SESSION", details: { sessionId: mine.id, date: "2027-04-13", startTime: "17:00", endTime: "18:00", reason: null } },
      now: NOW,
    });
    if (!filed.ok) throw new Error(`AA14 move refused: ${filed.error}`);
    const moveOffer = await answerRescheduleRequest(
      prisma,
      centerId,
      filed.id,
      { date: dayMarker("2027-04-14"), startTime: "17:00", endTime: "18:00" },
      { actorUserId: manager.id, can: all, confirmConflicts: false, conflictPolicy: "WARN", now: NOW },
    );
    const moved = await accept(filed.id);
    const replacement = moved.ok ? await prisma.session.findUniqueOrThrow({ where: { id: moved.createdId } }) : null;
    check(
      "U4: an accepted move goes to the branch's day, in the session's own room, as one linked replacement",
      moveOffer.ok && "offered" in moveOffer && moveOffer.changed.join() === "date" && replacement !== null && dateKey(replacement.date) === "2027-04-14" && replacement.roomId === two.id &&
        (await prisma.session.findUniqueOrThrow({ where: { id: mine.id } })).rescheduledToId === replacement.id,
      JSON.stringify([moveOffer, moved]),
    );

    // ── What the database holds ──
    check(
      "U4: a waiting request always has the branch's version; the four notices carry the request's id only",
      (await refusedByDatabase(() => prisma.changeRequest.update({ where: { id: later.id }, data: { status: "AWAITING_TEACHER" } }))) &&
        (await refusedByDatabase(() => prisma.changeRequest.update({ where: { id: later.id }, data: { declinedByTeacher: true } }))) &&
        (await refusedByDatabase(() => prisma.notification.create({ data: { userId: teacher.id, centerId, kind: "REQUEST_EXPIRED", payload: { requestId: later.id, sessionId: later.id }, dedupeKey: `${PREFIX}extra` } }))) &&
        (await refusedByDatabase(() =>
          prisma.$transaction((tx) => notify(tx, [{ userId: teacher.id, centerId, kind: "REQUEST_EXPIRED", payload: { requestId: later.id, day: TODAY } as never, dedupeKey: `${PREFIX}day` }])),
        )),
    );
  });
}
