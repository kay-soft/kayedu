import { randomUUID } from "node:crypto";

import type { PrismaClient } from "@prisma/client";

import { createAttendance } from "../../lib/db/attendance.ts";
import { triedContacts } from "../../lib/db/follow-up.ts";
import { ensureDefaultPaymentMethods, listActivePaymentMethods } from "../../lib/db/payment-methods.ts";
import { loadDeskPeople } from "../../lib/db/reception.ts";
import { scopedData } from "../../lib/db/tenant-scope.ts";
import { listedFilters, listedPageHref, withListedParams, type Listed } from "../../lib/listed-filters.ts";
import { dateKey } from "../../lib/scheduling.ts";
import type { StudentLeavingAnswer } from "../../lib/validation/student-leaving.ts";
import { schoolAt } from "./bug5-cases.ts";
import { withFamilyWorld, type Check, type FamilyWorld } from "./go3b-world.ts";
import { pageOutputs, type PageRequest } from "./page-output.ts";
import { form, realActions, signIn } from "./real-actions.ts";
import { sameJson } from "./same-json.ts";

/**
 * **UP2 — the desk, leaving, deleting, the Contact window and Discover.** Which
 * gate runs what: `check:reception` `deskPeopleCases`; `check:people`
 * `leavingCases` and `deletingCases`; `check:follow-up` `outOfClassesCases`;
 * `check:filters` `listedFilterCases` (no database); `check:student-portal`
 * `listedPageCases`. The free-time window's cases are in `check:schedule`.
 */
type Answer = { status?: string; error?: string; alreadyCheckedIn?: boolean; classes?: { enrollmentId: string; name: string }[]; removed?: number; ended?: number };
type Action = (state: object, data: FormData) => Promise<Answer>;
type Students = { setStudentActiveAction: Action; deleteStudentAction: Action; previewStudentLeavingAction: (input: unknown) => Promise<StudentLeavingAnswer> };
type Bulk = { runStudentBulkAction: Action };
type Desk = { checkInAction: Action };
type Contact = { markContactedAction: Action; removeFromClassesAction: Action };

const C = "app/[locale]/(center)";
const TZ = "Africa/Cairo";
const DAY = 86_400_000;
const ALL_DAY = { startTime: "00:00", endTime: "23:59" };
const json = (value: unknown) => JSON.stringify(value);
const said = (answer: Answer) => answer.status ?? answer.error ?? "?";
/** A page that sends the person elsewhere when it is done says so with the gate's own redirect. */
const orRedirect = (done: Promise<Answer>) => done.then(said, (error: Error) => (error.message === "gate: the action redirected" ? "redirected" : error.message));
const inDays = (offset: number) => new Date(`${dateKey(new Date(Date.now() + offset * DAY))}T00:00:00.000Z`);

const deskActions = () => realActions<Desk>(`${C}/reception/actions.ts`);
const studentActions = () => realActions<Students>(`${C}/students/actions.ts`);

/** A branch, and what these cases do in it again and again. */
async function school(prisma: PrismaClient, w: FamilyWorld, tag: string) {
  const s = await schoolAt(prisma, w, tag);
  await ensureDefaultPaymentMethods(prisma, s.at.id);
  const [method] = await listActivePaymentMethods(prisma, s.at.id);
  const as = (user: { id: string }) => signIn(user.id, s.at.id);
  const places = (record: { id: string }) => prisma.enrollment.count({ where: { studentProfileId: record.id, status: "ACTIVE" } });
  const book = (session: { id: string }, userId: string, status: "CONFIRMED" | "PENDING" = "CONFIRMED") =>
    prisma.sessionBooking.create({ data: scopedData(s.at.id, { sessionId: session.id, studentId: userId, status }) });
  const checkIn = async (record: { id: string }, session: { id: string }, more: Record<string, string> = {}) =>
    (await deskActions()).checkInAction({}, form({ locale: "en", sessionId: session.id, studentProfileId: record.id, joinAs: "session", ...more }));
  const setActive = async (record: { id: string }, active: boolean) =>
    said(await (await studentActions()).setStudentActiveAction({}, form({ locale: "en", studentProfileId: record.id, active: String(active) })));
  const plan = async (record: { id: string }) => (await studentActions()).previewStudentLeavingAction({ locale: "en", studentProfileId: record.id });
  const remove = async (record: { id: string }) => orRedirect((await studentActions()).deleteStudentAction({}, form({ locale: "en", studentProfileId: record.id })));
  const here = (record: { id: string }) => prisma.studentProfile.findFirst({ where: { id: record.id }, select: { active: true } });
  return { ...s, method: method!, as, places, book, checkIn, setActive, plan, remove, here };
}

