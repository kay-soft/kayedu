import type {
  BlockScope,
  ClassGroup,
  Enrollment,
  EnrollmentStatus,
  Prisma,
  PrismaClient,
  Reservation,
  User,
} from "@prisma/client";
// Relative imports on purpose — `npm run check:student-portal` exercises this
// module directly, outside the Next.js runtime (same reasoning as
// lib/db/teacher-portal.ts and lib/db/payments.ts).
import { seedFromAccount } from "./account-study.ts";
import { writeAuditRow } from "./audit-row.ts";
import { claimStudentCode } from "./students.ts";
import { scopedData, scopedWhere } from "./tenant-scope.ts";
import { ACCESSIBLE_CENTER } from "./platform.ts";
import { cooldownUntil, isAtCapacity, isInCooldown } from "../capacity.ts";
import { classSeatLimit } from "../rooms.ts";
import { classRoomSetFrom, ROOM_SET_SELECT } from "./room-sets.ts";
import { giveOwnNumber, numberGoesToo } from "./private-ends.ts";
import { firstOverflowingSession } from "./session-seats.ts";
import { notifyReservationResolved } from "./notifications.ts";
import { runInTransaction } from "./session-lifecycle.ts";
import { LIMITS, limitValue } from "../limits.ts";

/**
 * D-18 (SEC-2c, SEC-26): what one account may hold through the student
 * portal's self-service, across every centre. A real student holds a handful
 * of each; the caps exist so a few free accounts cannot squat every
 * instant-enrol seat or flood every centre's queue. Counted for the caller's
 * own identity only (identity-scoping, as `lib/db/student-portal.ts` reads a
 * student's own rows) and serialized per account, so parallel requests cannot
 * race past them. Staff enrolments are not limited by these.
 *
 * Z11 (D-Z11): the values live in the registry (`lib/limits.ts`, keys
 * `openReservations`, `activeEnrollments`) and a platform admin may change
 * them on `/admin/limits`; `reserveOrEnroll` reads the value in force. This
 * constant is the **defaults**, kept for the gates.
 */
export const SELF_SERVICE_CAPS = {
  /** PENDING reservations at once — by default the 31st is refused until one resolves. */
  openReservations: LIMITS.openReservations.default,
  /** ACTIVE enrolments held when instant-enrolling — by default the 31st is refused. */
  activeEnrollments: LIMITS.activeEnrollments.default,
} as const;

/** Typed so a spread into a Prisma `where` keeps the enum, not `string`. */
const TEACHER_SCOPE: BlockScope = "TEACHER";
const CLASS_SCOPE: BlockScope = "CLASS";
const ACTIVE_ENROLLMENT: EnrollmentStatus = "ACTIVE";
const EXISTING_ENROLLMENT_STATUSES: EnrollmentStatus[] = ["ACTIVE", "BLOCKED"];

/**
 * Reservation / enrollment writes for the student portal (M8, spec §5
 * "Reservations / enrollment"). Both functions take a `Prisma.TransactionClient`
 * — the caller wraps the call in `prisma.$transaction()`, exactly like
 * `lib/db/payments.ts`'s `recordPayment` — because claiming a student code and
 * writing the roster row must not leave a gap (docs/02-architecture.md §14).
 */

type Db = PrismaClient | Prisma.TransactionClient;

/**
 * A student's identity is a global `User` (CLAUDE.md rule 4) — the same
 * person reserving at a center they have never touched before still needs a
 * center-local `StudentProfile` the moment they actually enroll (instant, or
 * on confirmation). This is the student-portal equivalent of `createPerson`/
 * `seedLocalName` (`lib/db/identity.ts`): there is no "match" step here since
 * the person *is* the authenticated caller, so their own `User` row seeds the
 * local record directly, exactly once, then it is independently editable at
 * that center like any other (docs/01-data-model.md §6).
 *
 * **F4 — two-layer grade.** A *new* profile is also seeded from the student's
 * own account: `User.gradeId` and `User.educationSystemId` (each when this
 * branch offers it) and the
 * parent they declared in F3's "Invite a parent". With both a grade and a
 * parent phone the profile is stamped complete and the one-time form is
 * skipped (D-11 unchanged — staff edits stay allowed). An existing profile is
 * returned untouched: the account never overwrites a branch's record.
 */
