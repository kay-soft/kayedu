import type { Prisma, PrismaClient, SessionKind } from "@prisma/client";

// Relative imports on purpose — `npm run check:notifications` runs this module
// outside the Next.js runtime.
import { assessmentClosesAt, hasClosed, joinedAfterClose, sessionInstant, studentScoreVisible } from "../assessments.ts";
import { CHILD_COMPUTED_KINDS, CHILD_KINDS, CHILD_RECHECKED_KINDS, dedupeKeys, isIdsOnlyPayload } from "../notifications/kinds.ts";
import { parentLookback } from "../notifications/parent-topics.ts";
import { isOptionalSession } from "../session-kinds.ts";
import { CHECKED_IN_STATUSES } from "./assessment-audience.ts";
import { openParentsOf, openedAt, openedForTeacher, rowOf, type AccessRow } from "./family-access.ts";
import { notify, type NotificationInput } from "./notify.ts";
import { assessmentPart, sessionPart, teacherOfSession, type RecordPart } from "./record-part.ts";
import { scopedWhere } from "./tenant-scope.ts";

/**
 * **What a parent is told about their child's day** (ADD2, D-ADD2-1 … -7),
 * apart from a session cancelled, moved or given new hours, which is told
 * beside the students' own notice (`sessionAudience`, lib/db/notifications.ts).
 *
 * - **Written by its event**, in the event's transaction: an absence when the
 *   session closes, a notebook homework when it is ticked Not done. Who hears
 *   it is `openParentsOf` — GO3B's one rule, the parent's own switch, and
 *   nothing from before.
 * - **Worked out when the bell is read** (rule 12: no job): an online homework
 *   that closed with no answer, and a result the child can see. No event writes
 *   those at the right moment: nobody is there when a deadline passes.
 * - **Asked again each time it is read**: the record by `visibleWhere`, the rest
 *   by `hiddenChildNoticeIds`.
 *
 * It sends nothing outside the app, and writes no attendance, no tick and no
 * mark. A session nobody has closed yet is not closed from here either: a parent
 * hears of that absence once somebody at the branch opens the app.
 */

type Db = PrismaClient | Prisma.TransactionClient;
type Tx = Prisma.TransactionClient;

const ACTIVE = "ACTIVE" as const;

// ── Written by their event ──────────────────────────────────────────────────

/**
 * Absent (D-ADD2-4). Called by the one close of a session, after the absences
 * are written. An enrolled student only: a drop-in who did not come was never
 * expected (T5), and a revision or an exam session expects nobody (Y16). Its
 * time is the session's own, so a session from before the switch, or one that a
 * branch closes weeks later, tells nobody.
 */
export async function notifyChildrenAbsent(
  tx: Tx,
  session: { id: string; centerId: string; classGroupId: string | null; teacherId: string; kind: SessionKind; date: Date; startTime: string; endTime: string },
  timeZone: string,
  now: Date = new Date(),
): Promise<number> {
  if (session.classGroupId === null || isOptionalSession(session)) return 0;
  const { id: sessionId, centerId } = session;
  const ended = sessionInstant(session, "end", timeZone);
  if (ended < parentLookback(now)) return 0;
  const absent = { attendees: { some: { sessionId, attendanceStatus: "ABSENT" as const, isDropIn: false } } };
  const classGroup = await tx.classGroup.findFirst({ where: scopedWhere(centerId, { id: session.classGroupId }), select: { teacherId: true } });
  const parents = await openParentsOf(tx, centerId, absent, "absent", { at: ended, teacherUserId: teacherOfSession({ ...session, classGroup }) });
  return notify(
    tx,
    parents.map(({ parentUserId, studentProfileId }) => ({
      userId: parentUserId,
      kind: "CHILD_ABSENT" as const,
      centerId,
      payload: { studentProfileId, sessionId },
      dedupeKey: dedupeKeys.childAbsent(sessionId, studentProfileId),
    })),
  );
}

/**
 * A notebook homework ticked Not done (D-ADD2-5), told with the session it was
 * given in. Partly and Done tell nobody, nor does taking a tick back.
 */
