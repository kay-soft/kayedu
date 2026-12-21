import { getLocale, getTranslations } from "next-intl/server";

import { assessmentCalendarEntry, type AssessmentCalendarLabels } from "@/components/shared/assessment-calendar-entry";
import { PageHeader } from "@/components/shared/page-header";
import { SessionCalendar, type CalendarEntry } from "@/components/shared/session-calendar";
import { BranchFilter } from "@/components/teacher/branch-filter";
import { branchesInView, getTeacherWorkspaceScope, showsBranches } from "@/lib/auth/teacher-scope";
import { branchName } from "@/lib/branch-name";
import {
  ASSESSMENT_CALENDAR_TONES,
  TEACHER_CALENDAR_TONES,
  assessmentCalendarWindow,
  assessmentOnCalendar,
  calendarMonthRange,
  parseCalendarDay,
  parseCalendarMonth,
  teacherCalendarTone,
} from "@/lib/calendar";
import { assessmentAttemptCounts, listTeacherAssessments, resolveAssessmentTeacher } from "@/lib/db/assessments";
import { prisma } from "@/lib/db/client";
import { scoped } from "@/lib/db/scoped";
import { closeEndedSessions } from "@/lib/db/session-lifecycle";
import { deriveSessionDisplayStatus } from "@/lib/db/sessions";
import {
  sessionAttendanceCounts,
  teacherPortalHistoryFloor,
  teacherSessionListWhere,
} from "@/lib/db/teacher-portal";
import { clampRangeToVisibility } from "@/lib/db/visibility";
import { listOwnedWorkspaces } from "@/lib/db/workspaces";
import { getWorkspaceContext } from "@/lib/auth/workspace-context";
import { formatNumber, formatTimeRange } from "@/lib/format";
import { ROUTES } from "@/lib/routes";
import { centreTimeZone, commonTimeZone, dateKey, todayInTimezone } from "@/lib/scheduling";
import { sessionDisplayName } from "@/lib/session-label";

/**
 * The teacher's calendar (U7, spec §4.2 item 2a): one month of their own
 * sessions — Held (closed), Upcoming, Cancelled — across the branches in view
 * (All branches by default), each a `scoped(ctx).sessions.search` over the
 * same `teacherSessionListWhere` the Sessions list uses, unioned in memory.
 * Each branch reads against its own calendar day (R7b) and the teacher's own
 * history preference (U6), never a centre window. A moved original (U2) is
 * left out by the search itself. The selected day lists each session's
 * present / late / absent and links to it.
 *
 * W3b (D-W32) adds the teacher's own exams and homework at each branch where they
 * may manage them: the list's own read, limited to the month and the same history
 * floor, drafts included and labelled. A draft exam with no window has no day yet.
 * Started and submitted are read for the selected day's published rows only.
 *
 * AA10 (T32, D-AA10-3): a workspace's sessions, exams and homework carry its
 * colour (the grid's dot, the day row's stripe, a legend line); branch
 * sessions keep the existing tone colours.
 *
 * W9 (D-W42 item 7): each owned workspace adds its own exams and homework the
 * same way — under its own context, `resolveAssessmentTeacher` deciding by
 * `workspaceCan`, the same read, floor, badges and counts — named and tagged
 * Private. A workspace-only teacher reaches the page (`getTeacherWorkspaceScope`).
 */
