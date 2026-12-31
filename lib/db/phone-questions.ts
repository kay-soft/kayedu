import type { PhoneAnswerKind, Prisma, PrismaClient, SignupIntent } from "@prisma/client";

// Relative imports on purpose — `npm run check:phone-match` runs this module
// outside the Next.js runtime (the lib/money.ts reasoning).
import { parentPhoneAutoLinkEnabled, signupPhoneAutoLinkEnabled } from "../auth/auth-config.ts";
import { phoneVerificationOn } from "../auth/phone-verification.ts";
import { PHONE_QUESTION } from "../limits.ts";
import { dedupeKeys } from "../notifications/kinds.ts";
import { fillStudyFromRecords } from "./account-study.ts";
import { accountIsBlank, moveLogin, personReachesBeyond } from "./account-link.ts";
import { writeAuditRow } from "./audit-row.ts";
import { ACCESS_COLUMNS, FAMILY_LIMITS, familyRecord, openForParent, openForParentOfTeacher, opensRecord, opensWhole, recordSlotsInUse, rowOf, type AccessRow } from "./family-access.ts";
import { notify, workspaceTeachers } from "./notifications.ts";
import { localPersonName, PERSON_NAME_SELECT, type PersonNameValues } from "../person-name.ts";
import { sessionLabelSelect, type SessionLabelSource } from "../session-label.ts";
import { asksAboutChildren, lockParent, lockStudent } from "./parents.ts";
import { lastReleaseOf, writtenSince } from "./phone-release.ts";
import { ACCESSIBLE_CENTER, LIVE_WORKSPACE } from "./platform.ts";
import { onlyTheirs, privateNumbersWith } from "./private-door.ts";
import { lockUsers, moveStudentRecord, moveTeacherRecord, removeEmptiedPerson, teacherHasNoHistory } from "./record-move.ts";
import { WRITE_TRANSACTION_OPTIONS } from "./session-lifecycle.ts";
import { scopedWhere } from "./tenant-scope.ts";

/**
 * **"Is this you?" (GO3, D-GO3) — one account, many centres, joined by its
 * owner's phone.** Every branch keeps its own record of a person. Once an
 * account's phone is confirmed (GO2; with verification off, as typed), each
 * branch that wrote that number on a record is one question for that account:
 * **That's me** or **Not me**. Until "That's me" nothing opens, and nothing but
 * the branch's name and the name on its record is shown.
 *
 * **A teacher's workspace asks too (BUG8, D-BUG8-1)** — "branch" below means one
 * of these as well. Its students are asked about by the same rules, limits and
 * switches, and the question also names its teacher: a workspace is called
 * whatever they typed. The teacher sees the record turn "Linked" once somebody
 * answered, and until then nothing at all: whether the number has an account is
 * never said (D-W27).
 *
 * **"Is this your child?" (GO3B, D-GO3B-10)** — centers often write the mother's
 * number as the student's own. A **parent** account is asked about the same
 * records: **My child** makes her a parent who sees that branch's record alone
 * (`FamilyAccess.answeredAt`) — the record does not move and she does not become
 * the student — and **Not mine** closes it. An account that is a parent and also
 * studies gets three answers: That's me, My child, Not me.
 *
 * The rules, here and nowhere else:
 *
 * 1. **What counts is the number on that branch's own record** (D-GO3-3) —
 *    `StudentProfile.phone`, or `Membership.phone` of a TEACHER — never the
 *    phone of the `User` behind it, never `parentPhone`, never a staff
 *    membership (they join by invitation). So a branch that types its own
 *    number on a person another branch also holds is offered its own record
 *    back, and never the other branch's. A teacher is never asked about the
 *    students of their own workspace.
 * 2. **Only a record nobody has signed in to.** One that belongs to a login is
 *    never offered to anyone else.
 * 3. At one branch an account takes one record of a kind.
 * 4. A number KayEdu released (GO2) counts only as written after the release.
 * 5. **A parent is not asked "is this you?" about a student's record** (D-GO3-8,
 *    `asksAboutStudents`), but whether it is her child (`asksAboutChildren`,
 *    D-GO3B-10) — every such record, several at one branch too. Not one she can
 *    see already, nor one whose branch removed her, nor a child KayEdu or a
 *    branch unlinked her from. Teacher records are not affected.
 * 6. "Not me" closes it for that account until the branch writes the number
 *    again, and after two more times in 30 days for good (`isClosed`). "Not
 *    mine" does the same to "is this your child?" alone.
 *
 * 7. **A teacher's private student (ADD7, D-ADD7-3).** The branch's record holds
 *    no number; the one its teacher typed asks the same two questions about that one
 *    record, by the same rules, limits and switches, and names the teacher and the
 *    classes. Only while everything on the record is that teacher's (`onlyTheirs`),
 *    asked again on the locked record: a student who has joined anybody else at the
 *    branch is asked about by the branch's own number alone. **My child** then opens
 *    that teacher's classes and sessions, not the record. The teacher is never asked
 *    about their own students, and is not told what was answered.
 *
 * The questions are **computed on read** and never stored; only the answers are
 * (`PhoneAnswer`). `SIGNUP_PHONE_AUTOLINK` turns "is this you?" on, and
 * `PARENT_PHONE_AUTOLINK` "is this your child?".
 */

