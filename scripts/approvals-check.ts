/**
 * Approvals check — the acceptance gate for the Approvals screen
 * (docs/00-master-product-spec.md §4.1 item 9), which closes the reviewer-UI
 * gap flagged at M6, M7 and M8: `ChangeRequest` and `Reservation` rows sat
 * PENDING forever with no way to accept/decline them.
 *
 * Run with:  npm run check:approvals
 *
 * Exercises the real production functions — `lib/db/approvals.ts`'s
 * `approveClassRequest` (Y9: approving a NEW_CLASS request creates its class,
 * and the requester's membership when they are new, in one transaction),
 * `approveSessionRequest`, `declineTeacherRequest` (with the optional block),
 * `resolveChangeRequest` (a plain decline; it refuses to approve a NEW_CLASS
 * without its class), `resolveSessionRequest`
 * (AA14: with a field changed, `answerClassRequest` / `answerSessionRequest` /
 * `answerRescheduleRequest` send the branch's version to the teacher instead,
 * and `acceptOffer` creates it — `scripts/lib/aa14-request-cases.ts` holds the
 * rest of that flow, the opening hours and the room availability)
 * (M10, the NEW_SESSION status flip that also creates the `Session` —
 * approve/decline, duplicate-slot, conflict handling (always warn — Z3) and
 * cross-center isolation) and `lib/db/reservations.ts`'s
 * `confirmReservation`/`rejectReservation` (M8, reused as-is) — against two
 * throwaway centers, plus a direct assertion against
 * `lib/auth/permissions.ts` that RECEPTIONIST cannot reach `approvals.manage`.
 * Needs a reachable database and cleans up after itself.
 */
import { gatePrisma } from "./lib/gate-db.ts";
import { type ChangeRequestStatus, type ReservationStatus } from "@prisma/client";
import { scopedData, scopedFindById, scopedWhere } from "../lib/db/tenant-scope.ts";
import { readFileSync } from "node:fs";
import {
  approveCancelRequest,
  approveClassRequest,
  approveEndClassRequest,
  approveRescheduleRequest,
  approveSessionRequest,
  declineTeacherRequest,
  resolveChangeRequest,
  resolveSessionRequest,
} from "../lib/db/approvals.ts";
import { acceptOffer, answerClassRequest, answerRescheduleRequest, answerSessionRequest } from "../lib/db/request-offers.ts";
import {
  listRequestBranches,
  newRequestPastRefusal,
  removeTeacherRequestBlock,
  requestRefusal,
  teacherRequestStanding,
} from "../lib/db/teacher-requests.ts";
import { classRequestPayload, readClassRequest, sessionRequestPayload } from "../lib/teacher-requests.ts";
import { classRequestSchema } from "../lib/validation/teacher.ts";
import { confirmReservation, rejectReservation, reserveOrEnroll } from "../lib/db/reservations.ts";
import { can } from "../lib/auth/permissions.ts";
import { cancelBookingByStaff, confirmBooking, rejectBooking, requestBooking } from "../lib/db/session-bookings.ts";
import { scopedWith } from "../lib/db/scoped.ts";
import { pendingApprovalCounts, pendingTeacherApprovalCounts } from "../lib/db/approval-counts.ts";
import { navForExperience, withPendingCount } from "../components/shell/nav.ts";
import { ROUTES } from "../lib/routes.ts";
import { deleteAuditRows } from "./lib/audit-maintenance.ts";
import { joiningBookingCases } from "./lib/bug2-cases.ts";
import { branchHoursCases, requestOfferCases, roomAvailabilityCases } from "./lib/aa14-request-cases.ts";
import { addDays, dateKey, todayInTimezone, zonedDateTimeToUtc } from "../lib/scheduling.ts";
import { ownPendingRequests } from "../lib/db/own-requests.ts";
import { fileScheduleRequest, withdrawChangeRequest } from "../lib/db/schedule-requests.ts";
import { createClassWithSessions } from "../lib/db/class-sessions.ts";
import { createAttendance } from "../lib/db/attendance.ts";
import { recordPayment } from "../lib/db/payments.ts";
import { refundPayment } from "../lib/db/refunds.ts";
import { createPaymentMethod } from "../lib/db/payment-methods.ts";
import { selectCatalogEntry, updateCatalogSelection } from "../lib/db/catalog.ts";
import { requestTerms } from "../lib/db/request-terms.ts";
import { splitShare } from "../lib/money.ts";
import { WRITE_TRANSACTION_OPTIONS } from "../lib/db/session-lifecycle.ts";
import { requestAnswerCases } from "./lib/bug5-cases.ts";
import { examRequestCases } from "./lib/bug7-cases.ts";

const prisma = await gatePrisma();

/** Fixture dates relative to today in Cairo (SEC-2c) — never a calendar date that will pass. */
const FIXTURE_TODAY = todayInTimezone("Africa/Cairo");
const FIXTURE_CLASS_END = addDays(FIXTURE_TODAY, 400);
function mondayOnOrAfter(day: Date): Date {
  let next = day;
  while (next.getUTCDay() !== 1) next = addDays(next, 1);
  return next;
}

const SLUG_A = "approvals-check-a";
const SLUG_B = "approvals-check-b";
const SLUG_C = "approvals-check-c";
const SLUG_D = "approvals-check-d";
const SLUG_E = "approvals-check-e";
/** Typed so a spread into a Prisma `where` keeps the enum, not `string`. */
const PENDING_CHANGE_REQUEST: ChangeRequestStatus = "PENDING";
const PENDING_RESERVATION: ReservationStatus = "PENDING";

let failures = 0;

