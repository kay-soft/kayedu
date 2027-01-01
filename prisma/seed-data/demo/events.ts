/**
 * Bright Path's sessions beside the weekly ones: Friday revisions, exams,
 * one-time and quick sessions, one that moved, one whose cut changed, names only
 * (ADD8) — and **today**, which always has a finished, a running and a coming
 * session, whatever the hour the seed first ran.
 *
 * Each is made by the app's own writer, at the moment it would have been made. A
 * past one is then filled in bulk like the weekly ones (`past.ts`).
 */
import type { ShareType } from "@prisma/client";

import { createAttendance } from "../../../lib/db/attendance.ts";
import { createManualSession, createOneOffSession, type ManualSessionSlot, type RevisionSettings } from "../../../lib/db/class-sessions.ts";
import { addFastNames } from "../../../lib/db/fast-attendance.ts";
import { recordPayment, voidPayment, writePaymentRecordAudit } from "../../../lib/db/payments.ts";
import { createQuickSession } from "../../../lib/db/quick-session.ts";
import { changeSessionHours } from "../../../lib/db/session-hours.ts";
import { WRITE_TRANSACTION_OPTIONS, closeSession } from "../../../lib/db/session-lifecycle.ts";
import { rescheduleSession } from "../../../lib/db/sessions.ts";
import { addDays, dateKey } from "../../../lib/scheduling.ts";
import { hashString, hhmm, pool } from "../helpers.ts";
import { bilingualName } from "../names.ts";
import { DAY, HOUR, MINUTE, TZ, at, daysAgo, demoId, must, pastAudit, type Demo, type DemoCentre, type DemoClassRow } from "./context.ts";
import { CLOSED_MINUTES, writePast, type PastSession } from "./past.ts";
import type { DemoTeacherKey } from "./plan.ts";

export const classOf = (centre: DemoCentre, key: string): DemoClassRow => {
  const row = centre.classes.find((item) => item.def.key === key);
  if (!row) throw new Error(`Bright Path has no class ${key}`);
  return row;
};
const FRIDAY = 5;
const roll = (key: string) => (hashString(key) % 1000) / 1000;

// ── Making one ──────────────────────────────────────────────────────────────

export type ExtraSession = {
  day: Date;
  start: string;
  end: string;
  /** The class it belongs to — or, for a one-time session, the one its students and study come from. */
  classKey: string;
  /** Its own title makes it a one-time session, for no class. */
  title?: string;
  kind?: "REVISION" | "EXAM";
  /** EGP; the class's when missing. */
  price?: number;
  cut?: { type: ShareType; value: number };
  seats?: number | null;
  booking?: "OFF" | "APPROVAL" | "INSTANT";
  /** The teacher of that hour, when it is not the class's. */
  teacher?: DemoTeacherKey;
  /** False: no room yet. */
  room?: false;
  /** How many of the class come. */
  share?: number;
  madeAt?: Date;
};

const bookedOf = (row: { roomId: string | null; extraRooms: { roomId: string }[] }) => [row.roomId, ...row.extraRooms.map((room) => room.roomId)];
const overlap = (a: { startTime: string; endTime: string }, b: { start: string; end: string }) => a.startTime < b.end && b.start < a.endTime;

/** What is on at a branch that day. */
const sessionsOn = (demo: Demo, centre: DemoCentre, day: Date) =>
  demo.prisma.session.findMany({
    where: { centerId: centre.id, date: day, status: { not: "CANCELLED" }, rescheduledToId: null },
    select: { startTime: true, endTime: true, teacherId: true, roomId: true, classGroupId: true, extraRooms: { select: { roomId: true } } },
  });

/** The smallest free room that holds them, or none. */
async function freeRoom(demo: Demo, centre: DemoCentre, day: Date, hours: { start: string; end: string }, seats: number): Promise<string | null> {
  const taken = new Set((await sessionsOn(demo, centre, day)).filter((row) => overlap(row, hours)).flatMap(bookedOf));
  const free = centre.rooms.filter((room) => !taken.has(room.id)).sort((a, b) => a.capacity - b.capacity);
  return (free.find((room) => room.capacity >= seats) ?? free.at(-1))?.id ?? null;
}

