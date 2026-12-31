/**
 * Bright Path's three months of history, written in bulk (SEED decision 6: only
 * past sessions may be). Every amount comes from `lib/money.ts`, every payment
 * carries its snapshots, its method and its audit row, and a payout claims
 * exactly the payments it counts: `seed:verify` proves each total against its rows.
 *
 * One class is one transaction and every row has a fixed id, so a run that was
 * stopped goes on with the next class and a second run writes nothing.
 */
import type { AttendanceStatus, Prisma } from "@prisma/client";

import { expectedAt } from "../../../lib/expected-at.ts";
import { discountedSplit, type DiscountInput } from "../../../lib/money.ts";
import { addDays, dateKey } from "../../../lib/scheduling.ts";
import { hashString, makeRng, pool } from "../helpers.ts";
import { DAY, HOUR, MINUTE, TZ, at, demoId, inPieces, pastAudit, type Demo, type DemoCentre, type DemoClassRow } from "./context.ts";
import { DAY_PAIRS, DEMO_TEACHER_SCORE, type Habit } from "./plan.ts";

/** Sessions of the last days wait to be paid out; the ones before are paid, all but a few. */
const UNPAID_DAYS = 3;
/** When the ones who stopped coming stopped. */
const SLIPPED_DAYS = 13;
const GONE_DAYS = 34;
/** The desk closes a session within so many minutes of its end. */
export const CLOSED_MINUTES = 13;

const REASONS = {
  discount: ["Brother in the center", "Paid for the month together", "Top of the class", "Family with three students"],
  void: ["Wrong amount: the discount was forgotten", "Recorded under the wrong method", "Pressed twice"],
  refund: ["Left early, money given back", "Went to the other group", "The parent asked for it back"],
} as const;

const DISCOUNTS: DiscountInput[] = [
  { kind: "PERCENT", value: 20, bearer: "BRANCH" },
  { kind: "FIXED", value: 2_000, bearer: "TEACHER" },
  { kind: "PERCENT", value: 50, bearer: "SPLIT", branchPercent: 40 },
  { kind: "FIXED", value: 3_000, bearer: "SPLIT", branchPart: 1_000 },
  { kind: "PERCENT", value: 10, bearer: "BRANCH" },
];

export const NOTEBOOK_TEXTS = [
  "Pages 20 to 25, all the questions.",
  "Solve the worked example again without looking.",
  "Exercise 3, questions 1 to 10.",
  "Learn the rules on page 41 by heart.",
  "Finish the sheet we started in class.",
  "Last year's exam, section A only.",
] as const;
/** The classes whose teacher gives notebook homework every time. */
const NOTEBOOK_CLASSES = new Set(["m-phys12", "m-phys11", "m-phys-ig10", "m-chem12", "m-math12", "m-eng12", "m-math10", "h-phys12", "h-math12", "w-phys12"]);

/** Whether a student with this habit comes, on this day: the whole story of who slips away. */
function comes(habit: Habit, daysAgo: number, attend: number, late: number): AttendanceStatus {
  const absent = habit === "star" ? 0 : habit === "weak" ? 0.36 : habit === "slipping" && daysAgo <= SLIPPED_DAYS ? 1 : habit === "gone" && daysAgo <= GONE_DAYS ? 1 : 0.08;
  if (attend < absent) return "ABSENT";
  return late < (habit === "star" ? 0.03 : 0.11) ? "LATE" : "PRESENT";
}

type Enrolled = { id: string | null; studentProfileId: string; userId: string };
/** One session to write with everything that happened in it. */
export type PastSession = {
  id: string;
  date: Date;
  start: string;
  end: string;
  /** Its place in the class's run: what varies from session to session reads it. */
  position: number;
  roster: Enrolled[];
  /** The class made it already (today's): it is updated, not created. */
  exists?: true;
  /** A revision, an exam, a one-time session: nobody is expected, so nobody is absent. */
  optional?: Partial<Prisma.SessionCreateManyInput>;
};

export type PastRates = { sessions: number; attendees: number; payments: number; settlements: number };

/** Every class of a branch, from the first day of the history to yesterday. */
export async function seedPast(demo: Demo, centre: DemoCentre): Promise<PastRates> {
  const total: PastRates = { sessions: 0, attendees: 0, payments: 0, settlements: 0 };
  const written = await pool(centre.classes, 3, (row, index) => seedClassPast(demo, centre, row, index));
  for (const one of written) for (const key of Object.keys(total) as (keyof PastRates)[]) total[key] += one[key];
  demo.line(`  ${centre.def.nameEn}: ${total.sessions} past sessions, ${total.attendees} on their rolls, ${total.payments} payments, ${total.settlements} payouts`);
  return total;
}

