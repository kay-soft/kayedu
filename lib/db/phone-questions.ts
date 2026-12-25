import type { Prisma, PrismaClient, SignupIntent } from "@prisma/client";

// Relative imports on purpose — `npm run check:phone-match` runs this module
// outside the Next.js runtime (the lib/money.ts reasoning).
import { signupPhoneAutoLinkEnabled } from "../auth/auth-config.ts";
import { phoneVerificationOn } from "../auth/phone-verification.ts";
import { PHONE_QUESTION } from "../limits.ts";
import { dedupeKeys } from "../notifications/kinds.ts";
import { accountIsBlank, moveLogin, personReachesBeyond } from "./account-link.ts";
import { writeAuditRow } from "./audit-row.ts";
import { notify } from "./notifications.ts";
import { lastReleaseOf, writtenSince } from "./phone-release.ts";
import { ACCESSIBLE_CENTER } from "./platform.ts";
import { lockUsers, moveStudentRecord, moveTeacherRecord, removeEmptiedPerson, teacherHasNoHistory } from "./record-move.ts";
import { WRITE_TRANSACTION_OPTIONS } from "./session-lifecycle.ts";

/**
 * **"Is this you?" (GO3, D-GO3) — one account, many centres, joined by its
 * owner's phone.** Every branch keeps its own record of a person. Once an
 * account's phone is confirmed (GO2; with verification off, as typed), each
 * branch that wrote that number on a record is one question for that account:
 * **That's me** or **Not me**. Until "That's me" nothing opens, and nothing but
 * the branch's name and the name on its record is shown. The rules, here and
 * nowhere else:
 *
 * 1. **What counts is the number on that branch's own record** (D-GO3-3) —
 *    `StudentProfile.phone`, or `Membership.phone` of a TEACHER — never the
 *    phone of the `User` behind it, never `parentPhone`, never a staff
 *    membership (they join by invitation), never a workspace. So a branch that
 *    types its own number on a person another branch also holds is offered its
 *    own record back, and never the other branch's.
 * 2. **Only a record nobody has signed in to.** One that belongs to a login is
 *    never offered to anyone else.
 * 3. At one branch an account takes one record of a kind.
 * 4. A number KayEdu released (GO2) counts only as written after the release.
 * 5. **A parent is not asked about a student's record** (D-GO3-8,
 *    `asksAboutStudents`). Teacher records are not affected.
 * 6. "Not me" closes it for that account until the branch writes the number
 *    again, and after two more times in 30 days for good (`isClosed`).
 *
 * The questions are **computed on read** and never stored; only the answers are
 * (`PhoneAnswer`). `SIGNUP_PHONE_AUTOLINK` off = no questions at all.
 */

type Tx = Prisma.TransactionClient;
type Db = PrismaClient | Tx;
type Env = Record<string, string | undefined>;

export type PhoneQuestion = {
  recordId: string;
  kind: "student" | "teacher";
  centerId: string;
  branch: { name: string; nameEn: string | null };
  /** The name on that branch's record. */
  person: { firstName: string; lastName: string; firstNameAr: string | null; lastNameAr: string | null };
  /** The record belongs to a child this account is a parent of: asked about once more. */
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
  center: { select: { name: true, nameEn: true } },
} as const;
type RecordRow = Prisma.StudentProfileGetPayload<{ select: typeof RECORD_SELECT }>;
type AnswerRow = Prisma.PhoneAnswerGetPayload<object>;

type Asker = { id: string; phone: string; signupIntent: SignupIntent | null; alsoStudiesAt: Date | null };

/** The account, when it is one that is asked anything: a login with a phone that counts. */
async function askerOf(db: Db, userId: string, env: Env): Promise<Asker | null> {
  if (!signupPhoneAutoLinkEnabled(env)) return null;
  const user = await db.user.findUnique({
    where: { id: userId },
    select: {
      id: true, authId: true, phone: true, phoneConfirmedAt: true, signupIntent: true, alsoStudiesAt: true,
      isPlatformAdmin: true, bannedAt: true,
    },
  });
  if (!user?.authId || !user.phone || user.isPlatformAdmin || user.bannedAt) return null;
  if (phoneVerificationOn(env) && !user.phoneConfirmedAt) return null;
  return { id: user.id, phone: user.phone, signupIntent: user.signupIntent, alsoStudiesAt: user.alsoStudiesAt };
}

