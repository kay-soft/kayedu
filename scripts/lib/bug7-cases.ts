import { randomInt, randomUUID } from "node:crypto";
import { readdirSync } from "node:fs";
import { join } from "node:path";

import type { Prisma, PrismaClient, SessionKind } from "@prisma/client";

import { assessmentDefaults, type AssessmentDraft, type DraftQuestion } from "../../lib/assessments.ts";
import { markTone, type CalendarTone } from "../../lib/calendar.ts";
import {
  attemptHeartbeat,
  listStudentAssessments,
  readAttemptReveal,
  readEssayAnswers,
  readStudentAssessment,
  saveAnswer,
  startAttempt,
  submitAttempt,
  type AssessmentStudent,
} from "../../lib/db/assessment-attempts.ts";
import { assessmentResultProgress, readAssessmentResults } from "../../lib/db/assessment-results.ts";
import {
  attachableExams,
  createAssessment,
  extendAssessment,
  findClassSessionForExam,
  listTeacherAssessments,
  openExamSessions,
  publishAssessment,
  setExamSession,
  type AssessmentTeacher,
} from "../../lib/db/assessments.ts";
import { changeAttendanceStatus, createAttendance } from "../../lib/db/attendance.ts";
import { forbiddenAuditKey } from "../../lib/db/audit-row.ts";
import { createManualSession, createOneOffSession, deleteManualSession } from "../../lib/db/class-sessions.ts";
import { ensureDefaultPaymentMethods, listActivePaymentMethods } from "../../lib/db/payment-methods.ts";
import { recordPayment } from "../../lib/db/payments.ts";
import { acceptOffer, answerSessionRequest } from "../../lib/db/request-offers.ts";
import { closeSession } from "../../lib/db/session-lifecycle.ts";
import { cancelSession, rescheduleSession } from "../../lib/db/sessions.ts";
import { payTeacherForSession } from "../../lib/db/settlements.ts";
import { studentSessionAt } from "../../lib/db/student-session.ts";
import { scopedData } from "../../lib/db/tenant-scope.ts";
import { dateKey, zonedClock } from "../../lib/scheduling.ts";
import { OPTIONAL_SESSION_KINDS, SESSION_KINDS, isOptionalSession } from "../../lib/session-kinds.ts";
import { optionalKind, sessionKind } from "../../lib/session-label.ts";
import { readSessionRequest, sessionRequestPayload, type SessionRequestDetails } from "../../lib/teacher-requests.ts";
import { withFamilyWorld, type FamilyWorld } from "./go3b-world.ts";
import { pageOutputs, type PageOutput, type PageRequest } from "./page-output.ts";
import { closeRealActions, form, realActions, signIn } from "./real-actions.ts";
import { sameJson } from "./same-json.ts";
import { readSource } from "./source.ts";

/**
 * **BUG7 — exam sessions and taking an exam.** Which gate runs what:
 * `check:assessments` `examAudienceCases` (who may open an attached exam, on every
 * step, and that nothing reaches them early) and `examAttachCases`;
 * `check:one-off-sessions` `examKindCases` (note 33) and `examColourCases` (note 34);
 * `check:settlements` `examCutCases`; `check:approvals` `examRequestCases`;
 * `check:assistants` `examAssistantCases`; `check:student-portal` `examStudentPageCases`
 * and `examScreenCases` (note 35, from the source: nothing here opens a browser).
 */

type Check = (name: string, passed: boolean, detail?: string) => void;

const TZ = "Africa/Cairo";
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const ROOT = join(import.meta.dirname, "..", "..");
const read = (path: string) => readSource(join(ROOT, path));
/** The code alone: a rule named in a comment proves nothing. */
const code = (path: string) => read(path).replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
const sources = (folder: string): string[] =>
  readdirSync(join(ROOT, folder), { recursive: true, encoding: "utf8" })
    .map((name) => `${folder}/${name.replaceAll("\\", "/")}`)
    .filter((path) => /\.tsx?$/.test(path));

const must = <T extends { ok: boolean }>(result: T): Extract<T, { ok: true }> => {
  if (!result.ok) throw new Error(`bug7 fixture: ${JSON.stringify(result)}`);
  return result as Extract<T, { ok: true }>;
};
const errorOf = (result: { ok: true } | { ok: false; error: string }) => (result.ok ? "ok" : result.error);
export const hhmm = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;

/** The first option is always the right one. */
const question = (points = 1): DraftQuestion => ({
  kind: "MULTIPLE_CHOICE",
  text: "Which one?",
  points,
  options: ["Alpha", "Beta", "Gamma"].map((text, index) => ({ text, isCorrect: index === 0 })),
});

/** One branch with an Owner, a teacher (premium) and a colleague (premium), and a class of the teacher's at EGP 100, the branch takes 25. */
export async function hall(prisma: PrismaClient, w: FamilyWorld, tag = "hall") {
  const now = new Date();
  const at = await w.place(tag);
  await prisma.centerSettings.upsert({ where: { centerId: at.id }, update: { timezone: TZ }, create: { centerId: at.id, timezone: TZ } });
  const owner = await w.staff(at, "OWNER");
  const teacherUser = await w.staff(at, "TEACHER");
  const colleagueUser = await w.staff(at, "TEACHER");
  await prisma.user.updateMany({ where: { id: { in: [teacherUser.id, colleagueUser.id] } }, data: { premiumUntil: new Date(now.getTime() + 60 * DAY) } });
  await prisma.permissionGrant.createMany({
    data: ["assessment.manage.own", "changeRequest.create"].map((action) => scopedData(at.id, { role: "TEACHER" as const, action, allowed: true })),
    skipDuplicates: true,
  });
  await prisma.$transaction((tx) => ensureDefaultPaymentMethods(tx, at.id));
  const methodId = (await listActivePaymentMethods(prisma, at.id))[0].id;
  const handle = async (userId: string): Promise<AssessmentTeacher> => ({
    centerId: at.id,
    userId,
    membershipId: (await prisma.membership.findFirstOrThrow({ where: { centerId: at.id, userId }, select: { id: true } })).id,
  });
  const teacher = await handle(teacherUser.id);
  const colleague = await handle(colleagueUser.id);
  const room = await prisma.room.create({ data: scopedData(at.id, { name: "Hall", capacity: 30 }) });
  const klass = await prisma.classGroup.create({
    data: scopedData(at.id, {
      startDate: new Date(now.getTime() - 30 * DAY), endDate: new Date(now.getTime() + 120 * DAY), teacherId: teacher.userId, price: 10_000, centerShareType: "FIXED" as const, centerShareValue: 2_500,
    }),
  });

  /** Today in Cairo, from an hour ago for three hours (kept inside the day). */
  const clock = zonedClock(now, TZ);
  const startMinute = Math.max(0, Math.min(clock.minutes - 60, 24 * 60 - 181));
  const today = new Date(`${clock.dayKey}T00:00:00.000Z`);
  const session = (extra: Partial<Prisma.SessionUncheckedCreateInput> = {}) =>
    prisma.session.create({
      data: scopedData(at.id, {
        classGroupId: klass.id, teacherId: teacher.userId, date: today, startTime: hhmm(startMinute), endTime: hhmm(startMinute + 180), timezone: TZ, priceSnapshot: 10_000,
        kind: "EXAM" as SessionKind, bookingMode: "INSTANT" as const, isManual: true, ...extra,
      }),
    });
  /** A one-time exam session: no class, its own price and cut. */
  const oneOff = (extra: Partial<Prisma.SessionUncheckedCreateInput> = {}) =>
    session({ classGroupId: null, title: "Mock exam", centerShareType: "PERCENTAGE", centerShareValue: 20, ...extra });

  const student = async (first: string, enrolled: boolean): Promise<AssessmentStudent & { id: string }> => {
    const record = await w.studentAt(at, { first });
    await prisma.studentProfile.update({ where: { id: record.id }, data: { studentCode: String(randomInt(1e7, 1e8)) } });
    if (enrolled) {
      const since = new Date(now.getTime() - 20 * DAY);
      await prisma.enrollment.create({ data: scopedData(at.id, { classGroupId: klass.id, studentProfileId: record.id, status: "ACTIVE" as const, enrolledAt: since, activeSince: since }) });
    }
    return { id: record.id, centerId: at.id, studentProfileId: record.id, userId: record.userId };
  };
  const checkIn = async (sessionId: string, who: { studentProfileId: string }, status: "PRESENT" | "LATE" | "ABSENT" = "PRESENT") => {
    const enrollment = await prisma.enrollment.findFirst({ where: { centerId: at.id, studentProfileId: who.studentProfileId, classGroupId: klass.id } });
    return createAttendance(
      prisma,
      { centerId: at.id, sessionId, studentProfileId: who.studentProfileId, enrollmentId: enrollment?.id ?? null, isDropIn: !enrollment, recordedBy: owner.id },
      { historicalBackfill: true, status },
    );
  };
  /** Staff correct a wrong mark: the student was not there. */
  const takeBack = (attendeeId: string) =>
    changeAttendanceStatus(prisma, { centerId: at.id, attendeeId, status: "ABSENT", changedBy: owner.id, mayVoidPayment: true }, { historicalBackfill: true });
  const draft = (extra: Partial<AssessmentDraft> = {}): AssessmentDraft => ({
    ...assessmentDefaults("EXAM"),
    title: "Algebra paper",
    instructions: null,
    windowStart: new Date(now.getTime() - 2 * HOUR),
    windowEnd: new Date(now.getTime() + 2 * HOUR),
    deadline: null,
    durationMinutes: 60,
    showScore: true,
    showCorrectAnswers: true,
    questions: [question(2), question(3)],
    ...extra,
  });
  const me = { userId: teacher.userId };
  const attachedExam = async (sessionId: string, extra: Partial<AssessmentDraft> = {}, publish = true) => {
    const { id } = must(await createAssessment(prisma, me, teacher, { type: "EXAM", examSessionId: sessionId, draft: draft(extra) }));
    if (publish) must(await publishAssessment(prisma, me, teacher, id, now));
    return id;
  };
  return { now, today, at, owner, teacher, colleague, me, room, klass, methodId, session, oneOff, student, checkIn, takeBack, draft, attachedExam, startMinute };
}

