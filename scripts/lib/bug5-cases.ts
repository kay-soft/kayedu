import { randomInt, randomUUID } from "node:crypto";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";

import type { NotificationKind, Prisma, PrismaClient } from "@prisma/client";

import { can, DEFAULT_ROLE_GRANTS, editableActionsFor, PERMISSIONS, TEACHER_ONLY_ACTIONS } from "../../lib/auth/permissions.ts";
import {
  approveCancelRequest,
  approveClassRequest,
  approveEndClassRequest,
  approveRescheduleRequest,
  approveSessionRequest,
  declineTeacherRequest,
} from "../../lib/db/approvals.ts";
import { changeAttendanceStatus, createAttendance } from "../../lib/db/attendance.ts";
import { forbiddenAuditKey } from "../../lib/db/audit-row.ts";
import { childSessionPayments } from "../../lib/db/child-money.ts";
import { countWaitingSessionRequests, ownPendingRequests, ownRequestPlace, ownSessionRequests } from "../../lib/db/own-requests.ts";
import { activeChildLinks } from "../../lib/db/parents.ts";
import { ensureDefaultPaymentMethods, listActivePaymentMethods } from "../../lib/db/payment-methods.ts";
import { recordPayment } from "../../lib/db/payments.ts";
import { pricePerStudent } from "../../lib/db/session-hours.ts";
import { studentBookedUpcoming } from "../../lib/db/student-portal.ts";
import { checkInTime, studentSessionAt, type SessionReader, type StudentSessionDetail } from "../../lib/db/student-session.ts";
import { classesWithTeacher, onceEnrolledWithTeacher, studentSessionsWithTeacher } from "../../lib/db/teacher-portal.ts";
import { findStudentsForTeacher } from "../../lib/db/teacher-students.ts";
import { acceptOffer, answerSessionRequest } from "../../lib/db/request-offers.ts";
import { scopedData } from "../../lib/db/tenant-scope.ts";
import { formatMoney } from "../../lib/format.ts";
import { LIMITS } from "../../lib/limits.ts";
import { dateKey, zonedDateTimeToUtc } from "../../lib/scheduling.ts";
import { classRequestPayload, sessionRequestPayload } from "../../lib/teacher-requests.ts";
import { withStudyWorld, type StudyCatalog } from "./bug3-cases.ts";
import { withFamilyWorld, type FamilyWorld, type Place, type StudentRecord } from "./go3b-world.ts";
import { pageOutputs, type PageRequest } from "./page-output.ts";
import { closeRealActions, form, realActions, signIn } from "./real-actions.ts";
import { sameJson } from "./same-json.ts";
import { readSource } from "./source.ts";

/**
 * **BUG5 — teachers and students, day to day.** Which gate runs what:
 * `check:permissions` `teacherAddsPermissionCases` (note 25); `check:teacher-portal`
 * `teacherAddsStudentsCases` (notes 25, 26), `sessionCutCases` (note 27) and
 * `branchesPopUpCases` (note 32); `check:enrollment` `teacherSeatCases` (note 25);
 * `check:isolation` `teacherReachIsolationCases` (notes 25, 29, 30);
 * `check:security` `teacherReachSourceCases` (note 25); `check:student-portal`
 * `studentSessionCases` (note 29) and `sessionNoteReaderCases` (note 28);
 * `check:parent` `parentSessionCases` (note 29) and `parentRoomCases`; `check:approvals`
 * `requestAnswerCases` (notes 30, 31); `check:assistants` `assistantCases`
 * (notes 25, 27, 28). The adds and the removal run the page's own Server Actions.
 */

type Check = (name: string, passed: boolean, detail?: string) => void;

const TZ = "Africa/Cairo";
const DAY = 86_400_000;
const PERMISSION = "student.manage.own";
const ROOT = join(import.meta.dirname, "..", "..");
const read = (path: string) => readSource(join(ROOT, path));
/** The code alone: a rule named in a comment proves nothing. */
const code = (path: string) => read(path).replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
const ACTIONS = "app/[locale]/(teacher)/teacher/students/manage-actions.ts";
const MODULE = "lib/db/teacher-students.ts";

/** Every `.ts`/`.tsx` file under a folder, as repo paths. */
const sources = (folder: string): string[] =>
  readdirSync(join(ROOT, folder), { recursive: true, encoding: "utf8" })
    .map((name) => `${folder}/${name.replaceAll("\\", "/")}`)
    .filter((path) => /\.tsx?$/.test(path));

const dayOf = (offset: number, from = new Date()) => new Date(`${dateKey(new Date(from.getTime() + offset * DAY))}T00:00:00.000Z`);
const notices = (prisma: PrismaClient, centerId: string, kinds: NotificationKind[]) =>
  prisma.notification.findMany({ where: { centerId, kind: { in: kinds } }, select: { userId: true, kind: true, payload: true } });

type Answer = {
  status?: string;
  error?: string;
  fieldErrors?: Record<string, string>;
  students?: { id: string; name: string; studentCode: string; study: string | null; state: string | null }[];
  phoneHere?: boolean;
  gradeWarning?: unknown;
  registeredOnly?: { studentProfileId: string };
};
type Action = (state: object, data: FormData) => Promise<Answer>;
type StudentActions = { findOwnStudentAction: Action; addOwnStudentAction: Action; registerOwnStudentAction: Action; removeOwnStudentAction: Action };
const said = (answer: Answer) => answer.status ?? answer.error ?? (answer.fieldErrors ? Object.values(answer.fieldErrors).join("+") : "?");

/** A branch with an Owner, a Manager, two teachers and one class each; the permission on, as the migration leaves it. */
export async function schoolAt(prisma: PrismaClient, w: FamilyWorld, tag: string, study: StudyCatalog | null = null) {
  const at = await w.place(tag);
  await prisma.centerSettings.upsert({ where: { centerId: at.id }, update: { timezone: TZ }, create: { centerId: at.id, timezone: TZ } });
  if (study) await study.offer(at.id);
  const [owner, manager, teacher, colleague] = [await w.staff(at, "OWNER"), await w.staff(at, "MANAGER"), await w.staff(at, "TEACHER"), await w.staff(at, "TEACHER")];
  await prisma.permissionGrant.createMany({
    data: [PERMISSION, "changeRequest.create"].map((action) => scopedData(at.id, { role: "TEACHER" as const, action, allowed: true })),
    skipDuplicates: true,
  });
  const subject = await prisma.catalogSubject.create({ data: { nameEn: `${w.run} ${tag} Maths`, nameAr: `${w.run} ${tag} رياضيات` } });
  const klass = (teacherId: string, more: Partial<Prisma.ClassGroupUncheckedCreateInput> = {}) =>
    prisma.classGroup.create({
      data: scopedData(at.id, {
        startDate: dayOf(-30), endDate: dayOf(120), teacherId, subjectId: subject.id, price: 10_000, centerShareType: "FIXED" as const, centerShareValue: 2_500,
        ...(study ? { gradeId: study.g1, educationSystemId: study.american } : {}),
        ...more,
      }),
    });
  const mine = await klass(teacher.id);
  const theirs = await klass(colleague.id);
  const session = (classGroupId: string | null, teacherId: string, offset: number, more: Partial<Prisma.SessionUncheckedCreateInput> = {}) =>
    prisma.session.create({
      data: scopedData(at.id, { classGroupId, teacherId, date: dayOf(offset), startTime: "16:00", endTime: "18:00", timezone: TZ, priceSnapshot: 10_000, ...more }),
    });
  const student = async (first: string, more: Partial<Prisma.StudentProfileUncheckedUpdateInput> = {}) => {
    const record = await w.studentAt(at, { first });
    const studentCode = String(randomInt(1e7, 1e8));
    await prisma.studentProfile.update({
      where: { id: record.id },
      data: { studentCode, ...(study ? { gradeId: study.g1, educationSystemId: study.american } : {}), ...more },
    });
    return { ...record, studentCode };
  };
  const enrol = (record: { id: string }, classGroupId: string, activeSince = dayOf(-20)) =>
    prisma.enrollment.create({ data: scopedData(at.id, { classGroupId, studentProfileId: record.id, status: "ACTIVE" as const, enrolledAt: activeSince, activeSince }) });
  return { at, owner, manager, teacher, colleague, mine, theirs, klass, session, student, enrol };
}
type School = Awaited<ReturnType<typeof schoolAt>>;

/** What the teacher's page posts. */
const post = (place: { kind: "class" | "session"; id: string }, centerId: string, more: Record<string, string | null> = {}) =>
  form({ locale: "en", centerId, placeKind: place.kind, placeId: place.id, ...more });

/** Every row that is money, attendance or a settlement at one branch: a teacher makes none of them. */
async function moneyRows(prisma: PrismaClient, centerId: string): Promise<number> {
  const where = { centerId };
  const counts = await Promise.all([
    prisma.payment.count({ where }), prisma.refund.count({ where }), prisma.settlement.count({ where }), prisma.expense.count({ where }),
    prisma.workbookSale.count({ where }), prisma.sessionAttendee.count({ where }), prisma.methodCorrection.count({ where }),
  ]);
  return counts.reduce((sum, count) => sum + count, 0);
}

// ── check:permissions — note 25 ─────────────────────────────────────────────