export async function notifyNotebookNotDone(
  tx: Tx,
  tick: { centerId: string; homeworkId: string; studentProfileIds: readonly string[] },
  now: Date,
): Promise<number> {
  const { centerId, homeworkId, studentProfileIds } = tick;
  if (studentProfileIds.length === 0) return 0;
  const { sessionId, session } = await tx.notebookHomework.findFirstOrThrow({
    where: scopedWhere(centerId, { id: homeworkId }),
    select: { sessionId: true, session: { select: { teacherId: true, classGroup: { select: { teacherId: true } } } } },
  });
  const parents = await openParentsOf(tx, centerId, { id: { in: [...studentProfileIds] } }, "homework", { at: now, teacherUserId: teacherOfSession(session) });
  return notify(
    tx,
    parents.map(({ parentUserId, studentProfileId }) => ({
      userId: parentUserId,
      kind: "CHILD_NOTEBOOK_NOT_DONE" as const,
      centerId,
      payload: { studentProfileId, homeworkId, sessionId },
      dedupeKey: dedupeKeys.childNotebook(homeworkId, studentProfileId),
    })),
  );
}

// ── The two rules the bell works out ────────────────────────────────────────

/** One homework or exam with what the two rules ask of it, for these records only. */
function childAssessmentSelect(studentProfileIds: readonly string[]) {
  const mine = { studentProfileId: { in: [...studentProfileIds] } };
  return {
    id: true,
    status: true,
    type: true,
    windowEnd: true,
    deadline: true,
    showScore: true,
    teacherMembership: { select: { userId: true } },
    classGroup: { select: { active: true, enrollments: { where: { ...mine, status: ACTIVE }, select: { studentProfileId: true, enrolledAt: true } } } },
    examSession: { select: { attendees: { where: { ...mine, attendanceStatus: { in: CHECKED_IN_STATUSES } }, select: { studentProfileId: true } } } },
    attempts: {
      where: mine,
      select: { studentProfileId: true, submittedAt: true, score: true, maxScore: true, gradingStatus: true, gradedAt: true },
    },
  } satisfies Prisma.AssessmentSelect;
}
type ChildAssessment = Prisma.AssessmentGetPayload<{ select: ReturnType<typeof childAssessmentSelect> }>;

/**
 * When this child's online homework closed with nothing handed in, or null. A
 * student who joined the class afterwards could never have done it, and one who
 * opened it has handed in what they wrote: it is submitted for them when the
 * time runs out, as every page says (D-ADD2-5). An exam is not a homework.
 */
function homeworkMissedAt(row: ChildAssessment, studentProfileId: string, now: Date): Date | null {
  if (row.type !== "HOMEWORK" || row.status !== "PUBLISHED" || !hasClosed(row, now)) return null;
  const closes = assessmentClosesAt(row);
  const enrolment = row.classGroup?.active ? row.classGroup.enrollments.find((item) => item.studentProfileId === studentProfileId) : undefined;
  if (!enrolment || joinedAfterClose(enrolment.enrolledAt, closes)) return null;
  return row.attempts.some((attempt) => attempt.studentProfileId === studentProfileId) ? null : closes;
}

/**
 * Since when this child can see the score, or null while they cannot (D-ADD2-7):
 * `studentScoreVisible`, the student's own rule — at the submission, or with an
 * essay at the later of its mark and the close. The class still runs, and an
 * exam of an exam session follows the check-in, as on the parent's page (BUG7).
 */
function resultOutAt(row: ChildAssessment, studentProfileId: string, now: Date): Date | null {
  if (row.status !== "PUBLISHED" || row.classGroup?.active === false) return null;
  if (row.examSession && !row.examSession.attendees.some((item) => item.studentProfileId === studentProfileId)) return null;
  const attempt = row.attempts.find((item) => item.studentProfileId === studentProfileId);
  if (!attempt || !studentScoreVisible(row, attempt, now)) return null;
  if (attempt.gradingStatus !== "GRADED") return attempt.submittedAt;
  return latest([attempt.gradedAt, assessmentClosesAt(row)]);
}

function latest(dates: readonly (Date | null)[]): Date | null {
  const times = dates.flatMap((date) => (date ? [date.getTime()] : []));
  return times.length > 0 ? new Date(Math.max(...times)) : null;
}