// ── Who may open an attached exam (check:assessments) ────────────────────────

type StudentActions = {
  startAttemptAction: (state: object, data: FormData) => Promise<{ error?: string }>;
  saveAnswerAction: (attemptId: string, questionId: string, answer: string | null) => Promise<{ ok: boolean; error?: string }>;
  attemptHeartbeatAction: (attemptId: string) => Promise<{ ok: boolean; error?: string }>;
  submitAttemptAction: (locale: string, attemptId: string) => Promise<{ ok: boolean; error?: string }>;
};

/** What must never be in anything a student is sent before the reveal. */
const LEAKS = /isCorrect|correctOptionId|pointsAwarded|"correct"/;

export async function examAudienceCases(prisma: PrismaClient, check: Check): Promise<void> {
  console.log("\nBUG7 — an exam attached to an exam session opens only for the students checked in to it (note 33)");
  const actions = await realActions<StudentActions>("app/[locale]/(student)/student/assessments/actions.ts");
  try {
    await withFamilyWorld(prisma, "bug7-audience", async (w) => {
      const s = await hall(prisma, w);
      const { teacher, me, now } = s;
      const exam = await s.session();
      const other = await s.session({ startTime: hhmm(s.startMinute + 180 > 1439 ? 0 : s.startMinute + 1) });
      const [enrolled, absent, elsewhere, late, walkIn, never] = [
        await s.student("Enrolled", true), await s.student("Absent", true), await s.student("Elsewhere", true),
        await s.student("Late", true), await s.student("Walkin", false), await s.student("Never", false),
      ];
      await s.checkIn(exam.id, absent, "ABSENT");
      await s.checkIn(other.id, elsewhere);
      await s.checkIn(exam.id, late, "LATE");
      await s.checkIn(exam.id, walkIn);
      const examId = await s.attachedExam(exam.id);
      const stored = await prisma.assessment.findUniqueOrThrow({ where: { id: examId }, include: { questions: { orderBy: { position: "asc" }, include: { options: { orderBy: { position: "asc" } } } } } });
      const right = stored.questions.map((row) => row.options.find((option) => option.isCorrect)!.id);

      // Told: at publishing, whoever is checked in; nobody else.
      const told = (await prisma.notification.findMany({ where: { centerId: s.at.id, kind: "ASSESSMENT_PUBLISHED" }, select: { userId: true } })).map((row) => row.userId).sort();
      check("BUG7: publishing it tells the students checked in, and not the class", sameJson(told, [late.userId, walkIn.userId].sort()), `${told.length}`);

      // Each step, as the student's own page takes it and by direct call.
      const steps = async (who: AssessmentStudent, attemptId: string, at: Date): Promise<Record<string, string>> => {
        signIn(who.userId, "");
        const started = await actions.startAttemptAction({}, form({ locale: "en", assessmentId: examId }));
        return {
          list: (await listStudentAssessments(prisma, who, at)).some((item) => item.id === examId) ? "shown" : "hidden",
          page: (await readStudentAssessment(prisma, who, examId, at)) ? "shown" : "hidden",
          start: errorOf(await startAttempt(prisma, who, examId, at)),
          "start, by page": started.error ?? "ok",
          save: errorOf(await saveAnswer(prisma, who, attemptId, { questionId: stored.questions[0].id, optionId: right[0] }, at)),
          "save, by page": (await actions.saveAnswerAction(attemptId, stored.questions[0].id, right[0])).error ?? "ok",
          heartbeat: errorOf(await attemptHeartbeat(prisma, who, attemptId, at)),
          "heartbeat, by page": (await actions.attemptHeartbeatAction(attemptId)).error ?? "ok",
          reveal: (await readAttemptReveal(prisma, who, attemptId, at)) ? "shown" : "hidden",
          essays: (await readEssayAnswers(prisma, who, attemptId, at)) ? "shown" : "hidden",
          submit: errorOf(await submitAttempt(prisma, who, attemptId, at)),
          "submit, by page": (await actions.submitAttemptAction("en", attemptId)).error ?? "ok",
        };
      };
      const refusedEverywhere = (answers: Record<string, string>) => Object.values(answers).every((answer) => answer === "hidden" || answer === "notFound");

      // A checked-in student who is not in the class takes it, step by step.
      const attempt = must(await startAttempt(prisma, walkIn, examId, now));
      for (const [who, label] of [
        [enrolled, "enrolled and not checked in"], [absent, "enrolled and marked Absent on the roster"], [elsewhere, "enrolled and checked in to another exam session"], [never, "neither enrolled nor checked in"],
      ] as const) {
        const answers = await steps(who, attempt.attemptId, now);
        check(`BUG7: a student who is ${label} is refused on every step, by page and by direct call`, refusedEverywhere(answers), JSON.stringify(answers));
      }
      check("BUG7: …and none of it left an attempt", (await prisma.assessmentAttempt.count({ where: { assessmentId: examId } })) === 1);

      signIn(walkIn.userId, "");
      const sent: unknown[] = [
        await listStudentAssessments(prisma, walkIn, now),
        await readStudentAssessment(prisma, walkIn, examId, now),
        await actions.startAttemptAction({}, form({ locale: "en", assessmentId: examId })),
      ];
      const taking = (await readStudentAssessment(prisma, walkIn, examId, now))?.taking;
      const saves = [
        await saveAnswer(prisma, walkIn, attempt.attemptId, { questionId: stored.questions[0].id, optionId: right[0] }, now),
        await actions.saveAnswerAction(attempt.attemptId, stored.questions[1].id, stored.questions[1].options[1].id),
      ];
      const beat = await actions.attemptHeartbeatAction(attempt.attemptId);
      const submitted = await actions.submitAttemptAction("en", attempt.attemptId);
      sent.push(...saves, beat, submitted, await readStudentAssessment(prisma, walkIn, examId, now), await listStudentAssessments(prisma, walkIn, now));
      const final = await prisma.assessmentAttempt.findUniqueOrThrow({ where: { id: attempt.attemptId } });
      check("BUG7: a checked-in student who is not in the class opens it, answers, and hands it in; it is graded as any other",
        taking?.questions.length === 2 && saves.every((result) => result.ok) && beat.ok && submitted.ok && final.score === 2 && final.maxScore === 5 && final.finalisedBy === "STUDENT", JSON.stringify({ saves, beat, submitted, score: final.score }));
      check("BUG7: …Late counts as checked in", errorOf(await startAttempt(prisma, late, examId, now)) === "ok");

      // Rule 11: the window is open, so nothing says what is right.
      const leak = sent.map((value) => JSON.stringify(value)).find((text) => LEAKS.test(text));
      check("BUG7: no correct answer reaches a student before it closes: the list, the page, start, save, heartbeat, submit and the result say nothing",
        leak === undefined && (await readAttemptReveal(prisma, walkIn, attempt.attemptId, now)) === null, leak?.slice(0, 200));
      const after = new Date(stored.windowEnd!.getTime() + 60_000);

      // A check-in taken back closes a started attempt.
      const lateAttempt = await prisma.assessmentAttempt.findFirstOrThrow({ where: { assessmentId: examId, studentProfileId: late.studentProfileId } });
      const lateRow = await prisma.sessionAttendee.findFirstOrThrow({ where: { sessionId: exam.id, studentProfileId: late.studentProfileId } });
      must(await s.takeBack(lateRow.id));
      const takenBack = await steps(late, lateAttempt.id, now);
      check("BUG7: a check-in taken back closes it in the middle of the attempt, on every step", refusedEverywhere(takenBack), JSON.stringify(takenBack));
      check("BUG7: …and what was saved is not lost: the attempt stays, not handed in", (await prisma.assessmentAttempt.findUniqueOrThrow({ where: { id: lateAttempt.id } })).submittedAt === null);

      // The teacher's results: the roster is the exam session's.
      const results = must(await readAssessmentResults(prisma, me, teacher, examId, now)).results;
      check("BUG7: the teacher's results count the students checked in, never the class, and mark who is no longer checked in",
        results.forCheckedIn && results.summary.eligible === 1 && results.students.length === 2 && results.students.filter((row) => row.left).length === 1, JSON.stringify(results.summary));
      const progress = (await assessmentResultProgress(prisma, me, teacher, [examId], now)).get(examId);
      check("BUG7: …and so does the list's n of m", progress?.eligible === 1 && progress.submitted === 1, JSON.stringify(progress));

      // After it closes: the reveal, for whoever took it and is checked in.
      const revealed = await readAttemptReveal(prisma, walkIn, attempt.attemptId, after);
      check("BUG7: once it has closed the correct answers show, as for any exam", revealed?.length === 2 && revealed.every((row) => right.includes(row.correctOptionId!)));
      const closed = await steps(enrolled, attempt.attemptId, after);
      check("BUG7: …and still not to a student who was not checked in", refusedEverywhere(closed), JSON.stringify(closed));
      await readAssessmentResults(prisma, me, teacher, examId, after);
      const due = await prisma.assessmentAttempt.findUniqueOrThrow({ where: { id: lateAttempt.id } });
      check("BUG7: an attempt whose check-in was taken back still ends at its own end, with no job", due.submittedAt !== null && due.finalisedBy === "DEADLINE");

      // Checked in again: it is theirs again.
      must(await changeAttendanceStatus(prisma, { centerId: s.at.id, attendeeId: lateRow.id, status: "PRESENT", changedBy: s.owner.id, mayVoidPayment: true }, { historicalBackfill: true }));
      check("BUG7: checked in again, the student sees it again", (await readStudentAssessment(prisma, late, examId, after)) !== null);
      check("BUG7: a student checked in only after it closed has not missed it", await (async () => {
        await s.checkIn(exam.id, never);
        await prisma.sessionAttendee.updateMany({ where: { sessionId: exam.id, studentProfileId: never.studentProfileId }, data: { recordedAt: after } });
        return !(await listStudentAssessments(prisma, never, new Date(after.getTime() + 60_000))).some((item) => item.id === examId);
      })());

      // An exam of the class is as it was.
      const forClass = must(await createAssessment(prisma, me, teacher, { type: "EXAM", classGroupId: s.klass.id, draft: s.draft() })).id;
      must(await publishAssessment(prisma, me, teacher, forClass, now));
      check("BUG7: an exam that is not attached still opens for the class: enrolled yes, not enrolled no",
        errorOf(await startAttempt(prisma, enrolled, forClass, now)) === "ok" && errorOf(await startAttempt(prisma, walkIn, forClass, now)) === "notEligible");

      // Another branch, and the one-time session with no class.
      const away = await hall(prisma, w, "away");
      const stranger = await away.student("Stranger", true);
      check("BUG7: another branch's student is refused", refusedEverywhere(await steps(stranger, attempt.attemptId, now)));
      const single = await away.oneOff();
      const singleExam = await away.attachedExam(single.id);
      await away.checkIn(single.id, stranger);
      const outsider = await away.student("Outsider", true);
      const list = await listStudentAssessments(prisma, stranger, now);
      check("BUG7: on a one-time exam session, with no class, it opens for who is checked in and nobody else, under the session's own name",
        errorOf(await startAttempt(prisma, stranger, singleExam, now)) === "ok" && errorOf(await startAttempt(prisma, outsider, singleExam, now)) === "notFound" && list.find((item) => item.id === singleExam)?.about.title === "Mock exam",
        JSON.stringify(list.map((item) => item.about)));
    });
  } finally {
    await closeRealActions();
  }
}