// ── check:reception ─────────────────────────────────────────────────────────

export async function deskPeopleCases(prisma: PrismaClient, check: Check): Promise<void> {
  console.log("\nUP2: the class list at the desk\n");
  await withFamilyWorld(prisma, "deskpeople", async (w) => {
    const s = await school(prisma, w, "deskpeople");
    const far = await school(prisma, w, "deskfar");
    const today = await s.session(s.mine.id, s.teacher.id, 0, ALL_DAY);
    const [adam, basma, carol, late, gone, booked, asked, visitor] = [
      await s.student("Adam"), await s.student("Basma"), await s.student("Carol"), await s.student("Joinslater"),
      await s.student("Inactive"), await s.student("Booked"), await s.student("Asked"), await s.student("Visitor"),
    ];
    for (const record of [adam, basma, carol, gone]) await s.enrol(record, s.mine.id);
    await s.enrol(late, s.mine.id, inDays(3));
    await prisma.studentProfile.update({ where: { id: gone.id }, data: { active: false } });
    await s.book(today, booked.userId);
    await s.book(today, asked.userId, "PENDING");
    const strange = await far.student("Strange");
    await far.enrol(strange, far.mine.id);
    await s.book(today, strange.userId);

    const list = async () => {
      const session = await prisma.session.findUniqueOrThrow({ where: { id: today.id } });
      return loadDeskPeople(prisma, { centerId: s.at.id, session, timeZone: TZ, locale: "en" });
    };
    const rows = (found: Awaited<ReturnType<typeof list>>) => found.people.map((person) => `${person.name.split(" ")[0]} ${person.as}${person.arrived ? ` ${person.arrived}` : ""}`);
    const before = await list();
    check(
      "who the session is for: its class and who booked; not who joins later, an inactive student, an unanswered request, or another branch's student",
      sameJson(rows(before), ["Adam enrolled", "Basma enrolled", "Booked booked", "Carol enrolled"]) && before.arrived === 0, json(rows(before)),
    );

    // Two people at the desk press the same row at the same moment, both with the payment.
    s.as(s.owner);
    const paid = { paymentMethodId: s.method.id };
    const twice = await Promise.all([s.checkIn(adam, today, paid), s.checkIn(adam, today, paid)]);
    const [seats, payments] = [await prisma.sessionAttendee.count({ where: { studentProfileId: adam.id } }), await prisma.payment.count({ where: { studentProfileId: adam.id } })];
    check("two people press the same row at once: one check-in and one payment, and the other is told", seats === 1 && payments === 1 && twice.every((answer) => said(answer) === "saved") && twice.filter((answer) => answer.alreadyCheckedIn).length === 1, json([twice, seats, payments]));

    for (const record of [carol, visitor]) await s.checkIn(record, today);
    // The session began at midnight, so the desk's own answer is Late: two of them came on time.
    await prisma.sessionAttendee.updateMany({ where: { studentProfileId: { in: [adam.id, visitor.id] } }, data: { attendanceStatus: "PRESENT" } });
    await createAttendance(prisma, { centerId: s.at.id, sessionId: today.id, studentProfileId: basma.id, enrollmentId: null, isDropIn: false, recordedBy: s.owner.id }, { historicalBackfill: true, status: "ABSENT" });
    const after = await list();
    check(
      "whoever came is at the end with Present or Late, a visitor too; marked absent is still waiting",
      sameJson(rows(after), ["Basma enrolled", "Booked booked", "Adam enrolled PRESENT", "Carol enrolled LATE", "Visitor dropIn PRESENT"]) && after.arrived === 3, json(rows(after)),
    );
    check("the list carries names and codes, and no phone, price or account", sameJson([...new Set(after.people.flatMap((person) => Object.keys(person)))].sort(), ["altName", "arrived", "as", "code", "name", "notLetIn", "privateOf", "studentProfileId"]));

    // A class of 100: the same few questions as a class of 2.
    const [small, big] = [await s.klass(s.teacher.id), await s.klass(s.teacher.id)];
    const fill = async (classGroupId: string, count: number) => {
      const people = Array.from({ length: count }, (_, index) => ({ id: randomUUID(), userId: randomUUID(), code: String(30_000_000 + index + count * 1_000) }));
      await prisma.user.createMany({ data: people.map((row) => ({ id: row.userId, firstName: "Crowd", lastName: row.code, email: `${w.run}-${row.code}@kayedu.test` })) });
      await prisma.studentProfile.createMany({ data: people.map((row) => scopedData(s.at.id, { id: row.id, userId: row.userId, studentCode: row.code, firstName: "Crowd", lastName: row.code })) });
      await prisma.enrollment.createMany({ data: people.map((row) => scopedData(s.at.id, { classGroupId, studentProfileId: row.id, status: "ACTIVE" as const, enrolledAt: inDays(-5), activeSince: inDays(-5) })) });
      return s.session(classGroupId, s.teacher.id, 0, ALL_DAY);
    };
    const [two, hundred] = [await fill(small.id, 2), await fill(big.id, 100)];
    const open = (session: { id: string }): PageRequest => ({ file: `${C}/reception/page.tsx`, userId: s.owner.id, search: { session: session.id } });
    // The first answer is thrown away: it also loads the page's code.
    const [, few, many] = pageOutputs([open(two), open(two), open(hundred)]);
    const on = new Set(many!.output.match(/"name":"Crowd \d+"/g) ?? []).size;
    check(`a class of 100 is on the page whole, and asks the database what a class of 2 asks (${few!.queries} and ${many!.queries} questions)`, few!.stopped.length + many!.stopped.length === 0 && on === 100 && few!.queries === many!.queries, json([few!.stopped, many!.stopped, on, few!.queries, many!.queries]));
  });
}

