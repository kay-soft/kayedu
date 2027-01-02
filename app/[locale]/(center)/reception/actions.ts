"use server";

import { getLocale } from "next-intl/server";
import { revalidatePath } from "next/cache";

import { PICK_BRANCH, requireBranchScope } from "@/lib/auth/branch-scope";
import { ctxCan, getTenantContext, type TenantContext } from "@/lib/auth/tenant";
import { SUPPORT_READ_ONLY_MONEY, moneyReadOnly } from "@/lib/auth/support";
import {
  createAttendance,
  findAttendee,
  isStudentBlockedFromSession,
  recheckInAttendee,
  SessionClosedError,
} from "@/lib/db/attendance";
import { prisma } from "@/lib/db/client";
import { earlierSales } from "@/lib/db/offline-mutations";
import { askAtDoor, letInAnyway, refuseEntry } from "@/lib/db/entry-decisions";
import { recordPayment, writePaymentRecordAudit } from "@/lib/db/payments";
import {
  discountNeedsPermission,
  paymentDiscountChoiceFrom,
  paymentDiscountFieldsSchema,
} from "@/lib/validation/discounts";
import {
  resolveStudentInput,
  toReceptionStudents,
  studentSessionState,
  validateReceptionSession,
  type ReceptionSessionRefusal,
  type ReceptionStudent,
} from "@/lib/db/reception";
import { scoped } from "@/lib/db/scoped";
import { WRITE_TRANSACTION_OPTIONS } from "@/lib/db/session-lifecycle";
import {
  describeSessionSales,
  sellSessionWorkbooksOrThrow,
  SessionWorkbookRefusal,
  type SessionSalesOutcome,
} from "@/lib/db/session-workbooks";
import { isOptionalSession } from "@/lib/session-kinds";
import { sessionSaleErrorKey, workbookPurchasesFrom } from "@/lib/validation/workbooks";
import { enrolAndCheckIn, moveThenAdd } from "@/lib/db/staff-add";
import { askNumberAfter, movedNote, runGradeStep, type GradeStepMove } from "@/lib/staff-add-step";
import { NO_STUDY, type GradeChanged } from "@/lib/grade-warning";
import { entryAbout } from "@/lib/required-entry";
import { formatClockTime, formatDate } from "@/lib/format";
import { ROUTES } from "@/lib/routes";
import { DEFAULT_TIMEZONE } from "@/lib/scheduling";
import {
  receptionCheckInSchema,
  type SessionActionState,
} from "@/lib/validation/sessions";
import type { TypeAheadResult } from "@/components/center/type-ahead-search";
import {
  parseActionArgs,
  receptionInputArgs,
  receptionStudentArgs,
  searchArgs,
} from "@/lib/validation/action-args";
import { localDisplayName } from "@/lib/person-name";
import { studentFactsInclude, type StudentFacts } from "@/lib/student-facts";

/**
 * Reception Desk (spec §4.1 item 8): search a student, pick today's session
 * and a payment method, and submit **one** action that checks the student in
 * and — only for PRESENT/LATE, per "attend = pay, or not counted" (spec §2
 * "Financial model", §5 "No debt") — records the payment in the same
 * request. There is no status picker (R2): `createAttendance` decides
 * PRESENT or LATE from the clock and the class's late threshold. A student
 * already on the roster as PRESENT/LATE keeps their mark — a correction is
 * the roster's job, live only — and only the payment is attempted. T5: one
 * on the roster as ABSENT ("Not arrived" — reset by a void or refund) is
 * checked in again on the same row (`recheckInAttendee`) and pays anew. Both writes go through the exact same shared helpers
 * `app/[locale]/(center)/sessions/actions.ts` uses
 * (`lib/db/attendance.ts`, `lib/db/payments.ts`), so there is one attendance
 * write path and one money write path in the whole app, not two.
 *
 * R7 — **session mode**: staff pick one of today's sessions and scan or type
 * students into it. `resolveReceptionInputAction` / `resolveReceptionStudent-
 * Action` only READ (who is this, are they blocked, already in?); the scan
 * never records anything. The write is still `checkInAction`, reached by one
 * explicit confirm.
 *
 * **ADD5 (D-ADD5-6)** — an enrolled student who did not do what their class was
 * required to do before this session is asked about once, before anything is
 * written (`requiredNotDone`): Let in anyway, or Not let in. A question that is
 * late or fails is not asked, so it never stops the queue.
 *
 * **The same form sent again (D-OF-FIX1).** When an answer is lost on the
 * network the desk sends the same form again. The roster row and the payment
 * are unique in the database; a workbook sale is not, so the form carries a
 * number, recorded with its sales. A form whose number is there gets the
 * answer it already had, before anything is written.
 */

