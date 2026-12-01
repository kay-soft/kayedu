import type { Enrollment, Payment, Prisma, PrismaClient, SessionAttendee } from "@prisma/client";

// Relative imports on purpose — `check:enrollment` and `check:reception`
// exercise this module directly, outside the Next.js runtime.
import { catalogLabel } from "../catalog.ts";
import { gradeMismatches, type GradeWarning } from "../grade-warning.ts";
import { localName } from "../identity.ts";
import { sessionDisplayName } from "../session-label.ts";
import { createAttendance, findAttendee, recheckInAttendee } from "./attendance.ts";
import { writeAuditRow } from "./audit-row.ts";
import { centerGradeById } from "./catalog.ts";
import { recordPayment, writePaymentRecordAudit, type PaymentDiscountChoice } from "./payments.ts";
import { claimClassSeat, isBlockedFromClass } from "./reservations.ts";
import { runInTransaction, SessionClosedError, type SessionClosedReason } from "./session-lifecycle.ts";
import { sellSessionWorkbooksOrThrow, SessionWorkbookRefusal, type SessionSalesOutcome } from "./session-workbooks.ts";
import type { WorkbookPurchase } from "../validation/workbooks.ts";
import { scopedWhere } from "./tenant-scope.ts";

/**
 * Y8 (D-Y08) — staff adding a student who is not enrolled. Three writers and
 * the grade check they share, each `centerId`-scoped (rule 1):
 *
 * - `enrolStudent` — the ONE staff enrolment (the class page's Enrol, the
 *   student page's "Enrol in a class", the session page and the desk's
 *   "Enrol in the class"): active class, both `StudentBlock` scopes, not
 *   already enrolled or blocked, the seat through `claimClassSeat` (Y6's limit,
 *   F6's future sessions; a REMOVED row reactivated with `leftByStudentAt`
 *   cleared), and an `enrollment.create` audit row naming where it came from
 *   (`source`), all on the caller's transaction.
 * - `enrolAndCheckIn` — the desk's "Enrol in the class" on today's session:
 *   `enrolStudent`, then the check-in as an **enrolled** attendee (not a
 *   drop-in) and the payment as `checkInAction` takes it, in **one
 *   transaction** — any refusal rolls all of it back.
 * - `changeStudentGradeHere` — "Change their grade here and continue": this
 *   branch's `StudentProfile.gradeId` only (never `User.gradeId`, the
 *   student's own), audited `student.promote` exactly as the student page
 *   writes it, and refused while the student holds ACTIVE enrolments in
 *   active classes of their current grade here.
 *
 * The grade check itself is `studentGradeCheck` over the pure
 * `gradeMismatches` (`lib/grade-warning.ts`).
 */

type Db = PrismaClient | Prisma.TransactionClient;

// ── The grade check ─────────────────────────────────────────────────────────

export type StudentGradeLayers = {
  branchGradeId: string | null;
  accountGradeId: string | null;
  firstName: string;
};

/**
 * The student's two grades when either differs from `targetGradeId`; null
 * when they match, when the target has no grade, or when the student is not
 * this centre's.
 */
export async function studentGradeCheck(
  db: Db,
  centerId: string,
  studentProfileId: string,
  targetGradeId: string | null,
): Promise<StudentGradeLayers | null> {
  if (!targetGradeId) return null;
  const profile = await db.studentProfile.findFirst({
    where: scopedWhere(centerId, { id: studentProfileId }),
    select: {
      gradeId: true,
      firstName: true,
      lastName: true,
      user: { select: { gradeId: true, firstName: true, lastName: true } },
    },
  });
  if (!profile) return null;
  if (!gradeMismatches(targetGradeId, profile.gradeId, profile.user.gradeId)) return null;
  return {
    branchGradeId: profile.gradeId,
    accountGradeId: profile.user.gradeId,
    firstName: localName(profile, profile.user).firstName,
  };
}

/** A grade's name for this branch's viewer: its own rename when it picks the grade, else the catalog's. */
export async function gradeLabel(db: Db, centerId: string, locale: string, gradeId: string): Promise<string> {
  const picked = await centerGradeById(db, centerId, gradeId);
  if (picked) return catalogLabel(locale, picked, picked);
  const grade = await db.catalogGrade.findUnique({ where: { id: gradeId }, select: { nameAr: true, nameEn: true } });
  return grade ? catalogLabel(locale, grade) : "—";
}

