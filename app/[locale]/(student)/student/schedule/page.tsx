import type { AssessmentType } from "@prisma/client";
import { getLocale, getTranslations } from "next-intl/server";
import { CalendarClock, History } from "lucide-react";

import { CancelBookingButton } from "@/app/[locale]/(student)/student/reservations/cancel-booking-button";
import { LeaveClassButton } from "@/app/[locale]/(student)/student/reservations/leave-class-button";
import { PhoneQuestionsNotice } from "@/components/phone-records/phone-questions-notice";
import { NotLetInNote } from "@/components/shared/not-let-in-note";
import { PageHeader } from "@/components/shared/page-header";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { getStudentScheduleContexts, requireStudentUser } from "@/lib/auth/tenant";
import { branchName } from "@/lib/branch-name";
import { prisma } from "@/lib/db/client";
import { isBookableNow } from "@/lib/db/session-seats";
import { teacherDisplayNames } from "@/lib/db/discover";
import {
  splitBookedSessions,
  earlierAsked,
  joinEarlier,
  studentBookedUpcoming,
  studentEarlierSessions,
  studentScheduleAt,
  type BookedUpcomingSession,
  type ScheduleStatus,
  type StartedScheduleEntry,
} from "@/lib/db/student-portal";
import { ScheduleNow, type NowRow } from "@/components/student/schedule-now";
import { SessionNotebook } from "@/components/student/notebook-homework";
import { SessionNoteDetail } from "@/components/student/session-note-detail";
import { notebookOf, studentNotebook, type NotebookItem } from "@/lib/db/notebook-homework";
import { SessionTitleLink } from "@/components/student/session-title-link";
import { SessionKindBadge } from "@/components/shared/session-kind-badge";
import { formatDate, formatDay, formatMoney, formatTime, formatTimeRange } from "@/lib/format";
import { ROUTES } from "@/lib/routes";
import { centreTimeZone, commonTimeZone, dateKey, todayInTimezone } from "@/lib/scheduling";
import { ScheduleDateFilter } from "./schedule-date-filter";
import { CappedList } from "@/components/shared/capped-list";
import { EmptyState } from "@/components/shared/empty-state";
import { EarlierSessions } from "@/components/student/earlier-sessions";
import { optionalKind, sessionLabelParts, type SessionKind } from "@/lib/session-label";
import { ResultsRegion } from "@/components/shared/results-region";

const ATTENDANCE_BADGE = {
  PRESENT: "success",
  LATE: "warning",
  ABSENT: "danger",
  // AA12 (T51): started, nothing recorded yet — neutral, never red (T5).
  NOT_MARKED: "neutral",
} as const;

type UpcomingRow = {
  centerId: string;
  centerName: string;
  sessionId: string;
  /** U8 — an enrolled session's class: the student's "Leave class". */
  classGroupId?: string | null;
  /** U8 — a booked or requested session's booking, and whether it can still be cancelled. */
  bookingId?: string;
  canCancel?: boolean;
  date: Date;
  startTime: string;
  endTime: string;
  subjectName: string | null;
  gradeName: string | null;
  roomName: string | null;
  teacherName: string;
  /** F6: set on a single-session booking — "Booked" (CONFIRMED) or "Requested" (PENDING). */
  bookingStatus?: "PENDING" | "CONFIRMED";
  /** U2 — a replacement's original slot ("Moved from …"). */
  movedFrom?: { date: Date; startTime: string } | null;
  /** W8b (D-W39 item 8): a PERSONAL workspace's class — tagged "Private class". */
  privateClass?: boolean;
  /** AA12 (T36): the teacher's note for students (the dot and its detail). */
  note: string | null;
  /** ADD1: the notebook homework to have ready for it. */
  notebook: NotebookItem[];
  /** BUG7 — a revision or an exam session says so. */
  kind: SessionKind | undefined;
};

