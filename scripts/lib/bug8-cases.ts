import { randomUUID } from "node:crypto";
import { readdirSync } from "node:fs";
import { join } from "node:path";

import type { PrismaClient, SessionStatus } from "@prisma/client";

import { teacherWorkbookLine } from "../../lib/db/analytics.ts";
import { PRESET_PERMISSIONS } from "../../lib/assistant-catalog.ts";
import { createAttendance } from "../../lib/db/attendance.ts";
import { forbiddenAuditKey } from "../../lib/db/audit-row.ts";
import { ensureDefaultPaymentMethods, listActivePaymentMethods } from "../../lib/db/payment-methods.ts";
import { recordPayment, voidPayment } from "../../lib/db/payments.ts";
import { answerMyChild, answerNotMe, answerThatsMe, openRecordQuestions, type PhoneQuestion } from "../../lib/db/phone-questions.ts";
import { refundPayment } from "../../lib/db/refunds.ts";
import { changeStudentPhone, type PhoneChangeChoice } from "../../lib/db/student-phone.ts";
import { earningsParts, ownedWorkspaceSources, partSources, privateMoneyByMethod, teacherEarnings, type EarningsSource } from "../../lib/db/teacher-earnings.ts";
import { scopedData, scopedWhere } from "../../lib/db/tenant-scope.ts";
import { createWorkbook, sellWorkbook, voidWorkbookSale } from "../../lib/db/workbooks.ts";
import { createWorkspaceJoinLink, generateJoinToken, hashJoinToken, isJoinLinkUsable, type JoinLinkPreview } from "../../lib/db/workspace-join-links.ts";
import { workspaceSessionList } from "../../lib/db/workspace-session-list.ts";
import { createWorkspaceShareCode, redeemWorkspaceShareCode } from "../../lib/db/workspace-share-codes.ts";
import { workspaceStudentPage } from "../../lib/db/workspace-student-page.ts";
import {
  acceptWorkspaceInvitation,
  addWorkspaceStudent,
  findWorkspaceStudent,
  inviteWorkspaceStudentAgain,
  issueWorkspaceParentCode,
  pendingWorkspaceInvitations,
  updateWorkspaceStudent,
  type WorkspaceParentInput,
} from "../../lib/db/workspace-students.ts";
import { archiveWorkspace, createWorkspace, unarchiveWorkspace } from "../../lib/db/workspaces.ts";
import { formatMoney } from "../../lib/format.ts";
import { addDays, dateKey, todayInTimezone } from "../../lib/scheduling.ts";
import { EARNINGS_PARTS, parseEarningsPeriod } from "../../lib/validation/earnings.ts";
import { CLASS_SESSIONS_AROUND, SESSIONS_AROUND } from "../../lib/validation/session-list.ts";
import { JOIN_LINK_DURATIONS, workspaceJoinLinkCreateSchema } from "../../lib/validation/workspace-join-links.ts";
import { ON, withFamilyWorld, type FamilyWorld, type Person, type Place } from "./go3b-world.ts";
import { pageOutputs, type PageOutput, type PageRequest } from "./page-output.ts";
import { closeRealActions, form, realActions, signIn } from "./real-actions.ts";
import { sameJson } from "./same-json.ts";
import { readSource } from "./source.ts";

/**
 * **BUG8 — private classes and the teacher's lists.** Which gate runs what:
 * `check:phone-match` `workspaceQuestionCases` (That's me at a workspace, and GO3's
 * attacks with the teacher as the attacker); `check:parent` `workspaceChildCases` (My
 * child, the parent phone and the parent code there); `check:workspaces`
 * `workspaceStudentCases` (Edit, the student's page, what was already sent),
 * `sessionListCases` and `registrationLinkLengths` (note 36); `check:teacher-portal`
 * `teacherSessionsPageCases`; `check:analytics` `earningsPartCases` (note 38);
 * `check:isolation` `workspaceStudentIsolationCases`; `check:security`
 * `workspaceLinkSourceCases`.
 */

type Check = (name: string, passed: boolean, detail?: string) => void;

const TZ = "Africa/Cairo";
const DAY = 86_400_000;
const T = "app/[locale]/(teacher)/teacher";
const ROOT = join(import.meta.dirname, "..", "..");
const read = (path: string) => readSource(join(ROOT, path));
/** The code alone: a rule named in a comment proves nothing. */
const code = (path: string) => read(path).replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
const sources = (folder: string): string[] =>
  readdirSync(join(ROOT, folder), { recursive: true, encoding: "utf8" })
    .map((name) => `${folder}/${name.replaceAll("\\", "/")}`)
    .filter((path) => /\.tsx?$/.test(path));
const json = (value: unknown) => JSON.stringify(value);

const must = <R extends { ok: boolean }>(result: R): Extract<R, { ok: true }> => {
  if (!result.ok) throw new Error(`bug8 fixture: ${json(result)}`);
  return result as Extract<R, { ok: true }>;
};
const errorOf = (result: { ok: true } | { ok: false; error: string }) => (result.ok ? "ok" : result.error);

