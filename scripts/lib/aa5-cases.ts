/**
 * AA5's database cases (D-AA5-1 … D-AA5-5), shared by the gates that own them:
 * `check:classes` runs `termClassesCases` (a class's link to its term, "Copy to
 * next term", "End this term's classes now") and `check:session-lifecycle` runs
 * `backdatedSessionCases` (a session added after its date). Each makes its own
 * throwaway branch on an injected clock and removes it, pass or fail.
 */
import type { PrismaClient } from "@prisma/client";

import { closeSession, closeSessionIfDayOver } from "../../lib/db/session-lifecycle.ts";
import { createAttendance } from "../../lib/db/attendance.ts";
import {
  createClassWithSessions,
  createManualSession,
  createOneOffSession,
  updateClassWithSessions,
  type ClassInput,
  type ClassSlot,
} from "../../lib/db/class-sessions.ts";
import { ensureDefaultPaymentMethods, listActivePaymentMethods } from "../../lib/db/payment-methods.ts";
import { recordPayment } from "../../lib/db/payments.ts";
import { validateReceptionSession } from "../../lib/db/reception.ts";
import { cancelSession, deriveSessionDisplayStatus } from "../../lib/db/sessions.ts";
import { enrolStudent } from "../../lib/db/staff-add.ts";
import { copyClassToTerm, endTermClasses, previewClassCopy, resolveCopyPeriod } from "../../lib/db/term-classes.ts";
import { scopedData } from "../../lib/db/tenant-scope.ts";
import { addDays, dateKey, dayMarker, zonedDateTimeToUtc } from "../../lib/scheduling.ts";
import { deleteAuditRows } from "./audit-maintenance.ts";

type Check = (name: string, passed: boolean, detail?: string) => void;

const TZ = "Africa/Cairo";
/** "Now" for every case: Wednesday 10 March 2027, 12:00 in Cairo. */
const TODAY = "2027-03-10";
const at = (key: string, hours: number, minutes = 0) => zonedDateTimeToUtc(key, hours * 60 + minutes, TZ);
const NOW = at(TODAY, 12);
const PREFIX = "aa5-cases-";

