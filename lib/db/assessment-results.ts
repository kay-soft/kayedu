import type { AssessmentFinalisedBy, Prisma, PrismaClient } from "@prisma/client";

// Relative imports on purpose — `npm run check:assessments` calls this module
// directly, outside Next (the lib/db/assessments.ts discipline).
import {
  analyseQuestions,
  answerOutcome,
  buildResultRows,
  outsideTeacherHistory,
  summariseResults,
  type AnalysisQuestion,
  type AnswerOutcome,
  type ResultRow,
  type ResultSummary,
} from "../assessment-results.ts";
import {
  attemptEnd,
  finalisationDue,
  hasClosed,
  hasEssay,
  percentage,
  totalPoints,
  type AssessmentTiming,
  type GradingStatus,
  type QuestionKind,
  type ScoreMode,
} from "../assessments.ts";
import { can } from "../auth/permissions.ts";
import { centreTimeZone } from "../scheduling.ts";
import { finaliseIfDue } from "./assessment-attempts.ts";
import { activeEnrolmentWhere, checkedInWhere, examSessionLabelSelect, type AssessmentPlace } from "./assessment-audience.ts";
import { assistantMayAt } from "./assistant-acting.ts";
import { classLabelSelect, sessionZone, teacherStillActive, type AssessmentActor, type AssessmentTeacher } from "./assessments.ts";
import { loadPermissionGrants } from "./permissions.ts";
import { teacherPortalHistoryFloor } from "./teacher-portal.ts";
import { assistantReadFloor, teacherHistoryFloor } from "./visibility.ts";
import { resolveWorkspaceAccess, workspaceCan } from "./workspaces.ts";
import { scopedWhere } from "./tenant-scope.ts";
import { localDisplayName, localPersonName, otherLanguageName } from "../person-name.ts";
import { assessmentPlaceLabel, type SessionLabelSource } from "../session-label.ts";

/**
 * The teacher's results (W4, D-W11, D-W33), one branch at a time: a page in All
 * branches runs a read per branch and takes the one that finds the row (U7, rule
 * 1), so the branch comes from the assessment, never from a posted centre id.
 *
 * **This is a separate path from the student's (rule 11).** It reads correctness
 * freely, because only the owning teacher reaches it: `lib/db/assessment-attempts.ts`
 * and its serializer are not used for any read here. No centre, student, parent or
 * admin file imports this module (`check:assessments`, statically).
 *
 * **Authority, re-read on every call.** The actor and the owning teacher are
 * separate parameters. The actor is the teacher, or (W7b, D-W37) an assistant
 * for whom `assistantCan` grants `assessments.review` (Manage covers it) for this
 * teacher at this branch, re-resolved here. The membership must still be an
 * ACTIVE TEACHER one, and the branch must still grant `assessment.manage.own`. A
 * forged or stale `AssessmentTeacher` gets `forbidden`, whoever passes it.
 *
 * **The window.** The teacher reads within their own `teacherHistoryDays`; an
 * assistant within the stricter of that and the branch's teacher window
 * (`teacherDataVisibilityDays`, D-W19) — both re-read here, never passed in.
 *
 * **PERSONAL workspaces (W9, D-W42 items 8, 9).** No matrix cell exists there:
 * the authority is the owner's fixed `workspace.assessments.manage`
 * (`workspaceCan` on the workspace re-resolved for the owning teacher). Reads
 * never need premium, so a lapsed or archived workspace keeps its results. The
 * window is `teacherHistoryDays` only, for the teacher and the assistant alike —
 * a workspace is not bound by a centre window (D-W19, D-W41 item 5).
 *
 * **Every read finalises what is due first (D-W10)**, so a student who ran out of
 * time with nothing reading their attempt still shows as Submitted.
 */

export type ResultsRefusal = "forbidden" | "notFound" | "draft";

const NAME_SELECT = { firstName: true, lastName: true, firstNameAr: true, lastNameAr: true, user: { select: { firstName: true, lastName: true, firstNameAr: true, lastNameAr: true } } } as const;