/** The class names ("Math · Grade 4") of the given classes of this centre, in the order given. */
export async function classLabels(db: Db, centerId: string, locale: string, classGroupIds: string[]): Promise<string[]> {
  if (classGroupIds.length === 0) return [];
  const catalog = {
    select: {
      nameAr: true,
      nameEn: true,
      selections: { where: { centerId }, select: { displayNameAr: true, displayNameEn: true }, take: 1 },
    },
  } as const;
  const rows = await db.classGroup.findMany({
    where: scopedWhere(centerId, { id: { in: classGroupIds } }),
    select: { id: true, subject: catalog, grade: catalog },
  });
  const byId = new Map(rows.map((row) => [row.id, sessionDisplayName(locale, { classGroup: row })]));
  return classGroupIds.flatMap((id) => (byId.has(id) ? [byId.get(id)!] : []));
}

/** The warning step's content for a mismatch `studentGradeCheck` found. */
export async function describeGradeWarning(
  db: Db,
  params: {
    centerId: string;
    locale: string;
    studentProfileId: string;
    targetGradeId: string;
    targetKind: GradeWarning["targetKind"];
    layers: StudentGradeLayers;
    canChange: boolean;
    blockingClassIds?: string[];
  },
): Promise<GradeWarning> {
  const { centerId, locale, layers } = params;
  const [branchGrade, accountGrade, targetGrade, blockingClasses] = await Promise.all([
    layers.branchGradeId ? gradeLabel(db, centerId, locale, layers.branchGradeId) : null,
    layers.accountGradeId ? gradeLabel(db, centerId, locale, layers.accountGradeId) : null,
    gradeLabel(db, centerId, locale, params.targetGradeId),
    params.blockingClassIds ? classLabels(db, centerId, locale, params.blockingClassIds) : undefined,
  ]);
  return {
    studentProfileId: params.studentProfileId,
    name: layers.firstName,
    branchGrade,
    accountGrade,
    targetGrade,
    targetKind: params.targetKind,
    canChange: params.canChange,
    ...(blockingClasses ? { blockingClasses } : {}),
  };
}

// ── "Change their grade here" ───────────────────────────────────────────────

export type GradeChangeResult =
  | { ok: true; changed: boolean; accountGradeId: string | null }
  | { ok: false; error: "notFound" | "gradeNotOffered" }
  /** ACTIVE enrolments in active classes of the current grade: remove those first. */
  | { ok: false; error: "gradeHasClasses"; classGroupIds: string[] };

/**
 * This branch's grade on file → `toGradeId`, before an add (Y8 decision 4).
 * Only a grade this branch offers (picked, switched on, not deactivated by the
 * platform). Refused while the student is actively enrolled in an active class
 * of their current grade here. Row-locked, so two desks cannot interleave.
 * Audited `student.promote` with the student page's own payload
 * (`{ gradeId }` before and after). Never touches `User.gradeId`.
 */
export async function changeStudentGradeHere(
  db: Db,
  params: { centerId: string; studentProfileId: string; toGradeId: string; actorUserId: string },
): Promise<GradeChangeResult> {
  const { centerId, studentProfileId, toGradeId, actorUserId } = params;
  return runInTransaction(db, async (tx) => {
    const locked = await tx.$queryRaw<{ id: string }[]>`
      SELECT "id" FROM "StudentProfile" WHERE "id" = ${studentProfileId} AND "centerId" = ${centerId} FOR UPDATE`;
    if (locked.length === 0) return { ok: false, error: "notFound" };
    const profile = await tx.studentProfile.findUniqueOrThrow({
      where: { id: studentProfileId },
      select: { gradeId: true, user: { select: { gradeId: true } } },
    });
    const accountGradeId = profile.user.gradeId;
    if (profile.gradeId === toGradeId) return { ok: true, changed: false, accountGradeId };

    const offered = await centerGradeById(tx, centerId, toGradeId);
    if (!offered || !offered.active || !offered.catalogActive) return { ok: false, error: "gradeNotOffered" };

    if (profile.gradeId) {
      const holding = await tx.enrollment.findMany({
        where: scopedWhere(centerId, {
          studentProfileId,
          status: "ACTIVE" as const,
          classGroup: { gradeId: profile.gradeId, active: true },
        }),
        select: { classGroupId: true },
        orderBy: { enrolledAt: "asc" },
      });
      if (holding.length > 0) {
        return { ok: false, error: "gradeHasClasses", classGroupIds: holding.map((row) => row.classGroupId) };
      }
    }

    await tx.studentProfile.update({ where: { id: studentProfileId }, data: { gradeId: toGradeId } });
    await writeAuditRow(tx, {
      centerId,
      actorUserId,
      action: "student.promote",
      entityType: "StudentProfile",
      entityId: studentProfileId,
      before: { gradeId: profile.gradeId },
      after: { gradeId: toGradeId },
    });
    return { ok: true, changed: true, accountGradeId };
  });
}