async function cleanup(prisma: PrismaClient): Promise<void> {
  const centers = await prisma.center.findMany({
    where: { slug: { startsWith: PREFIX } },
    select: { id: true, organizationId: true },
  });
  const ids = centers.map((center) => center.id);
  if (ids.length > 0) {
    await deleteAuditRows(prisma, { centerId: { in: ids } });
    await prisma.center.deleteMany({ where: { id: { in: ids } } });
    await prisma.organization.deleteMany({ where: { id: { in: centers.map((center) => center.organizationId) } } });
  }
  await prisma.user.deleteMany({ where: { email: { startsWith: PREFIX } } });
  await prisma.catalogEducationSystem.deleteMany({ where: { nameEn: { startsWith: PREFIX } } });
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

async function makeUser(prisma: PrismaClient, tag: string) {
  return prisma.user.create({ data: { firstName: "U", lastName: tag, email: `${PREFIX}${tag}@kayedu.test`, locale: "en" } });
}

async function makeTeacher(prisma: PrismaClient, centerId: string, tag: string) {
  const user = await makeUser(prisma, tag);
  await prisma.membership.create({ data: scopedData(centerId, { userId: user.id, role: "TEACHER" as const, joinedAt: new Date() }) });
  return user;
}

async function makeStudent(prisma: PrismaClient, centerId: string, tag: string) {
  const user = await makeUser(prisma, tag);
  const profile = await prisma.studentProfile.create({
    data: scopedData(centerId, { userId: user.id, studentCode: `AA5-${tag}`, firstName: "S", lastName: tag }),
  });
  return { user, profile };
}

function classInput(teacherId: string, roomId: string, systemId: string | null, startDate: string, endDate: string): ClassInput {
  return {
    teacherId,
    subjectId: null,
    gradeId: null,
    educationSystemId: systemId,
    roomId,
    extraRoomIds: [],
    price: 10_000,
    centerShareType: "FIXED",
    centerShareValue: 3_000,
    lateThresholdMinutes: 15,
    acceptsNewStudents: true,
    requiresConfirmation: true,
    sessionBookingMode: "APPROVAL",
    maxBookingSeats: 3,
    startDate: dayMarker(startDate),
    endDate: dayMarker(endDate),
  };
}

// ── check:classes ───────────────────────────────────────────────────────────

export async function termClassesCases(prisma: PrismaClient, check: Check): Promise<void> {
  console.log("\nAA5 — a class and its term: the link, Copy to next term, End this term's classes");
  await cleanup(prisma);
  try {
    await runTermClassesCases(prisma, check);
  } finally {
    await cleanup(prisma);
  }
}

async function runTermClassesCases(prisma: PrismaClient, check: Check): Promise<void> {
  const center = await makeCenter(prisma, "terms");
  const other = await makeCenter(prisma, "other");
  const centerId = center.id;
  const staff = await makeUser(prisma, "staff");
  const system = await prisma.catalogEducationSystem.create({ data: { nameAr: `${PREFIX}system`, nameEn: `${PREFIX}system` } });
  await prisma.centerCatalogSelection.create({
    data: scopedData(centerId, { kind: "EDUCATION_SYSTEM" as const, educationSystemId: system.id }),
  });
  const [teacher, teacherTwo] = [await makeTeacher(prisma, centerId, "t1"), await makeTeacher(prisma, centerId, "t2")];
  const hall = await prisma.room.create({ data: scopedData(centerId, { name: "Hall", capacity: 20 }) });
  const small = await prisma.room.create({ data: scopedData(centerId, { name: "Small", capacity: 2 }) });
  const spare = await prisma.room.create({ data: scopedData(centerId, { name: "Spare", capacity: 20 }) });
  const term = (owner: string, name: string, startDate: string, endDate: string) =>
    prisma.centerTerm.create({ data: { centerId: owner, name, startDate: dayMarker(startDate), endDate: dayMarker(endDate) } });
  const one = await term(centerId, "Term 1", "2027-01-03", "2027-03-31");
  const two = await term(centerId, "Term 2", "2027-04-04", "2027-06-30");
  const past = await term(centerId, "Last term", "2026-09-01", "2026-12-31");
  const theirs = await term(other.id, "Term 1", "2027-01-03", "2027-03-31");

  const create = async (input: ClassInput, slots: ClassSlot[]) => {
    const result = await createClassWithSessions(prisma, centerId, { ...input, slots }, { confirmConflicts: false, actorUserId: staff.id, now: NOW });
    if (!result.ok) throw new Error(`fixture class refused: ${JSON.stringify(result)}`);
    return result.classGroupId;
  };
  const termOf = async (id: string) => (await prisma.classGroup.findUniqueOrThrow({ where: { id }, select: { termId: true } })).termId;
  const sunday = [{ dayOfWeek: 0, startTime: "16:00", endTime: "18:00" }];

  // ── The link ──
  const base = classInput(teacher.id, hall.id, system.id, TODAY, "2027-03-31");
  const classA = await create({ ...base, termId: one.id }, sunday);
  const foreign = await create({ ...classInput(teacherTwo.id, spare.id, system.id, TODAY, "2027-03-31"), termId: theirs.id }, [
    { dayOfWeek: 1, startTime: "08:00", endTime: "09:00" },
  ]);
  const typed = await create({ ...classInput(teacherTwo.id, spare.id, system.id, TODAY, "2027-03-20"), termId: one.id }, [
    { dayOfWeek: 2, startTime: "08:00", endTime: "09:00" },
  ]);
  check(
    "A class made from a term keeps its id (a start moved up to today is still the term's); another branch's term, or other dates, link nothing",
    (await termOf(classA)) === one.id && (await termOf(foreign)) === null && (await termOf(typed)) === null,
  );
  const edit = (id: string, patch: Partial<ClassInput>) =>
    updateClassWithSessions(prisma, centerId, id, { ...base, ...patch }, { confirmConflicts: true, actorUserId: staff.id, now: NOW });
  await edit(classA, { price: 11_000 });
  const afterPrice = await termOf(classA);
  await edit(classA, { price: 10_000, endDate: dayMarker("2027-03-24") });
  const afterDates = await termOf(classA);
  await edit(classA, { termId: one.id });
  check(
    "An edit that leaves the dates alone keeps the term; a date typed over clears it; choosing the term again links it",
    afterPrice === one.id && afterDates === null && (await termOf(classA)) === one.id,
    JSON.stringify({ afterPrice, afterDates }),
  );

  // ── Copy to next term ──
  const tags = ["s1", "s2", "s3", "blocked", "off"];
  const students = new Map<string, Awaited<ReturnType<typeof makeStudent>>>();
  for (const [index, tag] of tags.entries()) {
    const student = await makeStudent(prisma, centerId, tag);
    students.set(tag, student);
    const enrolled = await prisma.$transaction((tx) =>
      enrolStudent(tx, { centerId, classGroupId: classA, studentProfileId: student.profile.id, actorUserId: staff.id, source: "class" }),
    );
    if (!enrolled.ok) throw new Error(`fixture enrolment refused: ${enrolled.error}`);
    // A clear joining order: the last to join is the one without a seat.
    await prisma.enrollment.update({ where: { id: enrolled.enrollment.id }, data: { enrolledAt: new Date(Date.UTC(2027, 0, 1 + index)) } });
  }
  await prisma.studentBlock.create({
    data: scopedData(centerId, { scope: "TEACHER" as const, refId: teacher.id, blockedUserId: students.get("blocked")!.user.id }),
  });
  await prisma.studentProfile.update({ where: { id: students.get("off")!.profile.id }, data: { active: false } });
  // The class has since moved to a room of two: its three seated students no longer all fit a new class there.
  await prisma.classGroup.update({ where: { id: classA }, data: { roomId: small.id } });

  const snapshot = async () =>
    JSON.stringify([
      await prisma.classGroup.findUniqueOrThrow({ where: { id: classA } }),
      await prisma.enrollment.findMany({ where: { classGroupId: classA }, orderBy: { id: "asc" } }),
      await prisma.session.findMany({ where: { classGroupId: classA }, orderBy: { id: "asc" } }),
    ]);
  const before = await snapshot();
  const classesBefore = await prisma.classGroup.count({ where: { centerId } });
  const toTwo = await resolveCopyPeriod(prisma, centerId, { termId: two.id }, NOW);
  if (!toTwo.ok) throw new Error(toTwo.error);
  const preview = await previewClassCopy(prisma, centerId, classA, toTwo.period, { now: NOW });
  check(
    "The preview says what the new class would have — sessions, clashes, students against seats — and writes nothing",
    preview.refusal === null && preview.sessions === 13 && preview.conflicts.length === 0 && preview.students === 5 && preview.seats === 2 &&
      (await prisma.classGroup.count({ where: { centerId } })) === classesBefore,
    JSON.stringify(preview),
  );
  const copy = (classGroupId: string, target: Parameters<typeof copyClassToTerm>[2]["target"], moveStudents = true, confirmConflicts = false, now = NOW) =>
    copyClassToTerm(prisma, centerId, { classGroupId, target, moveStudents }, { confirmConflicts, actorUserId: staff.id, now });
  const copied = await copy(classA, { termId: two.id });
  if (!copied.ok) throw new Error(`copy refused: ${JSON.stringify(copied)}`);
  const [source, made] = await Promise.all(
    [classA, copied.classGroupId].map((id) =>
      prisma.classGroup.findUniqueOrThrow({
        where: { id },
        include: { schedules: { select: { dayOfWeek: true, startTime: true, endTime: true } }, sessions: { select: { date: true, priceSnapshot: true } } },
      }),
    ),
  );
  const shape = (row: typeof made) =>
    JSON.stringify([
      row.teacherId, row.educationSystemId, row.gradeId, row.subjectId, row.roomId, row.price, row.centerShareType, row.centerShareValue,
      row.lateThresholdMinutes, row.acceptsNewStudents, row.requiresConfirmation, row.sessionBookingMode, row.maxBookingSeats,
      row.overCapacityEnabled, row.maxStudents, row.schedules,
    ]);
  check(
    "The new class is the old one at the term's dates: teacher, system, grade, subject, room, price, cut, joining options and weekly times",
    shape(source) === shape(made) && made.termId === two.id && dateKey(made.startDate) === "2027-04-04" && dateKey(made.endDate) === "2027-06-30" &&
      made.active && made.sessions.length === 13 && made.sessions.every((row) => row.priceSnapshot === 10_000),
    shape(made),
  );
  const reasonOf = (tag: string) => copied.skipped.find((row) => row.studentProfileId === students.get(tag)!.profile.id)?.reason;
  const roster = await prisma.enrollment.findMany({ where: { classGroupId: copied.classGroupId, status: "ACTIVE" } });
  check(
    "Its students came along in the order they joined, up to its two seats; the full, the blocked and the deactivated are skipped with their reason, never forced",
    copied.enrolled === 2 && roster.length === 2 &&
      ["s1", "s2"].every((tag) => roster.some((row) => row.studentProfileId === students.get(tag)!.profile.id)) &&
      reasonOf("s3") === "classFull" && reasonOf("blocked") === "studentBlocked" && reasonOf("off") === "studentInactive",
    JSON.stringify(copied.skipped),
  );
  const audits = await prisma.auditLog.findMany({ where: { centerId, action: { in: ["enrollment.create", "classGroup.copyToTerm"] } } });
  const enrolments = audits.filter((row) => (row.after as { source?: string } | null)?.source === "termCopy");
  const copyRow = audits.find((row) => row.action === "classGroup.copyToTerm");
  check(
    "Every move went through the one staff enrolment (enrollment.create, source termCopy); the copy has its own row with both ids and the counts",
    enrolments.length === 2 &&
      JSON.stringify(Object.entries(copyRow?.after as object).sort()) ===
        JSON.stringify(
          Object.entries({ classGroupId: copied.classGroupId, enrolled: 2, fromClassGroupId: classA, moveStudents: true, skipped: 3, termId: two.id }).sort(),
        ),
    JSON.stringify(copyRow?.after),
  );
  check("The old class is untouched: itself, its enrolments and its sessions are exactly as before", (await snapshot()) === before);

  const again = await copy(classA, { termId: two.id });
  const againCount = await prisma.classGroup.count({ where: { centerId } });
  check(
    "Copying it again meets the copy: a clash to confirm, and nothing is written",
    !again.ok && again.error === "conflictsNeedConfirmation" && again.conflicts.length > 0 && againCount === classesBefore + 1,
    JSON.stringify(again).slice(0, 200),
  );
  const alone = await copy(classA, { termId: two.id }, false, true);
  check(
    "Confirmed, it is copied; with Move the students off, the new class starts empty",
    alone.ok && alone.enrolled === 0 && (await prisma.enrollment.count({ where: { classGroupId: alone.classGroupId } })) === 0,
  );
  const refusals = await Promise.all([
    copy(copied.classGroupId, { termId: two.id }),
    copy(classA, { termId: past.id }),
    copy(classA, { termId: theirs.id }),
    copy(classA, { startDate: dayMarker("2027-07-01"), endDate: dayMarker("2027-06-01") }),
    copyClassToTerm(prisma, other.id, { classGroupId: classA, target: { termId: theirs.id }, moveStudents: true }, { confirmConflicts: false, actorUserId: staff.id, now: NOW }),
  ]);
  check(
    "Refused: a class already in that term, a term that is over, another branch's term, an upside-down period, another branch's class",
    refusals.map((row) => (row.ok ? "ok" : row.error)).join() === "alreadyInTerm,targetOver,termNotFound,endBeforeStart,notFound",
    refusals.map((row) => (row.ok ? "ok" : row.error)).join(),
  );
  const midTerm = await resolveCopyPeriod(prisma, centerId, { termId: two.id }, at("2027-05-01", 9));
  const byHand = await resolveCopyPeriod(prisma, centerId, { startDate: dayMarker("2027-01-01"), endDate: dayMarker("2027-12-01") }, NOW);
  check(
    "A copy never starts in the past: a term already running, and typed dates, start today",
    midTerm.ok && dateKey(midTerm.period.startDate) === "2027-05-01" && midTerm.period.termId === two.id &&
      byHand.ok && dateKey(byHand.period.startDate) === TODAY && byHand.period.termId === null,
  );

  // ── End this term's classes now ──
  // Today at 20:00, with a student already checked in and paid: it holds money.
  const classB = await create({ ...classInput(teacherTwo.id, spare.id, system.id, TODAY, "2027-03-31"), termId: one.id }, [
    { dayOfWeek: 3, startTime: "20:00", endTime: "21:00" },
  ]);
  const tonight = await prisma.session.findFirstOrThrow({ where: { classGroupId: classB, date: dayMarker(TODAY) } });
  const payer = students.get("s1")!.profile.id;
  const attendee = await createAttendance(
    prisma,
    { centerId, sessionId: tonight.id, studentProfileId: payer, enrollmentId: null, isDropIn: true, recordedBy: staff.id },
    { now: NOW },
  );
  const [method] = await listActivePaymentMethods(prisma, centerId);
  const paid = await prisma.$transaction((tx) => recordPayment(tx, centerId, attendee.id, method.id, staff.id, { now: NOW }));
  if (!paid.ok) throw new Error(paid.error);

  const ended = await endTermClasses(prisma, centerId, one.id, { actorUserId: staff.id, now: NOW });
  const states = new Map(
    (await prisma.classGroup.findMany({ where: { centerId }, select: { id: true, active: true } })).map((row) => [row.id, row.active]),
  );
  check(
    "Every active class of the term is deactivated and no other: not the copy in the next term, not a class of no term",
    ended.ok && ended.classes === 2 && states.get(classA) === false && states.get(classB) === false &&
      states.get(copied.classGroupId) === true && states.get(foreign) === true && states.get(typed) === true,
    JSON.stringify(ended),
  );
  const tonightAfter = await prisma.session.findUniqueOrThrow({ where: { id: tonight.id } });
  const paymentAfter = await prisma.payment.findUniqueOrThrow({ where: { id: paid.payment.id } });
  check(
    "A session holding a payment is kept and named; the payment is not touched; every other coming session is gone",
    ended.ok && ended.withPayments.length === 1 && ended.withPayments[0].sessionId === tonight.id && ended.withPayments[0].classGroupId === classB &&
      tonightAfter.status === "SCHEDULED" && !paymentAfter.voided && !paymentAfter.refunded && paymentAfter.amount === paid.payment.amount &&
      (await prisma.session.count({ where: { classGroupId: { in: [classA, classB] }, date: { gt: dayMarker(TODAY) }, status: "SCHEDULED" } })) === 0,
  );
  const endRow = await prisma.auditLog.findFirst({ where: { centerId, action: "term.endClasses" } });
  const twice = await endTermClasses(prisma, centerId, one.id, { actorUserId: staff.id, now: NOW });
  const crossed = await endTermClasses(prisma, other.id, one.id, { actorUserId: staff.id, now: NOW });
  check(
    "One classGroup.deactivate row per class and one term.endClasses row with the counts; run again it finds none; another branch cannot end it",
    (await prisma.auditLog.count({ where: { centerId, action: "classGroup.deactivate", entityId: { in: [classA, classB] } } })) === 2 &&
      endRow?.entityId === one.id && (endRow.after as { classes?: number }).classes === 2 &&
      twice.ok && twice.classes === 0 && !crossed.ok && crossed.error === "notFound",
    JSON.stringify(endRow?.after),
  );
  await prisma.centerTerm.delete({ where: { id: one.id } });
  const orphan = await prisma.classGroup.findUniqueOrThrow({ where: { id: classA } });
  check(
    "Deleting a term leaves its classes and their dates, only unlinked",
    orphan.termId === null && dateKey(orphan.endDate) === "2027-03-31",
  );
}

// ── check:session-lifecycle ─────────────────────────────────────────────────

export async function backdatedSessionCases(prisma: PrismaClient, check: Check): Promise<void> {
  console.log("\nAA5 — a session added after its date");
  await cleanup(prisma);
  try {
    await runBackdatedSessionCases(prisma, check);
  } finally {
    await cleanup(prisma);
  }
}

async function runBackdatedSessionCases(prisma: PrismaClient, check: Check): Promise<void> {
  const center = await makeCenter(prisma, "backdated");
  const centerId = center.id;
  const staff = await makeUser(prisma, "bstaff");
  const teacher = await makeTeacher(prisma, centerId, "bt");
  const room = await prisma.room.create({ data: scopedData(centerId, { name: "Room", capacity: 20 }) });
  const made = await createClassWithSessions(
    prisma,
    centerId,
    { ...classInput(teacher.id, room.id, null, "2027-01-01", "2027-06-30"), slots: [{ dayOfWeek: 6, startTime: "09:00", endTime: "10:00" }] },
    { confirmConflicts: false, actorUserId: staff.id, now: NOW },
  );
  if (!made.ok) throw new Error(JSON.stringify(made));
  const { classGroupId } = made;
  const engineRows = await prisma.session.findMany({ where: { classGroupId } });
  check(
    "The engine never creates a session in the past: a class started in January gets sessions from today on, none of them backdated",
    engineRows.length > 0 && engineRows.every((row) => dateKey(row.date) >= TODAY && row.backdatedAt === null),
  );

  const [present, late, missing] = [
    await makeStudent(prisma, centerId, "b1"),
    await makeStudent(prisma, centerId, "b2"),
    await makeStudent(prisma, centerId, "b3"),
  ];
  for (const student of [present, missing]) {
    await prisma.enrollment.create({
      data: scopedData(centerId, { classGroupId, studentProfileId: student.profile.id, status: "ACTIVE" as const, activeSince: at("2027-01-02", 9) }),
    });
  }

  const back = (days: number) => dateKey(addDays(dayMarker(TODAY), -days));
  const slot = (day: string, startTime = "18:00", endTime = "20:00") => ({
    teacherId: teacher.id, roomId: room.id, extraRoomIds: [], date: dayMarker(day), startTime, endTime,
  });
  const extra = (day: string, backdate: boolean, startTime?: string, endTime?: string) =>
    createManualSession(prisma, centerId, { classGroupId, ...slot(day, startTime, endTime) }, { confirmConflicts: false, backdate, actorUserId: staff.id, now: NOW });
  const errorOf = (result: Awaited<ReturnType<typeof extra>>) => (result.ok ? "ok" : result.error);

  const refused = [errorOf(await extra(back(3), false)), errorOf(await extra(back(8), true))];
  await prisma.centerSettings.update({ where: { centerId }, data: { centerDataVisibilityDays: 3 } });
  refused.push(errorOf(await extra(back(4), true)));
  await prisma.centerSettings.update({ where: { centerId }, data: { centerDataVisibilityDays: 365 } });
  check(
    "A past date is refused unless the person saw the warning (pastDate), past 7 days, and before the branch's data window (backdateTooFar)",
    refused.join() === "pastDate,backdateTooFar,backdateTooFar",
    refused.join(),
  );

  const created = await extra(back(3), true);
  const oneOff = await createOneOffSession(
    prisma,
    centerId,
    { ...slot(back(7), "10:00", "11:00"), title: "Forgotten revision", subjectId: null, gradeId: null, price: 5_000, centerShareType: "FIXED", centerShareValue: 1_000 },
    { confirmConflicts: false, backdate: true, actorUserId: staff.id, now: NOW },
  );
  const earlier = await createOneOffSession(
    prisma,
    centerId,
    { ...slot(TODAY, "08:00", "09:00"), title: "This morning", subjectId: null, gradeId: null, price: 5_000, centerShareType: "FIXED", centerShareValue: 1_000 },
    { confirmConflicts: false, backdate: true, actorUserId: staff.id, now: NOW },
  );
  if (!created.ok || !oneOff.ok || !earlier.ok) throw new Error(JSON.stringify({ created, oneOff, earlier }));
  const load = (id: string) => prisma.session.findUniqueOrThrow({ where: { id } });
  const [row, oneOffRow, earlierRow] = await Promise.all([load(created.sessionId), load(oneOff.sessionId), load(earlier.sessionId)]);
  const auditOf = async (id: string) =>
    (await prisma.auditLog.findFirstOrThrow({ where: { centerId, action: "session.create", entityId: id } })).after as { backdated?: boolean };
  check(
    "With it, an extra and a one-time session are added up to 7 days back and stamped (backdatedAt, backdated in the audit row); one earlier today is an ordinary session",
    row.backdatedAt?.getTime() === NOW.getTime() && oneOffRow.backdatedAt !== null && row.isManual && earlierRow.backdatedAt === null &&
      (await auditOf(row.id)).backdated === true && (await auditOf(earlierRow.id)).backdated === undefined,
  );
  let stored = false;
  try {
    await prisma.session.create({
      data: scopedData(centerId, {
        classGroupId, teacherId: teacher.id, date: dayMarker(back(2)), startTime: "07:00", endTime: "08:00", priceSnapshot: 0, backdatedAt: NOW,
      }),
    });
    stored = true;
  } catch {
    // Session_backdated_manual — the database's own rule.
  }
  check("The database refuses backdatedAt on a session that was not made by hand", !stored);

  const today = await validateReceptionSession(prisma, { centerId, sessionId: row.id, timeZone: TZ, now: NOW });
  check(
    "It is open all the day it was added — Live, and today's for a check-in — whatever its own date and hours, then Completed",
    deriveSessionDisplayStatus(row, NOW, TZ) === "LIVE" && deriveSessionDisplayStatus(row, at(TODAY, 23, 59), TZ) === "LIVE" &&
      deriveSessionDisplayStatus(row, at("2027-03-11", 0, 1), TZ) === "COMPLETED" && today.ok,
  );

  const checkIn = (sessionId: string, studentProfileId: string, arrivedLate: boolean) =>
    createAttendance(
      prisma,
      { centerId, sessionId, studentProfileId, enrollmentId: null, isDropIn: true, recordedBy: staff.id },
      { now: NOW, arrivedLate },
    );
  const first = await checkIn(row.id, present.profile.id, false);
  const second = await checkIn(row.id, late.profile.id, true);
  const ordinary = await checkIn(earlierRow.id, present.profile.id, false);
  const running = await createOneOffSession(
    prisma,
    centerId,
    { ...slot(TODAY, "11:55", "13:00"), title: "Now", subjectId: null, gradeId: null, price: 0, centerShareType: "FIXED", centerShareValue: 0 },
    { confirmConflicts: false, actorUserId: staff.id, now: NOW },
  );
  if (!running.ok) throw new Error(JSON.stringify(running));
  const ignored = await checkIn(running.sessionId, late.profile.id, true);
  check(
    "Check-in there is Present, or Late when staff say so; on an ordinary session the clock still decides and \"arrived late\" is ignored",
    first.attendanceStatus === "PRESENT" && second.attendanceStatus === "LATE" && ordinary.attendanceStatus === "LATE" && ignored.attendanceStatus === "PRESENT",
    [first, second, ordinary, ignored].map((entry) => entry.attendanceStatus).join(),
  );
  const [method] = await listActivePaymentMethods(prisma, centerId);
  const payment = await prisma.$transaction((tx) => recordPayment(tx, centerId, first.id, method.id, staff.id, { now: NOW }));
  check(
    "A payment is recorded as on any session: the class's price and cut, frozen",
    payment.ok && payment.payment.amount === 10_000 && payment.payment.centerShareSnapshot === 3_000 && payment.payment.teacherShareSnapshot === 7_000,
    JSON.stringify(payment),
  );

  // A row with the same date that was not added late is the rule before AA5.
  const old = await prisma.session.create({
    data: scopedData(centerId, { classGroupId, teacherId: teacher.id, date: dayMarker(back(3)), startTime: "07:00", endTime: "08:00", priceSnapshot: 0 }),
  });
  const closedOld = await closeSessionIfDayOver(prisma, centerId, old.id, NOW);
  const closedEarly = await closeSessionIfDayOver(prisma, centerId, row.id, at(TODAY, 23, 59));
  const closedAfter = await closeSessionIfDayOver(prisma, centerId, row.id, at("2027-03-11", 0, 5));
  const afterClose = await load(row.id);
  const absent = await prisma.sessionAttendee.findFirst({ where: { sessionId: row.id, studentProfileId: missing.profile.id } });
  check(
    "It closes by itself at the end of the day it was added, not of its own date — no-shows of the class marked Absent then",
    closedOld && !closedEarly && closedAfter && afterClose.closeMode === "AUTO" &&
      afterClose.closedAt?.getTime() === at("2027-03-11", 0).getTime() && absent?.attendanceStatus === "ABSENT",
    JSON.stringify({ closedOld, closedEarly, closedAfter, closedAt: afterClose.closedAt }),
  );
  const endable = await extra(back(1), true, "21:00", "22:00");
  if (!endable.ok) throw new Error(JSON.stringify(endable));
  const endedByHand = await closeSession(prisma, centerId, endable.sessionId, { closedBy: staff.id, now: NOW });
  check("Staff can end it at once, at any hour (its start is days behind)", endedByHand.ok);
  const cancelled = await cancelSession(prisma, centerId, oneOffRow.id, { now: NOW });
  const cancelledExtra = await extra(back(2), true, "21:00", "22:00");
  const cancelledClass = cancelledExtra.ok ? await cancelSession(prisma, centerId, cancelledExtra.sessionId, { now: NOW }) : null;
  check(
    "Added by mistake, it can be cancelled, and nobody is sent a notice about a day that is over",
    cancelled.ok && cancelledClass?.ok === true &&
      (await prisma.notification.count({ where: { centerId, kind: "SESSION_CANCELLED" } })) === 0,
  );
}
