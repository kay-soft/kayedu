"use server";

import { getLocale } from "next-intl/server";
import type { Prisma } from "@prisma/client";
import { revalidatePath } from "next/cache";

import { PICK_BRANCH, isPickBranch, requireBranchScope, type PickBranch } from "@/lib/auth/branch-scope";
import { ctxCan, getTenantContext, type TenantContext } from "@/lib/auth/tenant";
import { SUPPORT_READ_ONLY_MONEY, moneyReadOnly } from "@/lib/auth/support";
import {
  changeAttendanceStatus,
  createAttendance,
  findAttendee,
  isStudentBlockedFromSession,
  SessionClosedError,
} from "@/lib/db/attendance";
import type { AddPlace } from "@/lib/db/add-clashes";
import { writeAuditLog } from "@/lib/db/audit";
import {
  createManualSession,
  createOneOffSession,
  deleteManualSession,
  type CreateManualSessionResult,
} from "@/lib/db/class-sessions";
import { resolveGrade, resolveSystem } from "@/lib/center-catalog-choice";
import { prisma } from "@/lib/db/client";
import {
  MatchGoneError,
  createPerson,
  describeMatch,
  isStillLinkable,
  resolveContact,
  seedLocalName,
} from "@/lib/db/identity";
import { recordPayment, voidPayment, writePaymentRecordAudit } from "@/lib/db/payments";
import { refundPayment } from "@/lib/db/refunds";
import { samePersonStep, sameStudentHere } from "@/lib/db/private-ends";
import { privateLabels } from "@/lib/db/private-label";
import { scoped, type ScopedDb } from "@/lib/db/scoped";
import { closeSession, runInTransaction, WRITE_TRANSACTION_OPTIONS } from "@/lib/db/session-lifecycle";
import { validateReceptionSession } from "@/lib/db/reception";
import { staffBookSession } from "@/lib/db/session-bookings";
import { enrolAndCheckIn, enrolStudent, moveThenAdd, newStudentStudyWarning, studyQuestion } from "@/lib/db/staff-add";
import { formatDate } from "@/lib/format";
import type { GradeChanged } from "@/lib/grade-warning";
import { CONFLICT_POLICY, DEFAULT_TIMEZONE, centreTimeZone, dateKey } from "@/lib/scheduling";
import { isOptionalSession } from "@/lib/session-kinds";
import { askNumberAfter, movedNote, runGradeStep } from "@/lib/staff-add-step";
import type { AdjustedSettlement } from "@/lib/db/settlements";
import {
  cancelSession,
  rescheduleSession,
  updateSessionRooms,
  type DatedConflict,
} from "@/lib/db/sessions";
import { changeRevisionBooking } from "@/lib/db/joining-options";
import { createQuickSession } from "@/lib/db/quick-session";
import { changeSessionHours, paidStudents } from "@/lib/db/session-hours";
import { describeConflicts } from "@/lib/db/slot-conflicts";
import { placeAgainOnRace, registerStudentOnce, studentOfForm, writeStudentRecord } from "@/lib/db/student-writes";
import { redirect } from "@/lib/i18n/navigation";
import { ROUTES } from "@/lib/routes";
import type { TypeAheadResult } from "@/components/center/type-ahead-search";
import { fieldErrorsFrom } from "@/lib/validation/form";
import {
  addNewAttendeeSchema,
  cancelSessionSchema,
  deleteSessionSchema,
  endSessionSchema,
  futureSessionAddSchema,
  newClassSessionSchema,
  newOneOffSessionSchema,
  recordPaymentSchema,
  refundPaymentSchema,
  rescheduleSessionSchema,
  sessionRoomsSchema,
  revisionBookingSchema,
  sessionHoursSchema,
  setAttendanceSchema,
  voidPaymentSchema,
  type SessionActionState,
} from "@/lib/validation/sessions";
import { boundSearchArgs, parseActionArgs } from "@/lib/validation/action-args";
import { quickSessionSchema } from "@/lib/validation/fast-attendance";
import {
  discountInputFrom,
  discountNeedsPermission,
  discountPreviewSchema,
  paymentDiscountChoiceFrom,
  paymentDiscountFieldsSchema,
  sessionDiscountSchema,
  type DiscountPreviewArgs,
  type DiscountPreviewState,
} from "@/lib/validation/discounts";
import { previewSessionDiscount, setSessionDiscount } from "@/lib/db/discounts";
import { discountPartPercents } from "@/lib/money";
import {
  describeSessionSales,
  earlierSalesOfAttendee,
  sellSessionWorkbooksOrThrow,
  SessionWorkbookRefusal,
} from "@/lib/db/session-workbooks";
import { sessionSaleErrorKey, workbookPurchasesFrom } from "@/lib/validation/workbooks";
import { displayName, localDisplayName, type PersonNameValues } from "@/lib/person-name";
import { studentFacts } from "@/lib/student-facts";

/**
 * Session roster, attendance and payment actions (M5 — the daily loop).
 * Every action follows docs/02 §7: getTenantContext() → permission check →
 * zod → scoped write → audit if sensitive → revalidate.
 *
 * Attendance: a first-time mark is a check-in, `attendance.record`
 * (RECEPTIONIST's baseline), whose PRESENT/LATE status the data layer decides
 * from the clock (R2 — no status picker anywhere). T2: an existing student's
 * check-in is reception's `checkInAction`, reached from the session page's
 * confirm panel — this file keeps only the new-student registration, which
 * checks its person in as a drop-in itself;
 * changing an already-marked row is `attendance.correct` (Owner/Manager, or a
 * granted receptionist), allowed only while the session is live, and is
 * always audited (spec §5 "Attendance"). Switching a paid student to ABSENT
 * voids their payment in the same transaction and needs `payment.void` too.
 *
 * Closed sessions (R2) refuse every write here by the data layer's own guard
 * (lib/db/session-lifecycle.ts) — the refusal comes back as the same
 * `{ error }` shape, `sessionClosed`, never a generic failure.
 *
 * Money: `recordPaymentAction`/`voidPaymentAction` never touch
 * `prisma.payment.*` directly — both call into `lib/db/payments.ts` inside a
 * transaction, the one place the snapshot math and the void/no-op rules live
 * (CLAUDE.md rule 3, docs/01-data-model.md §3).
 */

const FORBIDDEN: SessionActionState = { error: "forbidden" };
const NOT_FOUND: SessionActionState = { error: "notFound" };

type Scope = { ctx: TenantContext; db: ScopedDb };

async function sessionScope(): Promise<Scope | PickBranch> {
  const ctx = await getTenantContext("center");
  if (requireBranchScope(ctx)) return PICK_BRANCH;
  return { ctx, db: scoped(ctx) };
}

// ── Live type-ahead (M18, docs/04 §11.8) ────────────────────────────────────

/**
 * Candidates for "add student to this session's roster" — a student not
 * already enrolled or already on the roster. Selecting a result (T2) opens
 * reception's confirm panel on the session page — `facts` is what that panel
 * shows under the name (AA9, T1: grade, system, phone, account link); `href`
 * is only the no-JavaScript fallback (`?q=<exact student code>`).
 */
export async function searchAddAttendeeCandidatesAction(
  sessionId: string,
  query: string,
): Promise<TypeAheadResult[]> {
  const locale = await getLocale();
  const scope = await sessionScope();
  if (isPickBranch(scope)) return [];
  const { ctx, db } = scope;
  if (!ctxCan(ctx, "attendance.record")) return [];
  const args = parseActionArgs(boundSearchArgs, [sessionId, query]);
  if (!args) return [];
  const [validSessionId, trimmed] = args;
  if (trimmed.length < 2) return [];

  const session = await db.sessions.findDetailById(validSessionId);
  if (!session) return [];

  // A one-time session (R5) has no class, so nobody is enrolled in it.
  const enrollments = session.classGroupId ? await db.enrollments.listForClass(session.classGroupId) : [];
  const rosterIds = new Set<string>([
    ...enrollments
      .filter((enrollment) => enrollment.status === "ACTIVE")
      .map((enrollment) => enrollment.studentProfileId),
    ...session.attendees
      .filter((attendee): attendee is typeof attendee & { studentProfileId: string } =>
        Boolean(attendee.studentProfileId),
      )
      .map((attendee) => attendee.studentProfileId),
  ]);

  const rows = await db.students.search({
    query: trimmed,
    where: {
      active: true,
      ...(rosterIds.size > 0 ? { NOT: { id: { in: [...rosterIds] } } } : {}),
    },
    take: 8,
  });

  const labels = await privateLabels(prisma, ctx.center.id, rows, locale);
  return rows.map((row) => ({
    id: row.id,
    primary: localDisplayName(row, row.user, locale),
    secondary: row.studentCode,
    href: `${ROUTES.centerSession(sessionId)}?q=${encodeURIComponent(row.studentCode)}`,
    facts: studentFacts(locale, row, { privateOf: labels.get(row.id) }),
  }));
}