const RULES = {
  CHILD_HOMEWORK_MISSED: { holdsSince: homeworkMissedAt, key: dedupeKeys.childHomeworkMissed },
  CHILD_RESULT_OUT: { holdsSince: resultOutAt, key: dedupeKeys.childResult },
} as const;
type ComputedKind = (typeof CHILD_COMPUTED_KINDS)[number];

/**
 * The database's half of a rule: what could have come true for this child since
 * `from`, and was not told yet. It only narrows — the rule itself decides.
 */
const COULD_HOLD: Record<ComputedKind, (studentProfileId: string, from: Date, now: Date) => Prisma.AssessmentWhereInput> = {
  CHILD_HOMEWORK_MISSED: (studentProfileId, from, now) => ({
    type: "HOMEWORK",
    deadline: { gte: from, lte: now },
    classGroup: { active: true, enrollments: { some: { studentProfileId, status: ACTIVE } } },
    attempts: { none: { studentProfileId } },
  }),
  CHILD_RESULT_OUT: (studentProfileId, from, now) => {
    const closed = (since?: Date): Prisma.AssessmentWhereInput => {
      const range = { lte: now, ...(since ? { gte: since } : {}) };
      return { OR: [{ type: "EXAM", windowEnd: range }, { type: "HOMEWORK", deadline: range }] };
    };
    const marked = { studentProfileId, score: { not: null }, gradingStatus: "GRADED" as const };
    return {
      showScore: true,
      OR: [
        { attempts: { some: { studentProfileId, score: { not: null }, gradingStatus: "NOT_NEEDED", submittedAt: { gte: from } } } },
        { attempts: { some: { ...marked, gradedAt: { gte: from } } }, ...closed() },
        { attempts: { some: marked }, ...closed(from) },
      ],
    };
  },
};

// ── The bell ────────────────────────────────────────────────────────────────

/**
 * One record the reader's link opens now, and since when — or, of a record that is
 * open through a teacher's number (ADD7), that teacher's part of it.
 */
export type ChildRecord = { centerId: string; studentProfileId: string; openedAt: Date; onlyTeachers: RecordPart };

/** What `activeChildLinks` answers, as much of it as is asked here. */
type OpenLink = Parameters<typeof openedAt>[0] & {
  parentUserId: string;
  studentUser: {
    studentProfiles: { id: string; centerId: string; parentPhone: string | null; parentAltPhone: string | null; familyAccess: AccessRow[] }[];
  };
};

/** The reader's children, record by record — from `activeChildLinks`, the only read of them there is. */
export function childRecordsOf(links: readonly OpenLink[]): ChildRecord[] {
  return links.flatMap((link) =>
    link.studentUser.studentProfiles.flatMap((record) => {
      const row = rowOf(record, link.parentUserId);
      const one = (since: Date | null, onlyTeachers: RecordPart) =>
        since ? [{ centerId: record.centerId, studentProfileId: record.id, openedAt: since, onlyTeachers }] : [];
      const teachers = row && !row.removedAt ? row.teacherWays.map((way) => way.teacherUserId) : [];
      // The whole, and beside it a teacher's part that was open before it.
      return [
        ...one(openedAt(link, record, row), null),
        ...teachers.flatMap((teacher) => one(openedForTeacher(link, record, row, teacher), [teacher])),
      ];
    }),
  );
}

function byBranch<T extends { centerId: string }>(rows: readonly T[]): [string, T[]][] {
  const branches = new Map<string, T[]>();
  for (const row of rows) branches.set(row.centerId, [...(branches.get(row.centerId) ?? []), row]);
  return [...branches];
}

/** The read stays bounded even on bad data: no child has this many new ones at one branch. */
const ROWS_PER_BRANCH = 100;

/**
 * Writes what the bell owes a parent: a homework that closed unanswered, a
 * result that came out. One read of what they were already told, then **one**
 * per branch the children are at (a union of scoped reads, rule 1) that brings
 * back only what is new: nothing, on almost every navigation. Never from before
 * the switch, before that record opened, or more than 30 days ago.
 */