export default async function TeacherCalendarPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const scope = await getTeacherWorkspaceScope();
  const rawParams = await searchParams;
  const branches = branchesInView(scope, rawParams.branch);
  const withBranch = showsBranches(scope);
  const branchFilter = withBranch && branches.length === 1 ? branches[0].center.id : null;

  const t = await getTranslations("Calendar");
  const tAssessments = await getTranslations("TeacherAssessments");
  const tCommon = await getTranslations("Settings.common");
  const tKind = await getTranslations("Sessions.kind");
  const locale = await getLocale();
  const now = new Date();

  // The grid's "today": the zone every branch in view shares, else the
  // platform default — each branch's read below uses its own day.
  const today = todayInTimezone(commonTimeZone(branches.map((ctx) => centreTimeZone(ctx.settings))), now);
  const month = parseCalendarMonth(rawParams.month, today);
  const range = calendarMonthRange(month);
  const selectedDay = parseCalendarDay(rawParams.day, month, today);

  const perBranch = await Promise.all(
    branches.map(async (ctx) => {
      const timeZone = centreTimeZone(ctx.settings);
      const branchToday = todayInTimezone(timeZone, now);
      // R2's lazy end-of-day close, over the month's days that have begun —
      // the same write the Sessions list makes for its range.
      if (range.start.getTime() <= branchToday.getTime()) {
        await closeEndedSessions(prisma, ctx.center.id, now, {
          from: range.start,
          to: range.end.getTime() < branchToday.getTime() ? range.end : branchToday,
          teacherId: ctx.user.id,
        });
      }
      // U6: the teacher's own history preference — never a centre window.
      const { start: from, end: to } = clampRangeToVisibility(range, teacherPortalHistoryFloor(ctx, now));
      const rows = (
        await scoped(ctx).sessions.search({ where: teacherSessionListWhere({ teacherId: ctx.user.id, from, to }) })
      ).filter((row) => deriveSessionDisplayStatus(row, now, timeZone) !== "RESCHEDULED");
      const onDay = selectedDay ? rows.filter((row) => dateKey(row.date) === selectedDay) : [];
      const counts = await sessionAttendanceCounts(prisma, ctx.center.id, onDay);

      const teacher = await resolveAssessmentTeacher(prisma, ctx);
      const assessments = teacher
        ? (await listTeacherAssessments(prisma, teacher, { within: assessmentCalendarWindow({ start: from, end: to }) })).flatMap((row) => {
            const zone = row.session?.timezone ?? timeZone;
            const placement = assessmentOnCalendar(row, zone, { start: from, end: to });
            return placement ? [{ row, zone, placement }] : [];
          })
        : [];
      const attemptCounts = teacher
        ? await assessmentAttemptCounts(
            prisma,
            teacher,
            assessments
              .filter(({ row, placement }) => row.status === "PUBLISHED" && placement.day === selectedDay)
              .map(({ row }) => row.id),
            now,
          )
        : new Map<string, { started: number; submitted: number }>();
      return { ctx, rows, counts, assessments, attemptCounts };
    }),
  );

  // W8d (D-W41 item 8; backlog 53's calendar half): the teacher's own
  // PERSONAL-workspace sessions, read-only — one more source in the union,
  // each workspace read under its own context (`getWorkspaceContext`, the
  // owner's) with the same session search, the same lazy close, the frozen
  // session timezone and the teacher's own history floor. Left out when the
  // Branch filter names a branch. Never the hidden room's name.
  const perWorkspace = branchFilter
    ? []
    : (
        await Promise.all(
          (await listOwnedWorkspaces(prisma, scope.user.id)).map(async (workspace) => {
            const ctx = await getWorkspaceContext(workspace.id);
            if (!ctx) return null;
            const timeZone = centreTimeZone(ctx.settings);
            const workspaceToday = todayInTimezone(timeZone, now);
            if (range.start.getTime() <= workspaceToday.getTime()) {
              await closeEndedSessions(prisma, ctx.center.id, now, {
                from: range.start,
                to: range.end.getTime() < workspaceToday.getTime() ? range.end : workspaceToday,
                teacherId: ctx.user.id,
              });
            }
            const { start: from, end: to } = clampRangeToVisibility(range, teacherPortalHistoryFloor(ctx, now));
            const rows = (
              await scoped(ctx).sessions.search({ where: teacherSessionListWhere({ teacherId: ctx.user.id, from, to }) })
            ).filter((row) => deriveSessionDisplayStatus(row, now, timeZone) !== "RESCHEDULED");
            const onDay = selectedDay ? rows.filter((row) => dateKey(row.date) === selectedDay) : [];
            const counts = await sessionAttendanceCounts(prisma, ctx.center.id, onDay);
            // W9: the workspace's own exams and homework, as at a branch.
            const teacher = await resolveAssessmentTeacher(prisma, ctx);
            const assessments = teacher
              ? (await listTeacherAssessments(prisma, teacher, { within: assessmentCalendarWindow({ start: from, end: to }) })).flatMap((row) => {
                  const zone = row.session?.timezone ?? timeZone;
                  const placement = assessmentOnCalendar(row, zone, { start: from, end: to });
                  return placement ? [{ row, zone, placement }] : [];
                })
              : [];
            const attemptCounts = teacher
              ? await assessmentAttemptCounts(
                  prisma,
                  teacher,
                  assessments
                    .filter(({ row, placement }) => row.status === "PUBLISHED" && placement.day === selectedDay)
                    .map(({ row }) => row.id),
                  now,
                )
              : new Map<string, { started: number; submitted: number }>();
            return { workspace, rows, counts, assessments, attemptCounts };
          }),
        )
      ).filter((entry) => entry !== null);

  const labels: AssessmentCalendarLabels = {
    due: (date) => t("assessmentDue", { date }),
    window: (start, end) => t("assessmentWindow", { start, end }),
  };
  const entries: CalendarEntry[] = perBranch.flatMap(({ ctx, rows, counts, assessments, attemptCounts }) => [
    ...rows.map((row) => ({
      id: row.id,
      day: dateKey(row.date),
      tone: teacherCalendarTone(row),
      time: formatTimeRange(row.startTime, row.endTime, locale),
      startTime: row.startTime,
      title: sessionDisplayName(locale, row) || tCommon("none"),
      branch: withBranch ? branchName(ctx.center, locale) : null,
      room: row.room?.name ?? null,
      href: ROUTES.teacherSession(row.id),
      counts: counts.get(row.id),
      // Y16 (D-Y16): revisions are marked.
      revisionLabel: row.kind === "REVISION" ? tKind("revision") : undefined,
    })),
    ...assessments.map(({ row, zone, placement }) => {
      const attempts = attemptCounts.get(row.id) ?? { started: 0, submitted: 0 };
      return assessmentCalendarEntry({
        row,
        placement,
        zone,
        locale,
        labels,
        className: sessionDisplayName(locale, { classGroup: row.classGroup }) || tCommon("none"),
        branch: withBranch ? branchName(ctx.center, locale) : null,
        href: row.status === "PUBLISHED" ? ROUTES.teacherAssessmentResults(row.id) : ROUTES.teacherAssessment(row.id),
        state: { label: tAssessments(`status.${row.status}`), variant: row.status === "DRAFT" ? "neutral" : "info" },
        attempts:
          row.status === "PUBLISHED" && placement.day === selectedDay
            ? t("assessmentAttempts", {
                started: formatNumber(attempts.started, locale),
                submitted: formatNumber(attempts.submitted, locale),
              })
            : undefined,
      });
    }),
  ]);
  for (const { workspace, rows, counts, assessments, attemptCounts } of perWorkspace) {
    for (const { row, zone, placement } of assessments) {
      const attempts = attemptCounts.get(row.id) ?? { started: 0, submitted: 0 };
      entries.push({
        ...assessmentCalendarEntry({
          row,
          placement,
          zone,
          locale,
          labels,
          className: sessionDisplayName(locale, { classGroup: row.classGroup }) || tCommon("none"),
          branch: workspace.name,
          href: row.status === "PUBLISHED" ? ROUTES.teacherAssessmentResults(row.id) : ROUTES.teacherAssessment(row.id),
          state: { label: tAssessments(`status.${row.status}`), variant: row.status === "DRAFT" ? "neutral" : "info" },
          attempts:
            row.status === "PUBLISHED" && placement.day === selectedDay
              ? t("assessmentAttempts", {
                  started: formatNumber(attempts.started, locale),
                  submitted: formatNumber(attempts.submitted, locale),
                })
              : undefined,
        }),
        privateClass: { label: t("privateTag") },
        // AA10 (T32): coloured by its workspace.
        workspaceColor: workspace.color,
      });
    }
    for (const row of rows) {
      entries.push({
        id: row.id,
        day: dateKey(row.date),
        tone: teacherCalendarTone(row),
        time: formatTimeRange(row.startTime, row.endTime, locale),
        startTime: row.startTime,
        title: sessionDisplayName(locale, row) || tCommon("none"),
        // Always named: a workspace is never one of the branches in view.
        branch: workspace.name,
        room: null,
        href: ROUTES.teacherWorkspaceSession(workspace.id, row.id),
        counts: counts.get(row.id),
        privateClass: { label: t("privateTag") },
        // AA10 (T32, D-AA10-3): coloured by its workspace; branch sessions keep the tone colours.
        workspaceColor: workspace.color,
      });
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={t("teacherTitle")} description={t("teacherSubtitle")} />

      {withBranch ? (
        <BranchFilter
          branches={scope.inView.map((ctx) => ({ id: ctx.center.id, name: branchName(ctx.center, locale) }))}
          value={branchFilter ?? ""}
        />
      ) : null}

      <SessionCalendar
        locale={locale}
        basePath={ROUTES.teacherCalendar}
        keep={{ branch: branchFilter ?? undefined }}
        month={month}
        selectedDay={selectedDay}
        todayKey={dateKey(today)}
        entries={entries}
        legend={[...TEACHER_CALENDAR_TONES, ...ASSESSMENT_CALENDAR_TONES]}
        workspaceLegend={perWorkspace
          .filter((entry) => entry.rows.length > 0 || entry.assessments.length > 0)
          .map(({ workspace }) => ({ id: workspace.id, name: workspace.name, color: workspace.color }))}
        emptyMonthHint={t("teacherEmpty")}
      />
    </div>
  );
}
