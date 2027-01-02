/**
 * Schedule check — BUG10 (D-BUG10): the center's Schedule page.
 *
 * Run with:  npm run check:schedule
 *
 * The one promise of that page is that it and the New session form give the same
 * answer. So the page's own read (`lib/db/schedule-week.ts`) and its own rules
 * (`lib/schedule-week.ts`) are put beside the check a new session really passes
 * (`previewManualSession`, `createOneOffSession`, `createSessionAction`): every
 * gap the page calls free is asked for, every half hour of nine days is asked
 * for, and the two must agree. Then what the page sends to the browser is read
 * for a name, a phone or an amount that has no business there.
 *
 * Writes only its own branches (`schedule-check-*`) and removes them. The clock
 * is fixed (Wednesday 10 March 2027, 2:10 PM in Cairo) except where a page is
 * really rendered: a page has no clock to be given.
 */
import { randomUUID } from "node:crypto";
import { readdirSync } from "node:fs";
import { join } from "node:path";

import { Prisma, PrismaClient, type Role } from "@prisma/client";

import { DEFAULT_ROLE_GRANTS } from "../lib/auth/permissions.ts";
import { saveSpecialDays, saveWeeklyHours } from "../lib/db/branch-hours.ts";
import { createOneOffSession, previewManualSession } from "../lib/db/class-sessions.ts";
import { loadScheduleWeek } from "../lib/db/schedule-week.ts";
import { cancelSession, rescheduleSession } from "../lib/db/sessions.ts";
import { scopedData } from "../lib/db/tenant-scope.ts";
import { parseTimeToMinutes, zonedClock, zonedDateTimeToUtc, dayMarker } from "../lib/scheduling.ts";
import { timeOf, type TimeRange } from "../lib/room-times.ts";
import { normalizeRoomPair } from "../lib/rooms.ts";
import {
  activeRooms,
  minutesOf,
  narrowFreeDays,
  busyLevel,
  busyParts,
  dayFreeTimes,
  dayLanes,
  dayState,
  daySummary,
  findFreeTimes,
  freeGaps,
  freeLines,
  freeTimesMessage,
  goneGaps,
  inLane,
  openHours,
  roomsFor,
  scheduleDays,
  sessionCount,
  sheetDays,
  slotInGap,
  stackRows,
  thingsToLookAt,
  weekSpan,
  type ScheduleDay,
  type ScheduleRoom,
  type ScheduleSession,
  type ScheduleWeek,
} from "../lib/schedule-week.ts";
import { classRequestPayload, readClassRequest, readSessionRequest, sessionRequestPayload } from "../lib/teacher-requests.ts";
import { deleteAuditRows } from "./lib/audit-maintenance.ts";
import { isQuestion } from "./lib/counted-query.ts";
import { gatePrisma } from "./lib/gate-db.ts";
import { pageOutputs, type PageRequest } from "./lib/page-output.ts";
import { closeRealActions, form, realActions, signIn } from "./lib/real-actions.ts";
import { sameJson } from "./lib/same-json.ts";
import { readSource } from "./lib/source.ts";

const prisma = await gatePrisma();

const STEM = "schedule-check";
const TZ = "Africa/Cairo";
const ROOT = join(import.meta.dirname, "..");
const read = (path: string) => readSource(join(ROOT, path));
/** Every source file under a folder. */
const sources = (folder: string) =>
  readdirSync(join(ROOT, folder), { recursive: true, encoding: "utf8" })
    .filter((file) => /\.tsx?$/.test(file))
    .map((file) => read(join(folder, file)));
const json = (value: unknown) => JSON.stringify(value);

const TODAY = "2027-03-10";
/** 2:10 PM on that Wednesday. */
const NOW = zonedDateTimeToUtc(TODAY, 14 * 60 + 10, TZ);
const [YESTERDAY, THU, FRI, SAT, SUN, MON, TUE, WED] = ["2027-03-09", "2027-03-11", "2027-03-12", "2027-03-13", "2027-03-14", "2027-03-15", "2027-03-16", "2027-03-17"] as const;

let failures = 0;
function check(name: string, passed: boolean, detail = "") {
  if (passed) return void console.log(`  PASS  ${name}`);
  failures += 1;
  console.error(`  FAIL  ${name}${detail ? ` — ${detail}` : ""}`);
}

async function cleanup() {
  const centers = await prisma.center.findMany({ where: { slug: { startsWith: STEM } }, select: { id: true, organizationId: true } });
  const ids = centers.map((center) => center.id);
  if (ids.length > 0) {
    await deleteAuditRows(prisma, { centerId: { in: ids } });
    await prisma.notification.deleteMany({ where: { centerId: { in: ids } } });
    await prisma.payment.deleteMany({ where: { centerId: { in: ids } } });
    await prisma.center.deleteMany({ where: { id: { in: ids } } });
    await prisma.organization.deleteMany({ where: { id: { in: centers.map((center) => center.organizationId) } } });
  }
  await prisma.user.deleteMany({ where: { email: { startsWith: STEM } } });
  await prisma.catalogEducationSystem.deleteMany({ where: { nameEn: { startsWith: STEM } } });
}

// ── The rules, with no database ─────────────────────────────────────────────

const slot = (text: string): TimeRange => ({ startTime: text.split("-")[0]!, endTime: text.split("-")[1]! });
const show = (ranges: readonly TimeRange[]) => ranges.map((range) => `${range.startTime}-${range.endTime}`).join(" ");
const minutes = (range: TimeRange) => parseTimeToMinutes(range.endTime) - parseTimeToMinutes(range.startTime);