// ── check:people ────────────────────────────────────────────────────────────

export async function leavingCases(prisma: PrismaClient, check: Check): Promise<void> {
  console.log("\nUP2: a deactivated student is out of everything at this branch\n");
  const bulk = await realActions<Bulk>(`${C}/students/bulk-actions.ts`);
  await withFamilyWorld(prisma, "leaving", async (w) => {
    const s = await school(prisma, w, "leave");
    const far = await school(prisma, w, "stay");
    const finished = await s.klass(s.colleague.id, { startDate: inDays(-90), endDate: inDays(-2) });
    const [past, next, later, off] = [await s.session(s.mine.id, s.teacher.id, -3), await s.session(s.theirs.id, s.colleague.id, 4), await s.session(s.theirs.id, s.colleague.id, 6), await s.session(s.theirs.id, s.colleague.id, 5, { status: "CANCELLED" })];
    const there = await far.session(far.theirs.id, far.colleague.id, 4);
    /** One of everything, here and at the other branch. */
    const busy = async (first: string) => {
      const record = await s.student(first);
      for (const classGroupId of [s.mine.id, s.theirs.id, finished.id]) await s.enrol(record, classGroupId);
      await createAttendance(prisma, { centerId: s.at.id, sessionId: past.id, studentProfileId: record.id, enrollmentId: null, isDropIn: false, recordedBy: s.owner.id }, { historicalBackfill: true, status: "PRESENT" });
      await s.book(next, record.userId);
      await s.book(later, record.userId, "PENDING");
      await s.book(off, record.userId);
      await prisma.reservation.create({ data: scopedData(s.at.id, { classGroupId: (await s.klass(s.colleague.id)).id, studentId: record.userId }) });
      const twin = await w.studentAt(far.at, { userId: record.userId, first });
      await far.enrol(twin, far.mine.id);
      await far.book(there, record.userId);
      return { record, twin };
    };
    const state = async ({ record, twin }: Awaited<ReturnType<typeof busy>>) => ({
      active: (await s.here(record))?.active,
      places: await s.places(record),
      bookings: (await prisma.sessionBooking.findMany({ where: { centerId: s.at.id, studentId: record.userId }, orderBy: { session: { date: "asc" } }, select: { status: true, cancelReason: true } })).map((row) => `${row.status} ${row.cancelReason ?? "-"}`),
      request: (await prisma.reservation.findFirstOrThrow({ where: { centerId: s.at.id, studentId: record.userId }, select: { status: true, rejectedAt: true } })),
      attendance: await prisma.sessionAttendee.count({ where: { studentProfileId: record.id } }),
      there: [(await far.here(twin))?.active, await far.places(twin), await prisma.sessionBooking.count({ where: { centerId: far.at.id, studentId: record.userId, status: "CONFIRMED" } })],
    });
    const notices = (userId: string) => prisma.notification.findMany({ where: { userId, kind: "STUDENTS_LEFT_BRANCH" }, select: { payload: true } });
    const AFTER = {
      active: false, places: 0, bookings: ["CANCELLED STAFF", "CONFIRMED -", "REJECTED -"], request: { status: "REJECTED", rejectedAt: null }, attendance: 1, there: [true, 1, 1],
    };

    const sara = await busy("Sara");
    s.as(s.owner);
    const asked = await s.plan(sara.record);
    check(
      "the confirmation says it before: two classes by name (not the finished one), one session, two requests, and what stays",
      asked.plan?.classes.length === 2 && asked.plan.sessions.length === 1 && asked.plan.requests === 2 && asked.plan.active && asked.plan.history.attendance === 1 && asked.plan.history.bookings === 3, json(asked),
    );
    check("…and asking changes nothing", (await s.places(sara.record)) === 3 && (await s.here(sara.record))?.active === true);
    check("one student, by the row's own action", (await s.setActive(sara.record, false)) === "saved");
    const one = await state(sara);
    check("out of every class, the booking cancelled, both requests declined with no wait; attendance stays; the other branch is as it was", sameJson(one, AFTER), json(one));
    const log = await prisma.auditLog.findMany({ where: { centerId: s.at.id, action: "student.deactivate" }, select: { entityId: true, after: true } });
    const after = log[0]?.after as { classGroupIds?: string[]; bookingsCancelled?: number; requestsDeclined?: number } | null;
    check("one row in the log, ids and numbers only", log.length === 1 && log[0]!.entityId === sara.record.id && after?.classGroupIds?.length === 3 && after.bookingsCancelled === 1 && after.requestsDeclined === 2 && Object.keys(after).length === 3, json(log));
    const [told, toldToo, farTold] = [await notices(s.teacher.id), await notices(s.colleague.id), await notices(far.teacher.id)];
    check("each of her teachers here gets one notice, with her id and no name; the other branch's teacher none", told.length === 1 && toldToo.length === 1 && farTold.length === 0 && json(told[0]!.payload).includes(sara.record.id) && !json(told).includes("Sara"), json([told, toldToo, farTold]));
    check("pressed again: nothing more", (await s.setActive(sara.record, false)) === "saved" && (await prisma.auditLog.count({ where: { centerId: s.at.id, action: "student.deactivate" } })) === 1 && (await notices(s.teacher.id)).length === 1);
    check("active again: in no class, and nothing is booked again", (await s.setActive(sara.record, true)) === "saved" && sameJson(await state(sara), { ...AFTER, active: true }));

    const crowd = [await busy("Hana"), await busy("Omar"), await busy("Ziad")];
    const many = await bulk.runStudentBulkAction({}, form({ locale: "en", act: "deactivate", ids: crowd.map(({ record }) => record.id).join(","), teacherUserId: s.teacher.id, classGroupId: "" }));
    const states = await Promise.all(crowd.map(state));
    check("many at once: the same for each of them, word for word", said(many) === "done" && states.every((row) => sameJson(row, AFTER)), json([many, states]));
    check("…and each teacher still hears once, not three times", (await notices(s.teacher.id)).length === 2 && (await notices(s.colleague.id)).length === 2, json(await notices(s.teacher.id)));

    const own = await s.student("Ownerteaches");
    await s.enrol(own, (await s.klass(s.owner.id)).id);
    await s.setActive(own, false);
    check("whoever does it is not told about it", (await notices(s.owner.id)).length === 0 && (await s.places(own)) === 0);

    // The desk and the office at the same moment.
    const today = await s.session(s.mine.id, s.teacher.id, 0, ALL_DAY);
    const outcomes: string[] = [];
    let wrong = 0;
    for (let round = 0; round < 4; round += 1) {
      const nour = await s.student(`Nour${round}`);
      await s.enrol(nour, s.mine.id);
      const [came, left] = await Promise.all(round % 2 ? [s.checkIn(nour, today), s.setActive(nour, false)] : [s.setActive(nour, false), s.checkIn(nour, today)].reverse() as [ReturnType<typeof s.checkIn>, Promise<string>]);
      const rows = await prisma.sessionAttendee.count({ where: { studentProfileId: nour.id } });
      const ok = left === "saved" && (await s.here(nour))?.active === false && (await s.places(nour)) === 0 && (said(came) === "saved" ? rows === 1 : said(came) === "studentInactive" && rows === 0);
      outcomes.push(said(came));
      if (!ok) wrong += 1;
    }
    check("deactivated while the desk checks them in: checked in first and kept, or refused in words; never half of each", wrong === 0, json(outcomes));
    const nada = await s.student("Nada");
    await s.enrol(nada, s.mine.id);
    await s.setActive(nada, false);
    check("afterwards the desk is told why", said(await s.checkIn(nada, today)) === "studentInactive" && (await prisma.sessionAttendee.count({ where: { studentProfileId: nada.id } })) === 0);

    const victim = await busy("Victim");
    far.as(far.owner);
    const foreign = [said(await s.checkIn(victim.record, today)), await s.setActive(victim.record, false), (await s.plan(victim.record)).error ?? "plan"];
    check("another branch's owner neither sees nor does any of it", foreign.every((answer) => answer !== "saved" && answer !== "plan") && (await s.places(victim.record)) === 3, json(foreign));
    s.as(s.teacher);
    check("nor does a teacher", (await s.setActive(victim.record, false)) === "forbidden" && (await s.plan(victim.record)).error === "forbidden" && (await s.places(victim.record)) === 3);
  });
}