/** The one day of the history on which each branch was closed. */
export const closedDay = (demo: Pick<Demo, "today">) => {
  let day = addDays(demo.today, -38);
  while (day.getUTCDay() === 5) day = addDays(day, 1);
  return day;
};

function pastDays(demo: Demo, row: DemoClassRow): Date[] {
  const wanted = new Set<number>(DAY_PAIRS[row.def.days]);
  const closed = dateKey(closedDay(demo));
  const days: Date[] = [];
  for (let day = demo.historyStart; day < demo.today; day = addDays(day, 1)) {
    if (wanted.has(day.getUTCDay()) && dateKey(day) !== closed) days.push(day);
  }
  return days;
}

/** The student each habit belongs to; a private student's comes from their id. */
function habitOf(centre: DemoCentre): (profileId: string) => Habit {
  const known = new Map(centre.students.map((student) => [student.profileId, student.habit]));
  return (profileId) => known.get(profileId) ?? (hashString(profileId) % 9 === 0 ? "weak" : hashString(profileId) % 5 === 0 ? "star" : "steady");
}

async function seedClassPast(demo: Demo, centre: DemoCentre, row: DemoClassRow, classIndex: number): Promise<PastRates> {
  const { prisma } = demo;
  const none = { sessions: 0, attendees: 0, payments: 0, settlements: 0 };
  const items: PastSession[] = pastDays(demo, row).map((date, position) => ({ id: demoId("session", row.def.key, dateKey(date)), date, start: row.def.start, end: row.def.end, position, roster: [] }));
  if (await prisma.session.findUnique({ where: { id: items.at(-1)!.id }, select: { id: true } })) return none;
  // Today's, once it is over: the class made it when it was created.
  if (at(demo.today, row.def.end, CLOSED_MINUTES).getTime() <= demo.anchor.getTime()) {
    const today = await prisma.session.findFirst({ where: { centerId: centre.id, classGroupId: row.id, date: demo.today, startTime: row.def.start, kind: "REGULAR" }, select: { id: true } });
    if (today) items.push({ id: today.id, date: demo.today, start: row.def.start, end: row.def.end, position: items.length, roster: [], exists: true });
  }

  const enrolments = await prisma.enrollment.findMany({
    where: { centerId: centre.id, classGroupId: row.id },
    select: { id: true, status: true, activeSince: true, studentProfileId: true, studentProfile: { select: { userId: true } } },
    orderBy: [{ activeSince: "asc" }, { id: "asc" }],
  });
  for (const item of items) {
    item.roster = enrolments
      .filter((enrolment) => expectedAt({ status: "ACTIVE", activeSince: enrolment.activeSince }, { date: item.date, startTime: item.start }, TZ))
      .map((enrolment) => ({ id: enrolment.id, studentProfileId: enrolment.studentProfileId, userId: enrolment.studentProfile.userId }));
  }
  return writePast(demo, centre, row, classIndex, items);
}