const FORBIDDEN: SessionActionState = { error: "forbidden" };
const NOT_FOUND: SessionActionState = { error: "notFound" };

function revalidateReception(locale: string): void {
  revalidatePath(`/${locale}${ROUTES.centerReception}`);
}

/** Y14 — a sale at check-in moves the workbook's stock and the teacher's position. */
function revalidateWorkbooks(locale: string): void {
  revalidatePath(`/${locale}${ROUTES.centerWorkbooks}`, "layout");
}

function revalidateAffectedSession(locale: string, sessionId: string): void {
  revalidatePath(`/${locale}${ROUTES.centerSession(sessionId)}`);
  revalidatePath(`/${locale}${ROUTES.centerSessions}`);
}

function timeZoneOf(ctx: TenantContext): string {
  return ctx.settings?.timezone ?? DEFAULT_TIMEZONE;
}

/** A refused session id → the `Sessions.errors` key the check-in form shows. */
const SESSION_REFUSAL_ERROR: Record<ReceptionSessionRefusal, string> = {
  notFound: "notFound",
  inactive: "notFound",
  notToday: "sessionNotToday",
  cancelled: "sessionCancelled",
  rescheduled: "sessionRescheduled",
  closed: "sessionClosed",
  branchPaused: "branchPaused",
};

// ── Live type-ahead (M18, docs/04 §11.8) ────────────────────────────────────
// The QR/scan path bypasses this entirely — a scanned payload resolves
// straight to the selected-student panel via the plain form submit
// (`parseScannedStudentInput`, `app/[locale]/(center)/reception/page.tsx`), or
// in session mode through `resolveReceptionInputAction` below — not through
// this dropdown.

export async function searchStudentsForReceptionAction(
  query: string,
): Promise<TypeAheadResult[]> {
  const locale = await getLocale();
  const ctx = await getTenantContext("center");
  if (requireBranchScope(ctx)) return [];
  if (!ctxCan(ctx, "reception.use")) return [];
  const args = parseActionArgs(searchArgs, [query]);
  if (!args) return [];
  const [trimmed] = args;
  if (trimmed.length < 2) return [];

  const rows = await scoped(ctx).students.search({
    query: trimmed,
    where: { active: true },
    take: 8,
  });

  return rows.map((row) => ({
    id: row.id,
    primary: localDisplayName(row, row.user, locale),
    secondary: row.studentCode,
    href: `${ROUTES.centerReception}?studentId=${row.id}`,
  }));
}

// ── Session mode: who is this, and can they be checked in? ──────────────────

/** What the confirm panel is shown — `ready` carries everything it renders. */
export type ReceptionResolution =
  | {
      kind: "ready";
      student: { id: string; name: string; code: string; facts: StudentFacts };
      /** Actively enrolled in the session's class; otherwise a drop-in. */
      enrolled: boolean;
      /** F6 — booked this session online: "Booked" instead of Drop-in. */
      booked: boolean;
      /**
       * Y8 — the "This session only / Enrol in the class" choice: hidden for an
       * enrolled student and a one-time session; shown but disabled for a role
       * that may not enrol (`class.manage`).
       */
      joinChoice: JoinChoice;
    }
  | { kind: "candidates"; students: { id: string; name: string; code: string }[] }
  | { kind: "already"; name: string; time: string; status: "PRESENT" | "LATE" | "ABSENT" }
  | { kind: "blocked"; name: string }
  | { kind: "inactive"; name: string }
  | { kind: "notFound" }
  | { kind: "otherBranch" }
  | { kind: "unreadable" }
  | { kind: "empty" }
  | { kind: "sessionInvalid"; reason: ReceptionSessionRefusal }
  | { kind: "forbidden" };