// ── Enrolment ───────────────────────────────────────────────────────────────

/** Where a staff enrolment was made — recorded on its audit row. */
export type EnrolSource = "class" | "student" | "session" | "desk";

export type EnrolError =
  | { error: "notFound" | "classInactive" | "studentBlocked" | "alreadyEnrolled" | "classFull" }
  | { error: "sessionFull"; date: Date };

export type EnrolResult = ({ ok: true; enrollment: Enrollment; reactivated: boolean }) | ({ ok: false } & EnrolError);

/**
 * The one staff enrolment (M4's rules, Y8's audit). Staff are not limited by
 * "accepts new students" (only the self-service paths are) — an active class
 * is enough. Runs on the caller's transaction.
 */
export async function enrolStudent(
  tx: Prisma.TransactionClient,
  params: {
    centerId: string;
    classGroupId: string;
    studentProfileId: string;
    actorUserId: string;
    source: EnrolSource;
    /** The session the add was made from (desk, session page) — for the audit row. */
    sessionId?: string;
  },
): Promise<EnrolResult> {
  const { centerId, classGroupId, studentProfileId, actorUserId, source } = params;
  const [classGroup, profile] = await Promise.all([
    tx.classGroup.findFirst({
      where: scopedWhere(centerId, { id: classGroupId }),
      select: { id: true, teacherId: true, active: true },
    }),
    tx.studentProfile.findFirst({
      where: scopedWhere(centerId, { id: studentProfileId }),
      select: { id: true, userId: true },
    }),
  ]);
  if (!classGroup || !profile) return { ok: false, error: "notFound" };
  // R4: a deactivated class takes no new students — reactivate it first.
  if (!classGroup.active) return { ok: false, error: "classInactive" };
  // Both StudentBlock scopes (M15) — no staff override.
  if (await isBlockedFromClass(tx, centerId, classGroup, profile.userId)) return { ok: false, error: "studentBlocked" };

  const existing = await tx.enrollment.findFirst({
    where: scopedWhere(centerId, { classGroupId, studentProfileId }),
    select: { status: true },
  });
  if (existing?.status === "ACTIVE") return { ok: false, error: "alreadyEnrolled" };
  if (existing?.status === "BLOCKED") return { ok: false, error: "studentBlocked" };

  const seat = await claimClassSeat(tx, centerId, classGroupId, studentProfileId);
  if (!seat.ok) return seat;

  await writeAuditRow(tx, {
    centerId,
    actorUserId,
    action: "enrollment.create",
    entityType: "Enrollment",
    entityId: seat.enrollment.id,
    before: existing ? { status: existing.status } : null,
    after: {
      status: "ACTIVE",
      classGroupId,
      studentProfileId,
      source,
      ...(params.sessionId ? { sessionId: params.sessionId } : {}),
    },
  });
  return { ok: true, enrollment: seat.enrollment, reactivated: existing !== null };
}

// ── Enrol and check in (the desk, today's session) ──────────────────────────

export type EnrolAndCheckInResult =
  | { ok: true; attendee: SessionAttendee; payment: Payment | null; workbooks: SessionSalesOutcome | null }
  | ({ ok: false } & EnrolError)
  | { ok: false; error: SessionClosedReason | "branchPaused" | "alreadyCheckedIn" | "noClass" }
  | { ok: false; error: "payment"; paymentError: string }
  // Y14 (D-Y14) — the workbook part was refused (not for stock): nothing was written.
  | { ok: false; error: "workbook"; workbookError: string };

// A plain field, not a constructor parameter property: the gates load this
// module through Node's type stripping, which refuses parameter properties.
class RollBack extends Error {
  readonly result: Exclude<EnrolAndCheckInResult, { ok: true }>;
  constructor(result: Exclude<EnrolAndCheckInResult, { ok: true }>) {
    super("staff-add: rolled back");
    this.result = result;
  }
}

/**
 * "Enrol in the class" at the desk or on today's session page (Y8 decision
 * 2): one transaction — the enrolment (`enrolStudent`, source `desk`), the
 * check-in as an enrolled attendee (`createAttendance`, or — for a "Not
 * arrived" row — that same row made enrolled and checked in again,
 * `recheckInAttendee`), then the payment exactly as `checkInAction` records
 * it (`recordPayment`, frozen snapshots, `payment.record` audited). A refusal
 * at any step rolls the whole thing back. The caller has validated the
 * session (today, open — `validateReceptionSession`) and the permissions.
 */