export async function teacherAddsPermissionCases(prisma: PrismaClient, check: Check): Promise<void> {
  console.log("\nBUG5 (note 25): the one new permission\n");
  // As AA9's three: an OWNER acts as a teacher only through their own TEACHER role.
  const staff = ["MANAGER", "RECEPTIONIST", "ACCOUNTANT"] as const;
  check(
    "student.manage.own is the teacher's alone: in the baseline, a cell of the TEACHER role, above every staff role's ceiling",
    PERMISSIONS.includes(PERMISSION) && TEACHER_ONLY_ACTIONS.includes(PERMISSION) && DEFAULT_ROLE_GRANTS.TEACHER.includes(PERMISSION) && editableActionsFor("TEACHER").includes(PERMISSION) &&
      staff.every((role) => !can(role, PERMISSION, { [PERMISSION]: true }) && !editableActionsFor(role).includes(PERMISSION) && !DEFAULT_ROLE_GRANTS[role].includes(PERMISSION)),
  );
  check("…and refused without its row, or with the Owner's switch off", !can("TEACHER", PERMISSION, {}) && !can("TEACHER", PERMISSION, { [PERMISSION]: false }) && can("TEACHER", PERMISSION, { [PERMISSION]: true }));

  const migration = read("prisma/migrations/20270102090000_bug5_teacher_adds_students/migration.sql").replace(/^--.*$/gm, "");
  check(
    "the migration gives it to every existing branch, never to a workspace, and never over an Owner's own choice",
    /INSERT INTO "PermissionGrant"[\s\S]*'TEACHER'[\s\S]*'student\.manage\.own', true[\s\S]*"kind" = 'BRANCH'[\s\S]*ON CONFLICT \("centerId", "role", "action"\) DO NOTHING;/.test(migration) &&
      !/\b(DROP TABLE|DROP COLUMN|DELETE FROM|TRUNCATE|UPDATE ")/.test(migration),
  );

  const actions = await realActions<StudentActions>(ACTIONS);
  await withFamilyWorld(prisma, "adds-perm", async (w) => {
    const s = await schoolAt(prisma, w, "perm");
    const known = await s.student("Known");
    const member = await s.student("Member");
    await s.enrol(member, s.mine.id);
    const place = { kind: "class", id: s.mine.id } as const;
    const every = async () => [
      said(await actions.findOwnStudentAction({}, post(place, s.at.id, { query: known.studentCode }))),
      said(await actions.addOwnStudentAction({}, post(place, s.at.id, { query: known.studentCode, studentProfileId: known.id }))),
      said(await actions.registerOwnStudentAction({}, post(place, s.at.id, { firstName: "New", lastName: "Kid", firstNameAr: "طالب", lastNameAr: "جديد", phone: await w.freePhone(), gradeId: "x", educationSystemId: "x", mutationId: randomUUID() }))),
      said(await actions.removeOwnStudentAction({}, form({ locale: "en", centerId: s.at.id, classGroupId: s.mine.id, studentProfileId: member.id }))),
    ].join();
    const REFUSED = "forbidden,forbidden,forbidden,forbidden";
    const grant = (allowed: boolean) => prisma.permissionGrant.updateMany({ where: { centerId: s.at.id, role: "TEACHER", action: PERMISSION }, data: { allowed } });

    signIn(s.teacher.id, s.at.id);
    await grant(false);
    check("with the Owner's switch off, finding, adding, registering and removing are all refused by direct call", (await every()) === REFUSED);
    await grant(true);
    for (const [who, userId] of [["the Owner", s.owner.id], ["a Manager", s.manager.id], ["a student", known.userId], ["a guest", ""]] as const) {
      signIn(userId, s.at.id);
      const answers = await every();
      check(`${who} is refused all four: the permission is a teacher's`, answers === REFUSED, answers);
    }
    check("…and nothing was added, registered or removed", (await prisma.enrollment.count({ where: { centerId: s.at.id, status: "ACTIVE" } })) === 1 && (await prisma.studentProfile.count({ where: { centerId: s.at.id } })) === 2);
    signIn(s.teacher.id, s.at.id);
    check("with it on, the teacher finds the student", said(await actions.findOwnStudentAction({}, post(place, s.at.id, { query: known.studentCode }))) === "found");
    await prisma.membership.updateMany({ where: { centerId: s.at.id, userId: s.teacher.id }, data: { active: false } });
    check("a teacher who is no longer active there is refused", (await every()) === REFUSED);
  });
  await closeRealActions();
}

// ── check:teacher-portal — notes 25 and 26 ──────────────────────────────────

export async function teacherAddsStudentsCases(prisma: PrismaClient, check: Check): Promise<void> {
  console.log("\nBUG5 (note 25): a teacher adds students to their own classes and sessions\n");
  const actions = await realActions<StudentActions>(ACTIONS);
  await withStudyWorld(prisma, "adds", async (w, study) => {
    const s = await schoolAt(prisma, w, "adds", study);
    const inClass = { kind: "class", id: s.mine.id } as const;
    const taught = await s.student("Taught");
    await s.enrol(taught, s.mine.id);
    const phone = await w.freePhone();
    const known = await s.student("Farida", { phone });
    const other = await s.student("Mariam", { gradeId: study.g2, educationSystemId: study.ig });
    signIn(s.teacher.id, s.at.id);
    const find = (query: string, place: { kind: "class" | "session"; id: string } = inClass) => actions.findOwnStudentAction({}, post(place, s.at.id, { query }));
    const add = (record: { id: string }, query: string, place: { kind: "class" | "session"; id: string } = inClass, more = {}) =>
      actions.addOwnStudentAction({}, post(place, s.at.id, { query, studentProfileId: record.id, ...more }));

    // ── Finding ──
    const byCode = await find(known.studentCode);
    check("a whole code finds that student: name, code, grade and system, and no phone", byCode.students?.length === 1 && byCode.students[0].id === known.id && sameJson(Object.keys(byCode.students[0]).sort(), ["id", "name", "state", "studentCode", "study"]), JSON.stringify(byCode));
    check("a whole phone finds them too, however it is typed", (await find(phone)).students?.[0]?.id === known.id && (await find(phone.replace("+20", "0"))).students?.[0]?.id === known.id);
    for (const [what, query] of [["part of a code", known.studentCode.slice(0, 6)], ["part of a phone", phone.replace("+20", "0").slice(0, 8)], ["the end of a phone", phone.slice(-7)]] as const) {
      const answer = await find(query);
      check(`${what} finds nobody`, (answer.students ?? []).length === 0, JSON.stringify(answer));
    }
    for (const [what, query] of [["a name", "Farida"], ["part of a name", "Far"], ["a full name", "Farida adds"]] as const) {
      const answer = await find(query);
      check(`${what} of a student they do not teach finds nobody`, answer.status === "found" && answer.students?.length === 0, JSON.stringify(answer));
    }
    check("a name finds a student they already teach here", (await find("Tau")).students?.[0]?.id === taught.id && (await find("Tau")).students?.[0]?.state === "inClass");
    const wild = await Promise.all(["%", "_", "@", "Farida@", "* ", "1"].map((query) => find(query)));
    check("a wildcard, an email or one digit lists nobody", wild.every((answer) => (answer.students ?? []).length === 0), wild.map(said).join());

    // ── Adding ──
    const bare = await add(known, "Farida");
    check("an id alone adds nobody: what was typed must be that student's code or phone", bare.error === "notFound", said(bare));
    check("…nor with somebody else's code", (await add(known, taught.studentCode)).error === "notFound" && (await add(known, known.studentCode.slice(0, 6))).error === "notFound");
    check("…and nothing changed", (await prisma.enrollment.count({ where: { centerId: s.at.id, studentProfileId: known.id } })) === 0);
    check("their code adds them to the class", said(await add(known, known.studentCode)) === "added");
    const row = await prisma.enrollment.findFirst({ where: { centerId: s.at.id, classGroupId: s.mine.id, studentProfileId: known.id } });
    check("…an ordinary enrolment, from now on", row?.status === "ACTIVE" && Date.now() - row.activeSince.getTime() < 60_000);
    const told = await notices(prisma, s.at.id, ["TEACHER_ADDED_TO_CLASS"]);
    check(
      "the branch's Owner and Manager are told once each, with ids only; the teacher is not",
      sameJson(told.map((item) => item.userId).sort(), [s.owner.id, s.manager.id].sort()) && told.every((item) => sameJson(Object.keys(item.payload as object).sort(), ["classGroupId", "studentProfileId", "teacherUserId"])),
      JSON.stringify(told),
    );
    const audit = await prisma.auditLog.findMany({ where: { centerId: s.at.id, actorUserId: s.teacher.id } });
    check("audited as the teacher's act, ids only", audit.some((item) => item.action === "enrollment.create" && item.entityId === row?.id) && audit.every((item) => forbiddenAuditKey(item.before) === null && forbiddenAuditKey(item.after) === null && !JSON.stringify([item.before, item.after]).includes("Farida")));
    check("the same student again: already in the class", (await add(known, known.studentCode)).error === "alreadyEnrolled");

    // ── Note 12's warning ──
    const asked = await add(other, other.studentCode);
    check("another grade or system asks first, and adds nobody", asked.error === "gradeMismatch" && asked.gradeWarning !== undefined && (await prisma.enrollment.count({ where: { centerId: s.at.id, studentProfileId: other.id } })) === 0, said(asked));
    check("…a teacher cannot answer it by changing the student's grade", (await add(other, other.studentCode, inClass, { gradeDecision: "update" })).error === "gradeMismatch" && (await prisma.studentProfile.findUniqueOrThrow({ where: { id: other.id } })).gradeId === study.g2);
    check("…Continue adds them, with their own grade kept", said(await add(other, other.studentCode, inClass, { gradeDecision: "continue" })) === "added" && (await prisma.studentProfile.findUniqueOrThrow({ where: { id: other.id } })).gradeId === study.g2);

    // ── Another teacher's ──
    const foreign = { kind: "class", id: s.theirs.id } as const;
    const theirSession = await s.session(s.theirs.id, s.colleague.id, 3);
    const theirLesson = { kind: "session", id: theirSession.id } as const;
    const answers = [said(await find(known.studentCode, foreign)), said(await find(known.studentCode, theirLesson)), said(await add(known, known.studentCode, foreign)), said(await add(known, known.studentCode, theirLesson))].join();
    check("another teacher's class or session at the same branch is not found, to search or to add", answers === "notFound,notFound,notFound,notFound", answers);

    // ── One session ──
    const lesson = await s.session(s.mine.id, s.teacher.id, 3);
    const guest = await s.student("Guest");
    check("a student is added to one session", said(await add(guest, guest.studentCode, { kind: "session", id: lesson.id })) === "added");
    const booking = await prisma.sessionBooking.findFirst({ where: { centerId: s.at.id, sessionId: lesson.id, studentId: guest.userId } });
    check("…as a confirmed booking the desk checks in, not as an attendance", booking?.status === "CONFIRMED" && booking.createdByStaffId === s.teacher.id && booking.sessionAttendeeId === null);
    check("…and the class is not theirs because of it", (await prisma.enrollment.count({ where: { centerId: s.at.id, studentProfileId: guest.id } })) === 0);
    check("…the branch is told which session", (await notices(prisma, s.at.id, ["TEACHER_ADDED_TO_SESSION"])).length === 2);
    const oneOff = await s.session(null, s.teacher.id, 4, { title: "Extra help", isManual: true, gradeId: study.g1, educationSystemId: study.american, centerShareType: "FIXED", centerShareValue: 2_500 });
    check("a one-time session takes a student too, and it shows on the student's schedule", said(await add(guest, guest.studentCode, { kind: "session", id: oneOff.id })) === "added" && (await studentBookedUpcoming(prisma, guest.userId)).some((item) => item.session.id === oneOff.id && item.bookingStatus === "CONFIRMED"));
    const over = await s.session(s.mine.id, s.teacher.id, -2);
    check("a session that is over takes nobody", (await add(guest, guest.studentCode, { kind: "session", id: over.id })).error === "sessionUnavailable");

    // ── A new student ──
    const fresh = await w.freePhone();
    const names = { firstName: "Salma", lastName: "New", firstNameAr: "سلمى", lastNameAr: "جديد" };
    const register = (more: Record<string, string | null> = {}, place: { kind: "class" | "session"; id: string } = inClass) =>
      actions.registerOwnStudentAction({}, post(place, s.at.id, { ...names, phone: fresh, gradeId: study.g1, educationSystemId: study.american, mutationId: randomUUID(), ...more }));
    const missing = await register({ phone: "", gradeId: "", educationSystemId: "", lastNameAr: "" });
    check("a new student needs both names, the phone, the grade and the system", sameJson(Object.keys(missing.fieldErrors ?? {}).sort(), ["educationSystemId", "gradeId", "lastNameAr", "phone"]), JSON.stringify(missing));
    const once = randomUUID();
    const [first, second] = [await register({ mutationId: once }), await register({ mutationId: once })];
    const made = await prisma.studentProfile.findMany({ where: { centerId: s.at.id, phone: fresh }, include: { user: true, enrollments: true } });
    check("registered through the branch's writer and added; the same form sent twice makes one student", said(first) === "created" && said(second) === "created" && made.length === 1 && made[0].enrollments.length === 1 && made[0].user.authId === null, `${said(first)}/${said(second)}/${made.length}`);
    const twice = await register({ firstName: "Somebody" });
    check("a phone already on a student here registers nobody and shows that student", twice.status === "found" && twice.phoneHere === true && twice.students?.length === 1 && twice.students[0].id === made[0]?.id && (await prisma.studentProfile.count({ where: { centerId: s.at.id, phone: fresh } })) === 1, JSON.stringify(twice));
    const wrongGrade = await register({ phone: await w.freePhone(), gradeId: study.g2 });
    check("a new student of another grade asks first, and registers nobody", wrongGrade.error === "gradeMismatch" && (await prisma.studentProfile.count({ where: { centerId: s.at.id, firstName: "Salma" } })) === 1);
    check("a grade the branch does not offer is refused", (await register({ phone: await w.freePhone(), gradeId: study.goneGrade })).fieldErrors?.gradeId === "notFound");
    const late = await register({ phone: await w.freePhone(), firstName: "Late" }, { kind: "session", id: over.id });
    const lateRecord = await prisma.studentProfile.findFirst({ where: { centerId: s.at.id, firstName: "Late" } });
    const lateTold = await notices(prisma, s.at.id, ["TEACHER_REGISTERED_STUDENT"]);
    check("a refused place keeps the student and says so, and the branch hears of them (D-BUG3-13)", late.registeredOnly?.studentProfileId === lateRecord?.id && lateRecord !== null && lateTold.length === 2 && lateTold.every((item) => sameJson(item.payload, { studentProfileId: lateRecord.id, teacherUserId: s.teacher.id })), JSON.stringify([late, lateTold]));
    check("a new student's record says nothing of a guardian or a consent (GO1): the branch's to fill", made[0]?.parentPhone === null && made[0]?.guardianConsentNeeded === null);

    // ── No money ──
    check("after all of it: no payment, refund, settlement, sale or attendance exists at the branch", (await moneyRows(prisma, s.at.id)) === 0);

    // ── Note 26 ──
    console.log("\nBUG5 (note 26): a student's page, and Remove from class\n");
    await s.enrol(known, s.theirs.id);
    const past = await s.session(s.mine.id, s.teacher.id, -7);
    await ensureDefaultPaymentMethods(prisma, s.at.id);
    const [method] = await listActivePaymentMethods(prisma, s.at.id);
    const attended = await createAttendance(prisma, { centerId: s.at.id, sessionId: past.id, studentProfileId: known.id, enrollmentId: row!.id, isDropIn: false, recordedBy: s.owner.id }, { historicalBackfill: true, status: "PRESENT" });
    const dropIn = await createAttendance(prisma, { centerId: s.at.id, sessionId: past.id, studentProfileId: guest.id, enrollmentId: null, isDropIn: true, recordedBy: s.owner.id }, { historicalBackfill: true, status: "LATE" });
    const paid = await prisma.$transaction((tx) => recordPayment(tx, s.at.id, attended.id, method.id, s.owner.id, { historicalBackfill: true }));
    if (!paid.ok) throw new Error("fixture: payment");
    const list = await classesWithTeacher(prisma, s.at.id, s.teacher.id, known.id);
    check("the page lists the classes with this teacher, never another teacher's", list.length === 1 && list[0].classGroup.id === s.mine.id);
    const [cameEnrolled, cameOnce] = [await studentSessionsWithTeacher(prisma, s.at.id, s.teacher.id, known.id), await studentSessionsWithTeacher(prisma, s.at.id, s.teacher.id, guest.id)];
    check("each session says Enrolled or One session only", cameEnrolled[0]?.id === attended.id && cameEnrolled[0].isDropIn === false && cameOnce[0]?.id === dropIn.id && cameOnce[0].isDropIn === true && /t\(attendee\.isDropIn \? "cameAs\.oneSession" : "cameAs\.enrolled"\)/.test(code("app/[locale]/(teacher)/teacher/students/[id]/page.tsx")));

    const remove = (classGroupId: string, record: { id: string }) => actions.removeOwnStudentAction({}, form({ locale: "en", centerId: s.at.id, classGroupId, studentProfileId: record.id }));
    check("a teacher removes nobody from another teacher's class", (await remove(s.theirs.id, known)).error === "notFound");
    check("…nor someone who is not in the class", (await remove(s.mine.id, guest)).error === "notEnrolled");
    check("Remove from class ends the enrolment", said(await remove(s.mine.id, known)) === "removed" && (await prisma.enrollment.findUniqueOrThrow({ where: { id: row!.id } })).status === "REMOVED");
    check("…and only that one", (await prisma.enrollment.count({ where: { centerId: s.at.id, studentProfileId: known.id, status: "ACTIVE" } })) === 1);
    const kept = await prisma.payment.findUniqueOrThrow({ where: { id: paid.payment.id } });
    check("…past attendance and payments stay as they were", (await prisma.sessionAttendee.findUniqueOrThrow({ where: { id: attended.id } })).attendanceStatus === "PRESENT" && !kept.voided && !kept.refunded && kept.amount === 10_000);
    const gone = await notices(prisma, s.at.id, ["TEACHER_REMOVED_FROM_CLASS", "CLASS_REMOVED"]);
    check("…the Owner, the Manager and the student are told", sameJson(gone.map((item) => `${item.kind}:${item.userId}`).sort(), [`CLASS_REMOVED:${known.userId}`, `TEACHER_REMOVED_FROM_CLASS:${s.owner.id}`, `TEACHER_REMOVED_FROM_CLASS:${s.manager.id}`].sort()), JSON.stringify(gone));
    check("…twice is refused, and tells nobody again", (await remove(s.mine.id, known)).error === "notEnrolled" && (await notices(prisma, s.at.id, ["CLASS_REMOVED"])).length === 1);
    check("a page nobody may open any more leads back to the list, only for a student once in a class of theirs", (await onceEnrolledWithTeacher(prisma, s.at.id, s.teacher.id, known.id)) && !(await onceEnrolledWithTeacher(prisma, s.at.id, s.teacher.id, guest.id)));
    // FIX1, OLD -> NEW (D-BUG5-5): "a clash with the student's other classes is not asked" -> it is asked, for this
    // branch only. The other teacher's class meets on the same day at the same time.
    const asks = await add(known, known.studentCode);
    check("their other class at the same time is asked about first, without its name", asks.error === "gradeMismatch" && sameJson((asks.gradeWarning as { clashes?: unknown }).clashes, { named: [], unnamed: true }), JSON.stringify(asks));
    const back = await add(known, known.studentCode, inClass, { gradeDecision: "continue" });
    const again = await prisma.enrollment.findUniqueOrThrow({ where: { id: row!.id } });
    check("added again later, the same enrolment starts a new period", said(back) === "added" && again.status === "ACTIVE" && again.activeSince.getTime() > row!.activeSince.getTime());
  });
  await closeRealActions();
}

// ── check:teacher-portal — note 27 ──────────────────────────────────────────

export function sessionCutCases(check: Check): void {
  console.log("\nBUG5 (note 27): price, the branch's part and the teacher's part\n");
  const cut = { classGroupId: "c", centerShareType: null, centerShareValue: null, classGroup: { centerShareType: "PERCENTAGE" as const, centerShareValue: 30 } };
  const open = { ...cut, priceSnapshot: 9_999, status: "SCHEDULED", closedAt: null, rescheduledToId: null, attendees: [] };
  const paid = (centerShareSnapshot: number, more = {}) => ({ payments: [{ voided: false, refunded: false, priceSnapshot: 9_999, centerShareSnapshot, discountCenterPartSnapshot: 0, ...more }] });
  const closed = { ...open, status: "COMPLETED", closedAt: new Date() };
  const parts = (session: Parameters<typeof pricePerStudent>[0]) => {
    const answer = pricePerStudent(session);
    return answer && [answer.price, answer.centerShare, answer.teacherShare].join();
  };
  check("an open session: the cut the next payment freezes, one rounding, the parts add up to the price", parts(open) === "9999,3000,6999", String(parts(open)));
  check("…a session with its own cut uses that one", parts({ ...open, centerShareType: "FIXED", centerShareValue: 4_000 }) === "9999,4000,5999");
  check("a session that is over: only what its payments froze, whatever the class's cut is now", parts({ ...closed, attendees: [paid(2_500), paid(2_500)] }) === "9999,2500,7499");
  check("…at the full price, a discount apart", parts({ ...closed, attendees: [paid(2_000, { discountCenterPartSnapshot: 500 })] }) === "9999,2500,7499");
  check("…a voided or refunded payment says nothing", parts({ ...closed, attendees: [paid(1, { voided: true }), paid(2, { refunded: true }), paid(2_500)] }) === "9999,2500,7499");
  check("…and with no payment, or two different cuts, nothing is claimed", parts(closed) === null && parts({ ...closed, attendees: [paid(2_500), paid(3_000)] }) === null);

  const [teacherPage, branchPage] = ["app/[locale]/(teacher)/teacher/sessions/[id]/page.tsx", "app/[locale]/(center)/sessions/[id]/page.tsx"].map(code);
  check(
    "the teacher sees the parts with analytics.own.view, the branch's staff with center.profit.view",
    /ctxCan\(ctx, "analytics\.own\.view"\)[^;]{0,80}pricePerStudent\(/.test(teacherPage) && /center\.profit\.view/.test(branchPage) && /pricePerStudent\(/.test(branchPage),
  );
  const readers = sources("app").concat(sources("components")).filter((path) => /pricePerStudent|fields\.branchPart|fields\.yourPart/.test(code(path)));
  check("no assistant, student or parent page reads them", readers.length > 0 && readers.every((path) => /\((teacher|center)\)/.test(path)) && !readers.some((path) => /\((assistant|student|parent)\)/.test(path)), readers.join(", "));
}

// ── check:teacher-portal — note 32 ──────────────────────────────────────────

export function branchesPopUpCases(check: Check): void {
  console.log("\nBUG5 (note 32): a request from the Branches page opens a pop-up\n");
  const card = code("app/[locale]/(teacher)/teacher/centers/teach-at-center-card.tsx");
  const dialog = code("components/teacher/request-dialog.tsx");
  check("both requests open in the shared dialog, and the card keeps its size", /<ClassRequestDialog\b/.test(card) && /<SessionRequestDialog\b/.test(card) && !/col-span/.test(card) && !/<(Class|Session)RequestForm\b/.test(card));
  check("each keeps its own draft across a switch: one name per branch and kind", card.includes("draft={`request-class-${branch.id}`}") && card.includes("draft={`request-session-${branch.id}`}") && /draft=\{draft\}/.test(dialog));
}

// ── check:enrollment — note 25: staff's own rules ───────────────────────────

export async function teacherSeatCases(prisma: PrismaClient, check: Check): Promise<void> {
  console.log("\nBUG5 (note 25): seats, blocks and an ended class, as for staff\n");
  const actions = await realActions<StudentActions>(ACTIONS);
  await withFamilyWorld(prisma, "seats", async (w) => {
    const s = await schoolAt(prisma, w, "seats");
    signIn(s.teacher.id, s.at.id);
    const room = await prisma.room.create({ data: scopedData(s.at.id, { name: "Small", capacity: 2 }) });
    const small = await s.klass(s.teacher.id, { roomId: room.id });
    const [a, b, c, d] = [await s.student("A"), await s.student("B"), await s.student("C"), await s.student("D")];
    const add = (record: { id: string; studentCode: string }, place: { kind: "class" | "session"; id: string }) =>
      actions.addOwnStudentAction({}, post(place, s.at.id, { query: record.studentCode, studentProfileId: record.id }));
    const active = () => prisma.enrollment.count({ where: { centerId: s.at.id, classGroupId: small.id, status: "ACTIVE" } });
    const inSmall = { kind: "class", id: small.id } as const;
    check("the first seat", said(await add(a, inSmall)) === "added");
    const race = await Promise.all([add(b, inSmall), add(c, inSmall)]);
    check("two students at the same moment for the last seat: one is in, one is told the class is full", (await active()) === 2 && race.map(said).sort().join() === "added,classFull", race.map(said).join());
    const lesson = await s.session(small.id, s.teacher.id, 5, { roomId: room.id });
    check("a session with no seat left refuses a single booking", (await add(d, { kind: "session", id: lesson.id })).error === "sessionFull");
    const closet = await prisma.room.create({ data: scopedData(s.at.id, { name: "One chair", capacity: 1 }) });
    const hour = await s.session(null, s.teacher.id, 6, { title: "One seat", isManual: true, roomId: closet.id, centerShareType: "FIXED", centerShareValue: 2_500 });
    const oneSeat = [await add(a, { kind: "session", id: hour.id }), await add(b, { kind: "session", id: hour.id })].map(said).join();
    check("a one-time session counts its own seats", oneSeat === "added,sessionFull", oneSeat);
    check("a student already in the class has a place in its sessions", (await add(a, { kind: "session", id: lesson.id })).error === "alreadyEnrolled");

    const block = await prisma.studentBlock.create({ data: scopedData(s.at.id, { scope: "TEACHER" as const, refId: s.teacher.id, blockedUserId: d.userId }) });
    const open = await s.session(s.mine.id, s.teacher.id, 7);
    const blocked = [await add(d, { kind: "class", id: s.mine.id }), await add(d, { kind: "session", id: open.id })].map(said).join();
    check("a blocked student is added to neither", blocked === "studentBlocked,studentBlocked", blocked);
    await prisma.studentBlock.delete({ where: { id: block.id } });
    await prisma.studentProfile.update({ where: { id: d.id }, data: { active: false } });
    check("a student who is not active at the branch is added to neither", [await add(d, { kind: "class", id: s.mine.id }), await add(d, { kind: "session", id: open.id })].every((answer) => answer.error === "notFound"));
    await prisma.studentProfile.update({ where: { id: d.id }, data: { active: true } });
    await prisma.classGroup.update({ where: { id: s.mine.id }, data: { active: false } });
    const ended = [await add(d, { kind: "class", id: s.mine.id }), await add(d, { kind: "session", id: open.id })].map(said).join();
    check("an inactive class takes nobody", ended === "classInactive,sessionUnavailable", ended);
    check("a refused add leaves no enrolment, no booking and no notice", (await prisma.enrollment.count({ where: { centerId: s.at.id, studentProfileId: d.id } })) === 0 && (await prisma.sessionBooking.count({ where: { centerId: s.at.id, studentId: d.userId } })) === 0 && !(await notices(prisma, s.at.id, ["TEACHER_ADDED_TO_CLASS", "TEACHER_ADDED_TO_SESSION"])).some((item) => (item.payload as { studentProfileId?: string }).studentProfileId === d.id));
  });
  await closeRealActions();
}

// ── check:isolation — notes 25, 29 and 30 ───────────────────────────────────

export async function teacherReachIsolationCases(prisma: PrismaClient, check: Check): Promise<void> {
  console.log("\nBUG5: a teacher and a student reach one branch at a time\n");
  const actions = await realActions<StudentActions>(ACTIONS);
  await withFamilyWorld(prisma, "reach", async (w) => {
    const [here, there] = [await schoolAt(prisma, w, "here"), await schoolAt(prisma, w, "there")];
    // The same teacher teaches at both: even their own student of the other branch is not found here.
    await prisma.membership.create({ data: scopedData(there.at.id, { userId: here.teacher.id, role: "TEACHER" as const, joinedAt: new Date(), firstName: "Here", lastName: "Teacher" }) });
    const theirClass = await there.klass(here.teacher.id);
    const phone = await w.freePhone();
    const elsewhere = await there.student("Elsewhere", { phone });
    await there.enrol(elsewhere, theirClass.id);
    signIn(here.teacher.id, here.at.id);
    const place = { kind: "class", id: here.mine.id } as const;
    const find = (query: string) => actions.findOwnStudentAction({}, post(place, here.at.id, { query }));
    const nobody = { code: said(await find(String(randomInt(1e7, 1e8)))), empty: JSON.stringify((await find(String(randomInt(1e7, 1e8)))).students) };
    for (const [what, query] of [["code", elsewhere.studentCode], ["phone", phone], ["name", "Elsewhere"]] as const) {
      const answer = await find(query);
      check(`another branch's student is not found by ${what}, and the answer is the one for a number nobody has`, said(answer) === nobody.code && JSON.stringify(answer.students) === nobody.empty && answer.phoneHere === undefined, JSON.stringify(answer));
    }
    const add = (centerId: string, placeId: string, record: { id: string; studentCode: string }) =>
      actions.addOwnStudentAction({}, form({ locale: "en", centerId, placeKind: "class", placeId, query: record.studentCode, studentProfileId: record.id }));
    check("…nor added here by id with their real code", (await add(here.at.id, here.mine.id, elsewhere)).error === "notFound");
    check("a class of one branch is not found through the other", (await add(there.at.id, here.mine.id, elsewhere)).error === "notFound" && (await add(here.at.id, theirClass.id, elsewhere)).error === "notFound");
    signIn(here.colleague.id, here.at.id);
    check("a branch where they do not teach is refused", (await add(there.at.id, theirClass.id, elsewhere)).error === "forbidden");
    check("the reader itself is one branch's", (await findStudentsForTeacher(prisma, { centerId: here.at.id, teacherUserId: here.teacher.id }, { query: elsewhere.studentCode, place: { classGroupId: null, sessionId: null }, locale: "en" }))?.length === 0);

    // Note 29: a session is read through its own branch.
    const lesson = await there.session(theirClass.id, here.teacher.id, 2);
    const now = new Date();
    const reader = { studentProfileId: elsewhere.id, studentUserId: elsewhere.userId };
    check("a student opens their session at its own branch, and not through another branch's address", (await studentSessionAt(prisma, there.at.id, lesson.id, reader, now)) !== null && (await studentSessionAt(prisma, here.at.id, lesson.id, reader, now)) === null);
    const twin = await w.studentAt(here.at, { userId: elsewhere.userId });
    check("…nor with their record at another branch", (await studentSessionAt(prisma, there.at.id, lesson.id, { studentProfileId: twin.id }, now)) === null);
    // The rows it reads name the branch too, so no answer above shows this one alone.
    check("…and the session itself is looked for in that branch", /db\.session\.findFirst\(\{\s*where: scopedWhere\(centerId, \{ id: sessionId, AND: sessionPart\(reader\.onlyTeachers\) \}\)/.test(code("lib/db/student-session.ts")));

    // Note 30: a request is its own teacher's.
    const request = await prisma.changeRequest.create({ data: scopedData(there.at.id, { type: "CANCEL_SESSION" as const, status: "PENDING" as const, requestedBy: here.teacher.id, payload: { sessionId: lesson.id } }) });
    check("the Requested tab and the notice's page know a teacher's own requests only", (await ownRequestPlace(prisma, here.teacher.id, request.id))?.centerId === there.at.id && (await ownRequestPlace(prisma, here.colleague.id, request.id)) === null && (await ownSessionRequests(prisma, here.colleague.id)).length === 0 && (await ownSessionRequests(prisma, here.teacher.id, here.at.id)).length === 0);
  });
  await closeRealActions();
}

// ── check:security — note 25 ────────────────────────────────────────────────

/** Every repo file one file imports, by its own imports. */
function importsOf(path: string): string[] {
  const from = path.slice(0, path.lastIndexOf("/"));
  return [...code(path).matchAll(/from "([^"]+)"/g)]
    .map(([, spec]) => (spec.startsWith("@/") ? spec.slice(2) : spec.startsWith(".") ? join(from, spec).replaceAll("\\", "/") : null))
    .filter((spec): spec is string => spec !== null)
    .map((spec) => [spec, `${spec}.ts`, `${spec}.tsx`].find((file) => /\.tsx?$/.test(file) && existsSync(join(ROOT, file))) ?? spec);
}

export async function teacherReachSourceCases(prisma: PrismaClient, check: Check): Promise<void> {
  console.log("\nBUG5 (note 25): what a teacher's add can reach\n");
  // Names, not files: `lib/db/staff-add.ts` holds the desk's paid adds too, which a teacher's code never calls.
  const MONEY = /\b(recordPayment|recordPaymentWithWorkbooks|voidPayment\w*|refund\w*|correctPaymentMethod|createSettlement|payTeacher\w*|sellWorkbook|sellSessionWorkbooks\w*|createExpense|setSessionDiscount\w*|changeSessionHours|createAttendance|recheckInAttendee|changeAttendanceStatus|checkIn\w+|checkInDropIn\w*)\b/;
  const own = [ACTIONS, MODULE, "lib/validation/teacher-students.ts", "components/teacher/add-own-student.tsx", "app/[locale]/(teacher)/teacher/students/[id]/remove-from-class.tsx"];
  const used = own.filter((path) => MONEY.test(code(path)));
  check("none of it names a writer of money or attendance", used.length === 0, used.join(", "));
  const bodies = ["addStudentToOwnPlace", "removeStudentFromOwnClass", "teacherBookSession", "enrolStudent"].map((name) => {
    const file = [MODULE, "lib/db/session-bookings.ts", "lib/db/staff-add.ts"].find((path) => code(path).includes(`export async function ${name}(`));
    const source = file ? code(file) : "";
    const start = source.indexOf(`export async function ${name}(`);
    return { name, body: start < 0 ? "" : source.slice(start, source.indexOf("\nexport ", start + 1) < 0 ? undefined : source.indexOf("\nexport ", start + 1)) };
  });
  check("…nor do the writers it calls", bodies.every(({ body }) => body.length > 0 && !MONEY.test(body) && !/\.payment\.|\.sessionAttendee\.(create|update|upsert)/.test(body)), bodies.filter(({ body }) => !body || MONEY.test(body)).map(({ name }) => name).join(", "));
  const pages = sources("app/[locale]/(teacher)/teacher").filter((path) => !path.includes("/workspaces/"));
  const moneyFiles = pages.filter((path) => /\b(recordPayment|voidPayment|refundPayment|sellWorkbook)\b/.test(code(path)));
  check("no page or action of a teacher at a branch calls one either", moneyFiles.length === 0, moneyFiles.join(", "));
  check("the actions reach the database through the branch's own writers", ["lib/db/teacher-students.ts", "lib/db/student-writes.ts", "lib/db/staff-add.ts"].every((path) => importsOf(ACTIONS).includes(path)) && !/prisma\.\w+\.(create|update|upsert|delete)/.test(code(ACTIONS)));

  const source = code(ACTIONS);
  const exported = [...source.matchAll(/export async function (\w+)\(/g)].map(([, name]) => name);
  const each = exported.map((name) => source.slice(source.indexOf(`export async function ${name}(`)).split("\nexport ")[0]);
  check("every action resolves the branch and the permission, and counts against a limit", exported.length === 4 && each.every((body) => /teacherBranchContext\(parsed\.data\.centerId\);\s*if \(!ctx \|\| !ctxCan\(ctx, "student\.manage\.own"\)\) return FORBIDDEN;/.test(body) && /mayChange\(|teacherStudentLookupPerUser/.test(body)));

  // Rate limits, by direct call: the codes of a branch cannot be tried one by one.
  const actions = await realActions<StudentActions>(ACTIONS);
  await withFamilyWorld(prisma, "limits", async (w) => {
    const s = await schoolAt(prisma, w, "limits");
    signIn(s.teacher.id, s.at.id);
    const place = { kind: "class", id: s.mine.id } as const;
    const bucket = async (name: string, left: number, max: number) => {
      const rows = await prisma.rateLimitBucket.findMany({ where: { key: { contains: s.teacher.id } } });
      const row = rows.find((item) => item.key.includes(name));
      if (!row) throw new Error(`fixture: no bucket for ${name} in ${rows.map((item) => item.key).join(", ")}`);
      await prisma.rateLimitBucket.update({ where: { key: row.key }, data: { count: max - left } });
    };
    const lookup = () => actions.findOwnStudentAction({}, post(place, s.at.id, { query: "55555555" }));
    check("a whole-number lookup is limited, for each teacher", said(await lookup()) === "found");
    await bucket("teacherStudentLookupPerUser", 1, LIMITS.teacherStudentLookupPerUser.default);
    const tail = [said(await lookup()), said(await lookup())].join();
    check("…the one past the limit is refused", tail === "found,rateLimited", tail);
    check("…and a name of a student they teach still finds", said(await actions.findOwnStudentAction({}, post(place, s.at.id, { query: "Someone" }))) === "found");
    const kid = await s.student("Kid");
    await actions.removeOwnStudentAction({}, form({ locale: "en", centerId: s.at.id, classGroupId: s.mine.id, studentProfileId: kid.id }));
    await bucket("teacherStudentChangePerUser", 0, LIMITS.teacherStudentChangePerUser.default);
    const refused = [
      said(await actions.addOwnStudentAction({}, post(place, s.at.id, { query: kid.studentCode, studentProfileId: kid.id }))),
      said(await actions.removeOwnStudentAction({}, form({ locale: "en", centerId: s.at.id, classGroupId: s.mine.id, studentProfileId: kid.id }))),
      said(await actions.registerOwnStudentAction({}, post(place, s.at.id, { firstName: "New", lastName: "Kid", firstNameAr: "طالب", lastNameAr: "جديد", phone: await w.freePhone(), gradeId: "x", educationSystemId: "x", mutationId: randomUUID() }))),
    ].join();
    check("adding, registering and removing share one limit", refused === "rateLimited,rateLimited,rateLimited" && (await prisma.enrollment.count({ where: { centerId: s.at.id } })) === 0, refused);
  });
  await closeRealActions();
}

// ── check:student-portal — notes 28 and 29 ──────────────────────────────────

const isDetail = (answer: Awaited<ReturnType<typeof studentSessionAt>>): answer is StudentSessionDetail => answer !== null && !("movedTo" in answer);
const SECRET = "internal: owes two sessions";

export async function studentSessionCases(prisma: PrismaClient, check: Check): Promise<void> {
  console.log("\nBUG5 (note 29): a student opens one of their sessions\n");
  await withFamilyWorld(prisma, "open", async (w) => {
    const s = await schoolAt(prisma, w, "open");
    const room = await prisma.room.create({ data: scopedData(s.at.id, { name: "Hall 3", capacity: 30 }) });
    const [mona, omar] = [await s.student("Mona"), await s.student("Omar")];
    await s.enrol(mona, s.mine.id, dayOf(-10));
    await s.enrol(omar, s.mine.id, dayOf(-10));
    const now = new Date();
    const as = (record: { id: string; userId: string }): SessionReader => ({ studentProfileId: record.id, studentUserId: record.userId });
    const open = (sessionId: string, record: { id: string; userId: string }, at = now) => studentSessionAt(prisma, s.at.id, sessionId, as(record), at);

    const next = await s.session(s.mine.id, s.teacher.id, 3, { roomId: room.id, studentNote: "Bring a ruler", description: SECRET });
    const upcoming = await open(next.id, mona);
    check(
      "a session to come: its day, time, room, teacher and the note for students; not marked yet",
      isDetail(upcoming) && dateKey(upcoming.date) === dateKey(next.date) && upcoming.startTime === "16:00" && upcoming.roomName === "Hall 3" && upcoming.teacherId === s.teacher.id && upcoming.note === "Bring a ruler" && upcoming.status === "NOT_MARKED" && upcoming.phase === "UPCOMING" && upcoming.place === "ENROLLED" && upcoming.checkedInAt === null,
      JSON.stringify(upcoming),
    );

    const done = await s.session(s.mine.id, s.teacher.id, -3, { description: SECRET });
    const [monaRow, omarRow] = [
      await createAttendance(prisma, { centerId: s.at.id, sessionId: done.id, studentProfileId: mona.id, enrollmentId: null, isDropIn: false, recordedBy: s.owner.id }, { historicalBackfill: true, status: "LATE" }),
      await createAttendance(prisma, { centerId: s.at.id, sessionId: done.id, studentProfileId: omar.id, enrollmentId: null, isDropIn: false, recordedBy: s.owner.id }, { historicalBackfill: true, status: "PRESENT" }),
    ];
    const arrived = zonedDateTimeToUtc(dateKey(done.date), 16 * 60 + 20, TZ);
    await prisma.sessionAttendee.updateMany({ where: { id: { in: [monaRow.id, omarRow.id] } }, data: { recordedAt: arrived, createdAt: arrived } });
    await ensureDefaultPaymentMethods(prisma, s.at.id);
    const [method] = await listActivePaymentMethods(prisma, s.at.id);
    const paid = await prisma.$transaction((tx) => recordPayment(tx, s.at.id, omarRow.id, method.id, s.owner.id, { historicalBackfill: true }));
    if (!paid.ok) throw new Error("fixture: payment");
    await prisma.session.update({ where: { id: done.id }, data: { closedAt: new Date(arrived.getTime() + 2 * 3_600_000), status: "COMPLETED" } });
    // Omar's own correction: his arrival, never Mona's.
    await prisma.sessionAttendanceChange.create({ data: scopedData(s.at.id, { sessionId: done.id, studentProfileId: omar.id, fromStatus: "ABSENT" as const, toStatus: "PRESENT" as const, changedAt: new Date(arrived.getTime() + 60_000), changedBy: s.owner.id }) });
    const past = await open(done.id, mona);
    const omars = await open(done.id, omar);
    const outsider = await s.student("Outsider");
    check("two students of one session each read their own status and time; a student who was not in it reads nothing", isDetail(past) && isDetail(omars) && past.status === "LATE" && omars.status === "PRESENT" && omars.checkedInAt?.getTime() === arrived.getTime() + 60_000 && past.checkedInAt?.getTime() === arrived.getTime() && (await open(done.id, outsider)) === null, JSON.stringify([past, omars]));
    check("a session that is over: their own status and the time they checked in", isDetail(past) && past.status === "LATE" && past.checkedInAt?.getTime() === arrived.getTime() && past.phase === "ENDED", JSON.stringify(past));
    const ownMoney = await Promise.all([mona, omar].map((record) => childSessionPayments(prisma, s.at.id, record.id, [done.id], null)));
    check("…and what they paid: their own payment, never a classmate's", ownMoney[0].size === 0 && sameJson(ownMoney[1].get(done.id), { amount: 10_000, state: "PAID" }));
    const text = JSON.stringify([upcoming, past]);
    check("nothing about anyone else, never the note for the branch, never a price or a cut", !text.includes("Omar") && !text.includes(omar.id) && !text.includes("internal") && !/price|share|discount|amount|description/i.test(text), text.match(/price|share|discount|amount|description|Omar|internal/i)?.[0]);

    // ── What the clock says after a correction ──
    const at = (minutes: number) => new Date(arrived.getTime() + minutes * 60_000);
    const change = (fromStatus: "PRESENT" | "LATE" | "ABSENT", toStatus: "PRESENT" | "LATE" | "ABSENT", minutes: number) => ({ fromStatus, toStatus, changedAt: at(minutes) });
    const row = (attendanceStatus: "PRESENT" | "LATE" | "ABSENT", recorded: number) => ({ attendanceStatus, createdAt: at(0), recordedAt: at(recorded) });
    check(
      "the check-in time is the arrival: kept when Present becomes Late, new after a check-in was undone, none for an absence",
      checkInTime(row("LATE", 0), [])?.getTime() === at(0).getTime() &&
        checkInTime(row("LATE", 30), [change("PRESENT", "LATE", 30)])?.getTime() === at(0).getTime() &&
        checkInTime(row("LATE", 50), [change("PRESENT", "ABSENT", 10), change("ABSENT", "PRESENT", 40), change("PRESENT", "LATE", 50)])?.getTime() === at(40).getTime() &&
        checkInTime(row("ABSENT", 10), [change("PRESENT", "ABSENT", 10)]) === null,
    );
    const live = await s.session(s.mine.id, s.teacher.id, 0, { startTime: "00:00", endTime: "23:59" });
    const inside = zonedDateTimeToUtc(dateKey(live.date), 12 * 60, TZ);
    const here = await createAttendance(prisma, { centerId: s.at.id, sessionId: live.id, studentProfileId: mona.id, enrollmentId: null, isDropIn: false, recordedBy: s.owner.id }, { historicalBackfill: true, status: "PRESENT" });
    const undone = await changeAttendanceStatus(prisma, { centerId: s.at.id, attendeeId: here.id, status: "ABSENT", changedBy: s.owner.id, reason: "wrong student", mayVoidPayment: true }, { historicalBackfill: true });
    const liveSeen = await open(live.id, mona, inside);
    check("on a live session a mark taken back reads Not marked yet, never Absent (T5)", undone.ok && isDetail(liveSeen) && liveSeen.phase === "LIVE" && liveSeen.status === "NOT_MARKED" && liveSeen.checkedInAt === null, JSON.stringify(liveSeen));
    const added = await s.session(s.mine.id, s.teacher.id, -4, { backdatedAt: now, isManual: true });
    await createAttendance(prisma, { centerId: s.at.id, sessionId: added.id, studentProfileId: mona.id, enrollmentId: null, isDropIn: false, recordedBy: s.owner.id }, { historicalBackfill: true, status: "PRESENT" });
    const backdated = await open(added.id, mona);
    check("a session added after its day claims no check-in time", isDetail(backdated) && backdated.status === "PRESENT" && backdated.checkedInAt === null);

    // ── Whose sessions ──
    const theirs = await s.session(s.theirs.id, s.colleague.id, 3);
    const early = await s.session(s.mine.id, s.teacher.id, -15);
    check("another class's session is not found", (await open(theirs.id, mona)) === null);
    check("…nor one of their class from before they joined", (await open(early.id, mona)) === null);
    check("…nor any session, for somebody with no record here", (await studentSessionAt(prisma, s.at.id, next.id, { studentProfileId: null, studentUserId: (await w.person("stranger")).id }, now)) === null);
    const guest = await s.student("Guest");
    check("…nor by a student of the branch who is not in it", (await open(next.id, guest)) === null);
    const booking = await prisma.sessionBooking.create({ data: scopedData(s.at.id, { sessionId: next.id, studentId: guest.userId, status: "PENDING" as const }) });
    const requested = await open(next.id, guest);
    check("a session they asked for opens, as Requested", isDetail(requested) && requested.place === "REQUESTED");
    check("…also before the branch has any record of them", isDetail(await studentSessionAt(prisma, s.at.id, next.id, { studentProfileId: null, studentUserId: guest.userId }, now)));
    await prisma.sessionBooking.update({ where: { id: booking.id }, data: { status: "CONFIRMED" } });
    const booked = await open(next.id, guest);
    check("…once confirmed, as One session only", isDetail(booked) && booked.place === "ONE_SESSION");
    await prisma.sessionBooking.update({ where: { id: booking.id }, data: { status: "CANCELLED", cancelReason: "STUDENT", cancelledAt: now } });
    check("…and once cancelled, no more", (await open(next.id, guest)) === null);
    await prisma.enrollment.updateMany({ where: { centerId: s.at.id, studentProfileId: mona.id }, data: { status: "REMOVED" } });
    check("after leaving the class, what they attended stays open and what is to come does not", isDetail(await open(done.id, mona)) && (await open(next.id, mona)) === null);
    await prisma.enrollment.updateMany({ where: { centerId: s.at.id, studentProfileId: mona.id }, data: { status: "ACTIVE", activeSince: dayOf(-10) } });

    const moved = await s.session(s.mine.id, s.teacher.id, 8);
    await prisma.session.update({ where: { id: next.id }, data: { rescheduledToId: moved.id, status: "CANCELLED" } });
    const redirected = await open(next.id, mona);
    check("a moved session leads to its new time, only for whoever could open it", redirected !== null && "movedTo" in redirected && redirected.movedTo === moved.id && (await open(next.id, guest)) === null);
    const off = await s.session(s.mine.id, s.teacher.id, 6, { status: "CANCELLED" });
    const cancelled = await open(off.id, mona);
    check("a cancelled session says so, with no status", isDetail(cancelled) && cancelled.cancelled && cancelled.status === null);

    // ── A private class ──
    const workspace = await w.place("open-ws", { workspace: true });
    const wsTeacher = await w.person("ws-teacher");
    const pupil = await w.studentAt(workspace, { userId: mona.userId });
    const wsRoom = await prisma.room.create({ data: scopedData(workspace.id, { name: "Internal", capacity: 0 }) });
    const wsClass = await prisma.classGroup.create({ data: scopedData(workspace.id, { startDate: dayOf(-30), endDate: dayOf(60), teacherId: wsTeacher.id, price: 10_000, centerShareType: "PERCENTAGE", centerShareValue: 0, roomId: wsRoom.id }) });
    await prisma.enrollment.create({ data: scopedData(workspace.id, { classGroupId: wsClass.id, studentProfileId: pupil.id, status: "ACTIVE", activeSince: dayOf(-20) }) });
    const wsSession = await prisma.session.create({ data: scopedData(workspace.id, { classGroupId: wsClass.id, teacherId: wsTeacher.id, date: dayOf(2), startTime: "10:00", endTime: "11:00", priceSnapshot: 10_000 }) });
    const priv = await studentSessionAt(prisma, workspace.id, wsSession.id, { studentProfileId: pupil.id, studentUserId: mona.userId }, now);
    check("a private class's session opens without its internal room (D-W38)", isDetail(priv) && priv.privateClass && priv.roomName === null);
  });

  const page = code("app/[locale]/(student)/student/sessions/[centerId]/[sessionId]/page.tsx");
  check("…and shows the student no money there (D-W40)", /const showMoney = !detail\.privateClass;/.test(page) && /showMoney && studentProfileId \? childSessionPayments/.test(page));
  check("the student's page reads their own record and their own booking, never an id from the address", /studentBranches\(session\.user\.id\)/.test(page) && /studentUserId: session\.user\.id/.test(page) && /if \(!detail\) notFound\(\)/.test(page));
  const reader = code("lib/db/student-session.ts");
  check("the reader's select names neither the branch's note nor a price, a cut or a discount", !/\b(description|priceSnapshot|centerShare\w*|teacherShare\w*|discount\w*|payments)\b/.test(reader));
  const opens = ["app/[locale]/(student)/student/schedule/page.tsx", "app/[locale]/(student)/student/calendar/page.tsx", "app/[locale]/(student)/student/classes/[centerId]/[classId]/page.tsx"];
  check("the schedule, the calendar and the class page all lead to it", opens.every((path) => /ROUTES\.studentSession\(/.test(code(path))));
  check("a calendar row with a button links by its title, so no button sits inside a link", /const wholeRow = Boolean\(entry\.href\) && !entry\.actions;/.test(code("components/shared/session-calendar.tsx")));
}

export function sessionNoteReaderCases(check: Check): void {
  console.log("\nBUG5 (note 28): the branch reads both notes, the teacher writes them\n");
  const writers = sources("app").concat(sources("components")).filter((path) => /\b(setSessionStudentNote|setOwnSessionNote|setSessionNote|updateSessionNotes?)\b/.test(code(path)));
  check("no branch page or action writes a note", writers.length > 0 && writers.every((path) => !path.includes("(center)")) && !existsSync(join(ROOT, "app/[locale]/(center)/sessions/student-note-actions.ts")), writers.join(", "));
  const page = code("app/[locale]/(center)/sessions/[id]/page.tsx");
  const card = code("components/center/session-notes-card.tsx");
  check("the branch's session page shows both notes, read only", /<SessionNotesCard\b/.test(page) && /studentNote/.test(page) && /description/.test(page) && !/<(form|textarea|Textarea|input|Input)\b/.test(card) && !/"use client"/.test(read("components/center/session-notes-card.tsx")));
  check("the writer knows a teacher and a co-teacher assistant, nobody else", !/STAFF/.test(code("lib/db/session-notes.ts")));
}

// ── check:parent — note 29 ──────────────────────────────────────────────────

export async function parentSessionCases(prisma: PrismaClient, check: Check): Promise<void> {
  console.log("\nBUG5 (note 29): a parent opens a child's session only where GO3B lets them\n");
  await withFamilyWorld(prisma, "psession", async (w) => {
    const [a, b] = [await schoolAt(prisma, w, "a"), await schoolAt(prisma, w, "b")];
    const child = await w.person("child", { first: "Lina" });
    const at = async (s: School) => {
      const record = await w.studentAt(s.at, { userId: child.id });
      await s.enrol(record, s.mine.id);
      return { record, session: await s.session(s.mine.id, s.teacher.id, 2, { studentNote: `Note ${s.at.tag}`, description: SECRET }) };
    };
    const [inA, inB] = [await at(a), await at(b)];
    const parent = await w.person("mother", { intent: "PARENT" });
    const now = new Date();
    /** What the page does: the record in the address must be one of this parent's own, then the session is read through it. */
    const opens = async (record: StudentRecord, place: Place, sessionId: string) => {
      const option = (await w.visible(parent)).find((profile) => profile.id === record.id);
      if (!option) return null;
      return studentSessionAt(prisma, option.centerId, sessionId, { studentProfileId: option.id }, now).then((answer) => (option.centerId === place.id ? answer : null));
    };
    check("before any link, neither session opens", (await opens(inA.record, a.at, inA.session.id)) === null && (await opens(inB.record, b.at, inB.session.id)) === null);
    const accepted = await w.accept(parent, await w.codeFrom(a.at, inA.record, a.owner));
    if (!accepted.ok) throw new Error(`fixture: code ${accepted.error}`);
    const seen = await opens(inA.record, a.at, inA.session.id);
    check("one branch's code opens that branch's session, with the note for students and never the branch's", isDetail(seen) && seen.note === "Note a" && !JSON.stringify(seen).includes("internal"), JSON.stringify(seen));
    check("…and the other branch's stays closed, by its own record and through this one", (await opens(inB.record, b.at, inB.session.id)) === null && (await studentSessionAt(prisma, a.at.id, inB.session.id, { studentProfileId: inA.record.id }, now)) === null);
    const sibling = await a.student("Sibling");
    await a.enrol(sibling, a.mine.id);
    check("a classmate's record in the address opens nothing", (await opens({ id: sibling.id, userId: sibling.userId, centerId: a.at.id }, a.at, inA.session.id)) === null);
    const booked = await a.session(a.theirs.id, a.colleague.id, 4);
    await prisma.sessionBooking.create({ data: scopedData(a.at.id, { sessionId: booked.id, studentId: child.id, status: "CONFIRMED" as const }) });
    const once = await opens(inA.record, a.at, booked.id);
    check("a single session the child booked opens too", isDetail(once) && once.place === "ONE_SESSION");
    await w.remove(a.at, inA.record, parent, a.owner);
    check("removed by the branch, the session is not found any more", (await opens(inA.record, a.at, inA.session.id)) === null && (await activeChildLinks(prisma, parent.id)).every((link) => link.studentUser.studentProfiles.length === 0));
  });
  const page = code("app/[locale]/(parent)/parent/sessions/[sessionId]/page.tsx");
  check(
    "the page takes the child from the parent's own list, exactly, and never falls back to another",
    /requireParentUser\(\)/.test(page) && /session\.children\.find\(\(option\) => option\.studentProfileId === child\?\.trim\(\)\);\s*if \(!selected\) return notFound\(\);/.test(page) && !/children\[0\]/.test(page),
  );
  check("the parent's schedule, calendar and class page lead to it", ["page.tsx", "calendar/page.tsx", "classes/[classId]/page.tsx"].every((path) => /ROUTES\.parentSession\(/.test(code(`app/[locale]/(parent)/parent/${path}`))));
  check("one view for both, and nothing in it posts", !/<form|action=/.test(code("components/student/session-detail.tsx")));
}

// ── check:approvals — notes 30 and 31 ───────────────────────────────────────

export async function requestAnswerCases(prisma: PrismaClient, check: Check): Promise<void> {
  console.log("\nBUG5 (notes 30, 31): whoever asked is told, and sees their session requests\n");
  await withFamilyWorld(prisma, "answers", async (w) => {
    const s = await schoolAt(prisma, w, "answers");
    await prisma.centerSettings.update({ where: { centerId: s.at.id }, data: { timezone: TZ } });
    const room = await prisma.room.create({ data: scopedData(s.at.id, { name: "Hall", capacity: 40 }) });
    await prisma.classGroup.update({ where: { id: s.mine.id }, data: { roomId: room.id } });
    const all = () => true;
    const options = { can: all, actorUserId: s.manager.id };
    const ask = (type: "NEW_CLASS" | "NEW_SESSION" | "RESCHEDULE_SESSION" | "CANCEL_SESSION" | "END_CLASS", payload: Prisma.InputJsonObject = {}, requestedBy = s.teacher.id) =>
      prisma.changeRequest.create({ data: scopedData(s.at.id, { type, status: "PENDING" as const, requestedBy, payload }) });
    const told = async (requestId: string) =>
      (await prisma.notification.findMany({ where: { centerId: s.at.id, kind: { in: ["REQUEST_APPROVED", "REQUEST_DECLINED"] } } }))
        .filter((item) => (item.payload as { requestId?: string }).requestId === requestId)
        .map((item) => `${item.kind}:${item.userId === s.teacher.id ? "teacher" : "other"}:${Object.keys(item.payload as object).join("+")}`)
        .join();

    for (const type of ["NEW_CLASS", "NEW_SESSION", "RESCHEDULE_SESSION", "CANCEL_SESSION", "END_CLASS"] as const) {
      const request = await ask(type);
      const declined = await declineTeacherRequest(prisma, s.at.id, request.id, { actorUserId: s.manager.id, block: false });
      check(`${type}: declined, the teacher is told once, by id only`, declined.ok && (await told(request.id)) === "REQUEST_DECLINED:teacher:requestId", await told(request.id));
    }

    const study = { subjectId: null, gradeId: null, educationSystemId: null };
    const about = { ...study, note: null, contactPhone: null };
    const cut = { centerShareType: "PERCENTAGE" as const, centerShareValue: 20 };
    const strict = { ...options, confirmConflicts: false };
    const slots = [{ dayOfWeek: 6, startTime: "08:00", endTime: "09:00" }];
    const settings = { lateThresholdMinutes: 10, requiresConfirmation: false };
    const newClass = await ask("NEW_CLASS", classRequestPayload({ ...about, ...settings, sessionBookingMode: null, slots, startDate: dateKey(dayOf(1)), endDate: dateKey(dayOf(30)), proposedPrice: 12_000 }) as never);
    const opened = await approveClassRequest(prisma, s.at.id, newClass.id, { ...study, ...settings, ...cut, slots, startDate: dayOf(1), endDate: dayOf(30), roomId: room.id, extraRoomIds: [], price: 12_000, acceptsNewStudents: true }, strict);
    check("NEW_CLASS: approved, the teacher is told once", opened.ok && (await told(newClass.id)) === "REQUEST_APPROVED:teacher:requestId", JSON.stringify(opened));
    const oneTime = (day: number) => sessionRequestPayload({ ...about, classGroupId: null, title: "Extra", proposedPrice: 8_000, date: dateKey(dayOf(day)), startTime: "10:00", endTime: "11:00", preferredRoomId: null, kind: "REGULAR" }) as never;
    const answer = (day: number, price: number) => ({ roomId: room.id, extraRoomIds: [], date: dayOf(day), startTime: "10:00", endTime: "11:00", oneOff: { title: "Extra", subjectId: null, gradeId: null, price, ...cut } });
    const newSession = await ask("NEW_SESSION", oneTime(3));
    const held = await approveSessionRequest(prisma, s.at.id, newSession.id, answer(3, 8_000), strict);
    check("NEW_SESSION: approved, the teacher is told once", held.ok && (await told(newSession.id)) === "REQUEST_APPROVED:teacher:requestId", JSON.stringify(held));
    const changedOne = await ask("NEW_SESSION", oneTime(4));
    const sent = await answerSessionRequest(prisma, s.at.id, changedOne.id, answer(4, 9_000), strict);
    const accepted = await acceptOffer(prisma, { centerId: s.at.id, requestId: changedOne.id, teacherUserId: s.teacher.id, locale: "en" });
    check("the branch's version, accepted by the teacher: they are not told their own answer", sent.ok && accepted.ok && (await told(changedOne.id)) === "", JSON.stringify([sent, accepted]));

    const lesson = await s.session(s.mine.id, s.teacher.id, 5);
    const other = await s.session(s.mine.id, s.teacher.id, 9);
    const cancel = await ask("CANCEL_SESSION", { sessionId: lesson.id, reason: "Travelling" });
    const cancelled = await approveCancelRequest(prisma, s.at.id, cancel.id, options);
    check("CANCEL_SESSION: approved, the teacher is told once", cancelled.ok && (await told(cancel.id)) === "REQUEST_APPROVED:teacher:requestId", JSON.stringify(cancelled));
    const times = { startTime: "12:00", endTime: "14:00" };
    const move = await ask("RESCHEDULE_SESSION", { sessionId: other.id, date: dateKey(dayOf(10)), ...times });
    const moved = await approveRescheduleRequest(prisma, s.at.id, move.id, { ...times, date: dayOf(10), roomId: null, extraRoomIds: [] } as never, { ...options, confirmConflicts: true, conflictPolicy: "WARN" as never });
    check("RESCHEDULE_SESSION: approved, the teacher is told once", moved.ok && (await told(move.id)) === "REQUEST_APPROVED:teacher:requestId", JSON.stringify(moved));
    const end = await ask("END_CLASS", { classGroupId: s.mine.id, lastDate: dateKey(dayOf(20)) });
    const ended = await approveEndClassRequest(prisma, s.at.id, end.id, options);
    check("END_CLASS: approved, the teacher is told once", ended.ok && (await told(end.id)) === "REQUEST_APPROVED:teacher:requestId", JSON.stringify(ended));
    const twice = await declineTeacherRequest(prisma, s.at.id, end.id, { actorUserId: s.manager.id, block: false });
    check("a request already answered is not answered, or told, again", !twice.ok && (await told(end.id)) === "REQUEST_APPROVED:teacher:requestId");

    // ── Note 30 ──
    const waiting = await ask("NEW_SESSION");
    const offered = await ask("RESCHEDULE_SESSION");
    await prisma.changeRequest.update({ where: { id: offered.id }, data: { status: "AWAITING_TEACHER", counterPayload: {}, counterBy: s.manager.id, counterAt: new Date(), confirmBy: new Date(Date.now() + DAY) } });
    await ask("CANCEL_SESSION", {}, s.colleague.id);
    const list = await ownSessionRequests(prisma, s.teacher.id);
    const types = new Set(list.map((item) => item.type));
    check("Requested lists the teacher's own session requests in every state, the branch's change to answer first", list[0]?.id === offered.id && list.some((item) => item.id === waiting.id) && ["APPROVED", "DECLINED", "PENDING", "AWAITING_TEACHER"].every((status) => list.some((item) => item.status === status)) && !types.has("NEW_CLASS") && !types.has("END_CLASS") && list.every((item) => item.requestedBy === undefined || item.requestedBy === s.teacher.id), JSON.stringify(list.map((item) => [item.type, item.status])));
    check("…and the tab counts the ones still open", (await countWaitingSessionRequests(prisma, s.teacher.id)) === 2);
    check("the Approvals page still lists every request that waits", (await ownPendingRequests(prisma, s.teacher.id)).some((item) => item.id === waiting.id));
  });

  const approvals = code("lib/db/approvals.ts");
  const answers = approvals.split(/\nexport async function /).slice(1).filter((body) => /status: "?(APPROVED|DECLINED|decision)"?/.test(body) || /status: decision/.test(body));
  check("every writer of an answer in lib/db/approvals.ts tells whoever asked", answers.length >= 3 && answers.every((body) => /notifyRequestAnswered\(|markApproved\(/.test(body)), answers.filter((body) => !/notifyRequestAnswered\(|markApproved\(/.test(body)).map((body) => body.slice(0, 40)).join(", "));
  check("a version the teacher accepted themselves is not told to them", /if \(stage\.kind === "approve"\) await notifyRequestAnswered\(/.test(approvals));
  const students = [["lib/db/reservations.ts", "notifyReservationResolved"], ["lib/db/session-bookings.ts", "notifyBookingResolved"]] as const;
  check("a student's class request, single session and revision already tell the student", students.every(([, name]) => sources("lib").concat(sources("app")).some((path) => code(path).includes(`${name}(`))));
  const tab = code("app/[locale]/(teacher)/teacher/sessions/page.tsx");
  check("the Sessions page has the Requested tab: expired on read, then listed, with Withdraw and the answer", /ownSessionRequests\(/.test(tab) && /expireOwnOffers\(/.test(tab) && /<SessionRequests\b/.test(tab) && /<OfferAnswer\b/.test(code("components/teacher/session-requests.tsx")) && /<WithdrawRequestButton\b/.test(code("components/teacher/session-requests.tsx")));
}

// ── check:assistants — notes 25, 27 and 28 ──────────────────────────────────

export function assistantCases(check: Check): void {
  console.log("\nBUG5: what an assistant is not given\n");
  const files = sources("app/[locale]/(assistant)");
  const reach = files.filter((path) => /manage-actions|teacher-students|AddOwnStudent|RemoveFromClass|student\.manage\.own/.test(code(path)));
  check("no assistant page adds or removes a branch's student", files.length > 0 && reach.length === 0, reach.join(", "));
  check("the assistant's rights have no such right", !read("lib/assistant-catalog.ts").includes("student.manage"));
  // Overview and Earnings are the teacher's own totals, for whoever holds those rights (D-W41): not a session's price.
  const cut = files.filter((path) => /pricePerStudent|centerShare|teacherShare|branchPart|yourPart/.test(code(path)) && !/\/(earnings|overview)\//.test(path));
  check("no assistant page of a class or a session shows the cut", cut.length === 0, cut.join(", "));
}

// ── check:parent — a private class's room (28 Dec 2026, the founder's decision) ──

/**
 * One student at one place with **two rooms**: a class whose sessions take its
 * room (one past and paid, one to come) or have their own, and a session of
 * another class that they only booked. `workspace`: a teacher's private one.
 * Used by `parentRoomCases` and FIX1's `studentRoomCases`.
 */
export async function studyWithRooms(prisma: PrismaClient, w: FamilyWorld, child: { id: string }, tag: string, workspace: boolean) {
  const at = await w.place(tag, { workspace });
  await prisma.centerSettings.upsert({ where: { centerId: at.id }, update: { timezone: TZ }, create: { centerId: at.id, timezone: TZ } });
  const [desk, teacher] = [await w.staff(at, "OWNER"), await w.staff(at, "TEACHER")];
  const record = await w.studentAt(at, { userId: child.id });
  const subjectName = `${w.run} ${tag} subject`;
  const subject = await prisma.catalogSubject.create({ data: { nameEn: subjectName, nameAr: `${subjectName} عربي` } });
  // Two rooms: a session takes its class's room, or has its own.
  const [ofClass, own] = await Promise.all(["Alpha", "Beta"].map((name) => prisma.room.create({ data: scopedData(at.id, { name: `Room${name}-${w.run}-${tag}`, capacity: 0 }) })));
  const klass = () =>
    prisma.classGroup.create({
      data: scopedData(at.id, {
        startDate: dayOf(-30), endDate: dayOf(120), teacherId: teacher.id, subjectId: subject.id, price: 12_300, roomId: ofClass!.id,
        ...(workspace ? { centerShareType: "PERCENTAGE" as const, centerShareValue: 0 } : { centerShareType: "FIXED" as const, centerShareValue: 2_500 }),
      }),
    });
  const [mine, other] = [await klass(), await klass()];
  await prisma.enrollment.create({ data: scopedData(at.id, { classGroupId: mine.id, studentProfileId: record.id, status: "ACTIVE" as const, enrolledAt: dayOf(-20), activeSince: dayOf(-20) }) });
  const session = (classGroupId: string, offset: number, more: Partial<Prisma.SessionUncheckedCreateInput> = {}) =>
    prisma.session.create({ data: scopedData(at.id, { classGroupId, teacherId: teacher.id, date: dayOf(offset), startTime: "16:00", endTime: "18:00", timezone: TZ, priceSnapshot: 12_300, ...more }) });
  const [past, next, nextOwn, booked] = [await session(mine.id, -7), await session(mine.id, 2), await session(mine.id, 3, { roomId: own!.id }), await session(other.id, 4, { roomId: own!.id })];
  await prisma.sessionBooking.create({ data: scopedData(at.id, { sessionId: booked.id, studentId: child.id, status: "CONFIRMED" as const }) });
  const attendee = await createAttendance(
    prisma,
    { centerId: at.id, sessionId: past.id, studentProfileId: record.id, enrollmentId: null, isDropIn: false, recordedBy: desk.id },
    { historicalBackfill: true, status: "PRESENT" },
  );
  await ensureDefaultPaymentMethods(prisma, at.id);
  const [method] = await listActivePaymentMethods(prisma, at.id);
  const paid = await prisma.$transaction((tx) => recordPayment(tx, at.id, attendee.id, method!.id, desk.id, { historicalBackfill: true }));
  if (!paid.ok) throw new Error(`fixture: payment ${JSON.stringify(paid)}`);
  return { at, record, subjectName, mine, sessions: { past, next, nextOwn, booked }, rooms: [ofClass!.name, own!.name] };
}
export type StudyWithRooms = Awaited<ReturnType<typeof studyWithRooms>>;

/**
 * A parent of a workspace student is told no room, on any page; a parent of a
 * branch student sees it as before. The real pages run, and what is searched is
 * the payload they send (`page-output.ts`), so a room that is only not drawn
 * would still be found.
 */
export async function parentRoomCases(prisma: PrismaClient, check: Check): Promise<void> {
  console.log("\nBUG5: a parent never sees the room of a teacher's private class\n");
  await withFamilyWorld(prisma, "proom", async (w) => {
    const child = await w.person("child", { first: "Lina" });
    const parent = await w.person("mother", { intent: "PARENT" });
    // The student's own invitation: every place the child studies at (GO3B).
    await prisma.familyLink.create({ data: { parentUserId: parent.id, studentUserId: child.id, source: "STUDENT_INVITE" } });

    const [ws, branch] = [await studyWithRooms(prisma, w, child, "ws", true), await studyWithRooms(prisma, w, child, "br", false)];
    type Study = StudyWithRooms;

    const P = "app/[locale]/(parent)/parent";
    const pagesOf = (s: Study, locale: "en" | "ar"): (PageRequest & { name: string; shows: boolean })[] => {
      const base = { userId: parent.id, locale };
      const search = { child: s.record.id };
      return [
        { ...base, name: "schedule", file: `${P}/page.tsx`, search, shows: true },
        // The calendar lists the sessions of the day that is open.
        ...Object.values(s.sessions).map((row) => dateKey(row.date)).map((day) => ({ ...base, name: `calendar ${day}`, file: `${P}/calendar/page.tsx`, search: { ...search, month: day.slice(0, 7), day }, shows: true })),
        ...Object.values(s.sessions).map((row) => ({ ...base, name: `session ${dateKey(row.date)}`, file: `${P}/sessions/[sessionId]/page.tsx`, params: { sessionId: row.id }, search, shows: true })),
        // These say no room at a branch either.
        { ...base, name: "classes", file: `${P}/classes/page.tsx`, search, shows: false },
        { ...base, name: "a class", file: `${P}/classes/[classId]/page.tsx`, params: { classId: s.mine.id }, search, shows: false },
        { ...base, name: "exams and homework", file: `${P}/assessments/page.tsx`, search, shows: false },
        { ...base, name: "performance", file: `${P}/performance/page.tsx`, search, shows: false },
      ];
    };
    const asked = (["en", "ar"] as const).flatMap((locale) => [ws, branch].flatMap((s) => pagesOf(s, locale).map((page) => ({ ...page, s, locale }))));
    const prints = [ws, branch].flatMap((s) =>
      ["app/[locale]/(print)/sessions/[id]/print/page.tsx", "app/[locale]/(print)/teacher/sessions/[id]/print/page.tsx"].map((file) => ({ file, userId: parent.id, params: { id: s.sessions.next.id } })),
    );
    const outputs = pageOutputs([...asked.map(({ file, userId, locale, params, search }) => ({ file, userId, locale, params, search })), ...prints]);
    const opened = asked.map((page, index) => ({ ...page, ...outputs[index]! }));
    const printed = outputs.slice(asked.length);
    const has = (output: string, names: string[]) => names.some((name) => output.includes(name));
    const named = (rows: { name: string }[]) => rows.map((row) => row.name).join(", ");
    for (const locale of ["en", "ar"] as const) {
      const [priv, open] = [ws, branch].map((s) => opened.filter((page) => page.s === s && page.locale === locale)) as [typeof opened, typeof opened];
      const failed = [...priv, ...open].filter((page) => page.stopped.length > 0);
      check(`[${locale}] every parent page opens, for the private class and for the branch's`, failed.length === 0, failed.map((page) => `${page.name}: ${page.stopped[0]}`).join(" | "));
      const empty = [...priv, ...open].filter((page) => page.shows && !page.output.includes(page.s.subjectName));
      check(`[${locale}] …and shows the child's sessions there`, empty.length === 0, named(empty));
      const leaks = priv.filter((page) => has(page.output, ws.rooms));
      check(`[${locale}] a parent of a workspace student gets no room name: not on a page, not in the data sent to the browser`, leaks.length === 0, named(leaks));
      const hidden = open.filter((page) => page.shows && !has(page.output, branch.rooms));
      const schedule = open.find((page) => page.name === "schedule")!;
      check(
        `[${locale}] a parent of a branch student still sees it: the class's room and a session's own, on the schedule, the calendar and each session`,
        hidden.length === 0 && branch.rooms.every((name) => schedule.output.includes(name)),
        named(hidden),
      );
      const paidText = formatMoney(12_300, locale);
      check(`[${locale}] the child's own payment is on both schedules as before (AA14, A2)`, [priv, open].every((rows) => rows.find((page) => page.name === "schedule")!.output.includes(paidText)), paidText);
    }

    check("a session's two prints, the only ones with a room, do not open for a parent", printed.every((page) => page.stopped.some((why) => /^(redirect|notFound)/.test(why)) && !has(page.output, [...ws.rooms, ...branch.rooms])), JSON.stringify(printed.map((page) => page.stopped)));
  });
  const withRoom = sources("app/[locale]/(print)").filter((path) => /\brooms?(Names?)?\b/i.test(code(path)));
  // Exactly these three, by name: a fourth, or a different one, fails (approval 7, 29 Dec 2026).
  const roomPrints = [
    "app/[locale]/(print)/schedule/print/page.tsx", // Print the week (BUG10): opens for no parent or student (FIX1's cases)
    "app/[locale]/(print)/sessions/[id]/print/page.tsx",
    "app/[locale]/(print)/teacher/sessions/[id]/print/page.tsx",
  ];
  check("…and no other print reads a room, but Print the week", JSON.stringify([...withRoom].sort()) === JSON.stringify(roomPrints), withRoom.join(", "));
  const noticeTexts = ["en", "ar"].map((locale) => JSON.stringify(JSON.parse(read(`messages/${locale}.json`)).Notifications));
  check(
    "no notice has a room to say: not in its texts, its kinds or what is read for it",
    noticeTexts.every((texts) => texts.length > 1_000 && !/\{room/i.test(texts)) && [...sources("lib/notifications"), "lib/db/notifications.ts"].every((path) => !/\brooms?(Names?|Ids?)?\b/i.test(code(path))),
  );
}