export async function deletingCases(prisma: PrismaClient, check: Check): Promise<void> {
  console.log("\nUP2: deleting says what will really happen\n");
  await withFamilyWorld(prisma, "deleting", async (w) => {
    const s = await school(prisma, w, "delete");
    const today = await s.session(s.mine.id, s.teacher.id, 0, ALL_DAY);
    s.as(s.owner);
    const lina = await s.student("Lina");
    await s.enrol(lina, s.mine.id);
    const clean = (await s.plan(lina)).plan?.history;
    check("nothing recorded: it can be deleted, and the page says so", sameJson(clean, { attendance: 0, payments: 0, workbooks: 0, bookings: 0, work: false, other: false }), json(clean));
    // The desk takes her payment after the page was drawn and before Delete is pressed.
    await s.checkIn(lina, today, { paymentMethodId: s.method.id });
    const pressed = await s.remove(lina);
    check("a payment arrives in between: Delete is refused and changes nothing", pressed === "studentInUse" && (await s.here(lina))?.active === true && (await s.places(lina)) === 1 && (await prisma.payment.count({ where: { studentProfileId: lina.id } })) === 1, pressed);
    const now = (await s.plan(lina)).plan?.history;
    check("…and the page now says what is kept", now?.attendance === 1 && now.payments === 1, json(now));

    const results: string[] = [];
    let wrong = 0;
    for (let round = 0; round < 4; round += 1) {
      const sami = await s.student(`Sami${round}`);
      await s.enrol(sami, s.mine.id);
      const [came, gone] = await Promise.all([s.checkIn(sami, today, { paymentMethodId: s.method.id }).then(said, (error: Error) => error.message.slice(0, 60)), s.remove(sami)]);
      const [record, payments] = [await s.here(sami), await prisma.payment.count({ where: { studentProfileId: sami.id } })];
      results.push(`${came}/${gone}`);
      if (gone === "redirected" ? record !== null || payments !== 0 || came === "saved" : record === null || payments !== 1 || came !== "saved") wrong += 1;
    }
    check("at the same moment: the payment is kept with its student, or the student is gone and no payment was taken", wrong === 0, json(results));
  });
}