type Tx = Prisma.TransactionClient;
type Db = PrismaClient | Tx;
type Env = Record<string, string | undefined>;

export type PhoneQuestion = {
  recordId: string;
  kind: "student" | "teacher";
  centerId: string;
  branch: { name: string; nameEn: string | null };
  /** BUG8: the record is a workspace's — a teacher's private classes. */
  workspace: boolean;
  /** …and whose they are. At a centre: of a teacher's private student (ADD7), else null. */
  teacher: PersonNameValues | null;
  /** ADD7: that teacher's classes and sessions the student is in here. */
  classes: SessionLabelSource[];
  /** ADD7: the number is one this teacher typed for their private student, not the branch's. For the server only. */
  teacherUserId: string | null;
  /** The name on that branch's record. */
  person: { firstName: string; lastName: string; firstNameAr: string | null; lastNameAr: string | null };
  /** "Is this you?" — **That's me** is an answer. */
  forMe: boolean;
  /** "Is this your child?" (D-GO3B-10) — **My child** is an answer. */
  forChild: boolean;
  /** The record is one this account sees as a parent: "That's me" is asked about once more. */
  childOfMine: boolean;
  /** A teacher whose history can only come along by moving the login itself, which works once (D-GO3-6). */
  movesLogin: boolean;
  /** Who holds the record now — a person with no login. For the server only. */
  personId: string;
  phoneWrittenAt: Date | null;
};

const RECORD_SELECT = {
  id: true,
  centerId: true,
  userId: true,
  phoneWrittenAt: true,
  firstName: true,
  lastName: true,
  firstNameAr: true,
  lastNameAr: true,
  user: { select: { firstName: true, lastName: true, firstNameAr: true, lastNameAr: true } },
  center: { select: { name: true, nameEn: true, kind: true } },
} as const;
/** …and, of a student's, what says whether a parent sees it already. */
const STUDENT_SELECT = { ...RECORD_SELECT, parentPhone: true, parentAltPhone: true } as const;
type RecordRow = Prisma.StudentProfileGetPayload<{ select: typeof RECORD_SELECT }>;
/** `teacherUserId`: the number is this teacher's, and `phoneWrittenAt` says when they wrote it (rule 7). */
type StudentRow = Prisma.StudentProfileGetPayload<{ select: typeof STUDENT_SELECT }> & { teacherUserId?: string };
type AnswerRow = Prisma.PhoneAnswerGetPayload<object>;

type Account = { id: string; signupIntent: SignupIntent | null; alsoStudiesAt: Date | null };
/** `me`, `child`: which of the two questions is switched on. */
type Asker = Account & { phone: string; me: boolean; child: boolean };

/** The account, when it is one that is asked anything: a login with a phone that counts. */
async function askerOf(db: Db, userId: string, env: Env): Promise<Asker | null> {
  const [me, child] = [signupPhoneAutoLinkEnabled(env), parentPhoneAutoLinkEnabled(env)];
  if (!me && !child) return null;
  const user = await db.user.findUnique({
    where: { id: userId },
    select: {
      id: true, authId: true, phone: true, phoneConfirmedAt: true, signupIntent: true, alsoStudiesAt: true,
      isPlatformAdmin: true, bannedAt: true,
    },
  });
  if (!user?.authId || !user.phone || user.isPlatformAdmin || user.bannedAt) return null;
  if (phoneVerificationOn(env) && !user.phoneConfirmedAt) return null;
  return { id: user.id, phone: user.phone, signupIntent: user.signupIntent, alsoStudiesAt: user.alsoStudiesAt, me, child };
}

/**
 * D-GO3-8: whether this account is asked "is this you?" about **student** records. A parent's
 * phone is often written as the child's, and "That's me" would make the mother
 * her child. So not an account that joined as PARENT, nor one linked to a child
 * that did not join as a student — unless it has a student record of its own, or
 * said "I also study at a center" (`alsoStudiesAt`). The sign-up answer grants
 * nothing here: it only hides a question.
 */