function rule() {
  const rooms: ScheduleRoom[] = [
    { id: "a", name: "A", capacity: 24, active: true },
    { id: "b", name: "B", capacity: 30, active: true },
    { id: "c", name: "C", capacity: 12, active: true },
    { id: "off", name: "Off", capacity: 90, active: false },
  ];
  const session = (id: string, time: string, roomIds: string[], more: Partial<ScheduleSession> = {}): ScheduleSession => ({
    id, label: id, teacherId: "t1", teacherName: "T", ...slot(time), roomIds, kind: "class", status: "SCHEDULED", holds: true, seats: { taken: 0, of: 0 }, ...more,
  });
  const day = (sessions: ScheduleSession[], more: Partial<ScheduleDay> = {}): ScheduleDay => ({
    day: THU, hours: { closed: false, opensAt: "10:00", closesAt: "20:00" }, holiday: null, paused: false, sessions, requests: [], ...more,
  });
  const clock = { today: TODAY, nowMinutes: 850, pausedUntil: null };

  console.log("\nThe nine days, and the days Egypt moves its clock");
  check("yesterday, today and the next seven days", sameJson(scheduleDays(TODAY, null), [YESTERDAY, TODAY, THU, FRI, SAT, SUN, MON, TUE, WED]));
  check("none before the branch's data window", scheduleDays(TODAY, TODAY)[0] === TODAY && scheduleDays(TODAY, "2020-01-01").length === 9);
  // The clock goes forward on the last Friday of April and back at the end of the last Thursday of October.
  for (const [name, moved] of [["spring", "2027-04-30"], ["autumn", "2027-10-28"]] as const) {
    const days = scheduleDays(moved, null);
    const noon = zonedClock(zonedDateTimeToUtc(moved, 12 * 60, TZ), TZ);
    const before = zonedClock(zonedDateTimeToUtc(days[0]!, 23 * 60 + 30, TZ), TZ);
    check(
      `${name}: nine different days, noon is noon and 11:30 PM the evening before is still that day`,
      new Set(days).size === 9 && days[1] === moved && noon.dayKey === moved && noon.minutes === 720 && before.dayKey === days[0] && before.minutes === 1410,
      json({ days, noon, before }),
    );
    const moving = day([session("s", "13:00-15:00", ["a"])], { day: moved });
    check(
      `${name}: the free times of that day are the ones on the wall`,
      show(freeGaps(moving, ["a"], { ...clock, today: days[0]! })) === "10:00-13:00 15:00-20:00" && show(freeGaps(moving, ["a"], { ...clock, today: moved, nowMinutes: noon.minutes })) === "12:00-13:00 15:00-20:00",
    );
  }

  console.log("\nHow busy a day is");
  const busy = day([session("one", "12:00-14:00", ["a"]), session("two", "13:00-15:00", ["b", "c"]), session("gone", "16:00-17:00", ["a"], { holds: false, status: "CANCELLED" })]);
  const parts = busyParts(busy, rooms).map((part) => `${timeOf(part.from)}-${timeOf(part.to)}:${part.freeRoomIds.join("")}`);
  check("the bar is cut where a room is taken or let go, and a cancelled session is not in it", sameJson(parts, ["10:00-12:00:abc", "12:00-13:00:bc", "13:00-14:00:", "14:00-15:00:a", "15:00-20:00:abc"]), parts.join(" "));
  check("a room switched off is not one of the rooms", busyParts(busy, rooms).every((part) => part.freeRoomIds.length + part.taken === 3));
  check("empty, fuller, full", busyParts(busy, rooms).map(busyLevel).join() === "0,1,4,2,0");
  const summary = daySummary(busy, rooms, clock);
  check("the words say when it is full", summary.kind === "full" && summary.startTime === "13:00" && summary.endTime === "14:00" && summary.times === 1 && !summary.allDay, json(summary));
  check("…or how many rooms are free at the busiest moment", sameJson(daySummary(day([session("one", "12:00-14:00", ["a"])]), rooms, clock), { kind: "atLeast", free: 2, rooms: 3 }));
  check("…or that all are", sameJson(daySummary(day([]), rooms, clock), { kind: "allFree", rooms: 3 }));
  check(
    "today counts only what is left: a morning that was full does not make the evening full",
    sameJson(daySummary({ ...busy, day: TODAY }, rooms, { ...clock, nowMinutes: 15 * 60 }), { kind: "allFree", rooms: 3 }) && daySummary({ ...busy, day: TODAY }, rooms, { ...clock, nowMinutes: 20 * 60 }).kind === "over",
  );
  check("two sessions at the same time without a room take none", busyParts(day([session("x", "12:00-14:00", [])]), rooms).every((part) => part.taken === 0));

  console.log("\nGaps, as they are drawn and pressed");
  check("shorter than half an hour is neither named nor offered", show(freeGaps(day([session("x", "10:20-12:00", ["a"]), session("y", "12:30-20:00", ["a"])]), ["a"], clock)) === "12:00-12:30");
  check("a gap already gone today is separate from what is left of it", show(goneGaps(day([session("x", "12:00-13:00", ["a"])], { day: TODAY }), ["a"], clock)) === "10:00-12:00 13:00-14:10" && show(freeGaps(day([session("x", "12:00-13:00", ["a"])], { day: TODAY }), ["a"], clock)) === "14:10-20:00");
  check("yesterday offers nothing", freeGaps(day([], { day: YESTERDAY }), ["a"], clock).length === 0 && show(goneGaps(day([], { day: YESTERDAY }), ["a"], clock)) === "10:00-20:00");
  check("pressed at 1:40 PM: from 1:30, two hours; near the end it moves back to fit; in a short gap it is the gap", show([slotInGap(slot("12:00-20:00"), 120, 820), slotInGap(slot("12:00-20:00"), 120, 1190), slotInGap(slot("12:00-13:00"), 120, 760), slotInGap(slot("12:10-20:00"), 60, null)]) === "13:30-15:30 18:00-20:00 12:00-13:00 12:10-13:10");
  check("no hours set: 8 AM to 10 PM, wider if a session needs it", sameJson(openHours(day([], { hours: null })), { opensAt: "08:00", closesAt: "22:00" }) && sameJson(openHours(day([session("x", "07:00-08:00", ["a"])], { hours: null })), { opensAt: "07:00", closesAt: "22:00" }));
  check("the days share one axis, and a closed day with nothing on it does not stretch it", sameJson(weekSpan([day([]), day([session("late", "20:00-22:30", ["a"])]), day([], { hours: { closed: true, opensAt: null, closesAt: null } })]), { from: 600, to: 1380 }));
  check("two blocks at the same time get a row each, and the next one goes back up", stackRows([slot("10:00-12:00"), slot("11:00-13:00"), slot("12:00-14:00")]).join() === "0,1,0");
  check("a session in two rooms is drawn in both", dayLanes(day([session("x", "12:00-13:00", ["a", "b"])]), rooms, { cancelled: false, requests: false }).filter((lane) => inLane({ roomIds: ["a", "b"] }, lane, rooms)).map((lane) => lane.id).join() === "a,b");
  check(
    "a room switched off has a lane only while something is in it, and is never free",
    !dayLanes(day([]), rooms, { cancelled: false, requests: false }).some((lane) => lane.id === "off") && dayLanes(day([session("x", "12:00-13:00", ["off"])]), rooms, { cancelled: false, requests: false }).some((lane) => lane.id === "off") && !dayFreeTimes(day([]), rooms, clock).some((time) => time.sets.some((set) => set.roomIds.includes("off"))),
  );

  console.log("\nRooms for a number of students");
  const links = [{ roomAId: "a", roomBId: "b" }, { roomAId: "b", roomBId: "c" }];
  const sets = (students: number | null) => roomsFor(rooms, links, students).map((set) => set.roomIds.slice().sort().join("+")).join(" ");
  check("any number: every room by itself", sets(null) === "a b c");
  check("20 students: the rooms that hold them, the smallest first, and nothing joined that need not be", sets(20) === "a b");
  check("35 or 50: only linked rooms, together", sets(35) === "b+c a+b" && sets(50) === "a+b", `${sets(35)} / ${sets(50)}`);
  check("60: the middle room with both of its linked rooms", sets(60) === "a+b+c");
  check("80: none", sets(80) === "");
  check("rooms that are not linked are never offered together", !sets(36).includes("a+c"));
  check("a room with no limit holds any number", roomsFor([{ id: "z", name: "Z", capacity: 0, active: true }], [], 500).length === 1);

  console.log("\nThings to look at");
  const kinds = (target: ScheduleDay) => thingsToLookAt(target).map((item) => item.kind).join();
  check("a room booked twice", kinds(day([session("x", "12:00-14:00", ["a"]), session("y", "13:00-15:00", ["a"], { teacherId: "t2" })])) === "room");
  check("a teacher booked twice", kinds(day([session("x", "12:00-14:00", ["a"]), session("y", "13:00-15:00", ["b"])])) === "teacher");
  const three = thingsToLookAt(day([session("x", "12:00-14:00", ["a"]), session("y", "13:00-15:00", ["a"], { teacherId: "t2" }), session("z", "13:30-16:00", ["a"], { teacherId: "t3" })]));
  check("three that run into one another are one thing, from the first moment two are on to the last", three.length === 1 && three[0]!.sessions.length === 3 && three[0]!.kind === "room" && show([three[0]!]) === "13:00-15:00", json(three));
  check("two sessions that share two rooms are one thing", sameJson(thingsToLookAt(day([session("x", "12:00-14:00", ["a", "b"]), session("y", "13:00-15:00", ["b", "a"], { teacherId: "t2" })])).map((item) => (item.kind === "room" ? [...item.roomIds].sort() : item.kind)), [["a", "b"]]));
  check("one after the other is neither", kinds(day([session("x", "12:00-14:00", ["a"]), session("y", "14:00-15:00", ["a"])])) === "");
  check("no room; outside the hours", kinds(day([session("x", "12:00-14:00", [])])) === "noRoom" && kinds(day([session("x", "19:00-21:00", ["a"])])) === "hours");
  check("nothing about a cancelled one, or one that is finished", kinds(day([session("x", "19:00-21:00", [], { holds: false, status: "CANCELLED" }), session("y", "08:00-11:00", [], { status: "COMPLETED" })])) === "");

  console.log("\nA part of the day, or one room");
  const week = [
    { day: "D1", times: [{ ...slot("14:00-20:00"), sets: [{ roomIds: ["a"], capacity: 24 }, { roomIds: ["b"], capacity: 12 }] }, { ...slot("09:00-12:30"), sets: [{ roomIds: ["b"], capacity: 12 }] }] },
    { day: "D2", times: [{ ...slot("22:00-23:59"), sets: [{ roomIds: ["a", "b"], capacity: 36 }] }] },
  ];
  const seen = (more: Partial<Parameters<typeof narrowFreeDays>[1]>) => narrowFreeDays(week, { minutes: 60, part: null, roomId: null, ...more }).map((row) => `${row.day} ${show(row.times)}`).join("; ");
  check("nothing chosen: as it was", seen({}) === "D1 09:00-12:30 14:00-20:00; D2 22:00-23:59", seen({}));
  check(
    "a part of the day cuts a stretch to it, and keeps it only while the session still fits",
    seen({ part: "morning" }) === "D1 09:00-12:00" && seen({ part: "afternoon" }) === "D1 14:00-17:00" && seen({ part: "evening" }) === "D1 17:00-20:00; D2 22:00-23:59" && seen({ part: "morning", minutes: 181 }) === "" && seen({ part: "evening", minutes: 121 }) === "D1 17:00-20:00",
    json([seen({ part: "morning" }), seen({ part: "afternoon" }), seen({ part: "evening" })]),
  );
  check("one room: the times it is free, alone or joined, and no other room's", seen({ roomId: "b" }) === "D1 09:00-12:30 14:00-20:00; D2 22:00-23:59" && seen({ roomId: "a" }) === "D1 14:00-20:00; D2 22:00-23:59" && narrowFreeDays(week, { minutes: 60, part: null, roomId: "a" })[0]!.times[0]!.sets.length === 1);
  check("the last minute of the day is its end: two hours from ten in the evening", minutesOf(slot("22:00-23:59")) === 120 && minutesOf(slot("09:00-10:30")) === 90);

  console.log("\nThe text to send");
  const set = (capacity: number) => ({ roomIds: ["a"], capacity });
  check(
    "a shorter time inside a longer one with as many seats is not said twice; with more seats it is",
    show(freeLines([{ ...slot("14:00-20:00"), sets: [set(24)] }, { ...slot("16:00-18:00"), sets: [set(24)] }])) === "14:00-20:00" && show(freeLines([{ ...slot("14:00-20:00"), sets: [set(24)] }, { ...slot("16:00-18:00"), sets: [set(30)] }])) === "14:00-20:00 16:00-18:00",
  );
  check(
    "a title, then each day with its times, an empty line between days",
    freeTimesMessage([{ day: "D1", times: [{ ...slot("14:00-20:00"), sets: [set(24), set(0)] }] }, { day: "D2", times: [{ ...slot("10:00-12:00"), sets: [set(12)] }] }], { title: "Free", day: (key) => key, line: (line) => `${line.startTime} ${line.seats}` }) === "Free\n\nD1\n14:00 null\n\nD2\n10:00 12",
  );
}