type PastRow = {
  centerId: string;
  centerName: string;
  /** AA12: the session — a started session with no attendance row yet has no attendee. */
  sessionId: string;
  date: Date;
  startTime: string;
  endTime: string;
  subjectName: string | null;
  gradeName: string | null;
  /** AA12 (T51): Present / Late / Absent, or Not marked yet. */
  attendanceStatus: ScheduleStatus;
  isDropIn: boolean;
  paidAmount: number | null;
  teacherName: string;
  privateClass?: boolean;
  /** ADD5 (D-ADD5-8): absent because they came and were not let in. */
  notLetIn: AssessmentType | null;
  /** AA12 (T51): running now — also shown under "Now". */
  live: boolean;
  note: string | null;
  notebook: NotebookItem[];
  kind: SessionKind | undefined;
};

const newestFirst = (a: PastRow, b: PastRow) => b.date.getTime() - a.date.getTime() || b.startTime.localeCompare(a.startTime);

async function loadCenterSchedule(
  centerId: string,
  centerName: string,
  studentProfileId: string,
  timeZone: string,
  now: Date,
  locale: string,
  privateClass: boolean,
  earlierDays: { start: Date; end: Date } | null,
): Promise<{ upcoming: UpcomingRow[]; past: PastRow[]; earlier: PastRow[]; older: Date | null; newer: Date | null }> {
  // AA12 (T51, D-AA12-8): one split for the student and the parent — what has
  // not started is upcoming; what has (live, closed early, past its end) is
  // past, with its status. R7b: each centre's own calendar day and zone.
  // UP1 (D-UP1-6): Past is the last 7 days; what is before them is asked for.
  const [schedule, earlier, notebook] = await Promise.all([
    studentScheduleAt(prisma, centerId, studentProfileId, timeZone, now),
    studentEarlierSessions(prisma, centerId, studentProfileId, timeZone, now, earlierDays),
    studentNotebook(prisma, centerId, studentProfileId, { now }),
  ]);

  const teacherIds = [
    ...new Set([
      ...schedule.upcoming.map((row) => row.teacherId),
      ...schedule.started.map((row) => row.session.teacherId),
      ...earlier.entries.map((row) => row.session.teacherId),
    ]),
  ];
  const names = await teacherDisplayNames(prisma, centerId, teacherIds, await getLocale());

  const upcoming = schedule.upcoming.map((row) => ({
    centerId,
    centerName,
    sessionId: row.id,
    classGroupId: row.classGroupId,
    date: row.date,
    startTime: row.startTime,
    endTime: row.endTime,
    ...sessionLabelParts(locale, row),
    // A workspace's one room is internal (D-W38): never shown to a student.
    roomName: privateClass ? null : (row.room?.name ?? row.classGroup?.room?.name ?? null),
    teacherName: names.get(row.teacherId) ?? "—",
    movedFrom: row.rescheduledFrom,
    privateClass,
    note: row.studentNote,
    notebook: notebookOf(notebook, row.id),
    kind: optionalKind(row),
  }));

  const toPast = (row: StartedScheduleEntry): PastRow => ({
    centerId,
    centerName,
    sessionId: row.session.id,
    date: row.session.date,
    startTime: row.session.startTime,
    endTime: row.session.endTime,
    // R5 — a one-time (drop-in only) session shows its own title here.
    ...sessionLabelParts(locale, row.session),
    attendanceStatus: row.status,
    notLetIn: row.notLetIn,
    isDropIn: row.isDropIn,
    // W8c (D-W40 item 10): a Private class row shows attendance, never money —
    // a branch row keeps its paid amount, as before.
    paidAmount: privateClass ? null : (row.payments[0]?.amount ?? null),
    teacherName: names.get(row.session.teacherId) ?? "—",
    privateClass,
    live: row.live,
    note: row.session.studentNote,
    notebook: notebookOf(notebook, row.session.id),
    kind: optionalKind(row.session),
  });

  return {
    upcoming,
    past: schedule.started.map(toPast),
    earlier: earlier.entries.map(toPast),
    older: earlier.older,
    newer: earlier.newer,
  };
}

/**
 * The single sessions this student booked or requested (F6 follow-up), as the
 * same rows an enrolled session draws — read-only, one `centerId`-scoped
 * teacher-name lookup per branch.
 */
