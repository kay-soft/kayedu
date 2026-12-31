import { Prisma, type AssessmentType, type PrismaClient, type SessionKind, type SessionStatus } from "@prisma/client";

// Relative imports on purpose — `npm run check:required` runs this module
// outside the Next.js runtime.
import { sessionInstant, type AssessmentTiming } from "../assessments.ts";
import { sessionStartsAt } from "../expected-at.ts";
import { dedupeKeys, isIdsOnlyPayload } from "../notifications/kinds.ts";
import { localPersonName, PERSON_NAME_SELECT, type PersonNameFields } from "../person-name.ts";
import { asksForRequired, didIt, isRequiredOf, sessionItIsFor, type EntryQuestion, type RequiredItem } from "../required-entry.ts";
import { addDays, DEFAULT_TIMEZONE, todayInTimezone } from "../scheduling.ts";
import { activeEnrolmentWhere, CHECKED_IN_STATUSES } from "./assessment-audience.ts";
import { notify } from "./notify.ts";
import { NOT_MOVED_SESSION } from "./slot-conflicts.ts";
import { scopedWhere } from "./tenant-scope.ts";

/**
 * **"Required to enter the next session"** (ADD5, D-ADD5) — the one reader. A
 * teacher marks a class's online homework or exam; whoever did not do it is
 * asked about at the door of one session. It is a warning, never a lock.
 *
 * - **Which session** is worked out on every read and never stored: the class's
 *   first regular session, not cancelled and not moved away, that starts at or
 *   after the closing time (`sessionItIsFor`). A session that is moved,
 *   cancelled or added needs no repair.
 * - **From whom**: `isRequiredOf` — enrolled now, and when it was published.
 * - **Did it** is `didIt`: what Results calls handed in.
 *
 * **Branch staff read this module** (the desk, the session's page), so nothing
 * here selects a score, an answer, a mark or a question, and what the door is
 * given is a title and nothing more (D-ADD5-11). It never writes attendance or
 * money. What the door answered is written by `./entry-decisions.ts`.
 */

type Db = PrismaClient | Prisma.TransactionClient;

/** What the rule needs of a session: every caller has already read it, scoped by its centre. */
export type EntrySession = {
  id: string;
  classGroupId: string | null;
  kind: SessionKind;
  status: SessionStatus;
  rescheduledToId: string | null;
  date: Date;
  startTime: string;
  timezone: string | null;
};

/** The session it is needed for, with its own times. */
export type EntryTarget = { sessionId: string; date: Date; startTime: string; start: Date; end: Date };

type Required = RequiredItem & {
  timing: AssessmentTiming;
  classGroupId: string;
  publishedAt: Date | null;
  /** Null: the class has no session at or after the closing time (yet). */
  target: EntryTarget | null;
};

/** The same, with this one student's enrolment in the class and their attempt. */
type RequiredOfOne = Required & {
  enrolment: { status: string; activeSince: Date } | null;
  attempt: { startedAt: Date; lastSeenAt: Date; submittedAt: Date | null } | null;
  hasAccount: boolean;
};

type Row = {
  id: string;
  type: AssessmentType;
  title: string;
  classGroupId: string;
  publishedAt: Date | null;
  windowStart: Date | null;
  windowEnd: Date | null;
  deadline: Date | null;
  durationMinutes: number | null;
  oneSitting: boolean;
  sessionId: string | null;
  date: Date | null;
  startTime: string | null;
  endTime: string | null;
  timezone: string;
  enrolmentStatus?: string | null;
  activeSince?: Date | null;
  startedAt?: Date | null;
  lastSeenAt?: Date | null;
  submittedAt?: Date | null;
  hasAccount?: boolean;
};

/** One class has nowhere near this many required at once; the newest are the ones a session can ask for. */
const ROWS_PER_CLASS = 50;
/** The day before the closing time and on: more than one class ever has around one moment. */
const SESSIONS_AROUND = 8;

