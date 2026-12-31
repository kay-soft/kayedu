import type {
  AssessmentType,
  ChangeRequestType,
  EnrollmentStatus,
  Notification,
  NotificationKind,
  Prisma,
  PrismaClient,
  Reservation,
  SessionBooking,
  SessionBookingStatus,
} from "@prisma/client";

// Relative imports on purpose — `npm run check:notifications` exercises this
// module directly, outside the Next.js runtime (same reasoning as
// lib/db/reservations.ts and lib/db/student-portal.ts).
import { finalisationDue, studentScoreVisible } from "../assessments.ts";
import {
  ASSESSMENT_GRADED_LOOKBACK_DAYS,
  ASSESSMENT_NOTICE_KINDS,
  ASSESSMENT_SOON_KINDS,
  CHILD_KINDS,
  HIDDEN_NOTICE_KINDS,
  PLATFORM_KINDS,
  REQUEST_ANSWER_KINDS,
  REQUESTER_KINDS,
  RESULTS_KINDS,
  SELF_KINDS,
  assessmentSoonBounds,
  assessmentSoonNotice,
  WORKSPACE_SESSION_KINDS,
  dedupeKeys,
  isIdsOnlyPayload,
} from "../notifications/kinds.ts";
import { centreTimeZone } from "../scheduling.ts";
import { sessionLabelSelect } from "../session-label.ts";
import { CHECKED_IN_STATUSES, audienceWhere, checkedInWhere, examSessionLabelSelect, type AssessmentPlace } from "./assessment-audience.ts";
import { BRANCH_ONLY } from "./center-kind.ts";
import { openParentsOf, type RecordParent } from "./family-access.ts";
import { notify, type NotificationInput } from "./notify.ts";
import { keepsOwnContact } from "./private-door.ts";
import { teacherOfSession } from "./record-part.ts";
import { activeChildLinks, childNameOf } from "./parents.ts";
import { ACCESSIBLE_CENTER } from "./platform.ts";
import { pendingYearPrompt, type YearPrompt } from "./school-year.ts";
import { examsToTell } from "./session-exams.ts";
import { scopedWhere } from "./tenant-scope.ts";
import { displayName, localDisplayName, localPersonName, type PersonNameFields, type PersonNameValues } from "../person-name.ts";
import { isScheduleRequestType, readSessionRequest, scheduleRequestTarget } from "../teacher-requests.ts";

/**
 * The in-app inbox (W1, D-W12). Three jobs, one module:
 *
 * 1. **Write** a notice in the transaction of the event that causes it
 *    (`notify`, and the four producers below). A rolled-back event leaves no
 *    row. `(userId, dedupeKey)` is unique and the write skips duplicates, so a
 *    producer that fires twice writes one notice. No cron, no queue, no
 *    realtime: the bell's count is read on the next navigation.
 * 2. **Read** a person's own notices — `userId` = the signed-in person, the
 *    identity-scoping the student's own reservations use (`lib/db/
 *    student-portal.ts`), never a branch's rows. Every read re-checks access
 *    (`visibleWhere`): a notice whose branch the reader no longer reaches is
 *    hidden, never deleted (`lib/notifications/kinds.ts`, `audience`).
 * 3. **Mark read** — one, or all the reader can see.
 * 4. **Dismiss** (AA1, D-AA1) — the inbox's "Delete": one, or every read one.
 *    The row stays with `dismissedAt` set and no read shows it again, for
 *    every kind alike: `dedupeKey` is still taken, so a notice computed on
 *    read is never inserted a second time. Not audited (not a sensitive record).
 *
 * Rows carry ids only (D-20): the text is rendered at read time, and the names
 * it needs are loaded then through per-branch scoped reads
 * (`loadNotificationSubjects`), so a rename shows and nothing personal is
 * copied. Nothing is ever pruned (backlog).
 *
 * ADD2 (D-ADD2): parents are told about their child's day. A session cancelled,
 * moved or given new hours tells them here, beside the students; an absence, a
 * notebook tick and what the bell works out are lib/db/parent-notices.ts's.
 *
 * W3b adds the assessment notices (D-W32): two written by publish and extend,
 * two computed on read (`syncAssessmentSoonNotices`), and a further re-check
 * (`hiddenAssessmentNoticeIds`), since the row's only link to its assessment is
 * an id in the payload.
 */

type Db = PrismaClient | Prisma.TransactionClient;

const ACTIVE_ENROLLMENT: EnrollmentStatus = "ACTIVE";
const CONFIRMED_BOOKING: SessionBookingStatus = "CONFIRMED";
const WORKSPACE_INVITATION: NotificationKind = "WORKSPACE_INVITATION";
const ACCOUNT_LINKED_BRANCH: NotificationKind = "ACCOUNT_LINKED_BRANCH";

// The writer itself (lib/db/notify.ts), as every caller has always imported it.
export { notify, NotificationPayloadError, type NotificationInput } from "./notify.ts";

// ── Producers (v1) ──────────────────────────────────────────────────────────

/**
 * A class-enrolment request approved or declined — the requester is told.
 * "closed" (D-BUG2-9): declined by a joining option switched off. The same kind
 * as a decline; its key says which, and the text is another one (`isClosedNotice`).
 */
export function notifyReservationResolved(
  tx: Prisma.TransactionClient,
  reservation: Pick<Reservation, "id" | "centerId" | "classGroupId" | "studentId" | "requestedAt">,
  outcome: "approved" | "declined" | "closed",
): Promise<number> {
  return notify(tx, [
    {
      userId: reservation.studentId,
      kind: outcome === "approved" ? "ENROLLMENT_APPROVED" : "ENROLLMENT_DECLINED",
      centerId: reservation.centerId,
      payload: { reservationId: reservation.id, classGroupId: reservation.classGroupId },
      dedupeKey: dedupeKeys.reservation(outcome, reservation.id, reservation.requestedAt),
    },
  ]);
}

/**
 * BUG5 (note 31, D-BUG5-9) — a teacher's request (a new class or session, a
 * reschedule, a cancellation, the end of a class) accepted or declined by the
 * branch: whoever made it is told, on the answer's own transaction. The one
 * place that writes the two kinds. The assistant who may have sent it is not
 * told: the request is the teacher's.
 */
export function notifyRequestAnswered(
  tx: Prisma.TransactionClient,
  request: { id: string; centerId: string; requestedBy: string },
  outcome: "approved" | "declined",
  at: Date,
): Promise<number> {
  return notify(tx, [
    {
      userId: request.requestedBy,
      kind: outcome === "approved" ? "REQUEST_APPROVED" : "REQUEST_DECLINED",
      centerId: request.centerId,
      payload: { requestId: request.id },
      dedupeKey: dedupeKeys.requestAnswered(outcome, request.id, at),
    },
  ]);
}

/** A single-session booking (F6) approved, declined or closed — the requester is told, as above. */
export function notifyBookingResolved(
  tx: Prisma.TransactionClient,
  booking: Pick<SessionBooking, "id" | "centerId" | "sessionId" | "studentId" | "requestedAt">,
  outcome: "approved" | "declined" | "closed",
): Promise<number> {
  return notify(tx, [
    {
      userId: booking.studentId,
      kind: outcome === "approved" ? "BOOKING_APPROVED" : "BOOKING_DECLINED",
      centerId: booking.centerId,
      payload: { bookingId: booking.id, sessionId: booking.sessionId },
      dedupeKey: dedupeKeys.booking(outcome, booking.id, booking.requestedAt),
    },
  ]);
}

/**
 * Who a session's change reaches: each student with an ACTIVE enrolment in
 * its class, and each student with a CONFIRMED booking on it. Read before the
 * caller cancels the bookings (`cancelSessionBookings`), in its transaction.
 * A one-time session has no class, so only its bookers (R5 — it has none).
 *
 * ADD2 (D-ADD2-1): and the parents of those same students, whose link opens this
 * branch's record of them and who want to know (`openParentsOf`).
 *
 * ADD7 (D-ADD7-12): and the session's own teacher, when they keep a contact of
 * their own for one of those students: the branch may have no number for them, so
 * their teacher tells them. Asked of the teacher's copies only — never whether the
 * student is still theirs alone, which they are not told.
 */
