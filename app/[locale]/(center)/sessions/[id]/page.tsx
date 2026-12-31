import { SessionNotesCard } from "@/components/center/session-notes-card";
import { newStudentOptions } from "@/lib/new-student-prefill";
import { notFound } from "next/navigation";
import { Clock, DoorOpen, Lock, Printer, Users, Zap } from "lucide-react";
import { getLocale, getTranslations } from "next-intl/server";

import { cancelBookingAction } from "@/app/[locale]/(center)/approvals/actions";
import { AddAttendeePanel, type AttendeeCandidate } from "@/app/[locale]/(center)/sessions/[id]/add-attendee-panel";
import { AddAttendeeSearch } from "@/app/[locale]/(center)/sessions/[id]/add-attendee-search";
import { BookedNotArrived, type BookedStudent } from "@/app/[locale]/(center)/sessions/[id]/booked-not-arrived";
import { DeleteSessionButton } from "@/app/[locale]/(center)/sessions/[id]/delete-session-button";
import { MethodRecord } from "@/components/center/change-method";
import { FastNames } from "@/components/center/fast-names";
import { ContactListCard } from "@/components/student-contact/contact-list-card";
import { ActionBar } from "@/components/shared/action-bar";
import { EndSessionButton } from "@/app/[locale]/(center)/sessions/[id]/end-session-button";
import { loadSessionReceiptView } from "@/app/[locale]/(center)/sessions/[id]/receipt-data";
import { SessionCheckInProvider } from "@/app/[locale]/(center)/sessions/[id]/session-check-in-provider";
import { SessionLifecycleActions } from "@/app/[locale]/(center)/sessions/[id]/session-lifecycle-actions";
import { SessionReceipt } from "@/app/[locale]/(center)/sessions/[id]/session-receipt";
import { SessionReceiptShort } from "@/app/[locale]/(center)/sessions/[id]/session-receipt-short";
import { SessionRoster, type RosterRowData } from "@/app/[locale]/(center)/sessions/[id]/session-roster";
import { SessionWorkbooksCard } from "@/components/workbooks/session-workbooks-card";
import { BranchWorkbookScope } from "@/app/[locale]/(center)/workbooks/branch-workbook-scope";
import { PayTeacherButton } from "@/app/[locale]/(center)/settlements/pay-teacher-button";
import { DetailCard, DetailLayout } from "@/components/shared/detail-layout";
import { checkHomeworkAsStaffAction } from "@/app/[locale]/(center)/sessions/homework-actions";
import { CheckHomeworkCard } from "@/components/shared/notebook-cards";
import { homeworkToCheck } from "@/lib/db/notebook-homework";
import { privateLabels, privateStudentsAmong } from "@/lib/db/private-label";
import { notLetInAt } from "@/lib/db/required-entry";
import { studentsToTell } from "@/lib/db/student-contact";
import { centreReadFloor } from "@/lib/db/visibility";
import { DetailRow } from "@/components/shared/field";
import { FormMessage } from "@/components/shared/form-message";
import { PageHeader } from "@/components/shared/page-header";
import { ReceiptTabs } from "@/components/shared/receipt-tabs";
import { SessionKindBadge } from "@/components/shared/session-kind-badge";
import { RevisionBookingButton } from "@/components/center/revision-booking-button";
import { SessionDiscountBadge, SessionDiscountButton } from "@/components/center/session-discount-button";
import { sessionDiscountStamp, sessionDiscountView } from "@/lib/db/discounts";
import { Badge } from "@/components/ui/badge";
import { PickBranchScreen } from "@/components/shell/pick-branch-screen";
import { requireBranchScope } from "@/lib/auth/branch-scope";
import { ctxCan, getTenantContext, requirePermission } from "@/lib/auth/tenant";
import { manualSessionDeleteState } from "@/lib/db/class-sessions";
import { prisma } from "@/lib/db/client";
import { scoped } from "@/lib/db/scoped";
import { settlementBoardRows } from "@/lib/db/settlement-board";
import { offeredWorkbooks, workbookOffers } from "@/lib/db/session-workbooks";
import { closeSessionIfDayOver, sessionTimeZone } from "@/lib/db/session-lifecycle";
import { deriveSessionDisplayStatus } from "@/lib/db/sessions";
import { examLines, sessionOpenExams } from "@/lib/db/session-exams";
import { pricePerStudent, sessionHoursView } from "@/lib/db/session-hours";
import { offersMethodChange } from "@/lib/auth/method-correction";
import { moneyReadOnly } from "@/lib/auth/support";
import { rowMethodsOf, sessionSaleMethods } from "@/lib/db/method-corrections";
import { validateReceptionSession } from "@/lib/db/reception";
import { fastNameRow } from "@/lib/fast-name-rows";
import { singleMethod } from "@/lib/method-correction";
import { PaidWithText } from "@/components/shared/paid-with-text";
import { isOptionalSession } from "@/lib/session-kinds";
import { sessionDisplayName, sessionKind } from "@/lib/session-label";
import { buyerRuleValue } from "@/lib/validation/workbooks";
import { attendanceDisplay } from "@/lib/attendance-rules";
import { expectedAt } from "@/lib/expected-at";
import {
  formatDate,
  formatDateTime,
  formatDay,
  formatMoney,
  formatNumber,
  formatTime,
  formatTimeRange,
} from "@/lib/format";
import { effectiveCapacity } from "@/lib/rooms";
import { ROUTES } from "@/lib/routes";
import { LinkButton } from "@/components/shared/link-button";
import { centreTimeZone, dateKey, zonedClock } from "@/lib/scheduling";
import { ResultsRegion } from "@/components/shared/results-region";
import { displayName, localDisplayName, localPersonName, otherLanguageName } from "@/lib/person-name";
import { studentFacts, type StudentFacts } from "@/lib/student-facts";

const MAX_CANDIDATES = 8;

