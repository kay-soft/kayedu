import { Prisma, type ContactResult, type PrismaClient } from "@prisma/client";

// Relative imports on purpose — `npm run check:follow-up` runs this module
// outside the Next.js runtime.
import { periodCovers, sessionStartsAt } from "../expected-at.ts";
import { followUpStanding, needsFollowUp, type FollowUpClass, type FollowUpStanding } from "../follow-up.ts";
import { PERSON_NAME_SELECT } from "../person-name.ts";
import { todayInTimezone } from "../scheduling.ts";
import { sessionLabelSelect } from "../session-label.ts";
import { scopedWhere } from "./tenant-scope.ts";

/**
 * **Follow up** (ADD3, D-ADD3-1) — reads who a branch should call. The rule is
 * `lib/follow-up.ts`; this asks the database for what it needs, **always the
 * same few questions** however many students the branch has (`followUpRows`:
 * four), each limited to this center and to its data window (rule 9: `floor`).
 *
 * Only students who can come back are read: an active record, an ACTIVE place in
 * a class that is active and has not ended. A removed, blocked or inactive
 * student is not in the answer.
 *
 * Nothing is stored: a page works it out each time it is read. The caller closes
 * the sessions whose day ended first (`closeEndedSessions`), because an absence
 * exists only once its session is closed.
 */

type Db = PrismaClient | Prisma.TransactionClient;

export type FollowUpScope = {
  centerId: string;
  /** The oldest day this reader may read (`centreReadFloor`), or null. */
  floor: Date | null;
  zone: string;
  now: Date;
};

export type LastContact = { result: ContactResult; contactedAt: Date };
/** UP2: what happened since the last contact: absences and homeworks not done, over all their classes. */
export type SinceContact = { absences: number; notDone: number };
export type FollowUpRow = FollowUpStanding & {
  studentProfileId: string;
  /** Every class they missed, or did no homework for. */
  classIds: string[];
  lastContact: LastContact | null;
  sinceContact: SinceContact | null;
};

type MissRow = { studentProfileId: string; classGroupId: string; activeSince: Date; date: Date; startTime: string; timezone: string | null; at: Date };

/** The places a student can come back to, of the whole branch or of one student. */
function currentPlaces({ centerId, zone, now }: FollowUpScope, studentProfileId: string | null): Prisma.Sql {
  return Prisma.sql`
    SELECT e."id", e."studentProfileId", e."classGroupId", e."activeSince"
    FROM "Enrollment" e
    JOIN "StudentProfile" p ON p."id" = e."studentProfileId" AND p."centerId" = ${centerId} AND p."active"
    JOIN "ClassGroup" c ON c."id" = e."classGroupId" AND c."centerId" = ${centerId} AND c."active" AND c."endDate" >= ${todayInTimezone(zone, now)}
    WHERE e."centerId" = ${centerId} AND e."status" = 'ACTIVE'
    ${studentProfileId ? Prisma.sql`AND e."studentProfileId" = ${studentProfileId}` : Prisma.empty}`;
}

const inWindow = (floor: Date | null) => (floor ? Prisma.sql`AND s."date" >= ${floor}` : Prisma.empty);