async function sessionAudience(
  tx: Prisma.TransactionClient,
  centerId: string,
  sessionId: string,
  at: Date,
): Promise<{ students: string[]; parents: RecordParent[]; keeper: string | null }> {
  const session = await tx.session.findFirst({
    where: scopedWhere(centerId, { id: sessionId }),
    select: { classGroupId: true, teacherId: true, classGroup: { select: { teacherId: true } } },
  });
  if (!session) return { students: [], parents: [], keeper: null };
  const [enrolled, booked] = await Promise.all([
    session.classGroupId
      ? tx.enrollment.findMany({
          where: scopedWhere(centerId, { classGroupId: session.classGroupId, status: ACTIVE_ENROLLMENT }),
          select: { studentProfile: { select: { userId: true } } },
        })
      : Promise.resolve([]),
    tx.sessionBooking.findMany({
      where: scopedWhere(centerId, { sessionId, status: CONFIRMED_BOOKING }),
      select: { studentId: true },
    }),
  ]);
  const students = [...new Set([...enrolled.map((row) => row.studentProfile.userId), ...booked.map((row) => row.studentId)])];
  if (students.length === 0) return { students, parents: [], keeper: null };
  // One record per person and branch, so the accounts name the records here.
  const teacherUserId = teacherOfSession(session);
  const [parents, records] = await Promise.all([
    openParentsOf(tx, centerId, { userId: { in: students } }, "sessions", { at, teacherUserId }),
    tx.studentProfile.findMany({ where: scopedWhere(centerId, { userId: { in: students } }), select: { id: true } }),
  ]);
  const keeps = await keepsOwnContact(tx, { centerId, teacherUserId, studentProfileIds: records.map((record) => record.id) });
  return { students, parents, keeper: keeps ? teacherUserId : null };
}

/** A session cancelled (one cancel, a branch pause, a class deactivation — all `cancelSession`). */
export async function notifySessionCancelled(
  tx: Prisma.TransactionClient,
  centerId: string,
  sessionId: string,
  now: Date = new Date(),
): Promise<number> {
  const { students, parents, keeper } = await sessionAudience(tx, centerId, sessionId, now);
  return notify(tx, [
    ...(keeper
      ? [{ userId: keeper, kind: "OWN_STUDENTS_SESSION_CANCELLED" as const, centerId, payload: { sessionId }, dedupeKey: dedupeKeys.ownStudentsCancelled(sessionId) }]
      : []),
    ...students.map((userId) => ({
      userId,
      kind: "SESSION_CANCELLED" as const,
      centerId,
      payload: { sessionId },
      dedupeKey: dedupeKeys.sessionCancelled(sessionId),
    })),
    ...parents.map(({ parentUserId, studentProfileId }) => ({
      userId: parentUserId,
      kind: "CHILD_SESSION_CANCELLED" as const,
      centerId,
      payload: { studentProfileId, sessionId },
      dedupeKey: dedupeKeys.childSessionCancelled(sessionId, studentProfileId),
    })),
  ]);
}

/** A session moved — the notice names the original (old time) and its replacement (new time). */
export async function notifySessionRescheduled(
  tx: Prisma.TransactionClient,
  centerId: string,
  sessionId: string,
  newSessionId: string,
  now: Date = new Date(),
): Promise<number> {
  const { students, parents, keeper } = await sessionAudience(tx, centerId, sessionId, now);
  return notify(tx, [
    ...(keeper
      ? [{ userId: keeper, kind: "OWN_STUDENTS_SESSION_MOVED" as const, centerId, payload: { sessionId, newSessionId }, dedupeKey: dedupeKeys.ownStudentsMoved(sessionId) }]
      : []),
    ...students.map((userId) => ({
      userId,
      kind: "SESSION_RESCHEDULED" as const,
      centerId,
      payload: { sessionId, newSessionId },
      dedupeKey: dedupeKeys.sessionRescheduled(sessionId),
    })),
    ...parents.map(({ parentUserId, studentProfileId }) => ({
      userId: parentUserId,
      kind: "CHILD_SESSION_MOVED" as const,
      centerId,
      payload: { studentProfileId, sessionId, newSessionId },
      dedupeKey: dedupeKeys.childSessionMoved(sessionId, studentProfileId),
    })),
  ]);
}

/**
 * AA6 (D-AA6-7) — the same session at new hours (`changeSessionHours`), told
 * to the people a reschedule tells. The notice names the session twice, which
 * is what says "same session" (`lib/notifications/present.ts`), and shows its
 * time as it is when read. Never for a session that already started.
 */
export async function notifySessionHoursChanged(
  tx: Prisma.TransactionClient,
  centerId: string,
  sessionId: string,
  changedAt: Date,
): Promise<number> {
  const { students, parents, keeper } = await sessionAudience(tx, centerId, sessionId, changedAt);
  return notify(tx, [
    ...(keeper
      ? [{ userId: keeper, kind: "OWN_STUDENTS_SESSION_MOVED" as const, centerId, payload: { sessionId, newSessionId: sessionId }, dedupeKey: dedupeKeys.ownStudentsHours(sessionId, changedAt) }]
      : []),
    ...students.map((userId) => ({
      userId,
      kind: "SESSION_RESCHEDULED" as const,
      centerId,
      payload: { sessionId, newSessionId: sessionId },
      dedupeKey: dedupeKeys.sessionHoursChanged(sessionId, changedAt),
    })),
    ...parents.map(({ parentUserId, studentProfileId }) => ({
      userId: parentUserId,
      kind: "CHILD_SESSION_MOVED" as const,
      centerId,
      payload: { studentProfileId, sessionId, newSessionId: sessionId },
      dedupeKey: dedupeKeys.childSessionHours(sessionId, studentProfileId, changedAt),
    })),
  ]);
}

/**
 * FIX1 (D-FIX1-3) — a session's hours changed and its online exam did not move
 * (D-BUG7-6): told to the exam's own teacher, who alone can give it other times.
 * One notice per exam per change, never to whoever changed the hours — the
 * window told them.
 */
export async function notifyExamTimesKept(
  tx: Prisma.TransactionClient,
  change: { centerId: string; sessionId: string; actorUserId: string; now: Date },
): Promise<number> {
  const { centerId, sessionId, actorUserId, now } = change;
  const exams = await examsToTell(tx, centerId, sessionId, now);
  return notify(
    tx,
    exams
      .filter((exam) => exam.teacherUserId !== actorUserId)
      .map((exam) => ({
        userId: exam.teacherUserId,
        kind: "EXAM_TIMES_KEPT" as const,
        centerId,
        payload: { assessmentId: exam.id, sessionId },
        dedupeKey: dedupeKeys.examTimesKept(exam.id, now),
      })),
  );
}

// ── Assessment notices (W3b, D-W32) ─────────────────────────────────────────

/**
 * Each ACTIVE enrolled student of an active class. W9 (D-W42 item 6): in a
 * PERSONAL workspace, only a **linked** one — the profile's `User` holds a
 * login — so an unlinked profile's placeholder is never written a notice. A
 * branch is unchanged.
 */
async function enrolledInClass(tx: Db, centerId: string, classGroupId: string) {
  const centre = await tx.center.findUnique({ where: { id: centerId }, select: { kind: true } });
  const linkedOnly = centre?.kind === "PERSONAL";
  return tx.enrollment.findMany({
    where: scopedWhere(centerId, {
      classGroupId,
      status: ACTIVE_ENROLLMENT,
      classGroup: { active: true },
      // AA12 (T36, D-AA12-6): an ACTIVE profile only — the one `resolveAssessmentStudent`
      // and the "soon" notices read — so a deactivated profile is never told about an
      // assessment it cannot open. W9: in a workspace, a linked one too.
      studentProfile: { active: true, ...(linkedOnly ? { user: { authId: { not: null } } } : {}) },
    }),
    select: { studentProfileId: true, studentProfile: { select: { userId: true } } },
  });
}

