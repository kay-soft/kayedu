/** Bright Path's two branches, who works there, and who studies there. */
import type { Prisma, Role } from "@prisma/client";

import { parseMapUrl } from "../../../lib/map-url.ts";
import { splitShare } from "../../../lib/money.ts";
import { MAX_CENTER_VISIBILITY_DAYS, MAX_TEACHER_VISIBILITY_DAYS } from "../../../lib/db/visibility.ts";
import { saveWeeklyHours } from "../../../lib/db/branch-hours.ts";
import { pickStarterGrades } from "../../../lib/db/catalog.ts";
import { createClassWithSessions } from "../../../lib/db/class-sessions.ts";
import { createPerson } from "../../../lib/db/identity.ts";
import { createPaymentMethod, listActivePaymentMethods } from "../../../lib/db/payment-methods.ts";
import { provisionCenterBaseline } from "../../../lib/db/provision.ts";
import { linkRooms } from "../../../lib/db/room-sets.ts";
import { WRITE_TRANSACTION_OPTIONS } from "../../../lib/db/session-lifecycle.ts";
import { createTeacherMembership } from "../../../lib/db/teacher-membership.ts";
import { createTerm } from "../../../lib/db/terms.ts";
import { addDays } from "../../../lib/scheduling.ts";
import type { SystemKey } from "../catalog.ts";
import { SEED_EMAIL_DOMAIN } from "../domain.ts";
import { hashString, makeRng } from "../helpers.ts";
import { arabicNameFor, bilingualName, generatePerson, parentFirstName } from "../names.ts";
import type { PersonDef } from "../plan.ts";
import { demoId, inPieces, must, pastAudit, type Demo, type DemoCentre, type DemoClassRow, type DemoStudent } from "./context.ts";
import {
  DAY_PAIRS,
  DEMO_ACCOUNTS,
  DEMO_AHEAD_DAYS,
  DEMO_BRANCHES,
  DEMO_HELIOPOLIS_STAFF,
  DEMO_HISTORY_DAYS,
  DEMO_NAMED,
  DEMO_TEACHERS,
  demoPhone,
  type DemoBranch,
  type DemoTeacherKey,
  type Habit,
} from "./plan.ts";

const FRIDAY = 5;
export const DEMO_HOURS = { opensAt: "10:00", closesAt: "22:00", fridayOpensAt: "13:00" } as const;
/** Every record starts at this code, so the counter is claimed once for the whole roll. */
const FIRST_CODE = 1001;

/** A person who works at the center: found by email or phone, or made. */
export async function ensureDemoPerson(demo: Pick<Demo, "prisma" | "linkAuth">, def: PersonDef & { phoneIndex: number }): Promise<string> {
  const phone = demoPhone("staff", def.phoneIndex);
  const found =
    (def.email ? await demo.prisma.user.findUnique({ where: { email: def.email } }) : null) ?? (await demo.prisma.user.findUnique({ where: { phone } }));
  const user = found ?? (await createPerson({ ...bilingualName(def.first, def.last), email: def.email ?? null, phone, altPhone: null, locale: "en" }, demo.prisma));
  return (await demo.linkAuth(user, def)).id;
}

/** No room, teacher or year group is in two places at once: the plan is checked before a row is written. */
export function assertTimetable(): void {
  const taken = new Map<string, string>();
  for (const branch of DEMO_BRANCHES) {
    for (const row of branch.classes) {
      const rooms = [row.room, ...(row.extraRoom === undefined ? [] : [row.extraRoom])];
      const claims = [...rooms.map((room) => `${branch.key}:room ${room}`), `teacher ${row.teacher}`];
      // Physics has two groups in Grade 12; a student is in one of them.
      claims.push(`cohort ${row.cohort}`);
      for (const claim of claims) {
        const key = `${claim} ${row.days} ${row.start}`;
        if (taken.has(key)) throw new Error(`Bright Path timetable: ${row.key} and ${taken.get(key)} share ${key}`);
        taken.set(key, row.key);
      }
      splitShare(row.price * 100, row.cut.type, row.cut.value);
    }
  }
}

type Base = Omit<Demo, "maadi" | "heliopolis">;

