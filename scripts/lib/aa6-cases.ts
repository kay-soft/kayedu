/**
 * AA6's database cases (D-AA6-1 … D-AA6-7), shared by the gates that own them:
 * `check:session-lifecycle` runs `sessionHoursCases` ("same session, new
 * hours": the two-hour rule, measured from the scheduled start since AA13, live → the end only, overtime, what a class edit
 * leaves alone, the payments kept or voided) and `check:payments` runs
 * `cutResplitCases` (a new branch cut voids and records what was already paid).
 * Each makes its own throwaway branches on an injected clock and removes them,
 * pass or fail.
 */
import type { Payment, PrismaClient } from "@prisma/client";

import { changeAttendanceStatus, createAttendance } from "../../lib/db/attendance.ts";
import { createClassWithSessions, createManualSession, createOneOffSession, updateClassWithSessions, type ClassInput } from "../../lib/db/class-sessions.ts";
import { setSessionDiscount } from "../../lib/db/discounts.ts";
import { ensureDefaultPaymentMethods, listActivePaymentMethods } from "../../lib/db/payment-methods.ts";
import {
  recordPayment,
  sessionReceiptLines,
  sessionReceiptTotals,
  voidPayment,
  type PaymentDiscountChoice,
} from "../../lib/db/payments.ts";
import { refundPayment } from "../../lib/db/refunds.ts";
import { changeSessionHours, type ChangeSessionHoursResult, type SessionHoursChange } from "../../lib/db/session-hours.ts";
import { closeSession, collapseResplitPayments, sessionChangeLog } from "../../lib/db/session-lifecycle.ts";
import { cancelSession, rescheduleSession } from "../../lib/db/sessions.ts";
import { endSupportSession, isSupportReadOnlyMoneyError, startSupportSession } from "../../lib/db/support-sessions.ts";
import { scopedData } from "../../lib/db/tenant-scope.ts";
import { dateKey, dayMarker, zonedDateTimeToUtc } from "../../lib/scheduling.ts";
import { CUT_CHANGED_REASON, overtimeEnd, scheduledStart, sessionHoursError } from "../../lib/session-hours.ts";
import { deleteAuditRows } from "./audit-maintenance.ts";

type Check = (name: string, passed: boolean, detail?: string) => void;

const TZ = "Africa/Cairo";
/** "Now" for most cases: Wednesday 10 March 2027, 12:00 in Cairo. */
const TODAY = "2027-03-10";
const NEXT_WEEK = "2027-03-17";
const at = (key: string, hours: number, minutes = 0) => zonedDateTimeToUtc(key, hours * 60 + minutes, TZ);
const NOW = at(TODAY, 12);
const PREFIX = "aa6-cases-";

async function cleanup(prisma: PrismaClient): Promise<void> {
  const centers = await prisma.center.findMany({
    where: { slug: { startsWith: PREFIX } },
    select: { id: true, organizationId: true },
  });
  const ids = centers.map((center) => center.id);
  if (ids.length > 0) {
    await deleteAuditRows(prisma, { centerId: { in: ids } });
    await prisma.supportSession.deleteMany({ where: { centerId: { in: ids } } });
    await prisma.notification.deleteMany({ where: { centerId: { in: ids } } });
    await prisma.center.deleteMany({ where: { id: { in: ids } } });
    await prisma.organization.deleteMany({ where: { id: { in: centers.map((center) => center.organizationId) } } });
  }
  await prisma.user.deleteMany({ where: { email: { startsWith: PREFIX } } });
}

async function makeCenter(prisma: PrismaClient, tag: string) {
  const center = await prisma.center.create({
    data: {
      slug: `${PREFIX}${tag}`,
      name: `${PREFIX}${tag}`,
      organization: { create: { name: `${PREFIX}${tag}` } },
      settings: { create: { timezone: TZ } },
    },
  });
  await ensureDefaultPaymentMethods(prisma, center.id);
  return center;
}

async function makeUser(prisma: PrismaClient, tag: string, extra: { isPlatformAdmin?: boolean } = {}) {
  return prisma.user.create({
    data: { firstName: "U", lastName: tag, email: `${PREFIX}${tag}@kayedu.test`, locale: "en", ...extra },
  });
}

async function makeTeacher(prisma: PrismaClient, centerId: string, tag: string) {
  const user = await makeUser(prisma, tag);
  await prisma.membership.create({ data: scopedData(centerId, { userId: user.id, role: "TEACHER" as const, joinedAt: new Date() }) });
  return user;
}

async function makeStudent(prisma: PrismaClient, centerId: string, tag: string) {
  const user = await makeUser(prisma, tag);
  return prisma.studentProfile.create({
    data: scopedData(centerId, { userId: user.id, studentCode: `AA6-${tag}`, firstName: "S", lastName: tag }),
  });
}

function classInput(teacherId: string, roomId: string): ClassInput {
  return {
    teacherId,
    subjectId: null,
    gradeId: null,
    educationSystemId: null,
    roomId,
    extraRoomIds: [],
    price: 10_000,
    centerShareType: "FIXED",
    centerShareValue: 4_000,
    lateThresholdMinutes: 15,
    acceptsNewStudents: true,
    requiresConfirmation: true,
    startDate: dayMarker(TODAY),
    endDate: dayMarker("2027-04-30"),
  };
}