/**
 * D-GO3-8: whether this account is asked about **student** records. A parent's
 * phone is often written as the child's, and "That's me" would make the mother
 * her child. So not an account that joined as PARENT, nor one linked to a child
 * that did not join as a student — unless it has a student record of its own, or
 * said "I also study at a center" (`alsoStudiesAt`). The sign-up answer grants
 * nothing here: it only hides a question.
 */
async function asksAboutStudents(db: Db, account: Omit<Asker, "phone">): Promise<boolean> {
  if (account.alsoStudiesAt) return true;
  const [own, children] = await Promise.all([
    db.studentProfile.count({ where: { userId: account.id } }),
    db.familyLink.count({ where: { parentUserId: account.id, status: "ACTIVE" } }),
  ]);
  if (own > 0) return true;
  if (account.signupIntent === "PARENT") return false;
  return children === 0 || account.signupIntent === "STUDENT";
}

/** Rules 1–4: the records this number is written on, whoever is or is not asked about them. */
async function recordsWith(db: Db, account: Asker): Promise<{ students: RecordRow[]; teachers: RecordRow[] }> {
  const holds = { phone: account.phone, active: true, user: { authId: null, isPlatformAdmin: false } };
  const [students, teachers] = await Promise.all([
    db.studentProfile.findMany({
      where: { ...holds, center: { ...ACCESSIBLE_CENTER, studentProfiles: { none: { userId: account.id } } } },
      select: RECORD_SELECT,
      orderBy: { createdAt: "asc" },
    }),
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
  ]);
  if (students.length + teachers.length === 0) return { students, teachers };
  // Rule 4, on the few rows left.
  const since = writtenSince(await lastReleaseOf(db, account.phone));
  const counts = (record: RecordRow) => !since || (record.phoneWrittenAt !== null && record.phoneWrittenAt > since.gt);
  return { students: students.filter(counts), teachers: teachers.filter(counts) };
}

const answered = (answer: AnswerRow): string | null => answer.studentProfileId ?? answer.membershipId;
const sameTime = (a: Date | null, b: Date | null): boolean => (a?.getTime() ?? null) === (b?.getTime() ?? null);
const daysAgo = (now: Date, days: number): Date => new Date(now.getTime() - days * 86_400_000);

/**
 * Rule 6: whether this account's own answers close the question. An answer
 * closes it as the number stands: once the branch writes the number again
 * (changed and put back), it asks again — at most `PHONE_QUESTION.repeats` more
 * times in 30 days. An UNLINKED row (staff took the record off this login)
 * closes it the same way and is not the person's own "Not me".
 */