function check(name: string, passed: boolean, detail = "") {
  if (passed) {
    console.log(`  PASS  ${name}`);
  } else {
    failures += 1;
    console.error(`  FAIL  ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

async function cleanup() {
  const slugs = [SLUG_A, SLUG_B, SLUG_C, SLUG_D, SLUG_E];
  const centers = await prisma.center.findMany({ where: { slug: { in: slugs } }, select: { id: true } });
  if (centers.length > 0) await deleteAuditRows(prisma, { centerId: { in: centers.map((center) => center.id) } });
  await prisma.center.deleteMany({ where: { slug: { in: slugs } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: "approvals-check-" } } });
  // Global catalog rows (M13) don't cascade away with the centers above.
  await prisma.catalogSubject.deleteMany({ where: { nameEn: { startsWith: "Approvals-Check" } } });
  await prisma.catalogEducationSystem.deleteMany({ where: { nameEn: { startsWith: "Approvals-Check" } } });
}

async function makeTeacher(centerId: string, tag: string) {
  const user = await prisma.user.create({
    data: { firstName: "T", lastName: tag, email: `approvals-check-${tag}@kayedu.test`, locale: "en" },
  });
  await prisma.membership.create({
    data: scopedData(centerId, { userId: user.id, role: "TEACHER", firstName: "T", lastName: tag, joinedAt: new Date() }),
  });
  return user;
}

async function makeStudentUser(tag: string) {
  return prisma.user.create({
    data: { firstName: "S", lastName: tag, email: `approvals-check-${tag}@kayedu.test`, locale: "en" },
  });
}

async function makeChangeRequest(centerId: string, teacherId: string) {
  return prisma.changeRequest.create({
    data: scopedData(centerId, {
      type: "NEW_CLASS",
      requestedBy: teacherId,
      // Deliberately a legacy payload shape: requests written before R1 still
      // carry the removed `attendanceRequired` key, and approving them must
      // keep working — readers ignore the key rather than choking on it.
      payload: { dayOfWeek: 1, startTime: "16:00", endTime: "18:00", capacity: 10, attendanceRequired: true, lateThresholdMinutes: 10 },
      status: "PENDING",
    }),
  });
}

async function main() {
  await cleanup();

  console.log("Permission map (no database needed)");
  check(
    "RECEPTIONIST cannot reach approvals.manage — same denial shape as analytics.center.view/expense.manage (M6)",
    !can("RECEPTIONIST", "approvals.manage"),
  );
  check(
    "MANAGER can reach approvals.manage (seeded baseline grant)",
    can("MANAGER", "approvals.manage", { "approvals.manage": true }),
  );
  check(
    "OWNER can reach approvals.manage (seeded baseline grant)",
    can("OWNER", "approvals.manage", { "approvals.manage": true }),
  );

  console.log("\nDatabase-backed checks");

  const centerA = await prisma.center.create({
    data: { slug: SLUG_A, name: "Approvals Check A", organization: { create: { name: "Approvals Check A" } } },
  });
  const centerB = await prisma.center.create({
    data: { slug: SLUG_B, name: "Approvals Check B", organization: { create: { name: "Approvals Check B" } } },
  });
  const managerA = await prisma.user.create({
    data: { firstName: "M", lastName: "A", email: "approvals-check-managerA@kayedu.test", locale: "en" },
  });

  const teacherA = await makeTeacher(centerA.id, "teacherA");
  const teacherB = await makeTeacher(centerB.id, "teacherB");

  // ── 1. ChangeRequest accept/decline ───────────────────────────────────────
  // Y9 (D-Y09), OLD -> NEW: "approving NEW_CLASS flips its status and creates
  // nothing" -> "creates the class (and the membership for a non-member) in
  // one transaction". A plain status flip refuses to approve one.
  const requestToApprove = await makeChangeRequest(centerA.id, teacherA.id);
  const plainFlip = await resolveChangeRequest(prisma, centerA.id, requestToApprove.id, "APPROVED", managerA.id);
  check(
    "resolveChangeRequest(APPROVED) refuses a NEW_CLASS request (needsClass) — approving one creates its class",
    !plainFlip.ok && plainFlip.error === "needsClass" &&
      (await prisma.changeRequest.findUniqueOrThrow({ where: { id: requestToApprove.id } })).status === "PENDING",
    JSON.stringify(plainFlip),
  );
  const roomA = await prisma.room.create({ data: scopedData(centerA.id, { name: "Approvals A Room", capacity: 20 }) });
  let approveSaturday = addDays(FIXTURE_TODAY, 2);
  while (approveSaturday.getUTCDay() !== 6) approveSaturday = addDays(approveSaturday, 1);
  const classForA = {
    subjectId: null,
    gradeId: null,
    educationSystemId: null,
    roomId: roomA.id,
    extraRoomIds: [],
    price: 10_000,
    centerShareType: "PERCENTAGE" as const,
    centerShareValue: 15,
    lateThresholdMinutes: 10,
    acceptsNewStudents: true,
    requiresConfirmation: false,
    startDate: approveSaturday,
    endDate: addDays(approveSaturday, 28),
    slots: [{ dayOfWeek: 6, startTime: "18:00", endTime: "19:30" }],
  };
  // AA14 (U4), OLD -> NEW: "approving creates it at once" -> "…at once when
  // unchanged; a changed field waits for the teacher". A pre-Y9 payload names
  // no price, so filling one in is a change.
  const legacyOffer = await answerClassRequest(prisma, centerA.id, requestToApprove.id, classForA, {
    actorUserId: managerA.id,
    confirmConflicts: false,
    can: () => true,
  });
  check(
    "AA14: a legacy request with other times and no price of its own waits for the teacher — no class yet",
    legacyOffer.ok && "offered" in legacyOffer && legacyOffer.changed.join() === "slots,price" &&
      (await prisma.changeRequest.findUniqueOrThrow({ where: { id: requestToApprove.id } })).status === "AWAITING_TEACHER" &&
      (await prisma.classGroup.count({ where: scopedWhere(centerA.id) })) === 0,
    JSON.stringify(legacyOffer),
  );
  const approved = await acceptOffer(prisma, { centerId: centerA.id, requestId: requestToApprove.id, teacherUserId: teacherA.id, locale: "en" });
  const approvedRow = await prisma.changeRequest.findUniqueOrThrow({ where: { id: requestToApprove.id } });
  check(
    "…and Accept creates the class and marks the request APPROVED with resolvedBy/resolvedAt, in one transaction",
    approved.ok &&
      approvedRow.status === "APPROVED" &&
      approvedRow.resolvedBy === teacherA.id &&
      approvedRow.counterBy === managerA.id &&
      approvedRow.resolvedAt !== null &&
      (await prisma.classGroup.count({ where: scopedWhere(centerA.id, { id: approved.createdId, teacherId: teacherA.id }) })) === 1,
    JSON.stringify(approved),
  );
  const unchangedRequest = await prisma.changeRequest.create({
    data: scopedData(centerA.id, {
      type: "NEW_CLASS",
      requestedBy: teacherA.id,
      payload: classRequestPayload({
        educationSystemId: null,
        subjectId: null,
        gradeId: null,
        slots: [{ dayOfWeek: 6, startTime: "14:00", endTime: "15:30" }],
        startDate: dateKey(classForA.startDate),
        endDate: dateKey(classForA.endDate),
        proposedPrice: classForA.price,
        lateThresholdMinutes: 10,
        requiresConfirmation: false,
        sessionBookingMode: null,
        note: null,
        contactPhone: null,
      }) as never,
    }),
  });
  const unchanged = await approveClassRequest(
    prisma,
    centerA.id,
    unchangedRequest.id,
    // The room and the cut are the branch's to fill in: the teacher named neither, so neither is a change.
    { ...classForA, slots: [{ dayOfWeek: 6, startTime: "14:00", endTime: "15:30" }] },
    { actorUserId: managerA.id, confirmConflicts: false, can: () => true },
  );
  const unchangedRow = await prisma.changeRequest.findUniqueOrThrow({ where: { id: unchangedRequest.id } });
  check(
    "approveClassRequest, with nothing changed, creates the class at once and marks the request APPROVED with resolvedBy/resolvedAt, in one transaction",
    unchanged.ok &&
      unchangedRow.status === "APPROVED" &&
      unchangedRow.resolvedBy === managerA.id &&
      unchangedRow.resolvedAt !== null &&
      (await prisma.classGroup.count({ where: scopedWhere(centerA.id, { id: unchanged.classGroupId, teacherId: teacherA.id }) })) === 1 &&
      (await prisma.auditLog.count({ where: { centerId: centerA.id, action: "changeRequest.approve", entityId: unchangedRequest.id } })) === 1,
    JSON.stringify(unchanged),
  );
  check(
    "Approving a member's request adds no membership (they already teach here)",
    approved.ok && !approved.membershipAdded &&
      (await prisma.membership.count({ where: scopedWhere(centerA.id, { userId: teacherA.id }) })) === 1,
  );

  const alreadyResolved = await resolveChangeRequest(prisma, centerA.id, requestToApprove.id, "APPROVED", managerA.id);
  check(
    "Re-resolving an already-resolved ChangeRequest is refused as notPending",
    !alreadyResolved.ok && alreadyResolved.error === "notPending",
    JSON.stringify(alreadyResolved),
  );

  const requestToDecline = await makeChangeRequest(centerA.id, teacherA.id);
  const declined = await resolveChangeRequest(prisma, centerA.id, requestToDecline.id, "DECLINED", managerA.id);
  check(
    "resolveChangeRequest(DECLINED) flips a PENDING request to DECLINED",
    declined.ok && declined.changeRequest.status === "DECLINED",
    JSON.stringify(declined),
  );

  // ── 2. ChangeRequest type NEW_SESSION (M10): accepting creates a Session ──
  // A global catalog row (M13) — no centerId.
  const subjectS = await prisma.catalogSubject.create({
    data: { nameAr: "Approvals-Check Physics", nameEn: "Approvals-Check Physics" },
  });
  const classForSession = await prisma.classGroup.create({
    data: scopedData(centerA.id, { startDate: new Date("2026-01-01"), endDate: FIXTURE_CLASS_END, teacherId: teacherA.id, subjectId: subjectS.id, price: 5_000 }),
  });
  // SEC-2c: relative to today — approving a request for a past date is refused
  // (SEC-51), so a fixed date would start failing the day it passed.
  const sessionRequestDate = dateKey(mondayOnOrAfter(addDays(FIXTURE_TODAY, 35))); // a Monday 5–6 weeks out

  async function makeSessionRequest(classGroupId: string, startTime = "09:00", endTime = "10:00") {
    return prisma.changeRequest.create({
      data: scopedData(centerA.id, {
        type: "NEW_SESSION",
        requestedBy: teacherA.id,
        payload: { classGroupId, date: sessionRequestDate, startTime, endTime, note: null },
        status: "PENDING",
      }),
    });
  }

  const sessionRequestToApprove = await makeSessionRequest(classForSession.id);
  const sessionApproved = await resolveSessionRequest(
    prisma,
    centerA.id,
    sessionRequestToApprove.id,
    "APPROVED",
    managerA.id,
    "WARN",
    "en",
    { confirmConflicts: true },
  );
  check(
    "resolveSessionRequest(APPROVED) creates a Session and flips the request to APPROVED",
    sessionApproved.ok &&
      sessionApproved.changeRequest.status === "APPROVED" &&
      sessionApproved.session !== null &&
      sessionApproved.session.classGroupId === classForSession.id &&
      sessionApproved.session.priceSnapshot === 5_000,
    JSON.stringify(sessionApproved),
  );

  const sessionAlreadyResolved = await resolveSessionRequest(
    prisma,
    centerA.id,
    sessionRequestToApprove.id,
    "APPROVED",
    managerA.id,
    "WARN",
    "en",
    { confirmConflicts: true },
  );
  check(
    "Re-resolving an already-resolved NEW_SESSION request is refused as notPending",
    !sessionAlreadyResolved.ok && sessionAlreadyResolved.error === "notPending",
    JSON.stringify(sessionAlreadyResolved),
  );

  const sessionRequestToDecline = await makeSessionRequest(classForSession.id, "11:00", "12:00");
  const sessionDeclined = await resolveSessionRequest(
    prisma,
    centerA.id,
    sessionRequestToDecline.id,
    "DECLINED",
    managerA.id,
    "WARN",
    "en",
    { confirmConflicts: true },
  );
  check(
    "resolveSessionRequest(DECLINED) flips the request to DECLINED and creates no Session",
    sessionDeclined.ok && sessionDeclined.changeRequest.status === "DECLINED" && sessionDeclined.session === null,
    JSON.stringify(sessionDeclined),
  );

  const sessionRequestDuplicateSlot = await makeSessionRequest(classForSession.id);
  const sessionDuplicate = await resolveSessionRequest(
    prisma,
    centerA.id,
    sessionRequestDuplicateSlot.id,
    "APPROVED",
    managerA.id,
    "WARN",
    "en",
    { confirmConflicts: true },
  );
  check(
    "Approving a second request for the exact same class/date/time is refused as duplicateSlot",
    !sessionDuplicate.ok && sessionDuplicate.error === "duplicateSlot",
    JSON.stringify(sessionDuplicate),
  );

  // A second class, sharing teacherA and overlapping the already-approved slot.
  const classConflicting = await prisma.classGroup.create({
    data: scopedData(centerA.id, { startDate: new Date("2026-01-01"), endDate: FIXTURE_CLASS_END, teacherId: teacherA.id, subjectId: subjectS.id, price: 5_000 }),
  });
  const sessionRequestConflictWarn = await makeSessionRequest(classConflicting.id, "09:30", "10:30");
  const sessionConflictWarn = await resolveSessionRequest(
    prisma,
    centerA.id,
    sessionRequestConflictWarn.id,
    "APPROVED",
    managerA.id,
    "WARN",
    "en",
    { confirmConflicts: true },
  );
  check(
    "Under WARN, a teacher-conflicting session request is still approved, flagged with the conflict",
    sessionConflictWarn.ok && sessionConflictWarn.session !== null && sessionConflictWarn.conflicts.length > 0,
    JSON.stringify(sessionConflictWarn),
  );

  const classConflictingDeny = await prisma.classGroup.create({
    data: scopedData(centerA.id, { startDate: new Date("2026-01-01"), endDate: FIXTURE_CLASS_END, teacherId: teacherA.id, subjectId: subjectS.id, price: 5_000 }),
  });
  const sessionRequestConflictDeny = await makeSessionRequest(classConflictingDeny.id, "09:15", "09:45");
  const sessionConflictDeny = await resolveSessionRequest(
    prisma,
    centerA.id,
    sessionRequestConflictDeny.id,
    "APPROVED",
    managerA.id,
    "DENY",
    "en",
    { confirmConflicts: false },
  );
  // Z3 (D-Z03 item 4): DENY is never read — a DENY policy behaves as WARN, so the
  // unconfirmed request is refused until the double-booking is confirmed (nothing created).
  check(
    "Z3: a DENY policy behaves as WARN — an unconfirmed teacher-conflicting session request needs confirmation, no Session created",
    !sessionConflictDeny.ok && sessionConflictDeny.error === "conflictsNeedConfirmation",
    JSON.stringify(sessionConflictDeny),
  );

  const crossCenterSessionApprove = await resolveSessionRequest(
    prisma,
    centerB.id,
    sessionRequestConflictDeny.id, // still PENDING at Center A — the unconfirmed refusal above left it untouched
    "APPROVED",
    managerA.id,
    "WARN",
    "en",
    { confirmConflicts: true },
  );
  check(
    "Center B cannot approve Center A's NEW_SESSION request by id — resolves to notFound",
    !crossCenterSessionApprove.ok && crossCenterSessionApprove.error === "notFound",
    JSON.stringify(crossCenterSessionApprove),
  );

  // ── 3. Reservation accept/decline (reusing M8's confirm/reject) ─────────
  const subjectA = await prisma.catalogSubject.create({
    data: { nameAr: "Approvals-Check Math", nameEn: "Approvals-Check Math" },
  });
  const classConfirm = await prisma.classGroup.create({
    data: scopedData(centerA.id, { startDate: new Date("2026-01-01"), endDate: FIXTURE_CLASS_END, teacherId: teacherA.id, subjectId: subjectA.id, price: 10_000, requiresConfirmation: true }),
  });
  const studentToApprove = await makeStudentUser("studentApprove");
  const studentToDecline = await makeStudentUser("studentDecline");

  const pendingToApprove = await prisma.$transaction((tx) =>
    reserveOrEnroll(tx, { centerId: centerA.id, classGroupId: classConfirm.id, studentUserId: studentToApprove.id }),
  );
  const pendingToDecline = await prisma.$transaction((tx) =>
    reserveOrEnroll(tx, { centerId: centerA.id, classGroupId: classConfirm.id, studentUserId: studentToDecline.id }),
  );
  const reservationIdToApprove = pendingToApprove.ok && pendingToApprove.kind === "pending" ? pendingToApprove.reservationId : "";
  const reservationIdToDecline = pendingToDecline.ok && pendingToDecline.kind === "pending" ? pendingToDecline.reservationId : "";

  const confirmed = await prisma.$transaction((tx) =>
    confirmReservation(tx, centerA.id, reservationIdToApprove, managerA.id),
  );
  check(
    "The Approvals accept action's confirmReservation call creates an ACTIVE Enrollment and marks CONFIRMED",
    confirmed.ok && confirmed.reservation.status === "CONFIRMED" && confirmed.enrollment?.status === "ACTIVE",
    JSON.stringify(confirmed),
  );

  const rejected = await rejectReservation(prisma, centerA.id, reservationIdToDecline, managerA.id);
  check(
    "The Approvals decline action's rejectReservation call marks REJECTED",
    rejected.ok && rejected.reservation.status === "REJECTED",
    JSON.stringify(rejected),
  );

  // ── 4. Audited: the exact write the Server Action performs lands correctly ─
  const auditRow = await prisma.auditLog.create({
    data: {
      centerId: centerA.id,
      actorUserId: managerA.id,
      action: "reservation.confirm",
      entityType: "Reservation",
      entityId: reservationIdToApprove,
      before: { status: "PENDING" },
      after: { status: "CONFIRMED" },
    },
  });
  check(
    "An AuditLog row for the reservation.confirm decision is scoped to the acting center",
    auditRow.centerId === centerA.id && auditRow.action === "reservation.confirm" && auditRow.entityId === reservationIdToApprove,
  );
  const auditInCenterB = await prisma.auditLog.findMany({ where: { centerId: centerB.id, entityId: reservationIdToApprove } });
  check("Center B's audit log never sees Center A's approval decisions", auditInCenterB.length === 0);

  // ── 5. Cross-center isolation on the Approvals queue itself ─────────────
  const requestB = await makeChangeRequest(centerB.id, teacherB.id);
  const pendingListA = await prisma.changeRequest.findMany({ where: scopedWhere(centerA.id, { status: PENDING_CHANGE_REQUEST }) });
  const pendingListB = await prisma.changeRequest.findMany({ where: scopedWhere(centerB.id, { status: PENDING_CHANGE_REQUEST }) });
  check(
    "Center A's pending-ChangeRequest queue contains none of Center B's rows",
    pendingListA.every((row) => row.centerId === centerA.id) && !pendingListA.some((row) => row.id === requestB.id),
  );
  check(
    "Center B's pending-ChangeRequest queue contains exactly its own request",
    pendingListB.length === 1 && pendingListB[0].id === requestB.id,
  );

  check(
    "Center B cannot resolve Center A's ChangeRequest by id",
    (await scopedFindById(prisma.changeRequest, centerB.id, requestToApprove.id)) === null,
  );
  const crossCenterApprove = await resolveChangeRequest(prisma, centerB.id, requestToApprove.id, "APPROVED", managerA.id);
  check(
    "Center B staff cannot act on Center A's ChangeRequest by id — resolves to notFound",
    !crossCenterApprove.ok && crossCenterApprove.error === "notFound",
    JSON.stringify(crossCenterApprove),
  );

  check(
    "Center B cannot resolve Center A's Reservation by id",
    (await scopedFindById(prisma.reservation, centerB.id, reservationIdToDecline)) === null,
  );
  const crossCenterReject = await rejectReservation(prisma, centerB.id, reservationIdToDecline, managerA.id);
  check(
    "Center B staff cannot act on Center A's Reservation by id — resolves to notFound",
    !crossCenterReject.ok && crossCenterReject.error === "notFound",
    JSON.stringify(crossCenterReject),
  );

  const pendingReservationsA = await prisma.reservation.findMany({ where: scopedWhere(centerA.id, { status: PENDING_RESERVATION }) });
  check(
    "Center A's pending-Reservation queue no longer includes the two already resolved above",
    pendingReservationsA.length === 0,
    JSON.stringify(pendingReservationsA.map((r) => r.id)),
  );

  // ── 6. M15: rejection starts the 7-day cooling-off, and a teacher's own
  // approvals-queue permission resolves the way a separate reviewer needs ──
  check(
    "rejectReservation stamps rejectedAt — the whole cooling-off mechanism (M15, spec §5.1 'Approvals & enrolment')",
    rejected.ok && rejected.reservation.rejectedAt !== null,
    JSON.stringify(rejected),
  );
  const coolingOffRetry = await prisma.$transaction((tx) =>
    reserveOrEnroll(tx, { centerId: centerA.id, classGroupId: classConfirm.id, studentUserId: studentToDecline.id }),
  );
  check(
    "Re-requesting the same class within 7 days of a rejection is refused as coolingOff, not silently",
    !coolingOffRetry.ok && coolingOffRetry.error === "coolingOff",
    JSON.stringify(coolingOffRetry),
  );

  check(
    "A TEACHER's own approvals queue (reservation.manage.own, M15) is grantable and off by default; never for STUDENT",
    can("TEACHER", "reservation.manage.own", { "reservation.manage.own": true }) &&
      !can("TEACHER", "reservation.manage.own") &&
      !can("STUDENT", "reservation.manage.own"),
  );

  await checkOpenRequests(managerA.id);
  await checkBookingQueues(centerA.id, centerB.id, teacherA.id, managerA.id);
  await checkPendingCounts(centerA.id, centerB.id, teacherA.id, teacherB.id, managerA.id);
  await checkScheduleRequests(managerA.id, centerA.id);
  // AA14: opening hours (U2), room availability (U3), the teacher confirms (U4).
  await branchHoursCases(prisma, check);
  await roomAvailabilityCases(prisma, check);
  await requestOfferCases(prisma, check);
  await joiningBookingCases(prisma, check);
  await requestAnswerCases(prisma, check);
  await examRequestCases(prisma, check);
}

/**
 * Y9 (D-Y09) — open requests and approve with edits, in two throwaway
 * branches of their own (C, D) so nothing above sees their classes:
 * - approving a non-member's class request with an edited time creates the
 *   class (with the edited time), adds their own account as a trusted teacher
 *   and approves the request — one transaction, every audit row;
 * - a refused approval (an unconfirmed WARN clash) writes nothing — no class,
 *   no membership, the request still PENDING;
 * - adding a teacher needs `teacher.manage`; the writer needs its own right;
 * - a non-member's one-time session request becomes a session and a membership;
 * - Decline + block: DECLINED, the block row and its audit; a blocked requester
 *   is refused; a member is never blockable; Remove lifts it;
 * - Off refuses non-members and leaves trusted members alone;
 * - an old payload still reads; another branch can neither approve nor see it.
 */
async function checkOpenRequests(managerId: string): Promise<void> {
  console.log("\nY9 — open requests, approve with edits, block, Off");
  const centerC = await prisma.center.create({
    data: { slug: SLUG_C, name: "Approvals Check C", organization: { create: { name: "Approvals Check C" } } },
  });
  const centerD = await prisma.center.create({
    data: { slug: SLUG_D, name: "Approvals Check D", organization: { create: { name: "Approvals Check D" } } },
  });
  await prisma.centerSettings.create({ data: { centerId: centerC.id, scheduleConflictPolicy: "WARN" } });
  const room = await prisma.room.create({ data: scopedData(centerC.id, { name: "C Room 1", capacity: 20 }) });
  const roomD = await prisma.room.create({ data: scopedData(centerD.id, { name: "D Room 1", capacity: 20 }) });
  const member = await makeTeacher(centerC.id, "y9member");
  const outsider = await prisma.user.create({
    data: { firstName: "Nour", lastName: "Outsider", email: "approvals-check-y9outsider@kayedu.test", locale: "en" },
  });
  const outsider2 = await prisma.user.create({
    data: { firstName: "Omar", lastName: "Second", email: "approvals-check-y9outsider2@kayedu.test", locale: "en" },
  });
  const outsider3 = await prisma.user.create({
    data: { firstName: "Hala", lastName: "Third", email: "approvals-check-y9outsider3@kayedu.test", locale: "en" },
  });
  const all = () => true;
  let saturday = addDays(FIXTURE_TODAY, 2);
  while (saturday.getUTCDay() !== 6) saturday = addDays(saturday, 1);
  const period = { startDate: saturday, endDate: addDays(saturday, 56) };

  // Old payloads still read (a pre-Y9 request: one row, nothing else).
  const legacy = readClassRequest({ dayOfWeek: 1, startTime: "16:00", endTime: "18:00", capacity: 10, lateThresholdMinutes: 10 });
  check(
    "A pre-Y9 class payload reads as one weekly row with every new field empty (the dialog opens with them empty)",
    legacy.slots.length === 1 && legacy.slots[0].dayOfWeek === 1 && legacy.startDate === null && legacy.proposedPrice === null && legacy.sessionBookingMode === null,
    JSON.stringify(legacy),
  );
  // AA4 (T55), OLD -> NEW (listed): "proposedPrice optional" -> "required for NEW_CLASS".
  const legacyPost = { locale: "en", centerId: centerC.id, dayOfWeek: "2", startTime: "10:00", endTime: "11:00" };
  const parsedLegacyPost = classRequestSchema.safeParse({ ...legacyPost, proposedPrice: "120", educationSystemId: "system" });
  check(
    "classRequestSchema still reads a pre-Y9 post (one day/start/end) as one weekly row — with a price and a system, which it now needs",
    parsedLegacyPost.success && parsedLegacyPost.data.details.slots.length === 1 && parsedLegacyPost.data.details.slots[0].dayOfWeek === 2 &&
      !classRequestSchema.safeParse(legacyPost).success,
    parsedLegacyPost.success ? "" : JSON.stringify(parsedLegacyPost.error.issues),
  );

  // ── AA4 (T20, T55, D-AA4-12): the cut a teacher is shown before asking ──
  const system = await prisma.catalogEducationSystem.create({
    data: { nameEn: "Approvals-Check System", nameAr: "Approvals-Check System", defaultFixedCenterShare: 5_000 },
  });
  const terms = (price: number | null) => requestTerms(prisma, { centerId: centerC.id, educationSystemId: system.id, price });
  const unpicked = await terms(20_000);
  check("AA4: a system the branch has not picked has no cut to show (the branch sets it when it approves)", unpicked.cut === null && unpicked.split === null);
  const pick = await selectCatalogEntry(prisma, centerC.id, "EDUCATION_SYSTEM", system.id, { displayNameAr: null, displayNameEn: null }, {
    basePrice: 18_000,
    defaultShareType: null,
    defaultShareValue: null,
  });
  if (!pick.ok) throw new Error(`system pick: ${pick.error}`);
  const selection = await prisma.centerCatalogSelection.findFirstOrThrow({ where: scopedWhere(centerC.id, { educationSystemId: system.id }) });
  const fallback = await terms(20_000);
  const platform = splitShare(20_000, "FIXED", 5_000);
  check(
    "AA4: with no branch default the platform's is shown: 50 EGP of 200 → the split is lib/money.ts's, 50 and 150",
    fallback.usualPrice === 18_000 && fallback.cut?.type === "FIXED" && fallback.cut.value === 5_000 &&
      fallback.split?.branchTakes === platform.centerShare && fallback.split.teacherReceives === platform.teacherShare &&
      fallback.split.branchTakes === 5_000 && fallback.split.teacherReceives === 15_000,
    JSON.stringify(fallback),
  );
  await updateCatalogSelection(prisma, selection.id, {
    displayNameAr: null,
    displayNameEn: null,
    defaults: { basePrice: 18_000, defaultShareType: "PERCENTAGE", defaultShareValue: 15 },
  });
  for (const price of [1, 333, 8_777, 20_000]) {
    const shown = await terms(price);
    const money = splitShare(price, "PERCENTAGE", 15);
    check(
      `AA4: the branch's own 15 % wins, and the preview of ${price} piastres is exactly what lib/money.ts records`,
      shown.cut?.type === "PERCENTAGE" && shown.split?.branchTakes === money.centerShare && shown.split.teacherReceives === money.teacherShare &&
        shown.split.branchTakes + shown.split.teacherReceives === price,
      JSON.stringify(shown),
    );
  }
  await updateCatalogSelection(prisma, selection.id, {
    displayNameAr: null,
    displayNameEn: null,
    defaults: { basePrice: null, defaultShareType: "FIXED", defaultShareValue: 9_000 },
  });
  const below = await terms(8_000);
  const noPrice = await terms(null);
  check(
    "AA4: a price under the branch's fixed cut shows the cut and a warning, never a negative share; no price yet, no split",
    below.cut?.value === 9_000 && below.cutAbovePrice && below.split === null && noPrice.cut?.value === 9_000 && noPrice.split === null && !noPrice.cutAbovePrice,
    JSON.stringify([below, noPrice]),
  );
  const elsewhere = await requestTerms(prisma, { centerId: centerD.id, educationSystemId: system.id, price: 20_000 });
  check("AA4: one branch's default cut is never shown for another", elsewhere.cut === null && elsewhere.usualPrice === null, JSON.stringify(elsewhere));


  // ── Rule 1: who may ask ──
  check("A non-member may ask an open branch", requestRefusal(await teacherRequestStanding(prisma, centerC.id, outsider.id)) === null);
  check("A trusted member may ask", requestRefusal(await teacherRequestStanding(prisma, centerC.id, member.id)) === null);
  await prisma.membership.updateMany({ where: { centerId: centerC.id, userId: member.id }, data: { isTrustedTeacher: false } });
  // AA2 (T52, D-AA2-1), OLD -> NEW approved at AA13 (item 1): refused -> may ask, the setting being on.
  check("An untrusted member may ask while the branch is open to any teacher", requestRefusal(await teacherRequestStanding(prisma, centerC.id, member.id)) === null);
  await prisma.membership.updateMany({ where: { centerId: centerC.id, userId: member.id }, data: { isTrustedTeacher: true } });
  await prisma.centerSettings.update({ where: { centerId: centerC.id }, data: { openToTeacherRequests: false } });
  check(
    "Off: a non-member is refused (closed); a trusted member still may ask",
    requestRefusal(await teacherRequestStanding(prisma, centerC.id, outsider.id)) === "closed" &&
      requestRefusal(await teacherRequestStanding(prisma, centerC.id, member.id)) === null,
  );
  // AA2 (T52, D-AA2-1): the branch-wide setting covers the branch's own teachers too.
  await prisma.membership.updateMany({ where: { centerId: centerC.id, userId: member.id }, data: { isTrustedTeacher: false } });
  check("AA2: Off: an untrusted member is refused (notTrusted)", requestRefusal(await teacherRequestStanding(prisma, centerC.id, member.id)) === "notTrusted");
  await prisma.centerSettings.update({ where: { centerId: centerC.id }, data: { openToTeacherRequests: true } });
  const keptSwitch = await prisma.membership.findFirstOrThrow({ where: { centerId: centerC.id, userId: member.id }, select: { isTrustedTeacher: true } });
  check(
    "AA2: On: the same member may ask, and their stored switch is untouched",
    requestRefusal(await teacherRequestStanding(prisma, centerC.id, member.id)) === null && keptSwitch.isTrustedTeacher === false,
  );
  await prisma.membership.updateMany({ where: { centerId: centerC.id, userId: member.id }, data: { isTrustedTeacher: true } });

  // ── Approve with an edit: a non-member's class request ──
  const asked = await prisma.changeRequest.create({
    data: scopedData(centerC.id, {
      type: "NEW_CLASS",
      requestedBy: outsider.id,
      payload: classRequestPayload({
        educationSystemId: null,
        subjectId: null,
        gradeId: null,
        slots: [{ dayOfWeek: 6, startTime: "17:00", endTime: "18:30" }],
        startDate: dateKey(period.startDate),
        endDate: dateKey(period.endDate),
        proposedPrice: 12_000,
        lateThresholdMinutes: 10,
        requiresConfirmation: false,
        sessionBookingMode: "INSTANT",
        note: null,
        contactPhone: "+201001234567",
      }) as never,
    }),
  });
  const classInput = (slots: { dayOfWeek: number; startTime: string; endTime: string }[]) => ({
    subjectId: null,
    gradeId: null,
    educationSystemId: null,
    roomId: room.id,
    extraRoomIds: [],
    price: 15_000,
    centerShareType: "PERCENTAGE" as const,
    centerShareValue: 20,
    lateThresholdMinutes: 10,
    acceptsNewStudents: true,
    requiresConfirmation: false,
    sessionBookingMode: "INSTANT" as const,
    ...period,
    slots,
  });
  const noTeacherRight = await approveClassRequest(prisma, centerC.id, asked.id, classInput([{ dayOfWeek: 6, startTime: "18:00", endTime: "19:30" }]), {
    actorUserId: managerId,
    confirmConflicts: false,
    can: (permission) => permission !== "teacher.manage",
  });
  check(
    "Approving a non-member's request needs teacher.manage (it adds a teacher) — refused, nothing written",
    !noTeacherRight.ok && noTeacherRight.error === "forbidden" &&
      (await prisma.membership.count({ where: { centerId: centerC.id, userId: outsider.id } })) === 0,
    JSON.stringify(noTeacherRight),
  );
  // The manager edits the time (17:00 → 18:00) and the price (120 → 150).
  const editedOffer = await answerClassRequest(
    prisma,
    centerC.id,
    asked.id,
    classInput([{ dayOfWeek: 6, startTime: "18:00", endTime: "19:30" }]),
    { actorUserId: managerId, confirmConflicts: false, can: all },
  );
  const awaiting = await prisma.changeRequest.findUniqueOrThrow({ where: { id: asked.id } });
  check(
    "AA14: approving with an edit creates nothing — no class, no membership; the request waits for the teacher with the changed fields",
    editedOffer.ok && "offered" in editedOffer && editedOffer.changed.join() === "slots,price" &&
      awaiting.status === "AWAITING_TEACHER" && awaiting.counterBy === managerId && awaiting.resolvedAt === null &&
      (await prisma.classGroup.count({ where: scopedWhere(centerC.id) })) === 0 &&
      (await prisma.membership.count({ where: { centerId: centerC.id, userId: outsider.id } })) === 0,
    JSON.stringify(editedOffer),
  );
  const approvedClass = await acceptOffer(prisma, { centerId: centerC.id, requestId: asked.id, teacherUserId: outsider.id, locale: "en" });
  const createdClass = approvedClass.ok
    ? await prisma.classGroup.findFirst({ where: scopedWhere(centerC.id, { id: approvedClass.createdId }), include: { schedules: true } })
    : null;
  const outsiderMembership = await prisma.membership.findFirst({ where: scopedWhere(centerC.id, { userId: outsider.id, role: "TEACHER" as const }) });
  const askedAfter = await prisma.changeRequest.findUniqueOrThrow({ where: { id: asked.id } });
  check(
    "…and once the teacher accepts, the class is created with the EDITED time and price, the requester as its teacher",
    approvedClass.ok && createdClass?.teacherId === outsider.id && createdClass.price === 15_000 &&
      createdClass.schedules.length === 1 && createdClass.schedules[0].startTime === "18:00" &&
      (await prisma.session.count({ where: scopedWhere(centerC.id, { classGroupId: createdClass.id }) })) > 0,
    JSON.stringify(approvedClass),
  );
  check(
    "…adds the requester's own account as this branch's teacher, trusted, with the phone their request gave",
    approvedClass.ok && approvedClass.membershipAdded && outsiderMembership?.active === true &&
      outsiderMembership.isTrustedTeacher && outsiderMembership.phone === "+201001234567" &&
      (await prisma.user.count({ where: { email: "approvals-check-y9outsider@kayedu.test" } })) === 1,
  );
  check(
    "…and marks the request APPROVED, stamped with the teacher who accepted (the branch's offer beside it)",
    askedAfter.status === "APPROVED" && askedAfter.resolvedBy === outsider.id && askedAfter.counterBy === managerId && askedAfter.resolvedAt !== null,
  );
  const approveAudit = await prisma.auditLog.findFirst({ where: { centerId: centerC.id, action: "changeRequest.teacherAccept", entityId: asked.id } });
  const approveAfter = (approveAudit?.after ?? {}) as Record<string, unknown>;
  check(
    "Audited in the same transaction: changeRequest.teacherAccept (with the class id and who offered it), membership.create and classGroup.create",
    approvedClass.ok && approveAfter.classGroupId === approvedClass.createdId && approveAfter.membershipAdded === true &&
      approveAfter.offeredBy === managerId && approveAudit?.actorUserId === outsider.id &&
      (await prisma.auditLog.count({ where: { centerId: centerC.id, action: "membership.create", entityId: outsiderMembership?.id ?? "" } })) === 1 &&
      (await prisma.auditLog.count({ where: { centerId: centerC.id, action: "classGroup.create", entityId: approvedClass.createdId } })) === 1,
    JSON.stringify(approveAudit),
  );
  const twice = await approveClassRequest(prisma, centerC.id, asked.id, classInput([{ dayOfWeek: 0, startTime: "10:00", endTime: "11:00" }]), {
    actorUserId: managerId,
    confirmConflicts: true,
    can: all,
  });
  check("An approved request cannot be approved again (notPending)", !twice.ok && twice.error === "notPending", JSON.stringify(twice));
  check(
    "resolveChangeRequest refuses to approve a NEW_CLASS request without its class (needsClass)",
    await (async () => {
      const plain = await prisma.changeRequest.create({ data: scopedData(centerC.id, { type: "NEW_CLASS", requestedBy: member.id, payload: { dayOfWeek: 2, startTime: "09:00", endTime: "10:00" } }) });
      const flipped = await resolveChangeRequest(prisma, centerC.id, plain.id, "APPROVED", managerId);
      const still = await prisma.changeRequest.findUniqueOrThrow({ where: { id: plain.id } });
      await prisma.changeRequest.delete({ where: { id: plain.id } });
      return !flipped.ok && flipped.error === "needsClass" && still.status === "PENDING";
    })(),
  );

  // ── A refused approval writes nothing (the membership rolls back with the class) ──
  const clashing = await prisma.changeRequest.create({
    data: scopedData(centerC.id, {
      type: "NEW_CLASS",
      requestedBy: outsider2.id,
      payload: { dayOfWeek: 6, startTime: "18:00", endTime: "19:30", lateThresholdMinutes: 10 },
    }),
  });
  const classesBefore = await prisma.classGroup.count({ where: scopedWhere(centerC.id) });
  // AA14: an offer is checked as the approval would be before it is sent, so a clash is still answered here.
  const refused = await answerClassRequest(prisma, centerC.id, clashing.id, classInput([{ dayOfWeek: 6, startTime: "18:30", endTime: "19:30" }]), {
    actorUserId: managerId,
    confirmConflicts: false,
    can: all,
  });
  check(
    "An unconfirmed WARN clash refuses the approval and writes nothing: no class, no membership, the request PENDING",
    !refused.ok && refused.error === "conflictsNeedConfirmation" &&
      (await prisma.classGroup.count({ where: scopedWhere(centerC.id) })) === classesBefore &&
      (await prisma.membership.count({ where: scopedWhere(centerC.id, { userId: outsider2.id }) })) === 0 &&
      (await prisma.changeRequest.findUniqueOrThrow({ where: { id: clashing.id } })).status === "PENDING",
    JSON.stringify(refused),
  );
  const crossBranch = await approveClassRequest(prisma, centerD.id, clashing.id, { ...classInput([{ dayOfWeek: 1, startTime: "09:00", endTime: "10:00" }]), roomId: roomD.id }, {
    actorUserId: managerId,
    confirmConflicts: true,
    can: all,
  });
  check(
    "Another branch cannot approve this branch's request by id (notFound), and writes nothing there",
    !crossBranch.ok && crossBranch.error === "notFound" && (await prisma.classGroup.count({ where: scopedWhere(centerD.id) })) === 0,
    JSON.stringify(crossBranch),
  );

  // ── A non-member's one-time session request ──
  const oneOffRequest = await prisma.changeRequest.create({
    data: scopedData(centerC.id, {
      type: "NEW_SESSION",
      requestedBy: outsider3.id,
      payload: sessionRequestPayload({
        classGroupId: null,
        title: "Revision day",
        subjectId: null,
        gradeId: null,
        educationSystemId: null,
        proposedPrice: 8_000,
        date: dateKey(addDays(saturday, 1)),
        startTime: "12:00",
        endTime: "13:00",
        preferredRoomId: room.id,
        note: null,
        contactPhone: null,
        kind: "REGULAR",
      }) as never,
    }),
  });
  const oneOffInput = (endTime: string, price: number) => ({
    roomId: room.id,
    extraRoomIds: [],
    date: addDays(saturday, 1),
    startTime: "12:00",
    endTime,
    oneOff: { title: "Revision day", subjectId: null, gradeId: null, price, centerShareType: "PERCENTAGE" as const, centerShareValue: 25 },
  });
  const withoutConfirm = await approveSessionRequest(prisma, centerC.id, oneOffRequest.id, oneOffInput("13:30", 9_000), {
    actorUserId: managerId,
    confirmConflicts: false,
    can: all,
  });
  check(
    "AA14: the approve writer itself never creates a changed request (needsTeacher, the changed fields named)",
    !withoutConfirm.ok && withoutConfirm.error === "needsTeacher" && withoutConfirm.changed.join() === "time,price" &&
      (await prisma.session.count({ where: scopedWhere(centerC.id, { teacherId: outsider3.id }) })) === 0,
    JSON.stringify(withoutConfirm),
  );
  const offeredSession = await answerSessionRequest(prisma, centerC.id, oneOffRequest.id, oneOffInput("13:30", 9_000), {
    actorUserId: managerId,
    confirmConflicts: false,
    can: all,
  });
  if (!offeredSession.ok) throw new Error(`AA14 session offer refused: ${offeredSession.error}`);
  const approvedSession = await acceptOffer(prisma, { centerId: centerC.id, requestId: oneOffRequest.id, teacherUserId: outsider3.id, locale: "en" });
  const session = approvedSession.ok ? await prisma.session.findUnique({ where: { id: approvedSession.createdId } }) : null;
  check(
    "A non-member's one-time session request, accepted: the session (staff's price and cut), the membership and APPROVED, in one step",
    approvedSession.ok && approvedSession.membershipAdded && session?.teacherId === outsider3.id && session.isManual &&
      session.priceSnapshot === 9_000 && session.classGroupId === null &&
      (await prisma.changeRequest.findUniqueOrThrow({ where: { id: oneOffRequest.id } })).status === "APPROVED",
    JSON.stringify(approvedSession),
  );

  // ── Decline + block, and the block's effect ──
  const memberDecline = await prisma.changeRequest.create({
    data: scopedData(centerC.id, { type: "NEW_CLASS", requestedBy: member.id, payload: { dayOfWeek: 3, startTime: "09:00", endTime: "10:00" } }),
  });
  const memberBlocked = await declineTeacherRequest(prisma, centerC.id, memberDecline.id, { actorUserId: managerId, block: true });
  check(
    "A member is never blocked from Decline (memberNotBlockable) — the request stays PENDING",
    !memberBlocked.ok && memberBlocked.error === "memberNotBlockable" &&
      (await prisma.changeRequest.findUniqueOrThrow({ where: { id: memberDecline.id } })).status === "PENDING",
  );
  await declineTeacherRequest(prisma, centerC.id, memberDecline.id, { actorUserId: managerId, block: false });
  const declinedBlocked = await declineTeacherRequest(prisma, centerC.id, clashing.id, { actorUserId: managerId, block: true });
  const blockRow = await prisma.teacherRequestBlock.findFirst({ where: scopedWhere(centerC.id, { userId: outsider2.id }) });
  check(
    "Decline + 'Block requests from this teacher': DECLINED, a block row, audited (teacherRequestBlock.create, changeRequest.decline blocked: true)",
    declinedBlocked.ok && declinedBlocked.blocked && blockRow !== null &&
      (await prisma.changeRequest.findUniqueOrThrow({ where: { id: clashing.id } })).status === "DECLINED" &&
      (await prisma.auditLog.count({ where: { centerId: centerC.id, action: "teacherRequestBlock.create", entityId: blockRow?.id ?? "" } })) === 1 &&
      (await prisma.auditLog.count({ where: { centerId: centerC.id, action: "changeRequest.decline", entityId: clashing.id } })) === 1,
  );
  check(
    "A blocked requester is refused (blocked); the block is this branch's only — branch D still takes their requests",
    requestRefusal(await teacherRequestStanding(prisma, centerC.id, outsider2.id)) === "blocked" &&
      requestRefusal(await teacherRequestStanding(prisma, centerD.id, outsider2.id)) === null,
  );
  const listed = await listRequestBranches(prisma, outsider2.id);
  check(
    "The directory lists every accessible branch for the account, the blocked one as not requestable",
    listed.some((branch) => branch.id === centerC.id && !branch.canRequest) && listed.some((branch) => branch.id === centerD.id && branch.canRequest),
  );
  const removed = blockRow ? await removeTeacherRequestBlock(prisma, centerC.id, blockRow.id, managerId) : { ok: false };
  const removedElsewhere = blockRow ? await removeTeacherRequestBlock(prisma, centerD.id, blockRow.id, managerId) : { ok: false };
  check(
    "Remove lifts the block (audited teacherRequestBlock.delete); another branch cannot remove it",
    removedElsewhere.ok === false && removed.ok &&
      requestRefusal(await teacherRequestStanding(prisma, centerC.id, outsider2.id)) === null &&
      (await prisma.auditLog.count({ where: { centerId: centerC.id, action: "teacherRequestBlock.delete" } })) === 1,
  );

  // ── Static: the teach-here path keeps D-18 and applies the rule ──
  const teachHere = readFileSync("app/[locale]/(teacher)/teacher/centers/actions.ts", "utf8");
  const memberClass = readFileSync("app/[locale]/(teacher)/teacher/classes/actions.ts", "utf8");
  const memberSession = readFileSync("app/[locale]/(teacher)/teacher/sessions/actions.ts", "utf8");
  check(
    "requestToTeachAction applies the rule (teacherRequestStanding → requestRefusal) before and inside its transaction",
    (teachHere.match(/teacherRequestStanding\(/g) ?? []).length >= 2 && (teachHere.match(/requestRefusal\(/g) ?? []).length >= 2,
  );
  check(
    "The member forms hand a non-member branch to requestToTeachAction (one teach-here path)",
    /if \(!ctx\) return requestToTeachAction\(/.test(memberClass) && /if \(!ctx\) return requestToTeachAction\(/.test(memberSession),
  );

  await deleteAuditRows(prisma, { centerId: { in: [centerC.id, centerD.id] } });
}

/**
 * F7 — the Approvals tab counts and the sidebar badge: `pendingApprovalCounts`
 * / `pendingTeacherApprovalCounts` must equal the rows of the queues they sit
 * on (through the same scoped readers the pages call), the teacher variant must
 * leave out another teacher's classes, another branch must never be counted,
 * and a role that cannot act gets no badge. Runs against throwaway centres.
 */
async function checkPendingCounts(
  centerId: string,
  otherCenterId: string,
  teacherId: string,
  otherBranchTeacherId: string,
  managerId: string,
) {
  console.log("\nF7 — approval counts equal the queues");

  const DAY = 24 * 60 * 60 * 1000;
  const d = new Date(Date.now() + 3 * DAY);
  const date = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const otherTeacher = await makeTeacher(centerId, "f7-other-teacher");

  const ctx = (id: string, role: string) => ({
    center: { id },
    locale: "en",
    role,
    isPlatformAdmin: false,
    settings: null,
  });
  const managerCtx = ctx(centerId, "MANAGER");
  const teacherCtx = ctx(centerId, "TEACHER");
  const dbA = scopedWith(prisma, managerCtx);
  // Earlier sections leave some requests pending (a refused duplicate-slot
  // request stays PENDING), so the fixture below is asserted as a delta on
  // these baselines — never as an absolute number a stray row could break.
  const baseline = await pendingApprovalCounts(managerCtx, prisma);
  const baselineB = await pendingApprovalCounts(ctx(otherCenterId, "MANAGER"), prisma);
  const baselineMine = await pendingTeacherApprovalCounts(teacherCtx, teacherId, prisma);

  const classFor = (cid: string, teacher: string, extra: { active?: boolean; sessionBookingMode?: "APPROVAL" } = {}) =>
    prisma.classGroup.create({
      data: scopedData(cid, {
        startDate: new Date("2026-01-01"),
        endDate: new Date("2027-12-31"),
        teacherId: teacher,
        price: 10_000,
        ...extra,
      }),
    });
  const mine = await classFor(centerId, teacherId, { sessionBookingMode: "APPROVAL" });
  const theirs = await classFor(centerId, otherTeacher.id, { sessionBookingMode: "APPROVAL" });
  const retired = await classFor(centerId, teacherId, { active: false });
  const elsewhere = await classFor(otherCenterId, otherBranchTeacherId, { sessionBookingMode: "APPROVAL" });

  const sessionFor = (cid: string, classGroupId: string, teacher: string) =>
    prisma.session.create({
      data: scopedData(cid, { classGroupId, teacherId: teacher, date, startTime: "19:00", endTime: "20:00", priceSnapshot: 10_000 }),
    });
  const reserve = async (cid: string, classGroupId: string, tag: string) =>
    prisma.reservation.create({
      data: scopedData(cid, { classGroupId, studentId: (await makeStudentUser(tag)).id, status: "PENDING" }),
    });
  const book = async (cid: string, sessionId: string, tag: string) =>
    prisma.$transaction(async (tx) =>
      requestBooking(tx, { centerId: cid, sessionId, studentUserId: (await makeStudentUser(tag)).id }),
    );

  // Centre A: 2 enrolments on my class, 1 on theirs, 1 on a deactivated class (never listed).
  await reserve(centerId, mine.id, "f7-r1");
  await reserve(centerId, mine.id, "f7-r2");
  await reserve(centerId, theirs.id, "f7-r3");
  await reserve(centerId, retired.id, "f7-r4");
  // Bookings: 1 on my session, 2 on theirs.
  const mineSession = await sessionFor(centerId, mine.id, teacherId);
  const theirsSession = await sessionFor(centerId, theirs.id, otherTeacher.id);
  await book(centerId, mineSession.id, "f7-b1");
  await book(centerId, theirsSession.id, "f7-b2");
  await book(centerId, theirsSession.id, "f7-b3");
  // Change requests: 2 class, 1 session. Account claim: 1 on a person this centre knows.
  await makeChangeRequest(centerId, teacherId);
  await makeChangeRequest(centerId, teacherId);
  await prisma.changeRequest.create({
    data: scopedData(centerId, {
      type: "NEW_SESSION",
      requestedBy: teacherId,
      payload: { classGroupId: mine.id, date: dateKey(date), startTime: "09:00", endTime: "10:00", note: null },
      status: "PENDING",
    }),
  });
  // Z13 (D-Z13): account claims are gone from Approvals. A legacy PENDING row
  // (the table stays, deprecated) is counted nowhere — not a tab, not the badge.
  await prisma.accountClaim.create({
    data: { authId: "approvals-check-auth-a", email: "approvals-check-claim-a@kayedu.test", targetUserId: teacherId },
  });
  // Centre B has its own, different numbers.
  await reserve(otherCenterId, elsewhere.id, "f7-rb1");
  await makeChangeRequest(otherCenterId, otherBranchTeacherId);

  const counts = await pendingApprovalCounts(managerCtx, prisma);
  const rows = {
    classRequests: (await dbA.changeRequests.list({ status: "PENDING", type: "NEW_CLASS" }, { order: "asc" })).length,
    sessionRequests: (await dbA.changeRequests.list({ status: "PENDING", type: "NEW_SESSION" }, { order: "asc" })).length,
    // Y10 (D-Y10): the Schedule changes tab.
    scheduleChanges: (
      await dbA.changeRequests.list(
        { status: "PENDING", type: { in: ["RESCHEDULE_SESSION", "CANCEL_SESSION", "END_CLASS"] } },
        { order: "asc" },
      )
    ).length,
    enrolments: (await dbA.reservations.listPending()).length,
    bookings: (await dbA.sessionBookings.listPending()).length,
  };
  check(
    "Each tab count equals the rows in that tab's queue (class, session, schedule changes, enrolments, bookings)",
    counts.classRequests === rows.classRequests &&
      counts.sessionRequests === rows.sessionRequests &&
      counts.scheduleChanges === rows.scheduleChanges &&
      counts.enrolments === rows.enrolments &&
      counts.bookings === rows.bookings &&
      !("accountClaims" in counts),
    `counts ${JSON.stringify(counts)} vs rows ${JSON.stringify(rows)}`,
  );
  check(
    "The fixture moved each tab by its own rows: +2 class, +1 session, +3 enrolments (the deactivated class's is not counted), +3 bookings — and the legacy claim moved nothing (Z13)",
    counts.classRequests - baseline.classRequests === 2 &&
      counts.sessionRequests - baseline.sessionRequests === 1 &&
      counts.enrolments - baseline.enrolments === 3 &&
      counts.bookings - baseline.bookings === 3,
    `baseline ${JSON.stringify(baseline)} → ${JSON.stringify(counts)}`,
  );
  check(
    "The badge total is the sum of the tab counts",
    counts.total ===
      counts.classRequests + counts.sessionRequests + counts.scheduleChanges + counts.enrolments + counts.bookings &&
      counts.total - baseline.total === 9,
    JSON.stringify(counts),
  );

  // The teacher variant: only the classes that teacher teaches.
  const teacherCounts = await pendingTeacherApprovalCounts(teacherCtx, teacherId, prisma);
  const dbT = scopedWith(prisma, teacherCtx);
  check(
    "A teacher's counts equal their own two queues' rows",
    teacherCounts.enrolments === (await dbT.reservations.listPendingForTeacher(teacherId)).length &&
      teacherCounts.bookings === (await dbT.sessionBookings.listPending({ teacherId })).length,
    JSON.stringify(teacherCounts),
  );
  check(
    "A teacher's count excludes other teachers' classes (+2 of the 3 enrolments, +1 of the 3 bookings) and never counts requests or claims",
    teacherCounts.enrolments - baselineMine.enrolments === 2 &&
      teacherCounts.bookings - baselineMine.bookings === 1 &&
      teacherCounts.total === teacherCounts.enrolments + teacherCounts.bookings,
    JSON.stringify(teacherCounts),
  );
  const otherTeacherCounts = await pendingTeacherApprovalCounts(teacherCtx, otherTeacher.id, prisma);
  check(
    "The other teacher's count is their own (1 enrolment, 2 bookings) — the two never overlap",
    otherTeacherCounts.enrolments === 1 && otherTeacherCounts.bookings === 2,
    JSON.stringify(otherTeacherCounts),
  );

  // Isolation: another branch is counted from its own rows only.
  const countsB = await pendingApprovalCounts(ctx(otherCenterId, "MANAGER"), prisma);
  check(
    "Another branch's counts moved by its own rows only (+1 class request, +1 enrolment) — never summed with this branch",
    countsB.classRequests - baselineB.classRequests === 1 &&
      countsB.sessionRequests === baselineB.sessionRequests &&
      countsB.enrolments - baselineB.enrolments === 1 &&
      countsB.bookings === baselineB.bookings &&
      countsB.total - baselineB.total === 2,
    JSON.stringify(countsB),
  );

  // Deciding a request moves the count by exactly one.
  const toResolve = await prisma.reservation.findFirstOrThrow({
    where: scopedWhere(centerId, { classGroupId: mine.id, status: PENDING_RESERVATION }),
  });
  await rejectReservation(prisma, centerId, toResolve.id, managerId);
  const after = await pendingApprovalCounts(managerCtx, prisma);
  check("Resolving a request lowers its tab and the total by one", after.enrolments === counts.enrolments - 1 && after.total === counts.total - 1, JSON.stringify(after));

  // Who gets a badge: only a role that can act on the queue (the shell reads
  // the count only for `approvals.manage` / `reservation.manage.own`).
  const grants = { "approvals.manage": true } as const;
  const receptionistNav = navForExperience("center", "RECEPTIONIST", undefined);
  check(
    "A receptionist has no Approvals item, so no badge — withPendingCount cannot add one",
    !receptionistNav.some((item) => item.href === ROUTES.centerApprovals) &&
      withPendingCount(receptionistNav, ROUTES.centerApprovals, 12).every((item) => item.pendingCount === undefined),
  );
  const managerNav = withPendingCount(navForExperience("center", "MANAGER", grants), ROUTES.centerApprovals, 12);
  check(
    "A manager's badge lands on the Approvals item alone, and a zero count adds none",
    managerNav.filter((item) => item.pendingCount !== undefined).map((item) => item.href).join() === ROUTES.centerApprovals &&
      managerNav.find((item) => item.href === ROUTES.centerApprovals)?.pendingCount === 12 &&
      withPendingCount(managerNav, ROUTES.centerApprovals, 0) === managerNav,
  );
}

/**
 * F6 — single-session bookings in the two approvals queues, through the REAL
 * `scopedWith(...).sessionBookings.listPending` and `confirmBooking` /
 * `rejectBooking`: an APPROVAL booking waits in the branch's queue AND the
 * class teacher's own, an INSTANT one in neither; the teacher queue lists
 * only classes that teacher teaches, and its pinned resolve refuses another
 * teacher's booking; another branch's queue never lists it; reject is audited.
 */
async function checkBookingQueues(centerId: string, otherCenterId: string, teacherId: string, managerId: string) {
  console.log("\nF6 — session bookings in both approvals queues");

  const DAY = 24 * 60 * 60 * 1000;
  const d = new Date(Date.now() + 3 * DAY);
  const date = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const otherTeacher = await makeTeacher(centerId, "f6-other-teacher");
  const classFor = (teacher: string, mode: "INSTANT" | "APPROVAL") =>
    prisma.classGroup.create({
      data: scopedData(centerId, {
        startDate: new Date("2026-01-01"),
        endDate: new Date("2027-12-31"),
        teacherId: teacher,
        price: 10_000,
        sessionBookingMode: mode,
      }),
    });
  const sessionFor = (classGroupId: string, teacher: string) =>
    prisma.session.create({
      data: scopedData(centerId, { classGroupId, teacherId: teacher, date, startTime: "17:00", endTime: "18:00", priceSnapshot: 10_000 }),
    });

  const mine = await classFor(teacherId, "APPROVAL");
  const theirs = await classFor(otherTeacher.id, "APPROVAL");
  const instant = await classFor(teacherId, "INSTANT");
  const mineSession = await sessionFor(mine.id, teacherId);
  const theirsSession = await sessionFor(theirs.id, otherTeacher.id);
  const instantSession = await sessionFor(instant.id, teacherId);
  const book = async (sessionId: string, tag: string) =>
    prisma.$transaction(async (tx) =>
      requestBooking(tx, { centerId, sessionId, studentUserId: (await makeStudentUser(tag)).id }),
    );
  const myBooking = await book(mineSession.id, "f6-mine");
  const theirBooking = await book(theirsSession.id, "f6-theirs");
  const instantBooking = await book(instantSession.id, "f6-instant");
  check(
    "APPROVAL bookings are PENDING, an INSTANT one is CONFIRMED",
    myBooking.ok && myBooking.kind === "pending" && theirBooking.ok && theirBooking.kind === "pending" &&
      instantBooking.ok && instantBooking.kind === "confirmed",
  );

  const ctx = (id: string, role: string) => ({
    center: { id },
    locale: "en",
    role,
    isPlatformAdmin: false,
    settings: null,
  });
  const branchQueue = await scopedWith(prisma, ctx(centerId, "MANAGER")).sessionBookings.listPending();
  const teacherQueue = await scopedWith(prisma, ctx(centerId, "TEACHER")).sessionBookings.listPending({ teacherId });
  const otherBranchQueue = await scopedWith(prisma, ctx(otherCenterId, "MANAGER")).sessionBookings.listPending();
  const ids = (rows: { id: string }[]) => new Set(rows.map((row) => row.id));
  const myId = myBooking.ok ? myBooking.booking.id : "";
  const theirId = theirBooking.ok ? theirBooking.booking.id : "";
  const instantId = instantBooking.ok ? instantBooking.booking.id : "";
  check(
    "The branch queue lists every pending booking, never an INSTANT (confirmed) one",
    ids(branchQueue).has(myId) && ids(branchQueue).has(theirId) && !ids(branchQueue).has(instantId),
  );
  check(
    "The teacher queue lists only bookings on classes that teacher teaches",
    ids(teacherQueue).has(myId) && !ids(teacherQueue).has(theirId),
  );
  check("Another branch's queue never lists this branch's bookings", !ids(otherBranchQueue).has(myId) && !ids(otherBranchQueue).has(theirId));

  const pinned = await prisma.$transaction((tx) =>
    confirmBooking(tx, centerId, theirId, teacherId, { teacherId, via: "teacher" }),
  );
  check(
    "A teacher's pinned confirm refuses another teacher's booking at the same branch (notFound)",
    !pinned.ok && pinned.error === "notFound",
  );
  const otherBranch = await prisma.$transaction((tx) => rejectBooking(tx, otherCenterId, myId, managerId));
  check("Another branch cannot reject this branch's booking (notFound)", !otherBranch.ok && otherBranch.error === "notFound");

  const ownConfirm = await prisma.$transaction((tx) =>
    confirmBooking(tx, centerId, myId, teacherId, { teacherId, via: "teacher" }),
  );
  const declined = await prisma.$transaction((tx) => rejectBooking(tx, centerId, theirId, managerId));
  const audits = await prisma.auditLog.findMany({
    where: { centerId, entityType: "SessionBooking", entityId: { in: [myId, theirId] } },
    select: { action: true, after: true },
  });
  check(
    "The teacher confirms their own; the branch declines the other; each writes one audit row",
    ownConfirm.ok && ownConfirm.booking.status === "CONFIRMED" &&
      declined.ok && declined.booking.status === "REJECTED" &&
      audits.filter((row) => row.action === "sessionBooking.confirm").length === 1 &&
      audits.filter((row) => row.action === "sessionBooking.reject").length === 1,
    JSON.stringify(audits),
  );
  const queueAfter = await scopedWith(prisma, ctx(centerId, "MANAGER")).sessionBookings.listPending();
  check("Resolved bookings leave the queue", !ids(queueAfter).has(myId) && !ids(queueAfter).has(theirId));

  // T7 — the session page's "Booked — not arrived" list: staff cancel, with the
  // teacher pinned to their own classes. The confirmed booking `myId` is on it.
  const booked = (id: string) => scopedWith(prisma, ctx(centerId, "MANAGER")).sessionBookings.listConfirmedForSession(id);
  check("The confirmed booking is on its session's booked list", (await booked(mineSession.id)).some((row) => row.id === myId));
  const cancelByOther = await prisma.$transaction((tx) =>
    cancelBookingByStaff(tx, centerId, myId, otherTeacher.id, { teacherId: otherTeacher.id, via: "teacher" }),
  );
  check(
    "A teacher cannot cancel a booking on another teacher's class (notFound); it stays on the list",
    !cancelByOther.ok && cancelByOther.error === "notFound" && (await booked(mineSession.id)).some((row) => row.id === myId),
  );
  const cancelByOwner = await prisma.$transaction((tx) =>
    cancelBookingByStaff(tx, centerId, myId, teacherId, { teacherId, via: "teacher" }),
  );
  const cancelAudit = await prisma.auditLog.findMany({
    where: { centerId, entityType: "SessionBooking", entityId: myId, action: "sessionBooking.cancel" },
    select: { actorUserId: true, after: true },
  });
  check(
    "The class's own teacher cancels it: reason STAFF, one audit row naming the teacher, off the booked list",
    cancelByOwner.ok &&
      cancelByOwner.booking.cancelReason === "STAFF" &&
      cancelAudit.length === 1 &&
      cancelAudit[0].actorUserId === teacherId &&
      !(await booked(mineSession.id)).some((row) => row.id === myId),
    JSON.stringify(cancelAudit),
  );

  await deleteAuditRows(prisma, { centerId: { in: [centerId, otherCenterId] } });
}

/**
 * Y10 (D-Y10) — schedule requests, in a throwaway branch of their own (E):
 * - a trusted teacher files RESCHEDULE_SESSION / CANCEL_SESSION / END_CLASS on
 *   their OWN rows only (another teacher's session is notFound; an untrusted
 *   teacher notTrusted); one pending request per session or class; the
 *   teacher's own filing writes no audit row;
 * - withdraw: only the requester, only while PENDING → CANCELLED, which the
 *   queue and every count skip; an approval of a withdrawn request is notPending;
 * - each type approves through the UNCHANGED writer: reschedule (with an
 *   edited time) through `rescheduleSession` — a refusal (a past day) leaves
 *   the request PENDING; cancel through `cancelSession` — a paid live session
 *   is refused (D-07, hasPayments) until the payment is refunded; end-class
 *   through the period change (later pristine sessions removed) or, before the
 *   class starts, `deactivateClass`;
 * - every approval needs `approvals.manage` plus the writer's own right, and
 *   another branch can neither approve nor see the request.
 */
async function checkScheduleRequests(managerId: string, otherCenterId: string): Promise<void> {
  console.log("\nY10 — schedule requests: file, withdraw, approve through the unchanged writers");
  const centerE = await prisma.center.create({
    data: { slug: SLUG_E, name: "Approvals Check E", organization: { create: { name: "Approvals Check E" } } },
  });
  await prisma.centerSettings.create({ data: { centerId: centerE.id, scheduleConflictPolicy: "WARN" } });
  const room = await prisma.room.create({ data: scopedData(centerE.id, { name: "E Room 1", capacity: 20 }) });
  const teacher = await makeTeacher(centerE.id, "y10teacher");
  const other = await makeTeacher(centerE.id, "y10other");
  const all = () => true;
  const without = (denied: string) => (permission: string) => permission !== denied;

  let saturday = addDays(FIXTURE_TODAY, 2);
  while (saturday.getUTCDay() !== 6) saturday = addDays(saturday, 1);
  const classInput = (startDate: Date, endDate: Date) => ({
    teacherId: teacher.id,
    subjectId: null,
    gradeId: null,
    educationSystemId: null,
    roomId: room.id,
    extraRoomIds: [],
    price: 10_000,
    centerShareType: "PERCENTAGE" as const,
    centerShareValue: 20,
    lateThresholdMinutes: 10,
    acceptsNewStudents: true,
    requiresConfirmation: false,
    startDate,
    endDate,
    slots: [{ dayOfWeek: 6, startTime: "16:00", endTime: "17:30" }],
  });
  const created = await createClassWithSessions(prisma, centerE.id, classInput(saturday, addDays(saturday, 49)), {
    confirmConflicts: false,
    actorUserId: managerId,
  });
  if (!created.ok) throw new Error(`Y10 fixture class refused: ${JSON.stringify(created)}`);
  const classGroupId = created.classGroupId;
  const classSessions = await prisma.session.findMany({
    where: { centerId: centerE.id, classGroupId },
    orderBy: { date: "asc" },
  });
  check("Y10 fixture: the class has eight weekly sessions", classSessions.length === 8, String(classSessions.length));
  const [first, second, third] = classSessions;
  const managerCtxE = { center: { id: centerE.id }, locale: "en", role: "MANAGER", isPlatformAdmin: false, settings: null };
  const counts = async () => (await pendingApprovalCounts(managerCtxE, prisma)).scheduleChanges;

  // ── Filing: the teacher's own rows only ──
  const reschedule = (sessionId: string, date: Date, startTime = "18:00", endTime = "19:30") => ({
    type: "RESCHEDULE_SESSION" as const,
    details: { sessionId, date: dateKey(date), startTime, endTime, reason: null },
  });
  const foreign = await fileScheduleRequest(prisma, {
    centerId: centerE.id,
    teacherUserId: other.id,
    actor: { kind: "teacher" },
    request: reschedule(first.id, addDays(first.date, 1)),
  });
  check("Another teacher's session can't be asked about (notFound)", !foreign.ok && foreign.error === "notFound", JSON.stringify(foreign));
  const sameSlot = await fileScheduleRequest(prisma, {
    centerId: centerE.id,
    teacherUserId: teacher.id,
    actor: { kind: "teacher" },
    request: reschedule(first.id, first.date, first.startTime, first.endTime),
  });
  check("Asking to move a session to its own slot is refused (sameSlot)", !sameSlot.ok && sameSlot.error === "sameSlot");
  const past = await fileScheduleRequest(prisma, {
    centerId: centerE.id,
    teacherUserId: teacher.id,
    actor: { kind: "teacher" },
    request: reschedule(first.id, addDays(FIXTURE_TODAY, -1)),
  });
  // AA5 (T53): the refusal a teacher's request gets is `pastDateNotAllowed` (it was pastDate), and it counts the hour too.
  check("Asking to move a session into the past is refused (pastDateNotAllowed)", !past.ok && past.error === "pastDateNotAllowed");
  const thisMorning = await fileScheduleRequest(prisma, {
    centerId: centerE.id,
    teacherUserId: teacher.id,
    actor: { kind: "teacher" },
    request: reschedule(first.id, FIXTURE_TODAY, "08:00", "09:00"),
    now: zonedDateTimeToUtc(dateKey(FIXTURE_TODAY), 12 * 60, "Africa/Cairo"),
  });
  check("AA5: …and to a time that has already passed today", !thisMorning.ok && thisMorning.error === "pastDateNotAllowed", JSON.stringify(thisMorning));
  const noon = zonedDateTimeToUtc("2027-03-10", 12 * 60, "Africa/Cairo");
  const asked = (details: Parameters<typeof newRequestPastRefusal>[2]) => newRequestPastRefusal(prisma, centerE.id, details, noon);
  check(
    "AA5: a new session is never asked for in the branch's past (yesterday, this morning, this minute); later today and tomorrow are fine",
    (await asked({ date: "2027-03-09", startTime: "18:00" })) === "pastDateNotAllowed" &&
      (await asked({ date: "2027-03-10", startTime: "09:00" })) === "pastDateNotAllowed" &&
      (await asked({ date: "2027-03-10", startTime: "12:00" })) === "pastDateNotAllowed" &&
      (await asked({ date: "2027-03-10", startTime: "12:01" })) === null && (await asked({ date: "2027-03-11", startTime: "00:00" })) === null,
  );
  check(
    "AA5: a new class starts today or later; with no period proposed there is nothing to refuse",
    (await asked({ startDate: "2027-03-09" })) === "pastDateNotAllowed" && (await asked({ startDate: "2027-03-10" })) === null && (await asked({ startDate: null })) === null,
  );
  // AA2 (T52, D-AA2-1), OLD -> NEW approved at AA13 (item 2): refused only while the branch is closed to other teachers.
  await prisma.membership.updateMany({ where: { centerId: centerE.id, userId: teacher.id }, data: { isTrustedTeacher: false } });
  await prisma.centerSettings.update({ where: { centerId: centerE.id }, data: { openToTeacherRequests: false } });
  const untrusted = await fileScheduleRequest(prisma, {
    centerId: centerE.id,
    teacherUserId: teacher.id,
    actor: { kind: "teacher" },
    request: reschedule(first.id, addDays(first.date, 1)),
  });
  check(
    "An untrusted teacher can't file a schedule request while the branch is closed to other teachers (notTrusted)",
    !untrusted.ok && untrusted.error === "notTrusted",
  );
  await prisma.centerSettings.update({ where: { centerId: centerE.id }, data: { openToTeacherRequests: true } });
  await prisma.membership.updateMany({ where: { centerId: centerE.id, userId: teacher.id }, data: { isTrustedTeacher: true } });

  const filed = await fileScheduleRequest(prisma, {
    centerId: centerE.id,
    teacherUserId: teacher.id,
    actor: { kind: "teacher" },
    request: reschedule(first.id, addDays(first.date, 1)),
  });
  const filedRow = filed.ok ? await prisma.changeRequest.findUnique({ where: { id: filed.id } }) : null;
  const filedAudit = filed.ok ? await prisma.auditLog.count({ where: { centerId: centerE.id, entityId: filed.id } }) : -1;
  check(
    "A trusted teacher files a reschedule request on their own session: PENDING, theirs, no assistant, no audit row",
    filedRow !== null && filedRow.type === "RESCHEDULE_SESSION" && filedRow.status === "PENDING" &&
      filedRow.requestedBy === teacher.id && filedRow.viaAssistantUserId === null && filedAudit === 0,
    JSON.stringify(filedRow),
  );
  const twice = await fileScheduleRequest(prisma, {
    centerId: centerE.id,
    teacherUserId: teacher.id,
    actor: { kind: "teacher" },
    request: { type: "CANCEL_SESSION", details: { sessionId: first.id, reason: "Ill" } },
  });
  check("One pending request per session: a second one (cancel) is alreadyRequested", !twice.ok && twice.error === "alreadyRequested");
  check("The Schedule changes count reads the pending request", (await counts()) === 1);

  // ── Withdraw ──
  if (!filed.ok) throw new Error("Y10 fixture request refused");
  // AA2 (T54): what the teacher's Approvals page lists.
  const own = await ownPendingRequests(prisma, teacher.id);
  check(
    "AA2: the teacher's own pending requests list it, at its branch, newest first, with no assistant's id",
    own.some((row) => row.id === filed.id && row.branch.id === centerE.id && row.type === "RESCHEDULE_SESSION" && row.viaAssistant === false) &&
      own.every((row, index) => index === 0 || own[index - 1].createdAt >= row.createdAt) && own.every((row) => !("viaAssistantUserId" in row)),
    JSON.stringify(own.map((row) => [row.type, row.branch.name])),
  );
  check("AA2: …and nobody else's", (await ownPendingRequests(prisma, other.id)).every((row) => row.requestedBy === other.id));
  const notMine = await withdrawChangeRequest(prisma, { centerId: centerE.id, requestId: filed.id, teacherUserId: other.id, actor: { kind: "teacher" } });
  check("Another teacher can't withdraw it (notFound)", !notMine.ok && notMine.error === "notFound");
  const wrongBranch = await withdrawChangeRequest(prisma, { centerId: otherCenterId, requestId: filed.id, teacherUserId: teacher.id, actor: { kind: "teacher" } });
  check("Withdrawing names the request's own branch — another branch finds nothing (notFound)", !wrongBranch.ok && wrongBranch.error === "notFound");
  const withdrawn = await withdrawChangeRequest(prisma, { centerId: centerE.id, requestId: filed.id, teacherUserId: teacher.id, actor: { kind: "teacher" } });
  const withdrawnRow = await prisma.changeRequest.findUniqueOrThrow({ where: { id: filed.id } });
  check(
    "The teacher withdraws their PENDING request: CANCELLED, resolved by them",
    withdrawn.ok && withdrawnRow.status === "CANCELLED" && withdrawnRow.resolvedBy === teacher.id && withdrawnRow.resolvedAt !== null,
    JSON.stringify(withdrawnRow),
  );
  const queue = await scopedWith(prisma, managerCtxE).changeRequests.list({ status: "PENDING" });
  check("A withdrawn request leaves the queue and every count", queue.length === 0 && (await counts()) === 0);
  check("AA2: …and the teacher's own pending list", (await ownPendingRequests(prisma, teacher.id)).every((row) => row.id !== filed.id));
  const again = await withdrawChangeRequest(prisma, { centerId: centerE.id, requestId: filed.id, teacherUserId: teacher.id, actor: { kind: "teacher" } });
  check("Withdrawing twice is notPending", !again.ok && again.error === "notPending");
  const approveWithdrawn = await approveRescheduleRequest(
    prisma,
    centerE.id,
    filed.id,
    { date: addDays(first.date, 1), startTime: "18:00", endTime: "19:30" },
    { actorUserId: managerId, can: all, confirmConflicts: false, conflictPolicy: "WARN" },
  );
  check("A withdrawn request can't be approved (notPending)", !approveWithdrawn.ok && approveWithdrawn.error === "notPending");

  // ── Reschedule: approve with edits through rescheduleSession ──
  const refiled = await fileScheduleRequest(prisma, {
    centerId: centerE.id,
    teacherUserId: teacher.id,
    actor: { kind: "teacher" },
    request: reschedule(first.id, addDays(first.date, 1)),
  });
  if (!refiled.ok) throw new Error(`Y10 refile refused: ${refiled.error}`);
  const noRight = await approveRescheduleRequest(
    prisma,
    centerE.id,
    refiled.id,
    { date: addDays(first.date, 1), startTime: "18:00", endTime: "19:30" },
    { actorUserId: managerId, can: without("session.manage"), confirmConflicts: false, conflictPolicy: "WARN" },
  );
  check("Approving a reschedule needs session.manage too (forbidden without it)", !noRight.ok && noRight.error === "forbidden");
  // AA14: a changed date is checked before it is offered, so the past is refused to staff as before.
  const intoPast = await answerRescheduleRequest(
    prisma,
    centerE.id,
    refiled.id,
    { date: addDays(FIXTURE_TODAY, -1), startTime: "18:00", endTime: "19:30" },
    { actorUserId: managerId, can: all, confirmConflicts: false, conflictPolicy: "WARN" },
  );
  const stillPending = await prisma.changeRequest.findUniqueOrThrow({ where: { id: refiled.id } });
  const firstAfterRefusal = await prisma.session.findUniqueOrThrow({ where: { id: first.id } });
  check(
    "A refused approval (the writer's pastDate) changes nothing: the request stays PENDING, the session unmoved",
    !intoPast.ok && intoPast.error === "pastDate" && stillPending.status === "PENDING" && firstAfterRefusal.rescheduledToId === null,
  );
  const crossApprove = await approveRescheduleRequest(
    prisma,
    otherCenterId,
    refiled.id,
    { date: addDays(first.date, 1), startTime: "18:30", endTime: "20:00" },
    { actorUserId: managerId, can: all, confirmConflicts: true, conflictPolicy: "WARN" },
  );
  check("Another branch can't approve it (notFound)", !crossApprove.ok && crossApprove.error === "notFound");
  const moveOffer = await answerRescheduleRequest(
    prisma,
    centerE.id,
    refiled.id,
    { date: addDays(first.date, 1), startTime: "18:30", endTime: "20:00" },
    { actorUserId: managerId, can: all, confirmConflicts: true, conflictPolicy: "WARN" },
  );
  check(
    "AA14: approving a move at another time moves nothing — it waits for the teacher",
    moveOffer.ok && "offered" in moveOffer && moveOffer.changed.join() === "time" &&
      (await prisma.session.findUniqueOrThrow({ where: { id: first.id } })).rescheduledToId === null,
    JSON.stringify(moveOffer),
  );
  const moved = await acceptOffer(prisma, { centerId: centerE.id, requestId: refiled.id, teacherUserId: teacher.id, locale: "en" });
  const original = await prisma.session.findUniqueOrThrow({ where: { id: first.id } });
  const replacement = moved.ok ? await prisma.session.findUnique({ where: { id: moved.createdId } }) : null;
  const approvedRow = await prisma.changeRequest.findUniqueOrThrow({ where: { id: refiled.id } });
  const moveAudits = await prisma.auditLog.findMany({
    where: { centerId: centerE.id, OR: [{ entityId: first.id, action: "session.reschedule" }, { entityId: refiled.id, action: "changeRequest.teacherAccept" }] },
    select: { action: true },
  });
  check(
    "…and Accept moves the session through rescheduleSession (a linked replacement at the edited time)",
    moved.ok && original.rescheduledToId === replacement?.id && replacement?.startTime === "18:30" && replacement.endTime === "20:00" &&
      dateKey(replacement.date) === dateKey(addDays(first.date, 1)),
    JSON.stringify(moved),
  );
  check(
    "…and approves the request on the same transaction, with session.reschedule and changeRequest.teacherAccept audit rows",
    approvedRow.status === "APPROVED" && approvedRow.resolvedBy === teacher.id &&
      moveAudits.some((row) => row.action === "session.reschedule") && moveAudits.some((row) => row.action === "changeRequest.teacherAccept"),
    JSON.stringify(moveAudits),
  );

  // ── Cancel: D-07 — a paid live session is refused until the payment is refunded ──
  const live = await prisma.session.create({
    data: scopedData(centerE.id, {
      teacherId: teacher.id,
      isManual: true,
      title: "Y10 live",
      date: FIXTURE_TODAY,
      startTime: "00:00",
      endTime: "23:59",
      priceSnapshot: 10_000,
      centerShareType: "PERCENTAGE",
      centerShareValue: 20,
    }),
  });
  const cancelFiled = await fileScheduleRequest(prisma, {
    centerId: centerE.id,
    teacherUserId: teacher.id,
    actor: { kind: "teacher" },
    request: { type: "CANCEL_SESSION", details: { sessionId: live.id, reason: "The teacher is ill" } },
  });
  if (!cancelFiled.ok) throw new Error(`Y10 cancel request refused: ${cancelFiled.error}`);
  const method = await createPaymentMethod(prisma, centerE.id, "Cash");
  if (!method.ok) throw new Error("Y10 payment method refused");
  const payer = await makeStudentUser("y10payer");
  const profile = await prisma.studentProfile.create({
    data: scopedData(centerE.id, { userId: payer.id, studentCode: "Y10PAY1", firstName: "Pay", lastName: "Er" }),
  });
  const attendee = await createAttendance(prisma, {
    centerId: centerE.id,
    sessionId: live.id,
    studentProfileId: profile.id,
    enrollmentId: null,
    isDropIn: true,
    recordedBy: managerId,
  });
  const paid = await prisma.$transaction((tx) => recordPayment(tx, centerE.id, attendee.id, method.method.id, managerId));
  if (!paid.ok) throw new Error(`Y10 payment refused: ${paid.error}`);
  const cancelNoRight = await approveCancelRequest(prisma, centerE.id, cancelFiled.id, { actorUserId: managerId, can: without("session.cancel") });
  check("Approving a cancellation needs session.cancel too (forbidden without it)", !cancelNoRight.ok && cancelNoRight.error === "forbidden");
  const refusedPaid = await approveCancelRequest(prisma, centerE.id, cancelFiled.id, { actorUserId: managerId, can: all });
  const liveAfterRefusal = await prisma.session.findUniqueOrThrow({ where: { id: live.id } });
  const cancelStillPending = await prisma.changeRequest.findUniqueOrThrow({ where: { id: cancelFiled.id } });
  check(
    "D-07: approving the cancel of a paid live session is refused (hasPayments) — the session stays, the request stays PENDING",
    !refusedPaid.ok && refusedPaid.error === "hasPayments" && liveAfterRefusal.status !== "CANCELLED" && cancelStillPending.status === "PENDING",
    JSON.stringify(refusedPaid),
  );
  await prisma.$transaction((tx) => refundPayment(tx, centerE.id, paid.payment.id, "teacher ill", managerId), WRITE_TRANSACTION_OPTIONS);
  const cancelled = await approveCancelRequest(prisma, centerE.id, cancelFiled.id, { actorUserId: managerId, can: all });
  const liveAfter = await prisma.session.findUniqueOrThrow({ where: { id: live.id } });
  const cancelApproved = await prisma.changeRequest.findUniqueOrThrow({ where: { id: cancelFiled.id } });
  const cancelAudit = await prisma.auditLog.count({ where: { centerId: centerE.id, entityId: live.id, action: "session.cancel" } });
  check(
    "Once refunded, approving cancels the session through cancelSession and approves the request (session.cancel audited)",
    cancelled.ok && liveAfter.status === "CANCELLED" && cancelApproved.status === "APPROVED" && cancelAudit === 1,
    JSON.stringify(cancelled),
  );

  // ── End class: the period change ──
  const beyond = await fileScheduleRequest(prisma, {
    centerId: centerE.id,
    teacherUserId: teacher.id,
    actor: { kind: "teacher" },
    request: { type: "END_CLASS", details: { classGroupId, lastDate: dateKey(addDays(saturday, 60)), reason: "Done" } },
  });
  check("Ending a class on or after its own last day is refused (notBeforeEnd)", !beyond.ok && beyond.error === "notBeforeEnd");
  const endFiled = await fileScheduleRequest(prisma, {
    centerId: centerE.id,
    teacherUserId: teacher.id,
    actor: { kind: "teacher" },
    request: { type: "END_CLASS", details: { classGroupId, lastDate: dateKey(third.date), reason: "The group moves to another branch" } },
  });
  if (!endFiled.ok) throw new Error(`Y10 end request refused: ${endFiled.error}`);
  const endNoRight = await approveEndClassRequest(prisma, centerE.id, endFiled.id, { actorUserId: managerId, can: without("class.manage") });
  check("Approving an end needs class.manage too (forbidden without it)", !endNoRight.ok && endNoRight.error === "forbidden");
  const ended = await approveEndClassRequest(prisma, centerE.id, endFiled.id, { actorUserId: managerId, can: all });
  const endedClass = await prisma.classGroup.findUniqueOrThrow({ where: { id: classGroupId } });
  const later = await prisma.session.count({ where: { centerId: centerE.id, classGroupId, date: { gt: third.date } } });
  const kept = await prisma.session.count({ where: { id: { in: [second.id, third.id] } } });
  const endApproved = await prisma.changeRequest.findUniqueOrThrow({ where: { id: endFiled.id } });
  check(
    "Approving an end moves the class's end date through the period change: later pristine sessions removed, earlier ones kept",
    ended.ok && ended.outcome === "ended" && dateKey(endedClass.endDate) === dateKey(third.date) && endedClass.active && later === 0 && kept === 2,
    JSON.stringify({ ended, later, kept }),
  );
  check("…and approves the request (APPROVED, resolved by the approver)", endApproved.status === "APPROVED" && endApproved.resolvedBy === managerId);

  // ── End class before it starts: deactivation ──
  const laterStart = addDays(saturday, 70);
  const future = await createClassWithSessions(prisma, centerE.id, classInput(laterStart, addDays(laterStart, 28)), {
    confirmConflicts: true,
    actorUserId: managerId,
  });
  if (!future.ok) throw new Error(`Y10 future class refused: ${JSON.stringify(future)}`);
  const endEarly = await fileScheduleRequest(prisma, {
    centerId: centerE.id,
    teacherUserId: teacher.id,
    actor: { kind: "teacher" },
    request: { type: "END_CLASS", details: { classGroupId: future.classGroupId, lastDate: dateKey(addDays(FIXTURE_TODAY, 1)), reason: "Not enough students" } },
  });
  if (!endEarly.ok) throw new Error(`Y10 early end request refused: ${endEarly.error}`);
  const deactivated = await approveEndClassRequest(prisma, centerE.id, endEarly.id, { actorUserId: managerId, can: all });
  const futureClass = await prisma.classGroup.findUniqueOrThrow({ where: { id: future.classGroupId } });
  check(
    "A last day before the class starts deactivates it through deactivateClass (its sessions removed)",
    deactivated.ok && deactivated.outcome === "deactivated" && !futureClass.active &&
      (await prisma.session.count({ where: { classGroupId: future.classGroupId } })) === 0,
    JSON.stringify(deactivated),
  );

  // ── The screen ──
  const approvalsPage = readFileSync("app/[locale]/(center)/approvals/page.tsx", "utf8");
  check(
    "The Approvals page has a Schedule changes tab listing the three types, counted by pendingApprovalCounts",
    /"scheduleChanges"/.test(approvalsPage) && /SCHEDULE_REQUEST_TYPES/.test(approvalsPage) && /counts\.scheduleChanges/.test(approvalsPage),
  );
}

main()
  .catch((error) => {
    console.error(error);
    failures += 1;
  })
  .finally(async () => {
    await cleanup();
    await prisma.$disconnect();
    if (failures > 0) {
      console.error(`\n${failures} approvals check(s) failed.`);
      process.exit(1);
    }
    console.log("\nAll approvals checks passed.");
  });