function studentName(
  row: Parameters<typeof localDisplayName>[0] & { user: Parameters<typeof localDisplayName>[1] },
  locale: string,
): string {
  return localDisplayName(row, row.user, locale);
}

/**
 * The results authority — and, since AA11 (D-AA11-5), the essay marker's: the
 * teacher, or their assistant with `assessments.review` (Manage covers it);
 * the ACTIVE TEACHER membership; the branch's `assessment.manage.own` cell, or
 * in a workspace the owner's fixed capability. Takes a transaction client, so
 * the grader re-reads all of it inside its own write.
 */
export async function holdsResultsAuthority(
  db: PrismaClient | Prisma.TransactionClient,
  actor: AssessmentActor,
  teacher: AssessmentTeacher,
): Promise<boolean> {
  // W7b: anyone but the teacher must be their assistant with review rights here.
  if (
    actor.userId !== teacher.userId &&
    !(await assistantMayAt(db, {
      assistantUserId: actor.userId,
      teacherUserId: teacher.userId,
      centerId: teacher.centerId,
      permission: "assessments.review",
    }))
  ) {
    return false;
  }
  if (!(await teacherStillActive(db, teacher))) return false;
  const centre = await db.center.findUnique({ where: { id: teacher.centerId }, select: { kind: true } });
  if (!centre) return false;
  if (centre.kind === "PERSONAL") {
    // W9: owning the workspace with its TEACHER membership and the fixed capability.
    const access = await resolveWorkspaceAccess(db, teacher.userId, teacher.centerId);
    return access !== null && access.membershipId === teacher.membershipId && workspaceCan({ workspace: access }, "workspace.assessments.manage");
  }
  const grants = await loadPermissionGrants(db, teacher.centerId, "TEACHER");
  return can("TEACHER", "assessment.manage.own", grants);
}

/** The owner's PUBLISHED row inside their history window, or why not. */
async function ownedPublished(db: PrismaClient, actor: AssessmentActor, teacher: AssessmentTeacher, assessmentId: string, now: Date) {
  if (!(await holdsResultsAuthority(db, actor, teacher))) return { ok: false, error: "forbidden" } as const;
  const { centerId } = teacher;
  const row = await db.assessment.findFirst({
    where: scopedWhere(centerId, { id: assessmentId, teacherMembershipId: teacher.membershipId }),
    select: {
      id: true,
      type: true,
      status: true,
      title: true,
      windowStart: true,
      windowEnd: true,
      deadline: true,
      durationMinutes: true,
      oneSitting: true,
      showScore: true,
      scoreMode: true,
      classGroupId: true,
      classGroup: { select: classLabelSelect(centerId) },
      examSessionId: true,
      examSession: { select: examSessionLabelSelect(centerId) },
      session: { select: { date: true, startTime: true, endTime: true, timezone: true } },
    },
  });
  if (!row) return { ok: false, error: "notFound" } as const;
  if (row.status !== "PUBLISHED") return { ok: false, error: "draft" } as const;

  const [user, settings, centre] = await Promise.all([
    db.user.findUniqueOrThrow({ where: { id: teacher.userId }, select: { teacherHistoryDays: true } }),
    db.centerSettings.findFirst({
      where: scopedWhere(centerId, {}),
      select: { timezone: true, centerDataVisibilityDays: true, teacherDataVisibilityDays: true },
    }),
    db.center.findUniqueOrThrow({ where: { id: centerId }, select: { kind: true } }),
  ]);
  const zone = row.session ? sessionZone(row.session, centreTimeZone(settings)) : centreTimeZone(settings);
  const floor =
    actor.userId === teacher.userId
      ? teacherPortalHistoryFloor({ user, settings }, now)
      : centre.kind === "PERSONAL"
        ? teacherHistoryFloor(user.teacherHistoryDays, centreTimeZone(settings), now)
        : assistantReadFloor({ settings, teacherHistoryDays: user.teacherHistoryDays }, now);
  if (outsideTeacherHistory(row, zone, floor)) {
    return { ok: false, error: "notFound" } as const;
  }
  return { ok: true, row, zone } as const;
}

