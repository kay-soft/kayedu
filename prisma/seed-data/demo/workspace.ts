/**
 * "Karim's Physics": the private workspace of the busiest teacher, with two
 * classes, their students, three months of lessons, notebook and online homework
 * and a workbook. No cut, no discount, no payout (D-W24, D-W40): what a student
 * pays there is the teacher's.
 */
import { createWorkspace, createWorkspaceClass, ownedWorkspaceWhere, workspaceRoomId } from "../../../lib/db/workspaces.ts";
import { createWorkspaceJoinLink } from "../../../lib/db/workspace-join-links.ts";
import { addWorkspaceStudent, enrolWorkspaceStudent } from "../../../lib/db/workspace-students.ts";
import { workspaceCreateWorkbook, workspaceSellWorkbook } from "../../../lib/db/workspace-workbooks.ts";
import { generatePerson, parentFirstName } from "../names.ts";
import { hashString, makeRng } from "../helpers.ts";
import { bilingualName } from "../names.ts";
import { DAY, HOUR, daysAgo, demoId, must, type Demo, type DemoCentre } from "./context.ts";
import { QUESTIONS, one, type Plan } from "./learning.ts";
import { seedPast } from "./past.ts";
import { classPeriod } from "./people.ts";
import { DEMO_HISTORY_DAYS, demoPhone, type DemoClass, type DemoTeacherKey } from "./plan.ts";

export const DEMO_WORKSPACE = "Karim's Physics";
const NO_CUT = { type: "PERCENTAGE", value: 0 } as const;
const CLASSES: (DemoClass & { grade: string; system: "EG" | "IG" })[] = [
  { key: "w-phys12", cohort: "", system: "EG", grade: "Grade 12", subject: "Physics", teacher: "karim", days: "satTue", start: "20:00", end: "21:30", room: 0, price: 200, cut: NO_CUT, size: 14 },
  { key: "w-phys-ig11", cohort: "", system: "IG", grade: "Grade 11", subject: "Physics", teacher: "karim", days: "monThu", start: "18:00", end: "19:30", room: 0, price: 300, cut: NO_CUT, size: 8 },
];

