import type { AssessmentType } from "@prisma/client";
import { getLocale, getTranslations } from "next-intl/server";
import { CalendarClock, History, Link2, Users } from "lucide-react";

import { PhoneQuestionsNotice } from "@/components/phone-records/phone-questions-notice";
import { NotLetInNote } from "@/components/shared/not-let-in-note";
import { PageHeader } from "@/components/shared/page-header";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { requireParentUser } from "@/lib/auth/tenant";
import { prisma } from "@/lib/db/client";
import { teacherDisplayNames } from "@/lib/db/discover";
import type { RecordPart } from "@/lib/db/record-part";
import { childBookedUpcoming, splitBookedSessions, studentScheduleAt, type ScheduleStatus } from "@/lib/db/student-portal";
import { listStudentAssessments, resolveChildAssessmentStudent } from "@/lib/db/assessment-attempts";
import { ScheduleNow, type NowRow } from "@/components/student/schedule-now";
import { SessionNotebook } from "@/components/student/notebook-homework";
import { SessionNoteDetail } from "@/components/student/session-note-detail";
import { notebookOf, studentNotebook, type NotebookItem } from "@/lib/db/notebook-homework";
import { SessionTitleLink } from "@/components/student/session-title-link";
import { SessionKindBadge } from "@/components/shared/session-kind-badge";
import { ROUTES } from "@/lib/routes";
import { formatDate, formatDay, formatTime, formatTimeRange } from "@/lib/format";
import { childPurchases, childSessionPayments, type ChildPayment } from "@/lib/db/child-money";
import { consentForChild } from "@/lib/db/guardian-consent";
import { centerTimeZone } from "@/lib/db/session-lifecycle";
import { dateKey, todayInTimezone } from "@/lib/scheduling";
import { ChildPurchasesCard } from "@/components/parent/child-purchases-card";
import { childPaymentText } from "@/components/parent/child-payment-text";
import { ChildConsentRequest } from "./child-consent";
import { sameChild } from "./child-places";
import { ChildHeading } from "./child-heading";
import { ParentDateFilter } from "./parent-date-filter";
import { CappedList } from "@/components/shared/capped-list";
import { EmptyState } from "@/components/shared/empty-state";
import { optionalKind, sessionLabelParts, type SessionKind } from "@/lib/session-label";
import { ResultsRegion } from "@/components/shared/results-region";
import { LinkChildPrompt } from "@/components/family/link-child-prompt";
import { MissingCenterHint } from "@/components/family/missing-center-hint";
import { FormMessage } from "@/components/shared/form-message";
import { LinkButton } from "@/components/shared/link-button";
import { accountTabPath } from "@/lib/account-tabs";
import { FileQuestion } from "lucide-react";

const ATTENDANCE_BADGE = {
  PRESENT: "success",
  LATE: "warning",
  ABSENT: "danger",
  // AA12 (T51): started, nothing recorded yet — neutral, never red (T5).
  NOT_MARKED: "neutral",
} as const;

type UpcomingRow = {
  sessionId: string;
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
  movedFrom: { date: Date; startTime: string } | null;
  /** AA12 (T36): the teacher's note for students. */
  note: string | null;
  /** ADD1: the notebook homework to have ready for it. */
  notebook: NotebookItem[];
  /** BUG7 — a revision or an exam session says so. */
  kind: SessionKind | undefined;
  /** AA14 (A2): the child's own payment for it, when they paid already. */
  payment: ChildPayment | null;
};

type PastRow = {
  sessionId: string;
  date: Date;
  startTime: string;
  endTime: string;
  subjectName: string | null;
  gradeName: string | null;
  /** AA12 (T51): Present / Late / Absent, or Not marked yet. */
  attendanceStatus: ScheduleStatus;
  isDropIn: boolean;
  /** AA14 (A2, D-AA14-22): what the child paid, at a branch or a workspace — never a share or a cut. */
  payment: ChildPayment | null;
  teacherName: string;
  /** ADD5 (D-ADD5-8): absent because they came and were not let in. */
  notLetIn: AssessmentType | null;
  /** AA12 (T51): running now — also under "Now". */
  live: boolean;
  note: string | null;
  notebook: NotebookItem[];
  kind: SessionKind | undefined;
};