function revalidateSessionDetail(locale: string, sessionId: string): void {
  revalidatePath(`/${locale}${ROUTES.centerSession(sessionId)}`);
}

function revalidateSessionList(locale: string): void {
  revalidatePath(`/${locale}${ROUTES.centerSessions}`);
  // BUG10: the week's rooms are the same sessions.
  revalidatePath(`/${locale}${ROUTES.centerSchedule}`);
}

function revalidateReceptionDesk(locale: string): void {
  revalidatePath(`/${locale}${ROUTES.centerReception}`);
  revalidatePath(`/${locale}${ROUTES.centerFastAttendance}`);
}

/**
 * Runs an attendance write and turns `SessionClosedError` (M15, spec §7
 * criterion 17 — the cancelled/rescheduled-session guard) into the same
 * `{ error }` shape every other refusal in this file already returns.
 */
async function writeAttendance<T>(
  write: () => Promise<T>,
): Promise<{ ok: true; value: T } | { ok: false; error: SessionActionState }> {
  try {
    return { ok: true, value: await write() };
  } catch (error) {
    if (error instanceof SessionClosedError) {
      return { ok: false, error: { error: error.reason } };
    }
    throw error;
  }
}

/**
 * Every `settlement.adjust` row a void's or refund's live adjustment owes
 * (docs/00 §5) — on the money transaction's own client (SEC-60).
 */
async function auditSettlementAdjustments(
  tx: Prisma.TransactionClient,
  ctx: TenantContext,
  adjusted: AdjustedSettlement[],
  trigger: "payment.void" | "payment.refund",
  paymentId: string,
): Promise<void> {
  for (const { settlement, previousTotal } of adjusted) {
    await writeAuditLog(
      {
        centerId: ctx.center.id,
        actorUserId: ctx.user.id,
        action: "settlement.adjust",
        entityType: "Settlement",
        entityId: settlement.id,
        before: { totalAmount: previousTotal },
        after: { totalAmount: settlement.totalAmount, trigger, paymentId },
      },
      tx,
    );
  }
}

// ── First-time check-in ─────────────────────────────────────────────────────
//
// There is no check-in action in this file (T2). Every first-time mark — the
// roster's Check in button, an existing student found by search — goes through
// reception's `checkInAction` (`app/[locale]/(center)/reception/actions.ts`)
// after the session page's confirm panel: one function writes the attendance
// and the payment, and nothing is written before its confirm. The only first-
// time mark made here is `addNewAttendeeAction` below, a registration form that
// is its own confirm.

// ── Correct attendance on an already-marked roster row (live only) ─────────

/**
 * `attendance.correct` on a live session (R2). Every real change writes a
 * `SessionAttendanceChange` row plus the `attendance.correct` audit row.
 * PRESENT/LATE → ABSENT on a student holding an active payment voids that
 * payment in the same transaction — it needs `payment.void` as well, and an
 * explicit `confirmVoid` from the roster's confirmation dialog (which says
 * plainly that the payment will be voided); the void adds its own
 * `payment.void` audit row. All of it is written by `changeAttendanceStatus`
 * inside one transaction. **A change that voids a payment needs a reason**
 * (SEC-2b, D-13) — zod, this action and the data layer each refuse one
 * without; a change that voids nothing keeps it optional.
 */
export async function setAttendanceAction(
  _state: SessionActionState,
  formData: FormData,
): Promise<SessionActionState> {
  const scope = await sessionScope();
  if (isPickBranch(scope)) return scope;
  const { ctx, db } = scope;
  if (!ctxCan(ctx, "attendance.correct")) return FORBIDDEN;

  const parsed = setAttendanceSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: fieldErrorsFrom(parsed.error) };
  const { locale, sessionId, studentProfileId, status, reason, confirmVoid } = parsed.data;

  const session = await db.sessions.findById(sessionId);
  if (!session) return NOT_FOUND;
  const existing = await findAttendee(prisma, ctx.center.id, sessionId, studentProfileId);
  if (!existing) return { error: "notCheckedIn" };
  if (existing.attendanceStatus === status) return { status: "saved" };

  const mayVoidPayment = ctxCan(ctx, "payment.void");
  if (status === "ABSENT") {
    const activePayment = await db.payments.findActiveForAttendee(existing.id);
    // Y20 (D-Y20): this change would void a payment — money is read-only in support mode.
    if (activePayment && moneyReadOnly(ctx)) return SUPPORT_READ_ONLY_MONEY;
    if (activePayment && !mayVoidPayment) return FORBIDDEN;
    if (activePayment && !confirmVoid) return { error: "voidConfirmationRequired" };
    if (activePayment && !reason) return { fieldErrors: { reason: "reasonRequired" } };
  }

  const result = await changeAttendanceStatus(prisma, {
    centerId: ctx.center.id,
    attendeeId: existing.id,
    status,
    changedBy: ctx.user.id,
    reason,
    mayVoidPayment,
  });
  if (!result.ok) {
    if (result.error === "voidNotPermitted") return FORBIDDEN;
    if (result.error === "reasonRequired") return { fieldErrors: { reason: "reasonRequired" } };
    return { error: result.error };
  }
  // The change row and its audit rows (`attendance.correct`, and
  // `payment.void`/`settlement.adjust` when a payment was voided) were
  // written by `changeAttendanceStatus` in the same transaction as the change.

  revalidateSessionDetail(locale, sessionId);
  revalidateSessionList(locale);
  revalidateReceptionDesk(locale);
  return { status: result.voidedPayment ? "voided" : "saved" };
}

// ── Add a student to the session's roster (spec §4.1 item 7) ───────────────

/**
 * A brand-new student, added straight to this session as a drop-in — reusing
 * M3's duplicate-match flow exactly (`lib/db/identity.ts`): a contact that
 * already belongs to someone surfaces the match and waits for confirmation
 * rather than ever creating a second identity (spec §5). If that person
 * already has a `StudentProfile` at this center, it is reused rather than
 * duplicated — this form is for "who is this," not "is this a new record."
 *
 * D-BUG3-13: the student and the `student.create` audit row commit together,
 * before the session is asked for a place. A session that refuses answers with
 * its reason **and** `registeredOnly`: the student is registered, only not in
 * this session. The same form sent again (its `mutationId`) goes on with that
 * student: it asks nothing twice and registers nobody twice.
 */
