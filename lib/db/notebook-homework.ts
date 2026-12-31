import { Prisma, type PrismaClient, type SessionKind, type SessionStatus } from "@prisma/client";

// Relative imports on purpose — `npm run check:homework` runs this module
// outside the Next.js runtime.
import { attendanceDisplay } from "../attendance-rules.ts";
import { expectedAt } from "../expected-at.ts";
import {
  hasNotebook,
  normalizeNotebookText,
  notebookCheckState,
  notebookCounts,
  notebookIsGiven,
  notebookLastDay,
  notebookTextLock,
  type NotebookCheckState,
  type NotebookCounts,
  type NotebookMark,
  type NotebookTextLock,
} from "../notebook-homework.ts";
import { localPersonName, PERSON_NAME_SELECT, type PersonNameFields } from "../person-name.ts";
import { dateKey, DEFAULT_TIMEZONE, startOfSessionDay } from "../scheduling.ts";
import { sessionLabelSelect, type SessionLabelSource } from "../session-label.ts";
import { assistantMayAt } from "./assistant-acting.ts";
import { writeAuditRow } from "./audit-row.ts";
import { notifyNotebookNotDone } from "./parent-notices.ts";
import { WRITE_TRANSACTION_OPTIONS } from "./session-lifecycle.ts";
import { sessionPartSql, type RecordPart } from "./record-part.ts";
import { NOT_MOVED_SESSION } from "./slot-conflicts.ts";
import { scopedWhere } from "./tenant-scope.ts";
import { resolveWorkspaceAccess, workspaceCan } from "./workspaces.ts";

/**
 * **Notebook homework** (ADD1, D-ADD1-1 … -9) — "Pages 20 to 25", said at the
 * end of a class session and checked at the start of the next. The one module
 * that writes it, and the one that reads it.
 *
 * - **Given** in a class's regular session (`NotebookHomework`, one per
 *   session). **Checked** in the class's next regular session that is neither
 *   cancelled nor moved — worked out here, both ways (`sessionBefore` and the
 *   student read's "due"), never stored: a next session that is cancelled,
 *   moved or added changes the answer by itself.
 * - **Who writes the text**: the giving session's own teacher, or their
 *   assistant with `assessments.manage` (the Co-teacher preset). **Who ticks**:
 *   the same two for the session that checks it, and branch staff with
 *   `homework.check` — asked by the action, with the branch's own data window
 *   (rule 9) handed down as `floor`.
 * - **Free**: no premium is asked, at a branch or in a private workspace. An
 *   archived workspace takes no write, as everywhere. (An assistant exists only
 *   while the teacher is premium.)
 * - **No row = not checked.** It is never read, counted or shown as "Not done".
 * - It writes no attendance, no money and no score. The student hears nothing;
 *   a tick of Not done tells their parents (ADD2, D-ADD2-5).
 */

type Db = PrismaClient | Prisma.TransactionClient;

const CANCELLED: SessionStatus = "CANCELLED";
const REGULAR: SessionKind = "REGULAR";
const ACTIVE = "ACTIVE" as const;

export type NotebookActor =
  /** The session's own teacher — at a branch (an ACTIVE TEACHER there, resolved by the caller) or the workspace's owner. */
  | { kind: "TEACHER"; userId: string }
  /** An assistant acting for `teacherUserId` (rule 14), inside the assistant's own window there. */
  | { kind: "ASSISTANT"; userId: string; teacherUserId: string; floor: Date | null }
  /** Branch staff whose `homework.check` the action has checked. Ticks only, inside the branch's data window. */
  | { kind: "STAFF"; userId: string; floor: Date | null };

export type NotebookError = "notFound" | "forbidden" | "workspaceArchived" | "tooLong" | "changed" | "tooEarly" | NotebookTextLock;

const SESSION_SELECT = {
  id: true,
  classGroupId: true,
  kind: true,
  teacherId: true,
  date: true,
  startTime: true,
  status: true,
  rescheduledToId: true,
  closedAt: true,
  timezone: true,
  center: { select: { kind: true, settings: { select: { timezone: true } } } },
} satisfies Prisma.SessionSelect;

