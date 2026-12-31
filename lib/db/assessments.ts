import type { AssessmentType, Prisma, PrismaClient } from "@prisma/client";

// Relative imports on purpose — `npm run check:assessments` calls this module
// directly, outside Next (the lib/db/notifications.ts discipline).
import {
  assessmentClosesAt,
  assessmentDefaults,
  defaultHomeworkDeadline,
  draftErrors,
  finalisationDue,
  hasClosed,
  isEssay,
  isReady,
  pickNextSessionStart,
  readiness,
  sessionInstant,
  type AssessmentDraft,
  type DraftError,
  type HomeworkDeadlineBasis,
} from "../assessments.ts";
import { outsideTeacherHistory } from "../assessment-results.ts";
import { canInContext, type PermissionGrants, type TenantRole } from "../auth/permissions.ts";
import { requirePremium } from "../auth/premium.ts";
import { sessionLabelSelect } from "../session-label.ts";
import { finaliseDueAttempts, finaliseIfDue } from "./assessment-attempts.ts";
import { examSessionLabelSelect } from "./assessment-audience.ts";
import { assistantMayAt, onBehalfOf } from "./assistant-acting.ts";
import { writeAuditRow } from "./audit-row.ts";
import { deleteAssessmentNotices, notifyAssessmentExtended, notifyAssessmentPublished } from "./notifications.ts";
import { entryTarget } from "./required-entry.ts";
import { WRITE_TRANSACTION_OPTIONS } from "./session-lifecycle.ts";
import { scopedData, scopedWhere } from "./tenant-scope.ts";
import { assertWorkspaceWritable, resolveWorkspaceAccess, workspaceCan, type WorkspaceAccess } from "./workspaces.ts";

/**
 * Teachers' exams and homework (W2, D-W01–D-W06, D-W11, D-W30) — the one data
 * module. **Authority = owning the row** (the U9 precedent): an ACTIVE TEACHER
 * membership at the row's branch, holding that branch's `assessment.manage.own`
 * cell. An exam is created by the class's own teacher, a homework by the
 * session's own teacher (a per-session teacher change counts). After that the
 * owning membership (`teacherMembershipId`) is the authority for every read,
 * edit and delete. Centre staff never reach any of it (D-W11): no `(center)`
 * page or action imports this module (`check:assessments`, statically).
 *
 * Every writer takes the **actor** (the user doing it) and the **owning
 * teacher** as separate parameters, so W7's on-behalf writes (actor = the
 * assistant, teacher = T, D-W18) fit without reshaping them. Every
 * question/option write asks `isAssessmentLocked` first (D-W08).
 *
 * **PERSONAL workspaces (W9, D-W42).** The same engine, the same rows. The
 * authority there is the owner's fixed capability `workspace.assessments.manage`
 * (`workspaceCan`, never the matrix), and every write also passes
 * `assertWorkspaceWritable` (premium now, not archived) — both re-run inside the
 * write's transaction by `workspaceWriteGate`, from the ids it is given. Reads
 * never need premium.
 *
 * **An online exam on an exam session (BUG7, D-BUG7-3).** An exam may be
 * attached to one session of kind EXAM (`examSessionId`), and then opens only
 * for the students checked in to it (`./assessment-audience.ts`). Its authority
 * is the **session's own teacher**, who may be a substitute and may have no
 * class at all (a one-time session). One exam per session; an exam that exists
 * already is attached, moved or taken off only while it is a draft nobody has
 * started. A workspace has no exam sessions.
 *
 * **Premium (BUG6, D-BUG6-3 — re-decides "assessments at centers stay free").**
 * Every write here — create, attach, save, publish, unpublish, extend, delete — needs
 * the owning teacher premium now, at a branch as in a workspace, whoever acts
 * (`writeGate`). Nothing already made is lost: a draft stays, locked; a
 * published row runs to its end for its students, whose own writes
 * (`./assessment-attempts.ts`) never ask about premium; the teacher still reads
 * results and marks essays.
 */

type Db = PrismaClient | Prisma.TransactionClient;

export type AssessmentActor = { userId: string };
export type AssessmentTeacher = { centerId: string; membershipId: string; userId: string };

/** What the resolver needs of a request context — a real `TenantContext` satisfies it. */
export type AssessmentAuthorityContext = {
  center: { id: string };
  user: { id: string };
  role: TenantRole;
  grants: PermissionGrants;
  experienceDenied: boolean;
  /** W9: present on a PERSONAL workspace's own context (`getWorkspaceContext`) — then `workspaceCan` decides. */
  workspace?: WorkspaceAccess;
};

/**
 * The owning-teacher identity for a write or read at `ctx`'s branch, or null:
 * the context must be the TEACHER experience, hold `assessment.manage.own`
 * there (the Owner can switch it off; centre staff roles can never hold it —
 * the ceiling), and the person must have an ACTIVE TEACHER membership at that
 * branch, re-read here rather than trusted from the context.
 *
 * W9 (D-W42 item 1): on a workspace's own context the matrix is never read —
 * the owner's `workspace.assessments.manage` (`workspaceCan`) decides, and the
 * membership must be the workspace's owner's own. No premium for this: reads
 * never need it, and every write re-checks it (`workspaceWriteGate`).
 */
export async function resolveAssessmentTeacher(db: Db, ctx: AssessmentAuthorityContext): Promise<AssessmentTeacher | null> {
  if (ctx.role !== "TEACHER" || ctx.experienceDenied) return null;
  if (ctx.workspace) {
    if (ctx.workspace.centerId !== ctx.center.id || ctx.workspace.actorUserId !== ctx.user.id) return null;
    if (!workspaceCan({ workspace: ctx.workspace }, "workspace.assessments.manage")) return null;
  } else if (!canInContext(ctx, "assessment.manage.own")) {
    return null;
  }
  const membership = await db.membership.findFirst({
    where: scopedWhere(ctx.center.id, { userId: ctx.user.id, role: "TEACHER" as const, active: true }),
    select: { id: true },
  });
  return membership ? { centerId: ctx.center.id, membershipId: membership.id, userId: ctx.user.id } : null;
}

/**
 * D-W08: true once any student has started (W3a): from then on the questions,
 * options and points are fixed, and only an extension may change the row.
 */
export async function isAssessmentLocked(db: Db, centerId: string, assessmentId: string): Promise<boolean> {
  const attempts = await db.assessmentAttempt.count({ where: scopedWhere(centerId, { assessmentId }) });
  return attempts > 0;
}

// ── Reads (the owning teacher's own rows) ──────────────────────────────────

export const classLabelSelect = (centerId: string) => {
  const catalog = sessionLabelSelect(centerId).classGroup.select.subject;
  return { id: true, active: true, subject: catalog, grade: catalog, educationSystem: catalog } as const;
};

