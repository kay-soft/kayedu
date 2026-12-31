import type { Prisma, PrismaClient } from "@prisma/client";

// Relative imports on purpose — `npm run check:notifications` runs this module
// outside the Next.js runtime.
import { buildResultRows, outsideTeacherHistory, summariseResults } from "../assessment-results.ts";
import { hasClosed } from "../assessments.ts";
import { dedupeKeys, isIdsOnlyPayload, RESULTS_KINDS } from "../notifications/kinds.ts";
import { parentLookback } from "../notifications/parent-topics.ts";
import { centreTimeZone } from "../scheduling.ts";
import { activeEnrolmentWhere, checkedInWhere } from "./assessment-audience.ts";
import { notify } from "./notify.ts";
import { ACCESSIBLE_CENTER, LIVE_WORKSPACE } from "./platform.ts";
import { scopedWhere } from "./tenant-scope.ts";
import { teacherHistoryFloor } from "./visibility.ts";

/**
 * **A teacher is told once when their homework or exam closes** (ADD2, D-ADD2-8):
 * "6 of 24 did not hand it in", and it opens Results. One notice for the whole
 * class, never one for each student.
 *
 * Nobody is there when a deadline passes, so the notice is worked out when the
 * teacher's own bell is read (rule 12: no job). It is about their **own** rows
 * only — through their own TEACHER memberships, at a branch that still lets its
 * teachers give homework and exams, or in a workspace they own — and is asked
 * again each time it is read. Their assistant is not told (D-W32), and no
 * premium is asked: a teacher without it still reads their results (BUG6).
 *
 * Results only are counted here, never opened: who is on the roster and what
 * "did not hand it in" means are `buildResultRows` and `summariseResults`, the
 * results page's own two.
 */

type Db = PrismaClient | Prisma.TransactionClient;

const OWN_EXAMS = "assessment.manage.own" as const;

/**
 * The reader's memberships whose results they may open — the page's authority
 * (`holdsResultsAuthority`, lib/db/assessment-results.ts) as a filter: an ACTIVE
 * TEACHER one, at an accessible branch whose stored matrix gives a teacher the
 * right (no row is a no: deny by default), or in a live workspace of their own.
 */
function ownResultsWhere(userId: string): Prisma.MembershipWhereInput {
  return {
    userId,
    role: "TEACHER",
    active: true,
    center: {
      OR: [
        { ...ACCESSIBLE_CENTER, permissionGrants: { some: { role: "TEACHER", action: OWN_EXAMS, allowed: true } } },
        { ...LIVE_WORKSPACE, organization: { ownerUserId: userId } },
      ],
    },
  };
}

function closedBetween(from: Date, to: Date): Prisma.AssessmentWhereInput {
  const range = { gte: from, lte: to };
  return { OR: [{ type: "EXAM", windowEnd: range }, { type: "HOMEWORK", deadline: range }] };
}

/** Somebody it is for: an active student of its class, or one checked in to its exam session. */
const FOR_SOMEBODY = {
  OR: [
    { examSessionId: null, classGroup: { enrollments: { some: { status: "ACTIVE", studentProfile: { active: true } } } } },
    { examSession: { attendees: { some: { attendanceStatus: { in: ["PRESENT", "LATE"] }, studentProfile: { active: true } } } } },
  ],
} satisfies Prisma.AssessmentWhereInput;

/** The bell stays bounded: a teacher has nowhere near this many closing in 30 days. */
const ROWS_PER_MEMBERSHIP = 100;

/**
 * Writes the missing "it has closed" notices: what this teacher was told in the
 * last 30 days, then their own rows that closed since and are not among them —
 * one read, through their own memberships, whatever the number of branches.
 */
export async function syncClosedAssessmentNotices(
  db: Db,
  reader: { userId: string; closedNoticesSince: Date },
  now: Date,
): Promise<number> {
  const { userId, closedNoticesSince } = reader;
  const lookback = parentLookback(now);
  const from = closedNoticesSince > lookback ? closedNoticesSince : lookback;
  const told = await db.notification.findMany({
    where: { userId, kind: "ASSESSMENT_CLOSED", createdAt: { gte: lookback } },
    select: { payload: true },
  });
  const known = told.flatMap((row) => (isIdsOnlyPayload("ASSESSMENT_CLOSED", row.payload) ? [row.payload.assessmentId] : []));
  const memberships = await db.membership.findMany({
    where: ownResultsWhere(userId),
    select: {
      centerId: true,
      assessments: {
        where: { status: "PUBLISHED", id: { notIn: known }, AND: [closedBetween(from, now), FOR_SOMEBODY] },
        select: { id: true },
        orderBy: { id: "asc" },
        take: ROWS_PER_MEMBERSHIP,
      },
    },
  });
  return notify(
    db as Prisma.TransactionClient,
    memberships.flatMap(({ centerId, assessments }) =>
      assessments.map(({ id }) => ({
        userId,
        kind: "ASSESSMENT_CLOSED" as const,
        centerId,
        payload: { assessmentId: id },
        dedupeKey: dedupeKeys.assessmentClosed(id),
      })),
    ),
  );
}