type SessionRow = Prisma.SessionGetPayload<{ select: typeof SESSION_SELECT }>;

const zoneOf = (session: SessionRow) => session.center.settings?.timezone ?? DEFAULT_TIMEZONE;

function sessionAt(db: Db, centerId: string, sessionId: string): Promise<SessionRow | null> {
  return db.session.findFirst({ where: scopedWhere(centerId, { id: sessionId }), select: SESSION_SELECT });
}

/** The class's regular session just before this one that took place: not cancelled, not moved away. */
function sessionBefore(db: Db, centerId: string, session: { classGroupId: string | null; date: Date; startTime: string }): Promise<SessionRow | null> {
  return db.session.findFirst({
    where: scopedWhere(centerId, {
      classGroupId: session.classGroupId,
      kind: REGULAR,
      status: { not: CANCELLED },
      ...NOT_MOVED_SESSION,
      OR: [{ date: { lt: session.date } }, { date: session.date, startTime: { lt: session.startTime } }],
    }),
    orderBy: [{ date: "desc" }, { startTime: "desc" }],
    select: SESSION_SELECT,
  });
}

/** Whose authority the write stands on, or why it is refused. Inside the transaction. */
async function authorize(
  tx: Prisma.TransactionClient,
  centerId: string,
  session: SessionRow,
  actor: NotebookActor,
  now: Date,
): Promise<"notFound" | "forbidden" | "workspaceArchived" | null> {
  const workspace = session.center.kind === "PERSONAL";
  // Nothing older than what the actor may read (rule 9, D-W19).
  if (actor.kind !== "TEACHER" && actor.floor && session.date.getTime() < actor.floor.getTime()) return "notFound";
  // A workspace has no staff.
  if (actor.kind === "STAFF") return workspace ? "forbidden" : null;
  const teacherUserId = actor.kind === "TEACHER" ? actor.userId : actor.teacherUserId;
  // Another teacher's session is not found.
  if (session.teacherId !== teacherUserId) return "notFound";
  if (
    actor.kind === "ASSISTANT" &&
    !(await assistantMayAt(tx, { assistantUserId: actor.userId, teacherUserId, centerId, permission: "assessments.manage", now }))
  ) {
    return "forbidden";
  }
  if (!workspace) return null;
  const access = await resolveWorkspaceAccess(tx, teacherUserId, centerId);
  if (!access || !workspaceCan({ workspace: access }, "workspace.sessions.manage")) return "forbidden";
  return access.archivedAt ? "workspaceArchived" : null;
}

const onBehalfOf = (actor: NotebookActor) => (actor.kind === "ASSISTANT" ? actor.teacherUserId : null);

// ── Giving it ───────────────────────────────────────────────────────────────

export type SetNotebookResult = { ok: true; changed: boolean } | { ok: false; error: NotebookError };

/**
 * Writes, changes or takes back (empty) the homework of one session. `centerId`
 * is the caller's resolved branch or workspace, never a posted id taken on
 * trust. One transaction: the session's row, then the homework's, locked — so a
 * tick and a change of the text can never pass each other.
 */