export async function addNewAttendeeAction(
  _state: SessionActionState,
  formData: FormData,
): Promise<SessionActionState> {
  const scope = await sessionScope();
  if (isPickBranch(scope)) return scope;
  const { ctx, db } = scope;
  if (!ctxCan(ctx, "attendance.record") || !ctxCan(ctx, "student.manage")) {
    return FORBIDDEN;
  }

  const parsed = addNewAttendeeSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: fieldErrorsFrom(parsed.error) };

  const { locale, sessionId, firstName, lastName, firstNameAr, lastNameAr, email, phone, linkUserId, joinAs, gradeDecision, samePerson, samePersonPhone, mutationId } =
    parsed.data;
  const centerId = ctx.center.id;
  if (!mutationId) return { error: "formOutdated" };

  const [session, grade, system, sent] = await Promise.all([
    db.sessions.findDetailById(sessionId),
    resolveGrade(db, parsed.data.gradeId),
    resolveSystem(db, parsed.data.educationSystemId),
    studentOfForm(prisma, centerId, mutationId),
  ]);
  // The student this form registered: every refusal after that says so.
  let registeredId = sent;
  const refused = (state: SessionActionState): SessionActionState =>
    registeredId ? { ...state, registeredOnly: { studentProfileId: registeredId } } : state;
  if (!session) return NOT_FOUND;
  if (!grade.ok) return { fieldErrors: { gradeId: "notFound" } };
  if (!system.ok) return { fieldErrors: { educationSystemId: "notFound" } };

  // Y8 — where the new student goes: today's session (a check-in, as before,
  // or enrolled and checked in) or a future one (a staff booking, or the
  // enrolment alone). Decided and permission-checked BEFORE anyone is created.
  const today = await validateReceptionSession(prisma, {
    centerId,
    sessionId,
    timeZone: ctx.settings?.timezone ?? DEFAULT_TIMEZONE,
    now: new Date(),
  });
  const future = !today.ok && today.reason === "notToday";
  if (!today.ok && !future) return refused({ error: TODAY_REFUSAL_ERROR[today.reason] });
  // Y16 (D-Y16): nobody enrols through a revision; a future one-time revision
  // takes a staff booking like a class session.
  const revision = isOptionalSession(session);
  if (joinAs === "enrol" && revision) return refused({ error: "revisionNoEnrol" });
  const enrol = joinAs === "enrol" && session.classGroupId !== null;
  if (enrol && !ctxCan(ctx, "class.manage")) return refused(FORBIDDEN);
  if (future && !enrol && !ctxCan(ctx, "approvals.manage")) return refused(FORBIDDEN);
  if (future && !session.classGroupId && !revision) return refused({ error: "oneOffNotToday" });

  /** The place in the session for a student who is registered, and what the form is told. */
  const placed = async (profileId: string): Promise<SessionActionState> => {
    const result = await placeAgainOnRace(() => placeInSession(ctx, db, { session, studentProfileId: profileId, enrol, future, locale }));
    if (!result.ok) {
      // In already: this form's own first send did it — said as done, not as a refusal.
      if (registeredId && result.already) return { status: "created", added: result.already };
      return result.inSession ? result.state : refused(result.state);
    }
    const { added } = result;

    revalidateSessionDetail(locale, sessionId);
    revalidateSessionList(locale);
    revalidateReceptionDesk(locale);
    if (session.classGroupId && added.startsWith("enrolled")) {
      revalidatePath(`/${locale}${ROUTES.centerClass(session.classGroupId)}`);
    }
    return { status: "created", added };
  };

  let studentProfileId = sent;
  if (!studentProfileId) {
    const contact = { email, phone };
    const resolution = await resolveContact(
      { centerId, actorUserId: ctx.user.id, adding: "student" },
      contact,
    );
    if (resolution.kind === "rateLimited") return { error: "rateLimited" };
    const target = session.classGroup ?? session;
    const targetKind = session.classGroup && !isOptionalSession(session) ? ("class" as const) : ("session" as const);
    const aboutPlace = { centerId, locale, target, targetKind, place: placeOfAdd(session, enrol), reader: "branch" as const, timeZone: centreTimeZone(ctx.settings) };

    // ADD7 (D-ADD7-14): a teacher typed this very number for a student here — asked before anything else.
    const same = await samePersonStep(prisma, { centerId, locale, phone, samePerson, samePersonPhone });
    if (same.kind === "ask") return { status: "samePerson", samePerson: same.samePerson };
    if (same.kind === "same") {
      const there = session.classGroupId ? await db.enrollments.findExisting(session.classGroupId, same.studentProfileId) : null;
      const gradeWarning = there || gradeDecision === "continue" ? null : await studyQuestion(prisma, { ...aboutPlace, studentProfileId: same.studentProfileId });
      if (gradeWarning) return { error: "gradeMismatch", gradeWarning };
      const kept = await sameStudentHere(prisma, { centerId, actorUserId: ctx.user.id, studentProfileId: same.studentProfileId, contact: { phone, email } });
      if (!kept.ok) return { error: kept.error };
      revalidatePath(`/${locale}${ROUTES.centerStudents}`);
      return placed(kept.studentProfileId);
    }
    if (resolution.kind === "conflict") return { error: "contactConflict" };

    let userId: string | null = null;
    let described: Awaited<ReturnType<typeof describeMatch>> | null = null;
    if (resolution.kind === "matched") {
      const match = await describeMatch(centerId, resolution.match, contact, locale);
      described = match;
      if (linkUserId !== resolution.match.user.id) {
        return { status: "matchFound", match };
      }
      // Already a student here: reuse that profile (below). Anyone else must be
      // linkable (SEC-2a, D-01/D-02) — a phone alone never attaches a record.
      if (!match.linkable && match.existingHere !== "student") {
        return { error: "matchGone" };
      }
      userId = resolution.match.user.id;
    } else if (linkUserId) {
      return { error: "matchGone" };
    }

    const name = seedLocalName(resolution, { firstName, lastName, firstNameAr, lastNameAr }, described);

    // BUG3 (D-BUG3-1, -2): the grade or the education system differs from the
    // class's or session's — asked before anyone is registered or added. A
    // person shown without a name is not compared.
    if (gradeDecision !== "continue") {
      const gradeWarning = described?.existingProfileId
        ? await studyQuestion(prisma, { ...aboutPlace, studentProfileId: described.existingProfileId })
        : await newStudentStudyWarning(prisma, {
            centerId,
            locale,
            name,
            record: { gradeId: grade.id, educationSystemId: system.id },
            linkUserId: described?.name ? userId : null,
            target,
            targetKind,
          });
      if (gradeWarning) return { error: "gradeMismatch", gradeWarning, ...(described ? { match: described } : {}) };
    }

    try {
      const student = await registerStudentOnce(prisma, { centerId, mutationId }, async (tx, id) => {
        const personId =
          userId ??
          (
            await createPerson(
              { firstName, lastName, firstNameAr, lastNameAr, email, phone, altPhone: null, locale },
              tx,
            )
          ).id;

        // Already registered at this center under another flow? Reuse that
        // profile instead of creating a second one for the same person here.
        const existingProfile = await tx.studentProfile.findFirst({
          where: { userId: personId, centerId },
        });
        if (existingProfile) return existingProfile;
        // UI2 (D-UI2-1): a sign-up may have become this person since the match.
        if (userId && !(await isStillLinkable(tx, userId, email))) throw new MatchGoneError();

        return writeStudentRecord(tx, {
          centerId,
          actorUserId: ctx.user.id,
          userId: personId,
          id,
          linked: userId !== null,
          from: { sessionId },
          data: {
            firstName: name.firstName,
            lastName: name.lastName,
            firstNameAr: name.firstNameAr,
            lastNameAr: name.lastNameAr,
            email,
            phone,
            gradeId: grade.id,
            educationSystemId: system.id,
          },
        });
      });
      studentProfileId = student.id;
      if (student.registered) registeredId = student.id;
    } catch (error) {
      if (error instanceof MatchGoneError) return { error: "matchGone" };
      if (
        error instanceof Error &&
        "code" in error &&
        (error as { code?: string }).code === "P2002"
      ) {
        return { error: "contactInUse" };
      }
      throw error;
    }
    // Registered, whatever the session answers now: search finds them at once.
    if (registeredId) revalidatePath(`/${locale}${ROUTES.centerStudents}`);
  }

  return placed(studentProfileId);
}

type Added = NonNullable<SessionActionState["added"]>;

/** FIX1 — what an add from a session's page is to: its class ("Enrol in the class"), or only this session. */
function placeOfAdd(session: { id: string; classGroupId: string | null }, enrol: boolean): AddPlace {
  return enrol && session.classGroupId ? { kind: "class", id: session.classGroupId } : { kind: "session", id: session.id };
}

/** The registered student's place: a check-in, an enrolment, both, or a booking. */
async function placeInSession(
  ctx: TenantContext,
  db: ScopedDb,
  input: {
    session: { id: string; classGroupId: string | null; teacherId: string };
    studentProfileId: string;
    enrol: boolean;
    future: boolean;
    locale: string;
  },
): Promise<
  | { ok: true; added: Added }
  /** `already`: what was asked for is there. `inSession`: they are in it, though not as asked. */
  | { ok: false; state: SessionActionState; already?: Added; inSession?: boolean }