/**
 * The one selected child's schedule — exactly the same reads the student
 * schedule page uses (`lib/db/student-portal.ts`: enrolled sessions, booked or
 * requested single sessions, past attendance), against that child's own
 * `centerId`/`studentProfileId`. This is what makes "never a superset of
 * what the child can see" true by construction: a parent never sees anything
 * this module doesn't already expose to the student themselves — except, since
 * AA14 (A2, the user's decision), the child's own paid amounts and purchases
 * (`lib/db/child-money.ts`), at a workspace too. A private class's room is
 * internal (D-W38), so it is left out here, before anything is sent.
 */
async function loadChildSchedule(
  centerId: string,
  studentProfileId: string,
  timeZone: string,
  locale: string,
  { hideRoom, onlyTeachers }: { hideRoom: boolean; onlyTeachers: RecordPart },
): Promise<{ upcoming: UpcomingRow[]; past: PastRow[]; homeworkSessions: Set<string> }> {
  const now = new Date();
  // AA12 (T51, D-AA12-8): the child's own split — exactly the student page's reader.
  const [schedule, booked, child, notebook] = await Promise.all([
    studentScheduleAt(prisma, centerId, studentProfileId, timeZone, now, onlyTeachers),
    childBookedUpcoming(prisma, centerId, studentProfileId, now, onlyTeachers).then((rows) => splitBookedSessions(rows, now)),
    resolveChildAssessmentStudent(prisma, centerId, studentProfileId, onlyTeachers),
    studentNotebook(prisma, centerId, studentProfileId, { now, part: onlyTeachers }),
  ]);
  // AA12 (T50): which sessions have homework (or a linked exam) the child can see — the row's link.
  const homeworkSessions = new Set(
    (child ? await listStudentAssessments(prisma, child, now) : []).flatMap((item) => (item.sessionId ? [item.sessionId] : [])),
  );
  // An enrolled session wins: a child who enrolled after booking shows it once.
  const enrolledIds = new Set(schedule.upcoming.map((row) => row.id));
  const bookedSessions = booked.upcoming.filter((entry) => !enrolledIds.has(entry.session.id));
  const startedIds = new Set(schedule.started.map((row) => row.session.id));
  const bookedStarted = booked.started.filter((entry) => !startedIds.has(entry.session.id));

  const teacherIds = [
    ...new Set([
      ...schedule.upcoming.map((row) => row.teacherId),
      ...bookedSessions.map((entry) => entry.session.teacherId),
      ...schedule.started.map((row) => row.session.teacherId),
      ...bookedStarted.map((entry) => entry.session.teacherId),
    ]),
  ];
  const [names, payments] = await Promise.all([
    teacherDisplayNames(prisma, centerId, teacherIds, locale),
    childSessionPayments(prisma, centerId, studentProfileId, [
      ...schedule.upcoming.map((row) => row.id),
      ...bookedSessions.map((entry) => entry.session.id),
      ...schedule.started.map((row) => row.session.id),
    ], onlyTeachers),
  ]);

  const toUpcoming = (row: (typeof schedule.upcoming)[number], bookingStatus?: "PENDING" | "CONFIRMED"): UpcomingRow => ({
    sessionId: row.id,
    date: row.date,
    startTime: row.startTime,
    endTime: row.endTime,
    ...sessionLabelParts(locale, row),
    roomName: hideRoom ? null : (row.room?.name ?? row.classGroup?.room?.name ?? null),
    teacherName: names.get(row.teacherId) ?? "—",
    bookingStatus,
    movedFrom: row.rescheduledFrom,
    note: row.studentNote,
    notebook: bookingStatus ? [] : notebookOf(notebook, row.id),
    kind: optionalKind(row),
    payment: payments.get(row.id) ?? null,
  });
  const upcoming = [
    ...schedule.upcoming.map((row) => toUpcoming(row)),
    ...bookedSessions.map((entry) => toUpcoming(entry.session, entry.bookingStatus)),
  ].sort((a, b) => a.date.getTime() - b.date.getTime() || a.startTime.localeCompare(b.startTime));

  const past = [
    ...schedule.started.map((row) => ({
      sessionId: row.session.id,
      date: row.session.date,
      startTime: row.session.startTime,
      endTime: row.session.endTime,
      // R5 — a one-time (drop-in only) session shows its own title here.
      ...sessionLabelParts(locale, row.session),
      attendanceStatus: row.status,
      notLetIn: row.notLetIn,
      isDropIn: row.isDropIn,
      payment: payments.get(row.session.id) ?? null,
      teacherName: names.get(row.session.teacherId) ?? "—",
      live: row.live,
      note: row.session.studentNote,
      notebook: notebookOf(notebook, row.session.id),
      kind: optionalKind(row.session),
    })),
    // AA12 (T51): a booked session that has started — "Not marked yet" until recorded.
    ...bookedStarted.map((entry): PastRow => ({
      sessionId: entry.session.id,
      date: entry.session.date,
      startTime: entry.session.startTime,
      endTime: entry.session.endTime,
      ...sessionLabelParts(locale, entry.session),
      attendanceStatus: "NOT_MARKED",
      notLetIn: null,
      isDropIn: false,
      payment: null,
      teacherName: names.get(entry.session.teacherId) ?? "—",
      live: entry.live,
      note: entry.session.studentNote,
      notebook: [],
      kind: optionalKind(entry.session),
    })),
  ].sort((a, b) => b.date.getTime() - a.date.getTime() || b.startTime.localeCompare(a.startTime));

  return { upcoming, past, homeworkSessions };
}

