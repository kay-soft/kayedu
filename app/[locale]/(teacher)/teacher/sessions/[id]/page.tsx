import { notFound } from "next/navigation";
import { Users } from "lucide-react";
import { getLocale, getTranslations } from "next-intl/server";

import { cancelAddedStudentAction, cancelOwnBookingAction } from "@/app/[locale]/(teacher)/teacher/approvals/actions";
import {
  fileScheduleRequestAction,
  withdrawRequestAction,
} from "@/app/[locale]/(teacher)/teacher/classes/schedule-request-actions";
import { AddOwnStudent } from "@/components/teacher/add-own-student";
import { ContactListCard } from "@/components/student-contact/contact-list-card";
import { OwnContactButton, OwnPhone } from "@/components/teacher/own-phone";
import { TellStudentsCard } from "@/components/teacher/tell-students-card";
import { ownStudentsToTell } from "@/lib/db/private-contact-card";
import { ownPhonesOf } from "@/lib/db/private-contacts";
import { bringRight } from "@/lib/db/private-right";
import { ScheduleRequestDialog } from "@/components/teacher/schedule-request-dialog";
import { WithdrawRequestButton } from "@/components/teacher/withdraw-request-button";
import { branchName } from "@/lib/branch-name";
import { pendingScheduleRequestsFor } from "@/lib/db/schedule-requests";
import { dateKey, todayInTimezone } from "@/lib/scheduling";
import { readRescheduleRequest, requestsAllowed } from "@/lib/teacher-requests";
import { SessionDescriptionForm } from "@/app/[locale]/(teacher)/teacher/sessions/[id]/description-form";
import { saveTeacherStudentNoteAction } from "@/app/[locale]/(teacher)/teacher/sessions/student-note-actions";
import { checkHomeworkAction, giveHomeworkAction } from "@/app/[locale]/(teacher)/teacher/sessions/homework-actions";
import { CheckHomeworkCard, GiveHomeworkCard } from "@/components/shared/notebook-cards";
import { StudentNoteCard } from "@/components/shared/student-note-card";
import { BeforeSessionCard } from "@/components/teacher/before-session";
import { RequiredCard } from "@/components/teacher/required-card";
import { FastNameList } from "@/components/shared/fast-name-list";
import { NotLetInNote } from "@/components/shared/not-let-in-note";
import { notLetInAt, requiredAtSession } from "@/lib/db/required-entry";
import { beforeSession, givenHomework, homeworkToCheck } from "@/lib/db/notebook-homework";
import { sessionStartsAt } from "@/lib/expected-at";
import { studentNoteLock } from "@/lib/db/session-notes";
import { LinkedAssessments } from "@/app/[locale]/(teacher)/teacher/assessments/linked-assessments";
import { SessionReceipt } from "@/app/[locale]/(center)/sessions/[id]/session-receipt";
import { SessionReceiptShort } from "@/app/[locale]/(center)/sessions/[id]/session-receipt-short";
import { loadSessionReceiptView } from "@/app/[locale]/(center)/sessions/[id]/receipt-data";
import { CancelBookingButton } from "@/components/center/cancel-booking-button";
import { PageHeader } from "@/components/shared/page-header";
import { ReceiptTabs } from "@/components/shared/receipt-tabs";
import { SessionKindBadge } from "@/components/shared/session-kind-badge";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { ctxCan } from "@/lib/auth/tenant";
import { findInBranches, getTeacherScope, showsBranches } from "@/lib/auth/teacher-scope";
import { consecutiveAbsenceCount } from "@/lib/db/attendance";
import { prisma } from "@/lib/db/client";
import { scoped } from "@/lib/db/scoped";
import { teacherPortalHistoryFloor } from "@/lib/db/teacher-portal";
import { isWithinVisibilityWindow } from "@/lib/db/visibility";
import { pricePerStudent } from "@/lib/db/session-hours";
import { closeSessionIfDayOver, sessionTimeZone } from "@/lib/db/session-lifecycle";
import { deriveSessionDisplayStatus } from "@/lib/db/sessions";
import { sessionDisplayName, sessionKind, sessionLabelParts } from "@/lib/session-label";
import { ATTENDANCE_BADGE, attendanceDisplay } from "@/lib/attendance-rules";
import { formatDate, formatDay, formatMoney, formatNumber, formatTime, formatTimeRange } from "@/lib/format";
import { ROUTES } from "@/lib/routes";
import { DEFAULT_TIMEZONE } from "@/lib/scheduling";
import { EmptyState } from "@/components/shared/empty-state";
import { LinkButton } from "@/components/shared/link-button";
import { Link } from "@/lib/i18n/navigation";
import { newStudentOptions } from "@/lib/new-student-prefill";
import { localDisplayName } from "@/lib/person-name";