export async function setNotebookHomework(
  db: PrismaClient,
  input: { centerId: string; sessionId: string; actor: Exclude<NotebookActor, { kind: "STAFF" }>; text: string | null; now?: Date },
): Promise<SetNotebookResult> {
  const now = input.now ?? new Date();
  const normalized = normalizeNotebookText(input.text);
  if (!normalized.ok) return { ok: false, error: normalized.error };
  const { centerId, sessionId, actor } = input;
  const { text } = normalized;

  return db.$transaction(async (tx): Promise<SetNotebookResult> => {
    await tx.$queryRaw`SELECT "id" FROM "Session" WHERE "id" = ${sessionId} AND "centerId" = ${centerId} FOR UPDATE`;
    const session = await sessionAt(tx, centerId, sessionId);
    if (!session) return { ok: false, error: "notFound" };
    const refused = await authorize(tx, centerId, session, actor, now);
    if (refused) return { ok: false, error: refused };

    await tx.$queryRaw`SELECT "id" FROM "NotebookHomework" WHERE "sessionId" = ${sessionId} AND "centerId" = ${centerId} FOR UPDATE`;
    const existing = await tx.notebookHomework.findFirst({
      where: scopedWhere(centerId, { sessionId }),
      select: { id: true, text: true, _count: { select: { marks: true } } },
    });
    const lock = notebookTextLock(session, zoneOf(session), (existing?._count.marks ?? 0) > 0, now);
    if (lock) return { ok: false, error: lock };
    if ((existing?.text ?? null) === text) return { ok: true, changed: false };

    if (text === null) await tx.notebookHomework.deleteMany({ where: scopedWhere(centerId, { sessionId }) });
    else if (existing) {
      await tx.notebookHomework.updateMany({ where: scopedWhere(centerId, { sessionId }), data: { text, givenBy: actor.userId, givenAt: now } });
    } else {
      await tx.notebookHomework.create({ data: { centerId, sessionId, text, givenBy: actor.userId, givenAt: now } });
    }
    await writeAuditRow(tx, {
      centerId,
      actorUserId: actor.userId,
      onBehalfOfUserId: onBehalfOf(actor),
      action: "homework.notebook.give",
      entityType: "Session",
      entityId: sessionId,
      // D-20: whether there was one, and how long it is now — never the text.
      before: { hadHomework: existing !== null },
      after: { hasHomework: text !== null, length: text?.length ?? 0 },
    });
    return { ok: true, changed: true };
  }, WRITE_TRANSACTION_OPTIONS);
}

/** The homework goes with a session that is moved (`rescheduleSession`'s own transaction). */
export async function moveNotebookHomework(tx: Prisma.TransactionClient, centerId: string, fromSessionId: string, toSessionId: string): Promise<void> {
  await tx.notebookHomework.updateMany({ where: scopedWhere(centerId, { sessionId: fromSessionId }), data: { sessionId: toSessionId } });
}

/** What the session's page shows of the homework given in it. Null on a session that gives none (one-time, revision, exam). */
export type GivenHomework = {
  text: string | null;
  lock: NotebookTextLock | null;
  /** Its session has begun: the students see it. */
  begun: boolean;
  /** The last day it can be written or changed. */
  lastDay: Date;
};

export async function givenHomework(db: Db, centerId: string, sessionId: string, now: Date): Promise<GivenHomework | null> {
  return (await givenHomeworkBySession(db, centerId, [sessionId], now)).get(sessionId) ?? null;
}

/** The same for a class's list of sessions (the assistant's class page). A session that gives none is left out. */
export async function givenHomeworkBySession(db: Db, centerId: string, sessionIds: readonly string[], now: Date): Promise<Map<string, GivenHomework>> {
  if (sessionIds.length === 0) return new Map();
  const sessions = await db.session.findMany({
    where: scopedWhere(centerId, { id: { in: [...sessionIds] } }),
    select: { ...SESSION_SELECT, notebookHomework: { select: { text: true, _count: { select: { marks: true } } } } },
  });
  return new Map(
    sessions.filter(hasNotebook).map((session) => [
      session.id,
      {
        text: session.notebookHomework?.text ?? null,
        lock: notebookTextLock(session, zoneOf(session), (session.notebookHomework?._count.marks ?? 0) > 0, now),
        begun: notebookIsGiven(session, zoneOf(session), now),
        lastDay: notebookLastDay(session),
      },
    ]),
  );
}

// ── Checking it ─────────────────────────────────────────────────────────────

export type NotebookStudent = PersonNameFields & {
  studentProfileId: string;
  /** Marked Absent in the session that gave it. Still in the list, and can be ticked. */
  wasAbsent: boolean;
  /** Null = not checked. */
  mark: NotebookMark | null;
};

export type HomeworkToCheck = {
  homeworkId: string;
  text: string;
  /** The session it was given in. */
  given: { date: Date; startTime: string };
  state: NotebookCheckState;
  /** The day it can be checked from: the checking session's own. */
  opensOn: Date;
  students: NotebookStudent[];
  counts: NotebookCounts;
};