/** Either the required ones of some classes that close by a moment, or these very ones. */
type Which = { classGroupIds: readonly string[]; closesBy: Date } | { ids: readonly string[] };

/**
 * One question to the database, whatever the number of rows: each required
 * homework or exam with the class's sessions around its closing time and, with a
 * student, their enrolment, their attempt and whether they have a login. The day
 * is narrowed in SQL; the moment is decided here, in the session's own timezone.
 */
async function requiredRows(db: Db, centerId: string, which: Which, studentProfileId: string | null): Promise<RequiredOfOne[]> {
  const ids = "ids" in which ? [...which.ids] : [...which.classGroupIds];
  if (ids.length === 0) return [];
  const chosen =
    "ids" in which
      ? Prisma.sql`a."id" = ANY(${ids})`
      : Prisma.sql`a."classGroupId" = ANY(${ids}) AND CASE WHEN a."type" = 'EXAM' THEN a."windowEnd" ELSE a."deadline" END <= ${which.closesBy}`;
  const rows = await db.$queryRaw<Row[]>`
    SELECT r."id", r."type"::text AS "type", r."title", r."classGroupId", r."publishedAt", r."windowStart", r."windowEnd",
           r."deadline", r."durationMinutes", r."oneSitting",
           s."id" AS "sessionId", s."date", s."startTime", s."endTime",
           COALESCE(s."timezone", cs."timezone", ${DEFAULT_TIMEZONE}) AS "timezone"
           ${
             studentProfileId
               ? Prisma.sql`, e."status"::text AS "enrolmentStatus", e."activeSince", t."startedAt", t."lastSeenAt", t."submittedAt",
           EXISTS (SELECT 1 FROM "StudentProfile" p JOIN "User" u ON u."id" = p."userId"
                   WHERE p."id" = ${studentProfileId} AND p."centerId" = ${centerId} AND u."authId" IS NOT NULL) AS "hasAccount"`
               : Prisma.empty
           }
    FROM (
      SELECT a.*, CASE WHEN a."type" = 'EXAM' THEN a."windowEnd" ELSE a."deadline" END AS "closes"
      FROM "Assessment" a
      WHERE a."centerId" = ${centerId} AND a."requiredToEnter" AND a."status" = 'PUBLISHED'
        AND a."examSessionId" IS NULL AND a."classGroupId" IS NOT NULL AND ${chosen}
      ORDER BY "closes" DESC
      LIMIT ${ROWS_PER_CLASS * ids.length}
    ) r
    LEFT JOIN "CenterSettings" cs ON cs."centerId" = r."centerId"
    LEFT JOIN LATERAL (
      SELECT s."id", s."date", s."startTime", s."endTime", s."timezone"
      FROM "Session" s
      WHERE s."centerId" = r."centerId" AND s."classGroupId" = r."classGroupId" AND s."kind" = 'REGULAR'
        AND s."status" <> 'CANCELLED' AND s."rescheduledToId" IS NULL
        AND s."date" >= (r."closes" - interval '1 day')::date
      ORDER BY s."date", s."startTime"
      LIMIT ${SESSIONS_AROUND}
    ) s ON TRUE
    ${
      studentProfileId
        ? Prisma.sql`LEFT JOIN "Enrollment" e ON e."classGroupId" = r."classGroupId" AND e."studentProfileId" = ${studentProfileId} AND e."centerId" = ${centerId}
    LEFT JOIN "AssessmentAttempt" t ON t."assessmentId" = r."id" AND t."studentProfileId" = ${studentProfileId} AND t."centerId" = ${centerId}`
        : Prisma.empty
    }
    ORDER BY r."closes", r."id", s."date", s."startTime"`;

  const found = new Map<string, { row: Row; sessions: EntryTarget[] }>();
  for (const row of rows) {
    const entry = found.get(row.id) ?? { row, sessions: [] };
    if (row.sessionId && row.date && row.startTime && row.endTime) {
      const slot = { date: row.date, startTime: row.startTime, endTime: row.endTime };
      entry.sessions.push({
        sessionId: row.sessionId,
        date: row.date,
        startTime: row.startTime,
        start: sessionStartsAt(slot, row.timezone),
        end: sessionInstant(slot, "end", row.timezone),
      });
    }
    found.set(row.id, entry);
  }
  return [...found.values()].map(({ row, sessions }) => {
    const closes = row.type === "EXAM" ? row.windowEnd : row.deadline;
    return {
      id: row.id,
      type: row.type,
      title: row.title,
      classGroupId: row.classGroupId,
      publishedAt: row.publishedAt,
      timing: {
        type: row.type,
        windowStart: row.windowStart,
        windowEnd: row.windowEnd,
        deadline: row.deadline,
        durationMinutes: row.durationMinutes,
        oneSitting: row.oneSitting,
      },
      target: closes ? sessionItIsFor(closes, sessions) : null,
      enrolment: row.enrolmentStatus && row.activeSince ? { status: row.enrolmentStatus, activeSince: row.activeSince } : null,
      attempt: row.startedAt && row.lastSeenAt ? { startedAt: row.startedAt, lastSeenAt: row.lastSeenAt, submittedAt: row.submittedAt ?? null } : null,
      hasAccount: row.hasAccount ?? false,
    };
  });
}

