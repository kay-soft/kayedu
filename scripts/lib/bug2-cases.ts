import { join } from "node:path";

import type { Prisma, PrismaClient, Role } from "@prisma/client";

import { saveWeeklyHours } from "../../lib/db/branch-hours.ts";
import {
  createClassWithSessions,
  createManualSession,
  createOneOffSession,
  updateClassWithSessions,
  type ClassInput,
  type ClassUpdateInput,
} from "../../lib/db/class-sessions.ts";
import { changeRevisionBooking, type JoiningAgreement } from "../../lib/db/joining-options.ts";
import { cancelReservation, confirmReservation, lockClassRow, rejectReservation, reserveOrEnroll } from "../../lib/db/reservations.ts";
import { roomAvailability, type AvailabilityRequest, type FreeAgain, type RoomAvailability } from "../../lib/db/room-availability.ts";
import { bookingDisplayStatus, rejectBooking, requestBooking } from "../../lib/db/session-bookings.ts";
import { scopedData } from "../../lib/db/tenant-scope.ts";
import { joiningSteps, joiningToken, type JoiningNumbers, type JoiningOptions } from "../../lib/joining-options.ts";
import { isClosedNotice } from "../../lib/notifications/kinds.ts";
import { minutesUntil, movedEnd, nextFreeStart } from "../../lib/room-times.ts";
import { normalizeRoomPair } from "../../lib/rooms.ts";
import { dayMarker, zonedDateTimeToUtc } from "../../lib/scheduling.ts";
import { currentAnswer, rememberQuestion, SLOT_QUESTION_FIELD, slotQuestion } from "../../lib/slot-answer.ts";
import { deleteAuditRows } from "./audit-maintenance.ts";
import { sameJson } from "./same-json.ts";
import { readSource } from "./source.ts";

/**
 * **BUG2 — sessions, rooms and joining.** `check:rooms` runs `busyRoomCases`
 * (note 2), `check:one-off-sessions` `slotAnswerCases` (note 4) and
 * `revisionReopenCases` (D-BUG2-9),
 * `check:enrollment` `joiningEnrolmentCases` and `check:approvals`
 * `joiningBookingCases` (note 3).
 */

type Check = (name: string, passed: boolean, detail?: string) => void;

const TZ = "Africa/Cairo";
const PREFIX = "bug2-cases-";
const ROOT = join(import.meta.dirname, "..", "..");
const read = (path: string) => readSource(join(ROOT, path));
const json = (value: unknown) => JSON.stringify(value);
/** "Now" for every case: Wednesday 10 March 2027, 09:00 in Cairo. */
const TODAY = "2027-03-10";
const at = (key: string, hours: number, minutes = 0) => zonedDateTimeToUtc(key, hours * 60 + minutes, TZ);
const NOW = at(TODAY, 9);
/** The Wednesday the cases book on. */
const DAY = "2027-03-17";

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

async function makeMember(prisma: PrismaClient, centerId: string, tag: string, role: Role) {
  const user = await prisma.user.create({ data: { firstName: "Acc", lastName: tag, email: `${PREFIX}${tag}@kayedu.test`, locale: "en" } });
  await prisma.membership.create({ data: scopedData(centerId, { userId: user.id, role, joinedAt: new Date(), firstName: "Here", lastName: tag }) });
  return user;
}

const makeRoom = (prisma: PrismaClient, centerId: string, name: string, capacity: number, active = true) =>
  prisma.room.create({ data: scopedData(centerId, { name, capacity, active }) });

// ── Note 2: when a busy room is free again ──────────────────────────────────

export function freeTimePureCases(check: Check): void {
  console.log("\nBUG2 (note 2): the next free time, as a rule");
  const range = (text: string) => ({ startTime: text.split("-")[0]!, endTime: text.split("-")[1]! });
  const free = (slot: string, taken: string[], more: { opensAt?: string; closesAt?: string; nowMinutes?: number } = {}) =>
    nextFreeStart({ slot: range(slot), taken: taken.map(range), ...more });

  check("note 2's example: two hours at 1:00, taken 1:00-1:30 and 2:00-3:00, is free from 3:00 and not 1:30", free("13:00-15:00", ["13:00-13:30", "14:00-15:00"]) === "15:00", String(free("13:00-15:00", ["13:00-13:30", "14:00-15:00"])));
  check("the same room for half an hour is free from 1:30: the gap has to be as long as the session", free("13:00-13:30", ["13:00-13:30", "14:00-15:00"]) === "13:30");
  check("a gap exactly as long as the session is enough", free("13:00-14:00", ["12:30-13:30", "14:30-16:00"]) === "13:30");
  check("bookings in any order, one inside another, are read as one busy time", free("13:00-14:00", ["15:00-16:00", "12:00-15:00", "13:00-13:30"]) === "16:00");
  check(
    "it must end by closing time: free only after that is \"not free for the rest of the day\"",
    free("20:00-22:00", ["19:00-21:00"], { closesAt: "22:00" }) === null && free("20:00-21:00", ["19:00-21:00"], { closesAt: "22:00" }) === "21:00" && free("22:00-23:00", ["21:00-23:00"]) === null,
  );
  check("a time already gone today is never offered: the next one is on a 5-minute step", free("09:00-10:00", ["08:00-09:30"], { nowMinutes: 11 * 60 + 2 }) === "11:05");
  check("not before the branch opens", free("08:00-09:00", ["08:00-09:00"], { opensAt: "10:00" }) === "10:00");
  check("the time pressed keeps the session's length", movedEnd(range("13:00-15:00"), "15:00") === "17:00");
  check("the countdown is counted from the branch's clock and never below zero", minutesUntil("15:00", 13 * 60) === 120 && minutesUntil("15:00", 13 * 60, 30) === 90 && minutesUntil("15:00", 15 * 60 + 5) === 0);
}

const room = (answer: RoomAvailability, name: string) => answer.rooms.find((choice) => choice.name === name);
const from = (choice: { free: FreeAgain[] } | null | undefined) => choice?.free.map((row) => row.from) ?? "no such room";

