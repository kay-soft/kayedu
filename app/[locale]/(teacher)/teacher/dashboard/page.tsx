import { Building2, CalendarClock, CalendarDays, Coins, Hourglass, Star, Users } from "lucide-react";
import { getLocale, getTranslations } from "next-intl/server";

import { toGradePlaces } from "@/app/[locale]/(teacher)/teacher/assessments/scope";
import { PhoneQuestionsNotice } from "@/components/phone-records/phone-questions-notice";
import { PageHeader } from "@/components/shared/page-header";
import { StatCard } from "@/components/shared/stat-card";
import { StatGrid } from "@/components/shared/stat-grid";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { ctxCan } from "@/lib/auth/tenant";
import { getTeacherScope } from "@/lib/auth/teacher-scope";
import { branchName } from "@/lib/branch-name";
import { teacherToGradeTotal } from "@/lib/db/assessment-results";
import { prisma } from "@/lib/db/client";
import { teacherRatingAverage } from "@/lib/db/ratings";
import { ownedWorkspaceSources, workspacesCollectedThisMonth } from "@/lib/db/teacher-earnings";
import {
  combineTeacherSummaries,
  enrolledNowCount,
  teacherCenterSummary,
  teacherDashboardAnchors,
  teacherPortalHistoryFloor,
  workspacesEnrolledNow,
} from "@/lib/db/teacher-portal";
import { formatMoney, formatNumber, formatRating } from "@/lib/format";
import { ROUTES } from "@/lib/routes";
import { centerLogoSrc } from "@/lib/storage-paths";
import { centreTimeZone } from "@/lib/scheduling";
import { BrandAvatar } from "@/components/shared/brand-avatar";
import { LinkButton } from "@/components/shared/link-button";
import { PrepareToday, type PrepareRow } from "@/components/teacher/before-session";
import { beforeSession, sessionsToPrepare } from "@/lib/db/notebook-homework";
import { sessionDisplayName } from "@/lib/session-label";

/**
 * The teacher dashboard (spec §4.2 item 0/1, docs/03 M7): a combined summary
 * across the branches in view — every branch under All branches (U7, the
 * default), or the one the switcher picked — plus one card per branch with
 * that branch's own schedule/earnings, each computed by its own centerId-
 * scoped query (`teacherCenterSummary`) and only *summed* here in memory
 * (docs/01 §4 "Teacher cross-center visibility"). A branch card opens that
 * branch's sessions through the Branch filter — no switching needed.
 */