/**
 * Who an exam or homework is for right now (lib/db/assessment-audience.ts): the
 * class's students as above, or — attached to an exam session (BUG7) — the ones
 * checked in to it. A one-time exam session has no class to tell.
 */
async function assessmentRecipients(tx: Db, assessment: AssessmentRef): Promise<{ studentProfileId: string; userId: string }[]> {
  if (assessment.examSessionId) {
    const rows = await tx.sessionAttendee.findMany({
      where: { ...checkedInWhere(assessment.centerId, [assessment.examSessionId]), studentProfile: { active: true } },
      select: { studentProfileId: true, studentProfile: { select: { userId: true } } },
    });
    return rows.flatMap((row) =>
      row.studentProfileId && row.studentProfile ? [{ studentProfileId: row.studentProfileId, userId: row.studentProfile.userId }] : [],
    );
  }
  if (!assessment.classGroupId) return [];
  const rows = await enrolledInClass(tx, assessment.centerId, assessment.classGroupId);
  return rows.map((row) => ({ studentProfileId: row.studentProfileId, userId: row.studentProfile.userId }));
}

type AssessmentRef = { id: string; centerId: string } & AssessmentPlace;

/** Published: everyone it is for at that moment. In the publish transaction. */
export async function notifyAssessmentPublished(
  tx: Prisma.TransactionClient,
  assessment: AssessmentRef,
  publishedAt: Date,
): Promise<number> {
  const recipients = await assessmentRecipients(tx, assessment);
  return notify(
    tx,
    [...new Set(recipients.map((row) => row.userId))].map((userId) => ({
      userId,
      kind: "ASSESSMENT_PUBLISHED" as const,
      centerId: assessment.centerId,
      payload: { assessmentId: assessment.id },
      dedupeKey: dedupeKeys.assessmentPublished(assessment.id, publishedAt),
    })),
  );
}

/**
 * Extended: every eligible student with no final attempt. In the extend
 * transaction, after it finalised what was already overdue, so an attempt that
 * ended under the old time is not told about the new one.
 */
export async function notifyAssessmentExtended(
  tx: Prisma.TransactionClient,
  assessment: AssessmentRef,
  newEnd: Date,
): Promise<number> {
  const [all, finished] = await Promise.all([
    assessmentRecipients(tx, assessment),
    tx.assessmentAttempt.findMany({
      where: scopedWhere(assessment.centerId, { assessmentId: assessment.id, submittedAt: { not: null } }),
      select: { studentProfileId: true },
    }),
  ]);
  const done = new Set(finished.map((row) => row.studentProfileId));
  const recipients = all.filter((row) => !done.has(row.studentProfileId)).map((row) => row.userId);
  return notify(
    tx,
    [...new Set(recipients)].map((userId) => ({
      userId,
      kind: "ASSESSMENT_EXTENDED" as const,
      centerId: assessment.centerId,
      payload: { assessmentId: assessment.id },
      dedupeKey: dedupeKeys.assessmentExtended(assessment.id, newEnd),
    })),
  );
}

/**
 * AA11 (D-AA11-9): "Finish grading" tells the student — in its transaction — only
 * when the score is already visible to them (`studentScoreVisible`: showScore on
 * and the assessment closed). Otherwise `syncAssessmentGradedNotices` rings it
 * on read once it is. In a PERSONAL workspace only a linked profile (its User
 * holds a login) is told, the W9 rule; a branch is unchanged.
 */
export async function notifyAssessmentGraded(
  tx: Prisma.TransactionClient,
  input: {
    assessment: { id: string; centerId: string; type: "EXAM" | "HOMEWORK"; windowEnd: Date | null; deadline: Date | null; showScore: boolean };
    attempt: { studentProfileId: string; submittedAt: Date | null; score: number | null; maxScore: number | null };
  },
  now: Date,
): Promise<number> {
  const { assessment, attempt } = input;
  if (!studentScoreVisible(assessment, { ...attempt, gradingStatus: "GRADED" }, now)) return 0;
  const centre = await tx.center.findUnique({ where: { id: assessment.centerId }, select: { kind: true } });
  const profile = await tx.studentProfile.findFirst({
    where: scopedWhere(assessment.centerId, {
      id: attempt.studentProfileId,
      ...(centre?.kind === "PERSONAL" ? { user: { authId: { not: null } } } : {}),
    }),
    select: { userId: true },
  });
  if (!profile) return 0;
  return notify(tx, [
    {
      userId: profile.userId,
      kind: "ASSESSMENT_GRADED" as const,
      centerId: assessment.centerId,
      payload: { assessmentId: assessment.id },
      dedupeKey: dedupeKeys.assessmentGraded(assessment.id),
    },
  ]);
}

/** Deleting an assessment deletes its notices, in the delete's transaction (every kind, every recipient). */
export async function deleteAssessmentNotices(
  tx: Prisma.TransactionClient,
  centerId: string,
  assessmentId: string,
): Promise<number> {
  const { count } = await tx.notification.deleteMany({
    where: scopedWhere(centerId, { dedupeKey: { startsWith: dedupeKeys.assessmentPrefix(assessmentId) } }),
  });
  return count;
}

/** The read stays bounded even on bad data; no real student has this many in a day at one branch. */
const SOON_ROWS_PER_BRANCH = 50;

/** Final now, or already past its end and only waiting to be read (D-W10). Nothing is written here. */
function attemptIsFinal(
  timing: Parameters<typeof finalisationDue>[0],
  attempt: { startedAt: Date; lastSeenAt: Date; submittedAt: Date | null },
  now: Date,
): boolean {
  return attempt.submittedAt !== null || finalisationDue(timing, attempt, now) !== null;
}

/**
 * The "soon" notices, computed on read (D-W12, rule 12: no cron, no queue): one
 * indexed, bounded read per branch this person is a student at (a union of
 * per-branch reads, rule 1), then an insert of whatever is missing. The unique
 * `(userId, dedupeKey)` with ON CONFLICT DO NOTHING makes two concurrent reads
 * one row. Only keys not already there reach `notify`, so its email hook is not
 * handed the same notice on every navigation.
 */
export async function syncAssessmentSoonNotices(
  db: Db,
  userId: string,
  studentCenterIds: readonly string[],
  now: Date,
): Promise<number> {
  const { opensBy, dueBy } = assessmentSoonBounds(now);
  const perBranch = await Promise.all(
    studentCenterIds.map(async (centerId) => {
      const rows = await db.assessment.findMany({
        where: scopedWhere(centerId, {
          status: "PUBLISHED" as const,
          // W9 (D-W42 item 6): in a PERSONAL workspace only a linked profile (its User holds a
          // login) counts, so a placeholder is never written a "soon" notice; a branch is unchanged.
          AND: [audienceWhere({ studentProfile: { userId, active: true, OR: [{ center: BRANCH_ONLY }, { user: { authId: { not: null } } }] } })],
          OR: [
            { type: "EXAM" as const, windowStart: { gt: now, lte: opensBy } },
            { type: "HOMEWORK" as const, deadline: { gt: now, lte: dueBy } },
          ],
        }),
        select: {
          id: true,
          type: true,
          windowStart: true,
          windowEnd: true,
          deadline: true,
          durationMinutes: true,
          oneSitting: true,
          attempts: {
            where: { studentProfile: { userId } },
            select: { startedAt: true, lastSeenAt: true, submittedAt: true },
          },
        },
        orderBy: { id: "asc" },
        take: SOON_ROWS_PER_BRANCH,
      });
      return rows.flatMap((row): NotificationInput[] => {
        const soon = assessmentSoonNotice(row, now);
        if (!soon) return [];
        // An exam: no attempt at all. A homework: no final attempt.
        const attempt = row.attempts[0] ?? null;
        const blocked = soon.kind === "ASSESSMENT_OPENS_SOON" ? attempt !== null : attempt !== null && attemptIsFinal(row, attempt, now);
        if (blocked) return [];
        return [
          {
            userId,
            kind: soon.kind,
            centerId,
            payload: { assessmentId: row.id },
            dedupeKey: dedupeKeys.assessmentSoon(row.id, soon.kind, soon.at),
          },
        ];
      });
    }),
  );
  const wanted = perBranch.flat();
  if (wanted.length === 0) return 0;
  const existing = await db.notification.findMany({
    where: { userId, dedupeKey: { in: wanted.map((row) => row.dedupeKey) } },
    select: { dedupeKey: true },
  });
  const have = new Set(existing.map((row) => row.dedupeKey));
  return notify(db as Prisma.TransactionClient, wanted.filter((row) => !have.has(row.dedupeKey)));
}