/** D-W10: the one lazy finaliser, for each open attempt already over. */
async function finaliseDue(db: PrismaClient, centerId: string, assessmentId: string, timing: AssessmentTiming, now: Date) {
  const open = await db.assessmentAttempt.findMany({
    where: scopedWhere(centerId, { assessmentId, submittedAt: null }),
    select: { id: true, startedAt: true, lastSeenAt: true },
  });
  for (const attempt of open) {
    if (finalisationDue(timing, attempt, now)) await finaliseIfDue(db, centerId, attempt.id, now);
  }
}

/**
 * Who the exam or homework is for now (lib/db/assessment-audience.ts), with
 * their names: the class's ACTIVE enrolments, or — attached to an exam session
 * (BUG7) — the students checked in to it, enrolled in the class or not.
 */
async function audienceRows(db: PrismaClient, centerId: string, place: AssessmentPlace) {
  if (place.examSessionId) {
    const rows = await db.sessionAttendee.findMany({
      where: { ...checkedInWhere(centerId, [place.examSessionId]), studentProfile: { active: true } },
      select: { studentProfileId: true, recordedAt: true, studentProfile: { select: NAME_SELECT } },
    });
    return rows.flatMap((row) =>
      row.studentProfileId && row.studentProfile
        ? [{ studentProfileId: row.studentProfileId, joinedAt: row.recordedAt, studentProfile: row.studentProfile }]
        : [],
    );
  }
  if (!place.classGroupId) return [];
  const rows = await db.enrollment.findMany({
    where: activeEnrolmentWhere(centerId, [place.classGroupId]),
    select: { studentProfileId: true, enrolledAt: true, studentProfile: { select: NAME_SELECT } },
  });
  return rows.map(({ enrolledAt, ...row }) => ({ ...row, joinedAt: enrolledAt }));
}

// ── The results page ───────────────────────────────────────────────────────

export type AssessmentResults = {
  id: string;
  type: AssessmentTiming["type"];
  title: string;
  windowStart: Date | null;
  windowEnd: Date | null;
  deadline: Date | null;
  durationMinutes: number | null;
  oneSitting: boolean;
  /** The session's frozen timezone, else the branch's. */
  zone: string;
  closed: boolean;
  /** What it is about, for `sessionDisplayName`: its class, or the one-time exam session. */
  about: SessionLabelSource;
  /** BUG7: attached to an exam session — its students are the ones checked in, not the class's. */
  forCheckedIn: boolean;
  questionCount: number;
  totalPoints: number;
  /** AA11: how the result is shown, and whether any question is an essay. */
  scoreMode: ScoreMode;
  hasEssay: boolean;
  summary: ResultSummary;
  students: ResultRow[];
  questions: AnalysisQuestion[];
};

export type ResultsRead = { ok: true; results: AssessmentResults } | { ok: false; error: ResultsRefusal };