> {
  const { session, studentProfileId, enrol, future, locale } = input;
  const centerId = ctx.center.id;
  const actorUserId = ctx.user.id;

  const onRoster = async () => {
    if (!(await db.attendees.findExisting(session.id, studentProfileId))) return null;
    const enrolled = enrol && (await db.enrollments.findExisting(session.classGroupId!, studentProfileId))?.status === "ACTIVE";
    const already: Added | undefined = future || (enrol && !enrolled) ? undefined : enrol ? "enrolledCheckedIn" : "checkedIn";
    return { ok: false as const, state: { error: "alreadyOnRoster" }, inSession: true, already };
  };
  const there = await onRoster();
  if (there) return there;
  const student = await db.students.findById(studentProfileId);
  if (student && (await isStudentBlockedFromSession(prisma, ctx.center.id, session, student.userId))) {
    return { ok: false, state: { error: "studentBlocked" } };
  }

  if (enrol && !future) {
    const result = await enrolAndCheckIn(prisma, { centerId, session, studentProfileId, actorUserId, paymentMethodId: null });
    if (result.ok) return { ok: true, added: "enrolledCheckedIn" };
    // Another send of the same form may have done it while this one waited.
    return (await onRoster()) ?? { ok: false, state: futureOrDeskError(result, locale) };
  }
  if (enrol) {
    const result = await runInTransaction(prisma, (tx) =>
      enrolStudent(tx, { centerId, classGroupId: session.classGroupId!, studentProfileId, actorUserId, source: "session", sessionId: session.id }),
    );
    if (result.ok) return { ok: true, added: "enrolled" };
    return { ok: false, state: futureOrDeskError(result, locale), ...(result.error === "alreadyEnrolled" ? { already: "enrolled", inSession: true } : {}) };
  }
  if (future) {
    const result = await runInTransaction(prisma, (tx) =>
      staffBookSession(tx, { centerId, sessionId: session.id, studentProfileId, staffUserId: actorUserId }),
    );
    if (result.ok) return { ok: true, added: "booked" };
    const inSession = result.error === "alreadyBooked" || result.error === "alreadyEnrolled";
    return { ok: false, state: { error: result.error }, inSession, ...(result.error === "alreadyBooked" ? { already: "booked" } : {}) };
  }
  const attendance = await writeAttendance(() =>
    createAttendance(prisma, { centerId, sessionId: session.id, studentProfileId, enrollmentId: null, isDropIn: true, recordedBy: actorUserId }),
  );
  return attendance.ok ? { ok: true, added: "checkedIn" } : { ok: false, state: attendance.error };
}

/** A refused staff enrolment or desk enrol-and-check-in, as the session page shows it. */
function futureOrDeskError(
  result:
    | { ok: false; error: string; date?: Date; paymentError?: string },
  locale: string,
): SessionActionState {
  if (result.error === "sessionFull" && result.date) {
    return { error: "sessionFull", errorDate: formatDate(result.date, locale) };
  }
  if (result.error === "payment" && result.paymentError) return { error: result.paymentError };
  if (result.error === "alreadyCheckedIn") return { error: "alreadyOnRoster" };
  return { error: result.error };
}

/** The desk's refusals of a session that is not today's open one (`validateReceptionSession`). */
const TODAY_REFUSAL_ERROR: Record<string, string> = {
  notFound: "notFound",
  inactive: "notFound",
  notToday: "sessionNotToday",
  cancelled: "sessionCancelled",
  rescheduled: "sessionRescheduled",
  closed: "sessionClosed",
  branchPaused: "branchPaused",
};

// ── Add a student to a FUTURE session (Y8, D-Y08) ───────────────────────────

/**
 * The session page's confirm panel on a session that is not today's: "This
 * session only" books the one session for the student — a staff-made
 * CONFIRMED booking (`staffBookSession`, `approvals.manage` — the gate that
 * confirms and cancels bookings), whatever the class's booking mode, F6's
 * seats, no money — and "Enrol in the class" is the enrolment alone
 * (`enrolStudent`, `class.manage`, audited `enrollment.create` source
 * `session`). The grade warning step comes first, as everywhere. A one-time
 * session has no class: nothing can be added to it before its day.
 */
export async function addToFutureSessionAction(
  _state: SessionActionState,
  formData: FormData,
): Promise<SessionActionState> {
  const scope = await sessionScope();
  if (isPickBranch(scope)) return scope;
  const { ctx, db } = scope;
  const centerId = ctx.center.id;

  const parsed = futureSessionAddSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return NOT_FOUND;
  const { locale, sessionId, studentProfileId, joinAs, gradeDecision, moveClassIds } = parsed.data;

  // The scoped, windowed reader (rule 9) — never a direct prisma.session read on a centre page.
  const session = await db.sessions.findDetailById(sessionId);
  if (!session) return NOT_FOUND;
  // Y16 (D-Y16): a revision (a one-time one too) takes a staff booking, never an enrolment.
  const revision = isOptionalSession(session);
  if (!session.classGroupId && !revision) return { error: "oneOffNotToday" };
  if (joinAs === "enrol" && revision) return { error: "revisionNoEnrol" };
  const enrol = joinAs === "enrol";
  if (!ctxCan(ctx, enrol ? "class.manage" : "approvals.manage")) return FORBIDDEN;

  const student = await db.students.findById(studentProfileId);
  if (!student) return NOT_FOUND;
  if (!student.active) return { error: "studentInactive" };
  if (await isStudentBlockedFromSession(prisma, centerId, session, student.userId)) {
    return { error: "studentBlocked" };
  }
  // Y16: an enrolled student may be booked into a revision of their class.
  if (!revision && session.classGroupId && (await db.enrollments.findExisting(session.classGroupId, studentProfileId))) {
    return { error: "alreadyEnrolled" };
  }

  const step = await runGradeStep(ctx, {
    studentProfileId,
    target: session.classGroup ?? session,
    targetKind: revision ? "session" : "class",
    place: placeOfAdd(session, enrol),
    decision: gradeDecision,
    moveClassIds,
    locale,
  });
  if (!step.proceed) return { error: step.error, gradeWarning: step.gradeWarning };
  let changed: { gradeChanged?: GradeChanged } = step.changed ? { gradeChanged: step.changed } : {};
  if (step.changed) revalidatePath(`/${locale}${ROUTES.centerStudent(studentProfileId)}`);

  const enrolHere = (tx: Prisma.TransactionClient) =>
    enrolStudent(tx, {
      centerId,
      classGroupId: session.classGroupId!,
      studentProfileId,
      actorUserId: ctx.user.id,
      source: "session",
      sessionId,
    });
  const bookHere = (tx: Prisma.TransactionClient) =>
    staffBookSession(tx, { centerId, sessionId, studentProfileId, staffUserId: ctx.user.id });

  if (step.move) {
    // Z4 (D-Z04) — "Move them up", then the add (enrol or book), as one
    // transaction: a refused add moves nothing.
    const plan = step.move.plan;
    const mover = { centerId, studentProfileId, actorUserId: ctx.user.id, plan };
    let done: { left: number; accountGradeId: string | null };
    if (enrol) {
      const moved = await moveThenAdd(prisma, mover, enrolHere);
      if (!moved.ok) return moved.refused === "move" ? { error: moved.error } : futureOrDeskError(moved.result, locale);
      done = moved.move;
    } else {
      const moved = await moveThenAdd(prisma, mover, bookHere);
      if (!moved.ok) return moved.refused === "move" ? { error: moved.error } : { error: moved.result.error };
      done = moved.move;
    }
    changed = { gradeChanged: movedNote(step.move, done) };
    for (const leftId of plan.classGroupIds) revalidatePath(`/${locale}${ROUTES.centerClass(leftId)}`);
    revalidatePath(`/${locale}${ROUTES.centerStudent(studentProfileId)}`);
    if (enrol) revalidatePath(`/${locale}${ROUTES.centerClass(session.classGroupId!)}`);
  } else if (enrol) {
    const result = await runInTransaction(prisma, enrolHere);
    if (!result.ok) return { ...futureOrDeskError(result, locale), ...changed };
    revalidatePath(`/${locale}${ROUTES.centerClass(session.classGroupId!)}`);
    revalidatePath(`/${locale}${ROUTES.centerStudent(studentProfileId)}`);
  } else {
    const result = await runInTransaction(prisma, bookHere);
    if (!result.ok) return { error: result.error, ...changed };
  }

  revalidateSessionDetail(locale, sessionId);
  revalidateSessionList(locale);
  const askNumber = enrol && session.classGroupId ? await askNumberAfter(ctx, { studentProfileId, classGroupId: session.classGroupId, locale }) : {};
  return { status: "created", added: enrol ? "enrolled" : "booked", ...changed, ...askNumber };
}

// ── Payment (money-critical) ────────────────────────────────────────────────