const item = ({ id, type, title }: RequiredItem): RequiredItem => ({ id, type, title });

// ── One student ────────────────────────────────────────────────────────────

/** What this session asks of this student, and which of it they did. Empty for whoever it is not required of. */
async function askedOf(
  db: Db,
  centerId: string,
  session: EntrySession,
  studentProfileId: string,
  now: Date,
): Promise<{ items: (RequiredItem & { done: boolean })[]; hasAccount: boolean }> {
  if (!asksForRequired(session)) return { items: [], hasAccount: false };
  const closesBy = sessionStartsAt(session, session.timezone ?? (await zoneOf(db, centerId)));
  const rows = await requiredRows(db, centerId, { classGroupIds: [session.classGroupId!], closesBy }, studentProfileId);
  const mine = rows.filter((row) => row.target?.sessionId === session.id && isRequiredOf(row.enrolment, row.publishedAt));
  return { items: mine.map((row) => ({ ...item(row), done: didIt(row.timing, row.attempt, now) })), hasAccount: mine[0]?.hasAccount ?? false };
}

/** The branch's own timezone, for a session from before sessions kept theirs (D-14). */
async function zoneOf(db: Db, centerId: string): Promise<string> {
  const settings = await db.centerSettings.findUnique({ where: { centerId }, select: { timezone: true } });
  return settings?.timezone ?? DEFAULT_TIMEZONE;
}

/**
 * **At the door** (D-ADD5-6): what this student did not do, or null when there
 * is nothing to ask. **One** question to the database, whatever the class. The
 * caller waits only so long for it (`answerInTime`) and then lets them in.
 */
export async function entryQuestion(
  db: Db,
  input: { centerId: string; session: EntrySession; studentProfileId: string; now: Date },
): Promise<EntryQuestion | null> {
  const { items, hasAccount } = await askedOf(db, input.centerId, input.session, input.studentProfileId, input.now);
  const missing = items.filter((row) => !row.done).map(item);
  return missing.length > 0 ? { missing, noAccount: !hasAccount } : null;
}

/** The student's or the parent's page of one session: what it asks for, and whether it is done. */
export async function requiredOfStudent(
  db: Db,
  input: { centerId: string; session: EntrySession; studentProfileId: string; now: Date },
): Promise<(RequiredItem & { done: boolean })[]> {
  return (await askedOf(db, input.centerId, input.session, input.studentProfileId, input.now)).items;
}

/** The session one homework or exam is needed for: its day, or null when the class has none yet. */
export type RequiredFor = { date: Date; startTime: string } | null;

/**
 * D-ADD5-10: "Required to enter Sunday's session", for a student's own list —
 * only what is required **of them**, and only until that session is over. The
 * caller asks for the rows that carry the switch, so a list with none asks nothing.
 */
