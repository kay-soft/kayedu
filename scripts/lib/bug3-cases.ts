import { randomUUID } from "node:crypto";
import { readdirSync } from "node:fs";
import { join } from "node:path";

import type { PrismaClient } from "@prisma/client";

import { linkAccountByHand, linkLoginToPerson, moveLogin } from "../../lib/db/account-link.ts";
import { branchRecordsOf, classStudyTarget, fillStudyFromRecords, sessionStudyTarget, studyRecords } from "../../lib/db/account-study.ts";
import { createClassWithNewTeacher } from "../../lib/db/class-sessions.ts";
import { FAMILY_LIMITS } from "../../lib/db/family-access.ts";
import { familyAccessForStudent, issueBranchCode, issueStudentInvitation, regenerateStudentInvitation, revokeStudentInvitation } from "../../lib/db/parents.ts";
import { analyseImport, importLists, STUDENT_COLUMNS } from "../../lib/db/people-import.ts";
import { sessionBuyers } from "../../lib/db/session-buyers.ts";
import { sellSessionWorkbooksOrThrow, SessionWorkbookRefusal, sessionsSellingToday } from "../../lib/db/session-workbooks.ts";
import { describeGradeWarning, newStudentStudyWarning, studentStudyCheck, studyQuestion } from "../../lib/db/staff-add.ts";
import { studentIdForForm, writeStudentRecord } from "../../lib/db/student-writes.ts";
import { createTeacherMembership } from "../../lib/db/teacher-membership.ts";
import { scopedData } from "../../lib/db/tenant-scope.ts";
import { ensureDefaultPaymentMethods, listActivePaymentMethods } from "../../lib/db/payment-methods.ts";
import { createWorkbook } from "../../lib/db/workbooks.ts";
import { addWorkspaceStudent } from "../../lib/db/workspace-students.ts";
import { studentStudyDifference, studyMismatch, type StudyPair } from "../../lib/grade-warning.ts";
import { newStudentOptions, offeredValue, prefillFromQuery } from "../../lib/new-student-prefill.ts";
import { ALL_STUDY, clearedStudyParams, ownStudyFilter } from "../../lib/own-study-filter.ts";
import { dateKey, dayMarker, todayInTimezone, zonedDateTimeToUtc } from "../../lib/scheduling.ts";
import { buyerGroups, typedBuyer, type SessionBuyer } from "../../lib/session-buyers.ts";
import { rowAfterRemoval, staysOnPage } from "../../lib/stay-on-page.ts";
import { studentContact } from "../../lib/student-facts.ts";
import { teacherDefaultSubject } from "../../lib/teacher-subject.ts";
import { withFamilyWorld, type FamilyWorld } from "./go3b-world.ts";
import { closeRealActions, form, realActions, signIn } from "./real-actions.ts";
import { sameJson } from "./same-json.ts";
import { readSource } from "./source.ts";

/**
 * **BUG3 — the desk, students and parents.** Which gate runs what:
 * `check:people` `newStudentCases` (notes 7, 8, 11) and `importStudyCases`,
 * `check:enrollment` `staffStudyCases` and `check:student-portal`
 * `studentStudyCases` (note 12), `check:phone-match` `linkedStudyCases`
 * (note 13), `check:parent` `twoParentCases` (note 14) and
 * `oneTimeWindowCases` (note 15), `check:class-creation`
 * `defaultSubjectCases` (note 16), `check:workbooks` `sessionBuyerCases`
 * (note 5). After BUG3: `check:people` `addedTogetherCases` and
 * `check:workspaces` `workspaceAddTwiceCase` (D-BUG3-13), `check:parent`
 * `branchTeacherCodeCases` — these run the pages' own Server Actions.
 */

type Check = (name: string, passed: boolean, detail?: string) => void;

const TZ = "Africa/Cairo";
const DAY = 24 * 60 * 60 * 1000;
const ROOT = join(import.meta.dirname, "..", "..");
const read = (path: string) => readSource(join(ROOT, path));
/** The code alone: a rule named in a comment proves nothing. */
const code = (path: string) => read(path).replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
const json = (value: unknown) => JSON.stringify(value);
const texts = { en: JSON.parse(read("messages/en.json")), ar: JSON.parse(read("messages/ar.json")) };
const NONE: StudyPair = { gradeId: null, educationSystemId: null };

/** Every `.ts`/`.tsx` file under a folder, as repo paths. */
const sources = (folder: string): string[] =>
  readdirSync(join(ROOT, folder), { recursive: true, encoding: "utf8" })
    .map((name) => `${folder}/${name.replaceAll("\\", "/")}`)
    .filter((path) => /\.tsx?$/.test(path));

/** The body of one exported action. */
function actionBody(path: string, name: string): string {
  const source = code(path);
  const start = source.indexOf(`export async function ${name}(`);
  if (start < 0) return "";
  const end = source.indexOf("\nexport ", start + 1);
  return source.slice(start, end < 0 ? undefined : end);
}

/** `first` is in the text, and before `then`. */
const before = (text: string, first: string, then: string) => text.includes(first) && text.includes(then) && text.indexOf(first) < text.indexOf(then);

/** Two grades and two systems, offered at each place, named "<run> G1"…; removed after the world. */
export async function withStudyWorld(
  prisma: PrismaClient,
  tag: string,
  body: (w: FamilyWorld, study: StudyCatalog) => Promise<void>,
): Promise<void> {
  const grades: string[] = [];
  const systems: string[] = [];
  try {
    await withFamilyWorld(prisma, tag, async (w) => {
      const grade = async (name: string, active = true) => {
        const row = await prisma.catalogGrade.create({ data: { nameEn: `${w.run} ${name}`, nameAr: `${w.run} ${name} ع`, active } });
        grades.push(row.id);
        return row.id;
      };
      const system = async (name: string, active = true) => {
        const row = await prisma.catalogEducationSystem.create({ data: { nameEn: `${w.run} ${name}`, nameAr: `${w.run} ${name} ع`, active } });
        systems.push(row.id);
        return row.id;
      };
      const [g1, g2, goneGrade] = [await grade("G1"), await grade("G2"), await grade("Gone", false)];
      const [american, ig] = [await system("American"), await system("IG")];
      const offer = async (centerId: string) => {
        await prisma.centerCatalogSelection.createMany({
          data: [
            ...[g1, g2].map((gradeId) => scopedData(centerId, { kind: "GRADE" as const, gradeId })),
            ...[american, ig].map((educationSystemId) => scopedData(centerId, { kind: "EDUCATION_SYSTEM" as const, educationSystemId })),
          ],
        });
      };
      await body(w, { g1, g2, goneGrade, american, ig, offer });
    });
  } finally {
    await prisma.catalogGrade.deleteMany({ where: { id: { in: grades } } });
    await prisma.catalogEducationSystem.deleteMany({ where: { id: { in: systems } } });
  }
}
export type StudyCatalog = { g1: string; g2: string; goneGrade: string; american: string; ig: string; offer: (centerId: string) => Promise<void> };

// ── check:people — notes 7, 8 and 11 ────────────────────────────────────────