export default async function TeacherDashboardPage() {
  const scope = await getTeacherScope();
  const contexts = scope.inView;
  const user = scope.user;
  const t = await getTranslations("TeacherDashboard");
  const tRoles = await getTranslations("Roles");
  const locale = await getLocale();

  // R7b: a teacher works at centres that may sit in different timezones, so
  // "today", "this week" and "this month" are resolved **per centre** — each
  // centre's own calendar day anchors its own scoped query, and only the
  // resulting counts/totals are summed in memory (`combineTeacherSummaries`).
  // There is no single global day.
  const now = new Date();

  const summaries = await Promise.all(
    contexts.map((centerCtx) => {
      const { today, week, month } = teacherDashboardAnchors(centreTimeZone(centerCtx.settings), now);
      return teacherCenterSummary(
        prisma,
        centerCtx.center.id,
        user.id,
        today,
        week,
        { from: month.start, to: month.end },
        // U6: the teacher's own history preference, per branch calendar.
        teacherPortalHistoryFloor({ user, settings: centerCtx.settings }, now),
      );
    }),
  );
  const combined = combineTeacherSummaries(summaries);
  const summaryByCenter = new Map(summaries.map((summary) => [summary.centerId, summary]));

  // SEC-15: a teacher's own earnings show per centre under that centre's
  // `analytics.own.view` (TEACHER baseline) — a centre that revokes the cell
  // drops out of the combined figure and its own line hides the amount.
  const earningsVisibleAt = new Set(
    contexts.filter((centerCtx) => ctxCan(centerCtx, "analytics.own.view")).map((centerCtx) => centerCtx.center.id),
  );
  const visibleEarnings = summaries
    .filter((summary) => earningsVisibleAt.has(summary.centerId))
    .reduce((sum, summary) => sum + summary.earnings.teacherShare, 0);

  // W8d (D-W41 item 6): the branch figures above are unchanged; a teacher who
  // owns workspaces also gets one line — collected this month at the branches
  // above plus their workspaces (each its own scoped read, summed here).
  const workspaceSources = await ownedWorkspaceSources(prisma, user.id, user.teacherHistoryDays, now);
  const workspaceMonth =
    workspaceSources.length > 0 ? await workspacesCollectedThisMonth(prisma, user.id, workspaceSources, now) : 0;

  // AA2 (T31): students enrolled now — per branch in view, each with its own
  // "today" (R7b), summed here. Under All branches the teacher's workspaces
  // count too, named on their own line; a picked branch shows that branch only.
  const [enrolledPerBranch, enrolledInWorkspaces] = await Promise.all([
    Promise.all(
      contexts.map((ctx) =>
        enrolledNowCount(prisma, ctx.center.id, user.id, teacherDashboardAnchors(centreTimeZone(ctx.settings), now).today),
      ),
    ),
    scope.selected ? null : workspacesEnrolledNow(prisma, user.id, now),
  ]);
  const enrolledNow = enrolledPerBranch.reduce((sum, count) => sum + count, 0) + (enrolledInWorkspaces ?? 0);

  // M17, spec §5 "Teacher ratings": the same average-out-of-5-only shape
  // every other reader of this aggregate gets — a teacher reading their own
  // rating is never shown a count either, and there is no separate,
  // privileged rating query for this page to call.
  const rating = await teacherRatingAverage(prisma, user.id);

  // AA11 (D-AA11-10): submissions waiting for an essay mark — the branches in
  // view, and under All branches the teacher's workspaces too (each its own read).
  const gradePlaces = await toGradePlaces(contexts, user, now, !scope.selected);
  const toGrade = gradePlaces.length > 0 ? await teacherToGradeTotal(prisma, user.id, gradePlaces) : null;

  // ADD1 (D-ADD1-7): today's class sessions still coming or running, with what waits for each — every
  // place in view, and under All branches the teacher's workspaces; each its own scoped read.
  const preparePlaces = [
    ...contexts.map((ctx) => ({
      centerId: ctx.center.id,
      name: branchName(ctx.center, locale),
      timeZone: centreTimeZone(ctx.settings),
      floor: teacherPortalHistoryFloor({ user, settings: ctx.settings }, now),
      assessments: ctxCan(ctx, "assessment.manage.own"),
      href: ROUTES.teacherSession,
    })),
    ...(scope.selected
      ? []
      : workspaceSources.map((place) => ({
          centerId: place.centerId,
          name: place.name,
          timeZone: place.timeZone,
          floor: place.floor,
          assessments: true,
          href: (id: string) => ROUTES.teacherWorkspaceSession(place.centerId, id),
        }))),
  ];
  const prepare = (
    await Promise.all(
      preparePlaces.map(async (place): Promise<PrepareRow[]> => {
        const { today } = teacherDashboardAnchors(place.timeZone, now);
        const rows = await Promise.all(
          (await sessionsToPrepare(prisma, place.centerId, user.id, today)).map(async (session) => {
            const before = await beforeSession(prisma, { ...place, sessionId: session.id, teacherUserId: user.id, now });
            return before === null
              ? []
              : {
                  id: session.id,
                  href: place.href(session.id),
                  name: sessionDisplayName(locale, session),
                  place: preparePlaces.length > 1 ? place.name : null,
                  startTime: session.startTime,
                  endTime: session.endTime,
                  before,
                };
          }),
        );
        return rows.flat();
      }),
    )
  )
    .flat()
    .sort((a, b) => a.startTime.localeCompare(b.startTime));

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={t("title")}
        description={
          scope.selected
            ? t("subtitle", { center: branchName(scope.selected.center, locale) })
            : t("subtitleAll", { count: contexts.length })
        }
        // A role is a fact, not an action — and not a status (docs/04 §14.1).
        meta={<Badge variant="neutral">{tRoles("TEACHER")}</Badge>}
      />
      {/* GO3 (D-GO3-2, -6): another branch may have this teacher's number on a record. */}
      <PhoneQuestionsNotice userId={user.id} next={ROUTES.teacherDashboard} />

      <StatGrid count={earningsVisibleAt.size > 0 ? 6 : 5}>
        <StatCard
          label={t("stats.centers")}
          value={formatNumber(combined.centerCount, locale)}
          icon={<Building2 className="size-4" />}
        />
        <StatCard
          label={t("stats.enrolledNow")}
          value={formatNumber(enrolledNow, locale)}
          hint={
            enrolledInWorkspaces !== null
              ? t("stats.enrolledInWorkspaces", { count: formatNumber(enrolledInWorkspaces, locale) })
              : undefined
          }
          icon={<Users className="size-4" />}
        />
        <StatCard
          label={t("stats.sessionsToday")}
          value={formatNumber(combined.sessionsToday, locale)}
          icon={<CalendarClock className="size-4" />}
        />
        <StatCard
          label={t("stats.sessionsThisWeek")}
          value={formatNumber(combined.sessionsThisWeek, locale)}
          icon={<CalendarDays className="size-4" />}
        />
        {earningsVisibleAt.size > 0 ? (
          <StatCard
            label={t("stats.earningsThisMonth")}
            value={formatMoney(visibleEarnings, locale)}
            icon={<Coins className="size-4" />}
          />
        ) : null}
        <StatCard
          label={t("stats.rating")}
          value={rating.average !== null ? formatRating(rating.average, locale) : t("stats.ratingNone")}
          icon={<Star className="size-4" />}
        />
      </StatGrid>

      <PrepareToday rows={prepare} />

      {toGrade !== null ? (
        <Card data-to-grade={toGrade}>
          <CardContent className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex min-w-0 items-start gap-3">
              <Hourglass className={toGrade > 0 ? "mt-0.5 size-4 shrink-0 text-warning-fg" : "mt-0.5 size-4 shrink-0 text-text-muted"} aria-hidden />
              <div className="min-w-0">
                <p className="text-sm font-medium text-text-primary">
                  {toGrade > 0 ? t("toGrade.count", { count: toGrade, countText: formatNumber(toGrade, locale) }) : t("toGrade.none")}
                </p>
                <p className="mt-1 text-xs text-text-secondary">{t("toGrade.hint")}</p>
              </div>
            </div>
            {toGrade > 0 ? (
              <LinkButton variant="default" href={ROUTES.teacherAssessments} className="shrink-0">
                {t("toGrade.open")}
              </LinkButton>
            ) : null}
          </CardContent>
        </Card>
      ) : null}

      {workspaceSources.length > 0 ? (
        <Card>
          <CardContent className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <p className="text-sm font-medium text-text-primary">
                {t("withWorkspaces", { amount: formatMoney(visibleEarnings + workspaceMonth, locale) })}
              </p>
              <p className="mt-1 text-xs text-text-secondary">{t("withWorkspacesHint")}</p>
            </div>
            <LinkButton href={ROUTES.teacherEarnings} className="shrink-0">
              {t("openEarnings")}
            </LinkButton>
          </CardContent>
        </Card>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle>{t("centers.title")}</CardTitle>
          <CardDescription>{t("centers.description")}</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          {contexts.map((centerCtx) => {
            const summary = summaryByCenter.get(centerCtx.center.id);

            return (
              <div
                key={centerCtx.center.id}
                className="flex flex-col gap-3 rounded-xl border border-border p-4 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="flex min-w-0 items-center gap-3">
                  <BrandAvatar
                    name={branchName(centerCtx.center, locale)}
                    logoUrl={centerLogoSrc(centerCtx.center)}
                    themeColor={centerCtx.center.themeColor}
                    size="lg"
                  />
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-text-primary">{branchName(centerCtx.center, locale)}</p>
                    <p className="mt-1 text-xs text-text-secondary">
                      {t("centers.summary", {
                        // Formatted here: a plain ICU placeholder prints a raw
                        // number in Latin digits in Arabic (docs/04 §3).
                        today: formatNumber(summary?.sessionsToday ?? 0, locale),
                        week: formatNumber(summary?.sessionsThisWeek ?? 0, locale),
                        earnings: earningsVisibleAt.has(centerCtx.center.id)
                          ? formatMoney(summary?.earnings.teacherShare ?? 0, locale)
                          : "—",
                      })}
                    </p>
                  </div>
                </div>

                {/* U7: the branch's own sessions, through the Branch filter. */}
                <LinkButton
                  href={
                    contexts.length > 1
                      ? `${ROUTES.teacherSessions}?branch=${encodeURIComponent(centerCtx.center.id)}`
                      : ROUTES.teacherSessions
                  }
                  className="shrink-0"
                >
                  {t("centers.viewSchedule")}
                </LinkButton>
              </div>
            );
          })}
        </CardContent>
      </Card>
    </div>
  );
}
