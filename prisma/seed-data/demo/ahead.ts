/**
 * Bright Path's next three weeks: what is beside the weekly lessons that the
 * classes made by themselves — a cancelled one, a moved one, a holiday, a shorter
 * day, a day that is nearly full, and revisions and an exam with bookings.
 */
import { saveSpecialDays } from "../../../lib/db/branch-hours.ts";
import { addHoliday } from "../../../lib/db/holidays.ts";
import { confirmBooking, requestBooking, staffBookSession } from "../../../lib/db/session-bookings.ts";
import { WRITE_TRANSACTION_OPTIONS } from "../../../lib/db/session-lifecycle.ts";
import { cancelSession, rescheduleSession } from "../../../lib/db/sessions.ts";
import { addDays, dateKey } from "../../../lib/scheduling.ts";
import { HOUR, MINUTE, must, pastAudit, type Demo, type DemoCentre } from "./context.ts";
import { classFree, classOf, ensureSession, type ExtraSession } from "./events.ts";
import { DEMO_ACCOUNTS } from "./plan.ts";

const FRIDAY = 5;

/** The first such day that many days from today or later. */
export function dayAhead(demo: Pick<Demo, "today">, from: number, friday: boolean): Date {
  let day = addDays(demo.today, from);
  while ((day.getUTCDay() === FRIDAY) !== friday) day = addDays(day, 1);
  return day;
}
/** The days of the tour that are not found by looking at the calendar: each on its own. */
export const demoDays = (demo: Pick<Demo, "today">) => {
  const days = { cancelled: 2, noRoom: 3, full: 4, short: 6, holiday: 9 };
  const used = new Set<string>();
  return Object.fromEntries(
    Object.entries(days).map(([key, from]) => {
      let day = dayAhead(demo, from, false);
      while (used.has(dateKey(day))) day = dayAhead(demo, (day.getTime() - demo.today.getTime()) / 86_400_000 + 1, false);
      used.add(dateKey(day));
      return [key, day];
    }),
  ) as Record<keyof typeof days, Date>;
};

/** The first lesson of a class on that day or later that is still to come as planned. */
const nextLesson = (demo: Demo, centre: DemoCentre, classKey: string, from: Date) =>
  demo.prisma.session.findFirstOrThrow({
    where: { centerId: centre.id, classGroupId: classOf(centre, classKey).id, isManual: false, status: "SCHEDULED", rescheduledToId: null, date: { gte: from } },
    orderBy: [{ date: "asc" }, { startTime: "asc" }],
    select: { id: true, date: true, startTime: true, endTime: true, roomId: true },
  });

async function cancelledAndMoved(demo: Demo): Promise<void> {
  const { prisma } = demo;
  const days = demoDays(demo);
  const now = new Date(demo.anchor.getTime() - 3 * HOUR);
  for (const [centre, cancelKey, moveKey] of [[demo.maadi, "m-math9", "m-eng11"], [demo.heliopolis, "h-math-us10", "h-eng12"]] as const) {
    const cancelled = await prisma.session.count({ where: { centerId: centre.id, classGroupId: classOf(centre, cancelKey).id, status: "CANCELLED", date: { gte: demo.today }, holidayId: null } });
    if (cancelled === 0) {
      const lesson = await nextLesson(demo, centre, cancelKey, days.cancelled);
      must("cancelled lesson", await cancelSession(prisma, centre.id, lesson.id, { now }));
      await prisma.auditLog.create({ data: pastAudit(now, { centerId: centre.id, actorUserId: centre.managerId, action: "session.cancel", entityType: "Session", entityId: lesson.id, before: { status: "SCHEDULED" }, after: { status: "CANCELLED" } }) });
    }
    const moved = await prisma.session.count({ where: { centerId: centre.id, classGroupId: classOf(centre, moveKey).id, rescheduledToId: { not: null }, date: { gte: demo.today } } });
    if (moved === 0) {
      const lesson = await nextLesson(demo, centre, moveKey, addDays(demo.today, 2));
      let next = addDays(lesson.date, 1);
      if (next.getUTCDay() === FRIDAY) next = addDays(next, 1);
      const made = must("moved lesson", await rescheduleSession(prisma, centre.id, lesson.id, { date: next, startTime: "12:00", endTime: "13:30" }, "WARN", "en", { now, confirmConflicts: true, actorUserId: centre.managerId }));
      // The same row as the desk's own Reschedule: the Audit trail names the new session and both times.
      await prisma.auditLog.create({
        data: pastAudit(now, {
          centerId: centre.id,
          actorUserId: centre.managerId,
          action: "session.reschedule",
          entityType: "Session",
          entityId: lesson.id,
          before: { date: lesson.date.toISOString(), startTime: lesson.startTime, endTime: lesson.endTime, roomId: lesson.roomId },
          after: { date: made.session.date.toISOString(), startTime: "12:00", endTime: "13:30", roomId: made.session.roomId, newSessionId: made.session.id },
        }),
      });
    }
  }
}