export function newStudentCases(check: Check): void {
  console.log("\nBUG3 (note 7): what was typed and not found starts the new-student form");
  const starts = (query: string, wanted: object) => sameJson(prefillFromQuery(query), wanted);
  check("a phone fills the phone, however it was typed", starts("01012345678", { phone: "+20 101 234 5678" }) && starts("+20 101 234 5678", { phone: "+20 101 234 5678" }) && starts("٠١٠١٢٣٤٥٦٧٨", { phone: "+20 101 234 5678" }));
  check("part of a phone is kept to be finished", starts("0101 23", { phone: "010123" }) && starts("+20 101 23", { phone: "010123" }));
  check("a name fills the name in the language it was typed in, the rest as the last name", starts("Laila", { firstName: "Laila" }) && starts("  Laila  Al Sayed ", { firstName: "Laila", lastName: "Al Sayed" }) && starts("ليلى موسى", { firstNameAr: "ليلى", lastNameAr: "موسى" }));
  check("an email fills the email", starts("Laila@Example.com", { email: "laila@example.com" }));
  check("a student code, a scanned card or mixed text fills nothing", ["1004", "101234", "010", "KE:abc123", "laila 1004", "laila ليلى", "", "   "].every((query) => starts(query, {})));

  const offered = newStudentOptions(
    [{ id: "a", name: "G1", active: true, catalogActive: true }, { id: "b", name: "G2", active: false, catalogActive: true }, { id: "c", name: "G3", active: true, catalogActive: false }],
    [],
    { inactive: "off", none: "None" },
  );
  check("the class's grade starts the form only while this branch offers it", sameJson(offered.grades, [{ value: "a", label: "G1" }, { value: "b", label: "G2 · off" }]) && offeredValue(offered.grades, "a") === "a" && offeredValue(offered.grades, "c") === "" && offeredValue(offered.grades, null) === "");

  const form = code("app/[locale]/(center)/students/student-form.tsx");
  const opened: [string, string][] = [
    ["the desk (a session's card)", "app/[locale]/(center)/reception/session-check-in.tsx"],
    ["the desk", "app/[locale]/(center)/reception/page.tsx"],
    ["the class page", "app/[locale]/(center)/classes/[id]/page.tsx"],
  ];
  for (const [where, path] of opened) check(`${where} opens the new-student form with what the search holds`, /<AddStudentDialog\b[\s\S]*?(?:searchInputId|query)=/.test(code(path)));
  check("the session page's form starts from the same rule", /prefillFromQuery\(/.test(code("app/[locale]/(center)/sessions/[id]/add-attendee-panel.tsx")));
  check("the form reads the search at the moment it opens", /prefillFromQuery\(/.test(code("app/[locale]/(center)/students/add-student-dialog.tsx")) && /prefill/.test(form));

  console.log("\nBUG3 (note 8): choosing a student keeps the place on the page");
  check(
    "an address of the page itself keeps the scroll; another page starts at its top",
    staysOnPage("?q=1", "/classes/1") && staysOnPage("/classes/1?studentId=2", "/classes/1") && staysOnPage("/classes/1#row", "/classes/1") && !staysOnPage("/students/2", "/classes/1") && !staysOnPage("/classes/12", "/classes/1"),
  );
  check("the row after a removed one takes the focus; the last one hands it back a row; an empty list hands it to the search", rowAfterRemoval(1, 3) === 1 && rowAfterRemoval(3, 3) === 2 && rowAfterRemoval(0, 0) === null);
  check("every search-and-pick field asks that rule", /router\.push\(result\.href, \{ scroll: !staysOnPage\(result\.href, pathname\) \}\)/.test(code("components/center/type-ahead-search.tsx")));
  const jumping = [...sources("app"), ...sources("components")].filter((path) => /router\.(?:push|replace)\([^;]*(?:ROUTES\.centerReception\b(?!Session)|`\?|"\?)[^;]*\);/.test(code(path)) && !/scroll: /.test(code(path)));
  check("no page moves to its own address without keeping the scroll", jumping.length === 0, jumping.join(", "));
  for (const path of ["app/[locale]/(center)/classes/[id]/class-roster.tsx", "app/[locale]/(center)/teachers/[id]/block-list.tsx"]) check(`${path}: a row that leaves its list keeps the keyboard's place`, /useKeepPlace</.test(code(path)));

  console.log("\nBUG3 (note 11): Contact is the student's");
  const [own, parent] = ["+201012345678", "+201112345678"];
  check("the student's phone, whatever the parent's is", sameJson(studentContact({ phone: own, email: "a@b.c", parentPhone: parent }), { contact: "+20 101 234 5678", parentContact: null }));
  check("no phone: the student's email", sameJson(studentContact({ phone: null, email: "a@b.c", parentPhone: parent }), { contact: "a@b.c", parentContact: null }));
  check("neither: the parent's phone, in its own field", sameJson(studentContact({ phone: null, email: null, parentPhone: parent }), { contact: null, parentContact: "+20 111 234 5678" }) && sameJson(studentContact({ phone: null, email: null, parentPhone: null }), { contact: null, parentContact: null }));
  const row = code("app/[locale]/(center)/students/student-row.tsx");
  check("the list names it as the parent's", /student\.parentContact \? \(\s*t\.rich\("parentContact"/.test(row) && !/parentPhone/.test(row));
}

/** Note 12, Excel import: a line in the preview, and the row is still imported. */
export async function importStudyCases(prisma: PrismaClient, check: Check): Promise<void> {
  console.log("\nBUG3 (note 12): the Excel import says when a linked student's account differs");
  await withStudyWorld(prisma, "bug3-import", async (w, study) => {
    const a = await w.place("a");
    const sister = await w.place("sister", { organizationId: a.organizationId });
    await study.offer(a.id);
    const desk = await w.staff(a);
    const emails = { differs: `${w.run}-differs@kayedu.test`, same: `${w.run}-same@kayedu.test`, stranger: `${w.run}-stranger@kayedu.test` };
    const account = (email: string) => prisma.user.create({ data: { firstName: "Sara", lastName: "Adel", locale: "en", email, gradeId: study.g1, educationSystemId: study.american } });
    // Known at another branch of the same center: shown by name here (D-08). The stranger is not.
    for (const email of [emails.differs, emails.same]) await w.studentAt(sister, { userId: (await account(email)).id });
    await account(emails.stranger);
    const row = (values: Record<string, string>) => Object.fromEntries(STUDENT_COLUMNS.map((column) => [column.key, values[column.key] ?? ""]));
    const sara = { firstName: "Sara", lastName: "Adel", firstNameAr: "سارة", lastNameAr: "عادل" };
    const rows = [
      { row: 2, values: row({ ...sara, email: emails.differs, grade: `${w.run} G2`, educationSystem: `${w.run} IG` }) },
      { row: 3, values: row({ ...sara, email: emails.same, grade: `${w.run} G1`, educationSystem: `${w.run} American` }) },
      { row: 4, values: row({ ...sara, firstName: "New", grade: `${w.run} G2`, educationSystem: `${w.run} IG` }) },
      { row: 5, values: row({ ...sara, email: emails.stranger, grade: `${w.run} G2`, educationSystem: `${w.run} IG` }) },
    ];
    const lists = await importLists(prisma, a.id);
    const importTexts = { headers: Object.fromEntries(STUDENT_COLUMNS.map((column) => [column.key, { en: column.key, ar: column.key }])) } as never;
    const analysis = await analyseImport(prisma, { kind: "students", centerId: a.id, actorUserId: desk.id, locale: "en", rows, texts: importTexts, lists });
    const [linked, same, fresh, stranger] = [2, 3, 4, 5].map((number) => analysis.valid.find((item) => item.row === number));
    check("a linked row whose account says otherwise names both, grade and system", sameJson(linked?.differs, [{ file: `${w.run} G2`, account: `${w.run} G1` }, { file: `${w.run} IG`, account: `${w.run} American` }]), json(analysis));
    check("a linked row that agrees, and a new student, have no line", same !== undefined && fresh !== undefined && !same.differs && !fresh.differs);
    check("a person known only outside this center is linked without a word about their account (D-08)", stranger?.link === true && !stranger.differs);
    check("it warns and never blocks: every row is still valid", analysis.valid.length === 4 && analysis.errors.length === 0);
  });
  check("the preview shows the line", /differs/.test(code("components/center/people-import-dialog.tsx")));
}

// ── check:enrollment — note 12, staff ───────────────────────────────────────

export async function staffStudyCases(prisma: PrismaClient, check: Check): Promise<void> {
  console.log("\nBUG3 (note 12): grade and education system, for staff");
  const pair = (gradeId: string | null, educationSystemId: string | null): StudyPair => ({ gradeId, educationSystemId });
  check("a system that differs asks, like a grade that differs", sameJson(studyMismatch(pair("g1", "ig"), pair("g1", "american"), NONE), { grade: false, system: true }) && sameJson(studyMismatch(pair("g1", "ig"), pair("g1", "ig"), pair("g2", "ig")), { grade: true, system: false }));
  check("the account differs while the branch agrees: asked", sameJson(studyMismatch(pair("g1", "ig"), pair("g1", "ig"), pair("g1", "american")), { grade: false, system: true }));
  check("nothing on file, or nothing on the class, is no difference", studyMismatch(pair("g1", "ig"), NONE, NONE) === null && studyMismatch(NONE, pair("g1", "ig"), pair("g2", "american")) === null && studyMismatch(pair("g1", "ig"), pair("g1", "ig"), pair("g1", "ig")) === null);

  await withStudyWorld(prisma, "bug3-staff", async (w, study) => {
    const [a, b] = [await w.place("a"), await w.place("b")];
    await study.offer(a.id);
    const sara = await w.studentAt(a, { first: "Sara" });
    await prisma.studentProfile.update({ where: { id: sara.id }, data: { gradeId: study.g1, educationSystemId: study.american } });
    const ig = pair(study.g1, study.ig);
    const layers = await studentStudyCheck(prisma, a.id, sara.id, ig, "en");
    const named = layers
      ? await describeGradeWarning(prisma, { centerId: a.id, locale: "en", studentProfileId: sara.id, target: ig, targetKind: "class", layers, canChange: true, canMove: true })
      : null;
    check(
      "the question names the student, their system and the class's: \"Sara is in American. This class is IG.\"",
      named?.name === "Sara" && sameJson(named.system, { branch: `${w.run} American`, account: null, target: `${w.run} IG` }) && sameJson(named.differs, { grade: false, system: true }),
      json(named),
    );
    check("a system alone offers no change of grade and no move", named !== null && named.currentClasses === undefined && named.move === undefined);
    check("…and in Arabic, the Arabic names", (await studyQuestion(prisma, { centerId: a.id, locale: "ar", studentProfileId: sara.id, target: ig, targetKind: "session", place: { kind: "session", id: "none" }, reader: "branch", timeZone: TZ }))?.system?.target === `${w.run} IG ع`);
    check("the same system, or none on the class: no question", (await studentStudyCheck(prisma, a.id, sara.id, pair(study.g1, study.american))) === null && (await studentStudyCheck(prisma, a.id, sara.id, NONE)) === null);
    check("a student of another branch is nobody here (tenant isolation)", (await studentStudyCheck(prisma, b.id, sara.id, ig)) === null);

    const typed = { firstName: "Omar", lastName: "Nabil", firstNameAr: "عمر", lastNameAr: "نبيل" };
    const ask = (record: StudyPair, linkUserId: string | null) => newStudentStudyWarning(prisma, { centerId: a.id, locale: "en", name: typed, record, linkUserId, target: ig, targetKind: "class" });
    const fresh = await ask(pair(study.g1, study.american), null);
    check("a new student typed with another system is asked about before anything is written", fresh?.name === "Omar" && fresh.differs.system && fresh.canChange === false && fresh.studentProfileId === "");
    const linked = await w.person("linked");
    await prisma.user.update({ where: { id: linked.id }, data: { gradeId: study.g2 } });
    check("…and so is a person being linked whose own account differs; the class's own values ask nothing", (await ask(ig, linked.id))?.differs.grade === true && (await ask(ig, null)) === null);
  });

  // Every staff place, by its action: the question comes before the write, whoever calls it.
  const classes = "app/[locale]/(center)/classes/actions.ts";
  const sessions = "app/[locale]/(center)/sessions/actions.ts";
  const desk = "app/[locale]/(center)/reception/actions.ts";
  const step = code("lib/staff-add-step.ts");
  check("one step for every place: it asks unless an answer came with the form, for the grade and the system", /studentStudyCheck\(prisma, centerId, studentProfileId, target, locale\)/.test(step) && /if \(!decision\) return \{ proceed: false, error: "gradeMismatch"/.test(step));
  const names = (path: string) => [...code(path).matchAll(/export async function (\w+)\(/g)].map((match) => match[1]!);
  const writers = [classes, sessions, desk].flatMap((path) => names(path).map((name) => ({ path, name, body: actionBody(path, name) })));
  const adding = writers.filter(({ body }) => /\b(?:enrolStudent|enrolAndCheckIn|createAttendance|bookByStaff|bookSessionByStaff)\(/.test(body));
  const silent = adding.filter(({ body }) => !/runGradeStep\(|studyQuestion\(/.test(body));
  check("every action that enrols, checks in or books a student runs the question", adding.length >= 4 && silent.length === 0, json({ adding: adding.map((row) => row.name), silent: silent.map((row) => row.name) }));
  check("…before it writes", adding.every(({ body }) => { const asks = body.search(/runGradeStep\(|studyQuestion\(/); return asks > 0 && asks < body.search(/\$transaction\(|runInTransaction\(|moveThenAdd\(/); }), json(adding.map((row) => row.name)));
  const targets = writers.flatMap(({ name, body }) => [...body.matchAll(/target: ([^,\n]+),/g)].map((match) => `${name}: ${match[1]}`));
  check("…with the class's or the session's own grade and system, never a grade alone", targets.length >= 4 && targets.every((target) => /classGroup|session|target/.test(target) && !/gradeId/.test(target)), json(targets));
  check("the new student of a class or a session is asked about too", before(actionBody("app/[locale]/(center)/students/actions.ts", "createStudentAction"), "newStudentStudyWarning(", "writeNewStudent(") && before(actionBody(sessions, "addNewAttendeeAction"), "newStudentStudyWarning(", "createPerson("));
  for (const locale of ["en", "ar"] as const) {
    const words = texts[locale].Reception.gradeWarning;
    check(`the step's words name the student, theirs and the class's, and ask to go on (${locale})`, ["{name}", "{branch}", "{account}", "{target}"].every((part) => words.line.includes(part)) && Boolean(words.ask && words.continue && words.cancel));
  }
}

// ── check:student-portal — note 12, the student ─────────────────────────────

export async function studentStudyCases(prisma: PrismaClient, check: Check): Promise<void> {
  console.log("\nBUG3 (note 12): grade and education system, for the student");
  const target: StudyPair = { gradeId: "g1", educationSystemId: "ig" };
  const own = (gradeId: string | null, educationSystemId: string | null): StudyPair => ({ gradeId, educationSystemId });
  check("another system than the student's own is said, and which half", sameJson(studentStudyDifference(target, own("g1", "american"), null), { grade: false, system: true, mine: { gradeId: "g1", educationSystemId: "american" } }));
  check("what they say themselves wins over a center's old record", studentStudyDifference(target, own("g1", "ig"), own("g2", "american")) === null);
  check("a half they never said is read from that center's record", studentStudyDifference(target, own(null, "ig"), own("g2", "american"))?.grade === true && studentStudyDifference(target, NONE, null) === null);

  const offered = [{ id: "g1" }, { id: "g2" }];
  check("Discover opens on the student's own grade, shown as a chosen filter", sameJson(ownStudyFilter(undefined, "g1", offered), { id: "g1", selected: "g1", allValue: ALL_STUDY }));
  check("…which they can change, or clear: All stays All", ownStudyFilter("g2", "g1", offered).id === "g2" && sameJson(ownStudyFilter(ALL_STUDY, "g1", offered), { id: "", selected: ALL_STUDY, allValue: ALL_STUDY }));
  check("nothing on the account, or a grade no longer offered: every class", ownStudyFilter(undefined, null, offered).id === "" && ownStudyFilter(undefined, "gone", offered).id === "" && ownStudyFilter(undefined, null, offered).allValue === "");
  check("Reset filters clears them too", sameJson(clearedStudyParams(ownStudyFilter(undefined, "g1", offered), ownStudyFilter(undefined, null, [])), [["grade", "all"]]));

  await withStudyWorld(prisma, "bug3-student", async (w, study) => {
    const [a, b] = [await w.place("a"), await w.place("b")];
    await study.offer(a.id);
    const teacher = await w.staff(a, "TEACHER");
    const subject = await prisma.catalogSubject.create({ data: { nameEn: `${w.run} subject`, nameAr: `${w.run} مادة` } });
    const day = dayMarker("2030-03-06");
    const klass = await prisma.classGroup.create({
      data: scopedData(a.id, { startDate: day, endDate: new Date(day.getTime() + 60 * DAY), teacherId: teacher.id, subjectId: subject.id, gradeId: study.g1, educationSystemId: study.ig, price: 0, centerShareType: "FIXED", centerShareValue: 0, acceptsNewStudents: true }),
    });
    const base = { teacherId: teacher.id, date: day, startTime: "16:00", endTime: "17:00", priceSnapshot: 0 };
    const ofClass = await prisma.session.create({ data: scopedData(a.id, { ...base, classGroupId: klass.id }) });
    const oneTime = await prisma.session.create({ data: scopedData(a.id, { ...base, startTime: "18:00", endTime: "19:00", title: "One time", gradeId: study.g2, educationSystemId: study.american }) });
    const ids = (row: Awaited<ReturnType<typeof classStudyTarget>>) => row && [row.grade?.id, row.educationSystem?.id];
    check("a class is asked about by its own grade and system, a session by its class's, a one-time session by its own",
      sameJson(ids(await classStudyTarget(prisma, a.id, klass.id)), [study.g1, study.ig]) && sameJson(ids(await sessionStudyTarget(prisma, a.id, ofClass.id)), [study.g1, study.ig]) && sameJson(ids(await sessionStudyTarget(prisma, a.id, oneTime.id)), [study.g2, study.american]));
    check("a class or session named under another branch is nothing (tenant isolation)", (await classStudyTarget(prisma, b.id, klass.id)) === null && (await sessionStudyTarget(prisma, b.id, oneTime.id)) === null);
    await prisma.classGroup.update({ where: { id: klass.id }, data: { acceptsNewStudents: false } });
    check("…and so is a class closed to new students: the question tells nothing about it", (await classStudyTarget(prisma, a.id, klass.id)) === null);
    const sara = await w.person("sara");
    const record = await w.studentAt(a, { userId: sara.id });
    await prisma.studentProfile.update({ where: { id: record.id }, data: { gradeId: study.g2 } });
    check("the record read is the student's own", sameJson([...(await studyRecords(prisma, sara.id))], [[a.id, { gradeId: study.g2, educationSystemId: null }]]));
  });

  // By page.
  const pages: [string, string, "class" | "session"][] = [
    ["Discover, a class's card", "app/[locale]/(student)/student/discover/discover-card-grid.tsx", "class"],
    ["Discover, a revision's card", "app/[locale]/(student)/student/discover/discover-revision-grid.tsx", "session"],
    ["the class's page", "app/[locale]/(student)/student/discover/[centerId]/[classId]/page.tsx", "class"],
    ["Explore", "components/explore/enrol-action.tsx", "class"],
  ];
  for (const [where, path, kind] of pages) check(`${where} asks before the student joins`, new RegExp(`joinStudy\\([^)]*"${kind}"\\)`).test(code(path)));
  check("the class's page asks for its sessions with the same answer", (code("app/[locale]/(student)/student/discover/[centerId]/[classId]/page.tsx").match(/summary=\{\{ \.\.\.summary,[^}]*\bstudy, number \}\}/g) ?? []).length === 2);
  for (const path of ["reserve-button.tsx", "book-session-button.tsx"]) check(`…and ${path} opens again with the words when only the server knew`, /useStudyAsked\(state, /.test(code(`app/[locale]/(student)/student/discover/${path}`)));
  // By direct call: the action itself asks, before its transaction, and one field answers it.
  for (const [name, path, kind] of [
    ["reserveClassAction", "app/[locale]/(student)/student/discover/actions.ts", "class"],
    ["bookSessionAction", "app/[locale]/(student)/student/reservations/booking-actions.ts", "session"],
  ] as const) {
    const body = actionBody(path, name) || code(path).slice(code(path).indexOf("reserveOrEnroll") > 0 ? 0 : undefined);
    check(`${name}, called directly, answers studyMismatch until it is told "Continue anyway"`,
      new RegExp(`if \\(!studyOk \\|\\| !numberOk\\) \\{[\\s\\S]*const study = target && !studyOk \\? await joinStudy\\(centerId, target, "${kind}"\\) : \\[\\];[\\s\\S]*if \\(study\\.length > 0\\) return \\{ error: "studyMismatch", study, number \\};`).test(body) && before(body, "if (!studyOk || !numberOk)", "runInTransaction("));
    check(`…after the rate limit, so it cannot be used to read freely (${name})`, before(body, "checkRateLimits(", "if (!studyOk || !numberOk)"));
  }
  const list = code("components/student/join-summary-list.tsx");
  check("the confirmation shows the lines, says so with its answer, and Confirm reads \"Continue anyway\"", /name="studyOk" value="true"/.test(list) && /summary\.study\?\.length/.test(list));
  check("the words, both languages", /\{mine\}/.test(texts.en.StudentActions.join.study) && /\{target\}/.test(texts.en.StudentActions.join.study) && /\{mine\}/.test(texts.ar.StudentActions.join.study) && /\{target\}/.test(texts.ar.StudentActions.join.study));
}

// ── check:phone-match — note 13 ─────────────────────────────────────────────

export async function linkedStudyCases(prisma: PrismaClient, check: Check): Promise<void> {
  console.log("\nBUG3 (note 13): a linked account takes the center's grade and system");
  await withStudyWorld(prisma, "bug3-linked", async (w, study) => {
    const [a, b] = [await w.place("a"), await w.place("b")];
    const desk = await w.staff(a);
    const own = async (id: string) => {
      const { gradeId, educationSystemId } = await prisma.user.findUniqueOrThrow({ where: { id } });
      return [gradeId, educationSystemId];
    };
    const onFile = (id: string, gradeId: string | null, educationSystemId: string | null) => prisma.studentProfile.update({ where: { id }, data: { gradeId, educationSystemId } });

    // "That's me", two branches, one after the other.
    const phone = await w.freePhone();
    const sara = await w.person("sara", { intent: "STUDENT", phone });
    const [atA, atB] = [await w.studentAt(a, { first: "Sara", phone }), await w.studentAt(b, { first: "Sara", phone })];
    await onFile(atA.id, study.g1, null);
    await onFile(atB.id, study.g2, study.ig);
    const first = await w.thatsMe(sara, atA);
    const afterFirst = await own(sara.id);
    const second = await w.thatsMe(sara, atB);
    check("\"That's me\" copies the record's grade to an account that has none", first.ok && sameJson(afterFirst, [study.g1, null]), json([first, afterFirst]));
    check("…the first center answered wins; the second fills only what is still empty", second.ok && sameJson(await own(sara.id), [study.g1, study.ig]), json(await own(sara.id)));

    const chosen = await w.freePhone();
    const omar = await w.person("omar", { intent: "STUDENT", phone: chosen });
    await prisma.user.update({ where: { id: omar.id }, data: { gradeId: study.g2, educationSystemId: study.american } });
    const omarAtA = await w.studentAt(a, { first: "Omar", phone: chosen });
    await onFile(omarAtA.id, study.g1, study.ig);
    const answered = await w.thatsMe(omar, omarAtA);
    check("what the student chose is never overwritten", answered.ok && sameJson(await own(omar.id), [study.g2, study.american]));
    check("…and the center's own record keeps its own", sameJson(await prisma.studentProfile.findUniqueOrThrow({ where: { id: omarAtA.id }, select: { userId: true, gradeId: true, educationSystemId: true } }), { userId: omar.id, gradeId: study.g1, educationSystemId: study.ig }));

    const goneRecord = await w.studentAt(a, { userId: (await w.person("gone")).id });
    await onFile(goneRecord.id, study.goneGrade, study.ig);
    const filled = await prisma.$transaction((tx) => fillStudyFromRecords(tx, goneRecord.userId, [{ centerId: a.id, studentProfileId: goneRecord.id }]));
    check("a grade the platform no longer offers is not copied", sameJson(filled, ["educationSystemId"]) && sameJson(await own(goneRecord.userId), [null, study.ig]));
    const foreign = await prisma.$transaction((tx) => fillStudyFromRecords(tx, desk.id, [{ centerId: a.id, studentProfileId: atA.id }]));
    const wrongBranch = await prisma.$transaction((tx) => fillStudyFromRecords(tx, goneRecord.userId, [{ centerId: b.id, studentProfileId: goneRecord.id }]));
    check("another person's record, or a record named under another branch, gives nothing", foreign.length === 0 && wrongBranch.length === 0 && sameJson(await own(desk.id), [null, null]));

    // A sign-up linked by its email.
    const email = `${w.run}-mona@kayedu.test`;
    const byEmail = await prisma.user.create({ data: { firstName: "Mona", lastName: "Adel", locale: "en", email } });
    const monaAtA = await w.studentAt(a, { userId: byEmail.id, first: "Mona" });
    await onFile(monaAtA.id, study.g1, study.ig);
    const workspace = await w.place("w", { workspace: true });
    const monaAtW = await w.studentAt(workspace, { userId: byEmail.id, first: "Mona" });
    await onFile(monaAtW.id, study.g2, study.american);
    const login = { authId: crypto.randomUUID(), email, emailConfirmedAt: new Date(), phone: null, firstNameAr: null, lastNameAr: null, locale: "en" as const, signupIntent: "STUDENT" as const };
    const linkedByEmail = await prisma.$transaction((tx) => linkLoginToPerson(tx, login, byEmail.id));
    check("a sign-up linked by its email takes the branch's grade and system: onboarding has nothing to ask", linkedByEmail?.id === byEmail.id && sameJson([linkedByEmail.gradeId, linkedByEmail.educationSystemId], [study.g1, study.ig]), json(linkedByEmail && [linkedByEmail.gradeId, linkedByEmail.educationSystemId]));
    check("…a private teacher's workspace is not a center: its record gives nothing", sameJson(await branchRecordsOf(prisma, byEmail.id), [{ centerId: a.id, studentProfileId: monaAtA.id }]));

    // Staff link an account by hand.
    const byHand = async (tag: string, account: StudyPair) => {
      const login = await w.person(`${tag}-account`, { intent: "STUDENT" });
      const { email: loginEmail } = await prisma.user.update({ where: { id: login.id }, data: account });
      const record = await w.studentAt(a, { first: "Ali" });
      await onFile(record.id, study.g1, study.ig);
      const result = await linkAccountByHand(prisma, { centerId: a.id, actorUserId: desk.id, userId: record.userId, relation: "student", lookup: { kind: "email", value: loginEmail! } });
      return { ok: result.ok, has: await own(record.userId) };
    };
    const empty = await byHand("empty", NONE);
    const half = await byHand("half", { gradeId: study.g2, educationSystemId: null });
    check("staff link an account that says nothing: the branch's grade and system", empty.ok && sameJson(empty.has, [study.g1, study.ig]), json(empty));
    check("…an account that chose its grade keeps it, and takes the system only", half.ok && sameJson(half.has, [study.g2, study.ig]), json(half));

    const [left, moved] = [await w.person("left", { login: false }), await w.person("moved", { intent: "STUDENT" })];
    await prisma.user.update({ where: { id: left.id }, data: { gradeId: study.g1, educationSystemId: study.ig } });
    const account = await prisma.user.update({ where: { id: moved.id }, data: { gradeId: study.g2 } });
    await prisma.$transaction(async (tx) => moveLogin(tx, account, await tx.user.findUniqueOrThrow({ where: { id: left.id } })));
    check("a login that chose a grade keeps it over one left on the person it moves to", sameJson(await own(left.id), [study.g2, study.ig]));
  });
  const onboarding = code("app/[locale]/(student)/student/onboarding/page.tsx") + code("lib/auth/identity-link.ts") + code("lib/db/phone-questions.ts");
  check("the grade is copied on the transaction that answers", /await fillStudyFromRecords\(tx, userId,/.test(onboarding));
  for (const locale of ["en", "ar"] as const) check(`the Privacy page says it (${locale})`, /grade|الصف/.test(json(texts[locale].LegalPages.privacy)) && json(texts[locale].LegalPages.privacy).includes(locale === "en" ? "copied to your account" : "تُنسخ إلى حسابك"));
}

// ── check:parent — notes 14 and 15 ──────────────────────────────────────────

export async function twoParentCases(prisma: PrismaClient, check: Check): Promise<void> {
  console.log("\nBUG3 (note 14): at most 2 parents; a student who has more keeps them");
  check("the limit is 2, and one number says so", FAMILY_LIMITS.slotsPerStudent === 2 && FAMILY_LIMITS.parentsPerStudent === 2);
  await withFamilyWorld(prisma, "bug3-parents", async (w) => {
    const a = await w.place("a");
    const desk = await w.staff(a);
    const kid = await w.person("kid", { intent: "STUDENT" });
    const number = await w.freePhone();
    const record = await w.studentAt(a, { userId: kid.id, phone: number });
    const parent = async (tag: string) => {
      const phone = await w.freePhone();
      return { ...(await w.person(tag, { intent: "PARENT", phone })), phone };
    };
    const [mother, father, uncle, late] = [await parent("mother"), await parent("father"), await parent("uncle"), await parent("late")];
    await w.accept(mother, await w.codeFrom(a, record, desk));
    await w.accept(father, await w.codeFrom(a, record, desk));

    const everyWay = async (who: typeof late) => {
      const code = await issueBranchCode(prisma, { centerId: a.id, studentProfileId: record.id, actorUserId: desk.id });
      const invitation = await issueStudentInvitation(prisma, { studentUserId: kid.id, declaredParentFirstName: "D", declaredParentLastName: "P", declaredParentPhone: null });
      const byPhone = await w.saveParentPhone(a, record, who.phone, desk);
      return {
        code: code.ok ? "ok" : code.error,
        invitation: invitation.ok ? "ok" : invitation.error,
        phone: byPhone.linked.length > 0 ? "ok" : (byPhone.skipped[0]?.reason ?? "nothing"),
        sees: (await w.placesOf(who)).length,
      };
    };
    const refused = { code: "slotsFull", invitation: "slotsFull", phone: "capReached", sees: 0 };
    const third = await everyWay(late);
    check("a third parent is refused every way: a branch's code, the student's invitation, the parent phone", sameJson(third, refused), json(third));

    // From before the limit: a third who is already in.
    await w.saveParentPhone(a, record, null, desk);
    await w.letInBefore(a, record, uncle);
    const all = async () => Promise.all([mother, father, uncle].map(async (who) => (await w.placesOf(who)).length));
    const card = await familyAccessForStudent(prisma, a.id, record.id);
    check("a student who already has three keeps the three, and the branch sees them all", sameJson(await all(), [1, 1, 1]) && card?.links.length === 3 && card.slotsUsed === 3, json(card));
    check("…a fourth is refused", sameJson(await everyWay(late), refused));
    await w.saveParentPhone(a, record, null, desk);
    await w.remove(a, record, uncle, desk);
    check("…and with one gone, two remain and a new one is still refused", sameJson(await everyWay(late), refused) && sameJson(await all(), [1, 1, 0]));
    await w.saveParentPhone(a, record, null, desk);
    await w.remove(a, record, father, desk);
    const room = await w.accept(late, await w.codeFrom(a, record, desk));
    check("…until there is room", room.ok && (await w.placesOf(late)).length === 1);

    // Three parents, and the record moves to another person: nobody is dropped.
    const from = await w.person("from", { intent: "STUDENT", phone: await w.freePhone() });
    const crowded = await w.studentAt(a, { userId: from.id, phone: from.phone });
    const three = [await parent("one"), await parent("two"), await parent("three")];
    for (const who of three.slice(0, 2)) await w.accept(who, await w.codeFrom(a, crowded, desk));
    await w.letInBefore(a, crowded, three[2]!);
    const moved = await w.changePhone(a, crowded, await w.freePhone(), "wrongPerson", desk);
    check("a record with three that moves to another person keeps its three", moved.ok && sameJson(await Promise.all(three.map(async (who) => (await w.placesOf(who)).length)), [1, 1, 1]) && (await prisma.studentProfile.findUniqueOrThrow({ where: { id: crowded.id } })).userId !== from.id, json(moved));

    // The student's own waiting invitations.
    const lone = await w.person("lone", { intent: "STUDENT" });
    await w.studentAt(a, { userId: lone.id });
    await w.inviteFrom(lone);
    await w.inviteFrom(lone);
    const [waiting] = await prisma.familyInvitation.findMany({ where: { studentUserId: lone.id, status: "PENDING" } });
    const again = await regenerateStudentInvitation(prisma, { studentUserId: lone.id, invitationId: waiting!.id });
    check("two waiting invitations fill the two places; New code still replaces one of them", again.ok && (await prisma.familyInvitation.count({ where: { studentUserId: lone.id, status: "PENDING" } })) === 2);
    for (const row of await prisma.familyInvitation.findMany({ where: { studentUserId: lone.id, status: "PENDING" } })) await revokeStudentInvitation(prisma, { studentUserId: lone.id, invitationId: row.id });
  });
  const says3 = (["en", "ar"] as const).flatMap((locale) =>
    Object.entries({ Family: texts[locale].Family, PhoneRecords: texts[locale].PhoneRecords, Onboarding: texts[locale].Onboarding, LegalPages: texts[locale].LegalPages })
      .filter(([, group]) => /\b(?:3|three) parents|(?:3|٣|ثلاثة) (?:أولياء|من أولياء)/i.test(json(group)))
      .map(([group]) => `${locale}.${group}`),
  );
  check("no text still says three parents", says3.length === 0, says3.join(", "));
}

export function oneTimeWindowCases(check: Check): void {
  console.log("\nBUG3 (note 15): a new code is always shown, in the same window");
  const layout = code("app/[locale]/layout.tsx");
  const window = code("lib/ui/one-time-window.tsx");
  check("the window stands beside the page in the root layout, so nothing that is redrawn takes it away", /<OneTimeWindowHost \/>/.test(layout) && !/OneTimeWindowHost/.test([...sources("app"), ...sources("components")].filter((path) => path !== "app/[locale]/layout.tsx").map(code).join("\n")));
  check("it opens from the action's own answer, before the page is redrawn", /const answer = await action\(previous, formData\);[\s\S]*?set\(\{ \.\.\.next, id: \+\+lastId/.test(window));
  check("the code stays in memory: no storage, address or log", !/localStorage|sessionStorage|console\.|pushState|router/.test(window));

  // Every action whose answer carries a one-time code, and who calls it.
  const makers = sources("app").filter((path) => /"use server"/.test(read(path))).flatMap((path) => {
    const source = code(path);
    return [...source.matchAll(/export async function (\w+)\(/g)].map((match) => match[1]!).filter((name) => /return \{ status: "(?:issued|created)", code: result\.code/.test(actionBody(path, name)));
  });
  // BUG8: a share code is not made any more (D-BUG8-1).
  check("the places that make a one-time code: the student's invitation and its New code, a branch's, a workspace's, a teacher's assistant codes", sameJson([...makers].sort(), ["createAssistantInviteAction", "generateParentCodeAction", "generateWorkspaceParentCodeAction", "inviteParentAction", "regenerateInvitationAction"].sort()), json(makers));
  const callers = [...sources("app"), ...sources("components")].filter((path) => path.endsWith(".tsx"));
  for (const name of makers) {
    const users = callers.filter((path) => new RegExp(`\\b${name}\\b`).test(code(path)));
    check(`${name}: whoever calls it opens that window`, users.length > 0 && users.every((path) => /useOneTimeAction\(|useStudentCodeAction\(|<GenerateParentCode|<ParentAccess|action=\{|codeAction=\{/.test(code(path))), users.join(", "));
  }
  const direct = callers.filter((path) => new RegExp(`use(?:Guarded)?ActionState\\(\\s*(?:async[\\s\\S]{0,120})?(?:${makers.join("|")})\\b`).test(code(path)));
  check("none is read by a button that may be gone when the answer comes", direct.length === 0, direct.join(", "));
  const content = code("components/family/parent-code-content.tsx");
  check("a parent code shows the same every time: the code, Copy, WhatsApp and Print", /<FamilyCodeReveal|<OneTimeCode|code=\{code\}/.test(content) && /wa\.me|whatsApp/i.test(content) && /ParentCodeSlip|print/i.test(content));
}

// ── check:class-creation — note 16 ──────────────────────────────────────────

export async function defaultSubjectCases(prisma: PrismaClient, check: Check): Promise<void> {
  console.log("\nBUG3 (note 16): a teacher's default subject");
  check("the branch's own first, else the one in the teacher's account, else none", teacherDefaultSubject({ defaultSubjectId: "here", user: { defaultSubjectId: "own" } }) === "here" && teacherDefaultSubject({ defaultSubjectId: null, user: { defaultSubjectId: "own" } }) === "own" && teacherDefaultSubject({ defaultSubjectId: null, user: { defaultSubjectId: null } }) === null);
  await withFamilyWorld(prisma, "bug3-subject", async (w) => {
    const [a, b] = [await w.place("a"), await w.place("b")];
    const desk = await w.staff(a, "OWNER");
    const subject = async (name: string) => (await prisma.catalogSubject.create({ data: { nameEn: `${w.run} ${name}`, nameAr: `${w.run} ${name} ع` } })).id;
    const [maths, physics] = [await subject("Maths"), await subject("Physics")];
    const add = (centerId: string, tag: string, defaultSubjectId: string | null, linkUserId: string | null = null, email: string | null = null) =>
      createTeacherMembership(prisma, centerId, { firstName: "Tea", lastName: tag, firstNameAr: "مدرس", lastNameAr: "تجربة", email, phone: null, altPhone: null, locale: "en" }, { actorUserId: desk.id, linkUserId, via: "teacher.add", refusePrivileged: false, defaultSubjectId });
    const at = async (centerId: string, userId: string) => {
      const row = await prisma.membership.findFirstOrThrow({ where: { centerId, userId, role: "TEACHER" }, select: { defaultSubjectId: true, user: { select: { defaultSubjectId: true } } } });
      return { here: row.defaultSubjectId, account: row.user.defaultSubjectId, used: teacherDefaultSubject(row) };
    };

    const fresh = await add(a.id, "fresh", maths);
    check("Add teacher keeps it on this branch's record, and writes nothing on the person's own account", fresh.ok && sameJson(await at(a.id, fresh.userId), { here: maths, account: null, used: maths }));
    const plain = await add(a.id, "plain", null);
    check("…and it can be left empty", plain.ok && sameJson(await at(a.id, plain.userId), { here: null, account: null, used: null }));

    const email = `${w.run}-known@kayedu.test`;
    const known = await prisma.user.create({ data: { firstName: "Known", lastName: "Teacher", locale: "en", email, authId: crypto.randomUUID(), defaultSubjectId: physics } });
    const linkedAtA = await add(a.id, "known", maths, known.id, email);
    const linkedAtB = await add(b.id, "known", null, known.id, email);
    check("a teacher with an account keeps their own choice; this branch's is this branch's alone", linkedAtA.ok && linkedAtB.ok && sameJson(await at(a.id, known.id), { here: maths, account: physics, used: maths }) && sameJson(await at(b.id, known.id), { here: null, account: physics, used: physics }));

    const start = dayMarker("2030-03-04");
    const withClass = await createClassWithNewTeacher(
      prisma,
      a.id,
      {
        teacher: { firstName: "In", lastName: "Class", firstNameAr: "في", lastNameAr: "الفصل", email: null, phone: null, altPhone: null, locale: "en" },
        linkUserId: null,
        defaultSubjectId: maths,
        class: { subjectId: physics, gradeId: null, educationSystemId: null, roomId: null, extraRoomIds: [], price: 0, centerShareType: "FIXED", centerShareValue: 0, startDate: start, endDate: new Date(start.getTime() + 13 * DAY) } as never,
        slots: [{ dayOfWeek: 2, startTime: "16:00", endTime: "17:00" }],
      },
      { can: () => true, actorUserId: desk.id, now: zonedDateTimeToUtc("2030-03-01", 9 * 60, TZ) } as never,
    );
    check("a teacher added from the class form has it too, and it never limits the class's own subject", withClass.ok && sameJson(await at(a.id, withClass.teacherUserId), { here: maths, account: null, used: maths }) && (await prisma.classGroup.findUniqueOrThrow({ where: { id: withClass.classGroupId } })).subjectId === physics, json(withClass));

    if (fresh.ok) {
      await prisma.catalogSubject.delete({ where: { id: maths } });
      check("a subject taken off the catalog leaves the teacher, with no default", sameJson(await at(a.id, fresh.userId), { here: null, account: null, used: null }));
    }
  });
  const teachers = "app/[locale]/(center)/teachers/actions.ts";
  for (const [name, path] of [["createTeacherAction", teachers], ["updateTeacherAction", teachers], ["createClassWithNewTeacherAction", "app/[locale]/(center)/classes/actions.ts"]] as const) {
    check(`${name} takes only a subject this branch offers`, /await resolveSubject\(/.test(actionBody(path, name)));
  }
  for (const path of ["app/[locale]/(center)/teachers/teacher-form.tsx", "app/[locale]/(center)/teachers/[id]/teacher-profile-form.tsx", "components/center/new-teacher-fields.tsx"]) {
    check(`${path} has the field`, /<DefaultSubjectField\b|<NewTeacherFields\b[\s\S]*subjects=/.test(code(path)));
  }
  const readers = ["app/[locale]/(center)/classes/page.tsx", "app/[locale]/(center)/classes/[id]/page.tsx", "app/[locale]/(center)/sessions/page.tsx"];
  check("every page that fills a new class or session asks the one rule", readers.every((path) => /teacherDefaultSubject\(/.test(code(path)) && !/user\.defaultSubjectId/.test(code(path))) && /defaultSubjectId: teacherDefaultSubject\(teacher\)/.test(code("app/[locale]/(center)/teachers/[id]/page.tsx")));
}

// ── check:workbooks — note 5 ────────────────────────────────────────────────

export async function sessionBuyerCases(prisma: PrismaClient, check: Check): Promise<void> {
  console.log("\nBUG3 (note 5): selling a workbook — the session's students, then anybody's code");
  const buyer = (id: string, primary: string, secondary: string, attended: boolean, altLabel: string | null = null): SessionBuyer => ({ id, primary, secondary, attended, altLabel });
  const session = [buyer("1", "Bassel", "1002", true, "باسل"), buyer("2", "Yara", "1001", true), buyer("3", "Adel", "1003", false), buyer("4", "Zaki", "2001", false)];
  const groups = (query: string, found: { id: string; primary: string; secondary?: string }[] = []) => {
    const got = buyerGroups(query, session, found);
    return [got.attended, got.others, got.branch].map((rows) => rows.map((row) => row.primary).join());
  };
  check("nothing typed: everyone, those who attended first", sameJson(groups(""), ["Bassel,Yara", "Adel,Zaki", ""]));
  check("typing filters: a name in either language, or a code", sameJson(groups("ya"), ["Yara", "", ""]) && sameJson(groups("باس"), ["Bassel", "", ""]) && sameJson(groups("100"), ["Bassel,Yara", "Adel", ""]) && sameJson(groups("zed"), ["", "", ""]));
  const outsider = { id: "9", primary: "Nour", secondary: "1009" };
  check("a student of the branch who is not in the session is found by code, in a group of their own", sameJson(groups("1009", [outsider]), ["", "", "Nour"]));
  check("someone of the session found by phone alone is shown once, in their own group", sameJson(groups("0101234", [{ id: "3", primary: "Adel", secondary: "1003" }]), ["", "Adel", ""]));
  const pick = (query: string, found: { id: string; primary: string; secondary?: string }[] = []) => typedBuyer(query, buyerGroups(query, session, found))?.primary ?? null;
  check("Enter picks the code typed in full, wherever they are; else the first shown; nothing typed picks nobody", pick("1001") === "Yara" && pick("1009", [outsider]) === "Nour" && pick("100") === "Bassel" && pick("") === null && pick("zed") === null);
  check("…a code that also starts others' codes still picks its own student", typedBuyer("100", buyerGroups("100", session, [{ id: "8", primary: "Short", secondary: "100" }]))?.primary === "Short");

  await withFamilyWorld(prisma, "bug3-buyers", async (w) => {
    const [a, b] = [await w.place("a"), await w.place("b")];
    const [desk, teacher] = [await w.staff(a), await w.staff(a, "TEACHER")];
    const now = new Date();
    const today = todayInTimezone(TZ, now);
    const subject = await prisma.catalogSubject.create({ data: { nameEn: `${w.run} subject`, nameAr: `${w.run} مادة` } });
    const makeClass = () =>
      prisma.classGroup.create({ data: scopedData(a.id, { startDate: new Date(today.getTime() - 30 * DAY), endDate: new Date(today.getTime() + 30 * DAY), teacherId: teacher.id, subjectId: subject.id, price: 0, centerShareType: "FIXED", centerShareValue: 0 }) });
    const [klass, other] = [await makeClass(), await makeClass()];
    const makeSession = (classGroupId: string | null, date: Date, startTime: string, more: object = {}) =>
      prisma.session.create({ data: scopedData(a.id, { classGroupId, teacherId: teacher.id, date, startTime, endTime: "23:59", timezone: TZ, priceSnapshot: 0, ...(classGroupId ? {} : { title: "One time" }), ...more }) });
    const live = await makeSession(klass.id, today, "10:00");

    const student = async (first: string, options: { ar?: string; enrolled?: "ACTIVE" | "REMOVED"; since?: Date; status?: "PRESENT" | "LATE" | "ABSENT"; booked?: "CONFIRMED" | "PENDING"; active?: boolean } = {}) => {
      const record = await w.studentAt(a, { first, phone: await w.freePhone() });
      await prisma.studentProfile.update({ where: { id: record.id }, data: { active: options.active ?? true, ...(options.ar ? { firstNameAr: options.ar, lastNameAr: "تجربة" } : {}) } });
      if (options.enrolled) await prisma.enrollment.create({ data: scopedData(a.id, { classGroupId: klass.id, studentProfileId: record.id, status: options.enrolled, activeSince: options.since ?? new Date(now.getTime() - 20 * DAY) }) });
      if (options.status) await prisma.sessionAttendee.create({ data: scopedData(a.id, { sessionId: live.id, studentProfileId: record.id, attendanceStatus: options.status, recordedBy: desk.id }) });
      if (options.booked) await prisma.sessionBooking.create({ data: scopedData(a.id, { sessionId: live.id, studentId: record.userId, status: options.booked }) });
      return record;
    };
    await student("Zeina", { enrolled: "ACTIVE", status: "PRESENT" });
    await student("Late", { enrolled: "ACTIVE", status: "LATE", ar: "أحمد" });
    await student("Guest", { status: "PRESENT" });
    await student("Absent", { enrolled: "ACTIVE", status: "ABSENT" });
    await student("Enrolled", { enrolled: "ACTIVE", ar: "ياسر" });
    await student("Booked", { booked: "CONFIRMED" });
    for (const [first, options] of [["Left", { enrolled: "REMOVED" }], ["Asked", { booked: "PENDING" }], ["Archived", { enrolled: "ACTIVE", active: false }], ["Tomorrow", { enrolled: "ACTIVE", since: new Date(now.getTime() + 2 * DAY) }], ["Nobody", {}]] as const) await student(first, options);

    const list = await sessionBuyers(prisma, a.id, live.id, { locale: "en" });
    check("who attended (Present or Late) first, then the others, each by name",
      sameJson(list?.map((row) => `${row.primary}${row.attended ? "+" : ""}`), ["Guest a+", "Late a+", "Zeina a+", "Absent a", "Booked a", "Enrolled a"]), json(list?.map((row) => row.primary)));
    const arabic = await sessionBuyers(prisma, a.id, live.id, { locale: "ar" });
    check("in Arabic, by the Arabic name, and the English one still finds them", arabic?.find((row) => row.altLabel?.startsWith("Late"))?.primary === "أحمد تجربة" && buyerGroups("late", arabic ?? [], []).attended.length === 1);
    check("names and codes only: no phone, email or account", list !== null && list.every((row) => sameJson(Object.keys(row).sort(), ["altLabel", "attended", "id", "primary", "secondary"])) && !/\+20|@/.test(json(list)));
    check("a session of another branch is nothing (tenant isolation)", (await sessionBuyers(prisma, b.id, live.id, { locale: "en" })) === null);
    check("an assistant reads only the sessions within their days", (await sessionBuyers(prisma, a.id, live.id, { locale: "en", from: new Date(today.getTime() + DAY) })) === null && (await sessionBuyers(prisma, a.id, live.id, { locale: "en", from: today })) !== null);

    // The sessions a workbook's own page offers.
    const makeBook = async (kind: "WORKBOOK" | "CODE" = "WORKBOOK") => {
      const made = await prisma.$transaction((tx) => createWorkbook(tx, { centerId: a.id, teacherId: teacher.id, actorUserId: desk.id, title: `${w.run} ${kind}`, price: 5_000, centerShareType: "FIXED", centerShareValue: 0, classGroupId: kind === "CODE" ? null : klass.id, initialCopies: 5, kind, now }));
      if (!made.ok) throw new Error(`fixture: ${made.error}`);
      return prisma.workbook.findUniqueOrThrow({ where: { id: made.workbookId } });
    };
    const book = await makeBook();
    const offered = async (row = book) => (await sessionsSellingToday(prisma, a.id, row, TZ, now)).map((item) => item.id).sort();
    const [cancelled, closed] = [await makeSession(klass.id, today, "11:00", { status: "CANCELLED" }), await makeSession(klass.id, today, "12:00", { closedAt: now, closeMode: "MANUAL" })];
    const [tomorrow, ofOther, oneTime] = [await makeSession(klass.id, new Date(today.getTime() + DAY), "10:00"), await makeSession(other.id, today, "13:00"), await makeSession(null, today, "14:00")];
    const plain = await offered();
    await prisma.sessionWorkbook.create({ data: scopedData(a.id, { sessionId: oneTime.id, workbookId: book.id, createdBy: desk.id }) });
    check("the workbook's page offers today's open sessions of its class", sameJson(plain, [live.id]), json({ plain, not: [cancelled.id, closed.id, tomorrow.id, ofOther.id] }));
    check("…and one it was attached to", sameJson(await offered(), [live.id, oneTime.id].sort()));
    check("…only the chosen ones when it is sold at chosen sessions", sameJson(await offered({ ...book, sessionsOnly: true }), [oneTime.id]));
    check("a code card is sold at no session, and another branch gets none", (await offered(await makeBook("CODE"))).length === 0 && (await sessionsSellingToday(prisma, b.id, book, TZ, now)).length === 0);

    // What the page offers, the one sale accepts — and refuses the rest.
    await ensureDefaultPaymentMethods(prisma, a.id);
    const [method] = await listActivePaymentMethods(prisma, a.id);
    const sell = async (sessionId: string) => {
      try {
        const done = await prisma.$transaction((tx) =>
          sellSessionWorkbooksOrThrow(tx, { centerId: a.id, sessionId, purchases: [{ workbookId: book.id, quantity: 1, expectedUnitPrice: 5_000 }], paymentMethodId: method!.id, buyer: { kind: "student", studentProfileId: list![0]!.id }, sessionAttendeeId: null, actorUserId: desk.id, now }));
        return done.sales.length === 1 ? "sold" : "none";
      } catch (error) {
        if (error instanceof SessionWorkbookRefusal) return error.error;
        throw error;
      }
    };
    const answers = [await sell(live.id), await sell(oneTime.id), await sell(tomorrow.id), await sell(ofOther.id)];
    check("every session offered can be sold at; the others are refused by the sale itself", sameJson(answers, ["sold", "sold", "sessionNotToday", "notOffered"]), json(answers));
    void dateKey;
  });

  const branch = actionBody("app/[locale]/(center)/workbooks/actions.ts", "sessionWorkbookBuyersAction");
  check("the branch's list needs workbook.sell, and a session of this branch inside its window", before(branch, 'actionScope("workbook.sell")', "sessionBuyers(") && before(branch, "scoped(scope).sessions.findById(", "sessionBuyers(prisma, scope.center.id"));
  check("the owner's needs their own workspace", before(actionBody("app/[locale]/(teacher)/teacher/workspaces/workbook-actions.ts", "workspaceSessionWorkbookBuyersAction"), "resolveWorkspaceAccess(prisma, user.id", "sessionBuyers(prisma, access.centerId"));
  const assistant = actionBody("app/[locale]/(assistant)/assistant/[teacherId]/workspaces/workbook-actions.ts", "assistantWorkspaceSessionBuyersAction");
  check("the assistant's needs payments.workspace, and stops at their floor", before(assistant, 'scopeCan(scope, "payments.workspace"', "sessionBuyers(") && /from: workspace\.floor/.test(assistant));
  const dialog = code("components/workbooks/workbook-dialogs.tsx");
  check("the dialog still searches the whole branch beside the list, and sells at the session chosen", /searchBuyers\(typed\)/.test(dialog) && /sessionBuyers\(sessionId\)/.test(dialog) && /name="sessionId" value=\{sessionId\}/.test(dialog));
}

// ── check:people — a new student and a place, together (D-BUG3-13) ─────────

type SessionActions = typeof import("../../app/[locale]/(center)/sessions/actions.ts");
type StudentActions = typeof import("../../app/[locale]/(center)/students/actions.ts");
type DeskActions = typeof import("../../app/[locale]/(center)/reception/actions.ts");
type Answer = { status?: string; error?: string; added?: string; studentProfileId?: string; registeredOnly?: { studentProfileId: string } };

/**
 * Every place that adds a new student together with something else, through the
 * page's own action: the place is refused, tried again, given, and sent once
 * more; then a fresh form sent twice at the same moment.
 */
export async function addedTogetherCases(prisma: PrismaClient, check: Check): Promise<void> {
  console.log("\nD-BUG3-13: a refused place never hides the student, and a form sent twice adds one");
  const sessions = await realActions<SessionActions>("app/[locale]/(center)/sessions/actions.ts");
  const students = await realActions<StudentActions>("app/[locale]/(center)/students/actions.ts");
  const desk = await realActions<DeskActions>("app/[locale]/(center)/reception/actions.ts");

  await withFamilyWorld(prisma, "bug3-together", async (w) => {
    const [a, b] = [await w.place("a"), await w.place("b")];
    const owner = await w.staff(a, "OWNER");
    await prisma.membership.create({ data: scopedData(b.id, { userId: owner.id, role: "OWNER", joinedAt: new Date(), firstName: "Staff", lastName: "b" }) });
    const teacher = await w.staff(a, "TEACHER");
    const subject = await prisma.catalogSubject.create({ data: { nameEn: `${w.run} subject`, nameAr: `${w.run} مادة` } });
    signIn(owner.id, a.id);

    // One seat, taken: every place in the class is refused until the room grows.
    const today = todayInTimezone(TZ);
    const later = new Date(today.getTime() + 3 * DAY);
    const seat = async (tag: string) => {
      const room = await prisma.room.create({ data: scopedData(a.id, { name: `${w.run} ${tag}`, capacity: 1 }) });
      const klass = await prisma.classGroup.create({
        data: scopedData(a.id, { startDate: new Date(today.getTime() - 30 * DAY), endDate: new Date(today.getTime() + 60 * DAY), teacherId: teacher.id, subjectId: subject.id, roomId: room.id, price: 0, centerShareType: "FIXED", centerShareValue: 0 }),
      });
      const session = (date: Date) =>
        prisma.session.create({ data: scopedData(a.id, { classGroupId: klass.id, teacherId: teacher.id, roomId: room.id, date, startTime: "00:00", endTime: "23:59", priceSnapshot: 0 }) });
      const other = await w.studentAt(a);
      await prisma.enrollment.create({ data: scopedData(a.id, { classGroupId: klass.id, studentProfileId: other.id, status: "ACTIVE" }) });
      return { classId: klass.id, today: (await session(today)).id, future: (await session(later)).id, open: () => prisma.room.update({ where: { id: room.id }, data: { capacity: 20 } }) };
    };

    /** A name is letters only: this run's own, per form. */
    const letters = w.run.replace(/[^a-z0-9]/g, "").replace(/[0-9]/g, (digit) => "ghijklmnop"[Number(digit)]!);
    const nameOf = (tag: string) => `${letters}${tag}`;
    const names = { firstNameAr: "طالب", lastNameAr: "جديد", locale: "en" };
    /** Everything there is of the students of one form, found by the last name it typed. */
    const written = async (lastName: string, classId: string) => {
      const rows = await prisma.studentProfile.findMany({ where: { centerId: a.id, lastName }, select: { id: true, userId: true } });
      const ids = rows.map((row) => row.id);
      const [people, audits, attended, enrolled, enrolAudits, booked] = await Promise.all([
        prisma.user.count({ where: { lastName } }),
        prisma.auditLog.findMany({ where: { centerId: a.id, action: "student.create", entityId: { in: ids } } }),
        prisma.sessionAttendee.count({ where: { studentProfileId: { in: ids } } }),
        prisma.enrollment.count({ where: { studentProfileId: { in: ids }, classGroupId: classId, status: "ACTIVE" } }),
        prisma.auditLog.count({ where: { centerId: a.id, action: "enrollment.create", after: { path: ["studentProfileId"], equals: ids[0] ?? "none" } } }),
        prisma.sessionBooking.count({ where: { studentId: { in: rows.map((row) => row.userId) }, status: "CONFIRMED" } }),
      ]);
      return { ids, people, audits, attended, enrolled, enrolAudits, booked };
    };
    const onlyOne = (found: Awaited<ReturnType<typeof written>>) =>
      found.ids.length === 1 && found.people === 1 && found.audits.length === 1 && found.audits[0]!.actorUserId === owner.id;

    type Seat = Awaited<ReturnType<typeof seat>>;
    const toSession = (sessionId: (s: Seat) => string, joinAs: "session" | "enrol") => (s: Seat, lastName: string, mutationId: string) =>
      sessions.addNewAttendeeAction({}, form({ ...names, firstName: "New", lastName, sessionId: sessionId(s), joinAs, mutationId })) as Promise<Answer>;
    const places: { where: string; reason: string; done: string | undefined; placed: Partial<Awaited<ReturnType<typeof written>>>; send: (s: Seat, lastName: string, mutationId: string) => Promise<Answer> }[] = [
      { where: "today's session, enrolled in its class", reason: "classFull", done: "enrolledCheckedIn", placed: { attended: 1, enrolled: 1, enrolAudits: 1, booked: 0 }, send: toSession((s) => s.today, "enrol") },
      { where: "a later session, booked", reason: "sessionFull", done: "booked", placed: { attended: 0, enrolled: 0, enrolAudits: 0, booked: 1 }, send: toSession((s) => s.future, "session") },
      { where: "a later session, enrolled in its class", reason: "classFull", done: "enrolled", placed: { attended: 0, enrolled: 1, enrolAudits: 1, booked: 0 }, send: toSession((s) => s.future, "enrol") },
      {
        where: "a class", reason: "classFull", done: undefined, placed: { attended: 0, enrolled: 1, enrolAudits: 1, booked: 0 },
        send: (s, lastName, mutationId) => students.createStudentAction({}, form({ ...names, firstName: "New", lastName, classGroupId: s.classId, mutationId })) as Promise<Answer>,
      },
      {
        // The desk: its form registers, then its check-in panel asks for the place.
        where: "the desk", reason: "classFull", done: "enrolledCheckedIn", placed: { attended: 1, enrolled: 1, enrolAudits: 1, booked: 0 },
        send: async (s, lastName, mutationId) => {
          const added = (await students.createStudentAction({}, form({ ...names, firstName: "New", lastName, mutationId }))) as Answer;
          if (added.status !== "created" || !added.studentProfileId) return added;
          const placed = (await desk.checkInAction({}, form({ justRegistered: "on", locale: "en", sessionId: s.today, studentProfileId: added.studentProfileId, joinAs: "enrol", mutationId }))) as Answer;
          return placed.error ? placed : { status: "created", added: "enrolledCheckedIn" };
        },
      },
    ];
    for (const [index, { where, reason, done, placed, send }] of places.entries()) {
      const s = await seat(`room-${index}`);
      const lastName = nameOf(`first${"abcde"[index]}`);
      const number = randomUUID();
      const first = await send(s, lastName, number);
      const after = await written(lastName, s.classId);
      check(`${where}: refused, and the answer says the student was added and why`, first.error === reason && first.registeredOnly?.studentProfileId === after.ids[0] && after.ids.length === 1, json(first));
      check(`${where}: …registered once, with one audit row by the staff member, and in no place`, onlyOne(after) && after.attended + after.enrolled + after.booked + after.enrolAudits === 0, json(after));
      const again = await send(s, lastName, number);
      check(`${where}: the same form again, still refused: the same student, no second one`, again.error === reason && again.registeredOnly?.studentProfileId === after.ids[0] && onlyOne(await written(lastName, s.classId)), json(again));
      await s.open();
      const given = await send(s, lastName, number);
      const now = await written(lastName, s.classId);
      const isPlaced = (found: typeof now) => onlyOne(found) && Object.entries(placed).every(([key, value]) => found[key as keyof typeof found] === value);
      check(`${where}: …and with a free place, that same student gets it`, given.status === "created" && given.added === done && now.ids[0] === after.ids[0] && isPlaced(now), json({ given, now }));
      const late = await send(s, lastName, number);
      check(`${where}: sent once more after it worked (a lost answer): done, and nothing twice`, late.status === "created" && !late.error && isPlaced(await written(lastName, s.classId)), json(late));

      const twice = nameOf(`twice${"abcde"[index]}`);
      const both = randomUUID();
      const answers = await Promise.all([send(s, twice, both), send(s, twice, both)]);
      const pair = await written(twice, s.classId);
      check(`${where}: the same form sent twice at the same moment: one student, one audit row, one place`, answers.every((answer) => answer.status === "created") && isPlaced(pair), json({ answers, pair }));
    }

    // A drop-in has no seat to run out of: a blocked person is what a session refuses today.
    const s = await seat("room-drop-in");
    const known = await prisma.user.create({ data: { firstName: "Known", lastName: `${w.run}-known`, locale: "en", email: `${w.run}-known@kayedu.test` } });
    await prisma.studentBlock.create({ data: scopedData(a.id, { scope: "TEACHER", refId: teacher.id, blockedUserId: known.id }) });
    const dropIn = (fields: Record<string, string>) => sessions.addNewAttendeeAction({}, form({ ...names, firstName: "Known", lastName: "Person", sessionId: s.today, ...fields })) as Promise<Answer>;
    const known1 = { email: known.email!, linkUserId: known.id, mutationId: randomUUID() };
    const rowsOf = async () => {
      const rows = await prisma.studentProfile.findMany({ where: { centerId: a.id, userId: known.id }, select: { id: true } });
      return { rows: rows.length, audits: await prisma.auditLog.findMany({ where: { centerId: a.id, action: "student.create", entityId: { in: rows.map((row) => row.id) } } }), in: await prisma.sessionAttendee.count({ where: { studentProfileId: { in: rows.map((row) => row.id) } } }) };
    };
    const refused = await dropIn(known1);
    const blocked = await rowsOf();
    check("today's session, this session only: a blocked person is added to the branch, not to the session, and it says so", refused.error === "studentBlocked" && Boolean(refused.registeredOnly) && blocked.rows === 1 && blocked.in === 0 && blocked.audits.length === 1, json({ refused, blocked }));
    check("…its audit row says who, that they were linked, and from which session: ids only", sameJson(Object.keys(blocked.audits[0]?.after ?? {}).sort(), ["linked", "sessionId", "studentCode", "userId"]) && (blocked.audits[0]!.after as { linked: boolean }).linked === true);
    await prisma.studentBlock.deleteMany({ where: { centerId: a.id, blockedUserId: known.id } });
    const unblocked = await dropIn(known1);
    const later2 = await dropIn(known1);
    const done = await rowsOf();
    check("…unblocked, the same form gives them the place, once", unblocked.added === "checkedIn" && later2.added === "checkedIn" && done.rows === 1 && done.in === 1 && done.audits.length === 1, json({ unblocked, later2, done }));
    const other = await dropIn({ ...known1, mutationId: randomUUID() });
    check("another form for a student already in the session: refused, and never told they were added", other.error === "alreadyOnRoster" && !other.registeredOnly && (await rowsOf()).audits.length === 1, json(other));
    const freshDrop = { firstName: "Drop", lastName: nameOf("drop"), mutationId: randomUUID() };
    const drops = await Promise.all([dropIn(freshDrop), dropIn(freshDrop)]);
    const dropped = await written(freshDrop.lastName, s.classId);
    check("today's session, this session only: sent twice at the same moment, one student and one check-in", drops.every((answer) => answer.added === "checkedIn") && onlyOne(dropped) && dropped.attended === 1, json({ drops, dropped }));

    // The desk never says "not in this session" of someone who is: checked in, then a payment refused.
    const inIt = await desk.checkInAction({}, form({ justRegistered: "on", locale: "en", sessionId: s.today, studentProfileId: dropped.ids[0], joinAs: "session", paymentMethodId: randomUUID(), mutationId: randomUUID() }));
    check("the desk: a payment refused for a student who is in the session is only that", Boolean(inIt.error) && !inIt.registeredOnly, json(inIt));

    // The form's number: needed, and this branch's alone.
    const bare = nameOf("bare");
    const noNumber = [
      await sessions.addNewAttendeeAction({}, form({ ...names, firstName: "New", lastName: bare, sessionId: s.today, joinAs: "session" })),
      await students.createStudentAction({}, form({ ...names, firstName: "New", lastName: bare })),
    ];
    check("a form without its number is refused and writes nothing", noNumber.every((answer) => answer.error === "formOutdated") && (await prisma.user.count({ where: { lastName: bare } })) === 0, json(noNumber));
    const number = randomUUID();
    const lastName = nameOf("branch");
    const register = () => students.createStudentAction({}, form({ ...names, firstName: "New", lastName, mutationId: number })) as Promise<Answer>;
    const here = await register();
    signIn(owner.id, b.id);
    const there = await register();
    signIn(owner.id, a.id);
    const both = await prisma.studentProfile.findMany({ where: { lastName }, select: { id: true, centerId: true } });
    check("the same number at another branch is another student: neither branch answers for the other's", here.studentProfileId !== there.studentProfileId && sameJson(both.map((row) => row.centerId).sort(), [a.id, b.id].sort()), json({ here, there }));

    // Neither without the other, whatever fails.
    const rolledBack = `${w.run}-back`;
    const failed = await prisma
      .$transaction(async (tx) => {
        const user = await tx.user.create({ data: { firstName: "Roll", lastName: rolledBack, locale: "en" } });
        await writeStudentRecord(tx, { centerId: a.id, actorUserId: owner.id, userId: user.id, id: studentIdForForm(a.id, number + "x"), linked: false, data: { firstName: "Roll", lastName: rolledBack } });
        throw new Error("gate");
      })
      .then(() => false, () => true);
    check("the record and its audit row are one write: undone together", failed && (await prisma.auditLog.count({ where: { entityId: studentIdForForm(a.id, number + "x") } })) === 0 && (await prisma.studentProfile.count({ where: { lastName: rolledBack } })) === 0);
  });
  await closeRealActions();

  // Nobody else makes a student at a branch, and every form that does carries its number.
  const creators = [...sources("app"), ...sources("lib")].filter((path) => /studentProfile\.create\(/.test(code(path)));
  check(
    "a student is created in these places only: the branch's one writer, a student joining by themselves, a private workspace, and the scoped helper nobody calls",
    sameJson(creators.sort(), ["lib/db/reservations.ts", "lib/db/scoped.ts", "lib/db/student-writes.ts", "lib/db/workspace-students.ts"]) && ![...sources("app"), ...sources("lib")].some((path) => /\bstudents\.create\(/.test(code(path))),
    creators.join(", "),
  );
  const registering = sources("app").filter((path) => /writeNewStudent\(|writeStudentRecord\(/.test(code(path)));
  // BUG5 (note 25, OLD -> NEW 1): "a teacher never creates a student at a branch" -> their own form does, by the same rule.
  check("every action that registers one does it once for each form", sameJson(registering.map((path) => path.replaceAll("\\", "/")).sort(), ["app/[locale]/(center)/sessions/actions.ts", "app/[locale]/(center)/students/actions.ts", "app/[locale]/(teacher)/teacher/students/manage-actions.ts"]) && registering.every((path) => (code(path).match(/writeNewStudent\(tx|writeStudentRecord\(tx/g) ?? []).length === (code(path).match(/registerStudentOnce\(prisma/g) ?? []).length), registering.join(", "));
  for (const path of ["app/[locale]/(center)/students/student-form.tsx", "app/[locale]/(center)/sessions/[id]/add-attendee-panel.tsx"]) {
    check(`${path} carries its number and says "added, but not to…"`, /<MutationIdField \/>/.test(code(path)) && /<PlaceRefusal answer=\{\w+\} registered=\{registered !== null\}/.test(code(path)) && /tAdded\("tryAgain"\)/.test(code(path)));
  }
  for (const path of ["components/center/check-in-confirm-panel.tsx", "app/[locale]/(center)/reception/checkin-form.tsx"]) {
    check(`the desk (${path}) says it too, for a student it has just registered`, /justRegistered && <input type="hidden" name="justRegistered"/.test(code(path)) && /registeredOnly !== undefined/.test(code(path)) && /<PlaceRefusal answer=\{\w+\} registered=/.test(code(path)));
  }
  check(
    "…with the words asked for, in both languages",
    texts.en.Students.addedNotPlaced.session === "The student was added, but not to this session." && texts.en.Students.addedNotPlaced.class === "The student was added, but not to this class." &&
      /[\u0600-\u06FF]/.test(texts.ar.Students.addedNotPlaced.session + texts.ar.Students.addedNotPlaced.class),
  );
}

/** Two adds of one number to a private workspace at the same moment (`check:workspaces`). */
export async function workspaceAddTwiceCase(prisma: PrismaClient, check: Check, input: { actorUserId: string; workspaceId: string; phone: string }): Promise<void> {
  const add = () => addWorkspaceStudent(prisma, input.actorUserId, input.workspaceId, { firstName: "Twice", lastName: "Pressed", phone: input.phone, gradeId: null });
  // The connections are opened first, and four are sent: they really overlap.
  await Promise.all(Array.from({ length: 4 }, () => prisma.$transaction((tx) => tx.$queryRaw`SELECT pg_sleep(0.05)::text`)));
  const answers = await Promise.all([add(), add(), add(), add()]);
  const rows = await prisma.studentProfile.findMany({ where: { centerId: input.workspaceId, phone: input.phone }, select: { id: true } });
  const audits = await prisma.auditLog.count({ where: { centerId: input.workspaceId, action: "workspace.student.add", entityId: { in: rows.map((row) => row.id) } } });
  check(
    "BUG3: a workspace's new student sent more than once at the same moment: one student, one audit row, and the others are told the number is there",
    rows.length === 1 && audits === 1 && answers.filter((answer) => !answer.ok && answer.error === "duplicatePhone").length === 3,
    json(answers),
  );
}

// ── check:parent — who can make a parent code ───────────────────────────────

export async function branchTeacherCodeCases(prisma: PrismaClient, check: Check): Promise<void> {
  console.log("\nBUG3: a teacher at a branch neither makes nor sees a parent code");
  const branch = await realActions<StudentActions>("app/[locale]/(center)/students/actions.ts");
  const own = await realActions<typeof import("../../app/[locale]/(teacher)/teacher/workspaces/student-actions.ts")>("app/[locale]/(teacher)/teacher/workspaces/student-actions.ts");
  await withFamilyWorld(prisma, "bug3-code", async (w) => {
    const a = await w.place("a");
    const [owner, teacher] = [await w.staff(a, "OWNER"), await w.staff(a, "TEACHER")];
    const child = await w.studentAt(a);
    const codes = () => prisma.familyInvitation.count({ where: { studentUserId: child.userId } });
    // Even with the switch stored for the Teacher column.
    await prisma.permissionGrant.create({ data: scopedData(a.id, { role: "TEACHER", action: "parent.link.manage", allowed: true }) });
    const ask = () => branch.generateParentCodeAction({}, form({ locale: "en", studentProfileId: child.id }));
    signIn(teacher.id, a.id);
    const refused = await ask();
    check("a branch's teacher is refused, with the right switched on for teachers too: no code is made", refused.error === "forbidden" && !refused.code && (await codes()) === 0, json({ error: refused.error }));
    const asWorkspace = await own.generateWorkspaceParentCodeAction({}, form({ locale: "en", workspaceId: a.id, studentProfileId: child.id }));
    check("…nor by naming the branch as their workspace", Boolean(asWorkspace.error) && !asWorkspace.code && (await codes()) === 0, json({ error: asWorkspace.error }));
    signIn(owner.id, a.id);
    const given = await ask();
    check("the branch's Owner gets one, so the refusal is about the teacher", given.status === "issued" && Boolean(given.code) && (await codes()) === 1);
    signIn(teacher.id, a.id);
    check("a waiting code is not the teacher's to cancel or replace", (await branch.cancelParentCodeAction({}, form({ locale: "en", studentProfileId: child.id }))).error === "forbidden" && (await ask()).error === "forbidden" && (await codes()) === 1);
  });
  await closeRealActions();
  const portal = [...sources("app/[locale]/(teacher)"), ...sources("app/[locale]/(assistant)"), ...sources("components/teacher")].filter((path) => /ParentCode|familyInvitation|familyAccessForStudent|parentCodeSlipTexts/.test(code(path)));
  check(
    "the teacher's own pages have a parent code in their private workspace only, and an assistant's have none",
    portal.length > 0 && portal.every((path) => path.startsWith("app/[locale]/(teacher)/teacher/workspaces/")),
    portal.join(", "),
  );
}