async function asksAboutStudents(db: Db, account: Account): Promise<boolean> {
  if (account.alsoStudiesAt) return true;
  const [own, children] = await Promise.all([
    db.studentProfile.count({ where: { userId: account.id } }),
    db.familyLink.count({ where: { parentUserId: account.id, status: "ACTIVE" } }),
  ]);
  if (own > 0) return true;
  if (account.signupIntent === "PARENT") return false;
  return children === 0 || account.signupIntent === "STUDENT";
}

/** Rules 1, 2 and 4: the records this number is written on, whoever is or is not asked about them. */
async function recordsWith(db: Db, account: Asker): Promise<{ students: StudentRow[]; teachers: RecordRow[] }> {
  const holds = { phone: account.phone, active: true, user: { authId: null, isPlatformAdmin: false } };
  const [students, teachers, theirs] = await Promise.all([
    db.studentProfile.findMany({
      where: { ...holds, center: { OR: [ACCESSIBLE_CENTER, { ...LIVE_WORKSPACE, organization: { ownerUserId: { not: account.id } } }] } },
      select: STUDENT_SELECT,
      orderBy: { createdAt: "asc" },
    }),
    // Rule 3, for a teacher's record; a student's in `readQuestions`.
    db.membership.findMany({
      where: {
        ...holds,
        role: "TEACHER",
        removedAt: null,
        center: { ...ACCESSIBLE_CENTER, memberships: { none: { userId: account.id, role: "TEACHER" } } },
      },
      select: RECORD_SELECT,
      orderBy: { createdAt: "asc" },
    }),
    privateRecordsWith(db, account),
  ]);
  if (students.length + teachers.length === 0) return { students: theirs, teachers };
  // Rule 4, on the few rows left.
  const since = writtenSince(await lastReleaseOf(db, account.phone));
  const counts = (record: RecordRow) => !since || (record.phoneWrittenAt !== null && record.phoneWrittenAt > since.gt);
  return { students: [...students.filter(counts), ...theirs], teachers: teachers.filter(counts) };
}

/** Rule 7: the private records a teacher wrote this number for, while all that is on them is that teacher's. */
async function privateRecordsWith(db: Db, account: Asker): Promise<StudentRow[]> {
  const typed = (await privateNumbersWith(db, account.phone, { fields: ["phone"], asking: true })).filter((number) => number.teacherUserId !== account.id);
  if (typed.length === 0) return [];
  const [records, own] = await Promise.all([
    db.studentProfile.findMany({
      where: { id: { in: typed.map((number) => number.studentProfileId) }, active: true, user: { authId: null, isPlatformAdmin: false }, center: ACCESSIBLE_CENTER },
      select: STUDENT_SELECT,
      orderBy: { createdAt: "asc" },
    }),
    Promise.all(typed.map((number) => onlyTheirs(db, number))),
  ]);
  const asks = typed.filter((_, index) => own[index]);
  return records.flatMap((record) => {
    const number = asks.find((entry) => entry.studentProfileId === record.id);
    return number ? [{ ...record, phoneWrittenAt: number.writtenAt, teacherUserId: number.teacherUserId }] : [];
  });
}

const answered = (answer: AnswerRow): string | null => answer.studentProfileId ?? answer.membershipId;
const sameTime = (a: Date | null, b: Date | null): boolean => (a?.getTime() ?? null) === (b?.getTime() ?? null);
const daysAgo = (now: Date, days: number): Date => new Date(now.getTime() - days * 86_400_000);

/** The answers that close each question. "Not me" says no to both; a branch's Unlink speaks of the account's own record only. */
const CLOSES = {
  me: ["NOT_ME", "UNLINKED"],
  child: ["NOT_ME", "NOT_MINE"],
} as const satisfies Record<string, readonly PhoneAnswerKind[]>;
type Half = keyof typeof CLOSES;
/** The person's own "no": counted, and taken back by them. */
const OWN_NO = ["NOT_ME", "NOT_MINE"] as const satisfies readonly PhoneAnswerKind[];
const isOwnNo = (answer: AnswerRow): boolean => (OWN_NO as readonly PhoneAnswerKind[]).includes(answer.kind);

/**
 * Rule 6: whether this account's own answers close the question. An answer
 * closes it as the number stands: once the branch writes the number again
 * (changed and put back), it asks again — at most `PHONE_QUESTION.repeats` more
 * times in 30 days. An UNLINKED row (staff took the record off this login)
 * closes it the same way and is not the person's own "Not me".
 */
function isClosed(half: Half, record: { id: string; phoneWrittenAt: Date | null }, answers: readonly AnswerRow[], now: Date): boolean {
  const mine = answers.filter((answer) => answered(answer) === record.id && (CLOSES[half] as readonly PhoneAnswerKind[]).includes(answer.kind));
  if (mine.some((answer) => sameTime(answer.phoneWrittenAt, record.phoneWrittenAt))) return true;
  const recent = mine.filter((answer) => isOwnNo(answer) && answer.answeredAt > daysAgo(now, PHONE_QUESTION.repeatDays));
  return recent.length > PHONE_QUESTION.repeats;
}