/** The read stays bounded: at most this many marked attempts per branch per read. */
const GRADED_ROWS_PER_BRANCH = 50;

/**
 * AA11 (D-AA11-9): the "marked" notice for a score that became visible after it
 * was marked — the essays were marked before the close, so "Finish grading"
 * could not ring it. Computed on read like the "soon" notices (rule 12): one
 * bounded read per branch this person is a student at, for their GRADED
 * attempts on a published assessment with showScore on that closed within the
 * last `ASSESSMENT_GRADED_LOOKBACK_DAYS`, then an insert of the missing keys.
 * One key per assessment, so a correction rings nothing.
 */
export async function syncAssessmentGradedNotices(
  db: Db,
  userId: string,
  studentCenterIds: readonly string[],
  now: Date,
): Promise<number> {
  const since = new Date(now.getTime() - ASSESSMENT_GRADED_LOOKBACK_DAYS * 24 * 60 * 60 * 1000);
  const perBranch = await Promise.all(
    studentCenterIds.map(async (centerId) => {
      const rows = await db.assessmentAttempt.findMany({
        where: scopedWhere(centerId, {
          gradingStatus: "GRADED" as const,
          // W9: in a PERSONAL workspace only a linked profile; a branch is unchanged.
          studentProfile: { userId, active: true, OR: [{ center: BRANCH_ONLY }, { user: { authId: { not: null } } }] },
          assessment: {
            status: "PUBLISHED" as const,
            showScore: true,
            AND: [audienceWhere({ studentProfile: { userId } }, { orStarted: true })],
            OR: [
              { type: "EXAM" as const, windowEnd: { gte: since, lte: now } },
              { type: "HOMEWORK" as const, deadline: { gte: since, lte: now } },
            ],
          },
        }),
        select: { assessmentId: true },
        orderBy: { id: "asc" },
        take: GRADED_ROWS_PER_BRANCH,
      });
      return rows.map(
        (row): NotificationInput => ({
          userId,
          kind: "ASSESSMENT_GRADED",
          centerId,
          payload: { assessmentId: row.assessmentId },
          dedupeKey: dedupeKeys.assessmentGraded(row.assessmentId),
        }),
      );
    }),
  );
  const wanted = perBranch.flat();
  if (wanted.length === 0) return 0;
  const existing = await db.notification.findMany({
    where: { userId, dedupeKey: { in: wanted.map((row) => row.dedupeKey) } },
    select: { dedupeKey: true },
  });
  const have = new Set(existing.map((row) => row.dedupeKey));
  return notify(db as Prisma.TransactionClient, wanted.filter((row) => !have.has(row.dedupeKey)));
}

/** What the re-check needs to know about one assessment, for one student. */
export type AssessmentNoticeSubject = Parameters<typeof finalisationDue>[0] & {
  id: string;
  status: "DRAFT" | "PUBLISHED";
  publishedAt: Date | null;
  classActive: boolean;
  /** An ACTIVE enrolment in the class, on an active profile — or, attached to an exam session, checked in to it. */
  enrolled: boolean;
  /** BUG7: attached to an exam session. Then even a "marked" notice follows the check-in. */
  attached?: boolean;
  attempt: { startedAt: Date; lastSeenAt: Date; submittedAt: Date | null } | null;
};

/**
 * The assessment half of the read-time re-check (D-W32). Hidden, never deleted:
 * no longer PUBLISHED, the class inactive, or the enrolment gone. A "soon" notice
 * also hides once the attempt is final. A PUBLISHED notice from an earlier publish
 * stays hidden after a republish, so one publish rings once.
 */
export function assessmentNoticeHidden(
  notice: Pick<Notification, "kind" | "dedupeKey">,
  assessment: AssessmentNoticeSubject | undefined,
  now: Date,
): boolean {
  if (!assessment) return true;
  // AA11 (D-AA11-9): a "marked" notice follows the attempt, not the enrolment —
  // a student who left after taking it still reads their own result.
  if (notice.kind === "ASSESSMENT_GRADED") {
    const closedToThem = assessment.attached === true && !assessment.enrolled;
    return assessment.status !== "PUBLISHED" || !assessment.classActive || assessment.attempt === null || closedToThem;
  }
  if (assessment.status !== "PUBLISHED" || !assessment.classActive || !assessment.enrolled) return true;
  if (
    notice.kind === "ASSESSMENT_PUBLISHED" &&
    (!assessment.publishedAt || notice.dedupeKey !== dedupeKeys.assessmentPublished(assessment.id, assessment.publishedAt))
  ) {
    return true;
  }
  const soon: readonly NotificationKind[] = ASSESSMENT_SOON_KINDS;
  return soon.includes(notice.kind) && assessment.attempt !== null && attemptIsFinal(assessment, assessment.attempt, now);
}

/**
 * The ids of this reader's assessment notices that fail the re-check. One read of
 * their own rows, then one scoped read per branch that has any, never a query
 * across branches (rule 1). `unreadOnly` is the bell's cheap path: its count and
 * "mark all" touch unread rows alone, so read history costs them nothing.
 */
export async function hiddenAssessmentNoticeIds(
  db: Db,
  userId: string,
  studentCenterIds: readonly string[],
  now: Date,
  options: { unreadOnly?: boolean } = {},
): Promise<string[]> {
  if (studentCenterIds.length === 0) return [];
  const notices = await db.notification.findMany({
    where: {
      userId,
      kind: { in: [...ASSESSMENT_NOTICE_KINDS] },
      centerId: { in: [...studentCenterIds] },
      ...(options.unreadOnly ? { readAt: null } : {}),
    },
    select: { id: true, kind: true, centerId: true, dedupeKey: true, payload: true },
  });
  if (notices.length === 0) return [];

  const idsByCenter = new Map<string, Set<string>>();
  for (const notice of notices) {
    if (!notice.centerId || !isIdsOnlyPayload(notice.kind, notice.payload)) continue;
    const ids = idsByCenter.get(notice.centerId) ?? new Set<string>();
    ids.add(notice.payload.assessmentId);
    idsByCenter.set(notice.centerId, ids);
  }

  const perBranch = await Promise.all(
    [...idsByCenter.entries()].map(([centerId, ids]) =>
      db.assessment.findMany({
        where: scopedWhere(centerId, { id: { in: [...ids] } }),
        select: {
          id: true,
          status: true,
          publishedAt: true,
          type: true,
          windowStart: true,
          windowEnd: true,
          deadline: true,
          durationMinutes: true,
          oneSitting: true,
          classGroup: {
            select: {
              active: true,
              enrollments: {
                where: { status: ACTIVE_ENROLLMENT, studentProfile: { userId, active: true } },
                select: { id: true },
                take: 1,
              },
            },
          },
          examSession: {
            select: {
              attendees: {
                where: { attendanceStatus: { in: CHECKED_IN_STATUSES }, studentProfile: { userId, active: true } },
                select: { id: true },
                take: 1,
              },
            },
          },
          attempts: {
            where: { studentProfile: { userId } },
            select: { startedAt: true, lastSeenAt: true, submittedAt: true },
            take: 1,
          },
        },
      }),
    ),
  );
  const subjects = new Map<string, AssessmentNoticeSubject>(
    perBranch.flat().map((row) => [
      row.id,
      {
        id: row.id,
        status: row.status,
        publishedAt: row.publishedAt,
        type: row.type,
        windowStart: row.windowStart,
        windowEnd: row.windowEnd,
        deadline: row.deadline,
        durationMinutes: row.durationMinutes,
        oneSitting: row.oneSitting,
        classActive: row.classGroup?.active !== false,
        enrolled: row.examSession ? row.examSession.attendees.length > 0 : (row.classGroup?.enrollments.length ?? 0) > 0,
        attached: row.examSession !== null,
        attempt: row.attempts[0] ?? null,
      },
    ]),
  );
  return notices
    .filter((notice) => {
      if (!isIdsOnlyPayload(notice.kind, notice.payload)) return true;
      return assessmentNoticeHidden(notice, subjects.get(notice.payload.assessmentId), now);
    })
    .map((notice) => notice.id);
}