/**
 * The parent portal (M16, spec §4.5): a child selector plus a read-only
 * mirror of the student schedule, for one selected child at a time — never
 * every child unioned together, since these are separate people's records,
 * not one person's cross-centre view. `requireParentUser()` already narrows
 * `session.children` to ACTIVE family links and each child's active profiles
 * at accessible branches (F3), so a pending code's (or someone else's) child
 * can never be selected, by URL or otherwise: the `?child=` param is
 * re-checked against that list below, never trusted directly. A child linked
 * but at no branch yet is named, with nothing to read — and so, word for word,
 * is one whose branches this parent may not see (GO3B, D-GO3B-5).
 */
export default async function ParentPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const session = await requireParentUser();
  const t = await getTranslations("ParentPortal");
  const tAttendance = await getTranslations("Sessions.attendance");
  const tCommon = await getTranslations("Settings.common");
  const tSessions = await getTranslations("Sessions");
  const locale = await getLocale();

  const tErrors = await getTranslations("Family.errors");
  // GO3 (D-GO3-8): a parent who teaches, or who also studies at a centre. A link only.
  const phoneQuestions = <PhoneQuestionsNotice userId={session.user.id} next={ROUTES.parentHome} />;
  const withoutBranch = session.linkedChildren.filter((child) => child.branchCount === 0);
  const linkAnother = (
    <LinkButton href={accountTabPath("family", { from: "parent" })} variant="outline" className="w-full sm:w-fit">
      <Link2 className="size-4" aria-hidden />
      {t("linkAnother")}
    </LinkButton>
  );

  // F3: no linked child yet — "Link your child" (a code field that hands the
  // code to /family/join; nothing here writes).
  if (session.linkedChildren.length === 0) {
    return (
      <div className="flex flex-col gap-6">
        <PageHeader title={t("title")} description={t("subtitle")} />
        {phoneQuestions}
        <Card>
          <CardContent className="flex flex-col gap-4">
            <EmptyState
              icon={<Users />}
              tone="info"
              title={t("noChildren")}
              description={t("linkDescription")}
              action={<LinkChildPrompt label={t("codeLabel")} continueLabel={t("continue")} invalidLabel={tErrors("invalidCode")} />}
            />
            <p className="text-center text-xs text-text-muted">{t("howToGet")}</p>
          </CardContent>
        </Card>
      </div>
    );
  }

  // Linked, but no branch is open to this parent: the child is at none yet, or
  // (GO3B) at none that opened itself — the words never say which.
  if (session.children.length === 0) {
    return (
      <div className="flex flex-col gap-6">
        <PageHeader title={t("title")} description={t("subtitle")} action={linkAnother} />
        {phoneQuestions}
        <EmptyState
          icon={<Users />}
          tone="info"
          title={t("noBranchTitle")}
          description={t("noBranch", { names: withoutBranch.map((child) => child.childName).join(locale === "ar" ? "، " : ", ") })}
        />
        <MissingCenterHint />
      </div>
    );
  }

  const rawParams = await searchParams;
  const requestedChildId = rawParams.child?.trim();
  const selected =
    session.children.find((child) => child.studentProfileId === requestedChildId) ??
    session.children[0];
  const dateFilter = rawParams.date?.trim() || "";

  // R7b: "today" is the selected child's own centre's calendar day.
  const timeZone = await centerTimeZone(prisma, selected.centerId);
  const today = todayInTimezone(timeZone);
  const [{ upcoming, past, homeworkSessions }, purchases, consents] = await Promise.all([
    loadChildSchedule(selected.centerId, selected.studentProfileId, timeZone, locale, { hideRoom: selected.workspace, onlyTeachers: selected.onlyTeachers }),
    // AA14 (A2): the child's purchases at every place they study at — one read per place, joined here (rule 1).
    Promise.all(
      sameChild(session.children, selected).map(async (place) => {
        const [rows, zone] = await Promise.all([
          childPurchases(prisma, place.centerId, place.studentProfileId, place.onlyTeachers),
          centerTimeZone(prisma, place.centerId),
        ]);
        return rows.map((row) => ({ ...row, place: place.centerName, zone }));
      }),
    ).then((lists) => lists.flat().sort((a, b) => b.soldAt.getTime() - a.soldAt.getTime())),
    // GO1 (D-GO1-9): what each of the child's branches has on record about the parent's
    // consent — a branch's own record, so one read per branch; never a private workspace.
    Promise.all(
      sameChild(session.children, selected)
        // ADD7: only a parent the child, the branch or a code brought is asked for it, never one a teacher's number did.
        .filter((place) => !place.workspace && place.onlyTeachers === null)
        .map(async (place) => ({ place, consent: await consentForChild(prisma, place.centerId, place.studentProfileId) })),
    ),
  ]);
  const tNow = await getTranslations("ScheduleNow");
  const homeworkHref = (sessionId: string) =>
    `${ROUTES.parentAssessments}?child=${encodeURIComponent(selected.studentProfileId)}&session=${encodeURIComponent(sessionId)}`;
  const homeworkLink = (sessionId: string) =>
    homeworkSessions.has(sessionId) ? (
      <LinkButton href={homeworkHref(sessionId)} variant="ghost" className="w-full text-brand sm:w-fit" data-homework-link>
        <FileQuestion className="size-4" aria-hidden />
        {t("homeworkLink")}
      </LinkButton>
    ) : null;
  const nowRows: NowRow[] = past
    .filter((row) => row.live)
    .map((row) => ({
      key: row.sessionId,
      title: [row.subjectName, row.gradeName].filter(Boolean).join(" · ") || tCommon("none"),
      href: ROUTES.parentSession(row.sessionId, selected.studentProfileId),
      details: [selected.centerName, row.teacherName],
      startTime: row.startTime,
      endTime: row.endTime,
      status: row.attendanceStatus,
      note: row.note,
      notebook: row.notebook,
      extra: (
        <>
          {homeworkLink(row.sessionId)}
          <SessionKindBadge kind={row.kind} />
        </>
      ),
    }));

  const upcomingFiltered = dateFilter ? upcoming.filter((row) => dateKey(row.date) === dateFilter) : upcoming;
  const pastFiltered = dateFilter ? past.filter((row) => dateKey(row.date) === dateFilter) : past;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={t("title")} description={t("subtitle")} action={linkAnother} />
      {phoneQuestions}

      {withoutBranch.length > 0 ? (
        <FormMessage tone="info">
          {t("noBranch", { names: withoutBranch.map((child) => child.childName).join(locale === "ar" ? "، " : ", ") })}
        </FormMessage>
      ) : null}

      {/* GO1 (D-GO1-9): the portal's one write — only while a branch waits for it. */}
      {consents.map(({ place, consent }) =>
        consent?.state === "missing" ? (
          <ChildConsentRequest
            key={place.studentProfileId}
            studentProfileId={place.studentProfileId}
            child={place.childName}
            branch={place.centerName}
          />
        ) : consent?.state === "received" && consent.at ? (
          <p key={place.studentProfileId} className="text-xs text-text-secondary">
            {t("consent.received", { child: place.childName, branch: place.centerName, date: formatDate(consent.at, locale) })}
          </p>
        ) : null,
      )}

      {/* AA12 (T51, D-AA12-9): the child's session running now, at the top. */}
      <ScheduleNow rows={nowRows} heading="parent" />

      <div className="flex flex-col gap-4 sm:flex-row sm:flex-wrap sm:items-start sm:justify-between">
        <ChildHeading options={session.children} selected={selected} />

        <ParentDateFilter
          date={dateFilter}
          childId={selected.studentProfileId}
          todayIso={dateKey(today)}
          dateLabel={t("filterDate")}
        />
      </div>

      {/* Z17 (D-Z17): as the student's My schedule — Upcoming beside Past on a wide screen. */}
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
                    <SessionTitleLink href={ROUTES.parentSession(row.sessionId, selected.studentProfileId)}>
                      {[row.subjectName, row.gradeName].filter(Boolean).join(" · ") || tCommon("none")}
                    </SessionTitleLink>
                    <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-text-secondary">
                      <span>{row.teacherName}</span>
                      <span>{formatDate(row.date, locale)}</span>
                      <span>{formatTimeRange(row.startTime, row.endTime, locale)}</span>
                      {row.roomName ? <span>{row.roomName}</span> : null}
                      {row.payment ? <span>{childPaymentText(row.payment, t, locale)}</span> : null}
                    </p>
                    {/* U2 — a replacement says where it came from. */}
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
                    {homeworkLink(row.sessionId)}
                    <SessionKindBadge kind={row.kind} />
                    <Badge variant={row.bookingStatus === "PENDING" ? "warning" : "info"}>
                      {row.bookingStatus === "CONFIRMED"
                        ? t("bookedBadge")
                        : row.bookingStatus === "PENDING"
                          ? t("requestedBadge")
                          : t("upcomingBadge")}
                    </Badge>
                  </div>
                </div>
                )}
              />
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>{t("pastTitle")}</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            {pastFiltered.length === 0 ? (
              <EmptyState compact icon={<History />} title={t("pastEmpty")} description={t("pastEmptyHint")} />
            ) : (
              pastFiltered.map((row) => (
                <div
                  key={row.sessionId}
                  className="flex items-start justify-between gap-3 rounded-xl border border-border p-4 sm:items-center"
                >
                  <div className="min-w-0">
                    <SessionTitleLink href={ROUTES.parentSession(row.sessionId, selected.studentProfileId)}>
                      {[row.subjectName, row.gradeName].filter(Boolean).join(" · ") || tCommon("none")}
                    </SessionTitleLink>
                    <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-text-secondary">
                      <span>{row.teacherName}</span>
                      <span>{formatDate(row.date, locale)}</span>
                      <span>{formatTime(row.startTime, locale)}</span>
                      {row.isDropIn ? <span>{t("dropIn")}</span> : null}
                      {row.payment ? <span>{childPaymentText(row.payment, t, locale)}</span> : null}
                    </p>
                    {row.notLetIn ? <NotLetInNote type={row.notLetIn} className="mt-1" /> : null}
                    <SessionNotebook items={row.notebook} sessionId={row.sessionId} />
                    <SessionNoteDetail note={row.note} />
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-2 sm:flex-row sm:items-center">
                    {homeworkLink(row.sessionId)}
                    <SessionKindBadge kind={row.kind} />
                    {row.live ? <Badge variant="success">{tNow("liveBadge")}</Badge> : null}
                    <Badge variant={ATTENDANCE_BADGE[row.attendanceStatus]}>
                      {row.attendanceStatus === "NOT_MARKED" ? tNow("notMarked") : tAttendance(row.attendanceStatus)}
                    </Badge>
                  </div>
                </div>
              ))
            )}
          </CardContent>
        </Card>

        <ChildPurchasesCard childName={selected.childName} purchases={purchases} />
      </ResultsRegion>
    </div>
  );
}
