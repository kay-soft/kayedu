/**
 * What waits in Approvals at Bright Path, one of every kind it can hold, and a
 * few already answered; what the branch asks KayEdu to add to the catalog.
 */
import type { ChangeRequestType, Prisma } from "@prisma/client";

import { approveCancelRequest, declineTeacherRequest } from "../../../lib/db/approvals.ts";
import { answerCatalogRequest, sendCatalogRequest } from "../../../lib/db/catalog-requests.ts";
import { answerSessionRequest } from "../../../lib/db/request-offers.ts";
import { confirmReservation, rejectReservation, reserveOrEnroll } from "../../../lib/db/reservations.ts";
import { fileScheduleRequest } from "../../../lib/db/schedule-requests.ts";
import { WRITE_TRANSACTION_OPTIONS } from "../../../lib/db/session-lifecycle.ts";
import { addDays, dateKey } from "../../../lib/scheduling.ts";
import { classRequestPayload, sessionRequestPayload, type ScheduleRequest, type SessionRequestDetails } from "../../../lib/teacher-requests.ts";
import { dayAhead } from "./ahead.ts";
import { DAY, HOUR, must, type Demo, type DemoCentre } from "./context.ts";
import { classOf } from "./events.ts";
import type { DemoTeacherKey } from "./plan.ts";

const everything = () => true;
const ago = (demo: Demo, hours: number) => new Date(demo.anchor.getTime() - hours * HOUR);

/** One request of a kind by a teacher at a branch, found or filed. */
async function asked(demo: Demo, centre: DemoCentre, type: ChangeRequestType, teacher: DemoTeacherKey, order = 0) {
  const rows = await demo.prisma.changeRequest.findMany({ where: { centerId: centre.id, type, requestedBy: centre.teacherIds[teacher] }, orderBy: { createdAt: "asc" }, select: { id: true, status: true } });
  return rows[order] ?? null;
}

async function sessionRequest(demo: Demo, centre: DemoCentre, teacher: DemoTeacherKey, hours: number, details: Partial<SessionRequestDetails> & { date: string; startTime: string; endTime: string }, order = 0) {
  const known = await asked(demo, centre, "NEW_SESSION", teacher, order);
  if (known) return known;
  return demo.prisma.changeRequest.create({
    data: {
      centerId: centre.id, type: "NEW_SESSION", requestedBy: centre.teacherIds[teacher], createdAt: ago(demo, hours),
      payload: sessionRequestPayload({ classGroupId: null, title: null, subjectId: null, gradeId: null, educationSystemId: null, proposedPrice: null, preferredRoomId: null, note: null, contactPhone: null, kind: "REGULAR", ...details }) as Prisma.InputJsonObject,
    },
    select: { id: true, status: true },
  });
}

async function scheduleRequest(demo: Demo, centre: DemoCentre, teacher: DemoTeacherKey, hours: number, request: ScheduleRequest) {
  const known = await asked(demo, centre, request.type, teacher);
  if (known) return known;
  must(`${request.type} of ${teacher}`, await fileScheduleRequest(demo.prisma, { centerId: centre.id, teacherUserId: centre.teacherIds[teacher], actor: { kind: "teacher" }, request, now: ago(demo, hours) }));
  return (await asked(demo, centre, request.type, teacher))!;
}

/** A lesson of a class, two weeks ahead: nothing else of the demo touches it. */
const lessonOf = (demo: Demo, centre: DemoCentre, classKey: string, from = 14) =>
  demo.prisma.session.findFirstOrThrow({
    where: { centerId: centre.id, classGroupId: classOf(centre, classKey).id, isManual: false, status: "SCHEDULED", closedAt: null, rescheduledToId: null, date: { gte: addDays(demo.today, from) } },
    orderBy: { date: "asc" }, select: { id: true, date: true },
  });

/** The day after, or Saturday when that is a Friday: a Friday opens later. */
const nextDay = (date: Date) => addDays(date, date.getUTCDay() === 4 ? 2 : 1);