/** The switches as the app reads them — for the writers that take no `env` of their own. */
async function withSwitches<R>(env: Record<string, string>, run: () => Promise<R>): Promise<R> {
  const before = Object.fromEntries(Object.keys(env).map((key) => [key, process.env[key]]));
  Object.assign(process.env, env);
  try {
    return await run();
  } finally {
    for (const [key, value] of Object.entries(before)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

const NO_PARENT: WorkspaceParentInput = {
  parentFirstName: null, parentLastName: null, parentFirstNameAr: null, parentLastNameAr: null, parentPhone: null, parentAltPhone: null,
};
/** What the teacher types about a student. */
const typed = (firstName: string, phone: string, parentPhone: string | null = null) => ({
  firstName, lastName: "Typed", firstNameAr: "طالب", lastNameAr: "مكتوب", phone, gradeId: null, educationSystemId: null, parent: { ...NO_PARENT, parentPhone },
});

/** A premium teacher with a confirmed number and a private workspace, made by the app's own writer. */
export async function privateTeacher(prisma: PrismaClient, w: FamilyWorld, tag = "w") {
  const number = await w.freePhone();
  const teacher = await w.person(`${tag}-teacher`, { phone: number, first: "Tarek", intent: "TEACHER" });
  await prisma.user.update({ where: { id: teacher.id }, data: { premiumUntil: new Date(Date.now() + 60 * DAY) } });
  const name = `${w.run} ${tag}`;
  const { workspaceId } = must(await createWorkspace(prisma, teacher.id, { name }));
  const at = w.adopt(workspaceId, tag, name);
  const add = async (firstName: string, phone: string, parentPhone: string | null = null) =>
    must(await addWorkspaceStudent(prisma, teacher.id, at.id, typed(firstName, phone, parentPhone))).studentProfileId;
  const edit = (studentProfileId: string, firstName: string, phone: string, more: { parentPhone?: string | null; phoneChange?: PhoneChangeChoice } = {}, perHour = 100) =>
    updateWorkspaceStudent(prisma, teacher.id, at.id, studentProfileId, { ...typed(firstName, phone, more.parentPhone ?? null), phoneChange: more.phoneChange ?? null }, { perHour });
  /** What the teacher is shown of one student: the whole page's data. */
  const page = (studentProfileId: string) => workspaceStudentPage(prisma, { centerId: at.id, ownerUserId: teacher.id, studentProfileId, zone: TZ, floor: null });
  return { teacher, number, at, add, edit, page };
}
type PrivateTeacher = Awaited<ReturnType<typeof privateTeacher>>;

/** A subject of this world (removed with it). */
const subjectOf = async (prisma: PrismaClient, w: FamilyWorld): Promise<string> =>
  (await prisma.catalogSubject.findFirst({ where: { nameEn: `${w.run} subject` } }) ??
    (await prisma.catalogSubject.create({ data: { nameEn: `${w.run} subject`, nameAr: `${w.run} مادة` } }))).id;

/** A class of this teacher's: a workspace's takes no cut, a branch's EGP 25 of EGP 100. */
export async function classAt(prisma: PrismaClient, w: FamilyWorld, at: { id: string }, teacherId: string, cut: "none" | "branch") {
  const today = todayInTimezone(TZ);
  return prisma.classGroup.create({
    data: scopedData(at.id, {
      teacherId, subjectId: await subjectOf(prisma, w), startDate: addDays(today, -60), endDate: addDays(today, 60), roomId: null,
      ...(cut === "none" ? { price: 12_000, centerShareType: "PERCENTAGE" as const, centerShareValue: 0 } : { price: 10_000, centerShareType: "FIXED" as const, centerShareValue: 2_500 }),
    }),
  });
}

type Lesson = Awaited<ReturnType<typeof classAt>>;
const sessionOf = (prisma: PrismaClient, lesson: Lesson, date: Date, more: { startTime?: string; status?: SessionStatus; closedAt?: Date } = {}) => {
  const startTime = more.startTime ?? "10:00";
  return prisma.session.create({
    data: scopedData(lesson.centerId, {
      classGroupId: lesson.id, teacherId: lesson.teacherId, date, startTime, endTime: `${String(Number(startTime.slice(0, 2)) + 1).padStart(2, "0")}${startTime.slice(2)}`,
      priceSnapshot: lesson.price, status: more.status, closedAt: more.closedAt,
    }),
  });
};

/** Came to this session, and — with a method — paid for it. */
async function cameTo(prisma: PrismaClient, session: { id: string; centerId: string; teacherId: string }, studentProfileId: string, methodId?: string) {
  const { centerId, teacherId } = session;
  const attendee = await createAttendance(prisma, { centerId, sessionId: session.id, studentProfileId, enrollmentId: null, isDropIn: false, recordedBy: teacherId }, { historicalBackfill: true, status: "PRESENT" });
  if (!methodId) return null;
  return must(await prisma.$transaction((tx) => recordPayment(tx, centerId, attendee.id, methodId, teacherId, { historicalBackfill: true }))).payment;
}

const methodOf = async (prisma: PrismaClient, at: { id: string }) => {
  await ensureDefaultPaymentMethods(prisma, at.id);
  return (await listActivePaymentMethods(prisma, at.id))[0].id;
};

const stateOf = async (prisma: PrismaClient, studentProfileId: string) => {
  const [invitation, share] = await Promise.all([
    prisma.workspaceInvitation.findFirst({ where: { studentProfileId }, orderBy: { createdAt: "desc" }, select: { status: true } }),
    prisma.workspaceShareCode.findFirst({ where: { studentProfileId }, orderBy: { createdAt: "desc" }, select: { usedAt: true, revokedAt: true } }),
  ]);
  return { invitation: invitation?.status ?? null, code: !share ? null : share.usedAt ? "used" : share.revokedAt ? "revoked" : "waiting" };
};

/** An invitation and a share code as they were sent before BUG8, by the writers that sent them. */
async function sentBefore(prisma: PrismaClient, p: PrivateTeacher, studentProfileId: string): Promise<string> {
  must(await inviteWorkspaceStudentAgain(prisma, p.teacher.id, p.at.id, studentProfileId, new Date(Date.now() + 25 * 3_600_000)));
  return must(await createWorkspaceShareCode(prisma, p.teacher.id, p.at.id, studentProfileId)).code;
}

// ── check:phone-match — "That's me" at a workspace (note 37) ────────────────

export async function workspaceQuestionCases(prisma: PrismaClient, check: Check): Promise<void> {
  console.log("\n14. BUG8 — a teacher's private classes ask \"Is this you?\" too");
  const holder = async (id: string) => (await prisma.studentProfile.findUniqueOrThrow({ where: { id }, select: { userId: true } })).userId;

  await withFamilyWorld(prisma, "bug8-me", async (w) => {
    const a = await w.place("a");
    const p = await privateTeacher(prisma, w);
    const number = await w.freePhone();
    const grade = await prisma.catalogGrade.create({ data: { nameAr: `${w.run} صف`, nameEn: `${w.run} grade` } });
    try {
      const ali = await w.person("ali", { phone: number, intent: "STUDENT", first: "Ali" });
      const atA = await w.studentAt(a, { first: "Ali", phone: number });
      const mine = await p.add("Ali", number);
      await prisma.studentProfile.update({ where: { id: mine }, data: { gradeId: grade.id } });
      const lesson = await classAt(prisma, w, p.at, p.teacher.id, "none");
      await prisma.enrollment.create({ data: scopedData(p.at.id, { classGroupId: lesson.id, studentProfileId: mine, status: "ACTIVE" }) });
      const method = (await listActivePaymentMethods(prisma, p.at.id))[0].id;
      await cameTo(prisma, await sessionOf(prisma, lesson, addDays(todayInTimezone(TZ), -3)), mine, method);
      const hangs = async () => json(await Promise.all([
        prisma.enrollment.findMany({ where: { studentProfileId: mine } }), prisma.sessionAttendee.findMany({ where: { studentProfileId: mine } }), prisma.payment.findMany({ where: { studentProfileId: mine } }),
      ]));
      const before = await hangs();

      const questions = await openRecordQuestions(prisma, ali.id, ON);
      const at = (place: Place): PhoneQuestion | undefined => questions.find((item) => item.centerId === place.id);
      check("BUG8: whoever confirms the number is asked about the private classes beside the centers, with their teacher's name",
        sameJson(await w.asked(ali), ["a/Ali:me", "w/Ali:me"]) && at(p.at)?.workspace === true && at(p.at)?.teacher?.firstName === "Tarek" && at(a)?.workspace === false && at(a)?.teacher === null);
      check("BUG8: …behind the same switch: with \"Is this you?\" off nothing is asked, and a direct answer is refused",
        (await openRecordQuestions(prisma, ali.id, { ...ON, SIGNUP_PHONE_AUTOLINK: "false" })).length === 0 && !(await answerThatsMe(prisma, { userId: ali.id, recordId: mine }, { ...ON, SIGNUP_PHONE_AUTOLINK: "false" })).ok && (await holder(mine)) !== ali.id);
      await prisma.user.update({ where: { id: ali.id }, data: { phoneConfirmedAt: null } });
      const unproved = [await w.asked(ali), await w.thatsMe(ali, { id: mine })] as const;
      await prisma.user.update({ where: { id: ali.id }, data: { phoneConfirmedAt: new Date() } });
      check("BUG8: …and only for a confirmed number", unproved[0].length === 0 && !unproved[1].ok);

      const placeholder = await holder(mine);
      const yes = await w.thatsMe(ali, { id: mine });
      check("BUG8: That's me moves that one record to the account; the center's still waits for its own answer",
        yes.ok && (await holder(mine)) === ali.id && (await holder(atA.id)) === atA.userId && sameJson(await w.asked(ali), ["a/Ali:me"]));
      check("BUG8: …with its class, its attendance and its payment as they were, and the typed person removed", (await hangs()) === before && (await prisma.user.count({ where: { id: placeholder } })) === 0);
      check("BUG8: …and it fills nothing in the account: a private teacher's grade is no center's", (await prisma.user.findUniqueOrThrow({ where: { id: ali.id }, select: { gradeId: true } })).gradeId === null);
      check("BUG8: the teacher sees Linked, and nothing of the account", (await findWorkspaceStudent(prisma, p.at.id, mine))?.linked === true && !json(await p.page(mine)).includes(ali.id) && !json(await p.page(mine)).includes(ali.email!));

      // The teacher's own number on a student of theirs.
      const own = await p.add("Own", p.number);
      check("BUG8: a teacher is never asked about a student of their own workspace, whatever number they type", (await w.asked(p.teacher)).length === 0 && !(await w.thatsMe(p.teacher, { id: own })).ok && !(await w.myChild(p.teacher, { id: own })).ok);
    } finally {
      await prisma.studentProfile.updateMany({ where: { gradeId: grade.id }, data: { gradeId: null } });
      await prisma.catalogGrade.delete({ where: { id: grade.id } });
    }
  });

  await withFamilyWorld(prisma, "bug8-no", async (w) => {
    const p = await privateTeacher(prisma, w);
    const [number, other] = [await w.freePhone(), await w.freePhone()];
    const sara = await w.person("sara", { phone: number, intent: "STUDENT", first: "Sara" });
    const record = await p.add("Sara", number);
    const rowBefore = json(await p.page(record));
    const no = await w.notMine(sara, { id: record });
    check("BUG8: Not me closes it, and the teacher's page reads the same as before: they are not told", no.ok && (await w.asked(sara)).length === 0 && json(await p.page(record)) === rowBefore);
    const again = async () => {
      must(await p.edit(record, "Sara", other));
      must(await p.edit(record, "Sara", number));
      return (await w.asked(sara)).length;
    };
    const second = await again();
    await w.notMine(sara, { id: record });
    const third = await again();
    await w.notMine(sara, { id: record });
    check("BUG8: …asked again when the teacher writes the number again, at most twice more in 30 days", second === 1 && third === 1 && (await again()) === 0);

    const [freed, late] = [await w.freePhone(), await w.freePhone()];
    const omar = await w.person("omar", { phone: freed, intent: "STUDENT", first: "Omar" });
    const old = await p.add("Omar", freed);
    await w.release(freed);
    const afterRelease = (await w.asked(omar)).length;
    must(await p.edit(old, "Omar", late));
    must(await p.edit(old, "Omar", freed));
    check("BUG8: a number KayEdu released asks only about a record written after it", afterRelease === 0 && sameJson(await w.asked(omar), ["w/Omar:me"]));

    // What was sent before BUG8, and the answer that settles it.
    const [one, two, three] = [await w.freePhone(), await w.freePhone(), await w.freePhone()];
    const people = [await w.person("one", { phone: one, intent: "STUDENT" }), await w.person("two", { phone: two, intent: "STUDENT" }), await w.person("three", { phone: three, intent: "STUDENT" })];
    const records = [await p.add("One", one), await p.add("Two", two), await p.add("Three", three)];
    for (const id of records) await sentBefore(prisma, p, id);
    const waiting = await Promise.all(records.map((id) => stateOf(prisma, id)));
    // The hub: the question stands for the record, so its old invitation has no second card; and nobody without one is asked for more.
    let reads = 0;
    const cards = (person: Person) =>
      pendingWorkspaceInvitations(prisma, person.id, "en", async () => { reads += 1; return (await openRecordQuestions(prisma, person.id, ON)).map((question) => question.recordId); });
    const none = await cards(p.teacher);
    const readsForNone = reads;
    check("BUG8: a record asked about has one card, not a second for its old invitation; with no invitation waiting, nothing more is read",
      none.length === 0 && readsForNone === 0 && (await cards(people[0])).length === 0 && reads === 1 && (await pendingWorkspaceInvitations(prisma, people[0].id)).length === 1);
    await w.thatsMe(people[0], { id: records[0] });
    await w.notMine(people[1], { id: records[1] });
    must(await p.edit(records[2], "Three", await w.freePhone()));
    const after = await Promise.all(records.map((id) => stateOf(prisma, id)));
    check("BUG8: an invitation and a share code sent before stay as they were until somebody answers", waiting.every((row) => row.invitation === "PENDING" && row.code === "waiting"));
    check("BUG8: That's me withdraws both; Not me declines the invitation; another number on the record withdraws the invitation to the first",
      sameJson(after, [{ invitation: "CANCELLED", code: "revoked" }, { invitation: "DECLINED", code: "waiting" }, { invitation: "CANCELLED", code: "waiting" }]), json(after));
  });

  await attackCases(prisma, check);
  await sameAnswerCases(prisma, check);
}

/** GO3's attack cases with a workspace as the attacker: what a number opens, it opens inside that workspace alone. */
async function attackCases(prisma: PrismaClient, check: Check): Promise<void> {
  await withFamilyWorld(prisma, "bug8-attack", async (w) => {
    const a = await w.place("a");
    const number = await w.freePhone();
    const sara = await w.person("sara", { phone: number, intent: "STUDENT", first: "Sara" });
    const atA = await w.studentAt(a, { userId: sara.id, first: "Sara", phone: number });
    await w.history(a, atA);
    const hers = async () => json(await Promise.all([
      prisma.studentProfile.findUniqueOrThrow({ where: { id: atA.id } }), prisma.familyAccess.findMany({ where: { centerId: a.id } }), prisma.payment.findMany({ where: { centerId: a.id } }), prisma.enrollment.findMany({ where: { centerId: a.id } }),
    ]));
    const before = await hers();
    const p = await privateTeacher(prisma, w);
    const shows = (value: unknown) => [a.id, atA.id, sara.id, sara.email!, a.name].filter((secret) => json(value).includes(secret));

    const record = await p.add("Sara", number);
    const first = await p.page(record);
    check("BUG8 attack: a premium teacher types Sara's number: a new record on a person with no login, and nothing of hers is shown or touched",
      first?.student.linked === false && shows(first).length === 0 && (await prisma.studentProfile.findUniqueOrThrow({ where: { id: record }, select: { user: { select: { authId: true, phone: true } } } })).user.authId === null && (await hers()) === before, shows(first).join());

    // She says it is her. The teacher now holds a record of an account that is known at A.
    must(await w.thatsMe(sara, { id: record }));
    const linked = await p.page(record);
    check("BUG8 attack: once she said That's me, the teacher's page still holds their own record only", linked?.student.linked === true && shows(linked).length === 0 && linked.sessions.length + linked.payments.length + linked.classes.length + linked.assessments.length === 0, shows(linked).join());

    await withSwitches(ON, async () => {
      must(await p.edit(record, "Sara", number, { parentPhone: p.number }));
      const seen = await w.seen(p.teacher);
      const leaks = Object.entries(seen).filter(([, places]) => places.includes("a")).map(([item]) => item);
      check("BUG8 attack: they type their own number as her parent's: every page of the parent portal shows the workspace alone, never her center", sameJson(await w.placesOf(p.teacher), ["w"]) && leaks.length === 0, leaks.join());
      must(await p.edit(record, "Sara", number, { parentPhone: null }));
    });
    const closed = await w.placesOf(p.teacher);
    const issued = must(await issueWorkspaceParentCode(prisma, p.teacher.id, p.at.id, record));
    const byCode = await w.accept(p.teacher, issued.code);
    check("BUG8 attack: …nor does a parent code they print and use themselves", closed.length === 0 && byCode.ok && sameJson(await w.placesOf(p.teacher), ["w"]) && Object.values(await w.seen(p.teacher)).every((places) => !places.includes("a")));

    // A second account of theirs, whose number they write over hers.
    const trick = await w.freePhone();
    const helper = await w.person("helper", { phone: trick, intent: "STUDENT", first: "Helper" });
    const asks = await p.edit(record, "Sara", trick);
    const nameKept = (await findWorkspaceStudent(prisma, p.at.id, record))?.phone === number;
    must(await p.edit(record, "Sara", trick, { phoneChange: "sameStudent" }));
    const hidden = await w.asked(helper);
    must(await p.edit(record, "Sara", number, { phoneChange: "sameStudent" }));
    must(await p.edit(record, "Sara", trick, { phoneChange: "wrongPerson" }));
    const offered = await w.asked(helper);
    const took = await w.thatsMe(helper, { id: record });
    check("BUG8 attack: another number on her record is asked about first (\"Whose is the new number?\"), and nothing is saved until it is answered", !asks.ok && asks.error === "askWhose" && nameKept);
    check("BUG8 attack: \"Same student\" offers her record to nobody; \"Wrong person\" gives up their own record alone, and her center's stays hers",
      hidden.length === 0 && sameJson(offered, ["w/Sara:me"]) && took.ok && (await prisma.studentProfile.findUniqueOrThrow({ where: { id: atA.id } })).userId === sara.id &&
        sameJson((await prisma.studentProfile.findMany({ where: { userId: helper.id }, select: { id: true } })).map((row) => row.id), [record]));
    check("BUG8 attack: after all of it, not one row of her center's record changed", (await hers()) === before);
  });
}

/** D-W27: nothing the teacher gets says whether the number they typed has an account. */
async function sameAnswerCases(prisma: PrismaClient, check: Check): Promise<void> {
  await withFamilyWorld(prisma, "bug8-same", async (w) => {
    const p = await privateTeacher(prisma, w);
    const [taken, free, takenToo, freeToo] = [await w.freePhone(), await w.freePhone(), await w.freePhone(), await w.freePhone()];
    const people = [await w.person("one", { phone: taken, intent: "STUDENT" }), await w.person("two", { phone: takenToo, intent: "STUDENT" })];
    const mother = await w.person("mother", { phone: await w.freePhone(), intent: "PARENT" });
    const nobody = await w.freePhone();
    const plain = (value: unknown, id: string) => {
      const text = [id, taken, free, takenToo, freeToo, mother.phone!, nobody].reduce((all, secret) => all.replaceAll(secret, "·"), json(value));
      return text.replace(/"studentCode":"[^"]*"/g, '"studentCode":"·"');
    };
    const trail = async (id: string) => plain((await prisma.auditLog.findMany({ where: { centerId: p.at.id, entityId: id }, orderBy: { createdAt: "asc" }, select: { action: true, before: true, after: true } })), id);
    await withSwitches(ON, async () => {
      const answers = [await addWorkspaceStudent(prisma, p.teacher.id, p.at.id, typed("Same", taken)), await addWorkspaceStudent(prisma, p.teacher.id, p.at.id, typed("Same", free))];
      const [known, unknown] = answers.map((answer) => must(answer).studentProfileId);
      check("BUG8: adding a number that has an account and one that has none gives the same answer, the same page and the same trail",
        plain(answers[0], known) === plain(answers[1], unknown) && plain(await p.page(known), known) === plain(await p.page(unknown), unknown) && (await trail(known)) === (await trail(unknown)));
      check("BUG8: …writes no invitation, and no notice to whoever holds it",
        (await prisma.workspaceInvitation.count({ where: { centerId: p.at.id } })) === 0 && (await prisma.notification.count({ where: { userId: { in: people.map((one) => one.id) } } })) === 0);
      const edits = [await p.edit(known, "Same", takenToo, { parentPhone: mother.phone }), await p.edit(unknown, "Same", freeToo, { parentPhone: nobody })];
      check("BUG8: …and Edit answers the same for another number, and for a parent's that has an account or has none", sameJson(edits[0], edits[1]) && edits[0].ok && plain(await p.page(known), known) === plain(await p.page(unknown), unknown));
      await w.notMine(people[1], { id: known });
      check("BUG8: …and still does once its holder said Not me", plain(await p.page(known), known) === plain(await p.page(unknown), unknown));
    });
  });

  // The screen's own actions, as posted.
  const actions = await realActions<typeof import("../../app/[locale]/(teacher)/teacher/workspaces/student-actions.ts")>(`${T}/workspaces/student-actions.ts`);
  await withFamilyWorld(prisma, "bug8-post", async (w) => {
    const p = await privateTeacher(prisma, w);
    const [taken, free] = [await w.freePhone(), await w.freePhone()];
    await w.person("one", { phone: taken, intent: "STUDENT" });
    signIn(p.teacher.id, p.at.id);
    const post = (phone: string) =>
      actions.addWorkspaceStudentAction({}, form({ locale: "en", workspaceId: p.at.id, firstName: "Same", lastName: "Typed", firstNameAr: "طالب", lastNameAr: "مكتوب", phone, gradeId: "", educationSystemId: "" }));
    const [one, two, repeat] = [await post(taken), await post(free), await post(taken)];
    check("BUG8: …by the page's own action too: \"added\" for both, and the same number again is refused as the teacher's own duplicate", sameJson(one, two) && one.status === "added" && repeat.fieldErrors?.phone === "duplicatePhone", json([one, two, repeat]));
  });
  await closeRealActions();
}

// ── check:parent — "My child", the parent phone and the parent code there ───

export async function workspaceChildCases(prisma: PrismaClient, check: Check): Promise<void> {
  console.log("\nBUG8 (note 37): a parent and a teacher's private classes");
  await withFamilyWorld(prisma, "bug8-child", async (w) => {
    const a = await w.place("a");
    const desk = await w.staff(a);
    const p = await privateTeacher(prisma, w);
    const number = await w.freePhone();
    const mother = await w.person("mother", { phone: number, intent: "PARENT" });
    const omar = await p.add("Omar", number);
    const atA = await w.studentAt(a, { first: "Omar", phone: number });
    const off = { ...ON, PARENT_PHONE_AUTOLINK: "false" };
    check("BUG8: a parent is asked \"Is this your child?\" about the private classes too, behind the same switch, and never \"Is this you?\"",
      sameJson(await w.asked(mother), ["a/Omar:child", "w/Omar:child"]) && (await w.asked(mother, off)).length === 0 && !(await answerMyChild(prisma, { userId: mother.id, recordId: omar }, off)).ok && !(await w.thatsMe(mother, { id: omar })).ok);
    const personBefore = (await prisma.studentProfile.findUniqueOrThrow({ where: { id: omar } })).userId;
    const mine = await w.myChild(mother, { id: omar });
    check("BUG8: My child opens the workspace alone; the record stays where it is, and she does not become the student",
      mine.ok && sameJson(await w.placesOf(mother), ["w"]) && (await prisma.studentProfile.findUniqueOrThrow({ where: { id: omar } })).userId === personBefore && (await prisma.studentProfile.count({ where: { userId: mother.id } })) === 0 && sameJson(await w.asked(mother), ["a/Omar:child"]));
    const other = await answerNotMe(prisma, { userId: mother.id, recordId: atA.id }, ON);
    check("BUG8: Not mine at the center changes nothing at the workspace", other.ok && sameJson(await w.placesOf(mother), ["w"]) && (await w.asked(mother)).length === 0);

    // The two places of a record are counted there as at a center.
    const full = { id: await p.add("Full", await w.freePhone()) };
    for (const tag of ["p1", "p2"]) await w.letInBefore(p.at, full, await w.person(tag, { intent: "PARENT" }));
    const third = await w.person("third", { phone: await w.freePhone(), intent: "PARENT" });
    must(await p.edit(full.id, "Full", third.phone!, { phoneChange: "sameStudent" }));
    const refused = await w.myChild(third, full);
    const code = await issueWorkspaceParentCode(prisma, p.teacher.id, p.at.id, full.id);
    check("BUG8: …with the same two places: a third parent is refused, by My child and by a code", !refused.ok && refused.error === "parentLimit" && !code.ok && code.error === "slotsFull" && (await w.placesOf(third)).length === 0, json([refused, code]));
    void desk;
  });

  await withFamilyWorld(prisma, "bug8-parent", async (w) => {
    const a = await w.place("a");
    const p = await privateTeacher(prisma, w);
    const [number, parentNumber] = [await w.freePhone(), await w.freePhone()];
    const sara = await w.person("sara", { phone: number, intent: "STUDENT", first: "Sara" });
    const atA = await w.studentAt(a, { userId: sara.id, first: "Sara", phone: number });
    const father = await w.person("father", { phone: parentNumber, intent: "PARENT" });
    await withSwitches(ON, async () => {
      const record = await p.add("Sara", number, parentNumber);
      const typedIn = await w.placesOf(father);
      must(await w.thatsMe(sara, { id: record }));
      const joined = await w.placesOf(father);
      check("BUG8: the parent's phone links the parent to this workspace only, before and after the student says That's me: her center stays closed to them", sameJson(typedIn, ["w"]) && sameJson(joined, ["w"]) && (await prisma.familyAccess.count({ where: { studentProfileId: atA.id } })) === 0);
      must(await p.edit(record, "Sara", number, { parentPhone: null }));
      check("BUG8: …and taking the number off in Edit closes it again", (await w.placesOf(father)).length === 0);
    });
    const kid = await p.add("Code", await w.freePhone());
    const issued = must(await issueWorkspaceParentCode(prisma, p.teacher.id, p.at.id, kid));
    const guardian = await w.person("guardian", { intent: "PARENT" });
    const accepted = await w.accept(guardian, issued.code);
    check("BUG8: a parent code still works there, and opens the workspace alone", accepted.ok && sameJson(await w.placesOf(guardian), ["w"]));
  });
  const callers = [...sources("app"), ...sources("components")].filter((path) => /generateWorkspaceParentCodeAction|<ParentCodeDialog\b/.test(code(path)));
  const menu = code(`${T}/workspaces/[id]/students/[studentId]/student-more-menu.tsx`);
  check("BUG8: Parent code is in the More menu of the student's page, and on no other screen of a teacher's",
    callers.filter((path) => path.includes("(teacher)") && !path.endsWith("actions.ts")).join() === `${T}/workspaces/[id]/students/[studentId]/student-more-menu.tsx` && /<PopoverContent[\s\S]*t\("parentCode"\)[\s\S]*<\/PopoverContent>/.test(menu), callers.join(", "));
}

// ── check:workspaces — Edit, the student's page and what was already sent ───

export async function workspaceStudentCases(prisma: PrismaClient, check: Check): Promise<void> {
  console.log("\n22. BUG8 — a workspace's students (note 37)");
  await withFamilyWorld(prisma, "bug8-edit", async (w) => {
    const p = await privateTeacher(prisma, w);
    const [number, second, used] = [await w.freePhone(), await w.freePhone(), await w.freePhone()];
    const id = await p.add("Edit", number);
    await p.add("Other", used);
    const row = async () => findWorkspaceStudent(prisma, p.at.id, id);
    const saved = await p.edit(id, "Edited", number);
    check("BUG8: Edit saves the name with the number as it is, in both languages", saved.ok && (await row())?.firstName === "Edited" && (await row())?.firstNameAr === "طالب");
    const duplicate = await p.edit(id, "Nope", used);
    const invalid = await p.edit(id, "Nope", "123");
    check("BUG8: …a number another student of the workspace has, or none at all, is refused, and nothing of the form is saved", errorOf(duplicate) === "duplicatePhone" && errorOf(invalid) === "invalidPhone" && (await row())?.firstName === "Edited" && (await row())?.phone === number);
    const three = [await p.edit(id, "A", second, {}, 3), await p.edit(id, "B", number, {}, 3), await p.edit(id, "C", second, {}, 3)];
    const fourth = await p.edit(id, "D", number, {}, 3);
    check("BUG8: a number changes at most three times an hour, as at a center; the fourth saves nothing", three.every((one) => one.ok) && !fourth.ok && fourth.error === "tooManyPhoneChanges" && fourth.minutes > 0 && (await row())?.firstName === "C");
    const trail = await prisma.auditLog.findMany({ where: { centerId: p.at.id, entityId: id } });
    check("BUG8: …each change leaves its row, ids and keys only", trail.filter((entry) => entry.action === "student.phone.change").length === 3 && trail.every((entry) => !forbiddenAuditKey(entry.before) && !forbiddenAuditKey(entry.after)) && ![number, second, "Edited"].some((secret) => json(trail).includes(secret)));

    await prisma.user.update({ where: { id: p.teacher.id }, data: { premiumUntil: new Date(Date.now() - DAY) } });
    const lapsed = await p.edit(id, "Late", second);
    await prisma.user.update({ where: { id: p.teacher.id }, data: { premiumUntil: new Date(Date.now() + 60 * DAY) } });
    must(await archiveWorkspace(prisma, p.teacher.id, p.at.id));
    const archived = await p.edit(id, "Late", second);
    must(await unarchiveWorkspace(prisma, p.teacher.id, p.at.id));
    check("BUG8: Edit needs premium and a workspace that is not archived, like an add", errorOf(lapsed) === "premiumRequired" && errorOf(archived) === "workspaceArchived" && (await row())?.firstName === "C");

    // Codes and invitations already sent.
    const [byInvitation, byCode] = [await w.freePhone(), await w.freePhone()];
    const [guest, friend] = [await w.person("guest", { phone: byInvitation, intent: "STUDENT" }), await w.person("friend", { intent: "STUDENT" })];
    const [invited, coded] = [await p.add("Invited", byInvitation), await p.add("Coded", byCode)];
    await sentBefore(prisma, p, invited);
    const shareCode = await sentBefore(prisma, p, coded);
    const invitation = await prisma.workspaceInvitation.findFirstOrThrow({ where: { studentProfileId: invited, status: "PENDING" } });
    const accepted = await acceptWorkspaceInvitation(prisma, guest.id, invitation.id);
    await prisma.user.update({ where: { id: friend.id }, data: { emailVerifiedAt: new Date() } });
    const redeemed = await redeemWorkspaceShareCode(prisma, { userId: friend.id, code: shareCode, ip: `${w.run}-ip` });
    check("BUG8: an invitation and a share code sent before still work", accepted.ok && redeemed.ok && (await findWorkspaceStudent(prisma, p.at.id, invited))?.linked === true && (await findWorkspaceStudent(prisma, p.at.id, coded))?.linked === true, json([errorOf(accepted), errorOf(redeemed)]));
  });

  await withFamilyWorld(prisma, "bug8-page", async (w) => {
    const [p, stranger] = [await privateTeacher(prisma, w), await privateTeacher(prisma, w, "x")];
    const today = todayInTimezone(TZ);
    const number = await w.freePhone();
    const account = await w.person("account", { phone: number, intent: "STUDENT", first: "Hidden" });
    const id = await p.add("Shown", number);
    const other = await p.add("Second", await w.freePhone());
    const lesson = await classAt(prisma, w, p.at, p.teacher.id, "none");
    await prisma.enrollment.create({ data: scopedData(p.at.id, { classGroupId: lesson.id, studentProfileId: id, status: "ACTIVE" }) });
    const method = (await listActivePaymentMethods(prisma, p.at.id))[0].id;
    const [old, recent, last] = [await sessionOf(prisma, lesson, addDays(today, -50)), await sessionOf(prisma, lesson, addDays(today, -6)), await sessionOf(prisma, lesson, addDays(today, -2))];
    const paid = [await cameTo(prisma, old, id, method), await cameTo(prisma, recent, id, method), await cameTo(prisma, last, id, method)].map((payment) => payment!.id);
    await cameTo(prisma, last, other, method);
    must(await prisma.$transaction((tx) => refundPayment(tx, p.at.id, paid[1], "gate", p.teacher.id, { historicalBackfill: true, paymentMethodId: method })));
    must(await prisma.$transaction((tx) => voidPayment(tx, p.at.id, paid[2], "gate", p.teacher.id, { historicalBackfill: true })));
    const membership = await prisma.membership.findFirstOrThrow({ where: { centerId: p.at.id, userId: p.teacher.id } });
    const exam = await prisma.assessment.create({
      data: scopedData(p.at.id, {
        classGroupId: lesson.id, teacherMembershipId: membership.id, type: "EXAM", status: "PUBLISHED", title: "Page exam", windowStart: new Date(Date.now() - 2 * 3_600_000), windowEnd: new Date(Date.now() - 3_600_000),
        showScore: false, showCorrectAnswers: false, createdByUserId: p.teacher.id, updatedByUserId: p.teacher.id, publishedAt: new Date(Date.now() - 3 * 3_600_000),
      }),
    });
    await prisma.assessmentAttempt.create({
      data: scopedData(p.at.id, { assessmentId: exam.id, studentProfileId: id, startedAt: new Date(Date.now() - 6_000_000), lastSeenAt: new Date(Date.now() - 5_400_000), submittedAt: new Date(Date.now() - 5_400_000), finalisedBy: "STUDENT", score: 3, maxScore: 5 }),
    });
    const page = (await p.page(id))!;
    check("BUG8: the page holds this student's own class, sessions, payments and exam, and nobody else's",
      page.classes.length === 1 && page.sessions.length === 3 && sameJson(page.payments.map((row) => [row.id, row.refunded]), [[paid[1], true], [paid[0], false]]) && page.assessments.length === 1);
    check("BUG8: …a voided payment is not listed and a refunded one is marked; the teacher sees the mark of an exam that hides it from the student", page.payments.every((row) => row.id !== paid[2]) && page.assessments[0].result?.score === 3 && page.assessments[0].result.maxScore === 5);
    const floored = (await workspaceStudentPage(prisma, { centerId: p.at.id, ownerUserId: p.teacher.id, studentProfileId: id, zone: TZ, floor: addDays(today, -30) }))!;
    check("BUG8: …and nothing older than the teacher's own \"how far back\"", floored.sessions.length === 2 && sameJson(floored.payments.map((row) => row.id), [paid[1]]));
    const foreign = await stranger.add("Foreign", await w.freePhone());
    check("BUG8: a student of another workspace is not found here", (await p.page(foreign)) === null && (await p.page(randomUUID())) === null);

    // The pages themselves, as sent to the browser.
    const list = `${T}/workspaces/[id]/students/page.tsx`;
    const one = `${T}/workspaces/[id]/students/[studentId]/page.tsx`;
    const asked: (PageRequest & { name: string })[] = [
      ...(["en", "ar"] as const).flatMap((locale): (PageRequest & { name: string })[] => [
        { name: "list", file: list, userId: p.teacher.id, locale, params: { id: p.at.id } },
        { name: "page", file: one, userId: p.teacher.id, locale, params: { id: p.at.id, studentId: id } },
      ]),
      { name: "refused", file: one, userId: p.teacher.id, locale: "en", params: { id: p.at.id, studentId: foreign } },
      { name: "refused", file: one, userId: stranger.teacher.id, locale: "en", params: { id: p.at.id, studentId: id } },
      { name: "refused", file: one, userId: account.id, locale: "en", params: { id: p.at.id, studentId: id } },
      { name: "refused", file: list, userId: stranger.teacher.id, locale: "en", params: { id: p.at.id } },
    ];
    const outputs = pageOutputs(asked.map(({ file, userId, locale, params }): PageRequest => ({ file, userId, locale, params })));
    const by = (name: string) => outputs.filter((_, index) => asked[index].name === name);
    const stops = (pages: PageOutput[]) => pages.map((entry) => entry.stopped.join() || "opened").join(" | ");
    check("BUG8: both pages open in both languages for their teacher, and are \"not found\" for anyone else and for another workspace's student", [...by("list"), ...by("page")].every((entry) => entry.stopped.length === 0) && by("refused").every((entry) => entry.stopped.join() === "notFound"), stops(outputs));
    check("BUG8: a row of the list opens the student's page, and holds no Parent code, Share code or Invite again", by("list").every((entry) => entry.output.includes(`/teacher/workspaces/${p.at.id}/students/${id}`) && !/shareCode|ShareCode|parentCode|ParentCode|inviteAgain|InviteAgain/.test(entry.output)));
    check("BUG8: neither page sends anything of the account that holds the number", [...by("list"), ...by("page")].every((entry) => ![account.id, account.email!, "Hidden", account.authId!].some((secret) => entry.output.includes(secret))));
    check("BUG8: …the student's page has their exam, their money and Edit", by("page").every((entry) => entry.output.includes("Page exam") && entry.output.includes(recent.id) && /EditWorkspaceStudentButton/.test(entry.output) && /StudentMoreMenu/.test(entry.output)));

    // The class's page, the Sessions page, and an assistant's copies of them.
    const helper = await w.person("assistant", { first: "Helper" });
    const link = await prisma.teacherAssistant.create({ data: { teacherUserId: p.teacher.id, assistantUserId: helper.id, preset: "FULL" } });
    await prisma.assistantPermissionGrant.createMany({ data: PRESET_PERMISSIONS.FULL.map((permission) => ({ assistantId: link.id, permission })) });
    const from = dateKey(addDays(today, -7));
    const range = { range: "range", from, to: dateKey(today) };
    const H = "app/[locale]/(assistant)/assistant/[teacherId]";
    const under = { teacherId: p.teacher.id, id: p.at.id, classId: lesson.id };
    const lists = (["en", "ar"] as const).flatMap((locale): (PageRequest & { shows: string[]; hides: string[] })[] => [
      { file: `${T}/workspaces/[id]/classes/[classId]/page.tsx`, userId: p.teacher.id, locale, params: under, shows: [last.id], hides: [recent.id, old.id] },
      { file: `${T}/workspaces/[id]/classes/[classId]/page.tsx`, userId: p.teacher.id, locale, params: under, search: range, shows: [recent.id, last.id], hides: [old.id] },
      { file: `${T}/workspaces/[id]/sessions/page.tsx`, userId: p.teacher.id, locale, params: under, shows: [last.id, recent.id, old.id], hides: [] },
      { file: `${H}/workspaces/[id]/classes/[classId]/page.tsx`, userId: helper.id, locale, params: under, shows: [last.id], hides: [recent.id, old.id] },
      { file: `${H}/workspaces/[id]/sessions/page.tsx`, userId: helper.id, locale, params: under, search: range, shows: [recent.id, last.id], hides: [old.id] },
      { file: `${H}/earnings/page.tsx`, userId: helper.id, locale, params: under, search: { part: "private" }, shows: ['"data-earnings-part":"all"', '"data-earnings-part":"private"'], hides: ['"data-earnings-part":"workbooks"', "data-private-by-method"] },
      { file: `${H}/earnings/page.tsx`, userId: stranger.teacher.id, locale, params: under, shows: [], hides: [] },
    ]);
    const shown = pageOutputs(lists.map(({ file, userId, locale, params, search }): PageRequest => ({ file, userId, locale, params, search })));
    const bad = lists.flatMap((page, index) => {
      const got = shown[index];
      const stop = page.userId === stranger.teacher.id ? "notFound" : "";
      const missing = got.stopped.join() !== stop ? [got.stopped.join() || "opened"] : [...page.shows.filter((text) => !got.output.includes(text)).map((text) => `no ${text}`), ...page.hides.filter((text) => got.output.includes(text)).map((text) => `has ${text}`)];
      return missing.map((what) => `${page.locale} ${page.file.slice(13)}: ${what}`);
    });
    check("BUG8: a class's page, the Sessions page and an assistant's copies open in both languages with the same few sessions, or the ones of the days asked for", bad.length === 0, bad.join(" | "));
    check("BUG8: an assistant's Earnings have the parts they were given, and neither workbooks nor the money by payment method", lists.every((page, index) => !page.file.startsWith(`${H}/earnings`) || page.userId !== helper.id || !shown[index].output.includes('"data-earnings-part":"workbooks"')));
  });
}

/** Note 36 at a workspace: which sessions its page and a class's page list, at a fixed moment (10 March 2027, noon in Cairo). */
export async function sessionListCases(prisma: PrismaClient, check: Check): Promise<void> {
  console.log("\n23. BUG8 — a workspace's session lists (note 36)");
  const now = new Date("2027-03-10T10:00:00.000Z");
  const today = todayInTimezone(TZ, now);
  await withFamilyWorld(prisma, "bug8-list", async (w) => {
    const [p, elsewhere] = [await privateTeacher(prisma, w), await privateTeacher(prisma, w, "x")];
    const [one, two, foreign] = [await classAt(prisma, w, p.at, p.teacher.id, "none"), await classAt(prisma, w, p.at, p.teacher.id, "none"), await classAt(prisma, w, elsewhere.at, elsewhere.teacher.id, "none")];
    const tags = new Map<string, string>();
    const put = async (tag: string, lesson: Lesson, offset: number, startTime = "10:00", status?: SessionStatus) => {
      const row = await sessionOf(prisma, lesson, addDays(today, offset), { startTime, status });
      tags.set(row.id, tag);
      return row;
    };
    await put("old", one, -10);
    await put("cancelledBefore", one, -4, "10:00", "CANCELLED");
    await put("threeAgo", one, -3);
    await put("yesterday", two, -1);
    await put("live", two, 0, "11:00");
    await put("tonight", one, 0, "18:00");
    await put("cancelledToday", one, 0, "19:00", "CANCELLED");
    const tomorrow = await put("tomorrow", one, 1);
    await put("in2", two, 2);
    await put("cancelledLater", one, 3, "10:00", "CANCELLED");
    await put("in4", one, 4);
    await put("in5", two, 5);
    await put("in8", one, 8);
    await put("in40", two, 40);
    await put("foreign", foreign, 1);
    const moved = await put("moved", one, -1, "15:00");
    await prisma.session.update({ where: { id: moved.id }, data: { rescheduledToId: tomorrow.id } });
    const list = async (options: { query?: Record<string, string>; classId?: string; floor?: Date; page?: string } = {}) => {
      const got = await workspaceSessionList(prisma, p.at.id, {
        query: { ...options.query, page: options.page }, size: options.classId ? CLASS_SESSIONS_AROUND : SESSIONS_AROUND, floor: options.floor ?? null, timeZone: TZ, classId: options.classId, now,
      });
      const names = (entries: typeof got.next) => entries.map((entry) => tags.get(entry.row.id) ?? "?");
      return { next: names(got.next), past: names(got.past), between: names(got.between), total: got.total };
    };
    const all = await list();
    check("BUG8: a workspace's Sessions open on the next 6, a live one first, and the last 3 that ended or were cancelled",
      sameJson(all, { next: ["live", "tonight", "tomorrow", "in2", "in4", "in5"], past: ["cancelledToday", "yesterday", "threeAgo"], between: [], total: 0 }), json(all));
    const ofClass = await list({ classId: one.id });
    check("BUG8: a class shows its next 3 and its last finished one, and no cancelled one", sameJson(ofClass, { next: ["tonight", "tomorrow", "in4"], past: ["threeAgo"], between: [], total: 0 }), json(ofClass));
    const range = { range: "range", from: dateKey(addDays(today, -4)), to: dateKey(addDays(today, 3)) };
    const between = await list({ query: range });
    const wanted = ["cancelledBefore", "threeAgo", "yesterday", "live", "tonight", "cancelledToday", "tomorrow", "in2", "cancelledLater"];
    check("BUG8: a from-to lists every session of those days, oldest first, one cancelled for a later day too; never one moved away or another workspace's", sameJson(between, { next: [], past: [], between: wanted, total: wanted.length }), json(between));
    check("BUG8: …typed backwards it reads the same, and in a class only the class's", sameJson(await list({ query: { ...range, from: range.to, to: range.from } }), between) && sameJson((await list({ query: range, classId: two.id })).between, ["yesterday", "live", "in2"]));
    const floor = addDays(today, -2);
    const [recent, clamped] = [await list({ floor }), await list({ query: range, floor })];
    check("BUG8: nothing older than the teacher's own \"how far back\" is listed, whatever days are asked for", sameJson(recent.past, ["cancelledToday", "yesterday"]) && sameJson(clamped.between, wanted.slice(2)) && clamped.total === wanted.length - 2);
    const other = await list({ classId: foreign.id });
    check("BUG8: another workspace's class lists nothing here", other.next.length + other.past.length === 0);

    for (let index = 0; index < 28; index += 1) await put(`many${index}`, two, 60 + index);
    const many = { range: "range", from: dateKey(addDays(today, 60)), to: dateKey(addDays(today, 90)) };
    const [first, last] = [await list({ query: many }), await list({ query: many, page: "2" })];
    check("BUG8: a long from-to is paged, and every page counts them all", first.between.length === 25 && first.between[0] === "many0" && sameJson(last.between, ["many25", "many26", "many27"]) && first.total === 28 && last.total === 28, json([first.between.length, last.between]));

    const added = await prisma.session.create({
      data: scopedData(p.at.id, { classGroupId: one.id, teacherId: p.teacher.id, date: addDays(today, -20), startTime: "10:00", endTime: "11:00", priceSnapshot: 12_000, backdatedAt: new Date(now.getTime() - 3_600_000), isManual: true }),
    });
    tags.set(added.id, "addedLate");
    check("BUG8: a session added today for a past day is live today, so it is listed first", sameJson((await list()).next.slice(0, 2), ["addedLate", "live"]));
  });
  const page = (path: string) => code(`${T}/workspaces/[id]/${path}`);
  const [classPage, sessionPage] = [page("classes/[classId]/page.tsx"), page("sessions/[sessionId]/page.tsx")];
  check("BUG8: the registration link stands above the students, on a class's page and on a session's",
    classPage.indexOf("<WorkspaceJoinLinkCard") > 0 && classPage.indexOf("<WorkspaceJoinLinkCard") < classPage.indexOf("roster.roster.length === 0") && sessionPage.indexOf("<WorkspaceJoinLinkCard") > 0 && sessionPage.indexOf("<WorkspaceJoinLinkCard") < sessionPage.indexOf("<WorkspaceSessionRoster"));
}

/** OLD -> NEW 3 (`check:workspaces` §21): a new link lasts 1 day or 7 days; one that is already out keeps its date. */
export async function registrationLinkLengths(
  prisma: PrismaClient,
  check: Check,
  input: { teacherId: string; joinerId: string; ws: string; classId: string; classEnd: Date; now: Date; preview: (userId: string, token: unknown, now?: Date) => Promise<JoinLinkPreview | { ok: false; error: string }> },
): Promise<void> {
  const { teacherId, joinerId, ws, classId, classEnd, now, preview } = input;
  const day = await createWorkspaceJoinLink(prisma, teacherId, ws, { classGroupId: classId }, { duration: "1d", now });
  check("BUG8: …or for 1 day", day.ok && day.expiresAt.getTime() === now.getTime() + DAY);
  const nearEnd = new Date(classEnd.getTime() - 2 * DAY);
  await prisma.user.update({ where: { id: teacherId }, data: { premiumUntil: new Date(classEnd.getTime() + 30 * DAY) } });
  const late = await createWorkspaceJoinLink(prisma, teacherId, ws, { classGroupId: classId }, { duration: "7d", now: nearEnd });
  await prisma.user.update({ where: { id: teacherId }, data: { premiumUntil: new Date(Date.now() + 30 * DAY) } });
  check("BUG8: …and never past the class's end", late.ok && late.expiresAt.getTime() === classEnd.getTime(), json(late));
  const posted = (duration?: string) => workspaceJoinLinkCreateSchema.safeParse({ locale: "en", workspaceId: ws, classId, ...(duration ? { duration } : {}) });
  check("BUG8: \"until the class ends\", or no length at all, is refused by the form's own schema",
    JOIN_LINK_DURATIONS.join() === "1d,7d" && ["1d", "7d"].every((value) => posted(value).success) && [undefined, "default", "30d"].every((value) => !posted(value).success));

  // A link made before BUG8: its date is the class's last day.
  const token = generateJoinToken();
  const old = await prisma.workspaceJoinLink.create({ data: { centerId: ws, classGroupId: classId, createdByUserId: teacherId, codeHash: hashJoinToken(token), expiresAt: classEnd } });
  const week = new Date(now.getTime() + 8 * DAY);
  const opened = await preview(joinerId, token, week);
  const kept = await prisma.workspaceJoinLink.findUniqueOrThrow({ where: { id: old.id } });
  check("BUG8: a link already out keeps its own date, and works past a week", opened.ok && kept.expiresAt.getTime() === classEnd.getTime() && isJoinLinkUsable(kept, week), json(opened.ok ? "ok" : opened));
}

// ── check:teacher-portal — the teacher's own Sessions, over every place ─────

export async function teacherSessionsPageCases(prisma: PrismaClient, check: Check): Promise<void> {
  console.log("\nBUG8 (note 36): the teacher's Sessions, for branches and workspaces");
  await withFamilyWorld(prisma, "bug8-sessions", async (w) => {
    const [a, b, foreign] = [await w.place("a"), await w.place("b"), await w.place("c")];
    const p = await privateTeacher(prisma, w);
    for (const at of [a, b]) await prisma.membership.create({ data: scopedData(at.id, { userId: p.teacher.id, role: "TEACHER", joinedAt: new Date(), firstName: "Tarek", lastName: "Teacher" }) });
    for (const at of [a, b, foreign]) await prisma.centerSettings.upsert({ where: { centerId: at.id }, update: { timezone: TZ }, create: { centerId: at.id, timezone: TZ } });
    const colleague = await w.staff(a, "TEACHER");
    const today = todayInTimezone(TZ);
    const [atA, atB, own, theirs, away] = [
      await classAt(prisma, w, a, p.teacher.id, "branch"), await classAt(prisma, w, b, p.teacher.id, "branch"), await classAt(prisma, w, p.at, p.teacher.id, "none"),
      await classAt(prisma, w, a, colleague.id, "branch"), await classAt(prisma, w, foreign, p.teacher.id, "branch"),
    ];
    const tags = new Map<string, string>();
    const put = async (tag: string, lesson: Lesson, offset: number, status?: SessionStatus) => {
      tags.set((await sessionOf(prisma, lesson, addDays(today, offset), { status })).id, tag);
    };
    for (const [tag, lesson, offset, status] of [
      ["a-9", atA, -9], ["b-5", atB, -5], ["w-4", own, -4], ["a-2x", atA, -2, "CANCELLED"],
      ["w+1", own, 1], ["a+2", atA, 2], ["b+3x", atB, 3, "CANCELLED"], ["b+4", atB, 4], ["a+5", atA, 5], ["w+6", own, 6], ["b+7", atB, 7], ["a+8", atA, 8],
      ["theirs+1", theirs, 1], ["away+1", away, 1],
    ] as [string, Lesson, number, SessionStatus?][]) await put(tag, lesson, offset, status);
    const file = `${T}/sessions/page.tsx`;
    const from = dateKey(addDays(today, -4));
    const to = dateKey(addDays(today, 3));
    const views = {
      open: {}, arabic: {}, old: { tab: "past" }, classA: { class: atA.id }, theirClass: { class: theirs.id }, placeB: { place: b.id }, workspaces: { place: "workspaces" },
      between: { range: "range", from, to }, betweenA: { range: "range", from, to, class: atA.id }, requested: { tab: "requested" },
    } satisfies Record<string, Record<string, string>>;
    const names = Object.keys(views) as (keyof typeof views)[];
    const outputs = pageOutputs(names.map((name) => ({ file, userId: p.teacher.id, locale: name === "arabic" ? "ar" : "en", search: views[name] })));
    const page = (name: keyof typeof views) => outputs[names.indexOf(name)];
    /** The sessions a page lists, in its order. */
    const listed = (name: keyof typeof views) =>
      [...tags].map(([id, tag]) => ({ tag, at: page(name).output.search(new RegExp(`/sessions/${id}"`)) })).filter((row) => row.at >= 0).sort((x, y) => x.at - y.at).map((row) => row.tag);
    const says = (name: keyof typeof views, tagsWanted: string[]) => ({ ok: page(name).stopped.length === 0 && sameJson(listed(name), tagsWanted), detail: `${page(name).stopped.join()} ${json(listed(name))}` });
    const latest = ["w+1", "a+2", "b+4", "a+5", "w+6", "b+7", "a-2x", "w-4", "b-5"];
    const open = says("open", latest);
    check("BUG8: Sessions open on the next 6 and the last 3 that ended or were cancelled, over every branch and workspace together; never a colleague's, nor a branch they do not teach at", open.ok, open.detail);
    check("BUG8: …in Arabic too, and an old link to a tab opens the same", says("arabic", latest).ok && says("old", latest).ok, says("arabic", latest).detail);
    const classA = says("classA", ["a+2", "a+5", "a+8", "a-2x", "a-9"]);
    check("BUG8: the Class filter narrows the list to one class", classA.ok, classA.detail);
    check("BUG8: …a colleague's class in the address changes nothing", says("theirClass", latest).ok, says("theirClass", latest).detail);
    const between = says("between", ["w-4", "a-2x", "w+1", "a+2", "b+3x"]);
    check("BUG8: a from-to lists every one of those days, oldest first, one cancelled for a later day too", between.ok, between.detail);
    check("BUG8: …together with the Class filter", says("betweenA", ["a-2x", "a+2"]).ok, says("betweenA", []).detail);
    check("BUG8: the Place filter still narrows to one branch, or to the workspaces", says("placeB", ["b+4", "b+7", "b-5"]).ok && says("workspaces", ["w+1", "w+6", "w-4"]).ok, says("placeB", []).detail + says("workspaces", []).detail);
    check("BUG8: Requested opens, and lists no session", says("requested", []).ok, says("requested", []).detail);
    const kept = page("betweenA").output.match(/"keep":(\{[^}]*\})/)?.[1] ?? "{}";
    check("BUG8: the filters stay in the address: a tab carries the days and the class along", sameJson(Object.fromEntries(Object.entries(JSON.parse(kept) as Record<string, string | null>).filter(([, value]) => value)), { class: atA.id, range: "range", from, to }), kept);
  });
}

// ── check:analytics — Earnings in parts (note 38) ───────────────────────────

export async function earningsPartCases(prisma: PrismaClient, check: Check): Promise<void> {
  console.log("\nBUG8 (note 38): a teacher's earnings in parts");
  await withFamilyWorld(prisma, "bug8-money", async (w) => {
    const [a, p] = [await w.place("a"), await privateTeacher(prisma, w)];
    const now = new Date();
    const today = todayInTimezone(TZ, now);
    await prisma.centerSettings.upsert({ where: { centerId: a.id }, update: { timezone: TZ }, create: { centerId: a.id, timezone: TZ } });
    await prisma.membership.create({ data: scopedData(a.id, { userId: p.teacher.id, role: "TEACHER", joinedAt: now, firstName: "Tarek", lastName: "Teacher" }) });
    await prisma.permissionGrant.createMany({
      data: ["analytics.own.view", "workbook.own.view"].map((action) => scopedData(a.id, { role: "TEACHER" as const, action, allowed: true })),
      skipDuplicates: true,
    });
    const [methodA, cash] = [await methodOf(prisma, a), (await listActivePaymentMethods(prisma, p.at.id))[0].id];
    const transfer = (await prisma.centerPaymentMethod.create({ data: { centerId: p.at.id, name: "Transfer" } })).id;
    const [classA, classW] = [await classAt(prisma, w, a, p.teacher.id, "branch"), await classAt(prisma, w, p.at, p.teacher.id, "none")];
    const [dayA, dayW, before] = [await sessionOf(prisma, classA, addDays(today, -4)), await sessionOf(prisma, classW, addDays(today, -3)), await sessionOf(prisma, classW, addDays(today, -200))];
    const learner = async (at: Place) => (await w.studentAt(at)).id;
    const paidA = [await cameTo(prisma, dayA, await learner(a), methodA), await cameTo(prisma, dayA, await learner(a), methodA), await cameTo(prisma, dayA, await learner(a), methodA)].map((row) => row!.id);
    const paidW: string[] = [];
    for (const method of [cash, cash, transfer, transfer]) paidW.push((await cameTo(prisma, dayW, await learner(p.at), method))!.id);
    await cameTo(prisma, before, await learner(p.at), cash);
    const refund = (at: Place, id: string, method: string) => prisma.$transaction((tx) => refundPayment(tx, at.id, id, "gate", p.teacher.id, { historicalBackfill: true, paymentMethodId: method }));
    const cancel = (at: Place, id: string) => prisma.$transaction((tx) => voidPayment(tx, at.id, id, "gate", p.teacher.id, { historicalBackfill: true }));
    must(await refund(a, paidA[1], methodA));
    must(await cancel(a, paidA[2]));
    must(await refund(p.at, paidW[1], cash));
    must(await cancel(p.at, paidW[3]));
    const sell = async (at: Place, cut: number, price: number, quantity: number, method: string) => {
      const book = must(await prisma.$transaction((tx) => createWorkbook(tx, {
        centerId: at.id, teacherId: p.teacher.id, actorUserId: p.teacher.id, title: `${w.run} book`, price, centerShareType: cut ? "FIXED" : "PERCENTAGE", centerShareValue: cut, classGroupId: null, initialCopies: 10, kind: "WORKBOOK", now,
      })));
      const sale = async (copies: number) => must(await prisma.$transaction(async (tx) => sellWorkbook(tx, {
        centerId: at.id, workbookId: book.workbookId, quantity: copies, paymentMethodId: method, buyer: { kind: "student", studentProfileId: await learner(at) }, actorUserId: p.teacher.id, now,
      })));
      await sale(quantity);
      const wrong = await sale(1);
      must(await prisma.$transaction((tx) => voidWorkbookSale(tx, { centerId: at.id, saleId: wrong.sale.id, reason: "gate", actorUserId: p.teacher.id, now })));
    };
    await sell(a, 1_000, 4_000, 2, methodA);
    await sell(p.at, 0, 5_000, 1, cash);

    const branch: EarningsSource = { kind: "BRANCH", centerId: a.id, name: "a", timeZone: TZ, floor: null, withSettlements: true };
    const result = await teacherEarnings(prisma, p.teacher.id, [branch, ...(await ownedWorkspaceSources(prisma, p.teacher.id, 0, now))], parseEarningsPeriod({}), now);
    const lines = Object.fromEntries(await Promise.all(result.sources.map(async ({ source, range }) =>
      [source.centerId, await teacherWorkbookLine(prisma, source.centerId, p.teacher.id, { from: range!.start, to: range!.end }, source.timeZone)] as const)));
    const parts = earningsParts(result.sources, lines);
    // The same figures from the rows themselves: what stayed after refunds, never a voided one.
    const raw = async (at: Place) => {
      const [payments, sales] = await Promise.all([
        prisma.payment.findMany({ where: scopedWhere(at.id, { teacherId: p.teacher.id, voided: false, session: { date: { gte: addDays(today, -29) } } }) }),
        prisma.workbookSale.findMany({ where: scopedWhere(at.id, { teacherId: p.teacher.id, voided: false }) }),
      ]);
      return { sessions: payments.reduce((sum, row) => sum + (row.refunded ? 0 : row.teacherShareSnapshot), 0), books: sales.reduce((sum, row) => sum + row.teacherShareSnapshot, 0) };
    };
    const [rawA, rawW] = [await raw(a), await raw(p.at)];
    check("BUG8: each part is the money that stayed, refunds taken off and voided rows left out: centers 75, private classes 240, workbooks and codes 110",
      parts.centers === 7_500 && parts.private === 24_000 && parts.workbooks === 11_000 && parts.centers === rawA.sessions && parts.private === rawW.sessions && parts.workbooks === rawA.books + rawW.books, json(parts));
    check("BUG8: the parts add up to All exactly", parts.all === 42_500 && parts.all === (parts.centers ?? 0) + (parts.private ?? 0) + (parts.workbooks ?? 0));
    const methods = await privateMoneyByMethod(prisma, p.teacher.id, result.sources);
    check("BUG8: private classes by payment method add up to their own total: students paid, less what went back by that method, and no workbook in it",
      methods.total.left === parts.private && methods.rows.length === 2 && sameJson(methods.rows.map((row) => [row.sessions, row.refunds, row.left]).sort((x, y) => y[0] - x[0]), [[24_000, 12_000, 12_000], [12_000, 0, 12_000]]) && methods.total.workbooks === 0, json(methods.rows));
    check("BUG8: a part holds its own places only", sameJson(partSources(result.sources, "centers").map((entry) => entry.source.centerId), [a.id]) && sameJson(partSources(result.sources, "private").map((entry) => entry.source.centerId), [p.at.id]) && partSources(result.sources, "workbooks").length === 0 && partSources(result.sources, "all").length === 2);
    const assistant = earningsParts(partSources(result.sources, "private"), null);
    check("BUG8: a reader with nothing in a part gets none, not a zero, and All is still the sum", assistant.centers === null && assistant.workbooks === null && assistant.private === 24_000 && assistant.all === 24_000 && earningsParts([], null).all === 0);

    const pages = (["en", "ar"] as const).flatMap((locale) => EARNINGS_PARTS.map((part) => ({ part, locale })));
    const outputs = pageOutputs(pages.map(({ part, locale }): PageRequest => ({ file: `${T}/earnings/page.tsx`, userId: p.teacher.id, locale, search: part === "all" ? {} : { part } })));
    const stopped = outputs.flatMap((page, index) => (page.stopped.length > 0 ? [`${pages[index].locale}/${pages[index].part}: ${page.stopped.join()}`] : []));
    const wrong = outputs.flatMap((page, index) => {
      const { locale } = pages[index];
      const tiles = ([["all", parts.all], ["centers", parts.centers], ["private", parts.private], ["workbooks", parts.workbooks]] as const).filter(([key, amount]) => {
        const tile = page.output.slice(page.output.indexOf(`"data-earnings-part":"${key}"`));
        return !tile.slice(0, 1_500).includes(json(formatMoney(amount!, locale)));
      });
      return tiles.map(([key]) => `${locale}/${pages[index].part}/${key}`);
    });
    check("BUG8: every part's page opens in both languages and shows the four totals", stopped.length === 0 && wrong.length === 0, [...stopped, ...wrong].join(", "));
    check("BUG8: money by payment method stands on Private classes alone", outputs.every((page, index) => page.output.includes("data-private-by-method") === (pages[index].part === "private")));
  });
}

// ── check:isolation ─────────────────────────────────────────────────────────

export async function workspaceStudentIsolationCases(prisma: PrismaClient, check: Check): Promise<void> {
  console.log("\nBUG8: one teacher's workspace, and everyone else's students");
  const actions = await realActions<typeof import("../../app/[locale]/(teacher)/teacher/workspaces/student-actions.ts")>(`${T}/workspaces/student-actions.ts`);
  await withFamilyWorld(prisma, "bug8-iso", async (w) => {
    const [a, x, y] = [await w.place("a"), await privateTeacher(prisma, w, "x"), await privateTeacher(prisma, w, "y")];
    const [mine, theirs] = [await x.add("Mine", await w.freePhone()), await y.add("Theirs", await w.freePhone())];
    const branchs = (await w.studentAt(a, { first: "Branch", phone: await w.freePhone() })).id;
    // Someone who studies with both teachers: one account, two records.
    const shared = await w.person("shared", { intent: "STUDENT" });
    for (const id of [mine, theirs, branchs]) await prisma.studentProfile.update({ where: { id }, data: { userId: shared.id } });
    const rows = async () => json(await prisma.studentProfile.findMany({ where: { id: { in: [theirs, branchs] } }, orderBy: { id: "asc" } }));
    const before = await rows();
    signIn(x.teacher.id, x.at.id);
    const post = async (workspaceId: string, studentProfileId: string) => {
      const base = { locale: "en", workspaceId, studentProfileId };
      return json([
        await actions.updateWorkspaceStudentAction({}, form({ ...base, firstName: "Taken", lastName: "Over", firstNameAr: "طالب", lastNameAr: "مكتوب", phone: x.number, gradeId: "", educationSystemId: "", phoneChange: "wrongPerson" })),
        await actions.generateWorkspaceParentCodeAction({}, form(base)),
        await workspaceStudentPage(prisma, { centerId: workspaceId, ownerUserId: x.teacher.id, studentProfileId, zone: TZ, floor: null }),
      ]);
    };
    const nothing = await post(x.at.id, randomUUID());
    const inOwn = [await post(x.at.id, theirs), await post(x.at.id, branchs)];
    check("BUG8: a student of another workspace, or of a branch, answers Edit, Parent code and the page exactly like an id that does not exist", inOwn.every((answer) => answer === nothing) && nothing.includes("notFound"), json([nothing, ...inOwn]));
    const refused = await Promise.all([y.at.id, a.id].map(async (workspaceId, index) => {
      const base = { locale: "en", workspaceId, studentProfileId: [theirs, branchs][index] };
      const edit = await actions.updateWorkspaceStudentAction({}, form({ ...base, firstName: "Taken", lastName: "Over", firstNameAr: "طالب", lastNameAr: "مكتوب", phone: x.number, gradeId: "", educationSystemId: "" }));
      const parentCode = await actions.generateWorkspaceParentCodeAction({}, form(base));
      return edit.error === "notFound" && !edit.status && Boolean(parentCode.error) && !parentCode.code;
    }));
    check("BUG8: …and naming the other workspace, or a branch, as their own is refused", refused.every(Boolean) && (await rows()) === before && (await prisma.familyInvitation.count({ where: { studentUserId: shared.id } })) === 0);
    const page = json(await x.page(mine));
    check("BUG8: the page of a student three places hold shows this workspace's record alone", ![y.at.id, a.id, theirs, branchs, "Theirs", "Branch", shared.id, shared.email!].some((secret) => page.includes(secret)));
    // Even a number the two teachers share opens one record at a time.
    const number = await w.freePhone();
    const kid = await w.person("kid", { phone: number, intent: "STUDENT" });
    const [atX, atY] = [await x.add("Kid", number), await y.add("Kid", number)];
    must(await answerThatsMe(prisma, { userId: kid.id, recordId: atX }, ON));
    const other = await prisma.studentProfile.findUniqueOrThrow({ where: { id: atY }, select: { userId: true } });
    const told = json(await prisma.auditLog.findMany({ where: { centerId: y.at.id } }));
    check("BUG8: That's me at one teacher's is not told to the other: their record, and their trail, are as they were", other.userId !== kid.id && !told.includes(x.at.id) && !told.includes(kid.id));
  });
  await closeRealActions();
}

// ── check:security — from the source ────────────────────────────────────────

export function workspaceLinkSourceCases(check: Check): void {
  console.log("\nBUG8: a private teacher is never told whether a number has an account (from the source)");
  const lib = code("lib/db/workspace-students.ts");
  const bodyOf = (name: string) => lib.split(new RegExp(`export async function ${name}\\(`))[1]?.split(/\nexport /)[0] ?? "";
  const writers = ["addWorkspaceStudent", "updateWorkspaceStudent", "copyWorkspaceStudent"];
  check("adding, editing and copying a student look no account up and write no invitation", writers.every((name) => bodyOf(name).length > 200 && !/\bauthId\b|\.user\.|inviteIfMatched|workspaceInvitation|notify\(/.test(bodyOf(name))), writers.filter((name) => /\bauthId\b|\.user\.|inviteIfMatched|workspaceInvitation|notify\(/.test(bodyOf(name))).join());
  const files = [...sources("app"), ...sources("components")];
  const callers = (pattern: RegExp) => files.filter((path) => pattern.test(code(path)));
  check("no screen or action sends an invitation or makes a share code any more", callers(/\binviteWorkspaceStudentAgain\b|\bcancelWorkspaceInvitation\b|\bcreateWorkspaceShareCode\b/).length === 0, callers(/\binviteWorkspaceStudentAgain\b|\bcancelWorkspaceInvitation\b|\bcreateWorkspaceShareCode\b/).join());
  const teacherSide = files.filter((path) => path.startsWith(`${T}/workspaces`) || path.startsWith("components/teacher/workspaces"));
  const questions = teacherSide.filter((path) => /phone-questions|openRecordQuestions|phoneAnswer|workspaceInvitation|phoneConfirmedAt|\bauthId\b/.test(code(path)));
  check("no screen of the workspace reads a question, an answer, an invitation or the account behind a student", teacherSide.length > 10 && questions.length === 0, questions.join());
  const asked = code("lib/db/phone-questions.ts");
  check("one rule for a center and a workspace: the same read, locks, limits and switches, and never the owner's own students",
    /center: \{ OR: \[ACCESSIBLE_CENTER, \{ \.\.\.LIVE_WORKSPACE, organization: \{ ownerUserId: \{ not: account\.id \} \} \}\] \}/.test(asked) && (asked.match(/db\.studentProfile\.findMany\(/g) ?? []).length === 3 && /filter\(\(number\) => number\.teacherUserId !== account\.id\)/.test(asked) && !/isWorkspace \?|item\.workspace \? /.test(asked));
}

/** `changeStudentPhone` is the only writer of a workspace student's number after the add (`check:workspaces`). */
export function workspacePhoneWriterCase(check: Check): void {
  const lib = code("lib/db/workspace-students.ts");
  const writes = [...lib.matchAll(/studentProfile\.updateMany\(\{([\s\S]*?)\}\);/g)].map((match) => match[1]!);
  check("BUG8: Edit changes a number through the one rule of a center (`changeStudentPhone`), never beside it", writes.length > 0 && writes.every((body) => !/\bphone\b/.test(body)) && /await changeStudentPhone\(/.test(lib) && typeof changeStudentPhone === "function");
}
