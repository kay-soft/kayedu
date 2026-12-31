/**
 * The people of Bright Path the tour looks at: the parent and three children, who
 * is on Follow up and who was called, a guardian's consent, a new number, "Is
 * this you?", who left and who is blocked, the teachers' public pages and the
 * bell of each of them.
 */
import type { Prisma } from "@prisma/client";

import { createAssistantInvite, redeemAssistantCode } from "../../../lib/db/assistants.ts";
import { followUpRows } from "../../../lib/db/follow-up.ts";
import { changeConsentAsStaff } from "../../../lib/db/guardian-consent.ts";
import { createPerson } from "../../../lib/db/identity.ts";
import { dedupeKeys } from "../../../lib/notifications/kinds.ts";
import { notify } from "../../../lib/db/notify.ts";
import { notifyChildrenAbsent, notifyNotebookNotDone } from "../../../lib/db/parent-notices.ts";
import { acceptFamilyCode, issueStudentInvitation } from "../../../lib/db/parents.ts";
import { sellWorkbook } from "../../../lib/db/workbooks.ts";
import { WRITE_TRANSACTION_OPTIONS } from "../../../lib/db/session-lifecycle.ts";
import { issueStaffInvitation } from "../../../lib/db/staff-membership.ts";
import { markContacted } from "../../../lib/db/student-contact.ts";
import { writeStudentRecord } from "../../../lib/db/student-writes.ts";
import { addStudentToOwnPlace } from "../../../lib/db/teacher-students.ts";
import { saveTeacherPublicProfile } from "../../../lib/db/teacher-profiles.ts";
import { mail } from "../domain.ts";
import { bilingualName } from "../names.ts";
import { DAY, HOUR, MINUTE, TZ, at, daysAgo, demoId, must, pastAudit, type Demo, type DemoCentre } from "./context.ts";
import { classOf } from "./events.ts";
import { ensureDemoPerson } from "./people.ts";
import { DEMO_ACCOUNTS, DEMO_SECOND_ASSISTANT, demoPhone, type DemoTeacherKey } from "./plan.ts";

const ofStory = (centre: DemoCentre, key: string) => centre.students.find((student) => student.key === key)!;

// ── Families ────────────────────────────────────────────────────────────────

/** Since when the parents are linked: old enough to have something to read. */
const LINKED_DAYS = 80;

async function link(demo: Demo, parentUserId: string, childUserId: string, parent: { first: string; last: string; phone: string | null }): Promise<void> {
  const { prisma } = demo;
  if (await prisma.familyLink.findFirst({ where: { parentUserId, studentUserId: childUserId }, select: { id: true } })) return;
  const name = bilingualName(parent.first, parent.last);
  const issued = must(
    "invitation",
    await issueStudentInvitation(prisma, {
      studentUserId: childUserId, declaredParentFirstName: name.firstName, declaredParentLastName: name.lastName, declaredParentFirstNameAr: name.firstNameAr, declaredParentLastNameAr: name.lastNameAr, declaredParentPhone: parent.phone,
    }),
  );
  must("family code", await acceptFamilyCode(prisma, { acceptorUserId: parentUserId, code: issued.code, ip: "seed" }));
  const since = daysAgo(demo, LINKED_DAYS);
  await prisma.familyLink.updateMany({ where: { parentUserId, studentUserId: childUserId }, data: { createdAt: since, accessSetAt: since } });
}