const STATUS_BADGE = {
  SCHEDULED: "info",
  LIVE: "success",
  COMPLETED: "neutral",
  CANCELLED: "danger",
  RESCHEDULED: "warning",
} as const;

/**
 * A teacher's own session detail (spec §4.2 item 2): grade, roster/attendance
 * (read-only — marking attendance/payment stays a center-staff action),
 * absent count, earning + center earning (this is the teacher's own session,
 * so `showProfit` is unconditional — unlike the center's receipt, which gates
 * it on `center.profit.view`), print, and a description edit.
 *
 * The id resolves through `findDetailById` (centerId-scoped) and is then
 * re-checked against `teacherId` — a session belonging to another teacher at
 * the same center must 404 here exactly like a foreign center's id would.
 * U7: the session's branch is found by the same scoped lookup at each branch
 * in view (`findInBranches`); everything below reads and acts at that branch.
 */
export default async function TeacherSessionDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const scope = await getTeacherScope();
  const { id } = await params;

  const hit = await findInBranches(scope.inView, async (branch) => {
    const row = await scoped(branch).sessions.findById(id);
    return row && row.teacherId === branch.user.id ? row : null;
  });
  if (!hit) notFound();
  const { ctx, found: owned } = hit!;
  const db = scoped(ctx);
  // U6: a session older than the teacher's own history preference is out of view.
  if (!isWithinVisibilityWindow(owned.date, teacherPortalHistoryFloor(ctx))) notFound();
  // R2's lazy end-of-day close, on read (lib/db/session-lifecycle.ts).
  await closeSessionIfDayOver(prisma, ctx.center.id, id);
  const session = await db.sessions.findDetailById(id);
  if (!session || session.teacherId !== ctx.user.id) notFound();

  const t = await getTranslations("TeacherSessions");
  const tAttendance = await getTranslations("Sessions.attendance");
  const tStatus = await getTranslations("Sessions.status");
  const tSessions = await getTranslations("Sessions");
  const tCommon = await getTranslations("Settings.common");
  const tFast = await getTranslations("FastAttendance.list");
  const tScope = await getTranslations("TeacherScope");
  const locale = await getLocale();

  // D-14 — the session's own frozen timezone.
  const timeZone = sessionTimeZone(session, ctx.settings?.timezone ?? DEFAULT_TIMEZONE);
  const receipt = await loadSessionReceiptView(ctx.center.id, session, timeZone);

  const closed = session.closedAt !== null;
  // ADD5 (D-ADD5-8): who came and was not let in.
  const notLetIn = await notLetInAt(prisma, ctx.center.id, session.id);
  const roster = await Promise.all(
    session.attendees
      .filter((attendee) => attendee.studentProfileId)
      .map(async (attendee) => ({
        id: attendee.id,
        studentProfileId: attendee.studentProfileId!,
        name: localDisplayName(attendee.studentProfile!, attendee.studentProfile!.user, locale),
        studentCode: attendee.studentProfile!.studentCode,
        // T5 — "Not arrived", never Absent, for a live ABSENT row or a drop-in's.
        status: attendanceDisplay(attendee, closed),
        isDropIn: attendee.isDropIn,
        notLetIn: notLetIn.get(attendee.studentProfileId!) ?? null,
        // An absence streak is per class; a one-time session (R5) has none.
        consecutiveAbsences:
          attendanceDisplay(attendee, closed) === "ABSENT" && session.classGroupId
            ? await consecutiveAbsenceCount(
                prisma,
                ctx.center.id,
                session.classGroupId,
                attendee.studentProfileId!,
                session.date,
              )
            : 0,
      })),
  );

  const displayStatus = deriveSessionDisplayStatus(
    session,
    new Date(),
    timeZone,
  );
  // T7 (F6): students who booked this one session online and have not arrived.
  // A booking names the global User; its branch profile exists from confirmation on.
  const tBooked = await getTranslations("Sessions.booked");
  const confirmedBookings = await db.sessionBookings.listConfirmedForSession(session.id);
  const bookedProfiles =
    confirmedBookings.length > 0
      ? await db.students.search({
          where: { userId: { in: confirmedBookings.map((booking) => booking.studentId) } },
          take: confirmedBookings.length,
        })
      : [];
  const arrivedProfileIds = new Set(session.attendees.map((attendee) => attendee.studentProfileId));
  const bookingByUserId = new Map(confirmedBookings.map((booking) => [booking.studentId, booking]));
  const bookedNotArrived = bookedProfiles
    .filter((profile) => !arrivedProfileIds.has(profile.id))
    .map((profile) => ({
      booking: bookingByUserId.get(profile.userId)!,
      studentProfileId: profile.id,
      name: localDisplayName(profile, profile.user, locale),
      studentCode: profile.studentCode,
    }));
  // Cancelling is the same gate as confirming (`reservation.manage.own`); the
  // action pins the booking to a class this teacher teaches. BUG5: a student they
  // added themselves is theirs to take back, with `student.manage.own`.
  const bookingsOpen = !closed && displayStatus !== "CANCELLED" && displayStatus !== "RESCHEDULED";
  const mayAnswerBookings = bookingsOpen && ctxCan(ctx, "reservation.manage.own");
  const mayManageStudents = ctxCan(ctx, "student.manage.own");
  const cancelActionFor = (createdByStaffId: string | null) =>
    mayAnswerBookings
      ? cancelOwnBookingAction
      : bookingsOpen && mayManageStudents && createdByStaffId === ctx.user.id
        ? cancelAddedStudentAction
        : null;
  // BUG5 (note 25): one student, for this session only, until it ends.
  const canAdd = mayManageStudents && !closed && (displayStatus === "SCHEDULED" || displayStatus === "LIVE");
  const [grades, systems] = canAdd ? await Promise.all([db.grades.list(), db.educationSystems.list()]) : [[], []];
  // ADD6: may they bring private students here now, and the numbers they have themselves (never the branch's).
  const [right, ownPhones, tMany] = await Promise.all([
    canAdd ? bringRight(prisma, { centerId: ctx.center.id, teacherUserId: ctx.user.id }) : null,
    ownPhonesOf(prisma, { teacherUserId: ctx.user.id }, {
      centerId: ctx.center.id,
      studentProfileIds: [...roster, ...bookedNotArrived].map((row) => row.studentProfileId),
    }),
    getTranslations("BringMany"),
  ]);
  // ADD7 (D-ADD7-12): it was cancelled or moved, and these students of theirs expected it; and who of theirs was absent.
  const toTell = await ownStudentsToTell(prisma, { viewer: { teacherUserId: ctx.user.id }, centerId: ctx.center.id, sessionId: session.id, locale });
  const absentOwn = closed
    ? roster
        .filter((row) => row.status === "ABSENT" && (ownPhones.get(row.studentProfileId)?.phone || ownPhones.get(row.studentProfileId)?.parentPhone))
        .map((row) => ({ id: row.studentProfileId, name: row.name, studentCode: row.studentCode }))
    : [];
  const [tOwn, tFollowUp] = await Promise.all([getTranslations("OwnContact"), getTranslations("FollowUp")]);
  const newStudent = newStudentOptions(grades, systems, { inactive: tCommon("inactive"), none: tCommon("none") });
  const study = session.classGroup ?? session;
  const className = sessionDisplayName(locale, session);
  // BUG5 (note 27): what one student pays and who gets what, under the same cell as the receipt's money (SEC-15).
  const perStudent = ctxCan(ctx, "analytics.own.view") ? pricePerStudent(session) : null;
  // A class session's grade and system are its class's; a one-time session's are its own (R5, AA4).
  const grade = sessionLabelParts(locale, session).gradeName ?? tCommon("none");
  const absentCount = roster.filter((row) => row.status === "ABSENT").length;

  // Y10 (D-Y10): ask the branch to reschedule or cancel this session — where it
  // grants `changeRequest.create` and trusts the teacher, while the session is
  // open and not past. A request already waiting shows with Withdraw instead.
  const tRequests = await getTranslations("ScheduleRequests");
  const todayIso = dateKey(todayInTimezone(timeZone, new Date()));
  const canRequest =
    ctxCan(ctx, "changeRequest.create") &&
    requestsAllowed(ctx.membership?.isTrustedTeacher, ctx.settings) &&
    !closed &&
    (displayStatus === "SCHEDULED" || displayStatus === "LIVE") &&
    dateKey(session.date) >= todayIso;
  const waiting = canRequest
    ? (await pendingScheduleRequestsFor(prisma, { centerId: ctx.center.id, teacherUserId: ctx.user.id })).find(
        (row) => row.target.sessionId === session.id,
      )
    : undefined;
  // ADD1 (D-ADD1): the notebook homework given here and checked here, and what to know on the way in.
  const now = new Date();
  const history = { floor: teacherPortalHistoryFloor(ctx), now };
  const [given, check, before, required] = await Promise.all([
    givenHomework(prisma, ctx.center.id, session.id, now),
    homeworkToCheck(prisma, ctx.center.id, session.id, history),
    displayStatus === "SCHEDULED" || displayStatus === "LIVE"
      ? beforeSession(prisma, {
          centerId: ctx.center.id,
          sessionId: session.id,
          teacherUserId: ctx.user.id,
          assessments: ctxCan(ctx, "assessment.manage.own"),
          ...history,
        })
      : null,
    // ADD5 (D-ADD5-9): what this session requires, and who did not do it — before it starts and after.
    ctxCan(ctx, "assessment.manage.own") ? requiredAtSession(prisma, ctx.center.id, session.id, now) : null,
  ]);
  const homeworkPlace = { centerId: ctx.center.id, sessionId: session.id };
  const requestContext = `${sessionDisplayName(locale, session)} — ${formatDay(session.date, locale)} · ${formatTimeRange(session.startTime, session.endTime, locale)}`;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={className}
        description={t("detailSubtitle", {
          grade,
          date: formatDate(session.date, locale),
        })}
        back={{ href: ROUTES.teacherSessions, label: t("backToList") }}
        action={
          <div className="flex flex-wrap items-center gap-2">
            <SessionKindBadge kind={sessionKind(session)} />
            <Badge variant={STATUS_BADGE[displayStatus]}>{tStatus(displayStatus)}</Badge>
            <LinkButton href={ROUTES.teacherSessionPrint(session.id)}>
              {t("printAction")}
            </LinkButton>
          </div>
        }
      />

      {toTell ? <TellStudentsCard tell={toTell} studentHref={ROUTES.teacherStudent} /> : null}
      {absentOwn.length > 0 ? (
        <ContactListCard
          title={tOwn("absent.title", { count: formatNumber(absentOwn.length, locale) })}
          description={tOwn("absent.description")}
          sessionId={session.id}
          students={absentOwn}
          studentHref={ROUTES.teacherStudent}
          moreLabel={tFollowUp("more", { count: formatNumber(absentOwn.length, locale) })}
        />
      ) : null}

      <div className="grid gap-6 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] xl:items-start">
        <div className="flex min-w-0 flex-col gap-6">
          {before ? <BeforeSessionCard before={before} /> : null}
          <RequiredCard required={required} />
          {/* ADD1: the short one first — on a phone the list below it is a class long. */}
          {given ? <GiveHomeworkCard given={given} action={giveHomeworkAction} hidden={homeworkPlace} /> : null}
          {check ? <CheckHomeworkCard check={check} action={checkHomeworkAction} hidden={homeworkPlace} /> : null}
          <Card>
            <CardHeader>
              <CardTitle>{t("roster.title")}</CardTitle>
              <CardDescription>
                {t("roster.description", { absent: absentCount })}
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
              {canAdd ? (
                <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
                  <AddOwnStudent
                    centerId={ctx.center.id}
                    place={{ kind: "session", id: session.id }}
                    grades={newStudent.grades}
                    systems={newStudent.systems}
                    study={{ gradeId: study.gradeId, educationSystemId: study.educationSystemId }}
                    bring={right?.state ?? "off"}
                  />
                  {right?.state === "on" ? (
                    <LinkButton href={ROUTES.teacherBringStudents({ kind: "session", id: session.id })} variant="outline">
                      {tMany("open")}
                    </LinkButton>
                  ) : null}
                </div>
              ) : null}
              {roster.length === 0 ? (
                <EmptyState compact icon={<Users />} title={t("roster.empty")} description={t("roster.emptyHint")} />
              ) : (
                // UI1: two across where the card is wide, so 21 students are not 21 rows beside a short earnings card.
                <div className="@container">
                <ul className="grid gap-2 @2xl:grid-cols-2 @5xl:grid-cols-3">
                  {roster.map((row) => (
                    <li
                      key={row.id}
                      className="flex items-center justify-between gap-2 rounded-xl border border-border p-3"
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-medium break-words text-text-primary">
                          {row.name}
                        </p>
                        <p className="mt-1 flex flex-wrap items-center gap-x-2 text-xs text-text-muted">
                          <span dir="ltr">{row.studentCode}</span>
                          {row.isDropIn ? <span>{t("roster.dropIn")}</span> : null}
                          <OwnPhone phone={ownPhones.get(row.studentProfileId)?.phone} />
                        </p>
                        {row.notLetIn ? <NotLetInNote type={row.notLetIn} className="mt-1" /> : null}
                        {row.status === "ABSENT" && row.consecutiveAbsences >= 2 ? (
                          <p className="mt-1 text-xs font-medium text-danger-fg">
                            {t("roster.consecutiveAbsentAlert", {
                              count: row.consecutiveAbsences,
                            })}
                          </p>
                        ) : null}
                      </div>
                      <span className="inline-flex shrink-0 items-center gap-1">
                        <Badge variant={ATTENDANCE_BADGE[row.status]}>{tAttendance(row.status)}</Badge>
                        <OwnContactButton own={ownPhones.get(row.studentProfileId)} studentProfileId={row.studentProfileId} name={row.name} place={{ kind: "session", sessionId: session.id }} />
                      </span>
                    </li>
                  ))}
                </ul>
                </div>
              )}
            </CardContent>
          </Card>

          {/* ADD8 (D-ADD8-10): who came by a name alone. The branch's to add and to correct. */}
          {receipt.fastNames.length > 0 ? (
            <Card>
              <CardHeader>
                <CardTitle>{tFast("title", { count: receipt.fastNames.length })}</CardTitle>
                <CardDescription>{tFast("description")}</CardDescription>
              </CardHeader>
              <CardContent>
                <FastNameList names={receipt.fastNames.map((line) => line.name)} />
              </CardContent>
            </Card>
          ) : null}

          {bookedNotArrived.length > 0 ? (
            <Card>
              <CardHeader>
                <CardTitle>{tBooked("notArrived", { count: bookedNotArrived.length })}</CardTitle>
              </CardHeader>
              <CardContent>
                <ul className="flex flex-col gap-2">
                  {bookedNotArrived.map((student) => {
                    const cancelAction = cancelActionFor(student.booking.createdByStaffId);
                    return (
                    <li
                      key={student.booking.id}
                      className="flex flex-col gap-2 rounded-xl border border-border p-3 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        <div className="min-w-0">
                          <p className="truncate text-sm font-medium text-text-primary">{student.name}</p>
                          <p className="flex flex-wrap items-center gap-x-2 text-xs text-text-muted">
                            <span dir="ltr">{student.studentCode}</span>
                            <OwnPhone phone={ownPhones.get(student.studentProfileId)?.phone} />
                          </p>
                        </div>
                        <Badge variant="info">{tBooked("badge")}</Badge>
                      </div>
                      <span className="inline-flex items-center gap-1 empty:hidden">
                        <OwnContactButton own={ownPhones.get(student.studentProfileId)} studentProfileId={student.studentProfileId} name={student.name} place={{ kind: "session", sessionId: session.id }} />
                        {cancelAction ? (
                          <CancelBookingButton id={student.booking.id} centerId={ctx.center.id} action={cancelAction} />
                        ) : null}
                      </span>
                    </li>
                    );
                  })}
                </ul>
              </CardContent>
            </Card>
          ) : null}

          {/* AA12 (T36, D-AA12-1): what the session's students read — editable until it starts. */}
          <StudentNoteCard
            note={session.studentNote}
            lock={studentNoteLock(session, timeZone, new Date())}
            startsAt={sessionStartsAt(session, timeZone)}
            timeZone={timeZone}
            action={saveTeacherStudentNoteAction}
            hidden={{ centerId: ctx.center.id, sessionId: session.id }}
          />

          <Card>
            <CardHeader>
              <CardTitle>{t("description.title")}</CardTitle>
              <CardDescription>
                {/* M10's edit deadline, as this branch set it (SYS: the copy used to say none existed). */}
                {ctx.settings?.teacherEditDeadlineHours
                  ? t("description.hintDeadline", { hours: ctx.settings.teacherEditDeadlineHours })
                  : t("description.hintNoDeadline")}
              </CardDescription>
            </CardHeader>
            <CardContent>
              <SessionDescriptionForm
                centerId={ctx.center.id}
                sessionId={session.id}
                description={session.description ?? ""}
              />
            </CardContent>
          </Card>

          {/* W2: homework set from this session (D-W03); the card renders nothing without the branch's grant. */}
          <LinkedAssessments
            ctx={ctx}
            kind="session"
            sessionId={session.id}
            classGroupId={session.classGroupId}
            canCreate={displayStatus !== "CANCELLED" && displayStatus !== "RESCHEDULED"}
            isExam={session.kind === "EXAM"}
          />
        </div>

        <div className="flex flex-col gap-6">
          {canRequest ? (
            <Card>
              <CardHeader>
                <CardTitle>{tRequests("askTitle")}</CardTitle>
                <CardDescription>{tRequests("branchDecides")}</CardDescription>
              </CardHeader>
              <CardContent className="flex flex-col gap-3">
                {waiting ? (
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <p className="flex min-w-0 flex-wrap items-center gap-2 text-sm text-text-primary">
                      <Badge variant="warning">
                        {tRequests(waiting.status === "AWAITING_TEACHER" ? "waitingForYou" : "waiting")}
                      </Badge>
                      {waiting.type === "RESCHEDULE_SESSION"
                        ? tRequests("reschedulePendingLine", {
                            slot: (() => {
                              const next = readRescheduleRequest(waiting.payload);
                              return `${formatDay(new Date(`${next.date}T00:00:00.000Z`), locale)} · ${formatTimeRange(next.startTime, next.endTime, locale)}`;
                            })(),
                          })
                        : tRequests("cancelPendingLine")}
                    </p>
                    {/* AA14 (U4): the branch offered something else — the answer is on Approvals. */}
                    {waiting.status === "AWAITING_TEACHER" ? (
                      <LinkButton href={ROUTES.teacherApprovals} variant="outline">
                        {tRequests("seeOffer")}
                      </LinkButton>
                    ) : null}
                    <WithdrawRequestButton id={waiting.id} centerId={ctx.center.id} action={withdrawRequestAction} />
                  </div>
                ) : (
                  <div className="grid gap-2 sm:grid-cols-2">
                    <ScheduleRequestDialog
                      target={{
                        kind: "reschedule",
                        sessionId: session.id,
                        date: dateKey(session.date),
                        startTime: session.startTime,
                        endTime: session.endTime,
                      }}
                      centerId={ctx.center.id}
                      todayIso={todayIso}
                      context={requestContext}
                      action={fileScheduleRequestAction}
                    />
                    <ScheduleRequestDialog
                      target={{ kind: "cancel", sessionId: session.id }}
                      centerId={ctx.center.id}
                      todayIso={todayIso}
                      context={requestContext}
                      action={fileScheduleRequestAction}
                    />
                  </div>
                )}
              </CardContent>
            </Card>
          ) : null}
          <Card>
            <CardHeader>
              <CardTitle>{t("context.title")}</CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col gap-2 text-sm">
              {showsBranches(scope) ? (
                <div className="flex justify-between gap-3">
                  <span className="text-text-secondary">{tScope("branch")}</span>
                  <span className="min-w-0 text-end font-medium break-words text-text-primary">{branchName(ctx.center, locale)}</span>
                </div>
              ) : null}
              {/* W2: the class page opens for the class's own teacher only (a per-session cover sees no link). */}
              {session.classGroup && session.classGroup.teacherId === ctx.user.id ? (
                <div className="flex justify-between gap-3">
                  <span className="text-text-secondary">{t("fields.class")}</span>
                  <Link
                    href={ROUTES.teacherClass(session.classGroup.id)}
                    className="min-w-0 text-end font-medium break-words text-brand underline-offset-4 hover:underline focus-ring"
                  >
                    {className}
                  </Link>
                </div>
              ) : null}
              <div className="flex justify-between gap-3">
                <span className="text-text-secondary">{t("fields.date")}</span>
                <span className="font-medium text-text-primary">
                  {formatDate(session.date, locale)}
                </span>
              </div>
              <div className="flex justify-between gap-3">
                <span className="text-text-secondary">{t("fields.time")}</span>
                <span className="font-medium tabular-nums text-text-primary">
                  {formatTimeRange(session.startTime, session.endTime, locale)}
                </span>
              </div>
              {/* U2 — a replacement says where it came from. */}
              {session.rescheduledFrom ? (
                <div className="flex justify-between gap-3">
                  <span className="text-text-secondary">{tSessions("fields.movedFrom")}</span>
                  <span className="min-w-0 text-end font-medium break-words text-text-primary">
                    {tSessions("slot", {
                      date: formatDay(session.rescheduledFrom.date, locale),
                      time: formatTime(session.rescheduledFrom.startTime, locale),
                    })}
                  </span>
                </div>
              ) : null}
              <div className="flex justify-between gap-3">
                <span className="text-text-secondary">{t("fields.room")}</span>
                <span className="font-medium text-text-primary">
                  {session.room?.name ?? tCommon("none")}
                </span>
              </div>
              <div className="flex justify-between gap-3">
                <span className="text-text-secondary">{t("fields.grade")}</span>
                <span className="font-medium text-text-primary">
                  {grade}
                </span>
              </div>
              <div className="flex justify-between gap-3">
                <span className="text-text-secondary">{t("fields.price")}</span>
                <span className="font-medium tabular-nums text-text-primary">
                  {formatMoney(session.priceSnapshot, locale)}
                </span>
              </div>
              {perStudent ? (
                <>
                  <div className="flex justify-between gap-3">
                    <span className="text-text-secondary">{t("fields.branchPart")}</span>
                    <span className="font-medium tabular-nums text-text-primary">{formatMoney(perStudent.centerShare, locale)}</span>
                  </div>
                  <div className="flex justify-between gap-3">
                    <span className="text-text-secondary">{t("fields.yourPart")}</span>
                    <span className="font-medium tabular-nums text-text-primary">{formatMoney(perStudent.teacherShare, locale)}</span>
                  </div>
                </>
              ) : null}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>{t("receipt.title")}</CardTitle>
              <CardDescription>{t("receipt.description")}</CardDescription>
            </CardHeader>
            <CardContent>
              {/* This is the teacher's own session — their earning and the
                  center's cut on it are shown here (spec §4.2 item 2) under
                  the teacher's own `analytics.own.view` (TEACHER baseline),
                  never the centre staff's broader center.profit.view. SEC-15:
                  a centre that revokes the cell hides the money. */}
              <ReceiptTabs
                receipt={
                  <SessionReceiptShort
                    receipt={receipt}
                    showProfit={ctxCan(ctx, "analytics.own.view")}
                    locale={locale}
                    timeZone={timeZone}
                    teacherView
                  />
                }
                details={
                  <SessionReceipt
                    totals={receipt.totals}
                    attendance={receipt.attendance}
                    showProfit={ctxCan(ctx, "analytics.own.view")}
                    locale={locale}
                    timeZone={timeZone}
                    closure={receipt.closure}
                    changes={receipt.changes}
                    cutChanges={receipt.cutChanges}
                    voids={receipt.voids}
                    refunds={receipt.refunds}
                    unpaid={receipt.unpaid}
                    discounts={receipt.discounts}
                    fastNames={receipt.fastNames}
                    teacherView
                  />
                }
              />
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