const errorOf = (result: ChangeSessionHoursResult) => (result.ok ? "ok" : result.error);

// ── check:session-lifecycle ─────────────────────────────────────────────────

/** The two-hour rule itself — no database. */
export function sessionHoursPureCases(check: Check): void {
  const six = { startTime: "18:00", endTime: "20:00" };
  const rule = (startTime: string, endTime: string, live = false) => sessionHoursError(six, { startTime, endTime }, live, six.startTime);
  check(
    "AA6: 6–8 may become 8–10 or 4–6 (the starts are two hours apart), or run longer; only the starts are compared",
    rule("20:00", "22:00") === null && rule("16:00", "18:00") === null && rule("18:00", "21:00") === null && rule("20:00", "23:00") === null,
  );
  check(
    "AA6: 6–8 → 8:30–10:30 or 3:59–6 is a reschedule",
    rule("20:30", "22:30") === "isReschedule" && rule("15:59", "18:00") === "isReschedule",
  );
  // AA13 (B5, D-AA13-6), OLD -> NEW (given): measured from the start as it is now
  // -> measured from the session's original scheduled start.
  const eight = { startTime: "20:00", endTime: "22:00" };
  const fromSix = (startTime: string, endTime: string, live = false) => sessionHoursError(eight, { startTime, endTime }, live, "18:00");
  check(
    "AA13: the two hours are measured from the session's original scheduled start — a 6 PM session now at 8 may go back to 4, never on to 8:30",
    fromSix("16:00", "18:00") === null && fromSix("18:00", "20:00") === null && fromSix("20:30", "22:30") === "isReschedule" &&
      fromSix("22:00", "23:00") === "isReschedule",
  );
  check(
    "AA13: a start that stays is never too far, so Overtime works on a session moved before this rule",
    sessionHoursError({ startTime: "22:00", endTime: "23:00" }, { startTime: "22:00", endTime: "23:30" }, true, "18:00") === null,
  );
  check(
    "AA13: the scheduled start is the one kept by the first change, else the class slot AA6 kept, else the start as it is",
    scheduledStart({ startTime: "20:00", scheduledStartTime: "18:00", originalStartTime: "19:00" }) === "18:00" &&
      scheduledStart({ startTime: "20:00", scheduledStartTime: null, originalStartTime: "19:00" }) === "19:00" &&
      scheduledStart({ startTime: "20:00", scheduledStartTime: null, originalStartTime: null }) === "20:00",
  );
  check(
    "AA6: the end comes after the start, and a session is at most eight hours long",
    rule("18:00", "18:00") === "invalidTimeRange" && rule("19:00", "18:30") === "invalidTimeRange" &&
      rule("16:00", "23:59") === null && sessionHoursError({ startTime: "08:00", endTime: "10:00" }, { startTime: "08:00", endTime: "16:01" }, false, "08:00") === "sessionTooLong" &&
      rule("nonsense", "20:00") === "invalidTime",
  );
  check(
    "AA6: once live, the end alone may change",
    rule("18:00", "21:00", true) === null && rule("18:00", "19:00", true) === null && rule("18:05", "21:00", true) === "startHasPassed",
  );
  check("AA6: Overtime offers an hour more, never past the day", overtimeEnd("20:00") === "21:00" && overtimeEnd("23:30") === "23:59");
}

export async function sessionHoursCases(prisma: PrismaClient, check: Check): Promise<void> {
  console.log("\nAA6 — the same session at new hours");
  await cleanup(prisma);
  try {
    await runSessionHoursCases(prisma, check);
  } finally {
    await cleanup(prisma);
  }
}