export async function ensureStudentProfile(
  tx: Prisma.TransactionClient,
  centerId: string,
  user: Pick<User, "id" | "firstName" | "lastName" | "firstNameAr" | "lastNameAr" | "email" | "phone" | "pendingPhone" | "altPhone" | "gradeId" | "educationSystemId">,
) {
  const existing = await tx.studentProfile.findFirst({
    where: { userId: user.id, centerId },
  });
  if (existing) return existing;

  const studentCode = await claimStudentCode(tx, centerId);
  const seeded = await seedFromAccount(tx, centerId, user);
  return tx.studentProfile.create({
    data: scopedData(centerId, {
      userId: user.id,
      studentCode,
      firstName: user.firstName,
      lastName: user.lastName,
      firstNameAr: user.firstNameAr,
      lastNameAr: user.lastNameAr,
      email: user.email,
      // GO2: the number she typed, even while it waits to be confirmed — here it
      // is the branch's way to call her, not a proof of who she is.
      phone: user.phone ?? user.pendingPhone,
      altPhone: user.altPhone,
      ...seeded,
    }),
  });
}

/** `SELECT … FOR UPDATE` on one class row, centre-scoped; false when not this centre's. */
export async function lockClassRow(
  tx: Prisma.TransactionClient,
  centerId: string,
  classGroupId: string,
): Promise<boolean> {
  const locked = await tx.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "ClassGroup" WHERE "id" = ${classGroupId} AND "centerId" = ${centerId} FOR UPDATE`;
  return locked.length > 0;
}

/**
 * Holds one waiting request until this transaction ends; false when it no longer
 * waits. Two people answering it at the same moment: the second one sees the
 * first one's answer, and never writes over it (D-BUG2-9).
 */
async function lockPendingReservation(tx: Prisma.TransactionClient, centerId: string, reservationId: string): Promise<boolean> {
  const locked = await tx.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "Reservation" WHERE "id" = ${reservationId} AND "centerId" = ${centerId} AND "status" = 'PENDING' FOR UPDATE`;
  return locked.length > 0;
}

export type ClaimSeatResult =
  | { ok: true; enrollment: Enrollment }
  | { ok: false; error: "notFound" | "classFull" }
  /** F6 — a future session is full of bookings; `date` is the first such day. */
  | { ok: false; error: "sessionFull"; date: Date };

/**
 * The ONE place a class seat is taken (SEC-2b, SEC-13) — instant enrol
 * (`reserveOrEnroll`), a confirmed reservation (`confirmReservation`) and the
 * staff "Enrol" action all call it, inside their own transaction. The class
 * row is locked (`FOR UPDATE`, centre-scoped) **before** the active
 * enrolments are counted, and the count is a fresh statement after the lock —
 * so concurrent enrolments into one class serialize and the cap (the room
 * set's summed capacity, `lib/capacity.ts`) holds. A student who already has
 * this pair's enrolment row (removed earlier) gets it reactivated; otherwise
 * a new row is written. Blocking/duplicate checks stay with each caller.
 *
 * **F6 — an enrolment takes a seat in every future session.** After the
 * class cap, it is refused (`sessionFull`, with the first full date) when any
 * future open session of the class would exceed its seats once the active
 * enrolments and that session's CONFIRMED bookings are counted
 * (`firstOverflowingSession`, each such session re-read under its row lock).
 * A class with no confirmed bookings — every class until it turns booking on
 * — gets exactly the pre-F6 answer.
 */