/** The session, found or made. */
export async function ensureSession(demo: Demo, centre: DemoCentre, extra: ExtraSession): Promise<string> {
  const { prisma } = demo;
  const row = classOf(centre, extra.classKey);
  const teacherId = extra.teacher ? centre.teacherIds[extra.teacher] : row.teacherId;
  const known = await prisma.session.findFirst({ where: { centerId: centre.id, date: extra.day, startTime: extra.start, teacherId, isManual: true }, select: { id: true } });
  if (known) return known.id;
  const seats = extra.seats ?? row.def.size + (row.def.privateStudents ?? 0);
  const slot: ManualSessionSlot = {
    teacherId, date: extra.day, startTime: extra.start, endTime: extra.end, extraRoomIds: [],
    // A form always names a room; the one with none has it taken away after.
    roomId: (await freeRoom(demo, centre, extra.day, extra, Math.ceil(seats * (extra.share ?? 0.7)))) ?? centre.rooms[0].id,
  };
  const revision: RevisionSettings | undefined = extra.kind && { kind: extra.kind, seatLimit: extra.seats ?? null, bookingMode: extra.booking ?? "OFF" };
  const options = { confirmConflicts: true, actorUserId: centre.managerId, locale: "en", now: extra.madeAt ?? new Date(Math.min(at(extra.day, extra.start).getTime() - 3 * DAY, demo.anchor.getTime() - HOUR)) };
  const price = extra.price === undefined ? null : extra.price * 100;
  const cohort = centre.def.cohorts.find((item) => item.key === row.def.cohort)!;
  const { sessionId } = must(
    `session ${extra.classKey} ${dateKey(extra.day)} ${extra.start}`,
    extra.title
      ? await createOneOffSession(
          prisma,
          centre.id,
          {
            ...slot, title: extra.title, ...demo.catalog.place(cohort.system, cohort.grade, row.def.subject), price: price ?? row.price, revision,
            centerShareType: (extra.cut ?? row.def.cut).type, centerShareValue: (extra.cut ?? row.def.cut).value,
          },
          options,
        )
      : await createManualSession(prisma, centre.id, { ...slot, classGroupId: row.id, revision: revision && { ...revision, price, cut: extra.cut ?? null } }, options),
  );
  if (extra.room === false) await prisma.session.updateMany({ where: { id: sessionId, centerId: centre.id }, data: { roomId: null } });
  return sessionId;
}

type Student = { id: string | null; studentProfileId: string; userId: string };
/** Who comes to it: the same part of the class on every run. The people of the tour always do. */
async function comers(demo: Demo, centre: DemoCentre, sessionId: string, extra: ExtraSession): Promise<Student[]> {
  const row = classOf(centre, extra.classKey);
  const always = new Set(centre.students.filter((student) => student.key === "student" || student.key === "malak").map((student) => student.profileId));
  const enrolled = await demo.prisma.enrollment.findMany({
    where: { classGroupId: row.id, centerId: centre.id, status: "ACTIVE", activeSince: { lte: extra.day } },
    select: { studentProfileId: true, studentProfile: { select: { userId: true } } },
    orderBy: { id: "asc" },
  });
  const habits = new Map(centre.students.map((student) => [student.profileId, student.habit]));
  return enrolled
    .filter(({ studentProfileId: id }) => always.has(id) || (!["slipping", "gone"].includes(habits.get(id) ?? "steady") && roll(`${dateKey(extra.day)}:${extra.start}:${id}`) < (extra.share ?? 0.7)))
    .map(({ studentProfileId, studentProfile }) => ({ id: null, studentProfileId, userId: studentProfile.userId }));
}

/** A past one, with everybody who came, what they paid and the teacher's pay. */
export async function ensurePast(demo: Demo, centre: DemoCentre, extra: ExtraSession, order: number): Promise<string> {
  const id = await ensureSession(demo, centre, extra);
  const session = await demo.prisma.session.findUniqueOrThrow({ where: { id }, select: { closedAt: true, priceSnapshot: true, teacherId: true, roomId: true, classGroupId: true, isManual: true } });
  if (session.closedAt) return id;
  const row = classOf(centre, extra.classKey);
  const item: PastSession = { id, date: extra.day, start: extra.start, end: extra.end, position: order, roster: await comers(demo, centre, id, extra), exists: true, optional: { classGroupId: session.classGroupId } };
  await writePast(
    demo,
    centre,
    { ...row, id: session.classGroupId ?? row.id, teacherId: session.teacherId, roomId: session.roomId!, extraRoomIds: [], price: session.priceSnapshot, def: { ...row.def, teacher: extra.teacher ?? row.def.teacher, cut: extra.cut ?? row.def.cut } },
    order,
    [item],
  );
  return id;
}