const LISTED_SELECT = {
  status: true,
  activeSince: true,
  studentProfile: { select: { id: true, ...PERSON_NAME_SELECT, user: { select: PERSON_NAME_SELECT } } },
} satisfies Prisma.EnrollmentSelect;

/**
 * Who the homework is for: the class's students expected at the session that
 * gave it (`expectedAt`, the one roster rule) and still in the class. Whoever
 * joined later, or left since, is not listed.
 */
async function listed(db: Db, centerId: string, giving: SessionRow) {
  const rows = await db.enrollment.findMany({
    where: scopedWhere(centerId, { classGroupId: giving.classGroupId!, status: ACTIVE, studentProfile: { active: true } }),
    select: LISTED_SELECT,
  });
  const zone = giving.timezone ?? zoneOf(giving);
  return rows.filter((row) => expectedAt(row, giving, zone)).map((row) => row.studentProfile);
}

/**
 * **Homework from last time**, for the session that checks it: null when the
 * class's session before gave none, when this one is not a class's regular
 * session that takes place, or when the giving one is older than `floor`.
 */
export async function homeworkToCheck(
  db: Db,
  centerId: string,
  sessionId: string,
  options: { floor: Date | null; now: Date },
): Promise<HomeworkToCheck | null> {
  const session = await sessionAt(db, centerId, sessionId);
  if (!session || !hasNotebook(session) || session.status === CANCELLED || session.rescheduledToId !== null) return null;
  const giving = await sessionBefore(db, centerId, session);
  return giving && toCheck(db, centerId, session, giving, options);
}

async function toCheck(
  db: Db,
  centerId: string,
  session: SessionRow,
  giving: SessionRow,
  { floor, now }: { floor: Date | null; now: Date },
): Promise<HomeworkToCheck | null> {
  if (floor && giving.date.getTime() < floor.getTime()) return null;
  // Written ahead, for a session that has not begun: not given yet.
  if (!notebookIsGiven(giving, zoneOf(giving), now)) return null;
  const homework = await db.notebookHomework.findFirst({
    where: scopedWhere(centerId, { sessionId: giving.id }),
    select: { id: true, text: true, marks: { select: { studentProfileId: true, status: true } } },
  });
  if (!homework) return null;
  const [profiles, absences] = await Promise.all([listed(db, centerId, giving), absentAt(db, centerId, giving)]);
  const marks = new Map(homework.marks.map((row) => [row.studentProfileId, row.status]));
  const students = profiles.map((profile) => ({
    ...localPersonName(profile, profile.user),
    studentProfileId: profile.id,
    wasAbsent: absences.has(profile.id),
    mark: marks.get(profile.id) ?? null,
  }));
  return {
    homeworkId: homework.id,
    text: homework.text,
    given: { date: giving.date, startTime: giving.startTime },
    state: notebookCheckState(session, zoneOf(session), now),
    opensOn: session.date,
    students,
    counts: notebookCounts(students.map((student) => student.mark)),
  };
}

/** Who was Absent there — never a live session's "not arrived", nor a drop-in who did not come (T5). */
async function absentAt(db: Db, centerId: string, session: SessionRow): Promise<Set<string>> {
  const rows = await db.sessionAttendee.findMany({
    where: scopedWhere(centerId, { sessionId: session.id, attendanceStatus: "ABSENT" as const, studentProfileId: { not: null } }),
    select: { studentProfileId: true, attendanceStatus: true, isDropIn: true },
  });
  return new Set(rows.flatMap((row) => (attendanceDisplay(row, session.closedAt !== null) === "ABSENT" ? [row.studentProfileId!] : [])));
}

/** One change: what this person chose, and what the row said when they chose it. Null = not checked. */
export type NotebookChange = { studentProfileId: string; mark: NotebookMark | null; was: NotebookMark | null };

export type CheckNotebookResult =
  | {
      ok: true;
      saved: number;
      /** Ticked by someone else since this list was read: left as they are. */
      conflicts: string[];
      /** Not in the list any more. */
      gone: string[];
      /** Every tick as it stands now. */
      marks: Record<string, NotebookMark>;
    }
  | { ok: false; error: NotebookError };