const sessionSummarySelect = {
  id: true,
  kind: true,
  date: true,
  startTime: true,
  endTime: true,
  timezone: true,
  status: true,
  rescheduledToId: true,
} as const;

/**
 * The teacher's own history window at one branch (U6, D-W33): `floor` is
 * `teacherPortalHistoryFloor`, `zone` the branch's. A row is judged on its closing
 * day in its own frozen timezone (`outsideTeacherHistory`); a draft is never hidden.
 */
export type TeacherHistory = { floor: Date | null; zone: string };

export type AssessmentListFilter = {
  type?: AssessmentType;
  classGroupId?: string;
  sessionId?: string;
  /** The calendar's range (W3b): an exam by when it opens, a homework by its deadline. */
  within?: { from: Date; to: Date };
  /** Every list passes it. Only the calendar does not: it clamps its own range to the floor. */
  history?: TeacherHistory;
};

function hiddenByHistory(
  row: Parameters<typeof outsideTeacherHistory>[0] & { session: { timezone: string | null } | null },
  history: TeacherHistory | undefined,
): boolean {
  if (!history) return false;
  return outsideTeacherHistory(row, row.session ? sessionZone(row.session, history.zone) : history.zone, history.floor);
}

export async function listTeacherAssessments(db: Db, teacher: AssessmentTeacher, filter: AssessmentListFilter = {}) {
  const rows = await db.assessment.findMany({
    where: scopedWhere(teacher.centerId, {
      teacherMembershipId: teacher.membershipId,
      ...(filter.type ? { type: filter.type } : {}),
      ...(filter.classGroupId ? { classGroupId: filter.classGroupId } : {}),
      ...(filter.sessionId ? { sessionId: filter.sessionId } : {}),
      ...(filter.within
        ? {
            OR: [
              { type: "EXAM" as const, windowStart: { gte: filter.within.from, lte: filter.within.to } },
              { type: "HOMEWORK" as const, deadline: { gte: filter.within.from, lte: filter.within.to } },
            ],
          }
        : {}),
    }),
    select: {
      id: true,
      type: true,
      status: true,
      title: true,
      windowStart: true,
      windowEnd: true,
      deadline: true,
      updatedAt: true,
      classGroupId: true,
      classGroup: { select: classLabelSelect(teacher.centerId) },
      examSessionId: true,
      examSession: { select: examSessionLabelSelect(teacher.centerId) },
      session: { select: sessionSummarySelect },
      _count: { select: { questions: true } },
    },
    orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
  });
  return rows.filter((row) => !hiddenByHistory(row, filter.history));
}

export type TeacherAssessmentListRow = Awaited<ReturnType<typeof listTeacherAssessments>>[number];

/**
 * Started and submitted per assessment, for the teacher's own rows on a calendar
 * day (W3b). This reads attempts, so what is overdue is finalised first (D-W10);
 * only those that are due cost a write, and the count is the same either way.
 */
export async function assessmentAttemptCounts(
  db: PrismaClient,
  teacher: AssessmentTeacher,
  assessmentIds: readonly string[],
  now: Date,
): Promise<Map<string, { started: number; submitted: number }>> {
  const counts = new Map<string, { started: number; submitted: number }>();
  if (assessmentIds.length === 0) return counts;
  const attempts = await db.assessmentAttempt.findMany({
    where: scopedWhere(teacher.centerId, {
      assessmentId: { in: [...assessmentIds] },
      assessment: { teacherMembershipId: teacher.membershipId },
    }),
    select: {
      id: true,
      assessmentId: true,
      startedAt: true,
      lastSeenAt: true,
      submittedAt: true,
      assessment: {
        select: { type: true, windowStart: true, windowEnd: true, deadline: true, durationMinutes: true, oneSitting: true },
      },
    },
  });
  for (const attempt of attempts) {
    const due = attempt.submittedAt ? null : finalisationDue(attempt.assessment, attempt, now);
    if (due) await finaliseIfDue(db, teacher.centerId, attempt.id, now);
    const entry = counts.get(attempt.assessmentId) ?? { started: 0, submitted: 0 };
    entry.started += 1;
    if (attempt.submittedAt || due) entry.submitted += 1;
    counts.set(attempt.assessmentId, entry);
  }
  return counts;
}

/**
 * The builder's read — the teacher's own row, `isCorrect` included (never a student
 * read). With `history`, a published row outside the teacher's window reads as not
 * found (D-W33); writes never pass it (U6: the window is not an integrity check).
 */
export async function findTeacherAssessment(db: Db, teacher: AssessmentTeacher, assessmentId: string, options: { history?: TeacherHistory } = {}) {
  const row = await db.assessment.findFirst({
    where: scopedWhere(teacher.centerId, { id: assessmentId, teacherMembershipId: teacher.membershipId }),
    include: {
      classGroup: { select: classLabelSelect(teacher.centerId) },
      examSession: { select: examSessionLabelSelect(teacher.centerId) },
      session: { select: sessionSummarySelect },
      questions: {
        orderBy: { position: "asc" },
        include: { options: { orderBy: { position: "asc" } } },
      },
      _count: { select: { attempts: true } },
    },
  });
  return row && hiddenByHistory(row, options.history) ? null : row;
}

export type TeacherAssessment = NonNullable<Awaited<ReturnType<typeof findTeacherAssessment>>>;

/** A class this teacher may set an exam on: theirs, at this branch, active. */
export function findOwnClassForExam(db: Db, teacher: AssessmentTeacher, classGroupId: string) {
  return db.classGroup.findFirst({
    where: scopedWhere(teacher.centerId, { id: classGroupId, teacherId: teacher.userId, active: true }),
    select: { ...classLabelSelect(teacher.centerId), teacherId: true },
  });
}

/**
 * A session this teacher may set homework from: theirs (its own `teacherId`,
 * so a per-session teacher change counts), on a class — a one-time session
 * has no enrolment, so nobody could take it (D-W03) — not cancelled, and not
 * moved away (its replacement is where the homework belongs).
 */
export function findOwnSessionForHomework(db: Db, teacher: AssessmentTeacher, sessionId: string) {
  return db.session.findFirst({
    where: scopedWhere(teacher.centerId, {
      id: sessionId,
      teacherId: teacher.userId,
      classGroupId: { not: null },
      status: { not: "CANCELLED" as const },
      rescheduledToId: null,
    }),
    select: { ...sessionSummarySelect, classGroupId: true, classGroup: { select: classLabelSelect(teacher.centerId) } },
  });
}