async function runSessionHoursCases(prisma: PrismaClient, check: Check): Promise<void> {
  const center = await makeCenter(prisma, "hours");
  const other = await makeCenter(prisma, "elsewhere");
  const centerId = center.id;
  const staff = await makeUser(prisma, "hstaff");
  const [teacher, teacherTwo] = [await makeTeacher(prisma, centerId, "ht1"), await makeTeacher(prisma, centerId, "ht2")];
  const hall = await prisma.room.create({ data: scopedData(centerId, { name: "Hall", capacity: 20 }) });
  const spare = await prisma.room.create({ data: scopedData(centerId, { name: "Spare", capacity: 20 }) });
  const input = classInput(teacher.id, hall.id);
  const made = await createClassWithSessions(
    prisma,
    centerId,
    { ...input, slots: [{ dayOfWeek: 3, startTime: "18:00", endTime: "20:00" }] },
    { confirmConflicts: false, actorUserId: staff.id, now: NOW },
  );
  if (!made.ok) throw new Error(JSON.stringify(made));
  const { classGroupId } = made;
  const on = (key: string) =>
    prisma.session.findMany({ where: { classGroupId, date: dayMarker(key) }, orderBy: { startTime: "asc" } });
  const [[today], [next]] = [await on(TODAY), await on(NEXT_WEEK)];
  const load = (id: string) => prisma.session.findUniqueOrThrow({ where: { id } });
  const actor = { centerId, actorUserId: staff.id, mayVoidPayments: true };
  const change = (
    sessionId: string,
    startTime: string,
    endTime: string,
    more: Partial<SessionHoursChange> & { now?: Date; confirm?: boolean; as?: typeof actor } = {},
  ) => {
    const { now = NOW, confirm = false, as = actor, ...rest } = more;
    return changeSessionHours(prisma, as, sessionId, { startTime, endTime, ...rest }, { confirmConflicts: confirm, locale: "en", now });
  };
  const student = await makeStudent(prisma, centerId, "h1");
  await prisma.enrollment.create({
    data: scopedData(centerId, { classGroupId, studentProfileId: student.id, status: "ACTIVE" as const, activeSince: at("2027-03-01", 9) }),
  });

  // ── In place ──
  const moved = await change(next.id, "20:00", "22:00");
  const row = await load(next.id);
  check(
    "The same row moves: no new session, no link, nothing closed, the slot it was made for kept",
    moved.ok && moved.hoursChanged && row.startTime === "20:00" && row.endTime === "22:00" && dateKey(row.date) === NEXT_WEEK &&
      row.rescheduledToId === null && row.closedAt === null && row.status === "SCHEDULED" &&
      row.originalStartTime === "18:00" && row.originalEndTime === "20:00" && (await on(NEXT_WEEK)).length === 1,
    JSON.stringify(moved),
  );
  const audited = await prisma.auditLog.findMany({ where: { centerId, action: "session.hours.change", entityId: next.id } });
  check(
    "…audited once: the old and new hours and the payments' counts, nothing typed",
    audited.length === 1 && audited[0].actorUserId === staff.id &&
      JSON.stringify(audited[0].before) === JSON.stringify({ endTime: "20:00", startTime: "18:00" }) &&
      JSON.stringify(Object.keys(audited[0].after as object).sort()) ===
        JSON.stringify(["endTime", "paymentsKept", "paymentsVoided", "sessionId", "startTime"]),
    JSON.stringify(audited),
  );
  const notices = await prisma.notification.findMany({ where: { centerId, kind: "SESSION_RESCHEDULED" } });
  check(
    "…and the enrolled student is told, with a notice that names the same session twice",
    notices.length === 1 && JSON.stringify(notices[0].payload) === JSON.stringify({ sessionId: next.id, newSessionId: next.id }),
    JSON.stringify(notices),
  );

  // ── What a class edit leaves alone ──
  const edit = (patch: Partial<ClassInput>) =>
    updateClassWithSessions(prisma, centerId, classGroupId, { ...input, ...patch }, { confirmConflicts: true, actorUserId: staff.id, now: NOW });
  const edited = await edit({ roomId: spare.id });
  const afterEdit = await on(NEXT_WEEK);
  check(
    "A class edit neither puts its old hours back, nor deletes it, nor makes a second session in its old slot",
    edited.ok && afterEdit.length === 1 && afterEdit[0].id === next.id && afterEdit[0].startTime === "20:00" &&
      (edited.report?.kept ?? []).some((kept) => kept.sessionId === next.id && kept.reasons.includes("hoursChanged")),
    JSON.stringify(afterEdit.map((session) => [session.id, session.startTime])),
  );
  await edit({});

  // ── AA13 (B5): the two hours are from the original scheduled start ──
  const keptFirst = (await load(next.id)).scheduledStartTime;
  const tooFar = await change(next.id, "20:30", "22:30");
  const early = await change(next.id, "16:00", "18:00", { confirm: true });
  const afterEarly = await load(next.id);
  check(
    "AA13: the two-hour rule is measured from the session's original scheduled start, so steps cannot walk it: 6 → 8 → 8:30 is a reschedule, 6 → 8 → 4 is not",
    keptFirst === "18:00" && errorOf(tooFar) === "isReschedule" && early.ok && afterEarly.startTime === "16:00",
    `${keptFirst} ${errorOf(tooFar)} ${errorOf(early)}`,
  );
  check("AA13: the scheduled start is kept once, by the first change, and no later change writes it", afterEarly.scheduledStartTime === "18:00");
  const back = await change(next.id, "18:00", "20:00");
  const restored = await load(next.id);
  check(
    "Back at its own hours it follows its class again",
    back.ok && restored.originalStartTime === null && restored.originalEndTime === null && restored.scheduledStartTime === "18:00",
  );

  // ── Refusals ──
  const cancelledRow = (await on("2027-03-24"))[0];
  await cancelSession(prisma, centerId, cancelledRow.id, { now: NOW });
  const movedRow = (await on("2027-03-31"))[0];
  await rescheduleSession(prisma, centerId, movedRow.id, { date: dayMarker("2027-04-01"), startTime: "18:00", endTime: "20:00" }, "WARN", "en", {
    confirmConflicts: true, actorUserId: staff.id, now: NOW,
  });
  const refusals = [
    errorOf(await change(next.id, "20:30", "22:30")),
    errorOf(await change(next.id, "18:00", "20:00")),
    errorOf(await change(next.id, "18:00", "20:00", { paymentsChoice: "void", reason: "x" })),
    errorOf(await change(next.id, "16:00", "15:00")),
    errorOf(await change(cancelledRow.id, "19:00", "21:00")),
    errorOf(await change(movedRow.id, "19:00", "21:00")),
    errorOf(await change(next.id, "19:00", "21:00", { as: { ...actor, centerId: other.id } })),
  ];
  check(
    "Refused: further than two hours, nothing changed, voiding with no new hours, an end before the start, a cancelled session, a moved one, another branch's",
    refusals.join() === "isReschedule,nothingToChange,nothingToChange,invalidTimeRange,sessionCancelled,sessionRescheduled,notFound" &&
      (await load(next.id)).startTime === "18:00",
    refusals.join(),
  );

  // ── Clashes ──
  const busy = await createOneOffSession(
    prisma,
    centerId,
    {
      teacherId: teacherTwo.id, roomId: hall.id, extraRoomIds: [], date: dayMarker(NEXT_WEEK), startTime: "20:00", endTime: "21:00",
      title: "In the hall", subjectId: null, gradeId: null, price: 0, centerShareType: "FIXED", centerShareValue: 0,
    },
    { confirmConflicts: false, actorUserId: staff.id, now: NOW },
  );
  if (!busy.ok) throw new Error(JSON.stringify(busy));
  const clash = await change(next.id, "19:00", "21:00");
  const unchanged = (await load(next.id)).startTime;
  const confirmed = await change(next.id, "19:00", "21:00", { confirm: true });
  const confirmations = await prisma.auditLog.findMany({ where: { centerId, action: "schedule.conflict.confirm", entityId: next.id } });
  check(
    "A clash in the new window is listed and needs the tick; confirmed, it is saved and audited",
    !clash.ok && clash.error === "conflictsNeedConfirmation" && "conflicts" in clash && clash.conflicts[0]?.sessionId === busy.sessionId &&
      unchanged === "18:00" && confirmed.ok && (await load(next.id)).startTime === "19:00" &&
      confirmations.length === 1 && (confirmations[0].after as { context?: string }).context === "session.hours.change",
    JSON.stringify(clash),
  );
  const extra = await createManualSession(
    prisma,
    centerId,
    { classGroupId, teacherId: teacher.id, roomId: spare.id, extraRoomIds: [], date: dayMarker(NEXT_WEEK), startTime: "17:00", endTime: "17:30" },
    { confirmConflicts: true, actorUserId: staff.id, now: NOW },
  );
  if (!extra.ok) throw new Error(JSON.stringify(extra));
  check(
    "The class's other session at that start is refused, not merged; a session made by hand keeps no slot",
    errorOf(await change(next.id, "17:00", "19:00", { confirm: true })) === "duplicateSlot" &&
      (await change(extra.sessionId, "17:15", "17:45", { confirm: true })).ok &&
      (await load(extra.sessionId)).originalStartTime === null,
  );
  check(
    "AA13: a session made by hand keeps its scheduled start too (17:00, now 17:15): 19:05 is a reschedule though it is under two hours from now's start",
    (await load(extra.sessionId)).scheduledStartTime === "17:00" &&
      errorOf(await change(extra.sessionId, "19:05", "19:35", { confirm: true })) === "isReschedule",
  );

  // ── The new start is the session's start from now on ──
  await change(today.id, "17:00", "19:00");
  const checkIn = (studentProfileId: string, now: Date) =>
    createAttendance(prisma, { centerId, sessionId: today.id, studentProfileId, enrollmentId: null, isDropIn: true, recordedBy: staff.id }, { now });
  const [second, third] = [await makeStudent(prisma, centerId, "h2"), await makeStudent(prisma, centerId, "h3")];
  const onTime = await checkIn(student.id, at(TODAY, 17, 10));
  const late = await checkIn(second.id, at(TODAY, 17, 20));
  check(
    "Present and Late are read from the new start (17:20 is Late at 17:00 + 15 minutes; it was early at 18:00)",
    onTime.attendanceStatus === "PRESENT" && late.attendanceStatus === "LATE",
  );

  // ── Live: overtime, and the payments on it ──
  const live = at(TODAY, 18, 30);
  const [method] = await listActivePaymentMethods(prisma, centerId);
  const pay = async (attendeeId: string, now: Date) => {
    const paid = await prisma.$transaction((tx) => recordPayment(tx, centerId, attendeeId, method.id, staff.id, { now }));
    if (!paid.ok) throw new Error(paid.error);
    return paid.payment;
  };
  for (const attendee of [onTime, late]) await pay(attendee.id, live);
  const ledger = async () => JSON.stringify(await prisma.payment.findMany({ where: { sessionId: today.id }, orderBy: { id: "asc" } }));
  const paid = await ledger();
  const noticesBefore = await prisma.notification.count({ where: { centerId } });
  const startAgain = errorOf(await change(today.id, "17:30", "19:00", { now: live }));
  const overtime = await change(today.id, "17:00", "20:00", { now: live });
  check(
    "Once live, only the end moves: overtime keeps every student and payment exactly as they were, and writes no notice",
    startAgain === "startHasPassed" && overtime.ok && overtime.paymentsVoided === 0 && (await load(today.id)).endTime === "20:00" &&
      (await ledger()) === paid &&
      (await prisma.sessionAttendee.count({ where: { sessionId: today.id, attendanceStatus: { in: ["PRESENT", "LATE"] } } })) === 2 &&
      (await prisma.notification.count({ where: { centerId } })) === noticesBefore,
    JSON.stringify({ startAgain, overtime: errorOf(overtime) }),
  );
  const voidAll = { paymentsChoice: "void" as const, now: live };
  const refusedVoids = [
    errorOf(await change(today.id, "17:00", "20:30", { ...voidAll, reason: "  " })),
    errorOf(await change(today.id, "17:00", "20:30", { ...voidAll, reason: CUT_CHANGED_REASON })),
    errorOf(await change(today.id, "17:00", "20:30", { ...voidAll, reason: "Moved", as: { ...actor, mayVoidPayments: false } })),
  ];
  check(
    "Void all payments needs a reason (never the app's own key) and the right to void; refused, nothing moves",
    refusedVoids.join() === "reasonRequired,reasonRequired,voidNotPermitted" && (await load(today.id)).endTime === "20:00" &&
      (await prisma.payment.count({ where: { sessionId: today.id, voided: false } })) === 2,
    refusedVoids.join(),
  );
  const voided = await change(today.id, "17:00", "20:30", { ...voidAll, reason: "Moved by the teacher" });
  const [after, resets, voidRows] = await Promise.all([
    prisma.payment.findMany({ where: { sessionId: today.id } }),
    prisma.sessionAttendanceChange.findMany({ where: { sessionId: today.id } }),
    prisma.auditLog.findMany({ where: { centerId, action: "payment.void" } }),
  ]);
  check(
    "With both, each payment is voided with that reason and its audit row, its student goes back to Not arrived, and the money columns never move",
    voided.ok && voided.paymentsVoided === 2 &&
      after.every((payment) => payment.voided && payment.voidReason === "Moved by the teacher" && payment.amount === 10_000 && payment.centerShareSnapshot === 4_000) &&
      resets.length === 2 && resets.every((reset) => reset.toStatus === "ABSENT" && reset.voidedPaymentId !== null) &&
      voidRows.length === 2 && voidRows.every((entry) => !JSON.stringify(entry).includes("Moved by the teacher")),
    JSON.stringify({ voided: errorOf(voided), resets: resets.length, voidRows: voidRows.length }),
  );
  const laterPayment = await pay((await checkIn(third.id, at(TODAY, 18, 40))).id, at(TODAY, 18, 40));
  check("The session goes on: the next student checks in and pays", laterPayment.amount === 10_000);

  const closed = await closeSession(prisma, centerId, today.id, { closedBy: staff.id, now: at(TODAY, 20) });
  check(
    "A closed session changes no more — by hand, or once its day is over",
    closed.ok && errorOf(await change(today.id, "17:00", "21:00", { now: at(TODAY, 20, 5) })) === "sessionClosed" &&
      errorOf(await change(next.id, "18:00", "20:00", { now: at("2027-03-18", 9) })) === "sessionClosed",
  );
}