export async function recordPaymentAction(
  _state: SessionActionState,
  formData: FormData,
): Promise<SessionActionState> {
  const scope = await sessionScope();
  if (isPickBranch(scope)) return scope;
  const { ctx } = scope;
  if (!ctxCan(ctx, "payment.record")) return FORBIDDEN;
  if (moneyReadOnly(ctx)) return SUPPORT_READ_ONLY_MONEY;

  const fields = Object.fromEntries(formData);
  const parsed = recordPaymentSchema.safeParse(fields);
  if (!parsed.success) return NOT_FOUND;
  const { locale, sessionAttendeeId, paymentMethodId } = parsed.data;

  // Y11 (D-Y11) — the discount the form chose: the session's own (default),
  // removed, or this student's. Anything but the session's default needs
  // `payment.discount`; the amounts are computed inside `recordPayment`.
  const discountFields = paymentDiscountFieldsSchema.safeParse(fields);
  if (!discountFields.success) return { error: "invalidDiscount" };
  const discount = paymentDiscountChoiceFrom(discountFields.data);
  if (!discount.ok) return { error: discount.error === "required" ? "discountReasonRequired" : discount.error };
  if (discountNeedsPermission(discount.choice) && !ctxCan(ctx, "payment.discount")) return FORBIDDEN;

  // Y14 (D-Y14) — the "Bought <title>" rows ticked under the method: they
  // need `workbook.sell` too, and are sold on the payment's own transaction.
  const workbookChoice = workbookPurchasesFrom(formData);
  if (!workbookChoice.ok) return { error: sessionSaleErrorKey(workbookChoice.error) };
  const { purchases, mutationId } = workbookChoice;
  if (purchases.length > 0 && !ctxCan(ctx, "workbook.sell")) return FORBIDDEN;

  // The method is resolved inside the transaction, scoped to this centre and
  // to active methods only — a forged or stale id is refused there. The audit
  // row commits with the payment or not at all (SEC-60). A workbook refusal
  // other than stock throws and rolls the payment back with it.
  let done;
  try {
    done = await prisma.$transaction(async (tx) => {
      const recorded = await recordPayment(tx, ctx.center.id, sessionAttendeeId, paymentMethodId, ctx.user.id, {
        discount: discount.choice,
      });
      if (recorded.ok) await writePaymentRecordAudit(tx, ctx.center.id, ctx.user.id, recorded.payment);
      // ADD8: a fast name is nobody's record, so no workbook is sold to it here.
      const buyerId = recorded.ok ? recorded.payment.studentProfileId : null;
      if (recorded.ok && purchases.length > 0 && !buyerId) throw new SessionWorkbookRefusal("notOffered");
      const sold =
        recorded.ok && buyerId && purchases.length > 0
          ? await sellSessionWorkbooksOrThrow(tx, {
              centerId: ctx.center.id,
              sessionId: recorded.payment.sessionId,
              purchases,
              paymentMethodId,
              buyer: { kind: "student", studentProfileId: buyerId },
              sessionAttendeeId,
              actorUserId: ctx.user.id,
              mutationId,
            })
          : null;
      return { recorded, sold };
    }, WRITE_TRANSACTION_OPTIONS);
  } catch (error) {
    if (error instanceof SessionWorkbookRefusal) return { error: sessionSaleErrorKey(error.error) };
    throw error;
  }
  const result = done.recorded;
  if (!result.ok) {
    if (result.error !== "alreadyPaid" || purchases.length === 0) return { error: result.error };
    // This very form paid and sold, and its answer was lost: this is that answer (docs/10 §5.7).
    const earlier = await earlierSalesOfAttendee(prisma, {
      centerId: ctx.center.id,
      mutationId,
      sessionAttendeeId,
      paymentMethodId,
      purchases,
    });
    if (earlier === "formAlreadyUsed") return { error: sessionSaleErrorKey(earlier) };
    if (!earlier) return { error: result.error };
    if (earlier.sales[0]?.sessionId) revalidateSessionDetail(locale, earlier.sales[0].sessionId);
    revalidateSessionList(locale);
    revalidateReceptionDesk(locale);
    revalidatePath(`/${locale}${ROUTES.centerWorkbooks}`, "layout");
    return { status: "saved", ...(await describeSessionSales(prisma, ctx.center.id, earlier)) };
  }

  revalidateSessionDetail(locale, result.payment.sessionId);
  revalidateSessionList(locale);
  revalidateReceptionDesk(locale);
  if (done.sold && done.sold.sales.length > 0) revalidatePath(`/${locale}${ROUTES.centerWorkbooks}`, "layout");
  return { status: "saved", ...(await describeSessionSales(prisma, ctx.center.id, done.sold)) };
}

// ── Discounts (Y11, D-Y11) ──────────────────────────────────────────────────

/**
 * The discount dialog's live preview: price, discount, collected, the parts
 * each side bears and — for `center.profit.view` only, like the receipt —
 * the two shares. Computed on the server by the same `discountedSplit` the
 * payment uses (CLAUDE.md rule 3: no cut math in the browser). Read-only.
 * Open to whoever may enter a discount here (`payment.discount` or
 * `session.discount`).
 */
export async function previewDiscountAction(args: DiscountPreviewArgs): Promise<DiscountPreviewState> {
  const scope = await sessionScope();
  if (isPickBranch(scope)) return { ok: false, error: "forbidden" };
  const { ctx, db } = scope;
  if (!ctxCan(ctx, "payment.discount") && !ctxCan(ctx, "session.discount")) return { ok: false, error: "forbidden" };
  const parsed = discountPreviewSchema.safeParse(args);
  if (!parsed.success) return { ok: false, error: "invalidDiscount" };
  const input = discountInputFrom(parsed.data);
  if (!input.ok) return { ok: false, error: input.error, field: input.field };
  // Scoped first (centerId + the visibility window), then the shared reader.
  const visible = await db.sessions.findById(parsed.data.sessionId);
  if (!visible) return { ok: false, error: "notFound" };
  const preview = await previewSessionDiscount(prisma, ctx.center.id, visible.id, input.input);
  if (!preview.ok) return { ok: false, error: preview.error };
  const showProfit = ctxCan(ctx, "center.profit.view");
  // Z5 (D-Z05 item 1) — the parts in money and in percent of the discount.
  const percents = discountPartPercents(preview.split);
  return {
    ok: true,
    price: preview.price,
    discount: preview.split.discount,
    collected: preview.split.amount,
    centerPart: preview.split.centerPart,
    teacherPart: preview.split.teacherPart,
    centerPartPercent: percents.center,
    teacherPartPercent: percents.teacher,
    centerShare: showProfit ? preview.split.centerShare : null,
    teacherShare: showProfit ? preview.split.teacherShare : null,
  };
}

/**
 * "Discount for this session" (D-Y11 item 6) — `session.discount`. Sets or
 * clears the session-wide discount every later payment here is pre-filled
 * with; payments already recorded are never touched (CLAUDE.md rule 2).
 * Audited `session.discount.set` / `session.discount.clear` on the change's
 * own transaction (lib/db/discounts.ts).
 */
export async function setSessionDiscountAction(
  _state: SessionActionState,
  formData: FormData,
): Promise<SessionActionState> {
  const scope = await sessionScope();
  if (isPickBranch(scope)) return scope;
  const { ctx, db } = scope;
  if (!ctxCan(ctx, "session.discount")) return FORBIDDEN;
  if (moneyReadOnly(ctx)) return SUPPORT_READ_ONLY_MONEY;

  const parsed = sessionDiscountSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: fieldErrorsFrom(parsed.error) };
  const { locale, sessionId, intent } = parsed.data;
  const visible = await db.sessions.findById(sessionId);
  if (!visible) return NOT_FOUND;

  let change: { input: DiscountInputValue; reason: string } | null = null;
  if (intent === "set") {
    const input = discountInputFrom(parsed.data);
    if (!input.ok) return { fieldErrors: { [input.field]: input.error } };
    const reason = parsed.data.discountReason ?? "";
    if (reason.length === 0) return { fieldErrors: { discountReason: "required" } };
    change = { input: input.input, reason };
  }

  const result = await setSessionDiscount(prisma, ctx.center.id, visible.id, change, ctx.user.id);
  if (!result.ok) {
    if (result.error === "reasonRequired") return { fieldErrors: { discountReason: "required" } };
    if (result.error === "invalidSplit") return { fieldErrors: { discountBranchPart: result.error } };
    if (result.error === "invalidDiscount" || result.error === "discountExceedsPrice") {
      return { fieldErrors: { discountValue: result.error } };
    }
    return { error: result.error };
  }

  revalidateSessionDetail(locale, sessionId);
  revalidateSessionList(locale);
  revalidateReceptionDesk(locale);
  return { status: intent === "set" ? "discountSet" : "discountCleared" };
}

type DiscountInputValue = Extract<ReturnType<typeof discountInputFrom>, { ok: true }>["input"];