/**
 * How a teacher's record can become this account's (D-GO3-6). Every class,
 * session, payment and payout names its teacher by `User` id, so:
 * - `membership` — nothing at the branch names them yet: the membership moves;
 * - `login` — they have a history: the login moves onto **them** instead, and
 *   no row is touched. Only for an account that is nobody yet, and a person who
 *   is nobody else's;
 * - null — neither: not offered. The branch adds them by email, or they ask to
 *   teach there (docs/05 entry 24).
 */
async function teacherWay(db: Db, account: Asker, record: RecordRow): Promise<"membership" | "login" | null> {
  if (await teacherHasNoHistory(db, record.centerId, record.userId)) return "membership";
  if (!(await accountIsBlank(db, account.id))) return null;
  if (await personReachesBeyond(db, record.userId, record.centerId)) return null;
  return (await db.studentProfile.count({ where: { userId: record.userId } })) === 0 ? "login" : null;
}

function question(
  kind: PhoneQuestion["kind"],
  record: RecordRow,
  more: Pick<PhoneQuestion, "forMe" | "forChild" | "childOfMine" | "movesLogin">,
): PhoneQuestion {
  // The record's own name; an old record without one shows its person's (rule 4 of CLAUDE.md).
  const named = record.firstName || record.lastName ? record : record.user;
  return {
    recordId: record.id,
    kind,
    centerId: record.centerId,
    branch: { name: record.center.name, nameEn: record.center.nameEn },
    workspace: record.center.kind === "PERSONAL",
    teacher: null,
    classes: [],
    teacherUserId: "teacherUserId" in record && typeof record.teacherUserId === "string" ? record.teacherUserId : null,
    person: {
      firstName: named.firstName ?? "",
      lastName: named.lastName ?? "",
      firstNameAr: named.firstNameAr,
      lastNameAr: named.lastNameAr,
    },
    personId: record.userId,
    phoneWrittenAt: record.phoneWrittenAt,
    ...more,
  };
}

type Asked = { questions: PhoneQuestion[]; undoable: { question: PhoneQuestion; answer: AnswerRow }[] };

/** Which of the two questions each student's record asks this account (rules 3 and 5), answers aside. */
async function studentQuestions(db: Db, account: Asker, records: readonly StudentRow[]): Promise<{ record: StudentRow; question: PhoneQuestion }[]> {
  if (records.length === 0) return [];
  const [asMe, asParent, own, links, rows] = await Promise.all([
    account.me ? asksAboutStudents(db, account) : false,
    account.child ? asksAboutChildren(db, account.id) : false,
    db.studentProfile.findMany({ where: { userId: account.id }, select: { centerId: true } }),
    db.familyLink.findMany({
      where: { parentUserId: account.id, studentUserId: { in: records.map((record) => record.userId) } },
      select: { studentUserId: true, status: true, source: true, revokedBy: true },
    }),
    db.familyAccess.findMany({
      where: { parentUserId: account.id, studentProfileId: { in: records.map((record) => record.id) } },
      select: { studentProfileId: true, ...ACCESS_COLUMNS },
    }),
  ]);
  const taken = new Set(own.map((record) => record.centerId));
  return records.flatMap((record) => {
    const row = rows.find((access) => access.studentProfileId === record.id);
    const link = links.find((family) => family.studentUserId === record.userId);
    const sees = Boolean(link && opensRecord(link, record, row));
    const unlinkedByOthers = link?.status === "REVOKED" && link.revokedBy !== account.id;
    // Once she said "My child", it is not her own.
    const forMe = asMe && !taken.has(record.centerId) && !(sees && saidMyChild(row));
    const forChild = asParent && !(link && seesAsked(link, record, row, record.teacherUserId ?? null)) && !row?.removedAt && !unlinkedByOthers;
    return forMe || forChild ? [{ record, question: question("student", record, { forMe, forChild, childOfMine: sees, movesLogin: false }) }] : [];
  });
}

const saidMyChild = (row: AccessRow | undefined): boolean => Boolean(row && (row.answeredAt || row.teacherWays.some((way) => way.answeredAt)));

/** Whether this link opens already what "My child" would: a teacher's number, their part; the branch's own, the whole record. */
function seesAsked(link: Parameters<typeof opensWhole>[0], record: Parameters<typeof opensWhole>[1], row: AccessRow | undefined, teacherUserId: string | null): boolean {
  return teacherUserId ? opensRecord(link, record, row) : opensWhole(link, record, row);
}