export function busyRoomCases(prisma: PrismaClient, check: Check): Promise<void> {
  freeTimePureCases(check);
  return withCleanup(prisma, "BUG2 (note 2): busy rooms in red, with the next free time", async () => {
    const center = await makeCenter(prisma, "rooms");
    const other = await makeCenter(prisma, "rooms-other");
    const centerId = center.id;
    const manager = await makeMember(prisma, centerId, "rooms-manager", "MANAGER");
    const teacher = await makeMember(prisma, centerId, "rooms-teacher", "TEACHER");
    const one = await makeRoom(prisma, centerId, "Room 1", 24);
    const two = await makeRoom(prisma, centerId, "Room 2", 30);
    const three = await makeRoom(prisma, centerId, "Room 3", 10);
    const foreign = await makeRoom(prisma, other.id, "Elsewhere", 99);
    await prisma.roomLink.createMany({ data: [scopedData(centerId, normalizeRoomPair(one.id, two.id)!)] });

    const book = async (date: string, startTime: string, endTime: string, roomId: string, extraRoomIds: string[] = [], at = centerId) => {
      const made = await createOneOffSession(
        prisma,
        at,
        { teacherId: teacher.id, roomId, extraRoomIds, date: dayMarker(date), startTime, endTime, title: "Booked", subjectId: null, gradeId: null, price: 0, centerShareType: "FIXED", centerShareValue: 0 },
        { confirmConflicts: true, actorUserId: manager.id, now: NOW },
      );
      if (!made.ok) throw new Error(json(made));
      return made.sessionId;
    };
    const session = (startTime: string, endTime: string, date = DAY): AvailabilityRequest => ({ kind: "session", date, startTime, endTime });
    const look = (request: AvailabilityRequest, more: { chosen?: string[]; staff?: { sessionId?: string; classGroupId?: string }; now?: Date } = {}) =>
      roomAvailability(prisma, centerId, request, { chosenRoomIds: more.chosen, staff: more.staff ?? {}, checkTimes: true, now: more.now ?? NOW });

    const early = await book(DAY, "13:00", "13:30", one.id);
    await book(DAY, "14:00", "15:00", one.id);
    const asked = await look(session("13:00", "15:00"));
    check(
      "every room that clashes is busy before anything is chosen, and says from when: Room 1 from 3:00, the others free",
      asked.chosen === null && room(asked, "Room 1")?.busy?.dates === 1 && sameJson(from(room(asked, "Room 1")), ["15:00"]) && room(asked, "Room 3")?.busy?.dates === 0 && sameJson(from(room(asked, "Room 3")), []),
      json(asked.rooms),
    );
    check(
      "another start or length is another answer: half an hour fits at 1:30, and the free gap itself is not busy",
      sameJson(from(room(await look(session("13:00", "13:30")), "Room 1")), ["13:30"]) && room(await look(session("13:30", "14:00")), "Room 1")?.busy?.dates === 0,
    );
    check(
      "the session being edited never counts as its own clash; another one still does",
      room(await look(session("13:00", "13:30"), { staff: { sessionId: early } }), "Room 1")?.busy?.dates === 0 && sameJson(from(room(await look(session("13:00", "15:00"), { staff: { sessionId: early } }), "Room 1")), ["15:00"]),
    );

    // ── Rooms used together ──
    await book(DAY, "15:00", "16:00", two.id);
    const pair = await look(session("13:00", "15:00"), { chosen: [one.id, two.id] });
    check(
      "rooms used together are free only when all of them are: Room 1 from 3:00, with Room 2 from 4:00",
      sameJson(from(pair.chosen), ["16:00"]) && sameJson(from(room(pair, "Room 2 + Room 1")), ["16:00"]) && sameJson(from(room(pair, "Room 1")), ["15:00"]) && room(pair, "Room 2")?.busy?.dates === 0,
      json(pair.chosen),
    );
    await book(DAY, "09:00", "10:00", one.id, [two.id]);
    check("a booking of two rooms together makes each of them busy", room(await look(session("09:30", "10:30")), "Room 2")?.busy?.dates === 1);

    // ── Closing time ──
    const week = [0, 1, 2, 3, 4, 5, 6].map((dayOfWeek) => ({ dayOfWeek, closed: false, opensAt: "08:00", closesAt: "16:30" }));
    await saveWeeklyHours(prisma, centerId, week, { actorUserId: manager.id, confirmed: true, locale: "en", now: NOW });
    const late = await look(session("13:00", "15:00"));
    check("a room free only after closing time is not free for the rest of the day", room(late, "Room 1")?.busy?.dates === 1 && sameJson(from(room(late, "Room 1")), [null]), json(room(late, "Room 1")));
    check("…while a shorter session still fits before the branch closes", sameJson(from(room(await look(session("14:00", "15:00")), "Room 1")), ["15:00"]));

    // ── Today ──
    await book(TODAY, "10:00", "11:00", three.id);
    const today = await look(session("10:00", "11:00", TODAY), { now: at(TODAY, 9, 30) });
    check("today, the answer carries the branch's own clock for the countdown (9:30, free from 11:00, in 90 minutes)", today.nowMinutes === 570 && minutesUntil(room(today, "Room 3")!.free[0]!.from!, today.nowMinutes) === 90);
    check("another day has no countdown", asked.nowMinutes === null);

    // ── A class: a start free on every date of the row ──
    const made = await createClassWithSessions(
      prisma,
      centerId,
      {
        teacherId: teacher.id, subjectId: null, gradeId: null, educationSystemId: null, roomId: three.id, extraRoomIds: [], price: 0, centerShareType: "FIXED", centerShareValue: 0,
        lateThresholdMinutes: 15, acceptsNewStudents: true, requiresConfirmation: false, startDate: dayMarker("2027-03-18"), endDate: dayMarker("2027-04-08"),
        slots: [{ dayOfWeek: 4, startTime: "10:00", endTime: "11:00" }, { dayOfWeek: 1, startTime: "12:00", endTime: "13:00" }],
      },
      { confirmConflicts: true, actorUserId: manager.id, now: NOW },
    );
    if (!made.ok) throw new Error(json(made));
    await book("2027-03-25", "11:00", "12:00", three.id);
    const weekly: AvailabilityRequest = {
      kind: "class", startDate: "2027-03-18", endDate: "2027-04-08",
      slots: [{ dayOfWeek: 4, startTime: "10:00", endTime: "11:00" }, { dayOfWeek: 2, startTime: "10:00", endTime: "11:00" }, { dayOfWeek: 1, startTime: "12:30", endTime: "13:30" }],
    };
    const rows = room(await look(weekly), "Room 3");
    check(
      "a class says it for each weekly row that is busy, with a start free on all that row's dates",
      sameJson(rows?.free, [{ row: 0, dayOfWeek: 4, from: "12:00" }, { row: 2, dayOfWeek: 1, from: "13:00" }]),
      json(rows),
    );
    const own = room(await look({ ...weekly, slots: [weekly.kind === "class" ? weekly.slots[0]! : null!] } as AvailabilityRequest, { staff: { classGroupId: made.classGroupId } }), "Room 3");
    check("an existing class never clashes with its own sessions, as in the conflict check", own?.busy?.dates === 0, json(own));

    // ── One branch ──
    const elsewhere = await look(session("13:00", "15:00"), { chosen: [foreign.id] });
    check("another branch's room is never listed or answered for", elsewhere.chosen === null && !elsewhere.rooms.some((choice) => choice.name === "Elsewhere"));
  });
}

