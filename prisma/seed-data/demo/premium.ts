/**
 * Bright Path's teachers with premium, and the private students three of them
 * bring (ADD6, ADD7). It runs **before** the history, which reads the classes'
 * enrolments: a private student has three months behind them like anybody else.
 */
import { PLAN_PACKAGES, premiumPackagePrice } from "../../../lib/plans.ts";
import { recordPremiumPayment } from "../../../lib/db/billing.ts";
import { createPerson } from "../../../lib/db/identity.ts";
import { giveBranchContact } from "../../../lib/db/private-ends.ts";
import { createClassJoinLink } from "../../../lib/db/private-join-links.ts";
import { askToBringStudents, setBringRight } from "../../../lib/db/private-right.ts";
import { bringManyStudents, type StudentToBring } from "../../../lib/db/private-students.ts";
import { moveStudentRecord, removeEmptiedPerson } from "../../../lib/db/record-move.ts";
import { enrolStudent } from "../../../lib/db/staff-add.ts";
import { WRITE_TRANSACTION_OPTIONS } from "../../../lib/db/session-lifecycle.ts";
import { dateKey } from "../../../lib/scheduling.ts";
import { hashString, makeRng } from "../helpers.ts";
import { bilingualName, generatePerson, parentFirstName } from "../names.ts";
import { DAY, HOUR, daysAgo, must, type Demo } from "./context.ts";
import { DEMO_ACCOUNTS, DEMO_TEACHERS, demoPhone, type DemoTeacherKey } from "./plan.ts";

/** The day the private students came. */
const BROUGHT_DAYS = 76;

/** What each teacher paid KayEdu, oldest first. */
export const DEMO_PREMIUM: { teacher: DemoTeacherKey; months: number; daysAgo: number; method: "INSTAPAY" | "MOBILE_WALLET" | "CASH" | "BANK_TRANSFER"; reference: string | null }[] = [
  { teacher: "karim", months: 12, daysAgo: 100, method: "BANK_TRANSFER", reference: "BT-20814" },
  { teacher: "sameh", months: 6, daysAgo: 85, method: "INSTAPAY", reference: "IP-55120" },
  // Two single months, and no third: her premium is over.
  { teacher: "noha", months: 1, daysAgo: 78, method: "MOBILE_WALLET", reference: null },
  { teacher: "noha", months: 1, daysAgo: 50, method: "MOBILE_WALLET", reference: "VC-7731" },
  // The one at Heliopolis, for an exam there.
  { teacher: "mervat", months: 6, daysAgo: 45, method: "CASH", reference: null },
  // Ends in a few days: the reminder is on their Home, and on KayEdu's list.
  { teacher: "hesham", months: 1, daysAgo: 27, method: "INSTAPAY", reference: "IP-60993" },
  // Her first month, from today.
  { teacher: "dina", months: 1, daysAgo: 0, method: "INSTAPAY", reference: "IP-61520" },
];

export async function seedPremiumAndPrivate(demo: Demo): Promise<void> {
  const { prisma, maadi: centre, line } = demo;
  line("\n■ Bright Path — premium teachers and private students");
  for (const paid of DEMO_PREMIUM) {
    const now = new Date(Math.min(daysAgo(demo, paid.daysAgo).getTime() + 11 * HOUR, demo.anchor.getTime()));
    const userId = centre.teacherIds[paid.teacher] ?? demo.heliopolis.teacherIds[paid.teacher];
    if (await prisma.platformPayment.findFirst({ where: { teacherUserId: userId, paidAt: daysAgo(demo, paid.daysAgo) }, select: { id: true } })) continue;
    must(
      `premium of ${paid.teacher}`,
      await recordPremiumPayment(prisma, {
        actorUserId: demo.adminId,
        userId,
        payment: { months: paid.months, amount: premiumPackagePrice(PLAN_PACKAGES, paid.months)!, method: paid.method, reference: paid.reference, paidAt: dateKey(daysAgo(demo, paid.daysAgo)) },
        now,
      }),
    );
  }

  for (const row of centre.classes.filter((item) => item.def.privateStudents)) await bringClass(demo, row.def.key);
  await stories(demo);

  // One more asks to bring their own, and waits.
  const hesham = { centerId: centre.id, teacherUserId: centre.teacherIds.hesham };
  if ((await prisma.changeRequest.count({ where: { centerId: centre.id, requestedBy: hesham.teacherUserId } })) === 0) {
    must("asks to bring students", await askToBringStudents(prisma, { ...hesham, note: "I teach 15 students at home. I would like to bring them on Sundays.", now: new Date(demo.anchor.getTime() - 26 * HOUR) }));
  }
}