async function families(demo: Demo): Promise<void> {
  const { prisma, maadi, heliopolis } = demo;
  const since = daysAgo(demo, LINKED_DAYS);
  const told = { childAbsentSince: since, childHomeworkSince: since, childResultsSince: since, childSessionsSince: since };
  const { parent } = DEMO_ACCOUNTS;
  const hoda = await ensureDemoPerson(demo, parent);
  demo.people[parent.key] = hoda;
  await prisma.user.updateMany({ where: { id: hoda, signupIntent: null }, data: { signupIntent: "PARENT", createdAt: since, ...told } });
  for (const key of ["malak", "ziad", "farida"]) await link(demo, hoda, ofStory(maadi, key).userId, { first: parent.first, last: parent.last, phone: demoPhone("staff", parent.phoneIndex) });

  // student.demo's own mother, so their Family page is not empty.
  const nadia = demoId("user", "parent-of-student");
  const phone = demoPhone("extra", 20);
  await prisma.user.createMany({
    data: [{ id: nadia, ...bilingualName("Nadia", DEMO_ACCOUNTS.student.last), phone, phoneConfirmedAt: since, authId: demoId("account", "parent-of-student"), emailVerifiedAt: since, signupIntent: "PARENT", locale: "en", createdAt: since, ...told }],
    skipDuplicates: true,
  });
  await link(demo, nadia, ofStory(maadi, "student").userId, { first: "Nadia", last: DEMO_ACCOUNTS.student.last, phone });

  // What each child bought at the desk.
  for (const [key, title] of [["malak", "Physics: 400 solved problems"], ["ziad", "Online codes: electricity revision"], ["farida", "IG Mathematics past papers"]] as const) {
    const [book, studentProfileId] = [await prisma.workbook.findFirstOrThrow({ where: { centerId: maadi.id, title }, select: { id: true, price: true } }), ofStory(maadi, key).profileId];
    if ((await prisma.workbookSale.count({ where: { centerId: maadi.id, workbookId: book.id, studentProfileId, voided: false } })) > 0) continue;
    must(
      "a child's purchase",
      await prisma.$transaction(
        (tx) => sellWorkbook(tx, { centerId: maadi.id, workbookId: book.id, quantity: 1, paymentMethodId: maadi.methods.find((method) => method.name === "Cash")!.id, buyer: { kind: "student", studentProfileId }, actorUserId: maadi.receptionistId, mutationId: demoId("child-sale", key), now: at(daysAgo(demo, 7), "16:20") }),
        WRITE_TRANSACTION_OPTIONS,
      ),
    );
  }

  // What the last days would have told Hoda. Results and missed homework are worked out when the bell is read.
  for (const centre of [maadi, heliopolis]) {
    const children = centre.students.filter((student) => ["malak", "ziad", "farida"].includes(student.key)).map((student) => student.profileId);
    const missed = await prisma.sessionAttendee.findMany({
      where: { centerId: centre.id, studentProfileId: { in: children }, attendanceStatus: "ABSENT", session: { date: { gte: daysAgo(demo, 14) }, closedAt: { not: null } } },
      select: { session: { select: { id: true, centerId: true, classGroupId: true, teacherId: true, kind: true, date: true, startTime: true, endTime: true, closedAt: true } } },
    });
    for (const { session } of missed) await prisma.$transaction((tx) => notifyChildrenAbsent(tx, session, TZ, session.closedAt!));
    const marks = await prisma.notebookHomeworkMark.findMany({ where: { centerId: centre.id, studentProfileId: { in: children }, status: "NOT_DONE", markedAt: { gte: daysAgo(demo, 14) } }, select: { homeworkId: true, studentProfileId: true, markedAt: true } });
    for (const mark of marks) await prisma.$transaction((tx) => notifyNotebookNotDone(tx, { centerId: centre.id, homeworkId: mark.homeworkId, studentProfileIds: [mark.studentProfileId] }, mark.markedAt));
  }
}

// ── Follow up (ADD3) ────────────────────────────────────────────────────────

const NOTES = {
  WILL_COME: ["The mother says they come from Saturday.", "Had flu, comes back this week."],
  NO_ANSWER: [null, "Called twice in the evening."],
  STOPPED: ["Moved to another area.", "Studies at home until the exams."],
  OTHER: ["Asked for the morning group. We have none yet.", "Wants to speak with the teacher first."],
} as const;

async function followUp(demo: Demo): Promise<void> {
  const { prisma } = demo;
  for (const centre of [demo.maadi, demo.heliopolis]) {
    if ((await prisma.studentContact.count({ where: { centerId: centre.id } })) > 0) continue;
    // Whoever is on the list now, plus those who were on it weeks ago: a history to read.
    const rows = await followUpRows(prisma, { centerId: centre.id, floor: null, zone: TZ, now: demo.anchor });
    const jana = centre.students.find((student) => student.key === "jana")?.profileId;
    const adam = centre.students.find((student) => student.key === "adam")?.profileId;
    // The tour's own stay on the list; a part of the others was called today or yesterday.
    const called = rows.filter((row) => row.studentProfileId !== jana && row.studentProfileId !== adam).filter((_, index) => index % 3 === 0).slice(0, 8);
    const results = ["WILL_COME", "NO_ANSWER", "STOPPED", "OTHER"] as const;
    const before = [...(adam ? [adam] : []), ...(jana ? [jana] : []), ...rows.slice(0, 6).map((row) => row.studentProfileId)];
    for (const [index, studentProfileId] of [...new Set(before)].entries()) {
      for (const [step, days] of [[0, 26], [1, 17]] as const) {
        const result = results[(index + step) % 4];
        must("contacted", await markContacted(prisma, { centerId: centre.id, studentProfileId, result, note: NOTES[result][index % 2], actorUserId: step ? centre.managerId : centre.receptionistId, now: at(daysAgo(demo, days + (index % 3)), "19:10", index * 6) }));
      }
    }
    for (const [index, row] of called.entries()) {
      const result = results[index % 4];
      must("contacted", await markContacted(prisma, { centerId: centre.id, studentProfileId: row.studentProfileId, result, note: NOTES[result][index % 2], actorUserId: centre.receptionistId, now: new Date(demo.anchor.getTime() - (index * 7 + 1) * 11 * MINUTE) }));
    }
  }
}