// ── Attaching, moving, taking off (check:assessments) ────────────────────────

export async function examAttachCases(prisma: PrismaClient, check: Check): Promise<void> {
  console.log("\nBUG7 — one online exam for one exam session: attach, move, take off (note 33)");
  await withFamilyWorld(prisma, "bug7-attach", async (w) => {
    const s = await hall(prisma, w);
    const { teacher, me, now, colleague } = s;
    const exam = await s.session();
    const regular = await s.session({ kind: "REGULAR", bookingMode: null, startTime: "01:00", endTime: "02:00" });
    const revision = await s.session({ kind: "REVISION", startTime: "02:00", endTime: "03:00" });
    const cancelled = await s.session({ status: "CANCELLED", startTime: "03:00", endTime: "04:00" });
    const theirs = await s.session({ teacherId: colleague.userId, startTime: "04:00", endTime: "05:00" });
    const oneOff = await s.oneOff({ startTime: "05:00", endTime: "06:00" });
    const make = (examSessionId: string, who = teacher) => createAssessment(prisma, { userId: who.userId }, who, { type: "EXAM", examSessionId, draft: s.draft() });
    const rowOf = (id: string) => prisma.assessment.findUniqueOrThrow({ where: { id }, select: { classGroupId: true, sessionId: true, examSessionId: true, status: true, windowStart: true, windowEnd: true } });
    const auditsOf = (id: string, action: string) => prisma.auditLog.findMany({ where: { entityId: id, action }, orderBy: { createdAt: "asc" } });

    const refusals = {
      regular: errorOf(await make(regular.id)), revision: errorOf(await make(revision.id)), cancelled: errorOf(await make(cancelled.id)),
      "another teacher's": errorOf(await make(theirs.id)), nothing: errorOf(await make("no-such-session")),
    };
    check("BUG7: an online exam is attached only to the teacher's own exam session that is still on", Object.values(refusals).every((error) => error === "notFound"), JSON.stringify(refusals));

    // Two at once: one exam per session, by the database too.
    const [first, second] = await Promise.all([make(exam.id), make(exam.id)]);
    const winner = first.ok ? first : second;
    check("BUG7: two made for one exam session at once: one is made and the other is told it is taken", [first, second].filter((result) => result.ok).length === 1 && [first, second].some((result) => !result.ok && result.error === "examSessionTaken"), JSON.stringify([first, second]));
    if (!winner.ok) return;
    check("BUG7: its class and session come from the exam session", sameJson(await rowOf(winner.id).then(({ classGroupId, sessionId, examSessionId }) => ({ classGroupId, sessionId, examSessionId })), { classGroupId: s.klass.id, sessionId: exam.id, examSessionId: exam.id }));

    // Taken off, attached again, moved.
    const off = await setExamSession(prisma, me, teacher, winner.id, null, now);
    check("BUG7: taken off, it is its class's exam again and still a draft", off.ok && sameJson(await rowOf(winner.id).then(({ classGroupId, sessionId, examSessionId, status }) => ({ classGroupId, sessionId, examSessionId, status })), { classGroupId: s.klass.id, sessionId: null, examSessionId: null, status: "DRAFT" }));
    check("BUG7: taking off what is not attached is refused", errorOf(await setExamSession(prisma, me, teacher, winner.id, null, now)) === "notFound");
    const offered = { sessions: (await openExamSessions(prisma, teacher, s.today)).map((row) => row.id).sort(), drafts: (await attachableExams(prisma, teacher)).map((row) => row.id) };
    check("BUG7: the pickers offer the teacher's own open exam sessions and their own drafts, and nothing else", sameJson(offered, { sessions: [exam.id, oneOff.id].sort(), drafts: [winner.id] }), JSON.stringify(offered));
    const moved = await setExamSession(prisma, me, teacher, winner.id, oneOff.id, now);
    check("BUG7: attached to a one-time exam session it has no class", moved.ok && sameJson(await rowOf(winner.id).then(({ classGroupId, examSessionId }) => ({ classGroupId, examSessionId })), { classGroupId: null, examSessionId: oneOff.id }));
    check("BUG7: …so it cannot be taken off, only moved or deleted", errorOf(await setExamSession(prisma, me, teacher, winner.id, null, now)) === "onlyForExamSession");
    must(await setExamSession(prisma, me, teacher, winner.id, exam.id, now));
    const extra = must(await createAssessment(prisma, me, teacher, { type: "EXAM", classGroupId: s.klass.id, draft: s.draft() })).id;
    check("BUG7: a session that has one takes no other", errorOf(await setExamSession(prisma, me, teacher, extra, exam.id, now)) === "examSessionTaken");
    const attachAudits = await auditsOf(winner.id, "assessment.attach");
    check("BUG7: each is audited, ids only", attachAudits.length === 2 && (await auditsOf(winner.id, "assessment.detach")).length === 1 && attachAudits.every((row) => forbiddenAuditKey(row.after) === null && forbiddenAuditKey(row.before) === null));

    // Who.
    const byColleague = await setExamSession(prisma, { userId: colleague.userId }, colleague, winner.id, theirs.id, now);
    const premiumUntil = (until: Date | null) => prisma.user.update({ where: { id: teacher.userId }, data: { premiumUntil: until } });
    await premiumUntil(null);
    const without = [errorOf(await make(oneOff.id)), errorOf(await setExamSession(prisma, me, teacher, extra, oneOff.id, now)), errorOf(await setExamSession(prisma, me, teacher, winner.id, null, now))];
    await premiumUntil(new Date(now.getTime() + 60 * DAY));
    check("BUG7: another teacher cannot move it, and without premium nothing is attached or taken off", errorOf(byColleague) === "notFound" && without.every((error) => error === "premiumRequired"), without.join());
    const cover = must(await make(theirs.id, colleague));
    check("BUG7: a teacher covering the class's exam session attaches to it, and the class's own teacher does not", (await rowOf(cover.id)).classGroupId === s.klass.id && errorOf(await setExamSession(prisma, me, teacher, extra, theirs.id, now)) === "notFound");

    // The link of Z9 is not a way around it.
    const linked = await createAssessment(prisma, me, teacher, { type: "EXAM", classGroupId: s.klass.id, sessionId: oneOff.id, draft: s.draft() });
    check("BUG7: a class exam cannot be linked to an exam session: that is what attaching is", !linked.ok && linked.error === "notFound" && (await findClassSessionForExam(prisma, teacher, s.klass.id, exam.id)) === null);

    // Published or started: it stays where it is.
    must(await publishAssessment(prisma, me, teacher, winner.id, now));
    check("BUG7: a published one is not moved or taken off", errorOf(await setExamSession(prisma, me, teacher, winner.id, oneOff.id, now)) === "notDraft" && errorOf(await setExamSession(prisma, me, teacher, winner.id, null, now)) === "notDraft");
    check("BUG7: …and is still given more time", (await extendAssessment(prisma, me, teacher, winner.id, new Date(now.getTime() + 3 * HOUR), now)).ok);

    // The session is gone: publishing says so.
    const lost = await s.session({ startTime: "06:00", endTime: "07:00" });
    const lostExam = await s.attachedExam(lost.id, {}, false);
    must(await cancelSession(prisma, s.at.id, lost.id, {}));
    check("BUG7: an exam whose session was cancelled is not published", errorOf(await publishAssessment(prisma, me, teacher, lostExam, now)) === "examSessionGone");

    // The session moves: the exam goes with it, by as much, unless somebody started.
    const day = (offset: number) => new Date(`${dateKey(new Date(now.getTime() + offset * DAY))}T00:00:00.000Z`);
    const ahead = await s.session({ date: day(3), startTime: "10:00", endTime: "12:00", roomId: s.room.id });
    const at = (offset: number, hours: number) => new Date(day(offset).getTime() + hours * HOUR);
    const aheadExam = await s.attachedExam(ahead.id, { windowStart: at(3, 8), windowEnd: at(3, 10) });
    const was = await rowOf(aheadExam);
    const move = must(await rescheduleSession(prisma, s.at.id, ahead.id, { date: day(5), startTime: "13:00", endTime: "15:00" }, "WARN", "en", { actorUserId: s.owner.id, confirmConflicts: true }));
    const replacement = await prisma.session.findUniqueOrThrow({ where: { id: ahead.id }, select: { rescheduledToId: true } });
    const isNow = await rowOf(aheadExam);
    const by = 2 * DAY + 3 * HOUR;
    check("BUG7: a rescheduled exam session takes its exam with it, and the exam's times move by as much",
      move.ok && isNow.examSessionId === replacement.rescheduledToId && isNow.sessionId === replacement.rescheduledToId && isNow.windowStart!.getTime() - was.windowStart!.getTime() === by && isNow.windowEnd!.getTime() - was.windowEnd!.getTime() === by && isNow.status === "PUBLISHED",
      JSON.stringify({ was, isNow }));
    const movedAudit = (await auditsOf(aheadExam, "assessment.attach"))[0];
    check("BUG7: …audited as the move it was", (movedAudit?.after as { moved?: boolean })?.moved === true && movedAudit.actorUserId === s.owner.id && forbiddenAuditKey(movedAudit.after) === null);
    const begun = await s.session({ date: day(4), startTime: "10:00", endTime: "12:00", roomId: s.room.id });
    const begunExam = await s.attachedExam(begun.id);
    const taker = await s.student("Begun", false);
    await prisma.assessmentAttempt.create({ data: scopedData(s.at.id, { assessmentId: begunExam, studentProfileId: taker.studentProfileId, startedAt: now, lastSeenAt: now }) });
    must(await rescheduleSession(prisma, s.at.id, begun.id, { date: day(6), startTime: "10:00", endTime: "12:00" }, "WARN", "en", { actorUserId: s.owner.id, confirmConflicts: true }));
    check("BUG7: …but not one a student has started", (await rowOf(begunExam)).examSessionId === begun.id);

    // The session is not deleted while an exam is on it, and the database keeps the shape.
    const single = await s.oneOff({ date: day(7), startTime: "10:00", endTime: "12:00", roomId: s.room.id });
    const singleExam = await s.attachedExam(single.id, {}, false);
    const kept = await deleteManualSession(prisma, s.at.id, single.id, { actorUserId: s.owner.id });
    check("BUG7: an exam session with an online exam on it is not deleted", !kept.ok && (await prisma.assessment.count({ where: { id: singleExam } })) === 1, JSON.stringify(kept));
    const broken = async (data: Prisma.AssessmentUncheckedUpdateInput, id = singleExam) => prisma.assessment.update({ where: { id }, data }).then(() => "allowed", () => "refused");
    const shapes = {
      "no class and no exam session": await broken({ examSessionId: null }),
      "a homework on an exam session": await broken({ type: "HOMEWORK" }),
      "one session linked and another attached": await broken({ sessionId: regular.id }),
      "attached with no session": await broken({ sessionId: null }),
    };
    check("BUG7: the database refuses every other shape", Object.values(shapes).every((answer) => answer === "refused"), JSON.stringify(shapes));

    const label = (await listTeacherAssessments(prisma, teacher)).find((row) => row.id === singleExam);
    check("BUG7: the teacher's list names a one-time exam session's exam by the session", label?.classGroup === null && label.examSession?.title === "Mock exam");

    // By page: the attach action, and a new exam made for a session.
    type Action = (state: object, data: FormData) => Promise<{ status?: string; error?: string }>;
    const page = await realActions<{ setExamSessionAction: Action }>("app/[locale]/(teacher)/teacher/assessments/exam-session-actions.ts");
    const save = await realActions<{ saveAssessmentAction: Action }>("app/[locale]/(teacher)/teacher/assessments/actions.ts");
    try {
      const free = await s.session({ startTime: "07:00", endTime: "08:00" });
      const target = await s.session({ startTime: "08:00", endTime: "09:00" });
      const post = (more: Record<string, string>) => form({ locale: "en", centerId: s.at.id, assessmentId: extra, ...more });
      signIn(teacher.userId, s.at.id);
      const answers = [
        await page.setExamSessionAction({}, post({ intent: "attach", sessionId: "" })),
        await page.setExamSessionAction({}, post({ intent: "attach", sessionId: free.id })),
        await page.setExamSessionAction({}, post({ intent: "detach", sessionId: "" })),
        await page.setExamSessionAction({}, post({ sessionId: free.id })),
      ].map((answer) => answer.status ?? answer.error);
      check("BUG7: the page attaches and takes off, and an empty choice is never read as \"take it off\"", sameJson(answers, ["notFound", "attached", "detached", "notFound"]), answers.join());
      signIn(colleague.userId, s.at.id);
      check("BUG7: …and another teacher's page cannot", (await page.setExamSessionAction({}, post({ intent: "attach", sessionId: free.id }))).error === "notFound");
      signIn(teacher.userId, s.at.id);
      const payload = JSON.stringify({
        title: "By page", instructions: "", windowStart: { date: "2030-01-10", time: "10:00" }, windowEnd: { date: "2030-01-10", time: "12:00" }, deadline: { date: "", time: "" },
        durationMinutes: "30", oneSitting: false, shuffle: true, showScore: false, showCorrectAnswers: false, scoreMode: "PERCENT", essayWordLimit: "200",
        questions: [{ kind: "MULTIPLE_CHOICE", text: "Q", points: 1, options: [{ text: "a", isCorrect: true }, { text: "b", isCorrect: false }] }],
      });
      const created = await save.saveAssessmentAction({}, form({ locale: "en", centerId: s.at.id, type: "EXAM", sessionId: target.id, payload, intent: "draft" })).then((answer) => answer.error ?? "ok", () => "redirected");
      const made = await prisma.assessment.findUnique({ where: { examSessionId: target.id }, select: { title: true, windowStart: true } });
      check("BUG7: \"New online exam\" on the session's page makes it attached, its times read in the session's timezone", created === "redirected" && made?.title === "By page" && made.windowStart?.toISOString() === "2030-01-10T08:00:00.000Z", `${created} ${JSON.stringify(made)}`);
    } finally {
      await closeRealActions();
    }
  });
}