/**
 * BUG7 (D-BUG7-3): an exam session this teacher may attach an online exam to —
 * their own (its own `teacherId`), of kind EXAM, on a running class or
 * one-time, not cancelled and not moved away. One already held may take one
 * too, as homework may (its students are the ones who were checked in).
 * `onlineExam` is what is attached now: at most one, whoever's it is.
 */
export function findOwnExamSession(db: Db, teacher: AssessmentTeacher, sessionId: string) {
  return db.session.findFirst({
    where: scopedWhere(teacher.centerId, {
      id: sessionId,
      teacherId: teacher.userId,
      kind: "EXAM" as const,
      status: { not: "CANCELLED" as const },
      rescheduledToId: null,
      OR: [{ classGroupId: null }, { classGroup: { active: true } }],
    }),
    select: {
      ...sessionSummarySelect,
      ...examSessionLabelSelect(teacher.centerId),
      classGroupId: true,
      classGroup: { select: classLabelSelect(teacher.centerId) },
      onlineExam: { select: { id: true, teacherMembershipId: true } },
    },
  });
}

/** BUG7: the teacher's own draft exams that may be attached to `sessionId` — at this branch, not on an exam session yet, started by nobody. */
export function attachableExams(db: Db, teacher: AssessmentTeacher) {
  return db.assessment.findMany({
    where: scopedWhere(teacher.centerId, {
      teacherMembershipId: teacher.membershipId,
      type: "EXAM" as const,
      status: "DRAFT" as const,
      examSessionId: null,
      attempts: { none: {} },
    }),
    select: { id: true, title: true, classGroup: { select: classLabelSelect(teacher.centerId) } },
    orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
    take: 100,
  });
}

/**
 * BUG7 (D-BUG7-3): the teacher's own exam sessions from `from` on that have no
 * online exam yet — the same rows `findOwnExamSession` accepts, soonest first.
 * There are few of them, so the picker does not stop at 30 days.
 */
export function openExamSessions(db: Db, teacher: AssessmentTeacher, from: Date) {
  return db.session.findMany({
    where: scopedWhere(teacher.centerId, {
      teacherId: teacher.userId,
      kind: "EXAM" as const,
      status: { not: "CANCELLED" as const },
      rescheduledToId: null,
      OR: [{ classGroupId: null }, { classGroup: { active: true } }],
      onlineExam: null,
      date: { gte: from },
    }),
    select: {
      ...sessionSummarySelect,
      ...examSessionLabelSelect(teacher.centerId),
      classGroup: { select: classLabelSelect(teacher.centerId) },
    },
    orderBy: [{ date: "asc" }, { startTime: "asc" }, { id: "asc" }],
    take: 100,
  });
}

/** AA12 (T43, D-AA12-13): how far the pickers look — the next 30 days, and the last 14 (homework on a held session is allowed, D-W03). */
export const PICKER_UPCOMING_DAYS = 30;
export const PICKER_RECENT_DAYS = 14;

/**
 * AA12 (T43, D-AA12-13): the sessions "New homework" and "New exam" offer at one
 * branch or workspace — the teacher's **own** sessions of their **active**
 * classes, not cancelled and not moved away (the same rows
 * `findOwnSessionForHomework` accepts), from `from` to `to` (calendar days,
 * the caller's own "today" ± the picker's window, never before the teacher's
 * history floor), oldest first. One scoped read per place (rule 1); the page
 * unions them. The builder re-checks the picked one.
 */
export function assessmentSessionChoices(db: Db, teacher: AssessmentTeacher, range: { from: Date; to: Date }) {
  return db.session.findMany({
    where: scopedWhere(teacher.centerId, {
      teacherId: teacher.userId,
      classGroupId: { not: null },
      classGroup: { active: true },
      status: { not: "CANCELLED" as const },
      rescheduledToId: null,
      date: { gte: range.from, lte: range.to },
    }),
    select: { ...sessionSummarySelect, classGroupId: true, classGroup: { select: { teacherId: true, ...classLabelSelect(teacher.centerId) } } },
    orderBy: [{ date: "asc" }, { startTime: "asc" }, { id: "asc" }],
    take: 200,
  });
}

/**
 * Z9 (D-Z09 item 2): a session an exam on `classGroupId` may be linked to —
 * one of that class's own sessions, not cancelled and not moved away (D-W02:
 * the exam belongs to the class; the session is optional). The class itself
 * must still pass `findOwnClassForExam` — this never stands in for it.
 * BUG7: never an exam session — an exam on one is **attached**, and opens only
 * for its checked-in students (`findOwnExamSession`).
 */
export function findClassSessionForExam(db: Db, teacher: AssessmentTeacher, classGroupId: string, sessionId: string) {
  return db.session.findFirst({
    where: scopedWhere(teacher.centerId, {
      id: sessionId,
      classGroupId,
      kind: { not: "EXAM" as const },
      status: { not: "CANCELLED" as const },
      rescheduledToId: null,
    }),
    select: { ...sessionSummarySelect, classGroupId: true },
  });
}

// ── The default homework deadline (D-W03) ──────────────────────────────────

/** The timezone a session's times are typed and shown in: its frozen one, else the branch's. */
export function sessionZone(session: { timezone: string | null }, centreZone: string): string {
  return session.timezone ?? centreZone;
}

/**
 * D-W03 for one session: the class's next SCHEDULED, not-moved-away session
 * after this one starts, minus 30 minutes; with none, this session's end plus
 * 7 days. Each candidate's start is computed in its own frozen timezone.
 */
export async function homeworkDeadlineFor(
  db: Db,
  centerId: string,
  session: { id: string; classGroupId: string; date: Date; startTime: string; endTime: string; timezone: string | null },
  centreZone: string,
): Promise<{ deadline: Date; basis: HomeworkDeadlineBasis }> {
  const zone = sessionZone(session, centreZone);
  const start = sessionInstant(session, "start", zone);
  const rows = await db.session.findMany({
    where: scopedWhere(centerId, {
      classGroupId: session.classGroupId,
      id: { not: session.id },
      date: { gte: session.date },
      status: "SCHEDULED" as const,
      rescheduledToId: null,
    }),
    select: { date: true, startTime: true, endTime: true, timezone: true, status: true, rescheduledToId: true },
    orderBy: [{ date: "asc" }, { startTime: "asc" }],
    take: 8,
  });
  const next = pickNextSessionStart(
    rows.map((row) => ({
      status: row.status,
      rescheduledToId: row.rescheduledToId,
      start: sessionInstant(row, "start", sessionZone(row, centreZone)),
    })),
    start,
  );
  return defaultHomeworkDeadline({ sessionEnd: sessionInstant(session, "end", zone), nextSessionStart: next });
}

// ── Writes ─────────────────────────────────────────────────────────────────