const MAX_INPUT_LENGTH = 200;

/** Y8 — whether the confirm panel offers "Enrol in the class". */
export type JoinChoice = "hidden" | "enabled" | "noPermission";

function joinChoiceFor(
  ctx: TenantContext,
  enrolled: boolean,
  session: { classGroupId: string | null; kind: string },
): JoinChoice {
  // Y16 (D-Y16): a revision, or an exam (BUG7), is optional — nobody enrols through one.
  if (enrolled || !session.classGroupId || isOptionalSession(session)) return "hidden";
  return ctxCan(ctx, "class.manage") ? "enabled" : "noPermission";
}

async function describeStudent(
  ctx: TenantContext,
  session: Extract<Awaited<ReturnType<typeof validateReceptionSession>>, { ok: true }>["session"],
  student: ReceptionStudent,
  locale: string,
): Promise<ReceptionResolution> {
  const state = await studentSessionState(prisma, {
    centerId: ctx.center.id,
    session,
    student,
  });
  if (state.outcome === "blocked") return { kind: "blocked", name: student.name };
  if (state.outcome === "already") {
    return {
      kind: "already",
      name: student.name,
      time: formatClockTime(state.recordedAt, locale, timeZoneOf(ctx)),
      status: state.status,
    };
  }
  // AA9 (T1): who this is at a glance — grade, system, phone, account link.
  // (The photo the static QR decision once rested on is gone, T7.)
  return {
    kind: "ready",
    student: { id: student.id, name: student.name, code: student.code, facts: student.facts },
    enrolled: state.enrolled,
    booked: state.booked,
    joinChoice: joinChoiceFor(ctx, state.enrolled, session),
  };
}

async function sessionModeScope(sessionId: string) {
  const ctx = await getTenantContext("center");
  // T6: a read under "Whole Management" resolves nothing — the page itself
  // shows the pick-a-branch screen, so there is no session to resolve against.
  if (requireBranchScope(ctx) || !ctxCan(ctx, "reception.use") || !ctxCan(ctx, "attendance.record")) {
    return { ok: false as const, resolution: { kind: "forbidden" } satisfies ReceptionResolution };
  }
  // Re-validated on EVERY request: the id in the URL is untrusted input.
  const check = await validateReceptionSession(prisma, {
    centerId: ctx.center.id,
    sessionId,
    timeZone: timeZoneOf(ctx),
    now: new Date(),
  });
  if (!check.ok) {
    return {
      ok: false as const,
      resolution: { kind: "sessionInvalid", reason: check.reason } satisfies ReceptionResolution,
    };
  }
  return { ok: true as const, ctx, session: check.session };
}

/** A scan or a typed value, in session mode. Reads only — a scan never records money. */
export async function resolveReceptionInputAction(
  sessionId: string,
  raw: string,
  locale: string,
): Promise<ReceptionResolution> {
  const args = parseActionArgs(receptionInputArgs, [sessionId, raw, locale]);
  if (!args) return { kind: "notFound" };
  const [validSessionId, input, validLocale] = args;
  const scope = await sessionModeScope(validSessionId);
  if (!scope.ok) return scope.resolution;
  const { ctx, session } = scope;

  const resolved = await resolveStudentInput(prisma, {
    centerId: ctx.center.id,
    raw: input.slice(0, MAX_INPUT_LENGTH),
    locale: validLocale,
  });

  switch (resolved.kind) {
    case "student":
      return describeStudent(ctx, session, resolved.student, validLocale);
    case "inactive":
      return { kind: "inactive", name: resolved.student.name };
    case "candidates":
      return {
        kind: "candidates",
        students: resolved.students.map(({ id, name, code }) => ({ id, name, code })),
      };
    default:
      return resolved;
  }
}