export async function readAssessmentResults(
  db: PrismaClient,
  actor: AssessmentActor,
  teacher: AssessmentTeacher,
  assessmentId: string,
  now: Date,
  /** Z12: the reader's page language — the students' names are shown in it (the pages pass it; gates read English). */
  locale: string = "en",
): Promise<ResultsRead> {
  const owned = await ownedPublished(db, actor, teacher, assessmentId, now);
  if (!owned.ok) return owned;
  const { row, zone } = owned;
  const { centerId } = teacher;
  await finaliseDue(db, centerId, assessmentId, row, now);

  const [audience, attempts, questions, groups, essayMarks] = await Promise.all([
    audienceRows(db, centerId, row),
    db.assessmentAttempt.findMany({
      where: scopedWhere(centerId, { assessmentId }),
      select: {
        id: true,
        studentProfileId: true,
        startedAt: true,
        submittedAt: true,
        finalisedBy: true,
        score: true,
        maxScore: true,
        gradingStatus: true,
        studentProfile: { select: NAME_SELECT },
      },
    }),
    db.assessmentQuestion.findMany({
      where: scopedWhere(centerId, { assessmentId }),
      orderBy: { position: "asc" },
      select: {
        id: true,
        kind: true,
        text: true,
        points: true,
        options: { orderBy: { position: "asc" }, select: { id: true, text: true, isCorrect: true } },
      },
    }),
    db.assessmentAnswer.groupBy({
      by: ["questionId", "optionId", "isCorrect"],
      where: scopedWhere(centerId, { attempt: { assessmentId, submittedAt: { not: null } } }),
      _count: { _all: true },
    }),
    // AA11 (D-AA11-8): each essay's marks over GRADED attempts only.
    db.assessmentAnswer.groupBy({
      by: ["questionId"],
      where: scopedWhere(centerId, {
        attempt: { assessmentId, gradingStatus: "GRADED" as const },
        question: { kind: "ESSAY" as const },
        gradedPoints: { not: null },
      }),
      _sum: { gradedPoints: true },
      _count: { _all: true },
    }),
  ]);

  const students = buildResultRows(
    row,
    audience.map((member) => ({
      studentProfileId: member.studentProfileId,
      name: studentName(member.studentProfile, locale),
      altName: otherLanguageName(localPersonName(member.studentProfile, member.studentProfile.user), locale),
      enrolledAt: member.joinedAt,
    })),
    attempts.map((attempt) => ({
      ...attempt,
      name: studentName(attempt.studentProfile, locale),
      altName: otherLanguageName(localPersonName(attempt.studentProfile, attempt.studentProfile.user), locale),
    })),
    now,
  );
  const summary = summariseResults(students);

  return {
    ok: true,
    results: {
      id: row.id,
      type: row.type,
      title: row.title,
      windowStart: row.windowStart,
      windowEnd: row.windowEnd,
      deadline: row.deadline,
      durationMinutes: row.durationMinutes,
      oneSitting: row.oneSitting,
      zone,
      closed: hasClosed(row, now),
      about: assessmentPlaceLabel(row),
      forCheckedIn: row.examSessionId !== null,
      questionCount: questions.length,
      totalPoints: totalPoints(questions),
      scoreMode: row.scoreMode,
      hasEssay: hasEssay(questions),
      summary,
      students,
      questions: analyseQuestions(
        questions,
        groups.map((group) => ({ questionId: group.questionId, optionId: group.optionId, isCorrect: group.isCorrect, count: group._count._all })),
        summary.submitted,
        essayMarks.map((group) => ({ questionId: group.questionId, sum: group._sum.gradedPoints ?? 0, count: group._count._all })),
      ),
    },
  };
}

// ── One student's answers ──────────────────────────────────────────────────

export type ResultAnswer = {
  id: string;
  /** AA11: an essay carries `essay` and no options. */
  kind: QuestionKind;
  text: string;
  points: number;
  pointsAwarded: number;
  chosenOptionId: string | null;
  correctOptionId: string | null;
  outcome: AnswerOutcome;
  options: { id: string; text: string }[];
  /** AA11: the student's text and its mark (null = not marked yet). Null on a multiple-choice question. */
  essay: { answer: string | null; gradedPoints: number | null; feedback: string | null } | null;
};

export type AttemptResult = {
  attemptId: string;
  assessmentId: string;
  title: string;
  zone: string;
  studentName: string;
  left: boolean;
  /** BUG7: `left` then means "no longer checked in". */
  forCheckedIn: boolean;
  startedAt: Date;
  submittedAt: Date | null;
  finalisedBy: AssessmentFinalisedBy | null;
  score: number | null;
  maxScore: number | null;
  percentage: number | null;
  timeTakenMs: number | null;
  /** Set only while in progress. */
  timeLeftMs: number | null;
  /** Null while in progress: nothing a student has picked shows before it is final. */
  answers: ResultAnswer[] | null;
  /** AA11: the attempt's marking (null while in progress), its multiple-choice points, and how the result shows. */
  gradingStatus: GradingStatus | null;
  autoScore: number | null;
  scoreMode: ScoreMode;
};