export async function requiredForOf(
  db: Db,
  input: { centerId: string; studentProfileId: string; assessmentIds: readonly string[]; now: Date },
): Promise<Map<string, RequiredFor>> {
  const rows = await requiredRows(db, input.centerId, { ids: input.assessmentIds }, input.studentProfileId);
  return new Map(
    rows
      .filter((row) => isRequiredOf(row.enrolment, row.publishedAt) && (row.target === null || row.target.end > input.now))
      .map((row) => [row.id, row.target && { date: row.target.date, startTime: row.target.startTime }]),
  );
}

/** The same, for a list of rows that say whether they carry the switch: a list with none asks nothing. */
export function requiredForItems(
  db: Db,
  student: { centerId: string; studentProfileId: string },
  items: readonly { id: string; requiredToEnter: boolean }[],
  now: Date,
): Promise<Map<string, RequiredFor>> {
  const assessmentIds = items.filter((row) => row.requiredToEnter).map((row) => row.id);
  return requiredForOf(db, { centerId: student.centerId, studentProfileId: student.studentProfileId, assessmentIds, now });
}

// ── The teacher's own ──────────────────────────────────────────────────────

/** The session one of the teacher's own is needed for. Null when it is not required, or the class has none yet. */
export async function entryTarget(db: Db, centerId: string, assessmentId: string): Promise<EntryTarget | null> {
  return (await requiredRows(db, centerId, { ids: [assessmentId] }, null))[0]?.target ?? null;
}

/** One session the builder can name: when it starts, and the day and time as they are shown. */
export type SessionAhead = { start: number; date: Date; startTime: string };

/** The class's regular sessions from yesterday on: what the builder says while the time is chosen (`sessionItIsFor`). */
export async function sessionsAhead(db: Db, centerId: string, classGroupId: string, zone: string, now: Date): Promise<SessionAhead[]> {
  const rows = await db.session.findMany({
    where: scopedWhere(centerId, {
      classGroupId,
      kind: "REGULAR" as const,
      status: { not: "CANCELLED" as const },
      ...NOT_MOVED_SESSION,
      date: { gte: addDays(todayInTimezone(zone, now), -1) },
    }),
    select: { date: true, startTime: true, timezone: true },
    orderBy: [{ date: "asc" }, { startTime: "asc" }],
    take: 60,
  });
  return rows.map((row) => ({ start: sessionStartsAt(row, row.timezone ?? zone).getTime(), date: row.date, startTime: row.startTime }));
}

/** One student of the class, as the teacher sees them on the session's page. */
export type RequiredStudent = PersonNameFields & {
  studentProfileId: string;
  /** What they did not do. Empty: they did all of it. */
  missing: RequiredItem[];
  /** Nobody can sign in as them, so they could not do it: told apart, and in no number (D-ADD5-5). */
  noAccount: boolean;
  /** What the door answered. `letIn` and `notLetIn` are about this visit only; null when nobody was asked. */
  door: "letIn" | "notLetIn" | null;
};

export type RequiredCounts = {
  /** Those it was required of, who could do it. */
  of: number;
  did: number;
  letIn: number;
  notLetIn: number;
};

export type RequiredAtSession = { items: RequiredItem[]; students: RequiredStudent[]; counts: RequiredCounts };

/**
 * D-ADD5-9: "Required: 18 of 24 did it", who did not, who was let in anyway and
 * who was not — for the session's teacher and their co-teacher assistant. The
 * caller has checked that this is theirs. A fixed number of questions whatever
 * the class: two when nothing is required of these sessions, six when it is.
 */