// ── At the desk, one by one ─────────────────────────────────────────────────

/** Checks students in through the app's own writers, and takes what they pay. */
export async function atTheDesk(
  demo: Demo,
  centre: DemoCentre,
  sessionId: string,
  students: readonly Student[],
  when: (index: number) => Date,
  /** Which method each one pays with; null: they have not paid. */
  paysWith: (index: number) => string | null = (index) => ["Cash", "InstaPay", "Vodafone Cash", centre.def.customMethod.en, "Cash"][index % 5],
): Promise<void> {
  const { prisma } = demo;
  const here = new Set((await prisma.sessionAttendee.findMany({ where: { centerId: centre.id, sessionId }, select: { studentProfileId: true } })).map((row) => row.studentProfileId));
  await pool(students.map((student, index) => ({ student, index })).filter(({ student }) => !here.has(student.studentProfileId)), 3, async ({ student, index }) => {
    const now = when(index);
    await prisma.$transaction(async (tx) => {
      const attendee = await createAttendance(
        tx,
        { centerId: centre.id, sessionId, studentProfileId: student.studentProfileId, enrollmentId: student.id, isDropIn: student.id === null, recordedBy: centre.receptionistId },
        { now },
      );
      const method = centre.methods.find((item) => item.name === paysWith(index));
      if (!method) return;
      const paid = must("payment", await recordPayment(tx, centre.id, attendee.id, method.id, centre.receptionistId, { now }));
      await writePaymentRecordAudit(tx, centre.id, centre.receptionistId, paid.payment);
    }, WRITE_TRANSACTION_OPTIONS);
  });
}

// ── Past ────────────────────────────────────────────────────────────────────

const FRIDAYS: Record<DemoCentre["def"]["key"], Omit<ExtraSession, "day">[]> = {
  maadi: [
    { classKey: "m-phys12", kind: "REVISION", start: "14:00", end: "16:00", price: 100, share: 0.8 },
    { classKey: "m-math12", kind: "REVISION", start: "16:30", end: "18:00", price: 90, share: 0.7 },
    { classKey: "m-chem12", kind: "REVISION", start: "18:30", end: "20:00", price: 90, share: 0.7 },
    { classKey: "m-phys-ig10", kind: "REVISION", start: "14:30", end: "16:00", price: 180, share: 0.8 },
    { classKey: "m-arab12", kind: "REVISION", start: "16:00", end: "17:30", price: 80, share: 0.7 },
    { classKey: "m-math11", kind: "REVISION", start: "17:00", end: "18:30", price: 80, share: 0.7 },
  ],
  heliopolis: [
    { classKey: "h-phys12", kind: "REVISION", start: "19:00", end: "20:30", price: 90, share: 0.7 },
    { classKey: "h-math12", kind: "REVISION", start: "15:00", end: "16:30", price: 90, share: 0.7 },
    { classKey: "h-arab12", kind: "REVISION", start: "17:00", end: "18:30", price: 70, share: 0.7 },
  ],
};

export function pastFridays(demo: Demo): Date[] {
  const days: Date[] = [];
  for (let day = demo.historyStart; day < demo.today; day = addDays(day, 1)) if (day.getUTCDay() === FRIDAY) days.push(day);
  return days;
}