// ── What an exam session is (check:one-off-sessions) ─────────────────────────

export async function examKindCases(prisma: PrismaClient, check: Check): Promise<void> {
  console.log("\nBUG7 — a session is Regular, Revision or Exam (note 33)");
  check("BUG7: three kinds, and two of them are optional", sameJson([...SESSION_KINDS], ["REGULAR", "REVISION", "EXAM"]) && sameJson([...OPTIONAL_SESSION_KINDS], ["REVISION", "EXAM"]) && isOptionalSession({ kind: "EXAM" }) && !isOptionalSession({ kind: "REGULAR" }));
  check("BUG7: an exam has its own label and badge, a revision keeps its own",
    sessionKind({ kind: "EXAM", classGroupId: "c" } as never) === "exam" && sessionKind({ kind: "REVISION", classGroupId: "c" } as never) === "revision" && optionalKind({ kind: "EXAM" }) === "exam" && optionalKind({ kind: "REGULAR" }) === undefined);

  await withFamilyWorld(prisma, "bug7-kind", async (w) => {
    const s = await hall(prisma, w);
    const centerId = s.at.id;
    const slot = (offset: number, startTime: string, endTime: string) => ({
      teacherId: s.teacher.userId, roomId: s.room.id, extraRoomIds: [], date: new Date(`${dateKey(new Date(s.now.getTime() + offset * DAY))}T00:00:00.000Z`), startTime, endTime,
    });
    const options = { actorUserId: s.owner.id, confirmConflicts: true };
    type Own = { price: number | null; cut?: { type: "FIXED" | "PERCENTAGE"; value: number } | null };
    const onClass = (offset: number, own: Own) => createManualSession(prisma, centerId, { ...slot(offset, "10:00", "12:00"), classGroupId: s.klass.id, revision: { kind: "EXAM", seatLimit: 45, bookingMode: "APPROVAL", ...own } }, options);

    const own = must(await onClass(2, { price: 15_000, cut: { type: "FIXED", value: 6_000 } }));
    const row = await prisma.session.findUniqueOrThrow({ where: { id: own.sessionId } });
    check("BUG7: an exam session on a class has its own length, seats, booking, price and cut",
      row.kind === "EXAM" && row.classGroupId === s.klass.id && row.startTime === "10:00" && row.endTime === "12:00" && row.seatLimit === 45 && row.bookingMode === "APPROVAL" && row.priceSnapshot === 15_000 && row.centerShareType === "FIXED" && row.centerShareValue === 6_000, JSON.stringify(row));
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { entityId: own.sessionId, action: "session.create" } });
    check("BUG7: …and its audit row says it is an exam, not a revision", (audit.after as Record<string, unknown>).exam === true && !("revision" in (audit.after as object)));
    const blank = await prisma.session.findUniqueOrThrow({ where: { id: must(await onClass(3, { price: null })).sessionId } });
    check("BUG7: price and cut left blank are the class's: its price now, its cut when money is taken", blank.priceSnapshot === 10_000 && blank.centerShareType === null && blank.centerShareValue === null);
    const revision = must(await createManualSession(prisma, centerId, { ...slot(4, "10:00", "12:00"), classGroupId: s.klass.id, revision: { seatLimit: null, bookingMode: "INSTANT", price: 8_000, cut: { type: "PERCENTAGE", value: 50 } } }, options));
    const revisionRow = await prisma.session.findUniqueOrThrow({ where: { id: revision.sessionId } });
    check("BUG7: a revision on a class takes its own cut too", revisionRow.kind === "REVISION" && revisionRow.centerShareType === "PERCENTAGE" && revisionRow.centerShareValue === 50);
    const tooMuch = [await onClass(5, { price: 5_000, cut: { type: "FIXED", value: 6_000 } }), await onClass(5, { price: 2_000 }), await onClass(5, { price: 5_000, cut: { type: "PERCENTAGE", value: 101 } })].map(errorOf);
    check("BUG7: a cut above the price is refused, its own or the class's", sameJson(tooMuch, ["fixedAbovePrice", "fixedAbovePrice", "invalidCut"]), tooMuch.join());
    const single = must(await createOneOffSession(prisma, centerId, { ...slot(6, "10:00", "13:00"), title: "Mock", subjectId: null, gradeId: null, educationSystemId: null, price: 20_000, centerShareType: "PERCENTAGE", centerShareValue: 30, revision: { kind: "EXAM", seatLimit: 100, bookingMode: "INSTANT" } }, options));
    const singleRow = await prisma.session.findUniqueOrThrow({ where: { id: single.sessionId } });
    check("BUG7: a one-time exam session, the same", singleRow.kind === "EXAM" && singleRow.classGroupId === null && singleRow.seatLimit === 100 && singleRow.priceSnapshot === 20_000 && singleRow.centerShareValue === 30);

    // Nobody is marked Absent.
    await s.student("Home", true);
    const today = await s.session();
    const here = await s.student("Here", true);
    await s.checkIn(today.id, here);
    const closed = await closeSession(prisma, centerId, today.id, { closedBy: s.owner.id });
    const roster = await prisma.sessionAttendee.findMany({ where: { sessionId: today.id }, select: { studentProfileId: true, attendanceStatus: true } });
    check("BUG7: when it ends nobody is marked Absent", closed.ok && sameJson(roster, [{ studentProfileId: here.studentProfileId, attendanceStatus: "PRESENT" }]), JSON.stringify(roster));

    // Its own cut is not an override, so an untouched one can be deleted.
    check("BUG7: an untouched exam session with its own cut can be deleted, as any added by mistake", (await deleteManualSession(prisma, centerId, own.sessionId, options)).ok);
    const refused = async (data: Prisma.SessionUncheckedUpdateInput, id = blank.id) => prisma.session.update({ where: { id }, data }).then(() => false, () => true);
    check("BUG7: the database still refuses seats or a booking mode on a regular session, and an exam with no booking mode", (await refused({ kind: "REGULAR" })) && (await refused({ bookingMode: null })));
  });
}