// ── Consent, numbers, who left ──────────────────────────────────────────────

async function consent(demo: Demo): Promise<void> {
  const { prisma, maadi: centre } = demo;
  if ((await prisma.studentProfile.count({ where: { centerId: centre.id, guardianConsentNeeded: true } })) > 0) return;
  const young = centre.students.filter((student) => student.cohort === "EG9").slice(0, 12);
  for (const [index, student] of young.entries()) {
    const now = at(daysAgo(demo, 40 - index), "17:20");
    must("consent needed", await changeConsentAsStaff(prisma, { centerId: centre.id, actorUserId: centre.receptionistId, studentProfileId: student.profileId, change: "needed" }, now));
    // Seven signed the paper; five have still to bring it.
    if (index < 7) must("consent received", await changeConsentAsStaff(prisma, { centerId: centre.id, actorUserId: centre.receptionistId, studentProfileId: student.profileId, change: "received" }, new Date(now.getTime() + 2 * DAY)));
  }
}

/** A second receptionist, invited yesterday: the link waits on Settings → Users & Roles. */
async function invited(demo: Demo): Promise<void> {
  const { prisma, maadi } = demo;
  const email = mail("receptionist.next.demo");
  if ((await prisma.invitation.count({ where: { centerId: maadi.id, email } })) > 0) return;
  await prisma.$transaction((tx) => issueStaffInvitation(tx, { centerId: maadi.id, email, role: "RECEPTIONIST", invitedBy: maadi.ownerId, now: new Date(demo.anchor.getTime() - 21 * HOUR) }), WRITE_TRANSACTION_OPTIONS);
}

/** A signed-up student whose number is on a record nobody signed in for yet, and who has a new number at the other branch. */
async function joining(demo: Demo): Promise<void> {
  const { prisma, maadi, heliopolis, catalog } = demo;
  const { studentJoining: def } = DEMO_ACCOUNTS;
  const account = await ensureDemoPerson(demo, def);
  demo.people[def.key] = account;
  const number = demoPhone("staff", def.phoneIndex);
  const name = bilingualName(def.first, def.last);
  const { gradeId, educationSystemId } = catalog.place("EG", "Grade 11", "Physics");
  await prisma.user.updateMany({ where: { id: account, gradeId: null }, data: { gradeId, educationSystemId, signupIntent: "STUDENT" } });
  const now = new Date(demo.anchor.getTime() - 6 * DAY);
  const parent = { parentFirstName: "Hisham", parentLastName: def.last, parentFirstNameAr: bilingualName("Hisham", def.last).firstNameAr, parentLastNameAr: name.lastNameAr, parentPhone: demoPhone("extra", 12) };
  const record = async (centre: DemoCentre, userId: string, phone: string, classKey: string) =>
    prisma.$transaction(async (tx) => {
      const made = await writeStudentRecord(tx, { centerId: centre.id, actorUserId: centre.receptionistId, userId, linked: userId === account, data: { ...name, phone, gradeId, educationSystemId, ...parent, profileCompletedAt: now, createdAt: now } });
      const since = new Date(demo.anchor.getTime() - HOUR);
      await tx.enrollment.create({ data: { centerId: centre.id, studentProfileId: made.id, classGroupId: classOf(centre, classKey).id, status: "ACTIVE", enrolledAt: since, activeSince: since } });
      return made.id;
    }, WRITE_TRANSACTION_OPTIONS);
  // Heliopolis knows them, with the number they had before.
  let own = (await prisma.studentProfile.findFirst({ where: { centerId: heliopolis.id, userId: account }, select: { id: true } }))?.id;
  own ??= await record(heliopolis, account, demoPhone("extra", 11), "h-phys11");
  const sent = await prisma.studentNewNumber.createMany({ data: [{ id: demoId("new-number", own), centerId: heliopolis.id, studentProfileId: own, phone: number, createdAt: new Date(demo.anchor.getTime() - 5 * HOUR) }], skipDuplicates: true });
  if (sent.count > 0) {
    await prisma.$transaction((tx) =>
      notify(tx, [heliopolis.ownerId, heliopolis.managerId].map((userId) => ({ userId, kind: "STUDENT_NEW_NUMBER" as const, centerId: heliopolis.id, payload: { studentProfileId: own! }, dedupeKey: dedupeKeys.studentNewNumber(own!, demo.anchor) }))),
    );
  }
  // Maadi wrote the new number on a record of its own, with no account behind it: the app asks "Is this you?".
  if (!(await prisma.studentProfile.findFirst({ where: { centerId: maadi.id, phone: number }, select: { id: true } }))) {
    const person = await createPerson({ ...name, email: null, phone: null, altPhone: null, locale: "en" }, prisma);
    await record(maadi, person.id, number, "m-math11");
  }
}