async function teachersAsk(demo: Demo): Promise<void> {
  const { prisma, maadi, heliopolis } = demo;
  const actor = { actorUserId: maadi.managerId, can: everything, locale: "en" };

  // Waiting, one of each kind. (To bring private students: Hesham's, `premium.ts`.)
  if (!(await asked(demo, maadi, "NEW_CLASS", "hala"))) {
    await prisma.changeRequest.create({
      data: {
        centerId: maadi.id, type: "NEW_CLASS", requestedBy: maadi.teacherIds.hala, createdAt: ago(demo, 30),
        payload: classRequestPayload({
          ...demo.catalog.place("EG", "Grade 10", "Mathematics"), slots: [{ dayOfWeek: 1, startTime: "14:00", endTime: "15:30" }, { dayOfWeek: 4, startTime: "14:00", endTime: "15:30" }],
          startDate: dateKey(dayAhead(demo, 10, false)), endDate: null, proposedPrice: 11_000, lateThresholdMinutes: 10, requiresConfirmation: true, sessionBookingMode: "APPROVAL",
          note: "Twelve of my Grade 11 students have a brother or a sister in Grade 10.", contactPhone: null,
        }) as Prisma.InputJsonObject,
      },
    });
  }
  await sessionRequest(demo, maadi, "rania", 20, { classGroupId: classOf(maadi, "m-eng12").id, date: dateKey(dayAhead(demo, 8, true)), startTime: "17:00", endTime: "18:30", preferredRoomId: maadi.rooms[1].id, note: "A revision before the monthly exam.", kind: "REVISION", proposedPrice: 7_000 });
  await sessionRequest(demo, maadi, "mina", 6, { ...demo.catalog.place("IG", "Grade 11", "Mathematics"), title: "Past papers marathon", date: dateKey(dayAhead(demo, 11, false)), startTime: "12:00", endTime: "15:00", proposedPrice: 20_000, note: "Open to the students of both my classes." });
  const biology = await lessonOf(demo, maadi, "m-bio12");
  await scheduleRequest(demo, maadi, "dina", 15, { type: "RESCHEDULE_SESSION", details: { sessionId: biology.id, date: dateKey(nextDay(biology.date)), startTime: "12:00", endTime: "13:30", reason: "I have an exam committee at school that afternoon." } });
  // The teacher without premium asks for something too.
  const arabic = await lessonOf(demo, maadi, "m-arab12", 16);
  await scheduleRequest(demo, maadi, "hanan", 9, { type: "RESCHEDULE_SESSION", details: { sessionId: arabic.id, date: dateKey(arabic.date), startTime: "12:00", endTime: "13:30", reason: "A family occasion that evening." } });
  const mathematics = await lessonOf(demo, maadi, "m-math10");
  await scheduleRequest(demo, maadi, "omar", 11, { type: "CANCEL_SESSION", details: { sessionId: mathematics.id, reason: "The school's sports day: nobody will come." } });
  await scheduleRequest(demo, maadi, "wael", 40, { type: "END_CLASS", details: { classGroupId: classOf(maadi, "m-phys12b").id, lastDate: dateKey(addDays(demo.today, 35)), reason: "The group is small; they can join Karim's class." } });

  // The branch changed the hour of Karim's, and waits for him to agree.
  const electricity = await sessionRequest(demo, maadi, "karim", 28, { classGroupId: classOf(maadi, "m-phys11").id, date: dateKey(dayAhead(demo, 13, false)), startTime: "14:00", endTime: "15:30", note: "One more hour on electricity." });
  if (electricity.status === "PENDING") {
    must(
      "the branch's change",
      await answerSessionRequest(prisma, maadi.id, electricity.id, { roomId: maadi.rooms[1].id, extraRoomIds: [], date: dayAhead(demo, 13, false), startTime: "12:00", endTime: "13:30" }, { ...actor, confirmConflicts: true, now: ago(demo, 5) }),
    );
  }

  // Answered already.
  const waves = await sessionRequest(demo, maadi, "sameh", 100, { classGroupId: classOf(maadi, "m-chem-ig10").id, date: dateKey(dayAhead(demo, 12, false)), startTime: "10:00", endTime: "11:30", preferredRoomId: maadi.rooms[5].id, note: "An hour in the lab." });
  if (waves.status === "PENDING") {
    must(
      "approved request",
      await answerSessionRequest(prisma, maadi.id, waves.id, { roomId: maadi.rooms[5].id, extraRoomIds: [], date: dayAhead(demo, 12, false), startTime: "10:00", endTime: "11:30" }, { ...actor, confirmConflicts: true, now: ago(demo, 76) }),
    );
  }
  const poetry = await sessionRequest(demo, maadi, "hanan", 60, { classGroupId: classOf(maadi, "m-arab10").id, date: dateKey(dayAhead(demo, 9, false)), startTime: "12:00", endTime: "13:30", note: "Poetry: the class asked for one more lesson." });
  if (poetry.status === "PENDING") {
    must(
      "approved request of Hanan",
      await answerSessionRequest(prisma, maadi.id, poetry.id, { roomId: maadi.rooms[2].id, extraRoomIds: [], date: dayAhead(demo, 9, false), startTime: "12:00", endTime: "13:30" }, { ...actor, confirmConflicts: true, now: ago(demo, 44) }),
    );
  }
  const night = await sessionRequest(demo, maadi, "karim", 150, { classGroupId: classOf(maadi, "m-phys12").id, date: dateKey(dayAhead(demo, 15, false)), startTime: "21:30", endTime: "23:00", note: "Late, for those who work." }, 1);
  if (night.status === "PENDING") must("declined request", await declineTeacherRequest(prisma, maadi.id, night.id, { actorUserId: maadi.managerId, block: false, now: ago(demo, 130) }));
  const english = await lessonOf(demo, maadi, "m-eng9", 18);
  const cancel = await scheduleRequest(demo, maadi, "yasmin", 90, { type: "CANCEL_SESSION", details: { sessionId: english.id, reason: "I travel that week." } });
  if (cancel.status === "PENDING") must("approved cancel", await approveCancelRequest(prisma, maadi.id, cancel.id, { ...actor, now: ago(demo, 80) }));

  // Heliopolis has two of its own.
  await sessionRequest(demo, heliopolis, "mervat", 13, { classGroupId: classOf(heliopolis, "h-eng12").id, date: dateKey(dayAhead(demo, 8, true)), startTime: "15:00", endTime: "16:30", note: "Letters and essays.", kind: "REVISION" });
  const us = await lessonOf(demo, heliopolis, "h-bio-us10");
  await scheduleRequest(demo, heliopolis, "nadia", 7, { type: "CANCEL_SESSION", details: { sessionId: us.id, reason: "A conference in Alexandria." } });
}