export type AssessmentWriteError =
  | "forbidden"
  | "notFound"
  | "notDraft"
  | "locked"
  | "invalid"
  /** W3a: publish refused — "Ready to publish" is not all done. */
  | "notReady"
  /** W3a: publish refused — nobody could take it on an inactive class. */
  | "classInactive"
  /** BUG7: the exam session already has an online exam. */
  | "examSessionTaken"
  /** BUG7: publish refused — its exam session was cancelled, moved, or is another teacher's now. */
  | "examSessionGone"
  /** BUG7: taken off refused — with no class of the teacher's own to fall back to, it can only be deleted. */
  | "onlyForExamSession"
  /** W3a: an unpublish or extend on a row that is not published. */
  | "notPublished"
  /** W3a: extend refused — the window or deadline has already passed. */
  | "passed"
  /** W3a: extend refused — the new end is not later than the current one. */
  | "notLater"
  /** ADD5: switched off refused — the session it is needed for has started. */
  | "sessionStarted"
  /** ADD5: switched on refused — an exam on an exam session is taken in it. */
  | "notForExamSession"
  /** W9: a workspace write while the owner is not premium (D-W15, D-W42 item 5). */
  | "premiumRequired"
  /** W9: a workspace write while the workspace is archived (D-W28). */
  | "workspaceArchived";

export type AssessmentWriteResult =
  | { ok: true; id: string }
  | { ok: false; error: AssessmentWriteError; errors?: DraftError[] };

/** The owning membership is still an ACTIVE TEACHER one at this branch — re-read in the write. */
export async function teacherStillActive(tx: Db, teacher: AssessmentTeacher): Promise<boolean> {
  const row = await tx.membership.findFirst({
    where: scopedWhere(teacher.centerId, { id: teacher.membershipId, userId: teacher.userId, role: "TEACHER" as const, active: true }),
    select: { id: true },
  });
  return row !== null;
}

/**
 * W7b (D-W18, D-W37): a write by someone other than the owning teacher is an
 * assistant's, and is allowed only while `assistantCan` grants
 * `assessments.manage` for this teacher at this branch — re-resolved here on
 * the write's own transaction (the link effective, the grant held, the
 * teacher's `assessment.manage.own` cell on, the branch allowing assistants).
 * The teacher's own writes pass unchanged.
 */
async function actorMayWrite(tx: Db, actor: AssessmentActor, teacher: AssessmentTeacher, now: Date, afterPremium: boolean): Promise<boolean> {
  if (actor.userId === teacher.userId) return true;
  return assistantMayAt(tx, {
    assistantUserId: actor.userId,
    teacherUserId: teacher.userId,
    centerId: teacher.centerId,
    permission: "assessments.manage",
    // BUG6: the two writes that outlive premium are the assistant's too, and only those (D-BUG6-11).
    ...(afterPremium ? { afterPremium: true, now } : {}),
  });
}

/**
 * W9 (D-W42 items 1, 5, 9): the PERSONAL-workspace half of every write's gate,
 * re-run inside the write's own transaction. At a branch it answers null
 * (`writeGate` asks for premium there). In a workspace: the workspace re-resolved for the owning
 * teacher (an id that is not their live workspace is `forbidden`, like a stale
 * membership), the owner's `workspace.assessments.manage` (`workspaceCan`), and
 * `assertWorkspaceWritable` — premium now and not archived — whoever the actor
 * is (an assistant writes as the teacher). Only teacher writes call it: no
 * student path does, so a lapse never blocks an attempt.
 *
 * `needsPremium: false` is for what still works after premium ends, but never in
 * an archived workspace: marking (BUG6, D-BUG6-3), a later closing time and
 * deleting a draft (D-BUG6-9, D-BUG6-10).
 */
export async function workspaceWriteGate(
  tx: Db,
  teacher: AssessmentTeacher,
  now: Date,
  options: { needsPremium: boolean } = { needsPremium: true },
): Promise<null | "forbidden" | "premiumRequired" | "workspaceArchived"> {
  const centre = await tx.center.findUnique({ where: { id: teacher.centerId }, select: { kind: true } });
  if (!centre) return "forbidden";
  if (centre.kind !== "PERSONAL") return null;
  const access = await resolveWorkspaceAccess(tx, teacher.userId, teacher.centerId);
  if (!access || access.membershipId !== teacher.membershipId) return "forbidden";
  if (!workspaceCan({ workspace: access }, "workspace.assessments.manage")) return "forbidden";
  if (!options.needsPremium) return access.archivedAt ? "workspaceArchived" : null;
  const writable = await assertWorkspaceWritable(tx, access, now);
  return writable.ok ? null : writable.error;
}

/**
 * Every writer's opening: the owning membership, the actor, then (W9) the
 * workspace gate, then — a branch too since BUG6 — the owning teacher's premium,
 * read in this transaction. The teacher's, never the assistant's.
 *
 * `needsPremium: false` skips the premium half only. Two writers ask that way:
 * `extendAssessment`, and `deleteAssessment`, which asks for premium itself
 * once it knows the row is not a draft.
 */
async function writeGate(
  tx: Db,
  actor: AssessmentActor,
  teacher: AssessmentTeacher,
  now: Date,
  options: { needsPremium: boolean } = { needsPremium: true },
): Promise<null | { ok: false; error: AssessmentWriteError }> {
  if (!(await teacherStillActive(tx, teacher))) return { ok: false, error: "forbidden" };
  if (!(await actorMayWrite(tx, actor, teacher, now, !options.needsPremium))) return { ok: false, error: "forbidden" };
  const refused = await workspaceWriteGate(tx, teacher, now, options);
  if (refused) return { ok: false, error: refused };
  if (!options.needsPremium) return null;
  const premium = await requirePremium(tx, teacher.userId, now);
  return premium.ok ? null : { ok: false, error: premium.error };
}

/** `onExamSession`: such an exam is never "required to enter" (D-ADD5-1), whatever was posted. */
function draftColumns(draft: AssessmentDraft, onExamSession: boolean) {
  return {
    title: draft.title.trim(),
    instructions: draft.instructions?.trim() ? draft.instructions.trim() : null,
    windowStart: draft.windowStart,
    windowEnd: draft.windowEnd,
    deadline: draft.deadline,
    durationMinutes: draft.durationMinutes,
    oneSitting: draft.oneSitting,
    shuffle: draft.shuffle,
    showScore: draft.showScore,
    showCorrectAnswers: draft.showCorrectAnswers,
    // AA11 (D-AA11-2, D-AA11-3): how the result shows, and the one essay word limit.
    scoreMode: draft.scoreMode,
    essayWordLimit: draft.essayWordLimit,
    requiredToEnter: draft.requiredToEnter && !onExamSession,
  };
}