async function holidayAndHours(demo: Demo): Promise<void> {
  const days = demoDays(demo);
  for (const centre of [demo.maadi, demo.heliopolis]) {
    if ((await demo.prisma.holiday.count({ where: { centerId: centre.id } })) === 0) {
      must("holiday", await addHoliday(demo.prisma, { centerId: centre.id, date: days.holiday, name: "Staff training day", actorUserId: centre.managerId }, demo.anchor));
    }
    if ((await demo.prisma.branchHoursException.count({ where: { centerId: centre.id } })) === 0) {
      must(
        "special hours",
        await saveSpecialDays(demo.prisma, centre.id, { dates: [dateKey(days.short)], closed: false, opensAt: "10:00", closesAt: "20:00", note: "We close early: the building is painted" }, { actorUserId: centre.managerId, confirmed: true, locale: "en", now: demo.anchor }),
      );
    }
  }
}

/** From the morning to the evening, in nearly every room. */
async function fullDay(demo: Demo): Promise<number> {
  const centre = demo.maadi;
  const day = demoDays(demo).full;
  const hours = [["10:00", "11:30"], ["12:00", "13:30"], ["14:00", "15:30"], ["16:00", "17:30"], ["18:00", "19:30"], ["20:00", "21:30"]] as const;
  const made = await demo.prisma.session.count({ where: { centerId: centre.id, date: day, isManual: true } });
  if (made >= 12) return made;
  const keys = centre.classes.map((row) => row.def.key);
  let next = 0;
  let count = 0;
  for (const [start, end] of hours) {
    const taken = await demo.prisma.session.findMany({ where: { centerId: centre.id, date: day, status: "SCHEDULED", startTime: start }, select: { extraRooms: { select: { id: true } } } });
    let free = centre.rooms.length - taken.reduce((sum, row) => sum + 1 + row.extraRooms.length, 0) - (start === "10:00" ? 1 : 0);
    for (let tried = 0; tried < keys.length && free > 0; tried += 1) {
      const classKey = keys[(next + tried) % keys.length];
      if (!(await classFree(demo, centre, classKey, day, { start, end }))) continue;
      await ensureSession(demo, centre, { classKey, day, start, end, kind: "REVISION", share: 0.5, booking: "OFF" });
      free -= 1;
      count += 1;
      next += tried + 1;
      tried = 0;
    }
  }
  return made + count;
}

/** Students ask for a place, and the desk answers some of them. */
async function bookings(demo: Demo, centre: DemoCentre, sessionId: string, classKey: string, plan: { confirmed: number; waiting: number }): Promise<void> {
  const { prisma } = demo;
  if ((await prisma.sessionBooking.count({ where: { centerId: centre.id, sessionId } })) >= plan.confirmed + plan.waiting) return;
  const enrolled = await prisma.enrollment.findMany({
    where: { centerId: centre.id, classGroupId: classOf(centre, classKey).id, status: "ACTIVE" }, select: { studentProfile: { select: { userId: true, privateAt: true, user: { select: { authId: true } } } } }, orderBy: { id: "asc" },
  });
  const account = centre.students.find((student) => student.key === "student")?.userId;
  // The private student who has an account books a revision of her own teacher.
  const salma = demo.people[DEMO_ACCOUNTS.studentPrivate.key];
  const askers = enrolled.map((row) => row.studentProfile).filter((row) => row.user.authId && (!row.privateAt || row.userId === salma)).map((row) => row.userId);
  const order = [...askers.filter((id) => id === account || id === salma), ...askers.filter((id) => id !== account && id !== salma)].slice(0, plan.confirmed + plan.waiting);
  for (const [index, studentUserId] of order.entries()) {
    const now = new Date(demo.anchor.getTime() - (order.length - index) * 47 * MINUTE);
    if (await prisma.sessionBooking.findFirst({ where: { sessionId, studentId: studentUserId }, select: { id: true } })) continue;
    await prisma.$transaction(async (tx) => {
      const asked = must("booking", await requestBooking(tx, { centerId: centre.id, sessionId, studentUserId, now }));
      if (index < plan.confirmed && asked.kind === "pending") {
        const row = await tx.sessionBooking.findFirstOrThrow({ where: { sessionId, studentId: studentUserId }, select: { id: true } });
        must("booking confirmed", await confirmBooking(tx, centre.id, row.id, centre.receptionistId, { now: new Date(now.getTime() + 9 * MINUTE) }));
      }
    }, WRITE_TRANSACTION_OPTIONS);
  }
}