// ── check:follow-up ─────────────────────────────────────────────────────────

export async function outOfClassesCases(prisma: PrismaClient, check: Check): Promise<void> {
  console.log("\nUP2: after the call, out of some classes\n");
  const { markContactedAction, removeFromClassesAction } = await realActions<Contact>(`${C}/contact-actions.ts`);
  await withFamilyWorld(prisma, "outof", async (w) => {
    const s = await school(prisma, w, "outof");
    await prisma.permissionGrant.createMany({
      data: (["student.manage", "student.followUp", "class.manage"] as const).map((action) => scopedData(s.at.id, { role: "MANAGER" as const, action, allowed: true })), skipDuplicates: true,
    });
    const third = await s.klass(s.teacher.id);
    const mona = await s.student("Mona");
    for (const classGroupId of [s.mine.id, s.theirs.id, third.id]) await s.enrol(mona, classGroupId);
    const other = await s.student("Other");
    const otherSeat = await s.enrol(other, s.mine.id);
    const mark = (result: string, note = "") => markContactedAction({}, form({ locale: "en", studentProfileId: mona.id, result, note }));
    const takeOut = (ids: string[]) => {
      const data = form({ locale: "en", studentProfileId: mona.id });
      for (const id of ids) data.append("enrollmentId", id);
      return removeFromClassesAction({}, data);
    };

    s.as(s.manager);
    const answers = [await mark("STOPPED"), await mark("NO_ANSWER"), await mark("OTHER", "on holiday"), await mark("WILL_COME")];
    check("Will not come, No answer and Other offer her three classes; Will come offers nothing", sameJson(answers.map((answer) => answer.classes?.length ?? 0), [3, 3, 3, 0]) && answers.every((answer) => answer.status === "contacted"), json(answers));
    check("…and none of them took her out of anything", (await s.places(mona)) === 3);

    // She is taken out of two, and one of them has ended in the meantime.
    const [first, second] = answers[0]!.classes!;
    const ending = await prisma.enrollment.findUniqueOrThrow({ where: { id: second!.enrollmentId } });
    await prisma.classGroup.update({ where: { id: ending.classGroupId }, data: { endDate: inDays(-1) } });
    const done = await takeOut([first!.enrollmentId, second!.enrollmentId, otherSeat.id]);
    const status = async (id: string) => (await prisma.enrollment.findUniqueOrThrow({ where: { id } })).status;
    check("one of the two has just ended: out of the other, the ended one is left as it was, and it says so", done.status === "removed" && done.removed === 1 && (done.ended ?? 0) >= 1 && (await status(first!.enrollmentId)) === "REMOVED" && (await status(second!.enrollmentId)) === "ACTIVE", json(done));
    check("…and another student's place in the same form is never touched", (await status(otherSeat.id)) === "ACTIVE");
    check("the class she was not asked about stays", (await prisma.enrollment.count({ where: { studentProfileId: mona.id, status: "ACTIVE" } })) === 2);
    check("nothing ticked is refused", (await takeOut([])).error === "notFound");

    await prisma.permissionGrant.update({ where: { centerId_role_action: { centerId: s.at.id, role: "MANAGER", action: "class.manage" } }, data: { allowed: false } });
    const without = await mark("STOPPED", "again");
    const left = await prisma.enrollment.findMany({ where: { studentProfileId: mona.id, status: "ACTIVE" } });
    check("without the right to manage classes: the contact is written, no class is shown, and the action refuses", without.status === "contacted" && without.classes === undefined && (await takeOut(left.map((row) => row.id))).error === "forbidden" && (await s.places(mona)) === left.length, json(without));

    console.log("\nUP2: what was tried before\n");
    const at = (days: number) => new Date(Date.now() - days * DAY);
    const call = (record: { id: string }, result: "NO_ANSWER" | "WILL_COME" | "OTHER", days: number, note: string | null = null) =>
      prisma.studentContact.create({ data: { centerId: s.at.id, studentProfileId: record.id, result, note, contactedBy: s.manager.id, contactedAt: at(days) } });
    await call(other, "WILL_COME", 9);
    for (const days of [7, 5, 3]) await call(other, "NO_ANSWER", days, `call ${days}`);
    const fresh = await s.student("Never");
    const tried = await triedContacts(prisma, s.at.id, [other.id, fresh.id]);
    const row = tried.get(other.id);
    check("the newest three, newest first, and how many times in a row", row?.inARow === 3 && sameJson(row.contacts.map((contact) => contact.note), ["call 3", "call 5", "call 7"]) && !tried.has(fresh.id), json([...tried]));
    await call(other, "OTHER", 1);
    check("another answer starts the count again", (await triedContacts(prisma, s.at.id, [other.id])).get(other.id)?.inARow === 1);
    const far = await school(prisma, w, "outfar");
    check("another branch reads none of it", (await triedContacts(prisma, far.at.id, [other.id])).size === 0);
  });
}