// ── check:payments ──────────────────────────────────────────────────────────

export async function cutResplitCases(prisma: PrismaClient, check: Check): Promise<void> {
  console.log("\nAA6 — a new branch cut splits the recorded payments again (void and record)");
  await cleanup(prisma);
  try {
    await runCutResplitCases(prisma, check);
  } finally {
    await cleanup(prisma);
  }
}

async function runCutResplitCases(prisma: PrismaClient, check: Check): Promise<void> {
  const center = await makeCenter(prisma, "cut");
  const centerId = center.id;
  const [manager, desk] = [await makeUser(prisma, "cmanager"), await makeUser(prisma, "cdesk")];
  const teacher = await makeTeacher(prisma, centerId, "ct");
  const room = await prisma.room.create({ data: scopedData(centerId, { name: "Room", capacity: 50 }) });
  const made = await createClassWithSessions(
    prisma,
    centerId,
    { ...classInput(teacher.id, room.id), slots: [{ dayOfWeek: 3, startTime: "11:00", endTime: "13:00" }] },
    { confirmConflicts: false, actorUserId: manager.id, now: at(TODAY, 9) },
  );
  if (!made.ok) throw new Error(JSON.stringify(made));
  const session = await prisma.session.findFirstOrThrow({ where: { classGroupId: made.classGroupId, date: dayMarker(TODAY) } });
  const actor = { centerId, actorUserId: manager.id, mayVoidPayments: true };
  const setCut = (
    type: "FIXED" | "PERCENTAGE",
    value: number,
    more: { sessionId?: string; as?: typeof actor; endTime?: string; now?: Date } = {},
  ) =>
    changeSessionHours(
      prisma,
      more.as ?? actor,
      more.sessionId ?? session.id,
      { startTime: "11:00", endTime: more.endTime ?? "13:00", cut: { type, value } },
      { confirmConflicts: false, locale: "en", now: more.now ?? NOW },
    );
  const [method] = await listActivePaymentMethods(prisma, centerId);
  const arrive = async (tag: string) => {
    const profile = await makeStudent(prisma, centerId, tag);
    return createAttendance(
      prisma,
      { centerId, sessionId: session.id, studentProfileId: profile.id, enrollmentId: null, isDropIn: true, recordedBy: desk.id },
      { now: NOW },
    );
  };
  const pay = async (attendeeId: string, discount?: PaymentDiscountChoice) => {
    const paid = await prisma.$transaction((tx) => recordPayment(tx, centerId, attendeeId, method.id, desk.id, { now: NOW, discount }));
    if (!paid.ok) throw new Error(paid.error);
    return paid.payment;
  };
  const standing = async (attendeeId: string) =>
    prisma.payment.findFirstOrThrow({ where: { sessionAttendeeId: attendeeId, voided: false, refunded: false } });
  const money = (payment: Payment) => [payment.amount, payment.centerShareSnapshot, payment.teacherShareSnapshot].join("/");

  // Plain; this student's own discount, all the branch's; the session's, split by percent; given back; voided by hand.
  const [plain, own, shared, refunded, mistaken] = [
    await arrive("plain"), await arrive("own"), await arrive("shared"), await arrive("refunded"), await arrive("mistaken"),
  ];
  const first = {
    plain: await pay(plain.id),
    own: await pay(own.id, { mode: "custom", input: { kind: "FIXED", value: 1_000, bearer: "BRANCH" }, reason: "Brother" }),
    refunded: await pay(refunded.id),
    mistaken: await pay(mistaken.id),
    shared: null as Payment | null,
  };
  const discounted = await setSessionDiscount(
    prisma, centerId, session.id, { input: { kind: "PERCENT", value: 20, bearer: "SPLIT", branchPercent: 25 }, reason: "Exam week" }, manager.id, { now: NOW },
  );
  if (!discounted.ok) throw new Error(discounted.error);
  first.shared = await pay(shared.id);
  await setSessionDiscount(prisma, centerId, session.id, null, manager.id, { now: NOW });
  await prisma.$transaction(async (tx) => {
    await refundPayment(tx, centerId, first.refunded.id, "Left early", desk.id, { now: NOW });
    await voidPayment(tx, centerId, first.mistaken.id, "Wrong student", desk.id, { now: NOW });
  });
  // The method is renamed and switched off afterwards; what was paid keeps its label.
  await prisma.centerPaymentMethod.update({ where: { id: method.id }, data: { name: "Renamed", active: false } });
  const before = await sessionReceiptTotals(prisma, centerId, session.id);
  const rosterBefore = await prisma.sessionAttendee.findMany({ where: { sessionId: session.id }, orderBy: { id: "asc" } });

  // ── FIXED 40 → 60 EGP ──
  const raised = await setCut("FIXED", 6_000);
  const old = await prisma.payment.findMany({ where: { id: { in: [first.plain.id, first.own.id, first.shared.id] } } });
  const [a, b, c] = [await standing(plain.id), await standing(own.id), await standing(shared.id)];
  check(
    "Each standing payment is voided with the key cutChanged; its money, method and discount columns stay as recorded",
    raised.ok && raised.paymentsResplit === 3 && !raised.hoursChanged &&
      old.every((payment) => payment.voided && payment.voidReason === CUT_CHANGED_REASON && payment.voidedBy === manager.id) &&
      [first.plain, first.own, first.shared].every((was) => {
        const now = old.find((payment) => payment.id === was.id);
        return now !== undefined && money(now) === money(was) && now.discountSnapshot === was.discountSnapshot && now.methodLabelSnapshot === was.methodLabelSnapshot;
      }),
    JSON.stringify(raised),
  );
  check(
    "FIXED 60 EGP: 100 → 60/40; 10 off the branch → 90 = 50/40; 20 off split 25% → 80 = 55/25",
    money(a) === "10000/6000/4000" && money(b) === "9000/5000/4000" && money(c) === "8000/5500/2500",
    [a, b, c].map(money).join(" "),
  );
  check(
    "The new rows keep the price, the discount as entered with its source and reason, the method with its old label, and who took the money",
    [a, b, c].every((payment) => payment.priceSnapshot === 10_000 && payment.paymentMethodId === method.id &&
      payment.methodLabelSnapshot === first.plain.methodLabelSnapshot && payment.recordedBy === desk.id && payment.centerShareSnapshot + payment.teacherShareSnapshot === payment.amount) &&
      a.discountSource === null &&
      b.discountSource === "STUDENT" && b.discountKind === "FIXED" && b.discountValue === 1_000 && b.discountReason === "Brother" && b.discountCenterPartSnapshot === 1_000 &&
      c.discountSource === "SESSION" && c.discountKind === "PERCENT" && c.discountValue === 20 && c.discountReason === "Exam week" &&
      c.discountSplitKind === "PERCENT" && c.discountSplitValue === 25 && c.discountCenterPartSnapshot === 500 && c.discountTeacherPartSnapshot === 1_500,
  );
  const [refundedNow, mistakenNow] = await Promise.all(
    [first.refunded.id, first.mistaken.id].map((id) => prisma.payment.findUniqueOrThrow({ where: { id } })),
  );
  check(
    "A refunded payment and one voided by hand are left alone; nobody's attendance moves",
    refundedNow.refunded && !refundedNow.voided && money(refundedNow) === money(first.refunded) && mistakenNow.voidReason === "Wrong student" &&
      JSON.stringify(await prisma.sessionAttendee.findMany({ where: { sessionId: session.id }, orderBy: { id: "asc" } })) === JSON.stringify(rosterBefore),
  );

  // ── The receipt, the audit trail, later payments ──
  const [totals, lines] = [await sessionReceiptTotals(prisma, centerId, session.id), await sessionReceiptLines(prisma, centerId, session.id)];
  check(
    "The receipt says it in one line, lists and counts only the void made by hand, and collects the same; only the shares move",
    lines.cutChanges.length === 1 && lines.cutChanges[0].from.value === 4_000 && lines.cutChanges[0].to.value === 6_000 &&
      lines.cutChanges[0].paymentsResplit === 3 && lines.voids.length === 1 && lines.voids[0].paymentId === first.mistaken.id &&
      totals.voidedCount === 1 && totals.voidedAmount === 10_000 && totals.paidCount === before.paidCount && totals.gross === before.gross &&
      totals.collected === before.collected && totals.discountCenter === before.discountCenter && totals.discountTeacher === before.discountTeacher &&
      totals.centerShare === before.centerShare + 6_000 && totals.teacherShare === before.teacherShare - 6_000,
    JSON.stringify({ before, totals }),
  );
  const trail = await prisma.auditLog.findMany({ where: { centerId, actorUserId: manager.id, action: { in: ["session.cut.change", "payment.void", "payment.record", "payment.discount"] } } });
  const count = (action: string) => trail.filter((entry) => entry.action === action).length;
  const cutRow = trail.find((entry) => entry.action === "session.cut.change");
  check(
    "Audited: one session.cut.change with the two cuts and the count, and a payment.void and payment.record per payment",
    count("session.cut.change") === 1 && count("payment.void") === 3 && count("payment.record") === 3 && count("payment.discount") === 2 &&
      JSON.stringify(cutRow?.before) === JSON.stringify({ centerShareType: "FIXED", centerShareValue: 4_000 }) &&
      (cutRow?.after as { centerShareValue?: number; paymentsResplit?: number }).centerShareValue === 6_000 &&
      (cutRow?.after as { paymentsResplit?: number }).paymentsResplit === 3,
    JSON.stringify(trail.map((entry) => entry.action)),
  );
  check(
    "No settlement claim is touched: the session is open, so none exists",
    (await prisma.settlementClaim.count({ where: { payment: { sessionId: session.id } } })) === 0,
  );
  await prisma.centerPaymentMethod.update({ where: { id: method.id }, data: { active: true } });
  const later = await arrive("later");
  check("A payment recorded afterwards takes the new cut", money(await pay(later.id)) === "10000/6000/4000");
  const racer = await arrive("racer");
  const [raceCut] = await Promise.all([setCut("FIXED", 5_000), pay(racer.id)]);
  const everyCut = await prisma.payment.findMany({ where: { sessionId: session.id, voided: false, refunded: false } });
  check(
    "A payment taken while the cut changes ends up under the new cut too, whichever came first",
    raceCut.ok && everyCut.length === 5 && everyCut.every((payment) => payment.centerShareSnapshot + payment.discountCenterPartSnapshot === 5_000),
    everyCut.map(money).join(" "),
  );
  // …and, held to the one order that matters: the payment has read the session
  // and waits for its lock while the cut changes under it.
  const waiter = await arrive("waiter");
  let waiting: Promise<Payment> | null = null;
  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "Session" WHERE "id" = ${session.id} FOR UPDATE`;
    waiting = pay(waiter.id);
    await new Promise((resolve) => setTimeout(resolve, 1_500));
    await tx.session.update({ where: { id: session.id }, data: { centerShareValue: 4_500 } });
  });
  const waited = money((await waiting)!);
  await setCut("FIXED", 5_000);
  check("A payment that waited behind the change freezes the cut as it is once it holds the lock", waited === "10000/4500/5500", waited);

  // ── PERCENTAGE, with the hours in the same save ──
  const percent = await setCut("PERCENTAGE", 25, { endTime: "14:00" });
  check(
    "PERCENTAGE 25: 100 → 25/75; 10 off the branch → 90 = 15/75; 20 off split 25% → 80 = 20/60 — and new hours in the same save",
    percent.ok && percent.hoursChanged && percent.paymentsResplit === 6 &&
      money(await standing(plain.id)) === "10000/2500/7500" && money(await standing(own.id)) === "9000/1500/7500" &&
      money(await standing(shared.id)) === "8000/2000/6000" &&
      (await prisma.session.findUniqueOrThrow({ where: { id: session.id } })).endTime === "14:00",
  );

  // ── Refusals write nothing ──
  const state = async () =>
    JSON.stringify([
      await prisma.payment.findMany({ where: { sessionId: session.id }, orderBy: { id: "asc" } }),
      await prisma.sessionCutChange.count({ where: { sessionId: session.id } }),
      await prisma.session.findUniqueOrThrow({ where: { id: session.id } }),
    ]);
  const untouched = await state();
  const tooSmall = await setCut("FIXED", 900, { endTime: "14:00" });
  const refusals = [
    errorOf(await setCut("FIXED", 10_001, { endTime: "14:00" })),
    errorOf(await setCut("PERCENTAGE", 101, { endTime: "14:00" })),
    errorOf(await setCut("PERCENTAGE", 25, { endTime: "14:00" })),
    errorOf(await setCut("FIXED", 6_000, { endTime: "14:00", as: { ...actor, mayVoidPayments: false } })),
  ];
  check(
    "A cut smaller than the branch's part of a discount refuses the whole change and names that student (never clamped)",
    !tooSmall.ok && tooSmall.error === "discountExceedsShare" && "students" in tooSmall &&
      tooSmall.students.map((student) => student.lastName).join() === "own" && (await state()) === untouched,
    JSON.stringify(tooSmall),
  );
  check(
    "Refused: a cut above the price, over 100%, the cut it already has, and a new cut without the right to void",
    refusals.join() === "fixedAbovePrice,invalidPercent,nothingToChange,voidNotPermitted" && (await state()) === untouched,
    refusals.join(),
  );
  const admin = await makeUser(prisma, "cadmin", { isPlatformAdmin: true });
  const support = await startSupportSession(prisma, { actorUserId: admin.id, centerId, reason: "AA6 cases" });
  if (!support.ok) throw new Error(support.error);
  let refusal: unknown = null;
  try {
    await setCut("FIXED", 6_000, { endTime: "14:00", as: { ...actor, actorUserId: admin.id } });
  } catch (error) {
    refusal = error;
  }
  await endSupportSession(prisma, { actorUserId: admin.id, reason: "EXIT" });
  check(
    "In support mode the database refuses it (supportReadOnlyMoney), and nothing is kept",
    isSupportReadOnlyMoneyError(refusal) && (await state()) === untouched,
    String(refusal),
  );
  let typedKey = "";
  await prisma.$transaction(async (tx) => {
    const typed = await voidPayment(tx, centerId, (await standing(plain.id)).id, CUT_CHANGED_REASON, desk.id, { now: NOW });
    typedKey = typed.ok ? "ok" : typed.error;
  });
  check("Nobody can void a payment by hand under the hidden key", typedKey === "reasonRequired" && (await state()) === untouched, typedKey);

  // ── A student's timeline shows one payment, as it happened ──
  const corrected = await changeAttendanceStatus(
    prisma,
    { centerId, attendeeId: plain.id, status: "ABSENT", changedBy: desk.id, reason: "Went home", mayVoidPayment: true },
    { now: NOW },
  );
  if (!corrected.ok) throw new Error(corrected.error);
  const [entry] = await sessionChangeLog(prisma, centerId, session.id).then((log) => log.filter((row) => row.studentProfileId === plain.studentProfileId));
  const payments = entry?.events.filter((event) => event.kind === "payment") ?? [];
  check(
    "A student's timeline: checked in → paid once, when they paid → voided → Not arrived, whatever the cut did in between",
    entry?.events.map((event) => event.kind).join() === "checkIn,payment,reversal,change" &&
      payments.length === 1 && payments[0].at.getTime() === first.plain.recordedAt.getTime(),
    JSON.stringify(entry?.events),
  );
  const line = (id: string, minute: number, voidReason: string | null) => ({ id, recordedAt: at(TODAY, 11, minute), recordedBy: id, voidReason });
  check(
    "Two cut changes in a row still read as the first payment",
    JSON.stringify(collapseResplitPayments([line("p3", 30, null), line("p1", 5, CUT_CHANGED_REASON), line("p2", 20, CUT_CHANGED_REASON)]).map((row) => [row.id, row.recordedBy, row.recordedAt])) ===
      JSON.stringify([["p3", "p1", at(TODAY, 11, 5)]]),
  );

  // ── The session's own discount, and a closed session ──
  const plainSession = await createOneOffSession(
    prisma,
    centerId,
    {
      teacherId: teacher.id, roomId: room.id, extraRoomIds: [], date: dayMarker(TODAY), startTime: "11:00", endTime: "13:00",
      title: "Own cut", subjectId: null, gradeId: null, price: 10_000, centerShareType: "FIXED", centerShareValue: 4_000,
    },
    { confirmConflicts: true, actorUserId: manager.id, now: at(TODAY, 9) },
  );
  if (!plainSession.ok) throw new Error(JSON.stringify(plainSession));
  const sessionId = plainSession.sessionId;
  await setSessionDiscount(prisma, centerId, sessionId, { input: { kind: "FIXED", value: 2_000, bearer: "BRANCH" }, reason: "Opening" }, manager.id, { now: NOW });
  const ownDiscount = errorOf(await setCut("FIXED", 1_500, { sessionId }));
  const oneOff = await setCut("FIXED", 2_000, { sessionId });
  check(
    "A cut that would make the session's own discount impossible is refused; a one-time session's cut changes with nothing to split again",
    ownDiscount === "sessionDiscountExceedsShare" && oneOff.ok && oneOff.paymentsResplit === 0 && oneOff.cutChange?.toValue === 2_000,
    ownDiscount,
  );
  await closeSession(prisma, centerId, session.id, { closedBy: manager.id, now: at(TODAY, 14) });
  const closedState = await state();
  check(
    "A closed session's cut is final",
    errorOf(await setCut("FIXED", 6_000, { endTime: "14:00", now: at(TODAY, 14, 5) })) === "sessionClosed" && (await state()) === closedState,
  );
}