const STATUS_BADGE = {
  SCHEDULED: "info",
  LIVE: "success",
  COMPLETED: "neutral",
  CANCELLED: "danger",
  RESCHEDULED: "warning",
} as const;

/**
 * One session's roster, attendance and receipt (spec §4.1 item 7). The id in
 * the URL resolves through the scoped helper, so a session id from another
 * center resolves to "not found", never a row (docs/02 §5).
 *
 * R10b layout (docs/04 §5 "Detail page"): the header carries the name, kind and
 * status badges, time and rooms, and **all of the session's verbs as one
 * action bar** (End session · Reschedule · Change hours · Edit rooms · Cancel · Delete —
 * each still shown only to who may use it, and none once the session is
 * closed, cancelled or rescheduled); the closed banner (R2) sits under it; the
 * roster is the main column; the details and the receipt are the side column,
 * which stays in view beside a long roster.
 */
export default async function SessionDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ q?: string }>;
}) {
  const ctx = await getTenantContext("center");
  if (requireBranchScope(ctx)) return <PickBranchScreen ctx={ctx} />;
  await requirePermission(ctx, "session.view");

  const { id } = await params;
  const { q } = await searchParams;
  const query = (q ?? "").trim();

  const db = scoped(ctx);
  // R2's lazy end-of-day close, on read: a session whose day ended without
  // anyone pressing "End session" is closed (AUTO) before it renders, so the
  // page never offers a control the server would refuse.
  await closeSessionIfDayOver(prisma, ctx.center.id, id);
  const session = await db.sessions.findDetailById(id);
  // A session older than the data-visibility window (M19) refuses the same
  // way a cross-tenant id does — "not found", not a visible-but-locked page.
  // Since SEC-62 the scoped helper itself applies the floor beside centerId.
  if (!session) notFound();

  const t = await getTranslations("Sessions");
  const tStatus = await getTranslations("Sessions.status");
  const tCommon = await getTranslations("Settings.common");
  const tSettlement = await getTranslations("Settlements");
  const tPaidWith = await getTranslations("PaidWith");
  const locale = await getLocale();

  // D-14 — the session's own frozen timezone (its lifecycle and its times).
  const timeZone = sessionTimeZone(session, centreTimeZone(ctx.settings));
  const canReschedule = ctxCan(ctx, "session.manage");
  // AA14 (A1) — Change hours is its own right; the reception desk holds it by default.
  const canChangeHours = ctxCan(ctx, "session.hours.change");
  // Y14 (D-Y14) — the workbooks this session offers: the Workbooks card, the
  // "Bought" rows of every payment form here, and Sell workbook.
  const canViewWorkbooks = ctxCan(ctx, "workbook.view");
  const canManageWorkbooks = ctxCan(ctx, "workbook.manage");
  const canSellWorkbooks = ctxCan(ctx, "workbook.sell");
  const workbookCardShown = canViewWorkbooks || canManageWorkbooks || canSellWorkbooks;
  const [enrollments, receipt, settlementRow, paymentMethods, rooms, roomLinks, deleteBlockers, confirmedBookings, offered, branchWorkbooks, paymentMethodsOf, openExams, notLetIn] = await Promise.all([
    // A one-time session (R5) has no class, so no enrolled roster: everyone is a drop-in.
    session.classGroupId ? db.enrollments.listForClass(session.classGroupId) : Promise.resolve([]),
    loadSessionReceiptView(ctx.center.id, session, timeZone),
    // Y12 (D-Y12): this session's row of the settlements day view — the same
    // figures and state, so the two screens never disagree.
    ctxCan(ctx, "settlement.manage")
      ? db.settlements
          .boardSessions({ sessionId: session.id })
          .then((found) => settlementBoardRows(prisma, ctx.center.id, found))
          .then((rows) => rows[0] ?? null)
      : Promise.resolve(null),
    // R1: only active methods are offered; recorded payments show their own
    // frozen label regardless of what happens to the method afterwards.
    db.paymentMethods.listActive(),
    // R3: the room pickers in reschedule / "Rooms" — only for who can use them.
    canReschedule ? db.rooms.list() : Promise.resolve([]),
    canReschedule ? db.roomLinks.list() : Promise.resolve([]),
    // R5 — Delete is offered only for a manual/one-time session that passes
    // the data layer's own rule (it re-checks on submit regardless).
    canReschedule ? manualSessionDeleteState(prisma, ctx.center.id, session.id) : Promise.resolve(null),
    // F6 — students who booked this one session online.
    db.sessionBookings.listConfirmedForSession(session.id),
    workbookCardShown ? offeredWorkbooks(prisma, ctx.center.id, session) : Promise.resolve([]),
    // AA8 (D-AA8-4): workbooks only — a codes product is never attached to a session.
    canManageWorkbooks ? db.workbooks.list({ active: true, kind: "WORKBOOK" }) : Promise.resolve([]),
    // BUG1B — each payment's method: what it was before, and who may change it.
    rowMethodsOf(
      prisma,
      ctx.center.id,
      "payment",
      session.attendees.flatMap(({ payments }) =>
        payments.map((payment) => ({ id: payment.id, total: payment.amount, parts: singleMethod(payment), voided: payment.voided })),
      ),
      offersMethodChange(ctx, "payment"),
    ),
    // FIX1 — when its online exam is open, for Change hours: the times alone (D-W11).
    canChangeHours ? sessionOpenExams(prisma, ctx.center.id, session.id, new Date(), { drafts: false }) : Promise.resolve([]),
    // ADD5 (D-ADD5-8): who came and was not let in — the reason, never more (D-ADD5-11).
    notLetInAt(prisma, ctx.center.id, session.id),
  ]);
  const settledBy = settlementRow?.state === "settled" ? settlementRow.settlement : null;
  const [saleMethods, settledMethods] = await Promise.all([
    sessionSaleMethods(prisma, ctx.center.id, receipt.workbooks.lines, offersMethodChange(ctx, "workbookSale")),
    rowMethodsOf(
      prisma,
      ctx.center.id,
      "settlement",
      settledBy ? [{ id: settledBy.id, total: settledBy.totalAmount, parts: settledBy.parts }] : [],
      // A legacy period's payout is more than this session's: it is changed from Older settlements.
      settledBy?.kind === "session" && offersMethodChange(ctx, "settlement"),
    ),
  ]);
  // A booking names the global User; its branch profile exists from
  // confirmation on (`ensureStudentProfile`).
  const bookedProfiles =
    confirmedBookings.length > 0
      ? await db.students.search({
          where: { userId: { in: confirmedBookings.map((booking) => booking.studentId) } },
          take: confirmedBookings.length,
        })
      : [];
  const bookingIdByUserId = new Map(confirmedBookings.map((booking) => [booking.studentId, booking.id]));
  const bookedAttendeeIds = new Set(
    confirmedBookings.flatMap((booking) => (booking.sessionAttendeeId ? [booking.sessionAttendeeId] : [])),
  );
  // R3 — this session's own room set (primary + extras) and what it seats.
  const sessionRooms = session.room
    ? [session.room, ...session.extraRooms.map((extra) => extra.room)]
    : [];
  const sessionSeats = effectiveCapacity(sessionRooms);

  // A cancelled session never happened; a rescheduled one moved to its
  // replacement (M15); a closed one is a final record (R2). None accepts
  // attendance or payment changes, and the server actions refuse every one
  // by direct call, not just by hiding controls here.
  const displayStatus = deriveSessionDisplayStatus(session, new Date(), timeZone);
  const closed = session.closedAt !== null;
  const rosterReadOnly =
    closed || displayStatus === "CANCELLED" || displayStatus === "RESCHEDULED";

  // Z4 (D-Z04) — the roster lists who is expected at THIS session: ACTIVE, and
  // enrolled by its start (`expectedAt`). A student who joined later, or whose
  // enrolment has ended, shows only through a row already written.
  const expectedEnrollments = enrollments.filter((e) => expectedAt(e, session, timeZone));
  // Still enrolled now (whatever the session) — a written row of theirs reads as enrolled, not a drop-in.
  const activeStudentIds = new Set(enrollments.filter((e) => e.status === "ACTIVE").map((e) => e.studentProfileId));
  const attendeeByStudentId = new Map(
    session.attendees
      .filter((a) => a.studentProfileId)
      .map((a) => [a.studentProfileId as string, a]),
  );

  // Y14 — each student's non-voided workbook sales here: the roster's book
  // badge and their Void (the receipt's own lines, read once).
  const workbookSalesByStudent = new Map<string, RosterRowData["workbooks"]>();
  for (const line of receipt.workbooks.lines) {
    if (line.voided || !line.studentProfileId) continue;
    const list = workbookSalesByStudent.get(line.studentProfileId) ?? [];
    list.push({
      saleId: line.saleId,
      workbookId: line.workbookId,
      title: line.title,
      unitPrice: line.unitPrice,
      quantity: line.quantity,
      amount: line.amount,
      method: saleMethods.get(line.saleId)!,
    });
    workbookSalesByStudent.set(line.studentProfileId, list);
  }

  const rosterMap = new Map<string, RosterRowData>();

  // ADD6 (D-ADD6-4): of a teacher's private students here, whose they are.
  const privateOf = await privateLabels(
    prisma,
    ctx.center.id,
    [
      ...expectedEnrollments.map((enrollment) => enrollment.studentProfile),
      ...session.attendees.flatMap((attendee) => attendee.studentProfile ?? []),
      ...bookedProfiles,
    ],
    locale,
  );

  // AA9 (T1): what the confirm panel shows under a name — set below on the
  // rows that can still be checked in (no photo any more, T7).
  const factsByStudentId = new Map<string, StudentFacts>();

  const toRow = (
    studentProfileId: string,
    profile: Parameters<typeof studentFacts>[1] & {
      firstName: string | null;
      lastName: string | null;
      studentCode: string;
      user: { firstName: string; lastName: string; authId: string | null };
    },
    enrolled: boolean,
  ): RosterRowData => {
    const teachers = privateOf.get(studentProfileId);
    factsByStudentId.set(studentProfileId, studentFacts(locale, profile, { privateOf: teachers }));
    const attendee = attendeeByStudentId.get(studentProfileId);
    // The row's payment is its active one — neither voided nor refunded (T5:
    // a refund frees the slot, so a student checked in again pays anew). A
    // read-only roster also shows a refunded one, newest first, as history.
    const activePayment =
      attendee?.payments.find((p) => !p.voided && !p.refunded) ??
      (rosterReadOnly ? attendee?.payments.find((p) => !p.voided) : undefined) ??
      null;
    return {
      studentProfileId,
      attendeeId: attendee?.id ?? null,
      name: localDisplayName(profile, profile.user, locale),
      altName: otherLanguageName(localPersonName(profile, profile.user), locale),
      studentCode: profile.studentCode,
      privateOf: teachers?.teachers,
      isDropIn: attendee?.isDropIn ?? false,
      booked: attendee ? bookedAttendeeIds.has(attendee.id) : false,
      enrolled,
      facts: null,
      status: attendee?.attendanceStatus ?? null,
      // T5 — an ABSENT row on a live session, or a drop-in's: "Not arrived".
      notArrived: attendee ? attendanceDisplay(attendee, closed) === "NOT_ARRIVED" : false,
      payment: activePayment
        ? {
            id: activePayment.id,
            amount: activePayment.amount,
            methodLabel: activePayment.methodLabelSnapshot,
            refunded: activePayment.refunded,
            discount: activePayment.discountSnapshot,
            method: paymentMethodsOf.get(activePayment.id)!,
          }
        : null,
      consecutiveAbsences: 0,
      notLetIn: notLetIn.get(studentProfileId) ?? null,
      workbooks: workbookSalesByStudent.get(studentProfileId) ?? [],
    };
  };

  for (const enrollment of expectedEnrollments) {
    rosterMap.set(
      enrollment.studentProfileId,
      toRow(enrollment.studentProfileId, enrollment.studentProfile, true),
    );
  }
  for (const attendee of session.attendees) {
    if (!attendee.studentProfileId || rosterMap.has(attendee.studentProfileId)) continue;
    rosterMap.set(
      attendee.studentProfileId,
      toRow(attendee.studentProfileId, attendee.studentProfile!, activeStudentIds.has(attendee.studentProfileId)),
    );
  }

  const roster = [...rosterMap.values()].sort((a, b) => a.name.localeCompare(b.name));

  // ADD8 (D-ADD8-5) — who came by a name alone, in the order typed: a group of its own, never on the roster.
  const fastNames = session.attendees
    .flatMap(({ id: attendeeId, fastName, payments }) => (fastName && !fastName.removedAt ? [{ ...fastName, attendeeId, payments }] : []))
    .sort((a, b) => a.addedAt.getTime() - b.addedAt.getTime() || a.formId.localeCompare(b.formId) || a.position - b.position)
    .map((record) => fastNameRow(record, paymentMethodsOf));

  // F6 — "Booked — not arrived": a CONFIRMED booking with no roster row yet.
  // A student who has since enrolled is on the roster already and not listed.
  const notArrivedProfiles = bookedProfiles.filter((profile) => !rosterMap.has(profile.id));

  // An absence streak is per class; a one-time session (R5) belongs to none.
  // The streaks and the add-student search both need only the roster, so they
  // share one stage (docs/08 §4.6.2).
  const streakClassId = session.classGroupId;
  // Not offered to add: the roster, and (Z4) anyone enrolled in the class now —
  // a student who joined after this session started is enrolled, not a drop-in.
  const rosterStudentIds = new Set([...roster.map((row) => row.studentProfileId), ...activeStudentIds]);
  // BUG3 — registering someone new here: the form's grade and system pickers.
  const canRegister = !rosterReadOnly && ctxCan(ctx, "student.manage");
  const [, candidateProfiles, newGrades, newSystems] = await Promise.all([
    streakClassId
      ? Promise.all(
          roster
            .filter((row) => row.status === "ABSENT" && !row.notArrived)
            .map(async (row) => {
              // SEC-62: counted back no further than the visibility window.
              row.consecutiveAbsences = await db.attendees.absenceStreak(
                streakClassId,
                row.studentProfileId,
                session.date,
              );
            }),
        )
      : null,
    query.length > 0
      ? db.students.search({
          query,
          where: {
            active: true,
            ...(rosterStudentIds.size > 0
              ? { NOT: { id: { in: [...rosterStudentIds] } } }
              : {}),
          },
          take: MAX_CANDIDATES,
        })
      : null,
    canRegister ? db.grades.list() : null,
    canRegister ? db.educationSystems.list() : null,
  ]);
  const teacherName = displayName(session.teacher, locale);
  const className = sessionDisplayName(locale, session);
  const kind = sessionKind(session);
  const canDelete = deleteBlockers !== null && deleteBlockers.length === 0;
  const canEnd = !rosterReadOnly && displayStatus === "LIVE" && ctxCan(ctx, "session.close");

  // Y8 — a session on a later day is not checked in to: a student who isn't
  // enrolled is booked for it (`approvals.manage`) or enrolled in its class
  // (`class.manage`), with no money. Its roster has no Check in buttons.
  const future = dateKey(session.date) > zonedClock(new Date(), timeZone).dayKey;
  const canBook = ctxCan(ctx, "approvals.manage");
  const canEnrol = ctxCan(ctx, "class.manage");

  // T2 — a check-in here is reception's `checkInAction`, so it needs what that
  // action checks: `reception.use` as well as `attendance.record`.
  const canSearch = ctxCan(ctx, "attendance.record") && ctxCan(ctx, "reception.use");
  const canCheckIn = canSearch && !future;
  // What the Add-a-student section may do here: check in today; on a later
  // day, book or enrol — never on a one-time session (it has no class).
  const canAdd = future ? canSearch && session.classGroupId !== null && (canBook || canEnrol) : canCheckIn;
  const canRecordPayment = ctxCan(ctx, "payment.record");
  // ADD8 — Fast attendance opens from here by the desk's own rule: the session can take a check-in now.
  const canAddNames = canCheckIn && canRecordPayment && !rosterReadOnly;
  const fastAttendanceOpen =
    canAddNames &&
    (await validateReceptionSession(prisma, {
      centerId: ctx.center.id,
      sessionId: session.id,
      timeZone: centreTimeZone(ctx.settings),
      now: new Date(),
    })).ok;
  // Y14 — "Bought <title>" rows: workbook.sell as well as payment.record, and
  // only where money is taken today (never a closed, moved or later session).
  const purchaseOffers =
    canSellWorkbooks && canRecordPayment && !rosterReadOnly && !future ? workbookOffers(offered) : [];
  // Y11 (D-Y11) — the session-wide discount: its badge, "Discount for this
  // session" (`session.discount`, while the session can still take payments),
  // and the discount line of every payment form here. A free session has none.
  const sessionDiscount = sessionDiscountView(session);
  const priced = session.priceSnapshot > 0;
  const canSetSessionDiscount = ctxCan(ctx, "session.discount") && !rosterReadOnly && priced;
  const discountSetup = priced
    ? {
        sessionId: session.id,
        sessionDiscount,
        stamp: sessionDiscountStamp(session),
        canDiscount: ctxCan(ctx, "payment.discount"),
      }
    : undefined;

  // The confirm panel's photo (the anti-impersonation control, spec §5.1) must
  // be on the page before the panel opens — nothing is fetched on click. Only
  // rows that can still be checked in, and the search candidates, get one.
  const candidateRows = canAdd && !rosterReadOnly ? (candidateProfiles ?? []) : [];
  const candidatePrivateOf = await privateLabels(prisma, ctx.center.id, candidateRows, locale);
  const canCheckInHere = canCheckIn && !rosterReadOnly;
  // T7 — cancelling a booked no-show is the same gate as confirming it.
  const canCancelBooking = ctxCan(ctx, "approvals.manage") && !rosterReadOnly;
  // T5 — a "Not arrived" row can be checked in again: it gets the facts too.
  for (const row of roster) {
    if (canCheckIn && !rosterReadOnly && (row.status === null || row.notArrived)) {
      row.facts = factsByStudentId.get(row.studentProfileId) ?? null;
    }
  }
  const candidates = candidateRows.map(
    (profile): AttendeeCandidate => ({
      studentProfileId: profile.id,
      name: localDisplayName(profile, profile.user, locale),
      studentCode: profile.studentCode,
      facts: studentFacts(locale, profile, { privateOf: candidatePrivateOf.get(profile.id) }),
    }),
  );
  const bookedNotArrived = notArrivedProfiles.map(
    (profile): BookedStudent => ({
      bookingId: bookingIdByUserId.get(profile.userId)!,
      studentProfileId: profile.id,
      name: localDisplayName(profile, profile.user, locale),
      studentCode: profile.studentCode,
      privateOf: privateOf.get(profile.id)?.teachers,
      facts: canCheckInHere ? studentFacts(locale, profile, { privateOf: privateOf.get(profile.id) }) : null,
    }),
  );
  const tFast = await getTranslations("FastAttendance");
  const tClosure = await getTranslations("Sessions.closure");
  const tEnd = await getTranslations("Sessions.endSession");

  const sessionRoomNames = sessionRooms.map((room) => room.name).join(" + ");
  const canCancelSession = ctxCan(ctx, "session.cancel");
  // The verbs live in the header's action bar (R10b). It exists only when at
  // least one of them is on offer — an empty bar would leave a gap on a phone.
  // BUG2 (note 3): a revision's online booking can be changed until it starts.
  const canChangeBooking = canReschedule && isOptionalSession(session) && displayStatus === "SCHEDULED";
  const hasActions =
    fastAttendanceOpen ||
    canEnd ||
    canDelete ||
    canSetSessionDiscount ||
    (!rosterReadOnly && (canCancelSession || canReschedule || canChangeHours));

  // AA6 (T17, T21) — "Change hours": its new hours, its own cut (money, so never
  // in support mode, and nothing to cut on a free session), its payments.
  const canVoid = ctxCan(ctx, "payment.void") && !moneyReadOnly(ctx);
  const hours = sessionHoursView(session, {
    live: displayStatus === "LIVE",
    activePayments: session.attendees.reduce(
      (count, attendee) => count + attendee.payments.filter((payment) => !payment.voided && !payment.refunded).length,
      0,
    ),
    canVoid,
    canChangeCut: canChangeHours && priced && !moneyReadOnly(ctx),
    exams: examLines(openExams, session, timeZone, locale),
  });

  const receiptCard = (
    <DetailCard title={t("receipt.title")} description={t("receipt.description")}>
      {/* AA7 (T18): the receipt that prints first; the full log is its Details tab. */}
      <ReceiptTabs
        receipt={
          <SessionReceiptShort
            receipt={receipt}
            showProfit={ctxCan(ctx, "center.profit.view")}
            locale={locale}
            timeZone={timeZone}
            showOpenNote={!closed && !rosterReadOnly}
          />
        }
        details={
          <SessionReceipt
            totals={receipt.totals}
            attendance={receipt.attendance}
            showProfit={ctxCan(ctx, "center.profit.view")}
            locale={locale}
            timeZone={timeZone}
            closure={receipt.closure}
            changes={receipt.changes}
            cutChanges={receipt.cutChanges}
            voids={receipt.voids}
            refunds={receipt.refunds}
            unpaid={receipt.unpaid}
            discounts={receipt.discounts}
            workbooks={receipt.workbooks}
            fastNames={receipt.fastNames}
            showOpenNote={!closed && !rosterReadOnly}
          />
        }
      />
      {closed ? (
        <LinkButton href={ROUTES.centerSessionPrint(session.id)} className="w-full sm:w-fit">
          <Printer className="size-4" aria-hidden />
          {t("receipt.print")}
        </LinkButton>
      ) : null}
      {ctxCan(ctx, "settlement.manage") ? (
        <div className="flex flex-col gap-2 border-t border-border-subtle pt-4">
          {/* Y12 (D-Y12): the teacher's share, paid in one step from here or
              from the settlements day view; once paid, its slip. */}
          {settlementRow?.state === "settled" ? (
            <>
              <p className="text-sm text-text-secondary">
                {t("settlement.paid", {
                  amount: formatMoney(settlementRow.figures.teacherShare, locale),
                  date: settlementRow.settlement?.paidAt ? formatDate(settlementRow.settlement.paidAt, locale) : "—",
                })}
                {settledBy ? (
                  <span className="block">
                    {tPaidWith("label")}: <PaidWithText parts={settledBy.parts} />
                  </span>
                ) : null}
              </p>
              {settledBy ? (
                <MethodRecord
                  method={settledMethods.get(settledBy.id)!}
                  methods={paymentMethods.map(({ id, name }) => ({ id, name }))}
                  about={teacherName}
                  timeZone={timeZone}
                  buttonClassName="w-full sm:w-fit"
                />
              ) : null}
              <LinkButton href={ROUTES.centerSettlementSlip(session.id)} className="w-full sm:w-fit">
                <Printer className="size-4" aria-hidden />
                {tSettlement("printSlip")}
              </LinkButton>
            </>
          ) : settlementRow?.state === "notSettled" ? (
            <>
              <p className="text-sm text-text-secondary">
                {t("settlement.notSettled", { amount: formatMoney(settlementRow.figures.payable, locale) })}
              </p>
              <PayTeacherButton
                sessionId={session.id}
                amount={settlementRow.figures.payable}
                teacherName={teacherName}
                methods={paymentMethods.map(({ id, name }) => ({ id, name }))}
                className="w-full sm:w-fit"
              />
            </>
          ) : settlementRow?.state === "olderPending" ? (
            <p className="text-sm text-text-secondary">{tSettlement("olderPendingHint")}</p>
          ) : closed ? (
            <p className="text-sm text-text-muted">{tSettlement("state.nothingToPay")}</p>
          ) : (
            <p className="text-sm text-text-muted">{t("settlement.notClosedHint")}</p>
          )}
        </div>
      ) : null}
    </DetailCard>
  );

  // BUG5 (note 28): both of the teacher's notes, to read — only the teacher writes them.
  const noteCard = <SessionNotesCard forStudents={session.studentNote} forBranch={session.description} />;
  // ADD1 (D-ADD1-4): "Check homework" — the session before's, inside the branch's window. Staff never write it.
  const homework = ctxCan(ctx, "homework.check")
    ? await homeworkToCheck(prisma, ctx.center.id, session.id, { floor: centreReadFloor(ctx), now: new Date() })
    : null;
  const homeworkCard = homework ? (
    <CheckHomeworkCard check={homework} action={checkHomeworkAsStaffAction} hidden={{ sessionId: session.id }} />
  ) : null;
  // ADD3: Contact is for whoever may see a student's phone. No number is on this page or in what it sends.
  const canContact = ctxCan(ctx, "student.manage");
  const tFollowUp = await getTranslations("FollowUp");
  const toTell = canContact
    ? await studentsToTell(prisma, { centerId: ctx.center.id, sessionId: session.id, floor: centreReadFloor(ctx), zone: centreTimeZone(ctx.settings), now: new Date(), locale })
    : null;
  const absent =
    canContact && closed
      ? roster.filter((row) => row.status === "ABSENT" && !row.notArrived).map((row) => ({ id: row.studentProfileId, name: row.name, studentCode: row.studentCode }))
      : [];
  // ADD6: a teacher's private student on these lists is the teacher's to tell.
  const contactPrivateOf = await privateStudentsAmong(prisma, ctx.center.id, [...(toTell?.students ?? []), ...absent].map((row) => row.id), locale);
  const withPrivate = (rows: readonly { id: string; name: string; studentCode: string }[]) =>
    rows.map((row) => ({ ...row, privateOf: contactPrivateOf.get(row.id)?.teachers }));
  const ownOf = (rows: readonly { id: string }[]) => rows.filter((row) => !contactPrivateOf.has(row.id)).length;
  // BUG5 (note 27): what one student pays and who gets what — only for staff who may see shares.
  const perStudent = ctxCan(ctx, "center.profit.view") ? pricePerStudent(session) : null;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={className}
        description={t("detailSubtitle", {
          teacher: teacherName,
          date: formatDate(session.date, locale),
        })}
        back={{ href: ROUTES.centerSessions, label: t("backToList") }}
        meta={
          <>
            <SessionKindBadge kind={kind} />
            <Badge variant={STATUS_BADGE[displayStatus]}>{tStatus(displayStatus)}</Badge>
            {session.backdatedAt ? <Badge variant="warning">{t("backdated.badge")}</Badge> : null}
            {session.priceSnapshot === 0 ? <Badge variant="warning">{t("zeroPriced")}</Badge> : null}
            {sessionDiscount ? <SessionDiscountBadge discount={sessionDiscount} /> : null}
            <span className="inline-flex items-center gap-1.5 tabular-nums">
              <Clock className="size-4 text-text-muted" aria-hidden />
              {formatTimeRange(session.startTime, session.endTime, locale)}
            </span>
            {sessionRoomNames ? (
              <span className="inline-flex items-center gap-1.5">
                <DoorOpen className="size-4 text-text-muted" aria-hidden />
                {sessionRoomNames}
              </span>
            ) : null}
            {isOptionalSession(session) ? (
              // Y16 (D-Y16): a revision's own seats and online booking.
              <span className="inline-flex items-center gap-1.5">
                <Users className="size-4 text-text-muted" aria-hidden />
                {[
                  session.seatLimit !== null
                    ? t("revisionInfo.seats", { count: session.seatLimit })
                    : t("revisionInfo.seatsRooms"),
                  t("revisionInfo.booking", { mode: t(`newSession.revision.modes.${session.bookingMode ?? "OFF"}`) }),
                ].join(" · ")}
              </span>
            ) : null}
            {displayStatus === "RESCHEDULED" && session.rescheduledToId ? (
              <LinkButton href={ROUTES.centerSession(session.rescheduledToId)}>
                {t("lifecycle.viewNewSession")}
              </LinkButton>
            ) : null}
          </>
        }
        action={
          hasActions ? (
            <ActionBar inHeader>
              {fastAttendanceOpen ? (
                <LinkButton href={`${ROUTES.centerFastAttendance}?session=${encodeURIComponent(session.id)}`}>
                  <Zap className="size-4" aria-hidden />
                  {tFast("open")}
                </LinkButton>
              ) : null}
              {canEnd ? <EndSessionButton sessionId={session.id} /> : null}
              <SessionLifecycleActions
                sessionId={session.id}
                date={dateKey(session.date)}
                startTime={session.startTime}
                endTime={session.endTime}
                teacherId={session.teacherId}
                classGroupId={session.classGroupId}
                locked={rosterReadOnly}
                canCancel={canCancelSession}
                canReschedule={canReschedule}
                canChangeHours={canChangeHours}
                hours={hours}
                canVoid={canVoid}
                canRefund={ctxCan(ctx, "payment.refund") && !moneyReadOnly(ctx)}
                roomSet={{
                  rooms: rooms.map((room) => ({
                    id: room.id,
                    name: room.name,
                    capacity: room.capacity,
                    active: room.active,
                  })),
                  roomLinks,
                  roomId: session.roomId ?? "",
                  extraRoomIds: session.roomId
                    ? session.extraRooms.map((extra) => extra.roomId)
                    : [],
                  noneLabel: tCommon("none"),
                }}
              />
              {canSetSessionDiscount ? (
                <SessionDiscountButton sessionId={session.id} discount={sessionDiscount} />
              ) : null}
              {canChangeBooking ? (
                <RevisionBookingButton sessionId={session.id} mode={session.bookingMode ?? "OFF"} />
              ) : null}
              {canDelete ? <DeleteSessionButton sessionId={session.id} /> : null}
            </ActionBar>
          ) : null
        }
      />

      {receipt.closure ? (
        <div
          role="status"
          className="flex items-start gap-3 rounded-xl border border-border bg-surface-subtle px-4 py-3 text-sm"
        >
          <Lock className="mt-0.5 size-4 shrink-0 text-text-secondary" aria-hidden />
          <div className="flex min-w-0 flex-col gap-1">
            <p className="font-medium text-text-primary">
              {receipt.closure.closeMode === "AUTO"
                ? tClosure("closedAuto", {
                    time: formatDateTime(receipt.closure.closedAt, locale, timeZone),
                  })
                : receipt.closure.closedByName
                  ? tClosure("closedManual", {
                      time: formatDateTime(receipt.closure.closedAt, locale, timeZone),
                      name: receipt.closure.closedByName,
                    })
                  : tClosure("closedManualUnknown", {
                      time: formatDateTime(receipt.closure.closedAt, locale, timeZone),
                    })}
            </p>
            <p className="text-text-secondary">{tClosure("locked")}</p>
          </div>
        </div>
      ) : session.backdatedAt && !rosterReadOnly ? (
        // AA5 (D-AA5-2) — open because it was added today, not because it is today's.
        <FormMessage tone="warning">{t("backdated.notice")}</FormMessage>
      ) : canEnd || canDelete ? (
        // What the bar's destructive verbs do, in one place under the header.
        <div className="flex flex-col gap-1 text-xs text-text-muted">
          {canEnd ? <p>{tEnd("hint")}</p> : null}
          {canDelete ? <p>{t("deleteSession.hint")}</p> : null}
        </div>
      ) : null}

      {/* ADD3 (D-ADD3-9): whom to tell that it is cancelled or moved, and once it is closed, who was absent. */}
      {toTell && toTell.students.length > 0 ? (
        <ContactListCard
          title={tFollowUp("tell.title", { count: formatNumber(toTell.students.length, locale) })}
          description={
            toTell.change.kind === "sessionMoved"
              ? tFollowUp("tell.moved", { date: formatDay(toTell.change.newDate, locale), time: formatTime(toTell.change.newTime, locale) })
              : tFollowUp("tell.cancelled")
          }
          sessionId={session.id}
          students={withPrivate(toTell.students)}
          moreLabel={tFollowUp("more", { count: formatNumber(ownOf(toTell.students), locale) })}
          apartLabel={tFollowUp("apart")}
        />
      ) : null}
      {absent.length > 0 ? (
        <ContactListCard
          title={tFollowUp("absent.title", { count: formatNumber(absent.length, locale) })}
          description={tFollowUp("absent.description")}
          sessionId={session.id}
          students={withPrivate(absent)}
          moreLabel={tFollowUp("more", { count: formatNumber(ownOf(absent), locale) })}
          apartLabel={tFollowUp("apart")}
        />
      ) : null}

      {/* Z15 (D-Z15) — the roster is a full-width card grid (1 / 2 / 3 columns), so it
          sits in `top`, above the columns; the receipt (the record, with its own
          tiles and tables) takes the wide column and the facts the narrow one.
          Every section flows with the page (no sticky column — U2, Z15). */}
      <DetailLayout
        top={
          <SessionCheckInProvider
            sessionId={session.id}
            priceLabel={session.priceSnapshot > 0 ? formatMoney(session.priceSnapshot, locale) : null}
            paymentMethods={paymentMethods.map(({ id, name }) => ({ id, name }))}
            canRecordPayment={canRecordPayment}
            bookedStudentIds={bookedProfiles.map((profile) => profile.id)}
            mode={future ? "future" : "checkIn"}
            hasClass={session.classGroupId !== null && !isOptionalSession(session)}
            canEnrol={canEnrol}
            canBook={canBook}
            discount={discountSetup}
            workbooks={purchaseOffers}
            backdated={session.backdatedAt !== null}
          >
          <BranchWorkbookScope>
          <DetailCard title={t("roster.title")} description={closed ? t("roster.closedDescription") : t("roster.description")}>
            <SessionRoster
              sessionId={session.id}
              rows={roster}
              canRecord={canCheckIn}
              canCorrect={ctxCan(ctx, "attendance.correct")}
              canRecordPayment={canRecordPayment}
              canVoid={ctxCan(ctx, "payment.void")}
              canRefund={ctxCan(ctx, "payment.refund")}
              paymentMethods={paymentMethods.map(({ id, name }) => ({ id, name }))}
              readOnly={rosterReadOnly}
              discount={discountSetup}
              workbookOffers={purchaseOffers}
              canVoidWorkbook={canSellWorkbooks}
              canContact={canContact}
              timeZone={timeZone}
            />

            <BookedNotArrived
              students={bookedNotArrived}
              canCheckIn={canCheckInHere}
              contactSessionId={canContact ? session.id : undefined}
              cancelAction={canCancelBooking ? cancelBookingAction : undefined}
            />

            {rosterReadOnly ? null : (
              <div className="border-t border-border pt-4">
                <p className="mb-2 text-sm font-medium text-text-primary">
                  {t("addAttendee.title")}
                </p>
                {future ? (
                  <p className="mb-3 text-xs text-text-muted">
                    {isOptionalSession(session)
                      ? t("addAttendee.revisionFuture")
                      : session.classGroupId
                        ? t("addAttendee.futureHint")
                        : t("addAttendee.oneOffFuture")}
                  </p>
                ) : null}
                {canAdd ? <AddAttendeeSearch sessionId={session.id} value={query} /> : null}
                {future && !session.classGroupId && !isOptionalSession(session) ? null : (
                  <div className="mt-4">
                    <ResultsRegion>
                      <AddAttendeePanel
                        sessionId={session.id}
                        candidates={candidates}
                        hasQuery={query.length > 0}
                        canCheckIn={canAdd}
                        future={future}
                        joinChoice={
                          session.classGroupId && !isOptionalSession(session)
                            ? canEnrol
                              ? "enabled"
                              : "noPermission"
                            : "hidden"
                        }
                        canBook={canBook}
                        query={query}
                        newStudent={
                          newGrades && newSystems
                            ? {
                                ...newStudentOptions(newGrades, newSystems, { inactive: tCommon("inactive"), none: tCommon("none") }),
                                study: session.classGroup ?? session,
                              }
                            : undefined
                        }
                      />
                    </ResultsRegion>
                  </div>
                )}
              </div>
            )}
          </DetailCard>
          </BranchWorkbookScope>
          {/* ADD8 — absent when nobody came this way: most sessions have none. */}
          {fastNames.length > 0 ? (
            <DetailCard title={tFast("list.title", { count: fastNames.length })} description={tFast("list.description")}>
              <FastNames
                rows={fastNames}
                rights={{
                  rename: canAddNames,
                  remove: ctxCan(ctx, "attendance.correct"),
                  recordPayment: canRecordPayment,
                  void: ctxCan(ctx, "payment.void"),
                  refund: ctxCan(ctx, "payment.refund"),
                }}
                paymentMethods={paymentMethods.map(({ id, name }) => ({ id, name }))}
                discount={discountSetup}
                readOnly={rosterReadOnly}
                timeZone={timeZone}
              />
            </DetailCard>
          ) : null}
          </SessionCheckInProvider>
        }
        // UI1: while a session is open its receipt is short, so the note joins the wide
        // column and the two end closer; a closed one has the long list of payments.
        main={
          rosterReadOnly ? (
            <>
              {receiptCard}
              {homeworkCard}
            </>
          ) : (
            <>
              {homeworkCard}
              {receiptCard}
              {noteCard}
            </>
          )
        }
        side={
          <BranchWorkbookScope>
            {/* Y14 (D-Y14) — the workbooks this session offers, attach, sell. */}
            {workbookCardShown && (offered.length > 0 || (canManageWorkbooks && !rosterReadOnly)) ? (
              <DetailCard title={t("workbooks.title")} description={t("workbooks.description")}>
                <SessionWorkbooksCard
                  sessionId={session.id}
                  offered={offered.map(({ id, title, price, onHand, active, source, buyerRule }) => ({
                    id,
                    title,
                    price,
                    onHand,
                    active,
                    source,
                    buyerRule: buyerRuleValue(buyerRule),
                  }))}
                  attachable={branchWorkbooks
                    .filter((workbook) => !offered.some((row) => row.id === workbook.id))
                    .map((workbook) => ({ value: workbook.id, label: workbook.title }))}
                  methods={paymentMethods.map(({ id, name }) => ({ value: id, label: name }))}
                  canManage={canManageWorkbooks && !rosterReadOnly}
                  canSell={canSellWorkbooks && !rosterReadOnly && !future}
                  canView={canViewWorkbooks}
                />
              </DetailCard>
            ) : null}
            {rosterReadOnly ? noteCard : null}
            <DetailCard title={t("context.title")} contentClassName="gap-0">
              {/* `stacked`: in the one-third column a side label left the value
                  too narrow, so a combined room set or a long time range wrapped
                  word by word; label over value, every value wraps in full. */}
              <DetailRow stacked label={t("fields.date")} value={formatDate(session.date, locale)} />
              <DetailRow
                stacked
                label={t("fields.time")}
                value={formatTimeRange(session.startTime, session.endTime, locale)}
              />
              <DetailRow stacked label={t("fields.room")} value={sessionRoomNames || tCommon("none")} />
              <DetailRow stacked label={t("fields.status")} value={tStatus(displayStatus)} />
              {session.rescheduledFrom ? (
                <DetailRow
                  stacked
                  label={t("fields.movedFrom")}
                  value={t("slot", {
                    date: formatDay(session.rescheduledFrom.date, locale),
                    time: formatTime(session.rescheduledFrom.startTime, locale),
                  })}
                />
              ) : null}
              {sessionRooms.length > 0 ? (
                <DetailRow
                  stacked
                  label={t("fields.seats")}
                  value={
                    sessionSeats > 0
                      ? formatNumber(sessionSeats, locale)
                      : t("fields.seatsUnlimited")
                  }
                />
              ) : null}
              <DetailRow stacked label={t("fields.price")} value={formatMoney(session.priceSnapshot, locale)} />
              {perStudent ? (
                <>
                  <DetailRow stacked label={t("fields.branchPart")} value={formatMoney(perStudent.centerShare, locale)} />
                  <DetailRow stacked label={t("fields.teacherPart")} value={formatMoney(perStudent.teacherShare, locale)} />
                </>
              ) : null}
            </DetailCard>
          </BranchWorkbookScope>
        }
      />
    </div>
  );
}