export async function voidPaymentAction(
  _state: SessionActionState,
  formData: FormData,
): Promise<SessionActionState> {
  const scope = await sessionScope();
  if (isPickBranch(scope)) return scope;
  const { ctx } = scope;
  if (!ctxCan(ctx, "payment.void")) return FORBIDDEN;
  if (moneyReadOnly(ctx)) return SUPPORT_READ_ONLY_MONEY;

  const parsed = voidPaymentSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: fieldErrorsFrom(parsed.error) };
  const { locale, paymentId, reason } = parsed.data;

  // The reason lives on the payment row; the audit row carries ids and the
  // amount only (D-20), and commits with the void (SEC-60).
  const result = await prisma.$transaction(async (tx) => {
    const voided = await voidPayment(tx, ctx.center.id, paymentId, reason, ctx.user.id);
    if (!voided.ok) return voided;
    await writeAuditLog(
      {
        centerId: ctx.center.id,
        actorUserId: ctx.user.id,
        action: "payment.void",
        entityType: "Payment",
        entityId: voided.payment.id,
        before: { amount: voided.payment.amount, voided: false },
        after: { voided: true, sessionId: voided.payment.sessionId },
      },
      tx,
    );
    // A void inside a pre-SEC-2b DRAFT/APPROVED settlement's counted total
    // live-adjusts it (lib/db/settlements.ts) — audited like a refund's.
    await auditSettlementAdjustments(tx, ctx, voided.adjustedSettlements, "payment.void", voided.payment.id);
    return voided;
  }, WRITE_TRANSACTION_OPTIONS);
  if (!result.ok) return { error: result.error };

  revalidateSessionDetail(locale, result.payment.sessionId);
  revalidateSessionList(locale);
  revalidateReceptionDesk(locale);
  return { status: "voided" };
}

/**
 * Money back to the student, no balance created anywhere (M14, spec §4.1
 * item 12, §5 "Void vs. refund"), with the method it went back by (BUG1). Never touches the original `Payment`
 * row's money fields — `lib/db/refunds.ts`'s `refundPayment` only flips
 * `Payment.refunded` and writes the reversal onto a new `Refund` row.
 */
export async function refundPaymentAction(
  _state: SessionActionState,
  formData: FormData,
): Promise<SessionActionState> {
  const scope = await sessionScope();
  if (isPickBranch(scope)) return scope;
  const { ctx } = scope;
  if (!ctxCan(ctx, "payment.refund")) return FORBIDDEN;
  if (moneyReadOnly(ctx)) return SUPPORT_READ_ONLY_MONEY;

  const parsed = refundPaymentSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: fieldErrorsFrom(parsed.error) };
  const { locale, paymentId, paymentMethodId, reason } = parsed.data;

  const result = await prisma.$transaction(async (tx) => {
    const refunded = await refundPayment(tx, ctx.center.id, paymentId, reason, ctx.user.id, { paymentMethodId });
    if (!refunded.ok) return refunded;
    await writeAuditLog(
      {
        centerId: ctx.center.id,
        actorUserId: ctx.user.id,
        action: "payment.refund",
        entityType: "Payment",
        entityId: refunded.payment.id,
        before: { refunded: false },
        after: {
          refunded: true,
          refundId: refunded.refund.id,
          sessionId: refunded.payment.sessionId,
          amount: refunded.refund.amount,
          centerShareReversed: refunded.refund.centerShareReversed,
          teacherShareReversed: refunded.refund.teacherShareReversed,
        },
      },
      tx,
    );
    // Any DRAFT/APPROVED settlement this payment was already claimed by just
    // had its total live-adjusted (lib/db/refunds.ts) — audited as its own
    // row, distinct from the refund itself (docs/00 §5 "Teacher settlements").
    await auditSettlementAdjustments(tx, ctx, refunded.adjustedSettlements, "payment.refund", refunded.payment.id);
    return refunded;
  }, WRITE_TRANSACTION_OPTIONS);
  if (!result.ok) return { error: result.error };

  revalidateSessionDetail(locale, result.payment.sessionId);
  revalidateSessionList(locale);
  revalidateReceptionDesk(locale);
  return { status: "refunded" };
}

// ── Session lifecycle: cancel / reschedule (spec §7 acceptance criterion 11) ─

/**
 * Cancel (M10) — refused while the session holds an active payment
 * (`hasPayments`, SEC-2b D-07): staff void or refund first, each with its
 * reason. A cancelled session closes at the end of its day.
 */
export async function cancelSessionAction(
  _state: SessionActionState,
  formData: FormData,
): Promise<SessionActionState> {
  const scope = await sessionScope();
  if (isPickBranch(scope)) return scope;
  const { ctx } = scope;
  if (!ctxCan(ctx, "session.cancel")) return FORBIDDEN;

  const parsed = cancelSessionSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return NOT_FOUND;
  const { locale, sessionId } = parsed.data;

  const result = await cancelSession(prisma, ctx.center.id, sessionId);
  if (!result.ok) return { error: result.error };

  await writeAuditLog({
    centerId: ctx.center.id,
    actorUserId: ctx.user.id,
    action: "session.cancel",
    entityType: "Session",
    entityId: sessionId,
    before: { status: "SCHEDULED" },
    after: { status: "CANCELLED" },
  });

  revalidateSessionDetail(locale, sessionId);
  revalidateSessionList(locale);
  revalidateReceptionDesk(locale);
  return { status: "cancelled" };
}

/**
 * "End session" (R2) — `session.close`, audited as `session.close`. Closing
 * is irreversible: attendance and money lock for good and every enrolled
 * student with no roster row is marked ABSENT by the system. Refused on a
 * cancelled/rescheduled session, an already-closed one, and one that has
 * not started. Exposed for reuse — the reception desk's own "End session"
 * button is R7's, and calls this same action.
 */
export async function endSessionAction(
  _state: SessionActionState,
  formData: FormData,
): Promise<SessionActionState> {
  const scope = await sessionScope();
  if (isPickBranch(scope)) return scope;
  const { ctx } = scope;
  if (!ctxCan(ctx, "session.close")) return FORBIDDEN;

  const parsed = endSessionSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return NOT_FOUND;
  const { locale, sessionId } = parsed.data;

  const result = await closeSession(prisma, ctx.center.id, sessionId, { closedBy: ctx.user.id });
  if (!result.ok) {
    revalidateSessionDetail(locale, sessionId);
    return { error: result.error };
  }

  await writeAuditLog({
    centerId: ctx.center.id,
    actorUserId: ctx.user.id,
    action: "session.close",
    entityType: "Session",
    entityId: sessionId,
    before: { closedAt: null },
    after: {
      status: result.session.status,
      closeMode: result.session.closeMode,
      closedAt: result.session.closedAt,
      absentCreated: result.absentCreated,
    },
  });

  revalidateSessionDetail(locale, sessionId);
  revalidateSessionList(locale);
  revalidateReceptionDesk(locale);
  return { status: "closed" };
}

/** How many conflicts a form is shown — enough to act on, never a wall. */
const MAX_SHOWN_CONFLICTS = 30;

/** Conflicts → the print-ready list a form shows (R3, `SlotConflictNotice`). */
async function shownConflicts(ctx: TenantContext, conflicts: DatedConflict[]) {
  return conflicts.length > 0
    ? describeConflicts(prisma, ctx.center.id, conflicts.slice(0, MAX_SHOWN_CONFLICTS), await getLocale())
    : undefined;
}

const ROOM_SET_ERRORS = new Set([
  "noPrimary",
  "roomNotFound",
  "roomInactive",
  "notLinked",
  "extraIsPrimary",
  "duplicateExtra",
]);

/** A room-set refusal (R3) → the field it belongs to. */
function roomSetFieldErrors(error: string): SessionActionState {
  if (error === "noPrimary") return { fieldErrors: { roomId: "roomRequired" } };
  if (error === "roomNotFound" || error === "roomInactive") {
    return { fieldErrors: { roomId: error } };
  }
  return { fieldErrors: { extraRoomIds: error } };
}

/**
 * Reschedule (M15) — R3: the replacement takes the original's room set
 * unless the form picks another valid one, and the whole window is
 * re-checked. A conflict is refused with the list (until
 * `confirmConflicts`), and a confirmed one is audited by the data layer.
 */