async function loadBookedRows(booked: BookedUpcomingSession[], locale: string, now: Date): Promise<UpcomingRow[]> {
  const centerIds = [...new Set(booked.map((entry) => entry.centerId))];
  const namesByCenter = new Map(
    await Promise.all(
      centerIds.map(
        async (centerId) =>
          [
            centerId,
            await teacherDisplayNames(
              prisma,
              centerId,
              booked.filter((entry) => entry.centerId === centerId).map((entry) => entry.session.teacherId),
              locale,
            ),
          ] as const,
      ),
    ),
  );
  return booked.map(({ bookingId, centerId, centerName, centerNameEn, bookingStatus, session: row }) => ({
    centerId,
    centerName: branchName({ name: centerName, nameEn: centerNameEn }, locale),
    sessionId: row.id,
    bookingId,
    canCancel: isBookableNow(row, now),
    date: row.date,
    startTime: row.startTime,
    endTime: row.endTime,
    ...sessionLabelParts(locale, row),
    roomName: row.room?.name ?? row.classGroup?.room?.name ?? null,
    teacherName: namesByCenter.get(centerId)?.get(row.teacherId) ?? "—",
    bookingStatus,
    note: row.studentNote,
    // Homework belongs to the class: a booking for one session has none.
    notebook: [],
    kind: optionalKind(row),
  }));
}

/**
 * Student schedule — past + future sessions (spec §4.3 item 1), read-only:
 * a student never marks their own attendance/payment (that stays a
 * center-staff action, CLAUDE.md). Unions each connected center's own
 * queries in memory, the same shape as the teacher dashboard (M7) —
 * `getStudentContexts` gives one `TenantContext` per center this student has
 * a `StudentProfile` at.
 *
 * W8b (D-W39 item 8): read through `getStudentScheduleContexts`, which adds
 * the PERSONAL workspaces where the student holds their own linked profile —
 * only their ACTIVE enrolled classes' sessions, under the workspace's name and
 * the teacher's, tagged "Private class".
 */