async function readQuestions(db: Db, userId: string, env: Env, now: Date): Promise<Asked> {
  const asked: Asked = { questions: [], undoable: [] };
  const account = await askerOf(db, userId, env);
  if (!account) return asked;
  const records = await recordsWith(db, account);
  if (records.students.length + records.teachers.length === 0) return asked;

  const [all, answers]: [{ record: RecordRow; question: PhoneQuestion }[], AnswerRow[]] = await Promise.all([
    studentQuestions(db, account, records.students),
    db.phoneAnswer.findMany({ where: { userId, phone: account.phone, undoneAt: null } }),
  ]);
  for (const record of account.me ? records.teachers : []) {
    const way = await teacherWay(db, account, record);
    if (way) all.push({ record, question: question("teacher", record, { forMe: true, forChild: false, childOfMine: false, movesLogin: way === "login" }) });
  }

  for (const { record, question: item } of all) {
    const halves = (["me", "child"] as const).filter((half) => (half === "me" ? item.forMe : item.forChild));
    const open = (rows: readonly AnswerRow[]) => halves.filter((half) => !isClosed(half, record, rows, now));
    const asks = open(answers);
    if (asks.length > 0) asked.questions.push({ ...item, forMe: asks.includes("me"), forChild: asks.includes("child") });
    if (asks.length === halves.length) continue;
    // Undo: only the person's own "no" of the last week that, taken back, asks again.
    const answer = answers.find(
      (row) =>
        isOwnNo(row) && answered(row) === record.id && row.answeredAt > daysAgo(now, PHONE_QUESTION.undoDays) &&
        open(answers.filter((other) => other !== row)).length > asks.length,
    );
    if (answer) asked.undoable.push({ question: item, answer });
  }
  return withTeachers(db, asked);
}

/** Names the teacher of each workspace, and of each private student, asked about — more reads, and only when there is one. */
async function withTeachers(db: Db, asked: Asked): Promise<Asked> {
  const all = [...asked.questions, ...asked.undoable.map((entry) => entry.question)];
  const workspaces = all.filter((item) => item.workspace);
  if (workspaces.length > 0) {
    const teachers = await workspaceTeachers(db, workspaces.map((item) => item.centerId));
    for (const item of workspaces) item.teacher = teachers.get(item.centerId) ?? null;
  }
  await Promise.all(all.filter((item) => item.teacherUserId).map((item) => nameTeacherAndClasses(db, item, item.teacherUserId!)));
  return asked;
}

/** Whoever is asked must see whose student it is: the teacher as this branch names them, and what the student is in. */
async function nameTeacherAndClasses(db: Db, item: PhoneQuestion, teacherUserId: string): Promise<void> {
  const { centerId, recordId, personId } = item;
  const session = sessionLabelSelect(centerId);
  const [teacher, enrolments, bookings] = await Promise.all([
    db.membership.findFirst({ where: scopedWhere(centerId, { userId: teacherUserId, role: "TEACHER" as const }), select: { ...PERSON_NAME_SELECT, user: { select: PERSON_NAME_SELECT } } }),
    db.enrollment.findMany({
      where: scopedWhere(centerId, { studentProfileId: recordId, status: "ACTIVE" as const, classGroup: { teacherId: teacherUserId } }),
      select: { classGroup: session.classGroup },
      orderBy: { enrolledAt: "asc" },
      take: CLASSES_NAMED,
    }),
    db.sessionBooking.findMany({
      where: scopedWhere(centerId, { studentId: personId, status: "CONFIRMED" as const, session: { teacherId: teacherUserId } }),
      select: { session: { select: session } },
      orderBy: { requestedAt: "desc" },
      take: CLASSES_NAMED,
    }),
  ]);
  item.teacher = teacher ? localPersonName(teacher, teacher.user) : null;
  item.classes = enrolments.length > 0 ? enrolments : bookings.map((booking) => booking.session);
}

/** How many classes a question names: enough to know the teacher by. */
const CLASSES_NAMED = 3;

/** Everything this account is asked right now — "is this you?" and "is this your child?". */
export async function openRecordQuestions(
  db: Db,
  userId: string,
  env: Env = process.env,
  now: Date = new Date(),
): Promise<PhoneQuestion[]> {
  return (await readQuestions(db, userId, env, now)).questions;
}

/** "Is this you?" alone (GO3): the records this account may take as its own. */
export async function openPhoneQuestions(
  db: Db,
  userId: string,
  env: Env = process.env,
  now: Date = new Date(),
): Promise<PhoneQuestion[]> {
  return (await openRecordQuestions(db, userId, env, now)).filter((item) => item.forMe);
}