// ── The school year's end (Y18, D-Y18) ─────────────────────────────────────

const GRADE_YEAR_END: NotificationKind = "GRADE_YEAR_END";

/**
 * The year-end notice, computed on read (rule 12: no cron): when the reader is
 * owed a prompt (`pendingYearPrompt`), one `GRADE_YEAR_END` row for that system
 * and year — the unique `(userId, dedupeKey)` makes it one per year however
 * often it is read. No `centerId`: the account grade is global. Returns the
 * prompt so the caller's re-check needs no second read.
 */
export async function syncYearEndNotice(db: Db, userId: string, now: Date): Promise<YearPrompt | null> {
  const prompt = await pendingYearPrompt(db, userId, now);
  if (!prompt) return null;
  const dedupeKey = dedupeKeys.gradeYearEnd(prompt.systemId, prompt.yearKey);
  const existing = await db.notification.findUnique({
    where: { userId_dedupeKey: { userId, dedupeKey } },
    select: { id: true },
  });
  if (!existing) {
    await notify(db as Prisma.TransactionClient, [
      {
        userId,
        kind: "GRADE_YEAR_END",
        centerId: null,
        payload: { systemId: prompt.systemId, yearKey: String(prompt.yearKey) },
        dedupeKey,
      },
    ]);
  }
  return prompt;
}

/**
 * The year-end half of the read-time re-check: every `GRADE_YEAR_END` notice of
 * the reader's that is not the prompt they are owed right now — decided (Move,
 * Stay, or a grade they set themselves), a grade in another system, or a year
 * that has rolled over. Hidden, never deleted.
 */
export async function hiddenYearEndNoticeIds(
  db: Db,
  userId: string,
  prompt: YearPrompt | null,
  options: { unreadOnly?: boolean } = {},
): Promise<string[]> {
  const notices = await db.notification.findMany({
    where: { userId, kind: GRADE_YEAR_END, ...(options.unreadOnly ? { readAt: null } : {}) },
    select: { id: true, dedupeKey: true },
  });
  const live = prompt ? dedupeKeys.gradeYearEnd(prompt.systemId, prompt.yearKey) : null;
  return notices.filter((notice) => notice.dedupeKey !== live).map((notice) => notice.id);
}

// ── Reads ───────────────────────────────────────────────────────────────────

/**
 * What the reader reaches right now: the branches of their relations
 * (`resolveCenterRelations` — active memberships and student profiles at
 * accessible branches). Resolved per request by the caller, so a membership
 * that ended, a deleted branch or a suspended one hides its notices on the
 * very next read.
 *
 * W3b adds two things for assessment notices (D-W32): the branches where the
 * reader is a **student** (a teacher or a receptionist at the branch reaches
 * none of them, deny by default), and the ids the assessment re-check hid.
 *
 * W8b (D-W39 item 10) adds the PERSONAL workspaces where the reader holds a
 * **linked, active** student profile — only the session kinds reach them
 * there (`WORKSPACE_SESSION_KINDS`) — and the live workspaces with a PENDING
 * invitation to the reader, the only place a `WORKSPACE_INVITATION` shows.
 * Neither is a relation: a workspace never joins `relationCenterIds`.
 */
export type NotificationReach = {
  relationCenterIds: string[];
  studentCenterIds?: string[];
  hiddenNoticeIds?: string[];
  workspaceCenterIds?: string[];
  invitationCenterIds?: string[];
  /** BUG4: the reader is a KayEdu admin now — the only one a `platform` notice shows to. */
  platformAdmin?: boolean;
  /** ADD2: the records this reader's links open now (`childRecordsOf`) — the only ones a `child` notice shows for. */
  childRecords?: readonly { centerId: string; studentProfileId: string }[];
  /** ADD2: the reader's own "it has closed" notices whose results they may open (`openClosedNoticeIds`). */
  closedNoticeIds?: readonly string[];
};

/** Never through a mere relation at the branch: each of these has a clause of its own below. */
const NOT_BY_RELATION: NotificationKind[] = [
  ...ASSESSMENT_NOTICE_KINDS,
  WORKSPACE_INVITATION,
  ...PLATFORM_KINDS,
  ...CHILD_KINDS,
  ...RESULTS_KINDS,
];

/**
 * The reader's own notices that pass the access re-check — one `where`, every
 * read. AA1 (D-AA1): never one they dismissed, nor a retired kind.
 */
export function visibleWhere(userId: string, reach: NotificationReach): Prisma.NotificationWhereInput {
  const hidden = reach.hiddenNoticeIds ?? [];
  return {
    userId,
    dismissedAt: null,
    kind: { notIn: [...HIDDEN_NOTICE_KINDS] },
    ...(hidden.length > 0 ? { id: { notIn: hidden } } : {}),
    OR: [
      { centerId: null },
      { centerId: { in: reach.relationCenterIds }, kind: { notIn: NOT_BY_RELATION } },
      { centerId: { in: reach.studentCenterIds ?? [] }, kind: { in: [...ASSESSMENT_NOTICE_KINDS] } },
      { kind: { in: REQUESTER_KINDS }, center: ACCESSIBLE_CENTER },
      { centerId: { in: reach.workspaceCenterIds ?? [] }, kind: { in: [...WORKSPACE_SESSION_KINDS] } },
      { centerId: { in: reach.invitationCenterIds ?? [] }, kind: WORKSPACE_INVITATION },
      // Y2 (D-Y02): a notice about the reader's own access is always theirs.
      { kind: { in: SELF_KINDS } },
      ...(reach.platformAdmin ? [{ kind: { in: PLATFORM_KINDS } }] : []),
      // ADD2 (D-ADD2-2): the branch AND the record, each time it is read.
      ...(reach.childRecords ?? []).map(({ centerId, studentProfileId }) => ({
        kind: { in: [...CHILD_KINDS] },
        centerId,
        payload: { path: ["studentProfileId"], equals: studentProfileId },
      })),
      ...(reach.closedNoticeIds?.length ? [{ kind: { in: [...RESULTS_KINDS] }, id: { in: [...reach.closedNoticeIds] } }] : []),
    ],
  };
}

export function countUnread(db: Db, userId: string, reach: NotificationReach): Promise<number> {
  return db.notification.count({ where: { ...visibleWhere(userId, reach), readAt: null } });
}

export async function listNotifications(
  db: Db,
  userId: string,
  reach: NotificationReach,
  page: { skip: number; take: number },
): Promise<{ rows: Notification[]; total: number }> {
  const where = visibleWhere(userId, reach);
  const [rows, total] = await Promise.all([
    db.notification.findMany({
      where,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip: page.skip,
      take: page.take,
    }),
    db.notification.count({ where }),
  ]);
  return { rows, total };
}