export async function seedBranch(demo: Base, def: DemoBranch): Promise<DemoCentre> {
  const { prisma, line, catalog } = demo;
  line(`\n■ ${def.nameEn}`);
  const joinedAt = addDays(demo.historyStart, -14);
  const center =
    (await prisma.center.findUnique({ where: { slug: def.slug } })) ??
    (await prisma.center.create({
      data: { slug: def.slug, name: def.name, nameEn: def.nameEn, themeColor: def.themeColor, organizationId: demo.organizationId, createdAt: joinedAt },
    }));
  const id = center.id;
  await prisma.$transaction((tx) => provisionCenterBaseline(tx, id), WRITE_TRANSACTION_OPTIONS);
  const map = parseMapUrl(`https://www.google.com/maps/search/?api=1&query=${def.mapQuery}`);
  if (!map.ok) throw new Error(`Bright Path: bad map link for ${def.key}`);
  // The longest window a branch may keep, so last month is there to look at. Set once.
  await prisma.centerSettings.updateMany({
    where: { centerId: id, address: null },
    data: { centerDataVisibilityDays: MAX_CENTER_VISIBILITY_DAYS, teacherDataVisibilityDays: MAX_TEACHER_VISIBILITY_DAYS, address: def.address, mapUrl: map.url },
  });
  await createPaymentMethod(prisma, id, def.customMethod.en);
  const methods = await listActivePaymentMethods(prisma, id);

  // Who works here.
  const staff: (PersonDef & { role: Role; phoneIndex: number })[] =
    def.key === "maadi"
      ? [
          { ...DEMO_ACCOUNTS.owner, role: "OWNER" },
          { ...DEMO_ACCOUNTS.manager, role: "MANAGER" },
          { ...DEMO_ACCOUNTS.receptionist, role: "RECEPTIONIST" },
          { ...DEMO_ACCOUNTS.accountant, role: "ACCOUNTANT" },
        ]
      : DEMO_HELIOPOLIS_STAFF.map((person) => ({ ...person }));
  const byRole: Partial<Record<Role, string>> = {};
  for (const person of staff) {
    const userId = await ensureDemoPerson(demo, person);
    byRole[person.role] = userId;
    demo.people[person.key] = userId;
    const made = await prisma.membership.createMany({
      data: [
        {
          id: demoId("membership", def.key, person.key), userId, centerId: id, role: person.role, joinedAt, invitedAt: joinedAt, createdAt: joinedAt,
          ...bilingualName(person.first, person.last), email: person.email ?? null, phone: demoPhone("staff", person.phoneIndex),
        },
      ],
      skipDuplicates: true,
    });
    if (made.count > 0) {
      await prisma.auditLog.createMany({
        data: [pastAudit(joinedAt, { centerId: id, actorUserId: userId, action: "membership.create", entityType: "Membership", entityId: demoId("membership", def.key, person.key), after: { role: person.role, via: "seed" } })],
      });
    }
  }
  const ownerId = demo.people[DEMO_ACCOUNTS.owner.key]!;
  const managerId = byRole.MANAGER!;

  const teacherIds = {} as Record<DemoTeacherKey, string>;
  for (const key of def.teachers) teacherIds[key] = await addDemoTeacher(demo, id, key, managerId, joinedAt);

  const rooms = [];
  for (const room of def.rooms) {
    rooms.push((await prisma.room.findFirst({ where: { centerId: id, name: room.name } })) ?? (await prisma.room.create({ data: { centerId: id, ...room } })));
  }
  if (def.link) await linkRooms(prisma, id, rooms[def.link[0]].id, rooms[def.link[1]].id);

  // What the branch teaches.
  const systems = [...new Set(def.cohorts.map((cohort) => cohort.system))];
  const basePrice: Record<SystemKey, number> = { EG: 12_000, US: 22_000, IG: 25_000 };
  await pickStarterGrades(prisma, id);
  await prisma.centerCatalogSelection.createMany({
    data: [
      ...systems.map((key) => ({ centerId: id, kind: "EDUCATION_SYSTEM" as const, educationSystemId: catalog.systemIds[key], basePrice: basePrice[key], defaultShareType: "PERCENTAGE" as const, defaultShareValue: 25 })),
      ...[...new Set(def.classes.map((row) => row.subject))].map((name) => ({ centerId: id, kind: "SUBJECT" as const, subjectId: catalog.subject(name).id })),
    ],
    skipDuplicates: true,
  });
  for (const key of def.teachers) {
    await prisma.membership.updateMany({
      where: { centerId: id, userId: teacherIds[key], role: "TEACHER", defaultSubjectId: null },
      data: { defaultSubjectId: catalog.subject(DEMO_TEACHERS[key].subject).id },
    });
  }

  const centre: DemoCentre = {
    def, center, id, ownerId, managerId, receptionistId: byRole.RECEPTIONIST!, accountantId: byRole.ACCOUNTANT ?? null, teacherIds, rooms, methods, classes: [], students: [],
  };
  centre.classes = await seedClasses(demo, centre);
  centre.students = await seedStudents(demo, centre);
  await enrol(demo, centre);
  if ((await prisma.branchWeeklyHours.count({ where: { centerId: id } })) === 0) {
    must(
      "opening hours",
      await saveWeeklyHours(
        prisma,
        id,
        [0, 1, 2, 3, 4, 5, 6].map((dayOfWeek) => ({ dayOfWeek, closed: false, opensAt: dayOfWeek === FRIDAY ? DEMO_HOURS.fridayOpensAt : DEMO_HOURS.opensAt, closesAt: DEMO_HOURS.closesAt })),
        { actorUserId: managerId, confirmed: true, locale: "en" },
      ),
    );
  }
  line(`  ${def.teachers.length} teachers, ${rooms.length} rooms, ${centre.classes.length} classes, ${centre.students.length} students of the branch's own`);
  return centre;
}