/**
 * One save for the whole list. Only what this person changed is sent, so two
 * people ticking at once both keep their work; where both changed the same
 * student, the second is told and the first tick stays. The homework's row is
 * locked, and everything is asked again inside the transaction.
 */
export async function checkNotebookHomework(
  db: PrismaClient,
  input: { centerId: string; sessionId: string; homeworkId: string; actor: NotebookActor; changes: readonly NotebookChange[]; now?: Date },
): Promise<CheckNotebookResult> {
  const now = input.now ?? new Date();
  const { centerId, sessionId, homeworkId, actor } = input;

  return db.$transaction(async (tx): Promise<CheckNotebookResult> => {
    await tx.$queryRaw`SELECT "id" FROM "NotebookHomework" WHERE "id" = ${homeworkId} AND "centerId" = ${centerId} FOR UPDATE`;
    const session = await sessionAt(tx, centerId, sessionId);
    if (!session || !hasNotebook(session)) return { ok: false, error: "notFound" };
    const refused = await authorize(tx, centerId, session, actor, now);
    if (refused) return { ok: false, error: refused };
    const floor = actor.kind === "TEACHER" ? null : actor.floor;
    const homework = await homeworkToCheck(tx, centerId, sessionId, { floor, now });
    // Another session is the next one now, or the homework was taken back.
    if (!homework || homework.homeworkId !== homeworkId) return { ok: false, error: "changed" };
    if (homework.state !== "open") return { ok: false, error: homework.state };

    const current = new Map(homework.students.map((student) => [student.studentProfileId, student.mark]));
    const conflicts: string[] = [];
    const gone: string[] = [];
    const write = new Map<string, NotebookMark | null>();
    for (const change of input.changes) {
      const id = change.studentProfileId;
      const mark = current.get(id);
      if (mark === undefined) gone.push(id);
      else if (mark === change.mark) write.delete(id);
      else if (mark !== change.was) conflicts.push(id);
      else write.set(id, change.mark);
    }

    if (write.size > 0) {
      // One statement for a value, however many students: a class of 40 is one press.
      await tx.notebookHomeworkMark.deleteMany({ where: scopedWhere(centerId, { homeworkId, studentProfileId: { in: [...write.keys()] } }) });
      const rows = [...write].flatMap(([studentProfileId, status]) =>
        status ? [{ centerId, homeworkId, studentProfileId, status, markedBy: actor.userId, markedAt: now }] : [],
      );
      if (rows.length > 0) await tx.notebookHomeworkMark.createMany({ data: rows });
      const missing = rows.filter((row) => row.status === "NOT_DONE").map((row) => row.studentProfileId);
      await notifyNotebookNotDone(tx, { centerId, homeworkId, studentProfileIds: missing }, now);
      for (const [id, mark] of write) current.set(id, mark);
      const { done, partly, notDone } = notebookCounts(current.values());
      await writeAuditRow(tx, {
        centerId,
        actorUserId: actor.userId,
        onBehalfOfUserId: onBehalfOf(actor),
        action: "homework.notebook.check",
        entityType: "Session",
        entityId: sessionId,
        // Counts only: never a student, never the text.
        after: { students: write.size, done, partly, notDone },
      });
    }
    return {
      ok: true,
      saved: write.size,
      conflicts,
      gone,
      marks: Object.fromEntries([...current].flatMap(([id, mark]) => (mark ? [[id, mark]] : []))),
    };
  }, WRITE_TRANSACTION_OPTIONS);
}

// ── Before this session (the teacher's own page) ────────────────────────────

export type BeforeSession = {
  homework: { text: string; counts: NotebookCounts; listed: number } | null;
  /** The last online homework of the class that closed since the session before, and who did not do it. */
  online: { assessmentId: string; title: string; missing: PersonNameFields[] } | null;
  absent: PersonNameFields[];
  essays: number;
};