/**
 * Opens one notice: marks it read (once) and returns it, or null when it is
 * not the reader's or not visible to them — another person's id, or a hidden
 * one, is "not found" and stays untouched.
 */
export async function markNotificationRead(
  db: Db,
  userId: string,
  reach: NotificationReach,
  id: string,
  now: Date = new Date(),
): Promise<Notification | null> {
  const row = await db.notification.findFirst({ where: { AND: [visibleWhere(userId, reach), { id }] } });
  if (!row) return null;
  if (row.readAt) return row;
  await db.notification.updateMany({ where: { id: row.id, userId, readAt: null }, data: { readAt: now } });
  return { ...row, readAt: now };
}

/** "Mark all as read" — every unread notice the reader can see (hidden ones are left alone). */
export async function markAllNotificationsRead(
  db: Db,
  userId: string,
  reach: NotificationReach,
  now: Date = new Date(),
): Promise<number> {
  const { count } = await db.notification.updateMany({
    where: { AND: [visibleWhere(userId, reach), { readAt: null }] },
    data: { readAt: now },
  });
  return count;
}

/**
 * "Delete" on one notice (AA1, D-AA1): dismissed, never removed, so a notice
 * computed on read cannot come back. The reader's own visible rows only —
 * another person's id, or a hidden one, answers false and changes nothing.
 */
export async function dismissNotification(
  db: Db,
  userId: string,
  reach: NotificationReach,
  id: string,
  now: Date = new Date(),
): Promise<boolean> {
  const { count } = await db.notification.updateMany({
    where: { AND: [visibleWhere(userId, reach), { id }] },
    data: { dismissedAt: now },
  });
  return count === 1;
}

/** "Delete all read" (AA1) — every read notice the reader can see; unread and hidden ones are left alone. */
export async function dismissReadNotifications(
  db: Db,
  userId: string,
  reach: NotificationReach,
  now: Date = new Date(),
): Promise<number> {
  const { count } = await db.notification.updateMany({
    where: { AND: [visibleWhere(userId, reach), { readAt: { not: null } }] },
    data: { dismissedAt: now },
  });
  return count;
}

/** How many read notices "Delete all read" would clear — the button shows only when there is one. */
export function countRead(db: Db, userId: string, reach: NotificationReach): Promise<number> {
  return db.notification.count({ where: { AND: [visibleWhere(userId, reach), { readAt: { not: null } }] } });
}

// ── What the text names (read time) ─────────────────────────────────────────

/** A session's label source and slot, as `lib/session-label.ts` reads it. */
export type NotificationSession = {
  id: string;
  date: Date;
  startTime: string;
  endTime: string;
} & Prisma.SessionGetPayload<{ select: ReturnType<typeof sessionLabelSelect> }>;

export type NotificationClass = Prisma.ClassGroupGetPayload<{
  select: { id: true } & ReturnType<typeof sessionLabelSelect>["classGroup"]["select"];
}>;

export type NotificationAssessment = Prisma.AssessmentGetPayload<{
  select: {
    id: true;
    type: true;
    title: true;
    windowStart: true;
    windowEnd: true;
    deadline: true;
    session: { select: { timezone: true } };
    classGroup: ReturnType<typeof sessionLabelSelect>["classGroup"];
    examSession: { select: ReturnType<typeof examSessionLabelSelect> };
  };
}>;

export type NotificationSubjects = {
  /** `timeZone`: what an exam with no session is shown in (D-14, D-W32). */
  branches: Map<string, { name: string; nameEn: string | null; timeZone: string }>;
  classes: Map<string, NotificationClass>;
  sessions: Map<string, NotificationSession>;
  assessments: Map<string, NotificationAssessment>;
  /** W8b: a workspace's teacher (its owner's local name there), for an invitation notice. */
  workspaceTeachers: Map<string, string>;
  /** Y18: an education system's current names, for a year-end notice (global catalog rows). */
  educationSystems: Map<string, { nameAr: string; nameEn: string }>;
  /** Y21: an organization's current names, for a billing reminder (the admin's or its Owner's own). */
  organizations: Map<string, { name: string; nameEn: string | null }>;
  /** Y21: a premium teacher's platform name, for the admin's billing reminder. AA9: the other person of a family notice. */
  accounts: Map<string, { firstName: string; lastName: string; firstNameAr: string | null; lastNameAr: string | null }>;
  /** GO3B: the reader's own children, by account id — the name on a record they can see (`childNameOf`). */
  children: Map<string, PersonNameFields>;
  /** Y22: an announcement's text, both languages — the reader's is picked at render. */
  announcements: Map<string, { titleAr: string | null; titleEn: string | null; bodyAr: string | null; bodyEn: string | null }>;
  /**
   * Z13: a linked person as the notice's branch has them on file — keyed
   * `<centerId>:<userId>`, the branch's own record's name (rule 4) in the
   * reader's language; read through that branch's scope only.
   */
  linkedPeople: Map<string, string>;
  /**
   * A notice about one student record — `<centerId>:<studentProfileId>`, that
   * centre's own record: WORKSPACE_JOINED (AA10), STUDENT_NEW_NUMBER (GO3), and
   * the four about a teacher's own students (BUG5).
   */
  studentRecords: Map<string, string>;
  /** ADD5 (D-ADD5-8): `<sessionId>:<studentProfileId>` of a child who came and was not let in, and what was not done. */
  notLetIn: Map<string, AssessmentType>;
  /** AA14 (U4): a request the branch changed — by its id. */
  requests: Map<string, Awaited<ReturnType<typeof requestSubjects>>[number]>;
  /** BUG4: the entry a catalog request asks for now, both names — the branch's own words, or KayEdu's to answer. */
  catalogRequests: Map<string, { nameAr: string; nameEn: string }>;
};

/**
 * W8b (D-W39 item 7): the name a student is shown for a workspace's teacher —
 * the owner's own TEACHER record in that workspace (rule 4: a relationship's
 * local name), one scoped read per workspace. Only ever for workspaces the
 * reader holds an invitation from or a linked profile at.
 */
export async function workspaceTeacherNames(
  db: Db,
  centerIds: readonly string[],
  /** Z12: the reader's page language — names are shown in it. */
  locale: string,
): Promise<Map<string, string>> {
  return new Map([...(await workspaceTeachers(db, centerIds))].map(([centerId, name]) => [centerId, displayName(name, locale)]));
}

/** The same, both names — for a caller that has no language yet (BUG8: "Is this you?" about a workspace). */
export async function workspaceTeachers(db: Db, centerIds: readonly string[]): Promise<Map<string, PersonNameValues>> {
  const unique = [...new Set(centerIds)];
  if (unique.length === 0) return new Map();
  const centers = await db.center.findMany({
    where: { id: { in: unique }, kind: "PERSONAL" },
    select: { id: true, organization: { select: { ownerUserId: true } } },
  });
  const rows = await Promise.all(
    centers.map(async (center) => {
      const ownerUserId = center.organization.ownerUserId;
      if (!ownerUserId) return null;
      const membership = await db.membership.findFirst({
        where: scopedWhere(center.id, { userId: ownerUserId, role: "TEACHER" as const }),
        select: { firstName: true, lastName: true, firstNameAr: true, lastNameAr: true, user: { select: { firstName: true, lastName: true, firstNameAr: true, lastNameAr: true } } },
      });
      return membership ? ([center.id, localPersonName(membership, membership.user)] as const) : null;
    }),
  );
  return new Map(rows.filter((row): row is readonly [string, PersonNameValues] => row !== null));
}

/**
 * The current names a page of notices needs, loaded from their ids: the
 * branch, the class (catalog labels with that branch's own rename) and the
 * sessions (label and slot). One read per branch per entity — a union of
 * per-branch scoped reads (CLAUDE.md rule 1), never one `where` across
 * branches. Only rows the caller already read through `visibleWhere` are
 * passed in, so nothing here names what the reader could not open. A row
 * whose entity is gone simply has nothing in the map; the text falls back.
 */