async function leftAndBlocked(demo: Demo): Promise<void> {
  const { prisma } = demo;
  for (const centre of [demo.maadi, demo.heliopolis]) {
    // Four of those who stopped coming are not active any more, and left their classes.
    const gone = centre.students.filter((student) => student.habit === "gone").slice(0, centre.def.key === "maadi" ? 4 : 2).map((student) => student.profileId);
    await prisma.enrollment.updateMany({ where: { centerId: centre.id, studentProfileId: { in: gone }, status: "ACTIVE" }, data: { status: "REMOVED" } });
    await prisma.studentProfile.updateMany({ where: { centerId: centre.id, id: { in: gone }, active: true }, data: { active: false } });
  }
  const centre = demo.maadi;
  if ((await prisma.studentBlock.count({ where: { centerId: centre.id } })) > 0) return;
  const weak = centre.students.filter((student) => student.habit === "weak" && student.key !== "ziad");
  const block = async (student: (typeof weak)[number], scope: "CLASS" | "TEACHER", refId: string, reason: string, after: Prisma.InputJsonObject) => {
    const id = demoId("block", scope, student.key);
    const now = at(daysAgo(demo, 9), "20:30");
    await prisma.$transaction(async (tx) => {
      await tx.studentBlock.create({ data: { id, centerId: centre.id, scope, refId, blockedUserId: student.userId, reason, createdAt: now } });
      if (scope === "CLASS") await tx.enrollment.updateMany({ where: { centerId: centre.id, classGroupId: refId, studentProfileId: student.profileId, status: "ACTIVE" }, data: { status: "BLOCKED" } });
      await tx.auditLog.create({ data: pastAudit(now, { centerId: centre.id, actorUserId: centre.managerId, action: "student.block", entityType: "StudentBlock", entityId: id, after: { scope, ...after, studentProfileId: student.profileId } }) });
    });
  };
  const math = classOf(centre, "m-math12").id;
  const inMath = new Set((await prisma.enrollment.findMany({ where: { classGroupId: math, status: "ACTIVE" }, select: { studentProfileId: true } })).map((row) => row.studentProfileId));
  const first = weak.find((student) => inMath.has(student.profileId)) ?? centre.students.find((student) => student.habit === "steady" && inMath.has(student.profileId) && student.key.startsWith("maadi"))!;
  await block(first, "CLASS", math, "Disturbed the lesson three times", { classGroupId: math });
  const second = centre.students.filter((student) => student.cohort === "EG10" && student.key !== first.key)[5];
  await block(second, "TEACHER", centre.teacherIds.mina, "Asked not to be with this teacher", { teacherUserId: centre.teacherIds.mina });
}

// ── Teachers ────────────────────────────────────────────────────────────────

const BIOS: Partial<Record<DemoTeacherKey, string>> = {
  karim: "Physics for Thanaweya Amma, IGCSE and the American system. Eighteen years of teaching, small steps and many solved problems.",
  hanan: "Arabic for Grades 10 and 12: grammar first, then how to write.",
  sameh: "Chemistry with experiments you can see. Weekly tests and a clear plan until the exam.",
  hala: "Mathematics is practice. We solve together, then you solve alone.",
  rania: "English for exams: reading, essays and the words that come back every year.",
  sherine: "IGCSE Mathematics, from the basics to the past papers.",
};