export type AttemptResultRead = { ok: true; attempt: AttemptResult } | { ok: false; error: ResultsRefusal };

/** Each question in the assessment's order, not the attempt's shuffled one (D-W33). */
export async function readAttemptResult(
  db: PrismaClient,
  actor: AssessmentActor,
  teacher: AssessmentTeacher,
  assessmentId: string,
  attemptId: string,
  now: Date,
  /** Z12: the reader's page language (the pages pass it; gates read English). */
  locale: string = "en",
): Promise<AttemptResultRead> {
  const owned = await ownedPublished(db, actor, teacher, assessmentId, now);
  if (!owned.ok) return owned;
  const { row, zone } = owned;
  const { centerId } = teacher;

  // Only on this assessment's own attempt, so an id from elsewhere finalises nothing.
  const found = await db.assessmentAttempt.findFirst({
    where: scopedWhere(centerId, { id: attemptId, assessmentId }),
    select: { id: true },
  });
  if (!found) return { ok: false, error: "notFound" };
  await finaliseIfDue(db, centerId, attemptId, now);

  const attempt = await db.assessmentAttempt.findFirstOrThrow({
    where: scopedWhere(centerId, { id: attemptId, assessmentId }),
    select: {
      id: true,
      studentProfileId: true,
      startedAt: true,
      submittedAt: true,
      finalisedBy: true,
      score: true,
      maxScore: true,
      gradingStatus: true,
      autoScore: true,
      studentProfile: { select: NAME_SELECT },
    },
  });
  const inIt = row.examSessionId
    ? await db.sessionAttendee.findFirst({
        where: { ...checkedInWhere(centerId, [row.examSessionId]), studentProfileId: attempt.studentProfileId, studentProfile: { active: true } },
        select: { id: true },
      })
    : row.classGroupId
      ? await db.enrollment.findFirst({
          where: { ...activeEnrolmentWhere(centerId, [row.classGroupId]), studentProfileId: attempt.studentProfileId },
          select: { id: true },
        })
      : null;

  const base = {
    attemptId: attempt.id,
    assessmentId,
    title: row.title,
    zone,
    studentName: studentName(attempt.studentProfile, locale),
    left: inIt === null,
    forCheckedIn: row.examSessionId !== null,
    startedAt: attempt.startedAt,
    scoreMode: row.scoreMode,
  };

  if (!attempt.submittedAt) {
    return {
      ok: true,
      attempt: {
        ...base,
        submittedAt: null,
        finalisedBy: null,
        score: null,
        maxScore: null,
        percentage: null,
        timeTakenMs: null,
        timeLeftMs: Math.max(0, attemptEnd(row, attempt.startedAt).getTime() - now.getTime()),
        answers: null,
        gradingStatus: null,
        autoScore: null,
      },
    };
  }

  const [questions, answers] = await Promise.all([
    db.assessmentQuestion.findMany({
      where: scopedWhere(centerId, { assessmentId }),
      orderBy: { position: "asc" },
      select: {
        id: true,
        kind: true,
        text: true,
        points: true,
        options: { orderBy: { position: "asc" }, select: { id: true, text: true, isCorrect: true } },
      },
    }),
    db.assessmentAnswer.findMany({
      where: scopedWhere(centerId, { attemptId }),
      // AA11: an essay's text and its mark — never who marked it on this read.
      select: { questionId: true, optionId: true, isCorrect: true, pointsAwarded: true, text: true, gradedPoints: true, feedback: true },
    }),
  ]);
  const byQuestion = new Map(answers.map((answer) => [answer.questionId, answer]));
  const { score, maxScore } = attempt;

  return {
    ok: true,
    attempt: {
      ...base,
      submittedAt: attempt.submittedAt,
      finalisedBy: attempt.finalisedBy,
      score,
      maxScore,
      percentage: score !== null && maxScore !== null ? percentage(score, maxScore) : null,
      timeTakenMs: Math.max(0, attempt.submittedAt.getTime() - attempt.startedAt.getTime()),
      timeLeftMs: null,
      gradingStatus: attempt.gradingStatus,
      autoScore: attempt.autoScore,
      answers: questions.map((question) => {
        const answer = byQuestion.get(question.id);
        const essay = question.kind === "ESSAY";
        return {
          id: question.id,
          kind: question.kind,
          text: question.text,
          points: question.points,
          pointsAwarded: essay ? (answer?.gradedPoints ?? 0) : (answer?.pointsAwarded ?? 0),
          chosenOptionId: essay ? null : (answer?.optionId ?? null),
          correctOptionId: essay ? null : (question.options.find((option) => option.isCorrect)?.id ?? null),
          outcome: answerOutcome(essay ? null : answer),
          options: question.options.map((option) => ({ id: option.id, text: option.text })),
          essay: essay
            ? { answer: answer?.text ?? null, gradedPoints: answer?.gradedPoints ?? null, feedback: answer?.feedback ?? null }
            : null,
        };
      }),
    },
  };
}