export async function loadNotificationSubjects(
  db: Db,
  rows: readonly (Pick<Notification, "kind" | "centerId" | "payload"> & Partial<Pick<Notification, "userId">>)[],
  /** Z12: the reader's language — a person named in a notice is shown in it, at read time. */
  locale: string = "en",
): Promise<NotificationSubjects> {
  const byCenter = new Map<
    string,
    { classIds: Set<string>; sessionIds: Set<string>; assessmentIds: Set<string>; linkedUserIds: Set<string>; profileIds: Set<string>; requestIds: Set<string>; answeredIds: Set<string>; catalogRequestIds: Set<string>; absentAtIds: Set<string> }
  >();
  for (const row of rows) {
    if (!row.centerId || !isIdsOnlyPayload(row.kind, row.payload)) continue;
    const entry = byCenter.get(row.centerId) ?? {
      classIds: new Set<string>(),
      sessionIds: new Set<string>(),
      assessmentIds: new Set<string>(),
      linkedUserIds: new Set<string>(),
      profileIds: new Set<string>(),
      requestIds: new Set<string>(),
      answeredIds: new Set<string>(),
      catalogRequestIds: new Set<string>(),
      absentAtIds: new Set<string>(),
    };
    const payload = row.payload;
    // AA14 (U4): what was asked, and by whom (this branch's record of them).
    if (payload.requestId) entry.requestIds.add(payload.requestId);
    // BUG5: an answered request also says which session or class it was about.
    if (payload.requestId && (REQUEST_ANSWER_KINDS as readonly NotificationKind[]).includes(row.kind)) entry.answeredIds.add(payload.requestId);
    // BUG4: the entry a branch asked KayEdu for.
    if (payload.catalogRequestId) entry.catalogRequestIds.add(payload.catalogRequestId);
    // AA10 (T33): the workspace's own record of who joined through a link.
    // GO3: the branch's own record of the student whose number changed.
    // BUG5: …and of the student a teacher added or took off. Always the row's own branch.
    if (payload.studentProfileId) entry.profileIds.add(payload.studentProfileId);
    // ADD5: a child who was absent there may have come and not been let in.
    if (row.kind === "CHILD_ABSENT") entry.absentAtIds.add(payload.sessionId);
    // Z13: the person a branch's link notice names (its own record of them).
    // BUG5: …and the teacher who added or took off a student.
    if (row.kind === ACCOUNT_LINKED_BRANCH && payload.userId) entry.linkedUserIds.add(payload.userId);
    if (payload.teacherUserId) entry.linkedUserIds.add(payload.teacherUserId);
    if (payload.classGroupId) entry.classIds.add(payload.classGroupId);
    if (payload.assessmentId) entry.assessmentIds.add(payload.assessmentId);
    for (const key of ["sessionId", "newSessionId"] as const) {
      if (payload[key]) entry.sessionIds.add(payload[key]);
    }
    byCenter.set(row.centerId, entry);
  }

  const centerIds = [...byCenter.keys()];
  const invitationCenterIds = rows
    .filter((row) => row.kind === WORKSPACE_INVITATION && row.centerId)
    .map((row) => row.centerId as string);
  const systemIds = [
    ...new Set(
      rows
        .filter((row) => row.kind === GRADE_YEAR_END && isIdsOnlyPayload(row.kind, row.payload))
        .map((row) => (row.payload as Record<string, string>).systemId),
    ),
  ];
  // Y21: billing reminders name an organization or (the admin's) a premium teacher.
  const payloadIds = (key: "organizationId" | "userId" | "announcementId") => [
    ...new Set(
      rows
        .filter((row) => isIdsOnlyPayload(row.kind, row.payload))
        .map((row) => (row.payload as Record<string, string>)[key])
        .filter((value): value is string => typeof value === "string"),
    ),
  ];
  const organizationIds = payloadIds("organizationId");
  // Y21's premium-teacher name — a Z13 link notice's person is named by the
  // branch's record — and AA9's family notices: the other person's account name.
  const accountIds = [
    ...new Set(
      rows
        .filter((row) => row.kind !== ACCOUNT_LINKED_BRANCH && isIdsOnlyPayload(row.kind, row.payload))
        .flatMap((row) => {
          const payload = row.payload as Record<string, string>;
          return [payload.userId, payload.studentUserId, payload.parentUserId];
        })
        .filter((value): value is string => typeof value === "string"),
    ),
  ];
  // GO3B (D-GO3B-4): the parent a family notice speaks to reads the child's name
  // from a record they can see.
  const parentId = rows.find((row) => row.userId && payloadStudentId(row))?.userId;
  // Y22: an announcement notice names its announcement (KayEdu's own text).
  const announcementIds = payloadIds("announcementId");
  const [branches, perCenter, workspaceTeachers, educationSystems, organizations, accounts, announcements, children] = await Promise.all([
    centerIds.length
      ? db.center.findMany({
          where: { id: { in: centerIds } },
          select: { id: true, name: true, nameEn: true, settings: { select: { timezone: true } } },
        })
      : Promise.resolve([]),
    Promise.all(
      [...byCenter.entries()].map(async ([centerId, wanted]) => {
        const label = sessionLabelSelect(centerId);
        const linkedIds = [...wanted.linkedUserIds];
        const [classes, sessions, assessments, linkedProfiles, linkedMemberships, joinedProfiles, requests, catalogRequests, turnedAway] = await Promise.all([
          wanted.classIds.size
            ? db.classGroup.findMany({
                where: scopedWhere(centerId, { id: { in: [...wanted.classIds] } }),
                select: { id: true, ...label.classGroup.select },
              })
            : Promise.resolve([]),
          wanted.sessionIds.size
            ? db.session.findMany({
                where: scopedWhere(centerId, { id: { in: [...wanted.sessionIds] } }),
                select: { id: true, date: true, startTime: true, endTime: true, ...label },
              })
            : Promise.resolve([]),
          // Never a question or a correct mark: the title, the class and the times.
          wanted.assessmentIds.size
            ? db.assessment.findMany({
                where: scopedWhere(centerId, { id: { in: [...wanted.assessmentIds] } }),
                select: {
                  id: true,
                  type: true,
                  title: true,
                  windowStart: true,
                  windowEnd: true,
                  deadline: true,
                  session: { select: { timezone: true } },
                  classGroup: label.classGroup,
                  examSession: { select: examSessionLabelSelect(centerId) },
                },
              })
            : Promise.resolve([]),
          // Z13: this branch's own record of a linked person — a student profile or a teacher membership.
          linkedIds.length
            ? db.studentProfile.findMany({
                where: scopedWhere(centerId, { userId: { in: linkedIds } }),
                select: { userId: true, ...LOCAL_NAME_SELECT },
              })
            : Promise.resolve([]),
          linkedIds.length
            ? db.membership.findMany({
                where: scopedWhere(centerId, { userId: { in: linkedIds }, role: "TEACHER" as const }),
                select: { userId: true, ...LOCAL_NAME_SELECT },
              })
            : Promise.resolve([]),
          wanted.profileIds.size
            ? db.studentProfile.findMany({
                where: scopedWhere(centerId, { id: { in: [...wanted.profileIds] } }),
                select: { id: true, ...LOCAL_NAME_SELECT },
              })
            : Promise.resolve([]),
          wanted.requestIds.size ? requestSubjects(db, centerId, [...wanted.requestIds], wanted.answeredIds, locale) : Promise.resolve([]),
          wanted.catalogRequestIds.size
            ? db.catalogRequest.findMany({
                where: scopedWhere(centerId, { id: { in: [...wanted.catalogRequestIds] } }),
                select: { id: true, nameAr: true, nameEn: true },
              })
            : Promise.resolve([]),
          wanted.absentAtIds.size
            ? db.sessionAttendee.findMany({
                where: scopedWhere(centerId, {
                  sessionId: { in: [...wanted.absentAtIds] },
                  studentProfileId: { in: [...wanted.profileIds] },
                  notLetIn: { not: null },
                }),
                select: { sessionId: true, studentProfileId: true, notLetIn: true },
              })
            : Promise.resolve([]),
        ]);
        const linked = new Map<string, string>();
        for (const record of [...linkedMemberships, ...linkedProfiles]) {
          linked.set(`${centerId}:${record.userId}`, localDisplayName(record, record.user, locale));
        }
        const profiles = new Map<string, string>();
        for (const record of joinedProfiles) profiles.set(`${centerId}:${record.id}`, localDisplayName(record, record.user, locale));
        return { classes, sessions, assessments, linked, profiles, requests, catalogRequests, turnedAway };
      }),
    ),
    workspaceTeacherNames(db, invitationCenterIds, locale),
    systemIds.length
      ? db.catalogEducationSystem.findMany({ where: { id: { in: systemIds } }, select: { id: true, nameAr: true, nameEn: true } })
      : Promise.resolve([]),
    organizationIds.length
      ? db.organization.findMany({ where: { id: { in: organizationIds } }, select: { id: true, name: true, nameEn: true } })
      : Promise.resolve([]),
    accountIds.length
      ? db.user.findMany({ where: { id: { in: accountIds } }, select: { id: true, firstName: true, lastName: true, firstNameAr: true, lastNameAr: true } })
      : Promise.resolve([]),
    announcementIds.length
      ? db.platformAnnouncement.findMany({
          where: { id: { in: announcementIds } },
          select: { id: true, titleAr: true, titleEn: true, bodyAr: true, bodyEn: true },
        })
      : Promise.resolve([]),
    parentId ? activeChildLinks(db, parentId) : Promise.resolve([]),
  ]);

  return {
    branches: new Map(
      branches.map((branch) => [
        branch.id,
        { name: branch.name, nameEn: branch.nameEn, timeZone: centreTimeZone(branch.settings) },
      ]),
    ),
    classes: new Map(perCenter.flatMap((entry) => entry.classes.map((row) => [row.id, row] as const))),
    sessions: new Map(perCenter.flatMap((entry) => entry.sessions.map((row) => [row.id, row] as const))),
    assessments: new Map(perCenter.flatMap((entry) => entry.assessments.map((row) => [row.id, row] as const))),
    workspaceTeachers,
    educationSystems: new Map(educationSystems.map((row) => [row.id, { nameAr: row.nameAr, nameEn: row.nameEn }])),
    organizations: new Map(organizations.map((row) => [row.id, { name: row.name, nameEn: row.nameEn }])),
    accounts: new Map(accounts.map((row) => [row.id, { firstName: row.firstName, lastName: row.lastName, firstNameAr: row.firstNameAr, lastNameAr: row.lastNameAr }])),
    children: new Map(children.map((link) => [link.studentUserId, childNameOf(link)])),
    announcements: new Map(announcements.map(({ id, ...text }) => [id, text])),
    linkedPeople: new Map(perCenter.flatMap((entry) => [...entry.linked])),
    // "<centerId>:<studentProfileId>" → that centre's own record's name.
    studentRecords: new Map(perCenter.flatMap((entry) => [...entry.profiles])),
    notLetIn: new Map(perCenter.flatMap((entry) => entry.turnedAway.map((row) => [`${row.sessionId}:${row.studentProfileId}`, row.notLetIn!] as const))),
    requests: new Map(perCenter.flatMap((entry) => entry.requests.map((row) => [row.id, row] as const))),
    catalogRequests: new Map(perCenter.flatMap((entry) => entry.catalogRequests.map((row) => [row.id, row] as const))),
  };
}