/** Students asking for a place in a class that wants the branch's yes: how many wait there, and the first two of the first class are answered. */
const ASKED: { branch: DemoCentre["def"]["key"]; classKey: string; waiting: number; answered?: true; ofTheTour?: true; also?: string }[] = [
  // Two of another year ask as well: a class says which grade it is for, and does not refuse them.
  { branch: "maadi", classKey: "m-math10", waiting: 3, answered: true, also: "EG9" },
  // student.demo is one of them. (Not the private student: another teacher's class would give the center her number, and end that.)
  { branch: "maadi", classKey: "m-arab12", waiting: 3, ofTheTour: true },
  { branch: "maadi", classKey: "m-phys-us12", waiting: 2 },
  { branch: "maadi", classKey: "m-chem-ig10", waiting: 2 },
  { branch: "heliopolis", classKey: "h-math12", waiting: 2 },
];

async function studentsAsk(demo: Demo): Promise<void> {
  const { prisma } = demo;
  for (const { branch, classKey, waiting, answered, ofTheTour, also } of ASKED) {
    const centre = demo[branch];
    const row = classOf(centre, classKey);
    const wanted = waiting + (answered ? 2 : 0);
    if ((await prisma.reservation.count({ where: { centerId: centre.id, classGroupId: row.id } })) >= wanted) continue;
    const ofCohort = (cohort: string) =>
      prisma.studentProfile.findMany({
        where: { centerId: centre.id, active: true, privateAt: null, id: { in: centre.students.filter((student) => student.cohort === cohort).map((student) => student.profileId) }, user: { authId: { not: null } }, enrollments: { none: { classGroupId: row.id } } },
        orderBy: { id: "asc" }, take: wanted, select: { userId: true },
      });
    const known = ofTheTour ? [centre.students.find((student) => student.key === "student")!.userId] : [];
    const cohort = (await ofCohort(row.def.cohort)).slice(0, also ? 3 : wanted);
    const people = [...new Set([...known, ...[...cohort, ...(also ? await ofCohort(also) : [])].map((student) => student.userId)])].slice(0, wanted);
    for (const [index, userId] of people.entries()) {
      if (await prisma.reservation.findFirst({ where: { classGroupId: row.id, studentId: userId }, select: { id: true } })) continue;
      await prisma.$transaction(async (tx) => {
        must("asks for a place", await reserveOrEnroll(tx, { centerId: centre.id, classGroupId: row.id, studentUserId: userId }));
        const asked = await tx.reservation.findFirstOrThrow({ where: { classGroupId: row.id, studentId: userId }, select: { id: true } });
        await tx.reservation.update({ where: { id: asked.id }, data: { requestedAt: ago(demo, 8 + index * 9) } });
        // One got the place and one did not; the others wait.
        if (answered && index === 0) must("place given", await confirmReservation(tx, centre.id, asked.id, centre.receptionistId));
        if (answered && index === 1) must("place refused", await rejectReservation(tx, centre.id, asked.id, centre.receptionistId));
      }, WRITE_TRANSACTION_OPTIONS);
    }
  }
}