export async function syncChildNotices(
  db: Db,
  reader: { userId: string; childHomeworkSince: Date | null; childResultsSince: Date | null },
  records: readonly ChildRecord[],
  now: Date,
): Promise<number> {
  const { userId } = reader;
  const since: Record<ComputedKind, Date | null> = {
    CHILD_HOMEWORK_MISSED: reader.childHomeworkSince,
    CHILD_RESULT_OUT: reader.childResultsSince,
  };
  const kinds = CHILD_COMPUTED_KINDS.filter((kind) => since[kind] !== null);
  if (records.length === 0 || kinds.length === 0) return 0;

  const lookback = parentLookback(now);
  const notices = await db.notification.findMany({
    where: { userId, kind: { in: kinds }, createdAt: { gte: lookback } },
    select: { kind: true, payload: true },
  });
  const told = notices.flatMap((row) => (isIdsOnlyPayload(row.kind, row.payload) ? [{ kind: row.kind, ...row.payload }] : [])) as {
    kind: string;
    assessmentId?: string;
    studentProfileId?: string;
  }[];
  const toldAbout = (kind: ComputedKind, studentProfileId: string) =>
    told.flatMap((row) => (row.kind === kind && row.studentProfileId === studentProfileId && row.assessmentId ? [row.assessmentId] : []));

  // Each child's own questions: a kind, from when, and what is known already.
  const asked = records.flatMap((record) =>
    kinds.map((kind) => ({
      ...record,
      kind,
      from: latest([lookback, since[kind], record.openedAt])!,
      told: toldAbout(kind, record.studentProfileId),
    })),
  );

  const perBranch = await Promise.all(
    byBranch(asked).map(async ([centerId, questions]) => {
      const rows = await db.assessment.findMany({
        where: scopedWhere(centerId, {
          status: "PUBLISHED" as const,
          OR: questions.map((ask) => ({ id: { notIn: ask.told }, ...COULD_HOLD[ask.kind](ask.studentProfileId, ask.from, now), AND: assessmentPart(ask.onlyTeachers) })),
        }),
        select: childAssessmentSelect(questions.map((ask) => ask.studentProfileId)),
        orderBy: { id: "asc" },
        take: ROWS_PER_BRANCH,
      });
      return rows.flatMap((row) =>
        questions.flatMap((ask): NotificationInput[] => {
          const at = RULES[ask.kind].holdsSince(row, ask.studentProfileId, now);
          if (!at || at < ask.from || ask.told.includes(row.id)) return [];
          if (ask.onlyTeachers && !ask.onlyTeachers.includes(row.teacherMembership.userId)) return [];
          return [
            {
              userId,
              kind: ask.kind,
              centerId,
              payload: { studentProfileId: ask.studentProfileId, assessmentId: row.id },
              dedupeKey: RULES[ask.kind].key(row.id, ask.studentProfileId),
            },
          ];
        }),
      );
    }),
  );
  return notify(db as Tx, perBranch.flat());
}

/**
 * The reader's notices about a child that no longer hold (D-ADD2-6): a homework
 * or a result asked again by the two rules above — taken back, the class closed,
 * a score the child cannot see any more — and a notebook tick that is not "Not
 * done" now, for as long as the notice is unread. Hidden, never deleted. Whether
 * the record is open at all is `visibleWhere`'s; an absence and a changed
 * session stay as they were told.
 *
 * ADD7 (D-ADD7-6): of a record that is open to them in part, a notice about another
 * teacher's session, homework or exam is hidden as well, read or not: they were told
 * of it while they could see everything.
 */