/**
 * The reader's "it has closed" notices whose results they may open right now:
 * still theirs, still published and closed, and inside their own history
 * setting, past which the page itself answers "not found". Only these are shown.
 */
export async function openClosedNoticeIds(
  db: Db,
  reader: { userId: string; teacherHistoryDays: number },
  now: Date,
  options: { unreadOnly?: boolean } = {},
): Promise<string[]> {
  const { userId, teacherHistoryDays } = reader;
  const notices = await db.notification.findMany({
    where: { userId, kind: { in: [...RESULTS_KINDS] }, dismissedAt: null, ...(options.unreadOnly ? { readAt: null } : {}) },
    select: { id: true, kind: true, payload: true },
  });
  if (notices.length === 0) return [];
  const named = (kind: (typeof RESULTS_KINDS)[number], key: "assessmentId" | "sessionId") =>
    new Map(notices.flatMap((row) => (row.kind === kind && isIdsOnlyPayload(kind, row.payload) ? [[row.payload[key], row.id] as const] : [])));
  const about = named("ASSESSMENT_CLOSED", "assessmentId");
  // ADD5 (D-ADD5-9): their own session that something was required for.
  const sessions = named("REQUIRED_ENTRY_CLOSED", "sessionId");
  const memberships = await db.membership.findMany({
    where: ownResultsWhere(userId),
    select: {
      center: {
        select: {
          settings: { select: { timezone: true } },
          sessions: { where: { id: { in: [...sessions.keys()] }, teacherId: userId }, select: { id: true, date: true } },
        },
      },
      assessments: {
        where: { status: "PUBLISHED", id: { in: [...about.keys()] } },
        select: { id: true, status: true, type: true, windowEnd: true, deadline: true, session: { select: { timezone: true } } },
      },
    },
  });
  return memberships.flatMap(({ center, assessments }) => {
    const branchZone = centreTimeZone(center.settings);
    const floor = teacherHistoryFloor(teacherHistoryDays, branchZone, now);
    return [
      ...assessments
        .filter((row) => hasClosed(row, now) && !outsideTeacherHistory(row, row.session?.timezone ?? branchZone, floor))
        .map((row) => about.get(row.id)!),
      ...center.sessions.filter((row) => !floor || row.date >= floor).map((row) => sessions.get(row.id)!),
    ];
  });
}

/** How many it was for, and how many of them did not hand it in. */
export type ClosedCounts = { eligible: number; missed: number };

/**
 * The counts of the notices about to be shown — already the reader's own, and
 * read through `visibleWhere`. Counted now, one branch at a time, so a student
 * who left since is not in it; the same roster and the same words as Results.
 */
export async function closedAssessmentCounts(
  db: Db,
  rows: readonly { kind: string; centerId: string | null; payload: unknown }[],
  now: Date,
): Promise<Map<string, ClosedCounts>> {
  const branches = new Map<string, Set<string>>();
  for (const row of rows) {
    if (row.kind !== "ASSESSMENT_CLOSED" || !row.centerId || !isIdsOnlyPayload("ASSESSMENT_CLOSED", row.payload)) continue;
    branches.set(row.centerId, (branches.get(row.centerId) ?? new Set()).add(row.payload.assessmentId));
  }
  const counted = await Promise.all(
    [...branches].map(async ([centerId, ids]) => {
      const assessments = await db.assessment.findMany({
        where: scopedWhere(centerId, { id: { in: [...ids] } }),
        select: {
          id: true, type: true, windowStart: true, windowEnd: true, deadline: true, durationMinutes: true, oneSitting: true,
          classGroupId: true,
          examSessionId: true,
          attempts: { select: { id: true, studentProfileId: true, startedAt: true, submittedAt: true, finalisedBy: true, score: true, maxScore: true } },
        },
      });
      const classIds = assessments.flatMap((row) => (!row.examSessionId && row.classGroupId ? [row.classGroupId] : []));
      const examIds = assessments.flatMap((row) => (row.examSessionId ? [row.examSessionId] : []));
      const [enrolled, checkedIn] = await Promise.all([
        classIds.length > 0
          ? db.enrollment.findMany({ where: activeEnrolmentWhere(centerId, classIds), select: { classGroupId: true, studentProfileId: true, enrolledAt: true } })
          : [],
        examIds.length > 0
          ? db.sessionAttendee.findMany({
              where: { ...checkedInWhere(centerId, examIds), studentProfile: { active: true } },
              select: { sessionId: true, studentProfileId: true, recordedAt: true },
            })
          : [],
      ]);
      return assessments.map((row): [string, ClosedCounts] => {
        const roster = row.examSessionId
          ? checkedIn.flatMap((item) => (item.sessionId === row.examSessionId && item.studentProfileId ? [{ studentProfileId: item.studentProfileId, enrolledAt: item.recordedAt }] : []))
          : enrolled.filter((item) => item.classGroupId === row.classGroupId);
        const unnamed = <T,>(items: readonly T[]) => items.map((item) => ({ ...item, name: "" }));
        const { eligible, missed } = summariseResults(buildResultRows(row, unnamed(roster), unnamed(row.attempts), now));
        return [row.id, { eligible, missed }];
      });
    }),
  );
  return new Map(counted.flat());
}
