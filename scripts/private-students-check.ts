/**
 * Private students check — ADD6 (D-ADD6): a teacher brings their own private
 * students to a branch, and **the branch never gets the contact**.
 *
 * Run with:  npm run check:private-students        (one part alone: … -- desk)
 *
 * What it guards, each part on a branch of its own:
 * 1. the wall in the source: one file reads the teacher's copies, and nothing a
 *    branch opens reaches it, directly or through another file;
 * 2. the wall in the database: a contact on a private record is refused there too;
 * 3. the right: premium now **and** the branch's answer, asked inside every write;
 * 4. the four ways in, through the app's own Server Actions, route and link;
 * 5. the same student is one record, whoever brings them, at the same moment too;
 * 6. the desk: found by name and code, checked in, paid and settled like anybody;
 * 7. what the pages, searches, prints, the export and the notices really send.
 *
 * Writes only its own branches and people (`go3b-private-students-check-*`) and
 * removes them. No message is ever sent.
 */
import { randomUUID } from "node:crypto";
import { existsSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";

import type { NotificationKind, Prisma } from "@prisma/client";
import ExcelJS from "exceljs";

import { appOrigin } from "../lib/app-origin.ts";
import { DEFAULT_ROLE_GRANTS } from "../lib/auth/permissions.ts";
import { PRESET_PERMISSIONS } from "../lib/assistant-catalog.ts";
import { createAttendance } from "../lib/db/attendance.ts";
import { forbiddenAuditKey } from "../lib/db/audit-row.ts";
import { centerExport } from "../lib/db/center-export.ts";
import { ensureDefaultPaymentMethods, listActivePaymentMethods } from "../lib/db/payment-methods.ts";
import { recordPayment } from "../lib/db/payments.ts";
import { ownContactOf, ownContactsElsewhere, ownPhonesOf, ownStudentIdsByPhone } from "../lib/db/private-contacts.ts";
import { isBranchJoinToken, joinClassByLink, previewClassLink } from "../lib/db/private-join-links.ts";
import { privateStudentsAmong, sameNameAmong } from "../lib/db/private-label.ts";
import { bringRight, bringStandings } from "../lib/db/private-right.ts";
import { bringManyStudents, bringPrivateStudent, type StudentToBring } from "../lib/db/private-students.ts";
import { closeSession } from "../lib/db/session-lifecycle.ts";
import { payTeacherForSession } from "../lib/db/settlements.ts";
import { studentActiveClasses } from "../lib/db/student-classes.ts";
import { scopedData } from "../lib/db/tenant-scope.ts";
import { withStudyWorld, type StudyCatalog } from "./lib/bug3-cases.ts";
import { schoolAt } from "./lib/bug5-cases.ts";
import { privateTeacher } from "./lib/bug8-cases.ts";
import { gatePrisma } from "./lib/gate-db.ts";
import type { FamilyWorld } from "./lib/go3b-world.ts";
import { pageOutputs, type PageRequest } from "./lib/page-output.ts";
import { closeRealActions, form, realActions, signIn } from "./lib/real-actions.ts";
import { sameJson } from "./lib/same-json.ts";
import { readSource } from "./lib/source.ts";

const prisma = await gatePrisma();

const STEM = "private-students-check";
const DAY = 86_400_000;
const ROOT = join(import.meta.dirname, "..");
const read = (path: string) => readSource(join(ROOT, path));
/** The code alone: a rule named in a comment proves nothing. */
const code = (path: string) => read(path).replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
const json = (value: unknown) => JSON.stringify(value);
const later = (days: number) => new Date(Date.now() + days * DAY);

let failures = 0;
function check(name: string, passed: boolean, detail = "") {
  if (passed) return void console.log(`  PASS  ${name}`);
  failures += 1;
  console.error(`  FAIL  ${name}${detail ? ` — ${detail.slice(0, 1200)}` : ""}`);
}

const C = "app/[locale]/(center)";
const T = "app/[locale]/(teacher)/teacher";
const WALL = "lib/db/private-contacts.ts";

const sources = (folder: string): string[] =>
  readdirSync(join(ROOT, folder), { recursive: true, encoding: "utf8" })
    .map((name) => `${folder}/${name.replaceAll("\\", "/")}`)
    .filter((path) => /\.tsx?$/.test(path));

// ── 1. The wall, in the source ──────────────────────────────────────────────

const importsOf = new Map<string, string[]>();
/** The app's own files one file loads: static, dynamic and re-exported. A type is not loaded. */
function imports(path: string): string[] {
  const known = importsOf.get(path);
  if (known) return known;
  const source = code(path);
  const names = [
    ...[...source.matchAll(/(?:^|\n)\s*(?:import|export)\s+(?!type\b)[^;]*?\bfrom\s+["']([^"']+)["']/g)].map((match) => match[1]!),
    ...[...source.matchAll(/(?:^|\n)\s*import\s+["']([^"']+)["']/g)].map((match) => match[1]!),
    ...[...source.matchAll(/\bimport\(\s*["']([^"']+)["']\s*\)/g)].map((match) => match[1]!),
  ];
  const files = names.flatMap((name) => {
    const base = name.startsWith("@/") ? name.slice(2) : name.startsWith(".") ? join(dirname(path), name).replaceAll("\\", "/") : null;
    const file = base && [base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`, `${base}/index.tsx`].find((candidate) => /\.tsx?$/.test(candidate) && existsSync(join(ROOT, candidate)));
    return file ? [file] : [];
  });
  importsOf.set(path, files);
  return files;
}

/** How a file reaches the wall, or null. */
function wayTo(start: string, goal = WALL): string[] | null {
  const from = new Map<string, string | null>([[start, null]]);
  for (const queue = [start]; queue.length > 0; ) {
    const path = queue.shift()!;
    if (path === goal) {
      const way: string[] = [];
      for (let at: string | null = path; at; at = from.get(at) ?? null) way.unshift(at);
      return way;
    }
    for (const next of imports(path)) if (!from.has(next)) from.set(next, path), queue.push(next);
  }
  return null;
}

function wall() {
  console.log("The wall, in the source");
  const all = [...sources("app"), ...sources("components"), ...sources("lib")];
  const readers = all.filter((path) => /teacherStudentContacts?\b|TeacherStudentContact/.test(code(path)));
  check("one file reads and writes the teachers' own contacts", sameJson(readers, [WALL]), readers.join());

  const branch = [
    ...["(center)", "(print)", "(admin)", "(student)", "(parent)"].flatMap((group) => sources(`app/[locale]/${group}`)).filter((path) => !path.includes("(print)/teacher/")),
    ...sources("app/api").filter((path) => !path.startsWith("app/api/private-students-import/")),
    ...sources("components/center"),
    ...sources("components/shell"),
    ...sources("components/student-contact"),
  ];
  const through = branch.flatMap((path) => { const way = wayTo(path); return way ? [way.join(" > ")] : []; });
  check(`nothing a branch, a parent, a student's page or KayEdu opens reaches that file (${branch.length} files followed)`, through.length === 0, through.slice(0, 4).join(" | "));
  const shared = [
    "lib/db/private-right.ts", "lib/db/private-label.ts", "lib/db/teacher-students.ts", "lib/db/workspace-join-links.ts", "lib/db/phone-questions.ts", "lib/db/notifications.ts",
    "lib/db/approvals.ts", "lib/db/people-import.ts", "lib/db/center-export.ts", "lib/db/audit-names.ts", "lib/db/audit-feed.ts", "lib/db/audit-row.ts", "lib/db/reception.ts", "lib/db/students.ts",
    "lib/db/scoped.ts", "lib/db/student-contact.ts", "lib/db/follow-up.ts", "lib/db/parent-report.ts", "lib/db/identity.ts", "lib/db/student-phone.ts", "lib/db/parents.ts", "lib/db/account-link.ts", "lib/monitoring/event.ts",
  ];
  const open = shared.flatMap((path) => { const way = wayTo(path); return way ? [way.join(" > ")] : []; });
  check("nor does any module a branch and a teacher share", open.length === 0, open.join(" | "));
  // The check itself: the teacher's own pages do reach it, so the following works.
  check("…while the teacher's own pages do", [`${T}/classes/[id]/page.tsx`, `${T}/students/[id]/page.tsx`, `${T}/students/bring/page.tsx`].every((path) => wayTo(path) !== null));

  const writers = code("lib/db/private-students.ts");
  const links = code("lib/db/private-join-links.ts");
  check("every way in asks the right inside its own transaction", /bringRight\(tx, \{ centerId, teacherUserId, now, lock: true \}\)/.test(writers) && (links.match(/bringRight\(/g) ?? []).length >= 2 && /openLink\(tx, input\.token, now, true\)/.test(links));
  const money = [writers, links, code("lib/db/private-right.ts"), code(WALL)].filter((source) => /payments?\.|recordPayment|settlement|priceSnapshot|centerShare/i.test(source));
  check("none of it knows about money", money.length === 0);
  const logged = [WALL, "lib/db/private-students.ts", "lib/db/private-join-links.ts", "app/api/private-students-import/route.ts"].filter((path) => /console\.|captureException|reportError/.test(code(path)));
  check("none of it logs or reports anything", logged.length === 0, logged.join());

  const migration = read("prisma/migrations/20270113090000_add6_private_students/migration.sql").replace(/^--.*$/gm, "");
  check(
    "the migration only adds: no row changed, off for everybody, both tables closed to the public roles",
    !/DROP (TABLE|COLUMN|INDEX|TYPE)|\bUPDATE "|DELETE FROM|TRUNCATE/.test(migration) &&
      /"bringsPrivateStudents" BOOLEAN NOT NULL DEFAULT false/.test(migration) &&
      ["PrivateStudentTeacher", "TeacherStudentContact"].every((table) => migration.includes(`ALTER TABLE "${table}" ENABLE ROW LEVEL SECURITY`)),
  );
  check("CI runs this gate", read(".github/workflows/ci.yml").includes("npm run check:private-students"));
}

// ── A branch, a teacher who may bring private students, and what they type ──

type Answer = { status?: string; error?: string; fieldErrors?: Record<string, string>; gradeWarning?: unknown; otherStudy?: number; done?: { added: number; failed: { name: string; error: string }[] }; token?: string; href?: string; study?: string[]; students?: { id: string }[]; privateStudent?: boolean };
type Action = (state: object, data: FormData) => Promise<Answer>;
const said = (answer: Answer) => answer.status ?? answer.error ?? (answer.fieldErrors ? Object.entries(answer.fieldErrors).map((entry) => entry.join(":")).join("+") : json(answer));

type OwnActions = { registerOwnStudentAction: Action; addOwnStudentAction: Action; findOwnStudentAction: Action };
type BringActions = { askToBringStudentsAction: Action; stopBringingStudentsAction: Action };
type ManyActions = { bringFromListsAction: Action; createClassJoinLinkAction: Action; revokeClassJoinLinkAction: Action };
type JoinActions = { joinClassByLinkAction: Action };
const own = await realActions<OwnActions>(`${T}/students/manage-actions.ts`);
const ask = await realActions<BringActions>(`${T}/centers/bring-actions.ts`);
const many = await realActions<ManyActions>(`${T}/students/bring/actions.ts`);
const door = await realActions<JoinActions>("app/[locale]/(auth)/join-link-actions.ts");

async function school(w: FamilyWorld, study: StudyCatalog, tag: string, { allowed = true, premium = true } = {}) {
  const s = await schoolAt(prisma, w, tag, study);
  await prisma.permissionGrant.createMany({
    data: (["OWNER", "MANAGER", "RECEPTIONIST", "TEACHER"] as const).flatMap((role) => DEFAULT_ROLE_GRANTS[role].map((action) => scopedData(s.at.id, { role, action, allowed: true }))),
    skipDuplicates: true,
  });
  const allow = (teacherUserId: string, on: boolean) => prisma.membership.updateMany({ where: { centerId: s.at.id, userId: teacherUserId }, data: { bringsPrivateStudents: on } });
  const pay = (userId: string, days: number | null) => prisma.user.update({ where: { id: userId }, data: { premiumUntil: days === null ? null : later(days), premiumFrom: null } });
  if (premium) await pay(s.teacher.id, 30);
  if (allowed) await allow(s.teacher.id, true);
  // Every "Mr Ahmed" of this world has a name of his own.
  await prisma.membership.updateMany({ where: { centerId: s.at.id, userId: s.teacher.id }, data: { firstName: "Ahmed", lastName: `Teacher ${tag}`, firstNameAr: "أحمد", lastNameAr: "المدرس" } });

  const inClass = { placeKind: "class", placeId: s.mine.id };
  /** The teacher's own form, with "Private student" on. */
  const add = (more: Record<string, string | null>, as = s.teacher, centerId = s.at.id) => {
    signIn(as.id, centerId);
    return own.registerOwnStudentAction({}, form({
      locale: "en", centerId, ...inClass, firstName: "Salma", lastName: "Private", firstNameAr: "سلمى", lastNameAr: "خاص",
      gradeId: study.g1, educationSystemId: study.american, privateStudent: "on", mutationId: randomUUID(), ...more,
    }));
  };
  const typed = (firstName: string, phone: string, more: Partial<StudentToBring["contact"]> = {}): StudentToBring => ({
    contact: { firstName, lastName: "Private", firstNameAr: "سلمى", lastNameAr: "خاص", phone, ...more }, gradeId: study.g1, educationSystemId: study.american,
  });
  const actor = { centerId: s.at.id, teacherUserId: s.teacher.id };
  const place = { kind: "class" as const, id: s.mine.id };
  const bring = async (firstName: string, phone: string, more: Partial<StudentToBring["contact"]> = {}, as = s.teacher, at: { kind: "class" | "session"; id: string } = place) => {
    const result = await bringPrivateStudent(prisma, { centerId: s.at.id, teacherUserId: as.id }, { place: at, student: typed(firstName, phone, more), mutationId: randomUUID(), locale: "en" });
    if (!result.ok) throw new Error(`fixture: bring ${result.error}`);
    return prisma.studentProfile.findUniqueOrThrow({ where: { id: result.studentProfileId } });
  };
  const records = (where: Prisma.StudentProfileWhereInput = {}) =>
    prisma.studentProfile.findMany({ where: { centerId: s.at.id, ...where }, include: { user: true, enrollments: true, privateTeachers: true, teacherStudentContacts: true }, orderBy: { createdAt: "asc" } });
  const copies = (teacherUserId = s.teacher.id) => prisma.teacherStudentContact.findMany({ where: { centerId: s.at.id, teacherUserId }, orderBy: { createdAt: "asc" } });
  const seats = (record: { id: string }, classGroupId = s.mine.id) => prisma.enrollment.count({ where: { centerId: s.at.id, classGroupId, studentProfileId: record.id, status: "ACTIVE" } });
  const notices = (kinds: NotificationKind[]) => prisma.notification.findMany({ where: { centerId: s.at.id, kind: { in: kinds } }, select: { userId: true, kind: true, payload: true }, orderBy: { createdAt: "asc" } });
  const audits = (actions: string[]) => prisma.auditLog.findMany({ where: { centerId: s.at.id, action: { in: actions } }, orderBy: { createdAt: "asc" } });
  return { ...s, study, allow, pay, inClass, add, typed, actor, place, bring, records, copies, seats, notices, audits };
}
type School = Awaited<ReturnType<typeof school>>;

const CONTACT_COLUMNS = ["email", "phone", "altPhone", "parentFirstName", "parentLastName", "parentFirstNameAr", "parentLastNameAr", "parentPhone", "parentAltPhone"] as const;
/** No contact on the branch's record, nor on the person behind it. */
const bare = (record: Awaited<ReturnType<School["records"]>>[number]) =>
  CONTACT_COLUMNS.every((column) => record[column] === null) && [record.user.email, record.user.phone, record.user.altPhone, record.user.contactPhone, record.user.pendingPhone].every((value) => value === null);

/** A phone in a text, however it is written there: only its digits in a row matter. */
const holds = (text: string, phone: string) => text.replace(/[^0-9a-z]/gi, "").includes(phone.replace(/\D/g, "").slice(2));

// ── 2. The wall, in the database ────────────────────────────────────────────

async function database(w: FamilyWorld, study: StudyCatalog) {
  console.log("\nThe wall, in the database");
  const s = await school(w, study, "db");
  const phone = await w.freePhone();
  const salma = await s.bring("Salma", phone);
  const ordinary = await s.student("Ordinary", { phone: await w.freePhone() });
  const refused = async (run: () => Promise<unknown>) => run().then(() => null, (error: unknown) => String(error));
  const wrong: string[] = [];
  const mustRefuse = async (what: string, run: () => Promise<unknown>) => {
    const answer = await refused(run);
    if (answer === null) wrong.push(what);
    return answer;
  };
  for (const column of CONTACT_COLUMNS) await mustRefuse(column, () => prisma.studentProfile.update({ where: { id: salma.id }, data: { [column]: column === "email" ? "x@kayedu.test" : column.endsWith("hone") ? phone : "Name" } }));
  check("no contact can be written on a private record, whoever writes it", wrong.length === 0, wrong.join());
  for (const column of ["email", "phone", "altPhone", "contactPhone", "pendingPhone"] as const) await mustRefuse(`person ${column}`, () => prisma.user.update({ where: { id: salma.userId }, data: { [column]: column === "email" ? `${w.run}-x@kayedu.test` : phone } }));
  check("nor on the person behind it, while nobody signed in", wrong.length === 0, wrong.join());
  await mustRefuse("ordinary to private", () => prisma.studentProfile.update({ where: { id: ordinary.id }, data: { phone: null, privateAt: new Date() } }));
  check("a student of the branch never becomes a private one", wrong.length === 0, wrong.join());
  await mustRefuse("teacher of an ordinary student", () => prisma.privateStudentTeacher.create({ data: scopedData(s.at.id, { studentProfileId: ordinary.id, teacherUserId: s.teacher.id }) }));
  const other = await school(w, study, "dbfar");
  await mustRefuse("teacher at another branch", () => prisma.privateStudentTeacher.create({ data: scopedData(other.at.id, { studentProfileId: salma.id, teacherUserId: s.teacher.id }) }));
  await mustRefuse("contact of another branch's student", () => prisma.teacherStudentContact.create({ data: { teacherUserId: s.colleague.id, centerId: other.at.id, studentProfileId: salma.id, firstName: "A", lastName: "B" } }));
  check("whose student and whose contact always name a record of that branch", wrong.length === 0, wrong.join());
  const room = await privateTeacher(prisma, w, "dbroom");
  const inRoom = await room.add("Inroom", await w.freePhone());
  await mustRefuse("private in a workspace", () => prisma.studentProfile.update({ where: { id: inRoom }, data: { phone: null, privateAt: new Date() } }));
  check("a workspace has no such students: they are all the teacher's already", wrong.length === 0, wrong.join());
  const link = (more: Partial<Prisma.WorkspaceJoinLinkUncheckedCreateInput>) => prisma.workspaceJoinLink.create({ data: { centerId: s.at.id, classGroupId: s.mine.id, sessionId: null, createdByUserId: s.teacher.id, codeHash: randomUUID(), expiresAt: later(1), ...more } });
  const lesson = await s.session(s.mine.id, s.teacher.id, 2);
  await mustRefuse("a colleague's class", () => link({ classGroupId: s.theirs.id }));
  await mustRefuse("by a colleague", () => link({ createdByUserId: s.colleague.id }));
  await mustRefuse("one session", () => link({ classGroupId: null, sessionId: lesson.id }));
  await s.allow(s.teacher.id, false);
  await mustRefuse("not allowed", () => link({}));
  check("a branch's registration link is a class's, made by its own teacher while the branch lets them", wrong.length === 0, wrong.join());

  await prisma.studentProfile.delete({ where: { id: salma.id } });
  const kept = await prisma.teacherStudentContact.findFirst({ where: { teacherUserId: s.teacher.id, phone } });
  check("the record is deleted by the branch: the teacher keeps their own contact", kept !== null && kept.studentProfileId === null, json(kept?.studentProfileId));
}

// ── 3. The right ────────────────────────────────────────────────────────────

async function right(w: FamilyWorld, study: StudyCatalog) {
  console.log("\nThe right: premium, and the branch's answer");
  const s = await school(w, study, "right", { allowed: false, premium: false });
  const { approveBringRequestAction, declineTeacherRequestAction } = await realActions<{ approveBringRequestAction: Action; declineTeacherRequestAction: Action }>(`${C}/approvals/request-actions.ts`);
  const { setBringRightAction } = await realActions<{ setBringRightAction: Action }>(`${C}/teachers/actions.ts`);
  const askAs = (as = s.teacher, centerId = s.at.id) => {
    signIn(as.id, centerId);
    return ask.askToBringStudentsAction({}, form({ locale: "en", centerId, note: "Thirty students of mine" }));
  };
  const membership = await prisma.membership.findFirstOrThrow({ where: { centerId: s.at.id, userId: s.teacher.id } });
  const byStaff = (on: boolean, as = s.manager, membershipId = membership.id) => {
    signIn(as.id, s.at.id);
    return setBringRightAction({}, form({ locale: "en", membershipId, on: String(on) }));
  };
  const phone = await w.freePhone();
  const state = async () => (await bringRight(prisma, s.actor)).state;
  const nobody = async () => (await s.records({ firstName: "Salma" })).length === 0 && (await s.copies()).length === 0;

  check("without premium: asking is refused, by a direct call too", said(await askAs()) === "premiumRequired" && (await prisma.changeRequest.count({ where: { centerId: s.at.id } })) === 0);
  check("…adding is refused and nothing is saved, not even as an ordinary student", said(await s.add({ phone })) === "notAllowed" && (await nobody()));
  check("…and a branch cannot switch it on for them", said(await byStaff(true)) === "premiumRequired" && (await state()) === "off");

  await s.pay(s.teacher.id, 30);
  check("with premium and no answer from the branch: still refused", said(await s.add({ phone })) === "notAllowed" && (await nobody()));
  check("asked: one request, and a second one waits its turn", said(await askAs()) === "asked" && said(await askAs()) === "alreadyRequested" && (await prisma.changeRequest.count({ where: { centerId: s.at.id, type: "BRING_STUDENTS" } })) === 1);
  const request = await prisma.changeRequest.findFirstOrThrow({ where: { centerId: s.at.id, type: "BRING_STUDENTS" } });
  check("the request holds the note and nothing about any student", sameJson(request.payload, { v: 1, note: "Thirty students of mine" }), json(request.payload));
  const stranger = await school(w, study, "rightfar");
  check("a teacher of another branch cannot ask this one", said(await askAs(stranger.teacher, s.at.id)) === "forbidden");
  const answer = (action: Action, as: { id: string }) => {
    signIn(as.id, s.at.id);
    return action({}, form({ locale: "en", id: request.id }));
  };
  check("a teacher cannot answer it, nor another branch's manager", !(await answer(approveBringRequestAction, s.teacher)).status && !(await answer(approveBringRequestAction, stranger.manager)).status && (await state()) === "off");
  check("the branch allows it, once for all their students", (await answer(approveBringRequestAction, s.manager)).status !== undefined && (await state()) === "on", json(await prisma.changeRequest.findUnique({ where: { id: request.id }, select: { status: true } })));
  const told = await s.notices(["REQUEST_APPROVED"]);
  check("…the teacher is told", told.length === 1 && told[0]!.userId === s.teacher.id && sameJson(told[0]!.payload, { requestId: request.id }), json(told));
  const [row] = await s.audits(["teacher.privateStudents"]);
  check("…and it is written down, ids and fixed words only", row?.actorUserId === s.manager.id && row.entityId === membership.id && sameJson(row.after, { privateStudents: true, via: "request", userId: s.teacher.id }), json(row?.after));
  check("asking again: there already", said(await askAs()) === "alreadyAllowed");

  check("now a private student is added", said(await s.add({ phone })) === "created" && (await s.records({ firstName: "Salma" })).length === 1);
  const [salma] = await s.records({ firstName: "Salma" });

  // The premium ends between opening the form and saving it.
  await s.pay(s.teacher.id, -1);
  const second = await w.freePhone();
  check("the premium ended while the form was open: refused with its own words, nothing saved", said(await s.add({ phone: second, firstName: "Late" })) === "premiumRequired" && (await s.records({ firstName: "Late" })).length === 0 && (await s.copies()).length === 1);
  check("…it is on hold, not gone: the branch's answer is kept", (await state()) === "hold");
  check("…the student who is there stays, stays private, and is enrolled", (await s.records({ id: salma!.id }))[0]!.privateAt !== null && (await s.seats(salma!)) === 1);
  check("…asking again is not needed", said(await askAs()) === "alreadyAllowed");
  const cannotOn = await byStaff(true);
  check("…the branch can still switch it off, and not on, meanwhile", said(cannotOn) === "premiumRequired" && said(await byStaff(false)) === "switchedOff" && (await state()) === "off", said(cannotOn));
  await s.pay(s.teacher.id, 30);
  await s.allow(s.teacher.id, true);
  check("renewed: it works again without asking anybody", (await state()) === "on" && said(await s.add({ phone: second, firstName: "Late" })) === "created");

  check("switched off by the branch in another window: the open form saves nothing", said(await byStaff(false)) === "switchedOff" && said(await s.add({ phone: await w.freePhone(), firstName: "Third" })) === "notAllowed" && (await s.records({ firstName: "Third" })).length === 0);
  check("…and whoever is there stays private", (await s.records({ privateAt: { not: null } })).length === 2);
  check("asked again and declined: still off", said(await askAs()) === "asked");
  const again = await prisma.changeRequest.findFirstOrThrow({ where: { centerId: s.at.id, type: "BRING_STUDENTS", status: "PENDING" } });
  signIn(s.manager.id, s.at.id);
  await declineTeacherRequestAction({}, form({ locale: "en", id: again.id }));
  check("…the teacher is told that too", (await state()) === "off" && (await prisma.changeRequest.findUniqueOrThrow({ where: { id: again.id } })).status === "DECLINED" && (await s.notices(["REQUEST_DECLINED"])).length === 1);
  await askAs();
  check("the branch's own switch answers the request that waits, and the teacher is told", said(await byStaff(true)) === "switchedOn" && (await prisma.changeRequest.count({ where: { centerId: s.at.id, type: "BRING_STUDENTS", status: "PENDING" } })) === 0 && (await s.notices(["REQUEST_APPROVED"])).length === 2);
  signIn(s.teacher.id, s.at.id);
  check("the teacher gives it up themselves; the students stay", said(await ask.stopBringingStudentsAction({}, form({ locale: "en", centerId: s.at.id }))) === "stopped" && (await state()) === "off" && (await s.records({ privateAt: { not: null } })).length === 2);

  await s.allow(s.teacher.id, true);
  const reception = await w.person("right-desk");
  await prisma.membership.create({ data: scopedData(s.at.id, { userId: reception.id, role: "RECEPTIONIST", joinedAt: new Date(), firstName: "Desk", lastName: "One" }) });
  check("a receptionist and the teacher cannot press the branch's switch", !(await byStaff(false, reception)).status && !(await byStaff(false, s.teacher)).status && (await state()) === "on");
  await prisma.permissionGrant.updateMany({ where: { centerId: s.at.id, role: "TEACHER", action: "student.manage.own" }, data: { allowed: false } });
  check("the branch's permission to add students is needed on top", said(await s.add({ phone: await w.freePhone(), firstName: "Third" })) === "forbidden" && (await bringRight(prisma, s.actor)).refusal === "forbidden");
  await prisma.permissionGrant.updateMany({ where: { centerId: s.at.id, role: "TEACHER", action: "student.manage.own" }, data: { allowed: true } });
  await prisma.membership.updateMany({ where: { centerId: s.at.id, userId: s.teacher.id }, data: { active: false } });
  check("a teacher who left the branch has no right there", (await state()) === "off");
  const standing = await bringStandings(prisma, stranger.teacher.id);
  check("a teacher's page reads their own branches only", standing.length === 1 && standing[0]!.centerId === stranger.at.id && standing[0]!.state === "on", json(standing));
}

// ── 4. By hand, and the same student ────────────────────────────────────────

async function byHand(w: FamilyWorld, study: StudyCatalog) {
  console.log("\nBy hand, and the same student is one record");
  const s = await school(w, study, "hand");
  await s.allow(s.colleague.id, true);
  await s.pay(s.colleague.id, 30);
  const theirClass = { placeKind: "class", placeId: s.theirs.id };
  const [phone, parentPhone] = [await w.freePhone(), await w.freePhone()];
  const once = randomUUID();
  const first = await s.add({ phone, parentPhone, mutationId: once });
  const twice = await s.add({ phone, parentPhone, mutationId: once });
  const [salma, ...more] = await s.records({ firstName: "Salma" });
  check("added to the class; the same form sent twice is one student", said(first) === "created" && said(twice) === "created" && more.length === 0 && (await s.seats(salma!)) === 1, `${said(first)}/${said(twice)}/${more.length}`);
  check("the branch has the names, the grade, the system and a code, and no contact anywhere", bare(salma!) && salma!.privateAt !== null && salma!.gradeId === study.g1 && salma!.educationSystemId === study.american && salma!.studentCode.length > 0 && salma!.firstNameAr === "سلمى");
  const [copy] = await s.copies();
  check("the teacher has the phone and the parent's number", copy?.phone === phone && copy.parentPhone === parentPhone && copy.studentProfileId === salma!.id);
  const told = await s.notices(["TEACHER_ADDED_TO_CLASS", "TEACHER_REGISTERED_STUDENT"]);
  check("the branch is told a student was added, with ids only", told.length === 2 && told.every((item) => sameJson(Object.keys(item.payload as object).sort(), ["classGroupId", "studentProfileId", "teacherUserId"])), json(told));
  const rows = await prisma.auditLog.findMany({ where: { centerId: s.at.id } });
  check("the audit trail has ids and fixed words: no name, no number", rows.some((row) => row.action === "student.create" && (row.after as { via?: string }).via === "private") && rows.every((row) => forbiddenAuditKey(row.before) === null && forbiddenAuditKey(row.after) === null && !holds(json([row.before, row.after]), phone) && !holds(json([row.before, row.after]), parentPhone) && !json(row.after).includes("Salma")));
  const missing = await s.add({ phone: "", firstNameAr: "", gradeId: "" });
  check("the names in both languages, a phone and a grade are needed", sameJson(Object.keys(missing.fieldErrors ?? {}).sort(), ["firstNameAr", "gradeId", "phone"]), json(missing));
  const asked = await s.add({ phone: await w.freePhone(), firstName: "Other", gradeId: study.g2 });
  check("another grade than the class's is asked about first, and saves nothing", asked.error === "gradeMismatch" && (await s.records({ firstName: "Other" })).length === 0, said(asked));

  // The center's own student: she stays the center's.
  const known = await w.freePhone();
  const farida = await s.student("Farida", { phone: known, parentPhone: await w.freePhone(), email: `${w.run}-farida@kayedu.test` });
  const before = json((await s.records({ id: farida.id }))[0]!);
  const same = await s.add({ phone: known, firstName: "Fareeda" });
  const [after] = await s.records({ id: farida.id });
  const plain = ({ status, privateStudent }: Answer) => json({ status, privateStudent });
  check("a number on the center's own student: \"Added\", the very answer of a new one", plain(same) === plain(first) && sameJson(Object.keys(same).sort(), Object.keys(first).sort()), json(same));
  check("…she joins the class and nothing of hers changes: still the center's, with her own number", after!.privateAt === null && after!.phone === known && after!.privateTeachers.length === 0 && (await s.seats(farida)) === 1 && json({ ...after!, enrollments: [], teacherStudentContacts: [], user: null }) === json({ ...JSON.parse(before), enrollments: [], teacherStudentContacts: [], user: null }), before);
  check("…and the teacher keeps their own copy, in their own words", (await s.copies()).some((row) => row.studentProfileId === farida.id && row.firstName === "Fareeda" && row.phone === known));

  // Another teacher's private student.
  const shared = await s.add({ phone, firstName: "Salma", ...theirClass }, s.colleague);
  const [both] = await s.records({ id: salma!.id });
  check("another teacher's private student: one record, private to both, and the same answer", plain(shared) === plain(first) && (await s.records({ firstName: "Salma" })).length === 1 && both!.privateTeachers.length === 2 && (await s.seats(salma!, s.theirs.id)) === 1, said(shared));
  check("…each keeps their own copy, and neither sees the other's", (await s.copies(s.colleague.id)).length === 1 && (await s.copies(s.colleague.id))[0]!.parentPhone === null);

  // Their own private student, into another class of theirs.
  const second = await s.klass(s.teacher.id);
  check("their own private student, in another class of theirs: the same record", said(await s.add({ phone, placeId: second.id })) === "created" && (await s.records({ firstName: "Salma" })).length === 1 && (await s.seats(salma!, second.id)) === 1);
  check("already in the class: \"Added\" too, and one seat", said(await s.add({ phone })) === "created" && (await s.seats(salma!)) === 1);
  const [kept] = await s.copies();
  check("…typed again with less, the copy loses nothing", kept?.parentPhone === parentPhone);

  // One answer for whoever the branch does not want.
  const gone = await s.student("Gone", { phone: await w.freePhone(), active: false });
  const goneRow = await prisma.studentProfile.findUniqueOrThrow({ where: { id: gone.id } });
  const blocked = await s.student("Blocked", { phone: await w.freePhone() });
  const blockedRow = await prisma.studentProfile.findUniqueOrThrow({ where: { id: blocked.id } });
  await prisma.studentBlock.create({ data: scopedData(s.at.id, { blockedUserId: blocked.userId, scope: "TEACHER" as const, refId: s.teacher.id }) });
  const count = (await s.copies()).length;
  check("deactivated or blocked: one answer for both, and nothing saved", said(await s.add({ phone: goneRow.phone!, firstName: "Any" })) === "cannotBeAdded" && said(await s.add({ phone: blockedRow.phone!, firstName: "Any" })) === "cannotBeAdded" && (await s.copies()).length === count && (await s.seats(blocked)) === 0);

  // A refused place saves nothing at all.
  const room = await prisma.room.create({ data: scopedData(s.at.id, { name: "Tiny", capacity: 1 }) });
  const full = await s.klass(s.teacher.id, { roomId: room.id });
  await s.enrol(farida, full.id);
  const over = await s.session(s.mine.id, s.teacher.id, -2);
  const lost = [await s.add({ phone: await w.freePhone(), firstName: "Nowhere", placeId: full.id }), await s.add({ phone: await w.freePhone(), firstName: "Nowhere", placeKind: "session", placeId: over.id })];
  check("the class is full or the session is over: said so, and no student is left behind", lost.map(said).join() === "classFull,sessionUnavailable" && (await s.records({ firstName: "Nowhere" })).length === 0 && (await s.copies()).length === count, lost.map(said).join());
  check("another teacher's class is not found", said(await s.add({ phone: await w.freePhone(), firstName: "Nowhere", placeId: s.theirs.id })) === "notFound");
  const lesson = await s.session(s.mine.id, s.teacher.id, 3);
  const guest = await w.freePhone();
  const oneTime = await s.add({ phone: guest, firstName: "Guest", placeKind: "session", placeId: lesson.id });
  const [guestRow] = await s.records({ firstName: "Guest" });
  check("into one session: a booked place, and no class", said(oneTime) === "created" && guestRow!.privateAt !== null && (await prisma.sessionBooking.count({ where: { sessionId: lesson.id, studentId: guestRow!.userId, status: "CONFIRMED" } })) === 1 && (await s.seats(guestRow!)) === 0, said(oneTime));

  const far = await school(w, study, "handfar");
  check("the same number at another branch is another student there, and that branch is not told", said(await s.add({ phone: await w.freePhone() }, s.teacher, far.at.id)) === "forbidden" && (await far.bring("Salma", phone)).id !== salma!.id && (await s.records({ firstName: "Salma" })).length === 1);

  // The switch off: an ordinary student, as before.
  const usual = await w.freePhone();
  check("with the switch off the student is the branch's, with the phone, as always", said(await s.add({ phone: usual, firstName: "Usual", privateStudent: null })) === "created" && (await s.records({ firstName: "Usual" }))[0]!.phone === usual && (await s.records({ firstName: "Usual" }))[0]!.privateAt === null);

  // Two teachers, one student, one moment.
  for (let round = 1; round <= 3; round++) {
    const at = await w.freePhone();
    const name = `Race${round}`;
    const result = await Promise.all([
      bringPrivateStudent(prisma, s.actor, { place: s.place, student: s.typed(name, at), mutationId: randomUUID(), locale: "en" }),
      bringPrivateStudent(prisma, { centerId: s.at.id, teacherUserId: s.colleague.id }, { place: { kind: "class", id: s.theirs.id }, student: s.typed(name, at), mutationId: randomUUID(), locale: "en" }),
    ]);
    const made = await s.records({ firstName: name });
    check(`two teachers bring the same student at the same moment (${round}): one record, private to both, in both classes`, result.every((item) => item.ok) && made.length === 1 && made[0]!.privateTeachers.length === 2 && made[0]!.enrollments.length === 2 && made[0]!.teacherStudentContacts.length === 2, json([result, made.length]));
  }
}

// ── 5. Many at once ─────────────────────────────────────────────────────────

async function manyAtOnce(w: FamilyWorld, study: StudyCatalog) {
  console.log("\nMany at once: my lists, and Excel");
  const s = await school(w, study, "many");
  const other = await school(w, study, "manyfar");
  const room = await prisma.center.create({ data: { slug: `${w.run}-room`, name: `${w.run} room`, kind: "PERSONAL", organization: { create: { name: `${w.run} room`, ownerUserId: s.teacher.id } } } });
  w.adopt(room.id, "room", `${w.run} room`);
  const numbers = await Promise.all(Array.from({ length: 6 }, () => w.freePhone()));
  const inRoom = async (first: string, phone: string | null, more: Partial<Prisma.StudentProfileUncheckedUpdateInput> = {}) => {
    const record = await w.studentAt({ id: room.id, tag: "room", name: "room" }, { first, phone });
    await prisma.studentProfile.update({ where: { id: record.id }, data: { gradeId: study.g1, educationSystemId: study.american, ...more } });
    return `w:${record.id}`;
  };
  const [a, b, c, silent] = [await inRoom("Anna", numbers[0]!, { parentPhone: numbers[4]! }), await inRoom("Badr", numbers[1]!, { gradeId: study.g2 }), await inRoom("Carim", numbers[2]!), await inRoom("Silent", null)];
  // Carim is the center's own student already.
  const carim = await s.student("Carim", { phone: numbers[2]! });
  // One they brought to another branch.
  await prisma.membership.create({ data: scopedData(other.at.id, { userId: s.teacher.id, role: "TEACHER", joinedAt: new Date(), bringsPrivateStudents: true, firstName: "Ahmed", lastName: "Teacher" }) });
  const otherClass = await other.klass(s.teacher.id);
  const dina = await bringPrivateStudent(prisma, { centerId: other.at.id, teacherUserId: s.teacher.id }, { place: { kind: "class", id: otherClass.id }, student: s.typed("Dina", numbers[3]!), mutationId: randomUUID(), locale: "en" });
  if (!dina.ok) throw new Error(`fixture: ${dina.error}`);
  const [elsewhere] = await ownContactsElsewhere(prisma, { teacherUserId: s.teacher.id, centerId: s.at.id, take: 10 });

  const send = (keys: string[], more: Record<string, string> = {}, as = s.teacher) => {
    signIn(as.id, s.at.id);
    const data = form({ locale: "en", centerId: s.at.id, ...s.inClass, ...more });
    for (const key of keys) data.append("keys", key);
    return many.bringFromListsAction({}, data);
  };
  const keys = [a, b, c, `c:${elsewhere!.id}`];
  const asked = await send(keys);
  check("one of them is in another grade: asked once, for all of them, and nobody is added", asked.otherStudy === 1 && (await s.records({ privateAt: { not: null } })).length === 0, json(asked));
  const done = await send([...keys, silent, a, "w:not-an-id"], { decision: "continue" });
  const now = await s.records();
  check("all four are in the class: a workspace's, another branch's, and the center's own one", done.done?.added === 4 && done.done.failed.length === 0 && (await prisma.enrollment.count({ where: { classGroupId: s.mine.id, status: "ACTIVE" } })) === 4 && now.length === 4, json(done));
  check("…each new one is private with no contact; Carim is still the center's", now.filter((row) => row.id !== carim.id).every((row) => row.privateAt !== null && bare(row)) && now.find((row) => row.id === carim.id)!.privateAt === null);
  check("…with the parent's number in the teacher's copy only", (await s.copies()).some((row) => row.phone === numbers[0] && row.parentPhone === numbers[4]));
  const told = await s.notices(["TEACHER_BROUGHT_STUDENTS", "TEACHER_ADDED_TO_CLASS"]);
  check("the branch gets one notice for all of them, with a number and no names", told.length === 2 && told.every((item) => item.kind === "TEACHER_BROUGHT_STUDENTS" && (item.payload as { count: string }).count === "4"), json(told));
  const brought = await s.audits(["student.bring"]);
  check("…and one line in the audit trail for the whole act", brought.length === 1 && sameJson(brought[0]!.after, { count: 4, via: "lists" }), json(brought.map((row) => row.after)));
  check("the same ticks again add nobody twice, and tell the branch nothing", (await send(keys, { decision: "continue" })).done?.added === 4 && (await s.records()).length === 4 && (await s.notices(["TEACHER_BROUGHT_STUDENTS"])).length === 2);

  // Somebody else's.
  const foreign = await privateTeacher(prisma, w, "foreign");
  const theirs = await foreign.add("Foreign", await w.freePhone());
  await s.allow(s.colleague.id, true);
  await s.pay(s.colleague.id, 30);
  const colleagues = await s.bring("Hidden", await w.freePhone(), {}, s.colleague, { kind: "class", id: s.theirs.id });
  const [hidden] = await s.copies(s.colleague.id);
  const stolen = [await send([`w:${theirs}`]), await send([`c:${hidden!.id}`]), await send([`w:${colleagues.id}`]), await send([`c:${elsewhere!.id}`], { placeId: s.theirs.id }, s.colleague)];
  check("another teacher's student, contact or record by its id finds nobody", stolen.every((answer) => answer.error === "chooseOne"), stolen.map(said).join());
  check("too many, or none, is refused before anything is read", said(await send(Array.from({ length: 501 }, () => a))) === "tooMany" && said(await send([])) === "chooseOne");
  await s.allow(s.teacher.id, false);
  check("without the right: refused, by a direct call too", said(await send([a])) === "notAllowed" && said(await send([a], {}, s.manager)) === "forbidden");
  await s.allow(s.teacher.id, true);

  // Refused in the middle: the others are in.
  const small = await prisma.room.create({ data: scopedData(s.at.id, { name: "Two", capacity: 2 }) });
  const two = await s.klass(s.teacher.id, { roomId: small.id });
  const partly = await bringManyStudents(prisma, s.actor, { place: { kind: "class", id: two.id }, students: [s.typed("Uno", await w.freePhone()), s.typed("Dos", await w.freePhone()), s.typed("Tres", await w.freePhone())], via: "lists", locale: "en" });
  check("a class that fills up: whoever fitted is in, the third is named, and is not at the branch", partly.added === 2 && sameJson(partly.failed, [{ index: 2, error: "classFull" }]) && (await s.records({ firstName: "Tres" })).length === 0, json(partly));

  // Excel, through its own route.
  const { NextRequest } = (await import("next/server.js")) as unknown as { NextRequest: new (url: string, init?: object) => Request };
  const { GET, POST } = await realActions<{ GET: (request: Request) => Promise<Response>; POST: (request: Request) => Promise<Response> }>("app/api/private-students-import/route.ts");
  const url = "http://localhost/api/private-students-import";
  const template = (as: { id: string }, classId = s.mine.id) => {
    signIn(as.id, s.at.id);
    return GET(new NextRequest(`${url}?center=${s.at.id}&class=${classId}&locale=en`));
  };
  const file = await template(s.teacher);
  const book = new ExcelJS.Workbook();
  await book.xlsx.load((await file.arrayBuffer()) as never);
  const sheet = book.worksheets[0]!;
  const heads = Array.from(sheet.getRow(1).values as unknown[]).map((value) => String(value ?? ""));
  const at = (key: string) => heads.findIndex((head) => head.includes(`columns.${key}`));
  const excel = await Promise.all(Array.from({ length: 4 }, () => w.freePhone()));
  const sameHere = await s.student("Known", { phone: excel[2]! });
  const line = (number: number, first: string, phone: string | null, gradeId = study.g1) => {
    const row = sheet.getRow(number);
    const cells: Record<string, string | null> = { firstName: first, lastName: "Excel", firstNameAr: "سارة", lastNameAr: "ملف", phone, grade: `${w.run} ${gradeId === study.g1 ? "G1" : "G2"}`, educationSystem: `${w.run} American` };
    for (const [key, value] of Object.entries(cells)) if (at(key) > 0) row.getCell(at(key)).value = value;
    row.commit();
  };
  const start = 2;
  line(start, "Eman", excel[0]!);
  line(start + 1, "Fady", excel[1]!, study.g2);
  line(start + 2, "Known", excel[2]!);
  line(start + 3, "Nophone", null);
  const bytes = await book.xlsx.writeBuffer();
  const upload = async (mode: "preview" | "import", fingerprint: string | null, as: { id: string } = s.teacher, classId = s.mine.id) => {
    signIn(as.id, s.at.id);
    const data = new FormData();
    data.set("file", new File([bytes as unknown as BlobPart], "students.xlsx"));
    for (const [key, value] of Object.entries({ locale: "en", centerId: s.at.id, classId, mode, fingerprint })) if (value !== null) data.set(key, value);
    const body = new Response(data);
    const response = await POST(new NextRequest(url, { method: "POST", headers: { "content-type": body.headers.get("content-type")!, "sec-fetch-site": "same-origin", origin: appOrigin() ?? "http://localhost", host: "localhost" }, body: await body.arrayBuffer() }));
    return { status: response.status, body: (await response.json()) as { error?: string; fingerprint?: string; valid?: { name: string }[]; errors?: { row: number; message: string }[]; otherStudy?: number; created?: unknown[]; failed?: unknown[] } };
  };
  const preview = await upload("preview", null);
  check("the template reads back; the row with no phone is refused by its line", file.status === 200 && preview.status === 200 && preview.body.valid?.length === 3 && preview.body.errors?.length === 1, json([file.status, heads, preview]));
  check("…the preview says nothing about who is registered: the center's own student is a row like the others", !/duplicate|already|registered|exists/i.test(json(preview.body.valid)) && preview.body.otherStudy === 1 && json(preview.body.valid).match(/"link":false/g)?.length === 3, json(preview.body));
  check("…and saves nothing", (await s.records({ lastName: "Excel" })).length === 0);
  check("another file than the one previewed is refused", (await upload("import", "0".repeat(64))).body.error === "fileChanged");
  const imported = await upload("import", preview.body.fingerprint!);
  const excelRows = await s.records({ lastName: "Excel" });
  check("imported: two private students, and the known one joins the class as she is", imported.body.created?.length === 3 && excelRows.length === 2 && excelRows.every((row) => row.privateAt !== null && bare(row)) && (await s.seats(sameHere)) === 1 && (await s.records({ id: sameHere.id }))[0]!.privateAt === null, json(imported));
  check("…one line in the audit trail, as Excel", (await s.audits(["student.bring"])).at(-1)?.after !== undefined && sameJson((await s.audits(["student.bring"])).at(-1)!.after, { count: 3, via: "excel" }));
  const wrongPlace = [await upload("preview", null, s.teacher, s.theirs.id), await upload("preview", null, s.manager), await upload("preview", null, other.teacher)];
  check("another teacher's class, staff and another branch's teacher are refused", sameJson(wrongPlace.map((row) => row.status), [404, 403, 403]), json(wrongPlace));
  await s.pay(s.teacher.id, -1);
  check("no premium: neither the template nor the file", (await template(s.teacher)).status === 403 && (await upload("import", preview.body.fingerprint!)).body.error === "premiumRequired");
}

// ── 6. The link ─────────────────────────────────────────────────────────────

async function link(w: FamilyWorld, study: StudyCatalog) {
  console.log("\nThe registration link");
  const s = await school(w, study, "link");
  const make = async (classId = s.mine.id, as = s.teacher) => {
    signIn(as.id, s.at.id);
    return many.createClassJoinLinkAction({}, form({ locale: "en", centerId: s.at.id, classId, duration: "7d" })).then(async (answer) => (answer.error === "duration" ? many.createClassJoinLinkAction({}, form({ locale: "en", centerId: s.at.id, classId, duration: (await import("../lib/validation/workspace-join-links.ts")).JOIN_LINK_DURATIONS.at(-1)! })) : answer));
  };
  const made = await make();
  check("the teacher makes one for a class of theirs, and it is stored as a hash", made.status === "created" && typeof made.token === "string" && (await prisma.workspaceJoinLink.count({ where: { centerId: s.at.id, codeHash: { contains: made.token! } } })) === 0, said(made));
  const token = made.token!;
  check("another teacher's class gets none, and staff make none", said(await make(s.theirs.id)) === "notFound" && said(await make(s.mine.id, s.manager)) === "forbidden");
  const account = async (first: string, more: Partial<Prisma.UserUncheckedUpdateInput> = {}) => {
    const phone = await w.freePhone();
    const person = await w.person(first.toLowerCase(), { first, phone, intent: "STUDENT" });
    return prisma.user.update({ where: { id: person.id }, data: { gradeId: study.g1, educationSystemId: study.american, emailVerifiedAt: new Date(), ...more } });
  };
  const join = (as: { id: string }, more: Record<string, string> = {}, with_ = token) => {
    signIn(as.id, s.at.id);
    return door.joinClassByLinkAction({}, form({ locale: "en", token: with_, ...more }));
  };
  const mona = await account("Mona");
  const seen = await previewClassLink(prisma, { userId: mona.id, token });
  check("the page says whose class it is and where, before anything", seen.ok && seen.standing === "new" && !seen.answerFirst && seen.teacher?.firstName === "Ahmed" && seen.centerId === s.at.id && !holds(json(seen), mona.phone!), json(seen));
  const joined = await join(mona);
  const [record] = await s.records({ userId: mona.id });
  check("joined: her record at the branch is private, with her names and grade and no contact", joined.status === "joined" && record!.privateAt !== null && CONTACT_COLUMNS.every((column) => record![column] === null) && record!.gradeId === study.g1 && (await s.seats(record!)) === 1, said(joined));
  const [copy] = await s.copies();
  check("…her phone and email are the teacher's", copy?.phone === mona.phone && copy.email === mona.email);
  check("…she sees the class in her own account", (await studentActiveClasses(prisma, s.at.id, record!.id, new Date())).length === 1);
  const nadia = await account("Nadia");
  await join(nadia);
  const [nadiaHere] = await s.records({ userId: nadia.id });
  await prisma.user.update({ where: { id: nadia.id }, data: { altPhone: await w.freePhone(), contactPhone: await w.freePhone() } });

  // Her own account's phone and email, typed by the branch: the answer of a contact nobody has.
  const branch = await realActions<{ lookupPersonByPhoneAction: (phone: string) => Promise<unknown>; createStudentAction: Action }>(`${C}/students/actions.ts`);
  const account2 = await realActions<{ linkAccountAction: Action }>(`${C}/account-link-actions.ts`);
  signIn(s.owner.id, s.at.id);
  const freeNumber = await w.freePhone();
  check("the branch types her account's phone: a number nobody has", sameJson(await branch.lookupPersonByPhoneAction(mona.phone!), await branch.lookupPersonByPhoneAction(freeNumber)));
  const registerWith = (email: string, phone: string, firstName: string) => branch.createStudentAction({}, form({ locale: "en", firstName, lastName: "Typed", firstNameAr: "اسم", lastNameAr: "مكتوب", phone: phone.replace("+20", "0"), email, gradeId: study.g1, educationSystemId: study.american, mutationId: randomUUID() }));
  const [withHers, withNew] = [await registerWith(mona.email!, await w.freePhone(), "Hers"), await registerWith(`${w.run}-nobody@kayedu.test`, await w.freePhone(), "New")];
  check("…and her email: a new student of the branch, as for an email nobody has", said(withHers) === said(withNew) && sameJson(Object.keys(withHers).sort(), Object.keys(withNew).sort()) && (await s.records({ lastName: "Typed" })).length === 2 && (await s.records({ userId: mona.id })).length === 1, json([withHers, withNew]));
  const salma = await s.bring("Salma", await w.freePhone());
  const byHand = await account2.linkAccountAction({}, form({ locale: "en", relation: "student", recordId: salma.id, intent: "link", account: nadia.email! }));
  check("the branch cannot link an account to a private student, whatever it types", byHand.error === "privateStudent" && (await s.records({ id: salma.id }))[0]!.user.authId === null, said(byHand));
  const { unlinkAccountAction } = await realActions<{ unlinkAccountAction: Action }>(`${C}/account-link-actions.ts`);
  const apart = await unlinkAccountAction({}, form({ locale: "en", relation: "student", recordId: nadiaHere!.id }));
  const [after] = await s.records({ id: nadiaHere!.id });
  const moved = await prisma.user.findFirst({ where: { email: nadia.email } });
  check("Unlink on a private record: every number and the email leave with the account, and none stays behind", apart.error === undefined && bare(after!) && after!.privateAt !== null && moved !== null && moved.id !== after!.userId && moved.phone === nadia.phone && moved.altPhone !== null && moved.contactPhone !== null, said(apart));
  signIn(s.teacher.id, s.at.id);
  const told = await s.notices(["TEACHER_LINK_USED", "STUDENT_JOINED_BY_LINK"]);
  check("the branch is told once for the link, the teacher of each student", told.filter((item) => item.kind === "TEACHER_LINK_USED").length === 2 && told.filter((item) => item.kind === "STUDENT_JOINED_BY_LINK" && item.userId === s.teacher.id).length === 2, json(told.map((item) => item.kind)));
  check("pressed again: already in the class", said(await join(mona)) === "alreadyEnrolled" && (await s.seats(record!)) === 1);

  // Someone who is at the branch already.
  const lara = await account("Lara");
  const laraHere = await s.student("Lara", { userId: lara.id, phone: await w.freePhone() });
  const laraPhone = (await prisma.studentProfile.findUniqueOrThrow({ where: { id: laraHere.id } })).phone;
  check("a student of the center who uses it stays the center's: no question, no change, a seat", (await join(lara)).status === "joined" && (await s.records({ id: laraHere.id }))[0]!.privateAt === null && (await s.records({ id: laraHere.id }))[0]!.phone === laraPhone && (await s.seats(laraHere)) === 1);
  const gone = await account("Gonegirl");
  const goneHere = await s.student("Gonegirl", { userId: gone.id, active: false });
  const barred = await account("Barred");
  await prisma.studentBlock.create({ data: scopedData(s.at.id, { blockedUserId: barred.id, scope: "TEACHER" as const, refId: s.teacher.id }) });
  check("deactivated or blocked by the branch: refused, and nothing is made", said(await join(gone)) === "blocked" && said(await join(barred)) === "blocked" && (await s.seats(goneHere)) === 0 && (await s.records({ userId: barred.id })).length === 0);
  const other = await account("Othergrade", { gradeId: study.g2 });
  const question = await join(other);
  check("another grade than the class's is asked about first", question.error === "studyMismatch" && (await s.records({ userId: other.id })).length === 0 && (await join(other, { studyOk: "true" })).status === "joined", said(question));
  check("the teacher cannot join their own class by it", said(await join(s.teacher)) === "ownClass" || !(await join(s.teacher)).status);

  const room = await prisma.room.create({ data: scopedData(s.at.id, { name: "One", capacity: 1 }) });
  const small = await s.klass(s.teacher.id, { roomId: room.id });
  const smallToken = (await make(small.id)).token!;
  await join(mona, {}, smallToken);
  const late = await account("Late");
  check("the class is full: said so, and no record is left at the branch", said(await join(late, {}, smallToken)) === "classFull" && (await s.records({ userId: late.id })).length === 0 && (await prisma.teacherStudentContact.count({ where: { phone: late.phone } })) === 0);

  // The right is over: the link too.
  await s.pay(s.teacher.id, -1);
  check("the premium ended: the link is dead, for the page and for a direct call", said(await join(late)) === "invalidLink" && (await previewClassLink(prisma, { userId: late.id, token })).ok === false && said(await make()) === "premiumRequired");
  await s.pay(s.teacher.id, 30);
  check("renewed: the same link works again", (await join(late)).status === "joined");
  await s.allow(s.teacher.id, false);
  const last = await account("Last");
  check("the branch stopped it: dead, with the answer of a link that never was", said(await join(last)) === "invalidLink" && json(await previewClassLink(prisma, { userId: last.id, token })) === json(await previewClassLink(prisma, { userId: last.id, token: "0".repeat(token.length) })));
  signIn(s.teacher.id, s.at.id);
  const [active] = await prisma.workspaceJoinLink.findMany({ where: { centerId: s.at.id, classGroupId: s.mine.id }, orderBy: { createdAt: "asc" } });
  check("…and the teacher can still switch it off", said(await many.revokeClassJoinLinkAction({}, form({ locale: "en", centerId: s.at.id, classId: s.mine.id, linkId: active!.id }))) === "revoked");
  await s.allow(s.teacher.id, true);
  check("switched off, it stays off", said(await join(last)) === "invalidLink");
  const kind = await privateTeacher(prisma, w, "roomlink");
  check("a workspace's link and a branch's are told apart", (await isBranchJoinToken(prisma, token)) && !(await isBranchJoinToken(prisma, "x")) && kind.at.id !== s.at.id);
  const fresh = (await make()).token!;
  const two = await account("Twice");
  const race = await Promise.all([joinClassByLink(prisma, { userId: two.id, token: fresh }), joinClassByLink(prisma, { userId: two.id, token: fresh })]);
  check("pressed twice at once: one record and one seat", (await s.records({ userId: two.id })).length === 1 && (await s.records({ userId: two.id }))[0]!.enrollments.length === 1 && race.some((row) => row.ok), json(race));
}

// ── 7. The desk, and money ──────────────────────────────────────────────────

async function desk(w: FamilyWorld, study: StudyCatalog) {
  console.log("\nThe desk, and money");
  const s = await school(w, study, "desk");
  const reception = await w.person("desk-one");
  await prisma.membership.create({ data: scopedData(s.at.id, { userId: reception.id, role: "RECEPTIONIST", joinedAt: new Date(), firstName: "Desk", lastName: "One" }) });
  await ensureDefaultPaymentMethods(prisma, s.at.id);
  const [cash] = await listActivePaymentMethods(prisma, s.at.id);
  const [phone, parentPhone, nobodys, usualPhone] = [await w.freePhone(), await w.freePhone(), await w.freePhone(), await w.freePhone()];
  const salma = await s.bring("Salma", phone, { parentPhone, altPhone: await w.freePhone(), email: `${w.run}-salma@kayedu.test`, parentFirstName: "Mourad", parentLastName: "Hidden" });
  const usual = await s.student("Usual", { phone: usualPhone });
  await s.enrol(usual, s.mine.id);

  type Found = { id: string; primary?: string }[];
  const students = await realActions<{ searchStudentsTypeAheadAction: (query: string) => Promise<Found>; lookupPersonByPhoneAction: (phone: string) => Promise<unknown>; createStudentAction: Action; updateStudentAction: Action }>(`${C}/students/actions.ts`);
  const front = await realActions<{ searchStudentsForReceptionAction: (query: string) => Promise<Found>; resolveReceptionInputAction: (session: string, raw: string, locale: string) => Promise<{ kind: string }>; checkInAction: Action }>(`${C}/reception/actions.ts`);
  const sessions = await realActions<{ searchAddAttendeeCandidatesAction: (session: string, query: string) => Promise<Found> }>(`${C}/sessions/actions.ts`);
  const classes = await realActions<{ searchEnrollCandidatesAction: (id: string, query: string) => Promise<Found>; enrollStudentAction: Action }>(`${C}/classes/actions.ts`);
  const books = await realActions<{ searchWorkbookBuyersAction: (query: string) => Promise<Found> }>(`${C}/workbooks/actions.ts`);
  const today = await s.session(s.mine.id, s.teacher.id, 0, { startTime: "00:00", endTime: "23:59" });
  const next = await s.klass(s.colleague.id);
  signIn(s.owner.id, s.at.id);
  const everywhere = (query: string) => Promise.all([
    students.searchStudentsTypeAheadAction(query), front.searchStudentsForReceptionAction(query), sessions.searchAddAttendeeCandidatesAction(today.id, query),
    classes.searchEnrollCandidatesAction(next.id, query), books.searchWorkbookBuyersAction(query),
  ]);
  const has = (found: Found[], record: { id: string }) => found.map((rows) => rows.some((row) => row.id === record.id));
  const [byName, byCode] = [has(await everywhere("Salma"), salma), has(await everywhere(salma.studentCode), salma)];
  // Someone already in the class is not a candidate for the session's "Add": the others are the ones that count.
  check("the branch finds a private student by name and by code, wherever it finds any other", byName.filter(Boolean).length >= 4 && byCode.filter(Boolean).length >= 4, json([byName, byCode]));
  const normal = has(await everywhere("Usual"), usual);
  check("…the same places as for the center's own student", sameJson(byName, normal), json([byName, normal]));
  const local = (value: string) => value.replace("+20", "0");
  const typedWays = [phone, local(phone), local(phone).slice(0, 8), phone.slice(-6), parentPhone, `${w.run}-salma@kayedu.test`];
  const empty = (await Promise.all(typedWays.map(everywhere))).flat().every((rows) => rows.length === 0);
  check("her phone, a part of it, her parent's phone and her email find nobody, anywhere", empty);
  const scanned = [await front.resolveReceptionInputAction(today.id, local(phone), "en"), await front.resolveReceptionInputAction(today.id, local(nobodys), "en"), await front.resolveReceptionInputAction(today.id, salma.studentCode, "en")];
  check("the scanner answers her number as a number nobody has, and her code as hers", json(scanned[0]).replaceAll(local(phone), "#") === json(scanned[1]).replaceAll(local(nobodys), "#") && scanned[2]!.kind === "ready", json(scanned));
  check("so does \"is this phone registered?\"", sameJson(await students.lookupPersonByPhoneAction(phone), await students.lookupPersonByPhoneAction(nobodys)));
  const register = (firstName: string, number: string) => students.createStudentAction({}, form({ locale: "en", firstName, lastName: "Private", firstNameAr: "سلمى", lastNameAr: "خاص", phone: local(number), gradeId: study.g1, educationSystemId: study.american, mutationId: randomUUID() }));
  const [hers, free] = [await register("Salma", phone), await register("Zeina", nobodys)];
  const twin = (await s.records({ phone }))[0];
  check("the branch registers that number itself: an ordinary new student, with the very answer of a free number", said(hers) === said(free) && sameJson(Object.keys(hers).sort(), Object.keys(free).sort()) && twin?.privateAt === null, json([hers, free]));
  const alike = await sameNameAmong(prisma, s.at.id, [salma.id, twin!.id, usual.id]);
  check("…and the branch is shown \"Same name\" on both, so it can tell", alike.has(salma.id) && alike.has(twin!.id) && !alike.has(usual.id));
  const edit = await students.updateStudentAction({}, form({ locale: "en", studentProfileId: salma.id, firstName: "Salma", lastName: "Corrected", firstNameAr: "سلمى", lastNameAr: "خاص", phone: local(nobodys), gradeId: study.g1, educationSystemId: study.american }));
  check("a phone typed on her record by a direct call is refused", edit.error === "privateStudent" && (await s.records({ id: salma.id }))[0]!.phone === null, said(edit));
  const names = await students.updateStudentAction({}, form({ locale: "en", studentProfileId: salma.id, firstName: "Salma", lastName: "Corrected", firstNameAr: "سلمى", lastNameAr: "خاص", gradeId: study.g1, educationSystemId: study.american }));
  check("the branch corrects her name and grade as for anybody", !names.error && !names.fieldErrors && (await s.records({ id: salma.id }))[0]!.lastName === "Corrected", said(names));
  check("…the teacher's own words stay as they were", (await s.copies())[0]!.lastName === "Private" && (await s.copies())[0]!.phone === phone);
  check("the branch enrols her in another class", !(await classes.enrollStudentAction({}, form({ locale: "en", classGroupId: next.id, studentProfileId: salma.id }))).error && (await s.seats(salma, next.id)) === 1);

  // Money: the same as for anybody, to the piastre.
  signIn(reception.id, s.at.id);
  const press = (record: { id: string }) => front.checkInAction({}, form({ locale: "en", sessionId: today.id, studentProfileId: record.id, joinAs: "session", paymentMethodId: cash!.id }));
  const results = [said(await press(salma)), said(await press(usual))];
  const row = (record: { id: string }) => prisma.sessionAttendee.findFirstOrThrow({ where: { sessionId: today.id, studentProfileId: record.id }, include: { payments: true } });
  const [paid, normalPaid] = [(await row(salma)).payments, (await row(usual)).payments];
  const frozen = (payment: (typeof paid)[number]) => [payment.amount, payment.priceSnapshot, payment.centerShareSnapshot, payment.teacherShareSnapshot, payment.discountSnapshot, payment.paymentMethodId];
  check("the desk checks her in and takes the money, exactly as for the other", results.join() === "saved,saved" && paid.length === 1 && normalPaid.length === 1 && sameJson(frozen(paid[0]!), frozen(normalPaid[0]!)) && paid[0]!.centerShareSnapshot === 2_500, json([results, paid.map(frozen), normalPaid.map(frozen)]));

  // On hold and switched off: she still comes, pays and is settled.
  await s.pay(s.teacher.id, -1);
  await s.allow(s.teacher.id, false);
  const past = await s.session(s.mine.id, s.teacher.id, -3);
  for (const record of [salma, usual]) {
    const attended = await createAttendance(prisma, { centerId: s.at.id, sessionId: past.id, studentProfileId: record.id, enrollmentId: null, isDropIn: false, recordedBy: reception.id }, { historicalBackfill: true, status: "PRESENT" });
    const taken = await prisma.$transaction((tx) => recordPayment(tx, s.at.id, attended.id, cash!.id, reception.id, { historicalBackfill: true }));
    if (!taken.ok) throw new Error(`fixture: payment ${json(taken)}`);
  }
  await closeSession(prisma, s.at.id, past.id, { closedBy: s.owner.id });
  const settled = await prisma.$transaction((tx) => payTeacherForSession(tx, s.at.id, past.id, s.owner.id, { paidWith: [{ paymentMethodId: cash!.id, amount: 15_000 }] }));
  check("with the right gone she still comes, pays, and is settled with the others", settled.ok && settled.settlement.totalAmount === 15_000 && settled.settlement.status === "PAID" && (await prisma.settlementClaim.count({ where: { settlementId: settled.settlement.id } })) === 2, json(settled));
  check("…and stays private", (await s.records({ id: salma.id }))[0]!.privateAt !== null && (await privateStudentsAmong(prisma, s.at.id, [salma.id], "en")).get(salma.id)?.teachers.join() === "Ahmed Teacher desk");
}

// ── 8. Who reads the teacher's own contacts ─────────────────────────────────

async function reads(w: FamilyWorld, study: StudyCatalog) {
  console.log("\nWho reads the teacher's own contacts");
  const s = await school(w, study, "reads");
  const far = await school(w, study, "readsfar");
  const phone = await w.freePhone();
  const salma = await s.bring("Salma", phone);
  const helper = await w.person("reads-helper");
  const link = await prisma.teacherAssistant.create({ data: { teacherUserId: s.teacher.id, assistantUserId: helper.id, preset: "CO_TEACHER", grants: { create: PRESET_PERMISSIONS.CO_TEACHER.map((permission) => ({ permission })) } } });
  const at = { centerId: s.at.id, studentProfileId: salma.id };
  const contact = (viewer: { teacherUserId: string; assistantUserId?: string }) => ownContactOf(prisma, viewer, at);
  const asHelper = { teacherUserId: s.teacher.id, assistantUserId: helper.id };
  check("the teacher reads their own", (await contact({ teacherUserId: s.teacher.id }))?.phone === phone);
  check("another teacher of the branch, by the student's id: nothing", (await contact({ teacherUserId: s.colleague.id })) === null && (await ownPhonesOf(prisma, { teacherUserId: s.colleague.id }, { centerId: s.at.id, studentProfileIds: [salma.id] })).size === 0 && (await ownStudentIdsByPhone(prisma, { centerId: s.at.id, teacherUserId: s.colleague.id, phone })).length === 0);
  check("at another branch, with the same ids: nothing", (await ownContactOf(prisma, { teacherUserId: s.teacher.id }, { centerId: far.at.id, studentProfileId: salma.id })) === null);
  check("an assistant without \"students' phones\": nothing", (await contact(asHelper)) === null && (await ownPhonesOf(prisma, asHelper, { centerId: s.at.id, studentProfileIds: [salma.id] })).size === 0);
  await prisma.assistantPermissionGrant.create({ data: { assistantId: link.id, permission: "students.phones" } });
  check("…with it: the teacher's own copy", (await contact(asHelper))?.phone === phone && (await ownPhonesOf(prisma, asHelper, { centerId: s.at.id, studentProfileIds: [salma.id] })).get(salma.id)?.phone === phone);
  await s.pay(s.teacher.id, -1);
  check("…and not after the teacher's premium ended, while the teacher still reads it", (await contact(asHelper)) === null && (await contact({ teacherUserId: s.teacher.id }))?.phone === phone);
  await s.pay(s.teacher.id, 30);
  await prisma.teacherAssistant.update({ where: { id: link.id }, data: { revokedAt: new Date() } });
  check("…nor after they were removed", (await contact(asHelper)) === null);
  const stranger = await w.person("reads-stranger");
  check("a stranger who says they assist: nothing", (await contact({ teacherUserId: s.teacher.id, assistantUserId: stranger.id })) === null);

  // The teacher's search: a whole phone of their own finds her; a colleague's finds nobody.
  const find = (as: { id: string }, classId: string, query: string) => {
    signIn(as.id, s.at.id);
    return own.findOwnStudentAction({}, form({ locale: "en", centerId: s.at.id, placeKind: "class", placeId: classId, query }));
  };
  check("the teacher finds her by the whole phone; a colleague by it finds nobody", (await find(s.teacher, s.mine.id, phone)).students?.[0]?.id === salma.id && (await find(s.colleague, s.theirs.id, phone)).students?.length === 0);
}

// ── 9. What is really sent ──────────────────────────────────────────────────

async function pages(w: FamilyWorld, study: StudyCatalog) {
  console.log("\nWhat the pages send");
  const s = await school(w, study, "pages");
  const secret = { phone: await w.freePhone(), altPhone: await w.freePhone(), parentPhone: await w.freePhone(), parentAltPhone: await w.freePhone() };
  const words = { email: "salmasecret@kayedu.test", parentFirstName: "Mouradsecret", parentLastName: "Fathersecret", parentFirstNameAr: "مرادسري", parentLastNameAr: "والدسري" };
  const salma = await s.bring("Salma", secret.phone, { ...secret, ...words });
  await s.session(s.mine.id, s.teacher.id, 4);
  const usualPhone = await w.freePhone();
  const usual = await s.student("Salma", { lastName: "Private", phone: usualPhone, parentPhone: await w.freePhone() });
  await s.enrol(usual, s.mine.id);
  await s.enrol(usual, s.theirs.id);

  // One with an account of her own, by the link, and a parent of hers.
  signIn(s.teacher.id, s.at.id);
  const { JOIN_LINK_DURATIONS } = await import("../lib/validation/workspace-join-links.ts");
  const made = await many.createClassJoinLinkAction({}, form({ locale: "en", centerId: s.at.id, classId: s.mine.id, duration: JOIN_LINK_DURATIONS[0]! }));
  const herPhone = await w.freePhone();
  const mona = await w.person("monasecret", { first: "Mona", phone: herPhone, intent: "STUDENT" });
  await prisma.user.update({ where: { id: mona.id }, data: { gradeId: study.g1, educationSystemId: study.american, emailVerifiedAt: new Date(), altPhone: await w.freePhone() } });
  signIn(mona.id, s.at.id);
  const joined = await door.joinClassByLinkAction({}, form({ locale: "en", token: made.token! }));
  const [linked] = await s.records({ userId: mona.id });
  const dadPhone = await w.freePhone();
  const dad = await w.person("dadsecret", { first: "Dadsecret", phone: dadPhone, intent: "PARENT" });
  if (linked) await w.accept(dad, await w.codeFrom(s.at, linked, s.manager));
  check("fixture: she joined, and her father has a code", joined.status === "joined" && linked !== undefined, said(joined));

  await ensureDefaultPaymentMethods(prisma, s.at.id);
  const [cash] = await listActivePaymentMethods(prisma, s.at.id);
  const past = await s.session(s.mine.id, s.teacher.id, -2);
  const today = await s.session(s.mine.id, s.teacher.id, 0, { startTime: "00:00", endTime: "23:59" });
  for (const record of [salma, linked!, usual]) {
    const row = await createAttendance(prisma, { centerId: s.at.id, sessionId: past.id, studentProfileId: record.id, enrollmentId: null, isDropIn: false, recordedBy: s.owner.id }, { historicalBackfill: true, status: record === usual ? "PRESENT" : "ABSENT" });
    if (record === usual) await prisma.$transaction((tx) => recordPayment(tx, s.at.id, row.id, cash!.id, s.owner.id, { historicalBackfill: true }));
  }
  await prisma.enrollment.updateMany({ where: { centerId: s.at.id }, data: { activeSince: new Date(Date.now() - 20 * DAY) } });
  // Absent often enough to be on Follow up.
  for (const offset of [-3, -4, -5]) {
    const before = await s.session(s.mine.id, s.teacher.id, offset);
    for (const record of [salma, linked!, usual]) {
      await createAttendance(prisma, { centerId: s.at.id, sessionId: before.id, studentProfileId: record.id, enrollmentId: null, isDropIn: false, recordedBy: s.owner.id }, { historicalBackfill: true, status: "ABSENT" });
    }
    await closeSession(prisma, s.at.id, before.id, { closedBy: s.owner.id });
  }
  await closeSession(prisma, s.at.id, past.id, { closedBy: s.owner.id });
  await prisma.studentProfile.update({ where: { id: linked!.id }, data: { guardianConsentNeeded: true } });
  const membership = await prisma.membership.findFirstOrThrow({ where: { centerId: s.at.id, userId: s.teacher.id } });
  const admin = await w.person("pages-admin");
  await prisma.user.update({ where: { id: admin.id }, data: { isPlatformAdmin: true } });
  const reception = await w.person("pages-desk");
  await prisma.membership.create({ data: scopedData(s.at.id, { userId: reception.id, role: "RECEPTIONIST", joinedAt: new Date(), firstName: "Desk", lastName: "One" }) });
  await prisma.changeRequest.create({ data: scopedData(s.at.id, { type: "BRING_STUDENTS" as const, requestedBy: s.colleague.id, payload: { v: 1, note: "Mine" } }) });
  const helper = await w.person("pages-helper");
  await prisma.teacherAssistant.create({ data: { teacherUserId: s.teacher.id, assistantUserId: helper.id, preset: "CO_TEACHER", grants: { create: PRESET_PERMISSIONS.CO_TEACHER.map((permission) => ({ permission })) } } });

  const P = "app/[locale]/(print)";
  const staff = (locale: "en" | "ar"): (PageRequest & { key: string })[] => [
    ...[s.owner, reception].flatMap((who) => [
      { key: "students", userId: who.id, locale, file: `${C}/students/page.tsx` },
      { key: "student", userId: who.id, locale, file: `${C}/students/[id]/page.tsx`, params: { id: salma.id } },
      { key: "student linked", userId: who.id, locale, file: `${C}/students/[id]/page.tsx`, params: { id: linked!.id } },
      { key: "session today", userId: who.id, locale, file: `${C}/sessions/[id]/page.tsx`, params: { id: today.id } },
      { key: "session past", userId: who.id, locale, file: `${C}/sessions/[id]/page.tsx`, params: { id: past.id } },
      { key: "reception", userId: who.id, locale, file: `${C}/reception/page.tsx`, search: { q: salma.studentCode } },
      { key: "follow up", userId: who.id, locale, file: `${C}/follow-up/page.tsx` },
      { key: "paper", userId: who.id, locale, file: `${P}/students/[id]/paper/page.tsx`, params: { id: salma.id } },
    ]),
    { key: "students found", userId: s.owner.id, locale, file: `${C}/students/page.tsx`, search: { q: "Salma" } },
    { key: "class", userId: s.owner.id, locale, file: `${C}/classes/[id]/page.tsx`, params: { id: s.mine.id } },
    { key: "teacher", userId: s.owner.id, locale, file: `${C}/teachers/[id]/page.tsx`, params: { id: membership.id } },
    { key: "approvals", userId: s.owner.id, locale, file: `${C}/approvals/page.tsx`, search: { tab: "privateStudents" } },
    { key: "audit", userId: s.owner.id, locale, file: `${C}/audit/page.tsx` },
    { key: "paper linked", userId: s.owner.id, locale, file: `${P}/students/[id]/paper/page.tsx`, params: { id: linked!.id } },
    { key: "consent", userId: s.owner.id, locale, file: `${P}/students/[id]/consent/page.tsx`, params: { id: linked!.id } },
    { key: "card", userId: s.owner.id, locale, file: `${P}/students/[id]/card/page.tsx`, params: { id: linked!.id } },
    { key: "report", userId: s.owner.id, locale, file: `${P}/students/[id]/report/page.tsx`, params: { id: linked!.id } },
    { key: "report class", userId: s.owner.id, locale, file: `${P}/classes/[id]/report/page.tsx`, params: { id: s.mine.id } },
    { key: "sheet", userId: s.owner.id, locale, file: `${P}/sessions/[id]/print/page.tsx`, params: { id: past.id } },
  ];
  const T2 = "app/[locale]/(teacher)/teacher";
  const teachers = (locale: "en" | "ar"): (PageRequest & { key: string })[] => [
    { key: "own class", userId: s.teacher.id, locale, file: `${T2}/classes/[id]/page.tsx`, params: { id: s.mine.id } },
    { key: "own student", userId: s.teacher.id, locale, file: `${T2}/students/[id]/page.tsx`, params: { id: salma.id } },
    { key: "own session", userId: s.teacher.id, locale, file: `${T2}/sessions/[id]/page.tsx`, params: { id: past.id } },
    { key: "own usual", userId: s.teacher.id, locale, file: `${T2}/students/[id]/page.tsx`, params: { id: usual.id } },
    { key: "bring", userId: s.teacher.id, locale, file: `${T2}/students/bring/page.tsx`, search: { class: s.mine.id } },
    { key: "branches", userId: s.teacher.id, locale, file: `${T2}/centers/page.tsx` },
    { key: "colleague class", userId: s.colleague.id, locale, file: `${T2}/classes/[id]/page.tsx`, params: { id: s.theirs.id } },
    { key: "colleague student", userId: s.colleague.id, locale, file: `${T2}/students/[id]/page.tsx`, params: { id: salma.id } },
    { key: "helper class", userId: helper.id, locale, file: "app/[locale]/(assistant)/assistant/[teacherId]/classes/[id]/page.tsx", params: { teacherId: s.teacher.id, id: s.mine.id } },
  ];
  const requests = [...staff("en"), ...staff("ar"), ...teachers("en"), ...teachers("ar")];
  // Four processes: a page is a page in each of them.
  const got = pageOutputs(requests.map(({ file, userId, locale, params, search }): PageRequest => ({ file, userId, locale, params, search }))).map((row, index) => ({ ...row, key: requests[index]!.key, locale: requests[index]!.locale as "en" | "ar", branch: index < staff("en").length * 2 }));
  const names = (rows: typeof got) => rows.map((row) => `${row.key} ${row.locale}`).join();
  const stopped = got.filter((row) => row.stopped.length > 0 && row.key !== "colleague student");
  check("every page opens, in both languages", stopped.length === 0, stopped.map((row) => `${row.key} ${row.locale}: ${row.stopped.join()}`).join(" | "));
  const unsaid = got.filter((row) => /MISSING_MESSAGE|PrivateStudent\.|BringMany\.|BringStudents\.|OwnContact\./.test(row.output));
  check("no text is missing", unsaid.length === 0, names(unsaid));

  const numbers = [...Object.values(secret), herPhone, dadPhone, (await prisma.user.findUniqueOrThrow({ where: { id: mona.id } })).altPhone!];
  const texts = [...Object.values(words), mona.email!, dad.email!, "Dadsecret", dad.id];
  const branch = got.filter((row) => row.branch);
  const leaks = (rows: typeof got) => rows.flatMap((row) => [...numbers.filter((phone) => holds(row.output, phone)).map((phone) => `${row.key} ${row.locale}: ${phone.slice(-4)}`), ...texts.filter((text) => row.output.includes(text)).map((text) => `${row.key} ${row.locale}: ${text}`)]);
  check(`none of ${numbers.length} numbers, emails or parents' names is in any page the branch opens (${branch.length} pages)`, leaks(branch).length === 0, leaks(branch).join(" | "));
  // The same reading does find what is there, so an empty answer means something.
  check("…while the center's own student's number is on them", branch.some((row) => row.key === "class" && holds(row.output, usualPhone)) || branch.some((row) => row.key === "students" && holds(row.output, usualPhone)));
  // Drawn on the server, or handed to the component that draws it in the browser.
  const whose = (output: string) => output.includes("Private student of Ahmed Teacher pages") || output.includes('"privateOf":["Ahmed Teacher pages"]') || output.includes('"teachers":["Ahmed Teacher pages"]');
  const beside = ["students", "student", "session past", "class", "reception", "follow up"].flatMap((key) => branch.filter((row) => row.key === key && row.locale === "en" && !whose(row.output)));
  check("beside the name: whose private student this is", beside.length === 0, names(beside));
  const contact = ["student", "student linked", "paper", "paper linked"].flatMap((key) => branch.filter((row) => row.key === key && row.locale === "en" && !row.output.includes("Ahmed Teacher pages contacts this student.")));
  check("where a phone would be: who contacts them", contact.length === 0, names(contact));
  check("\"Same name\" on the list and on the student's page", branch.filter((row) => ["students found", "student"].includes(row.key) && row.locale === "en").every((row) => /Same name|"sameName":true/.test(row.output)), names(branch.filter((row) => ["students found", "student"].includes(row.key) && row.locale === "en" && !/Same name|"sameName":true/.test(row.output))));
  check("her father is a parent with no name", branch.filter((row) => row.key === "student linked" && row.locale === "en").every((row) => row.output.includes("Parent 1") || !row.output.includes("Parents")));

  const at = (key: string) => got.filter((row) => row.key === key);
  check("the teacher reads their own contact on the class, the student and the session", [...at("own class"), ...at("own student"), ...at("own session")].every((row) => holds(row.output, secret.phone)), names([...at("own class"), ...at("own student"), ...at("own session")].filter((row) => !holds(row.output, secret.phone))));
  check("…and no number of the center's own student", [...at("own usual"), ...at("own class")].every((row) => !holds(row.output, usualPhone)), names([...at("own usual"), ...at("own class")].filter((row) => holds(row.output, usualPhone))));
  check("another teacher, and an assistant without the permission, read none of it", leaks([...at("colleague class"), ...at("colleague student"), ...at("helper class")]).length === 0, leaks([...at("colleague class"), ...at("colleague student"), ...at("helper class")]).join(" | "));

  // The export, the notices and the audit rows.
  const sheets = await centerExport(prisma, { centerId: s.at.id, locale: "en", timeZone: "Africa/Cairo", range: { from: null, to: null }, text: (key) => key });
  let written = "";
  let ofWhom = 0;
  for await (const sheet of sheets.sheets) {
    for await (const page of sheet.pages) {
      for (const row of page) {
        const line = json(row);
        written += line;
        if (line.includes("Ahmed Teacher pages") && line.includes(salma.studentCode)) ofWhom += 1;
      }
    }
  }
  check("the center's Excel has her row, says whose she is, and none of her contact", written.includes(salma.studentCode) && ofWhom > 0 && !numbers.some((phone) => holds(written, phone)) && !texts.some((text) => written.includes(text)), `${written.length} characters, ${ofWhom}`);
  const told = json([await prisma.notification.findMany({ where: { centerId: s.at.id } }), await prisma.auditLog.findMany({ where: { centerId: s.at.id } }), await prisma.changeRequest.findMany({ where: { centerId: s.at.id } })]);
  check("no notice, audit row or request holds any of it", !numbers.some((phone) => holds(told, phone)) && ![...Object.values(words), mona.email!, dad.email!, "Dadsecret"].some((text) => told.includes(text)));
}

try {
  wall();
  await withStudyWorld(prisma, STEM, async (w, study) => {
    // One part that breaks does not hide the answers of the others.
    const only = process.argv.slice(2);
    for (const part of [database, right, byHand, manyAtOnce, link, desk, reads, pages].filter((item) => only.length === 0 || only.includes(item.name))) {
      await part(w, study).catch((error: unknown) => check(`${part.name} ran to its end`, false, error instanceof Error ? (error.stack ?? "") : String(error)));
    }
  });
} catch (error) {
  failures += 1;
  console.error(error);
} finally {
  await closeRealActions();
  await prisma.$disconnect();
}

console.log(failures === 0 ? "\nAll private-students checks passed." : `\n${failures} private-students check(s) failed.`);
process.exit(failures === 0 ? 0 : 1);