// ── check:filters ───────────────────────────────────────────────────────────

export function listedFilterCases(check: Check): void {
  console.log("\nUP2: search and filters inside a branch and on a teacher's page\n");
  const study = (id: string, nameEn: string, nameAr: string) => ({ id, nameEn, nameAr, centerSelections: [] }) as unknown as NonNullable<Listed["subject"]>;
  const [maths, physics] = [study("maths", "Mathematics", "رياضيات"), study("physics", "Physics", "فيزياء")];
  const [g1, g2] = [study("g1", "Grade 1", "الصف الأول"), study("g2", "Grade 2", "الصف الثاني")];
  const ig = study("ig", "IGCSE", "آي جي");
  const item = (name: string, more: Partial<Listed>): Listed & { name: string } => ({ name, branchId: "nasr", branchName: "Nasr City", teacherUserId: "mona", teacherName: "Mona Adel", subject: maths, grade: g1, educationSystem: ig, ...more });
  const items = [
    item("a", {}), item("b", { subject: physics, grade: g2 }), item("c", { teacherUserId: "omar", teacherName: "Omar Said", grade: g2 }),
    item("d", { branchId: "giza", branchName: "Giza", subject: physics }), item("e", { subject: null, grade: null, educationSystem: null, title: "Final revision" }),
  ];
  const run = (raw: Record<string, string | undefined>, more: Partial<Parameters<typeof listedFilters>[2]> = {}) => {
    const { view, matches } = listedFilters(raw, items, { locale: "en", params: ["branch", "teacher", "system", "grade", "subject"], ...more });
    return { view, shown: items.filter(matches).map((row) => row.name).join("") };
  };
  check("nothing in the address: everything", run({}).shown === "abcde" && run({}).view.activeCount === 0);
  check("each filter alone, and together", run({ teacher: "omar" }).shown === "c" && run({ grade: "g2" }).shown === "bc" && run({ grade: "g2", subject: "physics" }).shown === "b" && run({ branch: "giza" }).shown === "d");
  check("a value nothing here has is as if it was not there: an unlisted branch is neither offered nor shown", run({ branch: "hidden" }).shown === "abcde" && run({ branch: "hidden" }).view.fields[0]!.options.map((row) => row.value).join() === "giza,nasr" && run({ branch: "hidden" }).view.activeCount === 0);
  check("each select offers what is left under the others, so no choice leads to nothing", run({ grade: "g2" }).view.fields.find((field) => field.param === "branch")!.options.map((row) => row.value).join() === "nasr");
  check("the search: the start of a word, in either language, in the subject, the teacher or a title", run({ q: "phys" }).shown === "bd" && run({ q: "فيز" }).shown === "bd" && run({ q: "omar" }).shown === "c" && run({ q: "revision" }).shown === "e" && run({ q: "hys" }).shown === "");
  check("…two words must both be there, and a filter still counts", run({ q: "physics mona" }).shown === "bd" && run({ q: "physics", grade: "g2" }).shown === "b");
  check("…and a teacher's name in the other language", run({ q: "منى" }, { alsoNamed: new Map([["mona", "منى عادل"]]) }).shown === "abde" && run({ q: "منى" }).shown === "");
  const own = { gradeId: "g2", educationSystemId: null };
  check("Discover starts on the student's own grade where the branch has it, and All is kept in the address", run({}, { own }).shown === "bc" && run({ grade: "all" }, { own }).shown === "abcde" && sameJson(run({}, { own }).view.cleared, [["grade", "all"]]), json(run({}, { own }).view.cleared));
  check("…and where it has none of it, on everything", run({}, { own: { gradeId: "g9", educationSystemId: null } }).shown === "abcde");
  check("a page's address keeps the filters and the search", listedPageHref("/b", { grade: "g2", q: "a b", junk: "1" }, ["grade"], 2) === "/b?grade=g2&q=a+b&page=2" && listedPageHref("/b", {}, ["grade"], 1) === "/b" && withListedParams("/b", []) === "/b");
}