// ── Note 4: a warning goes when its question changes ────────────────────────

export function slotAnswerCases(check: Check): void {
  console.log("\nBUG2 (note 4): a warning belongs to the day, time, room and teacher it was given for");
  const ask = (question: string) => {
    const form = new FormData();
    form.set(SLOT_QUESTION_FIELD, question);
    return form;
  };
  const five = slotQuestion({ date: DAY, startTime: "17:00", endTime: "18:00" });
  const six = slotQuestion({ date: DAY, startTime: "18:00", endTime: "19:00" });
  const refused = { error: "ownOverlap", ownOverlaps: [{ sessionId: "s1" }], ownOverlapTotal: 1, fieldErrors: { startTime: "invalidTimeRange", proposedPrice: "invalidPrice" } };
  rememberQuestion(refused, ask(five));

  check("the refusal shows while the form still asks the same thing", currentAnswer(refused, five) === refused);
  const moved = currentAnswer(refused, six) as Partial<typeof refused>;
  check(
    "another time: the clash, its list and the time's own error go at once; the fee's error stays",
    moved.error === undefined && moved.ownOverlaps === undefined && moved.ownOverlapTotal === undefined && sameJson(moved.fieldErrors, { proposedPrice: "invalidPrice" }),
    json(moved),
  );
  check("the shortened answer is one object, so nothing that compares answers sees a new one", currentAnswer(refused, six) === moved);
  check("back to the first time, the answer counts again: it is still true of it", currentAnswer(refused, five) === refused);

  const late = { error: "conflictsNeedConfirmation", conflicts: [{ type: "room" }] };
  rememberQuestion(late, ask(five));
  check("a late answer is paired with what was sent, not with what the form shows when it arrives", currentAnswer(late, six).conflicts === undefined && currentAnswer(late, five).conflicts?.length === 1);
  const saved = { status: "saved", conflicts: [{ type: "room" }] };
  rememberQuestion(saved, ask(five));
  check("a success still shows, without the clash it was saved with once the time changes", currentAnswer(saved, six).status === "saved" && currentAnswer(saved, six).conflicts === undefined && currentAnswer(saved, five).conflicts.length === 1);
  const newTeacher = { error: "alreadyTeacher", part: "teacher" };
  rememberQuestion(newTeacher, ask(five));
  check("what was refused about a new teacher's own details stays: it is not about the time", currentAnswer(newTeacher, six) === newTeacher);
  check("a paid session is not moved, whatever the new time: that refusal stays", (() => { const paid = { error: "hasPayments", paidStudents: [1] }; rememberQuestion(paid, ask(five)); return currentAnswer(paid, six).error === "hasPayments"; })());
  check("an answer with no question (another kind of form) is never touched", (() => { const plain = { error: "forbidden" }; return currentAnswer(plain, six) === plain; })());

  // ── Every form that warns posts its question and reads the current answer ──
  const missing = SLOT_FORMS.filter((file) => {
    const source = read(file);
    return !/<SlotQuestionField /.test(source) || !/use(SlotAnswer|WorkspaceSlot)\(/.test(source);
  });
  check("every form that shows a clash, hours or seats warning posts its question and shows only the answer to it", missing.length === 0, missing.join(", "));
  const hooks = read("lib/ui/action-feedback.ts");
  check("the pairing is made where every form's answer arrives", /const answer = await action\(previous, formData\);[\s\S]{0,120}rememberQuestion\(answer, formData\)/.test(hooks));
  const live = ["components/center/slot-conflict-notice.tsx", "components/center/use-busy-times.ts", "components/center/use-rooms-free.ts", "components/teacher/room-availability.tsx", "components/teacher/workspaces/use-workspace-slot.ts"];
  check("the live checks go through one hook, which shows an answer only for the question on screen", live.every((file) => /useLiveAnswer\(/.test(read(file))), live.filter((file) => !/useLiveAnswer\(/.test(read(file))).join(", "));
}

/** The forms that choose a day, a time, a room or a teacher and can be warned about it. */
const SLOT_FORMS = [
  "app/[locale]/(center)/classes/class-form.tsx",
  "app/[locale]/(center)/classes/[id]/class-profile-form.tsx",
  "app/[locale]/(center)/classes/[id]/schedule-builder.tsx",
  "app/[locale]/(center)/sessions/new-session-dialog.tsx",
  "app/[locale]/(center)/reception/fast/quick-session.tsx",
  "app/[locale]/(center)/sessions/[id]/session-lifecycle-actions.tsx",
  "components/center/session-hours-button.tsx",
  "app/[locale]/(teacher)/teacher/classes/class-request-form.tsx",
  "app/[locale]/(teacher)/teacher/sessions/session-request-form.tsx",
  "components/teacher/schedule-request-dialog.tsx",
  "components/teacher/workspaces/workspace-class-controls.tsx",
  "components/teacher/workspaces/workspace-class-dialog.tsx",
  "components/teacher/workspaces/workspace-session-controls.tsx",
  // A seats or grade warning, about the class or session that was picked.
  "components/center/enrol-form.tsx",
  "app/[locale]/(center)/reception/checkin-form.tsx",
  "app/[locale]/(center)/sessions/[id]/add-attendee-panel.tsx",
] as const;

// ── Note 3: changing the joining options answers the waiting requests ───────

const numbers = (more: Partial<JoiningNumbers>): JoiningNumbers => ({ approveEnrolments: 0, approveBookings: 0, declineEnrolments: 0, declineBookings: 0, ...more });
const agreed = (more: Partial<JoiningNumbers>): JoiningAgreement => ({ canResolve: true, confirmed: joiningToken(numbers(more)) });
const NOT_ASKED: JoiningAgreement = { canResolve: true, confirmed: null };

function joiningPureCases(check: Check): void {
  const was: JoiningOptions = { acceptsNewStudents: true, requiresConfirmation: true, sessionBookingMode: "APPROVAL" };
  const steps = (after: Partial<JoiningOptions>, before = was) => json(Object.values(joiningSteps(before, { ...before, ...after })));
  check("Needs approval to Instant approves; nothing else about enrolment does", steps({ requiresConfirmation: false }) === json(["approve", null]) && steps({ requiresConfirmation: true }, { ...was, requiresConfirmation: false }) === json([null, null]));
  check("closed to new students declines, even when it turns Instant in the same save", steps({ acceptsNewStudents: false, requiresConfirmation: false }) === json(["decline", null]) && steps({ acceptsNewStudents: true }, { ...was, acceptsNewStudents: false }) === json([null, null]));
  check("single sessions: approval to Instant approves, Off declines, Instant to approval answers nobody", steps({ sessionBookingMode: "INSTANT" }) === json([null, "approve"]) && steps({ sessionBookingMode: "OFF" }) === json([null, "decline"]) && steps({ sessionBookingMode: "APPROVAL" }, { ...was, sessionBookingMode: "INSTANT" }) === json([null, null]));
}

/**
 * Two people at the same moment, the same way every time: `first` has written
 * and not yet committed when `second` starts, so the second one reads the
 * request as still waiting and then meets the first one's answer. "Not yet
 * committed" lasts as long as the second one needs to get there: 300 ms, and
 * twenty trips on this line.
 */
async function meet<A, B>(prisma: PrismaClient, first: (tx: Prisma.TransactionClient) => Promise<A>, second: () => Promise<B>): Promise<[A, B]> {
  let written = () => {};
  const ready = new Promise<void>((resolve) => (written = resolve));
  const one = prisma.$transaction(async (tx) => {
    const result = await first(tx);
    const asked = performance.now();
    await tx.$queryRaw`SELECT 1`;
    const trip = performance.now() - asked;
    written();
    await new Promise((resolve) => setTimeout(resolve, 300 + 20 * trip));
    return result;
  });
  await Promise.race([ready, one]);
  const two = await second();
  return [await one, two];
}

/** The decline notices of one request: which say "closed for now", which say it was declined. */
async function declineNotices(prisma: PrismaClient, requestId: string) {
  const rows = await prisma.notification.findMany({ where: { kind: { in: ["ENROLLMENT_DECLINED", "BOOKING_DECLINED"] }, dedupeKey: { contains: requestId } }, orderBy: { createdAt: "asc" } });
  return rows.map((row) => (isClosedNotice(row) ? "closed" : "declined"));
}

/** A branch with a manager, a teacher and a room of `capacity`, and what the cases do in it. */
async function joiningWorld(prisma: PrismaClient, tag: string, capacity: number) {
  const center = await makeCenter(prisma, tag);
  const centerId = center.id;
  const manager = await makeMember(prisma, centerId, `${tag}-manager`, "MANAGER");
  const second = await makeMember(prisma, centerId, `${tag}-second`, "MANAGER");
  const teacher = await makeMember(prisma, centerId, `${tag}-teacher`, "TEACHER");
  const room = await makeRoom(prisma, centerId, "Room", capacity);
  let people = 0;
  const student = () => prisma.user.create({ data: { firstName: "Stu", lastName: String((people += 1)), email: `${PREFIX}${tag}-s${people}@kayedu.test`, locale: "en" } });
  const input = (more: Partial<ClassInput> = {}): ClassInput => ({
    teacherId: teacher.id, subjectId: null, gradeId: null, educationSystemId: null, roomId: room.id, extraRoomIds: [], price: 0, centerShareType: "FIXED", centerShareValue: 0,
    lateThresholdMinutes: 15, acceptsNewStudents: true, requiresConfirmation: true, sessionBookingMode: "APPROVAL", startDate: dayMarker("2027-03-11"), endDate: dayMarker("2027-03-25"), ...more,
  });
  const makeClass = async (more: Partial<ClassInput> = {}, slot = { dayOfWeek: 4, startTime: "10:00", endTime: "11:00" }) => {
    const made = await createClassWithSessions(prisma, centerId, { ...input(more), slots: [slot] }, { confirmConflicts: true, actorUserId: manager.id, now: NOW });
    if (!made.ok) throw new Error(json(made));
    return made.classGroupId;
  };
  const edit = (classGroupId: string, more: Partial<ClassUpdateInput>, joining: JoiningAgreement | undefined, actorUserId = manager.id) =>
    updateClassWithSessions(prisma, centerId, classGroupId, { ...input(), ...more }, { confirmConflicts: true, actorUserId, now: NOW, joining });
  const ask = (classGroupId: string, studentUserId: string) => prisma.$transaction((tx) => reserveOrEnroll(tx, { centerId, classGroupId, studentUserId }));
  let booked = 0;
  const book = async (sessionId: string, studentUserId: string) => {
    // One second apart, so "oldest first" is the order they were asked in.
    const now = new Date(NOW.getTime() + (booked += 1) * 1000);
    const result = await prisma.$transaction((tx) => requestBooking(tx, { centerId, sessionId, studentUserId, now }));
    if (!result.ok) throw new Error(json(result));
    return result.booking.id;
  };
  const requests = async (classGroupId: string) =>
    (await prisma.reservation.findMany({ where: { centerId, classGroupId }, orderBy: { requestedAt: "asc" }, select: { status: true } })).map((row) => row.status);
  const enrolled = (classGroupId: string) => prisma.enrollment.count({ where: { centerId, classGroupId, status: "ACTIVE" } });
  const notices = (kind: "ENROLLMENT_APPROVED" | "ENROLLMENT_DECLINED" | "BOOKING_APPROVED" | "BOOKING_DECLINED") => prisma.notification.count({ where: { centerId, kind } });
  const audits = (action: string) => prisma.auditLog.findMany({ where: { centerId, action }, orderBy: { createdAt: "asc" }, select: { after: true, actorUserId: true } });
  return { centerId, manager, second, teacher, room, student, input, makeClass, edit, ask, book, requests, enrolled, notices, audits };
}

const left = (result: Awaited<ReturnType<typeof updateClassWithSessions>>) => (result.ok ? (result.joining ? { approved: result.joining.approved, declined: result.joining.declined, left: Object.fromEntries(result.joining.left.map((row) => [row.reason, row.count])) } : null) : result);

export async function joiningEnrolmentCases(prisma: PrismaClient, check: Check): Promise<void> {
  await withCleanup(prisma, "BUG2 (note 3): changing how students join a class answers the waiting requests", async () => {
    joiningPureCases(check);
    const world = await joiningWorld(prisma, "join", 3);
    const { centerId, edit, ask, requests, enrolled } = world;

    // ── Needs approval → Instant, with one seat fewer than the queue needs ──
    const classId = await world.makeClass({ requiresConfirmation: false });
    const settled = await world.student();
    await ask(classId, settled.id);
    await edit(classId, {}, undefined);
    const queue = [await world.student(), await world.student(), await world.student(), await world.student()];
    for (const person of queue) await ask(classId, person.id);
    await prisma.studentBlock.create({ data: scopedData(centerId, { scope: "CLASS", refId: classId, blockedUserId: queue[1]!.id }) });
    const waitingFour = (await requests(classId)).filter((status) => status === "PENDING").length === 4;

    const asked = await edit(classId, { requiresConfirmation: false, price: 5_000 }, NOT_ASKED);
    const stored = () => prisma.classGroup.findUniqueOrThrow({ where: { id: classId }, select: { requiresConfirmation: true, acceptsNewStudents: true, price: true } });
    check(
      "before saving, the change is refused with its number (4 requests), and nothing of the edit is written",
      waitingFour && !asked.ok && asked.error === "joiningNeedsConfirmation" && sameJson(asked.joining, numbers({ approveEnrolments: 4 })) && sameJson(await stored(), { requiresConfirmation: true, acceptsNewStudents: true, price: 0 }) && (await enrolled(classId)) === 1,
      json(asked),
    );
    const stale = await edit(classId, { requiresConfirmation: false }, agreed({ approveEnrolments: 3 }));
    check("one more student asked since the confirmation: the new number is asked about", !stale.ok && stale.error === "joiningNeedsConfirmation" && stale.joining.approveEnrolments === 4 && (await stored()).requiresConfirmation);
    const without = await edit(classId, { requiresConfirmation: false }, { canResolve: false, confirmed: joiningToken(numbers({ approveEnrolments: 4 })) });
    check("someone who may edit classes but not answer requests cannot answer them this way", !without.ok && without.error === "joiningNotAllowed" && (await stored()).requiresConfirmation && (await enrolled(classId)) === 1);
    check("…and a writer that never asked is refused the same", await edit(classId, { requiresConfirmation: false }, undefined).then((result) => !result.ok && result.error === "joiningNotAllowed"));

    const saved = await edit(classId, { requiresConfirmation: false }, agreed({ approveEnrolments: 4 }));
    check(
      "confirmed: the oldest are approved until the last seat; the blocked one and the one past the last seat stay waiting, each with its reason",
      sameJson(left(saved), { approved: 2, declined: 0, left: { studentBlocked: 1, classFull: 1 } }) && sameJson(await requests(classId), ["CONFIRMED", "PENDING", "CONFIRMED", "PENDING"]) && (await enrolled(classId)) === 3 && !(await stored()).requiresConfirmation,
      json([left(saved), await requests(classId)]),
    );
    const confirms = await world.audits("reservation.confirm");
    const update = (await world.audits("classGroup.update")).at(-1);
    check(
      "each approved student gets the normal notice and the normal audit row; the class's own row carries the counts only",
      (await world.notices("ENROLLMENT_APPROVED")) === 2 && confirms.length === 2 && confirms.every((row) => row.actorUserId === world.manager.id && (row.after as { via?: string }).via === "joiningOption") && sameJson((update?.after as { joining?: unknown } | null)?.joining, { approved: 2, declined: 0, left: { studentBlocked: 1, classFull: 1 } }),
      json(update),
    );
    check("saving again asks and answers nobody: the option did not change", sameJson(left(await edit(classId, { requiresConfirmation: false }, NOT_ASKED)), null) && (await requests(classId)).filter((status) => status === "PENDING").length === 2);

    // ── Closed to new students ──
    const closing = await edit(classId, { requiresConfirmation: false, acceptsNewStudents: false }, agreed({ declineEnrolments: 2 }));
    const rejected = await prisma.reservation.findMany({ where: { centerId, classGroupId: classId, status: "REJECTED" }, select: { id: true, rejectedAt: true, resolvedBy: true } });
    check(
      "\"Accept new students\" off declines the waiting ones, with the notice and no 7-day wait; the students already in keep their places",
      sameJson(left(closing), { approved: 0, declined: 2, left: {} }) && rejected.length === 2 && rejected.every((row) => row.rejectedAt === null && row.resolvedBy === null) && (await world.notices("ENROLLMENT_DECLINED")) === 2 && (await enrolled(classId)) === 3 && (await requests(classId)).filter((status) => status === "CONFIRMED").length === 2,
      json(left(closing)),
    );

    // ── Two staff at the same moment ──
    const pairClass = await world.makeClass({}, { dayOfWeek: 6, startTime: "10:00", endTime: "11:00" });
    const three = [await world.student(), await world.student(), await world.student()];
    for (const person of three) await ask(pairClass, person.id);
    const before = await world.notices("ENROLLMENT_APPROVED");
    const both = await Promise.all([world.manager.id, world.second.id].map((actor) => edit(pairClass, { requiresConfirmation: false }, agreed({ approveEnrolments: 3 }), actor)));
    check(
      "two staff change the option at the same moment: each request is approved once, by one of them, with one notice",
      both.every((result) => result.ok) && sameJson(both.map((result) => (result.ok ? (result.joining?.approved ?? 0) : -1)).sort(), [0, 3]) && (await enrolled(pairClass)) === 3 && (await world.notices("ENROLLMENT_APPROVED")) === before + 3 && (await world.audits("reservation.confirm")).length === 5,
      json(both.map(left)),
    );

    // ── A student asking at the same moment ──
    let stranded = 0;
    for (let round = 0; round < 6; round += 1) {
      const racing = await world.makeClass({}, { dayOfWeek: round % 6, startTime: `${14 + round}:00`, endTime: `${14 + round}:30` });
      const person = await world.student();
      const [change, request] = await Promise.all([edit(racing, { requiresConfirmation: false }, agreed({})), ask(racing, person.id)]);
      const waiting = (await requests(racing)).filter((status) => status === "PENDING").length;
      // Either the change saw the request and asked about it, or the request was enrolled at once.
      if (!request.ok || (change.ok && waiting > 0) || (!change.ok && waiting !== 1)) stranded += 1;
    }
    check("a student asking at that moment is never left waiting on a class that no longer approves", stranded === 0, String(stranded));

    await reopenEnrolmentCases(prisma, check, world);

    // ── What does not answer anyone ──
    const quiet = await world.makeClass({}, { dayOfWeek: 0, startTime: "08:00", endTime: "09:00" });
    await ask(quiet, (await world.student()).id);
    const renamed = await edit(quiet, { price: 1_000 }, undefined);
    const leftOut = await edit(quiet, { acceptsNewStudents: undefined, requiresConfirmation: undefined, sessionBookingMode: undefined, endDate: dayMarker("2027-03-18") }, undefined);
    check("an edit that changes no joining option, or leaves them out (approving an early end), asks and answers nobody", renamed.ok && renamed.joining === null && leftOut.ok && leftOut.joining === null && sameJson(await requests(quiet), ["PENDING"]), json([renamed, leftOut]));
    await prisma.classGroup.update({ where: { id: quiet }, data: { active: false } });
    const asleep = await edit(quiet, { requiresConfirmation: false, endDate: dayMarker("2027-03-18") }, undefined);
    check("an inactive class admits nobody: its request waits until the class is active again", asleep.ok && asleep.joining === null && sameJson(await requests(quiet), ["PENDING"]), json(asleep));
  });
}

/** D-BUG2-9: only a decline by a person starts the 7-day wait. */
async function reopenEnrolmentCases(prisma: PrismaClient, check: Check, world: Awaited<ReturnType<typeof joiningWorld>>): Promise<void> {
  const { centerId, edit, ask } = world;
  const row = (classGroupId: string, studentId: string) => prisma.reservation.findUniqueOrThrow({ where: { classGroupId_studentId: { classGroupId, studentId } } });
  const off = (classGroupId: string, waiting: number, actor = world.manager.id) => edit(classGroupId, { acceptsNewStudents: false }, agreed({ declineEnrolments: waiting }), actor);
  const on = (classGroupId: string) => edit(classGroupId, {}, NOT_ASKED);
  const slot = { dayOfWeek: 1, startTime: "07:00", endTime: "07:30" };

  // ── Off, then on again the next minute ──
  const classId = await world.makeClass({}, slot);
  const waiting = await world.student();
  await ask(classId, waiting.id);
  const closed = await off(classId, 1);
  const closedRow = await row(classId, waiting.id);
  const whileOff = await ask(classId, waiting.id);
  await on(classId);
  const again = await ask(classId, waiting.id);
  check(
    "off, then on again the next minute: the student asks again at once, on the same request",
    closed.ok && closedRow.status === "REJECTED" && closedRow.rejectedAt === null && closedRow.resolvedBy === null && !whileOff.ok && whileOff.error === "notAcceptingStudents" && again.ok && again.kind === "pending" && again.reservationId === closedRow.id,
    json([closedRow, whileOff, again]),
  );
  const audit = (await world.audits("reservation.reject")).at(-1);
  check("the audit row still says who switched it off, and that it was the option", audit?.actorUserId === world.manager.id && (audit.after as { via?: string }).via === "joiningOption", json(audit));

  // ── The same request, declined by a person the second time ──
  await rejectReservation(prisma, centerId, closedRow.id, world.manager.id);
  const refused = await row(classId, waiting.id);
  const cooling = await ask(classId, waiting.id);
  check(
    "then a person declines it: that one starts the wait, and each notice keeps its own words",
    refused.rejectedAt !== null && refused.resolvedBy === world.manager.id && !cooling.ok && cooling.error === "coolingOff" && sameJson(await declineNotices(prisma, closedRow.id), ["closed", "declined"]),
    json([refused, cooling]),
  );

  // ── A personal decline, followed by off and on ──
  const other = await world.student();
  await ask(classId, other.id);
  await off(classId, 1);
  const duringOff = await row(classId, waiting.id);
  await on(classId);
  const still = await ask(classId, waiting.id);
  const free = await ask(classId, other.id);
  check(
    "a personal decline followed by off and on: the wait is the same to the second, for that student only",
    sameJson(duringOff, refused) && sameJson(await row(classId, waiting.id), refused) && !cooling.ok && !still.ok && still.error === "coolingOff" && cooling.error === "coolingOff" && still.cooldownUntil.getTime() === cooling.cooldownUntil.getTime() && free.ok && free.kind === "pending",
    json([still, free]),
  );

  // ── Two staff at the same moment ──
  const both = await world.makeClass({}, slot);
  const one = await world.student();
  await ask(both, one.id);
  const pair = await Promise.all([off(both, 1), off(both, 1, world.second.id)]);
  await on(both);
  const requestId = (await row(both, one.id)).id;
  check(
    "two staff switch it off at the same moment: one decline, one notice, no wait",
    pair.every((result) => result.ok) && sameJson(pair.map((result) => (result.ok ? (result.joining?.declined ?? 0) : -1)).sort(), [0, 1]) && sameJson(await declineNotices(prisma, requestId), ["closed"]) && (await ask(both, one.id).then((result) => result.ok)),
    json(pair.map(left)),
  );

  const [byPerson, byOption] = await meet(prisma, (tx) => rejectReservation(tx, centerId, requestId, world.second.id), () => off(both, 1));
  const personFirst = await row(both, one.id);
  await on(both);
  check(
    "one declines the request while another switches the option off: the person was first, so the wait stands, with one notice",
    byPerson.ok && sameJson(left(byOption), { approved: 0, declined: 0, left: {} }) && personFirst.rejectedAt !== null && personFirst.resolvedBy === world.second.id && sameJson(await declineNotices(prisma, requestId), ["closed", "declined"]) && (await ask(both, one.id).then((result) => !result.ok && result.error === "coolingOff")),
    json([left(byOption), personFirst]),
  );

  const two = await world.student();
  await ask(both, two.id);
  const second = (await row(both, two.id)).id;
  const [, late] = await meet(prisma, (tx) => rejectReservation(tx, centerId, second, world.manager.id, { via: "joiningOption" }), () => rejectReservation(prisma, centerId, second, world.second.id));
  const optionFirst = await row(both, two.id);
  check(
    "…and the option was first: the late press answers nothing and starts no wait",
    !late.ok && late.error === "notPending" && optionFirst.rejectedAt === null && optionFirst.resolvedBy === null && sameJson(await declineNotices(prisma, second), ["closed"]),
    json([late, optionFirst]),
  );

  await on(both);
  await ask(both, two.id);
  const [, withdrawn] = await meet(prisma, (tx) => rejectReservation(tx, centerId, second, world.second.id), () => cancelReservation(prisma, centerId, second, two.id));
  const afterWithdraw = await row(both, two.id);
  check("…and a student withdrawing at the moment a person declines does not escape the wait", !withdrawn.ok && withdrawn.error === "notPending" && afterWithdraw.status === "REJECTED" && afterWithdraw.rejectedAt !== null, json([withdrawn, afterWithdraw]));

  const three = await world.student();
  await ask(both, three.id);
  const third = (await row(both, three.id)).id;
  const seats = await world.enrolled(both);
  const [, approved] = await meet(
    prisma,
    async (tx) => {
      await lockClassRow(tx, centerId, both);
      return rejectReservation(tx, centerId, third, world.manager.id, { via: "joiningOption" });
    },
    () => prisma.$transaction((tx) => confirmReservation(tx, centerId, third, world.second.id)),
  );
  check(
    "one approves the request while another switches the option off: it is never both, and nobody is enrolled",
    !approved.ok && approved.error === "notPending" && (await row(both, three.id)).status === "REJECTED" && (await world.enrolled(both)) === seats && (await prisma.notification.count({ where: { kind: "ENROLLMENT_APPROVED", dedupeKey: { contains: third } } })) === 0,
    json(approved),
  );
}

export async function joiningBookingCases(prisma: PrismaClient, check: Check): Promise<void> {
  await withCleanup(prisma, "BUG2 (note 3): the same for single sessions, and for a revision's own booking", async () => {
    const world = await joiningWorld(prisma, "single", 2);
    const { centerId, edit, book } = world;
    const statuses = async (ids: string[]) => {
      const rows = await prisma.sessionBooking.findMany({ where: { id: { in: ids } }, select: { id: true, status: true } });
      return ids.map((id) => rows.find((row) => row.id === id)?.status);
    };
    const classId = await world.makeClass();
    const sessions = await prisma.session.findMany({ where: { centerId, classGroupId: classId }, orderBy: { date: "asc" }, select: { id: true } });
    const people = [await world.student(), await world.student(), await world.student(), await world.student()];
    const first = [await book(sessions[0]!.id, people[0]!.id), await book(sessions[0]!.id, people[1]!.id), await book(sessions[0]!.id, people[2]!.id)];
    const later = await book(sessions[1]!.id, people[3]!.id);
    const enrolment = await world.ask(classId, people[3]!.id);

    // A revision of the same class has its own option.
    const revision = async (more: { seatLimit: number | null; startTime: string; endTime: string }) => {
      const made = await createManualSession(
        prisma,
        centerId,
        { classGroupId: classId, teacherId: world.teacher.id, date: dayMarker("2027-03-16"), startTime: more.startTime, endTime: more.endTime, roomId: world.room.id, extraRoomIds: [], revision: { seatLimit: more.seatLimit, bookingMode: "APPROVAL", price: null } },
        { confirmConflicts: true, actorUserId: world.manager.id, now: NOW },
      );
      if (!made.ok) throw new Error(json(made));
      return made.sessionId;
    };
    const small = await revision({ seatLimit: 1, startTime: "15:00", endTime: "16:00" });
    const own = [await book(small, people[0]!.id), await book(small, people[1]!.id)];

    const asked = await edit(classId, { sessionBookingMode: "INSTANT" }, NOT_ASKED);
    check("the number is the class's own waiting single-session requests: not the revision's, not the enrolment request", enrolment.ok && !asked.ok && asked.error === "joiningNeedsConfirmation" && sameJson(asked.joining, numbers({ approveBookings: 4 })), json(asked));
    const saved = await edit(classId, { sessionBookingMode: "INSTANT" }, agreed({ approveBookings: 4 }));
    check(
      "approve-all stops at each session's last seat: two of three on the first session, and the one on the next",
      sameJson(left(saved), { approved: 3, declined: 0, left: { sessionFull: 1 } }) && sameJson(await statuses([...first, later]), ["CONFIRMED", "CONFIRMED", "PENDING", "CONFIRMED"]) && (await world.notices("BOOKING_APPROVED")) === 3,
      json([left(saved), await statuses([...first, later])]),
    );
    check("…and the enrolment request and the revision's requests are untouched", sameJson(await world.requests(classId), ["PENDING"]) && sameJson(await statuses(own), ["PENDING", "PENDING"]));
    const off = await edit(classId, { sessionBookingMode: "OFF" }, agreed({ declineBookings: 1 }));
    check("single-session attendance off declines the waiting one; accepted bookings stay accepted", sameJson(left(off), { approved: 0, declined: 1, left: {} }) && sameJson(await statuses([...first, later]), ["CONFIRMED", "CONFIRMED", "REJECTED", "CONFIRMED"]) && (await world.notices("BOOKING_DECLINED")) === 1, json(left(off)));

    // D-BUG2-9: nobody refused it, so it can be asked for again as soon as the option is on.
    await edit(classId, {}, NOT_ASKED);
    const shown = async (id: string) => {
      const row = await prisma.sessionBooking.findUniqueOrThrow({ where: { id }, include: { session: true } });
      return bookingDisplayStatus(row, NOW);
    };
    const closedAs = await shown(first[2]!);
    const askedAgain = await book(sessions[0]!.id, people[2]!.id);
    check("a single session, off then on again: closed for the student, not declined, and asked for again at once", closedAs === "CLOSED" && askedAgain === first[2] && (await shown(askedAgain)) === "PENDING" && sameJson(await declineNotices(prisma, askedAgain), ["closed"]), closedAs);
    await prisma.$transaction((tx) => rejectBooking(tx, centerId, askedAgain, world.manager.id, { now: NOW }));
    check("…and one a person declines still reads as declined", (await shown(askedAgain)) === "REJECTED" && sameJson(await declineNotices(prisma, askedAgain), ["closed", "declined"]));

    // ── A revision's own booking ──
    const change = (id: string, mode: "OFF" | "INSTANT" | "APPROVAL", joining: JoiningAgreement | undefined, clock = NOW, center = centerId) =>
      changeRevisionBooking(prisma, center, id, mode, { actorUserId: world.manager.id, joining, now: clock });
    const askRevision = await change(small, "INSTANT", NOT_ASKED);
    check("a revision asks with its own number, and keeps its option until confirmed", !askRevision.ok && askRevision.error === "joiningNeedsConfirmation" && sameJson(askRevision.joining, numbers({ approveBookings: 2 })) && (await prisma.session.findUniqueOrThrow({ where: { id: small } })).bookingMode === "APPROVAL");
    check("…and needs the Approvals right", await change(small, "INSTANT", { canResolve: false, confirmed: joiningToken(numbers({ approveBookings: 2 })) }).then((result) => !result.ok && result.error === "joiningNotAllowed"));
    const opened = await Promise.all([change(small, "INSTANT", agreed({ approveBookings: 2 })), change(small, "INSTANT", agreed({ approveBookings: 2 }))]);
    check(
      "confirmed twice at the same moment: one approval, up to its one seat; the other request waits",
      opened.every((result) => result.ok) && sameJson(opened.map((result) => (result.ok ? (result.joining?.approved ?? 0) : -1)).sort(), [0, 1]) && sameJson(await statuses(own), ["CONFIRMED", "PENDING"]) && (await world.audits("session.booking.update")).length === 1,
      json([opened, await statuses(own)]),
    );
    const shut = await change(small, "OFF", agreed({ declineBookings: 1 }));
    check("off declines what waits and keeps the accepted booking", shut.ok && shut.joining?.declined === 1 && sameJson(await statuses(own), ["CONFIRMED", "REJECTED"]), json(shut));
    const reopened = await change(small, "APPROVAL", NOT_ASKED);
    check("a revision, off then on again: the student asks again at once", reopened.ok && (await book(small, people[1]!.id)) === own[1] && sameJson(await statuses(own), ["CONFIRMED", "PENDING"]) && sameJson(await declineNotices(prisma, own[1]!), ["closed"]), json(reopened));
    check(
      "only a revision, only before it starts, only at its own branch",
      await Promise.all([
        change(sessions[1]!.id, "OFF", NOT_ASKED).then((result) => !result.ok && result.error === "notFound"),
        change(small, "INSTANT", NOT_ASKED, at("2027-03-16", 15, 5)).then((result) => !result.ok && result.error === "sessionUnavailable"),
        makeCenter(prisma, "single-other").then((other) => change(small, "INSTANT", NOT_ASKED, NOW, other.id)).then((result) => !result.ok && result.error === "notFound"),
      ]).then((all) => all.every(Boolean)),
    );
    // A request whose session has started has expired: it is neither counted nor answered.
    const expiring = await revision({ seatLimit: null, startTime: "18:00", endTime: "19:00" });
    const late = await book(expiring, people[2]!.id);
    await prisma.session.update({ where: { id: expiring }, data: { date: dayMarker("2027-03-09") } });
    check("a request whose session started is not counted and not answered", await change(expiring, "OFF", NOT_ASKED).then(async (result) => !result.ok && result.error === "sessionUnavailable" && sameJson(await statuses([late]), ["PENDING"])));
  });
}

/** D-BUG2-9 for a one-time revision, which has no class: `check:one-off-sessions`. */
export async function revisionReopenCases(prisma: PrismaClient, check: Check): Promise<void> {
  await withCleanup(prisma, "BUG2 (note 3): a one-time revision's booking, off and on again", async () => {
    const world = await joiningWorld(prisma, "reopen", 5);
    const { centerId, book } = world;
    const made = await createOneOffSession(
      prisma,
      centerId,
      { teacherId: world.teacher.id, roomId: world.room.id, extraRoomIds: [], date: dayMarker(DAY), startTime: "10:00", endTime: "11:00", title: "Revision", subjectId: null, gradeId: null, price: 0, centerShareType: "FIXED", centerShareValue: 0, revision: { seatLimit: null, bookingMode: "APPROVAL" } },
      { confirmConflicts: true, actorUserId: world.manager.id, now: NOW },
    );
    if (!made.ok) throw new Error(json(made));
    const id = made.sessionId;
    const change = (mode: "OFF" | "APPROVAL", waiting: number, actorUserId = world.manager.id) =>
      changeRevisionBooking(prisma, centerId, id, mode, { actorUserId, joining: agreed({ declineBookings: waiting }), now: NOW });
    const row = (bookingId: string) => prisma.sessionBooking.findUniqueOrThrow({ where: { id: bookingId } });
    const person = await world.student();

    const asked = await book(id, person.id);
    const shut = await change("OFF", 1);
    const closed = await row(asked);
    await change("APPROVAL", 0);
    check("off, then on again the next minute: the student asks again at once", shut.ok && shut.joining?.declined === 1 && closed.status === "REJECTED" && closed.resolvedBy === null && (await book(id, person.id)) === asked && (await row(asked)).status === "PENDING", json([shut, closed]));

    const both = await Promise.all([change("OFF", 1), change("OFF", 1, world.second.id)]);
    check("two staff switch it off at the same moment: one decline, one notice for it", both.every((result) => result.ok) && sameJson(both.map((result) => (result.ok ? (result.joining?.declined ?? 0) : -1)).sort(), [0, 1]) && sameJson(await declineNotices(prisma, asked), ["closed", "closed"]), json(both));

    await change("APPROVAL", 0);
    await book(id, person.id);
    const [declined, off] = await meet(prisma, (tx) => rejectBooking(tx, centerId, asked, world.second.id, { now: NOW }), () => change("OFF", 1));
    check("one declines the booking while another switches it off: the person's answer stands, with one notice", declined.ok && off.ok && off.joining?.declined === 0 && (await row(asked)).resolvedBy === world.second.id && sameJson(await declineNotices(prisma, asked), ["closed", "closed", "declined"]), json(off));
  });
}