async function pastExtras(demo: Demo): Promise<number> {
  const fridays = pastFridays(demo);
  const jobs: { centre: DemoCentre; extra: ExtraSession; order: number }[] = fridays.flatMap((day, week) =>
    [demo.maadi, demo.heliopolis].flatMap((centre) => {
      const list = FRIDAYS[centre.def.key];
      // Fuller as the exams come nearer.
      const count = centre.def.key === "heliopolis" ? 1 : week < 5 ? 1 : week < 9 ? 2 : 3;
      return Array.from({ length: count }, (_, step) => {
        const extra: ExtraSession = { ...list[(week + step * 2) % list.length], day };
        // Two weeks of the history had a paper exam in place of the revision.
        const exam = week === fridays.length - 3 || week === fridays.length - 7;
        return { centre, extra: exam && step === 0 ? { ...extra, kind: "EXAM" } : extra, order: week * 3 + step };
      });
    }),
  );
  // One-time sessions: a title of their own, no class.
  const weekday = (from: number) => {
    let day = daysAgo(demo, from);
    while (day.getUTCDay() === FRIDAY) day = addDays(day, -1);
    return day;
  };
  jobs.push(
    { centre: demo.maadi, extra: { classKey: "m-eng12", title: "Exam skills workshop", day: weekday(45), start: "12:00", end: "13:30", price: 60, cut: { type: "PERCENTAGE", value: 30 }, share: 0.6 }, order: 2 },
    { centre: demo.maadi, extra: { classKey: "m-bio12", title: "Practical biology: the lab day", day: weekday(17), start: "12:00", end: "14:00", price: 150, cut: { type: "FIXED", value: 5_000 }, share: 0.7 }, order: 3 },
    { centre: demo.heliopolis, extra: { classKey: "h-chem12", title: "Chemistry problem clinic", day: weekday(23), start: "12:30", end: "14:00", price: 80, cut: { type: "PERCENTAGE", value: 25 }, share: 0.7 }, order: 4 },
  );
  await pool(jobs, 3, ({ centre, extra, order }) => ensurePast(demo, centre, extra, order));
  await movedSession(demo);
  await changedSession(demo);
  return jobs.length;
}

/** An extra lesson that was moved to the next day, and took place there. */
async function movedSession(demo: Demo): Promise<void> {
  const centre = demo.maadi;
  const day = daysAgo(demo, 12);
  const extra: ExtraSession = { classKey: "m-math-ig11", day, start: "12:00", end: "13:00", kind: "REVISION", price: 150, madeAt: at(daysAgo(demo, 16), "12:00") };
  const id = await ensureSession(demo, centre, extra);
  const session = await demo.prisma.session.findUniqueOrThrow({ where: { id }, select: { rescheduledToId: true } });
  const next = addDays(day, 1);
  if (!session.rescheduledToId) {
    must("moved session", await rescheduleSession(demo.prisma, centre.id, id, { date: next, startTime: "12:30", endTime: "13:30" }, "WARN", "en", { now: at(daysAgo(demo, 14), "18:00"), confirmConflicts: true, actorUserId: centre.managerId }));
  }
  await ensurePast(demo, centre, { ...extra, day: next, start: "12:30", end: "13:30" }, 5);
}

/** Yesterday's extra lesson: it ran on, and the branch agreed another cut with the teacher while it was open (AA6). It waits to be paid out. */
async function changedSession(demo: Demo): Promise<void> {
  const centre = demo.maadi;
  const day = daysAgo(demo, 1);
  const extra: ExtraSession = { classKey: "m-math-ig10", day, start: "11:00", end: "12:00", kind: "REVISION", price: 160, share: 0.6 };
  const id = await ensureSession(demo, centre, extra);
  const { closedAt } = await demo.prisma.session.findUniqueOrThrow({ where: { id }, select: { closedAt: true } });
  if (closedAt) return;
  await atTheDesk(demo, centre, id, (await comers(demo, centre, id, extra)).slice(0, 9), (index) => at(day, "11:00", -6 + index));
  if ((await demo.prisma.sessionCutChange.count({ where: { centerId: centre.id, sessionId: id } })) === 0) {
    must(
      "changed cut",
      await changeSessionHours(
        demo.prisma,
        { centerId: centre.id, actorUserId: centre.managerId, mayVoidPayments: true },
        id,
        { startTime: "11:00", endTime: "12:30", cut: { type: "PERCENTAGE", value: 30 }, paymentsChoice: "keep" },
        { now: at(day, "11:00", 25), locale: "en", confirmConflicts: true },
      ),
    );
  }
  must("close", await closeSession(demo.prisma, centre.id, id, { closedBy: centre.receptionistId, now: at(day, "12:30", 6) }));
}