/** Every student with something newer than their last visit, and why. `reasons` may be empty: absent once is not a reason. */
async function standings(db: Db, scope: FollowUpScope, studentProfileId: string | null): Promise<(FollowUpRow & { misses: FollowUpClass[] })[]> {
  const { centerId, floor, zone, now } = scope;
  const places = currentPlaces(scope, studentProfileId);
  const [misses, notDone] = await Promise.all([
    // Absent at a closed session, since they last came to that class. An ABSENT row on an
    // open session is "Not arrived", and a drop-in's is nobody's absence (lib/attendance-rules.ts).
    // ADD5 (D-ADD5-8): one who came and was not let in was not absent, and not in: the line is not there.
    db.$queryRaw<MissRow[]>`
      WITH place AS MATERIALIZED (${places}),
      line AS (
        SELECT place.*, a."attendanceStatus", s."date", s."startTime", s."timezone", s."closedAt" AS "at",
               bool_or(a."attendanceStatus" <> 'ABSENT') OVER (PARTITION BY place."id" ORDER BY s."date" DESC, s."startTime" DESC) AS "cameSince"
        FROM place
        JOIN "SessionAttendee" a ON a."studentProfileId" = place."studentProfileId" AND a."centerId" = ${centerId}
        JOIN "Session" s ON s."id" = a."sessionId" AND s."classGroupId" = place."classGroupId" AND s."centerId" = ${centerId}
        WHERE s."status" <> 'CANCELLED' ${inWindow(floor)}
          AND (a."attendanceStatus" <> 'ABSENT' OR (s."closedAt" IS NOT NULL AND NOT a."isDropIn" AND a."notLetIn" IS NULL))
      )
      SELECT "studentProfileId", "classGroupId", "activeSince", "date", "startTime", "timezone", "at"
      FROM line WHERE NOT "cameSince"
      ORDER BY "date" DESC, "startTime" DESC`,
    // Ticked "Not done", since the last one done or partly done. No row is "not checked" and is not here.
    db.$queryRaw<MissRow[]>`
      WITH place AS MATERIALIZED (${places}),
      line AS (
        SELECT place.*, s."date", s."startTime", s."timezone", m."markedAt" AS "at",
               bool_or(m."status" <> 'NOT_DONE') OVER (PARTITION BY place."id" ORDER BY s."date" DESC, s."startTime" DESC) AS "doneSince"
        FROM place
        JOIN "NotebookHomeworkMark" m ON m."studentProfileId" = place."studentProfileId" AND m."centerId" = ${centerId}
        JOIN "NotebookHomework" h ON h."id" = m."homeworkId"
        JOIN "Session" s ON s."id" = h."sessionId" AND s."classGroupId" = place."classGroupId" AND s."centerId" = ${centerId}
        WHERE TRUE ${inWindow(floor)}
      )
      SELECT "studentProfileId", "classGroupId", "activeSince", "date", "startTime", "timezone", "at"
      FROM line WHERE NOT "doneSince"
      ORDER BY "date" DESC, "startTime" DESC`,
  ]);

  const students = new Map<string, Map<string, FollowUpClass>>();
  const classOf = (row: MissRow): FollowUpClass => {
    const classes = students.get(row.studentProfileId) ?? new Map<string, FollowUpClass>();
    students.set(row.studentProfileId, classes);
    const known = classes.get(row.classGroupId) ?? { classGroupId: row.classGroupId, activeSince: row.activeSince, misses: [], notDone: [] };
    classes.set(row.classGroupId, known);
    return known;
  };
  for (const { date, startTime, timezone, at, ...row } of misses) classOf({ ...row, date, startTime, timezone, at }).misses.push({ date, startTime, timezone, closedAt: at });
  for (const { date, startTime, timezone, at, ...row } of notDone) classOf({ ...row, date, startTime, timezone, at }).notDone.push({ date, startTime, timezone, markedAt: at });
  if (students.size === 0) return [];

  const ids = [...students.keys()];
  const [came, contacts] = await Promise.all([
    // The last day they came to anything here: another class, a revision or a one-time session counts too,
    // and so does coming and not being let in (ADD5).
    // `joined`: the first of the places they have now, the ones with nothing missed included.
    db.$queryRaw<{ studentProfileId: string; lastCame: Date | null; joined: Date }[]>`
      SELECT place."studentProfileId", min(place."activeSince") AS "joined", (
        SELECT max(s."date") FROM "SessionAttendee" a JOIN "Session" s ON s."id" = a."sessionId" AND s."centerId" = ${centerId}
        WHERE a."studentProfileId" = place."studentProfileId" AND a."centerId" = ${centerId} AND (a."attendanceStatus" <> 'ABSENT' OR a."notLetIn" IS NOT NULL) ${inWindow(floor)}
      ) AS "lastCame"
      FROM (${places}) place
      WHERE place."studentProfileId" = ANY(${ids})
      GROUP BY place."studentProfileId"`,
    db.$queryRaw<(LastContact & { studentProfileId: string })[]>`
      SELECT DISTINCT ON ("studentProfileId") "studentProfileId", "result"::text AS "result", "contactedAt"
      FROM "StudentContact" WHERE "centerId" = ${centerId} AND "studentProfileId" = ANY(${ids})
      ORDER BY "studentProfileId", "contactedAt" DESC`,
  ]);
  const cameBy = new Map(came.map((row) => [row.studentProfileId, row]));
  const contactBy = new Map(contacts.map(({ studentProfileId: id, ...contact }) => [id, contact]));
  return ids.flatMap((id) => {
    const last = cameBy.get(id);
    if (!last) return [];
    const classes = [...students.get(id)!.values()];
    const lastContact = contactBy.get(id) ?? null;
    return [
      {
        studentProfileId: id,
        ...followUpStanding({ classes, joinedAt: last.joined, lastCame: last.lastCame, floor, zone, now }),
        classIds: classes.map((row) => row.classGroupId),
        lastContact,
        sinceContact: lastContact ? newSince(classes, lastContact.contactedAt, zone) : null,
        misses: classes,
      },
    ];
  });
}