/** AA11: how many of a draft's questions are essays (an audit count, never their text). */
function essayCount(questions: AssessmentDraft["questions"]): number {
  return questions.filter(isEssay).length;
}

/**
 * The single writer of questions and options: replaces the whole set in the
 * caller's transaction (W2 drafts; nothing references a question id until W3
 * attempts, and those lock it first). Asks the lock helper before touching a row.
 * AA11 (D-AA11-1): an ESSAY question is written with its kind and **no
 * options**, whatever the draft holds (`draftErrors` refused any before this).
 */
async function replaceQuestions(
  tx: Prisma.TransactionClient,
  centerId: string,
  assessmentId: string,
  questions: AssessmentDraft["questions"],
): Promise<"locked" | null> {
  if (await isAssessmentLocked(tx, centerId, assessmentId)) return "locked";
  await tx.assessmentQuestion.deleteMany({ where: scopedWhere(centerId, { assessmentId }) });
  for (const [position, question] of questions.entries()) {
    await tx.assessmentQuestion.create({
      data: scopedData(centerId, {
        assessmentId,
        position,
        kind: isEssay(question) ? ("ESSAY" as const) : ("MULTIPLE_CHOICE" as const),
        text: question.text.trim(),
        points: question.points,
        options: {
          create: (isEssay(question) ? [] : question.options).map((option, optionPosition) => ({
            centerId,
            position: optionPosition,
            text: option.text.trim(),
            isCorrect: option.isCorrect,
          })),
        },
      }),
    });
  }
  return null;
}

export type CreateAssessmentInput =
  | { type: "EXAM"; classGroupId: string; sessionId?: string | null; draft: AssessmentDraft }
  /** BUG7: attached to this exam session from the start. */
  | { type: "EXAM"; examSessionId: string; draft: AssessmentDraft }
  | { type: "HOMEWORK"; sessionId: string; draft: AssessmentDraft };

/**
 * Creates a DRAFT. An exam: on the teacher's own active class (an optional
 * session must be one of that class's), or attached to the teacher's own exam
 * session (BUG7; the class, if any, comes from it). A homework: on the teacher's own class
 * session; `classGroupId` comes from the session, never the form.
 */
export async function createAssessment(
  db: PrismaClient,
  actor: AssessmentActor,
  teacher: AssessmentTeacher,
  input: CreateAssessmentInput,
  now: Date = new Date(),
): Promise<AssessmentWriteResult> {
  const errors = draftErrors(input.type, input.draft);
  if (errors.length > 0) return { ok: false, error: "invalid", errors };
  const { centerId } = teacher;

  return orTaken(db.$transaction(async (tx) => {
    const refused = await writeGate(tx, actor, teacher, now);
    if (refused) return refused;

    let classGroupId: string | null;
    let sessionId: string | null = null;
    let examSessionId: string | null = null;
    if (input.type === "EXAM" && "examSessionId" in input) {
      const session = await findOwnExamSession(tx, teacher, input.examSessionId);
      if (!session) return { ok: false, error: "notFound" } as const;
      if (session.onlineExam) return { ok: false, error: "examSessionTaken" } as const;
      classGroupId = session.classGroupId;
      sessionId = session.id;
      examSessionId = session.id;
    } else if (input.type === "EXAM") {
      const classGroup = await findOwnClassForExam(tx, teacher, input.classGroupId);
      if (!classGroup) return { ok: false, error: "notFound" } as const;
      classGroupId = classGroup.id;
      if (input.sessionId) {
        // Z9: one of the class's own live sessions (not cancelled, not moved away).
        const linked = await findClassSessionForExam(tx, teacher, classGroupId, input.sessionId);
        if (!linked) return { ok: false, error: "notFound" } as const;
        sessionId = linked.id;
      }
    } else {
      const session = await findOwnSessionForHomework(tx, teacher, input.sessionId);
      if (!session?.classGroupId) return { ok: false, error: "notFound" } as const;
      classGroupId = session.classGroupId;
      sessionId = session.id;
    }

    const created = await tx.assessment.create({
      data: scopedData(centerId, {
        classGroupId,
        sessionId,
        examSessionId,
        teacherMembershipId: teacher.membershipId,
        type: input.type,
        status: "DRAFT",
        createdByUserId: actor.userId,
        updatedByUserId: actor.userId,
        ...draftColumns(input.draft, examSessionId !== null),
      }),
      select: { id: true },
    });
    const lockedNew = await replaceQuestions(tx, centerId, created.id, input.draft.questions);
    if (lockedNew) throw new Error("A new assessment cannot be locked.");

    await writeAuditRow(tx, {
      centerId,
      actorUserId: actor.userId,
      onBehalfOfUserId: onBehalfOf(actor.userId, teacher.userId),
      action: "assessment.create",
      entityType: "Assessment",
      entityId: created.id,
      after: {
        type: input.type,
        status: "DRAFT",
        classGroupId,
        sessionId,
        teacherMembershipId: teacher.membershipId,
        questionCount: input.draft.questions.length,
        essayCount: essayCount(input.draft.questions),
        scoreMode: input.draft.scoreMode,
        ...(examSessionId ? { examSessionId } : {}),
        ...(input.draft.requiredToEnter && !examSessionId ? { requiredToEnter: true } : {}),
      },
    });
    return { ok: true, id: created.id } as const;
  }, WRITE_TRANSACTION_OPTIONS));
}

/** Two exams reach one exam session at once: the unique index lets one in, and the other is told it is taken. */
async function orTaken(write: Promise<AssessmentWriteResult>): Promise<AssessmentWriteResult> {
  try {
    return await write;
  } catch (error) {
    const { code, meta } = (error ?? {}) as { code?: string; meta?: { target?: unknown } };
    if (code === "P2002" && JSON.stringify(meta?.target ?? "").includes("examSessionId")) return { ok: false, error: "examSessionTaken" };
    throw error;
  }
}

/**
 * BUG7 (D-BUG7-3): puts the teacher's draft exam on their exam session, moves it
 * to another one, or — `sessionId` null — takes it off. Only a **draft nobody
 * has started**: who it is for changes with it, so nothing a student has opened
 * may move. On a session it takes that session's class, or none. Taken off, it
 * goes back to being its class's exam, which must be the teacher's own; with no
 * such class it can only be deleted. Its times are left as they were typed.
 */