async function catalogAsk(demo: Demo): Promise<void> {
  const { prisma, maadi } = demo;
  const rows = [
    { kind: "SUBJECT", nameEn: "Statistics", nameAr: "الإحصاء", reason: "Our Grade 12 students ask for it every week, and two teachers can give it.", days: 0.4, answer: null, message: null },
    { kind: "SUBJECT", nameEn: "Robotics", nameAr: "الروبوتات", reason: "We run a robotics evening and want it as a subject.", days: 9, answer: "CHANGES_ASKED", message: "Is it a school subject, or an activity? Tell us which grades take it." },
    { kind: "GRADE", nameEn: "University year 1", nameAr: "السنة الأولى الجامعية", reason: "Some of our graduates come back for help.", days: 21, answer: "REJECTED", message: "KayEdu is for school years. A one-time session with its own title does this well." },
  ] as const;
  for (const row of rows) {
    if (await prisma.catalogRequest.findFirst({ where: { centerId: maadi.id, nameEn: row.nameEn }, select: { id: true } })) continue;
    const now = new Date(demo.anchor.getTime() - row.days * DAY);
    const { id } = must("catalog request", await sendCatalogRequest(prisma, { centerId: maadi.id, actorUserId: maadi.managerId, draft: { kind: row.kind, nameEn: row.nameEn, nameAr: row.nameAr, reason: row.reason }, now }));
    if (row.answer) must("KayEdu's answer", await answerCatalogRequest(prisma, { actorUserId: demo.adminId, requestId: id, answer: row.answer, message: row.message, now: new Date(now.getTime() + 20 * HOUR) }));
  }
}

export async function seedRequests(demo: Demo): Promise<void> {
  demo.line("\n■ Bright Path — requests and approvals");
  await teachersAsk(demo);
  await studentsAsk(demo);
  await catalogAsk(demo);
  const waiting = await demo.prisma.changeRequest.count({ where: { centerId: { in: [demo.maadi.id, demo.heliopolis.id] }, status: { in: ["PENDING", "AWAITING_TEACHER"] } } });
  demo.line(`  ${waiting} requests of teachers waiting, one of each kind and more`);
}