/** A teacher at one branch; the second branch finds the person of the first by their email, which every demo teacher has. */
async function addDemoTeacher(demo: Base, centerId: string, key: DemoTeacherKey, actorUserId: string, joinedAt: Date): Promise<string> {
  const { prisma } = demo;
  const def: PersonDef & { phoneIndex: number } = DEMO_TEACHERS[key];
  const email = def.email ?? `${def.first}.${def.last}.demo@${SEED_EMAIL_DOMAIN}`.toLowerCase();
  const known = await prisma.user.findUnique({ where: { email }, include: { memberships: { where: { centerId, role: "TEACHER" }, select: { id: true } } } });
  if (known && known.memberships.length > 0) {
    demo.people[def.key] = known.id;
    return known.id;
  }
  const input = { ...bilingualName(def.first, def.last), email, phone: demoPhone("staff", def.phoneIndex), altPhone: null, locale: "en" };
  const options = { actorUserId, via: "teacher.add" as const, refusePrivileged: false };
  const add = async (linkUserId: string | null) => {
    for (let attempt = 1; ; attempt += 1) {
      const outcome = await createTeacherMembership(prisma, centerId, input, { ...options, linkUserId });
      if (outcome.ok || outcome.error !== "rateLimited" || attempt === 3) return outcome;
      demo.line("  waiting a minute: the limit on looking people up (D-08)");
      await new Promise((resolve) => setTimeout(resolve, 61_000));
    }
  };
  let result = await add(null);
  if (!result.ok && result.error === "matchFound" && result.match) result = await add(result.match.userId);
  const { userId } = must(`teacher ${key}`, result);
  await prisma.membership.updateMany({ where: { centerId, userId, role: "TEACHER" }, data: { createdAt: joinedAt, joinedAt } });
  await demo.linkAuth(await prisma.user.findUniqueOrThrow({ where: { id: userId } }), { ...def, email });
  demo.people[def.key] = userId;
  return userId;
}

// ── Classes ─────────────────────────────────────────────────────────────────

/** The day every class began, and the day it ends: one term. */
export const classPeriod = (demo: Pick<Demo, "today">) => ({ startDate: addDays(demo.today, -DEMO_HISTORY_DAYS), endDate: addDays(demo.today, DEMO_AHEAD_DAYS) });