/** The sessions the tour names: found by these again (`learning.ts` puts an exam on one). */
export const REVISION_AHEAD = (demo: Demo): ExtraSession => ({ classKey: "m-phys12", day: dayAhead(demo, 1, true), start: "14:00", end: "16:00", kind: "REVISION", price: 100, seats: 30, booking: "APPROVAL" });
export const EXAM_AHEAD = (demo: Demo): ExtraSession => ({ classKey: "m-phys12", day: dayAhead(demo, 8, true), start: "14:00", end: "16:00", kind: "EXAM", price: 60, seats: 45, booking: "INSTANT" });

async function withBookings(demo: Demo): Promise<void> {
  const { maadi, heliopolis } = demo;
  const revision = await ensureSession(demo, maadi, REVISION_AHEAD(demo));
  await bookings(demo, maadi, revision, "m-phys12", { confirmed: 7, waiting: 3 });
  const exam = await ensureSession(demo, maadi, EXAM_AHEAD(demo));
  await bookings(demo, maadi, exam, "m-phys12", { confirmed: 11, waiting: 0 });
  const chemistry = await ensureSession(demo, maadi, { classKey: "m-chem12", day: dayAhead(demo, 1, true), start: "16:30", end: "18:00", kind: "REVISION", price: 90, seats: 12, booking: "INSTANT" });
  await bookings(demo, maadi, chemistry, "m-chem12", { confirmed: 5, waiting: 0 });
  // The desk kept a place for two who called.
  const callers = await demo.prisma.enrollment.findMany({ where: { classGroupId: classOf(maadi, "m-chem12").id, status: "ACTIVE", studentProfile: { user: { authId: null }, privateAt: null } }, take: 2, orderBy: { id: "asc" }, select: { studentProfileId: true, studentProfile: { select: { userId: true } } } });
  for (const { studentProfileId, studentProfile } of callers) {
    if (await demo.prisma.sessionBooking.findFirst({ where: { sessionId: chemistry, studentId: studentProfile.userId }, select: { id: true } })) continue;
    await demo.prisma.$transaction(async (tx) => {
      must("desk booking", await staffBookSession(tx, { centerId: maadi.id, sessionId: chemistry, studentProfileId, staffUserId: maadi.receptionistId, now: new Date(demo.anchor.getTime() - 5 * HOUR) }));
    }, WRITE_TRANSACTION_OPTIONS);
  }
  const other = await ensureSession(demo, heliopolis, { classKey: "h-phys12", day: dayAhead(demo, 1, true), start: "19:00", end: "20:30", kind: "REVISION", price: 90, seats: 25, booking: "APPROVAL" });
  await bookings(demo, heliopolis, other, "h-phys12", { confirmed: 4, waiting: 2 });
  // No room yet: the branch still has to choose one.
  await ensureSession(demo, maadi, { classKey: "m-math-us11", day: demoDays(demo).noRoom, start: "12:00", end: "13:00", kind: "REVISION", price: 120, room: false });
  await ensureSession(demo, maadi, { classKey: "m-eng12", day: dayAhead(demo, 12, false), start: "12:00", end: "13:30", title: "How to write in the exam", price: 60, cut: { type: "PERCENTAGE", value: 30 } });
}

export async function seedAhead(demo: Demo): Promise<void> {
  demo.line("\n■ Bright Path — the next three weeks");
  await cancelledAndMoved(demo);
  await withBookings(demo);
  const full = await fullDay(demo);
  await holidayAndHours(demo);
  const days = demoDays(demo);
  demo.line(`  a full day on ${dateKey(days.full)} (${full} sessions beside the weekly ones), special hours ${dateKey(days.short)}, a holiday ${dateKey(days.holiday)}`);
}