// ── "submitted / eligible" on a list ───────────────────────────────────────

/** AA11: `toGrade` — final attempts whose essays wait for a mark (PENDING). */
export type ResultProgress = { submitted: number; eligible: number; toGrade: number };

/**
 * The teacher's lists: for the ids given, re-reads the owner's published rows,
 * finalises what is due, then counts through `buildResultRows`, so a list can never
 * disagree with the page. Empty when the actor holds no authority here.
 */
export async function assessmentResultProgress(
  db: PrismaClient,
  actor: AssessmentActor,
  teacher: AssessmentTeacher,
  assessmentIds: readonly string[],
  now: Date,
): Promise<Map<string, ResultProgress>> {
  const progress = new Map<string, ResultProgress>();
  if (assessmentIds.length === 0 || !(await holdsResultsAuthority(db, actor, teacher))) return progress;
  const { centerId } = teacher;

  const published = await db.assessment.findMany({
    where: scopedWhere(centerId, {
      id: { in: [...assessmentIds] },
      teacherMembershipId: teacher.membershipId,
      status: "PUBLISHED" as const,
    }),
    select: { id: true, type: true, windowStart: true, windowEnd: true, deadline: true, durationMinutes: true, oneSitting: true, classGroupId: true, examSessionId: true },
  });
  if (published.length === 0) return progress;
  const ids = (list: (string | null)[]) => [...new Set(list.filter((id): id is string => id !== null))];
  const classIds = ids(published.map((row) => (row.examSessionId ? null : row.classGroupId)));
  const examSessionIds = ids(published.map((row) => row.examSessionId));

  const [attempts, enrolments, checkedIn] = await Promise.all([
    db.assessmentAttempt.findMany({
      where: scopedWhere(centerId, { assessmentId: { in: published.map((row) => row.id) } }),
      select: { id: true, assessmentId: true, studentProfileId: true, startedAt: true, lastSeenAt: true, submittedAt: true, finalisedBy: true },
    }),
    db.enrollment.findMany({
      where: activeEnrolmentWhere(centerId, classIds),
      select: { classGroupId: true, studentProfileId: true, enrolledAt: true },
    }),
    examSessionIds.length > 0
      ? db.sessionAttendee.findMany({
          where: { ...checkedInWhere(centerId, examSessionIds), studentProfile: { active: true } },
          select: { sessionId: true, studentProfileId: true, recordedAt: true },
        })
      : [],
  ]);

  for (const row of published) {
    const shaped = [];
    for (const attempt of attempts.filter((item) => item.assessmentId === row.id)) {
      const due = attempt.submittedAt ? null : finalisationDue(row, attempt, now);
      if (due) await finaliseIfDue(db, centerId, attempt.id, now);
      shaped.push({
        id: attempt.id,
        studentProfileId: attempt.studentProfileId,
        name: "",
        startedAt: attempt.startedAt,
        submittedAt: attempt.submittedAt ?? due?.submittedAt ?? null,
        finalisedBy: attempt.finalisedBy ?? due?.finalisedBy ?? null,
        score: null,
        maxScore: null,
      });
    }
    const roster = row.examSessionId
      ? checkedIn
          .filter((attendee) => attendee.sessionId === row.examSessionId)
          .map((attendee) => ({ studentProfileId: attendee.studentProfileId!, name: "", enrolledAt: attendee.recordedAt }))
      : enrolments
          .filter((enrolment) => enrolment.classGroupId === row.classGroupId)
          .map((enrolment) => ({ studentProfileId: enrolment.studentProfileId, name: "", enrolledAt: enrolment.enrolledAt }));
    const summary = summariseResults(buildResultRows(row, roster, shaped, now));
    progress.set(row.id, { submitted: summary.submitted, eligible: summary.eligible, toGrade: 0 });
  }
  // AA11: read after the finalisations above, so an attempt that just ended counts.
  const pending = await db.assessmentAttempt.groupBy({
    by: ["assessmentId"],
    where: scopedWhere(centerId, { assessmentId: { in: published.map((row) => row.id) }, gradingStatus: "PENDING" as const }),
    _count: { _all: true },
  });
  for (const group of pending) {
    const entry = progress.get(group.assessmentId);
    if (entry) entry.toGrade = group._count._all;
  }
  return progress;
}