async function seedClasses(demo: Base, centre: Pick<DemoCentre, "def" | "id" | "rooms" | "teacherIds" | "managerId">): Promise<DemoClassRow[]> {
  const { prisma, catalog } = demo;
  const period = classPeriod(demo);
  const term =
    (await prisma.centerTerm.findFirst({ where: { centerId: centre.id }, select: { id: true } })) ??
    must("term", await createTerm(prisma, centre.id, { name: "This term", ...period })).term;
  const rows: DemoClassRow[] = [];
  for (const def of centre.def.classes) {
    const cohort = centre.def.cohorts.find((row) => row.key === def.cohort)!;
    const place = catalog.place(cohort.system, cohort.grade, def.subject);
    const teacherId = centre.teacherIds[def.teacher];
    const roomId = centre.rooms[def.room].id;
    const extraRoomIds = def.extraRoom === undefined ? [] : [centre.rooms[def.extraRoom].id];
    const known = await prisma.classGroup.findFirst({ where: { centerId: centre.id, teacherId, ...place }, select: { id: true } });
    const id =
      known?.id ??
      must(
        `class ${def.key}`,
        await createClassWithSessions(
          prisma,
          centre.id,
          {
            ...place, teacherId, roomId, extraRoomIds, price: def.price * 100, centerShareType: def.cut.type, centerShareValue: def.cut.value, lateThresholdMinutes: 10,
            acceptsNewStudents: true, requiresConfirmation: def.requiresConfirmation ?? false, sessionBookingMode: def.booking ?? "INSTANT", ...period, termId: term.id,
            slots: DAY_PAIRS[def.days].map((dayOfWeek) => ({ dayOfWeek, startTime: def.start, endTime: def.end })),
          },
          // The day itself: today's sessions are made too, whatever the hour.
          { confirmConflicts: true, actorUserId: centre.managerId, now: demo.today },
        ),
      ).classGroupId;
    rows.push({ def, id, teacherId, roomId, extraRoomIds, price: def.price * 100 });
  }
  // A class is as old as its first session.
  await prisma.classGroup.updateMany({ where: { centerId: centre.id, createdAt: { gt: period.startDate } }, data: { createdAt: addDays(period.startDate, -7) } });
  return rows;
}

// ── Students ────────────────────────────────────────────────────────────────

function habitFor(roll: number): Habit {
  if (roll < 0.14) return "star";
  if (roll < 0.86) return "steady";
  if (roll < 0.94) return "weak";
  if (roll < 0.98) return "slipping";
  return "gone";
}

/** Who a branch's own students are: the same people on every run. */
function roll(def: DemoBranch) {
  const taken = new Set(DEMO_NAMED.map((person) => `${person.first} ${person.last}`));
  const rng = makeRng(hashString(`bright-path:${def.key}:students`));
  const base = def.key === "maadi" ? 0 : 1_000;
  let index = 0;
  return def.cohorts.flatMap((cohort) => {
    const named = DEMO_NAMED.filter((person) => person.cohort === cohort.key);
    return Array.from({ length: cohort.size }, (_, position) => {
      index += 1;
      const story = named[position];
      const person = generatePerson(rng, taken);
      const parent = parentFirstName(rng, person.firstName);
      const [habitRoll, joinRoll, phoneRoll, parentTwoRoll] = [rng.next(), rng.next(), rng.next(), rng.next()];
      const first = story?.first ?? person.firstName;
      const last = story?.last ?? person.lastName;
      return {
        key: story?.key ?? `${def.key}:s${String(index).padStart(3, "0")}`,
        index: base + index,
        cohort,
        first,
        last,
        parentFirst: story?.child ? DEMO_ACCOUNTS.parent.first : parent.name === first ? "Hanan" : parent.name,
        parentPhone: story?.child ? demoPhone("staff", DEMO_ACCOUNTS.parent.phoneIndex) : demoPhone("parent", base + index),
        secondParent: parentTwoRoll < 0.25 ? demoPhone("parent", 5_000 + base + index) : null,
        email: story?.key === "student" ? DEMO_ACCOUNTS.student.email : `${first}.${last}.${def.key === "maadi" ? "m" : "h"}${index}@${SEED_EMAIL_DOMAIN}`.toLowerCase().replace(/[^a-z0-9.@-]/g, ""),
        habit: story?.habit ?? habitFor(habitRoll),
        // Half were there from the start; the rest came month after month, up to today, so the center grows. The last of two groups registered today: "new students this month" is right on the 1st too.
        joined: story ? 0 : position === cohort.size - 1 && def.cohorts.indexOf(cohort) < 2 ? 1 : joinRoll < 0.5 ? 0 : (joinRoll - 0.5) * 2,
        hasPhone: story !== undefined || phoneRoll < 0.85,
      };
    });
  });
}

/**
 * More than half read as having a KayEdu account, as at a real branch: an exam can
 * only be taken by somebody who signs in. The id behind it is made up, so **nobody
 * can sign in as them**; the people of `DEMO_ACCOUNTS` get a real one.
 */
const hasAccount = (person: { key: string; hasPhone: boolean }) =>
  person.key !== "student" && person.hasPhone && (DEMO_NAMED.some((named) => named.key === person.key && named.key !== "jana") || hashString(`account:${person.key}`) % 100 < 58);