async function teachers(demo: Demo): Promise<void> {
  const { prisma } = demo;
  for (const [key, bio] of Object.entries(BIOS) as [DemoTeacherKey, string][]) {
    const userId = demo.maadi.teacherIds[key] ?? demo.heliopolis.teacherIds[key];
    if (await prisma.teacherPublicProfile.findUnique({ where: { userId }, select: { id: true } })) continue;
    must("public page", await saveTeacherPublicProfile(prisma, userId, { visible: true, bio, photoMembershipId: null }));
  }
  // Two assistants for the busiest one; the second also helps Sameh.
  const { karim, sameh } = demo.maadi.teacherIds;
  for (const [teacherUserId, person, preset, days] of [[karim, DEMO_ACCOUNTS.assistant, "CO_TEACHER", 60], [karim, DEMO_SECOND_ASSISTANT, "GRADER", 35], [sameh, DEMO_SECOND_ASSISTANT, "GRADER", 20]] as const) {
    const assistantUserId = await ensureDemoPerson(demo, person);
    demo.people[person.key] = assistantUserId;
    if (await prisma.teacherAssistant.findFirst({ where: { teacherUserId, assistantUserId, revokedAt: null }, select: { id: true } })) continue;
    // Somebody helps a teacher with an account of their own: the second one's is made up, like the students'.
    await prisma.user.updateMany({ where: { id: assistantUserId, authId: null }, data: { authId: demoId("account", person.key), emailVerifiedAt: daysAgo(demo, days), phoneConfirmedAt: daysAgo(demo, days) } });
    const now = at(daysAgo(demo, days), "18:00");
    const invite = must("assistant code", await createAssistantInvite(prisma, { actorUserId: teacherUserId, preset, now }));
    must("assistant", await redeemAssistantCode(prisma, { userId: assistantUserId, code: invite.code, ip: "seed", now: new Date(now.getTime() + MINUTE) }));
  }
  // And one code nobody used yet.
  if ((await prisma.assistantInvite.count({ where: { teacherUserId: karim, usedAt: null } })) === 0) must("assistant code", await createAssistantInvite(prisma, { actorUserId: karim, preset: "GRADER", now: demo.anchor }));
}

/** A teacher put a student in their own class (BUG5): the branch reads it in its bell. */
async function teacherAdds(demo: Demo): Promise<void> {
  const { prisma, maadi } = demo;
  const row = classOf(maadi, "m-phys-us12");
  const added = await prisma.auditLog.count({ where: { centerId: maadi.id, actorUserId: row.teacherId, action: "enrollment.create" } });
  if (added > 0) return;
  const student = await prisma.studentProfile.findFirstOrThrow({
    where: { centerId: maadi.id, active: true, id: { in: maadi.students.filter((one) => one.cohort === "US12").map((one) => one.profileId) }, enrollments: { none: { classGroupId: row.id } }, user: { reservations: { none: { classGroupId: row.id } } } },
    orderBy: { id: "asc" }, select: { id: true },
  });
  await prisma.$transaction(async (tx) => {
    must("teacher's own add", await addStudentToOwnPlace(tx, { centerId: maadi.id, teacherUserId: row.teacherId }, { place: { kind: "class", id: row.id }, studentProfileId: student.id, now: new Date(demo.anchor.getTime() - 2 * HOUR) }));
  }, WRITE_TRANSACTION_OPTIONS);
}

/** What the desk and the accountant have in their bell: the role they were given. */
async function roleNotices(demo: Demo): Promise<void> {
  const { prisma, maadi, heliopolis } = demo;
  const given = daysAgo(demo, 12);
  const rows = [[maadi.receptionistId, "RECEPTIONIST", maadi.id], [maadi.accountantId!, "ACCOUNTANT", maadi.id], [heliopolis.receptionistId, "RECEPTIONIST", heliopolis.id]] as const;
  await prisma.$transaction((tx) => notify(tx, rows.map(([userId, access, centerId]) => ({ userId, kind: "ACCESS_CHANGED" as const, centerId, payload: { centerId, access }, dedupeKey: dedupeKeys.accessChanged(centerId, access, given) }))));
}

export async function seedStories(demo: Demo): Promise<void> {
  demo.line("\n■ Bright Path — families, follow up, consent, numbers, assistants");
  await families(demo);
  await consent(demo);
  await joining(demo);
  await leftAndBlocked(demo);
  await invited(demo);
  await followUp(demo);
  await teachers(demo);
  await teacherAdds(demo);
  await roleNotices(demo);
  const [links, contacts] = await Promise.all([
    demo.prisma.familyLink.count({ where: { parentUserId: demo.people[DEMO_ACCOUNTS.parent.key] } }),
    demo.prisma.studentContact.count({ where: { centerId: { in: [demo.maadi.id, demo.heliopolis.id] } } }),
  ]);
  demo.line(`  ${links} children of ${DEMO_ACCOUNTS.parent.first} ${DEMO_ACCOUNTS.parent.last}, ${contacts} notes of who was contacted`);
}