/** Note 34: exams are orange on every calendar, with an icon and a word (`check:design` measures the colours). */
export function examColourCases(check: Check): void {
  console.log("\nBUG7 — the calendar's colours (note 34)");
  const mark = (tone: CalendarTone, kind?: "revision" | "exam") => markTone({ tone, kind });
  check("BUG7: an exam session ahead has the exam's mark; one that happened keeps its status colour",
    (["upcoming", "booked", "requested"] as const).every((tone) => mark(tone, "exam") === "exam") && (["present", "late", "absent", "held", "cancelled"] as const).every((tone) => mark(tone, "exam") === tone));
  check("BUG7: a revision and a regular session keep theirs: upcoming stays blue", mark("upcoming") === "upcoming" && mark("upcoming", "revision") === "upcoming");
  const calendar = code("components/shared/session-calendar.tsx");
  check("BUG7: the exam's mark and badge are the exam tokens, on the one calendar all three portals use", /exam: "[^"]*bg-exam\b/.test(calendar) && /markTone\(/.test(calendar) &&
    ["(student)/student", "(parent)/parent", "(teacher)/teacher"].every((area) => /<SessionCalendar\b/.test(code(`app/[locale]/${area}/calendar/page.tsx`))));
  const badge = code("components/shared/session-kind-badge.tsx");
  check("BUG7: a word says it too, beside an icon", /<Badge variant="exam"[^>]*>\s*<ClipboardPen aria-hidden \/>\s*\{t\(kind\)\}/.test(badge) &&
    ["en", "ar"].every((locale) => Boolean(JSON.parse(read(`messages/${locale}.json`)).Sessions.kind.exam)));
  const raw = sources("app").concat(sources("components")).filter((file) => /orange-\d|#ea580c|#f97316/i.test(code(file)));
  check("BUG7: orange is the token, never a colour typed on a screen", raw.length === 0, raw.join(", "));
}

// ── Money (check:settlements) ────────────────────────────────────────────────

export async function examCutCases(prisma: PrismaClient, check: Check): Promise<void> {
  console.log("\nBUG7 — an exam session with its own cut is paid out by that cut (note 33)");
  await withFamilyWorld(prisma, "bug7-cut", async (w) => {
    const s = await hall(prisma, w);
    const centerId = s.at.id;
    const students = [await s.student("One", true), await s.student("Two", false)];
    const settle = async (sessionId: string) => {
      const payments = [];
      for (const who of students) {
        const attendee = await s.checkIn(sessionId, who);
        payments.push(must(await prisma.$transaction((tx) => recordPayment(tx, centerId, attendee.id, s.methodId, s.owner.id, { historicalBackfill: true }))).payment);
      }
      // What the class or the session says later changes nothing that was recorded.
      await prisma.classGroup.update({ where: { id: s.klass.id }, data: { centerShareValue: 9_000 } });
      must(await closeSession(prisma, centerId, sessionId, { closedBy: s.owner.id }));
      const paid = must(await prisma.$transaction((tx) => payTeacherForSession(tx, centerId, sessionId, s.owner.id, { paidWith: undefined })));
      await prisma.classGroup.update({ where: { id: s.klass.id }, data: { centerShareValue: 2_500 } });
      return {
        split: payments.map((payment) => [payment.amount, payment.centerShareSnapshot, payment.teacherShareSnapshot]),
        total: paid.settlement.totalAmount,
        status: paid.settlement.status,
        claimed: await prisma.settlementClaim.count({ where: { settlementId: paid.settlement.id } }),
      };
    };
    const own = await s.session({ priceSnapshot: 15_000, centerShareType: "FIXED", centerShareValue: 6_000 });
    const first = await settle(own.id);
    check("BUG7: on a class whose cut is 25, an exam session at 150 with its own cut of 60 splits 60 / 90 for each student, enrolled or not, and settles 180",
      sameJson(first, { split: [[15_000, 6_000, 9_000], [15_000, 6_000, 9_000]], total: 18_000, status: "PAID", claimed: 2 }), JSON.stringify(first));
    const inherited = await s.session({ startTime: "00:00", endTime: "01:00" });
    const second = await settle(inherited.id);
    check("BUG7: with no cut of its own it is the class's", sameJson(second, { split: [[10_000, 2_500, 7_500], [10_000, 2_500, 7_500]], total: 15_000, status: "PAID", claimed: 2 }), JSON.stringify(second));
    const single = await s.oneOff({ priceSnapshot: 12_500, startTime: "01:00", endTime: "02:00" });
    const third = await settle(single.id);
    check("BUG7: a one-time exam session settles by its own percentage", sameJson(third, { split: [[12_500, 2_500, 10_000], [12_500, 2_500, 10_000]], total: 20_000, status: "PAID", claimed: 2 }), JSON.stringify(third));
  });
}

// ── The teacher asks for one (check:approvals) ───────────────────────────────

export async function examRequestCases(prisma: PrismaClient, check: Check): Promise<void> {
  console.log("\nBUG7 — a teacher asks for an exam session (note 33)");
  await withFamilyWorld(prisma, "bug7-request", async (w) => {
    const s = await hall(prisma, w);
    const centerId = s.at.id;
    const day = (offset: number) => dateKey(new Date(s.now.getTime() + offset * DAY));
    const marker = (key: string) => new Date(`${key}T00:00:00.000Z`);
    const ask = async (offset: number, over: Partial<SessionRequestDetails> = {}) => {
      const payload = sessionRequestPayload({
        classGroupId: s.klass.id, title: null, subjectId: null, gradeId: null, educationSystemId: null, proposedPrice: 18_000, date: day(offset), startTime: "10:00", endTime: "12:00",
        preferredRoomId: s.room.id, note: null, contactPhone: null, kind: "EXAM", ...over,
      });
      return prisma.changeRequest.create({ data: scopedData(centerId, { type: "NEW_SESSION" as const, requestedBy: s.teacher.userId, payload: payload as Prisma.InputJsonValue }) });
    };
    type Input = Parameters<typeof answerSessionRequest>[3];
    // Seats are the branch's to set: naming a number the teacher did not ask for is a change, as for a revision.
    const own = { seatLimit: null, bookingMode: "INSTANT" as const };
    const answer = (id: string, offset: number, more: Partial<Input> = {}) =>
      answerSessionRequest(prisma, centerId, id, { roomId: s.room.id, extraRoomIds: [], date: marker(day(offset)), startTime: "10:00", endTime: "12:00", revision: { kind: "EXAM", ...own }, classRevisionPrice: 18_000, ...more } as Input, {
        actorUserId: s.owner.id, confirmConflicts: false, can: () => true, now: s.now, locale: "en",
      });
    const sessionOf = (id: string) => prisma.session.findUniqueOrThrow({ where: { id } });
    const accept = (requestId: string) => acceptOffer(prisma, { centerId, requestId, teacherUserId: s.teacher.userId, locale: "en", now: s.now });

    check("BUG7: the request says it is an exam, and one sent before BUG7 still reads as a revision",
      readSessionRequest((await ask(20)).payload).kind === "EXAM" && readSessionRequest({ classGroupId: "c", date: "2030-01-01", startTime: "10:00", endTime: "11:00", revision: true }).kind === "REVISION" && readSessionRequest({ classGroupId: "c" }).kind === "REGULAR");

    // The branch agrees to what was asked: at the teacher's own price, the class's cut.
    const first = await answer((await ask(9)).id, 9);
    const made = first.ok && "sessionId" in first ? await sessionOf(first.sessionId) : null;
    check("BUG7: approved as asked, it is an exam session on the class at the price the teacher named", made?.kind === "EXAM" && made.classGroupId === s.klass.id && made.priceSnapshot === 18_000 && made.centerShareType === null, JSON.stringify(first));

    // A cut of its own is money: the teacher confirms it first.
    const wanted = await ask(10);
    const cut = { type: "FIXED" as const, value: 7_000 };
    const offered = await answer(wanted.id, 10, { classRevisionCut: cut });
    const waiting = await prisma.changeRequest.findUniqueOrThrow({ where: { id: wanted.id } });
    check("BUG7: approved with a cut of its own, nothing is created until the teacher agrees to it", offered.ok && "offered" in offered && offered.changed.includes("cut") && waiting.status === "AWAITING_TEACHER", JSON.stringify(offered));
    const accepted = await accept(wanted.id);
    const settled = accepted.ok ? await sessionOf(accepted.createdId) : null;
    check("BUG7: …and once they do, the exam session has that cut", settled?.kind === "EXAM" && settled.priceSnapshot === 18_000 && settled.centerShareType === "FIXED" && settled.centerShareValue === 7_000, JSON.stringify(accepted));

    // Another kind is a change too.
    const other = await answer((await ask(11)).id, 11, { revision: { kind: "REVISION", ...own } });
    check("BUG7: approved as a revision instead, the teacher is asked", other.ok && "offered" in other, JSON.stringify(other));
    const above = await answer((await ask(12)).id, 12, { classRevisionCut: { type: "FIXED", value: 19_000 } });
    check("BUG7: a cut above the price is refused, and says so", !above.ok && above.error === "fixedAbovePrice", JSON.stringify(above));

    // One-time.
    const single = await ask(13, { classGroupId: null, title: "Mock", proposedPrice: 25_000 });
    const singleAnswer = await answer(single.id, 13, { classRevisionPrice: null, oneOff: { title: "Mock", subjectId: null, gradeId: null, price: 25_000, centerShareType: "FIXED", centerShareValue: 2_500 } });
    const singleRow = singleAnswer.ok && "sessionId" in singleAnswer ? await sessionOf(singleAnswer.sessionId) : null;
    check("BUG7: a one-time exam session, the same", singleRow?.kind === "EXAM" && singleRow.classGroupId === null && singleRow.priceSnapshot === 25_000, JSON.stringify(singleAnswer));
  });
}

// ── An assistant (check:assistants) ──────────────────────────────────────────

export async function examAssistantCases(prisma: PrismaClient, check: Check): Promise<void> {
  console.log("\nBUG7 — an assistant with Manage exams attaches one, for the teacher (note 33)");
  type Action = (state: object, data: FormData) => Promise<{ status?: string; error?: string }>;
  const actions = await realActions<{ assistantSetExamSessionAction: Action }>("app/[locale]/(assistant)/assistant/[teacherId]/assessments/actions.ts");
  try {
    await withFamilyWorld(prisma, "bug7-assistant", async (w) => {
      const s = await hall(prisma, w);
      const helper = await w.person("helper");
      const link = await prisma.teacherAssistant.create({
        data: { teacherUserId: s.teacher.userId, assistantUserId: helper.id, preset: "GRADER", grants: { create: [{ permission: "assessments.review" }] } },
      });
      const [mine, old, theirs] = [
        await s.session(),
        await s.session({ date: new Date(s.today.getTime() - 400 * DAY) }),
        await s.session({ teacherId: s.colleague.userId, startTime: "00:00", endTime: "01:00" }),
      ];
      const examId = must(await createAssessment(prisma, s.me, s.teacher, { type: "EXAM", classGroupId: s.klass.id, draft: s.draft() })).id;
      const post = async (intent: string, sessionId = "") => {
        const answer = await actions.assistantSetExamSessionAction({}, form({ locale: "en", centerId: s.at.id, teacherId: s.teacher.userId, assessmentId: examId, intent, sessionId }));
        return answer.status ?? answer.error;
      };
      signIn(helper.id, "");
      const reviewer = [await post("attach", mine.id), await post("detach")];
      check("BUG7: an assistant who may only mark can neither attach nor take off", reviewer.every((answer) => answer === "forbidden" || answer === "notFound") && (await prisma.assessment.findUniqueOrThrow({ where: { id: examId } })).examSessionId === null, reviewer.join());
      await prisma.assistantPermissionGrant.create({ data: { assistantId: link.id, permission: "assessments.manage" } });
      const refused = [await post("attach", theirs.id), await post("attach", old.id), await post("attach")];
      check("BUG7: with Manage exams, still not on another teacher's session, one older than they may see, or none", refused.every((answer) => answer === "notFound"), refused.join());
      const done = [await post("attach", mine.id), await post("detach"), await post("attach", mine.id)];
      const row = await prisma.assessment.findUniqueOrThrow({ where: { id: examId } });
      check("BUG7: on the teacher's own they attach, take off and attach", sameJson(done, ["attached", "detached", "attached"]) && row.examSessionId === mine.id, done.join());
      const audits = await prisma.auditLog.findMany({ where: { entityId: examId, action: { in: ["assessment.attach", "assessment.detach"] } } });
      check("BUG7: …audited as the assistant, for the teacher", audits.length === 3 && audits.every((entry) => entry.actorUserId === helper.id && entry.onBehalfOfUserId === s.teacher.userId && forbiddenAuditKey(entry.after) === null));
      await prisma.user.update({ where: { id: s.teacher.userId }, data: { premiumUntil: null } });
      const ended = await post("detach");
      check("BUG7: once the teacher's premium ends the assistant cannot", ended === "forbidden" || ended === "premiumRequired", String(ended));
    });
  } finally {
    await closeRealActions();
  }
}

// ── The student's pages (check:student-portal) ───────────────────────────────

/** What each page really sends to the browser, for a student who is checked in and one who is not. */
export async function examStudentPageCases(prisma: PrismaClient, check: Check): Promise<void> {
  console.log("\nBUG7 — an exam session on the student's and the parent's pages (notes 33, 34)");
  await withFamilyWorld(prisma, "bug7-pages", async (w) => {
    const s = await hall(prisma, w);
    const exam = await s.session();
    const account = async (name: string, enrolled: boolean) => {
      const who = await s.student(name, enrolled);
      await prisma.user.update({ where: { id: who.userId }, data: { authId: randomUUID() } });
      return who;
    };
    const [here, away] = [await account("Here", true), await account("Away", true)];
    await s.checkIn(exam.id, here);
    const examId = await s.attachedExam(exam.id, { title: "Secretpaper" });
    const questions = await prisma.assessmentQuestion.findMany({ where: { assessmentId: examId }, include: { options: true } });
    const parent = await w.person("mother", { intent: "PARENT" });
    await prisma.familyLink.create({ data: { parentUserId: parent.id, studentUserId: away.userId, source: "STUDENT_INVITE" } });

    const at = { centerId: s.at.id, sessionId: exam.id };
    const detail = async (who: AssessmentStudent) => {
      const found = await studentSessionAt(prisma, at.centerId, at.sessionId, { studentUserId: who.userId, studentProfileId: who.studentProfileId } as never, s.now);
      return found && "sessionId" in found ? found : null;
    };
    const [seenHere, seenAway] = [await detail(here), await detail(away)];
    check("BUG7: the session's page says there is an online exam, and leads to it only once checked in", seenHere?.kind === "EXAM" && seenHere.onlineExam?.id === examId && seenAway?.onlineExam !== null && seenAway?.onlineExam?.id === null, JSON.stringify([seenHere?.onlineExam, seenAway?.onlineExam]));

    // Started, so the screen that asks the questions is sent too.
    must(await startAttempt(prisma, here, examId, s.now));
    const month = dateKey(s.today).slice(0, 7);
    const S = "app/[locale]/(student)/student";
    const P = "app/[locale]/(parent)/parent";
    const pagesFor = (userId: string, locale: "en" | "ar"): (PageRequest & { name: string })[] => [
      { name: "list", file: `${S}/assessments/page.tsx`, userId, locale },
      { name: "exam", file: `${S}/assessments/[id]/page.tsx`, userId, locale, params: { id: examId } },
      { name: "session", file: `${S}/sessions/[centerId]/[sessionId]/page.tsx`, userId, locale, params: at },
      { name: "calendar", file: `${S}/calendar/page.tsx`, userId, locale, search: { month, day: dateKey(s.today) } },
      { name: "schedule", file: `${S}/schedule/page.tsx`, userId, locale },
    ];
    const asked = [
      ...(["en", "ar"] as const).flatMap((locale) => [...pagesFor(here.userId, locale).map((page) => ({ ...page, who: "here" })), ...pagesFor(away.userId, locale).map((page) => ({ ...page, who: "away" }))]),
      { name: "session", who: "parent", file: `${P}/sessions/[sessionId]/page.tsx`, userId: parent.id, locale: "en" as const, params: { sessionId: exam.id }, search: { child: away.studentProfileId } },
      { name: "schedule", who: "parent", file: `${P}/page.tsx`, userId: parent.id, locale: "en" as const, search: { child: away.studentProfileId } },
      { name: "calendar", who: "parent", file: `${P}/calendar/page.tsx`, userId: parent.id, locale: "en" as const, search: { child: away.studentProfileId, month, day: dateKey(s.today) } },
    ];
    const outputs = pageOutputs(asked.map(({ file, userId, locale, params, search }) => ({ file, userId, locale, params, search }) as PageRequest));
    const opened = asked.map((page, index) => ({ ...page, ...outputs[index]! }));
    const list = (rows: { name: string; who: string; locale?: string; stopped: string[] }[]) => rows.map((row) => `${row.who}/${row.locale}/${row.name} ${row.stopped.join()}`).join(" | ");
    const failed = opened.filter((page) => page.stopped.length > 0 && !(page.who === "away" && page.name === "exam" && page.stopped.join() === "notFound"));
    check("BUG7: every page opens in both languages, and the exam's own page is \"not found\" for the student who is not checked in", failed.length === 0 && opened.filter((page) => page.who === "away" && page.name === "exam").every((page) => page.stopped.join() === "notFound"), list(failed));
    // The page says it in words, so those are searched for as well as the fields.
    const says = (locale: "en" | "ar") => {
      const { correct, right, wrong } = JSON.parse(read(`messages/${locale}.json`)).StudentAssessments.reveal as Record<string, string>;
      return [correct, right, wrong].map((words) => JSON.stringify(words));
    };
    const reveals = (page: { output: string; locale?: "en" | "ar" }) => LEAKS.test(page.output) || says(page.locale ?? "en").some((words) => page.output.includes(words));
    const leaks = opened.filter(reveals);
    check("BUG7: no page sends which answer is correct while it is open", leaks.length === 0, list(leaks));
    // Handed in with the exam still open, and then the same page once it has closed: the search finds an answer when there is one to find.
    const attempt = await prisma.assessmentAttempt.findFirstOrThrow({ where: { assessmentId: examId } });
    must(await submitAttempt(prisma, here, attempt.id, s.now));
    const result = (["en", "ar"] as const).map((locale) => ({ file: `${S}/assessments/[id]/page.tsx`, userId: here.userId, locale, params: { id: examId } }));
    const early = pageOutputs(result);
    await prisma.assessment.update({ where: { id: examId }, data: { windowEnd: new Date(Date.now() - 1_000) } });
    const over = pageOutputs(result);
    const answers = (pages: PageOutput[]) => pages.map((page, index) => (page.stopped.length > 0 ? page.stopped.join() : reveals({ ...page, locale: result[index]!.locale }) ? "shown" : "hidden")).join();
    check("BUG7: …nor the result page of a student who handed in while it is still open; once it has closed that same page does", answers(early) === "hidden,hidden" && answers(over) === "shown,shown", `${answers(early)} / ${answers(over)}`);
    const taking = opened.filter((page) => page.who === "here" && page.name === "exam");
    check("BUG7: …though the questions themselves are on the taking screen", taking.length === 2 && taking.every((page) => questions.every((question) => page.output.includes(question.id))));
    const told = opened.filter((page) => page.who !== "here" && (page.output.includes("Secretpaper") || page.output.includes(examId) || questions.some((question) => page.output.includes(question.id))));
    check("BUG7: a student who is not checked in, and a parent, are sent neither its name, its id nor a question", told.length === 0, list(told));
    const word = { en: "Exam", ar: JSON.parse(read("messages/ar.json")).Sessions.kind.exam as string };
    const unmarked = opened.filter((page) => ["session", "calendar", "schedule"].includes(page.name) && !(/"variant":"exam"|bg-exam/.test(page.output) && page.output.includes(word[page.locale ?? "en"])) && !/"kind":"exam"/.test(page.output));
    check("BUG7: the session page, the calendar and the schedule mark it as an exam, for the student and the parent", unmarked.length === 0, list(unmarked));
  });
}

/** Note 35, from the source: nothing here opens a browser (CLAUDE.md, working rule 1). */
export function examScreenCases(check: Check): void {
  console.log("\nBUG7 — the exam screen (note 35)");
  const taker = code("app/[locale]/(student)/student/assessments/taker.tsx");
  const [header, footer] = [taker.indexOf("<header"), taker.lastIndexOf("data-taker-bar")];
  const top = taker.slice(header, taker.indexOf("</header>"));
  const bottom = taker.slice(footer);
  check("BUG7: the screen is as tall as the window, so the bar at the bottom of the page is at the bottom of the screen", /min-h-\[calc\(100dvh-4rem-1px\)\] flex-col/.test(taker) && /className="sticky bottom-0 /.test(taker) && footer > header);
  check("BUG7: the time, the question's number, the answered count and the save state stay at the top", /className="sticky top-16 [^"]*short:top-0"/.test(taker) && /role="timer"/.test(top) && /answeredCount/.test(top) && /role="progressbar"/.test(top) && /aria-live="polite"/.test(top));
  check("BUG7: Previous, the list of questions and Next (or Review) are in the bottom bar, and Submit is there only on the last step", /t\("previous"\)/.test(bottom) && /t\("next"\)/.test(bottom) && /t\("review"\)/.test(bottom) && /t\("submit"\)/.test(bottom) && (taker.match(/t\("submit"\)\}<\/Button>/g) ?? []).length === 1 && /reviewing \? /.test(bottom));
  check("BUG7: answers are large to tap, in a comfortable width", /min-h-14 cursor-pointer/.test(taker) && /max-w-2xl/.test(taker));
  check("BUG7: the list says which are answered in words too, not by colour alone", /aria-label=\{t\(/.test(taker.slice(taker.indexOf("gridLabel"))) && /legendAnswered/.test(taker) && /legendUnanswered/.test(taker));
  check("BUG7: with the keyboard open the header follows what is visible, and typing does not zoom", /visualViewport/.test(taker) && /className="text-base short:h-32"/.test(taker));
  // "Change no timing, saving or grading": the clock and the calls are the ones there were.
  check("BUG7: the clock is still the server's, on a monotonic clock, and the same four calls are made", /endsAtMs/.test(taker) && /performance\.now\(\)/.test(taker) && ["attemptHeartbeatAction", "saveAnswerAction", "submitAttemptAction", "sendBeacon"].every((call) => taker.includes(call)) && !/Date\.now\(\)/.test(taker));
}