export const joinedOn = (demo: Pick<Demo, "historyStart" | "anchor">, joined: number) =>
  joined === 0 ? addDays(demo.historyStart, -3) : notAfter(demo.anchor, addDays(demo.historyStart, Math.round(joined * DEMO_HISTORY_DAYS)));
/** Whoever registered on the seeded day itself did so before the seed ran. */
const notAfter = (anchor: Date, moment: Date) => new Date(Math.min(moment.getTime(), anchor.getTime() - 10 * 60_000));

/**
 * The branch's own students, in bulk: the rows the desk's form writes, dated the
 * day they joined. The code is claimed in one step for the whole roll.
 */
async function seedStudents(demo: Base, centre: DemoCentre): Promise<DemoStudent[]> {
  const { prisma, catalog } = demo;
  const people = roll(centre.def);
  const rows = people.map((person, position) => ({ person, code: String(FIRST_CODE + position), userId: demoId("user", person.key), profileId: demoId("profile", centre.def.key, person.key) }));
  const known = await prisma.studentProfile.count({ where: { centerId: centre.id, id: { in: rows.map((row) => row.profileId) } } });
  if (known < rows.length) {
    await inPieces(
      rows.map(({ person, userId }): Prisma.UserCreateManyInput => ({
        id: userId, ...bilingualName(person.first, person.last), email: person.email, phone: person.hasPhone ? demoPhone("student", person.index) : null, locale: "en",
        createdAt: joinedOn(demo, person.joined),
        ...(hasAccount(person) ? { authId: demoId("account", person.key), signupIntent: "STUDENT" as const, emailVerifiedAt: joinedOn(demo, person.joined), phoneConfirmedAt: person.hasPhone ? joinedOn(demo, person.joined) : null } : {}),
        ...(person.key === "student" ? { gradeId: catalog.grade(person.cohort.grade).id, educationSystemId: catalog.systemIds[person.cohort.system] } : {}),
      })),
      (data) => prisma.user.createMany({ data, skipDuplicates: true }),
    );
    await prisma.$transaction(async (tx) => {
      await inPieces(
        rows.map(({ person, code, userId, profileId }): Prisma.StudentProfileCreateManyInput => ({
          id: profileId, userId, centerId: centre.id, studentCode: code, gradeId: catalog.grade(person.cohort.grade).id, educationSystemId: catalog.systemIds[person.cohort.system],
          ...bilingualName(person.first, person.last), email: person.email, phone: person.hasPhone ? demoPhone("student", person.index) : null,
          parentFirstName: person.parentFirst, parentLastName: person.last, parentFirstNameAr: arabicNameFor(person.parentFirst), parentLastNameAr: arabicNameFor(person.last),
          parentPhone: person.parentPhone, parentAltPhone: person.secondParent, profileCompletedAt: joinedOn(demo, person.joined), createdAt: joinedOn(demo, person.joined),
        })),
        (data) => tx.studentProfile.createMany({ data, skipDuplicates: true }),
      );
      await tx.studentCodeCounter.upsert({
        where: { centerId: centre.id },
        create: { centerId: centre.id, next: FIRST_CODE + rows.length },
        update: {},
      });
      await tx.auditLog.createMany({
        data: rows.map(({ person, code, userId, profileId }) =>
          pastAudit(joinedOn(demo, person.joined), { centerId: centre.id, actorUserId: centre.receptionistId, action: "student.create", entityType: "StudentProfile", entityId: profileId, after: { userId, studentCode: code, via: "seed" } }),
        ),
      });
    }, WRITE_TRANSACTION_OPTIONS);
  }
  const account = rows.find((row) => row.person.key === "student");
  if (account) await demo.linkAuth(await prisma.user.findUniqueOrThrow({ where: { id: account.userId } }), DEMO_ACCOUNTS.student);
  return rows.map(({ person, userId, profileId }) => ({
    key: person.key, userId, profileId, cohort: person.cohort.key, first: person.first, last: person.last, habit: person.habit, joined: person.joined, hasPhone: person.hasPhone,
  }));
}