/** A "Not me" or "Not mine" that can still be taken back (D-GO3-4). */
export type UndoableAnswer = { answerId: string; until: Date } & Pick<PhoneQuestion, "kind" | "branch" | "teacher" | "person">;

/** Account's list: what is asked, and the person's own "no" answers of the last 7 days. */
export async function phoneQuestionsForAccount(
  db: Db,
  userId: string,
  env: Env = process.env,
  now: Date = new Date(),
): Promise<{ questions: PhoneQuestion[]; undoable: UndoableAnswer[] }> {
  const { questions, undoable } = await readQuestions(db, userId, env, now);
  return {
    questions,
    undoable: undoable.map(({ question: item, answer }) => ({
      answerId: answer.id,
      until: new Date(answer.answeredAt.getTime() + PHONE_QUESTION.undoDays * 86_400_000),
      kind: item.kind,
      branch: item.branch,
      teacher: item.teacher,
      person: item.person,
    })),
  };
}

export type PhoneAnswerResult =
  /** `userId`: who the login is now — another person only when a teacher's history came along. */
  | { ok: true; userId: string; kind: PhoneQuestion["kind"] }
  /** The question is not open any more: answered, taken, or the branch changed the number. */
  | { ok: false; error: "gone" };

const GONE = { ok: false, error: "gone" } as const;

/** An answer's audit row: no centre, so no branch's trail holds it (D-GO3-7) — the branch's id is inside, for KayEdu. */
function writeAnswerRow(tx: Tx, userId: string, action: "yes" | "no" | "undo", item: Pick<PhoneQuestion, "kind" | "recordId" | "centerId">) {
  return writeAuditRow(tx, {
    centerId: null,
    actorUserId: userId,
    action: `person.phone.${action}`,
    entityType: item.kind === "student" ? "StudentProfile" : "Membership",
    entityId: item.recordId,
    after: { centerId: item.centerId },
  });
}

/**
 * Runs `write` on the question as it stands once both people and the record are
 * locked. A second tab, a second account, or a branch changing the number at the
 * same moment waits here, and then finds the question gone. The order is the
 * one `lib/db/student-phone.ts` takes too: the people, then the record.
 */
async function withQuestion<Refused = never>(
  db: PrismaClient,
  params: { userId: string; recordId: string },
  env: Env,
  now: Date,
  /** Which of the questions the answer is to: "is this you?", "is this your child?", or whichever is asked. */
  half: "forMe" | "forChild" | null,
  write: (tx: Tx, item: PhoneQuestion) => Promise<PhoneAnswerResult | Refused>,
): Promise<PhoneAnswerResult | Refused> {
  const find = async (from: Db) =>
    (await openRecordQuestions(from, params.userId, env, now)).find((item) => item.recordId === params.recordId && (half === null || item[half]));
  return db.$transaction(async (tx) => {
    const seen = await find(tx);
    if (!seen) return GONE;
    await lockUsers(tx, [params.userId, seen.personId]);
    if (seen.kind === "student") await tx.$queryRaw`SELECT "id" FROM "StudentProfile" WHERE "id" = ${seen.recordId} FOR UPDATE`;
    else await tx.$queryRaw`SELECT "id" FROM "Membership" WHERE "id" = ${seen.recordId} FOR UPDATE`;
    const item = await find(tx);
    return item && item.personId === seen.personId ? write(tx, item) : GONE;
  }, WRITE_TRANSACTION_OPTIONS);
}

/**
 * **That's me** (D-GO3-2): that branch's record moves to this account, the way
 * an accepted workspace invitation moves one (`lib/db/record-move.ts`). Its
 * classes, attendance and payments hang on the record and are not touched. The
 * person the branch had typed is removed once they hold nothing.
 */
export async function answerThatsMe(
  db: PrismaClient,
  params: { userId: string; recordId: string },
  env: Env = process.env,
  now: Date = new Date(),
): Promise<PhoneAnswerResult> {
  return withQuestion<never>(db, params, env, now, "forMe", async (tx, item) => {
    const { userId } = params;
    const move = { centerId: item.centerId, fromUserId: item.personId, toUserId: userId };
    if (item.kind === "student") {
      if (!(await moveStudentRecord(tx, { ...move, studentProfileId: item.recordId }, { actorUserId: userId }))) return GONE;
      // BUG3 (note 13): the first branch answered fills the study details the account left empty. A workspace is no centre: its record gives none.
      if (!item.workspace) await fillStudyFromRecords(tx, userId, [{ centerId: item.centerId, studentProfileId: item.recordId }]);
    } else if (item.movesLogin) {
      const [account, person] = await Promise.all([
        tx.user.findUniqueOrThrow({ where: { id: userId } }),
        tx.user.findUniqueOrThrow({ where: { id: item.personId } }),
      ]);
      if (!(await moveLogin(tx, account, person))) return GONE;
      await writeAnswerRow(tx, person.id, "yes", item);
      return { ok: true, userId: person.id, kind: item.kind };
    } else if (!(await moveTeacherRecord(tx, { ...move, membershipId: item.recordId }))) return GONE;
    await removeEmptiedPerson(tx, item.personId);
    await writeAnswerRow(tx, userId, "yes", item);
    return { ok: true, userId, kind: item.kind };
  });
}