/** A student picked from the suggestions or the candidate list, in session mode. */
export async function resolveReceptionStudentAction(
  sessionId: string,
  studentProfileId: string,
  locale: string,
): Promise<ReceptionResolution> {
  const args = parseActionArgs(receptionStudentArgs, [sessionId, studentProfileId, locale]);
  if (!args) return { kind: "notFound" };
  const [validSessionId, validStudentId, validLocale] = args;
  const scope = await sessionModeScope(validSessionId);
  if (!scope.ok) return scope.resolution;
  const { ctx, session } = scope;

  const row = await prisma.studentProfile.findFirst({
    where: { id: validStudentId, centerId: ctx.center.id },
    include: studentFactsInclude(ctx.center.id),
  });
  if (!row) return { kind: "notFound" };
  const [student] = await toReceptionStudents(prisma, ctx.center.id, [row], validLocale);
  if (!student.active) return { kind: "inactive", name: student.name };
  return describeStudent(ctx, session, student, validLocale);
}

// ── The check-in itself (unchanged path: attendance + payment) ──────────────

/**
 * D-BUG3-13: for a student the desk's own form has just registered
 * (`justRegistered`), a refusal also says, with `registeredOnly`, that the
 * student is there and only the place is not — read from the session's list
 * after the answer, so it is never said of someone who is in the session (a
 * payment refused after the check-in, the form pressed twice).
 */
export async function checkInAction(
  _state: SessionActionState,
  formData: FormData,
): Promise<SessionActionState> {
  const answer = await recordCheckIn(formData);
  if (!answer.error || answer.error === "gradeMismatch") return answer;
  const parsed = receptionCheckInSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success || !parsed.data.justRegistered) return answer;
  const ctx = await getTenantContext("center");
  if (requireBranchScope(ctx) || !ctxCan(ctx, "reception.use")) return answer;
  const { sessionId, studentProfileId } = parsed.data;
  const [student, row] = await Promise.all([
    scoped(ctx).students.findById(studentProfileId),
    findAttendee(prisma, ctx.center.id, sessionId, studentProfileId),
  ]);
  if (!student || (row && row.attendanceStatus !== "ABSENT")) return answer;
  return { ...answer, registeredOnly: { studentProfileId: student.id } };
}

/**
 * ADD5 (D-ADD5-7) — "Not let in": no attendance and no payment, one small
 * record. Whoever may check in may answer it, on a session that is open today;
 * the question is asked again on the record's own transaction.
 */
async function refuseAtDoor(
  ctx: TenantContext,
  { locale, sessionId, studentProfileId }: { locale: string; sessionId: string; studentProfileId: string },
): Promise<SessionActionState> {
  if (!ctxCan(ctx, "attendance.record")) return FORBIDDEN;
  const centerId = ctx.center.id;
  const now = new Date();
  const check = await validateReceptionSession(prisma, { centerId, sessionId, timeZone: timeZoneOf(ctx), now });
  if (!check.ok) return { error: SESSION_REFUSAL_ERROR[check.reason] };
  if (!(await scoped(ctx).students.findById(studentProfileId))) return NOT_FOUND;
  const result = await refuseEntry(prisma, { centerId, session: check.session, studentProfileId, actorUserId: ctx.user.id, now });
  revalidateReception(locale);
  revalidateAffectedSession(locale, sessionId);
  if (!result.ok) return { error: result.error === "alreadyCheckedIn" ? "alreadyOnRoster" : result.error };
  return { status: "notLetIn" };
}