/** Which classes each student of a branch is in. A student with a story is in the ones their story says. */
export function classPlan(centre: Pick<DemoCentre, "def" | "students">): Map<string, DemoStudent[]> {
  const plan = new Map<string, DemoStudent[]>(centre.def.classes.map((row) => [row.key, []]));
  for (const cohort of centre.def.cohorts) {
    const members = centre.students.filter((student) => student.cohort === cohort.key);
    const own = new Map(DEMO_NAMED.map((person) => [person.key, new Set([...person.classes, ...(person.also?.classes ?? [])])]));
    const others = members.filter((student) => !own.has(student.key));
    const places = new Map(others.map((student) => [student.key, 0]));
    for (const row of centre.def.classes.filter((item) => item.cohort === cohort.key)) {
      const inIt = members.filter((student) => own.get(student.key)?.has(row.key));
      // Two groups of one subject: nobody is in both.
      const twin = centre.def.classes.find((item) => item.key !== row.key && item.cohort === row.cohort && item.subject === row.subject);
      const elsewhere = new Set(twin ? (plan.get(twin.key) ?? []).map((student) => student.key) : []);
      const free = others
        .filter((student) => !elsewhere.has(student.key))
        .sort((a, b) => places.get(a.key)! - places.get(b.key)! || hashString(`${row.key}:${a.key}`) - hashString(`${row.key}:${b.key}`));
      for (const student of free.slice(0, Math.max(0, row.size - inIt.length))) {
        inIt.push(student);
        places.set(student.key, places.get(student.key)! + 1);
      }
      plan.set(row.key, inIt);
    }
  }
  return plan;
}

async function enrol(demo: Base, centre: DemoCentre): Promise<void> {
  const plan = classPlan(centre);
  await inPieces(
    centre.classes.flatMap((row) =>
      plan.get(row.def.key)!.map((student): Prisma.EnrollmentCreateManyInput => {
        const since = notAfter(demo.anchor, new Date(joinedOn(demo, student.joined).getTime() + 9 * 3_600_000));
        return { id: demoId("enrolment", row.def.key, student.key), centerId: centre.id, studentProfileId: student.profileId, classGroupId: row.id, status: "ACTIVE", enrolledAt: since, activeSince: since, createdAt: since };
      }),
    ),
    (data) => demo.prisma.enrollment.createMany({ data, skipDuplicates: true }),
  );
}

/** Farida studies at both branches: her second record, with a code of its own. */
export async function seedSecondRecord(demo: Demo): Promise<void> {
  const { prisma, catalog, heliopolis: centre } = demo;
  for (const story of DEMO_NAMED.filter((person) => person.also)) {
    const cohort = centre.def.cohorts.find((row) => row.key === story.also!.cohort)!;
    const profileId = demoId("profile", centre.def.key, story.key);
    const userId = demoId("user", story.key);
    if (!(await prisma.studentProfile.findUnique({ where: { id: profileId }, select: { id: true } }))) {
      const since = new Date(addDays(demo.historyStart, 5).getTime() + 9 * 3_600_000);
      const first = await prisma.studentProfile.findUniqueOrThrow({ where: { id: demoId("profile", "maadi", story.key) } });
      await prisma.$transaction(async (tx) => {
        const counter = await tx.studentCodeCounter.update({ where: { centerId: centre.id }, data: { next: { increment: 1 } } });
        await tx.studentProfile.create({
          data: {
            id: profileId, userId, centerId: centre.id, studentCode: String(counter.next - 1), gradeId: catalog.grade(cohort.grade).id, educationSystemId: catalog.systemIds[cohort.system],
            ...bilingualName(story.first, story.last), email: first.email, phone: first.phone, parentFirstName: first.parentFirstName, parentLastName: first.parentLastName,
            parentFirstNameAr: first.parentFirstNameAr, parentLastNameAr: first.parentLastNameAr, parentPhone: first.parentPhone, profileCompletedAt: since, createdAt: since,
          },
        });
        await tx.enrollment.createMany({
          data: story.also!.classes.map((key) => ({
            id: demoId("enrolment", key, story.key), centerId: centre.id, studentProfileId: profileId, classGroupId: centre.classes.find((row) => row.def.key === key)!.id, status: "ACTIVE" as const,
            enrolledAt: since, activeSince: since, createdAt: since,
          })),
        });
        await tx.auditLog.create({ data: pastAudit(since, { centerId: centre.id, actorUserId: centre.receptionistId, action: "student.create", entityType: "StudentProfile", entityId: profileId, after: { userId, studentCode: String(counter.next - 1), via: "seed" } }) });
      }, WRITE_TRANSACTION_OPTIONS);
    }
    centre.students.push({ key: story.key, userId, profileId, cohort: cohort.key, first: story.first, last: story.last, habit: story.habit, joined: 5 / DEMO_HISTORY_DAYS, hasPhone: true });
  }
}