export type MyChildResult = PhoneAnswerResult | { ok: false; error: "parentLimit" | "childLimit" };

/**
 * **My child** (GO3B, D-GO3B-10): this account becomes a parent who sees this
 * branch's record, and no other. The record stays where it is, on a person with
 * no login: the child can still answer "That's me" one day, and the parent goes
 * along (`moveFamily`). The limits are F3's — 2 places of this record (BUG3), 10
 * children. A child the parent had unlinked themself may be answered for again;
 * one KayEdu or a branch unlinked them from is not asked about. Audited
 * `family.link.create` at the branch, ids only.
 */
export async function answerMyChild(
  db: PrismaClient,
  params: { userId: string; recordId: string },
  env: Env = process.env,
  now: Date = new Date(),
): Promise<MyChildResult> {
  return withQuestion<{ ok: false; error: "parentLimit" | "childLimit" }>(db, params, env, now, "forChild", async (tx, item) => {
    const pair = { parentUserId: params.userId, studentUserId: item.personId };
    await lockStudent(tx, pair.studentUserId);
    await lockParent(tx, pair.parentUserId);
    const [record, link] = await Promise.all([
      familyRecord(tx, item.centerId, item.recordId),
      tx.familyLink.findUnique({ where: { parentUserId_studentUserId: pair }, select: { id: true, status: true, source: true, revokedBy: true } }),
    ]);
    // A code accepted, or the branch's own removal, while we waited for the locks.
    const row = record ? rowOf(record, pair.parentUserId) : undefined;
    const closed = row?.removedAt || (link?.status === "REVOKED" && link.revokedBy !== pair.parentUserId);
    if (!record || closed || (link && seesAsked(link, record, row, item.teacherUserId))) return GONE;
    // ADD7: a parent who sees one teacher's part has a place already.
    if (!(link && opensRecord(link, record, row)) && (await recordSlotsInUse(tx, record)) >= FAMILY_LIMITS.slotsPerStudent) return { ok: false, error: "parentLimit" };
    const linked = link?.status === "ACTIVE";
    if (!linked && (await tx.familyLink.count({ where: { parentUserId: pair.parentUserId, status: "ACTIVE" } })) >= FAMILY_LIMITS.childrenPerParent) {
      return { ok: false, error: "childLimit" };
    }
    const made = { status: "ACTIVE", source: "PARENT_PHONE", createdAt: now, accessSetAt: now } as const;
    const linkId = linked
      ? link.id
      : link
        ? (await tx.familyLink.update({ where: { id: link.id }, data: { ...made, invitationId: null, revokedAt: null, revokedBy: null, revokedReason: null }, select: { id: true } })).id
        : (await tx.familyLink.create({ data: { ...pair, ...made }, select: { id: true } })).id;
    if (item.teacherUserId) await openForParentOfTeacher(tx, record, pair.parentUserId, item.teacherUserId, { answeredAt: now });
    else await openForParent(tx, record, pair.parentUserId, { answeredAt: now });
    await writeAuditRow(tx, {
      centerId: item.centerId,
      actorUserId: pair.parentUserId,
      action: "family.link.create",
      entityType: "FamilyLink",
      entityId: linkId,
      after: { status: "ACTIVE", source: "PARENT_PHONE", studentProfileId: record.id, via: "myChild" },
    });
    return { ok: true, userId: pair.parentUserId, kind: "student" };
  });
}