export async function hiddenChildNoticeIds(
  db: Db,
  userId: string,
  records: readonly ChildRecord[],
  now: Date,
  options: { unreadOnly?: boolean } = {},
): Promise<string[]> {
  if (records.length === 0) return [];
  const rows = await db.notification.findMany({
    where: {
      userId,
      dismissedAt: null,
      centerId: { in: [...new Set(records.map((record) => record.centerId))] },
      ...(options.unreadOnly
        ? { kind: { in: [...CHILD_RECHECKED_KINDS] }, readAt: null }
        : { OR: [{ kind: { in: [...CHILD_COMPUTED_KINDS] } }, { kind: "CHILD_NOTEBOOK_NOT_DONE" as const, readAt: null }] }),
    },
    select: { id: true, kind: true, centerId: true, payload: true },
  });
  const notices = rows.flatMap((row) => (row.centerId && isIdsOnlyPayload(row.kind, row.payload) ? [{ ...row, centerId: row.centerId, payload: row.payload }] : []));

  const perBranch = await Promise.all(
    byBranch(notices).map(async ([centerId, here]) => {
      const profiles = [...new Set(here.map((notice) => notice.payload.studentProfileId))];
      const ids = (key: "assessmentId" | "homeworkId") => [...new Set(here.flatMap((notice) => (notice.payload[key] ? [notice.payload[key]] : [])))];
      const [assessments, ticks] = await Promise.all([
        ids("assessmentId").length > 0
          ? db.assessment.findMany({ where: scopedWhere(centerId, { id: { in: ids("assessmentId") } }), select: childAssessmentSelect(profiles) })
          : [],
        ids("homeworkId").length > 0
          ? db.notebookHomeworkMark.findMany({
              where: scopedWhere(centerId, { homeworkId: { in: ids("homeworkId") }, studentProfileId: { in: profiles }, status: "NOT_DONE" as const }),
              select: { homeworkId: true, studentProfileId: true },
            })
          : [],
      ]);
      return here.filter(({ kind, payload }) => {
        if (kind === "CHILD_NOTEBOOK_NOT_DONE") {
          return !ticks.some((tick) => tick.homeworkId === payload.homeworkId && tick.studentProfileId === payload.studentProfileId);
        }
        const row = assessments.find((assessment) => assessment.id === payload.assessmentId);
        const rule = RULES[kind as ComputedKind];
        return !row || rule.holdsSince(row, payload.studentProfileId, now) === null;
      });
    }),
  );
  const outside = await outsidePart(db, userId, records, options);
  return [...new Set([...perBranch.flat().map((notice) => notice.id), ...outside])];
}

/** The notices about a record open in part whose session or assessment is outside that part. Nothing is asked when every record is open whole. */
async function outsidePart(db: Db, userId: string, records: readonly ChildRecord[], options: { unreadOnly?: boolean }): Promise<string[]> {
  const whole = new Set(records.filter((record) => record.onlyTeachers === null).map((record) => record.studentProfileId));
  const parts = new Map<string, { centerId: string; teachers: string[] }>();
  for (const { centerId, studentProfileId, onlyTeachers } of records) {
    if (!onlyTeachers || whole.has(studentProfileId)) continue;
    parts.set(studentProfileId, { centerId, teachers: [...(parts.get(studentProfileId)?.teachers ?? []), ...onlyTeachers] });
  }
  const hidden = await Promise.all(
    [...parts].map(async ([studentProfileId, { centerId, teachers }]) => {
      const rows = await db.notification.findMany({
        where: {
          userId, centerId, dismissedAt: null, kind: { in: [...CHILD_KINDS] },
          payload: { path: ["studentProfileId"], equals: studentProfileId },
          ...(options.unreadOnly ? { readAt: null } : {}),
        },
        select: { id: true, payload: true },
      });
      const idsOf = (key: "sessionId" | "assessmentId") => [...new Set(rows.flatMap((row) => (row.payload as Record<string, string>)[key] ?? []))];
      const [sessions, assessments] = await Promise.all([
        idsOf("sessionId").length > 0
          ? db.session.findMany({ where: scopedWhere(centerId, { id: { in: idsOf("sessionId") }, AND: sessionPart(teachers) }), select: { id: true } })
          : [],
        idsOf("assessmentId").length > 0
          ? db.assessment.findMany({ where: scopedWhere(centerId, { id: { in: idsOf("assessmentId") }, AND: assessmentPart(teachers) }), select: { id: true } })
          : [],
      ]);
      const inside = new Set([...sessions, ...assessments].map((row) => row.id));
      return rows.flatMap((row) => {
        const payload = row.payload as Record<string, string>;
        return inside.has(payload.sessionId ?? payload.assessmentId) ? [] : [row.id];
      });
    }),
  );
  return hidden.flat();
}