export async function claimClassSeat(
  tx: Prisma.TransactionClient,
  centerId: string,
  classGroupId: string,
  studentProfileId: string,
): Promise<ClaimSeatResult> {
  if (!(await lockClassRow(tx, centerId, classGroupId))) return { ok: false, error: "notFound" };
  const classGroup = await tx.classGroup.findFirst({
    where: scopedWhere(centerId, { id: classGroupId }),
    include: { room: ROOM_SET_SELECT.room, extraRooms: ROOM_SET_SELECT.extraRooms },
  });
  if (!classGroup) return { ok: false, error: "notFound" };

  const cap = classSeatLimit(classRoomSetFrom(classGroup).capacity, classGroup);
  const active = await tx.enrollment.count({
    where: scopedWhere(centerId, { classGroupId, status: ACTIVE_ENROLLMENT }),
  });
  if (isAtCapacity(active, cap)) return { ok: false, error: "classFull" };

  const profile = await tx.studentProfile.findFirst({
    where: scopedWhere(centerId, { id: studentProfileId }),
    select: { userId: true },
  });
  if (!profile) return { ok: false, error: "notFound" };
  const overflow = await firstOverflowingSession(tx, {
    centerId,
    classGroupId,
    cap,
    activeEnrollments: active,
    studentUserId: profile.userId,
  });
  if (overflow) return { ok: false, error: "sessionFull", date: overflow.date };

  // @@unique([studentProfileId, classGroupId]): a removed enrolment still
  // owns this pair's row — reactivate it rather than insert a second one.
  // U8: a reactivated row starts afresh — `enrolledAt` is the moment they came
  // back and `leftByStudentAt` is cleared (it describes the REMOVED state
  // only). Z4 (D-Z04): `activeSince` starts the new ACTIVE period, so the
  // student is expected only at sessions that start from now on
  // (lib/expected-at.ts) — the gap and everything before it expect nothing.
  const existing = await tx.enrollment.findFirst({
    where: scopedWhere(centerId, { classGroupId, studentProfileId }),
  });
  const now = new Date();
  const enrollment = existing
    ? await tx.enrollment.update({
        where: { id: existing.id },
        data:
          existing.status === ACTIVE_ENROLLMENT
            ? { status: ACTIVE_ENROLLMENT }
            : { status: ACTIVE_ENROLLMENT, enrolledAt: now, activeSince: now, leftByStudentAt: null },
      })
    : await tx.enrollment.create({
        data: scopedData(centerId, {
          classGroupId,
          studentProfileId,
          status: ACTIVE_ENROLLMENT,
          enrolledAt: now,
          activeSince: now,
        }),
      });
  return { ok: true, enrollment };
}

export async function isBlockedFromClass(
  tx: Db,
  centerId: string,
  classGroup: Pick<ClassGroup, "id" | "teacherId">,
  studentUserId: string,
): Promise<boolean> {
  const [teacherBlocked, classBlocked] = await Promise.all([
    tx.studentBlock.count({
      where: scopedWhere(centerId, {
        scope: TEACHER_SCOPE,
        refId: classGroup.teacherId,
        blockedUserId: studentUserId,
      }),
    }),
    tx.studentBlock.count({
      where: scopedWhere(centerId, {
        scope: CLASS_SCOPE,
        refId: classGroup.id,
        blockedUserId: studentUserId,
      }),
    }),
  ]);
  return teacherBlocked > 0 || classBlocked > 0;
}

export type ReserveOrEnrollResult =
  | { ok: true; kind: "enrolled"; enrollmentId: string }
  | { ok: true; kind: "pending"; reservationId: string }
  | {
      ok: false;
      error:
        | "notFound"
        | "notAcceptingStudents"
        | "studentBlocked"
        | "alreadyEnrolled"
        | "alreadyRequested"
        | "classFull"
        | "reservationLimit"
        | "enrollmentLimit"
        // ADD7 — another teacher's class: the student's number goes with it, and they were not told yet.
        | "numberAsk";
    }
  | { ok: false; error: "coolingOff"; cooldownUntil: Date }
  | { ok: false; error: "sessionFull"; date: Date };