function newSince(classes: readonly FollowUpClass[], at: Date, zone: string): SinceContact {
  const sum = (count: (row: FollowUpClass) => number) => classes.reduce((total, row) => total + count(row), 0);
  return {
    absences: sum((row) => row.misses.filter((session) => session.closedAt > at && periodCovers(row.activeSince, sessionStartsAt(session, session.timezone ?? zone))).length),
    notDone: sum((row) => row.notDone.filter((session) => session.markedAt > at && periodCovers(row.activeSince, sessionStartsAt(session, session.timezone ?? zone))).length),
  };
}

/** Who to call today: the longest away first. Four questions to the database, whatever the branch's size. */
export async function followUpRows(db: Db, scope: FollowUpScope): Promise<FollowUpRow[]> {
  return (await standings(db, scope, null))
    .filter((row) => needsFollowUp(row, row.lastContact?.contactedAt ?? null))
    .map(({ studentProfileId, reasons, seen, since, classIds, lastContact, sinceContact }) => ({ studentProfileId, reasons, seen, since, classIds, lastContact, sinceContact }))
    .sort((a, b) => a.since.getTime() - b.since.getTime() || b.reasons.length - a.reasons.length || (a.studentProfileId < b.studentProfileId ? -1 : 1));
}

/** The Dashboard's line. */
export async function followUpCount(db: Db, scope: FollowUpScope): Promise<number> {
  return (await followUpRows(db, scope)).length;
}

/** One student: every reason that holds now — contacted already or not — and each class they missed the last session of. */
export async function followUpOf(db: Db, scope: FollowUpScope, studentProfileId: string): Promise<(FollowUpRow & { misses: FollowUpClass[] }) | null> {
  return (await standings(db, scope, studentProfileId))[0] ?? null;
}

// ── The page ────────────────────────────────────────────────────────────────

export const FOLLOW_UP_PAGE_SIZE = 25;

/** Those classes: their names and teachers, for the rows and the filters. */
export function followUpClasses(db: Db, centerId: string, classIds: readonly string[]) {
  const label = sessionLabelSelect(centerId).classGroup.select;
  return db.classGroup.findMany({
    where: scopedWhere(centerId, { id: { in: [...new Set(classIds)] } }),
    select: { ...label, id: true, teacherId: true, teacher: { select: PERSON_NAME_SELECT } },
  });
}

/** How many of the last contacts a row shows. */
const TRIED = 3;
export type TriedContact = LastContact & { note: string | null; contactedBy: string };
export type Tried = {
  /** Newest first, `TRIED` at most. */
  contacts: TriedContact[];
  /** The newest result, this many times in a row. */
  inARow: number;
};

/** UP2 (D-UP2-4): what was tried with the students of one page, before. One question, whatever they have. */
export async function triedContacts(db: Db, centerId: string, ids: readonly string[]): Promise<Map<string, Tried>> {
  if (ids.length === 0) return new Map();
  const rows = await db.$queryRaw<(TriedContact & { studentProfileId: string; inARow: number })[]>`
    WITH line AS (
      SELECT "studentProfileId", "result", "note", "contactedBy", "contactedAt", "id",
             row_number() OVER newest AS "place", first_value("result") OVER newest AS "last"
      FROM "StudentContact" WHERE "centerId" = ${centerId} AND "studentProfileId" = ANY(${[...ids]})
      WINDOW newest AS (PARTITION BY "studentProfileId" ORDER BY "contactedAt" DESC, "id" DESC)
    ), counted AS (
      SELECT line.*, count(*) OVER (PARTITION BY "studentProfileId") AS "total",
             min("place") FILTER (WHERE "result" <> "last") OVER (PARTITION BY "studentProfileId") AS "other"
      FROM line
    )
    SELECT "studentProfileId", "result"::text AS "result", "note", "contactedBy", "contactedAt", (coalesce("other" - 1, "total"))::int AS "inARow"
    FROM counted WHERE "place" <= ${TRIED} ORDER BY "studentProfileId", "place"`;
  const tried = new Map<string, Tried>();
  for (const { studentProfileId, inARow, ...contact } of rows) {
    const known = tried.get(studentProfileId) ?? { contacts: [], inARow };
    known.contacts.push(contact);
    tried.set(studentProfileId, known);
  }
  return tried;
}

/** The students of one page: names and codes. Never a phone (D-ADD3-6). */
export function followUpStudents(db: Db, centerId: string, ids: readonly string[]) {
  return db.studentProfile.findMany({
    where: scopedWhere(centerId, { id: { in: [...ids] } }),
    select: { ...PERSON_NAME_SELECT, id: true, studentCode: true, privateAt: true, user: { select: PERSON_NAME_SELECT } },
  });
}