// ── Names only (ADD8) ───────────────────────────────────────────────────────

const GUESTS = [
  ["Ahmed Fathy", "Mariam Sobhy", "Youssef Nader", "Laila Hassan", "Omar Ezzat", "Nada Fouad"],
  ["Khaled Samir", "Rana Magdy", "Seif Amin", "Dalia Mounir", "Tamer Ihab"],
  ["Hassan Reda", "Mai Sherif", "Ziad Emad", "Heba Tarek"],
] as const;

async function withNames(demo: Demo, sessionId: string, list: readonly string[], start: Date): Promise<void> {
  const { prisma, maadi: centre } = demo;
  const method = (name: string) => centre.methods.find((item) => item.name === name)!.id;
  // Two paid together, one by one after them, and the last has not paid.
  const groups: [readonly string[], string | null][] = [[list.slice(0, 2), method("Cash")], [list.slice(2, -2), method("InstaPay")], [list.slice(-2, -1), method("Vodafone Cash")], [list.slice(-1), null]];
  for (const [index, [names, paymentMethodId]] of groups.entries()) {
    if (names.length === 0) continue;
    must("fast names", await addFastNames(prisma, { centerId: centre.id, sessionId, formId: demoId("names", sessionId, index), names, paymentMethodId, sameNameOk: true, actorUserId: centre.receptionistId }, { now: new Date(start.getTime() + (index - 4) * 2 * MINUTE) }));
  }
}

/** One paid by mistake and was voided: the row stays on the session as a name with nothing recorded. */
async function voidOneName(demo: Demo, sessionId: string, name: string, now: Date): Promise<void> {
  const { prisma, maadi: centre } = demo;
  const row = await prisma.sessionFastName.findFirstOrThrow({ where: { centerId: centre.id, sessionId, name }, select: { id: true, payments: { where: { voided: false }, select: { id: true } } } });
  if (row.payments.length === 0) return;
  await prisma.$transaction(async (tx) => {
    const paymentId = row.payments[0].id;
    const { payment } = must("void of a name's payment", await voidPayment(tx, centre.id, paymentId, "Paid for a friend by mistake", centre.receptionistId, { now }));
    await tx.auditLog.create({ data: pastAudit(now, { centerId: centre.id, actorUserId: centre.receptionistId, action: "payment.void", entityType: "Payment", entityId: paymentId, before: { amount: payment.amount, voided: false }, after: { voided: true, sessionId } }) });
  }, WRITE_TRANSACTION_OPTIONS);
}

async function fastPast(demo: Demo): Promise<void> {
  const { prisma, maadi: centre } = demo;
  // A quick session whose teacher the center knows by name only.
  const quickDay = daysAgo(demo, 4);
  const quickStart = at(quickDay, "19:45");
  const title = "Robotics evening";
  let quick = (await prisma.session.findFirst({ where: { centerId: centre.id, title, date: quickDay }, select: { id: true, closedAt: true } })) ?? null;
  if (!quick) {
    const made = must(
      "quick session",
      await createQuickSession(
        prisma,
        centre.id,
        {
          title, ...demo.catalog.place("EG", "Grade 11", "Physics"), price: 7_500, centerShareType: "PERCENTAGE", centerShareValue: 40, roomId: centre.rooms[4].id, extraRoomIds: [], startTime: "19:45", lengthMinutes: 75,
          teacher: { name: bilingualName("Hisham", "Ezzat") },
        },
        { confirmConflicts: true, actorUserId: centre.receptionistId, timeZone: TZ, locale: "en", now: new Date(quickStart.getTime() - 10 * MINUTE) },
      ),
    );
    quick = { id: made.sessionId, closedAt: null };
  }
  // Whom the quick session named is on the team since that evening.
  await prisma.membership.updateMany({ where: { centerId: centre.id, role: "TEACHER", firstName: "Hisham", lastName: "Ezzat", createdAt: { gt: quickStart } }, data: { createdAt: quickStart, joinedAt: quickStart } });
  if (!quick.closedAt) {
    await withNames(demo, quick.id, GUESTS[0], quickStart);
    must("close", await closeSession(prisma, centre.id, quick.id, { closedBy: centre.receptionistId, now: at(quickDay, "21:00", 5) }));
  }

  // An open day in physics: students of the class beside people who came once.
  const openDay = daysAgo(demo, 11);
  const open: ExtraSession = { classKey: "m-phys11", title: "Open day: physics by experiment", day: openDay, start: "12:00", end: "13:30", price: 50, cut: { type: "PERCENTAGE", value: 25 } };
  const openId = await ensureSession(demo, centre, open);
  const { closedAt } = await prisma.session.findUniqueOrThrow({ where: { id: openId }, select: { closedAt: true } });
  if (!closedAt) {
    await atTheDesk(demo, centre, openId, (await comers(demo, centre, openId, open)).slice(0, 7), (index) => at(openDay, "12:00", -5 + index));
    await withNames(demo, openId, GUESTS[1], at(openDay, "12:00", 10));
    await voidOneName(demo, openId, GUESTS[1][3], at(openDay, "12:40"));
    must("close", await closeSession(prisma, centre.id, openId, { closedBy: centre.receptionistId, now: at(openDay, "13:30", 5) }));
  }
}