// ── The marking queue (AA11, T46, D-AA11-5) ────────────────────────────────

export type GradingQueueEntry = {
  attemptId: string;
  studentProfileId: string;
  name: string;
  submittedAt: Date;
  finalisedBy: AssessmentFinalisedBy | null;
  gradingStatus: "PENDING" | "GRADED";
  score: number | null;
  maxScore: number | null;
  gradedAt: Date | null;
};

export type GradingQueue = {
  id: string;
  type: AssessmentTiming["type"];
  title: string;
  zone: string;
  closed: boolean;
  about: SessionLabelSource;
  scoreMode: ScoreMode;
  essayCount: number;
  /** Waiting for a mark, the oldest submission first. */
  pending: GradingQueueEntry[];
  /** Marked, the latest first — open one to correct it. */
  graded: GradingQueueEntry[];
};

export type GradingQueueRead = { ok: true; queue: GradingQueue } | { ok: false; error: ResultsRefusal | "noEssay" };

/**
 * "Review" (D-AA11-5): the published assessment's attempts that wait for an
 * essay mark, then those already marked. The results authority and window
 * (`ownedPublished`), and what is due is finalised first (D-W10), so an attempt
 * that ran out of time is in the queue. An assessment with no essay has none.
 */
export async function readGradingQueue(
  db: PrismaClient,
  actor: AssessmentActor,
  teacher: AssessmentTeacher,
  assessmentId: string,
  now: Date,
  locale: string = "en",
): Promise<GradingQueueRead> {
  const owned = await ownedPublished(db, actor, teacher, assessmentId, now);
  if (!owned.ok) return owned;
  const { row, zone } = owned;
  const { centerId } = teacher;
  const essayCount = await db.assessmentQuestion.count({ where: scopedWhere(centerId, { assessmentId, kind: "ESSAY" as const }) });
  if (essayCount === 0) return { ok: false, error: "noEssay" };
  await finaliseDue(db, centerId, assessmentId, row, now);

  const attempts = await db.assessmentAttempt.findMany({
    where: scopedWhere(centerId, { assessmentId, gradingStatus: { in: ["PENDING" as const, "GRADED" as const] } }),
    select: {
      id: true,
      studentProfileId: true,
      submittedAt: true,
      finalisedBy: true,
      gradingStatus: true,
      score: true,
      maxScore: true,
      gradedAt: true,
      studentProfile: { select: NAME_SELECT },
    },
  });
  const entries = attempts
    .filter((attempt) => attempt.submittedAt !== null)
    .map(
      (attempt): GradingQueueEntry => ({
        attemptId: attempt.id,
        studentProfileId: attempt.studentProfileId,
        name: studentName(attempt.studentProfile, locale),
        submittedAt: attempt.submittedAt!,
        finalisedBy: attempt.finalisedBy,
        gradingStatus: attempt.gradingStatus === "GRADED" ? "GRADED" : "PENDING",
        score: attempt.score,
        maxScore: attempt.maxScore,
        gradedAt: attempt.gradedAt,
      }),
    );
  const pending = entries
    .filter((entry) => entry.gradingStatus === "PENDING")
    .sort((a, b) => a.submittedAt.getTime() - b.submittedAt.getTime() || a.attemptId.localeCompare(b.attemptId));
  const graded = entries
    .filter((entry) => entry.gradingStatus === "GRADED")
    .sort((a, b) => (b.gradedAt?.getTime() ?? 0) - (a.gradedAt?.getTime() ?? 0) || a.attemptId.localeCompare(b.attemptId));
  return {
    ok: true,
    queue: {
      id: row.id,
      type: row.type,
      title: row.title,
      zone,
      closed: hasClosed(row, now),
      about: assessmentPlaceLabel(row),
      scoreMode: row.scoreMode,
      essayCount,
      pending,
      graded,
    },
  };
}