export async function setExamSession(
  db: PrismaClient,
  actor: AssessmentActor,
  teacher: AssessmentTeacher,
  assessmentId: string,
  sessionId: string | null,
  now: Date = new Date(),
): Promise<AssessmentWriteResult> {
  const { centerId } = teacher;
  return orTaken(db.$transaction(async (tx) => {
    const refused = await writeGate(tx, actor, teacher, now);
    if (refused) return refused;
    await lockAssessment(tx, centerId, assessmentId);
    const current = await tx.assessment.findFirst({
      where: scopedWhere(centerId, { id: assessmentId, teacherMembershipId: teacher.membershipId, type: "EXAM" as const }),
      select: { status: true, classGroupId: true, sessionId: true, examSessionId: true },
    });
    if (!current || (sessionId === null && !current.examSessionId)) return { ok: false, error: "notFound" } as const;
    if (current.status !== "DRAFT") return { ok: false, error: "notDraft" } as const;
    if (await isAssessmentLocked(tx, centerId, assessmentId)) return { ok: false, error: "locked" } as const;

    let place: { classGroupId: string | null; sessionId: string | null; examSessionId: string | null };
    if (sessionId === null) {
      const own = current.classGroupId ? await findOwnClassForExam(tx, teacher, current.classGroupId) : null;
      if (!own) return { ok: false, error: "onlyForExamSession" } as const;
      place = { classGroupId: own.id, sessionId: null, examSessionId: null };
    } else {
      const session = await findOwnExamSession(tx, teacher, sessionId);
      if (!session) return { ok: false, error: "notFound" } as const;
      if (session.onlineExam && session.onlineExam.id !== assessmentId) return { ok: false, error: "examSessionTaken" } as const;
      place = { classGroupId: session.classGroupId, sessionId: session.id, examSessionId: session.id };
    }
    await tx.assessment.updateMany({
      where: scopedWhere(centerId, { id: assessmentId, status: "DRAFT" as const }),
      // ADD5: on an exam session it is taken in that session, so it cannot be needed to enter one.
      data: { ...place, ...(place.examSessionId ? { requiredToEnter: false } : {}), updatedByUserId: actor.userId },
    });
    await writeAuditRow(tx, {
      centerId,
      actorUserId: actor.userId,
      onBehalfOfUserId: onBehalfOf(actor.userId, teacher.userId),
      action: sessionId === null ? "assessment.detach" : "assessment.attach",
      entityType: "Assessment",
      entityId: assessmentId,
      before: { classGroupId: current.classGroupId, sessionId: current.sessionId },
      after: { classGroupId: place.classGroupId, sessionId: place.sessionId, teacherMembershipId: teacher.membershipId },
    });
    return { ok: true, id: assessmentId } as const;
  }, WRITE_TRANSACTION_OPTIONS));
}

/** What `moveOnlineExam` needs to know of a session. */
type ExamSlot = { id: string; date: Date; startTime: string; endTime: string; timezone: string | null };

/**
 * A rescheduled exam session takes its online exam with it (BUG7, D-BUG7-6).
 * The replacement is the session the students are checked in to, so an exam
 * left behind would open for nobody. Its opening and closing times move by
 * exactly as much as the session did.
 *
 * The one write here that is not the teacher's: it follows from the move, whoever
 * made it, on the move's own transaction (`rescheduleSession`), so it asks for no
 * permission and no premium, and tells the branch nothing (D-W11). Only while
 * **nobody has started the exam**: a started attempt belongs to the students
 * checked in to the session it was taken in, and stays theirs.
 */
export async function moveOnlineExam(
  tx: Prisma.TransactionClient,
  centerId: string,
  from: ExamSlot,
  to: ExamSlot,
  centreZone: string,
  actorUserId: string | null,
): Promise<void> {
  const exam = await tx.assessment.findFirst({
    where: scopedWhere(centerId, { examSessionId: from.id, attempts: { none: {} } }),
    select: { id: true, windowStart: true, windowEnd: true },
  });
  if (!exam) return;
  const start = (slot: ExamSlot) => sessionInstant(slot, "start", slot.timezone ?? centreZone).getTime();
  const by = start(to) - start(from);
  const moved = (at: Date | null) => at && new Date(at.getTime() + by);
  const times = { windowStart: moved(exam.windowStart), windowEnd: moved(exam.windowEnd) };
  // The row's lock and the same condition again: a start at this very moment keeps the exam where it is.
  await tx.$queryRaw`SELECT "id" FROM "Assessment" WHERE "id" = ${exam.id} AND "centerId" = ${centerId} FOR UPDATE`;
  const { count } = await tx.assessment.updateMany({
    where: scopedWhere(centerId, { id: exam.id, examSessionId: from.id, attempts: { none: {} } }),
    data: { examSessionId: to.id, sessionId: to.id, ...times },
  });
  if (count === 0) return;
  const iso = (at: Date | null) => at?.toISOString() ?? null;
  await writeAuditRow(tx, {
    centerId,
    actorUserId,
    action: "assessment.attach",
    entityType: "Assessment",
    entityId: exam.id,
    before: { sessionId: from.id, windowStart: iso(exam.windowStart), windowEnd: iso(exam.windowEnd) },
    after: { sessionId: to.id, moved: true, windowStart: iso(times.windowStart), windowEnd: iso(times.windowEnd) },
  });
}

/** "Save draft": the details, timing, toggles and the whole question set, in one transaction. */
export async function saveAssessmentDraft(
  db: PrismaClient,
  actor: AssessmentActor,
  teacher: AssessmentTeacher,
  assessmentId: string,
  draft: AssessmentDraft,
  now: Date = new Date(),
): Promise<AssessmentWriteResult> {
  const { centerId } = teacher;
  return db.$transaction(async (tx) => {
    const refused = await writeGate(tx, actor, teacher, now);
    if (refused) return refused;
    const current = await tx.assessment.findFirst({
      where: scopedWhere(centerId, { id: assessmentId, teacherMembershipId: teacher.membershipId }),
      select: { id: true, type: true, status: true, examSessionId: true, _count: { select: { questions: true } } },
    });
    if (!current) return { ok: false, error: "notFound" } as const;
    if (current.status !== "DRAFT") return { ok: false, error: "notDraft" } as const;
    const errors = draftErrors(current.type, draft);
    if (errors.length > 0) return { ok: false, error: "invalid", errors } as const;
    if (await isAssessmentLocked(tx, centerId, assessmentId)) return { ok: false, error: "locked" } as const;

    // The UPDATE takes the row lock first, so two saves of one draft serialise.
    const updated = await tx.assessment.updateMany({
      where: scopedWhere(centerId, { id: assessmentId, teacherMembershipId: teacher.membershipId, status: "DRAFT" as const }),
      data: { ...draftColumns(draft, current.examSessionId !== null), updatedByUserId: actor.userId },
    });
    if (updated.count === 0) return { ok: false, error: "notFound" } as const;
    if (await replaceQuestions(tx, centerId, assessmentId, draft.questions)) {
      return { ok: false, error: "locked" } as const;
    }

    await writeAuditRow(tx, {
      centerId,
      actorUserId: actor.userId,
      onBehalfOfUserId: onBehalfOf(actor.userId, teacher.userId),
      action: "assessment.update",
      entityType: "Assessment",
      entityId: assessmentId,
      before: { questionCount: current._count.questions },
      after: {
        questionCount: draft.questions.length,
        durationMinutes: draft.durationMinutes,
        shuffle: draft.shuffle,
        showScore: draft.showScore,
        showCorrectAnswers: draft.showCorrectAnswers,
        oneSitting: draft.oneSitting,
        essayCount: essayCount(draft.questions),
        scoreMode: draft.scoreMode,
        essayWordLimit: draft.essayWordLimit,
        requiredToEnter: draft.requiredToEnter && !current.examSessionId,
      },
    });
    return { ok: true, id: assessmentId } as const;
  }, WRITE_TRANSACTION_OPTIONS);
}