function isClosed(record: { id: string; phoneWrittenAt: Date | null }, answers: readonly AnswerRow[], now: Date): boolean {
  const mine = answers.filter((answer) => answered(answer) === record.id);
  if (mine.some((answer) => sameTime(answer.phoneWrittenAt, record.phoneWrittenAt))) return true;
  const recent = mine.filter((answer) => answer.kind === "NOT_ME" && answer.answeredAt > daysAgo(now, PHONE_QUESTION.repeatDays));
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

function question(kind: PhoneQuestion["kind"], record: RecordRow, more: Pick<PhoneQuestion, "childOfMine" | "movesLogin">): PhoneQuestion {
  // The record's own name; an old record without one shows its person's (rule 4 of CLAUDE.md).
  const named = record.firstName || record.lastName ? record : record.user;
  return {
    recordId: record.id,
    kind,
    centerId: record.centerId,
    branch: record.center,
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

async function readQuestions(db: Db, userId: string, env: Env, now: Date): Promise<Asked> {
  const nothing: Asked = { questions: [], undoable: [] };
  const account = await askerOf(db, userId, env);
  if (!account) return nothing;
  const records = await recordsWith(db, account);
  if (records.students.length + records.teachers.length === 0) return nothing;

  const [students, answers] = await Promise.all([
    records.students.length > 0 ? asksAboutStudents(db, account) : false,
    db.phoneAnswer.findMany({ where: { userId, phone: account.phone, undoneAt: null } }),
  ]);
  const mine = students
    ? await db.familyLink.findMany({
        where: { parentUserId: userId, status: "ACTIVE", studentUserId: { in: records.students.map((record) => record.userId) } },
        select: { studentUserId: true },
      })
    : [];
  const children = new Set(mine.map((link) => link.studentUserId));

  const all: { record: RecordRow; question: PhoneQuestion }[] = [];
  for (const record of students ? records.students : []) {
    all.push({ record, question: question("student", record, { childOfMine: children.has(record.userId), movesLogin: false }) });
  }
  for (const record of records.teachers) {
    const way = await teacherWay(db, account, record);
    if (way) all.push({ record, question: question("teacher", record, { childOfMine: false, movesLogin: way === "login" }) });
  }

  const asked: Asked = { questions: [], undoable: [] };
  for (const { record, question: item } of all) {
    if (!isClosed(record, answers, now)) {
      asked.questions.push(item);
      continue;
    }
    // Undo: only a "Not me" given in the last week that, taken back, asks again.
    const answer = answers.find(
      (row) =>
        row.kind === "NOT_ME" && answered(row) === record.id && row.answeredAt > daysAgo(now, PHONE_QUESTION.undoDays) &&
        !isClosed(record, answers.filter((other) => other !== row), now),
    );
    if (answer) asked.undoable.push({ question: item, answer });
  }
  return asked;
}

/** What this account is asked right now. */
export async function openPhoneQuestions(
  db: Db,
  userId: string,
  env: Env = process.env,
  now: Date = new Date(),
): Promise<PhoneQuestion[]> {
  return (await readQuestions(db, userId, env, now)).questions;
}

/** A "Not me" that can still be taken back (D-GO3-4). */
export type UndoableAnswer = { answerId: string; until: Date } & Pick<PhoneQuestion, "kind" | "branch" | "person">;

/** Account's list: what is asked, and the "Not me" answers of the last 7 days. */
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
async function withQuestion(
  db: PrismaClient,
  params: { userId: string; recordId: string },
  env: Env,
  now: Date,
  write: (tx: Tx, item: PhoneQuestion) => Promise<PhoneAnswerResult>,
): Promise<PhoneAnswerResult> {
  const find = async (from: Db) =>
    (await openPhoneQuestions(from, params.userId, env, now)).find((item) => item.recordId === params.recordId);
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
  return withQuestion(db, params, env, now, async (tx, item) => {
    const { userId } = params;
    const move = { centerId: item.centerId, fromUserId: item.personId, toUserId: userId };
    if (item.kind === "student") {
      if (!(await moveStudentRecord(tx, { ...move, studentProfileId: item.recordId }, { actorUserId: userId }))) return GONE;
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

/** **Not me** (D-GO3-4): the branch keeps everything and is not told. */
export async function answerNotMe(
  db: PrismaClient,
  params: { userId: string; recordId: string },
  env: Env = process.env,
  now: Date = new Date(),
): Promise<PhoneAnswerResult> {
  return withQuestion(db, params, env, now, async (tx, item) => {
    const { phone } = await tx.user.findUniqueOrThrow({ where: { id: params.userId }, select: { phone: true } });
    await tx.phoneAnswer.create({
      data: {
        userId: params.userId,
        centerId: item.centerId,
        ...(item.kind === "student" ? { studentProfileId: item.recordId } : { membershipId: item.recordId }),
        kind: "NOT_ME",
        phone: phone!,
        phoneWrittenAt: item.phoneWrittenAt,
        answeredAt: now,
      },
    });
    await writeAnswerRow(tx, params.userId, "no", item);
    return { ok: true, userId: params.userId, kind: item.kind };
  });
}

/** Takes a "Not me" back within 7 days (D-GO3-4): the question is asked again. */
export async function undoNotMe(
  db: PrismaClient,
  params: { userId: string; answerId: string },
  now: Date = new Date(),
): Promise<{ ok: true } | { ok: false; error: "tooLate" }> {
  return db.$transaction(async (tx) => {
    const own = { id: params.answerId, userId: params.userId, kind: "NOT_ME" as const, undoneAt: null };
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