function wiring() {
  console.log("\nHow it is put together");
  const pure = read("lib/schedule-week.ts");
  const loader = read("lib/db/schedule-week.ts");
  const folder = "app/[locale]/(center)/schedule";
  const files = ["page.tsx", "schedule-board.tsx", "use-schedule.ts", "schedule-text.ts", "day-bar.tsx", "week-view.tsx", "session-block.tsx", "day-grid.tsx", "day-list.tsx", "room-chips.tsx", "free-time-finder.tsx", "free-time-day.tsx", "look-at.tsx"].map((name) => ({ name, source: read(`${folder}/${name}`) }));
  const all = files.map((file) => file.source).join("\n");
  check("a free time is `freeRanges`, and `freeRanges` is BUG2's `nextFreeStart`", /freeRanges\(/.test(pure) && !/nextFreeStart\(/.test(pure) && /function freeRanges[\s\S]*?nextFreeStart\(/.test(read("lib/room-times.ts")));
  check("what takes a room is `loadSessionOccupancy`, the read the New session check makes", /loadSessionOccupancy\(db, centerId, locale, dayMarker\(first\), dayMarker\(last\)\)/.test(loader) && /holds: held !== undefined/.test(loader));
  check("the screens work nothing out themselves: no overlap is compared in the folder", !/timeRangesOverlap|nextFreeStart|loadSessionOccupancy/.test(all));
  check("the filters never reach what is free: `freeGaps` and `dayFreeTimes` are given no teacher by the grid or the list", files.filter((file) => /day-(grid|list)|week-view|day-bar/.test(file.name)).every((file) => !/(freeGaps|dayFreeTimes|busyParts)\([^)]*teacher/i.test(file.source)));
  check("no polling: the page asks the server again only when Refresh is pressed", (all.match(/router\.refresh\(\)/g) ?? []).length === 1 && !/fetch\(|EventSource|WebSocket/.test(all) && !/set(Interval|Timeout)\([^;]*refresh/.test(all));
  const dialogData = read("app/[locale]/(center)/sessions/new-session-data.ts");
  check(
    "New session is given the same things on both pages, by one builder; here its teachers come without a phone, and with the one default-subject rule",
    [read(`${folder}/page.tsx`), read("app/[locale]/(center)/sessions/page.tsx")].every((source) => /loadNewSession\(db\)/.test(source) && /await newSessionProps\(ctx, \{/.test(source)) &&
      /phone: null,/.test(dialogData) && !/teacher\.phone/.test(dialogData) && /defaultSubjectId: teacherDefaultSubject\(teacher\)/.test(dialogData),
  );
  check(
    "changing the day fetches nothing, not even the pages behind the sessions' links",
    /window\.history\.replaceState\(/.test(all) && !/router\.(push|replace)\(/.test(all) && files.filter((file) => /look-at|session-block/.test(file.name)).every(({ source }) => (source.match(/href=\{/g) ?? []).length === (source.match(/prefetch=\{false\}/g) ?? []).length),
  );
  check("the page and the print page each ask for `session.view`, after the branch", [read(`${folder}/page.tsx`), read("app/[locale]/(print)/schedule/print/page.tsx")].every((source) => /requireBranchScope\(ctx\)[\s\S]*requirePermission\(ctx, "session\.view"\)[\s\S]*loadScheduleWeek\(/.test(source)));
  check("the print is A4, landscape", /@page \{ size: A4 landscape/.test(read("app/[locale]/(print)/schedule/print/page.tsx")));
  check("the Dashboard has one link to it, beside today's sessions", (read("app/[locale]/(center)/dashboard/page.tsx").match(/ROUTES\.centerSchedule/g) ?? []).length === 1);
  const others = ["(teacher)", "(student)", "(parent)", "(assistant)"].flatMap((area) => sources(`app/[locale]/${area}`));
  check("nothing for a teacher, a student or a parent", others.length > 50 && others.every((source) => !/schedule-week|centerSchedule/.test(source)));
  check("CI runs this gate", read(".github/workflows/ci.yml").includes("npm run check:schedule"));
}

// ── A branch ────────────────────────────────────────────────────────────────

type Branch = { id: string; rooms: Record<string, string>; links: number };

async function branch(tag: string, rooms: [string, number][], linked: [string, string][] = []): Promise<Branch> {
  const name = `${STEM}-${tag}`;
  const center = await prisma.center.create({ data: { slug: name, name, nameEn: name, organization: { create: { name } }, settings: { create: { timezone: TZ } } } });
  const made: Record<string, string> = {};
  for (const [room, capacity] of rooms) made[room] = (await prisma.room.create({ data: scopedData(center.id, { name: room, capacity }) })).id;
  if (linked.length > 0) await prisma.roomLink.createMany({ data: linked.map(([a, b]) => scopedData(center.id, normalizeRoomPair(made[a]!, made[b]!)!)) });
  await prisma.permissionGrant.createMany({
    data: (Object.keys(DEFAULT_ROLE_GRANTS) as Role[]).flatMap((role) => DEFAULT_ROLE_GRANTS[role].map((action) => ({ centerId: center.id, role, action, allowed: true }))),
  });
  return { id: center.id, rooms: made, links: linked.length };
}

async function member(centerId: string, tag: string, role: Role, more: { lastName?: string; phone?: string } = {}) {
  const user = await prisma.user.upsert({
    where: { email: `${STEM}-${tag}@kayedu.test` },
    update: {},
    create: { firstName: "Acc", lastName: tag, email: `${STEM}-${tag}@kayedu.test`, authId: randomUUID(), locale: "en" },
  });
  await prisma.membership.create({ data: scopedData(centerId, { userId: user.id, role, joinedAt: new Date(), firstName: "Mr", lastName: more.lastName ?? tag, phone: more.phone ?? null }) });
  return user;
}

type Booking = { teacherId: string; date: string; time: string; roomIds: string[]; title?: string; price?: number; now?: Date; confirm?: boolean };

const attempt = (centerId: string, actorUserId: string, booking: Booking) =>
  createOneOffSession(
    prisma,
    centerId,
    { teacherId: booking.teacherId, roomId: booking.roomIds[0]!, extraRoomIds: booking.roomIds.slice(1), date: dayMarker(booking.date), ...slot(booking.time), title: booking.title ?? "Booked", subjectId: null, gradeId: null, price: booking.price ?? 0, centerShareType: "FIXED", centerShareValue: 0 },
    { confirmConflicts: booking.confirm ?? false, actorUserId, now: booking.now ?? NOW },
  );

async function book(centerId: string, actorUserId: string, booking: Booking): Promise<string> {
  const made = await attempt(centerId, actorUserId, { confirm: true, ...booking });
  if (!made.ok) throw new Error(`fixture refused: ${json(made)}`);
  return made.sessionId;
}

const loadWeek = (centerId: string, options: { now?: Date; requests?: boolean; floor?: Date | null; db?: PrismaClient; locale?: string } = {}): Promise<ScheduleWeek> =>
  loadScheduleWeek(options.db ?? prisma, centerId, { timeZone: TZ, locale: options.locale ?? "en", now: options.now ?? NOW, floor: options.floor ?? null, requests: options.requests ?? false });

const on = (week: ScheduleWeek, day: string): ScheduleDay => week.days.find((row) => row.day === day)!;

/** What the New session form would say about a slot, with nothing agreed to. */
const warnings = async (centerId: string, teacherId: string, day: string, time: TimeRange, roomIds: readonly string[]) =>
  (await previewManualSession(prisma, centerId, { classGroupId: null, teacherId, roomId: roomIds[0]!, extraRoomIds: roomIds.slice(1), date: dayMarker(day), ...time }, { now: NOW })).conflicts;

/** `work` for every item, a few at a time. */
async function each<T, R>(items: readonly T[], work: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: 8 }, async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await work(items[index]!);
    }
  }));
  return results;
}

/** Five minutes more at each end that something other than the clock closes. */
function stretched(gap: TimeRange, day: string): TimeRange[] {
  const [from, to] = [parseTimeToMinutes(gap.startTime), parseTimeToMinutes(gap.endTime)];
  const byClock = day === TODAY && from === 14 * 60 + 10;
  return [...(byClock ? [] : [{ startTime: timeOf(from - 5), endTime: gap.endTime }]), { startTime: gap.startTime, endTime: timeOf(to + 5) }];
}

/** The half hours where the page and the New session form disagree about a room. */
async function disagreements(week: ScheduleWeek, centerId: string, teacherId: string): Promise<string[]> {
  const asked = week.days
    .filter((day) => day.day >= week.today && dayState(day) === "open")
    .flatMap((day) =>
      activeRooms(week.rooms).flatMap((room) => {
        const gaps = freeGaps(day, [room.id], week, { atLeast: 5 });
        const first = day.day === week.today ? Math.ceil(week.nowMinutes / 30) * 30 : 7 * 60;
        return Array.from({ length: Math.floor((23 * 60 + 30 - first) / 30) }, (_, index) => {
          const time = { startTime: timeOf(first + index * 30), endTime: timeOf(first + index * 30 + 30) };
          return { day: day.day, room, time, free: gaps.some((gap) => gap.startTime <= time.startTime && gap.endTime >= time.endTime) };
        });
      }),
    );
  const found = await each(asked, async (one) => {
    const warned = (await warnings(centerId, teacherId, one.day, one.time, [one.room.id])).length > 0;
    return warned === one.free ? `${one.day} ${one.room.name} ${show([one.time])}: page ${one.free ? "free" : "busy"}, form ${warned ? "warns" : "does not"}` : null;
  });
  return [`${asked.length} asked`, ...found.filter((row): row is string => row !== null)];
}

async function sameAnswer() {
  console.log("\nThe page and New session give one answer");
  const at = await branch("a", [["Room 1", 24], ["Room 2", 30], ["Room 3", 12], ["Room 4", 40], ["Room 5", 18]], [["Room 1", "Room 2"], ["Room 2", "Room 3"]]);
  const manager = await member(at.id, "manager", "MANAGER");
  // Two who teach, and one with nothing booked: whoever asks "is this room free?" is not busy themselves.
  const [t1, t2, idle] = [await member(at.id, "t1", "TEACHER"), await member(at.id, "t2", "TEACHER"), await member(at.id, "idle", "TEACHER")];
  const R = (...names: number[]) => names.map((name) => at.rooms[`Room ${name}`]!);
  const put = (teacherId: string, date: string, time: string, ...rooms: number[]) => book(at.id, manager.id, { teacherId, date, time, roomIds: R(...rooms) });

  // Friday closed; the rest 10 to 9. Saturday has hours of its own.
  const hours = [0, 1, 2, 3, 4, 5, 6].map((dayOfWeek) => (dayOfWeek === 5 ? { dayOfWeek, closed: true, opensAt: null, closesAt: null } : { dayOfWeek, closed: false, opensAt: "10:00", closesAt: "21:00" }));
  const savedHours = await saveWeeklyHours(prisma, at.id, hours, { actorUserId: manager.id, confirmed: true, locale: "en", now: NOW });
  const savedDay = await saveSpecialDays(prisma, at.id, { dates: [SAT], closed: false, opensAt: "12:00", closesAt: "17:00", note: null }, { actorUserId: manager.id, confirmed: true, locale: "en", now: NOW });
  if (!savedHours.ok || !savedDay.ok) throw new Error(json([savedHours, savedDay]));
  await prisma.holiday.create({ data: scopedData(at.id, { date: dayMarker(TUE), name: "Spring break" }) });

  await put(t1.id, TODAY, "10:00-12:00", 1);
  await put(t1.id, TODAY, "15:00-17:00", 1);
  await put(t2.id, TODAY, "13:00-16:30", 2);
  await put(t1.id, THU, "10:20-12:00", 1);
  await put(t2.id, THU, "12:25-14:05", 1);
  await put(t1.id, THU, "14:05-16:00", 1, 2);
  await put(t2.id, SAT, "13:00-15:00", 3);
  for (const room of [1, 2, 3, 4, 5]) await put(room % 2 ? t1.id : t2.id, SUN, "17:00-19:00", room);
  await put(t1.id, SUN, "19:00-20:35", 2, 3);
  const doomed = await put(t2.id, MON, "16:00-18:00", 4);
  const moved = await put(t1.id, MON, "18:00-20:00", 4);
  await prisma.session.create({ data: scopedData(at.id, { teacherId: t2.id, title: "Roomless", date: dayMarker(MON), startTime: "11:00", endTime: "12:00", isManual: true }) });

  let week = await loadWeek(at.id);
  const gaps = (from: ScheduleWeek) => from.days.flatMap((day) => activeRooms(from.rooms).flatMap((room) => freeGaps(day, [room.id], from).map((gap) => ({ day: day.day, room, gap }))));
  const free = gaps(week);
  const warned = await each(free, ({ day, room, gap }) => warnings(at.id, idle.id, day, gap, [room.id]));
  check(`every gap the page calls free passes the New session check with no warning (${free.length} gaps)`, free.length >= 30 && warned.every((rows) => rows.length === 0), json(warned.find((rows) => rows.length > 0)));
  const longer = free.flatMap(({ day, room, gap }) => stretched(gap, day).map((time) => ({ day, room, time })));
  const tooLong = await each(longer, ({ day, room, time }) => warnings(at.id, idle.id, day, time, [room.id]));
  const silent = longer.filter((_, index) => tooLong[index]!.length === 0);
  check(`…and five minutes longer, at either end, gives one (${longer.length} asked)`, silent.length === 0, silent.map((row) => `${row.day} ${row.room.name} ${show([row.time])}`).join(", "));
  const [count, ...differ] = await disagreements(week, at.id, idle.id);
  check(`every half hour of every room on every open day: free on the page exactly when the form does not warn (${count})`, differ.length === 0, differ.slice(0, 5).join("; "));
  // The proof can fail: hide one booking from the page and the same walk finds it.
  const blind = { ...week, days: week.days.map((day) => (day.day === SAT ? { ...day, sessions: [] } : day)) };
  check("that comparison is able to fail: with one session hidden from the page it finds four half hours", (await disagreements(blind, at.id, idle.id)).length - 1 === 4);

  console.log("\nToday, a closed day, a holiday, special hours");
  const today = on(week, TODAY);
  check("today counts only from now: nothing free starts before 2:10 PM", activeRooms(week.rooms).every((room) => freeGaps(today, [room.id], week).every((gap) => gap.startTime >= "14:10")) && show(freeGaps(today, R(1), week)) === "14:10-15:00 17:00-21:00", show(freeGaps(today, R(1), week)));
  check("yesterday is there and offers nothing", week.days[0]!.day === YESTERDAY && freeGaps(week.days[0]!, R(1), week).length === 0);
  check("a closed day says so and offers nothing", dayState(on(week, FRI)) === "closed" && freeGaps(on(week, FRI), R(1), week).length === 0 && (await warnings(at.id, idle.id, FRI, slot("12:00-13:00"), R(1))).length > 0);
  check("a holiday carries its name and offers nothing", dayState(on(week, TUE)) === "holiday" && on(week, TUE).holiday?.name === "Spring break" && freeGaps(on(week, TUE), R(1), week).length === 0);
  check("special hours win over the week's", show(freeGaps(on(week, SAT), R(1), week)) === "12:00-17:00" && show(freeGaps(on(week, SAT), R(3), week)) === "12:00-13:00 15:00-17:00");

  console.log("\nNo room yet, cancelled, moved");
  const monday = on(week, MON);
  const roomless = monday.sessions.find((row) => row.label === "Roomless")!;
  check("a session with no room takes none, has its own lane and is one of the things to look at", roomless.roomIds.length === 0 && activeRooms(week.rooms).every((room) => freeGaps(monday, [room.id], week).some((gap) => gap.startTime <= "11:00" && gap.endTime >= "12:00")) && dayLanes(monday, week.rooms, { cancelled: false, requests: false }).at(-1)?.id === null && thingsToLookAt(monday).some((item) => item.kind === "noRoom" && item.sessions[0]!.id === roomless.id));
  check("before: Room 4 is taken from 4 to 8 PM on Monday", show(freeGaps(monday, R(4), week)) === "10:00-16:00 20:00-21:00");
  const cancelled = await cancelSession(prisma, at.id, doomed, { now: NOW });
  const elsewhere = await rescheduleSession(prisma, at.id, moved, { date: dayMarker(WED), startTime: "11:00", endTime: "13:00" }, "WARN", "en", { now: NOW, actorUserId: manager.id } as never);
  check("(the two are cancelled and moved)", cancelled.ok && elsewhere.ok, json([cancelled, elsewhere]));
  week = await loadWeek(at.id);
  check("a cancelled and a moved session free their room", show(freeGaps(on(week, MON), R(4), week)) === "10:00-21:00" && (await warnings(at.id, idle.id, MON, slot("16:00-20:00"), R(4))).length === 0, show(freeGaps(on(week, MON), R(4), week)));
  check("…the moved one takes it on its new day, once, and is gone from the old", show(freeGaps(on(week, WED), R(4), week)) === "10:00-11:00 13:00-21:00" && !on(week, MON).sessions.some((row) => row.id === moved));
  const dead = on(week, MON).sessions.find((row) => row.id === doomed);
  check("…the cancelled one is kept for whoever asks to see it, and never counted", dead?.status === "CANCELLED" && dead.holds === false && sessionCount(on(week, MON)) === 1);

  console.log("\nFind a free time");
  const any = { minutes: 120, students: null, teacherId: null };
  const found = findFreeTimes(week, week, any);
  check("only on days that are open, from now on, each time at least as long as asked", !found.some((day) => ([YESTERDAY, FRI, TUE] as string[]).includes(day.day)) && found.every((day) => day.times.every((time) => minutes(time) >= 120)) && found[0]!.day === TODAY);
  const answers = (question: typeof any | { minutes: number; students: number | null; teacherId: string | null }) =>
    findFreeTimes(week, week, question).flatMap((day) => day.times.flatMap((time) => time.sets.map((set) => ({ day: day.day, time, set }))));
  for (const teacher of [t1, t2]) {
    const theirs = answers({ minutes: 60, students: null, teacherId: teacher.id });
    const said = await each(theirs, ({ day, time, set }) => warnings(at.id, teacher.id, day, time, set.roomIds));
    const more = await each(theirs.flatMap(({ day, time, set }) => stretched(time, day).map((wider) => ({ day, wider, set }))), ({ day, wider, set }) => warnings(at.id, teacher.id, day, wider, set.roomIds));
    check(`with a teacher chosen, every answer passes for that teacher with no warning at all, and five minutes longer does not (${theirs.length})`, theirs.length > 10 && said.every((rows) => rows.length === 0) && more.every((rows) => rows.length > 0), json(said.find((rows) => rows.length > 0) ?? "five minutes longer"));
  }
  const big = answers({ minutes: 120, students: 50, teacherId: null });
  check("50 students: Room 1 and Room 2 together, 54 seats, and no single room", big.length > 0 && big.every(({ set }) => set.capacity === 54 && sameJson([...set.roomIds].sort(), R(1, 2).sort())), json(big[0]));
  const bigSaid = await each(big, ({ day, time, set }) => warnings(at.id, idle.id, day, time, set.roomIds));
  check("…every one passes the check with both rooms", bigSaid.every((rows) => rows.length === 0));
  check("…and none is a time when only one of them is free", !big.some(({ day, time }) => day === THU && time.startTime < "16:00" && time.endTime > "10:20"), json(big.filter(({ day }) => day === THU).map(({ time }) => time)));
  const pick = big.find(({ day }) => day === THU)!;
  const saved = await attempt(at.id, manager.id, { teacherId: idle.id, date: pick.day, time: `${pick.time.startTime}-${timeOf(parseTimeToMinutes(pick.time.startTime) + 120)}`, roomIds: pick.set.roomIds });
  check("the first of them is saved as it is, with nothing to agree to", saved.ok, json(saved));
  week = await loadWeek(at.id);
  check("…and is no longer offered", !answers({ minutes: 120, students: 50, teacherId: null }).some(({ day, time }) => day === pick.day && time.startTime === pick.time.startTime));
  const twice = await attempt(at.id, manager.id, { teacherId: t2.id, date: pick.day, time: `${pick.time.startTime}-${timeOf(parseTimeToMinutes(pick.time.startTime) + 120)}`, roomIds: [pick.set.roomIds[1]!] });
  check("…a second session in one of the two rooms is warned about", !twice.ok && twice.error === "conflictsNeedConfirmation", json(twice));

  console.log("\nA filter only hides");
  const lanes = dayLanes(on(week, SUN), week.rooms, { cancelled: false, requests: false, roomId: at.rooms["Room 2"] });
  const wholeDay = dayFreeTimes(on(week, SUN), week.rooms, week);
  const oneRoom = dayFreeTimes(on(week, SUN), week.rooms, week, at.rooms["Room 2"]);
  check("a room chosen leaves its lane alone, with the same gaps as before", lanes.length === 1 && lanes[0]!.id === at.rooms["Room 2"] && show(oneRoom) === show(freeGaps(on(week, SUN), R(2), week)) && show(oneRoom) === "10:00-17:00" && oneRoom.every((time) => wholeDay.some((other) => show([other]) === show([time]))), show(oneRoom));

  console.log("\nTeachers' requests");
  const foreign = await branch("other", [["Elsewhere", 99]]);
  const ask = (type: "NEW_CLASS" | "NEW_SESSION", payload: Record<string, unknown>, requestedBy = t1.id) => prisma.changeRequest.create({ data: scopedData(at.id, { type, requestedBy, payload: payload as Prisma.InputJsonValue }) });
  const wish = (more: Record<string, unknown>) => sessionRequestPayload(readSessionRequest({ title: "Extra maths", proposedPrice: 5_000, date: SUN, startTime: "11:00", endTime: "12:00", ...more }));
  await ask("NEW_SESSION", wish({ preferredRoomId: at.rooms["Room 1"] }));
  await ask("NEW_SESSION", wish({ preferredRoomId: foreign.rooms.Elsewhere, title: "Far away" }));
  await ask("NEW_CLASS", classRequestPayload(readClassRequest({ proposedPrice: 5_000, startDate: TODAY, endDate: "2027-06-01", preferredRoomId: at.rooms["Room 3"], slots: [{ dayOfWeek: 0, startTime: "13:00", endTime: "14:00" }, { dayOfWeek: 2, startTime: "13:00", endTime: "14:00" }] })));
  await prisma.changeRequest.create({ data: scopedData(at.id, { type: "NEW_SESSION" as const, requestedBy: t1.id, status: "DECLINED" as const, payload: wish({ title: "Said no" }) as Prisma.InputJsonValue }) });
  const asking = await loadWeek(at.id, { requests: true });
  const sunday = on(asking, SUN).requests;
  check("whoever answers requests sees the waiting ones: each session on its day, a class on every one of its days", sunday.length === 3 && sunday.some((row) => row.type === "class" && row.startTime === "13:00") && !sunday.some((row) => row.label === "Said no"), json(sunday));
  check("…none of a class's days on a holiday", on(asking, TUE).requests.length === 0);
  check("…in the room they would like; a room of another branch is no room here", sameJson(sunday.find((row) => row.label === "Extra maths")?.roomIds, R(1)) && sunday.find((row) => row.label === "Far away")?.roomIds.length === 0);
  check("they never count as busy", sameJson(asking.days.map((day) => activeRooms(asking.rooms).map((room) => freeGaps(day, [room.id], asking))), week.days.map((day) => activeRooms(week.rooms).map((room) => freeGaps(day, [room.id], week)))) && sessionCount(on(asking, SUN)) === sessionCount(on(week, SUN)));
  check("for anyone else they are not read at all", week.days.every((day) => day.requests.length === 0));

  console.log("\nThe text to send names nobody");
  const words = { title: "Free times", day: (day: string) => day, line: (line: { startTime: string; endTime: string; seats: number | null }) => `${line.startTime}-${line.endTime} ${line.seats}` };
  const message = freeTimesMessage(findFreeTimes(asking, asking, { minutes: 60, students: null, teacherId: null }), words);
  const names = [...asking.rooms.map((room) => room.name), ...asking.teachers.map((teacher) => teacher.name), ...asking.days.flatMap((day) => [...day.sessions, ...day.requests].map((row) => row.label))];
  check(`no room, teacher, class or session is in it (${new Set(names).size} names looked for)`, new Set(names).size >= 10 && names.every((name) => !message.includes(name)) && message.split("\n").length > 8, message.slice(0, 200));

  console.log("\nAnother branch");
  await prisma.membership.create({ data: scopedData(foreign.id, { userId: t1.id, role: "TEACHER" as const, joinedAt: new Date(), firstName: "Mr", lastName: "t1" }) });
  const before = json(await loadWeek(at.id, { requests: true }));
  await book(foreign.id, manager.id, { teacherId: t1.id, date: SUN, time: "12:00-14:00", roomIds: [foreign.rooms.Elsewhere!], title: "Secret elsewhere" });
  const after = json(await loadWeek(at.id, { requests: true }));
  check("a teacher busy at another branch changes nothing here, and nothing says so", before === after && !after.includes("Elsewhere") && !after.includes("Secret"));
  const theirs = json(await loadWeek(foreign.id, { requests: true }));
  check("…and the other branch sees its own session and nothing of this one", theirs.includes("Secret elsewhere") && !theirs.includes("Room 1") && !theirs.includes("Booked"));
  check("no phone, price or amount is in what is read", !/phone|price|amount|share/i.test(after));

  console.log("\nA branch on pause");
  await prisma.branchPause.create({ data: scopedData(at.id, { startDate: dayMarker(WED), endDate: dayMarker("2027-03-20"), createdBy: manager.id }) });
  const later = await loadWeek(at.id);
  const onPause = await attempt(at.id, manager.id, { teacherId: idle.id, date: WED, time: "15:00-16:00", roomIds: R(1) });
  check("a pause ahead: its days say so and offer nothing, as New session refuses them; the days before are as they were", later.pausedUntil === null && dayState(on(later, WED)) === "paused" && freeGaps(on(later, WED), R(1), later).length === 0 && !onPause.ok && onPause.error === "branchPaused" && freeGaps(on(later, SUN), R(1), later).length > 0);
  await prisma.branchPause.updateMany({ where: { centerId: at.id }, data: { startDate: dayMarker(TODAY), endDate: dayMarker(THU) } });
  const paused = await loadWeek(at.id);
  const refused = await attempt(at.id, manager.id, { teacherId: idle.id, date: SUN, time: "10:00-11:00", roomIds: R(1) });
  check("paused today: nothing is offered on any day, because New session refuses every day", paused.pausedUntil === THU && findFreeTimes(paused, paused, any).length === 0 && !refused.ok && refused.error === "branchPaused", json([paused.pausedUntil, refused]));
  await prisma.branchPause.deleteMany({ where: { centerId: at.id } });

  console.log("\nThe wall and the window of the branch's data");
  check("printed: today and the next six days", sameJson(sheetDays(week).map((day) => day.day), [TODAY, THU, FRI, SAT, SUN, MON, TUE]));
  const recent = await loadWeek(at.id, { floor: dayMarker(TODAY) });
  check("no day older than the branch's data window is read", recent.days[0]!.day === TODAY && recent.days.length === 8);
}

/** A free branch with no opening hours, and how many questions a week costs. */
async function questions() {
  console.log("\nNo opening hours, and how many questions it asks");
  const at = await branch("quiet", [["Hall", 0]]);
  const manager = await member(at.id, "quiet-manager", "MANAGER");
  const teacher = await member(at.id, "quiet-teacher", "TEACHER");
  const logged = new PrismaClient({ log: [{ emit: "event", level: "query" }] });
  let asked: string[] = [];
  logged.$on("query", (event) => void (isQuestion(event.query) && asked.push(event.query)));
  const measure = async (requests: boolean) => {
    asked = [];
    const week = await loadWeek(at.id, { db: logged, requests });
    const reads = asked.filter((query) => query.startsWith("SELECT") || query.startsWith("WITH"));
    return { week, reads: reads.length, other: asked.length - reads.length };
  };
  try {
    const empty = await measure(true);
    check("an empty week: 8 AM to 10 PM, every day free from there", show(freeGaps(on(empty.week, SUN), [at.rooms.Hall!], empty.week)) === "08:00-22:00" && daySummary(on(empty.week, SUN), empty.week.rooms, empty.week).kind === "allFree");
    const fill = async (rooms: number, days: string[]) => {
      for (let index = 0; index < rooms; index++) {
        const room = await prisma.room.create({ data: scopedData(at.id, { name: `${days[0]}-${index}`, capacity: 20 }) });
        for (const day of days) await book(at.id, manager.id, { teacherId: teacher.id, date: day, time: "10:00-12:00", roomIds: [room.id] });
      }
    };
    const wish = (day: string) => prisma.changeRequest.create({ data: scopedData(at.id, { type: "NEW_SESSION" as const, requestedBy: teacher.id, payload: sessionRequestPayload(readSessionRequest({ title: "Extra", proposedPrice: 5_000, date: day, startTime: "11:00", endTime: "12:00" })) as Prisma.InputJsonValue }) });
    await fill(1, [SUN]);
    await wish(SUN);
    const some = await measure(true);
    const plain = await measure(false);
    await fill(6, [TODAY, THU, SAT, SUN, MON, TUE, WED]);
    for (const day of [THU, SAT, MON, TUE]) await wish(day);
    const many = await measure(true);
    check(
      `the same number of questions for 1 session and for 43, 1 room and 8, 1 request and 5 (${some.reads} and ${many.reads}; ${plain.reads} without the requests; nothing written)`,
      some.reads === many.reads && many.reads <= 40 && plain.reads < many.reads && many.other === 0 && many.week.days.reduce((total, day) => total + sessionCount(day), 0) === 43,
      json([some.reads, many.reads, plain.reads, many.other]),
    );
  } finally {
    await logged.$disconnect();
  }
}

/** What the page really sends, on the real clock: who sees what, and what nobody does. */
async function pages() {
  console.log("\nWhat the page sends to the browser");
  const at = await branch("page", [["Blue room", 24], ["Green room", 12]]);
  const next = await branch("page-other", [["Foreign room", 7]]);
  const owner = await member(at.id, "page-owner", "OWNER");
  const manager = await member(at.id, "page-manager", "MANAGER");
  const desk = await member(at.id, "page-desk", "RECEPTIONIST");
  const books = await member(at.id, "page-books", "ACCOUNTANT");
  const neighbour = await member(next.id, "page-neighbour", "MANAGER");
  const teacher = await member(at.id, "page-teacher", "TEACHER", { lastName: "Physicsman", phone: "+201099887766" });
  const now = new Date();
  const tomorrow = scheduleDays(zonedClock(now, TZ).dayKey, null)[2]!;
  const sessionId = await book(at.id, manager.id, { teacherId: teacher.id, date: tomorrow, time: "12:00-14:00", roomIds: [at.rooms["Blue room"]!], title: "Optics evening", price: 777_700, now });
  await book(next.id, neighbour.id, { teacherId: (await member(next.id, "page-far", "TEACHER", { lastName: "Farteacher" })).id, date: tomorrow, time: "12:00-14:00", roomIds: [next.rooms["Foreign room"]!], title: "Foreign evening", now });
  const student = await prisma.user.create({ data: { firstName: "Studentina", lastName: "Hidden", email: `${STEM}-student@kayedu.test`, locale: "en" } });
  const profile = await prisma.studentProfile.create({ data: scopedData(at.id, { userId: student.id, studentCode: "SCH-0001", firstName: "Studentina", lastName: "Hidden", phone: "+201055443322", parentPhone: "+201044332211" }) });
  await prisma.sessionAttendee.create({ data: scopedData(at.id, { sessionId, studentProfileId: profile.id, attendanceStatus: "PRESENT" as const, isDropIn: true, recordedBy: manager.id }) });
  await prisma.changeRequest.create({ data: scopedData(at.id, { type: "NEW_SESSION" as const, requestedBy: teacher.id, payload: sessionRequestPayload(readSessionRequest({ title: "Asked evening", proposedPrice: 888_800, date: tomorrow, startTime: "16:00", endTime: "17:00", contactPhone: "+201033221100", note: "Private words" })) as Prisma.InputJsonValue }) });

  const PAGE = "app/[locale]/(center)/schedule/page.tsx";
  const PRINT = "app/[locale]/(print)/schedule/print/page.tsx";
  const who = { owner, manager, desk, books, neighbour, teacher };
  const asked: (PageRequest & { who: keyof typeof who; page: "page" | "print" })[] = [
    ...(["en", "ar"] as const).flatMap((locale) => (["manager", "desk"] as const).flatMap((name) => [
      { who: name, page: "page" as const, file: PAGE, userId: who[name].id, locale },
      { who: name, page: "print" as const, file: PRINT, userId: who[name].id, locale },
    ])),
    { who: "owner", page: "page", file: PAGE, userId: owner.id, locale: "en" },
    { who: "books", page: "page", file: PAGE, userId: books.id, locale: "en" },
    { who: "books", page: "print", file: PRINT, userId: books.id, locale: "en" },
    { who: "neighbour", page: "page", file: PAGE, userId: neighbour.id, locale: "en", search: { room: at.rooms["Blue room"]!, teacher: teacher.id, day: tomorrow } },
    { who: "manager", page: "page", file: PAGE, userId: manager.id, locale: "en", search: { room: next.rooms["Foreign room"]!, day: "1999-01-01", teacher: neighbour.id } },
  ];
  const outputs = pageOutputs(asked.map(({ file, userId, locale, search }) => ({ file, userId, locale, search }))).map((output, index) => ({ ...asked[index]!, ...output }));
  const of = (name: keyof typeof who, page: "page" | "print" = "page") => outputs.filter((row) => row.who === name && row.page === page);
  const opened = [...of("owner"), ...of("manager"), ...of("desk"), ...of("manager", "print"), ...of("desk", "print")];
  const stopped = opened.filter((row) => row.stopped.length > 0);
  check("the page and its print open for an Owner, a Manager and a Receptionist, in both languages", opened.length === 10 && stopped.length === 0, stopped.map((row) => `${row.who}/${row.page}/${row.locale}: ${row.stopped.join()}`).join(" | "));
  check("…with the session, its teacher and its room", opened.every((row) => row.output.includes("Optics evening") && row.output.includes("Physicsman") && row.output.includes("Blue room")));
  check("an Accountant, who has no Sessions, gets neither", [...of("books"), ...of("books", "print")].length === 2 && [...of("books"), ...of("books", "print")].every((row) => row.stopped.length > 0 && !row.output.includes("Optics evening")), json(of("books").map((row) => row.stopped)));
  const secrets = ["Studentina", "SCH-0001", "1055443322", "1044332211", "1099887766", "1033221100", "Private words"];
  const leaked = opened.flatMap((row) => secrets.filter((secret) => row.output.includes(secret)).map((secret) => `${row.who}/${row.page}/${row.locale}: ${secret}`));
  check("no student, code or phone is sent, a teacher's phone and what they wrote included", leaked.length === 0, leaked.join(" | "));
  const money = opened.filter((row) => /777700|7,777|888800|8,888|٧٬٧٧٧|٨٬٨٨٨/.test(row.output));
  check("…and no price", money.length === 0, money.map((row) => `${row.who}/${row.page}`).join());
  check("it counts the seats: 1 of 24 taken", of("manager").every((row) => /"taken":1,"of":24/.test(row.output)));
  const creating = (row: { output: string }) => /"newSession":\{/.test(row.output);
  check("New session is there for who may create one, and not sent to a Receptionist who may not", [...of("owner"), ...of("manager")].every(creating) && of("desk").every((row) => /"newSession":null/.test(row.output)));
  check("a waiting request is shown to who answers it, and not sent to the desk or put on the wall", of("manager").every((row) => row.output.includes("Asked evening")) && [...of("desk"), ...of("desk", "print"), ...of("manager", "print")].every((row) => !row.output.includes("Asked evening")));
  const [far] = of("neighbour");
  check("another branch's room, teacher and day in the address bring nothing of that branch", far!.stopped.length === 0 && far!.output.includes("Foreign evening") && !/Optics evening|Blue room|Physicsman/.test(far!.output) && of("manager").every((row) => !/Foreign|Farteacher/.test(row.output)));

  console.log("\nThe form the page opens, by the app's own action");
  const actions = await realActions<{ createSessionAction: (state: object, data: FormData) => Promise<{ status?: string; error?: string; fieldErrors?: object; conflicts?: unknown[] }> }>("app/[locale]/(center)/sessions/actions.ts");
  try {
    const week = await loadScheduleWeek(prisma, at.id, { timeZone: TZ, locale: "en", now, floor: null, requests: false });
    const day = on(week, tomorrow);
    const [, evening] = freeGaps(day, [at.rooms["Blue room"]!], week);
    const system = await prisma.catalogEducationSystem.create({ data: { nameEn: `${STEM} system`, nameAr: `${STEM} system`, active: true } as never });
    try {
      await prisma.centerCatalogSelection.create({ data: { centerId: at.id, kind: "EDUCATION_SYSTEM", educationSystemId: system.id } });
      const post = (time: TimeRange) =>
        actions.createSessionAction({}, form({ locale: "en", mode: "oneOff", title: "From the page", educationSystemId: system.id, teacherId: teacher.id, roomId: at.rooms["Blue room"]!, extraRoomIds: "", date: tomorrow, startTime: time.startTime, endTime: time.endTime, price: "50", centerShareType: "FIXED", shareValue: "10" }));
      const slotted = slotInGap(evening!, 120, null);
      signIn(desk.id, at.id);
      const refused = await post(slotted);
      signIn(manager.id, at.id);
      const overlapping = await post({ startTime: "13:30", endTime: "15:30" });
      const made = await post(slotted);
      check("a Receptionist without the right is refused, whatever the page showed", refused.error === "forbidden", json(refused));
      check("a Manager pressing the gap after 2 PM saves with no warning", evening!.startTime === "14:00" && made.status === "created" && (made.conflicts ?? []).length === 0, json([evening, made]));
      check("…and half an hour earlier would have been warned", overlapping.status !== "created" && (overlapping.conflicts ?? []).length > 0, json(overlapping));
    } finally {
      await prisma.centerCatalogSelection.deleteMany({ where: { educationSystemId: system.id } });
      await prisma.session.updateMany({ where: { educationSystemId: system.id }, data: { educationSystemId: null } });
      await prisma.catalogEducationSystem.delete({ where: { id: system.id } });
    }
  } finally {
    await closeRealActions();
  }
}

try {
  await cleanup();
  rule();
  wiring();
  await sameAnswer();
  await questions();
  await pages();
} catch (error) {
  failures += 1;
  console.error(error);
} finally {
  await cleanup();
  await prisma.$disconnect();
}

console.log(failures === 0 ? "\nAll schedule checks passed." : `\n${failures} schedule check(s) failed.`);
process.exit(failures === 0 ? 0 : 1);