/** Locks the row, so a start cannot slip in between the check and the write (D-W08). */
async function lockAssessment(tx: Prisma.TransactionClient, centerId: string, assessmentId: string) {
  await tx.$queryRaw`SELECT "id" FROM "Assessment" WHERE "id" = ${assessmentId} AND "centerId" = ${centerId} FOR UPDATE`;
}

/** Deletes a DRAFT, or a PUBLISHED row no student has started (questions and options cascade). Refused once locked (D-W08). */
export async function deleteAssessment(
  db: PrismaClient,
  actor: AssessmentActor,
  teacher: AssessmentTeacher,
  assessmentId: string,
  now: Date = new Date(),
): Promise<AssessmentWriteResult> {
  const { centerId } = teacher;
  return db.$transaction(async (tx) => {
    const refused = await writeGate(tx, actor, teacher, now, { needsPremium: false });
    if (refused) return refused;
    // The row's lock first: a publish at the same moment decides before the status is read.
    await lockAssessment(tx, centerId, assessmentId);
    const current = await tx.assessment.findFirst({
      where: scopedWhere(centerId, { id: assessmentId, teacherMembershipId: teacher.membershipId }),
      select: { id: true, type: true, status: true, classGroupId: true, sessionId: true, examSessionId: true, _count: { select: { questions: true } } },
    });
    if (!current) return { ok: false, error: "notFound" } as const;
    // A draft can always be thrown away; a published one still needs premium (D-BUG6-10).
    if (current.status !== "DRAFT") {
      const published = await writeGate(tx, actor, teacher, now);
      if (published) return published;
    }
    if (await isAssessmentLocked(tx, centerId, assessmentId)) return { ok: false, error: "locked" } as const;

    // Its notices go with it, in this transaction (D-W32); an unpublish only hides them.
    await deleteAssessmentNotices(tx, centerId, assessmentId);
    const removed = await tx.assessment.deleteMany({
      where: scopedWhere(centerId, { id: assessmentId, teacherMembershipId: teacher.membershipId }),
    });
    if (removed.count === 0) return { ok: false, error: "notFound" } as const;
    await writeAuditRow(tx, {
      centerId,
      actorUserId: actor.userId,
      onBehalfOfUserId: onBehalfOf(actor.userId, teacher.userId),
      action: "assessment.delete",
      entityType: "Assessment",
      entityId: assessmentId,
      before: {
        type: current.type,
        status: current.status,
        classGroupId: current.classGroupId,
        sessionId: current.sessionId,
        ...(current.examSessionId ? { examSessionId: current.examSessionId } : {}),
        teacherMembershipId: teacher.membershipId,
        questionCount: current._count.questions,
      },
    });
    return { ok: true, id: assessmentId } as const;
  }, WRITE_TRANSACTION_OPTIONS);
}

// ── Publishing (W3a, D-W01, D-W08, D-W31) ──────────────────────────────────

/**
 * DRAFT → PUBLISHED. Refused unless "Ready to publish" is all done (D-W30, with
 * the closing time in the future) and the class is active — and, attached to an
 * exam session (BUG7), that session is still on and the teacher's. Whoever it is
 * for can see and start it from now on, and those it is for right now (enrolled,
 * or checked in) are told, in this transaction (D-W32).
 */
export async function publishAssessment(
  db: PrismaClient,
  actor: AssessmentActor,
  teacher: AssessmentTeacher,
  assessmentId: string,
  now: Date,
): Promise<AssessmentWriteResult> {
  const { centerId } = teacher;
  return db.$transaction(async (tx) => {
    const refused = await writeGate(tx, actor, teacher, now);
    if (refused) return refused;
    await lockAssessment(tx, centerId, assessmentId);
    const current = await tx.assessment.findFirst({
      where: scopedWhere(centerId, { id: assessmentId, teacherMembershipId: teacher.membershipId }),
      include: {
        classGroup: { select: { active: true } },
        questions: { include: { options: true } },
      },
    });
    if (!current) return { ok: false, error: "notFound" } as const;
    if (current.status !== "DRAFT") return { ok: false, error: "notDraft" } as const;
    if (current.classGroup?.active === false) return { ok: false, error: "classInactive" } as const;
    // BUG7: an attached exam needs its session still on, and still the teacher's.
    if (current.examSessionId && !(await findOwnExamSession(tx, teacher, current.examSessionId))) {
      return { ok: false, error: "examSessionGone" } as const;
    }
    if (!isReady(readiness(current.type, current, now)) || draftErrors(current.type, current).length > 0) {
      return { ok: false, error: "notReady" } as const;
    }
    await tx.assessment.updateMany({
      where: scopedWhere(centerId, { id: assessmentId, status: "DRAFT" as const }),
      data: { status: "PUBLISHED", publishedAt: now, updatedByUserId: actor.userId },
    });
    await notifyAssessmentPublished(tx, { id: assessmentId, centerId, classGroupId: current.classGroupId, examSessionId: current.examSessionId }, now);
    await writeAuditRow(tx, {
      centerId,
      actorUserId: actor.userId,
      onBehalfOfUserId: onBehalfOf(actor.userId, teacher.userId),
      action: "assessment.publish",
      entityType: "Assessment",
      entityId: assessmentId,
      before: { status: "DRAFT" },
      after: {
        status: "PUBLISHED",
        type: current.type,
        classGroupId: current.classGroupId,
        sessionId: current.sessionId,
        ...(current.examSessionId ? { examSessionId: current.examSessionId } : {}),
        teacherMembershipId: teacher.membershipId,
        questionCount: current.questions.length,
      },
    });
    return { ok: true, id: assessmentId } as const;
  }, WRITE_TRANSACTION_OPTIONS);
}