/**
 * The next attempt waiting for a mark on this assessment, oldest first, other
 * than `afterAttemptId` — where "Finish grading" goes next. An id only; the page
 * it opens re-checks the authority.
 */
export async function nextPendingAttempt(
  db: PrismaClient,
  teacher: AssessmentTeacher,
  assessmentId: string,
  afterAttemptId: string,
): Promise<string | null> {
  const next = await db.assessmentAttempt.findFirst({
    where: scopedWhere(teacher.centerId, {
      assessmentId,
      id: { not: afterAttemptId },
      gradingStatus: "PENDING" as const,
      assessment: { teacherMembershipId: teacher.membershipId },
    }),
    orderBy: [{ submittedAt: "asc" }, { id: "asc" }],
    select: { id: true },
  });
  return next?.id ?? null;
}

/** One place the teacher's "To grade" is counted at: a branch or an owned workspace, with the teacher's own window there. */
export type ToGradePlace = { centerId: string; floor: Date | null; zone: string };

/**
 * "To grade" (D-AA11-10): final attempts waiting for an essay mark on the
 * teacher's own published rows at one place, inside their history window (a
 * row they cannot open is not counted). The caller passes only places where the
 * teacher holds the assessment authority (a branch's `assessment.manage.own`, an
 * owned workspace). It reads final attempts only — one past its end becomes
 * PENDING when anything reads it (D-W10) — so it is cheap enough for the nav
 * and the dashboard. One scoped read per place (rule 1).
 */
export async function pendingGradingCount(db: PrismaClient, teacherUserId: string, place: ToGradePlace): Promise<number> {
  const groups = await db.assessmentAttempt.groupBy({
    by: ["assessmentId"],
    where: scopedWhere(place.centerId, {
      gradingStatus: "PENDING" as const,
      assessment: {
        status: "PUBLISHED" as const,
        teacherMembership: { userId: teacherUserId, role: "TEACHER" as const, active: true },
      },
    }),
    _count: { _all: true },
  });
  if (groups.length === 0) return 0;
  if (!place.floor) return groups.reduce((sum, group) => sum + group._count._all, 0);
  const rows = await db.assessment.findMany({
    where: scopedWhere(place.centerId, { id: { in: groups.map((group) => group.assessmentId) } }),
    select: { id: true, status: true, type: true, windowEnd: true, deadline: true, session: { select: { timezone: true } } },
  });
  const visible = new Set(
    rows
      .filter((row) => !outsideTeacherHistory(row, row.session ? sessionZone(row.session, place.zone) : place.zone, place.floor))
      .map((row) => row.id),
  );
  return groups.filter((group) => visible.has(group.assessmentId)).reduce((sum, group) => sum + group._count._all, 0);
}

/** The total over several places — each its own scoped read, summed here. */
export async function teacherToGradeTotal(db: PrismaClient, teacherUserId: string, places: readonly ToGradePlace[]): Promise<number> {
  const counts = await Promise.all(places.map((place) => pendingGradingCount(db, teacherUserId, place)));
  return counts.reduce((sum, count) => sum + count, 0);
}