// ── Today ───────────────────────────────────────────────────────────────────

const five = (minutes: number) => Math.round(minutes / 5) * 5;
const DAY_END = 23 * 60 + 55;

/** A finished, a running and a coming session around this minute; an end of the day leaves less room, and in its first two hours nothing is finished yet (null). */
export function aroundNow(minute: number): ({ start: string; end: string } | null)[] {
  const slots = [
    [minute - 170, minute - 80],
    [minute - 30, Math.min(minute + 65, DAY_END)],
    [minute + 80, minute + 170],
  ];
  // Late in the evening the coming one is short and starts at once.
  if (slots[2][1] > DAY_END) slots[2] = [minute + 15, DAY_END];
  return slots.map(([start, end]) => (end - Math.max(5, start) < 20 ? null : { start: hhmm(five(Math.max(5, start))), end: hhmm(five(end)) }));
}

/** Whether nobody of a class, nor its teacher, is somewhere else at that hour, at either branch. */
export async function classFree(demo: Demo, centre: DemoCentre, key: string, day: Date, hours: { start: string; end: string }): Promise<boolean> {
  const row = classOf(centre, key);
  const cohort = new Set(centre.classes.filter((item) => item.def.cohort === row.def.cohort).map((item) => item.id));
  for (const branch of [demo.maadi, demo.heliopolis]) {
    for (const session of await sessionsOn(demo, branch, day)) {
      if (overlap(session, hours) && (session.teacherId === row.teacherId || (session.classGroupId !== null && cohort.has(session.classGroupId)))) return false;
    }
  }
  return true;
}