/**
 * What the teacher should know before a class session: the homework to check,
 * who did not do the last online homework, who was absent last time, and essays
 * that wait for a mark. Null when there is nothing to say. `assessments`: false
 * where the teacher may not read exams (the Owner's switch) — then only the
 * notebook and the absences. Reading never asks for premium.
 */
export async function beforeSession(
  db: Db,
  input: { centerId: string; sessionId: string; teacherUserId: string; assessments: boolean; floor: Date | null; now: Date },
): Promise<BeforeSession | null> {
  const { centerId, teacherUserId, floor, now } = input;
  const session = await sessionAt(db, centerId, input.sessionId);
  if (!session || session.teacherId !== teacherUserId || !hasNotebook(session) || session.status === CANCELLED || session.rescheduledToId !== null) return null;
  const last = await sessionBefore(db, centerId, session);
  const visible = last !== null && !(floor && last.date.getTime() < floor.getTime()) && notebookIsGiven(last, zoneOf(last), now) ? last : null;
  const [homework, absent, online, essays] = await Promise.all([
    visible ? toCheck(db, centerId, session, visible, { floor, now }) : null,
    visible ? absentStudents(db, centerId, visible) : [],
    visible && input.assessments ? lastOnlineHomework(db, centerId, teacherUserId, visible, now) : null,
    input.assessments ? essaysToMark(db, centerId, teacherUserId, session.classGroupId!, floor) : 0,
  ]);
  if (!homework && absent.length === 0 && !online && essays === 0) return null;
  return { homework: homework && { text: homework.text, counts: homework.counts, listed: homework.students.length }, online, absent, essays };
}

/** Still in the class: whoever left since is nobody to ask. */
async function absentStudents(db: Db, centerId: string, session: SessionRow): Promise<PersonNameFields[]> {
  const [profiles, absences] = await Promise.all([listed(db, centerId, session), absentAt(db, centerId, session)]);
  return profiles.filter((profile) => absences.has(profile.id)).map((profile) => localPersonName(profile, profile.user));
}

/** Closed after the last session began: while it is open nobody "did not do" it, and an older one was said last time. */
async function lastOnlineHomework(db: Db, centerId: string, teacherUserId: string, last: SessionRow, now: Date): Promise<BeforeSession["online"]> {
  const row = await db.assessment.findFirst({
    where: scopedWhere(centerId, {
      classGroupId: last.classGroupId!,
      type: "HOMEWORK" as const,
      status: "PUBLISHED" as const,
      teacherMembership: { userId: teacherUserId, role: "TEACHER" as const, active: true },
      deadline: { gt: startOfSessionDay(last.date, last.timezone ?? zoneOf(last)), lte: now },
    }),
    orderBy: { deadline: "desc" },
    select: { id: true, title: true, deadline: true, attempts: { select: { studentProfileId: true } } },
  });
  if (!row?.deadline) return null;
  const deadline = row.deadline;
  const did = new Set(row.attempts.map((attempt) => attempt.studentProfileId));
  const enrolments = await db.enrollment.findMany({
    where: scopedWhere(centerId, { classGroupId: last.classGroupId!, status: ACTIVE, studentProfile: { active: true } }),
    select: LISTED_SELECT,
  });
  const missing = enrolments
    .filter((enrolment) => enrolment.activeSince.getTime() < deadline.getTime() && !did.has(enrolment.studentProfile.id))
    .map(({ studentProfile }) => localPersonName(studentProfile, studentProfile.user));
  return missing.length > 0 ? { assessmentId: row.id, title: row.title, missing } : null;
}

function essaysToMark(db: Db, centerId: string, teacherUserId: string, classGroupId: string, floor: Date | null): Promise<number> {
  return db.assessmentAttempt.count({
    where: scopedWhere(centerId, {
      gradingStatus: "PENDING" as const,
      assessment: {
        classGroupId,
        status: "PUBLISHED" as const,
        teacherMembership: { userId: teacherUserId, role: "TEACHER" as const, active: true },
        ...(floor ? { OR: [{ windowEnd: { gte: floor } }, { deadline: { gte: floor } }] } : {}),
      },
    }),
  });
}