export async function rescheduleSessionAction(
  _state: SessionActionState,
  formData: FormData,
): Promise<SessionActionState> {
  const scope = await sessionScope();
  if (isPickBranch(scope)) return scope;
  const { ctx, db } = scope;
  if (!ctxCan(ctx, "session.manage")) return FORBIDDEN;

  const parsed = rescheduleSessionSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: fieldErrorsFrom(parsed.error) };
  const { locale, sessionId, date, startTime, endTime, roomId, extraRoomIds, confirmConflicts } =
    parsed.data;

  const before = await db.sessions.findForEdit(sessionId);

  const policy = CONFLICT_POLICY; // Z3 (D-Z03 item 4): every branch warns
  const result = await rescheduleSession(
    prisma,
    ctx.center.id,
    sessionId,
    { date, startTime, endTime, roomId, extraRoomIds },
    policy,
    locale,
    { confirmConflicts, actorUserId: ctx.user.id },
  );
  if (!result.ok) {
    if ("conflicts" in result) {
      return {
        error: result.error,
        conflicts: await shownConflicts(ctx, result.conflicts),
        conflictPolicy: policy,
      };
    }
    if (ROOM_SET_ERRORS.has(result.error)) return roomSetFieldErrors(result.error);
    // AA6 (T17): D-07 stands — and the dialog names who has to be voided or refunded first.
    if (result.error === "hasPayments") {
      return {
        error: result.error,
        paidStudents: await paidStudents(prisma, ctx.center.id, sessionId, await getLocale()),
      };
    }
    return { error: result.error };
  }

  // Reschedule creates a *new* Session (M15) — the original row is left in
  // place, linked via `rescheduledToId`, not mutated into the new date/time.
  await writeAuditLog({
    centerId: ctx.center.id,
    actorUserId: ctx.user.id,
    action: "session.reschedule",
    entityType: "Session",
    entityId: sessionId,
    before: before
      ? { date: before.date, startTime: before.startTime, endTime: before.endTime, roomId: before.roomId }
      : null,
    after: {
      date: result.session.date,
      startTime,
      endTime,
      roomId: result.session.roomId,
      newSessionId: result.session.id,
    },
  });

  revalidateSessionDetail(locale, sessionId);
  revalidateSessionDetail(locale, result.session.id);
  revalidateSessionList(locale);
  revalidateReceptionDesk(locale);
  return {
    status: "rescheduled",
    conflicts: await shownConflicts(ctx, result.conflicts),
    conflictPolicy: policy,
    newSessionId: result.session.id,
  };
}

/**
 * Changes the room set of this one session (R3) — never its class, so the
 * class's enrolment cap is untouched. Same permission as reschedule
 * (`session.manage`), same combination rule, same conflict contract.
 */
export async function updateSessionRoomsAction(
  _state: SessionActionState,
  formData: FormData,
): Promise<SessionActionState> {
  const scope = await sessionScope();
  if (isPickBranch(scope)) return scope;
  const { ctx, db } = scope;
  if (!ctxCan(ctx, "session.manage")) return FORBIDDEN;

  const parsed = sessionRoomsSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: fieldErrorsFrom(parsed.error) };
  const { locale, sessionId, roomId, extraRoomIds, confirmConflicts } = parsed.data;

  const before = await db.sessions.findForEdit(sessionId);
  if (!before) return NOT_FOUND;

  const policy = CONFLICT_POLICY; // Z3 (D-Z03 item 4): every branch warns
  const result = await updateSessionRooms(
    prisma,
    ctx.center.id,
    sessionId,
    { roomId, extraRoomIds },
    policy,
    locale,
    { confirmConflicts, actorUserId: ctx.user.id },
  );
  if (!result.ok) {
    if ("conflicts" in result) {
      return {
        error: result.error,
        conflicts: await shownConflicts(ctx, result.conflicts),
        conflictPolicy: policy,
      };
    }
    if (ROOM_SET_ERRORS.has(result.error)) return roomSetFieldErrors(result.error);
    return { error: result.error };
  }

  await writeAuditLog({
    centerId: ctx.center.id,
    actorUserId: ctx.user.id,
    action: "session.rooms.update",
    entityType: "Session",
    entityId: sessionId,
    before: {
      roomId: before.roomId,
      extraRoomIds: before.extraRooms.map((extra) => extra.roomId),
    },
    after: { roomId, extraRoomIds: roomId ? extraRoomIds : [] },
  });

  revalidateSessionDetail(locale, sessionId);
  revalidateSessionList(locale);
  revalidateReceptionDesk(locale);
  return {
    status: "roomsUpdated",
    conflicts: await shownConflicts(ctx, result.conflicts),
    conflictPolicy: policy,
  };
}

/**
 * BUG2 (note 3, D-BUG2-5) — how students book one revision, changed on its page.
 * `session.manage`, like its other edits; the requests waiting under the old way
 * are answered with it, which is the Approvals right (`lib/db/joining-options.ts`).
 */
export async function changeRevisionBookingAction(
  _state: SessionActionState,
  formData: FormData,
): Promise<SessionActionState> {
  const scope = await sessionScope();
  if (isPickBranch(scope)) return scope;
  const { ctx, db } = scope;
  if (!ctxCan(ctx, "session.manage")) return FORBIDDEN;

  const parsed = revisionBookingSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: fieldErrorsFrom(parsed.error) };
  const { locale, sessionId, bookingMode, confirmJoining } = parsed.data;

  // Scoped first (centerId + the visibility window); the writer reads it again under its lock.
  if (!(await db.sessions.findForEdit(sessionId))) return NOT_FOUND;
  const result = await changeRevisionBooking(prisma, ctx.center.id, sessionId, bookingMode, {
    actorUserId: ctx.user.id,
    joining: { canResolve: ctxCan(ctx, "approvals.manage"), confirmed: confirmJoining },
  });
  if (!result.ok) return "joining" in result ? { error: result.error, joining: result.joining } : { error: result.error };

  revalidateSessionDetail(locale, sessionId);
  revalidateSessionList(locale);
  if (result.joining) {
    revalidatePath(`/${locale}${ROUTES.centerApprovals}`);
    revalidatePath(`/${locale}${ROUTES.teacherApprovals}`);
  }
  return { status: "bookingChanged", joined: result.joining ?? undefined };
}

/** Which field of the Change hours dialog a refusal belongs to. */
const HOURS_FIELD_ERRORS: Record<string, string> = {
  startHasPassed: "startTime",
  invalidTime: "startTime",
  invalidTimeRange: "endTime",
  sessionTooLong: "endTime",
  duplicateSlot: "startTime",
  duplicateSlotCancelled: "startTime",
  reasonRequired: "reason",
  invalidPercent: "shareValue",
  invalidAmount: "shareValue",
  fixedAbovePrice: "shareValue",
};

/**
 * Change hours / Overtime (AA6, T17, T21, D-AA6) — the same session at new
 * hours, and its own branch cut. `session.hours.change` (AA14, D-AA14-21), which
 * the reception desk holds by default. Voiding its payments, and a new cut once
 * there are any, also need `payment.void` (the data layer refuses without it).
 * Both are money, so support mode refuses them before anything is read.
 * Every write and every audit row is `changeSessionHours`'s own transaction.
 */
export async function changeSessionHoursAction(
  _state: SessionActionState,
  formData: FormData,
): Promise<SessionActionState> {
  const scope = await sessionScope();
  if (isPickBranch(scope)) return scope;
  const { ctx, db } = scope;
  if (!ctxCan(ctx, "session.hours.change")) return FORBIDDEN;

  const parsed = sessionHoursSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: fieldErrorsFrom(parsed.error) };
  const { locale, sessionId, date, startTime, endTime, cut, paymentsChoice, reason, confirmConflicts } = parsed.data;
  if ((cut || paymentsChoice === "void") && moneyReadOnly(ctx)) return SUPPORT_READ_ONLY_MONEY;

  // Scoped first (centerId + the visibility window); the writer reads it again under its lock.
  const visible = await db.sessions.findForEdit(sessionId);
  if (!visible) return NOT_FOUND;
  if (date !== undefined && date !== dateKey(visible.date)) return { error: "isReschedule" };

  const result = await changeSessionHours(
    prisma,
    { centerId: ctx.center.id, actorUserId: ctx.user.id, mayVoidPayments: ctxCan(ctx, "payment.void") },
    sessionId,
    { startTime, endTime, cut, paymentsChoice, reason },
    { confirmConflicts, locale },
  );
  if (!result.ok) {
    if ("conflicts" in result) {
      return {
        error: result.error,
        conflicts: await shownConflicts(ctx, result.conflicts),
        conflictPolicy: CONFLICT_POLICY,
      };
    }
    if ("students" in result) {
      return { error: "cutDiscountExceedsShare", errorNames: await joinedNames(result.students) };
    }
    const field = HOURS_FIELD_ERRORS[result.error];
    return field ? { fieldErrors: { [field]: result.error } } : { error: result.error };
  }

  revalidateSessionDetail(locale, sessionId);
  revalidateSessionList(locale);
  revalidateReceptionDesk(locale);
  return { status: "hoursChanged" };
}