/** One account's self-service writes run one at a time (D-18), so a cap is exact. */
export async function lockSelfService(tx: Prisma.TransactionClient, studentUserId: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`self-service:${studentUserId}`}, 0))`;
}

/**
 * The student-facing write for Discover (spec §5, docs/04 §10): branches on
 * `ClassGroup.requiresConfirmation` exactly as the task requires — instant
 * enroll writes an ACTIVE `Enrollment` directly (no `Reservation` row at all,
 * `ReservationStatus` not applicable); confirmation-required writes a PENDING
 * `Reservation`. Blocking (both `StudentBlock` scopes) and duplicate
 * enrollment/reservation are re-checked here, never trusted from the client —
 * the same discipline as the center-staff `enrollStudentAction` (M4).
 *
 * Capacity is enforced immediately for the instant-enroll path (there is no
 * gatekeeper afterwards); for a confirmation-required class it is deliberately
 * **not** checked at request time — a center may legitimately want more
 * requests than seats so it can choose who to confirm — and is re-checked in
 * `confirmReservation` instead.
 *
 * `Reservation` is unique on `(classGroupId, studentId)` with no `centerId`/
 * `status` in that key (docs/01-data-model.md §2), so — like `Enrollment` —
 * the row is reused across its lifecycle rather than recreated: a student
 * whose earlier request was REJECTED/CANCELLED gets that same row reset to
 * PENDING rather than a second insert, which the unique constraint would
 * refuse anyway.
 */
export async function reserveOrEnroll(
  tx: Prisma.TransactionClient,
  params: JoinRequest,
): Promise<ReserveOrEnrollResult> {
  const result = await reserveOrEnrollHere(tx, params);
  // ADD7 (D-ADD7-15): asked and accepted, so the student's own number goes with it.
  if (result.ok && params.numberOk) {
    const { centerId, classGroupId, studentUserId } = params;
    const { teacherId } = await tx.classGroup.findFirstOrThrow({ where: scopedWhere(centerId, { id: classGroupId }), select: { teacherId: true } });
    await giveOwnNumber(tx, { centerId, studentUserId, teacherUserId: teacherId });
  }
  return result;
}

/** `numberOk`: a teacher's private student saw that the branch gets their own number with this request. */
type JoinRequest = { centerId: string; classGroupId: string; studentUserId: string; numberOk?: boolean };

async function reserveOrEnrollHere(tx: Prisma.TransactionClient, params: JoinRequest): Promise<ReserveOrEnrollResult> {
  const { centerId, classGroupId, studentUserId } = params;

  // SEC-16: a SUSPENDED/ARCHIVED centre takes no reservation or enrolment by
  // direct call either — Discover's own filter is not the boundary.
  const classGroup = await tx.classGroup.findFirst({
    where: scopedWhere(centerId, {
      id: classGroupId,
      active: true,
      center: ACCESSIBLE_CENTER,
    }),
    include: { room: ROOM_SET_SELECT.room, extraRooms: ROOM_SET_SELECT.extraRooms },
  });
  if (!classGroup) return { ok: false, error: "notFound" };
  if (!classGroup.acceptsNewStudents) return { ok: false, error: "notAcceptingStudents" };

  if (await isBlockedFromClass(tx, centerId, classGroup, studentUserId)) {
    return { ok: false, error: "studentBlocked" };
  }

  const existingProfile = await tx.studentProfile.findFirst({
    where: { userId: studentUserId, centerId },
  });
  // SEC-16: a student this centre deactivated cannot re-enrol themselves.
  if (existingProfile && !existingProfile.active) {
    return { ok: false, error: "studentBlocked" };
  }
  if (existingProfile) {
    const existingEnrollment = await tx.enrollment.findFirst({
      where: scopedWhere(centerId, {
        classGroupId,
        studentProfileId: existingProfile.id,
        status: { in: EXISTING_ENROLLMENT_STATUSES },
      }),
    });
    if (existingEnrollment) return { ok: false, error: "alreadyEnrolled" };
  }

  const existingReservation = await tx.reservation.findFirst({
    where: scopedWhere(centerId, { classGroupId, studentId: studentUserId }),
  });
  if (existingReservation?.status === "PENDING") {
    return { ok: false, error: "alreadyRequested" };
  }
  // A CONFIRMED reservation whose enrolment is no longer live (the student
  // left, U8, or staff removed them) is just a finished request: the row is
  // reused below and goes back to PENDING. A live enrolment was refused above.
  // A rejected student cannot re-request the same class for 7 days (M15,
  // spec §5.1 "Approvals & enrolment") — the reused row's own `rejectedAt` is
  // the whole mechanism (docs/01-data-model.md "Workflow layer"). Cancelling
  // your own pending request is not a rejection and carries no cooldown, and
  // neither does one declined because staff switched the option off
  // (D-BUG2-9): only a person's decline writes `rejectedAt`.
  if (
    existingReservation?.status === "REJECTED" &&
    existingReservation.rejectedAt &&
    isInCooldown(existingReservation.rejectedAt, new Date())
  ) {
    return { ok: false, error: "coolingOff", cooldownUntil: cooldownUntil(existingReservation.rejectedAt) };
  }

  // ADD7 (D-ADD7-15): nothing is written before the student knows what goes with it.
  const goes = !params.numberOk && (await numberGoesToo(tx, { centerId, studentUserId, teacherUserId: classGroup.teacherId }));
  if (goes) return { ok: false, error: "numberAsk" };

  // D-18 (SEC-26): the per-account caps, after every per-class refusal so a
  // student at the cap still hears "already enrolled"/"already requested".
  await lockSelfService(tx, studentUserId);
  if (classGroup.requiresConfirmation) {
    const open = await tx.reservation.count({ where: { studentId: studentUserId, status: "PENDING" } });
    if (open >= (await limitValue("openReservations"))) return { ok: false, error: "reservationLimit" };
  } else {
    const active = await tx.enrollment.count({
      where: { status: ACTIVE_ENROLLMENT, studentProfile: { userId: studentUserId } },
    });
    if (active >= (await limitValue("activeEnrollments"))) return { ok: false, error: "enrollmentLimit" };
  }

  if (!classGroup.requiresConfirmation) {
    // R3: the summed capacity of the class's room set — never a class field.
    // SEC-13: counted under the class's row lock, taken before the profile is
    // made, so a profile is only ever created for a seat that is available.
    await lockClassRow(tx, centerId, classGroupId);
    const cap = classSeatLimit(classRoomSetFrom(classGroup).capacity, classGroup);
    const peek = await tx.enrollment.count({
      where: scopedWhere(centerId, { classGroupId, status: ACTIVE_ENROLLMENT }),
    });
    if (isAtCapacity(peek, cap)) return { ok: false, error: "classFull" };
    // F6: a future session full of bookings refuses too — peeked before the
    // profile is made, for the same reason; `claimClassSeat` re-checks.
    const full = await firstOverflowingSession(tx, {
      centerId,
      classGroupId,
      cap,
      activeEnrollments: peek,
      studentUserId,
    });
    if (full) return { ok: false, error: "sessionFull", date: full.date };

    const user = await tx.user.findUniqueOrThrow({ where: { id: studentUserId } });
    const profile = existingProfile ?? (await ensureStudentProfile(tx, centerId, user));
    const seat = await claimClassSeat(tx, centerId, classGroupId, profile.id);
    if (!seat.ok) return seat;
    return { ok: true, kind: "enrolled", enrollmentId: seat.enrollment.id };
  }

  // BUG2 (note 3): staff may be changing the option at this moment, and they
  // answer every request they can see (`lib/db/joining-options.ts`). Under the
  // same class lock the option is read again, so no request is left waiting for
  // an approval nobody gives any more.
  await lockClassRow(tx, centerId, classGroupId);
  const current = await tx.classGroup.findFirst({
    where: scopedWhere(centerId, { id: classGroupId }),
    select: { acceptsNewStudents: true, requiresConfirmation: true },
  });
  if (!current?.acceptsNewStudents || !current.requiresConfirmation) return reserveOrEnrollHere(tx, params);

  // A REJECTED/CANCELLED row from an earlier request is reused, never
  // recreated (the unique constraint would refuse a second insert anyway).
  const reservation = existingReservation
    ? await tx.reservation.update({
        where: { id: existingReservation.id },
        data: {
          status: "PENDING",
          requestedAt: new Date(),
          resolvedAt: null,
          resolvedBy: null,
          rejectedAt: null,
        },
      })
    : await tx.reservation.create({
        data: scopedData(centerId, { classGroupId, studentId: studentUserId, status: "PENDING" }),
      });

  return { ok: true, kind: "pending", reservationId: reservation.id };
}

export type ResolveReservationResult =
  | { ok: true; reservation: Reservation; enrollment?: Enrollment }
  | { ok: false; error: "notFound" | "notPending" | "studentBlocked" | "classFull" }
  | { ok: false; error: "sessionFull"; date: Date };

/**
 * Confirms a PENDING reservation into an ACTIVE enrollment. There is no
 * Approvals screen yet to call this from (docs/03-build-order.md M6/M7/M8
 * notes) — it is exercised directly by `npm run run check:student-portal`
 * today, production-ready for the Approvals screen a later milestone builds.
 * Re-checks blocking and capacity at confirm time (defensive: either could
 * have changed since the request was made).
 */
export async function confirmReservation(
  tx: Prisma.TransactionClient,
  centerId: string,
  reservationId: string,
  resolvedBy: string,
): Promise<ResolveReservationResult> {
  const reservation = await tx.reservation.findFirst({
    where: scopedWhere(centerId, { id: reservationId }),
  });
  if (!reservation) return { ok: false, error: "notFound" };
  if (reservation.status !== "PENDING") return { ok: false, error: "notPending" };

  // R4: a deactivated class takes no new students — its pending requests
  // wait (off both approvals queues) until it is reactivated.
  const classGroup = await tx.classGroup.findFirst({
    where: scopedWhere(centerId, { id: reservation.classGroupId, active: true }),
    include: { room: ROOM_SET_SELECT.room, extraRooms: ROOM_SET_SELECT.extraRooms },
  });
  if (!classGroup) return { ok: false, error: "notFound" };

  if (await isBlockedFromClass(tx, centerId, classGroup, reservation.studentId)) {
    return { ok: false, error: "studentBlocked" };
  }

  // Hard-capped by the class's room set (M15, revised R3 — spec §5.1
  // "Capacity") — staff cannot approve past the cap, request or no request.
  // Enrolments already above a reduced cap are never removed; only new ones
  // are refused. SEC-13: counted under the class's row lock, before the
  // profile is made; the seat itself is `claimClassSeat`'s.
  await lockClassRow(tx, centerId, classGroup.id);
  // Someone may have answered it while this waited for the class.
  if (!(await lockPendingReservation(tx, centerId, reservation.id))) return { ok: false, error: "notPending" };
  const cap = classSeatLimit(classRoomSetFrom(classGroup).capacity, classGroup);
  const active = await tx.enrollment.count({
    where: scopedWhere(centerId, { classGroupId: classGroup.id, status: ACTIVE_ENROLLMENT }),
  });
  if (isAtCapacity(active, cap)) return { ok: false, error: "classFull" };
  const full = await firstOverflowingSession(tx, {
    centerId,
    classGroupId: classGroup.id,
    cap,
    activeEnrollments: active,
    studentUserId: reservation.studentId,
  });
  if (full) return { ok: false, error: "sessionFull", date: full.date };

  const user = await tx.user.findUniqueOrThrow({ where: { id: reservation.studentId } });
  const profile = await ensureStudentProfile(tx, centerId, user);

  const seat = await claimClassSeat(tx, centerId, classGroup.id, profile.id);
  if (!seat.ok) return seat;
  const enrollment = seat.enrollment;

  const updated = await tx.reservation.update({
    where: { id: reservation.id },
    data: { status: "CONFIRMED", resolvedAt: new Date(), resolvedBy },
  });
  // W1: the student's notice commits with the approval (D-W12).
  await notifyReservationResolved(tx, updated, "approved");

  return { ok: true, reservation: updated, enrollment };
}

export type LeaveClassResult =
  | { ok: true; enrollment: Enrollment }
  | { ok: false; error: "notFound" };

/**
 * U8 — a student leaving a class they are actively enrolled in. Ends the
 * enrolment exactly as a staff removal does (`REMOVED`), plus
 * `leftByStudentAt` so staff can read it as the student's own choice.
 *
 * Pinned to the caller's identity **and** the branch: the enrolment is found
 * by (this centre, this class, `studentProfile.userId` = the caller, ACTIVE),
 * so another student's enrolment, another branch's, or one that is not live is
 * "not found" — nothing in the request names an enrolment to end. Conditional
 * on still ACTIVE, so two taps end it once. No money, no attendance row, no
 * session is touched: a session already recorded keeps its rows, and
 * nothing expects a REMOVED enrolment (Z4, `lib/expected-at.ts`), so no later
 * close marks them Absent and no later roster lists them. Audited `enrollment.leave` — ids only (D-20) — in the
 * caller's transaction.
 */
export async function leaveClass(
  tx: Prisma.TransactionClient,
  params: { centerId: string; classGroupId: string; studentUserId: string; now?: Date },
): Promise<LeaveClassResult> {
  const { centerId, classGroupId, studentUserId } = params;
  const enrollment = await tx.enrollment.findFirst({
    where: scopedWhere(centerId, {
      classGroupId,
      status: ACTIVE_ENROLLMENT,
      studentProfile: { userId: studentUserId },
    }),
  });
  if (!enrollment) return { ok: false, error: "notFound" };

  const removed: EnrollmentStatus = "REMOVED";
  const updated = await tx.enrollment.updateMany({
    where: scopedWhere(centerId, { id: enrollment.id, status: ACTIVE_ENROLLMENT }),
    data: { status: removed, leftByStudentAt: params.now ?? new Date() },
  });
  if (updated.count === 0) return { ok: false, error: "notFound" };

  await writeAuditRow(tx, {
    centerId,
    actorUserId: studentUserId,
    action: "enrollment.leave",
    entityType: "Enrollment",
    entityId: enrollment.id,
    before: { status: ACTIVE_ENROLLMENT },
    after: {
      status: removed,
      leftBy: "STUDENT",
      classGroupId,
      studentProfileId: enrollment.studentProfileId,
    },
  });
  return { ok: true, enrollment: await tx.enrollment.findUniqueOrThrow({ where: { id: enrollment.id } }) };
}

export type RejectOrCancelResult =
  | { ok: true; reservation: Reservation }
  | { ok: false; error: "notFound" | "notPending" };

/**
 * Center/teacher-side decline. W1: runs in a transaction of its own (or the
 * caller's), so the student's notice commits with the decline or not at all.
 *
 * **Only a person's decline starts the 7-day wait (D-BUG2-9).** With `via:
 * "joiningOption"` (a changed joining option, `lib/db/joining-options.ts`) no
 * person refused this student: no `rejectedAt`, no `resolvedBy`, and a notice
 * that says requests are closed for now. A `rejectedAt` already on the row is
 * left as it is, so an option never shortens a wait.
 */
export async function rejectReservation(
  db: Db,
  centerId: string,
  reservationId: string,
  resolvedBy: string,
  options: { via?: "joiningOption" } = {},
): Promise<RejectOrCancelResult> {
  return runInTransaction(db, async (tx): Promise<RejectOrCancelResult> => {
    const reservation = await tx.reservation.findFirst({
      where: scopedWhere(centerId, { id: reservationId }),
    });
    if (!reservation) return { ok: false, error: "notFound" };
    if (reservation.status !== "PENDING") return { ok: false, error: "notPending" };

    const now = new Date();
    const closed = options.via === "joiningOption";
    // Conditional on still PENDING: a concurrent answer to the same row wins.
    const { count } = await tx.reservation.updateMany({
      where: scopedWhere(centerId, { id: reservation.id, status: "PENDING" as const }),
      // `rejectedAt` (M15) starts this (student, class) pair's 7-day
      // cooling-off — `reserveOrEnroll` reads it back off this same row.
      data: { status: "REJECTED", resolvedAt: now, ...(closed ? { resolvedBy: null } : { resolvedBy, rejectedAt: now }) },
    });
    if (count === 0) return { ok: false, error: "notPending" };
    const updated = await tx.reservation.findUniqueOrThrow({ where: { id: reservation.id } });
    await notifyReservationResolved(tx, updated, closed ? "closed" : "declined");
    return { ok: true, reservation: updated };
  });
}

/**
 * A student withdrawing their own PENDING request ("My reservations", spec
 * §4.3 item 3). Pinned to `studentId` as well as `centerId`, so a student can
 * never cancel another student's request even if they guess the id.
 */
export async function cancelReservation(
  db: Db,
  centerId: string,
  reservationId: string,
  studentUserId: string,
): Promise<RejectOrCancelResult> {
  const reservation = await db.reservation.findFirst({
    where: scopedWhere(centerId, { id: reservationId, studentId: studentUserId }),
  });
  if (!reservation) return { ok: false, error: "notFound" };
  if (reservation.status !== "PENDING") return { ok: false, error: "notPending" };

  // Conditional on still PENDING: a decline of that moment keeps its wait.
  const { count } = await db.reservation.updateMany({
    where: scopedWhere(centerId, { id: reservation.id, status: "PENDING" as const }),
    data: { status: "CANCELLED", resolvedAt: new Date(), resolvedBy: studentUserId },
  });
  if (count === 0) return { ok: false, error: "notPending" };
  return { ok: true, reservation: await db.reservation.findUniqueOrThrow({ where: { id: reservation.id } }) };
}