export async function seedWorkspace(demo: Demo): Promise<void> {
  const { prisma, maadi, catalog } = demo;
  demo.line(`\n■ Bright Path — the private workspace "${DEMO_WORKSPACE}"`);
  const karim = maadi.teacherIds.karim;
  const actor = { actorUserId: karim, teacherUserId: karim };
  const opened = new Date(daysAgo(demo, DEMO_HISTORY_DAYS + 2).getTime() + 12 * HOUR);
  const id =
    (await prisma.center.findFirst({ where: { ...ownedWorkspaceWhere(karim), name: DEMO_WORKSPACE }, select: { id: true } }))?.id ??
    must("workspace", await createWorkspace(prisma, karim, { name: DEMO_WORKSPACE }, demo.anchor)).workspaceId;
  await prisma.center.updateMany({ where: { id, createdAt: { gt: opened } }, data: { createdAt: opened } });

  const centre: DemoCentre = {
    // What a branch has and a workspace has not (rooms with names, cohorts) is never read here.
    def: { ...maadi.def, nameEn: DEMO_WORKSPACE, classes: CLASSES },
    center: await prisma.center.findUniqueOrThrow({ where: { id } }), id, personal: true,
    ownerId: karim, managerId: karim, receptionistId: karim, accountantId: null, teacherIds: { karim } as Record<DemoTeacherKey, string>,
    rooms: [], methods: await prisma.centerPaymentMethod.findMany({ where: { centerId: id } }), classes: [], students: [],
  };
  const roomId = (await workspaceRoomId(prisma, id))!;
  let number = 500;
  for (const def of CLASSES) {
    const place = catalog.place(def.system, def.grade, def.subject);
    const classId =
      (await prisma.classGroup.findFirst({ where: { centerId: id, ...place }, select: { id: true } }))?.id ??
      must(
        `class ${def.key}`,
        await createWorkspaceClass(
          prisma, karim, id,
          { ...place, price: def.price * 100, lateThresholdMinutes: 10, ...classPeriod(demo), slots: [{ dayOfWeek: def.days === "satTue" ? 6 : 1, startTime: def.start, endTime: def.end }, { dayOfWeek: def.days === "satTue" ? 2 : 4, startTime: def.start, endTime: def.end }] },
          { confirmConflicts: true, now: demo.today },
        ),
      ).classGroupId;
    centre.classes.push({ def, id: classId, teacherId: karim, roomId, extraRoomIds: [], price: def.price * 100 });

    const rng = makeRng(hashString(`bright-path:workspace:${def.key}`));
    const taken = new Set<string>();
    for (let index = 0; index < def.size; index += 1, number += 1) {
      const person = generatePerson(rng, taken);
      const parent = parentFirstName(rng, person.firstName).name;
      const phone = demoPhone("privateStudent", number);
      // Most were there from the start; some came later.
      const joined = new Date(opened.getTime() + (index % 4 === 3 ? 20 + index * 2 : 1) * DAY);
      let profile = await prisma.studentProfile.findFirst({ where: { centerId: id, phone }, select: { id: true, userId: true } });
      if (!profile) {
        const { studentProfileId } = must(
          "workspace student",
          await addWorkspaceStudent(
            prisma, karim, id,
            {
              firstName: person.firstName, lastName: person.lastName, firstNameAr: person.firstNameAr, lastNameAr: person.lastNameAr, phone, gradeId: place.gradeId, educationSystemId: place.educationSystemId,
              parent: { ...(({ firstName, lastName, firstNameAr, lastNameAr }) => ({ parentFirstName: firstName, parentLastName: lastName, parentFirstNameAr: firstNameAr, parentLastNameAr: lastNameAr }))(bilingualName(parent, person.lastName)), parentPhone: demoPhone("privateParent", number), parentAltPhone: null },
            },
            { now: joined },
          ),
        );
        profile = await prisma.studentProfile.findUniqueOrThrow({ where: { id: studentProfileId }, select: { id: true, userId: true } });
        await prisma.studentProfile.update({ where: { id: profile.id }, data: { createdAt: joined } });
        // Two in three have an account, so an online homework has answers. The id is made up: nobody can sign in as them.
        if (index % 3 !== 2) await prisma.user.updateMany({ where: { id: profile.userId, authId: null }, data: { authId: demoId("account", phone), signupIntent: "STUDENT", emailVerifiedAt: joined } });
      }
      if ((await prisma.enrollment.count({ where: { centerId: id, classGroupId: classId, studentProfileId: profile.id } })) === 0) {
        must("workspace place", await enrolWorkspaceStudent(prisma, karim, id, classId, profile.id, joined));
        await prisma.enrollment.updateMany({ where: { centerId: id, classGroupId: classId, studentProfileId: profile.id }, data: { enrolledAt: joined, activeSince: joined, createdAt: joined } });
      }
    }
  }
  await prisma.classGroup.updateMany({ where: { centerId: id, createdAt: { gt: opened } }, data: { createdAt: opened } });
  demo.workspace = centre;
  await seedPast(demo, centre);

  // Homework and an exam of the workspace's own.
  const day = (days: number) => new Date(daysAgo(demo, days).getTime() + 16 * HOUR);
  const plans: Plan[] = [
    { branch: "workspace", classKey: "w-phys12", type: "EXAM", title: "Waves: first test", questions: QUESTIONS.waves.slice(0, 3), made: day(24), opens: day(23), closes: day(21), settings: { showScore: true, showCorrectAnswers: true }, taken: 7 },
    { branch: "workspace", classKey: "w-phys12", type: "HOMEWORK", title: "Motion: six questions at home", questions: QUESTIONS.motion, made: new Date(demo.anchor.getTime() - 19 * HOUR), opens: demo.anchor, closes: new Date(demo.anchor.getTime() + 2 * DAY), taken: 3 },
    { branch: "workspace", classKey: "w-phys-ig11", type: "HOMEWORK", title: "Circuits worksheet", questions: QUESTIONS.electricity.slice(0, 3), made: day(11), opens: day(11), closes: day(7), taken: 4 },
  ];
  for (const plan of plans) await one(demo, plan);

  // A registration link (BUG8), for whoever is not on the list yet.
  if ((await prisma.workspaceJoinLink.count({ where: { centerId: id } })) === 0) must("registration link", await createWorkspaceJoinLink(prisma, karim, id, { classGroupId: centre.classes[1].id }, { duration: "7d", now: demo.anchor }));

  // The teacher's own notes, sold there.
  const title = "Physics notes, by Karim Darwish";
  const bookId =
    (await prisma.workbook.findFirst({ where: { centerId: id, title, deletedAt: null }, select: { id: true } }))?.id ??
    must("workspace workbook", await workspaceCreateWorkbook(prisma, actor, id, { title, price: 9_000, classGroupId: centre.classes[0].id, initialCopies: 25 }, day(60))).workbookId;
  const buyers = await prisma.enrollment.findMany({ where: { centerId: id, classGroupId: centre.classes[0].id, status: "ACTIVE" }, orderBy: [{ activeSince: "asc" }, { id: "asc" }], take: 9, select: { studentProfileId: true } });
  const sold = await prisma.workbookSale.count({ where: { centerId: id, workbookId: bookId } });
  for (const [index, { studentProfileId }] of buyers.entries()) {
    if (index < sold) continue;
    must("workspace sale", await workspaceSellWorkbook(prisma, actor, id, { workbookId: bookId, quantity: 1, buyer: { kind: "student", studentProfileId }, expectedUnitPrice: 9_000, sessionId: null }, new Date(day(index === 8 ? 0 : 55 - index * 6).getTime() - (index === 8 ? DAY : 0))));
  }
}