export default async function StudentSchedulePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const session = await requireStudentUser();
  const contexts = await getStudentScheduleContexts(session.user.id);
  const rawParams = await searchParams;
  const dateFilter = rawParams.date?.trim() || "";

  const t = await getTranslations("StudentSchedule");
  const tAttendance = await getTranslations("Sessions.attendance");
  const tCommon = await getTranslations("Settings.common");
  const tSessions = await getTranslations("Sessions");
  const tPrivate = await getTranslations("WorkspaceStudents.student");
  const tNow = await getTranslations("ScheduleNow");
  const locale = await getLocale();

  const now = new Date();
  const shownZone = commonTimeZone(contexts.filter((ctx) => ctx.studentProfile).map((ctx) => centreTimeZone(ctx.settings)));
  const today = todayInTimezone(shownZone, now);
  const asked = earlierAsked({ earlier: rawParams.earlier, date: dateFilter }, today);

  const [perCenter, bookedRows] = await Promise.all([
    Promise.all(
      contexts
        .filter((ctx) => ctx.studentProfile)
        .map((ctx) =>
          loadCenterSchedule(
            ctx.center.id,
            branchName(ctx.center, locale),
            ctx.studentProfile!.id,
            centreTimeZone(ctx.settings),
            now,
            locale,
            ctx.center.kind === "PERSONAL",
            asked.days,
          ),
        ),
    ),
    // F6: single sessions booked or requested. Identity-scoped like My
    // requests, because a PENDING booking can sit at a branch with no profile yet.
    // AA12 (T51): split like the enrolled ones — a started booking moves to Past.
    studentBookedUpcoming(prisma, session.user.id, now).then(async (booked) => {
      const split = splitBookedSessions(booked, now);
      return { upcoming: await loadBookedRows(split.upcoming, locale, now), started: await loadBookedRows(split.started, locale, now), live: new Set(split.started.filter((entry) => entry.live).map((entry) => entry.session.id)) };
    }),
  ]);

  // The date picker's "today" marker is the one combined value on this page.
  // Rule (`commonTimeZone`): the zone all this student's centres share, else
  // the platform default — a cosmetic marker only; every query above used its
  // own centre's day. Pinned by `check:timezone`.
  const todayIso = dateKey(today);

  // An enrolled session wins: a student who enrolled after booking sees it once.
  const enrolledSessionIds = new Set(perCenter.flatMap((entry) => entry.upcoming.map((row) => row.sessionId)));
  const upcoming = [
    ...perCenter.flatMap((entry) => entry.upcoming),
    ...bookedRows.upcoming.filter((row) => !enrolledSessionIds.has(row.sessionId)),
  ]
    .sort((a, b) => a.date.getTime() - b.date.getTime() || a.startTime.localeCompare(b.startTime));
  // AA12 (T51): a booked session that has started is past too — "Not marked yet" until recorded.
  const startedIds = new Set(perCenter.flatMap((entry) => entry.past.map((row) => row.sessionId)));
  const past = [
    ...perCenter.flatMap((entry) => entry.past),
    ...bookedRows.started
      .filter((row) => !startedIds.has(row.sessionId))
      .map((row): PastRow => ({
        centerId: row.centerId,
        centerName: row.centerName,
        sessionId: row.sessionId,
        date: row.date,
        startTime: row.startTime,
        endTime: row.endTime,
        subjectName: row.subjectName,
        gradeName: row.gradeName,
        attendanceStatus: "NOT_MARKED",
        notLetIn: null,
        isDropIn: false,
        paidAmount: null,
        teacherName: row.teacherName,
        live: bookedRows.live.has(row.sessionId),
        note: row.note,
        notebook: row.notebook,
        kind: row.kind,
      })),
  ].sort(newestFirst);
  const earlier = perCenter.flatMap((entry) => entry.earlier).sort(newestFirst);
  const around = joinEarlier(perCenter);
  const nowRows: NowRow[] = past
    .filter((row) => row.live)
    .map((row) => ({
      key: row.sessionId,
      title: [row.subjectName, row.gradeName].filter(Boolean).join(" · ") || tCommon("none"),
      href: ROUTES.studentSession(row.centerId, row.sessionId),
      details: [row.centerName, row.teacherName],
      startTime: row.startTime,
      endTime: row.endTime,
      status: row.attendanceStatus,
      note: row.note,
      notebook: row.notebook,
      extra: row.privateClass ? <Badge variant="neutral">{tPrivate("privateClass")}</Badge> : <SessionKindBadge kind={row.kind} />,
    }));

  const upcomingFiltered = dateFilter ? upcoming.filter((row) => dateKey(row.date) === dateFilter) : upcoming;
  // A day further back than the list goes: its own sessions, read for that day.
  const pastFiltered = dateFilter ? [...past.filter((row) => dateKey(row.date) === dateFilter), ...earlier] : past;
  const pastRow = (row: PastRow) => (
    <div
      key={row.sessionId}
      className="flex items-start justify-between gap-3 rounded-xl border border-border p-4 sm:items-center"
    >
      <div className="min-w-0">
        <SessionTitleLink href={ROUTES.studentSession(row.centerId, row.sessionId)}>
          {[row.subjectName, row.gradeName].filter(Boolean).join(" · ") || tCommon("none")}
        </SessionTitleLink>
        <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-text-secondary">
          <span>{row.centerName}</span>
          <span>{row.teacherName}</span>
          <span>{formatDate(row.date, locale)}</span>
          <span>{formatTime(row.startTime, locale)}</span>
          {row.isDropIn ? <span>{t("dropIn")}</span> : null}
          {row.paidAmount !== null ? <span>{formatMoney(row.paidAmount, locale)}</span> : null}
        </p>
        {row.notLetIn ? <NotLetInNote type={row.notLetIn} className="mt-1" /> : null}
        <SessionNotebook items={row.notebook} sessionId={row.sessionId} />
        <SessionNoteDetail note={row.note} />
      </div>
      <div className="flex shrink-0 flex-col items-end gap-2 sm:flex-row sm:items-center">
        {row.privateClass ? <Badge variant="neutral">{tPrivate("privateClass")}</Badge> : null}
        <SessionKindBadge kind={row.kind} />
        {row.live ? <Badge variant="success">{tNow("liveBadge")}</Badge> : null}
        <Badge variant={ATTENDANCE_BADGE[row.attendanceStatus]}>
          {row.attendanceStatus === "NOT_MARKED" ? tNow("notMarked") : tAttendance(row.attendanceStatus)}
        </Badge>
      </div>
    </div>
  );

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={t("title")} description={t("subtitle")} />
      {/* GO3 (D-GO3-2): "a center has a record with your phone number". */}
      <PhoneQuestionsNotice userId={session.user.id} next={ROUTES.studentSchedule} />

      {/* AA12 (T51, D-AA12-9): a session running now, at the top. */}
      <ScheduleNow rows={nowRows} heading="student" />

      <ScheduleDateFilter
        date={dateFilter}
        todayIso={todayIso}
        dateLabel={t("filterDate")}
      />

      {/* Z17 (D-Z17): on a wide screen Upcoming and Past sit side by side — each row keeps its full width of text. */}
      <ResultsRegion className="flex flex-col gap-6 2xl:grid 2xl:grid-cols-2 2xl:items-start">
        <Card>
          <CardHeader>
            <CardTitle>{t("upcomingTitle")}</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            {upcomingFiltered.length === 0 ? (
              <EmptyState compact icon={<CalendarClock />} title={t("upcomingEmpty")} description={t("upcomingEmptyHint")} />
            ) : (
              <CappedList
                items={upcomingFiltered}
                moreLabel={(hidden) => t("showMoreUpcoming", { count: hidden })}
                render={(row) => (
                <div
                  key={row.sessionId}
                  className="flex flex-col gap-2 rounded-xl border border-border p-4 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0">
                    <SessionTitleLink href={ROUTES.studentSession(row.centerId, row.sessionId)}>
                      {[row.subjectName, row.gradeName].filter(Boolean).join(" · ") || tCommon("none")}
                    </SessionTitleLink>
                    <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-text-secondary">
                      <span>{row.centerName}</span>
                      <span>{row.teacherName}</span>
                      <span>{formatDate(row.date, locale)}</span>
                      <span>{formatTimeRange(row.startTime, row.endTime, locale)}</span>
                      {row.roomName ? <span>{row.roomName}</span> : null}
                    </p>
                    {row.movedFrom ? (
                      <p className="mt-1 text-xs text-text-secondary">
                        {tSessions("movedFrom", {
                          date: formatDay(row.movedFrom.date, locale),
                          time: formatTime(row.movedFrom.startTime, locale),
                        })}
                      </p>
                    ) : null}
                    <SessionNotebook items={row.notebook} sessionId={row.sessionId} />
                    <SessionNoteDetail note={row.note} />
                  </div>
                  <div className="flex flex-wrap items-center gap-2 sm:justify-end">
                    {row.privateClass ? <Badge variant="neutral">{tPrivate("privateClass")}</Badge> : null}
                    <SessionKindBadge kind={row.kind} />
                    <Badge variant={row.bookingStatus === "PENDING" ? "warning" : "info"}>
                      {row.bookingStatus === "CONFIRMED"
                        ? t("bookedBadge")
                        : row.bookingStatus === "PENDING"
                          ? t("requestedBadge")
                          : t("upcomingBadge")}
                    </Badge>
                    {/* U8 — each item carries its undo: leave an enrolled class, cancel a booking. */}
                    {row.bookingId && row.canCancel ? (
                      <CancelBookingButton centerId={row.centerId} bookingId={row.bookingId} />
                    ) : null}
                    {!row.bookingId && row.classGroupId ? (
                      <LeaveClassButton centerId={row.centerId} classGroupId={row.classGroupId} />
                    ) : null}
                  </div>
                </div>
                )}
              />
            )}
          </CardContent>
        </Card>

        {/* UP1 (D-UP1-6): the last 7 days; the rest a month at a time, under it. */}
        <div className="flex min-w-0 flex-col gap-6">
          <Card>
            <CardHeader>
              <CardTitle>{t("pastTitle")}</CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col gap-3">
              {pastFiltered.length === 0 ? (
                <EmptyState compact icon={<History />} title={t("pastEmpty")} description={t("pastEmptyHint")} />
              ) : (
                pastFiltered.map(pastRow)
              )}
            </CardContent>
          </Card>
          {dateFilter ? null : (
            <EarlierSessions
              month={asked.month}
              older={around.older}
              newer={around.newer}
              href={(month) => (month ? `${ROUTES.studentSchedule}?earlier=${month}` : ROUTES.studentSchedule)}
            >
              {earlier.map(pastRow)}
            </EarlierSessions>
          )}
        </div>
      </ResultsRegion>
    </div>
  );
}