/** The teacher's class sessions of today that are coming or running, at one place — the Dashboard's short list. */
export async function sessionsToPrepare(db: Db, centerId: string, teacherUserId: string, today: Date) {
  return db.session.findMany({
    where: scopedWhere(centerId, {
      teacherId: teacherUserId,
      date: today,
      kind: REGULAR,
      classGroupId: { not: null },
      status: { not: CANCELLED },
      closedAt: null,
      ...NOT_MOVED_SESSION,
    }),
    orderBy: { startTime: "asc" },
    select: { id: true, startTime: true, endTime: true, date: true, ...sessionLabelSelect(centerId) },
  });
}

// ── The student, and their parent ───────────────────────────────────────────

export type NotebookItem = {
  homeworkId: string;
  text: string;
  /** The session it was given in. */
  sessionId: string;
  date: Date;
  startTime: string;
  timeZone: string;
  about: SessionLabelSource;
  /** Their own tick; null = not checked yet. */
  mark: NotebookMark | null;
  /** The class's next session, where it is checked. Null until there is one. */
  due: { sessionId: string; date: Date; startTime: string; begun: boolean } | null;
};

type NotebookRow = {
  homeworkId: string;
  text: string;
  sessionId: string;
  date: Date;
  startTime: string;
  timezone: string | null;
  mark: NotebookMark | null;
  enrolment: string | null;
  activeSince: Date | null;
  dueId: string | null;
  dueDate: Date | null;
  dueStart: string | null;
} & Record<`${"subject" | "grade" | "system"}${"Ar" | "En" | "OwnAr" | "OwnEn"}`, string | null>;

/** How far back the lists go, per place. */
const NOTEBOOK_ROWS = 60;

/**
 * One student's notebook homework at one place, newest first: what was given in
 * the sessions they were expected at while in the class, and whatever was
 * ticked for them. **Their own tick only** — nothing about anyone else, no
 * count, not who ticked it. Text written ahead of its session is not here yet.
 *
 * One question to the database, with the class's name and the session that
 * checks it (the student's pages ask enough already). The caller names a record
 * the reader may see: the student's own, or a child's that GO3B opens.
 */