export async function requiredAtSessions(db: Db, centerId: string, sessionIds: readonly string[], now: Date): Promise<Map<string, RequiredAtSession>> {
  const answer = new Map<string, RequiredAtSession>();
  if (sessionIds.length === 0) return answer;
  const sessions = (
    await db.session.findMany({
      where: scopedWhere(centerId, { id: { in: [...sessionIds] } }),
      select: {
        id: true, classGroupId: true, kind: true, status: true, rescheduledToId: true, date: true, startTime: true, timezone: true,
        center: { select: { settings: { select: { timezone: true } } } },
      },
    })
  ).filter(asksForRequired);
  if (sessions.length === 0) return answer;
  const starts = sessions.map((session) => sessionStartsAt(session, session.timezone ?? session.center.settings?.timezone ?? DEFAULT_TIMEZONE).getTime());
  const classGroupIds = [...new Set(sessions.map((session) => session.classGroupId!))];
  const asked = new Set(sessions.map((session) => session.id));
  const rows = (await requiredRows(db, centerId, { classGroupIds, closesBy: new Date(Math.max(...starts)) }, null)).filter(
    (row) => row.target && asked.has(row.target.sessionId),
  );
  if (rows.length === 0) return answer;
  const targets = [...new Set(rows.map((row) => row.target!.sessionId))];

  const [enrolments, attempts, decisions, present] = await Promise.all([
    db.enrollment.findMany({
      where: activeEnrolmentWhere(centerId, [...new Set(rows.map((row) => row.classGroupId))]),
      select: {
        status: true, activeSince: true, classGroupId: true,
        studentProfile: { select: { id: true, ...PERSON_NAME_SELECT, user: { select: { authId: true, ...PERSON_NAME_SELECT } } } },
      },
    }),
    // Never the score: only that there is one, and when it began and ended.
    db.assessmentAttempt.findMany({
      where: scopedWhere(centerId, { assessmentId: { in: rows.map((row) => row.id) } }),
      select: { assessmentId: true, studentProfileId: true, startedAt: true, lastSeenAt: true, submittedAt: true },
    }),
    db.sessionEntryDecision.findMany({
      where: scopedWhere(centerId, { sessionId: { in: targets } }),
      select: { sessionId: true, studentProfileId: true, outcome: true, cameInAt: true },
    }),
    cameIn(db, centerId, targets),
  ]);
  const attemptOf = new Map(attempts.map((row) => [`${row.assessmentId}:${row.studentProfileId}`, row]));
  const decisionOf = new Map(decisions.map((row) => [`${row.sessionId}:${row.studentProfileId}`, row]));

  for (const sessionId of targets) {
    const mine = rows.filter((row) => row.target!.sessionId === sessionId);
    const students = enrolments.flatMap((enrolment): RequiredStudent[] => {
      const owed = mine.filter((row) => row.classGroupId === enrolment.classGroupId && isRequiredOf(enrolment, row.publishedAt));
      if (owed.length === 0) return [];
      const { user, ...profile } = enrolment.studentProfile;
      const missing = owed.filter((row) => !didIt(row.timing, attemptOf.get(`${row.id}:${profile.id}`) ?? null, now)).map(item);
      const key = `${sessionId}:${profile.id}`;
      const decision = decisionOf.get(key);
      const here = present.has(key);
      return [
        {
          ...localPersonName(profile, user),
          studentProfileId: profile.id,
          missing,
          noAccount: missing.length > 0 && user.authId === null,
          door: decision?.outcome === "ALLOWED" && here ? "letIn" : decision?.outcome === "REFUSED" && decision.cameInAt === null && !here ? "notLetIn" : null,
        },
      ];
    });
    const could = students.filter((student) => !student.noAccount);
    answer.set(sessionId, {
      items: mine.map(item),
      students,
      counts: {
        of: could.length,
        did: could.filter((student) => student.missing.length === 0).length,
        letIn: students.filter((student) => student.door === "letIn").length,
        notLetIn: students.filter((student) => student.door === "notLetIn").length,
      },
    });
  }
  return answer;
}

/** Who is in: `session:student` for each Present or Late row. */
async function cameIn(db: Db, centerId: string, sessionIds: readonly string[]): Promise<Set<string>> {
  const rows = await db.sessionAttendee.findMany({
    where: scopedWhere(centerId, { sessionId: { in: [...sessionIds] }, attendanceStatus: { in: CHECKED_IN_STATUSES } }),
    select: { sessionId: true, studentProfileId: true },
  });
  return new Set(rows.map((row) => `${row.sessionId}:${row.studentProfileId}`));
}