/** How a class's private students are called, always the same. */
export function privatePeople(classKey: string, count: number) {
  const rng = makeRng(hashString(`bright-path:private:${classKey}`));
  const taken = new Set<string>();
  return Array.from({ length: count }, () => {
    const person = generatePerson(rng, taken);
    return { person, parent: parentFirstName(rng, person.firstName).name, withParent: rng.chance(0.7) };
  });
}

/** Where a class's private numbers start in their block. */
const NUMBERS_FROM: Record<string, number> = { "m-chem12": 100, "m-chem-ig10": 200, "m-math-us11": 300 };

async function bringClass(demo: Demo, classKey: string): Promise<void> {
  const { prisma, maadi: centre } = demo;
  const row = centre.classes.find((item) => item.def.key === classKey)!;
  const actor = { centerId: centre.id, teacherUserId: row.teacherId };
  const count = row.def.privateStudents!;
  const now = new Date(daysAgo(demo, BROUGHT_DAYS).getTime() + 10 * HOUR);
  const enrolled = { centerId: centre.id, classGroupId: row.id, studentProfile: { privateTeachers: { some: { teacherUserId: row.teacherId } } } };
  // One of them becomes the center's own later: they are counted by the teacher's copy, which stays.
  const known = await prisma.teacherStudentContact.count({ where: { centerId: centre.id, teacherUserId: row.teacherId, studentProfile: { enrollments: { some: { classGroupId: row.id } } } } });
  if (known >= count) return;
  await prisma.$transaction(
    (tx) => setBringRight(tx, { centerId: centre.id, teacherUserId: row.teacherId, on: true, by: "staff", actorUserId: centre.managerId, now }),
    WRITE_TRANSACTION_OPTIONS,
  );
  // Two people of one name: a private student, and one of the center's own.
  const namesake = centre.students.find((student) => student.cohort === "EG10");
  const students = privatePeople(classKey, count).map(({ person, parent, withParent }, index): StudentToBring => {
    const at = NUMBERS_FROM[classKey] + index;
    const name = classKey === "m-chem12" && index === 0 ? bilingualName(DEMO_ACCOUNTS.studentPrivate.first, DEMO_ACCOUNTS.studentPrivate.last)
      : classKey === "m-chem12" && index === 1 ? bilingualName(namesake!.first, namesake!.last)
      : { firstName: person.firstName, lastName: person.lastName, firstNameAr: person.firstNameAr, lastNameAr: person.lastNameAr };
    const family = withParent ? { ...bilingualName(parent, name.lastName), phone: demoPhone("privateParent", at) } : null;
    return {
      contact: {
        ...name,
        phone: demoPhone("privateStudent", at),
        altPhone: null,
        email: null,
        parentFirstName: family?.firstName ?? null, parentLastName: family?.lastName ?? null, parentFirstNameAr: family?.firstNameAr ?? null, parentLastNameAr: family?.lastNameAr ?? null,
        parentPhone: family?.phone ?? null, parentAltPhone: null,
      },
      gradeId: null,
      educationSystemId: null,
    };
  });
  const brought = await bringManyStudents(prisma, actor, { place: { kind: "class", id: row.id }, students, via: "excel", locale: "en", now });
  if (brought.failed.length > 0) throw new Error(`Bright Path — private students of ${classKey}: ${JSON.stringify(brought.failed)}`);
  // They came on that day, so the history has them from then.
  await prisma.enrollment.updateMany({ where: enrolled, data: { enrolledAt: now, activeSince: now, createdAt: now } });
  await prisma.studentProfile.updateMany({ where: { centerId: centre.id, privateTeachers: { some: { teacherUserId: row.teacherId } }, createdAt: { gt: now } }, data: { createdAt: now } });
  demo.line(`  ${DEMO_TEACHERS[row.def.teacher].first} brought ${brought.added} private students to ${classKey}`);
}