async function recordCheckIn(formData: FormData): Promise<SessionActionState> {
  const ctx = await getTenantContext("center");
  if (requireBranchScope(ctx)) return PICK_BRANCH;
  if (!ctxCan(ctx, "reception.use")) return FORBIDDEN;
  const db = scoped(ctx);
  const centerId = ctx.center.id;

  const fields = Object.fromEntries(formData);
  const parsed = receptionCheckInSchema.safeParse(fields);
  if (!parsed.success) return NOT_FOUND;
  const { locale, sessionId, studentProfileId, paymentMethodId, joinAs, gradeDecision, moveClassIds, arrivedLate, entryAnswer } = parsed.data;
  if (entryAnswer === "notLetIn") return refuseAtDoor(ctx, { locale, sessionId, studentProfileId });
  // Y20 (D-Y20): a check-in with a payment is money — read-only in support
  // mode, refused before anything is written. A check-in alone is allowed.
  if (paymentMethodId && moneyReadOnly(ctx)) return SUPPORT_READ_ONLY_MONEY;

  // Y11 (D-Y11) — the payment's discount: the session's own (default, checked
  // against the stamp the desk saw), removed, or this student's. Anything but
  // the session's default needs `payment.discount`. Refused before anything
  // is written.
  const discountFields = paymentDiscountFieldsSchema.safeParse(fields);
  if (!discountFields.success) return { error: "invalidDiscount" };
  const discountChoice = paymentDiscountChoiceFrom(discountFields.data);
  if (!discountChoice.ok) {
    return { error: discountChoice.error === "required" ? "discountReasonRequired" : discountChoice.error };
  }
  const discount = discountChoice.choice;
  if (paymentMethodId && discountNeedsPermission(discount) && !ctxCan(ctx, "payment.discount")) return FORBIDDEN;

  // Y14 (D-Y14) — the "Bought <title>" rows ticked. Buying needs
  // `workbook.sell` as well as `payment.record`, and a method (the sale is
  // paid with the payment's). Refused before anything is written.
  const workbookChoice = workbookPurchasesFrom(formData);
  if (!workbookChoice.ok) return { error: sessionSaleErrorKey(workbookChoice.error) };
  const { purchases, mutationId } = workbookChoice;
  if (purchases.length > 0) {
    if (!ctxCan(ctx, "workbook.sell") || !ctxCan(ctx, "payment.record")) return FORBIDDEN;
    if (!paymentMethodId) return { error: "workbook.methodRequired" };
  }

  // The same form sent again: it already checked them in, took the payment and
  // sold, on this number. Its answer, whatever has changed since (the session
  // closed, the last copy sold). Null when this form has sold nothing yet.
  const earlierAnswer = async (): Promise<SessionActionState | null> => {
    if (!mutationId) return null;
    const earlier = await earlierSales(prisma, {
      centerId,
      mutationId,
      sessionId,
      paymentMethodId,
      buyer: { kind: "student", studentProfileId },
      purchases,
    });
    if (!earlier) return null;
    const row = earlier === "formAlreadyUsed" ? null : await findAttendee(prisma, centerId, sessionId, studentProfileId);
    revalidateReception(locale);
    revalidateAffectedSession(locale, sessionId);
    revalidateWorkbooks(locale);
    // Other content, or their payment was voided since ("Not arrived" again):
    // this form is done, and checking them in again takes a new one.
    if (earlier === "formAlreadyUsed" || !row || row.attendanceStatus === "ABSENT") {
      return { error: sessionSaleErrorKey("formAlreadyUsed") };
    }
    return {
      status: "saved",
      attendanceStatus: row.attendanceStatus,
      added: joinAs === "enrol" ? "enrolledCheckedIn" : "checkedIn",
      ...(await describeSessionSales(prisma, centerId, earlier)),
    };
  };
  const answered = await earlierAnswer();
  if (answered) return answered;

  // R7: the desk only ever checks in to *today's* open sessions of this
  // centre — re-checked here for every submit, not just hidden in the UI.
  const check = await validateReceptionSession(prisma, {
    centerId,
    sessionId,
    timeZone: timeZoneOf(ctx),
    now: new Date(),
  });
  if (!check.ok) return { error: SESSION_REFUSAL_ERROR[check.reason] };
  const session = check.session;

  const student = await db.students.findById(studentProfileId);
  if (!student) return NOT_FOUND;

  let attendee = await findAttendee(prisma, centerId, sessionId, studentProfileId);
  let alreadyCheckedIn = attendee !== null && attendee.attendanceStatus !== "ABSENT";
  // UP2 (D-UP2-2): deactivated while the desk had them open. The insert asks again on the locked record.
  if (!student.active && !alreadyCheckedIn) return { error: "studentInactive" };

  // A one-time session (R5) has no class: everyone is a drop-in.
  const enrollment = session.classGroupId
    ? await db.enrollments.findExisting(session.classGroupId, studentProfileId)
    : null;
  const enrolled = enrollment?.status === "ACTIVE";

  // Y8 — "Enrol in the class": only for a student who isn't enrolled, on a
  // class session, not already checked in. Enrolment, check-in and payment in
  // one transaction (`enrolAndCheckIn`); every refusal rolls all of it back.
  if (joinAs === "enrol" && isOptionalSession(session)) return { error: "revisionNoEnrol" };
  if (joinAs === "enrol" && !enrolled && session.classGroupId && !alreadyCheckedIn) {
    if (!ctxCan(ctx, "attendance.record") || !ctxCan(ctx, "class.manage")) return FORBIDDEN;
    if (paymentMethodId && !ctxCan(ctx, "payment.record")) return FORBIDDEN;
    if (await isStudentBlockedFromSession(prisma, centerId, session, student.userId)) {
      return { error: "studentBlocked" };
    }
    // On the list already ("Not arrived"): their grade was asked about when they
    // were added to this session. The class's other days were not (FIX1).
    const step = await runGradeStep(ctx, {
      studentProfileId,
      target: attendee ? NO_STUDY : session,
      targetKind: "class",
      place: { kind: "class", id: session.classGroupId },
      decision: gradeDecision,
      moveClassIds,
      locale,
    });
    if (!step.proceed) return { error: step.error, gradeWarning: step.gradeWarning };
    let enrolGradeChanged: GradeChanged | null = step.changed;
    const enrolMove: GradeStepMove | null = step.move;
    // Z4 (D-Z04) — with "Move them up", the move runs first on the same
    // transaction as the enrolment, check-in and payment: any refusal rolls
    // all of it back.
    const result = await enrolAndCheckIn(prisma, {
      centerId,
      session,
      studentProfileId,
      actorUserId: ctx.user.id,
      paymentMethodId,
      discount,
      purchases,
      mutationId,
      arrivedLate,
      ...(enrolMove ? { move: enrolMove.plan } : {}),
    });
    revalidateReception(locale);
    revalidateAffectedSession(locale, sessionId);
    revalidatePath(`/${locale}${ROUTES.centerClass(session.classGroupId)}`);
    revalidatePath(`/${locale}${ROUTES.centerStudent(studentProfileId)}`);
    if (enrolMove && result.ok && result.moved) {
      enrolGradeChanged = movedNote(enrolMove, result.moved);
      for (const leftId of enrolMove.plan.classGroupIds) revalidatePath(`/${locale}${ROUTES.centerClass(leftId)}`);
    }
    const changed = enrolGradeChanged ? { gradeChanged: enrolGradeChanged } : {};
    if (!result.ok) {
      // The same form at the same moment: the other copy enrolled them, so
      // this one was refused. By now that one's result is there to answer with.
      const sameForm = await earlierAnswer();
      if (sameForm) return sameForm;
      // …or it sold nothing, so it left no number to find: with no payment
      // asked for either, being in the session is the whole of what was asked.
      if (!paymentMethodId && (result.error === "alreadyEnrolled" || result.error === "alreadyCheckedIn")) {
        const row = await findAttendee(prisma, centerId, sessionId, studentProfileId);
        if (row && row.attendanceStatus !== "ABSENT") {
          return { status: "saved", attendanceStatus: row.attendanceStatus, alreadyCheckedIn: true, ...changed };
        }
      }
      if (result.error === "sessionFull") {
        return { error: "sessionFull", errorDate: formatDate(result.date, locale), ...changed };
      }
      if (result.error === "payment") return { error: result.paymentError, ...changed };
      if (result.error === "alreadyCheckedIn") return { error: "alreadyOnRoster", ...changed };
      if (result.error === "workbook") return { error: sessionSaleErrorKey(result.workbookError), ...changed };
      return { error: result.error, ...changed };
    }
    if (result.workbooks && result.workbooks.sales.length > 0) revalidateWorkbooks(locale);
    return {
      status: "saved",
      attendanceStatus: result.attendee.attendanceStatus,
      added: "enrolledCheckedIn",
      ...changed,
      ...(await askNumberAfter(ctx, { studentProfileId, classGroupId: session.classGroupId, locale })),
      ...(await describeSessionSales(prisma, centerId, result.workbooks)),
    };
  }

  // ADD5 — asked of an enrolled student only, before anything is written.
  const door = { centerId, session, studentProfileId, actorUserId: ctx.user.id, now: new Date() };
  const askEntry = () => (enrolled ? askAtDoor(prisma, door) : null);

  let gradeChanged: GradeChanged | null = null;
  if (attendee && attendee.attendanceStatus === "ABSENT") {
    // T5 — "Not arrived" (a void or refund reset them, or a drop-in who never
    // came): the same row is checked in again, Present or Late decided by the
    // server from this arrival (`recheckInAttendee`), and a NEW payment is
    // recorded below with snapshots frozen now. A blocked student is refused.
    if (!ctxCan(ctx, "attendance.record")) return FORBIDDEN;
    if (await isStudentBlockedFromSession(prisma, centerId, session, student.userId)) {
      return { error: "studentBlocked" };
    }
    const entry = await askEntry();
    if (entry && entryAnswer !== "letIn") return { error: "requiredNotDone", entryWarning: entry };
    const rechecked = entry
      ? await letInAnyway(prisma, { ...door, about: entryAbout(entry.missing) }, { recheck: { attendeeId: attendee.id, arrivedLate } })
      : await recheckInAttendee(prisma, { centerId, attendeeId: attendee.id, recordedBy: ctx.user.id }, { arrivedLate });
    if (!rechecked.ok) {
      if (rechecked.error === "notFound") return NOT_FOUND;
      if (rechecked.error !== "alreadyCheckedIn") return { error: rechecked.error };
      // Another desk checked them in first: report it, never a second change.
      alreadyCheckedIn = true;
      attendee = await findAttendee(prisma, centerId, sessionId, studentProfileId);
      if (!attendee) return NOT_FOUND;
    } else {
      attendee = rechecked.attendee;
    }
  } else if (!attendee) {
    if (!ctxCan(ctx, "attendance.record")) return FORBIDDEN;
    // A blocked student (either scope) is refused before anything is written.
    if (await isStudentBlockedFromSession(prisma, centerId, session, student.userId)) {
      return { error: "studentBlocked" };
    }
    // Y8 — a student who isn't enrolled is being added to this session: the
    // grade and education system check runs first (an enrolled student is not "added").
    let move: GradeStepMove | null = null;
    if (!enrolled) {
      const step = await runGradeStep(ctx, {
        studentProfileId,
        target: session,
        targetKind: session.classGroupId ? "class" : "session",
        place: { kind: "session", id: sessionId },
        decision: gradeDecision,
        moveClassIds,
        locale,
      });
      if (!step.proceed) return { error: step.error, gradeWarning: step.gradeWarning };
      gradeChanged = step.changed;
      move = step.move;
    }
    const entry = await askEntry();
    if (entry && entryAnswer !== "letIn") return { error: "requiredNotDone", entryWarning: entry };
    const checkInParams = {
      centerId,
      sessionId,
      studentProfileId,
      enrollmentId: enrolled ? enrollment!.id : null,
      isDropIn: !enrolled,
      recordedBy: ctx.user.id,
    };
    try {
      if (move) {
        // Z4 (D-Z04) — "Move them up", then this session only: the move and
        // the check-in are one transaction (a refused check-in moves nothing);
        // the payment follows exactly as for any check-in.
        const moved = await moveThenAdd(
          prisma,
          { centerId, studentProfileId, actorUserId: ctx.user.id, plan: move.plan },
          async (tx) => {
            try {
              return { ok: true as const, attendee: await createAttendance(tx, checkInParams, { arrivedLate }) };
            } catch (error) {
              if (error instanceof SessionClosedError) return { ok: false as const, error: error.reason };
              throw error;
            }
          },
        );
        if (!moved.ok) return { error: moved.refused === "move" ? moved.error : moved.result.error };
        attendee = moved.result.attendee;
        gradeChanged = movedNote(move, moved.move);
        for (const leftId of move.plan.classGroupIds) revalidatePath(`/${locale}${ROUTES.centerClass(leftId)}`);
      } else if (entry) {
        const letIn = await letInAnyway(
          prisma,
          { ...door, about: entryAbout(entry.missing) },
          { create: { enrollmentId: checkInParams.enrollmentId, isDropIn: checkInParams.isDropIn }, arrivedLate },
        );
        if (!letIn.ok) return { error: letIn.error };
        attendee = letIn.attendee;
      } else {
        attendee = await createAttendance(prisma, checkInParams, { arrivedLate });
      }
    } catch (error) {
      // Cancelled, rescheduled or closed session (M15/R2) — refused
      // server-side here too, not just hidden in the Reception UI.
      if (error instanceof SessionClosedError) {
        return { error: error.reason, ...(gradeChanged ? { gradeChanged } : {}) };
      }
      // Two desks scanned the same card at once: the unique (session, student)
      // key let one row in. The other is a duplicate — report it, never a 500.
      const raced = await findAttendee(prisma, centerId, sessionId, studentProfileId);
      if (!raced) throw error;
      attendee = raced;
      alreadyCheckedIn = true;
    }
  }

  // "Attend = pay, or not counted" — only PRESENT/LATE is ever payable
  // (lib/db/payments.ts `recordPayment` enforces this too, and refuses a
  // closed session on its own; this check just avoids an unnecessary
  // transaction when it plainly cannot apply).
  const payable = attendee.attendanceStatus === "PRESENT" || attendee.attendanceStatus === "LATE";
  let workbooks: SessionSalesOutcome | null = null;
  if (paymentMethodId && payable) {
    if (!ctxCan(ctx, "payment.record")) return FORBIDDEN;

    // The audit row commits with the payment or not at all (SEC-60). Y14
    // (D-Y14): the ticked workbooks are sold on the SAME transaction, after
    // the payment — a workbook refusal other than stock throws and rolls the
    // payment back with it; a workbook that ran out is skipped and reported.
    let result: Awaited<ReturnType<typeof recordPayment>>;
    try {
      const done = await prisma.$transaction(async (tx) => {
        const recorded = await recordPayment(tx, centerId, attendee.id, paymentMethodId, ctx.user.id, { discount });
        if (recorded.ok) await writePaymentRecordAudit(tx, centerId, ctx.user.id, recorded.payment);
        const sold =
          purchases.length > 0 && (recorded.ok || recorded.error === "alreadyPaid")
            ? await sellSessionWorkbooksOrThrow(tx, {
                centerId,
                sessionId,
                purchases,
                paymentMethodId,
                buyer: { kind: "student", studentProfileId },
                sessionAttendeeId: attendee.id,
                actorUserId: ctx.user.id,
                mutationId,
              })
            : null;
        return { recorded, sold };
      }, WRITE_TRANSACTION_OPTIONS);
      result = done.recorded;
      workbooks = done.sold;
    } catch (error) {
      if (!(error instanceof SessionWorkbookRefusal)) throw error;
      revalidateReception(locale);
      revalidateAffectedSession(locale, sessionId);
      return { error: sessionSaleErrorKey(error.error), ...(gradeChanged ? { gradeChanged } : {}) };
    }

    if (!result.ok && result.error !== "alreadyPaid") {
      // "alreadyPaid" is fine to swallow — the check-in itself still
      // succeeded, they simply already have an active payment on file.
      revalidateReception(locale);
      revalidateAffectedSession(locale, sessionId);
      return { error: result.error, ...(gradeChanged ? { gradeChanged } : {}) };
    }
  }

  revalidateReception(locale);
  revalidateAffectedSession(locale, sessionId);
  if (workbooks && workbooks.sales.length > 0) revalidateWorkbooks(locale);
  if (gradeChanged) revalidatePath(`/${locale}${ROUTES.centerStudent(studentProfileId)}`);
  return {
    status: "saved",
    attendanceStatus: attendee.attendanceStatus,
    alreadyCheckedIn,
    added: "checkedIn",
    ...(gradeChanged ? { gradeChanged } : {}),
    ...(await describeSessionSales(prisma, centerId, workbooks)),
  };
}