/** Writes them all in one transaction, or none. `row` gives the price, the cut and the teacher. */
export async function writePast(demo: Demo, centre: DemoCentre, row: DemoClassRow, classIndex: number, items: readonly PastSession[]): Promise<PastRates> {
  const { prisma } = demo;
  const habit = habitOf(centre);
  const named = (name: string) => centre.methods.find((method) => method.name === name) ?? centre.methods[0];
  const own = centre.methods.find((method) => method.name === centre.def.customMethod.en) ?? centre.methods[0];
  const methodFor = (roll: number) => (roll < 0.52 ? named("Cash") : roll < 0.76 ? named("InstaPay") : roll < 0.93 ? named("Vodafone Cash") : own);
  const desk = centre.receptionistId;
  const jana = centre.students.find((student) => student.key === "jana")?.profileId;
  const account = centre.students.find((student) => student.key === "student");

  const sessions: Prisma.SessionCreateManyInput[] = [];
  const rooms: Prisma.SessionRoomCreateManyInput[] = [];
  const attendees: Prisma.SessionAttendeeCreateManyInput[] = [];
  const payments: Prisma.PaymentCreateManyInput[] = [];
  const refunds: Prisma.RefundCreateManyInput[] = [];
  const changes: Prisma.SessionAttendanceChangeCreateManyInput[] = [];
  const settlements: Prisma.SettlementCreateManyInput[] = [];
  const claims: Prisma.SettlementClaimCreateManyInput[] = [];
  const parts: Prisma.SettlementPartCreateManyInput[] = [];
  const homework: Prisma.NotebookHomeworkCreateManyInput[] = [];
  const marks: Prisma.NotebookHomeworkMarkCreateManyInput[] = [];
  const ratings: Prisma.SessionRatingCreateManyInput[] = [];
  const audits: Prisma.AuditLogCreateManyInput[] = [];

  let givenBefore: { id: string; position: number } | null = null;
  for (const item of items) {
    const { position, date, id } = item;
    const key = dateKey(date);
    const daysAgo = Math.round((demo.today.getTime() - date.getTime()) / DAY);
    const rng = makeRng(hashString(`${row.def.key}:${key}`));
    const start = at(date, item.start);
    const end = at(date, item.end);
    const base = {
      id, centerId: centre.id, classGroupId: row.id, teacherId: row.teacherId, roomId: row.roomId, date, startTime: item.start, endTime: item.end,
      priceSnapshot: row.price, createdAt: item.optional ? new Date(start.getTime() - 4 * DAY) : addDays(demo.historyStart, -7), ...item.optional,
    };
    if (!item.exists) for (const roomId of row.extraRoomIds) rooms.push({ id: demoId("room", id, roomId), centerId: centre.id, sessionId: id, roomId });

    // Now and then a class did not meet: its record closes by itself at the end of the day.
    if (!item.optional && daysAgo > 2 && (position * 7 + classIndex * 5) % 61 === 9) {
      const closedAt = at(addDays(date, 1), "00:00", 5);
      sessions.push({ ...base, status: "CANCELLED", closedAt, closeMode: "AUTO" });
      audits.push(pastAudit(new Date(start.getTime() - 4 * HOUR), { centerId: centre.id, actorUserId: centre.managerId, action: "session.cancel", entityType: "Session", entityId: id, before: { status: "SCHEDULED" }, after: { status: "CANCELLED" } }));
      continue;
    }

    const auto = !item.optional && daysAgo > 1 && (position * 3 + classIndex) % 23 === 4;
    const closedAt = auto ? at(addDays(date, 1), "00:00", 5) : new Date(end.getTime() + (4 + rng.int(9)) * MINUTE);
    // A discount for a whole session, now and then.
    const wide = !centre.personal && !item.optional && (position * 5 + classIndex * 3) % 37 === 6 ? DISCOUNTS[(position + classIndex) % DISCOUNTS.length] : null;
    const wideReason = "Extra revision day";
    sessions.push({
      ...base, status: "COMPLETED", closedAt, closeMode: auto ? "AUTO" : "MANUAL", closedBy: auto ? null : desk,
      ...(position % 6 === 2 ? { studentNote: "Bring your calculator and last week's sheet.", studentNoteBy: row.teacherId, studentNoteAt: new Date(start.getTime() - 20 * HOUR) } : {}),
      ...(position % 9 === 5 ? { description: "The projector is needed in this room." } : {}),
      ...(wide
        ? {
            discountKind: wide.kind, discountValue: wide.value, discountBearer: wide.bearer, discountBranchPart: wide.branchPart ?? null, discountReason: wideReason, discountSetBy: centre.managerId, discountSetAt: new Date(start.getTime() - HOUR),
            discountSplitKind: wide.bearer === "SPLIT" ? (wide.branchPercent != null ? ("PERCENT" as const) : ("AMOUNT" as const)) : null,
            discountSplitValue: wide.bearer === "SPLIT" ? (wide.branchPercent ?? wide.branchPart ?? null) : null,
          }
        : {}),
    });

    const live: { id: string; teacherShare: number }[] = [];
    let absentCreated = 0;
    const present: { profileId: string; userId: string }[] = [];
    for (const enrolment of item.roster) {
      const roll = { attend: rng.next(), late: rng.next(), method: rng.next(), pay: rng.next(), discount: rng.next(), odd: rng.next(), rate: rng.next(), score: rng.next(), arrive: rng.next() };
      const profileId = enrolment.studentProfileId;
      const status = comes(habit(profileId), daysAgo, roll.attend, roll.late);
      const attendeeId = demoId("attendee", id, profileId);
      const cameAt = new Date(start.getTime() + (status === "LATE" ? 12 + roll.arrive * 14 : -12 + roll.arrive * 18) * MINUTE);
      if (status === "ABSENT") {
        if (item.optional) continue;
        absentCreated += 1;
        attendees.push({ id: attendeeId, centerId: centre.id, sessionId: id, studentProfileId: profileId, enrollmentId: enrolment.id, isDropIn: enrolment.id === null, attendanceStatus: "ABSENT", recordedBy: "system", recordedAt: closedAt, createdAt: closedAt });
        continue;
      }
      const isAccount = profileId === account?.profileId;
      const paidAt = new Date(cameAt.getTime() + 30_000);
      // Three in a hundred have not paid.
      const pays = isAccount || roll.pay >= 0.03;
      const refunded = pays && !isAccount && daysAgo > 4 && roll.odd < 0.007;
      const voided = pays && !refunded && !isAccount && roll.odd >= 0.007 && roll.odd < 0.017;
      attendees.push({
        id: attendeeId, centerId: centre.id, sessionId: id, studentProfileId: profileId, enrollmentId: enrolment.id, isDropIn: enrolment.id === null, attendanceStatus: refunded ? "ABSENT" : status, recordedBy: desk, recordedAt: cameAt, createdAt: cameAt,
      });
      if (!refunded) present.push({ profileId, userId: enrolment.userId });
      if (pays) {
        const method = methodFor(roll.method);
        const pay = (paymentId: string, when: Date, discount: { input: DiscountInput; reason: string; source: "STUDENT" | "SESSION" } | null) => {
          let priced = discountedSplit(row.price, row.def.cut.type, row.def.cut.value, discount?.input ?? null);
          if (!priced.ok) {
            discount = null;
            priced = discountedSplit(row.price, row.def.cut.type, row.def.cut.value, null);
          }
          if (!priced.ok) throw new Error(`Bright Path: ${row.def.key} has no split`);
          const { split } = priced;
          const payment = {
            id: paymentId, centerId: centre.id, sessionId: id, teacherId: row.teacherId, sessionAttendeeId: attendeeId, studentProfileId: profileId, amount: split.amount, paymentMethodId: method.id,
            methodLabelSnapshot: method.name, priceSnapshot: row.price, centerShareSnapshot: split.centerShare, teacherShareSnapshot: split.teacherShare, discountSnapshot: split.discount,
            discountCenterPartSnapshot: split.centerPart, discountTeacherPartSnapshot: split.teacherPart, discountKind: discount?.input.kind ?? null, discountValue: discount?.input.value ?? null,
            discountSource: discount?.source ?? null, discountReason: discount?.reason ?? null, discountSplitKind: split.splitKind, discountSplitValue: split.splitValue, recordedBy: desk, recordedAt: when, createdAt: when,
          } satisfies Prisma.PaymentCreateManyInput;
          audits.push(
            pastAudit(when, {
              centerId: centre.id, actorUserId: desk, action: "payment.record", entityType: "Payment", entityId: paymentId,
              after: { amount: split.amount, sessionId: id, paymentMethodId: method.id, centerShareSnapshot: split.centerShare, teacherShareSnapshot: split.teacherShare },
            }),
          );
          if (split.discount > 0) {
            audits.push(
              pastAudit(when, {
                centerId: centre.id, actorUserId: desk, action: "payment.discount", entityType: "Payment", entityId: paymentId,
                after: {
                  sessionId: id, priceSnapshot: row.price, discountSnapshot: split.discount, discountCenterPartSnapshot: split.centerPart, discountTeacherPartSnapshot: split.teacherPart,
                  discountKind: payment.discountKind, discountValue: payment.discountValue, discountSource: payment.discountSource, discountSplitKind: split.splitKind, discountSplitValue: split.splitValue,
                },
              }),
            );
          }
          return payment;
        };
        const discount = wide
          ? { input: wide, reason: wideReason, source: "SESSION" as const }
          : !centre.personal && roll.discount < 0.045
            ? { input: DISCOUNTS[Math.floor(roll.discount * 1_000) % DISCOUNTS.length], reason: REASONS.discount[Math.floor(roll.discount * 10_000) % REASONS.discount.length], source: "STUDENT" as const }
            : null;
        const firstId = demoId("payment", attendeeId, 1);
        if (voided) {
          // Voided by the desk, and recorded again a few minutes later.
          const voidedAt = new Date(paidAt.getTime() + 6 * MINUTE);
          payments.push({ ...pay(firstId, paidAt, null), voided: true, voidReason: REASONS.void[Math.floor(roll.odd * 100_000) % REASONS.void.length], voidedAt, voidedBy: desk });
          audits.push(pastAudit(voidedAt, { centerId: centre.id, actorUserId: desk, action: "payment.void", entityType: "Payment", entityId: firstId, before: { amount: row.price, voided: false }, after: { voided: true, sessionId: id } }));
          for (const [step, fromStatus, toStatus] of [[1, status, "ABSENT"], [2, "ABSENT", status]] as const) {
            changes.push({
              id: demoId("change", attendeeId, step), centerId: centre.id, sessionId: id, studentProfileId: profileId, fromStatus, toStatus, voidedPaymentId: step === 1 ? firstId : null,
              reason: step === 1 ? "The payment was voided" : null, changedBy: desk, changedAt: new Date(voidedAt.getTime() + (step - 1) * MINUTE),
            });
          }
          const again = pay(demoId("payment", attendeeId, 2), new Date(voidedAt.getTime() + 2 * MINUTE), discount ?? (centre.personal ? null : { input: DISCOUNTS[0], reason: REASONS.discount[0], source: "STUDENT" }));
          payments.push(again);
          live.push({ id: again.id, teacherShare: again.teacherShareSnapshot });
        } else if (refunded) {
          const payment = pay(firstId, paidAt, discount);
          payments.push({ ...payment, refunded: true });
          const refundId = demoId("refund", firstId);
          const when = new Date(start.getTime() + 35 * MINUTE);
          const back = roll.rate < 0.7 ? method : named("Cash");
          refunds.push({
            id: refundId, centerId: centre.id, paymentId: firstId, teacherId: row.teacherId, amount: payment.amount, centerShareReversed: payment.centerShareSnapshot, teacherShareReversed: payment.teacherShareSnapshot,
            paymentMethodId: back.id, methodLabelSnapshot: back.name, reason: REASONS.refund[Math.floor(roll.score * 3)], refundedBy: centre.managerId, refundedAt: when, createdAt: when,
          });
          changes.push({ id: demoId("change", attendeeId, 1), centerId: centre.id, sessionId: id, studentProfileId: profileId, fromStatus: status, toStatus: "ABSENT", refundedPaymentId: firstId, reason: "The payment was refunded", changedBy: centre.managerId, changedAt: when });
          audits.push(
            pastAudit(when, {
              centerId: centre.id, actorUserId: centre.managerId, action: "payment.refund", entityType: "Payment", entityId: firstId, before: { refunded: false },
              after: { refunded: true, refundId, sessionId: id, amount: payment.amount, centerShareReversed: payment.centerShareSnapshot, teacherShareReversed: payment.teacherShareSnapshot },
            }),
          );
        } else {
          const payment = pay(firstId, paidAt, discount);
          payments.push(payment);
          live.push({ id: payment.id, teacherShare: payment.teacherShareSnapshot });
        }
      }
      // student.demo rates everything, so nothing asks for a rating at the first look.
      if (!refunded && !centre.personal && (isAccount || roll.rate < 0.22)) {
        const mean = DEMO_TEACHER_SCORE[row.def.teacher];
        const score = Math.max(1, Math.min(5, Math.round(mean + (roll.score - 0.5) * 1.9)));
        ratings.push({ id: demoId("rating", id, profileId), studentUserId: enrolment.userId, sessionId: id, teacherId: row.teacherId, score, createdAt: new Date(Math.min(end.getTime() + 2 * HOUR, demo.anchor.getTime())) });
      }
    }
    if (daysAgo <= 30) {
      audits.push(
        pastAudit(closedAt, {
          centerId: centre.id, actorUserId: auto ? null : desk, action: "session.close", entityType: "Session", entityId: id, before: { closedAt: null },
          after: { status: "COMPLETED", closeMode: auto ? "AUTO" : "MANUAL", closedAt: closedAt.toISOString(), absentCreated },
        }),
      );
    }

    // Pay the teacher: the same evening, all but the last days and a few that were left.
    const owed = live.reduce((sum, payment) => sum + payment.teacherShare, 0);
    if (!centre.personal && daysAgo > UNPAID_DAYS && owed > 0 && (position * 11 + classIndex * 7) % 43 !== 3) {
      const settlementId = demoId("settlement", id);
      const when = new Date(closedAt.getTime() + 15 * MINUTE);
      const payer = classIndex % 4 === 0 ? centre.ownerId : centre.managerId;
      settlements.push({ id: settlementId, centerId: centre.id, teacherId: row.teacherId, sessionId: id, totalAmount: owed, status: "PAID", createdBy: payer, createdAt: when, approvedBy: payer, approvedAt: when, paidBy: payer, paidAt: when });
      for (const payment of live) claims.push({ id: demoId("claim", payment.id), centerId: centre.id, settlementId, paymentId: payment.id, teacherShare: payment.teacherShare, createdAt: when });
      // Every fourth is paid in two ways; hundreds of pounds in one, the rest in the other.
      const inTwo = (position + classIndex) % 4 === 1 && owed > 40_000;
      const first = inTwo ? Math.round(owed / 2 / 10_000) * 10_000 : owed;
      const ways = inTwo ? [[named("Cash"), first], [named("InstaPay"), owed - first]] as const : [[(position + classIndex) % 3 === 0 ? named("InstaPay") : named("Cash"), owed]] as const;
      ways.forEach(([method, amount], order) => parts.push({ id: demoId("part", settlementId, order), centerId: centre.id, settlementId, paymentMethodId: method.id, methodLabelSnapshot: method.name, amount, position: order, createdAt: when }));
      audits.push(
        pastAudit(when, {
          centerId: centre.id, actorUserId: payer, action: "settlement.pay", entityType: "Settlement", entityId: settlementId,
          after: { status: "PAID", oneStep: true, teacherId: row.teacherId, sessionId: id, totalAmount: owed, claimedPayments: live.length },
        }),
      );
    }

    // Notebook homework: what was given last time is checked now, at the door.
    if (NOTEBOOK_CLASSES.has(row.def.key) && !item.optional) {
      if (givenBefore) {
        for (const { profileId } of present) {
          const roll = rng.next();
          const never = profileId === jana && daysAgo <= 15;
          const poor = habit(profileId) === "weak";
          // One in twelve was not looked at: no row, and that is not "Not done".
          if (!never && roll < 0.08) continue;
          const status = never || roll < (poor ? 0.42 : 0.15) ? "NOT_DONE" : roll < (poor ? 0.6 : 0.27) ? "PARTLY" : "DONE";
          marks.push({ id: demoId("mark", givenBefore.id, profileId), centerId: centre.id, homeworkId: givenBefore.id, studentProfileId: profileId, status, markedBy: position % 2 === 0 ? row.teacherId : desk, markedAt: new Date(start.getTime() + 8 * MINUTE) });
        }
      }
      const homeworkId = demoId("homework", id);
      homework.push({ id: homeworkId, centerId: centre.id, sessionId: id, text: NOTEBOOK_TEXTS[position % NOTEBOOK_TEXTS.length], givenBy: row.teacherId, givenAt: end, createdAt: end });
      givenBefore = { id: homeworkId, position };
    }
  }

  await prisma.$transaction(
    async (tx) => {
      const many = { skipDuplicates: true } as const;
      const made = new Set(items.filter((item) => item.exists).map((item) => item.id));
      await inPieces(sessions.filter((session) => !made.has(session.id!)), (data) => tx.session.createMany({ data, ...many }));
      for (const session of sessions.filter((one) => made.has(one.id!))) await tx.session.updateMany({ where: { id: session.id, centerId: session.centerId }, data: { ...session, createdAt: undefined } });
      await inPieces(rooms, (data) => tx.sessionRoom.createMany({ data, ...many }));
      await inPieces(attendees, (data) => tx.sessionAttendee.createMany({ data, ...many }));
      await inPieces(payments, (data) => tx.payment.createMany({ data, ...many }));
      await inPieces(refunds, (data) => tx.refund.createMany({ data, ...many }));
      await inPieces(changes, (data) => tx.sessionAttendanceChange.createMany({ data, ...many }));
      await inPieces(settlements, (data) => tx.settlement.createMany({ data, ...many }));
      await inPieces(claims, (data) => tx.settlementClaim.createMany({ data, ...many }));
      await inPieces(parts, (data) => tx.settlementPart.createMany({ data, ...many }));
      await inPieces(homework, (data) => tx.notebookHomework.createMany({ data, ...many }));
      await inPieces(marks, (data) => tx.notebookHomeworkMark.createMany({ data, ...many }));
      await inPieces(ratings, (data) => tx.sessionRating.createMany({ data, ...many }));
      await inPieces(audits, (data) => tx.auditLog.createMany({ data }));
    },
    { maxWait: 60_000, timeout: 300_000 },
  );
  return { sessions: sessions.length, attendees: attendees.length, payments: payments.length, settlements: settlements.length };
}