export async function studentNotebook(
  db: Db,
  centerId: string,
  studentProfileId: string,
  options: {
    now: Date;
    sessionId?: string;
    checked?: boolean;
    take?: number;
    /** ADD4: what was checked in these days, all of it: by the day of the session that checks it, or — while that one is still ahead — the day it was given. */
    within?: { from: Date; to: Date; today: Date };
    /** ADD7: read by a parent who may see only these teachers' classes of the record. */
    part?: RecordPart;
  },
): Promise<NotebookItem[]> {
  const { now, sessionId, checked, within } = options;
  const rows = await db.$queryRaw<NotebookRow[]>`
    SELECT h."id" AS "homeworkId", h."text", s."id" AS "sessionId", s."date", s."startTime", s."timezone",
           m."status"::text AS "mark", e."status"::text AS "enrolment", e."activeSince",
           n."id" AS "dueId", n."date" AS "dueDate", n."startTime" AS "dueStart",
           su."nameAr" AS "subjectAr", su."nameEn" AS "subjectEn", sx."displayNameAr" AS "subjectOwnAr", sx."displayNameEn" AS "subjectOwnEn",
           gr."nameAr" AS "gradeAr", gr."nameEn" AS "gradeEn", gx."displayNameAr" AS "gradeOwnAr", gx."displayNameEn" AS "gradeOwnEn",
           sy."nameAr" AS "systemAr", sy."nameEn" AS "systemEn", yx."displayNameAr" AS "systemOwnAr", yx."displayNameEn" AS "systemOwnEn"
    FROM "NotebookHomework" h
    JOIN "Session" s ON s."id" = h."sessionId" AND s."centerId" = h."centerId"
    JOIN "ClassGroup" c ON c."id" = s."classGroupId"
    LEFT JOIN "NotebookHomeworkMark" m ON m."homeworkId" = h."id" AND m."studentProfileId" = ${studentProfileId}
    LEFT JOIN "Enrollment" e ON e."classGroupId" = s."classGroupId" AND e."studentProfileId" = ${studentProfileId}
    LEFT JOIN LATERAL (
      SELECT x."id", x."date", x."startTime" FROM "Session" x
      WHERE x."classGroupId" = s."classGroupId" AND x."centerId" = h."centerId" AND x."kind" = 'REGULAR'
        AND x."status" <> 'CANCELLED' AND x."rescheduledToId" IS NULL AND (x."date", x."startTime") > (s."date", s."startTime")
      ORDER BY x."date", x."startTime" LIMIT 1
    ) n ON true
    LEFT JOIN "CatalogSubject" su ON su."id" = c."subjectId"
    LEFT JOIN "CatalogGrade" gr ON gr."id" = c."gradeId"
    LEFT JOIN "CatalogEducationSystem" sy ON sy."id" = c."educationSystemId"
    LEFT JOIN "CenterCatalogSelection" sx ON sx."centerId" = h."centerId" AND sx."kind" = 'SUBJECT' AND sx."subjectId" = su."id"
    LEFT JOIN "CenterCatalogSelection" gx ON gx."centerId" = h."centerId" AND gx."kind" = 'GRADE' AND gx."gradeId" = gr."id"
    LEFT JOIN "CenterCatalogSelection" yx ON yx."centerId" = h."centerId" AND yx."kind" = 'EDUCATION_SYSTEM' AND yx."educationSystemId" = sy."id"
    WHERE h."centerId" = ${centerId} AND s."status" <> 'CANCELLED' AND s."rescheduledToId" IS NULL
      AND ${sessionPartSql(options.part, Prisma.raw("s"), Prisma.raw("c"))}
      AND (m."id" IS NOT NULL ${checked ? Prisma.empty : Prisma.sql`OR e."status" = 'ACTIVE'`})
      ${sessionId ? Prisma.sql`AND (s."id" = ${sessionId} OR n."id" = ${sessionId})` : Prisma.empty}
      ${within ? Prisma.sql`AND (CASE WHEN n."date" <= ${dateKey(within.today)}::date THEN n."date" ELSE s."date" END) BETWEEN ${dateKey(within.from)}::date AND ${dateKey(within.to)}::date` : Prisma.empty}
    ORDER BY s."date" DESC, s."startTime" DESC
    ${within ? Prisma.empty : Prisma.sql`LIMIT ${options.take ?? NOTEBOOK_ROWS}`}`;

  const named = (row: NotebookRow, key: "subject" | "grade" | "system") => {
    const [nameAr, nameEn] = [row[`${key}Ar`], row[`${key}En`]];
    if (nameAr === null || nameEn === null) return null;
    return { nameAr, nameEn, selections: [{ displayNameAr: row[`${key}OwnAr`], displayNameEn: row[`${key}OwnEn`] }] };
  };
  return rows.flatMap((row) => {
    const timeZone = row.timezone ?? DEFAULT_TIMEZONE;
    if (!notebookIsGiven(row, timeZone, now)) return [];
    const wasThere = row.enrolment !== null && row.activeSince !== null && expectedAt({ status: row.enrolment, activeSince: row.activeSince }, row, timeZone);
    if (!row.mark && !wasThere) return [];
    return [
      {
        homeworkId: row.homeworkId,
        text: row.text,
        sessionId: row.sessionId,
        date: row.date,
        startTime: row.startTime,
        timeZone,
        about: { classGroup: { subject: named(row, "subject"), grade: named(row, "grade"), educationSystem: named(row, "system") } },
        mark: row.mark,
        due: row.dueId
          ? {
              sessionId: row.dueId,
              date: row.dueDate!,
              startTime: row.dueStart!,
              begun: notebookIsGiven({ date: row.dueDate!, startTime: row.dueStart! }, timeZone, now),
            }
          : null,
      },
    ];
  });
}

/** One session's two pieces of homework, out of a student's list: to have ready for it, and given in it. */
export function notebookOf(items: readonly NotebookItem[], sessionId: string): NotebookItem[] {
  return items.filter((item) => item.sessionId === sessionId || item.due?.sessionId === sessionId);
}