async function today(demo: Demo): Promise<void> {
  const { today: day, anchor } = demo;
  const minute = Math.round((anchor.getTime() - at(day, "00:00").getTime()) / MINUTE);
  const slots = aroundNow(minute);
  const plans: [DemoCentre, string[]][][] = [
    [[demo.maadi, ["m-chem12", "m-bio12", "m-math-ig11", "m-math9"]], [demo.heliopolis, ["h-chem12", "h-math-us10", "h-eng-ig10"]]],
    [[demo.maadi, ["m-phys12", "m-phys-ig10", "m-math11", "m-math10", "m-math9", "m-eng-us11"]], [demo.heliopolis, ["h-math12", "h-arab11", "h-math-us10", "h-eng-ig10"]]],
    [[demo.maadi, ["m-phys12", "m-phys11", "m-phys-ig10", "m-phys-us12"]], [demo.heliopolis, ["h-arab12", "h-math-ig10", "h-bio-us10"]]],
  ];
  const made: { centre: DemoCentre; extra: ExtraSession }[] = [];
  const plan = async (centre: DemoCentre, keys: string[], hours: { start: string; end: string }, lesson = false) => {
    // Found again by its hour, whichever class it was then.
    const known = await demo.prisma.session.findFirst({ where: { centerId: centre.id, date: day, startTime: hours.start, isManual: true }, select: { classGroupId: true } });
    let key = known ? centre.classes.find((row) => row.id === known.classGroupId)?.def.key : undefined;
    for (const candidate of keys) if (!key && (await classFree(demo, centre, candidate, day, hours))) key = candidate;
    // The one ahead at Maadi is an extra lesson of the class, not a revision: only a lesson can ask for homework at the door (ADD5).
    const extra: ExtraSession = lesson ? { classKey: key ?? keys[0], day, ...hours, share: 0.75 } : { classKey: key ?? keys[0], day, ...hours, kind: "REVISION", price: 80, share: 0.75, booking: "INSTANT" };
    await ensureSession(demo, centre, extra);
    made.push({ centre, extra });
  };
  for (const [index, branches] of plans.entries()) {
    const hours = slots[index];
    if (hours) for (const [centre, keys] of branches) await plan(centre, keys, hours, index === 2 && centre === demo.maadi);
  }
  // Each teacher the tour signs in as has something today, on a Friday too.
  for (const key of ["m-phys12", "m-arab12", "m-chem12"]) {
    const row = classOf(demo.maadi, key);
    if ((await demo.prisma.session.count({ where: { centerId: demo.maadi.id, teacherId: row.teacherId, date: day, status: { not: "CANCELLED" } } })) > 0) continue;
    for (const [start, end] of [["17:45", "19:15"], ["19:30", "21:00"], ["15:45", "17:15"], ["13:30", "15:00"]]) {
      if (!(await classFree(demo, demo.maadi, key, day, { start, end }))) continue;
      await plan(demo.maadi, [key], { start, end });
      break;
    }
  }

  let order = 0;
  for (const { centre, extra } of made) {
    order += 1;
    const end = at(day, extra.end, CLOSED_MINUTES).getTime();
    const start = at(day, extra.start).getTime();
    if (end <= anchor.getTime()) await ensurePast(demo, centre, extra, order * 6 + 1);
    else if (start <= anchor.getTime()) {
      const id = await ensureSession(demo, centre, extra);
      await atTheDesk(demo, centre, id, (await comers(demo, centre, id, extra)).slice(0, 16), (index) => new Date(Math.min(start + (index - 9) * MINUTE, anchor.getTime())), (index) => (index === 6 ? null : ["Cash", "InstaPay", "Cash", "Vodafone Cash", centre.def.customMethod.en][index % 5]));
      if (centre === demo.maadi) {
        await withNames(demo, id, GUESTS[2], new Date(Math.min(start + 12 * MINUTE, anchor.getTime())));
        await voidOneName(demo, id, GUESTS[2][1], new Date(Math.min(start + 15 * MINUTE, anchor.getTime())));
      }
    }
  }

  // The weekly classes that are on right now, half full.
  for (const centre of [demo.maadi, demo.heliopolis]) {
    const running = await demo.prisma.session.findMany({ where: { centerId: centre.id, date: day, isManual: false, status: "SCHEDULED", closedAt: null, rescheduledToId: null }, select: { id: true, startTime: true, classGroupId: true } });
    for (const session of running) {
      const start = at(day, session.startTime).getTime();
      if (start > anchor.getTime()) continue;
      const enrolled = await demo.prisma.enrollment.findMany({ where: { centerId: centre.id, classGroupId: session.classGroupId!, status: "ACTIVE" }, select: { id: true, studentProfileId: true, studentProfile: { select: { userId: true } } }, orderBy: { id: "asc" } });
      const here = enrolled.map((row) => ({ id: row.id, studentProfileId: row.studentProfileId, userId: row.studentProfile.userId })).slice(0, Math.ceil(enrolled.length * 0.7));
      await atTheDesk(demo, centre, session.id, here, (index) => new Date(Math.min(start + (index - 8) * MINUTE, anchor.getTime())));
    }
  }
}

export async function seedEvents(demo: Demo): Promise<void> {
  demo.line("\n■ Bright Path — revisions, exams, one-time and quick sessions, today");
  const count = await pastExtras(demo);
  await fastPast(demo);
  await today(demo);
  demo.line(`  ${count} past sessions beside the weekly ones; today: ${await demo.prisma.session.count({ where: { centerId: { in: [demo.maadi.id, demo.heliopolis.id] }, date: demo.today } })} sessions`);
}