/** The child a parent's own notice is about. */
function payloadStudentId(row: Pick<Notification, "kind" | "payload">): string | undefined {
  return isIdsOnlyPayload(row.kind, row.payload) ? (row.payload as Record<string, string>).studentUserId : undefined;
}

/**
 * AA14 (U4): a request a notice names — its type, the teacher (this branch's
 * record, else their account) and the deadline, as they are now. BUG5: for an
 * answered one, also the session or class it was about, and the day it asked for.
 */
async function requestSubjects(db: Db, centerId: string, ids: string[], answered: ReadonlySet<string>, locale: string) {
  const rows = await db.changeRequest.findMany({
    where: scopedWhere(centerId, { id: { in: ids } }),
    select: { id: true, type: true, requestedBy: true, confirmBy: true, payload: true },
  });
  const userIds = [...new Set(rows.map((row) => row.requestedBy))];
  const about = new Map(rows.filter((row) => answered.has(row.id)).map((row) => [row.id, requestTarget(row)] as const));
  const sessionIds = [...about.values()].flatMap((target) => (target.sessionId ? [target.sessionId] : []));
  const classIds = [...about.values()].flatMap((target) => (target.classGroupId ? [target.classGroupId] : []));
  const label = sessionLabelSelect(centerId);
  const [members, accounts, sessions, classes] = await Promise.all([
    db.membership.findMany({
      where: scopedWhere(centerId, { userId: { in: userIds }, role: "TEACHER" as const }),
      select: { userId: true, ...LOCAL_NAME_SELECT },
    }),
    db.user.findMany({
      where: { id: { in: userIds } },
      select: { id: true, firstName: true, lastName: true, firstNameAr: true, lastNameAr: true },
    }),
    sessionIds.length
      ? db.session.findMany({
          where: scopedWhere(centerId, { id: { in: sessionIds } }),
          select: { id: true, date: true, startTime: true, endTime: true, ...label },
        })
      : Promise.resolve([]),
    classIds.length
      ? db.classGroup.findMany({ where: scopedWhere(centerId, { id: { in: classIds } }), select: { id: true, ...label.classGroup.select } })
      : Promise.resolve([]),
  ]);
  const sessionById = new Map(sessions.map((row) => [row.id, row]));
  const classById = new Map(classes.map((row) => [row.id, row]));
  const names = new Map([
    ...accounts.map((user) => [user.id, displayName(user, locale)] as const),
    ...members.map((member) => [member.userId, localDisplayName(member, member.user, locale)] as const),
  ]);
  return rows.map((row) => {
    const target = about.get(row.id);
    return {
      id: row.id,
      type: row.type,
      teacher: names.get(row.requestedBy) ?? "",
      confirmBy: row.confirmBy,
      session: target?.sessionId ? (sessionById.get(target.sessionId) ?? null) : null,
      classGroup: target?.classGroupId ? (classById.get(target.classGroupId) ?? null) : null,
      asked: target?.asked ?? null,
    };
  });
}

/** BUG5: what a request was about: a session that exists, a class that exists, and the day and time a new session was asked for. */
function requestTarget(row: { type: ChangeRequestType; payload: Prisma.JsonValue }): {
  sessionId: string | null;
  classGroupId: string | null;
  asked: { date: string; startTime: string; endTime: string } | null;
} {
  if (isScheduleRequestType(row.type)) return { ...scheduleRequestTarget(row.type, row.payload), asked: null };
  // A new class and "bring my own students" (ADD6) name nothing that exists yet.
  if (row.type !== "NEW_SESSION") return { sessionId: null, classGroupId: null, asked: null };
  const { classGroupId, date, startTime, endTime } = readSessionRequest(row.payload);
  return { sessionId: null, classGroupId, asked: /^\d{4}-\d{2}-\d{2}$/.test(date) ? { date, startTime, endTime } : null };
}

/** Z13: a local record's name pair, with the account's as the fallback (rule 4). */
const LOCAL_NAME_SELECT = {
  firstName: true,
  lastName: true,
  firstNameAr: true,
  lastNameAr: true,
  user: { select: { firstName: true, lastName: true, firstNameAr: true, lastNameAr: true } },
} as const;