/** The private student with this place in a class's list, by the number their teacher typed. */
async function byNumber(demo: Demo, teacher: DemoTeacherKey, classKey: string, index: number) {
  const { studentProfile } = await demo.prisma.teacherStudentContact.findFirstOrThrow({
    where: { centerId: demo.maadi.id, teacherUserId: demo.maadi.teacherIds[teacher], phone: demoPhone("privateStudent", NUMBERS_FROM[classKey] + index) },
    select: { studentProfile: { select: { id: true, userId: true, privateAt: true } } },
  });
  return studentProfile!;
}

async function stories(demo: Demo): Promise<void> {
  const { prisma, maadi: centre } = demo;
  // 1. One has an account of their own, and said "That's me".
  const { studentPrivate: account } = DEMO_ACCOUNTS;
  const phone = demoPhone("privateStudent", NUMBERS_FROM["m-chem12"]);
  const person =
    (await prisma.user.findUnique({ where: { email: account.email } })) ??
    (await createPerson({ ...bilingualName(account.first, account.last), email: account.email, phone, altPhone: null, locale: "en" }, prisma));
  await demo.linkAuth(person, account);
  await prisma.user.updateMany({ where: { id: person.id, signupIntent: null }, data: { signupIntent: "STUDENT" } });
  const linked = await byNumber(demo, "sameh", "m-chem12", 0);
  if (linked.userId !== person.id) {
    await prisma.$transaction(
      async (tx) => {
        await moveStudentRecord(tx, { centerId: centre.id, studentProfileId: linked.id, fromUserId: linked.userId, toUserId: person.id }, { actorUserId: person.id });
        // As "That's me" does: the person the teacher typed holds nothing any more.
        await removeEmptiedPerson(tx, linked.userId);
      },
      WRITE_TRANSACTION_OPTIONS,
    );
  }
  demo.people[account.key] = person.id;

  // 2. One is in another teacher's class too, put there by the desk, and is still private.
  const other = centre.classes.find((row) => row.def.key === "m-phys12b")!;
  const shared = await byNumber(demo, "sameh", "m-chem12", 2);
  await prisma.$transaction(
    (tx) => enrolStudent(tx, { centerId: centre.id, classGroupId: other.id, studentProfileId: shared.id, actorUserId: centre.receptionistId, source: "class" }),
    WRITE_TRANSACTION_OPTIONS,
  );
  const since = new Date(daysAgo(demo, 40).getTime() + 10 * HOUR);
  await prisma.enrollment.updateMany({ where: { classGroupId: other.id, studentProfileId: shared.id, activeSince: { gt: new Date(since.getTime() + DAY) } }, data: { enrolledAt: since, activeSince: since, createdAt: since } });

  // 3. One gave the center a number, and is the center's own now.
  const ended = await byNumber(demo, "sameh", "m-chem12", 3);
  if (ended.privateAt) {
    must(
      "private student becomes the center's",
      await giveBranchContact(prisma, { centerId: centre.id, studentProfileId: ended.id, actorUserId: centre.receptionistId, contact: { phone: demoPhone("extra", 1), email: null } }),
    );
  }

  // 4. A link for the class, for whoever was not on the list.
  const chemistry = centre.classes.find((row) => row.def.key === "m-chem12")!;
  if ((await prisma.workspaceJoinLink.count({ where: { centerId: centre.id, classGroupId: chemistry.id } })) === 0) {
    must("join link", await createClassJoinLink(prisma, { centerId: centre.id, teacherUserId: chemistry.teacherId }, chemistry.id, { duration: "7d", now: demo.anchor }));
  }
}