/** The same for one session. Null: nothing is required there. */
export async function requiredAtSession(db: Db, centerId: string, sessionId: string, now: Date): Promise<RequiredAtSession | null> {
  return (await requiredAtSessions(db, centerId, [sessionId], now)).get(sessionId) ?? null;
}

// ── Came, but was not let in ───────────────────────────────────────────────

/**
 * Who came to this session and is not in it because of this, and whether it was
 * about homework or an exam. A refusal counts until they are checked in; the
 * roster row is asked too, because a check-in and a refusal may pass each other.
 */
export async function notLetInAt(db: Db, centerId: string, sessionId: string): Promise<Map<string, AssessmentType>> {
  const rows = await db.sessionEntryDecision.findMany({
    where: scopedWhere(centerId, {
      sessionId,
      outcome: "REFUSED" as const,
      cameInAt: null,
      studentProfile: { attendees: { none: { sessionId, attendanceStatus: { in: CHECKED_IN_STATUSES } } } },
    }),
    select: { studentProfileId: true, about: true },
  });
  return new Map(rows.map((row) => [row.studentProfileId, row.about]));
}

/**
 * The close of a session (D-ADD5-8): beside each absence, whether the student
 * came and was not let in. The absence itself is untouched. In the close's own
 * transaction, after `materializeAbsences`, and only once: a session closes once.
 */
export async function stampNotLetIn(tx: Db, session: { id: string; centerId: string }): Promise<number> {
  return tx.$executeRaw`
    UPDATE "SessionAttendee" a
    SET "notLetIn" = d."about", "updatedAt" = CURRENT_TIMESTAMP
    FROM "SessionEntryDecision" d
    WHERE a."centerId" = ${session.centerId} AND a."sessionId" = ${session.id} AND a."attendanceStatus" = 'ABSENT' AND NOT a."isDropIn"
      AND d."centerId" = a."centerId" AND d."sessionId" = a."sessionId" AND d."studentProfileId" = a."studentProfileId"
      AND d."outcome" = 'REFUSED' AND d."cameInAt" IS NULL`;
}

/**
 * D-ADD5-9: one notice to the session's teacher once it has closed, with the
 * numbers (counted when it is read). None when nobody could have done it. Their
 * assistant is not told, as everywhere (D-W32).
 */
export async function notifyRequiredEntryClosed(
  tx: Prisma.TransactionClient,
  session: { id: string; centerId: string; teacherId: string },
  now: Date,
): Promise<number> {
  const required = await requiredAtSession(tx, session.centerId, session.id, now);
  if (!required || required.counts.of === 0) return 0;
  return notify(tx, [
    {
      userId: session.teacherId,
      kind: "REQUIRED_ENTRY_CLOSED",
      centerId: session.centerId,
      payload: { sessionId: session.id },
      dedupeKey: dedupeKeys.requiredEntryClosed(session.id),
    },
  ]);
}

/** The numbers of the notices about to be shown — already the reader's own. One branch at a time. */
export async function requiredEntryCounts(
  db: Db,
  rows: readonly { kind: string; centerId: string | null; payload: unknown }[],
  now: Date,
): Promise<Map<string, RequiredCounts>> {
  const branches = new Map<string, string[]>();
  for (const row of rows) {
    if (row.kind !== "REQUIRED_ENTRY_CLOSED" || !row.centerId || !isIdsOnlyPayload("REQUIRED_ENTRY_CLOSED", row.payload)) continue;
    branches.set(row.centerId, [...(branches.get(row.centerId) ?? []), row.payload.sessionId]);
  }
  const counted = await Promise.all([...branches].map(([centerId, ids]) => requiredAtSessions(db, centerId, ids, now)));
  return new Map(counted.flatMap((byId) => [...byId].map(([id, { counts }]) => [id, counts] as const)));
}