export async function enrolAndCheckIn(
  db: PrismaClient,
  params: {
    centerId: string;
    session: { id: string; classGroupId: string | null };
    studentProfileId: string;
    actorUserId: string;
    /** Null = check in without recording a payment (a role without `payment.record`, or none chosen). */
    paymentMethodId: string | null;
    /** Y11 (D-Y11) — the payment's discount choice; the session's own by default. */
    discount?: PaymentDiscountChoice;
    /** Y14 (D-Y14) — workbooks bought with the check-in, sold on this same transaction. */
    purchases?: readonly WorkbookPurchase[];
  },
): Promise<EnrolAndCheckInResult> {
  const { centerId, session, studentProfileId, actorUserId, paymentMethodId, discount, purchases = [] } = params;
  if (!session.classGroupId) return { ok: false, error: "noClass" };
  const classGroupId = session.classGroupId;
  try {
    return await db.$transaction(
      async (tx): Promise<EnrolAndCheckInResult> => {
        const enrolled = await enrolStudent(tx, {
          centerId,
          classGroupId,
          studentProfileId,
          actorUserId,
          source: "desk",
          sessionId: session.id,
        });
        if (!enrolled.ok) throw new RollBack(enrolled);

        let attendee: SessionAttendee;
        const existing = await findAttendee(tx, centerId, session.id, studentProfileId);
        if (existing && existing.attendanceStatus !== "ABSENT") {
          throw new RollBack({ ok: false, error: "alreadyCheckedIn" });
        }
        if (existing) {
          // T5's "Not arrived" row: the same row, now the enrolled student's.
          await tx.sessionAttendee.updateMany({
            where: scopedWhere(centerId, { id: existing.id, attendanceStatus: "ABSENT" as const }),
            data: { enrollmentId: enrolled.enrollment.id, isDropIn: false },
          });
          const rechecked = await recheckInAttendee(tx, { centerId, attendeeId: existing.id, recordedBy: actorUserId });
          if (!rechecked.ok) {
            throw new RollBack({ ok: false, error: rechecked.error === "notFound" ? "notFound" : rechecked.error });
          }
          attendee = rechecked.attendee;
        } else {
          try {
            attendee = await createAttendance(tx, {
              centerId,
              sessionId: session.id,
              studentProfileId,
              enrollmentId: enrolled.enrollment.id,
              isDropIn: false,
              recordedBy: actorUserId,
            });
          } catch (error) {
            if (error instanceof SessionClosedError) throw new RollBack({ ok: false, error: error.reason });
            throw error;
          }
        }

        let payment: Payment | null = null;
        const payable = attendee.attendanceStatus === "PRESENT" || attendee.attendanceStatus === "LATE";
        if (paymentMethodId && payable) {
          const recorded = await recordPayment(tx, centerId, attendee.id, paymentMethodId, actorUserId, { discount });
          if (!recorded.ok) {
            if (recorded.error !== "alreadyPaid") {
              throw new RollBack({ ok: false, error: "payment", paymentError: recorded.error });
            }
          } else {
            await writePaymentRecordAudit(tx, centerId, actorUserId, recorded.payment);
            payment = recorded.payment;
          }
        }
        // Y14 (D-Y14) — the workbooks ticked, sold on this same transaction with
        // the same method: a refusal other than stock rolls everything back.
        let workbooks: SessionSalesOutcome | null = null;
        if (paymentMethodId && payable && purchases.length > 0) {
          try {
            workbooks = await sellSessionWorkbooksOrThrow(tx, {
              centerId,
              sessionId: session.id,
              purchases,
              paymentMethodId,
              buyer: { kind: "student", studentProfileId },
              sessionAttendeeId: attendee.id,
              actorUserId,
            });
          } catch (error) {
            if (error instanceof SessionWorkbookRefusal) {
              throw new RollBack({ ok: false, error: "workbook", workbookError: error.error });
            }
            throw error;
          }
        }
        return { ok: true, attendee, payment, workbooks };
      },
      { maxWait: 10_000, timeout: 20_000 },
    );
  } catch (error) {
    if (error instanceof RollBack) return error.result;
    // Two desks at once: the roster's unique (session, student) key let the
    // other one in, and this transaction rolled back whole (the raw insert
    // reports it as a failed raw query, so the roster is re-read instead).
    if (await findAttendee(db, centerId, session.id, studentProfileId)) {
      return { ok: false, error: "alreadyCheckedIn" };
    }
    throw error;
  }
}