/** "Mona, Omar and Sara" in the page's language. */
async function joinedNames(students: PersonNameValues[]): Promise<string> {
  const locale = await getLocale();
  return new Intl.ListFormat(locale, { type: "conjunction" }).format(
    students.map((student) => displayName(student, locale)),
  );
}

// ── New session: an extra session on a class, or a one-time one (R5) ──────

/** Which form field a manual-session refusal belongs to. */
const NEW_SESSION_FIELD_ERRORS: Record<string, string> = {
  pastDate: "date",
  backdateTooFar: "date",
  invalidTimeRange: "endTime",
  classNotFound: "classGroupId",
  teacherNotFound: "teacherId",
  teacherRequired: "teacherId",
  educationSystemNotFound: "educationSystemId",
  subjectNotFound: "subjectId",
  gradeNotFound: "gradeId",
  subjectNotInGrade: "subjectId",
  invalidTitle: "title",
  titleRequired: "title",
  invalidPrice: "price",
  priceRequired: "price",
  invalidCut: "shareValue",
  cutRequired: "shareValue",
  // Y16 — a revision's own seat limit.
  invalidSeatLimit: "seatLimit",
  // ADD8 — Quick session asks for a length, not an end.
  quickPastMidnight: "lengthMinutes",
};

/** BUG7: a revision's or an exam's cut on a class has its own field, there whichever of the two set it. */
const CLASS_CUT_ERRORS = new Set(["fixedAbovePrice", "invalidCut"]);

/**
 * "New session" on the Sessions tab (R5) — `session.manage`, the same matrix
 * action that gates reschedule and a session's rooms; no new role check.
 * Two modes (the dialog's segmented control posts `mode`): **for a class**
 * (`lib/db/class-sessions.ts`'s `createManualSession` — price and cut stay
 * the class's, unless a revision or an exam types its own) or **one-time** (`createOneOffSession` — its own title,
 * price and cut). Both refuse a past date by the centre's clock unless the
 * form showed its red warning (`backdate`, AA5 — up to 7 days back), take the
 * R3 confirmation contract (the refusal carries the conflict list), and
 * write their own `session.create` audit row in the same transaction.
 */
export async function createSessionAction(
  _state: SessionActionState,
  formData: FormData,
): Promise<SessionActionState> {
  const scope = await sessionScope();
  if (isPickBranch(scope)) return scope;
  const { ctx } = scope;
  if (!ctxCan(ctx, "session.manage")) return FORBIDDEN;

  const raw = Object.fromEntries(formData);
  const centerId = ctx.center.id;
  const policy = CONFLICT_POLICY; // Z3 (D-Z03 item 4): every branch warns
  let locale: string;
  let result: CreateManualSessionResult;

  if (raw.mode === "oneOff") {
    const parsed = newOneOffSessionSchema.safeParse(raw);
    if (!parsed.success) return { fieldErrors: fieldErrorsFrom(parsed.error) };
    const value = parsed.data;
    locale = value.locale;
    result = await createOneOffSession(
      prisma,
      centerId,
      {
        title: value.title,
        subjectId: value.subjectId,
        gradeId: value.gradeId,
        educationSystemId: value.educationSystemId,
        teacherId: value.teacherId,
        roomId: value.roomId,
        extraRoomIds: value.extraRoomIds,
        date: value.date,
        startTime: value.startTime,
        endTime: value.endTime,
        price: value.price,
        centerShareType: value.centerShareType,
        centerShareValue: value.centerShareValue,
        revision: value.revision,
      },
      { confirmConflicts: value.confirmConflicts, backdate: value.backdate, actorUserId: ctx.user.id, locale },
    );
  } else {
    const parsed = newClassSessionSchema.safeParse(raw);
    if (!parsed.success) return { fieldErrors: fieldErrorsFrom(parsed.error) };
    const value = parsed.data;
    locale = value.locale;
    result = await createManualSession(
      prisma,
      centerId,
      {
        classGroupId: value.classGroupId,
        teacherId: value.teacherId,
        roomId: value.roomId,
        extraRoomIds: value.extraRoomIds,
        date: value.date,
        startTime: value.startTime,
        endTime: value.endTime,
        revision: value.revision,
      },
      { confirmConflicts: value.confirmConflicts, backdate: value.backdate, actorUserId: ctx.user.id, locale },
    );
  }

  if (!result.ok) {
    if ("conflicts" in result) {
      return {
        error: result.error,
        conflicts: await shownConflicts(ctx, result.conflicts),
        conflictPolicy: policy,
      };
    }
    if (ROOM_SET_ERRORS.has(result.error)) return roomSetFieldErrors(result.error);
    const field =
      raw.mode !== "oneOff" && CLASS_CUT_ERRORS.has(result.error) ? "revisionShareValue" : NEW_SESSION_FIELD_ERRORS[result.error];
    if (field) return { fieldErrors: { [field]: result.error } };
    return { error: result.error };
  }

  revalidateSessionList(locale);
  revalidateReceptionDesk(locale);
  revalidatePath(`/${locale}${ROUTES.centerDashboard}`);
  return {
    status: "created",
    newSessionId: result.sessionId,
    conflicts: await shownConflicts(ctx, result.conflicts),
    conflictPolicy: policy,
  };
}

/**
 * **Quick session** (ADD8, D-ADD8-8), from the desk: `session.manage`, like New
 * session, and `teacher.manage` as well when its teacher is new. The day is the
 * branch's today; the warnings are New session's own.
 */
export async function createQuickSessionAction(
  _state: SessionActionState,
  formData: FormData,
): Promise<SessionActionState> {
  const scope = await sessionScope();
  if (isPickBranch(scope)) return scope;
  const { ctx } = scope;
  if (!ctxCan(ctx, "session.manage")) return FORBIDDEN;

  const parsed = quickSessionSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: fieldErrorsFrom(parsed.error) };
  const { locale, session, confirmConflicts } = parsed.data;
  if ("name" in session.teacher && !ctxCan(ctx, "teacher.manage")) return FORBIDDEN;

  const result = await createQuickSession(prisma, ctx.center.id, session, {
    confirmConflicts,
    actorUserId: ctx.user.id,
    timeZone: centreTimeZone(ctx.settings),
    locale,
  });
  if (!result.ok) {
    if ("conflicts" in result) {
      return { error: result.error, conflicts: await shownConflicts(ctx, result.conflicts), conflictPolicy: CONFLICT_POLICY };
    }
    if (ROOM_SET_ERRORS.has(result.error)) return roomSetFieldErrors(result.error);
    const field = NEW_SESSION_FIELD_ERRORS[result.error];
    return field ? { fieldErrors: { [field]: result.error } } : { error: result.error };
  }

  revalidateSessionList(locale);
  revalidateReceptionDesk(locale);
  revalidatePath(`/${locale}${ROUTES.centerDashboard}`);
  if ("name" in session.teacher) revalidatePath(`/${locale}${ROUTES.centerTeachers}`);
  return { status: "created", newSessionId: result.sessionId };
}

/**
 * Deletes a manual or one-time session (R5) — only one that has not started
 * and has nothing on it (`deleteManualSession` re-checks both under a row
 * lock and refuses by direct call otherwise; a closed session never
 * qualifies). Audited by the data layer as `session.delete`. The control
 * lives on the session's own page, so success leaves for the list (the M18
 * delete-redirect rule) rather than re-rendering a page that no longer exists.
 */
export async function deleteSessionAction(
  _state: SessionActionState,
  formData: FormData,
): Promise<SessionActionState> {
  const scope = await sessionScope();
  if (isPickBranch(scope)) return scope;
  const { ctx } = scope;
  if (!ctxCan(ctx, "session.manage")) return FORBIDDEN;

  const parsed = deleteSessionSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return NOT_FOUND;
  const { locale, sessionId } = parsed.data;

  const result = await deleteManualSession(prisma, ctx.center.id, sessionId, {
    actorUserId: ctx.user.id,
  });
  if (!result.ok) {
    revalidateSessionDetail(locale, sessionId);
    return { error: result.error };
  }

  revalidateSessionList(locale);
  revalidateReceptionDesk(locale);
  redirect({ href: ROUTES.centerSessions, locale });
  return { status: "deleted" };
}