/** PUBLISHED → DRAFT, only while no attempt exists. */
export async function unpublishAssessment(
  db: PrismaClient,
  actor: AssessmentActor,
  teacher: AssessmentTeacher,
  assessmentId: string,
  now: Date = new Date(),
): Promise<AssessmentWriteResult> {
  const { centerId } = teacher;
  return db.$transaction(async (tx) => {
    const refused = await writeGate(tx, actor, teacher, now);
    if (refused) return refused;
    await lockAssessment(tx, centerId, assessmentId);
    const current = await tx.assessment.findFirst({
      where: scopedWhere(centerId, { id: assessmentId, teacherMembershipId: teacher.membershipId }),
      select: { status: true },
    });
    if (!current) return { ok: false, error: "notFound" } as const;
    if (current.status !== "PUBLISHED") return { ok: false, error: "notPublished" } as const;
    if (await isAssessmentLocked(tx, centerId, assessmentId)) return { ok: false, error: "locked" } as const;
    await tx.assessment.updateMany({
      where: scopedWhere(centerId, { id: assessmentId, status: "PUBLISHED" as const }),
      data: { status: "DRAFT", publishedAt: null, updatedByUserId: actor.userId },
    });
    await writeAuditRow(tx, {
      centerId,
      actorUserId: actor.userId,
      onBehalfOfUserId: onBehalfOf(actor.userId, teacher.userId),
      action: "assessment.unpublish",
      entityType: "Assessment",
      entityId: assessmentId,
      before: { status: "PUBLISHED" },
      after: { status: "DRAFT", teacherMembershipId: teacher.membershipId },
    });
    return { ok: true, id: assessmentId } as const;
  }, WRITE_TRANSACTION_OPTIONS);
}

/**
 * Moves windowEnd or the deadline later — the only change allowed once attempts
 * exist (D-W08). Only forwards, and only before it has passed. It first finalises
 * every in-progress attempt already past its old end, in this transaction, so an
 * extension cannot revive one. The row lock makes a start or another extension wait.
 */
export async function extendAssessment(
  db: PrismaClient,
  actor: AssessmentActor,
  teacher: AssessmentTeacher,
  assessmentId: string,
  newEnd: Date,
  now: Date,
): Promise<AssessmentWriteResult> {
  const { centerId } = teacher;
  return db.$transaction(async (tx) => {
    const refused = await writeGate(tx, actor, teacher, now, { needsPremium: false });
    if (refused) return refused;
    await lockAssessment(tx, centerId, assessmentId);
    const current = await tx.assessment.findFirst({
      where: scopedWhere(centerId, { id: assessmentId, teacherMembershipId: teacher.membershipId }),
      select: { status: true, type: true, classGroupId: true, examSessionId: true, windowEnd: true, deadline: true },
    });
    if (!current) return { ok: false, error: "notFound" } as const;
    if (current.status !== "PUBLISHED") return { ok: false, error: "notPublished" } as const;
    const oldEnd = assessmentClosesAt(current);
    if (!oldEnd || hasClosed(current, now)) return { ok: false, error: "passed" } as const;
    if (newEnd.getTime() <= oldEnd.getTime()) return { ok: false, error: "notLater" } as const;

    const finalisedAttempts = await finaliseDueAttempts(tx, centerId, assessmentId, now);
    const column = current.type === "EXAM" ? "windowEnd" : "deadline";
    await tx.assessment.updateMany({
      where: scopedWhere(centerId, { id: assessmentId }),
      data: { [column]: newEnd, updatedByUserId: actor.userId },
    });
    await notifyAssessmentExtended(tx, { id: assessmentId, centerId, classGroupId: current.classGroupId, examSessionId: current.examSessionId }, newEnd);
    await writeAuditRow(tx, {
      centerId,
      actorUserId: actor.userId,
      onBehalfOfUserId: onBehalfOf(actor.userId, teacher.userId),
      action: "assessment.extend",
      entityType: "Assessment",
      entityId: assessmentId,
      before: { [column]: oldEnd.toISOString() },
      after: { [column]: newEnd.toISOString(), finalisedAttempts, teacherMembershipId: teacher.membershipId },
    });
    return { ok: true, id: assessmentId } as const;
  }, WRITE_TRANSACTION_OPTIONS);
}

/**
 * "Required to enter the next session" on a published homework or exam (ADD5,
 * D-ADD5-1). It changes no question, time or score, so it may be switched after
 * students have started — the one exception to D-W08 beside an extension.
 *
 * - **On** needs what every edit needs (the teacher's premium), and only until it closes.
 * - **Off** works without premium too, and only until the session it is needed
 *   for starts: from then on the door has already asked, and the record stands.
 *
 * A draft carries it as one of its settings (`saveAssessmentDraft`).
 */
export async function setRequiredToEnter(
  db: PrismaClient,
  actor: AssessmentActor,
  teacher: AssessmentTeacher,
  assessmentId: string,
  on: boolean,
  now: Date,
): Promise<AssessmentWriteResult> {
  const { centerId } = teacher;
  return db.$transaction(async (tx) => {
    const refused = await writeGate(tx, actor, teacher, now, { needsPremium: on });
    if (refused) return refused;
    await lockAssessment(tx, centerId, assessmentId);
    const current = await tx.assessment.findFirst({
      where: scopedWhere(centerId, { id: assessmentId, teacherMembershipId: teacher.membershipId }),
      select: { status: true, type: true, classGroupId: true, examSessionId: true, windowEnd: true, deadline: true, requiredToEnter: true },
    });
    if (!current) return { ok: false, error: "notFound" } as const;
    if (current.status !== "PUBLISHED") return { ok: false, error: "notPublished" } as const;
    if (current.requiredToEnter === on) return { ok: true, id: assessmentId } as const;
    if (on) {
      if (current.examSessionId || !current.classGroupId) return { ok: false, error: "notForExamSession" } as const;
      if (hasClosed(current, now)) return { ok: false, error: "passed" } as const;
    } else {
      const target = await entryTarget(tx, centerId, assessmentId);
      if (target && target.start <= now) return { ok: false, error: "sessionStarted" } as const;
    }
    await tx.assessment.updateMany({
      where: scopedWhere(centerId, { id: assessmentId }),
      data: { requiredToEnter: on, updatedByUserId: actor.userId },
    });
    await writeAuditRow(tx, {
      centerId,
      actorUserId: actor.userId,
      onBehalfOfUserId: onBehalfOf(actor.userId, teacher.userId),
      action: "assessment.required",
      entityType: "Assessment",
      entityId: assessmentId,
      before: { requiredToEnter: !on },
      after: { requiredToEnter: on, teacherMembershipId: teacher.membershipId },
    });
    return { ok: true, id: assessmentId } as const;
  }, WRITE_TRANSACTION_OPTIONS);
}

/** The per-type defaults a new draft starts from (the builder pre-fills them). */
export function newAssessmentSettings(type: AssessmentType) {
  return assessmentDefaults(type);
}