/** **Not me** (D-GO3-4), and a parent's **Not mine** (D-GO3B-10): the branch keeps everything and is not told. */
export async function answerNotMe(
  db: PrismaClient,
  params: { userId: string; recordId: string },
  env: Env = process.env,
  now: Date = new Date(),
): Promise<PhoneAnswerResult> {
  return withQuestion<never>(db, params, env, now, null, async (tx, item) => {
    const { phone } = await tx.user.findUniqueOrThrow({ where: { id: params.userId }, select: { phone: true } });
    await tx.phoneAnswer.create({
      data: {
        userId: params.userId,
        centerId: item.centerId,
        ...(item.kind === "student" ? { studentProfileId: item.recordId } : { membershipId: item.recordId }),
        // What was asked is what is answered: "Not mine" leaves "is this you?" open, should they ever study.
        kind: item.forMe ? "NOT_ME" : "NOT_MINE",
        phone: phone!,
        phoneWrittenAt: item.phoneWrittenAt,
        answeredAt: now,
      },
    });
    // BUG8 (D-BUG8-4): an invitation to the same record, sent before workspaces asked, is answered with it.
    if (item.workspace) {
      await tx.workspaceInvitation.updateMany({
        where: scopedWhere(item.centerId, { studentProfileId: item.recordId, targetUserId: params.userId, status: "PENDING" as const }),
        data: { status: "DECLINED", respondedAt: now },
      });
    }
    await writeAnswerRow(tx, params.userId, "no", item);
    return { ok: true, userId: params.userId, kind: item.kind };
  });
}

/** Takes a "Not me" or "Not mine" back within 7 days (D-GO3-4): the question is asked again. */
export async function undoNotMe(
  db: PrismaClient,
  params: { userId: string; answerId: string },
  now: Date = new Date(),
): Promise<{ ok: true } | { ok: false; error: "tooLate" }> {
  return db.$transaction(async (tx) => {
    const own = { id: params.answerId, userId: params.userId, kind: { in: [...OWN_NO] }, undoneAt: null };
    const answer = await tx.phoneAnswer.findFirst({ where: own });
    const { count } = await tx.phoneAnswer.updateMany({
      where: { ...own, answeredAt: { gt: daysAgo(now, PHONE_QUESTION.undoDays) } },
      data: { undoneAt: now },
    });
    if (!answer || count !== 1) return { ok: false, error: "tooLate" } as const;
    await writeAnswerRow(tx, params.userId, "undo", {
      kind: answer.studentProfileId ? "student" : "teacher",
      recordId: answered(answer)!,
      centerId: answer.centerId,
    });
    return { ok: true } as const;
  }, WRITE_TRANSACTION_OPTIONS);
}

/** What Account says beside "I also study at a center" (D-GO3-8): the line is there for a parent, whatever is on record. */
export type AlsoStudies = "hidden" | "off" | "on";

export async function alsoStudiesState(
  db: Db,
  account: { id: string; signupIntent: SignupIntent | null; alsoStudiesAt: Date | null },
  env: Env = process.env,
): Promise<AlsoStudies> {
  if (!signupPhoneAutoLinkEnabled(env)) return "hidden";
  if (await asksAboutStudents(db, { ...account, alsoStudiesAt: null })) return "hidden";
  return account.alsoStudiesAt ? "on" : "off";
}

// ── The bell (D-GO3-2) — computed on read (rule 12 of CLAUDE.md) ─────────────

const FOUND = "PHONE_RECORD_FOUND" as const;
const noticeKey = (item: PhoneQuestion): string => dedupeKeys.phoneRecord(item.recordId, item.phoneWrittenAt);

/**
 * One notice per open question, each time its branch wrote the number — and,
 * like the question itself (rule 6), never more than three about one record in
 * 30 days, so a branch changing a number back and forth does not ring.
 */
export async function syncPhoneRecordNotices(db: Db, userId: string, questions: readonly PhoneQuestion[], now: Date): Promise<number> {
  if (questions.length === 0) return 0;
  const existing = await db.notification.findMany({ where: { userId, kind: FOUND }, select: { dedupeKey: true, payload: true, createdAt: true } });
  const known = new Set(existing.map((notice) => notice.dedupeKey));
  const since = daysAgo(now, PHONE_QUESTION.repeatDays);
  const recentAbout = (recordId: string) =>
    existing.filter((notice) => notice.createdAt > since && (notice.payload as { recordId?: string }).recordId === recordId).length;
  const fresh = questions.filter((item) => !known.has(noticeKey(item)) && recentAbout(item.recordId) <= PHONE_QUESTION.repeats);
  return notify(
    db as Tx,
    fresh.map((item) => ({ userId, kind: FOUND, centerId: item.centerId, payload: { recordId: item.recordId }, dedupeKey: noticeKey(item) })),
  );
}

/** The read-time re-check: a notice whose question is no longer asked is hidden, never deleted. */
export async function hiddenPhoneRecordNoticeIds(
  db: Db,
  userId: string,
  questions: readonly PhoneQuestion[],
  options: { unreadOnly?: boolean } = {},
): Promise<string[]> {
  const live = new Set(questions.map(noticeKey));
  const notices = await db.notification.findMany({
    where: { userId, kind: FOUND, ...(options.unreadOnly ? { readAt: null } : {}) },
    select: { id: true, dedupeKey: true },
  });
  return notices.filter((notice) => !live.has(notice.dedupeKey)).map((notice) => notice.id);
}