// ── check:student-portal ────────────────────────────────────────────────────

export async function listedPageCases(prisma: PrismaClient, check: Check): Promise<void> {
  console.log("\nUP2: Discover and Explore, filtered\n");
  await withFamilyWorld(prisma, "listedpages", async (w) => {
    const [open, hidden] = [await school(prisma, w, "openbranch"), await school(prisma, w, "hiddenbranch")];
    for (const [s, publicListing] of [[open, true], [hidden, false]] as const) await prisma.centerSettings.update({ where: { centerId: s.at.id }, data: { publicListing } });
    // One teacher at both: their page may show the first branch only.
    const teacher = open.teacher;
    await prisma.membership.create({ data: scopedData(hidden.at.id, { userId: teacher.id, role: "TEACHER" as const, joinedAt: new Date(), firstName: "Secretlocal", lastName: "Name" }) });
    await prisma.membership.updateMany({ where: { centerId: open.at.id, userId: teacher.id }, data: { firstName: "Mona", lastName: "Openteacher", firstNameAr: "منى", lastNameAr: "المعلمة" } });
    await prisma.membership.updateMany({ where: { centerId: open.at.id, userId: open.colleague.id }, data: { firstName: "Karim", lastName: "Colleague" } });
    const secret = await hidden.klass(teacher.id);
    const student = await w.person("looker", { intent: "STUDENT" });
    const slugs = await Promise.all([open, hidden].map(async (s) => (await prisma.center.findUniqueOrThrow({ where: { id: s.at.id } })).slug));

    const DISCOVER = "app/[locale]/(student)/student/discover";
    const EXPLORE = "app/[locale]/(public)/explore";
    const page = (key: string, file: string, params: Record<string, string>, search: Record<string, string> = {}, locale: "en" | "ar" = "en") => ({ key, file, userId: student.id, params, search, locale });
    const teacherOn = (key: string, root: string, search: Record<string, string>) => page(key, `${root}/teachers/[teacherUserId]/page.tsx`, { teacherUserId: teacher.id }, search);
    const requests = [
      teacherOn("teacher", DISCOVER, {}), teacherOn("teacher hidden", DISCOVER, { branch: hidden.at.id }), teacherOn("teacher", EXPLORE, {}), teacherOn("teacher hidden", EXPLORE, { branch: slugs[1]! }),
      page("branch", `${DISCOVER}/[centerId]/page.tsx`, { centerId: open.at.id }), page("branch teacher", `${DISCOVER}/[centerId]/page.tsx`, { centerId: open.at.id }, { teacher: open.colleague.id }),
      page("branch", `${EXPLORE}/[slug]/page.tsx`, { slug: slugs[0]! }), page("branch teacher", `${EXPLORE}/[slug]/page.tsx`, { slug: slugs[0]! }, { teacher: open.colleague.id }),
      page("branch search", `${EXPLORE}/[slug]/page.tsx`, { slug: slugs[0]! }, { q: "منى" }),
      page("closed", `${DISCOVER}/[centerId]/page.tsx`, { centerId: hidden.at.id }, { teacher: teacher.id }), page("closed", `${EXPLORE}/[slug]/page.tsx`, { slug: slugs[1]! }, { teacher: teacher.id }),
    ];
    const got = pageOutputs(requests.map(({ file, userId, params, search, locale }): PageRequest => ({ file, userId, params, search, locale }))).map((row, index) => ({ ...row, key: requests[index]!.key }));
    const of = (key: string) => got.filter((row) => row.key === key);
    const stops = json(got.map((row) => [row.key, row.stopped]));
    const leaks = (output: string) => [hidden.at.id, slugs[1]!, hidden.at.name, secret.id, "Secretlocal"].filter((value) => output.includes(value));
    // What the address itself carried is the reader's own.
    const teacherPages = [...of("teacher"), ...of("teacher hidden")];
    check("a teacher's page shows the listed branch only, whatever branch the address asks for", teacherPages.length === 4 && teacherPages.every((row) => row.stopped.length === 0 && row.output.includes(open.mine.id) && leaks(row.output).length === 0), `${stops} ${json(teacherPages.map((row) => leaks(row.output)))}`);
    check("inside a branch: its classes, and with a teacher in the filter only theirs", of("branch").every((row) => row.stopped.length === 0 && row.output.includes(open.mine.id) && row.output.includes(open.theirs.id)) && of("branch teacher").every((row) => row.stopped.length === 0 && !row.output.includes(`/classes/${open.mine.id}`) && row.output.includes(open.theirs.id)), stops);
    check("…and a name typed in the other language finds the teacher", of("branch search").every((row) => row.output.includes(open.mine.id) && !row.output.includes(open.theirs.id)), stops);
    check("an unlisted branch has no page, with a filter or without", of("closed").length === 2 && of("closed").every((row) => row.stopped.includes("notFound")), stops);
  });
}
